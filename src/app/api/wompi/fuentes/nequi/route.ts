import { NextResponse } from 'next/server'
import { createClient } from '@/lib/supabase-server'
import { createAdminClient } from '@/lib/supabase-admin'
import {
  construirConsentimiento,
  enmascararTelefono,
  telefonoNequiValido,
} from '@/lib/wompi'
import { credencialesListas, crearTokenNequi, obtenerParAceptacion } from '@/lib/wompiApi'

// F4.c-4 — ENROLAMIENTO NEQUI. Guarda un metodo de pago. NO cobra, NO cambia
// el plan, NO toca plan_expira ni fue_pago: guardar un metodo no es un pago.
// Un enrolamiento abandonado deja una fila PENDING y nada mas.
//
// IDENTIDAD desde la SESION, nunca del body (misma regla que /api/emails y
// /api/wompi/checkout). El body solo trae telefono y los dos consentimientos.
//
// La llave privada no sale de lib/wompiApi (server). El navegador no puede
// crear una fuente de pago en Wompi ni aunque quisiera (F4.c-2/Q1).

/** Solicitudes de Nequi por restaurante y hora (CIERRE 9). */
const MAXIMO_POR_HORA = 5
const MSG_LIMITE = 'Ya pediste guardar tu Nequi 5 veces en la última hora. Espera una hora e intenta de nuevo.'

