import { NextResponse } from 'next/server'
import { autenticarOrdenes } from '@/actions/inventario/ordenes/authOrdenes'
import { listarPorLlegar } from '@/actions/inventario/ordenes/recepcion'

export async function GET(request: Request) {
  try {
    const auth = await autenticarOrdenes(request.headers.get('x-kds-pin'), 'ver')
    if ('error' in auth) return auth.error
    return NextResponse.json(await listarPorLlegar(), { status: 200 })
  } catch (error) {
    console.error('Error al listar pedidos por llegar:', error)
    return NextResponse.json({ error: 'Error al obtener los pedidos por llegar' }, { status: 500 })
  }
}
