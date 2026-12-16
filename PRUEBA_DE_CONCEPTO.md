# Fase 0 – Prueba de concepto (2026-12-16)

Objetivo: comprobar si se puede compilar y ejecutar C# (.NET 10) con consola interactiva dentro del
navegador del estudiante, con el pegado bloqueado, sin servidor de ejecución.

## Cómo está armado
- `runner/` – proyecto `Microsoft.NET.Sdk.WebAssembly` (net10.0) con Roslyn (`Microsoft.CodeAnalysis.CSharp`).
  - `Host.cs`: compila varios archivos `.cs` en memoria, los ejecuta y redirige `Console` (salida y entrada) a JS.
  - `wwwroot/worker.js`: el runtime .NET corre en un Web Worker. `Console.ReadLine` bloquea con
    `Atomics.wait` sobre un `SharedArrayBuffer` hasta que la página entrega la línea.
  - `wwwroot/index.html` + `main.js`: editor (textarea), pestañas por archivo, consola, entrada, telemetría.
- `serve.mjs`: servidor estático local con cabeceras COOP/COEP (necesarias para `SharedArrayBuffer`).

## Cómo probarlo
```powershell
cd runner
dotnet publish -c Release
node ..\serve.mjs bin\Release\net10.0\publish\wwwroot 8123   # abrir http://localhost:8123/
```

## Resultados (probado en el navegador integrado, servidor local)
| Prueba | Resultado |
|---|---|
| Compilar varios archivos (`Program.cs` + `Greeter.cs`) | OK |
| `Console.ReadLine` bloqueante real | OK (entrada interactiva, varias lecturas) |
| LINQ, `List<T>`, `Lazy<T>` (Singleton), interfaces (Strategy) | OK |
| `async/await` + `Task.Delay` mezclado con `ReadLine` | OK (tras corregir el punto de entrada, ver abajo) |
| Excepción no controlada | OK, muestra traza |
| Error de compilación | OK, muestra `Program.cs(1,10): error CS1003…` (mensajes en inglés) |
| Pegar (evento, Ctrl+V real, soltar, menú contextual) | Bloqueado y registrado en telemetría |
| Detener un `while(true){}` | OK: se termina el worker y el runtime reinicia en ~1 s |
| Primer compilado tras cargar | ~1,5 s; compilados siguientes ~0,1 s |
| Arranque del runtime + carga de referencias (local) | ~0,5 s + ~0,5 s |
| Descarga inicial (sin AOT ni recorte) | 10,6 MB Brotli / 13,3 MB gzip / 34 MB sin comprimir |

## Hallazgos que condicionan el diseño
1. **Aislamiento de origen cruzado obligatorio** para el `ReadLine` bloqueante. El servidor debe enviar
   `Cross-Origin-Opener-Policy: same-origin` y `Cross-Origin-Embedder-Policy: require-corp`.
   **GitHub Pages no permite configurar cabeceras.** Solución implementada: `wwwroot/coi-sw.js`, un service
   worker propio que añade las cabeceras a las respuestas; `index.html` lo registra y recarga una vez.
   **Verificado (2026-12-16)** en Edge real contra un servidor sin cabeceras (`node serve.mjs <carpeta> 8124 --plain`):
   la página queda aislada y el flujo completo (arranque, compilar, `ReadLine`) funciona.
   **No funciona en el navegador integrado de la app Claude** (bloquea service workers), sólo en navegadores normales.
   **Verificado también en GitHub Pages real (2026-12-16)**: https://juanros1984.github.io/plataforma-codigo-prog2/
   Edge real, perfil nuevo (carga en frío): aislado ✔, runtime listo en ~4,5 s + ~1,6 s de referencias,
   primer compilado ~2,4 s, `ReadLine` y salida correctos (`Doble: 42`). Pages no envía COOP/COEP; comprime con gzip
   (Microsoft.CodeAnalysis.CSharp.dll: 7,1 MB -> 2,5 MB). Despliegue por GitHub Actions (`.github/workflows/pages.yml`).
2. **`await` en el programa del estudiante**: el compilador genera un `<Main>` sincrónico que bloquea y
   falla en WASM ("Cannot wait on monitors"). Se resuelve invocando el método asíncrono real
   (`<Main>$` / `Main`) y esperándolo con `await` (ver `Host.Run`).
3. **Usings implícitos**: se agrega un archivo `GlobalUsings.g.cs` (System, IO, Collections.Generic, Linq,
   Threading, Threading.Tasks) para igualar el comportamiento de un proyecto de consola .NET 10.
4. **Hilos reales** (`Thread`, `Task.Run` con espera bloqueante, `lock` con contención) no funcionan en este
   modo de un solo hilo. Relevante para patrones que usen concurrencia (p. ej. Singleton thread-safe se
   puede escribir pero no demostrar con carreras reales).
5. **Referencias**: lista curada de 23 ensamblados (en `worker.js`); lo que no esté ahí no compila.
   Sin NuGet, sin `.csproj`.
6. Un bucle infinito congela el worker, no la página; el botón Detener lo mata y reinicia.

## Pendiente / sin verificar
- Hosting real (cabeceras COOP/COEP, compresión Brotli/gzip) y tiempos de carga en conexión de estudiante.
- Qué APIs del framework son útiles para "fundamentos de .NET" y cuáles no funcionan en el navegador
  (archivos reales, red, hilos, fecha/zona horaria con `InvariantGlobalization`).
- Editor real (Monaco) con resaltado y autocompletado; hoy es un `<textarea>`.
- Almacenamiento, inscripción, códigos personales y panel del docente.
