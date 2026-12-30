import { describe, it, expect, vi } from 'vitest'
import { readFileSync } from 'node:fs'
import { leerBorradoEnPantalla, marcarBorradoEnPantalla, suscribirBorrado } from './borradoEnPantalla'

const fuente = (ruta: string) => readFileSync(new URL(`../../${ruta}`, import.meta.url), 'utf8')

describe('borrado en pantalla', () => {
  it('avisa al entrar y al salir, y deja de avisar al desuscribirse', () => {
    const avisar = vi.fn()
    const salir = suscribirBorrado(avisar)
    marcarBorradoEnPantalla(true)
    expect(leerBorradoEnPantalla()).toBe(true)
    marcarBorradoEnPantalla(false)
    expect(leerBorradoEnPantalla()).toBe(false)
    expect(avisar).toHaveBeenCalledTimes(2)
    salir()
    marcarBorradoEnPantalla(true)
    expect(avisar).toHaveBeenCalledTimes(2)
    marcarBorradoEnPantalla(false)
  })

  it('la pantalla de borrado lo anuncia y el widget lo obedece', () => {
    const pantalla = fuente('components/EliminarCuenta.tsx')
    expect(pantalla.slice(pantalla.indexOf('function ResultadoEliminar'))).toContain('useAnunciarBorrado()')
    expect(fuente('components/OnboardingProvider.tsx')).toMatch(/if \([^)]*borrando\) return null/)
  })
})
