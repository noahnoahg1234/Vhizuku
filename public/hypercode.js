const $ = (id) => document.getElementById(id);
const el = (tag, props = {}, ...kids) => { const e = Object.assign(document.createElement(tag), props); e.append(...kids); return e; };

const TRIES = 3;
const TIME_LIMIT = 15000;
// Emulators running at the same moment. All 20 agents have their own, but starting 20 Pythons at once would choke a computer.
const AT_ONCE = 5;

let build = null; // AbortController of the running build

async function api(path, body, signal) {
  const res = await fetch('/v1/hyper/' + path, {
    method: 'POST', signal, headers: { authorization: 'Bearer ' + localStorage.getItem('hizuku-key') }, body: JSON.stringify(body),
  });
  if (!res.ok) throw new Error((await res.json().catch(() => ({}))).error ?? 'Request failed (' + res.status + ')');
  return res;
}

let running = 0;
const queue = [];
async function turn(job) {
  if (running >= AT_ONCE) await new Promise((r) => queue.push(r));
  running++;
  try { return await job(); } finally { running--; queue.shift()?.(); }
}

const HELPERS = { javascript: 'function assert(ok, why) { if (!ok) throw new Error(why || "A test failed"); }\n' };

/** Runs code in a fresh emulator and returns {ok, output}. */
const test = (lang, code, signal, onStart) => turn(async () => {
  signal.throwIfAborted();
  onStart?.();
  let output = '';
  let slow = false;
  const emulator = createRunner((t) => { if (output.length < 20000) output += t; });
  $('emulators').append(emulator.frame);
  // Python needs a moment to load, so the clock leaves room for that.
  const timer = setTimeout(() => { slow = true; emulator.stop(); }, TIME_LIMIT + (lang === 'python' ? 15000 : 0));
  try {
    const { ok } = await emulator.run(lang, (HELPERS[lang] ?? '') + code);
    return { ok, output: slow ? output + 'It ran too long. Is there an endless loop?' : output };
  } finally {
    clearTimeout(timer);
    emulator.close();
  }
});

/** One agent: writes its piece, tests it, and mends it until it passes or runs out of tries. */
async function agent(number, piece, job) {
  const state = el('span', { className: 'state', textContent: 'Writing' });
  const code = el('pre'), said = el('pre', { hidden: true });
  const card = el('div', { className: 'agent' }, el('div', { className: 'dim', textContent: 'Agent ' + number }), el('b', { textContent: piece.signature }),
    el('p', { textContent: piece.does }), state, el('details', {}, el('summary', { textContent: 'Code and tests' }), code, said));
  $('agents').append(card);
  const set = (text, className = '') => { state.textContent = text; card.className = 'agent ' + className; };
  let work = {};
  let problem = null;
  try {
    for (let attempt = 1; attempt <= TRIES; attempt++) {
      set(attempt === 1 ? 'Writing' : 'Fixing, try ' + attempt);
      work = await (await api('piece', { goal: job.goal, lang: job.lang, piece, ...work, problem }, job.signal)).json();
      code.textContent = work.code + (work.tests ? '\n\n' + work.tests : '');
      set('Waiting for its emulator');
      const result = await test(job.lang, work.code + '\n\n' + work.tests, job.signal, () => set('Testing in emulator'));
      said.hidden = !result.output;
      said.textContent = result.output;
      // A test that never calls the function, or a missing function, proves nothing.
      const real = work.code.includes(piece.name) && work.tests.includes(piece.name + '(') && /assert/.test(work.tests);
      if (result.ok && real) {
        set(attempt === 1 ? 'Passed' : 'Passed after ' + attempt + ' tries', 'passed');
        // A passing test shows the joining agent what kinds of values this piece takes.
        const example = work.tests.split('\n').find((l) => l.includes(piece.name + '('))?.trim().slice(0, 200);
        return { ...piece, code: work.code, example };
      }
      problem = result.ok ? 'The tests did not call ' + piece.name + ' with assert.' : result.output.slice(-600) || 'A test failed.';
    }
    set('Could not pass its tests', 'failed');
  } catch (e) {
    set(job.signal.aborted ? 'Stopped' : e.message, 'failed');
  }
  return null;
}

