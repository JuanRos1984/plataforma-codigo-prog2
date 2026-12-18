-- Desafíos de EJEMPLO para probar la plataforma de punta a punta.
-- Ejecútalo en Supabase → SQL Editor. Luego edita título/enunciado a tu gusto
-- (próximamente desde el panel). Es repetible: no duplica.
insert into public.challenges (id, section_id, title, statement, mode, visible) values
  ('prog2-c1', 'prog2-s1', 'Singleton: configuración global',
   E'Desafío de ejemplo.\n\nImplementa una clase de configuración global con el patrón Singleton: una sola instancia, acceso mediante una propiedad estática y constructor privado. Desde Program.cs, muestra que dos referencias apuntan a la misma instancia.\n\nCada clase va en su propio archivo (botón +).',
   'sync', true),
  ('fund-c1', 'fund-s1', 'Promedio de notas',
   E'Desafío de ejemplo.\n\nPide tres notas por consola, calcula el promedio y muestra si el estudiante aprueba (promedio mayor o igual a 70).\n\nUsa input(), int() o float() y un if/else.',
   'sync', true)
on conflict (id) do nothing;
