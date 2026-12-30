// Rutas propias de la app (todo lo demas de primer nivel es un menu publico
// /{slug}). rutas.test.ts falla si se agrega una ruta y no se clasifica.

/** Panel del dueno: aqui sale el widget "Completa tu menú". */
export const RUTAS_DUENO: readonly string[] = [
  '/dashboard',
  '/menu',
  '/qr',
  '/config',
  '/suscripcion',
  '/referidos',
  '/facturas',
]

/** Entrar, registrarse y recuperar la contrasena. */
export const RUTAS_ACCESO: readonly string[] = ['/login', '/registro', '/completa-perfil', '/auth']

// Por segmento completo, no por prefijo: con startsWith, el menu publico de
// "Menu del Sol" (/menu-del-sol) contaba como /menu.
export function esRutaDe(pathname: string | null, rutas: readonly string[]): boolean {
  return !!pathname && rutas.some(ruta => pathname === ruta || pathname.startsWith(ruta + '/'))
}

/**
 * El traductor del navegador reemplaza nodos de texto que React despues intenta
 * quitar, y la pagina se cae. Se bloquea en el panel y el acceso. NUNCA en el menu
 * publico: los turistas lo usan traducido.
 */
export function sinTraduccion(pathname: string | null): boolean {
  return esRutaDe(pathname, RUTAS_DUENO) || esRutaDe(pathname, RUTAS_ACCESO)
}
