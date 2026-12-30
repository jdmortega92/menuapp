'use client'

import { useEffect, useState } from 'react'
import { useRouter } from 'next/navigation'
import { CONTACTO_EMAIL } from '@/lib/contacto'

// Al cambiar el texto, cambiar tambien esta fecha y, en una migracion nueva, el
// default de restaurantes.terminos_version (CIERRE 8): tienen que coincidir.
const ULTIMA_ACTUALIZACION = '30 de diciembre de 2026'

/** Un string es un párrafo; un arreglo, una lista. */
type Seccion = { titulo: string; bloques: (string | string[])[] }

const TERMINOS: Seccion[] = [
  {
    titulo: '1. Quién presta el servicio',
    bloques: [
      `MenuApp es un servicio de Julián David Muñoz Ortega, persona natural, con domicilio en Popayán, Cauca, Colombia. Nos puedes escribir a ${CONTACTO_EMAIL}. Si necesitas el NIT, la dirección de notificaciones o el teléfono, pídelos a ese correo.`,
    ],
  },
  {
    titulo: '2. Aceptación',
    bloques: [
      'Al crear una cuenta aceptas estos términos y la política de privacidad. Si no estás de acuerdo, no crees la cuenta. Debes ser mayor de 18 años y tener autorización para representar al negocio que registras.',
    ],
  },
  {
    titulo: '3. Qué hace MenuApp',
    bloques: [
      'Con MenuApp un negocio crea su menú digital y lo comparte con un código QR o un enlace. Sus clientes ven el menú, arman un pedido y lo envían por WhatsApp o se lo muestran al mesero. MenuApp no recibe el pago de esos pedidos, no los prepara ni los entrega: eso es entre el negocio y su cliente.',
    ],
  },
  {
    titulo: '4. Tu cuenta',
    bloques: [
      'Cuida tu contraseña. Eres responsable de lo que se haga con tu cuenta. Si crees que alguien más la usó, escríbenos de inmediato.',
    ],
  },
  {
    titulo: '5. Planes y precios',
    bloques: [
      'Hay un plan Gratis y dos planes de pago, Básico y Pro, que puedes pagar por mes o por año. El precio que ves antes de pagar es el total, en pesos colombianos. Los pagos los procesa Wompi. No hay permanencia mínima: pagas un periodo y decides si sigues. Si cambiamos un precio, aplica desde tu siguiente pago, nunca al periodo que ya pagaste.',
    ],
  },
  {
    titulo: '6. Renovación',
    bloques: [
      'Tu plan no se renueva solo, a menos que tú lo pidas. La renovación automática es opcional: solo funciona si está disponible, guardas un método de pago y la activas. En ese caso cobramos hasta 3 días antes del vencimiento, y puedes apagarla cuando quieras en Suscripción. Si un cobro automático falla, no lo repetimos para ese periodo.',
    ],
  },
  {
    titulo: '7. Cambios de plan, cancelación y vencimiento',
    bloques: [
      [
        'Si subes de plan, el tiempo que no usaste se convierte en días adicionales del plan nuevo.',
        'Si quieres pasar a un plan de pago menor, puedes hacerlo cuando termine el periodo que pagaste.',
        'Si cancelas, conservas tu plan hasta la fecha que ya pagaste.',
        'Cuando un plan vence, tu cuenta pasa al plan Gratis. No borramos tu contenido, pero tus fotos dejan de mostrarse y pueden aplicarse los demás límites de ese plan.',
      ],
    ],
  },
  {
    titulo: '8. Devoluciones',
    bloques: [
      `Si es tu primer pago en MenuApp, puedes pedir la devolución completa dentro de los 5 días hábiles siguientes, sin explicar el motivo. Escríbenos a ${CONTACTO_EMAIL} desde el correo de tu cuenta. Devolvemos el dinero en máximo 15 días calendario, por el mismo medio de pago o por otro que acordemos, y tu cuenta vuelve al plan Gratis.`,
      'Después de ese plazo, y en las renovaciones, no devolvemos periodos parciales. Un cobro hecho por error siempre se devuelve. Nada de esto limita los derechos que te da la ley, como el retracto y la reversión del pago.',
    ],
  },
  {
    titulo: '9. Tu contenido',
    bloques: [
      'Los textos, precios y fotos que publicas son tuyos. Nos das permiso para mostrarlos en tu menú mientras tengas la cuenta. Eres responsable de que la información sea cierta, de mantener los precios al día, de tener derecho a usar las fotos y de informar a tus clientes sobre alérgenos y otros riesgos de tus productos.',
    ],
  },
  {
    titulo: '10. Uso permitido',
    bloques: [
      'No uses MenuApp para publicar contenido ilegal, engañoso u ofensivo, para vulnerar derechos de otras personas, ni para entrar a cuentas ajenas o afectar el servicio. Si ocurre, podemos suspender la cuenta. Te avisaremos por correo y podrás responder, salvo que haya que actuar de urgencia.',
    ],
  },
  {
    titulo: '11. Propiedad de MenuApp',
    bloques: ['La marca, el diseño y el código de MenuApp son de su autor y están protegidos por la ley.'],
  },
  {
    titulo: '12. Disponibilidad y responsabilidad',
    bloques: [
      'Trabajamos para que MenuApp funcione bien, pero puede tener fallas o interrupciones, propias o de nuestros proveedores. Guarda una copia de lo que sea importante para ti. No respondemos por los pedidos, productos, precios o pagos entre el negocio y sus clientes. En la medida en que la ley lo permita, nuestra responsabilidad por daños se limita a lo que pagaste en los últimos 12 meses. Esto no limita los derechos que la ley te da como consumidor.',
    ],
  },
  {
    titulo: '13. Eliminar tu cuenta',
    bloques: [
      'Puedes eliminar tu cuenta en Configuración. Es inmediato y no se puede deshacer: se borran tu menú, tus fotos, tus estadísticas y tu acceso, y tus códigos QR dejan de funcionar. Pierdes los días pagados que te queden. Si tienes derecho a una devolución, pídela antes. No se puede eliminar la cuenta mientras haya un cobro automático en proceso. Si acabas de pagar, espera la confirmación antes de eliminarla. Solo guardamos los registros que explica la política de privacidad.',
      'Cancelar el plan es distinto: se hace en Suscripción y conserva tu cuenta.',
    ],
  },
  {
    titulo: '14. Cambios a estos términos',
    bloques: [
      'Si cambiamos algo importante, te avisaremos por correo antes de que empiece a aplicar. Si no estás de acuerdo, puedes eliminar tu cuenta.',
    ],
  },
  {
    titulo: '15. Ley aplicable',
    bloques: [
      'Estos términos se rigen por las leyes de Colombia. Primero intentaremos resolver contigo cualquier problema. Si no llegamos a un acuerdo, decidirán los jueces de Popayán, salvo que la ley te permita acudir a otros. También puedes acudir a la Superintendencia de Industria y Comercio: www.sic.gov.co.',
    ],
  },
  {
    titulo: '16. Contacto',
    bloques: [`Escríbenos a ${CONTACTO_EMAIL}.`],
  },
]

