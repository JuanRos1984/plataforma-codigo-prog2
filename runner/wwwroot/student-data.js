// ============================================================================
// Capa de datos del lado del estudiante.
//
// CONTRATO (todo async). SimSource lo implementa con un "servidor simulado" guardado en el
// localStorage de este navegador; más adelante una SupabaseSource implementará los mismos métodos.
//
//   login(code, key)          -> {ok:true, token, info:{code, course, section, challenge:{id,title,statement}}} | {ok:false, reason}
//   load(token)               -> {files:[{name,text}]|null, comments:[{id,t,file,line,text}]}
//   save(token, {files, events, run})   guarda una instantánea (si cambió) y los eventos nuevos
//   ping(token)               -> marca actividad (latido)
//   comments(token)           -> [{id,t,file,line,text}]
//   requestEnrollment(ident)  -> {ok}      (matrícula o correo; el profesor la descarta al aprobar)
//
// El servidor nunca recibe nombres: solo el código anónimo.
// ============================================================================

const KEY = 'plataforma.sim.v1';
const hex = (buf) => [...new Uint8Array(buf)].map((b) => b.toString(16).padStart(2, '0')).join('');
const sha = async (s) => hex(await crypto.subtle.digest('SHA-256', new TextEncoder().encode(s)));

export const DEMO = { code: 'DEMO1', key: 'demo-0000' };     // solo en el modo simulado (C#)
export const DEMO_PY = { code: 'DEMOPY', key: 'demo-1111' };  // idem (Python)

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
    for (const d of [DEMO, DEMO_PY]) if (!db.students[d.code]) { db.students[d.code] = { keyHash: await sha(d.key), active: true, files: null, snapshots: [], events: [], lastActivity: 0, comments: [] }; changed = true; }
    if (changed) this._put(db);
    return db;
  }
  _put(db) { localStorage.setItem(KEY, JSON.stringify(db)); }
  async _who(token, db) {
    const [code, h] = String(token).split('.'); const s = db.students[code];
    if (!s || !s.active || s.keyHash !== h) throw new Error('sesión no válida');
    return s;
  }
  async login(code, key) {
    const db = await this._db(); code = String(code).trim().toUpperCase(); const s = db.students[code];
    const h = await sha(String(key).trim());
    if (!s || s.keyHash !== h) return { ok: false, reason: 'Código o clave incorrectos.' };
    if (!s.active) return { ok: false, reason: 'Tu acceso está desactivado. Habla con tu profesor.' };
    const py = code === DEMO_PY.code;
    return { ok: true, token: `${code}.${h}`, info: { code, course: py ? 'Fundamentos de Programación (Python)' : 'Programación II (C#)', section: 'Sección 1', challenge: py ? CHALLENGE_PY : CHALLENGE } };
  }
  async load(token) { const db = await this._db(); const s = await this._who(token, db); return { files: s.files, comments: [...s.comments] }; }
  async save(token, { files, events = [], run = null }) {
    const db = await this._db(); const s = await this._who(token, db); const now = Date.now();
    const last = s.snapshots.at(-1);
    if (files && JSON.stringify(last?.files) !== JSON.stringify(files)) { s.snapshots.push({ t: now, files }); if (s.snapshots.length > 300) s.snapshots.splice(0, s.snapshots.length - 300); s.files = files; }
    s.events.push(...events); if (run) s.events.push({ t: now, kind: 'EJECUTAR', extra: run });
    s.lastActivity = now; this._put(db);
  }
  async ping(token) { const db = await this._db(); const s = await this._who(token, db); s.lastActivity = Date.now(); this._put(db); }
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
  login(code, key) { return this._rpc('student_login', { p_code: code, p_key: key }); }
  load(token) { return this._rpc('student_load', { p_token: token }); }
  async save(token, { files, events = [], run = null }) { await this._rpc('student_save', { p_token: token, p_files: files, p_events: events, p_run: run }); }
  async ping(token) { await this._rpc('student_ping', { p_token: token }); }
  comments(token) { return this._rpc('student_comments', { p_token: token }); }
  async requestEnrollment(ident) { return this._rpc('request_enrollment', { p_ident: ident }); }
}

import { CONFIG } from './config.js';
export const REAL = !!CONFIG.supabaseUrl;
export const source = REAL ? new SupabaseSource(CONFIG.supabaseUrl, CONFIG.publishableKey) : new SimSource();
