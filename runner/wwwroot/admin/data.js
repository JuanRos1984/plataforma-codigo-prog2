// ============================================================================
// Capa de datos del panel del profesor.
//
// CONTRATO (todo async). DemoSource lo implementa con datos simulados; más adelante
// una SupabaseSource implementará exactamente los mismos métodos:
//
//   listCourses()                              -> [{id,name,language}]
//   listSections(courseId)                     -> [{id,name}]
//   listChallenges(sectionId)                  -> [{id,title,language,mode,visible,opensAt,closesAt}]
//   setChallenge(sectionId, challengeId, patch)
//   listStudents(sectionId)                    -> [{code,active}]            (solo códigos anónimos)
//   live(sectionId, challengeId)               -> [{code,active,lastActivity,lastChangeAt,runs,errorsStreak,pastes,bursts,activeSeconds}]
//   getSubmission(sectionId, code, challengeId)-> {files,snapshots:[{t,files}],events:[{t,kind,extra}],comments}
//   addComment(sectionId, code, challengeId, {file,line,text})
//   commonErrors(sectionId, challengeId)       -> [{code,message,count,students}]
//   listRequests(sectionId)                    -> [{id,ident,requestedAt}]   (matrícula/correo solo mientras está pendiente)
//   approveRequest(sectionId, id)              -> {code,accessKey}           (la matrícula se descarta al aprobar)
//   rejectRequest(sectionId, id)
//   enrollBulk(sectionId, rows[{matricula,nombre}]) -> [{matricula,nombre,code,accessKey}]
//   resetKey(sectionId, code)                  -> {accessKey}
//   setActive(sectionId, code, active)
//
// El servidor nunca recibe nombres: el mapa código→nombre vive en el navegador del profesor.
// ============================================================================

const rngFrom = (seed) => () => (seed = (seed * 1664525 + 1013904223) >>> 0) / 4294967296;
const ALPHA = 'ABCDEFGHJKMNPQRSTUVWXYZ23456789';
const MIN = 60_000;

// ---- código de ejemplo por etapa (patrón Singleton) ----
const PROGRAM_BY_STAGE = [
  '// Prueba tu Singleton aquí\n',
  'var a = Configuracion.Instancia;\nvar b = Configuracion.Instancia;\nConsole.WriteLine(ReferenceEquals(a, b));\n'
];
function configuracion(stage, variant) {
  if (stage === 0) return 'public class Configuracion\n{\n}\n';
  if (stage === 1) return 'public class Configuracion\n{\n    public string Idioma { get; set; } = "es";\n}\n';
  if (variant === 'sinStatic') {
    return 'public class Configuracion\n{\n    public string Idioma { get; set; } = "es";\n\n    // ¡Ojo!: crea un objeto nuevo en cada llamada\n    public static Configuracion Instancia => new Configuracion();\n}\n';
  }
  const base = (ctor, sealed) => `public ${sealed ? 'sealed ' : ''}class Configuracion\n{\n    private static Configuracion? _instancia;\n${ctor ? '\n    private Configuracion() { }\n\n' : ''}    public string Idioma { get; set; } = "es";\n\n    public static Configuracion Instancia\n    {\n        get\n        {\n            _instancia ??= new Configuracion();\n            return _instancia;\n        }\n    }\n}\n`;
  if (variant === 'publicCtor') return base(false, false);
  return base(stage >= 3, stage >= 4);
}
const filesFor = (stage, variant) => [
  { name: 'Program.cs', text: PROGRAM_BY_STAGE[stage === 0 ? 0 : 1] },
  { name: 'Configuracion.cs', text: configuracion(stage, variant) }
];
const MAX_STAGE = { ok: 4, publicCtor: 2, sinStatic: 2 };
const ERRORS = [
  ['CS1002', '; expected'],
  ['CS0103', "The name 'instancia' does not exist in the current context"],
  ['CS0246', "The type or namespace name 'Configuracion' could not be found"],
  ['CS0122', "'Configuracion.Configuracion()' is inaccessible due to its protection level"],
  ['CS0161', "'Configuracion.Instancia.get': not all code paths return a value"],
  ['CS1519', "Invalid token '}' in a member declaration"]
];

