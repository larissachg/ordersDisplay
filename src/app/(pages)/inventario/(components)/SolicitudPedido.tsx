'use client'

import { useCallback, useEffect, useMemo, useRef, useState } from 'react'
import { ChevronLeft, ChevronRight, Search, Send, CloudOff } from 'lucide-react'
import { toast } from 'sonner'
import { TecladoNumerico } from './TecladoNumerico'
import { fmtNum, normalizar } from './PestanasInventario'
import { SesionInventario } from '@/interfaces/Inventario'
import { LineaOrden, OrdenCompleta, ProductoSolicitable } from '@/interfaces/OrdenesCompra'
import { veValoresDeStock } from '@/contants/ordenesCompra'

const AVISO_SIN_CONEXION = 'Sin conexión. Volvé a tocar Enviar: no se duplica'
const MOTIVO_MAXIMO = 500

const cantidadesDe = (orden: OrdenCompleta) =>
  new Map(orden.lineas.map((l) => [l.productoId, l.solicitada]))

// Nueva (ordenId null) o revision de una existente. Las cantidades van en la presentacion.
export const SolicitudPedido = ({
  pin,
  sesion,
  ordenId,
  almacenId,
  onVolver
}: {
  pin: string
  sesion: SesionInventario
  ordenId: number | null
  almacenId: number
  onVolver: () => void
}) => {
  const conValores = veValoresDeStock(sesion.tipoUsuarioId)
  const [catalogo, setCatalogo] = useState<ProductoSolicitable[] | null>(null)
  const [orden, setOrden] = useState<OrdenCompleta | null>(null)
  const [errorCarga, setErrorCarga] = useState('')
  // productoId -> cantidad, en el orden en que se cargaron
  const [cantidades, setCantidades] = useState<Map<number, number>>(new Map())
  const [busqueda, setBusqueda] = useState('')
  const [activo, setActivo] = useState<ProductoSolicitable | null>(null)
  const [cantidad, setCantidad] = useState('')
  // La cantidad mostrada es la ya cargada: la primera tecla la reemplaza
  const esPreviaRef = useRef(false)
  const [cantidadEsPrevia, setCantidadEsPrevia] = useState(false)
  const [enviando, setEnviando] = useState(false)
  const [aviso, setAviso] = useState('')
  const [anulando, setAnulando] = useState(false)
  const [motivo, setMotivo] = useState('')
  const [confirmandoSalida, setConfirmandoSalida] = useState(false)

  // Una respuesta que llega con la pantalla ya cerrada no avisa ni navega
  const montadoRef = useRef(true)
  useEffect(() => {
    montadoRef.current = true
    return () => {
      montadoRef.current = false
    }
  }, [])

  const leerCatalogo = useCallback(async (): Promise<ProductoSolicitable[] | null> => {
    try {
      const resp = await fetch(`/api/inventario/ordenes/catalogo?almacenId=${almacenId}`, {
        headers: { 'x-kds-pin': pin }
      })
      return resp.ok ? await resp.json() : null
    } catch {
      return null
    }
  }, [almacenId, pin])

  const leerOrden = useCallback(async (): Promise<OrdenCompleta | null> => {
    if (ordenId === null) return null
    try {
      const resp = await fetch(`/api/inventario/ordenes/solicitudes/${ordenId}`, {
        headers: { 'x-kds-pin': pin }
      })
      return resp.ok ? await resp.json() : null
    } catch {
      return null
    }
  }, [ordenId, pin])

  useEffect(() => {
    let vigente = true
    ;(async () => {
      const [cat, ord] = await Promise.all([leerCatalogo(), leerOrden()])
      if (!vigente) return
      if (cat === null || (ordenId !== null && ord === null)) {
        setErrorCarga(ordenId === null ? 'No se pudo cargar el catálogo' : 'No se pudo cargar la solicitud')
      }
      setCatalogo(cat ?? [])
      if (ord) {
        setOrden(ord)
        setCantidades(cantidadesDe(ord))
      }
    })()
    return () => {
      vigente = false
    }
  }, [leerCatalogo, leerOrden, ordenId])

  const editable = ordenId === null || orden?.orden.estado === 'Solicitada'

  const porId = useMemo(
    () => new Map((catalogo ?? []).map((p) => [p.productoId, p])),
    [catalogo]
  )
  const lineaPorId = useMemo(
    () => new Map((orden?.lineas ?? []).map((l) => [l.productoId, l])),
    [orden]
  )

  // Un insumo de la orden que ya no esta en el catalogo se arma con los datos de la linea
  const productoDe = useCallback(
    (productoId: number): ProductoSolicitable => {
      const p = porId.get(productoId)
      if (p) return p
      const l = lineaPorId.get(productoId)
      return {
        productoId,
        nombre: l?.nombre ?? `Insumo ${productoId}`,
        codigo: '',
        presentacion: l?.presentacion ?? '',
        stock: null
      }
    },
    [porId, lineaPorId]
  )

  const filtrados = useMemo(() => {
    const q = normalizar(busqueda.trim())
    const lista = catalogo ?? []
    if (q === '') return lista
    return lista.filter(
      (p) => normalizar(p.nombre).includes(q) || (p.codigo !== '' && normalizar(p.codigo).includes(q))
    )
  }, [catalogo, busqueda])

  // Tras un envio sin respuesta la lista se congela: un reenvio distinto podria duplicar
  const bloqueada = aviso !== '' || enviando

  const abrirProducto = (p: ProductoSolicitable) => {
    if (!editable || bloqueada) return
    const previa = cantidades.get(p.productoId)
    setActivo(p)
    setCantidad(previa !== undefined ? fmtNum(previa) : '')
    esPreviaRef.current = previa !== undefined
    setCantidadEsPrevia(previa !== undefined)
  }

  const escribirDigito = useCallback((tecla: string) => {
    const reemplazar = esPreviaRef.current
    esPreviaRef.current = false
    setCantidadEsPrevia(false)
    setCantidad((c) => {
      const base = reemplazar ? '' : c
      if (tecla === ',' && (base.includes(',') || base === '')) return base
      return base.length < 12 ? base + tecla : base
    })
  }, [])

  const borrarDigito = useCallback(() => {
    esPreviaRef.current = false
    setCantidadEsPrevia(false)
    setCantidad((c) => c.slice(0, -1))
  }, [])

  const valorActivo = cantidad === '' ? 0 : parseFloat(cantidad.replace(',', '.'))
  const activoCargado = activo !== null && cantidades.has(activo.productoId)

  // Cantidad 0 quita el insumo de la solicitud
  const confirmarCantidad = () => {
    if (activo === null) return
    // Sin tocar el teclado se conserva el valor original, no el redondeado que se muestra
    if (esPreviaRef.current) {
      setActivo(null)
      return
    }
    if (!Number.isFinite(valorActivo) || valorActivo < 0) {
      toast.error('Cantidad inválida')
      return
    }
    setCantidades((prev) => {
      const nuevo = new Map(prev)
      if (valorActivo === 0) nuevo.delete(activo.productoId)
      else nuevo.set(activo.productoId, valorActivo)
      return nuevo
    })
    setActivo(null)
  }

  const confirmarRef = useRef(confirmarCantidad)
  confirmarRef.current = confirmarCantidad

  // Teclado fisico en la hoja de cantidad, como en la captura del conteo
  useEffect(() => {
    if (activo === null) return
    const alTeclear = (e: KeyboardEvent) => {
      const destino = e.target as HTMLElement | null
      if (destino && (destino.tagName === 'INPUT' || destino.tagName === 'TEXTAREA')) return
      if (/^[0-9]$/.test(e.key)) escribirDigito(e.key)
      else if (e.key === ',' || e.key === '.') {
        e.preventDefault()
        escribirDigito(',')
      } else if (e.key === 'Backspace') {
        e.preventDefault()
        borrarDigito()
      } else if (e.key === 'Escape') setActivo(null)
      else if (e.key === 'Enter') {
        e.preventDefault()
        confirmarRef.current()
      }
    }
    window.addEventListener('keydown', alTeclear)
    return () => window.removeEventListener('keydown', alTeclear)
  }, [activo, escribirDigito, borrarDigito])

  const lineas = Array.from(cantidades.entries()).map(([productoId, c]) => ({ productoId, cantidad: c }))

  // Si la orden cambio de estado se muestra como quedo; si sigue Solicitada no se
  // pisa lo que el usuario tenia cargado
  const recargarOrden = async () => {
    const ord = await leerOrden()
    if (!montadoRef.current) return
    if (ord && ord.orden.estado !== 'Solicitada') {
      setOrden(ord)
      setCantidades(cantidadesDe(ord))
    }
  }

  const enviarNueva = async () => {
    if (enviando || lineas.length === 0) return
    setEnviando(true)
    try {
      // Vencido el plazo cae en el catch, igual que sin red
      const resp = await fetch('/api/inventario/ordenes/solicitudes', {
        method: 'POST',
        body: JSON.stringify({ pin, almacenId, lineas }),
        signal: AbortSignal.timeout(15000)
      })
      if (!montadoRef.current) return
      // Hubo respuesta del servidor: se puede volver a editar
      setAviso('')
      const data = await resp.json().catch(() => ({}))
      if (!montadoRef.current) return
      if (resp.status === 201) {
        const ids: number[] = data.ordenIds ?? []
        toast.success(data.duplicada ? 'Ya estaba enviada' : 'Solicitud enviada', {
          description: ids.length > 1 ? `Se separó en ${ids.length} solicitudes, una por proveedor` : undefined
        })
        onVolver()
        return
      }
      // 409 nombra el insumo que ya no se puede pedir: lo cargado queda para que lo quite
      toast.error(data.error ?? 'No se pudo enviar la solicitud')
    } catch {
      if (montadoRef.current) setAviso(AVISO_SIN_CONEXION)
    } finally {
      if (montadoRef.current) setEnviando(false)
    }
  }

  const guardarCambios = async () => {
    if (enviando || lineas.length === 0 || ordenId === null) return
    setEnviando(true)
    try {
      const resp = await fetch(`/api/inventario/ordenes/solicitudes/${ordenId}`, {
        method: 'PUT',
        body: JSON.stringify({ pin, lineas })
      })
      const data = await resp.json().catch(() => ({}))
      if (!montadoRef.current) return
      if (resp.ok) {
        toast.success(data.message ?? 'Solicitud actualizada')
        onVolver()
        return
      }
      toast.error(data.error ?? 'No se pudieron guardar los cambios')
      if (resp.status === 409) await recargarOrden()
    } catch {
      if (montadoRef.current) toast.error('Sin conexión con el servidor')
    } finally {
      if (montadoRef.current) setEnviando(false)
    }
  }

  const anular = async () => {
    if (enviando || ordenId === null || motivo.trim() === '') return
    setEnviando(true)
    try {
      const resp = await fetch(`/api/inventario/ordenes/solicitudes/${ordenId}/anular`, {
        method: 'POST',
        body: JSON.stringify({ pin, motivo: motivo.trim() })
      })
      const data = await resp.json().catch(() => ({}))
      if (!montadoRef.current) return
      if (resp.ok) {
        toast.success(data.message ?? 'Solicitud anulada')
        onVolver()
        return
      }
      toast.error(data.error ?? 'No se pudo anular la solicitud')
      if (resp.status === 409) {
        setAnulando(false)
        await recargarOrden()
      }
    } catch {
      if (montadoRef.current) toast.error('Sin conexión con el servidor')
    } finally {
      if (montadoRef.current) setEnviando(false)
    }
  }

  // Sin enviar se pierde lo cargado: aviso de sin conexion o una nueva con insumos
  const volver = () => {
    if (aviso !== '' || (ordenId === null && lineas.length > 0)) setConfirmandoSalida(true)
    else onVolver()
  }

  // Stock contado, minimo, maximo y sugerido, solo para quien supervisa y si existen
  const valoresDe = (productoId: number) => {
    if (!conValores) return ''
    const l: LineaOrden | undefined = lineaPorId.get(productoId)
    const stockCatalogo = porId.get(productoId)?.stock ?? null
    const partes: string[] = []
    if (l?.stockContado != null) partes.push(`Contado ${fmtNum(l.stockContado)}`)
    else if (stockCatalogo !== null) partes.push(`Stock ${fmtNum(stockCatalogo)}`)
    if (l?.minimo != null) partes.push(`Mín ${fmtNum(l.minimo)}`)
    if (l?.maximo != null) partes.push(`Máx ${fmtNum(l.maximo)}`)
    if (l?.sugerida != null) partes.push(`Sugerido ${fmtNum(l.sugerida)}`)
    return partes.join(' · ')
  }

  if (catalogo === null) return <p className='p-6 text-center text-[#8b949b]'>Cargando…</p>

  const titulo =
    ordenId === null
      ? 'Nueva solicitud'
      : orden
        ? orden.orden.proveedor !== ''
          ? orden.orden.proveedor
          : 'Sin proveedor directo'
        : `Solicitud #${ordenId}`

  return (
    <div className='flex flex-1 flex-col overflow-hidden'>
      <div className='flex items-center gap-1.5 bg-[#626e78] py-1.5 pl-1 pr-3 text-white'>
        <button
          onClick={volver}
          aria-label='Volver a la lista de solicitudes'
          className='flex h-9 w-9 shrink-0 items-center justify-center rounded-lg'
        >
          <ChevronLeft className='h-5 w-5' strokeWidth={2.5} />
        </button>
        <p className='min-w-0 flex-1 truncate text-[15px] font-bold leading-tight'>
          {titulo}
          {orden && <span className='font-semibold opacity-70'> · {orden.orden.almacen}</span>}
        </p>
      </div>

      <div className='flex-1 overflow-y-auto'>
        {errorCarga !== '' && (
          <p className='px-4 pt-3 text-center font-semibold text-[#b85c5c]'>{errorCarga}</p>
        )}
        {orden && !editable && (
          <p className='mx-3 mt-3 rounded-lg bg-[#f7ecd2] px-3 py-2.5 text-[13px] font-semibold text-[#8a6d1f]'>
            Esta solicitud ya está {orden.orden.estado.toLowerCase()}: no se puede modificar.
          </p>
        )}

        <section className='space-y-2 px-3 pt-3'>
          <h2 className='text-[13px] font-bold uppercase tracking-widest text-[#8b949b]'>
            En esta solicitud ({lineas.length})
          </h2>
          {lineas.length === 0 ? (
            <p className='rounded-[10px] border border-dashed border-[#b6bcc1] px-4 py-4 text-center text-sm font-semibold text-[#8b949b]'>
              Tocá un insumo de la lista para agregarlo
            </p>
          ) : (
            <div className='divide-y divide-[#eef0f1] rounded-[10px] bg-white shadow-sm'>
              {lineas.map(({ productoId, cantidad: c }) => {
                const p = productoDe(productoId)
                const valores = valoresDe(productoId)
                return (
                  <button
                    key={productoId}
                    onClick={() => abrirProducto(p)}
                    disabled={!editable || bloqueada}
                    className='flex w-full items-center gap-3 px-4 py-3 text-left'
                  >
                    <span className='min-w-0 flex-1'>
                      <span className='block text-[15px] font-bold text-[#2c3236]'>{p.nombre}</span>
                      <span className='block text-[13px] font-semibold text-[#8b949b]'>
                        {[p.presentacion, valores].filter((x) => x !== '').join(' · ')}
                      </span>
                    </span>
                    <span className='rounded-full bg-[#80a76e] px-3.5 py-1.5 text-[17px] font-bold tabular-nums text-[#2c3236]'>
                      {fmtNum(c)}
                    </span>
                  </button>
                )
              })}
            </div>
          )}
        </section>

        {editable && (
          <section className='pb-4 pt-4'>
            <div className='sticky top-0 bg-[#eef0f1] px-3 pb-2'>
              <div className='flex h-11 items-center gap-2.5 rounded-lg border border-[#dde0e3] bg-white px-3'>
                <Search className='h-5 w-5 shrink-0 text-[#8b949b]' />
                <input
                  value={busqueda}
                  onChange={(e) => setBusqueda(e.target.value)}
                  placeholder='Buscar insumo…'
                  className='w-full text-base font-semibold text-[#2c3236] outline-none placeholder:text-[#8b949b]'
                />
              </div>
            </div>
            <div className='space-y-2 px-3'>
              {filtrados.map((p) => {
                const cargada = cantidades.get(p.productoId)
                return (
                  <button
                    key={p.productoId}
                    onClick={() => abrirProducto(p)}
                    disabled={bloqueada}
                    className='flex w-full items-center gap-3 rounded-[10px] border border-[#e5e8ea] bg-white px-4 py-3.5 text-left disabled:opacity-60'
                  >
                    <span className='min-w-0 flex-1'>
                      <span className='block text-[16px] font-bold text-[#2c3236]'>{p.nombre}</span>
                      <span className='block text-sm font-semibold text-[#8b949b]'>
                        {[p.presentacion, p.codigo].filter((x) => x !== '').join(' · ')}
                        {p.stock !== null && ` · Stock ${fmtNum(p.stock)}`}
                      </span>
                    </span>
                    {cargada !== undefined ? (
                      <span className='rounded-full bg-[#80a76e] px-3.5 py-2 text-[17px] font-bold tabular-nums text-[#2c3236]'>
                        {fmtNum(cargada)}
                      </span>
                    ) : (
                      <span className='h-[34px] w-[34px] rounded-full border-2 border-dashed border-[#b6bcc1]' />
                    )}
                  </button>
                )
              })}
              {filtrados.length === 0 && (
                <p className='pt-2 text-center text-sm font-semibold text-[#8b949b]'>Sin resultados</p>
              )}
            </div>
          </section>
        )}
      </div>

      {editable && (
        <div className='space-y-2 border-t border-[#dde0e3] bg-[#eef0f1] px-4 pb-5 pt-3'>
          {aviso !== '' && (
            <p className='flex items-center gap-2 rounded-lg bg-[#f7ecd2] px-3 py-2.5 text-[13px] font-semibold text-[#8a6d1f]'>
              <CloudOff className='h-4 w-4 shrink-0' />
              {aviso}
            </p>
          )}
          {ordenId === null ? (
            <button
              onClick={enviarNueva}
              disabled={lineas.length === 0 || enviando}
              className='flex h-14 w-full items-center justify-center gap-2.5 rounded-lg bg-[#80a76e] text-lg font-bold text-[#2c3236] shadow-md disabled:opacity-50'
            >
              <Send className='h-5 w-5' />
              {enviando
                ? 'Enviando…'
                : `Enviar solicitud (${lineas.length} insumo${lineas.length === 1 ? '' : 's'})`}
            </button>
          ) : (
            <div className='flex gap-2.5'>
              <button
                onClick={() => {
                  setMotivo('')
                  setAnulando(true)
                }}
                disabled={enviando}
                className='h-14 w-28 shrink-0 rounded-lg border border-[#b85c5c] text-base font-bold text-[#b85c5c] disabled:opacity-50'
              >
                Anular
              </button>
              <button
                onClick={guardarCambios}
                disabled={lineas.length === 0 || enviando}
                className='flex h-14 flex-1 items-center justify-center rounded-lg bg-[#80a76e] text-lg font-bold text-[#2c3236] shadow-md disabled:opacity-50'
              >
                {enviando ? 'Guardando…' : 'Guardar cambios'}
              </button>
            </div>
          )}
        </div>
      )}

      {activo !== null && (
        <div className='fixed inset-0 z-50 flex items-end bg-[#2c3236]/35' onClick={() => setActivo(null)}>
          <div
            className='w-full space-y-3 rounded-t-2xl bg-white px-4 pb-6 pt-2.5 shadow-2xl'
            onClick={(e) => e.stopPropagation()}
          >
            <div className='mx-auto h-1.5 w-11 rounded-full bg-[#dde0e3]' />
            <div className='flex items-center justify-between gap-3'>
              <div className='min-w-0'>
                <p className='text-lg font-bold text-[#2c3236]'>{activo.nombre}</p>
                <p className='text-[13px] font-semibold text-[#8b949b]'>
                  Cantidad a pedir{activo.presentacion !== '' ? ` en ${activo.presentacion}` : ''}
                </p>
              </div>
              <p
                className='border-b-[3px] px-1.5 text-4xl font-bold tabular-nums'
                style={{
                  borderColor: cantidadEsPrevia ? '#b6bcc1' : '#80a76e',
                  color: cantidadEsPrevia ? '#8b949b' : '#2c3236'
                }}
              >
                {cantidad === '' ? '0' : cantidad}
              </p>
            </div>
            <TecladoNumerico conComa onTecla={escribirDigito} onBorrar={borrarDigito} />
            <button
              onClick={confirmarCantidad}
              disabled={cantidad === '' && !activoCargado}
              className={
                valorActivo === 0 && activoCargado
                  ? 'flex h-14 w-full items-center justify-center rounded-lg bg-[#b85c5c] text-lg font-bold text-white'
                  : 'flex h-14 w-full items-center justify-center gap-2.5 rounded-lg bg-[#80a76e] text-lg font-bold text-[#2c3236] disabled:opacity-50'
              }
            >
              {valorActivo === 0 && activoCargado ? (
                'Quitar de la solicitud'
              ) : (
                <>
                  Listo
                  <ChevronRight className='h-5 w-5' strokeWidth={2.5} />
                </>
              )}
            </button>
          </div>
        </div>
      )}

      {anulando && (
        <div className='fixed inset-0 z-50 flex items-end bg-[#2c3236]/35' onClick={() => setAnulando(false)}>
          <div
            className='w-full space-y-3 rounded-t-2xl bg-white px-4 pb-6 pt-2.5 shadow-2xl'
            onClick={(e) => e.stopPropagation()}
          >
            <div className='mx-auto h-1.5 w-11 rounded-full bg-[#dde0e3]' />
            <p className='text-lg font-bold text-[#2c3236]'>Anular solicitud</p>
            <textarea
              autoFocus
              value={motivo}
              onChange={(e) => setMotivo(e.target.value)}
              maxLength={MOTIVO_MAXIMO}
              rows={3}
              placeholder='Motivo de la anulación'
              className='w-full rounded-lg border border-[#dde0e3] px-3.5 py-3 text-[15px] font-semibold text-[#2c3236] outline-none'
            />
            <div className='flex gap-2.5'>
              <button
                onClick={() => setAnulando(false)}
                className='h-14 flex-1 rounded-lg border border-[#dde0e3] text-base font-bold text-[#626e78]'
              >
                Volver
              </button>
              <button
                onClick={anular}
                disabled={motivo.trim() === '' || enviando}
                className='h-14 flex-1 rounded-lg bg-[#b85c5c] text-base font-bold text-white disabled:opacity-50'
              >
                {enviando ? 'Anulando…' : 'Anular solicitud'}
              </button>
            </div>
          </div>
        </div>
      )}

      {confirmandoSalida && (
        <div
          className='fixed inset-0 z-50 flex items-end bg-[#2c3236]/35'
          onClick={() => setConfirmandoSalida(false)}
        >
          <div
            className='w-full space-y-3 rounded-t-2xl bg-white px-4 pb-6 pt-2.5 shadow-2xl'
            onClick={(e) => e.stopPropagation()}
          >
            <div className='mx-auto h-1.5 w-11 rounded-full bg-[#dde0e3]' />
            <p className='flex items-center gap-2 text-lg font-bold text-[#2c3236]'>
              <CloudOff className='h-5 w-5 shrink-0 text-[#8a6d1f]' />
              La solicitud no se envió. Si salís se pierde lo cargado.
            </p>
            <div className='flex gap-2.5'>
              <button
                onClick={() => setConfirmandoSalida(false)}
                className='h-14 flex-1 rounded-lg bg-[#80a76e] text-base font-bold text-[#2c3236]'
              >
                Quedarme
              </button>
              <button
                onClick={() => {
                  setConfirmandoSalida(false)
                  onVolver()
                }}
                className='h-14 flex-1 rounded-lg border border-[#b85c5c] text-base font-bold text-[#b85c5c]'
              >
                Salir igual
              </button>
            </div>
          </div>
        </div>
      )}
    </div>
  )
}
