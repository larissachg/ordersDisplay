# Órdenes de compra en el KDS: solicitud, pedidos por llegar y recepción. Plan de implementación

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** que la sucursal cargue o reciba generada su solicitud de pedido, vea las órdenes que compras le emitió y registre lo que realmente llegó, todo dentro de `/inventario`.

**Architecture:** tres pantallas nuevas dentro de `InventarioApp`, detrás de pestañas que solo aparecen cuando `Configuraciones.ModoOrdenesCompra` es 1 (un solo local) o 2 (sucursal). Las tablas `OrdenesCompra` y compañía las crea la migración de Restotech; el KDS solo las usa y, si no existen, se comporta como hoy. La solicitud automática se engancha después de aplicar un conteo, fuera de su transacción.

**Tech Stack:** Next.js 15 App Router, React 18, `mssql`, Tailwind, `sonner`, `moment-timezone`. Sin dependencias nuevas.

**Spec:** `docs/superpowers/specs/2026-11-27-ordenes-compra-design.md` (leerla entera antes de cualquier tarea). Plan hermano del lado escritorio: `Restotech\docs\superpowers\plans\2026-11-27-ordenes-compra-restotech.md`.

## Global Constraints

- Trabajar en `master`, sin ramas ni worktrees. **Los subagentes no hacen commit ni `git add`**; la sesión principal hace un solo commit al final.
- UI y mensajes en español con voseo, como el resto del módulo ("Ingresá", "Revisá"). Comentarios de código en español sin acentos.
- La carpeta de constantes es `src/contants/` (mal escrita a propósito, no corregir).
- SQL siempre parametrizado con `.input()`. Lo único interpolado son enteros validados con `Number.isInteger` (`Stock<N>`).
- Fechas de escritura: `moment().tz('America/La_Paz').format('YYYY-MM-DD HH:mm:ss')`, pasadas como `sql.VarChar`.
- El PIN no se escribe en `console.*`, logs ni `localStorage`. GET lo manda en el header `x-kds-pin`; las mutaciones en el campo `pin` del body.
- Cambio aditivo: con el módulo apagado (modo 0 o 3, tabla `OrdenesCompra` ausente o columna `ModoOrdenesCompra` ausente) el inventario se comporta exactamente como hoy. No se tocan `aplicarConteo.ts`, `conteos.ts`, `transiciones.ts` ni `CapturaConteo.tsx`.
- Ningún payload de las pantallas nuevas lleva costos. Quien no supervisa (tipos distintos de 1 y 7) tampoco recibe stock, mínimo, máximo ni sugerido: viajan en `null`.
- Toda transición de estado es `UPDATE ... WHERE OrdenCompraID = @id AND Estado = '<origen>'`; `rowsAffected[0] === 0` significa que otro ganó y se responde 409.
- El KDS no crea ni altera `OrdenesCompra`, `DetallesOrdenCompra`, `ProductosProveedores`, `PeriodosAbastecimiento`, `ProductosMinMaxPeriodo` ni las columnas nuevas de `Productos` y `Configuraciones`. Solo el script de prueba las crea, y solo en la base de descarte.
- Nunca `npm run build` con `next dev` activo. Verificación por tarea: `npx tsc --noEmit` y `npm run lint`. Build completo una sola vez, en la Tarea 8, y solo si nada escucha en el puerto 3000.
- Sin framework de tests: lógica pura con `npx -y tsx scripts/test-ordenesCompra.ts`; acceso a datos con `scripts/test-ordenesE2E.ts`. Los archivos de `src/utils` que usa un script importan con rutas relativas (tsx no resuelve `@/`).
- Las bases `ControlConsumo*` de `.\SQLSERVER2025` son copias de clientes: solo lectura. La prueba de datos corre en una base de descarte cuyo nombre empieza con `ControlConsumoPrueba`; el script se niega a correr contra cualquier otra.

**Valores del contrato con Restotech** (los dos repos escriben las mismas tablas):

- Estados, texto exacto: `Solicitada`, `Atendida`, `Emitida`, `Recibida`, `Ingresada`, `Anulada`.
- `Configuraciones` tiene una sola fila. `ModoOrdenesCompra`: 0 apagado, 1 un solo local, 2 sucursal, 3 CP. `ReposicionOrdenesCompra`: 1 hasta el máximo, 2 hasta el mínimo; `NULL` o 0 se leen como 1.
- `Productos.TipoAbastecimiento`: 0 sin definir, 1 lo despacha el CP, 2 proveedor directo, 3 gestión diaria.
- `OrdenesCompra.ProveedorID NULL` significa sin proveedor directo (lo despacha el CP o no está definido).
- El KDS escribe: alta de solicitudes (`Solicitada`), edición y anulación de una solicitud mientras sigue `Solicitada`, líneas de recepción y el paso `Emitida` a `Recibida`. Todo lo demás lo escribe Restotech.
- `flagSync` no se escribe (queda `NULL`), igual que hoy con `Ajustes`.
- Invariante: una orden tiene una sola línea por producto. El KDS lo supone en la edición, la recepción y el reemplazo; Restotech lo mantiene al mover una línea de proveedor (fusiona con la que ya exista).

**Cambios decididos durante la ejecución (mandan sobre el texto de las tareas):**

- La guarda de doble envío compara contra cada envío anterior (órdenes con la misma `FechaSolicitud`), no contra la unión, dentro de la transacción y detrás de `sp_getapplock`. Ventana: 60 minutos.
- `editarSolicitud` rechaza agregar un insumo de otro origen de entrega.
- Ruta nueva `GET /api/inventario/ordenes/almacenes` (permiso `solicitar`): la ruta vieja de almacenes exige rol de conteo y en modo 1 cualquier usuario solicita.
- La solicitud automática reemplaza por producto: borra de las automáticas `Solicitada` del almacén las líneas de los productos que contó el conteo nuevo y anula las órdenes que quedan vacías. Corre aunque el conteo no genere nada.
- La cola de reintento vive en `src/hooks/colaReintento.ts` (clase con su sanidad `scripts/test-colaReintento.ts`); `useColaReintento` la envuelve. Envíos en fila, reagenda hasta vaciar, se detiene al desmontar.
- Recepción: 409 solo si la orden ya no está pendiente; 400 para datos inválidos u observación faltante.
- Nombre del proveedor: `Proveedores.NombreEmpresa`. Nombre del almacén: `Almacenes.nombre`.

## Review Focus

