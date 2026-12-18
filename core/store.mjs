/* ArusCDN — by @kizakixd (github.com/KiZakiXD · instagram @iamkizakixd · telegram @kizakixd) */
// Content-addressed blob store.
//
// Files are stored once by their SHA-256 hash, so uploading the same
// bytes twice costs no extra disk. The index maps short public ids
// to metadata; blobs live under blobs/<first-two-hex>/<hash>.

import { createHash, randomUUID } from 'node:crypto';
import { createReadStream, createWriteStream } from 'node:fs';
import { mkdir, readFile, rename, stat, unlink, writeFile } from 'node:fs/promises';
import { dirname, join } from 'node:path';
import { pipeline } from 'node:stream/promises';

export class Store {
  constructor(dataDir) {
    this.dataDir = dataDir;
    this.indexPath = join(dataDir, 'index.json');
    this.files = {};
  }

  async init() {
    await mkdir(join(this.dataDir, 'blobs'), { recursive: true });
    await mkdir(join(this.dataDir, 'tmp'), { recursive: true });
    try {
      const parsed = JSON.parse(await readFile(this.indexPath, 'utf8'));
      this.files = parsed.files ?? {};
    } catch {
      this.files = {};
    }
    return this;
  }

  async save() {
    const tmp = `${this.indexPath}.${randomUUID()}.tmp`;
    await writeFile(tmp, JSON.stringify({ files: this.files }, null, 2));
    await rename(tmp, this.indexPath);
  }

  blobPath(hash) {
    return join(this.dataDir, 'blobs', hash.slice(0, 2), hash);
  }

  /**
   * Stream an upload to disk while hashing it.
   * Returns the stored record; identical bytes dedupe to one blob.
   */
  async put(stream, { name, type, visibility = 'public', ttlHours = 0, maxBytes }) {
    const tmpPath = join(this.dataDir, 'tmp', randomUUID());
    const hash = createHash('sha256');
    let size = 0;
    const counter = async function* (source) {
      for await (const chunk of source) {
        size += chunk.length;
        if (maxBytes && size > maxBytes) {
          throw Object.assign(new Error('file too large'), { status: 413 });
        }
        hash.update(chunk);
        yield chunk;
      }
    };
    try {
      await pipeline(counter(stream), createWriteStream(tmpPath));
    } catch (err) {
      await unlink(tmpPath).catch(() => {});
      throw err;
    }
    const digest = hash.digest('hex');
    const blob = this.blobPath(digest);
    await mkdir(dirname(blob), { recursive: true });
    let deduped = false;
    try {
      await stat(blob);
      deduped = true;
      await unlink(tmpPath);
    } catch {
      await rename(tmpPath, blob);
    }

    let id = digest.slice(0, 16);
    let suffix = 0;
    while (this.files[id] && this.files[id].hash !== digest) {
      suffix += 1;
      id = `${digest.slice(0, 16)}-${suffix}`;
    }
    const existing = this.files[id];
    const now = Date.now();
    const record = {
      id,
      hash: digest,
      name: sanitizeName(name),
      type,
      size,
      visibility: visibility === 'private' ? 'private' : 'public',
      createdAt: existing?.createdAt ?? now,
      updatedAt: now,
      expiresAt: ttlHours > 0 ? now + ttlHours * 3600_000 : null,
      downloads: existing?.downloads ?? 0,
    };
    this.files[id] = record;
    await this.save();
    return { ...record, deduped };
  }

  get(id) {
    const record = this.files[id];
    if (!record) return null;
    if (record.expiresAt && record.expiresAt <= Date.now()) return null;
    return record;
  }

  list(query = '') {
    const now = Date.now();
    const needle = query.toLowerCase();
    return Object.values(this.files)
      .filter((f) => !f.expiresAt || f.expiresAt > now)
      .filter((f) => !needle || f.name.toLowerCase().includes(needle))
      .sort((a, b) => b.createdAt - a.createdAt);
  }

  async update(id, patch) {
    const record = this.get(id);
    if (!record) return null;
    if (patch.name !== undefined) record.name = sanitizeName(patch.name);
    if (patch.visibility !== undefined) {
      record.visibility = patch.visibility === 'private' ? 'private' : 'public';
    }
    if (patch.ttlHours !== undefined) {
      record.expiresAt = patch.ttlHours > 0
        ? Date.now() + patch.ttlHours * 3600_000 : null;
    }
    record.updatedAt = Date.now();
    await this.save();
    return record;
  }

  async remove(id) {
    const record = this.files[id];
    if (!record) return false;
    delete this.files[id];
    await this.save();
    const stillUsed = Object.values(this.files).some((f) => f.hash === record.hash);
    if (!stillUsed) await unlink(this.blobPath(record.hash)).catch(() => {});
    return true;
  }

  async pruneExpired() {
    const now = Date.now();
    const expired = Object.values(this.files)
      .filter((f) => f.expiresAt && f.expiresAt <= now);
    for (const record of expired) await this.remove(record.id);
    return expired.length;
  }

  openBlob(record, range) {
    return createReadStream(this.blobPath(record.hash), range);
  }

  async countDownload(id) {
    const record = this.files[id];
    if (!record) return;
    record.downloads += 1;
    // Persist lazily: counters are stats, not truth worth fsyncing.
    clearTimeout(this._saveTimer);
    this._saveTimer = setTimeout(() => this.save().catch(() => {}), 2000);
    this._saveTimer.unref?.();
  }

  stats() {
    const files = this.list();
    const blobs = new Map();
    for (const f of files) blobs.set(f.hash, f.size);
    return {
      files: files.length,
      logicalBytes: files.reduce((sum, f) => sum + f.size, 0),
      storedBytes: [...blobs.values()].reduce((sum, s) => sum + s, 0),
      downloads: files.reduce((sum, f) => sum + f.downloads, 0),
    };
  }
}

export function sanitizeName(name) {
  const base = String(name ?? 'file').split(/[\\/]/).pop().trim();
  const cleaned = base.replace(/[^\w.\- ]+/g, '_').slice(0, 180);
  return cleaned || 'file';
}
