// ── Freno de emergencia del cobro automatico (CIERRE 4, por restaurante desde 9) ──
// NEXT_PUBLIC_COBRO_AUTOMATICO acepta EXACTAMENTE:
//   'true'                    -> habilitado para todos;
//   el UUID de un restaurante -> habilitado SOLO para ese (el primer cobro real).
// Sin la variable, o con cualquier otro valor ('1', 'TRUE', ' true', dos UUID, un
// UUID en mayusculas), esta apagado. Fail-closed: equivocarse aqui en la direccion
// de "apagado" no le mueve plata a nadie.
//
// NEXT_PUBLIC_ a proposito: el mismo valor lo leen el server (el freno real:
// cron y /api/wompi/cobro-automatico) y el navegador (/suscripcion oculta todo
// lo que promete renovacion automatica). Next inlinea el valor en el bundle
// cliente en BUILD, asi que cambiarlo exige redesplegar.
//
// El default lee process.env.NEXT_PUBLIC_COBRO_AUTOMATICO LITERAL: es la forma
// que Next reemplaza en el bundle del navegador. Los tests pasan el valor.

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/

/** ¿Se le puede cobrar solo a ESTE restaurante? Sin id, no. */
export function cobroAutomaticoHabilitado(
  restauranteId: string | null | undefined,
  valor: string | undefined = process.env.NEXT_PUBLIC_COBRO_AUTOMATICO
): boolean {
  if (!restauranteId) return false
  return valor === 'true' || (valor !== undefined && UUID.test(valor) && valor === restauranteId)
}

/** ¿Esta suelto para alguien? SOLO para saltarse el barrido entero del cron: a
 *  quien se le cobra lo decide siempre cobroAutomaticoHabilitado. */
export function cobroHabilitadoParaAlguien(
  valor: string | undefined = process.env.NEXT_PUBLIC_COBRO_AUTOMATICO
): boolean {
  return valor === 'true' || (valor !== undefined && UUID.test(valor))
}
