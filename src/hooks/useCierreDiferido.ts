'use client'

import { useCallback, useEffect, useRef } from 'react'

/** Cierra un formulario un momento después de guardar, para que se alcance a leer
 *  "Guardado". Si ya no está en pantalla no hace nada: quien lo cerró pudo abrir
 *  otro, y onClose cerraría ese (CIERRE 8b-3). */
export function useCierreDiferido(onClose: () => void) {
  const montado = useRef(false)
  const timer = useRef<ReturnType<typeof setTimeout> | undefined>(undefined)
  useEffect(() => {
    montado.current = true
    return () => {
      montado.current = false
      clearTimeout(timer.current)
    }
  }, [])
  return useCallback((ms = 1200) => {
    if (!montado.current) return
    clearTimeout(timer.current)
    timer.current = setTimeout(onClose, ms)
  }, [onClose])
}