1. Base sin migrar o módulo apagado: un cajero sigue recibiendo 403 al entrar a inventario, no aparecen pestañas y ninguna consulta nueva puede romper la lista de conteos. Prueba en Tarea 2.
2. Doble envío de una solicitud por red inestable (el POST llegó, la respuesta no): reenviar no duplica la solicitud. Prueba en Tarea 3.
3. Dos personas sobre la misma orden, o compras la anula mientras se recibe: gana uno, el otro ve "la orden ya no está pendiente"; una línea que llega después del cierre se rechaza con 409 y la cola no la reintenta. Prueba en Tarea 4.
4. La solicitud automática falla después de aplicar el conteo, o el conteo se repite con una solicitud automática anterior sin emitir: el ajuste queda aplicado y se avisa; la solicitud vieja se reemplaza, no se suma. Prueba en Tarea 7.
5. Cantidades fuera de lo normal en la recepción: no llegó nada (todo en 0), llegó más de lo pedido, decimales con coma, negativos. Las tres primeras se aceptan como diferencia con observación; el negativo se rechaza. Prueba en Tareas 1 y 4.

## Estructura de archivos

```
src/interfaces/OrdenesCompra.ts                       tipos del módulo
src/contants/ordenesCompra.ts                         estados, modos, roles
src/utils/ordenesCompra.ts                            lógica pura
scripts/test-ordenesCompra.ts                         sanidad de la lógica pura
scripts/test-ordenesE2E.ts                            datos contra la base de descarte
scripts/test-colaReintento.ts                         sanidad de la cola de reintento
src/actions/inventario/ordenes/config.ts              modo, regla, módulo activo
src/actions/inventario/ordenes/authOrdenes.ts         auth de las rutas nuevas
src/actions/inventario/ordenes/solicitudes.ts         catálogo, alta, lista, detalle, edición, anulación
src/actions/inventario/ordenes/recepcion.ts           por llegar, detalle, línea, cierre
src/actions/inventario/ordenes/generarSolicitudes.ts  solicitud automática desde un conteo
src/app/api/inventario/ordenes/resumen/route.ts                  GET
src/app/api/inventario/ordenes/catalogo/route.ts                 GET ?almacenId=
src/app/api/inventario/ordenes/solicitudes/route.ts              GET, POST
src/app/api/inventario/ordenes/solicitudes/[id]/route.ts         GET, PUT
src/app/api/inventario/ordenes/solicitudes/[id]/anular/route.ts  POST
src/app/api/inventario/ordenes/por-llegar/route.ts               GET
src/app/api/inventario/ordenes/almacenes/route.ts                GET
src/app/api/inventario/ordenes/[id]/route.ts                     GET
src/app/api/inventario/ordenes/[id]/lineas/route.ts              PUT
src/app/api/inventario/ordenes/[id]/recibir/route.ts             POST
src/hooks/colaReintento.ts                            lógica de la cola de reintento
src/hooks/useColaReintento.ts                         hook que la envuelve
src/app/(pages)/inventario/(components)/PestanasInventario.tsx
src/app/(pages)/inventario/(components)/ListaSolicitudes.tsx
src/app/(pages)/inventario/(components)/SolicitudPedido.tsx
src/app/(pages)/inventario/(components)/PedidosPorLlegar.tsx
src/app/(pages)/inventario/(components)/RecepcionOrden.tsx
Modificar: InventarioApp.tsx, RevisionConteo.tsx, api/inventario/sesion/route.ts,
           api/inventario/conteos/[id]/aplicar/route.ts, CLAUDE.md
```

Moldes a seguir: ruta mínima `src/app/api/inventario/conteos/[id]/reabrir/route.ts`; degradación 208 `src/actions/inventario/getAlmacenes.ts:24-30`; guarda `COL_LENGTH` `src/actions/inventario/getProductosContables.ts:9-14`; transacción `src/actions/inventario/aplicarConteo.ts`; hoja inferior y banner de pendientes `CapturaConteo.tsx:441-456, 612-672`; paleta del módulo (`#eef0f1`, `#626e78`, `#2c3236`, `#8b949b`, `#80a76e`, `#eac568`, `#b85c5c`).

---

### Task 1: Tipos, constantes y lógica pura

**Files:**
- Create: `src/interfaces/OrdenesCompra.ts`, `src/contants/ordenesCompra.ts`, `src/utils/ordenesCompra.ts`
- Test: `scripts/test-ordenesCompra.ts`

**Interfaces (Produces):**

```ts
// src/interfaces/OrdenesCompra.ts
export type ModoOrdenes = 0 | 1 | 2 | 3
export type EstadoOrden = 'Solicitada' | 'Atendida' | 'Emitida' | 'Recibida' | 'Ingresada' | 'Anulada'
export interface ConfigOrdenes { modo: ModoOrdenes; regla: 1 | 2 }
export interface LineaSolicitud { productoId: number; cantidad: number }
export interface AbastecimientoProducto { tipoAbastecimiento: number; proveedorPrincipalId: number | null }
export interface GrupoOrigen { proveedorId: number | null; lineas: LineaSolicitud[] }
export interface PeriodoAbastecimiento { periodoId: number; nombre: string; dias: string }   // dias: '1234', lunes = 1
export interface ProductoSolicitable { productoId: number; nombre: string; codigo: string; presentacion: string; stock: number | null }
export interface OrdenResumen {
  ordenId: number; nro: number | null; estado: EstadoOrden
  proveedorId: number | null; proveedor: string        // '' cuando no hay proveedor directo
  almacenId: number; almacen: string
  fechaSolicitud: string; fechaEntregaEstimada: string | null
  solicitadaPor: string                                // 'Conteo' cuando la genero un conteo
  cantidadLineas: number; comentarios: string
}
export interface LineaOrden {
  detalleId: number; productoId: number; nombre: string; presentacion: string
  stockContado: number | null; minimo: number | null; maximo: number | null; sugerida: number | null
  solicitada: number; pedida: number | null
  notaProveedor: number | null; recibida: number | null; observacion: string
}
export interface OrdenCompleta { orden: OrdenResumen; observacionRecepcion: string; lineas: LineaOrden[] }
export interface ResultadoOrden { ok: boolean; mensaje: string; ordenIds?: number[]; duplicada?: boolean }
export interface LineaRecepcion { productoId: number; pedida: number; recibida: number | null; observacion: string }
export interface EvaluacionRecepcion {
  ok: boolean; conDiferencias: boolean
  sinObservacion: number[]                             // productoId de lineas con diferencia y sin observacion
  finales: { productoId: number; recibida: number }[]  // recibida null se completa con pedida
}

// src/contants/ordenesCompra.ts
export const ESTADOS_ORDEN: readonly EstadoOrden[]
export const moduloOrdenesActivo: (modo: number) => boolean          // true solo para 1 y 2
export const puedeSolicitar: (tipo: number, modo: number) => boolean // modo 1: cualquier tipo; modo 2: tipos 1 y 7
export const puedeRecibir: (tipo: number) => boolean                 // tipos 1, 7 y 8
export const veValoresDeStock: (tipo: number) => boolean             // tipos 1 y 7

// src/utils/ordenesCompra.ts (imports relativos)
export const redondear3: (n: number) => number
export function separarPorOrigen(lineas: LineaSolicitud[], abastecimiento: Map<number, AbastecimientoProducto>): GrupoOrigen[]
export function mismasLineas(a: LineaSolicitud[], b: LineaSolicitud[]): boolean
export function validarLineasSolicitud(lineas: unknown): { ok: true; lineas: LineaSolicitud[] } | { ok: false; mensaje: string }
export function evaluarRecepcion(lineas: LineaRecepcion[], observacionGeneral: string): EvaluacionRecepcion
export function periodoQueSigue(periodos: PeriodoAbastecimiento[], diaIso: number): PeriodoAbastecimiento | null
export function calcularSugerido(stock: number, minimo: number | null, maximo: number | null, regla: 1 | 2): number | null
```

