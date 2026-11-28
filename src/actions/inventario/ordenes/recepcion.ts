import sql from 'mssql'
import moment from 'moment-timezone'
import { getPool } from '../../db'
import { SELECT_RESUMEN, aResumen, getOrden } from './solicitudes'
import { evaluarRecepcion, redondear3 } from '../../../utils/ordenesCompra'
import { LineaRecepcion, OrdenCompleta, OrdenResumen, ResultadoOrden } from '../../../interfaces/OrdenesCompra'
import { SesionInventario } from '../../../interfaces/Inventario'

// Pedidos por llegar y recepcion (spec 2026-11-27). Imports relativos: lo usa
// scripts/test-ordenesE2E.ts con tsx. No toca Productos.Stock<N>: el ingreso lo hace Restotech.

const OBSERVACION_MAXIMA = 500

// Las rutas lo distinguen de un error de datos: otro gano la orden (409, no se reintenta)
export const NO_PENDIENTE = 'La orden ya no está pendiente de recepción'

export interface LineaRecepcionEntrada {
  productoId: number
  recibida: number
  notaProveedor: number | null
  observacion: string
}

const cantidadValida = (n: unknown): n is number => typeof n === 'number' && Number.isFinite(n) && n >= 0

// null si la linea es valida; si no, el mensaje para el usuario
export function validarLineaRecepcion(linea: LineaRecepcionEntrada): string | null {
  if (!Number.isInteger(linea?.productoId) || linea.productoId <= 0) return 'Hay un insumo inválido.'
  if (!cantidadValida(linea.recibida)) return 'Revisá la cantidad recibida: no puede ser negativa.'
  if (linea.notaProveedor !== null && !cantidadValida(linea.notaProveedor)) {
    return 'Revisá la cantidad de la nota del proveedor: no puede ser negativa.'
  }
  if (typeof linea.observacion !== 'string') return 'La observación es inválida.'
  if (linea.observacion.trim().length > OBSERVACION_MAXIMA) {
    return `La observación puede tener hasta ${OBSERVACION_MAXIMA} caracteres`
  }
  return null
}

// Emitidas: primero la entrega estimada mas cercana, las sin fecha al final, despues Nro.
// Cuenta solo lo que compras pidio (CantidadPedida > 0), lo mismo que muestra la recepcion.
export async function listarPorLlegar(): Promise<OrdenResumen[]> {
  const pool = await getPool()
  const result = await pool
    .request()
    .input('estado', sql.VarChar, 'Emitida')
    .query(`
      SELECT r.*,
             (SELECT COUNT(*) FROM DetallesOrdenCompra d
              WHERE d.OrdenCompraID = r.OrdenCompraID AND d.CantidadPedida > 0) AS LineasPedidas
      FROM (${SELECT_RESUMEN} WHERE o.Estado = @estado) r
      ORDER BY CASE WHEN r.FechaEntregaEstimada IS NULL THEN 1 ELSE 0 END,
               r.FechaEntregaEstimada, r.Nro, r.OrdenCompraID
    `)
  return result.recordset.map((f) => aResumen({ ...f, CantidadLineas: f.LineasPedidas }))
}

// Detalle sin valores de stock; las solicitudes se leen por solicitudes/[id], que filtra por duenio
export async function getOrdenParaRecibir(ordenId: number): Promise<OrdenCompleta | null> {
  const orden = await getOrden(ordenId, false)
  if (!orden || orden.orden.estado === 'Solicitada' || orden.orden.estado === 'Atendida') return null
  return orden
}

// Un solo UPDATE sobre la linea mientras la orden sigue Emitida: repetirlo deja lo mismo
export async function guardarLineaRecepcion(
  ordenId: number,
  linea: LineaRecepcionEntrada
): Promise<ResultadoOrden> {
  const invalida = validarLineaRecepcion(linea)
  if (invalida) return { ok: false, mensaje: invalida }
  const observacion = linea.observacion.trim()

  const pool = await getPool()
  const result = await pool
    .request()
    .input('id', sql.Int, ordenId)
    .input('productoId', sql.Int, linea.productoId)
    .input('recibida', sql.Float, redondear3(linea.recibida))
    .input('nota', sql.Float, linea.notaProveedor === null ? null : redondear3(linea.notaProveedor))
    .input('observacion', sql.VarChar, observacion === '' ? null : observacion)
    .query(`
      UPDATE d SET CantidadRecibida = @recibida, CantidadNotaProveedor = @nota,
                   ObservacionRecepcion = @observacion
      FROM DetallesOrdenCompra d
      INNER JOIN OrdenesCompra o WITH (UPDLOCK) ON o.OrdenCompraID = d.OrdenCompraID
      WHERE o.OrdenCompraID = @id AND o.Estado = 'Emitida' AND d.ProductoID = @productoId
    `)
  if (result.rowsAffected[0] === 0) return { ok: false, mensaje: NO_PENDIENTE }
  return { ok: true, mensaje: 'Línea guardada' }
}