const PRIVACIDAD: Seccion[] = [
  {
    titulo: '1. Quién responde por tus datos',
    bloques: [
      `Julián David Muñoz Ortega, persona natural, con domicilio en Popayán, Cauca, Colombia, es el responsable de los datos personales que se tratan en MenuApp. Las consultas y los reclamos se atienden en ${CONTACTO_EMAIL}.`,
    ],
  },
  {
    titulo: '2. Datos de quien registra un negocio',
    bloques: [
      [
        'Cuenta: tu correo y tu contraseña, que se guarda protegida y no podemos ver. Si entras con Google, los datos básicos de esa cuenta.',
        'Negocio: nombre, tipo, ciudad, WhatsApp, dirección, descripción, logo, fotos, menú y horarios.',
        'Pagos: plan, valor, fecha, medio de pago y referencia. No guardamos el número de tu tarjeta. Si guardas un Nequi, conservamos solo una parte del número.',
        'Autorizaciones de pago: qué aceptaste, cuándo, desde qué dirección IP y con qué navegador.',
      ],
    ],
  },
  {
    titulo: '3. Datos de quienes ven un menú',
    bloques: [
      'No pedimos nombre, teléfono ni registro. Guardamos la fecha de la visita, si entraron por QR o por enlace, la mesa, los platos que abrieron y un número aleatorio que dura mientras la pestaña está abierta.',
      'De los pedidos enviados por WhatsApp guardamos la fecha, los productos, el total, si entraron por QR o por enlace y ese mismo número aleatorio. Los pedidos que se muestran al mesero no se guardan. La nota del pedido tampoco: va solo en el mensaje de WhatsApp. De las calificaciones guardamos las estrellas, las etiquetas y el comentario, que se pueden ver en el menú. No escribas datos personales en un comentario.',
      'Cuando envías un pedido por WhatsApp, el negocio recibe tu número y tu mensaje, y es quien responde por esos datos.',
    ],
  },
  {
    titulo: '4. Qué es público',
    bloques: [
      'La información del negocio, el plan que tiene, su menú, sus fotos y sus calificaciones son públicos. Tu correo, tus facturas y tu método de pago no lo son.',
    ],
  },
  {
    titulo: '5. Para qué usamos los datos',
    bloques: [
      'Para crear tu cuenta, mostrar tu menú, procesar tus pagos, enviarte correos del servicio, mostrarte estadísticas, darte soporte, prevenir fraudes y cumplir la ley. No vendemos tus datos ni los usamos para publicidad.',
    ],
  },
  {
    titulo: '6. Con quién los compartimos',
    bloques: [
      'Solo con los proveedores que hacen funcionar MenuApp:',
      [
        'Supabase: base de datos, acceso y fotos.',
        'Vercel: alojamiento de la aplicación.',
        'Wompi: pagos. Recibe tu correo y los datos de tu medio de pago.',
        'Resend: envío de correos.',
        'Zoho: nuestro correo de contacto.',
        'Google: inicio de sesión con Google y tipos de letra. Por los tipos de letra, recibe la dirección IP de quien abre una página.',
      ],
      'Algunos guardan datos fuera de Colombia, por ejemplo en Estados Unidos. También entregamos datos cuando una autoridad lo exige conforme a la ley.',
    ],
  },
  {
    titulo: '7. Tu autorización',
    bloques: [
      'Al crear tu cuenta, después de ver el aviso con los enlaces a estos textos, autorizas este tratamiento, incluido el de proveedores fuera de Colombia. Guardamos la fecha y la versión que aceptaste, y puedes pedirnos esa prueba.',
    ],
  },
  {
    titulo: '8. Tus derechos',
    bloques: [
      `Puedes conocer, actualizar y corregir tus datos, saber cómo los usamos, pedir prueba de tu autorización, revocarla y pedir que los eliminemos. Escríbenos a ${CONTACTO_EMAIL} desde el correo de tu cuenta y cuéntanos qué necesitas. Es gratis.`,
      'Respondemos las consultas en máximo 10 días hábiles y los reclamos en máximo 15 días hábiles. Si necesitamos más tiempo, te diremos por qué y cuándo tendrás respuesta. Si no quedas conforme, puedes acudir a la Superintendencia de Industria y Comercio: www.sic.gov.co.',
    ],
  },
  {
    titulo: '9. Cuánto tiempo los guardamos',
    bloques: [
      'Mientras tengas la cuenta. Si la eliminas, borramos tu negocio, tu menú, tus fotos, los pedidos, las estadísticas y tu acceso. Normalmente es inmediato y, si algo queda a medias, lo terminamos en los días siguientes.',
      'Si hiciste pagos o guardaste un método de pago, conservamos por 10 años un registro privado con tu correo, el nombre del negocio, el plan, las facturas, las autorizaciones con su dirección IP y navegador, y los datos parciales del medio de pago. Sirve para cumplir obligaciones contables y responder reclamos. Si nunca pagaste ni guardaste un método de pago, conservamos un registro mínimo de la cuenta por 30 días.',
      'Los correos ya enviados, los registros técnicos y los datos que tenga Wompi siguen los plazos de cada proveedor.',
    ],
  },
  {
    titulo: '10. Seguridad',
    bloques: [
      'Usamos conexiones cifradas y permisos que impiden que un negocio modifique los datos de otro. Ningún sistema es infalible: si un incidente afecta tus datos, te avisaremos a ti y a la autoridad.',
    ],
  },
  {
    titulo: '11. Cookies',
    bloques: [
      'Usamos solo las necesarias para mantener tu sesión y el almacenamiento del navegador para que el menú y los pedidos funcionen. No usamos cookies de publicidad.',
    ],
  },
  {
    titulo: '12. Menores de edad',
    bloques: ['Las cuentas son solo para mayores de 18 años.'],
  },
  {
    titulo: '13. Cambios a esta política',
    bloques: ['Si cambiamos algo importante, te avisaremos por correo antes de que empiece a aplicar.'],
  },
  {
    titulo: '14. Contacto',
    bloques: [`Escríbenos a ${CONTACTO_EMAIL}.`],
  },
]

