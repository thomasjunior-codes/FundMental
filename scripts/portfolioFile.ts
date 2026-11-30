// Keeps the portfolio in data/portfolio.json inside the project folder.
// Used by the Vite dev server and `vite preview` (see vite.config.ts): a browser can't write to disk,
// so the page talks to /api/portfolio and this reads/writes the file. The file stays private (git-ignored).
import { existsSync, mkdirSync, readFileSync, renameSync, writeFileSync } from 'node:fs';
import { dirname, resolve } from 'node:path';
import type { IncomingMessage, ServerResponse } from 'node:http';

export const PORTFOLIO_FILE = resolve(import.meta.dirname, '../data/portfolio.json');
const MAX_BYTES = 1_000_000;

export function readPortfolio(file = PORTFOLIO_FILE): unknown | null {
  if (!existsSync(file)) return null;
  try {
    return JSON.parse(readFileSync(file, 'utf8'));
  } catch {
    return null;
  }
}

export function writePortfolio(body: unknown, file = PORTFOLIO_FILE): void {
  mkdirSync(dirname(file), { recursive: true });
  const tmp = `${file}.tmp`;
  writeFileSync(tmp, `${JSON.stringify(body, null, 2)}\n`);
  renameSync(tmp, file); // never leaves a half-written file behind
}

function readBody(req: IncomingMessage): Promise<string> {
  return new Promise((ok, fail) => {
    let size = 0;
    const parts: Buffer[] = [];
    req.on('data', (c: Buffer) => {
      size += c.length;
      if (size > MAX_BYTES) {
        fail(new Error('too large'));
        req.destroy();
      } else parts.push(c);
    });
    req.on('end', () => ok(Buffer.concat(parts).toString('utf8')));
    req.on('error', fail);
  });
}

/** Connect-style middleware: GET returns the file, PUT replaces it. Only answers on /api/portfolio. */
export function portfolioMiddleware(file = PORTFOLIO_FILE) {
  return async (req: IncomingMessage, res: ServerResponse, next: () => void) => {
    if (req.url?.split('?')[0] !== '/api/portfolio') return next();
    const send = (code: number, body: unknown) => {
      res.statusCode = code;
      res.setHeader('content-type', 'application/json');
      res.setHeader('cache-control', 'no-store');
      res.end(JSON.stringify(body));
    };
    try {
      if (req.method === 'GET') return send(200, { app: 'FundMental', file: readPortfolio(file) });
      if (req.method === 'PUT') {
        const data = JSON.parse(await readBody(req)) as { holdings?: unknown };
        if (!data || !Array.isArray(data.holdings)) return send(400, { error: 'holdings must be a list' });
        writePortfolio({ app: 'FundMental', version: 1, holdings: data.holdings }, file);
        return send(200, { app: 'FundMental', ok: true });
      }
      res.setHeader('allow', 'GET, PUT');
      return send(405, { error: 'method not allowed' });
    } catch (e) {
      return send(400, { error: (e as Error).message });
    }
  };
}
