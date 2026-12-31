// Camino COMPARTIDO "aplicar pago aprobado" (CIERRE 5a). SOLO SERVIDOR: usa el
// cliente de service role. Lo llaman:
//   - el webhook /api/wompi/eventos (origen 'webhook'), que traduce el resultado
//     a EXACTAMENTE las respuestas HTTP de antes (lib/pagos/transaccion.respuestaWebhook);
//   - el retorno del checkout /api/wompi/confirmar-pago (origen 'retorno');
//   - la conciliacion del cron, lib/pagos/conciliarCobros (origen 'conciliacion',
//     CIERRE 5b), cuando el GET a Wompi muestra un APPROVED que el webhook no trajo;
//   - el barrido de pagos manuales del cron, lib/pagos/barridoIntentos (origen
//     'intentos', CIERRE 9).
// Es idempotente por construccion: la factura con numero == reference es la
// huella, y aplicar_pago_aprobado la inserta con ON CONFLICT (numero) DO NOTHING,
// asi que el segundo que llegue (webhook o retorno) recibe 'duplicado' y no
// escribe nada ni manda correo.

import { createAdminClient } from '@/lib/supabase-admin'
import {
  esReferenciaAutomatica,
  parsearReferencia,
  periodoDeReferenciaAutomatica,
  type WompiTransaction,
} from '@/lib/wompi'
import { centavosDe, precioDe } from '@/lib/planes'
import { fechaColombia } from '@/lib/fechas'
import { calcularVencimientoCompra } from '@/lib/cambioPlan'
import { notificarPlanActivo, notificarRenovacionCobrada } from '@/lib/email/notificaciones'
import { enviarAlertaRevision } from '@/lib/email/alertaAdmin'
import { enviarAlertaPagoSinAplicar } from '@/lib/email/alertaPago'
import { textoMonto, type MotivoSinAplicar } from '@/lib/email/templates/pagoSinAplicar'
import { esIdTransaccionValido, motivoMontoInvalido, type ResultadoAplicar } from './transaccion'
import { FILTRO_ORIGEN_APROBADO } from './cobroEstado'
import { decidirCobroAutomatico } from './conciliacion'
import { fallarCobroAutomatico, MARCA_REEMBOLSADO, type MarcaFallo } from './cobroFallido'
import { cerrarIntento } from './intentos'
import { soltarCopiaMenu } from '@/lib/copiaMenu'

export type OrigenPago = 'webhook' | 'retorno' | 'conciliacion' | 'intentos'

const ETIQUETA: Record<OrigenPago, string> = {
  intentos: 'cron/intentos',
  webhook: 'wompi/eventos',
  retorno: 'wompi/confirmar-pago',
  conciliacion: 'cron/conciliacion',
}

/** Aplica una transaccion APPROVED. El llamador garantiza status === 'APPROVED'
 *  (el webhook por la firma, los demas por el GET a Wompi).
 *
 *  Es tambien quien cierra el intento de un pago MANUAL (CIERRE 9): el que vio el
 *  desenlace lo escribe, venga por donde venga. Con 'conflicto' o 'error' queda
 *  ABIERTO a proposito: el cron lo vuelve a mirar. */
export async function aplicarTransaccionAprobada(
  transaction: WompiTransaction,
  origen: OrigenPago
): Promise<ResultadoAplicar> {
  const resultado = await aplicar(transaction, origen)
  const reference = transaction.reference
  const cierre = cierreDeIntento(resultado)
  if (cierre && typeof reference === 'string' && !esReferenciaAutomatica(reference)) {
    await cerrarIntento(createAdminClient(), {
      referencia: reference,
      estado: cierre,
      txId: transaction.id,
      etiqueta: ETIQUETA[origen],
    })
  }
  return resultado
}

function cierreDeIntento(r: ResultadoAplicar): 'APROBADO' | 'SIN_APLICAR' | null {
  if (r.tipo === 'aplicado' || r.tipo === 'duplicado') return 'APROBADO'
  // Aprobado y sin aplicar: ya salio la alerta al admin y repetirlo no cambia nada.
  if (r.tipo === 'monto_invalido' || r.tipo === 'restaurante_inexistente') return 'SIN_APLICAR'
  return null
}

