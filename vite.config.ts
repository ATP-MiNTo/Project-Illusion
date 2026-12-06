import { readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { defineConfig } from 'vite';
import { systemHelper } from './services/system-helper/src/index.ts';

const version = readFileSync(fileURLToPath(new URL('./VERSION', import.meta.url)), 'utf8').trim();

const loopback = {
  host: '127.0.0.1',
  port: 5173,
  strictPort: true,
  cors: false,
} as const;

export default defineConfig({
  root: 'apps/web',
  plugins: [systemHelper()],
  define: {
    __APP_VERSION__: JSON.stringify(version),
  },
  server: loopback,
  preview: loopback,
  build: {
    outDir: '../../dist',
    emptyOutDir: true,
    target: 'es2022',
    chunkSizeWarningLimit: 1200,
  },
});
