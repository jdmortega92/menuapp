// Helper: formatea precios de forma segura (evita crashes si viene null/undefined)
export function formatoPrecio(valor: number | null | undefined): string {
  return (valor ?? 0).toLocaleString('es-CO')
}

/** Precio con su signo, en UN solo texto. En JSX, `${formatoPrecio(x)}` crea dos
 *  textos hermanos y el traductor de Chrome los reemplaza por separado: al
 *  cambiar uno, React falla con removeChild (CIERRE 8b). */
export function formatoPesos(valor: number | null | undefined): string {
  return `$${formatoPrecio(valor)}`
}
