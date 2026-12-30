// Hizuku Desktop: a small PC and phone in the browser. Everything here stays in this browser.
const $ = (id) => document.getElementById(id);
const el = (tag, props = {}, ...kids) => { const e = Object.assign(document.createElement(tag), props); e.append(...kids); return e; };
const button = (textContent, onclick, className = '') => el('button', { textContent, onclick, className });
const pad = (n) => String(n).padStart(2, '0');

// --- Files, kept in IndexedDB ------------------------------------------------

const db = new Promise((resolve, reject) => {
  const open = indexedDB.open('hizuku-desktop', 1);
  open.onupgradeneeded = () => open.result.createObjectStore('files', { keyPath: 'name' });
  open.onsuccess = () => resolve(open.result);
  open.onerror = () => reject(open.error);
});
async function store(mode, run) {
  const request = run((await db).transaction('files', mode).objectStore('files'));
  return new Promise((resolve, reject) => {
    request.onsuccess = () => resolve(request.result);
    request.onerror = () => reject(request.error);
  });
}
const files = {
  all: () => store('readonly', (s) => s.getAll()),
  get: (name) => store('readonly', (s) => s.get(name)),
  // data is a string or a Blob
  save: (name, data) => store('readwrite', (s) => s.put({ name, data, time: Date.now() })),
  remove: (name) => store('readwrite', (s) => s.delete(name)),
};
const textOf = async (file) => (typeof file.data === 'string' ? file.data : file.data.text());
const blobOf = (file) => (typeof file.data === 'string' ? new Blob([file.data], { type: 'text/plain' }) : file.data);
const saved = (key, fallback) => { try { return JSON.parse(localStorage.getItem('desktop-' + key)) ?? fallback; } catch { return fallback; } };
const remember = (key, value) => localStorage.setItem('desktop-' + key, JSON.stringify(value));

// --- Running code, in a sandboxed frame --------------------------------------

const LANGUAGES = { javascript: 'JavaScript', typescript: 'TypeScript', python: 'Python', lua: 'Lua', html: 'HTML' };
const BY_EXTENSION = { js: 'javascript', mjs: 'javascript', ts: 'typescript', py: 'python', lua: 'lua', html: 'html', htm: 'html' };
const languageOf = (name) => BY_EXTENSION[name.split('.').pop().toLowerCase()];

/** Makes a runner. run() resolves when the code ends; onOut receives its output. */
function createRunner(onOut) {
  const frame = el('iframe', { src: '/runner', title: 'Program window' });
  frame.setAttribute('sandbox', 'allow-scripts allow-modals');
  let finish = null;
  let ready;
  const loaded = new Promise((r) => { ready = r; });
  const listen = ({ source, data }) => {
    if (source !== frame.contentWindow) return;
    if (data.type === 'ready') ready();
    if (data.type === 'out') onOut(data.text);
    if (data.type === 'error') onOut(data.text + '\n');
    if (data.type === 'done' || data.type === 'error') { finish?.(); finish = null; }
  };
  addEventListener('message', listen);
  return {
    frame,
    async run(lang, code, input = '') {
      await loaded;
      if (lang === 'typescript') {
        const res = await fetch('/v1/strip-types', {
          method: 'POST', headers: { authorization: 'Bearer ' + localStorage.getItem('hizuku-key') }, body: JSON.stringify({ code }),
        });
        const body = await res.json();
        if (!res.ok) return onOut(body.error + '\n');
        ({ code } = body);
        lang = 'javascript';
      }
      finish?.();
      await new Promise((r) => { finish = r; frame.contentWindow.postMessage({ lang, code, input }, '*'); });
    },
    stop: () => frame.contentWindow.postMessage({ lang: 'stop', code: '' }, '*'),
    close: () => removeEventListener('message', listen),
  };
}

// --- Windows -----------------------------------------------------------------

let top_ = 10;
let count = 0;
const isPhone = () => document.body.classList.contains('phone');

