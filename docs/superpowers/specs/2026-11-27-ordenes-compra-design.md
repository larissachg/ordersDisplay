# Módulo de Órdenes de Compra y Recepción en Sucursal — Spec

Fecha: 2026-11-27
Estado: implementado el 27 de noviembre de 2026 en los dos repos (las tres fases), probado con arneses y bases de descarte; nada se probó todavía en pantalla. El módulo queda apagado: flag `gOrdenesCompraHabilitado` en False y `ModoOrdenesCompra` en 0.
Repos: `Restotech` (POS de escritorio, VB.NET) y `ordersDisplay` (KDS web, Next.js). Este mismo archivo está copiado en `docs/superpowers/specs/` de los dos.
Documento de trabajo original: https://claude.ai/artifact/1YfKnLjJtCY4P4v9ymdruh

## Cómo retomar

1. Siguiente paso: la prueba en pantalla. En Restotech, compilar con `gOrdenesCompraHabilitado = True`, abrir Órdenes de compra desde el menú administrativo, configurar el modo en Abastecimiento y recorrer el flujo; en el KDS, `/inventario` con el modo en 1 o 2. La lista de lo que falta ver está al final de cada plan: Restotech `docs/superpowers/plans/2026-11-27-ordenes-compra-restotech.md`, KDS `docs/superpowers/plans/2026-11-27-ordenes-compra-kds.md` (en `ordersDisplay`). Lo que cambió respecto de este diseño durante la implementación está en la sección "Cambios decididos durante la implementación".
2. Tres propuestas del diseño que el dueño todavía no confirmó:
   - Las tres pantallas del CP (bandeja, consolidado, orden) van en Restotech de escritorio.
   - Las tablas nuevas las crea la migración de Restotech (`ActualizacionBD.vb`); el KDS solo las usa.
   - El modo un solo local sale primero, como piloto, porque es un subconjunto del modo CP.
3. Avisar al cliente que la orden no se imprime: en su primer audio pidió que saliera en la impresora de la sucursal y la decisión fue avisar por pantalla.
4. La pantalla para cargar periodos y sus mínimos y máximos entra en este módulo (decisión del dueño del 27 de noviembre de 2026): es la pestaña Periodos de Abastecimiento, Tarea 10 del plan de Restotech.

## Resumen

El módulo reemplaza las listas y la pizarra de pedidos por órdenes generadas desde el inventario. Cuando un conteo de inventario deja un insumo en su mínimo o por debajo, la sucursal genera su solicitud. El centro de producción (CP) lee las de todas las sucursales, las consolida contra su propio inventario y hace una compra por proveedor. La orden aparece en la pantalla de la sucursal que va a recibir, y el almacenero registra lo que realmente llegó. Con ese dato el CP registra la compra y traspasa a la sucursal.

El resultado es un solo documento que acompaña el pedido de punta a punta: lo sugerido, lo pedido, lo entregado y la diferencia. Funciona en dos modos: CP con sucursales, o un solo local con todo en la misma base. Nace del pedido de un cliente, pero es para cualquier cliente de Restotech: lo propio de cada uno queda como configuración.

## Contexto y problema

Hoy el abastecimiento de cada sucursal se decide a ojo. El encargado de cocina y el de atención al cliente estiman la semana según cómo les fue la anterior ("vamos a necesitar 200 bolsas de papa") y lo anotan en una pizarra, insumo por insumo.

La encargada de compras atiende esas listas por dos vías:

- **Almacén central.** Guarda lo no perecedero y lo despacha a las sucursales.
- **Proveedor directo.** Lo que el almacén central no puede guardar se pide al proveedor y llega directo a la sucursal: papa, tocino, chicken tenders, helado, queso, pan. Es sobre todo lo que requiere frío.

El problema está en la segunda vía:

- La cantidad pedida sale de una estimación, no del stock real ni de un mínimo definido.
- El operador de sala no sabe qué se pidió ni cuándo llega, así que no puede controlar la entrega.
- Si el proveedor entrega menos de lo que dice su nota (nota por 200 panes, entrega 180), la diferencia no queda registrada en ningún lado y la encargada de compras ingresa la compra sin saberlo.

Fuente: tres audios del cliente del 27 de noviembre de 2026.

## Objetivos y fuera de alcance

**Objetivos**

1. Eliminar las solicitudes por lista o pizarra para los insumos que llegan directo del proveedor.
2. Calcular el pedido a partir del stock contado y de los mínimos y máximos de cada insumo, no de una estimación.
3. Avisar a la sucursal qué le va a llegar: la orden aparece en Pedidos por llegar del KDS apenas compras la emite.
4. Registrar en la recepción lo que realmente llegó, línea por línea, con observaciones.
5. Dar a la encargada de compras esa diferencia a la vista cuando registra el ingreso.

**Fuera de alcance en esta versión**

- Los insumos de gestión diaria, que en este cliente son pan, carne y cebolla frita. Se gestionan a diario: el personal manda un conteo a las 22:00 y el pedido se hace para el día siguiente. El cliente pidió dejarlos como casos separados por ahora.
- El envío automático del pedido al proveedor (WhatsApp, correo). La encargada lo sigue haciendo por su canal habitual.
- Pagos y cuentas por pagar al proveedor.
- El control de recepción en el propio CP. Lo que el proveedor entrega en el CP se sigue registrando con Compras, como hoy.

## Actores y roles

| Actor | Dónde trabaja | Qué hace en el módulo | Qué no ve |
| --- | --- | --- | --- |
| Encargado de cocina y encargado de atención al cliente | Sucursal | Hacen el conteo de inventario, que genera la solicitud de la sucursal | Costos |
| Encargada de compras | Centro de producción (CP), conectada por IP a la base de cada sucursal | Lee las solicitudes de todas las sucursales, las consolida contra el inventario del CP, emite las órdenes, hace una compra por proveedor, la registra en el CP y traspasa a cada sucursal | |
| Operador de sala (usuario almacenero) | Sucursal | Ve la orden en Pedidos por llegar, recibe la mercadería, registra lo recibido y las observaciones | Costos y precios del proveedor |
| Proveedor | Externo | Entrega en la sucursal con su nota | No usa el sistema |

