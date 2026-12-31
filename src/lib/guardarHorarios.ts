import type { createClient } from './supabase-browser'

// Guardar el horario semanal (CIERRE 9). Antes se borraba todo y despues se
// insertaba: si el insert fallaba, el restaurante se quedaba sin horario.
//   1. actualiza la fila de cada dia y crea las que falten;
//   2. SOLO entonces quita las sobrantes (dias repetidos o desconocidos);
//   3. relee y comprueba que quedo exactamente lo pedido.
// true = quedo guardado de verdad. Si algo falla devuelve false y lo que habia
// sigue ahi; repetirlo termina el trabajo, porque cada vez parte de lo que hay.

export interface DiaHorarioEditado {
  dia: string
  hora_apertura: string
  hora_cierre: string
  cerrado: boolean
}

type Fila = DiaHorarioEditado & { id: string }
type Cliente = ReturnType<typeof createClient>

// La base devuelve HH:MM:SS y el selector HH:MM.
const hora = (h: string | null | undefined) => (h ?? '').slice(0, 5)
const igual = (a: DiaHorarioEditado, b: DiaHorarioEditado) =>
  hora(a.hora_apertura) === hora(b.hora_apertura) &&
  hora(a.hora_cierre) === hora(b.hora_cierre) &&
  a.cerrado === b.cerrado

export async function guardarHorarios(
  supabase: Cliente,
  restauranteId: string,
  dias: readonly DiaHorarioEditado[]
): Promise<boolean> {
  // Ordenadas por id: dos guardados a la vez conservan la MISMA fila de cada dia.
  const leer = async (): Promise<Fila[] | null> => {
    const { data, error } = await supabase
      .from('horarios')
      .select('id, dia, hora_apertura, hora_cierre, cerrado')
      .eq('restaurante_id', restauranteId)
    if (error) {
      console.error('[horarios] leer:', error.message)
      return null
    }
    return ((data ?? []) as Fila[]).sort((a, b) => (a.id < b.id ? -1 : 1))
  }
  const separar = (filas: Fila[]) => {
    const porDia = new Map<string, Fila>()
    const sobrantes: string[] = []
    for (const f of filas) {
      if (porDia.has(f.dia) || !dias.some((d) => d.dia === f.dia)) sobrantes.push(f.id)
      else porDia.set(f.dia, f)
    }
    return { porDia, sobrantes }
  }

  try {
    const antes = await leer()
    if (!antes) return false
    const { porDia } = separar(antes)

    // Con la sesion vencida un update no da error: cambia cero filas.
    const actualizados = await Promise.all(
      dias.filter((d) => porDia.has(d.dia)).map(async (d) => {
        const { data, error } = await supabase
          .from('horarios')
          .update({ hora_apertura: d.hora_apertura, hora_cierre: d.hora_cierre, cerrado: d.cerrado })
          .eq('id', porDia.get(d.dia)!.id)
          .eq('restaurante_id', restauranteId)
          .select('id')
        if (error) console.error(`[horarios] actualizar ${d.dia}:`, error.message)
        return !error && (data?.length ?? 0) > 0
      })
    )
    if (actualizados.includes(false)) return false

    const faltan = dias.filter((d) => !porDia.has(d.dia))
    if (faltan.length > 0) {
      const { data, error } = await supabase
        .from('horarios')
        .insert(faltan.map((d) => ({
          restaurante_id: restauranteId,
          dia: d.dia,
          hora_apertura: d.hora_apertura,
          hora_cierre: d.hora_cierre,
          cerrado: d.cerrado,
        })))
        .select('id')
      if (error) console.error('[horarios] crear:', error.message)
      if (error || (data?.length ?? 0) !== faltan.length) return false
    }

    let despues = await leer()
    if (!despues) return false
    const { sobrantes } = separar(despues)
    if (sobrantes.length > 0) {
      const { error } = await supabase
        .from('horarios').delete().eq('restaurante_id', restauranteId).in('id', sobrantes)
      if (error) {
        console.error('[horarios] quitar repetidos:', error.message)
        return false
      }
      despues = await leer()
      if (!despues) return false
    }

    const final = separar(despues)
    return final.sobrantes.length === 0 && dias.every((d) => {
      const f = final.porDia.get(d.dia)
      return f !== undefined && igual(f, d)
    })
  } catch (e) {
    console.error('[horarios] guardar:', e)
    return false
  }
}
