// Slug del menú público (/{slug}). UNICO lugar donde se genera: lo usan
// /registro y /completa-perfil (CIERRE 7b). Solo aplica a restaurantes NUEVOS;
// los slugs existentes no se tocan (ya hay QR impresos con ellos).

// Carpetas de primer nivel de src/app: Next resuelve la ruta fija antes que
// [slug], así que un restaurante con uno de estos nombres tendría un menú
// inalcanzable. El navegador no puede leer carpetas, por eso la lista va escrita;
// slug.test.ts la compara con src/app y falla si se agrega una ruta y se olvida.
export const SLUGS_RESERVADOS: readonly string[] = [
  'api',
  'auth',
  'completa-perfil',
  'config',
  'dashboard',
  'facturas',
  'legal',
  'login',
  'menu',
  'qr',
  'referidos',
  'registro',
  'suscripcion',
]

function aSlug(texto: string): string {
  return texto
    .toLowerCase()
    .normalize('NFD')
    .replace(/[\u0300-\u036f]/g, '')
    .replace(/[^a-z0-9]+/g, '-')
    .replace(/^-|-$/g, '')
}

// Nombre normal: igual que siempre. Reservado o vacío (nombre sin letras ni
// números latinos): se le agrega la ciudad. Un duplicado NO se resuelve aquí: lo
// rechaza la base y la página pide otro nombre, como hasta ahora.
export function generarSlug(nombre: string, ciudad: string): string {
  const base = aSlug(nombre)
  if (base && !SLUGS_RESERVADOS.includes(base)) return base
  return `${base || 'negocio'}-${aSlug(ciudad) || 'restaurante'}`
}
