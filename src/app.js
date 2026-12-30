import { createServer } from 'node:http';
import { readFile } from 'node:fs/promises';
import Anthropic from '@anthropic-ai/sdk';
import { ChatError, visibleMessages } from './bot.js';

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
  if (error instanceof ChatError) return { status: error.status, message: error.message };
  if (error instanceof Anthropic.APIUserAbortError) return { status: 499, message: 'Cancelled.' };
  console.error(error);
  if (error instanceof Anthropic.AuthenticationError) {
    return { status: 502, message: 'The server\'s ANTHROPIC_API_KEY is missing or wrong.' };
  }
  if (error instanceof Anthropic.RateLimitError) return { status: 503, message: 'Claude is busy. Try again shortly.' };
  if (error instanceof Anthropic.APIError) return { status: 502, message: 'Claude returned an error. Check the server log.' };
  if (error instanceof Anthropic.AnthropicError || /authentication method/i.test(error?.message)) {
    return { status: 502, message: 'Could not call Claude. Is ANTHROPIC_API_KEY set on the server?' };
  }
  return { status: 500, message: 'Something went wrong. Check the server log.' };
}

export function createApp({ store, bot, tokenLimit }) {
  async function chat(req, res, key) {
    const { message, conversation_id: conversationId, stream = true } = await readJson(req);
    if (typeof message !== 'string' || !message.trim()) throw new ChatError(400, 'message is required.');
    if (message.length > MAX_MESSAGE) throw new ChatError(413, 'message is too long.');
    if (conversationId != null && typeof conversationId !== 'string') {
      throw new ChatError(400, 'conversation_id must be a string.');
    }
    const abort = new AbortController();
    res.on('close', () => abort.abort());
    const args = { key, conversationId, text: message, signal: abort.signal };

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
        });
      case 'GET conversations':
        return send(res, 200, store.listConversations(key.id));
      case 'GET conversations/:id':
        if (!store.conversation(id, key.id)) throw new ChatError(404, 'Conversation not found.');
        return send(res, 200, visibleMessages(store.messages(id)));
      case 'DELETE conversations/:id':
        if (bot.busy.has(id)) throw new ChatError(409, 'Hizuku is still answering in this conversation.');
        if (!store.deleteConversation(id, key.id)) throw new ChatError(404, 'Conversation not found.');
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
