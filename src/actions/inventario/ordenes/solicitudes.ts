import sql from 'mssql'
import moment from 'moment-timezone'
import { getPool } from '../../db'
import { FILTRO_CONTABLES, getProductosContables } from '../getProductosContables'
import { getAlmacenes } from '../getAlmacenes'
import { veValoresDeStock } from '../../../contants/ordenesCompra'
import {
  mismasLineas,
  redondear3,
  separarPorOrigen,
  validarLineasSolicitud
} from '../../../utils/ordenesCompra'
import {
  AbastecimientoProducto,
  EstadoOrden,
  LineaOrden,
  LineaSolicitud,
  OrdenCompleta,
  OrdenResumen,
  ProductoSolicitable,
  ResultadoOrden
} from '../../../interfaces/OrdenesCompra'
import { SesionInventario } from '../../../interfaces/Inventario'

// Solicitudes de pedido de la sucursal (spec 2026-11-27). Imports relativos: lo usa
// scripts/test-ordenesE2E.ts con tsx. Sin costos en ningun payload.

const FORMATO_FECHA = 'YYYY-MM-DD HH:mm:ss'
const VENTANA_DUPLICADO_MINUTOS = 60
const MOTIVO_MAXIMO = 500

// Tipos 1 y 7: ven y editan las solicitudes de todos
const supervisa = (tipo: number) => veValoresDeStock(tipo)

// Agrega un parametro por id y devuelve la lista '@p0,@p1' para un IN
function parametrosIds(req: sql.Request, ids: number[], prefijo: string): string {
  return ids
    .map((id, i) => {
      req.input(`${prefijo}${i}`, sql.Int, id)
      return `@${prefijo}${i}`
    })
    .join(',')
}

// Tipo de abastecimiento y proveedor principal; solo productos del catalogo (mismo filtro)
export async function leerAbastecimiento(ids: number[]): Promise<Map<number, AbastecimientoProducto>> {
  const pool = await getPool()
  const req = pool.request()
  const lista = parametrosIds(req, ids, 'p')
  const result = await req.query(`
    SELECT p.ID, COALESCE(p.TipoAbastecimiento, 0) AS Tipo,
           (SELECT TOP 1 pp.ProveedorID FROM ProductosProveedores pp
            WHERE pp.ProductoID = p.ID AND pp.Principal = 1
            ORDER BY pp.ProductoProveedorID) AS ProveedorPrincipal
    FROM Productos p
    WHERE p.ID IN (${lista}) AND ${FILTRO_CONTABLES}
  `)
  return new Map(
    result.recordset.map((f) => [
      f.ID as number,
      { tipoAbastecimiento: Number(f.Tipo), proveedorPrincipalId: f.ProveedorPrincipal ?? null }
    ])
  )
}

// Mensaje que nombra el primer insumo pedido que ya no esta en el catalogo; null si estan todos
async function insumoNoDisponible(
  ids: number[],
  disponibles: Map<number, AbastecimientoProducto>
): Promise<string | null> {
  const faltante = ids.find((id) => !disponibles.has(id))
  if (faltante === undefined) return null
  const pool = await getPool()
  const result = await pool
    .request()
    .input('id', sql.Int, faltante)
    .query('SELECT Nombre FROM Productos WHERE ID = @id')
  const nombre = String(result.recordset[0]?.Nombre ?? '').trim()
  return `El insumo ${nombre !== '' ? nombre : `#${faltante}`} ya no está disponible: quitalo de la solicitud`
}

export const SELECT_RESUMEN = `
  SELECT o.OrdenCompraID, o.Nro, o.Estado, o.ProveedorID,
         COALESCE(pr.NombreEmpresa, '') AS Proveedor,
         o.AlmacenID, a.nombre AS Almacen,
         CONVERT(varchar(19), o.FechaSolicitud, 120) AS FechaSolicitud,
         CONVERT(varchar(19), o.FechaEntregaEstimada, 120) AS FechaEntregaEstimada,
         o.SolicitadaPorID, m.Nombre AS Solicitante,
         (SELECT COUNT(*) FROM DetallesOrdenCompra d WHERE d.OrdenCompraID = o.OrdenCompraID) AS CantidadLineas,
         COALESCE(o.Comentarios, '') AS Comentarios,
         COALESCE(o.ObservacionRecepcion, '') AS ObservacionRecepcion, o.RecibidaPorID
  FROM OrdenesCompra o
  LEFT JOIN Proveedores pr ON pr.ProveedorID = o.ProveedorID
  LEFT JOIN Almacenes a ON a.AlmacenID = o.AlmacenID
  LEFT JOIN Meseros m ON m.MeseroID = o.SolicitadaPorID
`

