/* ArusCDN — by @kizakixd (github.com/KiZakiXD · instagram @iamkizakixd · telegram @kizakixd) */
// API keys with scopes.
//
// ARUS_KEYS="panel:some-long-secret:admin,bot:another-secret:upload"
// Scopes: "upload" may upload and read metadata, "admin" may also
// delete, rename, sign links, and read private files. With no keys
// configured ArusCDN runs in open dev mode and says so loudly.

import { createHash, timingSafeEqual } from 'node:crypto';

export function parseKeys(raw) {
  if (!raw) return [];
  return raw.split(',').map((entry) => {
    const [name, secret, scope] = entry.split(':');
    return { name: name?.trim(), secret: secret?.trim(),
             scope: scope?.trim() === 'admin' ? 'admin' : 'upload' };
  }).filter((k) => k.name && k.secret);
}

function digest(value) {
  return createHash('sha256').update(String(value)).digest();
}

export class Auth {
  constructor(keys) {
    this.keys = keys;
  }

  get openDevMode() {
    return this.keys.length === 0;
  }

  /** Returns the matching key record, or null. */
  identify(request) {
    if (this.openDevMode) return { name: 'dev', scope: 'admin' };
    const header = request.headers.authorization ?? '';
    const presented = header.startsWith('Bearer ')
      ? header.slice(7)
      : request.headers['x-arus-key'];
    if (!presented) return null;
    const presentedDigest = digest(presented);
    for (const key of this.keys) {
      if (timingSafeEqual(presentedDigest, digest(key.secret))) return key;
    }
    return null;
  }

  require(request, scope) {
    const key = this.identify(request);
    if (!key) return null;
    if (scope === 'admin' && key.scope !== 'admin') return null;
    return key;
  }
}
