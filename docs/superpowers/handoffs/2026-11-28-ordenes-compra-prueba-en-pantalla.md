# Órdenes de compra: hand-off para la prueba en pantalla

28 de noviembre de 2026. La misma copia de este archivo está en Restotech y en ordersDisplay.

El módulo está implementado y subido en Restotech y en el KDS, apagado para todos los clientes. Lo único que falta es verlo en pantalla: nada de lo de abajo se probó con una persona delante.

## Estado

Los dos repos están subidos a `master` y el módulo no cambia nada para ningún cliente mientras siga apagado.

| Repo | Commit | Qué trae |
| --- | --- | --- |
| Restotech | `1026ce0` | Bandeja, consolidado, orden, compra, traspaso, Abastecimiento, reportes y la migración 497 |
| ordersDisplay (KDS) | `ece8d72` | Solicitar, Por llegar, Recepción y la solicitud automática al aplicar un conteo |

- **Apagado por dos llaves:** `gOrdenesCompraHabilitado = False` en `SistemaControlBoliche\PropiedadesGenerales.vb`, y `Configuraciones.ModoOrdenesCompra` en 0 en cada base.
- **Solo SQL Server.** Con una base Access o MySQL el botón del menú no aparece.
- **Probado sin pantalla:** 314 comprobaciones de punta a punta en Restotech y 122 en el KDS, contra bases de descarte. Los formularios se probaron cargando datos sin mostrarlos.
- **Documentos:** la spec está en `docs/superpowers/specs/2026-11-27-ordenes-compra-design.md` de los dos repos. Su sección "Cambios decididos durante la implementación" dice qué quedó distinto del diseño original.

## Preparación

La prueba escribe compras, traspasos y stock: usá copias de bases, no una que te importe conservar.

**Restotech**

- [ ] En `ConfigToptech\configuration.vb`, dejar activo un cliente con SQL Server (`gMODO_ACCESS = 0`) apuntando a la copia.
- [ ] En `SistemaControlBoliche\PropiedadesGenerales.vb`, poner `gOrdenesCompraHabilitado = True`. No commitear ese cambio.
- [ ] Compilar y correr desde Visual Studio (abierto con `devenv /noscale`).
- [ ] Entrar con un usuario Administrador y abrir el menú administrativo: en el grupo de Compras tiene que aparecer el botón **Órdenes de compra**.
- [ ] Abrir la bandeja. La primera vez crea las tablas del módulo; si no puede, lo dice abajo en rojo.
- [ ] Botón **Abastecimiento**: elegir el Modo (se guarda al cambiar el combo) y la Reposición.
- [ ] En la pestaña Insumos, preparar tres insumos: dos con tipo "Proveedor directo" y un proveedor agregado, y uno con "Lo despacha el CP".

**KDS**

- [ ] En `.env`, `DB_DATABASE` apuntando a la misma base (un solo local) o a la base de la sucursal.
- [ ] `npm run dev` y abrir `http://localhost:3000/inventario`. Se entra con el código del usuario del POS.
- [ ] Con el modo en 1 o 2 aparecen las pestañas Conteos, Solicitar y Por llegar. Con el modo en 0 se ve igual que antes.

**Qué base usa cada prueba**

| Prueba | Bases | Modo |
| --- | --- | --- |
| 1, un solo local | Una sola, compartida por Restotech y el KDS | Un solo local |
| 2, centro con sucursal | Dos: la del centro (Restotech) y la de la sucursal (KDS) | Centro de producción en una, Sucursal en la otra |

Para la prueba 2, en la base del centro tiene que existir un almacén externo con los datos de conexión de la base de la sucursal (IP o instancia, nombre de la base en Descripción, usuario y clave). Los insumos, los proveedores y los almacenes se cruzan por nombre: tienen que llamarse igual en las dos bases. Las tablas del módulo en la base de la sucursal se crean abriendo la bandeja de Restotech contra esa base una vez.

## Prueba 1: un solo local

Es el recorrido más corto y no necesita conexión entre bases: conviene empezar por acá. Modo "Un solo local".