En el KDS los permisos salen de `Meseros.TipoUsuarioID`, como en el conteo: se agregan solicitar y recibir. En Restotech de escritorio, emitir y anular órdenes usan el esquema de permisos actual.

## Flujo de punta a punta

La orden nace del conteo y vuelve a compras con lo que realmente llegó.

| Paso | Quién | Qué pasa | Qué sale |
| --- | --- | --- | --- |
| 1. Conteo de stock | Sucursal (cocina y atención) | Cuentan el stock en el KDS | Stock contado |
| 2. Arma la solicitud | Sistema | Lista los insumos en mínimo o por debajo y sugiere la cantidad según la regla del cliente | Solicitud, en la base de la sucursal |
| 3. Emite la orden | CP (compras) | Consolida contra su stock, hace una compra por proveedor y confirma cantidades a cada sucursal | Orden emitida, y pedido al proveedor |
| 4. Avisa a la sucursal | Sistema | La orden aparece en Pedidos por llegar del KDS | Orden por llegar |
| 5. Entrega | Proveedor | Llega a la sucursal con su nota | Mercadería y nota del proveedor |
| 6. Recibe y contrasta | Sucursal (almacenero) | Anota lo recibido y lo que faltó | Recibido y observaciones |
| 7. Compra y traspaso | CP (compras) | Registra la compra en el CP y traspasa a la sucursal | Stock en la sucursal |

El paso nuevo para el cliente es el 6: hoy nadie registra lo que realmente entrega el proveedor. La solicitud y la recepción viven en la base de la sucursal y el CP las lee por IP. La compra se registra en el CP, como hoy, y el stock llega a la sucursal por traspaso. Los pasos 1 y 2 dependen del control de inventarios con mínimos y máximos; del 3 al 7 funcionan también con solicitudes cargadas a mano.

## Requerimientos funcionales

Son 21 requerimientos en ocho grupos. La columna Fase indica en qué entrega entra cada uno. Los cinco del modo un solo local (RF-22 a RF-26) y los tres de configuración (RF-27 a RF-29) están en sus secciones.

| ID | Grupo | Requerimiento | Fase |
| --- | --- | --- | --- |
| RF-01 | Configuración | Cada insumo tiene un tipo de abastecimiento: lo despacha el CP o lo entrega el proveedor directo en la sucursal. Un tercer tipo, gestión diaria, deja al insumo fuera de la solicitud automática. | 1 |
| RF-02 | Configuración | Cada insumo puede tener varios proveedores, con uno marcado como principal. | 1 |
| RF-03 | Configuración | Cada insumo se solicita, se pide y se recibe en la unidad de su presentación (`Productos.Presentacion`), la misma del conteo. | 1 |
| RF-04 | Solicitud | Al aplicar el conteo de inventario en el KDS, el sistema lista los insumos cuyo stock contado quedó en el mínimo o por debajo (stock <= mínimo del periodo a abastecer). No incluye los insumos de gestión diaria. | 2 |
| RF-05 | Solicitud | La cantidad sugerida repone hasta el máximo o hasta el mínimo, según la regla configurada para el cliente. Usa el mínimo y máximo del periodo que sigue al día del conteo; si el cliente no tiene periodos, usa el par único del insumo. | 2 |
| RF-06 | Solicitud | La sugerencia se guarda como solicitud en la base de la sucursal, una por origen de entrega: una por cada proveedor directo y una para lo que despacha el CP. Usa el proveedor principal de cada insumo. | 2 |
| RF-07 | Solicitud | La sucursal puede cargar una solicitud manual, sin que exista un conteo. | 1 |
| RF-08 | Consolidación | El CP ve en una sola bandeja las solicitudes y órdenes de todas las sucursales, leídas por IP de la base de cada una. Filtra por sucursal, proveedor, estado y fecha. | 1 |
| RF-09 | Consolidación | El consolidado muestra por insumo lo requerido por cada sucursal, el total, el stock del CP y la cantidad a comprar. La cantidad a comprar la decide la persona encargada: el sistema le muestra cuánto pidieron y cuánto tiene, y solo precarga como referencia total requerido menos stock del CP. | 1 |
| RF-10 | Consolidación | El CP genera una compra por proveedor que cubre a todas las sucursales, no una por sucursal. Por insumo puede elegir cuál de sus proveedores usar. El consolidado guarda qué órdenes cubre. | 1 |
| RF-11 | Orden | Antes de emitir, el CP puede cambiar la cantidad confirmada a cada sucursal, poner fecha estimada de entrega y un comentario. La cantidad solicitada original se conserva. | 1 |
| RF-12 | Orden | Al emitir, la orden recibe un número correlativo por sucursal y ya no se edita. La emisión queda guardada en la base de la sucursal. | 1 |
| RF-13 | Orden | Una orden emitida y no recibida se puede anular con motivo. Al anularse deja de aparecer en Pedidos por llegar. | 1 |
| RF-14 | Aviso | Al emitir, la orden aparece en Pedidos por llegar del KDS de la sucursal. No se imprime en ninguna impresora. | 1 |
| RF-15 | Aviso | Pedidos por llegar lista las órdenes emitidas de la sucursal por fecha estimada y muestra cuántas están pendientes de recibir. | 1 |
| RF-16 | Recepción | El almacenero abre la orden en la pantalla de recepción del KDS y registra por línea la cantidad recibida. Viene precargada con la cantidad pedida y solo corrige las que difieren. | 1 |
| RF-17 | Recepción | Puede registrar la cantidad que dice la nota del proveedor y una observación, por línea y general. Si lo recibido difiere de lo pedido, la observación es obligatoria. La orden se cierra con lo recibido: no queda saldo pendiente. | 1 |
| RF-18 | Compra y traspaso | El CP ve las órdenes recibidas, con las diferencias resaltadas (pedido, nota del proveedor, recibido). | 1 |
| RF-19 | Compra y traspaso | El CP registra en su base, como hoy, una compra por proveedor. Para proveedor directo usa el total recibido por las sucursales; para lo que entra al CP, lo recibido en el CP. Completa costos y número de comprobante. | 1 |
| RF-20 | Compra y traspaso | Para proveedor directo, el CP genera el traspaso a cada sucursal por la cantidad recibida. Para lo que sale del stock del CP, el traspaso se hace al despachar, como hoy; si la sucursal recibe otra cantidad, el CP ve la diferencia y la corrige con otro traspaso. En los dos casos el stock de la sucursal sube con el traspaso y la orden queda Ingresada. | 1 |
| RF-21 | Reportes | Reporte de diferencias por proveedor (pedido contra recibido) y de órdenes emitidas que pasaron su fecha estimada sin recibirse. | 3 |

