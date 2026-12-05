# Ollama Chat

[![CI](https://github.com/janvsec/ollama-chat/actions/workflows/ci.yml/badge.svg)](https://github.com/janvsec/ollama-chat/actions/workflows/ci.yml)

A fast, local chat app for [Ollama](https://ollama.com). It works like the ChatGPT or Claude apps, but everything stays on your computer: the models, the server and your chat history.

There is no build step, no account and no telemetry. The server is one small Node process with no runtime dependencies. The page is plain JavaScript.

This is an independent project. It is not made by or affiliated with Ollama.

## Features

**Chatting**
- Answers stream in as they are written, with Markdown, tables and highlighted code blocks.
- Every code block has a **Copy** button. Every message has one too: your prompts and the answers.
- Pick any installed model for each chat. Models that can think get a **Think** toggle, and their reasoning sits in a block you can open and close.
- **Stop** a reply (Esc), **regenerate** the last one, or **edit** any of your messages and send it again.
- **Branch** from any answer into a new chat, keeping everything up to that point.
- Each chat has its own **system prompt** (the page icon at the top right).
- Each answer shows its speed and how long it took.

**Context from your own history**
- Add earlier chats, single messages or text files as context for your next message. Attached items show as chips above the message box, with a rough token count for each.
- **+ → Add a previous chat** searches your history and attaches a whole conversation.
- **Use as context** on any message attaches just that prompt or answer. The tray stays when you switch chats, so you can collect pieces from several chats.
- **+ → Upload text files**, drag files onto the window, or paste them. Text files up to 1 MB are accepted.
- **↑** in an empty message box steps back through every prompt you have sent, like a terminal. **+ → Insert an earlier prompt** lets you search them.
- Ollama's default context window is small. When a conversation needs more room, the app raises it automatically, up to 32k tokens or the model's own limit, and tells you if something will still be cut off.

**Settings** (sidebar → Settings, or Ctrl+,)
- **Context window** (`num_ctx`): Auto, or a fixed size from 4,096 to 131,072 tokens. It is capped at what the model supports.
- **Max response length** (`num_predict`): no limit, which is Ollama's default, or 1,024 to 16,384 tokens. Answers that hit the limit are marked as such.
- **Temperature**: the model's default, or a value from 0 to 1.5.
- Settings apply to every chat from the next reply on, and are kept in the browser.

**History**
- Every chat is saved as a JSON file in `data/chats/`.
- The sidebar groups chats by date, and pinned chats stay on top. Search looks at titles and message text.
- You can rename, pin, delete, copy as Markdown, or download as `.md` or `.json`.

## Requirements

- [Ollama](https://ollama.com/download), running, with at least one model (`ollama pull llama3.2`)
- [Node.js](https://nodejs.org) 22 or newer

## Getting started

```sh
git clone https://github.com/janvsec/ollama-chat.git
cd ollama-chat
npm install
npm start
```

Then open http://localhost:3737.

On Windows you can double-click `start.bat` instead. It installs the packages the first time, starts the server and opens the browser.

## Keyboard shortcuts

| Key | Action |
| --- | --- |
| Enter | Send |
| Shift+Enter | New line |
| ↑ / ↓ in an empty box | Earlier prompts |
| Esc | Stop the reply, close a menu |
| Ctrl+K | New chat |
| Ctrl+Shift+S | Show or hide the sidebar |
| Ctrl+, | Settings |

You can also start typing anywhere on the page and the text goes into the message box.

## Configuration

Set these environment variables before starting:

| Variable | Default | Meaning |
| --- | --- | --- |
| `PORT` | `3737` | Port for the web page |
| `OLLAMA_HOST` | `http://127.0.0.1:11434` | Where Ollama is running. Takes the same forms as Ollama itself: `host`, `host:port` or a full URL. `0.0.0.0` means this computer. |
| `OLLAMA_CHAT_DATA` | `./data` | Folder for saved chats |

For example, in PowerShell:

```powershell
$env:PORT = 8080; npm start
```

## Privacy and security

- The server only listens on `127.0.0.1`, so other devices on your network cannot reach it.
- Requests must come from `localhost`, which blocks DNS-rebinding and cross-site requests from other web pages.
- The page runs under a strict Content Security Policy. Model output is sanitized before it is shown, and remote images are not loaded.
- Fonts and libraries are served from `node_modules`, so the app makes no requests to the internet.
- There is no login. Do not put it on a network or behind a public proxy.

Found a security problem? See [SECURITY.md](SECURITY.md) for how to report it privately.

## Development

```sh
npm test        # storage, helpers and request checks (node:test)
npm run check   # syntax check of every source file
```

```
server.js          entry point: reads settings and starts the server
lib/server.js      HTTP routes, static files, proxy to Ollama, host checks
lib/chats.js       chat storage, one JSON file per chat, atomic writes
public/index.html  page layout
public/style.css   styles
public/app.js      chat UI
public/core.js     pure helpers shared by the UI and the tests
test/              tests
```

## License

[MIT](LICENSE)
