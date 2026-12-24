'use strict';
const {
  html, raw, fmtEur, fmtKm, fmtDate, monthLabel, shiftMonth, centsToInput, todayISO,
} = require('./util');

const APP_NAME = process.env.APP_NAME || 'Fahrtenbuch';

// Versionskennung für CSS/JS: ändert sich mit dem Dateiinhalt, damit Handys
// nach einem Update nicht die alte, zwischengespeicherte Datei verwenden.
const fs = require('fs');
const path = require('path');
const crypto = require('crypto');
const assetVersion = (file) => crypto.createHash('sha1')
  .update(fs.readFileSync(path.join(__dirname, '..', 'public', file))).digest('hex').slice(0, 10);
const CSS_URL = `/style.css?v=${assetVersion('style.css')}`;
const JS_URL = `/app.js?v=${assetVersion('app.js')}`;

// schlichte Strich-Symbole (SVG), passen sich der Textfarbe an
const ICONS = {
  list: '<path d="M8 6h13M8 12h13M8 18h13"/><circle cx="3.5" cy="6" r="1"/><circle cx="3.5" cy="12" r="1"/><circle cx="3.5" cy="18" r="1"/>',
  plus: '<path d="M12 5v14M5 12h14"/>',
  table: '<rect x="3" y="4" width="18" height="16" rx="2"/><path d="M3 10h18M9 10v10"/>',
  user: '<circle cx="12" cy="8" r="4"/><path d="M4 21c0-4 4-6 8-6s8 2 8 6"/>',
  swap: '<path d="M7 4v16M3 8l4-4 4 4M17 20V4M13 16l4 4 4-4"/>',
  left: '<path d="M15 5l-7 7 7 7"/>',
  right: '<path d="M9 5l7 7-7 7"/>',
  check: '<path d="M5 12l5 5 9-10"/>',
  alert: '<circle cx="12" cy="12" r="9"/><path d="M12 7v6M12 16.5v.5"/>',
  camera: '<path d="M4 8h3l2-3h6l2 3h3v11H4z"/><circle cx="12" cy="13" r="3.5"/>',
  clip: '<path d="M20 11.5l-8 8a5 5 0 01-7-7l8.5-8.5a3.3 3.3 0 014.7 4.7L9.7 17.2a1.7 1.7 0 01-2.4-2.4L15 7"/>',
  download: '<path d="M12 4v11M7 10l5 5 5-5M5 20h14"/>',
  shield: '<path d="M12 3l8 3v6c0 4.5-3.4 8.3-8 9-4.6-.7-8-4.5-8-9V6z"/><path d="M8.5 12l2.5 2.5 4.5-5"/>',
  lock: '<rect x="5" y="11" width="14" height="10" rx="2.5"/><path d="M8 11V8a4 4 0 018 0v3"/>',
  unlock: '<rect x="5" y="11" width="14" height="10" rx="2.5"/><path d="M8 11V8a4 4 0 017.7-1.5"/>',
};
const icon = (name) => raw(`<svg class="i" viewBox="0 0 24 24" aria-hidden="true">${ICONS[name]}</svg>`);

const MESSAGES = {
  saved: 'Fahrt gespeichert.',
  updated: 'Fahrt aktualisiert.',
  deleted: 'Fahrt gelöscht.',
  pw: 'Passwort geändert.',
  usercreated: 'Mitarbeiter angelegt.',
  userupdated: 'Mitarbeiter aktualisiert.',
  pwreset: 'Passwort zurückgesetzt.',
  settings: 'Einstellungen gespeichert.',
  locked: 'Monat abgeschlossen. Die Fahrten können jetzt nicht mehr geändert werden.',
  unlocked: 'Monat wieder geöffnet.',
  pwset: 'Dein neues Passwort ist gespeichert.',
  mfareset: 'Zwei-Faktor-Anmeldung zurückgesetzt. Die Person richtet sie bei der nächsten Anmeldung neu ein.',
};

// ---------- Grundgerüst ----------
function layout({ title, user, active, body, wide = false, page = '' }) {
  const nav = user ? html`
    <nav class="tabbar">
      <a href="/" class="${active === 'trips' ? 'on' : ''}">${icon('list')}Fahrten</a>
      <a href="/trips/new" class="add ${active === 'new' ? 'on' : ''}"><span class="plus">${icon('plus')}</span>Neu</a>
      ${user.isHR ? html`<a href="/hr" class="${active === 'hr' ? 'on' : ''}">${icon('table')}HR</a>` : ''}
      <a href="/account" class="${active === 'account' ? 'on' : ''}">${icon('user')}Konto</a>
    </nav>` : '';

  return html`<!DOCTYPE html>
<html lang="de">
<head>
  <meta charset="utf-8">
  <meta name="viewport" content="width=device-width, initial-scale=1, viewport-fit=cover">
  <meta name="theme-color" content="#ffffff">
  <meta name="apple-mobile-web-app-capable" content="yes">
  <meta name="apple-mobile-web-app-title" content="${APP_NAME}">
  <title>${title} · ${APP_NAME}</title>
  <link rel="manifest" href="/manifest.webmanifest">
  <link rel="icon" href="/icon-192.png" type="image/png">
  <link rel="apple-touch-icon" href="/apple-touch-icon.png">
  <link rel="stylesheet" href="${CSS_URL}">
  <script src="${JS_URL}" defer></script>
</head>
<body class="${user ? 'with-nav' : ''} ${wide ? 'wide' : ''} ${page}">
  ${user ? html`<header class="topbar"><a class="brand" href="/"><img src="/logo.png" alt="purnamh"><span>${APP_NAME}</span></a><span class="who">${user.name}</span></header>` : ''}
  <main>${body}</main>
  ${nav}
</body>
</html>`.toString();
}

