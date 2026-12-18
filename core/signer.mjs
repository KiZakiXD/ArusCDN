/* ArusCDN — by @kizakixd (github.com/KiZakiXD · instagram @iamkizakixd · telegram @kizakixd) */
// HMAC-signed expiring links for private files.

import { createHmac, timingSafeEqual } from 'node:crypto';

export class Signer {
  constructor(secret) {
    this.secret = secret;
  }

  sign(id, ttlMinutes = 60) {
    const exp = Math.floor(Date.now() / 1000) + ttlMinutes * 60;
    const mac = createHmac('sha256', this.secret)
      .update(`${id}.${exp}`).digest('base64url');
    return { exp, sig: mac };
  }

  verify(id, exp, sig) {
    if (!exp || !sig) return false;
    if (Number(exp) < Math.floor(Date.now() / 1000)) return false;
    const expected = createHmac('sha256', this.secret)
      .update(`${id}.${exp}`).digest('base64url');
    const a = Buffer.from(String(sig));
    const b = Buffer.from(expected);
    return a.length === b.length && timingSafeEqual(a, b);
  }
}
