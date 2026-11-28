import { NextResponse } from 'next/server'
import { autenticarOrdenes } from '@/actions/inventario/ordenes/authOrdenes'
import {
  editarSolicitud,
  getOrden,
  getSolicitanteOrden
} from '@/actions/inventario/ordenes/solicitudes'
import { veValoresDeStock } from '@/contants/ordenesCompra'

export async function GET(request: Request, { params }: { params: Promise<{ id: string }> }) {
  try {
    const { id } = await params
    const ordenId = parseInt(id, 10)
    if (!Number.isInteger(ordenId) || ordenId <= 0) {
      return NextResponse.json({ error: 'id inválido' }, { status: 400 })
    }
    const auth = await autenticarOrdenes(request.headers.get('x-kds-pin'), 'solicitar')
    if ('error' in auth) return auth.error
    const { meseroId, tipoUsuarioId } = auth.sesion
    const solicitante = await getSolicitanteOrden(ordenId)
    if (!solicitante) return NextResponse.json({ error: 'La solicitud no existe' }, { status: 404 })
    // veValoresDeStock: tipos 1 y 7, los que supervisan
    const supervisa = veValoresDeStock(tipoUsuarioId)
    if (!supervisa && solicitante.solicitadaPorId !== meseroId) {
      return NextResponse.json({ error: 'Sin permiso' }, { status: 403 })
    }
    const orden = await getOrden(ordenId, supervisa)
    if (!orden) return NextResponse.json({ error: 'La solicitud no existe' }, { status: 404 })
    return NextResponse.json(orden, { status: 200 })
  } catch (error) {
    console.error('Error al obtener la solicitud:', error)
    return NextResponse.json({ error: 'Error al obtener la solicitud' }, { status: 500 })
  }
}

export async function PUT(request: Request, { params }: { params: Promise<{ id: string }> }) {
  try {
    const { id } = await params
    const ordenId = parseInt(id, 10)
    if (!Number.isInteger(ordenId) || ordenId <= 0) {
      return NextResponse.json({ error: 'id inválido' }, { status: 400 })
    }
    const { pin, lineas } = await request.json()
    const auth = await autenticarOrdenes(pin, 'solicitar')
    if ('error' in auth) return auth.error
    const resultado = await editarSolicitud(ordenId, auth.sesion, lineas)
    if (!resultado.ok) return NextResponse.json({ error: resultado.mensaje }, { status: 409 })
    return NextResponse.json({ message: resultado.mensaje }, { status: 200 })
  } catch (error) {
    console.error('Error al editar la solicitud:', error)
    return NextResponse.json({ error: 'Error al editar la solicitud' }, { status: 500 })
  }
}