function openApp(id, arg) {
  const app = APPS[id];
  const body = el('div', { className: 'body' });
  const cleanups = [];
  const task = button(app.icon + ' ' + app.name, () => (win.hidden || !task.classList.contains('on') ? focus() : hide()));
  const focus = () => {
    win.hidden = false;
    win.style.zIndex = ++top_;
    document.querySelectorAll('#tasks .on').forEach((t) => t.classList.remove('on'));
    task.classList.add('on');
  };
  const hide = () => { win.hidden = true; task.classList.remove('on'); };
  const close = () => { cleanups.forEach((f) => f()); win.remove(); task.remove(); };
  const tool = (text, label, onclick) => el('button', { textContent: text, ariaLabel: label, title: label, onclick });
  const title = el('div', { className: 'title' }, el('span', { textContent: app.name }),
    tool('–', 'Minimize', hide), tool('□', 'Maximize', () => win.classList.toggle('max')), tool('×', 'Close', close));
  const win = el('div', { className: 'win' }, title, body);
  const shift = (count++ % 8) * 26;
  const area = $('screen').getBoundingClientRect();
  Object.assign(win.style, {
    width: Math.min(app.w ?? 420, area.width) + 'px', height: Math.min(app.h ?? 460, area.height) + 'px',
    left: Math.max(0, Math.min(120 + shift, area.width - (app.w ?? 420))) + 'px', top: Math.max(0, Math.min(24 + shift, area.height - (app.h ?? 460))) + 'px',
  });
  win.addEventListener('pointerdown', focus, true);
  title.onpointerdown = (e) => {
    if (e.target.closest('button') || isPhone() || win.classList.contains('max')) return;
    const dx = e.clientX - win.offsetLeft, dy = e.clientY - win.offsetTop;
    title.setPointerCapture(e.pointerId);
    title.onpointermove = (m) => {
      win.style.left = Math.min(Math.max(m.clientX - dx, 60 - win.offsetWidth), area.width - 60) + 'px';
      win.style.top = Math.min(Math.max(m.clientY - dy, 0), area.height - 40) + 'px';
    };
    title.onpointerup = () => { title.onpointermove = null; };
  };
  $('screen').append(win);
  $('tasks').append(task);
  focus();
  app.open(body, { onClose: (f) => cleanups.push(f), arg, win, focused: () => !win.hidden && task.classList.contains('on') });
}

const padded = (body, ...kids) => { const p = el('div', { className: 'pad' }, ...kids); body.append(p); return p; };
const every = (ctx, ms, f) => { const t = setInterval(f, ms); ctx.onClose(() => clearInterval(t)); f(); };
const mediaError = (e) => (e.name === 'NotAllowedError' ? 'You need to allow access for this to work.' : 'Not available on this device: ' + e.message);

/** A list the user can add to, kept in this browser. */
function simpleList(body, key, placeholders, draw) {
  const items = saved(key, []);
  const inputs = placeholders.map((placeholder) => el('input', { placeholder, ariaLabel: placeholder, className: 'grow' }));
  const list = el('div', { className: 'list' });
  const show = () => {
    remember(key, items);
    list.replaceChildren(...items.map((item, i) => el('div', {}, ...draw(item, show),
      el('button', { textContent: '×', ariaLabel: 'Delete', onclick: () => { items.splice(i, 1); show(); } }))));
  };
  const form = el('form', { className: 'row', onsubmit: (e) => {
    e.preventDefault();
    if (!inputs[0].value.trim()) return;
    items.push({ values: inputs.map((x) => x.value.trim()), done: false });
    inputs.forEach((x) => { x.value = ''; });
    show();
  } }, ...inputs, el('button', { className: 'main', textContent: 'Add' }));
  padded(body, form, list);
  show();
}

// --- Apps --------------------------------------------------------------------