const flash = (code) => (code && MESSAGES[code] ? html`<div class="flash ok" role="status">${icon('check')}<span>${MESSAGES[code]}</span></div>` : '');
const errorBox = (msg) => (msg ? html`<div class="flash err" role="alert">${icon('alert')}<span>${msg}</span></div>` : '');
const csrfField = (token) => html`<input type="hidden" name="_csrf" value="${token}">`;

// ---------- Anmeldung ----------
function loginPage({ error, email = '', registration }) {
  return layout({
    title: 'Anmelden',
    body: html`
      <div class="auth">
        <img class="logo" src="/logo.png" alt="purnamh società benefit">
        <h1>${APP_NAME}</h1>
        <p class="lead">Melde dich mit deinem Mitarbeiter-Konto an.</p>
        ${errorBox(error)}
        <form method="post" action="/login" class="form">
          <label>E-Mail
            <input type="email" name="email" value="${email}" autocomplete="username" required autofocus>
          </label>
          <label>Passwort
            <input type="password" name="password" autocomplete="current-password" required>
          </label>
          <button class="btn primary block">Anmelden</button>
        </form>
        ${registration ? html`<p class="center"><a href="/register">Noch kein Konto? Registrieren</a></p>` : html`<p class="muted small">Noch kein Konto? Bitte bei HR melden.</p>`}
      </div>`,
  });
}

function setupPage({ error, values = {} }) {
  return layout({
    title: 'Einrichtung',
    body: html`
      <div class="auth">
        <img class="logo" src="/logo.png" alt="purnamh società benefit">
        <h1>Ersteinrichtung</h1>
        <p class="muted">Lege den ersten HR-Account an. Damit kannst du danach Mitarbeiter anlegen und Daten exportieren.</p>
        ${errorBox(error)}
        <form method="post" action="/setup" class="form">
          <label>Name <input name="name" value="${values.name || ''}" required autocomplete="name"></label>
          <label>E-Mail <input type="email" name="email" value="${values.email || ''}" required autocomplete="username"></label>
          <label>Passwort <input type="password" name="password" required minlength="8" autocomplete="new-password"></label>
          <button class="btn primary block">HR-Account anlegen</button>
        </form>
      </div>`,
  });
}

function registerPage({ error, values = {} }) {
  return layout({
    title: 'Registrieren',
    body: html`
      <div class="auth">
        <img class="logo" src="/logo.png" alt="purnamh società benefit">
        <h1>Registrieren</h1>
        <p class="muted">Den Firmencode bekommst du von HR.</p>
        ${errorBox(error)}
        <form method="post" action="/register" class="form">
          <label>Vor- und Nachname <input name="name" value="${values.name || ''}" required autocomplete="name"></label>
          <label>Dienstliche E-Mail <input type="email" name="email" value="${values.email || ''}" required autocomplete="username"></label>
          <label>Passwort <input type="password" name="password" required minlength="8" autocomplete="new-password"></label>
          <label>Firmencode <input name="code" value="${values.code || ''}" required autocomplete="off"></label>
          <button class="btn primary block">Konto erstellen</button>
        </form>
        <p class="center"><a href="/login">Zurück zur Anmeldung</a></p>
      </div>`,
  });
}

// ---------- Mitarbeiter: Fahrtenliste ----------
const WEEKDAYS = ['So', 'Mo', 'Di', 'Mi', 'Do', 'Fr', 'Sa'];
function costLine(t) {
  const parts = [];
  if (t.toll_cents) parts.push(`Maut ${fmtEur(t.toll_cents)}`);
  if (t.parking_cents) parts.push(`Parken ${fmtEur(t.parking_cents)}`);
  if (t.other_cents) parts.push(`${t.other_note || 'Sonstiges'} ${fmtEur(t.other_cents)}`);
  return parts.join(' · ');
}

/** „0,30 € pro km“ – oder eine Spanne, wenn im Zeitraum verschiedene Sätze galten */
function rateText(totals, fallback) {
  const lo = totals.rate_min ?? fallback;
  const hi = totals.rate_max ?? fallback;
  const f = (r) => fmtEur(Math.round(r * 100));
  return lo === hi ? `${f(lo)} pro km` : `${f(lo)} bis ${f(hi)} pro km (je nach Fahrt)`;
}