**Reglas**

- La recepción no mueve stock. El stock de la sucursal sube cuando el CP hace el traspaso.
- La compra se registra siempre en la base del CP, como hoy, y es consolidada: una compra puede cubrir órdenes de varias sucursales.
- Una orden recibida se cierra aunque llegue menos de lo pedido. Si falta mercadería, se pide en una orden nueva.
- No se imprime nada: el aviso a la sucursal es la pantalla Pedidos por llegar.
- El almacenero nunca ve costos.
- Una orden corresponde a una sucursal y a un origen de entrega: un proveedor directo o el CP.
- Toda orden guarda quién la solicitó, quién la emitió, quién la recibió y cuándo.

## Estados de la orden

Una orden pasa por cuatro estados en el camino normal; Anulada es la única salida lateral.

| Estado | Quién lo pone | Qué significa | Pasa a |
| --- | --- | --- | --- |
| Solicitada | Sistema (conteo) o sucursal (manual) | Pedido de la sucursal, guardado en su base; el CP todavía no compró | Emitida, Anulada |
| Emitida | CP | El CP confirmó cantidades y pidió al proveedor; visible en Pedidos por llegar de la sucursal; no editable | Recibida, Anulada |
| Recibida | Operador de sala | Llegó la mercadería; marca "completa" o "con diferencias" | Ingresada |
| Ingresada | CP | Compra registrada en el CP y traspaso hecho a la sucursal. En un solo local, compra registrada | Fin |
| Anulada | CP | Cancelada antes de recibirse, con motivo | Fin |

## Modo un solo local

El mismo módulo funciona en un restaurante de una sola base: cada persona carga su requerimiento y compras los consolida, pide y compra. Es un subconjunto del modo CP, sin conexión por IP ni traspaso entre bases, así que puede salir primero y servir de piloto.

| Aspecto | CP con sucursales | Un solo local |
| --- | --- | --- |
| Quién solicita | Cada sucursal, desde su base | Cada persona del local, con su PIN en el KDS |
| Origen de la solicitud | Conteo aplicado o solicitud manual | Igual |
| Dónde lee compras | La base de cada sucursal, por IP | La misma base |
| Consolidado | Requerido por sucursal contra el stock del CP | Requerido por solicitante y por almacén interno contra el stock del local |
| Orden que se recibe | Una por sucursal y origen de entrega | Una por proveedor para todo el local |
| Compra | Una por proveedor, en la base del CP | Una por proveedor, en la misma base |
| Aviso | Pedidos por llegar en el KDS de la sucursal | Pedidos por llegar en el KDS del local |
| Recepción | Almacenero en el KDS | Igual |
| Cómo sube el stock | Traspaso del CP a la sucursal | La compra, registrada con lo recibido |
| Estado final | Ingresada al hacer el traspaso | Ingresada al registrar la compra |

**Requerimientos propios del modo**

| ID | Requerimiento | Fase |
| --- | --- | --- |
| RF-22 | El modo se define por base en `Configuraciones.ModoOrdenesCompra`: 0 apagado, 1 un solo local, 2 sucursal, 3 CP. Restotech y el KDS leen el mismo valor. | 1 |
| RF-23 | En un solo local, cualquier usuario activo con PIN puede cargar una solicitud manual. No ve stock ni costos. | 1 |
| RF-24 | El consolidado agrupa lo requerido por solicitante y por almacén interno, y lo compara contra el stock del local. | 1 |
| RF-25 | Al emitir, el consolidado genera una orden por proveedor para todo el local. Las solicitudes personales que cubre pasan a un estado propio de este modo, Atendida. | 1 |
| RF-26 | Al registrar la compra desde el consolidado con las cantidades recibidas, el stock sube por la compra y la orden queda Ingresada, sin traspaso. | 1 |

**Casos de aceptación propios del modo**

| # | Dado | Cuando | Entonces |
| --- | --- | --- | --- |
| CA-14 | Cocina solicita 10 y barra solicita 5 del mismo insumo, y el local tiene 4 en stock | Compras abre el consolidado | Ve requerido 15, stock 4 y 11 precargado como referencia, que puede cambiar |
| CA-15 | Compras emite la orden por 11 | Se emite | Sale una sola orden para el proveedor y las dos solicitudes quedan Atendidas |
| CA-16 | El almacenero recibe 9 de 11 | Compras registra la compra desde el consolidado | La compra se precarga con 9, el stock sube 9 y no se genera traspaso |

## Configuración por cliente

Lo que cambia de un cliente a otro es configuración, no código. La última columna muestra cómo quedaría el cliente que originó el pedido.

| Parámetro | Dónde se guarda | Valores posibles | Este cliente |
| --- | --- | --- | --- |
| Modo | `Configuraciones.ModoOrdenesCompra` | Apagado, un solo local, sucursal, CP | CP en el centro de producción; sucursal en cada local |
| Periodos de abastecimiento | `PeriodosAbastecimiento` | Ninguno, o varios con los días que abarca cada uno | Periodo 1: lunes a jueves. Periodo 2: viernes a domingo |
| Mínimo y máximo | `ProductosMinMaxPeriodo`; sin periodos, el par único de `Productos` | Un par por insumo y periodo | Un par por insumo para cada uno de sus dos periodos |
| Regla de reposición | `Configuraciones.ReposicionOrdenesCompra` | Hasta el máximo, o hasta el mínimo | Hasta el máximo |
| Insumos de gestión diaria | `Productos.TipoAbastecimiento = 3` | Cualquier insumo | Pan, carne y cebolla frita |
| Días de conteo | No se configura: la solicitud sale al aplicar cualquier conteo | Los que decida el cliente | Miércoles y domingo |

