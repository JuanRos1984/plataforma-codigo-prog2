import { source, REAL, DEMO, DEMO_PY } from './student-data.js?v=__V__';
const $ = (id) => document.getElementById(id);
$('isol').textContent = self.crossOriginIsolated ? 'consola real ✔' : 'sin aislamiento ✘';

// ---------- acceso (correo + código + aviso de telemetría) ----------
const SKEY = 'plataforma.sesion.v1';
async function loginFlow() {
  const saved = JSON.parse(localStorage.getItem(SKEY) || 'null');
  if (saved?.token) { try { const loaded = await source.load(saved.token); return { token: saved.token, info: loaded.info ?? saved.info, email: saved.email, loaded }; } catch { localStorage.removeItem(SKEY); } }
  if (REAL) $('gsim').textContent = ''; else $('gsim').textContent = source.label + `. Para probar: ${DEMO.email} / ${DEMO.code} (C#) o ${DEMO_PY.email} / ${DEMO_PY.code} (Python).`;
  $('greq').onclick = () => { $('gform').style.display = 'none'; $('greqf').style.display = 'block'; $('gid').focus(); };
  $('gback').onclick = () => { $('greqf').style.display = 'none'; $('gform').style.display = 'block'; };
  $('gsend').onclick = async () => { const r = await source.requestEnrollment($('gid').value); $('greqmsg').style.color = r.ok ? '#7c7' : '#f77'; $('greqmsg').textContent = r.ok ? 'Solicitud enviada. Tu profesor te enviará tu código.' : 'Escribe tu correo institucional completo.'; };
  return new Promise((resolve) => {
    const go = async () => {
      if (!$('gok').checked) { $('gerr').textContent = 'Debes aceptar el registro para continuar.'; return; }
      const email = $('gmail').value.trim().toLowerCase();
      let r; try { r = await source.login(email, $('gkey').value); } catch (e) { $('gerr').textContent = 'No se pudo conectar: ' + e.message; return; }
      if (!r.ok) { $('gerr').textContent = r.reason; return; }
      localStorage.setItem(SKEY, JSON.stringify({ token: r.token, info: r.info, email, acepto: new Date().toISOString() }));
      resolve({ token: r.token, info: r.info, email, loaded: await source.load(r.token) });
    };
    $('gin').onclick = go; $('gkey').addEventListener('keydown', (e) => { if (e.key === 'Enter') go(); });
  });
}
const TITLE = 'Plataforma de código';
const sessionP = loginFlow();                      // el aviso aparece de inmediato mientras Monaco carga

// ---------- telemetría ----------
const tele = []; let sentIdx = 0, comments = [], seen = new Set(), decos = [];
function log(kind, extra = '') {
  tele.push({ t: Date.now(), file: current, kind, extra });
  $('tele').insertAdjacentHTML('beforeend', `<div>${new Date().toLocaleTimeString()} ${current ?? ''} ${kind} ${extra}</div>`);
  $('tele').scrollTop = 1e9;
}

// ---------- Monaco ----------
let monaco, editor, current = null;
const models = new Map();            // nombre -> { model, state }
// Adaptadores por lenguaje: lo único que cambia entre C# y Python
const LANGS = {
  csharp: { id: 'cs', monaco: 'csharp', ext: '.cs', main: 'Program.cs', example: 'Gato.cs', worker: 'worker.js', label: 'C#',
    nameRe: /^[A-Za-z_][A-Za-z0-9_]*\.cs$/, starter: 'Console.Write("Tu nombre: ");\nvar nombre = Console.ReadLine();\nConsole.WriteLine($"Hola, {nombre}!");\n' },
  python: { id: 'py', monaco: 'python', ext: '.py', main: 'main.py', example: 'gato.py', worker: 'py/worker.js', label: 'Python',
    nameRe: /^[A-Za-z_][A-Za-z0-9_]*\.py$/, reserved: new Set('random math json time datetime os sys string collections statistics re copy typing itertools functools io csv turtle decimal fractions operator'.split(' ')), starter: 'nombre = input("Tu nombre: ")\nprint(f"Hola, {nombre}!")\n' }
};
let L = LANGS.csharp;                                   // se fija al iniciar sesión según el curso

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
editor.addCommand(K.CtrlCmd | C.Enter, () => requestRun());   // Monaco usaría Ctrl+Enter para insertar una línea
editor.onDidPaste(() => { log('PEGADO-DETECTADO', 'deshecho'); editor.trigger('plataforma', 'undo', null); });
editor.onDidChangeModelContent((e) => {
  scheduleSave();
  if (e.isUndoing || e.isRedoing) return;
  for (const c of e.changes) if (c.text.length > 40 && !/^\s*$/.test(c.text)) log('RAFAGA', c.text.length + ' caracteres');
});

