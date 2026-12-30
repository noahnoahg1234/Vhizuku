import { createServer } from 'node:http';
import { readFile } from 'node:fs/promises';
import { stripTypeScriptTypes } from 'node:module';
import { totalmem } from 'node:os';
import { ChatError, publicChange } from './bot.js';
import { BRAINS } from './brains.js';
import { showMood } from './feelings.js';
import { FileError, Files } from './files.js';
import { HyperCode, LANGUAGES, MAX_AGENTS } from './hypercode.js';
import { Jobs } from './jobs.js';
import { badSetting } from './settings.js';
import { PageError } from './browser.js';
import { readArticle } from './wikipedia.js';

const MAX_BODY = 20 * 1024 * 1024;
const MAX_MESSAGE = 200_000;
const HTML = 'text/html; charset=utf-8';
const JS = 'text/javascript; charset=utf-8';
const WASM = 'application/wasm';
const BIN = 'application/octet-stream';
const local = (path) => new URL(`../${path}`, import.meta.url);
const vendor = (path) => local(`node_modules/${path}`);

// Pages run under tight rules. The code runner is also sandboxed, so what it runs cannot reach your key or chats.
const PAGES = {
  '/': ['public/index.html', "default-src 'none'; style-src 'unsafe-inline'; script-src 'unsafe-inline'; connect-src 'self'; base-uri 'none'; frame-ancestors 'self'"],
  '/desktop': ['public/desktop.html', "default-src 'none'; style-src 'unsafe-inline'; script-src 'self'; connect-src 'self'; img-src 'self' data: blob:; media-src blob:; frame-src 'self' https: http:; base-uri 'none'; frame-ancestors 'none'"],
  '/hypercode': ['public/hypercode.html', "default-src 'none'; style-src 'unsafe-inline'; script-src 'self'; connect-src 'self'; frame-src 'self'; base-uri 'none'; frame-ancestors 'none'"],
  '/runner': ['public/runner.html', "sandbox allow-scripts allow-modals; default-src 'none'; style-src 'unsafe-inline'; script-src 'unsafe-inline' 'unsafe-eval' 'wasm-unsafe-eval' blob: ORIGIN/vendor/; worker-src blob:; child-src blob:; connect-src ORIGIN/vendor/; img-src data: blob: https:; media-src data: blob: https:; base-uri 'none'; frame-ancestors 'self'"],
  '/vm': ['public/vm.html', "default-src 'none'; style-src 'unsafe-inline'; script-src 'self' 'unsafe-inline' 'wasm-unsafe-eval' blob:; connect-src 'self' blob:; worker-src blob:; base-uri 'none'; frame-ancestors 'self'"],
};
const ASSETS = {
  '/desktop.js': [local('public/desktop.js'), JS],
  '/hypercode.js': [local('public/hypercode.js'), JS],
  '/runner-client.js': [local('public/runner-client.js'), JS],
  '/roblox/Hizuku.lua': [local('roblox/Hizuku.lua'), 'text/plain; charset=utf-8'],
  '/vendor/pyodide.mjs': [vendor('pyodide/pyodide.mjs'), JS],
  '/vendor/pyodide.asm.mjs': [vendor('pyodide/pyodide.asm.mjs'), JS],
  '/vendor/pyodide.asm.wasm': [vendor('pyodide/pyodide.asm.wasm'), WASM],
  '/vendor/pyodide-lock.json': [vendor('pyodide/pyodide-lock.json'), 'application/json'],
  '/vendor/python_stdlib.zip': [vendor('pyodide/python_stdlib.zip'), BIN],
  '/vendor/wasmoon.js': [vendor('wasmoon/dist/index.js'), JS],
  '/vendor/glue.wasm': [vendor('wasmoon/dist/glue.wasm'), WASM],
  '/vendor/v86.js': [vendor('v86/build/libv86.js'), JS],
  '/vendor/v86.wasm': [vendor('v86/build/v86.wasm'), WASM],
  '/vendor/seabios.bin': [local('assets/bios/seabios.bin'), BIN],
  '/vendor/vgabios.bin': [local('assets/bios/vgabios.bin'), BIN],
};