export class DemoSource {
  constructor() {
    this.base = Date.now();
    this.rng = rngFrom(20261216);
    this.comments = new Map();
    this.challenges = [
      { id: 'c1', title: 'Singleton: configuración global', language: 'csharp', mode: 'sincrónico', visible: true, opensAt: '', closesAt: '' },
      { id: 'c2', title: 'Strategy: descuentos de una tienda', language: 'csharp', mode: 'asincrónico', visible: false, opensAt: '', closesAt: '' }
    ];
    this.students = this._makeStudents(25);
    this.requests = [
      { id: 'r1', ident: '20261111', requestedAt: this.base - 7 * MIN },
      { id: 'r2', ident: 'ejemplo.estudiante@itla.edu.do', requestedAt: this.base - 3 * MIN },
      { id: 'r3', ident: '20262222', requestedAt: this.base - 1 * MIN }
    ];
  }
  _code(extra = []) { let c; do { c = Array.from({ length: 4 }, () => ALPHA[Math.floor(this.rng() * ALPHA.length)]).join(''); } while ((this.students ?? []).concat(extra).some((s) => s.code === c)); return c; }
  _key() { return Array.from(crypto.getRandomValues(new Uint8Array(8)), (b) => ALPHA[b % ALPHA.length]).join(''); }
  _makeStudents(n) {
    const r = this.rng, out = [];
    for (let i = 0; i < n; i++) {
      const roll = r();
      const variant = roll < 0.55 ? 'ok' : roll < 0.8 ? 'publicCtor' : 'sinStatic';
      const speed = 0.6 + r() * 1.2;
      const start = this.base - (14 + r() * 8) * MIN;
      const schedule = []; let t = start + r() * 2 * MIN;
      for (let k = 1; k <= MAX_STAGE[variant]; k++) { t += (1.6 + r() * 3.2) * MIN / speed; schedule.push(t); }
      const stuck = i % 9 === 4;             // 3 estudiantes "atascados" a propósito
      const events = [], activity = [];
      let tt = start;
      for (; tt < this.base + 90 * MIN; tt += (12 + r() * 40) * 1000) {
        if (r() < 0.04) tt += (1 + r() * 2.5) * MIN;           // pausas
        activity.push(tt);
      }
      const nRuns = 14 + Math.floor(r() * 10);
      for (let k = 0; k < nRuns; k++) {
        const rt = start + (1 + k * 2.6 + r() * 1.5) * MIN;
        const stageAt = schedule.filter((s) => s <= rt).length;
        const ok = stuck ? false : stageAt >= 2 && r() > 0.3;
        const e = ERRORS[Math.floor(r() * ERRORS.length)];
        events.push({ t: rt, kind: 'EJECUTAR', extra: ok ? 'ok' : `${e[0]}: ${e[1]}` });
      }
      const nPaste = r() < 0.3 ? 1 + Math.floor(r() * 4) : 0;
      for (let k = 0; k < nPaste; k++) events.push({ t: start + (2 + r() * 12) * MIN, kind: 'BLOQUEADO:paste', extra: '' });
      if (r() < 0.2) events.push({ t: start + (4 + r() * 10) * MIN, kind: 'RAFAGA', extra: `${45 + Math.floor(r() * 120)} caracteres` });
      events.push({ t: start + 0.5 * MIN, kind: 'ARCHIVO-CREADO', extra: 'Configuracion.cs' });
      events.sort((a, b) => a.t - b.t);
      const leftAt = i % 11 === 7 ? this.base - 6 * MIN : Infinity;   // 2 estudiantes se desconectan
      out.push({ code: this._code(out), active: true, variant, start, schedule, events, activity, leftAt, stuck, key: this._key() });
    }
    return out;
  }
  _stageAt(s, t) { return s.schedule.filter((x) => x <= t).length; }
  _until(s, now) { return { events: s.events.filter((e) => e.t <= now), act: s.activity.filter((a) => a <= Math.min(now, s.leftAt)) }; }