/** Plans the pieces and starts an agent on each the moment it is known. */
async function plan(job, count) {
  const agents = [];
  const res = await api('plan', { goal: job.goal, lang: job.lang, agents: count }, job.signal);
  const reader = res.body.pipeThrough(new TextDecoderStream()).getReader();
  let buffer = '';
  for (;;) {
    const { value, done } = await reader.read();
    if (done) break;
    buffer += value;
    const events = buffer.split('\n\n');
    buffer = events.pop();
    for (const raw of events) {
      const event = JSON.parse(raw.slice(6));
      if (event.error) throw new Error(event.error);
      if (event.piece) agents.push(agent(agents.length + 1, event.piece, job).then((r) => { job.finished++; job.show(); return r; }));
      job.planned = agents.length;
      job.show();
    }
  }
  return Promise.all(agents);
}

/** Joins the pieces that passed with a main part, and tests the whole. */
async function join(job, pieces) {
  let code = '';
  let problem = null;
  let last;
  for (let attempt = 1; attempt <= TRIES; attempt++) {
    $('status').textContent = attempt === 1 ? 'Joining ' + pieces.length + ' pieces...' : 'Fixing the joined program, try ' + attempt + '...';
    ({ code } = await (await api('main', { goal: job.goal, lang: job.lang, pieces: pieces.map(({ signature, does, example }) => ({ signature, does, example })), code, problem }, job.signal)).json());
    const program = pieces.map((p) => p.code).join('\n\n') + '\n\n' + code + '\n';
    last = { program, ...(await test(job.lang, program, job.signal)) };
    if (last.ok) break;
    problem = last.output.slice(-600) || 'It failed without a message.';
  }
  return last;
}

$('form').onsubmit = async (e) => {
  e.preventDefault();
  build = new AbortController();
  const started = Date.now();
  const count = Math.min(20, Math.max(1, Math.round(Number($('count').value)) || 20));
  const job = { goal: $('goal').value.trim(), lang: $('lang').value, signal: build.signal, planned: 0, finished: 0,
    show: () => { $('status').textContent = job.planned + ' of ' + count + ' agents at work, ' + job.finished + ' finished. ' + Math.round((Date.now() - started) / 1000) + ' s'; } };
  $('agents').replaceChildren();
  $('result').hidden = true;
  $('go').disabled = true;
  $('stop').disabled = false;
  $('status').textContent = 'Planning...';
  const clock = setInterval(() => { if (job.planned && job.finished < job.planned) job.show(); }, 1000);
  try {
    const all = await plan(job, count);
    const pieces = all.filter(Boolean);
    build.signal.throwIfAborted();
    if (!all.length) throw new Error('The plan came out empty. Try describing the program in more detail.');
    if (!pieces.length) throw new Error('No piece passed its tests. Try a simpler program.');
    const whole = await join(job, pieces);
    $('program').textContent = whole.program;
    $('output').textContent = whole.output || '(nothing)';
    $('verdict').textContent = pieces.length + ' of ' + all.length + ' pieces passed their tests. ' + (whole.ok ? 'The joined program runs without errors. Check that what it printed makes sense: the agents tested the pieces, not the whole idea.' : 'The joined program still has an error, shown below.');
    $('result').hidden = false;
    $('desktop').onclick = () => { localStorage.setItem('hizuku-run', JSON.stringify({ lang: job.lang, code: whole.program })); open('/desktop#run', '_blank'); };
    $('copy').onclick = async () => { try { await navigator.clipboard.writeText(whole.program); $('copy').textContent = 'Copied'; } catch { $('copy').textContent = 'Copy failed'; } setTimeout(() => { $('copy').textContent = 'Copy code'; }, 1500); };
    $('status').textContent = 'Done in ' + Math.round((Date.now() - started) / 1000) + ' s.';
  } catch (error) {
    $('status').textContent = build.signal.aborted ? 'Stopped.' : error.message;
    build.abort();
  } finally {
    clearInterval(clock);
    $('go').disabled = false;
    $('stop').disabled = true;
  }
};
$('stop').onclick = () => build?.abort();
if (!localStorage.getItem('hizuku-key')) { $('status').textContent = 'Sign in on the chat page first.'; $('go').disabled = true; }
