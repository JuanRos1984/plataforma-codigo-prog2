// Worker: aloja el runtime .NET (Roslyn + ejecución). La lectura de consola bloquea con Atomics.wait.
import { dotnet } from './_framework/dotnet.js';

let flag, data, exportsHost;

// Ensamblados contra los que se compila (lista curada = también limita lo que el estudiante puede usar)
const REFS = ['System.Private.CoreLib', 'System.Runtime', 'System.Console', 'System.Collections',
  'System.Collections.Concurrent', 'System.Linq', 'System.Text.RegularExpressions', 'System.Threading',
  'System.Threading.Tasks', 'System.Runtime.Extensions', 'System.Memory', 'System.ComponentModel',
  'System.ObjectModel', 'System.Text.Json', 'System.Collections.Immutable', 'System.Linq.Expressions',
  'System.Diagnostics.Debug', 'System.Runtime.InteropServices', 'System.Text.Encoding.Extensions',
  'System.IO', 'System.Threading.Tasks.Extensions', 'System.Globalization', 'System.Reflection'];

self.onmessage = async (e) => {
  const m = e.data;
  try {
    if (m.type === 'init') {
      flag = new Int32Array(m.sab, 0, 2);
      data = new Uint8Array(m.sab, 8);
      const t0 = performance.now();
      const { setModuleImports, getAssemblyExports, getConfig } = await dotnet.withDiagnosticTracing(false).create();
      setModuleImports('worker.js', {
        emitOut: (text, isErr) => postMessage({ type: 'out', text, err: isErr }),
        readLine: () => {
          Atomics.store(flag, 0, 0);
          postMessage({ type: 'needInput' });
          Atomics.wait(flag, 0, 0);
          const len = Atomics.load(flag, 1);
          Atomics.store(flag, 0, 0);
          if (len < 0) return null;
          return new TextDecoder().decode(data.slice(0, len));
        }
      });
      const cfg = getConfig();
      exportsHost = (await getAssemblyExports(cfg.mainAssemblyName)).Host;
      const t1 = performance.now();
      const base = new URL('./_framework/', self.location.href).href;
      const n = await exportsHost.Init(base, REFS);
      postMessage({ type: 'ready', refs: n, bootMs: Math.round(t1 - t0), refsMs: Math.round(performance.now() - t1) });
    } else if (m.type === 'run') {
      const t0 = performance.now();
      const res = JSON.parse(exportsHost.Compile(JSON.stringify(m.files)));
      postMessage({ type: 'compiled', ok: res.ok, diagnostics: res.diagnostics, ms: Math.round(performance.now() - t0) });
      if (res.ok) {
        const err = await exportsHost.Run();
        postMessage({ type: 'finished', error: err });
      }
    }
  } catch (ex) {
    postMessage({ type: 'fatal', error: String(ex && ex.stack || ex) });
  }
};