**Requerimientos de configuración**

| ID | Requerimiento | Fase |
| --- | --- | --- |
| RF-27 | Los periodos de abastecimiento se definen por cliente: nombre y días de la semana. Un cliente puede no tener ninguno, y entonces se usa el par único de mínimo y máximo del insumo. | 2 |
| RF-28 | Con periodos, el conteo calcula con el periodo que sigue al día en que se aplica. El sistema no fija qué días se cuenta. | 2 |
| RF-29 | La regla de reposición es un parámetro por cliente: la cantidad sugerida llega hasta el máximo o hasta el mínimo. | 2 |

**Casos de aceptación de configuración**

| # | Dado | Cuando | Entonces |
| --- | --- | --- | --- |
| CA-17 | Cliente sin periodos y regla hasta el máximo; un insumo con mínimo 50 y máximo 120 queda en 40 | Se aplica el conteo, cualquier día | Aparece con cantidad sugerida 80 |
| CA-18 | Mismo insumo, regla hasta el mínimo | Se aplica el conteo | Aparece con cantidad sugerida 10 |
| CA-19 | Cliente con tres periodos de abastecimiento | Se aplica un conteo en un día del periodo 3 | El cálculo usa el mínimo y máximo del periodo 1 |

## Modelo de datos

El módulo agrega ocho tablas y tres columnas: la solicitud y la orden en la base de cada sucursal, el consolidado de compra en la base del CP, los proveedores de cada insumo y los periodos de abastecimiento. La compra se sigue registrando en `Compras` del CP y el stock llega a la sucursal por `Traspasos`, sin cambios de lógica. El esquema real se revisó con el conector de Restotech (conexión Sirari) el 27 de noviembre de 2026.

**Lo que ya existe y se reutiliza**

| Tabla | Base | Para qué se usa aquí |
| --- | --- | --- |
| `Productos` | Sucursal | Insumo, `Presentacion`, `CantidadMinima`, `CantidadMaxima`, stock por almacén (`Stock<AlmacenID>`) |
| `Proveedores` | Sucursal y CP | Proveedor de la orden |
| `Almacenes` | Sucursal y CP | Sucursal que solicita (el almacén interno de su base). En la base del CP, cada sucursal es un almacén externo con sus datos de conexión |
| `Ajustes`, `DetallesAjustes` | Sucursal | Origen de la solicitud: el conteo del KDS se aplica como ajuste (`CantidadFinal`) |
| `Compras`, `DetalleProductosCompra` | CP | Compra al proveedor, registrada como hoy |
| `Traspasos`, `DetallesTraspasos` | CP y sucursal | Envío del CP a la sucursal |
| `Meseros`, `PermisosCatalogo`, `PermisosTipos` | Sucursal | Usuarios y permisos |

**Tablas nuevas**

```sql
-- En la base de cada sucursal (o del local único)
CREATE TABLE OrdenesCompra (
  OrdenCompraID          int IDENTITY PRIMARY KEY,
  Nro                    int NULL,              -- correlativo, se asigna al emitir
  Estado                 varchar(20) NOT NULL,  -- Solicitada, Atendida (solo un local), Emitida, Recibida, Ingresada, Anulada
  ProveedorID            int NULL,              -- Proveedores; NULL = lo despacha el CP
  AlmacenID              int NOT NULL,          -- Almacenes (sucursal que solicita)
  AjusteID               int NULL,              -- ajuste del conteo que originó la solicitud
  FechaSolicitud         datetime NOT NULL,
  SolicitadaPorID        int NULL,              -- Meseros; NULL si la generó el conteo
  FechaEmision           datetime NULL,         -- la escribe el CP
  FechaEntregaEstimada   datetime NULL,
  Comentarios            varchar(500) NULL,     -- del CP para la sucursal
  EmitidaPor             varchar(100) NULL,     -- usuario del CP
  FechaRecepcion         datetime NULL,
  RecibidaPorID          int NULL,              -- Meseros
  ConDiferencias         bit NULL,
  ObservacionRecepcion   varchar(500) NULL,
  ConsolidadoCPID        int NULL,              -- ConsolidadoCompraID en la base del CP (referencia, sin FK)
  TraspasoID             int NULL,              -- Traspasos en la sucursal
  MotivoAnulacion        varchar(500) NULL,
  flagSync               bit NULL
);

CREATE TABLE DetallesOrdenCompra (
  DetalleOrdenCompraID   int IDENTITY PRIMARY KEY,
  OrdenCompraID          int NOT NULL,
  ProductoID             int NOT NULL,          -- Productos; cantidades en Productos.Presentacion
  StockContado           float NULL,            -- foto al sugerir
  Minimo                 float NULL,            -- foto al sugerir
  Maximo                 float NULL,            -- foto al sugerir
  CantidadSugerida       float NULL,            -- cálculo del sistema
  CantidadSolicitada     float NOT NULL,        -- lo que pide la sucursal
  CantidadPedida         float NULL,            -- lo que confirma el CP al emitir
  CantidadNotaProveedor  float NULL,
  CantidadRecibida       float NULL,
  ObservacionRecepcion   varchar(500) NULL,
  flagSync               bit NULL
);

-- En la base del CP (o del local único)
CREATE TABLE ConsolidadosCompra (
  ConsolidadoCompraID    int IDENTITY PRIMARY KEY,
  Fecha                  datetime NOT NULL,
  Estado                 varchar(20) NOT NULL,  -- Abierto, Comprado, Cerrado
  MeseroID               int NOT NULL,
  Observacion            varchar(500) NULL,
  flagSync               bit NULL
);

CREATE TABLE DetallesConsolidadoCompra (        -- una fila por insumo
  DetalleConsolidadoCompraID int IDENTITY PRIMARY KEY,
  ConsolidadoCompraID    int NOT NULL,
  ProductoID             int NOT NULL,
  ProveedorID            int NULL,              -- el que elige la encargada
  RequeridoTotal         float NOT NULL,        -- suma de las sucursales
  StockCP                float NULL,            -- foto al consolidar
  CantidadAComprar       float NOT NULL,        -- la decide la encargada
  CompraID               int NULL,              -- Compras del CP
  flagSync               bit NULL
);

CREATE TABLE ConsolidadoOrdenes (               -- qué órdenes de qué sucursal cubre
  ConsolidadoOrdenID     int IDENTITY PRIMARY KEY,
  ConsolidadoCompraID    int NOT NULL,
  AlmacenID              int NOT NULL,          -- la sucursal, almacén externo en el CP
  OrdenCompraID          int NOT NULL,          -- id en la base de la sucursal
  TraspasoCPID           int NULL,              -- traspaso local del CP; evita repetirlo si la sucursal no responde
  flagSync               bit NULL
);
```