// ---------- archivos y pestañas ----------
function addFile(name, text = '') {
  const model = monaco.editor.createModel(text, L.monaco, monaco.Uri.parse('file:///' + name));
  models.set(name, { model, state: null });
}
function show(name) {
  if (current && models.has(current)) models.get(current).state = editor.saveViewState();
  current = name; const m = models.get(name);
  editor.setModel(m.model); if (m.state) editor.restoreViewState(m.state); editor.focus(); tabs(); decorate();
}
function tabs() {
  const t = $('tabs'); t.innerHTML = '';
  for (const name of models.keys()) {
    const d = document.createElement('div'); d.className = 'tab' + (name === current ? ' on' : '');
    const s = document.createElement('span'); s.textContent = name; d.append(s);
    if (name !== L.main) {
      const x = document.createElement('button'); x.className = 'x'; x.textContent = '×'; x.title = 'Eliminar archivo';
      x.onclick = (ev) => { ev.stopPropagation(); removeFile(name); }; d.append(x);
    }
    d.onclick = () => show(name); t.append(d);
  }
}
function removeFile(name) {
  const m = models.get(name);
  if (m.model.getValue().trim() && !confirm(`¿Eliminar ${name}? Se perderá su contenido.`)) return;
  m.model.dispose(); models.delete(name); log('ARCHIVO-ELIMINADO', name); scheduleSave();
  if (current === name) { current = null; show(models.keys().next().value); } else tabs();
}
function openNew() { $('newname').style.display = 'inline-block'; $('newname').value = ''; $('newerr').textContent = ''; $('newname').focus(); }
function closeNew() { $('newname').style.display = 'none'; $('newerr').textContent = ''; }
$('add').onclick = openNew;
$('newname').addEventListener('keydown', (e) => {
  if (e.key === 'Escape') return closeNew();
  if (e.key !== 'Enter') return;
  let n = $('newname').value.trim(); if (n && !n.toLowerCase().endsWith(L.ext)) n += L.ext;
  if (!L.nameRe.test(n)) { $('newerr').textContent = `Nombre no válido: letras, números y _, sin espacios (ej. ${L.example})`; return; }
  if (L.reserved?.has(n.slice(0, -L.ext.length).toLowerCase())) { $('newerr').textContent = 'Ese nombre es de un módulo de Python y lo taparía (p. ej. random.py). Elige otro.'; return; }
  if ([...models.keys()].some((k) => k.toLowerCase() === n.toLowerCase())) { $('newerr').textContent = 'Ya existe ese archivo'; return; }
  addFile(n); log('ARCHIVO-CREADO', n); closeNew(); show(n); scheduleSave();
});
$('newname').addEventListener('paste', (e) => { e.preventDefault(); log('BLOQUEADO:paste-nombre'); });

// ---------- sesión: restaurar trabajo, guardado automático, comentarios ----------
const session = await sessionP; const { token } = session;
L = LANGS[session.info.challenge.language] ?? LANGS.csharp; $('newname').placeholder = 'nombre' + L.ext; document.title = TITLE;
$('gate').style.display = 'none';
$('etitle').textContent = 'Desafío: ' + session.info.challenge.title; $('etext').textContent = session.info.challenge.statement;
$('wcode').textContent = session.email ?? session.info.code;
$('logout').onclick = async () => { await flush(); localStorage.removeItem(SKEY); location.reload(); };
const savedFiles = session.loaded.files;
if (savedFiles?.length) { const f = [...savedFiles].sort((a, b) => (b.name === L.main) - (a.name === L.main)); for (const x of f) addFile(x.name, x.text); if (!models.has(L.main)) addFile(L.main, L.starter); }
else if (session.info.challenge.starter?.length) { for (const x of session.info.challenge.starter) addFile(x.name, x.text); if (!models.has(L.main)) addFile(L.main, L.starter); }
else addFile(L.main, L.starter);
if (!session.info.challenge.id) { $('saved').textContent = '⚠ sin desafío activo: lo que escribas no se guarda'; $('saved').style.color = '#e90'; }
show([...models.keys()][0]);
log('SESION-INICIADA');

