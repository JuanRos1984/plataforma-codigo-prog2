const $ = (id) => document.getElementById(id);
$('isol').textContent = self.crossOriginIsolated ? 'consola real ✔' : 'sin aislamiento ✘';

// ---------- telemetría ----------
const tele = [];
function log(kind, extra = '') {
  tele.push({ t: Date.now(), file: current, kind, extra });
  $('tele').insertAdjacentHTML('beforeend', `<div>${new Date().toLocaleTimeString()} ${current ?? ''} ${kind} ${extra}</div>`);
  $('tele').scrollTop = 1e9;
}

// ---------- Monaco ----------
let monaco, editor, current = null;
const models = new Map();            // nombre -> { model, state }
const STARTER = {
  'Program.cs': 'Console.Write("Tu nombre: ");\nvar nombre = Console.ReadLine();\nConsole.WriteLine($"Hola, {nombre}!");\n'
};
const NAME_RE = /^[A-Za-z_][A-Za-z0-9_]*\.cs$/;

require.config({ paths: { vs: 'vendor/monaco/vs' } });
await new Promise((res) => require(['vs/editor/editor.main'], res));
monaco = self.monaco;
editor = monaco.editor.create($('editor'), {
  theme: 'vs-dark', automaticLayout: true, fontSize: 15, minimap: { enabled: false }, scrollBeyondLastLine: false,
  contextmenu: false, dragAndDrop: false, dropIntoEditor: { enabled: false }, pasteAs: { enabled: false },
  copyWithSyntaxHighlighting: false, tabSize: 4, insertSpaces: true, snippetSuggestions: 'none'
});

// Bloqueo de pegado: eventos DOM en captura, atajos de Monaco y verificación posterior
const host = $('editor');
for (const ev of ['paste', 'drop', 'contextmenu', 'dragover', 'dragenter']) {
  host.addEventListener(ev, (e) => { e.preventDefault(); e.stopImmediatePropagation(); if (ev === 'paste' || ev === 'drop') log('BLOQUEADO:' + ev); }, true);
}
host.addEventListener('beforeinput', (e) => {
  if (/^insertFrom(Paste|Drop|Yank)|^insertReplacementText/.test(e.inputType)) { e.preventDefault(); e.stopImmediatePropagation(); log('BLOQUEADO:' + e.inputType); }
}, true);
const K = monaco.KeyMod, C = monaco.KeyCode;
editor.addCommand(K.CtrlCmd | C.KeyV, () => log('BLOQUEADO:atajo-pegar'));
editor.addCommand(K.Shift | C.Insert, () => log('BLOQUEADO:atajo-pegar'));
editor.onDidPaste(() => { log('PEGADO-DETECTADO', 'deshecho'); editor.trigger('plataforma', 'undo', null); });
editor.onDidChangeModelContent((e) => {
  if (e.isUndoing || e.isRedoing) return;
  for (const c of e.changes) if (c.text.length > 40 && !/^\s*$/.test(c.text)) log('RAFAGA', c.text.length + ' caracteres');
});

