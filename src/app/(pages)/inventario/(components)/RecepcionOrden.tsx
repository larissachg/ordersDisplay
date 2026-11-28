'use client'

import { useCallback, useEffect, useMemo, useRef, useState } from 'react'
import { ChevronLeft, ChevronRight, CloudOff, RefreshCw, Check } from 'lucide-react'
import { toast } from 'sonner'
import { TecladoNumerico } from './TecladoNumerico'
import { fmtNum } from './PestanasInventario'
import { entregaVencida, fechaDia, origenOrden, tituloOrden } from './PedidosPorLlegar'
import { SesionInventario } from '@/interfaces/Inventario'
import { LineaOrden, OrdenCompleta } from '@/interfaces/OrdenesCompra'
import { puedeRecibir } from '@/contants/ordenesCompra'
import { evaluarRecepcion } from '@/utils/ordenesCompra'
import { ResultadoEnvio, useColaReintento } from '@/hooks/useColaReintento'

const OBSERVACION_MAXIMA = 500
const AVISO_SIN_OBSERVACION = 'Contá qué pasó con los insumos marcados'

interface ValoresLinea {
  recibida: number
  notaProveedor: number | null
  observacion: string
}

interface EnvioLinea extends ValoresLinea {
  productoId: number
  nombre: string
}

type Campo = 'recibida' | 'nota'

const aNumero = (texto: string) => parseFloat(texto.replace(',', '.'))

// Diferencia con la misma tolerancia que el cierre del servidor
const difiere = (pedida: number, recibida: number) =>
  evaluarRecepcion([{ productoId: 0, pedida, recibida, observacion: '' }], '').conDiferencias

const textoDiferencia = (pedida: number, recibida: number) => {
  const d = Math.round((recibida - pedida) * 1000) / 1000
  return d < 0 ? `Faltan ${fmtNum(-d)}` : `Sobran ${fmtNum(d)}`
}

// Solo lo que compras efectivamente pidio; lo aceptado en pantalla pisa lo del servidor
const lineasDe = (orden: OrdenCompleta | null, locales: Map<number, ValoresLinea>) =>
  (orden?.lineas ?? [])
    .filter((l) => l.pedida !== null && l.pedida > 0)
    .map((l) => {
      const local = locales.get(l.productoId)
      const valores: ValoresLinea = local ?? {
        recibida: l.recibida ?? (l.pedida as number),
        notaProveedor: l.notaProveedor,
        observacion: l.observacion
      }
      return { linea: l, pedida: l.pedida as number, ...valores }
    })

const aEvaluar = (lineas: ReturnType<typeof lineasDe>) =>
  lineas.map((l) => ({
    productoId: l.linea.productoId,
    pedida: l.pedida,
    recibida: l.recibida,
    observacion: l.observacion
  }))

