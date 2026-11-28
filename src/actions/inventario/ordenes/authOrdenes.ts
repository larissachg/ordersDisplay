import { NextResponse } from 'next/server'
import { validarPin } from '../validarPin'
import { getConfigOrdenes } from './config'
import { moduloOrdenesActivo, puedeSolicitar, puedeRecibir } from '@/contants/ordenesCompra'
import { ConfigOrdenes } from '@/interfaces/OrdenesCompra'
import { SesionInventario } from '@/interfaces/Inventario'

export type PermisoOrdenes = 'ver' | 'solicitar' | 'recibir'

// Auth de las rutas de ordenes: PIN por header (GET) o por body (mutaciones).
// 'ver' alcanza con usuario activo y modulo activo.
export async function autenticarOrdenes(
  pin: string | null | undefined,
  permiso: PermisoOrdenes
): Promise<{ sesion: SesionInventario; config: ConfigOrdenes } | { error: NextResponse }> {
  if (typeof pin !== 'string' || pin.length === 0) {
    return { error: NextResponse.json({ error: 'pin es requerido' }, { status: 400 }) }
  }
  const sesion = await validarPin(pin)
  if (!sesion) {
    return { error: NextResponse.json({ error: 'Código incorrecto' }, { status: 401 }) }
  }
  const config = await getConfigOrdenes()
  if (!moduloOrdenesActivo(config.modo)) {
    return { error: NextResponse.json({ error: 'Módulo de pedidos apagado' }, { status: 403 }) }
  }
  const sinPermiso =
    (permiso === 'solicitar' && !puedeSolicitar(sesion.tipoUsuarioId, config.modo)) ||
    (permiso === 'recibir' && !puedeRecibir(sesion.tipoUsuarioId))
  if (sinPermiso) {
    return { error: NextResponse.json({ error: 'Sin permiso' }, { status: 403 }) }
  }
  return { sesion, config }
}
