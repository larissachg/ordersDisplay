'use client'

import { useCallback, useEffect, useState } from 'react'
import { Plus, ChevronRight } from 'lucide-react'
import { toast } from 'sonner'
import { AlmacenInventario, SesionInventario } from '@/interfaces/Inventario'
import { OrdenResumen } from '@/interfaces/OrdenesCompra'

// '2026-11-27 16:57:44' -> '27/11 16:57'
const fechaCorta = (fecha: string) =>
  fecha.length >= 16 ? `${fecha.slice(8, 10)}/${fecha.slice(5, 7)} ${fecha.slice(11, 16)}` : fecha

export const ListaSolicitudes = ({
  pin,
  sesion,
  onAbrir,
  onNueva
}: {
  pin: string
  sesion: SesionInventario
  onAbrir: (ordenId: number, almacenId: number) => void
  onNueva: (almacenId: number) => void
}) => {
  void sesion
  const [solicitudes, setSolicitudes] = useState<OrdenResumen[]>([])
  const [cargando, setCargando] = useState(true)
  const [error, setError] = useState('')
  const [almacenes, setAlmacenes] = useState<AlmacenInventario[] | null>(null)
  const [buscandoAlmacenes, setBuscandoAlmacenes] = useState(false)

  const cargar = useCallback(async () => {
    try {
      const resp = await fetch('/api/inventario/ordenes/solicitudes', {
        headers: { 'x-kds-pin': pin }
      })
      if (!resp.ok) throw new Error()
      setSolicitudes(await resp.json())
      setError('')
    } catch {
      setError('No se pudieron cargar las solicitudes')
    } finally {
      setCargando(false)
    }
  }, [pin])

  useEffect(() => {
    cargar()
  }, [cargar])

  // Un solo almacen abre directo; varios piden elegir en la hoja inferior
  const nueva = async () => {
    if (buscandoAlmacenes) return
    setBuscandoAlmacenes(true)
    try {
      const resp = await fetch('/api/inventario/ordenes/almacenes', { headers: { 'x-kds-pin': pin } })
      if (!resp.ok) throw new Error()
      const lista: AlmacenInventario[] = await resp.json()
      if (lista.length === 0) toast.error('El POS no tiene almacenes configurados')
      else if (lista.length === 1) onNueva(lista[0].almacenId)
      else setAlmacenes(lista)
    } catch {
      toast.error('No se pudieron cargar los almacenes')
    } finally {
      setBuscandoAlmacenes(false)
    }
  }

  return (
    <div className='flex flex-1 flex-col overflow-hidden'>
      <div className='flex-1 space-y-2.5 overflow-y-auto px-4 pt-4'>
        {cargando && <p className='text-center text-[#8b949b]'>Cargando…</p>}
        {error !== '' && <p className='text-center font-semibold text-[#b85c5c]'>{error}</p>}
        {!cargando && error === '' && solicitudes.length === 0 && (
          <p className='pt-8 text-center font-semibold text-[#8b949b]'>No hay solicitudes pendientes</p>
        )}

        {solicitudes.map((s) => (
          <button
            key={s.ordenId}
            onClick={() => onAbrir(s.ordenId, s.almacenId)}
            className='flex w-full items-center gap-3 rounded-[10px] bg-white p-4 text-left shadow-sm'
          >
            <span className='min-w-0 flex-1'>
              <span className='block truncate text-lg font-bold text-[#2c3236]'>
                {s.proveedor !== '' ? s.proveedor : 'Sin proveedor directo'}
              </span>
              <span className='mt-1 block text-sm font-semibold text-[#8b949b]'>
                {s.almacen} · {s.solicitadaPor} · {fechaCorta(s.fechaSolicitud)} ·{' '}
                {s.cantidadLineas} insumo{s.cantidadLineas === 1 ? '' : 's'}
              </span>
            </span>
            <ChevronRight className='h-4 w-4 shrink-0 text-[#b6bcc1]' />
          </button>
        ))}
      </div>

      <div className='px-4 pb-5 pt-3.5'>
        <button
          onClick={nueva}
          disabled={buscandoAlmacenes}
          className='flex h-14 w-full items-center justify-center gap-2.5 rounded-lg bg-[#80a76e] text-lg font-bold text-[#2c3236] shadow-md disabled:opacity-60'
        >
          <Plus className='h-5 w-5' strokeWidth={2.5} />
          Nueva solicitud
        </button>
      </div>

      {almacenes !== null && (
        <div
          className='fixed inset-0 z-50 flex items-end bg-[#2c3236]/35'
          onClick={() => setAlmacenes(null)}
        >
          <div
            className='w-full space-y-3 rounded-t-2xl bg-white p-4 pb-6 shadow-2xl'
            onClick={(e) => e.stopPropagation()}
          >
            <div className='mx-auto h-1.5 w-11 rounded-full bg-[#dde0e3]' />
            <h2 className='text-lg font-bold text-[#2c3236]'>¿Para qué almacén?</h2>
            <div className='space-y-2'>
              {almacenes.map((a) => (
                <button
                  key={a.almacenId}
                  onClick={() => {
                    setAlmacenes(null)
                    onNueva(a.almacenId)
                  }}
                  className='flex h-14 w-full items-center justify-between rounded-lg border border-[#dde0e3] px-4 text-left text-base font-bold text-[#2c3236] active:bg-[#eef0f1]'
                >
                  {a.nombre}
                  <ChevronRight className='h-4 w-4 text-[#b6bcc1]' />
                </button>
              ))}
            </div>
          </div>
        </div>
      )}
    </div>
  )
}
