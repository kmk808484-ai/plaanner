(function (global) {
  'use strict';

  const DEFAULT_SUPABASE_URL = 'https://ojhnnhkfpaulusjrzryx.supabase.co';
  const STORAGE_KEY = 'brainOS_supabase_daily_config_v1';
  const IDB_NAME = 'brainOS_supabase_daily_idb_v1';
  const IDB_STORE = 'kv';
  const SELECT_FIELDS = 'id, source_app, plan_date, title, category, status, deep_link, payload, updated_at';
  const VISIBILITY_COOLDOWN_MS = 3000;

  let memoryConfig = null; // Always kept in memory even if localStorage hits QuotaExceededError
  let cachedClient = null;
  let cachedClientSig = '';
  let cardsByDate = new Map(); // planDate (YYYY-MM-DD) -> normalized card[]
  let lastFetchAt = 0;
  let lastError = '';
  let isFetching = false;
  let lifecycleBound = false;

  function openConfigIdb() {
    return new Promise((resolve, reject) => {
      try {
        if (!global.indexedDB) { resolve(null); return; }
        const req = global.indexedDB.open(IDB_NAME, 1);
        req.onupgradeneeded = () => {
          const db = req.result;
          if (!db.objectStoreNames.contains(IDB_STORE)) {
            db.createObjectStore(IDB_STORE);
          }
        };
        req.onsuccess = () => resolve(req.result);
        req.onerror = () => resolve(null);
      } catch (_) {
        resolve(null);
      }
    });
  }

  async function idbWriteConfig(obj) {
    const db = await openConfigIdb();
    if (!db) return false;
    return new Promise((resolve) => {
      try {
        const tx = db.transaction(IDB_STORE, 'readwrite');
        tx.objectStore(IDB_STORE).put(obj, STORAGE_KEY);
        tx.oncomplete = () => { try { db.close(); } catch (_) {} resolve(true); };
        tx.onerror = () => { try { db.close(); } catch (_) {} resolve(false); };
      } catch (_) {
        try { db.close(); } catch (__) {}
        resolve(false);
      }
    });
  }

  async function idbReadConfig() {
    const db = await openConfigIdb();
    if (!db) return null;
    return new Promise((resolve) => {
      try {
        const tx = db.transaction(IDB_STORE, 'readonly');
        const req = tx.objectStore(IDB_STORE).get(STORAGE_KEY);
        req.onsuccess = () => {
          const val = req.result;
          try { db.close(); } catch (_) {}
          resolve(val && typeof val === 'object' ? val : null);
        };
        req.onerror = () => { try { db.close(); } catch (_) {} resolve(null); };
      } catch (_) {
        try { db.close(); } catch (__) {}
        resolve(null);
      }
    });
  }

  async function idbDeleteConfig() {
    const db = await openConfigIdb();
    if (!db) return;
    return new Promise((resolve) => {
      try {
        const tx = db.transaction(IDB_STORE, 'readwrite');
        tx.objectStore(IDB_STORE).delete(STORAGE_KEY);
        tx.oncomplete = () => { try { db.close(); } catch (_) {} resolve(); };
        tx.onerror = () => { try { db.close(); } catch (_) {} resolve(); };
      } catch (_) {
        try { db.close(); } catch (__) {}
        resolve();
      }
    });
  }

  function getLocalTodayYmd(dateObj = new Date()) {
    const d = dateObj instanceof Date ? dateObj : new Date();
    const y = d.getFullYear();
    const m = String(d.getMonth() + 1).padStart(2, '0');
    const day = String(d.getDate()).padStart(2, '0');
    return `${y}-${m}-${day}`;
  }

  function readEnvVar(...names) {
    const sources = [];
    try { if (global.__ENV__ && typeof global.__ENV__ === 'object') sources.push(global.__ENV__); } catch (_) {}
    try { if (global.SB_SUPABASE_CONFIG && typeof global.SB_SUPABASE_CONFIG === 'object') sources.push(global.SB_SUPABASE_CONFIG); } catch (_) {}
    try { if (typeof process !== 'undefined' && process && process.env) sources.push(process.env); } catch (_) {}
    for (const src of sources) {
      for (const name of names) {
        const val = src[name];
        if (typeof val === 'string' && val.trim()) return val.trim();
      }
    }
    return '';
  }

  function loadStoredConfig() {
    if (memoryConfig && typeof memoryConfig === 'object') {
      return { ...memoryConfig };
    }
    for (const store of [global.localStorage, global.sessionStorage]) {
      try {
        const raw = store?.getItem(STORAGE_KEY);
        if (raw) {
          const parsed = JSON.parse(raw);
          if (parsed && typeof parsed === 'object') {
            memoryConfig = { ...parsed };
            return { ...parsed };
          }
        }
      } catch (_) {}
    }
    return {};
  }

  function getConfig() {
    const stored = loadStoredConfig();
    const envUrl = readEnvVar('SUPABASE_URL', 'VITE_SUPABASE_URL', 'NEXT_PUBLIC_SUPABASE_URL', 'url');
    const envAnonKey = readEnvVar('SUPABASE_ANON_KEY', 'VITE_SUPABASE_ANON_KEY', 'NEXT_PUBLIC_SUPABASE_ANON_KEY', 'anonKey');
    const envSyncToken = readEnvVar('SUPABASE_SYNC_TOKEN', 'SYNC_TOKEN', 'VITE_SYNC_TOKEN', 'NEXT_PUBLIC_SYNC_TOKEN', 'X_SYNC_TOKEN', 'syncToken');

    const url = (String(stored.url || '').trim() || envUrl || DEFAULT_SUPABASE_URL).replace(/\/+$/, '');
    const anonKey = String(stored.anonKey || '').trim() || envAnonKey;
    const syncToken = String(stored.syncToken || '').trim() || envSyncToken;
    const enabled = stored.enabled !== undefined ? Boolean(stored.enabled) : Boolean(syncToken);

    return {
      url,
      anonKey,
      syncToken,
      enabled,
      hasEnvSyncToken: Boolean(envSyncToken),
      hasEnvAnonKey: Boolean(envAnonKey)
    };
  }

  function saveConfig(partial = {}) {
    const prev = loadStoredConfig();
    const next = {
      url: String(partial.url !== undefined ? partial.url : (prev.url || DEFAULT_SUPABASE_URL)).trim().replace(/\/+$/, '') || DEFAULT_SUPABASE_URL,
      anonKey: String(partial.anonKey !== undefined ? partial.anonKey : (prev.anonKey || '')).trim(),
      syncToken: String(partial.syncToken !== undefined ? partial.syncToken : (prev.syncToken || '')).trim(),
      enabled: partial.enabled !== undefined ? Boolean(partial.enabled) : (prev.enabled !== undefined ? Boolean(prev.enabled) : true)
    };
    memoryConfig = { ...next };
    try { global.localStorage?.setItem(STORAGE_KEY, JSON.stringify(next)); } catch (_) {}
    try { global.sessionStorage?.setItem(STORAGE_KEY, JSON.stringify(next)); } catch (_) {}
    idbWriteConfig(next).catch(() => {});
    cachedClient = null;
    cachedClientSig = '';
    return getConfig();
  }

  function clearConfig() {
    memoryConfig = null;
    try { global.localStorage?.removeItem(STORAGE_KEY); } catch (_) {}
    try { global.sessionStorage?.removeItem(STORAGE_KEY); } catch (_) {}
    idbDeleteConfig().catch(() => {});
    cachedClient = null;
    cachedClientSig = '';
    cardsByDate.clear();
    lastError = '';
    emitUpdated(getLocalTodayYmd());
  }

  async function hydrateConfigFromIdb() {
    if (memoryConfig && typeof memoryConfig === 'object') {
      return getConfig();
    }
    const cur = getConfig();
    if (cur.syncToken) return cur;
    const saved = await idbReadConfig();
    if (saved && typeof saved === 'object' && saved.syncToken) {
      memoryConfig = { ...saved };
      try { global.sessionStorage?.setItem(STORAGE_KEY, JSON.stringify(saved)); } catch (_) {}
      cachedClient = null;
      cachedClientSig = '';
    }
    return getConfig();
  }

  function isConfigured(cfg = getConfig()) {
    return Boolean(cfg.enabled && cfg.url && cfg.syncToken);
  }

  function getSupabaseClient(cfg = getConfig()) {
    if (!cfg.url) return null;
    // Supabase JS client requires an api key string; fall back to syncToken if anonKey is omitted
    const effectiveKey = cfg.anonKey || cfg.syncToken;
    if (!effectiveKey || !cfg.syncToken) return null;

    const sig = `${cfg.url}|${effectiveKey}|${cfg.syncToken}`;
    if (cachedClient && cachedClientSig === sig) return cachedClient;

    const sdk = global.supabase;
    if (sdk && typeof sdk.createClient === 'function') {
      cachedClient = sdk.createClient(cfg.url, effectiveKey, {
        global: {
          headers: {
            'x-sync-token': cfg.syncToken
          }
        },
        auth: {
          persistSession: false,
          autoRefreshToken: false,
          detectSessionInUrl: false
        }
      });
      cachedClientSig = sig;
      return cachedClient;
    }
    return null;
  }

  function buildRestHeaders(cfg, extra = {}) {
    const effectiveKey = cfg.anonKey || cfg.syncToken;
    const headers = {
      'x-sync-token': cfg.syncToken,
      Accept: 'application/json',
      ...extra
    };
    if (effectiveKey) {
      headers.apikey = effectiveKey;
      // Only attach Bearer header when effectiveKey is a JWT (3 dot-separated segments)
      if (effectiveKey.split('.').length === 3) {
        headers.Authorization = `Bearer ${effectiveKey}`;
      }
    }
    return headers;
  }

  function normalizeCard(row) {
    if (!row || !row.id) return null;
    const statusRaw = String(row.status || 'todo').trim().toLowerCase();
    const status = statusRaw === 'done' ? 'done' : 'todo';
    const payload = (row.payload && typeof row.payload === 'object') ? row.payload : null;
    return {
      id: String(row.id),
      source_app: String(row.source_app || '').trim(),
      plan_date: String(row.plan_date || '').slice(0, 10),
      title: String(row.title || '').trim() || '(제목 없음)',
      category: String(row.category || '').trim(),
      status,
      completed: status === 'done',
      deep_link: String(row.deep_link || '').trim(),
      payload,
      updated_at: row.updated_at || '',
      isExternalDailyCard: true
    };
  }

  function emitUpdated(planDate) {
    const ymd = planDate || getLocalTodayYmd();
    const cards = getCardsForDate(ymd);
    try {
      global.dispatchEvent?.(new CustomEvent('supabase-daily-cards:updated', {
        detail: {
          planDate: ymd,
          cards,
          lastError,
          lastFetchAt
        }
      }));
    } catch (_) {}
  }

  function getCardsForDate(planDate = getLocalTodayYmd()) {
    const list = cardsByDate.get(String(planDate || '').slice(0, 10));
    return Array.isArray(list) ? list.slice() : [];
  }

  function getTodayCards() {
    return getCardsForDate(getLocalTodayYmd());
  }

  function getCardById(cardId) {
    const idStr = String(cardId || '');
    for (const list of cardsByDate.values()) {
      const found = list.find((c) => c.id === idStr);
      if (found) return found;
    }
    return null;
  }

  function getStatusSummary() {
    const cfg = getConfig();
    return {
      configured: isConfigured(cfg),
      url: cfg.url,
      count: getTodayCards().length,
      lastFetchAt,
      lastError,
      isFetching
    };
  }

  async function fetchTodayCards({ planDate = getLocalTodayYmd(), force = false, silent = true } = {}) {
    let cfg = getConfig();
    if (!isConfigured(cfg)) {
      cfg = await hydrateConfigFromIdb();
    }
    if (!isConfigured(cfg)) {
      return { ok: false, skipped: true, cards: [] };
    }
    const now = Date.now();
    if (!force && isFetching) {
      return { ok: true, skipped: true, cards: getCardsForDate(planDate) };
    }
    if (!force && lastFetchAt > 0 && (now - lastFetchAt) < VISIBILITY_COOLDOWN_MS && cardsByDate.has(planDate)) {
      return { ok: true, cached: true, cards: getCardsForDate(planDate) };
    }

    isFetching = true;
    lastError = '';
    try {
      let rows = [];
      const client = getSupabaseClient(cfg);
      if (client) {
        const res = await client
          .from('daily_cards')
          .select(SELECT_FIELDS)
          .eq('plan_date', planDate)
          .order('updated_at', { ascending: false });
        if (res.error) throw new Error(res.error.message || 'Supabase 조회 실패');
        rows = Array.isArray(res.data) ? res.data : [];
      } else {
        const params = new URLSearchParams({
          select: SELECT_FIELDS,
          plan_date: `eq.${planDate}`,
          order: 'updated_at.desc'
        });
        const resp = await global.fetch(`${cfg.url}/rest/v1/daily_cards?${params.toString()}`, {
          method: 'GET',
          headers: buildRestHeaders(cfg)
        });
        if (!resp.ok) {
          const errText = await resp.text().catch(() => '');
          throw new Error(`HTTP ${resp.status}${errText ? `: ${errText.slice(0, 140)}` : ''}`);
        }
        const data = await resp.json();
        rows = Array.isArray(data) ? data : [];
      }

      const normalized = rows.map(normalizeCard).filter(Boolean);
      cardsByDate.set(planDate, normalized);
      lastFetchAt = Date.now();
      emitUpdated(planDate);
      return { ok: true, cards: normalized };
    } catch (err) {
      lastError = err?.message || String(err);
      if (!silent) console.warn('[Supabase daily_cards fetch]', err);
      emitUpdated(planDate);
      return { ok: false, error: lastError, cards: getCardsForDate(planDate) };
    } finally {
      isFetching = false;
    }
  }

  async function updateCardStatus(cardId, nextStatus) {
    const card = getCardById(cardId);
    if (!card) return { ok: false, error: '카드를 찾을 수 없습니다.' };
    // Only sync cards originating from external apps (source_app present)
    if (!card.source_app) {
      return { ok: false, skipped: true, error: '외부 앱 출처(source_app)가 없는 카드입니다.' };
    }

    let cfg = getConfig();
    if (!isConfigured(cfg)) {
      cfg = await hydrateConfigFromIdb();
    }
    if (!isConfigured(cfg)) {
      return { ok: false, error: 'Supabase 연동 토큰(x-sync-token)이 설정되지 않았습니다.' };
    }

    const targetStatus = nextStatus === 'done' ? 'done' : 'todo';
    const prevStatus = card.status;
    const prevCompleted = card.completed;
    const prevUpdatedAt = card.updated_at;
    const nowIso = new Date().toISOString();

    // Optimistic local update (never touches BrainStore or Google Drive)
    card.status = targetStatus;
    card.completed = targetStatus === 'done';
    card.updated_at = nowIso;
    emitUpdated(card.plan_date);

    try {
      const client = getSupabaseClient(cfg);
      if (client) {
        const res = await client
          .from('daily_cards')
          .update({ status: targetStatus, updated_at: nowIso })
          .eq('id', card.id)
          .select(SELECT_FIELDS)
          .single();
        if (res.error) throw new Error(res.error.message || 'Supabase 상태 업데이트 실패');
        if (res.data) {
          const refreshed = normalizeCard(res.data);
          if (refreshed) Object.assign(card, refreshed);
        }
      } else {
        const params = new URLSearchParams({ id: `eq.${card.id}` });
        const resp = await global.fetch(`${cfg.url}/rest/v1/daily_cards?${params.toString()}`, {
          method: 'PATCH',
          headers: buildRestHeaders(cfg, {
            'Content-Type': 'application/json',
            Prefer: 'return=representation'
          }),
          body: JSON.stringify({ status: targetStatus, updated_at: nowIso })
        });
        if (!resp.ok) {
          const errText = await resp.text().catch(() => '');
          throw new Error(`HTTP ${resp.status}${errText ? `: ${errText.slice(0, 140)}` : ''}`);
        }
        const data = await resp.json().catch(() => null);
        const first = Array.isArray(data) ? data[0] : data;
        if (first) {
          const refreshed = normalizeCard(first);
          if (refreshed) Object.assign(card, refreshed);
        }
      }
      emitUpdated(card.plan_date);
      return { ok: true, card };
    } catch (err) {
      // Roll back optimistic state on failure
      card.status = prevStatus;
      card.completed = prevCompleted;
      card.updated_at = prevUpdatedAt;
      lastError = err?.message || String(err);
      emitUpdated(card.plan_date);
      return { ok: false, error: lastError, card };
    }
  }

  async function toggleCardStatus(cardId) {
    const card = getCardById(cardId);
    if (!card) return { ok: false, error: '카드를 찾을 수 없습니다.' };
    const nextStatus = card.status === 'done' ? 'todo' : 'done';
    return updateCardStatus(cardId, nextStatus);
  }

  function isSafeDeepLink(rawUrl) {
    const s = String(rawUrl || '').trim();
    if (!s) return false;
    if (/^(javascript|data|vbscript):/i.test(s)) return false;
    return /^[a-z][a-z0-9+.-]*:/i.test(s);
  }

  function openDeepLink(card) {
    const url = String(card?.deep_link || '').trim();
    if (!isSafeDeepLink(url)) return false;
    if (/^https?:/i.test(url)) {
      global.open?.(url, '_blank', 'noopener,noreferrer');
    } else {
      global.location.href = url;
    }
    return true;
  }

  function getPayloadSubtitle(card) {
    const p = card?.payload;
    if (!p || typeof p !== 'object') return '';
    const candidate = p.subtitle || p.summary || p.note || p.description || p.detail || p.time || '';
    return typeof candidate === 'string' ? candidate.trim() : '';
  }

  async function testConnection() {
    const res = await fetchTodayCards({ force: true, silent: false });
    return {
      ok: Boolean(res.ok && !res.skipped),
      skipped: Boolean(res.skipped),
      count: Array.isArray(res.cards) ? res.cards.length : 0,
      error: res.error || (res.skipped ? 'x-sync-token이 설정되지 않았습니다.' : '')
    };
  }

  function initLifecycleSync() {
    if (lifecycleBound) return;
    lifecycleBound = true;

    // 1) Initial load fetch (also hydrate from IndexedDB if localStorage was full)
    if (isConfigured()) {
      fetchTodayCards({ force: true, silent: true });
    } else {
      hydrateConfigFromIdb().then((cfg) => {
        if (isConfigured(cfg)) {
          fetchTodayCards({ force: true, silent: true });
        }
      }).catch(() => {});
    }

    // 2) Tab visibility return fetch
    if (typeof document !== 'undefined' && document.addEventListener) {
      document.addEventListener('visibilitychange', () => {
        if (document.visibilityState !== 'visible') return;
        if (isConfigured()) {
          fetchTodayCards({ force: false, silent: true });
        } else {
          hydrateConfigFromIdb().then((cfg) => {
            if (isConfigured(cfg)) {
              fetchTodayCards({ force: false, silent: true });
            }
          }).catch(() => {});
        }
      });
    }
  }

  global.BrainSupabaseDailyCards = {
    DEFAULT_SUPABASE_URL,
    STORAGE_KEY,
    getLocalTodayYmd,
    getConfig,
    saveConfig,
    clearConfig,
    hydrateConfigFromIdb,
    isConfigured,
    getSupabaseClient,
    getCardsForDate,
    getTodayCards,
    getCardById,
    getStatusSummary,
    getPayloadSubtitle,
    isSafeDeepLink,
    openDeepLink,
    fetchTodayCards,
    updateCardStatus,
    toggleCardStatus,
    testConnection,
    initLifecycleSync
  };
})(window);
