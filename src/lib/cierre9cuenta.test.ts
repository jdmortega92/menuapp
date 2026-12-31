import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest'

// CIERRE 9, parte A: alta sin callejon, destacados y horarios.

const doble = vi.hoisted(() => ({ cliente: null as unknown }))
vi.mock('@/lib/supabase-browser', () => ({ createClient: () => doble.cliente }))
vi.mock('swr', () => ({ default: vi.fn(), mutate: vi.fn(async () => undefined) }))

import { mutate } from 'swr'
import { ERROR_DB, fakeSupabase, type Op } from '@/test/fakeSupabase'
import { fetchCobrosPeriodo } from '@/hooks/data/useCobrosPeriodo'
import { fetchHorarios } from '@/hooks/data/useHorarios'
import { candidatosSlug, crearRestaurante } from './crearRestaurante'
import { guardarDestacado, quitarDestacado } from './destacados'

beforeEach(() => { vi.mocked(mutate).mockClear(); vi.spyOn(console, 'error').mockImplementation(() => {}) })
afterEach(() => { vi.restoreAllMocks() })

const D = { nombre: 'El Sabor', tipo: 'restaurante', tipoDetalle: '', ciudad: 'Cali', whatsapp: '3001234567' }
const choque = (llave: string) => ({
  data: null, error: { code: '23505', message: `duplicate key value violates unique constraint "${llave}"` },
})
const slugs = (ops: Op[]) =>
  ops.filter((o) => o.tabla === 'restaurantes' && o.tipo === 'insert').map((o) => o.valores?.slug as string)

describe('crearRestaurante', () => {
  const montar = (alInsertar: (slug: string) => { data: unknown; error: unknown }) =>
    fakeSupabase((op) => {
      if (op.tabla !== 'restaurantes') return { data: null, error: null }
      return op.tipo === 'insert' ? alInsertar(op.valores?.slug as string) : { data: { id: 'r1' }, error: null }
    })

  it('slug ocupado: -2, -3... y crea la configuracion', async () => {
    const { cliente, ops } = montar((s) => (s === 'el-sabor-3' ? { data: null, error: null } : choque('restaurantes_slug_key')))
    expect(await crearRestaurante(cliente, 'u1', D)).toBe('creado')
    expect(slugs(ops)).toEqual(['el-sabor', 'el-sabor-2', 'el-sabor-3'])
    expect(ops.some((o) => o.tabla === 'config_restaurante' && o.valores?.restaurante_id === 'r1')).toBe(true)
    // La cache "no tiene restaurante" se borra, o el panel lo devolveria.
    expect(mutate).toHaveBeenCalledWith(['restaurante', 'user', 'u1'], undefined, { revalidate: false })
  })
  it('despues de -9, un sufijo al azar', () => {
    const lista = [...candidatosSlug('x', () => 'k3p')]
    expect(lista.slice(0, 3)).toEqual(['x', 'x-2', 'x-3'])
    expect(lista[8]).toBe('x-9')
    expect(lista[9]).toBe('x-k3p')
  })
  it('ya tiene restaurante: no reintenta', async () => {
    const { cliente, ops } = montar(() => choque('restaurantes_usuario_id_key'))
    expect(await crearRestaurante(cliente, 'u1', D)).toBe('ya_tiene')
    expect(slugs(ops)).toHaveLength(1)
  })
  it('otro error: error, sin probar mas slugs', async () => {
    const { cliente, ops } = montar(() => ERROR_DB)
    expect(await crearRestaurante(cliente, 'u1', D)).toBe('error')
    expect(slugs(ops)).toHaveLength(1)
  })
})

describe('destacados', () => {
  const tipos = (ops: Op[]) => ops.map((o) => o.tipo)
  it('hay fila: la actualiza, nunca borra primero', async () => {
    const { cliente, ops } = fakeSupabase(() => ({ data: [{ id: 'a' }], error: null }))
    expect(await guardarDestacado(cliente, 'plato_del_dia', 'r1', { plato_id: 'p' })).toBe(true)
    expect(tipos(ops)).toEqual(['update'])
  })
  it('no hay fila: la crea', async () => {
    const { cliente, ops } = fakeSupabase((op) => ({ data: op.tipo === 'insert' ? [{ id: 'a' }] : [], error: null }))
    expect(await guardarDestacado(cliente, 'plato_ganador', 'r1', { plato_id: 'p' })).toBe(true)
    expect(tipos(ops)).toEqual(['update', 'delete', 'insert'])
  })
  it('sesion vencida o red caida: false', async () => {
    const vencida = fakeSupabase((op) => (op.tipo === 'insert' ? ERROR_DB : { data: [], error: null }))
    expect(await guardarDestacado(vencida.cliente, 'plato_del_dia', 'r1', {})).toBe(false)
    expect(await guardarDestacado(fakeSupabase(() => ERROR_DB).cliente, 'plato_del_dia', 'r1', {})).toBe(false)
    expect(await quitarDestacado(fakeSupabase(() => ({ data: [], error: null })).cliente, 'plato_del_dia', 'r1')).toBe(false)
  })
})

it.each([['horarios', fetchHorarios], ['cobros del periodo', fetchCobrosPeriodo]])(
  '%s: un error de lectura lanza; vacio es vacio',
  async (_n, leer) => {
    doble.cliente = fakeSupabase(() => ERROR_DB).cliente
    await expect(leer('r1')).rejects.toBeTruthy()
    doble.cliente = fakeSupabase(() => ({ data: [], error: null })).cliente
    expect(await leer('r1')).toEqual([])
  }
)
