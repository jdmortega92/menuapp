import { createElement, type ComponentProps, type ComponentType } from 'react'
import { renderToString } from 'react-dom/server'
import { beforeEach, describe, expect, it, vi } from 'vitest'

// REGLA (CIERRE 8b): en el menú público, un texto que cambia es UNA sola cadena e
// hijo único de su elemento. Con dos textos hermanos, la página traducida por Chrome
// se cae al actualizar. React los separa con <!-- --> al pintar en el servidor: si
// esa marca aparece, hay textos hermanos.
//
// renderToString no corre efectos ni toques. Lo que vive en useState (reseñas ya
// cargadas, "¡Gracias!", la búsqueda) se fuerza con `estado`, en el orden en que el
// componente declara sus useState. Cada caso busca además un texto de SU estado: si
// alguien cambia ese orden, el caso falla en vez de probar otra cosa.
const { forzado, datos } = vi.hoisted(() => ({ forzado: [] as unknown[], datos: {} as Record<string, any> }))
vi.mock('react', async (original) => {
  const React = await original<typeof import('react')>()
  const useState = (inicial: any) => {
    const [valor, poner] = React.useState(inicial)
    const pisa = forzado.length > 0 ? forzado.shift() : undefined
    return [pisa === undefined ? valor : pisa, poner]
  }
  return { ...React, useState }
})
vi.mock('next/navigation', () => ({
  useParams: () => ({ slug: 'casa' }), useSearchParams: () => new URLSearchParams(datos.url), useRouter: () => ({}),
}))
const swr = (clave: string) => ({ data: datos[clave], isLoading: false, error: datos[`error_${clave}`], mutate: async () => {} })
vi.mock('@/hooks/data/useRestauranteBySlug', () => ({ useRestauranteBySlug: () => swr('restaurante') }))
vi.mock('@/hooks/data/useCategoriasYPlatos', () => ({ useCategoriasYPlatos: () => swr('cyp') }))
vi.mock('@/hooks/data/useCalificacionesAggregate', () => ({ useCalificacionesAggregate: () => swr('calif') }))
vi.mock('@/hooks/data/usePlatoDelDia', () => ({ usePlatoDelDia: () => swr('dia') }))
vi.mock('@/hooks/data/useCombos', () => ({ useCombos: () => swr('combos') }))
vi.mock('@/hooks/data/usePromos', () => ({ usePromos: () => swr('promos') }))
vi.mock('@/hooks/data/usePlatoGanador', () => ({ usePlatoGanador: () => swr('ganador') }))
vi.mock('@/hooks/data/useConfigRestaurante', () => ({ useConfigRestaurante: () => swr('config') }))
vi.mock('@/hooks/data/useHorarios', () => ({ useHorarios: () => swr('horarios') }))

import MenuPublicoPage from './MenuPublico'
// renderToString pinta como el servidor, que no sabe la hora (CIERRE 10). Aquí se
// revisa el menú ya en el navegador; copiaEnPantalla.test.ts revisa el del servidor.
vi.mock('@/hooks/useAhora', () => ({ useAhora: () => new Date() }))
import AvisoQuitados from './AvisoQuitados'
import BandejaFlotante from './BandejaFlotante'
import CalificarModal from './CalificarModal'
import ComboDetalleModal from './ComboDetalleModal'
import PedidoModal from './PedidoModal'
import PlatoCard from './PlatoCard'
import PlatoDetalleModal from './PlatoDetalleModal'
import PlatoDiaHero from './PlatoDiaHero'
import PlatoGanadorHero from './PlatoGanadorHero'
import QtyControl from './QtyControl'
import RestaurantLanding from './RestaurantLanding'

