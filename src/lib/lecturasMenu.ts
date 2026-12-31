import type { SupabaseClient } from '@supabase/supabase-js'
import type { Categoria, DiaSemana, Plato, TipoPromo } from '@/types'
import type { CalificacionesPorPlato } from '@/hooks/data/useCalificacionesAggregate'
import type { ComboPublico } from '@/hooks/data/useCombos'
import type { ConfigRestaurantePublico } from '@/hooks/data/useConfigRestaurante'
import type { HorarioRestaurante } from '@/hooks/data/useHorarios'
import type { PlatoDelDiaPublico } from '@/hooks/data/usePlatoDelDia'
import type { PlatoGanadorPublico } from '@/hooks/data/usePlatoGanador'
import type { PromoPublica } from '@/hooks/data/usePromos'
import type { RestaurantePublico } from '@/hooks/data/useRestauranteBySlug'

// ── Lecturas del menú público (CIERRE 10) ──
// UNICO lugar: las usan los hooks (navegador), la copia del servidor
// (lib/copiaMenu) y la revisión antes de enviar un pedido. Reciben el cliente
// porque un módulo 'use client' no se puede llamar desde el servidor.
// TODAS lanzan si fallan: un fallo no es "no hay". Sin eso se guardaría una copia
// a medias, o un refresco fallido borraría lo que ya está en pantalla.

type Cliente = Pick<SupabaseClient, 'from' | 'rpc'>

export interface CategoriasYPlatos { categorias: Categoria[]; platos: Plato[] }

/** Todo lo que necesita el menú público, con la forma que devuelven sus hooks. */
export interface DatosMenu {
  restaurante: RestaurantePublico
  cyp: CategoriasYPlatos
  calif: CalificacionesPorPlato
  platoDia: PlatoDelDiaPublico | null
  combos: ComboPublico[]
  promos: PromoPublica[]
  ganador: PlatoGanadorPublico | null
  config: ConfigRestaurantePublico | null
  horarios: HorarioRestaurante[]
}

/** Lo que decide qué se puede pedir y a qué precio. */
export type MenuVivo = Pick<DatosMenu, 'cyp' | 'platoDia' | 'combos' | 'promos' | 'config'> & {
  restaurante: RestaurantePublico | null
}

const con = <Q extends { abortSignal: (s: AbortSignal) => unknown }>(q: Q, signal?: AbortSignal): Q =>
  signal ? q.abortSignal(signal) as Q : q

/** null SOLO si la consulta salió bien y no hay fila (por eso maybeSingle). */
export async function leerRestaurante(sb: Cliente, slug: string, signal?: AbortSignal): Promise<RestaurantePublico | null> {
  const { data, error } = await con(sb.rpc('menu_publico_por_slug', { p_slug: slug }), signal).maybeSingle()
  if (error) throw error
  return data as RestaurantePublico | null
}

// El desempate (fecha de creación, id) es el de lib/limiteGratis.compararOrden:
// "los primeros 10" tienen que ser siempre los mismos (CIERRE 8b-2).
export async function leerCategoriasYPlatos(sb: Cliente, restauranteId: string, signal?: AbortSignal): Promise<CategoriasYPlatos> {
  const [cats, platos] = await Promise.all([
    con(sb.from('categorias').select('*')
      .eq('restaurante_id', restauranteId)
      .order('orden', { ascending: true })
      .order('created_at', { ascending: true })
      .order('id', { ascending: true }), signal),
    con(sb.from('platos').select('*, variantes:plato_variantes(*)')
      .eq('restaurante_id', restauranteId)
      .order('orden', { ascending: true })
      .order('created_at', { ascending: true })
      .order('id', { ascending: true })
      .order('orden', { ascending: true, foreignTable: 'plato_variantes' }), signal),
  ])
  const error = cats.error ?? platos.error
  if (error) throw error
  return { categorias: (cats.data ?? []) as Categoria[], platos: (platos.data ?? []) as Plato[] }
}

export async function leerCalificaciones(sb: Cliente, restauranteId: string): Promise<CalificacionesPorPlato> {
  const { data, error } = await sb.from('calificaciones').select('plato_id, estrellas').eq('restaurante_id', restauranteId)
  if (error) throw error

  const stats: Record<string, { total: number; count: number }> = {}
  for (const c of (data ?? []) as { plato_id: string; estrellas: number }[]) {
    const s = (stats[c.plato_id] ??= { total: 0, count: 0 })
    s.total += c.estrellas
    s.count += 1
  }
  return Object.fromEntries(Object.entries(stats).map(([id, s]) =>
    [id, { promedio: Number((s.total / s.count).toFixed(1)), count: s.count }]))
}

const horaCorta = (t: string | null | undefined): string | null => (t ? t.slice(0, 5) : null)

/** La variante fijada por el dueño en un destacado, o null. */
function varianteFija(fila: any): { id: string; nombre: string; precio: number } | null {
  const v = fila.variante_id && (fila.platos.plato_variantes ?? []).find((x: any) => x.id === fila.variante_id)
  return v ? { id: v.id, nombre: v.nombre, precio: v.precio } : null
}

export async function leerPlatoDelDia(sb: Cliente, restauranteId: string, signal?: AbortSignal): Promise<PlatoDelDiaPublico | null> {
  const { data, error } = await con(sb.from('plato_del_dia').select('*, platos(*, plato_variantes(*))')
    .eq('restaurante_id', restauranteId).eq('activo', true), signal).maybeSingle()
  if (error) throw error
  const pd = data as any
  if (!pd?.platos) return null
  return {
    id: pd.platos.id,
    nombre: pd.platos.nombre,
    precio: pd.platos.precio,
    precioEspecial: pd.precio_especial,
    descripcion: pd.platos.descripcion ?? null,
    horaInicio: horaCorta(pd.horario_inicio),
    horaFin: horaCorta(pd.horario_fin),
    varianteId: pd.variante_id ?? null,
    variante: varianteFija(pd),
  }
}

