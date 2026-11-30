import { readFileSync } from 'node:fs';
import { defineConfig, type Plugin } from 'vite';
import { portfolioMiddleware } from './scripts/portfolioFile.ts';

// Saves the portfolio to data/portfolio.json while `npm run dev` or `npm run preview` is running.
// Static hosting (GitHub Pages, the Android app) has no such endpoint, so there the browser's own storage is used.
const portfolioFile: Plugin = {
  name: 'portfolio-file',
  configureServer: (server) => void server.middlewares.use(portfolioMiddleware()),
  configurePreviewServer: (server) => void server.middlewares.use(portfolioMiddleware()),
};

const { version } = JSON.parse(readFileSync(new URL('./package.json', import.meta.url), 'utf8')) as { version: string };

// The page reads public/data/snapshot.json, written by `npm run refresh`, so it needs no proxy or API key.
export default defineConfig({
  base: './',
  // The version and build date, shown in the footer so you can tell which build is installed.
  define: { __APP_VERSION__: JSON.stringify(version), __BUILT_ON__: JSON.stringify(new Date().toISOString().slice(0, 10)) },
  plugins: [portfolioFile],
  build: {
    target: 'es2022',
    outDir: 'dist',
    sourcemap: false,
  },
  // 5174 so it can run next to DividendMonitor (5173).
  server: { host: true, port: 5174 },
  preview: { port: 4174 },
});
