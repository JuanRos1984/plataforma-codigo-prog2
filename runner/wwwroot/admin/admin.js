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
    let rows = parseCSV(text); if (rows[0] && /^(codigo|código|id)$/i.test(rows[0][0])) rows = rows.slice(1);
    let n = 0; for (const [c, name, mat, mail] of rows) { if (!c) continue; const k = c.toUpperCase(); if (name) { this.map[k] = name; n++; } if (mat) Mats.map[k] = mat; if (mail) Mails.map[k] = mail; } this.save(); Mats.save(); Mails.save(); return n;
  },
  toCSV() { const codes = new Set([...Object.keys(this.map), ...Object.keys(Mats.map), ...Object.keys(Mails.map)]); return csvOut([['id', 'nombre', 'matricula', 'correo'], ...[...codes].map((c) => [c, this.map[c] ?? '', Mats.map[c] ?? '', Mails.map[c] ?? ''])]); }
};
// matrícula, correo y códigos de acceso: igual que el nombre, solo en este navegador
const MATS_KEY = 'plataforma.matriculas.v1';
const Mats = {
  map: JSON.parse(localStorage.getItem(MATS_KEY) || '{}'),
  save() { localStorage.setItem(MATS_KEY, JSON.stringify(this.map)); },
  assign(code, m) { m = (m ?? '').trim(); if (m) this.map[code] = m; else delete this.map[code]; this.save(); },
  set(code, m) { if (m) this.assign(code, m); }
};
const store = (key) => ({
  map: JSON.parse(localStorage.getItem(key) || '{}'),
  save() { localStorage.setItem(key, JSON.stringify(this.map)); },
  set(id, v) { if (v) this.map[id] = v; else delete this.map[id]; this.save(); },
  clear() { this.map = {}; this.save(); }
});
const Mails = store('plataforma.correos.v1');
const Keys = store('plataforma.codigos.v1');      // id -> {k: código de acceso, sent: ya se abrió el chat}

