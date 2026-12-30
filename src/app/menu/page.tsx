'use client'

import { useState, useEffect, useMemo, useCallback, useRef } from 'react'
import { Search, Lock, X, ExternalLink, Utensils, Tag, Sparkles, BadgePercent, ConciergeBell, Trophy, PackageOpen, Clock, Check, TriangleAlert } from 'lucide-react'
import Icono, { estiloBotonIcono } from '@/components/ui/Icono'
import Boton from '@/components/ui/Boton'
import ErrorCarga from '@/components/ui/ErrorCarga'
import { useRouter } from 'next/navigation'
import { useAuth } from '@/hooks'
import { useCategoriasYPlatos } from '@/hooks/data/useCategoriasYPlatos'
import { usePlatoDelDia } from '@/hooks/data/usePlatoDelDia'
import { useCombos } from '@/hooks/data/useCombos'
import { usePromos } from '@/hooks/data/usePromos'
import { useConfigRestaurante } from '@/hooks/data/useConfigRestaurante'
import { usePlatoGanador } from '@/hooks/data/usePlatoGanador'
import { createClient } from '@/lib/supabase-browser'
import CropModal from '@/components/ui/CropModal'
import BottomNav from '@/components/BottomNav'
import ConfirmarEliminar from '@/components/menu-admin/ConfirmarEliminar'
import { construirTextoVinculaciones } from '@/components/menu-admin/VarianteEditor'
import CategoriaForm from '@/components/menu-admin/CategoriaForm'
import CategoriaSection from '@/components/menu-admin/CategoriaSection'
import HorarioCategoriaModal from '@/components/menu-admin/HorarioCategoriaModal'
import PlatoDelDiaForm from '@/components/menu-admin/PlatoDelDiaForm'
import PlatoGanadorForm from '@/components/menu-admin/PlatoGanadorForm'
import ComboForm from '@/components/menu-admin/ComboForm'
import PromoForm from '@/components/menu-admin/PromoForm'
import { invalidateAll } from '@/lib/swr'
import { formato12h } from '@/lib/time'
import { formatoPrecio } from '@/lib/precio'
import { formatDias } from '@/lib/dias'
import { puedeSubirFoto as calcularPuedeSubirFoto, LIMITE_FOTOS_GRATIS } from '@/lib/fotosGate'
import { PLANES } from '@/lib/planes'
import { enElLimite, finDeGracia, menuVisible, moverEnLista, siguienteOrden } from '@/lib/limiteGratis'
import { AvisoLimite, AvisoMenuGratis } from '@/components/menu-admin/AvisosGratis'
import type { Plan, Variante } from '@/types'

// construirTextoVinculaciones se movió a components/menu-admin/VarianteEditor
// (lo comparten los modales de borrado de aquí y las notas de fila marcada del editor).

interface Plato {
  id: string; nombre: string; precio: number; descripcion: string; disponible: boolean; foto_url: string | null
  variantes?: Variante[]
}
interface Categoria {
  id: string; nombre: string; orden: number; platos: Plato[]; hora_inicio?: string | null; hora_fin?: string | null
}

// El shape ComboItem vive en components/menu-admin/ComboForm (F8.5b).

// El shape PromoItem vive en components/menu-admin/PromoForm.

