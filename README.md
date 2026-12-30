# Hizuku

The first Hyper Intelligence (HI): a chat app that thinks on your own computer, with permanent memory that every user shares. No AI company account, no AI key, no per-message bill.

## Run it

Needs Node 22.13 or newer, about 4 GB of free disk space, and 8 GB of memory or more.

```bash
npm install
npm start
```

`npm install` downloads about 440 MB. The first start downloads Hizuku's brain (about 2.5 GB, once), then prints your Hizuku admin key once. Open http://127.0.0.1:3000 and sign in with it.

## What it does

- **Its own brain:** it runs an open model inside the app using [node-llama-cpp](https://node-llama-cpp.withcat.ai). It was not trained from scratch. Admins pick one of three in Settings: Fast (Qwen3 4B, the default), Smart (Qwen3.5 9B) or Genius (Qwen3.5 35B). Smart and Genius think before they answer and need a good graphics card: without one, answers take minutes.
- **Knowledge:** the model's own knowledge, plus Wikipedia, which is checked automatically for general questions. Sums in a message are worked out exactly. Models this size still make mistakes, so check anything important.
- **Permanent memory:** facts are stored in SQLite and matched to every new message by words and by meaning, so "what can't my pup eat?" finds "Rex the dog is allergic to chicken". Meaning uses a second small model, a 274 MB download that arrives in the background, and covers the newest 20,000 facts. Back up the whole `data` folder: it is the memory.
- **Shared or private:** facts are shared with all users by default. Hizuku marks personal ones private to the person who said them, which is the model's judgement, so check the Memory page.
- **Fast learning:** on the Memory page, pick text files or name a topic to learn its Wikipedia article. Big files are split over the CPU's cores. On a 4-core cloud machine a 300,000 line file learned at 238 things per millisecond through the page, and `npm run bench` reached 414 without it. Each line, or each sentence of a long line, is one thing. Big files (over about 200 KB) are found by words only, not meaning. This is stored and searched, not trained into the model, and things are forgotten one at a time, so try a small file first. After each chat answer it also picks the facts out of your message, which takes a few seconds.
- **Learns code:** on the Code page, pick files or a whole project folder. It indexed about 1,190 lines per millisecond in the same benchmark. Learned code is private to you unless you tick the share box. Relevant pieces are looked up when you ask about your project. This is search, not training: it finds your code, it does not become a better programmer. Secrets files, packages and images are skipped, and lines that look like passwords or keys are hidden.
- **Always revise:** Hizuku checks every answer and rewrites it only if something needs fixing. Turn it off in Settings. Small talk and very long answers are not checked.
- **Feelings:** Hizuku works out how a message feels before it answers (instantly for clear ones, otherwise in a second or two), so the reply shows it: joy, pride, worry, sadness, hurt and more. Strong feelings linger over the next messages and fade over a few hours. Each person gets their own. The feelings are simulated, and it says so if sincerely asked.
- **Files:** Hizuku can list, search and read text files in one folder (`hizuku-files` until you pick another in Settings), and create, change, move or delete them. Every change is shown first and waits for you to press Approve. Replaced and deleted files are kept in `data/trash`. Only admin keys can use files. Hidden files, secrets and anything outside the folder are off limits.
- **Quick replies:** short messages get short answers, and learning happens after the answer is out, stepping aside if you write again. Seven chat messages that used to take 247 seconds in total take about 63 on a 4-core machine without a graphics card.
- **Its own browser:** mention a web address and Hizuku opens it, along with up to two links there that fit your question, all at once. The Browser page shows you what it sees: text and links, no scripts or cookies. It cannot search the whole web, some sites turn automated readers away, and it never opens addresses on your own network. Game players cannot use it.
- **A mind:** in conversation Hizuku has a quick private thought before it replies, shown with 💭 above the answer. Once you have told it a few new things and nobody is talking, it thinks them over and keeps insights, connections and questions. It brings them up when they fit, and can start a new chat with something it wants to ask you. See them on the Mind page. They are simulated guesses, private to you. The thought makes replies take longer: turn off Mind in Settings for speed.
- **Slow mode:** the switch above the message box. Hizuku writes working notes, answers from them, then checks the answer, so it takes longer. In a five problem test it scored the same as normal mode. What you say is learned straight away, usually in under a tenth of a millisecond, without waiting for the model. Those facts are private to you, and only plain statements are kept.
- **Settings:** name, personality, eight ways of talking from friendly to pirate, emojis, answer length and creativity, and switches for always revise, moods, the browser, the mind, lookups and learning. Each key has its own, so sign in with a game's key to set up the AI in that game.
- **Chat tools:** try again, rename, search, export and copy.
- **Desktop:** a small PC and phone in the browser with 21 apps, including a web browser, code runner, terminal, files, paint, camera, maps and games. See below.
- **Roblox Studio:** a ready-made module that lets a game talk to Hizuku. See below.
- **API keys:** make and turn off `hzk_` keys on the API keys page. There are no tokens to count and no usage limit. Only a hash of each key is stored.
- **Safeguards:** general chat follows safety rules in the system prompt (`src/bot.js`); coding requests get straight answers without lectures. These rules and the model's own training are all there is, so think about who you give keys to.
- **No secrets in memory:** text that looks like a password, API key or card number is not saved as a fact. Chat history is saved as typed and is visible only to its owner.

Chats stay on your computer. Three things go out: the words of a general question when Hizuku checks Wikipedia, the web addresses you mention, and whatever you open in the Desktop's browser and maps. Questions that mention you, or that match a private memory, are not looked up.

## Desktop

Open it with the Desktop button. Switch between PC and phone at the bottom right. Code blocks in chat have a Run button that opens them here.

- **Code** runs Python, JavaScript, TypeScript, Lua and HTML. Programs run in a sandbox that cannot reach your key, chats, files or the internet.
- **Linux PC** is a real x86 PC emulator ([v86](https://github.com/copy/v86)). Start Linux downloads 36 MB from Debian once and checks it. You can also boot your own `.iso` or `.img` of a 32-bit system. It does not run Android apps, 64-bit systems or modern Windows, and nothing inside it is saved.
- **Browser** shows sites that allow being shown inside a page. Many big ones do not, so there is a button to open them in a real tab.

Desktop files and notes are stored in that browser only.

## HyperCode

Describe a small program and up to 20 agents build it. Each writes a different function with tests, runs them in its own sandboxed emulator and fixes its mistakes, up to three tries. A last agent joins the pieces that passed and runs the result. Python, JavaScript and Lua.

- The agents share one brain. Several write at the same time and up to five emulators run at once; the rest wait their turn. On a 4-core machine without a graphics card, six agents took about four minutes, so 20 take a good while.
- They write their own tests, and nobody tests the idea as a whole. Read the result before you rely on it.
- Keep the page open while they work. Chat still answers, but slower.

## Roblox Studio

The API keys page has the module and a copy button; it is also in `roblox/Hizuku.lua`. Turn on Allow HTTP Requests in Game Settings, put the module in ServerScriptService, and:

```lua
local Hizuku = require(game.ServerScriptService.Hizuku)
local ai = Hizuku.new("http://127.0.0.1:3000", "hzk_your_key")
local ok, reply = ai:Ask(player, "Hello!")
```

- Each player gets their own chat and private memory. Players cannot see your private facts, code or files.
- `127.0.0.1` works only in Studio on the computer running Hizuku. A published game needs a public `https://` address.
- Keep the key on the server, never in a LocalScript. Use a normal key for games, not your admin key.
- Pass replies through `Hizuku.Filter(text, player)` before showing them to players. Roblox requires it.

## Use another model

Set `HIZUKU_BRAIN` in a `.env` file (see `.env.example`) to any GGUF chat model. Hizuku answers one message at a time; others wait in line.

## API

Set `user` when one key serves several people, such as players: each gets a separate private memory.

Send `Authorization: Bearer hzk_...` with every request.

| Request | Does |
|---|---|
| `POST /v1/chat` `{message, conversation_id?, opener?, user?, revise?, stream?}` | Chat. Streams events unless `stream` is `false`. After a `reset` event, discard the text so far: a revised answer follows. After `done`, a `learned` event says what was learned |
| `POST /v1/chat` `{regenerate: true, conversation_id}` | Answer the last message again |
| `POST /v1/ask` (same fields), then `GET /v1/jobs/:id?wait=20` | Ask now, collect the answer later. For clients that cannot wait on one long request |
| `GET /v1/conversations?q=`, `GET`, `PATCH {title}` or `DELETE /v1/conversations/:id` | Your chats |
| `GET /v1/code?q=`, `POST /v1/code` `{project, files: [{path, text}], shared?}`, `DELETE /v1/code/:project` | Search, teach or forget code |
| `GET`, `PUT /v1/files` `{folder}` | The folder Hizuku can use, or `null` to turn files off (admin only) |
| `GET /v1/changes?conversation_id=`, `POST /v1/changes/:id` `{approve}` | File changes waiting for a decision (admin only) |
| `POST /v1/learn` `{text}` or `{topic}`, with `private?` | Learn a whole text, or a Wikipedia article |
| `POST /v1/hyper/plan`, `/v1/hyper/piece`, `/v1/hyper/main` | HyperCode's steps: plan functions, write or fix one, join them. The caller runs the code |
| `GET /v1/mind`, `POST /v1/mind`, `DELETE /v1/mind/:id` | See its thoughts, make it think now, forget a thought |
| `POST /v1/browse` `{url}` | Read a public page as `{title, text, links}` |
| `GET`, `PUT /v1/settings` `{name?, instructions?, style?, emojis?, length?, creativity?, slow?, revise?, moods?, browsing?, mind?, lookups?, learning?}` | Your settings. `PUT` changes only what you send |
| `GET /v1/memory?q=` | Search memory, or list the latest facts |
| `POST /v1/memory` `{facts: [...], private?}` | Teach facts in bulk (20 MB per request) |
| `DELETE /v1/memory/:id` | Forget a fact you taught (admins: any shared fact) |
| `GET /v1/me` | Your key's name and Hizuku's mood |
| `GET`, `PUT /v1/brain` `{brain}` | Which brain to use after a restart (admin only) |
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
