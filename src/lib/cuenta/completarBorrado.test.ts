import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest'
import { completarBorrado } from './completarBorrado'
import { fakeSupabase, ERROR_DB, type Op, type Respuesta } from '@/test/fakeSupabase'

const VIEJO = '11111111-1111-4111-8111-111111111111'
const OTRO = '22222222-2222-4222-8222-222222222222'

/** Bucket de mentira: rutas completas, list() paginado y NO recursivo, como el real. */
function bucket(rutas: string[], pagina = 1000) {
  const fotos = new Set(rutas)
  const fallos = { list: false, remove: false }
  const storage = {
    from: () => ({
      list: async (carpeta: string) => {
        if (fallos.list) return { data: null, error: { message: 'red' } }
        const hijos = new Map<string, string | null>()
        for (const ruta of fotos) {
          if (!ruta.startsWith(`${carpeta}/`)) continue
          const [nombre, ...resto] = ruta.slice(carpeta.length + 1).split('/')
          hijos.set(nombre, resto.length > 0 ? null : ruta)
        }
        return { data: [...hijos].slice(0, pagina).map(([name, id]) => ({ name, id })), error: null }
      },
      remove: async (borrar: string[]) => {
        if (fallos.remove) return { data: null, error: { message: 'red' } }
        borrar.forEach((r) => fotos.delete(r))
        return { data: borrar.map((name) => ({ name })), error: null }
      },
    }),
  }
  return { fotos, fallos, storage }
}

function montar(p: {
  fotos?: ReturnType<typeof bucket>
  pendientes?: string[]
  nuevo?: Respuesta
  deleteUser?: () => Promise<Respuesta>
  lecturaArchivo?: Respuesta
}) {
  const fotos = p.fotos ?? bucket([])
  const deleteUser = vi.fn(p.deleteUser ?? (async () => ({ data: null, error: null })))
  const { cliente, ops } = fakeSupabase(
    (op: Op) => {
      if (op.tabla === 'restaurantes') return p.nuevo ?? { data: null, error: null }
      if (op.tipo === 'select') {
        return p.lecturaArchivo ?? { data: (p.pendientes ?? [VIEJO]).map((id) => ({ restaurante_id: id })), error: null }
      }
      return { data: null, error: null }
    },
    undefined,
    { deleteUser, storage: fotos.storage }
  )
  return { correr: () => completarBorrado(cliente, 'u1', 'test'), ops, deleteUser, fotos }
}
const marcas = (ops: Op[]) => ops.filter((o) => o.tabla === 'archivo_cuentas' && o.tipo === 'update')

beforeEach(() => { vi.spyOn(console, 'error').mockImplementation(() => {}) })
afterEach(() => vi.restoreAllMocks())

describe('completarBorrado', () => {
  it('borra logo, banner y platos, luego el usuario, y marca', async () => {
    const m = montar({ fotos: bucket([`${VIEJO}/logo.jpg`, `${VIEJO}/banner.jpg`, `${VIEJO}/platos/a.jpg`, `${OTRO}/logo.jpg`]) })
    expect(await m.correr()).toBe('terminado')
    expect([...m.fotos.fotos]).toEqual([`${OTRO}/logo.jpg`]) // lo ajeno no se toca
    expect(m.deleteUser).toHaveBeenCalledWith('u1')
    expect(marcas(m.ops)).toHaveLength(1)
    expect(marcas(m.ops)[0].valores?.terminado_en).toBeTruthy()
  })

  it('mas fotos que una pagina: no queda ninguna', async () => {
    const m = montar({ fotos: bucket(Array.from({ length: 25 }, (_, i) => `${VIEJO}/platos/${i}.jpg`), 10) })
    expect(await m.correr()).toBe('terminado')
    expect(m.fotos.fotos.size).toBe(0)
  })

  it.each(['list', 'remove'] as const)('si falla %s: el usuario queda y el reintento termina', async (cual) => {
    const m = montar({ fotos: bucket([`${VIEJO}/logo.jpg`]) })
    m.fotos.fallos[cual] = true
    expect(await m.correr()).toBe('incompleto')
    expect(m.deleteUser).not.toHaveBeenCalled()
    expect(marcas(m.ops)).toEqual([])
    m.fotos.fallos[cual] = false
    expect(await m.correr()).toBe('terminado')
    expect(m.fotos.fotos.size).toBe(0)
  })

  it('con un restaurante NUEVO: borra las fotos viejas, conserva el usuario y las fotos nuevas, y marca', async () => {
    const m = montar({
      fotos: bucket([`${VIEJO}/logo.jpg`, `${OTRO}/logo.jpg`]),
      nuevo: { data: { id: OTRO }, error: null },
    })
    expect(await m.correr()).toBe('usuario_conservado')
    expect([...m.fotos.fotos]).toEqual([`${OTRO}/logo.jpg`])
    expect(m.deleteUser).not.toHaveBeenCalled()
    expect(marcas(m.ops)).toHaveLength(1)
  })

  it('si no se puede saber si hay un restaurante nuevo: no borra el usuario', async () => {
    const m = montar({ nuevo: ERROR_DB })
    expect(await m.correr()).toBe('incompleto')
    expect(m.deleteUser).not.toHaveBeenCalled()
  })

  it('usuario que ya no existe es exito; cualquier otro error no', async () => {
    const noExiste = montar({ deleteUser: async () => ({ data: null, error: { status: 404, message: 'User not found' } }) })
    expect(await noExiste.correr()).toBe('terminado')
    expect(marcas(noExiste.ops)).toHaveLength(1)
    const falla = montar({ deleteUser: async () => ({ data: null, error: { status: 500, message: 'x' } }) })
    expect(await falla.correr()).toBe('incompleto')
    expect(marcas(falla.ops)).toEqual([])
  })

  it('archivo ilegible, o un id que no es uuid: no toca nada', async () => {
    for (const p of [{ lecturaArchivo: ERROR_DB }, { pendientes: [''] }]) {
      const m = montar({ ...p, fotos: bucket([`${VIEJO}/logo.jpg`]) })
      expect(await m.correr()).toBe('incompleto')
      expect(m.fotos.fotos.size).toBe(1)
      expect(m.deleteUser).not.toHaveBeenCalled()
    }
  })

  it('si algo lanza, no lanza', async () => {
    const m = montar({ deleteUser: async () => { throw new Error('red') } })
    expect(await m.correr()).toBe('incompleto')
  })
})