export default function MiMenuPage() {
  const router = useRouter()
  const { usuario, restaurante: rest, cargando: cargandoAuth, errorRestaurante, mutateRestaurante } = useAuth()
  const plan = (rest?.plan || 'gratis') as string
  const esPro = plan === 'pro'
  const esBasico = plan === 'basico' || plan === 'pro'

  // ── SWR data hooks ──
  const { data: catsAndPlatos, error: errorCyp, mutate: mutateCategoriasYPlatos } = useCategoriasYPlatos(rest?.id)
  const { data: platoDiaSwr } = usePlatoDelDia(rest?.id, { includeInactive: true })
  const { data: combosSwr, error: errorCombos, mutate: mutateCombos } = useCombos(rest?.id, { includeInactive: true })
  const { data: promosSwr, error: errorPromos, mutate: mutatePromos } = usePromos(rest?.id, { includeInactive: true })
  const { data: configSwr, error: errorConfig, mutate: mutateConfig } = useConfigRestaurante(rest?.id)
  const { data: platoGanadorSwr } = usePlatoGanador(rest?.id, { includeInactive: true })

  const cargandoMenu = !catsAndPlatos || !configSwr
  // Falló y no hay nada cargado (CIERRE 7b). Si solo falla un refresco, SWR
  // conserva los datos y la página sigue igual.
  const fallaCyp = !!errorCyp && catsAndPlatos === undefined
  const fallaConfig = !!errorConfig && configSwr === undefined
  const fallaCombos = !!errorCombos && combosSwr === undefined
  const fallaPromos = !!errorPromos && promosSwr === undefined
  // Sin las dos listas, los conteos de los modales de borrado dirían 0 en falso.
  const vinculosSinRevisar = combosSwr === undefined || promosSwr === undefined

  // ── Fotos por plan (STRATEGIC.2) ──
  // Cupo VIVO en gratis nunca-pago: cuenta platos con foto en TODO el menú (borrar
  // libera cupo; reemplazar no lo consume). fue_pago (downgrade) no sube nada.
  const fuePago = !!rest?.fue_pago
  const fotosUsadas = useMemo(
    () => (catsAndPlatos?.platos ?? []).filter((p: any) => p.foto_url != null).length,
    [catsAndPlatos]
  )
  const puedeSubirFoto = calcularPuedeSubirFoto(plan as Plan, fuePago, fotosUsadas)
  const [tabActiva, setTabActiva] = useState<'platos' | 'combos' | 'sorprendeme'>('platos')
  // Enlace directo a la pestaña Sorpréndeme (?tab=sorprendeme), desde el aviso de
  // "Esto se desbloqueó" al confirmar un pago (CIERRE 5a).
  useEffect(() => {
    if (new URLSearchParams(window.location.search).get('tab') === 'sorprendeme') setTabActiva('sorprendeme')
  }, [])
  const [busqueda, setBusqueda] = useState('')
  // Puntero del form "Nueva categoría" — el borrador y su cuarteto viven en
  // CategoriaForm (fresh-mount por apertura). onClose estable para React.memo.
  const [mostrarFormCategoria, setMostrarFormCategoria] = useState(false)
  const cerrarFormCategoria = useCallback(() => setMostrarFormCategoria(false), [])
  // Puntero del form "Nuevo plato" (qué categoría lo tiene abierto) — el borrador,
  // su cuarteto y su maquinaria de flush viven en PlatoForm (fresh-mount).
  const [mostrarFormPlato, setMostrarFormPlato] = useState<string | null>(null)
  const cerrarFormPlato = useCallback(() => setMostrarFormPlato(null), [])
  // ── Límite del plan Gratis (lib/limiteGratis) ──
  const enLimiteCategorias = enElLimite(plan, 'categorias', catsAndPlatos?.categorias.length ?? 0)
  const enLimitePlatos = enElLimite(plan, 'platos', catsAndPlatos?.platos.length ?? 0)
  // Dónde se muestra "Llegaste al límite": junto a "+ Categoría" o en la categoría
  // (su id) donde se tocó "+ Plato". Se decide al TOCAR: el formulario que acaba de
  // crear el último permitido sigue mostrando su "Guardado".
  const [avisoLimite, setAvisoLimite] = useState<'categorias' | (string & {}) | null>(null)
  const cerrarAvisoLimite = useCallback(() => setAvisoLimite(null), [])
  // Lo que ven hoy los clientes, para marcar el resto como "Oculto en tu menú".
  const graciaHasta = rest ? finDeGracia(rest) : ''
  const idsVisibles = useMemo(() => {
    if (!catsAndPlatos) return null
    const v = menuVisible({ ...catsAndPlatos, plan, enGracia: !!graciaHasta })
    return v.limitado ? new Set([...v.categorias, ...v.platos].map(x => x.id)) : null
  }, [catsAndPlatos, plan, graciaHasta])
  // Movimientos de orden por guardar (ver guardarOrden).
  const movimientos = useRef({ cola: Promise.resolve(), pendientes: 0, fallo: false, original: catsAndPlatos })
  const [menuCategoria, setMenuCategoria] = useState<string | null>(null)
  // Puntero del rename inline de categoría — nombre + cuarteto viven en el
  // CategoriaRenameForm privado de CategoriaSection (fresh-mount por apertura).
  const [editandoCategoria, setEditandoCategoria] = useState<string | null>(null)
  // Puntero del panel de edición de plato — el borrador, originalVariantes, el
  // cuarteto, TODA la maquinaria de flush (registro/espejo/commits) y el modal
  // cascadeWarning viven en PlatoEditPanel (fresh-mount, siembra desde la prop).
  const [platoExpandido, setPlatoExpandido] = useState<string | null>(null)
  const cerrarEditPlato = useCallback(() => setPlatoExpandido(null), [])
  // Confirmación de borrado de PLATO completo (siempre se muestra; enumera referencias).
  const [platoDeleteWarning, setPlatoDeleteWarning] = useState<{
    categoriaId: string;
    platoId: string;
    nombre: string;
    combosCount: number;
    promosCount: number;
    esDiaActual: boolean;
    esGanadorActual: boolean;
    onConfirm: () => void;
  } | null>(null)
  const [categoriaDeleteWarning, setCategoriaDeleteWarning] = useState<{
    categoriaId: string;
    nombre: string;
    platosCount: number;
    combosCount: number;
    promosCount: number;
    esDiaActual: boolean;
    esGanadorActual: boolean;
    onConfirm: () => void;
  } | null>(null)
  // Confirmacion de borrado de combo/promo (CONFIRM-BEFORE-DELETE): antes la X
  // borraba directo. Solo id + nombre; el borrado real sigue en eliminarCombo/
  // eliminarPromo. Desactivar (toggle activo) NO confirma — es reversible.
  const [comboDeleteWarning, setComboDeleteWarning] = useState<{ id: string; nombre: string } | null>(null)
  const [promoDeleteWarning, setPromoDeleteWarning] = useState<{ id: string; nombre: string } | null>(null)
  const [subiendoFoto, setSubiendoFoto] = useState(false)
  // Puntero del modal de recorte — crop/zoom/croppedAreaPixels viven en
  // components/ui/CropModal (fresh-mount por apertura).
  const [cropModal, setCropModal] = useState<{ imagen: string; platoId: string; categoriaId: string } | null>(null)
  const [subTab, setSubTab] = useState<'combos' | 'promos' | 'plato-dia' | 'plato-ganador'>('combos')
  // Punteros del form de combo (crear/editar) — el borrador, su cuarteto y la
  // búsqueda de platos viven en ComboForm (fresh-mount keyed en editandoComboId).
  const [mostrarFormCombo, setMostrarFormCombo] = useState(false)
  const [editandoComboId, setEditandoComboId] = useState<string | null>(null)
  const cerrarFormCombo = useCallback(() => {
    setMostrarFormCombo(false)
    setEditandoComboId(null)
  }, [])
  // Punteros del form de promo (crear/editar) — el borrador, su cuarteto y la
  // búsqueda viven en PromoForm (fresh-mount keyed en editandoPromoId).
  const [mostrarFormPromo, setMostrarFormPromo] = useState(false)
  const [editandoPromoId, setEditandoPromoId] = useState<string | null>(null)
  const cerrarFormPromo = useCallback(() => {
    setMostrarFormPromo(false)
    setEditandoPromoId(null)
  }, [])
  // Aviso efímero genérico (banner auto-descartable). mostrarAviso(cualquier string).
  const [aviso, setAviso] = useState<string | null>(null)
  function mostrarAviso(msg: string) {
    setAviso(msg)
    setTimeout(() => setAviso(null), 3500)
  }
  // El form del plato del día (borrador + cuarteto) vive en PlatoDelDiaForm,
  // montado con key={platoDiaSwr?.id ?? 'new'} — sin estado puntero.
  const [sorprendemeCatsMenu, setSorprendemeCatsMenu] = useState<string[]>([])
  // El form del ganador (borrador + cuarteto) vive en PlatoGanadorForm, montado
  // con key={platoGanadorSwr?.id ?? 'new'} — sin estado puntero.
  // "Hay plato del día/ganador ACTIVO" se deriva de SWR (Fase 3) — antes eran
  // espejos locales seteados por efectos y por los handlers. Cambio semántico
  // aceptado: los consumidores a nivel de página (borrados, avisos, cross-check
  // día↔ganador) leen ahora el registro GUARDADO; un borrador sin guardar en el
  // otro form ya no cuenta como "activo".
  const platoDiaActivo = !!platoDiaSwr?.activo
  const platoGanadorActivo = !!platoGanadorSwr?.activo
  // Puntero del modal de horario de categoría — inicio/fin + guardando/guardado
  // viven en HorarioCategoriaModal (fresh-mount, siembra desde la categoría).
  const [horarioCategoria, setHorarioCategoria] = useState<string | null>(null)
  const cerrarHorarioCategoria = useCallback(() => setHorarioCategoria(null), [])

  // ── Callbacks estables para las filas/secciones memoizadas (BL.13) ──
  // Los handlers que leen datos vivos (categorias/combos/promos/SWR) se delegan
  // vía ref a la versión del ÚLTIMO render: identidad constante para React.memo
  // sin closures viejos (el wrapper lee liveHandlers.current al momento del
  // click, nunca al momento de crearse). Los que solo tocan setters usan
  // updates funcionales y son estables por sí mismos.
  const liveHandlers = useRef({} as {
    moverCategoria: (id: string, direccion: 'arriba' | 'abajo') => void
    moverPlato: (categoriaId: string, platoId: string, direccion: 'arriba' | 'abajo') => void
    toggleDisponible: (categoriaId: string, platoId: string) => void
    requestDeletePlato: (categoriaId: string, platoId: string) => void
    requestDeleteCategoria: (catId: string) => void
    seleccionarFoto: (platoId: string, categoriaId: string, file: File) => void
    toggleFormPlato: (catId: string) => void
  })
  liveHandlers.current = {
    moverCategoria,
    moverPlato,
    toggleDisponible,
    requestDeletePlato,
    requestDeleteCategoria,
    seleccionarFoto: seleccionarFotoLive,
    toggleFormPlato: (catId) => {
      const abierto = mostrarFormPlato === catId || (enLimitePlatos && avisoLimite === catId)
      setMostrarFormPlato(abierto || enLimitePlatos ? null : catId)
      setAvisoLimite(!abierto && enLimitePlatos ? catId : null)
    },
  }
  const onMoverCategoria = useCallback((id: string, d: 'arriba' | 'abajo') => liveHandlers.current.moverCategoria(id, d), [])
  const onMoverPlato = useCallback((c: string, p: string, d: 'arriba' | 'abajo') => liveHandlers.current.moverPlato(c, p, d), [])
  const onToggleDisponible = useCallback((c: string, p: string) => liveHandlers.current.toggleDisponible(c, p), [])
  const onRequestDeletePlato = useCallback((c: string, p: string) => liveHandlers.current.requestDeletePlato(c, p), [])
  const onRequestDeleteCategoria = useCallback((c: string) => liveHandlers.current.requestDeleteCategoria(c), [])
  const seleccionarFoto = useCallback((platoId: string, categoriaId: string, file: File) => liveHandlers.current.seleccionarFoto(platoId, categoriaId, file), [])
  const onToggleExpand = useCallback((platoId: string) => setPlatoExpandido(prev => prev === platoId ? null : platoId), [])
  const onToggleFormPlato = useCallback((catId: string) => liveHandlers.current.toggleFormPlato(catId), [])
  const onToggleMenuCategoria = useCallback((catId: string) => setMenuCategoria(prev => prev === catId ? null : catId), [])
  const onCerrarMenuCategoria = useCallback(() => setMenuCategoria(null), [])
  const onAbrirRename = useCallback((catId: string) => { setEditandoCategoria(catId); setMenuCategoria(null) }, [])
  const onCerrarRename = useCallback(() => setEditandoCategoria(null), [])
  const onAbrirHorario = useCallback((catId: string) => { setHorarioCategoria(catId); setMenuCategoria(null) }, [])

  // getHorarioPlato + horariosPorPlato + todosPlatos viven más abajo,
  // tras la declaración de `categorias` (useMemo) — ver BL.12.

  // Helper: detectar qué se afecta al poner horario a una categoría
  function detectarAfectados(catId: string): string[] {
    const cat = categorias.find(c => c.id === catId)
    if (!cat) return []
    const platosIds = cat.platos.map(p => p.id)
    const afectados: string[] = []

    // Combos
    combos.forEach(combo => {
      if (combo.platosIds?.some((id: string) => platosIds.includes(id))) {
        afectados.push(`Combo "${combo.nombre}" — solo visible en este horario`)
      }
    })

    // Promos
    promos.forEach(promo => {
      if (promo.platosIds?.some((id: string) => platosIds.includes(id))) {
        afectados.push(`Promo "${promo.nombre}" — solo visible en este horario`)
      }
    })

    // Plato del día (registro guardado en SWR, no el borrador del form)
    if (platoDiaActivo && platosIds.includes(platoDiaSwr?.plato_id)) {
      const platoNombre = cat.platos.find(p => p.id === platoDiaSwr?.plato_id)?.nombre || 'Plato'
      afectados.push(`Plato del día "${platoNombre}" — solo visible en este horario`)
    }

    // Sorpréndeme
    if (sorprendemeCatsMenu.includes(catId)) {
      afectados.push(`Sorpréndeme — esta categoría está seleccionada, solo funcionará en este horario`)
    }

    return afectados
  }

  // El guardado del horario de categoría vive en HorarioCategoriaModal.


  async function actualizarSorprendemeCats(nuevas: string[]) {
    setSorprendemeCatsMenu(nuevas)
    if (!rest?.id) return
    const supabase = createClient()
    await supabase.from('config_restaurante').update({ sorprendeme_categorias: nuevas }).eq('restaurante_id', rest.id)
    await mutateConfig()
  }
  
  // validarPlatoDia, guardar y desactivar viven en components/menu-admin/PlatoDelDiaForm.

  // validarPlatoGanador, guardar y desactivar viven en components/menu-admin/PlatoGanadorForm.

  // detectarConflictoPromo, validarPromo y los guardados de promo viven en
  // components/menu-admin/PromoForm (con promos/excludeId/todosPlatos como
  // parámetros explícitos). limpiarPromosVacias sigue siendo SOLO de los
  // handlers de borrado de esta página — nunca de un guardado ni de un efecto.
  async function togglePromo(id: string) {
    const promo = promos.find(p => p.id === id)
    if (!promo) return

    const newActivo = !promo.activo
    await mutatePromos(
      (current: any) => current?.map((p: any) =>
        p.id === id ? { ...p, activo: newActivo } : p
      ),
      { revalidate: false }
    )

    const supabase = createClient()
    const { error } = await supabase.from('promos').update({ activo: newActivo }).eq('id', id)

    if (error) {
      console.error('Error toggling promo:', error)
      await invalidateAll('promos')
      return
    }

    await invalidateAll('promos')
  }
  async function eliminarPromo(id: string) {
    const supabase = createClient()
    await supabase.from('promo_platos').delete().eq('promo_id', id)
    await supabase.from('promos').delete().eq('id', id)
    await invalidateAll('promos')
  }

  // Auto-borra promos que quedaron SIN platos (junction vacío) tras una cascada de
  // borrado de plato/variante/categoría. Imperativo: se llama desde los handlers de
  // borrado, NUNCA desde un efecto global (eso dispararía durante la ventana de junction
  // vacío transitorio de actualizarPromo y borraría una promo en edición).
  async function limpiarPromosVacias(): Promise<string[]> {
    if (!rest?.id) return []
    const supabase = createClient()
    // Recuento: cada promo con sus filas de junction (length 0 = vacía).
    const { data, error } = await supabase
      .from('promos')
      .select('id, nombre, promo_platos(id)')
      .eq('restaurante_id', rest.id)
    if (error || !data) return []
    const vacias = (data as any[]).filter(p => (p.promo_platos?.length ?? 0) === 0)
    if (vacias.length === 0) return []
    // Borrar cada promo vacía reusando la lógica de eliminarPromo (junction → promo),
    // SIN invalidar por promo; un solo refetch al final.
    for (const p of vacias) {
      await supabase.from('promo_platos').delete().eq('promo_id', p.id)
      await supabase.from('promos').delete().eq('id', p.id)
    }
    // La invalidación de 'promos' la hace limpiarVinculosVacios (siempre, aunque no se
    // borre nada, para refrescar promos que solo perdieron un plato). Aquí solo devolvemos
    // los nombres borrados; el aviso lo compone el orquestador.
    return vacias.map(p => p.nombre || 'Sin nombre')
  }

  // Auto-borra combos que quedaron rotos (junction < 2 platos, el mínimo de validarCombo)
  // tras una cascada de borrado de plato/variante/categoría. Un combo de 1 plato está por
  // debajo del mínimo y no se puede re-guardar sin re-agregar un plato. Imperativo: se llama
  // desde los handlers de borrado, NUNCA desde un efecto global (eso dispararía durante la
  // ventana de junction vacío transitorio de actualizarCombo y borraría un combo en edición).
  async function limpiarCombosVacios(): Promise<string[]> {
    if (!rest?.id) return []
    const supabase = createClient()
    // Recuento: cada combo con sus filas de junction (length < 2 = roto).
    const { data, error } = await supabase
      .from('combos')
      .select('id, nombre, combo_platos(id)')
      .eq('restaurante_id', rest.id)
    if (error || !data) return []
    const rotos = (data as any[]).filter(c => (c.combo_platos?.length ?? 0) < 2)
    if (rotos.length === 0) return []
    // Borrar cada combo roto reusando la lógica de eliminarCombo (junction → combo),
    // SIN invalidar por combo; un solo refetch al final.
    for (const c of rotos) {
      await supabase.from('combo_platos').delete().eq('combo_id', c.id)
      await supabase.from('combos').delete().eq('id', c.id)
    }
    // La invalidación de 'combos' la hace limpiarVinculosVacios (siempre, aunque no se
    // borre nada, para refrescar combos que solo perdieron un plato). Aquí solo devolvemos
    // los nombres borrados; el aviso lo compone el orquestador.
    return rotos.map(c => c.nombre || 'Sin nombre')
  }

  // Orquestador: corre ambas limpiezas tras una cascada y compone UN solo aviso.
  // Promos quedan VACÍAS (cero platos); combos quedan INCOMPLETOS (< 2 platos) — wording
  // distinto por tipo. Un único mostrarAviso evita que un aviso pise al otro (timer de 3.5s).
  async function limpiarVinculosVacios() {
    // Ambas limpiezas tocan tablas/keys disjuntas → corren en paralelo.
    const [promos, combos] = await Promise.all([limpiarPromosVacias(), limpiarCombosVacios()])
    // SIEMPRE invalidar combos + promos (aunque no se borrara nada): un plato/variante/
    // categoría borrado en cascada quita filas de combo_platos/promo_platos de vínculos que
    // SOBREVIVEN (combo con ≥2, promo con ≥1). Sin esto, la vista mantiene el junction viejo
    // y el plato borrado aparece como placeholder 'Plato' hasta una revalidación por foco.
    await Promise.all([invalidateAll('combos'), invalidateAll('promos')])
    const partes: string[] = []
    if (promos.length === 1) partes.push(`la promo "${promos[0]}" quedó sin platos`)
    else if (promos.length > 1) partes.push(`${promos.length} promos quedaron sin platos (${promos.map(n => `"${n}"`).join(', ')})`)
    if (combos.length === 1) partes.push(`el combo "${combos[0]}" quedó incompleto`)
    else if (combos.length > 1) partes.push(`${combos.length} combos quedaron incompletos (${combos.map(n => `"${n}"`).join(', ')})`)
    if (partes.length === 0) return
    const total = promos.length + combos.length
    const cuerpo = partes.join(' y ')
    const verbo = total === 1 ? 'se eliminó' : 'se eliminaron'
    mostrarAviso(`${cuerpo.charAt(0).toUpperCase()}${cuerpo.slice(1)}, así que ${verbo}.`)
  }

  // MAX_DESC / MAX_PRECIO se importan de components/menu-admin/PlatoForm (Fase 3).
  // recortarImagen vive en lib/imagen; la UI de recorte en components/ui/CropModal.

  // Guard de cupo de fotos (STRATEGIC.2). Bloquea una foto NUEVA sin elegibilidad;
  // REEMPLAZAR una existente no cambia el conteo y sigue permitido en nunca-pago
  // (el upload es upsert al mismo path). fue_pago en gratis: bloqueado siempre,
  // incluso el reemplazo. Devuelve true si hay que cortar el pipeline.
  function fotoBloqueada(platoId: string): boolean {
    const tieneFoto = (catsAndPlatos?.platos ?? []).some((p: any) => p.id === platoId && p.foto_url != null)
    if (puedeSubirFoto || (tieneFoto && !fuePago)) return false
    mostrarAviso(fuePago
      ? 'Tus fotos están ocultas en el plan gratis. Vuelve a Básico para mostrarlas.'
      : `Alcanzaste las ${LIMITE_FOTOS_GRATIS} fotos del plan gratis. Actualiza a Básico para fotos ilimitadas.`)
    return true
  }

  // Cuerpo VIVO de seleccionarFoto: lee el guard de cupo del último render. Baja a
  // PlatoEditPanel (React.memo) vía el delegado estable `seleccionarFoto` del bloque
  // liveHandlers (BL.13) — la identidad no cambia cuando cambian catsAndPlatos/cupo.
  function seleccionarFotoLive(platoId: string, categoriaId: string, file: File) {
    if (fotoBloqueada(platoId)) return
    if (file.size > 10 * 1024 * 1024) {
      alert('La imagen es muy grande. Máximo 10MB.')
      return
    }
    const url = URL.createObjectURL(file)
    setCropModal({ imagen: url, platoId, categoriaId })
  }

  // Mitad de SUBIDA del pipeline de foto: el blob ya viene recortado por
  // CropModal (Listo → onConfirm). Storage path + update + mutate son de /menu.
  async function confirmarRecorte(blob: Blob) {
    if (!cropModal || !rest?.id) return
    // Re-chequeo del guard al confirmar: el conteo pudo cambiar entre seleccionar
    // y recortar (p.ej. otra foto subida mientras el CropModal estaba abierto).
    if (fotoBloqueada(cropModal.platoId)) {
      setCropModal(null)
      return
    }
    setSubiendoFoto(true)
    setCropModal(null)

    const supabase = createClient()
    const path = `${rest.id}/platos/${cropModal.platoId}.jpg`

    const { error: uploadError } = await supabase.storage
      .from('imagenes')
      .upload(path, blob, { upsert: true, contentType: 'image/jpeg' })

    if (uploadError) {
      setSubiendoFoto(false)
      alert('Error al subir la imagen')
      return
    }

    const { data: urlData } = supabase.storage.from('imagenes').getPublicUrl(path)
    const foto_url = urlData.publicUrl + '?t=' + Date.now()

    await supabase.from('platos').update({ foto_url }).eq('id', cropModal.platoId)

    await mutateCategoriasYPlatos()
    setSubiendoFoto(false)
  }

  // ── Derived data (replaces removed read-effect) ──
  const categorias = useMemo<Categoria[]>(() => {
    if (!catsAndPlatos) return []
    return catsAndPlatos.categorias.map((cat: any) => ({
      id: cat.id,
      nombre: cat.nombre,
      orden: cat.orden,
      hora_inicio: cat.hora_inicio || null,
      hora_fin: cat.hora_fin || null,
      platos: catsAndPlatos.platos
        .filter((p: any) => p.categoria_id === cat.id)
        .map((p: any) => ({
          id: p.id,
          nombre: p.nombre,
          precio: p.precio,
          descripcion: p.descripcion || '',
          disponible: p.disponible,
          foto_url: p.foto_url,
          variantes: p.variantes || [],
        })),
    }))
  }, [catsAndPlatos])

  const combos = useMemo<any[]>(() => {
    if (!combosSwr || !catsAndPlatos) return []
    return combosSwr.map((c: any) => ({
      id: c.id,
      nombre: c.nombre,
      descripcion: c.descripcion || '',
      precio: c.precio,
      precioIndividual: c.precio_individual,
      activo: c.activo,
      platosIds: c.combo_platos?.map((cp: any) => cp.plato_id) || [],
      platos: c.combo_platos?.map((cp: any) => {
        const plato = catsAndPlatos.platos.find((p: any) => p.id === cp.plato_id)
        const nombre = plato?.nombre || 'Plato'
        if (cp.variante_id && plato?.variantes?.length) {
          const v = plato.variantes.find((x: any) => x.id === cp.variante_id)
          if (v) return `${nombre} (${v.nombre})`
        }
        return nombre
      }) || [],
      combo_platos: c.combo_platos || [],
      dias: c.dias || [],
      horario_inicio: c.horario_inicio || null,
      horario_fin: c.horario_fin || null,
    }))
  }, [combosSwr, catsAndPlatos])

  const promos = useMemo<any[]>(() => {
    if (!promosSwr || !catsAndPlatos) return []
    return promosSwr.map((p: any) => ({
      id: p.id,
      nombre: p.nombre,
      descripcion: p.descripcion || '',
      tipo: p.tipo,
      valor: p.valor?.toString() || '',
      dias: p.dias || [],
      activo: p.activo,
      platos: p.promo_platos?.map((pp: any) => {
        const plato = catsAndPlatos.platos.find((pl: any) => pl.id === pp.plato_id)
        const nombre = plato?.nombre || 'Plato'
        if (pp.variante_id && plato?.variantes?.length) {
          const v = plato.variantes.find((x: any) => x.id === pp.variante_id)
          if (v) return `${nombre} (${v.nombre})`
        }
        return nombre
      }) || [],
      platosIds: p.promo_platos?.map((pp: any) => pp.plato_id) || [],
      // raw lock carry for edit-pop rehydration (mirror ComboAdmin.combo_platos)
      promoPlatos: p.promo_platos?.map((pp: any) => ({
        plato_id: pp.plato_id,
        variante_id: pp.variante_id ?? null,
      })) || [],
    }))
  }, [promosSwr, catsAndPlatos])

  // ── Lookups derivados (BL.12) ──
  // horariosPorPlato evita la búsqueda lineal de getHorarioPlato; lo vuelve O(1).
  // todosPlatos centraliza el flatMap repetido en formularios de combo/promo/plato-día/ganador.
  const horariosPorPlato = useMemo(() => {
    const map = new Map<string, { hora_inicio: string; hora_fin: string }>()
    for (const cat of categorias) {
      if (cat.hora_inicio && cat.hora_fin) {
        for (const p of cat.platos) {
          map.set(p.id, { hora_inicio: cat.hora_inicio, hora_fin: cat.hora_fin })
        }
      }
    }
    return map
  }, [categorias])

  const todosPlatos = useMemo(() => categorias.flatMap(c => c.platos), [categorias])

  // getHorarioPlato vive ahora como helper local de cada form admin (todos
  // reciben horariosPorPlato); en la página solo queda el Map.

  const platoDiaOptions = useMemo(() => {
    return todosPlatos.map(p => {
      const h = horariosPorPlato.get(p.id) ?? null
      const precioStr = `$${formatoPrecio(p.precio)}`
      const scheduleStr = h ? ` (${h.hora_inicio}–${h.hora_fin})` : ''
      return {
        value: p.id,
        label: (
          <span>
            {p.nombre} <span style={{ color: 'var(--text-tertiary)' }}>— {precioStr}{h && <> (<Icono icono={Clock} size={11} style={{ verticalAlign: '-1px' }} /> {h.hora_inicio}–{h.hora_fin})</>}</span>
          </span>
        ),
        searchText: `${p.nombre} ${precioStr}${scheduleStr}`.toLowerCase(),
      }
    })
  }, [todosPlatos, horariosPorPlato])

  const platoGanadorOptions = useMemo(() => {
    return todosPlatos.map(p => ({
      value: p.id,
      label: <span>{p.nombre} <span style={{ color: 'var(--text-tertiary)' }}>— ${formatoPrecio(p.precio)}</span></span>,
      searchText: `${p.nombre} ${p.precio}`.toLowerCase(),
    }))
  }, [todosPlatos])

  useEffect(() => {
    if (configSwr?.sorprendeme_categorias) {
      setSorprendemeCatsMenu(configSwr.sorprendeme_categorias)
    }
  }, [configSwr])

  // Proteger ruta
  useEffect(() => {
    if (!cargandoAuth && !usuario) {
      router.push('/login')
    }
  }, [cargandoAuth, usuario, router])
  // validarCombo, precioIndividual y los guardados de combo viven en
  // components/menu-admin/ComboForm.
  async function toggleCombo(id: string) {
    const combo = combos.find(c => c.id === id)
    if (!combo) return

    const newActivo = !combo.activo
    await mutateCombos(
      (current: any) => current?.map((c: any) =>
        c.id === id ? { ...c, activo: newActivo } : c
      ),
      { revalidate: false }
    )

    const supabase = createClient()
    const { error } = await supabase.from('combos').update({ activo: newActivo }).eq('id', id)

    if (error) {
      console.error('Error toggling combo:', error)
      await invalidateAll('combos')
      return
    }

    await invalidateAll('combos')
  }
  async function eliminarCombo(id: string) {
    const supabase = createClient()
    await supabase.from('combo_platos').delete().eq('combo_id', id)
    await supabase.from('combos').delete().eq('id', id)
    await invalidateAll('combos')
  }

  // ── Categorías ──
  // validarCategoria y el form de crear viven en components/menu-admin/CategoriaForm
  // (el validador se importa de allí para el form inline de renombrar).
  async function eliminarCategoria(id: string) {
    const supabase = createClient()
    const cat = categorias.find(c => c.id === id)
    const platosIds = cat ? cat.platos.map(p => p.id) : []
    const eraGanador = platoGanadorActivo && platosIds.includes(platoGanadorSwr?.plato_id)
    const eraDia = platoDiaActivo && platosIds.includes(platoDiaSwr?.plato_id)
    // plato_ganador.plato_id es NO ACTION (no cascada): si alguno de los platos de la
    // categoría es el ganador actual, hay que borrar su fila ANTES, o el DELETE de platos
    // fallaría por violación de FK. combo_platos / promo_platos / plato_del_dia SÍ son CASCADE.
    if (eraGanador) await supabase.from('plato_ganador').delete().eq('plato_id', platoGanadorSwr.plato_id)
    const { error } = await supabase.from('platos').delete().eq('categoria_id', id)
    if (error) {
      alert('No se pudo eliminar la categoría. Intentá de nuevo.')
      return
    }
    // Refrescar estado local de los destacados si la categoría borrada los ocupaba.
    if (eraGanador) {
      await invalidateAll('plato-ganador')
    }
    if (eraDia) {
      await invalidateAll('plato-del-dia')
    }
    await supabase.from('categorias').delete().eq('id', id)
    await mutateCategoriasYPlatos()
    // El borrado en cascada de los platos pudo dejar promos sin platos o combos incompletos.
    await limpiarVinculosVacios()
    setMenuCategoria(null)
  }
  // renombrarCategoria vive en el CategoriaRenameForm de CategoriaSection.
  // Apertura del modal de confirmación de borrado de categoría: los conteos se
  // computan acá (sobre `categorias` SIN filtrar — el borrado afecta todos los
  // platos, no solo los visibles bajo una búsqueda activa) y el modal queda en
  // la página; CategoriaSection solo dispara onRequestDeleteCategoria(catId).
  function requestDeleteCategoria(catId: string) {
    const cat = categorias.find(c => c.id === catId)
    if (!cat) return
    const categoryPlatoIds = cat.platos.map(p => p.id)
    const combosCount = combos.filter(c => c.platosIds.some((id: string) => categoryPlatoIds.includes(id))).length
    const promosCount = promos.filter(p => p.activo && p.platosIds.some((id: string) => categoryPlatoIds.includes(id))).length
    const esDiaActual = platoDiaActivo && categoryPlatoIds.includes(platoDiaSwr?.plato_id)
    const esGanadorActual = platoGanadorActivo && categoryPlatoIds.includes(platoGanadorSwr?.plato_id)
    setMenuCategoria(null)
    setCategoriaDeleteWarning({
      categoriaId: catId,
      nombre: cat.nombre,
      platosCount: cat.platos.length,
      combosCount, promosCount, esDiaActual, esGanadorActual,
      onConfirm: () => eliminarCategoria(catId),
    })
  }
  async function moverCategoria(id: string, direccion: 'arriba' | 'abajo') {
    if (!catsAndPlatos) return
    const nuevas = moverEnLista(catsAndPlatos.categorias, id, direccion)
    if (nuevas) await guardarOrden('categorias', catsAndPlatos.categorias, nuevas, { ...catsAndPlatos, categorias: nuevas })
  }
  // Pinta el orden nuevo al instante y guarda solo lo que cambió de número. Los
  // toques seguidos se guardan EN FILA (en paralelo escribirían las mismas filas y
  // podrían llegar cruzados); al terminar el último se relee la base.
  async function guardarOrden(
    tabla: 'categorias' | 'platos',
    antes: { id: string; orden: number }[],
    despues: { id: string; orden: number }[],
    datos: NonNullable<typeof catsAndPlatos>,
  ) {
    const m = movimientos.current
    if (m.pendientes++ === 0) {
      m.original = catsAndPlatos
      m.fallo = false
    }
    void mutateCategoriasYPlatos(datos, { revalidate: false })
    const previo = new Map(antes.map(x => [x.id, x.orden]))
    m.cola = m.cola.then(async () => {
      if (m.fallo) return // lo que sigue partía de un orden que no se guardó
      const supabase = createClient()
      const resultados = await Promise.all(
        despues.filter(x => previo.get(x.id) !== x.orden)
          .map(x => supabase.from(tabla).update({ orden: x.orden }).eq('id', x.id))
      )
      const error = resultados.find(r => r.error)?.error
      if (!error) return
      m.fallo = true
      console.error(`Error al reordenar ${tabla}:`, error)
    }).catch(() => { m.fallo = true })
    await m.cola
    if (--m.pendientes > 0) return
    if (!m.fallo) {
      await mutateCategoriasYPlatos()
      return
    }
    // Volver a lo de antes ya: sin red la relectura también falla, y quedaría
    // pintado un orden que los clientes no ven. Con red, la relectura corrige.
    void mutateCategoriasYPlatos(m.original, { revalidate: true })
    alert('No pudimos guardar el orden. Revisa tu conexión e intenta de nuevo.')
  }

  // ── Platos ──
  // validarPlato y el form de crear viven en components/menu-admin/PlatoForm
  // (el validador se importa de allí para el panel de edición).
  async function toggleDisponible(categoriaId: string, platoId: string) {
    const cat = categorias.find(c => c.id === categoriaId)
    const plato = cat?.platos.find(p => p.id === platoId)
    if (!plato) return

    const newDisponible = !plato.disponible

    await mutateCategoriasYPlatos(
      (current: any) => current ? {
        ...current,
        platos: current.platos.map((p: any) =>
          p.id === platoId ? { ...p, disponible: newDisponible } : p
        ),
      } : current,
      { revalidate: false }
    )

    const supabase = createClient()
    const { error } = await supabase.from('platos').update({ disponible: newDisponible }).eq('id', platoId)

    if (error) {
      console.error('Error toggling plato disponible:', error)
      await mutateCategoriasYPlatos()
      return
    }

    await mutateCategoriasYPlatos()
  }
  async function eliminarPlato(categoriaId: string, platoId: string) {
    const supabase = createClient()
    const eraGanador = platoGanadorActivo && platoGanadorSwr?.plato_id === platoId
    const eraDia = platoDiaActivo && platoDiaSwr?.plato_id === platoId
    // plato_ganador.plato_id es NO ACTION (no cascada): si el plato es el ganador actual,
    // hay que borrar su fila ANTES del DELETE de platos o fallaría por violación de FK.
    // Gateado en eraGanador (evita un round-trip cuando no es el ganador).
    // combo_platos / promo_platos / plato_del_dia SÍ son CASCADE → se limpian solos.
    if (eraGanador) await supabase.from('plato_ganador').delete().eq('plato_id', platoId)
    const { error } = await supabase.from('platos').delete().eq('id', platoId)
    if (error) {
      alert('No se pudo eliminar el plato. Intentá de nuevo.')
      return
    }
    // Refrescar estado local de los destacados si el plato borrado los ocupaba.
    if (eraGanador) {
      await invalidateAll('plato-ganador')
    }
    if (eraDia) {
      await invalidateAll('plato-del-dia')
    }
    await mutateCategoriasYPlatos()
    // El borrado en cascada de promo_platos/combo_platos pudo dejar promos sin platos o combos incompletos.
    await limpiarVinculosVacios()
    if (platoExpandido === platoId) {
      setPlatoExpandido(null)
    }
  }
  // Apertura del modal de confirmación de borrado de PLATO: conteos EN MEMORIA
  // (sin queries) — combos/promos por platosIds, día/ganador por el registro
  // SWR guardado; promos: solo ACTIVAS. PlatoCard solo dispara
  // onRequestDeletePlato(categoriaId, platoId).
  function requestDeletePlato(categoriaId: string, platoId: string) {
    const plato = categorias.find(c => c.id === categoriaId)?.platos.find(p => p.id === platoId)
    if (!plato) return
    const combosCount = combos.filter(c => c.platosIds.includes(platoId)).length
    const promosCount = promos.filter(p => p.activo && p.platosIds.includes(platoId)).length
    const esDiaActual = platoDiaActivo && platoDiaSwr?.plato_id === platoId
    const esGanadorActual = platoGanadorActivo && platoGanadorSwr?.plato_id === platoId
    setPlatoDeleteWarning({
      categoriaId,
      platoId,
      nombre: plato.nombre,
      combosCount,
      promosCount,
      esDiaActual,
      esGanadorActual,
      onConfirm: () => eliminarPlato(categoriaId, platoId),
    })
  }
  // El guardado de edición (diff de variantes, cascadeWarning, doSave) vive en
  // components/menu-admin/PlatoEditPanel. La limpieza post-cascada sigue siendo
  // de la página y baja como callback estable:
  const limpiarTrasCascada = useCallback(async () => {
    await limpiarVinculosVacios()
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [rest?.id])
  async function moverPlato(categoriaId: string, platoId: string, direccion: 'arriba' | 'abajo') {
    if (!catsAndPlatos) return
    const deLaCategoria = catsAndPlatos.platos.filter(p => p.categoria_id === categoriaId)
    const nuevos = moverEnLista(deLaCategoria, platoId, direccion)
    if (!nuevos) return
    const otros = catsAndPlatos.platos.filter(p => p.categoria_id !== categoriaId)
    await guardarOrden('platos', deLaCategoria, nuevos, { ...catsAndPlatos, platos: [...otros, ...nuevos] })
  }

  // Filtrar
  const categoriasFiltradas = busqueda.trim()
    ? categorias.map(cat => ({
        ...cat,
        platos: cat.platos.filter(p =>
          p.nombre.toLowerCase().includes(busqueda.toLowerCase()) ||
          p.descripcion?.toLowerCase().includes(busqueda.toLowerCase())
        ),
      })).filter(cat => cat.platos.length > 0)
    : categorias
  const totalResultados = categoriasFiltradas.reduce((sum, cat) => sum + cat.platos.length, 0)
  // errorRestaurante: sin rest.id las otras lecturas ni arrancan (CIERRE 6b).
  if (!cargandoAuth && usuario && (errorRestaurante || fallaCyp || fallaConfig)) {
    return (
      <ErrorCarga
        titulo="No pudimos cargar tu menú"
        detalle="Revisa tu conexión e intenta de nuevo."
        onReintentar={() => Promise.all([errorRestaurante && mutateRestaurante(), fallaCyp && mutateCategoriasYPlatos(), fallaConfig && mutateConfig()])}
      />
    )
  }

  if (cargandoAuth || cargandoMenu) {
    return (
      <div style={{ minHeight: '100vh', display: 'flex', alignItems: 'center', justifyContent: 'center', background: 'var(--bg-primary)' }}>
        <div style={{ textAlign: 'center' }}>
          <div style={{ fontSize: '24px', fontWeight: 500, fontFamily: 'var(--font-display)' }}>Menu<span style={{ color: 'var(--color-accent)' }}>App</span></div>
          <div style={{ fontSize: '13px', color: 'var(--text-secondary)', marginTop: '8px' }}>Cargando menú...</div>
        </div>
      </div>
    )
  }

  if (!usuario) return null

  const avisoVinculos = vinculosSinRevisar && (
    <div style={{ fontSize: '13px', color: 'var(--color-warning)', marginBottom: '10px' }}>
      No pudimos revisar si está en algún combo o promoción. Si lo está, también puede cambiar o eliminarse.
    </div>
  )
  return (
    <div style={{ background: 'var(--bg-primary)', minHeight: '100vh' }}>
      <div style={{ maxWidth: '500px', minWidth: '320px', margin: '0 auto', paddingBottom: '80px' }}>

        {/* Header */}
        <div style={{ padding: '16px 20px 0', display: 'flex', justifyContent: 'space-between', alignItems: 'center' }}>
          <div style={{ fontSize: '18px', fontWeight: 500 }}>Mi menú</div>
          {rest?.slug && (
            <Boton tamano="sm" onClick={() => window.open('/' + rest.slug, '_blank', 'noopener')}>
              Ver mi menú
              <Icono icono={ExternalLink} size={16} />
            </Boton>
          )}
        </div>

        {/* Tabs — icono 18px por tab (hereda el color activo/inactivo vía
            currentColor). La fuente vive en .tab-menu-admin (13px, 12px en
            angosto — ver globals.css); overflow-x queda como red de seguridad. */}
        <div style={{ padding: '12px 20px 0', display: 'flex', overflowX: 'auto', WebkitOverflowScrolling: 'touch' }}>
          {([
            { id: 'platos', label: 'Platos', icono: Utensils },
            { id: 'combos', label: 'Combos / Promos', icono: Tag },
            { id: 'sorprendeme', label: 'Sorpréndeme', icono: Sparkles },
          ] as const).map((tab) => (
            <div key={tab.id} onClick={() => setTabActiva(tab.id)}
              className="tab-menu-admin"
              style={{
                flex: 1, padding: '10px', cursor: 'pointer',
                display: 'flex', alignItems: 'center', justifyContent: 'center', gap: '6px',
                fontWeight: tabActiva === tab.id ? 500 : 400,
                color: tabActiva === tab.id ? 'var(--color-accent)' : 'var(--text-tertiary)',
                borderBottom: `2px solid ${tabActiva === tab.id ? 'var(--color-accent)' : 'var(--border-light)'}`,
                whiteSpace: 'nowrap', minWidth: 'fit-content',
              }}>
              <Icono icono={tab.icono} size={18} />
              {tab.label}
            </div>
          ))}
        </div>

        {tabActiva === 'platos' && (
          <>
            <AvisoMenuGratis restaurante={rest} donde="menu"
              envolver={aviso => <div style={{ padding: '12px 20px 0' }}>{aviso}</div>} />
            {/* Buscador */}
            <div style={{ padding: '12px 20px' }}>
              <input className="input" placeholder="Buscar plato..." value={busqueda} onChange={(e) => setBusqueda(e.target.value)} />
              {busqueda.trim() && (
                <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', marginTop: '8px' }}>
                  <span style={{ fontSize: '12px', color: 'var(--text-secondary)' }}>{totalResultados} resultado{totalResultados !== 1 ? 's' : ''} para &quot;{busqueda}&quot;</span>
                  <Boton variante="terciario" tamano="sm" onClick={() => setBusqueda('')} style={{ padding: '0 8px' }}>Limpiar</Boton>
                </div>
              )}
            </div>

            {/* Botón agregar categoría */}
            <div style={{ padding: '0 20px 12px' }}>
              <Boton tamano="sm" onClick={() => {
                setAvisoLimite(enLimiteCategorias ? 'categorias' : null)
                if (!enLimiteCategorias) setMostrarFormCategoria(true)
              }}>
                + Categoría
              </Boton>
              {enLimiteCategorias && avisoLimite === 'categorias' && (
                <div style={{ marginTop: '10px' }}><AvisoLimite que="categorias" onCerrar={cerrarAvisoLimite} /></div>
              )}
            </div>

            {/* Form nueva categoría */}
            {mostrarFormCategoria && (
              <CategoriaForm
                restId={rest?.id}
                ordenSiguiente={siguienteOrden(categorias)}
                enLimite={enLimiteCategorias}
                mutateCategoriasYPlatos={mutateCategoriasYPlatos}
                onClose={cerrarFormCategoria}
              />
            )}

            {/* Sin resultados */}
            {busqueda.trim() && totalResultados === 0 && (
              <div style={{ padding: '40px 20px', textAlign: 'center' }}>
                <div style={{ marginBottom: '8px', color: 'var(--text-tertiary)' }}><Icono icono={Search} size={32} /></div>
                <div style={{ fontSize: '14px', fontWeight: 500, marginBottom: '4px' }}>No se encontraron platos</div>
                <div style={{ fontSize: '13px', color: 'var(--text-secondary)' }}>Intenta con otro nombre</div>
              </div>
            )}

            {/* Categorías — secciones memoizadas (BL.13): un render de página
                salta secciones y filas intactas; ver contrato en CategoriaSection. */}
            {categoriasFiltradas.map((cat, catIdx) => (
              <CategoriaSection
                key={cat.id}
                cat={cat}
                catIdx={catIdx}
                totalCategorias={categorias.length}
                buscando={!!busqueda.trim()}
                renombrando={editandoCategoria === cat.id}
                menuAbierto={menuCategoria === cat.id}
                formPlatoAbierto={mostrarFormPlato === cat.id}
                ordenSiguientePlato={siguienteOrden((catsAndPlatos?.platos ?? []).filter(p => p.categoria_id === cat.id))}
                enLimitePlatos={enLimitePlatos}
                avisoLimitePlatos={enLimitePlatos && avisoLimite === cat.id}
                onCerrarAvisoLimite={cerrarAvisoLimite}
                idsVisibles={idsVisibles}
                platoExpandido={platoExpandido}
                restId={rest?.id}
                combos={combos}
                promos={promos}
                diaVarianteId={platoDiaActivo ? platoDiaSwr?.variante_id ?? null : null}
                ganadorVarianteId={platoGanadorActivo ? platoGanadorSwr?.variante_id ?? null : null}
                esBasico={esBasico}
                fuePago={fuePago}
                fotosUsadas={fotosUsadas}
                puedeSubirFoto={puedeSubirFoto}
                subiendoFoto={subiendoFoto}
                mutateCategoriasYPlatos={mutateCategoriasYPlatos}
                onMoverCategoria={onMoverCategoria}
                onToggleMenuCategoria={onToggleMenuCategoria}
                onCerrarMenuCategoria={onCerrarMenuCategoria}
                onAbrirRename={onAbrirRename}
                onCerrarRename={onCerrarRename}
                onAbrirHorario={onAbrirHorario}
                onRequestDeleteCategoria={onRequestDeleteCategoria}
                onToggleFormPlato={onToggleFormPlato}
                onCerrarFormPlato={cerrarFormPlato}
                onToggleExpand={onToggleExpand}
                onMoverPlato={onMoverPlato}
                onToggleDisponible={onToggleDisponible}
                onRequestDeletePlato={onRequestDeletePlato}
                onSelectFoto={seleccionarFoto}
                onCascadeCleanup={limpiarTrasCascada}
                onCerrarEditPlato={cerrarEditPlato}
              />
            ))}
          </>
        )}

        {tabActiva === 'combos' && (
          <>
            {!esPro ? (
              <div style={{ padding: '40px 20px', textAlign: 'center' }}>
                <div style={{ marginBottom: '12px', color: 'var(--text-tertiary)' }}><Icono icono={Lock} size={40} /></div>
                <div style={{ fontSize: '16px', fontWeight: 500, marginBottom: '6px' }}>Combos, Promos, Plato del día y Plato ganador</div>
                <div style={{ fontSize: '13px', color: 'var(--text-secondary)', marginBottom: '20px', lineHeight: 1.6 }}>
                  Crea paquetes con descuento, promociones por día y destaca tu plato estrella. Disponible en el Plan Pro.
                </div>
                <Boton onClick={() => router.push('/suscripcion')}>
                  Ver Plan Pro — ${formatoPrecio(PLANES.pro.precioMensual)}/mes
                </Boton>
              </div>
            ) : (
            <>
            {/* Sub-tabs — Boton (variante por seleccion). Con icono 16px los
                cuatro pills no caben en 360px: tira horizontal con scroll
                (scrollbar oculta via .scroll-oculto); el pill activo se centra
                al seleccionar. flexShrink 0: un pill nunca se comprime. */}
            <div className="scroll-oculto" style={{ padding: '12px 20px 0', display: 'flex', gap: '6px' }}>
              {([
                { id: 'combos', label: 'Combos', icono: Tag },
                { id: 'promos', label: 'Promos', icono: BadgePercent },
                { id: 'plato-dia', label: 'Plato del día', icono: ConciergeBell },
                { id: 'plato-ganador', label: 'Ganador', icono: Trophy },
              ] as const).map((sub) => (
                <Boton key={sub.id}
                  variante={subTab === sub.id ? 'primario' : 'secundario'}
                  tamano="sm"
                  onClick={(e) => {
                    setSubTab(sub.id)
                    e.currentTarget.scrollIntoView({ behavior: 'smooth', block: 'nearest', inline: 'center' })
                  }}
                  style={{ padding: '0 12px', flexShrink: 0 }}>
                  <Icono icono={sub.icono} size={16} />
                  {sub.label}
                </Boton>
              ))}
            </div>

            {/* === COMBOS === */}
            {subTab === 'combos' && (
              <div style={{ padding: '14px 20px' }}>
                {fallaCombos && !mostrarFormCombo ? (
                  <ErrorCarga
                    forma="bloque"
                    titulo="No pudimos cargar tus combos"
                    detalle="Siguen guardados. Revisa tu conexión e intenta de nuevo."
                    onReintentar={() => mutateCombos()}
                  />
                ) : combosSwr !== undefined && combos.length === 0 && !mostrarFormCombo ? (
                  <div style={{ textAlign: 'center', padding: '30px 0' }}>
                    <div style={{ marginBottom: '8px', color: 'var(--text-tertiary)' }}><Icono icono={PackageOpen} size={40} /></div>
                    <div style={{ fontSize: '14px', fontWeight: 500, marginBottom: '4px' }}>Sin combos</div>
                    <div style={{ fontSize: '13px', color: 'var(--text-secondary)', marginBottom: '16px' }}>Crea paquetes de platos con descuento</div>
                    <Boton tamano="sm" onClick={() => { setEditandoComboId(null); setMostrarFormCombo(true) }}>+ Crear combo</Boton>
                  </div>
                ) : (
                  <>
                    {!mostrarFormCombo && (
                      <Boton tamano="sm" onClick={() => { setEditandoComboId(null); setMostrarFormCombo(true) }} style={{ marginBottom: '14px' }}>+ Crear combo</Boton>
                    )}
                  </>
                )}

                {mostrarFormCombo && (
                  <ComboForm
                    key={editandoComboId ?? 'new'}
                    restId={rest?.id}
                    todosPlatos={todosPlatos}
                    horariosPorPlato={horariosPorPlato}
                    comboInicial={editandoComboId ? combos.find(c => c.id === editandoComboId) ?? null : null}
                    onClose={cerrarFormCombo}
                  />
                )}

                {combos.map((combo) => (
                  <div key={combo.id} className="card" style={{ padding: '14px', marginBottom: '8px' }}>
                    {/* Guardas de compresion: el cluster de acciones nunca se encoge;
                        el nombre (texto del usuario) trunca con ellipsis. */}
                    <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'start', gap: '8px' }}>
                      <div style={{ minWidth: 0 }}>
                        <div style={{ fontSize: '14px', fontWeight: 500, overflow: 'hidden', textOverflow: 'ellipsis', whiteSpace: 'nowrap' }}>{combo.nombre}</div>
                        <div style={{ fontSize: '11px', color: 'var(--text-secondary)', marginTop: '2px' }}>{combo.platos.join(' + ')}</div>
                        <div style={{ display: 'flex', alignItems: 'center', gap: '8px', marginTop: '6px' }}>
                          <span style={{ fontSize: '14px', fontWeight: 500 }}>${formatoPrecio(combo.precio)}</span>
                          <span style={{ fontSize: '11px', color: 'var(--text-tertiary)', textDecoration: 'line-through' }}>${formatoPrecio(combo.precioIndividual)}</span>
                          <span className="badge badge-success">Ahorras ${formatoPrecio(combo.precioIndividual - combo.precio)}</span>
                        </div>
                        {((combo.dias && combo.dias.length > 0) || (combo.horario_inicio && combo.horario_fin)) && (
                          <div style={{ fontSize: '11px', color: 'var(--text-tertiary)', marginTop: '4px' }}>
                            {combo.dias && combo.dias.length > 0 && (
                              <span>{formatDias(combo.dias, 'short')}</span>
                            )}
                            {combo.dias && combo.dias.length > 0 && combo.horario_inicio && combo.horario_fin && ' · '}
                            {combo.horario_inicio && combo.horario_fin && (
                              <span>{formato12h(combo.horario_inicio)}–{formato12h(combo.horario_fin)}</span>
                            )}
                          </div>
                        )}
                      </div>
                      <div style={{ display: 'flex', alignItems: 'center', gap: '8px', flexShrink: 0 }}>
                        <div onClick={() => toggleCombo(combo.id)} style={{
                          width: '36px', height: '20px', borderRadius: '10px',
                          background: combo.activo ? 'var(--color-accent)' : 'var(--border-light)',
                          position: 'relative', cursor: 'pointer', transition: 'background var(--transicion-ui)',
                        }}>
                          <div style={{ width: '16px', height: '16px', borderRadius: '50%', background: 'white', position: 'absolute', top: '2px', left: combo.activo ? '18px' : '2px', transition: 'left 0.2s' }} />
                        </div>
                        <span onClick={() => {
                          // El seeding del borrador lo hace ComboForm al montar
                          // (keyed en editandoComboId, lee comboInicial).
                          setEditandoComboId(combo.id)
                          setMostrarFormCombo(true)
                          window.scrollTo({ top: 0, behavior: 'smooth' })
                        }} className="accion-icono" style={{ display: 'inline-flex', alignItems: 'center', cursor: 'pointer' }}>
  <svg width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round">
    <path d="M12 20h9"/>
    <path d="M16.5 3.5a2.121 2.121 0 0 1 3 3L7 19l-4 1 1-4L16.5 3.5z"/>
  </svg>
</span>
                        <button type="button" aria-label="Eliminar combo" className="tap-target-44 accion-icono-peligro"
                          onClick={() => setComboDeleteWarning({ id: combo.id, nombre: combo.nombre })}
                          style={{ ...estiloBotonIcono, cursor: 'pointer' }}>
                          <Icono icono={X} size={16} />
                        </button>
                      </div>
                    </div>
                  </div>
                ))}
              </div>
            )}

            {/* === PROMOS === */}
            {subTab === 'promos' && (
              <div style={{ padding: '14px 20px' }}>
                {fallaPromos && !mostrarFormPromo ? (
                  <ErrorCarga
                    forma="bloque"
                    titulo="No pudimos cargar tus promociones"
                    detalle="Siguen guardadas. Revisa tu conexión e intenta de nuevo."
                    onReintentar={() => mutatePromos()}
                  />
                ) : promosSwr !== undefined && promos.length === 0 && !mostrarFormPromo ? (
                  <div style={{ textAlign: 'center', padding: '30px 0' }}>
                    <div style={{ marginBottom: '8px', color: 'var(--text-tertiary)' }}><Icono icono={BadgePercent} size={40} /></div>
                    <div style={{ fontSize: '14px', fontWeight: 500, marginBottom: '4px' }}>Sin promociones</div>
                    <div style={{ fontSize: '13px', color: 'var(--text-secondary)', marginBottom: '16px' }}>Crea ofertas para atraer más clientes</div>
                    <Boton tamano="sm" onClick={() => { setEditandoPromoId(null); setMostrarFormPromo(true) }}>+ Crear promo</Boton>
                  </div>
                ) : (
                  <>
                    {!mostrarFormPromo && (
                      <Boton tamano="sm" onClick={() => { setEditandoPromoId(null); setMostrarFormPromo(true) }} style={{ marginBottom: '14px' }}>+ Crear promo</Boton>
                    )}
                  </>
                )}

                {mostrarFormPromo && (
                  <PromoForm
                    key={editandoPromoId ?? 'new'}
                    restId={rest?.id}
                    todosPlatos={todosPlatos}
                    horariosPorPlato={horariosPorPlato}
                    promos={promos}
                    promoInicial={editandoPromoId ? promos.find(p => p.id === editandoPromoId) ?? null : null}
                    onClose={cerrarFormPromo}
                  />
                )}

                {promos.map((promo: any) => (
                  <div key={promo.id} className="card" style={{ padding: '14px', marginBottom: '8px' }}>
                    {/* Guardas de compresion: espejo de la card de combo. */}
                    <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'start', gap: '8px' }}>
                      <div style={{ minWidth: 0 }}>
                        <div style={{ fontSize: '14px', fontWeight: 500, overflow: 'hidden', textOverflow: 'ellipsis', whiteSpace: 'nowrap' }}>{promo.nombre}</div>
                        {promo.descripcion && <div style={{ fontSize: '12px', color: 'var(--text-secondary)', marginTop: '2px', overflowWrap: 'break-word' }}>{promo.descripcion}</div>}
                        {promo.platos && promo.platos.length > 0 && (
                          <div style={{ fontSize: '11px', color: 'var(--text-tertiary)', marginTop: '4px' }}>Aplica en: {promo.platos.join(', ')}</div>
                        )}
                        <div style={{ display: 'flex', gap: '6px', marginTop: '6px', flexWrap: 'wrap' }}>
                          <span className="badge badge-warning">{promo.tipo === 'dos_por_uno' ? '2x1' : `${promo.valor}% off`}</span>
                          <span className="badge badge-neutral">{promo.dias.join(', ')}</span>
                        </div>
                      </div>
                      <div style={{ display: 'flex', alignItems: 'center', gap: '8px', flexShrink: 0 }}>
                        <div onClick={() => togglePromo(promo.id)} style={{
                          width: '36px', height: '20px', borderRadius: '10px',
                          background: promo.activo ? 'var(--color-accent)' : 'var(--border-light)',
                          position: 'relative', cursor: 'pointer', transition: 'background var(--transicion-ui)',
                        }}>
                          <div style={{ width: '16px', height: '16px', borderRadius: '50%', background: 'white', position: 'absolute', top: '2px', left: promo.activo ? '18px' : '2px', transition: 'left 0.2s' }} />
                        </div>
                        <span onClick={() => {
                          // El seeding del borrador lo hace PromoForm al montar
                          // (keyed en editandoPromoId, lee promoInicial.promoPlatos).
                          setEditandoPromoId(promo.id)
                          setMostrarFormPromo(true)
                          window.scrollTo({ top: 0, behavior: 'smooth' })
                        }} className="accion-icono" style={{ display: 'inline-flex', alignItems: 'center', cursor: 'pointer' }}>
  <svg width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round">
    <path d="M12 20h9"/>
    <path d="M16.5 3.5a2.121 2.121 0 0 1 3 3L7 19l-4 1 1-4L16.5 3.5z"/>
  </svg>
</span>
                        <button type="button" aria-label="Eliminar promo" className="tap-target-44 accion-icono-peligro"
                          onClick={() => setPromoDeleteWarning({ id: promo.id, nombre: promo.nombre })}
                          style={{ ...estiloBotonIcono, cursor: 'pointer' }}>
                          <Icono icono={X} size={16} />
                        </button>
                      </div>
                    </div>
                  </div>
                ))}
              </div>
            )}

            {/* === PLATO DEL DÍA === */}
            {/* Keyed fresh-mount: remonta al cambiar el registro guardado; gateado
                hasta que SWR resuelva (undefined = cargando, null = sin fila). */}
            {subTab === 'plato-dia' && platoDiaSwr !== undefined && (
              <PlatoDelDiaForm
                key={platoDiaSwr?.id ?? 'new'}
                restId={rest?.id}
                todosPlatos={todosPlatos}
                horariosPorPlato={horariosPorPlato}
                platoDiaOptions={platoDiaOptions}
                promos={promos}
                initial={platoDiaSwr}
                ganadorActivo={platoGanadorActivo}
                ganadorPlatoId={platoGanadorSwr?.plato_id || ''}
              />
            )}

            {/* === PLATO GANADOR === */}
            {/* Keyed fresh-mount, espejo del plato del día. */}
            {subTab === 'plato-ganador' && platoGanadorSwr !== undefined && (
              <PlatoGanadorForm
                key={platoGanadorSwr?.id ?? 'new'}
                restId={rest?.id}
                todosPlatos={todosPlatos}
                horariosPorPlato={horariosPorPlato}
                platoGanadorOptions={platoGanadorOptions}
                initial={platoGanadorSwr}
                diaActivo={platoDiaActivo}
                diaPlatoId={platoDiaSwr?.plato_id || ''}
              />
            )}

            </>
            )}
          </>
        )}
        
        {/* === SORPRÉNDEME === */}
        {tabActiva === 'sorprendeme' && !(plan === 'basico' || plan === 'pro') && (
          <div style={{ padding: '40px 20px', textAlign: 'center' }}>
            <div style={{ marginBottom: '12px', color: 'var(--text-tertiary)' }}><Icono icono={Lock} size={40} /></div>
            <div style={{ fontSize: '16px', fontWeight: 500, marginBottom: '6px' }}>Sorpréndeme</div>
            <div style={{ fontSize: '13px', color: 'var(--text-secondary)', marginBottom: '20px', lineHeight: 1.6 }}>
              Configura una combinación aleatoria para tus clientes. Disponible desde el Plan Básico.
            </div>
            <Boton onClick={() => router.push('/suscripcion')}>
              Ver Planes
            </Boton>
          </div>
        )}
        {tabActiva === 'sorprendeme' && (plan === 'basico' || plan === 'pro') && (
              <div style={{ padding: '14px 20px' }}>
                <div className="card" style={{ padding: '14px' }}>
                  <div style={{ fontSize: '13px', fontWeight: 500, marginBottom: '6px' }}>Configurar Sorpréndeme</div>
                  <div style={{ fontSize: '12px', color: 'var(--text-secondary)', marginBottom: '14px' }}>
                    Selecciona 2 categorías. Cuando el cliente toque "Sorpréndeme", verá un plato aleatorio de cada una.
                  </div>
                  <div style={{ maxHeight: '300px', overflowY: 'auto' }}>
                  {categorias.map((cat: any) => {
                    const seleccionada = sorprendemeCatsMenu.includes(cat.id)
                    const puedeSeleccionar = seleccionada || sorprendemeCatsMenu.length < 2
                    return (
                      <div key={cat.id} onClick={() => {
                        if (seleccionada) {
                          actualizarSorprendemeCats(sorprendemeCatsMenu.filter((id: string) => id !== cat.id))
                        } else if (puedeSeleccionar) {
                          actualizarSorprendemeCats([...sorprendemeCatsMenu, cat.id])
                        }
                      }} style={{
                        padding: '12px', borderRadius: '10px', marginBottom: '8px', cursor: puedeSeleccionar || seleccionada ? 'pointer' : 'default',
                        border: seleccionada ? '2px solid var(--color-accent)' : '1px solid var(--border-light)',
                        background: seleccionada ? 'var(--color-accent-light)' : 'transparent',
                        opacity: !puedeSeleccionar && !seleccionada ? 0.4 : 1,
                        display: 'flex', justifyContent: 'space-between', alignItems: 'center',
                      }}>
                        <div>
                          <span style={{ fontSize: '13px', fontWeight: 500 }}>{cat.nombre}</span>
                          <div style={{ fontSize: '11px', color: 'var(--text-tertiary)' }}>
                            {cat.platos.length} platos
                            {cat.hora_inicio && cat.hora_fin && (
                              <span style={{ color: 'var(--color-warning)', marginLeft: '6px' }}><Icono icono={Clock} size={11} style={{ verticalAlign: '-1px' }} /> {cat.hora_inicio}–{cat.hora_fin}</span>
                            )}
                          </div>
                        </div>
                        {seleccionada && <span style={{ color: 'var(--color-accent)', lineHeight: 0 }}><Icono icono={Check} size={16} /></span>}
                      </div>
                    )
                  })}
                  </div>
                  {sorprendemeCatsMenu.length === 2 && (() => {
                    const catsConHorario = sorprendemeCatsMenu.map(id => categorias.find(c => c.id === id)).filter(c => c?.hora_inicio && c?.hora_fin)
                    return (
                      <>
                        <div style={{ background: 'var(--color-green-light)', borderRadius: '8px', padding: '12px', marginTop: '8px' }}>
                          <div style={{ fontSize: '12px', color: 'var(--color-green)', fontWeight: 500 }}><Icono icono={Check} size={12} style={{ verticalAlign: '-2px' }} /> Configuración lista</div>
                          <div style={{ fontSize: '11px', color: 'var(--color-green)', marginTop: '2px' }}>El Sorpréndeme mostrará un plato de cada categoría seleccionada</div>
                        </div>
                        {catsConHorario.length > 0 && (
                          <div style={{ background: 'var(--color-warning-light)', borderRadius: '8px', padding: '10px', marginTop: '8px' }}>
                            <div style={{ fontSize: '11px', color: 'var(--color-warning)' }}>
                              <Icono icono={TriangleAlert} size={12} style={{ verticalAlign: '-2px' }} /> {catsConHorario.length === 1 ? `La categoría "${catsConHorario[0]?.nombre}" tiene horario (${catsConHorario[0]?.hora_inicio}–${catsConHorario[0]?.hora_fin}).` : 'Ambas categorías tienen horario.'} El Sorpréndeme solo funcionará cuando {catsConHorario.length === 1 ? 'esta categoría esté' : 'ambas estén'} activa{catsConHorario.length === 1 ? '' : 's'}.
                            </div>
                          </div>
                        )}
                      </>
                    )
                  })()}
                  {sorprendemeCatsMenu.length < 2 && (
                    <div style={{ fontSize: '12px', color: 'var(--text-tertiary)', textAlign: 'center', marginTop: '8px' }}>
                      Selecciona {2 - sorprendemeCatsMenu.length} categoría{sorprendemeCatsMenu.length === 1 ? '' : 's'} más
                      {/* CIERRE P1: con menos de 2 el botón no aparece en el menú
                          público (lib/sorprendeme); se dice aquí, junto al contador. */}
                      <div style={{ marginTop: '4px' }}>
                        Sorpréndeme aparece en tu menú solo cuando tengas 2 categorías elegidas.
                      </div>
                    </div>
                  )}
                </div>
              </div>
            )}
        {/* Modal horario categoría */}
        {horarioCategoria && (() => {
          const cat = categorias.find(c => c.id === horarioCategoria)
          return (
            <HorarioCategoriaModal
              catId={horarioCategoria}
              catNombre={cat?.nombre || ''}
              inicioInicial={cat?.hora_inicio || ''}
              finInicial={cat?.hora_fin || ''}
              afectados={detectarAfectados(horarioCategoria)}
              mutateCategoriasYPlatos={mutateCategoriasYPlatos}
              onClose={cerrarHorarioCategoria}
            />
          )
        })()}

        {/* El modal cascadeWarning (variantes vinculadas) vive en PlatoEditPanel. */}

        {/* Aviso efímero genérico (banner auto-descartable, reusable vía mostrarAviso) */}
        {aviso && (
          <div style={{
            position: 'fixed',
            bottom: '20px',
            left: '50%',
            transform: 'translateX(-50%)',
            zIndex: 200,
            maxWidth: '90vw',
            display: 'flex',
            alignItems: 'center',
            gap: '12px',
            padding: '12px 16px',
            background: 'var(--bg-secondary)',
            border: '1px solid var(--border-light)',
            borderRadius: '8px',
            boxShadow: '0 4px 16px rgba(0,0,0,0.18)',
            fontSize: '13px',
            color: 'var(--text-primary)',
          }}>
            <span>{aviso}</span>
            <button
              type="button"
              onClick={() => setAviso(null)}
              className="tap-target-44"
              style={{ ...estiloBotonIcono, cursor: 'pointer', color: 'var(--text-tertiary)', flexShrink: 0 }}
              aria-label="Cerrar aviso"
            >
              <Icono icono={X} size={16} />
            </button>
          </div>
        )}

        {/* Modal confirmación de borrado de PLATO completo */}
        {platoDeleteWarning && (() => {
          const { combosCount, promosCount, esDiaActual, esGanadorActual } = platoDeleteWarning
          const tieneRefs = combosCount > 0 || promosCount > 0 || esDiaActual || esGanadorActual
          const textoVinc = construirTextoVinculaciones([
            { n: combosCount, sing: 'combo', plur: 'combos' },
            { n: promosCount, sing: 'promo', plur: 'promos' },
          ])
          return (
            <ConfirmarEliminar
              titulo="¿Eliminar este plato?"
              nombre={platoDeleteWarning.nombre}
              textoPeligro={tieneRefs
                ? 'Si continuás, el plato y esas vinculaciones se eliminarán automáticamente. Esta acción no se puede deshacer.'
                : 'Esta acción no se puede deshacer.'}
              onConfirm={platoDeleteWarning.onConfirm}
              onClose={() => setPlatoDeleteWarning(null)}
            >
              {textoVinc && (
                <div style={{ fontSize: '13px', color: 'var(--text-secondary)', marginBottom: '10px' }}>
                  Vinculado a {textoVinc}.
                </div>
              )}
              {avisoVinculos}

              {esDiaActual && (
                <div style={{ fontSize: '13px', fontWeight: 500, color: 'var(--color-danger)', marginBottom: '8px' }}>
                  Es tu Plato del Día actual — el destacado quedará vacío.
                </div>
              )}
              {esGanadorActual && (
                <div style={{ fontSize: '13px', fontWeight: 500, color: 'var(--color-danger)', marginBottom: '8px' }}>
                  Es tu Plato Ganador actual — el destacado quedará vacío.
                </div>
              )}
            </ConfirmarEliminar>
          )
        })()}

        {categoriaDeleteWarning && (() => {
          const { platosCount, combosCount, promosCount, esDiaActual, esGanadorActual } = categoriaDeleteWarning
          const tieneRefs = combosCount > 0 || promosCount > 0 || esDiaActual || esGanadorActual
          const textoVinc = construirTextoVinculaciones([
            { n: combosCount, sing: 'combo', plur: 'combos' },
            { n: promosCount, sing: 'promo', plur: 'promos' },
          ])
          return (
            <ConfirmarEliminar
              titulo="¿Estás seguro de eliminar esta categoría?"
              nombre={categoriaDeleteWarning.nombre}
              textoPeligro={tieneRefs
                ? 'Si continuás, la categoría, sus platos y esas vinculaciones se eliminarán automáticamente. Esta acción no se puede deshacer.'
                : 'Esta acción no se puede deshacer.'}
              onConfirm={categoriaDeleteWarning.onConfirm}
              onClose={() => setCategoriaDeleteWarning(null)}
            >
              {platosCount > 0 && (
                <div style={{ fontSize: '13px', color: 'var(--text-secondary)', marginBottom: '10px' }}>
                  Se eliminarán {platosCount} {platosCount === 1 ? 'plato' : 'platos'}.
                </div>
              )}

              {textoVinc && (
                <div style={{ fontSize: '13px', color: 'var(--text-secondary)', marginBottom: '10px' }}>
                  Vinculada a {textoVinc}.
                </div>
              )}
              {avisoVinculos}

              {esDiaActual && (
                <div style={{ fontSize: '13px', fontWeight: 500, color: 'var(--color-danger)', marginBottom: '8px' }}>
                  Es tu Plato del Día actual — el destacado quedará vacío.
                </div>
              )}
              {esGanadorActual && (
                <div style={{ fontSize: '13px', fontWeight: 500, color: 'var(--color-danger)', marginBottom: '8px' }}>
                  Es tu Plato Ganador actual — el destacado quedará vacío.
                </div>
              )}
            </ConfirmarEliminar>
          )
        })()}

        {/* Confirmacion de borrado de COMBO (CONFIRM-BEFORE-DELETE) */}
        {comboDeleteWarning && (
          <ConfirmarEliminar
            titulo="¿Eliminar este combo?"
            nombre={comboDeleteWarning.nombre}
            onConfirm={() => eliminarCombo(comboDeleteWarning.id)}
            onClose={() => setComboDeleteWarning(null)}
          />
        )}

        {/* Confirmacion de borrado de PROMO (CONFIRM-BEFORE-DELETE) */}
        {promoDeleteWarning && (
          <ConfirmarEliminar
            titulo="¿Eliminar esta promo?"
            nombre={promoDeleteWarning.nombre}
            onConfirm={() => eliminarPromo(promoDeleteWarning.id)}
            onClose={() => setPromoDeleteWarning(null)}
          />
        )}

        {/* Modal recorte de imagen */}
        {cropModal && (
          <CropModal
            imagen={cropModal.imagen}
            aspect={4 / 3}
            titulo="Ajustar foto"
            anchoSalida={800}
            altoSalida={600}
            onConfirm={confirmarRecorte}
            onCancel={() => setCropModal(null)}
          />
        )}
        <BottomNav />

      </div>
    </div>
  )
}