Reglas que la firma no determina:

- `separarPorOrigen`: una línea va al grupo de `proveedorPrincipalId` solo si `tipoAbastecimiento === 2` y hay proveedor principal; en cualquier otro caso (tipos 0, 1, 3, producto sin entrada en el mapa, tipo 2 sin proveedor) va al grupo `null`. Orden de grupos: `null` primero, luego por `proveedorId` ascendente. Un grupo sin líneas no se devuelve.
- `validarLineasSolicitud`: arreglo no vacío, `productoId` entero positivo sin repetir, `cantidad` número finito mayor que 0; las cantidades se pasan por `redondear3`.
- `evaluarRecepcion`: tolerancia de diferencia 0.0005. Una línea difiere si `|recibida - pedida| > 0.0005` después de completar `null` con `pedida`. `ok` es falso si alguna `recibida` es negativa o no finita, o si hay líneas con diferencia sin observación propia y la observación general está vacía. Con observación general no vacía, `sinObservacion` va vacío.
- `periodoQueSigue`: `actual` es el periodo cuyo `dias` contiene `diaIso` (puede no haber). Se recorren los siete días siguientes, empezando por el de mañana y dando la vuelta de 7 a 1; se devuelve el primer periodo distinto de `actual` que contenga ese día. Si no aparece ninguno, se devuelve `actual`. Lista vacía devuelve `null`.
- `calcularSugerido`: devuelve `null` (el insumo no entra) si `minimo` es `null` o menor o igual a 0, o si `stock > minimo`. Objetivo: con regla 2 es `minimo`; con regla 1 es `maximo`, salvo que `maximo` sea `null` o menor que `minimo`, y entonces es `minimo`. Resultado `redondear3(objetivo - stock)`; si queda en 0 o menos, `null`.

- [ ] **Step 1: escribir `scripts/test-ordenesCompra.ts`** con el estilo de `scripts/test-conteoInventario.ts` (función `check`, `process.exit(1)` si hay fallas) y estas aserciones:
  - `calcularSugerido`: `(101,100,300,1)` es `null` (CA-1); `(100,100,300,1)` es 200 (CA-2); `(80,100,300,1)` es 220 (CA-3); `(120,150,400,1)` es 280 (CA-4); `(40,50,120,1)` es 80 (CA-17); `(40,50,120,2)` es 10 (CA-18); `(-5,100,300,1)` es 305; `(0,0,300,1)`, `(0,null,300,1)` y `(100,100,300,2)` son `null`; `(40,50,null,1)` y `(40,50,30,1)` son 10; `(0.1,0.3,0.6,1)` es 0.5 exacto.
  - `periodoQueSigue` con P1 `'1234'` y P2 `'567'`: día 7 da P1, día 3 da P2 (CA-4), día 4 da P2. Con `'12'`, `'34'`, `'567'`: día 6 da el de `'12'` (CA-19). Con un solo periodo `'1234567'`: lo devuelve. Con `'123'` y `'56'`: día 4 da el de `'56'`, día 7 da el de `'123'`. Lista vacía da `null`.
  - `separarPorOrigen`: cinco líneas con tipos 0, 1, 3, 2 con proveedor 9 y 2 sin proveedor dan dos grupos, `null` con cuatro líneas y 9 con una; dos insumos tipo 2 de proveedores 9 y 4 salen en orden 4, 9; lista vacía da `[]`.
  - `mismasLineas`: mismo contenido en otro orden es `true`; cantidad distinta o producto distinto es `false`.
  - `validarLineasSolicitud`: rechaza `[]`, cantidad 0, cantidad negativa, `productoId` repetido, cantidad `NaN`, y algo que no es arreglo; acepta `[{productoId: 3, cantidad: 1.23456}]` y devuelve 1.235.
  - `evaluarRecepcion`: todo igual a lo pedido da `ok`, sin diferencias; nota 200, recibido 180 sin observaciones da `ok` falso y `sinObservacion` con ese producto (CA-9); lo mismo con observación en la línea da `ok` y `conDiferencias`; lo mismo con observación general da `ok`; `recibida: null` se completa con `pedida`; todo en 0 con observación general da `ok` y `conDiferencias`; recibido 210 de 200 con observación da `ok`; recibido -1 da `ok` falso; 199.9997 contra 200 no es diferencia.
  - Roles: `puedeSolicitar(3, 1)` verdadero, `puedeSolicitar(3, 2)` falso, `puedeSolicitar(7, 2)` verdadero, `puedeSolicitar(1, 0)` falso; `puedeRecibir(8)` verdadero, `puedeRecibir(3)` falso (CA-13); `moduloOrdenesActivo` verdadero solo para 1 y 2.
- [ ] **Step 2:** correr `npx -y tsx scripts/test-ordenesCompra.ts`. Esperado: falla al importar (módulos inexistentes).
- [ ] **Step 3:** crear los tres archivos con las firmas y reglas de arriba.
- [ ] **Step 4:** correr el script. Esperado: `sanidad OK`, código de salida 0. Luego `npx tsc --noEmit` sin errores.

---

### Task 2: Modo del módulo, auth de las rutas nuevas y base de descarte

**Files:**
- Create: `src/actions/inventario/ordenes/config.ts`, `src/actions/inventario/ordenes/authOrdenes.ts`, `src/app/api/inventario/ordenes/resumen/route.ts`, `scripts/test-ordenesE2E.ts`
- Modify: `src/app/api/inventario/sesion/route.ts:15-17`

