/* ==========================================================================
   CoinQuest — Personal Finance Studio
   100% Client-Side Private Storage · Interactive Cross-Filtering · 4 Themes
   ========================================================================== */

(() => {
  'use strict';

  const STORAGE_DATA_KEY = 'coinquest_data_v1';
  const STORAGE_THEME_KEY = 'coinquest_theme_v1';
  const STORAGE_SYNC_KEY = 'coinquest_sync_v1';
  const IDB_NAME = 'coinquest-durable-db';
  const IDB_STORE = 'kv';
  const USER_CACHE_NAME = 'coinquest-user-state';
  const USER_CACHE_KEY = './__coinquest_state.json';

  const NON_EXPENSE_CATS = new Set(['Income', 'Internal Transfer', 'Transfer']);
  const NET_EXCLUDED_CATS = new Set(['Income', 'Internal Transfer']);

  // Theme configurations (palettes, flavor labels, iOS status bar colors)
  const THEMES = {
    ghibli: {
      emblem: '🌿',
      title: 'CoinQuest',
      emptyArt: '🍃🏡✨',
      metaColor: '#4f7752',
      lineColor: '#4f7752',
      areaTop: 'rgba(79, 119, 82, 0.34)',
      areaBottom: 'rgba(79, 119, 82, 0.02)',
      palette: ['#4f7752', '#d46a4c', '#e5b24c', '#5a93a6', '#a45b74', '#8a7ea6', '#7ba05b', '#c68b59', '#4a6fa5', '#b56576'],
      labels: {
        income: 'Harvest Income',
        expense: 'Journey Spend',
        net: 'Net Spend',
        donutTitle: 'Meadow Category Map',
        dailyTitle: 'Daily Spend Breeze',
        txTitle: 'Field Receipt Ledger',
        budgetTitle: 'Monthly Harvest Budgets',
        cardsTitle: 'Pouches & Payment Cards',
        cashflowTitle: 'Gross → Net Spend Bridge',
      },
    },
    pixel: {
      emblem: '👾',
      title: 'COINQUEST 16-BIT',
      emptyArt: '⚔️🪙📜',
      metaColor: '#151226',
      lineColor: '#ffd166',
      areaTop: 'rgba(255, 209, 102, 0.35)',
      areaBottom: 'rgba(255, 209, 102, 0.03)',
      palette: ['#ff5c77', '#38e8ff', '#ffd166', '#4ade80', '#c084fc', '#ff9f43', '#60a5fa', '#f472b6', '#a3e635', '#2dd4bf'],
      labels: {
        income: 'GOLD EARNED',
        expense: 'GOLD SPENT',
        net: 'NET QUEST COST',
        donutTitle: 'LOOT CLASS BREAKDOWN',
        dailyTitle: 'DAILY DAMAGE LOG',
        txTitle: 'QUEST RECEIPT LOG',
        budgetTitle: 'BUDGET HP GAUGES',
        cardsTitle: 'EQUIPPED CARDS & GEAR',
        cashflowTitle: 'DAMAGE MITIGATION (NET)',
      },
    },
    anime: {
      emblem: '⚡',
      title: 'COINQUEST!!',
      emptyArt: '⚡🌸💥',
      metaColor: '#ff3d7f',
      lineColor: '#ff3d7f',
      areaTop: 'rgba(255, 61, 127, 0.30)',
      areaBottom: 'rgba(0, 180, 216, 0.04)',
      palette: ['#ff3d7f', '#00b4d8', '#ffb703', '#7b2cbf', '#ff6b35', '#06d6a0', '#3a86ff', '#fb5607', '#8338ec', '#ef476f'],
      labels: {
        income: 'INCOME POWER',
        expense: 'GROSS SPEND',
        net: 'TRUE NET COST',
        donutTitle: 'CATEGORY IMPACT!!',
        dailyTitle: 'DAILY SPEND SPIKES',
        txTitle: 'ACTION RECEIPT FEED',
        budgetTitle: 'BUDGET POWER METERS',
        cardsTitle: 'PAYMENT LOADOUT',
        cashflowTitle: 'GROSS → NET COMBO',
      },
    },
    studio: {
      emblem: '📐',
      title: 'Finance Studio',
      emptyArt: '📊📒✨',
      metaColor: '#f2efe9',
      lineColor: '#7a5844',
      areaTop: 'rgba(122, 88, 68, 0.25)',
      areaBottom: 'rgba(122, 88, 68, 0.02)',
      palette: ['#7a5844', '#b59eb8', '#f2da63', '#49c5db', '#f26a6a', '#c94c76', '#1f62b5', '#6b7280', '#a3b86c', '#e07a5f'],
      labels: {
        income: 'Income Amount',
        expense: 'Expense Amount',
        net: 'Net Expense',
        donutTitle: 'Expenses by Category',
        dailyTitle: 'Daily Expense Amount',
        txTitle: 'Transaction Detail',
        budgetTitle: 'Budgets vs. Actual',
        cardsTitle: 'Cards & Payment Methods',
        cashflowTitle: 'Gross → Net Expense Bridge',
      },
    },
  };

  // App State
  const state = {
    theme: (() => { try { return localStorage.getItem(STORAGE_THEME_KEY) || 'ghibli'; } catch { return 'ghibli'; } })(),
    data: null, // { source, exportedAt, transactions: [], budgets: [] }
    selectedMonth: null, // 'YYYY-MM' or 'ALL' (null auto-selects Dec 2026 / latest)
    activeView: 'all', // 'all' | 'core' | 'budgets' | 'cards' | 'cashflow'
    dailyMode: 'area', // 'area' | 'bar'
    cardMode: 'account', // 'account' | 'method'
    useBudgetRules: true,
    txScope: 'expenses', // 'expenses' | 'all' | 'credits' | 'transfers'
    txSort: 'amount-desc',
    txSearch: '',
    txPage: 1,
    txPageSize: 15,
    txShowAll: false,
    filters: {
      category: null,
      date: null,
      account: null,
      method: null,
    },
    drilldownOpen: false,
    syncConfig: loadSyncConfig(),
  };

  // =========================================================================
  // Helpers & Parsers
  // =========================================================================
  const $ = (sel) => document.querySelector(sel);
  const $$ = (sel) => Array.from(document.querySelectorAll(sel));

  function safeLSGet(key) {
    try { return localStorage.getItem(key); } catch { return null; }
  }
  function safeLSSet(key, val) {
    try { localStorage.setItem(key, val); } catch {}
  }
  function safeLSRemove(key) {
    try { localStorage.removeItem(key); } catch {}
  }

  // Durable IndexedDB helpers (survives iOS PWA force-swipe much better than localStorage)
  function openIDB() {
    return new Promise((resolve, reject) => {
      if (typeof indexedDB === 'undefined') return reject(new Error('No IDB'));
      const req = indexedDB.open(IDB_NAME, 1);
      req.onupgradeneeded = () => {
        const db = req.result;
        if (!db.objectStoreNames.contains(IDB_STORE)) {
          db.createObjectStore(IDB_STORE);
        }
      };
      req.onsuccess = () => resolve(req.result);
      req.onerror = () => reject(req.error);
    });
  }

  async function idbSet(key, val) {
    try {
      const db = await openIDB();
      await new Promise((resolve, reject) => {
        const tx = db.transaction(IDB_STORE, 'readwrite');
        tx.objectStore(IDB_STORE).put(val, key);
        tx.oncomplete = resolve;
        tx.onerror = () => reject(tx.error);
      });
    } catch {}
  }

  async function idbGet(key) {
    try {
      const db = await openIDB();
      return await new Promise((resolve, reject) => {
        const tx = db.transaction(IDB_STORE, 'readonly');
        const req = tx.objectStore(IDB_STORE).get(key);
        req.onsuccess = () => resolve(req.result ?? null);
        req.onerror = () => reject(req.error);
      });
    } catch {
      return null;
    }
  }

  async function idbDel(key) {
    try {
      const db = await openIDB();
      await new Promise((resolve, reject) => {
        const tx = db.transaction(IDB_STORE, 'readwrite');
        tx.objectStore(IDB_STORE).delete(key);
        tx.oncomplete = resolve;
        tx.onerror = () => reject(tx.error);
      });
    } catch {}
  }

  // Secondary durable mirror in Cache API (survives iOS WebClip quirks)
  async function saveStateCacheMirror() {
    try {
      if (typeof caches === 'undefined') return;
      const cache = await caches.open(USER_CACHE_NAME);
      const snapshot = {
        theme: state.theme,
        syncConfig: state.syncConfig || {},
        data: state.data || null,
      };
      const res = new Response(JSON.stringify(snapshot), {
        headers: { 'Content-Type': 'application/json' },
      });
      await cache.put(USER_CACHE_KEY, res);
    } catch {}
  }

  async function loadStateCacheMirror() {
    try {
      if (typeof caches === 'undefined') return null;
      const cache = await caches.open(USER_CACHE_NAME);
      const res = await cache.match(USER_CACHE_KEY);
      if (!res) return null;
      return await res.json();
    } catch {
      return null;
    }
  }

  function loadSyncConfig() {
    try {
      return JSON.parse(safeLSGet(STORAGE_SYNC_KEY) || '{}');
    } catch {
      return {};
    }
  }

  function saveSyncConfig(cfg) {
    state.syncConfig = cfg || {};
    safeLSSet(STORAGE_SYNC_KEY, JSON.stringify(state.syncConfig));
    idbSet(STORAGE_SYNC_KEY, state.syncConfig);
    saveStateCacheMirror();
    updateQuickSyncButton();
  }

  function loadStoredData() {
    try {
      const raw = safeLSGet(STORAGE_DATA_KEY);
      if (!raw) return null;
      const parsed = JSON.parse(raw);
      if (parsed && Array.isArray(parsed.transactions)) return parsed;
    } catch {
      return null;
    }
    return null;
  }

  function saveStoredData(bundle) {
    state.data = normalizeBundle(bundle);
    safeLSSet(STORAGE_DATA_KEY, JSON.stringify(state.data));
    idbSet(STORAGE_DATA_KEY, state.data);
    saveStateCacheMirror();
  }

  async function hydrateDurableStorage() {
    let restoredSomething = false;

    // 1. Try IndexedDB first if localStorage is missing syncConfig or data
    const [idbTheme, idbSync, idbData] = await Promise.all([
      idbGet(STORAGE_THEME_KEY),
      idbGet(STORAGE_SYNC_KEY),
      idbGet(STORAGE_DATA_KEY),
    ]);

    let mirror = null;
    if (!state.data && !idbData) {
      mirror = await loadStateCacheMirror();
    } else if (!state.syncConfig?.url && !idbSync?.url) {
      mirror = await loadStateCacheMirror();
    }

    const bestTheme = safeLSGet(STORAGE_THEME_KEY) || idbTheme || mirror?.theme;
    if (bestTheme && bestTheme !== state.theme && THEMES[bestTheme]) {
      state.theme = bestTheme;
      safeLSSet(STORAGE_THEME_KEY, bestTheme);
      restoredSomething = true;
    }

    if (!state.syncConfig?.url) {
      const recoveredSync = (idbSync && idbSync.url) ? idbSync : (mirror?.syncConfig?.url ? mirror.syncConfig : null);
      if (recoveredSync) {
        state.syncConfig = recoveredSync;
        safeLSSet(STORAGE_SYNC_KEY, JSON.stringify(recoveredSync));
        restoredSomething = true;
      }
    }

    if (!state.data) {
      const recoveredData = (idbData && Array.isArray(idbData.transactions))
        ? idbData
        : (mirror?.data && Array.isArray(mirror.data.transactions) ? mirror.data : null);
      if (recoveredData) {
        state.data = normalizeBundle(recoveredData);
        safeLSSet(STORAGE_DATA_KEY, JSON.stringify(state.data));
        restoredSomething = true;
      }
    }

    // Backfill durable stores if data only existed in localStorage
    if (state.syncConfig?.url && !idbSync?.url) {
      idbSet(STORAGE_SYNC_KEY, state.syncConfig);
      saveStateCacheMirror();
    }
    if (state.data && !idbData) {
      idbSet(STORAGE_DATA_KEY, state.data);
      saveStateCacheMirror();
    }

    return restoredSomething;
  }

  function escapeHtml(str) {
    return String(str ?? '')
      .replace(/&/g, '&amp;')
      .replace(/</g, '&lt;')
      .replace(/>/g, '&gt;')
      .replace(/"/g, '&quot;')
      .replace(/'/g, '&#39;');
  }

  function fmtHKD(val, signed = false) {
    const num = Number(val) || 0;
    const abs = Math.abs(num).toLocaleString('en-HK', {
      minimumFractionDigits: 2,
      maximumFractionDigits: 2,
    });
    if (signed) {
      return `${num >= 0 ? '+' : '-'}HK$${abs}`;
    }
    return `${num < 0 ? '-' : ''}HK$${abs}`;
  }

  function fmtShortHKD(val) {
    const abs = Math.abs(Number(val) || 0);
    if (abs >= 1000) return `$${(abs / 1000).toFixed(1)}k`;
    return `$${Math.round(abs)}`;
  }

  function fmtMonthLabel(ym) {
    if (ym === 'ALL') return 'All Time';
    const [y, m] = ym.split('-').map(Number);
    if (!y || !m) return ym;
    const d = new Date(y, m - 1, 1);
    return d.toLocaleDateString('en-US', { month: 'short', year: 'numeric' });
  }

  function fmtDayLabel(isoDate) {
    const parts = isoDate.split('-').map(Number);
    if (parts.length !== 3) return isoDate;
    const d = new Date(parts[0], parts[1] - 1, parts[2]);
    return d.toLocaleDateString('en-GB', { day: 'numeric', month: 'short' });
  }

  function fmtFullDate(isoDate) {
    const parts = isoDate.split('-').map(Number);
    if (parts.length !== 3) return isoDate;
    const d = new Date(parts[0], parts[1] - 1, parts[2]);
    return d.toLocaleDateString('en-GB', { weekday: 'short', day: 'numeric', month: 'short', year: 'numeric' });
  }

  function normalizeCategory(raw) {
    const trimmed = String(raw || '').trim();
    if (!trimmed) return 'Other';
    const lower = trimmed.toLowerCase();
    const map = {
      'food & dining': 'Food & Dining',
      'transport': 'Transport',
      'groceries': 'Groceries',
      'shopping': 'Shopping',
      'recreation': 'Recreation',
      'subscriptions & bills': 'Subscriptions & Bills',
      'snack': 'Snack',
      'snacks': 'Snack',
      'other': 'Other',
      'others': 'Other',
      'income': 'Income',
      'transfer': 'Transfer',
      'internal transfer': 'Internal Transfer',
    };
    return map[lower] || trimmed;
  }

  function normalizeAccount(raw) {
    const t = String(raw || '').trim();
    if (!t) return 'Unknown';
    if (t.toLowerCase() === 'mox') return 'Mox';
    if (t.toLowerCase() === 'sc pay') return 'Standard Chartered';
    return t;
  }

  function parseAmount(raw) {
    if (typeof raw === 'number') return Number.isFinite(raw) ? raw : 0;
    const cleaned = String(raw || '')
      .replace(/,/g, '')
      .replace(/HK\$/gi, '')
      .replace(/HK/gi, '')
      .replace(/\$/g, '')
      .trim();
    const n = parseFloat(cleaned);
    return Number.isFinite(n) ? n : 0;
  }

  function parseDateISO(raw) {
    const s = String(raw || '').trim();
    if (!s) return '';
    // Already YYYY-MM-DD
    if (/^\d{4}-\d{2}-\d{2}/.test(s)) return s.slice(0, 10);
    // YYYY/MM/DD
    const ymd = s.match(/^(\d{4})\/(\d{1,2})\/(\d{1,2})/);
    if (ymd) return `${ymd[1]}-${ymd[2].padStart(2, '0')}-${ymd[3].padStart(2, '0')}`;
    // DD/MM/YYYY
    const dmy = s.match(/^(\d{1,2})\/(\d{1,2})\/(\d{4})/);
    if (dmy) return `${dmy[3]}-${dmy[2].padStart(2, '0')}-${dmy[1].padStart(2, '0')}`;
    // Excel/Sheets serial date
    if (/^\d{5}$/.test(s)) {
      const serial = Number(s);
      const dt = new Date(Date.UTC(1899, 11, 30) + serial * 86400000);
      return dt.toISOString().slice(0, 10);
    }
    const parsed = new Date(s);
    if (!Number.isNaN(parsed.getTime())) {
      return parsed.toISOString().slice(0, 10);
    }
    return s;
  }

  function normalizeBundle(bundle) {
    const txs = (bundle.transactions || [])
      .map((t, i) => {
        const date = parseDateISO(t.date || t.Date);
        if (!date) return null;
        return {
          id: t.id ?? i + 1,
          date,
          month: date.slice(0, 7),
          vendor: String(t.vendor ?? t.Vendor ?? '').trim() || 'Unknown Vendor',
          paymentType: String(t.paymentType ?? t['Payment Type'] ?? '').trim() || 'Other',
          account: normalizeAccount(t.account ?? t['Card / Account Used']),
          category: normalizeCategory(t.category ?? t.Category),
          amount: parseAmount(t.amount ?? t['Total Amount (HKD)']),
          foreignCurrency: String(t.foreignCurrency ?? t['Foreign Currency Amount'] ?? '').trim(),
          itemsSummary: String(t.itemsSummary ?? t['Items Summary'] ?? '').trim(),
          sourceLink: String(t.sourceLink ?? t['Source / Link'] ?? '').trim(),
        };
      })
      .filter(Boolean);

    const budgets = (bundle.budgets || [])
      .map((b) => {
        const monthRaw = String(b.month ?? b.Month ?? '').trim();
        const cat = normalizeCategory(b.category ?? b.Category);
        const budget = parseAmount(b.budget ?? b['Budget (HKD)']);
        if (!monthRaw || !cat || !budget) return null;
        const month = /^\d{4}-\d{2}/.test(monthRaw) ? monthRaw.slice(0, 7) : parseDateISO(monthRaw).slice(0, 7);
        return {
          month,
          category: cat,
          group: String(b.group ?? b['Category Group'] ?? '').trim(),
          expenseType: String(b.expenseType ?? b['Expense Type'] ?? '').trim(),
          budget,
        };
      })
      .filter(Boolean);

    return {
      version: 1,
      source: bundle.source || 'Imported Sheet',
      exportedAt: bundle.exportedAt || new Date().toISOString(),
      transactions: txs,
      budgets,
    };
  }

  // RFC 4180 CSV parser
  function parseCSV(text) {
    const rows = [];
    let row = [];
    let field = '';
    let inQuotes = false;
    const s = text.replace(/^\uFEFF/, '');

    for (let i = 0; i < s.length; i++) {
      const ch = s[i];
      if (inQuotes) {
        if (ch === '"' && s[i + 1] === '"') {
          field += '"';
          i++;
        } else if (ch === '"') {
          inQuotes = false;
        } else {
          field += ch;
        }
      } else {
        if (ch === '"') {
          inQuotes = true;
        } else if (ch === ',') {
          row.push(field);
          field = '';
        } else if (ch === '\r') {
          if (s[i + 1] === '\n') i++;
          row.push(field);
          rows.push(row);
          row = [];
          field = '';
        } else if (ch === '\n') {
          row.push(field);
          rows.push(row);
          row = [];
          field = '';
        } else {
          field += ch;
        }
      }
    }
    if (field.length > 0 || row.length > 0) {
      row.push(field);
      rows.push(row);
    }
    if (rows.length < 2) return [];
    const headers = rows[0].map((h) => h.trim());
    return rows.slice(1).map((r) => {
      const obj = {};
      headers.forEach((h, idx) => {
        obj[h] = r[idx] ?? '';
      });
      return obj;
    });
  }

  function showToast(msg) {
    const el = $('#toast');
    el.textContent = msg;
    el.classList.remove('hidden');
    clearTimeout(showToast._t);
    showToast._t = setTimeout(() => el.classList.add('hidden'), 3200);
  }

  // =========================================================================
  // Theme Engine
  // =========================================================================
  function applyTheme(themeKey) {
    if (!THEMES[themeKey]) themeKey = 'ghibli';
    state.theme = themeKey;
    safeLSSet(STORAGE_THEME_KEY, themeKey);
    idbSet(STORAGE_THEME_KEY, themeKey);
    saveStateCacheMirror();
    document.documentElement.setAttribute('data-theme', themeKey);

    const cfg = THEMES[themeKey];
    $('#brand-emblem').textContent = cfg.emblem;
    $('#brand-title').textContent = cfg.title;
    $('#empty-art').textContent = cfg.emptyArt;
    const meta = $('#meta-theme-color');
    if (meta) meta.setAttribute('content', cfg.metaColor);

    // Update theme buttons
    $$('[data-theme-pick]').forEach((btn) => {
      btn.classList.toggle('active', btn.dataset.themePick === themeKey);
    });

    // Update playful theme-specific labels
    $$('[data-label-key]').forEach((el) => {
      const k = el.dataset.labelKey;
      if (cfg.labels[k]) el.textContent = cfg.labels[k];
    });

    if (state.data) renderDashboard();
  }

  function getCategoryColor(cat, allCats) {
    const palette = THEMES[state.theme].palette;
    const idx = allCats.indexOf(cat);
    if (idx >= 0) return palette[idx % palette.length];
    let hash = 0;
    for (let i = 0; i < cat.length; i++) hash = (hash * 31 + cat.charCodeAt(i)) >>> 0;
    return palette[hash % palette.length];
  }

  // =========================================================================
  // Metrics & Filtering Engine (Verified exact to My_Finance_Tracker)
  // =========================================================================
  function getAvailableMonths() {
    if (!state.data) return [];
    const set = new Set(state.data.transactions.map((t) => t.month));
    return Array.from(set).sort().reverse();
  }

  function getPreviousMonth(ym) {
    if (!ym || ym === 'ALL') return null;
    const months = getAvailableMonths(); // descending
    const idx = months.indexOf(ym);
    return idx >= 0 && idx + 1 < months.length ? months[idx + 1] : null;
  }

  function getMonthTransactions(ym) {
    if (!state.data) return [];
    if (ym === 'ALL') return state.data.transactions;
    return state.data.transactions.filter((t) => t.month === ym);
  }

  function applyCrossFilters(txs, { ignoreDate = false, ignoreCategory = false, ignoreAccount = false, ignoreMethod = false } = {}) {
    return txs.filter((t) => {
      if (!ignoreCategory && state.filters.category && t.category !== state.filters.category) return false;
      if (!ignoreDate && state.filters.date && t.date !== state.filters.date) return false;
      if (!ignoreAccount && state.filters.account && t.account !== state.filters.account) return false;
      if (!ignoreMethod && state.filters.method && t.paymentType !== state.filters.method) return false;
      return true;
    });
  }

  function computeMetrics(txs) {
    let income = 0;
    let incomeCount = 0;
    let grossExpense = 0;
    let expenseCount = 0;
    let netSum = 0;
    let categoryCredits = 0;
    let transferIn = 0;
    let transferOut = 0;

    for (const t of txs) {
      if (t.category === 'Income' && t.amount > 0) {
        income += t.amount;
        incomeCount++;
      }
      if (!NON_EXPENSE_CATS.has(t.category)) {
        if (t.amount < 0) {
          grossExpense += Math.abs(t.amount);
          expenseCount++;
        } else if (t.amount > 0) {
          categoryCredits += t.amount;
        }
      }
      if (t.category === 'Transfer') {
        if (t.amount > 0) transferIn += t.amount;
        else if (t.amount < 0) transferOut += Math.abs(t.amount);
      }
      if (!NET_EXCLUDED_CATS.has(t.category)) {
        netSum += t.amount;
      }
    }

    const netExpense = -netSum;
    return {
      income,
      incomeCount,
      grossExpense,
      expenseCount,
      netExpense,
      categoryCredits,
      transferIn,
      transferOut,
      netTransferOffset: transferIn - transferOut,
    };
  }

  function hasActiveFilters() {
    const f = state.filters;
    return Boolean(f.category || f.date || f.account || f.method);
  }

  // Exact replica of Budgets tab formulas (with toggle to raw gross spend)
  function computeBudgetSpent(monthTxs, category, useRules) {
    const catRows = monthTxs.filter((t) => t.category === category);
    if (!useRules) {
      return catRows.filter((t) => t.amount < 0).reduce((s, t) => s + Math.abs(t.amount), 0);
    }
    const domestic = catRows.filter((t) => !t.foreignCurrency);
    if (category === 'Transport') {
      const nonUberPasmo = domestic
        .filter((t) => !/uber/i.test(t.vendor) && !/pasmo/i.test(t.vendor))
        .reduce((s, t) => s + t.amount, 0);
      const uberNet = domestic
        .filter((t) => /uber/i.test(t.vendor))
        .reduce((s, t) => s + t.amount, 0);
      const uberAfterAllowance = Math.max(0, Math.abs(uberNet) - 500);
      return Math.abs(nonUberPasmo) + uberAfterAllowance;
    }
    const netSum = domestic.reduce((s, t) => s + t.amount, 0);
    return Math.abs(netSum);
  }

  // =========================================================================
  // Rendering
  // =========================================================================
  function renderApp() {
    updateQuickSyncButton();
    if (!state.data || !state.data.transactions.length) {
      $('#empty-state').classList.remove('hidden');
      $('#dashboard-root').classList.add('hidden');
      $('#month-pills').innerHTML = '';
      $('#dataset-status').textContent = 'No data loaded · Private local mode';
      return;
    }

    $('#empty-state').classList.add('hidden');
    $('#dashboard-root').classList.remove('hidden');

    const months = getAvailableMonths();
    if (!state.selectedMonth || (state.selectedMonth !== 'ALL' && !months.includes(state.selectedMonth))) {
      // Default to December 2026 if present, otherwise most recent month
      state.selectedMonth = months.includes('2026-12') ? '2026-12' : months[0];
    }

    const totalRows = state.data.transactions.length;
    $('#dataset-status').textContent = `${state.data.source} · ${totalRows} rows · Stored locally`;

    renderMonthPills(months);
    renderDashboard();
  }

  function renderMonthPills(months) {
    const wrap = $('#month-pills');
    const items = [...months, 'ALL'];
    wrap.innerHTML = items
      .map(
        (m) => `<button class="month-pill ${state.selectedMonth === m ? 'active' : ''}" data-month="${m}">${escapeHtml(
          fmtMonthLabel(m)
        )}</button>`
      )
      .join('');
  }

  function applyViewFilter() {
    const v = state.activeView;
    $$('[data-panel-group]').forEach((el) => {
      const grp = el.dataset.panelGroup;
      if (v === 'all') {
        if (el.id === 'drilldown-spotlight') return; // controlled by drilldownOpen
        el.classList.remove('hidden');
      } else {
        if (el.id === 'drilldown-spotlight') {
          el.classList.toggle('hidden', v !== 'core' || !state.drilldownOpen);
          return;
        }
        el.classList.toggle('hidden', grp !== v);
      }
    });
    $$('.view-pill').forEach((btn) => {
      btn.classList.toggle('active', btn.dataset.view === v);
    });
  }

  function renderDashboard() {
    const monthTxs = getMonthTransactions(state.selectedMonth);
    const filteredTxs = applyCrossFilters(monthTxs);
    const prevMonth = getPreviousMonth(state.selectedMonth);
    const prevTxs = prevMonth ? applyCrossFilters(getMonthTransactions(prevMonth)) : null;

    // Master sorted list of expense categories in this month (for consistent colors)
    const expOnlyMonth = monthTxs.filter((t) => !NON_EXPENSE_CATS.has(t.category) && t.amount < 0);
    const catTotalsMap = new Map();
    for (const t of expOnlyMonth) {
      catTotalsMap.set(t.category, (catTotalsMap.get(t.category) || 0) + Math.abs(t.amount));
    }
    const allCatsSorted = Array.from(catTotalsMap.entries())
      .sort((a, b) => b[1] - a[1])
      .map(([c]) => c);

    renderFilterBar(filteredTxs);
    renderKPIs(filteredTxs, prevTxs, prevMonth);
    renderDonut(monthTxs, allCatsSorted);
    renderDailyChart(monthTxs, allCatsSorted);
    renderDrilldown(monthTxs, allCatsSorted);
    renderTransactions(filteredTxs, allCatsSorted);
    renderBudgets(monthTxs, allCatsSorted);
    renderCardsBreakdown(monthTxs, allCatsSorted);
    renderCashflowBridge(filteredTxs, allCatsSorted);
    applyViewFilter();
  }

  function renderFilterBar(filteredTxs) {
    const bar = $('#active-filter-bar');
    if (!hasActiveFilters()) {
      bar.classList.add('hidden');
      return;
    }
    bar.classList.remove('hidden');
    const chips = [];
    if (state.filters.category) {
      chips.push(`<button class="filter-chip" data-clear-filter="category">Category: ${escapeHtml(state.filters.category)} ✕</button>`);
    }
    if (state.filters.date) {
      chips.push(`<button class="filter-chip" data-clear-filter="date">Date: ${escapeHtml(fmtDayLabel(state.filters.date))} ✕</button>`);
    }
    if (state.filters.account) {
      chips.push(`<button class="filter-chip" data-clear-filter="account">Card: ${escapeHtml(state.filters.account)} ✕</button>`);
    }
    if (state.filters.method) {
      chips.push(`<button class="filter-chip" data-clear-filter="method">Method: ${escapeHtml(state.filters.method)} ✕</button>`);
    }
    $('#active-filter-chips').innerHTML = chips.join('');
    const expSum = filteredTxs
      .filter((t) => !NON_EXPENSE_CATS.has(t.category) && t.amount < 0)
      .reduce((s, t) => s + Math.abs(t.amount), 0);
    $('#active-filter-summary').textContent = `${filteredTxs.length} rows · ${fmtHKD(expSum)} spend`;
  }

  function setDeltaBadge(el, curr, prev, prevLabel, higherIsGood) {
    if (prev === null || prev === undefined || prev === 0) {
      el.className = 'delta-pill';
      el.textContent = prevLabel ? `vs ${fmtMonthLabel(prevLabel)}: —` : 'All selected period';
      return;
    }
    const pct = ((curr - prev) / Math.abs(prev)) * 100;
    const sign = pct >= 0 ? '+' : '';
    const arrow = pct >= 0 ? '▲' : '▼';
    const isGood = higherIsGood ? pct >= 0 : pct <= 0;
    el.className = `delta-pill ${isGood ? 'up-good' : 'up-bad'}`;
    el.textContent = `${arrow} ${sign}${pct.toFixed(1)}% vs ${fmtMonthLabel(prevLabel)}`;
  }

  function renderKPIs(filteredTxs, prevTxs, prevMonth) {
    const m = computeMetrics(filteredTxs);
    const pm = prevTxs ? computeMetrics(prevTxs) : null;

    $('#kpi-income-val').textContent = fmtHKD(m.income);
    $('#kpi-expense-val').textContent = fmtHKD(m.grossExpense);
    $('#kpi-net-val').textContent = fmtHKD(m.netExpense);

    $('#kpi-income-meta').textContent = `${m.incomeCount} income ${m.incomeCount === 1 ? 'entry' : 'entries'}`;
    $('#kpi-expense-meta').textContent = `${m.expenseCount} expense txns`;

    const saved = m.income - m.netExpense;
    const rate = m.income > 0 ? ((saved / m.income) * 100).toFixed(0) : null;
    $('#kpi-net-meta').textContent = rate !== null && !hasActiveFilters()
      ? `Saved ${fmtHKD(saved)} (${rate}%)`
      : `Offset by ${fmtHKD(m.grossExpense - m.netExpense)}`;

    setDeltaBadge($('#kpi-income-delta'), m.income, pm?.income, prevMonth, true);
    setDeltaBadge($('#kpi-expense-delta'), m.grossExpense, pm?.grossExpense, prevMonth, false);
    setDeltaBadge($('#kpi-net-delta'), m.netExpense, pm?.netExpense, prevMonth, false);
  }

  // ---------------- Interactive SVG Donut Chart ----------------
  function renderDonut(monthTxs, allCatsSorted) {
    // Respect date/account/method filters, but show all categories so user can switch slices easily!
    const baseTxs = applyCrossFilters(monthTxs, { ignoreCategory: true })
      .filter((t) => !NON_EXPENSE_CATS.has(t.category) && t.amount < 0);

    const byCat = new Map();
    for (const t of baseTxs) {
      const prev = byCat.get(t.category) || { amount: 0, count: 0 };
      prev.amount += Math.abs(t.amount);
      prev.count += 1;
      byCat.set(t.category, prev);
    }

    const entries = Array.from(byCat.entries())
      .map(([category, info]) => ({ category, ...info }))
      .sort((a, b) => b.amount - a.amount);

    const total = entries.reduce((s, e) => s + e.amount, 0);
    const activeCat = state.filters.category;
    $('#clear-cat-btn').classList.toggle('hidden', !activeCat);

    const wrap = $('#donut-chart-wrap');
    const legend = $('#donut-legend');

    if (!entries.length || total <= 0) {
      wrap.innerHTML = `<div style="display:grid;place-items:center;height:100%;color:var(--text-muted);font-size:0.84rem;">No expenses in view</div>`;
      legend.innerHTML = '';
      return;
    }

    const cx = 110, cy = 110, r = 78, sw = 34;
    const circ = 2 * Math.PI * r;
    let offset = 0;

    const slicesSvg = entries
      .map((e) => {
        const frac = e.amount / total;
        const len = Math.max(frac * circ, 1.5);
        const color = getCategoryColor(e.category, allCatsSorted);
        const isActive = activeCat === e.category;
        const isDim = activeCat && !isActive;
        const dashArray = `${Math.max(len - 1.5, 0.8)} ${circ}`;
        const dashOffset = -offset;
        offset += len;

        return `<circle
          class="donut-slice ${isActive ? 'active' : ''} ${isDim ? 'dimmed' : ''}"
          data-cat="${escapeHtml(e.category)}"
          cx="${cx}" cy="${cy}" r="${r}"
          fill="none"
          stroke="${color}"
          stroke-width="${isActive ? sw + 6 : sw}"
          stroke-dasharray="${dashArray}"
          stroke-dashoffset="${dashOffset}"
        ><title>${escapeHtml(e.category)}: ${fmtHKD(e.amount)} (${(frac * 100).toFixed(1)}%)</title></circle>`;
      })
      .join('');

    const activeEntry = activeCat ? entries.find((e) => e.category === activeCat) : null;
    const centerLabel = activeEntry ? activeEntry.category.slice(0, 14) : 'TOTAL SPEND';
    const centerVal = fmtHKD(activeEntry ? activeEntry.amount : total).replace('HK$', '$');
    const centerSub = activeEntry
      ? `${((activeEntry.amount / total) * 100).toFixed(1)}% · ${activeEntry.count} txns`
      : `${entries.length} categories`;

    wrap.innerHTML = `
      <svg viewBox="0 0 220 220" role="img" aria-label="Expenses by Category Donut Chart">
        <circle cx="${cx}" cy="${cy}" r="${r}" fill="none" stroke="var(--bg-subtle)" stroke-width="${sw}" />
        <g transform="rotate(-90 ${cx} ${cy})">
          ${slicesSvg}
        </g>
        <text x="${cx}" y="${cy - 14}" text-anchor="middle" class="donut-center-label">${escapeHtml(centerLabel)}</text>
        <text x="${cx}" y="${cy + 7}" text-anchor="middle" class="donut-center-val">${escapeHtml(centerVal)}</text>
        <text x="${cx}" y="${cy + 24}" text-anchor="middle" class="donut-center-sub">${escapeHtml(centerSub)}</text>
      </svg>
    `;

    legend.innerHTML = entries
      .map((e) => {
        const pct = ((e.amount / total) * 100).toFixed(1);
        const color = getCategoryColor(e.category, allCatsSorted);
        const isActive = activeCat === e.category;
        const isDim = activeCat && !isActive;
        return `
          <button class="legend-row ${isActive ? 'active' : ''} ${isDim ? 'dimmed' : ''}" data-cat="${escapeHtml(e.category)}">
            <span class="legend-dot" style="background:${color}"></span>
            <span class="legend-name">${escapeHtml(e.category)}</span>
            <span class="legend-amt">${fmtHKD(e.amount).replace('HK$', '$')}</span>
            <span class="legend-pct">${pct}%</span>
          </button>
        `;
      })
      .join('');

    // Wire click handlers on slices & legend
    const onCatClick = (cat) => {
      if (state.filters.category === cat) {
        state.filters.category = null;
        if (!state.filters.date) state.drilldownOpen = false;
      } else {
        state.filters.category = cat;
        state.drilldownOpen = true;
      }
      state.txPage = 1;
      renderDashboard();
    };

    wrap.querySelectorAll('[data-cat]').forEach((el) => {
      el.addEventListener('click', () => onCatClick(el.dataset.cat));
    });
    legend.querySelectorAll('[data-cat]').forEach((el) => {
      el.addEventListener('click', () => onCatClick(el.dataset.cat));
    });
  }

  // ---------------- Interactive Daily Area / Bar Chart ----------------
  function renderDailyChart(monthTxs, allCatsSorted) {
    // Respect category/account/method filters, ignore date filter so user can tap across days!
    const baseTxs = applyCrossFilters(monthTxs, { ignoreDate: true })
      .filter((t) => !NON_EXPENSE_CATS.has(t.category) && t.amount < 0);

    const wrap = $('#daily-chart-wrap');
    const tooltip = $('#chart-tooltip');
    tooltip.classList.add('hidden');

    // Build complete continuous day series for a single month (or active dates for ALL)
    const byDay = new Map();
    for (const t of baseTxs) {
      const prev = byDay.get(t.date) || { total: 0, count: 0 };
      prev.total += Math.abs(t.amount);
      prev.count += 1;
      byDay.set(t.date, prev);
    }

    let days = [];
    if (state.selectedMonth !== 'ALL') {
      const [y, m] = state.selectedMonth.split('-').map(Number);
      const maxInMonth = new Date(y, m, 0).getDate();
      // Find latest day present in month data so we show up to at least last data day (or full month)
      const allMonthDates = monthTxs.map((t) => t.date).sort();
      const lastDataDay = allMonthDates.length ? Number(allMonthDates[allMonthDates.length - 1].slice(8, 10)) : maxInMonth;
      const endDay = Math.max(lastDataDay, Math.min(maxInMonth, 28));
      for (let d = 1; d <= endDay; d++) {
        const iso = `${y}-${String(m).padStart(2, '0')}-${String(d).padStart(2, '0')}`;
        const info = byDay.get(iso) || { total: 0, count: 0 };
        days.push({ date: iso, total: info.total, count: info.count });
      }
    } else {
      days = Array.from(byDay.entries())
        .sort((a, b) => a[0].localeCompare(b[0]))
        .map(([date, info]) => ({ date, total: info.total, count: info.count }));
    }

    if (!days.length) {
      wrap.innerHTML = `<div style="display:grid;place-items:center;height:230px;color:var(--text-muted);font-size:0.84rem;">No daily expenses in view</div>`;
      return;
    }

    const W = Math.max(320, Math.round(wrap.clientWidth || 640));
    const H = 240;
    const padL = 48, padR = 22, padT = 18, padB = 34;
    const plotW = W - padL - padR;
    const plotH = H - padT - padB;

    const maxVal = Math.max(...days.map((d) => d.total), 100);
    const niceMax = Math.ceil(maxVal / 200) * 200;

    const themeCfg = THEMES[state.theme];
    const lineColor = state.filters.category
      ? getCategoryColor(state.filters.category, allCatsSorted)
      : themeCfg.lineColor;

    const xFor = (i) => (days.length === 1 ? padL + plotW / 2 : padL + (i / (days.length - 1)) * plotW);
    const yFor = (v) => padT + plotH - (v / niceMax) * plotH;

    // Horizontal grid lines (4 ticks)
    const ticks = [0, 0.25, 0.5, 0.75, 1];
    const gridSvg = ticks
      .map((t) => {
        const v = niceMax * t;
        const y = yFor(v);
        return `
          <line class="grid-line" x1="${padL}" y1="${y}" x2="${W - padR}" y2="${y}" />
          <text class="axis-label" x="${padL - 8}" y="${y + 4}" text-anchor="end">${fmtShortHKD(v)}</text>
        `;
      })
      .join('');

    // X-axis labels (fewer on narrow mobile so labels never collide)
    const maxLabels = W < 440 ? 5 : 7;
    const step = Math.max(1, Math.ceil(days.length / maxLabels));
    const xLabelsSvg = days
      .map((d, i) => {
        if (i % step !== 0 && i !== days.length - 1) return '';
        const anchor = i === days.length - 1 ? 'end' : i === 0 ? 'start' : 'middle';
        return `<text class="axis-label" x="${xFor(i)}" y="${H - 10}" text-anchor="${anchor}">${escapeHtml(fmtDayLabel(d.date))}</text>`;
      })
      .join('');

    let mainSeriesSvg = '';
    const activeDate = state.filters.date;

    if (state.dailyMode === 'area') {
      const pts = days.map((d, i) => `${xFor(i).toFixed(1)},${yFor(d.total).toFixed(1)}`).join(' ');
      const areaPts = `${xFor(0).toFixed(1)},${yFor(0).toFixed(1)} ${pts} ${xFor(days.length - 1).toFixed(1)},${yFor(0).toFixed(1)}`;

      mainSeriesSvg = `
        <defs>
          <linearGradient id="dailyAreaGrad" x1="0" y1="0" x2="0" y2="1">
            <stop offset="0%" stop-color="${lineColor}" stop-opacity="0.34"/>
            <stop offset="100%" stop-color="${lineColor}" stop-opacity="0.02"/>
          </linearGradient>
        </defs>
        <polygon points="${areaPts}" fill="url(#dailyAreaGrad)" />
        <polyline points="${pts}" fill="none" stroke="${lineColor}" stroke-width="2.5" stroke-linejoin="round" stroke-linecap="round" />
      `;
    } else {
      const barW = Math.max(4, Math.min(20, (plotW / days.length) * 0.68));
      mainSeriesSvg = days
        .map((d, i) => {
          const x = xFor(i) - barW / 2;
          const y = yFor(d.total);
          const h = Math.max(0, yFor(0) - y);
          const isSelected = activeDate === d.date;
          const isDim = activeDate && !isSelected;
          return `<rect class="day-bar ${isDim ? 'dimmed' : ''}" data-day="${d.date}" x="${x.toFixed(1)}" y="${y.toFixed(1)}" width="${barW.toFixed(1)}" height="${h.toFixed(1)}" rx="${state.theme === 'pixel' ? 0 : 4}" fill="${lineColor}" />`;
        })
        .join('');
    }

    // Interactive invisible hit bands + visible dots
    const colW = plotW / Math.max(days.length, 1);
    const hitsAndDots = days
      .map((d, i) => {
        const cx = xFor(i);
        const cy = yFor(d.total);
        const isSelected = activeDate === d.date;
        const hitX = Math.max(padL, cx - colW / 2);
        const selectedLine = isSelected
          ? `<line x1="${cx}" y1="${padT}" x2="${cx}" y2="${padT + plotH}" stroke="${lineColor}" stroke-width="1.5" stroke-dasharray="4 3" />`
          : '';
        const dot =
          state.dailyMode === 'area' && (d.total > 0 || isSelected)
            ? `<circle class="day-dot" data-day="${d.date}" cx="${cx.toFixed(1)}" cy="${cy.toFixed(1)}" r="${isSelected ? 6.5 : 3.6}" fill="${isSelected ? 'var(--bg-card-solid)' : lineColor}" stroke="${lineColor}" stroke-width="${isSelected ? 3 : 1.5}" />`
            : '';

        return `
          ${selectedLine}
          <rect class="day-hit" data-day-idx="${i}" data-day="${d.date}" x="${hitX.toFixed(1)}" y="${padT}" width="${colW.toFixed(1)}" height="${plotH}" />
          ${dot}
        `;
      })
      .join('');

    wrap.innerHTML = `
      <svg viewBox="0 0 ${W} ${H}" role="img" aria-label="Daily Expense Timeline">
        ${gridSvg}
        ${mainSeriesSvg}
        ${xLabelsSvg}
        ${hitsAndDots}
      </svg>
    `;

    // Hover tooltip + click to drill down into that date!
    const panelEl = $('.daily-panel');
    wrap.querySelectorAll('[data-day]').forEach((el) => {
      const iso = el.dataset.day;
      const dayObj = days.find((d) => d.date === iso);
      if (!dayObj) return;

      el.addEventListener('mouseenter', (ev) => {
        tooltip.innerHTML = `
          <strong>${escapeHtml(fmtFullDate(dayObj.date))}</strong>
          <span class="tt-amt">${fmtHKD(dayObj.total)}</span> · ${dayObj.count} ${dayObj.count === 1 ? 'expense' : 'expenses'}
          <span class="tt-hint">Click to inspect receipts</span>
        `;
        tooltip.classList.remove('hidden');
        const rect = panelEl.getBoundingClientRect();
        const x = Math.min(Math.max(ev.clientX - rect.left - 70, 12), rect.width - 180);
        const y = Math.max(ev.clientY - rect.top - 78, 10);
        tooltip.style.left = `${x}px`;
        tooltip.style.top = `${y}px`;
      });

      el.addEventListener('mouseleave', () => {
        tooltip.classList.add('hidden');
      });

      el.addEventListener('click', () => {
        if (state.filters.date === iso) {
          state.filters.date = null;
          if (!state.filters.category) state.drilldownOpen = false;
        } else {
          state.filters.date = iso;
          state.drilldownOpen = true;
        }
        state.txPage = 1;
        renderDashboard();
      });
    });
  }

  // ---------------- Instant Drill-Down Spotlight ----------------
  function renderDrilldown(monthTxs, allCatsSorted) {
    const card = $('#drilldown-spotlight');
    if (!state.drilldownOpen || (!state.filters.category && !state.filters.date)) {
      card.classList.add('hidden');
      return;
    }

    const matching = applyCrossFilters(monthTxs)
      .filter((t) => !NON_EXPENSE_CATS.has(t.category) || state.filters.date)
      .sort((a, b) => Math.abs(b.amount) - Math.abs(a.amount));

    const parts = [];
    if (state.filters.category) parts.push(state.filters.category);
    if (state.filters.date) parts.push(fmtFullDate(state.filters.date));

    const expenseTotal = matching
      .filter((t) => !NON_EXPENSE_CATS.has(t.category) && t.amount < 0)
      .reduce((s, t) => s + Math.abs(t.amount), 0);

    $('#drilldown-kicker').textContent = state.filters.date && state.filters.category
      ? 'CATEGORY + DATE DRILL-DOWN'
      : state.filters.date
      ? 'DAILY RECEIPTS DRILL-DOWN'
      : 'CATEGORY DRILL-DOWN';
    $('#drilldown-title').textContent = `${parts.join(' · ')} (${matching.length} ${matching.length === 1 ? 'item' : 'items'})`;
    $('#drilldown-total').textContent = fmtHKD(expenseTotal);

    const listEl = $('#drilldown-list');
    if (!matching.length) {
      listEl.innerHTML = `<div style="color:var(--text-muted);font-size:0.84rem;">No transactions recorded for this selection.</div>`;
    } else {
      listEl.innerHTML = matching
        .map((t) => {
          const color = getCategoryColor(t.category, allCatsSorted);
          const isPos = t.amount > 0;
          return `
            <div class="drilldown-item" data-tx-id="${t.id}">
              <div class="drilldown-item-top">
                <span class="drilldown-vendor">${escapeHtml(t.vendor)}</span>
                <span class="drilldown-amt" style="color:${isPos ? 'var(--good)' : 'var(--text-main)'}">${fmtHKD(t.amount, isPos)}</span>
              </div>
              <span class="drilldown-meta">
                <span style="color:${color}">●</span> ${escapeHtml(t.category)} · ${escapeHtml(fmtDayLabel(t.date))} · ${escapeHtml(t.account)}
              </span>
              ${t.itemsSummary ? `<span class="drilldown-meta">${escapeHtml(t.itemsSummary)}</span>` : ''}
            </div>
          `;
        })
        .join('');

      listEl.querySelectorAll('[data-tx-id]').forEach((el) => {
        el.addEventListener('click', () => {
          const tx = state.data.transactions.find((x) => String(x.id) === el.dataset.txId);
          if (tx) openTxModal(tx);
        });
      });
    }

    card.classList.remove('hidden');
  }

  // ---------------- Transactions Ledger ----------------
  function renderTransactions(filteredTxs, allCatsSorted) {
    // Scope filter
    let rows = filteredTxs.filter((t) => {
      if (state.txScope === 'expenses') return !NON_EXPENSE_CATS.has(t.category) && t.amount < 0;
      if (state.txScope === 'credits') return t.category === 'Income' || (!NON_EXPENSE_CATS.has(t.category) && t.amount > 0);
      if (state.txScope === 'transfers') return t.category === 'Transfer' || t.category === 'Internal Transfer';
      return true;
    });

    // Search filter
    const q = state.txSearch.trim().toLowerCase();
    if (q) {
      rows = rows.filter((t) =>
        `${t.vendor} ${t.itemsSummary} ${t.category} ${t.account} ${t.paymentType} ${t.date}`.toLowerCase().includes(q)
      );
    }

    // Sort
    rows = [...rows].sort((a, b) => {
      switch (state.txSort) {
        case 'amount-desc': return Math.abs(b.amount) - Math.abs(a.amount);
        case 'amount-asc': return Math.abs(a.amount) - Math.abs(b.amount);
        case 'date-desc': return b.date.localeCompare(a.date);
        case 'date-asc': return a.date.localeCompare(b.date);
        case 'vendor-asc': return a.vendor.localeCompare(b.vendor);
        default: return 0;
      }
    });

    const totalAmt = rows.reduce((s, t) => s + (state.txScope === 'expenses' ? Math.abs(t.amount) : t.amount), 0);
    $('#tx-count-summary').textContent = `${rows.length} ${rows.length === 1 ? 'transaction' : 'transactions'} · ${fmtHKD(totalAmt)}`;

    // Pagination
    const totalPages = Math.max(1, Math.ceil(rows.length / state.txPageSize));
    if (state.txPage > totalPages) state.txPage = totalPages;
    const startIdx = state.txShowAll ? 0 : (state.txPage - 1) * state.txPageSize;
    const endIdx = state.txShowAll ? rows.length : Math.min(rows.length, startIdx + state.txPageSize);
    const pageRows = rows.slice(startIdx, endIdx);

    const tbody = $('#tx-table-body');
    const mobileList = $('#tx-mobile-list');

    if (!pageRows.length) {
      tbody.innerHTML = `<tr><td colspan="5" style="text-align:center;padding:28px;color:var(--text-muted);">No matching transactions</td></tr>`;
      mobileList.innerHTML = `<div style="text-align:center;padding:24px;color:var(--text-muted);font-size:0.85rem;">No matching transactions</div>`;
    } else {
      tbody.innerHTML = pageRows
        .map((t) => {
          const color = getCategoryColor(t.category, allCatsSorted);
          const isPos = t.amount > 0;
          const displayAmt = state.txScope === 'expenses' ? fmtHKD(Math.abs(t.amount)) : fmtHKD(t.amount, isPos);
          return `
            <tr data-tx-id="${t.id}">
              <td class="tx-date-cell">${escapeHtml(fmtDayLabel(t.date))}</td>
              <td>
                <span class="tx-vendor-name">${escapeHtml(t.vendor)}</span>
                ${t.itemsSummary ? `<span class="tx-item-sub">${escapeHtml(t.itemsSummary)}</span>` : ''}
              </td>
              <td>
                <span class="cat-badge">
                  <span class="cat-dot-sm" style="background:${color}"></span>
                  ${escapeHtml(t.category)}
                </span>
              </td>
              <td style="font-size:0.78rem;color:var(--text-muted);white-space:nowrap;">
                ${escapeHtml(t.account)} · ${escapeHtml(t.paymentType)}
              </td>
              <td class="num-col">
                <span class="tx-amt ${isPos ? 'pos' : 'neg'}">${displayAmt}</span>
                ${t.foreignCurrency ? `<span class="fx-tag">${escapeHtml(t.foreignCurrency)}</span>` : ''}
              </td>
            </tr>
          `;
        })
        .join('');

      mobileList.innerHTML = pageRows
        .map((t) => {
          const color = getCategoryColor(t.category, allCatsSorted);
          const isPos = t.amount > 0;
          const displayAmt = state.txScope === 'expenses' ? fmtHKD(Math.abs(t.amount)) : fmtHKD(t.amount, isPos);
          return `
            <div class="tx-m-card" data-tx-id="${t.id}">
              <div class="tx-m-top">
                <span class="tx-vendor-name">${escapeHtml(t.vendor)}</span>
                <span class="tx-amt ${isPos ? 'pos' : 'neg'}">${displayAmt}</span>
              </div>
              ${t.itemsSummary ? `<span class="tx-item-sub">${escapeHtml(t.itemsSummary)}</span>` : ''}
              <div class="tx-m-bot">
                <span class="cat-badge" style="padding:2px 7px;font-size:0.7rem;">
                  <span class="cat-dot-sm" style="background:${color}"></span>${escapeHtml(t.category)}
                </span>
                <span>${escapeHtml(fmtDayLabel(t.date))} · ${escapeHtml(t.account)}</span>
              </div>
            </div>
          `;
        })
        .join('');

      const wireRow = (el) => {
        el.addEventListener('click', () => {
          const tx = state.data.transactions.find((x) => String(x.id) === el.dataset.txId);
          if (tx) openTxModal(tx);
        });
      };
      tbody.querySelectorAll('[data-tx-id]').forEach(wireRow);
      mobileList.querySelectorAll('[data-tx-id]').forEach(wireRow);
    }

    $('#tx-page-info').textContent = rows.length
      ? `${startIdx + 1} - ${endIdx} / ${rows.length}`
      : '0 / 0';
    $('#tx-prev-btn').disabled = state.txShowAll || state.txPage <= 1;
    $('#tx-next-btn').disabled = state.txShowAll || state.txPage >= totalPages;
    $('#tx-showall-btn').textContent = state.txShowAll ? 'Paginate' : 'Show all';
  }

  // ---------------- Budgets vs. Actual Panel ----------------
  function renderBudgets(monthTxs, allCatsSorted) {
    const budgets = state.data.budgets || [];
    const targetMonth = state.selectedMonth === 'ALL' ? '2026-12' : state.selectedMonth;
    // Use exact month budgets, or fall back to latest budget template if browsing Nov/Oct
    let activeBudgets = budgets.filter((b) => b.month === targetMonth);
    let isTemplateFallback = false;
    if (!activeBudgets.length && budgets.length) {
      const latestBudgetMonth = [...new Set(budgets.map((b) => b.month))].sort().pop();
      activeBudgets = budgets.filter((b) => b.month === latestBudgetMonth);
      isTemplateFallback = true;
    }

    const summaryEl = $('#budget-summary-strip');
    const listEl = $('#budget-list');
    const footEl = $('#budget-footnote');

    if (!activeBudgets.length) {
      summaryEl.innerHTML = '';
      listEl.innerHTML = `<div style="color:var(--text-muted);font-size:0.85rem;">No budget targets loaded. Import <code>budgets.csv</code> or connect Apps Script sync to see Budgets vs. Actual.</div>`;
      footEl.textContent = '';
      return;
    }

    $('#budget-subtitle').textContent = isTemplateFallback
      ? `Showing ${fmtMonthLabel(activeBudgets[0].month)} targets against ${fmtMonthLabel(state.selectedMonth)} spend`
      : `${fmtMonthLabel(targetMonth)} targets from your Budgets tab`;

    const rows = activeBudgets.map((b) => {
      const spent = computeBudgetSpent(monthTxs, b.category, state.useBudgetRules);
      const remaining = b.budget - spent;
      const pct = b.budget > 0 ? (spent / b.budget) * 100 : 0;
      return { ...b, spent, remaining, pct };
    });

    const totalBudget = rows.reduce((s, r) => s + r.budget, 0);
    const totalSpent = rows.reduce((s, r) => s + r.spent, 0);
    const totalRem = totalBudget - totalSpent;
    const bufferPool = totalBudget * 0.1;

    summaryEl.innerHTML = `
      <div class="budget-stat">
        <span class="budget-stat-label">${state.theme === 'pixel' ? 'MAX HP (BUDGET)' : 'Total Budget'}</span>
        <span class="budget-stat-val">${fmtHKD(totalBudget)}</span>
      </div>
      <div class="budget-stat">
        <span class="budget-stat-label">${state.theme === 'pixel' ? 'HP USED' : 'Budgeted Spent'}</span>
        <span class="budget-stat-val">${fmtHKD(totalSpent)}</span>
      </div>
      <div class="budget-stat">
        <span class="budget-stat-label">${state.theme === 'pixel' ? 'HP LEFT' : 'Remaining'}</span>
        <span class="budget-stat-val" style="color:${totalRem >= 0 ? 'var(--good)' : 'var(--bad)'}">${fmtHKD(totalRem)}</span>
      </div>
      <div class="budget-stat">
        <span class="budget-stat-label">Social / Buffer (10%)</span>
        <span class="budget-stat-val">${fmtHKD(bufferPool)}</span>
      </div>
    `;

    listEl.innerHTML = rows
      .map((r) => {
        const clamped = Math.min(r.pct, 100);
        const over = r.remaining < 0;
        const color = over
          ? 'var(--bad)'
          : r.pct >= 85
          ? 'var(--warn)'
          : getCategoryColor(r.category, allCatsSorted);
        const statusText = over
          ? `${state.theme === 'pixel' ? 'CRITICAL! ' : ''}Over by ${fmtHKD(Math.abs(r.remaining))}`
          : `${fmtHKD(r.remaining)} left`;

        return `
          <div class="budget-row" data-budget-cat="${escapeHtml(r.category)}">
            <div class="budget-row-top">
              <span class="budget-cat-name">
                <span class="cat-dot-sm" style="background:${getCategoryColor(r.category, allCatsSorted)}"></span>
                ${escapeHtml(r.category)}
                ${r.group ? `<span class="budget-group-tag">· ${escapeHtml(r.group)}</span>` : ''}
              </span>
              <span class="budget-numbers">${fmtHKD(r.spent)} / ${fmtHKD(r.budget)}</span>
            </div>
            <div class="budget-bar-track">
              <div class="budget-bar-fill" style="width:${clamped.toFixed(1)}%;background-color:${color}"></div>
            </div>
            <div class="budget-row-foot">
              <span>${r.pct.toFixed(1)}% used</span>
              <span class="${over ? 'budget-status-over' : 'budget-status-ok'}">${statusText}</span>
            </div>
          </div>
        `;
      })
      .join('');

    listEl.querySelectorAll('[data-budget-cat]').forEach((el) => {
      el.addEventListener('click', () => {
        const cat = el.dataset.budgetCat;
        state.filters.category = state.filters.category === cat ? null : cat;
        state.drilldownOpen = Boolean(state.filters.category);
        state.txPage = 1;
        renderDashboard();
      });
    });

    footEl.textContent = state.useBudgetRules
      ? 'Sheet Budget Rules ON: net of category paybacks/refunds, excludes foreign-currency & PASMO rows, and deducts your HK$500 monthly Uber allowance from Transport.'
      : 'Sheet Budget Rules OFF: showing raw gross negative spend in each budgeted category (matching Looker Studio raw expenses).';
  }

  // ---------------- Cards & Payment Methods Breakdown ----------------
  function renderCardsBreakdown(monthTxs, allCatsSorted) {
    const mode = state.cardMode;
    const baseTxs = applyCrossFilters(monthTxs, {
      ignoreAccount: mode === 'account',
      ignoreMethod: mode === 'method',
    }).filter((t) => !NON_EXPENSE_CATS.has(t.category) && t.amount < 0);

    const grouped = new Map();
    for (const t of baseTxs) {
      const key = mode === 'account' ? t.account : t.paymentType;
      const prev = grouped.get(key) || { amount: 0, count: 0 };
      prev.amount += Math.abs(t.amount);
      prev.count += 1;
      grouped.set(key, prev);
    }

    const items = Array.from(grouped.entries())
      .map(([label, info]) => ({ label, ...info }))
      .sort((a, b) => b.amount - a.amount);

    const total = items.reduce((s, i) => s + i.amount, 0);
    const maxAmt = items.length ? items[0].amount : 1;
    const palette = THEMES[state.theme].palette;
    const activeVal = mode === 'account' ? state.filters.account : state.filters.method;

    const list = $('#cards-hbar-list');
    if (!items.length) {
      list.innerHTML = `<div style="color:var(--text-muted);font-size:0.84rem;">No card expenses in view</div>`;
      return;
    }

    list.innerHTML = items
      .slice(0, 10)
      .map((item, idx) => {
        const pct = total > 0 ? ((item.amount / total) * 100).toFixed(1) : '0.0';
        const width = ((item.amount / maxAmt) * 100).toFixed(1);
        const isActive = activeVal === item.label;
        const color = palette[idx % palette.length];
        return `
          <div class="hbar-item ${isActive ? 'active' : ''}" data-card-filter="${escapeHtml(item.label)}">
            <div class="hbar-top">
              <span class="hbar-label">${escapeHtml(item.label)}</span>
              <span class="hbar-val">${fmtHKD(item.amount)} (${pct}% · ${item.count})</span>
            </div>
            <div class="hbar-track">
              <div class="hbar-fill" style="width:${width}%;background:${color}"></div>
            </div>
          </div>
        `;
      })
      .join('');

    list.querySelectorAll('[data-card-filter]').forEach((el) => {
      el.addEventListener('click', () => {
        const val = el.dataset.cardFilter;
        if (mode === 'account') {
          state.filters.account = state.filters.account === val ? null : val;
        } else {
          state.filters.method = state.filters.method === val ? null : val;
        }
        state.txPage = 1;
        renderDashboard();
      });
    });
  }

  // ---------------- Cashflow & Gross -> Net Expense Bridge ----------------
  function renderCashflowBridge(filteredTxs) {
    const m = computeMetrics(filteredTxs);
    const bridgeEl = $('#cashflow-bridge');
    const detailsEl = $('#cashflow-details');

    const offsetRows = filteredTxs
      .filter((t) => (!NON_EXPENSE_CATS.has(t.category) && t.amount > 0) || t.category === 'Transfer')
      .sort((a, b) => Math.abs(b.amount) - Math.abs(a.amount));

    bridgeEl.innerHTML = `
      <div class="bridge-step">
        <div>
          <span class="bridge-step-title">Gross Expense Amount</span>
          <span class="bridge-step-sub">All negative expenses (${m.expenseCount} rows, excl. Transfers)</span>
        </div>
        <span class="bridge-step-amt debit">${fmtHKD(m.grossExpense)}</span>
      </div>

      <div class="bridge-step">
        <div>
          <span class="bridge-step-title">− Refunds &amp; Split-Bill Paybacks</span>
          <span class="bridge-step-sub">Positive credits inside expense categories (e.g. dining splits)</span>
        </div>
        <span class="bridge-step-amt credit">−${fmtHKD(m.categoryCredits)}</span>
      </div>

      <div class="bridge-step">
        <div>
          <span class="bridge-step-title">${m.netTransferOffset >= 0 ? '−' : '+'} Net P2P Transfers</span>
          <span class="bridge-step-sub">Received ${fmtHKD(m.transferIn)} vs. Sent ${fmtHKD(m.transferOut)} (excl. Internal Transfers)</span>
        </div>
        <span class="bridge-step-amt ${m.netTransferOffset >= 0 ? 'credit' : 'debit'}">${
          m.netTransferOffset >= 0 ? `−${fmtHKD(m.netTransferOffset)}` : `+${fmtHKD(Math.abs(m.netTransferOffset))}`
        }</span>
      </div>

      <div class="bridge-step bridge-final">
        <div>
          <span class="bridge-step-title">= Net Expense</span>
          <span class="bridge-step-sub">Your true out-of-pocket spend for ${escapeHtml(fmtMonthLabel(state.selectedMonth))}</span>
        </div>
        <span class="bridge-step-amt">${fmtHKD(m.netExpense)}</span>
      </div>
    `;

    if (!offsetRows.length) {
      detailsEl.innerHTML = '';
      return;
    }

    detailsEl.innerHTML = `
      <details>
        <summary>Inspect ${offsetRows.length} payback, refund &amp; transfer entries</summary>
        <div class="bridge-mini-list">
          ${offsetRows
            .map(
              (t) => `
              <div class="bridge-mini-row" data-tx-id="${t.id}">
                <span>
                  <strong>${escapeHtml(t.vendor)}</strong>
                  <span style="color:var(--text-muted)"> · ${escapeHtml(t.category)} · ${escapeHtml(fmtDayLabel(t.date))}</span>
                </span>
                <span class="tx-amt ${t.amount >= 0 ? 'pos' : 'neg'}">${fmtHKD(t.amount, true)}</span>
              </div>`
            )
            .join('')}
        </div>
      </details>
    `;

    detailsEl.querySelectorAll('[data-tx-id]').forEach((el) => {
      el.addEventListener('click', () => {
        const tx = state.data.transactions.find((x) => String(x.id) === el.dataset.txId);
        if (tx) openTxModal(tx);
      });
    });
  }

  // ---------------- Modals ----------------
  function openTxModal(tx) {
    $('#tx-modal-title').textContent = tx.vendor;
    const isPos = tx.amount > 0;
    const safeLink = tx.sourceLink && /^https?:\/\//i.test(tx.sourceLink) ? tx.sourceLink : null;

    $('#tx-modal-body').innerHTML = `
      <div class="detail-kv">
        <span class="detail-k">Amount</span>
        <span class="detail-v tx-amt ${isPos ? 'pos' : 'neg'}" style="font-size:1.15rem;">${fmtHKD(tx.amount, isPos)}</span>

        <span class="detail-k">Date</span>
        <span class="detail-v">${escapeHtml(fmtFullDate(tx.date))}</span>

        <span class="detail-k">Category</span>
        <span class="detail-v">${escapeHtml(tx.category)}</span>

        <span class="detail-k">Card / Account</span>
        <span class="detail-v">${escapeHtml(tx.account)}</span>

        <span class="detail-k">Payment Type</span>
        <span class="detail-v">${escapeHtml(tx.paymentType)}</span>

        ${tx.foreignCurrency ? `<span class="detail-k">Foreign Amt</span><span class="detail-v">${escapeHtml(tx.foreignCurrency)}</span>` : ''}

        <span class="detail-k">Items Summary</span>
        <span class="detail-v">${escapeHtml(tx.itemsSummary || '—')}</span>

        ${safeLink ? `<span class="detail-k">Receipt Link</span><span class="detail-v"><a class="btn btn-sm btn-primary" href="${escapeHtml(safeLink)}" target="_blank" rel="noopener noreferrer">Open Gmail Receipt ↗</a></span>` : ''}
      </div>
    `;
    $('#tx-modal').classList.remove('hidden');
  }

  function openDataHub(openGuide = false) {
    $('#sync-url-input').value = state.syncConfig.url || '';
    $('#sync-token-input').value = state.syncConfig.token || '';
    $('#sync-status-msg').classList.add('hidden');
    if (openGuide) $('#script-guide-details').open = true;
    $('#data-hub-modal').classList.remove('hidden');
  }

  function updateQuickSyncButton() {
    const btn = $('#quick-sync-btn');
    btn.classList.toggle('hidden', !state.syncConfig?.url);
  }

  // =========================================================================
  // File Import, Export & Live Google Apps Script Sync
  // =========================================================================
  async function handleFileImport(fileList) {
    const files = Array.from(fileList || []);
    if (!files.length) return;

    let mergedTx = state.data?.transactions ? [...state.data.transactions] : [];
    let mergedBudgets = state.data?.budgets ? [...state.data.budgets] : [];
    let sourceLabel = state.data?.source || 'My_Finance_Tracker';
    let importedSomething = false;

    for (const file of files) {
      const text = await file.text();
      if (file.name.toLowerCase().endsWith('.json') || text.trim().startsWith('{')) {
        try {
          const json = JSON.parse(text);
          if (Array.isArray(json.transactions)) {
            mergedTx = json.transactions;
            mergedBudgets = json.budgets || mergedBudgets;
            sourceLabel = json.source || file.name.replace(/\.json$/i, '');
            importedSomething = true;
          }
        } catch {
          showToast(`Could not parse JSON in ${file.name}`);
        }
      } else {
        const rows = parseCSV(text);
        if (!rows.length) continue;
        const keys = Object.keys(rows[0]).map((k) => k.toLowerCase());
        if (keys.includes('budget (hkd)') || keys.includes('category group')) {
          mergedBudgets = rows;
          importedSomething = true;
        } else if (keys.includes('vendor') || keys.includes('total amount (hkd)') || keys.includes('date')) {
          mergedTx = rows;
          sourceLabel = file.name.replace(/\.csv$/i, '');
          importedSomething = true;
        }
      }
    }

    if (!importedSomething) {
      showToast('No recognized transactions or budgets found in file.');
      return;
    }

    saveStoredData({
      source: sourceLabel,
      exportedAt: new Date().toISOString(),
      transactions: mergedTx,
      budgets: mergedBudgets,
    });
    clearAllFilters();
    state.selectedMonth = null; // auto-selects Dec 2026 or latest
    $('#data-hub-modal').classList.add('hidden');
    renderApp();
    showToast(`Imported ${state.data.transactions.length} rows privately!`);
  }

  let lastAutoSyncAt = 0;

  async function runLiveSync({ silent = false } = {}) {
    const url = (state.syncConfig.url || '').trim();
    const token = (state.syncConfig.token || '').trim();
    if (!url) {
      if (!silent) openDataHub(true);
      return;
    }

    const prevCount = state.data?.transactions?.length || 0;
    const spin = $('.sync-spin');
    const statusEl = $('#sync-status-msg');
    if (spin) spin.classList.add('spinning');
    if (!silent && statusEl) {
      statusEl.className = 'sync-status-msg';
      statusEl.textContent = 'Syncing from Google Sheets...';
      statusEl.classList.remove('hidden');
    }

    try {
      const targetUrl = new URL(url);
      if (!targetUrl.searchParams.has('action')) {
        targetUrl.searchParams.set('action', 'coinquest');
      }
      if (token) {
        targetUrl.searchParams.set('token', token);
      }
      const res = await fetch(targetUrl.toString(), { method: 'GET', redirect: 'follow' });
      if (!res.ok) throw new Error(`HTTP ${res.status}`);
      const payload = await res.json();
      if (payload.error) throw new Error(payload.error);
      if (payload.status === 'error' && payload.message) throw new Error(payload.message);
      if (!Array.isArray(payload.transactions)) {
        if (payload.byCategory || payload.grossExpenseHKD !== undefined) {
          throw new Error('Connected to old deployment version! In Apps Script, click Deploy -> Manage deployments -> Edit -> Version: New version -> Deploy.');
        }
        const preview = JSON.stringify(payload).slice(0, 140);
        throw new Error(`Unexpected response format (got: ${preview})`);
      }

      saveStoredData({
        source: payload.source || 'My_Finance_Tracker (Live)',
        exportedAt: payload.exportedAt || new Date().toISOString(),
        transactions: payload.transactions,
        budgets: payload.budgets || [],
      });
      lastAutoSyncAt = Date.now();

      const newCount = state.data.transactions.length;
      if (!silent && statusEl) {
        statusEl.className = 'sync-status-msg ok';
        statusEl.textContent = `Synced ${newCount} transactions & ${state.data.budgets.length} budgets!`;
      }
      renderApp();
      if (!silent) {
        $('#data-hub-modal').classList.add('hidden');
        showToast(`Live sync complete (${newCount} rows)`);
      } else if (newCount !== prevCount) {
        const diff = newCount - prevCount;
        showToast(diff > 0 ? `Synced +${diff} new transaction${diff === 1 ? '' : 's'}!` : `Synced (${newCount} rows)`);
      }
    } catch (err) {
      if (!silent) {
        const msg = `Sync failed: ${err.message}. Check your Apps Script URL, deployment access ("Anyone"), and secret token.`;
        if (statusEl) {
          statusEl.className = 'sync-status-msg err';
          statusEl.textContent = msg;
        }
        showToast('Live sync failed — check Data & Sync');
      }
    } finally {
      if (spin) spin.classList.remove('spinning');
    }
  }

  function exportBundleJSON() {
    if (!state.data) {
      showToast('Nothing to export yet.');
      return;
    }
    const blob = new Blob([JSON.stringify(state.data, null, 2)], { type: 'application/json' });
    const url = URL.createObjectURL(blob);
    const a = document.createElement('a');
    a.href = url;
    a.download = `coinquest-backup-${new Date().toISOString().slice(0, 10)}.json`;
    a.click();
    URL.revokeObjectURL(url);
    showToast('Exported private JSON backup');
  }

  // Synthetic Demo Data (100% fake placeholder data for public preview)
  function loadSampleDemo() {
    const demo = {
      source: 'Sample Demo Ledger',
      exportedAt: new Date().toISOString(),
      budgets: [
        { month: '2026-12', category: 'Food & Dining', group: 'Food & Beverage', expenseType: 'Variable', budget: 4000 },
        { month: '2026-12', category: 'Transport', group: 'Commute & Transit', expenseType: 'Variable', budget: 600 },
        { month: '2026-12', category: 'Groceries', group: 'Daily Essentials', expenseType: 'Variable', budget: 500 },
        { month: '2026-12', category: 'Shopping', group: 'Personal & Retail', expenseType: 'Discretionary', budget: 1000 },
        { month: '2026-12', category: 'Recreation', group: 'Leisure', expenseType: 'Discretionary', budget: 1000 },
      ],
      transactions: [
        { date: '2026-12-01', vendor: 'Monthly Salary', paymentType: 'FPS / Bank Transfer', account: 'Bank', category: 'Income', amount: 25000, itemsSummary: 'December payroll' },
        { date: '2026-12-02', vendor: 'Matcha Ramen House', paymentType: 'Apple Pay', account: 'Mox', category: 'Food & Dining', amount: -420, itemsSummary: 'Ramen dinner with friends' },
        { date: '2026-12-02', vendor: 'Alex Split Payback', paymentType: 'Transfer', account: 'PayMe', category: 'Food & Dining', amount: 210, itemsSummary: 'Ramen dinner split' },
        { date: '2026-12-04', vendor: 'Fitness Club', paymentType: 'Online', account: 'Mox', category: 'Subscriptions & Bills', amount: -520, itemsSummary: 'Monthly gym membership' },
        { date: '2026-12-06', vendor: 'MTR & Bus', paymentType: 'Octopus', account: 'Octopus', category: 'Transport', amount: -145, itemsSummary: 'Weekly commute' },
        { date: '2026-12-08', vendor: 'Harbour Bistro', paymentType: 'Apple Pay', account: 'Mox', category: 'Food & Dining', amount: -880, itemsSummary: 'Birthday steak dinner' },
        { date: '2026-12-10', vendor: 'Vintage Thrift Studio', paymentType: 'Apple Pay', account: 'Mox', category: 'Shopping', amount: -640, itemsSummary: 'Winter jacket' },
        { date: '2026-12-12', vendor: 'Fresh Market', paymentType: 'Octopus', account: 'Octopus', category: 'Groceries', amount: -310, itemsSummary: 'Weekly produce & coffee' },
        { date: '2026-12-15', vendor: 'Indie Cinema', paymentType: 'Online', account: 'Mox', category: 'Recreation', amount: -360, itemsSummary: 'Ghibli marathon tickets' },
        { date: '2026-12-18', vendor: 'Uber', paymentType: 'Apple Pay', account: 'Mox', category: 'Transport', amount: -240, itemsSummary: 'Late night ride home' },
        { date: '2026-12-20', vendor: 'Bakery & Matcha', paymentType: 'Octopus', account: 'Octopus', category: 'Snack', amount: -95, itemsSummary: 'Pastry & latte' },
        { date: '2026-12-23', vendor: 'Friend PayMe', paymentType: 'Transfer', account: 'PayMe', category: 'Transfer', amount: 300, itemsSummary: 'Concert ticket share' },
        { date: '2026-12-25', vendor: 'Holiday Sushi Bar', paymentType: 'Apple Pay', account: 'Mox', category: 'Food & Dining', amount: -760, itemsSummary: 'Christmas Eve omakase' },
        { date: '2026-11-01', vendor: 'Monthly Salary', paymentType: 'FPS / Bank Transfer', account: 'Bank', category: 'Income', amount: 25000, itemsSummary: 'November payroll' },
        { date: '2026-11-12', vendor: 'Kowloon Grill', paymentType: 'Apple Pay', account: 'Mox', category: 'Food & Dining', amount: -950, itemsSummary: 'Team dinner' },
        { date: '2026-11-18', vendor: 'Department Store', paymentType: 'Apple Pay', account: 'Mox', category: 'Shopping', amount: -1120, itemsSummary: 'Sneakers & socks' },
      ],
    };
    saveStoredData(demo);
    clearAllFilters();
    state.selectedMonth = '2026-12';
    $('#data-hub-modal').classList.add('hidden');
    renderApp();
    showToast('Loaded sample demo data — import your CSV/JSON anytime!');
  }

  function clearAllFilters() {
    state.filters = { category: null, date: null, account: null, method: null };
    state.drilldownOpen = false;
    state.txPage = 1;
  }

  // =========================================================================
  // Event Wiring
  // =========================================================================
  function wireEvents() {
    // Theme Switcher
    $$('[data-theme-pick]').forEach((btn) => {
      btn.addEventListener('click', () => applyTheme(btn.dataset.themePick));
    });

    // Month Switcher
    $('#month-pills').addEventListener('click', (e) => {
      const btn = e.target.closest('[data-month]');
      if (!btn) return;
      state.selectedMonth = btn.dataset.month;
      state.filters.date = null;
      if (!state.filters.category) state.drilldownOpen = false;
      state.txPage = 1;
      renderApp();
    });

    // View Tabs
    $('#view-pills').addEventListener('click', (e) => {
      const btn = e.target.closest('[data-view]');
      if (!btn) return;
      state.activeView = btn.dataset.view;
      applyViewFilter();
    });

    // Active filter chips & clear buttons
    $('#active-filter-chips').addEventListener('click', (e) => {
      const btn = e.target.closest('[data-clear-filter]');
      if (!btn) return;
      state.filters[btn.dataset.clearFilter] = null;
      if (!state.filters.category && !state.filters.date) state.drilldownOpen = false;
      state.txPage = 1;
      renderDashboard();
    });

    $('#clear-filters-btn').addEventListener('click', () => {
      clearAllFilters();
      renderDashboard();
    });

    $('#clear-cat-btn').addEventListener('click', () => {
      state.filters.category = null;
      if (!state.filters.date) state.drilldownOpen = false;
      state.txPage = 1;
      renderDashboard();
    });

    $('#close-drilldown-btn').addEventListener('click', () => {
      state.drilldownOpen = false;
      $('#drilldown-spotlight').classList.add('hidden');
    });

    // Daily chart mode toggle
    $$('[data-daily-mode]').forEach((btn) => {
      btn.addEventListener('click', () => {
        state.dailyMode = btn.dataset.dailyMode;
        $$('[data-daily-mode]').forEach((b) => b.classList.toggle('active', b === btn));
        renderDashboard();
      });
    });

    // Cards mode toggle
    $$('[data-card-mode]').forEach((btn) => {
      btn.addEventListener('click', () => {
        state.cardMode = btn.dataset.cardMode;
        $$('[data-card-mode]').forEach((b) => b.classList.toggle('active', b === btn));
        renderDashboard();
      });
    });

    // Budget rules toggle
    $('#budget-rules-toggle').addEventListener('change', (e) => {
      state.useBudgetRules = e.target.checked;
      renderDashboard();
    });

    // Transaction scope tabs, search, sort, pagination
    $('#tx-scope-tabs').addEventListener('click', (e) => {
      const btn = e.target.closest('[data-scope]');
      if (!btn) return;
      state.txScope = btn.dataset.scope;
      state.txPage = 1;
      $$('#tx-scope-tabs .scope-tab').forEach((b) => b.classList.toggle('active', b === btn));
      renderDashboard();
    });

    $('#tx-search').addEventListener('input', (e) => {
      state.txSearch = e.target.value;
      state.txPage = 1;
      renderDashboard();
    });

    $('#tx-sort').addEventListener('change', (e) => {
      state.txSort = e.target.value;
      state.txPage = 1;
      renderDashboard();
    });

    $('#tx-prev-btn').addEventListener('click', () => {
      if (state.txPage > 1) {
        state.txPage--;
        renderDashboard();
      }
    });

    $('#tx-next-btn').addEventListener('click', () => {
      state.txPage++;
      renderDashboard();
    });

    $('#tx-showall-btn').addEventListener('click', () => {
      state.txShowAll = !state.txShowAll;
      state.txPage = 1;
      renderDashboard();
    });

    // Data Hub & Modals
    $('#open-data-hub-btn').addEventListener('click', () => openDataHub(false));
    $('#welcome-sync-btn').addEventListener('click', () => openDataHub(true));
    $('#quick-sync-btn').addEventListener('click', () => runLiveSync({ silent: false }));
    $('#show-script-guide-btn').addEventListener('click', () => {
      const d = $('#script-guide-details');
      d.open = !d.open;
    });

    $('#save-and-sync-btn').addEventListener('click', () => {
      const url = $('#sync-url-input').value.trim();
      const token = $('#sync-token-input').value.trim();
      saveSyncConfig({ url, token });
      runLiveSync();
    });

    $('#welcome-file-input').addEventListener('change', (e) => {
      handleFileImport(e.target.files);
      e.target.value = '';
    });
    $('#hub-file-input').addEventListener('change', (e) => {
      handleFileImport(e.target.files);
      e.target.value = '';
    });

    $('#welcome-demo-btn').addEventListener('click', loadSampleDemo);
    $('#load-demo-btn').addEventListener('click', loadSampleDemo);
    $('#export-bundle-btn').addEventListener('click', exportBundleJSON);

    $('#clear-data-btn').addEventListener('click', () => {
      safeLSRemove(STORAGE_DATA_KEY);
      idbDel(STORAGE_DATA_KEY);
      state.data = null;
      saveStateCacheMirror();
      clearAllFilters();
      $('#data-hub-modal').classList.add('hidden');
      renderApp();
      showToast('Cleared local browser data');
    });

    // Drag & drop anywhere on welcome dropzone
    const dz = $('#welcome-dropzone');
    ['dragenter', 'dragover'].forEach((ev) => {
      dz.addEventListener(ev, (e) => {
        e.preventDefault();
        dz.classList.add('drag-over');
      });
    });
    ['dragleave', 'drop'].forEach((ev) => {
      dz.addEventListener(ev, (e) => {
        e.preventDefault();
        dz.classList.remove('drag-over');
      });
    });
    dz.addEventListener('drop', (e) => handleFileImport(e.dataTransfer.files));

    // Close modals
    $$('[data-close-modal]').forEach((btn) => {
      btn.addEventListener('click', () => {
        $(`#${btn.dataset.closeModal}`).classList.add('hidden');
      });
    });
    $$('.modal-backdrop').forEach((backdrop) => {
      backdrop.addEventListener('click', (e) => {
        if (e.target === backdrop) backdrop.classList.add('hidden');
      });
    });
    document.addEventListener('keydown', (e) => {
      if (e.key === 'Escape') {
        $$('.modal-backdrop').forEach((m) => m.classList.add('hidden'));
      }
    });

    // Keep Daily Chart SVG crisp on viewport resize
    let resizeTimer;
    window.addEventListener('resize', () => {
      clearTimeout(resizeTimer);
      resizeTimer = setTimeout(() => {
        if (state.data) renderDashboard();
      }, 140);
    });
  }

  // =========================================================================
  // Boot
  // =========================================================================
  function consumeSetupHash() {
    if (!location.hash || !location.hash.startsWith('#setup=')) return false;
    try {
      const params = new URLSearchParams(location.hash.slice('#setup='.length));
      const url = (params.get('url') || '').trim();
      const token = (params.get('token') || '').trim();
      history.replaceState(null, '', location.pathname + location.search);
      if (url) {
        saveSyncConfig({ url, token });
        return true;
      }
    } catch {}
    return false;
  }

  async function init() {
    wireEvents();
    if (navigator.storage && navigator.storage.persist) {
      navigator.storage.persist().catch(() => {});
    }

    state.data = loadStoredData();
    applyTheme(state.theme);
    const shouldAutoSync = consumeSetupHash();
    renderApp();

    // Recover from IndexedDB / Cache API if iOS dropped localStorage on force-swipe
    const recovered = await hydrateDurableStorage();
    if (recovered) {
      applyTheme(state.theme);
      renderApp();
    }

    if (shouldAutoSync) {
      runLiveSync({ silent: false });
    } else if (state.syncConfig?.url) {
      // Automatically pull fresh transactions silently whenever the app launches
      runLiveSync({ silent: true });
    }

    // Also auto-sync silently when switching back to the app (throttled to 30s)
    document.addEventListener('visibilitychange', () => {
      if (document.visibilityState === 'visible' && state.syncConfig?.url) {
        if (Date.now() - lastAutoSyncAt > 30000) {
          runLiveSync({ silent: true });
        }
      }
    });

    if ('serviceWorker' in navigator && location.protocol.startsWith('http')) {
      navigator.serviceWorker.register('./sw.js').catch(() => {});
    }
  }

  document.addEventListener('DOMContentLoaded', init);
})();