- [ ] **KDS, Solicitar.** Con un usuario cualquiera: "+ Nueva solicitud", un insumo, cantidad 10, "Enviar solicitud". Tiene que avisar "Solicitud enviada" y aparecer en la lista.
- [ ] **KDS, segundo usuario.** Otro usuario pide 5 del mismo insumo. Cada uno ve solo las suyas; un administrador o supervisor ve todas.
- [ ] **KDS, reenvío.** Cargar otra vez exactamente lo mismo: tiene que decir "Ya estaba enviada" y no duplicar.
- [ ] **Restotech, bandeja.** "Actualizar": aparecen las dos solicitudes. Tildarlas y "Consolidar".
- [ ] **Consolidado.** Una fila para el insumo con requerido 15, el stock del local y "A comprar" igual a 15 menos el stock. Elegir el proveedor en la fila.
- [ ] **Emitir.** En "Emitir órdenes": almacén de ingreso, fecha estimada, comentario y "Emitir". Queda una sola orden emitida para el proveedor y las dos solicitudes pasan a Atendida.
- [ ] **KDS, Por llegar.** La pestaña muestra el contador en 1. Abrir la orden con un almacenero.
- [ ] **KDS, Recepción con diferencia.** Tocar la línea, recibido 9, y "Guardar recepción" sin observación: no tiene que dejar. Con observación cierra y la orden sale de la lista.
- [ ] **KDS, cajero.** Un cajero abre una orden por llegar y la ve en solo lectura, sin poder cargar.
- [ ] **Restotech, Registrar compra.** En el consolidado, "Registrar compra", elegir el proveedor y el almacén. Se abre la compra ya cargada con 9 para completar costos y comprobante.
- [ ] **Resultado.** El stock del insumo subió 9, la orden quedó Ingresada y no se generó ningún traspaso.
- [ ] **Repetición.** Volver a tocar "Registrar compra" para ese proveedor: tiene que decir que ya está registrada.

## Prueba 2: centro de producción con una sucursal

Es el caso del cliente que pidió el módulo y el único que mueve stock entre dos bases. Restotech contra la base del centro, KDS contra la de la sucursal.

- [ ] **KDS sucursal, Solicitar.** Con un administrador o supervisor, una solicitud con un insumo de proveedor directo (220) y uno que despacha el centro (30). Tiene que partirse en dos solicitudes: una del proveedor y otra "Sin proveedor directo".
- [ ] **Restotech centro, bandeja.** "Actualizar": aparecen las dos, con el nombre de la sucursal. Si la sucursal no conecta, la nombra abajo y no se cuelga.
- [ ] **Consolidar.** Tildar las dos y "Consolidar". La grilla muestra una columna por sucursal, el total, el stock del centro y "A comprar" igual al total menos ese stock.
- [ ] **Fila en ámbar.** Si un insumo aparece marcado por tener proveedores distintos entre sucursales, unificarlo antes de seguir (ver "Qué mirar con atención").
- [ ] **Orden.** Doble clic en una orden del panel "Órdenes cubiertas": cambiar "Confirmado" a 200, poner fecha estimada y comentario, "Guardar".
- [ ] **Emitir todas.** Cada orden recibe su número y ya no se puede editar.
- [ ] **KDS sucursal, Por llegar.** Aparecen las dos órdenes, la del proveedor y la de "Despacho del centro", con la fecha y el comentario, sin costos.
- [ ] **KDS, Recepción de la directa.** Nota del proveedor 200, recibido 180, observación, "Guardar recepción". El stock de la sucursal todavía no cambia.
- [ ] **Restotech, diferencias.** En el consolidado la orden figura Recibida con diferencias. Al abrirla se ven pedido 200, nota 200, recibido 180 y la observación.
- [ ] **Registrar compra.** Para ese proveedor: la compra se crea en el centro con 180, lo recibido, y el stock del centro sube 180.
- [ ] **Traspasar.** Seleccionar la orden y "Traspasar": se abre Traspasos con los almacenes bloqueados y 180 cargado. "Guardar".
- [ ] **Resultado.** El stock del centro baja 180, el de la sucursal sube 180 y la orden queda Ingresada.
- [ ] **Despacho del centro.** Seleccionar la orden sin proveedor: el botón pasa a "Despachar". Traspasa lo confirmado; después se recibe en el KDS y se marca ingresada.
- [ ] **Cierre.** Con todas las órdenes terminadas el consolidado pasa a Cerrado.
- [ ] **Repeticiones.** Volver a traspasar la misma orden y volver a registrar la misma compra: ninguna de las dos tiene que ofrecerse.

## Prueba 3: solicitud automática, periodos y reportes

Son las piezas que cuelgan del recorrido principal; se prueban en cualquiera de los dos modos.

**Solicitud automática desde el conteo (KDS)**