function TextoLegal({ titulo, secciones }: { titulo: string; secciones: Seccion[] }) {
  return (
    <div style={{ fontSize: '13px', color: 'var(--text-secondary)', lineHeight: 1.8 }}>
      <div style={{ fontSize: '16px', fontWeight: 500, color: 'var(--text-primary)', marginBottom: '12px' }}>{titulo}</div>
      <div style={{ fontSize: '11px', color: 'var(--text-tertiary)', marginBottom: '16px' }}>Última actualización: {ULTIMA_ACTUALIZACION}</div>

      {secciones.map((s) => (
        <div key={s.titulo}>
          <div style={{ fontSize: '14px', fontWeight: 500, color: 'var(--text-primary)', marginBottom: '8px' }}>{s.titulo}</div>
          {s.bloques.map((b, i) => {
            const marginBottom = i === s.bloques.length - 1 ? '16px' : '8px'
            return Array.isArray(b) ? (
              <ul key={i} style={{ margin: `0 0 ${marginBottom}`, paddingLeft: '18px', listStyle: 'disc' }}>
                {b.map((item) => <li key={item}>{item}</li>)}
              </ul>
            ) : (
              <p key={i} style={{ marginBottom }}>{b}</p>
            )
          })}
        </div>
      ))}
    </div>
  )
}

