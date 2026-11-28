'use client'

import { useCallback, useEffect, useState } from 'react'
import { ChevronRight } from 'lucide-react'
import { SesionInventario } from '@/interfaces/Inventario'
import { OrdenResumen } from '@/interfaces/OrdenesCompra'

// '2026-11-27 00:00:00' -> '27/11'
export const fechaDia = (fecha: string) => `${fecha.slice(8, 10)}/${fecha.slice(5, 7)}`

// Fecha del dispositivo como 'YYYY-MM-DD', para comparar con la del servidor
const hoy = () => {
  const d = new Date()
  const dos = (n: number) => String(n).padStart(2, '0')
  return `${d.getFullYear()}-${dos(d.getMonth() + 1)}-${dos(d.getDate())}`
}

// Vencida: la entrega estimada es de un dia anterior a hoy
export const entregaVencida = (fecha: string | null) => fecha !== null && fecha.slice(0, 10) < hoy()

export const tituloOrden = (o: OrdenResumen) => `Orden #${o.nro ?? o.ordenId}`
export const origenOrden = (o: OrdenResumen) => (o.proveedor !== '' ? o.proveedor : 'Despacho del centro')

// Ordenes Emitidas que la sucursal tiene que recibir. Sin costos.
export const PedidosPorLlegar = ({
  pin,
  sesion,
  onAbrir
}: {
  pin: string
  sesion: SesionInventario
  onAbrir: (ordenId: number) => void
}) => {
  void sesion
  const [ordenes, setOrdenes] = useState<OrdenResumen[]>([])
  const [cargando, setCargando] = useState(true)
  const [error, setError] = useState('')

  const cargar = useCallback(async () => {
    try {
      const resp = await fetch('/api/inventario/ordenes/por-llegar', { headers: { 'x-kds-pin': pin } })
      if (!resp.ok) throw new Error()
      setOrdenes(await resp.json())
      setError('')
    } catch {
      setError('No se pudieron cargar los pedidos')
    } finally {
      setCargando(false)
    }
  }, [pin])

  useEffect(() => {
    cargar()
  }, [cargar])

  return (
    <div className='flex flex-1 flex-col overflow-hidden'>
      <div className='flex-1 space-y-2.5 overflow-y-auto px-4 py-4'>
        {cargando && <p className='text-center text-[#8b949b]'>Cargando…</p>}
        {error !== '' && <p className='text-center font-semibold text-[#b85c5c]'>{error}</p>}
        {!cargando && error === '' && ordenes.length === 0 && (
          <p className='pt-8 text-center font-semibold text-[#8b949b]'>No hay pedidos por llegar</p>
        )}

        {ordenes.map((o) => {
          const vencida = entregaVencida(o.fechaEntregaEstimada)
          return (
            <button
              key={o.ordenId}
              onClick={() => onAbrir(o.ordenId)}
              className='flex w-full items-center gap-3 rounded-[10px] bg-white p-4 text-left shadow-sm'
            >
              <span className='min-w-0 flex-1'>
                <span className='block truncate text-lg font-bold text-[#2c3236]'>{tituloOrden(o)}</span>
                <span className='block truncate text-[15px] font-semibold text-[#626e78]'>{origenOrden(o)}</span>
                <span className='mt-1 block text-sm font-semibold text-[#8b949b]'>
                  <span className={vencida ? 'font-bold text-[#b85c5c]' : ''}>
                    {o.fechaEntregaEstimada !== null
                      ? `Llega el ${fechaDia(o.fechaEntregaEstimada)}`
                      : 'Sin fecha estimada'}
                  </span>
                  {' · '}
                  {o.cantidadLineas} insumo{o.cantidadLineas === 1 ? '' : 's'}
                </span>
                {o.comentarios !== '' && (
                  <span className='mt-1 block text-[13px] font-semibold italic text-[#626e78]'>
                    {o.comentarios}
                  </span>
                )}
              </span>
              <ChevronRight className='h-4 w-4 shrink-0 text-[#b6bcc1]' />
            </button>
          )
        })}
      </div>
    </div>
  )
}
