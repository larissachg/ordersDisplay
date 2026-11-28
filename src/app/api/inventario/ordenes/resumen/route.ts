import { NextResponse } from 'next/server'
import { validarPin } from '@/actions/inventario/validarPin'
import { getResumenOrdenes } from '@/actions/inventario/ordenes/config'

// Sin autenticarOrdenes: con el modulo apagado contesta 200 con modo 0.
export async function GET(request: Request) {
  try {
    const pin = request.headers.get('x-kds-pin')
    if (!pin) return NextResponse.json({ error: 'pin es requerido' }, { status: 400 })
    const sesion = await validarPin(pin)
    if (!sesion) return NextResponse.json({ error: 'Código incorrecto' }, { status: 401 })
    return NextResponse.json(await getResumenOrdenes(), { status: 200 })
  } catch (error) {
    console.error('Error al obtener el resumen de pedidos:', error)
    return NextResponse.json({ error: 'Error al obtener el resumen de pedidos' }, { status: 500 })
  }
}