// eslint-disable-next-line @typescript-eslint/no-explicit-any
export function aResumen(f: any): OrdenResumen {
  return {
    ordenId: f.OrdenCompraID,
    nro: f.Nro ?? null,
    estado: f.Estado as EstadoOrden,
    proveedorId: f.ProveedorID ?? null,
    proveedor: f.Proveedor ?? '',
    almacenId: f.AlmacenID,
    almacen: f.Almacen ?? `Almacén ${f.AlmacenID}`,
    fechaSolicitud: f.FechaSolicitud,
    fechaEntregaEstimada: f.FechaEntregaEstimada ?? null,
    solicitadaPor: f.SolicitadaPorID === null ? 'Conteo' : (f.Solicitante ?? ''),
    cantidadLineas: f.CantidadLineas ?? 0,
    comentarios: f.Comentarios ?? ''
  }
}

// Vendibles y no vendibles sin repetir; conStock falso deja el stock en null
export async function getCatalogoSolicitud(
  almacenId: number,
  conStock: boolean
): Promise<ProductoSolicitable[]> {
  const almacen = conStock ? almacenId : null
  const [vendibles, noVendibles] = await Promise.all([
    getProductosContables(false, almacen),
    getProductosContables(true, almacen)
  ])
  const porId = new Map<number, ProductoSolicitable>()
  for (const p of [...vendibles, ...noVendibles]) {
    if (porId.has(p.productoId)) continue
    porId.set(p.productoId, {
      productoId: p.productoId,
      nombre: p.nombre,
      codigo: p.codigo,
      presentacion: p.presentacion,
      stock: p.stock
    })
  }
  return Array.from(porId.values()).sort((a, b) => a.nombre.localeCompare(b.nombre, 'es'))
}

