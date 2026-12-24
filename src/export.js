'use strict';
const ExcelJS = require('exceljs');
const { fmtDate } = require('./util');

const EUR = '#,##0.00 "€"';
const KM = '#,##0.0';
const HEADER_FILL = { type: 'pattern', pattern: 'solid', fgColor: { argb: 'FF222222' } };

function isoToExcelDate(iso) {
  const [y, m, d] = iso.split('-').map(Number);
  return new Date(Date.UTC(y, m - 1, d));
}

function styleHeader(row) {
  row.font = { bold: true, color: { argb: 'FFFFFFFF' } };
  row.fill = HEADER_FILL;
  row.alignment = { vertical: 'middle' };
  row.height = 20;
}

/**
 * Erstellt die Excel-Datei.
 * Blatt 1 „Fahrten“: jede Fahrt eine Zeile, Summenzeile mit Formeln.
 * Blatt 2 „Zusammenfassung“: Summen pro Mitarbeiter.
 */
async function buildWorkbook({ trips, from, to }) {
  const wb = new ExcelJS.Workbook();
  wb.creator = 'Fahrtenbuch';
  wb.created = new Date();

  // ---------- Blatt Fahrten ----------
  const ws = wb.addWorksheet('Fahrten', { views: [{ state: 'frozen', ySplit: 1 }] });
  ws.columns = [
    { header: 'Datum', key: 'date', width: 12, style: { numFmt: 'dd.mm.yyyy' } },
    { header: 'Mitarbeiter', key: 'name', width: 24 },
    { header: 'E-Mail', key: 'email', width: 28 },
    { header: 'Von', key: 'from', width: 24 },
    { header: 'Nach', key: 'to', width: 24 },
    { header: 'Grund', key: 'reason', width: 34 },
    { header: 'km', key: 'km', width: 9, style: { numFmt: KM } },
    { header: 'Kilometerpauschale', key: 'kmCost', width: 18, style: { numFmt: EUR } },
    { header: 'Maut', key: 'toll', width: 11, style: { numFmt: EUR } },
    { header: 'Parken', key: 'parking', width: 11, style: { numFmt: EUR } },
    { header: 'Sonstiges', key: 'other', width: 11, style: { numFmt: EUR } },
    { header: 'Sonstiges – Beschreibung', key: 'otherNote', width: 24 },
    { header: 'Gesamt', key: 'total', width: 13, style: { numFmt: EUR } },
    { header: 'Belege', key: 'receipts', width: 8 },
    { header: 'Fahrt-Nr.', key: 'tripNo', width: 10 },
    { header: 'Hin- und Rückfahrt', key: 'roundTrip', width: 18 },
    { header: 'Satz €/km', key: 'rate', width: 11, style: { numFmt: '0.00' } },
  ];
  styleHeader(ws.getRow(1));

  for (const t of trips) {
    const kmCost = Math.round(t.km * t.km_rate * 100) / 100;
    const toll = t.toll_cents / 100;
    const parking = t.parking_cents / 100;
    const other = t.other_cents / 100;
    const row = ws.addRow({
      date: isoToExcelDate(t.date),
      name: t.user_name,
      email: t.user_email,
      from: t.start_place,
      to: t.destination,
      reason: t.reason,
      km: t.km,
      kmCost,
      toll,
      parking,
      other,
      otherNote: t.other_note,
      receipts: (t.receipt_ids || []).length,
      tripNo: t.id,
      roundTrip: t.round_trip ? 'Ja' : '',
      rate: t.km_rate,
    });
    const r = row.number;
    row.getCell('total').value = {
      formula: `H${r}+I${r}+J${r}+K${r}`,
      result: Math.round((kmCost + toll + parking + other) * 100) / 100,
    };
  }

  const first = 2;
  const last = ws.rowCount;
  if (trips.length) {
    ws.autoFilter = { from: { row: 1, column: 1 }, to: { row: last, column: 17 } };
    const sumRow = ws.addRow({ name: 'Summe' });
    for (const col of ['G', 'H', 'I', 'J', 'K', 'M']) {
      const cell = sumRow.getCell(col);
      let result = 0;
      for (let i = first; i <= last; i++) {
        const v = ws.getCell(`${col}${i}`).value;
        result += typeof v === 'object' && v ? v.result : (v || 0);
      }
      cell.value = { formula: `SUBTOTAL(9,${col}${first}:${col}${last})`, result: Math.round(result * 100) / 100 };
    }
    sumRow.font = { bold: true };
    sumRow.border = { top: { style: 'thin' } };
  }

  // ---------- Blatt Zusammenfassung ----------
  const sum = wb.addWorksheet('Zusammenfassung');
  sum.getCell('A1').value = 'Fahrtkosten-Abrechnung';
  sum.getCell('A1').font = { bold: true, size: 14 };
  sum.getCell('A2').value = `Zeitraum: ${fmtDate(from)} – ${fmtDate(to)}`;
  const rates = [...new Set(trips.map((t) => t.km_rate))].sort((a, b) => a - b).map((r) => r.toFixed(2).replace('.', ','));
  sum.getCell('A3').value = rates.length > 1
    ? `Kilometerpauschale: ${rates.join(' / ')} €/km (je nach Fahrt, siehe Spalte „Satz €/km“)`
    : `Kilometerpauschale: ${rates[0] || '–'} €/km`;
  sum.getCell('A4').value = `Exportiert am: ${new Date().toLocaleString('de-DE', { timeZone: process.env.TZ || 'Europe/Rome' })}`;

  const headerRowNo = 6;
  const headers = ['Mitarbeiter', 'E-Mail', 'Fahrten', 'km', 'Kilometerpauschale', 'Maut', 'Parken', 'Sonstiges', 'Gesamt'];
  sum.getRow(headerRowNo).values = headers;
  styleHeader(sum.getRow(headerRowNo));
  [24, 28, 9, 11, 18, 11, 11, 11, 13].forEach((w, i) => { sum.getColumn(i + 1).width = w; });

  const byUser = new Map();
  for (const t of trips) {
    let u = byUser.get(t.user_id);
    if (!u) { u = { name: t.user_name, email: t.user_email, count: 0, km: 0, kmCost: 0, toll: 0, parking: 0, other: 0 }; byUser.set(t.user_id, u); }
    u.count++;
    u.km += t.km;
    u.kmCost += Math.round(t.km * t.km_rate * 100) / 100;
    u.toll += t.toll_cents / 100;
    u.parking += t.parking_cents / 100;
    u.other += t.other_cents / 100;
  }
  const users = [...byUser.values()].sort((a, b) => a.name.localeCompare(b.name, 'de'));
  for (const u of users) {
    const total = u.kmCost + u.toll + u.parking + u.other;
    const row = sum.addRow([u.name, u.email, u.count, round(u.km, 1), round(u.kmCost), round(u.toll), round(u.parking), round(u.other), round(total)]);
    row.getCell(4).numFmt = KM;
    for (let c = 5; c <= 9; c++) row.getCell(c).numFmt = EUR;
  }
  if (users.length) {
    const a = headerRowNo + 1;
    const b = headerRowNo + users.length;
    const total = sum.addRow(['Summe']);
    total.font = { bold: true };
    total.border = { top: { style: 'thin' } };
    'CDEFGHI'.split('').forEach((col, idx) => {
      const c = total.getCell(col);
      let result = 0;
      for (let i = a; i <= b; i++) result += sum.getCell(`${col}${i}`).value || 0;
      c.value = { formula: `SUM(${col}${a}:${col}${b})`, result: round(result, idx === 1 ? 1 : 2) };
      if (idx === 1) c.numFmt = KM;
      else if (idx > 1) c.numFmt = EUR;
    });
  }

  return wb.xlsx.writeBuffer();
}

const round = (v, d = 2) => Math.round(v * 10 ** d) / 10 ** d;

module.exports = { buildWorkbook };
