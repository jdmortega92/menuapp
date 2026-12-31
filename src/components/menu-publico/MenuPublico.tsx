'use client'

import { useState, useEffect, useMemo } from 'react'
import type { CSSProperties, MouseEvent } from 'react'
import { preload } from 'react-dom'
import { useParams, useSearchParams } from 'next/navigation'
import { Dices, X, ChevronDown, ChevronUp, Utensils, UtensilsCrossed } from 'lucide-react'
import Icono from '@/components/ui/Icono'
import { createClient } from '@/lib/supabase-browser'
import { categoriasDelMenu, combosDelMenu, todosLosPlatosDe } from '@/lib/armarMenu'
import ErrorCarga from '@/components/ui/ErrorCarga'
import QtyControl from '@/components/menu-publico/QtyControl'
import PedidoModal from '@/components/menu-publico/PedidoModal'
import ComboDetalleModal from '@/components/menu-publico/ComboDetalleModal'
import PlatoGanadorHero from '@/components/menu-publico/PlatoGanadorHero'
import PlatoDiaHero from '@/components/menu-publico/PlatoDiaHero'
import PlatoCard from '@/components/menu-publico/PlatoCard'
import PlatoDetalleModal from '@/components/menu-publico/PlatoDetalleModal'
import BandejaFlotante from '@/components/menu-publico/BandejaFlotante'
import RestaurantLanding from '@/components/menu-publico/RestaurantLanding'
import { formato12h } from '@/lib/time'
import { estadoHorario } from '@/lib/horarioRestaurante'
import { TEMAS_BASE, textoSobre } from '@/lib/temaColor'
import { estiloMenuPublico } from '@/lib/estiloTema'
import { resolverTema } from '@/lib/temaPersonalizado'
import { useMenuVisibility } from '@/hooks/useMenuVisibility'
import { usePromoIndices } from '@/hooks/usePromoIndices'
import { fechaColombia } from '@/lib/fechas'
import { formatoPesos } from '@/lib/precio'
import { formatDias } from '@/lib/dias'
import { useRestauranteBySlug } from '@/hooks/data/useRestauranteBySlug'
import { useCategoriasYPlatos } from '@/hooks/data/useCategoriasYPlatos'
import { useCalificacionesAggregate } from '@/hooks/data/useCalificacionesAggregate'
import { usePlatoDelDia } from '@/hooks/data/usePlatoDelDia'
import { useCombos } from '@/hooks/data/useCombos'
import { usePromos } from '@/hooks/data/usePromos'
import { usePlatoGanador } from '@/hooks/data/usePlatoGanador'
import { useConfigRestaurante } from '@/hooks/data/useConfigRestaurante'
import { useHorarios } from '@/hooks/data/useHorarios'
import { useTick } from '@/hooks/useTick'
import { useAhora } from '@/hooks/useAhora'
import { getSessionId, visitaYaLogueada, marcarVisitaLogueada } from '@/lib/analytics'
import { makeCartKey, enriquecerComboPlatos } from '@/lib/cart'
import { useCart } from '@/hooks/useCart'
import { mostrarFotosPublico } from '@/lib/fotosGate'
import { textoTipoNegocio } from '@/lib/tiposNegocio'
import { sorprendemeDisponible } from '@/lib/sorprendeme'
import type { Plan } from '@/types'

/** Fotos del listado que se piden de una vez: las que caben en la primera pantalla de
 *  un teléfono. */
const FOTOS_PRIMERO = 4

const textoHorario = (cat: any) => `Se puede pedir de ${formato12h(cat.hora_inicio)} a ${formato12h(cat.hora_fin)}`