**Interfaces:**
- Consumes: Task 1 (`ConfigOrdenes`, `moduloOrdenesActivo`, `puedeSolicitar`, `puedeRecibir`).
- Produces:

```ts
// config.ts
export async function getConfigOrdenes(): Promise<ConfigOrdenes>
// authOrdenes.ts
export type PermisoOrdenes = 'ver' | 'solicitar' | 'recibir'
export async function autenticarOrdenes(pin: string | null | undefined, permiso: PermisoOrdenes):
  Promise<{ sesion: SesionInventario; config: ConfigOrdenes } | { error: NextResponse }>
```

`getConfigOrdenes`: una consulta que devuelve `OBJECT_ID('OrdenesCompra','U')`, `COL_LENGTH('Configuraciones','ModoOrdenesCompra')` y `COL_LENGTH('Configuraciones','ReposicionOrdenesCompra')`; si la tabla o la columna de modo faltan devuelve `{ modo: 0, regla: 1 }` sin leer `Configuraciones`. Si existen, `SELECT TOP 1` de las columnas presentes; valores fuera de 0 a 3 se leen como 0, regla distinta de 2 se lee como 1. Cualquier error SQL 208 devuelve `{ modo: 0, regla: 1 }`; otros errores se propagan. Sin caché entre requests.

`autenticarOrdenes`: 400 sin PIN, 401 si `validarPin` devuelve `null`, 403 `'Módulo de pedidos apagado'` si el modo no es 1 ni 2, 403 `'Sin permiso'` si pide `solicitar` y `puedeSolicitar` es falso o pide `recibir` y `puedeRecibir` es falso. `ver` alcanza con usuario activo y módulo activo.

`GET /api/inventario/ordenes/resumen` (header `x-kds-pin`): valida el PIN con `validarPin` (401 si falla) y responde `{ modo, porLlegar }`, donde `porLlegar` es la cantidad de órdenes en `Emitida`, o 0 si el módulo no está activo. No usa `autenticarOrdenes`, porque con el módulo apagado tiene que contestar 200 con `modo: 0`.

Cambio en `sesion/route.ts`: el 403 actual solo se devuelve si, además de no poder contar ni supervisar, `moduloOrdenesActivo((await getConfigOrdenes()).modo)` es falso. Con el módulo activo cualquier usuario activo obtiene sesión (CA-13: el cajero entra y ve Pedidos por llegar).

**Base de descarte.** `scripts/test-ordenesE2E.ts` sigue el molde de `scripts/test-inventarioE2E.ts` (lee `.env` a mano, import dinámico de `../src/actions/db`, sesión armada a mano, `pool.close()` en `finally`) con estas diferencias:

- Exige la variable `KDS_E2E_DB`; si falta o no empieza con `ControlConsumoPrueba`, termina con código 1 sin conectar. Antes del import dinámico asigna `process.env.DB_DATABASE = process.env.KDS_E2E_DB`.
- Primera consulta: `SELECT DB_NAME()`; si no coincide con `KDS_E2E_DB`, termina.
- `prepararEsquema()`: crea, si faltan, las cinco tablas que usa el KDS (`OrdenesCompra`, `DetallesOrdenCompra`, `ProductosProveedores`, `PeriodosAbastecimiento`, `ProductosMinMaxPeriodo`) con el DDL de la sección "Modelo de datos" de la spec, y agrega con `COL_LENGTH` las columnas `Productos.TipoAbastecimiento`, `Configuraciones.ModoOrdenesCompra` y `Configuraciones.ReposicionOrdenesCompra`.
- `sembrar()`: deja una fila en `Configuraciones`, un almacén interno, dos proveedores, cuatro productos (tipo 2 con proveedor principal, tipo 2 sin proveedor, tipo 1, tipo 3) y un mesero de cada tipo 1, 3 y 8. Devuelve los ids.
- Funciones `poner(modo, regla)` y `check(nombre, cond)`; cada tarea agrega su sección.

- [ ] **Step 1: crear la base de descarte.** Leer `DB_SERVER` de `.env` (solo ese nombre, sin imprimir usuario ni clave). Si no es la instancia local `SQLSERVER2025`, detenerse y reportar. Si lo es:

```
sqlcmd -S ".\SQLSERVER2025" -E -C -Q "DBCC CLONEDATABASE ([ControlConsumoUgosPizza], [ControlConsumoPruebaOrdenesKDS]) WITH NO_STATISTICS, NO_QUERYSTORE; ALTER DATABASE [ControlConsumoPruebaOrdenesKDS] SET READ_WRITE;"
```

- [ ] **Step 2: escribir el script** con `prepararEsquema`, `sembrar` y la sección de esta tarea:
  - Con la tabla `OrdenesCompra` todavía sin crear: `getConfigOrdenes()` da `{ modo: 0, regla: 1 }`.
  - Después de `prepararEsquema` y `poner(0, 1)`: modo 0. `poner(2, 2)`: `{ modo: 2, regla: 2 }`. Modo 7 en la base se lee como 0. Regla `NULL` se lee como 1.
  - `autenticarOrdenes` no se prueba acá (necesita PIN real); sus reglas quedan cubiertas por las de rol de la Tarea 1.
- [ ] **Step 3:** correr `KDS_E2E_DB=ControlConsumoPruebaOrdenesKDS npx -y tsx scripts/test-ordenesE2E.ts`. Esperado: falla al importar `config`.
- [ ] **Step 4:** crear `config.ts`, `authOrdenes.ts`, la ruta `resumen` y el cambio de `sesion/route.ts`.
- [ ] **Step 5:** correr el script (todo `ok`) y además sin la variable: tiene que negarse con código 1. `npx tsc --noEmit` y `npm run lint` sin errores.

---

### Task 3: Solicitudes: datos y rutas

**Files:**
- Create: `src/actions/inventario/ordenes/solicitudes.ts` y las rutas `catalogo`, `solicitudes`, `solicitudes/[id]`, `solicitudes/[id]/anular`
- Test: `scripts/test-ordenesE2E.ts` (sección nueva)

**Interfaces:**
- Consumes: Tasks 1 y 2.
- Produces:

```ts
export async function getCatalogoSolicitud(almacenId: number, conStock: boolean): Promise<ProductoSolicitable[]>
export async function crearSolicitud(sesion: SesionInventario, almacenId: number, lineas: LineaSolicitud[]): Promise<ResultadoOrden>
export async function listarSolicitudes(sesion: SesionInventario): Promise<OrdenResumen[]>
export async function getOrden(ordenId: number, conValores: boolean): Promise<OrdenCompleta | null>
export async function editarSolicitud(ordenId: number, sesion: SesionInventario, lineas: LineaSolicitud[]): Promise<ResultadoOrden>
export async function anularSolicitud(ordenId: number, sesion: SesionInventario, motivo: string): Promise<ResultadoOrden>
```

