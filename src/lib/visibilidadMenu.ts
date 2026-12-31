import { isCurrentlyVisible } from '@/lib/visibility'
import { comboSeSirve, estadoDesdeMenu } from '@/lib/pedidoDisponible'

// ── visibilidadMenu — cadena de visibilidad del menú público ──
// Derivación PURA (sin estado, sin fetch): categorías por horario → platos
// visibles → combos/promos visibles → día/ganador → búsqueda →
// dedup de destacados en el listado.
//
// CONTRATO de tiempo: `ahora` llega como PARÁMETRO — la página lo computa una
// vez por render junto a useTick(60s). NO llama new Date() ni usa useMemo: la
// cadena se recomputa en cada render A PROPÓSITO para que la visibilidad por
// horario se refresque con el tick (no "optimizar").
// `ahora: null` = la hora todavía no se sabe (servidor e hidratación, CIERRE 10):
// solo cuenta como abierto lo que NO depende de la hora ni del día; las categorías
// con horario se listan con su horario escrito, sin poder pedir.
export function visibilidadMenu({
  categorias,
  combosEnriquecidos,
  promosPublico,
  platoDia,
  platoGanador,
  config,
  esProPublico,
  busqueda,
  ahora,
}: {
  categorias: any[]
  combosEnriquecidos: any[]
  promosPublico: any[]
  platoDia: any
  platoGanador: any
  config: any
  esProPublico: boolean
  busqueda: string
  ahora: Date | null
}) {
  const vigente = (o: { horaInicio?: string | null; horaFin?: string | null; dias?: string[] | null }) =>
    ahora ? isCurrentlyVisible({ ...o, ahora }) : !(o.horaInicio && o.horaFin) && !o.dias?.length

  // Las categorías con horario configurado siempre respetan su ventana,
  // independientemente del antiguo toggle global.
  const categoriasPorHorario = categorias.filter((cat: any) =>
    vigente({ horaInicio: cat.hora_inicio, horaFin: cat.hora_fin })
  )

  // IDs de platos visibles por horario
  const platosVisiblesIds = new Set<string>(categoriasPorHorario.flatMap((c: any) => c.platos.map((p: any) => p.id)))

  // Visibles por horario Y no agotados: lo que se puede pedir ya (CIERRE 7b).
  const platosPediblesIds = new Set<string>(
    categoriasPorHorario.flatMap((c: any) => c.platos.filter((p: any) => p.disponible).map((p: any) => p.id))
  )

  // Filtrar combos: solo mostrar si se pueden servir completos. La regla (día y
  // horario del combo, cada plato en horario y sin agotar) vive en
  // lib/pedidoDisponible, la misma que decide qué sale del pedido.
  const estadoMenu = estadoDesdeMenu(categorias, combosEnriquecidos)
  const combosVisibles = combosEnriquecidos.filter((combo: any) =>
    // Excluir combos sin precio válido
    combo.precio !== null && combo.precio !== undefined
    && ahora !== null && comboSeSirve(estadoMenu.combos.get(combo.id), estadoMenu.platos, ahora)
  )

  // Filtrar promos: solo mostrar si TODOS sus platos son visibles Y la promo es válida
  const promosVisibles = promosPublico.filter((promo: any) => {
    // Excluir promos con datos inválidos (valor null/undefined cuando se requiere)
    const requiereValor = promo.tipo === 'descuento'
    if (requiereValor && (promo.valor === null || promo.valor === undefined || promo.valor === 0)) {
      return false
    }
    if (!vigente({ dias: promo.dias })) return false
    return promo.platosIds?.every((id: string) => platosVisiblesIds.has(id))
  })

  // Plato del día: respeta su propia ventana horaria
  const platoDiaEnHorario = vigente({
    horaInicio: platoDia?.horaInicio,
    horaFin: platoDia?.horaFin,
  })
  // Agotado = no se destaca; el plato vuelve al listado con su "Agotado".
  const platoDiaVisible = platoDia && platoDiaEnHorario && platosPediblesIds.has(platoDia.id)
  const platoGanadorVisible = platoGanador && platosPediblesIds.has(platoGanador.id)

  // Sorpréndeme ya no se decide aqui: la regla completa (2 categorias exactas,
  // ambas abiertas, plan, toggle, busqueda) vive en lib/sorprendeme y la aplica
  // la pagina con categoriasPorHorario (CIERRE P1).

  // Nunca un menú en blanco (CIERRE 8b-3): si ninguna categoría abierta tiene
  // platos, se LISTAN todas, las cerradas marcadas `cerrada` (se leen con su
  // horario, no se piden). Cubre también la única categoría del plan Gratis.
  const hayAlgoAbierto = categoriasPorHorario.some((cat: any) => cat.platos.length > 0)
  const categoriasListables = !hayAlgoAbierto || ahora === null
    ? categorias.map((cat: any) => categoriasPorHorario.includes(cat) ? cat : { ...cat, cerrada: true })
    : categoriasPorHorario

  const categoriasFiltradas = busqueda.trim()
    ? categoriasListables.map((cat: any) => ({ ...cat, platos: cat.platos.filter((p: any) => p.nombre.toLowerCase().includes(busqueda.toLowerCase()) || p.descripcion?.toLowerCase().includes(busqueda.toLowerCase())) })).filter((cat: any) => cat.platos.length > 0)
    : categoriasListables

  // F8.7 — Hide platos that are currently being shown as featured (plato del día / ganador)
  // from the regular listing. Gated on the SAME visibility condition as the featured cards
  // so the plato never disappears entirely (e.g. outside día horario, the featured card
  // unmounts and the listing card reappears).
  const idsOcultarEnListado = new Set<string>()
  if (esProPublico && config?.plato_dia_activo && platoDiaVisible && !busqueda.trim() && platoDia) {
    idsOcultarEnListado.add(platoDia.id)
  }
  if (esProPublico && config?.plato_ganador_activo && platoGanadorVisible && !busqueda.trim() && platoGanador) {
    idsOcultarEnListado.add(platoGanador.id)
  }
  // Una categoría sin platos que listar no muestra su título, en ningún plan.
  const categoriasListado = categoriasFiltradas
    .map((cat: any) => ({ ...cat, platos: cat.platos.filter((p: any) => !idsOcultarEnListado.has(p.id)) }))
    .filter((cat: any) => cat.platos.length > 0)

  return {
    categoriasPorHorario,
    estadoMenu,
    combosVisibles,
    promosVisibles,
    platoDiaVisible,
    platoGanadorVisible,
    categoriasFiltradas,
    categoriasListado,
  }
}
