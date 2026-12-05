#!/usr/bin/env node
import path from 'node:path';
import { createServer, resolveOllamaUrl, ROOT } from './lib/server.js';

const PORT = process.env.PORT ? Number(process.env.PORT) : 3737;
const HOST = '127.0.0.1';
const OLLAMA = resolveOllamaUrl(process.env.OLLAMA_HOST);
const DATA_DIR = process.env.OLLAMA_CHAT_DATA ? path.resolve(process.env.OLLAMA_CHAT_DATA) : path.join(ROOT, 'data');
const CHATS_DIR = path.join(DATA_DIR, 'chats');

if (!Number.isInteger(PORT) || PORT < 1 || PORT > 65535) {
  console.error(`PORT must be a number from 1 to 65535, got "${process.env.PORT}".`);
  process.exit(1);
}

const server = createServer({ chatsDir: CHATS_DIR, ollamaUrl: OLLAMA });

server.on('error', (err) => {
  if (err.code === 'EADDRINUSE') {
    console.error(`Port ${PORT} is already in use. Ollama Chat may already be running; set PORT to use another port.`);
  } else {
    console.error(err);
  }
  process.exit(1);
});

server.listen(PORT, HOST, () => {
  console.log(`Ollama Chat running at http://localhost:${PORT}`);
  console.log(`Using Ollama at ${OLLAMA}`);
  console.log(`Chats saved in ${CHATS_DIR}`);
});

for (const signal of ['SIGINT', 'SIGTERM']) {
  process.on(signal, () => {
    server.close();
    server.closeAllConnections?.();
    process.exit(0);
  });
}
