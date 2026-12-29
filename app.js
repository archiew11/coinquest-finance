/* ==========================================================================
   CoinQuest — Pure Studio Ghibli Field Finance Journal
   Durable IndexedDB + Photo Memories + Custom Covers/Wallpapers + Live Sync
   ========================================================================== */

(() => {
  'use strict';

  const STORAGE_DATA_KEY = 'coinquest_data_v1';
  const STORAGE_SYNC_KEY = 'coinquest_sync_v1';
  const STORAGE_PREFS_KEY = 'coinquest_prefs_v1';

  const IDB_NAME = 'coinquest-durable-db';
  const IDB_VERSION = 2;
  const IDB_KV_STORE = 'kv';
  const IDB_PHOTO_STORE = 'photos';

  const USER_CACHE_NAME = 'coinquest-user-state';
  const USER_CACHE_KEY = './__coinquest_state.json';

  const DEFAULT_HERO_ART = './assets/ghibli-meadow-hero.svg';

  const NON_EXPENSE_CATS = new Set(['Income', 'Internal Transfer', 'Transfer']);
  const NET_EXCLUDED_CATS = new Set(['Income', 'Internal Transfer']);

  // Pure Studio Ghibli Watercolor Palette
  const GHIBLI_PALETTE = [
    '#4e7a53', // moss sage
    '#d36b4b', // terracotta roof
    '#e3ae48', // sunlit ochre
    '#5792a8', // cerulean sky
    '#a45b74', // wild berry
    '#8a7da8', // wisteria dusk
    '#7aa35b', // meadow clover
    '#c4844e', // cedar wood
    '#4c7399', // mountain lake
    '#bc6c7c', // camellia petal
  ];

  const DEFAULT_CAPTIONS = {
    '2026-12': 'Cozy winter feasts, city breezes & little everyday joys',
    '2026-11': 'Golden autumn walks, warm meals & steady harvests',
    '2026-10': 'Crisp October days & first pages of the ledger',
    ALL: 'Every season, meal & journey captured in one quiet ledger',
  };

  // App State
  const state = {
    data: null,
    selectedMonth: null,
    activeView: 'all',
    dailyMode: 'area',
    cardMode: 'account',
    useBudgetRules: true,
    txScope: 'expenses',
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
    prefs: loadPrefs(), // { captions: {}, wallpaperBlur: 8, wallpaperVeil: 72 }
    photos: new Map(), // key -> { dataUrl, caption?, month?, date?, vendor?, amount?, bytes, savedAt }
  };

  const $ = (sel) => document.querySelector(sel);
  const $$ = (sel) => Array.from(document.querySelectorAll(sel));

  // =========================================================================
  // Durable Storage Engine (localStorage + IndexedDB + Cache API)
  // =========================================================================
  function safeLSGet(key) {
    try { return localStorage.getItem(key); } catch { return null; }
  }
  function safeLSSet(key, val) {
    try { localStorage.setItem(key, val); } catch {}
  }
  function safeLSRemove(key) {
    try { localStorage.removeItem(key); } catch {}
  }

  function openIDB() {
    return new Promise((resolve, reject) => {
      if (typeof indexedDB === 'undefined') return reject(new Error('No IDB'));
      const req = indexedDB.open(IDB_NAME, IDB_VERSION);
      req.onupgradeneeded = () => {
        const db = req.result;
        if (!db.objectStoreNames.contains(IDB_KV_STORE)) {
          db.createObjectStore(IDB_KV_STORE);
        }
        if (!db.objectStoreNames.contains(IDB_PHOTO_STORE)) {
          db.createObjectStore(IDB_PHOTO_STORE);
        }
      };
      req.onsuccess = () => resolve(req.result);
      req.onerror = () => reject(req.error);
    });
  }

  async function idbPut(storeName, key, val) {
    try {
      const db = await openIDB();
      await new Promise((resolve, reject) => {
        const tx = db.transaction(storeName, 'readwrite');
        tx.objectStore(storeName).put(val, key);
        tx.oncomplete = resolve;
        tx.onerror = () => reject(tx.error);
      });
    } catch {}
  }

  async function idbGet(storeName, key) {
    try {
      const db = await openIDB();
      return await new Promise((resolve, reject) => {
        const tx = db.transaction(storeName, 'readonly');
        const req = tx.objectStore(storeName).get(key);
        req.onsuccess = () => resolve(req.result ?? null);
        req.onerror = () => reject(req.error);
      });
    } catch {
      return null;
    }
  }

  async function idbDel(storeName, key) {
    try {
      const db = await openIDB();
      await new Promise((resolve, reject) => {
        const tx = db.transaction(storeName, 'readwrite');
        tx.objectStore(storeName).delete(key);
        tx.oncomplete = resolve;
        tx.onerror = () => reject(tx.error);
      });
    } catch {}
  }

  async function idbGetAllPhotos() {
    const map = new Map();
    try {
      const db = await openIDB();
      await new Promise((resolve, reject) => {
        const tx = db.transaction(IDB_PHOTO_STORE, 'readonly');
        const store = tx.objectStore(IDB_PHOTO_STORE);
        const req = store.openCursor();
        req.onsuccess = (ev) => {
          const cursor = ev.target.result;
          if (cursor) {
            map.set(cursor.key, cursor.value);
            cursor.continue();
          } else {
            resolve();
          }
        };
        req.onerror = () => reject(req.error);
      });
    } catch {}
    return map;
  }

  async function idbClearPhotos() {
    try {
      const db = await openIDB();
      await new Promise((resolve, reject) => {
        const tx = db.transaction(IDB_PHOTO_STORE, 'readwrite');
        tx.objectStore(IDB_PHOTO_STORE).clear();
        tx.oncomplete = resolve;
        tx.onerror = () => reject(tx.error);
      });
    } catch {}
  }

  async function saveStateCacheMirror() {
    try {
      if (typeof caches === 'undefined') return;
      const cache = await caches.open(USER_CACHE_NAME);
      const snapshot = {
        syncConfig: state.syncConfig || {},
        prefs: state.prefs || {},
        data: state.data || null,
      };
      await cache.put(
        USER_CACHE_KEY,
        new Response(JSON.stringify(snapshot), { headers: { 'Content-Type': 'application/json' } })
      );
    } catch {}
  }

  async function loadStateCacheMirror() {
    try {
      if (typeof caches === 'undefined') return null;
      const cache = await caches.open(USER_CACHE_NAME);
      const res = await cache.match(USER_CACHE_KEY);
      return res ? await res.json() : null;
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
    idbPut(IDB_KV_STORE, STORAGE_SYNC_KEY, state.syncConfig);
    saveStateCacheMirror();
    updateQuickSyncButton();
  }

  function loadPrefs() {
    try {
      const p = JSON.parse(safeLSGet(STORAGE_PREFS_KEY) || '{}');
      return {
        captions: p.captions || {},
        wallpaperBlur: Number.isFinite(p.wallpaperBlur) ? p.wallpaperBlur : 8,
        wallpaperVeil: Number.isFinite(p.wallpaperVeil) ? p.wallpaperVeil : 72,
      };
    } catch {
      return { captions: {}, wallpaperBlur: 8, wallpaperVeil: 72 };
    }
  }

  function savePrefs() {
    safeLSSet(STORAGE_PREFS_KEY, JSON.stringify(state.prefs));
    idbPut(IDB_KV_STORE, STORAGE_PREFS_KEY, state.prefs);
    saveStateCacheMirror();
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
    idbPut(IDB_KV_STORE, STORAGE_DATA_KEY, state.data);
    saveStateCacheMirror();
  }

  async function hydrateDurableStorage() {
    const [idbSync, idbData, idbPrefs, photoMap] = await Promise.all([
      idbGet(IDB_KV_STORE, STORAGE_SYNC_KEY),
      idbGet(IDB_KV_STORE, STORAGE_DATA_KEY),
      idbGet(IDB_KV_STORE, STORAGE_PREFS_KEY),
      idbGetAllPhotos(),
    ]);

    state.photos = photoMap;
    let changed = photoMap.size > 0;

    let mirror = null;
    if ((!state.data && !idbData) || (!state.syncConfig?.url && !idbSync?.url)) {
      mirror = await loadStateCacheMirror();
    }

    if (idbPrefs || mirror?.prefs) {
      const src = idbPrefs || mirror.prefs;
      state.prefs = {
        captions: { ...(src.captions || {}), ...(state.prefs.captions || {}) },
        wallpaperBlur: src.wallpaperBlur ?? state.prefs.wallpaperBlur,
        wallpaperVeil: src.wallpaperVeil ?? state.prefs.wallpaperVeil,
      };
      safeLSSet(STORAGE_PREFS_KEY, JSON.stringify(state.prefs));
      changed = true;
    }

    if (!state.syncConfig?.url) {
      const recoveredSync = idbSync?.url ? idbSync : mirror?.syncConfig?.url ? mirror.syncConfig : null;
      if (recoveredSync) {
        state.syncConfig = recoveredSync;
        safeLSSet(STORAGE_SYNC_KEY, JSON.stringify(recoveredSync));
        changed = true;
      }
    }

    if (!state.data) {
      const recoveredData = Array.isArray(idbData?.transactions)
        ? idbData
        : Array.isArray(mirror?.data?.transactions)
        ? mirror.data
        : null;
      if (recoveredData) {
        state.data = normalizeBundle(recoveredData);
        safeLSSet(STORAGE_DATA_KEY, JSON.stringify(state.data));
        changed = true;
      }
    }

    // Backfill durable stores if data existed only in localStorage
    if (state.syncConfig?.url && !idbSync?.url) {
      idbPut(IDB_KV_STORE, STORAGE_SYNC_KEY, state.syncConfig);
      saveStateCacheMirror();
    }
    if (state.data && !idbData) {
      idbPut(IDB_KV_STORE, STORAGE_DATA_KEY, state.data);
      saveStateCacheMirror();
    }

    return changed;
  }

  // =========================================================================
  // Photo Engine (Auto-Compress to Compact JPEG -> Private IndexedDB)
  // =========================================================================
  function txPhotoKey(tx) {
    const v = String(tx.vendor || '').trim().toLowerCase().slice(0, 28);
    return `tx:${tx.date}|${v}|${Math.round((Number(tx.amount) || 0) * 100)}`;
  }

  function coverPhotoKey(month) {
    return `cover:${month || 'ALL'}`;
  }

  function compressImageFile(file, maxDim = 1200, quality = 0.82) {
    return new Promise((resolve, reject) => {
      const reader = new FileReader();
      reader.onerror = () => reject(new Error('Could not read photo'));
      reader.onload = () => {
        const img = new Image();
        img.onerror = () => reject(new Error('Unsupported image format'));
        img.onload = () => {
          let w = img.naturalWidth || img.width;
          let h = img.naturalHeight || img.height;
          if (w > maxDim || h > maxDim) {
            if (w >= h) {
              h = Math.round((h * maxDim) / w);
              w = maxDim;
            } else {
              w = Math.round((w * maxDim) / h);
              h = maxDim;
            }
          }
          const canvas = document.createElement('canvas');
          canvas.width = w;
          canvas.height = h;
          const ctx = canvas.getContext('2d');
          ctx.drawImage(img, 0, 0, w, h);
          const dataUrl = canvas.toDataURL('image/jpeg', quality);
          const bytes = Math.round((dataUrl.length * 3) / 4);
          resolve({ dataUrl, bytes, width: w, height: h });
        };
        img.src = reader.result;
      };
      reader.readAsDataURL(file);
    });
  }

  async function savePhotoRecord(key, record) {
    state.photos.set(key, record);
    await idbPut(IDB_PHOTO_STORE, key, record);
  }

  async function deletePhotoRecord(key) {
    state.photos.delete(key);
    await idbDel(IDB_PHOTO_STORE, key);
  }

  function applyWallpaperUI() {
    const wp = state.photos.get('wallpaper:main');
    const layer = $('#wallpaper-layer');
    const imgEl = $('#wallpaper-img');
    const veilEl = $('#wallpaper-veil');
    const clearBtn = $('#clear-wallpaper-btn');

    if (!wp || !wp.dataUrl) {
      layer.classList.add('hidden');
      if (clearBtn) clearBtn.classList.add('hidden');
      return;
    }

    imgEl.style.backgroundImage = `url("${wp.dataUrl}")`;
    imgEl.style.filter = `blur(${state.prefs.wallpaperBlur}px)`;
    const alpha = Math.min(0.95, Math.max(0.25, state.prefs.wallpaperVeil / 100));
    veilEl.style.background = `rgba(246, 239, 224, ${alpha.toFixed(2)})`;
    layer.classList.remove('hidden');
    if (clearBtn) clearBtn.classList.remove('hidden');
  }

  function updateStorageMeter() {
    const el = $('#storage-meter-text');
    if (!el) return;
    let totalBytes = 0;
    let count = 0;
    for (const rec of state.photos.values()) {
      count++;
      totalBytes += rec?.bytes || Math.round(((rec?.dataUrl || '').length * 3) / 4);
    }
    const mb = (totalBytes / (1024 * 1024)).toFixed(2);
    el.textContent = count
      ? `${count} photo${count === 1 ? '' : 's'} saved privately in IndexedDB (${mb} MB used · auto-compressed for ~2,000+ photo capacity).`
      : '0 photos saved yet — your iPhone IndexedDB supports 500 MB+ (~2,000+ auto-compressed photos) privately on-device.';
  }

  // =========================================================================
  // Helpers & Parsers
  // =========================================================================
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
    if (signed) return `${num >= 0 ? '+' : '-'}HK$${abs}`;
    return `${num < 0 ? '-' : ''}HK$${abs}`;
  }

  function fmtShortHKD(val) {
    const abs = Math.abs(Number(val) || 0);
    if (abs >= 1000) return `$${(abs / 1000).toFixed(1)}k`;
    return `$${Math.round(abs)}`;
  }

  function fmtMonthLabel(ym, long = false) {
    if (ym === 'ALL') return 'All Seasons';
    const [y, m] = ym.split('-').map(Number);
    if (!y || !m) return ym;
    const d = new Date(y, m - 1, 1);
    return d.toLocaleDateString('en-US', { month: long ? 'long' : 'short', year: 'numeric' });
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
    const map = {
      'food & dining': 'Food & Dining',
      transport: 'Transport',
      groceries: 'Groceries',
      shopping: 'Shopping',
      recreation: 'Recreation',
      'subscriptions & bills': 'Subscriptions & Bills',
      snack: 'Snack',
      snacks: 'Snack',
      other: 'Other',
      others: 'Other',
      income: 'Income',
      transfer: 'Transfer',
      'internal transfer': 'Internal Transfer',
    };
    return map[trimmed.toLowerCase()] || trimmed;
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
    if (/^\d{4}-\d{2}-\d{2}/.test(s)) return s.slice(0, 10);
    const ymd = s.match(/^(\d{4})\/(\d{1,2})\/(\d{1,2})/);
    if (ymd) return `${ymd[1]}-${ymd[2].padStart(2, '0')}-${ymd[3].padStart(2, '0')}`;
    const dmy = s.match(/^(\d{1,2})\/(\d{1,2})\/(\d{4})/);
    if (dmy) return `${dmy[3]}-${dmy[2].padStart(2, '0')}-${dmy[1].padStart(2, '0')}`;
    if (/^\d{5}$/.test(s)) {
      const dt = new Date(Date.UTC(1899, 11, 30) + Number(s) * 86400000);
      return dt.toISOString().slice(0, 10);
    }
    const parsed = new Date(s);
    if (!Number.isNaN(parsed.getTime())) return parsed.toISOString().slice(0, 10);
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
      source: bundle.source || 'My_Finance_Tracker',
      exportedAt: bundle.exportedAt || new Date().toISOString(),
      transactions: txs,
      budgets,
    };
  }

  function parseCSV(text) {
    const rows = [];
    let row = [];
    let field = '';
    let inQuotes = false;
    const s = text.replace(/^\uFEFF/, '');

    for (let i = 0; i < s.length; i++) {
      const ch = s[i];
      if (inQuotes) {
        if (ch === '"' && s[i + 1] === '"') { field += '"'; i++; }
        else if (ch === '"') inQuotes = false;
        else field += ch;
      } else {
        if (ch === '"') inQuotes = true;
        else if (ch === ',') { row.push(field); field = ''; }
        else if (ch === '\r') { if (s[i + 1] === '\n') i++; row.push(field); rows.push(row); row = []; field = ''; }
        else if (ch === '\n') { row.push(field); rows.push(row); row = []; field = ''; }
        else field += ch;
      }
    }
    if (field.length > 0 || row.length > 0) { row.push(field); rows.push(row); }
    if (rows.length < 2) return [];
    const headers = rows[0].map((h) => h.trim());
    return rows.slice(1).map((r) => {
      const obj = {};
      headers.forEach((h, idx) => { obj[h] = r[idx] ?? ''; });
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

  function getCategoryColor(cat, allCats) {
    const idx = allCats.indexOf(cat);
    if (idx >= 0) return GHIBLI_PALETTE[idx % GHIBLI_PALETTE.length];
    let hash = 0;
    for (let i = 0; i < cat.length; i++) hash = (hash * 31 + cat.charCodeAt(i)) >>> 0;
    return GHIBLI_PALETTE[hash % GHIBLI_PALETTE.length];
  }

  // =========================================================================
  // Metrics & Filtering Engine
  // =========================================================================
  function getAvailableMonths() {
    if (!state.data) return [];
    return Array.from(new Set(state.data.transactions.map((t) => t.month))).sort().reverse();
  }

  function getPreviousMonth(ym) {
    if (!ym || ym === 'ALL') return null;
    const months = getAvailableMonths();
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
    let income = 0, incomeCount = 0, grossExpense = 0, expenseCount = 0;
    let netSum = 0, categoryCredits = 0, transferIn = 0, transferOut = 0;

    for (const t of txs) {
      if (t.category === 'Income' && t.amount > 0) { income += t.amount; incomeCount++; }
      if (!NON_EXPENSE_CATS.has(t.category)) {
        if (t.amount < 0) { grossExpense += Math.abs(t.amount); expenseCount++; }
        else if (t.amount > 0) categoryCredits += t.amount;
      }
      if (t.category === 'Transfer') {
        if (t.amount > 0) transferIn += t.amount;
        else if (t.amount < 0) transferOut += Math.abs(t.amount);
      }
      if (!NET_EXCLUDED_CATS.has(t.category)) netSum += t.amount;
    }

    return {
      income, incomeCount, grossExpense, expenseCount,
      netExpense: -netSum,
      categoryCredits, transferIn, transferOut,
      netTransferOffset: transferIn - transferOut,
    };
  }

  function hasActiveFilters() {
    const f = state.filters;
    return Boolean(f.category || f.date || f.account || f.method);
  }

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
      return Math.abs(nonUberPasmo) + Math.max(0, Math.abs(uberNet) - 500);
    }
    return Math.abs(domestic.reduce((s, t) => s + t.amount, 0));
  }

  // =========================================================================
  // Rendering
  // =========================================================================
  function renderApp() {
    updateQuickSyncButton();
    applyWallpaperUI();

    if (!state.data || !state.data.transactions.length) {
      $('#empty-state').classList.remove('hidden');
      $('#dashboard-root').classList.add('hidden');
      $('#month-pills').innerHTML = '';
      $('#dataset-status').textContent = 'Private Ghibli Finance Journal';
      return;
    }

    $('#empty-state').classList.add('hidden');
    $('#dashboard-root').classList.remove('hidden');

    const months = getAvailableMonths();
    if (!state.selectedMonth || (state.selectedMonth !== 'ALL' && !months.includes(state.selectedMonth))) {
      state.selectedMonth = months.includes('2026-12') ? '2026-12' : months[0];
    }

    $('#dataset-status').textContent = `${state.data.source} · ${state.data.transactions.length} entries`;

    renderMonthPills(months);
    renderDashboard();
  }

  function renderMonthPills(months) {
    const items = [...months, 'ALL'];
    $('#month-pills').innerHTML = items
      .map((m) => `<button class="month-pill ${state.selectedMonth === m ? 'active' : ''}" data-month="${m}">${escapeHtml(fmtMonthLabel(m))}</button>`)
      .join('');
  }

  function applyViewFilter() {
    const v = state.activeView;
    $$('[data-panel-group]').forEach((el) => {
      const grp = el.dataset.panelGroup;
      if (v === 'all') {
        if (el.id === 'drilldown-spotlight') return;
        el.classList.remove('hidden');
      } else {
        if (el.id === 'drilldown-spotlight') {
          el.classList.toggle('hidden', v !== 'core' || !state.drilldownOpen);
          return;
        }
        el.classList.toggle('hidden', grp !== v);
      }
    });
    $$('.view-pill').forEach((btn) => btn.classList.toggle('active', btn.dataset.view === v));
  }

  function renderDashboard() {
    const monthTxs = getMonthTransactions(state.selectedMonth);
    const filteredTxs = applyCrossFilters(monthTxs);
    const prevMonth = getPreviousMonth(state.selectedMonth);
    const prevTxs = prevMonth ? applyCrossFilters(getMonthTransactions(prevMonth)) : null;

    const expOnlyMonth = monthTxs.filter((t) => !NON_EXPENSE_CATS.has(t.category) && t.amount < 0);
    const catTotalsMap = new Map();
    for (const t of expOnlyMonth) {
      catTotalsMap.set(t.category, (catTotalsMap.get(t.category) || 0) + Math.abs(t.amount));
    }
    const allCatsSorted = Array.from(catTotalsMap.entries())
      .sort((a, b) => b[1] - a[1])
      .map(([c]) => c);

    renderHeroPostcard(monthTxs);
    renderFilterBar(filteredTxs);
    renderKPIs(filteredTxs, prevTxs, prevMonth);
    renderDonut(monthTxs, allCatsSorted);
    renderDailyChart(monthTxs, allCatsSorted);
    renderDrilldown(monthTxs, allCatsSorted);
    renderMemoriesStrip(monthTxs);
    renderTransactions(filteredTxs, allCatsSorted);
    renderBudgets(monthTxs, allCatsSorted);
    renderCardsBreakdown(monthTxs);
    renderCashflowBridge(filteredTxs);
    applyViewFilter();
  }

  // ---------------- Hero Storybook Postcard ----------------
  function renderHeroPostcard(monthTxs) {
    const ym = state.selectedMonth;
    const coverRec = state.photos.get(coverPhotoKey(ym));
    const imgEl = $('#hero-cover-img');
    const resetBtn = $('#hero-cover-reset-btn');

    if (coverRec?.dataUrl) {
      imgEl.src = coverRec.dataUrl;
      resetBtn.classList.remove('hidden');
    } else {
      imgEl.src = DEFAULT_HERO_ART;
      resetBtn.classList.add('hidden');
    }

    const uniqueDays = new Set(monthTxs.map((t) => t.date)).size;
    $('#hero-stamp').textContent = `${fmtMonthLabel(ym).toUpperCase()} · ${monthTxs.length} ENTRIES · ${uniqueDays} DAYS`;
    $('#hero-month-heading').textContent = fmtMonthLabel(ym, true);

    const savedCaption = state.prefs.captions?.[ym];
    $('#hero-caption').textContent = savedCaption || DEFAULT_CAPTIONS[ym] || 'Tap the pencil to write a note for this month...';
  }

  function renderFilterBar(filteredTxs) {
    const bar = $('#active-filter-bar');
    if (!hasActiveFilters()) { bar.classList.add('hidden'); return; }
    bar.classList.remove('hidden');

    const chips = [];
    if (state.filters.category) chips.push(`<button class="filter-chip" data-clear-filter="category">Category: ${escapeHtml(state.filters.category)} ✕</button>`);
    if (state.filters.date) chips.push(`<button class="filter-chip" data-clear-filter="date">Date: ${escapeHtml(fmtDayLabel(state.filters.date))} ✕</button>`);
    if (state.filters.account) chips.push(`<button class="filter-chip" data-clear-filter="account">Card: ${escapeHtml(state.filters.account)} ✕</button>`);
    if (state.filters.method) chips.push(`<button class="filter-chip" data-clear-filter="method">Method: ${escapeHtml(state.filters.method)} ✕</button>`);
    $('#active-filter-chips').innerHTML = chips.join('');

    const expSum = filteredTxs
      .filter((t) => !NON_EXPENSE_CATS.has(t.category) && t.amount < 0)
      .reduce((s, t) => s + Math.abs(t.amount), 0);
    $('#active-filter-summary').textContent = `${filteredTxs.length} rows · ${fmtHKD(expSum)} spend`;
  }

  function setDeltaBadge(el, curr, prev, prevLabel, higherIsGood) {
    if (prev === null || prev === undefined || prev === 0) {
      el.className = 'delta-pill';
      el.textContent = prevLabel ? `vs ${fmtMonthLabel(prevLabel)}: —` : 'Full journal period';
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

  // ---------------- Meadow Category Donut ----------------
  function renderDonut(monthTxs, allCatsSorted) {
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
      <svg viewBox="0 0 220 220" role="img" aria-label="Meadow Category Donut">
        <circle cx="${cx}" cy="${cy}" r="${r}" fill="none" stroke="rgba(215, 202, 176, 0.4)" stroke-width="${sw}" />
        <g transform="rotate(-90 ${cx} ${cy})">${slicesSvg}</g>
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
          </button>`;
      })
      .join('');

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

    wrap.querySelectorAll('[data-cat]').forEach((el) => el.addEventListener('click', () => onCatClick(el.dataset.cat)));
    legend.querySelectorAll('[data-cat]').forEach((el) => el.addEventListener('click', () => onCatClick(el.dataset.cat)));
  }

  // ---------------- Sunlit Rolling-Hills Daily Expense Chart ----------------
  function renderDailyChart(monthTxs, allCatsSorted) {
    const baseTxs = applyCrossFilters(monthTxs, { ignoreDate: true })
      .filter((t) => !NON_EXPENSE_CATS.has(t.category) && t.amount < 0);

    const wrap = $('#daily-chart-wrap');
    const tooltip = $('#chart-tooltip');
    tooltip.classList.add('hidden');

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
      wrap.innerHTML = `<div style="display:grid;place-items:center;height:240px;color:var(--text-muted);font-size:0.84rem;">No daily expenses in view</div>`;
      return;
    }

    const W = Math.max(320, Math.round(wrap.clientWidth || 640));
    const H = 245;
    const padL = 48, padR = 22, padT = 20, padB = 34;
    const plotW = W - padL - padR;
    const plotH = H - padT - padB;

    const maxVal = Math.max(...days.map((d) => d.total), 100);
    const niceMax = Math.ceil(maxVal / 200) * 200;

    const lineColor = state.filters.category
      ? getCategoryColor(state.filters.category, allCatsSorted)
      : '#4b7851';

    const xFor = (i) => (days.length === 1 ? padL + plotW / 2 : padL + (i / (days.length - 1)) * plotW);
    const yFor = (v) => padT + plotH - (v / niceMax) * plotH;

    // Painted Ghibli sky wash + miniature clouds inside chart plot
    const skyBackdrop = `
      <defs>
        <linearGradient id="chartSky" x1="0" y1="0" x2="0" y2="1">
          <stop offset="0%" stop-color="#dfeef3" stop-opacity="0.62"/>
          <stop offset="55%" stop-color="#f5efdb" stop-opacity="0.45"/>
          <stop offset="100%" stop-color="#f9f5e8" stop-opacity="0.1"/>
        </linearGradient>
        <linearGradient id="hillFill" x1="0" y1="0" x2="0" y2="1">
          <stop offset="0%" stop-color="${lineColor}" stop-opacity="0.44"/>
          <stop offset="65%" stop-color="#b5c98a" stop-opacity="0.22"/>
          <stop offset="100%" stop-color="${lineColor}" stop-opacity="0.04"/>
        </linearGradient>
      </defs>
      <rect x="${padL}" y="${padT}" width="${plotW}" height="${plotH}" rx="12" fill="url(#chartSky)" />
      <g fill="#fffdf7" opacity="0.78">
        <ellipse cx="${padL + plotW * 0.22}" cy="${padT + 26}" rx="34" ry="11"/>
        <circle cx="${padL + plotW * 0.20}" cy="${padT + 20}" r="12"/>
        <circle cx="${padL + plotW * 0.24}" cy="${padT + 21}" r="10"/>
        <ellipse cx="${padL + plotW * 0.76}" cy="${padT + 34}" rx="30" ry="9"/>
        <circle cx="${padL + plotW * 0.75}" cy="${padT + 29}" r="11"/>
      </g>
    `;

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

    const maxLabels = W < 440 ? 5 : 7;
    const step = Math.max(1, Math.ceil(days.length / maxLabels));
    const minEndGap = Math.max(3, Math.ceil(step * 0.65));
    const xLabelsSvg = days
      .map((d, i) => {
        const isLast = i === days.length - 1;
        if (!isLast && i % step !== 0) return '';
        if (!isLast && days.length - 1 - i < minEndGap) return '';
        const anchor = isLast ? 'end' : i === 0 ? 'start' : 'middle';
        return `<text class="axis-label" x="${xFor(i)}" y="${H - 10}" text-anchor="${anchor}">${escapeHtml(fmtDayLabel(d.date))}</text>`;
      })
      .join('');

    let mainSeriesSvg = '';
    const activeDate = state.filters.date;

    if (state.dailyMode === 'area') {
      const pts = days.map((d, i) => `${xFor(i).toFixed(1)},${yFor(d.total).toFixed(1)}`).join(' ');
      const areaPts = `${xFor(0).toFixed(1)},${yFor(0).toFixed(1)} ${pts} ${xFor(days.length - 1).toFixed(1)},${yFor(0).toFixed(1)}`;
      mainSeriesSvg = `
        <polygon points="${areaPts}" fill="url(#hillFill)" />
        <polyline points="${pts}" fill="none" stroke="${lineColor}" stroke-width="2.6" stroke-linejoin="round" stroke-linecap="round" />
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
          return `<rect class="day-bar ${isDim ? 'dimmed' : ''}" data-day="${d.date}" x="${x.toFixed(1)}" y="${y.toFixed(1)}" width="${barW.toFixed(1)}" height="${h.toFixed(1)}" rx="5" fill="${lineColor}" />`;
        })
        .join('');
    }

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
            ? `<circle class="day-dot" data-day="${d.date}" cx="${cx.toFixed(1)}" cy="${cy.toFixed(1)}" r="${isSelected ? 6.5 : 3.7}" fill="${isSelected ? '#ffe082' : lineColor}" stroke="${isSelected ? '#4e7a53' : '#fffcf4'}" stroke-width="${isSelected ? 2.5 : 1.4}" />`
            : '';
        return `
          ${selectedLine}
          <rect class="day-hit" data-day="${d.date}" x="${hitX.toFixed(1)}" y="${padT}" width="${colW.toFixed(1)}" height="${plotH}" />
          ${dot}
        `;
      })
      .join('');

    wrap.innerHTML = `
      <svg viewBox="0 0 ${W} ${H}" role="img" aria-label="Sunlit Hills Daily Expense Chart">
        ${skyBackdrop}
        ${gridSvg}
        ${mainSeriesSvg}
        ${xLabelsSvg}
        ${hitsAndDots}
      </svg>
    `;

    const panelEl = $('.daily-panel');
    wrap.querySelectorAll('[data-day]').forEach((el) => {
      const iso = el.dataset.day;
      const dayObj = days.find((d) => d.date === iso);
      if (!dayObj) return;

      el.addEventListener('mouseenter', (ev) => {
        tooltip.innerHTML = `
          <strong>${escapeHtml(fmtFullDate(dayObj.date))}</strong>
          <span class="tt-amt">${fmtHKD(dayObj.total)}</span> · ${dayObj.count} ${dayObj.count === 1 ? 'expense' : 'expenses'}
          <span class="tt-hint">Tap to open day's entries</span>
        `;
        tooltip.classList.remove('hidden');
        const rect = panelEl.getBoundingClientRect();
        const x = Math.min(Math.max(ev.clientX - rect.left - 75, 12), rect.width - 180);
        const y = Math.max(ev.clientY - rect.top - 78, 10);
        tooltip.style.left = `${x}px`;
        tooltip.style.top = `${y}px`;
      });

      el.addEventListener('mouseleave', () => tooltip.classList.add('hidden'));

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
      listEl.innerHTML = `<div style="color:var(--text-muted);font-size:0.84rem;">No entries for this selection.</div>`;
    } else {
      listEl.innerHTML = matching
        .map((t) => {
          const color = getCategoryColor(t.category, allCatsSorted);
          const isPos = t.amount > 0;
          const hasPhoto = state.photos.has(txPhotoKey(t));
          return `
            <div class="drilldown-item" data-tx-id="${t.id}">
              <div class="drilldown-item-top">
                <span class="drilldown-vendor">${hasPhoto ? '📷 ' : ''}${escapeHtml(t.vendor)}</span>
                <span class="drilldown-amt" style="color:${isPos ? 'var(--good)' : 'var(--text-main)'}">${fmtHKD(t.amount, isPos)}</span>
              </div>
              <span class="drilldown-meta">
                <span style="color:${color}">●</span> ${escapeHtml(t.category)} · ${escapeHtml(fmtDayLabel(t.date))} · ${escapeHtml(t.account)}
              </span>
              ${t.itemsSummary ? `<span class="drilldown-meta">${escapeHtml(t.itemsSummary)}</span>` : ''}
            </div>`;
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

  // ---------------- Polaroid Photo Memories Scrapbook ----------------
  function renderMemoriesStrip(monthTxs) {
    const strip = $('#polaroid-strip');
    const items = [];

    for (const t of monthTxs) {
      const key = txPhotoKey(t);
      const photo = state.photos.get(key);
      if (photo?.dataUrl) {
        items.push({ tx: t, photo, key });
      }
    }

    items.sort((a, b) => b.tx.date.localeCompare(a.tx.date));

    if (!items.length) {
      strip.innerHTML = `
        <div class="polaroid-empty">
          <p><strong>No photo memories in ${escapeHtml(fmtMonthLabel(state.selectedMonth))} yet.</strong><br/>
          Tap <strong>+ Add Memory</strong> (or tap any receipt in your ledger below) to pin a meal, trip, or receipt Polaroid here.</p>
          <button class="btn btn-primary btn-sm" id="empty-add-mem-btn">📷 Pin First Memory</button>
        </div>
      `;
      const btn = $('#empty-add-mem-btn');
      if (btn) btn.addEventListener('click', openAddMemoryModal);
      return;
    }

    const tilts = ['-1.8deg', '1.3deg', '-0.9deg', '1.7deg', '-1.4deg'];
    strip.innerHTML = items
      .map(({ tx, photo }, idx) => `
        <article class="polaroid-card" style="--tilt:${tilts[idx % tilts.length]}" data-tx-id="${tx.id}">
          <img class="polaroid-photo" src="${photo.dataUrl}" alt="${escapeHtml(tx.vendor)}" loading="lazy" />
          <p class="polaroid-caption">${escapeHtml(photo.caption || tx.vendor)}</p>
          <div class="polaroid-meta">
            <span>${escapeHtml(fmtDayLabel(tx.date))}</span>
            <span>${fmtHKD(Math.abs(tx.amount)).replace('HK$', '$')}</span>
          </div>
        </article>
      `)
      .join('');

    strip.querySelectorAll('[data-tx-id]').forEach((el) => {
      el.addEventListener('click', () => {
        const tx = state.data.transactions.find((x) => String(x.id) === el.dataset.txId);
        if (tx) openTxModal(tx);
      });
    });
  }

  // ---------------- Field Receipt Ledger ----------------
  function renderTransactions(filteredTxs, allCatsSorted) {
    let rows = filteredTxs.filter((t) => {
      if (state.txScope === 'expenses') return !NON_EXPENSE_CATS.has(t.category) && t.amount < 0;
      if (state.txScope === 'credits') return t.category === 'Income' || (!NON_EXPENSE_CATS.has(t.category) && t.amount > 0);
      if (state.txScope === 'transfers') return t.category === 'Transfer' || t.category === 'Internal Transfer';
      return true;
    });

    const q = state.txSearch.trim().toLowerCase();
    if (q) {
      rows = rows.filter((t) =>
        `${t.vendor} ${t.itemsSummary} ${t.category} ${t.account} ${t.paymentType} ${t.date}`.toLowerCase().includes(q)
      );
    }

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
          const photo = state.photos.get(txPhotoKey(t));
          return `
            <tr data-tx-id="${t.id}">
              <td class="tx-date-cell">${escapeHtml(fmtDayLabel(t.date))}</td>
              <td>
                <div class="tx-vendor-row">
                  ${photo?.dataUrl ? `<img class="tx-mini-thumb" src="${photo.dataUrl}" alt="" />` : ''}
                  <div>
                    <span class="tx-vendor-name">${escapeHtml(t.vendor)}</span>
                    ${t.itemsSummary ? `<span class="tx-item-sub">${escapeHtml(t.itemsSummary)}</span>` : ''}
                  </div>
                </div>
              </td>
              <td>
                <span class="cat-badge">
                  <span class="cat-dot-sm" style="background:${color}"></span>${escapeHtml(t.category)}
                </span>
              </td>
              <td style="font-size:0.78rem;color:var(--text-muted);white-space:nowrap;">
                ${escapeHtml(t.account)} · ${escapeHtml(t.paymentType)}
              </td>
              <td class="num-col">
                <span class="tx-amt ${isPos ? 'pos' : 'neg'}">${displayAmt}</span>
                ${t.foreignCurrency ? `<span class="fx-tag">${escapeHtml(t.foreignCurrency)}</span>` : ''}
              </td>
            </tr>`;
        })
        .join('');

      mobileList.innerHTML = pageRows
        .map((t) => {
          const color = getCategoryColor(t.category, allCatsSorted);
          const isPos = t.amount > 0;
          const displayAmt = state.txScope === 'expenses' ? fmtHKD(Math.abs(t.amount)) : fmtHKD(t.amount, isPos);
          const photo = state.photos.get(txPhotoKey(t));
          return `
            <div class="tx-m-card" data-tx-id="${t.id}">
              <div class="tx-m-top">
                <div class="tx-vendor-row">
                  ${photo?.dataUrl ? `<img class="tx-mini-thumb" src="${photo.dataUrl}" alt="" />` : ''}
                  <span class="tx-vendor-name">${escapeHtml(t.vendor)}</span>
                </div>
                <span class="tx-amt ${isPos ? 'pos' : 'neg'}">${displayAmt}</span>
              </div>
              ${t.itemsSummary ? `<span class="tx-item-sub">${escapeHtml(t.itemsSummary)}</span>` : ''}
              <div class="tx-m-bot">
                <span class="cat-badge" style="padding:2px 7px;font-size:0.7rem;">
                  <span class="cat-dot-sm" style="background:${color}"></span>${escapeHtml(t.category)}
                </span>
                <span>${escapeHtml(fmtDayLabel(t.date))} · ${escapeHtml(t.account)}</span>
              </div>
            </div>`;
        })
        .join('');

      const wireRow = (el) => el.addEventListener('click', () => {
        const tx = state.data.transactions.find((x) => String(x.id) === el.dataset.txId);
        if (tx) openTxModal(tx);
      });
      tbody.querySelectorAll('[data-tx-id]').forEach(wireRow);
      mobileList.querySelectorAll('[data-tx-id]').forEach(wireRow);
    }

    $('#tx-page-info').textContent = rows.length ? `${startIdx + 1} - ${endIdx} / ${rows.length}` : '0 / 0';
    $('#tx-prev-btn').disabled = state.txShowAll || state.txPage <= 1;
    $('#tx-next-btn').disabled = state.txShowAll || state.txPage >= totalPages;
    $('#tx-showall-btn').textContent = state.txShowAll ? 'Paginate' : 'Show all';
  }

  // ---------------- Monthly Harvest Budgets ----------------
  function renderBudgets(monthTxs, allCatsSorted) {
    const budgets = state.data.budgets || [];
    const targetMonth = state.selectedMonth === 'ALL' ? '2026-12' : state.selectedMonth;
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
      listEl.innerHTML = `<div style="color:var(--text-muted);font-size:0.85rem;">No budget targets loaded.</div>`;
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

    summaryEl.innerHTML = `
      <div class="budget-stat"><span class="budget-stat-label">Total Budget</span><span class="budget-stat-val">${fmtHKD(totalBudget)}</span></div>
      <div class="budget-stat"><span class="budget-stat-label">Budgeted Spent</span><span class="budget-stat-val">${fmtHKD(totalSpent)}</span></div>
      <div class="budget-stat"><span class="budget-stat-label">Remaining</span><span class="budget-stat-val" style="color:${totalRem >= 0 ? 'var(--good)' : 'var(--bad)'}">${fmtHKD(totalRem)}</span></div>
      <div class="budget-stat"><span class="budget-stat-label">Social / Buffer (10%)</span><span class="budget-stat-val">${fmtHKD(totalBudget * 0.1)}</span></div>
    `;

    listEl.innerHTML = rows
      .map((r) => {
        const clamped = Math.min(r.pct, 100);
        const over = r.remaining < 0;
        const color = over ? 'var(--bad)' : r.pct >= 85 ? 'var(--warn)' : getCategoryColor(r.category, allCatsSorted);
        const statusText = over ? `Over by ${fmtHKD(Math.abs(r.remaining))}` : `${fmtHKD(r.remaining)} left`;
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
            <div class="budget-bar-track"><div class="budget-bar-fill" style="width:${clamped.toFixed(1)}%;background-color:${color}"></div></div>
            <div class="budget-row-foot">
              <span>${r.pct.toFixed(1)}% used</span>
              <span class="${over ? 'budget-status-over' : 'budget-status-ok'}">${statusText}</span>
            </div>
          </div>`;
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
      : 'Sheet Budget Rules OFF: showing raw gross negative spend in each budgeted category.';
  }

  // ---------------- Cards & Cashflow Bridge ----------------
  function renderCardsBreakdown(monthTxs) {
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

    const items = Array.from(grouped.entries()).map(([label, info]) => ({ label, ...info })).sort((a, b) => b.amount - a.amount);
    const total = items.reduce((s, i) => s + i.amount, 0);
    const maxAmt = items.length ? items[0].amount : 1;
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
        const color = GHIBLI_PALETTE[idx % GHIBLI_PALETTE.length];
        return `
          <div class="hbar-item ${isActive ? 'active' : ''}" data-card-filter="${escapeHtml(item.label)}">
            <div class="hbar-top">
              <span class="hbar-label">${escapeHtml(item.label)}</span>
              <span class="hbar-val">${fmtHKD(item.amount)} (${pct}% · ${item.count})</span>
            </div>
            <div class="hbar-track"><div class="hbar-fill" style="width:${width}%;background:${color}"></div></div>
          </div>`;
      })
      .join('');

    list.querySelectorAll('[data-card-filter]').forEach((el) => {
      el.addEventListener('click', () => {
        const val = el.dataset.cardFilter;
        if (mode === 'account') state.filters.account = state.filters.account === val ? null : val;
        else state.filters.method = state.filters.method === val ? null : val;
        state.txPage = 1;
        renderDashboard();
      });
    });
  }

  function renderCashflowBridge(filteredTxs) {
    const m = computeMetrics(filteredTxs);
    const offsetRows = filteredTxs
      .filter((t) => (!NON_EXPENSE_CATS.has(t.category) && t.amount > 0) || t.category === 'Transfer')
      .sort((a, b) => Math.abs(b.amount) - Math.abs(a.amount));

    $('#cashflow-bridge').innerHTML = `
      <div class="bridge-step">
        <div><span class="bridge-step-title">Gross Expense Amount</span><span class="bridge-step-sub">All negative expenses (${m.expenseCount} rows, excl. Transfers)</span></div>
        <span class="bridge-step-amt debit">${fmtHKD(m.grossExpense)}</span>
      </div>
      <div class="bridge-step">
        <div><span class="bridge-step-title">− Refunds &amp; Split-Bill Paybacks</span><span class="bridge-step-sub">Positive credits inside expense categories</span></div>
        <span class="bridge-step-amt credit">−${fmtHKD(m.categoryCredits)}</span>
      </div>
      <div class="bridge-step">
        <div><span class="bridge-step-title">${m.netTransferOffset >= 0 ? '−' : '+'} Net P2P Transfers</span><span class="bridge-step-sub">Received ${fmtHKD(m.transferIn)} vs. Sent ${fmtHKD(m.transferOut)}</span></div>
        <span class="bridge-step-amt ${m.netTransferOffset >= 0 ? 'credit' : 'debit'}">${
          m.netTransferOffset >= 0 ? `−${fmtHKD(m.netTransferOffset)}` : `+${fmtHKD(Math.abs(m.netTransferOffset))}`
        }</span>
      </div>
      <div class="bridge-step bridge-final">
        <div><span class="bridge-step-title">= True Net Spend</span><span class="bridge-step-sub">Out-of-pocket spend for ${escapeHtml(fmtMonthLabel(state.selectedMonth))}</span></div>
        <span class="bridge-step-amt">${fmtHKD(m.netExpense)}</span>
      </div>
    `;

    const detailsEl = $('#cashflow-details');
    if (!offsetRows.length) { detailsEl.innerHTML = ''; return; }
    detailsEl.innerHTML = `
      <details>
        <summary>Inspect ${offsetRows.length} payback, refund &amp; transfer entries</summary>
        <div class="bridge-mini-list">
          ${offsetRows.map((t) => `
            <div class="bridge-mini-row" data-tx-id="${t.id}">
              <span><strong>${escapeHtml(t.vendor)}</strong><span style="color:var(--text-muted)"> · ${escapeHtml(t.category)} · ${escapeHtml(fmtDayLabel(t.date))}</span></span>
              <span class="tx-amt ${t.amount >= 0 ? 'pos' : 'neg'}">${fmtHKD(t.amount, true)}</span>
            </div>`).join('')}
        </div>
      </details>`;
    detailsEl.querySelectorAll('[data-tx-id]').forEach((el) => {
      el.addEventListener('click', () => {
        const tx = state.data.transactions.find((x) => String(x.id) === el.dataset.txId);
        if (tx) openTxModal(tx);
      });
    });
  }

  // =========================================================================
  // Modals (Transaction Detail + Photo Attachment, Add Memory, Studio, Sync)
  // =========================================================================
  function openTxModal(tx) {
    $('#tx-modal-title').textContent = tx.vendor;
    const isPos = tx.amount > 0;
    const safeLink = tx.sourceLink && /^https?:\/\//i.test(tx.sourceLink) ? tx.sourceLink : null;
    const key = txPhotoKey(tx);
    const photo = state.photos.get(key);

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

      <div class="tx-photo-box">
        ${
          photo?.dataUrl
            ? `
              <img class="tx-photo-preview" id="tx-modal-photo-img" src="${photo.dataUrl}" alt="Photo memory" />
              ${photo.caption ? `<p class="tx-photo-caption-line">“${escapeHtml(photo.caption)}”</p>` : ''}
              <div class="hub-btn-row">
                <label class="btn btn-sm btn-secondary file-label">
                  <span>📷 Replace Photo</span>
                  <input type="file" id="tx-photo-file-input" accept="image/*" hidden />
                </label>
                <button class="btn btn-sm btn-ghost" id="tx-photo-caption-btn">✎ Edit Caption</button>
                <button class="btn btn-sm btn-danger" id="tx-photo-del-btn">🗑 Remove</button>
              </div>
            `
            : `
              <p class="hub-desc" style="margin-bottom:10px;">Pin a meal, travel, or receipt photo to this entry (auto-compressed &amp; stored privately on your device).</p>
              <label class="btn btn-sm btn-primary file-label">
                <span>📷 Attach Photo Memory</span>
                <input type="file" id="tx-photo-file-input" accept="image/*" hidden />
              </label>
            `
        }
      </div>
    `;

    const fileInput = $('#tx-photo-file-input');
    if (fileInput) {
      fileInput.addEventListener('change', async (e) => {
        const file = e.target.files?.[0];
        if (!file) return;
        try {
          const { dataUrl, bytes } = await compressImageFile(file, 1000, 0.82);
          await savePhotoRecord(key, {
            dataUrl,
            bytes,
            caption: photo?.caption || '',
            month: tx.month,
            date: tx.date,
            vendor: tx.vendor,
            amount: tx.amount,
            savedAt: new Date().toISOString(),
          });
          renderDashboard();
          openTxModal(tx);
          showToast('Photo memory saved privately!');
        } catch (err) {
          showToast(`Photo failed: ${err.message}`);
        }
      });
    }

    const previewImg = $('#tx-modal-photo-img');
    if (previewImg && photo?.dataUrl) {
      previewImg.addEventListener('click', () => {
        $('#lightbox-img').src = photo.dataUrl;
        $('#lightbox-caption').textContent = photo.caption || `${tx.vendor} · ${fmtFullDate(tx.date)} · ${fmtHKD(Math.abs(tx.amount))}`;
        $('#lightbox-modal').classList.remove('hidden');
      });
    }

    const capBtn = $('#tx-photo-caption-btn');
    if (capBtn && photo) {
      capBtn.addEventListener('click', async () => {
        const next = prompt('Handwritten caption for this Polaroid:', photo.caption || '');
        if (next === null) return;
        await savePhotoRecord(key, { ...photo, caption: next.trim() });
        renderDashboard();
        openTxModal(tx);
      });
    }

    const delBtn = $('#tx-photo-del-btn');
    if (delBtn) {
      delBtn.addEventListener('click', async () => {
        await deletePhotoRecord(key);
        renderDashboard();
        openTxModal(tx);
        showToast('Removed photo memory');
      });
    }

    $('#tx-modal').classList.remove('hidden');
  }

  function openAddMemoryModal() {
    const monthTxs = getMonthTransactions(state.selectedMonth)
      .filter((t) => !NON_EXPENSE_CATS.has(t.category) && t.amount < 0)
      .sort((a, b) => b.date.localeCompare(a.date) || Math.abs(b.amount) - Math.abs(a.amount));

    if (!monthTxs.length) {
      showToast('No expenses in this month to attach a photo to.');
      return;
    }

    const sel = $('#memory-tx-select');
    sel.innerHTML = monthTxs
      .map((t) => `<option value="${t.id}">${escapeHtml(fmtDayLabel(t.date))} · ${escapeHtml(t.vendor)} (${fmtHKD(Math.abs(t.amount))})</option>`)
      .join('');
    $('#memory-caption-input').value = '';
    $('#add-memory-modal').classList.remove('hidden');
  }

  function openStudioModal() {
    $('#studio-active-month').textContent = fmtMonthLabel(state.selectedMonth || '2026-12');
    $('#wp-blur-range').value = state.prefs.wallpaperBlur;
    $('#wp-blur-val').textContent = `${state.prefs.wallpaperBlur}px`;
    $('#wp-veil-range').value = state.prefs.wallpaperVeil;
    $('#wp-veil-val').textContent = `${state.prefs.wallpaperVeil}%`;
    updateStorageMeter();
    $('#studio-modal').classList.remove('hidden');
  }

  function openDataHub(openGuide = false) {
    $('#sync-url-input').value = state.syncConfig.url || '';
    $('#sync-token-input').value = state.syncConfig.token || '';
    $('#sync-status-msg').classList.add('hidden');
    if (openGuide) $('#script-guide-details').open = true;
    $('#data-hub-modal').classList.remove('hidden');
  }

  function updateQuickSyncButton() {
    $('#quick-sync-btn').classList.toggle('hidden', !state.syncConfig?.url);
  }

  // =========================================================================
  // File Import, Export & Live Sync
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

    saveStoredData({ source: sourceLabel, exportedAt: new Date().toISOString(), transactions: mergedTx, budgets: mergedBudgets });
    clearAllFilters();
    state.selectedMonth = null;
    $('#data-hub-modal').classList.add('hidden');
    renderApp();
    showToast(`Imported ${state.data.transactions.length} rows privately!`);
  }

  let lastAutoSyncAt = 0;

  async function runLiveSync({ silent = false } = {}) {
    const url = (state.syncConfig.url || '').trim();
    const token = (state.syncConfig.token || '').trim();
    if (!url) { if (!silent) openDataHub(true); return; }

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
      if (!targetUrl.searchParams.has('action')) targetUrl.searchParams.set('action', 'coinquest');
      if (token) targetUrl.searchParams.set('token', token);
      const res = await fetch(targetUrl.toString(), { method: 'GET', redirect: 'follow' });
      if (!res.ok) throw new Error(`HTTP ${res.status}`);
      const payload = await res.json();
      if (payload.error) throw new Error(payload.error);
      if (payload.status === 'error' && payload.message) throw new Error(payload.message);
      if (!Array.isArray(payload.transactions)) {
        if (payload.byCategory || payload.grossExpenseHKD !== undefined) {
          throw new Error('Connected to old deployment version! In Apps Script, click Deploy -> Manage deployments -> Edit -> Version: New version -> Deploy.');
        }
        throw new Error(`Unexpected response format (got: ${JSON.stringify(payload).slice(0, 140)})`);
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
        if (statusEl) { statusEl.className = 'sync-status-msg err'; statusEl.textContent = msg; }
        showToast('Live sync failed — check Data & Sync');
      }
    } finally {
      if (spin) spin.classList.remove('spinning');
    }
  }

  function exportBundleJSON() {
    if (!state.data) { showToast('Nothing to export yet.'); return; }
    const blob = new Blob([JSON.stringify(state.data, null, 2)], { type: 'application/json' });
    const url = URL.createObjectURL(blob);
    const a = document.createElement('a');
    a.href = url;
    a.download = `coinquest-backup-${new Date().toISOString().slice(0, 10)}.json`;
    a.click();
    URL.revokeObjectURL(url);
    showToast('Exported private JSON backup');
  }

  function loadSampleDemo() {
    const demo = {
      source: 'Sample Field Journal',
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
      ],
    };
    saveStoredData(demo);
    clearAllFilters();
    state.selectedMonth = '2026-12';
    $('#data-hub-modal').classList.add('hidden');
    renderApp();
    showToast('Loaded sample Ghibli journal!');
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
    // Month & View Switchers
    $('#month-pills').addEventListener('click', (e) => {
      const btn = e.target.closest('[data-month]');
      if (!btn) return;
      state.selectedMonth = btn.dataset.month;
      state.filters.date = null;
      if (!state.filters.category) state.drilldownOpen = false;
      state.txPage = 1;
      renderApp();
    });

    $('#view-pills').addEventListener('click', (e) => {
      const btn = e.target.closest('[data-view]');
      if (!btn) return;
      state.activeView = btn.dataset.view;
      applyViewFilter();
    });

    // Hero Postcard Cover Upload & Editable Caption
    const handleCoverUpload = async (file) => {
      if (!file) return;
      try {
        const { dataUrl, bytes } = await compressImageFile(file, 1400, 0.84);
        await savePhotoRecord(coverPhotoKey(state.selectedMonth), {
          dataUrl, bytes, month: state.selectedMonth, savedAt: new Date().toISOString(),
        });
        renderHeroPostcard(getMonthTransactions(state.selectedMonth));
        updateStorageMeter();
        showToast(`Saved cover photo for ${fmtMonthLabel(state.selectedMonth)}!`);
      } catch (err) {
        showToast(`Could not load photo: ${err.message}`);
      }
    };

    $('#hero-cover-input').addEventListener('change', (e) => {
      handleCoverUpload(e.target.files?.[0]);
      e.target.value = '';
    });
    $('#studio-cover-input').addEventListener('change', (e) => {
      handleCoverUpload(e.target.files?.[0]);
      e.target.value = '';
    });

    const resetCover = async () => {
      await deletePhotoRecord(coverPhotoKey(state.selectedMonth));
      renderHeroPostcard(getMonthTransactions(state.selectedMonth));
      updateStorageMeter();
      showToast('Restored Ghibli meadow painting');
    };
    $('#hero-cover-reset-btn').addEventListener('click', resetCover);
    $('#studio-cover-reset-btn').addEventListener('click', resetCover);

    const editCaption = () => {
      const ym = state.selectedMonth;
      const current = state.prefs.captions?.[ym] || DEFAULT_CAPTIONS[ym] || '';
      const next = prompt(`Journal note for ${fmtMonthLabel(ym, true)}:`, current);
      if (next === null) return;
      state.prefs.captions[ym] = next.trim();
      savePrefs();
      renderHeroPostcard(getMonthTransactions(ym));
    };
    $('#edit-caption-btn').addEventListener('click', editCaption);
    $('#hero-caption').addEventListener('click', editCaption);

    // Custom Full-Page Wallpaper & Sliders
    $('#open-studio-btn').addEventListener('click', openStudioModal);
    $('#wallpaper-file-input').addEventListener('change', async (e) => {
      const file = e.target.files?.[0];
      e.target.value = '';
      if (!file) return;
      try {
        const { dataUrl, bytes } = await compressImageFile(file, 1500, 0.82);
        await savePhotoRecord('wallpaper:main', { dataUrl, bytes, savedAt: new Date().toISOString() });
        applyWallpaperUI();
        updateStorageMeter();
        showToast('Custom wallpaper applied!');
      } catch (err) {
        showToast(`Wallpaper error: ${err.message}`);
      }
    });

    $('#clear-wallpaper-btn').addEventListener('click', async () => {
      await deletePhotoRecord('wallpaper:main');
      applyWallpaperUI();
      updateStorageMeter();
      showToast('Restored watercolor paper backdrop');
    });

    $('#wp-blur-range').addEventListener('input', (e) => {
      state.prefs.wallpaperBlur = Number(e.target.value);
      $('#wp-blur-val').textContent = `${state.prefs.wallpaperBlur}px`;
      applyWallpaperUI();
      savePrefs();
    });

    $('#wp-veil-range').addEventListener('input', (e) => {
      state.prefs.wallpaperVeil = Number(e.target.value);
      $('#wp-veil-val').textContent = `${state.prefs.wallpaperVeil}%`;
      applyWallpaperUI();
      savePrefs();
    });

    $('#clear-photos-btn').addEventListener('click', async () => {
      if (!confirm('Remove all saved cover photos, wallpaper, and transaction photo memories from this device?')) return;
      state.photos.clear();
      await idbClearPhotos();
      applyWallpaperUI();
      updateStorageMeter();
      if (state.data) renderDashboard();
      showToast('Removed all saved photos');
    });

    // Quick Add Photo Memory Modal
    $('#quick-add-memory-btn').addEventListener('click', openAddMemoryModal);
    $('#memory-photo-input').addEventListener('change', async (e) => {
      const file = e.target.files?.[0];
      e.target.value = '';
      if (!file) return;
      const txId = $('#memory-tx-select').value;
      const tx = state.data?.transactions?.find((x) => String(x.id) === String(txId));
      if (!tx) return;
      const caption = $('#memory-caption-input').value.trim();
      try {
        const { dataUrl, bytes } = await compressImageFile(file, 1000, 0.82);
        await savePhotoRecord(txPhotoKey(tx), {
          dataUrl, bytes, caption, month: tx.month, date: tx.date, vendor: tx.vendor, amount: tx.amount, savedAt: new Date().toISOString(),
        });
        $('#add-memory-modal').classList.add('hidden');
        renderDashboard();
        showToast(`Pinned memory to ${tx.vendor}!`);
      } catch (err) {
        showToast(`Photo failed: ${err.message}`);
      }
    });

    // Cross-Filters & Drilldowns
    $('#active-filter-chips').addEventListener('click', (e) => {
      const btn = e.target.closest('[data-clear-filter]');
      if (!btn) return;
      state.filters[btn.dataset.clearFilter] = null;
      if (!state.filters.category && !state.filters.date) state.drilldownOpen = false;
      state.txPage = 1;
      renderDashboard();
    });
    $('#clear-filters-btn').addEventListener('click', () => { clearAllFilters(); renderDashboard(); });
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

    // Chart & Card Toggles
    $$('[data-daily-mode]').forEach((btn) => {
      btn.addEventListener('click', () => {
        state.dailyMode = btn.dataset.dailyMode;
        $$('[data-daily-mode]').forEach((b) => b.classList.toggle('active', b === btn));
        renderDashboard();
      });
    });
    $$('[data-card-mode]').forEach((btn) => {
      btn.addEventListener('click', () => {
        state.cardMode = btn.dataset.cardMode;
        $$('[data-card-mode]').forEach((b) => b.classList.toggle('active', b === btn));
        renderDashboard();
      });
    });
    $('#budget-rules-toggle').addEventListener('change', (e) => {
      state.useBudgetRules = e.target.checked;
      renderDashboard();
    });

    // Ledger Search, Sort, Scope & Pagination
    $('#tx-scope-tabs').addEventListener('click', (e) => {
      const btn = e.target.closest('[data-scope]');
      if (!btn) return;
      state.txScope = btn.dataset.scope;
      state.txPage = 1;
      $$('#tx-scope-tabs .scope-tab').forEach((b) => b.classList.toggle('active', b === btn));
      renderDashboard();
    });
    $('#tx-search').addEventListener('input', (e) => { state.txSearch = e.target.value; state.txPage = 1; renderDashboard(); });
    $('#tx-sort').addEventListener('change', (e) => { state.txSort = e.target.value; state.txPage = 1; renderDashboard(); });
    $('#tx-prev-btn').addEventListener('click', () => { if (state.txPage > 1) { state.txPage--; renderDashboard(); } });
    $('#tx-next-btn').addEventListener('click', () => { state.txPage++; renderDashboard(); });
    $('#tx-showall-btn').addEventListener('click', () => { state.txShowAll = !state.txShowAll; state.txPage = 1; renderDashboard(); });

    // Data Hub & Sync
    $('#open-data-hub-btn').addEventListener('click', () => openDataHub(false));
    $('#welcome-sync-btn').addEventListener('click', () => openDataHub(false));
    $('#quick-sync-btn').addEventListener('click', () => runLiveSync({ silent: false }));
    $('#show-script-guide-btn').addEventListener('click', () => { const d = $('#script-guide-details'); d.open = !d.open; });
    $('#save-and-sync-btn').addEventListener('click', () => {
      saveSyncConfig({ url: $('#sync-url-input').value.trim(), token: $('#sync-token-input').value.trim() });
      runLiveSync({ silent: false });
    });

    $('#welcome-file-input').addEventListener('change', (e) => { handleFileImport(e.target.files); e.target.value = ''; });
    $('#hub-file-input').addEventListener('change', (e) => { handleFileImport(e.target.files); e.target.value = ''; });
    $('#welcome-demo-btn').addEventListener('click', loadSampleDemo);
    $('#load-demo-btn').addEventListener('click', loadSampleDemo);
    $('#export-bundle-btn').addEventListener('click', exportBundleJSON);
    $('#clear-data-btn').addEventListener('click', () => {
      safeLSRemove(STORAGE_DATA_KEY);
      idbDel(IDB_KV_STORE, STORAGE_DATA_KEY);
      state.data = null;
      saveStateCacheMirror();
      clearAllFilters();
      $('#data-hub-modal').classList.add('hidden');
      renderApp();
      showToast('Cleared ledger data');
    });

    // Dropzone
    const dz = $('#welcome-dropzone');
    ['dragenter', 'dragover'].forEach((ev) => dz.addEventListener(ev, (e) => { e.preventDefault(); dz.classList.add('drag-over'); }));
    ['dragleave', 'drop'].forEach((ev) => dz.addEventListener(ev, (e) => { e.preventDefault(); dz.classList.remove('drag-over'); }));
    dz.addEventListener('drop', (e) => handleFileImport(e.dataTransfer.files));

    // Close modals
    $$('[data-close-modal]').forEach((btn) => btn.addEventListener('click', () => $(`#${btn.dataset.closeModal}`).classList.add('hidden')));
    $$('.modal-backdrop').forEach((backdrop) => backdrop.addEventListener('click', (e) => { if (e.target === backdrop) backdrop.classList.add('hidden'); }));
    document.addEventListener('keydown', (e) => { if (e.key === 'Escape') $$('.modal-backdrop').forEach((m) => m.classList.add('hidden')); });

    // Responsive SVG daily chart redraw
    let resizeTimer;
    window.addEventListener('resize', () => {
      clearTimeout(resizeTimer);
      resizeTimer = setTimeout(() => { if (state.data) renderDashboard(); }, 140);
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
      if (url) { saveSyncConfig({ url, token }); return true; }
    } catch {}
    return false;
  }

  async function init() {
    wireEvents();
    if (navigator.storage && navigator.storage.persist) {
      navigator.storage.persist().catch(() => {});
    }

    state.data = loadStoredData();
    const shouldAutoSync = consumeSetupHash();
    renderApp();

    const recovered = await hydrateDurableStorage();
    if (recovered) renderApp();

    if (shouldAutoSync) {
      runLiveSync({ silent: false });
    } else if (state.syncConfig?.url) {
      runLiveSync({ silent: true });
    }

    document.addEventListener('visibilitychange', () => {
      if (document.visibilityState === 'visible' && state.syncConfig?.url) {
        if (Date.now() - lastAutoSyncAt > 30000) runLiveSync({ silent: true });
      }
    });

    if ('serviceWorker' in navigator && location.protocol.startsWith('http')) {
      navigator.serviceWorker.register('./sw.js').catch(() => {});
    }
  }

  document.addEventListener('DOMContentLoaded', init);
})();