```sql
-- En todas las bases: varios proveedores por insumo
CREATE TABLE ProductosProveedores (
  ProductoProveedorID    int IDENTITY PRIMARY KEY,
  ProductoID             int NOT NULL,          -- Productos
  ProveedorID            int NOT NULL,          -- Proveedores
  Principal              bit NOT NULL DEFAULT 0, -- uno por insumo; es el que usa la solicitud
  flagSync               bit NULL
);
```

```sql
-- En todas las bases: periodos de abastecimiento, opcionales por cliente
CREATE TABLE PeriodosAbastecimiento (
  PeriodoID              int IDENTITY PRIMARY KEY,
  Nombre                 varchar(50) NOT NULL,  -- 'Periodo 1'
  Orden                  int NOT NULL,          -- para saber cuál sigue a cuál
  Dias                   varchar(7) NOT NULL,   -- días que abarca, lunes = 1: '1234'
  flagSync               bit NULL
);

CREATE TABLE ProductosMinMaxPeriodo (
  ProductoMinMaxPeriodoID int IDENTITY PRIMARY KEY,
  ProductoID             int NOT NULL,          -- Productos
  PeriodoID              int NOT NULL,          -- PeriodosAbastecimiento
  Minimo                 float NOT NULL,
  Maximo                 float NOT NULL,
  flagSync               bit NULL
);
```

**Columnas nuevas en tablas existentes**

| Tabla | Columna | Tipo | Uso |
| --- | --- | --- | --- |
| `Productos` | `TipoAbastecimiento` | tinyint | 0 sin definir, 1 lo despacha el CP, 2 proveedor directo, 3 gestión diaria (fuera de la solicitud automática) |
| `Configuraciones` | `ModoOrdenesCompra` | tinyint | 0 apagado, 1 un solo local, 2 sucursal, 3 CP |
| `Configuraciones` | `ReposicionOrdenesCompra` | tinyint | 1 reponer hasta el máximo, 2 reponer hasta el mínimo |

**Decisiones de diseño**

- **Dónde vive la orden (definido).** La solicitud y la orden se guardan en la base de la sucursal que las hace. No hay sincronización entre bases: el CP se conecta por IP a la base de cada sucursal para leerlas.
- **Compra consolidada (definido).** El CP compra en base a los requerimientos de cada sucursal y a su propio inventario: una compra por proveedor para todas las sucursales. Se registra en la base del CP, como hoy, y después se traspasa a cada sucursal. El consolidado vive en la base del CP y cada orden guarda su número solo como referencia.
- **Quién decide cuánto comprar (definido).** La persona encargada tiene la palabra. El sistema no impone una fórmula: le muestra cuánto pidieron y cuánto tiene, para que la compra sea informada.
- **Despachos del CP (definido).** Lo que sale del stock del CP se traspasa al despachar, como hoy. La recepción en la sucursal solo registra diferencias, que el CP corrige con otro traspaso.
- **Varios proveedores por insumo (definido).** Se guardan en `ProductosProveedores`, con uno principal. La solicitud usa el principal y la encargada puede cambiarlo en el consolidado.
- **Entregas parciales (definido).** Si llega menos de lo pedido, la orden igual se cierra con lo recibido. No hay saldo pendiente ni segunda recepción sobre la misma orden.
- **Unidad (definido).** Todo se carga en la presentación del producto (`Productos.Presentacion`), sin conversión a empaque de compra.
- **Sin impresión (definido).** La orden no sale en ninguna impresora. El aviso a la sucursal es la pantalla Pedidos por llegar del KDS.
- **Dónde se recibe (definido).** El almacenero carga lo recibido en una pantalla nueva del proyecto web de inventarios, que trabaja contra la base de su propia sucursal.
- **Criterio de mínimo (definido).** Un insumo entra a la solicitud cuando stock <= mínimo, igual que el reporte de stock mínimo.
- **Qué escribe el CP en la sucursal (resuelto por el código).** Al emitir, el CP escribe en la base de la sucursal cantidades confirmadas, proveedor, fecha estimada y estado. Usa la misma conexión con la que el traspaso automatizado ya escribe en la sucursal, así que no pide permisos nuevos.
- **Mínimos y máximos por periodo.** Hoy `Productos` guarda un solo par (`CantidadMinima` es int, `CantidadMaxima` es float). Los periodos son configuración de cada cliente y el par por insumo y periodo va en una tabla aparte; sin periodos se sigue usando ese par único. El conteo calcula siempre con el periodo que sigue al día en que se aplica.
- **Foto de los valores.** El detalle guarda stock contado, mínimo y máximo del momento, para poder explicar después por qué se sugirió esa cantidad.

**Dependencia.** En la base Sirari, 1 de 683 insumos con control de stock tiene mínimo cargado, ninguno tiene máximo, y no hay compras, ajustes ni traspasos desde el 1 de octubre de 2026. La fase 2 no arranca hasta que el control de inventarios esté en uso.

## Encaje con el código actual

Casi todo lo que el módulo necesita para hablar entre bases ya existe en Restotech; lo nuevo son las tablas y las pantallas. El repositorio se revisó (versión de base 496) el 27 de noviembre de 2026.

