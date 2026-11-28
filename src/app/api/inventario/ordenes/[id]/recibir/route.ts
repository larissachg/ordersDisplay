import { NextResponse } from 'next/server'
import { autenticarOrdenes } from '@/actions/inventario/ordenes/authOrdenes'
import { NO_PENDIENTE, cerrarRecepcion } from '@/actions/inventario/ordenes/recepcion'

// 409 solo cuando otro gano la orden; faltas de observacion o cantidades invalidas, 400
export async function POST(request: Request, { params }: { params: Promise<{ id: string }> }) {
  try {
    const { id } = await params
    const ordenId = parseInt(id, 10)
    if (!Number.isInteger(ordenId) || ordenId <= 0) {
      return NextResponse.json({ error: 'id inválido' }, { status: 400 })
    }
    const { pin, observacion } = await request.json()
    const auth = await autenticarOrdenes(pin, 'recibir')
    if ('error' in auth) return auth.error
    const resultado = await cerrarRecepcion(ordenId, auth.sesion, typeof observacion === 'string' ? observacion : '')
    if (!resultado.ok) {
      const status = resultado.mensaje === NO_PENDIENTE ? 409 : 400
      return NextResponse.json({ error: resultado.mensaje }, { status })
    }
    return NextResponse.json(
      { message: resultado.mensaje, conDiferencias: resultado.conDiferencias === true },
      { status: 200 }
    )
  } catch (error) {
    console.error('Error al cerrar la recepción:', error)
    return NextResponse.json({ error: 'Error al guardar la recepción' }, { status: 500 })
  }
}