const nada = () => {}
const color = '#E85D24'
const tema = { color, themeClass: 'theme-claro', themeStyle: {} }
const variantes = [{ id: 'v1', nombre: 'Grande', precio: 20000 }, { id: 'v2', nombre: 'Chica', precio: 15000 }]
const plato = { id: 'p', nombre: 'Ajiaco', descripcion: 'Con pollo', precio: 18000, disponible: true, resenas: 3, estrellas: 4.5, variantes: [] as any[], foto_url: null }
const conVariantes = { ...plato, variantes }
const dia = { id: 'p', nombre: 'Ajiaco', descripcion: 'Con pollo', precio: 18000, precioEspecial: 12000, horaInicio: '11:00:00', horaFin: '15:00:00' }
const diaConVariante = { ...dia, varianteId: 'v1', variante: variantes[0] }
const qtyProps = () => ({ count: 2, onAdd: nada, onRemove: nada, color })

/** Pinta y exige que no haya textos hermanos y que se vea `debeVerse`. */
function revisar<C extends ComponentType<any>>(componente: C, props: ComponentProps<C>, debeVerse: string, estado: unknown[] = []) {
  forzado.length = 0
  forzado.push(...estado)
  const html = renderToString(createElement(componente, props))
  forzado.length = 0
  expect(html).toContain(debeVerse)
  // 40 caracteres a cada lado: el fallo dice cuáles textos son.
  expect(html.match(/.{0,40}<!-- -->.{0,40}/g)).toBeNull()
  return html
}

beforeEach(() => { vi.spyOn(console, 'error').mockImplementation(nada) })

it('la prueba detecta textos hermanos', () => {
  const Malo = ({ n }: { n: number }) => createElement('span', null, n, ' productos')
  expect(() => revisar(Malo, { n: 2 }, 'productos')).toThrow()
})

describe('piezas sueltas', () => {
  it('QtyControl', () => {
    revisar(QtyControl, qtyProps(), 'Quitar uno')
    revisar(QtyControl, { ...qtyProps(), count: 0 }, 'Agregar uno')
  })
  it.each([true, false])('AvisoQuitados, alEnviar=%s', (alEnviar) => {
    revisar(AvisoQuitados, { nombres: ['Ajiaco', 'Jugo'], alEnviar, onEntendido: nada }, 'Ajiaco, Jugo')
  })
  it('BandejaFlotante: uno, dos con variante, y más de dos', () => {
    const items = [{ plato, cantidad: 1 }, { plato, variante: variantes[0], cantidad: 2 }, { plato, cantidad: 3 }]
    revisar(BandejaFlotante, { totalProductos: 1, itemsPedido: items.slice(0, 1), totalPedido: 18000, onOpen: nada }, '1 producto')
    revisar(BandejaFlotante, { totalProductos: 3, itemsPedido: items.slice(0, 2), totalPedido: 58000, onOpen: nada }, 'Grande')
    revisar(BandejaFlotante, { totalProductos: 6, itemsPedido: items, totalPedido: 90000, onOpen: nada }, 'y 1 más')
  })
})

describe('PlatoCard', () => {
  const base = {
    plato, esEstePlatoElDia: false, platoDia: null, color, mostrarFotos: false, calificacionesActivo: true,
    discountInfoCard: () => ({ min: 0, max: 0, applies: false }), has2x1Card: () => false, effDiscount: () => 0,
    onOpenDetalle: nada, qtyProps,
  }
  const descuento = { discountInfoCard: () => ({ min: 10, max: 20, applies: true }), effDiscount: () => 20 }
  it.each<[string, Partial<ComponentProps<typeof PlatoCard>>, string]>([
    ['normal', {}, '(3)'],
    ['agotado', { plato: { ...plato, disponible: false } }, 'Agotado'],
    ['con variantes', { plato: conVariantes }, 'desde '],
    ['con descuento', descuento, 'hasta 20% OFF'],
    ['con descuento y variantes', { ...descuento, plato: conVariantes }, 'hasta 20% OFF'],
    ['con 2x1', { has2x1Card: () => true, plato: conVariantes }, 'Lleva 2, paga 1'],
    ['con ofertas mezcladas', { ...descuento, has2x1Card: () => true, plato: conVariantes }, 'Ofertas'],
    ['del día', { esEstePlatoElDia: true, platoDia: dia }, 'Plato del día'],
    ['del día con variantes', { esEstePlatoElDia: true, platoDia: dia, plato: conVariantes }, 'Plato del día'],
    ['del día con una variante fija', { esEstePlatoElDia: true, platoDia: diaConVariante, plato: conVariantes }, 'Ajiaco · Grande'],
  ])('%s', (_, extra, debeVerse) => { revisar(PlatoCard, { ...base, ...extra }, debeVerse) })
  it('cerrado: se lee, sin botones para pedir', () => {
    expect(revisar(PlatoCard, { ...base, cerrado: true }, 'Ajiaco')).not.toContain('uno"')
  })
})

