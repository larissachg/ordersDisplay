// Sanidad de la logica pura de ordenes de compra. Correr con: npx -y tsx scripts/test-ordenesCompra.ts
// No hay test runner en el repo; cubre sugerido, periodos, separacion por origen, validacion y recepcion.
import {
  calcularSugerido,
  evaluarRecepcion,
  mismasLineas,
  periodoQueSigue,
  separarPorOrigen,
  validarLineasSolicitud
} from '../src/utils/ordenesCompra'
import {
  moduloOrdenesActivo,
  puedeRecibir,
  puedeSolicitar,
  veValoresDeStock
} from '../src/contants/ordenesCompra'
import {
  AbastecimientoProducto,
  LineaRecepcion,
  PeriodoAbastecimiento
} from '../src/interfaces/OrdenesCompra'

let fallas = 0
const check = (nombre: string, cond: boolean) => {
  if (!cond) {
    fallas++
    console.error(`FALLA: ${nombre}`)
  } else console.log(`ok: ${nombre}`)
}

// calcularSugerido
check('CA-1 stock sobre minimo no entra', calcularSugerido(101, 100, 300, 1) === null)
check('CA-2 stock igual al minimo', calcularSugerido(100, 100, 300, 1) === 200)
check('CA-3 stock bajo minimo', calcularSugerido(80, 100, 300, 1) === 220)
check('CA-4 hasta el maximo', calcularSugerido(120, 150, 400, 1) === 280)
check('CA-17 regla 1', calcularSugerido(40, 50, 120, 1) === 80)
check('CA-18 regla 2', calcularSugerido(40, 50, 120, 2) === 10)
check('stock negativo', calcularSugerido(-5, 100, 300, 1) === 305)
check('minimo 0 no entra', calcularSugerido(0, 0, 300, 1) === null)
check('minimo null no entra', calcularSugerido(0, null, 300, 1) === null)
check('regla 2 en el minimo da 0 -> null', calcularSugerido(100, 100, 300, 2) === null)
check('maximo null usa minimo', calcularSugerido(40, 50, null, 1) === 10)
check('maximo menor que minimo usa minimo', calcularSugerido(40, 50, 30, 1) === 10)
check('decimales exactos', calcularSugerido(0.1, 0.3, 0.6, 1) === 0.5)

// periodoQueSigue
const p = (periodoId: number, dias: string): PeriodoAbastecimiento => ({
  periodoId,
  nombre: `P${periodoId}`,
  dias
})
const dos = [p(1, '1234'), p(2, '567')]
check('dia 7 da P1', periodoQueSigue(dos, 7)?.periodoId === 1)
check('CA-4 dia 3 da P2', periodoQueSigue(dos, 3)?.periodoId === 2)
check('dia 4 da P2', periodoQueSigue(dos, 4)?.periodoId === 2)
const tres = [p(1, '12'), p(2, '34'), p(3, '567')]
check('CA-19 dia 6 da el de 12', periodoQueSigue(tres, 6)?.periodoId === 1)
check('un solo periodo se devuelve', periodoQueSigue([p(5, '1234567')], 3)?.periodoId === 5)
const huecos = [p(1, '123'), p(2, '56')]
check('dia 4 sin periodo da el de 56', periodoQueSigue(huecos, 4)?.periodoId === 2)
check('dia 7 sin periodo da el de 123', periodoQueSigue(huecos, 7)?.periodoId === 1)
check('lista vacia da null', periodoQueSigue([], 3) === null)

// separarPorOrigen
const abast = new Map<number, AbastecimientoProducto>([
  [1, { tipoAbastecimiento: 0, proveedorPrincipalId: null }],
  [2, { tipoAbastecimiento: 1, proveedorPrincipalId: 9 }],
  [3, { tipoAbastecimiento: 3, proveedorPrincipalId: 9 }],
  [4, { tipoAbastecimiento: 2, proveedorPrincipalId: 9 }],
  [5, { tipoAbastecimiento: 2, proveedorPrincipalId: null }],
  [6, { tipoAbastecimiento: 2, proveedorPrincipalId: 4 }]
])
const grupos = separarPorOrigen(
  [1, 2, 3, 4, 5].map((productoId) => ({ productoId, cantidad: 1 })),
  abast
)
check('cinco lineas dan dos grupos', grupos.length === 2)
check(
  'grupo null primero con cuatro lineas',
  grupos[0]?.proveedorId === null && grupos[0]?.lineas.length === 4
)
check(
  'grupo 9 con una linea',
  grupos[1]?.proveedorId === 9 &&
    grupos[1]?.lineas.length === 1 &&
    grupos[1]?.lineas[0].productoId === 4
)
const dosProv = separarPorOrigen(
  [
    { productoId: 4, cantidad: 2 },
    { productoId: 6, cantidad: 3 }
  ],
  abast
)
check(
  'proveedores en orden 4, 9',
  dosProv.length === 2 && dosProv[0].proveedorId === 4 && dosProv[1].proveedorId === 9
)
check('sin entrada en el mapa va a null', separarPorOrigen([{ productoId: 99, cantidad: 1 }], abast)[0]?.proveedorId === null)
check('lista vacia da []', separarPorOrigen([], abast).length === 0)

