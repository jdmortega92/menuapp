// Helper: formatea precios de forma segura (evita crashes si viene null/undefined)
export function formatoPrecio(valor: number | null | undefined): string {
  const n = valor ?? 0
  // A mano para los enteros (todos los precios): el servidor y el navegador traen
  // tablas de idioma distintas, y una diferencia rompe la hidratación (CIERRE 10).
  if (Number.isInteger(n)) return String(n).replace(/\B(?=(\d{3})+$)/g, '.')
  return n.toLocaleString('es-CO')
}

/** Precio con su signo, en UN solo texto. En JSX, `${formatoPrecio(x)}` crea dos
 *  textos hermanos y el traductor de Chrome los reemplaza por separado: al
 *  cambiar uno, React falla con removeChild (CIERRE 8b). */
export function formatoPesos(valor: number | null | undefined): string {
  return `$${formatoPrecio(valor)}`
}
