'use strict';
const fs = require('fs');
const path = require('path');
const Database = require('better-sqlite3');

const dataDir = process.env.DATA_DIR || path.join(__dirname, '..', 'data');
fs.mkdirSync(dataDir, { recursive: true });

const db = new Database(path.join(dataDir, 'fahrtenbuch.db'));
db.pragma('journal_mode = WAL');
db.pragma('foreign_keys = ON');

db.exec(`
  CREATE TABLE IF NOT EXISTS users (
    id            INTEGER PRIMARY KEY AUTOINCREMENT,
    email         TEXT NOT NULL UNIQUE COLLATE NOCASE,
    name          TEXT NOT NULL,
    password_hash TEXT NOT NULL,
    role          TEXT NOT NULL DEFAULT 'employee' CHECK (role IN ('employee', 'hr')),
    active        INTEGER NOT NULL DEFAULT 1,
    created_at    TEXT NOT NULL DEFAULT (datetime('now'))
  );

  CREATE TABLE IF NOT EXISTS sessions (
    id         TEXT PRIMARY KEY,
    user_id    INTEGER NOT NULL REFERENCES users(id) ON DELETE CASCADE,
    csrf       TEXT NOT NULL,
    expires_at INTEGER NOT NULL
  );

  CREATE TABLE IF NOT EXISTS trips (
    id            INTEGER PRIMARY KEY AUTOINCREMENT,
    user_id       INTEGER NOT NULL REFERENCES users(id) ON DELETE CASCADE,
    date          TEXT NOT NULL,              -- YYYY-MM-DD
    start_place   TEXT NOT NULL,
    destination   TEXT NOT NULL,
    reason        TEXT NOT NULL,
    km            REAL NOT NULL,
    toll_cents    INTEGER NOT NULL DEFAULT 0,
    parking_cents INTEGER NOT NULL DEFAULT 0,
    other_cents   INTEGER NOT NULL DEFAULT 0,
    other_note    TEXT NOT NULL DEFAULT '',
    created_at    TEXT NOT NULL DEFAULT (datetime('now')),
    updated_at    TEXT NOT NULL DEFAULT (datetime('now'))
  );
  CREATE INDEX IF NOT EXISTS idx_trips_user_date ON trips(user_id, date);
  CREATE INDEX IF NOT EXISTS idx_trips_date ON trips(date);

  CREATE TABLE IF NOT EXISTS receipts (
    id         INTEGER PRIMARY KEY AUTOINCREMENT,
    trip_id    INTEGER NOT NULL REFERENCES trips(id) ON DELETE CASCADE,
    file       TEXT NOT NULL,             -- Dateiname im Ordner belege/
    mime       TEXT NOT NULL,
    size       INTEGER NOT NULL,
    created_at TEXT NOT NULL DEFAULT (datetime('now'))
  );
  CREATE INDEX IF NOT EXISTS idx_receipts_trip ON receipts(trip_id);

  CREATE TABLE IF NOT EXISTS settings (
    key   TEXT PRIMARY KEY,
    value TEXT NOT NULL
  );
  INSERT OR IGNORE INTO settings (key, value) VALUES ('km_rate', '0.30');
`);

// Migration: Hin- und Rückfahrt (km enthält immer die Gesamtstrecke)
if (!db.prepare('PRAGMA table_info(trips)').all().some((c) => c.name === 'round_trip')) {
  db.exec('ALTER TABLE trips ADD COLUMN round_trip INTEGER NOT NULL DEFAULT 0');
}

// Migration: Kilometersatz pro Fahrt (bleibt bei späteren Änderungen der Pauschale erhalten)
if (!db.prepare('PRAGMA table_info(trips)').all().some((c) => c.name === 'km_rate')) {
  db.exec('ALTER TABLE trips ADD COLUMN km_rate REAL');
  db.prepare('UPDATE trips SET km_rate = ?').run(getKmRate());
}

// Migration: Sicherheit – Pflicht-Passwortwechsel und Zwei-Faktor-Anmeldung
{
  const cols = db.prepare('PRAGMA table_info(users)').all().map((c) => c.name);
  if (!cols.includes('must_change_pw')) db.exec('ALTER TABLE users ADD COLUMN must_change_pw INTEGER NOT NULL DEFAULT 0');
  if (!cols.includes('totp_secret')) db.exec('ALTER TABLE users ADD COLUMN totp_secret TEXT');      // gesetzt = 2FA aktiv
  if (!cols.includes('totp_pending')) db.exec('ALTER TABLE users ADD COLUMN totp_pending TEXT');    // während der Einrichtung
  if (!cols.includes('totp_last_step')) db.exec('ALTER TABLE users ADD COLUMN totp_last_step INTEGER NOT NULL DEFAULT 0');
}
db.exec(`
  CREATE TABLE IF NOT EXISTS backup_codes (
    id        INTEGER PRIMARY KEY AUTOINCREMENT,
    user_id   INTEGER NOT NULL REFERENCES users(id) ON DELETE CASCADE,
    code_hash TEXT NOT NULL,
    used_at   TEXT
  );
  CREATE TABLE IF NOT EXISTS mfa_challenges (
    id         TEXT PRIMARY KEY,
    user_id    INTEGER NOT NULL REFERENCES users(id) ON DELETE CASCADE,
    expires_at INTEGER NOT NULL,
    attempts   INTEGER NOT NULL DEFAULT 0
  );
`);

// Abgerechnete (gesperrte) Monate, Format YYYY-MM
db.exec(`CREATE TABLE IF NOT EXISTS locked_months (
  month     TEXT PRIMARY KEY,
  locked_at TEXT NOT NULL DEFAULT (datetime('now')),
  locked_by TEXT NOT NULL DEFAULT ''
)`);

function getSetting(key) {
  const row = db.prepare('SELECT value FROM settings WHERE key = ?').get(key);
  return row ? row.value : null;
}

function setSetting(key, value) {
  db.prepare('INSERT INTO settings (key, value) VALUES (?, ?) ON CONFLICT(key) DO UPDATE SET value = excluded.value')
    .run(key, String(value));
}

function getKmRate() {
  const v = parseFloat(getSetting('km_rate'));
  return Number.isFinite(v) ? v : 0.3;
}

const receiptDir = path.join(dataDir, 'belege');
fs.mkdirSync(receiptDir, { recursive: true });

module.exports = { db, getSetting, setSetting, getKmRate, receiptDir };