| Necesidad del módulo | Lo que ya existe | Qué se agrega |
| --- | --- | --- |
| El CP lee las solicitudes de todas las sucursales | `Almacenes` guarda IP, instancia, usuario y clave de cada almacén externo. `BD.ConsultaVerParaReporte(query, consolidado:=True)` recorre `DevolverTodosAlmacenesExternosConConexion()` y une los resultados | La bandeja recorre los mismos almacenes con ese patrón, pero guardando de qué sucursal viene cada orden (la unión de `ConsultaVerParaReporte` no lo conserva) y sin cortar si una no responde |
| El CP deja la orden emitida en la base de la sucursal | El traspaso automatizado de `frmEntTraspasos` ya escribe en la base destino con `BD_SQL.setSQLs(ctlAlmacenes.devolverSQLs())` | `clsOrdenesCompra` con el parámetro opcional `bd1 As BD_SQL`, igual que `clsTraspasos`. `BD` no tiene transacciones: los cambios de varias filas (emitir, mover una línea de proveedor) van como un solo lote T-SQL con compuerta de estado |
| Insumos en mínimo o por debajo y cantidad a reponer | `clsProductos.DevolverStockMinimo` lista los productos con stock en o bajo `CantidadMinima` y calcula máximo menos stock (`DiffStockVsMax`). Lo usa `frmReporteStockMinimo` | Guardar ese resultado como solicitud, separado por origen de entrega |
| Compra en el CP | `frmEntCompras` registra contra un almacén interno y mueve stock con `AnhadirStockProducto`. `DetalleProductosCompra.PosibleFechaEntrega` ya existe | `frmEntCompras` no admite cargar líneas desde fuera: la compra se crea desde la librería con las cantidades (una por proveedor) y se abre en modo modificar para completar costos y comprobante |
| Traspaso del CP a la sucursal | El traspaso automatizado crea el traspaso en la base de la sucursal. Si no hay conexión, genera un XML para cargarlo a mano | Una entrada pública nueva en `frmEntTraspasos` para abrirlo precargado con las cantidades; guardar `TraspasoID` en la orden y el traspaso local del CP en `ConsolidadoOrdenes.TraspasoCPID` |
| Cambios de esquema | Migraciones en `ActualizacionBD.vb` con `MyVersionProgram` | Una migración con las ocho tablas y las tres columnas |

**Condiciones que impone el código**

