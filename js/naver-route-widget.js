/* ============================================================
   Second Brain OS — Naver Maps Today Route Widget (Hybrid A + B)
   - Mode B (Client ID only): Naver Dynamic Map + Geocoder + Numbered
     Markers + Directional Route + 1-Click Naver Map Transit/Car Links
   - Mode A (Client ID + Cloudflare Worker Proxy): Real Directions 5
     Road Polyline + Live Driving Duration & Distance per Leg
   ============================================================ */
(function (global) {
  'use strict';

  const CFG_KEY = 'brainOS_naver_route_cfg_v1';
  const GEOCACHE_KEY = 'brainOS_naver_geocache_v1';
  const MANUAL_STOPS_KEY = 'brainOS_naver_manual_stops_v1';
  const ROUTE_ORDER_KEY = 'brainOS_naver_route_order_v1';

  const WORKER_SOURCE_SNIPPET = `const CORS_HEADERS = {
  'Access-Control-Allow-Origin': '*',
  'Access-Control-Allow-Methods': 'GET, OPTIONS',
  'Access-Control-Allow-Headers': 'Content-Type',
  'Content-Type': 'application/json; charset=utf-8'
};
export default {
  async fetch(request, env) {
    if (request.method === 'OPTIONS') return new Response(null, { status: 204, headers: CORS_HEADERS });
    const h = { 'x-ncp-apigw-api-key-id': env.NCP_KEY_ID || '', 'x-ncp-apigw-api-key': env.NCP_KEY_SECRET || '', Accept: 'application/json' };
    const url = new URL(request.url);
    const path = url.pathname.replace(/\\/+$/, '');
    if (path === '/geocode') {
      const q = url.searchParams.get('query') || '';
      const r = await fetch('https://maps.apigw.ntruss.com/map-geocode/v2/geocode?query=' + encodeURIComponent(q), { headers: h });
      return new Response(await r.text(), { status: r.status, headers: CORS_HEADERS });
    }
    if (path === '/directions') {
      const qs = new URLSearchParams({ start: url.searchParams.get('start') || '', goal: url.searchParams.get('goal') || '', option: url.searchParams.get('option') || 'traoptimal' });
      const wp = url.searchParams.get('waypoints') || '';
      if (wp) qs.set('waypoints', wp);
      const r = await fetch('https://maps.apigw.ntruss.com/map-direction/v1/driving?' + qs.toString(), { headers: h });
      return new Response(await r.text(), { status: r.status, headers: CORS_HEADERS });
    }
    return new Response(JSON.stringify({ ok: true }), { status: 200, headers: CORS_HEADERS });
  }
};`;

  function esc(s) {
    return String(s ?? '')
      .replace(/&/g, '&amp;')
      .replace(/</g, '&lt;')
      .replace(/>/g, '&gt;')
      .replace(/"/g, '&quot;')
      .replace(/'/g, '&#39;');
  }

  function getTodayYmd() {
    if (global.BrainViewEngine?.toLocalYmd) return global.BrainViewEngine.toLocalYmd();
    const d = new Date();
    return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`;
  }

  function shiftYmd(ymd, deltaDays) {
    const m = String(ymd || '').match(/^(\d{4})-(\d{2})-(\d{2})$/);
    const d = m ? new Date(Number(m[1]), Number(m[2]) - 1, Number(m[3])) : new Date();
    d.setDate(d.getDate() + Number(deltaDays || 0));
    return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`;
  }

  function formatDateBadge(ymd) {
    const todayYmd = getTodayYmd();
    const m = String(ymd || '').match(/^(\d{4})-(\d{2})-(\d{2})$/);
    if (!m) return ymd;
    const d = new Date(Number(m[1]), Number(m[2]) - 1, Number(m[3]));
    const wds = ['일', '월', '화', '수', '목', '금', '토'];
    const base = `${Number(m[2])}/${Number(m[3])}(${wds[d.getDay()]})`;
    return ymd === todayYmd ? `${base} · 오늘` : base;
  }

  function normalizeProxyUrl(raw) {
    let u = String(raw || '').trim().replace(/\/+$/, '');
    if (!u) return '';
    if (!/^https?:\/\//i.test(u)) u = `https://${u}`;
    return u;
  }

  function loadCfg() {
    try {
      const raw = localStorage.getItem(CFG_KEY);
      if (raw) {
        const p = JSON.parse(raw);
        return {
          clientId: String(p.clientId || '').trim(),
          proxyUrl: normalizeProxyUrl(p.proxyUrl),
          originName: String(p.originName || '출발지').trim(),
          originAddress: String(p.originAddress || '').trim(),
          includeOrigin: Boolean(p.includeOrigin),
          useGpsOrigin: Boolean(p.useGpsOrigin),
          travelMode: ['car', 'transit', 'walk'].includes(p.travelMode) ? p.travelMode : 'car',
          mapHeightPx: Math.max(0, Math.min(1200, Number(p.mapHeightPx || 0))),
          stopsHeightPx: Math.max(110, Math.min(720, Number(p.stopsHeightPx || 240)))
        };
      }
    } catch (_) {}
    return { clientId: '', proxyUrl: '', originName: '집', originAddress: '', includeOrigin: false, useGpsOrigin: false, travelMode: 'car', mapHeightPx: 0, stopsHeightPx: 240 };
  }

  function saveCfg(cfg) {
    try { localStorage.setItem(CFG_KEY, JSON.stringify(cfg)); } catch (_) {}
  }

  function loadGeoCache() {
    try {
      const raw = localStorage.getItem(GEOCACHE_KEY);
      return raw ? JSON.parse(raw) : {};
    } catch (_) { return {}; }
  }

  function saveGeoCache(cache) {
    try {
      const keys = Object.keys(cache);
      if (keys.length > 200) {
        keys.slice(0, keys.length - 200).forEach((k) => delete cache[k]);
      }
      localStorage.setItem(GEOCACHE_KEY, JSON.stringify(cache));
    } catch (_) {}
  }

  function loadManualStops() {
    try {
      const raw = localStorage.getItem(MANUAL_STOPS_KEY);
      const parsed = raw ? JSON.parse(raw) : null;
      if (parsed && parsed.ymd === getTodayYmd() && Array.isArray(parsed.stops)) {
        return parsed.stops;
      }
    } catch (_) {}
    return [];
  }

  function loadRouteOrder() {
    try {
      const raw = localStorage.getItem(ROUTE_ORDER_KEY);
      const parsed = raw ? JSON.parse(raw) : null;
      if (parsed && parsed.ymd === getTodayYmd() && Array.isArray(parsed.ids)) {
        return parsed.ids;
      }
    } catch (_) {}
    return [];
  }

  const HIDDEN_GCAL_KEY = 'brainOS_naver_route_hidden_gcal_v1';
  const ROUTE_BREAKS_KEY = 'brainOS_naver_route_breaks_v1';
  const ROUTE_COLORS = ['#03c75a', '#2563eb', '#ea580c', '#9333ea', '#db2777', '#0891b2'];

  function loadRouteBreaks() {
    try {
      const raw = localStorage.getItem(ROUTE_BREAKS_KEY);
      const parsed = raw ? JSON.parse(raw) : null;
      if (parsed && parsed.ymd === getTodayYmd() && Array.isArray(parsed.ids)) {
        return new Set(parsed.ids);
      }
    } catch (_) {}
    return new Set();
  }

  function saveRouteBreaks(idSet) {
    try {
      localStorage.setItem(ROUTE_BREAKS_KEY, JSON.stringify({ ymd: getTodayYmd(), ids: Array.from(idSet || []) }));
    } catch (_) {}
  }

  function loadHiddenGcalIds() {
    try {
      const raw = localStorage.getItem(HIDDEN_GCAL_KEY);
      const parsed = raw ? JSON.parse(raw) : null;
      if (parsed && parsed.ymd === getTodayYmd() && Array.isArray(parsed.ids)) {
        return new Set(parsed.ids);
      }
    } catch (_) {}
    return new Set();
  }

  function saveHiddenGcalIds(idSet) {
    try {
      localStorage.setItem(HIDDEN_GCAL_KEY, JSON.stringify({ ymd: getTodayYmd(), ids: Array.from(idSet || []) }));
    } catch (_) {}
  }

  function saveRouteOrder(ids) {
    try {
      localStorage.setItem(ROUTE_ORDER_KEY, JSON.stringify({ ymd: getTodayYmd(), ids: Array.isArray(ids) ? ids : [] }));
    } catch (_) {}
  }

  function saveManualStops(stops) {
    try {
      localStorage.setItem(MANUAL_STOPS_KEY, JSON.stringify({ ymd: getTodayYmd(), stops: stops || [] }));
    } catch (_) {}
  }

  // Extract location from doc.location, "![장소]" bracket syntax, or summary ("- 장소: ...", "📍...")
  function extractBangLocation(text) {
    const clean = String(text || '').replace(/\.md$/i, '');
    const m = clean.match(/!\[([^\]]+)\](?!\()/);
    return m && m[1].trim() ? m[1].trim() : '';
  }

  function resolveIfSavedLoc(raw) {
    const clean = String(raw || '').trim();
    if (!clean) return '';
    const res = global.BrainStore?.resolveSavedLocation?.(clean);
    return res?.matched ? res.address : clean;
  }

  function extractLocationFromDoc(doc) {
    if (!doc) return '';
    // 1순위: 카드의 명시적 장소 속성 (doc.location)
    if (doc.location && String(doc.location).trim()) return resolveIfSavedLoc(doc.location);
    // 2순위: 본문의 "- 장소: ..." 또는 "📍 ..." 메타 라인
    const summary = String(doc.summary || '');
    const m1 = summary.match(/(?:^|\n)\s*[-*•]?\s*장소\s*[:：]\s*([^\n]+)/i);
    if (m1 && m1[1].trim()) return resolveIfSavedLoc(m1[1]);
    const m2 = summary.match(/📍\s*([^\n,|]+)/);
    if (m2 && m2[1].trim()) return resolveIfSavedLoc(m2[1]);
    // 3순위: 제목/본문에 명시적으로 적힌 "![장소]" 문법 (예: "미팅 ![테라로사 서종점]")
    const title = String(doc.name || '');
    const fromTitleBang = extractBangLocation(title);
    if (fromTitleBang) return resolveIfSavedLoc(fromTitleBang);
    const fromSumBang = extractBangLocation(summary);
    if (fromSumBang) return resolveIfSavedLoc(fromSumBang);
    return '';
  }

  function extractCardMemoPreview(doc, cleanTitle) {
    const lines = String(doc?.summary || '')
      .split('\n')
      .map((l) => l.trim())
      .filter((l) => {
        if (!l) return false;
        if (/^#+\s*/.test(l)) {
          const h = l.replace(/^#+\s*/, '').replace(/!\[([^\]]+)\](?!\()/g, '').trim();
          return h && h !== cleanTitle;
        }
        if (/^[-*•]?\s*장소\s*[:：]/i.test(l)) return false;
        if (/Google Calendar에서 동기화됨/i.test(l)) return false;
        return true;
      })
      .map((l) => l.replace(/!\[([^\]]+)\](?!\()/g, '').replace(/^[-*•]\s*/, '').trim())
      .filter(Boolean);
    return lines.slice(0, 2).join(' · ').slice(0, 120);
  }

  function collectTodayScheduleStops(cfg, targetYmd = getTodayYmd()) {
    const Store = global.BrainStore;
    const Engine = global.BrainViewEngine;
    const todayYmd = getTodayYmd();
    const isTodayView = targetYmd === todayYmd;
    const stops = [];

    if (cfg.useGpsOrigin && isTodayView) {
      stops.push({
        id: '__origin_gps__',
        isOrigin: true,
        isGps: true,
        time: '',
        title: cfg.originName || '현재 위치',
        memo: '',
        address: '현재 위치 (GPS)',
        docId: ''
      });
    } else if (cfg.includeOrigin && cfg.originAddress) {
      stops.push({
        id: '__origin__',
        isOrigin: true,
        isGps: false,
        time: '',
        title: cfg.originName || '출발지',
        memo: '',
        address: cfg.originAddress,
        docId: ''
      });
    }

    const scheduleStops = [];
    const seenDocIds = new Set();
    if (Store) {
      const allDocs = Store.collectAllNodes(Store.state.fileSystem).filter((n) => n && n.type === 'doc');
      const todayDocs = isTodayView && Engine?.getTodayDocs ? Engine.getTodayDocs(allDocs, todayYmd) : [];
      const coreDocs = isTodayView && Engine?.getCoreDocs ? Engine.getCoreDocs(allDocs, todayYmd) : [];
      // 완료된 일정도 숨기지 않고 유지 (일자별 이동 이력 확인 가능)
      const datedDocs = allDocs.filter((d) => {
        if (!d) return false;
        if (Store.getCardRole && Store.getCardRole(d) === 'L') return false;
        const s = String(d.startDate || d.dailyDate || '').slice(0, 10);
        const e = String(d.endDate || s || '').slice(0, 10);
        if (!s) return false;
        return s <= targetYmd && (e >= targetYmd || s === targetYmd);
      });
      [...coreDocs, ...todayDocs, ...datedDocs].forEach((doc) => {
        if (!doc || doc.routeHiddenDate === targetYmd || seenDocIds.has(doc.id)) return;
        if (Store.getCardRole && Store.getCardRole(doc) === 'L') return;
        seenDocIds.add(doc.id);
        const loc = extractLocationFromDoc(doc);
        if (!loc) return;
        const cleanTitle = String(doc.name || '')
          .replace(/\.md$/i, '')
          .replace(/!\[([^\]]+)\](?!\()/g, '')
          .replace(/\s{2,}/g, ' ')
          .trim() || loc;
        scheduleStops.push({
          id: doc.id,
          isOrigin: false,
          isGcal: Boolean(doc.sourceGoogleCalendar || doc.googleEventId),
          completed: Boolean(doc.completed),
          time: String(doc.startTime || doc.coreTime || '').trim(),
          title: cleanTitle,
          memo: extractCardMemoPreview(doc, cleanTitle),
          address: loc,
          docId: doc.id
        });
      });
    }

    if (isTodayView) {
      const manualStops = loadManualStops();
      manualStops.forEach((ms) => {
        scheduleStops.push({
          id: ms.id,
          isOrigin: false,
          isManual: true,
          completed: false,
          time: String(ms.time || '').trim(),
          title: String(ms.title || ms.address || '경유지'),
          memo: '',
          address: String(ms.address || '').trim(),
          docId: ''
        });
      });
    }

    const savedOrder = isTodayView ? loadRouteOrder() : [];
    const orderMap = new Map(savedOrder.map((id, i) => [id, i]));
    scheduleStops.sort((a, b) => {
      const ia = orderMap.has(a.id) ? orderMap.get(a.id) : Number.MAX_SAFE_INTEGER;
      const ib = orderMap.has(b.id) ? orderMap.get(b.id) : Number.MAX_SAFE_INTEGER;
      if (ia !== ib) return ia - ib;
      const ta = a.time || '99:99';
      const tb = b.time || '99:99';
      return ta.localeCompare(tb);
    });

    return [...stops, ...scheduleStops];
  }

  // Dynamic Naver Maps JS v3 loader
  let sdkLoadedClientId = '';
  let sdkLoadingPromise = null;

  function ensureNaverMapsSdk(clientId) {
    if (!clientId) return Promise.reject(new Error('Client ID가 필요합니다.'));
    if (global.naver?.maps?.Map && sdkLoadedClientId === clientId) {
      return Promise.resolve(global.naver.maps);
    }
    if (sdkLoadingPromise && sdkLoadedClientId === clientId) {
      return sdkLoadingPromise;
    }
    sdkLoadedClientId = clientId;
    sdkLoadingPromise = new Promise((resolve, reject) => {
      const old = document.getElementById('sb-naver-maps-sdk');
      if (old) old.remove();
      const s = document.createElement('script');
      s.id = 'sb-naver-maps-sdk';
      s.async = true;
      s.src = `https://oapi.map.naver.com/openapi/v3/maps.js?ncpKeyId=${encodeURIComponent(clientId)}&submodules=geocoder`;
      s.onload = () => {
        if (global.naver?.maps?.Map) resolve(global.naver.maps);
        else reject(new Error('네이버 지도 SDK 초기화 실패 (Client ID 및 도메인 등록을 확인하세요)'));
      };
      s.onerror = () => reject(new Error('네이버 지도 SDK 로드 실패 (네트워크 또는 Client ID 확인)'));
      document.head.appendChild(s);
    });
    return sdkLoadingPromise;
  }

  function getCurrentGpsPosition() {
    return new Promise((resolve, reject) => {
      if (!navigator.geolocation) {
        reject(new Error('브라우저에서 GPS 위치 정보를 지원하지 않습니다.'));
        return;
      }
      navigator.geolocation.getCurrentPosition(
        (pos) => resolve({ lat: pos.coords.latitude, lng: pos.coords.longitude, roadAddress: '현재 위치 (GPS)' }),
        (err) => reject(new Error(`위치 권한 오류: ${err.message}`)),
        { enableHighAccuracy: false, timeout: 7000, maximumAge: 300000 }
      );
    });
  }

  const LAST_GPS_KEY = 'brainOS_last_gps_pos_v1';
  function getLastCachedGps(maxAgeMs = 15 * 60 * 1000) {
    try {
      const raw = localStorage.getItem(LAST_GPS_KEY);
      if (!raw) return null;
      const p = JSON.parse(raw);
      if (p && Number.isFinite(p.lat) && Number.isFinite(p.lng) && (Date.now() - Number(p.ts || 0)) <= maxAgeMs) {
        return p;
      }
    } catch (_) {}
    return null;
  }

  async function reverseGeocodeLatLng(lat, lng) {
    if (global.naver?.maps?.Service?.reverseGeocode) {
      const addr = await new Promise((resolve) => {
        try {
          global.naver.maps.Service.reverseGeocode({
            coords: new global.naver.maps.LatLng(lat, lng),
            orders: [global.naver.maps.Service.OrderType.ROAD_ADDR, global.naver.maps.Service.OrderType.ADDR].join(',')
          }, (status, response) => {
            if (status !== global.naver.maps.Service.Status.OK) return resolve('');
            const r = response?.v2?.address;
            resolve(String(r?.roadAddress || r?.jibunAddress || '').trim());
          });
        } catch (_) {
          resolve('');
        }
      });
      if (addr) return addr;
    }
    return '';
  }

  async function getCachedOrLiveGps({ force = false } = {}) {
    if (!force) {
      const cached = getLastCachedGps(5 * 60 * 1000);
      if (cached) return cached;
    }
    const pos = await getCurrentGpsPosition();
    let roadAddress = '';
    try { roadAddress = await reverseGeocodeLatLng(pos.lat, pos.lng); } catch (_) {}
    const out = {
      lat: pos.lat,
      lng: pos.lng,
      roadAddress: roadAddress || `현재 위치 (${pos.lat.toFixed(5)}, ${pos.lng.toFixed(5)})`,
      ts: Date.now()
    };
    try { localStorage.setItem(LAST_GPS_KEY, JSON.stringify(out)); } catch (_) {}
    return out;
  }

  async function geocodeAddress(query, cfg) {
    const clean = String(query || '').trim();
    if (!clean) return null;
    const cache = loadGeoCache();
    if (cache[clean] && Number.isFinite(cache[clean].lat) && Number.isFinite(cache[clean].lng)) {
      return cache[clean];
    }

    // Mode A: Proxy Geocoding
    if (cfg.proxyUrl) {
      try {
        const resp = await fetch(`${cfg.proxyUrl}/geocode?query=${encodeURIComponent(clean)}`);
        if (resp.ok) {
          const data = await resp.json();
          const first = data?.addresses?.[0];
          if (first && first.y && first.x) {
            const res = {
              lat: Number(first.y),
              lng: Number(first.x),
              roadAddress: first.roadAddress || first.jibunAddress || clean
            };
            cache[clean] = res;
            saveGeoCache(cache);
            return res;
          }
        }
      } catch (_) {}
    }

    // Mode B: Browser Naver Maps Geocoder Submodule (addresses)
    if (global.naver?.maps?.Service?.geocode) {
      const naverRes = await new Promise((resolve) => {
        global.naver.maps.Service.geocode({ query: clean }, (status, response) => {
          if (status !== global.naver.maps.Service.Status.OK) {
            resolve(null);
            return;
          }
          const first = response?.v2?.addresses?.[0];
          if (first && first.y && first.x) {
            resolve({
              lat: Number(first.y),
              lng: Number(first.x),
              roadAddress: first.roadAddress || first.jibunAddress || clean
            });
          } else {
            resolve(null);
          }
        });
      });
      if (naverRes) {
        cache[clean] = naverRes;
        saveGeoCache(cache);
        return naverRes;
      }
    }

    // Step 3 Fallback: OpenStreetMap Nominatim (resolves place/station/landmark names like "서울역", "강남역")
    try {
      const nomUrl = `https://nominatim.openstreetmap.org/search?format=json&countrycodes=kr&limit=1&accept-language=ko&q=${encodeURIComponent(clean)}`;
      const resp = await fetch(nomUrl, { headers: { Accept: 'application/json' } });
      if (resp.ok) {
        const list = await resp.json();
        const item = Array.isArray(list) ? list[0] : null;
        if (item && item.lat && item.lon) {
          const res = {
            lat: Number(item.lat),
            lng: Number(item.lon),
            roadAddress: clean
          };
          cache[clean] = res;
          saveGeoCache(cache);
          return res;
        }
      }
    } catch (_) {}

    // Step 4 Fallback: Photon Komoot OSM POI search (Korea bounding box)
    try {
      const phUrl = `https://photon.komoot.io/api/?q=${encodeURIComponent(clean)}&limit=1&bbox=124.5,33.0,131.0,38.9`;
      const resp = await fetch(phUrl, { headers: { Accept: 'application/json' } });
      if (resp.ok) {
        const data = await resp.json();
        const feat = data?.features?.[0];
        const coords = feat?.geometry?.coordinates;
        if (Array.isArray(coords) && coords.length >= 2) {
          const res = {
            lat: Number(coords[1]),
            lng: Number(coords[0]),
            roadAddress: clean
          };
          cache[clean] = res;
          saveGeoCache(cache);
          return res;
        }
      }
    } catch (_) {}

    return null;
  }

  async function fetchDirectionsModeA(coordsList, cfg) {
    if (!cfg.proxyUrl || coordsList.length < 2) return null;
    const start = `${coordsList[0].lng},${coordsList[0].lat}`;
    const goal = `${coordsList[coordsList.length - 1].lng},${coordsList[coordsList.length - 1].lat}`;
    const waypoints = coordsList.slice(1, -1).slice(0, 5).map((c) => `${c.lng},${c.lat}`).join('|');
    const qs = new URLSearchParams({ start, goal, option: 'traoptimal' });
    if (waypoints) qs.set('waypoints', waypoints);
    try {
      const resp = await fetch(`${cfg.proxyUrl}/directions?${qs.toString()}`);
      if (!resp.ok) return null;
      const data = await resp.json();
      const route = data?.route?.traoptimal?.[0];
      if (!route || !Array.isArray(route.path)) return null;
      return {
        path: route.path, // [[lng, lat], ...]
        durationMs: Number(route.summary?.duration || 0),
        distanceM: Number(route.summary?.distance || 0),
        taxiFare: Number(route.summary?.taxiFare || 0)
      };
    } catch (_) {
      return null;
    }
  }

  function formatDuration(ms) {
    const mins = Math.max(1, Math.round(ms / 60000));
    if (mins < 60) return `${mins}분`;
    const h = Math.floor(mins / 60);
    const m = mins % 60;
    return m > 0 ? `${h}시간 ${m}분` : `${h}시간`;
  }

  function formatDistance(m) {
    if (m < 1000) return `${Math.round(m)}m`;
    return `${(m / 1000).toFixed(1)}km`;
  }

  function buildNaverDirectionsUrl(fromStop, toStop, mode = 'transit') {
    // Web URL works on both desktop and mobile Safari (prompts Naver Map app on iOS)
    const sLng = fromStop.geo?.lng ?? '';
    const sLat = fromStop.geo?.lat ?? '';
    const sName = encodeURIComponent(fromStop.title || fromStop.address || '출발');
    const eLng = toStop.geo?.lng ?? '';
    const eLat = toStop.geo?.lat ?? '';
    const eName = encodeURIComponent(toStop.title || toStop.address || '도착');
    const navType = mode === 'car' ? 'car' : (mode === 'walk' ? 'walk' : 'transit');
    if (sLng && sLat && eLng && eLat) {
      return `https://map.naver.com/p/directions/${sLng},${sLat},${sName},,/${eLng},${eLat},${eName},,/-/${navType}?c=13.00,0,0,0,dh`;
    }
    return `https://map.naver.com/p/search/${eName}`;
  }

  function renderRouteWidget(container, opts = {}) {
    if (!container) return;
    const cfg = loadCfg();
    const todayYmd = getTodayYmd();
    const viewYmd = /^\d{4}-\d{2}-\d{2}$/.test(String(container._routeViewYmd || ''))
      ? String(container._routeViewYmd)
      : todayYmd;
    const isTodayView = viewYmd === todayYmd;
    const showSettings = Boolean(container._routeShowSettings);
    const showAddStop = Boolean(container._routeShowAddStop);
    const showSavedPlaces = Boolean(container._routeShowSavedPlaces);
    const savedPlaces = global.BrainStore?.getSavedLocations ? global.BrainStore.getSavedLocations() : [];
    const isModeA = Boolean(cfg.clientId && cfg.proxyUrl);
    const stops = collectTodayScheduleStops(cfg, viewYmd);
    const modeBadge = isModeA
      ? `<span class="sb-route-mode-pill is-mode-a" title="Cloudflare Worker 프록시 연결됨 — 실제 도로 경로·소요시간 계산">Mode A · 실제경로</span>`
      : (cfg.clientId
        ? `<span class="sb-route-mode-pill is-mode-b" title="Client ID 연결됨 — 지도·마커·원클릭 길찾기">Mode B · 기본지도</span>`
        : `<span class="sb-route-mode-pill is-unset">API 미설정</span>`);

    container.innerHTML = `
      <div class="sb-card-head sb-route-head">
        <div class="sb-card-title-wrap">
          <span class="sb-card-ico">🗺️</span>
          <h2 class="sb-card-title">일정 루트</h2>
          ${modeBadge}
          <div class="sb-route-date-stepper" title="일자별 이동 경로 조회">
            <button type="button" class="sb-route-date-btn" data-route-day-prev title="이전 날짜 (어제)">◀</button>
            <span class="sb-route-date-lbl">${esc(formatDateBadge(viewYmd))}</span>
            <button type="button" class="sb-route-date-btn" data-route-day-next title="다음 날짜 (내일)">▶</button>
            ${isTodayView ? '' : `<button type="button" class="sb-route-date-today" data-route-day-today title="오늘 날짜로 돌아가기">오늘</button>`}
          </div>
        </div>
        <div class="sb-card-head-actions" style="gap:5px;">
          <button type="button" class="sb-link-btn${showSavedPlaces ? ' is-active' : ''}" data-route-saved-places-toggle title="저장된 장소 카드(L)를 지도에 핀으로 표시">📍 저장장소${savedPlaces.length ? ` (${savedPlaces.length})` : ''}</button>
          <button type="button" class="sb-link-btn" data-route-origin-focus title="지도를 출발지 위치로 이동">🏠 시작점으로</button>
          <button type="button" class="sb-link-btn" data-route-add-toggle title="경유지/장소 직접 추가">＋ 장소</button>
          <button type="button" class="sb-link-btn" data-route-refresh title="경로 다시 그리기">↻ 새로고침</button>
          <button type="button" class="sb-link-btn${showSettings ? ' is-active' : ''}" data-route-cfg-toggle title="네이버 API 키 및 출발지 설정">⚙️ 설정</button>
        </div>
      </div>

      ${showSavedPlaces ? `
        <div class="sb-route-saved-bar">
          <div class="sb-route-saved-head">
            <span>📍 저장된 장소 (${savedPlaces.length}곳) — 클릭하면 지도로 이동합니다</span>
            <button type="button" class="sb-btn-soft-sm" data-route-add-saved-place style="font-size:11px; padding:2px 8px;">＋ 새 저장장소</button>
          </div>
          <div class="sb-route-saved-chips">
            ${savedPlaces.length === 0
              ? `<span class="sb-muted-sm">아직 저장된 장소(L) 카드가 없습니다. [＋ 새 저장장소]를 눌러 집·회사·단골 카페 등을 등록해 보세요!</span>`
              : savedPlaces.map((p) => `<button type="button" class="sb-route-saved-chip" data-saved-place-id="${esc(p.id)}" title="${esc(p.address)}">📍 <b>${esc(p.name)}</b>${p.address && p.address !== p.name ? ` <span>${esc(p.address.slice(0, 22))}</span>` : ''}</button>`).join('')}
          </div>
        </div>
      ` : ''}

      ${showSettings ? `
        <div class="sb-route-cfg-panel">
          <div class="sb-route-cfg-grid">
            <label class="sb-route-field">
              <span>네이버 Maps Client ID (ncpKeyId · 필수)</span>
              <input type="text" class="sb-field-input" data-rcfg="clientId" value="${esc(cfg.clientId)}" placeholder="예: abc123def4">
            </label>
            <label class="sb-route-field">
              <span>Cloudflare Worker 프록시 URL (선택 · Mode A 실제 도로 경로)</span>
              <input type="text" class="sb-field-input" data-rcfg="proxyUrl" value="${esc(cfg.proxyUrl)}" placeholder="예: https://naver-route-proxy.xxx.workers.dev">
            </label>
            <label class="sb-route-field">
              <span>기본 출발지 이름</span>
              <input type="text" class="sb-field-input" data-rcfg="originName" value="${esc(cfg.originName)}" placeholder="예: 집 / 회사">
            </label>
            <label class="sb-route-field">
              <span>기본 출발지 주소</span>
              <input type="text" class="sb-field-input" data-rcfg="originAddress" value="${esc(cfg.originAddress)}" placeholder="예: 서울특별시 강남구 테헤란로 152">
            </label>
          </div>
          <div class="sb-route-cfg-foot">
            <div style="display:flex; gap:12px; align-items:center; flex-wrap:wrap;">
              <label class="sb-check-inline">
                <input type="checkbox" data-rcfg="includeOrigin"${cfg.includeOrigin ? ' checked' : ''}>
                <span>🏠 기본 출발지(집)를 첫머리에 포함</span>
              </label>
              <label class="sb-check-inline">
                <input type="checkbox" data-rcfg="useGpsOrigin"${cfg.useGpsOrigin ? ' checked' : ''}>
                <span>📍 현재 위치(GPS)를 출발지로 사용</span>
              </label>
            </div>
            <div style="display:flex; gap:6px; align-items:center; flex-wrap:wrap;">
              <button type="button" class="sb-btn-soft-sm" data-route-copy-worker title="Cloudflare Workers에 바로 붙여넣을 무료 프록시 코드 복사">📋 Worker 코드 복사</button>
              <button type="button" class="sb-btn-primary-sm" data-route-cfg-save>저장</button>
            </div>
          </div>
        </div>
      ` : ''}

      ${showAddStop ? `
        <form class="sb-route-add-form" data-route-add-form>
          <input type="time" class="sb-time-mini-input" data-rstop-time title="시간 (선택)">
          <input type="text" class="sb-inline-input" data-rstop-title placeholder="일정명 (예: 미팅)" style="max-width:130px;">
          <input type="text" class="sb-inline-input" data-rstop-addr placeholder="장소/주소 (예: 테라로사 서종점, 서울역)" required>
          <button type="submit" class="sb-btn-primary-sm">추가</button>
        </form>
      ` : ''}

      <div class="sb-route-body">
        <div class="sb-route-map-wrap" draggable="false" style="${cfg.mapHeightPx > 0 ? `flex:0 0 ${cfg.mapHeightPx}px; height:${cfg.mapHeightPx}px;` : ''}">
          <div class="sb-route-map-canvas" data-route-map draggable="false"></div>
          <div class="sb-route-summary-bar" data-route-summary></div>
        </div>
        <div class="sb-route-v-resizer" data-route-resize-map title="드래그하여 지도 크기 조절 (더블클릭: 경로 크기에 맞춰 자동 최적화)"><span>⋯</span></div>
        <div class="sb-route-mode-bar" role="radiogroup" aria-label="이동 수단 선택">
          <span class="sb-route-mode-lbl">이동 수단:</span>
          <label class="sb-route-mode-opt${cfg.travelMode === 'car' ? ' is-selected' : ''}">
            <input type="radio" name="sb_route_mode_${esc(container.id || 'main')}" value="car" data-route-mode="car"${cfg.travelMode === 'car' ? ' checked' : ''}>
            <span>🚗 자동차</span>
          </label>
          <label class="sb-route-mode-opt${cfg.travelMode === 'transit' ? ' is-selected' : ''}">
            <input type="radio" name="sb_route_mode_${esc(container.id || 'main')}" value="transit" data-route-mode="transit"${cfg.travelMode === 'transit' ? ' checked' : ''}>
            <span>🚇 대중교통</span>
          </label>
          <label class="sb-route-mode-opt${cfg.travelMode === 'walk' ? ' is-selected' : ''}">
            <input type="radio" name="sb_route_mode_${esc(container.id || 'main')}" value="walk" data-route-mode="walk"${cfg.travelMode === 'walk' ? ' checked' : ''}>
            <span>🚶 도보</span>
          </label>
        </div>
        <div class="sb-route-stops-col" data-route-stops style="height:${cfg.stopsHeightPx}px;"></div>
        <div class="sb-route-v-resizer" data-route-resize-stops title="드래그하여 경로 목록 크기 조절 (지도가 남은 공간에 자동 최적화됩니다)"><span>⋯</span></div>
      </div>
    `;

    const rerender = () => renderRouteWidget(container, opts);

    // 지도 크기 / 경로 목록 크기 독립 세로 리사이즈 핸들 바인딩
    const bindRouteVerticalResizer = (handleSel, targetEl, cfgKey, { minH, maxH, allowDblReset = false }) => {
      const handle = container.querySelector(handleSel);
      if (!handle || !targetEl) return;
      if (allowDblReset) {
        handle.addEventListener('dblclick', (e) => {
          e.preventDefault();
          e.stopPropagation();
          saveCfg({ ...loadCfg(), [cfgKey]: 0 });
          targetEl.style.flex = '';
          targetEl.style.height = '';
          if (container._naverMapInstance && global.naver?.maps?.Event) {
            global.naver.maps.Event.trigger(container._naverMapInstance, 'resize');
          }
          opts.showToast?.('🗺️ 지도 크기가 경로 크기에 맞춰 자동 최적화되었습니다.');
        });
      }
      handle.addEventListener('mousedown', (e) => {
        e.preventDefault();
        e.stopPropagation();
        const outerW = container.closest('.sb-dash-widget');
        if (outerW) outerW.setAttribute('draggable', 'false');
        const startY = e.clientY;
        const startH = targetEl.getBoundingClientRect().height;
        handle.classList.add('is-resizing');
        const onMove = (ev) => {
          const nextH = Math.max(minH, Math.min(maxH, Math.round(startH + (ev.clientY - startY))));
          if (cfgKey === 'mapHeightPx') {
            targetEl.style.flex = `0 0 ${nextH}px`;
            targetEl.style.height = `${nextH}px`;
          } else {
            targetEl.style.height = `${nextH}px`;
          }
          if (container._naverMapInstance && global.naver?.maps?.Event) {
            global.naver.maps.Event.trigger(container._naverMapInstance, 'resize');
          }
        };
        const onUp = (ev) => {
          window.removeEventListener('mousemove', onMove);
          window.removeEventListener('mouseup', onUp);
          handle.classList.remove('is-resizing');
          if (outerW) outerW.setAttribute('draggable', 'true');
          const finalH = Math.max(minH, Math.min(maxH, Math.round(startH + (ev.clientY - startY))));
          saveCfg({ ...loadCfg(), [cfgKey]: finalH });
          if (container._naverMapInstance && global.naver?.maps?.Event) {
            global.naver.maps.Event.trigger(container._naverMapInstance, 'resize');
          }
        };
        window.addEventListener('mousemove', onMove);
        window.addEventListener('mouseup', onUp);
      });
    };

    container.querySelector('[data-route-day-prev]')?.addEventListener('click', () => {
      container._routeViewYmd = shiftYmd(viewYmd, -1);
      rerender();
    });
    container.querySelector('[data-route-day-next]')?.addEventListener('click', () => {
      container._routeViewYmd = shiftYmd(viewYmd, 1);
      rerender();
    });
    container.querySelector('[data-route-day-today]')?.addEventListener('click', () => {
      container._routeViewYmd = getTodayYmd();
      rerender();
    });

    container.querySelectorAll('[data-route-mode]').forEach((inp) => {
      inp.addEventListener('change', () => {
        if (!inp.checked) return;
        const nextMode = inp.dataset.routeMode || 'car';
        saveCfg({ ...loadCfg(), travelMode: nextMode });
        rerender();
      });
    });

    container.querySelector('[data-route-origin-focus]')?.addEventListener('click', () => {
      const mapInst = container._naverMapInstance;
      const originPos = container._routeOriginLatLng;
      if (mapInst && originPos) {
        if (typeof mapInst.morph === 'function') mapInst.morph(originPos, 14);
        else {
          mapInst.setCenter(originPos);
          mapInst.setZoom(14);
        }
      } else {
        opts.showToast?.('표시할 시작 지점 좌표가 아직 없습니다.');
      }
    });
    container.querySelector('[data-route-saved-places-toggle]')?.addEventListener('click', () => {
      container._routeShowSavedPlaces = !container._routeShowSavedPlaces;
      rerender();
    });
    container.querySelector('[data-route-add-saved-place]')?.addEventListener('click', () => {
      const Store = global.BrainStore;
      if (!Store) return;
      const pName = prompt('📍 저장할 장소 이름 (예: 집, 회사, 테라로사 서종점):');
      if (!pName || !pName.trim()) return;
      const pAddr = prompt(`"${pName.trim()}"의 도로명/지번 주소 또는 검색할 위치:`, pName.trim());
      if (pAddr === null) return;
      const root = Store.state.fileSystem;
      if (!Array.isArray(root.children)) root.children = [];
      let folder = root.children.find((c) => c.type === 'folder' && c.name === '일일 메모');
      if (!folder) {
        folder = Store.touchNode({ id: Store.genId(), type: 'folder', name: '일일 메모', icon: '📝', children: [] });
        root.children.unshift(folder);
      }
      if (!Array.isArray(folder.children)) folder.children = [];
      const cleanName = pName.trim();
      const cleanAddr = String(pAddr || cleanName).trim();
      const doc = Store.touchNode({
        id: Store.genId(),
        type: 'doc',
        name: cleanName.endsWith('.md') ? cleanName : `${cleanName}.md`,
        icon: '📍',
        tag: '#장소',
        customTags: ['장소'],
        cardRole: 'L',
        cardKind: 'location',
        location: cleanAddr,
        completed: false,
        summary: `# ${cleanName}\n\n- 주소: ${cleanAddr}\n`,
        dailyDate: getTodayYmd()
      });
      folder.children.unshift(doc);
      Store.persistFS();
      opts.saveAndRender?.();
      opts.showToast?.(`📍 저장 장소 "${cleanName}"이(가) 등록되었습니다! (이제 ![${cleanName}]으로 자동완성됩니다)`);
      rerender();
    });
    container.querySelectorAll('[data-saved-place-id]').forEach((btn) => {
      btn.addEventListener('click', () => {
        const pid = btn.dataset.savedPlaceId;
        const pos = container._savedPlaceLatLngMap?.get(pid);
        const mapInst = container._naverMapInstance;
        if (pos && mapInst) {
          if (typeof mapInst.morph === 'function') mapInst.morph(pos, 15);
          else { mapInst.setCenter(pos); mapInst.setZoom(15); }
          const openFn = container._savedPlaceOpenInfoMap?.get(pid);
          if (typeof openFn === 'function') openFn();
        } else {
          opts.showToast?.('이 장소의 좌표를 찾는 중이거나 주소를 인식하지 못했습니다.');
        }
      });
    });
    const rstopAddrInp = container.querySelector('[data-rstop-addr]');
    if (rstopAddrInp) {
      global.BrainProjectMention?.attach?.(rstopAddrInp, { locationOnly: true });
    }
    container.querySelector('[data-route-cfg-toggle]')?.addEventListener('click', () => {
      container._routeShowSettings = !container._routeShowSettings;
      rerender();
    });
    container.querySelector('[data-route-add-toggle]')?.addEventListener('click', () => {
      container._routeShowAddStop = !container._routeShowAddStop;
      rerender();
    });
    container.querySelector('[data-route-refresh]')?.addEventListener('click', () => {
      container._routeForceLiveGcal = true;
      rerender();
    });

    container.querySelector('[data-route-copy-worker]')?.addEventListener('click', async () => {
      try {
        await navigator.clipboard.writeText(WORKER_SOURCE_SNIPPET);
        opts.showToast?.('📋 Cloudflare Worker 코드가 복사되었습니다! (repo 내 cloudflare-worker/naver-maps-proxy.js와 동일)');
      } catch (_) {
        opts.showToast?.('복사 권한이 없어 cloudflare-worker/naver-maps-proxy.js 파일을 참고해 주세요.');
      }
    });

    container.querySelector('[data-route-cfg-save]')?.addEventListener('click', () => {
      const prev = loadCfg();
      const next = {
        clientId: String(container.querySelector('[data-rcfg="clientId"]')?.value || '').trim(),
        proxyUrl: normalizeProxyUrl(container.querySelector('[data-rcfg="proxyUrl"]')?.value),
        originName: String(container.querySelector('[data-rcfg="originName"]')?.value || '집').trim(),
        originAddress: String(container.querySelector('[data-rcfg="originAddress"]')?.value || '').trim(),
        includeOrigin: Boolean(container.querySelector('[data-rcfg="includeOrigin"]')?.checked),
        useGpsOrigin: Boolean(container.querySelector('[data-rcfg="useGpsOrigin"]')?.checked),
        travelMode: prev.travelMode || 'car',
        mapHeightPx: prev.mapHeightPx || 0,
        stopsHeightPx: prev.stopsHeightPx || 240
      };
      saveCfg(next);
      container._routeShowSettings = false;
      opts.showToast?.('🗺️ 네이버 루트 위젯 설정이 저장되었습니다.');
      rerender();
    });

    container.querySelector('[data-route-add-form]')?.addEventListener('submit', (e) => {
      e.preventDefault();
      const time = String(container.querySelector('[data-rstop-time]')?.value || '').trim();
      const title = String(container.querySelector('[data-rstop-title]')?.value || '').trim();
      const address = String(container.querySelector('[data-rstop-addr]')?.value || '').trim();
      if (!address) return;
      const Store = global.BrainStore;
      const todayYmd = getTodayYmd();
      const cleanTitle = title || address;
      // 3방향 연동: 오늘 일정 루트에서 추가 → 오늘 할일 + 구글 캘린더 + 일정 루트에 동시 등록
      if (Store && Store.state?.fileSystem) {
        const folder = opts.getOrCreateDailyMemoFolder?.() || Store.state.fileSystem;
        if (!Array.isArray(folder.children)) folder.children = [];
        const fileName = opts.getUniqueNameInFolder
          ? opts.getUniqueNameInFolder(folder, cleanTitle, '.md')
          : `${cleanTitle.replace(/[\\/:*?"<>|]/g, '_')}.md`;
        const newDoc = Store.touchNode({
          id: Store.genId(),
          type: 'doc',
          name: fileName,
          icon: '📅',
          tag: `#일정 #${todayYmd}`,
          customTags: ['일정'],
          cardRole: 'T',
          cardKind: 'task',
          isSchedule: true,
          travelMins: 30,
          bufferMins: 10,
          isTodayCore: false,
          coreTime: time,
          startDate: todayYmd,
          endDate: todayYmd,
          startTime: time,
          endTime: '',
          location: address,
          completed: false,
          summary: `# ${cleanTitle}\n\n- 장소: ${address}\n`,
          link: '',
          dailyDate: todayYmd
        });
        folder.children.unshift(newDoc);
        Store.persistFS?.();
        opts.syncDocAfterSave?.(newDoc);
        container._routeShowAddStop = false;
        opts.showToast?.(`🗺️ "${cleanTitle}" 일정이 루트 · 오늘 할일 · 캘린더에 동시 추가되었습니다.`);
        if (typeof opts.saveAndRender === 'function') opts.saveAndRender();
        else rerender();
        return;
      }
      const list = loadManualStops();
      list.push({ id: `mstop_${Date.now()}`, time, title: cleanTitle, address });
      saveManualStops(list);
      container._routeShowAddStop = false;
      opts.showToast?.(`📍 "${cleanTitle}" 경유지가 추가되었습니다.`);
      rerender();
    });

    const mapWrapEl = container.querySelector('.sb-route-map-wrap');
    const mapEl = container.querySelector('[data-route-map]');
    const summaryEl = container.querySelector('[data-route-summary]');
    const stopsEl = container.querySelector('[data-route-stops]');

    bindRouteVerticalResizer('[data-route-resize-map]', mapWrapEl, 'mapHeightPx', { minH: 180, maxH: 1100, allowDblReset: true });
    bindRouteVerticalResizer('[data-route-resize-stops]', stopsEl, 'stopsHeightPx', { minH: 110, maxH: 720, allowDblReset: false });

    // 바깥 대시보드 위젯(draggable="true")이 지도 드래그를 가로채지 않도록 지도 영역 진입/클릭 시 draggable="false" 잠금
    if (mapWrapEl) {
      const lockOuterDrag = () => {
        const outerW = container.closest('.sb-dash-widget');
        if (outerW) outerW.setAttribute('draggable', 'false');
      };
      const unlockOuterDrag = () => {
        const outerW = container.closest('.sb-dash-widget');
        if (outerW) outerW.setAttribute('draggable', 'true');
      };
      mapWrapEl.addEventListener('mouseenter', lockOuterDrag);
      mapWrapEl.addEventListener('mousedown', lockOuterDrag, true);
      mapWrapEl.addEventListener('pointerdown', lockOuterDrag, true);
      mapWrapEl.addEventListener('touchstart', lockOuterDrag, { passive: true, capture: true });
      mapWrapEl.addEventListener('mouseleave', unlockOuterDrag);
      mapWrapEl.addEventListener('dragstart', (ev) => {
        ev.preventDefault();
        ev.stopPropagation();
      }, true);
    }

    const renderStopsList = (resolvedStops) => {
      if (!stopsEl) return;
      if (resolvedStops.length === 0) {
        stopsEl.innerHTML = `
          <div class="sb-empty-line" style="padding:12px;">
            <span>오늘 장소가 등록된 일정이 없습니다.<br>카드에 <code>!장소</code>를 적거나 카드 속성 <b>📍 장소</b>를 입력해 보세요.</span>
          </div>`;
        return;
      }
      const breakIds = loadRouteBreaks();
      const tMode = cfg.travelMode || 'car';
      // 루트 분할 계산: 첫 경유지 또는 breakIds에 포함된 경유지부터 새 루트(새 색상) 시작
      let curRouteIdx = 0;
      let stepInRoute = 0;
      const annotated = resolvedStops.map((st, idx) => {
        const isNewRoute = idx === 0 || (!st.isOrigin && breakIds.has(st.id));
        if (idx > 0 && isNewRoute) {
          curRouteIdx += 1;
          stepInRoute = 0;
        }
        stepInRoute += 1;
        const routeColor = ROUTE_COLORS[curRouteIdx % ROUTE_COLORS.length];
        return { ...st, routeIdx: curRouteIdx, routeColor, stepInRoute, isNewRoute };
      });
      const totalRoutes = curRouteIdx + 1;

      stopsEl.innerHTML = annotated.map((st, idx) => {
        const badge = st.isOrigin ? '출발' : (totalRoutes > 1 ? `${st.routeIdx + 1}-${st.stepInRoute}` : String(st.stepInRoute));
        const prev = (idx > 0 && !st.isNewRoute) ? annotated[idx - 1] : null;
        const navBtns = prev ? `
          <div class="sb-route-leg-acts">
            <a class="sb-route-nav-link${tMode === 'car' ? ' is-primary-mode' : ''}" href="${esc(buildNaverDirectionsUrl(prev, st, 'car'))}" target="_blank" rel="noopener noreferrer" title="네이버 지도 자동차 길찾기">🚗 자동차</a>
            <a class="sb-route-nav-link${tMode === 'transit' ? ' is-primary-mode' : ''}" href="${esc(buildNaverDirectionsUrl(prev, st, 'transit'))}" target="_blank" rel="noopener noreferrer" title="네이버 지도 대중교통 길찾기">🚇 대중교통</a>
            <a class="sb-route-nav-link${tMode === 'walk' ? ' is-primary-mode' : ''}" href="${esc(buildNaverDirectionsUrl(prev, st, 'walk'))}" target="_blank" rel="noopener noreferrer" title="네이버 지도 도보 길찾기">🚶 도보</a>
          </div>
        ` : '';
        const geoStatus = st.geoFailed
          ? `<span class="sb-route-geo-err" title="네이버 Geocoding은 도로명/지번 주소 전용입니다. 상호명은 도로명 주소를 넣거나 Worker에 카카오/네이버 검색 키를 등록하세요.">⚠️ 좌표미인식</span> <a class="sb-route-nav-link" href="https://map.naver.com/p/search/${encodeURIComponent(st.address || st.title)}" target="_blank" rel="noopener noreferrer" title="네이버 지도에서 도로명 주소 확인">🔍 주소찾기</a>`
          : '';
        const breakToggleHtml = (idx > 0 && !st.isOrigin)
          ? `<button type="button" class="sb-route-break-btn${st.isNewRoute ? ' is-new-start' : ''}" data-rstop-break="${esc(st.id)}" title="${st.isNewRoute ? '클릭하면 이전 장소에서 이어서 연결' : '클릭하면 여기서부터 새 지점 출발(새 루트)로 분리'}">${st.isNewRoute ? '🚩 새 지점 출발' : '🔗 이전에서 이어서'}</button>`
          : '';
        const routeTagHtml = (totalRoutes > 1 && st.isNewRoute)
          ? `<span class="sb-route-group-tag" style="background:${st.routeColor}1a; color:${st.routeColor}; border-color:${st.routeColor}55;">루트 ${st.routeIdx + 1}</span>`
          : '';
        const doneBgStyle = st.completed ? ` background:${st.routeColor}24;` : '';
        const donePillHtml = st.completed ? `<span class="sb-route-done-pill" style="color:${st.routeColor}; border-color:${st.routeColor}55;">✓ 완료</span>` : '';
        return `
          <div class="sb-route-stop-row${st.isOrigin ? ' is-origin' : ' is-draggable-stop'}${st.isNewRoute && idx > 0 ? ' is-route-split' : ''}${st.completed ? ' is-done-stop' : ''}" style="border-left:4px solid ${st.routeColor};${doneBgStyle}" data-stop-idx="${idx}" data-stop-id="${esc(st.id)}"${st.docId ? ` data-doc-id="${esc(st.docId)}"` : ''}${st.isOrigin ? '' : ' draggable="true" title="클릭: 지도 이동 · 우클릭: 카드 속성/분류 · 드래그: 순서 변경"'}>
            ${st.isOrigin ? '' : '<span class="sb-route-drag-handle" title="드래그하여 순서 변경">⋮⋮</span>'}
            <span class="sb-route-num${st.isOrigin ? ' is-origin' : ''}" style="background:${st.routeColor};">${esc(badge)}</span>
            <div class="sb-route-stop-info">
              <div class="sb-route-stop-top">
                ${routeTagHtml}
                ${st.time ? `<span class="sb-route-time">${esc(st.time)}</span>` : ''}
                <span class="sb-route-title">${esc(st.title)}</span>
                ${donePillHtml}
                ${breakToggleHtml}
                ${geoStatus}
              </div>
              ${st.memo ? `<div class="sb-route-memo">${esc(st.memo)}</div>` : ''}
              <div class="sb-route-addr">📍 ${esc(st.geo?.roadAddress || st.address)}</div>
              ${st.legEtaHtml || ''}
              ${navBtns}
            </div>
            ${st.isOrigin ? '' : `<button type="button" class="sb-mini-icon-act is-del" data-rstop-del="${esc(st.id)}" data-rstop-doc="${esc(st.docId || '')}" data-rstop-title="${esc(st.title || st.address)}" data-rstop-manual="${st.isManual ? '1' : '0'}" title="일정 삭제 (루트 · 오늘 할일 · 캘린더에서 함께 삭제)">✕</button>`}
          </div>
        `;
      }).join('');

      stopsEl.querySelectorAll('[data-rstop-break]').forEach((btn) => {
        btn.addEventListener('click', (e) => {
          e.stopPropagation();
          const sid = btn.dataset.rstopBreak;
          if (!sid) return;
          const bSet = loadRouteBreaks();
          if (bSet.has(sid)) bSet.delete(sid);
          else bSet.add(sid);
          saveRouteBreaks(bSet);
          rerender();
        });
      });

      stopsEl.querySelectorAll('[data-rstop-del]').forEach((btn) => {
        btn.addEventListener('click', (e) => {
          e.stopPropagation();
          const delId = btn.dataset.rstopDel;
          const docId = btn.dataset.rstopDoc;
          const stopTitle = btn.dataset.rstopTitle || '이 일정';
          const isManual = btn.dataset.rstopManual === '1';

          const msg = docId
            ? `"${stopTitle}" 일정을 진짜 삭제하시겠어요?\n(오늘 일정 루트 · 오늘 할일 · 캘린더에서 해당 카드가 함께 삭제됩니다.)`
            : `"${stopTitle}" 항목을 오늘 일정 루트에서 진짜 삭제하시겠어요?`;
          if (!global.confirm(msg)) return;

          saveRouteOrder(loadRouteOrder().filter((id) => id !== delId));
          const bSet = loadRouteBreaks();
          if (bSet.delete(delId)) saveRouteBreaks(bSet);

          if (delId && delId.startsWith('gcal_live_')) {
            const hidden = loadHiddenGcalIds();
            hidden.add(delId);
            saveHiddenGcalIds(hidden);
            opts.showToast?.('🗑️ 오늘 일정 루트에서 제외되었습니다.');
            rerender();
            return;
          }
          if (isManual) {
            saveManualStops(loadManualStops().filter((x) => x.id !== delId));
            opts.showToast?.('🗑️ 경유지가 삭제되었습니다.');
            rerender();
            return;
          }
          if (docId && global.BrainStore) {
            const found = global.BrainStore.findNodeAndParent?.(docId);
            const doc = found?.node || null;
            if (doc) {
              if (typeof opts.deleteCardNode === 'function') {
                opts.deleteCardNode(doc);
              } else {
                if (found?.parent && Array.isArray(found.parent.children)) {
                  found.parent.children = found.parent.children.filter((c) => c && c.id !== docId);
                }
                global.BrainStore.removeRelationsForNode?.(docId);
                global.BrainStore.persistFS?.();
                global.BrainStore.persistRelations?.();
                opts.saveAndRender?.();
              }
              opts.showToast?.(`🗑️ "${stopTitle}" 카드가 루트 · 오늘 할일 · 캘린더에서 삭제되었습니다.`);
              return;
            }
          }
          rerender();
        });
      });

      // 드래그 앤 드랍으로 경유지 방문 순서 변경 → 지도 마커/도로 경로 즉시 재계산
      let dragStopId = null;
      const nonOriginIds = resolvedStops.filter((s) => !s.isOrigin).map((s) => s.id);
      stopsEl.querySelectorAll('.sb-route-stop-row.is-draggable-stop').forEach((row) => {
        row.addEventListener('dragstart', (e) => {
          e.stopPropagation();
          dragStopId = row.dataset.stopId || '';
          const outerW = container.closest('.sb-dash-widget');
          if (outerW) outerW.setAttribute('draggable', 'false');
          row.classList.add('is-dragging-stop');
          e.dataTransfer.effectAllowed = 'move';
          try { e.dataTransfer.setData('text/plain', dragStopId); } catch (_) {}
        });
        row.addEventListener('dragover', (e) => {
          if (!dragStopId || dragStopId === row.dataset.stopId) return;
          e.preventDefault();
          e.stopPropagation();
          const rect = row.getBoundingClientRect();
          const isBefore = (e.clientY - rect.top) < rect.height / 2;
          row.classList.toggle('is-drop-before', isBefore);
          row.classList.toggle('is-drop-after', !isBefore);
        });
        row.addEventListener('dragleave', () => {
          row.classList.remove('is-drop-before', 'is-drop-after');
        });
        row.addEventListener('drop', (e) => {
          if (!dragStopId || dragStopId === row.dataset.stopId) return;
          e.preventDefault();
          e.stopPropagation();
          const targetId = row.dataset.stopId;
          const rect = row.getBoundingClientRect();
          const isBefore = (e.clientY - rect.top) < rect.height / 2;
          row.classList.remove('is-drop-before', 'is-drop-after');
          const nextOrder = nonOriginIds.filter((id) => id !== dragStopId);
          let targetIdx = nextOrder.indexOf(targetId);
          if (targetIdx < 0) targetIdx = nextOrder.length;
          if (!isBefore) targetIdx += 1;
          nextOrder.splice(targetIdx, 0, dragStopId);
          saveRouteOrder(nextOrder);
          dragStopId = null;
          const outerW = container.closest('.sb-dash-widget');
          if (outerW) outerW.setAttribute('draggable', 'true');
          opts.showToast?.('↕️ 경유지 순서가 변경되었습니다.');
          rerender();
        });
        row.addEventListener('dragend', () => {
          dragStopId = null;
          row.classList.remove('is-dragging-stop', 'is-drop-before', 'is-drop-after');
          stopsEl.querySelectorAll('.sb-route-stop-row').forEach((r) => r.classList.remove('is-drop-before', 'is-drop-after'));
          const outerW = container.closest('.sb-dash-widget');
          if (outerW) outerW.setAttribute('draggable', 'true');
        });
      });

      stopsEl.querySelectorAll('.sb-route-stop-row').forEach((row) => {
        row.addEventListener('click', (e) => {
          if (e.target.closest('a, button')) return;
          const idx = Number(row.dataset.stopIdx);
          const st = resolvedStops[idx];
          if (st?.geo && container._naverMapInstance && global.naver?.maps) {
            container._naverMapInstance.panTo(new global.naver.maps.LatLng(st.geo.lat, st.geo.lng));
          }
        });
      });
    };

    renderStopsList(stops);

    if (!cfg.clientId) {
      if (mapEl) {
        mapEl.innerHTML = `
          <div class="sb-route-placeholder">
            <div style="font-size:1.5rem; margin-bottom:6px;">🗺️</div>
            <div style="font-weight:700; margin-bottom:4px;">네이버 지도 Client ID를 입력하면 오늘 동선이 그려집니다</div>
            <div class="sb-muted-sm" style="margin-bottom:10px;">개인용 월 600만 건 무료 · 우측 상단 <b>⚙️ 설정</b>에서 Client ID만 넣으면 바로 시작됩니다.</div>
            <button type="button" class="sb-btn-primary-sm" data-route-open-cfg-cta>⚙️ 지금 설정하기</button>
          </div>
        `;
        mapEl.querySelector('[data-route-open-cfg-cta]')?.addEventListener('click', () => {
          container._routeShowSettings = true;
          rerender();
        });
      }
      return;
    }

    // Load SDK & Render Map
    (async () => {
      try {
        if (summaryEl) summaryEl.textContent = '지도 및 위치 좌표 불러오는 중...';
        const nmaps = await ensureNaverMapsSdk(cfg.clientId);
        if (!document.body.contains(mapEl)) return;

        // 구글 캘린더에서 오늘 등록된 일정(시간·장소 포함) 실시간 병합
        const forceGcal = Boolean(container._routeForceLiveGcal);
        container._routeForceLiveGcal = false;
        let activeStops = [...stops];
        if (global.BrainGoogleCalendar?.fetchTodayEventsLive) {
          try {
            const liveGcal = await global.BrainGoogleCalendar.fetchTodayEventsLive({ force: forceGcal, dateYmd: viewYmd });
            if (Array.isArray(liveGcal) && liveGcal.length > 0) {
              const hiddenGcal = loadHiddenGcalIds();
              const Store = global.BrainStore;
              const existingGcalIds = new Set();
              const existingKeys = new Set();
              activeStops.forEach((s) => {
                if (s.googleEventId) existingGcalIds.add(s.googleEventId);
                if (s.docId && Store) {
                  const d = Store.findNodeAndParent?.(s.docId)?.node;
                  if (d?.googleEventId) existingGcalIds.add(d.googleEventId);
                }
                existingKeys.add(`${String(s.title || '').trim()}|${String(s.address || '').trim()}`);
              });
              const origins = activeStops.filter((s) => s.isOrigin);
              const nonOrigins = activeStops.filter((s) => !s.isOrigin);
              liveGcal.forEach((ev) => {
                const liveId = `gcal_live_${ev.googleEventId}`;
                if (hiddenGcal.has(liveId) || existingGcalIds.has(ev.googleEventId)) return;
                const key = `${ev.title}|${ev.location}`;
                if (existingKeys.has(key)) return;
                existingKeys.add(key);
                nonOrigins.push({
                  id: liveId,
                  googleEventId: ev.googleEventId,
                  isOrigin: false,
                  isGcalLive: true,
                  time: ev.time || '',
                  title: ev.title,
                  memo: ev.memo || '',
                  address: ev.location,
                  docId: ''
                });
              });
              const savedOrder = loadRouteOrder();
              const orderMap = new Map(savedOrder.map((id, i) => [id, i]));
              nonOrigins.sort((a, b) => {
                const ia = orderMap.has(a.id) ? orderMap.get(a.id) : Number.MAX_SAFE_INTEGER;
                const ib = orderMap.has(b.id) ? orderMap.get(b.id) : Number.MAX_SAFE_INTEGER;
                if (ia !== ib) return ia - ib;
                return (a.time || '99:99').localeCompare(b.time || '99:99');
              });
              activeStops = [...origins, ...nonOrigins];
            }
          } catch (_) {}
        }

        // Geocode all stops
        const resolved = [];
        for (const st of activeStops) {
          let geo = null;
          if (st.isGps) {
            try { geo = await getCurrentGpsPosition(); } catch (_) { geo = null; }
          } else {
            geo = await geocodeAddress(st.address, cfg);
          }
          resolved.push({ ...st, geo, geoFailed: !geo });
        }
        renderStopsList(resolved);

        const validStops = resolved.filter((s) => s.geo && Number.isFinite(s.geo.lat) && Number.isFinite(s.geo.lng));
        const originStop = validStops.find((s) => s.isOrigin) || validStops[0] || null;
        const defaultCenter = originStop
          ? new nmaps.LatLng(originStop.geo.lat, originStop.geo.lng)
          : new nmaps.LatLng(37.5665, 126.9780); // Seoul City Hall
        container._routeOriginLatLng = originStop ? defaultCenter : null;

        if (mapEl) {
          mapEl.setAttribute('draggable', 'false');
          mapEl.closest('.sb-route-map-wrap')?.setAttribute('draggable', 'false');
          const stopBubble = (ev) => { ev.stopPropagation(); };
          mapEl.addEventListener('mousedown', stopBubble);
          mapEl.addEventListener('pointerdown', stopBubble);
          mapEl.addEventListener('touchstart', stopBubble, { passive: true });
          mapEl.addEventListener('dragstart', (ev) => {
            ev.preventDefault();
            ev.stopPropagation();
          });
        }

        const map = new nmaps.Map(mapEl, {
          center: defaultCenter,
          zoom: 12,
          draggable: true,
          pinchZoom: true,
          scrollWheel: true,
          disableDoubleTapZoom: false,
          zoomControl: true,
          zoomControlOptions: { position: nmaps.Position.TOP_RIGHT }
        });
        container._naverMapInstance = map;

        const bounds = new nmaps.LatLngBounds();
        const openInfo = { current: null };

        const breakIds = loadRouteBreaks();
        // 루트 분할: 첫 지점 또는 breakIds에 포함된 지점부터 새 루트 그룹(고유 색상) 시작
        const routeGroups = [];
        let curGroup = null;
        validStops.forEach((st, idx) => {
          const isNew = idx === 0 || (!st.isOrigin && breakIds.has(st.id));
          if (isNew || !curGroup) {
            const gIdx = routeGroups.length;
            curGroup = {
              idx: gIdx,
              color: ROUTE_COLORS[gIdx % ROUTE_COLORS.length],
              stops: []
            };
            routeGroups.push(curGroup);
          }
          curGroup.stops.push(st);
        });
        const totalGroups = routeGroups.length;

        routeGroups.forEach((grp) => {
          grp.stops.forEach((st, sIdx) => {
            const pos = new nmaps.LatLng(st.geo.lat, st.geo.lng);
            bounds.extend(pos);
            const lbl = st.isOrigin ? '출발' : (totalGroups > 1 ? `${grp.idx + 1}-${sIdx + 1}` : String(sIdx + 1));
            const marker = new nmaps.Marker({
              position: pos,
              map,
              title: st.title,
              icon: {
                content: `<div class="sb-nmap-pin" style="background:${grp.color};">${esc(lbl)}</div>`,
                anchor: new nmaps.Point(16, 16)
              }
            });
            const infoWin = new nmaps.InfoWindow({
              content: `<div style="padding:8px 10px; font-size:12px; line-height:1.4; max-width:220px;"><span style="display:inline-block; font-size:10px; font-weight:700; color:${grp.color}; margin-bottom:2px;">${totalGroups > 1 ? `루트 ${grp.idx + 1}` : '오늘 루트'}</span><br><b>${esc(st.title)}</b>${st.time ? ` <span style="color:#4f46e5;">(${esc(st.time)})</span>` : ''}${st.memo ? `<div style="color:#334155; margin-top:2px;">${esc(st.memo)}</div>` : ''}<div style="color:#64748b; margin-top:2px;">📍 ${esc(st.geo.roadAddress || st.address)}</div></div>`
            });
            nmaps.Event.addListener(marker, 'click', () => {
              if (openInfo.current) openInfo.current.close();
              infoWin.open(map, marker);
              openInfo.current = infoWin;
            });
          });
        });

        // Draw route per group: Mode A (real Directions 5 road polyline + per-leg departure -> ETA) or Mode B
        const parseHHMMToTodayMs = (hhmm) => {
          const m = String(hhmm || '').trim().match(/^(\d{1,2}):(\d{2})$/);
          if (!m) return null;
          const d = new Date();
          d.setHours(Number(m[1]), Number(m[2]), 0, 0);
          return d.getTime();
        };
        const fmtHHMM = (ms) => {
          const d = new Date(ms);
          return `${String(d.getHours()).padStart(2, '0')}:${String(d.getMinutes()).padStart(2, '0')}`;
        };
        const calcModeDurationMs = (carMs, distM, mode) => {
          if (mode === 'walk') return Math.max(60000, Math.round((distM / 67) * 60000));
          if (mode === 'transit') return Math.max(60000, Math.round(carMs * 1.25));
          return Math.max(60000, carMs);
        };

        const tMode = cfg.travelMode || 'car';
        const modeIco = tMode === 'walk' ? '🚶' : (tMode === 'transit' ? '🚇' : '🚗');
        const approxPrefix = tMode === 'car' ? '' : '약 ';
        let anyRouteDrawn = false;
        const groupSummaryParts = [];

        if (cfg.proxyUrl) {
          for (const grp of routeGroups) {
            if (grp.stops.length < 2) continue;
            const legPromises = [];
            for (let i = 1; i < grp.stops.length; i++) {
              legPromises.push(fetchDirectionsModeA([grp.stops[i - 1].geo, grp.stops[i].geo], cfg));
            }
            const legResults = await Promise.all(legPromises);
            const grpPts = [];
            let gCarMs = 0;
            let gDistM = 0;
            let gTaxiFare = 0;
            let cursorDepartMs = parseHHMMToTodayMs(grp.stops[0].time) ?? Date.now();
            let firstDepartMs = null;
            let lastArrivalMs = null;

            for (let i = 1; i < grp.stops.length; i++) {
              const leg = legResults[i - 1];
              if (!leg || !Array.isArray(leg.path) || leg.path.length < 2) continue;
              leg.path.forEach(([lng, lat]) => grpPts.push(new nmaps.LatLng(lat, lng)));
              gCarMs += leg.durationMs;
              gDistM += leg.distanceM;
              gTaxiFare += leg.taxiFare || 0;

              const prevStop = grp.stops[i - 1];
              const curStop = grp.stops[i];
              const curStartMs = parseHHMMToTodayMs(curStop.time);
              const prevStartMs = parseHHMMToTodayMs(prevStop.time);
              const departMs = curStartMs ?? (i === 1 ? (prevStartMs ?? cursorDepartMs) : cursorDepartMs);
              const legDurMs = calcModeDurationMs(leg.durationMs, leg.distanceM, tMode);
              const etaMs = departMs + legDurMs;
              if (firstDepartMs === null) firstDepartMs = departMs;
              lastArrivalMs = etaMs;
              cursorDepartMs = etaMs;

              curStop.legEtaHtml = `<div class="sb-route-eta-pill" style="border-color:${grp.color}44; color:${grp.color};">${modeIco} <b>${fmtHHMM(departMs)} 출발</b> → <b>${fmtHHMM(etaMs)} 도착예상</b> <span>(${approxPrefix}${formatDuration(legDurMs)} · ${formatDistance(leg.distanceM)})</span></div>`;
            }

            if (grpPts.length > 1) {
              new nmaps.Polyline({
                map,
                path: grpPts,
                strokeColor: grp.color,
                strokeWeight: 5,
                strokeOpacity: 0.92,
                strokeStyle: tMode === 'walk' ? 'shortdash' : 'solid',
                strokeLineJoin: 'round',
                strokeLineCap: 'round'
              });
              grpPts.forEach((pt) => bounds.extend(pt));
              anyRouteDrawn = true;
              const gModeMs = calcModeDurationMs(gCarMs, gDistM, tMode);
              const timeRangeStr = (firstDepartMs !== null && lastArrivalMs !== null)
                ? `${fmtHHMM(firstDepartMs)}→${fmtHHMM(lastArrivalMs)}`
                : '';
              const prefix = totalGroups > 1
                ? `<span style="color:${grp.color}; font-weight:700;">● 루트${grp.idx + 1}</span> `
                : `${modeIco} `;
              groupSummaryParts.push(
                `${prefix}${timeRangeStr ? `<b>${timeRangeStr}</b> · ` : ''}${approxPrefix}<b>${formatDuration(gModeMs)}</b> · <b>${formatDistance(gDistM)}</b>${totalGroups === 1 && tMode === 'car' && gTaxiFare ? ` · 택시 약 ${gTaxiFare.toLocaleString()}원` : ''}`
              );
            }
          }
          if (anyRouteDrawn) {
            renderStopsList(resolved);
            if (summaryEl) summaryEl.innerHTML = groupSummaryParts.join(' &nbsp;|&nbsp; ');
          }
        }

        if (!anyRouteDrawn && validStops.length >= 2) {
          routeGroups.forEach((grp) => {
            if (grp.stops.length < 2) return;
            const directPath = grp.stops.map((s) => new nmaps.LatLng(s.geo.lat, s.geo.lng));
            new nmaps.Polyline({
              map,
              path: directPath,
              strokeColor: grp.color,
              strokeWeight: 3.5,
              strokeOpacity: 0.85,
              strokeStyle: 'shortdash'
            });
          });
          if (summaryEl) {
            summaryEl.innerHTML = `📍 오늘 경유지 <b>${validStops.length}곳</b> (${totalGroups}개 루트) 표시 중 · 각 항목의 <b>자동차 / 대중교통 / 도보</b> 버튼으로 길찾기 실행`;
          }
        } else if (validStops.length <= 1 && summaryEl) {
          summaryEl.innerHTML = validStops.length === 1
            ? `📍 위치 1곳 표시됨 · 경유지가 2곳 이상이면 경로선이 그려집니다.`
            : `📍 카드에 <code>![장소]</code>를 입력하거나 <b>＋ 장소</b>로 추가하세요.`;
        }

        // 저장된 장소(cardRole === 'L') 핀 표시
        container._savedPlaceLatLngMap = new Map();
        container._savedPlaceOpenInfoMap = new Map();
        let plottedSavedCnt = 0;
        if (showSavedPlaces && savedPlaces.length > 0) {
          let geoUpdatedAny = false;
          for (const sp of savedPlaces) {
            let spGeo = (Number.isFinite(sp.lat) && Number.isFinite(sp.lng))
              ? { lat: sp.lat, lng: sp.lng, roadAddress: sp.address }
              : null;
            if (!spGeo) {
              spGeo = await geocodeAddress(sp.address || sp.name, cfg);
              if (spGeo && sp.doc && Number.isFinite(spGeo.lat) && Number.isFinite(spGeo.lng)) {
                sp.doc.geoLat = spGeo.lat;
                sp.doc.geoLng = spGeo.lng;
                geoUpdatedAny = true;
              }
            }
            if (!spGeo || !Number.isFinite(spGeo.lat) || !Number.isFinite(spGeo.lng)) continue;
            const pos = new nmaps.LatLng(spGeo.lat, spGeo.lng);
            bounds.extend(pos);
            plottedSavedCnt += 1;
            container._savedPlaceLatLngMap.set(sp.id, pos);
            const marker = new nmaps.Marker({
              position: pos,
              map,
              title: sp.name,
              zIndex: 120,
              icon: {
                content: `<div class="sb-nmap-pin is-saved-place">📍 ${esc(sp.name.slice(0, 12))}</div>`,
                anchor: new nmaps.Point(24, 16)
              }
            });
            const infoWin = new nmaps.InfoWindow({
              content: `<div style="padding:8px 10px; font-size:12px; line-height:1.45; max-width:230px;"><span style="display:inline-block; font-size:10px; font-weight:700; color:#059669; margin-bottom:2px;">📍 저장된 장소</span><br><b>${esc(sp.name)}</b><div style="color:#64748b; margin-top:2px;">${esc(spGeo.roadAddress || sp.address)}</div><div style="margin-top:4px; font-size:11px; color:#4f46e5;">카드에서 <code>![${esc(sp.name)}]</code> 입력으로 연결</div></div>`
            });
            const openSpInfo = () => {
              if (openInfo.current) openInfo.current.close();
              infoWin.open(map, marker);
              openInfo.current = infoWin;
            };
            container._savedPlaceOpenInfoMap.set(sp.id, openSpInfo);
            nmaps.Event.addListener(marker, 'click', openSpInfo);
          }
          if (geoUpdatedAny) {
            global.BrainStore?.persistFS?.();
          }
          if (plottedSavedCnt > 0 && summaryEl && validStops.length === 0) {
            summaryEl.innerHTML = `📍 저장된 장소 <b>${plottedSavedCnt}곳</b>이 지도에 표시되었습니다.`;
          }
        }

        if (validStops.length + plottedSavedCnt >= 2) {
          map.fitBounds(bounds, { top: 36, right: 36, bottom: 36, left: 36 });
        } else if (validStops.length === 0 && plottedSavedCnt === 1) {
          const onlyPos = Array.from(container._savedPlaceLatLngMap.values())[0];
          if (onlyPos) { map.setCenter(onlyPos); map.setZoom(14); }
        }
      } catch (err) {
        if (mapEl) {
          mapEl.innerHTML = `<div class="sb-route-placeholder"><div style="color:#dc2626; font-weight:700;">⚠️ ${esc(err?.message || '지도를 불러오지 못했습니다.')}</div><div class="sb-muted-sm" style="margin-top:6px;">네이버 클라우드 콘솔의 Web 서비스 URL에 현재 사이트 주소가 등록되어 있는지 확인해 주세요.</div></div>`;
        }
        if (summaryEl) summaryEl.textContent = '';
      }
    })();
  }

  let lastMountedContainer = null;
  let lastMountedOpts = {};

  function triggerResize(container) {
    if (container?._naverMapInstance && global.naver?.maps?.Event) {
      global.naver.maps.Event.trigger(container._naverMapInstance, 'resize');
    }
  }

  function refreshMounted() {
    if (lastMountedContainer && document.body.contains(lastMountedContainer)) {
      renderRouteWidget(lastMountedContainer, lastMountedOpts);
      return true;
    }
    return false;
  }

  function setManualStops(stops, { replace = true } = {}) {
    const cleanList = (Array.isArray(stops) ? stops : [])
      .map((s, idx) => ({
        id: s.id || `mstop_ai_${Date.now()}_${idx}`,
        time: String(s.time || '').trim(),
        title: String(s.title || s.name || s.address || '경유지').trim(),
        address: String(s.address || s.location || '').trim()
      }))
      .filter((s) => s.address);
    const next = replace ? cleanList : [...loadManualStops(), ...cleanList];
    saveManualStops(next);
    refreshMounted();
    return next;
  }

  function addManualStop(stop) {
    return setManualStops([stop], { replace: false });
  }

  const _origRenderRouteWidget = renderRouteWidget;
  function renderRouteWidgetTracked(container, opts = {}) {
    lastMountedContainer = container;
    lastMountedOpts = opts || {};
    return _origRenderRouteWidget(container, opts);
  }

  function haversineDistanceM(a, b) {
    const R = 6371000;
    const toRad = (deg) => (deg * Math.PI) / 180;
    const dLat = toRad((b.lat || 0) - (a.lat || 0));
    const dLng = toRad((b.lng || 0) - (a.lng || 0));
    const lat1 = toRad(a.lat || 0);
    const lat2 = toRad(b.lat || 0);
    const h = Math.sin(dLat / 2) ** 2 + Math.cos(lat1) * Math.cos(lat2) * Math.sin(dLng / 2) ** 2;
    return 2 * R * Math.asin(Math.min(1, Math.sqrt(h)));
  }

  async function estimateRouteLeg({ origin = '', dest = '', mode = 'transit' } = {}) {
    const cfg = loadCfg();
    const safeMode = ['car', 'transit', 'walk'].includes(mode) ? mode : 'transit';
    const resolveGeo = async (txt) => {
      const clean = String(txt || '').trim();
      if (!clean) return null;
      if (/^(현재\s*위치|내\s*위치|my\s*location)$/i.test(clean)) {
        const gps = await getCachedOrLiveGps().catch(() => null);
        return gps ? { lat: gps.lat, lng: gps.lng, roadAddress: '현재 위치' } : null;
      }
      return await geocodeAddress(clean, cfg);
    };

    const [origGeo, destGeo] = await Promise.all([resolveGeo(origin), resolveGeo(dest)]);
    if (!origGeo || !destGeo) {
      return {
        ok: false,
        reason: !origGeo && !destGeo
          ? '출발지·도착지 좌표를 찾지 못했습니다. (로컬 오프라인이거나 주소 확인 필요)'
          : (!origGeo ? `출발지("${origin}") 좌표를 찾지 못했습니다.` : `도착지("${dest}") 좌표를 찾지 못했습니다.`),
        naverUrl: buildNaverDirectionsUrl({ title: origin, address: origin, geo: origGeo }, { title: dest, address: dest, geo: destGeo }, safeMode)
      };
    }

    const naverUrl = buildNaverDirectionsUrl(
      { title: origin, address: origGeo.roadAddress || origin, geo: origGeo },
      { title: dest, address: destGeo.roadAddress || dest, geo: destGeo },
      safeMode
    );

    // 1) 네이버 Directions 프록시(설정된 경우) 우선
    let carMs = 0;
    let distanceM = 0;
    let source = 'estimate';
    const dirA = await fetchDirectionsModeA([origGeo, destGeo], cfg);
    if (dirA && dirA.durationMs > 0) {
      carMs = dirA.durationMs;
      distanceM = dirA.distanceM || haversineDistanceM(origGeo, destGeo) * 1.28;
      source = 'naver';
    } else {
      // 2) OSRM 공개 경로 API 폴백
      try {
        const osrmUrl = `https://router.project-osrm.org/route/v1/driving/${origGeo.lng},${origGeo.lat};${destGeo.lng},${destGeo.lat}?overview=false`;
        const resp = await fetch(osrmUrl);
        if (resp.ok) {
          const data = await resp.json();
          const r0 = data?.routes?.[0];
          if (r0 && r0.duration > 0) {
            carMs = Number(r0.duration) * 1000;
            distanceM = Number(r0.distance || 0);
            source = 'osrm';
          }
        }
      } catch (_) {}
    }

    // 3) 직선거리 기반 도로 보정 폴백
    if (!distanceM || distanceM <= 0) {
      distanceM = Math.max(100, Math.round(haversineDistanceM(origGeo, destGeo) * 1.32));
    }
    if (!carMs || carMs <= 0) {
      // 도심 평균 32km/h 기준
      carMs = Math.max(180000, Math.round((distanceM / 1000 / 32) * 3600000));
    }

    let finalMs = carMs;
    if (safeMode === 'walk') {
      // 도보 4.5 km/h (75 m/분)
      finalMs = Math.max(60000, Math.round((distanceM / 75) * 60000));
    } else if (safeMode === 'transit') {
      // 대중교통: 자동차 시간 * 1.25 + 승하차/환승 8분
      finalMs = Math.max(300000, Math.round(carMs * 1.25) + 8 * 60000);
    }

    const durationMins = Math.max(1, Math.round(finalMs / 60000));
    return {
      ok: true,
      durationMins,
      distanceM: Math.round(distanceM),
      distanceText: formatDistance(distanceM),
      mode: safeMode,
      source,
      naverUrl
    };
  }

  global.BrainRouteWidget = {
    renderRouteWidget: renderRouteWidgetTracked,
    triggerResize,
    refreshMounted,
    loadCfg,
    saveCfg,
    getManualStops: loadManualStops,
    setManualStops,
    addManualStop,
    extractLocationFromDoc,
    getCachedOrLiveGps,
    getLastCachedGps,
    estimateRouteLeg
  };
})(window);
