-- =====================================================================
-- CIERRE 8b (A de 2) - Menu publico sin datos privados
-- Fecha: 2026-12-30  |  Convenciones de 20261020000000..20261230000001.
--
-- COMO CORRERLO: en el Supabase SQL Editor, UNA SECCION A LA VEZ.
-- Orden: 1 -> 2a -> 2b -> 2c.  La 3 es solo emergencia.
--
-- ORDEN DE DESPLIEGUE: ANTES del deploy. Solo agrega funciones: el codigo que
-- esta en linea hoy no las usa y sigue igual.
--
-- QUE HACE:
--  - menu_publico_por_slug: lo que el menu publico necesita de restaurantes y
--    nada mas. No devuelve usuario_id, plan_expira, cobro_automatico ni el resto.
--  - menu_en_gracia: si el menu sigue completo tras vencer el plan (5 dias).
--    Gemela de finDeGracia en src/lib/limiteGratis.ts: si una cambia, cambiar la
--    otra y los casos de la Seccion 2a (los lee limiteGratis.test.ts).
--  - nombres_mis_referidos: el nombre de los restaurantes que el dueno refirio.
--    Hoy sale de la lectura publica que cierra la migracion B.
-- =====================================================================


-- =====================================================================
-- SECCION 1 - FIX (todo o nada, re-ejecutable)
-- =====================================================================
BEGIN;

-- p_hoy entra por parametro para poder probar cada dia. plan_expira se guarda
-- como medianoche UTC de la fecha calendario: se lee en UTC, no en Colombia.
CREATE OR REPLACE FUNCTION public.menu_en_gracia(
  p_plan text, p_fue_pago boolean, p_plan_expira timestamptz, p_hoy date
) RETURNS boolean
LANGUAGE sql IMMUTABLE
SET search_path = ''
AS $$
  SELECT coalesce(
    p_plan = 'gratis'
    AND p_fue_pago
    AND p_hoy BETWEEN (p_plan_expira AT TIME ZONE 'UTC')::date
                  AND (p_plan_expira AT TIME ZONE 'UTC')::date + 5,
    false)
$$;

CREATE OR REPLACE FUNCTION public.menu_publico_por_slug(p_slug text)
RETURNS TABLE (
  id uuid, slug text, nombre text, tipo text, tipo_detalle text, ciudad text,
  direccion text, descripcion text, whatsapp text, logo_url text, banner_url text,
  color_principal text, tema text, tema_fondo text, tema_superficie text,
  plan text, fue_pago boolean, en_gracia boolean
)
LANGUAGE sql STABLE SECURITY DEFINER
SET search_path = ''
AS $$
  SELECT r.id, r.slug::text, r.nombre::text, r.tipo::text, r.tipo_detalle::text,
         r.ciudad::text, r.direccion::text, r.descripcion::text, r.whatsapp::text,
         r.logo_url::text, r.banner_url::text, r.color_principal::text,
         r.tema::text, r.tema_fondo::text, r.tema_superficie::text,
         r.plan::text, coalesce(r.fue_pago, false),
         public.menu_en_gracia(r.plan::text, r.fue_pago, r.plan_expira,
                               (now() AT TIME ZONE 'America/Bogota')::date)
  FROM public.restaurantes r
  WHERE r.slug = p_slug
$$;

CREATE OR REPLACE FUNCTION public.nombres_mis_referidos()
RETURNS TABLE (referido_id uuid, nombre text)
LANGUAGE sql STABLE SECURITY DEFINER
SET search_path = ''
AS $$
  SELECT DISTINCT f.referido_id, d.nombre::text
  FROM public.referidos f
  JOIN public.restaurantes yo ON yo.id = f.referidor_id AND yo.usuario_id = auth.uid()
  JOIN public.restaurantes d ON d.id = f.referido_id
$$;

