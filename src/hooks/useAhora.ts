'use client'

import { useSyncExternalStore } from 'react'

const sinCambios = () => () => {}

/** La hora de este render, o null en el servidor y durante la hidratación (CIERRE
 *  10). La página viene de una copia que puede tener horas: lo que depende de la
 *  hora se decide aquí, con el reloj del visitante, y nunca en el servidor. El primer
 *  render del navegador tiene que coincidir con el HTML; React vuelve a pintar con la
 *  hora apenas termina de hidratar. Se refresca con useTick. */
export function useAhora(): Date | null {
  const enNavegador = useSyncExternalStore(sinCambios, () => true, () => false)
  return enNavegador ? new Date() : null
}