// mismasLineas
const a = [
  { productoId: 1, cantidad: 2 },
  { productoId: 2, cantidad: 3.5 }
]
check('mismo contenido en otro orden', mismasLineas(a, [a[1], a[0]]))
check(
  'cantidad distinta',
  !mismasLineas(a, [
    { productoId: 1, cantidad: 2 },
    { productoId: 2, cantidad: 3 }
  ])
)
check(
  'producto distinto',
  !mismasLineas(a, [
    { productoId: 1, cantidad: 2 },
    { productoId: 3, cantidad: 3.5 }
  ])
)

check(
  'b con producto repetido y mismo largo',
  !mismasLineas(
    [
      { productoId: 1, cantidad: 2 },
      { productoId: 3, cantidad: 1 },
      { productoId: 4, cantidad: 5 }
    ],
    [
      { productoId: 1, cantidad: 2 },
      { productoId: 1, cantidad: 2 },
      { productoId: 3, cantidad: 1 }
    ]
  )
)

// validarLineasSolicitud
check('rechaza cantidad que redondea a 0', !validarLineasSolicitud([{ productoId: 3, cantidad: 0.0004 }]).ok)
check('rechaza []', !validarLineasSolicitud([]).ok)
check('rechaza cantidad 0', !validarLineasSolicitud([{ productoId: 1, cantidad: 0 }]).ok)
check('rechaza cantidad negativa', !validarLineasSolicitud([{ productoId: 1, cantidad: -2 }]).ok)
check(
  'rechaza productoId repetido',
  !validarLineasSolicitud([
    { productoId: 1, cantidad: 1 },
    { productoId: 1, cantidad: 2 }
  ]).ok
)
check('rechaza cantidad NaN', !validarLineasSolicitud([{ productoId: 1, cantidad: NaN }]).ok)
check('rechaza algo que no es arreglo', !validarLineasSolicitud({ productoId: 1, cantidad: 1 }).ok)
const valida = validarLineasSolicitud([{ productoId: 3, cantidad: 1.23456 }])
check(
  'acepta y redondea a 1.235',
  valida.ok && valida.lineas.length === 1 && valida.lineas[0].cantidad === 1.235
)

// evaluarRecepcion
const linea = (recibida: number | null, observacion = '', pedida = 200): LineaRecepcion => ({
  productoId: 10,
  pedida,
  recibida,
  observacion
})
const igual = evaluarRecepcion([linea(200), { ...linea(5, '', 5), productoId: 11 }], '')
check('todo igual da ok sin diferencias', igual.ok && !igual.conDiferencias)
const ca9 = evaluarRecepcion([linea(180)], '')
check(
  'CA-9 diferencia sin observacion',
  !ca9.ok && ca9.sinObservacion.length === 1 && ca9.sinObservacion[0] === 10
)
const conObsLinea = evaluarRecepcion([linea(180, 'faltaron 20')], '')
check('observacion en la linea da ok', conObsLinea.ok && conObsLinea.conDiferencias)
const conObsGeneral = evaluarRecepcion([linea(180)], 'llego incompleto')
check(
  'observacion general da ok',
  conObsGeneral.ok && conObsGeneral.conDiferencias && conObsGeneral.sinObservacion.length === 0
)
const nula = evaluarRecepcion([linea(null)], '')
check(
  'recibida null se completa con pedida',
  nula.ok && !nula.conDiferencias && nula.finales[0].recibida === 200
)
const todoCero = evaluarRecepcion([linea(0), { ...linea(0, '', 5), productoId: 11 }], 'no llego nada')
check('todo en 0 con observacion general', todoCero.ok && todoCero.conDiferencias)
const demas = evaluarRecepcion([linea(210, 'vino de mas')], '')
check('recibido de mas con observacion', demas.ok && demas.conDiferencias)
check('negativo da ok falso', !evaluarRecepcion([linea(-1, 'x')], 'x').ok)
const casi = evaluarRecepcion([linea(199.9997)], '')
check('199.9997 no es diferencia', casi.ok && !casi.conDiferencias)

// Roles
check('puedeSolicitar(3, 1)', puedeSolicitar(3, 1))
check('puedeSolicitar(3, 2) falso', !puedeSolicitar(3, 2))
check('puedeSolicitar(7, 2)', puedeSolicitar(7, 2))
check('puedeSolicitar(1, 0) falso', !puedeSolicitar(1, 0))
check('CA-13 puedeRecibir(8)', puedeRecibir(8))
check('CA-13 puedeRecibir(3) falso', !puedeRecibir(3))
check('veValoresDeStock 1 y 7 si, 8 no', veValoresDeStock(1) && veValoresDeStock(7) && !veValoresDeStock(8))
check(
  'moduloOrdenesActivo solo 1 y 2',
  !moduloOrdenesActivo(0) &&
    moduloOrdenesActivo(1) &&
    moduloOrdenesActivo(2) &&
    !moduloOrdenesActivo(3)
)

if (fallas > 0) {
  console.error(`${fallas} fallas`)
  process.exit(1)
}
console.log('sanidad OK')
