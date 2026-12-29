import type { createClient } from '@/lib/supabase-browser'
import { parseCartKey } from '@/lib/cart'
import { isCurrentlyVisible } from '@/lib/visibility'

// ── Qué líneas del pedido se pueden servir AHORA (CIERRE 7b, C-07) ──
// Regla PURA y única. La usan el menú (para no ofrecer lo agotado), el aviso de
// la página, la apertura de "Tu pedido" y el envío por WhatsApp.
//
// Sale del pedido: plato agotado, borrado o de una categoría fuera de horario;
// variante borrada; combo inactivo, fuera de su día/horario, o con al menos un
// plato que no se puede servir (la cocina no puede entregarlo completo).

export interface PlatoEstado {
  id: string
  disponible: boolean
  horaInicio: string | null
  horaFin: string | null
  variantesIds: string[]
}

export interface ComboEstado {
  id: string
  dias: string[] | null
  horaInicio: string | null
  horaFin: string | null
  platosIds: string[]
}

export interface EstadoMenu {
  platos: Map<string, PlatoEstado>
  /** Solo combos ACTIVOS: uno que no está aquí ya no se vende. */
  combos: Map<string, ComboEstado>
}

function platoSeSirve(plato: PlatoEstado | undefined, ahora: Date): boolean {
  if (!plato || !plato.disponible) return false
  return isCurrentlyVisible({ horaInicio: plato.horaInicio, horaFin: plato.horaFin, ahora })
}

export function comboSeSirve(combo: ComboEstado | undefined, platos: EstadoMenu['platos'], ahora: Date): boolean {
  if (!combo || combo.platosIds.length === 0) return false
  if (!isCurrentlyVisible({ dias: combo.dias, horaInicio: combo.horaInicio, horaFin: combo.horaFin, ahora })) return false
  return combo.platosIds.every(id => platoSeSirve(platos.get(id), ahora))
}

function lineaSeSirve(cartKey: string, estado: EstadoMenu, ahora: Date): boolean {
  const { platoId, varianteId } = parseCartKey(cartKey)
  const plato = estado.platos.get(platoId)
  if (!plato) return comboSeSirve(estado.combos.get(platoId), estado.platos, ahora)
  if (varianteId && !plato.variantesIds.includes(varianteId)) return false
  return platoSeSirve(plato, ahora)
}

/** Las cart keys que ya no se pueden servir. */
export function clavesNoDisponibles(cartKeys: string[], estado: EstadoMenu, ahora: Date): string[] {
  return cartKeys.filter(k => !lineaSeSirve(k, estado, ahora))
}

/** Copia de un registro por cart key sin las claves indicadas. */
export function sinClaves<T>(registro: Record<string, T>, claves: string[]): Record<string, T> {
  return Object.fromEntries(Object.entries(registro).filter(([k]) => !claves.includes(k)))
}

/** Nombres para el aviso, sin repetir. Un plato borrado ya no está en los datos:
 *  por eso el nombre se guarda al agregarlo y llega aquí como parámetro. */
export function nombresDeClaves(claves: string[], nombres: Record<string, string>): string[] {
  return [...new Set(claves.map(k => nombres[k] ?? 'Un plato'))]
}

/** Estado a partir de lo que el menú ya tiene cargado (puede estar viejo). */
export function estadoDesdeMenu(categorias: any[], combos: any[]): EstadoMenu {
  const platos = new Map<string, PlatoEstado>()
  for (const cat of categorias) {
    for (const p of cat.platos) {
      platos.set(p.id, {
        id: p.id,
        disponible: !!p.disponible,
        horaInicio: cat.hora_inicio ?? null,
        horaFin: cat.hora_fin ?? null,
        variantesIds: (p.variantes ?? []).map((v: any) => v.id),
      })
    }
  }
  return {
    platos,
    combos: new Map(combos.map((c: any) => [c.id, {
      id: c.id,
      dias: c.dias ?? null,
      horaInicio: c.horario_inicio ?? null,
      horaFin: c.horario_fin ?? null,
      platosIds: c.platosIds ?? [],
    }])),
  }
}

/** Lectura DIRECTA de la base, sin SWR: el menú abierto puede llevar minutos sin
 *  refrescarse. Lanza si cualquiera de las tres lecturas falla. */
export async function leerEstadoMenu(
  supabase: ReturnType<typeof createClient>,
  restauranteId: string,
  signal: AbortSignal,
): Promise<EstadoMenu> {
  const [cats, platos, combos] = await Promise.all([
    supabase.from('categorias').select('id, hora_inicio, hora_fin')
      .eq('restaurante_id', restauranteId).abortSignal(signal),
    supabase.from('platos').select('id, categoria_id, disponible, variantes:plato_variantes(id)')
      .eq('restaurante_id', restauranteId).abortSignal(signal),
    supabase.from('combos').select('id, dias, horario_inicio, horario_fin, combo_platos(plato_id)')
      .eq('restaurante_id', restauranteId).eq('activo', true).abortSignal(signal),
  ])
  const error = cats.error ?? platos.error ?? combos.error
  if (error) throw error

  const filasPlatos: any[] = platos.data ?? []
  return estadoDesdeMenu(
    (cats.data ?? []).map((c: any) => ({ ...c, platos: filasPlatos.filter(p => p.categoria_id === c.id) })),
    (combos.data ?? []).map((c: any) => ({ ...c, platosIds: (c.combo_platos ?? []).map((cp: any) => cp.plato_id) })),
  )
}
