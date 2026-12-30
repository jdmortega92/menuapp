import { fechaLargaColombia } from '@/lib/fechas'
import { mostrarFotosPublico } from '@/lib/fotosGate'
import { TEXTO_CUPO } from '@/lib/limiteGratis'

// Lo que dicen los correos de una cuenta que pasa a Gratis (CIERRE 8b-2): qué ven
// sus clientes, hasta cuándo y qué funciones se ocultan. Lo comparten planVencido,
// cambioAplicado y cambioPlan para que los tres digan lo mismo.

/** Las funciones que se ocultan al pasar a Gratis: SOLO las que ese plan tenía.
 *  Combos, promos y plato del día son del Pro (lib/planes). Las fotos solo se
 *  ocultan a quien pagó alguna vez (mostrarFotosPublico): un plan regalado que
 *  termina las sigue mostrando. */
export function funcionesQueSeOcultan(planAnterior: string, fuePago: boolean): string[] {
  return [
    ...(mostrarFotosPublico('gratis', fuePago) ? [] : ['Las fotos de tus platos dejan de verse en el menú']),
    'Las estadísticas detalladas quedan bloqueadas',
    ...(planAnterior === 'pro' ? ['Los combos, promos y el plato del día se ocultan'] : []),
  ]
}

/** `graciaHasta` sale de finDeGracia; vacío = el límite rige desde ya. */
export function platosQueSeVen(graciaHasta?: string): string {
  const fecha = graciaHasta ? fechaLargaColombia(graciaHasta) : ''
  return fecha
    ? `Hasta el ${fecha} tus clientes verán todos tus platos. Después verán ${TEXTO_CUPO}.`
    : `Tus clientes verán ${TEXTO_CUPO}.`
}

export const NADA_SE_BORRA = 'No borramos nada. Cuando actives tu plan, todo vuelve como lo dejaste.'

/** La versión en un solo párrafo, para los correos sin lista. */
export function notaBajadaGratis(planAnterior: string, graciaHasta?: string, fuePago = true): string {
  return `${platosQueSeVen(graciaHasta)} ${funcionesQueSeOcultan(planAnterior, fuePago).join('. ')}. ${NADA_SE_BORRA}`
}
