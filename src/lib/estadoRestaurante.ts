// Que se sabe del restaurante de la sesion (CIERRE 9). PURO. Confundir "todavia no
// se" o "fallo la lectura" con "no tiene" mandaba a un dueno a crear otro negocio.

export interface LecturaRestaurante {
  sesionCargando: boolean
  hayUsuario: boolean
  /** undefined = sin leer; null = se leyo y no hay fila. */
  restaurante: object | null | undefined
  hayError: boolean
  /** Hay una lectura en curso: un null de la cache puede ser viejo. */
  validando: boolean
}

export function estadoRestaurante(l: LecturaRestaurante): { errorRestaurante: boolean; sinRestaurante: boolean } {
  return {
    // Fallo y no hay restaurante que mostrar. Un null viejo no cuenta como respuesta.
    errorRestaurante: l.hayError && !l.restaurante,
    // SOLO con una lectura terminada, sin error, que dijo que no hay fila.
    sinRestaurante: !l.sesionCargando && l.hayUsuario && l.restaurante === null && !l.hayError && !l.validando,
  }
}