export default function LegalPage() {
  const router = useRouter()
  const [tab, setTab] = useState<'terminos' | 'privacidad'>('terminos')

  // Enlace directo a una pestaña (?tab=privacidad), desde la frase de aceptación
  // del registro. De window, como /suscripcion, para no exigir un Suspense.
  useEffect(() => {
    if (new URLSearchParams(window.location.search).get('tab') === 'privacidad') setTab('privacidad')
  }, [])

  // Abierta en una pestaña nueva no hay a dónde volver.
  const volver = () => (window.history.length > 1 ? router.back() : router.push('/'))

  return (
    <div style={{ background: 'var(--bg-primary)', minHeight: '100vh' }}>
      <div style={{ maxWidth: '600px', margin: '0 auto', padding: '20px' }}>

        {/* Header */}
        <div style={{ display: 'flex', alignItems: 'center', gap: '10px', marginBottom: '20px' }}>
          <span onClick={volver} style={{ fontSize: '18px', color: 'var(--text-secondary)', cursor: 'pointer' }}>←</span>
          <span style={{ fontSize: '18px', fontWeight: 500 }}>Legal</span>
        </div>

        {/* Tabs */}
        <div style={{ display: 'flex', gap: 0, marginBottom: '24px' }}>
          {['terminos', 'privacidad'].map((t) => (
            <div key={t} onClick={() => setTab(t as typeof tab)}
              style={{
                flex: 1, padding: '10px', textAlign: 'center', fontSize: '13px', cursor: 'pointer',
                fontWeight: tab === t ? 500 : 400,
                color: tab === t ? 'var(--color-info)' : 'var(--text-tertiary)',
                borderBottom: `2px solid ${tab === t ? 'var(--color-info)' : 'var(--border-light)'}`,
              }}>
              {t === 'terminos' ? 'Términos y condiciones' : 'Política de privacidad'}
            </div>
          ))}
        </div>

        {tab === 'terminos'
          ? <TextoLegal titulo="Términos y condiciones de uso" secciones={TERMINOS} />
          : <TextoLegal titulo="Política de privacidad y tratamiento de datos" secciones={PRIVACIDAD} />}

      </div>
    </div>
  )
}
