'use strict';
const fs = require('fs');
const path = require('path');
const crypto = require('crypto');
const express = require('express');
const multer = require('multer');
const { ZipArchive } = require('archiver');
const { db, getKmRate, setSetting, receiptDir } = require('./src/db');
const auth = require('./src/auth');
const views = require('./src/views');
const { buildWorkbook } = require('./src/export');
const QRCode = require('qrcode');
const totp = require('./src/totp');
const {
  todayISO, isValidDate, isValidMonth, parseDecimal, monthBounds, shiftMonth, monthLabel,
} = require('./src/util');

const PORT = Number(process.env.PORT) || 3000;
const REGISTRATION_CODE = process.env.REGISTRATION_CODE || '';
const STORAGE_LIMIT_GB = parseFloat(process.env.STORAGE_LIMIT_GB) || 4; // Richtwert für die Anzeige (Railway Hobby: 5 GB Volume)

// ---------- Belege (Fotos) ----------
const MAX_RECEIPTS_PER_TRIP = 6;
const upload = multer({
  storage: multer.memoryStorage(),
  limits: { fileSize: 10 * 1024 * 1024, files: MAX_RECEIPTS_PER_TRIP, fields: 40 },
});
function uploadReceipts(req, res, next) {
  upload.array('belege', MAX_RECEIPTS_PER_TRIP)(req, res, (err) => {
    if (err) {
      const msg = err.code === 'LIMIT_FILE_SIZE' ? 'Ein Foto ist zu groß (max. 10 MB).'
        : err.code === 'LIMIT_FILE_COUNT' ? `Höchstens ${MAX_RECEIPTS_PER_TRIP} Belege pro Fahrt.`
        : 'Upload fehlgeschlagen.';
      return res.status(400).send(msg + ' Bitte zurückgehen und erneut versuchen.');
    }
    next();
  });
}
/** Erkennt das Bildformat an den ersten Bytes (nicht am Dateinamen). */
function imageType(buf) {
  if (buf.length > 3 && buf[0] === 0xff && buf[1] === 0xd8 && buf[2] === 0xff) return { mime: 'image/jpeg', ext: 'jpg' };
  if (buf.length > 8 && buf.slice(0, 8).equals(Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]))) return { mime: 'image/png', ext: 'png' };
  if (buf.length > 12 && buf.slice(0, 4).toString() === 'RIFF' && buf.slice(8, 12).toString() === 'WEBP') return { mime: 'image/webp', ext: 'webp' };
  if (buf.length > 12 && buf.slice(4, 8).toString() === 'ftyp' && /^(heic|heix|mif1|msf1|hevc)/.test(buf.slice(8, 12).toString())) return { mime: 'image/heic', ext: 'heic' };
  return null;
}
function checkReceiptFiles(files) {
  for (const f of files || []) if (!imageType(f.buffer)) return 'Belege bitte als Foto hochladen (JPG, PNG, WebP oder HEIC).';
  return null;
}
function saveReceipts(tripId, files) {
  const insert = db.prepare('INSERT INTO receipts (trip_id, file, mime, size) VALUES (?, ?, ?, ?)');
  for (const f of files || []) {
    const t = imageType(f.buffer);
    const name = `${tripId}-${crypto.randomBytes(8).toString('hex')}.${t.ext}`;
    fs.writeFileSync(path.join(receiptDir, name), f.buffer);
    insert.run(tripId, name, t.mime, f.size);
  }
}
function deleteReceiptFiles(rows) {
  for (const r of rows) fs.rm(path.join(receiptDir, path.basename(r.file)), { force: true }, () => {});
}
const receiptsOfTrip = (tripId) => db.prepare('SELECT id, file, mime, size FROM receipts WHERE trip_id = ? ORDER BY id').all(tripId);

const app = express();
app.disable('x-powered-by');
if (process.env.TRUST_PROXY) app.set('trust proxy', 1);

app.use((req, res, next) => {
  res.set({
    'X-Content-Type-Options': 'nosniff',
    'X-Frame-Options': 'DENY',
    'Referrer-Policy': 'same-origin',
    // Browser lädt nur Skripte, Styles, Bilder und Schriften von dieser App selbst
    'Content-Security-Policy': [
      "default-src 'self'", "script-src 'self'", "style-src 'self'", "img-src 'self' data: blob:",
      "font-src 'self'", "connect-src 'self'", "object-src 'none'", "base-uri 'none'",
      "form-action 'self'", "frame-ancestors 'none'",
    ].join('; '),
    'Cross-Origin-Opener-Policy': 'same-origin',
    'Cross-Origin-Resource-Policy': 'same-origin',
    'Permissions-Policy': 'geolocation=(), microphone=(), payment=(), usb=()',
  });
  // Nur noch verschlüsselt verbinden (HTTPS), ein Jahr lang
  if (process.env.COOKIE_SECURE === 'true') res.set('Strict-Transport-Security', 'max-age=31536000');
  next();
});
app.get('/healthz', (req, res) => res.type('text').send('ok'));
app.use(express.static(path.join(__dirname, 'public'), { maxAge: '1h' }));
app.use(express.urlencoded({ extended: false, limit: '50kb' }));
app.use(auth.loadUser);
app.use(auth.csrfProtect);
app.use(auth.requireOwnPassword);