let saveT = null;
const snapFiles = () => [...models].map(([name, m]) => ({ name, text: m.model.getValue() }));
function scheduleSave() { clearTimeout(saveT); saveT = setTimeout(() => flush(), 3000); }
async function flush(run = null) {
  clearTimeout(saveT); if (!session.info.challenge.id) return; const n = tele.length; const events = tele.slice(sentIdx, n).filter((e) => e.kind !== 'EJECUTAR').map(({ t, kind, extra }) => ({ t, kind, extra }));
  try { const active = await source.save(token, { challengeId: session.info.challenge.id, files: snapFiles(), events, run }); checkChallenge(active); sentIdx = n; $('saved').textContent = '✔ guardado ' + new Date().toLocaleTimeString(); $('saved').style.color = '#6a6'; }
  catch (e) {
    if (/sesion_invalida/.test(String(e.message))) { localStorage.removeItem(SKEY); alert('Tu sesión ya no es válida (clave cambiada o acceso desactivado). Vuelve a entrar.'); location.reload(); return; }
    $('saved').textContent = '⚠ sin guardar; reintentando…'; $('saved').style.color = '#e90'; scheduleSave();
  }
}
setInterval(() => source.ping(token).then(checkChallenge).catch(() => {}), 20000);
// el profesor activó otro desafío: se avisa y el estudiante decide cuándo cambiar (su trabajo ya está guardado)
let changed = false;
function checkChallenge(activeId) {
  if (changed || !activeId || activeId === session.info.challenge.id) return;
  changed = true; $('newch').style.display = 'block';
}
$('newch').onclick = async () => { await flush(); location.reload(); };
window.addEventListener('pagehide', () => { flush(); });

const unread = () => comments.filter((c) => !seen.has(c.id));
const SEEN_KEY = 'plataforma.vistos.' + session.info.code;
seen = new Set(JSON.parse(localStorage.getItem(SEEN_KEY) || '[]'));
function decorate() {
  if (!editor || !current) return;
  decos = editor.deltaDecorations(decos, comments.filter((c) => c.file === current && c.line >= 1).map((c) => ({ range: new monaco.Range(c.line, 1, c.line, 1), options: { isWholeLine: true, className: 'comline', hoverMessage: { value: '💬 ' + c.text } } })));
}
function renderComs() {
  const b = $('badge'), n = unread().length; b.style.display = n ? 'inline' : 'none'; b.textContent = n;
  document.title = (n ? `(${n}) ` : '') + TITLE;
  const box = $('coms'); box.replaceChildren();
  if (!comments.length) { box.textContent = 'Aún no tienes comentarios de tu profesor.'; }
  [...comments].sort((a, b) => b.t - a.t).forEach((c) => {
    const d = document.createElement('div'); d.className = 'com' + (seen.has(c.id) ? '' : ' new');
    const h = document.createElement('small'); h.textContent = `${new Date(c.t).toLocaleString()} · ${c.file ?? ''}${c.line ? ' línea ' + c.line : ''}`;
    const t = document.createElement('div'); t.textContent = c.text; d.append(h, t);
    d.onclick = () => { if (c.file && models.has(c.file)) show(c.file); if (c.line) { editor.revealLineInCenter(c.line); editor.setPosition({ lineNumber: c.line, column: 1 }); } };
    box.append(d);
  });
  decorate();
}
function markSeen() { comments.forEach((c) => seen.add(c.id)); localStorage.setItem(SEEN_KEY, JSON.stringify([...seen])); }
$('cbtn').onclick = () => { const open = $('coms').style.display !== 'block'; if (open) { renderComs(); $('coms').style.display = 'block'; $('toast').style.display = 'none'; setTimeout(() => { markSeen(); $('badge').style.display = 'none'; document.title = TITLE; }, 1500); } else { $('coms').style.display = 'none'; renderComs(); } };
$('toast').onclick = () => { $('toast').style.display = 'none'; if ($('coms').style.display !== 'block') $('cbtn').click(); };
comments = session.loaded.comments; renderComs();
async function pollComments() {
  if (changed) return;                                  // los comentarios serían ya del desafío nuevo
  try {
    const fresh = await source.comments(token); const known = new Set(comments.map((c) => c.id)); const added = fresh.filter((c) => !known.has(c.id));
    comments = fresh;
    if (added.length) { renderComs(); if ($('coms').style.display === 'block') markSeen(); else { $('toast').textContent = `💬 Tu profesor dejó ${added.length} comentario${added.length > 1 ? 's' : ''}. Haz clic para verlos.`; $('toast').style.display = 'block'; } }
  } catch { /* sin conexión: se reintenta */ }
}
setInterval(pollComments, 10000);