- **Solo SQL Server.** Las conexiones entre bases usan `BD_SQL`, así que el módulo no aplica a clientes en Access o MySQL (`gMODO_ACCESS` 1 o 2).
- **Cruce por nombre (definido el 27 de noviembre de 2026).** El traspaso automatizado busca el producto y el almacén en la base destino por nombre, no por ID (`ctlDetallesTraspasos.vb:95`). El módulo cruza igual productos y proveedores entre el CP y las sucursales; un insumo que no existe con ese nombre en el CP no entra a la compra ni al traspaso.
- **Activación por cliente.** Va detrás de un flag en `PropiedadesGenerales.vb`, apagado por defecto, para no tocar a los demás clientes. El modo de cada base (un solo local, sucursal o CP) se guarda en la base, porque el KDS también lo lee.
- **Capas.** `cls*` y `ctl*` en `Restotech\Inventario\`; `frm*` en `SistemaControlBoliche\`.

## Encaje con el proyecto web de inventarios

El proyecto web es el KDS (`ordersDisplay`, Next.js con `mssql` directo a la base de la sucursal), módulo `/inventario`. Las tres pantallas de sucursal entran ahí reutilizando lo que el conteo ya resolvió. El repositorio se revisó el 27 de noviembre de 2026.

| Necesidad del módulo | Lo que ya existe en el KDS | Qué se agrega |
| --- | --- | --- |
| Conteo de inventario | Conteo en `KDS_Conteos` y `KDS_ConteoDetalles`, con estados abierto, revisión, aplicado y anulado. Al aplicar escribe `Ajustes`, `DetallesAjustes` y `Productos.Stock<N>` en una transacción y guarda el `AjusteID` | Nada: es el origen de la solicitud |
| Generar la solicitud | `aplicarConteo.ts` | Después de aplicar, calcular los insumos con stock <= mínimo y crear las solicitudes con ese `AjusteID` |
| Quién entra y qué puede hacer | PIN en cada request, validado contra `Meseros`. Roles por `TipoUsuarioID` en `src/contants/inventario.ts`: cuentan 1, 7 y 8; supervisan 1 y 7 | `puedeSolicitar` para 1 y 7, y `puedeRecibir` para 1, 7 y 8: el operador de sala entra como almacenero |
| Recepción sin ver costos | Captura ciega: quien no supervisa recibe stock y costo en 0 | El mismo criterio: el payload de recepción no lleva costos |
| Dos personas sobre la misma orden | Transiciones con `UPDATE ... WHERE Estado = '<origen>'`; cero filas afectadas significa que otro ganó | El mismo patrón para pasar de Emitida a Recibida |
| Red inestable al cargar | Cola de reintento por producto, con `seq`, en la captura del conteo | Reusarla en la captura de cantidades recibidas |
| Unidad en que se carga | Se cuenta y se muestra en `Productos.Presentacion` | La solicitud, la orden y la recepción usan esa misma unidad |
| Base sin las tablas nuevas | Degradación silenciosa ante error 208 y guardas con `COL_LENGTH` | Si la base no tiene `OrdenesCompra`, el KDS no muestra las pantallas nuevas |

**Decisiones que salen de aquí**

- **Quién crea las tablas.** El KDS crea sus propias tablas `KDS_*` al primer uso, pero `OrdenesCompra` también la escribe el CP desde Restotech. La propuesta es que la cree la migración de Restotech y que el KDS solo la use.
- **Una instalación por sucursal.** Cada KDS apunta a la base de su sucursal por su `.env`, así que solicitud y recepción quedan siempre en la base local.
- **El aviso es del KDS.** Como no se imprime, la sucursal se entera de lo que le llega por la vista Pedidos por llegar, con el número de órdenes pendientes a la vista.
- **Navegación.** `InventarioApp` hoy tiene las vistas lista, captura y revisión. Se agregan solicitud, pedidos por llegar y recepción.

## Pantallas

Son seis pantallas y ningún documento impreso. Las tres de la sucursal se construyen en el proyecto web de inventarios, junto al conteo; las tres del CP se proponen en Restotech de escritorio, porque desde ahí se abren Compras y Traspasos.

| Pantalla | Usuario | Dónde se construye | Contenido | Acciones |
| --- | --- | --- | --- | --- |
| Solicitud de pedido | Supervisor o administrador de la sucursal | Proyecto web de inventarios | Solicitud generada por el conteo, o una manual: insumo, presentación, stock contado, mínimo, máximo, sugerido y solicitado | Revisar, cargar manual, enviar |
| Bandeja de órdenes | CP | Restotech de escritorio (propuesta) | Solicitudes y órdenes de todas las sucursales, leídas por IP: número, sucursal, origen de entrega, estado, fecha estimada, marca de diferencias | Filtrar, abrir, consolidar |
| Consolidado de compra | CP | Restotech de escritorio (propuesta) | Por insumo: requerido por cada sucursal, total, stock del CP, cantidad a comprar y proveedor, elegible entre los del insumo | Definir cantidades, generar una compra por proveedor |
| Orden de compra | CP | Restotech de escritorio (propuesta) | Cabecera (sucursal, origen de entrega, fecha estimada, comentario) y líneas con stock contado, mínimo, máximo, solicitado y confirmado | Editar líneas, emitir, anular |
| Pedidos por llegar | Almacenero | Proyecto web de inventarios | Órdenes emitidas de su sucursal, ordenadas por fecha estimada, con el número de pendientes | Abrir para recibir |
| Recepción | Almacenero | Proyecto web de inventarios | Líneas con presentación, pedido, cantidad de la nota del proveedor y recibido; observaciones | Guardar recepción, que cierra la orden |

La compra y el traspaso no necesitan pantalla nueva: desde el consolidado, el CP abre sus pantallas actuales de Compras y de Traspasos con proveedor, sucursal y cantidades ya cargados.

A estas seis se suman dos de apoyo en Restotech de escritorio, que el diseño daba por hechas: Abastecimiento (modo del módulo, regla de reposición, tipo de abastecimiento y proveedores de cada insumo; en una segunda pestaña, los periodos con sus mínimos y máximos) y Reportes (RF-21).

## Criterios de aceptación

El módulo se da por bueno cuando estos trece casos pasan con el CP y dos sucursales piloto. Los casos CA-1 a CA-5 usan como ejemplo la configuración del cliente que originó el pedido: sus periodos, sus días de conteo, sus insumos de gestión diaria y la regla de reponer hasta el máximo.

| # | Dado | Cuando | Entonces |
| --- | --- | --- | --- |
| CA-1 | Papa tiene para el periodo 1 mínimo 100 y máximo 300, y el conteo del domingo deja más de 100 | Se aplica el conteo | No aparece papa en la solicitud |
| CA-2 | Mismo insumo, el conteo del domingo deja exactamente 100 | Se aplica el conteo | Aparece con cantidad sugerida 200 |
| CA-3 | Mismo insumo, el conteo del domingo deja 80 | Se aplica el conteo | En la base de la sucursal queda una solicitud para el proveedor de la papa con cantidad sugerida 220 |
| CA-4 | Papa tiene para el periodo 2 mínimo 150 y máximo 400, y el conteo del miércoles deja 120 | Se aplica el conteo | Aparece con cantidad sugerida 280, calculada con el periodo 2 |
| CA-5 | Pan está marcado como gestión diaria y su stock está bajo el mínimo | Se aplica cualquier conteo | No aparece en la solicitud |
| CA-6 | Dos sucursales solicitan 220 y 180 de un insumo del que el CP tiene 150 en stock | El CP abre el consolidado | Ve requerido 400, stock del CP 150 y 250 precargado como referencia, que puede cambiar |
| CA-7 | El consolidado tiene insumos de dos proveedores y de cuatro sucursales | El CP genera las compras | Quedan dos compras en la base del CP, una por proveedor |
| CA-8 | El CP confirma 200 bolsas de papa a una sucursal | Emite la orden | La orden aparece en Pedidos por llegar del KDS de esa sucursal, sin costos, y no se imprime |
| CA-9 | El proveedor llega con nota por 200 y entrega 180 | El almacenero registra nota 200, recibido 180 | El sistema exige observación, la orden queda Recibida con diferencias y cerrada, sin saldo pendiente, y el stock no cambia |
| CA-10 | Orden recibida con diferencias | El CP la abre | Ve pedido 200, nota 200, recibido 180 y la observación; el traspaso a esa sucursal se precarga con 180 |
| CA-11 | Compra registrada en el CP | El CP hace el traspaso | El stock de papa de la sucursal sube 180 y la orden queda Ingresada |
| CA-12 | La sucursal pierde conexión con el CP | El almacenero registra una recepción | Se guarda en la base local y el CP la ve al reconectar |
| CA-13 | Un cajero entra al KDS con su PIN | Abre Pedidos por llegar | No puede registrar la recepción |

## Fases de entrega

La fase 1 no depende del control de inventarios, así que puede salir antes y resolver ya el aviso a la sucursal y el contraste al recibir.

1. **Fase 1: solicitud, consolidado, orden y recepción.** Solicitud manual en la sucursal, bandeja y consolidado del CP, compra por proveedor, pedidos por llegar, recepción con diferencias y traspaso. RF-01 a RF-03 y RF-07 a RF-20, más RF-22 a RF-26 del modo un solo local.
2. **Fase 2: solicitud automática.** Solicitudes generadas al aplicar el conteo, con mínimos y máximos por periodo. RF-04 a RF-06 y RF-27 a RF-29, más la pantalla de periodos con sus mínimos y máximos. Para usarla hace falta el control de inventarios en uso y los mínimos y máximos cargados.
3. **Fase 3: reportes.** Reporte de cumplimiento por proveedor (RF-21).

## Cambios decididos durante la implementación

Salieron de las revisiones de código del 27 de noviembre de 2026. Donde difieren del resto de esta spec, mandan estos.

**Reglas de datos que valen para los dos programas**

- **Una línea por producto por orden.** El KDS identifica las líneas por producto en la edición, la recepción y el reemplazo. Restotech lo mantiene: al mover una línea de proveedor, si la orden destino ya tiene ese insumo, las cantidades se suman en una sola línea.
- **Un insumo, un proveedor por consolidado.** Si dos sucursales tienen proveedores principales distintos para el mismo insumo, el consolidado marca la fila y no deja emitir ni comprar hasta que se unifica: doble clic en el proveedor de la fila marcada (pide confirmación) o elegir otro proveedor; las dos cosas mueven las líneas. No se puede pasar una fila a un proveedor cuya compra ya está registrada en ese consolidado.
- **Una orden, un consolidado abierto.** En el centro de producción una orden no se emite si no está en un consolidado; emitirla desde la bandeja toma el consolidado que la cubre. Cambiar el proveedor de un insumo deja la orden destino siempre dentro del mismo consolidado.
- **Reservas contra la repetición.** Registrar la compra y abrir el traspaso reservan primero (`DetallesConsolidadoCompra.CompraID = -1`, `ConsolidadoOrdenes.TraspasoCPID = -1`). Si algo falla después de mover stock, la reserva queda y bloquea el reintento con el aviso "en curso". Destrabarla es manual: verificar en Compras o Traspasos y poner `NULL` por SQL.
- **La compra usa lo recibido.** Para un proveedor directo no se registra mientras alguna de sus órdenes esté sin emitir o sin recibir. Una fila cuya orden se anuló, o cuyo insumo ya no pide nadie, no se compra. El traspaso de una orden exige que todo lo que va a salir tenga su compra registrada.
- **Despacho del centro.** Si la sucursal recibe antes de que el centro despache, el consolidado ofrece despachar con lo recibido; no se puede cerrar la orden sin traspaso.
- **Modo y regla** se guardan en todas las filas de `Configuraciones`, porque el KDS lee la primera.

**Solicitudes en el KDS**

- **Doble envío.** Reenviar una solicitud idéntica del mismo usuario y almacén dentro de los 60 minutos no la duplica. La comparación es contra cada envío anterior, no contra la suma.
- **Edición.** A una solicitud no se le puede agregar un insumo de otro origen de entrega; va en una solicitud nueva. La sucursal puede anular su propia solicitud mientras no fue emitida.
- **Solicitud automática.** Un conteo nuevo reemplaza la sugerencia solo de los insumos que contó: los borra de las solicitudes automáticas pendientes del almacén y anula las que quedan vacías. Los insumos que no contó conservan su sugerencia. Si la generación falla, el ajuste del conteo queda aplicado y se avisa.
- **Recepción.** Los cambios sin guardar se reintentan solos, en fila, hasta vaciarse; salir con cambios pendientes pide confirmación.

**Lo que se agregó**

- Pantalla Abastecimiento en Restotech, con dos pestañas: Insumos (modo, regla, tipo de abastecimiento y proveedores de cada insumo) y Periodos (periodos y sus mínimos y máximos). Un mínimo en 0 dentro de un periodo excluye al insumo en ese periodo; para volver al par único se vacían mínimo y máximo.
- Pantalla Reportes en Restotech. La pestaña de vencidas lista todas las órdenes emitidas que pasaron su fecha estimada, sin mirar el rango de fechas.
- Permisos nuevos en Restotech: emitir, anular y configurar el módulo.
- El esquema se crea también al abrir la bandeja o Abastecimiento, no solo en la migración 497: hay bases que ya pasaron por las versiones 497 a 499 con compilaciones anteriores y se saltean ese bloque.

**Límites conocidos**

- Nada se vio en pantalla: los formularios de Restotech se probaron cargando datos sin mostrarlos, y las pantallas del KDS por sus rutas.
- El módulo entra solo por el menú `frmAdministrativos2025`.
- Con una sucursal sin conexión, el consolidado no deja emitir, comprar ni cambiar proveedores hasta que responda.
- **Sin resolver, necesita decisión del dueño: insumo de despacho en una sucursal y de proveedor directo en otra.** La fila del consolidado no se marca, las órdenes se emiten, y lo que entrega el proveedor directo queda sin poder comprarse ni traspasarse desde el módulo si el proveedor de la fila es otro. No sale stock de más; la orden queda recibida y sin cierre. Falta definir qué significa el proveedor de la fila en ese caso y cómo se compra.
- **Sin resolver: fila que ya no se puede unificar.** Si la línea de otro proveedor está en una orden ya emitida o recibida, la fila sigue marcada y frena las compras de todo el consolidado. Salida actual: anular esa orden si todavía está emitida. Con la regla de unificar antes de emitir es difícil llegar a este estado.
- **Sin verificar en pantalla: el doble clic para unificar.** La grilla del consolidado entra en edición con el primer clic y es probable que el desplegable de proveedor se quede con el segundo, así que el doble clic no llegaría a dispararse. Mientras no se confirme o se cambie por un botón, se unifica eligiendo en la fila un proveedor distinto del que muestra (y volviendo al original si era ese el que se quería).
- Un insumo creado en el centro después de consolidar, o agregado por la sucursal a una solicitud ya consolidada, se compra por lo recibido pero no queda anotado fila por fila; su traspaso se habilita cuando el proveedor de la orden tiene compra registrada.
- El consolidado pasa a Cerrado cuando todas sus órdenes terminaron, aunque el centro no haya registrado su propia compra de reposición; esa compra se carga por Compras.
- La captura del conteo del KDS (`CapturaConteo.tsx`) conserva su cola de reintento anterior, que deja de reintentar después del primer intento fallido. No se tocó.

## Preguntas abiertas

No quedan puntos sin definir. Las preguntas al cliente se cerraron el 27 de noviembre de 2026; la última fue la regla de reposición, que para él es completar hasta el máximo.
