# Hizuku

A Hyper Intelligence (HI) chat app that thinks on your own computer, with permanent memory that every user shares. No AI company account, no AI key, no per-message bill.

## Run it

Needs Node 22.13 or newer, about 4 GB of free disk space, and 8 GB of memory or more.

```bash
npm install
npm start
```

The first start downloads Hizuku's brain (about 2.5 GB, once), then prints your Hizuku admin key once. Open http://127.0.0.1:3000 and sign in with it.

## What it does

- **Its own brain:** it runs an open model, Qwen3 4B Instruct by default, inside the app using [node-llama-cpp](https://node-llama-cpp.withcat.ai). It was not trained from scratch. A graphics card is used when there is a supported one.
- **Knowledge:** the model's own knowledge plus Wikipedia lookups. A model this size makes mistakes, so check anything important.
- **Permanent memory:** facts are stored in SQLite (`data/hizuku.db`) and matched to every new message by keyword. Back that file up: it is the memory.
- **Shared or private:** facts are shared with all users by default. Hizuku marks personal ones private to the person who said them, which is the model's judgement, so check the Memory page.
- **Fast learning:** `npm run bench` measures it. Bulk teaching saved about 126 facts per millisecond for 500,000 facts on a 4-core cloud machine, and about 98 for 2 million. Facts learned in chat arrive at the speed of the conversation: after each answer Hizuku picks the facts out of your message, which takes a few seconds.
- **Learns code:** on the Code page, pick files or a whole project folder. It indexed about 1,190 lines per millisecond in the same benchmark. Learned code is private to you unless you tick the share box. Relevant pieces are looked up when you ask about your project. This is search, not training: it finds your code, it does not become a better programmer. Secrets files, packages and images are skipped, and lines that look like passwords or keys are hidden.
- **Always revise:** Hizuku checks and rewrites every answer before finishing. It takes about twice as long. Turn it off in Settings. Very long answers are not revised, because they would not fit in its memory twice.
- **Moods:** Hizuku reacts to what you say with a feeling that colors how it talks and fades over a few hours. Each person gets their own. The feelings are simulated, and it says so if sincerely asked.
- **Files:** Hizuku can list, search and read text files in one folder (`hizuku-files` until you pick another in Settings), and create, change, move or delete them. Every change is shown first and waits for you to press Approve. Replaced and deleted files are kept in `data/trash`. Only admin keys can use files. Hidden files, secrets and anything outside the folder are off limits.
- **Chat tools:** try again, rename, search, export and copy, plus your own instructions in Settings.
- **API keys:** each person or app gets their own `hzk_` key with a lifetime limit of 5 billion tokens. Only a hash is stored.
- **Safeguards:** general chat follows safety rules in the system prompt (`src/bot.js`); coding requests get straight answers without lectures. These rules and the model's own training are all there is, so think about who you give keys to.
- **No secrets in memory:** text that looks like a password, API key or card number is not saved as a fact. Chat history is saved as typed and is visible only to its owner.

Chats stay on your computer. The only thing sent out is the search words when Hizuku looks something up on Wikipedia.

## Make it smarter

Set `HIZUKU_BRAIN` in a `.env` file (see `.env.example`) to a bigger GGUF chat model that supports tools. Bigger models need more memory and run slower without a good graphics card. It answers one message at a time; others wait in line.

## API

Send `Authorization: Bearer hzk_...` with every request.

| Request | Does |
|---|---|
| `POST /v1/chat` `{message, conversation_id?, revise?, stream?}` | Chat. Streams events unless `stream` is `false`. After a `reset` event, discard the text so far: a revised answer follows |
| `POST /v1/chat` `{regenerate: true, conversation_id}` | Answer the last message again |
| `GET /v1/conversations?q=`, `GET`, `PATCH {title}` or `DELETE /v1/conversations/:id` | Your chats |
| `GET /v1/code?q=`, `POST /v1/code` `{project, files: [{path, text}], shared?}`, `DELETE /v1/code/:project` | Search, teach or forget code |
| `GET`, `PUT /v1/files` `{folder}` | The folder Hizuku can use, or `null` to turn files off (admin only) |
| `GET /v1/changes?conversation_id=`, `POST /v1/changes/:id` `{approve}` | File changes waiting for a decision (admin only) |
| `GET`, `PUT /v1/settings` `{revise, instructions}` | Your settings |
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

It listens only on your own machine by default. To let others in, put it behind an HTTPS reverse proxy. Anyone with an admin key can read and change files in any folder the server can reach, so turn files off or guard that key closely.

## Tests

```bash
npm test
```
