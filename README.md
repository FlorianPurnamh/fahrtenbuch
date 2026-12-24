# Fahrtenbuch

Webapp (optimiert fürs Handy) zum Erfassen dienstlicher Fahrten – mit eigenem Login pro Mitarbeiter und HR-Bereich inkl. Excel-Export.

## Funktionen

**Mitarbeiter**
- Anmeldung mit E-Mail + Passwort, jeder sieht nur seine eigenen Fahrten
- Fahrt erfassen: Datum, Von, Nach, Grund, km, Maut, Parken, Sonstiges (+ Beschreibung)
- Vorschläge aus bereits genutzten Orten, Von/Nach-Tauschknopf (⇅) für Rückfahrten
- Monatsübersicht mit Summen, Fahrten bearbeiten/löschen
- Passwort selbst ändern
- Als App auf den Homescreen legbar (Teilen → „Zum Home-Bildschirm“)

**HR / Administrator**
- Alle Fahrten filtern (Zeitraum, Mitarbeiter) mit Schnellauswahl „Dieser Monat / Letzter Monat / Jahr“
- **Excel-Export** (.xlsx) mit zwei Blättern:
  - *Fahrten*: jede Fahrt eine Zeile, Autofilter, Summenzeile (berücksichtigt Filter)
  - *Zusammenfassung*: Summen pro Mitarbeiter
- Mitarbeiter anlegen, bearbeiten, Passwort zurücksetzen, deaktivieren, HR-Rechte vergeben
- Kilometerpauschale einstellen (Standard 0,30 €/km)

## Start

Voraussetzung: Node.js ≥ 20

```bash
npm install
npm start
```

Dann http://localhost:3000 öffnen. Beim ersten Aufruf wird der **erste HR-Account** angelegt (Ersteinrichtung) – das also direkt nach dem Deployment selbst erledigen.

### Mit Docker

```bash
docker compose up -d --build
```

Die Datenbank liegt dann in `./data/fahrtenbuch.db`.

## Konfiguration (Umgebungsvariablen)

| Variable            | Bedeutung                                                                 | Standard   |
|---------------------|---------------------------------------------------------------------------|------------|
| `PORT`              | Port des Servers                                                          | `3000`     |
| `DATA_DIR`          | Ordner für die SQLite-Datenbank                                           | `./data`   |
| `REGISTRATION_CODE` | Wenn gesetzt, können sich Mitarbeiter mit diesem Firmencode selbst registrieren. Leer = nur HR legt Konten an. | leer |
| `TRUST_PROXY`       | `1` setzen, wenn die App hinter einem Reverse-Proxy läuft                 | aus        |
| `COOKIE_SECURE`     | `true` setzen, wenn die App per HTTPS erreichbar ist (empfohlen)          | aus        |
| `APP_NAME`          | Angezeigter Name                                                          | Fahrtenbuch|
| `TZ`                | Zeitzone (für „heute“ und Exportzeitpunkt)                                | Europe/Rome (Docker) |

## Betrieb

- **HTTPS ist Pflicht**, sobald die App aus dem Internet erreichbar ist (z. B. Caddy oder nginx davor, oder Hosting mit TLS). Dann `TRUST_PROXY=1` und `COOKIE_SECURE=true` setzen.
- **Backup**: Es gibt nur eine Datei – `data/fahrtenbuch.db` (plus ggf. `-wal`/`-shm`). Regelmäßig sichern, z. B. `sqlite3 data/fahrtenbuch.db ".backup backup.db"`.
- Hosting-Hinweis: Die App braucht einen dauerhaft laufenden Node-Prozess und einen beschreibbaren Ordner (z. B. eigener Server/VM, Docker-Host, Render/Railway/Fly.io mit Volume). Rein statisches bzw. „serverless“ Hosting passt nicht.

## Sicherheit

- Passwörter mit scrypt gehasht, Sessions per HttpOnly-Cookie (30 Tage, verlängert sich bei Nutzung)
- CSRF-Schutz (Token + Origin-Prüfung), Sperre nach 10 Fehlversuchen für 15 Minuten
- Mitarbeiter können nur eigene Fahrten sehen und ändern; HR-Bereich nur mit HR-Rolle
- Deaktivierte Mitarbeiter werden sofort abgemeldet, ihre Fahrten bleiben für den Export erhalten

## Aufbau

```
server.js        Routen (Login, Fahrten, HR)
src/db.js        SQLite-Schema & Einstellungen
src/auth.js      Passwörter, Sessions, CSRF
src/views.js     HTML-Seiten
src/export.js    Excel-Export
src/util.js      Formatierung & Validierung
public/          CSS, JS, App-Icon
```

## Auf Railway veröffentlichen

1. **New Project → Deploy from GitHub repo** (Repository mit diesem Code), alternativ lokal mit der Railway-CLI: `railway up` in diesem Ordner.
2. Im Dienst unter **Settings → Region**: **EU West (Amsterdam)** wählen.
3. **Volume hinzufügen** (Rechtsklick auf den Dienst → „Attach Volume“), Mount Path: **`/data`**.
4. Unter **Variables** eintragen: `TRUST_PROXY=1`, `COOKIE_SECURE=true` (optional `REGISTRATION_CODE`, `APP_NAME`).
5. **Settings → Networking → Generate Domain**.
6. Seite öffnen und **sofort den ersten HR-Account anlegen**.

`railway.json` setzt Dockerfile-Build, Health-Check (`/healthz`) und Neustart bei Fehlern.

## Sicherheit

- **Zwei-Faktor-Anmeldung (2FA):** Für HR-Konten Pflicht (Authenticator-App, z. B. Microsoft Authenticator). Bei der Einrichtung gibt es 8 Ersatzcodes für den Notfall.
- **Handy verloren:** Ein anderes HR-Konto setzt die 2FA unter *HR → Mitarbeiter → Bearbeiten* zurück.
- **Notfall, wenn kein HR-Konto mehr hineinkommt:** In Railway die Variable `MFA_RESET_EMAIL` auf die E-Mail des Kontos setzen. Nach dem Neustart ist die 2FA dieses Kontos zurückgesetzt. Danach die Variable **wieder löschen**.
- **Start-Passwörter:** Von HR vergebene Passwörter müssen bei der ersten Anmeldung durch ein eigenes ersetzt werden.
