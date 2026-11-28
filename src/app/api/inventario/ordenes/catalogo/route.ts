import { NextResponse } from 'next/server'
import { autenticarOrdenes } from '@/actions/inventario/ordenes/authOrdenes'
import { getCatalogoSolicitud } from '@/actions/inventario/ordenes/solicitudes'
import { getAlmacenes } from '@/actions/inventario/getAlmacenes'
import { veValoresDeStock } from '@/contants/ordenesCompra'

export async function GET(request: Request) {
  try {
    const almacenId = Number(new URL(request.url).searchParams.get('almacenId'))
    if (!Number.isInteger(almacenId) || almacenId <= 0) {
      return NextResponse.json({ error: 'almacenId inválido' }, { status: 400 })
    }
    const auth = await autenticarOrdenes(request.headers.get('x-kds-pin'), 'solicitar')
    if ('error' in auth) return auth.error
    const almacenes = await getAlmacenes(auth.sesion.meseroId)
    if (!almacenes.some((a) => a.almacenId === almacenId)) {
      return NextResponse.json({ error: 'Almacén no disponible' }, { status: 403 })
    }
    const catalogo = await getCatalogoSolicitud(almacenId, veValoresDeStock(auth.sesion.tipoUsuarioId))
    return NextResponse.json(catalogo, { status: 200 })
  } catch (error) {
    console.error('Error al obtener el catálogo de la solicitud:', error)
    return NextResponse.json({ error: 'Error al obtener el catálogo' }, { status: 500 })
  }
}
