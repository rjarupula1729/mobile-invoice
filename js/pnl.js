'use strict';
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

