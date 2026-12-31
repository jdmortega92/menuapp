import { readFileSync } from 'node:fs'
import { describe, it, expect } from 'vitest'
import { estadoRestaurante, type LecturaRestaurante } from './estadoRestaurante'

const leida = (c: Partial<LecturaRestaurante> = {}): LecturaRestaurante => ({
  sesionCargando: false, hayUsuario: true, restaurante: null, hayError: false, validando: false, ...c,
})

describe('estadoRestaurante', () => {
  it('sin restaurante: solo con una lectura buena y terminada', () => {
    expect(estadoRestaurante(leida())).toEqual({ errorRestaurante: false, sinRestaurante: true })
  })
  it.each<[string, Partial<LecturaRestaurante>]>([
    ['sesion cargando', { sesionCargando: true }],
    ['sin usuario', { hayUsuario: false }],
    ['restaurante sin leer', { restaurante: undefined }],
    ['leyendo', { restaurante: undefined, validando: true }],
    ['null viejo mientras se relee', { validando: true }],
    ['tiene restaurante', { restaurante: { id: 'r1' } }],
  ])('%s: ni "no tiene" ni error', (_n, c) => {
    expect(estadoRestaurante(leida(c))).toEqual({ errorRestaurante: false, sinRestaurante: false })
  })
  it.each([[undefined], [null]])('lectura fallida con %s en cache: error, nunca "no tiene"', (restaurante) => {
    expect(estadoRestaurante(leida({ restaurante, hayError: true }))).toEqual({ errorRestaurante: true, sinRestaurante: false })
  })
  it('fallo al refrescar con el restaurante en cache: se sigue mostrando', () => {
    expect(estadoRestaurante(leida({ restaurante: { id: 'r1' }, hayError: true })).errorRestaurante).toBe(false)
  })
})

// Las dos paginas usan esa respuesta y no una propia.
it('/dashboard y /completa-perfil se mandan la una a la otra solo con esa respuesta', () => {
  const leer = (ruta: string) => readFileSync(new URL(`../app/${ruta}/page.tsx`, import.meta.url), 'utf8')
  const panel = leer('dashboard')
  expect(panel).toContain("if (sinRestaurante) router.replace('/completa-perfil')")
  expect(panel).not.toContain('const sinRestaurante')
  const perfil = leer('completa-perfil')
  expect(perfil).toContain("if (rest) router.replace('/dashboard')")
  expect(perfil).toContain('if (sinRestaurante) setMostrarForm(true)')
})
