#!/usr/bin/env node
// Serves the built app (dist/) and proxies /mcres/* to resources.download.minecraft.net,
// which sends no CORS headers and therefore can't be fetched by the browser directly.
// No dependencies – Node 18+ only.
//
//   node scripts/serve.mjs [--port 8080] [--host 127.0.0.1] [--dir dist]

import { existsSync, readFileSync, statSync } from 'node:fs';
import { createServer } from 'node:http';
import { extname, join, normalize, resolve, sep } from 'node:path';
import { fileURLToPath } from 'node:url';

const args = process.argv.slice(2);
const opt = (name, fallback) => {
  const i = args.indexOf(`--${name}`);
  return i >= 0 && args[i + 1] ? args[i + 1] : process.env[name.toUpperCase()] ?? fallback;
};

const here = fileURLToPath(new URL('.', import.meta.url));
// Works both from the repo (scripts/serve.mjs → ../dist) and from the release zip (serve.mjs next to index.html).
const defaultDir = existsSync(join(here, 'index.html')) ? here : join(here, '..', 'dist');
const root = resolve(opt('dir', defaultDir));
const port = Number(opt('port', 8080));
const host = opt('host', '127.0.0.1');

if (!existsSync(join(root, 'index.html'))) {
  console.error(`No build found in ${root}. Run "npm run build" first.`);
  process.exit(1);
}

const TYPES = {
  '.html': 'text/html; charset=utf-8',
  '.js': 'text/javascript; charset=utf-8',
  '.css': 'text/css; charset=utf-8',
  '.json': 'application/json',
  '.svg': 'image/svg+xml',
  '.png': 'image/png',
  '.ico': 'image/x-icon',
  '.woff2': 'font/woff2',
  '.wasm': 'application/wasm',
  '.webmanifest': 'application/manifest+json',
};

const HASH_PATH = /^\/mcres\/([0-9a-f]{2})\/([0-9a-f]{40})$/;

// Sent with every response. connect-src allows any http(s) host because the sound proxy URL can be
// set in the app (also a plain-http one on the LAN); the page itself only talks to Mojang, GitHub and Lospec.
const SECURITY_HEADERS = {
  'x-content-type-options': 'nosniff',
  'referrer-policy': 'no-referrer',
  'x-frame-options': 'DENY',
  'content-security-policy': [
    "default-src 'self'",
    "script-src 'self' 'wasm-unsafe-eval'",
    "style-src 'self' 'unsafe-inline'",
    "img-src 'self' data: blob:",
    "media-src 'self' data: blob:",
    "connect-src 'self' data: blob: https: http:",
    "worker-src 'self' blob:",
    "font-src 'self' data:",
    "object-src 'none'",
    "base-uri 'self'",
    "form-action 'none'",
    "frame-ancestors 'none'",
  ].join('; '),
};

// Limits on the sound proxy, so the server can't be used to pull Mojang's files in bulk.
// Requests over the limit wait for a free slot; only when too many are waiting is one turned away.
const PROXY_MAX_CONCURRENT = 32;
const PROXY_MAX_WAITING = 2000;
const PROXY_TIMEOUT_MS = 15000;
const PROXY_MAX_BYTES = 64 * 1024 * 1024;
let proxyActive = 0;
const proxyWaiting = [];

function acquireSlot() {
  if (proxyActive < PROXY_MAX_CONCURRENT) {
    proxyActive++;
    return Promise.resolve(true);
  }
  if (proxyWaiting.length >= PROXY_MAX_WAITING) return Promise.resolve(false);
  return new Promise((resolve) => proxyWaiting.push(resolve));
}

function releaseSlot() {
  const next = proxyWaiting.shift();
  if (next) next(true); // the slot passes straight to the next waiting request
  else proxyActive--;
}

async function proxy(req, res, m) {
  if (m[1] !== m[2].slice(0, 2)) return send(res, 400, 'Bad request');
  if (!(await acquireSlot())) return send(res, 503, 'Busy, try again');
  try {
    const upstream = await fetch(`https://resources.download.minecraft.net/${m[1]}/${m[2]}`, {
      signal: AbortSignal.timeout(PROXY_TIMEOUT_MS),
    });
    if (!upstream.ok) return send(res, upstream.status === 404 ? 404 : 502, `Upstream ${upstream.status}`);
    if (Number(upstream.headers.get('content-length')) > PROXY_MAX_BYTES) return send(res, 502, 'Upstream file too large');
    const body = Buffer.from(await upstream.arrayBuffer());
    if (body.length > PROXY_MAX_BYTES) return send(res, 502, 'Upstream file too large');
    res.writeHead(200, {
      ...SECURITY_HEADERS,
      'content-type': upstream.headers.get('content-type') ?? 'application/octet-stream',
      'content-length': body.length,
      // Objects are content-addressed by their hash, so they never change.
      'cache-control': 'public, max-age=31536000, immutable',
    });
    res.end(body);
  } catch (e) {
    send(res, 502, `Proxy error: ${e.name === 'TimeoutError' ? 'timeout' : e.message}`);
  } finally {
    releaseSlot();
  }
}

function send(res, status, text) {
  if (res.headersSent) return void res.end();
  res.writeHead(status, { ...SECURITY_HEADERS, 'content-type': 'text/plain; charset=utf-8' });
  res.end(text);
}

function serveFile(req, res) {
  let url;
  try {
    url = decodeURIComponent(new URL(req.url, 'http://x').pathname);
  } catch {
    return send(res, 400, 'Bad request');
  }
  if (url.includes(String.fromCharCode(0))) return send(res, 400, 'Bad request'); // fs throws on NUL bytes
  let file = normalize(join(root, url));
  if (!file.startsWith(root + sep) && file !== root) return send(res, 403, 'Forbidden');
  if (!existsSync(file) || statSync(file).isDirectory()) file = join(root, 'index.html');
  const type = TYPES[extname(file)] ?? 'application/octet-stream';
  const immutable = file.includes(`${sep}assets${sep}`);
  // Sent in one piece: piping a file stream into the response stalls on Node 26 (the files are small anyway).
  const body = readFileSync(file);
  res.writeHead(200, {
    ...SECURITY_HEADERS,
    'content-type': type,
    'content-length': body.length,
    'cache-control': immutable ? 'public, max-age=31536000, immutable' : 'no-cache',
  });
  res.end(body);
}

function handle(req, res) {
  // Node 26 stalls the second response on a reused keep-alive connection, so use one connection per request.
  res.setHeader('connection', 'close');
  if (req.method !== 'GET' && req.method !== 'HEAD') return send(res, 405, 'Method not allowed');
  const m = HASH_PATH.exec(req.url.split('?')[0]);
  if (m) return void proxy(req, res, m);
  if (req.url.startsWith('/mcres/')) return send(res, 404, 'Not found');
  serveFile(req, res);
}

// A bad request must never take the whole server down.
process.on('uncaughtException', (e) => console.error('Unexpected error:', e));

createServer((req, res) => {
  try {
    handle(req, res);
  } catch (e) {
    console.error('Request failed:', req.url, e);
    send(res, 500, 'Internal error');
  }
})
  .on('error', (e) => {
    // e.g. the port is taken: nothing would be served, so stop instead of idling
    console.error(`Could not start the server: ${e.message}`);
    process.exit(1);
  })
  .listen(port, host, () => {
    console.log(`Resource Pack Editor running at http://${host === '0.0.0.0' ? 'localhost' : host}:${port}`);
  });