- [ ] Elegir un insumo con mínimo y máximo cargados y con proveedor o tipo de abastecimiento definido.
- [ ] En Conteos, crear un conteo, contar ese insumo por debajo del mínimo y aplicarlo. Tiene que avisar "Se generó 1 solicitud de pedido".
- [ ] En Solicitar aparece la solicitud con lo sugerido: máximo menos lo contado si la Reposición es "hasta el máximo", mínimo menos lo contado si es "hasta el mínimo".
- [ ] Contar otro insumo por encima de su mínimo y aplicar: no tiene que generar nada.
- [ ] Repetir el conteo del primer insumo con otro valor: la sugerencia de ese insumo se reemplaza, y la de los insumos que no se contaron queda como estaba.

**Periodos (Restotech, Abastecimiento, pestaña Periodos)**

- [ ] "Agregar" un periodo, marcarle los días y cargar mínimo y máximo de un insumo con decimales (escribir `12,5`). "Guardar" y reabrir: los valores siguen ahí.
- [ ] Aplicar un conteo en el KDS: la sugerencia usa el par del periodo que sigue al de hoy, no el par único del insumo.
- [ ] Poner el mínimo en 0 dentro del periodo: ese insumo deja de sugerirse en ese periodo.
- [ ] "Quitar" el periodo y confirmar que vuelve a usarse el par único.

**Reportes y permisos (Restotech)**

- [ ] "Reportes", pestaña "Diferencias por proveedor": aparece la recepción con diferencia de las pruebas anteriores. Probar el tilde "Solo con diferencias".
- [ ] Pestaña "Vencidas": emitir una orden con fecha estimada de ayer y verla listada.
- [ ] "Anular" una orden emitida: pide motivo, y en el KDS desaparece de Por llegar.
- [ ] Entrar con un usuario sin permiso de emitir, de anular o de configurar: no tiene que poder hacer ninguna de las tres cosas.

**Que apagado siga igual**

- [ ] Con `gOrdenesCompraHabilitado = False`: el botón no aparece y Compras y Traspasos funcionan como siempre.
- [ ] Con el modo en 0: `/inventario` se ve como antes, sin pestañas, y aplicar un conteo no genera solicitudes.

## Qué mirar con atención

Estos puntos son los que las pruebas sin pantalla no pueden contestar; si algo va a fallar, lo más probable es que sea acá.

| Dónde | Qué mirar | Por qué |
| --- | --- | --- |
| Menú administrativo | Que el botón "Órdenes de compra" entre en el grupo de Compras sin cortarse ni tapar otro | El grupo tiene ancho fijo y gana un botón de 140 px |
| Menú administrativo, diseñador | No guardar `frmAdministrativos2025` en el diseñador durante la prueba | El botón reusa la imagen de Compras; al guardar, el diseñador la copia al `.resx` |
| Consolidado, fila en ámbar | Si el doble clic sobre el proveedor unifica | Es probable que no dispare. Alternativa: elegir en la fila otro proveedor y volver al que querías |
| Grillas de cantidades | Escribir `12,5`, `12.5` y `1.000` | `12.5` se toma como 12,5 y `1.000` se lee como 1 |
| Traspasos abierto desde una orden | Almacenes bloqueados, cantidades cargadas y el saldo que muestra cada fila | La precarga se escribió sobre un formulario viejo, sin verlo |
| Avisos y preguntas | Que todos salgan con el diálogo del tema, incluido el motivo de anulación | Ninguno se vio |
| Tema claro y oscuro | Abrir las cinco pantallas en los dos temas | Colores y contrastes sin revisar |
| Bandeja con una sucursal caída | Que la nombre abajo y siga mostrando las demás | Con una sucursal sin conexión el consolidado no deja emitir, comprar ni cambiar proveedores |
| KDS, pestañas | El contador de Por llegar y el cambio entre Conteos, Solicitar y Por llegar | Nunca se abrieron en un navegador |
| KDS, Recepción sin red | Cortar la red, cargar una línea, volver a conectar: tiene que guardarse sola | La cola de reintento se probó solo por código |
| KDS, salir con cambios | Salir de una recepción con algo sin guardar: tiene que preguntar | Idem |

## Problemas conocidos y decisiones pendientes

Hay cinco decisiones del dueño abiertas; ninguna impide probar, pero las dos primeras pueden aparecer durante la prueba 2.