// ---------- worker / consola (con estados) ----------
const V = new URL(import.meta.url).search;      // versión de despliegue, evita cachés viejas
const out = $('out'); let worker, sab, flag, data;
let isab, intr, stopTimer;
let state = 'loading';                          // loading | ready | busy
let pendingRun = false;
function print(text, cls = '') { const s = document.createElement('span'); s.className = cls; s.textContent = text; out.append(s); out.scrollTop = 1e9; }
function setState(st, msg) {
  state = st;
  $('run').disabled = st === 'busy';            // durante la carga se puede pedir ejecutar: queda en cola
  $('stop').disabled = st !== 'busy';
  $('run').textContent = pendingRun ? '⏳ En cola…' : '▶ Ejecutar';
  $('status').textContent = msg;
}
function start() {
  setState('loading', 'cargando el entorno de ejecución…');
  $('stdin').disabled = true;
  isab = new SharedArrayBuffer(4); intr = new Int32Array(isab);
  sab = new SharedArrayBuffer(8 + 65536); flag = new Int32Array(sab, 0, 2); data = new Uint8Array(sab, 8);
  worker = new Worker(L.worker + V, { type: 'module' });
  worker.onmessage = (e) => {
    const m = e.data;
    if (m.type === 'ready') { setState('ready', `listo · ${L.label}${m.python ? ' ' + m.python : ''} · entorno en ${(m.bootMs / 1000).toFixed(1)} s`); if (pendingRun) { pendingRun = false; doRun(); } }
    else if (m.type === 'out') print(m.text, m.err ? 'e' : '');
    else if (m.type === 'needInput') { $('stdin').disabled = false; $('stdin').focus(); setState('busy', 'esperando tu entrada…'); }
    else if (m.type === 'compiled') { const d1 = m.diagnostics.find((x) => /error CS\d+/.test(x)); const mm = d1 && d1.match(/error (CS\d+): (.*)$/); log('EJECUTAR', m.ok ? 'ok' : mm ? `${mm[1]}: ${mm[2]}` : 'error'); flush(m.ok ? 'ok' : mm ? `${mm[1]}: ${mm[2]}` : 'error'); m.diagnostics.forEach((d) => print(d + '\n', 'e')); print(m.ok ? `— compilado en ${m.ms} ms —\n` : '— errores de compilación —\n', 'i'); if (!m.ok) setState('ready', 'listo · corrige los errores y vuelve a ejecutar'); else setState('busy', 'ejecutando…'); }
    else if (m.type === 'finished') { clearTimeout(stopTimer); if (L.id === 'py') { const r = m.error ? 'error: ' + (m.error.trim().split('\n').pop() ?? '') : 'ok'; log('EJECUTAR', r); flush(r); } if (m.error) print(m.error.replace(/\n?$/, '\n'), 'e'); print('— fin —\n', 'i'); $('stdin').disabled = true; setState('ready', 'listo · puedes ejecutar de nuevo'); }
    else if (m.type === 'fatal') { print('FATAL: ' + m.error + '\n', 'e'); setState('ready', 'error interno; pulsa Detener o recarga'); $('stop').disabled = false; }
  };
  worker.postMessage({ type: 'init', sab, isab });
}
function doRun() {
  const files = [...models].map(([name, m]) => ({ name, text: m.model.getValue() }));
  out.textContent = ''; $('stdin').value = '';
  setState('busy', 'compilando…'); worker.postMessage({ type: 'run', files });
}
function requestRun() {
  if (state === 'busy') return;
  if (state === 'loading') { pendingRun = true; setState('loading', 'el entorno aún carga; se ejecutará al estar listo'); return; }
  doRun();
}
function doStop() {
  if (state !== 'busy') return;
  log('DETENER');
  if (L.id === 'py') {                                          // Python: interrupción limpia, sin reiniciar
    Atomics.store(intr, 0, 2); Atomics.store(flag, 0, 2); Atomics.notify(flag, 0); print('\n— deteniendo… —\n', 'i');
    stopTimer = setTimeout(() => { worker.terminate(); pendingRun = false; print('— el programa no respondió; se reinicia el entorno —\n', 'i'); start(); }, 3000);
    return;
  }
  worker.terminate(); pendingRun = false; print('\n— detenido por el usuario; reiniciando el entorno —\n', 'i'); start();
}
$('stdin').addEventListener('keydown', (e) => {
  if (e.key !== 'Enter' || $('stdin').disabled) return;
  const line = $('stdin').value; $('stdin').value = ''; $('stdin').disabled = true; print(line + '\n', 'i'); setState('busy', 'ejecutando…');
  const bytes = new TextEncoder().encode(line); data.set(bytes); Atomics.store(flag, 1, bytes.length); Atomics.store(flag, 0, 1); Atomics.notify(flag, 0);
});
$('run').onclick = requestRun;
$('stop').onclick = doStop;
document.addEventListener('keydown', (e) => { if ((e.ctrlKey || e.metaKey) && e.key === 'Enter') { e.preventDefault(); requestRun(); } });
start();