export const RecepcionOrden = ({
  pin,
  sesion,
  ordenId,
  onVolver,
  onRecibida
}: {
  pin: string
  sesion: SesionInventario
  ordenId: number
  onVolver: () => void
  onRecibida: () => void
}) => {
  const [orden, setOrden] = useState<OrdenCompleta | null>(null)
  const [errorCarga, setErrorCarga] = useState('')
  // Lo aceptado en pantalla (guardado o en cola) pisa lo que vino del servidor
  const [locales, setLocales] = useState<Map<number, ValoresLinea>>(new Map())
  const [resaltadas, setResaltadas] = useState<Set<number>>(new Set())
  const [obsGeneral, setObsGeneral] = useState('')
  const [enviando, setEnviando] = useState(false)
  // Hoja de carga de una linea
  const [activa, setActiva] = useState<LineaOrden | null>(null)
  const [campo, setCampo] = useState<Campo>('recibida')
  const [textos, setTextos] = useState<Record<Campo, string>>({ recibida: '', nota: '' })
  // Valor que vino precargado: la primera tecla lo reemplaza
  const previaRef = useRef<Record<Campo, boolean>>({ recibida: false, nota: false })
  const [previa, setPrevia] = useState<Record<Campo, boolean>>({ recibida: false, nota: false })
  const [obsLinea, setObsLinea] = useState('')
  const [guardandoLinea, setGuardandoLinea] = useState(false)

  const [confirmandoSalida, setConfirmandoSalida] = useState(false)

  const onVolverRef = useRef(onVolver)
  onVolverRef.current = onVolver
  // El primer 409 de una ronda de la cola ya avisa y sale; los siguientes se callan
  const salioRef = useRef(false)
  // Una respuesta que llega con la pantalla ya cerrada no avisa ni navega
  const montadoRef = useRef(true)
  useEffect(() => {
    montadoRef.current = true
    return () => {
      montadoRef.current = false
    }
  }, [])

  const leerOrden = useCallback(async (): Promise<OrdenCompleta | null> => {
    try {
      const resp = await fetch(`/api/inventario/ordenes/${ordenId}`, { headers: { 'x-kds-pin': pin } })
      return resp.ok ? await resp.json() : null
    } catch {
      return null
    }
  }, [ordenId, pin])

  const recargar = useCallback(async () => {
    const leida = await leerOrden()
    if (leida) {
      setOrden(leida)
      setErrorCarga('')
    } else {
      setErrorCarga('No se pudo cargar la orden')
    }
    return leida
  }, [leerOrden])

  useEffect(() => {
    recargar()
  }, [recargar])

  // Red o 5xx se reintenta; 409 la orden ya no esta pendiente; otro 4xx se muestra y no se repite
  const enviarLinea = useCallback(
    async (item: EnvioLinea): Promise<ResultadoEnvio> => {
      try {
        const resp = await fetch(`/api/inventario/ordenes/${ordenId}/lineas`, {
          method: 'PUT',
          body: JSON.stringify({
            pin,
            productoId: item.productoId,
            recibida: item.recibida,
            notaProveedor: item.notaProveedor,
            observacion: item.observacion
          }),
          signal: AbortSignal.timeout(15000)
        })
        if (resp.ok) return 'ok'
        if (resp.status >= 500) return 'reintentar'
        if (!montadoRef.current || (resp.status === 409 && salioRef.current)) return 'permanente'
        const data = await resp.json().catch(() => ({}))
        if (!montadoRef.current || (resp.status === 409 && salioRef.current)) return 'permanente'
        toast.error(data.error ?? 'No se pudo guardar la línea')
        if (resp.status === 409) {
          salioRef.current = true
          onVolverRef.current()
          return 'permanente'
        }
        // Lo rechazado no queda en pantalla: se vuelve a mostrar lo que tiene el servidor
        setLocales((prev) => {
          const nuevo = new Map(prev)
          nuevo.delete(item.productoId)
          return nuevo
        })
        await recargar()
        return 'permanente'
      } catch {
        return 'reintentar' // sin red
      }
    },
    [ordenId, pin, recargar]
  )

  const { pendientes, reintentando, guardar } = useColaReintento<EnvioLinea>({
    clave: (item) => item.productoId,
    enviar: enviarLinea,
    alVaciar: recargar
  })

  const pendientePorProducto = useMemo(() => new Set(pendientes.map((p) => p.productoId)), [pendientes])
  // Para leer el valor vigente despues de un await
  const pendientesRef = useRef(pendientes)
  pendientesRef.current = pendientes
  const localesRef = useRef(locales)
  localesRef.current = locales

  const editable = puedeRecibir(sesion.tipoUsuarioId) && orden?.orden.estado === 'Emitida'

  const lineas = useMemo(() => lineasDe(orden, locales), [orden, locales])

  const abrirLinea = (l: LineaOrden) => {
    if (!editable) return
    const actual = lineas.find((x) => x.linea.productoId === l.productoId)
    if (!actual) return
    setActiva(l)
    setCampo('recibida')
    setTextos({
      recibida: fmtNum(actual.recibida),
      nota: actual.notaProveedor !== null ? fmtNum(actual.notaProveedor) : ''
    })
    previaRef.current = { recibida: true, nota: actual.notaProveedor !== null }
    setPrevia({ ...previaRef.current })
    setObsLinea(actual.observacion)
  }

  const escribirDigito = useCallback(
    (tecla: string) => {
      const reemplazar = previaRef.current[campo]
      previaRef.current = { ...previaRef.current, [campo]: false }
      setPrevia({ ...previaRef.current })
      setTextos((t) => {
        // Una coma que reemplaza el valor precargado arranca un decimal: "0,"
        if (reemplazar && tecla === ',') return { ...t, [campo]: '0,' }
        const base = reemplazar ? '' : t[campo]
        if (tecla === ',' && (base.includes(',') || base === '')) return { ...t, [campo]: base }
        return { ...t, [campo]: base.length < 12 ? base + tecla : base }
      })
    },
    [campo]
  )

  const borrarDigito = useCallback(() => {
    previaRef.current = { ...previaRef.current, [campo]: false }
    setPrevia({ ...previaRef.current })
    setTextos((t) => ({ ...t, [campo]: t[campo].slice(0, -1) }))
  }, [campo])

  const aceptarLinea = async () => {
    if (activa === null || guardandoLinea) return
    const recibida = aNumero(textos.recibida)
    const nota = textos.nota === '' ? null : aNumero(textos.nota)
    if (!Number.isFinite(recibida) || recibida < 0 || (nota !== null && (!Number.isFinite(nota) || nota < 0))) {
      toast.error('Cantidad inválida')
      return
    }
    const enviada = activa
    const item: EnvioLinea = {
      productoId: activa.productoId,
      nombre: activa.nombre,
      recibida,
      notaProveedor: nota,
      observacion: obsLinea.trim()
    }
    setGuardandoLinea(true)
    const resultado = await guardar(item)
    if (!montadoRef.current) return
    setGuardandoLinea(false)
    // Un rechazo definitivo deja la hoja abierta: el usuario ve por que fallo
    if (resultado === 'permanente') return
    setLocales((prev) =>
      new Map(prev).set(item.productoId, {
        recibida: item.recibida,
        notaProveedor: item.notaProveedor,
        observacion: item.observacion
      })
    )
    setResaltadas((prev) => {
      const nuevo = new Set(prev)
      nuevo.delete(item.productoId)
      return nuevo
    })
    if (resultado === 'reintentar') toast.warning(`Sin conexión: ${item.nombre} se guarda apenas vuelva`)
    setActiva((a) => (a === enviada ? null : a))
  }

  const aceptarRef = useRef(aceptarLinea)
  aceptarRef.current = aceptarLinea

  // Teclado fisico en la hoja, como en la captura del conteo
  useEffect(() => {
    if (activa === null) return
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
      } else if (e.key === 'Escape') {
        if (!guardandoLinea) setActiva(null)
      } else if (e.key === 'Enter') {
        e.preventDefault()
        aceptarRef.current()
      }
    }
    window.addEventListener('keydown', alTeclear)
    return () => window.removeEventListener('keydown', alTeclear)
  }, [activa, escribirDigito, borrarDigito, guardandoLinea])

  const paraEvaluar = aEvaluar(lineas)

  const guardarRecepcion = async () => {
    if (enviando || pendientes.length > 0) return
    const evaluacion = evaluarRecepcion(paraEvaluar, obsGeneral)
    if (!evaluacion.ok) {
      if (evaluacion.sinObservacion.length > 0) {
        setResaltadas(new Set(evaluacion.sinObservacion))
        toast.error(AVISO_SIN_OBSERVACION)
      } else {
        toast.error('Hay cantidades inválidas')
      }
      return
    }
    setEnviando(true)
    try {
      const resp = await fetch(`/api/inventario/ordenes/${ordenId}/recibir`, {
        method: 'POST',
        body: JSON.stringify({ pin, observacion: obsGeneral.trim() }),
        signal: AbortSignal.timeout(15000)
      })
      const data = await resp.json().catch(() => ({}))
      if (!montadoRef.current) return
      if (resp.ok) {
        toast.success(data.message ?? 'Recepción guardada')
        onRecibida()
        return
      }
      if (resp.status === 409) {
        // Un reenvio tras perder la respuesta del primero: la recepcion ya era nuestra
        const actual = await leerOrden()
        if (!montadoRef.current) return
        if (actual?.orden.estado === 'Recibida') {
          if (actual.recibidaPorId === sesion.meseroId) toast.success('La recepción ya estaba guardada')
          else toast.error('La orden ya fue recibida por otra persona')
          onRecibida()
        } else {
          toast.error(data.error ?? 'La orden ya no está pendiente de recepción')
          onVolver()
        }
        return
      }
      toast.error(data.error ?? 'No se pudo guardar la recepción')
      // 400: la pantalla no coincidia con el servidor; manda lo del servidor salvo lo que esta en cola
      const leida = await recargar()
      if (!montadoRef.current) return
      const enCola = new Set(pendientesRef.current.map((p) => p.productoId))
      const vigentes = new Map(Array.from(localesRef.current).filter(([id]) => enCola.has(id)))
      setLocales(vigentes)
      const base = leida ? aEvaluar(lineasDe(leida, vigentes)) : paraEvaluar
      setResaltadas(new Set(evaluarRecepcion(base, '').sinObservacion))
    } catch {
      toast.error('Sin conexión con el servidor')
    } finally {
      setEnviando(false)
    }
  }

  if (orden === null) {
    return (
      <div className='flex flex-1 flex-col'>
        <BarraSuperior titulo={`Orden #${ordenId}`} onVolver={onVolver} />
        <p className='p-6 text-center font-semibold text-[#8b949b]'>
          {errorCarga !== '' ? <span className='text-[#b85c5c]'>{errorCarga}</span> : 'Cargando…'}
        </p>
      </div>
    )
  }

  const cab = orden.orden
  const vencida = entregaVencida(cab.fechaEntregaEstimada)
  const recibidaHoja = textos.recibida === '' ? 0 : aNumero(textos.recibida)
  const pedidaHoja = activa?.pedida ?? 0

  return (
    <div className='flex flex-1 flex-col overflow-hidden'>
      <BarraSuperior
        titulo={tituloOrden(cab)}
        onVolver={() => (pendientes.length > 0 ? setConfirmandoSalida(true) : onVolver())}
      />

      {pendientes.length > 0 && (
        <p className='flex items-center gap-2 bg-[#f7ecd2] px-4 py-2.5 text-[13px] font-semibold text-[#8a6d1f]'>
          {reintentando ? (
            <RefreshCw className='h-4 w-4 shrink-0 animate-spin' />
          ) : (
            <CloudOff className='h-4 w-4 shrink-0' />
          )}
          {pendientes.length} sin guardar, se reintenta solo
        </p>
      )}

      <div className='flex-1 overflow-y-auto pb-4'>
        <div className='mx-3 mt-3 rounded-[10px] bg-white px-4 py-3 shadow-sm'>
          <p className='text-[16px] font-bold text-[#2c3236]'>{origenOrden(cab)}</p>
          <p className={`text-sm font-semibold ${vencida ? 'text-[#b85c5c]' : 'text-[#8b949b]'}`}>
            {cab.fechaEntregaEstimada !== null
              ? `Llega el ${fechaDia(cab.fechaEntregaEstimada)}`
              : 'Sin fecha estimada'}
          </p>
          {cab.comentarios !== '' && (
            <p className='mt-1 text-[13px] font-semibold italic text-[#626e78]'>{cab.comentarios}</p>
          )}
        </div>

        {errorCarga !== '' && (
          <p className='px-4 pt-3 text-center font-semibold text-[#b85c5c]'>{errorCarga}</p>
        )}
        {!puedeRecibir(sesion.tipoUsuarioId) ? (
          <p className='mx-3 mt-3 rounded-lg bg-[#f7ecd2] px-3 py-2.5 text-[13px] font-semibold text-[#8a6d1f]'>
            Solo el almacenero puede registrar la recepción
          </p>
        ) : (
          cab.estado !== 'Emitida' && (
            <p className='mx-3 mt-3 rounded-lg bg-[#f7ecd2] px-3 py-2.5 text-[13px] font-semibold text-[#8a6d1f]'>
              Esta orden ya no está pendiente de recepción
            </p>
          )
        )}

        <div className='mx-3 mt-3 divide-y divide-[#eef0f1] rounded-[10px] bg-white shadow-sm'>
          {lineas.map(({ linea, pedida, recibida, notaProveedor, observacion }) => {
            const conDiferencia = difiere(pedida, recibida)
            const resaltada = resaltadas.has(linea.productoId)
            const pendiente = pendientePorProducto.has(linea.productoId)
            const detalle = [
              linea.presentacion,
              `Pedido: ${fmtNum(pedida)}`,
              notaProveedor !== null ? `Nota: ${fmtNum(notaProveedor)}` : ''
            ].filter((x) => x !== '')
            return (
              <button
                key={linea.detalleId}
                onClick={() => abrirLinea(linea)}
                disabled={!editable}
                className={`flex w-full items-center gap-3 px-4 py-3 text-left ${
                  resaltada ? 'bg-[#f8e9e9] ring-2 ring-inset ring-[#b85c5c]' : ''
                }`}
              >
                <span className='min-w-0 flex-1'>
                  <span className='block text-[15px] font-bold text-[#2c3236]'>{linea.nombre}</span>
                  <span className='block text-[13px] font-semibold text-[#8b949b]'>{detalle.join(' · ')}</span>
                  {conDiferencia && (
                    <span className='block text-[13px] font-bold text-[#8a6d1f]'>
                      {textoDiferencia(pedida, recibida)}
                    </span>
                  )}
                  {observacion !== '' && (
                    <span className='block text-[13px] font-semibold italic text-[#626e78]'>{observacion}</span>
                  )}
                </span>
                <span
                  className='flex items-center gap-1.5 rounded-full px-3.5 py-1.5'
                  style={{ backgroundColor: conDiferencia ? '#eac568' : '#80a76e' }}
                >
                  <span className='text-[17px] font-bold tabular-nums text-[#2c3236]'>{fmtNum(recibida)}</span>
                  {pendiente ? (
                    <CloudOff className='h-4 w-4 text-[#2c3236]' strokeWidth={2.5} />
                  ) : (
                    !conDiferencia && <Check className='h-4 w-4 text-[#2c3236]' strokeWidth={3} />
                  )}
                </span>
              </button>
            )
          })}
          {lineas.length === 0 && (
            <p className='px-4 py-4 text-center text-sm font-semibold text-[#8b949b]'>
              La orden no tiene insumos pedidos
            </p>
          )}
        </div>
      </div>

      {editable && (
        <div className='space-y-2 border-t border-[#dde0e3] bg-[#eef0f1] px-4 pb-5 pt-3'>
          <input
            value={obsGeneral}
            onChange={(e) => setObsGeneral(e.target.value)}
            maxLength={OBSERVACION_MAXIMA}
            placeholder='Observación de la recepción (opcional)'
            className='h-12 w-full rounded-lg border border-[#dde0e3] bg-white px-3.5 text-[15px] font-semibold text-[#2c3236] outline-none'
          />
          <button
            onClick={guardarRecepcion}
            disabled={pendientes.length > 0 || enviando}
            className='flex h-14 w-full items-center justify-center gap-2.5 rounded-lg bg-[#80a76e] text-lg font-bold text-[#2c3236] shadow-md disabled:opacity-50'
          >
            {enviando ? 'Guardando…' : 'Guardar recepción'}
          </button>
        </div>
      )}

      {activa !== null && (
        <div
          className='fixed inset-0 z-50 flex items-end bg-[#2c3236]/35'
          onClick={() => {
            if (!guardandoLinea) setActiva(null)
          }}
        >
          <div
            className='w-full space-y-3 rounded-t-2xl bg-white px-4 pb-6 pt-2.5 shadow-2xl'
            onClick={(e) => e.stopPropagation()}
          >
            <div className='mx-auto h-1.5 w-11 rounded-full bg-[#dde0e3]' />
            <div>
              <p className='text-lg font-bold text-[#2c3236]'>{activa.nombre}</p>
              <p className='text-[13px] font-semibold text-[#8b949b]'>
                Pedido: {fmtNum(pedidaHoja)}
                {activa.presentacion !== '' ? ` ${activa.presentacion}` : ''}
                {Number.isFinite(recibidaHoja) && difiere(pedidaHoja, recibidaHoja) && (
                  <span className='font-bold text-[#8a6d1f]'> · {textoDiferencia(pedidaHoja, recibidaHoja)}</span>
                )}
              </p>
            </div>
            <div className='grid grid-cols-2 gap-2.5'>
              <CampoCantidad
                etiqueta='Recibido'
                valor={textos.recibida === '' ? '0' : textos.recibida}
                activo={campo === 'recibida'}
                previa={previa.recibida}
                onElegir={() => setCampo('recibida')}
              />
              <CampoCantidad
                etiqueta='Según la nota del proveedor'
                valor={textos.nota === '' ? '-' : textos.nota}
                activo={campo === 'nota'}
                previa={previa.nota || textos.nota === ''}
                onElegir={() => setCampo('nota')}
              />
            </div>
            {/* Arriba del teclado: si va abajo, el teclado del sistema la tapa */}
            <input
              value={obsLinea}
              onChange={(e) => setObsLinea(e.target.value)}
              maxLength={OBSERVACION_MAXIMA}
              placeholder='Observación del insumo'
              className='h-12 w-full rounded-lg border border-[#dde0e3] px-3.5 text-[15px] font-semibold text-[#2c3236] outline-none'
            />
            <TecladoNumerico conComa onTecla={escribirDigito} onBorrar={borrarDigito} />
            <button
              onClick={aceptarLinea}
              disabled={textos.recibida === '' || guardandoLinea}
              className='flex h-14 w-full items-center justify-center gap-2.5 rounded-lg bg-[#80a76e] text-lg font-bold text-[#2c3236] disabled:opacity-50'
            >
              {guardandoLinea ? 'Guardando…' : 'Listo'}
              {!guardandoLinea && <ChevronRight className='h-5 w-5' strokeWidth={2.5} />}
            </button>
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
              Hay {pendientes.length} sin guardar. Si salís se pierde{pendientes.length === 1 ? '' : 'n'}.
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

const BarraSuperior = ({ titulo, onVolver }: { titulo: string; onVolver: () => void }) => (
  <div className='flex items-center gap-1.5 bg-[#626e78] py-1.5 pl-1 pr-3 text-white'>
    <button
      onClick={onVolver}
      aria-label='Volver a los pedidos por llegar'
      className='flex h-9 w-9 shrink-0 items-center justify-center rounded-lg'
    >
      <ChevronLeft className='h-5 w-5' strokeWidth={2.5} />
    </button>
    <p className='min-w-0 flex-1 truncate text-[15px] font-bold leading-tight'>{titulo}</p>
  </div>
)

// Caja de cantidad de la hoja: tocarla dirige el teclado a ese campo
const CampoCantidad = ({
  etiqueta,
  valor,
  activo,
  previa,
  onElegir
}: {
  etiqueta: string
  valor: string
  activo: boolean
  previa: boolean
  onElegir: () => void
}) => (
  <button
    onClick={onElegir}
    className={`flex flex-col items-start rounded-lg border-2 px-3 py-2 text-left ${
      activo ? 'border-[#80a76e]' : 'border-[#dde0e3]'
    }`}
  >
    <span className='text-[12px] font-bold leading-tight text-[#8b949b]'>{etiqueta}</span>
    <span
      className='text-3xl font-bold tabular-nums'
      style={{ color: previa ? '#8b949b' : '#2c3236' }}
    >
      {valor}
    </span>
  </button>
)