function totalsCard(totals, rate) {
  const kmCents = totals.km_cents;
  const extra = totals.toll + totals.parking + totals.other;
  return html`
    <section class="summary">
      <div class="sum-total">
        <span>Summe</span>
        <strong>${fmtEur(kmCents + extra)}</strong>
        <small>inkl. ${rateText(totals, rate)}</small>
      </div>
      <dl class="sum-parts">
        <div><dt>Fahrten</dt><dd>${totals.count}</dd></div>
        <div><dt>Kilometer</dt><dd>${fmtKm(totals.km)}</dd></div>
        <div><dt>Zusatzkosten</dt><dd>${fmtEur(extra)}</dd></div>
      </dl>
    </section>`;
}

function tripsPage({ user, month, trips, totals, rate, locked, msg }) {
  const isCurrent = month === todayISO().slice(0, 7);
  const monthName = monthLabel(month).split(' ')[0];
  const kmCents = totals.km_cents;
  const extra = totals.toll + totals.parking + totals.other;
  return layout({
    title: 'Meine Fahrten',
    user,
    active: 'trips',
    page: 'grouped',
    body: html`
      ${flash(msg)}
      <header class="largetitle">
        <h1>${monthName} <span>${month.slice(0, 4)}</span></h1>
        <nav class="monthsw" aria-label="Monat wechseln">
          <a href="/?month=${shiftMonth(month, -1)}" aria-label="Vormonat">${icon('left')}</a>
          ${isCurrent ? html`<span class="off" aria-hidden="true">${icon('right')}</span>` : html`<a href="/?month=${shiftMonth(month, 1)}" aria-label="Nächster Monat">${icon('right')}</a>`}
        </nav>
      </header>

      <section class="tile total">
        <span class="cap">Summe ${monthName}</span>
        <strong>${fmtEur(kmCents + extra)}</strong>
        <div class="stats">
          <div><b>${totals.count}</b><span>${totals.count === 1 ? 'Fahrt' : 'Fahrten'}</span></div>
          <div><b>${fmtKm(totals.km)}</b><span>Kilometer</span></div>
          <div><b>${fmtEur(extra)}</b><span>Zusatzkosten</span></div>
        </div>
        <small>inkl. Kilometerpauschale ${rateText(totals, rate)}</small>
      </section>
      ${locked ? html`<p class="locknote">${icon('lock')}<span><b>Abgerechnet.</b> Die Fahrten dieses Monats können nicht mehr geändert werden.</span></p>` : ''}

      ${trips.length === 0
        ? html`<section class="tile emptytile"><p>Noch keine Fahrten in diesem Monat.</p>${locked ? '' : html`<a class="btn primary" href="/trips/new">${icon('plus')} Fahrt eintragen</a>`}</section>`
        : html`<h2 class="grouphead">${trips.length} ${trips.length === 1 ? 'Fahrt' : 'Fahrten'}</h2>
          <ul class="group">${trips.map((t) => html`
            <li>
              <a class="row" href="/trips/${t.id}/edit">
                <span class="cal" aria-label="${fmtDate(t.date, true)}"><small>${WEEKDAYS[new Date(`${t.date}T12:00:00`).getDay()]}</small><b>${Number(t.date.slice(8, 10))}</b></span>
                <span class="txt">
                  <span class="route">${t.start_place} <span class="arrow">${t.round_trip ? '⇄' : '→'}</span> ${t.destination}</span>
                  <span class="reason">${t.reason}</span>
                  ${t.round_trip || costLine(t) || t.receipt_count ? html`<span class="meta">${[
                    t.round_trip ? html`<span>Hin und zurück</span>` : '',
                    costLine(t) ? html`<span>${costLine(t)}</span>` : '',
                    t.receipt_count ? html`<span class="clip">${icon('clip')}${t.receipt_count}</span>` : '',
                  ]}</span>` : ''}
                </span>
                <span class="end"><b>${fmtKm(t.km)}</b>${icon('right')}</span>
              </a>
            </li>`)}
          </ul>`}`,
  });
}