Comportamiento:

- `getCatalogoSolicitud`: une vendibles y no vendibles reutilizando `getProductosContables(false, ...)` y `getProductosContables(true, ...)`, sin duplicar por `productoId`; `conStock` falso pasa `null` como almacén (stock en `null`).
- `crearSolicitud`: valida que el almacén esté entre los de `getAlmacenes(sesion.meseroId)`. Lee de una vez `TipoAbastecimiento` y el proveedor principal (`ProductosProveedores.Principal = 1`) de los productos pedidos y arma los grupos con `separarPorOrigen`. **Guarda contra el doble envío:** antes de insertar busca órdenes `Solicitada` del mismo `SolicitadaPorID` y `AlmacenID` con `FechaSolicitud` de los últimos 60 minutos; si la unión de sus líneas es `mismasLineas` con el pedido, devuelve `{ ok: true, duplicada: true, ordenIds }` sin insertar. Si no, en una transacción inserta una `OrdenesCompra` por grupo (`Estado = 'Solicitada'`, `ProveedorID` del grupo, `AlmacenID`, `FechaSolicitud`, `SolicitadaPorID`) con `OUTPUT INSERTED.OrdenCompraID` y sus `DetallesOrdenCompra` (`CantidadSolicitada`; snapshot y sugerida en `NULL`).
- `listarSolicitudes`: órdenes en `Solicitada`, más nuevas primero. Tipos 1 y 7 ven todas; el resto solo las suyas (`SolicitadaPorID = meseroId`).
- `getOrden`: cabecera y líneas con nombre y presentación del producto. Con `conValores` falso, `stockContado`, `minimo`, `maximo` y `sugerida` van en `null`.
- `editarSolicitud`: permitido al dueño de la solicitud y a los tipos 1 y 7. En una transacción: primero `UPDATE OrdenesCompra SET FechaSolicitud = FechaSolicitud WHERE OrdenCompraID = @id AND Estado = 'Solicitada'` como compuerta (0 filas: `rollback` y `'La solicitud ya no se puede editar'`); luego actualiza `CantidadSolicitada` de las líneas que siguen, borra las que ya no vienen e inserta las nuevas con snapshot `NULL`. Las líneas existentes conservan su snapshot. Lista vacía se rechaza con `'Dejá al menos un insumo o anulá la solicitud'`.
- `anularSolicitud`: mismo permiso; motivo obligatorio (hasta 500 caracteres); `UPDATE ... SET Estado = 'Anulada', MotivoAnulacion = @motivo WHERE ... AND Estado = 'Solicitada'`.

Rutas (todas con el molde de `reabrir/route.ts`; `ok: false` responde 409):

| Ruta | Permiso | Entrada | Respuesta |
| --- | --- | --- | --- |
| `GET catalogo?almacenId=` | `solicitar` | header PIN | `ProductoSolicitable[]`, con stock solo si `veValoresDeStock` |
| `GET solicitudes` | `solicitar` | header PIN | `OrdenResumen[]` |
| `POST solicitudes` | `solicitar` | `{ pin, almacenId, lineas }` | 201 `{ ordenIds, duplicada }`; líneas inválidas 400 |
| `GET solicitudes/[id]` | `solicitar` | header PIN | `OrdenCompleta`; 404 si no existe; 403 si no es suya ni supervisa |
| `PUT solicitudes/[id]` | `solicitar` | `{ pin, lineas }` | `{ message }` |
| `POST solicitudes/[id]/anular` | `solicitar` | `{ pin, motivo }` | `{ message }` |

- [ ] **Step 1: agregar la sección al script E2E** (modo 2, sesión armada del mesero tipo 1):
  - `crearSolicitud` con los cuatro productos crea dos órdenes: una con `ProveedorID` del proveedor principal y una línea, otra con `ProveedorID NULL` y tres líneas; las dos en `Solicitada`, con `SolicitadaPorID` y `AlmacenID` correctos y `Nro NULL`.
  - Repetir la misma llamada enseguida devuelve `duplicada: true` con los mismos ids y la cantidad de filas de `OrdenesCompra` no cambia.
  - Almacén inexistente: `ok` falso y cero filas nuevas.
  - `listarSolicitudes` con el mesero tipo 3 (modo 1) no trae las del tipo 1; con el tipo 1 trae todas.
  - `getOrden(id, false)` trae `stockContado`, `minimo`, `maximo` y `sugerida` en `null`.
  - `editarSolicitud` cambia una cantidad, quita una línea y agrega otra: quedan exactamente las líneas pedidas. Con la orden puesta en `Emitida` por SQL directo: `ok` falso y las líneas no cambian.
  - `anularSolicitud` sin motivo: `ok` falso. Con motivo: `Anulada` y `MotivoAnulacion` guardado. Segunda anulación: `ok` falso.
- [ ] **Step 2:** correr el script. Esperado: falla al importar `solicitudes`.
- [ ] **Step 3:** crear `solicitudes.ts` y las cuatro rutas.
- [ ] **Step 4:** correr el script (todo `ok`), `npx tsc --noEmit` y `npm run lint`.

---

### Task 4: Pedidos por llegar y recepción: datos y rutas

**Files:**
- Create: `src/actions/inventario/ordenes/recepcion.ts` y las rutas `por-llegar`, `[id]`, `[id]/lineas`, `[id]/recibir`
- Test: `scripts/test-ordenesE2E.ts` (sección nueva)

**Interfaces:**
- Consumes: Tasks 1 y 2; `getOrden` de la Task 3.
- Produces:

```ts
export async function listarPorLlegar(): Promise<OrdenResumen[]>
export async function guardarLineaRecepcion(ordenId: number,
  linea: { productoId: number; recibida: number; notaProveedor: number | null; observacion: string }): Promise<ResultadoOrden>
export async function cerrarRecepcion(ordenId: number, sesion: SesionInventario, observacionGeneral: string): Promise<ResultadoOrden>
```

Comportamiento:

