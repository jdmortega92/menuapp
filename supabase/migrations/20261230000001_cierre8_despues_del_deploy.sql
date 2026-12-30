-- =====================================================================
-- CIERRE 8 (2 de 2) - Permisos, version de terminos y notas de pedidos
-- Fecha: 2026-12-30  |  Convenciones de 20261020000000..20261230000000.
--
-- COMO CORRERLO: en el Supabase SQL Editor, UNA SECCION A LA VEZ.
-- Orden: 0a -> 0b -> 1 -> 2a -> 2b -> 3.  La 4 es solo emergencia.
--
-- ORDEN DE DESPLIEGUE: DESPUES del deploy. El codigo viejo borra restaurantes
-- desde el navegador y guarda la nota de cada pedido.
--
-- QUE HACE:
--  - Quita DELETE sobre restaurantes al navegador: borrar la fila directo se
--    llevaba en cascada facturas y consentimientos sin pasar por el archivo.
--  - Quita INSERT, UPDATE y DELETE sobre facturas, consentimientos_pago,
--    datos_facturacion y suscripciones. Ningun codigo de navegador las escribe
--    (revisado en src/ el 2026-12-30): el navegador solo LEE facturas, y las
--    escrituras van por service_role.
--  - Cada cuenta nueva guarda terminos_version = '2026-12-30'.
--  - Borra las notas ya guardadas en pedidos_whatsapp.
--
-- terminos_version TIENE QUE COINCIDIR con la fecha que muestra /legal. Cuando
-- el texto cambie, cambiar el default en una migracion nueva.
-- =====================================================================


-- =====================================================================
-- SECCION 0a - PRE-CHECK: privilegios de hoy (solo lectura)
-- =====================================================================
SELECT rol, t AS tabla,
       has_table_privilege(rol, 'public.' || t, 'SELECT') AS lee,
       has_table_privilege(rol, 'public.' || t, 'INSERT') AS inserta,
       has_table_privilege(rol, 'public.' || t, 'UPDATE') AS actualiza,
       has_table_privilege(rol, 'public.' || t, 'DELETE') AS borra
FROM unnest(ARRAY['anon', 'authenticated']) AS rol,
     unnest(ARRAY['restaurantes', 'facturas', 'consentimientos_pago',
                  'datos_facturacion', 'suscripciones']) AS t
ORDER BY t, rol;


-- =====================================================================
-- SECCION 0b - PRE-CHECK: notas guardadas y su fecha mas reciente. Si la mas
-- reciente es posterior al deploy, es una pestana con el codigo viejo.
-- =====================================================================
SELECT count(*) AS notas, max(created_at) AS mas_reciente
FROM public.pedidos_whatsapp
WHERE nota IS NOT NULL;


-- =====================================================================
-- SECCION 1 - FIX (todo o nada, re-ejecutable)
-- El borrado de notas NO se puede deshacer.
-- =====================================================================
BEGIN;

REVOKE DELETE ON public.restaurantes FROM anon, authenticated;

REVOKE INSERT, UPDATE, DELETE
  ON public.facturas, public.consentimientos_pago,
     public.datos_facturacion, public.suscripciones
  FROM anon, authenticated;

-- El default aplica aunque el navegador no tenga permiso sobre la columna (igual
-- que plan). Las cuentas existentes siguen en NULL: no aceptaron este texto.
ALTER TABLE public.restaurantes ALTER COLUMN terminos_version SET DEFAULT '2026-12-30';

UPDATE public.pedidos_whatsapp SET nota = NULL WHERE nota IS NOT NULL;

COMMIT;


-- =====================================================================
-- SECCION 2a - POST-CHECK: privilegios (solo lectura)
-- Esperado: borra false en todo; en las otras cuatro tablas, inserta y actualiza
-- false. lee NO cambia respecto a 0a (/facturas la necesita).
-- =====================================================================
SELECT rol, t AS tabla,
       has_table_privilege(rol, 'public.' || t, 'SELECT') AS lee,
       has_table_privilege(rol, 'public.' || t, 'INSERT') AS inserta,
       has_table_privilege(rol, 'public.' || t, 'UPDATE') AS actualiza,
       has_table_privilege(rol, 'public.' || t, 'DELETE') AS borra
FROM unnest(ARRAY['anon', 'authenticated']) AS rol,
     unnest(ARRAY['restaurantes', 'facturas', 'consentimientos_pago',
                  'datos_facturacion', 'suscripciones']) AS t
ORDER BY t, rol;


-- =====================================================================
-- SECCION 2b - POST-CHECK: notas y default (solo lectura)
-- Esperado: notas 0, default '2026-12-30'::text. Repetir al dia siguiente: una
-- pestana abierta desde antes del deploy todavia puede guardar una nota. Si
-- aparece alguna, volver a correr la Seccion 1.
-- =====================================================================
SELECT (SELECT count(*) FROM public.pedidos_whatsapp WHERE nota IS NOT NULL) AS notas,
       (SELECT column_default FROM information_schema.columns
         WHERE table_schema = 'public' AND table_name = 'restaurantes'
           AND column_name = 'terminos_version') AS default_terminos;


