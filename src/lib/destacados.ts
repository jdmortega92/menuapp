import type { createClient } from './supabase-browser'

// Plato del dia y plato ganador: 0 o 1 fila por restaurante (los hooks la leen con
// maybeSingle). true = quedo guardado de verdad. Con la sesion vencida Supabase no
// da error al actualizar, solo cambia cero filas (CIERRE 9).

type Tabla = 'plato_del_dia' | 'plato_ganador'
type Cliente = ReturnType<typeof createClient>

/** Actualiza la fila que hay y solo si no cambio ninguna la crea: antes se borraba
 *  siempre primero, y si el insert fallaba se perdia el destacado anterior. */
export async function guardarDestacado(
  supabase: Cliente,
  tabla: Tabla,
  restauranteId: string,
  valores: Record<string, unknown>
): Promise<boolean> {
  const { data, error } = await supabase.from(tabla).update(valores).eq('restaurante_id', restauranteId).select('id')
  if (error) {
    console.error(`[${tabla}] guardar:`, error.message)
    return false
  }
  const filas = (data ?? []) as { id: string }[]
  if (filas.length > 1) {
    // Filas repetidas de antes: queda una.
    const { error: errSobra } = await supabase
      .from(tabla).delete().eq('restaurante_id', restauranteId).neq('id', filas[0].id)
    if (errSobra) console.error(`[${tabla}] filas repetidas:`, errSobra.message)
  }
  if (filas.length > 0) return true
  // Cero filas: no hay ninguna, o la politica de la tabla no deja actualizar (la de
  // plato_ganador no esta en el repo). Borrar antes evita dejar dos en ese caso.
  const { error: errVieja } = await supabase.from(tabla).delete().eq('restaurante_id', restauranteId)
  if (errVieja) {
    console.error(`[${tabla}] reemplazar:`, errVieja.message)
    return false
  }
  const { data: nuevas, error: errNueva } = await supabase
    .from(tabla).insert({ restaurante_id: restauranteId, ...valores }).select('id')
  if (errNueva) console.error(`[${tabla}] crear:`, errNueva.message)
  return !errNueva && (nuevas?.length ?? 0) > 0
}

export async function quitarDestacado(supabase: Cliente, tabla: Tabla, restauranteId: string): Promise<boolean> {
  const { data, error } = await supabase.from(tabla).delete().eq('restaurante_id', restauranteId).select('id')
  if (error) console.error(`[${tabla}] quitar:`, error.message)
  return !error && (data?.length ?? 0) > 0
}
