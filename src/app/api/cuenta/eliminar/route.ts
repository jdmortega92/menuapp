import { NextResponse } from 'next/server'
import { createClient } from '@/lib/supabase-server'
import { createAdminClient } from '@/lib/supabase-admin'
import { completarBorrado } from '@/lib/cuenta/completarBorrado'
import { CONTACTO_EMAIL } from '@/lib/contacto'
import { EDAD_MINIMA_INTENTO_MS } from '@/lib/pagos/intentos'
import { soltarCopiaMenu } from '@/lib/copiaMenu'

// CIERRE 8 — ELIMINAR LA CUENTA. Reemplaza el borrado desde el navegador, que
// ignoraba todos los errores y dejaba fotos y usuario.
//   1. eliminar_restaurante_con_archivo: archiva la evidencia y borra el
//      restaurante en UNA transaccion. Si algo falla ahi, no cambia nada.
//   2. completarBorrado: fotos y usuario de Auth.
// Responde ok SOLO si todo termino. Se puede reintentar; si el dueno no vuelve,
// el cron termina lo que quede.
//
// Identidad SIEMPRE de la sesion. restauranteId del body NO decide a quien se
// borra: solo sirve para NEGARSE a borrar un restaurante distinto del que el
// dueno tenia en pantalla (un reintento desde una pestana vieja, cuando ya creo
// uno nuevo).

export const maxDuration = 60

const ETQ = 'cuenta/eliminar'
const MSG_INICIADO = 'Hay un cobro de tu plan en proceso. Espera a que se confirme e intenta de nuevo mañana.'
const MSG_REVISION = `Estamos revisando el último cobro de tu plan. Escríbenos a ${CONTACTO_EMAIL} y lo resolvemos antes de eliminar tu cuenta.`
const MSG_PAGO_ABIERTO = 'Abriste un pago hace menos de una hora. Espera una hora e intenta de nuevo, para no perder el registro si alcanzaste a pagar.'
const MSG_SIN_TERMINAR = 'No pudimos terminar de eliminar tu cuenta. Intenta de nuevo.'

const sinTerminar = () => NextResponse.json({ error: MSG_SIN_TERMINAR }, { status: 500 })

export async function POST(request: Request) {
  let body: unknown
  try {
    body = await request.json()
  } catch {
    return NextResponse.json({ error: 'Body invalido' }, { status: 400 })
  }
  const { confirmacion, restauranteId } = (body ?? {}) as Record<string, unknown>
  if (confirmacion !== 'ELIMINAR' || typeof restauranteId !== 'string' || !restauranteId) {
    return NextResponse.json({ error: 'Falta la confirmación.' }, { status: 400 })
  }

  const supabase = await createClient()
  const { data: { user } } = await supabase.auth.getUser()
  if (!user?.email) {
    return NextResponse.json({ error: 'No autenticado' }, { status: 401 })
  }

  const admin = createAdminClient()
  const { data: rest, error: errRest } = await admin
    .from('restaurantes')
    .select('id, slug')
    .eq('usuario_id', user.id)
    .maybeSingle()
  if (errRest) {
    console.error(`[${ETQ}] lectura de restaurante fallo:`, errRest.message)
    return sinTerminar()
  }

  // Sin restaurante, o con otro distinto: es un reintento, solo falta terminar.
  if (rest && rest.id === restauranteId) {
    // Un pago manual recien abierto (CIERRE 9): puede estar pagandolo en otra
    // pestana, y al borrar la cuenta se iria el unico registro de ese pago.
    const { data: abiertos, error: errIntentos } = await admin
      .from('intentos_pago')
      .select('id')
      .eq('restaurante_id', rest.id)
      .eq('estado', 'ABIERTO')
      .gt('creado_en', new Date(Date.now() - EDAD_MINIMA_INTENTO_MS).toISOString())
      .limit(1)
    if (errIntentos) {
      console.error(`[${ETQ}] lectura de intentos fallo restaurante=${rest.id}:`, errIntentos.message)
      return sinTerminar()
    }
    if (abiertos && abiertos.length > 0) return NextResponse.json({ error: MSG_PAGO_ABIERTO }, { status: 409 })

    const { data: resultado, error } = await admin.rpc('eliminar_restaurante_con_archivo', {
      p_usuario_id: user.id,
      p_email: user.email,
    })
    if (error) {
      console.error(`[${ETQ}] la transaccion fallo restaurante=${rest.id}:`, error.message)
      return sinTerminar()
    }
    if (resultado === 'cobro_iniciado' || resultado === 'cobro_revision') {
      console.info(`[${ETQ}] rechazado por ${resultado} restaurante=${rest.id}`)
      return NextResponse.json(
        { error: resultado === 'cobro_revision' ? MSG_REVISION : MSG_INICIADO },
        { status: 409 }
      )
    }
    if (resultado !== 'eliminado' && resultado !== 'sin_restaurante') {
      console.error(`[${ETQ}] resultado inesperado restaurante=${rest.id}`)
      return sinTerminar()
    }
    soltarCopiaMenu(rest.slug as string)
    console.info(`[${ETQ}] restaurante archivado y borrado restaurante=${rest.id}`)
  }

  const final = await completarBorrado(admin, user.id, ETQ)
  if (final === 'incompleto') return sinTerminar()
  return NextResponse.json({ ok: true, usuarioConservado: final === 'usuario_conservado' })
}
