// Mbill license manager — mint, list and revoke access keys.
//   node make-key.js "Vendor Name"                 mint a perpetual key
//   node make-key.js "Vendor Name" --months 3      mint a key valid 3 months (renewal income)
//   node make-key.js "Vendor Name" --until 2026-06-30
//   node make-key.js --list                        show all issued licenses
//   node make-key.js --revoke "Vendor" or <tail>   revoke a license
// Licenses are tracked in licenses.json (owner-side — keep it private).
// Deployed keys.json is updated automatically; commit + push it so devices see it.
const crypto = require('crypto');
const fs = require('fs');

const KEYS_FILE = 'keys.json';
const REG_FILE = 'licenses.json';

const load = f => { try { return JSON.parse(fs.readFileSync(f, 'utf8')); } catch (e) { return null; } };
const save = (f, d) => fs.writeFileSync(f, JSON.stringify(d, null, 2) + '\n');
const reg = () => load(REG_FILE) || { licenses: [] };
const keys = () => load(KEYS_FILE) || { keys: [] };
const today = () => new Date().toISOString().slice(0, 10);

const args = process.argv.slice(2);
const flag = n => { const i = args.indexOf(n); return i > -1 ? args[i + 1] : null; };
const name = args.find(a => !a.startsWith('--') && !['--months', '--until'].includes(args[args.indexOf(a) - 1]));

if (args[0] === '--list') {
  const r = reg();
  if (!r.licenses.length) return console.log('No licenses issued yet.');
  console.log('Vendor                Tail    Shop    Issued       Until        Status   Key');
  r.licenses.forEach(l => {
    const st = l.revoked ? 'REVOKED' : (l.until && l.until < today() ? 'expired' : 'active');
    console.log(
      (l.vendor || '?').padEnd(22),
      l.hash.slice(0, 4).padEnd(8),
      (l.shop || '—').padEnd(8),
      (l.issued || '').slice(0, 10).padEnd(13),
      (l.until || 'forever').padEnd(13),
      st.padEnd(9),
      l.revoked ? '—' : l.key);
  });
  return;
}

if (args[0] === '--revoke') {
  const q = (args[1] || '').trim();
  if (!q) return console.log('Usage: node make-key.js --revoke "Vendor"  or  --revoke <hash-tail>');
  const r = reg(), k = keys();
  const hit = r.licenses.find(l =>
    !l.revoked && ((l.vendor || '').toLowerCase() === q.toLowerCase() || l.hash.startsWith(q.toLowerCase())));
  if (!hit) return console.log('No active license matches "' + q + '".');
  hit.revoked = new Date().toISOString();
  k.keys = (k.keys || []).filter(h => h !== hit.hash);
  k.subs = (k.subs || []).filter(s => s.h !== hit.hash);
  if (k.shops) delete k.shops[hit.hash];
  save(REG_FILE, r); save(KEYS_FILE, k);
  return console.log('Revoked ' + (hit.vendor || hit.hash.slice(0, 4))
    + ' — their devices re-lock on next online check. Push keys.json.');
}

// expiry: --months N → today + N months, or --until YYYY-MM-DD
let until = flag('--until') || null;
if (!until && flag('--months')) {
  const d = new Date();
  d.setMonth(d.getMonth() + parseInt(flag('--months'), 10));
  until = d.toISOString().slice(0, 10);
}
if (until && !/^\d{4}-\d{2}-\d{2}$/.test(until)) {
  return console.log('Bad --until date — use YYYY-MM-DD.');
}

const key = 'VEG-'
  + crypto.randomBytes(2).toString('hex').toUpperCase()
  + '-'
  + crypto.randomBytes(2).toString('hex').toUpperCase();
const hash = crypto.createHash('sha256').update(key).digest('hex');
const r = reg(), k = keys();

// issue the next shop serial — assigned by the owner at mint time, so it's truly unique.
// devices pull it from keys.json during activation and keep it forever (offline-safe).
k.meta = k.meta || { next: 1 };
const shop = 'V' + String(k.meta.next++).padStart(4, '0');
(k.shops = k.shops || {})[hash] = shop;

r.licenses.push({ vendor: name || '', key, hash, shop, until, issued: new Date().toISOString() });
if (until) {
  (k.subs = k.subs || []).push({ h: hash, until });
} else if (!(k.keys || []).includes(hash)) {
  (k.keys = k.keys || []).push(hash);
}
save(REG_FILE, r); save(KEYS_FILE, k);
console.log('Key for ' + (name || 'buyer') + ':', key,
  until ? '(valid till ' + until + ')' : '(no expiry)',
  '· ShopNo ' + shop);
console.log('Registered in licenses.json + added to keys.json — push keys.json so devices can activate.');
