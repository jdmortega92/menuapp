import { menuVisible } from '@/lib/limiteGratis'
import type { DatosMenu, MenuVivo } from '@/lib/lecturasMenu'
import type { EstadoMenu } from '@/lib/pedidoDisponible'
import type { ContextoPrecios } from '@/lib/precioPedido'
import { indicesPromos } from '@/lib/promoIndices'
import { visibilidadMenu } from '@/lib/visibilidadMenu'

// ── De las filas de la base al menú (CIERRE 10) ──
// PURO. La página y la revisión del pedido arman el menú con estas mismas
// funciones: así el precio que se confirma es el que se ve.

type Rest = MenuVivo['restaurante'] | undefined

/** Categorías con sus platos, ya con el límite del plan Gratis (lib/limiteGratis):
 *  se aplica AQUÍ, antes de todo lo que lee el menú. */
export function categoriasDelMenu(cyp: DatosMenu['cyp'] | undefined, rest: Rest, calif?: DatosMenu['calif']) {
  if (!cyp) return []
  const { categorias, platos } = menuVisible({ ...cyp, plan: rest?.plan, enGracia: rest?.en_gracia })
  return categorias.map((cat) => ({
    id: cat.id,
    nombre: cat.nombre,
    hora_inicio: cat.hora_inicio || null,
    hora_fin: cat.hora_fin || null,
    platos: platos.filter((p) => p.categoria_id === cat.id).map((p) => ({
      id: p.id,
      nombre: p.nombre,
      precio: p.precio,
      descripcion: p.descripcion || '',
      disponible: p.disponible,
      foto_url: p.foto_url || null,
      estrellas: calif?.[p.id]?.promedio ?? 0,
      resenas: calif?.[p.id]?.count ?? 0,
      variantes: ((p as any).variantes || []).slice().sort((a: any, b: any) => a.orden - b.orden),
    })),
  }))
}

/** Los combos son de Pro. Se vacían aquí para que, si el plan vence con el menú
 *  abierto, el combo del pedido salga con el aviso de "ya no disponible". Igual si el
 *  dueño apagó Combos. `config` undefined = aún no se ha leído: no quita nada. */
export const combosDelMenu = (combos: DatosMenu['combos'] | undefined, rest: Rest, config: MenuVivo['config'] | undefined) =>
  rest?.plan === 'pro' && (config === undefined || config?.combos_activo) ? combos ?? [] : []

/** Platos y combos en una sola lista: donde se busca cada línea del pedido. */
export const todosLosPlatosDe = (categorias: any[], combos: any[]): any[] => [
  ...categorias.flatMap((c: any) => c.platos),
  ...combos.map((c: any) => ({ id: c.id, nombre: c.nombre, precio: c.precio, descripcion: c.descripcion || '', disponible: true, foto_url: null })),
]

/** Qué se puede pedir y a qué precio con una lectura recién hecha. */
export function menuAhora(m: MenuVivo, ahora: Date): { estadoMenu: EstadoMenu; precios: ContextoPrecios } {
  const esPro = m.restaurante?.plan === 'pro'
  const categorias = categoriasDelMenu(m.cyp, m.restaurante)
  const combos = combosDelMenu(m.combos, m.restaurante, m.config)
  const { estadoMenu, promosVisibles } = visibilidadMenu({
    categorias, combosEnriquecidos: combos, promosPublico: m.promos, platoDia: m.platoDia, platoGanador: null,
    config: m.config, esProPublico: esPro, busqueda: '', ahora,
  })
  return {
    estadoMenu,
    precios: {
      platos: todosLosPlatosDe(categorias, combos),
      platoDia: esPro && m.config?.plato_dia_activo ? m.platoDia : null,
      ...indicesPromos(promosVisibles, esPro && !!m.config?.promos_activo),
    },
  }
}
