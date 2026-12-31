import { ImageResponse } from 'next/og'
import { obtenerCopiaMenu } from '@/lib/copiaMenu'
import { limpiarTexto, logoCompartible } from '@/lib/metadatosMenu'
import { textoSobre } from '@/lib/temaColor'
import { textoTipoNegocio } from '@/lib/tiposNegocio'

// Imagen del enlace compartido (CIERRE 10): color, logo y nombre del restaurante.
// Sale de la misma copia que la página. El primer segmento es el slug del menú, así
// que esta ruta no reserva ningún nombre nuevo.

export const maxDuration = 30

const TAMANO = { width: 1200, height: 630 }
const COLOR_MENUAPP = '#E85D24'
const LIMITE_LOGO_MS = 3000

/** El logo ya descargado, o null: un logo lento o roto no puede tumbar la imagen.
 *  Solo desde nuestro propio almacenamiento. */
async function leerLogo(url: string | null): Promise<string | null> {
  if (!url?.startsWith(`${process.env.NEXT_PUBLIC_SUPABASE_URL}/storage/`)) return null
  try {
    const res = await fetch(url, { cache: 'no-store', signal: AbortSignal.timeout(LIMITE_LOGO_MS) })
    const tipo = res.headers.get('content-type') ?? ''
    // El generador solo entiende estos dos (los logos se suben como JPEG).
    if (!res.ok || !/^image\/(jpeg|png)$/.test(tipo)) return null
    return `data:${tipo};base64,${Buffer.from(await res.arrayBuffer()).toString('base64')}`
  } catch {
    return null
  }
}

/** Sin emojis: el generador los baja de otro servidor. */
const sinEmojis = (t: string) => limpiarTexto(t.replace(/[\p{Extended_Pictographic}\u200D\uFE0F]/gu, ''), 60)

export async function GET(_request: Request, { params }: { params: Promise<{ slug: string }> }) {
  const copia = await obtenerCopiaMenu((await params).slug)
  if (!copia) return new Response('No encontrado', { status: 404 })
  const r = copia.restaurante
  const nombre = sinEmojis(r.nombre) || 'Menú'
  const fondo = /^#[0-9a-f]{6}$/i.test(r.color_principal ?? '') ? r.color_principal! : COLOR_MENUAPP
  const color = textoSobre(fondo)
  const detalle = [sinEmojis(textoTipoNegocio(r.tipo, r.tipo_detalle)), sinEmojis(r.ciudad ?? '')].filter(Boolean).join(' · ')
  const logo = await leerLogo(logoCompartible(r))

  return new ImageResponse(
    (
      <div style={{ width: '100%', height: '100%', display: 'flex', flexDirection: 'column', alignItems: 'center', justifyContent: 'center', background: fondo, color, padding: '60px', textAlign: 'center' }}>
        {logo && (
          // eslint-disable-next-line @next/next/no-img-element, jsx-a11y/alt-text
          <img src={logo} width={220} height={220} style={{ borderRadius: '110px', objectFit: 'cover', marginBottom: '36px' }} />
        )}
        <div style={{ display: 'flex', fontSize: nombre.length > 28 ? 64 : 88, lineHeight: 1.15 }}>{nombre}</div>
        {detalle && <div style={{ display: 'flex', fontSize: 36, marginTop: '20px', opacity: 0.85 }}>{detalle}</div>}
      </div>
    ),
    TAMANO,
  )
}