// Notfall: 2FA eines Kontos zurücksetzen, falls Handy UND Ersatzcodes weg sind.
// In Railway die Variable MFA_RESET_EMAIL setzen, neu starten, danach wieder entfernen.
if (process.env.MFA_RESET_EMAIL) {
  const u = db.prepare('SELECT id FROM users WHERE email = ?').get(normEmail(process.env.MFA_RESET_EMAIL));
  if (u) {
    db.prepare('UPDATE users SET totp_secret = NULL, totp_pending = NULL WHERE id = ?').run(u.id);
    db.prepare('DELETE FROM backup_codes WHERE user_id = ?').run(u.id);
    db.prepare('DELETE FROM sessions WHERE user_id = ?').run(u.id);
    console.log('Zwei-Faktor-Anmeldung zurückgesetzt für Konto', u.id, '– Variable MFA_RESET_EMAIL jetzt wieder entfernen.');
  }
}

const userCount = () => db.prepare('SELECT COUNT(*) AS n FROM users').get().n;
const normEmail = (e) => String(e || '').trim().toLowerCase();
const clean = (s, max) => String(s || '').trim().replace(/\s+/g, ' ').slice(0, max);
const validEmail = (e) => /^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(e) && e.length <= 200;

// Erstes Konto: Weiterleitung zur Einrichtung
app.use((req, res, next) => {
  if (req.path === '/setup' || userCount() > 0) return next();
  res.redirect('/setup');
});

// ===================== Anmeldung =====================
app.get('/setup', (req, res) => {
  if (userCount() > 0) return res.redirect('/login');
  res.send(views.setupPage({}));
});

app.post('/setup', (req, res) => {
  if (userCount() > 0) return res.redirect('/login');
  const name = clean(req.body.name, 100);
  const email = normEmail(req.body.email);
  const password = String(req.body.password || '');
  const err = !name ? 'Bitte Namen angeben.' : !validEmail(email) ? 'Bitte gültige E-Mail angeben.' : auth.passwordProblem(password);
  if (err) return res.status(400).send(views.setupPage({ error: err, values: { name, email } }));
  const { lastInsertRowid } = db.prepare("INSERT INTO users (email, name, password_hash, role) VALUES (?, ?, ?, 'hr')")
    .run(email, name, auth.hashPassword(password));
  auth.setSessionCookie(req, res, auth.createSession(lastInsertRowid));
  res.redirect('/hr/users');
});

app.get('/login', (req, res) => {
  if (req.user) return res.redirect('/');
  res.send(views.loginPage({ registration: !!REGISTRATION_CODE }));
});

app.post('/login', (req, res) => {
  const email = normEmail(req.body.email);
  const password = String(req.body.password || '');
  const key = `${req.ip}|${email}`;
  const fail = (msg, status = 401) => res.status(status).send(views.loginPage({ error: msg, email, registration: !!REGISTRATION_CODE }));

  const acct = `konto|${email}`; // zusätzlich pro Konto – auch bei wechselnden IP-Adressen
  if (auth.loginBlocked(key) || auth.loginBlocked(acct, 20)) return fail('Zu viele Fehlversuche. Bitte in 15 Minuten erneut versuchen.', 429);
  const user = db.prepare('SELECT * FROM users WHERE email = ?').get(email);
  if (!user || !auth.verifyPassword(password, user.password_hash)) {
    auth.loginFailed(key); auth.loginFailed(acct);
    return fail('E-Mail oder Passwort ist falsch.');
  }
  if (!user.active) return fail('Dieses Konto ist deaktiviert. Bitte bei HR melden.', 403);
  auth.loginSucceeded(key);
  if (user.totp_secret) {
    auth.startMfa(req, res, user.id);
    return res.redirect('/login/code');
  }
  auth.setSessionCookie(req, res, auth.createSession(user.id));
  res.redirect('/');
});

// Zweiter Schritt: 6-stelliger Code aus der App (oder ein Ersatzcode)
app.get('/login/code', (req, res) => {
  if (!auth.readMfa(req)) return res.redirect('/login');
  res.send(views.mfaCodePage({}));
});

app.post('/login/code', (req, res) => {
  const ch = auth.readMfa(req);
  if (!ch) return res.status(400).send(views.loginPage({ error: 'Die Zeit ist abgelaufen. Bitte erneut anmelden.', registration: !!REGISTRATION_CODE }));
  const acct = `konto|${ch.email}`;
  const input = String(req.body.code || '').trim();
  let ok = false;
  const step = totp.verify(ch.totp_secret, input, ch.totp_last_step);
  if (step) {
    db.prepare('UPDATE users SET totp_last_step = ? WHERE id = ?').run(step, ch.user_id);
    ok = true;
  } else if (totp.normBackup(input).length === 10) {
    const r = db.prepare('UPDATE backup_codes SET used_at = datetime(\'now\') WHERE user_id = ? AND code_hash = ? AND used_at IS NULL')
      .run(ch.user_id, totp.hashBackup(input));
    ok = r.changes === 1;
  }
  if (!ok) {
    auth.loginFailed(acct);
    const attempts = ch.attempts + 1;
    if (attempts >= 5 || auth.loginBlocked(acct, 20)) {
      auth.endMfa(res, ch.id);
      return res.status(429).send(views.loginPage({ error: 'Zu viele falsche Codes. Bitte erneut anmelden.', registration: !!REGISTRATION_CODE }));
    }
    db.prepare('UPDATE mfa_challenges SET attempts = ? WHERE id = ?').run(attempts, ch.id);
    return res.status(401).send(views.mfaCodePage({ error: 'Der Code stimmt nicht. Bitte den aktuellen Code aus der App eingeben.' }));
  }
  auth.endMfa(res, ch.id);
  auth.loginSucceeded(acct);
  auth.setSessionCookie(req, res, auth.createSession(ch.user_id));
  res.redirect('/');
});