const APPS = {
  hizuku: { name: 'Hizuku', icon: '💬', w: 760, h: 600, open: (body) => body.append(el('iframe', { src: '/', title: 'Hizuku chat' })) },

  browser: { name: 'Browser', icon: '🌐', w: 860, h: 600, open(body, { arg }) {
    const frame = el('iframe', { title: 'Web page', referrerPolicy: 'no-referrer' });
    frame.setAttribute('sandbox', 'allow-scripts allow-forms allow-same-origin allow-popups');
    const address = el('input', { className: 'grow', placeholder: 'Web address, or words to search Wikipedia', ariaLabel: 'Address' });
    const visited = [];
    const go = (text, record = true) => {
      const t = text.trim();
      if (!t) return;
      const isAddress = /^https?:\/\//i.test(t) || /^[\w-]+(\.[\w-]+)+(\/\S*)?$/.test(t);
      let url;
      try {
        url = new URL(isAddress ? (/^https?:/i.test(t) ? t : 'https://' + t) : 'https://en.wikipedia.org/w/index.php?search=' + encodeURIComponent(t));
      } catch { return; }
      // Hizuku's own pages hold your key, so they do not load as a web page here.
      if (url.origin === location.origin) return;
      address.value = frame.src = url.href;
      if (record) visited.push(url.href);
    };
    body.append(el('form', { className: 'row pad', style: 'flex: none', onsubmit: (e) => { e.preventDefault(); go(address.value); } },
      el('button', { type: 'button', textContent: '←', ariaLabel: 'Back', onclick: () => { if (visited.length > 1) { visited.pop(); go(visited.at(-1), false); } } }),
      address, el('button', { className: 'main', textContent: 'Go' }),
      el('button', { type: 'button', textContent: 'Open in real tab', onclick: () => { if (address.value) open(address.value, '_blank', 'noopener'); } })),
    el('div', { className: 'dim', style: 'padding: 0 12px 8px', textContent: 'Some big sites (Google, YouTube, Roblox) refuse to load inside another page. If one stays blank, use "Open in real tab".' }), frame);
    go(arg ?? 'https://en.wikipedia.org/wiki/Main_Page');
  } },

  code: { name: 'Code', icon: '👨‍💻', w: 780, h: 600, open(body, ctx) {
    const { arg } = ctx;
    const lang = el('select', { ariaLabel: 'Language' }, ...Object.entries(LANGUAGES).map(([value, textContent]) => el('option', { value, textContent })));
    lang.value = arg?.lang ?? 'python';
    const name = el('input', { placeholder: 'File name', ariaLabel: 'File name', value: arg?.name ?? '' });
    const code = el('textarea', { className: 'fill mono', spellcheck: false, ariaLabel: 'Code', value: arg?.code ?? 'for i in range(1, 6):\n    print("Hello", i)\n' });
    const input = el('textarea', { rows: 1, className: 'mono', placeholder: 'Input for the program, one line per question it asks', ariaLabel: 'Program input' });
    const out = el('pre', { className: 'out' });
    const note = el('span', { className: 'dim', role: 'status' });
    const runner = createRunner((t) => { if (out.textContent.length < 200000) out.append(t); out.scrollTop = out.scrollHeight; });
    ctx.onClose(runner.close);
    const run = async () => {
      out.textContent = '';
      const web = lang.value === 'html';
      out.hidden = web;
      Object.assign(runner.frame.style, web ? { position: '', flex: 1, height: '', opacity: 1 } : { position: 'absolute', height: '0', opacity: 0 });
      note.textContent = lang.value === 'python' ? 'Starting Python...' : 'Running...';
      await runner.run(lang.value, code.value, input.value);
      note.textContent = 'Finished.';
    };
    code.onkeydown = (e) => {
      if (e.key === 'Enter' && (e.ctrlKey || e.metaKey)) { e.preventDefault(); run(); }
    };
    padded(body, el('div', { className: 'row' }, lang, button('Run', run, 'main'), button('Stop', runner.stop), name,
      button('Save', async () => {
        if (!name.value.trim()) { note.textContent = 'Give it a file name first.'; return; }
        await files.save(name.value.trim(), code.value);
        note.textContent = 'Saved to Files.';
      }), note), code, input, out, runner.frame);
    Object.assign(runner.frame.style, { position: 'absolute', height: '0', opacity: 0 });
    if (arg?.run) run();
  } },

  terminal: { name: 'Terminal', icon: '⌨️', w: 640, h: 420, open(body, ctx) {
    const out = el('pre', { className: 'out', textContent: 'Hizuku terminal. Type help.\n' });
    const line = el('input', { className: 'grow mono', ariaLabel: 'Command', autocomplete: 'off', spellcheck: false });
    const print = (t) => { out.append(t); out.scrollTop = out.scrollHeight; };
    const runner = createRunner(print);
    ctx.onClose(runner.close);
    Object.assign(runner.frame.style, { position: 'absolute', height: '0', opacity: 0 });
    const history = [];
    const load = async (name) => { const f = await files.get(name ?? ''); if (!f) throw new Error('No file called ' + (name ?? '(nothing)')); return textOf(f); };
    const commands = {
      help: () => 'ls, cat FILE, rm FILE, echo TEXT, echo TEXT > FILE, run FILE, python CODE, js CODE, lua CODE, open APP, date, clear\nFor a full Linux shell, open the Linux PC app.',
      ls: async () => (await files.all()).map((f) => f.name).join('\n') || '(no files)',
      cat: load,
      rm: async (name) => { await load(name); await files.remove(name); return ''; },
      date: () => new Date().toString(),
      clear: () => { out.textContent = ''; return ''; },
      echo: async (text) => {
        const m = /^(.*?)\s*>\s*(\S+)$/s.exec(text);
        if (!m) return text;
        await files.save(m[2], m[1] + '\n');
        return '';
      },
      open: (id) => { if (!Object.hasOwn(APPS, id)) throw new Error('Apps: ' + Object.keys(APPS).join(', ')); openApp(id); return ''; },
      run: async (name) => {
        const code = await load(name);
        if (!languageOf(name) || languageOf(name) === 'html') throw new Error('Can run .py, .js, .ts and .lua files here.');
        await runner.run(languageOf(name), code);
        return '';
      },
      python: async (code) => { await runner.run('python', code); return ''; },
      js: async (code) => { await runner.run('javascript', code); return ''; },
      lua: async (code) => { await runner.run('lua', code); return ''; },
    };
    line.onkeydown = (e) => { if (e.key === 'ArrowUp' && history.length) { e.preventDefault(); line.value = history.at(-1); } };
    padded(body, out, el('form', { className: 'row', onsubmit: async (e) => {
      e.preventDefault();
      const text = line.value.trim();
      if (!text) return;
      history.push(text);
      line.value = '';
      print('$ ' + text + '\n');
      const [, name, rest] = /^(\S+)\s*(.*)$/s.exec(text);
      try {
        if (!Object.hasOwn(commands, name)) throw new Error('Unknown command: ' + name + '. Type help.');
        const result = await commands[name](rest);
        if (result) print(result.replace(/\n?$/, '\n'));
      } catch (error) { print(error.message + '\n'); }
    } }, '$', line), runner.frame);
    line.focus();
  } },

  linux: { name: 'Linux PC', icon: '🐧', w: 820, h: 560, open: (body) => body.append(el('iframe', { src: '/vm', title: 'PC emulator' })) },

  files: { name: 'Files', icon: '📁', w: 520, open(body) {
    const list = el('div', { className: 'list' });
    const open = async (f) => {
      const lang = languageOf(f.name);
      if (typeof f.data !== 'string' && f.data.type.startsWith('image/')) openApp('photos', f);
      else if (typeof f.data !== 'string' && /^(audio|video)\//.test(f.data.type)) openApp('music', f);
      else if (lang) openApp('code', { lang, name: f.name, code: await textOf(f) });
      else openApp('notes', { name: f.name, text: await textOf(f) });
    };
    const show = async () => {
      const all = await files.all();
      list.replaceChildren(...all.map((f) => el('div', {}, el('span', { className: 'grow', textContent: f.name }),
        button('Open', () => open(f)),
        button('Download', () => {
          const href = URL.createObjectURL(blobOf(f));
          el('a', { href, download: f.name }).click();
          setTimeout(() => URL.revokeObjectURL(href), 1000);
        }),
        button('Delete', async () => { if (confirm('Delete ' + f.name + '?')) { await files.remove(f.name); show(); } }))));
      if (!all.length) list.append(el('p', { className: 'dim', textContent: 'No files yet. Save one from Notes, Code, Paint or Camera, or add some.' }));
    };
    const pick = el('input', { type: 'file', multiple: true, hidden: true, onchange: async () => {
      for (const f of pick.files) {
        const isText = f.type.startsWith('text/') || languageOf(f.name) || /\.(txt|md|json|csv|luau)$/i.test(f.name);
        await files.save(f.name, isText ? await f.text() : new Blob([f], { type: f.type }));
      }
      pick.value = '';
      show();
    } });
    padded(body, el('div', { className: 'row' }, button('Add files', () => pick.click(), 'main'), button('Refresh', show), pick), list);
    show();
  } },

  notes: { name: 'Notes', icon: '📝', open(body, { arg }) {
    const name = el('input', { className: 'grow', value: arg?.name ?? 'note.txt', ariaLabel: 'File name' });
    const text = el('textarea', { className: 'fill', value: arg?.text ?? '', ariaLabel: 'Note' });
    const note = el('span', { className: 'dim', role: 'status' });
    padded(body, el('div', { className: 'row' }, name, button('Save', async () => {
      if (!name.value.trim()) return;
      await files.save(name.value.trim(), text.value);
      note.textContent = 'Saved.';
    }, 'main'), note), text);
  } },

  calculator: { name: 'Calculator', icon: '🧮', w: 300, h: 420, open(body) {
    const screen = el('input', { readOnly: true, ariaLabel: 'Result', style: 'font-size: 24px; text-align: right' });
    let first = null, op = null, fresh = true;
    const apply = () => {
      const a = first, b = Number(screen.value);
      const value = { '+': a + b, '−': a - b, '×': a * b, '÷': a / b }[op];
      screen.value = Number.isFinite(value) ? Number(value.toPrecision(12)) : 'Error';
    };
    const press = (k) => () => {
      if (/[\d.]/.test(k)) {
        if (fresh) { screen.value = ''; fresh = false; }
        if (k !== '.' || !screen.value.includes('.')) screen.value += k;
      } else if (k === 'C') { screen.value = '0'; first = op = null; fresh = true; }
      else {
        if (op && !fresh) apply();
        first = Number(screen.value);
        op = k === '=' ? null : k;
        fresh = true;
      }
    };
    screen.value = '0';
    padded(body, screen, el('div', { className: 'keys' }, ...[...'789÷456×123−0.=+', 'C'].map((k) => button(k, press(k), k === '=' ? 'main' : ''))));
  } },

  calendar: { name: 'Calendar', icon: '📅', w: 420, open(body) {
    const month = new Date();
    month.setDate(1);
    const head = el('strong', { className: 'grow' }), days = el('div', { className: 'days' }), events = el('div');
    const show = () => {
      const now = new Date();
      head.textContent = month.toLocaleDateString([], { month: 'long', year: 'numeric' });
      const last = new Date(month.getFullYear(), month.getMonth() + 1, 0).getDate();
      days.replaceChildren(...['Mon', 'Tue', 'Wed', 'Thu', 'Fri', 'Sat', 'Sun'].map((d) => el('span', { className: 'dim', textContent: d })),
        ...Array.from({ length: (month.getDay() + 6) % 7 }, () => el('span')),
        ...Array.from({ length: last }, (_, i) => el('span', {
          textContent: i + 1, className: i + 1 === now.getDate() && month.getMonth() === now.getMonth() && month.getFullYear() === now.getFullYear() ? 'today' : '',
        })));
    };
    const move = (by) => () => { month.setMonth(month.getMonth() + by); show(); };
    padded(body, el('div', { className: 'row' }, button('←', move(-1)), head, button('→', move(1))), days, el('strong', { textContent: 'Events' }));
    body.append(events);
    simpleList(events, 'events', ['Event', 'When'], (item) => [el('span', { className: 'grow', textContent: item.values.filter(Boolean).join(', ') })]);
    show();
  } },

  clock: { name: 'Clock', icon: '⏰', w: 340, h: 380, open(body, ctx) {
    const now = el('div', { className: 'big' }), watch = el('div', { className: 'big' }), left = el('div', { className: 'big', role: 'timer' });
    let started = 0, passed = 0, ends = 0;
    const minutes = el('input', { type: 'number', min: 0.1, step: 'any', value: 5, ariaLabel: 'Minutes', style: 'width: 80px' });
    const time = (ms) => pad(Math.floor(ms / 60000)) + ':' + pad(Math.floor(ms / 1000) % 60);
    every(ctx, 100, () => {
      now.textContent = new Date().toLocaleTimeString();
      const ms = passed + (started ? Date.now() - started : 0);
      watch.textContent = time(ms) + '.' + Math.floor(ms / 100) % 10;
      const rest = Math.max(0, ends - Date.now());
      left.textContent = ends && !rest ? "Time's up!" : time(rest);
    });
    padded(body, now, el('strong', { textContent: 'Stopwatch' }), watch, el('div', { className: 'row' },
      button('Start / stop', () => { if (started) { passed += Date.now() - started; started = 0; } else started = Date.now(); }, 'main'),
      button('Reset', () => { passed = started = 0; })),
    el('strong', { textContent: 'Timer' }), left, el('div', { className: 'row' }, minutes, 'minutes',
      button('Start', () => { ends = Date.now() + Number(minutes.value) * 60000; }, 'main'), button('Cancel', () => { ends = 0; })));
  } },

  paint: { name: 'Paint', icon: '🎨', w: 700, h: 560, open(body) {
    const canvas = el('canvas', { width: 1000, height: 620, style: 'background: #fff; border: 1px solid var(--line); touch-action: none; cursor: crosshair' });
    const color = el('input', { type: 'color', value: '#0c6b52', ariaLabel: 'Color' }), size = el('input', { type: 'range', min: 1, max: 60, value: 8, ariaLabel: 'Brush size' });
    const g = canvas.getContext('2d');
    const clear = () => { g.fillStyle = '#fff'; g.fillRect(0, 0, canvas.width, canvas.height); };
    const at = (e) => { const r = canvas.getBoundingClientRect(); return [(e.clientX - r.left) * canvas.width / r.width, (e.clientY - r.top) * canvas.height / r.height]; };
    clear();
    g.lineCap = g.lineJoin = 'round';
    canvas.onpointerdown = (e) => {
      canvas.setPointerCapture(e.pointerId);
      g.strokeStyle = color.value;
      g.lineWidth = size.value;
      g.beginPath();
      g.moveTo(...at(e));
      canvas.onpointermove = (m) => { g.lineTo(...at(m)); g.stroke(); };
      canvas.onpointermove(e);
    };
    canvas.onpointerup = canvas.onpointercancel = () => { canvas.onpointermove = null; };
    const note = el('span', { className: 'dim', role: 'status' });
    padded(body, el('div', { className: 'row' }, color, size, button('Eraser', () => { color.value = '#ffffff'; }), button('Clear', clear),
      button('Save', () => canvas.toBlob(async (b) => { const name = 'drawing-' + Date.now() + '.png'; await files.save(name, b); note.textContent = 'Saved as ' + name; }), 'main'), note), canvas);
  } },

  photos: { name: 'Photos', icon: '🖼️', w: 600, open(body, ctx) {
    const grid = el('div', { className: 'pad' });
    body.append(grid);
    const urls = [];
    ctx.onClose(() => urls.forEach(URL.revokeObjectURL));
    (async () => {
      const all = ctx.arg ? [ctx.arg] : (await files.all()).filter((f) => typeof f.data !== 'string' && f.data.type.startsWith('image/'));
      for (const f of all) {
        urls.push(URL.createObjectURL(f.data));
        grid.append(el('figure', { style: 'margin: 0' }, el('img', { src: urls.at(-1), alt: f.name, style: 'max-width: 100%' }), el('figcaption', { className: 'dim', textContent: f.name })));
      }
      if (!all.length) grid.append(el('p', { className: 'dim', textContent: 'No pictures yet. Add some in Files, or make one with Paint or Camera.' }));
    })();
  } },

  music: { name: 'Music', icon: '🎵', w: 460, open(body, ctx) {
    const player = el('video', { controls: true, style: 'width: 100%; max-height: 260px; background: #000' });
    const list = el('div', { className: 'list' });
    let url;
    const play = (f) => { URL.revokeObjectURL(url); player.src = url = URL.createObjectURL(f.data); player.play().catch(() => {}); };
    ctx.onClose(() => { player.pause(); URL.revokeObjectURL(url); });
    padded(body, player, list);
    (async () => {
      const all = (await files.all()).filter((f) => typeof f.data !== 'string' && /^(audio|video)\//.test(f.data.type));
      list.append(...all.map((f) => el('div', {}, el('span', { className: 'grow', textContent: f.name }), button('Play', () => play(f)))));
      if (!all.length) list.append(el('p', { className: 'dim', textContent: 'No music or videos yet. Add some in Files.' }));
    })();
    if (ctx.arg) play(ctx.arg);
  } },

  camera: { name: 'Camera', icon: '📷', w: 520, open(body, ctx) {
    const video = el('video', { autoplay: true, muted: true, playsInline: true }), note = el('span', { className: 'dim', role: 'status' });
    let stream;
    let closed = false;
    const stop = () => stream?.getTracks().forEach((t) => t.stop());
    ctx.onClose(() => { closed = true; stop(); });
    padded(body, el('div', { className: 'row' }, button('Turn on', async () => {
      try { stream = await navigator.mediaDevices.getUserMedia({ video: true }); if (closed) stop(); video.srcObject = stream; note.textContent = ''; } catch (e) { note.textContent = mediaError(e); }
    }, 'main'), button('Take photo', () => {
      if (!video.videoWidth) { note.textContent = 'Turn the camera on first.'; return; }
      const c = el('canvas', { width: video.videoWidth, height: video.videoHeight });
      c.getContext('2d').drawImage(video, 0, 0);
      c.toBlob(async (b) => { await files.save('photo-' + Date.now() + '.png', b); note.textContent = 'Saved to Photos.'; });
    }), note), video);
  } },

  recorder: { name: 'Recorder', icon: '🎙️', w: 380, h: 240, open(body, ctx) {
    const note = el('span', { className: 'dim', role: 'status', textContent: 'Records from your microphone.' });
    let recorder;
    const stop = () => { if (recorder?.state === 'recording') recorder.stop(); };
    ctx.onClose(stop);
    padded(body, el('div', { className: 'row' }, button('Record', async () => {
      if (recorder?.state === 'recording') return;
      try {
        const stream = await navigator.mediaDevices.getUserMedia({ audio: true });
        const parts = [];
        recorder = new MediaRecorder(stream);
        recorder.ondataavailable = (e) => parts.push(e.data);
        recorder.onstop = async () => {
          stream.getTracks().forEach((t) => t.stop());
          await files.save('recording-' + Date.now() + '.webm', new Blob(parts, { type: recorder.mimeType.split(';')[0] || 'audio/webm' }));
          note.textContent = 'Saved. Play it in Music.';
        };
        recorder.start();
        note.textContent = 'Recording...';
      } catch (e) { note.textContent = mediaError(e); }
    }, 'main'), button('Stop', stop)), note);
  } },

  maps: { name: 'Maps', icon: '🗺️', w: 760, h: 560, open: (body) => body.append(el('iframe', { src: 'https://www.openstreetmap.org/export/embed.html?bbox=-130%2C-50%2C150%2C70&layer=mapnik', title: 'Map' })) },

  todo: { name: 'To-do', icon: '✅', open: (body) => simpleList(body, 'todo', ['Something to do'], (item, show) => [
    el('input', { type: 'checkbox', checked: item.done, ariaLabel: item.values[0], onchange: (e) => { item.done = e.target.checked; show(); } }),
    el('span', { className: 'grow', textContent: item.values[0], style: item.done ? 'text-decoration: line-through; opacity: .6' : '' })]) },

  contacts: { name: 'Contacts', icon: '👤', open: (body) => simpleList(body, 'contacts', ['Name', 'Phone or email'], (item) => [
    el('span', { className: 'grow' }, el('strong', { textContent: item.values[0] }), ' ' + item.values[1])]) },

  snake: { name: 'Snake', icon: '🐍', w: 400, h: 500, open(body, ctx) {
    const N = 18, C = 20;
    const canvas = el('canvas', { width: N * C, height: N * C, style: 'background: #111715; margin: auto' }), score = el('strong');
    const g = canvas.getContext('2d');
    let snake, dir, next, food, dead;
    const drop = () => { do food = [Math.floor(Math.random() * N), Math.floor(Math.random() * N)]; while (snake.some(([x, y]) => x === food[0] && y === food[1])); };
    const reset = () => { snake = [[8, 9], [7, 9], [6, 9]]; dir = next = [1, 0]; dead = false; drop(); };
    const turn = (x, y) => { if (dir[0] !== -x || dir[1] !== -y) next = [x, y]; };
    const key = (e) => {
      const d = { ArrowUp: [0, -1], ArrowDown: [0, 1], ArrowLeft: [-1, 0], ArrowRight: [1, 0] }[e.key];
      if (d && ctx.focused()) { e.preventDefault(); turn(...d); }
    };
    addEventListener('keydown', key);
    ctx.onClose(() => removeEventListener('keydown', key));
    padded(body, el('div', { className: 'row' }, score, button('New game', () => reset(), 'main'), button('↑', () => turn(0, -1)), button('↓', () => turn(0, 1)), button('←', () => turn(-1, 0)), button('→', () => turn(1, 0))), canvas);
    reset();
    every(ctx, 130, () => {
      if (!dead && ctx.focused()) {
        dir = next;
        const head = [snake[0][0] + dir[0], snake[0][1] + dir[1]];
        const ate = head[0] === food[0] && head[1] === food[1];
        if (!ate) snake.pop();
        dead = head.some((v) => v < 0 || v >= N) || snake.some(([x, y]) => x === head[0] && y === head[1]);
        if (!dead) snake.unshift(head);
        if (ate) drop();
      }
      g.clearRect(0, 0, N * C, N * C);
      g.fillStyle = '#ff8a80';
      g.fillRect(food[0] * C, food[1] * C, C - 1, C - 1);
      g.fillStyle = dead ? '#777' : '#63d3ac';
      snake.forEach(([x, y]) => g.fillRect(x * C, y * C, C - 1, C - 1));
      score.textContent = (dead ? 'Game over. ' : '') + 'Score ' + (snake.length - 3);
    });
  } },

  tiles: { name: '2048', icon: '🔢', w: 380, h: 500, open(body, ctx) {
    const board = el('div', { className: 'board' }), score = el('strong');
    let cells, points;
    const spawn = () => { const free = cells.flatMap((v, i) => (v ? [] : i)); if (free.length) cells[free[Math.floor(Math.random() * free.length)]] = Math.random() < 0.9 ? 2 : 4; };
    const lines = { ArrowLeft: (r, c) => r * 4 + c, ArrowRight: (r, c) => r * 4 + 3 - c, ArrowUp: (r, c) => c * 4 + r, ArrowDown: (r, c) => (3 - c) * 4 + r };
    const slide = (at) => {
      const old = cells;
      const result = Array(16).fill(0);
      let gained = 0;
      for (let r = 0; r < 4; r++) {
        const row = [0, 1, 2, 3].map((c) => old[at(r, c)]).filter(Boolean);
        for (let c = 0; c < row.length - 1; c++) if (row[c] === row[c + 1]) { row[c] *= 2; gained += row[c]; row.splice(c + 1, 1); }
        row.forEach((v, c) => { result[at(r, c)] = v; });
      }
      return { result, gained, moved: result.some((v, i) => v !== old[i]) };
    };
    const show = () => {
      board.replaceChildren(...cells.map((v) => el('div', { textContent: v || '', style: v ? `background: hsl(${160 - Math.log2(v) * 12} 45% ${80 - Math.log2(v) * 3}%)` : '' })));
      score.textContent = (Object.values(lines).some((at) => slide(at).moved) ? '' : 'Game over. ') + 'Score ' + points;
    };
    const move = (key) => { const { result, gained, moved } = slide(lines[key]); if (moved) { cells = result; points += gained; spawn(); show(); } };
    const reset = () => { cells = Array(16).fill(0); points = 0; spawn(); spawn(); show(); };
    const key = (e) => { if (lines[e.key] && ctx.focused()) { e.preventDefault(); move(e.key); } };
    addEventListener('keydown', key);
    ctx.onClose(() => removeEventListener('keydown', key));
    padded(body, el('div', { className: 'row' }, score, button('New game', reset, 'main'), ...[['↑', 'ArrowUp'], ['↓', 'ArrowDown'], ['←', 'ArrowLeft'], ['→', 'ArrowRight']].map(([t, k]) => button(t, () => move(k)))), board);
    reset();
  } },

  settings: { name: 'Settings', icon: '⚙️', h: 300, open(body) {
    padded(body, el('strong', { textContent: 'Wallpaper' }), el('div', { className: 'row' },
      ...[['Forest', '#1d4a3d'], ['Night', '#1b2233'], ['Plum', '#43264a'], ['Rust', '#6b3423'], ['Slate', '#4a565c']].map(([name, color]) =>
        button(name, () => { remember('wall', color); document.body.style.setProperty('--wall', color); }))),
    el('p', { className: 'dim', textContent: 'Your files, notes and lists are stored in this browser only. Clearing its data deletes them.' }));
  } },
};

// --- Start -------------------------------------------------------------------

function setMode(phone) {
  document.body.classList.toggle('phone', phone);
  $('mode').textContent = phone ? 'Switch to PC' : 'Switch to phone';
  remember('phone', phone);
}

document.body.style.setProperty('--wall', saved('wall', '#1d4a3d'));
$('icons').append(...Object.entries(APPS).map(([id, app]) => el('button', { className: 'icon', onclick: () => openApp(id) }, el('b', { textContent: app.icon }), app.name)));
setMode(saved('phone', innerWidth < 600));
$('mode').onclick = () => setMode(!isPhone());
$('home').onclick = () => { document.querySelectorAll('.win').forEach((w) => { w.hidden = true; }); document.querySelectorAll('#tasks .on').forEach((t) => t.classList.remove('on')); };
const tick = () => { $('clock').textContent = new Date().toLocaleTimeString([], { hour: '2-digit', minute: '2-digit' }); };
setInterval(tick, 5000);
tick();

// "Run" in a chat leaves the code here for the desktop to pick up, once.
const handoff = localStorage.getItem('hizuku-run');
if (handoff && location.hash === '#run') {
  localStorage.removeItem('hizuku-run');
  history.replaceState(null, '', '/desktop');
  try { openApp('code', { ...JSON.parse(handoff), run: true }); } catch { /* damaged handoff */ }
}
