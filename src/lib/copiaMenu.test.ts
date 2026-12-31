import { beforeEach, describe, expect, it, vi } from 'vitest'
import { fakeSupabase, ERROR_DB, type Respuesta } from '@/test/fakeSupabase'

// unstable_cache de mentira con las DOS reglas de Next de las que depende la copia: si la
// función lanza no se guarda nada, y con una copia vieja se entrega esa mientras se
// refresca (y si el refresco lanza, la vieja se queda).
const m = vi.hoisted(() => ({
  guardado: new Map<string, unknown>(), vieja: false, opciones: null as any, despues: [] as (() => Promise<void>)[],
  revalidateTag: vi.fn(), crear: vi.fn(), cliente: null as any,
}))
vi.mock('next/cache', () => ({
  revalidateTag: m.revalidateTag,
  unstable_cache: (fn: () => Promise<unknown>, llave: string[], opciones: any) => async () => {
    m.opciones = opciones
    const k = llave.join()
    const leer = async () => { const v = JSON.parse(JSON.stringify(await fn())); m.guardado.set(k, v); return v }
    if (!m.guardado.has(k)) return leer()
    const previa = m.guardado.get(k)
    if (m.vieja) leer().catch(() => {})
    return previa
  },
}))
vi.mock('next/server', () => ({ after: (f: () => Promise<void>) => { m.despues.push(f) } }))
vi.mock('@supabase/supabase-js', () => ({ createClient: (...a: unknown[]) => { m.crear(...a); return m.cliente } }))

import { obtenerCopiaMenu, soltarCopiaMenu } from './copiaMenu'

const REST = { id: 'r1', slug: 'casa', nombre: 'Casa', plan: 'pro' }
let respuestas: Record<string, Respuesta>
const TABLAS = ['categorias', 'platos', 'calificaciones', 'combos', 'promos', 'horarios']
beforeEach(() => {
  m.guardado.clear(); m.vieja = false; m.despues.length = 0; m.revalidateTag.mockReset(); m.crear.mockClear()
  vi.spyOn(console, 'error').mockImplementation(() => {})
  vi.stubEnv('NEXT_PUBLIC_SUPABASE_URL', 'https://x.test'); vi.stubEnv('NEXT_PUBLIC_SUPABASE_ANON_KEY', 'anonima')
  respuestas = { menu_publico_por_slug: { data: REST, error: null } }
  for (const t of TABLAS) respuestas[t] = { data: [], error: null }
  m.cliente = fakeSupabase((op) => respuestas[op.tabla], undefined, { rpcTabla: true }).cliente
})
const correrDespues = async () => { for (const f of m.despues.splice(0)) await f() }

describe('obtenerCopiaMenu', () => {
  it('guarda el menú completo 60 segundos, con la llave anónima y sin sesión', async () => {
    const copia = await obtenerCopiaMenu('casa')
    expect(copia).toMatchObject({ restaurante: REST, cyp: { categorias: [], platos: [] }, platoDia: null, ganador: null, config: null })
    expect(m.opciones).toEqual({ revalidate: 60, tags: ['menu-publico:casa'] })
    expect(m.guardado.size).toBe(1)
    expect(m.crear.mock.calls[0].slice(0, 2)).toEqual(['https://x.test', 'anonima'])
    expect(m.crear.mock.calls[0][2].auth.persistSession).toBe(false)
  })
  it.each(['menu_publico_por_slug', ...TABLAS, 'plato_del_dia', 'plato_ganador', 'config_restaurante'])(
    'si falla %s no guarda nada, ni a medias', async (tabla) => {
      respuestas[tabla] = ERROR_DB
      expect(await obtenerCopiaMenu('casa')).toBeNull()
      expect(m.guardado.size).toBe(0)
    })
  it('"no existe" no se guarda: el que se registra abre su menú enseguida', async () => {
    respuestas.menu_publico_por_slug = { data: null, error: null }
    expect(await obtenerCopiaMenu('casa')).toBeNull()
    expect(m.guardado.size).toBe(0)
    respuestas.menu_publico_por_slug = { data: REST, error: null }
    expect((await obtenerCopiaMenu('casa'))?.restaurante.nombre).toBe('Casa')
  })
  it('un refresco fallido conserva la copia vieja y no la suelta', async () => {
    await obtenerCopiaMenu('casa')
    m.vieja = true
    respuestas.platos = ERROR_DB
    expect((await obtenerCopiaMenu('casa'))?.restaurante.id).toBe('r1')
    await correrDespues()
    expect(m.guardado.size).toBe(1)
    expect(m.revalidateTag).not.toHaveBeenCalled()
  })
  it('si el refresco dice que ya no existe, suelta la copia', async () => {
    await obtenerCopiaMenu('casa')
    m.vieja = true
    respuestas.menu_publico_por_slug = { data: null, error: null }
    await obtenerCopiaMenu('casa')
    await correrDespues()
    expect(m.revalidateTag).toHaveBeenCalledWith('menu-publico:casa', { expire: 0 })
  })
  it('un enlace que no puede ser un menú no llega a la base', async () => {
    for (const s of ['wp-login.php', 'Casa', 'a%20b', '']) expect(await obtenerCopiaMenu(s)).toBeNull()
    expect(m.crear).not.toHaveBeenCalled()
  })
})

describe('soltarCopiaMenu', () => {
  it('vence YA, y un fallo no tumba a quien la llama', () => {
    soltarCopiaMenu('casa')
    expect(m.revalidateTag).toHaveBeenCalledWith('menu-publico:casa', { expire: 0 })
    m.revalidateTag.mockImplementation(() => { throw new Error('sin contexto') })
    expect(() => soltarCopiaMenu('casa')).not.toThrow()
  })
  it('sin slug no hace nada', () => {
    soltarCopiaMenu(undefined)
    expect(m.revalidateTag).not.toHaveBeenCalled()
  })
})
