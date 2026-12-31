import { CONTACTO_EMAIL } from './contacto'
import { fechaColombia } from './fechas'
import { cobroIntentadoParaPeriodo, cobroSinResolver, type CobroDePeriodo } from './suscripciones'

// Que puede decir /suscripcion sobre la renovacion automatica (CIERRE 6b). Puro
// y sin node:crypto: lo importa el navegador (por eso no vive en lib/pagos).

/**
 * cargando:      todavia no llego la fuente de pago. Estado neutro.
 * sin_confirmar: la lectura FALLO y no hay nada en cache.
 * fallida:       el cobro del periodo vigente no se completo y no se reintenta.
 * activa:        opt-in, freno abierto y una fuente contra la cual cobrar.
 * apagada:       no se renueva sola.
 * cobrando:      el cobro del periodo salio y no se sabe como termino (CIERRE 9).
 * revision:      ese cobro lo esta mirando un humano.
 */
export type EstadoRenovacion =
  | 'cargando' | 'sin_confirmar' | 'fallida' | 'activa' | 'apagada' | 'cobrando' | 'revision'

/** El aviso mientras un cobro sigue sin resolver. planActivo = la fila todavia
 *  tiene el plan pago: si ya bajo no se puede decir "sigue activo". */
export function textoCobroSinResolver(estado: 'INICIADO' | 'REVISION', planActivo: boolean): string {
  if (estado === 'INICIADO') {
    return planActivo
      ? 'Estamos cobrando la renovación de tu plan. Puede tardar unas horas. Tu plan sigue activo: no pagues de nuevo.'
      : 'Estamos cobrando la renovación de tu plan. Puede tardar unas horas: no pagues de nuevo.'
  }
  return (
    (planActivo
      ? 'Estamos verificando el cobro de tu renovación. Tu plan sigue activo mientras lo revisamos: no pagues de nuevo.'
      : 'Estamos verificando el cobro de tu renovación: no pagues de nuevo.') +
    ` Si en 2 días no ves el resultado, escríbenos a ${CONTACTO_EMAIL}.`
  )
}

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
  /** Cobros de TODAS las filas del restaurante. Sin ellos se mira solo la fuente. */
  cobros?: readonly CobroDePeriodo[]
  /** Hoy en Colombia (se inyecta en los tests). */
  hoy?: string
}): EstadoRenovacion {
  const optIn = p.cobroHabilitado && p.cobroAutomatico
  const cobros: readonly CobroDePeriodo[] = p.cobros ?? (p.fuente ? [p.fuente] : [])
  // Lo primero: con un cobro sin resolver no se promete ni se ofrece nada mas.
  const sinResolver = cobroSinResolver(cobros, p.planExpira, p.hoy ?? fechaColombia())
  if (sinResolver) return sinResolver === 'INICIADO' ? 'cobrando' : 'revision'
  if (p.fuente === undefined) {
    if (!p.falloLectura) return 'cargando'
    // Con el opt-in apagado la fila del restaurante ya dice que no se renueva.
    return optIn ? 'sin_confirmar' : 'apagada'
  }
  // El fallo es un hecho: se dice aunque despues se apague el opt-in o el freno.
  const delPeriodo = cobros.filter((c) => cobroIntentadoParaPeriodo(c.ultimo_cobro_periodo, p.planExpira))
  if (delPeriodo.some((c) => c.ultimo_cobro_estado === 'FALLIDO')) return 'fallida'
  // Periodo ya reclamado: el cron no lo cobra otra vez.
  if (delPeriodo.length > 0) return 'apagada'
  return optIn && p.fuente?.estado === 'AVAILABLE' ? 'activa' : 'apagada'
}