app.post('/logout', (req, res) => {
  auth.destroySession(req, res);
  res.redirect('/login');
});

app.get('/register', (req, res) => {
  if (!REGISTRATION_CODE) return res.redirect('/login');
  res.send(views.registerPage({}));
});

app.post('/register', (req, res) => {
  if (!REGISTRATION_CODE) return res.redirect('/login');
  const name = clean(req.body.name, 100);
  const email = normEmail(req.body.email);
  const password = String(req.body.password || '');
  const code = String(req.body.code || '').trim();
  const key = `${req.ip}|register`;
  const fail = (msg, status = 400) => res.status(status).send(views.registerPage({ error: msg, values: { name, email, code } }));

  if (auth.loginBlocked(key)) return fail('Zu viele Fehlversuche. Bitte später erneut versuchen.', 429);
  if (code !== REGISTRATION_CODE) { auth.loginFailed(key); return fail('Der Firmencode ist falsch.'); }
  const err = !name ? 'Bitte Namen angeben.' : !validEmail(email) ? 'Bitte gültige E-Mail angeben.' : auth.passwordProblem(password);
  if (err) return fail(err);
  if (db.prepare('SELECT 1 FROM users WHERE email = ?').get(email)) return fail('Für diese E-Mail gibt es bereits ein Konto.');
  const { lastInsertRowid } = db.prepare('INSERT INTO users (email, name, password_hash) VALUES (?, ?, ?)')
    .run(email, name, auth.hashPassword(password));
  auth.setSessionCookie(req, res, auth.createSession(lastInsertRowid));
  res.redirect('/');
});

// ===================== Mitarbeiter: Fahrten =====================
const TOTALS_SQL = `COUNT(*) AS count, COALESCE(SUM(km),0) AS km, COALESCE(SUM(toll_cents),0) AS toll,
  COALESCE(SUM(parking_cents),0) AS parking, COALESCE(SUM(other_cents),0) AS other,
  COALESCE(SUM(ROUND(km * km_rate * 100)),0) AS km_cents, MIN(km_rate) AS rate_min, MAX(km_rate) AS rate_max`;

// Abgerechnete Monate: Fahrten darin können nicht mehr angelegt, geändert oder gelöscht werden
const lockedMonth = (date) => db.prepare('SELECT * FROM locked_months WHERE month = ?').get(String(date).slice(0, 7));
const lockedMsg = (date) => `${monthLabel(date.slice(0, 7))} ist bereits abgerechnet und gesperrt. Falls etwas geändert werden muss, bitte bei HR melden.`;

app.get('/', auth.requireLogin, (req, res) => {
  const current = todayISO().slice(0, 7);
  let month = isValidMonth(req.query.month) ? req.query.month : current;
  if (month > current) month = current;
  const { from, to } = monthBounds(month);
  const trips = db.prepare(`SELECT t.*, (SELECT COUNT(*) FROM receipts r WHERE r.trip_id = t.id) AS receipt_count
    FROM trips t WHERE t.user_id = ? AND t.date BETWEEN ? AND ? ORDER BY t.date DESC, t.id DESC`)
    .all(req.user.id, from, to);
  const totals = db.prepare(`SELECT ${TOTALS_SQL} FROM trips WHERE user_id = ? AND date BETWEEN ? AND ?`).get(req.user.id, from, to);
  res.send(views.tripsPage({ user: req.user, month, trips, totals, rate: getKmRate(), locked: !!lockedMonth(month), msg: req.query.ok }));
});

function recentLocations(userId) {
  return db.prepare(`
    SELECT place FROM (
      SELECT start_place AS place, MAX(id) AS last FROM trips WHERE user_id = ? GROUP BY start_place
      UNION ALL
      SELECT destination AS place, MAX(id) AS last FROM trips WHERE user_id = ? GROUP BY destination
    ) GROUP BY place ORDER BY MAX(last) DESC LIMIT 30`).all(userId, userId).map((r) => r.place);
}