export async function leerPlatoGanador(sb: Cliente, restauranteId: string): Promise<PlatoGanadorPublico | null> {
  const { data, error } = await sb.from('plato_ganador').select('*, platos(*, plato_variantes(*))')
    .eq('restaurante_id', restauranteId).eq('activo', true).maybeSingle()
  if (error) throw error
  const pg = data as any
  if (!pg?.platos) return null
  return {
    id: pg.platos.id,
    nombre: pg.platos.nombre,
    precio: pg.platos.precio,
    descripcion: pg.platos.descripcion ?? null,
    foto_url: pg.platos.foto_url ?? null,
    titulo: pg.titulo,
    descripcionEspecial: pg.descripcion ?? null,
    varianteId: pg.variante_id ?? null,
    variante: varianteFija(pg),
  }
}

export async function leerCombos(sb: Cliente, restauranteId: string, signal?: AbortSignal): Promise<ComboPublico[]> {
  const { data, error } = await con(sb.from('combos')
    .select('*, combo_platos(plato_id, variante_id, platos(nombre, precio))')
    .eq('restaurante_id', restauranteId).eq('activo', true)
    .order('created_at', { ascending: false }), signal)
  if (error) throw error
  return ((data ?? []) as any[]).map((c) => ({
    id: c.id,
    nombre: c.nombre,
    descripcion: c.descripcion ?? null,
    precio: c.precio,
    precioIndividual: c.precio_individual,
    platos: (c.combo_platos ?? []).map((cp: any) => cp.platos?.nombre || 'Plato'),
    platosIds: (c.combo_platos ?? []).map((cp: any) => cp.plato_id),
    comboPlatos: (c.combo_platos ?? []).map((cp: any) => ({
      plato_id: cp.plato_id,
      variante_id: cp.variante_id ?? null,
      nombre: cp.platos?.nombre || '',
      precioBase: cp.platos?.precio || 0,
    })),
    dias: (c.dias && c.dias.length > 0) ? c.dias as DiaSemana[] : null,
    horario_inicio: c.horario_inicio ?? null,
    horario_fin: c.horario_fin ?? null,
  }))
}

export async function leerPromos(sb: Cliente, restauranteId: string, signal?: AbortSignal): Promise<PromoPublica[]> {
  const { data, error } = await con(sb.from('promos')
    .select('*, promo_platos(plato_id, variante_id, platos(nombre))')
    .eq('restaurante_id', restauranteId).eq('activo', true)
    .order('created_at', { ascending: false }), signal)
  if (error) throw error
  return ((data ?? []) as any[]).map((p) => ({
    id: p.id,
    nombre: p.nombre,
    descripcion: p.descripcion ?? null,
    tipo: p.tipo as TipoPromo,
    valor: p.valor ?? null,
    dias: (p.dias ?? []) as DiaSemana[],
    platos: (p.promo_platos ?? []).map((pp: any) => pp.platos?.nombre || 'Plato'),
    platosIds: (p.promo_platos ?? []).map((pp: any) => pp.plato_id),
    promoPlatos: (p.promo_platos ?? []).map((pp: any) => ({ plato_id: pp.plato_id, variante_id: pp.variante_id ?? null })),
  }))
}

export async function leerConfig(sb: Cliente, restauranteId: string, signal?: AbortSignal): Promise<ConfigRestaurantePublico | null> {
  const { data, error } = await con(sb.from('config_restaurante').select('*')
    .eq('restaurante_id', restauranteId), signal).maybeSingle()
  if (error) throw error
  return (data as ConfigRestaurantePublico | null) ?? null
}

export async function leerHorarios(sb: Cliente, restauranteId: string): Promise<HorarioRestaurante[]> {
  const { data, error } = await sb.from('horarios').select('*').eq('restaurante_id', restauranteId)
  if (error) throw error
  return (data ?? []) as HorarioRestaurante[]
}

/** El menú completo, o null si el restaurante no existe. Lanza si CUALQUIER lectura
 *  falla: nunca devuelve un menú a medias. */
export async function leerMenuCompleto(sb: Cliente, slug: string): Promise<DatosMenu | null> {
  const restaurante = await leerRestaurante(sb, slug)
  if (!restaurante) return null
  const id = restaurante.id
  const [cyp, calif, platoDia, combos, promos, ganador, config, horarios] = await Promise.all([
    leerCategoriasYPlatos(sb, id), leerCalificaciones(sb, id), leerPlatoDelDia(sb, id), leerCombos(sb, id),
    leerPromos(sb, id), leerPlatoGanador(sb, id), leerConfig(sb, id), leerHorarios(sb, id),
  ])
  return { restaurante, cyp, calif, platoDia, combos, promos, ganador, config, horarios }
}

/** Lectura DIRECTA antes de enviar un pedido: disponibilidad, precios y plan de
 *  AHORA. El menú abierto puede venir de una copia vieja. Lanza si algo falla. */
export async function leerMenuVivo(sb: Cliente, restauranteId: string, slug: string, signal: AbortSignal): Promise<MenuVivo> {
  const [restaurante, cyp, combos, promos, platoDia, config] = await Promise.all([
    leerRestaurante(sb, slug, signal), leerCategoriasYPlatos(sb, restauranteId, signal), leerCombos(sb, restauranteId, signal),
    leerPromos(sb, restauranteId, signal), leerPlatoDelDia(sb, restauranteId, signal), leerConfig(sb, restauranteId, signal),
  ])
  return { restaurante, cyp, combos, promos, platoDia, config }
}
