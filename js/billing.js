'use strict';
/* ---------- rendering ---------- */

function renderSettings() {
  $('shopName').value = settings.shopName;
  $('shopOwner').value = settings.shopOwner || '';
  $('shopTagline').value = settings.shopTagline || '';
  $('shopTagline2').value = settings.shopTagline2 || '';
  $('shopAddress').value = settings.shopAddress;
  $('shopPhone').value = settings.shopPhone;
  $('shopGst').value = settings.shopGst || '';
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
  const prev = vegRates[lc] || {};
  const unit = $('itemUnit').value;
  // block when the bill's total for this item exceeds stock — g↔kg converted;
  // other unit mismatches skip the check
  if (prev.stock != null) {
    const su = prev.unit || unit;
    const toSu = (u, q) => su === u ? q
      : (su === 'kg' && u === 'g') ? q / 1000
      : (su === 'g' && u === 'kg') ? q * 1000 : null;
    const already = items.reduce((s, i) =>
      i.name.toLowerCase() === lc ? s + (toSu(i.unit, i.qty) || 0) : s, 0);
    // editing a bill: its original qty was already deducted — count it as available again
    const own = editingSale ? editingSale.items.reduce((s, i) =>
      i.name.toLowerCase() === lc ? s + (toSu(i.unit, i.qty) || 0) : s, 0) : 0;
    const want = toSu(unit, qty);
    const avail = prev.stock + own;
    if (want != null && want + already > avail) {
      setStatus(name + ': only ' + avail + ' ' + su + ' in stock' +
        (already ? ' (' + already + ' ' + su + ' already billed)' : '') + '.', 'err');
      $('itemQty').focus();
      return; // notify and stop — don't add more than what's on hand
    }
  }
  const cost = prev.cost || 0; // learned purchase cost — set in profile > Inventory Data
  items.push({ name, qty, unit, rate, cost });
  // remember this price — it's the day's market rate until changed
  if (rate > 0) {
    vegRates[lc] = { rate, unit, cost, stock: prev.stock != null ? prev.stock : null };
    localStorage.setItem(LS.rates, JSON.stringify(vegRates));
  }
  // auto-add new items to quick pick so they become one-tap chips
  if (addVegName(name)) buildQuickItems();
  $('itemName').value = ''; $('itemQty').value = ''; $('itemRate').value = '';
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
}

function buildQuickItems() {
  // type-ahead on the item field — allVeg names + anything ever priced
  const dl = $('itemSuggest');
  dl.innerHTML = '';
  const seen = {};
  allVeg().concat(Object.keys(vegRates)).forEach(v => {
    if (seen[v.toLowerCase()]) return;
    seen[v.toLowerCase()] = 1;
    const o = document.createElement('option');
    o.value = v;
    dl.appendChild(o);
  });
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

