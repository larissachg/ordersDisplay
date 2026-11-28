import { NextResponse } from 'next/server'
import { autenticarOrdenes } from '@/actions/inventario/ordenes/authOrdenes'
import { crearSolicitud, listarSolicitudes } from '@/actions/inventario/ordenes/solicitudes'
import { validarLineasSolicitud } from '@/utils/ordenesCompra'

export async function GET(request: Request) {
  try {
    const auth = await autenticarOrdenes(request.headers.get('x-kds-pin'), 'solicitar')
    if ('error' in auth) return auth.error
    return NextResponse.json(await listarSolicitudes(auth.sesion), { status: 200 })
  } catch (error) {
    console.error('Error al listar solicitudes:', error)
    return NextResponse.json({ error: 'Error al obtener las solicitudes' }, { status: 500 })
  }
}

export async function POST(request: Request) {
  try {
    const { pin, almacenId, lineas } = await request.json()
    const auth = await autenticarOrdenes(pin, 'solicitar')
    if ('error' in auth) return auth.error
    if (!Number.isInteger(almacenId) || almacenId <= 0) {
      return NextResponse.json({ error: 'almacenId inválido' }, { status: 400 })
    }
    const validas = validarLineasSolicitud(lineas)
    if (!validas.ok) return NextResponse.json({ error: validas.mensaje }, { status: 400 })
    const resultado = await crearSolicitud(auth.sesion, almacenId, validas.lineas)
    if (!resultado.ok) return NextResponse.json({ error: resultado.mensaje }, { status: 409 })
    return NextResponse.json(
      { ordenIds: resultado.ordenIds ?? [], duplicada: resultado.duplicada === true },
      { status: 201 }
    )
  } catch (error) {
    console.error('Error al crear la solicitud:', error)
    return NextResponse.json({ error: 'Error al enviar la solicitud' }, { status: 500 })
  }
}
