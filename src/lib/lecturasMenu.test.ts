import { describe, it, expect, vi, beforeEach } from 'vitest'

// Las lecturas del menú distinguen "falló" de "no hay" (CIERRE 7b): lanzan si la
// base responde error, y solo devuelven null / lista vacía si la consulta salió bien.
const respuestas: Record<string, { data: any; error: any }> = {}
vi.mock('@/lib/supabase-browser', () => {
  const leer = (nombre: string) => {
    const q: any = {
      select: () => q, eq: () => q, order: () => q, maybeSingle: () => q,
      then: (ok: any, mal: any) => Promise.resolve(respuestas[nombre]).then(ok, mal),
    }
    return q
  }
  return { createClient: () => ({ from: leer, rpc: leer }) }
})

import { fetchRestauranteBySlug } from '@/hooks/data/useRestauranteBySlug'
import { fetchCategoriasYPlatos } from '@/hooks/data/useCategoriasYPlatos'
import { fetchPromosAdmin, fetchPromosPublic } from '@/hooks/data/usePromos'
import { fetchCombosAdmin, fetchCombosPublic } from '@/hooks/data/useCombos'
import { fetchConfigRestaurante } from '@/hooks/data/useConfigRestaurante'

const ERROR = { message: 'TypeError: Failed to fetch' }
beforeEach(() => {
  for (const t of ['categorias', 'platos', 'promos', 'combos']) respuestas[t] = { data: [], error: null }
  for (const t of ['menu_publico_por_slug', 'config_restaurante']) respuestas[t] = { data: null, error: null }
})

describe('un fallo lanza, no se disfraza de vacío', () => {
  it.each<[string, string, (id: string) => Promise<unknown>]>([
    ['restaurante', 'menu_publico_por_slug',fetchRestauranteBySlug],
    ['categorías', 'categorias', fetchCategoriasYPlatos],
    ['platos', 'platos', fetchCategoriasYPlatos],
    ['promos públicas', 'promos', fetchPromosPublic],
    ['promos admin', 'promos', fetchPromosAdmin],
    ['combos públicos', 'combos', fetchCombosPublic],
    ['combos admin', 'combos', fetchCombosAdmin],
    ['configuración', 'config_restaurante', fetchConfigRestaurante],
  ])('%s', async (_nombre, tabla, leer) => {
    respuestas[tabla] = { data: null, error: ERROR }
    await expect(leer('x')).rejects.toBe(ERROR)
  })
})

describe('una consulta que sale bien y no trae filas', () => {
  it('restaurante y configuración: null', async () => {
    expect(await fetchRestauranteBySlug('no-existe')).toBeNull()
    expect(await fetchConfigRestaurante('x')).toBeNull()
  })
  it('listas: vacías', async () => {
    expect(await fetchCategoriasYPlatos('x')).toEqual({ categorias: [], platos: [] })
    for (const leer of [fetchPromosPublic, fetchPromosAdmin, fetchCombosPublic, fetchCombosAdmin]) {
      expect(await leer('x')).toEqual([])
    }
  })
})
