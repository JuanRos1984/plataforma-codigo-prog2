// Worker de Python (Pyodide). Entrada real con Atomics.wait; interrupción con setInterruptBuffer.
import { loadPyodide } from './pyodide/pyodide.mjs';
let py, flag, data, intr;
const dec = new TextDecoder(), enc = new TextEncoder();
const say = (text, err = false) => postMessage({ type: 'out', text, err });

function readLine() {
  postMessage({ type: 'needInput' });
  while (Atomics.wait(flag, 0, 0, 250) === 'timed-out') { /* espera; el tiempo de espera deja ver cancelaciones */ }
  const cancel = Atomics.load(flag, 0) === 2, n = Atomics.load(flag, 1);
  const line = cancel ? '' : dec.decode(data.slice(0, n));
  Atomics.store(flag, 0, 0);
  if (cancel) py.checkInterrupt();                 // lanza KeyboardInterrupt dentro de input()
  return line;
}

// Quita del traceback los marcos internos de Pyodide: el estudiante solo ve su código.
function limpiar(msg) {
  const parts = msg.split(/(?=^  File ")/m);
  if (parts.length < 2) return msg;
  const keep = parts.filter((p, i) => i === 0 || !/^  File "\/lib\/python[^"]*(_pyodide|pyodide)/.test(p));
  return keep.join('');
}

onmessage = async (e) => {
  const m = e.data;
  try {
    if (m.type === 'init') {
      const t0 = performance.now();
      flag = new Int32Array(m.sab, 0, 2); data = new Uint8Array(m.sab, 8); intr = new Int32Array(m.isab);
      py = await loadPyodide({ indexURL: new URL('./pyodide/', self.location.href).href });
      py.setInterruptBuffer(intr);
      const mk = (err) => { const d = new TextDecoder(); return { isatty: false, write(b) { say(d.decode(b, { stream: true }), err); return b.length; } }; };
      py.setStdout(mk(false)); py.setStderr(mk(true)); py.setStdin({ stdin: readLine });
      postMessage({ type: 'ready', bootMs: Math.round(performance.now() - t0), version: py.version, python: py.runPython('import sys; sys.version.split()[0]') });
    } else if (m.type === 'run') {
      Atomics.store(intr, 0, 0); Atomics.store(flag, 0, 0);
      const names = m.files.map((f) => f.name);
      for (const f of m.files) py.FS.writeFile(f.name, enc.encode(f.text));
      // olvidar módulos del estudiante de ejecuciones anteriores
      py.runPython(`import sys\nfor _n in ${JSON.stringify(names.map((n) => n.replace(/\.py$/, '')))}:\n    sys.modules.pop(_n, None)\nimport importlib; importlib.invalidate_caches()`);
      const main = m.files.find((f) => f.name === 'main.py');
      const globals = py.toPy({ __name__: '__main__' });
      let error = null;
      try { await py.runPythonAsync(main.text, { globals, filename: 'main.py' }); }
      catch (err) { error = limpiar(String(err.message ?? err)); }
      globals.destroy();
      postMessage({ type: 'finished', error });
    }
  } catch (err) { postMessage({ type: 'fatal', error: String(err?.stack ?? err) }); }
};
