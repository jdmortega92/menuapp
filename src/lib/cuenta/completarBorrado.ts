import type { createAdminClient } from '@/lib/supabase-admin'

// CIERRE 8: la segunda mitad del borrado de cuenta, la que no cabe en la
// transaccion de la base (eliminar_restaurante_con_archivo): fotos y usuario de
// Auth. SOLO SERVIDOR. La usan la ruta /api/cuenta/eliminar y el cron, que
// termina los borrados que quedaron a medias. Cada paso se puede repetir.
//
// ORDEN: fotos, usuario, marca. El usuario va casi al final para que la sesion
// siga sirviendo si el dueno reintenta.

type Admin = ReturnType<typeof createAdminClient>

/** usuario_conservado: ya tiene un restaurante NUEVO; se borro lo viejo y la
 *  cuenta sigue. incompleto: hay que reintentar. */
export type ResultadoBorrado = 'terminado' | 'usuario_conservado' | 'incompleto'

const BUCKET = 'imagenes'
const POR_PAGINA = 1000
const MAX_VUELTAS = 50
// Una ruta vacia listaria el bucket ENTERO: solo se acepta un uuid.
const UUID = /^[0-9a-f]{8}(-[0-9a-f]{4}){3}-[0-9a-f]{12}$/i

/** Borra todo lo que hay bajo una carpeta. list() pagina y no es recursivo; las
 *  subcarpetas llegan con id null. Se relista hasta que quede vacia. */
async function vaciarCarpeta(admin: Admin, carpeta: string, etiqueta: string): Promise<boolean> {
  const bucket = admin.storage.from(BUCKET)
  for (let vuelta = 0; vuelta < MAX_VUELTAS; vuelta++) {
    const { data, error } = await bucket.list(carpeta, { limit: POR_PAGINA })
    if (error) {
      console.error(`[${etiqueta}] listar fotos fallo carpeta=${carpeta}:`, error.message)
      return false
    }
    if (!data || data.length === 0) return true

    for (const sub of data.filter((x) => x.id === null)) {
      if (!(await vaciarCarpeta(admin, `${carpeta}/${sub.name}`, etiqueta))) return false
    }
    const archivos = data.filter((x) => x.id !== null).map((x) => `${carpeta}/${x.name}`)
    if (archivos.length > 0) {
      const { data: borrados, error: errBorrar } = await bucket.remove(archivos)
      if (errBorrar || !borrados || borrados.length === 0) {
        console.error(`[${etiqueta}] borrar fotos fallo carpeta=${carpeta}:`, errBorrar?.message ?? 'no se borro ninguna')
        return false
      }
    }
  }
  console.error(`[${etiqueta}] la carpeta no termina de vaciarse carpeta=${carpeta}`)
  return false
}

/** Termina el borrado de un usuario cuyo restaurante YA paso por el archivo.
 *  Nunca lanza. */
export async function completarBorrado(admin: Admin, usuarioId: string, etiqueta: string): Promise<ResultadoBorrado> {
  try {
    const { data: pendientes, error: errPendientes } = await admin
      .from('archivo_cuentas')
      .select('restaurante_id')
      .eq('usuario_id', usuarioId)
      .eq('tipo', 'cuenta')
      .is('terminado_en', null)
    if (errPendientes) {
      console.error(`[${etiqueta}] lectura del archivo fallo:`, errPendientes.message)
      return 'incompleto'
    }

    const viejos = (pendientes ?? []).map((p) => p.restaurante_id as string)
    for (const id of viejos) {
      if (!UUID.test(id)) {
        console.error(`[${etiqueta}] restaurante_id invalido en el archivo`)
        return 'incompleto'
      }
      if (!(await vaciarCarpeta(admin, id, etiqueta))) return 'incompleto'
    }

    // Borrar el usuario se lleva en CASCADA cualquier restaurante suyo, sin pasar
    // por el archivo. Si creo uno nuevo despues, la cuenta se queda. Una lectura
    // fallida no es "no tiene".
    const { data: nuevo, error: errNuevo } = await admin
      .from('restaurantes')
      .select('id')
      .eq('usuario_id', usuarioId)
      .maybeSingle()
    if (errNuevo) {
      console.error(`[${etiqueta}] lectura de restaurante fallo:`, errNuevo.message)
      return 'incompleto'
    }

    if (!nuevo) {
      const { error: errUsuario } = await admin.auth.admin.deleteUser(usuarioId)
      // "No existe" es exito: un intento anterior llego hasta aqui.
      if (errUsuario && errUsuario.status !== 404 && errUsuario.code !== 'user_not_found') {
        console.error(`[${etiqueta}] borrar el usuario fallo:`, errUsuario.message)
        return 'incompleto'
      }
    }

    if (viejos.length > 0) {
      const { error: errMarca } = await admin
        .from('archivo_cuentas')
        .update({ terminado_en: new Date().toISOString() })
        .eq('usuario_id', usuarioId)
        .eq('tipo', 'cuenta')
        .in('restaurante_id', viejos)
        .is('terminado_en', null)
      // Ya no queda nada por borrar: solo falta la marca, y el cron la repite.
      if (errMarca) console.error(`[${etiqueta}] marca de terminado fallo:`, errMarca.message)
    }
    return nuevo ? 'usuario_conservado' : 'terminado'
  } catch {
    console.error(`[${etiqueta}] el borrado lanzo`)
    return 'incompleto'
  }
}
