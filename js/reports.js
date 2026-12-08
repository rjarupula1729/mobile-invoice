'use strict';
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
    shopGst: settings.shopGst,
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
  restockItems(b.items); // a voided bill shouldn't have consumed stock
  saveSales();
  renderToday();
  setStatus('Bill #' + b.no + ' voided — kept on record.', 'ok');
}

// cumulative per-customer totals across stored sales (~2 years)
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

