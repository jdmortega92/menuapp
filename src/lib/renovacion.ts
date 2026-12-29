import { cobroIntentadoParaPeriodo } from './suscripciones'

// Que puede decir /suscripcion sobre la renovacion automatica (CIERRE 6b). Puro
// y sin node:crypto: lo importa el navegador (por eso no vive en lib/pagos).

/**
 * cargando:      todavia no llego la fuente de pago. Estado neutro.
 * sin_confirmar: la lectura FALLO y no hay nada en cache.
 * fallida:       el cobro del periodo vigente no se completo y no se reintenta.
 * activa:        opt-in, freno abierto y una fuente contra la cual cobrar.
 * apagada:       no se renueva sola.
 */
export type EstadoRenovacion = 'cargando' | 'sin_confirmar' | 'fallida' | 'activa' | 'apagada'

interface FuenteRenovacion {
  estado?: string | null
  ultimo_cobro_estado?: string | null
  ultimo_cobro_periodo?: string | null
}

export function estadoRenovacion(p: {
  cobroHabilitado: boolean
  cobroAutomatico: boolean
  planExpira: string | null | undefined
  /** undefined = no hay dato; null = se leyo y no hay fuente. Con un refresco
   *  fallido SWR conserva el dato anterior, y ese dato manda. */
  fuente: FuenteRenovacion | null | undefined
  /** La ultima lectura de la fuente fallo. */
  falloLectura: boolean
}): EstadoRenovacion {
  const optIn = p.cobroHabilitado && p.cobroAutomatico
  if (p.fuente === undefined) {
    if (!p.falloLectura) return 'cargando'
    // Con el opt-in apagado la fila del restaurante ya dice que no se renueva.
    return optIn ? 'sin_confirmar' : 'apagada'
  }
  // El fallo es un hecho: se dice aunque despues se apague el opt-in o el freno.
  if (
    p.fuente?.ultimo_cobro_estado === 'FALLIDO' &&
    cobroIntentadoParaPeriodo(p.fuente.ultimo_cobro_periodo, p.planExpira)
  ) {
    return 'fallida'
  }
  return optIn && p.fuente?.estado === 'AVAILABLE' ? 'activa' : 'apagada'
}
