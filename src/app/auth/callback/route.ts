import { createServerClient } from '@supabase/ssr'
import { cookies } from 'next/headers'
import { NextResponse } from 'next/server'

export async function GET(request: Request) {
  const { searchParams, origin } = new URL(request.url)
  const code = searchParams.get('code')

  if (code) {
    const cookieStore = await cookies()
    const supabase = createServerClient(
      process.env.NEXT_PUBLIC_SUPABASE_URL!,
      process.env.NEXT_PUBLIC_SUPABASE_ANON_KEY!,
      {
        cookies: {
          getAll() {
            return cookieStore.getAll()
          },
          setAll(cookiesToSet) {
            cookiesToSet.forEach(({ name, value, options }) => {
              cookieStore.set(name, value, options)
            })
          },
        },
      }
    )

    const { error } = await supabase.auth.exchangeCodeForSession(code)

    if (!error) {
      const { data: { user } } = await supabase.auth.getUser()
      if (user) {
        const { data: rest, error: errRest } = await supabase
          .from('restaurantes')
          .select('id')
          .eq('usuario_id', user.id)
          .maybeSingle()

        // Una lectura fallida no es "no tiene restaurante" (CIERRE 6b): mandaria a
        // un dueno al registro. /dashboard muestra el error con reintento.
        if (errRest) {
          console.error('[auth/callback] lectura del restaurante fallo:', errRest.message)
        }
        if (rest || errRest) {
          return NextResponse.redirect(`${origin}/dashboard`)
        } else {
          return NextResponse.redirect(`${origin}/registro?paso=2&google=1`)
        }
      }
    }
  }

  return NextResponse.redirect(`${origin}/login?error=auth`)
}