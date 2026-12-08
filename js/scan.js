'use strict';
/* ---------- bill photo → items (OCR import) ---------- */

// levenshtein distance — used to snap mis-read names to known items
function lev(a, b) {
  const m = a.length, n = b.length;
  if (!m) return n; if (!n) return m;
  let prev = Array.from({ length: n + 1 }, (_, j) => j), cur = [0];
  for (let i = 1; i <= m; i++) {
    cur[0] = i;
    for (let j = 1; j <= n; j++)
      cur[j] = Math.min(prev[j] + 1, cur[j - 1] + 1, prev[j - 1] + (a[i - 1] === b[j - 1] ? 0 : 1));
    [prev, cur] = [cur, prev];
  }
  return prev[n];
}

const SCAN_UNITS = {
  kg: 'kg', kilo: 'kg', kilos: 'kg', kilogram: 'kg', kilograms: 'kg',
  g: 'g', gm: 'g', gms: 'g', gram: 'g', grams: 'g',
  pc: 'pcs', pcs: 'pcs', piece: 'pcs', pieces: 'pcs', nos: 'pcs',
  doz: 'dozen', dozen: 'dozen', dz: 'dozen',
  bunch: 'bunch', bunches: 'bunch', bd: 'bunch',
  l: 'litre', lt: 'litre', ltr: 'litre', ltrs: 'litre', litre: 'litre', liter: 'litre', litres: 'litre'
};

// every name the app knows — quick pick + past sales
function knownItemNames() {
  const set = new Map();
  allVeg().forEach(v => set.set(v.toLowerCase(), v));
  sales.forEach(b => (b.items || []).forEach(it => {
    if (it.name && !set.has(it.name.toLowerCase())) set.set(it.name.toLowerCase(), it.name);
  }));
  return [...set.values()];
}

// snap an OCR'd name to a known item — tolerates a couple of mis-read characters
function matchItemName(raw) {
  const n = String(raw || '').trim().toLowerCase();
  if (!n) return null;
  const ns = n.replace(/\s+/g, '');
  let best = null, bestS = Infinity;
  for (const v of knownItemNames()) {
    const k = v.toLowerCase(), ks = k.replace(/\s+/g, '');
    if (k === n || ks === ns) return v;
    const s = (ks.includes(ns) || ns.includes(ks)) ? 0.2 : lev(ns, ks) / Math.max(ns.length, ks.length);
    if (s < bestS) { bestS = s; best = v; }
  }
  return bestS <= 0.34 ? best : null;
}

const OCR_SKIP = /\b(total|amount|subtotal|grand|invoice|receipt|voucher|date|time|cash|change|thanks?|visit|phone|mobile|gst|tax|qty|rate|items?|particulars?|descriptions?|price|balance|paid|due|discount|address|sir|madam|bill)\b/i;

