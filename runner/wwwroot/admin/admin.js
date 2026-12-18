import { DemoSource, SupabaseSource } from './data.js?v=__V__';
import { CONFIG } from '../config.js?v=__V__';
const REAL = !!CONFIG.supabaseUrl;
const ds = REAL ? new SupabaseSource(CONFIG.supabaseUrl, CONFIG.publishableKey) : new DemoSource();
const $ = (id) => document.getElementById(id);
const T = { ONLINE_MS: 90_000, TYPING_MS: 15_000, IDLE_MS: 180_000, STUCK_ERRORS: 4, POLL_MS: 5000 };

// ---------- utilidades ----------
function h(tag, props = {}, ...kids) {
  const e = document.createElement(tag);
  for (const [k, v] of Object.entries(props)) {
    if (v === false || v == null) continue;
    if (k === 'class') e.className = v; else if (k.startsWith('on')) e.addEventListener(k.slice(2), v);
    else if (k === 'value' || k === 'checked' || k === 'disabled') e[k] = v; else e.setAttribute(k, v === true ? '' : v);
  }
  for (const c of kids.flat()) e.append(c?.nodeType ? c : document.createTextNode(c ?? ''));
  return e;
}
const ago = (ms) => { const s = Math.max(0, Math.round(ms / 1000)); return s < 60 ? `${s} s` : s < 3600 ? `${Math.floor(s / 60)} min` : `${Math.floor(s / 3600)} h`; };
const clock = (t) => new Date(t).toLocaleTimeString();
function download(name, text) { const a = h('a', { href: URL.createObjectURL(new Blob(['﻿' + text], { type: 'text/csv;charset=utf-8' })), download: name }); document.body.append(a); a.click(); a.remove(); }
function parseCSV(text) {
  const rows = []; let row = [], cell = '', q = false;
  const sep = text.split('\n')[0].includes(';') && !text.split('\n')[0].includes(',') ? ';' : ',';
  for (let i = 0; i < text.length; i++) {
    const c = text[i];
    if (q) { if (c === '"' && text[i + 1] === '"') { cell += '"'; i++; } else if (c === '"') q = false; else cell += c; }
    else if (c === '"') q = true; else if (c === sep) { row.push(cell); cell = ''; }
    else if (c === '\n' || c === '\r') { if (c === '\r' && text[i + 1] === '\n') i++; row.push(cell); cell = ''; if (row.some((x) => x.trim())) rows.push(row); row = []; }
    else cell += c;
  }
  row.push(cell); if (row.some((x) => x.trim())) rows.push(row);
  return rows.map((r) => r.map((x) => x.trim()));
}
const csvOut = (rows) => rows.map((r) => r.map((x) => /[",;\n]/.test(x) ? `"${String(x).replace(/"/g, '""')}"` : x).join(',')).join('\r\n');

// ---------- nombres (solo en este navegador) ----------
const NAMES_KEY = 'plataforma.nombres.v1';
const Names = {
  map: JSON.parse(localStorage.getItem(NAMES_KEY) || '{}'),
  save() { localStorage.setItem(NAMES_KEY, JSON.stringify(this.map)); info(); },
  set(code, name) { if (name) { this.map[code] = name; this.save(); } },
  assign(code, name) { name = name.trim(); if (name) this.map[code] = name; else delete this.map[code]; this.save(); },
  loadCSV(text) {
    let rows = parseCSV(text); if (rows[0] && /^(codigo|código)$/i.test(rows[0][0])) rows = rows.slice(1);
    let n = 0; for (const [c, name, mat] of rows) { if (!c) continue; const k = c.toUpperCase(); if (name) { this.map[k] = name; n++; } if (mat) Mats.map[k] = mat; } this.save(); Mats.save(); return n;
  },
  toCSV() { const codes = new Set([...Object.keys(this.map), ...Object.keys(Mats.map)]); return csvOut([['codigo', 'nombre', 'matricula'], ...[...codes].map((c) => [c, this.map[c] ?? '', Mats.map[c] ?? ''])]); }
};
// matrícula: igual que el nombre, solo en este navegador (el servidor la descarta al inscribir)
const MATS_KEY = 'plataforma.matriculas.v1';
const Mats = {
  map: JSON.parse(localStorage.getItem(MATS_KEY) || '{}'),
  save() { localStorage.setItem(MATS_KEY, JSON.stringify(this.map)); },
  assign(code, m) { m = (m ?? '').trim(); if (m) this.map[code] = m; else delete this.map[code]; this.save(); },
  set(code, m) { if (m) this.assign(code, m); }
};
const info = () => { $('namesInfo').textContent = `${Object.keys(Names.map).length} nombres en este navegador`; };
let order = new Map();                             // código -> n.º (modo proyector)
const label = (code) => document.body.classList.contains('proj') ? `Estudiante ${order.get(code) ?? '?'}` : (Names.map[code] ?? code);

// ---------- estado ----------
const S = { course: null, section: null, challenge: null, tab: 'live', sort: 'atasco', students: [], live: [], updated: 0, sel: null, courses: [], sections: [], challenges: [] };
const TABS = [['live', 'En vivo'], ['students', 'Estudiantes'], ['challenges', 'Desafíos'], ['errors', 'Errores comunes']];
const challengeObj = () => S.challenges.find((c) => c.id === S.challenge);

function status(s, now) {
  const offline = now - s.lastActivity > T.ONLINE_MS, typing = !offline && now - s.lastChangeAt < T.TYPING_MS;
  const stale = !offline && now - s.lastChangeAt > T.IDLE_MS;
  const flags = []; if (!offline && s.errorsStreak >= T.STUCK_ERRORS) flags.push(['errores seguidos', false]); if (stale) flags.push(['sin avance', true]);
  const txt = !s.active ? 'Cuenta inactiva' : offline ? `Desconectado · hace ${ago(now - s.lastActivity)}` : typing ? 'Escribiendo' : `Conectado · sin cambios ${ago(now - s.lastChangeAt)}`;
  const cls = !s.active || offline ? 'off' : (typing ? 'on' : 'idle');
  return { flags, txt, cls, rank: flags.length ? 0 : (offline ? 2 : 1) };
}

// ---------- vista: en vivo ----------
let agoEl;
function renderLive() {
  const v = $('view'); v.replaceChildren();
  if (!S.live.length) { v.append(h('p', { class: 'muted' }, 'No hay actividad registrada para este desafío en esta sección.')); return; }
  const now = Date.now(); const rows = S.live.map((s) => ({ s, st: status(s, now) }));
  const conn = rows.filter((r) => r.st.cls !== 'off').length, stuck = rows.filter((r) => r.st.flags.length).length, pastes = rows.reduce((a, r) => a + r.s.pastes, 0);
  agoEl = h('b', {}, '0 s');
  v.append(h('div', { class: 'strip' },
    h('span', {}, 'Conectados ', h('b', {}, `${conn}/${rows.length}`)), h('span', {}, 'Con alerta ', h('b', { class: stuck ? 'bad' : '' }, stuck)),
    h('span', {}, 'Pegados bloqueados ', h('b', {}, pastes)), h('span', {}, 'Actualizado hace ', agoEl),
    h('span', { class: 'spacer' }), h('label', { class: 'nomproj' }, 'Orden ', h('select', { onchange: (e) => { S.sort = e.target.value; renderLive(); } },
      [['atasco', 'Alertas primero'], ['actividad', 'Última actividad'], ['nombre', 'Nombre']].map(([k, t]) => h('option', { value: k, selected: S.sort === k }, t))))));
  const cmp = { atasco: (a, b) => a.st.rank - b.st.rank || b.s.lastActivity - a.s.lastActivity, actividad: (a, b) => b.s.lastActivity - a.s.lastActivity, nombre: (a, b) => label(a.s.code).localeCompare(label(b.s.code)) }[S.sort];
  const grid = h('div', { class: 'grid' });
  for (const r of rows.sort(cmp)) {
    const { s, st } = r;
    grid.append(h('div', { class: `card ${st.cls}${st.flags.length ? ' flag' : ''}`, onclick: () => openDetail(s.code) },
      h('div', { class: 'nm' }, h('span', {}, label(s.code)), h('span', {}, st.flags.map(([t, w]) => h('span', { class: 'badge' + (w ? ' w' : ''), style: 'margin-left:3px' }, t)))),
      h('div', { class: 'sub' }, Names.map[s.code] ? `código ${s.code}` : ' ', ' '), h('div', { class: 'sub' }, st.txt),
      h('div', { class: 'st' }, h('span', { title: 'Ejecuciones' }, `▶ ${s.runs}`), h('span', { title: 'Errores de compilación seguidos' }, `✖ ${s.errorsStreak}`), h('span', { title: 'Intentos de pegar bloqueados' }, `📋 ${s.pastes}`))));
  }
  v.append(grid, h('p', { class: 'muted' }, `Alertas (heurísticas, ajustables): ${T.STUCK_ERRORS}+ errores de compilación seguidos, o conectado sin cambios en el código por más de ${ago(T.IDLE_MS)}. Actualización cada ${T.POLL_MS / 1000} s.`));
}
setInterval(() => { if (agoEl && S.updated) agoEl.textContent = ago(Date.now() - S.updated); }, 1000);

async function poll() {
  if (S.tab !== 'live' || !S.section || !S.challenge) return;
  const tab = S.tab, sec = S.section, ch = S.challenge;
  const live = await ds.live(sec, ch);
  if (S.tab !== tab || S.section !== sec || S.challenge !== ch) return;   // el usuario cambió de vista mientras se consultaba
  S.live = live; S.updated = Date.now(); renderLive();
  if (!$('drawer').hidden && D.follow) await refreshDetail();
}

// ---------- vista: estudiantes ----------
async function renderStudents() {
  const v = $('view'); v.replaceChildren(h('h2', {}, 'Estudiantes'));
  const [students, reqs] = [await ds.listStudents(S.section), await ds.listRequests(S.section)];
  S.students = students; order = new Map(students.map((s, i) => [s.code, i + 1]));
  const result = h('div');
  const countReqs = () => { $('reqh').textContent = `Solicitudes de inscripción (${$('reqh').parentElement.querySelectorAll('tr').length - 1 < 0 ? 0 : $('reqh').parentElement.querySelectorAll('tr').length - 1})`; };
  const showKey = (code, key, name) => result.replaceChildren(h('div', { class: 'box' }, h('b', {}, 'Entrega esta clave al estudiante: '), h('code', { class: 'k' }, `código ${code}`), ' ', h('code', { class: 'k' }, `clave ${key}`), h('p', { class: 'muted' }, `${name ? name + ' · ' : ''}Se muestra una sola vez; en el servidor solo se guardará su huella.`)));

  v.append(h('div', { class: 'box' }, h('h3', { style: 'margin-top:0', id: 'reqh' }, `Solicitudes de inscripción (${reqs.length})`),
    reqs.length ? h('table', {}, h('tr', {}, h('th', {}, 'Matrícula / correo'), h('th', {}, 'Hace'), h('th', {}, 'Nombre (solo para tu lista local, opcional)'), h('th', {})),
      reqs.map((r) => { const inp = h('input', { placeholder: 'Nombre completo' });
        return h('tr', {}, h('td', {}, r.ident), h('td', {}, ago(Date.now() - r.requestedAt)), h('td', {}, inp),
          h('td', {}, h('button', { class: 'primary', onclick: async (ev) => { const k = await ds.approveRequest(S.section, r.id); Names.set(k.code, inp.value.trim()); Mats.set(k.code, r.ident); showKey(k.code, k.accessKey, inp.value.trim()); ev.target.closest('tr').remove(); countReqs(); await renderStudents2(); } }, 'Aprobar'), ' ',
            h('button', { class: 'danger', onclick: async (ev) => { await ds.rejectRequest(S.section, r.id); ev.target.closest('tr').remove(); countReqs(); } }, 'Rechazar'))); }))
      : h('p', { class: 'muted' }, 'No hay solicitudes pendientes.'),
    h('p', { class: 'muted' }, 'Al aprobar, la matrícula o el correo se descarta del servidor y solo queda el código anónimo.')));

  const file = h('input', { type: 'file', accept: '.csv,text/csv' });
  v.append(h('div', { class: 'box' }, h('h3', { style: 'margin-top:0' }, 'Inscripción masiva'),
    h('p', { class: 'muted' }, 'CSV con columnas: ', h('code', { class: 'k' }, 'matricula,nombre'), ' (el nombre es opcional). Los nombres se quedan en este navegador; el servidor solo recibe los códigos.'),
    file, ' ', h('button', { class: 'primary', onclick: async () => {
      const f = file.files[0]; if (!f) return; let rows = parseCSV(await f.text()); if (rows[0] && /matr/i.test(rows[0][0])) rows = rows.slice(1);
      rows = rows.filter((r) => r[0]).map((r) => ({ matricula: r[0], nombre: r[1] ?? '' })); if (!rows.length) return;
      const out = await ds.enrollBulk(S.section, rows); out.forEach((o) => { Names.set(o.code, o.nombre); Mats.set(o.code, o.matricula); });
      result.replaceChildren(h('div', { class: 'box' }, h('b', {}, `${out.length} estudiantes inscritos. `),
        h('button', { class: 'primary', onclick: () => download('entrega-claves.csv', csvOut([['matricula', 'nombre', 'codigo', 'clave'], ...out.map((o) => [o.matricula, o.nombre, o.code, o.accessKey])])) }, 'Descargar entrega (con claves)'),
        h('p', { class: 'muted' }, 'Las claves se muestran solo ahora. Guarda ese archivo en un lugar seguro y no lo subas a ningún sitio.')));
      renderStudents2(); } }, 'Inscribir')));
  v.append(result);
  await renderStudents2(); async function renderStudents2() { await drawStudentTable(v, showKey); }
}
async function drawStudentTable(v, showKey) {
  v.querySelector('#stt')?.remove();
  const list = await ds.listStudents(S.section); S.students = list; order = new Map(list.map((s, i) => [s.code, i + 1]));
  const q = h('input', { type: 'search', placeholder: 'Buscar por nombre, matrícula o código…', style: 'width:260px' });
  const sum = h('span'), body = h('tbody'), box = h('div', { id: 'stt', class: 'box' }), errBox = h('div', { class: 'bad', style: 'margin:4px 0;min-height:1px' });
  const attempt = async (what, fn) => { errBox.textContent = ''; try { await fn(); } catch (e) { console.error(what, e); errBox.textContent = `${what} falló: ${e.message}. Recarga la página para ver el estado real.`; } };
  const nameFile = h('input', { type: 'file', accept: '.csv,text/csv', hidden: true, onchange: async (e) => { const f = e.target.files[0]; if (f) { Names.loadCSV(await f.text()); drawStudentTable(v, showKey); } } });
  const withName = () => list.filter((s) => Names.map[s.code]).length;
  const summary = () => { const n = withName(); sum.replaceChildren(h('b', {}, `${list.length} inscritos`), ' · ', h('span', { class: 'ok' }, `${n} con nombre`), ' · ', h('span', { class: n < list.length ? 'bad' : '' }, `${list.length - n} sin nombre`)); };
  const rows = () => {
    const t = q.value.trim().toLowerCase();
    const sorted = [...list].sort((a, b) => (Names.map[a.code] ? 0 : 1) - (Names.map[b.code] ? 0 : 1) || (Names.map[a.code] ?? a.code).localeCompare(Names.map[b.code] ?? b.code));
    body.replaceChildren(...sorted.filter((s) => !t || s.code.toLowerCase().includes(t) || (Names.map[s.code] ?? '').toLowerCase().includes(t) || (Mats.map[s.code] ?? '').toLowerCase().includes(t)).map((s) => {
      const inp = h('input', { value: Names.map[s.code] ?? '', placeholder: 'Sin nombre: escríbelo aquí', style: 'width:100%', onchange: () => { Names.assign(s.code, inp.value); summary(); } });
      const mi = h('input', { value: Mats.map[s.code] ?? '', placeholder: 'Matrícula', style: 'width:120px', onchange: () => Mats.assign(s.code, mi.value) });
      return h('tr', {}, h('td', { style: 'min-width:260px' }, inp), h('td', {}, mi), h('td', {}, h('code', { class: 'k' }, s.code)), h('td', {}, s.active ? h('span', { class: 'ok' }, 'activo') : h('span', { class: 'bad' }, 'inactivo')),
        h('td', {}, h('button', { onclick: () => attempt('Nueva clave', async () => { const k = await ds.resetKey(S.section, s.code); showKey(s.code, k.accessKey, Names.map[s.code] ?? s.code); }) }, 'Nueva clave'), ' ',
          h('button', { onclick: () => attempt(s.active ? 'Desactivar' : 'Activar', async () => { await ds.setActive(S.section, s.code, !s.active); await drawStudentTable(v, showKey); }) }, s.active ? 'Desactivar' : 'Activar')));
    }));
  };
  q.oninput = rows; summary(); rows();
  box.append(errBox, h('div', { class: 'strip', style: 'margin-bottom:6px' }, sum, h('span', { class: 'spacer' }), q,
      h('button', { onclick: () => nameFile.click(), title: 'CSV con columnas: codigo,nombre,matricula (matricula opcional)' }, 'Cargar nombres (CSV)'), nameFile,
      h('button', { onclick: () => download('estudiantes-codigos.csv', csvOut([['codigo', 'nombre', 'matricula'], ...list.map((s) => [s.code, Names.map[s.code] ?? '', Mats.map[s.code] ?? ''])])) }, 'Descargar lista de códigos')),
    list.length ? h('table', {}, h('thead', {}, h('tr', {}, h('th', {}, 'Nombre (solo en este navegador)'), h('th', {}, 'Matrícula (solo aquí)'), h('th', {}, 'Código'), h('th', {}, 'Estado'), h('th', {}))), body)
      : h('p', { class: 'muted' }, 'No hay estudiantes inscritos en esta sección.'),
    h('p', { class: 'muted' }, 'Nombres y matrículas se guardan únicamente en este navegador, nunca en el servidor. Escribe o corrige uno y se guarda al salir del campo; después aparece en la vista en vivo y en el detalle.'));
  v.append(box);
}

// ---------- vista: desafíos ----------
function renderChallenges() {
  const v = $('view'); v.replaceChildren(h('h2', {}, 'Desafíos de la sección'));
  v.append(h('table', {}, h('tr', {}, ['Título', 'Lenguaje', 'Modo', 'Visible', 'Abre', 'Cierra', ''].map((x) => h('th', {}, x))),
    S.challenges.map((c) => { const mode = h('select', {}, ['sincrónico', 'asincrónico'].map((m) => h('option', { value: m, selected: c.mode === m }, m)));
      const vis = h('input', { type: 'checkbox', checked: c.visible }), o = h('input', { type: 'datetime-local', value: c.opensAt }), cl = h('input', { type: 'datetime-local', value: c.closesAt });
      const ok = h('span', { class: 'ok' });
      return h('tr', {}, h('td', {}, c.title), h('td', {}, c.language === 'python' ? 'Python' : 'C#'), h('td', {}, mode), h('td', {}, vis), h('td', {}, o), h('td', {}, cl),
        h('td', {}, h('button', { class: 'primary', onclick: async () => { await ds.setChallenge(S.section, c.id, { mode: mode.value, visible: vis.checked, opensAt: o.value, closesAt: cl.value }); S.challenges = await ds.listChallenges(S.section); ok.textContent = ' guardado ✓'; } }, 'Guardar'), ok)); })),
    h('p', { class: 'muted' }, 'El enunciado y el código inicial de cada desafío viven como archivos en el repositorio; aquí solo controlas cuándo se publican y cómo se usan.'));
}

// ---------- vista: errores comunes ----------
async function renderErrors() {
  const v = $('view'); v.replaceChildren(h('h2', {}, 'Errores de compilación más comunes'));
  const list = await ds.commonErrors(S.section, S.challenge), total = (await ds.listStudents(S.section)).length;
  if (!list.length) { v.append(h('p', { class: 'muted' }, 'Todavía no hay errores registrados.')); return; }
  const max = Math.max(...list.map((e) => e.count));
  v.append(h('table', {}, h('tr', {}, ['Código', 'Mensaje del compilador', 'Veces', 'Estudiantes', ''].map((x) => h('th', {}, x))),
    list.map((e) => h('tr', {}, h('td', {}, h('code', { class: 'k' }, e.code)), h('td', {}, e.message), h('td', {}, e.count), h('td', {}, `${e.students}/${total}`),
      h('td', { style: 'width:30%' }, h('div', { style: `height:10px;background:#d29922;border-radius:3px;width:${Math.round(e.count / max * 100)}%` }))))),
    h('p', { class: 'muted' }, 'Mensajes tal como los devuelve el compilador (en inglés por ahora). Útil para explicar a toda la clase los errores que más se repiten.'));
}

// ---------- detalle del estudiante ----------
let monaco, editor, decos;
require.config({ paths: { vs: '../vendor/monaco/vs' } });
await new Promise((res) => require(['vs/editor/editor.main'], res)); monaco = self.monaco;
editor = monaco.editor.create($('ded'), { theme: 'vs-dark', readOnly: true, automaticLayout: true, fontSize: 15, minimap: { enabled: false }, glyphMargin: true, scrollBeyondLastLine: false, domReadOnly: true });
decos = editor.createDecorationsCollection();
const D = { code: null, sub: null, idx: 0, follow: true, file: null, models: new Map() };
const evClass = (e) => e.kind === 'EJECUTAR' ? (e.extra === 'ok' ? 'k-ok' : 'k-err') : e.kind.startsWith('BLOQUEADO') ? 'k-paste' : e.kind === 'RAFAGA' ? 'k-burst' : 'k-file';

async function openDetail(code) {
  D.code = code; D.follow = true; D.file = null; D.idx = 0; D.models.forEach((m) => m.dispose()); D.models.clear();
  $('drawer').hidden = false; await refreshDetail(true);
}
async function refreshDetail(first) {
  const sub = await ds.getSubmission(S.section, D.code, S.challenge); D.sub = sub;
  const last = sub.snapshots.length - 1; if (D.follow) D.idx = last;
  $('slider').max = last; $('slider').value = D.idx;
  $('dtitle').textContent = label(D.code); $('dmeta').textContent = (Names.map[D.code] && !document.body.classList.contains('proj') ? `código ${D.code} · ` : '') + (challengeObj()?.title ?? '');
  drawMarkers(); showSnapshot(); drawSignals(); drawComments();
}
function showSnapshot() {
  const snap = D.sub.snapshots[D.idx], last = D.idx === D.sub.snapshots.length - 1;
  const names = snap.files.map((f) => f.name); if (!D.file || !names.includes(D.file)) D.file = names[0];
  const lang = challengeObj()?.language === 'python' ? 'python' : 'csharp';
  for (const f of snap.files) { let m = D.models.get(f.name); if (!m) { m = monaco.editor.createModel(f.text, lang); D.models.set(f.name, m); } else if (m.getValue() !== f.text) m.setValue(f.text); }
  $('dtabs').replaceChildren(...names.map((n) => h('button', { class: n === D.file ? 'on' : '', onclick: () => { D.file = n; showSnapshot(); drawComments(); } }, n)));
  editor.setModel(D.models.get(D.file)); $('cfile').textContent = D.file;
  $('tltxt').textContent = last ? `Versión actual · ${clock(snap.t)}` : `Versión de las ${clock(snap.t)} (no es la actual)`; $('live').disabled = last && D.follow;
}
function drawMarkers() {
  const sn = D.sub.snapshots, t0 = sn[0].t, span = Math.max(1, sn.at(-1).t - t0); $('mk').replaceChildren();
  for (const e of D.sub.events) { if (e.t < t0 || e.t > t0 + span) continue;
    $('mk').append(h('i', { class: evClass(e), style: `left:${(e.t - t0) / span * 100}%`, title: `${clock(e.t)} · ${e.kind}${e.extra ? ' · ' + e.extra : ''}`,
      onclick: () => { let b = 0; sn.forEach((s, i) => { if (Math.abs(s.t - e.t) < Math.abs(sn[b].t - e.t)) b = i; }); D.idx = b; D.follow = false; $('slider').value = b; showSnapshot(); } })); }
}
function drawSignals() {
  const ev = D.sub.events, c = (f) => ev.filter(f).length, runs = ev.filter((e) => e.kind === 'EJECUTAR');
  const notable = ev.filter((e) => e.kind.startsWith('BLOQUEADO') || e.kind === 'RAFAGA').slice(-6);
  $('sig').replaceChildren(h('div', {}, `Ejecuciones: ${runs.length} (`, h('span', { class: 'ok' }, `${runs.filter((e) => e.extra === 'ok').length} correctas`), ', ', h('span', { class: 'bad' }, `${runs.filter((e) => e.extra !== 'ok').length} con error`), ')'),
    h('div', {}, `Pegados bloqueados: ${c((e) => e.kind.startsWith('BLOQUEADO'))}`), h('div', {}, `Ráfagas de texto: ${c((e) => e.kind === 'RAFAGA')}`), h('div', {}, `Archivos creados: ${c((e) => e.kind === 'ARCHIVO-CREADO')}`),
    notable.length ? h('div', { class: 'muted', style: 'margin-top:6px' }, notable.map((e) => h('div', {}, `${clock(e.t)} ${e.kind}${e.extra ? ' · ' + e.extra : ''}`))) : '',
    h('p', { class: 'muted' }, 'Son indicios, no pruebas: una ráfaga puede venir de un autocompletado largo.'),
    h('div', { class: 'muted' }, h('span', { class: 'k-ok', style: 'display:inline-block;width:9px;height:9px' }), ' ok  ', h('span', { class: 'k-err', style: 'display:inline-block;width:9px;height:9px' }), ' error  ', h('span', { class: 'k-paste', style: 'display:inline-block;width:9px;height:9px' }), ' pegado  ', h('span', { class: 'k-burst', style: 'display:inline-block;width:9px;height:9px' }), ' ráfaga'));
}
function drawComments() {
  const cs = D.sub.comments;
  $('cms').replaceChildren(...(cs.length ? cs.map((c) => h('div', { class: 'cm' }, h('a', { onclick: () => { D.file = c.file; showSnapshot(); editor.revealLineInCenter(c.line); editor.setPosition({ lineNumber: c.line, column: 1 }); } }, `${c.file}:${c.line}`), h('span', { class: 'muted' }, ` · ${clock(c.t)}`), h('div', {}, c.text)))
    : [h('p', { class: 'muted' }, 'Sin comentarios todavía.')]));
  decos.set(cs.filter((c) => c.file === D.file).map((c) => ({ range: new monaco.Range(c.line, 1, c.line, 1), options: { isWholeLine: true, glyphMarginClassName: 'glyph-c', glyphMarginHoverMessage: { value: c.text }, className: '' } })));
}
editor.onDidChangeCursorPosition((e) => { $('cline').value = e.position.lineNumber; });
$('slider').oninput = (e) => { D.idx = +e.target.value; D.follow = D.idx === D.sub.snapshots.length - 1; showSnapshot(); };
$('live').onclick = () => { D.follow = true; refreshDetail(); };
$('dclose').onclick = () => { $('drawer').hidden = true; D.follow = true; };
$('csend').onclick = async () => {
  const text = $('ctext').value.trim(); if (!text) return;
  const line = Math.min(Math.max(1, +$('cline').value || 1), editor.getModel().getLineCount());
  await ds.addComment(S.section, D.code, S.challenge, { file: D.file, line, text }); $('ctext').value = '';
  D.sub = await ds.getSubmission(S.section, D.code, S.challenge); drawComments();
};

// ---------- navegación ----------
function nav() { $('nav').replaceChildren(...TABS.map(([k, t]) => h('button', { class: S.tab === k ? 'on' : '', onclick: () => { S.tab = k; nav(); render(); } }, t))); }
async function render() {
  $('drawer').hidden = true;
  if (S.tab === 'live') { await poll(); if (!S.live.length) renderLive(); }
  else if (S.tab === 'students') await renderStudents(); else if (S.tab === 'challenges') renderChallenges(); else await renderErrors();
}
const fill = (sel, items, val) => sel.replaceChildren(...items.map((i) => h('option', { value: i.id, selected: i.id === val }, i.name ?? i.title)));
async function loadCourse() { S.sections = await ds.listSections(S.course); S.section = S.sections[0]?.id; fill($('section'), S.sections, S.section); await loadSection(); }
async function loadSection() {
  S.challenges = await ds.listChallenges(S.section); S.challenge = (S.challenges.find((c) => c.visible) ?? S.challenges[0])?.id; fill($('challenge'), S.challenges, S.challenge);
  S.students = await ds.listStudents(S.section); order = new Map(S.students.map((s, i) => [s.code, i + 1])); S.live = []; await render();
}
$('course').onchange = (e) => { S.course = e.target.value; loadCourse(); };
$('section').onchange = (e) => { S.section = e.target.value; loadSection(); };
$('challenge').onchange = (e) => { S.challenge = e.target.value; S.live = []; render(); };
$('proj').onchange = () => { document.body.classList.toggle('proj', $('proj').checked); render(); };
$('loadNames').onclick = () => $('namesFile').click();
$('namesFile').onchange = async (e) => { const f = e.target.files[0]; if (f) { Names.loadCSV(await f.text()); render(); } e.target.value = ''; };
$('saveNames').onclick = () => download('respaldo-nombres.csv', Names.toCSV());

// ---------- acceso del profesor (solo con fuente real) ----------
const badge = document.querySelector('.demo');
if (REAL) {
  badge.textContent = 'CONECTADO'; badge.style.background = '#2ea043'; badge.style.color = '#fff'; badge.title = 'Datos reales (Supabase)';
  const out = document.createElement('button'); out.textContent = 'Cerrar sesión'; out.onclick = () => ds.logout(); $('saveNames').after(out);
  if (!ds.signedIn) {
    $('gate').style.display = 'flex';
    await new Promise((resolve) => {
      const go = async () => { $('gerr').textContent = ''; $('gin').disabled = true; let r; try { r = await ds.login($('gmail').value.trim(), $('gpass').value); } catch (e) { r = { ok: false, reason: 'Error inesperado: ' + e.message }; } finally { $('gin').disabled = false; } if (!r.ok) { $('gerr').textContent = r.reason; return; } $('gpass').value = ''; resolve(); };
      $('gin').onclick = go; $('gpass').addEventListener('keydown', (e) => { if (e.key === 'Enter') go(); });
    });
    $('gate').style.display = 'none';
  }
} else { $('gate').remove(); }
try { S.courses = await ds.listCourses(); }
catch (e) {
  const msg = 'No se pudieron cargar los cursos: ' + e.message;
  if (REAL) { $('gate').style.display = 'flex'; $('gerr').textContent = msg + ' (si dice "permission denied", falta ejecutar supabase/patch_01_permisos.sql)'; $('gin').onclick = () => ds.logout(); $('gin').textContent = 'Cerrar sesión e intentar de nuevo'; }
  throw e;
}
if (!S.courses.length) { $('view').textContent = 'No hay cursos. Revisa que el esquema SQL se ejecutó y que tu usuario está registrado como profesor.'; throw new Error('sin cursos'); }
S.course = S.courses[0].id; fill($('course'), S.courses, S.course); info(); nav(); await loadCourse();
setInterval(poll, T.POLL_MS);
