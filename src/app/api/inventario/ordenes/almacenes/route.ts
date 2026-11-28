import { NextResponse } from 'next/server'
import { autenticarOrdenes } from '@/actions/inventario/ordenes/authOrdenes'
import { getAlmacenes } from '@/actions/inventario/getAlmacenes'

// Almacenes para una solicitud: la ruta de conteos le da 403 a quien solo solicita
export async function GET(request: Request) {
  try {
    const auth = await autenticarOrdenes(request.headers.get('x-kds-pin'), 'solicitar')
    if ('error' in auth) return auth.error
    return NextResponse.json(await getAlmacenes(auth.sesion.meseroId), { status: 200 })
  } catch (error) {
    console.error('Error al obtener almacenes de la solicitud:', error)
    return NextResponse.json({ error: 'Error al obtener almacenes' }, { status: 500 })
  }
}