// ---------- Mitarbeiter: Fahrt erfassen / bearbeiten ----------
function tripFormPage({ user, csrf, trip, error, locations, isEdit, locked = false, receipts = [] }) {
  const v = trip || {};
  const rt = Boolean(v.round_trip);
  // Beim Bearbeiten einer Hin- und Rückfahrt die einfache Strecke anzeigen
  const kmValue = v.kmInput ?? (v.km != null ? String(rt ? Math.round(v.km * 5) / 10 : v.km).replace('.', ',') : '');
  return layout({
    title: isEdit ? 'Fahrt bearbeiten' : 'Neue Fahrt',
    user,
    active: isEdit ? 'trips' : 'new',
    body: html`
      <h1>${locked ? 'Fahrt ansehen' : isEdit ? 'Fahrt bearbeiten' : 'Neue Fahrt'}</h1>
      ${locked ? html`<p class="locknote">${icon('lock')}<span><b>${monthLabel(v.date.slice(0, 7))} ist abgerechnet.</b> Diese Fahrt kann nicht mehr geändert werden. Falls etwas nicht stimmt, bitte bei HR melden.</span></p>` : ''}
      ${errorBox(error)}
      <form method="post" action="${isEdit ? `/trips/${v.id}` : '/trips'}" class="form" enctype="multipart/form-data">
        ${csrfField(csrf)}
        <fieldset class="plain" ${locked ? raw('disabled') : ''}>
        <label>Datum
          <input type="date" name="date" value="${v.date || todayISO()}" max="${todayISO()}" required>
        </label>
        <div class="route-fields">
          <label>Von
            <input name="start_place" value="${v.start_place || ''}" list="places" placeholder="z. B. Zentrallager Lana" required maxlength="200" autocomplete="off">
          </label>
          ${locked ? '' : html`<button type="button" class="swap" data-swap aria-label="Von und Nach tauschen" title="Tauschen">${icon('swap')}</button>`}
          <label>Nach
            <input name="destination" value="${v.destination || ''}" list="places" placeholder="z. B. Naturalia Bozen" required maxlength="200" autocomplete="off">
          </label>
        </div>
        <datalist id="places">${locations.map((l) => html`<option value="${l}">`)}</datalist>
        <label>Grund der Fahrt
          <input name="reason" value="${v.reason || ''}" placeholder="z. B. Warenlieferung, Schulung …" required maxlength="500">
        </label>
        <div class="seg-field">
          <span class="seg-title" id="rt-title">Art der Fahrt</span>
          <div class="seg" role="radiogroup" aria-labelledby="rt-title">
            <label><input type="radio" name="round_trip" value="0" data-round-trip ${rt ? '' : raw('checked')}><span><b aria-hidden="true">→</b>Einfache Fahrt</span></label>
            <label><input type="radio" name="round_trip" value="1" data-round-trip ${rt ? raw('checked') : ''}><span><b aria-hidden="true">⇄</b>Hin &amp; zurück</span></label>
          </div>
        </div>
        <label><span data-km-label>${rt ? 'Kilometer (einfache Strecke)' : 'Gefahrene Kilometer'}</span>
          <div class="suffix"><input name="km" value="${kmValue}" inputmode="decimal" placeholder="0" required autocomplete="off" data-km><span>km</span></div>
          <small class="muted" data-km-hint>${rt ? 'Nur eine Richtung eingeben – die App verdoppelt.' : ''}</small>
        </label>

        <fieldset>
          <legend>Zusätzliche Kosten <span class="muted small">(optional)</span></legend>
          <div class="grid2">
            <label>Maut
              <div class="suffix"><input name="toll" value="${v.tollInput ?? centsToInput(v.toll_cents)}" inputmode="decimal" placeholder="0,00" autocomplete="off"><span>€</span></div>
            </label>
            <label>Parken
              <div class="suffix"><input name="parking" value="${v.parkingInput ?? centsToInput(v.parking_cents)}" inputmode="decimal" placeholder="0,00" autocomplete="off"><span>€</span></div>
            </label>
          </div>
          <div class="grid2">
            <label>Sonstiges
              <div class="suffix"><input name="other" value="${v.otherInput ?? centsToInput(v.other_cents)}" inputmode="decimal" placeholder="0,00" autocomplete="off"><span>€</span></div>
            </label>
            <label>Wofür?
              <input name="other_note" value="${v.other_note || ''}" placeholder="z. B. Brennermaut A" maxlength="200">
            </label>
          </div>
        </fieldset>

        <fieldset>
          <legend>Belege <span class="muted small">(optional, z. B. Maut- oder Parkticket)</span></legend>
          ${receipts.length ? html`<div class="receipts">${receipts.map((r) => html`
            <div class="receipt" data-receipt>
              <a href="/belege/${r.id}" target="_blank" rel="noopener"><img src="/belege/${r.id}" alt="Beleg" loading="lazy"></a>
              ${locked ? '' : html`<label class="rm"><input type="checkbox" name="remove_receipt" value="${r.id}" data-remove> entfernen</label>`}
            </div>`)}</div>` : ''}
          ${locked ? (receipts.length ? '' : html`<p class="muted small">Keine Belege.</p>`) : html`
          <label class="upload">
            ${icon('camera')} Beleg fotografieren oder auswählen
            <input type="file" name="belege" accept="image/*" multiple data-receipt-input>
          </label>
          <div class="upload-status" data-upload-status></div>
          <div class="receipts" data-receipt-preview></div>`}
        </fieldset>
        </fieldset>

        ${locked
          ? html`<a class="btn primary block big" href="/?month=${v.date.slice(0, 7)}">Zurück zur Übersicht</a>`
          : html`<button class="btn primary block big">Speichern</button>
        <a class="btn block ghost" href="/">Abbrechen</a>`}
      </form>
      ${isEdit && !locked ? html`
        <form method="post" action="/trips/${v.id}/delete" data-confirm="Diese Fahrt wirklich löschen?" class="center">
          ${csrfField(csrf)}
          <button class="btn danger-link">Fahrt löschen</button>
        </form>` : ''}`,
  });
}

