// Tipos del modulo de ordenes de compra (spec 2026-11-27). Las tablas las crea Restotech.

// 0 apagado, 1 un solo local, 2 sucursal, 3 CP
export type ModoOrdenes = 0 | 1 | 2 | 3

export type EstadoOrden =
  | 'Solicitada'
  | 'Atendida'
  | 'Emitida'
  | 'Recibida'
  | 'Ingresada'
  | 'Anulada'

// regla: 1 hasta el maximo, 2 hasta el minimo
export interface ConfigOrdenes {
  modo: ModoOrdenes
  regla: 1 | 2
}

export interface LineaSolicitud {
  productoId: number
  cantidad: number
}

// tipoAbastecimiento: 0 sin definir, 1 lo despacha el CP, 2 proveedor directo, 3 gestion diaria
export interface AbastecimientoProducto {
  tipoAbastecimiento: number
  proveedorPrincipalId: number | null
}

export interface GrupoOrigen {
  proveedorId: number | null
  lineas: LineaSolicitud[]
}

export interface PeriodoAbastecimiento {
  periodoId: number
  nombre: string
  dias: string // '1234', lunes = 1
}

export interface ProductoSolicitable {
  productoId: number
  nombre: string
  codigo: string
  presentacion: string
  stock: number | null
}

export interface OrdenResumen {
  ordenId: number
  nro: number | null
  estado: EstadoOrden
  proveedorId: number | null
  proveedor: string // '' cuando no hay proveedor directo
  almacenId: number
  almacen: string
  fechaSolicitud: string
  fechaEntregaEstimada: string | null
  solicitadaPor: string // 'Conteo' cuando la genero un conteo
  cantidadLineas: number
  comentarios: string
}

export interface LineaOrden {
  detalleId: number
  productoId: number
  nombre: string
  presentacion: string
  stockContado: number | null
  minimo: number | null
  maximo: number | null
  sugerida: number | null
  solicitada: number
  pedida: number | null
  notaProveedor: number | null
  recibida: number | null
  observacion: string
}

export interface OrdenCompleta {
  orden: OrdenResumen
  observacionRecepcion: string
  recibidaPorId: number | null
  lineas: LineaOrden[]
}

export interface ResultadoOrden {
  ok: boolean
  mensaje: string
  ordenIds?: number[]
  duplicada?: boolean
  conDiferencias?: boolean // solo al cerrar una recepcion
}

export interface LineaRecepcion {
  productoId: number
  pedida: number
  recibida: number | null
  observacion: string
}

export interface EvaluacionRecepcion {
  ok: boolean
  conDiferencias: boolean
  sinObservacion: number[] // productoId de lineas con diferencia y sin observacion
  finales: { productoId: number; recibida: number }[] // recibida null se completa con pedida
}
