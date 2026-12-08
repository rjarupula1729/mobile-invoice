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

let settings = { shopName: '', shopOwner: '', shopTagline: '', shopTagline2: '', shopAddress: '', shopPhone: '', shopGst: '', currency: 'Rs' };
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

