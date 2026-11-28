// Prueba de datos del modulo de ordenes de compra contra una BASE DE DESCARTE.
// Correr con: KDS_E2E_DB=ControlConsumoPruebaOrdenesKDS npx -y tsx scripts/test-ordenesE2E.ts
//
// Se niega a correr si KDS_E2E_DB falta o no empieza con ControlConsumoPrueba: crea y
// borra tablas y columnas, nunca contra la base de un cliente. Usa el servidor y el
// usuario del .env, pero la base la fija KDS_E2E_DB. Sin PIN: sesiones armadas a mano.
// Cada tarea agrega su seccion; prepararEsquema, sembrar, poner y check son comunes.
import fs from 'fs'
import path from 'path'
import type { ConnectionPool } from 'mssql'
import type mssqlTipos from 'mssql'
import moment from 'moment-timezone'

const PREFIJO_DESCARTE = 'ControlConsumoPrueba'
const baseDescarte = process.env.KDS_E2E_DB ?? ''
if (!baseDescarte.startsWith(PREFIJO_DESCARTE)) {
  console.error(`KDS_E2E_DB tiene que nombrar una base ${PREFIJO_DESCARTE}*. No se corre nada.`)
  process.exit(1)
}

const envPath = path.join(process.cwd(), '.env')
for (const linea of fs.readFileSync(envPath, 'utf8').split(/\r?\n/)) {
  const m = linea.match(/^\s*([A-Z_0-9]+)\s*=\s*(.*?)\s*$/)
  if (m) process.env[m[1]] = m[2].replace(/^["']|["']$/g, '')
}
// Despues del .env: la base siempre es la de descarte
process.env.DB_DATABASE = baseDescarte

let fallas = 0
const check = (nombre: string, cond: boolean, detalle = '') => {
  if (cond) console.log(`ok: ${nombre}`)
  else {
    fallas++
    console.error(`FALLA: ${nombre}${detalle ? ' -> ' + detalle : ''}`)
  }
}

let pool: ConnectionPool
let sql: typeof mssqlTipos

// ---------------------------------------------------------------- esquema

// Deja la base sin el modulo: como un cliente que todavia no corrio la migracion
async function quitarEsquema() {
  await pool.request().query(`
    IF OBJECT_ID('OrdenesCompra', 'U') IS NOT NULL DROP TABLE OrdenesCompra;
    IF OBJECT_ID('DetallesOrdenCompra', 'U') IS NOT NULL DROP TABLE DetallesOrdenCompra;
    IF OBJECT_ID('ProductosProveedores', 'U') IS NOT NULL DROP TABLE ProductosProveedores;
    IF OBJECT_ID('PeriodosAbastecimiento', 'U') IS NOT NULL DROP TABLE PeriodosAbastecimiento;
    IF OBJECT_ID('ProductosMinMaxPeriodo', 'U') IS NOT NULL DROP TABLE ProductosMinMaxPeriodo;
    IF COL_LENGTH('Productos', 'TipoAbastecimiento') IS NOT NULL ALTER TABLE Productos DROP COLUMN TipoAbastecimiento;
    IF COL_LENGTH('Configuraciones', 'ModoOrdenesCompra') IS NOT NULL ALTER TABLE Configuraciones DROP COLUMN ModoOrdenesCompra;
    IF COL_LENGTH('Configuraciones', 'ReposicionOrdenesCompra') IS NOT NULL ALTER TABLE Configuraciones DROP COLUMN ReposicionOrdenesCompra;
  `)
}

// DDL de la seccion "Modelo de datos" de la spec; en produccion lo crea Restotech
async function prepararEsquema() {
  await pool.request().query(`
    IF OBJECT_ID('OrdenesCompra', 'U') IS NULL
    CREATE TABLE OrdenesCompra (
      OrdenCompraID          int IDENTITY PRIMARY KEY,
      Nro                    int NULL,
      Estado                 varchar(20) NOT NULL,
      ProveedorID            int NULL,
      AlmacenID              int NOT NULL,
      AjusteID               int NULL,
      FechaSolicitud         datetime NOT NULL,
      SolicitadaPorID        int NULL,
      FechaEmision           datetime NULL,
      FechaEntregaEstimada   datetime NULL,
      Comentarios            varchar(500) NULL,
      EmitidaPor             varchar(100) NULL,
      FechaRecepcion         datetime NULL,
      RecibidaPorID          int NULL,
      ConDiferencias         bit NULL,
      ObservacionRecepcion   varchar(500) NULL,
      ConsolidadoCPID        int NULL,
      TraspasoID             int NULL,
      MotivoAnulacion        varchar(500) NULL,
      flagSync               bit NULL
    );
    IF OBJECT_ID('DetallesOrdenCompra', 'U') IS NULL
    CREATE TABLE DetallesOrdenCompra (
      DetalleOrdenCompraID   int IDENTITY PRIMARY KEY,
      OrdenCompraID          int NOT NULL,
      ProductoID             int NOT NULL,
      StockContado           float NULL,
      Minimo                 float NULL,
      Maximo                 float NULL,
      CantidadSugerida       float NULL,
      CantidadSolicitada     float NOT NULL,
      CantidadPedida         float NULL,
      CantidadNotaProveedor  float NULL,
      CantidadRecibida       float NULL,
      ObservacionRecepcion   varchar(500) NULL,
      flagSync               bit NULL
    );
    IF OBJECT_ID('ProductosProveedores', 'U') IS NULL
    CREATE TABLE ProductosProveedores (
      ProductoProveedorID    int IDENTITY PRIMARY KEY,
      ProductoID             int NOT NULL,
      ProveedorID            int NOT NULL,
      Principal              bit NOT NULL DEFAULT 0,
      flagSync               bit NULL
    );
    IF OBJECT_ID('PeriodosAbastecimiento', 'U') IS NULL
    CREATE TABLE PeriodosAbastecimiento (
      PeriodoID              int IDENTITY PRIMARY KEY,
      Nombre                 varchar(50) NOT NULL,
      Orden                  int NOT NULL,
      Dias                   varchar(7) NOT NULL,
      flagSync               bit NULL
    );
    IF OBJECT_ID('ProductosMinMaxPeriodo', 'U') IS NULL
    CREATE TABLE ProductosMinMaxPeriodo (
      ProductoMinMaxPeriodoID int IDENTITY PRIMARY KEY,
      ProductoID             int NOT NULL,
      PeriodoID              int NOT NULL,
      Minimo                 float NOT NULL,
      Maximo                 float NOT NULL,
      flagSync               bit NULL
    );
    IF COL_LENGTH('Productos', 'TipoAbastecimiento') IS NULL
      ALTER TABLE Productos ADD TipoAbastecimiento tinyint NULL;
    IF COL_LENGTH('Configuraciones', 'ModoOrdenesCompra') IS NULL
      ALTER TABLE Configuraciones ADD ModoOrdenesCompra tinyint NULL;
    IF COL_LENGTH('Configuraciones', 'ReposicionOrdenesCompra') IS NULL
      ALTER TABLE Configuraciones ADD ReposicionOrdenesCompra tinyint NULL;
  `)
}

// ---------------------------------------------------------------- datos

interface Semilla {
  almacenId: number
  colStock: string
  proveedores: { principal: number; otro: number }
  productos: { directoConProveedor: number; directoSinProveedor: number; centro: number; diario: number }
  meseros: { supervisor: number; cajero: number; almacenero: number }
}

// Idempotente: busca cada fila por su clave E2E, la crea si falta y la deja en su valor
// inicial. Los ids no cambian entre corridas.
async function sembrar(): Promise<Semilla> {
  await pool.request().query(`IF NOT EXISTS (SELECT 1 FROM Configuraciones) INSERT INTO Configuraciones (Email) VALUES ('')`)

  const alm = await pool
    .request()
    .input('nombre', sql.VarChar, 'E2E Almacen OC')
    .query(`
      IF NOT EXISTS (SELECT 1 FROM Almacenes WHERE nombre = @nombre)
        INSERT INTO Almacenes (nombre, descripcion, Interno, ResponsableID) VALUES (@nombre, '', 1, 0);
      UPDATE Almacenes SET Interno = 1, ResponsableID = 0 WHERE nombre = @nombre;
      SELECT AlmacenID FROM Almacenes WHERE nombre = @nombre;
    `)
  const almacenId = alm.recordset[0].AlmacenID as number
  if (!Number.isInteger(almacenId)) throw new Error('AlmacenID invalido')
  const colStock = `Stock${almacenId}`
  await pool
    .request()
    .query(`IF COL_LENGTH('Productos', '${colStock}') IS NULL ALTER TABLE Productos ADD ${colStock} float NULL`)

  const proveedor = async (nombre: string) => {
    const r = await pool
      .request()
      .input('nombre', sql.NVarChar, nombre)
      .query(`
        IF NOT EXISTS (SELECT 1 FROM Proveedores WHERE NombreEmpresa = @nombre)
          INSERT INTO Proveedores (NombreEmpresa) VALUES (@nombre);
        SELECT ProveedorID FROM Proveedores WHERE NombreEmpresa = @nombre;
      `)
    return r.recordset[0].ProveedorID as number
  }

  const producto = async (codigo: string, nombre: string, tipo: number, stock: number, min: number, max: number) => {
    const r = await pool
      .request()
      .input('codigo', sql.VarChar, codigo)
      .input('nombre', sql.VarChar, nombre)
      .input('tipo', sql.TinyInt, tipo)
      .input('stock', sql.Float, stock)
      .input('min', sql.Int, min)
      .input('max', sql.Float, max)
      .query(`
        IF NOT EXISTS (SELECT 1 FROM Productos WHERE Codigo = @codigo)
          INSERT INTO Productos (Nombre, Codigo, Presentacion, Borrado, TienePreparacion, esCombo)
          VALUES (@nombre, @codigo, 'Unidad', 0, 0, 0);
        UPDATE Productos
        SET Nombre = @nombre, Presentacion = 'Unidad', Borrado = 0, TienePreparacion = 0, esCombo = 0,
            TipoAbastecimiento = @tipo, CantidadMinima = @min, CantidadMaxima = @max, ${colStock} = @stock
        WHERE Codigo = @codigo;
        SELECT ID FROM Productos WHERE Codigo = @codigo;
      `)
    return r.recordset[0].ID as number
  }

  const mesero = async (codigo: string, tipo: number) => {
    const r = await pool
      .request()
      .input('codigo', sql.VarChar, codigo)
      .input('nombre', sql.NVarChar, `E2E tipo ${tipo}`)
      .input('tipo', sql.Int, tipo)
      .query(`
        IF NOT EXISTS (SELECT 1 FROM Meseros WHERE Codigo = @codigo)
          INSERT INTO Meseros (Nombre, Codigo, Activo, TipoUsuarioID) VALUES (@nombre, @codigo, 1, @tipo);
        UPDATE Meseros SET Nombre = @nombre, Activo = 1, TipoUsuarioID = @tipo WHERE Codigo = @codigo;
        SELECT MeseroID FROM Meseros WHERE Codigo = @codigo;
      `)
    return r.recordset[0].MeseroID as number
  }

  const proveedores = { principal: await proveedor('E2E Proveedor Principal'), otro: await proveedor('E2E Proveedor Otro') }
  const productos = {
    directoConProveedor: await producto('E2E-OC-1', 'E2E directo con proveedor', 2, 10, 20, 50),
    directoSinProveedor: await producto('E2E-OC-2', 'E2E directo sin proveedor', 2, 10, 20, 50),
    centro: await producto('E2E-OC-3', 'E2E despacho del centro', 1, 10, 20, 50),
    diario: await producto('E2E-OC-4', 'E2E gestion diaria', 3, 10, 20, 50)
  }
  await pool
    .request()
    .input('p', sql.Int, productos.directoConProveedor)
    .input('prov', sql.Int, proveedores.principal)
    .input('p2', sql.Int, productos.directoSinProveedor)
    .query(`
      DELETE FROM ProductosProveedores WHERE ProductoID IN (@p, @p2);
      INSERT INTO ProductosProveedores (ProductoID, ProveedorID, Principal) VALUES (@p, @prov, 1);
    `)
  const meseros = {
    supervisor: await mesero('E2EOC1', 1),
    cajero: await mesero('E2EOC3', 3),
    almacenero: await mesero('E2EOC8', 8)
  }
  return { almacenId, colStock, proveedores, productos, meseros }
}

// Modo y regla tal cual quedan en la base (regla null = columna sin valor)
async function poner(modo: number, regla: number | null) {
  await pool
    .request()
    .input('modo', sql.TinyInt, modo)
    .input('regla', sql.TinyInt, regla)
    .query('UPDATE Configuraciones SET ModoOrdenesCompra = @modo, ReposicionOrdenesCompra = @regla')
}

// ---------------------------------------------------------------- Tarea 2

async function seccionConfig() {
  console.log('--- Tarea 2: modo del modulo ---')
  const { getConfigOrdenes, getResumenOrdenes } = await import('../src/actions/inventario/ordenes/config')
  const igual = (a: object, b: object) => JSON.stringify(a) === JSON.stringify(b)

  await quitarEsquema()
  const sinTabla = await getConfigOrdenes()
  check('sin tabla OrdenesCompra: modo 0, regla 1', igual(sinTabla, { modo: 0, regla: 1 }), JSON.stringify(sinTabla))
  const resumenSinTabla = await getResumenOrdenes()
  check('sin tabla: resumen en 0', igual(resumenSinTabla, { modo: 0, porLlegar: 0 }), JSON.stringify(resumenSinTabla))

  await prepararEsquema()
  await pool.request().query('ALTER TABLE Configuraciones DROP COLUMN ModoOrdenesCompra')
  const sinColumna = await getConfigOrdenes()
  check('tabla sin columna de modo: modo 0', igual(sinColumna, { modo: 0, regla: 1 }), JSON.stringify(sinColumna))

  await prepararEsquema()
  const semilla = await sembrar()
  const otra = await sembrar()
  check('sembrar dos veces da los mismos ids', igual(semilla, otra))
  const filas = await pool
    .request()
    .query(`SELECT (SELECT COUNT(*) FROM Configuraciones) AS conf, (SELECT COUNT(*) FROM Productos WHERE Codigo LIKE 'E2E-OC-%') AS prods`)
  check('sembrar no duplica filas', filas.recordset[0].conf === 1 && filas.recordset[0].prods === 4)

  await poner(0, 1)
  check('modo 0', (await getConfigOrdenes()).modo === 0)
  await poner(2, 2)
  const dos = await getConfigOrdenes()
  check('modo 2 regla 2', igual(dos, { modo: 2, regla: 2 }), JSON.stringify(dos))
  await poner(7, 1)
  check('modo 7 se lee como 0', (await getConfigOrdenes()).modo === 0)
  await poner(1, null)
  const nula = await getConfigOrdenes()
  check('regla NULL se lee como 1', igual(nula, { modo: 1, regla: 1 }), JSON.stringify(nula))

  // resumen: cuenta solo Emitida y solo con el modulo activo
  await poner(2, 1)
  const insertar = (estado: string) =>
    pool
      .request()
      .input('estado', sql.VarChar, estado)
      .input('alm', sql.Int, semilla.almacenId)
      .query(`INSERT INTO OrdenesCompra (Estado, AlmacenID, FechaSolicitud) OUTPUT INSERTED.OrdenCompraID VALUES (@estado, @alm, GETDATE())`)
  const ids: number[] = []
  try {
    check('resumen sin ordenes', (await getResumenOrdenes()).porLlegar === 0)
    ids.push((await insertar('Emitida')).recordset[0].OrdenCompraID)
    ids.push((await insertar('Solicitada')).recordset[0].OrdenCompraID)
    const activo = await getResumenOrdenes()
    check('resumen cuenta solo Emitida', igual(activo, { modo: 2, porLlegar: 1 }), JSON.stringify(activo))
    await poner(0, 1)
    const apagado = await getResumenOrdenes()
    check('modulo apagado: porLlegar 0', igual(apagado, { modo: 0, porLlegar: 0 }), JSON.stringify(apagado))
  } finally {
    const validos = ids.filter((id) => Number.isInteger(id))
    if (validos.length > 0) await pool.request().query(`DELETE FROM OrdenesCompra WHERE OrdenCompraID IN (${validos.join(',')})`)
  }
  return semilla
}

// ---------------------------------------------------------------- Tarea 3

// Borra las ordenes del almacen E2E y sus lineas (solo base de descarte)
async function limpiarOrdenes(almacenId: number) {
  await pool
    .request()
    .input('alm', sql.Int, almacenId)
    .query(`
      DELETE FROM DetallesOrdenCompra WHERE OrdenCompraID IN (SELECT OrdenCompraID FROM OrdenesCompra WHERE AlmacenID = @alm);
      DELETE FROM OrdenesCompra WHERE AlmacenID = @alm;
    `)
}

async function seccionSolicitudes() {
  console.log('--- Tarea 3: solicitudes ---')
  const s = await import('../src/actions/inventario/ordenes/solicitudes')
  await prepararEsquema()
  const semilla = await sembrar()
  await limpiarOrdenes(semilla.almacenId)
  await poner(2, 1)
  const p = semilla.productos
  const sup = { meseroId: semilla.meseros.supervisor, nombre: 'E2E tipo 1', tipoUsuarioId: 1 }
  const cajero = { meseroId: semilla.meseros.cajero, nombre: 'E2E tipo 3', tipoUsuarioId: 3 }
  const contar = async () => (await pool.request().query('SELECT COUNT(*) AS n FROM OrdenesCompra')).recordset[0].n as number
  const lineasDe = async (ordenId: number) =>
    (
      await pool
        .request()
        .input('id', sql.Int, ordenId)
        .query('SELECT ProductoID, CantidadSolicitada, StockContado FROM DetallesOrdenCompra WHERE OrdenCompraID = @id ORDER BY ProductoID')
    ).recordset as { ProductoID: number; CantidadSolicitada: number; StockContado: number | null }[]
  const firma = (ls: { ProductoID: number; CantidadSolicitada: number }[]) =>
    ls.map((l) => `${l.ProductoID}:${l.CantidadSolicitada}`).join(',')

  try {
    // alta: dos grupos por origen
    const pedido = [
      { productoId: p.directoConProveedor, cantidad: 5 },
      { productoId: p.directoSinProveedor, cantidad: 2.5 },
      { productoId: p.centro, cantidad: 1 },
      { productoId: p.diario, cantidad: 3 }
    ]
    const antes = await contar()
    const r1 = await s.crearSolicitud(sup, semilla.almacenId, pedido)
    check('crear: ok con dos ordenes', r1.ok && r1.duplicada === false && r1.ordenIds?.length === 2, JSON.stringify(r1))
    const ids = r1.ordenIds ?? []
    const filas = (
      await pool.request().query(`
        SELECT o.OrdenCompraID, o.Estado, o.ProveedorID, o.AlmacenID, o.SolicitadaPorID, o.Nro,
               (SELECT COUNT(*) FROM DetallesOrdenCompra d WHERE d.OrdenCompraID = o.OrdenCompraID) AS lineas
        FROM OrdenesCompra o WHERE o.OrdenCompraID IN (${ids.filter(Number.isInteger).join(',') || 0})
      `)
    ).recordset
    const conProv = filas.find((f) => f.ProveedorID === semilla.proveedores.principal)
    const sinProv = filas.find((f) => f.ProveedorID === null)
    check('crear: orden del proveedor principal con una linea', conProv?.lineas === 1, JSON.stringify(filas))
    check('crear: orden sin proveedor con tres lineas', sinProv?.lineas === 3, JSON.stringify(filas))
    check(
      'crear: Solicitada, solicitante, almacen y Nro NULL',
      filas.length === 2 &&
        filas.every(
          (f) =>
            f.Estado === 'Solicitada' &&
            f.SolicitadaPorID === sup.meseroId &&
            f.AlmacenID === semilla.almacenId &&
            f.Nro === null
        ),
      JSON.stringify(filas)
    )
    check('crear: dos filas nuevas', (await contar()) === antes + 2)

    // doble envio
    const r2 = await s.crearSolicitud(sup, semilla.almacenId, pedido)
    check(
      'reenvio: duplicada con los mismos ids',
      r2.ok && r2.duplicada === true && JSON.stringify(r2.ordenIds) === JSON.stringify(ids),
      JSON.stringify(r2)
    )
    check('reenvio: no agrega filas', (await contar()) === antes + 2)

    // almacen inexistente
    const r3 = await s.crearSolicitud(sup, 999999, pedido)
    check('almacen inexistente: ok falso', !r3.ok, JSON.stringify(r3))
    check('almacen inexistente: cero filas nuevas', (await contar()) === antes + 2)

    // lista: modo 1, el cajero solo ve las suyas
    await poner(1, 1)
    const rc = await s.crearSolicitud(cajero, semilla.almacenId, [{ productoId: p.centro, cantidad: 4 }])
    check('modo 1: el cajero puede crear', rc.ok && rc.ordenIds?.length === 1, JSON.stringify(rc))
    const idCajero = rc.ordenIds?.[0] ?? -1
    const deCajero = (await s.listarSolicitudes(cajero)).map((o) => o.ordenId)
    check(
      'lista del tipo 3: solo las suyas',
      deCajero.includes(idCajero) && !ids.some((id) => deCajero.includes(id)),
      JSON.stringify(deCajero)
    )
    const deSup = (await s.listarSolicitudes(sup)).map((o) => o.ordenId)
    check('lista del tipo 1: todas', [...ids, idCajero].every((id) => deSup.includes(id)), JSON.stringify(deSup))
    check('lista: mas nuevas primero', deSup.indexOf(idCajero) < deSup.indexOf(ids[0]), JSON.stringify(deSup))

    // detalle con y sin valores
    const idSin = sinProv?.OrdenCompraID as number
    const idCon = conProv?.OrdenCompraID as number
    await pool
      .request()
      .input('id', sql.Int, idSin)
      .query('UPDATE DetallesOrdenCompra SET StockContado = 1, Minimo = 2, Maximo = 3, CantidadSugerida = 4 WHERE OrdenCompraID = @id')
    const ciego = await s.getOrden(idSin, false)
    check(
      'getOrden sin valores: stock, minimo, maximo y sugerida en null',
      ciego !== null &&
        ciego.lineas.length === 3 &&
        ciego.lineas.every((l) => l.stockContado === null && l.minimo === null && l.maximo === null && l.sugerida === null),
      JSON.stringify(ciego?.lineas)
    )
    const conValores = await s.getOrden(idSin, true)
    check(
      'getOrden con valores: trae la foto',
      conValores !== null && conValores.lineas.every((l) => l.stockContado === 1 && l.minimo === 2 && l.maximo === 3 && l.sugerida === 4),
      JSON.stringify(conValores?.lineas)
    )
    check(
      'getOrden: cabecera',
      conValores?.orden.estado === 'Solicitada' &&
        conValores.orden.proveedor === '' &&
        conValores.orden.almacen === 'E2E Almacen OC' &&
        conValores.orden.solicitadaPor === 'E2E tipo 1' &&
        conValores.orden.cantidadLineas === 3,
      JSON.stringify(conValores?.orden)
    )
    check('getOrden inexistente: null', (await s.getOrden(999999, false)) === null)

    // edicion: cambia una y quita una; despues agrega una del mismo origen
    const nuevas = [
      { productoId: p.directoSinProveedor, cantidad: 7 },
      { productoId: p.diario, cantidad: 3 },
      { productoId: p.centro, cantidad: 2 }
    ]
    const ajena = await s.editarSolicitud(idSin, cajero, nuevas)
    check('editar ajena sin supervisar: ok falso', !ajena.ok, JSON.stringify(ajena))
    const vacia = await s.editarSolicitud(idSin, sup, [])
    check(
      'editar con lista vacia: ok falso',
      !vacia.ok && vacia.mensaje === 'Dejá al menos un insumo o anulá la solicitud',
      JSON.stringify(vacia)
    )
    const firmaOriginal = firma(await lineasDe(idSin))
    const otroOrigen = await s.editarSolicitud(idSin, sup, [...nuevas, { productoId: p.directoConProveedor, cantidad: 2 }])
    check(
      'editar: agregar uno de otro proveedor a una orden sin proveedor da ok falso',
      !otroOrigen.ok && otroOrigen.mensaje === 'Ese insumo se pide a otro proveedor: cargalo en una solicitud nueva',
      JSON.stringify(otroOrigen)
    )
    check('editar de otro origen: lineas sin cambios', firma(await lineasDe(idSin)) === firmaOriginal)
    const sinProvAOrdenConProv = await s.editarSolicitud(idCon, sup, [
      { productoId: p.directoConProveedor, cantidad: 5 },
      { productoId: p.centro, cantidad: 1 }
    ])
    check(
      'editar: agregar uno sin proveedor a una orden con proveedor da ok falso',
      !sinProvAOrdenConProv.ok &&
        sinProvAOrdenConProv.mensaje === 'Ese insumo se pide a otro proveedor: cargalo en una solicitud nueva',
      JSON.stringify(sinProvAOrdenConProv)
    )
    const quita = await s.editarSolicitud(idSin, sup, nuevas.filter((l) => l.productoId !== p.centro))
    check('editar: cambia una y quita una, ok', quita.ok, JSON.stringify(quita))
    const ed = await s.editarSolicitud(idSin, sup, nuevas)
    check('editar: agrega una del mismo origen, ok', ed.ok, JSON.stringify(ed))
    const tras = await lineasDe(idSin)
    const esperado = [...nuevas]
      .sort((a, b) => a.productoId - b.productoId)
      .map((l) => `${l.productoId}:${l.cantidad}`)
      .join(',')
    check('editar: quedan exactamente las lineas pedidas', firma(tras) === esperado, firma(tras))
    check(
      'editar: la linea que sigue conserva su foto y la nueva va en NULL',
      tras.find((l) => l.ProductoID === p.diario)?.StockContado === 1 &&
        tras.find((l) => l.ProductoID === p.centro)?.StockContado === null,
      JSON.stringify(tras)
    )
    await pool.request().input('id', sql.Int, idSin).query(`UPDATE OrdenesCompra SET Estado = 'Emitida' WHERE OrdenCompraID = @id`)
    const emitida = await s.editarSolicitud(idSin, sup, [{ productoId: p.centro, cantidad: 9 }])
    check('editar emitida: ok falso', !emitida.ok && emitida.mensaje === 'La solicitud ya no se puede editar', JSON.stringify(emitida))
    check('editar emitida: lineas sin cambios', firma(await lineasDe(idSin)) === esperado)

    // anulacion
    const sinMotivo = await s.anularSolicitud(idCon, sup, '  ')
    check('anular sin motivo: ok falso', !sinMotivo.ok, JSON.stringify(sinMotivo))
    const anulada = await s.anularSolicitud(idCon, sup, 'E2E ya no hace falta')
    const filaAnulada = (
      await pool.request().input('id', sql.Int, idCon).query('SELECT Estado, MotivoAnulacion FROM OrdenesCompra WHERE OrdenCompraID = @id')
    ).recordset[0]
    check(
      'anular: Anulada con motivo',
      anulada.ok && filaAnulada?.Estado === 'Anulada' && filaAnulada?.MotivoAnulacion === 'E2E ya no hace falta',
      JSON.stringify({ anulada, filaAnulada })
    )
    const otraVez = await s.anularSolicitud(idCon, sup, 'E2E otra vez')
    check('anular dos veces: ok falso', !otraVez.ok, JSON.stringify(otraVez))

    // guarda por lote: envios distintos seguidos no se mezclan
    await limpiarOrdenes(semilla.almacenId)
    const envioA = [{ productoId: p.centro, cantidad: 1 }]
    const envioB = [{ productoId: p.diario, cantidad: 2 }]
    const rA = await s.crearSolicitud(sup, semilla.almacenId, envioA)
    const rB = await s.crearSolicitud(sup, semilla.almacenId, envioB)
    check('lote: A y B se crean aparte', rA.ok && rB.ok && rA.duplicada === false && rB.duplicada === false, JSON.stringify({ rA, rB }))
    const trasAB = await contar()
    const rB2 = await s.crearSolicitud(sup, semilla.almacenId, envioB)
    check(
      'lote: reintento de B es duplicada con los ids de B',
      rB2.ok && rB2.duplicada === true && JSON.stringify(rB2.ordenIds) === JSON.stringify(rB.ordenIds),
      JSON.stringify(rB2)
    )
    check('lote: reintento de B no inserta', (await contar()) === trasAB)
    const rAB = await s.crearSolicitud(sup, semilla.almacenId, [...envioA, ...envioB])
    check('lote: A+B no es duplicada', rAB.ok && rAB.duplicada === false, JSON.stringify(rAB))
    check('lote: A+B inserta', (await contar()) === trasAB + 1)

    // productos fuera del catalogo: borrados, con preparacion o combos
    await pool.request().input('p', sql.Int, p.diario).query('UPDATE Productos SET Borrado = 1 WHERE ID = @p')
    try {
      const borrado = await s.crearSolicitud(sup, semilla.almacenId, [{ productoId: p.diario, cantidad: 9 }])
      const avisoDiario = 'El insumo E2E gestion diaria ya no está disponible: quitalo de la solicitud'
      check(
        'crear con producto borrado: ok falso y lo nombra',
        !borrado.ok && borrado.mensaje === avisoDiario,
        JSON.stringify(borrado)
      )
      const idA = rA.ordenIds?.[0] ?? -1
      const edBorrado = await s.editarSolicitud(idA, sup, [
        { productoId: p.centro, cantidad: 1 },
        { productoId: p.diario, cantidad: 9 }
      ])
      check(
        'editar agregando producto borrado: ok falso y lo nombra',
        !edBorrado.ok && edBorrado.mensaje === avisoDiario,
        JSON.stringify(edBorrado)
      )
      const idInexistente = (
        await pool.request().query('SELECT ISNULL(MAX(ID), 0) + 1000 AS id FROM Productos')
      ).recordset[0].id as number
      const inexistente = await s.crearSolicitud(sup, semilla.almacenId, [
        { productoId: p.centro, cantidad: 1 },
        { productoId: idInexistente, cantidad: 1 }
      ])
      check(
        'crear con un id que no existe: lo nombra por id',
        !inexistente.ok &&
          inexistente.mensaje === `El insumo #${idInexistente} ya no está disponible: quitalo de la solicitud`,
        JSON.stringify(inexistente)
      )
    } finally {
      await pool.request().input('p', sql.Int, p.diario).query('UPDATE Productos SET Borrado = 0 WHERE ID = @p')
    }
    await pool.request().input('p', sql.Int, p.centro).query('UPDATE Productos SET esCombo = 1 WHERE ID = @p')
    try {
      const combo = await s.crearSolicitud(sup, semilla.almacenId, [{ productoId: p.centro, cantidad: 9 }])
      check('crear con combo: ok falso', !combo.ok, JSON.stringify(combo))
    } finally {
      await pool.request().input('p', sql.Int, p.centro).query('UPDATE Productos SET esCombo = 0 WHERE ID = @p')
    }

    // ventana de duplicado: 60 minutos, por lote exacto
    await limpiarOrdenes(semilla.almacenId)
    const envioC = [{ productoId: p.centro, cantidad: 6 }]
    const rC = await s.crearSolicitud(sup, semilla.almacenId, envioC)
    const idsC = (rC.ordenIds ?? []).filter(Number.isInteger)
    const correrLote = async (minutos: number) => {
      const fecha = moment().tz('America/La_Paz').subtract(minutos, 'minutes').format('YYYY-MM-DD HH:mm:ss')
      await pool
        .request()
        .input('f', sql.VarChar, fecha)
        .query(`UPDATE OrdenesCompra SET FechaSolicitud = @f WHERE OrdenCompraID IN (${idsC.join(',') || 0})`)
    }
    await correrLote(30)
    const r30 = await s.crearSolicitud(sup, semilla.almacenId, envioC)
    check(
      'ventana: reenvio identico de hace 30 min es duplicada',
      rC.ok && r30.ok && r30.duplicada === true && JSON.stringify(r30.ordenIds) === JSON.stringify(idsC),
      JSON.stringify({ rC, r30 })
    )
    await correrLote(61)
    const r61 = await s.crearSolicitud(sup, semilla.almacenId, envioC)
    check(
      'ventana: uno identico de hace 61 min se crea aparte',
      r61.ok && r61.duplicada === false && !(r61.ordenIds ?? []).some((id) => idsC.includes(id)),
      JSON.stringify(r61)
    )
  } finally {
    await limpiarOrdenes(semilla.almacenId)
  }
}

// ---------------------------------------------------------------- Tarea 4

async function seccionRecepcion() {
  console.log('--- Tarea 4: pedidos por llegar y recepcion ---')
  const r = await import('../src/actions/inventario/ordenes/recepcion')
  await prepararEsquema()
  const semilla = await sembrar()
  await limpiarOrdenes(semilla.almacenId)
  await poner(2, 1)
  const p = semilla.productos
  const almacenero = { meseroId: semilla.meseros.almacenero, nombre: 'E2E tipo 8', tipoUsuarioId: 8 }

  // Orden Emitida como la deja Restotech; pedidas: [productoId, CantidadPedida]
  const emitida = async (nro: number, entrega: string | null, pedidas: [number, number][]) => {
    const ins = await pool
      .request()
      .input('nro', sql.Int, nro)
      .input('alm', sql.Int, semilla.almacenId)
      .input('entrega', sql.VarChar, entrega)
      .query(`
        INSERT INTO OrdenesCompra (Nro, Estado, AlmacenID, FechaSolicitud, FechaEmision, FechaEntregaEstimada, EmitidaPor)
        OUTPUT INSERTED.OrdenCompraID
        VALUES (@nro, 'Emitida', @alm, GETDATE(), GETDATE(), @entrega, 'E2E compras')
      `)
    const ordenId = ins.recordset[0].OrdenCompraID as number
    for (const [productoId, pedida] of pedidas) {
      await pool
        .request()
        .input('id', sql.Int, ordenId)
        .input('p', sql.Int, productoId)
        .input('pedida', sql.Float, pedida)
        .query(`
          INSERT INTO DetallesOrdenCompra (OrdenCompraID, ProductoID, CantidadSolicitada, CantidadPedida)
          VALUES (@id, @p, @pedida, @pedida)
        `)
    }
    return ordenId
  }
  const cabecera = async (ordenId: number) =>
    (
      await pool
        .request()
        .input('id', sql.Int, ordenId)
        .query(`
          SELECT Estado, CAST(ConDiferencias AS int) AS ConDiferencias, RecibidaPorID, FechaRecepcion,
                 ObservacionRecepcion
          FROM OrdenesCompra WHERE OrdenCompraID = @id
        `)
    ).recordset[0]
  const lineas = async (ordenId: number) =>
    (
      await pool
        .request()
        .input('id', sql.Int, ordenId)
        .query(`
          SELECT ProductoID, CantidadRecibida, CantidadNotaProveedor, ObservacionRecepcion
          FROM DetallesOrdenCompra WHERE OrdenCompraID = @id
        `)
    ).recordset as {
      ProductoID: number
      CantidadRecibida: number | null
      CantidadNotaProveedor: number | null
      ObservacionRecepcion: string | null
    }[]
  const stocks = async () =>
    JSON.stringify(
      (
        await pool
          .request()
          .input('a', sql.Int, p.directoSinProveedor)
          .input('b', sql.Int, p.centro)
          .input('c', sql.Int, p.diario)
          .query(`SELECT ID, ${semilla.colStock} AS Stock FROM Productos WHERE ID IN (@a, @b, @c) ORDER BY ID`)
      ).recordset
    )

  try {
    const stockAntes = await stocks()
    const principal = await emitida(1, '2026-12-10 00:00:00', [
      [p.directoSinProveedor, 200],
      [p.centro, 50],
      [p.diario, 0]
    ])
    const antes = await emitida(2, '2026-12-05 00:00:00', [[p.centro, 10]])
    const sinFecha = await emitida(3, null, [[p.centro, 10]])
    const solicitada = (
      await pool
        .request()
        .input('alm', sql.Int, semilla.almacenId)
        .query(`INSERT INTO OrdenesCompra (Estado, AlmacenID, FechaSolicitud) OUTPUT INSERTED.OrdenCompraID VALUES ('Solicitada', @alm, GETDATE())`)
    ).recordset[0].OrdenCompraID as number
    const atendida = (
      await pool
        .request()
        .input('alm', sql.Int, semilla.almacenId)
        .query(`INSERT INTO OrdenesCompra (Estado, AlmacenID, FechaSolicitud) OUTPUT INSERTED.OrdenCompraID VALUES ('Atendida', @alm, GETDATE())`)
    ).recordset[0].OrdenCompraID as number

    // detalle para recibir: las solicitudes no se leen por esta via
    check('detalle para recibir: Solicitada da null', (await r.getOrdenParaRecibir(solicitada)) === null)
    check('detalle para recibir: Atendida da null', (await r.getOrdenParaRecibir(atendida)) === null)
    const paraRecibir = await r.getOrdenParaRecibir(principal)
    check(
      'detalle para recibir: Emitida la trae, sin recibidaPorId',
      paraRecibir?.orden.estado === 'Emitida' && paraRecibir.recibidaPorId === null,
      JSON.stringify(paraRecibir?.orden)
    )
    check('detalle para recibir: inexistente da null', (await r.getOrdenParaRecibir(999999)) === null)

    // por llegar
    const lista = (await r.listarPorLlegar()).map((o) => o.ordenId)
    check('por llegar: trae la orden emitida', lista.includes(principal), JSON.stringify(lista))
    check(
      'por llegar: fecha estimada anterior primero y sin fecha al final',
      lista.indexOf(antes) < lista.indexOf(principal) && lista.indexOf(principal) < lista.indexOf(sinFecha),
      JSON.stringify(lista)
    )
    check('por llegar: la Solicitada no aparece', !lista.includes(solicitada), JSON.stringify(lista))
    const resumen = (await r.listarPorLlegar()).find((o) => o.ordenId === principal)
    check('por llegar: Nro y estado', resumen?.nro === 1 && resumen.estado === 'Emitida', JSON.stringify(resumen))
    check('por llegar: cuenta solo las lineas con pedida > 0', resumen?.cantidadLineas === 2, JSON.stringify(resumen))

    // linea
    const linea = { productoId: p.directoSinProveedor, recibida: 180, notaProveedor: 200, observacion: '' }
    const g1 = await r.guardarLineaRecepcion(principal, linea)
    const g1b = await r.guardarLineaRecepcion(principal, linea)
    const l1 = (await lineas(principal)).find((l) => l.ProductoID === p.directoSinProveedor)
    check(
      'linea: recibida 180 y nota 200 guardadas (repetir da lo mismo)',
      g1.ok && g1b.ok && l1?.CantidadRecibida === 180 && l1?.CantidadNotaProveedor === 200,
      JSON.stringify({ g1, g1b, l1 })
    )
    const negativa = await r.guardarLineaRecepcion(principal, { ...linea, recibida: -1 })
    check('linea: recibida -1 da ok falso', !negativa.ok, JSON.stringify(negativa))
    const notaNegativa = await r.guardarLineaRecepcion(principal, { ...linea, notaProveedor: -5 })
    check('linea: nota negativa da ok falso', !notaNegativa.ok, JSON.stringify(notaNegativa))
    const obsLarga = await r.guardarLineaRecepcion(principal, { ...linea, observacion: 'x'.repeat(501) })
    check('linea: observacion de 501 da ok falso', !obsLarga.ok, JSON.stringify(obsLarga))
    check(
      'linea: los rechazos no cambian la linea',
      (await lineas(principal)).find((l) => l.ProductoID === p.directoSinProveedor)?.CantidadRecibida === 180
    )

    // cierre sin observacion (CA-9)
    const sinObs = await r.cerrarRecepcion(principal, almacenero, '')
    check(
      'cierre sin observaciones: ok falso',
      !sinObs.ok && sinObs.mensaje === 'Falta la observación en 1 insumo con diferencia',
      JSON.stringify(sinObs)
    )
    check('cierre sin observaciones: sigue Emitida', (await cabecera(principal))?.Estado === 'Emitida')

    // cierre con observacion en la linea que difiere
    await r.guardarLineaRecepcion(principal, { ...linea, observacion: 'E2E faltaron 20' })
    const cierre = await r.cerrarRecepcion(principal, almacenero, '')
    const cab = await cabecera(principal)
    const ls = await lineas(principal)
    check('cierre: ok con diferencias', cierre.ok && cierre.conDiferencias === true, JSON.stringify(cierre))
    check(
      'cierre: Recibida, ConDiferencias 1, RecibidaPorID y FechaRecepcion',
      cab?.Estado === 'Recibida' &&
        cab.ConDiferencias === 1 &&
        cab.RecibidaPorID === almacenero.meseroId &&
        cab.FechaRecepcion !== null,
      JSON.stringify(cab)
    )
    check(
      'cierre: la linea no tocada queda en 50 y la de pedido 0 en NULL',
      ls.find((l) => l.ProductoID === p.centro)?.CantidadRecibida === 50 &&
        ls.find((l) => l.ProductoID === p.diario)?.CantidadRecibida === null,
      JSON.stringify(ls)
    )
    check('cierre: el stock de los productos no cambio', (await stocks()) === stockAntes)
    const recibida = await r.getOrdenParaRecibir(principal)
    check(
      'detalle para recibir: Recibida trae quien la recibio',
      recibida?.orden.estado === 'Recibida' && recibida.recibidaPorId === almacenero.meseroId,
      JSON.stringify({ estado: recibida?.orden.estado, recibidaPorId: recibida?.recibidaPorId })
    )

    // despues del cierre
    const tarde = await r.guardarLineaRecepcion(principal, { ...linea, recibida: 1 })
    check(
      'linea despues del cierre: ok falso',
      !tarde.ok && tarde.mensaje === 'La orden ya no está pendiente de recepción',
      JSON.stringify(tarde)
    )
    check(
      'linea despues del cierre: no cambia',
      (await lineas(principal)).find((l) => l.ProductoID === p.directoSinProveedor)?.CantidadRecibida === 180
    )
    const segundo = await r.cerrarRecepcion(principal, almacenero, '')
    check('segundo cierre: ok falso', !segundo.ok, JSON.stringify(segundo))

    // anulada por compras antes de cerrar
    const anulada = await emitida(4, null, [[p.centro, 10]])
    await pool.request().input('id', sql.Int, anulada).query(`UPDATE OrdenesCompra SET Estado = 'Anulada' WHERE OrdenCompraID = @id`)
    const cierreAnulada = await r.cerrarRecepcion(anulada, almacenero, '')
    check(
      'anulada: cerrar da ok falso y sigue Anulada',
      !cierreAnulada.ok && (await cabecera(anulada))?.Estado === 'Anulada',
      JSON.stringify(cierreAnulada)
    )

    // no llego nada: todo en 0 con observacion general
    const nada = await emitida(5, null, [
      [p.directoSinProveedor, 200],
      [p.centro, 50]
    ])
    for (const productoId of [p.directoSinProveedor, p.centro]) {
      await r.guardarLineaRecepcion(nada, { productoId, recibida: 0, notaProveedor: null, observacion: '' })
    }
    const cierreNada = await r.cerrarRecepcion(nada, almacenero, 'E2E no llego el camion')
    const cabNada = await cabecera(nada)
    check(
      'todo en 0 con observacion general: cierra con diferencias',
      cierreNada.ok && cabNada?.ConDiferencias === 1 && cabNada.ObservacionRecepcion === 'E2E no llego el camion',
      JSON.stringify({ cierreNada, cabNada })
    )

    // llego de mas
    const demas = await emitida(6, null, [[p.directoSinProveedor, 200]])
    await r.guardarLineaRecepcion(demas, {
      productoId: p.directoSinProveedor,
      recibida: 210,
      notaProveedor: null,
      observacion: 'E2E mandaron de mas'
    })
    const cierreDemas = await r.cerrarRecepcion(demas, almacenero, '')
    check('210 de 200 con observacion: cierra', cierreDemas.ok && (await cabecera(demas))?.ConDiferencias === 1, JSON.stringify(cierreDemas))

    // sin tocar nada
    const intacta = await emitida(7, null, [
      [p.directoSinProveedor, 200],
      [p.centro, 50]
    ])
    const cierreIntacta = await r.cerrarRecepcion(intacta, almacenero, '')
    const lsIntacta = await lineas(intacta)
    check(
      'sin tocar nada: cierra sin diferencias y recibida = pedida',
      cierreIntacta.ok &&
        cierreIntacta.conDiferencias === false &&
        (await cabecera(intacta))?.ConDiferencias === 0 &&
        lsIntacta.find((l) => l.ProductoID === p.directoSinProveedor)?.CantidadRecibida === 200 &&
        lsIntacta.find((l) => l.ProductoID === p.centro)?.CantidadRecibida === 50,
      JSON.stringify({ cierreIntacta, lsIntacta })
    )

    // decimales: 12.3456 de 12.5 con observacion se guarda en 3 decimales y marca diferencia
    const decimal = await emitida(8, null, [[p.directoSinProveedor, 12.5]])
    const gDecimal = await r.guardarLineaRecepcion(decimal, {
      productoId: p.directoSinProveedor,
      recibida: 12.3456,
      notaProveedor: null,
      observacion: 'E2E falto un poco'
    })
    const lDecimal = (await lineas(decimal)).find((l) => l.ProductoID === p.directoSinProveedor)
    check('12.3456 de 12.5: se guarda 12.346', gDecimal.ok && lDecimal?.CantidadRecibida === 12.346, JSON.stringify({ gDecimal, lDecimal }))
    const cierreDecimal = await r.cerrarRecepcion(decimal, almacenero, '')
    check(
      '12.3456 de 12.5: el cierre marca diferencias',
      cierreDecimal.ok && cierreDecimal.conDiferencias === true && (await cabecera(decimal))?.ConDiferencias === 1,
      JSON.stringify(cierreDecimal)
    )
    check('ningun cierre cambio el stock', (await stocks()) === stockAntes)
  } finally {
    await limpiarOrdenes(semilla.almacenId)
  }
}

// ---------------------------------------------------------------- Tarea 7

async function seccionGeneracion() {
  console.log('--- Tarea 7: solicitud automatica desde el conteo ---')
  const g = await import('../src/actions/inventario/ordenes/generarSolicitudes')
  const { ensureTablasConteo } = await import('../src/actions/inventario/schema')
  await prepararEsquema()
  const semilla = await sembrar()
  await ensureTablasConteo()
  await limpiarOrdenes(semilla.almacenId)
  const prov = semilla.proveedores

  // Insumos propios de esta seccion (codigo E2E-GEN-*): no alteran los de sembrar()
  const insumo = async (codigo: string, tipo: number, min: number | null, max: number | null, proveedorId: number | null) => {
    const r = await pool
      .request()
      .input('codigo', sql.VarChar, codigo)
      .input('nombre', sql.VarChar, `E2E ${codigo}`)
      .input('tipo', sql.TinyInt, tipo)
      .input('min', sql.Float, min)
      .input('max', sql.Float, max)
      .query(`
        IF NOT EXISTS (SELECT 1 FROM Productos WHERE Codigo = @codigo)
          INSERT INTO Productos (Nombre, Codigo, Presentacion, Borrado, TienePreparacion, esCombo)
          VALUES (@nombre, @codigo, 'Unidad', 0, 0, 0);
        UPDATE Productos
        SET Nombre = @nombre, Presentacion = 'Unidad', Borrado = 0, TienePreparacion = 0, esCombo = 0,
            TipoAbastecimiento = @tipo, CantidadMinima = @min, CantidadMaxima = @max
        WHERE Codigo = @codigo;
        SELECT ID FROM Productos WHERE Codigo = @codigo;
      `)
    const id = r.recordset[0].ID as number
    await pool.request().input('p', sql.Int, id).query('DELETE FROM ProductosProveedores WHERE ProductoID = @p')
    if (proveedorId !== null) {
      await pool
        .request()
        .input('p', sql.Int, id)
        .input('prov', sql.Int, proveedorId)
        .query('INSERT INTO ProductosProveedores (ProductoID, ProveedorID, Principal) VALUES (@p, @prov, 1)')
    }
    return id
  }
  const papa = await insumo('E2E-GEN-PAPA', 2, 50, 120, prov.principal)
  const queso = await insumo('E2E-GEN-QUESO', 2, 100, 300, prov.otro)
  const pan = await insumo('E2E-GEN-PAN', 3, 100, 300, null)
  const harina = await insumo('E2E-GEN-HARINA', 1, 10, 40, null)
  const sinMinimo = await insumo('E2E-GEN-SINMIN', 2, null, 40, prov.principal)
  const minimoCero = await insumo('E2E-GEN-MINCERO', 1, 0, 40, null)
  const aceite = await insumo('E2E-GEN-ACEITE', 1, 10, 40, null)

  const conteos: number[] = []
  // Conteo en revision; contadas: [productoId, CantidadContada]
  const conteo = async (contadas: [number, number][]) => {
    const ins = await pool
      .request()
      .input('alm', sql.Int, semilla.almacenId)
      .input('mesero', sql.Int, semilla.meseros.supervisor)
      .query(`
        INSERT INTO KDS_Conteos (AlmacenID, NoVendibles, Estado, MeseroID, FechaCreacion)
        OUTPUT INSERTED.ConteoID VALUES (@alm, 0, 'revision', @mesero, GETDATE())
      `)
    const conteoId = ins.recordset[0].ConteoID as number
    conteos.push(conteoId)
    for (const [productoId, contada] of contadas) {
      await pool
        .request()
        .input('c', sql.Int, conteoId)
        .input('p', sql.Int, productoId)
        .input('contada', sql.Float, contada)
        .query(`
          INSERT INTO KDS_ConteoDetalles (ConteoID, ProductoID, CantidadContada, StockSnapshot, FechaConteo)
          VALUES (@c, @p, @contada, 0, GETDATE())
        `)
    }
    return conteoId
  }
  const ordenesDe = async (ajusteId: number) =>
    (
      await pool
        .request()
        .input('aj', sql.Int, ajusteId)
        .query(`
          SELECT OrdenCompraID, Estado, ProveedorID, AlmacenID, AjusteID, SolicitadaPorID, MotivoAnulacion
          FROM OrdenesCompra WHERE AjusteID = @aj ORDER BY OrdenCompraID
        `)
    ).recordset
  const lineasDe = async (ordenId: number) =>
    (
      await pool
        .request()
        .input('id', sql.Int, ordenId)
        .query(`
          SELECT ProductoID, StockContado, Minimo, Maximo, CantidadSugerida, CantidadSolicitada
          FROM DetallesOrdenCompra WHERE OrdenCompraID = @id ORDER BY ProductoID
        `)
    ).recordset
  const contar = async () =>
    (await pool.request().input('alm', sql.Int, semilla.almacenId).query('SELECT COUNT(*) AS n FROM OrdenesCompra WHERE AlmacenID = @alm'))
      .recordset[0].n as number
  // Ordenes automaticas Solicitada del almacen: ordenId -> productoId -> sugerida
  const automaticas = async () => {
    const filas = (
      await pool
        .request()
        .input('alm', sql.Int, semilla.almacenId)
        .query(`
          SELECT o.OrdenCompraID, d.ProductoID, d.CantidadSugerida
          FROM OrdenesCompra o LEFT JOIN DetallesOrdenCompra d ON d.OrdenCompraID = o.OrdenCompraID
          WHERE o.AlmacenID = @alm AND o.Estado = 'Solicitada' AND o.AjusteID IS NOT NULL
        `)
    ).recordset as { OrdenCompraID: number; ProductoID: number | null; CantidadSugerida: number | null }[]
    const porOrden = new Map<number, Map<number, number | null>>()
    for (const f of filas) {
      const o = porOrden.get(f.OrdenCompraID) ?? new Map<number, number | null>()
      if (f.ProductoID !== null) o.set(f.ProductoID, f.CantidadSugerida)
      porOrden.set(f.OrdenCompraID, o)
    }
    return porOrden
  }
  const ordenCon = async (productoId: number) =>
    Array.from((await automaticas()).entries()).filter(([, ps]) => ps.has(productoId)).map(([id]) => id)
  const estadoDe = async (ordenId: number) =>
    (
      await pool.request().input('id', sql.Int, ordenId).query('SELECT Estado, MotivoAnulacion FROM OrdenesCompra WHERE OrdenCompraID = @id')
    ).recordset[0] as { Estado: string; MotivoAnulacion: string | null } | undefined
  const limpiarPeriodos = () =>
    pool.request().query('DELETE FROM ProductosMinMaxPeriodo; DELETE FROM PeriodosAbastecimiento;')
  // AjusteID de fantasia: no existen en Ajustes, solo identifican la generacion
  const AJ = 990700

  try {
    await limpiarPeriodos()
    await poner(2, 1)
    const todos: [number, number][] = [
      [papa, 40],
      [queso, 500],
      [pan, 1],
      [harina, 5],
      [sinMinimo, 0],
      [minimoCero, 0]
    ]

    // regla 1 sin periodos
    const c1 = await conteo(todos)
    const r1 = await g.generarSolicitudesDesdeConteo(c1, AJ + 1)
    check('regla 1: dos ordenes generadas', r1.generadas === 2 && r1.reemplazadas === 0 && r1.ordenIds.length === 2, JSON.stringify(r1))
    const o1 = await ordenesDe(AJ + 1)
    const delProveedor = o1.find((o) => o.ProveedorID === prov.principal)
    const sinProveedor = o1.find((o) => o.ProveedorID === null)
    check(
      'regla 1: Solicitada, AjusteID del conteo, SolicitadaPorID NULL, almacen del conteo',
      o1.length === 2 &&
        o1.every((o) => o.Estado === 'Solicitada' && o.AjusteID === AJ + 1 && o.SolicitadaPorID === null && o.AlmacenID === semilla.almacenId),
      JSON.stringify(o1)
    )
    const lProv = delProveedor ? await lineasDe(delProveedor.OrdenCompraID) : []
    const lSin = sinProveedor ? await lineasDe(sinProveedor.OrdenCompraID) : []
    check(
      'regla 1: orden del proveedor con papa 80 (CA-17) y su foto',
      lProv.length === 1 &&
        lProv[0].ProductoID === papa &&
        lProv[0].StockContado === 40 &&
        lProv[0].Minimo === 50 &&
        lProv[0].Maximo === 120 &&
        lProv[0].CantidadSugerida === 80 &&
        lProv[0].CantidadSolicitada === 80,
      JSON.stringify(lProv)
    )
    check(
      'regla 1: orden sin proveedor con harina 35',
      lSin.length === 1 &&
        lSin[0].ProductoID === harina &&
        lSin[0].StockContado === 5 &&
        lSin[0].Minimo === 10 &&
        lSin[0].Maximo === 40 &&
        lSin[0].CantidadSugerida === 35 &&
        lSin[0].CantidadSolicitada === 35,
      JSON.stringify(lSin)
    )
    const generados = [...lProv, ...lSin].map((l) => l.ProductoID)
    check('regla 1: queso sobre el minimo no aparece', !generados.includes(queso))
    check('regla 1: pan de gestion diaria no aparece (CA-5)', !generados.includes(pan))
    check('sin minimo (NULL o 0) contado en 0: no aparece', !generados.includes(sinMinimo) && !generados.includes(minimoCero))

    // repetir con el mismo ajuste
    const antesRepetir = await contar()
    const r1b = await g.generarSolicitudesDesdeConteo(c1, AJ + 1)
    check(
      'mismo ajusteId: generadas 0 con las ordenes existentes',
      r1b.generadas === 0 && r1b.reemplazadas === 0 && JSON.stringify([...r1b.ordenIds].sort()) === JSON.stringify([...r1.ordenIds].sort()),
      JSON.stringify(r1b)
    )
    check('mismo ajusteId: no cambia la cantidad de ordenes', (await contar()) === antesRepetir)

    // conteo sin nada para pedir: ceros y las automaticas siguen
    const cNada = await conteo([[queso, 500]])
    const rNada = await g.generarSolicitudesDesdeConteo(cNada, AJ + 9)
    check('conteo sin faltantes: ceros', rNada.generadas === 0 && rNada.reemplazadas === 0 && rNada.ordenIds.length === 0, JSON.stringify(rNada))
    check(
      'conteo sin faltantes: las automaticas anteriores siguen Solicitada',
      (await ordenesDe(AJ + 1)).every((o) => o.Estado === 'Solicitada')
    )
    const ordenPapa1 = delProveedor?.OrdenCompraID as number
    const ordenHarina1 = sinProveedor?.OrdenCompraID as number

    // reemplazo por producto: un conteo de otro producto no toca la papa del conteo 1
    const cOtro = await conteo([[aceite, 5]])
    const rOtro = await g.generarSolicitudesDesdeConteo(cOtro, AJ + 10)
    check('otro producto: generadas 1, reemplazadas 0', rOtro.generadas === 1 && rOtro.reemplazadas === 0, JSON.stringify(rOtro))
    check(
      'otro producto: la papa del conteo 1 sigue y su orden sigue Solicitada',
      (await automaticas()).get(ordenPapa1)?.get(papa) === 80 && (await estadoDe(ordenPapa1))?.Estado === 'Solicitada'
    )
    const ordenAceite = rOtro.ordenIds[0]

    // se vuelve a contar papa bajo el minimo: la linea vieja se va y su orden queda Anulada
    const cPapa = await conteo([[papa, 20]])
    const rPapa = await g.generarSolicitudesDesdeConteo(cPapa, AJ + 11)
    check('papa recontada: generadas 1, reemplazadas 1', rPapa.generadas === 1 && rPapa.reemplazadas === 1, JSON.stringify(rPapa))
    const estadoPapa1 = await estadoDe(ordenPapa1)
    check(
      'papa recontada: la orden vieja queda Anulada con el motivo',
      estadoPapa1?.Estado === 'Anulada' && estadoPapa1.MotivoAnulacion === `Reemplazada por el conteo #${cPapa}`,
      JSON.stringify(estadoPapa1)
    )
    const conPapa = await ordenCon(papa)
    check(
      'papa recontada: una sola orden con papa, la nueva con 100',
      conPapa.length === 1 && conPapa[0] === rPapa.ordenIds[0] && (await automaticas()).get(conPapa[0])?.get(papa) === 100,
      JSON.stringify(conPapa)
    )
    check(
      'papa recontada: harina y aceite siguen Solicitada',
      (await estadoDe(ordenHarina1))?.Estado === 'Solicitada' && (await estadoDe(ordenAceite))?.Estado === 'Solicitada'
    )

    // orden de dos productos de la que el conteo nuevo cuenta uno: conserva el otro
    const cDos = await conteo([
      [harina, 5],
      [aceite, 5]
    ])
    const rDos = await g.generarSolicitudesDesdeConteo(cDos, AJ + 12)
    check('harina y aceite: reemplazadas 2, generadas 1', rDos.reemplazadas === 2 && rDos.generadas === 1, JSON.stringify(rDos))
    const ordenDos = rDos.ordenIds[0]
    const cUno = await conteo([[harina, 2]])
    const rUno = await g.generarSolicitudesDesdeConteo(cUno, AJ + 13)
    const dos = (await automaticas()).get(ordenDos)
    check(
      'cuenta uno de dos: la orden conserva el aceite, pierde la harina y sigue Solicitada',
      rUno.reemplazadas === 0 && dos?.size === 1 && dos.get(aceite) === 35 && (await estadoDe(ordenDos))?.Estado === 'Solicitada',
      JSON.stringify({ rUno, dos: dos ? Array.from(dos.entries()) : null })
    )
    const ordenHarina38 = rUno.ordenIds[0]
    check('cuenta uno de dos: harina 38 en una orden nueva', (await automaticas()).get(ordenHarina38)?.get(harina) === 38)

    // papa contada sobre el minimo: la sugerencia anterior desaparece y no hay orden nueva
    const cSobre = await conteo([[papa, 60]])
    const rSobre = await g.generarSolicitudesDesdeConteo(cSobre, AJ + 14)
    check('papa sobre el minimo: generadas 0, reemplazadas 1', rSobre.generadas === 0 && rSobre.reemplazadas === 1, JSON.stringify(rSobre))
    check('papa sobre el minimo: ninguna automatica con papa', (await ordenCon(papa)).length === 0)

    // una automatica ya Emitida no se toca
    await pool.request().input('id', sql.Int, ordenHarina38).query(`UPDATE OrdenesCompra SET Estado = 'Emitida' WHERE OrdenCompraID = @id`)
    const cEmit = await conteo([[harina, 1]])
    const rEmit = await g.generarSolicitudesDesdeConteo(cEmit, AJ + 15)
    const lEmitida = await lineasDe(ordenHarina38)
    check(
      'emitida: sigue Emitida con su linea de harina 38',
      (await estadoDe(ordenHarina38))?.Estado === 'Emitida' && lEmitida.length === 1 && lEmitida[0].CantidadSugerida === 38,
      JSON.stringify(lEmitida)
    )
    check('emitida: harina 39 en una orden nueva', rEmit.generadas === 1 && (await automaticas()).get(rEmit.ordenIds[0])?.get(harina) === 39)
    const ordenHarina39 = rEmit.ordenIds[0]

    // regla 2 con otro conteo: reemplaza por producto, no toca la manual
    const manual = (
      await pool
        .request()
        .input('alm', sql.Int, semilla.almacenId)
        .input('mesero', sql.Int, semilla.meseros.supervisor)
        .query(`
          INSERT INTO OrdenesCompra (Estado, AlmacenID, FechaSolicitud, SolicitadaPorID)
          OUTPUT INSERTED.OrdenCompraID VALUES ('Solicitada', @alm, GETDATE(), @mesero)
        `)
    ).recordset[0].OrdenCompraID as number
    await pool
      .request()
      .input('id', sql.Int, manual)
      .input('p', sql.Int, papa)
      .query('INSERT INTO DetallesOrdenCompra (OrdenCompraID, ProductoID, CantidadSolicitada) VALUES (@id, @p, 7)')
    await poner(2, 2)
    const c2 = await conteo(todos)
    const r2 = await g.generarSolicitudesDesdeConteo(c2, AJ + 2)
    check('regla 2: generadas 2, reemplazadas 1 (la de harina 39)', r2.reemplazadas === 1 && r2.generadas === 2, JSON.stringify(r2))
    const estado39 = await estadoDe(ordenHarina39)
    check(
      'regla 2: la automatica de harina queda Anulada con el motivo de reemplazo',
      estado39?.Estado === 'Anulada' && estado39.MotivoAnulacion === `Reemplazada por el conteo #${c2}`,
      JSON.stringify(estado39)
    )
    check('regla 2: la automatica de aceite (no contado) sigue Solicitada', (await automaticas()).get(ordenDos)?.get(aceite) === 35)
    const filaManual = await estadoDe(manual)
    const lineasManual = await lineasDe(manual)
    check(
      'regla 2: la solicitud manual sigue Solicitada con su papa',
      filaManual?.Estado === 'Solicitada' && lineasManual.length === 1 && lineasManual[0].ProductoID === papa,
      JSON.stringify({ filaManual, lineasManual })
    )
    const lineas2 = (await Promise.all((await ordenesDe(AJ + 2)).map((o) => lineasDe(o.OrdenCompraID)))).flat()
    check('regla 2: papa 10 (CA-18)', lineas2.find((l) => l.ProductoID === papa)?.CantidadSugerida === 10, JSON.stringify(lineas2))
    check('regla 2: harina 5', lineas2.find((l) => l.ProductoID === harina)?.CantidadSugerida === 5, JSON.stringify(lineas2))

    // dos llamadas simultaneas con el mismo ajusteId generan una sola vez
    const cConc = await conteo([[papa, 40]])
    const [ra, rb] = await Promise.all([
      g.generarSolicitudesDesdeConteo(cConc, AJ + 16),
      g.generarSolicitudesDesdeConteo(cConc, AJ + 16)
    ])
    check(
      'simultaneas: una sola generacion',
      ra.generadas + rb.generadas === 1 && (await ordenesDe(AJ + 16)).length === 1,
      JSON.stringify({ ra, rb })
    )

    // periodos: '1234' y '567' con pares propios para la papa
    await poner(2, 1)
    const periodo = async (nombre: string, orden: number, dias: string) =>
      (
        await pool
          .request()
          .input('nombre', sql.VarChar, nombre)
          .input('orden', sql.Int, orden)
          .input('dias', sql.VarChar, dias)
          .query('INSERT INTO PeriodosAbastecimiento (Nombre, Orden, Dias) OUTPUT INSERTED.PeriodoID VALUES (@nombre, @orden, @dias)')
      ).recordset[0].PeriodoID as number
    const p1 = await periodo('Periodo 1', 1, '1234')
    const p2 = await periodo('Periodo 2', 2, '567')
    for (const [pid, min, max] of [
      [p1, 100, 300],
      [p2, 150, 400]
    ]) {
      await pool
        .request()
        .input('p', sql.Int, papa)
        .input('per', sql.Int, pid)
        .input('min', sql.Float, min)
        .input('max', sql.Float, max)
        .query('INSERT INTO ProductosMinMaxPeriodo (ProductoID, PeriodoID, Minimo, Maximo) VALUES (@p, @per, @min, @max)')
    }
    const c3 = await conteo([
      [papa, 80],
      [harina, 5]
    ])
    await g.generarSolicitudesDesdeConteo(c3, AJ + 3, 7)
    const lineas3 = (await Promise.all((await ordenesDe(AJ + 3)).map((o) => lineasDe(o.OrdenCompraID)))).flat()
    const papa3 = lineas3.find((l) => l.ProductoID === papa)
    check(
      'periodos: domingo, contada 80, usa P1 y da 220 (CA-3)',
      papa3?.CantidadSugerida === 220 && papa3.Minimo === 100 && papa3.Maximo === 300,
      JSON.stringify(lineas3)
    )
    check(
      'periodos: sin par del periodo usa los de Productos',
      lineas3.find((l) => l.ProductoID === harina)?.CantidadSugerida === 35,
      JSON.stringify(lineas3)
    )
    const c4 = await conteo([[papa, 120]])
    await g.generarSolicitudesDesdeConteo(c4, AJ + 4, 3)
    const lineas4 = (await Promise.all((await ordenesDe(AJ + 4)).map((o) => lineasDe(o.OrdenCompraID)))).flat()
    check(
      'periodos: miercoles, contada 120, usa P2 y da 280 (CA-4)',
      lineas4.find((l) => l.ProductoID === papa)?.CantidadSugerida === 280,
      JSON.stringify(lineas4)
    )

    // modo 0
    await poner(0, 1)
    const antesModo0 = await contar()
    const c5 = await conteo(todos)
    const r5 = await g.generarSolicitudesDesdeConteo(c5, AJ + 5)
    check('modo 0: ceros', r5.generadas === 0 && r5.reemplazadas === 0 && r5.ordenIds.length === 0, JSON.stringify(r5))
    check('modo 0: no inserta ni anula', (await contar()) === antesModo0 && (await ordenesDe(AJ + 5)).length === 0)
    check('modo 0: las automaticas siguen Solicitada', (await ordenesDe(AJ + 4)).every((o) => o.Estado === 'Solicitada'))
  } finally {
    await poner(2, 1)
    await limpiarOrdenes(semilla.almacenId)
    await limpiarPeriodos()
    const ids = conteos.filter(Number.isInteger)
    if (ids.length > 0) {
      await pool.request().query(`
        DELETE FROM KDS_ConteoDetalles WHERE ConteoID IN (${ids.join(',')});
        DELETE FROM KDS_Conteos WHERE ConteoID IN (${ids.join(',')});
      `)
    }
  }
}

// ---------------------------------------------------------------- main

const main = async () => {
  // Import diferido: db.ts arma su config al importarse, necesita el .env cargado.
  const db = await import('../src/actions/db')
  sql = (await import('mssql')).default
  pool = await db.getPool()
  try {
    const nombre = await pool.request().query('SELECT DB_NAME() AS base')
    if (nombre.recordset[0].base !== baseDescarte) {
      console.error(`La conexion no quedo en ${baseDescarte}. No se corre nada.`)
      process.exitCode = 1
      return
    }
    await seccionConfig()
    await seccionSolicitudes()
    await seccionRecepcion()
    await seccionGeneracion()
  } finally {
    await pool.close()
  }

  if (fallas > 0) {
    console.error(`${fallas} fallas`)
    process.exit(1)
  }
  console.log('e2e ordenes OK')
}

main().catch((e) => {
  console.error('FATAL', (e as Error).message)
  process.exit(1)
})