/** Liest und prüft das Formular. Gibt { trip } oder { error, values } zurück. */
function parseTripForm(body) {
  const values = {
    date: String(body.date || ''),
    start_place: clean(body.start_place, 200),
    destination: clean(body.destination, 200),
    reason: clean(body.reason, 500),
    other_note: clean(body.other_note, 200),
    kmInput: String(body.km || '').trim(),
    tollInput: String(body.toll || '').trim(),
    parkingInput: String(body.parking || '').trim(),
    otherInput: String(body.other || '').trim(),
    round_trip: body.round_trip === '1',
  };
  const km = parseDecimal(values.kmInput);
  const toll = parseDecimal(values.tollInput);
  const parking = parseDecimal(values.parkingInput);
  const other = parseDecimal(values.otherInput);

  let error = null;
  if (!isValidDate(values.date)) error = 'Bitte ein gültiges Datum angeben.';
  else if (values.date > todayISO()) error = 'Das Datum darf nicht in der Zukunft liegen.';
  else if (!values.start_place || !values.destination) error = 'Bitte Start und Ziel angeben.';
  else if (!values.reason) error = 'Bitte den Grund der Fahrt angeben.';
  else if (!Number.isFinite(km) || km <= 0 || km > 5000) error = 'Bitte gültige Kilometer angeben (z. B. 42 oder 42,5).';
  else if (![toll, parking, other].every((v) => Number.isFinite(v) && v >= 0 && v <= 10000)) error = 'Bitte gültige Beträge für die Zusatzkosten angeben (z. B. 4,50).';
  else if (other > 0 && !values.other_note) error = 'Bitte angeben, wofür die sonstigen Kosten angefallen sind.';
  if (error) return { error, values };

  return {
    trip: {
      date: values.date,
      start_place: values.start_place,
      destination: values.destination,
      reason: values.reason,
      // Bei Hin- und Rückfahrt wird die einfache Strecke eingegeben und verdoppelt gespeichert
      km: Math.round(km * 10) / 10 * (values.round_trip ? 2 : 1),
      round_trip: values.round_trip ? 1 : 0,
      toll_cents: Math.round(toll * 100),
      parking_cents: Math.round(parking * 100),
      other_cents: Math.round(other * 100),
      other_note: other > 0 ? values.other_note : '',
    },
  };
}

app.get('/trips/new', auth.requireLogin, (req, res) => {
  res.send(views.tripFormPage({ user: req.user, csrf: req.csrf, locations: recentLocations(req.user.id) }));
});

app.post('/trips', auth.requireLogin, uploadReceipts, auth.csrfAfterUpload, (req, res) => {
  const parsed = parseTripForm(req.body);
  const { trip, values } = parsed;
  let error = parsed.error || checkReceiptFiles(req.files);
  if (!error && lockedMonth(trip.date)) error = lockedMsg(trip.date);
  if (error && req.files && req.files.length) error += ' Bitte die Belege erneut auswählen.';
  if (error) {
    return res.status(400).send(views.tripFormPage({ user: req.user, csrf: req.csrf, trip: values, error, locations: recentLocations(req.user.id) }));
  }
  const { lastInsertRowid } = db.prepare(`INSERT INTO trips (user_id, date, start_place, destination, reason, km, round_trip, toll_cents, parking_cents, other_cents, other_note, km_rate)
    VALUES (@user_id, @date, @start_place, @destination, @reason, @km, @round_trip, @toll_cents, @parking_cents, @other_cents, @other_note, @km_rate)`)
    .run({ ...trip, user_id: req.user.id, km_rate: getKmRate() });
  saveReceipts(lastInsertRowid, req.files);
  res.redirect(`/?month=${trip.date.slice(0, 7)}&ok=saved`);
});

const ownTrip = (req) => db.prepare('SELECT * FROM trips WHERE id = ? AND user_id = ?').get(Number(req.params.id), req.user.id);

app.get('/trips/:id/edit', auth.requireLogin, (req, res) => {
  const trip = ownTrip(req);
  if (!trip) return res.status(404).send('Fahrt nicht gefunden.');
  res.send(views.tripFormPage({ user: req.user, csrf: req.csrf, trip, isEdit: true, locked: !!lockedMonth(trip.date), locations: recentLocations(req.user.id), receipts: receiptsOfTrip(trip.id) }));
});

app.post('/trips/:id', auth.requireLogin, uploadReceipts, auth.csrfAfterUpload, (req, res) => {
  const existing = ownTrip(req);
  if (!existing) return res.status(404).send('Fahrt nicht gefunden.');
  if (lockedMonth(existing.date)) return res.redirect(`/trips/${existing.id}/edit`);
  const parsed = parseTripForm(req.body);
  const { trip, values } = parsed;
  const current = receiptsOfTrip(existing.id);
  const removeIds = new Set([].concat(req.body.remove_receipt || []).map(Number));
  const remaining = current.filter((r) => !removeIds.has(r.id)).length;
  let error = parsed.error || checkReceiptFiles(req.files);
  if (!error && remaining + (req.files || []).length > MAX_RECEIPTS_PER_TRIP) error = `Höchstens ${MAX_RECEIPTS_PER_TRIP} Belege pro Fahrt.`;
  if (!error && lockedMonth(trip.date)) error = lockedMsg(trip.date);
  if (error && req.files && req.files.length) error += ' Bitte die Belege erneut auswählen.';
  if (error) {
    return res.status(400).send(views.tripFormPage({
      user: req.user, csrf: req.csrf, trip: { ...values, id: existing.id }, error, isEdit: true,
      locations: recentLocations(req.user.id), receipts: current,
    }));
  }
  db.prepare(`UPDATE trips SET date=@date, start_place=@start_place, destination=@destination, reason=@reason, km=@km, round_trip=@round_trip,
    toll_cents=@toll_cents, parking_cents=@parking_cents, other_cents=@other_cents, other_note=@other_note, updated_at=datetime('now')
    WHERE id=@id AND user_id=@user_id`).run({ ...trip, id: existing.id, user_id: req.user.id });
  const toRemove = current.filter((r) => removeIds.has(r.id));
  if (toRemove.length) {
    db.prepare(`DELETE FROM receipts WHERE trip_id = ? AND id IN (${toRemove.map(() => '?').join(',')})`).run(existing.id, ...toRemove.map((r) => r.id));
    deleteReceiptFiles(toRemove);
  }
  saveReceipts(existing.id, req.files);
  res.redirect(`/?month=${trip.date.slice(0, 7)}&ok=updated`);
});

