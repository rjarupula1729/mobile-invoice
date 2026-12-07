'use strict';

const APP_VERSION = 'v1.0';
const PDF_FOOTER = 'Mbill ' + APP_VERSION + ' © ' + new Date().getFullYear() + ' MaanukotaGenNext';
const LICENSE_ENABLED = true; // flip to false + push to disable the activation lock



const $ = (id) => document.getElementById(id);

const VEGETABLES = [
  'Tomato', 'Onion', 'Potato', 'Carrot', 'Beans', 'Cabbage', 'Cauliflower',
  'Brinjal', 'Okra', 'Green Peas', 'Spinach', 'Coriander', 'Green Chilli',
  'Ginger', 'Garlic', 'Lemon', 'Cucumber', 'Capsicum', 'Beetroot',
  'Bottle Gourd', 'Bitter Gourd', 'Pumpkin', 'Radish', 'Drumstick',
  'Curry Leaves', 'Mint', 'Banana', 'Coconut', 'Sweet Potato', 'Mushroom'
];

const LS = {
  settings: 'ci_settings', draft: 'ci_draft', counter: 'ci_counter',
  customVeg: 'ci_custom_veg', sales: 'ci_sales', rates: 'ci_rates',
  license: 'ci_license', hiddenVeg: 'ci_hidden_veg', auth: 'ci_auth', licUntil: 'ci_lic_until',
  device: 'ci_device', shop: 'ci_shop', exp: 'ci_exp'
};

let settings = { shopName: '', shopOwner: '', shopTagline: '', shopTagline2: '', shopAddress: '', shopPhone: '', currency: 'Rs' };
let items = [];
let invoiceCounter = 1;
let customVeg = [];
let hiddenVeg = []; // built-in quick-pick items the user dropped
let sales = []; // completed bills: {no, iso, time, cust, items, subtotal, discount, total}
let billRecorded = false; // current bill already logged to today's sales
let vegRates = {}; // last billed {rate, unit} per item name (lowercase key)
let previewData = null; // invoice data currently shown in the review modal
let lastBilled = null; // last confirmed bill — sharable until New Invoice
let lastArchived = null; // snapshot of the bill as last saved to today's sales
let editingSale = null; // sale being edited in place — Bill updates it, no new invoice

const billNo = b => b.no + (b.rev ? '-R' + b.rev : ''); // 12 → 12-R1 after first edit

// qrcode.js defaults to a Latin-1 byte map — switch it to real UTF-8 so names/marks encode correctly
if (typeof qrcode === 'function') qrcode.stringToBytes = s => [...new TextEncoder().encode(s)];
let skipAdvance = false; // edit saved → next Done shouldn't consume an invoice number

/* ---------- persistence ---------- */

function saveAll() {
  localStorage.setItem(LS.settings, JSON.stringify(settings));
  localStorage.setItem(LS.draft, JSON.stringify({
    items,
    custName: $('custName').value,
    custPhone: $('custPhone').value,
    discount: $('discount').value,
    cash: $('cashIn').value,
    credit: $('udhaar').checked
  }));
}

function loadAll() {
  try {
    const s = JSON.parse(localStorage.getItem(LS.settings));
    if (s) settings = { ...settings, ...s };
    if (!settings.verifyKey) { // per-install secret used to sign bill verify codes
      const a = new Uint8Array(16);
      crypto.getRandomValues(a);
      settings.verifyKey = [...a].map(x => x.toString(16).padStart(2, '0')).join('');
    }
  } catch (e) {}
  invoiceCounter = parseInt(localStorage.getItem(LS.counter), 10) || 1;
  try {
    const cv = JSON.parse(localStorage.getItem(LS.customVeg));
    if (Array.isArray(cv)) customVeg = cv;
  } catch (e) {}
  try {
    const hv = JSON.parse(localStorage.getItem(LS.hiddenVeg));
    if (Array.isArray(hv)) hiddenVeg = hv;
  } catch (e) {}
  try {
    const r = JSON.parse(localStorage.getItem(LS.rates));
    if (r && typeof r === 'object') vegRates = r;
  } catch (e) {}
  try {
    const d = JSON.parse(localStorage.getItem(LS.draft));
    if (d) {
      items = Array.isArray(d.items) ? d.items : [];
      $('custName').value = d.custName || '';
      $('custPhone').value = d.custPhone || '';
      $('discount').value = d.discount || '';
      $('cashIn').value = d.cash || '';
      $('udhaar').checked = !!d.credit;
    }
  } catch (e) {}
}

/* ---------- helpers ---------- */

function money(n) {
  return (settings.currency || 'Rs') + ' ' + Number(n || 0).toFixed(2);
}

function pdfMoney(n) {
  // jsPDF standard fonts only support Latin-1; fall back to "Rs" for symbols like ₹
  const sym = [...(settings.currency || 'Rs')].every(c => c.codePointAt(0) <= 0xff)
    ? settings.currency : 'Rs';
  return sym + ' ' + Number(n || 0).toFixed(2);
}

function num(v) {
  const n = parseFloat(v);
  return isNaN(n) || n < 0 ? 0 : n;
}

const MONTHS = ['Jan','Feb','Mar','Apr','May','Jun','Jul','Aug','Sep','Oct','Nov','Dec'];

function fmtDate(iso) {
  const m = String(iso).match(/^(\d{4})-(\d{2})-(\d{2})/);
  return m ? m[3] + '-' + MONTHS[+m[2] - 1] + '-' + m[1] : iso;
}

function fmtMonth(ym) {
  const m = String(ym).match(/^(\d{4})-(\d{2})/);
  return m ? MONTHS[+m[2] - 1] + ' ' + m[1] : ym;
}

function todayIso() {
  const d = new Date();
  return d.getFullYear() + '-' + String(d.getMonth() + 1).padStart(2, '0') +
    '-' + String(d.getDate()).padStart(2, '0');
}

function setStatus(msg, cls) {
  const el = $('statusMsg');
  el.textContent = msg || '';
  el.className = 'status center ' + (cls || 'muted');
}

// floating message that vanishes on its own — for quick warnings
let toastTimer = null;
function toast(msg) {
  const t = $('toast');
  t.textContent = msg;
  t.classList.remove('hidden');
  clearTimeout(toastTimer);
  toastTimer = setTimeout(() => t.classList.add('hidden'), 2000);
}

/* ---------- rendering ---------- */

function renderSettings() {
  $('shopName').value = settings.shopName;
  $('shopOwner').value = settings.shopOwner || '';
  $('shopTagline').value = settings.shopTagline || '';
  $('shopTagline2').value = settings.shopTagline2 || '';
  $('shopAddress').value = settings.shopAddress;
  $('shopPhone').value = settings.shopPhone;
  $('currency').value = settings.currency;
  $('pmShop').textContent = settings.shopName || 'No shop name set';
  const lic = localStorage.getItem(LS.license);
  const until = localStorage.getItem(LS.licUntil);
  $('pmLic').textContent = 'ShopNo: ' + shopNo() + (until ? ' · till ' + fmtDate(until) : '');
}

// one identity tag per install: issued shop serial (V0001…) + device id — shown in profile,
// stamped inside every QR so a scanned bill tells you which shop generated it.
// The serial is assigned at key-mint time (truly unique); the device tail keeps it
// unique even if one key is used on several devices.
function shopNo() {
  const lic = localStorage.getItem(LS.license);
  const head = localStorage.getItem(LS.shop)
    || (lic && lic !== 'ok' ? lic.slice(0, 4).toUpperCase() : lic === 'ok' ? 'OKAY' : 'GUEST');
  return head + '-' + deviceId();
}

// unique per-device install id — generated once, survives restarts, never backed up
// (a restored device is a different device). 12 hex chars = ~280 trillion combos,
// so two installs colliding is effectively impossible without a central registry.
function deviceId() {
  let d = localStorage.getItem(LS.device);
  if (!d || d.length < 12) { // regenerate once if an old short id is present
    const b = new Uint8Array(6);
    crypto.getRandomValues(b);
    d = [...b].map(x => x.toString(16).padStart(2, '0')).join('').toUpperCase();
    localStorage.setItem(LS.device, d);
  }
  return d;
}

function renderItems() {
  const list = $('itemsList');
  list.innerHTML = '';
  items.forEach((it, i) => {
    const row = document.createElement('div');
    row.className = 'item-row';

    const name = document.createElement('div');
    name.className = 'name';
    name.textContent = it.name;

    const qty = document.createElement('input');
    qty.type = 'number'; qty.min = '0'; qty.step = 'any';
    qty.value = it.qty;
    qty.title = 'Quantity (' + it.unit + ')';
    qty.addEventListener('change', () => {
      items[i].qty = num(qty.value);
      renderTotals(); saveAll();
    });
    const qtyWrap = document.createElement('div');
    qtyWrap.className = 'qtycell';
    qtyWrap.appendChild(qty);
    const unitTag = document.createElement('span');
    unitTag.className = 'unit-tag';
    unitTag.textContent = it.unit;
    qtyWrap.appendChild(unitTag);

    const rate = document.createElement('input');
    rate.className = 'ratecell';
    rate.type = 'number'; rate.min = '0'; rate.step = 'any';
    rate.value = it.rate;
    rate.title = 'Rate per ' + it.unit;
    rate.addEventListener('change', () => {
      items[i].rate = num(rate.value);
      renderTotals(); saveAll();
    });

    const amt = document.createElement('div');
    amt.className = 'amount';
    amt.dataset.idx = i;
    amt.textContent = (it.qty * it.rate).toFixed(2);

    const rm = document.createElement('button');
    rm.className = 'remove-btn';
    rm.type = 'button';
    rm.textContent = '×';
    rm.title = 'Remove item';
    rm.addEventListener('click', () => {
      items.splice(i, 1);
      renderItems(); renderTotals(); saveAll();
    });

    row.append(name, qtyWrap, rate, amt, rm);
    list.appendChild(row);
  });
  $('emptyMsg').classList.toggle('hidden', items.length > 0);
  $('itemCount').textContent = items.length ? '(' + items.length + ')' : '';
}

function renderTotals() {
  let sub = 0;
  items.forEach((it, i) => {
    const amt = it.qty * it.rate;
    sub += amt;
    const el = document.querySelector('.amount[data-idx="' + i + '"]');
    if (el) el.textContent = amt.toFixed(2);
  });
  const disc = num($('discount').value);
  const total = Math.max(0, sub - disc);
  $('subtotal').textContent = money(sub);
  $('grandTotal').textContent = money(total);
  const hasCash = $('cashIn').value.trim() !== '';
  $('changeRow').classList.toggle('hidden', !hasCash);
  if (hasCash) {
    const ch = num($('cashIn').value) - total;
    $('changeAmt').textContent = money(ch);
    $('changeAmt').classList.toggle('neg', ch < 0);
  }
}

/* ---------- item entry ---------- */

function addItem() {
  const name = $('itemName').value.trim().replace(/\s+/g, ' ');
  const qty = num($('itemQty').value);
  const rate = num($('itemRate').value);
  if (!name) { setStatus('Enter an item name.', 'err'); $('itemName').focus(); return; }
  if (qty <= 0) { setStatus('Enter a quantity.', 'err'); $('itemQty').focus(); return; }
  const lc = name.toLowerCase();
  const cost = num($('itemCost').value) || (vegRates[lc] || {}).cost || 0; // cost = purchase price, for profit
  items.push({ name, qty, unit: $('itemUnit').value, rate, cost });
  // remember this price — it's the day's market rate until changed
  if (rate > 0) {
    vegRates[lc] = { rate, unit: $('itemUnit').value, cost };
    localStorage.setItem(LS.rates, JSON.stringify(vegRates));
  }
  // auto-add new items to quick pick so they become one-tap chips
  if (addVegName(name)) buildQuickItems();
  $('itemName').value = ''; $('itemQty').value = ''; $('itemRate').value = ''; $('itemCost').value = '';
  $('itemName').focus();
  renderItems(); renderTotals(); saveAll();
  setStatus('', '');
}

function allVeg() {
  return VEGETABLES.filter(v => !hiddenVeg.includes(v.toLowerCase())).concat(customVeg);
}

// add a name to quick pick — restores a dropped built-in or stores a custom.
// returns true if the list changed
function addVegName(name) {
  const lc = name.toLowerCase();
  if (hiddenVeg.includes(lc)) {
    hiddenVeg = hiddenVeg.filter(h => h !== lc);
    localStorage.setItem(LS.hiddenVeg, JSON.stringify(hiddenVeg));
    return true;
  }
  if (allVeg().some(v => v.toLowerCase() === lc)) return false;
  customVeg.push(name);
  localStorage.setItem(LS.customVeg, JSON.stringify(customVeg));
  return true;
}

// fill rate + unit from the last bill that sold this item
function prefillRate(name) {
  const r = vegRates[String(name).trim().toLowerCase()];
  if (!r) return;
  if (r.unit) $('itemUnit').value = r.unit;
  if (r.rate != null) $('itemRate').value = r.rate;
  if (r.cost > 0) $('itemCost').value = r.cost;
}

