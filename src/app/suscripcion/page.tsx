'use client'

import { useState, useEffect, useRef } from 'react'
import { Check, X } from 'lucide-react'
import Icono from '@/components/ui/Icono'
import Boton from '@/components/ui/Boton'
import ErrorCarga from '@/components/ui/ErrorCarga'
import MetodoPago from '@/components/suscripcion/MetodoPago'
import { estadoRenovacion, textoCobroSinResolver, type EstadoRenovacion } from '@/lib/renovacion'
import { textoErrorConfirmacion } from '@/lib/retornoPago'
import ConfirmarEliminar from '@/components/menu-admin/ConfirmarEliminar'
import Modal from '@/components/ui/Modal'
import Link from 'next/link'
import { useRouter } from 'next/navigation'
import { useAuth } from '@/hooks'
import { useFuentePago } from '@/hooks/data/useFuentePago'
import { useCobrosPeriodo } from '@/hooks/data/useCobrosPeriodo'
import { formatoPrecio } from '@/lib/precio'
import { LISTA_PLANES, PLANES, ahorroAnual, precioDe, type Periodo } from '@/lib/planes'
import { fechaColombia, fechaLargaColombia } from '@/lib/fechas'
import { DIAS_ANTES_DE_COBRAR, fechaCancelacionProgramada, restarDias } from '@/lib/suscripciones'
import {
  calcularVencimientoCompra,
  clasificarCambio,
  esperaVencimiento,
  etiquetaPlan,
  nombreConPeriodo,
  textoEsperaVencimiento,
  type EstadoPlan,
} from '@/lib/cambioPlan'
import { cobroAutomaticoHabilitado } from '@/lib/frenoCobro'
import {
  desbloqueosConfirmados,
  leerPlanAntesDePagar,
  serializarPlanAntesDePagar,
  type FuncionPorActivar,
} from '@/lib/desbloqueos'
import type { Plan } from '@/types'

// Plan que tenia la cuenta al salir al checkout (CIERRE 5a). El webhook suele
// aplicar el pago ANTES de que el dueno vuelva, y entonces el retorno recibe
// 'duplicado' sin planAnterior: este valor es lo que permite saber si fue una
// subida y mostrar lo que se desbloqueo. Se guarda como JSON {plan, ts}
// (lib/desbloqueos): mas de 2 horas o no parseable = no se cree. Solo
// conveniencia: si falta, no hay aviso.
const CLAVE_PLAN_ANTES_DE_PAGAR = 'menuapp:planAntesDePagar'

// Retorno del checkout: 10 intentos cada 3 s (~30 s) mientras Wompi diga PENDING.
const INTENTOS_CONFIRMACION = 10
const ESPERA_CONFIRMACION_MS = 3000

type Confirmacion =
  | { estado: 'confirmando' }
  | { estado: 'aprobado'; plan: string; planExpira: string | null; desbloqueos: FuncionPorActivar[] }
  | { estado: 'en_proceso' }
  | { estado: 'rechazado' }
  | { estado: 'error'; texto: string }

