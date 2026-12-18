/* ArusCDN — by @kizakixd (github.com/KiZakiXD · instagram @iamkizakixd · telegram @kizakixd) */
// Edge server: upload API, file delivery, and the panel.
//
// Delivery is the hot path, so it is plain streams with ETag,
// range, and immutable caching. Scriptable uploads (html/svg/js)
// are served sandboxed so a stored file cannot run script on the
// CDN origin.

import { createServer } from 'node:http';
import { readFile } from 'node:fs/promises';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';

import { Auth, parseKeys } from '../core/auth.mjs';
import { SCRIPTABLE, extensionOf, typeForName } from '../core/mime.mjs';
import { Signer } from '../core/signer.mjs';
import { Store, sanitizeName } from '../core/store.mjs';

const PANEL_DIR = join(dirname(fileURLToPath(import.meta.url)), '..', 'panel');
const PANEL_FILES = {
  '/': ['index.html', 'text/html; charset=utf-8'],
  '/panel.css': ['panel.css', 'text/css; charset=utf-8'],
  '/panel.js': ['panel.js', 'text/javascript; charset=utf-8'],
};

export async function createArus(options = {}) {
  const dataDir = options.dataDir ?? process.env.ARUS_DATA ?? './data';
  const maxBytes = options.maxBytes
    ?? Number(process.env.ARUS_MAX_MB ?? 100) * 1024 * 1024;
  const corsOrigin = options.corsOrigin ?? process.env.ARUS_CORS_ORIGIN ?? '';
  const keys = options.keys ?? parseKeys(process.env.ARUS_KEYS);
  const auth = new Auth(keys);
  const signer = new Signer(
    options.signingSecret ?? process.env.ARUS_SIGNING_SECRET
    ?? keys[0]?.secret ?? 'arus-dev-secret-change-me');
  const store = await new Store(dataDir).init();
  const buckets = new Map();

  function rateLimited(ip) {
    const now = Date.now();
    const bucket = buckets.get(ip) ?? { tokens: 120, at: now };
    bucket.tokens = Math.min(120, bucket.tokens + (now - bucket.at) / 500);
    bucket.at = now;
    if (bucket.tokens < 1) return true;
    bucket.tokens -= 1;
    buckets.set(ip, bucket);
    return false;
  }

  function sendJson(res, status, payload) {
    const body = JSON.stringify(payload);
    res.writeHead(status, {
      'content-type': 'application/json',
      'content-length': Buffer.byteLength(body),
    });
    res.end(body);
  }

  function publicRecord(record, req) {
    const host = req.headers.host ?? 'localhost';
    const proto = req.headers['x-forwarded-proto'] ?? 'http';
    return {
      ...record,
      url: `${proto}://${host}/f/${record.id}/${encodeURIComponent(record.name)}`,
    };
  }

  async function readJson(req) {
    const chunks = [];
    let size = 0;
    for await (const chunk of req) {
      size += chunk.length;
      if (size > 64 * 1024) throw Object.assign(new Error('body too large'), { status: 413 });
      chunks.push(chunk);
    }
    return chunks.length ? JSON.parse(Buffer.concat(chunks).toString()) : {};
  }

  async function handleUpload(req, res, rawName) {
    if (!auth.require(req, 'upload')) {
      return sendJson(res, 401, { error: 'missing or wrong API key' });
    }
    const name = sanitizeName(decodeURIComponent(rawName));
    const visibility = req.headers['x-arus-visibility'] === 'private'
      ? 'private' : 'public';
    const ttlHours = Number(req.headers['x-arus-ttl-hours'] ?? 0) || 0;
    try {
      const record = await store.put(req, {
        name, type: typeForName(name), visibility, ttlHours, maxBytes,
      });
      return sendJson(res, 201, publicRecord(record, req));
    } catch (err) {
      return sendJson(res, err.status ?? 500, { error: err.message });
    }
  }

  function handleDownload(req, res, id, url) {
    const record = store.get(id);
    if (!record) return sendJson(res, 404, { error: 'not found' });
    if (record.visibility === 'private') {
      const signed = signer.verify(id, url.searchParams.get('exp'),
                                   url.searchParams.get('sig'));
      if (!signed && !auth.require(req, 'admin')) {
        return sendJson(res, 403, { error: 'private file: signed link required' });
      }
    }
    const etag = `"${record.hash}"`;
    const headers = {
      'content-type': record.type,
      etag,
      'cache-control': record.visibility === 'public'
        ? 'public, max-age=31536000, immutable'
        : 'private, no-store',
      'x-content-type-options': 'nosniff',
      'accept-ranges': 'bytes',
      'content-disposition': `${url.searchParams.get('dl') ? 'attachment' : 'inline'}; filename="${record.name}"`,
    };
    if (SCRIPTABLE.has(extensionOf(record.name))) {
      headers['content-security-policy'] = "default-src 'none'; sandbox";
    }
    if (corsOrigin) headers['access-control-allow-origin'] = corsOrigin;

    if (req.headers['if-none-match'] === etag) {
      res.writeHead(304, headers);
      return res.end();
    }
    let range;
    const rangeHeader = req.headers.range;
    if (rangeHeader) {
      const match = /^bytes=(\d*)-(\d*)$/.exec(rangeHeader);
      if (match) {
        let start = match[1] === '' ? null : Number(match[1]);
        let end = match[2] === '' ? null : Number(match[2]);
        if (start === null) {
          start = Math.max(0, record.size - (end ?? 0));
          end = record.size - 1;
        } else {
          end = Math.min(end ?? record.size - 1, record.size - 1);
        }
        if (start > end || start >= record.size) {
          res.writeHead(416, { 'content-range': `bytes */${record.size}` });
          return res.end();
        }
        range = { start, end };
        headers['content-range'] = `bytes ${start}-${end}/${record.size}`;
        headers['content-length'] = end - start + 1;
        res.writeHead(206, headers);
      }
    }
    if (!range) {
      headers['content-length'] = record.size;
      res.writeHead(200, headers);
    }
    if (req.method === 'HEAD') return res.end();
    store.countDownload(id);
    store.openBlob(record, range).pipe(res);
  }

  const server = createServer(async (req, res) => {
    try {
      const url = new URL(req.url, 'http://arus.local');
      const path = url.pathname;
      if (corsOrigin) {
        res.setHeader('access-control-allow-origin', corsOrigin);
        res.setHeader('access-control-allow-headers',
                      'authorization, content-type, x-arus-key, x-arus-visibility, x-arus-ttl-hours');
        res.setHeader('access-control-allow-methods', 'GET, HEAD, PUT, PATCH, DELETE, OPTIONS');
      }
      if (req.method === 'OPTIONS') {
        res.writeHead(204);
        return res.end();
      }
      if (rateLimited(req.socket.remoteAddress ?? 'unknown')) {
        return sendJson(res, 429, { error: 'rate limited' });
      }

      if (PANEL_FILES[path] && req.method === 'GET') {
        const [file, type] = PANEL_FILES[path];
        const body = await readFile(join(PANEL_DIR, file));
        res.writeHead(200, { 'content-type': type, 'cache-control': 'no-cache' });
        return res.end(body);
      }
      if (path === '/api/health') {
        return sendJson(res, 200, { app: 'aruscdn', version: '1.0.0', ...store.stats() });
      }
      if (path === '/api/stats') {
        if (!auth.require(req, 'upload')) return sendJson(res, 401, { error: 'unauthorized' });
        return sendJson(res, 200, store.stats());
      }
      if (path === '/api/files' && req.method === 'GET') {
        if (!auth.require(req, 'upload')) return sendJson(res, 401, { error: 'unauthorized' });
        const files = store.list(url.searchParams.get('q') ?? '')
          .map((record) => publicRecord(record, req));
        return sendJson(res, 200, files);
      }
      const uploadMatch = /^\/api\/files\/(.+)$/.exec(path);
      if (uploadMatch && req.method === 'PUT') {
        return handleUpload(req, res, uploadMatch[1]);
      }
      const fileMatch = /^\/api\/files\/([\w-]+)(\/sign)?$/.exec(path);
      if (fileMatch && req.method === 'DELETE' && !fileMatch[2]) {
        if (!auth.require(req, 'admin')) return sendJson(res, 401, { error: 'admin key required' });
        const removed = await store.remove(fileMatch[1]);
        return sendJson(res, removed ? 200 : 404,
                        removed ? { deleted: fileMatch[1] } : { error: 'not found' });
      }
      if (fileMatch && req.method === 'PATCH' && !fileMatch[2]) {
        if (!auth.require(req, 'admin')) return sendJson(res, 401, { error: 'admin key required' });
        const record = await store.update(fileMatch[1], await readJson(req));
        return record
          ? sendJson(res, 200, publicRecord(record, req))
          : sendJson(res, 404, { error: 'not found' });
      }
      if (fileMatch && req.method === 'POST' && fileMatch[2]) {
        if (!auth.require(req, 'admin')) return sendJson(res, 401, { error: 'admin key required' });
        const record = store.get(fileMatch[1]);
        if (!record) return sendJson(res, 404, { error: 'not found' });
        const body = await readJson(req);
        const { exp, sig } = signer.sign(record.id, Number(body.ttlMinutes ?? 60));
        const base = publicRecord(record, req).url;
        return sendJson(res, 200, { url: `${base}?exp=${exp}&sig=${sig}`, exp });
      }
      const downloadMatch = /^\/f\/([\w-]+)(?:\/.*)?$/.exec(path);
      if (downloadMatch && (req.method === 'GET' || req.method === 'HEAD')) {
        return handleDownload(req, res, downloadMatch[1], url);
      }
      return sendJson(res, 404, { error: 'not found' });
    } catch (err) {
      return sendJson(res, err.status ?? 500, { error: err.message });
    }
  });

  return { server, store, auth, signer };
}