async function aplicar(transaction: WompiTransaction, origen: OrigenPago): Promise<ResultadoAplicar> {
  const etq = ETIQUETA[origen]
  const reference = transaction.reference
  // La referencia la emitimos nosotros (embebe restaurante/plan/periodo).
  const parsed = typeof reference === 'string' ? parsearReferencia(reference) : null
  if (!reference || !parsed) return { tipo: 'referencia_invalida' }
  const { restauranteId, plan, periodo } = parsed

  const admin = createAdminClient()

  // Idempotencia, ANTES QUE TODO: la factura con numero == reference es la
  // huella del pago. Va antes de validar el monto (CIERRE 6b): si el precio
  // cambio despues de aplicar, una reentrega o el retorno reabierto no pueden
  // alertar que "su plan no cambio". Una lectura fallida no es "no hay factura".
  const { data: existente, error: errFactura } = await admin
    .from('facturas')
    .select('id, estado')
    .eq('numero', reference)
    .maybeSingle()
  if (errFactura) {
    console.error(`[${etq}] lectura de factura fallo reference=${reference}:`, errFactura.message)
    return { tipo: 'error' }
  }
  // Ya procesado: no re-escribir ni duplicar factura.
  if (existente?.estado === 'aprobada') {
    await marcarCobroAutomaticoAprobado(admin, transaction, restauranteId, etq)
    return { tipo: 'duplicado' }
  }

  // Defensa en profundidad: monto = precio real Y moneda COP (D-LOW-1).
  const motivo = motivoMontoInvalido(transaction, plan, periodo)
  if (motivo) {
    // Sin otorgar plan, pero como ERROR con todo lo necesario para reconciliar a
    // mano (C-6): un APPROVED con monto o moneda distintos es plata cobrada sin
    // plan otorgado. Reintentar no cambia el monto.
    if (motivo === 'monto') {
      console.error(
        `[${etq}] monto no coincide, no se otorga plan reference=${reference} ` +
          `restaurante=${restauranteId} esperado=${centavosDe(plan, periodo)} recibido=${transaction.amount_in_cents}`
      )
    } else {
      console.error(
        `[${etq}] moneda no coincide, no se otorga plan reference=${reference} ` +
          `restaurante=${restauranteId} esperado=COP recibido=${transaction.currency}`
      )
    }
    return pagoAprobadoSinAplicar(motivo, { tipo: 'monto_invalido' })
  }
  if (transaction.currency === undefined || transaction.currency === null) {
    // No bloquea: Wompi Colombia es solo COP y el monto ya cuadro. Queda el rastro.
    console.warn(`[${etq}] transaccion sin moneda, se asume COP reference=${reference} restaurante=${restauranteId}`)
  }

  // Estado ANTERIOR de la fila: plan/periodo/vencimiento para decidir si esto
  // es una renovacion, y usuario_id como unica fuente valida del destinatario.
  const { data: restPrev, error: errRest } = await admin
    .from('restaurantes')
    .select('slug, plan, periodo_plan, plan_expira, plan_programado, usuario_id')
    .eq('id', restauranteId)
    .maybeSingle()
  if (errRest) {
    // N1 (CIERRE 6b): no se pudo leer NO es "no existe". 500 y Wompi reintenta.
    console.error(`[${etq}] lectura del restaurante fallo reference=${reference}:`, errRest.message)
    return { tipo: 'error' }
  }
  if (!restPrev) {
    // Reintentar no crea el restaurante: lo resuelve un humano.
    console.error(`[${etq}] restaurante no existe reference=${reference} restaurante=${restauranteId}`)
    return pagoAprobadoSinAplicar('restaurante', { tipo: 'restaurante_inexistente' })
  }

  // GUARDA DEL COBRO AUTOMATICO (CIERRE 6a, C-15 y C-5). Un cobro automatico
  // solo renueva la fila TAL COMO SE COBRO: mismo plan, periodo y plan_expira
  // que la referencia, y sin cambio agendado. Si el usuario subio de plan a mano
  // mientras el cobro viajaba, aplicar la referencia vieja lo bajaria; si
  // cancelo, aplicar_pago_aprobado le borraria la cancelacion. Nada se escribe
  // en restaurantes ni en facturas: la plata entro y la resuelve un humano.
  if (esReferenciaAutomatica(reference)) {
    // Un reembolso ya hecho a mano (resolver_cobro_revision) no se aplica: en
    // Wompi la transaccion puede seguir APPROVED, y reabrir el link de retorno
    // daria un plan que ya se devolvio (CIERRE 9).
    const { data: filasPeriodo, error: errPeriodo } = await admin
      .from('fuentes_pago')
      .select('ultimo_cobro_error')
      .eq('restaurante_id', restauranteId)
      .eq('ultimo_cobro_periodo', periodoDeReferenciaAutomatica(reference))
    if (errPeriodo) {
      console.error(`[${etq}] lectura del cobro fallo reference=${reference}:`, errPeriodo.message)
      return { tipo: 'error' }
    }
    if ((filasPeriodo ?? []).some((f) => f.ultimo_cobro_error === MARCA_REEMBOLSADO)) {
      console.warn(`[${etq}] cobro automatico ya reembolsado, no se aplica reference=${reference}`)
      return { tipo: 'estado_cambio', motivo: 'reembolsado' }
    }

    const guarda = decidirCobroAutomatico(reference, restauranteId, restPrev)
    if (guarda.accion === 'revision') {
      console.error(`[${etq}] cobro automatico no corresponde a la fila reference=${reference} motivo=${guarda.motivo}`)
      // La conciliacion marca y alerta por su cuenta (decidirTrasAplicar).
      if (origen === 'conciliacion') return { tipo: 'estado_cambio', motivo: guarda.motivo }
      const { marca, fuenteId } = await marcarRevisionCobroAutomatico(admin, transaction, restauranteId, guarda.motivo, etq)
      // Sin marca escrita, 500: Wompi reentrega y se vuelve a intentar.
      if (marca === 'error') return { tipo: 'error' }
      // Solo si esta entrega gano la marca (las reentregas no re-alertan) o si no
      // hay fila que marcar (la plata entro igual).
      if (marca === 'marcado' || marca === 'sin_fuente') {
        const txId = esIdTransaccionValido(transaction.id) ? transaction.id : null
        const monto = textoMonto(transaction.amount_in_cents, transaction.currency)
        await enviarAlertaRevision([{ restauranteId, ...(fuenteId ? { fuenteId } : {}), motivo: guarda.motivo, referencia: reference, txId, monto }], etq, 'pago')
      }
      return { tipo: 'estado_cambio', motivo: guarda.motivo }
    }
  }
  // El plan REAL de la fila antes del RPC, sin default: el retorno lo devuelve
  // para decidir el aviso de desbloqueo, y un 'gratis' inventado lo dispararia.
  // (El correo conserva su default de siempre dentro de notificarPlanActivo.)
  const planAnterior = (restPrev?.plan as string | null | undefined) ?? null
  const usuarioId = restPrev?.usuario_id as string | undefined

  // F4.b-1 (bug B): renovar lo MISMO acumula sobre el vencimiento vigente (no
  // se queman los dias que quedaban). CIERRE 6a: cualquier otra compra arranca
  // ciclo nuevo desde hoy MAS los dias que vale lo no usado del plan pago
  // vigente (lib/cambioPlan; reemplaza la decision F4 "sin prorrateo"). Se
  // calcula AQUI, sobre la fila leida justo antes del RPC, y no al abrir el
  // checkout: aplicar_pago_aprobado solo escribe si plan, periodo y
  // plan_expira siguen como se leyeron, asi que el credito es el de la fila
  // que de verdad se reemplaza (MA409 -> se recalcula sobre la nueva).
  const { planExpira, diasCredito } = calcularVencimientoCompra(
    {
      plan: restPrev.plan as string | null,
      periodo: restPrev.periodo_plan as string | null,
      planExpira: restPrev.plan_expira as string | null,
    },
    { plan, periodo },
    // Una renovacion automatica corre desde E aunque se apruebe despues, durante
    // la espera (CIERRE 9): el plan siguio activo esos dias y el cliente pago el
    // periodo que empieza en E. Mediodia en Colombia: cualquier hora de ese dia.
    esReferenciaAutomatica(reference)
      ? new Date(`${periodoDeReferenciaAutomatica(reference)}T12:00:00-05:00`)
      : new Date()
  )
  // FACTURA + PLAN EN UNA SOLA TRANSACCION (CIERRE 3, C-1 / D-HIGH-2): la
  // funcion inserta la factura con ON CONFLICT (numero) DO NOTHING y solo si
  // entro actualiza el plan, condicionado a que la fila siga como se leyo
  // arriba. Todo o nada. Un pago CANCELA cualquier bajada agendada.
  const [ano, mes] = fechaColombia().split('-').map(Number)
  const { data: resultado, error: rpcErr } = await admin.rpc('aplicar_pago_aprobado', {
    p_restaurante_id: restauranteId,
    p_numero: reference,
    p_monto: transaction.amount_in_cents! / 100,
    p_metodo_pago: transaction.payment_method_type ?? 'wompi',
    p_periodo_mes: mes,
    p_periodo_ano: ano,
    p_fecha_pago: fechaColombia(),
    p_plan: plan,
    p_periodo: periodo,
    p_plan_expira: planExpira,
    // El estado ANTERIOR tal cual se leyo: la funcion solo escribe si la fila
    // sigue igual, asi que lo que se calculo arriba sigue siendo valido.
    p_prev_plan: restPrev.plan ?? null,
    p_prev_periodo: restPrev.periodo_plan ?? null,
    p_prev_plan_expira: restPrev.plan_expira ?? null,
  })
  if (rpcErr) {
    if (rpcErr.code === 'MA409') {
      // La fila cambio entre la lectura y la escritura (otro evento, el cron, el
      // retorno). No se escribio nada; el reintento de Wompi recalcula.
      console.warn(`[${etq}] conflicto, Wompi reintentara reference=${reference} restaurante=${restauranteId}`)
      return { tipo: 'conflicto' }
    }
    console.error(`[${etq}] aplicar_pago_aprobado fallo reference=${reference}:`, rpcErr.message)
    return { tipo: 'error' }
  }
  // Otra entrega (o el otro camino) ya escribio factura y plan: ni plan ni correo.
  if (resultado === 'duplicado') {
    await marcarCobroAutomaticoAprobado(admin, transaction, restauranteId, etq)
    return { tipo: 'duplicado' }
  }
  if (resultado !== 'aplicado') {
    console.error(`[${etq}] aplicar_pago_aprobado devolvio un valor inesperado reference=${reference}: ${String(resultado)}`)
    return { tipo: 'error' }
  }
  // El menú público deja de usar la copia con el plan anterior (CIERRE 10).
  soltarCopiaMenu(restPrev.slug as string)
  await marcarCobroAutomaticoAprobado(admin, transaction, restauranteId, etq)

  // Email SOLO con 'aplicado' (quien aplico es quien avisa). No rompe el flujo
  // si falla. El destinatario sale SIEMPRE de NUESTROS datos: restaurante ->
  // usuario_id -> auth.users (via service role). JAMAS de
  // transaction.customer_email: quien paga en el formulario de Wompi puede ser
  // un contador o socio. Si no se resuelve el correo, no se envia (fail-closed).
  let emailDueno: string | undefined
  if (usuarioId) {
    const { data: authData, error: authErr } = await admin.auth.admin.getUserById(usuarioId)
    if (authErr) console.error(`[${etq}] lookup del dueno fallo:`, authErr.message)
    emailDueno = authData?.user?.email ?? undefined
  }
  // Se loguea el RESULTADO, nunca el valor: un no-envio debe ser diagnosticable.
  console.info(
    `[${etq}] destinatario resuelto=${Boolean(emailDueno)} restaurante=${restauranteId}` +
      (usuarioId ? '' : ' (sin usuario_id)')
  )
  if (emailDueno) {
    try {
      // F4.c-5: un COBRO AUTOMATICO no es un cambio de plan y no puede usar el
      // correo de cambio de plan (con plan_nuevo === plan_anterior, cambioPlan
      // diria "Solo cambió la facturación"). Se elige por la FORMA de la
      // referencia, que la emitimos nosotros.
      if (esReferenciaAutomatica(reference)) {
        await notificarRenovacionCobrada({
          to: emailDueno,
          plan,
          periodo,
          monto: precioDe(plan, periodo),
          planExpira,
        })
      } else {
        await notificarPlanActivo({
          to: emailDueno,
          plan,
          periodo,
          planAnterior: planAnterior ?? undefined,
          // Mismo plan + mismo periodo = renovación (la misma regla que extendió
          // plan_expira arriba): correo de renovación, no de cambio de periodo.
          periodoAnterior: (restPrev.periodo_plan as string | null | undefined) ?? null,
          planExpira,
        })
      }
    } catch {
      console.error(`[${etq}] envio de email fallo (plan ya activo)`)
    }
  }

  return { tipo: 'aplicado', plan, periodo, planAnterior, planExpira, diasCredito }

  // APPROVED que no se puede aplicar (CIERRE 6b, D-HIGH-5 / C-6): plata cobrada
  // sin plan otorgado. UNA alerta al admin, y si es automatico la fila pasa a
  // REVISION para que la conciliacion de manana no vuelva a alertar. Si la alerta
  // o la marca fallan se devuelve 'error': el reintento de Wompi las repite, y la
  // clave de idempotencia evita el segundo correo.
  async function pagoAprobadoSinAplicar(
    motivo: MotivoSinAplicar,
    resultado: ResultadoAplicar
  ): Promise<ResultadoAplicar> {
    // La conciliacion marca y alerta por su cuenta (decidirTrasAplicar).
    if (origen === 'conciliacion') return resultado
    const alertada = await enviarAlertaPagoSinAplicar(
      {
        motivo,
        txId: esIdTransaccionValido(transaction.id) ? transaction.id : null,
        referencia: reference!,
        restauranteId,
        centavosRecibidos: transaction.amount_in_cents,
        monedaRecibida: transaction.currency,
        centavosEsperados: centavosDe(plan, periodo),
      },
      etq
    )
    const marca = periodoDeReferenciaAutomatica(reference!)
      ? (await marcarRevisionCobroAutomatico(admin, transaction, restauranteId, `aprobado sin aplicar: ${motivo}`, etq)).marca
      : 'sin_fuente'
    return alertada && marca !== 'error' ? resultado : { tipo: 'error' }
  }
}