export async function cerrarRecepcion(
  ordenId: number,
  sesion: SesionInventario,
  observacionGeneral: string
): Promise<ResultadoOrden> {
  const general = typeof observacionGeneral === 'string' ? observacionGeneral.trim() : ''
  if (general.length > OBSERVACION_MAXIMA) {
    return { ok: false, mensaje: `La observación puede tener hasta ${OBSERVACION_MAXIMA} caracteres` }
  }

  const pool = await getPool()
  const transaction = new sql.Transaction(pool)
  await transaction.begin()
  try {
    // Compuerta: bloquea la orden mientras sigue Emitida; una linea que llega ahora espera
    const gate = await new sql.Request(transaction)
      .input('id', sql.Int, ordenId)
      .query(`
        UPDATE OrdenesCompra SET Estado = Estado
        WHERE OrdenCompraID = @id AND Estado = 'Emitida'
      `)
    if (gate.rowsAffected[0] === 0) {
      await transaction.rollback()
      return { ok: false, mensaje: NO_PENDIENTE }
    }

    const det = await new sql.Request(transaction)
      .input('id', sql.Int, ordenId)
      .query(`
        SELECT ProductoID, CantidadPedida, CantidadRecibida,
               COALESCE(ObservacionRecepcion, '') AS Observacion
        FROM DetallesOrdenCompra
        WHERE OrdenCompraID = @id AND CantidadPedida > 0
      `)
    const lineas: LineaRecepcion[] = det.recordset.map((f) => ({
      productoId: f.ProductoID,
      pedida: f.CantidadPedida,
      recibida: f.CantidadRecibida ?? null,
      observacion: f.Observacion
    }))
    const evaluacion = evaluarRecepcion(lineas, general)
    if (!evaluacion.ok) {
      await transaction.rollback()
      const invalidas = evaluacion.finales.some((f) => !Number.isFinite(f.recibida) || f.recibida < 0)
      const faltan = evaluacion.sinObservacion.length
      return {
        ok: false,
        mensaje: invalidas
          ? 'Hay cantidades inválidas'
          : `Falta la observación en ${faltan} ${faltan === 1 ? 'insumo' : 'insumos'} con diferencia`
      }
    }

    // Lo no tocado se recibio tal cual se pidio
    await new sql.Request(transaction)
      .input('id', sql.Int, ordenId)
      .query(`
        UPDATE DetallesOrdenCompra SET CantidadRecibida = CantidadPedida
        WHERE OrdenCompraID = @id AND CantidadPedida > 0 AND CantidadRecibida IS NULL
      `)

    const cierre = await new sql.Request(transaction)
      .input('id', sql.Int, ordenId)
      .input('fecha', sql.VarChar, moment().tz('America/La_Paz').format('YYYY-MM-DD HH:mm:ss'))
      .input('meseroId', sql.Int, sesion.meseroId)
      .input('conDiferencias', sql.Bit, evaluacion.conDiferencias)
      .input('observacion', sql.VarChar, general === '' ? null : general)
      .query(`
        UPDATE OrdenesCompra
        SET Estado = 'Recibida', FechaRecepcion = @fecha, RecibidaPorID = @meseroId,
            ConDiferencias = @conDiferencias, ObservacionRecepcion = @observacion
        WHERE OrdenCompraID = @id AND Estado = 'Emitida'
      `)
    if (cierre.rowsAffected[0] === 0) {
      await transaction.rollback()
      return { ok: false, mensaje: NO_PENDIENTE }
    }
    await transaction.commit()
    return {
      ok: true,
      conDiferencias: evaluacion.conDiferencias,
      mensaje: evaluacion.conDiferencias ? 'Recepción guardada con diferencias' : 'Recepción guardada'
    }
  } catch (error) {
    try {
      await transaction.rollback()
    } catch {
      /* transaccion ya abortada */
    }
    throw error
  }
}
