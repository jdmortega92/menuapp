import { createElement } from 'react'
import { renderToString } from 'react-dom/server'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'

// Lo que pinta el servidor con la copia (CIERRE 10), con los hooks y SWR de verdad.
const m = vi.hoisted(() => ({ url: '', crear: vi.fn(() => { throw new Error('el servidor no consulta la base al pintar') }) }))
vi.mock('next/navigation', () => ({ useParams: () => ({ slug: 'casa' }), useSearchParams: () => new URLSearchParams(m.url) }))
vi.mock('@/lib/supabase-browser', () => ({ createClient: m.crear }))

import MenuConCopia, { copiaPorClave } from './MenuConCopia'
import type { DatosMenu } from '@/lib/lecturasMenu'

const cat = (id: string, extra: object = {}) => ({ id, nombre: `Categoría ${id}`, orden: 0, hora_inicio: null, hora_fin: null, ...extra })
const plato = (id: string, categoria_id: string, precio = 18000) => ({ id, nombre: `Plato ${id}`, categoria_id, precio, disponible: true, variantes: [] })
const copia = (extra: object = {}): DatosMenu => ({
  restaurante: { id: 'r', slug: 'casa', nombre: 'Casa', tipo: 'restaurante', ciudad: 'Bogotá', plan: 'pro', color_principal: '#E85D24', tema: 'claro', fue_pago: true, en_gracia: false },
  cyp: { categorias: [cat('a'), cat('almuerzos', { hora_inicio: '11:00:00', hora_fin: '15:00:00' })], platos: [plato('p', 'a'), plato('q', 'almuerzos')] },
  calif: {}, combos: [], ganador: null,
  platoDia: { id: 'p', nombre: 'Plato p', precio: 18000, precioEspecial: 9999, horaInicio: '11:00', horaFin: '15:00', varianteId: null, variante: null, descripcion: null },
  promos: [{ id: 'x', tipo: 'descuento', valor: 50, nombre: 'Miércoles', dias: ['mie'], platosIds: ['p'], platos: [], promoPlatos: [{ plato_id: 'p', variante_id: null }] }],
  config: { whatsapp_activo: true, plato_dia_activo: true, promos_activo: true },
  horarios: [{ dia: 'Miércoles', hora_apertura: '08:00:00', hora_cierre: '20:00:00', cerrado: false }],
  ...extra,
}) as any
const pintar = (c: DatosMenu | null, slug = 'casa') => renderToString(createElement(MenuConCopia, { slug, copia: c }))

beforeEach(() => { m.url = 'qr=mesa1'; m.crear.mockClear(); vi.useFakeTimers() })
afterEach(() => { vi.useRealTimers() })

describe('el HTML del servidor', () => {
  it('trae los platos, sin tocar la base ni contar una visita', () => {
    const html = pintar(copia())
    expect(html).toContain('Plato p')
    expect(html).toContain('$18.000')
    expect(html).not.toContain('Cargando')
    expect(m.crear).not.toHaveBeenCalled()
  })
  it('sin textos hermanos (traductor)', () => {
    expect(pintar(copia())).not.toContain('<!-- -->')
    m.url = ''
    expect(pintar(copia())).not.toContain('<!-- -->')
  })
  it('es idéntico a cualquier hora y día: no hay error de hidratación por el reloj', () => {
    const horas = [new Date(2026, 0, 14, 12), new Date(2026, 0, 14, 22), new Date(2026, 0, 18, 4)]
    for (const url of ['qr=mesa1', '']) {
      m.url = url
      expect(new Set(horas.map(h => { vi.setSystemTime(h); return pintar(copia()) })).size).toBe(1)
    }
  })
  it('no afirma lo que depende de la hora', () => {
    vi.setSystemTime(new Date(2026, 0, 14, 12)) // miércoles a mediodía: todo aplicaría
    const html = pintar(copia())
    expect(html).not.toMatch(/● |Abierto|Cerrado/)
    expect(html).not.toContain('PLATO DEL DÍA')
    expect(html).not.toContain('9.999')
    expect(html).not.toContain('OFF')
    // La categoría con horario se lee con su horario, y no se puede pedir.
    expect(html).toContain('Se puede pedir de 11:00 a.m. a 3:00 p.m.')
    expect(html.match(/aria-label="Agregar uno"/g)).toHaveLength(1)
  })
  it('fotos: banner y primeros 4 platos ya, las demás al acercarse (CIERRE 10b)', () => {
    const c = copia()
    const platos = [1, 2, 3, 4, 5, 6].map(n => ({ ...plato(`f${n}`, 'a'), foto_url: `https://x.test/f${n}.jpg` }))
    const html = pintar({ ...c, restaurante: { ...c.restaurante, banner_url: 'https://x.test/banner.jpg' }, cyp: { ...c.cyp, platos } } as any)
    const banner = html.match(/<link rel="preload"[^>]*banner\.jpg[^>]*>/)?.[0]
    expect(banner).toContain('as="image"')
    expect(banner).toContain('fetchPriority="high"')
    const fotos = [...html.matchAll(/<img loading="(\w+)"[^>]*width="64" height="64"[^>]*src="https:\/\/x\.test\/(f\d)/g)].map(m => `${m[2]} ${m[1]}`)
    expect(fotos).toEqual(['f1 eager', 'f2 eager', 'f3 eager', 'f4 eager', 'f5 lazy', 'f6 lazy'])
  })
  it('sin copia: "Cargando", como siempre', () => {
    expect(pintar(null)).toContain('Cargando menú...')
  })
  it('la copia de otro slug no se muestra', () => {
    expect(pintar(copia(), 'otro')).toContain('Cargando menú...')
  })
  it('un nombre con HTML sale escapado', () => {
    const c = copia()
    const html = pintar({ ...c, restaurante: { ...c.restaurante, nombre: '<script>alert(1)</script>' } })
    expect(html).not.toContain('<script>')
  })
  it('las claves llevan el id del restaurante', () => {
    expect(Object.keys(copiaPorClave('casa', copia())).filter(k => !k.includes('"r"') && !k.includes('"casa"'))).toEqual([])
  })
})