// ---------- Konto ----------
function accountPage({ user, csrf, msg, error }) {
  return layout({
    title: 'Konto',
    user,
    active: 'account',
    body: html`
      <h1>Mein Konto</h1>
      ${flash(msg)}${errorBox(error)}
      <dl class="profile">
        <div><dt>Name</dt><dd>${user.name}</dd></div>
        <div><dt>E-Mail</dt><dd>${user.email}</dd></div>
        <div><dt>Rolle</dt><dd>${user.isHR ? 'HR / Administrator' : 'Mitarbeiter'}</dd></div>
      </dl>
      ${user.isHR || user.hasMfa ? html`
        <a class="mfa-row" href="/account/2fa">
          ${icon('shield')}
          <span><b>Zwei-Faktor-Anmeldung</b><small>${user.hasMfa ? 'Aktiv' : 'Noch nicht eingerichtet – für HR Pflicht'}</small></span>
          ${icon('right')}
        </a>` : ''}
      <h2>Passwort ändern</h2>
      <form method="post" action="/account/password" class="form">
        ${csrfField(csrf)}
        <label>Aktuelles Passwort <input type="password" name="current" required autocomplete="current-password"></label>
        <label>Neues Passwort <input type="password" name="password" required minlength="8" autocomplete="new-password"></label>
        <button class="btn primary block">Passwort ändern</button>
      </form>
      <form method="post" action="/logout" class="center">
        ${csrfField(csrf)}
        <button class="btn block ghost">Abmelden</button>
      </form>`,
  });
}

// ---------- HR ----------
function hrTabs(active) {
  return html`
    <div class="subtabs">
      <a href="/hr" class="${active === 'trips' ? 'on' : ''}">Fahrten &amp; Export</a>
      <a href="/hr/months" class="${active === 'months' ? 'on' : ''}">Abrechnung</a>
      <a href="/hr/users" class="${active === 'users' ? 'on' : ''}">Mitarbeiter</a>
      <a href="/hr/settings" class="${active === 'settings' ? 'on' : ''}">Einstellungen</a>
    </div>`;
}

function hrTripsPage({ user, filters, users, trips, totals, rate, limited, lockedMonths = new Set() }) {
  const selUser = users.find((u) => String(u.id) === String(filters.userId));
  const keep = filters.userId ? { user: filters.userId } : {};
  return layout({
    title: 'HR – Fahrten',
    user,
    active: 'hr',
    wide: true,
    page: 'grouped',
    body: html`
      ${hrTabs('trips')}
      <h1>Alle Fahrten</h1>
      <form method="get" action="/hr" class="card filters" data-autofilter>
        <label>Von <input type="date" name="from" value="${filters.from}" required></label>
        <label>Bis <input type="date" name="to" value="${filters.to}" required></label>
        <label>Mitarbeiter
          <select name="user">
            <option value="">Alle</option>
            ${users.map((u) => html`<option value="${u.id}" ${String(u.id) === String(filters.userId) ? 'selected' : ''}>${u.name}${u.active ? '' : ' (inaktiv)'}</option>`)}
          </select>
        </label>
        <div class="quick">
          ${filters.presets.map((p) => html`<a class="${p.from === filters.from && p.to === filters.to ? 'on' : ''}" href="/hr?${new URLSearchParams({ from: p.from, to: p.to, ...keep })}">${p.label}</a>`)}
        </div>
        <div class="filter-actions">
          <button class="btn" data-apply>Anzeigen</button>
          <button class="btn primary" formaction="/hr/export.xlsx">${icon('download')} Excel-Export</button>
          <button class="btn" formaction="/hr/belege.zip">${icon('clip')} Belege (ZIP)</button>
        </div>
      </form>
      <p class="filterline">
        <b>${fmtDate(filters.from)} – ${fmtDate(filters.to)}</b> · ${selUser ? selUser.name : 'alle Mitarbeiter'}
        ${selUser ? html` · <a href="/hr?${new URLSearchParams({ from: filters.from, to: filters.to })}">alle anzeigen</a>` : ''}
      </p>
      ${totalsCard(totals, rate)}
      ${limited ? html`<p class="muted small">Es werden die ersten ${trips.length} Fahrten angezeigt – der Excel-Export enthält alle.</p>` : ''}
      ${trips.length === 0 ? html`<div class="card empty"><p>Keine Fahrten für diese Auswahl.</p></div>` : html`
      <div class="table-wrap card">
        <table>
          <thead><tr>
            <th>Datum</th><th>Mitarbeiter</th><th>Von</th><th>Nach</th><th>Grund</th>
            <th class="r">km</th><th class="r">Maut</th><th class="r">Parken</th><th class="r">Sonstiges</th><th class="r">Gesamt</th><th>Belege</th>
          </tr></thead>
          <tbody>
            ${trips.map((t) => html`<tr>
              <td class="nowrap">${fmtDate(t.date)}${lockedMonths.has(t.date.slice(0, 7)) ? html` <span class="lk" title="Monat abgerechnet">${icon('lock')}</span>` : ''}</td>
              <td>${t.user_name}</td>
              <td>${t.start_place}</td>
              <td>${t.destination}${t.round_trip ? html` <span class="muted small nowrap">(hin &amp; zurück)</span>` : ''}</td>
              <td>${t.reason}</td>
              <td class="r nowrap">${fmtKm(t.km)}</td>
              <td class="r nowrap">${t.toll_cents ? fmtEur(t.toll_cents) : '–'}</td>
              <td class="r nowrap">${t.parking_cents ? fmtEur(t.parking_cents) : '–'}</td>
              <td class="r nowrap" title="${t.other_note}">${t.other_cents ? fmtEur(t.other_cents) : '–'}</td>
              <td class="r nowrap"><strong>${fmtEur(Math.round(t.km * t.km_rate * 100) + t.toll_cents + t.parking_cents + t.other_cents)}</strong></td>
              <td class="nowrap">${(t.receipt_ids || []).map((id, i) => html`<a class="clip" href="/belege/${id}" target="_blank" rel="noopener">${icon('clip')}${i + 1}</a> `)}</td>
            </tr>`)}
          </tbody>
        </table>
      </div>`}`,
  });
}

