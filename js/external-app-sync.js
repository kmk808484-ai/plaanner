/* ==========================================================================
   Second Brain OS — 외부 앱 연동 고도화 통합 모듈
   - FR-01: 앱별 고유 색상 (커스텀 > source_app_color > 10색 결정적 해시 + GCal colorId)
   - FR-02: 앱 단위 묶음(Grouping) 및 시간순 통합 정렬 + per-app 접기/펼치기
   - FR-03: 외부 카드 완료 시 MD 카드 자동/모달 등록 (Frontmatter + 1:1 멱등 Upsert)
   - FR-04: 외부 등록 항목 Google Calendar 단방향 Push 연동 (해시 중복 차단 · 복구 조회 · 오프라인 큐)
   - FR-05: 오늘 화면 3대 섹션(오늘할일 · 외부앱연동 · 메모) 독립 접기/펼치기 상태 저장
   ========================================================================== */
(function (global) {
  'use strict';

  const TODAY_SECTIONS_KEY = 'sb_today_sections_v1';
  const REGISTRY_KEY = 'sb_external_app_registry_v1';
  const SYNC_MAP_KEY = 'sb_external_sync_map_v1';
  const SETTINGS_KEY = 'sb_external_settings_v1';
  const PENDING_QUEUE_KEY = 'sb_external_pending_queue_v1';
  const PENDING_CAL_DELETES_KEY = 'sb_external_pending_cal_deletes_v1';
  const MEMO_DRAFT_KEY = 'sb_today_quick_memo_draft_v1';
  const GCAL_API_ROOT = 'https://www.googleapis.com/calendar/v3';
  const DEDICATED_CAL_NAME = 'Second Brain 외부연동';
  const DEFAULT_APP_ID = 'external_default';
  const DEFAULT_APP_LABEL = '외부 앱';
  const MAX_CONCURRENCY = 3;
  const BATCH_DEBOUNCE_MS = 300;
  const RETRY_DELAYS_MS = [1000, 2000, 4000];

  const KNOWN_APP_DEFAULTS = {
    cleanvibe: { displayName: 'CleanVibe', icon: '🧹', colorHex: '#0D9488' },
    pulseai: { displayName: 'PulseAI', icon: '💪', colorHex: '#E11D48' },
    echonote: { displayName: 'EchoNote', icon: '🎙️', colorHex: '#4F46E5' }
  };

  // Spec §3.1 내장 10색 팔레트 및 Google Calendar colorId 매핑표
  const APP_COLOR_PALETTE = [
    { index: 0, name: 'Sky Blue', hex: '#0284C7', tint: 'rgba(2, 132, 199, 0.08)', gcalColorId: '7', gcalName: 'Peacock' },
    { index: 1, name: 'Emerald',  hex: '#059669', tint: 'rgba(5, 150, 105, 0.08)', gcalColorId: '10', gcalName: 'Basil' },
    { index: 2, name: 'Amber',    hex: '#D97706', tint: 'rgba(217, 119, 6, 0.08)', gcalColorId: '5', gcalName: 'Banana' },
    { index: 3, name: 'Rose',     hex: '#E11D48', tint: 'rgba(225, 29, 72, 0.08)', gcalColorId: '11', gcalName: 'Tomato' },
    { index: 4, name: 'Violet',   hex: '#7C3AED', tint: 'rgba(124, 58, 237, 0.08)', gcalColorId: '3', gcalName: 'Grape' },
    { index: 5, name: 'Teal',     hex: '#0D9488', tint: 'rgba(13, 148, 136, 0.08)', gcalColorId: '2', gcalName: 'Sage' },
    { index: 6, name: 'Orange',   hex: '#EA580C', tint: 'rgba(234, 88, 12, 0.08)', gcalColorId: '6', gcalName: 'Tangerine' },
    { index: 7, name: 'Indigo',   hex: '#4F46E5', tint: 'rgba(79, 70, 229, 0.08)', gcalColorId: '9', gcalName: 'Blueberry' },
    { index: 8, name: 'Pink',     hex: '#DB2777', tint: 'rgba(219, 39, 119, 0.08)', gcalColorId: '4', gcalName: 'Flamingo' },
    { index: 9, name: 'Slate',    hex: '#475569', tint: 'rgba(71, 85, 105, 0.08)', gcalColorId: '8', gcalName: 'Graphite' }
  ];

  const DEFAULT_TODAY_SECTIONS = {
    todayTasks: false,
    externalApps: false,
    quickMemo: false
  };

  const DEFAULT_SETTINGS = {
    mdCreateMode: 'auto',          // 'auto' | 'modal' | 'off'
    mdFolderMode: 'inbox',         // 'inbox' | 'resource_app'
    externalViewMode: 'group_by_app', // 'group_by_app' | 'timeline'
    compactSingleCardHeader: false,
    autoCollapseOnAllDone: false,
    gcalEnabled: false,
    gcalCalendarId: 'primary',     // 'primary' or secondary calendar id
    gcalCalendarLabel: '기본 캘린더',
    gcalDeletePolicy: 'delete'     // 'delete' | 'cancel_label'
  };

  // In-memory state mirrors (safe even on localStorage quota errors)
  let todaySectionCollapseState = { ...DEFAULT_TODAY_SECTIONS };
  let externalAppRegistry = {};
  let externalSyncMap = {};
  let externalSettings = { ...DEFAULT_SETTINGS };
  let pendingGcalQueue = [];
  let pendingCalendarDeletes = [];
  let inFlightMdLocks = new Set();
  let inFlightGcalLocks = new Set();
  let batchGcalTimer = null;
  let midnightExpiryTimer = null;
  let lastGcalSyncStatus = 'off'; // 'off' | 'synced' | 'pending' | 'error' | 'auth_needed'
  let lastGcalSyncError = '';
  let lastGcalSyncAt = 0;
  let isSyncingGcal = false;
  let initialized = false;
  let hooks = {};
  let completionModalCardId = null;

  // ---------------- Storage Helpers ----------------
  function safeReadJson(key, fallback) {
    try {
      const raw = global.localStorage?.getItem(key);
      if (!raw) return fallback;
      const parsed = JSON.parse(raw);
      return parsed && typeof parsed === 'object' ? parsed : fallback;
    } catch (_) {
      return fallback;
    }
  }

  function safeWriteJson(key, value) {
    try {
      global.localStorage?.setItem(key, JSON.stringify(value));
    } catch (_) {}
  }

  function normalizeRegistryEntry(appId, raw) {
    const src = (raw && typeof raw === 'object') ? raw : {};
    return {
      ...src,
      appId,
      isFocus: Boolean(src.isFocus),
      collapsed: Boolean(src.collapsed),
      autoCreateMdOnComplete: src.autoCreateMdOnComplete !== undefined ? Boolean(src.autoCreateMdOnComplete) : true,
      syncToGoogleCalendar: src.syncToGoogleCalendar !== undefined ? Boolean(src.syncToGoogleCalendar) : true
    };
  }

  function loadAllStateFromStorage() {
    const savedSec = safeReadJson(TODAY_SECTIONS_KEY, null);
    todaySectionCollapseState = {
      todayTasks: Boolean(savedSec?.todayTasks),
      externalApps: Boolean(savedSec?.externalApps),
      quickMemo: Boolean(savedSec?.quickMemo)
    };
    const savedReg = safeReadJson(REGISTRY_KEY, null);
    externalAppRegistry = {};
    if (savedReg && typeof savedReg === 'object' && !Array.isArray(savedReg)) {
      Object.keys(savedReg).forEach((k) => {
        const nid = normalizeAppId(k);
        externalAppRegistry[nid] = normalizeRegistryEntry(nid, savedReg[k]);
      });
    }
    const savedMap = safeReadJson(SYNC_MAP_KEY, null);
    externalSyncMap = (savedMap && typeof savedMap === 'object' && !Array.isArray(savedMap)) ? { ...savedMap } : {};
    const savedSet = safeReadJson(SETTINGS_KEY, null);
    externalSettings = {
      ...DEFAULT_SETTINGS,
      ...(savedSet && typeof savedSet === 'object' ? savedSet : {})
    };
    const savedQ = safeReadJson(PENDING_QUEUE_KEY, []);
    pendingGcalQueue = Array.isArray(savedQ) ? savedQ : [];
    const savedDelQ = safeReadJson(PENDING_CAL_DELETES_KEY, []);
    pendingCalendarDeletes = Array.isArray(savedDelQ) ? savedDelQ : [];
    refreshGcalStatusFlag();
  }

  function persistTodaySections() {
    safeWriteJson(TODAY_SECTIONS_KEY, todaySectionCollapseState);
  }

  function persistRegistry() {
    safeWriteJson(REGISTRY_KEY, externalAppRegistry);
  }

  function persistSyncMap() {
    safeWriteJson(SYNC_MAP_KEY, externalSyncMap);
  }

  function persistSettings() {
    safeWriteJson(SETTINGS_KEY, externalSettings);
  }

  function persistPendingQueue() {
    safeWriteJson(PENDING_QUEUE_KEY, pendingGcalQueue);
  }

  function persistPendingCalendarDeletes() {
    safeWriteJson(PENDING_CAL_DELETES_KEY, pendingCalendarDeletes);
  }

  function getKstTodayYmd(dateObj = new Date()) {
    const d = dateObj instanceof Date ? dateObj : new Date(dateObj);
    if (Number.isNaN(d.getTime())) return getKstTodayYmd(new Date());
    try {
      return new Intl.DateTimeFormat('en-CA', {
        timeZone: 'Asia/Seoul',
        year: 'numeric',
        month: '2-digit',
        day: '2-digit'
      }).format(d);
    } catch (_) {
      const kst = new Date(d.getTime() + 9 * 60 * 60 * 1000);
      return `${kst.getUTCFullYear()}-${String(kst.getUTCMonth() + 1).padStart(2, '0')}-${String(kst.getUTCDate()).padStart(2, '0')}`;
    }
  }

  function formatDurationKo(totalMinutes) {
    const mins = Math.max(0, Math.floor(Number(totalMinutes) || 0));
    if (mins < 60) return `${mins}분`;
    const h = Math.floor(mins / 60);
    const m = mins % 60;
    return m > 0 ? `${h}시간 ${m}분` : `${h}시간`;
  }

  function emitChange(type = 'state', detail = {}) {
    try {
      global.dispatchEvent?.(new CustomEvent('external-app-sync:changed', {
        detail: { type, ...detail }
      }));
    } catch (_) {}
  }

  // ---------------- Hashing & Color Helpers (FR-01) ----------------
  function fnv1aHash(str) {
    const s = String(str || '');
    let h = 0x811c9dc5;
    for (let i = 0; i < s.length; i++) {
      h ^= s.charCodeAt(i);
      h = Math.imul(h, 0x01000193);
    }
    return (h >>> 0).toString(16).padStart(8, '0');
  }

  function hashInt(str) {
    const s = String(str || '');
    let h = 2166136261;
    for (let i = 0; i < s.length; i++) {
      h ^= s.charCodeAt(i);
      h = Math.imul(h, 16777619);
    }
    return Math.abs(h >>> 0);
  }

  function isValidHexColor(val) {
    return /^#[0-9A-Fa-f]{6}$/.test(String(val || '').trim());
  }

  function hexToRgb(hex) {
    const clean = String(hex || '').replace('#', '');
    if (clean.length !== 6) return { r: 2, g: 132, b: 199 };
    return {
      r: parseInt(clean.slice(0, 2), 16),
      g: parseInt(clean.slice(2, 4), 16),
      b: parseInt(clean.slice(4, 6), 16)
    };
  }

  function hexToTint(hex, alpha = 0.08) {
    const { r, g, b } = hexToRgb(hex);
    return `rgba(${r}, ${g}, ${b}, ${alpha})`;
  }

  function findNearestGcalColorId(hex) {
    const rgb = hexToRgb(hex);
    let best = APP_COLOR_PALETTE[0];
    let bestDist = Infinity;
    for (const p of APP_COLOR_PALETTE) {
      const prgb = hexToRgb(p.hex);
      const dist = Math.pow(rgb.r - prgb.r, 2) + Math.pow(rgb.g - prgb.g, 2) + Math.pow(rgb.b - prgb.b, 2);
      if (dist < bestDist) {
        bestDist = dist;
        best = p;
      }
    }
    return best.gcalColorId;
  }

  function normalizeAppId(rawApp) {
    const clean = String(rawApp || '').trim().toLowerCase();
    return clean || DEFAULT_APP_ID;
  }

  function getPaletteForAppId(appId) {
    const norm = normalizeAppId(appId);
    const idx = hashInt(norm) % APP_COLOR_PALETTE.length;
    return APP_COLOR_PALETTE[idx];
  }

  function getDefaultIconForApp(appId) {
    const id = normalizeAppId(appId);
    if (/habit|습관|루틴|routine/.test(id)) return '🔥';
    if (/study|공부|독서|book|read/.test(id)) return '📚';
    if (/fit|health|운동|run|workout/.test(id)) return '🏃';
    if (/work|biz|업무|project|jira|linear|notion/.test(id)) return '💼';
    if (/mail|email|gmail|메일/.test(id)) return '✉️';
    if (/money|finance|가계부|자산/.test(id)) return '💰';
    if (/cal|일정|schedule/.test(id)) return '📅';
    if (id === DEFAULT_APP_ID) return '⚡';
    return '🧩';
  }

  function getAppMeta(rawApp, cardHint = null) {
    const appId = normalizeAppId(rawApp);
    const reg = externalAppRegistry[appId] || null;
    const pal = getPaletteForAppId(appId);

    const hintColor = String(cardHint?.source_app_color || cardHint?.payload?.source_app_color || cardHint?.payload?.appColor || '').trim();
    const hintLabel = String(cardHint?.source_app_label || cardHint?.payload?.source_app_label || cardHint?.payload?.appLabel || '').trim();

    const knownDef = KNOWN_APP_DEFAULTS[appId] || null;
    let colorHex = knownDef?.colorHex || pal.hex;
    let colorSource = knownDef ? 'known_default' : 'palette';
    if (reg?.colorHex && isValidHexColor(reg.colorHex)) {
      colorHex = reg.colorHex.toUpperCase();
      colorSource = 'custom';
    } else if (hintColor && isValidHexColor(hintColor)) {
      colorHex = hintColor.toUpperCase();
      colorSource = 'remote';
    }

    const gcalColorId = (reg?.gcalColorId && /^\d+$/.test(String(reg.gcalColorId)))
      ? String(reg.gcalColorId)
      : (colorSource === 'palette' ? pal.gcalColorId : findNearestGcalColorId(colorHex));

    const displayName = String(
      reg?.displayName
      || hintLabel
      || knownDef?.displayName
      || (appId === DEFAULT_APP_ID ? DEFAULT_APP_LABEL : (cardHint?.source_app || appId))
    ).trim() || DEFAULT_APP_LABEL;

    return {
      appId,
      displayName,
      colorHex,
      tintRgba: hexToTint(colorHex, 0.08),
      tintStrongRgba: hexToTint(colorHex, 0.14),
      borderRgba: hexToTint(colorHex, 0.35),
      gcalColorId,
      icon: String(reg?.icon || knownDef?.icon || getDefaultIconForApp(appId)),
      collapsed: Boolean(reg?.collapsed),
      isFocus: Boolean(reg?.isFocus),
      sortOrder: Number.isFinite(Number(reg?.sortOrder)) ? Number(reg.sortOrder) : 100,
      autoCreateMdOnComplete: reg?.autoCreateMdOnComplete !== undefined ? Boolean(reg.autoCreateMdOnComplete) : true,
      defaultParaTarget: reg?.defaultParaTarget || externalSettings.mdFolderMode || 'inbox',
      syncToGoogleCalendar: reg?.syncToGoogleCalendar !== undefined ? Boolean(reg.syncToGoogleCalendar) : true,
      colorSource
    };
  }

  function ensureAppsRegistered(cards = []) {
    let changed = false;
    (cards || []).forEach((card) => {
      if (!card) return;
      const appId = normalizeAppId(card.source_app);
      if (!externalAppRegistry[appId]) {
        const pal = getPaletteForAppId(appId);
        const knownDef = KNOWN_APP_DEFAULTS[appId] || null;
        const remoteColor = String(card.source_app_color || card.payload?.source_app_color || '').trim();
        const remoteLabel = String(card.source_app_label || card.payload?.source_app_label || '').trim();
        const nextOrder = Object.keys(externalAppRegistry).length + 1;
        externalAppRegistry[appId] = {
          appId,
          displayName: remoteLabel || knownDef?.displayName || (appId === DEFAULT_APP_ID ? DEFAULT_APP_LABEL : String(card.source_app || appId).trim()),
          colorHex: '', // empty means follow remote > known > palette until user customizes
          detectedColorHex: isValidHexColor(remoteColor) ? remoteColor.toUpperCase() : (knownDef?.colorHex || pal.hex),
          gcalColorId: isValidHexColor(remoteColor) ? findNearestGcalColorId(remoteColor) : (knownDef ? findNearestGcalColorId(knownDef.colorHex) : pal.gcalColorId),
          icon: knownDef?.icon || getDefaultIconForApp(appId),
          collapsed: false,
          isFocus: false,
          sortOrder: nextOrder,
          autoCreateMdOnComplete: true,
          defaultParaTarget: externalSettings.mdFolderMode || 'inbox',
          syncToGoogleCalendar: true
        };
        changed = true;
      } else {
        const existing = externalAppRegistry[appId];
        if (existing.isFocus === undefined) { existing.isFocus = false; changed = true; }
        const remoteLabel = String(card.source_app_label || card.payload?.source_app_label || '').trim();
        const remoteColor = String(card.source_app_color || card.payload?.source_app_color || '').trim();
        if (!existing.detectedColorHex && isValidHexColor(remoteColor)) {
          existing.detectedColorHex = remoteColor.toUpperCase();
          changed = true;
        }
        if (remoteLabel && (!existing.displayName || existing.displayName === appId)) {
          existing.displayName = remoteLabel;
          changed = true;
        }
      }
    });
    if (changed) persistRegistry();
    return changed;
  }

  function updateAppRegistry(appIdRaw, patch = {}) {
    const appId = normalizeAppId(appIdRaw);
    const knownDef = KNOWN_APP_DEFAULTS[appId] || null;
    const base = externalAppRegistry[appId] || {
      appId,
      displayName: knownDef?.displayName || (appId === DEFAULT_APP_ID ? DEFAULT_APP_LABEL : appId),
      colorHex: '',
      gcalColorId: knownDef ? findNearestGcalColorId(knownDef.colorHex) : getPaletteForAppId(appId).gcalColorId,
      icon: knownDef?.icon || getDefaultIconForApp(appId),
      collapsed: false,
      isFocus: false,
      sortOrder: Object.keys(externalAppRegistry).length + 1,
      autoCreateMdOnComplete: true,
      defaultParaTarget: 'inbox',
      syncToGoogleCalendar: true
    };
    const next = normalizeRegistryEntry(appId, { ...base, ...patch });
    if (patch.colorHex !== undefined) {
      const cleanHex = String(patch.colorHex || '').trim();
      if (!cleanHex) {
        next.colorHex = '';
        next.gcalColorId = knownDef ? findNearestGcalColorId(knownDef.colorHex) : getPaletteForAppId(appId).gcalColorId;
      } else if (isValidHexColor(cleanHex)) {
        next.colorHex = cleanHex.toUpperCase();
        next.gcalColorId = findNearestGcalColorId(next.colorHex);
      }
    }
    externalAppRegistry[appId] = next;
    persistRegistry();
    emitChange('registry', { appId });
    return next;
  }

  function setAppGroupFocus(appIdRaw, isFocus) {
    const appId = normalizeAppId(appIdRaw);
    const next = updateAppRegistry(appId, { isFocus: Boolean(isFocus) });
    emitChange('focus', { appId, isFocus: next.isFocus });
    return next;
  }

  function toggleAppGroupFocus(appIdRaw) {
    const appId = normalizeAppId(appIdRaw);
    const cur = Boolean(externalAppRegistry[appId]?.isFocus);
    return setAppGroupFocus(appId, !cur);
  }

  function getRegisteredApps() {
    return Object.values(externalAppRegistry).sort((a, b) => {
      const oa = Number.isFinite(Number(a.sortOrder)) ? Number(a.sortOrder) : 100;
      const ob = Number.isFinite(Number(b.sortOrder)) ? Number(b.sortOrder) : 100;
      if (oa !== ob) return oa - ob;
      return String(a.displayName || a.appId).localeCompare(String(b.displayName || b.appId), 'ko');
    });
  }

  // ---------------- FR-05: Today 3-Section Collapse State ----------------
  function getTodaySectionCollapseState() {
    return { ...todaySectionCollapseState };
  }

  function isTodaySectionCollapsed(key) {
    if (!(key in DEFAULT_TODAY_SECTIONS)) return false;
    return Boolean(todaySectionCollapseState[key]);
  }

  function setTodaySectionCollapsed(key, collapsed) {
    if (!(key in DEFAULT_TODAY_SECTIONS)) return todaySectionCollapseState;
    // Nested collapse isolation: never modifies externalAppRegistry[appId].collapsed!
    const next = Boolean(collapsed);
    if (next && key === 'quickMemo') {
      runBeforeMemoCollapseHook();
    }
    todaySectionCollapseState[key] = next;
    persistTodaySections();
    emitChange('today-sections', { key, collapsed: next });
    return { ...todaySectionCollapseState };
  }

  function toggleTodaySectionCollapsed(key) {
    return setTodaySectionCollapsed(key, !isTodaySectionCollapsed(key));
  }

  function setAllTodaySectionsCollapsed(collapsed) {
    const next = Boolean(collapsed);
    if (next && !todaySectionCollapseState.quickMemo) {
      runBeforeMemoCollapseHook();
    }
    todaySectionCollapseState = {
      todayTasks: next,
      externalApps: next,
      quickMemo: next
    };
    persistTodaySections();
    emitChange('today-sections', { all: true, collapsed: next });
    return { ...todaySectionCollapseState };
  }

  function areAllTodaySectionsCollapsed() {
    return Boolean(
      todaySectionCollapseState.todayTasks
      && todaySectionCollapseState.externalApps
      && todaySectionCollapseState.quickMemo
    );
  }

  function saveMemoDraft(text) {
    try {
      const s = String(text || '');
      if (s) global.localStorage?.setItem(MEMO_DRAFT_KEY, s);
      else global.localStorage?.removeItem(MEMO_DRAFT_KEY);
    } catch (_) {}
  }

  function getMemoDraft() {
    try {
      return String(global.localStorage?.getItem(MEMO_DRAFT_KEY) || '');
    } catch (_) {
      return '';
    }
  }

  function runBeforeMemoCollapseHook() {
    try {
      const inp = global.document?.getElementById('sb-today-memo-quick-input');
      if (inp) saveMemoDraft(inp.value);
      global.dispatchEvent?.(new CustomEvent('sb:before-collapse-memo'));
    } catch (_) {}
  }

  // ---------------- Settings Get/Set ----------------
  function getSettings() {
    return { ...externalSettings };
  }

  function updateSettings(patch = {}) {
    externalSettings = {
      ...externalSettings,
      ...(patch && typeof patch === 'object' ? patch : {})
    };
    persistSettings();
    refreshGcalStatusFlag();
    emitChange('settings', { settings: getSettings() });
    return getSettings();
  }

  // ---------------- FR-02: Grouping & Sorting ----------------
  function getCardSortTimeMs(card) {
    const st = String(card?.start_time || card?.payload?.start_time || '').trim();
    if (st) {
      const ms = Date.parse(st);
      if (Number.isFinite(ms)) return ms;
      const hm = st.match(/^(\d{1,2}):(\d{2})/);
      if (hm) return Number(hm[1]) * 60 + Number(hm[2]);
    }
    const upd = Date.parse(card?.updated_at || '');
    return Number.isFinite(upd) ? (1e15 + upd) : Number.MAX_SAFE_INTEGER;
  }

  function compareCardsWithinGroup(a, b) {
    const aDone = a.status === 'done' || a.completed ? 1 : 0;
    const bDone = b.status === 'done' || b.completed ? 1 : 0;
    if (aDone !== bDone) return aDone - bDone; // incomplete first
    const ta = getCardSortTimeMs(a);
    const tb = getCardSortTimeMs(b);
    if (ta !== tb) return ta - tb;
    return String(a.title || '').localeCompare(String(b.title || ''), 'ko');
  }

  function groupCardsByApp(cards = []) {
    ensureAppsRegistered(cards);
    const map = new Map();
    (cards || []).forEach((card) => {
      if (!card) return;
      const appId = normalizeAppId(card.source_app);
      if (!map.has(appId)) {
        map.set(appId, {
          appId,
          meta: getAppMeta(appId, card),
          cards: []
        });
      }
      map.get(appId).cards.push(card);
    });

    const groups = Array.from(map.values()).map((g) => {
      g.cards.sort(compareCardsWithinGroup);
      g.totalCount = g.cards.length;
      g.doneCount = g.cards.filter((c) => c.status === 'done').length;
      g.incompleteCount = g.totalCount - g.doneCount;
      g.totalDurationMinutes = g.cards.reduce((sum, c) => {
        const raw = c?.duration_minutes ?? c?.duration_min ?? c?.payload?.duration_minutes ?? c?.payload?.duration_min ?? 0;
        const n = Number(raw);
        return sum + (Number.isFinite(n) ? Math.max(0, Math.floor(n)) : 0);
      }, 0);
      g.durationLabel = formatDurationKo(g.totalDurationMinutes);
      g.summaryLabel = `${g.doneCount}/${g.totalCount} · ${g.durationLabel}`;
      g.isFocus = Boolean(externalAppRegistry[g.appId]?.isFocus);
      g.allDone = g.totalCount > 0 && g.incompleteCount === 0;
      g.syncStatus = getGroupGcalStatus(g);
      return g;
    });

    // Sort: sortOrder asc -> apps with incomplete cards first -> displayName ko
    groups.sort((a, b) => {
      if (a.meta.sortOrder !== b.meta.sortOrder) return a.meta.sortOrder - b.meta.sortOrder;
      const aHasInc = a.incompleteCount > 0 ? 0 : 1;
      const bHasInc = b.incompleteCount > 0 ? 0 : 1;
      if (aHasInc !== bHasInc) return aHasInc - bHasInc;
      return a.meta.displayName.localeCompare(b.meta.displayName, 'ko');
    });

    return groups;
  }

  function getFocusedAppGroups(cards = null) {
    const srcCards = Array.isArray(cards) ? cards : (global.BrainSupabaseDailyCards?.getTodayCards?.() || []);
    const groups = groupCardsByApp(srcCards);
    const byId = new Map(groups.map((g) => [g.appId, g]));
    const focused = [];
    // Include focused apps that have cards today first
    groups.forEach((g) => {
      if (g.isFocus) focused.push({ type: 'external_app_group', sourceApp: g.appId, ...g });
    });
    // Also include focused apps registered with 0 cards today
    getRegisteredApps().forEach((reg) => {
      if (reg?.isFocus && !byId.has(reg.appId)) {
        const meta = getAppMeta(reg.appId);
        focused.push({
          type: 'external_app_group',
          sourceApp: reg.appId,
          appId: reg.appId,
          meta,
          cards: [],
          totalCount: 0,
          doneCount: 0,
          incompleteCount: 0,
          totalDurationMinutes: 0,
          durationLabel: '0분',
          summaryLabel: '0/0 · 0분',
          isFocus: true,
          allDone: false,
          syncStatus: 'off'
        });
      }
    });
    return focused;
  }

  function sortCardsForTimeline(cards = []) {
    ensureAppsRegistered(cards);
    return (cards || []).slice().sort(compareCardsWithinGroup);
  }

  function toggleAppGroupCollapsed(appIdRaw, currentGroupAllDone = false) {
    const appId = normalizeAppId(appIdRaw);
    const cur = Boolean(externalAppRegistry[appId]?.collapsed);
    // Keep user's explicit toggle cleanly in externalAppRegistry
    return updateAppRegistry(appId, { collapsed: !cur, autoCollapsedHandled: currentGroupAllDone });
  }

  // ---------------- Sync Map Helpers ----------------
  function getSyncEntry(externalCardId) {
    return externalSyncMap[String(externalCardId || '')] || null;
  }

  function upsertSyncEntry(externalCardId, patch = {}) {
    const id = String(externalCardId || '').trim();
    if (!id) return null;
    const prev = externalSyncMap[id] || {
      externalCardId: id,
      sourceApp: DEFAULT_APP_ID,
      mdCardId: '',
      gcalEventId: '',
      gcalCalendarId: externalSettings.gcalCalendarId || 'primary',
      lastSyncedHash: '',
      lastSyncedAt: '',
      syncStatus: 'pending'
    };
    const next = { ...prev, ...patch, externalCardId: id };
    externalSyncMap[id] = next;
    persistSyncMap();
    return next;
  }

  function getGroupGcalStatus(group) {
    if (!externalSettings.gcalEnabled) return 'off';
    if (!group?.meta?.syncToGoogleCalendar) return 'off';
    const statuses = (group.cards || []).map((c) => getSyncEntry(c.id)?.syncStatus || 'pending');
    if (statuses.some((s) => s === 'error')) return 'error';
    if (statuses.some((s) => s === 'pending')) return 'pending';
    if (statuses.some((s) => s === 'synced')) return 'synced';
    return 'pending';
  }

  // ---------------- FR-03: MD Card Registration Pipeline ----------------
  function sanitizeFilePart(str, maxLen = 40) {
    return String(str || '')
      .replace(/[/\\:*?"<>|]/g, '_')
      .replace(/\s+/g, ' ')
      .trim()
      .slice(0, maxLen) || 'card';
  }

  function buildMdFileName(card, appMeta) {
    const ymd = String(card.plan_date || new Date().toISOString()).slice(0, 10);
    const appPart = sanitizeFilePart(appMeta.displayName, 20);
    const titlePart = sanitizeFilePart(card.title, 44);
    const rawBase = `${ymd}_${appPart}_${titlePart}`.slice(0, 77); // + ".md" = 80 max
    return rawBase;
  }

  function formatTimeHHMM(val) {
    const s = String(val || '').trim();
    if (!s) return '';
    const hm = s.match(/^(\d{1,2}):(\d{2})/);
    if (hm) return `${String(hm[1]).padStart(2, '0')}:${hm[2]}`;
    const d = new Date(s);
    if (!Number.isNaN(d.getTime())) {
      return `${String(d.getHours()).padStart(2, '0')}:${String(d.getMinutes()).padStart(2, '0')}`;
    }
    return '';
  }

  function formatLocalIsoWithOffset(dateObj = new Date()) {
    const d = dateObj instanceof Date ? dateObj : new Date(dateObj);
    const pad = (n) => String(n).padStart(2, '0');
    const offMin = -d.getTimezoneOffset();
    const sign = offMin >= 0 ? '+' : '-';
    const absOff = Math.abs(offMin);
    return `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())}T${pad(d.getHours())}:${pad(d.getMinutes())}:${pad(d.getSeconds())}${sign}${pad(Math.floor(absOff / 60))}:${pad(absOff % 60)}`;
  }

  function formatDateTimeDisplay(isoStr) {
    const d = new Date(isoStr || Date.now());
    if (Number.isNaN(d.getTime())) return String(isoStr || '');
    const pad = (n) => String(n).padStart(2, '0');
    return `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())} ${pad(d.getHours())}:${pad(d.getMinutes())}`;
  }

  function yamlEscape(val) {
    const s = String(val ?? '').replace(/\r?\n/g, ' ').trim();
    if (!s) return '';
    if (/[:#[\]{}&*!|>'"%@`]/.test(s) || /^\s|\s$/.test(s)) {
      return `"${s.replace(/\\/g, '\\\\').replace(/"/g, '\\"')}"`;
    }
    return s;
  }

  function buildExternalMdContent(card, appMeta, { status = 'completed', completedAtIso = '', reflection = '', gcalEventId = '' } = {}) {
    const ymd = String(card.plan_date || new Date().toISOString().slice(0, 10)).slice(0, 10);
    const doneIso = completedAtIso || formatLocalIsoWithOffset(new Date());
    const startHM = formatTimeHHMM(card.start_time || card.payload?.start_time);
    const endHM = formatTimeHHMM(card.end_time || card.payload?.end_time);
    const timeRange = startHM ? (endHM ? `${startHM} ~ ${endHM}` : startHM) : '종일';
    const linkUrl = String(card.external_url || card.deep_link || '').trim();
    const description = String(card.description || card.payload?.description || card.payload?.summary || card.payload?.note || '').trim();
    const appTag = appMeta.displayName.replace(/\s+/g, '');

    const lines = [
      '---',
      'type: external_completed_card',
      `source_app: ${yamlEscape(appMeta.appId)}`,
      `source_app_label: ${yamlEscape(appMeta.displayName)}`,
      `external_card_id: ${yamlEscape(card.id)}`,
      `plan_date: ${ymd}`,
      `completed_at: ${doneIso}`,
      `gcal_event_id: ${yamlEscape(gcalEventId || '')}`,
      `status: ${status}`,
      'tags:',
      '  - 외부연동',
      `  - ${yamlEscape(appTag)}`,
      '---',
      '',
      `# [${appMeta.displayName}] ${card.title}`,
      '',
      `- **예정일**: ${ymd} (${timeRange})`,
      `- **완료 시각**: ${formatDateTimeDisplay(doneIso)}`
    ];
    if (linkUrl) {
      lines.push(`- **원본 링크**: [외부 앱에서 보기](${linkUrl})`);
    }
    lines.push('', '## 원본 설명', description || '(설명 없음)', '', '## 완료 기록 및 회고', String(reflection || '').trim());
    return lines.join('\n');
  }

  function upsertFrontmatterFields(markdown, fields = {}) {
    const src = String(markdown || '');
    const m = src.match(/^---\r?\n([\s\S]*?)\r?\n---(\r?\n|$)/);
    if (!m) return src;
    const lines = m[1].split(/\r?\n/);
    const remaining = { ...fields };
    const updated = lines.map((line) => {
      const km = line.match(/^([a-zA-Z0-9_]+):/);
      if (!km) return line;
      const key = km[1];
      if (Object.prototype.hasOwnProperty.call(remaining, key)) {
        const val = remaining[key];
        delete remaining[key];
        return `${key}: ${yamlEscape(val)}`;
      }
      return line;
    });
    Object.keys(remaining).forEach((k) => {
      updated.push(`${k}: ${yamlEscape(remaining[k])}`);
    });
    return `---\n${updated.join('\n')}\n---${m[2] || '\n'}${src.slice(m[0].length)}`;
  }

  function getOrCreateTargetFolder(appMeta) {
    const Store = global.BrainStore;
    const root = Store?.state?.fileSystem;
    if (!root) return null;
    if (!Array.isArray(root.children)) root.children = [];

    const folderMode = externalSettings.mdFolderMode || appMeta.defaultParaTarget || 'inbox';
    if (folderMode === 'resource_app') {
      let resRoot = root.children.find((c) => c && c.type === 'folder' && (c.name === '자료' || c.name === 'Resources'));
      if (!resRoot) {
        resRoot = Store.touchNode({ id: Store.genId(), type: 'folder', name: '자료', icon: '📚', children: [] });
        root.children.push(resRoot);
      }
      if (!Array.isArray(resRoot.children)) resRoot.children = [];
      let extLog = resRoot.children.find((c) => c && c.type === 'folder' && c.name === '외부연동로그');
      if (!extLog) {
        extLog = Store.touchNode({ id: Store.genId(), type: 'folder', name: '외부연동로그', icon: '⚡', children: [] });
        resRoot.children.push(extLog);
      }
      if (!Array.isArray(extLog.children)) extLog.children = [];
      const appFolderName = sanitizeFilePart(appMeta.displayName, 30);
      let appFolder = extLog.children.find((c) => c && c.type === 'folder' && c.name === appFolderName);
      if (!appFolder) {
        appFolder = Store.touchNode({ id: Store.genId(), type: 'folder', name: appFolderName, icon: appMeta.icon || '🧩', children: [] });
        extLog.children.push(appFolder);
      }
      if (!Array.isArray(appFolder.children)) appFolder.children = [];
      return appFolder;
    }

    if (typeof hooks.getOrCreateDailyMemoFolder === 'function') {
      return hooks.getOrCreateDailyMemoFolder();
    }
    let inbox = root.children.find((c) => c && c.type === 'folder' && (c.id === 'daily-memo-inbox' || c.name === '일일 메모함' || c.name === '수신함'));
    if (!inbox) {
      inbox = Store.touchNode({ id: 'daily-memo-inbox', type: 'folder', name: '일일 메모함', icon: '🗂️', tag: '#일일메모', children: [] });
      root.children.unshift(inbox);
    }
    if (!Array.isArray(inbox.children)) inbox.children = [];
    return inbox;
  }

  function findExistingMdDocForExternalCard(externalCardId) {
    const Store = global.BrainStore;
    if (!Store?.state?.fileSystem) return null;
    const extId = String(externalCardId || '').trim();
    if (!extId) return null;

    // 1) Check sync map first
    const mapped = getSyncEntry(extId);
    if (mapped?.mdCardId) {
      const hit = Store.findNodeAndParent?.(mapped.mdCardId)?.node;
      if (hit && hit.type === 'doc') return hit;
    }

    // 2) Scan Store docs by externalOrigin or Frontmatter external_card_id
    const allDocs = Store.collectAllNodes?.(Store.state.fileSystem) || [];
    const escapedId = extId.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
    const fmRegex = new RegExp(`^external_card_id:\\s*["']?${escapedId}["']?\\s*$`, 'm');
    for (const d of allDocs) {
      if (!d || d.type !== 'doc') continue;
      if (d.externalOrigin?.externalCardId === extId) return d;
      if (d.summary && fmRegex.test(String(d.summary))) return d;
    }
    return null;
  }

  function ensureMdCardForExternalCard(card, { status = 'completed', reflection = '', appendReflection = false, showOpenToast = true } = {}) {
    const Store = global.BrainStore;
    if (!card?.id || !Store?.state?.fileSystem) return { ok: false, skipped: true };
    const extId = String(card.id);
    if (inFlightMdLocks.has(extId)) return { ok: false, locked: true };
    inFlightMdLocks.add(extId);

    try {
      const appMeta = getAppMeta(card.source_app, card);
      const syncEntry = getSyncEntry(extId);
      const gcalEventId = syncEntry?.gcalEventId || card.gcal_event_id || '';
      const completedAtIso = formatLocalIsoWithOffset(new Date());
      let doc = findExistingMdDocForExternalCard(extId);
      let created = false;

      if (doc) {
        // Idempotent Upsert: update frontmatter status/completed_at/gcal_event_id ONLY — preserve user notes!
        let nextSummary = upsertFrontmatterFields(doc.summary || '', {
          status,
          completed_at: status === 'completed' ? completedAtIso : (doc.externalOrigin?.completedAt || completedAtIso),
          gcal_event_id: gcalEventId || doc.externalOrigin?.gcalEventId || ''
        });
        if (appendReflection && String(reflection || '').trim()) {
          nextSummary = `${nextSummary.trimEnd()}\n\n${String(reflection).trim()}\n`;
        }
        doc.summary = nextSummary;
        doc.cardOrigin = 'external_app';
        doc.externalOrigin = {
          ...(doc.externalOrigin || {}),
          externalCardId: extId,
          sourceApp: appMeta.appId,
          sourceAppLabel: appMeta.displayName,
          planDate: card.plan_date || '',
          deepLink: card.external_url || card.deep_link || '',
          gcalEventId: gcalEventId || doc.externalOrigin?.gcalEventId || '',
          status,
          completedAt: status === 'completed' ? completedAtIso : (doc.externalOrigin?.completedAt || '')
        };
        if (status === 'completed') {
          doc.completed = true;
          doc.completedAt = Date.now();
          doc.status = 'done';
        } else if (status === 'reopened') {
          doc.completed = false;
          doc.status = 'todo';
        }
        Store.touchNode(doc);
      } else {
        // Never create a brand-new MD card on uncomplete/reopen
        if (status === 'reopened') return { ok: true, skipped: true };
        const folder = getOrCreateTargetFolder(appMeta);
        if (!folder) return { ok: false, error: '저장 폴더를 찾을 수 없습니다.' };
        const baseName = buildMdFileName(card, appMeta);
        const fileName = typeof hooks.getUniqueNameInFolder === 'function'
          ? hooks.getUniqueNameInFolder(folder, baseName, '.md')
          : `${baseName}.md`;
        const appTagClean = appMeta.displayName.replace(/\s+/g, '');
        const mdContent = buildExternalMdContent(card, appMeta, { status, completedAtIso, reflection, gcalEventId });

        doc = Store.touchNode({
          id: `md_${String(card.plan_date || '').replace(/-/g, '') || 'ext'}_${Store.genId ? Store.genId().slice(-6) : Math.random().toString(36).slice(2, 8)}`,
          type: 'doc',
          name: fileName,
          icon: appMeta.icon || '⚡',
          tag: `#외부연동 #${appTagClean}`,
          customTags: ['외부연동', appTagClean],
          cardRole: 'N', // Record/note — NEVER pushed to Google Tasks!
          cardKind: 'memo',
          cardOrigin: 'external_app',
          externalOrigin: {
            externalCardId: extId,
            sourceApp: appMeta.appId,
            sourceAppLabel: appMeta.displayName,
            planDate: card.plan_date || '',
            deepLink: card.external_url || card.deep_link || '',
            gcalEventId,
            status,
            completedAt: completedAtIso
          },
          startDate: card.plan_date || '',
          endDate: card.plan_date || '',
          completed: status === 'completed',
          completedAt: status === 'completed' ? Date.now() : 0,
          status: status === 'completed' ? 'done' : 'todo',
          summary: mdContent,
          createdAt: Date.now()
        });
        folder.children.unshift(doc);
        created = true;
      }

      upsertSyncEntry(extId, {
        sourceApp: appMeta.appId,
        mdCardId: doc.id,
        gcalEventId: gcalEventId || syncEntry?.gcalEventId || ''
      });

      Store.persistFS?.();
      if (typeof hooks.saveAndRender === 'function') hooks.saveAndRender();
      else global.BrainParaDashboard?.renderAll?.();

      // Best-effort writeback of sb_md_card_id to Supabase (skipped cleanly if legacy schema)
      if (created && global.BrainSupabaseDailyCards?.updateExtendedFields) {
        global.BrainSupabaseDailyCards.updateExtendedFields(extId, { sb_md_card_id: doc.id }).catch(() => {});
      }

      if (showOpenToast) {
        showMdCreatedToast(doc, created ? 'MD 카드로 등록됨' : (status === 'reopened' ? 'MD 카드 상태: reopened 갱신' : '기존 MD 카드 상태 갱신됨'));
      }
      return { ok: true, doc, created };
    } finally {
      inFlightMdLocks.delete(extId);
    }
  }

  function showMdCreatedToast(doc, label) {
    const container = global.document?.getElementById('toast-container');
    if (!container || !doc) {
      hooks.showToast?.(`📝 ${label}`);
      return;
    }
    const toast = global.document.createElement('div');
    toast.className = 'toast sb-ext-md-toast';
    const msg = global.document.createElement('span');
    msg.textContent = `📝 ${label}`;
    const openBtn = global.document.createElement('button');
    openBtn.type = 'button';
    openBtn.className = 'sb-ext-toast-open-btn';
    openBtn.textContent = '열기';
    openBtn.addEventListener('click', (e) => {
      e.stopPropagation();
      toast.remove();
      if (typeof hooks.openDoc === 'function') hooks.openDoc(doc);
      else global.BrainParaDashboard?.openCardProps?.(doc);
    });
    toast.appendChild(msg);
    toast.appendChild(openBtn);
    container.appendChild(toast);
    setTimeout(() => { try { toast.remove(); } catch (_) {} }, 4500);
  }

  // ---------------- External Card Completion Modal (Mode B) ----------------
  function openExternalCompletionModal(card) {
    const modal = global.document?.getElementById('ext-card-complete-modal');
    if (!modal || !card) {
      // Fallback to auto create if modal DOM isn't mounted
      return completeExternalCard(card, { forceMode: 'auto' });
    }
    completionModalCardId = card.id;
    const appMeta = getAppMeta(card.source_app, card);
    const titleEl = global.document.getElementById('ecm-card-title');
    const badgeEl = global.document.getElementById('ecm-app-badge');
    const textarea = global.document.getElementById('ecm-md-textarea');
    const simpleChk = global.document.getElementById('ecm-create-meta-chk');
    if (titleEl) titleEl.textContent = card.title;
    if (badgeEl) {
      badgeEl.textContent = `${appMeta.icon} ${appMeta.displayName}`;
      badgeEl.style.background = appMeta.tintStrongRgba;
      badgeEl.style.color = appMeta.colorHex;
      badgeEl.style.borderColor = appMeta.borderRgba;
    }
    if (textarea) {
      textarea.value = '';
      textarea.placeholder = '완료 기록, 배운 점, 회고를 마크다운으로 입력하세요... (비워도 메타데이터가 자동 저장됩니다)';
    }
    if (simpleChk) simpleChk.checked = true;
    modal.style.display = 'flex';
    setTimeout(() => textarea?.focus(), 60);
  }

  function closeExternalCompletionModal() {
    const modal = global.document?.getElementById('ext-card-complete-modal');
    if (modal) modal.style.display = 'none';
    completionModalCardId = null;
  }

  async function submitExternalCompletionModal({ skipMd = false } = {}) {
    const Supa = global.BrainSupabaseDailyCards;
    const card = completionModalCardId ? Supa?.getCardById?.(completionModalCardId) : null;
    const reflection = String(global.document?.getElementById('ecm-md-textarea')?.value || '').trim();
    const createMetaOnSimple = Boolean(global.document?.getElementById('ecm-create-meta-chk')?.checked);
    closeExternalCompletionModal();
    if (!card) return;

    const shouldCreateMd = !skipMd || createMetaOnSimple;
    const res = await Supa.updateCardStatus(card.id, 'done');
    if (!res?.ok) {
      hooks.showToast?.(`⚠️ Supabase 동기화 실패 (로컬 MD 처리 계속): ${res?.error || ''}`);
    }
    if (shouldCreateMd) {
      ensureMdCardForExternalCard(card, { status: 'completed', reflection, appendReflection: Boolean(reflection), showOpenToast: true });
    }
    scheduleGcalSync([card]);
  }

  async function completeExternalCard(card, { forceMode = null } = {}) {
    const Supa = global.BrainSupabaseDailyCards;
    if (!card || !Supa) return { ok: false };
    const appMeta = getAppMeta(card.source_app, card);
    const mode = forceMode || externalSettings.mdCreateMode || 'auto';
    const isCurrentlyDone = card.status === 'done' || card.completed;

    if (isCurrentlyDone) {
      // Uncomplete (reopen): NEVER delete existing MD card, update status to 'reopened'
      const res = await Supa.updateCardStatus(card.id, 'todo');
      if (findExistingMdDocForExternalCard(card.id)) {
        ensureMdCardForExternalCard(card, { status: 'reopened', showOpenToast: false });
      }
      scheduleGcalSync([res?.card || card]);
      if (!res?.ok) hooks.showToast?.(`⚠️ Supabase 상태 복원 실패: ${res?.error || ''}`);
      else hooks.showToast?.(`↩️ [${appMeta.displayName}] "${card.title}" 진행 중으로 복원됨`);
      return res;
    }

    // Completing card
    if (mode === 'modal' && appMeta.autoCreateMdOnComplete !== false) {
      openExternalCompletionModal(card);
      return { ok: true, modalOpened: true };
    }

    const res = await Supa.updateCardStatus(card.id, 'done');
    if (mode !== 'off' && appMeta.autoCreateMdOnComplete !== false) {
      ensureMdCardForExternalCard(res?.card || card, { status: 'completed', showOpenToast: true });
    }
    scheduleGcalSync([res?.card || card]);
    if (!res?.ok && !res?.queued) {
      hooks.showToast?.(`⚠️ Supabase 동기화 실패: ${res?.error || '오프라인 대기열 저장'}`);
    } else if (mode === 'off') {
      hooks.showToast?.(`✅ [${appMeta.displayName}] "${card.title}" 완료 처리됨`);
    }
    return res;
  }

  // Called whenever Supabase pulls cards — auto-create MD once for remotely-completed cards
  function handleIncomingCards(cards = [], planDate = '') {
    ensureAppsRegistered(cards);
    const todayKst = getKstTodayYmd();
    const mode = externalSettings.mdCreateMode || 'auto';
    if (mode !== 'off') {
      (cards || []).forEach((card) => {
        if (!card || !card.id) return;
        const appMeta = getAppMeta(card.source_app, card);
        if (appMeta.autoCreateMdOnComplete === false) return;
        const isDone = card.status === 'done' || card.completed;
        if (!isDone) return;
        const entry = getSyncEntry(card.id);
        if (entry?.mdCardId && global.BrainStore?.findNodeAndParent?.(entry.mdCardId)?.node) return;
        // Create 1 MD card quietly without spamming toasts on bulk background fetch
        ensureMdCardForExternalCard(card, { status: 'completed', showOpenToast: false });
      });
    }

    // Track status & planDate in syncMap for expiry/calendar mapping accuracy
    (cards || []).forEach((card) => {
      if (!card || !card.id) return;
      const existing = getSyncEntry(card.id);
      if (existing) {
        const nextStatus = card.status === 'done' || card.completed ? 'done' : 'todo';
        if (existing.status !== nextStatus || (card.plan_date && existing.planDate !== card.plan_date)) {
          upsertSyncEntry(card.id, { status: nextStatus, planDate: card.plan_date || existing.planDate || '' });
        }
      }
    });

    // Only keep today/future cards for GCal sync; expire past todo cards locally (never mutate Supabase!)
    const activeCards = (cards || []).filter((c) => {
      if (!c) return false;
      const pd = String(c.plan_date || planDate || '').slice(0, 10);
      const isTodo = c.status !== 'done' && !c.completed;
      return !(pd && pd < todayKst && isTodo);
    });

    expirePastIncompleteExternalCards({ checkRemoteReadOnly: false }).catch(() => {});

    // Detect deleted cards for this planDate when GCal sync is enabled
    if (externalSettings.gcalEnabled && planDate && Array.isArray(activeCards)) {
      const currentIds = new Set(activeCards.map((c) => String(c.id)));
      Object.values(externalSyncMap).forEach((entry) => {
        if (!entry || !entry.gcalEventId || entry.deletedHandled) return;
        if (entry.planDate && entry.planDate === planDate && !currentIds.has(entry.externalCardId)) {
          enqueueGcalOp({ op: 'delete', externalCardId: entry.externalCardId, gcalEventId: entry.gcalEventId, calendarId: entry.gcalCalendarId || externalSettings.gcalCalendarId || 'primary' });
        }
      });
    }

    if (externalSettings.gcalEnabled && activeCards.length > 0) {
      scheduleGcalSync(activeCards);
    }
  }

  // ---------------- FR-04: Google Calendar Sync ----------------
  function refreshGcalStatusFlag() {
    if (!externalSettings.gcalEnabled) {
      lastGcalSyncStatus = 'off';
      return;
    }
    const Auth = global.BrainAuth;
    const isGuest = !Auth?.isSignedIn?.();
    const hasToken = Boolean(Auth?.getDriveAccessToken?.());
    if (isGuest || Auth?.isFileProtocol?.()) {
      lastGcalSyncStatus = pendingGcalQueue.length > 0 ? 'pending' : 'auth_needed';
      return;
    }
    if (!hasToken) {
      lastGcalSyncStatus = 'auth_needed';
      return;
    }
    if (pendingGcalQueue.length > 0) {
      lastGcalSyncStatus = 'pending';
      return;
    }
    if (lastGcalSyncError) {
      lastGcalSyncStatus = 'error';
      return;
    }
    lastGcalSyncStatus = lastGcalSyncAt > 0 ? 'synced' : 'pending';
  }

  function getGcalAuthStatus() {
    const Auth = global.BrainAuth;
    if (!Auth || Auth.isFileProtocol?.()) return { state: 'guest', label: '게스트/file:// 미지원' };
    if (!Auth.isSignedIn?.()) return { state: 'guest', label: '게스트 모드 미지원' };
    const token = Auth.getDriveAccessToken?.();
    if (!token) return { state: 'auth_needed', label: '권한 필요' };
    const ver = Number(Auth.getTokenScopeVersion?.() || 1);
    if (ver < 2) return { state: 'auth_needed', label: '캘린더 권한 추가 필요' };
    return { state: 'connected', label: '연결됨' };
  }

  async function requestCalendarConsent() {
    const Auth = global.BrainAuth;
    const fbCfg = global.BrainStore?.state?.settings?.firebaseConfig;
    if (!Auth || !fbCfg || !Auth.isConfigComplete?.(fbCfg)) {
      throw new Error('Firebase 설정이 완료되지 않았습니다.');
    }
    await Auth.reconnectDrive(fbCfg, true);
    const token = Auth.getDriveAccessToken?.();
    refreshGcalStatusFlag();
    emitChange('gcal-auth');
    return Boolean(token);
  }

  async function gcalFetchWithRetry(url, token, options = {}, attempt = 0) {
    if (global.AIGuard && !global.AIGuard.canEgress('calendar')) {
      const err = new Error('로컬 전용 모드에서는 Google Calendar 외부 전송이 차단됩니다.');
      err.status = 403;
      throw err;
    }
    const headers = {
      Authorization: `Bearer ${token}`,
      ...(options.headers || {})
    };
    const resp = await global.fetch(url, { ...options, headers });
    if ((resp.status === 429 || resp.status >= 500) && attempt < RETRY_DELAYS_MS.length) {
      await new Promise((r) => setTimeout(r, RETRY_DELAYS_MS[attempt]));
      return gcalFetchWithRetry(url, token, options, attempt + 1);
    }
    if (!resp.ok) {
      const errBody = await resp.json().catch(() => ({}));
      const err = new Error(errBody?.error?.message || `Google Calendar HTTP ${resp.status}`);
      err.status = resp.status;
      throw err;
    }
    if (resp.status === 204) return {};
    return resp.json().catch(() => ({}));
  }

  async function createOrFindDedicatedCalendar() {
    const token = global.BrainAuth?.getDriveAccessToken?.();
    if (!token) throw new Error('Google 로그인이 필요합니다.');
    const list = await gcalFetchWithRetry(`${GCAL_API_ROOT}/users/me/calendarList`, token, { method: 'GET' });
    const existing = (list?.items || []).find((c) => c && c.summary === DEDICATED_CAL_NAME);
    if (existing?.id) {
      updateSettings({ gcalCalendarId: existing.id, gcalCalendarLabel: DEDICATED_CAL_NAME });
      return existing;
    }
    const tz = (Intl.DateTimeFormat?.().resolvedOptions?.().timeZone) || 'Asia/Seoul';
    const created = await gcalFetchWithRetry(`${GCAL_API_ROOT}/calendars`, token, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        summary: DEDICATED_CAL_NAME,
        description: 'Second Brain OS 외부 앱 연동(daily_cards) 전용 캘린더',
        timeZone: tz
      })
    });
    if (created?.id) {
      updateSettings({ gcalCalendarId: created.id, gcalCalendarLabel: DEDICATED_CAL_NAME });
    }
    return created;
  }

  function addOneDayYmd(ymd) {
    const m = String(ymd || '').match(/^(\d{4})-(\d{2})-(\d{2})/);
    if (!m) return ymd;
    const utcMs = Date.UTC(Number(m[1]), Number(m[2]) - 1, Number(m[3]) + 1);
    const d = new Date(utcMs);
    return `${d.getUTCFullYear()}-${String(d.getUTCMonth() + 1).padStart(2, '0')}-${String(d.getUTCDate()).padStart(2, '0')}`;
  }

  function buildGcalEventPayload(card, appMeta, mdCardId = '') {
    const isDone = card.status === 'done' || card.completed;
    const planDate = String(card.plan_date || getKstTodayYmd()).slice(0, 10);
    const rawStart = String(card.payload?.start_time || card.start_time || '').trim();
    const rawEnd = String(card.payload?.end_time || card.end_time || '').trim();
    const rawDur = card.duration_minutes ?? card.duration_min ?? card.payload?.duration_minutes ?? card.payload?.duration_min ?? 0;
    const durMin = Math.max(0, Math.floor(Number(rawDur) || 0));
    const ianaTz = 'Asia/Seoul';

    const parseStartDate = (raw) => {
      if (!raw) return null;
      if (/^\d{1,2}:\d{2}/.test(raw)) {
        const hhmm = raw.match(/^(\d{1,2}):(\d{2})/);
        if (!hhmm) return null;
        const d = new Date(`${planDate}T${String(hhmm[1]).padStart(2, '0')}:${hhmm[2]}:00+09:00`);
        return Number.isNaN(d.getTime()) ? null : d;
      }
      const d = new Date(raw);
      return Number.isNaN(d.getTime()) ? null : d;
    };

    const startDt = parseStartDate(rawStart);
    let startObj;
    let endObj;
    if (startDt) {
      let endDt = parseStartDate(rawEnd);
      if (!endDt || endDt.getTime() <= startDt.getTime()) {
        const mins = durMin > 0 ? durMin : 30;
        endDt = new Date(startDt.getTime() + mins * 60000);
      }
      startObj = { dateTime: startDt.toISOString(), timeZone: ianaTz };
      endObj = { dateTime: endDt.toISOString(), timeZone: ianaTz };
    } else {
      // No payload.start_time -> All-day event (start.date = plan_date, end.date = plan_date + 1 day)
      startObj = { date: planDate };
      endObj = { date: addOneDayYmd(planDate) };
    }

    const durLabel = durMin > 0 ? formatDurationKo(durMin) : '';
    const appTag = appMeta.appId && appMeta.appId !== DEFAULT_APP_ID ? appMeta.appId : appMeta.displayName;
    const summary = `${isDone ? '✅ ' : ''}[${appTag}] ${card.title}${durLabel ? ` · ${durLabel}` : ''}`;
    const descLines = [];
    if (card.category) {
      descLines.push(`분류: ${card.category}`);
    }
    if (durMin > 0) {
      descLines.push(`소요시간: ${durLabel} (${durMin}분)`);
    }
    if (card.description || card.payload?.description) {
      descLines.push(String(card.description || card.payload.description).trim());
    }
    if (card.external_url || card.deep_link) {
      descLines.push(`원본 링크: ${card.external_url || card.deep_link}`);
    }
    if (mdCardId) {
      descLines.push(`Second Brain MD 카드 ID: ${mdCardId}`);
    }
    descLines.push(`출처: Second Brain 외부 앱 (${appMeta.appId})`);

    const hashInput = [
      card.title, planDate, rawStart, rawEnd, String(durMin),
      String(isDone), appMeta.appId, appMeta.displayName, appMeta.gcalColorId,
      String(card.category || ''), String(card.deep_link || ''),
      String(card.description || ''), String(mdCardId || '')
    ].join('|');
    const syncHash = fnv1aHash(hashInput);

    return {
      syncHash,
      body: {
        summary,
        description: descLines.join('\n\n'),
        colorId: appMeta.gcalColorId,
        start: startObj,
        end: endObj,
        extendedProperties: {
          private: {
            sb_origin: 'external_app',
            sb_source_app: appMeta.appId,
            externalCardId: String(card.id),
            sb_external_card_id: String(card.id),
            sb_md_card_id: String(mdCardId || ''),
            sb_sync_hash: syncHash
          }
        }
      }
    };
  }

  function enqueueGcalOp(opObj) {
    if (!opObj) return;
    const key = opObj.externalCardId || opObj.card?.id;
    pendingGcalQueue = pendingGcalQueue.filter((q) => (q.externalCardId || q.card?.id) !== key);
    pendingGcalQueue.push({ ...opObj, queuedAt: Date.now() });
    persistPendingQueue();
    refreshGcalStatusFlag();
    emitChange('gcal-queue');
  }

  async function runWithConcurrency(items, limit, worker) {
    const queue = items.slice();
    const workers = Array.from({ length: Math.min(limit, queue.length) }, async () => {
      while (queue.length > 0) {
        const item = queue.shift();
        await worker(item);
      }
    });
    await Promise.all(workers);
  }

  async function syncOneCardToGcal(card, token) {
    if (!card?.id) return;
    const appMeta = getAppMeta(card.source_app, card);
    if (!appMeta.syncToGoogleCalendar) return;

    const extId = String(card.id);
    if (inFlightGcalLocks.has(extId)) return;
    inFlightGcalLocks.add(extId);

    const calendarId = externalSettings.gcalCalendarId || 'primary';
    const eventsBase = `${GCAL_API_ROOT}/calendars/${encodeURIComponent(calendarId)}/events`;
    const entry = getSyncEntry(extId);
    const mdCardId = entry?.mdCardId || findExistingMdDocForExternalCard(extId)?.id || '';
    const { syncHash, body } = buildGcalEventPayload(card, appMeta, mdCardId);

    try {
      // Loop prevention: skip API call if hash unchanged and event already synced
      if (entry?.gcalEventId && entry.gcalCalendarId === calendarId && entry.lastSyncedHash === syncHash && entry.syncStatus === 'synced') {
        return;
      }

      let eventId = (entry?.gcalCalendarId === calendarId) ? (entry?.gcalEventId || '') : '';
      let existingOriginOk = true;

      // Recovery lookup before INSERT to prevent duplicates (checks externalCardId AND legacy sb_external_card_id)
      if (!eventId) {
        for (const propKey of ['externalCardId', 'sb_external_card_id']) {
          const searchUrl = `${eventsBase}?privateExtendedProperty=${encodeURIComponent(`${propKey}=${extId}`)}&maxResults=3`;
          const searchRes = await gcalFetchWithRetry(searchUrl, token, { method: 'GET' });
          const found = (searchRes?.items || []).find((ev) => ev?.extendedProperties?.private?.sb_origin === 'external_app' && ev.status !== 'cancelled');
          if (found?.id) {
            eventId = found.id;
            break;
          }
        }
      }

      if (eventId) {
        // Verify ownership (never touch action_module or user's events)
        try {
          const curEv = await gcalFetchWithRetry(`${eventsBase}/${encodeURIComponent(eventId)}`, token, { method: 'GET' });
          if (curEv?.extendedProperties?.private?.sb_origin !== 'external_app') {
            existingOriginOk = false;
          }
        } catch (err) {
          if (err?.status === 404 || err?.status === 410) {
            eventId = '';
          } else {
            throw err;
          }
        }
      }

      if (eventId && existingOriginOk) {
        await gcalFetchWithRetry(`${eventsBase}/${encodeURIComponent(eventId)}`, token, {
          method: 'PATCH',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify(body)
        });
      } else if (!eventId) {
        const created = await gcalFetchWithRetry(eventsBase, token, {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify(body)
        });
        eventId = created?.id || '';
      } else {
        // Conflict guard: don't overwrite foreign event
        return;
      }

      upsertSyncEntry(extId, {
        sourceApp: appMeta.appId,
        planDate: card.plan_date || '',
        mdCardId,
        gcalEventId: eventId,
        gcalCalendarId: calendarId,
        lastSyncedHash: syncHash,
        lastSyncedAt: new Date().toISOString(),
        syncStatus: 'synced',
        deletedHandled: false
      });

      // Optional writeback of gcal_event_id to Supabase
      if (eventId && global.BrainSupabaseDailyCards?.updateExtendedFields) {
        global.BrainSupabaseDailyCards.updateExtendedFields(extId, { gcal_event_id: eventId }).catch(() => {});
      }
      // Update MD card frontmatter if already exists
      if (eventId && mdCardId) {
        const doc = global.BrainStore?.findNodeAndParent?.(mdCardId)?.node;
        if (doc && doc.summary && doc.externalOrigin?.gcalEventId !== eventId) {
          doc.summary = upsertFrontmatterFields(doc.summary, { gcal_event_id: eventId });
          doc.externalOrigin = { ...(doc.externalOrigin || {}), gcalEventId: eventId };
          global.BrainStore?.touchNode?.(doc);
        }
      }
    } catch (err) {
      upsertSyncEntry(extId, {
        sourceApp: appMeta.appId,
        planDate: card.plan_date || '',
        syncStatus: 'error',
        lastError: err?.message || String(err)
      });
      enqueueGcalOp({ op: 'upsert', externalCardId: extId, card });
      lastGcalSyncError = err?.message || String(err);
    } finally {
      inFlightGcalLocks.delete(extId);
    }
  }

  async function processGcalDeleteOp(op, token) {
    const extId = op.externalCardId;
    const calId = op.calendarId || externalSettings.gcalCalendarId || 'primary';
    const eventId = op.gcalEventId;
    if (!eventId) return;
    const evUrl = `${GCAL_API_ROOT}/calendars/${encodeURIComponent(calId)}/events/${encodeURIComponent(eventId)}`;
    try {
      const ev = await gcalFetchWithRetry(evUrl, token, { method: 'GET' });
      // Strict guard: only modify/delete external_app events
      if (ev?.extendedProperties?.private?.sb_origin !== 'external_app') return;
      if (externalSettings.gcalDeletePolicy === 'cancel_label') {
        const nextTitle = String(ev.summary || '').startsWith('[취소됨]') ? ev.summary : `[취소됨] ${ev.summary || ''}`;
        await gcalFetchWithRetry(evUrl, token, {
          method: 'PATCH',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({ summary: nextTitle })
        });
      } else {
        await gcalFetchWithRetry(evUrl, token, { method: 'DELETE' });
      }
      upsertSyncEntry(extId, { deletedHandled: true, syncStatus: 'synced' });
    } catch (err) {
      if (err?.status === 404 || err?.status === 410) {
        upsertSyncEntry(extId, { deletedHandled: true, gcalEventId: '', syncStatus: 'synced' });
      } else {
        throw err;
      }
    }
  }

  function scheduleGcalSync(cards = []) {
    if (!externalSettings.gcalEnabled) return;
    if (batchGcalTimer) clearTimeout(batchGcalTimer);
    batchGcalTimer = setTimeout(() => {
      batchGcalTimer = null;
      syncExternalCardsToGcal(cards).catch(() => {});
    }, BATCH_DEBOUNCE_MS);
  }

  async function syncExternalCardsToGcal(cards = null, { showToast = false } = {}) {
    if (!externalSettings.gcalEnabled) return { ok: false, skipped: true };
    const list = Array.isArray(cards) ? cards : (global.BrainSupabaseDailyCards?.getTodayCards?.() || []);
    const Auth = global.BrainAuth;
    const isOnline = typeof navigator === 'undefined' || navigator.onLine !== false;
    const token = Auth?.getDriveAccessToken?.();

    if (!isOnline || !token || !Auth?.isSignedIn?.() || Auth?.isFileProtocol?.()) {
      list.forEach((c) => { if (c?.id) enqueueGcalOp({ op: 'upsert', externalCardId: c.id, card: c }); });
      refreshGcalStatusFlag();
      emitChange('gcal-status');
      return { ok: false, queued: true, reason: !isOnline ? 'offline' : 'auth_needed' };
    }

    if (isSyncingGcal) return { ok: true, skipped: true };
    isSyncingGcal = true;
    lastGcalSyncError = '';

    try {
      await runWithConcurrency(list, MAX_CONCURRENCY, (card) => syncOneCardToGcal(card, token));
      lastGcalSyncAt = Date.now();
      refreshGcalStatusFlag();
      emitChange('gcal-status');
      if (showToast) hooks.showToast?.(`📅 외부 앱 카드 ${list.length}건을 Google Calendar에 동기화했습니다.`);
      return { ok: true, count: list.length };
    } catch (err) {
      lastGcalSyncError = err?.message || String(err);
      refreshGcalStatusFlag();
      emitChange('gcal-status');
      if (showToast) hooks.showToast?.(`⚠️ Google Calendar 동기화 실패: ${lastGcalSyncError}`);
      return { ok: false, error: lastGcalSyncError };
    } finally {
      isSyncingGcal = false;
    }
  }

  async function flushPendingQueue() {
    if (!pendingGcalQueue.length) return { ok: true, flushed: 0 };
    if (!externalSettings.gcalEnabled) return { ok: false, skipped: true };
    if (typeof navigator !== 'undefined' && navigator.onLine === false) return { ok: false, offline: true };
    const token = global.BrainAuth?.getDriveAccessToken?.();
    if (!token) return { ok: false, authNeeded: true };

    const items = pendingGcalQueue.slice();
    pendingGcalQueue = [];
    persistPendingQueue();

    let flushed = 0;
    const failed = [];
    await runWithConcurrency(items, MAX_CONCURRENCY, async (op) => {
      try {
        if (op.op === 'delete') {
          await processGcalDeleteOp(op, token);
        } else if (op.card) {
          await syncOneCardToGcal(op.card, token);
        }
        flushed++;
      } catch (_) {
        failed.push(op);
      }
    });
    if (failed.length > 0) {
      pendingGcalQueue = [...failed, ...pendingGcalQueue];
      persistPendingQueue();
    }
    refreshGcalStatusFlag();
    emitChange('gcal-queue');
    return { ok: true, flushed, remaining: pendingGcalQueue.length };
  }

  // ---------------- Reconcile (After Drive/JSON Snapshot Restore) ----------------
  function reconcileMdMappings() {
    const Store = global.BrainStore;
    if (!Store?.state?.fileSystem) return 0;
    const allDocs = Store.collectAllNodes?.(Store.state.fileSystem) || [];
    let repaired = 0;
    for (const doc of allDocs) {
      if (!doc || doc.type !== 'doc') continue;
      let extId = doc.externalOrigin?.externalCardId || '';
      let srcApp = doc.externalOrigin?.sourceApp || '';
      if (!extId && doc.summary) {
        const mId = String(doc.summary).match(/^external_card_id:\s*["']?([^"'\r\n]+)["']?\s*$/m);
        if (mId?.[1]) extId = mId[1].trim();
        const mApp = String(doc.summary).match(/^source_app:\s*["']?([^"'\r\n]+)["']?\s*$/m);
        if (mApp?.[1]) srcApp = mApp[1].trim();
      }
      if (!extId) continue;
      if (!doc.cardOrigin) doc.cardOrigin = 'external_app';
      const cur = getSyncEntry(extId);
      if (!cur || cur.mdCardId !== doc.id) {
        upsertSyncEntry(extId, {
          sourceApp: srcApp || cur?.sourceApp || DEFAULT_APP_ID,
          mdCardId: doc.id,
          planDate: doc.externalOrigin?.planDate || cur?.planDate || ''
        });
        repaired++;
      }
    }
    return repaired;
  }

  async function reconcileGcalMappings() {
    if (!externalSettings.gcalEnabled) return 0;
    const token = global.BrainAuth?.getDriveAccessToken?.();
    if (!token) return 0;
    const calendarId = externalSettings.gcalCalendarId || 'primary';
    const url = `${GCAL_API_ROOT}/calendars/${encodeURIComponent(calendarId)}/events?privateExtendedProperty=${encodeURIComponent('sb_origin=external_app')}&maxResults=250`;
    try {
      const res = await gcalFetchWithRetry(url, token, { method: 'GET' });
      let repaired = 0;
      (res?.items || []).forEach((ev) => {
        if (!ev || ev.status === 'cancelled') return;
        const priv = ev.extendedProperties?.private || {};
        if (priv.sb_origin !== 'external_app' || !priv.sb_external_card_id) return;
        const extId = String(priv.sb_external_card_id);
        const cur = getSyncEntry(extId);
        if (!cur || cur.gcalEventId !== ev.id) {
          upsertSyncEntry(extId, {
            sourceApp: priv.sb_source_app || cur?.sourceApp || DEFAULT_APP_ID,
            gcalEventId: ev.id,
            gcalCalendarId: calendarId,
            lastSyncedHash: priv.sb_sync_hash || cur?.lastSyncedHash || '',
            mdCardId: priv.sb_md_card_id || cur?.mdCardId || '',
            syncStatus: 'synced',
            lastSyncedAt: new Date().toISOString()
          });
          repaired++;
        }
      });
      return repaired;
    } catch (_) {
      return 0;
    }
  }

  function enqueueCalendarDelete({ externalCardId, calendarEventId, calendarId, planDate }) {
    const extId = String(externalCardId || '').trim();
    const evId = String(calendarEventId || '').trim();
    if (!evId) return;
    pendingCalendarDeletes = pendingCalendarDeletes.filter((item) => item.calendarEventId !== evId && (!extId || item.externalCardId !== extId));
    pendingCalendarDeletes.push({
      externalCardId: extId,
      calendarEventId: evId,
      calendarId: calendarId || externalSettings.gcalCalendarId || 'primary',
      planDate: String(planDate || '').slice(0, 10),
      queuedAt: Date.now()
    });
    persistPendingCalendarDeletes();
    emitChange('pending-cal-deletes');
  }

  async function deleteSingleGcalEventNow({ externalCardId, calendarEventId, calendarId }, token) {
    const evId = String(calendarEventId || '').trim();
    const calId = calendarId || externalSettings.gcalCalendarId || 'primary';
    if (!evId) return { ok: true, skipped: true };
    const evUrl = `${GCAL_API_ROOT}/calendars/${encodeURIComponent(calId)}/events/${encodeURIComponent(evId)}`;
    try {
      await gcalFetchWithRetry(evUrl, token, { method: 'DELETE' });
      if (externalCardId) {
        upsertSyncEntry(externalCardId, { deletedHandled: true, gcalEventId: '', syncStatus: 'synced' });
      }
      return { ok: true, deleted: true };
    } catch (err) {
      // Spec: 404 / 410 already deleted -> treat as normal completion
      if (err?.status === 404 || err?.status === 410) {
        if (externalCardId) {
          upsertSyncEntry(externalCardId, { deletedHandled: true, gcalEventId: '', syncStatus: 'synced' });
        }
        return { ok: true, alreadyDeleted: true };
      }
      return { ok: false, error: err?.message || String(err) };
    }
  }

  async function flushPendingCalendarDeletes() {
    if (!pendingCalendarDeletes.length) return { ok: true, deleted: 0, remaining: 0 };
    const isOnline = typeof navigator === 'undefined' || navigator.onLine !== false;
    const token = global.BrainAuth?.getDriveAccessToken?.();
    if (!isOnline || !token) return { ok: false, deferred: true, remaining: pendingCalendarDeletes.length };

    const items = pendingCalendarDeletes.slice();
    const failed = [];
    let deleted = 0;
    for (const item of items) {
      const res = await deleteSingleGcalEventNow(item, token);
      if (res.ok) deleted++;
      else failed.push(item);
    }
    pendingCalendarDeletes = failed;
    persistPendingCalendarDeletes();
    emitChange('pending-cal-deletes');
    return { ok: true, deleted, remaining: failed.length };
  }

  /**
   * Auto-expire past incomplete (plan_date < todayKst && status === 'todo') external tasks.
   * 1. Removes from Second Brain local state ONLY (never carried over).
   * 2. Deletes mapped Google Calendar event (or queues in pendingCalendarDeletes if offline/logged-out).
   * 3. NEVER deletes or modifies Supabase daily_cards records!
   * 4. NEVER deletes completed ('done') MD cards!
   */
  async function expirePastIncompleteExternalCards({ checkRemoteReadOnly = false } = {}) {
    const todayKst = getKstTodayYmd();
    const Supa = global.BrainSupabaseDailyCards;
    const candidates = new Map(); // cardId -> { externalCardId, calendarEventId, calendarId, planDate }

    // 1) Local in-memory pruning (strictly status === 'todo' && plan_date < todayKst)
    const localExpired = Supa?.pruneExpiredLocalCards ? Supa.pruneExpiredLocalCards(todayKst) : [];
    localExpired.forEach((card) => {
      if (!card?.id) return;
      const entry = getSyncEntry(card.id);
      const evId = entry?.gcalEventId || card.gcal_event_id || '';
      if (evId && !entry?.deletedHandled) {
        candidates.set(String(card.id), {
          externalCardId: String(card.id),
          calendarEventId: evId,
          calendarId: entry?.gcalCalendarId || externalSettings.gcalCalendarId || 'primary',
          planDate: card.plan_date || entry?.planDate || ''
        });
      }
    });

    // 2) Check local syncMap for past todo entries whose event wasn't deleted yet
    Object.values(externalSyncMap).forEach((entry) => {
      if (!entry || !entry.gcalEventId || entry.deletedHandled) return;
      const pDate = String(entry.planDate || '').slice(0, 10);
      if (pDate && pDate < todayKst && entry.status !== 'done') {
        candidates.set(String(entry.externalCardId), {
          externalCardId: String(entry.externalCardId),
          calendarEventId: entry.gcalEventId,
          calendarId: entry.gcalCalendarId || externalSettings.gcalCalendarId || 'primary',
          planDate: pDate
        });
      }
    });

    // 3) Optional READ-ONLY Supabase check for past todo rows (never mutates Supabase!)
    if (checkRemoteReadOnly && Supa?.fetchOverdueTodoCards) {
      const remoteRes = await Supa.fetchOverdueTodoCards(todayKst).catch(() => ({ ok: false, cards: [] }));
      if (remoteRes?.ok && Array.isArray(remoteRes.cards)) {
        remoteRes.cards.forEach((card) => {
          if (!card?.id) return;
          const entry = getSyncEntry(card.id);
          const evId = entry?.gcalEventId || card.gcal_event_id || '';
          if (evId && !entry?.deletedHandled) {
            candidates.set(String(card.id), {
              externalCardId: String(card.id),
              calendarEventId: evId,
              calendarId: entry?.gcalCalendarId || externalSettings.gcalCalendarId || 'primary',
              planDate: card.plan_date || entry?.planDate || ''
            });
          }
        });
      }
    }

    const toDelete = Array.from(candidates.values());
    const isOnline = typeof navigator === 'undefined' || navigator.onLine !== false;
    const token = global.BrainAuth?.getDriveAccessToken?.();
    let deletedNow = 0;
    let queued = 0;

    for (const item of toDelete) {
      if (isOnline && token) {
        const res = await deleteSingleGcalEventNow(item, token);
        if (res.ok) deletedNow++;
        else {
          enqueueCalendarDelete(item);
          queued++;
        }
      } else {
        enqueueCalendarDelete(item);
        queued++;
      }
    }

    if (localExpired.length > 0 || deletedNow > 0 || queued > 0) {
      emitChange('expired', { todayKst, removedLocal: localExpired.length, deletedNow, queued });
    }
    return { todayKst, removedLocal: localExpired.length, deletedNow, queued };
  }

  function scheduleMidnightKstExpiry() {
    if (midnightExpiryTimer) {
      clearTimeout(midnightExpiryTimer);
      midnightExpiryTimer = null;
    }
    // Calculate ms until next 00:00:05 KST (UTC+9)
    const nowMs = Date.now();
    const kstOffsetMs = 9 * 60 * 60 * 1000;
    const kstNow = new Date(nowMs + kstOffsetMs);
    const nextMidnightKstUtc = Date.UTC(
      kstNow.getUTCFullYear(),
      kstNow.getUTCMonth(),
      kstNow.getUTCDate() + 1,
      0, 0, 5
    ) - kstOffsetMs;
    const delayMs = Math.max(10000, Math.min(24 * 60 * 60 * 1000 + 60000, nextMidnightKstUtc - nowMs));
    midnightExpiryTimer = setTimeout(() => {
      expirePastIncompleteExternalCards({ checkRemoteReadOnly: true }).catch(() => {});
      global.BrainSupabaseDailyCards?.fetchTodayCards?.({ force: true, silent: true }).catch?.(() => {});
      scheduleMidnightKstExpiry();
    }, delayMs);
  }

  async function reconcileAll({ syncNow = false, showToast = false } = {}) {
    const mdRepaired = reconcileMdMappings();
    // Always run expiry & pending calendar delete flush first
    const expiryRes = await expirePastIncompleteExternalCards({ checkRemoteReadOnly: Boolean(syncNow) });
    let deleteFlushRes = null;
    let gcalRepaired = 0;
    let syncRes = null;
    let failReason = '';

    if (externalSettings.gcalEnabled) {
      const authStatus = getGcalAuthStatus();
      if (authStatus.state === 'guest') {
        failReason = 'Google 로그인이 필요합니다.';
      } else if (authStatus.state === 'auth_needed') {
        failReason = 'Google Calendar 권한이 만료되었거나 연결되지 않았습니다. [권한 연결]을 눌러 재인증해 주세요.';
      } else if (!externalSettings.gcalCalendarId) {
        failReason = '연동할 Google Calendar가 선택되지 않았습니다.';
      } else {
        deleteFlushRes = await flushPendingCalendarDeletes();
        gcalRepaired = await reconcileGcalMappings();
        if (syncNow) {
          await flushPendingQueue();
          syncRes = await syncExternalCardsToGcal(null, { showToast: false });
          if (syncRes && !syncRes.ok && !syncRes.skipped) {
            failReason = syncRes.error || (syncRes.reason === 'offline' ? '오프라인 상태입니다.' : 'Google Calendar API 오류');
          }
        }
      }
    }

    if (failReason) {
      lastGcalSyncError = failReason;
      refreshGcalStatusFlag();
      if (showToast) {
        hooks.showToast?.(`⚠️ 캘린더 재동기화 실패: ${failReason}`);
      }
    } else if (showToast) {
      const expiredNote = (expiryRes?.deletedNow || expiryRes?.removedLocal)
        ? ` · 만료 정리 ${Math.max(expiryRes.deletedNow, expiryRes.removedLocal)}건`
        : '';
      hooks.showToast?.(`🔄 정합성 복구 완료 (MD ${mdRepaired}건 · 캘린더 ${gcalRepaired}건 재매핑${syncRes?.ok ? ` · ${syncRes.count}건 동기화` : ''}${expiredNote})`);
    }
    emitChange('reconcile', { mdRepaired, gcalRepaired, failReason, expiryRes, deleteFlushRes });
    return { ok: !failReason, failReason, mdRepaired, gcalRepaired, syncRes, expiryRes, deleteFlushRes };
  }

  // ---------------- Backup / Drive JSON Export & Import ----------------
  function exportSyncState() {
    // Include normalized aliases for calendar mapping & externalAppSettings (Step 1 schema spec)
    const exportedMap = {};
    Object.keys(externalSyncMap).forEach((k) => {
      const entry = externalSyncMap[k];
      if (!entry || typeof entry !== 'object') return;
      exportedMap[k] = {
        ...entry,
        calendarEventId: entry.gcalEventId || entry.calendarEventId || '',
        calendarId: entry.gcalCalendarId || entry.calendarId || externalSettings.gcalCalendarId || 'primary',
        planDate: entry.planDate || ''
      };
    });
    const exportedRegistry = JSON.parse(JSON.stringify(externalAppRegistry));
    return {
      todaySectionCollapseState: { ...todaySectionCollapseState },
      externalAppRegistry: exportedRegistry,
      externalAppSettings: JSON.parse(JSON.stringify(exportedRegistry)),
      externalSyncMap: exportedMap,
      externalSettings: { ...externalSettings },
      pendingCalendarDeletes: JSON.parse(JSON.stringify(pendingCalendarDeletes))
    };
  }

  function importSyncState(payload = {}) {
    if (!payload || typeof payload !== 'object') return;
    if (payload.todaySectionCollapseState && typeof payload.todaySectionCollapseState === 'object') {
      todaySectionCollapseState = {
        todayTasks: Boolean(payload.todaySectionCollapseState.todayTasks),
        externalApps: Boolean(payload.todaySectionCollapseState.externalApps),
        quickMemo: Boolean(payload.todaySectionCollapseState.quickMemo)
      };
      persistTodaySections();
    }
    const rawReg = payload.externalAppRegistry || payload.externalAppSettings || null;
    if (rawReg && typeof rawReg === 'object' && !Array.isArray(rawReg)) {
      const merged = { ...externalAppRegistry };
      Object.keys(rawReg).forEach((k) => {
        const nid = normalizeAppId(k);
        merged[nid] = normalizeRegistryEntry(nid, { ...(merged[nid] || {}), ...(rawReg[k] || {}) });
      });
      externalAppRegistry = merged;
      persistRegistry();
    }
    if (payload.externalSyncMap && typeof payload.externalSyncMap === 'object' && !Array.isArray(payload.externalSyncMap)) {
      const mergedMap = { ...externalSyncMap };
      Object.keys(payload.externalSyncMap).forEach((k) => {
        const rawEntry = payload.externalSyncMap[k];
        if (!rawEntry || typeof rawEntry !== 'object') return;
        const gcalEventId = String(rawEntry.gcalEventId || rawEntry.calendarEventId || '').trim();
        const gcalCalendarId = String(rawEntry.gcalCalendarId || rawEntry.calendarId || externalSettings.gcalCalendarId || 'primary').trim();
        mergedMap[k] = {
          ...(mergedMap[k] || {}),
          ...rawEntry,
          externalCardId: rawEntry.externalCardId || k,
          gcalEventId,
          gcalCalendarId,
          calendarEventId: gcalEventId,
          calendarId: gcalCalendarId,
          planDate: String(rawEntry.planDate || '').slice(0, 10)
        };
      });
      externalSyncMap = mergedMap;
      persistSyncMap();
    }
    if (payload.externalSettings && typeof payload.externalSettings === 'object') {
      externalSettings = { ...DEFAULT_SETTINGS, ...payload.externalSettings };
      persistSettings();
    }
    if (Array.isArray(payload.pendingCalendarDeletes)) {
      pendingCalendarDeletes = payload.pendingCalendarDeletes.filter((x) => x && x.calendarEventId);
      persistPendingCalendarDeletes();
    }
    refreshGcalStatusFlag();
    // Run reconcile & expiry safely after snapshot restore
    reconcileAll({ syncNow: false, showToast: false }).catch(() => {});
    emitChange('import');
  }

  // ---------------- Init & Lifecycle Hooks ----------------
  function init(appHooks = {}) {
    hooks = { ...hooks, ...appHooks };
    if (initialized) return;
    initialized = true;
    loadAllStateFromStorage();

    // Bind External Completion Modal buttons
    global.document?.getElementById('ecm-close-btn')?.addEventListener('click', closeExternalCompletionModal);
    global.document?.getElementById('ecm-cancel-btn')?.addEventListener('click', closeExternalCompletionModal);
    global.document?.getElementById('ecm-simple-btn')?.addEventListener('click', () => submitExternalCompletionModal({ skipMd: true }));
    global.document?.getElementById('ecm-save-btn')?.addEventListener('click', () => submitExternalCompletionModal({ skipMd: false }));
    global.document?.getElementById('ext-card-complete-modal')?.addEventListener('click', (e) => {
      if (e.target === e.currentTarget) closeExternalCompletionModal();
    });

    // Listen for Supabase updates
    global.addEventListener?.('supabase-daily-cards:updated', (e) => {
      const cards = e?.detail?.cards || [];
      const planDate = e?.detail?.planDate || '';
      handleIncomingCards(cards, planDate);
    });

    // Flush offline queues & pending calendar deletes when network or OAuth token recovers
    global.addEventListener?.('online', () => {
      flushPendingCalendarDeletes().catch(() => {});
      flushPendingQueue().catch(() => {});
      global.BrainSupabaseDailyCards?.flushPendingStatusQueue?.().catch?.(() => {});
    });
    global.addEventListener?.('brain-oauth-token-ready', () => {
      refreshGcalStatusFlag();
      flushPendingCalendarDeletes().catch(() => {});
      flushPendingQueue().catch(() => {});
      emitChange('gcal-auth');
    });

    // Initial expiry check + midnight KST timer
    expirePastIncompleteExternalCards({ checkRemoteReadOnly: true }).catch(() => {});
    scheduleMidnightKstExpiry();
  }

  loadAllStateFromStorage();

  global.BrainExternalAppSync = {
    APP_COLOR_PALETTE,
    KNOWN_APP_DEFAULTS,
    DEFAULT_APP_ID,
    DEFAULT_APP_LABEL,
    TODAY_SECTIONS_KEY,
    DEDICATED_CAL_NAME,
    init,
    // KST & formatting helpers
    getKstTodayYmd,
    formatDurationKo,
    addOneDayYmd,
    // Colors & registry (FR-01)
    normalizeAppId,
    isValidHexColor,
    getPaletteForAppId,
    findNearestGcalColorId,
    getAppMeta,
    ensureAppsRegistered,
    updateAppRegistry,
    getRegisteredApps,
    setAppGroupFocus,
    toggleAppGroupFocus,
    getFocusedAppGroups,
    // Grouping & sorting (FR-02)
    groupCardsByApp,
    sortCardsForTimeline,
    toggleAppGroupCollapsed,
    // MD Registration (FR-03)
    findExistingMdDocForExternalCard,
    ensureMdCardForExternalCard,
    openExternalCompletionModal,
    closeExternalCompletionModal,
    completeExternalCard,
    handleIncomingCards,
    // Google Calendar (FR-04) & Expiry
    buildGcalEventPayload,
    getGcalAuthStatus,
    getGcalSyncSummary: () => ({
      enabled: externalSettings.gcalEnabled,
      status: lastGcalSyncStatus,
      lastError: lastGcalSyncError,
      lastSyncAt: lastGcalSyncAt,
      pendingCount: pendingGcalQueue.length,
      pendingDeleteCount: pendingCalendarDeletes.length,
      calendarId: externalSettings.gcalCalendarId,
      calendarLabel: externalSettings.gcalCalendarLabel
    }),
    requestCalendarConsent,
    createOrFindDedicatedCalendar,
    scheduleGcalSync,
    syncExternalCardsToGcal,
    flushPendingQueue,
    expirePastIncompleteExternalCards,
    flushPendingCalendarDeletes,
    getPendingCalendarDeletes: () => pendingCalendarDeletes.slice(),
    // Today 3-Section Collapse (FR-05)
    getTodaySectionCollapseState,
    isTodaySectionCollapsed,
    setTodaySectionCollapsed,
    toggleTodaySectionCollapsed,
    setAllTodaySectionsCollapsed,
    areAllTodaySectionsCollapsed,
    saveMemoDraft,
    getMemoDraft,
    // Settings / SyncMap / Snapshot
    getSettings,
    updateSettings,
    getSyncEntry,
    upsertSyncEntry,
    reconcileMdMappings,
    reconcileGcalMappings,
    reconcileAll,
    exportSyncState,
    importSyncState
  };
})(window);