- `listarPorLlegar`: órdenes en `Emitida` de la base, ordenadas por `FechaEntregaEstimada` ascendente con las que no tienen fecha al final, y después por `Nro`. Sin filtro por almacén: cada KDS apunta a la base de su sucursal.
- Detalle para recibir: `getOrden(ordenId, false)`. La pantalla usa solo las líneas con `pedida > 0`.
- `guardarLineaRecepcion`: `recibida` finita y mayor o igual a 0, `notaProveedor` `null` o mayor o igual a 0, observación hasta 500 caracteres. Un solo `UPDATE d SET CantidadRecibida, CantidadNotaProveedor, ObservacionRecepcion FROM DetallesOrdenCompra d JOIN OrdenesCompra o ... WHERE o.OrdenCompraID = @id AND o.Estado = 'Emitida' AND d.ProductoID = @productoId`. Cero filas: `'La orden ya no está pendiente de recepción'`. Repetir el mismo guardado deja el mismo resultado (seguro para reintentos).
- `cerrarRecepcion`: en una transacción lee las líneas con `pedida > 0`, llama a `evaluarRecepcion`; si `ok` es falso hace `rollback` y devuelve `'Falta la observación en N insumos con diferencia'` o `'Hay cantidades inválidas'`. Si pasa: completa `CantidadRecibida` con `CantidadPedida` donde esté `NULL`, y cierra con `UPDATE OrdenesCompra SET Estado = 'Recibida', FechaRecepcion, RecibidaPorID, ConDiferencias, ObservacionRecepcion WHERE OrdenCompraID = @id AND Estado = 'Emitida'` (0 filas: `rollback` y `'La orden ya no está pendiente de recepción'`). No toca `Productos.Stock<N>`.

Rutas:

| Ruta | Permiso | Entrada | Respuesta |
| --- | --- | --- | --- |
| `GET por-llegar` | `ver` | header PIN | `OrdenResumen[]` |
| `GET [id]` | `ver` | header PIN | `OrdenCompleta` sin valores de stock; 404 si no existe |
| `PUT [id]/lineas` | `recibir` | `{ pin, productoId, recibida, notaProveedor, observacion }` | `{ message }` |
| `POST [id]/recibir` | `recibir` | `{ pin, observacion }` | `{ message, conDiferencias }` |

- [ ] **Step 1: agregar la sección al script E2E.** Preparación por SQL directo: una orden `Emitida` con `Nro 1`, dos líneas con `CantidadPedida` 200 y 50 y una con `CantidadPedida` 0; guardar el valor de `Stock<almacén>` de los productos.
  - `listarPorLlegar` la trae; otra orden `Emitida` con fecha estimada anterior sale primero; una `Solicitada` no aparece.
  - `guardarLineaRecepcion` con recibida 180 y nota 200: quedan guardados. Recibida -1: `ok` falso.
  - `cerrarRecepcion` sin observaciones: `ok` falso y la orden sigue `Emitida` (CA-9).
  - Con observación en la línea que difiere: `ok`, estado `Recibida`, `ConDiferencias = 1`, `RecibidaPorID` y `FechaRecepcion` cargados, la línea no tocada queda con `CantidadRecibida = 50`, la de pedido 0 queda `NULL`, y `Stock<almacén>` de los productos no cambió.
  - Después del cierre: `guardarLineaRecepcion` da `ok` falso y no cambia la línea; un segundo `cerrarRecepcion` da `ok` falso.
  - Orden `Emitida` anulada por SQL directo antes de cerrar: `cerrarRecepcion` da `ok` falso y sigue `Anulada`.
  - Orden nueva con todo en 0 y observación general: cierra con `ConDiferencias = 1`. Otra con recibido 210 de 200 y observación: cierra. Otra sin tocar nada: cierra con `ConDiferencias = 0`.
- [ ] **Step 2:** correr el script. Esperado: falla al importar `recepcion`.
- [ ] **Step 3:** crear `recepcion.ts` y las cuatro rutas.
- [ ] **Step 4:** correr el script (todo `ok`), `npx tsc --noEmit` y `npm run lint`.

---

### Task 5: Navegación y pantalla de solicitud

**Files:**
- Create: `PestanasInventario.tsx`, `ListaSolicitudes.tsx`, `SolicitudPedido.tsx` en `src/app/(pages)/inventario/(components)/`
- Modify: `src/app/(pages)/inventario/(components)/InventarioApp.tsx`

**Interfaces:**
- Consumes: rutas de las Tasks 2 y 3.
- Produces: `Vista` ampliada, que usa la Task 6:

```ts
type Vista =
  | { tipo: 'lista' } | { tipo: 'captura'; conteoId: number } | { tipo: 'revision'; conteoId: number }
  | { tipo: 'solicitudes' } | { tipo: 'solicitud'; ordenId: number | null; almacenId: number }
  | { tipo: 'porLlegar' } | { tipo: 'recepcion'; ordenId: number }
```

Comportamiento:

- `InventarioApp`: al obtener sesión pide `GET /api/inventario/ordenes/resumen` y guarda `{ modo, porLlegar }` en estado; si falla, `modo` 0. Con `moduloOrdenesActivo(modo)` falso no se dibuja nada nuevo.
- `PestanasInventario({ activa, mostrarConteos, mostrarSolicitar, porLlegar, onCambiar })`: barra bajo el header, solo en las vistas `lista`, `solicitudes` y `porLlegar`. Pestañas: "Conteos" (si puede contar o supervisar), "Solicitar" (si `puedeSolicitar(tipo, modo)`), "Por llegar" con el número de pendientes en un globo ámbar cuando es mayor que 0. Si hay una sola pestaña visible, la barra no se dibuja.
- Vista inicial tras el login: `lista` si puede contar o supervisar; si no, `solicitudes` cuando puede solicitar; si no, `porLlegar`. Un usuario que no puede contar nunca monta `ListaConteos` (su API le devolvería 403).
- `ListaSolicitudes({ pin, sesion, onAbrir, onNueva })`: lista de `GET solicitudes`. Cada tarjeta muestra proveedor o "Sin proveedor directo", almacén, quién la pidió, fecha y cantidad de insumos. Botón "+ Nueva solicitud": si `GET /api/inventario/ordenes/almacenes` devuelve un solo almacén abre directo; si devuelve varios, una hoja inferior para elegir. Vacío: "No hay solicitudes pendientes".
- `SolicitudPedido({ pin, sesion, ordenId, almacenId, onVolver })`: sirve para nueva (`ordenId` `null`) y para revisar una existente.
  - Buscador y lista de insumos del catálogo; tocar uno abre la hoja con `TecladoNumerico` (con coma) para la cantidad en su presentación, igual que la captura del conteo. Cantidad 0 quita el insumo.
  - Arriba, sección "En esta solicitud" con los insumos cargados. Para tipos 1 y 7 cada fila muestra stock contado, mínimo, máximo y sugerido cuando existen; para el resto solo nombre, presentación y cantidad.
  - Barra inferior fija: "Enviar solicitud (N insumos)" en nueva, "Guardar cambios" en existente; deshabilitada sin insumos y mientras envía. En existente, además, "Anular", que pide el motivo en una hoja.
  - Nueva: `POST solicitudes`. Con 201 muestra "Solicitud enviada" (o "Ya estaba enviada" si `duplicada`) y vuelve a la lista. Si el `fetch` falla por red, el botón queda habilitado con el aviso "Sin conexión. Volvé a tocar Enviar: no se duplica". 409 muestra el mensaje del servidor y recarga.

