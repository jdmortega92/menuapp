import { fechaColombia } from './fechas'
import { LIMITE_GRATIS } from './planes'
import { fechaCalendario, restarDias } from './suscripciones'

// ── Límite del plan Gratis (CIERRE 8b-2) ──
// Reglas PURAS. El menú público muestra la primera categoría con platos y sus
// primeros 10; el resto se oculta, NUNCA se borra, y vuelve solo al pagar.

/** Días DESPUÉS del último día pagado en que el menú sigue completo. */
export const DIAS_GRACIA = 5

// ── Orden ──

interface ConOrden { id: string; orden?: number | null; created_at?: string | null }

/** orden, y si empatan: lo más viejo primero, y luego el id. Es el mismo orden que
 *  piden las lecturas a la base; sin desempate, "los primeros 10" podrían cambiar. */
export function compararOrden(a: ConOrden, b: ConOrden): number {
  const o = (a.orden ?? Infinity) - (b.orden ?? Infinity)
  if (o) return o // NaN (los dos sin orden) también cae al desempate
  const fa = a.created_at ?? ''
  const fb = b.created_at ?? ''
  if (fa !== fb) return fa < fb ? -1 : 1
  return a.id < b.id ? -1 : a.id > b.id ? 1 : 0
}

/** El orden de algo nuevo: después del más alto. Con la cantidad de la lista se
 *  repetía un número cuando antes se había borrado algo. */
export function siguienteOrden(lista: { orden?: number | null }[]): number {
  return lista.reduce((max, x) => Math.max(max, x.orden ?? -1), -1) + 1
}

/** Sube o baja un elemento y RENUMERA la lista (0, 1, 2...): intercambiar dos
 *  números iguales no movía nada. `lista` llega ordenada. null = no hay a dónde. */
export function moverEnLista<T extends ConOrden>(lista: T[], id: string, direccion: 'arriba' | 'abajo'): T[] | null {
  const desde = lista.findIndex(x => x.id === id)
  const hasta = desde + (direccion === 'arriba' ? -1 : 1)
  if (desde === -1 || hasta < 0 || hasta >= lista.length) return null
  const nueva = [...lista]
  nueva.splice(hasta, 0, ...nueva.splice(desde, 1))
  return nueva.map((x, orden) => x.orden === orden ? x : { ...x, orden })
}

// ── Qué se ve ──

/** Lo que muestra el menú público. `categorias` y `platos` llegan YA ordenados.
 *  Los agotados cuentan. Si ninguna categoría tiene platos, queda la primera. */
export function menuVisible<C extends { id: string }, P extends { categoria_id?: string | null }>(p: {
  categorias: C[]
  platos: P[]
  plan: string | null | undefined
  enGracia: boolean | null | undefined
}): { categorias: C[]; platos: P[]; limitado: boolean } {
  if ((p.plan ?? 'gratis') !== 'gratis' || p.enGracia) {
    return { categorias: p.categorias, platos: p.platos, limitado: false }
  }
  const conPlatos = p.categorias.filter(c => p.platos.some(x => x.categoria_id === c.id))
  const categorias = (conPlatos.length > 0 ? conPlatos : p.categorias).slice(0, LIMITE_GRATIS.categorias)
  const ids = new Set(categorias.map(c => c.id))
  return {
    categorias,
    platos: p.platos.filter(x => ids.has(x.categoria_id ?? '')).slice(0, LIMITE_GRATIS.platos),
    limitado: true,
  }
}

/** true si con este plan ya no se puede crear otro. Rige desde el primer día en
 *  Gratis, también durante la gracia. Cuenta TODO el restaurante. */
export function enElLimite(plan: string | null | undefined, que: 'categorias' | 'platos', cuantos: number): boolean {
  return plan === 'gratis' && cuantos >= LIMITE_GRATIS[que]
}

// ── Gracia ──

/** El último día con el menú completo ('YYYY-MM-DD'), o '' si no hay gracia.
 *  Gemela de public.menu_en_gracia (migración 20261231000000), que la calcula para
 *  el visitante sin exponer plan_expira. limiteGratis.test.ts las compara. */
export function finDeGracia(
  r: { plan?: string | null; fue_pago?: boolean | null; plan_expira?: string | null },
  hoy: string = fechaColombia(),
): string {
  if (r.plan !== 'gratis' || r.fue_pago !== true) return ''
  const expira = fechaCalendario(r.plan_expira)
  if (!expira) return ''
  const fin = restarDias(expira, -DIAS_GRACIA)
  // Desde el propio día E: quien cancela pasa a Gratis ese día, y su menú no puede
  // recortarse un día y volver al siguiente. Antes de E no hay gracia: un Gratis
  // con fecha futura es una devolución o un cambio a mano.
  return hoy >= expira && hoy <= fin ? fin : ''
}

// ── Textos del dueño ──

export const TEXTO_OCULTO = 'Oculto en tu menú'
export const TEXTO_LIMITE = {
  categorias: `Llegaste al límite del plan Gratis: ${LIMITE_GRATIS.categorias} categoría.`,
  platos: `Llegaste al límite del plan Gratis: ${LIMITE_GRATIS.platos} platos.`,
} as const
/** "1 categoría y 10 platos", para avisos y correos. */
export const TEXTO_CUPO = `${LIMITE_GRATIS.categorias} categoría y ${LIMITE_GRATIS.platos} platos`
