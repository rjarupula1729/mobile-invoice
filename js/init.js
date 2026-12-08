'use strict';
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

  ['shopName', 'shopOwner', 'shopTagline', 'shopTagline2', 'shopAddress', 'shopPhone', 'shopGst'].forEach(id =>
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
  $('stockNew').addEventListener('keydown', e => { if (e.key === 'Enter') addRate(); });
  $('rateItem').addEventListener('focus', renderRateDrop);
  $('rateItem').addEventListener('input', renderRateDrop);
  $('rateItem').addEventListener('keydown', e => {
    if (e.key === 'Enter') $('costNew').focus();
    if (e.key === 'Escape') $('rateDropList').classList.add('hidden');
  });
  document.addEventListener('click', e => {
    if (!e.target.closest('#rateDrop')) $('rateDropList').classList.add('hidden');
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