- [ ] **Step 1:** crear los tres componentes y ampliar `InventarioApp` (el bloque de `captura`, `revision` y `lista` queda igual; se agregan las ramas nuevas y la barra).
- [ ] **Step 2:** `npx tsc --noEmit` y `npm run lint` sin errores.
- [ ] **Step 3: prueba en navegador** con `next dev` contra la base de descarte (`DB_DATABASE` apuntando a ella solo para esta prueba, restaurar `.env` al terminar; si ya hay un `next dev` corriendo contra otra base, no tocarlo y reportar que la prueba queda pendiente):
  - Modo 0: `/inventario` se ve y funciona como antes, sin pestañas.
  - Modo 2 con usuario tipo 1: tres pestañas; crear una solicitud con dos insumos, verla en la lista, editar una cantidad, anularla con motivo.
  - Modo 1 con usuario tipo 3: entra, ve "Solicitar" y "Por llegar", no ve "Conteos" ni valores de stock.
  - Modo 2 con usuario tipo 3: entra y ve solo "Por llegar".

---

### Task 6: Pedidos por llegar y recepción: pantallas

**Files:**
- Create: `src/hooks/useColaReintento.ts`, `PedidosPorLlegar.tsx`, `RecepcionOrden.tsx`
- Modify: `InventarioApp.tsx` (ramas `porLlegar` y `recepcion`)

**Interfaces:**
- Consumes: `Vista` de la Task 5, rutas de la Task 4.
- Produces:

```ts
// src/hooks/useColaReintento.ts
export type ResultadoEnvio = 'ok' | 'reintentar' | 'permanente'
export function useColaReintento<T>(opciones: {
  clave: (item: T) => number                         // un pendiente por clave; el nuevo reemplaza al viejo
  enviar: (item: T) => Promise<ResultadoEnvio>
  alVaciar?: () => void
}): { pendientes: T[]; reintentando: boolean; guardar: (item: T) => Promise<ResultadoEnvio> }
```

`useColaReintento` reproduce el comportamiento de la cola de `CapturaConteo.tsx:260-364` sin modificar ese archivo: envío inmediato; `'reintentar'` encola reemplazando el pendiente de la misma clave; reintento con espera `Math.min(15000, 2000 * 2 ** ronda)` y al evento `online`; `'permanente'` no se encola; cada item lleva un `seq` interno para que un reintento viejo no quite de la cola una captura más nueva.

Comportamiento:

- `PedidosPorLlegar({ pin, sesion, onAbrir })`: lista de `GET por-llegar`. Tarjeta: "Orden #Nro", proveedor o "Despacho del centro", fecha estimada ("Llega el ..." o "Sin fecha estimada"; en rojo si ya pasó), cantidad de insumos y el comentario de compras si existe. Sin costos. Tocar abre la recepción. Vacío: "No hay pedidos por llegar".
- `RecepcionOrden({ pin, sesion, ordenId, onVolver, onRecibida })`:
  - Cabecera con número, proveedor, fecha estimada y comentario de compras.
  - Una fila por línea con `pedida > 0`: nombre, presentación, "Pedido: N" y el recibido, que arranca igual al pedido. Tocar la fila abre la hoja con dos cantidades (recibido y "Según la nota del proveedor", opcional) y la observación de la línea. Al aceptar se guarda por `PUT [id]/lineas` a través de la cola: red o 5xx devuelve `'reintentar'`, 4xx muestra el error del servidor y devuelve `'permanente'`.
  - Las filas con diferencia se marcan en ámbar y muestran la diferencia ("Faltan 20" o "Sobran 10").
  - Banner "N sin guardar, se reintenta solo" mientras haya pendientes.
  - Campo de observación general y botón "Guardar recepción", deshabilitado con pendientes en cola. Si hay diferencias sin observación, el botón no envía: resalta esas filas y muestra "Contá qué pasó con los insumos marcados". `POST [id]/recibir`; con 200 muestra "Recepción guardada" y llama a `onRecibida`, que vuelve a la lista y refresca el contador. 409 muestra el mensaje del servidor y vuelve a la lista.
  - Quien no tiene `puedeRecibir` ve la orden en solo lectura: sin hoja de carga ni botón, con la leyenda "Solo el almacenero puede registrar la recepción" (CA-13).

- [ ] **Step 1:** crear el hook y los dos componentes, y conectar las ramas en `InventarioApp`.
- [ ] **Step 2:** `npx tsc --noEmit` y `npm run lint` sin errores.
- [ ] **Step 3: prueba en navegador** contra la base de descarte, con una orden `Emitida` cargada por SQL (misma salvedad de `next dev` que en la Tarea 5):
  - La pestaña muestra el contador; la orden aparece sin costos.
  - Usuario tipo 8: cargar nota 200 y recibido 180 en una línea; "Guardar recepción" sin observación no envía; con observación cierra y la orden desaparece de la lista.
  - Con la red del navegador cortada (DevTools, offline): cambiar una línea deja el banner de pendientes; al volver la red se guarda sola.
  - Usuario tipo 3: abre la orden y no puede cargar ni guardar.

---

### Task 7: Solicitud automática al aplicar el conteo (fase 2)

**Files:**
- Create: `src/actions/inventario/ordenes/generarSolicitudes.ts`
- Modify: `src/app/api/inventario/conteos/[id]/aplicar/route.ts:15-20`, `RevisionConteo.tsx` (solo el manejo de la respuesta de aplicar)
- Test: `scripts/test-ordenesE2E.ts` (sección nueva)

**Interfaces:**
- Consumes: Tasks 1 y 2.
- Produces:

```ts
export interface ResultadoGeneracion { generadas: number; reemplazadas: number; ordenIds: number[] }
export async function generarSolicitudesDesdeConteo(conteoId: number, ajusteId: number, diaIso?: number): Promise<ResultadoGeneracion>
```

Comportamiento de `generarSolicitudesDesdeConteo`:

