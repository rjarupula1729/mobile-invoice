'use strict';
/* ---------- my prices editor — manual rate card control ---------- */

const RATE_UNITS = ['kg', 'g', 'pcs', 'dozen', 'bunch', 'litre'];

function persistRates() {
  localStorage.setItem(LS.rates, JSON.stringify(vegRates));
}

function renderRateEditor() {
  const el = $('rateList');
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
    const ci = document.createElement('input');
    ci.type = 'number';
    ci.inputMode = 'decimal';
    ci.min = '0';
    ci.step = 'any';
    ci.value = v.cost || '';
    ci.placeholder = 'cost';
    ci.title = 'Purchase cost — feeds profit, never shown to customers';
    const si = document.createElement('input');
    si.type = 'number';
    si.inputMode = 'decimal';
    si.min = '0';
    si.step = 'any';
    si.value = v.stock != null ? v.stock : '';
    si.placeholder = 'qty';
    si.title = 'Stock on hand — drops as you sell';
    const save = () => {
      const val = num(ri.value);
      const cv = num(ci.value);
      if (val > 0) {
        vegRates[k] = { rate: val, unit: ru.value, cost: cv, stock: si.value === '' ? null : num(si.value) };
        persistRates();
      } else ri.value = v.rate;
    };
    ri.addEventListener('change', save);
    ru.addEventListener('change', save);
    ci.addEventListener('change', save);
    si.addEventListener('change', save);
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
    row.append(nm, ci, ru, ri, si, rm);
    el.appendChild(row);
  });
}

// suggestion list under the inventory item field — filters as you type;
// a name that's not listed can still be saved as a brand-new item
function renderRateDrop() {
  const q = $('rateItem').value.trim().toLowerCase();
  const list = $('rateDropList');
  list.innerHTML = '';
  const unpriced = allVeg().filter(v => !vegRates[v.toLowerCase()]);
  const hits = (q ? unpriced.filter(v => v.toLowerCase().includes(q)) : unpriced).slice(0, 8);
  hits.forEach(v => {
    const d = document.createElement('div');
    d.textContent = v;
    d.addEventListener('click', () => {
      $('rateItem').value = v;
      list.classList.add('hidden');
      $('costNew').focus();
    });
    list.appendChild(d);
  });
  if (!hits.length) {
    list.innerHTML = '<div class="muted">' + (q ? 'New item — press + to save it' : 'All items priced — type a new name') + '</div>';
  }
  list.classList.remove('hidden');
}

function addRate() {
  const name = $('rateItem').value.trim().replace(/\s+/g, ' ');
  const r = num($('rateNew').value);
  if (!name) { toast('Type or pick an item name.'); return; }
  if (!(r > 0)) { toast('Enter a rate.'); return; }
  vegRates[name.toLowerCase()] = {
    rate: r,
    unit: $('rateUnit').value,
    cost: num($('costNew').value),
    stock: $('stockNew').value === '' ? null : num($('stockNew').value)
  };
  persistRates();
  if (addVegName(name)) buildQuickItems(); // brand-new name → becomes a quick-pick chip too
  $('rateItem').value = '';
  $('rateDropList').classList.add('hidden');
  $('rateNew').value = ''; $('costNew').value = ''; $('stockNew').value = '';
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