function hrUsersPage({ user, csrf, users, msg, error, values = {} }) {
  return layout({
    title: 'HR – Mitarbeiter',
    user,
    active: 'hr',
    wide: true,
    page: 'grouped',
    body: html`
      ${hrTabs('users')}
      <h1>Mitarbeiter</h1>
      ${flash(msg)}${errorBox(error)}
      <details class="card" ${error ? 'open' : ''}>
        <summary><strong>＋ Neuen Mitarbeiter anlegen</strong></summary>
        <form method="post" action="/hr/users" class="form">
          ${csrfField(csrf)}
          <div class="grid2">
            <label>Name <input name="name" value="${values.name || ''}" required></label>
            <label>E-Mail <input type="email" name="email" value="${values.email || ''}" required></label>
          </div>
          <div class="grid2">
            <label>Start-Passwort <input name="password" required minlength="8" autocomplete="off" placeholder="mind. 8 Zeichen"></label>
            <label>Rolle
              <select name="role">
                <option value="employee">Mitarbeiter</option>
                <option value="hr" ${values.role === 'hr' ? 'selected' : ''}>HR / Administrator</option>
              </select>
            </label>
          </div>
          <button class="btn primary">Anlegen</button>
          <p class="muted small">Gib E-Mail und Start-Passwort weiter. Bei der ersten Anmeldung muss ein eigenes Passwort festgelegt werden. HR-Konten richten außerdem die Zwei-Faktor-Anmeldung ein.</p>
        </form>
      </details>

      <div class="userlist">
        ${users.map((u) => html`
          <div class="card user ${u.active ? '' : 'inactive'}">
            <div class="user-head">
              <div><strong>${u.name}</strong> ${u.role === 'hr' ? html`<span class="badge">HR</span>` : ''} ${u.active ? '' : html`<span class="badge grey">inaktiv</span>`} ${u.totp_secret ? html`<span class="badge grey">2FA</span>` : u.role === 'hr' ? html`<span class="badge grey">2FA fehlt</span>` : ''} ${u.must_change_pw ? html`<span class="badge grey">Start-Passwort</span>` : ''}<br>
                <span class="muted small">${u.email} · ${u.trip_count} Fahrten</span></div>
            </div>
            <details>
              <summary class="small">Bearbeiten</summary>
              <form method="post" action="/hr/users/${u.id}" class="form">
                ${csrfField(csrf)}
                <div class="grid2">
                  <label>Name <input name="name" value="${u.name}" required></label>
                  <label>E-Mail <input type="email" name="email" value="${u.email}" required></label>
                </div>
                <div class="grid2">
                  <label>Rolle
                    <select name="role">
                      <option value="employee" ${u.role === 'employee' ? 'selected' : ''}>Mitarbeiter</option>
                      <option value="hr" ${u.role === 'hr' ? 'selected' : ''}>HR / Administrator</option>
                    </select>
                  </label>
                  <label>Status
                    <select name="active">
                      <option value="1" ${u.active ? 'selected' : ''}>aktiv</option>
                      <option value="0" ${u.active ? '' : 'selected'}>deaktiviert (kein Login)</option>
                    </select>
                  </label>
                </div>
                <label>Neues Passwort setzen <input name="password" minlength="8" autocomplete="off" placeholder="leer lassen = unverändert">
                  <small class="muted">Muss bei der nächsten Anmeldung durch ein eigenes ersetzt werden.</small></label>
                ${u.totp_secret ? html`<label class="check"><input type="checkbox" name="reset_mfa" value="1"> Zwei-Faktor-Anmeldung zurücksetzen (z. B. Handy verloren)</label>` : ''}
                <button class="btn primary">Speichern</button>
              </form>
            </details>
          </div>`)}
      </div>`,
  });
}

