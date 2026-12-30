import Link from 'next/link'

// CIERRE 8: la frase de aceptacion, en TODO camino que crea un restaurante
// (/registro con correo, /registro paso 2 con Google y /completa-perfil). Cada
// alta guarda restaurantes.terminos_version por default de la base, y eso solo
// prueba algo si la frase estaba a la vista.
// Tambien junto a cada boton de Google (/registro y /login): ese clic ya crea el
// usuario de Auth, antes de llegar al formulario.
// Se abre en otra pestana: salir de la pagina borraria lo escrito en el formulario.
const estiloEnlace = { color: 'var(--color-info)', textDecoration: 'none' }

export default function AceptacionLegal({ accion = 'Al crear tu cuenta' }: { accion?: string }) {
  return (
    <div style={{ fontSize: '11px', color: 'var(--text-tertiary)', textAlign: 'center', marginTop: '12px' }}>
      {accion} aceptas nuestros{' '}
      <Link href="/legal?tab=terminos" target="_blank" rel="noopener" style={estiloEnlace}>términos y condiciones</Link>
      {' '}y{' '}
      <Link href="/legal?tab=privacidad" target="_blank" rel="noopener" style={estiloEnlace}>política de privacidad</Link>
    </div>
  )
}