// one OCR'd line → {name, qty, unit, rate}; null only for headers/totals/junk
function parseOcrLine(line) {
  const s = String(line).replace(/[₹$]/g, ' ').replace(/\b(?:rs|inr)\.?\b/gi, ' ')
    .replace(/([a-zA-Z])(\d)/g, '$1 $2').replace(/(\d)([a-zA-Z])/g, '$1 $2') // split "Tomato2kg"
    .replace(/[|_~`*;:"']/g, ' ').replace(/\s+/g, ' ').trim();
  if (s.length < 3 || OCR_SKIP.test(s)) return null;
  const nums = [], words = [];
  let unit = '';
  s.split(' ').forEach(t => {
    const m = t.match(/^(\d+(?:[.,]\d+)?)(kg|kilos?|g|gm?s?|grams?|pcs?|pc|doz|dz|ltr?s?|l|ml|bunch|bd)?$/i);
    if (m) { nums.push(+m[1].replace(',', '.')); if (m[2]) unit = SCAN_UNITS[m[2].toLowerCase()] || unit; return; }
    if (SCAN_UNITS[t.toLowerCase()]) { unit = SCAN_UNITS[t.toLowerCase()]; return; }
    const x = t.match(/^(\d+(?:\.\d+)?)[x×](\d+(?:\.\d+)?)$/i); // "2x40" = qty x rate
    if (x) { nums.push(+x[1], +x[2]); return; }
    if (/^[\d.,/]+$/.test(t)) { const f = +t.replace(/,/g, ''); if (f) nums.push(f); return; }
    if (/^[x×]$/.test(t)) return; // leftover multiplier sign
    words.push(t);
  });
  if (!words.length) return null;                    // numbers-only line — no item
  const name = words.join(' ');
  const known = matchItemName(name), key = (known || name).toLowerCase();
  if (!nums.length) {                                // name found, numbers lost — keep the row, user fills in
    return { name: known || name, qty: '', unit: unit || (vegRates[key] || {}).unit || 'kg', rate: '' };
  }
  let qty = 1, rate;
  if (nums.length >= 3) {
    qty = nums[nums.length - 3] || 1;
    rate = Math.abs(nums[nums.length - 3] * nums[nums.length - 2] - nums[nums.length - 1]) < 0.51
      ? nums[nums.length - 2]               // qty · rate · amount columns
      : nums[nums.length - 1] / qty;        // qty · ... · amount
  } else if (nums.length === 2) {
    qty = nums[0] || 1;
    rate = nums[1] / qty;                   // qty · line amount
  } else rate = nums[0];
  if (!unit && vegRates[key] && vegRates[key].unit) unit = vegRates[key].unit;
  return { name: known || name, qty: +(+qty).toFixed(3) || 1, unit: unit || 'kg', rate: +(+rate).toFixed(2) || 0 };
}

function parseOcrBill(text) {
  const seen = new Set();
  return String(text || '').split(/\n+/).map(parseOcrLine).filter(r => {
    if (!r) return false;
    const k = r.name.toLowerCase() + '|' + r.qty + '|' + r.rate;
    if (seen.has(k)) return false;
    seen.add(k);
    return true;
  });
}

// downscale + grayscale + contrast-stretch — 12MP photos are slow and muddy for OCR
async function prepImage(src) {
  const bmp = src instanceof HTMLCanvasElement ? src : await createImageBitmap(src);
  const scale = Math.min(1, 1600 / Math.max(bmp.width, bmp.height));
  const cw = Math.max(1, Math.round(bmp.width * scale)), ch = Math.max(1, Math.round(bmp.height * scale));
  const cv = document.createElement('canvas');
  cv.width = cw; cv.height = ch;
  const g = cv.getContext('2d', { willReadFrequently: true });
  g.drawImage(bmp, 0, 0, cw, ch);
  const d = g.getImageData(0, 0, cw, ch), p = d.data;
  const n = cw * ch, gray = new Uint8Array(n);
  let lo = 255, hi = 0;
  for (let i = 0; i < n; i++) {
    const v = (p[i * 4] * 299 + p[i * 4 + 1] * 587 + p[i * 4 + 2] * 114) / 1000;
    gray[i] = v;
    if (v < lo) lo = v; if (v > hi) hi = v;
  }
  const span = Math.max(1, hi - lo);
  for (let i = 0; i < n; i++) {
    const v = Math.round(((gray[i] - lo) / span) * 255);
    p[i * 4] = p[i * 4 + 1] = p[i * 4 + 2] = v;
  }
  g.putImageData(d, 0, 0);
  return cv;
}

// run tesseract fully from local files — worker, wasm core, eng data are all SW-cached
async function ocrBillImage(file) {
  if (typeof Tesseract === 'undefined') throw new Error('OCR lib missing');
  const img = await prepImage(file);
  const worker = await Tesseract.createWorker('eng', 1, {
    workerPath: 'tesseract-worker.min.js',
    corePath: 'tesseract-core.wasm.js',
    langPath: '.',
    gzip: true,
    cacheMethod: 'none',
    logger: m => {
      if (m.status === 'recognizing text') {
        $('scanProg').value = Math.round(m.progress * 100);
        $('scanMsg').textContent = 'Reading… ' + Math.round(m.progress * 100) + '%';
      }
    }
  });
  try {
    await worker.setParameters({ tessedit_pageseg_mode: '6' }); // one uniform text block
    const { data } = await worker.recognize(img);
    return data.text || '';
  } finally { await worker.terminate(); }
}

let scanRows = [];

function scanUnitSel(val) {
  const sel = document.createElement('select');
  RATE_UNITS.forEach(u => {
    const o = document.createElement('option');
    o.value = u; o.textContent = u;
    sel.appendChild(o);
  });
  sel.value = RATE_UNITS.includes(val) ? val : 'kg';
  return sel;
}

function scanRowEl(r) {
  const row = document.createElement('div');
  row.className = 'scan-row';
  const mk = (v, mode, ph) => {
    const i = document.createElement('input');
    i.value = v; i.placeholder = ph;
    if (mode) { i.type = 'number'; i.inputMode = mode; i.min = '0'; i.step = 'any'; }
    return i;
  };
  const name = mk(r.name, null, 'Item');
  name.autocapitalize = 'off'; name.spellcheck = false;
  const qty = mk(r.qty || '', 'decimal', 'Qty');
  const unit = scanUnitSel(r.unit);
  const rate = mk(r.rate || '', 'decimal', 'Rate');
  const del = document.createElement('button');
  del.type = 'button'; del.className = 'scan-del'; del.textContent = '×'; del.title = 'Remove';
  del.addEventListener('click', () => { row.remove(); refreshScanCount(); });
  row.append(name, qty, unit, rate, del);
  row._get = () => ({
    name: name.value.trim().replace(/\s+/g, ' '),
    qty: num(qty.value), unit: unit.value, rate: num(rate.value)
  });
  return row;
}

function refreshScanCount() {
  $('scanAdd').textContent = 'Add ' + $('scanRows').childElementCount + ' item' + ($('scanRows').childElementCount === 1 ? '' : 's');
}

function scanShowEdit(rows) {
  $('scanPick').classList.add('hidden');
  $('scanCrop').classList.add('hidden');
  $('scanEdit').classList.remove('hidden');
  $('scanAdd').classList.remove('hidden');
  $('scanRetake').classList.remove('hidden');
  const wrap = $('scanRows');
  wrap.innerHTML = '';
  rows.forEach(r => wrap.appendChild(scanRowEl(r)));
  refreshScanCount();
}

let scanFileCur = null, scanStream = null;

function stopScanCam() {
  if (scanStream) { scanStream.getTracks().forEach(t => t.stop()); scanStream = null; }
  const v = $('scanVideo');
  if (v) v.srcObject = null;
}

function scanReset() {
  stopScanCam();
  $('scanPick').classList.remove('hidden');
  $('scanCam').classList.add('hidden');
  $('scanCrop').classList.add('hidden');
  $('scanBusy').classList.add('hidden');
  $('scanEdit').classList.add('hidden');
  $('scanAdd').classList.add('hidden');
  $('scanRetake').classList.add('hidden');
  $('scanPickFile').value = '';
  $('scanProg').value = 0;
  $('scanMsg').textContent = 'Reading…';
  $('scanCropBox').classList.add('hidden');
  $('scanCropImg').removeAttribute('src');
  scanFileCur = null;
}

// live camera in the modal — Capture grabs a frame and moves to the crop step
async function startScanCam() {
  $('scanPick').classList.add('hidden');
  $('scanCam').classList.remove('hidden');
  $('scanRetake').classList.remove('hidden');
  if (!navigator.mediaDevices || !navigator.mediaDevices.getUserMedia) {
    $('scanCam').classList.add('hidden');
    $('scanPick').classList.remove('hidden');
    toast('No camera on this device — use Choose from gallery.');
    return;
  }
  try {
    scanStream = await navigator.mediaDevices.getUserMedia({ video: { facingMode: 'environment' }, audio: false });
  } catch (e) {
    $('scanCam').classList.add('hidden');
    $('scanPick').classList.remove('hidden');
    toast('Camera blocked — allow camera access, or use Choose from gallery.');
    return;
  }
  const v = $('scanVideo');
  v.srcObject = scanStream;
  await v.play();
}

function grabScanFrame() {
  const v = $('scanVideo');
  if (!v || !v.videoWidth) return;
  const cv = document.createElement('canvas');
  cv.width = v.videoWidth;
  cv.height = v.videoHeight;
  cv.getContext('2d').drawImage(v, 0, 0);
  stopScanCam();
  $('scanCam').classList.add('hidden');
  cv.toBlob(b => { if (b) scanShowCrop(b); }, 'image/jpeg', 0.92);
}

// show the photo with a draggable crop box — OCR reads only what's inside
function scanShowCrop(file) {
  scanFileCur = file;
  const img = $('scanCropImg');
  img.onload = () => {
    const wrap = $('scanCropWrap'), box = $('scanCropBox');
    // pre-select a slightly inset box so "Read selected" works without drawing
    const w = wrap.clientWidth, h = wrap.clientHeight;
    Object.assign(box.style, {
      left: (w * 0.04) + 'px', top: (h * 0.04) + 'px',
      width: (w * 0.92) + 'px', height: (h * 0.92) + 'px'
    });
    box.classList.remove('hidden');
  };
  img.src = URL.createObjectURL(file);
  $('scanPick').classList.add('hidden');
  $('scanCrop').classList.remove('hidden');
  $('scanRetake').classList.remove('hidden');
}

// crop box → canvas at full photo resolution
function scanCropCanvas() {
  const img = $('scanCropImg'), box = $('scanCropBox');
  const sx = img.naturalWidth / img.clientWidth, sy = img.naturalHeight / img.clientHeight;
  const x = parseFloat(box.style.left) * sx, y = parseFloat(box.style.top) * sy;
  const w = parseFloat(box.style.width) * sx, h = parseFloat(box.style.height) * sy;
  const cv = document.createElement('canvas');
  cv.width = Math.max(1, Math.round(w));
  cv.height = Math.max(1, Math.round(h));
  cv.getContext('2d').drawImage(img, x, y, w, h, 0, 0, cv.width, cv.height);
  return cv;
}

function wireCropBox() {
  const wrap = $('scanCropWrap'), box = $('scanCropBox');
  let start = null;
  const pos = e => {
    const r = wrap.getBoundingClientRect();
    return { x: Math.min(Math.max(e.clientX - r.left, 0), r.width), y: Math.min(Math.max(e.clientY - r.top, 0), r.height) };
  };
  wrap.addEventListener('pointerdown', e => {
    start = pos(e);
    wrap.setPointerCapture(e.pointerId);
    box.classList.remove('hidden');
    e.preventDefault();
  });
  wrap.addEventListener('pointermove', e => {
    if (!start) return;
    const p = pos(e);
    Object.assign(box.style, {
      left: Math.min(start.x, p.x) + 'px', top: Math.min(start.y, p.y) + 'px',
      width: Math.abs(p.x - start.x) + 'px', height: Math.abs(p.y - start.y) + 'px'
    });
  });
  wrap.addEventListener('pointerup', () => { start = null; });
}

async function runOcr(src) {
  $('scanCrop').classList.add('hidden');
  $('scanBusy').classList.remove('hidden');
  $('scanMsg').textContent = 'Reading…';
  try {
    const text = await ocrBillImage(src);
    const rows = parseOcrBill(text);
    if (!rows.length) {
      $('scanCrop').classList.remove('hidden');
      $('scanMsg').textContent = 'Couldn\'t find item lines — tighten the box or try a clearer photo.';
      return;
    }
    $('scanBusy').classList.add('hidden');
    scanShowEdit(rows);
  } catch (err) {
    $('scanCrop').classList.remove('hidden');
    $('scanMsg').textContent = 'OCR failed — try again or add items by hand.';
  }
}


function openScan() {
  scanReset();
  $('scanModal').classList.remove('hidden');
}

function wireScanBill() {
  $('scanHdrBtn').addEventListener('click', openScan);
  const closeScan = () => { stopScanCam(); $('scanModal').classList.add('hidden'); };
  $('scanClose').addEventListener('click', closeScan);
  $('scanRetake').addEventListener('click', scanReset);
  $('scanAddRow').addEventListener('click', () => {
    $('scanRows').appendChild(scanRowEl({ name: '', qty: '', unit: 'kg', rate: '' }));
    refreshScanCount();
  });
  const onPicked = e => {
    const f = e.target.files && e.target.files[0];
    if (!f) return;
    scanShowCrop(f);
  };
  $('scanPickFile').addEventListener('change', onPicked);
  $('scanCamBtn').addEventListener('click', startScanCam);
  $('scanShot').addEventListener('click', grabScanFrame);
  $('scanCropRead').addEventListener('click', () => {
    if ($('scanCropBox').classList.contains('hidden')) { toast('Drag a box over the bill lines first.'); return; }
    runOcr(scanCropCanvas());
  });
  $('scanCropAll').addEventListener('click', () => { if (scanFileCur) runOcr(scanFileCur); });
  wireCropBox();
  $('scanAdd').addEventListener('click', () => {
    const added = [...$('scanRows').children]
      .map(row => row._get())
      .filter(r => r.name && r.qty > 0);
    if (!added.length) { toast('Nothing to add — each row needs a name and qty.'); return; }
    added.forEach(r => {
      const lc = r.name.toLowerCase();
      const prev = vegRates[lc] || {};
      r.cost = prev.cost || 0; // attach learned purchase cost for profit tracking
      items.push(r);
      if (r.rate > 0) vegRates[lc] = { rate: r.rate, unit: r.unit, cost: r.cost, stock: prev.stock != null ? prev.stock : null };
      addVegName(r.name);
    });
    localStorage.setItem(LS.rates, JSON.stringify(vegRates));
    localStorage.setItem(LS.customVeg, JSON.stringify(customVeg));
    buildQuickItems();
    renderItems(); renderTotals(); saveAll();
    $('scanModal').classList.add('hidden');
    toast('Added ' + added.length + ' item' + (added.length === 1 ? '' : 's') + ' from the photo.');
  });
}

// any typing style → canonical VEG-XXXX-XXXX (missing VEG or dashes are auto-filled)
function normLicenseKey(raw) {
  let v = String(raw || '').toUpperCase().replace(/[^A-Z0-9]/g, '');
  if (!v.startsWith('VEG')) v = 'VEG' + v;
  v = v.slice(0, 11);
  return v.length > 3 ? v.slice(0, 3) + '-' + v.slice(3).replace(/(.{4})(?=.)/g, '$1-') : v;
}

async function activate() {
  const key = normLicenseKey($('licenseKey').value);
  const msg = $('lockMsg');
  if (!key) { msg.textContent = 'Enter your access key.'; return; }
  msg.textContent = 'Checking...';
  try {
    const res = await fetch('keys.json', { cache: 'no-store' });
    const data = await res.json();
    const h = await sha256hex(key);
    const sub = (data.subs || []).find(s => s.h === h);
    if ((data.keys || []).includes(h) || sub) {
      localStorage.setItem(LS.license, h); // store the key hash — the key itself is never kept
      localStorage.setItem(LS.licUntil, sub ? sub.until : '');
      const sn = (data.shops || {})[h];    // shop serial issued at key-mint time
      if (sn) localStorage.setItem(LS.shop, sn); else localStorage.removeItem(LS.shop);
      init();
    } else {
      msg.textContent = 'Invalid key. Check and try again.';
    }
  } catch (e) {
    msg.textContent = 'Could not verify — connect to the internet once to activate.';
  }
}