// ---------- entrega del código por Teams ----------
const studentURL = new URL('../', location.href).href;
const message = (id) => `Hola${Names.map[id] ? ' ' + Names.map[id].split(' ')[0] : ''}. Tu acceso a la plataforma de código:\n${studentURL}\nCorreo: ${Mails.map[id]}\nCódigo: ${Keys.map[id].k}`;
const teamsURL = (id) => `https://teams.microsoft.com/l/chat/0/0?users=${encodeURIComponent(Mails.map[id])}&message=${encodeURIComponent(message(id))}`;
async function copy(text, btn) { await navigator.clipboard.writeText(text); const t = btn.textContent; btn.textContent = 'Copiado ✓'; setTimeout(() => { btn.textContent = t; }, 1200); }
const info = () => { $('namesInfo').textContent = `${Object.keys(Names.map).length} nombres en este navegador`; };
let order = new Map();                             // código -> n.º (modo proyector)
const label = (code) => document.body.classList.contains('proj') ? `Estudiante ${order.get(code) ?? '?'}` : (Names.map[code] ?? Mails.map[code] ?? code);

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
  if (document.body.classList.contains('proj')) { v.append(h('p', { class: 'muted' }, 'Oculto en modo proyector: aquí hay nombres, correos y códigos de acceso.')); return; }
  const reqs = await ds.listRequests(S.section);
  const msg = h('div');
  const say = (text, cls = 'ok') => msg.replaceChildren(h('div', { class: 'box ' + cls }, text));

  const reqRow = (r) => { const inp = h('input', { placeholder: 'Nombre completo' });
    return h('tr', {}, h('td', {}, r.ident), h('td', {}, ago(Date.now() - r.requestedAt)), h('td', {}, inp),
      h('td', {}, h('button', { class: 'primary', onclick: async () => {
        try { const k = await ds.approveRequest(S.section, r.id); Names.set(k.code, inp.value.trim()); Mails.set(k.code, r.ident); Keys.set(k.code, { k: k.accessKey }); await renderStudents(); }
        catch (e) { say(/ya_inscrito/.test(e.message) ? `${r.ident} ya está inscrito en esta sección.` : 'No se pudo aprobar: ' + e.message, 'bad'); } } }, 'Aprobar'), ' ',
        h('button', { class: 'danger', onclick: async () => { await ds.rejectRequest(S.section, r.id); await renderStudents(); } }, 'Rechazar'))); };
  v.append(h('div', { class: 'box' }, h('h3', { style: 'margin-top:0' }, `Solicitudes de inscripción (${reqs.length})`),
    reqs.length ? h('table', {}, h('tr', {}, h('th', {}, 'Correo'), h('th', {}, 'Hace'), h('th', {}, 'Nombre (opcional)'), h('th', {})), reqs.map(reqRow))
      : h('p', { class: 'muted' }, 'No hay solicitudes pendientes.')));

  const file = h('input', { type: 'file', accept: '.csv,text/csv' });
  const enroll = async () => {
    const f = file.files[0]; if (!f) return say('Elige primero el archivo CSV.', 'bad');
    let rows = parseCSV(await f.text()); if (rows[0] && !rows[0][0].includes('@')) rows = rows.slice(1);
    const seen = new Set(), bad = [], good = [];
    for (const [mail = '', nombre = '', matricula = ''] of rows) {
      const correo = mail.toLowerCase(); if (!/^[^@\s]+@[^@\s]+\.[^@\s]+$/.test(correo)) { bad.push(mail); continue; }
      if (!seen.has(correo)) { seen.add(correo); good.push({ correo, nombre, matricula }); }
    }
    if (!good.length) return say('No hay correos válidos. La primera columna debe ser el correo.', 'bad');
    let out; try { out = await ds.enrollBulk(S.section, good); } catch (e) { return say('No se pudo inscribir: ' + e.message, 'bad'); }
    for (const o of out) { Names.set(o.code, o.nombre); Mats.set(o.code, o.matricula); Mails.set(o.code, o.correo); if (o.accessKey) Keys.set(o.code, { k: o.accessKey }); }
    await drawStudentTable(v, say);
    const n = out.filter((o) => !o.exists).length;
    say(`${n} inscritos.${out.length - n ? ` ${out.length - n} ya estaban (no cambió su código).` : ''}${bad.length ? ` Filas ignoradas por correo no válido: ${bad.join(', ')}.` : ''} Ahora envía cada código con «Teams».`);
  };
  v.append(h('div', { class: 'box' }, h('h3', { style: 'margin-top:0' }, 'Inscripción masiva'),
    h('p', { class: 'muted' }, 'CSV con columnas: ', h('code', { class: 'k' }, 'correo,nombre,matricula'), ' (solo el correo es obligatorio).'),
    file, ' ', h('button', { class: 'primary', onclick: enroll }, 'Inscribir')));
  v.append(msg);
  await drawStudentTable(v, say);
}
async function drawStudentTable(v, say) {
  const list = await ds.listStudents(S.section); S.students = list; order = new Map(list.map((s, i) => [s.code, i + 1]));
  const q = h('input', { type: 'search', placeholder: 'Buscar por nombre, correo o matrícula…', style: 'width:260px' });
  const sum = h('span'), body = h('tbody'), box = h('div', { id: 'stt', class: 'box', style: 'max-width:none' });
  const redraw = () => drawStudentTable(v, say);
  const attempt = async (what, fn) => { try { await fn(); } catch (e) { console.error(what, e); say(`${what} falló: ${/ya_inscrito/.test(e.message) ? 'ese correo ya está inscrito en esta sección' : e.message}.`, 'bad'); } };
  const nameFile = h('input', { type: 'file', accept: '.csv,text/csv', hidden: true, onchange: async (e) => { const f = e.target.files[0]; if (f) { Names.loadCSV(await f.text()); redraw(); } } });
  const pending = () => list.filter((s) => Keys.map[s.code] && !Keys.map[s.code].sent).length;
  const summary = () => sum.replaceChildren(h('b', {}, `${list.length} inscritos`), ' · ', h('span', { class: pending() ? 'bad' : 'ok' }, `${pending()} códigos sin enviar`));
  const row = (s) => {
    const id = s.code, mail = Mails.map[id], key = Keys.map[id];
    const inp = h('input', { value: Names.map[id] ?? '', placeholder: 'Nombre', style: 'width:170px', onchange: () => Names.assign(id, inp.value) });
    const em = h('input', { value: mail ?? '', placeholder: 'Correo institucional', style: 'width:220px', onchange: () => attempt('Guardar correo', async () => {
      const x = em.value.trim().toLowerCase(); if (!x) { em.value = mail ?? ''; return; }
      await ds.setEmail(S.section, id, x); Mails.set(id, x); await redraw(); }) });
    const mi = h('input', { value: Mats.map[id] ?? '', placeholder: 'Matrícula', style: 'width:100px', onchange: () => Mats.assign(id, mi.value) });
    const ready = !!(mail && key);
    const why = !mail ? 'Falta el correo' : 'No hay código guardado en este navegador: pulsa «Nuevo código»';
    const send = h('button', { class: ready && !key.sent ? 'primary' : '', disabled: !ready, title: ready ? 'Abre el chat con el mensaje escrito; tú pulsas enviar' : why,
      onclick: () => { window.open(teamsURL(id), '_blank', 'noopener'); Keys.set(id, { ...key, sent: true }); redraw(); } }, ready && key.sent ? 'Teams ✓' : 'Teams');
    return h('tr', {}, h('td', {}, inp),
      h('td', { style: 'white-space:nowrap' }, em, ' ', h('button', { disabled: !mail, title: 'Copiar correo', onclick: (e) => copy(mail, e.target) }, 'Copiar')),
      h('td', {}, mi),
      h('td', {}, key ? h('code', { class: 'k' }, key.k) : h('span', { class: 'muted' }, '—')),
      h('td', { style: 'white-space:nowrap' }, send, ' ', h('button', { disabled: !ready, onclick: (e) => copy(message(id), e.target) }, 'Copiar mensaje'), ' ',
        h('button', { title: 'Genera otro código e invalida el anterior', onclick: () => { if (key && !confirm('El código anterior dejará de funcionar. ¿Generar otro?')) return; attempt('Nuevo código', async () => { const k = await ds.resetKey(S.section, id); Keys.set(id, { k: k.accessKey }); await redraw(); }); } }, 'Nuevo código')),
      h('td', {}, h('button', { onclick: () => attempt(s.active ? 'Desactivar' : 'Activar', async () => { await ds.setActive(S.section, id, !s.active); await redraw(); }) }, s.active ? 'Desactivar' : 'Activar'), s.active ? '' : h('span', { class: 'bad' }, ' inactivo')));
  };
  const rows = () => {
    const t = q.value.trim().toLowerCase();
    const has = (s) => [s.code, Names.map[s.code], Mails.map[s.code], Mats.map[s.code]].some((x) => (x ?? '').toLowerCase().includes(t));
    body.replaceChildren(...[...list].sort((a, b) => (Names.map[a.code] ?? Mails.map[a.code] ?? a.code).localeCompare(Names.map[b.code] ?? Mails.map[b.code] ?? b.code)).filter((s) => !t || has(s)).map(row));
  };
  q.oninput = rows; summary(); rows();
  box.append(h('div', { class: 'strip', style: 'margin-bottom:6px' }, sum, h('span', { class: 'spacer' }), q,
      h('button', { onclick: () => nameFile.click(), title: 'El archivo de «Respaldo de nombres»' }, 'Cargar respaldo'), nameFile,
      h('button', { onclick: () => { if (confirm('Se borran de este navegador los códigos guardados. Los estudiantes pueden seguir entrando; para reenviar uno habrá que generar otro.')) { Keys.clear(); redraw(); } } }, 'Borrar códigos guardados')),
    list.length ? h('table', { style: 'max-width:none' }, h('thead', {}, h('tr', {}, ['Nombre', 'Correo', 'Matrícula', 'Código', 'Enviar', 'Estado'].map((x) => h('th', {}, x)))), body)
      : h('p', { class: 'muted' }, 'No hay estudiantes inscritos en esta sección.'),
    h('p', { class: 'muted' }, 'Nombre, correo, matrícula y códigos se guardan solo en este navegador (el servidor guarda huellas). En otra computadora no los verás.'));
  v.querySelector('#stt')?.remove();
  v.append(box);
}