function buildQuickItems() {
  const wrap = $('quickItems');
  wrap.innerHTML = '';
  allVeg().forEach(v => {
    const chip = document.createElement('button');
    chip.type = 'button';
    const isCustom = customVeg.some(c => c.toLowerCase() === v.toLowerCase());
    chip.className = 'chip' + (isCustom ? ' custom' : '');
    chip.textContent = v;
    chip.addEventListener('click', () => {
      $('itemName').value = v;
      prefillRate(v);
      $('itemQty').focus();
    });
    const x = document.createElement('span');
    x.className = 'chip-x';
    x.textContent = '×';
    x.title = 'Remove "' + v + '" from list';
    x.addEventListener('click', (e) => {
      e.stopPropagation();
      if (isCustom) {
        customVeg = customVeg.filter(c => c.toLowerCase() !== v.toLowerCase());
        localStorage.setItem(LS.customVeg, JSON.stringify(customVeg));
      } else {
        hiddenVeg.push(v.toLowerCase());
        localStorage.setItem(LS.hiddenVeg, JSON.stringify(hiddenVeg));
      }
      buildQuickItems();
    });
    chip.appendChild(x);
    wrap.appendChild(chip);
  });
}

/* ---------- PDF ---------- */

function invoiceData() {
  return {
    shopName: settings.shopName || 'Vegetable Shop',
    shopOwner: settings.shopOwner,
    shopTagline: settings.shopTagline,
    shopTagline2: settings.shopTagline2,
    shopAddress: settings.shopAddress,
    shopPhone: settings.shopPhone,
    no: $('invoiceNo').value.trim() || String(invoiceCounter),
    iso: $('invoiceDate').value || todayIso(),
    date: fmtDate($('invoiceDate').value || new Date().toISOString().slice(0, 10)),
    custName: $('custName').value.trim(),
    custPhone: $('custPhone').value.trim(),
    items,
    discount: num($('discount').value),
    cash: num($('cashIn').value),
    subtotal: items.reduce((s, it) => s + it.qty * it.rate, 0),
    credit: $('udhaar').checked,
    rev: editingSale ? (editingSale.rev || 0) + 1 : 0, // upcoming revision while editing
    edits: editingSale ? (editingSale.edits || []) : [], // past revision remarks
    remark: editingSale ? $('billRemark').value.trim() : ''
  };
}

// seal text — cap at ~20 letters, cut at a word boundary
function sealName(name) {
  const nm = (name || '').toUpperCase().trim();
  return nm.length <= 20 ? nm : nm.slice(0, 20).replace(/\s+\S*$/, '');
}

function buildPdf(d) {
  const { jsPDF } = window.jspdf;
  const W = 210, M = 14; // A4 width, 14mm margins
  const inner = W - 2 * M;
  const BOTTOM = 282; // leave ~15mm bottom margin

  function layout(doc, draw) {
    let y = 22;
    const font = (style, size) => { doc.setFont('helvetica', style); doc.setFontSize(size); };
    const text = (t, x, yy, o) => { if (draw) smartText(doc, t, x, yy, o); };
    const page = h => { if (draw && y + h > BOTTOM) { doc.addPage(); y = 18; } };
    const rule = () => {
      if (draw) { doc.setDrawColor(170); doc.setLineWidth(0.3); doc.line(M, y, W - M, y); }
      y += 5;
    };

    // cash-memo header — title, proprietor block top-right; whole header block prints blue
    if (draw) doc.setTextColor(20, 60, 170);
    font('bold', 11);
    text('CASH MEMO', W / 2, y, { align: 'center' });
    font('normal', 8.5);
    if (d.shopOwner) text('Prop: ' + d.shopOwner, W - M, y, { align: 'right' });
    y += 4.2;
    if (d.shopPhone) { text('Cell: ' + d.shopPhone, W - M, y, { align: 'right' }); y += 1.6; }
    font('bold', 16);
    doc.splitTextToSize(d.shopName.toUpperCase(), inner).forEach(l => {
      text(l, W / 2, y, { align: 'center' }); y += 6.5;
    });
    font('normal', 9.5);
    if (d.shopTagline) {
      doc.splitTextToSize(d.shopTagline, inner).forEach(l => {
        text(l, W / 2, y, { align: 'center' }); y += 4.4;
      });
    }
    if (d.shopTagline2) {
      font('bold', 12); // second speciality line — between shop name and line 1
      doc.splitTextToSize(d.shopTagline2, inner).forEach(l => {
        text(l, W / 2, y, { align: 'center' }); y += 5.4;
      });
      font('normal', 9.5);
    }
    if (d.shopAddress) {
      doc.splitTextToSize(d.shopAddress, inner).forEach(l => {
        text(l, W / 2, y, { align: 'center' }); y += 4.4;
      });
    }
    if (draw) doc.setTextColor(0, 0, 0);
    y += 2;
    rule();

    // meta
    font('normal', 10);
    text('Invoice: ' + d.no + (d.rev ? '-R' + d.rev : ''), M, y);
    text('Date: ' + d.date, W - M, y, { align: 'right' });
    y += 5;
    if (d.custName) { text('Customer: ' + d.custName, M, y); y += 5; }
    rule();

    // items grid — bordered rows & columns like a printed bill book
    const bx = [M, M + 11, 112, 140, 166, W - M]; // edges: No | Item | Qty | Rate | Amt
    const head = () => {
      if (draw) {
        doc.setDrawColor(120); doc.setLineWidth(0.4);
        doc.line(bx[0], y - 1, bx[5], y - 1);
        bx.forEach(x => doc.line(x, y - 1, x, y + 5.4));
        doc.line(bx[0], y + 5.4, bx[5], y + 5.4);
      }
      font('bold', 9.5);
      text('No', (bx[0] + bx[1]) / 2, y + 2.6, { align: 'center' });
      text('Item', bx[1] + 1.5, y + 2.6);
      text('Qty', bx[3] - 2, y + 2.6, { align: 'right' });
      text('Rate', bx[4] - 2, y + 2.6, { align: 'right' });
      text('Amt', bx[5] - 2, y + 2.6, { align: 'right' });
      y += 5.4;
    };
    head();
    font('normal', 9.5);
    d.items.forEach((it, i) => {
      const lines = doc.splitTextToSize(it.name, bx[2] - bx[1] - 3);
      const rh = lines.length * 4.4 + 3;
      if (y + rh > BOTTOM) { doc.addPage(); y = 18; head(); font('normal', 9.5); }
      if (draw) {
        doc.setLineWidth(0.25);
        bx.forEach(x => doc.line(x, y, x, y + rh));
        doc.line(bx[0], y + rh, bx[5], y + rh);
      }
      text(String(i + 1), (bx[0] + bx[1]) / 2, y + 3.6, { align: 'center' });
      text(lines, bx[1] + 1.5, y + 3.6);
      text(it.qty + ' ' + it.unit, bx[3] - 2, y + 3.6, { align: 'right' });
      text(it.rate.toFixed(2), bx[4] - 2, y + 3.6, { align: 'right' });
      text((it.qty * it.rate).toFixed(2), bx[5] - 2, y + 3.6, { align: 'right' });
      y += rh;
    });
    y += 4;

    // totals
    const total = Math.max(0, d.subtotal - d.discount);
    page(20);
    text('Subtotal', M, y);
    text(pdfMoney(d.subtotal), W - M, y, { align: 'right' });
    y += 5;
    if (d.discount > 0) {
      text('Discount', M, y);
      text('- ' + pdfMoney(d.discount), W - M, y, { align: 'right' });
      y += 5;
    }
    font('bold', 13);
    text('TOTAL', M, y + 0.5);
    text(pdfMoney(total), W - M, y + 0.5, { align: 'right' });
    y += 7;
    if (d.cash > 0) {
      font('normal', 10);
      text('Cash', M, y);
      text(pdfMoney(d.cash), W - M, y, { align: 'right' });
      y += 5;
      if (d.cash - total > 0) {
        text('Balance', M, y);
        text(pdfMoney(d.cash - total), W - M, y, { align: 'right' });
        y += 5;
      }
    }
    if (d.credit) {
      const due = Math.max(0, total - (d.cash || 0));
      font('bold', 10);
      if (due > 0) { text('UDHAAR DUE', M, y); text(pdfMoney(due), W - M, y, { align: 'right' }); }
      else text('UDHAAR — pay later', M, y);
      y += 5;
    }
    const revLines = (d.edits || []).map((ed, i) => 'Rev R' + (i + 1) + (ed.remark ? ' — ' + ed.remark : ''));
    if (d.rev > revLines.length && d.remark) revLines.push('Rev R' + d.rev + ' — ' + d.remark);
    if (revLines.length) {
      font('normal', 9);
      revLines.forEach(r => { text(r, M, y); y += 5; });
    }

    if (y > 268) doc.addPage();
    y = 276; // pin the closing block to the page bottom
    rule();
    font('normal', 9.5);
    text('Thank you! Visit again.', W / 2, y, { align: 'center' });
    font('normal', 8);
    text(PDF_FOOTER, W / 2, 288, { align: 'center' });
  }

  const doc = new jsPDF({ unit: 'mm', format: 'a4', orientation: 'portrait' });
  layout(doc, true);

  // seal left of the verify QR — stamped bottom-right on EVERY page
  stampPdfQr(doc, billQrText(d), d.verify);
  if (d.voided) { // re-shared voided bill — mark it clearly
    const H = doc.internal.pageSize.getHeight();
    for (let i = 1; i <= doc.getNumberOfPages(); i++) {
      doc.setPage(i);
      try { doc.setGState(new doc.GState({ opacity: 0.18 })); } catch (e) { /* older jsPDF */ }
      doc.setTextColor(190, 30, 30);
      doc.setFont('helvetica', 'bold');
      doc.setFontSize(64);
      doc.text('VOID', W / 2, H / 2, { align: 'center', angle: 45 });
      try { doc.setGState(new doc.GState({ opacity: 1 })); } catch (e) { /* older jsPDF */ }
      doc.setTextColor(0, 0, 0);
    }
  }

  const cust = (d.custName || '').toLowerCase().replace(/[^\p{L}\p{N}\p{M}]+/gu, '-').replace(/^-+|-+$/g, '');
  const no = d.no + (d.rev ? '-R' + d.rev : '');
  const fileName = (cust ? cust + '-' : '') + 'invoice-' + no + '.pdf';
  return { blob: doc.output('blob'), fileName, doc };
}

/* ---------- review ---------- */