// ── REVISION de un cobro automatico (CIERRE 6a) ──────────────────────────
// Por el camino compartido de fallo (sin correo al dueno: no sabemos que
// decirle). Solo se llama con un APPROVED que no se pudo aplicar, por eso
// pagoAprobado: marca aunque la fila ya estuviera en FALLIDO (CIERRE 9). Se marca la fila que reclamo ESE periodo. La
// alerta es de quien llama.
async function marcarRevisionCobroAutomatico(
  admin: ReturnType<typeof createAdminClient>,
  transaction: WompiTransaction,
  restauranteId: string,
  motivo: string,
  etq: string
): Promise<{ marca: MarcaFallo | 'sin_fuente'; fuenteId?: string }> {
  const reference = transaction.reference as string
  const periodoFacturado = periodoDeReferenciaAutomatica(reference)

  const { data: fuentes, error } = await admin
    .from('fuentes_pago')
    .select('id')
    .eq('restaurante_id', restauranteId)
    .eq('ultimo_cobro_periodo', periodoFacturado)
  if (error) {
    console.error(`[${etq}] lectura de la fuente para REVISION fallo restaurante=${restauranteId}:`, error.message)
    return { marca: 'error' }
  }
  if (!fuentes || fuentes.length === 0) {
    console.error(`[${etq}] cobro automatico sin fuente que marcar restaurante=${restauranteId} periodo=${periodoFacturado}`)
    return { marca: 'sin_fuente' }
  }

  let fuenteId: string | undefined
  let resultado: MarcaFallo = 'ya_registrado'
  for (const f of fuentes) {
    // El id que trae este pago, si la fila no lo tenia (el POST no respondio): sin
    // el, la conciliacion diaria no vuelve a mirarla (CIERRE 9).
    if (esIdTransaccionValido(transaction.id)) {
      const { error: errId } = await admin
        .from('fuentes_pago')
        .update({ ultimo_cobro_tx_id: transaction.id, updated_at: new Date().toISOString() })
        .eq('id', f.id)
        .eq('ultimo_cobro_periodo', periodoFacturado)
        .is('ultimo_cobro_tx_id', null)
      if (errId) {
        console.error(`[${etq}] el id del pago no se pudo guardar restaurante=${restauranteId}:`, errId.message)
        return { marca: 'error' }
      }
    }
    const { marca } = await fallarCobroAutomatico(admin, {
      fuenteId: f.id as string,
      restauranteId,
      periodoFacturado,
      destino: 'REVISION',
      motivo,
      etiqueta: etq,
      pagoAprobado: true,
    })
    if (marca === 'marcado') {
      resultado = 'marcado'
      fuenteId = f.id as string
    } else if (marca === 'error' && resultado !== 'marcado') resultado = 'error'
  }
  return { marca: resultado, fuenteId }
}

