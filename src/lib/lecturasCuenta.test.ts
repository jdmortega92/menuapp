import { describe, it, expect, vi } from 'vitest'
import { fakeSupabase, ERROR_DB, type Op, type Respuesta } from '@/test/fakeSupabase'

// CIERRE 6b: las lecturas de /suscripcion y /facturas lanzan si fallan, y solo
// dicen "no hay" cuando la consulta salio bien.
let respuesta: Respuesta
let ops: Op[] = []
vi.mock('@/lib/supabase-browser', () => ({
  createClient: () => {
    const doble = fakeSupabase(() => respuesta)
    ops = doble.ops
    return doble.cliente
  },
}))

import { fetchFuentePago } from '@/hooks/data/useFuentePago'
import { fetchFacturasByRestauranteId } from '@/hooks/data/useFacturas'
import { fetchRestauranteByUserId } from '@/hooks/data/useRestauranteByUserId'

describe('un fallo lanza', () => {
  it.each<[string, (id: string) => Promise<unknown>]>([
    ['restaurante', fetchRestauranteByUserId],
    ['fuente de pago', fetchFuentePago],
    ['facturas', fetchFacturasByRestauranteId],
  ])('%s', async (_n, leer) => {
    respuesta = ERROR_DB
    await expect(leer('x')).rejects.toBe(ERROR_DB.error)
  })
})

describe('sin filas no es un error', () => {
  it('restaurante y fuente: null (el alta sigue su camino y se ve el formulario de Nequi)', async () => {
    respuesta = { data: null, error: null }
    expect(await fetchRestauranteByUserId('u1')).toBeNull()
    expect(ops[0].filtros).toContain('eq:usuario_id|u1')
    expect(await fetchFuentePago('r1')).toBeNull()
  })
  it('facturas: lista vacia', async () => {
    respuesta = { data: [], error: null }
    expect(await fetchFacturasByRestauranteId('r1')).toEqual([])
  })
})
