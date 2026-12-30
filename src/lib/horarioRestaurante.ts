import { diaCodigoColombia, horaColombia } from './fechas'
import { formato12h } from './time'

// ── ¿Está abierto el restaurante AHORA? (CIERRE 8b-3) ──
// Regla PURA y única, en hora de Colombia: la usan el encabezado del menú y la
// presentación del restaurante.

export interface DiaHorario {
  dia: string
  hora_apertura: string | null
  hora_cierre: string | null
  cerrado: boolean | null
}

const CODIGOS = ['dom', 'lun', 'mar', 'mie', 'jue', 'vie', 'sab']
const NOMBRES = ['Domingo', 'Lunes', 'Martes', 'Miércoles', 'Jueves', 'Viernes', 'Sábado']

/** `detalle`: "Cierra a las X", "Abre a las X", "Abre el lunes a las X", o '' si
 *  ningún día abre. null = el dueño no ha puesto horarios. */
export function estadoHorario(horarios: DiaHorario[], ahora: Date = new Date()): { abierto: boolean; detalle: string } | null {
  if (horarios.length === 0) return null
  const hoy = CODIGOS.indexOf(diaCodigoColombia(ahora))
  const hora = horaColombia(ahora)

  // Las horas de un día, o null si no abre. Apertura igual al cierre = no abre, lo
  // mismo que se le advierte al dueño al escribirla (TimeRangeHelper).
  const franja = (indice: number) => {
    const h = horarios.find(x => x.dia === NOMBRES[(indice + 7) % 7])
    if (!h || h.cerrado || !h.hora_apertura || !h.hora_cierre) return null
    const abre = h.hora_apertura.slice(0, 5)
    const cierra = h.hora_cierre.slice(0, 5)
    return abre === cierra ? null : { abre, cierra, pasaMedianoche: cierra < abre }
  }

  const deHoy = franja(hoy)
  if (deHoy && hora >= deHoy.abre && (deHoy.pasaMedianoche || hora <= deHoy.cierra)) {
    return { abierto: true, detalle: `Cierra a las ${formato12h(deHoy.cierra)}` }
  }
  // De madrugada sigue abierto lo que abrió ayer, aunque hoy sea día cerrado.
  const deAyer = franja(hoy - 1)
  if (deAyer?.pasaMedianoche && hora <= deAyer.cierra) {
    return { abierto: true, detalle: `Cierra a las ${formato12h(deAyer.cierra)}` }
  }

  // La próxima apertura. Hasta 7: puede ser este mismo día, la otra semana.
  for (let i = 0; i <= 7; i++) {
    const f = franja(hoy + i)
    if (!f || (i === 0 && hora >= f.abre)) continue
    const cuando = i === 0 ? '' : i === 1 ? 'mañana ' : `el ${NOMBRES[(hoy + i) % 7].toLowerCase()} `
    return { abierto: false, detalle: `Abre ${cuando}a las ${formato12h(f.abre)}` }
  }
  return { abierto: false, detalle: '' }
}
