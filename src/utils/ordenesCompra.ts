// Logica pura de ordenes de compra: sin BD, sin fetch. Spec 2026-11-27.
// Import relativo a proposito: el script de sanidad corre con npx tsx fuera de Next.
import {
  AbastecimientoProducto,
  EvaluacionRecepcion,
  GrupoOrigen,
  LineaRecepcion,
  LineaSolicitud,
  PeriodoAbastecimiento
} from '../interfaces/OrdenesCompra'

const TOLERANCIA_RECEPCION = 0.0005

export const redondear3 = (n: number) => Math.round(n * 1000) / 1000

// Solo el tipo 2 con proveedor principal va a su proveedor; todo lo demas al grupo null
export function separarPorOrigen(
  lineas: LineaSolicitud[],
  abastecimiento: Map<number, AbastecimientoProducto>
): GrupoOrigen[] {
  const grupos = new Map<number | null, LineaSolicitud[]>()
  for (const linea of lineas) {
    const a = abastecimiento.get(linea.productoId)
    const proveedorId =
      a && a.tipoAbastecimiento === 2 && a.proveedorPrincipalId != null
        ? a.proveedorPrincipalId
        : null
    const grupo = grupos.get(proveedorId)
    if (grupo) grupo.push(linea)
    else grupos.set(proveedorId, [linea])
  }
  return Array.from(grupos.entries())
    .map(([proveedorId, ls]) => ({ proveedorId, lineas: ls }))
    .sort((x, y) => {
      if (x.proveedorId === null) return -1
      if (y.proveedorId === null) return 1
      return x.proveedorId - y.proveedorId
    })
}

// Mismo conjunto de productos y cantidades, sin importar el orden
export function mismasLineas(a: LineaSolicitud[], b: LineaSolicitud[]): boolean {
  if (a.length !== b.length) return false
  const mapa = new Map(a.map((l) => [l.productoId, l.cantidad]))
  const mapaB = new Map(b.map((l) => [l.productoId, l.cantidad]))
  if (mapa.size !== a.length || mapaB.size !== b.length) return false
  return b.every((l) => mapa.has(l.productoId) && mapa.get(l.productoId) === l.cantidad)
}

export function validarLineasSolicitud(
  lineas: unknown
): { ok: true; lineas: LineaSolicitud[] } | { ok: false; mensaje: string } {
  if (!Array.isArray(lineas) || lineas.length === 0)
    return { ok: false, mensaje: 'Agregá al menos un insumo.' }
  const vistos = new Set<number>()
  const salida: LineaSolicitud[] = []
  for (const l of lineas) {
    const productoId = l?.productoId
    const cantidad = l?.cantidad
    if (!Number.isInteger(productoId) || productoId <= 0)
      return { ok: false, mensaje: 'Hay un insumo inválido.' }
    if (vistos.has(productoId))
      return { ok: false, mensaje: 'Hay un insumo repetido.' }
    if (typeof cantidad !== 'number' || !Number.isFinite(cantidad) || redondear3(cantidad) <= 0)
      return { ok: false, mensaje: 'Revisá las cantidades: tienen que ser mayores a 0.' }
    vistos.add(productoId)
    salida.push({ productoId, cantidad: redondear3(cantidad) })
  }
  return { ok: true, lineas: salida }
}

export function evaluarRecepcion(
  lineas: LineaRecepcion[],
  observacionGeneral: string
): EvaluacionRecepcion {
  const hayObsGeneral = observacionGeneral.trim() !== ''
  let invalida = false
  let conDiferencias = false
  const sinObservacion: number[] = []
  const finales: { productoId: number; recibida: number }[] = []
  for (const l of lineas) {
    const recibida = l.recibida === null ? l.pedida : l.recibida
    if (!Number.isFinite(recibida) || recibida < 0) invalida = true
    const difiere = Math.abs(recibida - l.pedida) > TOLERANCIA_RECEPCION
    if (difiere) {
      conDiferencias = true
      if (l.observacion.trim() === '') sinObservacion.push(l.productoId)
    }
    finales.push({ productoId: l.productoId, recibida })
  }
  const faltaObservacion = !hayObsGeneral && sinObservacion.length > 0
  return {
    ok: !invalida && !faltaObservacion,
    conDiferencias,
    sinObservacion: hayObsGeneral ? [] : sinObservacion,
    finales
  }
}

// Primer periodo distinto del actual que cubra alguno de los siete dias siguientes
export function periodoQueSigue(
  periodos: PeriodoAbastecimiento[],
  diaIso: number
): PeriodoAbastecimiento | null {
  if (periodos.length === 0) return null
  const actual = periodos.find((p) => p.dias.includes(String(diaIso))) ?? null
  for (let i = 1; i <= 7; i++) {
    const dia = ((diaIso - 1 + i) % 7) + 1
    const siguiente = periodos.find(
      (p) => p !== actual && p.dias.includes(String(dia))
    )
    if (siguiente) return siguiente
  }
  return actual
}

// null significa que el insumo no entra en la solicitud
export function calcularSugerido(
  stock: number,
  minimo: number | null,
  maximo: number | null,
  regla: 1 | 2
): number | null {
  if (minimo === null || minimo <= 0 || stock > minimo) return null
  const objetivo =
    regla === 2 || maximo === null || maximo < minimo ? minimo : maximo
  const sugerido = redondear3(objetivo - stock)
  return sugerido > 0 ? sugerido : null
}