describe('destacados', () => {
  it.each([['simple', dia, plato, 'PLATO DEL DÍA'], ['con variantes', dia, conVariantes, 'desde '], ['variante fija', diaConVariante, conVariantes, 'Ajiaco · Grande']])(
    'PlatoDiaHero %s', (_, platoDia, p, debeVerse) => {
      revisar(PlatoDiaHero, { platoDia, todosLosPlatos: [p], color, onOpenDetalle: nada, qtyProps }, debeVerse)
    })
  const ganador = { ...dia, titulo: 'El favorito', descripcionEspecial: 'De la abuela' }
  it.each([
    ['simple', ganador, plato, 'EL FAVORITO'], ['sin título', { ...ganador, titulo: null }, conVariantes, 'RECOMENDADO DEL CHEF'],
    ['variante fija', { ...ganador, varianteId: 'v1', variante: variantes[0] }, conVariantes, 'Ajiaco · Grande'],
  ])('PlatoGanadorHero %s', (_, platoGanador, p, debeVerse) => {
    revisar(PlatoGanadorHero, { platoGanador, todosLosPlatos: [p], esBasicoPublico: true, onOpenDetalle: nada, qtyProps }, debeVerse)
  })
})

describe('ComboDetalleModal', () => {
  const combo = { id: 'c', nombre: 'Para dos', descripcion: 'Con bebida', precio: 30000, precioIndividual: 36000, platosIds: ['p'] }
  const base = { ...tema, combo, categorias: [{ platos: [plato] }], esBasicoPublico: true, onAgregar: nada, onClose: nada }
  it('con y sin el detalle de los platos', () => {
    revisar(ComboDetalleModal, base, 'Incluye 1 platos')
    revisar(ComboDetalleModal, { ...base, combo: { ...combo, comboPlatosEnriquecidos: [{ plato_id: 'p', nombre: 'Ajiaco', varianteNombre: 'Grande', precioEfectivo: 20000 }] } }, 'Ajiaco (Grande)')
  })
})

describe('PedidoModal', () => {
  const items = [
    { plato, cantidad: 1, cartKey: 'a' }, { plato, variante: variantes[0], cantidad: 2, cartKey: 'b' },
    { plato, cantidad: 2, cartKey: 'c', promo: { precioUnitario: 18000, etiqueta: '2x1', dosPorUno: true } },
  ]
  const base: ComponentProps<typeof PedidoModal> = {
    ...tema, isOpen: true, onClose: nada, itemsPedido: items, totalPedido: 76000, nota: '', setNota: nada, onAgregar: nada, onQuitar: nada,
    onPedir: nada, esQR: false, qrMesa: null, whatsappActivo: true, errorWhatsapp: false, onReintentarWhatsapp: async () => {},
    estadoEnvio: 'listo', onEnviarSinConfirmar: nada, quitados: { nombres: [], alEnviar: false }, onEntendido: nada,
  }
  it.each<[string, Partial<ComponentProps<typeof PedidoModal>>, string]>([
    ['WhatsApp', {}, 'Pedir por WhatsApp'],
    ['2x1 con una unidad', { itemsPedido: [{ ...items[2], cantidad: 1 }] }, 'Agrega otro y llevas 2 por el precio de 1'],
    ['revisando', { estadoEnvio: 'revisando' }, 'Confirmando disponibilidad'],
    ['sin confirmar', { estadoEnvio: 'sin-confirmar' }, 'Enviar de todos modos'],
    ['falló la configuración', { errorWhatsapp: true }, 'No pudimos cargar el WhatsApp'],
    ['en caja', { whatsappActivo: false }, 'Muestra este resumen en caja'],
    ['QR con mesa', { esQR: true, qrMesa: 'mesa4' }, 'Mesa 4 · '],
    ['con quitados', { quitados: { nombres: ['Jugo'], alEnviar: true } }, 'Revisa el nuevo total'],
    ['cambiaron los precios al enviar', { quitados: { nombres: [], alEnviar: true, precios: true } }, 'Los precios cambiaron'],
    ['cambiaron los precios y salió algo', { quitados: { nombres: ['Jugo'], alEnviar: false, precios: true } }, 'Los precios cambiaron'],
    ['QR sin poder leer los precios', { esQR: true, estadoEnvio: 'sin-revisar' }, 'Pregunta el total antes de pagar'],
    ['caja sin poder leer los precios', { whatsappActivo: false, estadoEnvio: 'sin-revisar' }, 'Pregunta el total antes de pagar'],
    ['vacío', { itemsPedido: [], quitados: { nombres: ['Jugo'], alEnviar: false } }, 'Ya no queda nada disponible'],
  ])('%s', (_, extra, debeVerse) => { revisar(PedidoModal, { ...base, ...extra }, debeVerse) })
})

