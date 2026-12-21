/* My Finance - Yogesh  (data: Google Sheet "My Finance - Data") */
(function () {
'use strict';

// Google Apps Script web app link (Sheet sathe jodan). Khali hoy to entry phone ma rahe ane pachhi jay.
var API_URL = 'https://script.google.com/macros/s/AKfycbzqw00D40Et0uN9ORRjGdlm79i7WeN-8iiYXfB-kG83vDATZU9Co43LSdZy_-PQaUg8dw/exec';
var SHEET_URL = 'https://docs.google.com/spreadsheets/d/1yorRW5YZv7xDfMbpS635-IOiC9t7wH3EF7wn0KCDbrQ/edit';
var APP_VER = '1.4';

var INCOME_CATS = ['Pagar / Salary', 'Dukan / Business', 'Vyaj / Interest', 'Bhadu / Rent', 'Bheti / Gift', 'Biju / Other'];
var EXPENSE_CATS = ['Ghar Kharch / Household', 'Khavanu / Food', 'Kariyanu / Grocery', 'Petrol / Fuel', 'Bill / Light-Gas',
  'Mobile / Recharge', 'Bhadu / Rent', 'Dava / Medical', 'Bhantar / Education', 'Kapda / Shopping', 'Pravas / Travel',
  'EMI / Loan', 'Bachat / Savings', 'Biju / Other'];
var COLORS = ['#22A55B', '#E5484D', '#3466D6', '#F2A93B', '#8B5CF6', '#14B8A6', '#EC4899', '#64748B', '#84CC16', '#F97316', '#0EA5E9', '#A16207', '#DB2777', '#475569'];
var DEFAULT_ACCOUNTS = [
  { name: 'HDFC Bank', type: 'Bank', opening: '', order: 1 },
  { name: 'IDBI Bank', type: 'Bank', opening: '', order: 2 },
  { name: 'Wallet', type: 'Wallet', opening: 2330, order: 3 },
  { name: 'Cash in Shop', type: 'Cash', opening: '', order: 4 }
];
var OLD_NAMES = { 'Bank 1': 'HDFC Bank', 'Bank 2': 'IDBI Bank' };

// ---------- storage ----------
var LS = window.localStorage;
function lsGet(k, d) { try { var v = LS.getItem('mf_' + k); return v == null ? d : JSON.parse(v); } catch (e) { return d; } }
function lsSet(k, v) { try { LS.setItem('mf_' + k, JSON.stringify(v)); } catch (e) {} }

var state = {
  data: lsGet('data', { transactions: [], accounts: DEFAULT_ACCOUNTS.slice(), goals: [] }),
  queue: lsGet('queue', []),
  pin: lsGet('pin', ''),
  online: false,
  syncing: false
};
// Juna naam (Bank 1 / Bank 2) vali phone ma padeli entry nava naam par
(function migrate() {
  if (lsGet('accVer', 0) >= 2) return;
  var hasServer = !!LS.getItem('mf_data');
  if (!hasServer) state.data.accounts = DEFAULT_ACCOUNTS.slice();
  state.queue.forEach(function (op) { if (op.tx) { if (OLD_NAMES[op.tx.account]) op.tx.account = OLD_NAMES[op.tx.account]; if (OLD_NAMES[op.tx.toAccount]) op.tx.toAccount = OLD_NAMES[op.tx.toAccount]; } });
  ['Income', 'Expense'].forEach(function (k) { var v = lsGet('lastAcc_' + k, ''); if (OLD_NAMES[v]) lsSet('lastAcc_' + k, OLD_NAMES[v]); });
  lsSet('queue', state.queue); lsSet('accVer', 2);
})();
function netOK() { return navigator.onLine !== false; }
function api() { return lsGet('api', '') || API_URL; }

// ---------- helpers ----------
function $(s, r) { return (r || document).querySelector(s); }
function esc(s) { return String(s == null ? '' : s).replace(/[&<>"']/g, function (c) { return { '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]; }); }
function money(n) {
  n = Number(n) || 0;
  var neg = n < 0; n = Math.abs(n);
  var s = n.toLocaleString('en-IN', { maximumFractionDigits: 2 });
  return (neg ? '-' : '') + '₹' + s;
}
function uid() { return Date.now().toString(36) + Math.random().toString(36).slice(2, 7); }
function today() { var d = new Date(); return ymd(d); }
function ymd(d) { return d.getFullYear() + '-' + ('0' + (d.getMonth() + 1)).slice(-2) + '-' + ('0' + d.getDate()).slice(-2); }
var MONTHS = ['Jan', 'Feb', 'Mar', 'Apr', 'May', 'Jun', 'Jul', 'Aug', 'Sep', 'Oct', 'Nov', 'Dec'];
function niceDate(s) { if (!s) return ''; var p = String(s).split('-'); if (p.length < 3) return s; return Number(p[2]) + ' ' + MONTHS[Number(p[1]) - 1] + ' ' + p[0]; }
function monthKey(s) { return String(s || '').slice(0, 7); }
function monthName(k) { var p = k.split('-'); return MONTHS[Number(p[1]) - 1] + ' ' + p[0]; }
function addMonth(k, n) { var p = k.split('-'); var d = new Date(Number(p[0]), Number(p[1]) - 1 + n, 1); return d.getFullYear() + '-' + ('0' + (d.getMonth() + 1)).slice(-2); }
function short(cat) { return String(cat || '').split(' / ')[0]; }

var toastT;
function toast(msg) { var t = $('#toast'); t.textContent = msg; t.classList.add('show'); clearTimeout(toastT); toastT = setTimeout(function () { t.classList.remove('show'); }, 2600); }
function loading(on, text) { $('#overlayText').textContent = text || 'Save thai rahyu che...'; $('#overlay').classList.toggle('show', !!on); }

// ---------- data view (server data + entries waiting to go) ----------
function view() {
  var d = JSON.parse(JSON.stringify(state.data));
  var pendingIds = {};
  state.queue.forEach(function (op) {
    if (op.action === 'addTx') { if (!d.transactions.some(function (t) { return t.id === op.tx.id; })) { var t = Object.assign({}, op.tx, { pending: true }); d.transactions.push(t); } pendingIds[op.tx.id] = 1; }
    else if (op.action === 'deleteTx') { d.transactions = d.transactions.filter(function (t) { return t.id !== op.id; }); }
    else if (op.action === 'saveAccount') {
      var key = op.acc.oldName || op.acc.name, found = false;
      d.accounts.forEach(function (a) { if (a.name === key) { found = true; a.name = op.acc.name; a.opening = op.acc.opening; if (op.acc.type) a.type = op.acc.type; } });
      if (!found) d.accounts.push({ name: op.acc.name, type: op.acc.type || 'Bank', opening: op.acc.opening, order: d.accounts.length + 1 });
      if (op.acc.oldName && op.acc.oldName !== op.acc.name) d.transactions.forEach(function (t) { if (t.account === op.acc.oldName) t.account = op.acc.name; if (t.toAccount === op.acc.oldName) t.toAccount = op.acc.name; });
    }
    else if (op.action === 'saveGoal') { var g = d.goals.filter(function (x) { return x.id === op.goal.id; })[0]; if (g) Object.assign(g, op.goal); else d.goals.push(Object.assign({}, op.goal)); }
    else if (op.action === 'deleteGoal') { d.goals = d.goals.filter(function (x) { return x.id !== op.id; }); }
  });
  d.transactions.forEach(function (t) { if (pendingIds[t.id] && !t.savedAt) t.pending = true; });
  d.accounts.sort(function (a, b) { return (a.order || 0) - (b.order || 0); });
  d.transactions.sort(function (a, b) { return (b.date + (b.savedAt || '~') + b.id).localeCompare(a.date + (a.savedAt || '~') + a.id); });
  return d;
}
function balances(d) {
  var b = {};
  d.accounts.forEach(function (a) { b[a.name] = Number(a.opening) || 0; });
  d.transactions.forEach(function (t) {
    var amt = Number(t.amount) || 0;
    if (t.type === 'Income') b[t.account] = (b[t.account] || 0) + amt;
    else if (t.type === 'Expense') b[t.account] = (b[t.account] || 0) - amt;
    else if (t.type === 'Transfer') { b[t.account] = (b[t.account] || 0) - amt; b[t.toAccount] = (b[t.toAccount] || 0) + amt; }
  });
  return b;
}
function monthTotals(d, mk) {
  var inc = 0, exp = 0;
  d.transactions.forEach(function (t) { if (monthKey(t.date) !== mk) return; if (t.type === 'Income') inc += Number(t.amount) || 0; if (t.type === 'Expense') exp += Number(t.amount) || 0; });
  return { inc: inc, exp: exp, save: inc - exp };
}
function accIcon(a) { return a.type === 'Wallet' ? IC.wallet : a.type === 'Cash' ? IC.cash : IC.bank; }
function walletName(d) { var w = d.accounts.filter(function (a) { return a.type === 'Wallet'; })[0]; return w ? w.name : 'Wallet'; }

// ---------- server ----------
function call(body, timeoutMs) {
  var url = api();
  if (!url) return Promise.reject(new Error('NOAPI'));
  body.pin = state.pin;
  var ctrl = window.AbortController ? new AbortController() : null;
  var tm = setTimeout(function () { if (ctrl) ctrl.abort(); }, timeoutMs || 25000);
  return fetch(url, { method: 'POST', body: JSON.stringify(body), signal: ctrl ? ctrl.signal : undefined, redirect: 'follow' })
    .then(function (r) { return r.json(); })
    .then(function (j) { clearTimeout(tm); return j; }, function (e) { clearTimeout(tm); throw e; });
}
function gotData(j) {
  if (j && j.data) {
    var d = j.data;
    if (!d.accounts || !d.accounts.length) d.accounts = state.data.accounts;
    state.data = d; lsSet('data', d);
  }
}
function setOnline(v) { state.online = v; updateSync(); }

// Send everything waiting. Returns promise of true when all saved.
function flush() {
  if (!api()) { updateSync(); return Promise.resolve(false); }
  if (!state.pin) { updateSync(); return Promise.resolve(false); }
  if (!netOK()) { setOnline(false); return Promise.resolve(false); }
  if (state.syncing) return state.syncing;
  var list = state.queue.slice();
  var p = list.length ? call({ action: 'addMany', list: list }) : call({ action: 'all' });
  state.syncing = p.then(function (j) {
    if (j && j.ok) {
      var sentIds = list.map(function (o) { return o.opId; });
      state.queue = state.queue.filter(function (o) { return sentIds.indexOf(o.opId) === -1; });
      lsSet('queue', state.queue);
      gotData(j); setOnline(true); return true;
    }
    if (j && (j.error === 'PIN' || j.error === 'NOPIN')) { showLock(j.error); }
    else if (j && j.error) toast('Sheet: ' + j.error);
    setOnline(false); return false;
  }).catch(function () { setOnline(false); return false; })
    .then(function (ok) { state.syncing = false; render(); return ok; });
  return state.syncing;
}

// Save one change: show loading, send, then show result.
function commit(op, okMsg) {
  if (op.action === 'deleteTx' && state.queue.some(function (o) { return o.action === 'addTx' && o.tx.id === op.id; })) {
    state.queue = state.queue.filter(function (o) { return !(o.action === 'addTx' && o.tx.id === op.id); });
    lsSet('queue', state.queue); render(); toast(okMsg || 'Delete thai gayu ✓'); return Promise.resolve(true);
  }
  op.opId = uid();
  state.queue.push(op); lsSet('queue', state.queue);
  render();
  if (!api() || !state.pin) {
    toast('Phone ma save thayu. Sheet sathe jodaya pachhi tya jashe.');
    return Promise.resolve(true);
  }
  if (!netOK()) {
    toast('Net nathi. Entry phone ma save thai, net aavta j Sheet ma jashe.');
    return Promise.resolve(true);
  }
  loading(true, 'Save thai rahyu che...');
  var done = false;
  var slow = setTimeout(function () {
    if (done) return; done = true; loading(false);
    toast('Net dhimu che. Entry phone ma save che, pachhal thi Sheet ma jashe.');
  }, 8000);
  return flush().then(function (ok) {
    clearTimeout(slow);
    if (done) { if (ok) toast(okMsg || 'Sheet ma save thai gayu ✓'); return true; }
    done = true; loading(false);
    toast(ok ? (okMsg || 'Save thai gayu ✓') : 'Net nathi. Entry phone ma save che, net aavta Sheet ma jashe.');
    return true;
  });
}

// ---------- icons ----------
var IC = {
  up: '<svg width="18" height="18" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.4" stroke-linecap="round" stroke-linejoin="round"><path d="M12 19V5M5 12l7-7 7 7"/></svg>',
  down: '<svg width="18" height="18" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.4" stroke-linecap="round" stroke-linejoin="round"><path d="M12 5v14M19 12l-7 7-7-7"/></svg>',
  save: '<svg width="18" height="18" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.2" stroke-linecap="round" stroke-linejoin="round"><path d="M19 7V5a2 2 0 0 0-2-2H5a2 2 0 0 0-2 2v14a2 2 0 0 0 2 2h12a2 2 0 0 0 2-2v-2"/><path d="M21 12h-6a2 2 0 0 0 0 4h6v-4z"/></svg>',
  bank: '<svg width="17" height="17" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.2" stroke-linecap="round" stroke-linejoin="round"><path d="M3 10h18L12 4 3 10zM5 10v8M9.5 10v8M14.5 10v8M19 10v8M3 21h18"/></svg>',
  cash: '<svg width="17" height="17" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.2" stroke-linecap="round" stroke-linejoin="round"><rect x="2" y="6" width="20" height="12" rx="2"/><circle cx="12" cy="12" r="2.5"/><path d="M6 10v4M18 10v4"/></svg>',
  wallet: '<svg width="17" height="17" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.2" stroke-linecap="round" stroke-linejoin="round"><rect x="2" y="6" width="20" height="14" rx="3"/><path d="M16 13h2M2 10h20"/></svg>',
  back: '<svg width="20" height="20" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.4" stroke-linecap="round" stroke-linejoin="round"><path d="M15 18l-6-6 6-6"/></svg>',
  next: '<svg width="20" height="20" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.4" stroke-linecap="round" stroke-linejoin="round"><path d="M9 18l6-6-6-6"/></svg>',
  plus: '<svg width="20" height="20" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.6" stroke-linecap="round"><path d="M12 5v14M5 12h14"/></svg>',
  minus: '<svg width="20" height="20" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.6" stroke-linecap="round"><path d="M5 12h14"/></svg>',
  swap: '<svg width="20" height="20" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.4" stroke-linecap="round" stroke-linejoin="round"><path d="M7 7h13l-4-4M17 17H4l4 4"/></svg>',
  trash: '<svg width="17" height="17" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><path d="M3 6h18M8 6V4h8v2M6 6l1 14h10l1-14"/></svg>'
};

// ---------- router ----------
var route = { name: 'dashboard', arg: '' };
var ui = { txFilter: 'all', txMonth: '', repMonth: today().slice(0, 7), repKind: 'Expense', walletMode: 'add' };
function go(name, arg) { location.hash = '#' + name + (arg ? '/' + encodeURIComponent(arg) : ''); }
function readHash() {
  var h = (location.hash || '#dashboard').slice(1).split('/');
  route.name = h[0] || 'dashboard'; route.arg = h[1] ? decodeURIComponent(h[1]) : '';
}
window.addEventListener('hashchange', function () { readHash(); render(); window.scrollTo(0, 0); });

function render() {
  var d = view();
  var map = { dashboard: rDash, add: rAdd, accounts: rAccounts, wallet: rWallet, transactions: rTx, goals: rGoals, reports: rReports, settings: rSettings };
  var fn = map[route.name] || rDash;
  $('#app').innerHTML = fn(d);
  var navName = { add: 'dashboard', accounts: 'dashboard', wallet: 'dashboard' }[route.name] || route.name;
  Array.prototype.forEach.call(document.querySelectorAll('#nav button'), function (b) { b.classList.toggle('on', b.getAttribute('data-go') === navName); });
  $('#nav').classList.toggle('hide', route.name === 'add');
  if (fn.after) fn.after(d);
  updateSync();
}
function updateSync() {
  var el = $('#syncPill'); if (!el) return;
  var n = state.queue.length, txt, cls;
  if (!netOK()) { txt = 'Offline' + (n ? ' · ' + n + ' entry baki' : ''); cls = 'off'; }
  else if (!api()) { txt = 'Sheet jodvani baki'; cls = 'off'; }
  else if (n) { txt = n + ' entry baki'; cls = 'wait'; }
  else if (state.online) { txt = 'Sheet ma save'; cls = ''; }
  else { txt = 'Offline'; cls = 'off'; }
  el.innerHTML = '<span class="dot ' + cls + '"></span>' + txt;
}
function head(title, gj, backTo) {
  return '<div class="screen-h">' + (backTo ? '<button class="back" data-go="' + backTo + '">' + IC.back + '</button>' : '') +
    '<div><h1>' + title + '</h1><div class="gj">' + gj + '</div></div></div>';
}
function txRow(t, withDel) {
  var isIn = t.type === 'Income', isEx = t.type === 'Expense';
  var cls = isIn ? 'bg-in' : isEx ? 'bg-ex' : 'bg-sv';
  var sign = isIn ? '+' : isEx ? '-' : '';
  var icon = isIn ? IC.down : isEx ? IC.up : IC.swap;
  var title = t.type === 'Transfer' ? (short(t.category) || 'Transfer') : short(t.category) || t.type;
  var sub = t.type === 'Transfer' ? esc(t.account) + ' → ' + esc(t.toAccount) : esc(t.account);
  sub += ' · ' + niceDate(t.date) + (t.notes ? ' · ' + esc(t.notes) : '');
  return '<div class="tx"><div class="ic ' + cls + '">' + icon + '</div><div class="mid"><div class="c">' + esc(title) + '</div><div class="s">' + sub + '</div></div>' +
    '<div><div class="a ' + (isIn ? 'in' : isEx ? 'ex' : '') + '">' + sign + money(t.amount) + '</div>' + (t.pending ? '<div class="p">Sheet ma javanu baki</div>' : '') + '</div>' +
    (withDel ? '<button class="del" data-del="' + esc(t.id) + '" aria-label="Delete">' + IC.trash + '</button>' : '') + '</div>';
}

// ---------- Dashboard ----------
function rDash(d) {
  var b = balances(d), mk = today().slice(0, 7), m = monthTotals(d, mk), total = 0;
  d.accounts.forEach(function (a) { total += b[a.name] || 0; });
  var hr = new Date().getHours();
  var greet = hr < 12 ? 'Good Morning' : hr < 17 ? 'Good Afternoon' : 'Good Evening';
  var h = '<div class="top"><div><h1>My Finance</h1><div class="sub">' + greet + ', Yogesh</div></div><div class="sync" id="syncPill"></div></div>';
  if (!netOK()) h += '<div class="banner">Net nathi. App chalu che, entry phone ma save thase ane net aavta j Sheet ma jashe.</div>';
  else if (!api()) h += '<div class="banner">Google Sheet hju jodayeli nathi. Entry phone ma save thase ane jodaya pachhi Sheet ma jase.</div>';
  h += '<div class="hero"><div class="lbl">Kul Paisa / Total Balance</div><div class="big">' + money(total) + '</div><div class="small">Bank + Wallet + Dukan nu cash badhu bhegu</div></div>';
  h += '<div class="grid3">' +
    '<div class="mini"><div class="ic bg-in">' + IC.down + '</div><div class="lbl">Aavak<br>Income</div><div class="val in">' + money(m.inc) + '</div></div>' +
    '<div class="mini"><div class="ic bg-ex">' + IC.up + '</div><div class="lbl">Kharch<br>Expense</div><div class="val ex">' + money(m.exp) + '</div></div>' +
    '<div class="mini"><div class="ic bg-sv">' + IC.save + '</div><div class="lbl">Bachat<br>Savings</div><div class="val" style="color:#3466D6">' + money(m.save) + '</div></div></div>';
  h += '<div class="muted" style="margin:6px 4px 0">' + monthName(mk) + ' mahina no hisab</div>';
  h += '<div class="btns"><button class="bigbtn g" data-add="Income">' + IC.plus + '<span>Add Income<small>Aavak umero</small></span></button>' +
    '<button class="bigbtn r" data-add="Expense">' + IC.minus + '<span>Add Expense<small>Kharch umero</small></span></button></div>';
  h += '<div class="sec"><h2>Mara Khata / My Accounts</h2><button class="lnk" data-go="accounts">Badha</button></div><div class="accs">';
  d.accounts.slice(0, 8).forEach(function (a) {
    var isW = a.type === 'Wallet';
    h += '<button class="acc" data-go="' + (isW ? 'wallet' : 'accounts') + '"><div class="aic">' + accIcon(a) + '</div><div class="nm">' + esc(a.name) + '</div><div class="val">' + money(b[a.name]) + '</div>' +
      (isW ? '<div class="note">Wallet ma padela che</div>' : '') + '</button>';
  });
  h += '</div>';
  h += '<div class="sec"><h2>Recent Transactions</h2><button class="lnk" data-go="transactions">Badha jovo</button></div><div class="list">';
  var rec = d.transactions.slice(0, 6);
  h += rec.length ? rec.map(function (t) { return txRow(t, false); }).join('') : '<div class="empty">Hju koi entry nathi.<br>Add Income ke Add Expense dabavo.</div>';
  h += '</div>';
  return h;
}

// ---------- Add Entry ----------
var form = { type: 'Expense', cat: '', acc: '' };
function rAdd(d) {
  if (route.arg === 'Income' || route.arg === 'Expense') { if (form.type !== route.arg) form.cat = ''; form.type = route.arg; }
  var isIn = form.type === 'Income';
  var cats = isIn ? INCOME_CATS : EXPENSE_CATS;
  var h = head('Add Entry', 'Navi entry umero', 'dashboard');
  h += '<div class="seg"><button class="' + (isIn ? 'on in' : '') + '" data-type="Income">Aavak / Income</button><button class="' + (!isIn ? 'on ex' : '') + '" data-type="Expense">Kharch / Expense</button></div>';
  h += '<div class="field"><label>Rakam / Amount (₹)</label><input class="inp amt" id="fAmt" type="number" inputmode="decimal" min="0" step="0.01" placeholder="Rakam nakho"></div>';
  h += '<div class="field"><label>Tarikh / Date</label><input class="inp" id="fDate" type="date" value="' + today() + '"></div>';
  h += '<div class="field"><label>Prakar / Category</label><div class="chips">' + cats.map(function (c) {
    return '<button class="chip ' + (form.cat === c ? 'on ' + (isIn ? '' : 'ex') : '') + '" data-cat="' + esc(c) + '">' + esc(c) + '</button>'; }).join('') + '</div></div>';
  if (!form.acc || !d.accounts.some(function (a) { return a.name === form.acc; })) {
    var last = lsGet('lastAcc_' + form.type, '');
    form.acc = (last && d.accounts.some(function (a) { return a.name === last; })) ? last : (form.type === 'Expense' ? walletName(d) : (d.accounts[0] || {}).name);
  }
  h += '<div class="field"><label>Khatu / Account</label><div class="accpick">' + d.accounts.map(function (a) {
    return '<button class="pk ' + (form.acc === a.name ? 'on ' + (isIn ? '' : 'ex') : '') + '" data-pickacc="' + esc(a.name) + '"><span class="pi">' + accIcon(a) + '</span>' + esc(a.name) + '</button>'; }).join('') + '</div></div>';
  h += '<div class="field"><label>Nondh / Notes</label><input class="inp" id="fNotes" type="text" placeholder="Jem ke: dudh, pagar, light bill"></div>';
  h += '<button class="save ' + (isIn ? '' : 'ex') + '" id="fSave">Save</button>';
  return h;
}
rAdd.after = function (d) {
  setTimeout(function () { var a = $('#fAmt'); if (a) a.focus(); }, 80);
};
function saveEntry() {
  var amt = Number($('#fAmt').value);
  if (!(amt > 0)) { toast('Rakam nakho'); $('#fAmt').focus(); return; }
  if (!form.cat) { toast('Category pasand karo'); return; }
  var tx = { id: uid(), date: $('#fDate').value || today(), type: form.type, amount: amt, category: form.cat, account: form.acc, toAccount: '', notes: $('#fNotes').value.trim() };
  lsSet('lastAcc_' + form.type, tx.account);
  form.cat = ''; form.acc = '';
  location.hash = '#dashboard'; readHash();
  commit({ action: 'addTx', tx: tx });
}

// ---------- My Accounts ----------
function rAccounts(d) {
  var b = balances(d);
  var h = head('My Accounts', 'Mara Khata', 'dashboard');
  h += '<div class="list">';
  d.accounts.forEach(function (a) {
    var isW = a.type === 'Wallet';
    h += '<div class="row"><div style="display:flex;gap:12px;align-items:center"><div class="aic" style="width:40px;height:40px;border-radius:14px;background:var(--gl);color:var(--g2);display:grid;place-items:center">' + accIcon(a) + '</div>' +
      '<div class="k">' + esc(a.name) + '<small>' + (isW ? 'Wallet ma padela che' : a.type === 'Cash' ? 'Dukan nu cash' : 'Bank khatu') + '</small></div></div>' +
      '<div style="text-align:right"><div style="font-weight:800;font-size:16px">' + money(b[a.name]) + '</div><button class="sbtn gr" style="margin-top:6px" data-editacc="' + esc(a.name) + '">Badlo</button></div></div>';
  });
  h += '</div><button class="save" data-newacc="1">+ Navu Khatu / Add Account</button>';
  h += '<p class="muted" style="margin:14px 6px">Shuruaat ni rakam (Opening) khatu badlo ma nakhi shakay. Koi rakam pehlathi nakheli nathi, fakt Wallet ma 2330.</p>';
  return h;
}
function accSheet(d, name) {
  var a = d.accounts.filter(function (x) { return x.name === name; })[0] || { name: '', type: 'Bank', opening: '' };
  openSheet('<div class="grab"></div><h3>' + (name ? 'Khatu badlo' : 'Navu khatu') + '</h3>' +
    '<div class="field"><label>Naam / Name</label><input class="inp" id="aName" value="' + esc(a.name) + '" placeholder="Jem ke: HDFC Bank"></div>' +
    '<div class="field"><label>Prakar / Type</label><select class="inp" id="aType"><option' + (a.type === 'Bank' || !a.type ? ' selected' : '') + '>Bank</option><option' + (a.type === 'Wallet' ? ' selected' : '') + '>Wallet</option><option' + (a.type === 'Cash' ? ' selected' : '') + '>Cash</option></select></div>' +
    '<div class="field"><label>Shuruaat ni rakam / Opening (₹)</label><input class="inp" id="aOpen" type="number" inputmode="decimal" value="' + esc(a.opening) + '" placeholder="Rakam nakho"></div>' +
    '<button class="save" id="aSave">Save</button>');
  $('#aSave').onclick = function () {
    var nm = $('#aName').value.trim();
    if (!nm) { toast('Naam nakho'); return; }
    if (nm !== name && d.accounts.some(function (x) { return x.name === nm; })) { toast('Aa naam nu khatu pehla thi che'); return; }
    var op = $('#aOpen').value;
    closeSheet();
    commit({ action: 'saveAccount', acc: { name: nm, oldName: name || '', type: $('#aType').value, opening: op === '' ? '' : Number(op) } });
  };
}

// ---------- My Wallet ----------
function rWallet(d) {
  var b = balances(d), w = walletName(d), mode = ui.walletMode;
  var banks = d.accounts.filter(function (a) { return a.name !== w; });
  var h = head('My Wallet', 'Maru Wallet', 'dashboard');
  h += '<div class="card walletbig"><div class="lbl">Wallet ma padela che</div><div class="big">' + money(b[w]) + '</div></div>';
  h += '<div class="wbtns">' +
    '<button class="wbtn ' + (mode === 'add' ? 'on' : '') + '" data-wmode="add"><div class="ic bg-in">' + IC.plus + '</div>Add Cash<small>Paisa umero</small></button>' +
    '<button class="wbtn ' + (mode === 'withdraw' ? 'on' : '') + '" data-wmode="withdraw"><div class="ic bg-ex">' + IC.minus + '</div>Withdraw<small>Paisa kadho</small></button>' +
    '<button class="wbtn ' + (mode === 'transfer' ? 'on' : '') + '" data-wmode="transfer"><div class="ic bg-sv">' + IC.swap + '</div>Transfer<small>Feravo</small></button></div>';
  h += '<div class="card" style="margin-top:14px">';
  h += '<div class="field" style="margin-top:0"><label>Rakam / Amount (₹)</label><input class="inp amt" id="wAmt" type="number" inputmode="decimal" min="0" step="0.01" placeholder="Rakam nakho"></div>';
  var opt = function (arr) { return arr.map(function (x) { return '<option value="' + esc(x[0]) + '">' + esc(x[1]) + '</option>'; }).join(''); };
  if (mode === 'add') {
    h += '<div class="field"><label>Kyathi aavya? / From</label><select class="inp" id="wFrom">' + opt([['__in', 'Bahar thi (Aavak / Income)']].concat(banks.map(function (a) { return [a.name, a.name + ' mathi upadya']; }))) + '</select></div>';
  } else if (mode === 'withdraw') {
    h += '<div class="field"><label>Kya gaya? / To</label><select class="inp" id="wTo">' + opt([['__ex', 'Kharch ma (Expense)']].concat(banks.map(function (a) { return [a.name, a.name + ' ma jama karya']; }))) + '</select></div>';
  } else {
    var all = d.accounts.map(function (a) { return [a.name, a.name]; });
    h += '<div class="field"><label>Kyathi / From</label><select class="inp" id="tFrom">' + opt(all) + '</select></div>';
    h += '<div class="field"><label>Kya / To</label><select class="inp" id="tTo">' + opt(all) + '</select></div>';
  }
  h += '<div class="field"><label>Tarikh / Date</label><input class="inp" id="wDate" type="date" value="' + today() + '"></div>';
  h += '<div class="field"><label>Nondh / Notes</label><input class="inp" id="wNotes" type="text" placeholder="Nondh (jaruri nathi)"></div>';
  h += '<button class="save ' + (mode === 'withdraw' ? 'ex' : '') + '" id="wSave">Save</button></div>';
  var wtx = d.transactions.filter(function (t) { return t.account === w || t.toAccount === w; }).slice(0, 10);
  h += '<div class="sec"><h2>Wallet ni entry</h2></div><div class="list">' + (wtx.length ? wtx.map(function (t) { return txRow(t, false); }).join('') : '<div class="empty">Hju koi entry nathi</div>') + '</div>';
  return h;
}
rWallet.after = function (d) {
  var w = walletName(d);
  if (ui.walletMode === 'transfer') { $('#tFrom').value = w; var o = d.accounts.filter(function (a) { return a.name !== w; })[0]; if (o) $('#tTo').value = o.name; }
};
function saveWallet() {
  var d = view(), w = walletName(d);
  var amt = Number($('#wAmt').value);
  if (!(amt > 0)) { toast('Rakam nakho'); return; }
  var base = { id: uid(), date: $('#wDate').value || today(), amount: amt, notes: $('#wNotes').value.trim(), toAccount: '' };
  var tx;
  if (ui.walletMode === 'add') {
    var f = $('#wFrom').value;
    tx = f === '__in' ? Object.assign(base, { type: 'Income', category: 'Cash Aavak / Cash In', account: w })
      : Object.assign(base, { type: 'Transfer', category: 'Add Cash', account: f, toAccount: w });
  } else if (ui.walletMode === 'withdraw') {
    var t = $('#wTo').value;
    tx = t === '__ex' ? Object.assign(base, { type: 'Expense', category: 'Biju / Other', account: w })
      : Object.assign(base, { type: 'Transfer', category: 'Withdraw', account: w, toAccount: t });
  } else {
    var fr = $('#tFrom').value, to = $('#tTo').value;
    if (fr === to) { toast('Kyathi ane Kya alag rakho'); return; }
    tx = Object.assign(base, { type: 'Transfer', category: 'Transfer', account: fr, toAccount: to });
  }
  commit({ action: 'addTx', tx: tx });
}

// ---------- Transactions ----------
function rTx(d) {
  var h = head('Transactions', 'Badhi Len-Den');
  var months = {}; d.transactions.forEach(function (t) { months[monthKey(t.date)] = 1; });
  var mlist = Object.keys(months).filter(Boolean).sort().reverse();
  var f = ui.txFilter;
  h += '<div class="filters">' + [['all', 'Badhu / All'], ['Income', 'Aavak'], ['Expense', 'Kharch'], ['Transfer', 'Transfer']].map(function (x) {
    return '<button class="chip ' + (f === x[0] ? 'on' : '') + '" data-txf="' + x[0] + '">' + x[1] + '</button>'; }).join('') + '</div>';
  h += '<select class="inp" id="txMonth" style="margin-bottom:12px"><option value="">Badha mahina</option>' + mlist.map(function (m) { return '<option value="' + m + '"' + (ui.txMonth === m ? ' selected' : '') + '>' + monthName(m) + '</option>'; }).join('') + '</select>';
  var list = d.transactions.filter(function (t) { return (f === 'all' || t.type === f) && (!ui.txMonth || monthKey(t.date) === ui.txMonth); });
  var inc = 0, exp = 0; list.forEach(function (t) { if (t.type === 'Income') inc += t.amount; if (t.type === 'Expense') exp += t.amount; });
  h += '<div class="grid3" style="margin:0 0 12px"><div class="mini"><div class="lbl">Aavak</div><div class="val in">' + money(inc) + '</div></div><div class="mini"><div class="lbl">Kharch</div><div class="val ex">' + money(exp) + '</div></div><div class="mini"><div class="lbl">Entry</div><div class="val">' + list.length + '</div></div></div>';
  h += '<div class="list">' + (list.length ? list.map(function (t) { return txRow(t, true); }).join('') : '<div class="empty">Koi entry nathi</div>') + '</div>';
  return h;
}

// ---------- Goals ----------
function rGoals(d) {
  var h = head('Goals', 'Mara Lakshya');
  h += '<div class="list">';
  if (!d.goals.length) h += '<div class="empty">Hju koi goal nathi.<br>Jem ke: Makan, Gaadi, Bachat</div>';
  d.goals.forEach(function (g) {
    var pct = g.target > 0 ? Math.min(100, Math.round(g.saved / g.target * 100)) : 0;
    h += '<div class="goal"><div class="top2"><div class="nm">' + esc(g.name) + '</div><div class="pill">' + pct + '%</div></div>' +
      '<div class="bar"><i style="width:' + pct + '%"></i></div>' +
      '<div class="meta"><span>Bhega: <b>' + money(g.saved) + '</b></span><span>Lakshya: <b>' + money(g.target) + '</b></span></div>' +
      (g.date ? '<div class="meta" style="margin-top:4px"><span>Tarikh: ' + niceDate(g.date) + '</span><span>Baki joiye: ' + money(Math.max(0, g.target - g.saved)) + '</span></div>' : '<div class="meta" style="margin-top:4px"><span></span><span>Baki joiye: ' + money(Math.max(0, g.target - g.saved)) + '</span></div>') +
      '<div class="acts"><button class="sbtn" data-gadd="' + esc(g.id) + '">+ Paisa umero</button><button class="sbtn gr" data-gedit="' + esc(g.id) + '">Badlo</button><button class="sbtn r" data-gdel="' + esc(g.id) + '">Delete</button></div></div>';
  });
  h += '</div><button class="save" data-gnew="1">+ Navu Goal / Add Goal</button>';
  return h;
}
function goalSheet(d, id) {
  var g = d.goals.filter(function (x) { return x.id === id; })[0] || { id: '', name: '', target: '', saved: '', date: '' };
  openSheet('<div class="grab"></div><h3>' + (id ? 'Goal badlo' : 'Navu Goal') + '</h3>' +
    '<div class="field"><label>Goal nu naam / Name</label><input class="inp" id="gName" value="' + esc(g.name) + '" placeholder="Jem ke: Makan"></div>' +
    '<div class="field"><label>Lakshya rakam / Target (₹)</label><input class="inp" id="gTarget" type="number" inputmode="decimal" value="' + esc(g.target) + '" placeholder="Rakam nakho"></div>' +
    '<div class="field"><label>Atyar sudhi bhega / Saved (₹)</label><input class="inp" id="gSaved" type="number" inputmode="decimal" value="' + esc(g.saved) + '" placeholder="Rakam nakho"></div>' +
    '<div class="field"><label>Kyare sudhi / Target Date</label><input class="inp" id="gDate" type="date" value="' + esc(g.date) + '"></div>' +
    '<button class="save" id="gSave">Save</button>');
  $('#gSave').onclick = function () {
    var nm = $('#gName').value.trim(), tg = Number($('#gTarget').value);
    if (!nm) { toast('Goal nu naam nakho'); return; }
    if (!(tg > 0)) { toast('Lakshya rakam nakho'); return; }
    closeSheet();
    commit({ action: 'saveGoal', goal: { id: id || uid(), name: nm, target: tg, saved: Number($('#gSaved').value) || 0, date: $('#gDate').value } });
  };
}
function goalAddSheet(d, id) {
  var g = d.goals.filter(function (x) { return x.id === id; })[0]; if (!g) return;
  openSheet('<div class="grab"></div><h3>' + esc(g.name) + ' ma paisa umero</h3><div class="muted">Atyare bhega: ' + money(g.saved) + '</div>' +
    '<div class="field"><label>Rakam / Amount (₹)</label><input class="inp amt" id="gaAmt" type="number" inputmode="decimal" placeholder="Rakam nakho"></div><button class="save" id="gaSave">Save</button>');
  setTimeout(function () { $('#gaAmt').focus(); }, 80);
  $('#gaSave').onclick = function () {
    var a = Number($('#gaAmt').value); if (!(a > 0)) { toast('Rakam nakho'); return; }
    closeSheet();
    commit({ action: 'saveGoal', goal: { id: g.id, name: g.name, target: g.target, saved: (Number(g.saved) || 0) + a, date: g.date } });
  };
}

// ---------- Reports ----------
function donut(parts) {
  var total = parts.reduce(function (s, p) { return s + p.v; }, 0);
  if (!total) return '<div class="empty">Aa mahina ma koi entry nathi</div>';
  var R = 70, C = 2 * Math.PI * R, off = 0, segs = '';
  parts.forEach(function (p) { var len = p.v / total * C; segs += '<circle r="' + R + '" cx="90" cy="90" fill="none" stroke="' + p.c + '" stroke-width="26" stroke-dasharray="' + len + ' ' + (C - len) + '" stroke-dashoffset="' + (-off) + '" transform="rotate(-90 90 90)"/>'; off += len; });
  return '<svg viewBox="0 0 180 180" width="180" height="180" style="display:block;margin:6px auto">' + segs +
    '<text x="90" y="86" text-anchor="middle" font-size="12" fill="#5B6E62">Kul</text><text x="90" y="104" text-anchor="middle" font-size="15" font-weight="800" fill="#13261B">' + money(total) + '</text></svg>';
}
function bars(d, endMonth) {
  var months = []; for (var i = 5; i >= 0; i--) months.push(addMonth(endMonth, -i));
  var vals = months.map(function (m) { return monthTotals(d, m); });
  var max = Math.max.apply(null, vals.map(function (v) { return Math.max(v.inc, v.exp); }).concat([1]));
  var W = 320, H = 170, bw = 16, gap = W / 6, s = '';
  vals.forEach(function (v, i) {
    var x = i * gap + gap / 2, hi = v.inc / max * (H - 40), he = v.exp / max * (H - 40);
    s += '<rect x="' + (x - bw - 2) + '" y="' + (H - 22 - hi) + '" width="' + bw + '" height="' + Math.max(hi, 1.5) + '" rx="5" fill="#22A55B"/>';
    s += '<rect x="' + (x + 2) + '" y="' + (H - 22 - he) + '" width="' + bw + '" height="' + Math.max(he, 1.5) + '" rx="5" fill="#E5484D"/>';
    s += '<text x="' + x + '" y="' + (H - 6) + '" text-anchor="middle" font-size="11" fill="#5B6E62">' + MONTHS[Number(months[i].split('-')[1]) - 1] + '</text>';
  });
  return '<div class="chartbox"><svg viewBox="0 0 ' + W + ' ' + H + '" width="100%" style="display:block">' + '<line x1="0" x2="' + W + '" y1="' + (H - 22) + '" y2="' + (H - 22) + '" stroke="#E4EFE8"/>' + s + '</svg>' +
    '<div class="legend" style="grid-template-columns:1fr 1fr"><div><i style="background:#22A55B"></i><span>Aavak / Income</span></div><div><i style="background:#E5484D"></i><span>Kharch / Expense</span></div></div></div>';
}
function rReports(d) {
  var mk = ui.repMonth, kind = ui.repKind, m = monthTotals(d, mk);
  var h = head('Reports', 'Hisab ane Chart');
  h += '<div class="month"><button data-rm="-1">' + IC.back + '</button><b>' + monthName(mk) + '</b><button data-rm="1">' + IC.next + '</button></div>';
  h += '<div class="grid3" style="margin:0 0 12px"><div class="mini"><div class="lbl">Aavak</div><div class="val in">' + money(m.inc) + '</div></div><div class="mini"><div class="lbl">Kharch</div><div class="val ex">' + money(m.exp) + '</div></div><div class="mini"><div class="lbl">Bachat</div><div class="val" style="color:#3466D6">' + money(m.save) + '</div></div></div>';
  var byCat = {};
  d.transactions.forEach(function (t) { if (t.type === kind && monthKey(t.date) === mk) byCat[t.category] = (byCat[t.category] || 0) + t.amount; });
  var parts = Object.keys(byCat).map(function (k, i) { return { k: k, v: byCat[k] }; }).sort(function (a, b) { return b.v - a.v; });
  parts.forEach(function (p, i) { p.c = COLORS[i % COLORS.length]; });
  h += '<div class="card"><div class="sec" style="margin:0 0 6px"><h2>Category Chart</h2></div>' +
    '<div class="seg" style="box-shadow:none;background:var(--gll)"><button class="' + (kind === 'Expense' ? 'on ex' : '') + '" data-rk="Expense">Kharch</button><button class="' + (kind === 'Income' ? 'on in' : '') + '" data-rk="Income">Aavak</button></div>' +
    donut(parts) + '<div class="legend">' + parts.map(function (p) { return '<div><i style="background:' + p.c + '"></i><span>' + esc(p.k) + '</span><b>' + money(p.v) + '</b></div>'; }).join('') + '</div></div>';
  h += '<div class="card" style="margin-top:14px"><div class="sec" style="margin:0 0 10px"><h2>Monthly Chart</h2><span class="muted">Chhella 6 mahina</span></div>' + bars(d, mk) + '</div>';
  return h;
}

// ---------- Settings ----------
function rSettings(d) {
  var h = head('Settings', 'Setting');
  h += '<div class="list">' +
    '<div class="row"><div class="k">Google Sheet<small>Badho data aa Sheet ma save thay che</small></div><a class="pill" href="' + SHEET_URL + '" target="_blank" rel="noopener">Kholo</a></div>' +
    '<div class="row"><div class="k">Sync<small id="syncInfo">' + (state.queue.length ? state.queue.length + ' entry Sheet ma javani baki' : (api() ? 'Badhi entry Sheet ma che' : 'Sheet hju jodayeli nathi')) + '</small></div><button class="pill" data-sync="1">Hamna Sync</button></div>' +
    '<div class="row"><div class="k">My Accounts<small>HDFC Bank, IDBI Bank, Wallet, Cash in Shop</small></div><button class="pill" data-go="accounts">Kholo</button></div>' +
    '<div class="row"><div class="k">My Wallet<small>Add Cash, Withdraw, Transfer</small></div><button class="pill" data-go="wallet">Kholo</button></div>' +
    '<div class="row"><div class="k">Aa phone par Lock<small>Farithi kholta PIN puchhse</small></div><button class="pill r" data-lockme="1">Lock karo</button></div>' +
    '</div>';
  h += '<div class="list" style="margin-top:14px"><div class="row"><div class="k">Sheet jodan (Advanced)<small>Apps Script link. Saamanya rite kai karvanu nathi.</small></div></div>' +
    '<div style="padding:0 0 14px"><input class="inp" id="apiInp" placeholder="https://script.google.com/macros/s/.../exec" value="' + esc(lsGet('api', '')) + '"><button class="sbtn" style="margin-top:8px" data-saveapi="1">Save link</button></div></div>';
  h += '<p class="muted" style="text-align:center;margin-top:18px">My Finance v' + APP_VER + ' · Data: Google Sheet "My Finance - Data"</p>';
  return h;
}

// ---------- bottom sheet / confirm ----------
function openSheet(html) { $('#sheetBox').innerHTML = html; $('#sheet').classList.add('show'); }
function closeSheet() { $('#sheet').classList.remove('show'); }
$('#sheet').addEventListener('click', function (e) { if (e.target.id === 'sheet') closeSheet(); });
function confirmBox(msg, yesText, fn) {
  openSheet('<div class="grab"></div><h3>' + esc(msg) + '</h3><div class="btns"><button class="bigbtn" style="background:#F1F4F2;color:#5B6E62;box-shadow:none" id="cNo">Na</button><button class="bigbtn r" id="cYes">' + esc(yesText) + '</button></div>');
  $('#cNo').onclick = closeSheet;
  $('#cYes').onclick = function () { closeSheet(); fn(); };
}

// ---------- clicks ----------
document.addEventListener('click', function (e) {
  var el = e.target.closest('button,[data-go]'); if (!el) return;
  var a = el.dataset;
  if (a.go) { go(a.go); return; }
  if (a.add) { form.cat = ''; form.acc = ''; go('add', a.add); return; }
  if (a.pickacc) {
    form.acc = a.pickacc;
    Array.prototype.forEach.call(document.querySelectorAll('[data-pickacc]'), function (c) { c.className = 'pk' + (c.dataset.pickacc === form.acc ? ' on' + (form.type === 'Expense' ? ' ex' : '') : ''); });
    return;
  }
  if (a.type) { if (form.type !== a.type) { form.cat = ''; form.acc = ''; } form.type = a.type; go('add', a.type); render(); return; }
  if (a.cat) {
    form.cat = a.cat;
    Array.prototype.forEach.call(document.querySelectorAll('[data-cat]'), function (c) { c.className = 'chip' + (c.dataset.cat === form.cat ? ' on' + (form.type === 'Expense' ? ' ex' : '') : ''); });
    return;
  }
  if (el.id === 'fSave') { saveEntry(); return; }
  if (el.id === 'wSave') { saveWallet(); return; }
  if (a.wmode) { ui.walletMode = a.wmode; render(); return; }
  if (a.del) { var id = a.del; confirmBox('Aa entry delete karvi che?', 'Delete', function () { commit({ action: 'deleteTx', id: id }, 'Delete thai gayu ✓'); }); return; }
  if (a.txf) { ui.txFilter = a.txf; render(); return; }
  if (a.editacc) { accSheet(view(), a.editacc); return; }
  if (a.newacc) { accSheet(view(), ''); return; }
  if (a.gnew) { goalSheet(view(), ''); return; }
  if (a.gedit) { goalSheet(view(), a.gedit); return; }
  if (a.gadd) { goalAddSheet(view(), a.gadd); return; }
  if (a.gdel) { var gid = a.gdel; confirmBox('Aa goal delete karvu che?', 'Delete', function () { commit({ action: 'deleteGoal', id: gid }, 'Delete thai gayu ✓'); }); return; }
  if (a.rm) { ui.repMonth = addMonth(ui.repMonth, Number(a.rm)); render(); return; }
  if (a.rk) { ui.repKind = a.rk; render(); return; }
  if (a.sync) { loading(true, 'Sync thai rahyu che...'); flush().then(function (ok) { loading(false); toast(ok ? 'Badhu Sheet ma save che ✓' : (api() ? 'Internet nathi. Pachhi try karo.' : 'Sheet hju jodayeli nathi')); }); return; }
  if (a.lockme) { state.pin = ''; lsSet('pin', ''); showLock('PIN'); return; }
  if (a.saveapi) { var v = $('#apiInp').value.trim(); if (v && !/^https:\/\/script\.google\.com\/macros\/s\/[\w-]+\/exec$/.test(v)) { toast('Link sacho nathi'); return; } lsSet('api', v); toast('Link save thai gayu'); boot(); return; }
});
document.addEventListener('change', function (e) {
  if (e.target.id === 'txMonth') { ui.txMonth = e.target.value; render(); }
});
document.addEventListener('keydown', function (e) {
  if (e.key === 'Enter' && route.name === 'add' && e.target.tagName === 'INPUT') { e.preventDefault(); saveEntry(); }
});

// ---------- PIN lock ----------
var lockMode = 'PIN';
function showLock(kind) {
  lockMode = kind === 'NOPIN' ? 'NEW' : 'PIN';
  $('#lockTitle').textContent = lockMode === 'NEW' ? 'Navo PIN banavo' : 'PIN nakho';
  $('#lockText').textContent = lockMode === 'NEW' ? 'Tamara My Finance mate 4 thi 6 ank no PIN rakho. Darek phone ke PC par aa j PIN chalse.' : 'Tamaro My Finance PIN nakho';
  $('#pinBtn').textContent = lockMode === 'NEW' ? 'PIN Save karo' : 'Kholo';
  $('#pinMsg').textContent = kind === 'PIN' && state.pinTried ? 'PIN khoto che, farithi nakho' : '';
  $('#pinInput').value = '';
  $('#lock').classList.add('show');
  setTimeout(function () { $('#pinInput').focus(); }, 100);
}
function pinSubmit() {
  var p = $('#pinInput').value.trim();
  if (!/^\d{4,6}$/.test(p)) { $('#pinMsg').textContent = '4 thi 6 ank nakho'; return; }
  $('#pinBtn').disabled = true; $('#pinMsg').textContent = 'Chalu thai rahyu che...';
  var body = lockMode === 'NEW' ? { action: 'setpin', pin: p } : { action: 'all', pin: p };
  var url = api();
  fetch(url, { method: 'POST', body: JSON.stringify(body), redirect: 'follow' }).then(function (r) { return r.json(); }).then(function (j) {
    $('#pinBtn').disabled = false;
    if (j && j.ok) {
      state.pin = p; lsSet('pin', p); state.pinTried = false;
      gotData(j); setOnline(true);
      $('#lock').classList.remove('show');
      if (state.queue.length) flush(); else render();
      toast(lockMode === 'NEW' ? 'PIN bani gayo ✓' : 'Swagat che ✓');
    } else if (j && j.error === 'NOPIN') { showLock('NOPIN'); }
    else { state.pinTried = true; showLock('PIN'); }
  }).catch(function () { $('#pinBtn').disabled = false; $('#pinMsg').textContent = 'Internet nathi. Farithi try karo.'; });
}
$('#pinBtn').addEventListener('click', pinSubmit);
$('#pinInput').addEventListener('keydown', function (e) { if (e.key === 'Enter') pinSubmit(); });

// ---------- start ----------
function boot() {
  readHash(); render();
  if (!api()) return;
  if (!state.pin) {
    fetch(api(), { method: 'POST', body: JSON.stringify({ action: 'status' }), redirect: 'follow' }).then(function (r) { return r.json(); })
      .then(function (j) { showLock(j && j.pinSet ? 'PIN' : 'NOPIN'); }).catch(function () { setOnline(false); });
    return;
  }
  flush();
}
window.addEventListener('online', function () { render(); flush(); });
window.addEventListener('offline', function () { setOnline(false); render(); });
// Net aave tyare baki entry aapo aap Sheet ma moklo
setInterval(function () { if (state.queue.length && netOK() && api() && state.pin && !state.syncing) flush(); }, 30000);
try { if (navigator.storage && navigator.storage.persist) navigator.storage.persist(); } catch (e) {}
document.addEventListener('visibilitychange', function () { if (document.visibilityState === 'visible' && api() && state.pin) flush(); });
boot();

if ('serviceWorker' in navigator) {
  var hadSW = !!navigator.serviceWorker.controller;
  navigator.serviceWorker.register('sw.js', { updateViaCache: 'none' }).then(function (r) { if (r && r.update) r.update(); }).catch(function () {});
  var reloaded = !hadSW;
  navigator.serviceWorker.addEventListener('controllerchange', function () {
    if (reloaded || $('#sheet').classList.contains('show') || route.name === 'add') return;
    reloaded = true; location.reload();
  });
}
})();
