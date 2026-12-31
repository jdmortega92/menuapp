import { cache } from 'react'
import { revalidateTag, unstable_cache } from 'next/cache'
import { after } from 'next/server'
import { createClient } from '@supabase/supabase-js'
import { leerMenuCompleto, type DatosMenu } from '@/lib/lecturasMenu'

// ── Copia del menú público (CIERRE 10) ── SOLO SERVIDOR ──
// Con la base dormida cada lectura tarda de 2 a 6 segundos. Esta copia deja pintar
// los platos sin esperarla. Pasados 60 segundos se sigue entregando la vieja
// mientras se lee otra; el navegador relee la base al abrir, así que una copia vieja
// dura en pantalla lo que tarde esa lectura.
//
// Se guarda SOLO un menú completo: si una lectura falla, o si el restaurante no
// existe, la función lanza y unstable_cache no guarda nada. Por eso un registro
// nuevo abre su menú enseguida.
//
// Va con la llave anónima y sin cookies: lee exactamente lo que ve un visitante.

const VIGENCIA_S = 60
/** Tope de CADA lectura a Supabase. */
const LIMITE_LECTURA_MS = 8000
/** Subirla si cambia la forma de DatosMenu: una copia vieja no puede llegar a código
 *  que espera otros campos. */
const VERSION = '1'
/** Lo que genera lib/slug. Otra cosa (wp-login.php) no llega a la base desde aquí; el
 *  navegador igual pregunta por su cuenta. */
const SLUG = /^[a-z0-9-]{1,200}$/

const etiqueta = (slug: string) => `menu-publico:${slug}`

class NoExiste extends Error {}

function clienteAnonimo() {
  return createClient(process.env.NEXT_PUBLIC_SUPABASE_URL!, process.env.NEXT_PUBLIC_SUPABASE_ANON_KEY!, {
    auth: { persistSession: false, autoRefreshToken: false, detectSessionInUrl: false },
    // no-store: lo único que se guarda es el menú completo, no cada respuesta.
    global: { fetch: (url, init) => fetch(url, { ...init, cache: 'no-store', signal: AbortSignal.timeout(LIMITE_LECTURA_MS) }) },
  })
}

/** La copia del menú, o null si no hay ninguna que mostrar (no existe, o la base
 *  falló sin copia previa). Nunca lanza. cache(): una sola vez por visita, aunque la
 *  pidan la página y sus metadatos. */
export const obtenerCopiaMenu = cache(async (slug: string): Promise<DatosMenu | null> => {
  if (!SLUG.test(slug)) return null
  let lectura: Promise<DatosMenu> | undefined
  const leer = unstable_cache(
    () => (lectura = leerMenuCompleto(clienteAnonimo(), slug).then((menu) => {
      if (!menu) throw new NoExiste(slug)
      return menu
    })),
    ['menu-publico', VERSION, slug],
    { revalidate: VIGENCIA_S, tags: [etiqueta(slug)] },
  )
  let copia: DatosMenu
  try {
    copia = await leer()
  } catch (e) {
    if (!(e instanceof NoExiste)) console.error(`[menu-publico] sin copia para ${slug}:`, e)
    return null
  }
  // Se entregó una copia vieja y el refresco dice que el restaurante YA NO EXISTE.
  // unstable_cache conserva la vieja ante cualquier error; aquí hay que soltarla.
  after(async () => {
    const yaNoExiste = await lectura?.then(() => false, (e) => e instanceof NoExiste)
    if (yaNoExiste) soltarCopiaMenu(slug)
  })
  return copia
})

/** Borra la copia YA (no "sírvela una vez más"). Para rutas del servidor: borrar una
 *  cuenta o cambiar un plan. Nunca lanza: la copia no puede tumbar esa operación. */
export function soltarCopiaMenu(slug: string | null | undefined): void {
  if (!slug) return
  try {
    revalidateTag(etiqueta(slug), { expire: 0 })
  } catch (e) {
    console.error(`[menu-publico] no se pudo soltar la copia de ${slug}:`, e)
  }
}