app.post('/trips/:id/delete', auth.requireLogin, (req, res) => {
  const existing = ownTrip(req);
  if (!existing) return res.status(404).send('Fahrt nicht gefunden.');
  if (lockedMonth(existing.date)) return res.redirect(`/trips/${existing.id}/edit`);
  const files = receiptsOfTrip(existing.id);
  db.prepare('DELETE FROM trips WHERE id = ? AND user_id = ?').run(existing.id, req.user.id);
  deleteReceiptFiles(files);
  res.redirect(`/?month=${existing.date.slice(0, 7)}&ok=deleted`);
});

// Beleg anzeigen: nur für die eigene Fahrt oder HR
app.get('/belege/:id', auth.requireLogin, (req, res) => {
  const r = db.prepare('SELECT r.*, t.user_id FROM receipts r JOIN trips t ON t.id = r.trip_id WHERE r.id = ?').get(Number(req.params.id));
  if (!r || (r.user_id !== req.user.id && !req.user.isHR)) return res.status(404).send('Beleg nicht gefunden.');
  res.set({ 'Content-Type': r.mime, 'Cache-Control': 'private, max-age=3600', 'Content-Disposition': `inline; filename="beleg-${r.id}.${r.file.split('.').pop()}"` });
  res.sendFile(path.join(receiptDir, path.basename(r.file)));
});

// ===================== Konto =====================
app.get('/account', auth.requireLogin, (req, res) => {
  res.send(views.accountPage({ user: req.user, csrf: req.csrf, msg: req.query.ok }));
});

app.post('/account/password', auth.requireLogin, (req, res) => {
  const row = db.prepare('SELECT password_hash FROM users WHERE id = ?').get(req.user.id);
  const fail = (error) => res.status(400).send(views.accountPage({ user: req.user, csrf: req.csrf, error }));
  if (!auth.verifyPassword(String(req.body.current || ''), row.password_hash)) return fail('Das aktuelle Passwort ist falsch.');
  const problem = auth.passwordProblem(req.body.password);
  if (problem) return fail(problem);
  db.prepare('UPDATE users SET password_hash = ? WHERE id = ?').run(auth.hashPassword(req.body.password), req.user.id);
  // andere Geräte abmelden
  db.prepare('DELETE FROM sessions WHERE user_id = ? AND id != ?').run(req.user.id, req.sessionId);
  res.redirect('/account?ok=pw');
});

// Pflicht nach Start-Passwort von HR
app.get('/account/new-password', auth.requireLogin, (req, res) => {
  if (!req.user.mustChangePw) return res.redirect('/');
  res.send(views.newPasswordPage({ user: req.user, csrf: req.csrf }));
});

app.post('/account/new-password', auth.requireLogin, (req, res) => {
  if (!req.user.mustChangePw) return res.redirect('/');
  const fail = (error) => res.status(400).send(views.newPasswordPage({ user: req.user, csrf: req.csrf, error }));
  const pw = String(req.body.password || '');
  const problem = auth.passwordProblem(pw);
  if (problem) return fail(problem);
  if (pw !== String(req.body.password2 || '')) return fail('Die beiden Passwörter stimmen nicht überein.');
  const row = db.prepare('SELECT password_hash FROM users WHERE id = ?').get(req.user.id);
  if (auth.verifyPassword(pw, row.password_hash)) return fail('Bitte ein anderes Passwort als das Start-Passwort wählen.');
  db.prepare('UPDATE users SET password_hash = ?, must_change_pw = 0 WHERE id = ?').run(auth.hashPassword(pw), req.user.id);
  db.prepare('DELETE FROM sessions WHERE user_id = ? AND id != ?').run(req.user.id, req.sessionId);
  res.redirect(req.user.isHR ? '/hr' : '/?ok=pwset');
});

// Zwei-Faktor-Anmeldung einrichten / verwalten
const ISSUER = 'Purnamh Fahrtenbuch';
function newBackupCodes(userId) {
  const codes = totp.generateBackupCodes();
  db.transaction(() => {
    db.prepare('DELETE FROM backup_codes WHERE user_id = ?').run(userId);
    const ins = db.prepare('INSERT INTO backup_codes (user_id, code_hash) VALUES (?, ?)');
    for (const c of codes) ins.run(userId, totp.hashBackup(c));
  })();
  return codes;
}