describe('PlatoDetalleModal', () => {
  const base: ComponentProps<typeof PlatoDetalleModal> = {
    ...tema, plato, modo: 'normal', cerrado: '', platoDia: null, platoGanador: null, esProPublico: true, mostrarFotos: true, platoDiaActivo: true,
    calificacionesActivo: true, platoDiaVisible: true, restauranteId: 'r', restauranteNombre: 'Casa', pedido: { p: 2 },
    agregarAlPedido: nada, quitarDelPedido: nada, effDiscount: () => 0, has2x1: () => false, onClose: nada,
  }
  const resenas = [1, 2, 3, 4].map(n => ({ id: `${n}`, estrellas: n, tags: ['fresco', 'rapido'], comentario: 'Rico', created_at: '2026-08-05T12:00:00Z' }))
  // useState: variante, reseñas, total, ver todas, calificar
  it.each<[string, Partial<ComponentProps<typeof PlatoDetalleModal>>, string, unknown[]]>([
    ['normal', {}, 'Aún no hay reseñas', []],
    ['cerrado', { cerrado: 'Se puede pedir de 11:00 a.m. a 3:00 p.m.' }, 'Se puede pedir de', []],
    ['variantes', { plato: conVariantes }, 'Elige una opción', ['v1']],
    ['variantes con descuento', { plato: conVariantes, effDiscount: () => 20 }, '20% OFF', ['v1']],
    ['variantes con 2x1', { plato: conVariantes, has2x1: () => true }, 'Lleva 2, paga 1', ['v1']],
    ['descuento', { effDiscount: () => 20 }, '20% OFF', []],
    ['2x1', { has2x1: () => true }, ' · 2x1', []],
    ['del día', { modo: 'platoDia', platoDia: dia }, 'Plato del día', []],
    ['del día con variante fija', { modo: 'platoDia', platoDia: diaConVariante, plato: conVariantes }, 'Plato del día', ['v1']],
    ['del día con otra variante elegida', { modo: 'platoDia', platoDia: diaConVariante, plato: conVariantes }, 'Agregar $15.000', ['v2']],
    ['ganador', { modo: 'ganador', platoGanador: dia, pedido: { 'p___ganador': 1 } }, 'Agregar $18.000', []],
    ['reseñas', {}, 'Reseñas (80)', [undefined, resenas, 80, false]],
    ['todas las reseñas', {}, 'Ver menos reseñas', [undefined, resenas, 80, true]],
    ['calificando', {}, '¿Qué te pareció?', [undefined, resenas, 80, false, 'p']],
  ])('%s', (_, extra, debeVerse, estado) => { revisar(PlatoDetalleModal, { ...base, ...extra }, debeVerse, estado) })
})

