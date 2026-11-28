'use client'

import { useCallback, useEffect, useRef, useState } from 'react'
import { LogOut } from 'lucide-react'
import { PinGate } from './PinGate'
import { ListaConteos } from './ListaConteos'
import { NuevoConteoSheet } from './NuevoConteoSheet'
import { CapturaConteo } from './CapturaConteo'
import { RevisionConteo } from './RevisionConteo'
import { PestanaInventario, PestanasInventario } from './PestanasInventario'
import { ListaSolicitudes } from './ListaSolicitudes'
import { SolicitudPedido } from './SolicitudPedido'
import { PedidosPorLlegar } from './PedidosPorLlegar'
import { RecepcionOrden } from './RecepcionOrden'
import { SesionInventario } from '@/interfaces/Inventario'
import { ModoOrdenes } from '@/interfaces/OrdenesCompra'
import { puedeContar, puedeVerDiferencias } from '@/contants/inventario'
import { moduloOrdenesActivo, puedeSolicitar } from '@/contants/ordenesCompra'

const INACTIVIDAD_MS = 10 * 60 * 1000

type Vista =
  | { tipo: 'lista' }
  | { tipo: 'captura'; conteoId: number }
  | { tipo: 'revision'; conteoId: number }
  | { tipo: 'solicitudes' }
  | { tipo: 'solicitud'; ordenId: number | null; almacenId: number }
  | { tipo: 'porLlegar' }
  | { tipo: 'recepcion'; ordenId: number }

interface ResumenOrdenes {
  modo: ModoOrdenes
  porLlegar: number
}

const VISTAS_CON_PESTANAS: string[] = ['lista', 'solicitudes', 'porLlegar']

// Conteos: quien cuenta (1/7/8) o supervisa (1/7)
const veConteos = (sesion: SesionInventario) =>
  puedeContar(sesion.tipoUsuarioId) || puedeVerDiferencias(sesion.tipoUsuarioId)

export const InventarioApp = () => {
  // PIN y sesion SOLO en memoria: refresh o 10 min de inactividad = re-login.
  const [pin, setPin] = useState<string | null>(null)
  const [sesion, setSesion] = useState<SesionInventario | null>(null)
  const [vista, setVista] = useState<Vista>({ tipo: 'lista' })
  // null mientras no llego el resumen de pedidos; si falla, modo 0
  const [resumen, setResumen] = useState<ResumenOrdenes | null>(null)
  // Sube con "Reintentar" para volver a pedir el resumen
  const [intentoResumen, setIntentoResumen] = useState(0)
  const timerRef = useRef<ReturnType<typeof setTimeout> | null>(null)

  const cerrarSesion = useCallback(() => {
    setPin(null)
    setSesion(null)
    setResumen(null)
    setVista({ tipo: 'lista' })
  }, [])

  // Se repide al volver a una vista con pestanas: mantiene al dia el globo de Por llegar
  const enVistaConPestanas = VISTAS_CON_PESTANAS.includes(vista.tipo)
  useEffect(() => {
    if (pin === null || !enVistaConPestanas) return
    let vigente = true
    fetch('/api/inventario/ordenes/resumen', { headers: { 'x-kds-pin': pin } })
      .then((r) => (r.ok ? r.json() : Promise.reject()))
      .then((data) => {
        const modo = Number(data.modo)
        if (vigente) {
          setResumen({
            modo: moduloOrdenesActivo(modo) ? (modo as ModoOrdenes) : 0,
            porLlegar: Number(data.porLlegar) || 0
          })
        }
      })
      .catch(() => {
        if (vigente) setResumen((prev) => prev ?? { modo: 0, porLlegar: 0 })
      })
    return () => {
      vigente = false
    }
  }, [pin, enVistaConPestanas, intentoResumen])

  const reintentarResumen = useCallback(() => {
    setResumen(null)
    setIntentoResumen((n) => n + 1)
  }, [])

  // Quien no cuenta nunca monta ListaConteos (su API le daria 403): arranca en Solicitar
  // si puede, si no en Por llegar
  useEffect(() => {
    if (sesion === null || resumen === null || veConteos(sesion) || vista.tipo !== 'lista') return
    if (!moduloOrdenesActivo(resumen.modo)) return
    setVista(
      puedeSolicitar(sesion.tipoUsuarioId, resumen.modo) ? { tipo: 'solicitudes' } : { tipo: 'porLlegar' }
    )
  }, [sesion, resumen, vista.tipo])

  const tocarActividad = useCallback(() => {
    if (timerRef.current) clearTimeout(timerRef.current)
    timerRef.current = setTimeout(cerrarSesion, INACTIVIDAD_MS)
  }, [cerrarSesion])

  useEffect(() => {
    if (pin === null) return
    tocarActividad()
    return () => {
      if (timerRef.current) clearTimeout(timerRef.current)
    }
  }, [pin, tocarActividad])

  // Altura fija (h-dvh, no min-h): con min-h el contenedor crece con la lista y
  // las barras de accion ancladas abajo terminan fuera de pantalla. Asi el scroll
  // pasa dentro de cada vista y esas barras quedan siempre visibles.
  return (
    <div
      className='mx-auto flex h-dvh w-full max-w-md flex-col overflow-hidden bg-[#eef0f1]'
      onPointerDown={tocarActividad}
      onKeyDown={tocarActividad}
    >
      <header className='flex items-center justify-between gap-3 bg-[#626e78] px-4 py-2 text-white'>
        <h1 className='text-lg font-bold uppercase leading-none tracking-wide'>Inventario</h1>
        {sesion && (
          <button
            onClick={cerrarSesion}
            aria-label={`Salir de la sesión de ${sesion.nombre}`}
            className='flex items-center gap-1.5 rounded-full bg-white/15 py-1.5 pl-3 pr-2.5 text-[13px] font-bold'
          >
            <span className='max-w-[140px] truncate'>{sesion.nombre}</span>
            <LogOut className='h-3.5 w-3.5 shrink-0 opacity-90' />
          </button>
        )}
      </header>

      {pin === null || sesion === null ? (
        <PinGate
          onSesion={(nuevoPin, nuevaSesion) => {
            setPin(nuevoPin)
            setSesion(nuevaSesion)
          }}
        />
      ) : (
        <>
          {resumen !== null && moduloOrdenesActivo(resumen.modo) && enVistaConPestanas && (
            <PestanasInventario
              activa={vista.tipo as PestanaInventario}
              mostrarConteos={veConteos(sesion)}
              mostrarSolicitar={puedeSolicitar(sesion.tipoUsuarioId, resumen.modo)}
              porLlegar={resumen.porLlegar}
              onCambiar={(pestana) => setVista({ tipo: pestana })}
            />
          )}
          <VistaActual
            pin={pin}
            sesion={sesion}
            resumen={resumen}
            vista={vista}
            setVista={setVista}
            onReintentarResumen={reintentarResumen}
          />
        </>
      )}
    </div>
  )
}