REVOKE ALL ON FUNCTION public.menu_en_gracia(text, boolean, timestamptz, date) FROM PUBLIC, anon, authenticated;
REVOKE ALL ON FUNCTION public.menu_publico_por_slug(text) FROM PUBLIC;
REVOKE ALL ON FUNCTION public.nombres_mis_referidos() FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.menu_publico_por_slug(text) TO anon, authenticated;
GRANT EXECUTE ON FUNCTION public.nombres_mis_referidos() TO authenticated;

COMMIT;

-- Sin esto la API puede tardar en ver las funciones nuevas.
NOTIFY pgrst, 'reload schema';


-- =====================================================================
-- SECCION 2a - POST-CHECK: la gracia, dia por dia (solo lectura)
-- Esperado: CERO filas. Los mismos casos corren contra el codigo en npm test.
-- =====================================================================
SELECT c.*, public.menu_en_gracia(c.plan, c.fue_pago, c.expira::timestamptz, c.hoy::date) AS dio
FROM (VALUES
  -- casos-gracia: inicio
  ('gratis', true,  '2026-08-07T00:00:00+00:00', '2026-08-06', false),
  ('gratis', true,  '2026-08-07T00:00:00+00:00', '2026-08-07', true),
  ('gratis', true,  '2026-08-07T00:00:00+00:00', '2026-08-08', true),
  ('gratis', true,  '2026-08-07T00:00:00+00:00', '2026-08-12', true),
  ('gratis', true,  '2026-08-07T00:00:00+00:00', '2026-08-13', false),
  ('gratis', true,  '2026-12-29T00:00:00+00:00', '2027-01-03', true),
  ('gratis', true,  '2026-12-29T00:00:00+00:00', '2027-01-04', false),
  ('gratis', true,  '2028-02-26T00:00:00+00:00', '2028-03-02', true),
  ('gratis', true,  '2028-02-26T00:00:00+00:00', '2028-03-03', false),
  ('gratis', false, '2026-08-07T00:00:00+00:00', '2026-08-08', false),
  ('gratis', NULL,  '2026-08-07T00:00:00+00:00', '2026-08-08', false),
  ('gratis', true,  NULL,                        '2026-08-08', false),
  ('basico', true,  '2026-08-07T00:00:00+00:00', '2026-08-08', false),
  ('pro',    true,  '2026-08-07T00:00:00+00:00', '2026-08-08', false)
  -- casos-gracia: fin
) AS c(plan, fue_pago, expira, hoy, espera)
WHERE public.menu_en_gracia(c.plan, c.fue_pago, c.expira::timestamptz, c.hoy::date) IS DISTINCT FROM c.espera;


-- =====================================================================
-- SECCION 2b - POST-CHECK: permisos (solo lectura)
-- Esperado: menu_en_gracia false/false, menu_publico_por_slug true/true,
-- nombres_mis_referidos false/true.
-- =====================================================================
SELECT p.proname,
       has_function_privilege('anon', p.oid, 'EXECUTE') AS anon,
       has_function_privilege('authenticated', p.oid, 'EXECUTE') AS authenticated
FROM pg_proc p
WHERE p.pronamespace = 'public'::regnamespace
  AND p.proname IN ('menu_en_gracia', 'menu_publico_por_slug', 'nombres_mis_referidos')
ORDER BY 1;


-- =====================================================================
-- SECCION 2c - POST-CHECK: todos los menus se encuentran (solo lectura)
-- Esperado: restaurantes = encontrados.
-- =====================================================================
SELECT count(*) AS restaurantes, count(m.id) AS encontrados
FROM public.restaurantes r
LEFT JOIN LATERAL public.menu_publico_por_slug(r.slug) m ON true;


-- =====================================================================
-- SECCION 3 - ROLLBACK (SOLO EMERGENCIA, todo comentado)
-- Correr PRIMERO el rollback de la migracion B y volver el codigo al deploy
-- anterior: el codigo nuevo no funciona sin menu_publico_por_slug.
-- =====================================================================
-- BEGIN;
-- DROP FUNCTION public.menu_publico_por_slug(text);
-- DROP FUNCTION public.nombres_mis_referidos();
-- DROP FUNCTION public.menu_en_gracia(text, boolean, timestamptz, date);
-- COMMIT;
