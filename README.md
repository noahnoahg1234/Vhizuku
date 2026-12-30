# Hizuku

An AI chat app with permanent memory that every user shares. Tell it something once, and it comes up again whenever anyone mentions it.

## Run it

Needs Node 22.13 or newer and a Claude API key from https://platform.claude.com.

```bash
npm install
cp .env.example .env   # then put your ANTHROPIC_API_KEY in .env
npm start
```

The first start prints your Hizuku admin key once. Open http://127.0.0.1:3000 and sign in with it.

## What it does

- **Knowledge:** Claude answers, with web search for anything recent or uncertain. It is told to say when it doesn't know.
- **Permanent memory:** facts are stored in SQLite (`data/hizuku.db`) and matched to every new message by keyword. Back that file up: it is the memory.
- **Shared or private:** facts are shared with all users by default. Hizuku marks personal ones private to the person who said them, which is the model's judgement, so check the Memory page.
- **Fast learning:** `npm run bench` measures it. Bulk teaching saved about 126 facts per millisecond for 500,000 facts on a 4-core cloud machine, and about 98 for 2 million. Facts learned in chat arrive at the speed of the conversation.
- **API keys:** each person or app gets their own `hzk_` key with a lifetime limit of 5 billion tokens. Only a hash is stored.
- **Safeguards:** general chat follows safety rules in the system prompt (`src/bot.js`). Coding requests get straight answers without lectures. Claude's own built-in safety applies to everything and cannot be switched off.
- **No secrets in memory:** text that looks like a password, API key or card number is not saved as a fact. Chat history is saved as typed and is visible only to its owner.

## Cost

Claude usage is billed to your `ANTHROPIC_API_KEY`. The limit of 5 billion tokens per key is not a spending cap you would want to reach: that is thousands of dollars or more. Set a spend limit in the Claude Console, and lower `HIZUKU_TOKEN_LIMIT` before you share keys. The limit is checked between requests, so the last one can go slightly over.

## API

Send `Authorization: Bearer hzk_...` with every request.

| Request | Does |
|---|---|
| `POST /v1/chat` `{message, conversation_id?, stream?}` | Chat. Streams events unless `stream` is `false` |
| `GET /v1/conversations`, `GET` or `DELETE /v1/conversations/:id` | Your chats |
| `GET /v1/memory?q=` | Search memory, or list the latest facts |
| `POST /v1/memory` `{facts: [...], private?}` | Teach facts in bulk (20 MB per request) |
| `DELETE /v1/memory/:id` | Forget a fact you taught (admins: any shared fact) |
| `GET /v1/usage` | Tokens used and limit |
| `GET`, `POST` `/v1/keys`, `DELETE /v1/keys/:id` | Manage keys (admin only) |

Keys can also be managed on the server:

```bash
npm run key -- create alice
```

## Putting it online

It listens only on your own machine by default. To let others in, put it behind an HTTPS reverse proxy.

## Tests

```bash
npm test
```
