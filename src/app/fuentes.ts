import { DM_Sans, Playfair_Display } from 'next/font/google'

// Fuentes servidas por nosotros (CIERRE 10b): se bajan de Google al compilar, no en el
// teléfono del visitante. Son las mismas que cargaba globals.css, con display swap.
//
// Solo se PRECARGA la de texto: la usa la primera pantalla del menú en todos los temas.
// La de títulos sale en Natural y Premium y en el panel; la cursiva, solo en la frase
// del plato ganador. Van aparte porque next/font precarga la familia completa.

const texto = DM_Sans({ subsets: ['latin'], axes: ['opsz'], display: 'swap', variable: '--fuente-texto' })
const cursiva = DM_Sans({ subsets: ['latin'], style: 'italic', axes: ['opsz'], display: 'swap', preload: false, variable: '--fuente-cursiva' })
const titulos = Playfair_Display({ subsets: ['latin'], display: 'swap', preload: false, variable: '--fuente-titulos' })

export const clasesFuentes = `${texto.variable} ${cursiva.variable} ${titulos.variable}`
