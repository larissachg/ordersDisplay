import sql from 'mssql'
import { getPool } from '../../db'
import { ConfigOrdenes, ModoOrdenes } from '../../../interfaces/OrdenesCompra'
import { moduloOrdenesActivo } from '../../../contants/ordenesCompra'

// Imports relativos: lo usa scripts/test-ordenesE2E.ts con tsx.
const APAGADO: ConfigOrdenes = { modo: 0, regla: 1 }

// Modo y regla del modulo, leidos en cada request (sin cache). Base sin migrar,
// columna ausente, modo fuera de 0..3 o tabla inexistente (208): modulo apagado.
export async function getConfigOrdenes(): Promise<ConfigOrdenes> {
  try {
    const pool = await getPool()
    const esquema = await pool.request().query(`
      SELECT OBJECT_ID('OrdenesCompra', 'U') AS tabla,
             COL_LENGTH('Configuraciones', 'ModoOrdenesCompra') AS colModo,
             COL_LENGTH('Configuraciones', 'ReposicionOrdenesCompra') AS colRegla
    `)
    const { tabla, colModo, colRegla } = esquema.recordset[0] ?? {}
    if (tabla == null || colModo == null) return { ...APAGADO }

    const exprRegla = colRegla != null ? 'ReposicionOrdenesCompra' : 'NULL'
    const result = await pool
      .request()
      .query(`SELECT TOP 1 ModoOrdenesCompra AS modo, ${exprRegla} AS regla FROM Configuraciones`)
    const fila = result.recordset[0]
    if (!fila) return { ...APAGADO }
    const modo = Number(fila.modo)
    return {
      modo: Number.isInteger(modo) && modo >= 0 && modo <= 3 ? (modo as ModoOrdenes) : 0,
      regla: Number(fila.regla) === 2 ? 2 : 1
    }
  } catch (error) {
    const err = error as { number?: number }
    if (err.number === 208) return { ...APAGADO }
    throw error
  }
}

// Modo y cantidad de ordenes Emitida para las pestanas; con el modulo apagado, 0.
export async function getResumenOrdenes(): Promise<{ modo: ModoOrdenes; porLlegar: number }> {
  const { modo } = await getConfigOrdenes()
  if (!moduloOrdenesActivo(modo)) return { modo, porLlegar: 0 }
  try {
    const pool = await getPool()
    const result = await pool
      .request()
      .input('estado', sql.VarChar, 'Emitida')
      .query('SELECT COUNT(*) AS total FROM OrdenesCompra WHERE Estado = @estado')
    return { modo, porLlegar: result.recordset[0]?.total ?? 0 }
  } catch (error) {
    const err = error as { number?: number }
    if (err.number === 208) return { modo: 0, porLlegar: 0 }
    throw error
  }
}
