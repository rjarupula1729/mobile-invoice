'use strict';
/* ---------- bill verifier: scan a printed QR, check it against the sales log ---------- */

// parse the fixed invoice payload: MBILL - shop\nInv 12-R1 - date - cust\nTOTAL Rs X - Code XXXX-XXXX
function parseBillQr(text) {
  const m = String(text || '').match(/MBILL - (.*)\nInv (.+?) - (.*)\nTOTAL [^\d]*([\d.]+) - Code ([0-9A-F]{4}-[0-9A-F]{4})(?: - Shop ([0-9A-F-]+))?/i);
  if (!m) return null;
  return { shop: m[1].trim(), no: m[2].trim(), total: +m[4], code: m[5].toUpperCase(), shopNo: m[6] ? m[6].toUpperCase() : '' };
}

let verifyStream = null, verifyRaf = 0;

function stopVerifyCam() {
  cancelAnimationFrame(verifyRaf);
  if (verifyStream) { verifyStream.getTracks().forEach(t => t.stop()); verifyStream = null; }
  $('verifyCam').srcObject = null;
}

async function startVerifyCam() {
  const hint = $('verifyHint');
  $('verifyResult').classList.add('hidden');
  $('verifyRescan').classList.add('hidden');
  $('verifyCam').classList.remove('hidden');
  if (typeof jsQR !== 'function' || !navigator.mediaDevices || !navigator.mediaDevices.getUserMedia) {
    hint.textContent = 'No camera on this device — type the verify code below.';
    return;
  }
  let stream;
  try {
    stream = await navigator.mediaDevices.getUserMedia({ video: { facingMode: 'environment' }, audio: false });
  } catch (e) {
    hint.textContent = 'Camera blocked — allow camera access, or type the verify code below.';
    return;
  }
  verifyStream = stream;
  const video = $('verifyCam'), cv = $('verifyCanvas'), g = cv.getContext('2d', { willReadFrequently: true });
  video.srcObject = stream;
  await video.play();
  hint.textContent = 'Point the camera at the QR on the bill.';
  const tick = () => {
    if (!verifyStream) return;
    if (video.readyState === video.HAVE_ENOUGH_DATA) {
      cv.width = video.videoWidth; cv.height = video.videoHeight;
      g.drawImage(video, 0, 0, cv.width, cv.height);
      const res = jsQR(g.getImageData(0, 0, cv.width, cv.height).data, cv.width, cv.height);
      if (res && res.data) { showVerdict(res.data); return; }
    }
    verifyRaf = requestAnimationFrame(tick);
  };
  verifyRaf = requestAnimationFrame(tick);
}

function closeVerify() {
  stopVerifyCam();
  $('verifyModal').classList.add('hidden');
}

// compare the scanned bill against this device's sales log
async function showVerdict(text) {
  stopVerifyCam();
  $('verifyCam').classList.add('hidden');
  const out = $('verifyResult'), hint = $('verifyHint');
  out.classList.remove('hidden', 'v-good', 'v-bad', 'v-warn');
  $('verifyRescan').classList.remove('hidden');
  const q = parseBillQr(text);
  if (!q) {
    const rep = String(text).match(/MBILL - .*\n(.+)\nCode [0-9A-F]{4}-[0-9A-F]{4}/i);
    out.classList.add('v-warn');
    out.innerHTML = rep
      ? '<b>That QR is an Mbill report</b><br>' + esc(rep[1]) + ' — not a customer bill.'
      : '<b>Not an Mbill bill</b><br><span class="small">' + esc(String(text).slice(0, 120)) + '</span>';
    hint.textContent = 'Scan a QR printed on a customer bill.';
    return;
  }
  const b = sales.find(x => billNo(x) === q.no);
  if (!b) {
    out.classList.add('v-warn');
    out.innerHTML = '<b>Bill #' + esc(q.no) + ' is not on this device</b><br>'
      + 'QR says TOTAL ' + money(q.total) + ' · code ' + q.code + '.<br>'
      + (q.shopNo ? 'Issued by <b>Shop ' + esc(q.shopNo) + '</b>.<br>' : '')
      + 'It may be billed on another phone — or a forged bill.';
    hint.textContent = 'Check the bill number against your sales history.';
    return;
  }
  const real = b.verify || await billVerify(b);
  if (b.voided) {
    out.classList.add('v-bad');
    out.innerHTML = '<b>✗ Bill #' + esc(billNo(b)) + ' was VOIDED</b><br>'
      + 'Cancelled on ' + esc(fmtDate(b.voidedOn || b.iso)) + ' — not valid for payment.<br>'
      + 'Original total was ' + money(b.total) + '.';
    hint.textContent = '';
    return;
  }
  if (real === q.code && Math.abs(b.total - q.total) < 0.005) {
    out.classList.add('v-good');
    out.innerHTML = '<b>✓ Genuine bill</b><br>'
      + 'Inv #' + esc(billNo(b)) + ' · ' + esc(b.cust || 'Walk-in') + ' · ' + esc(fmtDate(b.iso)) + '<br>'
      + 'Total <b>' + money(b.total) + '</b> — matches your record.';
    hint.textContent = '';
  } else {
    out.classList.add('v-bad');
    out.innerHTML = '<b>✗ Bill #' + esc(billNo(b)) + ' does NOT match</b><br>'
      + 'Scanned: TOTAL ' + money(q.total) + ' · code ' + q.code + '<br>'
      + 'Your record: TOTAL ' + money(b.total) + ' · code ' + real + '<br>'
      + 'The printed bill was altered.';
    hint.textContent = '';
  }
}