describe('CalificarModal', () => {
  const props = { ...tema, plato, mostrarFotos: false, restauranteId: 'r', restauranteNombre: 'Casa', onClose: nada, onResenaCreada: nada }
  // useState: estrellas, etiquetas, comentario, enviada, enviando, fallo
  it.each<[string, string, unknown[]]>([
    ['al abrir', '0/200', []],
    ['llena', 'Muy bueno', [4, ['fresco'], 'Rico']],
    ['enviando', 'Enviando...', [4, ['fresco'], 'Rico', false, true]],
    ['no se guardó: sigue lo escrito', '4/200', [4, ['fresco'], 'Rico', false, false, true]],
    ['no se guardó: lo dice', 'No pudimos guardar tu calificación', [4, ['fresco'], 'Rico', false, false, true]],
    ['guardada', '¡Gracias!', [4, ['fresco'], 'Rico', true]],
  ])('%s', (_, debeVerse, estado) => { revisar(CalificarModal, props, debeVerse, estado) })
})

const horarios = ['Lunes', 'Martes', 'Miércoles', 'Jueves', 'Viernes', 'Sábado', 'Domingo']
  .map(d => ({ dia: d, hora_apertura: '00:00:00', hora_cierre: '23:59:00', cerrado: d === 'Domingo' }))
const restaurante = {
  id: 'r', slug: 'casa', nombre: 'Casa', tipo: 'restaurante', tipo_detalle: null, ciudad: 'Bogotá', direccion: 'Calle 1', descripcion: 'Comida casera',
  whatsapp: '3000000000', logo_url: null, banner_url: null, color_principal: color, tema: 'claro', plan: 'pro', fue_pago: true, en_gracia: false,
}

describe('RestaurantLanding', () => {
  const base = { restaurante, horariosRest: horarios, esBasicoPublico: true, color, whatsappActivo: true, onVerMenu: nada }
  it.each([
    ['abierto', { abierto: true, detalle: 'Cierra a las 9:00 p.m.' }, 'Abierto'],
    ['cerrado', { abierto: false, detalle: 'Abre el lunes a las 8:00 a.m.' }, 'Abre el lunes'],
  ])('%s', (_, estado, debeVerse) => { revisar(RestaurantLanding, { ...base, estado }, debeVerse) })
  it('sin dirección: tampoco sale el título "Ubicación"', () => {
    expect(revisar(RestaurantLanding, { ...base, estado: null }, 'Calle 1')).toContain('Ubicación')
    expect(revisar(RestaurantLanding, { ...base, restaurante: { ...restaurante, direccion: null }, estado: null }, 'Bogotá')).not.toContain('Ubicación')
  })
  it('sin horarios: no dice nada de abierto o cerrado', () => {
    expect(revisar(RestaurantLanding, { ...base, horariosRest: [], estado: null }, 'Bogotá')).not.toMatch(/Abierto|Cerrado/)
  })
})

