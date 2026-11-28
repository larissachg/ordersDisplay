import { NextResponse } from 'next/server'
import { validarPin } from '@/actions/inventario/validarPin'
import { puedeContar, puedeVerDiferencias } from '@/contants/inventario'
import { moduloOrdenesActivo } from '@/contants/ordenesCompra'
import { getConfigOrdenes } from '@/actions/inventario/ordenes/config'

// Si leer el modo falla, esta ruta lo trata como modulo apagado: sigue el 403 de siempre
async function moduloOrdenesActivoSinFallar(): Promise<boolean> {
  try {
    return moduloOrdenesActivo((await getConfigOrdenes()).modo)
  } catch (error) {
    console.error('No se pudo leer el modo de pedidos:', error)
    return false
  }
}

export async function POST(request: Request) {
  try {
    const { pin } = await request.json()
    if (typeof pin !== 'string') {
      return NextResponse.json({ error: 'pin es requerido' }, { status: 400 })
    }
    const sesion = await validarPin(pin)
    if (!sesion) {
      return NextResponse.json({ error: 'Código incorrecto' }, { status: 401 })
    }
    // Con el modulo de pedidos activo cualquier usuario activo entra (ve Pedidos por llegar)
    if (
      !puedeContar(sesion.tipoUsuarioId) &&
      !puedeVerDiferencias(sesion.tipoUsuarioId) &&
      !(await moduloOrdenesActivoSinFallar())
    ) {
      return NextResponse.json({ error: 'Sin permiso para inventario' }, { status: 403 })
    }
    return NextResponse.json(sesion, { status: 200 })
  } catch (error) {
    console.error('Error en sesion de inventario:', error)
    return NextResponse.json({ error: 'Error al validar la sesión' }, { status: 500 })
  }
}
