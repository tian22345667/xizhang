/* 汐账 2.9 · 月账单 / 日历 / 报告 / 资产 / 算式与小票手动记账 / 自动记账（数据全部本机） */
(function () {
  'use strict';
  const P = window.XiParser;
  const EXPENSE_CATS = P.EXPENSE_CATS;
  const INCOME_CATS = P.INCOME_CATS;
  const EXPENSE_SUBCATS = P.EXPENSE_SUBCATS || {};
  const INCOME_SUBCATS = P.INCOME_SUBCATS || {};
  const STORE_KEY = 'xizhang.transactions.v1';
  const ACCT_KEY = 'xizhang.accounts.v1';
  const SETTINGS_KEY = 'xizhang.settings.v1';
  const SEEN_KEY = 'xizhang.notify.seen.v1';

  const ACCT_TYPES = [
    { id: '现金', icon: 'icons/cash.png' },
    { id: '银行卡', icon: 'icons/bank.png' },
    { id: '支付宝', icon: 'icons/alipay.png' },
    { id: '微信', icon: 'icons/wechat.png' },
    { id: '证券', icon: 'icons/security.png' },
    { id: '负债', icon: 'icons/liability.png' },
    { id: '其他', icon: 'icons/other.png' }
  ];

  const $ = (s, r) => (r || document).querySelector(s);
  const $$ = (s, r) => Array.from((r || document).querySelectorAll(s));
  const pad2 = (n) => String(n).padStart(2, '0');
  const round2 = (n) => Math.round((Number(n) || 0) * 100) / 100;

  function ymd(d) { return d.getFullYear() + '-' + pad2(d.getMonth() + 1) + '-' + pad2(d.getDate()); }
  function todayStr() { return ymd(new Date()); }
  function timeStr() { const d = new Date(); return pad2(d.getHours()) + ':' + pad2(d.getMinutes()); }
  function monthKey(d) { d = d || new Date(); return d.getFullYear() + '-' + pad2(d.getMonth() + 1); }
  function uid(prefix) { return (prefix || 't') + Date.now().toString(36) + Math.random().toString(36).slice(2, 7); }
  function escapeHtml(s) {
    return String(s == null ? '' : s).replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
  }
  function hashStr(s) {
    let h = 5381;
    for (let i = 0; i < s.length; i++) h = ((h << 5) + h + s.charCodeAt(i)) | 0;
    return (h >>> 0).toString(36) + '_' + s.length;
  }
  function fmtMoney(n) {
    n = Math.abs(Number(n) || 0);
    return '¥' + n.toLocaleString('zh-CN', { minimumFractionDigits: 2, maximumFractionDigits: 2 });
  }
  function fmtSigned(n) {
    n = Number(n) || 0;
    return (n < 0 ? '-¥' : '¥') + Math.abs(n).toLocaleString('zh-CN', { minimumFractionDigits: 2, maximumFractionDigits: 2 });
  }
  function fmtCompact(n) {
    n = Number(n) || 0;
    if (n >= 10000) return (n / 10000).toFixed(n >= 100000 ? 0 : 1).replace(/\.0$/, '') + 'w';
    if (n >= 1000) return (n / 1000).toFixed(1).replace(/\.0$/, '') + 'k';
    if (n === Math.floor(n)) return String(n);
    return n.toFixed(1);
  }
  function parseAmount(val) {
    const s = P.toHalf(String(val == null ? '' : val)).replace(/[¥￥,\s，]/g, '');
    if (!/^-?\d+(\.\d+)?$/.test(s)) return NaN;
    return Number(s);
  }
  function validCat(type, cat) {
    if (type === 'transfer') return '转账';
    const list = type === 'income' ? INCOME_CATS : EXPENSE_CATS;
    return list.some((c) => c.id === cat) ? cat : (type === 'income' ? '其他收入' : '其他');
  }
  function catMeta(cat, type) {
    if (type === 'transfer') return { id: '转账', icon: '⇄' };
    const list = type === 'income' ? INCOME_CATS : EXPENSE_CATS;
    return list.find((c) => c.id === cat) || { id: cat || '其他', icon: '🐚' };
  }
  function acctMeta(type) { return ACCT_TYPES.find((x) => x.id === type) || ACCT_TYPES[ACCT_TYPES.length - 1]; }

  /* ————— 存储 ————— */
  function loadTxns() {
    try {
      const raw = localStorage.getItem(STORE_KEY);
      const arr = raw ? JSON.parse(raw) : [];
      if (!Array.isArray(arr)) return [];
      return arr.filter((t) => t && typeof t === 'object').map((t) => ({
        id: String(t.id || uid()),
        type: t.type === 'income' ? 'income' : (t.type === 'transfer' ? 'transfer' : 'expense'),
        amount: round2(t.amount),
        category: validCat(t.type === 'income' ? 'income' : (t.type === 'transfer' ? 'transfer' : 'expense'), t.category),
        subcat: String(t.subcat || '').slice(0, 24),
        merchant: String(t.merchant || ''),
        date: /^\d{4}-\d{2}-\d{2}$/.test(t.date) ? t.date : todayStr(),
        time: /^\d{2}:\d{2}$/.test(t.time) ? t.time : '',
        note: String(t.note || ''),
        accountId: String(t.accountId || ''),
        toAccountId: String(t.toAccountId || ''),
        source: String(t.source || 'manual'),
        rawText: String(t.rawText || '').slice(0, 600),
        hash: t.hash ? String(t.hash) : '',
        createdAt: Number(t.createdAt) || Date.now()
      })).filter((t) => t.amount > 0);
    } catch (e) { console.warn('读取账目失败', e); return []; }
  }
  function saveTxns() {
    try { localStorage.setItem(STORE_KEY, JSON.stringify(txns)); } catch (e) { toast('保存失败，存储空间可能不够'); }
  }
  function loadAccounts() {
    try {
      const raw = localStorage.getItem(ACCT_KEY);
      const arr = raw ? JSON.parse(raw) : [];
      if (!Array.isArray(arr)) return [];
      return arr.filter((a) => a && typeof a === 'object').map((a) => ({
        id: String(a.id || uid('a')),
        name: String(a.name || '未命名账户'),
        type: acctMeta(a.type).id,
        balance: round2(a.balance),
        note: String(a.note || ''),
        createdAt: Number(a.createdAt) || Date.now()
      }));
    } catch (e) { console.warn('读取账户失败', e); return []; }
  }
  function saveAccounts() {
    try { localStorage.setItem(ACCT_KEY, JSON.stringify(accounts)); } catch (e) { toast('保存失败，存储空间可能不够'); }
  }
  /* ————— 账目 ↔ 资产账户联动 ————— */
  // 把一笔账目对账户余额的影响加回(sign=1)或撤销(sign=-1)；支出减余额，收入加余额；转账=转出账户减、转入账户加（负债账户余额是负数，所以转到信用卡就是还款）。
  function applyAccountDelta(t, sign) {
    if (!t) return;
    const s = sign || 1;
    if (t.type === 'transfer') {
      const amt = Number(t.amount) || 0;
      const from = t.accountId ? accounts.find((x) => x.id === t.accountId) : null;
      const to = t.toAccountId ? accounts.find((x) => x.id === t.toAccountId) : null;
      if (from) from.balance = round2((Number(from.balance) || 0) - amt * s);
      if (to) to.balance = round2((Number(to.balance) || 0) + amt * s);
      return;
    }
    if (!t.accountId) return;
    const a = accounts.find((x) => x.id === t.accountId);
    if (!a) return;
    const delta = (t.type === 'income' ? Number(t.amount) : -Number(t.amount)) * s;
    a.balance = round2((Number(a.balance) || 0) + delta);
  }
  function accountName(id) {
    const a = accounts.find((x) => x.id === id);
    return a ? a.name : '';
  }
  function transferLabel(t) {
    const from = t.accountId ? accountName(t.accountId) : '';
    const to = t.toAccountId ? accountName(t.toAccountId) : '';
    if (from || to) return (from || '转出账户') + ' → ' + (to || '转入账户');
    return String(t.merchant || '');
  }
  function txnName(t) {
    if (t.type === 'transfer') {
      const label = transferLabel(t);
      return '转账' + (label ? ' · ' + label : '');
    }
    const name = t.merchant && t.merchant !== t.category ? t.merchant : (t.note || t.category);
    return name || t.category;
  }
  // 按付款文字/来源 App 猜一个扣款账户；猜不到就留空，弹层里可以手动选。
  function guessAccountId(appName, rawText) {
    const text = String(rawText || '');
    const list = accounts;
    if (!list.length) return '';
    const byType = (type) => list.find((a) => a.type === type);
    const byName = (re) => list.find((a) => re.test(a.name));
    // 「抖音零钱」不是微信零钱：抖音常是「零钱 + 银行卡」组合支付，不能把整笔猜成任一账户
    const isDouyinApp = /抖音|aweme|douyin/i.test(String(appName || ''));
    const isDouyinPay = isDouyinApp && /零钱/.test(text);
    const douyinSplit = isDouyinPay && /银行|储蓄卡|信用卡|借记卡/.test(text);
    if (douyinSplit) return '';
    // 微信支付页的「支付方式 零钱」优先于页面上列的银行卡选项（零钱支付最显眼，卡列表常是「更多方式」）
    if (/微信/.test(String(appName || '')) && /零钱|零钱通/.test(text)) { const a = byType('微信') || byName(/零钱|微信/); if (a) return a.id; }
    for (const a of list) {
      if (a.name && a.name.length >= 2 && text.indexOf(a.name) >= 0) return a.id;
    }
    if (/零钱|零钱通/.test(text) && !isDouyinApp) { const a = byType('微信') || byName(/零钱|微信/); if (a) return a.id; }
    if (/花呗/.test(text)) { const a = byType('负债') || byName(/花呗/); if (a) return a.id; }
    if (/余额宝/.test(text)) { const a = byType('支付宝') || byName(/余额宝/); if (a) return a.id; }
    if (/银行卡|储蓄卡|信用卡|银行/.test(text) && !isDouyinPay) { const a = byType('银行卡') || byName(/银行|卡/); if (a) return a.id; }
    const app = String(appName || '');
    if (/微信/.test(app)) { const a = byType('微信') || byName(/微信|零钱/); if (a) return a.id; }
    if (/支付宝/.test(app)) { const a = byType('支付宝') || byName(/支付宝/); if (a) return a.id; }
    if (/淘宝闪购/.test(app)) { const a = byType('支付宝') || byName(/支付宝/) || byType('银行卡'); if (a) return a.id; }
    if (/淘宝|天猫/.test(app)) { const a = byType('支付宝') || byType('银行卡') || byName(/支付宝|银行/); if (a) return a.id; }
    if (/拼多多/.test(app)) { const a = byType('微信') || byType('支付宝') || byType('银行卡'); if (a) return a.id; }
    if (/京东/.test(app)) { const a = byType('银行卡') || byType('支付宝') || byType('微信'); if (a) return a.id; }
    if (/抖音/.test(app)) {
      if (/零钱/.test(text)) return '';
      const a = byType('银行卡') || byName(/银行|卡/);
      if (a) return a.id;
    }
    if (/高德/.test(app)) { const a = byType('支付宝') || byName(/支付宝/) || byType('银行卡'); if (a) return a.id; }
    if (/云闪付|银行|短信/.test(app)) { const a = byType('银行卡') || byName(/银行|卡/); if (a) return a.id; }
    return '';
  }
  function loadSettings() {
    try {
      const raw = localStorage.getItem(SETTINGS_KEY);
      const o = raw ? JSON.parse(raw) : {};
      return { autoNotify: o.autoNotify !== false, autoAccess: o.autoAccess !== false, monthlyBudget: Number(o.monthlyBudget) > 0 ? round2(o.monthlyBudget) : 0, cardStyle: o.cardStyle === 'text' ? 'text' : 'whale' };
    } catch (e) { return { autoNotify: true, autoAccess: true, monthlyBudget: 0, cardStyle: 'whale' }; }
  }
  function saveSettings() { try { localStorage.setItem(SETTINGS_KEY, JSON.stringify(settings)); } catch (e) {} }
  function loadSeen() { try { const a = JSON.parse(localStorage.getItem(SEEN_KEY) || '[]'); return Array.isArray(a) ? a.slice(-300) : []; } catch (e) { return []; } }
  function saveSeen() { try { localStorage.setItem(SEEN_KEY, JSON.stringify(seen.slice(-300))); } catch (e) {} }
  function trimSeen() { if (seen.length > 300) seen = seen.slice(-300); }

  let txns = loadTxns();
  let accounts = loadAccounts();
  let settings = loadSettings();
  let seen = loadSeen();

  /* ————— 状态 ————— */
  let currentMonth = monthKey();
  let calMonth = monthKey();
  let calSel = todayStr();
  let reportMonth = monthKey();
  let filter = 'all';
  let currentPage = 'bill';
  const TAB_ORDER = ['bill', 'cal', 'report', 'assets'];
  let activeSheet = null;
  let editingTxnId = null;
  let pendingSource = 'manual';
  let pendingRaw = '';
  let pendingTitle = '记一笔';
  let txnType = 'expense';
  let txnCat = '餐饮';
  let txnSubcat = '';
  let txnAccountId = '';
  let txnToId = '';
  let editingAcctId = null;
  let acctType = '现金';
  let toastTimer = null;
  let processing = false;
  let touchStart = null;
  let txnMode = 'single';        // single：单笔（算式）| receipt：小票明细
  let receiptRows = [];          // [{id, name, expr}]
  let activeReceiptId = null;
  let receiptSaveMode = 'merge'; // merge：合并一笔 | split：拆成多笔
  let calcOpen = false;
  let txnCalcExpr = '';          // 按下「=」后保留的原始算式，保存时写入备注

  /* ————— 通用 UI ————— */
  function toast(msg, ms) {
    const el = $('#toast'); if (!el) return;
    el.textContent = msg; el.classList.add('show');
    clearTimeout(toastTimer);
    toastTimer = setTimeout(() => el.classList.remove('show'), ms || 2300);
  }

  function showPage(name) {
    currentPage = TAB_ORDER.indexOf(name) >= 0 ? name : 'bill';
    $('#pageBill').classList.toggle('active', currentPage === 'bill');
    $('#pageCal').classList.toggle('active', currentPage === 'cal');
    $('#pageReport').classList.toggle('active', currentPage === 'report');
    $('#pageAssets').classList.toggle('active', currentPage === 'assets');
    $$('.tab').forEach((t) => t.classList.toggle('on', t.dataset.tab === currentPage));
    window.scrollTo(0, 0);
    if (currentPage === 'cal') renderCal();
    if (currentPage === 'report') renderReport();
  }

  function sheetDomId(id) {
    return { txn: 'sheetTxn', account: 'sheetAccount', paste: 'sheetPaste', settings: 'sheetSettings', appearance: 'sheetAppearance' }[id] || id;
  }
  function openSheet(id) {
    activeSheet = id;
    const domId = sheetDomId(id);
    $('#overlay').classList.add('show');
    $$('.sheet').forEach((s) => s.classList.toggle('open', s.id === domId));
    document.body.style.overflow = 'hidden';
  }
  function closeSheets() {
    activeSheet = null;
    calcOpen = false;
    try { syncCalcPad(); } catch (e) {}
    $('#overlay').classList.remove('show');
    $$('.sheet').forEach((s) => s.classList.remove('open'));
    document.body.style.overflow = '';
  }

  /* ————— 渲染账单页 ————— */
  function renderBill() {
    const now = new Date();
    const weekNames = ['日', '一', '二', '三', '四', '五', '六'];
    const today = todayStr();
    $('#todayText').textContent = (now.getMonth() + 1) + '月' + now.getDate() + '日 · 周' + weekNames[now.getDay()];
    const [cy, cm] = currentMonth.split('-').map(Number);
    $('#monthLabel').textContent = cy + '年' + cm + '月';

    const monthTxns = txns.filter((t) => t.date.slice(0, 7) === currentMonth);
    let expense = 0, income = 0;
    monthTxns.forEach((t) => { if (t.type === 'income') income += t.amount; else if (t.type === 'expense') expense += t.amount; });
    const balance = round2(income - expense);
    $('#monthExpense').textContent = fmtMoney(expense);
    $('#monthIncome').textContent = fmtMoney(income);
    const balEl = $('#monthBalance');
    balEl.textContent = fmtSigned(balance);

    // 最近7日支出
    const days = [];
    for (let i = 6; i >= 0; i--) {
      const d = new Date(now.getFullYear(), now.getMonth(), now.getDate() - i);
      const key = ymd(d);
      const sum = txns.filter((t) => t.type === 'expense' && t.date === key).reduce((a, t) => a + t.amount, 0);
      days.push({ date: d, key, sum: round2(sum), isToday: i === 0 });
    }
    const maxSum = Math.max.apply(null, days.map((d) => d.sum).concat([1]));
    const total7 = round2(days.reduce((a, d) => a + d.sum, 0));
    $('#weekTotal').textContent = fmtMoney(total7);
    const first = days[0].date, last = days[6].date;
    $('#weekRange').textContent = (first.getMonth() + 1) + '月' + first.getDate() + '日 — ' + (last.getMonth() + 1) + '月' + last.getDate() + '日';
    $('#weekChart').innerHTML = days.map((d) => {
      const h = d.sum > 0 ? Math.max(6, Math.round((d.sum / maxSum) * 56)) : 3;
      const cls = d.sum > 0 ? 'has' : 'zero';
      return '<div class="chart-col ' + cls + (d.isToday ? ' today' : '') + '" title="' + d.key + ' 支出 ' + fmtMoney(d.sum) + '">' +
        '<div class="chart-val">' + (d.sum > 0 ? fmtCompact(d.sum) : '') + '</div>' +
        '<div class="chart-bar-wrap"><div class="chart-bar" style="height:' + h + 'px"></div></div>' +
        '<div class="chart-day">' + (d.isToday ? '今天' : '周' + weekNames[d.date.getDay()]) + '</div></div>';
    }).join('');

    // 明细
    let list = monthTxns.slice();
    if (filter !== 'all') list = list.filter((t) => t.type === filter);
    list.sort((a, b) => {
      const ka = a.date + ' ' + (a.time || '00:00');
      const kb = b.date + ' ' + (b.time || '00:00');
      if (ka !== kb) return ka < kb ? 1 : -1;
      return (b.createdAt || 0) - (a.createdAt || 0);
    });
    $('#txCount').textContent = String(list.length);
    const listEl = $('#txList'), emptyEl = $('#txEmpty');
    if (!list.length) {
      listEl.innerHTML = '';
      listEl.style.display = 'none';
      emptyEl.hidden = false;
      emptyEl.querySelector('.empty-title').textContent = monthTxns.length ? '这个筛选下没有账目' : '这个月还没有记账';
      emptyEl.querySelector('.empty-sub').innerHTML = monthTxns.length ? '换一个筛选看看。' : '开启自动记账后，支付成功会自动记好一笔；<br>也可以点下方「+」，用算式或小票手动记一笔。';
    } else {
      listEl.style.display = '';
      emptyEl.hidden = true;
      const wk = ['日', '一', '二', '三', '四', '五', '六'];
      listEl.innerHTML = list.map((t) => {
        const meta = catMeta(t.category, t.type);
        const d = new Date(t.date + 'T00:00:00');
        const dateLabel = t.date === today ? '今天' : ((t.date === ymd(new Date(now.getFullYear(), now.getMonth(), now.getDate() - 1))) ? '昨天' : ((d.getMonth() + 1) + '月' + d.getDate() + '日 周' + wk[d.getDay()]));
        const acctLabel = t.accountId ? accountName(t.accountId) : '';
        const sub = t.type === 'transfer'
          ? dateLabel + (t.time ? ' ' + t.time : '') + ' · 转账' + (t.note ? ' · ' + escapeHtml(t.note) : '')
          : dateLabel + (t.time ? ' ' + t.time : '') + ' · ' + escapeHtml(t.category) +
            (t.subcat ? ' · <span class="tx-subcat">' + escapeHtml(t.subcat) + '</span>' : '') +
            (acctLabel ? ' · ' + escapeHtml(acctLabel) : '');
        const isAuto = t.source === 'auto' || t.source === 'notify' || String(t.source).indexOf('auto') === 0;
        const name = txnName(t);
        return '<div class="tx-row" data-id="' + escapeHtml(t.id) + '">' +
          '<div class="tx-icon' + (t.type === 'income' ? ' income' : (t.type === 'transfer' ? ' transfer' : '')) + '">' + meta.icon + '</div>' +
          '<div class="tx-main"><div class="tx-name' + (t.type === 'transfer' ? ' wrap' : '') + '">' + escapeHtml(name || t.category) + (isAuto ? '<span class="badge-auto">自动</span>' : '') + '</div>' +
          '<div class="tx-sub">' + sub + '</div></div>' +
          '<div class="tx-amount ' + t.type + '">' + (t.type === 'income' ? '+' : (t.type === 'transfer' ? '' : '-')) + fmtMoney(t.amount) + '</div>' +
          '</div>';
      }).join('');
    }
  }

  /* ————— 账户卡面（银行 / 机构品牌） ————— */
  const GENERIC_BANK = { key: 'generic', name: '银行卡', re: /$^/, c: ['#3c5a8f', '#263f6e', '#16264a'] };
  const GENERIC_OTHER = { key: 'other', name: '账户', re: /$^/, c: ['#2e8f83', '#1d6f66', '#114a44'] };
  const CARD_BRANDS = [
    { key: 'icbc', name: '工商银行', re: /工商|工行|icbc/i, c: ['#c8161d', '#8f0d12', '#610808'] },
    { key: 'ccb', name: '建设银行', re: /建设|建行|ccb/i, c: ['#0b4da2', '#06306b', '#031d44'] },
    { key: 'abc', name: '农业银行', re: /农业|农行|abc/i, c: ['#00843d', '#005c2b', '#003b1c'] },
    { key: 'boc', name: '中国银行', re: /中国银行|中行|boc/i, c: ['#a4192b', '#7d0f1e', '#560913'] },
    { key: 'bocom', name: '交通银行', re: /交通银行|交行|bocom/i, c: ['#005bac', '#003f7a', '#00294f'] },
    { key: 'psbc', name: '邮储银行', re: /邮储|邮政|psbc/i, c: ['#00845a', '#005e3f', '#003827'] },
    { key: 'citic', name: '中信银行', re: /中信|citic/i, c: ['#d7000f', '#9b000a', '#670007'] },
    { key: 'spdb', name: '浦发银行', re: /浦发|spdb/i, c: ['#0057a8', '#003c75', '#00234a'] },
    { key: 'cib', name: '兴业银行', re: /兴业|cib/i, c: ['#1b5fb0', '#124385', '#0a2c5a'] },
    { key: 'cmbc', name: '民生银行', re: /民生|cmbc/i, c: ['#1a8f7a', '#0f6b5a', '#084a3e'] },
    { key: 'ceb', name: '光大银行', re: /光大|ceb/i, c: ['#6a2c91', '#4a1d6b', '#2e1046'] },
    { key: 'pab', name: '平安银行', re: /平安|pingan|pab/i, c: ['#f36f21', '#c64f0c', '#8c3405'] },
    { key: 'cgb', name: '广发银行', re: /广发|cgb/i, c: ['#c8102e', '#92091e', '#5f0513'] },
    { key: 'hxb', name: '华夏银行', re: /华夏|hxb/i, c: ['#b01f24', '#7d1216', '#520b0e'] },
    { key: 'bob', name: '北京银行', re: /北京银行/, c: ['#1a4f9c', '#123a75', '#0a2548'] },
    { key: 'bosc', name: '上海银行', re: /上海银行/, c: ['#0a3d8f', '#072b66', '#041a40'] },
    { key: 'nbcb', name: '宁波银行', re: /宁波银行|nbcb/, c: ['#005a9c', '#003f6e', '#00284a'] },
    { key: 'cmb', name: '招商银行', re: /招商|招行|cmb/i, c: ['#d8232a', '#a4091a', '#7a0512'] },
    { key: 'alipay', name: '支付宝', re: /支付宝|alipay|余额宝/i, c: ['#1677ff', '#0b4fc4', '#07358a'] },
    { key: 'wechat', name: '微信', re: /微信|零钱|wechat|weixin/i, c: ['#07c160', '#049a4a', '#036f35'] },
    { key: 'unionpay', name: '云闪付', re: /云闪付|银联|unionpay/i, c: ['#e0202f', '#9c0c18', '#6a0710'] },
    { key: 'huabei', name: '花呗', re: /花呗/, c: ['#1677ff', '#0b4fc4', '#07358a'] },
    { key: 'cash', name: '现金', re: /现金/, c: ['#d19a3f', '#b57c20', '#8a5a10'] },
    { key: 'security', name: '证券', re: /证券|股票|基金|券商|理财/i, c: ['#1f4f63', '#123848', '#0a2531'] }
  ];
  const CARD_EMBLEM = {
    cmb: '<svg viewBox="0 0 32 32" aria-hidden="true"><g fill="#fff"><ellipse cx="16" cy="6.2" rx="3" ry="5.4"/><ellipse cx="16" cy="25.8" rx="3" ry="5.4"/><ellipse cx="6.2" cy="16" rx="5.4" ry="3"/><ellipse cx="25.8" cy="16" rx="5.4" ry="3"/><ellipse cx="9.1" cy="9.1" rx="3" ry="5" transform="rotate(-45 9.1 9.1)"/><ellipse cx="22.9" cy="22.9" rx="3" ry="5" transform="rotate(-45 22.9 22.9)"/><ellipse cx="22.9" cy="9.1" rx="3" ry="5" transform="rotate(45 22.9 9.1)"/><ellipse cx="9.1" cy="22.9" rx="3" ry="5" transform="rotate(45 9.1 22.9)"/></g><circle cx="16" cy="16" r="5.6" fill="#ffd15c"/></svg>',
    icbc: '<svg viewBox="0 0 32 32" aria-hidden="true"><rect x="4.6" y="4.6" width="22.8" height="22.8" rx="6.6" fill="#fff"/><path d="M10 10.8h12M16 10.8v11M10 21.6h12" stroke="#c8161d" stroke-width="3" stroke-linecap="round" fill="none"/></svg>',
    ccb: '<svg viewBox="0 0 32 32" aria-hidden="true"><rect x="4.6" y="4.6" width="22.8" height="22.8" rx="5.6" fill="none" stroke="#fff" stroke-width="2.6"/><path d="M21.4 11.6a7 7 0 1 0 0 8.8" fill="none" stroke="#fff" stroke-width="2.8" stroke-linecap="round"/><path d="M16 10.2v11.6" stroke="#fff" stroke-width="2.2" stroke-linecap="round"/></svg>',
    boc: '<svg viewBox="0 0 32 32" aria-hidden="true"><circle cx="16" cy="16" r="12.2" fill="#fff"/><rect x="10.8" y="12.6" width="10.4" height="6.8" rx="1.6" fill="none" stroke="#a4192b" stroke-width="2.2"/><path d="M16 8.4v15.2" stroke="#a4192b" stroke-width="2.2" stroke-linecap="round"/></svg>',
    abc: '<svg viewBox="0 0 32 32" aria-hidden="true"><circle cx="16" cy="16" r="12.2" fill="#fff"/><text x="16" y="21.6" text-anchor="middle" font-size="15" font-weight="800" fill="#00843d" font-family="sans-serif">农</text></svg>',
    bocom: '<svg viewBox="0 0 32 32" aria-hidden="true"><circle cx="16" cy="16" r="12" fill="rgba(255,255,255,0.18)" stroke="#fff" stroke-width="2"/><text x="16" y="21.6" text-anchor="middle" font-size="14" font-weight="800" fill="#fff" font-family="sans-serif">交</text></svg>',
    psbc: '<svg viewBox="0 0 32 32" aria-hidden="true"><circle cx="16" cy="16" r="12" fill="rgba(255,255,255,0.18)" stroke="#fff" stroke-width="2"/><text x="16" y="21.6" text-anchor="middle" font-size="14" font-weight="800" fill="#fff" font-family="sans-serif">邮</text></svg>',
    alipay: '<svg viewBox="0 0 32 32" aria-hidden="true"><rect x="4.6" y="4.6" width="22.8" height="22.8" rx="6.6" fill="#fff"/><text x="16" y="22" text-anchor="middle" font-size="17" font-weight="800" fill="#1677ff" font-family="sans-serif">支</text></svg>',
    wechat: '<svg viewBox="0 0 32 32" aria-hidden="true"><ellipse cx="12.8" cy="14" rx="8.4" ry="6.8" fill="#fff"/><path d="M7.4 19.6l-1.2 3.5 3.5-1.7z" fill="#fff"/><circle cx="10" cy="13.2" r="1.3" fill="#07c160"/><circle cx="15.6" cy="13.2" r="1.3" fill="#07c160"/><ellipse cx="21.4" cy="19.6" rx="6.2" ry="5.2" fill="#fff"/><circle cx="19.2" cy="19.2" r="1" fill="#07c160"/><circle cx="23.6" cy="19.2" r="1" fill="#07c160"/></svg>',
    unionpay: '<svg viewBox="0 0 32 32" aria-hidden="true"><g transform="rotate(-18 16 16)"><rect x="5" y="10" width="7" height="12" rx="2" fill="#e21836"/><rect x="12.5" y="10" width="7" height="12" rx="2" fill="#00447c"/><rect x="20" y="10" width="7" height="12" rx="2" fill="#007b84"/></g></svg>',
    huabei: '<svg viewBox="0 0 32 32" aria-hidden="true"><circle cx="16" cy="16" r="12.2" fill="#fff"/><text x="16" y="21.4" text-anchor="middle" font-size="14" font-weight="800" fill="#1677ff" font-family="sans-serif">花</text></svg>',
    cash: '<svg viewBox="0 0 32 32" aria-hidden="true"><circle cx="16" cy="16" r="12" fill="rgba(255,255,255,0.2)" stroke="#fff" stroke-width="2"/><text x="16" y="21.6" text-anchor="middle" font-size="15" font-weight="800" fill="#fff" font-family="sans-serif">¥</text></svg>',
    security: '<svg viewBox="0 0 32 32" aria-hidden="true"><path d="M5 23l7-7 4 4 10-12" fill="none" stroke="#fff" stroke-width="2.6" stroke-linecap="round" stroke-linejoin="round"/><circle cx="26" cy="8" r="2.4" fill="#9ff5d2"/></svg>',
    generic: '<svg viewBox="0 0 32 32" aria-hidden="true"><path d="M6 25.5h20M7.5 22h17M9.5 22v-9M14 22v-9M18 22v-9M22.5 22v-9M8 12.5L16 6.5l8 6z" fill="none" stroke="#fff" stroke-width="1.9" stroke-linecap="round" stroke-linejoin="round"/></svg>'
  };
  function brandOfAccount(a) {
    const text = String((a.name || '') + ' ' + (a.note || ''));
    for (let i = 0; i < CARD_BRANDS.length; i++) if (CARD_BRANDS[i].re.test(text)) return CARD_BRANDS[i];
    if (a.type === '支付宝') return CARD_BRANDS.find((b) => b.key === 'alipay');
    if (a.type === '微信') return CARD_BRANDS.find((b) => b.key === 'wechat');
    if (a.type === '现金') return CARD_BRANDS.find((b) => b.key === 'cash');
    if (a.type === '证券') return CARD_BRANDS.find((b) => b.key === 'security');
    if (a.type === '银行卡' || a.type === '负债') return GENERIC_BANK;
    return GENERIC_OTHER;
  }
  /* 鲸鱼娘 AI 卡面插画（web/cards/*.jpg）——每个品牌对应的卡面图；招行再按卡种分信用卡 / 一卡通 */
  const CARD_ART = {
    icbc: 'cards/icbc.jpg',
    'cmb-credit': 'cards/cmb-credit.jpg',
    'cmb-debit': 'cards/cmb-debit.jpg',
    alipay: 'cards/alipay.jpg',
    wechat: 'cards/wechat.jpg'
  };
  function cardArtOf(a) {
    const b = brandOfAccount(a);
    if (b.key === 'cmb') return cardKind(a) === '信用卡' ? CARD_ART['cmb-credit'] : CARD_ART['cmb-debit'];
    return CARD_ART[b.key] || '';
  }
  function cardStyleMode() { return settings.cardStyle === 'text' ? 'text' : 'whale'; }
  function brandEmblem(b) {
    if (CARD_EMBLEM[b.key]) return CARD_EMBLEM[b.key];
    if (b.key === 'other') return '<img src="icon.png" alt="">';
    const ch = String(b.name || '账').replace(/银行|信用卡|账户/g, '').charAt(0) || '账';
    return '<span style="font-size:14px;font-weight:800;color:#fff">' + escapeHtml(ch) + '</span>';
  }
  function cardKind(a) {
    const t = String((a.name || '') + ' ' + (a.note || ''));
    if (/信用卡/.test(t)) return '信用卡';
    if (a.type === '银行卡') return '储蓄卡';
    if (a.type === '支付宝' || a.type === '微信') return '钱包';
    if (a.type === '负债') return '信用';
    if (a.type === '现金') return '现金';
    if (a.type === '证券') return '证券账户';
    return '账户';
  }
  function cardTail(a) {
    const t = String((a.name || '') + ' ' + (a.note || ''));
    const m = t.match(/(?:尾号|末四位|后四位)\s*[:：]?\s*(\d{4})/) || t.match(/(?:\*{4}|•{4}|x{4}|X{4})\s*(\d{4})/) || t.match(/(?:\s|·|[（(])(\d{4})[)）]?$/);
    return m ? m[1] : '';
  }
  function acctMonthExpense(id) {
    const mk = monthKey();
    return round2(txns.filter((t) => t.type === 'expense' && t.accountId === id && String(t.date || '').slice(0, 7) === mk).reduce((s, t) => s + t.amount, 0));
  }
  function cardHtml(a) {
    const b = brandOfAccount(a);
    const title = (b.key === 'generic' || b.key === 'other') ? (a.name || b.name) : b.name;
    const bal = Number(a.balance) || 0;
    const exp = acctMonthExpense(a.id);
    const mode = cardStyleMode();
    const art = mode === 'whale' ? cardArtOf(a) : '';
    const cls = 'acct-row bankcard' + (bal < 0 ? ' is-debt' : '') + (mode === 'text' ? ' is-text' : (art ? ' is-whale' : ''));
    const style = '--c1:' + b.c[0] + ';--c2:' + b.c[1] + ';--c3:' + b.c[2] + (art ? ';--card-art:url(\'' + art + '\')' : '');
    const mark = mode === 'text' ? '<span class="bc-mark" aria-hidden="true">' + escapeHtml(String(title).charAt(0)) + '</span>' : '';
    return '<div class="' + cls + '" data-id="' + escapeHtml(a.id) + '" style="' + style + '">' +
      '<span class="bc-water"></span><span class="bc-sheen"></span>' + mark +
      '<div class="bc-top"><div class="bc-brand"><span class="bc-logo">' + brandEmblem(b) + '</span><span class="bc-bank">' + escapeHtml(title) + '</span></div>' +
      '<span class="bc-kind">' + escapeHtml(cardKind(a)) + '</span></div>' +
      '<div class="bc-mid"><span class="bc-chip"></span>' + (cardTail(a) ? '<span class="bc-tail">尾号 ' + escapeHtml(cardTail(a)) + '</span>' : '') + '</div>' +
      '<div class="bc-bottom"><div class="bc-bal-wrap"><div class="bc-bal-label">' + (bal < 0 ? '欠款' : '余额') + '</div><div class="bc-bal">' + fmtMoney(Math.abs(bal)) + '</div></div>' +
      '<div class="bc-side">' + (exp > 0 ? '<div class="bc-mexp">本月支出 ' + fmtMoney(exp) + '</div>' : '') + '<div class="bc-edit">编辑 ›</div></div></div></div>';
  }

  /* ————— 渲染资产页 ————— */
  function renderAssets() {
    let assets = 0, debts = 0;
    accounts.forEach((a) => { if (a.balance >= 0) assets += a.balance; else debts += -a.balance; });
    const net = round2(assets - debts);
    $('#netWorth').textContent = fmtSigned(net);
    $('#totalAssets').textContent = fmtMoney(assets);
    $('#totalDebts').textContent = fmtMoney(debts);
    $('#acctCount').textContent = String(accounts.length);
    const listEl = $('#acctList'), emptyEl = $('#acctEmpty');
    if (!accounts.length) {
      listEl.innerHTML = '';
      listEl.style.display = 'none';
      emptyEl.hidden = false;
    } else {
      listEl.style.display = '';
      emptyEl.hidden = true;
      listEl.innerHTML = accounts.map(cardHtml).join('');
    }
    updateStorageText();
  }

  /* ————— 日历页 ————— */
  function fmtDayAmt(n) {
    n = Number(n) || 0;
    if (n >= 10000) return (n / 10000).toFixed(1).replace(/\.0$/, '') + 'w';
    if (n >= 1000) return (n / 1000).toFixed(1).replace(/\.0$/, '') + 'k';
    if (n >= 100) return String(Math.round(n));
    return String(Math.round(n * 100) / 100);
  }
  const CAT_COLORS = { '餐饮': '#f2994a', '交通': '#4a9fe8', '购物': '#8b7bf7', '日用': '#34b6c9', '娱乐': '#e07ab3', '医疗': '#e05656', '住房': '#8fbf4a', '通讯': '#c9a227', '学习': '#b06b3c', 'AI订阅': '#6a5cff', '人情': '#e85d75', '其他': '#9aa7a5', '工资': '#2f9e7a', '奖金': '#3fae8a', '退款': '#5b8def', '理财': '#e0a63a', '红包': '#e2686b', '其他收入': '#9aa7a5' };
  const CAT_FALLBACK = ['#4a9fe8', '#f2994a', '#8b7bf7', '#34b6c9', '#e07ab3', '#e05656', '#8fbf4a', '#c9a227', '#b06b3c', '#e85d75', '#5b8def', '#9aa7a5'];
  function catColor(cat) { return CAT_COLORS[cat] || CAT_FALLBACK[Math.abs(hashStr(String(cat || ''))) % CAT_FALLBACK.length]; }
  function txnsOfDay(day) { return txns.filter((t) => String(t.date || '') === day); }
  function daysInMonth(y, m) { return new Date(y, m, 0).getDate(); }
  function shiftMonth(key, delta) {
    let [y, m] = String(key).split('-').map(Number);
    m += delta;
    while (m < 1) { m += 12; y--; }
    while (m > 12) { m -= 12; y++; }
    return y + '-' + pad2(m);
  }

  function renderCal() {
    const grid = $('#calGrid'); if (!grid) return;
    const [y, m] = calMonth.split('-').map(Number);
    const today = todayStr();
    const offset = (new Date(y, m - 1, 1).getDay() + 6) % 7;
    const dim = daysInMonth(y, m);
    let mExp = 0, mInc = 0, mCnt = 0;
    const byDay = {};
    txns.forEach((t) => {
      const d = String(t.date || '');
      if (d.slice(0, 7) !== calMonth) return;
      const o = byDay[d] || (byDay[d] = { exp: 0, inc: 0 });
      if (t.type === 'income') { o.inc += t.amount; mInc += t.amount; mCnt++; }
      else if (t.type === 'expense') { o.exp += t.amount; mExp += t.amount; mCnt++; }
      // 转账不计入收入/支出，但也是当天的一笔账：月份笔数、当天「N 笔」保持一致。
      else mCnt++;
    });
    if (calSel && String(calSel).slice(0, 7) !== calMonth) calSel = '';
    if (!calSel) {
      const days = Object.keys(byDay).sort();
      calSel = days.length ? days[days.length - 1] : (calMonth === monthKey() ? today : '');
    }
    const mt = $('#calMonthTitle'), yt = $('#calYearTitle');
    if (mt) mt.textContent = m + '月';
    if (yt) yt.textContent = y + '年' + (calMonth === monthKey() ? ' · 本月' : '');
    const ce = $('#calExpense'), ci = $('#calIncome'), cc = $('#calCount');
    if (ce) ce.textContent = fmtMoney(round2(mExp));
    if (ci) ci.textContent = '+' + fmtMoney(round2(mInc));
    if (cc) cc.textContent = mCnt + ' 笔';
    let html = '';
    for (let i = 0; i < offset; i++) html += '<span class="cal-blank"></span>';
    for (let d = 1; d <= dim; d++) {
      const ds = y + '-' + pad2(m) + '-' + pad2(d);
      const o = byDay[ds];
      let amt = '';
      if (o) amt = o.exp > 0 ? fmtDayAmt(o.exp) : (o.inc > 0 ? '+' + fmtDayAmt(o.inc) : '');
      html += '<button type="button" class="cal-day' + (o ? ' has' : '') + (ds === today ? ' is-today' : '') + (ds === calSel ? ' is-sel' : '') + '" data-day="' + ds + '">' +
        '<span class="cd-num">' + d + '</span>' +
        (amt ? '<span class="cd-amt' + (o.exp > 0 ? '' : ' inc') + '">' + escapeHtml(amt) + '</span>' : '') + '</button>';
    }
    grid.innerHTML = html;
    renderCalDay();
  }

  function renderCalDay() {
    const titleEl = $('#calDayTitle'), subEl = $('#calDaySub'), totalEl = $('#calDayTotal'), listEl = $('#calDayList');
    if (!titleEl || !listEl) return;
    if (!calSel) {
      titleEl.textContent = '选一天看看流水';
      subEl.textContent = '';
      totalEl.textContent = '';
      listEl.innerHTML = '<div class="day-empty">点日历上的日期，这里显示当天的账目</div>';
      return;
    }
    const [y, m, d] = calSel.split('-').map(Number);
    const wk = ['周日', '周一', '周二', '周三', '周四', '周五', '周六'][new Date(y, m - 1, d).getDay()];
    titleEl.textContent = m + '月' + d + '日 ' + wk + (calSel === todayStr() ? ' · 今天' : '');
    const list = txnsOfDay(calSel).slice().sort((a, b) => String(b.time || '').localeCompare(String(a.time || '')));
    let exp = 0, inc = 0;
    list.forEach((t) => { if (t.type === 'income') inc += t.amount; else if (t.type === 'expense') exp += t.amount; });
    subEl.textContent = list.length ? (list.length + ' 笔') : '';
    totalEl.textContent = list.length ? ((exp > 0 ? '-' + fmtMoney(round2(exp)) : '') + (exp > 0 && inc > 0 ? '，' : '') + (inc > 0 ? '+' + fmtMoney(round2(inc)) : '')) : '';
    if (!list.length) {
      listEl.innerHTML = '<div class="day-empty">这一天还没有记账</div>';
      return;
    }
    listEl.innerHTML = list.map((t) => {
      const meta = catMeta(t.category, t.type);
      const isTr = t.type === 'transfer';
      return '<div class="day-row" data-id="' + escapeHtml(t.id) + '">' +
        '<div class="day-icon' + (t.type === 'income' ? ' inc' : (isTr ? ' transfer' : '')) + '">' + (meta.icon || '🐚') + '</div>' +
        '<div class="day-main"><div class="day-name">' + escapeHtml(txnName(t)) + '</div>' +
        '<div class="day-meta">' + (isTr ? '转账' : escapeHtml(t.category)) + (t.time ? ' · ' + escapeHtml(t.time) : '') + (t.source === 'access' || t.source === 'auto' || t.source === 'ocr' ? ' · 自动记账' : '') + (isTr && t.note ? ' · ' + escapeHtml(t.note) : '') + '</div></div>' +
        '<div class="day-amt ' + (t.type === 'income' ? 'income' : (isTr ? 'transfer' : 'expense')) + '">' + (t.type === 'income' ? '+' : (isTr ? '' : '-')) + fmtMoney(t.amount) + '</div></div>';
    }).join('');
  }

  /* ————— 报告页 ————— */
  function renderReport() {
    if (!$('#repExpense')) return;
    const [y, m] = reportMonth.split('-').map(Number);
    const now = new Date();
    const lastDay = daysInMonth(y, m);
    const isCur = reportMonth === monthKey();
    const prevKey = shiftMonth(reportMonth, -1);
    const list = txns.filter((t) => String(t.date || '').slice(0, 7) === reportMonth);
    let exp = 0, inc = 0, prevExp = 0;
    const byCat = {}, byMer = {};
    list.forEach((t) => {
      if (t.type === 'income') { inc += t.amount; return; }
      if (t.type === 'transfer') return;
      exp += t.amount;
      const c = t.category || '其他';
      byCat[c] = (byCat[c] || 0) + t.amount;
      const name = String(t.merchant || c).trim() || c;
      byMer[name] = (byMer[name] || 0) + t.amount;
    });
    exp = round2(exp); inc = round2(inc);
    txns.forEach((t) => { if (t.type === 'expense' && String(t.date || '').slice(0, 7) === prevKey) prevExp += t.amount; });
    prevExp = round2(prevExp);
    const elap = isCur ? Math.max(1, Math.min(now.getDate(), lastDay)) : lastDay;
    const rm = $('#repMonth'); if (rm) rm.textContent = y + '年' + m + '月';
    const rl = $('#repHeroLabel'); if (rl) rl.textContent = m + '月支出';
    const re = $('#repExpense'), ri = $('#repIncome'), rb = $('#repBalance'), rd = $('#repDaily');
    if (re) re.textContent = fmtMoney(exp);
    if (ri) ri.textContent = fmtMoney(inc);
    if (rb) rb.textContent = fmtSigned(round2(inc - exp));
    if (rd) rd.textContent = fmtMoney(round2(exp / elap));
    const cmp = $('#repCmp');
    if (cmp) {
      if (prevExp <= 0) { cmp.textContent = exp > 0 ? '上月没有记录' : ''; cmp.style.display = exp > 0 ? '' : 'none'; }
      else {
        const diff = round2(exp - prevExp);
        const pct = Math.round(Math.abs(diff) / prevExp * 100);
        cmp.style.display = '';
        if (diff > 0) cmp.textContent = '比上月多花 ¥' + Math.abs(diff).toLocaleString('zh-CN', { minimumFractionDigits: 2, maximumFractionDigits: 2 }) + '（+' + pct + '%）';
        else if (diff < 0) cmp.textContent = '比上月少花 ¥' + Math.abs(diff).toLocaleString('zh-CN', { minimumFractionDigits: 2, maximumFractionDigits: 2 }) + '（-' + pct + '%）';
        else cmp.textContent = '和上月持平';
      }
    }
    /* 预算 */
    const budget = Number(settings.monthlyBudget) || 0;
    const bsub = $('#repBudgetSub'), bbtn = $('#repBudgetBtn'), bbody = $('#repBudgetBody');
    if (bsub) bsub.textContent = budget ? ('月预算 ' + fmtMoney(budget)) : '还没有设置';
    if (bbtn) bbtn.textContent = budget ? '修改' : '去设置';
    if (bbody) {
      if (!budget) {
        bbody.innerHTML = '<div class="budget-empty">点右上角「去设置」填一个月预算（比如 3000），这里就会显示已花多少、还剩多少、每天还能花多少。</div>';
      } else {
        const used = exp;
        const pct = Math.min(100, Math.round(used / budget * 100));
        const remain = round2(budget - used);
        const daysLeft = Math.max(1, lastDay - elap + 1);
        const perDay = remain > 0 ? round2(remain / daysLeft) : 0;
        const isFuture = reportMonth > monthKey();
        // 只有「本月」才说「每天还能花」；上个月已过完、下个月还没到，别给误导数字。
        const line2 = isFuture ? '还没到这个月'
          : (isCur ? (remain >= 0 ? ('每天还能花 ' + fmtMoney(perDay)) : '这个月花超了，下个月省着点')
            : ('这个月共花 ' + fmtMoney(used)));
        bbody.innerHTML = '<div class="budget-bar' + (used > budget ? ' over' : (used / budget >= 0.8 ? ' warn' : '')) + '"><i style="width:' + pct + '%"></i></div>' +
          '<div class="budget-line"><span class="bl-main">已花 ' + pct + '% · ' + fmtMoney(used) + '</span><span class="bl-side">' + (remain >= 0 ? '还剩 ' + fmtMoney(remain) : '超支 ' + fmtMoney(-remain)) + '</span></div>' +
          '<div class="budget-line"><span class="bl-main">' + line2 + '</span><span class="bl-side">月预算 ' + fmtMoney(budget) + '</span></div>';
      }
    }
    /* 花在哪儿 */
    const cats = Object.keys(byCat).map((k) => ({ name: k, val: round2(byCat[k]) })).sort((a, b) => b.val - a.val);
    const donutEl = $('#repDonut'), legendEl = $('#repLegend'), catSub = $('#repCatSub');
    if (catSub) catSub.textContent = cats.length ? ('共 ' + cats.length + ' 个分类') : '按分类';
    if (donutEl && legendEl) {
      if (!cats.length) {
        donutEl.innerHTML = '';
        legendEl.innerHTML = '<div class="rep-empty">这个月还没有支出记录</div>';
      } else {
        const total = cats.reduce((s, c) => s + c.val, 0) || 1;
        const R = 44, C = 2 * Math.PI * R;
        let off = 0, segs = '';
        cats.forEach((c) => {
          const frac = c.val / total;
          const len = Math.max(0.5, frac * C - 2.5);
          segs += '<circle cx="60" cy="60" r="' + R + '" fill="none" stroke="' + catColor(c.name) + '" stroke-width="17" stroke-linecap="round" stroke-dasharray="' + len.toFixed(2) + ' ' + C.toFixed(2) + '" stroke-dashoffset="' + (-off).toFixed(2) + '"/>';
          off += frac * C;
        });
        const top = cats[0];
        donutEl.innerHTML = '<svg class="donut-svg" viewBox="0 0 120 120">' +
          '<g transform="rotate(-90 60 60)">' + segs + '</g>' +
          '<text x="60" y="63" text-anchor="middle" class="donut-pct">' + Math.round(top.val / total * 100) + '%</text>' +
          '<text x="60" y="78" text-anchor="middle" class="donut-cap">' + escapeHtml(top.name) + '</text></svg>';
        legendEl.innerHTML = cats.map((c) => '<div class="lg-row"><span class="lg-dot" style="background:' + catColor(c.name) + '"></span><span class="lg-name">' + escapeHtml(c.name) + '</span><span class="lg-amt">' + fmtMoney(c.val) + '</span><span class="lg-pct">' + Math.round(c.val / total * 100) + '%</span></div>').join('');
      }
    }
    /* 花在哪些地方 */
    const mers = Object.keys(byMer).map((k) => ({ name: k, val: round2(byMer[k]) })).sort((a, b) => b.val - a.val).slice(0, 6);
    const merEl = $('#repMerchants'), merSub = $('#repMerSub');
    if (merSub) merSub.textContent = Object.keys(byMer).length ? ('共 ' + Object.keys(byMer).length + ' 个商户') : '按商户';
    if (merEl) {
      if (!mers.length) merEl.innerHTML = '<div class="rep-empty">这个月还没有商户记录</div>';
      else {
        const max = mers[0].val || 1;
        merEl.innerHTML = mers.map((x, i) => {
          const rows = list.filter((t) => t.type === 'expense' && ((String(t.merchant || t.category || '').trim()) || t.category || '其他') === x.name);
          const cnt = rows.length;
          const cat = rows.length ? rows[0].category : '其他';
          const icon = catMeta(cat, 'expense').icon || '🐚';
          const pct = Math.max(4, Math.round(x.val / max * 100));
          return '<div class="mer-row"><div class="mer-rank' + (i === 0 ? ' top' : '') + '">' + (i + 1) + '</div>' +
            '<div class="mer-icon">' + icon + '</div>' +
            '<div class="mer-main"><div class="mer-top"><span class="mer-name">' + escapeHtml(x.name) + '</span><span class="mer-amt">' + fmtMoney(x.val) + '</span></div>' +
            '<div class="mer-sub">' + cnt + ' 次 · ' + escapeHtml(cat) + '</div>' +
            '<div class="mer-bar"><i style="width:' + pct + '%"></i></div></div></div>';
        }).join('');
      }
    }
    /* 近 6 个月 */
    const bars = [];
    for (let i = 5; i >= 0; i--) {
      const d = new Date(y, m - 1 - i, 1);
      const k = d.getFullYear() + '-' + pad2(d.getMonth() + 1);
      let e = 0, n = 0;
      txns.forEach((t) => {
        if (String(t.date || '').slice(0, 7) !== k) return;
        if (t.type === 'income') n += t.amount; else if (t.type === 'expense') e += t.amount;
      });
      bars.push({ k: k, m: d.getMonth() + 1, e: round2(e), i: round2(n) });
    }
    const maxV = Math.max.apply(null, bars.map((b) => Math.max(b.e, b.i)).concat([1]));
    const barsEl = $('#repBars');
    if (barsEl) barsEl.innerHTML = bars.map((b) => {
      const eh = b.e > 0 ? Math.max(4, Math.round(b.e / maxV * 62)) : 0;
      const ih = b.i > 0 ? Math.max(3, Math.round(b.i / maxV * 62)) : 0;
      const cur = b.k === reportMonth;
      return '<div class="rb-col' + (cur ? ' cur' : '') + '">' +
        '<div class="rb-vals">' + (b.e > 0 ? '<span class="rb-val">' + fmtCompact(b.e) + '</span>' : '') + (b.i > 0 ? '<span class="rb-val inc">' + fmtCompact(b.i) + '</span>' : '') + '</div>' +
        '<div class="rb-bars"><i class="rb-bar exp" style="height:' + eh + 'px"></i>' + (b.i > 0 ? '<i class="rb-bar inc" style="height:' + ih + 'px"></i>' : '') + '</div>' +
        '<div class="rb-lab' + (cur ? ' on' : '') + '">' + b.m + '月</div></div>';
    }).join('');
  }

  function updateStorageText() {
    const el = $('#storageText');
    if (el) el.textContent = txns.length + ' 笔账目 · ' + accounts.length + ' 个账户';
  }

  function renderAll() { renderBill(); renderCal(); renderReport(); renderAssets(); updateAutoStatus(); }

  /* ————— 自动记账状态 ————— */
  function hasBridge() { return !!(window.XiZhang && typeof window.XiZhang.hasNotificationAccess === 'function'); }
  function hasAccessBridge() { return !!(window.XiZhang && typeof window.XiZhang.hasAccessibilityAccess === 'function'); }
  function notificationGranted() {
    if (!hasBridge()) return false;
    try { return String(window.XiZhang.hasNotificationAccess()) === 'true'; } catch (e) { return false; }
  }
  function accessGranted() {
    if (!hasAccessBridge()) return false;
    try { return String(window.XiZhang.hasAccessibilityAccess()) === 'true'; } catch (e) { return false; }
  }
  function accessConnected() {
    if (!hasAccessBridge() || typeof window.XiZhang.isAccessibilityConnected !== 'function') return false;
    try { return String(window.XiZhang.isAccessibilityConnected()) === 'true'; } catch (e) { return false; }
  }
  function syncAutoAccessSetting() {
    if (hasAccessBridge() && typeof window.XiZhang.setAutoAccess === 'function') {
      try { window.XiZhang.setAutoAccess(!!settings.autoAccess); } catch (e) {}
    }
  }
  function updateAutoStatus() {
    const pill = $('#autoPill'), text = $('#autoPillText');
    const granted = accessGranted();
    const connected = accessConnected();
    if (pill && text) {
      pill.classList.remove('off', 'off2');
      if (!settings.autoAccess) { pill.classList.add('off2'); text.textContent = '自动记账已关'; }
      else if (!hasAccessBridge()) { pill.classList.add('off2'); text.textContent = '自动记账'; }
      else if (granted && connected) { text.textContent = '自动记账中'; }
      else if (granted) { pill.classList.add('off'); text.textContent = '自动记账断开'; }
      else { pill.classList.add('off'); text.textContent = '开启自动记账'; }
    }
    const txt = $('#accessText'), btn = $('#btnGrantAccess'), toggle = $('#accessToggle');
    if (toggle) toggle.checked = !!settings.autoAccess;
    if (txt) {
      if (!hasAccessBridge()) txt.textContent = '电脑浏览器预览：装到手机上才能自动弹出记账';
      else if (granted && connected) txt.textContent = '已开启 · 服务在运行';
      else if (granted) txt.textContent = '无障碍开着，但服务没在跑（可能被系统杀了），点「去重开」重新打开一次';
      else txt.textContent = '未开启，需要打开无障碍里的「汐账自动记账」';
    }
    if (btn) {
      btn.style.display = hasAccessBridge() ? '' : 'none';
      btn.textContent = granted ? (connected ? '去设置' : '去重开') : '去开启';
    }
    const nTxt = $('#notifyText'), nBtn = $('#btnGrantNotify');
    if (nTxt) {
      if (!hasBridge()) nTxt.textContent = '电脑浏览器预览：装到手机上才能开启';
      else if (notificationGranted()) nTxt.textContent = '已开启 · 支付宝 / 银行 / 抖音的扣款通知会作为备用自动记账';
      else nTxt.textContent = '未开启（推荐）· 高德免密支付等后台扣款，靠通知补记更稳';
    }
    if (nBtn) {
      nBtn.style.display = hasBridge() ? '' : 'none';
      nBtn.textContent = notificationGranted() ? '去设置' : '去开启';
    }
  }

  /* ————— 账单编辑 ————— */
  /* ————— 算式计算器 / 小票明细 ————— */
  function calcLib() {
    return (window.XiCalc && typeof window.XiCalc.evaluate === 'function') ? window.XiCalc : null;
  }
  function evalExpr(raw) {
    const s = String(raw == null ? '' : raw).trim();
    if (!s) return { ok: false, reason: 'empty' };
    const C = calcLib();
    if (C) {
      try { return C.evaluate(s); } catch (e) {}
    }
    const n = parseAmount(s);
    if (isFinite(n)) return { ok: true, value: round2(n), cents: Math.round(n * 100) };
    return { ok: false, reason: 'syntax' };
  }
  function exprHasOperator(raw) {
    const C = calcLib();
    if (C && typeof C.hasOperator === 'function') {
      try { return !!C.hasOperator(raw); } catch (e) {}
    }
    return /[+\-−×÷*/]/.test(String(raw || ''));
  }
  function calcErrorText(res) {
    const r = res && res.reason;
    if (r === 'empty') return '';
    if (r === 'incomplete') return '继续输入…';
    if (r === 'divide-by-zero') return '不能除以 0';
    if (r === 'too-long') return '算式太长啦';
    if (r === 'unavailable') return '计算器组件没有加载';
    return '算式格式不对';
  }
  function newReceiptRow(name, expr) {
    return { id: uid('r'), name: String(name || ''), expr: String(expr || '') };
  }
  function ensureReceiptRows() {
    if (!receiptRows.length) receiptRows.push(newReceiptRow());
    if (!activeReceiptId || !receiptRows.some((r) => r.id === activeReceiptId)) activeReceiptId = receiptRows[0].id;
  }
  function evalReceipt() {
    let cents = 0;
    for (const r of receiptRows) {
      const raw = String(r.expr || '').trim();
      if (!raw) continue;
      const ev = evalExpr(raw);
      if (!ev.ok) return { ok: false, reason: ev.reason || 'syntax' };
      cents += Math.round(Number(ev.cents) || 0);
    }
    return { ok: true, cents, value: cents / 100 };
  }
  function updateCalcResult() {
    const el = $('#calcResult');
    if (!el) return;
    el.classList.remove('err');
    if (txnMode !== 'single') { el.textContent = ''; return; }
    const raw = String(($('#txnAmount') || {}).value || '').trim();
    if (!raw) { el.textContent = ''; return; }
    const res = evalExpr(raw);
    if (res.ok) {
      el.textContent = '= ' + fmtMoney(res.value);
    } else {
      if (res.reason !== 'incomplete' && res.reason !== 'empty') el.classList.add('err');
      el.textContent = calcErrorText(res) || '继续输入…';
    }
  }
  function updateReceiptTotal() {
    const el = $('#receiptTotal');
    if (!el) return;
    const res = evalReceipt();
    el.textContent = res.ok ? fmtMoney(res.value) : '—';
  }
  function renderReceiptRows() {
    ensureReceiptRows();
    const box = $('#receiptRows');
    if (!box) return;
    box.innerHTML = receiptRows.map((r, i) =>
      '<div class="receipt-row" data-rid="' + escapeHtml(r.id) + '">' +
        '<input type="text" class="rcpt-name" data-rcpt-name="' + escapeHtml(r.id) + '" value="' + escapeHtml(r.name) + '" placeholder="项目名称" autocomplete="off" aria-label="第' + (i + 1) + '项名称">' +
        '<input type="text" class="rcpt-amt' + (r.id === activeReceiptId ? ' active' : '') + '" data-rcpt-amt="' + escapeHtml(r.id) + '" value="' + escapeHtml(r.expr) + '" placeholder="金额" inputmode="none" readonly autocomplete="off" aria-label="第' + (i + 1) + '项金额或算式">' +
        '<button type="button" class="rcpt-del" data-rcpt-del="' + escapeHtml(r.id) + '" aria-label="删除第' + (i + 1) + '项"' + (receiptRows.length <= 1 ? ' disabled' : '') + '>×</button>' +
      '</div>').join('');
    updateReceiptTotal();
  }
  function updateReceiptRowValue(row) {
    if (!row) return;
    const inp = $('#receiptRows [data-rcpt-amt="' + row.id + '"]');
    if (inp) inp.value = row.expr;
    updateReceiptTotal();
  }
  function syncCalcPad() {
    const pad = $('#calcPad');
    if (pad) pad.hidden = !calcOpen;
    $$('#receiptRows .rcpt-amt').forEach((el) => el.classList.toggle('active', txnMode === 'receipt' && el.getAttribute('data-rcpt-amt') === activeReceiptId));
  }
  function openCalcPad(rowId) {
    if (txnType === 'transfer' && txnMode === 'receipt') txnMode = 'single';
    calcOpen = true;
    if (txnMode === 'receipt') {
      ensureReceiptRows();
      if (rowId && receiptRows.some((r) => r.id === rowId)) activeReceiptId = rowId;
      renderReceiptRows();
      setTimeout(() => {
        const el = $('#receiptRows [data-rcpt-amt="' + activeReceiptId + '"]');
        if (el && el.scrollIntoView) { try { el.scrollIntoView({ block: 'nearest' }); } catch (e) {} }
      }, 80);
    }
    syncCalcPad();
  }
  function closeCalcPad() {
    calcOpen = false;
    syncCalcPad();
    const res = $('#calcResult');
    if (res) res.classList.remove('err');
  }
  function syncTxnModeUI() {
    if (editingTxnId || txnType === 'transfer') txnMode = 'single';
    const wrap = $('#txnModeWrap');
    if (wrap) wrap.hidden = !!editingTxnId || txnType === 'transfer';
    $$('#txnModeSeg button').forEach((b) => {
      const on = b.getAttribute('data-txn-mode') === txnMode;
      b.classList.toggle('on', on);
      b.setAttribute('aria-selected', on ? 'true' : 'false');
    });
    const display = $('#calcDisplay'), receipt = $('#receiptPanel'), hint = $('#calcHint');
    if (display) display.hidden = txnMode !== 'single';
    if (receipt) receipt.hidden = txnMode !== 'receipt';
    if (hint) hint.hidden = txnMode !== 'single';
    $$('#receiptSaveMode button').forEach((b) => {
      const on = b.getAttribute('data-save-mode') === receiptSaveMode;
      b.classList.toggle('on', on);
      b.setAttribute('aria-selected', on ? 'true' : 'false');
    });
    if (txnMode === 'receipt') {
      ensureReceiptRows();
      renderReceiptRows();
    }
    updateCalcResult();
    updateReceiptTotal();
    syncCalcPad();
  }
  function setTxnMode(mode) {
    if (mode !== 'receipt') mode = 'single';
    if (mode === 'receipt' && (editingTxnId || txnType === 'transfer')) mode = 'single';
    if (txnMode === mode) {
      if (mode === 'receipt') openCalcPad(activeReceiptId);
      return;
    }
    txnMode = mode;
    calcOpen = txnMode === 'receipt';
    syncTxnModeUI();
  }
  function pressCalcKey(key) {
    const C = calcLib();
    if (!C) { toast('计算器组件没加载，先重启一下汐账'); return; }
    if (txnMode === 'receipt') {
      ensureReceiptRows();
      let row = receiptRows.find((r) => r.id === activeReceiptId);
      if (!row) { row = receiptRows[0]; activeReceiptId = row.id; }
      if (key === '=') {
        const res = evalExpr(row.expr);
        if (res.ok) closeCalcPad(); else updateReceiptTotal();
        return;
      }
      try { row.expr = C.append(row.expr, key); } catch (e) { return; }
      updateReceiptRowValue(row);
      syncCalcPad();
      return;
    }
    const input = $('#txnAmount');
    if (key === '=') {
      const raw = String(input.value || '').trim();
      const res = evalExpr(raw);
      if (res.ok) {
        if (exprHasOperator(raw)) {
          txnCalcExpr = raw;
          input.value = C.format ? C.format(res.value) : String(res.value);
        }
        updateCalcResult();
        closeCalcPad();
      } else {
        updateCalcResult();
      }
      return;
    }
    txnCalcExpr = '';
    try { input.value = C.append(String(input.value || ''), key); } catch (e) { return; }
    updateCalcResult();
  }

  function renderTxnCats() {
    if (txnType === 'transfer') {
      $('#txnCats').innerHTML = '';
      $$('#txnTypeSeg button').forEach((b) => b.classList.toggle('on', b.dataset.type === txnType));
      return;
    }
    const list = txnType === 'income' ? INCOME_CATS : EXPENSE_CATS;
    if (!list.some((c) => c.id === txnCat)) txnCat = txnType === 'income' ? '其他收入' : '餐饮';
    $('#txnCats').innerHTML = list.map((c) => '<button type="button" class="chip' + (c.id === txnCat ? ' on' : '') + '" data-cat="' + escapeHtml(c.id) + '"><span class="chip-emoji">' + c.icon + '</span>' + escapeHtml(c.id) + '</button>').join('');
    $$('#txnTypeSeg button').forEach((b) => b.classList.toggle('on', b.dataset.type === txnType));
  }
  // 子分类：按当前大类给出推荐子类（可点选，也可在下面自己填）
  function renderTxnSubcats() {
    const field = $('#txnSubField'), box = $('#txnSubcats'), inp = $('#txnSubcat');
    if (!field || !box) return;
    if (txnType === 'transfer') { field.hidden = true; return; }
    field.hidden = false;
    const lists = txnType === 'income' ? INCOME_SUBCATS : EXPENSE_SUBCATS;
    const list = lists[txnCat] || [];
    box.innerHTML = list.map((s) => '<button type="button" class="chip chip-sub' + (s === txnSubcat ? ' on' : '') + '" data-subcat="' + escapeHtml(s) + '">' + escapeHtml(s) + '</button>').join('');
    box.hidden = !list.length;
    if (inp && document.activeElement !== inp) inp.value = txnSubcat || '';
  }
  function renderTxnAccounts() {
    const el = $('#txnAccounts');
    if (!el) return;
    const label = $('#txnAccountLabel');
    if (label) label.textContent = txnType === 'transfer' ? '转出账户（钱从这出）' : (txnType === 'income' ? '入账账户（加到资产）' : '付款账户（从资产扣）');
    const hint = $('#txnAccountHint');
    if (!accounts.length) {
      el.innerHTML = '';
      if (hint) hint.hidden = false;
      return;
    }
    if (hint) hint.hidden = true;
    if (txnAccountId && !accounts.some((a) => a.id === txnAccountId)) txnAccountId = '';
    let html = '';
    if (txnType !== 'transfer') html += '<button type="button" class="chip' + (txnAccountId === '' ? ' on' : '') + '" data-txn-acct="">不关联</button>';
    html += accounts.map((a) => {
      const meta = acctMeta(a.type);
      return '<button type="button" class="chip' + (txnAccountId === a.id ? ' on' : '') + '" data-txn-acct="' + escapeHtml(a.id) + '"><span class="chip-icon"><img src="' + meta.icon + '" alt=""></span>' + escapeHtml(a.name) + '</button>';
    }).join('');
    el.innerHTML = html;
  }
  function renderTxnToAccounts() {
    const el = $('#txnToAccounts');
    if (!el) return;
    if (txnToId && !accounts.some((a) => a.id === txnToId)) txnToId = '';
    if (!accounts.length) { el.innerHTML = ''; return; }
    el.innerHTML = accounts.map((a) => {
      const meta = acctMeta(a.type);
      return '<button type="button" class="chip' + (txnToId === a.id ? ' on' : '') + '" data-txn-to="' + escapeHtml(a.id) + '"><span class="chip-icon"><img src="' + meta.icon + '" alt=""></span>' + escapeHtml(a.name) + '</button>';
    }).join('');
  }
  // 按类型显示/隐藏字段：转账不要商户、分类，多一个「转入账户」。
  function syncTxnTypeFields() {
    const tr = txnType === 'transfer';
    const mf = $('#txnMerchantField'), cf = $('#txnCatsField'), tf = $('#txnToField');
    if (mf) mf.hidden = tr;
    if (cf) cf.hidden = tr;
    if (tf) tf.hidden = !tr;
    syncTxnModeUI();
  }

  function openTxnSheet(txn, prefill, meta) {
    editingTxnId = txn ? txn.id : null;
    pendingSource = (meta && meta.source) || (txn ? txn.source : 'manual');
    pendingRaw = (meta && meta.rawText) || (txn ? txn.rawText : '');
    pendingTitle = (meta && meta.title) || '记一笔';
    const data = txn || prefill || {};
    txnType = data.type === 'income' ? 'income' : (data.type === 'transfer' ? 'transfer' : 'expense');
    txnCat = txnType === 'transfer' ? '转账' : validCat(txnType, data.category || (txnType === 'income' ? '其他收入' : '餐饮'));
    txnSubcat = txnType === 'transfer' ? '' : String(data.subcat || '').slice(0, 24);
    txnMode = 'single';
    receiptRows = [];
    activeReceiptId = null;
    receiptSaveMode = 'merge';
    txnCalcExpr = '';
    // 全新手记：直接弹出算式键盘；编辑旧账 / 自动记账 / 粘贴识别先不弹，避免遮住金额。
    calcOpen = !txn && !prefill;
    // 编辑已有账目沿用它的账户；自动识别/文本识别时先按内容猜一个；手动记一笔默认不关联。
    if (txn) txnAccountId = (data.accountId && accounts.some((a) => a.id === data.accountId)) ? data.accountId : '';
    else if (prefill) txnAccountId = guessAccountId('', (meta && meta.rawText) || '');
    else txnAccountId = '';
    txnToId = (txn && data.toAccountId && accounts.some((a) => a.id === data.toAccountId)) ? data.toAccountId : '';
    $('#txnTitle').textContent = (meta && meta.title) ? meta.title : (txn ? '编辑这笔账' : '记一笔');
    const cancelBtn = $('#txnCancel');
    if (cancelBtn) cancelBtn.textContent = (txn && meta && meta.autoSaved) ? '关闭' : '取消';
    $('#txnAmount').value = data.amount != null ? String(data.amount) : '';
    const m = String(data.merchant || '');
    $('#txnMerchant').value = /^未命名/.test(m) ? '' : m;
    $('#txnDate').value = data.date || todayStr();
    $('#txnTime').value = data.time || timeStr();
    $('#txnNote').value = data.note || '';
    $('#btnDeleteTxn').hidden = !txn;
    syncTxnTypeFields();
    renderTxnCats();
    renderTxnSubcats();
    renderTxnAccounts();
    renderTxnToAccounts();
    renderReceiptRows();
    syncTxnModeUI();
    updateCalcResult();
    openSheet('txn');
  }

  function saveTxn() {
    const date = /^\d{4}-\d{2}-\d{2}$/.test($('#txnDate').value) ? $('#txnDate').value : todayStr();
    const time = /^\d{2}:\d{2}$/.test($('#txnTime').value) ? $('#txnTime').value : '';
    const note = $('#txnNote').value.trim();
    const subcat = txnType === 'transfer' ? '' : String(txnSubcat || '').trim().slice(0, 24);
    if (txnType === 'transfer') {
      if (!txnAccountId || !accounts.some((a) => a.id === txnAccountId)) { toast('选一下转出账户'); return; }
      if (!txnToId || !accounts.some((a) => a.id === txnToId)) { toast('选一下转入账户'); return; }
      if (txnAccountId === txnToId) { toast('转出和转入不能是同一个账户'); return; }
    }
    const transferTo = txnType === 'transfer' ? txnToId : '';
    const mainMerchant = txnType === 'transfer' ? '' : $('#txnMerchant').value.trim();
    let amount = 0;
    let autoNote = note;
    let receiptMerchant = '';
    if (txnMode === 'receipt' && !editingTxnId) {
      ensureReceiptRows();
      const items = [];
      for (let i = 0; i < receiptRows.length; i++) {
        const r = receiptRows[i];
        const name = String(r.name || '').trim();
        const raw = String(r.expr || '').trim();
        if (!raw) {
          if (name) {
            activeReceiptId = r.id; renderReceiptRows(); openCalcPad(r.id);
            toast('第 ' + (i + 1) + ' 项还没填金额');
            return;
          }
          continue;
        }
        const ev = evalExpr(raw);
        if (!ev.ok) {
          activeReceiptId = r.id; renderReceiptRows(); openCalcPad(r.id);
          toast('第 ' + (i + 1) + ' 项：' + (calcErrorText(ev) || '算式还没写完'));
          return;
        }
        items.push({ name, cents: Math.round(Number(ev.cents) || 0), value: Math.round(Number(ev.cents) || 0) / 100 });
      }
      if (!items.length) { toast('小票里还没有金额'); return; }
      if (receiptSaveMode === 'split') {
        if (items.length < 2) { toast('拆成多笔至少要有 2 个有金额的项目'); return; }
        if (items.some((it) => it.cents <= 0)) { toast('拆成多笔时，每一项都要大于 0 元（优惠可以合并记或写在备注里）'); return; }
        items.forEach((it, idx) => {
          const tx = {
            id: uid(), type: txnType, amount: round2(it.value), category: txnCat, subcat: subcat,
            merchant: it.name || mainMerchant || '未命名支出', date, time, note, accountId: txnAccountId || '',
            toAccountId: '', source: pendingSource || 'manual', rawText: pendingRaw || '', hash: '',
            createdAt: Date.now() + idx
          };
          txns.unshift(tx);
          applyAccountDelta(tx, 1);
        });
        saveTxns(); saveAccounts();
        closeSheets(); renderAll();
        toast('已按小票记 ' + items.length + ' 笔');
        return;
      }
      const totalCents = items.reduce((s, it) => s + it.cents, 0);
      if (!(totalCents > 0)) { toast('小票合计要大于 0'); return; }
      amount = totalCents / 100;
      receiptMerchant = (items.find((it) => it.name) || {}).name || '';
      const detail = items.map((it) => (it.name || '项目') + ' ' + fmtSigned(it.value)).join('；');
      autoNote = note ? (note + '｜小票：' + detail) : ('小票：' + detail);
    } else {
      const raw = String($('#txnAmount').value || '').trim();
      const ev = evalExpr(raw);
      if (!ev.ok || !(ev.value > 0)) {
        toast(!ev.ok ? (calcErrorText(ev) || '算式还没写完') : '金额要大于 0');
        if (!calcOpen) openCalcPad();
        return;
      }
      amount = ev.value;
      if (txnCalcExpr && exprHasOperator(txnCalcExpr)) {
        const prev = evalExpr(txnCalcExpr);
        if (prev.ok && Math.abs(prev.value - amount) < 0.005) {
          const formulaNote = '算式：' + txnCalcExpr + ' = ' + fmtMoney(amount);
          autoNote = note ? (note + '｜' + formulaNote) : formulaNote;
        }
      }
    }
    const merchant = txnType === 'transfer' ? (accountName(txnAccountId) + ' → ' + accountName(transferTo)) : (mainMerchant || receiptMerchant || txnCat);
    const category = txnType === 'transfer' ? '转账' : txnCat;
    if (editingTxnId) {
      const t = txns.find((x) => x.id === editingTxnId);
      if (t) {
        // 先撤销旧值对账户余额的影响，再按新值记账（改金额/改类型/改账户都能算对）
        applyAccountDelta(t, -1);
        t.type = txnType; t.amount = round2(amount); t.category = category; t.subcat = subcat;
        t.merchant = merchant; t.date = date; t.time = time; t.note = autoNote;
        t.accountId = txnAccountId || '';
        t.toAccountId = transferTo;
        applyAccountDelta(t, 1);
      }
      saveTxns(); saveAccounts();
      closeSheets(); renderAll();
      toast(txnType === 'transfer' ? '已保存转账' : '已保存修改');
    } else {
      const tx = {
        id: uid(), type: txnType, amount: round2(amount), category: category, subcat: subcat,
        merchant, date, time, note: autoNote, accountId: txnAccountId || '', toAccountId: transferTo, source: pendingSource || 'manual',
        rawText: pendingRaw || '', hash: '', createdAt: Date.now()
      };
      txns.unshift(tx);
      applyAccountDelta(tx, 1);
      saveTxns(); saveAccounts();
      closeSheets(); renderAll();
      toast(txnType === 'transfer' ? '已记一笔转账' : '已记一笔');
    }
  }

  /* ————— 资产账户编辑 ————— */
  function renderAcctTypes() {
    $('#acctTypes').innerHTML = ACCT_TYPES.map((t) => '<button type="button" class="chip' + (t.id === acctType ? ' on' : '') + '" data-acct-type="' + escapeHtml(t.id) + '"><span class="chip-icon"><img src="' + t.icon + '" alt=""></span>' + escapeHtml(t.id) + '</button>').join('');
  }
  function openAcctSheet(acct) {
    editingAcctId = acct ? acct.id : null;
    acctType = acct ? acct.type : '现金';
    $('#acctTitle').textContent = acct ? '编辑账户' : '添加账户';
    $('#acctName').value = acct ? acct.name : '';
    $('#acctBalance').value = acct ? String(acct.balance) : '';
    $('#acctNote').value = acct ? acct.note : '';
    $('#btnDeleteAcct').hidden = !acct;
    renderAcctTypes();
    renderAcctPreview();
    openSheet('account');
    if (!acct) setTimeout(() => { try { $('#acctName').focus(); } catch (e) {} }, 300);
  }
  function renderAcctPreview() {
    const el = $('#acctPreview'); if (!el) return;
    const nameEl = $('#acctName'), balEl = $('#acctBalance'), noteEl = $('#acctNote');
    const balRaw = balEl ? balEl.value.trim() : '';
    const bal = balRaw === '' ? 0 : parseAmount(balRaw);
    const a = {
      id: editingAcctId || 'preview',
      name: (nameEl && nameEl.value.trim()) || '我的账户',
      type: acctType,
      balance: isFinite(bal) ? round2(bal) : 0,
      note: noteEl ? noteEl.value.trim() : ''
    };
    el.innerHTML = cardHtml(a);
  }
  function saveAcct() {
    const name = $('#acctName').value.trim();
    if (!name) { toast('先填账户名称'); return; }
    const balRaw = $('#acctBalance').value.trim();
    const bal = balRaw === '' ? 0 : parseAmount(balRaw);
    if (balRaw !== '' && !isFinite(bal)) { toast('余额格式不对'); return; }
    const note = $('#acctNote').value.trim();
    if (editingAcctId) {
      const a = accounts.find((x) => x.id === editingAcctId);
      if (a) { a.name = name; a.type = acctType; a.balance = round2(bal); a.note = note; }
      saveAccounts(); closeSheets(); renderAssets();
      toast('已保存修改');
    } else {
      accounts.push({ id: uid('a'), name, type: acctType, balance: round2(bal), note, createdAt: Date.now() });
      saveAccounts(); closeSheets(); renderAssets();
      toast('已添加账户');
    }
  }

  /* ————— 自动通知记账 ————— */
  const APP_NAMES = [
    [/com\.tencent\.mm/i, '微信'],
    [/alipay/i, '支付宝'],
    [/unionpay|云闪付/i, '云闪付'],
    [/mms|messaging|sms/i, '短信'],
    [/bank|cmb|icbc|ccb|abchina|boc|psbc|cebbank|cib|spdb|citic/i, '银行']
  ];
  function appLabel(pkg) {
    for (const [re, name] of APP_NAMES) if (re.test(pkg)) return name;
    return '通知';
  }
  function timeToMin(s) { const p = String(s || '00:00').split(':'); return (Number(p[0]) || 0) * 60 + (Number(p[1]) || 0); }
  function isDuplicate(parsed) {
    return txns.some((t) => t.type === parsed.type && Math.abs(t.amount - parsed.amount) < 0.005 && t.date === parsed.date && (!parsed.time || !t.time || Math.abs(timeToMin(t.time) - timeToMin(parsed.time)) <= 2));
  }
  function processNotificationItem(pkg, item) {
    const rawText = [item.title, item.text, item.big, item.sub].filter(Boolean).join(' ').replace(/\s+/g, ' ').trim();
    if (!rawText) return { seenKey: '', added: null };
    const key = String(item.key || '') + '|' + rawText;
    const h = hashStr(key);
    if (seen.indexOf(h) >= 0) return { seenKey: h, added: null };
    const when = Number(item.time) || Date.now();
    const parsed = P.parseNotification(rawText, { now: new Date(when) });
    if (!parsed) return { seenKey: h, added: null };
    // 抖音支持「零钱 + 银行卡」拆分支付：银行短信只报银行卡那部分（实测 7.80 里只报 7.74），
    // 不能当独立一笔。无障碍开启时以抖音页面/成功页 OCR 的完整金额为准，跳过这类银行/短信通知。
    const notifApp = appLabel(String(pkg || ''));
    if ((notifApp === '短信' || notifApp === '银行') && settings.autoAccess !== false && /抖音/.test(rawText)) {
      return { seenKey: h, added: null };
    }
    if (isDuplicate(parsed)) return { seenKey: h, added: null };
    const app = appLabel(String(pkg || ''));
    const notifCat = validCat(parsed.type, parsed.category);
    const tx = {
      id: uid(), type: parsed.type, amount: round2(parsed.amount),
      category: notifCat, subcat: P.inferSubcat(parsed.type, notifCat, parsed.merchant || '', rawText),
      merchant: parsed.merchant || (parsed.type === 'expense' ? '其他支出' : '其他收入'),
      date: parsed.date, time: parsed.time || pad2(new Date(when).getHours()) + ':' + pad2(new Date(when).getMinutes()),
      note: '自动记账 · ' + app, accountId: guessAccountId(app, rawText),
      source: 'auto', rawText: rawText.slice(0, 300), hash: h, createdAt: Date.now()
    };
    txns.unshift(tx);
    applyAccountDelta(tx, 1);
    return { seenKey: h, added: tx };
  }
  async function pullNotifications() {
    if (!hasBridge() || processing) return;
    processing = true;
    try {
      let raw = '';
      try { raw = String(window.XiZhang.pullNotifications() || ''); } catch (e) { raw = ''; }
      if (raw) {
        let arr = [];
        try { arr = JSON.parse(raw); } catch (e) { arr = []; }
        if (Array.isArray(arr) && arr.length) {
          if (settings.autoNotify) {
            const added = [];
            for (const item of arr) {
              if (!item) continue;
              const pkg = String(item.pkg || '');
              if (pkg === 'com.xizhang.ledger') continue;
              const r = processNotificationItem(pkg, item);
              if (r.seenKey) seen.push(r.seenKey);
              if (r.added) added.push(r.added);
            }
            trimSeen(); saveSeen();
            if (added.length) {
              saveTxns(); saveAccounts(); renderAll();
              const preview = added.slice(0, 2).map((t) => (t.merchant || t.category) + ' ' + fmtMoney(t.amount)).join('、');
              toast('已自动记账 ' + added.length + ' 笔：' + preview + (added.length > 2 ? '…' : ''), 3200);
            }
          }
        }
      }
    } catch (e) { console.warn('自动记账失败', e); }
    processing = false;
  }

  /* ————— 支付成功页自动记账（无障碍） ————— */
  const ACCESS_APP_NAMES = [
    [/com\.tencent\.mm/i, '微信'],
    [/alipay/i, '支付宝'],
    [/unionpay/i, '云闪付'],
    [/me\.ele/i, '淘宝闪购'],
    [/taobao/i, '淘宝'],
    [/pinduoduo/i, '拼多多'],
    [/jingdong/i, '京东'],
    [/autonavi|amap/i, '高德打车'],
    [/aweme|douyin/i, '抖音']
  ];
  function accessAppLabel(pkg) {
    for (const [re, name] of ACCESS_APP_NAMES) if (re.test(String(pkg || ''))) return name;
    return '支付';
  }
  let accessBusy = false;
  function handleAccessPayload(payload) {
    if (!payload) return null;
    const when = new Date(Number(payload.time) || Date.now());
    const rawText = String(payload.text || '').trim();
    if (!rawText) return null;
    // 收银台/确认订单页的上下文（Android 在「下单成功」页通过 payload.ctx 带过来）：
    // 下单成功页只有促销语（「3元3件 下单成功 送你1元购机会」），商品名/「骑手」/「闪购」
    // 等信息在收银台那页，用 ctx 补分类；金额仍以 payload.amount（收银台实付）为准。
    const ctx = String(payload.ctx || '').trim();
    const fullText = ctx ? (rawText + '\n' + ctx) : rawText;
    const parsedRaw = P.parsePayment(rawText, { now: when }) || {};
    const parsed = ctx ? (P.parsePayment(fullText, { now: when }) || parsedRaw) : parsedRaw;
    let amount = Number(payload.amount);
    if (!(amount > 0)) amount = Number(parsed.amount) || Number(parsedRaw.amount);
    if (!(amount > 0)) return null;
    const appName = accessAppLabel(payload.pkg);
    const isDouyin = /aweme|douyin/i.test(String(payload.pkg || ''));
    // 钱进账：收款到账 / 退款到账。只认明确到账字样，且排除付款方视角的「对方已收…」。
    const refund = /退款|退回/.test(rawText);
    const incomeText = /你已收款|已收款|收款到账|收款成功|已收钱|存入零钱|存入余额|退款成功|已退款|退款到账|已退回|转账收款|转账到余额|收款到余额|收钱码收款|收款码收款|二维码收款|收款码到账|红包到账|收到红包|转账到账/.test(rawText) && !/对方已收/.test(rawText);
    // 抖音只在「支付成功」页或已付款订单页上报，方向固定是支出（订单页的「申请退款」按钮不算退款）
    const type = isDouyin ? 'expense' : ((parsedRaw.type === 'income' && incomeText) ? 'income' : 'expense');
    const date = isDouyin ? ymd(when) : (parsedRaw.date || ymd(when));
    const time = isDouyin ? (pad2(when.getHours()) + ':' + pad2(when.getMinutes())) : (parsedRaw.time || (pad2(when.getHours()) + ':' + pad2(when.getMinutes())));
    let merchant = String(parsedRaw.merchant || '').trim();
    if (!merchant || /^未命名/.test(merchant)
        || /支付成功|付款成功|交易成功|下单成功|订单提交成功|订单已提交|已下单|备餐中|商家备餐|已接单|骑手|查看订单|订单详情|前往查看|继续购物|返回首页|立即查看|再来一单|预计送达|订单号|支付方式|已支付|已付款|已收款|对方已收|收款方|付款方式|收款到账|实付款?|待支付|订单已|^订单|完成|收货地址|收货人|配送地址|配送至|送至|行程|费用明细|车费|已扣款|自动扣款|一键付款|去评价|司机|零钱余额|余额|收款时间|转账时间|存入零钱|资金已存入|七日年化|小金库|再添一笔|收钱码|收款码|二维码收款|转账收款|转账到余额|红包到账|收到红包|账号|账户|卡号|尾号|储蓄卡|信用卡|借记卡|^银行|银行$|淘金币|可抵|下单领福利|领福利|确认收货|逛逛好物|保障中|送你|购机会|领取使用|元购|元\d+件|换一换|再下|抽奖|天天红包|猜你喜欢|包邮|已售|月销|好评|加入购物车|立即购买|去领取|顺手买|官方立减|优惠价|百亿补贴|假一赔十|破损包退|淘工厂|回来自|去购买|店铺推荐|返回商家|回首页|去首页|首页|关闭|查看详情|已自动记账|已自动记好一笔|^\/\s*来源|^分类$|^付款账户|^备注$/.test(merchant)) {
      // 订单通知/收银台里的「你的【店名】订单…」优先；其次「阿花煎饺店 闪购专送」这种店名；否则按 App 兜底
      const shopM = fullText.match(/你的【([^】]{2,24})】/);
      const storeM = fullText.match(/([\u4e00-\u9fa5A-Za-z0-9·&（）()]{2,12}(?:店|铺|馆|坊|轩|居|堂|记|屋|家))\s*(?:闪购专送|专送|闪购)/);
      const shop = shopM ? String(shopM[1]).replace(/\s+/g, '').trim()
        : (storeM ? String(storeM[1]).trim() : '');
      merchant = (type === 'income' ? (refund ? appName + '退款' : appName + '收款')
        : (shop && shop.length >= 2 ? shop
          : (/高德/.test(appName) ? '高德打车'
            : (/淘宝闪购/.test(appName) || (/^淘宝/.test(appName) && /闪购|外卖|急送|骑手|商家已接单/.test(fullText)) ? '淘宝闪购' : appName + '付款'))));
    }
    // 抖音成功页/订单页是 H5（无无障碍文本、靠 OCR），页面下方还混着推荐商品的价格和标题，
    // 不能按普通页面从文案里猜商户/分类；订单本身就是抖音商城购物。
    if (isDouyin) merchant = '抖音商城';
    // 分类用「最终商户 + 原文 + 收银台上下文」一起判：兜底商户「淘宝闪购」本身带「闪购」→ 餐饮
    const category = isDouyin ? '购物' : validCat(type, P.inferCategory(type, merchant, fullText));
    // 子分类：AI订阅 认品牌（DeepSeek/ChatGPT…），餐饮 认外卖/咖啡奶茶/早餐；认不出留空让用户点选
    const subcat = isDouyin ? '' : P.inferSubcat(type, category, merchant, fullText);
    const rounded = round2(amount);
    // 去重键用「来源 App + 金额 + 页面文本 + 日期 + 时间」，不再混入上报时刻：
    // 这样同一张账单详情（带「创建时间」）反复打开时，解析出的日期时间一致，只记一次。
    const h = hashStr('access|' + String(payload.pkg || '') + '|' + rounded + '|' + rawText.replace(/\s+/g, '') + '|' + date + '|' + time);
    if (seen.indexOf(h) >= 0) return null;
    // 同一笔支付被服务重复上报时，避免在很短时间内重复入账；两笔真实同价消费间隔通常更长
    // 但「支付 App 先报（微信付款/支付宝付款/云闪付付款…）→ 商家 App 后报（淘宝闪购/高德打车/店名）」
    // 时，后一条的商户/分类更具体：把已有那笔升级成新的商户/分类/备注，不新增第二笔，也不动账户（保留支付 App 猜到的那个，如微信零钱）
    // 另外两种情况也按同一笔合并：
    //  ① 支付 App 的「支付成功」页抓到实付（微信 ¥36.26），商家 App 的收银台合计/实付可能是另一个数（¥33.36/¥30.30），
    //     金额相同匹配不上 → 只要相差不大（≤ max(6, 20%)）且一边是「XX付款」兜底、另一边是具体商户（淘宝闪购/店名），
    //     也合并为一条：保留支付 App 的金额与账户（实付最准），商户/分类换成商家 App 的（淘宝闪购/店名）；
    //  ② 同一页面隔了一两分钟又上报（签名变了但金额相同）→ 窗口放宽到 180 秒，仍按同额合并。
    const payGeneric = /^(?:微信|支付宝|云闪付|银行|支付|短信)付款$/;
    const genericMerchant = /^(?:微信|支付宝|云闪付|淘宝|拼多多|京东|高德|美团|饿了么|银行|支付|短信)付款$/;
    // 同一笔支付可能先由通知记过（如支付宝自动扣款同时发通知 + 账单详情里有「自动扣款成功」）。
    // 通知已经记过同额、同分钟的一笔时，不再重复入账；通知商户太笼统而账单更具体时顺手补全。
    const autoDup = txns.find((t) => {
      if (t.source !== 'auto' || t.type !== type) return false;
      if (Math.abs((Number(t.amount) || 0) - rounded) >= 0.005 || t.date !== date) return false;
      return !t.time || Math.abs(timeToMin(t.time) - timeToMin(time)) <= 2;
    });
    if (autoDup) {
      const autoGeneric = /^(?:银行卡消费|银行卡入账|支付宝消费|支付宝收款|微信消费|微信收款|其他支出|其他收入|未命名支出|未命名收入)$/.test(String(autoDup.merchant || ''));
      if (autoGeneric && merchant && !genericMerchant.test(merchant) && !/^未命名/.test(merchant)) {
        autoDup.merchant = merchant;
        autoDup.category = category;
        autoDup.subcat = subcat;
        autoDup.note = (type === 'income' ? (refund ? '退款自动记账 · ' : '收款自动记账 · ') : '支付成功自动记账 · ') + appName;
        autoDup.rawText = rawText.slice(0, 600);
        try { saveTxns(); } catch (e) {}
      }
      return autoDup;
    }
    const dupT = txns.find((t) => {
      if (t.source !== 'access' || t.type !== type) return false;
      if (Math.abs((Number(t.createdAt) || 0) - Date.now()) >= 180000) return false;
      const sameAmount = Math.abs(t.amount - rounded) < 0.005;
      if (isDouyin) {
        // 抖音只和 3 分钟内的另一笔抖音记录合并（且金额必须相同）：不能把其它渠道的兜底记录
        // （如 1 分钟前支付宝 ¥8.00）按跨金额规则并到新一笔抖音 ¥7.80 上。
        const sameDouyin = /抖音/.test(String(t.note || '')) || t.merchant === '抖音商城';
        return sameAmount && sameDouyin;
      }
      if (sameAmount) return true;
      const tGeneric = genericMerchant.test(String(t.merchant || ''));
      const newGeneric = genericMerchant.test(merchant);
      // 跨金额合并只针对「已有是支付 App 的实付兜底（微信付款/支付宝付款/云闪付付款…）→ 新的是商家 App 的具体商户（淘宝闪购/店名）」：
      // 支付页的实付和淘宝收银台的合计可能是两个数（36.26 vs 30.30），但同一笔订单。
      // 同一购物 App 的兜底（淘宝付款 → 淘宝闪购）金额本就同源，只有金额相同才算同一笔，避免把两单相邻外卖并成一单。
      return payGeneric.test(String(t.merchant || '')) && !genericMerchant.test(merchant)
        && Math.abs(t.amount - rounded) <= Math.max(6, rounded * 0.2);
    });
    if (dupT) {
      if (genericMerchant.test(String(dupT.merchant || '')) && !genericMerchant.test(merchant)) {
        const keepPaymentAmount = payGeneric.test(String(dupT.merchant || ''));
        if (!keepPaymentAmount && Math.abs(dupT.amount - rounded) >= 0.005) {
          // 同 App 兜底 → 具体：金额没被支付 App 的实付兜着，换成新值（并同步账户余额）
          const oldAmt = dupT.amount;
          dupT.amount = rounded;
          if (dupT.accountId) {
            const a = accounts.find((x) => x.id === dupT.accountId);
            if (a) {
              const d = (type === 'income' ? rounded - oldAmt : oldAmt - rounded);
              a.balance = round2((Number(a.balance) || 0) + d);
            }
          }
        }
        dupT.merchant = merchant;
        dupT.category = category;
        dupT.subcat = subcat;
        dupT.note = (type === 'income' ? (refund ? '退款自动记账 · ' : '收款自动记账 · ') : '支付成功自动记账 · ') + appName;
        dupT.rawText = rawText.slice(0, 600);
        try { saveTxns(); saveAccounts(); } catch (e) {}
        return dupT;
      }
      return null;
    }
    const tx = {
      id: uid(), type, amount: rounded, category, subcat, merchant, date, time,
      note: (type === 'income' ? (refund ? '退款自动记账 · ' : '收款自动记账 · ') : '支付成功自动记账 · ') + appName,
      accountId: guessAccountId(appName, rawText),
      source: 'access', rawText: rawText.slice(0, 600), hash: h, createdAt: Date.now()
    };
    txns.unshift(tx);
    applyAccountDelta(tx, 1);
    seen.push(h); trimSeen(); saveSeen(); saveTxns(); saveAccounts();
    return tx;
  }
  function showAutoSavedTxn(tx) {
    if (!tx) return;
    currentMonth = tx.date.slice(0, 7);
    filter = 'all';
    $$('#filterSeg button').forEach((b) => b.classList.toggle('on', b.dataset.filter === 'all'));
    showPage('bill');
    renderAll();
    openTxnSheet(tx, null, { title: '已自动记账', autoSaved: true, source: 'access', rawText: tx.rawText });
  }
  function pullAccessPayment() {
    if (!hasAccessBridge() || accessBusy) return;
    accessBusy = true;
    try {
      let raw = '';
      try { raw = String(window.XiZhang.consumeAccessibility() || ''); } catch (e) { raw = ''; }
      if (!raw) return;
      let payload = null;
      try { payload = JSON.parse(raw); } catch (e) { payload = null; }
      if (!payload) return;
      if (!settings.autoAccess) { toast('自动记账已关闭，这笔没有记入'); return; }
      const tx = handleAccessPayload(payload);
      if (tx) {
        showAutoSavedTxn(tx);
        toast('已自动记好一笔：' + (tx.merchant || tx.category) + ' ' + fmtMoney(tx.amount), 3000);
      } else {
        toast('这笔好像已经记过了，没有重复记');
      }
    } catch (e) { console.warn('无障碍自动记账失败', e); }
    finally { accessBusy = false; }
  }

  /* ————— 粘贴/分享文本 ————— */
  function parsePaste() {
    const raw = $('#pasteText').value.trim();
    if (!raw) { toast('先贴一段支付文字'); return; }
    const p = P.parsePayment(raw, { now: new Date() });
    if (!p || p.amount == null || !(p.amount > 0)) { toast('没认出金额，检查一下文字'); return; }
    p.subcat = P.inferSubcat(p.type, p.category, p.merchant, raw);
    closeSheets();
    openTxnSheet(null, p, { source: 'text', rawText: raw, title: '确认账目' });
  }
  function pullShared() {
    if (!hasBridge() || typeof window.XiZhang.getPendingShare !== 'function') return;
    let payload = null;
    try { const raw = String(window.XiZhang.getPendingShare() || ''); if (raw) payload = JSON.parse(raw); } catch (e) {}
    if (payload && payload.text) {
      $('#pasteText').value = payload.text;
      openSheet('paste');
    } else if (payload && payload.images && payload.images.length) {
      toast('现在支持通知自动记账和文本识别；截图记账已去掉');
    }
  }

  /* ————— 设置 ————— */
  function openSettings() {
    const inp = $('#budgetInput');
    if (inp) inp.value = settings.monthlyBudget ? String(settings.monthlyBudget) : '';
    syncCardStyleSeg();
    updateAutoStatus();
    openSheet('settings');
  }
  function syncCardStyleSeg() {
    const seg = $('#cardStyleSeg');
    if (!seg) return;
    const v = cardStyleMode();
    seg.querySelectorAll('[data-card-style]').forEach((b) => b.classList.toggle('on', b.getAttribute('data-card-style') === v));
  }
  function grantNotify() {
    if (!hasBridge()) { toast('请把 App 装到手机上再开启'); return; }
    try { window.XiZhang.openNotificationAccess(); } catch (e) { toast('打不开设置，请手动到系统设置里找「通知使用权」→「汐账」'); }
  }
  function grantAccess() {
    if (!hasAccessBridge()) { toast('请把 App 装到手机上再开启'); return; }
    try {
      window.XiZhang.openAccessibilitySettings();
    } catch (e) {
      toast('打不开设置，请手动到系统设置 → 无障碍 → 已下载的应用 → 汐账');
    }
  }
  function exportBackup() {
    const data = { app: '汐账', version: '2.9.0', exportedAt: new Date().toISOString(), transactions: txns, accounts: accounts, settings: settings };
    const content = JSON.stringify(data, null, 2);
    const now = new Date();
    const name = '汐账备份-' + todayStr() + '-' + pad2(now.getHours()) + pad2(now.getMinutes()) + '.json';
    if (hasBridge() && typeof window.XiZhang.saveFile === 'function') {
      let msg = '';
      try { msg = window.XiZhang.saveFile(name, 'application/json', content); } catch (e) { msg = ''; }
      toast(msg || '已导出备份', 3000);
    } else {
      try {
        const blob = new Blob([content], { type: 'application/json' });
        const a = document.createElement('a'); a.href = URL.createObjectURL(blob); a.download = name; a.click();
        setTimeout(() => URL.revokeObjectURL(a.href), 2000);
        toast('已导出备份文件');
      } catch (e) { toast('导出失败'); }
    }
  }

  /* ————— 事件绑定 ————— */
  function bind() {
    $$('.tab').forEach((tab) => tab.addEventListener('click', () => showPage(tab.dataset.tab)));
    $('#btnSettings').addEventListener('click', openSettings);
    $('#btnSettings2').addEventListener('click', openSettings);
    const btnCardStyle = $('#btnCardStyle');
    if (btnCardStyle) btnCardStyle.addEventListener('click', () => { syncCardStyleSeg(); openSheet('appearance'); });
    $('#autoPill').addEventListener('click', () => {
      if (hasAccessBridge() && (!accessGranted() || !accessConnected())) grantAccess();
      else openSettings();
    });
    $('#prevMonth').addEventListener('click', () => {
      let [y, m] = currentMonth.split('-').map(Number);
      m--; if (m < 1) { m = 12; y--; }
      currentMonth = y + '-' + pad2(m); renderBill();
    });
    $('#nextMonth').addEventListener('click', () => {
      let [y, m] = currentMonth.split('-').map(Number);
      m++; if (m > 12) { m = 1; y++; }
      currentMonth = y + '-' + pad2(m); renderBill();
    });
    $('#filterSeg').addEventListener('click', (e) => {
      const b = e.target.closest('button[data-filter]'); if (!b) return;
      filter = b.dataset.filter;
      $$('#filterSeg button').forEach((x) => x.classList.toggle('on', x === b));
      renderBill();
    });
    $('#txList').addEventListener('click', (e) => {
      const row = e.target.closest('.tx-row'); if (!row) return;
      const t = txns.find((x) => x.id === row.dataset.id);
      if (t) openTxnSheet(t);
    });
    $('#acctList').addEventListener('click', (e) => {
      const row = e.target.closest('.acct-row'); if (!row) return;
      const a = accounts.find((x) => x.id === row.dataset.id);
      if (a) openAcctSheet(a);
    });
    $('#btnAdd').addEventListener('click', () => openTxnSheet(null));
    $('#btnAddAccount').addEventListener('click', () => openAcctSheet(null));
    $('#overlay').addEventListener('click', closeSheets);
    $$('[data-close]').forEach((btn) => btn.addEventListener('click', closeSheets));
    $('#txnSave').addEventListener('click', saveTxn);
    const txnAmountEl = $('#txnAmount');
    if (txnAmountEl) txnAmountEl.addEventListener('click', () => openCalcPad());
    const txnModeSeg = $('#txnModeSeg');
    if (txnModeSeg) txnModeSeg.addEventListener('click', (e) => {
      const b = e.target.closest('button[data-txn-mode]'); if (!b) return;
      setTxnMode(b.dataset.txnMode);
    });
    const receiptRowsEl = $('#receiptRows');
    if (receiptRowsEl) {
      receiptRowsEl.addEventListener('input', (e) => {
        const inp = e.target.closest('[data-rcpt-name]'); if (!inp) return;
        const row = receiptRows.find((r) => r.id === inp.getAttribute('data-rcpt-name'));
        if (row) row.name = inp.value;
      });
      receiptRowsEl.addEventListener('click', (e) => {
        const del = e.target.closest('.rcpt-del');
        if (del) {
          if (receiptRows.length <= 1) return;
          const rid = del.getAttribute('data-rcpt-del');
          receiptRows = receiptRows.filter((r) => r.id !== rid);
          if (activeReceiptId === rid) activeReceiptId = null;
          ensureReceiptRows();
          renderReceiptRows();
          syncCalcPad();
          return;
        }
        const amt = e.target.closest('.rcpt-amt');
        if (amt) openCalcPad(amt.getAttribute('data-rcpt-amt'));
      });
    }
    const btnAddReceiptItem = $('#btnAddReceiptItem');
    if (btnAddReceiptItem) btnAddReceiptItem.addEventListener('click', () => {
      const row = newReceiptRow();
      receiptRows.push(row);
      activeReceiptId = row.id;
      renderReceiptRows();
      openCalcPad(row.id);
    });
    const receiptSaveModeEl = $('#receiptSaveMode');
    if (receiptSaveModeEl) receiptSaveModeEl.addEventListener('click', (e) => {
      const b = e.target.closest('button[data-save-mode]'); if (!b) return;
      receiptSaveMode = b.dataset.saveMode === 'split' ? 'split' : 'merge';
      syncTxnModeUI();
    });
    const calcPadEl = $('#calcPad');
    if (calcPadEl) calcPadEl.addEventListener('click', (e) => {
      const b = e.target.closest('button[data-key]'); if (!b) return;
      pressCalcKey(b.getAttribute('data-key'));
    });
    const sheetTxnEl = $('#sheetTxn');
    if (sheetTxnEl) sheetTxnEl.addEventListener('focusin', (e) => {
      const t = e.target;
      if (!t || !/^(INPUT|TEXTAREA|SELECT)$/.test(t.tagName || '')) return;
      if (t.id === 'txnAmount' || (t.classList && t.classList.contains('rcpt-amt'))) return;
      if (calcOpen) closeCalcPad();
    });
    $('#acctSave').addEventListener('click', saveAcct);
    $('#txnTypeSeg').addEventListener('click', (e) => {
      const b = e.target.closest('button[data-type]'); if (!b) return;
      txnType = b.dataset.type === 'income' ? 'income' : (b.dataset.type === 'transfer' ? 'transfer' : 'expense');
      txnCat = txnType === 'transfer' ? '转账' : (txnType === 'income' ? '其他收入' : '餐饮');
      txnSubcat = '';
      syncTxnTypeFields();
      renderTxnCats();
      renderTxnSubcats();
      renderTxnAccounts();
      renderTxnToAccounts();
    });
    $('#txnCats').addEventListener('click', (e) => {
      const b = e.target.closest('button[data-cat]'); if (!b) return;
      const prev = txnCat;
      txnCat = b.dataset.cat;
      renderTxnCats();
      if (txnCat !== prev) {
        // 换大类：按商户/原文重新认子分类（认不出就清空，让用户自己点）
        txnSubcat = P.inferSubcat(txnType, txnCat, (($('#txnMerchant') || {}).value || ''), pendingRaw) || '';
      }
      renderTxnSubcats();
    });
    const txnSubcatsEl = $('#txnSubcats');
    if (txnSubcatsEl) txnSubcatsEl.addEventListener('click', (e) => {
      const b = e.target.closest('button[data-subcat]'); if (!b) return;
      const v = b.dataset.subcat;
      txnSubcat = txnSubcat === v ? '' : v;   // 再点一次取消
      renderTxnSubcats();
    });
    const txnSubcatInput = $('#txnSubcat');
    if (txnSubcatInput) txnSubcatInput.addEventListener('input', () => {
      txnSubcat = txnSubcatInput.value.trim().slice(0, 24);
      $$('#txnSubcats .chip').forEach((c) => c.classList.toggle('on', c.dataset.subcat === txnSubcat));
    });
    const txnAccountsEl = $('#txnAccounts');
    if (txnAccountsEl) txnAccountsEl.addEventListener('click', (e) => {
      const b = e.target.closest('button[data-txn-acct]'); if (!b) return;
      txnAccountId = b.dataset.txnAcct || '';
      renderTxnAccounts();
    });
    const txnToEl = $('#txnToAccounts');
    if (txnToEl) txnToEl.addEventListener('click', (e) => {
      const b = e.target.closest('button[data-txn-to]'); if (!b) return;
      txnToId = b.dataset.txnTo || '';
      renderTxnToAccounts();
    });
    $('#acctTypes').addEventListener('click', (e) => {
      const b = e.target.closest('button[data-acct-type]'); if (!b) return;
      acctType = b.dataset.acctType; renderAcctTypes(); renderAcctPreview();
    });
    ['#acctName', '#acctBalance', '#acctNote'].forEach((sel) => {
      const el = $(sel);
      if (el) el.addEventListener('input', renderAcctPreview);
    });
    const calPrev = $('#calPrev'), calNext = $('#calNext'), calToday = $('#calToday');
    if (calPrev) calPrev.addEventListener('click', () => { calMonth = shiftMonth(calMonth, -1); calSel = ''; renderCal(); });
    if (calNext) calNext.addEventListener('click', () => { calMonth = shiftMonth(calMonth, 1); calSel = ''; renderCal(); });
    if (calToday) calToday.addEventListener('click', () => { calMonth = monthKey(); calSel = todayStr(); renderCal(); });
    const calGrid = $('#calGrid');
    if (calGrid) calGrid.addEventListener('click', (e) => {
      const b = e.target.closest('.cal-day'); if (!b || !b.dataset.day) return;
      const pool = $('#calPool');
      if (pool) {
        const rect = pool.getBoundingClientRect();
        const rip = document.createElement('span');
        rip.className = 'cal-ripple';
        rip.style.left = (e.clientX - rect.left) + 'px';
        rip.style.top = (e.clientY - rect.top) + 'px';
        pool.appendChild(rip);
        setTimeout(() => rip.remove(), 720);
      }
      if (b.dataset.day !== calSel) { calSel = b.dataset.day; renderCal(); }
    });
    const calDayList = $('#calDayList');
    if (calDayList) calDayList.addEventListener('click', (e) => {
      const row = e.target.closest('.day-row'); if (!row) return;
      const t = txns.find((x) => x.id === row.dataset.id);
      if (t) openTxnSheet(t);
    });
    const repPrev = $('#repPrev'), repNext = $('#repNext');
    if (repPrev) repPrev.addEventListener('click', () => { reportMonth = shiftMonth(reportMonth, -1); renderReport(); });
    if (repNext) repNext.addEventListener('click', () => { reportMonth = shiftMonth(reportMonth, 1); renderReport(); });
    const repBudgetBtn = $('#repBudgetBtn');
    if (repBudgetBtn) repBudgetBtn.addEventListener('click', () => {
      openSettings();
      setTimeout(() => { try { $('#budgetInput').focus(); } catch (e) {} }, 350);
    });
    const budgetInput = $('#budgetInput');
    if (budgetInput) budgetInput.addEventListener('change', () => {
      const raw = budgetInput.value.trim();
      if (raw === '') { settings.monthlyBudget = 0; }
      else {
        const v = parseAmount(raw);
        if (!isFinite(v) || v < 0) { toast('预算填个数字，比如 3000'); budgetInput.value = settings.monthlyBudget ? String(settings.monthlyBudget) : ''; return; }
        settings.monthlyBudget = v > 0 ? round2(v) : 0;
      }
      saveSettings(); renderReport();
      toast(settings.monthlyBudget ? ('月预算已设为 ' + fmtMoney(settings.monthlyBudget)) : '已取消月预算');
    });
    $('#btnDeleteTxn').addEventListener('click', () => {
      if (!editingTxnId) return;
      const t = txns.find((x) => x.id === editingTxnId);
      if (t) { applyAccountDelta(t, -1); saveAccounts(); }
      txns = txns.filter((x) => x.id !== editingTxnId);
      saveTxns(); closeSheets(); renderAll(); toast('已删除');
    });
    $('#btnDeleteAcct').addEventListener('click', () => {
      if (!editingAcctId) return;
      accounts = accounts.filter((x) => x.id !== editingAcctId);
      let touched = false;
      txns.forEach((t) => {
        if (t.accountId === editingAcctId) { t.accountId = ''; touched = true; }
        if (t.toAccountId === editingAcctId) { t.toAccountId = ''; touched = true; }
      });
      if (touched) saveTxns();
      saveAccounts(); closeSheets(); renderAll(); toast('已删除账户');
    });
    $('#btnFromText').addEventListener('click', () => { closeSheets(); $('#pasteText').value = ''; openSheet('paste'); setTimeout(() => { try { $('#pasteText').focus(); } catch (e) {} }, 300); });
    $('#pasteParse').addEventListener('click', parsePaste);
    const btnGrantAccess = $('#btnGrantAccess');
    if (btnGrantAccess) btnGrantAccess.addEventListener('click', grantAccess);
    const btnGrantNotify = $('#btnGrantNotify');
    if (btnGrantNotify) btnGrantNotify.addEventListener('click', grantNotify);
    const accessToggle = $('#accessToggle');
    if (accessToggle) accessToggle.addEventListener('change', (e) => {
      settings.autoAccess = !!e.target.checked; saveSettings(); syncAutoAccessSetting(); updateAutoStatus();
      toast(settings.autoAccess ? '自动记账已打开' : '自动记账已关闭');
      if (settings.autoAccess && hasAccessBridge() && !accessGranted()) grantAccess();
    });
    $('#btnExport').addEventListener('click', exportBackup);
    const cardStyleSeg = $('#cardStyleSeg');
    if (cardStyleSeg) cardStyleSeg.addEventListener('click', (e) => {
      const btn = e.target.closest('[data-card-style]');
      if (!btn) return;
      const v = btn.getAttribute('data-card-style');
      if (settings.cardStyle === v) return;
      settings.cardStyle = v;
      saveSettings();
      syncCardStyleSeg();
      renderAssets();
      toast(v === 'text' ? '卡面已换成纯文字版' : '卡面已换成鲸鱼娘版');
    });
    const btnAppInfo = $('#btnAppInfo');
    if (btnAppInfo) btnAppInfo.addEventListener('click', () => {
      try { if (window.XiZhang && window.XiZhang.openAppDetails) window.XiZhang.openAppDetails(); } catch (e) {}
    });
    const btnAccessLog = $('#btnAccessLog');
    if (btnAccessLog) btnAccessLog.addEventListener('click', () => {
      const pre = $('#a11yLogText');
      if (!pre) return;
      let logText = '';
      try { logText = (window.XiZhang && window.XiZhang.getAccessLog) ? String(window.XiZhang.getAccessLog() || '') : ''; } catch (e) {}
      pre.textContent = logText.trim() || '还没有日志：先开启无障碍，去付款一次再回来看。';
      pre.hidden = false;
      try { pre.scrollTop = pre.scrollHeight; } catch (e) {}
    });

    // 左右滑动切换账单/资产
    const pages = $('#pages');
    pages.addEventListener('touchstart', (e) => {
      if (e.touches.length !== 1) return;
      const tag = (e.target.tagName || '').toLowerCase();
      if (tag === 'input' || tag === 'textarea' || tag === 'button') { touchStart = null; return; }
      touchStart = { x: e.touches[0].clientX, y: e.touches[0].clientY, t: Date.now() };
    }, { passive: true });
    pages.addEventListener('touchend', (e) => {
      if (!touchStart || !e.changedTouches || !e.changedTouches.length) { touchStart = null; return; }
      const dx = e.changedTouches[0].clientX - touchStart.x;
      const dy = e.changedTouches[0].clientY - touchStart.y;
      const dt = Date.now() - touchStart.t;
      touchStart = null;
      if (dt < 600 && Math.abs(dx) > 60 && Math.abs(dx) > Math.abs(dy) * 1.25) {
        const ni = TAB_ORDER.indexOf(currentPage) + (dx < 0 ? 1 : -1);
        if (ni >= 0 && ni < TAB_ORDER.length) showPage(TAB_ORDER[ni]);
      }
    }, { passive: true });
  }

  window.onAndroidBack = function () {
    if (activeSheet === 'txn' && calcOpen) { closeCalcPad(); return true; }
    if (activeSheet) { closeSheets(); return true; }
    if (currentPage !== 'bill') { showPage('bill'); return true; }
    return false;
  };
  window.onSharedContent = function () { pullShared(); };
  window.onAccessibilityPayment = function () { pullAccessPayment(); };

  function init() {
    bind();
    renderAll();
    pullShared();
    if (hasBridge()) {
      syncAutoAccessSetting();
      setInterval(pullAccessPayment, 2000);
      setInterval(pullNotifications, 1500);
      setInterval(updateAutoStatus, 2500);
      document.addEventListener('visibilitychange', () => {
        if (!document.hidden) { updateAutoStatus(); pullShared(); pullNotifications(); pullAccessPayment(); }
      });
      pullNotifications();
      pullAccessPayment();
    }
  }
  if (document.readyState === 'loading') document.addEventListener('DOMContentLoaded', init);
  else init();
})();
