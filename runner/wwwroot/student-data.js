// ============================================================================
// Capa de datos del lado del estudiante.
//
// CONTRATO (todo async). SimSource lo implementa con un "servidor simulado" guardado en el
// localStorage de este navegador; más adelante una SupabaseSource implementará los mismos métodos.
//
//   login(email, code)        -> {ok:true, token, info:{code, course, section, challenge:{id,title,statement}}} | {ok:false, reason}
//   load(token)               -> {files:[{name,text}]|null, comments:[{id,t,file,line,text}], info}
//   save(token, {challengeId, files, events, run}) -> id del desafío activo; guarda instantánea (si cambió) y eventos
//   ping(token)               -> id del desafío activo (latido)
//   comments(token)           -> [{id,t,file,line,text}]
//   requestEnrollment(email)  -> {ok}      (el texto se borra del servidor al aprobar)
//
// El servidor no guarda nombres ni correos en texto: solo la huella del correo.
// ============================================================================

const KEY = 'plataforma.sim.v1';
const hex = (buf) => [...new Uint8Array(buf)].map((b) => b.toString(16).padStart(2, '0')).join('');
const sha = async (s) => hex(await crypto.subtle.digest('SHA-256', new TextEncoder().encode(s)));

export const DEMO = { id: 'DEMO1', email: 'demo@ejemplo.edu', code: 'DEMO-0000' };     // solo en el modo simulado (C#)
export const DEMO_PY = { id: 'DEMOPY', email: 'demopy@ejemplo.edu', code: 'DEMO-1111' };  // idem (Python)

const CHALLENGE_PY = {
  id: 'f1', language: 'python', title: 'Promedio de notas',
  statement: 'Enunciado de ejemplo (simulado).\n\nPide tres notas por consola, calcula el promedio y muestra si el estudiante aprueba (promedio mayor o igual a 70).\n\nUsa input(), int() o float() y un if/else.'
};
const CHALLENGE = {
  id: 'c1', language: 'csharp', title: 'Singleton: configuración global',
  statement: 'Enunciado de ejemplo (simulado).\n\nImplementa una clase de configuración global con el patrón Singleton: una sola instancia, acceso mediante una propiedad estática y constructor privado. Desde Program.cs, muestra que dos referencias apuntan a la misma instancia.\n\nCada clase va en su propio archivo (botón +).'
};

export class SimSource {
  label = 'Modo simulado: los datos se guardan solo en este navegador';
  async _db() {
    let db = JSON.parse(localStorage.getItem(KEY) || 'null'), changed = false;
    if (!db) { db = { students: {}, requests: [] }; changed = true; }
    // siembra (o completa, si la base es de una versión anterior) los alumnos de demostración
    for (const d of [DEMO, DEMO_PY]) { const keyHash = await sha(d.code); if (db.students[d.id]?.keyHash !== keyHash) { db.students[d.id] = { keyHash, active: true, files: null, snapshots: [], events: [], lastActivity: 0, comments: [] }; changed = true; } }
    if (changed) this._put(db);
    return db;
  }
  _put(db) { localStorage.setItem(KEY, JSON.stringify(db)); }
  async _who(token, db) {
    const [code, h] = String(token).split('.'); const s = db.students[code];
    if (!s || !s.active || s.keyHash !== h) throw new Error('sesión no válida');
    return s;
  }
  _info(id) { const py = id === DEMO_PY.id; return { code: id, course: py ? 'Fundamentos de Programación (Python)' : 'Programación II (C#)', section: 'Sección 1', challenge: py ? CHALLENGE_PY : CHALLENGE }; }
  async login(email, code) {
    const db = await this._db(); const d = [DEMO, DEMO_PY].find((x) => x.email === String(email).trim().toLowerCase());
    const s = d && db.students[d.id]; const h = await sha(String(code).trim().toUpperCase());
    if (!s || s.keyHash !== h) return { ok: false, reason: 'Correo o código incorrectos.' };
    if (!s.active) return { ok: false, reason: 'Tu acceso está desactivado. Habla con tu profesor.' };
    return { ok: true, token: `${d.id}.${h}`, info: this._info(d.id) };
  }
  async load(token) { const db = await this._db(); const s = await this._who(token, db); return { files: s.files, comments: [...s.comments], info: this._info(token.split('.')[0]) }; }
  async save(token, { files, events = [], run = null }) {
    const db = await this._db(); const s = await this._who(token, db); const now = Date.now();
    const last = s.snapshots.at(-1);
    if (files && JSON.stringify(last?.files) !== JSON.stringify(files)) { s.snapshots.push({ t: now, files }); if (s.snapshots.length > 300) s.snapshots.splice(0, s.snapshots.length - 300); s.files = files; }
    s.events.push(...events); if (run) s.events.push({ t: now, kind: 'EJECUTAR', extra: run });
    s.lastActivity = now; this._put(db);
    return this._info(token.split('.')[0]).challenge.id;
  }
  async ping(token) { const db = await this._db(); const s = await this._who(token, db); s.lastActivity = Date.now(); this._put(db); return this._info(token.split('.')[0]).challenge.id; }
  async comments(token) { const db = await this._db(); return [...(await this._who(token, db)).comments]; }
  async requestEnrollment(ident) {
    const db = await this._db(); ident = String(ident).trim(); if (!ident) return { ok: false };
    db.requests.push({ id: crypto.randomUUID(), ident, requestedAt: Date.now() }); this._put(db); return { ok: true };
  }
}

// ---------- fuente real: Supabase (solo funciones SQL; ninguna tabla es accesible con la clave pública) ----------
export class SupabaseSource {
  label = '';
  constructor(url, key) { this.url = url.replace(/\/+$/, ''); this.key = key; }
  async _rpc(name, args) {
    const r = await fetch(`${this.url}/rest/v1/rpc/${name}`, { method: 'POST', headers: { apikey: this.key, 'Content-Type': 'application/json' }, body: JSON.stringify(args) });
    const text = await r.text(); let j = null; try { j = text ? JSON.parse(text) : null; } catch { /* respuesta no JSON */ }
    if (!r.ok) throw new Error(j?.message || `error ${r.status}`);
    return j;
  }
  login(email, code) { return this._rpc('student_login', { p_email: email, p_code: code }); }
  load(token) { return this._rpc('student_load', { p_token: token }); }
  save(token, { challengeId, files, events = [], run = null }) { return this._rpc('student_save', { p_token: token, p_challenge: challengeId, p_files: files, p_events: events, p_run: run }); }
  ping(token) { return this._rpc('student_ping', { p_token: token }); }
  comments(token) { return this._rpc('student_comments', { p_token: token }); }
  async requestEnrollment(ident) { return this._rpc('request_enrollment', { p_ident: ident }); }
}

import { CONFIG } from './config.js?v=__V__';
export const REAL = !!CONFIG.supabaseUrl;
export const source = REAL ? new SupabaseSource(CONFIG.supabaseUrl, CONFIG.publishableKey) : new SimSource();
