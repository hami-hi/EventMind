import { fileURLToPath, URL } from 'node:url';
import { defineConfig } from 'vite';

const repository = fileURLToPath(new URL('../..', import.meta.url));
const proxy = { '/api/v1': 'http://127.0.0.1:8000' };

export default defineConfig({
  server: { host: '127.0.0.1', fs: { allow: [repository] }, proxy },
  preview: { host: '127.0.0.1', proxy },
});
