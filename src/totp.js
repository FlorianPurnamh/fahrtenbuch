'use strict';
// Zwei-Faktor-Anmeldung nach RFC 6238 (TOTP) – kompatibel mit Microsoft/Google Authenticator u. a.
const crypto = require('crypto');

const ALPHABET = 'ABCDEFGHIJKLMNOPQRSTUVWXYZ234567';
const STEP = 30; // Sekunden pro Code

function base32Encode(buf) {
  let bits = 0, value = 0, out = '';
  for (const byte of buf) {
    value = (value << 8) | byte; bits += 8;
    while (bits >= 5) { out += ALPHABET[(value >>> (bits - 5)) & 31]; bits -= 5; }
    value &= (1 << bits) - 1;
  }
  if (bits > 0) out += ALPHABET[(value << (5 - bits)) & 31];
  return out;
}

function base32Decode(str) {
  let bits = 0, value = 0;
  const out = [];
  for (const c of String(str).toUpperCase().replace(/[^A-Z2-7]/g, '')) {
    value = (value << 5) | ALPHABET.indexOf(c); bits += 5;
    if (bits >= 8) { out.push((value >>> (bits - 8)) & 255); bits -= 8; }
    value &= (1 << bits) - 1;
  }
  return Buffer.from(out);
}

function hotp(key, counter, digits = 6) {
  const msg = Buffer.alloc(8);
  msg.writeBigUInt64BE(BigInt(counter));
  const h = crypto.createHmac('sha1', key).update(msg).digest();
  const off = h[h.length - 1] & 15;
  const num = ((h[off] & 0x7f) << 24) | (h[off + 1] << 16) | (h[off + 2] << 8) | h[off + 3];
  return String(num % 10 ** digits).padStart(digits, '0');
}

const generateSecret = () => base32Encode(crypto.randomBytes(20));

/**
 * Prüft einen 6-stelligen Code (±30 s Toleranz für ungenaue Handy-Uhren).
 * Gibt den verwendeten Zeitschritt zurück oder null. Schritte <= lastStep werden
 * abgelehnt, damit ein abgefangener Code nicht ein zweites Mal funktioniert.
 */
function verify(secret, code, lastStep = 0, now = Date.now()) {
  const c = String(code || '').replace(/\s/g, '');
  if (!/^\d{6}$/.test(c)) return null;
  const key = base32Decode(secret);
  const cur = Math.floor(now / 1000 / STEP);
  for (const step of [cur - 1, cur, cur + 1]) {
    if (step <= lastStep) continue;
    if (crypto.timingSafeEqual(Buffer.from(hotp(key, step)), Buffer.from(c))) return step;
  }
  return null;
}

const otpauthUrl = (secret, account, issuer) =>
  `otpauth://totp/${encodeURIComponent(`${issuer}:${account}`)}?secret=${secret}&issuer=${encodeURIComponent(issuer)}&algorithm=SHA1&digits=6&period=${STEP}`;

// Ersatzcodes für den Notfall (Handy verloren): 10 Zeichen, ohne verwechselbare Zeichen
const BACKUP_CHARS = 'abcdefghjkmnpqrstuvwxyz23456789';
function generateBackupCodes(n = 8) {
  return Array.from({ length: n }, () => {
    const bytes = crypto.randomBytes(10);
    const s = [...bytes].map((b) => BACKUP_CHARS[b % BACKUP_CHARS.length]).join('');
    return `${s.slice(0, 5)}-${s.slice(5)}`;
  });
}
const normBackup = (code) => String(code || '').toLowerCase().replace(/[^a-z0-9]/g, '');
const hashBackup = (code) => crypto.createHash('sha256').update(normBackup(code)).digest('hex');

module.exports = { generateSecret, verify, otpauthUrl, generateBackupCodes, hashBackup, normBackup, base32Encode, base32Decode, hotp };
