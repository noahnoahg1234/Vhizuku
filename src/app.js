import { createServer } from 'node:http';
import { readFile } from 'node:fs/promises';
import { ChatError, publicChange } from './bot.js';
import { MAX_INSTRUCTIONS } from './db.js';
import { showMood } from './feelings.js';
import { FileError, Files } from './files.js';

const MAX_BODY = 20 * 1024 * 1024;
const MAX_MESSAGE = 200_000;
const PAGE = new URL('../public/index.html', import.meta.url);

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

/** onFolder applies the folder an admin picks for Hizuku to use, or null to turn file access off. */
export function createApp({ store, bot, tokenLimit, onFolder = () => {} }) {
  async function chat(req, res, key) {
    const { message, conversation_id: conversationId, regenerate = false, revise, stream = true } = await readJson(req);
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
    const abort = new AbortController();
    res.on('close', () => abort.abort());
    const args = { key, conversationId, text: message, regenerate, revise, signal: abort.signal };

    if (!stream) return send(res, 200, await bot.chat(args));

    // Headers wait for the first event, so early failures still get a real status code.
    const write = (event) => {
      if (res.destroyed) return;
      if (!res.headersSent) res.writeHead(200, { 'content-type': 'text/event-stream', 'cache-control': 'no-store' });
      res.write(`data: ${JSON.stringify(event)}\n\n`);
    };
    try {
      write({ type: 'done', ...(await bot.chat({ ...args, onEvent: write })) });
    } catch (error) {
      if (!res.headersSent) throw error;
      write({ type: 'error', error: describeError(error).message });
    }
    res.end();
  }

  async function route(req, res) {
    const url = new URL(req.url, 'http://localhost');
    if (req.method === 'GET' && url.pathname === '/') {
      res.writeHead(200, {
        'content-type': 'text/html; charset=utf-8',
        'content-security-policy':
          "default-src 'none'; style-src 'unsafe-inline'; script-src 'unsafe-inline'; connect-src 'self'; base-uri 'none'; frame-ancestors 'none'",
      });
      return res.end(await readFile(PAGE));
    }

    const secret = /^Bearer (\S+)$/i.exec(req.headers.authorization ?? '')?.[1];
    const key = secret && store.findKey(secret);
    if (!key) throw new ChatError(401, 'Missing or invalid Hizuku API key.');

    const [, version, resource, id, extra] = url.pathname.split('/');
    if (version !== 'v1' || extra !== undefined) throw new ChatError(404, 'Not found.');

    switch (`${req.method} ${resource}${id ? '/:id' : ''}`) {
      case 'POST chat':
        return chat(req, res, key);
      case 'GET usage':
        return send(res, 200, {
          name: key.name,
          admin: !!key.admin,
          tokens_used: key.tokens_used,
          token_limit: key.token_limit,
          mood: showMood(JSON.parse(key.mood)),
        });
      case 'GET settings':
        return send(res, 200, { revise: !!key.revise, instructions: key.instructions });
      case 'PUT settings': {
        const { revise, instructions } = await readJson(req);
        if (typeof revise !== 'boolean') throw new ChatError(400, 'revise must be true or false.');
        if (typeof instructions !== 'string' || instructions.length > MAX_INSTRUCTIONS) {
          throw new ChatError(400, `instructions must be text of at most ${MAX_INSTRUCTIONS} characters.`);
        }
        store.saveSettings(key.id, { revise, instructions: instructions.trim() });
        return send(res, 200, { saved: true });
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
        return send(res, 200, q ? store.recall(q, key.id, 50) : store.recentFacts(key.id));
      }
      case 'POST memory': {
        const { facts, private: isPrivate = false } = await readJson(req);
        if (!Array.isArray(facts)) throw new ChatError(400, 'facts must be an array of strings.');
        if (typeof isPrivate !== 'boolean') throw new ChatError(400, 'private must be true or false.');
        return send(res, 200, store.learn(facts, { author: key.id, isPrivate }));
      }
      case 'DELETE memory/:id':
        if (!/^\d{1,15}$/.test(id) || !store.forget(Number(id), key)) {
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

    if (resource === 'keys') {
      if (!key.admin) throw new ChatError(403, 'Only admin keys can manage keys.');
      if (req.method === 'GET' && !id) return send(res, 200, store.listKeys());
      if (req.method === 'POST' && !id) {
        const { name, token_limit: limit = tokenLimit, admin = false } = await readJson(req);
        if (typeof name !== 'string' || !name.trim()) throw new ChatError(400, 'name is required.');
        if (!Number.isSafeInteger(limit) || limit < 0) throw new ChatError(400, 'token_limit must be a whole number.');
        return send(res, 201, store.createKey({ name: name.trim(), tokenLimit: limit, admin: admin === true }));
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
