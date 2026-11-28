import { NextResponse } from 'next/server'
import { autenticarOrdenes } from '@/actions/inventario/ordenes/authOrdenes'
import { anularSolicitud } from '@/actions/inventario/ordenes/solicitudes'

export async function POST(request: Request, { params }: { params: Promise<{ id: string }> }) {
  try {
    const { id } = await params
    const ordenId = parseInt(id, 10)
    if (!Number.isInteger(ordenId) || ordenId <= 0) {
      return NextResponse.json({ error: 'id inválido' }, { status: 400 })
    }
    const { pin, motivo } = await request.json()
    const auth = await autenticarOrdenes(pin, 'solicitar')
    if ('error' in auth) return auth.error
    const resultado = await anularSolicitud(ordenId, auth.sesion, motivo)
    if (!resultado.ok) return NextResponse.json({ error: resultado.mensaje }, { status: 409 })
    return NextResponse.json({ message: resultado.mensaje }, { status: 200 })
  } catch (error) {
    console.error('Error al anular la solicitud:', error)
    return NextResponse.json({ error: 'Error al anular la solicitud' }, { status: 500 })
  }
}