export default function SuscripcionPage() {
  const router = useRouter()
  const { usuario, restaurante: rest, cargando, errorRestaurante, mutateRestaurante } = useAuth()
  const [periodo, setPeriodo] = useState<Periodo>('mensual')
  // QUE plan esta en vuelo, no un booleano global: con un solo flag compartido
  // los tres botones mostraban el label de carga a la vez. null = nada en vuelo.
  const [planEnProceso, setPlanEnProceso] = useState<Plan | null>(null)
  const [pagoProcesando, setPagoProcesando] = useState(false)
  // Confirmacion activa del pago al volver del checkout con ?id= (CIERRE 5a).
  const [confirmacion, setConfirmacion] = useState<Confirmacion | null>(null)
  // Una sola corrida por carga: StrictMode monta dos veces en dev y la URL ya
  // quedo limpia en la primera, asi que una cancelacion en el cleanup dejaria
  // el banner colgado en "Confirmando".
  const confirmacionIniciada = useRef(false)
  // Reactivar no es un cambio de plan: flag propio, fuera de planEnProceso.
  const [reactivando, setReactivando] = useState(false)
  // CONFIRM-SUSCRIPCION: bajar a Gratis termina la relacion comercial y hasta
  // hoy corria al primer clic desde DOS sitios (el boton de la card Gratis y el
  // enlace "Cancelar suscripción"). Se confirma en el ruteo, no en cada boton,
  // para que ninguna entrada quede sin puerta.
  const [confirmarCancelar, setConfirmarCancelar] = useState(false)
  // Cancelar era la unica accion de esta pagina que podia fallar EN SILENCIO
  // (los errores solo iban a consola). Desde que cancelar tambien apaga el
  // cobro automatico hay un fallo que el usuario TIENE que ver: si no pudimos
  // apagarlo, no cancelamos, y callarlo lo dejaria creyendo que si.
  const [errorCancelar, setErrorCancelar] = useState('')
  // Reactivar tambien puede fallar, y hasta CIERRE 1 fallaba en silencio.
  const [errorReactivar, setErrorReactivar] = useState('')
  // CIERRE 6a: ningun pago sale al primer clic. 'confirmar' muestra precio,
  // nuevo vencimiento y dias extra antes de ir a Wompi; 'espera' explica que
  // una bajada se elige al vencer (sin prometer un cambio agendado).
  const [hojaPlan, setHojaPlan] = useState<{ tipo: 'confirmar' | 'espera'; plan: Plan; periodo: Periodo } | null>(null)
  // El checkout fallaba en silencio (solo consola); desde 6a puede negarse a
  // proposito (cobro automatico en vuelo, bajada) y el usuario tiene que verlo.
  const [errorPago, setErrorPago] = useState('')
  // Mientras algo esta en vuelo se deshabilitan TODOS los botones (evita dobles
  // cobros), pero solo el del plan en vuelo cambia de label.
  const cambiando = planEnProceso !== null
  const planActual: Plan = rest?.plan || 'gratis'
  // periodo_plan es texto libre en DB: se estrecha a Periodo aquí (todo lo que no
  // sea 'anual' cuenta como mensual) para poder compararlo y tarifarlo sin casts.
  const periodoActual: Periodo = rest?.periodo_plan === 'anual' ? 'anual' : 'mensual'
  // La fila TAL CUAL (sin estrechar) para lib/cambioPlan: es la misma forma que
  // lee el camino compartido del pago, asi la hoja anuncia lo que se aplicara.
  const estadoActual: EstadoPlan = {
    plan: rest?.plan ?? 'gratis',
    periodo: rest?.periodo_plan ?? null,
    planExpira: rest?.plan_expira ?? null,
  }
  // Un plan pago con fecha de renovación vigente (comparación de fechas CALENDARIO
  // en COT, ambas 'YYYY-MM-DD'). Sin plan_expira se asume activo: el plan pago ya
  // está escrito y la fecha es opcional en filas anteriores al webhook.
  const planPagoActivo =
    planActual !== 'gratis' &&
    (!rest?.plan_expira || rest.plan_expira.slice(0, 10) >= fechaColombia())
  // Vencimiento VIGENTE ('' si no hay, si no calza la forma o si ya paso). Es el
  // tiempo que el usuario YA PAGO y que cancelar no puede quitarle (F4.b-1).
  const expiraYmd = (rest?.plan_expira ?? '').slice(0, 10)
  const expiraVigente =
    /^\d{4}-\d{2}-\d{2}$/.test(expiraYmd) && expiraYmd >= fechaColombia() ? expiraYmd : ''
  // Cancelar solo se AGENDA si hay plan pago con tiempo restante; sin tiempo
  // restante se mantiene la bajada inmediata de siempre. La regla vive en
  // lib/suscripciones y es la MISMA que aplica /api/suscripcion/cancelar: aqui
  // solo decide el copy de la hoja de confirmacion; quien decide de verdad es
  // el server.
  const puedeProgramar = fechaCancelacionProgramada(planActual, rest?.plan_expira, fechaColombia()) !== ''
  // Bajada ya agendada: la fila conserva plan/periodo hasta la fecha.
  const fechaProgramada = (rest?.fecha_cambio_programado ?? '').slice(0, 10)
  const hayCambioProgramado = Boolean(rest?.plan_programado && fechaProgramada)
  // Misma clave SWR que usa MetodoPago: el hook deduplica, asi que esto NO es
  // una segunda consulta ni una segunda fuente de verdad — las dos pintan la
  // misma fila.
  const { data: fuentePago, error: errorFuente } = useFuentePago(rest?.id)
  // CIERRE 9: los cobros del periodo, tambien los de un metodo ya quitado. Sin
  // esta lectura no se sabe si hay uno en curso: cuenta como "no sé".
  const { data: cobrosPeriodo, error: errorCobros } = useCobrosPeriodo(rest?.id)
  // RENOVACION AUTOMATICA REAL, evaluada POR FILA. Exige las DOS cosas: el
  // opt-in del usuario Y una fuente contra la cual cobrar. Un solo flag para
  // todo el mundo seria mentirle a la mitad, y las dos mentiras posibles duelen
  // en direcciones opuestas: prometer una renovacion que no va a ocurrir deja a
  // alguien en gratis sin avisar, y negar una que SI va a ocurrir es un cobro
  // sorpresa. Es exactamente el par de condiciones que evalua debeCobrarse.
  // Y el FRENO (CIERRE 4): con el cobro automatico deshabilitado el cron no
  // cobra a este restaurante, asi que prometer "Se renueva el X" seria mentir aunque la
  // fila tenga el opt-in encendido.
  const cobroHabilitado = cobroAutomaticoHabilitado(rest?.id)
  // CIERRE 6b: "no sé" y "falló" son estados propios (lib/renovacion). Un fallo de
  // lectura no puede decir "No se renueva", y un cobro fallido no puede seguir
  // prometiendo "Se renueva el X".
  const renovacionEstado = estadoRenovacion({
    cobroHabilitado,
    cobroAutomatico: Boolean(rest?.cobro_automatico),
    planExpira: rest?.plan_expira,
    fuente: cobrosPeriodo === undefined ? undefined : fuentePago,
    falloLectura: !!errorFuente || !!errorCobros,
    cobros: cobrosPeriodo,
  })
  const cobroPendiente =
    renovacionEstado === 'cobrando' ? 'INICIADO' : renovacionEstado === 'revision' ? 'REVISION' : null
  // Tras un pago manual la renovación sigue viva para el periodo NUEVO, aunque el
  // cobro del vigente haya fallado: es lo que anuncia la hoja de confirmación.
  const renuevaTrasPagar =
    cobroHabilitado && Boolean(rest?.cobro_automatico) && fuentePago?.estado === 'AVAILABLE'

  // El toggle mensual/anual arranca en el periodo CONTRATADO una vez que llega
  // la fila: asi la card del plan actual (con "Renovar") es la que se ve al
  // aterrizar, tambien desde el CTA "Pagar mi plan" del correo de cobro fallido
  // para quien tiene plan anual. Solo la primera vez: despues manda el usuario.
  const periodoInicializado = useRef(false)
  useEffect(() => {
    if (periodoInicializado.current || !rest) return
    periodoInicializado.current = true
    setPeriodo(periodoActual)
  }, [rest, periodoActual])

  useEffect(() => {
    if (!cargando && !usuario) {
      router.push('/login')
    }
  }, [cargando, usuario, router])

  // Retorno desde el Checkout de Wompi (redirect-url ?estado=procesando). El
  // plan se activa async por el webhook; aqui solo mostramos "procesando".
  // Se lee de window (no useSearchParams) para no exigir un boundary Suspense.
  // El webhook suele ganarle al redirect, asi que se revalida la fila una vez:
  // el efecto de abajo baja el banner en cuanto llega el plan ya activo.
  // Luego se limpia ?estado de la URL con replaceState: reescribe la entrada
  // ACTUAL del historial (la del aterrizaje), asi un refresh o un forward/back
  // no revive el banner ni deja el param en lo que el usuario copie. OJO: esto
  // NO saca a Wompi del historial (esa entrada es anterior y ningun JS puede
  // borrarla); de eso se encarga el back-arrow propio del header, que empuja
  // /dashboard en vez de confiar en el historial.
  useEffect(() => {
    const params = new URLSearchParams(window.location.search)
    // Con ?id= la confirmacion activa (efecto de abajo) es la que manda.
    if (params.get('id')) return
    if (params.get('estado') === 'procesando') {
      setPagoProcesando(true)
      mutateRestaurante()
      const url = new URL(window.location.href)
      url.searchParams.delete('estado')
      window.history.replaceState(null, '', `${url.pathname}${url.search}${url.hash}`)
    }
  }, [mutateRestaurante])

  // Retorno con ?id=<transaccion> (CIERRE 5a): se le pregunta a Wompi por la
  // transaccion via /api/wompi/confirmar-pago y, si es APPROVED, se aplica por el
  // mismo camino del webhook (idempotente). PENDING: reintenta ~30 s. Luego se
  // quitan id/env/estado de la URL para que un refresh no lo vuelva a correr.
  useEffect(() => {
    if (confirmacionIniciada.current) return
    const idTransaccion = new URLSearchParams(window.location.search).get('id')
    if (!idTransaccion) return
    confirmacionIniciada.current = true
    router.replace('/suscripcion', { scroll: false })
    setConfirmacion({ estado: 'confirmando' })

    const confirmar = async (): Promise<{ estado?: string; plan?: string; plan_expira?: string | null; planAnterior?: string | null; sinAplicar?: boolean }> => {
      try {
        const res = await fetch('/api/wompi/confirmar-pago', {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({ id: idTransaccion }),
        })
        if (res.ok) return await res.json()
        // 404 / 400: no hay nada que confirmar con ese id. 5xx: transitorio.
        return { estado: res.status >= 500 ? 'pendiente' : 'error' }
      } catch {
        return { estado: 'pendiente' }
      }
    }

    void (async () => {
      for (let intento = 0; intento < INTENTOS_CONFIRMACION; intento++) {
        const r = await confirmar()
        if (r.estado === 'pendiente') {
          if (intento < INTENTOS_CONFIRMACION - 1) await new Promise(res => setTimeout(res, ESPERA_CONFIRMACION_MS))
          continue
        }
        // Plan anterior para el aviso de desbloqueo, SOLO de fuentes confiables y
        // sin default a 'gratis': (1) el que devolvio la ruta cuando ESTE camino
        // aplico el pago (la fila antes del RPC); si no (p.ej. 'duplicado'), (2)
        // el registro {plan, ts} guardado justo antes del checkout, si tiene
        // menos de 2 horas. sessionStorage es solo para este aviso: si falla o
        // viene vacio, el pago se confirma igual y no hay lista.
        let planAntes: string | null = typeof r.planAnterior === 'string' ? r.planAnterior : null
        if (!planAntes) {
          try {
            planAntes = leerPlanAntesDePagar(window.sessionStorage.getItem(CLAVE_PLAN_ANTES_DE_PAGAR), Date.now())
          } catch { planAntes = null }
        }
        try { window.sessionStorage.removeItem(CLAVE_PLAN_ANTES_DE_PAGAR) } catch { /* sin storage */ }
        if (r.estado === 'aprobado' && r.plan) {
          setConfirmacion({
            estado: 'aprobado',
            plan: r.plan,
            planExpira: r.plan_expira ?? null,
            desbloqueos: desbloqueosConfirmados(planAntes, r.plan),
          })
          await mutateRestaurante()
        } else if (r.estado === 'rechazado') {
          setConfirmacion({ estado: 'rechazado' })
        } else {
          setConfirmacion({ estado: 'error', texto: textoErrorConfirmacion(r) })
        }
        return
      }
      setConfirmacion({ estado: 'en_proceso' })
    })()
  }, [router, mutateRestaurante])

  // El banner es transitorio, no permanente: si la fila revalidada ya muestra un
  // plan pago vigente, el webhook confirmo y no hay nada que "estar confirmando".
  useEffect(() => {
    if (pagoProcesando && planPagoActivo) setPagoProcesando(false)
  }, [pagoProcesando, planPagoActivo])

  // Regreso con el boton ATRAS del navegador desde el checkout de Wompi. La
  // pagina vuelve del bfcache SIN remontar, con el estado congelado: sin esto
  // el boton se queda en "Cambiando..." para siempre. persisted=true es
  // exactamente esa restauracion (en una carga normal el componente monta de
  // cero y planEnProceso ya nace en null). NO se usa visibilitychange: tambien
  // dispara al cambiar de pestana, y limpiaria el estado con el POST del
  // checkout todavia en vuelo. Solo se toca planEnProceso: el banner de
  // ?estado=procesando lo gobierna su propio efecto, intacto.
  //
  // Este patron aplica a CUALQUIER pagina que navegue fuera en la misma pestana
  // teniendo estado de carga vivo. Hoy esta es la unica: el resto usa
  // window.open (pestana nueva, no congela) y el boton de Google de /registro
  // (handleGoogle -> signInWithOAuth, redirect en la misma pestana) se salva
  // solo porque NO marca ningun flag de carga. Si algun dia se le agrega uno,
  // necesita este mismo pageshow o heredara el bug.
  useEffect(() => {
    const alRestaurar = (e: PageTransitionEvent) => {
      if (e.persisted) setPlanEnProceso(null)
    }
    window.addEventListener('pageshow', alRestaurar)
    return () => window.removeEventListener('pageshow', alRestaurar)
  }, [])

  // Ruteo del boton: bajar a gratis es cambio directo; un plan pago pasa por
  // Wompi (F4.a-2) y NO escribe el plan aqui (lo confirma el webhook).
  // CIERRE 6a: el pago abre primero la hoja de confirmacion, y una bajada con
  // tiempo pagado abre la hoja informativa (el checkout la rechazaria con 409).
  function cambiarPlan(nuevoPlan: Plan, periodoCompra: Periodo = periodo) {
    if (!rest?.id) return
    // Bajar a Gratis NO se ejecuta al primer clic: abre la hoja compartida.
    // bajarAGratis solo corre desde su onConfirm, asi que cerrar sin confirmar
    // no toca nada.
    if (nuevoPlan === 'gratis') {
      setConfirmarCancelar(true)
      return
    }
    setErrorPago('')
    const objetivo = { plan: nuevoPlan, periodo: periodoCompra }
    const clase = clasificarCambio(estadoActual, objetivo, fechaColombia())
    const tipo = esperaVencimiento(clase, estadoActual, fechaColombia()) ? 'espera' : 'confirmar'
    setHojaPlan({ tipo, ...objetivo })
  }

  // Cancelar NO es bajar de plan (F4.b-1). Con tiempo pagado por delante el
  // cambio se AGENDA y el usuario conserva lo que compró hasta el vencimiento
  // (estándar de la industria: cancelar = no renovar). Solo cuando no queda
  // tiempo (sin plan_expira o ya vencido) la bajada se aplica en el acto.
  //
  // CANCELAR APAGA EL COBRO AUTOMÁTICO (F4.c-5). Quien cancela dijo "para":
  // dejar el opt-in encendido junto a una bajada agendada es una contradicción
  // que hoy nadie vería, porque debeCobrarse ya se niega si hay plan_programado
  // y el plan gratis no se cobra — la bandera se quedaría en true PARA SIEMPRE
  // y solo reaparecería el día que el usuario volviera a un plan pago, armando
  // un cobro recurrente que nunca volvió a autorizar. El método guardado NO se
  // toca: apagar la renovación y borrar la tarjeta son decisiones distintas
  // (misma línea que F4.c-3), y el usuario puede reactivar y volver a
  // encenderla a mano.
  async function bajarAGratis() {
    if (!rest?.id) return
    setPlanEnProceso('gratis')
    setErrorCancelar('')

    // UNA sola llamada (CIERRE 1). /api/suscripcion/cancelar apaga la
    // renovación Y agenda (o aplica) la bajada en un único UPDATE condicional,
    // así que ya no existe el estado intermedio "apagado pero sin cancelar" ni
    // la ventana en que otra pestaña podía rearmar el cobro entre los dos pasos.
    // El server decide agendar o inmediata con la misma regla que pinta la hoja
    // de confirmación, y deja la fila REVOCADO en la bitácora si había opt-in.
    // fue_pago no se toca en ninguna rama (latch one-way, STRATEGIC.2).
    let data: { ok?: boolean; modo?: string; fecha?: string; idempotente?: boolean; error?: string } | null = null
    let ok = false
    try {
      const res = await fetch('/api/suscripcion/cancelar', { method: 'POST' })
      data = await res.json().catch(() => null)
      ok = res.ok && data?.ok === true
    } catch {
      ok = false
    }
    if (!ok) {
      // Un fallo SE VE (C-05): ni correo ni navegación, el mensaje del server
      // en el mismo hueco de siempre.
      setErrorCancelar(
        typeof data?.error === 'string' ? data.error : 'No pudimos cancelar tu suscripción. Intenta de nuevo.'
      )
      setPlanEnProceso(null)
      return
    }
    const programado = data?.modo === 'programado'

    // Refresca la fila cacheada (useAuth/useRestauranteByUserId) para que el plan
    // nuevo se refleje en todo el admin sin reload (patrón mutate de H.1.c.2.b).
    await mutateRestaurante()
    // idempotente = ya estaba cancelada (otra pestaña): el correo ya salió.
    if (planActual !== 'gratis' && !data?.idempotente) {
      // Correo de cambio de plan (F3): fire-and-forget, nunca bloquea el flujo.
      // Con fecha_cambio el copy dice "cambiará el <fecha>" en vez de "ya está
      // aplicado" — que sería mentira mientras el plan siga vivo.
      fetch('/api/emails', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          tipo: 'cambio_plan',
          plan_nuevo: 'gratis',
          plan_anterior: planActual,
          periodo_anterior: periodoActual,
          ...(programado && data?.fecha ? { fecha_cambio: data.fecha } : {}),
        }),
      }).catch(console.error)
    }
    setPlanEnProceso(null)
    // Agendado: se queda en la página para que el usuario VEA el estado de
    // retención (sigue teniendo su plan). Inmediato: al dashboard, como siempre.
    if (!programado) router.push('/dashboard')
  }

  // Deshacer la cancelación (patrón "Restart membership"). Solo limpia las dos
  // columnas: el plan nunca se bajó, así que no hay nada que restaurar.
  //
  // NO REENCIENDE cobro_automatico, A PROPÓSITO. Es asimétrico y tiene que
  // serlo: cancelar es el usuario diciendo "para" y apagar el cobro es
  // obedecerlo, pero reactivar el plan NO es pedir que le vuelvan a sacar plata
  // sola. Rearmar un cargo recurrente porque el usuario pulsó "Reactivar"
  // sería exactamente el cobro sorpresa que todo F4.c evita: encenderlo vuelve
  // a ser un acto explícito, con los términos a la vista, en la tarjeta de
  // método de pago. Si alguien "arregla" esta asimetría, rompe esa garantía.
  async function reactivarSuscripcion() {
    if (!rest?.id) return
    setReactivando(true)
    setErrorReactivar('')
    // Por /api/suscripcion/reactivar (CIERRE 1): el navegador ya no escribe
    // columnas de facturación. La ruta tampoco reenciende el cobro.
    let ok = false
    try {
      const res = await fetch('/api/suscripcion/reactivar', { method: 'POST' })
      ok = res.ok
    } catch {
      ok = false
    }
    if (!ok) {
      setErrorReactivar('No pudimos reactivar tu suscripción. Intenta de nuevo.')
      setReactivando(false)
      return
    }
    await mutateRestaurante()
    setReactivando(false)
  }

  async function iniciarPagoWompi(nuevoPlan: Plan, periodoCompra: Periodo) {
    setPlanEnProceso(nuevoPlan)
    setErrorPago('')
    try {
      const res = await fetch('/api/wompi/checkout', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ plan: nuevoPlan, periodo: periodoCompra }),
      })
      const data = await res.json().catch(() => null)
      if (!res.ok || !data?.url) {
        // Un 409 es una negativa ESPERADA (no un fallo): console.error abriria
        // el overlay de errores de Next en dev.
        const esperado = res.status === 409 || res.status === 429
        if (esperado) console.info(`[suscripcion] checkout rechazado (${res.status}):`, data?.error)
        else console.error('[suscripcion] checkout Wompi fallo:', data?.error)
        // El 409 trae un mensaje para el usuario (cobro automatico en vuelo,
        // bajada que espera al vencimiento); los demas errores son tecnicos.
        setErrorPago(
          esperado && typeof data?.error === 'string'
            ? data.error
            : 'No pudimos iniciar el pago. Intenta de nuevo.'
        )
        setPlanEnProceso(null)
        return
      }
      // Redirige al Checkout de Wompi. El plan NO se escribe optimista: el
      // webhook /api/wompi/eventos o el retorno (/api/wompi/confirmar-pago) lo
      // activan cuando la transaccion es APPROVED.
      try { window.sessionStorage.setItem(CLAVE_PLAN_ANTES_DE_PAGAR, serializarPlanAntesDePagar(planActual, Date.now())) } catch { /* opcional */ }
      window.location.href = data.url
    } catch (err) {
      console.error('[suscripcion] error iniciando pago:', err)
      setErrorPago('No pudimos iniciar el pago. Intenta de nuevo.')
      setPlanEnProceso(null)
    }
  }

  // Sin la fila esta página diría "Plan Gratis" a quien ya paga (CIERRE 6b).
  if (usuario && errorRestaurante) {
    return (
      <ErrorCarga
        titulo="No pudimos cargar tu suscripción"
        detalle="Revisa tu conexión e intenta de nuevo."
        onReintentar={() => mutateRestaurante()}
      />
    )
  }

  if (cargando) {
    return (
      <div style={{ minHeight: '100vh', display: 'flex', alignItems: 'center', justifyContent: 'center', background: 'var(--bg-primary)' }}>
        <div style={{ textAlign: 'center' }}>
          <div style={{ fontSize: '24px', fontWeight: 500, fontFamily: 'var(--font-display)' }}>Menu<span style={{ color: 'var(--color-accent)' }}>App</span></div>
          <div style={{ fontSize: '13px', color: 'var(--text-secondary)', marginTop: '8px' }}>Cargando...</div>
        </div>
      </div>
    )
  }

  if (!usuario) return null

  // Precios y features: SIEMPRE desde lib/planes (fuente única, F4.a-1).
  const planes = LISTA_PLANES
  const descuentoAnual = Math.round((ahorroAnual('basico') / (PLANES.basico.precioMensual * 12)) * 100)
  // plan_expira llega de Postgres como timestamptz ('2026-08-27T00:00:00+00:00');
  // fechaLargaColombia lo formatea por fecha calendario y devuelve '' si no calza.
  const renovacion = rest?.plan_expira ? fechaLargaColombia(rest.plan_expira) : ''
  // QUÉ dice esa fecha depende de ESTA fila, no del estado del producto.
  // Con cobro automático activo la fecha es de RENOVACIÓN; sin él sigue siendo
  // de VENCIMIENTO y el copy honesto de F4.b-2 se mantiene tal cual.
  // Una bajada agendada gana sobre todo: ahí la fecha es de finalización (y el
  // cron nunca cobra esa fila), y el bloque de retención de arriba ya la explica.
  // Con un cobro sin resolver no se dice ni "se renueva" ni "venció" (CIERRE 9).
  const renovacionTexto = renovacion
    ? cobroPendiente && !hayCambioProgramado
      ? 'Renovación en proceso'
      : hayCambioProgramado
      ? `Activo hasta el ${renovacion}`
      : expiraVigente
        ? renovacionEstado === 'activa'
          ? `Se renueva el ${renovacion}`
          : renovacionEstado === 'cargando' || renovacionEstado === 'sin_confirmar'
            ? `Activo hasta el ${renovacion}`
            : `Tu plan vence el ${renovacion}`
        : `Tu plan venció el ${renovacion}`
    : ''
  const avisoRenovacion: Record<EstadoRenovacion, string> = {
    cargando: 'Comprobando tu renovación automática...',
    sin_confirmar: 'No pudimos comprobar tu renovación automática. Reintenta en Método de pago antes de pagar.',
    fallida: 'El cobro automático falló: para continuar, vuelve a pagarlo.',
    activa: 'Se renueva automáticamente con tu método guardado. Puedes apagarlo abajo.',
    apagada: 'No se renueva automáticamente: para continuar, vuelve a pagarlo.',
    cobrando: '',
    revision: '',
  }
  const mostrarAvisoPago =
    planActual !== 'gratis' && renovacion !== '' && !hayCambioProgramado && !cobroPendiente
  const mostrarCobroFallido = mostrarAvisoPago && renovacionEstado === 'fallida' && expiraVigente !== ''
  const fechaProgramadaLarga = fechaProgramada ? fechaLargaColombia(fechaProgramada) : ''
  const nombrePlanActual = planes.find(p => p.id === planActual)?.nombre ?? planActual
  const nombrePlanProgramado =
    planes.find(p => p.id === rest?.plan_programado)?.nombre ?? rest?.plan_programado ?? ''

  // Datos de la hoja abierta (CIERRE 6a), todo desde lib/cambioPlan: la misma
  // cuenta que repite el camino compartido del pago al aplicar.
  const compraHoja = hojaPlan ? calcularVencimientoCompra(estadoActual, hojaPlan) : null
  const hoja = hojaPlan && compraHoja
    ? {
        titulo: etiquetaPlan(clasificarCambio(estadoActual, hojaPlan, fechaColombia()), hojaPlan, estadoActual),
        compra: compraHoja,
        precio: precioDe(hojaPlan.plan, hojaPlan.periodo),
        actualTexto: nombreConPeriodo(planActual, periodoActual),
        proximoCobro: restarDias(compraHoja.planExpira, DIAS_ANTES_DE_COBRAR),
      }
    : null
  const estiloLineaHoja = { fontSize: '13px', color: 'var(--text-secondary)', marginBottom: '8px', lineHeight: 1.5 }
  const cerrarHoja = () => setHojaPlan(null)
  const confirmarHoja = () => {
    if (!hojaPlan) return
    setHojaPlan(null)
    void iniciarPagoWompi(hojaPlan.plan, hojaPlan.periodo)
  }

  return (
    <div style={{ background: 'var(--bg-primary)', minHeight: '100vh' }}>
      <div style={{ maxWidth: '500px', minWidth: '320px', margin: '0 auto', paddingBottom: '40px' }}>

        {/* Header */}
        <div style={{ padding: '16px 20px 12px', display: 'flex', alignItems: 'center', gap: '10px' }}>
          {/* Destino EXPLICITO, nunca router.back(): al volver del checkout de
              Wompi la entrada anterior del historial es el propio Wompi. */}
          <span onClick={() => router.push('/dashboard')} style={{ fontSize: '18px', color: 'var(--text-secondary)', cursor: 'pointer' }}>←</span>
          <span style={{ fontSize: '18px', fontWeight: 500 }}>Mi suscripción</span>
        </div>

        {/* Confirmacion del pago al volver del checkout (CIERRE 5a) */}
        {confirmacion && (() => {
          const estilo = confirmacion.estado === 'aprobado'
            ? { fondo: 'var(--color-green-light)', borde: 'var(--color-green)', tinta: 'var(--color-green-dark)' }
            : confirmacion.estado === 'rechazado'
              ? { fondo: 'var(--color-danger-light)', borde: 'var(--color-danger)', tinta: 'var(--color-danger)' }
              : { fondo: 'var(--bg-tertiary)', borde: 'var(--border-medium)', tinta: 'var(--text-primary)' }
          const nombrePlan = confirmacion.estado === 'aprobado'
            ? (PLANES[confirmacion.plan as Plan]?.nombre ?? confirmacion.plan)
            : ''
          const fecha = confirmacion.estado === 'aprobado' && confirmacion.planExpira
            ? fechaLargaColombia(confirmacion.planExpira)
            : ''
          return (
            <div style={{ padding: '0 20px', marginBottom: '12px' }}>
              <div role="status" style={{
                background: estilo.fondo, border: `1px solid ${estilo.borde}`,
                borderRadius: 'var(--radius-md)', padding: '12px 14px',
                fontSize: '13px', color: estilo.tinta, lineHeight: 1.5,
              }}>
                {confirmacion.estado === 'confirmando' && <div style={{ fontWeight: 500 }}>Confirmando tu pago...</div>}
                {confirmacion.estado === 'en_proceso' && (
                  <div>Tu pago está en proceso. Te avisaremos por correo cuando se confirme.</div>
                )}
                {confirmacion.estado === 'error' && (
                  <div>{confirmacion.texto}</div>
                )}
                {confirmacion.estado === 'rechazado' && (
                  <>
                    <div style={{ fontWeight: 500 }}>Tu pago no fue aprobado. No se te cobró nada.</div>
                    <Boton variante="secundario" tamano="sm" style={{ marginTop: '10px' }}
                      onClick={() => {
                        setConfirmacion(null)
                        document.getElementById('planes')?.scrollIntoView({ behavior: 'smooth' })
                      }}>
                      Intentar de nuevo
                    </Boton>
                  </>
                )}
                {confirmacion.estado === 'aprobado' && (
                  <>
                    <div style={{ fontWeight: 500 }}>
                      {fecha
                        ? `¡Listo! Tu plan ${nombrePlan} quedó pago hasta el ${fecha}.`
                        : `¡Listo! Tu plan ${nombrePlan} quedó pago.`}
                    </div>
                    {confirmacion.desbloqueos.length > 0 && (
                      <div style={{ marginTop: '10px', color: 'var(--text-primary)' }}>
                        <div style={{ fontWeight: 500, marginBottom: '4px' }}>Esto se desbloqueó:</div>
                        <ul style={{ margin: 0, paddingLeft: '18px' }}>
                          {confirmacion.desbloqueos.map(f => (
                            <li key={f.nombre} style={{ fontSize: '12px', marginBottom: '2px' }}>
                              {f.nombre} ·{' '}
                              <span onClick={() => router.push(f.href)} role="link"
                                style={{ color: 'var(--color-accent)', cursor: 'pointer', fontWeight: 500 }}>
                                {f.accion}
                              </span>
                            </li>
                          ))}
                        </ul>
                        <div style={{ fontSize: '12px', marginTop: '6px', color: 'var(--text-secondary)' }}>
                          Actívalas para que aparezcan en tu menú.
                        </div>
                      </div>
                    )}
                  </>
                )}
              </div>
            </div>
          )
        })()}

        {/* Pago en proceso (retorno desde Wompi) */}
        {pagoProcesando && (
          <div style={{ padding: '0 20px', marginBottom: '12px' }}>
            <div style={{
              background: 'var(--color-accent-light)', border: '1px solid var(--color-accent)',
              borderRadius: 'var(--radius-md)', padding: '12px 14px',
            }}>
              <div style={{ fontSize: '13px', fontWeight: 500, color: 'var(--color-accent-dark)' }}>Estamos confirmando tu pago</div>
              <div style={{ fontSize: '12px', color: 'var(--color-accent-dark)', opacity: 0.8, marginTop: '2px' }}>
                Wompi está procesando la transacción. Tu plan se activa en unos segundos; puedes refrescar esta página.
              </div>
            </div>
          </div>
        )}

        {/* Cambio agendado (retención). El plan NO se bajó: sigue vivo hasta la
            fecha, y desde aquí se puede deshacer la cancelación. */}
        {hayCambioProgramado && (
          <div style={{ padding: '0 20px', marginBottom: '12px' }}>
            <div style={{
              background: 'var(--color-warning-light)', border: '1px solid var(--color-warning)',
              borderRadius: 'var(--radius-md)', padding: '12px 14px',
            }}>
              <div style={{ fontSize: '13px', fontWeight: 500, color: 'var(--color-warning)' }}>
                Tu plan {nombrePlanActual} sigue activo hasta el {fechaProgramadaLarga}
              </div>
              <div style={{ fontSize: '12px', color: 'var(--color-warning)', opacity: 0.85, marginTop: '2px' }}>
                Después pasarás a {nombrePlanProgramado}. Conservas todo lo que pagaste hasta esa fecha.
              </div>
              {/* C-04: reactivar NO reenciende el cobro automático (a propósito),
                  y sin esta línea el plan vencería en silencio. Con el freno
                  puesto (CIERRE 4) no hay renovación automática que activar,
                  así que la línea se omite: prometería un control que no está. */}
              {cobroHabilitado && (
                <div style={{ fontSize: '12px', color: 'var(--color-warning)', opacity: 0.85, marginTop: '2px' }}>
                  Al reactivar, la renovación automática sigue apagada. Puedes volver a activarla en Método de pago.
                </div>
              )}
              <Boton variante="secundario" tamano="sm"
                onClick={reactivarSuscripcion}
                style={{ marginTop: '10px' }}
                disabled={reactivando}>
                {reactivando ? 'Reactivando...' : 'Reactivar suscripción'}
              </Boton>
              {errorReactivar && (
                <div style={{ fontSize: '11px', color: 'var(--color-danger)', marginTop: '6px', lineHeight: 1.45 }}>
                  {errorReactivar}
                </div>
              )}
            </div>
          </div>
        )}

        {/* Cobro de la renovación sin resolver (CIERRE 9): el checkout respondería
            409, así que abajo tampoco se ofrece pagar. */}
        {cobroPendiente && (
          <div style={{ padding: '0 20px', marginBottom: '12px' }}>
            <div role="status" style={{
              background: 'var(--bg-tertiary)', border: '1px solid var(--border-medium)',
              borderRadius: 'var(--radius-md)', padding: '12px 14px',
              fontSize: '13px', color: 'var(--text-primary)', lineHeight: 1.5,
            }}>
              {textoCobroSinResolver(cobroPendiente, planActual !== 'gratis')}
            </div>
          </div>
        )}

        {/* Cobro automático fallido (C-4, CIERRE 6b). No dice "no se te cobró
            nada": un cobro reversado después puede hacerlo falso. */}
        {mostrarCobroFallido && (
          <div style={{ padding: '0 20px', marginBottom: '12px' }}>
            <div role="alert" style={{
              background: 'var(--color-danger-light)', border: '1px solid var(--color-danger)',
              borderRadius: 'var(--radius-md)', padding: '12px 14px',
            }}>
              <div style={{ fontSize: '13px', fontWeight: 500, color: 'var(--color-danger)' }}>
                No pudimos cobrar la renovación automática
              </div>
              <div style={{ fontSize: '12px', color: 'var(--text-primary)', marginTop: '2px', lineHeight: 1.5 }}>
                Tu plan {nombrePlanActual} sigue activo hasta el {renovacion}. No volveremos a intentar este
                cobro: para continuar, renueva tu plan.
              </div>
              <Boton variante="primario" tamano="sm" style={{ marginTop: '10px' }}
                onClick={() => cambiarPlan(planActual, periodoActual)}
                disabled={cambiando}>
                Renovar ahora
              </Boton>
            </div>
          </div>
        )}

        {/* Plan actual */}
        <div style={{ padding: '0 20px', marginBottom: '16px' }}>
          <div style={{
            background: 'var(--color-accent-light)', border: '1px solid var(--color-accent)',
            borderRadius: 'var(--radius-md)', padding: '14px',
            display: 'flex', justifyContent: 'space-between', alignItems: 'center',
          }}>
            <div>
              <div style={{ fontSize: '11px', color: 'var(--color-accent-dark)' }}>Tu plan actual</div>
              <div style={{ fontSize: '16px', fontWeight: 500, color: 'var(--color-accent-dark)', marginTop: '2px' }}>
                Plan {planes.find(p => p.id === planActual)?.nombre}
              </div>
              <div style={{ fontSize: '12px', color: 'var(--color-accent-dark)', opacity: 0.7, marginTop: '2px' }}>
                {planActual === 'gratis'
                  ? 'Sin fecha de vencimiento'
                  : renovacionTexto || 'Suscripción activa'}
              </div>
              {mostrarAvisoPago && (
                <div style={{ fontSize: '11px', color: 'var(--color-accent-dark)', opacity: 0.7, marginTop: '4px', maxWidth: '230px', lineHeight: 1.4 }}>
                  {avisoRenovacion[renovacionEstado]}
                </div>
              )}
            </div>
            {/* Precio del periodo REALMENTE contratado (periodo_plan), no el mensual
                fijo: quien pagó el anual ve $290.000/año, no $29.000/mes. */}
            <div style={{ fontSize: '20px', fontWeight: 500, color: 'var(--color-accent-dark)' }}>
              ${formatoPrecio(precioDe(planActual, periodoActual))}
              <span style={{ fontSize: '11px', fontWeight: 400 }}>
                {planActual !== 'gratis' && periodoActual === 'anual' ? '/año' : '/mes'}
              </span>
            </div>
          </div>
        </div>

        {/* Toggle mensual / anual */}
        <div style={{ padding: '0 20px', marginBottom: '16px' }}>
          <div style={{ display: 'flex', background: 'var(--bg-tertiary)', borderRadius: 'var(--radius-md)', padding: '3px' }}>
            <div onClick={() => setPeriodo('mensual')} style={{
              flex: 1, padding: '10px', textAlign: 'center', fontSize: '13px', cursor: 'pointer',
              fontWeight: periodo === 'mensual' ? 500 : 400, borderRadius: '8px',
              background: periodo === 'mensual' ? 'var(--bg-secondary)' : 'transparent',
              color: periodo === 'mensual' ? 'var(--text-primary)' : 'var(--text-secondary)',
              boxShadow: periodo === 'mensual' ? 'var(--shadow-sm)' : 'none',
            }}>
              Mensual
            </div>
            <div onClick={() => setPeriodo('anual')} style={{
              flex: 1, padding: '10px', textAlign: 'center', fontSize: '13px', cursor: 'pointer',
              fontWeight: periodo === 'anual' ? 500 : 400, borderRadius: '8px',
              background: periodo === 'anual' ? 'var(--bg-secondary)' : 'transparent',
              color: periodo === 'anual' ? 'var(--text-primary)' : 'var(--text-secondary)',
              boxShadow: periodo === 'anual' ? 'var(--shadow-sm)' : 'none',
            }}>
              Anual <span style={{ fontSize: '10px', color: 'var(--color-green)', fontWeight: 500 }}>-{descuentoAnual}%</span>
            </div>
          </div>
        </div>

        {/* Error del checkout (CIERRE 6a): antes solo iba a consola. */}
        {errorPago && (
          <div style={{ padding: '0 20px', marginBottom: '12px' }}>
            <div role="alert" style={{
              background: 'var(--color-danger-light)', border: '1px solid var(--color-danger)',
              borderRadius: 'var(--radius-md)', padding: '12px 14px',
              fontSize: '13px', color: 'var(--color-danger)', lineHeight: 1.5,
            }}>
              {errorPago}
            </div>
          </div>
        )}

        {/* Planes */}
        <div id="planes" />
        {planes.map((plan) => {
          // "Actual" exige plan Y periodo: con el toggle en anual, un pro mensual
          // NO es el plan actual (y por eso debe poder contratarse). CIERRE 6a:
          // lo decide clasificarCambio, la misma regla que aplica el checkout
          // (Gratis es la card actual de quien esta en Gratis en los dos
          // periodos del toggle).
          const objetivoCard = { plan: plan.id, periodo }
          const claseCard = clasificarCambio(estadoActual, objetivoCard, fechaColombia())
          const esActual = claseCard === 'renovacion'
          const precio = periodo === 'mensual' ? plan.precioMensual : Math.round(plan.precioAnual / 12)
          const precioTotal = periodo === 'anual' ? plan.precioAnual : null

          return (
            <div key={plan.id} style={{ padding: '0 20px', marginBottom: '10px' }}>
              <div style={{
                background: 'var(--bg-secondary)',
                border: esActual ? '2px solid var(--color-accent)' : '1px solid var(--border-light)',
                borderRadius: 'var(--radius-md)', padding: '16px', position: 'relative',
              }}>
                {esActual && (
                  <div style={{
                    position: 'absolute', top: '-1px', right: '16px',
                    background: 'var(--color-accent)', color: 'white',
                    fontSize: '10px', fontWeight: 500, padding: '3px 10px',
                    borderRadius: '0 0 6px 6px',
                  }}>Tu plan</div>
                )}

                <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'start', marginBottom: '12px' }}>
                  <div>
                    <div style={{ fontSize: '16px', fontWeight: 500 }}>{plan.nombre}</div>
                    <div style={{ fontSize: '22px', fontWeight: 500, marginTop: '2px' }}>
                      {precio === 0 ? '$0' : `$${formatoPrecio(precio)}`}
                      {precio > 0 && <span style={{ fontSize: '12px', fontWeight: 400, color: 'var(--text-secondary)' }}>/mes</span>}
                    </div>
                    {precioTotal !== null && precioTotal > 0 && (
                      <div style={{ fontSize: '11px', color: 'var(--text-tertiary)', marginTop: '2px' }}>
                        ${formatoPrecio(precioTotal)}/año
                      </div>
                    )}
                  </div>
                </div>

                {/* Features */}
                <div style={{ display: 'flex', flexDirection: 'column', gap: '5px', marginBottom: plan.noFeatures.length > 0 ? '8px' : '0' }}>
                  {plan.features.map((f, i) => (
                    <div key={i} style={{ display: 'flex', alignItems: 'center', gap: '6px', fontSize: '12px', color: 'var(--text-secondary)' }}>
                      <span style={{ color: 'var(--color-green)', lineHeight: 0 }}><Icono icono={Check} size={12} /></span> {f}
                    </div>
                  ))}
                </div>
                {plan.noFeatures.length > 0 && (
                  <div style={{ display: 'flex', flexDirection: 'column', gap: '5px', marginBottom: '14px' }}>
                    {plan.noFeatures.map((f, i) => (
                      <div key={i} style={{ display: 'flex', alignItems: 'center', gap: '6px', fontSize: '12px', color: '#BBB' }}>
                        <span style={{ color: '#CCC', lineHeight: 0 }}><Icono icono={X} size={12} /></span> {f}
                      </div>
                    ))}
                  </div>
                )}

                {/* Botón. Con una bajada ya agendada se oculta el de Gratis:
                    volvería a agendar lo mismo. Deshacer se hace arriba. */}
                {!esActual && !(hayCambioProgramado && plan.id === 'gratis') && !(cobroPendiente && plan.id !== 'gratis') && (
                  <Boton variante={plan.id === 'gratis' ? 'secundario' : 'primario'}
                    onClick={() => cambiarPlan(plan.id)}
                    style={{ width: '100%', marginTop: '10px' }}
                    disabled={cambiando}>
                    {/* Solo el plan EN VUELO cambia de label; los demas quedan
                        deshabilitados con su texto normal (Boton los atenua).
                        CIERRE 6a: el texto sale de la clase del cambio (antes
                        un Pro veia "Subir a Básico"). */}
                    {planEnProceso === plan.id ? 'Cambiando...' : etiquetaPlan(claseCard, objetivoCard, estadoActual)}
                  </Boton>
                )}

                {/* RENOVAR (CIERRE 4, C-2). Antes la card del plan actual no tenía
                    botón, así que quien quería pagar su MISMO plan (por ejemplo
                    tras un cobro automático fallido, que es justo lo que pide el
                    correo "Pagar mi plan") no tenía cómo. Usa el checkout de
                    siempre con el mismo plan+periodo; el webhook lo trata como
                    renovación y SUMA sobre plan_expira. El nuevo vencimiento se
                    calcula con la MISMA función que usa el webhook. Desde 6a
                    también pasa por la hoja de confirmación. */}
                {esActual && plan.id !== 'gratis' && !cobroPendiente && (() => {
                  const nuevoVencimiento = fechaLargaColombia(
                    calcularVencimientoCompra(estadoActual, objetivoCard).planExpira
                  )
                  return (
                    <>
                      <Boton variante="primario"
                        onClick={() => cambiarPlan(plan.id, periodo)}
                        style={{ width: '100%', marginTop: '10px' }}
                        disabled={cambiando}>
                        {planEnProceso === plan.id ? 'Renovando...' : 'Renovar'}
                      </Boton>
                      <div style={{ fontSize: '11px', color: 'var(--text-secondary)', marginTop: '6px', lineHeight: 1.45 }}>
                        {periodoActual === 'anual' ? 'Se suma un año a tu plan.' : 'Se suma un mes a tu plan.'}
                        {nuevoVencimiento && ` Nuevo vencimiento: ${nuevoVencimiento}.`}
                        {hayCambioProgramado && ' Al renovar se cancela la baja programada.'}
                      </div>
                    </>
                  )
                })()}
              </div>
            </div>
          )
        })}

        {/* Método de pago (F4.c-4). Guarda un método; NO cobra ni cambia el
            plan. Es independiente del flujo de compra de arriba. Misma condición
            que el cartel estático al que reemplaza: solo con plan pago, que es
            el único caso donde guardar un método sirve de algo. */}
        {planActual !== 'gratis' && rest?.id && (
          <MetodoPago
            restauranteId={rest.id}
            plan={planActual}
            periodo={periodoActual}
            planExpira={rest.plan_expira}
            cobroAutomatico={Boolean(rest.cobro_automatico)}
            // La MISMA condición que pinta el banner de retención con
            // "Reactivar": la tarjeta bloquea el encendido y señala ese botón,
            // así que las dos tienen que estar de acuerdo sobre si hay una
            // cancelación viva. Un solo cálculo, en un solo sitio.
            cancelacionPendiente={hayCambioProgramado}
            cobroHabilitado={cobroHabilitado}
            cobroFallido={renovacionEstado === 'fallida'}
            cobroPendiente={cobroPendiente !== null}
            onCambioCobro={mutateRestaurante}
          />
        )}

        {/* Credito referidos — OCULTO 2026-07-27 (BL.46). Prometia "gana meses
            gratis" en la pantalla donde el usuario decide si paga, pero el sistema
            de referidos no otorga nada: /registro ignora el ?ref=, nadie escribe en
            la tabla referidos y ningun codigo regala un mes. La pagina /referidos
            sigue existiendo (sin enlaces); reactivar este bloque y la fila del
            dropdown del dashboard cuando BL.46 se implemente. */}
        {/*
        <div style={{ padding: '0 20px', marginBottom: '16px' }}>
          <div onClick={() => router.push('/referidos')} style={{
            background: 'var(--color-green-light)', border: '1px solid var(--color-green)',
            borderRadius: 'var(--radius-md)', padding: '14px',
            display: 'flex', justifyContent: 'space-between', alignItems: 'center', cursor: 'pointer',
          }}>
            <div>
              <div style={{ fontSize: '13px', fontWeight: 500, color: 'var(--color-green)' }}>Invita restaurantes</div>
              <div style={{ fontSize: '11px', color: 'var(--color-green)', opacity: 0.7, marginTop: '2px' }}>Gana meses gratis por cada referido</div>
            </div>
            <span style={{ fontSize: '12px', color: 'var(--color-green)', fontWeight: 500 }}>Ver →</span>
          </div>
        </div>
        */}

        {/* Cancelar. Oculto si ya hay una bajada agendada: no se puede cancelar
            dos veces, y el bloque de retención de arriba es el estado vigente. */}
        {planActual !== 'gratis' && !hayCambioProgramado && (
          <div style={{ padding: '0 20px', marginBottom: '16px', textAlign: 'center' }}>
            <span onClick={() => cambiarPlan('gratis')} style={{ fontSize: '12px', color: 'var(--color-danger)', cursor: 'pointer' }}>
              {planEnProceso === 'gratis' ? 'Cancelando...' : 'Cancelar suscripción'}
            </span>
            {errorCancelar && (
              <div style={{ fontSize: '11px', color: 'var(--color-danger)', marginTop: '6px', lineHeight: 1.45 }}>
                {errorCancelar}
              </div>
            )}
          </div>
        )}

        {/* CONFIRM-SUSCRIPCION: cancelar la suscripción. El copy dice lo que de
            verdad pasa, que NO es una pérdida inmediata: con tiempo pagado por
            delante F4.b-1 AGENDA el cambio y el plan sigue vivo hasta la fecha.
            Sin tiempo restante sí es inmediato, y entonces el copy lo dice —
            prometer una fecha que no existe sería mentir en la otra dirección. */}
        {confirmarCancelar && (
          <ConfirmarEliminar
            titulo="¿Cancelar tu suscripción?"
            nombre={`Plan ${nombrePlanActual}`}
            textoConfirmar="Sí, cancelar mi plan"
            // El neutro NO puede llamarse "Cancelar" aquí: al lado de "cancelar
            // la suscripción" las dos palabras dirían cosas opuestas.
            textoCancelar="Volver"
            textoPeligro={puedeProgramar
              ? 'Después de esa fecha perderás las funciones de tu plan.'
              : 'Perderás las funciones de tu plan de inmediato.'}
            onConfirm={bajarAGratis}
            onClose={() => setConfirmarCancelar(false)}
          >
            <div style={{ fontSize: '13px', color: 'var(--text-secondary)', marginBottom: '10px', lineHeight: 1.5 }}>
              {puedeProgramar
                ? `Tu plan ${nombrePlanActual} sigue activo hasta el ${fechaLargaColombia(expiraVigente)}. Al día siguiente pasarás a Gratis.`
                : 'No te queda tiempo pagado por delante, así que el cambio se aplica de inmediato.'}
            </div>
            {/* Apagar el cobro automático es una CONSECUENCIA DECLARADA de
                cancelar, no un efecto secundario silencioso: se anuncia con la
                misma condición con la que ocurre (cobro_automatico en true), y
                se dice también lo que NO pasa — el método guardado sobrevive,
                porque prometer de menos aquí sería asustar sin motivo. */}
            {Boolean(rest?.cobro_automatico) && (
              <div style={{ fontSize: '13px', color: 'var(--text-secondary)', marginBottom: '10px', lineHeight: 1.5 }}>
                También apagaremos el cobro automático. Tu método de pago guardado no se elimina.
              </div>
            )}
          </ConfirmarEliminar>
        )}

        {/* CIERRE 6a: hoja de CONFIRMACION antes de ir a Wompi. Todo sale de
            lib/cambioPlan, la misma cuenta que hace el camino compartido del
            pago; el servidor la repite sobre la fila del momento en que el
            pago se aplica, por eso se avisa que es "para hoy". */}
        {hojaPlan?.tipo === 'confirmar' && hoja && (
          <Modal isOpen onClose={cerrarHoja} title={hoja.titulo} maxWidth={460}>
            <div style={{ fontSize: '13px', fontWeight: 500, color: 'var(--text-primary)', marginBottom: '12px' }}>
              Plan {nombreConPeriodo(hojaPlan.plan, hojaPlan.periodo)}: ${formatoPrecio(hoja.precio)}
              {hojaPlan.periodo === 'anual' ? '/año' : '/mes'}
            </div>
            <div style={estiloLineaHoja}>Pagas hoy ${formatoPrecio(hoja.precio)}.</div>
            {hoja.compra.planExpira && (
              <div style={estiloLineaHoja}>Nuevo vencimiento: {fechaLargaColombia(hoja.compra.planExpira)}.</div>
            )}
            {hoja.compra.diasCredito > 0 && (
              <div style={estiloLineaHoja}>
                Incluye {hoja.compra.diasCredito} {hoja.compra.diasCredito === 1 ? 'día extra' : 'días extra'} por lo que te
                quedaba de tu plan {hoja.actualTexto}.
              </div>
            )}
            {hayCambioProgramado && <div style={estiloLineaHoja}>Se cancela la baja programada.</div>}
            {renuevaTrasPagar && hoja.proximoCobro && (
              <div style={estiloLineaHoja}>
                Tu renovación automática sigue activa: el próximo cobro será de ${formatoPrecio(hoja.precio)} el{' '}
                {fechaLargaColombia(hoja.proximoCobro)}.
              </div>
            )}
            <div style={{ fontSize: '11px', color: 'var(--text-tertiary)', marginBottom: '8px', lineHeight: 1.45 }}>
              Calculado para hoy. Si el pago se confirma otro día, la fecha se ajusta.
            </div>
            <div style={{ fontSize: '11px', color: 'var(--text-tertiary)', marginBottom: '16px', lineHeight: 1.45 }}>
              Al pagar aceptas los{' '}
              <Link href="/legal?tab=terminos" target="_blank" rel="noopener" style={{ color: 'var(--color-info)', textDecoration: 'none' }}>términos</Link>.
              {' '}Si es tu primer pago, puedes pedir la devolución en los 5 días hábiles siguientes.
            </div>
            <div style={{ display: 'flex', gap: '8px' }}>
              <Boton variante="primario" onClick={confirmarHoja} style={{ flex: 1 }}>
                Ir a pagar
              </Boton>
              <Boton variante="secundario" onClick={cerrarHoja} style={{ flex: 1 }}>
                Volver
              </Boton>
            </div>
          </Modal>
        )}

        {/* CIERRE 6a: hoja INFORMATIVA de una bajada con tiempo pagado. NO
            promete un cambio agendado (no existe): solo dice hasta cuando sigue
            el plan y que el otro se elige al vencer. */}
        {hojaPlan?.tipo === 'espera' && hoja && (
          <Modal isOpen onClose={cerrarHoja} title={hoja.titulo} maxWidth={460}>
            <div style={{ fontSize: '13px', color: 'var(--text-secondary)', marginBottom: '10px', lineHeight: 1.5 }}>
              {textoEsperaVencimiento(
                hoja.actualTexto,
                fechaLargaColombia(expiraVigente),
                nombreConPeriodo(hojaPlan.plan, hojaPlan.periodo)
              )}
            </div>
            {renovacionEstado === 'activa' && (
              <div style={{ fontSize: '13px', color: 'var(--text-secondary)', marginBottom: '10px', lineHeight: 1.5 }}>
                Si no quieres que se renueve como {hoja.actualTexto}, desactiva la renovación automática.
              </div>
            )}
            <Boton variante="secundario" onClick={cerrarHoja} style={{ width: '100%', marginTop: '6px' }}>
              Entendido
            </Boton>
          </Modal>
        )}

      </div>
    </div>
  )
}