import type { Metadata } from 'next'
import { connection } from 'next/server'
import MenuConCopia from '@/components/menu-publico/MenuConCopia'
import { obtenerCopiaMenu } from '@/lib/copiaMenu'
import { metadatosMenu } from '@/lib/metadatosMenu'

// Menú público (CIERRE 10). El servidor pinta los platos con la copia de
// lib/copiaMenu, sin esperar a la base. Se arma en cada visita, a propósito: una
// página guardada entera (ISR) guardaría también "restaurante no encontrado", y un
// registro nuevo no abriría su menú enseguida.

type Props = { params: Promise<{ slug: string }> }

// Segundos. El refresco de la copia sigue después de responder (hasta 16 s).
export const maxDuration = 30

/** Sin copia previa se espera a la base solo esto; después el navegador la lee por su
 *  cuenta con "Cargando menú...", y la copia queda lista para el siguiente. */
const ESPERA_SIN_COPIA_MS = 2500

// Los navegadores reciben los metadatos aparte, sin frenar la página; a WhatsApp y
// demás robots Next los espera completos.
export async function generateMetadata({ params }: Props): Promise<Metadata> {
  const { slug } = await params
  return metadatosMenu(slug, await obtenerCopiaMenu(slug))
}

export default async function PaginaMenu({ params }: Props) {
  await connection()
  const { slug } = await params
  let reloj: ReturnType<typeof setTimeout> | undefined
  const copia = await Promise.race([
    obtenerCopiaMenu(slug),
    new Promise<null>(resolve => { reloj = setTimeout(() => resolve(null), ESPERA_SIN_COPIA_MS) }),
  ])
  clearTimeout(reloj)
  return <MenuConCopia slug={slug} copia={copia} />
}
