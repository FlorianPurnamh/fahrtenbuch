// Von/Nach tauschen
document.addEventListener('click', (e) => {
  const btn = e.target.closest('[data-swap]');
  if (!btn) return;
  const form = btn.closest('form');
  const a = form.elements.start_place, b = form.elements.destination;
  [a.value, b.value] = [b.value, a.value];
});

// Bestätigung vor dem Löschen
document.addEventListener('submit', (e) => {
  const msg = e.target.getAttribute('data-confirm');
  if (msg && !confirm(msg)) e.preventDefault();
});

// Doppeltes Absenden verhindern
document.addEventListener('submit', (e) => {
  if (e.defaultPrevented || e.target.method.toLowerCase() !== 'post') return;
  const b = e.target.querySelector('button:not([type=button])');
  if (b) setTimeout(() => { b.disabled = true; }, 0);
});

// Vorhandenen Beleg zum Entfernen markieren
document.addEventListener('change', (e) => {
  if (!e.target.matches('[data-remove]')) return;
  e.target.closest('[data-receipt]').classList.toggle('removed', e.target.checked);
});

// ---------- Belege: Fotos im Handy verkleinern (spart Speicher und Datenvolumen) ----------
const MAX_SIDE = 1600;   // längste Seite in Pixel – Kassenbons bleiben gut lesbar
const QUALITY = 0.72;    // JPEG-Qualität → meist 150–400 KB pro Foto

async function shrink(file) {
  if (!file.type.startsWith('image/')) return file;
  let bitmap;
  try {
    bitmap = await createImageBitmap(file, { imageOrientation: 'from-image' });
  } catch {
    // Fallback für ältere Browser
    bitmap = await new Promise((resolve, reject) => {
      const img = new Image();
      img.onload = () => resolve(img);
      img.onerror = reject;
      img.src = URL.createObjectURL(file);
    });
  }
  const w = bitmap.width, h = bitmap.height;
  const scale = Math.min(1, MAX_SIDE / Math.max(w, h));
  const canvas = document.createElement('canvas');
  canvas.width = Math.round(w * scale);
  canvas.height = Math.round(h * scale);
  const ctx = canvas.getContext('2d');
  ctx.fillStyle = '#fff';
  ctx.fillRect(0, 0, canvas.width, canvas.height);
  ctx.drawImage(bitmap, 0, 0, canvas.width, canvas.height);
  const blob = await new Promise((r) => canvas.toBlob(r, 'image/jpeg', QUALITY));
  if (!blob || blob.size >= file.size) return file; // schon klein genug
  return new File([blob], file.name.replace(/\.[^.]+$/, '') + '.jpg', { type: 'image/jpeg' });
}

const kb = (n) => (n < 1024 * 1024 ? `${Math.round(n / 1024)} KB` : `${(n / 1048576).toFixed(1).replace('.', ',')} MB`);

document.addEventListener('change', async (e) => {
  const input = e.target;
  if (!input.matches('[data-receipt-input]')) return;
  const form = input.closest('form');
  const status = form.querySelector('[data-upload-status]');
  const preview = form.querySelector('[data-receipt-preview]');
  const submit = form.querySelector('button.big');
  const files = [...input.files];
  preview.innerHTML = '';
  if (!files.length) { status.textContent = ''; return; }

  status.textContent = 'Fotos werden vorbereitet …';
  if (submit) submit.disabled = true;
  try {
    const before = files.reduce((s, f) => s + f.size, 0);
    const out = [];
    for (const f of files) out.push(await shrink(f).catch(() => f));
    if (typeof DataTransfer !== 'undefined') {
      const dt = new DataTransfer();
      out.forEach((f) => dt.items.add(f));
      input.files = dt.files;
    }
    const after = [...input.files].reduce((s, f) => s + f.size, 0);
    for (const f of input.files) {
      const div = document.createElement('div');
      div.className = 'receipt';
      const img = document.createElement('img');
      img.src = URL.createObjectURL(f);
      img.alt = 'Neuer Beleg';
      div.appendChild(img);
      preview.appendChild(div);
    }
    status.textContent = `${input.files.length} ${input.files.length === 1 ? 'Foto' : 'Fotos'} bereit (${kb(after)}${after < before ? `, vorher ${kb(before)}` : ''}). Wird beim Speichern hochgeladen.`;
  } finally {
    if (submit) submit.disabled = false;
  }
});

// Hin- und Rückfahrt: Beschriftung und Hinweis live anpassen
function updateRoundTrip(form) {
  if (!form || !form.querySelector('[data-round-trip]')) return;
  const round = form.querySelector('[data-round-trip]:checked')?.value === '1';
  const label = form.querySelector('[data-km-label]');
  const hint = form.querySelector('[data-km-hint]');
  let raw = (form.querySelector('[data-km]').value || '').trim();
  raw = raw.includes(',') && raw.includes('.') ? raw.replace(/\./g, '').replace(',', '.') : raw.replace(',', '.');
  const km = parseFloat(raw);
  label.textContent = round ? 'Kilometer (einfache Strecke)' : 'Gefahrene Kilometer';
  if (!round) hint.textContent = '';
  else if (km > 0) hint.textContent = `Nur eine Richtung eingeben – gespeichert werden ${String(Math.round(km * 10) / 10 * 2).replace('.', ',')} km.`;
  else hint.textContent = 'Nur eine Richtung eingeben – die App verdoppelt.';
}
document.addEventListener('input', (e) => { if (e.target.matches('[data-km]')) updateRoundTrip(e.target.form); });
document.addEventListener('change', (e) => { if (e.target.matches('[data-round-trip]')) updateRoundTrip(e.target.form); });
document.querySelectorAll('form').forEach(updateRoundTrip);

// HR: Zeitraum und Mitarbeiter wirken sofort als Filter für die Liste darunter
document.querySelectorAll('form[data-autofilter]').forEach((form) => {
  const apply = form.querySelector('[data-apply]');
  if (apply) apply.hidden = true;
  let timer;
  const go = () => {
    if (!form.checkValidity()) return;
    document.body.classList.add('busy');
    form.submit(); // nutzt immer action="/hr", nicht die Export-Knöpfe
  };
  form.addEventListener('change', (e) => {
    clearTimeout(timer);
    // Beim Datum kurz warten, falls noch getippt bzw. am Rad gedreht wird
    if (e.target.type === 'date') timer = setTimeout(go, 900); else go();
  });
});
window.addEventListener('pageshow', () => document.body.classList.remove('busy'));