// ---------- vista: desafíos ----------
// lo que ve el estudiante: el visible y dentro de fechas creado más recientemente (la lista viene por fecha de creación)
const activeId = () => S.challenges.filter((c) => c.visible && (!c.opensAt || new Date(c.opensAt) <= new Date()) && (!c.closesAt || new Date(c.closesAt) >= new Date())).at(-1)?.id;
async function reloadChallenges(keep) {
  S.challenges = await ds.listChallenges(S.section); S.challenge = keep ?? S.challenge ?? S.challenges[0]?.id; fill($('challenge'), S.challenges, S.challenge);
}
function renderChallenges() {
  const v = $('view'); v.replaceChildren(h('h2', {}, 'Desafíos de la sección'));
  v.append(h('p', {}, h('button', { class: 'primary', onclick: () => editChallenge(null) }, '+ Nuevo desafío')));
  const active = activeId();
  if (!S.challenges.length) { v.append(h('p', { class: 'muted' }, 'Todavía no hay desafíos en esta sección.')); return; }
  v.append(h('table', {}, h('tr', {}, ['Título', 'Modo', 'Visible', 'Abre', 'Cierra', ''].map((x) => h('th', {}, x))),
    S.challenges.map((c) => h('tr', {}, h('td', {}, c.title, c.id === active ? h('span', { class: 'ok' }, ' · lo ven ahora') : ''), h('td', {}, c.mode),
      h('td', {}, c.visible ? 'sí' : 'no'), h('td', {}, c.opensAt.replace('T', ' ')), h('td', {}, c.closesAt.replace('T', ' ')),
      h('td', { style: 'white-space:nowrap' }, h('button', { onclick: () => editChallenge(c) }, 'Editar'), ' ',
        h('button', { onclick: async () => { await ds.setChallenge(S.section, c.id, { visible: !c.visible }); await reloadChallenges(); renderChallenges(); } }, c.visible ? 'Ocultar' : 'Publicar'))))),
    h('p', { class: 'muted' }, 'Si hay varios publicados, los estudiantes ven el creado más recientemente.'));
}
async function editChallenge(c) {
  const python = S.courses.find((x) => x.id === S.course)?.language === 'python';
  const ext = python ? '.py' : '.cs', main = python ? 'main.py' : 'Program.cs';
  const data = c ? await ds.getChallenge(S.section, c.id) : { title: '', statement: '', starter: null };
  const v = $('view'), err = h('p', { class: 'bad' });
  const title = h('input', { value: data.title, style: 'width:100%', maxlength: 120 });
  const statement = h('textarea', { rows: 10, style: 'width:100%', value: data.statement }); statement.value = data.statement;
  const mode = h('select', {}, ['sincrónico', 'asincrónico'].map((m) => h('option', { value: m, selected: c?.mode === m }, m)));
  const vis = h('input', { type: 'checkbox', checked: !!c?.visible });
  const opens = h('input', { type: 'datetime-local', value: c?.opensAt ?? '' }), closes = h('input', { type: 'datetime-local', value: c?.closesAt ?? '' });
  const files = h('div');
  const addStarter = (name = '', text = '') => {
    const n = h('input', { value: name, placeholder: (files.children.length ? 'NombreClase' + ext : main), style: 'width:220px' });
    const t = h('textarea', { rows: 6, spellcheck: 'false', style: 'width:100%;font-family:Consolas,monospace' }); t.value = text;
    const box = h('div', { style: 'margin-bottom:8px' }, n, ' ', h('button', { onclick: () => box.remove() }, 'Quitar'), t);
    files.append(box);
  };
  for (const f of data.starter ?? []) addStarter(f.name, f.text);
  const save = async () => {
    err.textContent = '';
    const starter = [...files.children].map((b) => ({ name: b.querySelector('input').value.trim(), text: b.querySelector('textarea').value }));
    const re = new RegExp(`^[A-Za-z_][A-Za-z0-9_]*\\${ext}$`);
    const wrong = starter.find((f) => !re.test(f.name));
    if (!title.value.trim()) return void (err.textContent = 'Falta el título.');
    if (wrong) return void (err.textContent = `Nombre de archivo no válido: «${wrong.name}». Usa letras, números y _, terminado en ${ext}.`);
    if (new Set(starter.map((f) => f.name.toLowerCase())).size !== starter.length) return void (err.textContent = 'Hay dos archivos con el mismo nombre.');
    if (opens.value && closes.value && opens.value >= closes.value) return void (err.textContent = 'La fecha de cierre debe ser posterior a la de apertura.');
    try {
      const id = await ds.saveChallenge(S.section, c?.id ?? null, { title: title.value.trim(), statement: statement.value, starter: starter.length ? starter : null, mode: mode.value, visible: vis.checked, opensAt: opens.value, closesAt: closes.value });
      await reloadChallenges(id); renderChallenges();
    } catch (e) { err.textContent = 'No se pudo guardar: ' + e.message; }
  };
  v.replaceChildren(h('h2', {}, c ? 'Editar desafío' : 'Nuevo desafío'), h('div', { class: 'box' },
    h('label', {}, 'Título', title), h('p', {}), h('label', {}, 'Enunciado (texto simple)', statement),
    h('h3', {}, 'Archivos iniciales (opcional)'), h('p', { class: 'muted' }, `Código con el que arranca el estudiante. El archivo principal es ${main}. Quien ya empezó conserva su trabajo.`),
    files, h('button', { onclick: () => addStarter() }, '+ Archivo'),
    h('h3', {}, 'Publicación'), h('p', {}, 'Modo ', mode, '  Abre ', opens, '  Cierra ', closes), h('label', {}, vis, ' Visible para los estudiantes'),
    err, h('p', {}, h('button', { class: 'primary', onclick: save }, 'Guardar'), ' ', h('button', { onclick: renderChallenges }, 'Cancelar'))));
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
