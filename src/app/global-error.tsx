'use client'

import './globals.css'
import AlgoFallo from '@/components/AlgoFallo'

// Errores del layout raiz (incluido el widget de onboarding), que error.tsx no
// alcanza. Reemplaza al layout entero, por eso trae su propio html y body.
export default function ErrorGlobal() {
  return (
    <html lang="es">
      <body>
        <AlgoFallo />
      </body>
    </html>
  )
}
