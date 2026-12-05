#!/usr/bin/env node
import path from 'node:path';
import { createServer, resolveOllamaUrl, ROOT } from './lib/server.js';

const PORT = process.env.PORT ? Number(process.env.PORT) : 3737;
const HOST = '127.0.0.1';
const OLLAMA = resolveOllamaUrl(process.env.OLLAMA_HOST);
// OLLAMA_CHAT_DATA is the name from before the rename, still accepted so old setups keep their chats.
const DATA_ENV = process.env.CHATOLLM_DATA || process.env.OLLAMA_CHAT_DATA;
const DATA_DIR = DATA_ENV ? path.resolve(DATA_ENV) : path.join(ROOT, 'data');
const CHATS_DIR = path.join(DATA_DIR, 'chats');

if (!Number.isInteger(PORT) || PORT < 1 || PORT > 65535) {
  console.error(`PORT must be a number from 1 to 65535, got "${process.env.PORT}".`);
  process.exit(1);
}

const server = createServer({ chatsDir: CHATS_DIR, ollamaUrl: OLLAMA });

server.on('error', (err) => {
  if (err.code === 'EADDRINUSE') {
    console.error(`Port ${PORT} is already in use. ChatOLLM may already be running; set PORT to use another port.`);
  } else {
    console.error(err);
  }
  process.exit(1);
});

server.listen(PORT, HOST, () => {
  console.log(`ChatOLLM running at http://localhost:${PORT}`);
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
