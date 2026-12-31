import { NextResponse } from 'next/server'
import { createClient } from '@/lib/supabase-server'
import { createAdminClient } from '@/lib/supabase-admin'
import { registrarConsentimiento } from '@/lib/consentimientos'
import { cobroAutomaticoHabilitado } from '@/lib/frenoCobro'
import { bloqueoDeActivacion, type BloqueoActivacion } from '@/lib/suscripciones'

// F4.c-5 — EL OPT-IN. Enciende y apaga restaurantes.cobro_automatico, que es la
// unica condicion del cron que representa una DECISION del usuario (las demas
// son estado: plan, fecha, fuente).
//
// POR QUE ES UNA RUTA Y NO UN UPDATE DESDE EL CLIENTE: aunque el usuario puede
// escribir su propia fila de restaurantes, esta columna decide si le sacamos
// plata sin que este mirando. Pasa por el server para que quede (a) una linea
// de log de cada encendido y apagado y (b) una fila en la bitacora de
// consentimiento. Un update suelto desde el navegador no deja ninguna de las dos.
//
// GUARDA DURA — no se puede encender sin fuente de pago AVAILABLE, con un plan
// que no se cobra, ni SOBRE UNA CANCELACION AGENDADA. Si se pudiera, el cron
// tendria un opt-in verdadero sin nada contra que cobrar y la UI diria "Se
// renueva el X" mintiendo. Apagar, en cambio, NUNCA se bloquea: salir tiene que
// ser mas facil que entrar.
//
// La guarda es lib/suscripciones.bloqueoDeActivacion y no un if aqui: es una
// regla sobre plata y tiene test propio. La UI ademas deshabilita el
// interruptor durante una cancelacion pendiente, pero eso es COMODIDAD — la
// defensa real es esta, que es la unica que un cliente no puede saltarse.
//
// Encender NO cobra nada hoy: el primer cobro ocurre N dias antes de
// plan_expira (lib/suscripciones, DIAS_ANTES_DE_COBRAR).

// Motivos admitidos al APAGAR. Es una LISTA CERRADA y no texto libre: este
// valor termina en consentimientos_pago, que es append-only y es la evidencia
// exhibible de por que dejamos de cobrarle a alguien. Dejar que el navegador
// escriba ahi lo que quiera convertiria la bitacora en un campo de notas.
const MOTIVOS_APAGADO = new Set(['cobro_automatico_desactivado', 'suscripcion_cancelada'])

// El mensaje que ve el usuario por cada motivo de rechazo. Van EN LA RESPUESTA
// y no como un codigo que el cliente traduzca: la tarjeta muestra literalmente
// lo que el server decidio, asi no hay dos versiones del mismo "no" que puedan
// divergir. Todos son 409 (conflicto con el estado de la fila, no un error del
// request) y todos son accionables: dicen que hacer, no solo que fallo.
// Van con acentos, a diferencia de los comentarios de este archivo: estas
// cadenas se PINTAN en la tarjeta tal cual llegan.
const MENSAJE_BLOQUEO: Record<BloqueoActivacion, string> = {
  sin_fuente: 'No tienes un método de pago guardado.',
  plan_no_cobrable: 'Tu plan actual no se renueva automáticamente.',
  cancelacion_pendiente:
    'Tienes una cancelación programada: reactiva tu suscripción antes de encender la renovación automática.',
}