1. `getConfigOrdenes()`; si el módulo no está activo devuelve ceros sin consultar nada más.
2. Si ya hay órdenes con ese `AjusteID`, devuelve `{ generadas: 0, reemplazadas: 0, ordenIds: <las existentes> }`.
3. Lee `AlmacenID` del conteo. Lee `PeriodosAbastecimiento` y elige con `periodoQueSigue(periodos, diaIso)`; `diaIso` por defecto es el día de hoy en `America/La_Paz` (`isoWeekday()`). Sin periodos no hay periodo elegido.
4. Una consulta sobre `KDS_ConteoDetalles` del conteo unida a `Productos`: `ProductoID`, `CantidadContada`, `TipoAbastecimiento`, el par del periodo elegido en `ProductosMinMaxPeriodo` si existe y, si no, `Productos.CantidadMinima` y `CantidadMaxima`, y el proveedor principal. Se excluye `TipoAbastecimiento = 3`.
5. Por cada fila, `calcularSugerido(CantidadContada, minimo, maximo, regla)`; las que dan `null` se descartan. Si no queda ninguna, devuelve ceros.
6. En una transacción: de las órdenes `Solicitada` del mismo `AlmacenID` con `AjusteID IS NOT NULL` borra las líneas de los productos contados en este conteo y anula las que quedan vacías (motivo `'Reemplazada por el conteo #<conteoId>'`); inserta una orden por grupo de `separarPorOrigen` con `Estado = 'Solicitada'`, `AjusteID`, `SolicitadaPorID NULL`, y sus líneas con `StockContado`, `Minimo`, `Maximo`, `CantidadSugerida` y `CantidadSolicitada` igual a la sugerida.

Cambio en la ruta de aplicar: después de `resultado.ok`, y solo si `ajusteId` no es `null`, llamar a `generarSolicitudesDesdeConteo` dentro de su propio `try/catch`. La respuesta 200 agrega `solicitudes` (cantidad generada) y `solicitudesError` (verdadero si la generación lanzó). El resultado de aplicar no cambia por lo que pase acá.

Cambio en `RevisionConteo.tsx`: al recibir la respuesta de aplicar, si `solicitudes > 0` mostrar `toast.success('Se generaron N solicitudes de pedido')`; si `solicitudesError`, `toast.warning('El ajuste se aplicó, pero no se pudo generar la solicitud. Cargala a mano.')`.

- [ ] **Step 1: agregar la sección al script E2E.** Preparación: `ensureTablasConteo()`, un conteo en `revision` con cuatro detalles (papa tipo 2 con proveedor, contada 80; queso tipo 2 con proveedor, contada 500; pan tipo 3, contada 1; harina tipo 1, contada 5), mínimos y máximos en `Productos` (papa 50 y 120, queso 100 y 300, pan 100 y 300, harina 10 y 40), y un `AjusteID` de fantasía.
  - Sin periodos, regla 1, papa contada 40: una orden del proveedor de la papa con sugerida 80 (CA-17) y otra sin proveedor con harina 35; queso (sobre el mínimo) y pan (gestión diaria, CA-5) no aparecen. Las líneas guardan `StockContado`, `Minimo`, `Maximo` y `CantidadSugerida`; `SolicitadaPorID` es `NULL` y `AjusteID` el del conteo.
  - Segunda llamada con el mismo `ajusteId`: `generadas` 0 y la cantidad de órdenes no cambia.
  - Regla 2 con otro conteo y otro `ajusteId`: papa 10 (CA-18); las órdenes automáticas anteriores del almacén quedan `Anulada` con el motivo de reemplazo y `reemplazadas` las cuenta. Una solicitud manual (`AjusteID NULL`) del mismo almacén sigue `Solicitada`.
  - Con periodos `'1234'` y `'567'` y pares por periodo para la papa (P1: 100 y 300; P2: 150 y 400): `diaIso` 7 y contada 80 da 220 (CA-3); `diaIso` 3 y contada 120 da 280 (CA-4).
  - Modo 0: devuelve ceros y no inserta.
  - Producto sin mínimo (`CantidadMinima` `NULL` o 0) contado en 0: no aparece.
- [ ] **Step 2:** correr el script. Esperado: falla al importar `generarSolicitudes`.
- [ ] **Step 3:** crear `generarSolicitudes.ts` y los dos cambios.
- [ ] **Step 4:** correr el script completo (todas las secciones `ok`), `npx tsc --noEmit` y `npm run lint`.
- [ ] **Step 5:** forzar el error para ver el aviso: en la base de descarte renombrar `ProductosProveedores`, aplicar un conteo desde el navegador y comprobar que el ajuste se aplicó y aparece el aviso ámbar; devolver el nombre a la tabla.

---

### Task 8: Documentación, verificación final y limpieza

**Files:**
- Modify: `CLAUDE.md` (sección nueva después de "Inventario (conteos y ajustes)")

- [ ] **Step 1:** agregar a `CLAUDE.md` la sección "Órdenes de compra (2026-11)", de no más de 25 líneas, con: qué modos encienden las pestañas; que las tablas son del POS y el KDS no las crea; quién escribe cada estado; la guarda de doble envío; por qué la solicitud automática vive en la ruta de aplicar y no dentro de la transacción; la cola de reintento genérica y por qué `CapturaConteo` conserva la suya; cómo correr los dos scripts (incluida la variable `KDS_E2E_DB`).
- [ ] **Step 2:** correr `npx -y tsx scripts/test-ordenesCompra.ts`, el E2E completo, `npx tsc --noEmit` y `npm run lint`. Todo sin fallas.
- [ ] **Step 3:** build completo, solo si nada escucha en el puerto 3000 (`netstat -ano | findstr :3000` vacío): `npm run build`. Si el puerto está ocupado, no compilar y reportarlo como pendiente.
- [ ] **Step 4:** restaurar `.env` si se tocó y borrar la base de descarte:

```
sqlcmd -S ".\SQLSERVER2025" -E -C -Q "ALTER DATABASE [ControlConsumoPruebaOrdenesKDS] SET SINGLE_USER WITH ROLLBACK IMMEDIATE; DROP DATABASE [ControlConsumoPruebaOrdenesKDS];"
```

- [ ] **Step 5:** reportar a la sesión principal qué quedó probado en navegador y qué no. La sesión principal revisa el diff completo y hace el único commit (`inventario: órdenes de compra, solicitud, pedidos por llegar y recepción`).

## Fuera de este plan

- Reportes de la fase 3 (RF-21): viven en Restotech de escritorio.
- Pantalla para cargar periodos, mínimos y máximos, tipo de abastecimiento y proveedores por insumo: Restotech.
- Descontar de la sugerencia lo que ya está emitido y todavía no llegó: la spec no lo pide; hoy lo decide la encargada en el consolidado.
