import sql from 'mssql'
import moment from 'moment-timezone'
import { getPool } from '../../db'
import { getConfigOrdenes } from './config'
import { leerAbastecimiento } from './solicitudes'
import { moduloOrdenesActivo } from '../../../contants/ordenesCompra'
import { calcularSugerido, periodoQueSigue, separarPorOrigen } from '../../../utils/ordenesCompra'
import { LineaSolicitud, PeriodoAbastecimiento } from '../../../interfaces/OrdenesCompra'

// Solicitud automatica al aplicar un conteo (spec 2026-11-27, fase 2). Imports relativos:
// lo usa scripts/test-ordenesE2E.ts con tsx. Corre fuera de la transaccion del ajuste.

export interface ResultadoGeneracion {
  generadas: number
  reemplazadas: number
  ordenIds: number[]
}

interface Foto {
  stock: number
  minimo: number | null
  maximo: number | null
  sugerida: number
}

const CEROS: ResultadoGeneracion = { generadas: 0, reemplazadas: 0, ordenIds: [] }
const ZONA = 'America/La_Paz'

const aNumero = (v: unknown): number | null => (v === null || v === undefined ? null : Number(v))

async function ordenesDelAjuste(req: sql.Request, ajusteId: number): Promise<number[]> {
  const result = await req
    .input('ajusteId', sql.Int, ajusteId)
    .query('SELECT OrdenCompraID FROM OrdenesCompra WHERE AjusteID = @ajusteId ORDER BY OrdenCompraID')
  return result.recordset.map((f) => f.OrdenCompraID as number)
}