async function renderMfaSetup(req, res, error) {
  let { totp_pending: secret } = db.prepare('SELECT totp_pending FROM users WHERE id = ?').get(req.user.id);
  if (!secret) {
    secret = totp.generateSecret();
    db.prepare('UPDATE users SET totp_pending = ? WHERE id = ?').run(secret, req.user.id);
  }
  const qr = await QRCode.toString(totp.otpauthUrl(secret, req.user.email, ISSUER), { type: 'svg', margin: 1, errorCorrectionLevel: 'M' });
  res.status(error ? 400 : 200).send(views.mfaSetupPage({ user: req.user, csrf: req.csrf, qr, secret, error, required: req.user.isHR }));
}

app.get('/account/2fa', auth.requireLogin, async (req, res, next) => {
  try {
    if (req.user.hasMfa) {
      const left = db.prepare('SELECT COUNT(*) AS n FROM backup_codes WHERE user_id = ? AND used_at IS NULL').get(req.user.id).n;
      return res.send(views.mfaStatusPage({ user: req.user, csrf: req.csrf, left, msg: req.query.ok }));
    }
    await renderMfaSetup(req, res);
  } catch (e) { next(e); }
});

app.post('/account/2fa', auth.requireLogin, async (req, res, next) => {
  try {
    if (req.user.hasMfa) return res.redirect('/account/2fa');
    const { totp_pending: secret } = db.prepare('SELECT totp_pending FROM users WHERE id = ?').get(req.user.id);
    const step = secret && totp.verify(secret, req.body.code, 0);
    if (!step) return renderMfaSetup(req, res, 'Der Code stimmt nicht. Bitte den aktuell angezeigten 6-stelligen Code eingeben.');
    db.prepare('UPDATE users SET totp_secret = ?, totp_pending = NULL, totp_last_step = ? WHERE id = ?').run(secret, step, req.user.id);
    db.prepare('DELETE FROM sessions WHERE user_id = ? AND id != ?').run(req.user.id, req.sessionId);
    res.send(views.backupCodesPage({ user: req.user, codes: newBackupCodes(req.user.id), first: true }));
  } catch (e) { next(e); }
});

// Neue Ersatzcodes oder neues Handy – beides nur mit Passwort
app.post('/account/2fa/:action(codes|reset)', auth.requireLogin, (req, res) => {
  if (!req.user.hasMfa) return res.redirect('/account/2fa');
  const row = db.prepare('SELECT password_hash FROM users WHERE id = ?').get(req.user.id);
  if (!auth.verifyPassword(String(req.body.password || ''), row.password_hash)) {
    const left = db.prepare('SELECT COUNT(*) AS n FROM backup_codes WHERE user_id = ? AND used_at IS NULL').get(req.user.id).n;
    return res.status(400).send(views.mfaStatusPage({ user: req.user, csrf: req.csrf, left, error: 'Das Passwort ist falsch.' }));
  }
  if (req.params.action === 'codes') return res.send(views.backupCodesPage({ user: req.user, codes: newBackupCodes(req.user.id) }));
  db.prepare('UPDATE users SET totp_secret = NULL, totp_pending = NULL WHERE id = ?').run(req.user.id);
  db.prepare('DELETE FROM backup_codes WHERE user_id = ?').run(req.user.id);
  res.redirect('/account/2fa');
});

// ===================== HR =====================
function hrFilters(query) {
  const today = todayISO();
  const thisMonth = today.slice(0, 7);
  const lastMonth = shiftMonth(thisMonth, -1);
  const year = today.slice(0, 4);
  const def = monthBounds(thisMonth);
  let from = isValidDate(query.from) ? query.from : def.from;
  let to = isValidDate(query.to) ? query.to : def.to;
  if (from > to) [from, to] = [to, from];
  const userId = /^\d+$/.test(String(query.user || '')) ? Number(query.user) : null;
  const presets = [
    { label: 'Dieser Monat', ...monthBounds(thisMonth) },
    { label: 'Letzter Monat', ...monthBounds(lastMonth) },
    { label: `Jahr ${year}`, from: `${year}-01-01`, to: `${year}-12-31` },
  ];
  return { from, to, userId, presets };
}

function hrQuery(filters, limit) {
  const where = ['t.date BETWEEN ? AND ?'];
  const params = [filters.from, filters.to];
  if (filters.userId) { where.push('t.user_id = ?'); params.push(filters.userId); }
  const sql = `SELECT t.*, u.name AS user_name, u.email AS user_email
    FROM trips t JOIN users u ON u.id = t.user_id
    WHERE ${where.join(' AND ')} ORDER BY t.date ASC, u.name COLLATE NOCASE ASC, t.id ASC${limit ? ` LIMIT ${Number(limit)}` : ''}`;
  const totals = db.prepare(`SELECT ${TOTALS_SQL} FROM trips t WHERE ${where.join(' AND ')}`).get(...params);
  const trips = db.prepare(sql).all(...params);
  const ids = db.prepare(`SELECT r.trip_id, r.id FROM receipts r JOIN trips t ON t.id = r.trip_id WHERE ${where.join(' AND ')} ORDER BY r.id`).all(...params);
  const byTrip = new Map();
  for (const x of ids) { if (!byTrip.has(x.trip_id)) byTrip.set(x.trip_id, []); byTrip.get(x.trip_id).push(x.id); }
  for (const t of trips) t.receipt_ids = byTrip.get(t.id) || [];
  return { trips, totals };
}