-- =====================================================================
-- SECCION 3 - PROBE (rollback garantizado)
-- Como el dueno del restaurante de prueba (authenticated). Termina SIEMPRE en
-- RAISE EXCEPTION: nada queda escrito. El INSERT de la prueba c se hace con el
-- lugar libre: la fila vieja se borra antes con la funcion, y todo se revierte.
-- =====================================================================
DO $probe$
DECLARE
  v_id      uuid := 'c8a8c0d2-5887-4dd2-a37a-266fe4b856bf';
  v         public.restaurantes%ROWTYPE;
  v_slug    text := 'probe-cierre8-' || substr(md5(random()::text), 1, 8);
  v_rows    int;
  v_borrado text;
  r_a text; r_b text; r_c text; r_d text;
BEGIN
  SELECT * INTO v FROM public.restaurantes WHERE id = v_id;
  IF NOT FOUND OR v.usuario_id IS NULL THEN
    RAISE EXCEPTION 'PROBE: no existe el restaurante % o no tiene usuario_id', v_id;
  END IF;

  PERFORM set_config('request.jwt.claims',
                     json_build_object('sub', v.usuario_id, 'role', 'authenticated')::text, true);
  SET LOCAL ROLE authenticated;

  -- a. el dueno ya no puede borrar su fila directo
  BEGIN
    DELETE FROM public.restaurantes WHERE id = v_id;
    GET DIAGNOSTICS v_rows = ROW_COUNT;
    r_a := 'OK rows=' || v_rows;
  EXCEPTION WHEN OTHERS THEN r_a := SQLSTATE;
  END;

  -- b. ni borrar sus facturas
  BEGIN
    DELETE FROM public.facturas WHERE restaurante_id = v_id;
    GET DIAGNOSTICS v_rows = ROW_COUNT;
    r_b := 'OK rows=' || v_rows;
  EXCEPTION WHEN OTHERS THEN r_b := SQLSTATE;
  END;

  -- Liberar el usuario_id (UNIQUE) para probar un alta.
  RESET ROLE;
  SET LOCAL ROLE service_role;
  v_borrado := public.eliminar_restaurante_con_archivo(v.usuario_id, 'probe@example.com');
  RESET ROLE;
  SET LOCAL ROLE authenticated;

  -- c. un alta normal guarda la version sola
  BEGIN
    INSERT INTO public.restaurantes (usuario_id, nombre, tipo, ciudad, whatsapp, slug, idioma)
    VALUES (v.usuario_id, v.nombre, v.tipo, v.ciudad, v.whatsapp, v_slug, v.idioma);
    SELECT terminos_version INTO r_c FROM public.restaurantes WHERE slug = v_slug;
  EXCEPTION WHEN OTHERS THEN r_c := SQLSTATE || ' ' || SQLERRM;
  END;

  -- d. y el navegador no puede cambiarla
  BEGIN
    UPDATE public.restaurantes SET terminos_version = 'otra' WHERE slug = v_slug;
    GET DIAGNOSTICS v_rows = ROW_COUNT;
    r_d := 'OK rows=' || v_rows;
  EXCEPTION WHEN OTHERS THEN r_d := SQLSTATE;
  END;

  RAISE EXCEPTION '%', format(
    E'PROBE (rollback garantizado) restaurante=%s borrado previo=%s\n'
    'a. DELETE restaurantes:      expected 42501,      got %s\n'
    'b. DELETE facturas:          expected 42501,      got %s\n'
    'c. alta, terminos_version:   expected 2026-12-30, got %s\n'
    'd. UPDATE terminos_version:  expected 42501,      got %s',
    v_id, v_borrado, r_a, r_b, r_c, r_d);
END
$probe$;


-- =====================================================================
-- SECCION 4 - ROLLBACK (SOLO EMERGENCIA, todo comentado)
-- Las notas borradas no vuelven. RLS sigue sin politicas de escritura en las
-- cuatro tablas de pagos, asi que devolver esos grants no abre nada por si solo;
-- devolver DELETE en restaurantes SI reabre el borrado sin archivo.
-- =====================================================================
-- BEGIN;
-- GRANT DELETE ON public.restaurantes TO anon, authenticated;
-- GRANT INSERT, UPDATE, DELETE
--   ON public.facturas, public.consentimientos_pago,
--      public.datos_facturacion, public.suscripciones
--   TO anon, authenticated;
-- ALTER TABLE public.restaurantes ALTER COLUMN terminos_version DROP DEFAULT;
-- COMMIT;