  async listCourses() { return [{ id: 'prog2', name: 'Programación II', language: 'csharp' }, { id: 'fund', name: 'Fundamentos de Programación', language: 'python' }]; }
  async listSections(courseId) { return courseId === 'prog2' ? [{ id: 'p2-s1', name: 'Sección 1' }] : [{ id: 'f-s1', name: 'Sección 1 (sin estudiantes)' }]; }
  async listChallenges(sectionId) {
    if (sectionId === 'f-s1') return [{ id: 'f1', title: 'Variables y entrada con input()', language: 'python', mode: 'sincrónico', visible: false, opensAt: '', closesAt: '' }];
    return this.challenges.map((c) => ({ ...c }));
  }
  async setChallenge(sectionId, id, patch) { const c = this.challenges.find((x) => x.id === id); if (c) Object.assign(c, patch); }
  async listStudents(sectionId) { return sectionId === 'p2-s1' ? this.students.map((s) => ({ code: s.code, active: s.active })) : []; }

  async live(sectionId, challengeId) {
    if (sectionId !== 'p2-s1' || challengeId !== 'c1') return [];
    const now = Date.now();
    return this.students.map((s) => {
      const { events, act } = this._until(s, now);
      const runs = events.filter((e) => e.kind === 'EJECUTAR');
      let streak = 0; for (let k = runs.length - 1; k >= 0 && runs[k].extra !== 'ok'; k--) streak++;
      const last = act.length ? act[act.length - 1] : s.start;
      return {
        code: s.code, active: s.active, lastActivity: last, lastChangeAt: last, runs: runs.length, errorsStreak: streak,
        pastes: events.filter((e) => e.kind.startsWith('BLOQUEADO')).length, bursts: events.filter((e) => e.kind === 'RAFAGA').length,
        activeSeconds: Math.round(act.length * 28)
      };
    });
  }
  async getSubmission(sectionId, code, challengeId) {
    const s = this.students.find((x) => x.code === code); const now = Date.now();
    const { events } = this._until(s, now);
    const times = new Set([s.start, now]);
    s.schedule.forEach((t) => t <= now && times.add(t)); events.filter((e) => e.kind === 'EJECUTAR').forEach((e) => times.add(e.t));
    const snapshots = [...times].sort((a, b) => a - b).map((t) => ({ t, files: filesFor(this._stageAt(s, t), s.variant) }));
    return { files: snapshots.at(-1).files, snapshots, events, comments: [...(this.comments.get(code + '|' + challengeId) ?? [])] };
  }
  async addComment(sectionId, code, challengeId, c) {
    const k = code + '|' + challengeId; const list = this.comments.get(k) ?? [];
    list.push({ id: crypto.randomUUID(), t: Date.now(), file: c.file, line: c.line, text: c.text }); this.comments.set(k, list);
  }
  async commonErrors(sectionId, challengeId) {
    const m = new Map(); const now = Date.now();
    for (const s of this.students) for (const e of s.events) {
      if (e.t > now || e.kind !== 'EJECUTAR' || e.extra === 'ok') continue;
      const [code, ...rest] = e.extra.split(': '); const g = m.get(code) ?? { code, message: rest.join(': '), count: 0, set: new Set() };
      g.count++; g.set.add(s.code); m.set(code, g);
    }
    return [...m.values()].map((g) => ({ code: g.code, message: g.message, count: g.count, students: g.set.size })).sort((a, b) => b.count - a.count);
  }
  async listRequests(sectionId) { return sectionId === 'p2-s1' ? this.requests.map((r) => ({ ...r })) : []; }
  async approveRequest(sectionId, id) {
    const i = this.requests.findIndex((r) => r.id === id); this.requests.splice(i, 1);
    const s = { code: this._code(), active: true, variant: 'ok', start: Date.now(), schedule: [], events: [], activity: [], leftAt: Infinity, key: this._key() };
    this.students.push(s); return { code: s.code, accessKey: s.key };
  }
  async rejectRequest(sectionId, id) { this.requests = this.requests.filter((r) => r.id !== id); }
  async enrollBulk(sectionId, rows) {
    return rows.map((r) => { const s = { code: this._code(), active: true, variant: 'ok', start: Date.now(), schedule: [], events: [], activity: [], leftAt: Infinity, key: this._key() }; this.students.push(s); return { ...r, code: s.code, accessKey: s.key }; });
  }
  async resetKey(sectionId, code) { const s = this.students.find((x) => x.code === code); s.key = this._key(); return { accessKey: s.key }; }
  async setActive(sectionId, code, active) { this.students.find((x) => x.code === code).active = active; }
}
