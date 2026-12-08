'use strict';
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
    expenses: expMap(),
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
    localStorage.setItem(LS.exp, JSON.stringify(d.expenses && typeof d.expenses === 'object' ? d.expenses : {}));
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
  text('STOCK SUMMARY', W / 2, y, { align: 'center' }); y += 4.4;
  text(fmtDate(todayIso()) + '  ·  ' + bills.length + ' bills', W / 2, y, { align: 'center' }); y += 5;
  rule();

  font('bold', 9);
  text('Item', M, y);
  text('Sold', 150, y, { align: 'right' });
  text('Left', W - M, y, { align: 'right' });
  y += 2; rule();
  font('normal', 9);
  // sold lines + every stock-tracked item (even unsold — that's what you reorder tomorrow)
  const rows = {};
  summary.forEach(s => { rows[s.name.toLowerCase()] = { name: s.name, unit: s.unit, qty: s.qty }; });
  Object.entries(vegRates).forEach(([k, v]) => {
    if (v.stock == null) return;
    if (!rows[k]) rows[k] = { name: k, unit: v.unit, qty: 0 };
    rows[k].left = v.stock;
    rows[k].leftUnit = v.unit;
  });
  const ordered = Object.values(rows).sort((a, b) => a.name.localeCompare(b.name));
  const out = [];
  ordered.forEach(r => {
    const lines = doc.splitTextToSize(r.name, 100);
    page(lines.length * 4.4 + 1.6);
    text(lines, M, y);
    text(r.qty ? (Math.round(r.qty * 100) / 100) + ' ' + r.unit : '—', 150, y, { align: 'right' });
    if (r.left != null) {
      const l = Math.round(r.left * 100) / 100;
      text(l + ' ' + r.leftUnit, W - M, y, { align: 'right' });
      if (r.left <= 0) out.push(r.name);
    } else text('—', W - M, y, { align: 'right' });
    y += lines.length * 4.4 + 1.6;
  });
  page(6); rule();
  if (out.length) {
    font('bold', 9);
    text('Order tomorrow: ' + out.join(', '), M, y);
    y += 5;
  }

  if (y > 262) doc.addPage();
  y = 276;
  rule();
  font('normal', 8);
  text(PDF_FOOTER, W / 2, 288, { align: 'center' });
  return { doc, fileName: 'stock-summary-' + todayIso() + '.pdf', items: ordered.length };
}

async function stockReport() {
  const { doc, fileName, items } = buildStockReportPdf();
  if (!items) { setStatus('Nothing sold and no stock tracked yet.', 'err'); return; }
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

