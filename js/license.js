'use strict';
/* ---------- activation ---------- */

async function sha256hex(s) {
  const buf = await crypto.subtle.digest('SHA-256', new TextEncoder().encode(s));
  return [...new Uint8Array(buf)].map(b => b.toString(16).padStart(2, '0')).join('');
}

/* ---------- bill tamper-proof (verify code + QR) ---------- */

// short keyed checksum of the bill's real contents — editing the PDF can't reproduce it
async function billVerify(b) {
  const s = [b.no, b.rev || 0, b.iso, b.cust || '',
    (b.items || []).map(i => i.name + i.qty + i.unit + i.rate).join('|'), b.total].join('~');
  const h = await sha256hex(settings.verifyKey + '~' + s);
  return h.slice(0, 4).toUpperCase() + '-' + h.slice(4, 8).toUpperCase();
}

// stamp the code onto a saved bill once the hash resolves
function stampVerify(b) {
  billVerify(b).then(c => { b.verify = c; saveSales(); }).catch(() => {});
}

// text baked into the QR — one fixed format so it always scans: total + code
function billQrText(d) {
  const total = Math.max(0, d.subtotal - d.discount);
  return 'MBILL - ' + (d.shopName || 'Vegetable Shop') + '\n'
    + 'Inv ' + d.no + (d.rev ? '-R' + d.rev : '') + ' - ' + d.date + (d.custName ? ' - ' + d.custName : '') + '\n'
    + 'TOTAL ' + pdfMoney(total) + ' - Code ' + (d.verify || '') + ' - Shop ' + shopNo();
}

// stamp the shop seal left of the verify QR, bottom band on EVERY page
function stampPdfQr(doc, qrText, code) {
  if (typeof qrcode !== 'function' || !code) return;
  const W = doc.internal.pageSize.getWidth(), H = doc.internal.pageSize.getHeight();
  const M = W > 100 ? 14 : 5;
  const qx = W - M - 28, qy = H - 54;
  const sx = Math.max(M + 16, qx - 28); // seal left of the QR with ~12mm gap
  const shop = { shopName: settings.shopName, shopPhone: settings.shopPhone };
  for (let i = 1; i <= doc.getNumberOfPages(); i++) {
    doc.setPage(i);
    drawSeal(doc, shop, sx, qy + 14);
    drawQr(doc, qrText, qx, qy, 28);
    doc.setFont('helvetica', 'normal');
    doc.setFontSize(7.5);
    doc.text('Scan to verify · ' + code, qx + 14, qy + 31.5, { align: 'center' });
  }
}

// verify code + QR text for a generated report (day sales, stock, month, ...)
async function reportStamp(kind, summary) {
  const h = await sha256hex(settings.verifyKey + '~' + kind + '~' + summary);
  const code = h.slice(0, 4).toUpperCase() + '-' + h.slice(4, 8).toUpperCase();
  return {
    code,
    text: 'MBILL - ' + (settings.shopName || 'Vegetable Shop') + '\n'
      + kind + ' - ' + summary + '\nCode ' + code + ' - Shop ' + shopNo()
  };
}

// round shop seal — name curved in the ring channel, phone across the inner circle
function drawSeal(doc, d, sx, sy) {
  const sr = 16, rt = sr - 2.6;
  try { doc.setGState(new doc.GState({ opacity: 0.55 })); } catch (e) { /* older jsPDF */ }
  doc.setDrawColor(20, 60, 170);
  doc.setLineWidth(0.7); doc.circle(sx, sy, sr);
  doc.setLineWidth(0.3); doc.circle(sx, sy, sr - 5.2);
  doc.setTextColor(20, 60, 170);
  const nm = sealName(d.shopName), n = nm.length;
  const a0 = 195, a1 = 345; // name arc across the top, left → right
  const arcLen = rt * (a1 - a0) * Math.PI / 180;
  doc.setFont('helvetica', 'bold');
  doc.setFontSize(Math.min(6.5, arcLen / (n * 0.24))); // shrink to fit the arc
  if (hasUniText(nm)) { // shaped script can't arc per-char — straight line inside the ring
    doc.setTextColor(20, 60, 170);
    smartText(doc, nm, sx, sy - 4, { align: 'center', baseline: 'middle' });
  } else for (let i = 0; i < n; i++) {
    const th = (a0 + (a1 - a0) * (n === 1 ? 0.5 : i / (n - 1)));
    const rad = th * Math.PI / 180;
    doc.text(nm[i], sx + rt * Math.cos(rad), sy + rt * Math.sin(rad),
      { align: 'center', baseline: 'middle', angle: 270 - th });
  }
  if (d.shopPhone) { // phone straight across the inner circle
    const ph = String(d.shopPhone);
    doc.setFontSize(7);
    const pw = doc.getTextWidth(ph), innerW = 2 * (sr - 5.2) - 3;
    if (pw > innerW) doc.setFontSize(7 * innerW / pw);
    doc.text(ph, sx, sy, { align: 'center', baseline: 'middle' });
  }
  // side dots marking the ends of the name arc
  doc.setFontSize(7);
  doc.text('·', sx + rt, sy, { align: 'center', baseline: 'middle' });
  doc.text('·', sx - rt, sy, { align: 'center', baseline: 'middle' });
  try { doc.setGState(new doc.GState({ opacity: 1 })); } catch (e) { /* older jsPDF */ }
  doc.setTextColor(0, 0, 0);
}

