// Estados, modos y roles del modulo de ordenes de compra (spec 2026-11-27).
// Import relativo a proposito: el script de sanidad corre con npx tsx fuera de Next.
import { EstadoOrden } from '../interfaces/OrdenesCompra'

// Texto exacto compartido con Restotech
export const ESTADOS_ORDEN: readonly EstadoOrden[] = [
  'Solicitada',
  'Atendida',
  'Emitida',
  'Recibida',
  'Ingresada',
  'Anulada'
]

const ROLES_SUPERVISAR = [1, 7]
const ROLES_RECIBIR = [1, 7, 8]

// Modo 1 un solo local, 2 sucursal; 0 apagado y 3 CP no muestran el modulo
export const moduloOrdenesActivo = (modo: number) => modo === 1 || modo === 2

// Modo 1: cualquier tipo; modo 2: solo supervisores
export const puedeSolicitar = (tipo: number, modo: number) =>
  modo === 1 || (modo === 2 && ROLES_SUPERVISAR.includes(tipo))

export const puedeRecibir = (tipo: number) => ROLES_RECIBIR.includes(tipo)
export const veValoresDeStock = (tipo: number) => ROLES_SUPERVISAR.includes(tipo)