export async function POST(request: Request) {
  let body: unknown
  try {
    body = await request.json()
  } catch {
    return NextResponse.json({ error: 'Body invalido' }, { status: 400 })
  }

  const { telefono, aceptaReglamento, aceptaDatos } = (body ?? {}) as Record<string, unknown>

  // Los dos consentimientos se REVALIDAN aqui. Los checkboxes de la UI son
  // usabilidad; esta es la defensa. Sin ambos no se toca a Wompi.
  if (aceptaReglamento !== true || aceptaDatos !== true) {
    return NextResponse.json({ error: 'Faltan los consentimientos' }, { status: 400 })
  }
  if (typeof telefono !== 'string' || !telefonoNequiValido(telefono)) {
    return NextResponse.json({ error: 'Numero de Nequi invalido' }, { status: 400 })
  }
  const telefonoLimpio = telefono.replace(/\D/g, '')

  const supabase = await createClient()
  const { data: { user } } = await supabase.auth.getUser()
  if (!user?.email) {
    return NextResponse.json({ error: 'No autenticado' }, { status: 401 })
  }

  const { data: rest, error: restError } = await supabase
    .from('restaurantes')
    .select('id')
    .eq('usuario_id', user.id)
    .maybeSingle()
  if (restError || !rest) {
    console.error('[wompi/fuentes/nequi] lectura de restaurante fallo:', restError?.message)
    return NextResponse.json({ error: 'Restaurante no disponible' }, { status: 500 })
  }

  // SOLO la llave publica: esta ruta lee /merchants (llave en el path) y
  // tokeniza (publica). La privada no hace falta aqui — la fuente de pago la
  // crea el webhook. Exigirla seria pedir una credencial que esta ruta no usa.
  if (!credencialesListas('wompi/fuentes/nequi', ['publica'])) {
    return NextResponse.json({ error: 'Pasarela no configurada' }, { status: 500 })
  }

  const admin = createAdminClient()

  // Una fuente viva a la vez. El indice unico parcial ya impide DOS
  // predeterminadas, pero esto evita ademas dejar filas PENDING huerfanas
  // acumuladas por dobles clics o reintentos impacientes.
  const { data: vivas, error: errVivas } = await admin
    .from('fuentes_pago')
    .select('id, estado')
    .eq('restaurante_id', rest.id)
    .in('estado', ['PENDING', 'AVAILABLE'])
    .limit(1)
  if (errVivas) {
    console.error('[wompi/fuentes/nequi] lectura de fuentes fallo:', errVivas.message)
    return NextResponse.json({ error: 'No se pudo iniciar el enrolamiento' }, { status: 500 })
  }
  if (vivas && vivas.length > 0) {
    return NextResponse.json(
      { error: 'Ya tienes un metodo de pago en proceso o guardado', estado: vivas[0].estado },
      { status: 409 }
    )
  }

  // LIMITE (CIERRE 9): cada solicitud le manda un aviso a un telefono que puede
  // no ser del dueno. Cada una deja una fila en fuentes_pago, tambien las que
  // fallan, y eso es lo que se cuenta. null = no se pudo contar.
  const solicitudesUltimaHora = async (): Promise<number | null> => {
    const { data, error } = await admin
      .from('fuentes_pago')
      .select('id')
      .eq('restaurante_id', rest.id)
      .gt('created_at', new Date(Date.now() - 60 * 60 * 1000).toISOString())
      .limit(MAXIMO_POR_HORA + 1)
    if (error) {
      console.error('[wompi/fuentes/nequi] conteo de solicitudes fallo:', error.message)
      return null
    }
    return (data ?? []).length
  }
  const demasiadas = () => NextResponse.json({ error: MSG_LIMITE }, { status: 429 })
  const sinConteo = () => NextResponse.json({ error: 'No se pudo iniciar el enrolamiento' }, { status: 500 })

  const previas = await solicitudesUltimaHora()
  if (previas === null) return sinConteo()
  if (previas >= MAXIMO_POR_HORA) return demasiadas()

  // Par de aceptacion FRESCO. Este par NO es el que consumira la fuente de pago
  // (eso pasa en el webhook, con otro par): este es la EVIDENCIA de lo que el
  // usuario acepto en el momento de marcar las casillas. Se guardan permalink,
  // file_hash y contract_id; el JWT jamas.
  const par = await obtenerParAceptacion('wompi/fuentes/nequi')
  if (!par.ok) {
    return NextResponse.json({ error: 'No se pudo leer el consentimiento' }, { status: 502 })
  }

  // LA FILA VA ANTES QUE WOMPI (CIERRE 9): si se escribiera despues, varias
  // solicitudes a la vez pasarian todas el conteo. Nace con un token provisional
  // (la columna es unica) que se cambia por el real. Si el proceso muere en medio,
  // el cron la cierra a las 24 horas como cualquier PENDING sin aprobar.
  // El telefono se guarda YA ENMASCARADO: el numero completo no entra a la base.
  const { data: creadas, error: errFuente } = await admin
    .from('fuentes_pago')
    .insert({
      restaurante_id: rest.id,
      wompi_token_id: `reserva_${crypto.randomUUID()}`,
      tipo: 'NEQUI',
      estado: 'PENDING',
      telefono_enmascarado: enmascararTelefono(telefonoLimpio),
      predeterminada: false,
    })
    .select('id')
  const fuente = creadas?.[0]
  if (errFuente || !fuente) {
    console.error('[wompi/fuentes/nequi] insert de fuente fallo:', errFuente?.message)
    return NextResponse.json({ error: 'No se pudo guardar el metodo' }, { status: 500 })
  }

  // Otra vez, ya con la propia adentro. Si no cabe se borra: no salio nada hacia
  // Wompi, y dejarla alargaria la espera de quien insiste.
  const conEsta = await solicitudesUltimaHora()
  if (conEsta === null || conEsta > MAXIMO_POR_HORA) {
    const { error: errBorrar } = await admin.from('fuentes_pago').delete().eq('id', fuente.id)
    if (errBorrar) console.error('[wompi/fuentes/nequi] soltar la reserva fallo:', errBorrar.message)
    return conEsta === null ? sinConteo() : demasiadas()
  }

  // VOIDED y no borrada: la solicitud pudo llegar al telefono, asi que cuenta para
  // el limite. La pantalla no muestra las VOIDED: el dueno puede reintentar ya.
  const descartar = async () => {
    const { error } = await admin
      .from('fuentes_pago')
      .update({ estado: 'VOIDED', motivo_revocacion: 'solicitud_fallida', updated_at: new Date().toISOString() })
      .eq('id', fuente.id)
      .eq('estado', 'PENDING')
    if (error) console.error('[wompi/fuentes/nequi] descartar la solicitud fallo:', error.message)
  }

  const token = await crearTokenNequi(telefonoLimpio, 'wompi/fuentes/nequi')
  if (!token.ok || !token.datos?.id) {
    await descartar()
    const status = token.ok ? 502 : token.status === 0 ? 503 : 502
    return NextResponse.json({ error: 'No se pudo iniciar el enrolamiento' }, { status })
  }

  // Sin el token real el webhook no encontraria la fila. El token huerfano caduca
  // solo en Wompi: no cobra nada.
  const { data: conToken, error: errToken } = await admin
    .from('fuentes_pago')
    .update({ wompi_token_id: token.datos.id, updated_at: new Date().toISOString() })
    .eq('id', fuente.id)
    .eq('estado', 'PENDING')
    .select('id')
  if (errToken || !conToken || conToken.length === 0) {
    console.error('[wompi/fuentes/nequi] guardar el token fallo:', errToken?.message)
    await descartar()
    return NextResponse.json({ error: 'No se pudo guardar el metodo' }, { status: 500 })
  }

  // Bitacora de consentimiento. Si esto falla NO se revierte la fuente: la fila
  // PENDING no cobra nada, y el webhook exige consentimiento vigente para crear
  // la fuente real. Se loguea como incidente porque es evidencia perdida.
  const consentimiento = construirConsentimiento({
    restauranteId: rest.id,
    fuentePagoId: fuente.id,
    evento: 'OTORGADO',
    politica: par.datos.politica,
    datos: par.datos.datos,
    ip: request.headers.get('x-forwarded-for'),
    userAgent: request.headers.get('user-agent'),
  })
  const { error: errConsent } = await admin.from('consentimientos_pago').insert(consentimiento)
  if (errConsent) {
    console.error('[wompi/fuentes/nequi] insert de consentimiento fallo:', errConsent.message)
  }

  console.info(`[wompi/fuentes/nequi] enrolamiento iniciado restaurante=${rest.id} estado=PENDING`)
  return NextResponse.json({ ok: true, estado: 'PENDING' }, { status: 200 })
}