// text that needs script shaping (Telugu, Hindi, …) — jsPDF's fonts are Latin-only,
// so the browser's canvas renders it (proper shaping) and it's drawn in as an image
function hasUniText(s) {
  return /[^\x00-\xFF]/.test(Array.isArray(s) ? s.join('') : String(s));
}

function smartText(doc, str, x, y, o) {
  if (Array.isArray(str)) { // splitTextToSize output — draw line by line
    const lh = doc.getLineHeight();
    str.forEach((l, i) => smartText(doc, l, x, y + i * lh, o));
    return;
  }
  if (!hasUniText(str)) { doc.text(str, x, y, o); return; }
  str = String(str);
  const S = 4, pt2px = 96 / 72, mmPerPx = 25.4 / 96;
  const pt = doc.getFontSize ? doc.getFontSize() : 10;
  let bold = false;
  try { bold = (doc.internal.getFont().fontStyle || '').toLowerCase() === 'bold'; } catch (e) {}
  let color = '#000000';
  try {
    const c = doc.getTextColor();
    if (typeof c === 'string') color = c[0] === '#' ? c : '#000000';
  } catch (e) {}
  const px = pt * pt2px * S;
  const cv = document.createElement('canvas');
  const g = cv.getContext('2d');
  g.font = (bold ? 'bold ' : '') + px + 'px system-ui, sans-serif';
  const m = g.measureText(str);
  const asc = m.actualBoundingBoxAscent || px * 0.8;
  const desc = m.actualBoundingBoxDescent || px * 0.25;
  cv.width = Math.max(1, Math.ceil(m.width));
  cv.height = Math.max(1, Math.ceil(asc + desc));
  g.font = (bold ? 'bold ' : '') + px + 'px system-ui, sans-serif';
  g.textBaseline = 'alphabetic';
  g.fillStyle = color;
  g.fillText(str, 0, asc);
  const wMm = cv.width / S * mmPerPx, hMm = cv.height / S * mmPerPx;
  const ascMm = asc / S * mmPerPx;
  let dx = x;
  if (o && o.align === 'center') dx = x - wMm / 2;
  else if (o && o.align === 'right') dx = x - wMm;
  const top = (o && o.baseline === 'middle') ? y - hMm / 2 : y - ascMm;
  doc.addImage(cv.toDataURL('image/png'), 'PNG', dx, top, wMm, hMm);
}

// preload + rasterize the app icon once — stamped at the center of every QR (ECC 'H' keeps it scannable)
let logoImg = null, logoPng = null;
(function () {
  const img = new Image();
  img.onload = () => {
    logoImg = img;
    try {
      const c = document.createElement('canvas');
      c.width = c.height = 256;
      c.getContext('2d').drawImage(img, 0, 0, 256, 256);
      logoPng = c.toDataURL('image/png');
    } catch (e) { /* logo optional */ }
  };
  img.src = 'icon.svg';
})();

// draw a QR code into the PDF at (x, y) with the given mm size
function drawQr(doc, data, x, y, size) {
  try {
    const qr = qrcode(0, 'H'); // high ECC → center logo can be stamped and the QR still scans
    qr.addData(data);
    qr.make();
    const n = qr.getModuleCount(), s = size / n;
    doc.setFillColor(255, 255, 255);
    doc.rect(x - 1.5, y - 1.5, size + 3, size + 3, 'F'); // quiet zone
    doc.setFillColor(0, 0, 0);
    for (let r = 0; r < n; r++) for (let c = 0; c < n; c++)
      if (qr.isDark(r, c)) doc.rect(x + c * s, y + r * s, s + 0.05, s + 0.05, 'F');
    if (logoPng) {
      const box = size * 0.22, pad = size * 0.035;
      const lx = x + (size - box) / 2, ly = y + (size - box) / 2;
      doc.setFillColor(255, 255, 255);
      doc.roundedRect(lx - pad, ly - pad, box + 2 * pad, box + 2 * pad, 1.6, 1.6, 'F');
      doc.addImage(logoPng, 'PNG', lx, ly, box, box);
    }
  } catch (e) { /* QR optional — skip if the lib isn't loaded */ }
}

// same QR as a canvas for the review page / print slip
function qrCanvas(data, px) {
  const qr = qrcode(0, 'H');
  qr.addData(data);
  qr.make();
  const n = qr.getModuleCount(), k = Math.max(1, Math.floor(px / n));
  const cv = document.createElement('canvas');
  cv.width = cv.height = n * k;
  const g = cv.getContext('2d');
  g.fillStyle = '#fff'; g.fillRect(0, 0, cv.width, cv.height);
  g.fillStyle = '#000';
  for (let r = 0; r < n; r++) for (let c = 0; c < n; c++)
    if (qr.isDark(r, c)) g.fillRect(c * k, r * k, k, k);
  if (logoImg) {
    const box = Math.round(cv.width * 0.22), pad = Math.round(cv.width * 0.035);
    const lx = (cv.width - box) / 2, ly = (cv.height - box) / 2;
    g.fillStyle = '#fff';
    if (g.roundRect) { g.beginPath(); g.roundRect(lx - pad, ly - pad, box + 2 * pad, box + 2 * pad, pad * 2); g.fill(); }
    else g.fillRect(lx - pad, ly - pad, box + 2 * pad, box + 2 * pad);
    g.drawImage(logoImg, lx, ly, box, box);
  }
  return cv;
}

