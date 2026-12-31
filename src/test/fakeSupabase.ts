// Doble del cliente de Supabase para tests: encadenable, "await-able", y registra
// cada operacion con sus filtros. `responder` decide que devuelve cada una.

export interface Op {
  tabla: string
  tipo: 'select' | 'update' | 'insert' | 'delete'
  valores?: Record<string, unknown>
  filtros: string[]
}

export type Respuesta = { data: unknown; error: unknown }

const usuario = { id: 'u1', email: 'dueno@example.com' }

export function fakeSupabase(
  responder: (op: Op) => Respuesta | undefined,
  getUserById: () => Promise<Respuesta> = async () => ({ data: { user: usuario }, error: null }),
  /** Reemplazos para lo que casi ningun test usa (CIERRE 8). */
  extra: {
    rpc?: (nombre: string, args: Record<string, unknown>) => Promise<Respuesta>
    deleteUser?: (id: string) => Promise<Respuesta>
    storage?: unknown
    /** rpc(nombre) responde como una tabla con ese nombre, encadenable (CIERRE 10). */
    rpcTabla?: boolean
  } = {}
) {
  const ops: Op[] = []
  const from = (tabla: string) => {
    const op: Op = { tabla, tipo: 'select', filtros: [] }
    ops.push(op)
    const resolver = () => Promise.resolve(responder(op) ?? { data: null, error: null })
    const q: Record<string, unknown> = {}
    for (const f of ['eq', 'neq', 'is', 'not', 'in', 'or', 'lt', 'lte', 'gt', 'gte', 'order', 'limit', 'abortSignal']) {
      q[f] = (...a: unknown[]) => {
        op.filtros.push(`${f}:${a.map(String).join('|')}`)
        return q
      }
    }
    q.select = () => q
    q.update = (v: Record<string, unknown>) => { op.tipo = 'update'; op.valores = v; return q }
    q.insert = (v: Record<string, unknown>) => { op.tipo = 'insert'; op.valores = v; return q }
    q.upsert = q.insert
    q.delete = () => { op.tipo = 'delete'; return q }
    q.maybeSingle = resolver
    q.then = (ok: (v: unknown) => unknown, ko: (e: unknown) => unknown) => resolver().then(ok, ko)
    return q
  }
  const cliente = {
    from,
    rpc: extra.rpcTabla ? from : extra.rpc ?? (async () => ({ data: 'aplicado', error: null })),
    storage: extra.storage,
    auth: {
      getUser: async () => ({ data: { user: usuario }, error: null }),
      admin: { getUserById, deleteUser: extra.deleteUser ?? (async () => ({ data: null, error: null })) },
    },
  }
  return { cliente: cliente as never, ops }
}

export const ERROR_DB = { data: null, error: { message: 'red caida' } }
