'use strict';
/* ---------- PDF ---------- */

function invoiceData() {
  return {
    shopName: settings.shopName || 'Vegetable Shop',
    shopOwner: settings.shopOwner,
    shopTagline: settings.shopTagline,
    shopTagline2: settings.shopTagline2,
    shopAddress: settings.shopAddress,
    shopPhone: settings.shopPhone,
    shopGst: settings.shopGst,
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
    if (d.shopGst) { text('GST: ' + d.shopGst, W - M, y + 1.6, { align: 'right' }); }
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
    + (d.shopGst ? '<br>GST: ' + esc(d.shopGst) : '')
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
  if (d.shopGst) h += '<div class="ps-sub">GST: ' + esc(d.shopGst) + '</div>';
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