// ---------- archivos y pestañas ----------
function addFile(name, text = '') {
  const model = monaco.editor.createModel(text, 'csharp', monaco.Uri.parse('file:///' + name));
  models.set(name, { model, state: null });
}
function show(name) {
  if (current && models.has(current)) models.get(current).state = editor.saveViewState();
  current = name; const m = models.get(name);
  editor.setModel(m.model); if (m.state) editor.restoreViewState(m.state); editor.focus(); tabs();
}
function tabs() {
  const t = $('tabs'); t.innerHTML = '';
  for (const name of models.keys()) {
    const d = document.createElement('div'); d.className = 'tab' + (name === current ? ' on' : '');
    const s = document.createElement('span'); s.textContent = name; d.append(s);
    if (name !== 'Program.cs') {
      const x = document.createElement('button'); x.className = 'x'; x.textContent = '×'; x.title = 'Eliminar archivo';
      x.onclick = (ev) => { ev.stopPropagation(); removeFile(name); }; d.append(x);
    }
    d.onclick = () => show(name); t.append(d);
  }
}
function removeFile(name) {
  const m = models.get(name);
  if (m.model.getValue().trim() && !confirm(`¿Eliminar ${name}? Se perderá su contenido.`)) return;
  m.model.dispose(); models.delete(name); log('ARCHIVO-ELIMINADO', name);
  if (current === name) { current = null; show(models.keys().next().value); } else tabs();
}
function openNew() { $('newname').style.display = 'inline-block'; $('newname').value = ''; $('newerr').textContent = ''; $('newname').focus(); }
function closeNew() { $('newname').style.display = 'none'; $('newerr').textContent = ''; }
$('add').onclick = openNew;
$('newname').addEventListener('keydown', (e) => {
  if (e.key === 'Escape') return closeNew();
  if (e.key !== 'Enter') return;
  let n = $('newname').value.trim(); if (n && !n.toLowerCase().endsWith('.cs')) n += '.cs';
  if (!NAME_RE.test(n)) { $('newerr').textContent = 'Nombre no válido: letras, números y _, sin espacios (ej. Gato.cs)'; return; }
  if ([...models.keys()].some((k) => k.toLowerCase() === n.toLowerCase())) { $('newerr').textContent = 'Ya existe ese archivo'; return; }
  addFile(n); log('ARCHIVO-CREADO', n); closeNew(); show(n);
});
$('newname').addEventListener('paste', (e) => { e.preventDefault(); log('BLOQUEADO:paste-nombre'); });

for (const [n, t] of Object.entries(STARTER)) addFile(n, t);
show('Program.cs');

// ---------- worker / consola ----------
const out = $('out'); let worker, sab, flag, data;
function print(text, cls = '') { const s = document.createElement('span'); s.className = cls; s.textContent = text; out.append(s); out.scrollTop = 1e9; }
function start() {
  $('run').disabled = true; $('status').textContent = 'cargando el entorno de ejecución…';
  sab = new SharedArrayBuffer(8 + 65536); flag = new Int32Array(sab, 0, 2); data = new Uint8Array(sab, 8);
  worker = new Worker('worker.js', { type: 'module' });
  worker.onmessage = (e) => {
    const m = e.data;
    if (m.type === 'ready') { $('run').disabled = false; $('status').textContent = `listo · entorno ${m.bootMs} ms · ${m.refs} referencias`; }
    else if (m.type === 'out') print(m.text, m.err ? 'e' : '');
    else if (m.type === 'needInput') { $('stdin').disabled = false; $('stdin').focus(); }
    else if (m.type === 'compiled') { m.diagnostics.forEach((d) => print(d + '\n', 'e')); print(m.ok ? `— compilado en ${m.ms} ms —\n` : '— errores de compilación —\n', 'i'); if (!m.ok) $('run').disabled = false; }
    else if (m.type === 'finished') { if (m.error) print(m.error + '\n', 'e'); print('— fin —\n', 'i'); $('run').disabled = false; $('stdin').disabled = true; }
    else if (m.type === 'fatal') { print('FATAL: ' + m.error + '\n', 'e'); $('status').textContent = 'error fatal'; }
  };
  worker.postMessage({ type: 'init', sab });
}
$('stdin').addEventListener('keydown', (e) => {
  if (e.key !== 'Enter') return;
  const line = $('stdin').value; $('stdin').value = ''; $('stdin').disabled = true; print(line + '\n', 'i');
  const bytes = new TextEncoder().encode(line); data.set(bytes); Atomics.store(flag, 1, bytes.length); Atomics.store(flag, 0, 1); Atomics.notify(flag, 0);
});
$('run').onclick = () => {
  const files = [...models].map(([name, m]) => ({ name, text: m.model.getValue() }));
  out.textContent = ''; $('run').disabled = true; log('EJECUTAR', files.length + ' archivo(s)'); worker.postMessage({ type: 'run', files });
};
$('stop').onclick = () => { worker.terminate(); print('\n— detenido; reiniciando el entorno —\n', 'i'); log('DETENER'); start(); };
start();