function hrSettingsPage({ user, csrf, rate, msg, error, registration, storage }) {
  return layout({
    title: 'HR – Einstellungen',
    user,
    active: 'hr',
    wide: true,
    page: 'grouped',
    body: html`
      ${hrTabs('settings')}
      <h1>Einstellungen</h1>
      ${flash(msg)}${errorBox(error)}
      <form method="post" action="/hr/settings" class="card form narrow">
        ${csrfField(csrf)}
        <label>Kilometerpauschale
          <div class="suffix"><input name="km_rate" value="${rate.toFixed(2).replace('.', ',')}" inputmode="decimal" required><span>€/km</span></div>
          <small class="muted">Gilt für alle ab jetzt eingetragenen Fahrten. Bereits erfasste Fahrten behalten den Satz, der beim Eintragen galt.</small>
        </label>
        <button class="btn primary">Speichern</button>
      </form>
      <div class="card narrow">
        <strong>Speicherplatz Belege</strong>
        <progress class="meter" max="1000" value="${Math.min(1000, Math.round((storage.bytes / storage.limitBytes) * 1000))}"></progress>
        <p class="small muted">${storage.count} Belege · ${(storage.bytes / 1048576).toFixed(1).replace('.', ',')} MB von ${(storage.limitBytes / 1073741824).toFixed(1).replace('.', ',')} GB (Richtwert, siehe STORAGE_LIMIT_GB).<br>
        Fotos werden beim Hochladen auf ca. 1600 px verkleinert (meist 150–400 KB pro Beleg).</p>
      </div>
      <div class="card narrow">
        <strong>Selbst-Registrierung</strong>
        <p class="small muted">${registration
          ? 'Aktiv: Mitarbeiter können sich mit dem Firmencode selbst registrieren (Umgebungsvariable REGISTRATION_CODE).'
          : 'Deaktiviert: Konten werden nur durch HR angelegt. Zum Aktivieren die Umgebungsvariable REGISTRATION_CODE setzen.'}</p>
      </div>`,
  });
}

// ---------- Sicherheit: Start-Passwort ersetzen, Zwei-Faktor-Anmeldung ----------
function newPasswordPage({ user, csrf, error }) {
  return layout({
    title: 'Eigenes Passwort festlegen',
    body: html`
      <div class="auth">
        <img class="logo" src="/logo.png" alt="purnamh società benefit">
        <h1>Eigenes Passwort festlegen</h1>
        <p class="lead">Hallo ${user.name.split(' ')[0]}, du hast dich mit einem Start-Passwort angemeldet. Bitte lege jetzt ein eigenes Passwort fest, das nur du kennst.</p>
        ${errorBox(error)}
        <form method="post" action="/account/new-password" class="form">
          ${csrfField(csrf)}
          <input type="email" name="email" value="${user.email}" autocomplete="username" hidden>
          <label>Neues Passwort <input type="password" name="password" required minlength="8" autocomplete="new-password" autofocus>
            <small class="muted">Mindestens 8 Zeichen. Gut merkbar und sicher: drei, vier Wörter hintereinander.</small></label>
          <label>Neues Passwort wiederholen <input type="password" name="password2" required minlength="8" autocomplete="new-password"></label>
          <button class="btn primary block big">Passwort speichern</button>
        </form>
        <form method="post" action="/logout" class="center">${csrfField(csrf)}<button class="btn block ghost">Abmelden</button></form>
      </div>`,
  });
}

function mfaCodePage({ error }) {
  return layout({
    title: 'Bestätigungscode',
    body: html`
      <div class="auth">
        <img class="logo" src="/logo.png" alt="purnamh società benefit">
        <h1>Bestätigungscode</h1>
        <p class="lead">Öffne deine Authenticator-App und gib den 6-stelligen Code für das Fahrtenbuch ein.</p>
        ${errorBox(error)}
        <form method="post" action="/login/code" class="form">
          <label>Code
            <input name="code" class="codein" inputmode="numeric" autocomplete="one-time-code" maxlength="11" required autofocus placeholder="123456">
          </label>
          <button class="btn primary block big">Bestätigen</button>
        </form>
        <details class="small muted helpbox">
          <summary>Handy nicht dabei?</summary>
          <p>Gib stattdessen einen deiner Ersatzcodes ein (Format <b>abcde-12345</b>). Jeder Ersatzcode funktioniert nur einmal. Hast du keine mehr, kann ein anderes HR-Konto die Zwei-Faktor-Anmeldung für dich zurücksetzen.</p>
        </details>
        <p class="center"><a href="/login">Abbrechen</a></p>
      </div>`,
  });
}

function mfaSetupPage({ user, csrf, qr, secret, error, required }) {
  return layout({
    title: 'Zwei-Faktor-Anmeldung einrichten',
    user,
    active: 'account',
    body: html`
      <h1>Zwei-Faktor-Anmeldung</h1>
      ${required ? html`<p class="locknote">${icon('shield')}<span><b>Für HR-Konten Pflicht.</b> Du siehst die Daten aller Mitarbeiter. Darum brauchst du bei der Anmeldung zusätzlich zum Passwort einen Code von deinem Handy.</span></p>` : ''}
      ${errorBox(error)}
      <ol class="steps">
        <li><b>App installieren</b><span>z. B. <i>Microsoft Authenticator</i> oder <i>Google Authenticator</i> aus dem App Store bzw. Play Store.</span></li>
        <li><b>QR-Code scannen</b><span>In der App auf „+“ bzw. „Konto hinzufügen“ tippen und diesen Code scannen:</span>
          <div class="qr">${raw(qr)}</div>
          <details class="small muted"><summary>Scannen geht nicht? Schlüssel von Hand eingeben</summary>
            <p class="secret">${secret.match(/.{1,4}/g).join(' ')}</p></details>
        </li>
        <li><b>Code eingeben</b><span>Die App zeigt jetzt einen 6-stelligen Code für „Purnamh Fahrtenbuch“.</span>
          <form method="post" action="/account/2fa" class="form">
            ${csrfField(csrf)}
            <input name="code" class="codein" inputmode="numeric" autocomplete="one-time-code" maxlength="7" required placeholder="123456">
            <button class="btn primary block big">Einrichten</button>
          </form>
        </li>
      </ol>`,
  });
}

