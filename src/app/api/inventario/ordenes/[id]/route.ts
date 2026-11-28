import { NextResponse } from 'next/server'
import { autenticarOrdenes } from '@/actions/inventario/ordenes/authOrdenes'
import { getOrdenParaRecibir } from '@/actions/inventario/ordenes/recepcion'

// Detalle para recibir: sin valores de stock para nadie
export async function GET(request: Request, { params }: { params: Promise<{ id: string }> }) {
  try {
    const { id } = await params
    const ordenId = parseInt(id, 10)
    if (!Number.isInteger(ordenId) || ordenId <= 0) {
      return NextResponse.json({ error: 'id inválido' }, { status: 400 })
    }
    const auth = await autenticarOrdenes(request.headers.get('x-kds-pin'), 'ver')
    if ('error' in auth) return auth.error
    const orden = await getOrdenParaRecibir(ordenId)
    if (!orden) return NextResponse.json({ error: 'La orden no existe' }, { status: 404 })
    return NextResponse.json(orden, { status: 200 })
  } catch (error) {
    console.error('Error al obtener la orden:', error)
    return NextResponse.json({ error: 'Error al obtener la orden' }, { status: 500 })
  }
}
