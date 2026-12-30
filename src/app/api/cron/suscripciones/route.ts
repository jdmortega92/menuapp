import { NextResponse } from 'next/server'
import { timingSafeEqual } from 'node:crypto'
import { createAdminClient } from '@/lib/supabase-admin'
import { fechaColombia } from '@/lib/fechas'
import { finDeGracia } from '@/lib/limiteGratis'
import {
  cambioProgramadoVencido,
  debeExpirar,
  debeCobrarse,
  esBajadaDePlan,
  fechaCalendario,
  DIAS_ANTES_DE_COBRAR,
  type FuenteCobrable,
} from '@/lib/suscripciones'
import { notificarPlanVencido, notificarCambioAplicado } from '@/lib/email/notificaciones'
import { enviarAlertaRevision } from '@/lib/email/alertaAdmin'
import { centavosDe, type Periodo } from '@/lib/planes'
import { construirReferenciaAutomatica, firmaIntegridad } from '@/lib/wompi'
import { cobrarConFuente, credencialesListas } from '@/lib/wompiApi'
import { entornoParaCobrarActual } from '@/lib/wompiEntorno'
import { registrarConsentimiento } from '@/lib/consentimientos'
import { alcanzaParaCobrar } from '@/lib/pagos/presupuestoCron'
import { cobroAutomaticoHabilitado } from '@/lib/frenoCobro'
import { clasificarPost, MOTIVO_SIN_TX_ID } from '@/lib/pagos/cobroEstado'
import { fallarCobroAutomatico } from '@/lib/pagos/cobroFallido'
import { conciliarCobros, type ResumenConciliacion } from '@/lib/pagos/conciliarCobros'
import type { FilaRevision } from '@/lib/pagos/conciliacion'
import { completarBorrado } from '@/lib/cuenta/completarBorrado'
import type { Plan } from '@/types'

// F4.b-2: EJECUTOR del ciclo de vida de la suscripcion. Lo invoca Vercel Cron
// (GET diario, "0 5 * * *" UTC = medianoche COT; ver vercel.json). Es el UNICO
// escritor del estado efectivo: los gates del producto siguen leyendo rest.plan
// tal cual, sin logica de fechas en ningun lado (una sola fuente de verdad).
//
// CONCILIACION PRIMERO (CIERRE 5b): antes de A/B/C, y aunque el freno del cobro
// este puesto, se revisan los cobros INICIADO de hace mas de una hora con un GET
// a Wompi (lib/pagos/conciliarCobros). Solo lee y cierra: jamas cobra.
//
// Tres barridos, todos RECONCILIADORES (<= y <, nunca "== hoy"): Vercel no
// reintenta una corrida fallida y la entrega es best-effort (puede saltarse o
// duplicar una ejecucion), asi que cada pasada tiene que arreglar TODO lo
// pendiente y ser idempotente. Correr dos veces el mismo dia no cambia nada:
// tras el primer barrido las filas ya no califican para el segundo.
//
// ┌─ EL ORDEN DE LOS BARRIDOS ES UNA REGLA DE NEGOCIO, NO UN DETALLE ─────────┐
// │ A cambios agendados -> B expirar -> C COBRAR. NO SE REORDENA.            │
// │                                                                          │
// │ C VA DE ULTIMO PORQUE:                                                   │
// │  - despues de A: una cancelacion que vence hoy YA bajo el plan cuando C   │
// │    mira la fila, asi que a quien cancelo no se le cobra. Cobrar antes de  │
// │    A le cobraria a alguien un plan que ya cancelo — el unico bug de esta  │
// │    familia que se mide en pesos (riesgo #4 de F4.c-1).                    │
// │  - despues de B: una fila ya vencida cae a gratis antes de que C la vea,  │
// │    asi que C jamas cobra una suscripcion que ya caduco.                   │
// │                                                                          │
// │ El orden NO es la unica defensa, a proposito: debeCobrarse tambien        │
// │ devuelve false con plan_programado pendiente y exige plan_expira >= hoy.  │
// │ El orden y la regla dicen lo mismo dos veces porque el orden vive en el   │
// │ llamador y una edicion futura puede invertirlo sin saber lo que rompe.    │
// └──────────────────────────────────────────────────────────────────────────┘
//
// fue_pago NO se toca en ninguna rama: es un latch one-way (STRATEGIC.2) y
// resetearlo volveria PUBLICAS las fotos que fotosGate mantiene ocultas para
// cuentas que bajaron de plan — seria una fuga de datos, no solo un bug de plan.
//
// Y LA REGLA MADRE DEL BARRIDO C (F4.c-2/Q2): EL CRON SOLO INICIA EL COBRO.
// Aqui NO se escribe plan, ni periodo_plan, ni plan_expira, ni fue_pago, ni una
// factura, y la respuesta de la API NO se interpreta como autorizacion (llega
// 201 con status "PENDING"). Quien otorga el plan es el webhook ya probado en
// produccion, que es el unico que ve el estado final de la transaccion.

// Segundos. Tiene que ser un literal (Next lo lee al compilar) e igual a
// DURACION_CRON_MS de lib/pagos/presupuestoCron: un test lo vigila.
export const maxDuration = 300

