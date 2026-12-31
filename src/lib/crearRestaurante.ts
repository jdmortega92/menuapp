import { mutate } from 'swr'
import type { createClient } from './supabase-browser'
import { generarSlug } from './slug'
import { tipoDetalleParaGuardar } from './tiposNegocio'

// Alta del restaurante (CIERRE 9). UNICO lugar: /registro y /completa-perfil. Un
// slug ocupado nunca detiene a nadie: a esa altura la cuenta ya existe, y pedir
// otro nombre dejaba a la persona sin salida.

export interface DatosNegocio {
  nombre: string
  tipo: string
  tipoDetalle: string
  ciudad: string
  whatsapp: string
}

/** ya_tiene: la cuenta ya tenia restaurante (otra pestana, o un alta cuya
 *  respuesta se perdio). Se trata igual que 'creado': a /dashboard. */
export type ResultadoAlta = 'creado' | 'ya_tiene' | 'error'

const ULTIMO_NUMERO = 9
const INTENTOS_AL_AZAR = 3

/** base, base-2 ... base-9, y despues un sufijo corto al azar. */
export function* candidatosSlug(
  base: string,
  azar: () => string = () => Math.random().toString(36).slice(2, 8)
): Generator<string> {
  yield base
  for (let n = 2; n <= ULTIMO_NUMERO; n++) yield `${base}-${n}`
  for (let i = 0; i < INTENTOS_AL_AZAR; i++) yield `${base}-${azar()}`
}

type ErrorDb = { code?: string; message?: string } | null

function choque(error: ErrorDb): 'slug' | 'usuario' | null {
  if (!error || error.code !== '23505') return null
  // Los dos unicos valores unicos que elige el alta: la cuenta y el slug.
  return error.message?.includes('restaurantes_usuario_id_key') ? 'usuario' : 'slug'
}

export async function crearRestaurante(
  supabase: ReturnType<typeof createClient>,
  userId: string,
  d: DatosNegocio
): Promise<ResultadoAlta> {
  let resultado: ResultadoAlta = 'error'
  for (const slug of candidatosSlug(generarSlug(d.nombre, d.ciudad))) {
    const { error } = await supabase.from('restaurantes').insert({
      usuario_id: userId,
      nombre: d.nombre,
      tipo: d.tipo,
      tipo_detalle: tipoDetalleParaGuardar(d.tipo, d.tipoDetalle),
      ciudad: d.ciudad,
      whatsapp: d.whatsapp,
      slug,
      // plan NO se manda (CIERRE 1): las columnas de facturacion no las escribe el
      // navegador. La DB pone 'gratis' por default.
      idioma: 'es',
    })
    if (!error) {
      resultado = 'creado'
      break
    }
    const tipoChoque = choque(error)
    if (tipoChoque === 'slug') continue
    if (tipoChoque === 'usuario') {
      resultado = 'ya_tiene'
      break
    }
    console.error('[alta] no se pudo crear el restaurante:', error.code, error.message)
    return 'error'
  }
  if (resultado === 'error') return 'error'

  const { data: rest } = await supabase.from('restaurantes').select('id').eq('usuario_id', userId).maybeSingle()
  if (rest) {
    const { error } = await supabase
      .from('config_restaurante')
      .upsert({ restaurante_id: rest.id }, { onConflict: 'restaurante_id' })
    if (error) console.error('[alta] config_restaurante:', error.message)
  }
  // El panel pudo dejar en cache "no tiene restaurante": sin borrarlo devolveria a
  // la persona a /completa-perfil.
  await mutate(['restaurante', 'user', userId], undefined, { revalidate: false })
  return resultado
}