const VistaActual = ({
  pin,
  sesion,
  resumen,
  vista,
  setVista,
  onReintentarResumen
}: {
  pin: string
  sesion: SesionInventario
  resumen: ResumenOrdenes | null
  vista: Vista
  setVista: (v: Vista) => void
  onReintentarResumen: () => void
}) => {
  const [nuevoAbierto, setNuevoAbierto] = useState(false)

  if (vista.tipo === 'solicitudes') {
    return (
      <ListaSolicitudes
        pin={pin}
        sesion={sesion}
        onAbrir={(ordenId, almacenId) => setVista({ tipo: 'solicitud', ordenId, almacenId })}
        onNueva={(almacenId) => setVista({ tipo: 'solicitud', ordenId: null, almacenId })}
      />
    )
  }
  if (vista.tipo === 'solicitud') {
    return (
      <SolicitudPedido
        pin={pin}
        sesion={sesion}
        ordenId={vista.ordenId}
        almacenId={vista.almacenId}
        onVolver={() => setVista({ tipo: 'solicitudes' })}
      />
    )
  }
  if (vista.tipo === 'porLlegar') {
    return (
      <PedidosPorLlegar
        pin={pin}
        sesion={sesion}
        onAbrir={(ordenId) => setVista({ tipo: 'recepcion', ordenId })}
      />
    )
  }
  // Volver a porLlegar (vista con pestanas) repide el resumen: el contador queda al dia
  if (vista.tipo === 'recepcion') {
    return (
      <RecepcionOrden
        pin={pin}
        sesion={sesion}
        ordenId={vista.ordenId}
        onVolver={() => setVista({ tipo: 'porLlegar' })}
        onRecibida={() => setVista({ tipo: 'porLlegar' })}
      />
    )
  }
  // Quien no cuenta espera aca a que el resumen elija su vista inicial
  if (vista.tipo === 'lista' && !veConteos(sesion)) {
    if (resumen === null) return <p className='p-6 text-center text-[#8b949b]'>Cargando…</p>
    return (
      <div className='flex flex-col items-center gap-4 p-6 text-center'>
        <p className='font-semibold text-[#8b949b]'>No se pudo cargar el módulo de pedidos</p>
        <button
          onClick={onReintentarResumen}
          className='h-12 rounded-lg bg-[#626e78] px-6 text-base font-bold text-white'
        >
          Reintentar
        </button>
      </div>
    )
  }

  if (vista.tipo === 'captura') {
    return (
      <CapturaConteo
        pin={pin}
        sesion={sesion}
        conteoId={vista.conteoId}
        onVolver={() => setVista({ tipo: 'lista' })}
        onTerminar={async (observacion) => {
          // Cerrar pasa el conteo a revision y graba su observacion; si falla,
          // la pantalla de revision lo muestra igual en su estado real.
          await fetch(`/api/inventario/conteos/${vista.conteoId}/cerrar`, {
            method: 'POST',
            body: JSON.stringify({ pin, observacion })
          }).catch(() => null)
          setVista({ tipo: 'revision', conteoId: vista.conteoId })
        }}
      />
    )
  }
  if (vista.tipo === 'revision') {
    return (
      <RevisionConteo
        pin={pin}
        sesion={sesion}
        conteoId={vista.conteoId}
        onVolver={() => setVista({ tipo: 'lista' })}
        onReabierto={() => setVista({ tipo: 'captura', conteoId: vista.conteoId })}
      />
    )
  }
  return (
    <>
      <ListaConteos
        pin={pin}
        sesion={sesion}
        onAbrirCaptura={(conteoId) => setVista({ tipo: 'captura', conteoId })}
        onAbrirRevision={(conteoId) => setVista({ tipo: 'revision', conteoId })}
        onNuevo={() => setNuevoAbierto(true)}
      />
      {nuevoAbierto && (
        <NuevoConteoSheet
          pin={pin}
          onCerrar={() => setNuevoAbierto(false)}
          onCreado={(conteoId) => {
            setNuevoAbierto(false)
            setVista({ tipo: 'captura', conteoId })
          }}
        />
      )}
    </>
  )
}

export type { Vista }