function backupCodesPage({ user, codes, first }) {
  return layout({
    title: 'Ersatzcodes',
    user,
    active: 'account',
    body: html`
      <h1>${first ? 'Fertig eingerichtet' : 'Neue Ersatzcodes'}</h1>
      ${first ? html`<div class="flash ok" role="status">${icon('check')}<span>Die Zwei-Faktor-Anmeldung ist aktiv.</span></div>` : ''}
      <p>Falls dein Handy einmal verloren geht, kommst du mit diesen <b>Ersatzcodes</b> trotzdem hinein. Jeder Code funktioniert nur einmal.</p>
      <p><b>Jetzt notieren oder ausdrucken und sicher aufbewahren</b> – sie werden nur dieses eine Mal angezeigt.${first ? '' : ' Die alten Ersatzcodes gelten ab sofort nicht mehr.'}</p>
      <ul class="codes">${codes.map((c) => html`<li>${c}</li>`)}</ul>
      <a class="btn primary block big" href="${user.isHR ? '/hr' : '/account'}">Ich habe die Codes notiert – weiter</a>`,
  });
}

function mfaStatusPage({ user, csrf, left, error }) {
  return layout({
    title: 'Zwei-Faktor-Anmeldung',
    user,
    active: 'account',
    body: html`
      <h1>Zwei-Faktor-Anmeldung</h1>
      ${errorBox(error)}
      <p class="locknote">${icon('shield')}<span><b>Aktiv.</b> Bei der Anmeldung wird zusätzlich ein Code aus deiner Authenticator-App abgefragt. Noch ${left} von 8 Ersatzcodes übrig.</span></p>
      <h2>Neue Ersatzcodes erzeugen</h2>
      <form method="post" action="/account/2fa/codes" class="form">
        ${csrfField(csrf)}
        <label>Dein Passwort zur Bestätigung <input type="password" name="password" required autocomplete="current-password"></label>
        <button class="btn block">Neue Ersatzcodes anzeigen</button>
      </form>
      <h2>Neues Handy</h2>
      <p class="muted small">Damit wird die bisherige App ungültig und du richtest die Zwei-Faktor-Anmeldung gleich neu ein.</p>
      <form method="post" action="/account/2fa/reset" class="form" data-confirm="Zwei-Faktor-Anmeldung jetzt neu einrichten? Die alte App funktioniert danach nicht mehr.">
        ${csrfField(csrf)}
        <label>Dein Passwort zur Bestätigung <input type="password" name="password" required autocomplete="current-password"></label>
        <button class="btn block">Auf neuem Handy einrichten</button>
      </form>
      <p class="center"><a href="/account">Zurück zum Konto</a></p>`,
  });
}

// ---------- HR: Monatsabschluss ----------
function hrMonthsPage({ user, csrf, months, current, msg }) {
  return layout({
    title: 'HR – Abrechnung',
    user,
    active: 'hr',
    wide: true,
    page: 'grouped',
    body: html`
      ${hrTabs('months')}
      <h1>Abrechnung</h1>
      ${flash(msg)}
      <p class="muted">Schließe einen Monat ab, sobald er abgerechnet ist. Danach können Mitarbeiter darin keine Fahrten mehr eintragen, ändern oder löschen. Du kannst einen Monat jederzeit wieder öffnen.</p>
      <ul class="months">
        ${months.map(({ month, stats, lock }) => html`
          <li class="${lock ? 'is-locked' : ''}">
            <div class="m-info">
              <span><strong>${monthLabel(month)}</strong>${month === current ? html` <span class="badge grey">laufend</span>` : ''}</span>
              <span class="muted small">${stats.count} ${stats.count === 1 ? 'Fahrt' : 'Fahrten'} · ${fmtEur(stats.km_cents + stats.toll + stats.parking + stats.other)}</span>
              <span class="m-state small">${lock
                ? html`${icon('lock')} Abgeschlossen am ${fmtDate(lock.locked_at.slice(0, 10))}${lock.locked_by ? ` von ${lock.locked_by}` : ''}`
                : html`Offen`}</span>
            </div>
            <form method="post" action="/hr/months/${month}/${lock ? 'unlock' : 'lock'}"
              data-confirm="${lock ? `${monthLabel(month)} wieder öffnen? Mitarbeiter können die Fahrten dann wieder ändern.` : `${monthLabel(month)} abschließen? Mitarbeiter können die Fahrten danach nicht mehr ändern.`}">
              ${csrfField(csrf)}
              ${lock
                ? html`<button class="btn">${icon('unlock')} Wieder öffnen</button>`
                : html`<button class="btn primary">${icon('lock')} Abschließen</button>`}
            </form>
          </li>`)}
      </ul>`,
  });
}

module.exports = {
  loginPage, setupPage, registerPage, tripsPage, tripFormPage, accountPage,
  hrTripsPage, hrUsersPage, hrSettingsPage, hrMonthsPage,
  newPasswordPage, mfaCodePage, mfaSetupPage, backupCodesPage, mfaStatusPage,
};
