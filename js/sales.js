'use strict';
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
    const prev = vegRates[lc] || {};
    // decrement in the sale's unit so stock stays consistent with the entry's unit
    const su = prev.unit || it.unit;
    const factor = (su === 'kg' && it.unit === 'g') ? 1000
      : (su === 'g' && it.unit === 'kg') ? 0.001
      : (su === it.unit) ? 1 : null;
    const stock = prev.stock == null ? null
      : factor == null ? prev.stock // unknown unit conversion — leave untouched
      : Math.max(0, prev.stock * factor - it.qty);
    vegRates[lc] = { rate: it.rate, unit: it.unit, cost: it.cost || prev.cost || 0, stock };
  });
  localStorage.setItem(LS.rates, JSON.stringify(vegRates));
}

// put sold quantities back on the shelf — used when a bill is edited or voided
function restockItems(list) {
  list.forEach(it => {
    const prev = vegRates[it.name.trim().toLowerCase()];
    if (!prev || prev.stock == null) return;
    const su = prev.unit || it.unit;
    const factor = (su === 'kg' && it.unit === 'g') ? 1000
      : (su === 'g' && it.unit === 'kg') ? 0.001
      : (su === it.unit) ? 1 : null;
    if (factor == null) return;
    prev.stock += it.qty * factor;
  });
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
  restockItems(b.items); // return old quantities before re-deducting the edited ones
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

// customer-name suggestions while typing — keeps spellings identical so
// the same person groups under one entry in Customer Summary / ledger
function renderCustSuggest() {
  const dl = $('custNames');
  const seen = {};
  dl.innerHTML = '';
  sales.forEach(b => {
    const n = (b.cust || '').trim();
    if (n && !seen[n.toLowerCase()]) {
      seen[n.toLowerCase()] = 1;
      const o = document.createElement('option');
      o.value = n;
      dl.appendChild(o);
    }
  });
}

function renderToday() {
  const t = sales.filter(s => s.iso === todayIso() && !s.voided);
  $('todayCount').textContent = t.length ? '· ' + t.length + (t.length === 1 ? ' bill' : ' bills') : '';
  renderCustSuggest();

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

