'use client'

import { useCallback, useEffect, useState } from 'react'
import { ColaReintento, OpcionesCola, ResultadoEnvio } from './colaReintento'

// Cola de reintento generica, mismo comportamiento que la de CapturaConteo.tsx; la logica
// vive en colaReintento.ts (probada con scripts/test-colaReintento.ts)
export type { ResultadoEnvio }

export function useColaReintento<T>(
  opciones: OpcionesCola<T>
): { pendientes: T[]; reintentando: boolean; guardar: (item: T) => Promise<ResultadoEnvio> } {
  const [pendientes, setPendientes] = useState<T[]>([])
  const [reintentando, setReintentando] = useState(false)
  const [cola] = useState(
    () =>
      new ColaReintento<T>(opciones, (lista, enviando) => {
        setPendientes(lista)
        setReintentando(enviando)
      })
  )
  // Las funciones del llamador cambian en cada render; la cola usa siempre la ultima
  cola.opciones = opciones

  // Al volver la conexion no se espera al backoff; al desmontar no queda timer vivo
  useEffect(() => {
    cola.reanudar()
    const alVolver = () => void cola.procesar()
    window.addEventListener('online', alVolver)
    return () => {
      window.removeEventListener('online', alVolver)
      cola.destruir()
    }
  }, [cola])

  const guardar = useCallback((item: T) => cola.guardar(item), [cola])

  return { pendientes, reintentando, guardar }
}
