'use strict';
const crypto = require('crypto');
const { db } = require('./db');

const SESSION_DAYS = 30;
const COOKIE = 'sid';

// ---------- Passwörter (scrypt, ohne externe Abhängigkeit) ----------
function hashPassword(password) {
  const salt = crypto.randomBytes(16);
  const hash = crypto.scryptSync(password, salt, 64);
  return `scrypt$${salt.toString('hex')}$${hash.toString('hex')}`;
}

function verifyPassword(password, stored) {
  const [algo, saltHex, hashHex] = String(stored).split('$');
  if (algo !== 'scrypt' || !saltHex || !hashHex) return false;
  const expected = Buffer.from(hashHex, 'hex');
  const actual = crypto.scryptSync(password, Buffer.from(saltHex, 'hex'), expected.length);
  return crypto.timingSafeEqual(expected, actual);
}

function passwordProblem(pw) {
  if (typeof pw !== 'string' || pw.length < 8) return 'Das Passwort muss mindestens 8 Zeichen lang sein.';
  if (pw.length > 200) return 'Das Passwort ist zu lang.';
  return null;
}

// ---------- Sessions ----------
function createSession(userId) {
  const id = crypto.randomBytes(32).toString('hex');
  const csrf = crypto.randomBytes(24).toString('hex');
  const expires = Date.now() + SESSION_DAYS * 864e5;
  db.prepare('INSERT INTO sessions (id, user_id, csrf, expires_at) VALUES (?, ?, ?, ?)').run(id, userId, csrf, expires);
  return { id, expires };
}

function setSessionCookie(req, res, session) {
  res.cookie(COOKIE, session.id, {
    httpOnly: true,
    sameSite: 'lax',
    secure: process.env.COOKIE_SECURE === 'true' || req.secure,
    expires: new Date(session.expires),
    path: '/',
  });
}

function destroySession(req, res) {
  const sid = readCookie(req, COOKIE);
  if (sid) db.prepare('DELETE FROM sessions WHERE id = ?').run(sid);
  res.clearCookie(COOKIE, { path: '/' });
}

function readCookie(req, name) {
  const header = req.headers.cookie;
  if (!header) return null;
  for (const part of header.split(';')) {
    const idx = part.indexOf('=');
    if (idx === -1) continue;
    if (part.slice(0, idx).trim() === name) return decodeURIComponent(part.slice(idx + 1).trim());
  }
  return null;
}

const findSession = db.prepare(`
  SELECT s.id AS sid, s.csrf, s.expires_at, u.id, u.email, u.name, u.role, u.active
  FROM sessions s JOIN users u ON u.id = s.user_id
  WHERE s.id = ?`);

/** Lädt den angemeldeten Benutzer (falls vorhanden) nach req.user. */
function loadUser(req, res, next) {
  const sid = readCookie(req, COOKIE);
  if (sid) {
    const row = findSession.get(sid);
    if (row && row.expires_at > Date.now() && row.active) {
      req.user = { id: row.id, email: row.email, name: row.name, role: row.role, isHR: row.role === 'hr' };
      req.csrf = row.csrf;
      req.sessionId = sid;
      // Sliding expiration: Sitzung verlängern, wenn sie zur Hälfte abgelaufen ist
      if (row.expires_at - Date.now() < (SESSION_DAYS / 2) * 864e5) {
        const expires = Date.now() + SESSION_DAYS * 864e5;
        db.prepare('UPDATE sessions SET expires_at = ? WHERE id = ?').run(expires, sid);
        setSessionCookie(req, res, { id: sid, expires });
      }
    } else if (row) {
      db.prepare('DELETE FROM sessions WHERE id = ?').run(sid);
    }
  }
  next();
}

function requireLogin(req, res, next) {
  if (!req.user) return res.redirect('/login');
  next();
}

function requireHR(req, res, next) {
  if (!req.user) return res.redirect('/login');
  if (!req.user.isHR) return res.status(403).send('Kein Zugriff – nur für HR.');
  next();
}

/** CSRF-Schutz: Origin-Prüfung für alle POSTs + Token für angemeldete Anfragen. */
function csrfProtect(req, res, next) {
  if (req.method !== 'POST') return next();
  // Formulare mit Datei-Upload: Prüfung erfolgt in der Route nach dem Upload-Parser (csrfAfterUpload)
  if (!req.csrfChecked && req.is('multipart/form-data')) return next();
  const origin = req.headers.origin;
  if (origin) {
    let host;
    try { host = new URL(origin).host; } catch { host = null; }
    if (host !== req.headers.host) return res.status(403).send('Ungültige Herkunft der Anfrage.');
  }
  if (req.user) {
    const token = String((req.body && req.body._csrf) || '');
    const a = Buffer.from(token);
    const b = Buffer.from(req.csrf);
    if (a.length !== b.length || !crypto.timingSafeEqual(a, b)) {
      return res.status(403).send('Sitzung abgelaufen – bitte Seite neu laden und erneut versuchen.');
    }
  }
  next();
}

function csrfAfterUpload(req, res, next) {
  req.csrfChecked = true;
  return csrfProtect(req, res, next);
}

// ---------- einfacher Schutz gegen Passwort-Raten ----------
const attempts = new Map();
const WINDOW_MS = 15 * 60 * 1000;
const MAX_ATTEMPTS = 10;

function loginBlocked(key) {
  const a = attempts.get(key);
  if (!a) return false;
  if (Date.now() - a.first > WINDOW_MS) { attempts.delete(key); return false; }
  return a.count >= MAX_ATTEMPTS;
}
function loginFailed(key) {
  const a = attempts.get(key);
  if (!a || Date.now() - a.first > WINDOW_MS) attempts.set(key, { count: 1, first: Date.now() });
  else a.count++;
}
function loginSucceeded(key) { attempts.delete(key); }

// abgelaufene Sessions regelmäßig aufräumen
setInterval(() => db.prepare('DELETE FROM sessions WHERE expires_at < ?').run(Date.now()), 3600e3).unref();

module.exports = {
  hashPassword, verifyPassword, passwordProblem,
  createSession, setSessionCookie, destroySession,
  loadUser, requireLogin, requireHR, csrfProtect, csrfAfterUpload,
  loginBlocked, loginFailed, loginSucceeded,
};
