'use client'

import { useCallback, useEffect, useRef } from 'react'
import { useCierreDiferido } from './useCierreDiferido'

/** useCierreDiferido para un formulario que no se cierra sino que se refresca tras
 *  mostrar "Guardado" (refrescar antes lo remontaría y se perdería el aviso). Si la
 *  persona se va antes, el refresco se hace igual: lo guardado ya cambió.
 *  `refrescar` tiene que ser estable. */
export function useRefrescoDiferido(refrescar: () => void) {
  const montado = useRef(false)
  const pendiente = useRef(false)
  const correr = useCallback(() => {
    pendiente.current = false
    refrescar()
  }, [refrescar])
  const luego = useCierreDiferido(correr)
  useEffect(() => {
    montado.current = true
    return () => {
      montado.current = false
      if (pendiente.current) correr()
    }
  }, [correr])
  return useCallback(() => {
    if (!montado.current) return refrescar()
    pendiente.current = true
    luego()
  }, [luego, refrescar])
}