// manual fallback — find a saved bill by its printed verify code
async function verifyByCode(raw) {
  const code = String(raw || '').trim().toUpperCase();
  if (!/^[0-9A-F]{4}-[0-9A-F]{4}$/.test(code)) { toast('Enter the code as XXXX-XXXX.'); return; }
  stopVerifyCam();
  $('verifyCam').classList.add('hidden');
  const out = $('verifyResult');
  out.classList.remove('hidden', 'v-good', 'v-bad', 'v-warn');
  $('verifyRescan').classList.remove('hidden');
  const b = sales.find(x => x.verify === code);
  if (b && b.voided) {
    out.classList.add('v-bad');
    out.innerHTML = '<b>✗ Code matches VOIDED bill #' + esc(billNo(b)) + '</b><br>'
      + 'Cancelled — not valid for payment. Original total ' + money(b.total) + '.';
    $('verifyHint').textContent = '';
  } else if (b) {
    out.classList.add('v-good');
    out.innerHTML = '<b>✓ Code belongs to your bill #' + esc(billNo(b)) + '</b><br>'
      + esc(b.cust || 'Walk-in') + ' · ' + esc(fmtDate(b.iso)) + ' · Total <b>' + money(b.total) + '</b>';
    $('verifyHint').textContent = '';
  } else {
    out.classList.add('v-warn');
    out.innerHTML = '<b>Code ' + esc(code) + ' not in your sales</b><br>The bill may be from another device — or forged.';
    $('verifyHint').textContent = '';
  }
}

// dashboard snapshot cards inside the profile menu — recomputed each time the menu opens
function renderDashboard() {
  const t = sales.filter(s => s.iso === todayIso() && !s.voided);
  const rev = t.reduce((s, b) => s + b.total, 0);
  const profit = t.reduce((s, b) => s + (b.items || []).reduce((p, it) => p + it.qty * (it.rate - (it.cost || 0)), 0), 0);
  const hasCost = t.some(b => (b.items || []).some(it => it.cost > 0));
  const cs = customerSummary();
  const due = cs.reduce((s, c) => s + c.due, 0);
  const dueN = cs.filter(c => c.due > 0).length;
  const monthRev = sales.filter(b => !b.voided && b.iso.slice(0, 7) === todayIso().slice(0, 7))
    .reduce((s, b) => s + b.total, 0);
  const cell = (lbl, val, sub, cls) =>
    '<div class="pnl-card"><span class="pnl-lbl">' + lbl + '</span>'
    + '<span class="pnl-val ' + (cls || '') + '">' + val + '</span>'
    + '<span class="pnl-sub">' + sub + '</span></div>';
  $('dashStats').innerHTML =
    cell('Today\'s sales', money(rev), t.length + (t.length === 1 ? ' bill' : ' bills'))
    + cell('Today\'s profit', hasCost ? money(profit) : '—', hasCost ? 'from item costs' : 'set item cost to see', 'pnl-green')
    + cell('Udhaar pending', money(due), dueN ? dueN + (dueN === 1 ? ' customer' : ' customers') : 'all settled', due ? 'due-amt' : '')
    + cell('This month', money(monthRev), 'revenue so far');
}