async function readJson(req) {
  const chunks = [];
  let size = 0;
  for await (const chunk of req) {
    size += chunk.length;
    if (size > MAX_BODY) throw new ChatError(413, 'Request is too large.');
    chunks.push(chunk);
  }
  let body;
  try {
    body = JSON.parse(Buffer.concat(chunks).toString('utf8'));
  } catch {
    throw new ChatError(400, 'Body must be valid JSON.');
  }
  if (!body || typeof body !== 'object' || Array.isArray(body)) throw new ChatError(400, 'Body must be a JSON object.');
  return body;
}

function send(res, status, body) {
  res.writeHead(status, { 'content-type': 'application/json', 'cache-control': 'no-store' });
  res.end(JSON.stringify(body));
}

function describeError(error) {
  if (error instanceof ChatError || error instanceof FileError) return { status: error.status, message: error.message };
  console.error(error);
  return { status: 500, message: 'Something went wrong. Check the server log.' };
}

/**
 * onFolder applies the folder an admin picks for Hizuku to use, or null to turn file access off.
 * customBrain is the model from HIZUKU_BRAIN, which overrides the choice in Settings.
 */
export function createApp({ store, bot, onFolder = () => {}, customBrain = null, linux = null, article = readArticle }) {
  const jobs = new Jobs();
  const hyper = new HyperCode(bot.brain);

  function chatRequest({ message, conversation_id: conversationId, opener = null, regenerate = false, revise, user = null }, key) {
    if (typeof regenerate !== 'boolean') throw new ChatError(400, 'regenerate must be true or false.');
    if (revise !== undefined && typeof revise !== 'boolean') throw new ChatError(400, 'revise must be true or false.');
    if (regenerate) {
      if (!conversationId) throw new ChatError(400, 'regenerate needs a conversation_id.');
    } else if (typeof message !== 'string' || !message.trim()) {
      throw new ChatError(400, 'message is required.');
    }
    if (message?.length > MAX_MESSAGE) throw new ChatError(413, 'message is too long.');
    if (conversationId != null && typeof conversationId !== 'string') {
      throw new ChatError(400, 'conversation_id must be a string.');
    }
    if (user !== null && (typeof user !== 'string' || !/^[\w.@-]{1,64}$/.test(user))) {
      throw new ChatError(400, 'user must be 1 to 64 letters, digits or . _ @ -');
    }
    if (opener !== null && !Number.isSafeInteger(opener)) throw new ChatError(400, 'opener must be the id of a thought.');
    return { key, user, conversationId, opener, text: message, regenerate, revise };
  }

  async function chat(req, res, key) {
    const { stream = true, ...body } = await readJson(req);
    const request = chatRequest(body, key);
    const abort = new AbortController();
    res.on('close', () => abort.abort());
    const args = { ...request, signal: abort.signal };

    if (!stream) return send(res, 200, await bot.chat(args));

    // Headers wait for the first event, so early failures still get a real status code.
    const write = (event) => {
      if (res.destroyed) return;
      if (!res.headersSent) res.writeHead(200, { 'content-type': 'text/event-stream', 'cache-control': 'no-store' });
      res.write(`data: ${JSON.stringify(event)}\n\n`);
    };
    try {
      const result = await bot.chat({ ...args, onEvent: write });
      write({ type: 'done', ...result });
      // The answer is complete. What was learned from the message follows when it is known.
      if (result.learning) {
        const learned = await result.learning;
        write({ type: 'learned', learned: learned + result.learned, learned_ms: result.learned_ms, mood: showMood(store.mood(key.id)) });
      }
    } catch (error) {
      if (!res.headersSent) throw error;
      write({ type: 'error', error: describeError(error).message });
    }
    res.end();
  }

  /** HyperCode's three steps: plan the pieces, write or mend one, and write the main part. */
  async function hyperCode(req, res, step) {
    const body = await readJson(req);
    const { goal, lang } = body;
    const isText = (v, max) => v == null || (typeof v === 'string' && v.length <= max);
    const isPiece = (p) => typeof p?.signature === 'string' && p.signature.length <= 200 && typeof p.does === 'string' && p.does.length <= 300 && isText(p.example, 300);
    if (typeof goal !== 'string' || !goal.trim() || goal.length > 1500) throw new ChatError(400, 'goal must be 1 to 1500 characters.');
    if (!Object.hasOwn(LANGUAGES, lang)) throw new ChatError(400, `lang must be one of ${Object.keys(LANGUAGES).join(', ')}.`);
    if (![body.code, body.tests, body.problem].every((v) => isText(v, 20_000))) throw new ChatError(400, 'code, tests and problem must be text.');
    const abort = new AbortController();
    res.on('close', () => abort.abort());
    const { signal } = abort;

    if (step === 'plan') {
      const { agents } = body;
      if (!Number.isInteger(agents) || agents < 1 || agents > MAX_AGENTS) throw new ChatError(400, `agents must be 1 to ${MAX_AGENTS}.`);
      const write = (event) => {
        if (res.destroyed) return;
        if (!res.headersSent) res.writeHead(200, { 'content-type': 'text/event-stream', 'cache-control': 'no-store' });
        res.write(`data: ${JSON.stringify(event)}\n\n`);
      };
      try {
        write({ done: await hyper.plan({ goal, lang, agents, signal, onPiece: (piece) => write({ piece }) }) });
      } catch (error) {
        if (signal.aborted) return;
        if (!res.headersSent) throw error;
        write({ error: describeError(error).message });
      }
      res.end();
      return;
    }
    const work = { ...body, signal };
    if (step === 'piece') {
      if (!isPiece(body.piece)) throw new ChatError(400, 'piece needs signature and does.');
    } else if (!Array.isArray(body.pieces) || body.pieces.length > MAX_AGENTS || !body.pieces.every(isPiece)) {
      throw new ChatError(400, `pieces must be up to ${MAX_AGENTS} of {signature, does}.`);
    }
    try {
      send(res, 200, await hyper[step](work));
    } catch (error) {
      if (!signal.aborted) throw error;
    }
  }

  async function route(req, res) {
    const url = new URL(req.url, 'http://localhost');
    if (req.method === 'GET') {
      const page = PAGES[url.pathname];
      if (page) {
        // A sandboxed page has no origin of its own, so 'self' would not match and the address is spelled out.
        const host = /^[\w.:[\]-]+$/.test(req.headers.host ?? '') ? req.headers.host : 'localhost';
        const origin = `${req.headers['x-forwarded-proto'] === 'https' ? 'https' : 'http'}://${host}`;
        res.writeHead(200, {
          'content-type': HTML,
          'content-security-policy': page[1].replaceAll('ORIGIN', origin),
          'referrer-policy': 'no-referrer',
        });
        return res.end(await readFile(local(page[0])));
      }
      const linuxFile = linux && /^\/vm\/(linux|initrd\.gz)$/.exec(url.pathname)?.[1];
      if (linuxFile && (await linux.ready())) {
        res.writeHead(200, { 'content-type': BIN });
        return res.end(await linux.read(linuxFile));
      }
      const asset = ASSETS[url.pathname];
      if (asset) {
        const headers = { 'content-type': asset[1], 'x-content-type-options': 'nosniff' };
        // The sandboxed runner has no origin, so these public files must allow any.
        if (url.pathname.startsWith('/vendor/')) headers['access-control-allow-origin'] = '*';
        const body = await readFile(asset[0]);
        res.writeHead(200, headers);
        return res.end(body);
      }
    }

    const secret = /^Bearer (\S+)$/i.exec(req.headers.authorization ?? '')?.[1];
    const key = secret && store.findKey(secret);
    if (!key) throw new ChatError(401, 'Missing or invalid Hizuku API key.');

    const [, version, resource, id, extra] = url.pathname.split('/');
    if (version !== 'v1' || extra !== undefined) throw new ChatError(404, 'Not found.');

    switch (`${req.method} ${resource}${id ? '/:id' : ''}`) {
      case 'POST chat':
        return chat(req, res, key);
      case 'POST ask': {
        const request = chatRequest(await readJson(req), key);
        const job = jobs.start(key.id, () => bot.chat(request), describeError);
        if (!job) throw new ChatError(503, 'Too many questions are waiting. Try again in a moment.');
        return send(res, 202, { job });
      }
      case 'GET jobs/:id': {
        const wait = Math.min(Math.max(Number(url.searchParams.get('wait')) || 0, 0), 25);
        const result = await jobs.get(id, key.id, wait);
        if (!result) throw new ChatError(404, 'Job not found. Answers are kept for 10 minutes.');
        return send(res, 200, result);
      }
      case 'POST strip-types': {
        const { code } = await readJson(req);
        if (typeof code !== 'string') throw new ChatError(400, 'code must be text.');
        try {
          return send(res, 200, { code: stripTypeScriptTypes(code, { mode: 'transform' }) });
        } catch (error) {
          throw new ChatError(400, `TypeScript error: ${error.message}`);
        }
      }
      case 'POST hyper/:id':
        if (!['plan', 'piece', 'main'].includes(id)) throw new ChatError(404, 'Not found.');
        return hyperCode(req, res, id);
      case 'POST linux':
        if (!linux) throw new ChatError(404, 'Not found.');
        try {
          await linux.download();
        } catch (error) {
          console.error('Linux download failed:', error.message);
          throw new ChatError(502, 'Could not download Linux from Debian. Check the internet connection and try again.');
        }
        return send(res, 200, { ready: true });
      case 'GET me':
        return send(res, 200, {
          name: key.name,
          admin: !!key.admin,
          slow: store.settings(key.id).slow,
          mood: showMood(JSON.parse(key.mood)),
        });
      case 'GET settings':
        return send(res, 200, store.settings(key.id));
      case 'PUT settings': {
        const change = await readJson(req);
        const bad = badSetting(change);
        if (bad) throw new ChatError(400, `${bad} is not a setting, or that value is not allowed.`);
        store.saveSettings(key.id, change);
        return send(res, 200, store.settings(key.id));
      }
      case 'GET conversations':
        return send(res, 200, store.listConversations(key.id, url.searchParams.get('q') ?? ''));
      case 'GET conversations/:id':
        if (!store.conversation(id, key.id)) throw new ChatError(404, 'Conversation not found.');
        return send(res, 200, store.messages(id));
      case 'PATCH conversations/:id': {
        const { title } = await readJson(req);
        if (typeof title !== 'string' || !title.trim() || title.length > 200) {
          throw new ChatError(400, 'title must be 1 to 200 characters.');
        }
        if (!store.renameConversation(id, key.id, title.trim())) throw new ChatError(404, 'Conversation not found.');
        return send(res, 200, { renamed: true });
      }
      case 'DELETE conversations/:id':
        if (bot.busy.has(id)) throw new ChatError(409, 'Hizuku is still answering in this conversation.');
        if (!store.deleteConversation(id, key.id)) throw new ChatError(404, 'Conversation not found.');
        bot.files?.drop(key.id, id);
        return send(res, 200, { deleted: true });
      case 'GET memory': {
        const q = url.searchParams.get('q');
        return send(res, 200, await (q ? bot.memory.recall(q, key.id, 50) : bot.memory.recent(key.id)));
      }
      case 'GET mind':
        return send(res, 200, { mood: showMood(store.mood(key.id)), thoughts: store.thoughts(key.id), opener: store.settings(key.id).mind ? bot.mind.opener(key.id) : null });
      case 'POST mind':
        return send(res, 200, { added: await bot.mind.think(key.id), thoughts: store.thoughts(key.id) });
      case 'DELETE mind/:id':
        if (!/^\d{1,15}$/.test(id) || !store.forgetThought(Number(id), key.id)) throw new ChatError(404, 'Thought not found.');
        return send(res, 200, { deleted: true });
      case 'POST browse': {
        const { url: address } = await readJson(req);
        if (typeof address !== 'string' || address.length > 2000) throw new ChatError(400, 'url must be a web address.');
        try {
          return send(res, 200, await bot.browser.open(/^https?:\/\//i.test(address.trim()) ? address.trim() : `https://${address.trim()}`));
        } catch (error) {
          if (error instanceof PageError) throw new ChatError(422, error.message);
          throw error;
        }
      }
      case 'GET memory-size':
        return send(res, 200, { things: await bot.memory.count(key.id) });
      case 'POST learn': {
        const { text, topic, private: isPrivate = false } = await readJson(req);
        if (typeof isPrivate !== 'boolean') throw new ChatError(400, 'private must be true or false.');
        if (typeof text === 'string') return send(res, 200, await bot.memory.learnText(text, '', { author: key.id, isPrivate }));
        if (typeof topic !== 'string' || !topic.trim()) throw new ChatError(400, 'Give text or a topic.');
        const page = await article(topic.trim()).catch((error) => {
          console.error('Reading an article failed:', error.message);
          throw new ChatError(502, 'Could not reach Wikipedia. Try again in a minute.');
        });
        if (!page) throw new ChatError(404, 'Wikipedia has nothing on that.');
        // The title in front keeps sentences like "It is 8,849 m high" meaningful on their own.
        return send(res, 200, { title: page.title, url: page.url, ...(await bot.memory.learnText(page.text, `${page.title}: `, { author: key.id, isPrivate })) });
      }
      case 'POST memory': {
        const { facts, private: isPrivate = false } = await readJson(req);
        if (!Array.isArray(facts)) throw new ChatError(400, 'facts must be an array of strings.');
        if (typeof isPrivate !== 'boolean') throw new ChatError(400, 'private must be true or false.');
        const result = store.learn(facts, { author: key.id, isPrivate });
        bot.memory.wake();
        return send(res, 200, result);
      }
      case 'DELETE memory/:id':
        if (!(await bot.memory.forget(id, key))) {
          throw new ChatError(404, 'Memory not found, or not yours to delete.');
        }
        return send(res, 200, { deleted: true });
      case 'GET code': {
        const q = url.searchParams.get('q');
        return send(res, 200, q ? store.searchCode(q, key.id, 20) : store.listProjects(key.id));
      }
      case 'POST code': {
        const { project, files, shared = false } = await readJson(req);
        if (typeof project !== 'string' || !project.trim() || project.length > 100) {
          throw new ChatError(400, 'project must be 1 to 100 characters.');
        }
        if (!Array.isArray(files)) throw new ChatError(400, 'files must be an array of {path, text}.');
        if (typeof shared !== 'boolean') throw new ChatError(400, 'shared must be true or false.');
        return send(res, 200, store.learnCode(project.trim(), files, { author: key.id, isPrivate: !shared }));
      }
      case 'DELETE code/:id': {
        let project;
        try {
          project = decodeURIComponent(id);
        } catch {
          throw new ChatError(400, 'Bad project name.');
        }
        if (!store.forgetProject(project, key)) throw new ChatError(404, 'Project not found, or not yours to delete.');
        return send(res, 200, { deleted: true });
      }
    }

    if (resource === 'files' || resource === 'changes') {
      if (!key.admin) throw new ChatError(403, 'Only admin keys can use files.');
      const { method } = req;
      if (resource === 'files' && !id) {
        if (method === 'GET') return send(res, 200, { folder: bot.files?.root ?? null });
        if (method === 'PUT') {
          const { folder } = await readJson(req);
          await onFolder(folder === null ? null : await Files.checkRoot(folder));
          return send(res, 200, { folder: bot.files?.root ?? null });
        }
      }
      if (resource === 'changes' && bot.files) {
        if (method === 'GET' && !id) {
          return send(res, 200, bot.files.pendingFor(key.id, url.searchParams.get('conversation_id')).map(publicChange));
        }
        if (method === 'POST' && id) {
          const { approve } = await readJson(req);
          if (typeof approve !== 'boolean') throw new ChatError(400, 'approve must be true or false.');
          if (approve) await bot.files.approve(id, key.id);
          else bot.files.reject(id, key.id);
          return send(res, 200, { approved: approve });
        }
      }
    }

    if (resource === 'brain' && !id) {
      if (!key.admin) throw new ChatError(403, 'Only admin keys can change the brain.');
      if (req.method === 'PUT') {
        const { brain } = await readJson(req);
        if (!Object.hasOwn(BRAINS, brain)) throw new ChatError(400, 'Unknown brain.');
        store.saveOption('brain', brain);
      }
      if (req.method === 'PUT' || req.method === 'GET') {
        const memory = totalmem() / 2 ** 30;
        return send(res, 200, {
          custom: customBrain,
          picked: store.option('brain') ?? 'fast',
          memory: Math.round(memory),
          brains: Object.entries(BRAINS).map(([id, b]) => ({ id, name: b.name, about: b.about, fits: memory >= b.memory })),
        });
      }
    }

    if (resource === 'keys') {
      if (!key.admin) throw new ChatError(403, 'Only admin keys can manage keys.');
      if (req.method === 'GET' && !id) return send(res, 200, store.listKeys());
      if (req.method === 'POST' && !id) {
        const { name, admin = false } = await readJson(req);
        if (typeof name !== 'string' || !name.trim()) throw new ChatError(400, 'name is required.');
        return send(res, 201, store.createKey({ name: name.trim(), admin: admin === true }));
      }
      if (req.method === 'DELETE' && id) {
        if (!store.revokeKey(id)) throw new ChatError(404, 'Key not found.');
        return send(res, 200, { revoked: true });
      }
    }
    throw new ChatError(404, 'Not found.');
  }

  return createServer((req, res) => {
    route(req, res).catch((error) => {
      const { status, message } = describeError(error);
      if (res.headersSent || res.destroyed) return res.destroy();
      send(res, status, { error: message });
    });
  });
}
