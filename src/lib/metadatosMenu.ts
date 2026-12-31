import type { Metadata } from 'next'
import { mostrarLogoPublico } from '@/lib/fotosGate'
import type { DatosMenu } from '@/lib/lecturasMenu'
import { textoTipoNegocio } from '@/lib/tiposNegocio'
import { PUBLIC_BASE_URL, urlMenuPublico } from '@/lib/urls'

// ── Cómo se ve el enlace de un menú al compartirlo (CIERRE 10) ──
// El texto lo escribe el dueño. Aquí va como dato: Next lo escapa en el HTML.

/** Una sola línea, sin caracteres de control ni marcas que invierten el texto. */
export function limpiarTexto(texto: string | null | undefined, max: number): string {
  const limpio = (texto ?? '').replace(/[\p{Cc}\u200E\u200F\u202A-\u202E\u2066-\u2069]+/gu, ' ').replace(/\s+/g, ' ').trim()
  const letras = [...limpio]
  return letras.length <= max ? limpio : `${letras.slice(0, max - 1).join('').trimEnd()}…`
}

export function metadatosMenu(slug: string, copia: DatosMenu | null): Metadata {
  const r = copia?.restaurante
  const nombre = limpiarTexto(r?.nombre, 60)
  // Sin copia (no existe, o la base falló): neutro, nunca la publicidad de MenuApp.
  if (!r || !nombre) return { title: 'Menú', description: 'Mira el menú y arma tu pedido.' }

  const titulo = `${nombre} | Menú`
  const donde = [textoTipoNegocio(r.tipo, r.tipo_detalle), r.ciudad].filter(Boolean).join(' en ')
  const descripcion = limpiarTexto(r.descripcion, 160)
    || limpiarTexto(`Mira el menú de ${nombre}${donde ? `, ${donde}` : ''}.`, 160)
  const url = urlMenuPublico(slug)
  const imagen = { url: `${url}/imagen`, width: 1200, height: 630, alt: nombre }
  return {
    metadataBase: new URL(PUBLIC_BASE_URL),
    title: titulo,
    description: descripcion,
    alternates: { canonical: url },
    openGraph: { type: 'website', locale: 'es_CO', siteName: nombre, title: titulo, description: descripcion, url, images: [imagen] },
    twitter: { card: 'summary_large_image', title: titulo, description: descripcion, images: [imagen] },
  }
}

/** El logo que se puede mostrar en la imagen: solo planes pagos, como en el menú. */
export const logoCompartible = (r: DatosMenu['restaurante']) => mostrarLogoPublico(r.plan) ? r.logo_url ?? null : null
