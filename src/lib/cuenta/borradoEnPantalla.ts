import { useEffect, useSyncExternalStore } from 'react'

// El widget de onboarding vive en el layout raiz y la pantalla de borrado en
// /config: este aviso los conecta para que el widget no tape el resultado.
let enPantalla = false
const oyentes = new Set<() => void>()

export function marcarBorradoEnPantalla(valor: boolean) {
  enPantalla = valor
  oyentes.forEach(avisar => avisar())
}

export function suscribirBorrado(avisar: () => void) {
  oyentes.add(avisar)
  return () => { oyentes.delete(avisar) }
}

export const leerBorradoEnPantalla = () => enPantalla

/** Mientras quien lo llama este montado, el widget se oculta. */
export function useAnunciarBorrado() {
  useEffect(() => {
    marcarBorradoEnPantalla(true)
    return () => marcarBorradoEnPantalla(false)
  }, [])
}

export function useBorradoEnPantalla() {
  return useSyncExternalStore(suscribirBorrado, leerBorradoEnPantalla, () => false)
}