| Tema | Qué pasa hoy | Qué falta decidir |
| --- | --- | --- |
| Insumo que una sucursal recibe por despacho y otra por proveedor directo | La fila no se marca y las órdenes se emiten. Lo que entrega el proveedor directo queda recibido, sin poder comprarse ni traspasarse desde el módulo. No sale stock de más | Qué significa el proveedor de la fila en ese caso y cómo se compra |
| Fila que ya no se puede unificar | Si la línea del otro proveedor está en una orden ya emitida o recibida, la fila sigue marcada y frena todas las compras del consolidado. Salida: anular esa orden si sigue emitida | Si hace falta una salida mejor, o alcanza con la regla de unificar antes de emitir |
| Unificar proveedor | Doble clic sobre el proveedor de la fila marcada, que probablemente no dispare | Propuesta: un botón "Unificar" |
| Compra o traspaso "en curso" | Si algo falla después de reservar, el reintento queda bloqueado y solo se destraba por SQL (ver la sección siguiente) | Si hace falta una opción en pantalla para liberarlo |
| Pestaña "Vencidas" | Lista todas las órdenes emitidas pasadas de fecha, sin mirar el rango | Si tiene que respetar el rango |

Dos cosas más que se encontraron y no se tocaron, porque son anteriores al módulo:

- La captura del conteo del KDS (`CapturaConteo.tsx`) deja de reintentar después del primer intento fallido sin red.
- En el KDS, `package-lock.json` no coincide con `package.json` por `@zxing/browser`; si `npm run dev` falla por ese paquete, hay que correr `npm install`.

Límites que son parte del diseño: el módulo entra solo por el menú administrativo, y el consolidado pasa a Cerrado cuando terminan sus órdenes aunque el centro no haya registrado su propia compra de reposición (esa se carga por Compras).

## Si algo falla

Con cinco datos alcanza para arreglarlo sin repreguntar: la pantalla, el paso de esta lista, el texto exacto del aviso, el número de orden o de consolidado, y contra qué base se estaba (centro o sucursal).

**Consultas para mirar el estado** (solo lectura, valen en cualquiera de las bases)

```sql
-- Modo y regla de la base
SELECT ModoOrdenesCompra, ReposicionOrdenesCompra FROM Configuraciones;

-- Ultimas ordenes y en que quedaron
SELECT TOP 20 OrdenCompraID, Nro, Estado, ProveedorID, AlmacenID, AjusteID,
       ConsolidadoCPID, TraspasoID, ConDiferencias, FechaSolicitud
FROM OrdenesCompra ORDER BY OrdenCompraID DESC;

-- Lineas de una orden: solicitado, confirmado, nota del proveedor, recibido
SELECT ProductoID, CantidadSolicitada, CantidadPedida, CantidadNotaProveedor,
       CantidadRecibida, ObservacionRecepcion
FROM DetallesOrdenCompra WHERE OrdenCompraID = 0; -- poner el ID

-- Filas de un consolidado y su compra
SELECT ProductoID, ProveedorID, RequeridoTotal, StockCP, CantidadAComprar, CompraID
FROM DetallesConsolidadoCompra WHERE ConsolidadoCompraID = 0; -- poner el ID

-- Reservas colgadas ("en curso")
SELECT 'compra' AS Tipo, DetalleConsolidadoCompraID AS ID, ConsolidadoCompraID
FROM DetallesConsolidadoCompra WHERE CompraID = -1
UNION ALL
SELECT 'traspaso', ConsolidadoOrdenID, ConsolidadoCompraID
FROM ConsolidadoOrdenes WHERE TraspasoCPID = -1;
```

**Destrabar un "en curso".** Primero mirar en Compras o en Traspasos si el movimiento llegó a crearse. Si no se creó, poner en `NULL` el `CompraID` o el `TraspasoCPID` de esa fila. Si se creó, no liberar: hay que enlazarlo a mano.

**Los estados**, tal como se guardan: de la orden, `Solicitada`, `Atendida`, `Emitida`, `Recibida`, `Ingresada`, `Anulada`; del consolidado, `Abierto`, `Comprado`, `Cerrado`.

**Dónde está el detalle**

- Spec, en los dos repos: `docs/superpowers/specs/2026-11-27-ordenes-compra-design.md`.
- Planes, con la lista de lo no visto en pantalla al final de cada uno: `docs/superpowers/plans/2026-11-27-ordenes-compra-restotech.md` y `docs/superpowers/plans/2026-11-27-ordenes-compra-kds.md`.
- Registro de decisiones y reportes por tarea, solo en la máquina de desarrollo (git los ignora): `.superpowers/sdd/2026-11-27-ordenes-compra-restotech/progress.md` y su par `-kds` en ordersDisplay.