// Página del menú. Sus hooks arrancan con la copia que manda el servidor
// (MenuConCopia) y SIEMPRE releen la base al montar; si eso falla, se queda lo que
// está en pantalla (CIERRE 10).
export default function MenuPublico() {
  const params = useParams()
  const searchParams = useSearchParams()
  const slug = params.slug as string
  const qrMesa = searchParams.get('qr')
  const esQR = !!qrMesa

  const [busqueda, setBusqueda] = useState('')
  const [categoriaAbierta, setCategoriaAbierta] = useState<string | null>(null)
  const [mostrarPedido, setMostrarPedido] = useState(false)
  const [mostrarSorpresa, setMostrarSorpresa] = useState(false)
  const [mostrarMenu, setMostrarMenu] = useState(esQR)
  type PlatoDetalleModo = 'normal' | 'ganador' | 'platoDia'
  const [platoDetalle, setPlatoDetalle] = useState<{ id: string; modo: PlatoDetalleModo } | null>(null)

  const { data: restaurante, error: errorRest, mutate: mutateRest } = useRestauranteBySlug(slug)
  const restId = restaurante?.id ?? null

  const { data: cyp, error: errorCyp, mutate: mutateCyp } = useCategoriasYPlatos(restId)
  const { data: calif, error: errorCalif } = useCalificacionesAggregate(restId)
  const { data: platoDiaRaw, error: errorDia, mutate: mutateDia } = usePlatoDelDia(restId)
  const { data: combosRaw, error: errorCombos, mutate: mutateCombos } = useCombos(restId)
  const { data: promosRaw, error: errorPromos, mutate: mutatePromos } = usePromos(restId)
  const { data: platoGanador, error: errorGanador } = usePlatoGanador(restId)
  const { data: config, error: errorConfig, mutate: mutateConfig } = useConfigRestaurante(restId)
  const { data: horariosData, error: errorHorarios } = useHorarios(restId)

  // Falló Y no hay nada cargado (CIERRE 7b). Si solo falla un refresco, SWR
  // conserva los datos y el menú sigue en pantalla.
  const fallaRest = !!errorRest && restaurante === undefined
  const fallaCyp = !!errorCyp && cyp === undefined
  const fallaCombos = !!errorCombos && combosRaw === undefined
  const fallaPromos = !!errorPromos && promosRaw === undefined
  const fallaDia = !!errorDia && platoDiaRaw === undefined
  const fallaConfig = !!errorConfig && config === undefined
  const fallaHorarios = !!errorHorarios && horariosData === undefined

  // Cargando = todavía no hay respuesta de algo, ni buena ni mala. NO se usa el
  // isLoading de SWR: es true mientras refresca aunque ya haya una copia que mostrar.
  const cargando = (restaurante === undefined && !errorRest) || (!!restId && (
    (cyp === undefined && !errorCyp) || (calif === undefined && !errorCalif) || (platoDiaRaw === undefined && !errorDia)
    || (combosRaw === undefined && !errorCombos) || (promosRaw === undefined && !errorPromos)
    || (platoGanador === undefined && !errorGanador) || (config === undefined && !errorConfig)
    || (horariosData === undefined && !errorHorarios)
  ))

  useTick(60_000)
  // null en el servidor y al hidratar: la hora se sabe solo en el navegador.
  const ahora = useAhora()

  const horariosRest = horariosData ?? []
  const combosPublico = combosDelMenu(combosRaw, restaurante, config)
  const promosPublico = promosRaw ?? []
  const platoDia = platoDiaRaw ?? null

  const categorias = useMemo(() => categoriasDelMenu(cyp, restaurante, calif), [cyp, restaurante, calif])

  const [mostrarCombos, setMostrarCombos] = useState(false)
  const [comboDetalle, setComboDetalle] = useState<any>(null)

  useEffect(() => {
    if (!restaurante) return
    // Dedup por sesión y por restaurante (BL.34): StrictMode/remounts re-disparan
    // este effect y inflaban el conteo crudo 2-3x. El flag se setea ANTES del
    // insert (ver invariante en lib/analytics). Trade-off: si el insert falla no
    // se reintenta en esta sesión — perder una visita es mejor que contarla 2-3 veces.
    if (visitaYaLogueada(restaurante.id)) return
    marcarVisitaLogueada(restaurante.id)
    const supabase = createClient()
    supabase.from('visitas_menu').insert({
      restaurante_id: restaurante.id,
      origen: esQR ? 'qr' : 'enlace',
      mesa: qrMesa || null,
      fecha: fechaColombia(),
      session_id: getSessionId(),
    }).then(() => {})
  }, [restaurante?.id])

  const color = restaurante?.color_principal || '#E85D24'
  const planRest = restaurante?.plan || 'gratis'

  // Tema del menú público (lib/temaPersonalizado.resolverTema): Claro es default;
  // Oscuro/Natural/Premium y los colores propios (tema_fondo/tema_superficie,
  // CIERRE P2b) requieren Pro. Sin Pro los colores propios se ignoran, no se borran.
  const { base: tema, paleta } = useMemo(() => resolverTema({
    tema: restaurante?.tema,
    plan: planRest,
    temaFondo: restaurante?.tema_fondo,
    temaSuperficie: restaurante?.tema_superficie,
  }), [restaurante?.tema, planRest, restaurante?.tema_fondo, restaurante?.tema_superficie])
  const themeClass = `theme-${tema}`
  // Variables de color que dependen del fondo y de la marca (CIERRE P2a): se
  // calculan UNA vez y viajan junto a themeClass a la raíz y a cada Modal. Con
  // paleta propia, incluyen además todas las --theme-* de color (pisan la clase).
  const themeStyle = useMemo(
    () => estiloMenuPublico(tema, color, paleta ?? undefined) as CSSProperties,
    [tema, color, paleta],
  )
  const fondoTema = paleta?.bg ?? TEMAS_BASE[tema].bg
  // Texto sobre la marca (chips, pills, + y CTAs): blanco o casi negro, el que contraste.
  const sobreMarca = textoSobre(color)

  // El body pinta el fondo del tema mientras se ve el menú: el overscroll/rebote
  // no muestra el crema del admin detrás de un tema oscuro.
  useEffect(() => {
    const anterior = document.body.style.backgroundColor
    document.body.style.backgroundColor = fondoTema
    return () => { document.body.style.backgroundColor = anterior }
  }, [fondoTema])
  const esProPublico = planRest === 'pro'
  const esBasicoPublico = planRest === 'basico' || planRest === 'pro'
  // Fotos de PLATOS en el público (STRATEGIC.2): pagos siempre; gratis solo si la
  // cuenta NUNCA pagó (latch fue_pago). Se computa UNA vez y baja como prop.
  // logo_url/banner_url NO pasan por aquí: siguen gateados por esBasicoPublico.
  const mostrarFotos = mostrarFotosPublico(planRest as Plan, !!restaurante?.fue_pago)
  const todosLosPlatos = todosLosPlatosDe(categorias, combosPublico)

  // undefined si el plato salió del menú con su detalle abierto (borrado, u oculto
  // al vencer el plan): el detalle se cierra y la bandeja del pedido vuelve.
  const platoAbierto = platoDetalle ? todosLosPlatos.find((p: any) => p.id === platoDetalle.id) : undefined

  // F8.5a — enrich each combo with variante names/prices for display.
  // Runs after todosLosPlatos so the plato/variante lookup has data.
  const combosEnriquecidos = combosPublico.map((combo: any) => ({
    ...combo,
    comboPlatosEnriquecidos: enriquecerComboPlatos(combo.comboPlatos, todosLosPlatos),
  }))

  // Cadena de visibilidad extraída a useMenuVisibility (Refactor Fase 2).
  // `ahora` se computa UNA vez por render (useAhora), junto a useTick (60s), y la
  // cadena entera se recomputa cada render a propósito (visibilidad por horario).
  const {
    estadoMenu,
    combosVisibles,
    promosVisibles,
    platoDiaVisible: platoDiaVisibleRaw,
    platoGanadorVisible: platoGanadorVisibleRaw,
    categoriasPorHorario,
    categoriasFiltradas,
    categoriasListado,
  } = useMenuVisibility({
    categorias,
    combosEnriquecidos,
    promosPublico,
    platoDia,
    platoGanador,
    config,
    esProPublico,
    busqueda,
    ahora,
  })
  const totalResultados = categoriasFiltradas.reduce((s, c) => s + c.platos.length, 0)
  const estadoRest = ahora && estadoHorario(horariosRest, ahora)
  // Re-alias local para que TS narrowee platoDia/platoGanador en el JSX
  // (aliased condition narrowing requiere el `x && ...` en este scope).
  // Idéntico en valor: el flag del hook ya incluye la truthiness de x.
  const platoDiaVisible = platoDia && platoDiaVisibleRaw
  const platoGanadorVisible = platoGanador && platoGanadorVisibleRaw

  // Sorpréndeme (CIERRE P1): la regla completa vive en lib/sorprendeme. El
  // boton exige ademas que no haya busqueda; el panel de resultado ya abierto
  // se evalua sin busqueda para no cerrarse solo mientras el comensal escribe.
  const sorprendemeBase = {
    activo: config?.sorprendeme_activo,
    plan: planRest,
    categoriasElegidas: config?.sorprendeme_categorias,
    categoriasAbiertasIds: categoriasPorHorario.map((c: any) => c.id as string),
  }
  const sorprendemeBoton = sorprendemeDisponible({ ...sorprendemeBase, busqueda })
  const sorprendemeResultado = sorprendemeDisponible({ ...sorprendemeBase, busqueda: '' })

  // Índices de promos extraídos a usePromoIndices (Refactor Fase 2). Consumen
  // promosVisibles (output de useMenuVisibility) + gates de plan; el contrato
  // de gating por índice-vacío vive documentado en el hook.
  const { effDiscount, discountInfoCard, has2x1, has2x1Card } = usePromoIndices({
    promosVisibles,
    esProPublico,
    promosActivo: config?.promos_activo,
  })

  // Carrito extraído a useCart (Refactor Fase 2, con fix BL.28: stepping 2x1
  // consulta el índice vivo). Única fuente de pedido/nota/totales/WhatsApp.
  const {
    pedido,
    nota,
    setNota,
    agregarAlPedido,
    quitarDelPedido,
    itemsPedido,
    totalPedido,
    totalProductos,
    estadoEnvio,
    pedirPorWhatsApp,
    enviarSinConfirmar,
    revisarAlAbrir,
    quitados,
    olvidarQuitados,
    nombresNoDisponibles,
    limpiarNoDisponibles,
  } = useCart({
    todosLosPlatos,
    estadoMenu,
    // El pedido siempre está vacío mientras no se sabe la hora.
    ahora: ahora ?? new Date(0),
    aplicarMenuVivo: (m) => {
      const yaLeido = { revalidate: false }
      mutateRest(m.restaurante, yaLeido)
      mutateCyp(m.cyp, yaLeido)
      mutateCombos(m.combos, yaLeido)
      mutatePromos(m.promos, yaLeido)
      mutateDia(m.platoDia, yaLeido)
      mutateConfig(m.config, yaLeido)
    },
    platoDia,
    effDiscount,
    has2x1,
    restaurante,
    esQR,
    qrMesa,
    pedidoAbierto: mostrarPedido,
  })

  // Igual que platoAbierto: si el combo deja de venderse con su detalle abierto
  // (plan vencido, combo apagado, fuera de horario), el detalle se cierra.
  // Se busca por id para que muestre el precio de ahora, no el del toque.
  const comboAbierto = comboDetalle && combosVisibles.find((c: any) => c.id === comboDetalle.id)
  // El detalle abierto de un plato cuya categoría cerró se sigue leyendo, sin pedir.
  const categoriaDelDetalle = platoAbierto && categorias.find((c: any) => c.platos.some((p: any) => p.id === platoAbierto.id))
  const detalleCerrado = !!categoriaDelDetalle && !categoriasPorHorario.includes(categoriaDelDetalle)

  const [sorpresaPlatos, setSorpresaPlatos] = useState<typeof todosLosPlatos>([])
  // Por id, igual que comboAbierto: precio de ahora y nada agotado.
  const sorpresaVigente = sorpresaPlatos.flatMap((s: any) => todosLosPlatos.filter((p: any) => p.id === s.id && p.disponible))
  function sorprendeme() {
    
    const resultado: any[] = []

    // Un plato al azar de cada una de las 2 categorias elegidas. Sin fallback
    // (CIERRE P1): con 0 o 1 elegidas el boton ni aparece (lib/sorprendeme), y
    // el fallback viejo tomaba platos de categorias cerradas por horario.
    const catsSorprendeme = config?.sorprendeme_categorias || []
    if (catsSorprendeme.length !== 2) return
    catsSorprendeme.forEach((catId: string) => {
      const cat = categorias.find((c: any) => c.id === catId)
      if (cat) {
        const disponibles = cat.platos.filter((p: any) => p.disponible)
        if (disponibles.length > 0) {
          resultado.push(disponibles[Math.floor(Math.random() * disponibles.length)])
        }
      }
    })

    if (resultado.length === 0) return
    setSorpresaPlatos(resultado)
    setMostrarSorpresa(true)
  }

  // Props estándar de QtyControl para una cartKey: count del carrito + handlers
  // con stopPropagation (un solo lugar, seis call sites).
  function qtyProps(cartKey: string) {
    return {
      count: pedido[cartKey] || 0,
      onAdd: (e: MouseEvent) => { e.stopPropagation(); agregarAlPedido(cartKey) },
      onRemove: (e: MouseEvent) => { e.stopPropagation(); quitarDelPedido(cartKey) },
      color,
    }
  }

  // Los descuentos y combos solo existen en Pro; sin la configuración tampoco se
  // sabe si están activos, y el precio mostrado podría ir sin su descuento.
  const faltanOfertas = esProPublico && (
    fallaConfig || (fallaPromos && !!config?.promos_activo) || (fallaDia && !!config?.plato_dia_activo) || (fallaCombos && !!config?.combos_activo)
  )
  const reintentarOfertas = () => Promise.all([
    fallaConfig && mutateConfig(), fallaPromos && mutatePromos(), fallaDia && mutateDia(), fallaCombos && mutateCombos(),
  ])

  // Antes de "Cargando" y de "no encontrado": un fallo de red no es un enlace malo.
  if (fallaRest || fallaCyp) {
    return (
      <ErrorCarga
        publico
        titulo="No pudimos cargar el menú"
        detalle="Revisa tu conexión e intenta de nuevo."
        onReintentar={() => fallaRest ? mutateRest() : mutateCyp()}
        className={restaurante ? themeClass : 'theme-claro'}
        style={restaurante ? themeStyle : undefined}
      />
    )
  }

  if (cargando) {
    return (
      <div className="theme-claro" style={{ background: 'var(--theme-bg)', minHeight: '100vh', display: 'flex', alignItems: 'center', justifyContent: 'center' }}>
        <div style={{ textAlign: 'center' }}>
          <div style={{ fontSize: '24px', fontWeight: 500, fontFamily: 'var(--font-display)', color: 'var(--theme-text)' }}>Menu<span style={{ color: 'var(--color-accent)' }}>App</span></div>
          <div style={{ fontSize: '13px', color: 'var(--theme-text-muted)', marginTop: '8px' }}>Cargando menú...</div>
        </div>
      </div>
    )
  }

  if (!restaurante) {
    return (
      <div className="theme-claro" style={{ background: 'var(--theme-bg)', minHeight: '100vh', display: 'flex', alignItems: 'center', justifyContent: 'center' }}>
        <div style={{ textAlign: 'center' }}>
          <div style={{ marginBottom: '12px', color: 'var(--theme-text-subtle)' }}><Icono icono={UtensilsCrossed} size={40} /></div>
          <div style={{ fontSize: '18px', fontWeight: 500, color: 'var(--theme-text)' }}>Restaurante no encontrado</div>
          <div style={{ fontSize: '13px', color: 'var(--theme-text-muted)', marginTop: '8px' }}>Verifica el enlace e intenta de nuevo</div>
        </div>
      </div>
    )
  }

  // El banner es un fondo de CSS: el navegador lo descubriría tarde. Se pide de primero.
  if (esBasicoPublico && restaurante.banner_url) preload(restaurante.banner_url, { as: 'image', fetchPriority: 'high' })
  const primeros = new Set(categoriasListado.flatMap((c: any) => c.platos.map((p: any) => p.id)).slice(0, FOTOS_PRIMERO))

  return (
    <div className={themeClass} style={{ ...themeStyle, background: 'var(--theme-bg)', minHeight: '100vh' }}>
      <div style={{ maxWidth: '500px', minWidth: '320px', margin: '0 auto', paddingBottom: totalProductos > 0 ? '140px' : '20px' }}>
        {/* Presentación del restaurante (solo enlace web) */}
        {!mostrarMenu && (
          <RestaurantLanding
            restaurante={restaurante}
            horariosRest={horariosRest}
            fallaHorarios={fallaHorarios}
            esBasicoPublico={esBasicoPublico}
            color={color}
            estado={estadoRest}
            whatsappActivo={config?.whatsapp_activo}
            onVerMenu={() => {
              setMostrarMenu(true)
              // El botón está al final de la presentación: sin esto el menú abre a la mitad.
              window.scrollTo({ top: 0, behavior: 'instant' })
            }}
          />
        )}
        {mostrarMenu && (<>
        {/* Header: Banner + Logo superpuesto estilo Facebook (banner solo desde plan Básico) */}
        <div style={{ position: 'relative', marginBottom: '56px' }}>
          {/* Banner */}
          <div style={{
            height: '140px',
            background: (esBasicoPublico && restaurante.banner_url)
              ? `url(${restaurante.banner_url}) center/cover`
              : 'var(--marca-gradiente)',
            position: 'relative',
          }}>
            {/* Overlay sutil para legibilidad si hay banner */}
            {esBasicoPublico && restaurante.banner_url && (
              <div style={{
                position: 'absolute',
                inset: 0,
                background: 'linear-gradient(to bottom, rgba(0,0,0,0.1) 0%, transparent 50%, rgba(0,0,0,0.1) 100%)',
              }} />
            )}
          </div>

          {/* Logo redondo sobresaliendo */}
          <div style={{
            position: 'absolute',
            bottom: '-40px',
            left: '16px',
            width: '80px',
            height: '80px',
            borderRadius: '50%',
            background: 'var(--theme-surface)',
            border: '4px solid var(--theme-bg)',
            boxShadow: 'var(--theme-shadow-card)',
            display: 'flex',
            alignItems: 'center',
            justifyContent: 'center',
            fontSize: '26px',
            fontWeight: 600,
            color: color,
            overflow: 'hidden',
          }}>
            {esBasicoPublico && restaurante.logo_url ? (
              <img
                src={restaurante.logo_url}
                alt={restaurante.nombre}
                style={{ width: '100%', height: '100%', objectFit: 'cover' }}
              />
            ) : (
              restaurante.nombre.split(' ').map((w: string) => w[0]).join('').slice(0, 2).toUpperCase()
            )}
          </div>
        </div>

        {/* Nombre e información del restaurante */}
        <div style={{ padding: '0 16px 12px' }}>
          <div style={{
            fontSize: '20px',
            fontWeight: 'var(--theme-title-weight)' as any,
            fontFamily: 'var(--theme-font-display)',
            letterSpacing: 'var(--theme-title-letter-spacing)',
            textTransform: 'var(--theme-title-transform)' as any,
            lineHeight: 1.2,
            marginBottom: '4px',
            color: 'var(--theme-text)',
          }}>
            {restaurante.nombre}
          </div>
          <div style={{
            display: 'flex',
            alignItems: 'center',
            gap: '6px',
            flexWrap: 'wrap',
            fontSize: '12px',
            color: 'var(--theme-text-muted)',
          }}>
            {/* Label con tildes (o el detalle de 'otro'); '' = se omite con su "·". */}
            {textoTipoNegocio(restaurante.tipo, restaurante.tipo_detalle) && (
              <>
                <span>{textoTipoNegocio(restaurante.tipo, restaurante.tipo_detalle)}</span>
                <span>·</span>
              </>
            )}
            <span>{restaurante.ciudad}</span>
            {/* Abierto/cerrado ahora mismo (lib/horarioRestaurante) */}
            {estadoRest && (
              <>
                <span>·</span>
                <span style={{ color: estadoRest.abierto ? 'var(--tema-ok)' : 'var(--theme-text-subtle)', fontWeight: 500 }}>
                  {`● ${estadoRest.abierto ? 'Abierto' : 'Cerrado'}${estadoRest.detalle && ` · ${estadoRest.detalle}`}`}
                </span>
              </>
            )}
            {fallaHorarios && <span>· Horario no disponible ahora</span>}
          </div>
        </div>

        {faltanOfertas && (
          <div style={{ padding: '0 16px 4px' }}>
            <ErrorCarga
              publico
              forma="aviso"
              titulo="No pudimos cargar las promociones y los combos. Los precios pueden no incluir descuentos."
              onReintentar={reintentarOfertas}
            />
          </div>
        )}

        {/* Buscador */}
        <div style={{ padding: '12px 16px 8px' }}>
          <input value={busqueda} onChange={(e) => setBusqueda(e.target.value)} placeholder="Buscar en el menú..."
            style={{
              width: '100%',
              padding: '10px 12px',
              border: '1px solid var(--theme-border)',
              borderRadius: 'var(--theme-radius-image)',
              fontSize: '13px',
              fontFamily: 'var(--theme-font-body)',
              background: 'var(--theme-surface)',
              color: 'var(--theme-text)',
              outline: 'none',
            }} />
          {busqueda.trim() && (
            <div style={{ display: 'flex', justifyContent: 'space-between', marginTop: '6px' }}>
              <span style={{ fontSize: '11px', color: 'var(--theme-text-muted)' }}>{`${totalResultados} ${totalResultados === 1 ? 'resultado' : 'resultados'}`}</span>
              <span onClick={() => setBusqueda('')} style={{ fontSize: '11px', color: color, cursor: 'pointer' }}>Limpiar</span>
            </div>
          )}
        </div>

        {/* Filtros */}
        <div style={{ padding: '4px 16px 10px', display: 'flex', gap: '6px', overflowX: 'auto' }}>
          <div onClick={() => setCategoriaAbierta(categoriaAbierta ? null : 'open')} style={{ padding: '6px 12px', borderRadius: '20px', fontSize: '11px', fontWeight: 500, background: color, color: sobreMarca, cursor: 'pointer', whiteSpace: 'nowrap', display: 'inline-flex', alignItems: 'center', gap: '4px' }}>Categorías <Icono icono={categoriaAbierta ? ChevronUp : ChevronDown} size={12} /></div>
          {esProPublico && config?.combos_activo && combosVisibles.length > 0 && <div onClick={() => setMostrarCombos(!mostrarCombos)} style={{ padding: '6px 12px', borderRadius: '20px', fontSize: '11px', border: mostrarCombos ? 'none' : '1px solid var(--theme-border)', color: mostrarCombos ? sobreMarca : 'var(--theme-text-muted)', background: mostrarCombos ? color : 'var(--theme-surface)', cursor: 'pointer', whiteSpace: 'nowrap', transition: 'all var(--transicion-ui)' }}>Combos</div>}
        </div>

        {/* Dropdown categorías */}
        {categoriaAbierta && (
          <div style={{ padding: '0 16px 10px' }}>
            <div style={{
              background: 'var(--theme-surface)',
              border: '1px solid var(--theme-border)',
              borderRadius: 'var(--theme-radius-image)',
              overflow: 'hidden',
            }}>
              {/* Solo las que están en pantalla: tocar otra no llevaría a ningún lado. */}
              {categoriasListado.map((cat: any, i: number) => (
                <div key={cat.id} onClick={() => { setCategoriaAbierta(null); document.getElementById(cat.id)?.scrollIntoView({ behavior: 'smooth' }) }}
                  style={{
                    padding: '10px 14px',
                    fontSize: '13px',
                    cursor: 'pointer',
                    borderBottom: i < categoriasListado.length - 1 ? '1px solid var(--theme-border)' : 'none',
                    display: 'flex',
                    justifyContent: 'space-between',
                    color: 'var(--theme-text)',
                  }}>
                  <span>{cat.nombre}</span>
                  <span style={{ fontSize: '11px', color: 'var(--theme-text-subtle)' }}>{cat.platos.filter((p: any) => p.disponible).length}</span>
                </div>
              ))}
            </div>
          </div>
        )}

        {/* Plato ganador */}
        {esProPublico && config?.plato_ganador_activo && platoGanadorVisible && !busqueda.trim() && (
          <PlatoGanadorHero
            platoGanador={platoGanador}
            todosLosPlatos={todosLosPlatos}
            esBasicoPublico={esBasicoPublico}
            onOpenDetalle={() => setPlatoDetalle({ id: platoGanador.id, modo: 'ganador' })}
            qtyProps={qtyProps}
          />
        )}

        {/* Plato del día */}
        {esProPublico && config?.plato_dia_activo && platoDiaVisible && !busqueda.trim() && (
          <PlatoDiaHero
            platoDia={platoDia}
            todosLosPlatos={todosLosPlatos}
            color={color}
            onOpenDetalle={() => setPlatoDetalle({ id: platoDia.id, modo: 'platoDia' })}
            qtyProps={qtyProps}
          />
        )}

        {/* Sorpréndeme botón */}
        {sorprendemeBoton && (
          <div style={{ padding: '0 16px 10px' }}>
            <div onClick={sorprendeme} style={{
              border: mostrarSorpresa ? `1px solid ${color}` : '1px dashed var(--theme-border-strong)',
              borderRadius: 'var(--theme-radius-card)',
              padding: '12px',
              textAlign: 'center',
              cursor: 'pointer',
              background: mostrarSorpresa ? 'var(--marca-lavado-sutil)' : 'transparent',
            }}>
              <span style={{ fontSize: '13px', color: mostrarSorpresa ? color : 'var(--theme-text-muted)', display: 'inline-flex', alignItems: 'center', gap: '6px' }}>
                <Icono icono={Dices} size={18} /> <span>{mostrarSorpresa ? 'Generar otra combinación' : 'Sorpréndeme — ¿No sabes qué pedir?'}</span>
              </span>
            </div>
          </div>
        )}

        {/* Sorpréndeme resultado */}
        {sorprendemeResultado && mostrarSorpresa && sorpresaVigente.length > 0 && (
          <div style={{ padding: '0 16px 14px' }}>
            <div style={{
              background: 'var(--marca-lavado-sutil)',
              border: 'var(--marca-borde-sutil)',
              borderRadius: 'var(--theme-radius-card)',
              padding: '12px',
            }}>
              <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', marginBottom: '10px' }}>
                <span style={{ fontSize: '13px', fontWeight: 500, color: color, display: 'inline-flex', alignItems: 'center', gap: '6px' }}><Icono icono={Dices} size={18} /> Tu combinación</span>
                <span onClick={() => setMostrarSorpresa(false)} style={{ fontSize: '11px', color: 'var(--theme-text-subtle)', cursor: 'pointer', display: 'inline-flex', alignItems: 'center', gap: '3px', padding: '10px', margin: '-10px' }}><Icono icono={X} size={12} /> Cerrar</span>
              </div>
              {sorpresaVigente.map((plato: any) => {
                const esEstePlatoElDia = esProPublico && config?.plato_dia_activo && platoDiaVisible && platoDia && platoDia.id === plato.id
                const varianteLockedDelDia = esEstePlatoElDia && platoDia.varianteId && platoDia.variante ? platoDia.variante : null
                const platoTieneVariantes = plato.variantes && plato.variantes.length > 0
                return (
                <div key={plato.id} onClick={() => setPlatoDetalle({ id: plato.id, modo: 'normal' })} className="tap-card" style={{
                  background: 'var(--theme-surface)',
                  borderRadius: 'var(--theme-radius-image)',
                  padding: '10px',
                  display: 'flex',
                  gap: '10px',
                  marginBottom: '6px',
                  border: '1px solid var(--theme-border)',
                  cursor: 'pointer',
                }}>
                  <div style={{
                    width: '48px',
                    height: '48px',
                    borderRadius: 'var(--theme-radius-image)',
                    flexShrink: 0,
                    background: 'var(--marca-tinte)',
                    display: 'flex',
                    alignItems: 'center',
                    justifyContent: 'center',
                    fontSize: '18px',
                    fontWeight: 500,
                    color: color,
                    overflow: 'hidden',
                  }}>
                    {mostrarFotos && plato.foto_url ? (
                      <img src={plato.foto_url} alt={plato.nombre} style={{ width: '100%', height: '100%', objectFit: 'cover' }} />
                    ) : plato.nombre.charAt(0)}
                  </div>
                  <div style={{ flex: 1 }}>
                    <div style={{
                      fontSize: '13px',
                      fontWeight: 500,
                      color: 'var(--theme-text)',
                    }}>
                      {`${plato.nombre}${varianteLockedDelDia ? ` · ${varianteLockedDelDia.nombre}` : ''}`}
                    </div>
                    <div style={{
                      fontSize: '11px',
                      color: 'var(--theme-text-muted)',
                      overflowWrap: 'break-word',
                      overflow: 'hidden',
                      textOverflow: 'ellipsis',
                      display: '-webkit-box',
                      WebkitLineClamp: 1,
                      WebkitBoxOrient: 'vertical' as any,
                    }}>
                      {plato.descripcion}
                    </div>
                    <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', marginTop: '4px' }}>
                      {esEstePlatoElDia ? (
                        <div style={{ display: 'flex', alignItems: 'center', gap: '6px' }}>
                          {varianteLockedDelDia ? (
                            <>
                              <span style={{ fontSize: '12px', color: 'var(--theme-text-subtle)', textDecoration: 'line-through' }}>{formatoPesos(varianteLockedDelDia.precio)}</span>
                              <span style={{ fontSize: '13px', fontWeight: 500, color: color }}>{formatoPesos(platoDia.precioEspecial)}</span>
                              <span style={{ fontSize: '10px', color: sobreMarca, background: color, padding: '2px 6px', borderRadius: 'var(--theme-radius-chip)', fontWeight: 500 }}>Plato del día</span>
                            </>
                          ) : platoTieneVariantes ? (
                            <>
                              <span style={{ fontSize: '13px', fontWeight: 500, color: 'var(--theme-text)' }}>{`desde ${formatoPesos(plato.precio)}`}</span>
                              <span style={{ fontSize: '10px', color: sobreMarca, background: color, padding: '2px 6px', borderRadius: 'var(--theme-radius-chip)', fontWeight: 500 }}>Plato del día</span>
                            </>
                          ) : (
                            <>
                              <span style={{ fontSize: '12px', color: 'var(--theme-text-subtle)', textDecoration: 'line-through' }}>{formatoPesos(plato.precio)}</span>
                              <span style={{ fontSize: '13px', fontWeight: 500, color: color }}>{formatoPesos(platoDia.precioEspecial)}</span>
                              <span style={{ fontSize: '10px', color: sobreMarca, background: color, padding: '2px 6px', borderRadius: 'var(--theme-radius-chip)', fontWeight: 500 }}>Plato del día</span>
                            </>
                          )}
                        </div>
                      ) : (
                        <span style={{
                          fontSize: '13px',
                          fontWeight: 500,
                          color: 'var(--theme-text)',
                        }}>
                          {`${plato.variantes && plato.variantes.length > 0 ? 'desde ' : ''}${formatoPesos(plato.precio)}`}
                        </span>
                      )}
                      {plato.variantes && plato.variantes.length > 0
                        ? null // Card click abre el modal; sin Qty inline para platos con variantes
                        : <QtyControl {...qtyProps(esEstePlatoElDia ? makeCartKey(plato.id, undefined, 'dia') : plato.id)} />}
                    </div>
                  </div>
                </div>
                )
              })}
            </div>
          </div>
        )}
        {/* Combos */}
        {esProPublico && mostrarCombos && combosVisibles.length > 0 && !busqueda.trim() && (
          <div id="combos-section" style={{ padding: '0 16px', marginBottom: '14px' }}>
            <div style={{
              fontSize: '14px',
              fontWeight: 'var(--theme-title-weight)' as any,
              fontFamily: 'var(--theme-font-display)',
              letterSpacing: 'var(--theme-title-letter-spacing)',
              textTransform: 'var(--theme-title-transform)' as any,
              color: 'var(--theme-text)',
              marginBottom: '8px',
              paddingTop: '4px',
              display: 'flex',
              alignItems: 'center',
              gap: '6px',
            }}>
              <Icono icono={Utensils} size={16} /> Combos
            </div>
            {combosVisibles.map((combo: any) => (
              <div key={combo.id} onClick={() => setComboDetalle(combo)} className="tap-card" style={{
                background: 'var(--theme-surface)',
                border: 'var(--marca-borde-fuerte)',
                borderRadius: 'var(--theme-radius-card)',
                boxShadow: 'var(--theme-shadow-card)',
                padding: '12px',
                marginBottom: '8px',
                cursor: 'pointer',
              }}>
                <div style={{
                  fontSize: '14px',
                  fontWeight: 500,
                  color: 'var(--theme-text)',
                }}>
                  {combo.nombre}
                </div>
                <div style={{
                  fontSize: '11px',
                  color: 'var(--theme-text-subtle)',
                  marginTop: '4px',
                }}>
                  {(combo.comboPlatosEnriquecidos ?? []).length > 0
                    ? combo.comboPlatosEnriquecidos
                        .map((cp: any) => cp.varianteNombre ? `${cp.nombre} (${cp.varianteNombre})` : cp.nombre)
                        .join(' + ')
                    : combo.platos.join(' + ')}
                </div>
                {((combo.dias && combo.dias.length > 0) || (combo.horario_inicio && combo.horario_fin)) && (
                  <div style={{
                    fontSize: '11px',
                    color: 'var(--theme-text-subtle)',
                    marginTop: '4px',
                  }}>
                    {[
                      combo.dias && combo.dias.length > 0 && formatDias(combo.dias, 'full'),
                      combo.horario_inicio && combo.horario_fin && `${formato12h(combo.horario_inicio)}–${formato12h(combo.horario_fin)}`,
                    ].filter(Boolean).join(' · ')}
                  </div>
                )}
                <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', marginTop: '6px' }}>
                  <div style={{ display: 'flex', alignItems: 'center', gap: '8px', flexWrap: 'wrap' }}>
                    <span style={{ fontSize: '15px', fontWeight: 500, color: color }}>{formatoPesos(combo.precio)}</span>
                    <span style={{
                      fontSize: '12px',
                      color: 'var(--theme-text-subtle)',
                      textDecoration: 'line-through',
                    }}>
                      {formatoPesos(combo.precioIndividual)}
                    </span>
                    <span style={{ fontSize: '11px', color: 'var(--tema-ok)', fontWeight: 500 }}>{`-${formatoPesos(combo.precioIndividual - combo.precio)}`}</span>
                  </div>
                  <div onClick={(e) => e.stopPropagation()}>
                    <QtyControl {...qtyProps(combo.id)} />
                  </div>
                </div>
                <div style={{ fontSize: '11px', color: color, marginTop: '6px', fontWeight: 500 }}>Ver detalles →</div>
              </div>
            ))}
          </div>
        )}
        {/* Modal detalle combo */}
        {comboAbierto && (
          <ComboDetalleModal
            combo={comboAbierto}
            categorias={categorias}
            color={color}
            esBasicoPublico={esBasicoPublico}
            themeClass={themeClass}
            themeStyle={themeStyle}
            onAgregar={agregarAlPedido}
            onClose={() => setComboDetalle(null)}
          />
        )}
        {/* Modal detalle promo — REMOVED in PIEZA 3b-ii-B. Los descuentos ahora se
            muestran en la tarjeta del plato + el modal de detalle (3b-i) y se aplican
            en el carrito vía agregarAlPedido (3b-ii-A). */}
        {/* Categorías y platos */}
        {categoriasListado.map((cat: any) => (
          <div key={cat.id} id={cat.id} style={{ padding: '0 16px', marginBottom: '14px' }}>
            <div style={{
              fontSize: '14px',
              fontWeight: 'var(--theme-title-weight)' as any,
              fontFamily: 'var(--theme-font-display)',
              letterSpacing: 'var(--theme-title-letter-spacing)',
              textTransform: 'var(--theme-title-transform)' as any,
              color: 'var(--theme-text)',
              marginBottom: '8px',
              paddingTop: '4px',
            }}>
              {cat.nombre}
            </div>
            {cat.cerrada && (
              <div style={{ fontSize: '12px', color: 'var(--theme-text-muted)', marginBottom: '8px' }}>
                {textoHorario(cat)}
              </div>
            )}
            {cat.platos.map((plato: any) => {
              const esEstePlatoElDia = esProPublico && config?.plato_dia_activo && platoDiaVisible && platoDia && platoDia.id === plato.id
              return (
                <PlatoCard
                  key={plato.id}
                  plato={plato}
                  cerrado={!!cat.cerrada}
                  esEstePlatoElDia={!!esEstePlatoElDia}
                  platoDia={platoDia}
                  color={color}
                  mostrarFotos={mostrarFotos}
                  fotoPrimero={primeros.has(plato.id)}
                  calificacionesActivo={config?.calificaciones_activo}
                  discountInfoCard={discountInfoCard}
                  has2x1Card={has2x1Card}
                  effDiscount={effDiscount}
                  onOpenDetalle={() => setPlatoDetalle({ id: plato.id, modo: 'normal' })}
                  qtyProps={qtyProps}
                />
              )
            })}
          </div>
        ))}

        {/* Aviso platos no disponibles en pedido (agotados, borrados o fuera de
            horario, según lo ya cargado). Al abrir "Tu pedido" salen solos. */}
        {nombresNoDisponibles.length > 0 && !mostrarPedido && (
          <div style={{ padding: '0 16px 10px' }}>
            {/* Superficie del tema + acento de aviso (antes: crema fijo con texto del
                tema encima, ilegible en Oscuro). */}
            <div style={{
              background: 'var(--theme-surface)',
              border: '1px solid var(--tema-aviso)',
              borderLeft: '3px solid var(--tema-aviso)',
              borderRadius: 'var(--theme-radius-card)',
              padding: '12px',
            }}>
              <div style={{ fontSize: '12px', fontWeight: 500, color: 'var(--tema-aviso)', marginBottom: '4px' }}>Algunos platos ya no están disponibles</div>
              <div style={{ fontSize: '11px', color: 'var(--theme-text-muted)', marginBottom: '8px' }}>{`Se quitarán de tu pedido: ${nombresNoDisponibles.join(', ')}`}</div>
              <div onClick={limpiarNoDisponibles} style={{ fontSize: '12px', color: 'var(--tema-aviso)', fontWeight: 500, cursor: 'pointer' }}>
                Limpiar platos no disponibles →
              </div>
            </div>
          </div>
        )}

        {/* Bandeja flotante */}
        {totalProductos > 0 && !mostrarPedido && !platoAbierto && (
          <BandejaFlotante
            totalProductos={totalProductos}
            itemsPedido={itemsPedido}
            totalPedido={totalPedido}
            onOpen={() => { setMostrarPedido(true); revisarAlAbrir() }}
          />
        )}

        {/* Modal ver pedido */}
        <PedidoModal
          isOpen={mostrarPedido}
          onClose={() => setMostrarPedido(false)}
          itemsPedido={itemsPedido}
          totalPedido={totalPedido}
          nota={nota}
          setNota={setNota}
          onAgregar={agregarAlPedido}
          onQuitar={quitarDelPedido}
          onPedir={pedirPorWhatsApp}
          esQR={esQR}
          qrMesa={qrMesa}
          color={color}
          themeClass={themeClass}
          themeStyle={themeStyle}
          whatsappActivo={!!config?.whatsapp_activo && !!restaurante.whatsapp}
          errorWhatsapp={fallaConfig}
          onReintentarWhatsapp={() => mutateConfig()}
          estadoEnvio={estadoEnvio}
          onEnviarSinConfirmar={enviarSinConfirmar}
          quitados={quitados}
          onEntendido={olvidarQuitados}
        />
        {/* Modal detalle plato (con calificar anidado, ver PlatoDetalleModal) */}
        {platoDetalle && platoAbierto && (
            <PlatoDetalleModal
              plato={platoAbierto}
              modo={platoDetalle.modo}
              cerrado={detalleCerrado ? textoHorario(categoriaDelDetalle) : ''}
              platoDia={platoDia}
              platoGanador={platoGanador}
              esProPublico={esProPublico}
              mostrarFotos={mostrarFotos}
              platoDiaActivo={config?.plato_dia_activo}
              calificacionesActivo={config?.calificaciones_activo}
              platoDiaVisible={!!platoDiaVisible}
              color={color}
              themeClass={themeClass}
              themeStyle={themeStyle}
              restauranteId={restaurante.id}
              restauranteNombre={restaurante.nombre}
              pedido={pedido}
              agregarAlPedido={agregarAlPedido}
              quitarDelPedido={quitarDelPedido}
              effDiscount={effDiscount}
              has2x1={has2x1}
              onClose={() => setPlatoDetalle(null)}
            />
        )}

        {/* Powered by */}
        {!busqueda.trim() && totalProductos === 0 && (
          <div style={{ textAlign: 'center', padding: '20px', fontSize: '11px', color: 'var(--theme-text-subtle)' }}>
            Menú creado con <span style={{ fontWeight: 500 }}>MenuApp</span>
          </div>
        )}
        </>)}
      </div>
    </div>
  )
}