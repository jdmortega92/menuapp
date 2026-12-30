// CIERRE 8: el pedido de borrado desde /config y como se lee la respuesta. Sin
// React, para poder probarlo. "eliminada" sale SOLO de un ok explicito.

export type EstadoBorrado =
  /** Restaurante, fotos y usuario borrados. */
  | { estado: 'eliminada' }
  /** Se borro lo viejo, pero el usuario ya tiene un restaurante nuevo. */
  | { estado: 'conservada' }
  /** El servidor se nego y no cambio nada (p. ej. un cobro en proceso). */
  | { estado: 'rechazado'; mensaje: string }
  /** No se sabe hasta donde llego: hay que reintentar. */
  | { estado: 'sin_terminar'; mensaje: string }

const MSG_SIN_TERMINAR =
  'No pudimos terminar de eliminar tu cuenta. Es posible que una parte ya se haya eliminado. Intenta de nuevo.'
const MSG_SIN_SESION = 'Tu sesión terminó. Inicia sesión de nuevo para revisar si tu cuenta se eliminó.'

export async function pedirBorrado(restauranteId: string): Promise<EstadoBorrado> {
  try {
    const res = await fetch('/api/cuenta/eliminar', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ confirmacion: 'ELIMINAR', restauranteId }),
    })
    const data = await res.json().catch(() => null)
    if (res.ok && data?.ok === true) {
      return { estado: data.usuarioConservado === true ? 'conservada' : 'eliminada' }
    }
    if (res.status === 401) return { estado: 'sin_terminar', mensaje: MSG_SIN_SESION }
    if ((res.status === 409 || res.status === 400) && typeof data?.error === 'string') {
      return { estado: 'rechazado', mensaje: data.error }
    }
  } catch {
    // Red caida: el servidor pudo haber alcanzado a borrar.
  }
  return { estado: 'sin_terminar', mensaje: MSG_SIN_TERMINAR }
}
