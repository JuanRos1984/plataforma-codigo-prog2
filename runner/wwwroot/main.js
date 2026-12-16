const $ = (id) => document.getElementById(id);
const files = [
  { name: 'Program.cs', text: 'using System;\n\nvar g = new Greeter();\nConsole.Write("Tu nombre: ");\nvar nombre = Console.ReadLine();\nConsole.WriteLine(g.Saludar(nombre ?? "anónimo"));\nConsole.Write("Un número: ");\nvar n = int.Parse(Console.ReadLine()!);\nConsole.WriteLine($"Doble: {n * 2}");\n' },
  { name: 'Greeter.cs', text: 'public class Greeter\n{\n    public string Saludar(string n) => $"Hola, {n}!";\n}\n' }
];
let cur = 0, worker, sab, flag, data, ready = false;
$('isol').textContent = self.crossOriginIsolated ? 'aislado ✔ (SharedArrayBuffer ok)' : 'NO aislado ✘';

// ---- editor con pegado bloqueado + telemetría ----
const ed = $('ed');
const tele = [];
function log(kind, extra = '') {
  tele.push({ t: Date.now(), kind, extra });
  $('tele').insertAdjacentHTML('beforeend', `<div>${new Date().toLocaleTimeString()} ${kind} ${extra}</div>`);
  $('tele').scrollTop = 1e9;
}
for (const ev of ['paste', 'drop', 'contextmenu', 'dragover']) {
  ed.addEventListener(ev, (e) => { e.preventDefault(); if (ev !== 'dragover') log('BLOQUEADO:' + ev); });
}
ed.addEventListener('beforeinput', (e) => {
  if (/^insertFrom(Paste|Drop|Yank)|^insertReplacementText/.test(e.inputType)) { e.preventDefault(); log('BLOQUEADO:' + e.inputType); }
  else if (e.inputType === 'insertText' && e.data && e.data.length > 8) log('RAFAGA', e.data.length + ' chars');
});
ed.addEventListener('keydown', (e) => {
  if ((e.ctrlKey || e.metaKey) && e.key.toLowerCase() === 'v' || (e.shiftKey && e.key === 'Insert')) { e.preventDefault(); log('BLOQUEADO:atajo-pegar'); }
  if (e.key === 'Tab') { e.preventDefault(); document.execCommand('insertText', false, '    '); }
});
ed.addEventListener('input', () => { files[cur].text = ed.value; });

function tabs() {
  $('tabs').innerHTML = '';
  files.forEach((f, i) => {
    const b = document.createElement('button'); b.textContent = f.name; if (i === cur) b.className = 'on';
    b.onclick = () => { files[cur].text = ed.value; cur = i; tabs(); ed.value = files[cur].text; };
    $('tabs').append(b);
  });
}
tabs(); ed.value = files[0].text;

// ---- worker / consola ----
const out = $('out');
function print(text, cls = '') { const s = document.createElement('span'); s.className = cls; s.textContent = text; out.append(s); out.scrollTop = 1e9; }
function start() {
  ready = false; $('run').disabled = true; $('status').textContent = 'cargando runtime…';
  sab = new SharedArrayBuffer(8 + 65536); flag = new Int32Array(sab, 0, 2); data = new Uint8Array(sab, 8);
  worker = new Worker('worker.js', { type: 'module' });
  worker.onmessage = (e) => {
    const m = e.data;
    if (m.type === 'ready') { ready = true; $('run').disabled = false; $('status').textContent = `listo · runtime ${m.bootMs} ms · ${m.refs} referencias en ${m.refsMs} ms`; }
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
  const line = $('stdin').value; $('stdin').value = ''; $('stdin').disabled = true;
  print(line + '\n', 'i');
  const bytes = new TextEncoder().encode(line);
  data.set(bytes); Atomics.store(flag, 1, bytes.length); Atomics.store(flag, 0, 1); Atomics.notify(flag, 0);
});
$('run').onclick = () => { files[cur].text = ed.value; out.textContent = ''; $('run').disabled = true; worker.postMessage({ type: 'run', files }); };
$('stop').onclick = () => { worker.terminate(); print('\n— detenido; reiniciando runtime —\n', 'i'); start(); };
start();