// ── Marca de exito del cobro automatico (CIERRE 5b) ──────────────────────
// La UNICA escritura de ultimo_cobro_estado = 'APROBADO'. Va aqui, en el camino
// compartido, porque es el unico sitio que vio el desenlace (webhook, retorno o
// conciliacion). Con 'aplicado' Y con 'duplicado': si el webhook aplico el plan
// pero esta marca fallo, la reentrega o la conciliacion la completan.
// Solo para referencias automaticas: un pago manual no reclamo ningun periodo.
// Desde cualquier estado menos APROBADO: un APPROVED es plata cobrada y gana
// sobre FALLIDO o REVISION. Best-effort: el plan ya quedo bien y un fallo aqui
// no cambia el resultado (la fila queda como estaba y la conciliacion la mira).
// Exportada para la conciliacion (CIERRE 5b): cuando la factura aprobada ya
// existe, la conciliacion completa ESTA misma marca, con el mismo CAS.
export type MarcaAprobado = 'marcado' | 'sin_cambio' | 'error'

export async function marcarCobroAutomaticoAprobado(
  admin: ReturnType<typeof createAdminClient>,
  transaction: Pick<WompiTransaction, 'id' | 'reference'>,
  restauranteId: string,
  etq: string
): Promise<MarcaAprobado> {
  const reference = transaction.reference
  if (typeof reference !== 'string' || !esReferenciaAutomatica(reference)) return 'sin_cambio'
  const periodoFacturado = periodoDeReferenciaAutomatica(reference)
  if (!periodoFacturado) return 'sin_cambio'
  try {
    const { data: marcada, error } = await admin
      .from('fuentes_pago')
      .update({
        ultimo_cobro_estado: 'APROBADO',
        ultimo_cobro_error: null,
        ...(esIdTransaccionValido(transaction.id) ? { ultimo_cobro_tx_id: transaction.id } : {}),
        updated_at: new Date().toISOString(),
      })
      .eq('restaurante_id', restauranteId)
      .eq('ultimo_cobro_periodo', periodoFacturado)
      .or(FILTRO_ORIGEN_APROBADO)
      .select('id')
    if (error) {
      console.error(`[${etq}] marca APROBADO no se pudo escribir restaurante=${restauranteId}:`, error.message)
      return 'error'
    }
    if (marcada && marcada.length > 0) {
      console.info(`[${etq}] cobro automatico APROBADO restaurante=${restauranteId} periodo=${periodoFacturado}`)
      return 'marcado'
    }
    return 'sin_cambio'
  } catch {
    console.error(`[${etq}] marca APROBADO lanzo restaurante=${restauranteId}`)
    return 'error'
  }
}