const allUsers = () => db.prepare(`SELECT u.*, (SELECT COUNT(*) FROM trips t WHERE t.user_id = u.id) AS trip_count
  FROM users u ORDER BY u.active DESC, u.name COLLATE NOCASE`).all();

app.get('/hr', auth.requireHR, (req, res) => {
  const filters = hrFilters(req.query);
  const LIMIT = 500;
  const { trips, totals } = hrQuery(filters, LIMIT);
  res.send(views.hrTripsPage({
    user: req.user, filters, users: allUsers(), trips, totals, rate: getKmRate(), limited: totals.count > LIMIT,
    lockedMonths: new Set(db.prepare('SELECT month FROM locked_months').all().map((r) => r.month)),
  }));
});

app.get('/hr/export.xlsx', auth.requireHR, async (req, res, next) => {
  try {
    const filters = hrFilters(req.query);
    const { trips } = hrQuery(filters);
    const buf = await buildWorkbook({ trips, from: filters.from, to: filters.to });
    let suffix = '';
    if (filters.userId) {
      const u = db.prepare('SELECT name FROM users WHERE id = ?').get(filters.userId);
      if (u) suffix = '_' + u.name.replace(/[^A-Za-z0-9ÄÖÜäöüß-]+/g, '-');
    }
    const filename = `Fahrten_${filters.from}_bis_${filters.to}${suffix}.xlsx`;
    res.set({
      'Content-Type': 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet',
      'Content-Disposition': `attachment; filename="${filename.replace(/[^\x20-\x7e]/g, '_')}"; filename*=UTF-8''${encodeURIComponent(filename)}`,
      'Cache-Control': 'no-store',
    });
    res.send(Buffer.from(buf));
  } catch (e) { next(e); }
});

app.get('/hr/belege.zip', auth.requireHR, (req, res, next) => {
  const filters = hrFilters(req.query);
  const { trips } = hrQuery(filters);
  const rows = db.prepare(`SELECT r.id, r.file, r.trip_id FROM receipts r WHERE r.trip_id IN (${trips.map(() => '?').join(',') || 'NULL'}) ORDER BY r.id`)
    .all(...trips.map((t) => t.id));
  if (!rows.length) return res.status(404).send('Keine Belege im gewählten Zeitraum.');
  const tripById = new Map(trips.map((t) => [t.id, t]));
  const safe = (s) => s.replace(/[^A-Za-z0-9ÄÖÜäöüß-]+/g, '-').replace(/^-|-$/g, '');
  res.set({
    'Content-Type': 'application/zip',
    'Content-Disposition': `attachment; filename="Belege_${filters.from}_bis_${filters.to}.zip"`,
    'Cache-Control': 'no-store',
  });
  const zip = new ZipArchive({ zlib: { level: 0 } }); // Fotos sind schon komprimiert
  zip.on('error', next);
  zip.pipe(res);
  const counter = new Map();
  for (const r of rows) {
    const t = tripById.get(r.trip_id);
    const n = (counter.get(t.id) || 0) + 1; counter.set(t.id, n);
    // Dateiname: Datum_Mitarbeiter_Fahrt-Nr_Beleg-Nr – passt zur Spalte "Fahrt-Nr." im Excel
    zip.file(path.join(receiptDir, path.basename(r.file)), { name: `${t.date}_${safe(t.user_name)}_Fahrt-${t.id}_Beleg-${n}.${r.file.split('.').pop()}` });
  }
  zip.finalize();
});

// ---------- HR: Monatsabschluss ----------
app.get('/hr/months', auth.requireHR, (req, res) => {
  const current = todayISO().slice(0, 7);
  const first = db.prepare('SELECT MIN(date) AS d FROM trips').get().d;
  let start = first ? first.slice(0, 7) : current;
  if (start < shiftMonth(current, -23)) start = shiftMonth(current, -23);
  if (start > current) start = current;
  const stats = new Map(db.prepare(`SELECT substr(date, 1, 7) AS month, ${TOTALS_SQL} FROM trips GROUP BY month`).all().map((r) => [r.month, r]));
  const locks = new Map(db.prepare('SELECT * FROM locked_months').all().map((r) => [r.month, r]));
  const months = [];
  for (let m = current; m >= start; m = shiftMonth(m, -1)) {
    months.push({ month: m, stats: stats.get(m) || { count: 0, km: 0, toll: 0, parking: 0, other: 0, km_cents: 0 }, lock: locks.get(m) || null });
  }
  res.send(views.hrMonthsPage({ user: req.user, csrf: req.csrf, months, current, msg: req.query.ok }));
});

app.post('/hr/months/:month/:action(lock|unlock)', auth.requireHR, (req, res) => {
  const { month, action } = req.params;
  if (!isValidMonth(month) || month > todayISO().slice(0, 7)) return res.status(400).send('Ungültiger Monat.');
  if (action === 'lock') db.prepare('INSERT OR IGNORE INTO locked_months (month, locked_by) VALUES (?, ?)').run(month, req.user.name);
  else db.prepare('DELETE FROM locked_months WHERE month = ?').run(month);
  res.redirect(`/hr/months?ok=${action === 'lock' ? 'locked' : 'unlocked'}`);
});

app.get('/hr/users', auth.requireHR, (req, res) => {
  res.send(views.hrUsersPage({ user: req.user, csrf: req.csrf, users: allUsers(), msg: req.query.ok }));
});

