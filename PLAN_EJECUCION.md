# Plan de ejecución: lo que falta (hoy 2026-12-16, inicio de clases 2027-01-11)

Quedan 26 días. Orden pensado para tener algo usable en clase lo antes posible y dejar lo opcional al final.

## Decisiones de diseño (a confirmar por Juan)

- **Almacenamiento:** Supabase (Postgres). Plan gratuito: 2 proyectos, 500 MB, **se pausa tras 7 días sin actividad** (fuentes de terceros; confirmar en la página oficial al crear el proyecto). Durante el semestre hay uso diario; ojo con vacaciones.
- **Profesor:** Supabase Auth (correo + contraseña, creada por Juan en el panel de Supabase; yo nunca la manejo). Reglas RLS: solo el profesor autenticado lee y escribe todo.
- **Estudiante:** sin cuenta de Supabase. Entra con código + clave por una función SQL (`security definer`) que verifica la huella de la clave (pgcrypto) y entrega un token de sesión (guardado como huella). Todas sus operaciones pasan por funciones SQL que validan el token y solo tocan datos de ese código. Las tablas no admiten acceso directo con la clave pública.
- **Claves:** el navegador solo recibe la URL del proyecto y la clave pública `anon`. **Nunca se usa ni se pide la `service_role`.**
- **Privacidad:** el servidor solo guarda códigos anónimos. Nombres y matrículas siguen solo en el navegador de Juan. La matrícula de una solicitud se borra al aprobar.
- **Tiempo real:** sondeo (5 s en el panel, 10 s los comentarios). Sin Realtime.

## Fases

### F0. Cierre de lo ya hecho (hoy)
- [ ] Subir Python a Pages y verificarlo en la página real.
- [ ] Añadir `py/` al flujo de despliegue si hace falta (el sed de versión no aplica, no hay index en `py/`).

### F1. Almacenamiento real (desbloquea todo)
- [ ] Juan crea cuenta y proyecto Supabase; me da URL y clave `anon`; crea su usuario profesor en Authentication.
- [ ] Esquema SQL en `supabase/schema.sql`: cursos, secciones, desafíos, estudiantes (huella de clave), solicitudes, instantáneas, eventos, comentarios, sesiones.
- [ ] Funciones SQL del estudiante: login, cargar, guardar (instantánea + eventos), latido, comentarios, solicitar inscripción.
- [ ] Reglas RLS del profesor.
- [ ] Juan ejecuta el SQL en el editor de Supabase.
- [ ] `SupabaseSource` del estudiante (mismo contrato que `SimSource`).
- [ ] `SupabaseSource` del panel (mismo contrato que `DemoSource`).
- [ ] Configuración en un `config.js` con URL y clave pública; el modo simulado sigue disponible sin configuración.
- **Prueba:** panel y estudiante en dos navegadores; el estudiante escribe y el profesor lo ve en 5 s; el profesor comenta y el estudiante lo ve en 10 s; un estudiante no puede leer datos de otro (prueba negativa con otro código).

### F2. Acceso del profesor
- [ ] Pantalla de entrada del panel (correo y contraseña de Supabase Auth); cerrar sesión; el panel sin sesión no muestra nada.
- [ ] Quitar la insignia «DATOS SIMULADOS» cuando hay conexión real.
- **Prueba:** abrir el panel sin sesión y comprobar que no trae datos (ni por la API directa).

### F3. Python en el panel y cursos reales
- [ ] El visor del panel distingue lenguaje (resaltado Python/C#).
- [ ] Crear en Supabase el curso de Programación II (C#) y el de Fundamentos (Python), con sus secciones.
- **Prueba:** un estudiante de cada lenguaje visible en su sección.

### F4. Crear y editar desafíos desde el panel
- [ ] Formulario: título, enunciado, lenguaje, archivos iniciales, apertura y cierre, visibilidad.
- [ ] El estudiante recibe su desafío activo desde el servidor (hoy es fijo).
- **Prueba:** crear un desafío, activarlo y verlo aparecer en el estudiante.

### F5. Ejecutar el código del estudiante desde el panel
- [ ] Botón «Ejecutar» en el detalle: usa el mismo ejecutor (C# o Python) en una ventana aislada, con consola.
- **Prueba:** ejecutar un envío con y sin entrada de consola.

### F6. Solidez antes de clase
- [ ] Prueba de carga: 25 estudiantes simulados guardando y ejecutando; medir peso de instantáneas y consultas.
- [ ] Reducir instantáneas (guardar solo cambios relevantes, límite por estudiante) según la medición.
- [ ] Mensajes de error de C# en español y menos ruido de nulos.
- [ ] Respaldo de nombres/matrículas: recordatorio y descarga con fecha.
- [ ] Regeneración de claves y desactivación probadas de extremo a extremo.
- [ ] Ensayo general: Juan y 2-3 voluntarios o dispositivos propios, en una clase corta.

### F7. Opcional (si queda tiempo)
- Comparar entregas / similitud; exportar resultados; más librerías de Python.

## Calendario orientativo

| Fechas | Fases |
|---|---|
| 16-18 dic | F0, F1 (SQL y fuente del estudiante) |
| 19-23 dic | F1 (fuente del panel), F2 |
| 24 dic-3 ene | F3, F4 (con descanso de fiestas) |
| 4-7 ene | F5, F6 |
| 8-10 ene | Ensayo general y correcciones |
| 11 ene | Inicio de clases |

## Riesgos
- Pausa del plan gratuito por inactividad (vacaciones).
- Normativa o política institucional sobre telemetría de estudiantes: no verificada.
- Peso de instantáneas con 25 estudiantes: sin medir hasta F6.
- Sin copias de seguridad en el plan gratuito: exportar datos periódicamente.