// Borrados de cuenta a medias por corrida, y hasta que punto de la corrida se
// empieza uno (CIERRE 8).
const MAX_BORRADOS = 20
const LIMITE_BORRADOS_MS = 240_000

// Se responde 200 con resumen aun con fallos parciales (Vercel no reintenta: un
// 500 solo pierde el trabajo que si salio). 500 se reserva para "no se pudo ni
// arrancar" (sin secreto, o el reloj COT no produjo una fecha usable).
interface Resumen {
  fecha: string
  aplicados: number
  expirados: number
  cobrosIniciados: number
  cobrosFallidos: number
  /** Cobros del barrido C con resultado desconocido o sin tx id (CIERRE 5b). */
  cobrosRevision: number
  /** Cobros que no se empezaron porque no cabian en la corrida (CIERRE 6b). */
  cobrosAplazados: number
  fallidos: number
  correosFallidos: number
  /** Cuentas eliminadas a medias que esta corrida termino (CIERRE 8). */
  borradosTerminados: number
  /** Filas vencidas del archivo de cuentas que se borraron (CIERRE 8). */
  archivoPurgado: number
  conciliacion: ResumenConciliacion | null
}

export async function GET(request: Request) {
  const inicioCorrida = Date.now()
  // ── Guardia del secreto ──
  // .trim(): un valor pegado en Vercel con espacio/newline pasaria el chequeo de
  // "existe" y romperia la comparacion (misma clase de bug que ya nos mordio en
  // wompi/checkout). Solo se loguea que FALTA (S-1, CIERRE 5a): ni el valor
  // ni su longitud.
  const secret = (process.env.CRON_SECRET ?? '').trim()
  if (!secret) {
    console.error('[cron/suscripciones] falta CRON_SECRET')
    return NextResponse.json({ error: 'No configurado' }, { status: 500 })
  }

  // Comparacion TIMING-SAFE del header que manda Vercel ("Authorization:
  // Bearer <CRON_SECRET>"), nunca === sobre strings.
  const recibido = (request.headers.get('authorization') ?? '').trim()
  const esperado = `Bearer ${secret}`
  const a = Buffer.from(esperado, 'utf8')
  const b = Buffer.from(recibido, 'utf8')
  if (a.length !== b.length || !timingSafeEqual(a, b)) {
    return NextResponse.json({ error: 'No autorizado' }, { status: 401 })
  }

  // ── "Hoy" en Colombia ──
  // PRIMER uso server-side del formateador Intl con timeZone America/Bogota: si
  // el runtime no trae ICU completo esto degradaria en silencio a UTC y expiraria
  // gente un dia antes (familia BL.29). Se ASERTA la forma antes de escribir nada.
  const hoy = fechaColombia()
  if (!/^\d{4}-\d{2}-\d{2}$/.test(hoy)) {
    console.error('[cron/suscripciones] fechaColombia() no devolvio YYYY-MM-DD; se aborta sin escribir')
    return NextResponse.json({ error: 'Reloj COT no disponible' }, { status: 500 })
  }

  const admin = createAdminClient()
  const resumen: Resumen = {
    fecha: hoy,
    aplicados: 0,
    expirados: 0,
    cobrosIniciados: 0,
    cobrosFallidos: 0,
    cobrosRevision: 0,
    cobrosAplazados: 0,
    fallidos: 0,
    correosFallidos: 0,
    borradosTerminados: 0,
    archivoPurgado: 0,
    conciliacion: null,
  }
  // Filas que entraron a REVISION en ESTA corrida (conciliacion y barrido C):
  // salen en UN correo a ALERTAS_EMAIL al final. Los logs de Vercel Hobby
  // duran ~1 hora; REVISION no puede vivir solo ahi.
  const alertas: FilaRevision[] = []

  // Destinatario SIEMPRE desde nuestros datos: usuario_id -> auth.users. Jamas
  // de un payload. Misma regla que /api/emails y el webhook de Wompi.
  async function emailDelDueno(usuarioId: string | null | undefined): Promise<string | undefined> {
    if (!usuarioId) return undefined
    const { data, error } = await admin.auth.admin.getUserById(usuarioId)
    if (error) {
      console.error('[cron/suscripciones] lookup del dueno fallo:', error.message)
      return undefined
    }
    return data?.user?.email ?? undefined
  }

  // Evidencia REVOCADO al apagar el cobro automatico (barridos A y B). Se enlaza
  // la fuente viva si existe. Nunca lanza ni revierte el desarme.
  async function registrarRevocado(restauranteId: string, motivo: string) {
    try {
      const { data: fuenteViva } = await admin
        .from('fuentes_pago')
        .select('id')
        .eq('restaurante_id', restauranteId)
        .eq('estado', 'AVAILABLE')
        .eq('predeterminada', true)
        .maybeSingle()
      await registrarConsentimiento(
        admin,
        { restauranteId, fuentePagoId: fuenteViva?.id ?? null, evento: 'REVOCADO', motivo },
        'cron/suscripciones'
      )
    } catch {
      console.error(`[cron/suscripciones] consentimiento REVOCADO lanzo restaurante=${restauranteId}`)
    }
  }

  // ── Conciliacion (CIERRE 5b) ── ANTES DE TODO, CON O SIN FRENO ──
  // Aislada: si revienta, los barridos A/B/C corren igual.
  try {
    resumen.conciliacion = await conciliarCobros(admin, alertas)
  } catch {
    console.error('[cron/suscripciones] la conciliacion lanzo; se sigue con los barridos')
    resumen.fallidos++
  }

  // ── Barrido A: aplicar cambios agendados (F4.b-1) ── PRIMERO SIEMPRE ──
  // El filtro SQL acota; la decision final la toma la regla pura (misma
  // convencion de fechas que el resto del repo, sin depender del casteo de
  // Postgres entre date y timestamptz).
  //
  // VA PRIMERO POR DOS RAZONES, y hoy pesa mas la segunda:
  //  1. (F4.b-2) una fila que hoy bajo a gratis ya no califica para B, asi que
  //     nadie recibe dos correos por el mismo evento.
  //  2. (F4.c-5) una CANCELACION que vence hoy tiene que estar aplicada ANTES
  //     de que el barrido C mire la fila. Cobrarle a alguien el plan que
  //     cancelo es el peor bug de este archivo, y se evita aqui.
  // Aislado (C-9): un throw aqui no se lleva los barridos siguientes.
  try {
    const { data: programados, error: errProgramados } = await admin
      .from('restaurantes')
      .select('id, plan, plan_programado, fecha_cambio_programado, usuario_id, cobro_automatico, fue_pago, plan_expira')
      .not('plan_programado', 'is', null)
      .lte('fecha_cambio_programado', hoy)

    if (errProgramados) {
      // No aborta la corrida: el barrido B es independiente y puede salvarse.
      console.error('[cron/suscripciones] lectura de cambios agendados fallo:', errProgramados.message)
      resumen.fallidos++
    }

    for (const fila of programados ?? []) {
      try {
        if (!cambioProgramadoVencido(fila.fecha_cambio_programado, hoy)) continue
        const planNuevo = fila.plan_programado as string
        const planAnterior = (fila.plan as string | null) ?? 'gratis'

        // VALIDACION ANTES DE ESCRIBIR (D-CRIT-1). plan_programado es una columna
        // que el dueno puede escribir desde su sesion; aplicarla tal cual convertia
        // al cron en la forma de regalarse un plan pago. Aqui SOLO se aplica una
        // bajada estricta segun la lista cerrada de lib/planes. El mismo plan se
        // limpia sin tocar plan (no hay nada que aplicar); cualquier otra cosa
        // (subida, string desconocido) no se escribe y se cuenta como fallo.
        if (!esBajadaDePlan(fila.plan as string | null, planNuevo)) {
          if (planNuevo === fila.plan) {
            const { data: limpiadas, error: errLimpiar } = await admin
              .from('restaurantes')
              .update({ plan_programado: null, fecha_cambio_programado: null })
              .eq('id', fila.id)
              .eq('plan', fila.plan)
              .eq('plan_programado', fila.plan_programado)
              .eq('fecha_cambio_programado', fila.fecha_cambio_programado)
              .select('id')
            if (errLimpiar) {
              console.error(`[cron/suscripciones] limpiar plan_programado fallo restaurante=${fila.id}:`, errLimpiar.message)
              resumen.fallidos++
            } else if (!limpiadas || limpiadas.length === 0) {
              console.info(`[cron/suscripciones] fila cambio entre lectura y escritura restaurante=${fila.id}`)
            } else {
              console.info(`[cron/suscripciones] plan_programado igual al plan actual, limpiado restaurante=${fila.id} plan=${planNuevo}`)
            }
            continue
          }
          console.error(
            `[cron/suscripciones] plan_programado invalido restaurante=${fila.id} actual=${fila.plan} programado=${planNuevo}`
          )
          resumen.fallidos++
          continue
        }

        // DESARME AL APLICAR (F4.c-5). Cancelar ya apaga el cobro automatico en el
        // momento de cancelar (/suscripcion), asi que aqui casi siempre no hay nada
        // que apagar. Esta rama existe para las filas que se agendaron ANTES de esa
        // regla y para cualquier camino futuro que agende una bajada sin pasar por
        // esa pantalla: el sitio donde la cancelacion SE APLICA es el ultimo que
        // puede garantizar que nadie termina en gratis con la bandera armada.
        // Solo para bajadas a gratis: un cambio agendado ENTRE planes pagos (que
        // hoy no existe) no es una cancelacion y no debe tocar el opt-in.
        const desarmaCobro = planNuevo === 'gratis' && fila.cobro_automatico === true

        // ESCRITURA CONDICIONAL (D-CRIT-3): el update exige que la fila siga siendo
        // la que se leyo (plan, plan_programado y fecha). Si un pago APPROVED entro
        // a mitad del barrido, el webhook ya limpio plan_programado y aqui no se
        // escribe nada: aplicar la bajada vieja dejaria en gratis a alguien que
        // acaba de pagar, y nada lo restauraria.
        // fila.plan nunca es null aqui: esBajadaDePlan(null, x) es false.
        const { data: aplicadas, error } = await admin
          .from('restaurantes')
          .update({
            plan: planNuevo,
            plan_programado: null,
            fecha_cambio_programado: null,
            ...(desarmaCobro ? { cobro_automatico: false, cobro_automatico_desde: null } : {}),
          })
          .eq('id', fila.id)
          .eq('plan', fila.plan)
          .eq('plan_programado', fila.plan_programado)
          .eq('fecha_cambio_programado', fila.fecha_cambio_programado)
          .select('id')
        if (error) {
          // Una fila rota no puede tumbar el barrido: se cuenta y se sigue.
          console.error(`[cron/suscripciones] aplicar cambio fallo restaurante=${fila.id}:`, error.message)
          resumen.fallidos++
          continue
        }
        if (!aplicadas || aplicadas.length === 0) {
          // Sin correo ni evidencia: no paso nada que contar.
          console.info(`[cron/suscripciones] fila cambio entre lectura y escritura restaurante=${fila.id}`)
          continue
        }
        resumen.aplicados++

        // Evidencia del desarme, con el MISMO peso que le da la ruta del opt-in:
        // toda salida del cobro automatico deja una fila REVOCADO en la bitacora
        // append-only, sin importar quien la ejecute. Se enlaza la fuente viva si
        // existe (aqui puede no haberla: quitar el metodo tambien apaga el opt-in).
        // Si el insert falla NO se revierte el desarme — dejar a alguien con el
        // cobro armado porque no pudimos escribir un log es peor que perder
        // evidencia; misma decision que en /api/wompi/cobro-automatico.
        if (desarmaCobro) {
          await registrarRevocado(fila.id as string, 'suscripcion_cancelada')
          console.info(`[cron/suscripciones] cobro automatico apagado al aplicar cancelacion restaurante=${fila.id}`)
        }

        const to = await emailDelDueno(fila.usuario_id as string | null)
        if (to) {
          try {
            const graciaHasta = finDeGracia({ ...fila, plan: planNuevo }, hoy)
            await notificarCambioAplicado({ to, planAnterior, planNuevo, graciaHasta, fuePago: fila.fue_pago === true })
          } catch {
            // El cambio ya se aplico: el correo nunca revierte ni aborta.
            resumen.correosFallidos++
            console.error(`[cron/suscripciones] email de cambio aplicado fallo restaurante=${fila.id}`)
          }
        } else {
          resumen.correosFallidos++
          console.error(`[cron/suscripciones] sin destinatario para cambio aplicado restaurante=${fila.id}`)
        }
      } catch {
        // Una fila que lanza no corta el resto del barrido.
        console.error(`[cron/suscripciones] fila de cambio agendado lanzo restaurante=${fila.id}`)
        resumen.fallidos++
      }
    }
  } catch {
    console.error('[cron/suscripciones] el barrido de cambios agendados lanzo; se sigue con el siguiente')
    resumen.fallidos++
  }

  // ── Barrido B: expirar planes pagos vencidos ── SEGUNDO ──
  // Corre DESPUES de A a proposito: una fila que hoy bajo a gratis ya no
  // califica aqui, asi que nadie recibe dos correos por el mismo evento.
  // Y ANTES de C: asi una fila ya vencida esta en gratis cuando C la mira, y C
  // nunca cobra una suscripcion caducada.
  // Aislado (C-9): un throw aqui no se lleva los barridos siguientes.
  try {
    const { data: vencidos, error: errVencidos } = await admin
      .from('restaurantes')
      .select('id, plan, plan_expira, usuario_id, cobro_automatico, fue_pago')
      .neq('plan', 'gratis')
      .not('plan_expira', 'is', null)
      .lt('plan_expira', hoy)

    if (errVencidos) {
      console.error('[cron/suscripciones] lectura de vencidos fallo:', errVencidos.message)
      resumen.fallidos++
    }

    for (const fila of vencidos ?? []) {
      try {
        if (!debeExpirar(fila.plan as string, fila.plan_expira as string, hoy)) continue
        const planAnterior = fila.plan as string

        // plan_expira NO se limpia: queda como registro historico de hasta cuando
        // estuvo pago (lo lee /suscripcion para decir "Tu plan venció el ...").
        //
        // ESCRITURA CONDICIONAL (D-CRIT-3): el mismo predicado que eligio la fila.
        // Si una renovacion APPROVED movio plan_expira mientras el barrido mandaba
        // correos, la fila ya no esta vencida y no se baja a gratis.
        //
        // DESARME AL VENCER (C-7, CIERRE 6b): sin esto la bandera quedaba armada
        // en gratis y, al volver a un plan pago, cobraba sin una nueva
        // autorizacion. Se apaga siempre, aunque la lectura la viera apagada.
        const { data: expiradas, error } = await admin
          .from('restaurantes')
          .update({ plan: 'gratis', cobro_automatico: false, cobro_automatico_desde: null })
          .eq('id', fila.id)
          .neq('plan', 'gratis')
          .lt('plan_expira', hoy)
          .select('id')
        if (error) {
          console.error(`[cron/suscripciones] expirar fallo restaurante=${fila.id}:`, error.message)
          resumen.fallidos++
          continue
        }
        if (!expiradas || expiradas.length === 0) {
          console.info(`[cron/suscripciones] fila cambio entre lectura y escritura restaurante=${fila.id}`)
          continue
        }
        resumen.expirados++
        if (fila.cobro_automatico === true) {
          await registrarRevocado(fila.id as string, 'plan_vencido')
          console.info(`[cron/suscripciones] cobro automatico apagado al vencer el plan restaurante=${fila.id}`)
        }

        const to = await emailDelDueno(fila.usuario_id as string | null)
        if (to) {
          try {
            const graciaHasta = finDeGracia({ ...fila, plan: 'gratis' }, hoy)
            await notificarPlanVencido({ to, planAnterior, graciaHasta, fuePago: fila.fue_pago === true })
          } catch {
            resumen.correosFallidos++
            console.error(`[cron/suscripciones] email de vencimiento fallo restaurante=${fila.id}`)
          }
        } else {
          resumen.correosFallidos++
          console.error(`[cron/suscripciones] sin destinatario para vencimiento restaurante=${fila.id}`)
        }
      } catch {
        // Una fila que lanza no corta el resto del barrido.
        console.error(`[cron/suscripciones] fila de vencimiento lanzo restaurante=${fila.id}`)
        resumen.fallidos++
      }
    }
  } catch {
    console.error('[cron/suscripciones] el barrido de vencimientos lanzo; se sigue con el siguiente')
    resumen.fallidos++
  }

  // ── Barrido C: INICIAR el cobro automatico (F4.c-5) ── TERCERO, SIEMPRE ──
  // Ver el bloque de ORDEN al tope del archivo antes de mover esto de sitio.
  //
  // Lo que este barrido hace y lo que NO:
  //   HACE: elegir filas con debeCobrarse, reclamar el periodo (latch), firmar y
  //         mandar UN POST /v1/transactions por fila.
  //   NO HACE: escribir plan/periodo_plan/plan_expira/fue_pago, insertar
  //         facturas, ni tratar el 201 como "cobrado" (llega PENDING). Eso es
  //         del webhook. Aqui es donde habria vivido un doble otorgamiento y
  //         queda eliminado por diseno (F4.c-2/Q2).
  //
  // Sin llave privada NO se intenta nada: se salta el barrido entero en vez de
  // fallar fila por fila (y ensuciar el latch de todo el mundo con un error de
  // configuracion nuestro).
  //
  // FRENO DE EMERGENCIA (CIERRE 4): con NEXT_PUBLIC_COBRO_AUTOMATICO distinto
  // de 'true' el barrido C no corre EN ABSOLUTO: ni reclamo de latch ni llamada
  // a Wompi. Las filas con cobro_automatico=true simplemente no se cobran.
  // Los barridos A y B ya corrieron arriba, como siempre.
  const cobroHabilitado = cobroAutomaticoHabilitado()
  if (!cobroHabilitado) {
    console.info('[cron/suscripciones] cobro automatico DESHABILITADO (NEXT_PUBLIC_COBRO_AUTOMATICO != true): barrido de cobros omitido')
  } else if (credencialesListas('cron/suscripciones', ['privada'])) {
    const secretoIntegridad = (process.env.WOMPI_INTEGRITY_SECRET ?? '').trim()
    if (!secretoIntegridad) {
      // Sin firma Wompi responde 422 ("Firma de integridad requerida no
      // enviada"): mejor no tocar a nadie que quemarle el latch a cada fila.
      console.error('[cron/suscripciones] falta WOMPI_INTEGRITY_SECRET; no se intenta ningun cobro')
      resumen.fallidos++
    } else if (!entornoParaCobrarActual().ok) {
      // Sin entorno coherente pedir() no manda el POST y devuelve 500, que el
      // barrido leeria como "resultado desconocido" en cada fila. Se corta aqui.
      // Tambien si un secreto es de otro entorno (N5, CIERRE 6b).
      console.error('[cron/suscripciones] entorno de Wompi no resuelto; no se intenta ningun cobro')
      resumen.fallidos++
    } else {
      // Aislado: un throw aqui no se lleva la linea de resumen ni la alerta.
      try {
        await barridoCobros(secretoIntegridad)
      } catch {
        console.error('[cron/suscripciones] el barrido de cobros lanzo')
        resumen.fallidos++
      }
    }
  } else {
    console.error('[cron/suscripciones] sin llave privada; no se intenta ningun cobro')
    resumen.fallidos++
  }

  async function barridoCobros(secretoIntegridad: string) {
    // El filtro SQL solo ACOTA (baratamente) y jamas decide: la palabra final es
    // siempre de debeCobrarse, que es pura y esta testeada. Se piden filas con
    // cobro automatico y vencimiento dentro de la ventana [hoy, hoy+N].
    // Las dos lecturas llevan UN reintento (CIERRE 5b): un error transitorio
    // aqui significa "nadie se renueva hoy".
    const limite = sumarDias(hoy, DIAS_ANTES_DE_COBRAR)
    const leerCandidatos = () =>
      admin
        .from('restaurantes')
        .select('id, plan, periodo_plan, plan_expira, cobro_automatico, plan_programado, usuario_id')
        .eq('cobro_automatico', true)
        .neq('plan', 'gratis')
        .not('plan_expira', 'is', null)
        .gte('plan_expira', hoy)
        .lte('plan_expira', limite)
    let lecturaCandidatos = await leerCandidatos()
    if (lecturaCandidatos.error) lecturaCandidatos = await leerCandidatos()
    const { data: candidatos, error: errCandidatos } = lecturaCandidatos

    if (errCandidatos) {
      console.error('[cron/suscripciones] lectura de candidatos a cobro fallo:', errCandidatos.message)
      resumen.fallidos++
      return
    }
    if (!candidatos || candidatos.length === 0) return

    // Las fuentes se leen en UNA consulta aparte, no con un embed de PostgREST:
    // el embed depende de que se detecte la relacion por FK y de como se nombre,
    // y una consulta que se rompe en silencio aqui significa "nadie se renueva"
    // sin ningun error visible. Dos consultas explicitas, N filas, 2 viajes.
    const ids = candidatos.map((f) => f.id as string)
    const leerFuentes = () =>
      admin
        .from('fuentes_pago')
        .select('id, restaurante_id, estado, predeterminada, wompi_payment_source_id, ultimo_cobro_periodo')
        .in('restaurante_id', ids)
        .eq('estado', 'AVAILABLE')
        .eq('predeterminada', true)
    let lecturaFuentes = await leerFuentes()
    if (lecturaFuentes.error) lecturaFuentes = await leerFuentes()
    const { data: fuentes, error: errFuentes } = lecturaFuentes

    if (errFuentes) {
      console.error('[cron/suscripciones] lectura de fuentes de pago fallo:', errFuentes.message)
      resumen.fallidos++
      return
    }

    const porRestaurante = new Map<string, (FuenteCobrable & { id: string })>()
    for (const f of fuentes ?? []) {
      // El indice unico parcial garantiza UNA predeterminada por restaurante,
      // asi que aqui nunca hay que elegir; si algun dia hubiera dos, quedarse
      // con la primera es preferible a cobrar dos veces.
      const rid = f.restaurante_id as string
      if (!porRestaurante.has(rid)) {
        porRestaurante.set(rid, {
          id: f.id as string,
          estado: f.estado as string,
          predeterminada: f.predeterminada as boolean,
          wompi_payment_source_id: f.wompi_payment_source_id as number | null,
          ultimo_cobro_periodo: f.ultimo_cobro_periodo as string | null,
        })
      }
    }

    // Primero quien vence antes: si no alcanza el tiempo, los que quedan son los
    // que tienen mas corridas por delante.
    const enOrden = [...candidatos].sort((x, y) =>
      fechaCalendario(x.plan_expira as string).localeCompare(fechaCalendario(y.plan_expira as string))
    )
    for (const fila of enOrden) {
      // Una fila rota JAMAS tumba el barrido: el resto de la gente tiene que
      // poder renovarse aunque esta fila explote. Si explota despues del
      // reclamo, la fila queda INICIADO y la conciliacion la ve en una hora.
      try {
        await cobrarFila(fila, porRestaurante.get(fila.id as string) ?? null)
      } catch {
        console.error(`[cron/suscripciones] fila de cobro lanzo restaurante=${fila.id}`)
        resumen.fallidos++
      }
    }

    async function cobrarFila(
      fila: NonNullable<typeof candidatos>[number],
      fuente: (FuenteCobrable & { id: string }) | null
    ) {
      const restauranteId = fila.id as string

      if (!debeCobrarse({ ...fila, fuente }, hoy)) return

      // TIEMPO (CIERRE 6b), ANTES del reclamo: un cobro que no cabe entero no se
      // empieza. Sin reclamo, la corrida de manana lo toma normal.
      if (!alcanzaParaCobrar(Date.now() - inicioCorrida)) {
        resumen.cobrosAplazados++
        console.error(`[cron/suscripciones] sin tiempo para cobrar, queda para la proxima corrida restaurante=${restauranteId}`)
        return
      }

      // A partir de aqui los tipos ya estan garantizados por la regla.
      const plan = fila.plan as Plan
      const periodo = fila.periodo_plan as Periodo
      const periodoFacturado = fechaCalendario(fila.plan_expira as string)
      const montoCentavos = centavosDe(plan, periodo)
      const paymentSourceId = fuente!.wompi_payment_source_id as number
      const fuenteId = fuente!.id

      // La referencia se arma ANTES del reclamo y se guarda EN el reclamo
      // (CIERRE 5b): es determinista (periodo, no timestamp), asi que la que
      // queda en la fila es exactamente la que va a ver Wompi, y la
      // conciliacion puede verificar que la transaccion es la nuestra.
      const reference = construirReferenciaAutomatica({
        restauranteId,
        plan,
        periodo,
        periodoFacturado,
      })

      // ── RECLAMO DEL PERIODO, ANTES DE TOCAR A WOMPI ──
      // Compare-and-swap sobre ultimo_cobro_periodo: si dos corridas del cron se
      // solapan, solo UNA se lleva el periodo y la otra ve 0 filas y se va.
      // Marcar ANTES de cobrar es deliberado y asimetrico: si el proceso muere
      // entre el reclamo y el POST, esta fila NO se cobra este periodo (y la
      // conciliacion la pasa a REVISION por no tener tx id). Al reves (marcar
      // despues) una caida entre el POST y la escritura dejaria la puerta
      // abierta a un segundo cobro manana. Perder una renovacion se arregla con
      // un correo; cobrar dos veces se arregla devolviendo plata.
      // periodoFacturado sale de fechaCalendario: es 'YYYY-MM-DD' validado, por
      // eso puede interpolarse en el filtro .or() sin riesgo.
      const marcaTiempo = new Date().toISOString()
      const { data: reclamada, error: errReclamo } = await admin
        .from('fuentes_pago')
        .update({
          ultimo_cobro_periodo: periodoFacturado,
          ultimo_cobro_estado: 'INICIADO',
          ultimo_cobro_error: null,
          ultimo_cobro_en: marcaTiempo,
          ultimo_cobro_referencia: reference,
          ultimo_cobro_tx_id: null,
          updated_at: marcaTiempo,
        })
        .eq('id', fuenteId)
        .eq('estado', 'AVAILABLE')
        .or(`ultimo_cobro_periodo.is.null,ultimo_cobro_periodo.neq.${periodoFacturado}`)
        .select('id')

      if (errReclamo) {
        console.error(`[cron/suscripciones] reclamo de cobro fallo restaurante=${restauranteId}:`, errReclamo.message)
        resumen.fallidos++
        return
      }
      if (!reclamada || reclamada.length === 0) {
        // Otra corrida ya se llevo este periodo. Es la idempotencia
        // funcionando, no un fallo: ni se cuenta ni se avisa.
        console.info(`[cron/suscripciones] cobro ya reclamado restaurante=${restauranteId}`)
        return
      }

      // Destinatario y customer_email SIEMPRE desde NUESTROS datos. Wompi exige
      // customer_email en la transaccion; ese valor sale de auth.users, nunca de
      // un payload (misma regla de identidad que el webhook y /api/emails).
      const email = await emailDelDueno(fila.usuario_id as string | null)

      // Rechazo DEFINITIVO (no hubo cobro): FALLIDO por el camino compartido
      // (lib/pagos/cobroFallido), y el correo al dueno SOLO si este llamador
      // gano el compare-and-swap. El latch no se suelta y facturas no se toca:
      // ver el encabezado de ese modulo.
      const fallar = async (razon: string) => {
        resumen.cobrosFallidos++
        console.error(`[cron/suscripciones] cobro fallido restaurante=${restauranteId} causa=${razon}`)
        const r = await fallarCobroAutomatico(admin, {
          fuenteId,
          restauranteId,
          periodoFacturado,
          destino: 'FALLIDO',
          motivo: razon,
          etiqueta: 'cron/suscripciones',
          aviso: { plan, periodo, destino: email ?? null },
        })
        if (r.correo === 'sin_destinatario' || r.correo === 'fallo') resumen.correosFallidos++
      }

      // Resultado DESCONOCIDO (el cobro pudo haber entrado): REVISION, SIN
      // correo al dueno (decirle "no se te cobro nada" podria ser falso) y a la
      // alerta del admin de esta corrida.
      const revisar = async (motivo: string) => {
        resumen.cobrosRevision++
        console.error(`[cron/suscripciones] cobro en REVISION restaurante=${restauranteId} causa=${motivo}`)
        const r = await fallarCobroAutomatico(admin, {
          fuenteId,
          restauranteId,
          periodoFacturado,
          destino: 'REVISION',
          motivo,
          etiqueta: 'cron/suscripciones',
        })
        if (r.marca === 'marcado') alertas.push({ restauranteId, motivo, referencia: reference, txId: null })
      }

      if (!email) {
        // Sin correo del dueno no hay customer_email valido que mandarle a
        // Wompi. Se trata como fallo (y el aviso, obviamente, tampoco sale).
        await fallar('sin email del dueno')
        return
      }

      const signature = firmaIntegridad({
        reference,
        amountInCents: montoCentavos,
        currency: 'COP',
        secret: secretoIntegridad,
      })

      let post
      try {
        post = clasificarPost(
          await cobrarConFuente(
            { amountInCents: montoCentavos, reference, customerEmail: email, paymentSourceId, signature },
            'cron/suscripciones'
          )
        )
      } catch {
        post = clasificarPost({ excepcion: true })
      }

      switch (post.tipo) {
        case 'desconocido':
          // Red caida, excepcion o >= 500: la peticion pudo llegar a Wompi.
          await revisar(post.motivo)
          return
        case 'rechazado':
          // 4xx. El 422 por referencia repetida cae aqui y es CORRECTO que asi
          // sea: la proteccion anti-doble-cobro de Wompi hizo su trabajo, no hay
          // nada que reintentar, y el usuario debe enterarse igual porque su
          // renovacion no ocurrio en esta corrida.
          await fallar(post.motivo)
          return
        case 'sin_tx_id':
          // 201 sin un id usable: hubo transaccion y no la podemos seguir.
          await revisar(MOTIVO_SIN_TX_ID)
          return
        case 'iniciado':
          break
      }

      // 201 con status PENDING. Esto NO es "cobrado" y NO otorga nada: el plan
      // lo escribe el webhook (o la conciliacion) cuando la transaccion llegue
      // a APPROVED. El tx id se guarda con compare-and-swap sobre la referencia
      // de ESTE reclamo y un tx id todavia vacio: si el webhook ya cerro la
      // fila no se pisa nada que importe, y si esta escritura falla la fila
      // queda INICIADO sin tx id y la conciliacion la pasa a REVISION.
      resumen.cobrosIniciados++
      const { data: conTx, error: errTx } = await admin
        .from('fuentes_pago')
        .update({ ultimo_cobro_tx_id: post.txId, updated_at: new Date().toISOString() })
        .eq('id', fuenteId)
        .eq('ultimo_cobro_periodo', periodoFacturado)
        .eq('ultimo_cobro_referencia', reference)
        .is('ultimo_cobro_tx_id', null)
        .select('id')
      if (errTx) {
        console.error(`[cron/suscripciones] tx id no se pudo guardar restaurante=${restauranteId}:`, errTx.message)
      } else if (!conTx || conTx.length === 0) {
        console.info(`[cron/suscripciones] tx id no guardado, la fila ya cambio restaurante=${restauranteId}`)
      }
      // El id de la transaccion es de Wompi, no personal: permite rastrear la
      // pareja cron->webhook en produccion.
      console.info(
        `[cron/suscripciones] cobro iniciado restaurante=${restauranteId} plan=${plan} ` +
          `periodo=${periodo} tx=${post.txId} estado=${post.estadoWompi}`
      )
    }
  }

  // Una corrida vacia legitima y una rota TIENEN que verse distinto en los logs
  // de Vercel: por eso siempre se emite la linea, con los contadores.
  console.info(
    `[cron/suscripciones] fecha=${resumen.fecha} aplicados=${resumen.aplicados} ` +
      `expirados=${resumen.expirados} cobrosIniciados=${resumen.cobrosIniciados} ` +
      `cobrosFallidos=${resumen.cobrosFallidos} cobrosRevision=${resumen.cobrosRevision} ` +
      `cobrosAplazados=${resumen.cobrosAplazados} ` +
      `fallidos=${resumen.fallidos} correosFallidos=${resumen.correosFallidos} alertas=${alertas.length}`
  )

  // UN correo por corrida al admin con todo lo que entro a REVISION. Nunca lanza.
  const alerta = await enviarAlertaRevision(alertas, 'cron/suscripciones')
  if (alerta === 'fallo' || alerta === 'sin_destino') resumen.correosFallidos++

  // ── Cuentas eliminadas (CIERRE 8) ── AL FINAL ──
  // Despues de los cobros y de la alerta: si la corrida se queda sin tiempo aqui,
  // no se pierde nada que mueva plata y manana sigue.
  try {
    await terminarBorrados()
  } catch {
    console.error('[cron/suscripciones] el barrido de cuentas eliminadas lanzo')
    resumen.fallidos++
  }

  async function terminarBorrados() {
    // 1. Borrados a medias: el restaurante ya no existe pero quedaron fotos o el
    // usuario, y el dueno no volvio a intentar. La hora de espera evita pisarse
    // con una ruta que todavia este corriendo.
    const haceUnaHora = new Date(Date.now() - 60 * 60 * 1000).toISOString()
    const { data: pendientes, error: errPendientes } = await admin
      .from('archivo_cuentas')
      .select('usuario_id')
      .eq('tipo', 'cuenta')
      .is('terminado_en', null)
      .lt('archivado_en', haceUnaHora)
      .order('archivado_en')
      .limit(MAX_BORRADOS)
    if (errPendientes) {
      console.error('[cron/suscripciones] lectura de borrados pendientes fallo:', errPendientes.message)
      resumen.fallidos++
    }
    for (const usuarioId of new Set((pendientes ?? []).map((p) => p.usuario_id as string))) {
      if (Date.now() - inicioCorrida > LIMITE_BORRADOS_MS) break
      const r = await completarBorrado(admin, usuarioId, 'cron/suscripciones')
      if (r === 'incompleto') resumen.fallidos++
      else resumen.borradosTerminados++
    }

    // 2. Archivo vencido (10 anos o 30 dias). Una 'cuenta' sin terminar NO se
    // purga: sin esa fila nadie sabria que faltan fotos por borrar.
    const { data: purgadas, error: errPurga } = await admin
      .from('archivo_cuentas')
      .delete()
      .lt('conservar_hasta', hoy)
      .or('tipo.neq.cuenta,terminado_en.not.is.null')
      .select('id')
    if (errPurga) {
      console.error('[cron/suscripciones] purga del archivo fallo:', errPurga.message)
      resumen.fallidos++
    } else {
      resumen.archivoPurgado = purgadas?.length ?? 0
    }
    console.info(
      `[cron/suscripciones] borradosTerminados=${resumen.borradosTerminados} archivoPurgado=${resumen.archivoPurgado}`
    )
  }

  return NextResponse.json({ ok: true, ...resumen, cobroAutomaticoHabilitado: cobroHabilitado }, { status: 200 })
}

/** Suma dias a una fecha calendario. Solo para ACOTAR el filtro SQL del barrido
 *  C; quien decide de verdad es debeCobrarse (que usa restarDias, su inversa).
 *  Aritmetica UTC pura sobre componentes explicitos: sin reloj ni huso. */
function sumarDias(ymd: string, dias: number): string {
  const [y, m, d] = ymd.split('-').map(Number)
  const t = new Date(Date.UTC(y, m - 1, d + dias))
  const pad = (n: number) => String(n).padStart(2, '0')
  return `${t.getUTCFullYear()}-${pad(t.getUTCMonth() + 1)}-${pad(t.getUTCDate())}`
}
