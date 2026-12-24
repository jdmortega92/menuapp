// Base pública de la app: única fuente del dominio para URLs que viajan FUERA
// de la app (QR impresos, links compartidos, enlaces en correos). Un QR impreso
// no se puede corregir: este valor no se cambia a la ligera.
// - menuapp.co NO es nuestro: nunca usarlo.
// - menuapp-iota.vercel.app sigue vivo sin redirect (QR viejos siguen funcionando),
//   pero ya no se emite.
// - Los flujos internos del admin usan URLs relativas ('/' + slug, ver BL.38).
// - Auth (OAuth, reset de contraseña, callback) y el retorno de Wompi usan a
//   propósito el origen del request, para que localhost siga funcionando.
export const PUBLIC_BASE_URL = 'https://menuapp.com.co'

// Host sin esquema, solo para mostrar en pantalla.
export const PUBLIC_HOST = new URL(PUBLIC_BASE_URL).host

export function urlMenuPublico(slug: string): string {
  return `${PUBLIC_BASE_URL}/${slug}`
}

export function urlRegistroRef(codigo: string): string {
  return `${PUBLIC_BASE_URL}/registro?ref=${codigo}`
}
