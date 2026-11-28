import { NextResponse } from 'next/server'
import { autenticarOrdenes } from '@/actions/inventario/ordenes/authOrdenes'
import {
  NO_PENDIENTE,
  guardarLineaRecepcion,
  validarLineaRecepcion
} from '@/actions/inventario/ordenes/recepcion'

// 400 dato invalido, 409 la orden ya no esta Emitida: ninguno de los dos se reintenta
export async function PUT(request: Request, { params }: { params: Promise<{ id: string }> }) {
  try {
    const { id } = await params
    const ordenId = parseInt(id, 10)
    if (!Number.isInteger(ordenId) || ordenId <= 0) {
      return NextResponse.json({ error: 'id inválido' }, { status: 400 })
    }
    const { pin, productoId, recibida, notaProveedor, observacion } = await request.json()
    const auth = await autenticarOrdenes(pin, 'recibir')
    if ('error' in auth) return auth.error
    const linea = { productoId, recibida, notaProveedor: notaProveedor ?? null, observacion: observacion ?? '' }
    const invalida = validarLineaRecepcion(linea)
    if (invalida) return NextResponse.json({ error: invalida }, { status: 400 })
    const resultado = await guardarLineaRecepcion(ordenId, linea)
    if (!resultado.ok) {
      const status = resultado.mensaje === NO_PENDIENTE ? 409 : 400
      return NextResponse.json({ error: resultado.mensaje }, { status })
    }
    return NextResponse.json({ message: resultado.mensaje }, { status: 200 })
  } catch (error) {
    console.error('Error al guardar la línea de recepción:', error)
    return NextResponse.json({ error: 'Error al guardar la línea' }, { status: 500 })
  }
}
