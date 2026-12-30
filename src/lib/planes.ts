import type { Plan } from '@/types'
import { LIMITE_FOTOS_GRATIS } from './fotosGate'

// ── Fuente ÚNICA de precios y features de los planes (F4.a-1) ──
// Decisión 2026-07-03 (Julian, STRATEGIC.1): Básico $15.000/mes, Pro $29.000/mes;
// el anual es 10x el mensual ("2 meses gratis", ~17% de descuento).
// Cambiar precios SOLO aquí: /suscripcion, los upsells, el metadata y el
// checkout de Wompi (F4.a-2) leen todos de este módulo.

export type Periodo = 'mensual' | 'anual'

export interface PlanInfo {
  id: Plan
  nombre: string
  precioMensual: number
  precioAnual: number
  features: string[]
  noFeatures: string[]
}

/** Lo que muestra y deja crear el plan Gratis (CIERRE 8b-2). La regla vive en
 *  lib/limiteGratis; los numeros, solo aqui. */
export const LIMITE_GRATIS = { categorias: 1, platos: 10 } as const

export const PLANES: Record<Plan, PlanInfo> = {
  gratis: {
    id: 'gratis',
    nombre: 'Gratis',
    precioMensual: 0,
    precioAnual: 0,
    // Calificaciones: gratis en TODOS los planes (decision CIERRE P1); el menu
    // publico ya las mostraba sin mirar el plan.
    // Fotos: regla en lib/fotosGate (quien ya pagó las tiene ocultas en Gratis).
    features: [`${LIMITE_GRATIS.platos} platos máximo`, `${LIMITE_GRATIS.categorias} categoría`, `Hasta ${LIMITE_FOTOS_GRATIS} fotos (si ya tuviste un plan pago, quedan ocultas)`, 'Código QR', 'Agotado en tiempo real', 'Escaneos y visitas', 'Calificaciones de clientes'],
    noFeatures: ['Sin estadísticas detalladas'],
  },
  basico: {
    id: 'basico',
    nombre: 'Básico',
    precioMensual: 15000,
    precioAnual: 150000,
    features: ['Platos ilimitados', 'Categorías ilimitadas', 'Fotos opcionales', 'Código QR', 'Gráfica + platos más vistos', 'Horarios pico', 'Agotado en tiempo real', 'Personalización del menú', 'Calificaciones de clientes'],
    noFeatures: ['Sin combos ni promos', 'Sin estadísticas avanzadas'],
  },
  pro: {
    id: 'pro',
    nombre: 'Pro',
    precioMensual: 29000,
    precioAnual: 290000,
    features: ['Todo del Básico', 'Código QR', 'Combos y promociones', 'Plato del día', 'Plato ganador', 'Embudo de conversión', 'Vistas vs pedidos', 'Mejores y peores días', 'Reporte semanal PDF'],
    noFeatures: [],
  },
}

// Orden de renderizado de las cards en /suscripcion.
export const LISTA_PLANES: PlanInfo[] = [PLANES.gratis, PLANES.basico, PLANES.pro]

// Jerarquia de planes, de menor a mayor. LISTA CERRADA: es lo que decide si un
// plan_programado es una bajada (lib/suscripciones esBajadaDePlan) antes de que
// el cron lo escriba como plan. Un string fuera de esta lista no es un plan.
export const ORDEN_PLANES: readonly Plan[] = ['gratis', 'basico', 'pro']

export function precioDe(plan: Plan, periodo: Periodo): number {
  return periodo === 'anual' ? PLANES[plan].precioAnual : PLANES[plan].precioMensual
}

// Pesos ahorrados al año con el plan anual vs pagar 12 meses sueltos.
export function ahorroAnual(plan: Plan): number {
  return PLANES[plan].precioMensual * 12 - PLANES[plan].precioAnual
}

// Unidad de la API de Wompi: amount_in_cents (COP * 100). F4.a-2 la consume.
export function centavosDe(plan: Plan, periodo: Periodo): number {
  return precioDe(plan, periodo) * 100
}