app.post('/hr/users', auth.requireHR, (req, res) => {
  const name = clean(req.body.name, 100);
  const email = normEmail(req.body.email);
  const role = req.body.role === 'hr' ? 'hr' : 'employee';
  const password = String(req.body.password || '');
  let error = !name ? 'Bitte Namen angeben.' : !validEmail(email) ? 'Bitte gültige E-Mail angeben.' : auth.passwordProblem(password);
  if (!error && db.prepare('SELECT 1 FROM users WHERE email = ?').get(email)) error = 'Für diese E-Mail gibt es bereits ein Konto.';
  if (error) {
    return res.status(400).send(views.hrUsersPage({ user: req.user, csrf: req.csrf, users: allUsers(), error, values: { name, email, role } }));
  }
  db.prepare('INSERT INTO users (email, name, password_hash, role, must_change_pw) VALUES (?, ?, ?, ?, 1)').run(email, name, auth.hashPassword(password), role);
  res.redirect('/hr/users?ok=usercreated');
});

app.post('/hr/users/:id', auth.requireHR, (req, res) => {
  const target = db.prepare('SELECT * FROM users WHERE id = ?').get(Number(req.params.id));
  if (!target) return res.status(404).send('Mitarbeiter nicht gefunden.');
  const name = clean(req.body.name, 100);
  const email = normEmail(req.body.email);
  const role = req.body.role === 'hr' ? 'hr' : 'employee';
  const active = req.body.active === '0' ? 0 : 1;
  const password = String(req.body.password || '');
  const resetMfa = req.body.reset_mfa === '1' && !!target.totp_secret;
  const fail = (error) => res.status(400).send(views.hrUsersPage({ user: req.user, csrf: req.csrf, users: allUsers(), error }));

  if (!name) return fail('Bitte Namen angeben.');
  if (!validEmail(email)) return fail('Bitte gültige E-Mail angeben.');
  if (db.prepare('SELECT 1 FROM users WHERE email = ? AND id != ?').get(email, target.id)) return fail('Diese E-Mail wird bereits verwendet.');
  if (password && auth.passwordProblem(password)) return fail(auth.passwordProblem(password));
  if (target.id === req.user.id && (role !== 'hr' || !active)) return fail('Du kannst dir selbst nicht die HR-Rechte entziehen oder dich deaktivieren.');
  if (target.role === 'hr' && target.active && (role !== 'hr' || !active)) {
    const hrCount = db.prepare("SELECT COUNT(*) AS n FROM users WHERE role = 'hr' AND active = 1").get().n;
    if (hrCount <= 1) return fail('Es muss mindestens ein aktiver HR-Account bestehen bleiben.');
  }

  db.transaction(() => {
    db.prepare('UPDATE users SET name = ?, email = ?, role = ?, active = ? WHERE id = ?').run(name, email, role, active, target.id);
    // Von HR gesetztes Passwort = Start-Passwort: beim nächsten Login muss ein eigenes gewählt werden
    if (password) db.prepare('UPDATE users SET password_hash = ?, must_change_pw = ? WHERE id = ?').run(auth.hashPassword(password), target.id === req.user.id ? 0 : 1, target.id);
    if (resetMfa) {
      db.prepare('UPDATE users SET totp_secret = NULL, totp_pending = NULL WHERE id = ?').run(target.id);
      db.prepare('DELETE FROM backup_codes WHERE user_id = ?').run(target.id);
    }
    if (password || !active || resetMfa) db.prepare('DELETE FROM sessions WHERE user_id = ? AND id != ?').run(target.id, req.sessionId);
  })();
  res.redirect(`/hr/users?ok=${password ? 'pwreset' : resetMfa ? 'mfareset' : 'userupdated'}`);
});

app.get('/hr/settings', auth.requireHR, (req, res) => {
  res.send(views.hrSettingsPage({ user: req.user, csrf: req.csrf, rate: getKmRate(), msg: req.query.ok, registration: !!REGISTRATION_CODE, storage: storageInfo() }));
});

app.post('/hr/settings', auth.requireHR, (req, res) => {
  const rate = parseDecimal(req.body.km_rate);
  if (!Number.isFinite(rate) || rate < 0 || rate > 10) {
    return res.status(400).send(views.hrSettingsPage({
      user: req.user, csrf: req.csrf, rate: getKmRate(), error: 'Bitte gültige Pauschale angeben (z. B. 0,30).', registration: !!REGISTRATION_CODE, storage: storageInfo(),
    }));
  }
  setSetting('km_rate', rate.toFixed(2));
  res.redirect('/hr/settings?ok=settings');
});

function storageInfo() {
  const r = db.prepare('SELECT COUNT(*) AS count, COALESCE(SUM(size),0) AS bytes FROM receipts').get();
  return { ...r, limitBytes: STORAGE_LIMIT_GB * 1073741824 };
}

// ===================== Fehler =====================
app.use((req, res) => res.status(404).send('Seite nicht gefunden.'));
app.use((err, req, res, _next) => {
  console.error(err);
  res.status(500).send('Es ist ein Fehler aufgetreten.');
});

app.listen(PORT, () => console.log(`Fahrtenbuch läuft auf http://localhost:${PORT}`));