describe('la página del menú', () => {
  const cat = (id: string, extra: object = {}) => ({ id, nombre: `Categoría ${id}`, orden: 0, hora_inicio: null, hora_fin: null, ...extra })
  const filas = [{ ...plato, categoria_id: 'a' }, { ...conVariantes, id: 'q', nombre: 'Arepa', categoria_id: 'b' }]
  const combo = {
    id: 'c', nombre: 'Para dos', precio: 30000, precioIndividual: 36000, platos: ['Ajiaco'], platosIds: ['p'], dias: null, horario_inicio: null, horario_fin: null,
    comboPlatos: [{ plato_id: 'p', variante_id: null, nombre: 'Ajiaco', precioBase: 18000 }],
  }
  beforeEach(() => {
    for (const k of Object.keys(datos)) delete datos[k]
    Object.assign(datos, {
      url: 'qr=mesa1', restaurante, cyp: { categorias: [cat('a'), cat('b')], platos: filas }, calif: { p: { promedio: 4.5, count: 3 } },
      dia: null, combos: [combo], promos: [], ganador: null, horarios,
      config: { whatsapp_activo: true, combos_activo: true, promos_activo: true, plato_dia_activo: true, plato_ganador_activo: true, calificaciones_activo: true, sorprendeme_activo: true, sorprendeme_categorias: ['a', 'b'] },
    })
  })
  const pagina = (debeVerse: string, estado: unknown[] = []) => revisar(MenuPublicoPage, {}, debeVerse, estado)
  // useState de la página: búsqueda, dropdown, pedido abierto, sorpresa, menú, detalle, tick, combos, combo abierto.
  // Los del carrito (useCart) y sorpresaPlatos van después.
  const carrito = (pedido: object, nombres: object) => [pedido, {}, nombres, '', { nombres: [], alEnviar: false }, 'listo']
  const u = undefined

  it('presentación', () => { datos.url = ''; pagina('Pedidos por WhatsApp') })
  it('menú, con abierto o cerrado en el encabezado', () => { pagina('● ') })
  it('buscando: el contador en singular y en plural', () => {
    pagina('>1 resultado<', ['ajiaco'])
    pagina('>2 resultados<', ['con pollo'])
    pagina('>0 resultados<', ['sushi'])
  })
  it.each(['gratis', 'basico', 'pro'])('plan %s: una categoría sin platos no muestra su título', (plan) => {
    datos.restaurante = { ...restaurante, plan }
    datos.cyp = { categorias: [cat('a'), cat('vacia')], platos: filas.slice(0, 1) }
    // Con el desplegable abierto: tampoco sale ahí.
    expect(pagina('Categoría a', [u, 'open'])).not.toContain('Categoría vacia')
  })
  it('lista de categorías abierta', () => { pagina('Categoría a', [u, 'open']) })
  it('combos', () => { pagina('Ver detalles', [u, u, u, u, u, u, u, true]) })
  it('Sorpréndeme con resultado', () => {
    pagina('Tu combinación', [u, u, u, true, u, u, u, u, u, ...carrito({}, {}), filas])
  })
  it.each([
    ['simple', dia, 0, 'Plato del día'], ['con variantes', { ...dia, id: 'q', nombre: 'Arepa' }, 1, 'Plato del día'],
    ['variante fija', { ...diaConVariante, id: 'q', nombre: 'Arepa' }, 1, 'Plato del día'],
  ])('Sorpréndeme con el plato del día: %s', (_, platoDia, i, debeVerse) => {
    datos.dia = { ...platoDia, horaInicio: null, horaFin: null }
    pagina(debeVerse, [u, u, u, true, u, u, u, u, u, ...carrito({}, {}), [filas[i]]])
  })
  it('combo con días', () => {
    datos.combos = [{ ...combo, dias: ['lun', 'mar', 'mie', 'jue', 'vie', 'sab', 'dom'], horario_inicio: '00:00:00', horario_fin: '23:59:00' }]
    pagina('11:59 p.m.', [u, u, u, u, u, u, u, true])
  })
  it('todo cerrado por horario', () => {
    datos.cyp.categorias = [cat('a', { hora_inicio: '03:00:00', hora_fin: '03:00:00' })]
    datos.cyp.platos = filas.slice(0, 1)
    vi.useFakeTimers({ now: new Date(2026, 7, 5, 12, 0) })
    try { pagina('Se puede pedir de') } finally { vi.useRealTimers() }
  })
  it('pedido con algo que ya no está', () => {
    pagina('Se quitarán de tu pedido: Jugo', [u, u, u, u, u, u, u, u, u, ...carrito({ p: 1, z: 2 }, { p: 'Ajiaco', z: 'Jugo' })])
  })
  it('faltan las ofertas', () => { datos.promos = undefined; datos.error_promos = new Error('red'); pagina('No pudimos cargar las promociones') })
  it('no cargó, o no existe', () => {
    datos.cyp = undefined; datos.error_cyp = new Error('red'); pagina('No pudimos cargar el menú')
    datos.restaurante = null; datos.error_cyp = undefined; pagina('Restaurante no encontrado')
  })
})
