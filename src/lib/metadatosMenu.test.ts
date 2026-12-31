import { describe, expect, it } from 'vitest'
import { limpiarTexto, logoCompartible, metadatosMenu } from './metadatosMenu'
import type { DatosMenu } from './lecturasMenu'

const copia = (r: object = {}) => ({ restaurante: { id: 'r', nombre: 'La Fogata', tipo: 'restaurante', ciudad: 'Cali', plan: 'pro', logo_url: 'https://x/logo.jpg', descripcion: '', ...r } }) as DatosMenu

describe('metadatosMenu', () => {
  it('habla del restaurante, nunca de MenuApp', () => {
    const m = metadatosMenu('la-fogata', copia())
    expect(m).toMatchObject({
      title: 'La Fogata | Menú', description: 'Mira el menú de La Fogata, Restaurante en Cali.',
      openGraph: { siteName: 'La Fogata', url: 'https://menuapp.com.co/la-fogata', images: [{ url: 'https://menuapp.com.co/la-fogata/imagen' }] },
    })
    expect(JSON.stringify(m)).not.toContain('MenuApp')
    expect(JSON.stringify(metadatosMenu('x', null))).not.toContain('MenuApp')
  })
  it('usa la descripción del dueño, en una línea y recortada', () => {
    expect(metadatosMenu('x', copia({ descripcion: 'Carne\n\n a la   brasa' })).description).toBe('Carne a la brasa')
    expect([...metadatosMenu('x', copia({ descripcion: 'ñ'.repeat(500) })).description!]).toHaveLength(160)
  })
  it('limpia lo que no se ve y no parte un emoji', () => {
    expect(limpiarTexto('a\u202Eb\u0000c', 20)).toBe('a b c')
    expect(limpiarTexto('🍕🍕🍕', 2)).toBe('🍕…')
  })
  it('el logo solo en planes pagos, como en el menú', () => {
    expect(logoCompartible(copia().restaurante)).toBe('https://x/logo.jpg')
    expect(logoCompartible(copia({ plan: 'gratis' }).restaurante)).toBeNull()
  })
})
