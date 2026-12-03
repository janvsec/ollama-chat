# Ollama Chat

A small local chat app for [Ollama](https://ollama.com) that saves your chats. It has one Node file for the server, plain JS for the page, and no build step. Everything runs offline on `127.0.0.1`.

## Run

Double-click `start.bat`. The first time, it installs the packages. It then opens http://localhost:3737.

Or run it by hand:

```
npm install
npm start
```

Ollama has to be running (`ollama serve`, or the tray app).

## What it does

- Streams answers as they are written, with Markdown, highlighted code blocks and a copy button on each block.
- Saves every chat to `data/chats/<id>.json`. The sidebar groups chats by date, and you can search titles and message text.
- Lets you pick any installed model for each chat. Models that can think get a **Think** toggle, and their reasoning appears in a collapsible block.
- Gives each chat its own system prompt (the sliders icon at the top right).
- Can stop, regenerate, or edit and resend the last message.
- Shows tokens per second and total time under each answer.

## Keys

| Key | Action |
| --- | --- |
| Enter | Send |
| Shift+Enter | New line |
| Esc | Stop generating |
| Ctrl+K | New chat |

You can also start typing anywhere on the page and the text goes into the message box.

## Settings

Set these environment variables before starting:

- `PORT` (default `3737`)
- `OLLAMA_HOST` (default `http://127.0.0.1:11434`)

## Files

```
server.js         HTTP server: static files, chat storage, proxy to Ollama
public/index.html page layout
public/style.css  styles
public/app.js     chat UI logic
data/chats/       saved chats (git-ignored)
```