export async function POST(request: Request) {
  let body: unknown
  try {
    body = await request.json()
  } catch {
    return NextResponse.json({ error: 'Body invalido' }, { status: 400 })
  }

  const { activar, motivo } = (body ?? {}) as Record<string, unknown>
  // Booleano ESTRICTO: un 'true' de string o un undefined no encienden nada.
  if (typeof activar !== 'boolean') {
    return NextResponse.json({ error: 'Falta activar' }, { status: 400 })
  }
  // El motivo solo aplica al apagado (encender siempre es el mismo acto) y se
  // valida contra la lista cerrada. Ausente = el apagado manual de siempre.
  const motivoApagado = motivo === undefined || motivo === null
    ? 'cobro_automatico_desactivado'
    : typeof motivo === 'string' && MOTIVOS_APAGADO.has(motivo)
      ? motivo
      : null
  if (motivoApagado === null) {
    return NextResponse.json({ error: 'Motivo invalido' }, { status: 400 })
  }

  const supabase = await createClient()
  const { data: { user } } = await supabase.auth.getUser()
  if (!user) {
    return NextResponse.json({ error: 'No autenticado' }, { status: 401 })
  }

  // Identidad SIEMPRE desde la sesion, nunca del body (misma regla que el resto
  // de /api/wompi/*): nadie puede encenderle el cobro automatico a otro.
  const { data: rest, error: restError } = await supabase
    .from('restaurantes')
    // plan_programado ENTRA a la consulta: durante una cancelacion agendada el
    // plan sigue siendo el pago, asi que sin esta columna la guarda es ciega.
    .select('id, plan, plan_programado')
    .eq('usuario_id', user.id)
    .maybeSingle()
  if (restError || !rest) {
    console.error('[wompi/cobro-automatico] lectura de restaurante fallo:', restError?.message)
    return NextResponse.json({ error: 'Restaurante no disponible' }, { status: 500 })
  }

  // FRENO DE EMERGENCIA (CIERRE 4, por restaurante desde CIERRE 9): sin el cobro
  // habilitado para ESTE restaurante no se ENCIENDE nada. Apagar sigue
  // funcionando siempre: salir tiene que ser mas facil que entrar.
  if (activar && !cobroAutomaticoHabilitado(rest.id)) {
    console.info(`[wompi/cobro-automatico] encendido rechazado: cobro automatico deshabilitado restaurante=${rest.id}`)
    return NextResponse.json(
      {
        error: 'La renovación automática todavía no está disponible. Puedes renovar tu plan a mano desde esta página.',
        motivo: 'cobro_deshabilitado',
      },
      { status: 409 }
    )
  }

  const admin = createAdminClient()

  // La fuente viva se lee SIEMPRE (no solo al encender): tambien es la que se
  // enlaza en la bitacora al apagar.
  const { data: fuente } = await admin
    .from('fuentes_pago')
    .select('id, estado')
    .eq('restaurante_id', rest.id)
    .eq('estado', 'AVAILABLE')
    .eq('predeterminada', true)
    .maybeSingle()

  // La guarda corre ANTES del update y SOLO al encender. Se le pasa la fila tal
  // como esta HOY: si el estado cambio entre que la UI se pinto y este POST
  // llego (por ejemplo, se cancelo en otra pestana), gana lo que dice la fila.
  if (activar) {
    const bloqueo = bloqueoDeActivacion({
      plan: rest.plan,
      plan_programado: rest.plan_programado,
      hayFuente: Boolean(fuente),
    })
    if (bloqueo) {
      console.info(`[wompi/cobro-automatico] encendido rechazado restaurante=${rest.id} motivo=${bloqueo}`)
      return NextResponse.json({ error: MENSAJE_BLOQUEO[bloqueo], motivo: bloqueo }, { status: 409 })
    }
  }

  // cobro_automatico_desde se ESCRIBE al encender y se LIMPIA al apagar: es
  // "desde cuando esta activo", no un historico. El historico son las filas de
  // consentimientos_pago, que son append-only y nadie puede reescribir.
  if (activar) {
    // ENCENDER ES CONDICIONAL (D-HIGH-1). La guarda de arriba valida una FOTO
    // de la fila; entre esa lectura y este update una cancelacion puede haber
    // agendado plan_programado (otra pestana, o el propio flujo de cancelar).
    // El .is('plan_programado', null) hace que la condicion se evalue EN la
    // escritura, y las filas afectadas dicen si de verdad se armo.
    const { data: armadas, error: errUpd } = await admin
      .from('restaurantes')
      .update({
        cobro_automatico: true,
        cobro_automatico_desde: new Date().toISOString(),
      })
      .eq('id', rest.id)
      .is('plan_programado', null)
      .select('id')
    if (errUpd) {
      console.error('[wompi/cobro-automatico] update fallo:', errUpd.message)
      return NextResponse.json({ error: 'No se pudo guardar' }, { status: 500 })
    }
    if (!armadas || armadas.length === 0) {
      console.info(`[wompi/cobro-automatico] encendido rechazado en la escritura restaurante=${rest.id} motivo=cancelacion_pendiente`)
      return NextResponse.json(
        { error: MENSAJE_BLOQUEO.cancelacion_pendiente, motivo: 'cancelacion_pendiente' },
        { status: 409 }
      )
    }
  } else {
    const { error: errUpd } = await admin
      .from('restaurantes')
      .update({
        cobro_automatico: false,
        cobro_automatico_desde: null,
      })
      .eq('id', rest.id)
    if (errUpd) {
      console.error('[wompi/cobro-automatico] update fallo:', errUpd.message)
      return NextResponse.json({ error: 'No se pudo guardar' }, { status: 500 })
    }
  }

  // Bitacora. Encender es OTORGADO y apagar es REVOCADO, con motivo propio para
  // no confundirlos con quitar el metodo: el evento describe la AUTORIZACION A
  // COBRAR, y apagar la renovacion es exactamente "dejamos de cobrar" aunque el
  // metodo siga guardado. Solo se llega aqui con el update ya aplicado.
  await registrarConsentimiento(
    admin,
    {
      restauranteId: rest.id,
      fuentePagoId: fuente?.id ?? null,
      evento: activar ? 'OTORGADO' : 'REVOCADO',
      motivo: activar ? 'cobro_automatico_activado' : motivoApagado,
      ip: request.headers.get('x-forwarded-for'),
      userAgent: request.headers.get('user-agent'),
    },
    'wompi/cobro-automatico'
  )

  console.info(`[wompi/cobro-automatico] restaurante=${rest.id} activo=${activar}`)
  return NextResponse.json({ ok: true, cobroAutomatico: activar }, { status: 200 })
}