// diaIso: lunes = 1; por defecto hoy en La Paz. Elige el par min/max del periodo que sigue.
export async function generarSolicitudesDesdeConteo(
  conteoId: number,
  ajusteId: number,
  diaIso?: number
): Promise<ResultadoGeneracion> {
  const { modo, regla } = await getConfigOrdenes()
  if (!moduloOrdenesActivo(modo)) return { ...CEROS }

  const pool = await getPool()
  const existentes = await ordenesDelAjuste(pool.request(), ajusteId)
  if (existentes.length > 0) return { generadas: 0, reemplazadas: 0, ordenIds: existentes }

  const cab = await pool
    .request()
    .input('conteoId', sql.Int, conteoId)
    .query('SELECT AlmacenID FROM KDS_Conteos WHERE ConteoID = @conteoId')
  const almacenId = cab.recordset[0]?.AlmacenID as number | undefined
  if (almacenId === undefined) return { ...CEROS }

  const per = await pool
    .request()
    .query('SELECT PeriodoID, Nombre, Dias FROM PeriodosAbastecimiento ORDER BY Orden, PeriodoID')
  const periodos: PeriodoAbastecimiento[] = per.recordset.map((f) => ({
    periodoId: f.PeriodoID,
    nombre: f.Nombre,
    dias: String(f.Dias ?? '')
  }))
  const dia = diaIso ?? moment().tz(ZONA).isoWeekday()
  const elegido = periodoQueSigue(periodos, dia)

  // Par del periodo si existe; si no, el de Productos. Sin gestion diaria (tipo 3).
  const det = await pool
    .request()
    .input('conteoId', sql.Int, conteoId)
    .input('periodoId', sql.Int, elegido?.periodoId ?? null)
    .query(`
      SELECT d.ProductoID, d.CantidadContada,
             CASE WHEN mp.ProductoID IS NULL THEN p.CantidadMinima ELSE mp.Minimo END AS Minimo,
             CASE WHEN mp.ProductoID IS NULL THEN p.CantidadMaxima ELSE mp.Maximo END AS Maximo
      FROM KDS_ConteoDetalles d
      INNER JOIN Productos p ON p.ID = d.ProductoID
      OUTER APPLY (SELECT TOP 1 x.ProductoID, x.Minimo, x.Maximo FROM ProductosMinMaxPeriodo x
                   WHERE x.ProductoID = d.ProductoID AND x.PeriodoID = @periodoId
                   ORDER BY x.ProductoMinMaxPeriodoID) mp
      WHERE d.ConteoID = @conteoId AND COALESCE(p.TipoAbastecimiento, 0) <> 3
    `)

  const fotos = new Map<number, Foto>()
  const lineas: LineaSolicitud[] = []
  for (const f of det.recordset) {
    const stock = Number(f.CantidadContada)
    const minimo = aNumero(f.Minimo)
    const maximo = aNumero(f.Maximo)
    const sugerida = calcularSugerido(stock, minimo, maximo, regla)
    if (sugerida === null) continue
    fotos.set(f.ProductoID, { stock, minimo, maximo, sugerida })
    lineas.push({ productoId: f.ProductoID, cantidad: sugerida })
  }
  // Mismo filtro de catalogo que la solicitud manual. Sin lineas se sigue igual:
  // el reemplazo de lo recontado corre aunque no haya nada que pedir.
  const abastecimiento =
    lineas.length > 0 ? await leerAbastecimiento(lineas.map((l) => l.productoId)) : new Map()
  const grupos = separarPorOrigen(
    lineas.filter((l) => abastecimiento.has(l.productoId)),
    abastecimiento
  )

  const transaction = new sql.Transaction(pool)
  await transaction.begin()
  try {
    // Serializa las generaciones del almacen: dos conteos a la vez no se pisan el reemplazo
    const lock = await new sql.Request(transaction)
      .input('recurso', sql.VarChar, `KDS_GenerarOC_${almacenId}`)
      .query(`
        DECLARE @r int;
        EXEC @r = sp_getapplock @Resource = @recurso, @LockMode = 'Exclusive',
                                @LockOwner = 'Transaction', @LockTimeout = 5000;
        SELECT @r AS r;
      `)
    if (!(lock.recordset[0]?.r >= 0)) throw new Error('No se obtuvo el bloqueo de la generacion')

    const yaGeneradas = await ordenesDelAjuste(new sql.Request(transaction), ajusteId)
    if (yaGeneradas.length > 0) {
      await transaction.rollback()
      return { generadas: 0, reemplazadas: 0, ordenIds: yaGeneradas }
    }

    // Reemplazo por producto: lo recontado sale de las automaticas aun Solicitada y
    // las que quedan vacias se anulan. Manuales y emitidas no se tocan.
    const reemplazo = await new sql.Request(transaction)
      .input('almacenId', sql.Int, almacenId)
      .input('conteoId', sql.Int, conteoId)
      .input('motivo', sql.VarChar, `Reemplazada por el conteo #${conteoId}`)
      .query(`
        DECLARE @tocadas TABLE (OrdenCompraID int);
        DELETE d OUTPUT DELETED.OrdenCompraID INTO @tocadas
        FROM DetallesOrdenCompra d
        INNER JOIN OrdenesCompra o WITH (UPDLOCK) ON o.OrdenCompraID = d.OrdenCompraID
        WHERE o.AlmacenID = @almacenId AND o.Estado = 'Solicitada' AND o.AjusteID IS NOT NULL
          AND d.ProductoID IN (SELECT c.ProductoID FROM KDS_ConteoDetalles c WHERE c.ConteoID = @conteoId);
        UPDATE o SET Estado = 'Anulada', MotivoAnulacion = @motivo
        FROM OrdenesCompra o
        WHERE o.OrdenCompraID IN (SELECT OrdenCompraID FROM @tocadas) AND o.Estado = 'Solicitada'
          AND NOT EXISTS (SELECT 1 FROM DetallesOrdenCompra x WHERE x.OrdenCompraID = o.OrdenCompraID);
        SELECT @@ROWCOUNT AS anuladas;
      `)
    const reemplazadas = Number(reemplazo.recordset[0]?.anuladas ?? 0)

    const fecha = moment().tz(ZONA).format('YYYY-MM-DD HH:mm:ss')
    const ordenIds: number[] = []
    for (const grupo of grupos) {
      const ins = await new sql.Request(transaction)
        .input('proveedorId', sql.Int, grupo.proveedorId)
        .input('almacenId', sql.Int, almacenId)
        .input('ajusteId', sql.Int, ajusteId)
        .input('fecha', sql.VarChar, fecha)
        .query(`
          INSERT INTO OrdenesCompra (Estado, ProveedorID, AlmacenID, AjusteID, FechaSolicitud, SolicitadaPorID)
          OUTPUT INSERTED.OrdenCompraID
          VALUES ('Solicitada', @proveedorId, @almacenId, @ajusteId, @fecha, NULL)
        `)
      const ordenId = ins.recordset[0].OrdenCompraID as number
      ordenIds.push(ordenId)
      for (const linea of grupo.lineas) {
        const foto = fotos.get(linea.productoId) as Foto
        await new sql.Request(transaction)
          .input('ordenId', sql.Int, ordenId)
          .input('productoId', sql.Int, linea.productoId)
          .input('stock', sql.Float, foto.stock)
          .input('minimo', sql.Float, foto.minimo)
          .input('maximo', sql.Float, foto.maximo)
          .input('sugerida', sql.Float, foto.sugerida)
          .query(`
            INSERT INTO DetallesOrdenCompra
              (OrdenCompraID, ProductoID, StockContado, Minimo, Maximo, CantidadSugerida, CantidadSolicitada)
            VALUES (@ordenId, @productoId, @stock, @minimo, @maximo, @sugerida, @sugerida)
          `)
      }
    }
    await transaction.commit()
    return { generadas: ordenIds.length, reemplazadas, ordenIds }
  } catch (error) {
    try {
      await transaction.rollback()
    } catch {
      /* transaccion ya abortada */
    }
    throw error
  }
}
