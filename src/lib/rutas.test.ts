import { describe, it, expect } from 'vitest'
import { esRutaDe, RUTAS_ACCESO, RUTAS_DUENO, sinTraduccion } from './rutas'
import { SLUGS_RESERVADOS } from './slug'

describe('sinTraduccion', () => {
  // slug.test.ts ya amarra SLUGS_RESERVADOS a las carpetas de src/app.
  it('toda ruta propia esta clasificada, salvo api y legal', () => {
    const clasificadas = [...RUTAS_DUENO, ...RUTAS_ACCESO].map(r => r.slice(1)).sort()
    expect(clasificadas).toEqual(SLUGS_RESERVADOS.filter(s => s !== 'api' && s !== 'legal').sort())
  })

  it.each(['/dashboard', '/config', '/login', '/registro', '/auth/reset-password'])('bloquea %s', (ruta) => {
    expect(sinTraduccion(ruta)).toBe(true)
  })

  it.each(['/', '/legal', '/la-fonda', '/menu-del-sol', '/qrico', '/login-bar', null])('no bloquea %s', (ruta) => {
    expect(sinTraduccion(ruta)).toBe(false)
  })
})

describe('esRutaDe', () => {
  it('compara el segmento completo', () => {
    expect(esRutaDe('/menu', RUTAS_DUENO)).toBe(true)
    expect(esRutaDe('/menu/x', RUTAS_DUENO)).toBe(true)
    expect(esRutaDe('/menu-del-sol', RUTAS_DUENO)).toBe(false)
  })
})