export async function crearSolicitud(
  sesion: SesionInventario,
  almacenId: number,
  lineas: LineaSolicitud[]
): Promise<ResultadoOrden> {
  const validas = validarLineasSolicitud(lineas)
  if (!validas.ok) return { ok: false, mensaje: validas.mensaje }
  const pedido = validas.lineas

  const almacenes = await getAlmacenes(sesion.meseroId)
  if (!almacenes.some((a) => a.almacenId === almacenId)) {
    return { ok: false, mensaje: 'El almacén no está disponible' }
  }
  const abastecimiento = await leerAbastecimiento(pedido.map((l) => l.productoId))
  const noDisponible = await insumoNoDisponible(
    pedido.map((l) => l.productoId),
    abastecimiento
  )
  if (noDisponible) return { ok: false, mensaje: noDisponible }
  const grupos = separarPorOrigen(pedido, abastecimiento)

  const pool = await getPool()
  const transaction = new sql.Transaction(pool)
  await transaction.begin()
  try {
    // Serializa los envios del mismo usuario y almacen: un reenvio espera al original
    const lock = await new sql.Request(transaction)
      .input('recurso', sql.VarChar, `KDS_SolicitudOC_${sesion.meseroId}_${almacenId}`)
      .query(`
        DECLARE @r int;
        EXEC @r = sp_getapplock @Resource = @recurso, @LockMode = 'Exclusive',
                                @LockOwner = 'Transaction', @LockTimeout = 5000;
        SELECT @r AS r;
      `)
    if (!(lock.recordset[0]?.r >= 0)) throw new Error('No se obtuvo el bloqueo de la solicitud')

    // Despues del bloqueo y con la hora que se escribe: no depende del huso del SQL Server
    const ahora = moment().tz('America/La_Paz')
    let fecha = ahora.format(FORMATO_FECHA)
    const corte = ahora.clone().subtract(VENTANA_DUPLICADO_MINUTOS, 'minutes').format(FORMATO_FECHA)

    // Guarda contra el doble envio: cada envio escribe una sola FechaSolicitud
    const recientes = await new sql.Request(transaction)
      .input('meseroId', sql.Int, sesion.meseroId)
      .input('almacenId', sql.Int, almacenId)
      .input('corte', sql.VarChar, corte)
      .query(`
        SELECT o.OrdenCompraID, CONVERT(varchar(19), o.FechaSolicitud, 120) AS Lote,
               d.ProductoID, d.CantidadSolicitada
        FROM OrdenesCompra o
        INNER JOIN DetallesOrdenCompra d ON d.OrdenCompraID = o.OrdenCompraID
        WHERE o.Estado = 'Solicitada' AND o.SolicitadaPorID = @meseroId
          AND o.AlmacenID = @almacenId AND o.FechaSolicitud >= @corte
      `)
    const lotes = new Map<string, { ids: Set<number>; lineas: LineaSolicitud[] }>()
    for (const f of recientes.recordset) {
      const lote = lotes.get(f.Lote) ?? { ids: new Set<number>(), lineas: [] }
      lote.ids.add(f.OrdenCompraID)
      lote.lineas.push({ productoId: f.ProductoID, cantidad: redondear3(f.CantidadSolicitada) })
      lotes.set(f.Lote, lote)
    }
    for (const lote of Array.from(lotes.values())) {
      if (mismasLineas(lote.lineas, pedido)) {
        await transaction.rollback()
        return {
          ok: true,
          duplicada: true,
          ordenIds: Array.from(lote.ids).sort((a, b) => a - b),
          mensaje: 'La solicitud ya estaba enviada'
        }
      }
    }
    // Un envio en el mismo segundo que el anterior no comparte su lote
    const ultimoLote = Array.from(lotes.keys()).sort().pop()
    if (ultimoLote && ultimoLote >= fecha) {
      fecha = moment.tz(ultimoLote, FORMATO_FECHA, 'America/La_Paz').add(1, 'second').format(FORMATO_FECHA)
    }

    const ordenIds: number[] = []
    for (const grupo of grupos) {
      const ins = await new sql.Request(transaction)
        .input('proveedorId', sql.Int, grupo.proveedorId)
        .input('almacenId', sql.Int, almacenId)
        .input('fecha', sql.VarChar, fecha)
        .input('meseroId', sql.Int, sesion.meseroId)
        .query(`
          INSERT INTO OrdenesCompra (Estado, ProveedorID, AlmacenID, FechaSolicitud, SolicitadaPorID)
          OUTPUT INSERTED.OrdenCompraID
          VALUES ('Solicitada', @proveedorId, @almacenId, @fecha, @meseroId)
        `)
      const ordenId = ins.recordset[0].OrdenCompraID as number
      ordenIds.push(ordenId)
      for (const linea of grupo.lineas) {
        await new sql.Request(transaction)
          .input('ordenId', sql.Int, ordenId)
          .input('productoId', sql.Int, linea.productoId)
          .input('cantidad', sql.Float, linea.cantidad)
          .query(`
            INSERT INTO DetallesOrdenCompra (OrdenCompraID, ProductoID, CantidadSolicitada)
            VALUES (@ordenId, @productoId, @cantidad)
          `)
      }
    }
    await transaction.commit()
    return {
      ok: true,
      duplicada: false,
      ordenIds,
      mensaje: ordenIds.length === 1 ? 'Solicitud enviada' : `Se enviaron ${ordenIds.length} solicitudes`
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

// Solicitada, mas nuevas primero; quien no supervisa ve solo las suyas
export async function listarSolicitudes(sesion: SesionInventario): Promise<OrdenResumen[]> {
  const pool = await getPool()
  const req = pool.request().input('estado', sql.VarChar, 'Solicitada')
  let filtro = ''
  if (!supervisa(sesion.tipoUsuarioId)) {
    req.input('meseroId', sql.Int, sesion.meseroId)
    filtro = 'AND o.SolicitadaPorID = @meseroId'
  }
  const result = await req.query(`
    ${SELECT_RESUMEN}
    WHERE o.Estado = @estado ${filtro}
    ORDER BY o.FechaSolicitud DESC, o.OrdenCompraID DESC
  `)
  return result.recordset.map(aResumen)
}

// Quien la pidio (null si la genero un conteo); null si la orden no existe
export async function getSolicitanteOrden(
  ordenId: number
): Promise<{ solicitadaPorId: number | null } | null> {
  const pool = await getPool()
  const result = await pool
    .request()
    .input('id', sql.Int, ordenId)
    .query('SELECT SolicitadaPorID FROM OrdenesCompra WHERE OrdenCompraID = @id')
  const fila = result.recordset[0]
  return fila ? { solicitadaPorId: fila.SolicitadaPorID ?? null } : null
}

// conValores falso: la foto (stock, minimo, maximo, sugerida) ni se lee
export async function getOrden(ordenId: number, conValores: boolean): Promise<OrdenCompleta | null> {
  const pool = await getPool()
  const cab = await pool
    .request()
    .input('id', sql.Int, ordenId)
    .query(`${SELECT_RESUMEN} WHERE o.OrdenCompraID = @id`)
  const fila = cab.recordset[0]
  if (!fila) return null

  const valores = conValores
    ? 'd.StockContado, d.Minimo, d.Maximo, d.CantidadSugerida'
    : 'NULL AS StockContado, NULL AS Minimo, NULL AS Maximo, NULL AS CantidadSugerida'
  const det = await pool
    .request()
    .input('id', sql.Int, ordenId)
    .query(`
      SELECT d.DetalleOrdenCompraID, d.ProductoID, COALESCE(p.Nombre, '') AS Nombre,
             COALESCE(p.Presentacion, '') AS Presentacion, ${valores},
             d.CantidadSolicitada, d.CantidadPedida, d.CantidadNotaProveedor, d.CantidadRecibida,
             COALESCE(d.ObservacionRecepcion, '') AS Observacion
      FROM DetallesOrdenCompra d
      LEFT JOIN Productos p ON p.ID = d.ProductoID
      WHERE d.OrdenCompraID = @id
      ORDER BY p.Nombre, d.DetalleOrdenCompraID
    `)
  const lineas: LineaOrden[] = det.recordset.map((f) => ({
    detalleId: f.DetalleOrdenCompraID,
    productoId: f.ProductoID,
    nombre: f.Nombre,
    presentacion: f.Presentacion,
    stockContado: f.StockContado ?? null,
    minimo: f.Minimo ?? null,
    maximo: f.Maximo ?? null,
    sugerida: f.CantidadSugerida ?? null,
    solicitada: f.CantidadSolicitada,
    pedida: f.CantidadPedida ?? null,
    notaProveedor: f.CantidadNotaProveedor ?? null,
    recibida: f.CantidadRecibida ?? null,
    observacion: f.Observacion
  }))
  return {
    orden: aResumen(fila),
    observacionRecepcion: fila.ObservacionRecepcion ?? '',
    recibidaPorId: fila.RecibidaPorID ?? null,
    lineas
  }
}

// null si puede tocarla: el duenio de la solicitud o los tipos 1 y 7
async function sinPermisoSobre(ordenId: number, sesion: SesionInventario): Promise<ResultadoOrden | null> {
  const solicitante = await getSolicitanteOrden(ordenId)
  if (!solicitante) return { ok: false, mensaje: 'La solicitud no existe' }
  if (!supervisa(sesion.tipoUsuarioId) && solicitante.solicitadaPorId !== sesion.meseroId) {
    return { ok: false, mensaje: 'Sin permiso sobre esta solicitud' }
  }
  return null
}

export async function editarSolicitud(
  ordenId: number,
  sesion: SesionInventario,
  lineas: LineaSolicitud[]
): Promise<ResultadoOrden> {
  if (!Array.isArray(lineas) || lineas.length === 0) {
    return { ok: false, mensaje: 'Dejá al menos un insumo o anulá la solicitud' }
  }
  const validas = validarLineasSolicitud(lineas)
  if (!validas.ok) return { ok: false, mensaje: validas.mensaje }
  const nuevas = new Map(validas.lineas.map((l) => [l.productoId, l.cantidad]))

  const rechazo = await sinPermisoSobre(ordenId, sesion)
  if (rechazo) return rechazo
  const existentes = await leerAbastecimiento(Array.from(nuevas.keys()))
  const noDisponible = await insumoNoDisponible(Array.from(nuevas.keys()), existentes)
  if (noDisponible) return { ok: false, mensaje: noDisponible }

  const pool = await getPool()
  const transaction = new sql.Transaction(pool)
  await transaction.begin()
  try {
    // Compuerta: solo mientras sigue Solicitada
    const gate = await new sql.Request(transaction)
      .input('id', sql.Int, ordenId)
      .query(`
        UPDATE OrdenesCompra SET FechaSolicitud = FechaSolicitud
        WHERE OrdenCompraID = @id AND Estado = 'Solicitada'
      `)
    if (gate.rowsAffected[0] === 0) {
      await transaction.rollback()
      return { ok: false, mensaje: 'La solicitud ya no se puede editar' }
    }

    const actuales = await new sql.Request(transaction)
      .input('id', sql.Int, ordenId)
      .query(`
        SELECT d.DetalleOrdenCompraID, d.ProductoID, o.ProveedorID
        FROM OrdenesCompra o
        LEFT JOIN DetallesOrdenCompra d ON d.OrdenCompraID = o.OrdenCompraID
        WHERE o.OrdenCompraID = @id
      `)
    // Una orden, un solo origen: los insumos que se agregan tienen que ser del mismo
    const proveedorOrden: number | null = actuales.recordset[0]?.ProveedorID ?? null
    const yaEstaban = new Set(actuales.recordset.map((f) => f.ProductoID as number | null))
    const agregados = validas.lineas.filter((l) => !yaEstaban.has(l.productoId))
    if (separarPorOrigen(agregados, existentes).some((g) => g.proveedorId !== proveedorOrden)) {
      await transaction.rollback()
      return { ok: false, mensaje: 'Ese insumo se pide a otro proveedor: cargalo en una solicitud nueva' }
    }

    const vistos = new Set<number>()
    for (const f of actuales.recordset) {
      if (f.DetalleOrdenCompraID === null) continue // orden sin lineas: solo la cabecera
      const productoId = f.ProductoID as number
      const req = new sql.Request(transaction).input('detalleId', sql.Int, f.DetalleOrdenCompraID)
      if (nuevas.has(productoId) && !vistos.has(productoId)) {
        vistos.add(productoId)
        await req
          .input('cantidad', sql.Float, nuevas.get(productoId))
          .query('UPDATE DetallesOrdenCompra SET CantidadSolicitada = @cantidad WHERE DetalleOrdenCompraID = @detalleId')
      } else {
        await req.query('DELETE FROM DetallesOrdenCompra WHERE DetalleOrdenCompraID = @detalleId')
      }
    }
    for (const [productoId, cantidad] of Array.from(nuevas.entries())) {
      if (vistos.has(productoId)) continue
      await new sql.Request(transaction)
        .input('id', sql.Int, ordenId)
        .input('productoId', sql.Int, productoId)
        .input('cantidad', sql.Float, cantidad)
        .query(`
          INSERT INTO DetallesOrdenCompra (OrdenCompraID, ProductoID, CantidadSolicitada)
          VALUES (@id, @productoId, @cantidad)
        `)
    }
    await transaction.commit()
    return { ok: true, mensaje: 'Solicitud actualizada' }
  } catch (error) {
    try {
      await transaction.rollback()
    } catch {
      /* transaccion ya abortada */
    }
    throw error
  }
}

export async function anularSolicitud(
  ordenId: number,
  sesion: SesionInventario,
  motivo: string
): Promise<ResultadoOrden> {
  const limpio = typeof motivo === 'string' ? motivo.trim() : ''
  if (limpio === '') return { ok: false, mensaje: 'Ingresá el motivo de la anulación' }
  if (limpio.length > MOTIVO_MAXIMO) {
    return { ok: false, mensaje: `El motivo puede tener hasta ${MOTIVO_MAXIMO} caracteres` }
  }
  const rechazo = await sinPermisoSobre(ordenId, sesion)
  if (rechazo) return rechazo

  const pool = await getPool()
  const result = await pool
    .request()
    .input('id', sql.Int, ordenId)
    .input('motivo', sql.VarChar, limpio)
    .query(`
      UPDATE OrdenesCompra SET Estado = 'Anulada', MotivoAnulacion = @motivo
      WHERE OrdenCompraID = @id AND Estado = 'Solicitada'
    `)
  if (result.rowsAffected[0] === 0) return { ok: false, mensaje: 'La solicitud ya no se puede anular' }
  return { ok: true, mensaje: 'Solicitud anulada' }
}