function esc(s) {
  return String(s).replace(/[&<>"']/g, c =>
    ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
}

function showReview(d) {
  if (!d.items.length) { toast('Add at least one item to the bill first.'); return; }
  previewData = d;
  const total = Math.max(0, d.subtotal - d.discount);

  let h = '<div class="r-headrow"><span class="r-prop">'
    + (d.shopOwner ? 'Prop: ' + esc(d.shopOwner) : '')
    + (d.shopOwner && d.shopPhone ? '<br>' : '')
    + (d.shopPhone ? 'Cell: ' + esc(d.shopPhone) : '')
    + '</span>CASH MEMO</div>';
  h += '<div class="r-shop">' + esc(d.shopName) + '</div>';
  if (d.shopTagline) h += '<div class="r-sub">' + esc(d.shopTagline) + '</div>';
  if (d.shopTagline2) h += '<div class="r-sub r-tag2">' + esc(d.shopTagline2) + '</div>';
  if (d.shopAddress) h += '<div class="r-sub">' + esc(d.shopAddress) + '</div>';
  h += '<div class="r-dash"></div>';
  h += '<div class="r-row"><span>Invoice: ' + esc(d.no + (d.rev ? '-R' + d.rev : '')) + '</span><span>' + esc(d.date) + '</span></div>';
  if (d.custName) h += '<div>Customer: ' + esc(d.custName) + '</div>';
  if (d.voided) h += '<div class="r-void">VOID — bill cancelled</div>';
  h += '<div class="r-dash"></div>';
  h += '<table class="grid"><tr><th>No</th><th>Item</th><th class="r">Qty</th><th class="r">Rate</th><th class="r">Amt</th></tr>';
  d.items.forEach((it, i) => {
    h += '<tr><td class="c0">' + (i + 1) + '</td><td class="c1">' + esc(it.name) + '</td>'
      + '<td class="r c2">' + it.qty + ' ' + esc(it.unit) + '</td>'
      + '<td class="r c3">' + it.rate.toFixed(2) + '</td>'
      + '<td class="r c4">' + (it.qty * it.rate).toFixed(2) + '</td></tr>';
  });
  h += '</table><div class="r-dash"></div>';
  h += '<div class="r-row"><span>Subtotal</span><span>' + esc(money(d.subtotal)) + '</span></div>';
  if (d.discount > 0) {
    h += '<div class="r-row"><span>Discount</span><span>- ' + esc(money(d.discount)) + '</span></div>';
  }
  h += '<div class="r-row r-total"><span>TOTAL</span><span>' + esc(money(total)) + '</span></div>';
  if (d.cash > 0) {
    h += '<div class="r-row"><span>Cash</span><span>' + esc(money(d.cash)) + '</span></div>';
    if (d.cash - total > 0) h += '<div class="r-row"><span>Balance</span><span>' + esc(money(d.cash - total)) + '</span></div>';
  }
  if (d.credit) {
    const due = Math.max(0, total - (d.cash || 0));
    h += due > 0
      ? '<div class="r-row r-total"><span>UDHAAR DUE</span><span>' + esc(money(due)) + '</span></div>'
      : '<div class="r-row r-total"><span>UDHAAR</span><span>pay later</span></div>';
  }
  (d.edits || []).forEach((ed, i) => {
    h += '<div class="r-row"><span>Rev R' + (i + 1) + '</span><span>' + esc(ed.remark || '') + '</span></div>';
  });
  if (d.rev > (d.edits || []).length && d.remark)
    h += '<div class="r-row"><span>Rev R' + d.rev + '</span><span>' + esc(d.remark) + '</span></div>';
  const nmU = sealName(d.shopName), nCh = nmU.length;
  const sealFs = Math.min(9, 78 / Math.max(10, nCh * 0.55)); // shrink to fit the arc
  let sealChars = '';
  for (let i = 0; i < nCh; i++) {
    const ang = -80 + 160 * (nCh === 1 ? 0.5 : i / (nCh - 1));
    sealChars += '<i style="transform:translate(-50%,-50%) rotate(' + ang.toFixed(1) + 'deg) translateY(-31px)">'
      + esc(nmU[i]) + '</i>';
  }
  if (d.shopPhone) { // phone straight across the inner circle, sized to fit it
    const phFs = Math.min(8.5, 40 / (String(d.shopPhone).length * 0.6));
    sealChars += '<span class="seal-ph" style="font-size:' + phFs.toFixed(1) + 'px">' + esc(d.shopPhone) + '</span>';
  }
  sealChars += '<i style="transform:translate(-50%,-50%) rotate(90deg) translateY(-31px)">·</i>'
    + '<i style="transform:translate(-50%,-50%) rotate(270deg) translateY(-31px)">·</i>';
  h += '<div class="r-foot"><div class="r-stampline">'
    + '<div class="r-stampwrap"><div class="r-stamp" style="font-size:' + sealFs.toFixed(1) + 'px">' + sealChars + '</div></div>'
    + '<div id="rVerify"></div></div><div class="r-dash"></div>'
    + '<div class="r-thanks">Thank you! Visit again.</div>'
    + '<div class="r-thanks">' + PDF_FOOTER + '</div></div>';


  $('receiptPreview').innerHTML = h;
  billVerify({ no: d.no, rev: d.rev, iso: d.iso || todayIso(), cust: d.custName, items: d.items,
    total: Math.max(0, d.subtotal - d.discount) }).then(code => {
    const v = $('rVerify');
    if (!v || typeof qrcode !== 'function') return;
    v.className = 'r-verify';
    v.appendChild(qrCanvas(billQrText({ ...d, verify: code }), 64));
    const cap = document.createElement('div');
    cap.className = 'r-verify-cap';
    cap.textContent = 'Scan to verify · ' + code;
    v.appendChild(cap);
  }).catch(() => {});
  $('reviewModal').classList.remove('hidden');
}

function hideReview() {
  $('reviewModal').classList.add('hidden');
}

/* ---------- thermal-roll print receipt (80mm) ---------- */

// compact single-column slip for roll printers — shown only in @media print
function printSlipHtml(d) {
  const total = Math.max(0, d.subtotal - d.discount);
  const dash = '<div class="ps-dash">--------------------------------</div>';
  const row = (l, r, cls) => '<div class="ps-row ' + (cls || '') + '"><span>' + l + '</span><span>' + r + '</span></div>';
  let h = '<div class="ps-shop">' + esc(d.shopName) + '</div>';
  if (d.shopTagline) h += '<div class="ps-sub">' + esc(d.shopTagline) + '</div>';
  if (d.shopAddress) h += '<div class="ps-sub">' + esc(d.shopAddress) + '</div>';
  if (d.shopPhone) h += '<div class="ps-sub">Cell: ' + esc(d.shopPhone) + '</div>';
  h += dash;
  h += row('Inv ' + esc(d.no + (d.rev ? '-R' + d.rev : '')), esc(d.date));
  if (d.custName) h += row('Cust', esc(d.custName));
  if (d.voided) h += '<div class="ps-void">VOID — cancelled</div>';
  h += dash;
  d.items.forEach(it => {
    h += '<div class="ps-item">' + esc(it.name) + '</div>'
      + row('&nbsp;&nbsp;' + it.qty + ' ' + esc(it.unit) + ' x ' + it.rate.toFixed(2), (it.qty * it.rate).toFixed(2));
  });
  h += dash;
  h += row('Subtotal', d.subtotal.toFixed(2));
  if (d.discount > 0) h += row('Discount', '-' + d.discount.toFixed(2));
  h += row('TOTAL', total.toFixed(2), 'ps-total');
  if (d.cash > 0) {
    h += row('Cash', d.cash.toFixed(2));
    if (d.cash - total > 0) h += row('Balance', (d.cash - total).toFixed(2));
  }
  if (d.credit) h += row('UDHAAR DUE', Math.max(0, total - (d.cash || 0)).toFixed(2), 'ps-total');
  (d.edits || []).forEach((ed, i) => h += row('Rev R' + (i + 1), esc(ed.remark || '')));
  h += dash;
  if (d.verify && typeof qrcode === 'function') {
    h += '<img class="ps-qr" alt="verify QR" src="' + qrCanvas(billQrText(d), 72).toDataURL() + '">'
      + '<div class="ps-sub">Scan to verify · ' + esc(d.verify) + '</div>';
  }
  h += '<div class="ps-sub">Thank you! Visit again.</div>';
  return h;
}

async function printBill(d) {
  if (!d.items.length) { toast('Add at least one item to the bill first.'); return; }
  if (!d.verify) { // preview of an unbilled bill — compute the code like the review does
    try {
      d = { ...d, verify: await billVerify({ no: d.no, rev: d.rev, iso: d.iso || todayIso(),
        cust: d.custName, items: d.items, total: Math.max(0, d.subtotal - d.discount) }) };
    } catch (e) { /* print without the QR if hashing fails */ }
  }
  $('printSlip').innerHTML = printSlipHtml(d);
  window.print();
}

function openPdf(d) {
  if (!d.items.length) { toast('Add at least one item to the bill first.'); return; }
  const { blob } = buildPdf(d);
  window.open(URL.createObjectURL(blob), '_blank');
}

/* ---------- share / download ---------- */

// Web Share API when available (mobile share sheet → WhatsApp etc.);
// otherwise download the file and open WhatsApp so it can be attached.
// Returns 'shared' | 'downloaded' | 'abort'.
async function shareFile(blob, fileName, shareText, waPhone, forceWa) {
  const file = new File([blob], fileName, { type: 'application/pdf' });
  if (!forceWa && navigator.canShare && navigator.canShare({ files: [file] })) {
    try {
      await navigator.share({ files: [file], title: fileName, text: shareText });
      return 'shared';
    } catch (e) {
      if (e.name === 'AbortError') return 'abort';
    }
  }
  const url = URL.createObjectURL(blob);
  const a = document.createElement('a');
  a.href = url;
  a.download = fileName;
  document.body.appendChild(a);
  a.click();
  a.remove();
  setTimeout(() => URL.revokeObjectURL(url), 5000);
  const text = encodeURIComponent(
    shareText + '\n(PDF downloaded — attach it to this chat to send it.)'
  );
  window.open(waPhone ? 'https://wa.me/' + waPhone + '?text=' + text
                      : 'https://wa.me/?text=' + text, '_blank');
  return 'downloaded';
}

async function sharePdf(d) {
  if (!d.items.length) { toast('Add at least one item to the bill first.'); return; }
  if (!d.verify) d.verify = await billVerify({
    no: d.no, rev: d.rev, iso: d.iso || todayIso(), cust: d.custName, items: d.items,
    total: Math.max(0, d.subtotal - d.discount)
  });
  const { blob, fileName } = buildPdf(d);
  const total = money(Math.max(0, d.subtotal - d.discount));
  // customer contact given → target their WhatsApp chat directly (wa.me needs country code)
  let phone = (d.custPhone || '').replace(/\D/g, '');
  if (phone.length === 10) phone = '91' + phone;
  const res = await shareFile(blob, fileName, 'Invoice ' + d.no + ' — Total ' + total,
    phone, !!phone);
  if (res === 'shared') setStatus('Invoice shared.', 'ok');
  else if (res === 'downloaded') setStatus('PDF downloaded. Attach it in the WhatsApp chat that opened.', 'ok');
}

/* ---------- sales log (IndexedDB — holds years of bills, unlike 5MB localStorage) ---------- */

const IDB = { name: 'ci_db', store: 'sales' };

function openDb() {
  return new Promise((res, rej) => {
    const r = indexedDB.open(IDB.name, 1);
    r.onupgradeneeded = () => r.result.createObjectStore(IDB.store);
    r.onsuccess = () => res(r.result);
    r.onerror = () => rej(r.error);
  });
}

function saveSales() {
  openDb().then(db => {
    db.transaction(IDB.store, 'readwrite').objectStore(IDB.store)
      .put(JSON.parse(JSON.stringify(sales)), 'all');
  }).catch(() => {});
}

async function loadSales() {
  try {
    const db = await openDb();
    const all = await new Promise((res, rej) => {
      const r = db.transaction(IDB.store).objectStore(IDB.store).get('all');
      r.onsuccess = () => res(r.result);
      r.onerror = () => rej(r.error);
    });
    if (Array.isArray(all)) sales = all;
  } catch (e) {}
  // one-time migration: pick up sales left in localStorage by older versions
  if (!sales.length) {
    try {
      const sl = JSON.parse(localStorage.getItem(LS.sales));
      if (Array.isArray(sl)) { sales = sl; localStorage.removeItem(LS.sales); }
    } catch (e) {}
  }
  const cutoff = new Date(Date.now() - 2 * 365 * 864e5).toISOString().slice(0, 10);
  sales = sales.filter(s => s.iso >= cutoff); // keep ~2 years
}

// latest price per item — the day's rate memory
function rememberRates(list) {
  list.forEach(it => {
    const lc = it.name.trim().toLowerCase();
    vegRates[lc] = { rate: it.rate, unit: it.unit, cost: it.cost || (vegRates[lc] || {}).cost || 0 };
  });
  localStorage.setItem(LS.rates, JSON.stringify(vegRates));
}

function archiveCurrent() {
  if (!items.length || billRecorded) return;
  const d = invoiceData();
  const b = {
    no: d.no,
    iso: todayIso(),
    time: new Date().toTimeString().slice(0, 5),
    cust: d.custName,
    phone: d.custPhone,
    items: items.map(it => ({ name: it.name, qty: it.qty, unit: it.unit, rate: it.rate, cost: it.cost || 0 })),
    subtotal: d.subtotal,
    discount: d.discount,
    cash: d.cash,
    total: Math.max(0, d.subtotal - d.discount),
    credit: !!d.credit,
    settled: false,
    at: Date.now()
  };
  sales.push(b);
  stampVerify(b);
  rememberRates(d.items);
  billRecorded = true;
  lastArchived = { ...d, items: d.items.map(it => ({ ...it })) }; // snapshot for change detection
  saveSales();
  renderToday();
}

// true when the editor was modified after the bill was recorded —
// then the next Billing click is a new invoice, not a re-confirm
function billChanged(d, b) {
  return d.no !== b.no || d.custName !== b.custName || d.custPhone !== b.custPhone ||
    d.discount !== b.discount || d.cash !== b.cash || d.credit !== !!b.credit ||
    d.items.length !== b.items.length ||
    d.items.some((it, i) => {
      const o = b.items[i];
      return it.name !== o.name || it.qty !== o.qty || it.rate !== o.rate || it.unit !== o.unit;
    });
}

function advanceInvoice() {
  invoiceCounter += 1;
  localStorage.setItem(LS.counter, String(invoiceCounter));
  $('invoiceNo').value = String(invoiceCounter);
}

// overwrite an existing sale record with the edited editor contents
function updateSale(b, d) {
  Object.assign(b, {
    no: d.no,
    cust: d.custName, phone: d.custPhone,
    items: d.items.map(it => ({ name: it.name, qty: it.qty, unit: it.unit, rate: it.rate, cost: it.cost || 0 })),
    subtotal: d.subtotal, discount: d.discount, cash: d.cash,
    total: Math.max(0, d.subtotal - d.discount),
    credit: !!d.credit, settled: d.credit ? !!b.settled : false,
    rev: (b.rev || 0) + 1
  });
  (b.edits = b.edits || []).push({ remark: d.remark, on: todayIso() });
  stampVerify(b);
  rememberRates(d.items);
  saveSales();
  renderToday();
}

function confirmBill() {
  if (!items.length) { toast('Add at least one item to the bill first.'); return; }
  let d = invoiceData();
  const billTotal = Math.max(0, d.subtotal - d.discount);
  if (billTotal > 0 && d.cash > 0 && d.cash < billTotal && !d.credit) {
    $('udhaar').checked = true; // part paid — the rest is udhaar
    $('udhaar').dispatchEvent(new Event('change'));
    d.credit = true;
    toast('Part paid — ' + money(billTotal - d.cash) + ' goes to udhaar.');
  }
  if (d.credit && !d.custName) { toast('Udhaar bills need a customer name.'); return; }
  if (editingSale && !d.remark) { toast('Add a remark — why is this bill edited?'); return; }
  if (billTotal > 0 && !d.cash && !d.credit) {
    $('cashAskMsg').innerHTML = 'Cash received?<br>Total <b>' + esc(money(billTotal)) + '</b> — enter the amount or mark as Udhaar.';
    $('cashModal').classList.remove('hidden');
    return;
  }
  // double-tap guard — same items + total archived moments ago → probably accidental
  const edited = !!editingSale;
  if (!edited) {
    const willArchive = !billRecorded || (lastArchived && billChanged(d, lastArchived));
    if (willArchive) {
      const sig = d.items.map(it => it.name + it.qty + it.unit + it.rate).join('|');
      const dup = sales.find(b => !b.voided && b.at && Date.now() - b.at < 120000 && b.total === billTotal
        && b.items.map(it => it.name + it.qty + it.unit + it.rate).join('|') === sig);
      if (dup) {
        const secs = Math.round((Date.now() - dup.at) / 1000);
        dupPending = d;
        $('dupMsg').innerHTML = 'Same as bill <b>#' + esc(billNo(dup)) + '</b> saved '
          + (secs < 90 ? secs + 's' : 'about 1 min') + ' ago — ' + esc(money(dup.total)) + '.<br>Bill it again?';
        $('dupModal').classList.remove('hidden');
        return;
      }
    }
  }
  commitBill(d);
}

let dupPending = null;
function commitBill(d) {
  const edited = !!editingSale;
  if (edited) {
    updateSale(editingSale, d);
    editingSale = null;
    $('remarkRow').classList.add('hidden');
    $('billRemark').value = '';
    skipAdvance = true; // reused the bill's number — don't consume the next one
  } else if (billRecorded && lastArchived && billChanged(d, lastArchived)) {
    // changed after billing → treat as a new invoice (auto number) and log separately
    if (d.no === lastArchived.no) { advanceInvoice(); d = invoiceData(); }
    billRecorded = false;
  }
  if (edited) {
    billRecorded = true;
    lastArchived = { ...d, items: d.items.map(it => ({ ...it })) };
  } else if (!billRecorded) {
    archiveCurrent();
  }
  lastBilled = d;
  $('doneMsg').innerHTML = 'Bill <b>#' + esc(d.no + (edited ? '-R' + d.rev : '')) + '</b> ' + (edited ? 'updated' : 'done') + ' — ' +
    esc(d.custName || 'Walk-in customer') + '<br>' +
    esc(money(Math.max(0, d.subtotal - d.discount)));
  $('doneModal').classList.remove('hidden');
}

function todayItemSummary() {
  const agg = {};
  sales.filter(s => s.iso === todayIso() && !s.voided).forEach(b => b.items.forEach(it => {
    const k = it.name.toLowerCase() + '|' + it.unit;
    if (!agg[k]) agg[k] = { name: it.name, unit: it.unit, qty: 0, amt: 0 };
    agg[k].qty += it.qty;
    agg[k].amt += it.qty * it.rate;
  }));
  return Object.values(agg).sort((a, b) => b.amt - a.amt);
}

function renderToday() {
  const t = sales.filter(s => s.iso === todayIso() && !s.voided);
  $('todayCount').textContent = t.length + (t.length === 1 ? ' bill' : ' bills');
  const tProfit = t.reduce((s, b) => s + (b.items || []).reduce((p, it) => p + it.qty * (it.rate - (it.cost || 0)), 0), 0);
  const tHasCost = t.some(b => (b.items || []).some(it => it.cost > 0));
  $('todayTotal').textContent = t.length
    ? money(t.reduce((s, b) => s + b.total, 0)) + (tHasCost ? ' · profit ' + money(tProfit) : '')
    : '';

  const bl = $('billsToday');
  bl.innerHTML = '';
  sales.filter(s => s.iso === todayIso()).slice().reverse().forEach(b => { // newest first — voided kept visible for the audit trail
    const row = document.createElement('div');
    row.className = 'bill-row' + (b.voided ? ' voided' : '');
    const n = document.createElement('span');
    n.textContent = '#' + billNo(b) + (b.cust ? ' · ' + b.cust : '');
    if (b.voided) n.innerHTML += ' <span class="void-tag">VOID</span>';
    else if (b.credit && !b.settled) n.innerHTML += ' <span class="due-amt">due</span>';
    const tm = document.createElement('span');
    tm.className = 't';
    tm.textContent = b.time;
    const a = document.createElement('span');
    a.className = 'a' + (b.credit && !b.settled ? ' due-amt' : '');
    a.textContent = money(b.total);
    const sh = document.createElement('button');
    sh.className = 'remove-btn share-btn';
    sh.type = 'button';
    sh.title = 'Share bill #' + b.no;
    sh.innerHTML = '<svg viewBox="0 0 24 24" width="13" height="13" fill="none" stroke="currentColor" stroke-width="2.2" stroke-linecap="round" stroke-linejoin="round"><path d="M4 12v7a1 1 0 0 0 1 1h14a1 1 0 0 0 1-1v-7"/><polyline points="16 6 12 2 8 6"/><line x1="12" y1="2" x2="12" y2="15"/></svg>';
    sh.addEventListener('click', e => { e.stopPropagation(); sharePdf(saleToInvoiceData(b)); });
    row.addEventListener('click', () => showReview(saleToInvoiceData(b)));
    if (b.voided) { row.append(n, tm, a, sh); }
    else {
      const ed = document.createElement('button');
      ed.className = 'remove-btn edit-btn';
      ed.type = 'button';
      ed.textContent = '✎';
      ed.title = 'Edit bill #' + b.no;
      ed.addEventListener('click', e => { e.stopPropagation(); editBill(b); });
      const rm = document.createElement('button');
      rm.className = 'remove-btn';
      rm.type = 'button';
      rm.textContent = '×';
      rm.title = 'Void bill #' + b.no;
      rm.addEventListener('click', e => { e.stopPropagation(); deleteBill(b, rm); });
      row.append(n, tm, a, sh, ed, rm);
    }
    bl.appendChild(row);
  });

  renderCustomers();
  renderRateEditor();
  renderHistSummary();
}

/* ---------- my prices editor — manual rate card control ---------- */

const RATE_UNITS = ['kg', 'g', 'pcs', 'dozen', 'bunch', 'litre'];

function persistRates() {
  localStorage.setItem(LS.rates, JSON.stringify(vegRates));
}

function renderRateEditor() {
  const el = $('rateList');
  // dropdown = quick-pick items that don't have a price yet
  const list = $('rateDropList');
  list.innerHTML = '';
  const unpriced = allVeg().filter(v => !vegRates[v.toLowerCase()]);
  unpriced.forEach(v => {
    const d = document.createElement('div');
    d.textContent = v;
    d.addEventListener('click', () => {
      const b = $('rateDropBtn');
      b.dataset.val = v;
      b.textContent = v;
      b.classList.remove('ph', 'open');
      list.classList.add('hidden');
      $('rateNew').focus();
    });
    list.appendChild(d);
  });
  if (!unpriced.length) list.innerHTML = '<div class="muted">All items priced</div>';
  const entries = Object.entries(vegRates)
    .filter(([, v]) => v.rate > 0)
    .sort((a, b) => a[0].localeCompare(b[0]));
  $('priceCount').textContent = entries.length ? '· ' + entries.length + ' items' : '';
  el.innerHTML = '';
  if (!entries.length) {
    el.innerHTML = '<div class="muted small center">No prices saved yet — add below.</div>';
    return;
  }
  entries.forEach(([k, v]) => {
    const row = document.createElement('div');
    row.className = 'rate-row';
    const nm = document.createElement('span');
    nm.className = 'rn';
    nm.textContent = k;
    const ri = document.createElement('input');
    ri.type = 'number';
    ri.inputMode = 'decimal';
    ri.min = '0';
    ri.step = 'any';
    ri.value = v.rate;
    const ru = document.createElement('select');
    RATE_UNITS.forEach(u => {
      const o = document.createElement('option');
      o.value = o.textContent = u;
      if (u === v.unit) o.selected = true;
      ru.appendChild(o);
    });
    const save = () => {
      const val = num(ri.value);
      if (val > 0) { vegRates[k] = { rate: val, unit: ru.value }; persistRates(); }
      else ri.value = v.rate;
    };
    ri.addEventListener('change', save);
    ru.addEventListener('change', save);
    const rm = document.createElement('button');
    rm.type = 'button';
    rm.className = 'remove-btn';
    rm.textContent = '×';
    rm.title = 'Remove ' + k + ' price';
    rm.addEventListener('click', () => {
      delete vegRates[k];
      persistRates();
      renderRateEditor();
    });
    row.append(nm, ri, ru, rm);
    el.appendChild(row);
  });
}

function addRate() {
  const b = $('rateDropBtn');
  const name = b.dataset.val || '';
  const r = num($('rateNew').value);
  if (!name) { toast('Pick an item from the list.'); return; }
  if (!(r > 0)) { toast('Enter a rate.'); return; }
  vegRates[name.toLowerCase()] = { rate: r, unit: $('rateUnit').value };
  persistRates();
  delete b.dataset.val;
  b.textContent = 'Pick item…';
  b.classList.add('ph');
  $('rateNew').value = '';
  renderRateEditor();
  toast(name + ' — ' + money(r) + '/' + $('rateUnit').value + ' saved.');
}

// A4-style customer analysis page — full-width table like the invoice preview
function showAnalysis() {
  const all = sales.filter(x => !x.voided).sort((a, b) =>
    b.iso === a.iso ? String(b.time || '').localeCompare(a.time || '') : b.iso.localeCompare(a.iso));
  if (!all.length) { toast('No bills recorded yet.'); return; }
  const CAP = 300;
  const shown = all.slice(0, CAP);
  const refDate = $('invoiceDate').value || todayIso();

  let h = '<div class="r-shop">' + esc(settings.shopName || 'Vegetable Shop') + '</div>';
  h += '<div class="r-sub">CUSTOMER / UDHAR ANALYSIS</div>';
  h += '<div class="r-sub">generated ' + esc(fmtDate(todayIso())) + '</div>';
  h += '<div class="r-dash"></div>';
  h += '<table><tr><th>Date</th><th>Customer</th><th class="r">Amt</th>'
    + '<th>Udhaar</th><th>Cleared</th><th class="r">Days</th></tr>';
  shown.forEach(b => {
    let cleared = '—', days = '—', cls = '';
    if (b.credit) {
      const end = b.settled ? (b.settledOn || b.iso) : refDate;
      const d = Math.max(0, Math.round((new Date(end) - new Date(b.iso)) / 864e5));
      days = d + 'd';
      cls = d <= 2 ? 't-good' : d <= 7 ? 't-warn' : 't-risk';
      if (b.settled) cleared = fmtDate(b.settledOn || b.iso);
      else { cleared = 'due'; cls = 't-risk'; }
    }
    h += '<tr><td>' + esc(fmtDate(b.iso)) + '</td>'
      + '<td class="c1">' + esc(b.cust || 'Walk-in') + '</td>'
      + '<td class="r">' + esc(money(b.total)) + '</td>'
      + '<td>' + (b.credit ? 'yes' : 'no') + '</td>'
      + '<td>' + cleared + '</td>'
      + '<td class="r ' + cls + '">' + days + '</td></tr>';
  });
  h += '</table><div class="r-dash"></div>';
  const due = all.reduce((s, b) => s + (b.credit && !b.settled ? Math.max(0, b.total - (b.cash || 0)) : 0), 0);
  h += '<div class="r-row r-total"><span>TOTAL SALES</span><span>'
    + esc(money(all.reduce((s, b) => s + b.total, 0))) + '</span></div>';
  if (due) h += '<div class="r-row r-total"><span class="due-amt">UDHAAR DUE</span><span class="due-amt">'
    + esc(money(due)) + '</span></div>';
  if (all.length > CAP) h += '<div class="r-sub">showing latest ' + CAP + ' of ' + all.length + ' bills</div>';
  h += '<div class="r-foot"><div class="r-thanks">repay: ≤2d fast · ≤7d slow · >7d risky</div>'
    + '<div class="r-thanks">' + PDF_FOOTER + '</div></div>';

  $('analysisPage').innerHTML = h;
  $('analysisModal').classList.remove('hidden');
}

function hideAnalysis() {
  $('analysisModal').classList.add('hidden');
}

/* ---------- sales history (month filter) ---------- */

function histBills() {
  const m = $('histMonth').value;
  return m ? sales.filter(b => b.iso.slice(0, 7) === m && !b.voided) : [];
}

function renderHistSummary() {
  if (!$('histMonth').value) return;
  const bills = histBills();
  $('histSummary').textContent = bills.length
    ? bills.length + ' bills · ' + money(bills.reduce((s, b) => s + b.total, 0))
    : 'No sales this month.';
}

// rebuild invoice-shaped data from a saved sale so it can be previewed/shared
function saleToInvoiceData(b) {
  return {
    shopName: settings.shopName || 'Vegetable Shop',
    shopOwner: settings.shopOwner,
    shopTagline: settings.shopTagline,
    shopTagline2: settings.shopTagline2,
    shopAddress: settings.shopAddress,
    shopPhone: settings.shopPhone,
    no: b.no,
    iso: b.iso,
    rev: b.rev || 0,
    edits: b.edits || [],
    verify: b.verify || '',
    date: fmtDate(b.iso),
    custName: b.cust || '',
    custPhone: b.phone || '',
    items: b.items,
    discount: b.discount || 0,
    cash: b.cash || 0,
    subtotal: b.subtotal,
    credit: !!b.credit,
    voided: !!b.voided
  };
}

// load a saved bill back into the editor — add/return items, then Bill saves it
function editBill(b) {
  editingSale = b;
  items = b.items.map(it => ({ ...it }));
  $('custName').value = b.cust || '';
  $('custPhone').value = b.phone || '';
  $('discount').value = b.discount || '';
  $('cashIn').value = b.cash || '';
  $('udhaar').checked = !!(b.credit && !b.settled);
  $('invoiceNo').value = b.no;
  $('invoiceDate').value = b.iso;
  $('billRemark').value = '';
  $('remarkRow').classList.remove('hidden');
  billRecorded = false;
  renderItems(); renderTotals(); saveAll();
  toast('Bill #' + billNo(b) + ' loaded — edit items and press Bill to save.');
}

// settle all unpaid udhaar bills for one customer
function settleDue(name) {
  const k = name.trim().toLowerCase();
  sales.forEach(b => {
    if ((b.cust || '').trim().toLowerCase() === k && b.credit && !b.settled && !b.voided) {
      b.settled = true;
      // repay date = whatever the home date field says, else real today
      b.settledOn = $('invoiceDate').value || todayIso();
      b.cash = b.total; // paid in full — balance becomes 0
    }
  });
  saveSales();
  renderToday();
  toast('Udhaar marked paid.');
}

// two-tap void — keeps the bill on record for the audit trail (native confirm() is unreliable in PWAs)
function deleteBill(b, btn) {
  if (btn && !btn.dataset.arm) {
    btn.dataset.arm = '1';
    toast('Tap × again to void bill #' + b.no + ' — it stays on record');
    setTimeout(() => { delete btn.dataset.arm; }, 3000);
    return;
  }
  b.voided = true;
  b.voidedOn = todayIso();
  saveSales();
  renderToday();
  setStatus('Bill #' + b.no + ' voided — kept on record.', 'ok');
}

// cumulative per-customer totals across stored sales (~90 days)
function customerSummary() {
  const agg = {};
  sales.forEach(b => {
    const name = (b.cust || '').trim();
    if (!name || b.voided) return;
    const k = name.toLowerCase();
    if (!agg[k]) agg[k] = { name, bills: 0, total: 0, due: 0, creditCount: 0, repayDays: 0, items: {}, last: '', phone: '' };
    const a = agg[k];
    a.bills++;
    if (b.phone) a.phone = b.phone;
    a.total += b.total;
    if (b.credit) {
      a.creditCount++;
      // days to repay — unsettled bills age to the date field's date
      const end = b.settled ? (b.settledOn || b.iso)
                          : ($('invoiceDate').value || todayIso());
      a.repayDays += Math.max(0, Math.round((new Date(end) - new Date(b.iso)) / 864e5));
      if (!b.settled) {
        a.due += Math.max(0, b.total - (b.cash || 0));
        if (!a.dueFrom || b.iso < a.dueFrom) a.dueFrom = b.iso; // oldest unpaid udhaar
      }
    }
    if (b.iso > a.last) a.last = b.iso;
    b.items.forEach(it => {
      const ik = it.name.toLowerCase() + '|' + it.unit;
      if (!a.items[ik]) a.items[ik] = { name: it.name, unit: it.unit, qty: 0, amt: 0 };
      a.items[ik].qty += it.qty;
      a.items[ik].amt += it.qty * it.rate;
    });
  });
  return Object.values(agg).sort((x, y) => y.total - x.total);
}

// WhatsApp a payment reminder — straight to the customer's chat when their number is on file
function remindDue(c) {
  let phone = (c.phone || '').replace(/\D/g, '');
  if (phone.length === 10) phone = '91' + phone;
  const age = dueAge(c);
  const msg = encodeURIComponent(
    'Namaste ' + c.name + ', your pending balance at ' + (settings.shopName || 'our shop')
    + ' is ' + money(c.due) + (age ? ' (pending ' + age + ' days)' : '')
    + '. Please pay when convenient. — ' + (settings.shopOwner || settings.shopName || ''));
  window.open(phone ? 'https://wa.me/' + phone + '?text=' + msg
                    : 'https://wa.me/?text=' + msg, '_blank');
}

// days the customer's oldest unpaid udhaar has been outstanding
function dueAge(c) {
  if (!c.dueFrom) return 0;
  const now = $('invoiceDate').value || todayIso();
  return Math.max(0, Math.round((new Date(now) - new Date(c.dueFrom)) / 864e5));
}

// trust score from repayment speed — green ≤2d, amber ≤7d, red beyond
function repayTrust(c) {
  if (!c.creditCount) return null;
  const days = Math.round(c.repayDays / c.creditCount);
  if (days <= 2) return { cls: 'good', word: 'fast', days, tip: 'pays back fast — safe for udhaar' };
  if (days <= 7) return { cls: 'warn', word: 'slow', days, tip: 'slow to repay — keep udhaar short' };
  return { cls: 'risk', word: 'risky', days, tip: 'takes too long — avoid udhaar' };
}

function renderCustomers() {
  const list = $('custList');
  list.innerHTML = '';
  const cs = customerSummary();
  $('custEmpty').classList.toggle('hidden', cs.length > 0);
  $('custSummary').textContent = cs.length ? '· ' + cs.length + (cs.length === 1 ? ' customer' : ' customers') : '';
  cs.forEach(c => {
    const row = document.createElement('div');
    row.className = 'cust-row';
    const n = document.createElement('span');
    n.textContent = c.name;
    const trust = repayTrust(c);
    if (trust) {
      const dot = document.createElement('span');
      dot.className = 'trust-dot ' + trust.cls;
      dot.title = 'Repays in ~' + trust.days + ' day' + (trust.days === 1 ? '' : 's')
        + ' — ' + trust.tip;
      n.appendChild(dot);
    }
    const meta = document.createElement('span');
    meta.className = 't';
    meta.textContent = c.bills + ' bills · ' + fmtDate(c.last);
    if (c.due) { // aging of the oldest unpaid udhaar
      const age = dueAge(c);
      const ag = document.createElement('span');
      ag.className = 'age-chip ' + (age > 15 ? 'bad' : age > 7 ? 'warn' : 'ok');
      ag.textContent = age + 'd due';
      ag.title = 'Oldest unpaid udhaar is ' + age + ' day' + (age === 1 ? '' : 's') + ' old';
      meta.append(' ', ag);
    }
    const a = document.createElement('span');
    a.className = 'a' + (c.due ? ' due-amt' : '');
    a.textContent = money(c.due || c.total);
    row.append(n, meta, a);
    list.appendChild(row);

    const det = document.createElement('div');
    det.className = 'cust-detail hidden';
    Object.values(c.items)
      .sort((x, y) => y.amt - x.amt)
      .forEach(it => {
        const l = document.createElement('div');
        l.className = 'sold-row';
        const ln = document.createElement('span'); ln.textContent = it.name;
        const lq = document.createElement('span'); lq.className = 'q';
        lq.textContent = (Math.round(it.qty * 100) / 100) + ' ' + it.unit;
        const la = document.createElement('span'); la.className = 'a';
        la.textContent = money(it.amt);
        l.append(ln, lq, la);
        det.appendChild(l);
      });
    if (trust) {
      const tl = document.createElement('div');
      tl.className = 'sold-row trust-row';
      const tn = document.createElement('span');
      tn.innerHTML = '<span class="trust-dot ' + trust.cls + '"></span> ' +
        '~' + trust.days + 'd to repay';
      const tt = document.createElement('span');
      tt.className = 'q';
      tt.textContent = trust.tip;
      tl.append(tn, tt);
      det.insertBefore(tl, det.firstChild);
    }
    if (c.due) {
      const dueLine = document.createElement('div');
      dueLine.className = 'sold-row';
      const dl = document.createElement('span');
      dl.innerHTML = '<b class="due-amt">Udhaar due · pending ' + dueAge(c) + 'd</b>';
      const dv = document.createElement('span');
      dv.className = 'a due-amt';
      dv.textContent = money(c.due);
      const set = document.createElement('button');
      set.className = 'btn btn-secondary btn-sm';
      set.type = 'button';
      set.textContent = 'Mark paid';
      set.addEventListener('click', e => { e.stopPropagation(); settleDue(c.name); });
      const rem = document.createElement('button');
      rem.className = 'btn btn-secondary btn-sm';
      rem.type = 'button';
      rem.textContent = 'Remind';
      rem.title = 'WhatsApp a payment reminder' + (c.phone ? ' to ' + c.phone : '');
      rem.addEventListener('click', e => { e.stopPropagation(); remindDue(c); });
      dueLine.append(dl, dv, set, rem);
      det.insertBefore(dueLine, det.firstChild);
    }
    const pdfBtn = document.createElement('button');
    pdfBtn.className = 'btn btn-secondary btn-sm';
    pdfBtn.type = 'button';
    pdfBtn.textContent = 'Download ledger (PDF)';
    pdfBtn.addEventListener('click', e => { e.stopPropagation(); customerLedger(c.name); });
    det.appendChild(pdfBtn);
    row.addEventListener('click', () => det.classList.toggle('hidden'));
    list.appendChild(det);
  });
}

// consolidated customer summary PDF — A4 analysis page: per-customer table +
// date-wise bill ledger, same structure as the in-app analysis view
function buildCustomerReportPdf() {
  const cs = customerSummary();
  const grand = cs.reduce((s, c) => s + c.total, 0);
  const totalDue = cs.reduce((s, c) => s + c.due, 0);
  const all = sales.filter(x => !x.voided).sort((a, b) =>
    b.iso === a.iso ? String(b.time || '').localeCompare(a.time || '') : b.iso.localeCompare(a.iso));

  const { jsPDF } = window.jspdf;
  const doc = new jsPDF({ unit: 'mm', format: 'a4', orientation: 'portrait' });
  const W = 210, M = 14, inner = W - 2 * M;
  const BOTTOM = 282;
  const refDate = $('invoiceDate').value || todayIso();

  let y = 20;
  const font = (st, sz) => { doc.setFont('helvetica', st); doc.setFontSize(sz); };
  const text = (t, x, yy, o) => smartText(doc, t, x, yy, o);
  const page = h => { if (y + h > BOTTOM) { doc.addPage(); y = 18; } };
  const rule = () => {
    doc.setDrawColor(170); doc.setLineWidth(0.3); doc.line(M, y, W - M, y);
    y += 5;
  };
  const trustColor = cls => {
    if (cls === 'good') doc.setTextColor(27, 122, 61);
    else if (cls === 'warn') doc.setTextColor(230, 126, 34);
    else doc.setTextColor(192, 57, 43);
  };
  const black = () => doc.setTextColor(0, 0, 0);

  // header
  font('bold', 15);
  doc.setTextColor(20, 60, 170);
  doc.splitTextToSize((settings.shopName || 'Vegetable Shop').toUpperCase(), inner).forEach(l => {
    text(l, W / 2, y, { align: 'center' }); y += 6;
  });
  black();
  font('normal', 9);
  text('CUSTOMER / UDHAR ANALYSIS', W / 2, y, { align: 'center' }); y += 4.4;
  text(cs.length + ' customers · generated ' + fmtDate(todayIso()), W / 2, y, { align: 'center' });
  y += 5;
  rule();

  // per-customer table
  font('bold', 9);
  text('Customer', M, y);
  text('Bills', 90, y, { align: 'right' });
  text('Repay', 135, y, { align: 'right' });
  text('Total', 165, y, { align: 'right' });
  text('Due', W - M, y, { align: 'right' });
  y += 2; rule();
  font('normal', 9);
  cs.forEach(c => {
    const lines = doc.splitTextToSize(c.name, 70);
    page(lines.length * 4.4 + 2);
    text(lines, M, y);
    text(String(c.bills), 90, y, { align: 'right' });
    const t = repayTrust(c);
    if (t) {
      trustColor(t.cls);
      text('~' + t.days + 'd ' + t.word, 135, y, { align: 'right' });
      black();
    }
    text(pdfMoney(c.total), 165, y, { align: 'right' });
    if (c.due) {
      doc.setTextColor(192, 57, 43);
      text(pdfMoney(c.due) + ' ·' + dueAge(c) + 'd', W - M, y, { align: 'right' });
      black();
    }
    y += lines.length * 4.4 + 1.6;
  });
  rule();

  page(14);
  font('bold', 12);
  text('TOTAL SALES', M, y);
  text(pdfMoney(grand), W - M, y, { align: 'right' });
  y += 6;
  if (totalDue) {
    font('bold', 10);
    doc.setTextColor(192, 57, 43);
    text('UDHAAR DUE', M, y);
    text(pdfMoney(totalDue), W - M, y, { align: 'right' });
    black();
    y += 6;
  }
  y += 2; rule();

  // date-wise bill ledger — same columns as the analysis page
  font('bold', 9);
  text('BILL-WISE LEDGER', M, y); y += 5;
  const L = { cust: 42, amt: 115, udh: 126, clr: 148, days: W - M };
  const head = () => {
    font('bold', 8);
    text('Date', M, y);
    text('Customer', L.cust, y);
    text('Amt', L.amt, y, { align: 'right' });
    text('Udhaar', L.udh, y);
    text('Cleared', L.clr, y);
    text('Days', L.days, y, { align: 'right' });
    y += 2; rule();
  };
  head();
  font('normal', 8);
  const CAP = 500;
  all.slice(0, CAP).forEach(b => {
    if (y + 5 > BOTTOM) { doc.addPage(); y = 18; head(); font('normal', 8); }
    const cn = doc.splitTextToSize(b.cust || 'Walk-in', 62)[0];
    text(fmtDate(b.iso), M, y);
    text(cn, L.cust, y);
    text(pdfMoney(b.total), L.amt, y, { align: 'right' });
    text(b.credit ? 'yes' : 'no', L.udh, y);
    if (b.credit) {
      const end = b.settled ? (b.settledOn || b.iso) : refDate;
      const d = Math.max(0, Math.round((new Date(end) - new Date(b.iso)) / 864e5));
      if (b.settled) {
        text(fmtDate(b.settledOn || b.iso), L.clr, y);
        trustColor(d <= 2 ? 'good' : d <= 7 ? 'warn' : 'risk');
      } else {
        doc.setTextColor(192, 57, 43);
        text('due', L.clr, y);
      }
      text(d + 'd', L.days, y, { align: 'right' });
      black();
    }
    y += 4.2;
  });
  if (all.length > CAP) {
    font('normal', 8);
    text('showing latest ' + CAP + ' of ' + all.length + ' bills', W / 2, y, { align: 'center' });
    y += 4;
  }
  if (y > 262) { doc.addPage(); }
  y = 272; // pin the closing block to the page bottom
  rule();

  font('normal', 8);
  text('repay days: <=2d fast · <=7d slow · >7d risky', W / 2, y, { align: 'center' });
  text(PDF_FOOTER, W / 2, 288, { align: 'center' });

  return { doc, fileName: 'customer-summary-' + todayIso() + '.pdf', count: cs.length };
}

/* ---------- rate card — today's prices, shareable to customer groups ---------- */

function buildRateCardPdf() {
  const entries = Object.entries(vegRates) // {name: {rate, unit}}
    .filter(([, v]) => v.rate > 0)
    .sort((a, b) => a[0].localeCompare(b[0]));

  const { jsPDF } = window.jspdf;
  const W = 80, M = 5, inner = W - 2 * M;

  function layout(doc, draw) {
    let y = 8;
    const font = (st, sz) => { doc.setFont('helvetica', st); doc.setFontSize(sz); };
    const text = (t, x, yy, o) => { if (draw) smartText(doc, t, x, yy, o); };
    const dash = () => {
      if (draw) {
        doc.setLineDashPattern([0.8, 0.8], 0);
        doc.line(M, y, W - M, y);
        doc.setLineDashPattern([], 0);
      }
      y += 3;
    };

    font('bold', 13);
    if (draw) doc.setTextColor(20, 60, 170);
    doc.splitTextToSize((settings.shopName || 'Vegetable Shop').toUpperCase(), inner).forEach(l => {
      text(l, W / 2, y, { align: 'center' }); y += 4.5;
    });
    if (draw) doc.setTextColor(0, 0, 0);
    font('normal', 8);
    text('TODAY\'S RATE LIST', W / 2, y, { align: 'center' }); y += 3.6;
    text(fmtDate(todayIso()), W / 2, y, { align: 'center' }); y += 3.6;
    dash();

    font('bold', 8);
    text('Item', M, y);
    text('Rate', W - M, y, { align: 'right' });
    y += 1.5;
    dash();
    font('normal', 8);
    entries.forEach(([k, v]) => {
      const name = k.charAt(0).toUpperCase() + k.slice(1);
      const lines = doc.splitTextToSize(name, 44);
      text(lines, M, y);
      text(pdfMoney(v.rate) + '/' + v.unit, W - M, y, { align: 'right' });
      y += lines.length * 3.6 + 1.2;
    });
    dash();
    return y;
  }

  const measure = new jsPDF({ unit: 'mm', format: [W, 400] });
  const height = Math.max(layout(measure, false) + 14, 297); // min A4 length so the footer can pin at the bottom
  const doc = new jsPDF({ unit: 'mm', format: [W, height], orientation: 'portrait' });
  layout(doc, true);
  doc.setFont('helvetica', 'normal'); doc.setFontSize(7.5);
  doc.text(PDF_FOOTER, W / 2, height - 8, { align: 'center' });
  return { doc, fileName: 'rate-card-' + todayIso() + '.pdf', count: entries.length };
}

async function rateCard() {
  const { doc, fileName, count } = buildRateCardPdf();
  if (count) {
    const s = await reportStamp('Rate card', fmtDate(todayIso()) + ' · ' + count + ' items');
    stampPdfQr(doc, s.text, s.code);
  }
  if (!count) { toast('No prices yet — add items with rates first.'); return; }
  const res = await shareFile(doc.output('blob'), fileName,
    'Today\'s rate list — ' + count + ' items', '');
  if (res === 'shared') setStatus('Rate card shared.', 'ok');
  else if (res === 'downloaded') setStatus('Rate card downloaded. Attach it in WhatsApp.', 'ok');
}

/* ---------- backup / restore — all app data as one JSON file ---------- */

const BACKUP_VERSION = 1;

function exportBackup() {
  settings.lastBackup = todayIso();
  saveAll();
  const data = {
    app: 'mobile-invoice',
    v: BACKUP_VERSION,
    exported: new Date().toISOString(),
    settings,
    invoiceCounter,
    customVeg,
    hiddenVeg,
    vegRates,
    sales,
    draft: {
      items,
      custName: $('custName').value,
      custPhone: $('custPhone').value,
      discount: $('discount').value,
      cash: $('cashIn').value,
      credit: $('udhaar').checked
    }
  };
  const blob = new Blob([JSON.stringify(data, null, 1)], { type: 'application/json' });
  const url = URL.createObjectURL(blob);
  const a = document.createElement('a');
  a.href = url;
  a.download = 'mobile-invoice-backup-' + todayIso() + '.json';
  document.body.appendChild(a);
  a.click();
  a.remove();
  setTimeout(() => URL.revokeObjectURL(url), 5000);
  toast('Backup downloaded — keep it safe.');
}

function importBackup(ev) {
  const f = ev.target.files && ev.target.files[0];
  ev.target.value = ''; // allow picking the same file again
  if (!f) return;
  const r = new FileReader();
  r.onload = () => {
    let d;
    try { d = JSON.parse(r.result); } catch (e) {}
    if (!d || d.app !== 'mobile-invoice' || !Array.isArray(d.sales)) {
      toast('Not a valid backup file.');
      return;
    }
    settings = { ...settings, ...(d.settings || {}) };
    invoiceCounter = parseInt(d.invoiceCounter, 10) || 1;
    customVeg = Array.isArray(d.customVeg) ? d.customVeg : [];
    hiddenVeg = Array.isArray(d.hiddenVeg) ? d.hiddenVeg : [];
    vegRates = d.vegRates && typeof d.vegRates === 'object' ? d.vegRates : {};
    sales = d.sales;
    localStorage.setItem(LS.settings, JSON.stringify(settings));
    localStorage.setItem(LS.counter, String(invoiceCounter));
    localStorage.setItem(LS.customVeg, JSON.stringify(customVeg));
    localStorage.setItem(LS.hiddenVeg, JSON.stringify(hiddenVeg));
    localStorage.setItem(LS.rates, JSON.stringify(vegRates));
    localStorage.setItem(LS.draft, JSON.stringify(d.draft || {}));
    openDb().then(db => new Promise((res) => {
      const t = db.transaction(IDB.store, 'readwrite');
      t.objectStore(IDB.store).put(JSON.parse(JSON.stringify(sales)), 'all');
      t.oncomplete = res;
      t.onerror = res;
    })).finally(() => location.reload());
  };
  r.readAsText(f);
}

// one customer's full ledger — every billed line: bill, date, item, qty, rate, amount
function buildCustomerLedgerPdf(custName) {
  const key = custName.trim().toLowerCase();
  const bills = sales.filter(b => (b.cust || '').trim().toLowerCase() === key && !b.voided)
    .sort((a, b) => a.iso === b.iso ? String(a.no).localeCompare(b.no) : a.iso.localeCompare(b.iso));
  if (!bills.length) return { bills: 0 };
  const lines = [];
  bills.forEach(b => b.items.forEach(it =>
    lines.push({ no: billNo(b), iso: b.iso, name: it.name, unit: it.unit, qty: it.qty, rate: it.rate, amt: it.qty * it.rate })));
  const grand = bills.reduce((s, b) => s + b.total, 0);
  const due = bills.reduce((s, b) => s + (b.credit && !b.settled ? b.total : 0), 0);

  const { jsPDF } = window.jspdf;
  const doc = new jsPDF({ unit: 'mm', format: 'a4', orientation: 'portrait' });
  const W = 210, M = 14, inner = W - 2 * M;
  const BOTTOM = 272;
  let y = 20;
  const font = (st, sz) => { doc.setFont('helvetica', st); doc.setFontSize(sz); };
  const text = (t, x, yy, o) => smartText(doc, t, x, yy, o);
  const rule = () => {
    doc.setDrawColor(170); doc.setLineWidth(0.3); doc.line(M, y, W - M, y);
    y += 5;
  };
  const drawHead = () => {
    font('bold', 9);
    text('Bill', M, y);
    text('Date', 34, y);
    text('Item', 60, y);
    text('Qty', 148, y, { align: 'right' });
    text('Rate', 168, y, { align: 'right' });
    text('Amount', W - M, y, { align: 'right' });
    y += 2; rule();
  };
  const page = h => { if (y + h > BOTTOM) { doc.addPage(); y = 18; drawHead(); } };

  font('bold', 15);
  doc.setTextColor(20, 60, 170);
  doc.splitTextToSize((settings.shopName || 'Vegetable Shop').toUpperCase(), inner).forEach(l => {
    text(l, W / 2, y, { align: 'center' }); y += 6;
  });
  doc.setTextColor(0, 0, 0);
  font('normal', 9);
  text('CUSTOMER LEDGER', W / 2, y, { align: 'center' }); y += 4.4;
  text(custName + '  ·  ' + bills.length + ' bills · ' + fmtDate(bills[0].iso) + ' – ' + fmtDate(bills[bills.length - 1].iso),
    W / 2, y, { align: 'center' }); y += 5;
  rule();

  drawHead();
  font('normal', 9);
  lines.forEach(r => {
    const its = doc.splitTextToSize(r.name + ' (' + r.unit + ')', 82);
    page(its.length * 4.4 + 1.6);
    text('#' + r.no, M, y);
    text(fmtDate(r.iso), 34, y);
    text(its, 60, y);
    text(String(Math.round(r.qty * 100) / 100), 148, y, { align: 'right' });
    text(pdfMoney(r.rate), 168, y, { align: 'right' });
    text(pdfMoney(r.amt), W - M, y, { align: 'right' });
    y += its.length * 4.4 + 1.6;
  });
  page(16); rule();

  font('bold', 12);
  text('TOTAL', M, y);
  text(pdfMoney(grand), W - M, y, { align: 'right' });
  y += 6;
  if (due) {
    font('bold', 10);
    doc.setTextColor(192, 57, 43);
    text('UDHAAR DUE', M, y);
    text(pdfMoney(due), W - M, y, { align: 'right' });
    doc.setTextColor(0, 0, 0);
    y += 6;
  }

  if (y > 262) doc.addPage();
  y = 276;
  rule();
  font('normal', 8);
  text(PDF_FOOTER, W / 2, 288, { align: 'center' });
  const cust = custName.toLowerCase().replace(/[^\p{L}\p{N}\p{M}]+/gu, '-').replace(/^-+|-+$/g, '');
  return { doc, fileName: (cust || 'customer') + '-ledger.pdf', bills: bills.length };
}

async function customerLedger(custName) {
  const { doc, fileName, bills } = buildCustomerLedgerPdf(custName);
  if (!bills) { toast('No bills for ' + custName + ' yet.'); return; }
  const s = await reportStamp('Customer ledger', custName + ' · ' + bills + ' bills');
  stampPdfQr(doc, s.text, s.code);
  const res = await shareFile(doc.output('blob'), fileName,
    custName + ' — ledger · ' + bills + ' bills', '');
  if (res === 'shared') setStatus(custName + ' ledger shared.', 'ok');
  else if (res === 'downloaded') setStatus(custName + ' ledger downloaded.', 'ok');
}

async function customerReport() {
  const { doc, fileName, count } = buildCustomerReportPdf();
  if (!count) { setStatus('No named customers yet.', 'err'); return; }
  const s = await reportStamp('Customer analysis', count + ' customers');
  stampPdfQr(doc, s.text, s.code);
  const res = await shareFile(doc.output('blob'), fileName,
    'Customer summary — ' + count + ' customers', '');
  if (res === 'shared') setStatus('Customer summary shared.', 'ok');
  else if (res === 'downloaded') setStatus('Customer summary downloaded.', 'ok');
}

// clear the unbilled items + bill fields — invoice number and recorded bills untouched
function clearDraft() {
  editingSale = null;
  items = [];
  $('custName').value = '';
  $('custPhone').value = '';
  $('discount').value = '';
  $('cashIn').value = '';
  $('udhaar').checked = false;
  $('billRemark').value = '';
  $('remarkRow').classList.add('hidden');
  renderItems(); renderTotals(); saveAll();
  toast('Current bill items cleared.');
}

function buildDayReportPdf() {
  const bills = sales.filter(s => s.iso === todayIso() && !s.voided);
  const grand = bills.reduce((s, b) => s + b.total, 0);

  const { jsPDF } = window.jspdf;
  const W = 80, M = 5, inner = W - 2 * M;

  function layout(doc, draw) {
    let y = 8;
    const font = (st, sz) => { doc.setFont('helvetica', st); doc.setFontSize(sz); };
    const text = (t, x, yy, o) => { if (draw) smartText(doc, t, x, yy, o); };
    const dash = () => {
      if (draw) {
        doc.setLineDashPattern([0.8, 0.8], 0);
        doc.line(M, y, W - M, y);
        doc.setLineDashPattern([], 0);
      }
      y += 3;
    };

    font('bold', 13);
    if (draw) doc.setTextColor(20, 60, 170);
    doc.splitTextToSize((settings.shopName || 'Vegetable Shop').toUpperCase(), inner).forEach(l => {
      text(l, W / 2, y, { align: 'center' }); y += 4.5;
    });
    if (draw) doc.setTextColor(0, 0, 0);
    font('normal', 8);
    text('DAY SALES', W / 2, y, { align: 'center' }); y += 3.6;
    text(fmtDate(todayIso()), W / 2, y, { align: 'center' }); y += 3.6;
    dash();

    // bills table — final total per invoice only
    font('bold', 8);
    text('Bill No', M, y);
    text('Cust-Name', 22, y);
    text('Amount', 58, y, { align: 'right' });
    text('Time', W - M, y, { align: 'right' });
    y += 1.5;
    dash();
    font('normal', 8);
    bills.forEach(b => {
      const cust = b.cust ? doc.splitTextToSize(b.cust, 18) : ['-'];
      text('#' + billNo(b), M, y);
      text(cust, 22, y);
      text(pdfMoney(b.total), 58, y, { align: 'right' });
      text(b.time, W - M, y, { align: 'right' });
      y += cust.length * 3.4;
    });
    dash();

    font('bold', 11);
    text('TOTAL SALES', M, y + 0.5);
    text(pdfMoney(grand), W - M, y + 0.5, { align: 'right' });
    y += 5;
    dash();
    return y;
  }

  const measure = new jsPDF({ unit: 'mm', format: [W, 400] });
  const height = Math.max(layout(measure, false) + 14, 297);
  const doc = new jsPDF({ unit: 'mm', format: [W, height], orientation: 'portrait' });
  layout(doc, true);
  doc.setFont('helvetica', 'normal'); doc.setFontSize(7.5);
  doc.text(PDF_FOOTER, W / 2, height - 8, { align: 'center' });
  return { doc, fileName: 'day-sales-' + todayIso() + '.pdf', bills: bills.length };
}

async function dayReport() {
  const { doc, fileName, bills } = buildDayReportPdf();
  if (!bills) { setStatus('No sales recorded today yet.', 'err'); return; }
  const s = await reportStamp('Day sales', fmtDate(todayIso()) + ' · ' + bills + ' bills');
  stampPdfQr(doc, s.text, s.code);
  const res = await shareFile(doc.output('blob'), fileName,
    'Day sales ' + fmtDate(todayIso()) + ' — ' + bills + ' bills', '');
  if (res === 'shared') setStatus('Day sales shared.', 'ok');
  else if (res === 'downloaded') setStatus('Day sales downloaded. Attach it in WhatsApp.', 'ok');
}

function buildStockReportPdf() {
  const summary = todayItemSummary();
  const bills = sales.filter(s => s.iso === todayIso() && !s.voided);

  const { jsPDF } = window.jspdf;
  const doc = new jsPDF({ unit: 'mm', format: 'a4', orientation: 'portrait' });
  const W = 210, M = 14, inner = W - 2 * M;
  const BOTTOM = 272; // keep clear of the pinned footer band
  let y = 20;
  const font = (st, sz) => { doc.setFont('helvetica', st); doc.setFontSize(sz); };
  const text = (t, x, yy, o) => smartText(doc, t, x, yy, o);
  const page = h => { if (y + h > BOTTOM) { doc.addPage(); y = 18; } };
  const rule = () => {
    doc.setDrawColor(170); doc.setLineWidth(0.3); doc.line(M, y, W - M, y);
    y += 5;
  };

  font('bold', 15);
  doc.setTextColor(20, 60, 170);
  doc.splitTextToSize((settings.shopName || 'Vegetable Shop').toUpperCase(), inner).forEach(l => {
    text(l, W / 2, y, { align: 'center' }); y += 6;
  });
  doc.setTextColor(0, 0, 0);
  font('normal', 9);
  text('STOCK SOLD SUMMARY', W / 2, y, { align: 'center' }); y += 4.4;
  text(fmtDate(todayIso()) + '  ·  ' + bills.length + ' bills', W / 2, y, { align: 'center' }); y += 5;
  rule();

  font('bold', 9);
  text('Item', M, y);
  text('Qty sold', W - M, y, { align: 'right' });
  y += 2; rule();
  font('normal', 9);
  summary.forEach(s => {
    const lines = doc.splitTextToSize(s.name, 140);
    page(lines.length * 4.4 + 1.6);
    text(lines, M, y);
    text((Math.round(s.qty * 100) / 100) + ' ' + s.unit, W - M, y, { align: 'right' });
    y += lines.length * 4.4 + 1.6;
  });
  page(6); rule();

  if (y > 262) doc.addPage();
  y = 276;
  rule();
  font('normal', 8);
  text(PDF_FOOTER, W / 2, 288, { align: 'center' });
  return { doc, fileName: 'stock-summary-' + todayIso() + '.pdf', items: summary.length };
}

async function stockReport() {
  const { doc, fileName, items } = buildStockReportPdf();
  if (!items) { setStatus('No sales recorded today yet.', 'err'); return; }
  const s = await reportStamp('Stock summary', fmtDate(todayIso()) + ' · ' + items + ' items');
  stampPdfQr(doc, s.text, s.code);
  const res = await shareFile(doc.output('blob'), fileName,
    'Stock sold summary ' + fmtDate(todayIso()) + ' — ' + items + ' items', '');
  if (res === 'shared') setStatus('Stock summary shared.', 'ok');
  else if (res === 'downloaded') setStatus('Stock summary downloaded. Attach it in WhatsApp.', 'ok');
}

// consolidated month report — item-wise qty + amount for the picked month
function buildMonthReportPdf() {
  const m = $('histMonth').value;
  const bills = histBills();
  const lines2 = []; // flat list — every billed line: item, qty, rate, date, invoice no, amount
  bills.forEach(b => b.items.forEach(it =>
    lines2.push({ cust: b.cust || 'Walk-in', name: it.name, unit: it.unit, qty: it.qty, rate: it.rate, iso: b.iso, no: b.no, noTxt: billNo(b), amt: it.qty * it.rate })));
  lines2.sort((a, b) => a.iso === b.iso ? a.no - b.no : a.iso.localeCompare(b.iso));
  const grand = bills.reduce((s, b) => s + b.total, 0);

  const { jsPDF } = window.jspdf;
  const doc = new jsPDF({ unit: 'mm', format: 'a4', orientation: 'portrait' });
  const W = 210, M = 14, inner = W - 2 * M;
  const BOTTOM = 272;
  let y = 20;
  const font = (st, sz) => { doc.setFont('helvetica', st); doc.setFontSize(sz); };
  const text = (t, x, yy, o) => smartText(doc, t, x, yy, o);
  const rule = () => {
    doc.setDrawColor(170); doc.setLineWidth(0.3); doc.line(M, y, W - M, y);
    y += 5;
  };
  const drawHead = () => {
    font('bold', 9);
    text('Customer', M, y);
    text('Item', 52, y);
    text('Qty', 106, y, { align: 'right' });
    text('Rate', 126, y, { align: 'right' });
    text('Date', 132, y);
    text('Bill', 170, y, { align: 'right' });
    text('Amount', W - M, y, { align: 'right' });
    y += 2; rule();
  };
  const page = h => { if (y + h > BOTTOM) { doc.addPage(); y = 18; drawHead(); } };

  font('bold', 15);
  doc.setTextColor(20, 60, 170);
  doc.splitTextToSize((settings.shopName || 'Vegetable Shop').toUpperCase(), inner).forEach(l => {
    text(l, W / 2, y, { align: 'center' }); y += 6;
  });
  doc.setTextColor(0, 0, 0);
  font('normal', 9);
  text('MONTH SALES', W / 2, y, { align: 'center' }); y += 4.4;
  text(fmtMonth(m) + '  ·  ' + bills.length + ' bills', W / 2, y, { align: 'center' }); y += 5;
  rule();

  drawHead();
  font('normal', 9);
  lines2.forEach(r => {
    const lines = doc.splitTextToSize(r.name + ' (' + r.unit + ')', 50);
    const custs = doc.splitTextToSize(r.cust, 34);
    page(Math.max(lines.length, custs.length) * 4.4 + 1.6);
    text(custs, M, y);
    text(lines, 52, y);
    text(String(Math.round(r.qty * 100) / 100), 106, y, { align: 'right' });
    text(pdfMoney(r.rate), 126, y, { align: 'right' });
    text(fmtDate(r.iso), 132, y);
    text('#' + r.noTxt, 170, y, { align: 'right' });
    text(pdfMoney(r.amt), W - M, y, { align: 'right' });
    y += Math.max(lines.length, custs.length) * 4.4 + 1.6;
  });
  page(12); rule();

  font('bold', 12);
  text('TOTAL SALES', M, y);
  text(pdfMoney(grand), W - M, y, { align: 'right' });
  y += 7;

  if (y > 262) doc.addPage();
  y = 276;
  rule();
  font('normal', 8);
  text(PDF_FOOTER, W / 2, 288, { align: 'center' });
  return { doc, fileName: 'sales-' + m + '.pdf', bills: bills.length };
}

// same month ledger as a CSV — opens straight in Excel/Sheets
function monthCsv() {
  const m = $('histMonth').value;
  const bills = histBills();
  if (!bills.length) { toast('No sales in this month.'); return; }
  const lines2 = [];
  bills.forEach(b => b.items.forEach(it =>
    lines2.push({ cust: b.cust || 'Walk-in', name: it.name, unit: it.unit, qty: it.qty, rate: it.rate, iso: b.iso, no: b.no, noTxt: billNo(b), amt: it.qty * it.rate })));
  lines2.sort((a, b) => a.iso === b.iso ? a.no - b.no : a.iso.localeCompare(b.iso));
  const q = v => '"' + String(v).replace(/"/g, '""') + '"';
  const rows = ['"Customer","Item","Unit","Qty","Rate","Date","Bill","Amount"'];
  lines2.forEach(r => rows.push(
    [r.cust, r.name, r.unit, r.qty, r.rate, fmtDate(r.iso), '#' + r.noTxt, r.amt.toFixed(2)].map(q).join(',')));
  rows.push(',,,,,,,"TOTAL",' + q(bills.reduce((s, b) => s + b.total, 0).toFixed(2)));
  const blob = new Blob(['\uFEFF' + rows.join('\r\n')], { type: 'text/csv' }); // BOM so Excel reads UTF-8
  const url = URL.createObjectURL(blob);
  const a = document.createElement('a');
  a.href = url;
  a.download = 'ledger-' + m + '.csv';
  document.body.appendChild(a);
  a.click();
  a.remove();
  setTimeout(() => URL.revokeObjectURL(url), 5000);
  setStatus('Ledger CSV downloaded.', 'ok');
}

async function monthReport() {
  const { doc, fileName, bills } = buildMonthReportPdf();
  if (!bills) { toast('No sales in this month.'); return; }
  const s = await reportStamp('Month sales', fmtMonth($('histMonth').value) + ' · ' + bills + ' bills');
  stampPdfQr(doc, s.text, s.code);
  const res = await shareFile(doc.output('blob'), fileName,
    'Sales ' + fmtMonth($('histMonth').value) + ' — ' + bills + ' bills', '');
  if (res === 'shared') setStatus('Month report shared.', 'ok');
  else if (res === 'downloaded') setStatus('Month report downloaded.', 'ok');
}

function newInvoice() {
  archiveCurrent(); // safety net: log unsaved bill before clearing
  billRecorded = false;
  editingSale = null;
  items = [];
  $('custName').value = '';
  $('custPhone').value = '';
  $('discount').value = '';
  $('cashIn').value = '';
  $('udhaar').checked = false;
  $('billRemark').value = '';
  $('remarkRow').classList.add('hidden');
  if (skipAdvance) { skipAdvance = false; $('invoiceNo').value = String(invoiceCounter); }
  else advanceInvoice();
  renderItems(); renderTotals(); saveAll();
  setStatus('New invoice #' + invoiceCounter, 'ok');
}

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

/* ---------- profit & loss report (vendor-only — never on customer documents) ---------- */

// per-day shop expenses: rent, transport, wages — {date: amount}
function expMap() {
  try { return JSON.parse(localStorage.getItem(LS.exp)) || {}; } catch (e) { return {}; }
}

function pnlCalc() {
  const from = $('pnlFrom').value || todayIso();
  const to = $('pnlTo').value || from;
  let rev = 0, cogs = 0, missing = 0;
  sales.forEach(b => {
    if (b.voided || b.iso < from || b.iso > to) return;
    rev += b.total;
    (b.items || []).forEach(it => {
      if (it.cost > 0) cogs += it.qty * it.cost; else missing++;
    });
  });
  const exp = expMap();
  let expSum = 0;
  for (const d in exp) if (d >= from && d <= to) expSum += exp[d];
  const single = from === to;
  $('pnlExp').value = single ? (exp[from] || '') : expSum.toFixed(2);
  $('pnlExp').disabled = !single;
  const gross = rev - cogs;
  $('pnlRev').textContent = money(rev);
  $('pnlCogs').textContent = money(cogs);
  $('pnlGross').textContent = money(gross);
  $('pnlMargin').textContent = rev ? 'margin ' + Math.round(gross / rev * 100) + '%' : 'no sales in range';
  $('pnlNote').textContent = missing
    ? missing + ' billed item' + (missing === 1 ? ' has' : 's have') + ' no cost — profit is partial'
    : (single ? 'Showing today\'s report' : fmtDate(from) + ' → ' + fmtDate(to) + ' · expenses set per single day');
  const net = gross - expSum;
  const el = $('pnlNet');
  el.className = 'pnl-net ' + (net >= 0 ? 'up' : 'down');
  el.innerHTML = (net >= 0 ? 'NET PROFIT ' : 'NET LOSS ') + money(Math.abs(net))
    + '<span class="sub">gross profit − expenses</span>';
}

function wirePnl() {
  $('pnlBtn').addEventListener('click', () => {
    $('pnlFrom').value = todayIso();
    $('pnlTo').value = todayIso();
    pnlCalc();
    $('pnlModal').classList.remove('hidden');
  });
  $('pnlApply').addEventListener('click', pnlCalc);
  $('pnlClose').addEventListener('click', () => $('pnlModal').classList.add('hidden'));
  $('pnlModal').addEventListener('click', e => { if (e.target === $('pnlModal')) $('pnlModal').classList.add('hidden'); });
  $('pnlExp').addEventListener('change', () => {
    if ($('pnlFrom').value !== $('pnlTo').value) return;
    const m = expMap(), v = num($('pnlExp').value);
    if (v > 0) m[$('pnlFrom').value] = v; else delete m[$('pnlFrom').value];
    localStorage.setItem(LS.exp, JSON.stringify(m));
    pnlCalc();
  });
}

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
      r.cost = (vegRates[lc] || {}).cost || 0; // attach learned purchase cost for profit tracking
      items.push(r);
      if (r.rate > 0) vegRates[lc] = { rate: r.rate, unit: r.unit, cost: r.cost };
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

/* ---------- first-run welcome (guest) ---------- */

let authWired = false;

function showAuth() {
  $('authScreen').classList.remove('hidden');
  if (authWired) return;
  authWired = true;
  $('guestBtn').addEventListener('click', () => {
    localStorage.setItem(LS.auth, 'guest');
    $('authScreen').classList.add('hidden');
    init();
  });
}

/* ---------- init ---------- */

// nudge to export a JSON backup — data lives only on this device
function checkBackupReminder() {
  const banner = $('backupBanner');
  if (!sales.length || settings.backupNudgeOff === todayIso()) { banner.classList.add('hidden'); return; }
  const days = settings.lastBackup
    ? Math.round((new Date(todayIso()) - new Date(settings.lastBackup)) / 864e5) : null;
  if (days !== null && days <= 7) { banner.classList.add('hidden'); return; }
  $('backupMsg').textContent = days === null
    ? 'No backup yet — your bills live only on this phone.'
    : 'Backup is ' + days + ' days old — keep a fresh copy safe.';
  banner.classList.remove('hidden');
}

// license state: 'ok' | 'expired' | 'none' — 'ok' value = grandfathered old activation;
// hash licences re-check keys.json when online (revocable), stored expiry is enforced offline too
async function licenseState() {
  const v = localStorage.getItem(LS.license);
  if (!v) return 'none';
  if (v === 'ok') return 'ok';
  const until = localStorage.getItem(LS.licUntil);
  try {
    const res = await fetch('keys.json', { cache: 'no-store' });
    const data = await res.json();
    const sn = (data.shops || {})[v]; // pick up the issued shop serial when online
    if (sn) localStorage.setItem(LS.shop, sn);
    if ((data.keys || []).includes(v)) return 'ok';
    const sub = (data.subs || []).find(s => s.h === v);
    if (sub) return todayIso() <= sub.until ? 'ok' : 'expired';
    return 'none'; // revoked
  } catch (e) {
    if (until && todayIso() > until) return 'expired'; // offline — enforce the stored end date
    return 'ok'; // can't verify → never block the user
  }
}

async function init() {
  if (!localStorage.getItem(LS.auth)) { showAuth(); return; }
  // live-format the key field — dashes insert themselves as the user types
  $('licenseKey').addEventListener('input', () => {
    const el = $('licenseKey');
    const f = el.value.toUpperCase().replace(/[^A-Z0-9]/g, '').slice(0, 11); // alphanumerics only — dashes are added internally
    if (el.value !== f) el.value = f;
  });
  $('keyEye').addEventListener('click', () => {
    const k = $('licenseKey'), on = k.type === 'password';
    k.type = on ? 'text' : 'password';
    $('keyEye').classList.toggle('on', on);
    $('keyEye').title = on ? 'Hide key' : 'Show key';
  });
  const lic = await licenseState();
  if (lic === 'expired') {
    $('lockScreen').classList.remove('hidden');
    const u = localStorage.getItem(LS.licUntil) || '';
    $('lockMsg').textContent = 'Access ended' + (u ? ' on ' + fmtDate(u) : '') + ' — ask your seller for a renewal key.';
    $('activateBtn').addEventListener('click', activate);
    $('licenseKey').addEventListener('keydown', e => { if (e.key === 'Enter') activate(); });
    return;
  }
  if (LICENSE_ENABLED && lic !== 'ok') {
    $('lockScreen').classList.remove('hidden');
    $('activateBtn').addEventListener('click', activate);
    $('licenseKey').addEventListener('keydown', e => { if (e.key === 'Enter') activate(); });
    return; // stay on lock screen until activated
  }
  $('lockScreen').classList.add('hidden');
  $('appVer').textContent = APP_VERSION;
  loadAll();
  await loadSales(); // IndexedDB — async
  renderSettings();
  buildQuickItems();
  renderItems();
  renderTotals();
  $('invoiceNo').value = String(invoiceCounter);
  $('invoiceDate').value = todayIso();
  $('histMonth').value = todayIso().slice(0, 7);
  renderToday();
  checkBackupReminder();
  $('backupNow').addEventListener('click', () => { $('backupBanner').classList.add('hidden'); exportBackup(); });
  $('backupLater').addEventListener('click', () => {
    settings.backupNudgeOff = todayIso(); // snooze until tomorrow
    saveAll();
    $('backupBanner').classList.add('hidden');
  });

  ['shopName', 'shopOwner', 'shopTagline', 'shopTagline2', 'shopAddress', 'shopPhone'].forEach(id =>
    $(id).addEventListener('input', () => {
      settings[id] = $(id).value.trim();
      $('pmShop').textContent = settings.shopName || 'No shop name set';
      saveAll();
    }));
  $('currency').addEventListener('input', () => {
    settings.currency = $('currency').value.trim() || 'Rs';
    renderTotals(); saveAll();
  });

  $('addItemBtn').addEventListener('click', addItem);
  $('itemName').addEventListener('change', () => prefillRate($('itemName').value));
  [$('itemName'), $('itemQty'), $('itemRate')].forEach(el =>
    el.addEventListener('keydown', e => { if (e.key === 'Enter') addItem(); }));

  ['custName', 'custPhone', 'discount', 'cashIn'].forEach(id =>
    $(id).addEventListener('input', () => { renderTotals(); saveAll(); }));
  $('udhaar').addEventListener('change', () => {
    saveAll();
    if (!$('udhaar').checked) return;
    // warn when the named customer is a slow payer
    const name = $('custName').value.trim().toLowerCase();
    if (!name) return;
    const c = customerSummary().find(x => x.name.trim().toLowerCase() === name);
    const t = c && repayTrust(c);
    if (t && t.cls !== 'good') toast(c.name + ': ~' + t.days + 'd to repay — ' + t.tip);
  });

  const closeDone = () => { $('doneModal').classList.add('hidden'); newInvoice(); };
  $('doneShare').addEventListener('click', () => sharePdf(lastBilled || invoiceData()));
  $('doneOk').addEventListener('click', closeDone);
  // tapping outside only dismisses the popup — Done is what starts a fresh invoice
  $('doneModal').addEventListener('click', e => { if (e.target === $('doneModal')) $('doneModal').classList.add('hidden'); });
  $('cashYes').addEventListener('click', () => {
    const d = invoiceData();
    $('cashIn').value = Math.max(0, d.subtotal - d.discount); // cash = full total
    renderTotals();
    $('cashModal').classList.add('hidden');
    confirmBill(); // bill as fully paid
  });
  $('cashNo').addEventListener('click', () => {
    $('udhaar').checked = true;
    $('udhaar').dispatchEvent(new Event('change')); // draft save + slow-payer warning
    $('cashModal').classList.add('hidden');
    confirmBill(); // re-runs — now billed as udhaar (customer name still enforced)
  });

  $('dupYes').addEventListener('click', () => {
    $('dupModal').classList.add('hidden');
    if (dupPending) { const p = dupPending; dupPending = null; commitBill(p); }
  });
  $('dupNo').addEventListener('click', () => { dupPending = null; $('dupModal').classList.add('hidden'); });
  $('saveBillBtn').addEventListener('click', confirmBill);
  // after Done→newInvoice the form is empty — still share the just-billed receipt
  $('shareBtn').addEventListener('click', () => sharePdf(items.length || !lastBilled ? invoiceData() : lastBilled));


  $('reviewBtn').addEventListener('click', () => showReview(invoiceData()));
  $('reviewClose').addEventListener('click', hideReview);
  $('reviewModal').addEventListener('click', e => { if (e.target === $('reviewModal')) hideReview(); });
  $('reviewShare').addEventListener('click', () => sharePdf(previewData || invoiceData()));
  $('reviewPrint').addEventListener('click', () => printBill(previewData || invoiceData()));
  $('reviewOpenPdf').addEventListener('click', () => openPdf(previewData || invoiceData()));
  $('dayReportBtn').addEventListener('click', dayReport);
  $('stockReportBtn').addEventListener('click', stockReport);
  $('clearDayBtn').addEventListener('click', clearDraft);
  $('custReportBtn').addEventListener('click', customerReport);
  $('histMonth').addEventListener('change', renderHistSummary);
  $('histReportBtn').addEventListener('click', monthReport);
  $('histCsvBtn').addEventListener('click', monthCsv);
  wirePnl();
  $('rateCardBtn').addEventListener('click', rateCard);
  $('rateAddBtn').addEventListener('click', addRate);
  $('rateNew').addEventListener('keydown', e => { if (e.key === 'Enter') addRate(); });
  $('rateDropBtn').classList.add('ph'); // placeholder look until an item is picked
  $('rateDropBtn').addEventListener('click', e => {
    e.stopPropagation();
    const list = $('rateDropList');
    list.classList.toggle('hidden');
    $('rateDropBtn').classList.toggle('open', !list.classList.contains('hidden'));
  });
  document.addEventListener('click', e => {
    if (!e.target.closest('#rateDrop')) {
      $('rateDropList').classList.add('hidden');
      $('rateDropBtn').classList.remove('open');
    }
  });
  $('ledgerBtn').addEventListener('click', showAnalysis);
  $('analysisClose').addEventListener('click', hideAnalysis);
  $('analysisModal').addEventListener('click', e => { if (e.target === $('analysisModal')) hideAnalysis(); });
  $('analysisShare').addEventListener('click', customerReport);
  $('verifyOpenBtn').addEventListener('click', () => {
    $('profileMenu').classList.add('hidden');
    $('verifyModal').classList.remove('hidden');
    startVerifyCam();
  });
  $('verifyClose').addEventListener('click', closeVerify);
  $('verifyModal').addEventListener('click', e => { if (e.target === $('verifyModal')) closeVerify(); });
  $('verifyRescan').addEventListener('click', startVerifyCam);
  $('verifyCodeBtn').addEventListener('click', () => verifyByCode($('verifyCodeIn').value));
  wireScanBill();
  $('scanModal').addEventListener('click', e => { if (e.target === $('scanModal')) { stopScanCam(); $('scanModal').classList.add('hidden'); } });
  $('verifyCodeIn').addEventListener('keydown', e => { if (e.key === 'Enter') verifyByCode($('verifyCodeIn').value); });
  $('analysisOpenPdf').addEventListener('click', () => {
    const { doc, count } = buildCustomerReportPdf();
    if (!count) { toast('No named customers yet.'); return; }
    window.open(URL.createObjectURL(doc.output('blob')), '_blank');
  });
  $('backupBtn').addEventListener('click', exportBackup);
  const rst = $('restoreBtn');
  rst.addEventListener('click', () => {
    // two-tap confirm — replaces everything, so require a second tap first
    if (rst.dataset.arm) { delete rst.dataset.arm; rst.textContent = 'Restore backup'; $('restoreFile').click(); return; }
    rst.dataset.arm = '1';
    rst.textContent = 'Replaces ALL data — tap again';
    setTimeout(() => { delete rst.dataset.arm; rst.textContent = 'Restore backup'; }, 3000);
  });
  $('restoreFile').addEventListener('change', importBackup);

  $('profileBtn').addEventListener('click', e => {
    e.stopPropagation();
    $('profileMenu').classList.toggle('hidden');
    if (!$('profileMenu').classList.contains('hidden')) renderDashboard();
  });
  document.addEventListener('click', e => {
    if (!e.target.closest('#profileMenu')) $('profileMenu').classList.add('hidden');
  });

  if ('serviceWorker' in navigator) {
    // fresh build took over → offer a reload instead of forcing one mid-bill
    navigator.serviceWorker.addEventListener('controllerchange', () =>
      $('updateToast').classList.remove('hidden'));
    $('updateToast').addEventListener('click', () => location.reload());
    navigator.serviceWorker.register('sw.js').catch(() => {});
  }
}

document.addEventListener('DOMContentLoaded', init);

if (typeof module !== 'undefined' && module.exports) {
  module.exports = { buildPdf, buildDayReportPdf, buildStockReportPdf, loadAll };
}
