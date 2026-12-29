import { describe, it, expect } from 'vitest'
import { readdirSync } from 'node:fs'
import { join } from 'node:path'
import { SLUGS_RESERVADOS, generarSlug } from './slug'

describe('SLUGS_RESERVADOS', () => {
  it('coincide con las carpetas reales de src/app', () => {
    const carpetas = readdirSync(join(process.cwd(), 'src/app'), { withFileTypes: true })
      .filter(d => d.isDirectory() && /^[a-z0-9-]+$/.test(d.name)) // sin [slug], (grupos) ni _privadas
      .map(d => d.name)
    expect([...SLUGS_RESERVADOS].sort()).toEqual(carpetas.sort())
  })
})

describe('generarSlug', () => {
  it('un nombre normal queda igual que siempre y no lleva ciudad', () => {
    expect(generarSlug('La Fogata', 'Bogotá')).toBe('la-fogata')
    expect(generarSlug('  ¡Café & Té Ñoño!  ', 'Cali')).toBe('cafe-te-nono')
    expect(generarSlug('Menú del día', 'Cali')).toBe('menu-del-dia')
  })

  it.each(SLUGS_RESERVADOS.map(s => [s]))('el nombre "%s" nunca da la ruta de la app', (reservado) => {
    const slug = generarSlug(reservado, 'Bogotá')
    expect(slug).toBe(`${reservado}-bogota`)
    expect(SLUGS_RESERVADOS).not.toContain(slug)
  })

  it('detecta el choque después de normalizar tildes y mayúsculas', () => {
    expect(generarSlug('MENÚ', 'Bogotá')).toBe('menu-bogota')
    expect(generarSlug('Completa Perfil', 'Medellín')).toBe('completa-perfil-medellin')
  })

  it('un nombre sin letras ni números latinos no da un slug vacío', () => {
    expect(generarSlug('寿司', 'Bogotá')).toBe('negocio-bogota')
    expect(generarSlug('!!!', '???')).toBe('negocio-restaurante')
    expect(generarSlug('Menú', '')).toBe('menu-restaurante')
  })
})
