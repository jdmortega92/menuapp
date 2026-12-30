-- =====================================================================
-- CIERRE 8b (B de 2) - Cerrar la lectura publica de restaurantes
-- Fecha: 2026-12-30  |  Convenciones de 20261020000000..20261231000000.
--
-- COMO CORRERLO: en el Supabase SQL Editor, UNA SECCION A LA VEZ.
-- Orden: 0a -> 0b -> 0c -> 1 -> 2 -> 3.  La 4 es solo emergencia.
--
-- ORDEN DE DESPLIEGUE: AL DIA SIGUIENTE del deploy. Una pestana abierta con el
-- codigo viejo lee la tabla directo y veria "Restaurante no encontrado" hasta
-- recargar.
--
-- QUE HACE: quita las politicas SELECT con USING (true) de restaurantes. Con
-- ellas cualquiera leia usuario_id, plan_expira, cobro_automatico y el resto de
-- TODOS los restaurantes. El dueno sigue leyendo y editando la suya ("Restaurante
-- propio"), el servidor usa service_role, y el menu usa menu_publico_por_slug.
-- No se quita el privilegio SELECT de la tabla: las politicas de otras tablas
-- consultan restaurantes y fallarian con error en vez de dar cero filas.
-- =====================================================================


-- =====================================================================
-- SECCION 0a - PRE-CHECK: politicas de hoy (solo lectura). GUARDAR EL RESULTADO.
-- Esperado: "Restaurante propio" (ALL, usuario_id = auth.uid()) y dos SELECT con
-- lectura = true. Si aparece otra cosa, parar.
-- =====================================================================
SELECT policyname, permissive, roles, cmd, qual AS lectura, with_check
FROM pg_policies
WHERE schemaname = 'public' AND tablename = 'restaurantes'
ORDER BY cmd, policyname;


-- =====================================================================
-- SECCION 0b - PRE-CHECK: politicas de OTRAS tablas que consultan restaurantes
-- sin mirar al dueno (solo lectura)
-- Esperado: CERO filas. Una fila aqui es una politica que hoy funciona para el
-- visitante gracias a la lectura publica y dejaria de funcionar: parar.
-- =====================================================================
SELECT schemaname, tablename, policyname, roles, cmd, qual, with_check
FROM pg_policies
WHERE NOT (schemaname = 'public' AND tablename = 'restaurantes')
  AND (coalesce(qual, '') || coalesce(with_check, '')) ILIKE '%restaurantes%'
  AND (coalesce(qual, '') || coalesce(with_check, '')) NOT ILIKE '%auth.uid()%';


-- =====================================================================
-- SECCION 0c - PRE-CHECK: vistas, y funciones que corren con permisos del dueno de
-- la base, que consultan restaurantes y puede usar un visitante o una cuenta
-- (solo lectura). Se saltan las politicas: seguirian mostrando datos despues.
-- Esperado: solo menu_publico_por_slug y nombres_mis_referidos. Si aparece otra,
-- parar y mandar el resultado.
-- =====================================================================
SELECT 'vista' AS tipo, v.schemaname || '.' || v.viewname AS nombre
FROM pg_views v
WHERE v.schemaname = 'public' AND v.definition ILIKE '%restaurantes%'
  AND (has_table_privilege('anon', format('%I.%I', v.schemaname, v.viewname), 'SELECT')
    OR has_table_privilege('authenticated', format('%I.%I', v.schemaname, v.viewname), 'SELECT'))
UNION ALL
SELECT 'funcion', p.oid::regprocedure::text
FROM pg_proc p
WHERE p.pronamespace = 'public'::regnamespace AND p.prosecdef
  AND p.prorettype <> 'trigger'::regtype
  AND p.prosrc ILIKE '%restaurantes%'
  AND (has_function_privilege('anon', p.oid, 'EXECUTE')
    OR has_function_privilege('authenticated', p.oid, 'EXECUTE'));


-- =====================================================================
-- SECCION 1 - FIX (todo o nada, re-ejecutable)
-- Se detiene sin cambiar nada si falta la funcion de la migracion A, si no queda
-- la politica del dueno, o si queda otra lectura abierta.
-- =====================================================================
DO $fix$
DECLARE
  p record;
BEGIN
  IF to_regprocedure('public.menu_publico_por_slug(text)') IS NULL THEN
    RAISE EXCEPTION 'Falta menu_publico_por_slug: correr primero 20261231000000';
  END IF;

  IF NOT (SELECT relrowsecurity FROM pg_class WHERE oid = 'public.restaurantes'::regclass) THEN
    RAISE EXCEPTION 'restaurantes no tiene RLS activo: quitar politicas no cerraria nada';
  END IF;

  FOR p IN
    SELECT policyname FROM pg_policies
    WHERE schemaname = 'public' AND tablename = 'restaurantes'
      AND cmd = 'SELECT' AND permissive = 'PERMISSIVE'
      AND btrim(qual, '() ') = 'true'
  LOOP
    EXECUTE format('DROP POLICY %I ON public.restaurantes', p.policyname);
    RAISE NOTICE 'politica quitada: %', p.policyname;
  END LOOP;

  IF NOT EXISTS (
    SELECT 1 FROM pg_policies
    WHERE schemaname = 'public' AND tablename = 'restaurantes'
      AND cmd IN ('ALL', 'SELECT') AND permissive = 'PERMISSIVE'
      AND qual ILIKE '%auth.uid()%' AND qual ILIKE '%usuario_id%'
  ) THEN
    RAISE EXCEPTION 'No hay politica de lectura del dueno: nadie podria entrar a su cuenta';
  END IF;

  IF EXISTS (
    SELECT 1 FROM pg_policies
    WHERE schemaname = 'public' AND tablename = 'restaurantes'
      AND cmd IN ('ALL', 'SELECT') AND permissive = 'PERMISSIVE'
      AND (qual NOT ILIKE '%auth.uid()%' OR qual NOT ILIKE '%usuario_id%')
  ) THEN
    RAISE EXCEPTION 'Queda otra politica de lectura que no mira al dueno: revisar 0a';
  END IF;
END
$fix$;


-- =====================================================================
-- SECCION 2 - POST-CHECK: politicas (solo lectura)
-- Esperado: solo "Restaurante propio".
-- =====================================================================
SELECT policyname, roles, cmd, qual AS lectura
FROM pg_policies
WHERE schemaname = 'public' AND tablename = 'restaurantes';


-- =====================================================================
-- SECCION 3 - PROBE (rollback garantizado)
-- Visitante, dueno y alta nueva. Termina SIEMPRE en RAISE EXCEPTION: nada queda
-- escrito. El alta usa el lugar del restaurante de prueba, borrado dentro de la
-- misma prueba y recuperado por el rollback.
-- =====================================================================
DO $probe$
DECLARE
  v_id    uuid := 'c8a8c0d2-5887-4dd2-a37a-266fe4b856bf';
  v       public.restaurantes%ROWTYPE;
  v_slug  text := 'probe-cierre8b-' || substr(md5(random()::text), 1, 8);
  v_n     int;
  v_borrado text;
  r_a text; r_b text; r_c text; r_d text; r_e text; r_f text; r_g text;
BEGIN
  SELECT * INTO v FROM public.restaurantes WHERE id = v_id;
  IF NOT FOUND OR v.usuario_id IS NULL THEN
    RAISE EXCEPTION 'PROBE: no existe el restaurante % o no tiene usuario_id', v_id;
  END IF;

  -- Visitante
  PERFORM set_config('request.jwt.claims', '{"role":"anon"}', true);
  SET LOCAL ROLE anon;
  BEGIN
    SELECT count(*) INTO v_n FROM public.restaurantes;
    r_a := v_n::text;
  EXCEPTION WHEN OTHERS THEN r_a := SQLSTATE || ' ' || SQLERRM;
  END;
  BEGIN
    SELECT count(*) INTO v_n FROM public.menu_publico_por_slug(v.slug);
    r_b := v_n::text;
  EXCEPTION WHEN OTHERS THEN r_b := SQLSTATE || ' ' || SQLERRM;
  END;
  BEGIN
    INSERT INTO public.visitas_menu (restaurante_id, origen, fecha, session_id)
    VALUES (v_id, 'enlace', (now() AT TIME ZONE 'America/Bogota')::date, '00000000-0000-4000-8000-00000000008b');
    r_c := 'OK';
  EXCEPTION WHEN OTHERS THEN r_c := SQLSTATE || ' ' || SQLERRM;
  END;
  BEGIN
    INSERT INTO public.pedidos_whatsapp (restaurante_id, origen, fecha, total, session_id, productos)
    VALUES (v_id, 'enlace', (now() AT TIME ZONE 'America/Bogota')::date, 0, '00000000-0000-4000-8000-00000000008b', '[]');
    r_d := 'OK';
  EXCEPTION WHEN OTHERS THEN r_d := SQLSTATE || ' ' || SQLERRM;
  END;
  RESET ROLE;

  -- Dueno: ve su fila y ninguna otra
  PERFORM set_config('request.jwt.claims',
                     json_build_object('sub', v.usuario_id, 'role', 'authenticated')::text, true);
  SET LOCAL ROLE authenticated;
  BEGIN
    SELECT count(*) || ' (ajenas ' || count(*) FILTER (WHERE usuario_id <> v.usuario_id) || ')'
      INTO r_e FROM public.restaurantes;
  EXCEPTION WHEN OTHERS THEN r_e := SQLSTATE || ' ' || SQLERRM;
  END;
  RESET ROLE;

  -- Alta nueva, igual que /registro: insertar, leer el id y guardar su config
  SET LOCAL ROLE service_role;
  v_borrado := public.eliminar_restaurante_con_archivo(v.usuario_id, 'probe@example.com');
  RESET ROLE;
  SET LOCAL ROLE authenticated;
  BEGIN
    INSERT INTO public.restaurantes (usuario_id, nombre, tipo, ciudad, whatsapp, slug, idioma)
    VALUES (v.usuario_id, v.nombre, v.tipo, v.ciudad, v.whatsapp, v_slug, v.idioma);
    SELECT count(*) INTO v_n FROM public.restaurantes WHERE usuario_id = v.usuario_id;
    r_f := v_n::text;
  EXCEPTION WHEN OTHERS THEN r_f := SQLSTATE || ' ' || SQLERRM;
  END;
  BEGIN
    INSERT INTO public.config_restaurante (restaurante_id)
    SELECT r.id FROM public.restaurantes r WHERE r.slug = v_slug
    ON CONFLICT (restaurante_id) DO UPDATE SET restaurante_id = excluded.restaurante_id;
    GET DIAGNOSTICS v_n = ROW_COUNT;
    r_g := v_n::text;
  EXCEPTION WHEN OTHERS THEN r_g := SQLSTATE || ' ' || SQLERRM;
  END;

  RAISE EXCEPTION '%', format(
    E'PROBE (rollback garantizado) restaurante=%s\n'
    'a. visitante lee la tabla:       expected 0,             got %s\n'
    'b. visitante abre el menu:       expected 1,             got %s\n'
    'c. visitante registra la visita: expected OK,            got %s\n'
    'd. visitante registra pedido:    expected OK,            got %s\n'
    'e. dueno lee la tabla:           expected 1 (ajenas 0),  got %s\n'
    'f. alta nueva y su lectura:      expected 1,             got %s\n'
    'g. config de la cuenta nueva:    expected 1,             got %s\n'
    '(lugar para el alta: %s. Si dice cobro_..., f y g no prueban nada)',
    v_id, r_a, r_b, r_c, r_d, r_e, r_f, r_g, v_borrado);
END
$probe$;


-- =====================================================================
-- SECCION 4 - ROLLBACK (SOLO EMERGENCIA, todo comentado)
-- Reabre la lectura publica de TODAS las columnas. Una politica basta: las dos
-- que habia hacian lo mismo.
-- Si hay que volver el codigo al deploy anterior, correr esto ANTES: el codigo
-- viejo lee la tabla y mostraria "Restaurante no encontrado" en todos los menus.
-- =====================================================================
-- CREATE POLICY "Lectura publica de restaurantes" ON public.restaurantes
--   FOR SELECT USING (true);
