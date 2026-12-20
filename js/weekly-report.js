/* ==========================================================================
   Second Brain OS — 주간회의 리포트 (B안: 프로젝트 스윔레인 보드)
   - Tab 1: 📊 주간 스윔레인 (12컬럼 프로젝트 가로 레인 · Done/Next · 참고자료 서랍 · 발표 모드 · 주간 확정)
   - Tab 2: 📋 데이터 시트 (확장 컬럼 · Shift 다중 정렬 · 그룹핑 · 인라인 ⭐/회의 편집 · 컬럼 프리셋)
   - Tab 3: 🏆 성과 아카이브 (분기/반기/연간 누적 KPI · 역량 분포 차트 · 스냅샷 타임라인 · STAR/인쇄 리포트)
   ========================================================================== */
(function (global) {
  'use strict';

  function esc(s) {
    return String(s ?? '')
      .replace(/&/g, '&amp;')
      .replace(/</g, '&lt;')
      .replace(/>/g, '&gt;')
      .replace(/"/g, '&quot;')
      .replace(/'/g, '&#39;');
  }

  function toYmd(d) {
    return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`;
  }

  function parseYmd(ymd) {
    const m = String(ymd || '').match(/^(\d{4})-(\d{2})-(\d{2})$/);
    if (!m) return null;
    return new Date(Number(m[1]), Number(m[2]) - 1, Number(m[3]));
  }

  function addDays(d, delta) {
    return new Date(d.getFullYear(), d.getMonth(), d.getDate() + delta);
  }

  function tsToYmd(ts) {
    if (!ts) return '';
    if (typeof ts === 'string' && /^\d{4}-\d{2}-\d{2}/.test(ts)) return ts.slice(0, 10);
    const d = new Date(Number(ts));
    if (Number.isNaN(d.getTime())) return '';
    return toYmd(d);
  }

  function tsToYmdHm(ts) {
    if (!ts) return '-';
    const d = new Date(Number(ts));
    if (Number.isNaN(d.getTime())) return '-';
    const hh = String(d.getHours()).padStart(2, '0');
    const mm = String(d.getMinutes()).padStart(2, '0');
    return `${toYmd(d)} ${hh}:${mm}`;
  }

  function shortMd(ymd) {
    const m = String(ymd || '').match(/^\d{4}-(\d{2})-(\d{2})$/);
    if (!m) return ymd || '';
    return `${Number(m[1])}/${Number(m[2])}`;
  }

  function getMondayOfWeek(d = new Date()) {
    const copy = new Date(d.getFullYear(), d.getMonth(), d.getDate());
    const day = copy.getDay();
    const diff = day === 0 ? -6 : 1 - day;
    copy.setDate(copy.getDate() + diff);
    return copy;
  }

  // 기본 주차(보고 대상 완료 주간 월요일): 일요일이면 이번 주(월~일)가 곧 내일 월요회의 보고 주간, 월~토면 직전 주(월~일)가 지난주 완료 + 이번주 예정
  function getDefaultReportDoneMonday(today = new Date()) {
    const copy = new Date(today.getFullYear(), today.getMonth(), today.getDate());
    if (copy.getDay() === 0) {
      return getMondayOfWeek(copy);
    }
    return addDays(getMondayOfWeek(copy), -7);
  }

  function getIsoWeekKey(dateObj) {
    const d = new Date(Date.UTC(dateObj.getFullYear(), dateObj.getMonth(), dateObj.getDate()));
    const dayNum = d.getUTCDay() || 7;
    d.setUTCDate(d.getUTCDate() + 4 - dayNum);
    const yearStart = new Date(Date.UTC(d.getUTCFullYear(), 0, 1));
    const weekNo = Math.ceil((((d - yearStart) / 86400000) + 1) / 7);
    return `${d.getUTCFullYear()}-W${String(weekNo).padStart(2, '0')}`;
  }

  function formatWeekBadgeLabel(doneMon) {
    const refMon = addDays(doneMon, 7); // 이번주 (기준주)
    const thu = addDays(refMon, 3);
    const month = thu.getMonth() + 1;
    const year = thu.getFullYear();
    const firstOfMonth = new Date(year, thu.getMonth(), 1);
    const weekOfMonth = Math.ceil((thu.getDate() + ((firstOfMonth.getDay() + 6) % 7)) / 7);
    return `${year}년 ${month}월 ${weekOfMonth}주차 (기준주)`;
  }

  function diffDaysYmd(fromYmd, toYmdStr) {
    const a = parseYmd(fromYmd);
    const b = parseYmd(toYmdStr);
    if (!a || !b) return null;
    return Math.round((b.getTime() - a.getTime()) / 86400000);
  }

  function hexToRgba(hex, alpha) {
    const clean = String(hex || '').replace('#', '').trim();
    if (!/^[0-9a-f]{3}([0-9a-f]{3})?$/i.test(clean)) return `rgba(99, 102, 241, ${alpha})`;
    const full = clean.length === 3 ? clean.split('').map((c) => c + c).join('') : clean;
    const n = parseInt(full, 16);
    const r = (n >> 16) & 255;
    const g = (n >> 8) & 255;
    const b = n & 255;
    return `rgba(${r}, ${g}, ${b}, ${alpha})`;
  }

  function highlightText(rawText, query) {
    const safe = esc(rawText || '');
    const q = String(query || '').trim();
    if (!q) return safe;
    const escapedQ = q.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
    try {
      return safe.replace(new RegExp(`(${escapedQ})`, 'gi'), '<mark class="wr-hl">$1</mark>');
    } catch (_) {
      return safe;
    }
  }

  const COMPETENCY_PRESETS = ['#문제해결', '#기획력', '#기술역량', '#분석력', '#협업', '#리더십', '#효율화', '#품질개선'];
  const IMPACT_RANK = { S: 4, A: 3, B: 2, C: 1, '': 0 };
  const DIFF_RANK = { hard: 3, medium: 2, easy: 1, '': 0 };

  const COLUMNS_DEF = [
    { key: 'highlight', label: '⭐', defaultOn: true, sortable: true },
    { key: 'meeting', label: '회의', defaultOn: true, sortable: true },
    { key: 'title', label: '제목', defaultOn: true, sortable: true },
    { key: 'role', label: '유형', defaultOn: true, sortable: true },
    { key: 'project', label: '프로젝트', defaultOn: true, sortable: true },
    { key: 'status', label: '상태 / 완료일', defaultOn: true, sortable: true },
    { key: 'impact', label: '임팩트 · 역할', defaultOn: true, sortable: true },
    { key: 'quantMetric', label: '정량 성과', defaultOn: true, sortable: true },
    { key: 'period', label: '기간', defaultOn: true, sortable: true },
    { key: 'flags', label: '핵심 · 긴급', defaultOn: true, sortable: true },
    { key: 'refs', label: '산출물(R)', defaultOn: true, sortable: true },
    { key: 'competency', label: '역량 태그', defaultOn: false, sortable: true },
    { key: 'difficulty', label: '난이도', defaultOn: false, sortable: true },
    { key: 'duration', label: '소요 기간', defaultOn: false, sortable: true },
    { key: 'createdTime', label: '생성 시각', defaultOn: false, sortable: true },
    { key: 'nextAction', label: '다음 행동', defaultOn: false, sortable: true },
    { key: 'energy', label: '에너지', defaultOn: false, sortable: true },
    { key: 'reqs', label: '연결 요구사항', defaultOn: false, sortable: true },
    { key: 'citations', label: '인용수', defaultOn: false, sortable: true },
    { key: 'tags', label: '태그', defaultOn: false, sortable: true },
    { key: 'summary', label: '요약', defaultOn: false, sortable: true }
  ];

  const COL_PRESETS = {
    meeting: ['highlight', 'meeting', 'title', 'role', 'project', 'status', 'quantMetric', 'period', 'flags', 'refs'],
    performance: ['highlight', 'title', 'project', 'status', 'impact', 'quantMetric', 'competency', 'refs', 'reqs'],
    all: COLUMNS_DEF.map((c) => c.key)
  };

  const COLS_PREF_KEY = 'brainOS_weekly_report_cols_v2';

  function loadSelectedCols() {
    const def = new Set(COLUMNS_DEF.filter((c) => c.defaultOn).map((c) => c.key));
    try {
      const raw = localStorage.getItem(COLS_PREF_KEY);
      if (raw) {
        const arr = JSON.parse(raw);
        if (Array.isArray(arr) && arr.length > 0) return new Set(arr);
      }
    } catch (_) {}
    return def;
  }

  function saveSelectedCols(set) {
    try { localStorage.setItem(COLS_PREF_KEY, JSON.stringify(Array.from(set))); } catch (_) {}
  }

  function roleLabel(role) {
    if (role === 'T') return '할일';
    if (role === 'M') return '마일스톤';
    if (role === 'R') return '산출물';
    if (role === 'S') return '자료';
    return '기타';
  }

  function diffLabel(diff) {
    if (diff === 'easy') return '하';
    if (diff === 'hard') return '상';
    if (diff === 'medium') return '중';
    return '';
  }

  function compareWithEmptyLast(valA, valB, asc, type = 'string') {
    const emptyA = valA === null || valA === undefined || valA === '' || valA === '-' || Number.isNaN(valA);
    const emptyB = valB === null || valB === undefined || valB === '' || valB === '-' || Number.isNaN(valB);
    if (emptyA && emptyB) return 0;
    if (emptyA) return 1; // Always push empty to bottom
    if (emptyB) return -1;
    let cmp = 0;
    if (type === 'number') {
      cmp = Number(valA) - Number(valB);
    } else {
      cmp = String(valA).localeCompare(String(valB), 'ko');
    }
    return asc ? cmp : -cmp;
  }

  function mountWeeklyReportApp(container, hooks = {}) {
    if (!container) return { refresh: () => {}, destroy: () => {} };
    const Store = global.BrainStore;
    const today = new Date();
    const todayYmd = toYmd(today);

    // ---- View State ----
    let activeTab = 'swimlane'; // 'swimlane' | 'sheet' | 'archive'
    let doneMon = getDefaultReportDoneMonday(today);
    let viewLiveWhenConfirmed = false;
    let presentationMode = false;
    let prevWindowMaxBeforePres = false;

    // ---- Search, Filter & 2-Level Sort State ----
    let searchQuery = '';
    let searchDebounceTimer = null;
    let selectedProjectIds = new Set(); // empty = all projects
    let projDropdownOpen = false;
    let projDropdownQuery = '';
    const roleFilter = new Set(['T', 'M', 'R']); // default hides 'S' (자료)
    let hideDocs = true;
    let quickFilter = 'all'; // 'all' | 'meeting' | 'highlights' | 'deliverables' | 'delayed'
    let showEmptyLanes = false;
    const collapsedLanes = new Set();
    let laneSort = 'default'; // 'default' | 'delayed' | 'doneDesc' | 'progressDesc' | 'progressAsc' | 'nameAsc'
    let cardSort1 = 'priority'; // 'priority' | 'impact' | 'date' | 'difficulty' | 'duration' | 'deliverables' | 'title'
    let cardSort1Asc = false;
    let cardSort2 = 'impact';
    let cardSort2Asc = false;
    let exportMenuOpen = false;

    // ---- Data Sheet State ----
    const selectedCols = loadSelectedCols();
    let sheetSorts = [{ key: 'status', asc: false }]; // Shift+click multi-sort
    let sheetGroupBy = 'none'; // 'none' | 'project' | 'status'
    let sheetColsOpen = false;

    // ---- Archive Tab State ----
    let archiveYear = today.getFullYear();
    let archivePreset = '3m'; // '3m' | 'q1' | 'q2' | 'q3' | 'q4' | 'h1' | 'h2' | 'year' | 'custom'
    let archiveStartYmd = toYmd(addDays(today, -90));
    let archiveEndYmd = todayYmd;
    let archiveCompetencyFilter = '';
    let archiveViewSnapshotKey = '';

    // ---- Modal, Context Menu, Drag & Drop, Undo Toast & Grace State ----
    let modalDocId = null;
    let ctxMenuEl = null;
    let ctxMenuDocId = null;
    let draggedCardId = null;
    let draggedFromBucket = null;
    let draggedFromLaneId = null;
    let actionToastTimer = null;
    let pendingFlashCardId = null;
    const filterGraceTimers = new Map(); // docId -> timeoutId
    let lastRenderedLiveData = null;

    // ---- Helpers: Store & L1 Colors ----
    function getHighlightMeta(doc) {
      if (Store?.getHighlightMeta) return Store.getHighlightMeta(doc);
      const raw = doc?.highlightMeta || {};
      return {
        isKeyHighlight: Boolean(raw.isKeyHighlight),
        includeInMeeting: raw.includeInMeeting !== undefined ? Boolean(raw.includeInMeeting) : true,
        impactLevel: raw.impactLevel || '',
        roleType: raw.roleType || '',
        quantMetric: String(raw.quantMetric || '').trim(),
        competencyTags: Array.isArray(raw.competencyTags) ? raw.competencyTags : [],
        starNote: String(raw.starNote || '').trim(),
        starS: String(raw.starS || '').trim(),
        starT: String(raw.starT || '').trim(),
        starA: String(raw.starA || '').trim(),
        starR: String(raw.starR || '').trim()
      };
    }

    function getProjectOrderingAndColors() {
      const allProjs = Store ? Store.getParaEntities('project', { onlyActive: false }) : [];
      const eng = global.BrainViewEngine;
      const ordered = eng?.buildOrderedProjects
        ? eng.buildOrderedProjects(allProjs)
        : { out: allProjs.map((p) => ({ proj: p, level: 1 })), map: new Map(allProjs.map((p) => [p.id, p])), childrenMap: new Map([['__ROOT__', allProjs]]) };
      const roots = ordered.childrenMap.get('__ROOT__') || [];
      const l1ColorMap = new Map();
      const l1OrderMap = new Map();
      roots.forEach((r, idx) => {
        const col = eng?.getL1ProjectColor ? eng.getL1ProjectColor(r, idx) : (r.color || '#6366f1');
        l1ColorMap.set(r.id, col);
        l1OrderMap.set(r.id, idx);
      });
      const projOrderMap = new Map();
      const projMetaMap = new Map();
      ordered.out.forEach(({ proj }, idx) => {
        projOrderMap.set(proj.id, idx);
        const l1 = eng?.getL1ProjectForProject ? (eng.getL1ProjectForProject(proj, ordered.map) || proj) : proj;
        const color = l1ColorMap.get(l1.id) || proj.color || '#6366f1';
        projMetaMap.set(proj.id, {
          proj,
          l1,
          l1Id: l1.id,
          l1Name: l1.name,
          color,
          bg: hexToRgba(color, 0.08),
          border: hexToRgba(color, 0.25),
          order: idx,
          l1Order: l1OrderMap.has(l1.id) ? l1OrderMap.get(l1.id) : 9999,
          code: Store?.getParaCode ? Store.getParaCode(proj) : ''
        });
      });
      return { allProjs, ordered: ordered.out.map((x) => x.proj), projMetaMap, projOrderMap };
    }

    function getAllVisibleDocs() {
      if (!Store) return [];
      return Store.collectAllNodes(Store.state.fileSystem).filter(
        (n) => n && n.type === 'doc' && (typeof hooks.isItemVisible === 'function' ? hooks.isItemVisible(n) : true)
      );
    }

    function getLinkedDeliverablesForDoc(doc) {
      if (!Store || !doc) return [];
      const seen = new Set();
      const out = [];
      const pushIfR = (d) => {
        if (!d || d.type !== 'doc' || d.id === doc.id || seen.has(d.id)) return;
        if (typeof hooks.isItemVisible === 'function' && !hooks.isItemVisible(d)) return;
        if (Store.getCardRole(d) === 'R') {
          seen.add(d.id);
          out.push(d);
        }
      };
      if (typeof Store.getSubCards === 'function') {
        (Store.getSubCards(doc.id, hooks.isItemVisible) || []).forEach(pushIfR);
      }
      if (typeof Store.getTaskReferencedDocs === 'function') {
        (Store.getTaskReferencedDocs(doc.id, hooks.isItemVisible) || []).forEach(pushIfR);
      }
      return out;
    }

    function getLinkedReqTitles(doc, proj) {
      if (!Store || !doc || typeof Store.getCardLinkedRequirementIds !== 'function') return [];
      const reqIds = Store.getCardLinkedRequirementIds(doc) || [];
      if (!reqIds.length || !proj || !Array.isArray(proj.requirements)) return [];
      return reqIds.map((rid) => proj.requirements.find((r) => r.id === rid)?.title || '').filter(Boolean);
    }

    function getWeekRanges() {
      const doneStart = toYmd(doneMon);
      const doneEnd = toYmd(addDays(doneMon, 6)); // 지난주 월~일
      const doneFri = toYmd(addDays(doneMon, 4));
      const inProgStart = toYmd(addDays(doneMon, 7));
      const inProgEnd = toYmd(addDays(doneMon, 13)); // 이번주 월~일
      const inProgFri = toYmd(addDays(doneMon, 11));
      const upStart = toYmd(addDays(doneMon, 14));
      const upEnd = toYmd(addDays(doneMon, 20)); // 다음주 월~일
      const upMon = upStart;
      const upWed = toYmd(addDays(doneMon, 16));
      const weekKey = getIsoWeekKey(doneMon);
      const label = formatWeekBadgeLabel(doneMon);
      return {
        doneStart,
        doneEnd,
        doneFri,
        inProgStart,
        inProgEnd,
        inProgFri,
        upStart,
        upEnd,
        upMon,
        upWed,
        // backward-compatible aliases
        nextStart: inProgStart,
        nextEnd: upEnd,
        weekKey,
        label
      };
    }

    function buildDocRecord(doc, projMetaMap) {
      const role = Store.getCardRole(doc);
      const rels = Store.getRelationsForNode ? Store.getRelationsForNode(doc.id) : { projects: [] };
      const linkedProj = (rels.projects || []).find((x) => x?.node?.type === 'para-entity')?.node || null;
      const pMeta = linkedProj ? projMetaMap.get(linkedProj.id) : null;
      const hm = getHighlightMeta(doc);
      const cleanTitle = String(doc.name || '').replace(/\.md$/i, '').trim() || '(제목 없음)';
      const compYmd = tsToYmd(doc.completedAt);
      const updYmd = tsToYmd(doc.updatedAt || doc.createdAt);
      const sYmd = String(doc.startDate || '').slice(0, 10);
      const eYmd = String(doc.endDate || '').slice(0, 10);
      const deliverables = getLinkedDeliverablesForDoc(doc);
      const reqTitles = getLinkedReqTitles(doc, linkedProj);
      const tags = Store.getCardTags ? Store.getCardTags(doc) : [];
      const citations = (role === 'R' || role === 'S') && Store.getDeliverableCitationCount ? Store.getDeliverableCitationCount(doc.id) : 0;
      const openNas = (Array.isArray(doc.nextActions) ? doc.nextActions : []).filter((a) => String(a?.text || '').trim());
      const durationDays = (sYmd && eYmd && sYmd <= eYmd) ? (diffDaysYmd(sYmd, eYmd) + 1) : null;

      // Delayed check: not completed & (endDate < todayYmd OR status === 'blocked')
      const targetYmd = eYmd || sYmd || '';
      const isDelayed = !doc.completed && (role === 'T' || role === 'M') && (
        doc.status === 'blocked' || Boolean(targetYmd && targetYmd < todayYmd)
      );
      const delayReason = isDelayed
        ? (String(doc.blockedReason || '').trim() || (targetYmd && targetYmd < todayYmd ? `마감 초과 (${shortMd(targetYmd)})` : '진행 보류'))
        : '';

      // Priority rank: 핵심(4) > 긴급(3) > 마일스톤(2) > 일반(1)
      let priorityRank = 1;
      let priorityLabel = '일반';
      if (doc.isTodayCore || doc.isImportant) { priorityRank = 4; priorityLabel = '핵심'; }
      else if (doc.isUrgent) { priorityRank = 3; priorityLabel = '긴급'; }
      else if (role === 'M') { priorityRank = 2; priorityLabel = '마일스톤'; }

      const effDate = doc.completed
        ? (compYmd || eYmd || updYmd)
        : (targetYmd || updYmd);

      const searchHay = [
        cleanTitle,
        String(doc.summary || '').slice(0, 600),
        linkedProj?.name || '',
        pMeta?.code || '',
        tags.join(' '),
        hm.competencyTags.join(' '),
        hm.quantMetric,
        hm.starNote,
        hm.starS,
        hm.starT,
        hm.starA,
        hm.starR,
        reqTitles.join(' '),
        delayReason
      ].join(' ').toLowerCase();

      return {
        id: doc.id,
        doc,
        role,
        proj: linkedProj,
        projId: linkedProj?.id || '__inbox__',
        pMeta,
        hm,
        title: cleanTitle,
        compYmd,
        updYmd,
        sYmd,
        eYmd,
        targetYmd,
        effDate,
        isDelayed,
        delayReason,
        priorityRank,
        priorityLabel,
        deliverables,
        deliverableCount: deliverables.length,
        reqTitles,
        tags,
        citations,
        openNas,
        durationDays,
        searchHay
      };
    }

    function matchesCommonFilters(rec, { ignoreRoleS = false } = {}) {
      if (rec.role === 'N' || rec.role === 'L' || rec.role === 'A') return false;
      if (!ignoreRoleS) {
        if (hideDocs && rec.role === 'S') return false;
        if (!roleFilter.has(rec.role)) return false;
      }
      if (selectedProjectIds.size > 0 && !selectedProjectIds.has(rec.projId)) return false;
      const q = searchQuery.trim().toLowerCase();
      if (q && !rec.searchHay.includes(q)) return false;
      if (!ignoreRoleS) {
        if (quickFilter === 'meeting') {
          if (!(rec.hm.includeInMeeting || rec.doc.isTodayCore || rec.role === 'M')) return false;
        } else if (quickFilter === 'highlights') {
          if (!rec.hm.isKeyHighlight) return false;
        } else if (quickFilter === 'deliverables') {
          if (!(rec.role === 'R' || rec.deliverableCount > 0)) return false;
        } else if (quickFilter === 'delayed') {
          if (!rec.isDelayed) return false;
        }
      }
      return true;
    }

    function getCardSortValue(rec, field) {
      if (field === 'priority') return { val: rec.priorityRank, type: 'number' };
      if (field === 'impact') return { val: IMPACT_RANK[rec.hm.impactLevel] || null, type: 'number' };
      if (field === 'date') return { val: rec.effDate || null, type: 'string' };
      if (field === 'difficulty') return { val: DIFF_RANK[rec.doc.difficulty || ''] || null, type: 'number' };
      if (field === 'duration') return { val: rec.durationDays, type: 'number' };
      if (field === 'deliverables') return { val: rec.deliverableCount > 0 ? rec.deliverableCount : null, type: 'number' };
      return { val: rec.title, type: 'string' };
    }

    function sortCards(cards) {
      const criteria = [
        { field: cardSort1, asc: cardSort1Asc },
        { field: cardSort2, asc: cardSort2Asc },
        { field: 'date', asc: false }
      ];
      return [...cards].sort((a, b) => {
        for (const c of criteria) {
          const av = getCardSortValue(a, c.field);
          const bv = getCardSortValue(b, c.field);
          const diff = compareWithEmptyLast(av.val, bv.val, c.asc, av.type);
          if (diff !== 0) return diff;
        }
        return a.title.localeCompare(b.title, 'ko');
      });
    }

    function buildLiveWeekData() {
      const {
        doneStart, doneEnd,
        inProgStart, inProgEnd,
        upStart, upEnd,
        weekKey, label
      } = getWeekRanges();
      const { ordered, projMetaMap } = getProjectOrderingAndColors();
      const allDocs = getAllVisibleDocs();
      const records = allDocs.map((d) => buildDocRecord(d, projMetaMap));

      const inRange = (ymd, s, e) => Boolean(ymd && ymd >= s && ymd <= e);
      const overlaps = (s1, e1, s2, e2) => Boolean(s1 && e1 && s1 <= e2 && e1 >= s2);

      const doneItems = [];
      const inProgressItems = [];
      const upcomingItems = [];
      const refDocs = [];
      const seenDone = new Set();
      const seenInProg = new Set();
      const seenUpcoming = new Set();

      records.forEach((rec) => {
        if (rec.role === 'N' || rec.role === 'L' || rec.role === 'A') return;

        // Reference docs ('S') always go to the collapsible reference drawer when hideDocs is ON
        if (rec.role === 'S') {
          const inWindow = inRange(rec.updYmd, doneStart, upEnd)
            || inRange(rec.sYmd, doneStart, upEnd)
            || inRange(rec.eYmd, doneStart, upEnd);
          if (inWindow && matchesCommonFilters(rec, { ignoreRoleS: true })) {
            refDocs.push(rec);
          }
          if (hideDocs || !roleFilter.has('S')) return;
        }

        if (!matchesCommonFilters(rec)) return;

        if (rec.role === 'R') {
          if (inRange(rec.compYmd || rec.updYmd, doneStart, doneEnd) || inRange(rec.eYmd, doneStart, doneEnd)) {
            if (!seenDone.has(rec.id)) { seenDone.add(rec.id); doneItems.push(rec); }
          } else if (inRange(rec.sYmd, inProgStart, inProgEnd) || inRange(rec.eYmd, inProgStart, inProgEnd) || inRange(rec.updYmd, inProgStart, inProgEnd)) {
            if (!seenInProg.has(rec.id)) { seenInProg.add(rec.id); inProgressItems.push(rec); }
          } else if (inRange(rec.sYmd, upStart, upEnd) || inRange(rec.eYmd, upStart, upEnd)) {
            if (!seenUpcoming.has(rec.id)) { seenUpcoming.add(rec.id); upcomingItems.push(rec); }
          }
          return;
        }

        if (rec.role === 'S') {
          if (inRange(rec.updYmd, doneStart, doneEnd)) {
            if (!seenDone.has(rec.id)) { seenDone.add(rec.id); doneItems.push(rec); }
          } else if (inRange(rec.sYmd || rec.eYmd || rec.updYmd, inProgStart, inProgEnd)) {
            if (!seenInProg.has(rec.id)) { seenInProg.add(rec.id); inProgressItems.push(rec); }
          } else if (inRange(rec.sYmd || rec.eYmd || rec.updYmd, upStart, upEnd)) {
            if (!seenUpcoming.has(rec.id)) { seenUpcoming.add(rec.id); upcomingItems.push(rec); }
          }
          return;
        }

        // Tasks (T) & Milestones (M)
        if (rec.doc.completed) {
          const cDate = rec.compYmd || rec.eYmd || rec.updYmd;
          if (inRange(cDate, doneStart, doneEnd)) {
            if (!seenDone.has(rec.id)) { seenDone.add(rec.id); doneItems.push(rec); }
          }
          return;
        }

        const docStatus = Store?.getDocStatus ? Store.getDocStatus(rec.doc) : (rec.doc.status || 'todo');
        const inThisWeek = inRange(rec.sYmd, inProgStart, inProgEnd)
          || inRange(rec.eYmd, inProgStart, inProgEnd)
          || overlaps(rec.sYmd, rec.eYmd, inProgStart, inProgEnd)
          || rec.isDelayed
          || (docStatus === 'doing' && (!rec.targetYmd || rec.targetYmd <= inProgEnd));

        if (inThisWeek) {
          if (!seenInProg.has(rec.id)) { seenInProg.add(rec.id); inProgressItems.push(rec); }
          return;
        }

        const inNextWeek = inRange(rec.sYmd, upStart, upEnd)
          || inRange(rec.eYmd, upStart, upEnd)
          || overlaps(rec.sYmd, rec.eYmd, upStart, upEnd);

        if (inNextWeek) {
          if (!seenUpcoming.has(rec.id)) { seenUpcoming.add(rec.id); upcomingItems.push(rec); }
        }
      });

      // Group into project lanes
      const laneMap = new Map();
      const ensureLane = (projId) => {
        if (laneMap.has(projId)) return laneMap.get(projId);
        if (projId === '__inbox__') {
          const inboxLane = {
            id: '__inbox__',
            name: '미분류 (수신함)',
            code: 'INBOX',
            color: '#64748b',
            bg: 'rgba(100, 116, 139, 0.08)',
            border: 'rgba(100, 116, 139, 0.22)',
            progress: null,
            order: 999999,
            isInbox: true,
            done: [],
            inProgress: [],
            upcoming: []
          };
          laneMap.set(projId, inboxLane);
          return inboxLane;
        }
        const meta = projMetaMap.get(projId);
        const proj = meta?.proj;
        const lane = {
          id: projId,
          name: proj?.name || '프로젝트',
          code: meta?.code || '',
          color: meta?.color || '#6366f1',
          bg: meta?.bg || 'rgba(99, 102, 241, 0.08)',
          border: meta?.border || 'rgba(99, 102, 241, 0.25)',
          progress: Number.isFinite(Number(proj?.progress)) ? Number(proj.progress) : 0,
          order: meta?.order ?? 9999,
          isInbox: false,
          proj,
          done: [],
          inProgress: [],
          upcoming: []
        };
        laneMap.set(projId, lane);
        return lane;
      };

      if (showEmptyLanes) {
        ordered.forEach((p) => {
          if (p.archived) return;
          if (selectedProjectIds.size > 0 && !selectedProjectIds.has(p.id)) return;
          ensureLane(p.id);
        });
      }

      doneItems.forEach((rec) => ensureLane(rec.projId).done.push(rec));
      inProgressItems.forEach((rec) => ensureLane(rec.projId).inProgress.push(rec));
      upcomingItems.forEach((rec) => ensureLane(rec.projId).upcoming.push(rec));

      let lanes = Array.from(laneMap.values()).filter(
        (ln) => showEmptyLanes || ln.done.length > 0 || ln.inProgress.length > 0 || ln.upcoming.length > 0
      );
      lanes.forEach((ln) => {
        ln.done = sortCards(ln.done);
        ln.inProgress = sortCards(ln.inProgress);
        ln.upcoming = sortCards(ln.upcoming);
        ln.delayedCount = ln.inProgress.filter((x) => x.isDelayed).length;
        ln.highlightCount = [...ln.done, ...ln.inProgress, ...ln.upcoming].filter((x) => x.hm.isKeyHighlight).length;
      });

      // Level-1 Lane Sort (keep Inbox at bottom)
      lanes.sort((a, b) => {
        if (a.isInbox !== b.isInbox) return a.isInbox ? 1 : -1;
        if (laneSort === 'delayed') {
          if (b.delayedCount !== a.delayedCount) return b.delayedCount - a.delayedCount;
          return a.order - b.order;
        }
        if (laneSort === 'doneDesc') {
          if (b.done.length !== a.done.length) return b.done.length - a.done.length;
          return a.order - b.order;
        }
        if (laneSort === 'progressDesc') {
          return (b.progress ?? -1) - (a.progress ?? -1) || (a.order - b.order);
        }
        if (laneSort === 'progressAsc') {
          return (a.progress ?? 999) - (b.progress ?? 999) || (a.order - b.order);
        }
        if (laneSort === 'nameAsc') {
          return a.name.localeCompare(b.name, 'ko');
        }
        return a.order - b.order;
      });

      const doneCount = doneItems.length;
      const inProgCount = inProgressItems.length;
      const upCount = upcomingItems.length;
      const allItems = [...doneItems, ...inProgressItems, ...upcomingItems];
      const activeTotal = doneCount + inProgCount;
      const rate = activeTotal > 0 ? Math.round((doneCount / activeTotal) * 100) : 0;
      const milestones = allItems.filter((x) => x.role === 'M').length;
      const delayed = inProgressItems.filter((x) => x.isDelayed).length;
      const highlights = allItems.filter((x) => x.hm.isKeyHighlight).length;

      refDocs.sort((a, b) => String(b.updYmd || '').localeCompare(String(a.updYmd || '')));

      return {
        weekKey,
        label,
        ranges: {
          done: [doneStart, doneEnd],
          inProgress: [inProgStart, inProgEnd],
          upcoming: [upStart, upEnd]
        },
        doneRange: [doneStart, doneEnd],
        inProgressRange: [inProgStart, inProgEnd],
        upcomingRange: [upStart, upEnd],
        nextRange: [inProgStart, upEnd],
        lanes,
        doneItems,
        inProgressItems,
        upcomingItems,
        allItems,
        refDocs,
        kpis: {
          rate,
          done: doneCount,
          inProgress: inProgCount,
          upcoming: upCount,
          next: inProgCount + upCount,
          milestones,
          delayed,
          highlights
        }
      };
    }

    function snapshotCardSerialize(rec) {
      return {
        id: rec.id,
        title: rec.title,
        role: rec.role,
        priorityLabel: rec.priorityLabel,
        priorityRank: rec.priorityRank,
        compYmd: rec.compYmd,
        targetYmd: rec.targetYmd,
        effDate: rec.effDate,
        isDelayed: rec.isDelayed,
        delayReason: rec.delayReason,
        deliverableCount: rec.deliverableCount,
        deliverableTitles: rec.deliverables.map((d) => String(d.name || '').replace(/\.md$/i, '')),
        hm: JSON.parse(JSON.stringify(rec.hm))
      };
    }

    function normalizeSnapshotForView(snap) {
      if (!snap) return null;
      const ranges = snap.ranges || {
        done: snap.doneRange || ['', ''],
        inProgress: snap.inProgressRange || snap.nextRange || ['', ''],
        upcoming: snap.upcomingRange || ['', '']
      };
      const lanes = (snap.lanes || []).map((ln) => ({
        ...ln,
        done: Array.isArray(ln.done) ? ln.done : [],
        inProgress: Array.isArray(ln.inProgress) ? ln.inProgress : (Array.isArray(ln.next) ? ln.next : []),
        upcoming: Array.isArray(ln.upcoming) ? ln.upcoming : []
      }));
      const doneCnt = lanes.reduce((s, l) => s + l.done.length, 0);
      const inProgCnt = lanes.reduce((s, l) => s + l.inProgress.length, 0);
      const upCnt = lanes.reduce((s, l) => s + l.upcoming.length, 0);
      const kpis = {
        rate: snap.kpis?.rate ?? ((doneCnt + inProgCnt) > 0 ? Math.round((doneCnt / (doneCnt + inProgCnt)) * 100) : 0),
        done: snap.kpis?.done ?? doneCnt,
        inProgress: snap.kpis?.inProgress ?? snap.kpis?.next ?? inProgCnt,
        upcoming: snap.kpis?.upcoming ?? upCnt,
        milestones: snap.kpis?.milestones ?? 0,
        delayed: snap.kpis?.delayed ?? lanes.reduce((s, l) => s + l.inProgress.filter((c) => c.isDelayed).length, 0),
        highlights: snap.kpis?.highlights ?? lanes.flatMap((l) => [...l.done, ...l.inProgress, ...l.upcoming]).filter((c) => c.hm?.isKeyHighlight).length
      };
      return {
        ...snap,
        ranges,
        doneRange: ranges.done,
        inProgressRange: ranges.inProgress,
        upcomingRange: ranges.upcoming,
        nextRange: [ranges.inProgress[0] || '', ranges.upcoming[1] || ranges.inProgress[1] || ''],
        lanes,
        kpis
      };
    }

    function confirmCurrentWeekSnapshot() {
      const live = buildLiveWeekData();
      const comment = Store?.getWeeklyComment ? Store.getWeeklyComment(live.weekKey) : '';
      const snapLanes = live.lanes.map((ln) => ({
        id: ln.id,
        name: ln.name,
        code: ln.code,
        color: ln.color,
        bg: ln.bg,
        border: ln.border,
        progress: ln.progress,
        isInbox: ln.isInbox,
        done: ln.done.filter((c) => c.hm.includeInMeeting !== false).map(snapshotCardSerialize),
        inProgress: ln.inProgress.filter((c) => c.hm.includeInMeeting !== false).map(snapshotCardSerialize),
        upcoming: ln.upcoming.filter((c) => c.hm.includeInMeeting !== false).map(snapshotCardSerialize)
      })).filter((ln) => ln.done.length > 0 || ln.inProgress.length > 0 || ln.upcoming.length > 0);

      const doneCnt = snapLanes.reduce((s, l) => s + l.done.length, 0);
      const inProgCnt = snapLanes.reduce((s, l) => s + l.inProgress.length, 0);
      const upCnt = snapLanes.reduce((s, l) => s + l.upcoming.length, 0);
      const allSnapCards = snapLanes.flatMap((l) => [...l.done, ...l.inProgress, ...l.upcoming]);
      const kpis = {
        rate: (doneCnt + inProgCnt) > 0 ? Math.round((doneCnt / (doneCnt + inProgCnt)) * 100) : 0,
        done: doneCnt,
        inProgress: inProgCnt,
        upcoming: upCnt,
        next: inProgCnt + upCnt,
        milestones: allSnapCards.filter((c) => c.role === 'M').length,
        delayed: snapLanes.reduce((s, l) => s + l.inProgress.filter((c) => c.isDelayed).length, 0),
        highlights: allSnapCards.filter((c) => c.hm?.isKeyHighlight).length
      };
      const snap = {
        weekKey: live.weekKey,
        label: live.label,
        ranges: live.ranges,
        doneRange: live.doneRange,
        inProgressRange: live.inProgressRange,
        upcomingRange: live.upcomingRange,
        nextRange: live.nextRange,
        comment,
        kpis,
        lanes: snapLanes,
        confirmedAt: new Date().toISOString()
      };
      Store?.saveWeeklySnapshot?.(snap);
      viewLiveWhenConfirmed = false;
      hooks.showToast?.(`📌 ${live.label} 주간 스냅샷이 확정 저장되었습니다. (완료 ${doneCnt} · 진행 ${inProgCnt} · 예정 ${upCnt})`);
      renderPreserveScroll();
    }

    function getConfirmedSnapshotForWeek(weekKey) {
      const list = Store?.getWeeklySnapshots ? Store.getWeeklySnapshots() : [];
      const found = list.find((s) => s && s.weekKey === weekKey) || null;
      return found ? normalizeSnapshotForView(found) : null;
    }

    // ---- Export Builders (3-Column Briefing & AI Prompt) ----
    function buildBriefingMarkdown(rawData, isSnapshotView) {
      const data = isSnapshotView ? normalizeSnapshotForView(rawData) : rawData;
      const comment = isSnapshotView ? (data.comment || '') : (Store?.getWeeklyComment?.(data.weekKey) || '');
      const rDone = data.ranges?.done || data.doneRange || ['', ''];
      const rProg = data.ranges?.inProgress || data.inProgressRange || data.nextRange || ['', ''];
      const rUp = data.ranges?.upcoming || data.upcomingRange || ['', ''];
      const lines = [
        `## 주간회의 브리핑 — ${data.label || data.weekKey}`,
        `- 지난주 완료: ${rDone[0]} ~ ${rDone[1]} | 이번주 진행: ${rProg[0]} ~ ${rProg[1]}${rUp[0] ? ` | 다음주 예정: ${rUp[0]} ~ ${rUp[1]}` : ''}`
      ];
      if (comment.trim()) {
        lines.push(`> 💡 총평: ${comment.trim()}`);
      }
      lines.push('');

      (data.lanes || []).forEach((ln) => {
        const pick = (arr) => (isSnapshotView ? (arr || []) : (arr || []).filter((c) => c.hm?.includeInMeeting !== false));
        const doneList = pick(ln.done);
        const progAll = pick(ln.inProgress || ln.next);
        const delayedList = progAll.filter((c) => c.isDelayed);
        const progList = progAll.filter((c) => !c.isDelayed);
        const upList = pick(ln.upcoming);
        if (!doneList.length && !progList.length && !delayedList.length && !upList.length) return;

        const headPrefix = ln.code && !ln.isInbox ? `${ln.code} ` : '';
        const progStr = Number.isFinite(ln.progress) ? ` (진행률 ${ln.progress}%)` : '';
        lines.push(`### [${headPrefix}${ln.name}]${progStr}`);
        if (doneList.length) {
          lines.push('#### ✅ 지난주 완료');
          doneList.forEach((c) => {
            const metric = c.hm?.quantMetric ? ` (성과: ${c.hm.quantMetric})` : '';
            const deliv = c.deliverableCount > 0 ? ` [산출물 ${c.deliverableCount}건]` : '';
            const star = c.hm?.isKeyHighlight ? ' ⭐' : '';
            lines.push(`- ${c.title}${star}${metric}${deliv}`);
          });
        }
        if (progList.length) {
          lines.push('#### 🔄 이번주 진행');
          progList.forEach((c) => {
            const due = c.targetYmd ? ` (~${shortMd(c.targetYmd)})` : '';
            lines.push(`- ${c.title}${due}`);
          });
        }
        if (upList.length) {
          lines.push('#### 🗓️ 다음주 예정');
          upList.forEach((c) => {
            const due = c.targetYmd ? ` (~${shortMd(c.targetYmd)})` : '';
            lines.push(`- ${c.title}${due}`);
          });
        }
        if (delayedList.length) {
          lines.push('#### 🚨 이슈 · 지연');
          delayedList.forEach((c) => {
            const rsn = c.delayReason ? ` — ${c.delayReason}` : '';
            lines.push(`- ${c.title}${rsn}`);
          });
        }
        lines.push('');
      });

      return lines.join('\n').trim() + '\n';
    }

    async function copyToClipboard(text, successMsg) {
      try {
        await navigator.clipboard.writeText(text);
        hooks.showToast?.(successMsg);
      } catch (_) {
        const ta = document.createElement('textarea');
        ta.value = text;
        ta.style.cssText = 'position:fixed; left:-9999px;';
        document.body.appendChild(ta);
        ta.select();
        try { document.execCommand('copy'); hooks.showToast?.(successMsg); }
        catch (__) { hooks.showToast?.('클립보드 복사에 실패했습니다.'); }
        ta.remove();
      }
    }

    function buildAiWeeklyPrompt(liveData) {
      let excludedHidden = 0;
      const lines = [
        '아래 주간 업무 현황을 바탕으로, 팀/부서 주간회의에서 2분 내에 간결하고 명확하게 브리핑할 수 있도록 다듬어 주세요.',
        '- 핵심 성과와 정량 지표를 앞에 강조하고, 지난주 완료 → 이번주 진행 → 다음주 예정 → 지연·이슈 순으로 1줄씩 명료하게 정리해 주세요.',
        '- 모든 표현은 중립적이고 전문적인 업무 보고 어조로 작성해 주세요.',
        '',
        `기준 주차: ${liveData.label} | 지난주 완료(${liveData.doneRange[0]}~${liveData.doneRange[1]}) · 이번주 진행(${liveData.inProgressRange[0]}~${liveData.inProgressRange[1]}) · 다음주 예정(${liveData.upcomingRange[0]}~${liveData.upcomingRange[1]})`
      ];
      const comment = Store?.getWeeklyComment?.(liveData.weekKey) || '';
      if (comment.trim()) lines.push(`주간 총평 초안: ${comment.trim()}`);
      lines.push('');

      liveData.lanes.forEach((ln) => {
        const laneLines = [];
        const handleCard = (c, bucket) => {
          if (c.hm.includeInMeeting === false) return;
          const vis = Store?.getEffectiveDocAiVisibility ? Store.getEffectiveDocAiVisibility(c.doc).visibility : 'open';
          if (vis === 'hidden') { excludedHidden++; return; }
          if (vis === 'title-only') {
            laneLines.push(`- [${bucket}] ${c.title} (세부 내용 생략)`);
            return;
          }
          const metric = c.hm.quantMetric ? ` | 정량 성과: ${c.hm.quantMetric}` : '';
          const rsn = c.isDelayed && c.delayReason ? ` | 사유: ${c.delayReason}` : '';
          laneLines.push(`- [${bucket}] ${c.title}${metric}${rsn}`);
        };
        ln.done.forEach((c) => handleCard(c, '지난주 완료'));
        ln.inProgress.forEach((c) => handleCard(c, c.isDelayed ? '이슈/지연' : '이번주 진행'));
        ln.upcoming.forEach((c) => handleCard(c, '다음주 예정'));
        if (laneLines.length) {
          lines.push(`### ${ln.code ? `[${ln.code}] ` : ''}${ln.name}`);
          lines.push(...laneLines, '');
        }
      });

      return { prompt: lines.join('\n').trim(), excludedHidden };
    }

    // ---- Data Sheet Helpers ----
    function buildSheetRowCells(rec) {
      const periodStr = (rec.sYmd && rec.eYmd)
        ? (rec.sYmd === rec.eYmd ? rec.sYmd : `${rec.sYmd} ~ ${rec.eYmd}`)
        : (rec.eYmd || rec.sYmd || '-');
      const statusStr = (rec.role === 'T' || rec.role === 'M')
        ? (rec.doc.completed
          ? `완료 (${rec.compYmd || rec.effDate || '-'})`
          : (rec.isDelayed ? `지연 (${rec.targetYmd || '-'})` : `예정/진행 (${rec.targetYmd || '-'})`))
        : (rec.role === 'R' ? '산출물' : '참고자료');
      const flagsArr = [];
      if (rec.doc.isTodayCore || rec.doc.isImportant) flagsArr.push('★핵심');
      if (rec.doc.isUrgent) flagsArr.push('🔥긴급');
      const impactRole = [rec.hm.impactLevel ? `${rec.hm.impactLevel}급` : '', rec.hm.roleType].filter(Boolean).join(' · ') || '-';
      const naStr = rec.openNas.map((a) => `${a.done ? '✓' : '▶'} ${a.text}`).join(', ') || '-';
      const energyStr = (rec.openNas[0]?.energy || rec.doc.gtdEnergy || '').replace(/^@/, '') || '-';
      const refsStr = rec.deliverables.map((x) => String(x.name || '').replace(/\.md$/i, '')).join(', ') || '-';
      const summaryStr = String(rec.doc.summary || '').replace(/^#+\s*/gm, '').replace(/\s+/g, ' ').trim().slice(0, 90) || '-';

      return {
        highlight: rec.hm.isKeyHighlight ? '⭐' : '-',
        meeting: rec.hm.includeInMeeting ? '포함' : '-',
        title: rec.title,
        role: roleLabel(rec.role),
        project: rec.proj ? `${rec.pMeta?.code ? `${rec.pMeta.code} ` : ''}${rec.proj.name}` : '미분류 (수신함)',
        status: statusStr,
        impact: impactRole,
        quantMetric: rec.hm.quantMetric || '-',
        period: periodStr,
        flags: flagsArr.join(' ') || '-',
        refs: refsStr,
        competency: rec.hm.competencyTags.join(' ') || '-',
        difficulty: diffLabel(rec.doc.difficulty) || '-',
        duration: rec.durationDays ? `${rec.durationDays}일` : '-',
        createdTime: tsToYmdHm(rec.doc.createdAt || rec.doc.updatedAt),
        nextAction: naStr,
        energy: energyStr,
        reqs: rec.reqTitles.join(', ') || '-',
        citations: rec.citations > 0 ? `${rec.citations}회` : '-',
        tags: rec.tags.map((t) => `#${t}`).join(' ') || '-',
        summary: summaryStr
      };
    }

    function getSheetSortVal(row, key) {
      const r = row.rec;
      if (key === 'highlight') return { val: r.hm.isKeyHighlight ? 1 : null, type: 'number' };
      if (key === 'meeting') return { val: r.hm.includeInMeeting ? 1 : null, type: 'number' };
      if (key === 'impact') return { val: IMPACT_RANK[r.hm.impactLevel] || null, type: 'number' };
      if (key === 'difficulty') return { val: DIFF_RANK[r.doc.difficulty || ''] || null, type: 'number' };
      if (key === 'duration') return { val: r.durationDays, type: 'number' };
      if (key === 'flags') return { val: r.priorityRank > 1 ? r.priorityRank : null, type: 'number' };
      if (key === 'refs') return { val: r.deliverableCount > 0 ? r.deliverableCount : null, type: 'number' };
      if (key === 'citations') return { val: r.citations > 0 ? r.citations : null, type: 'number' };
      if (key === 'status') return { val: r.effDate || null, type: 'string' };
      if (key === 'createdTime') return { val: r.doc.createdAt || r.doc.updatedAt || null, type: 'number' };
      return { val: row.cells[key] === '-' ? null : row.cells[key], type: 'string' };
    }

    function buildSheetRows(liveData) {
      const base = [...liveData.allItems];
      if (!hideDocs && roleFilter.has('S')) {
        // already included in liveData.allItems
      }
      const rows = base.map((rec) => ({ rec, cells: buildSheetRowCells(rec) }));
      rows.sort((a, b) => {
        for (const s of sheetSorts) {
          const av = getSheetSortVal(a, s.key);
          const bv = getSheetSortVal(b, s.key);
          const d = compareWithEmptyLast(av.val, bv.val, s.asc, av.type);
          if (d !== 0) return d;
        }
        return a.rec.title.localeCompare(b.rec.title, 'ko');
      });
      return rows;
    }

    function exportSheetCsv(rows, activeCols, rangeLabel) {
      const q = (v) => `"${String(v ?? '').replace(/"/g, '""')}"`;
      const header = activeCols.map((c) => q(c.label)).join(',');
      const body = rows.map((r) => activeCols.map((c) => q(r.cells[c.key])).join(',')).join('\r\n');
      const blob = new Blob(['\uFEFF' + header + '\r\n' + body], { type: 'text/csv;charset=utf-8;' });
      const url = URL.createObjectURL(blob);
      const a = document.createElement('a');
      a.href = url;
      a.download = `주간회의_리포트_${rangeLabel}.csv`;
      document.body.appendChild(a);
      a.click();
      a.remove();
      setTimeout(() => URL.revokeObjectURL(url), 2000);
      hooks.showToast?.(`📊 CSV 파일이 다운로드되었습니다. (${rows.length}건)`);
    }

    function copySheetMarkdown(rows, activeCols, titleSuffix) {
      const clean = (v) => String(v ?? '-').replace(/\|/g, '\\|').replace(/\r?\n/g, ' ');
      const header = `| ${activeCols.map((c) => c.label).join(' | ')} |`;
      const sep = `| ${activeCols.map(() => '---').join(' | ')} |`;
      const lines = rows.map((r) => `| ${activeCols.map((c) => clean(r.cells[c.key])).join(' | ')} |`);
      const md = `## 주간회의 리포트 (${titleSuffix})\n\n${header}\n${sep}\n${lines.join('\n')}`;
      copyToClipboard(md, `📋 마크다운 표(${rows.length}건)를 클립보드에 복사했습니다.`);
    }

    // ---- Archive Tab Data Builder ----
    function applyArchivePreset(preset) {
      archivePreset = preset;
      const y = archiveYear;
      if (preset === '3m') {
        archiveStartYmd = toYmd(addDays(today, -90));
        archiveEndYmd = todayYmd;
      } else if (preset === 'q1') {
        archiveStartYmd = `${y}-01-01`; archiveEndYmd = `${y}-03-31`;
      } else if (preset === 'q2') {
        archiveStartYmd = `${y}-04-01`; archiveEndYmd = `${y}-06-30`;
      } else if (preset === 'q3') {
        archiveStartYmd = `${y}-07-01`; archiveEndYmd = `${y}-09-30`;
      } else if (preset === 'q4') {
        archiveStartYmd = `${y}-10-01`; archiveEndYmd = `${y}-12-31`;
      } else if (preset === 'h1') {
        archiveStartYmd = `${y}-01-01`; archiveEndYmd = `${y}-06-30`;
      } else if (preset === 'h2') {
        archiveStartYmd = `${y}-07-01`; archiveEndYmd = `${y}-12-31`;
      } else if (preset === 'year') {
        archiveStartYmd = `${y}-01-01`; archiveEndYmd = `${y}-12-31`;
      }
    }

    function buildArchiveData() {
      const { projMetaMap } = getProjectOrderingAndColors();
      const allDocs = getAllVisibleDocs();
      const records = allDocs.map((d) => buildDocRecord(d, projMetaMap));
      const inArchiveRange = (rec) => {
        const dt = rec.compYmd || rec.eYmd || rec.sYmd || rec.updYmd;
        return Boolean(dt && dt >= archiveStartYmd && dt <= archiveEndYmd);
      };

      // Highlighted items (⭐) or completed deliverables/milestones within range
      const periodItems = records.filter((r) => (r.role === 'T' || r.role === 'M' || r.role === 'R') && inArchiveRange(r));
      const allHighlights = periodItems.filter((r) => r.hm.isKeyHighlight);
      const filteredHighlights = archiveCompetencyFilter
        ? allHighlights.filter((r) => r.hm.competencyTags.includes(archiveCompetencyFilter))
        : allHighlights;

      // Competency tag distribution
      const compCounts = new Map();
      allHighlights.forEach((r) => {
        r.hm.competencyTags.forEach((tag) => {
          compCounts.set(tag, (compCounts.get(tag) || 0) + 1);
        });
      });
      const compBars = Array.from(compCounts.entries())
        .map(([tag, count]) => ({ tag, count }))
        .sort((a, b) => b.count - a.count || a.tag.localeCompare(b.tag, 'ko'));

      const withQuant = allHighlights.filter((r) => Boolean(r.hm.quantMetric)).length;
      const quantRate = allHighlights.length > 0 ? Math.round((withQuant / allHighlights.length) * 100) : 0;
      const ownerCount = allHighlights.filter((r) => r.hm.roleType === '주도').length;
      const ownerRate = allHighlights.length > 0 ? Math.round((ownerCount / allHighlights.length) * 100) : 0;

      // Total R deliverables in period (either role==='R' or linked to highlights)
      const delivIdSet = new Set();
      periodItems.forEach((r) => {
        if (r.role === 'R') delivIdSet.add(r.id);
        r.deliverables.forEach((d) => delivIdSet.add(d.id));
      });

      // Group highlights by Life Goal -> L1 Project
      const lifeGoals = Array.isArray(Store?.state?.lifeGoals) ? Store.state.lifeGoals : [];
      const goalById = new Map(lifeGoals.map((g) => [g.id, g]));
      const groupsMap = new Map();
      filteredHighlights
        .sort((a, b) => (IMPACT_RANK[b.hm.impactLevel] - IMPACT_RANK[a.hm.impactLevel]) || String(b.effDate).localeCompare(String(a.effDate)))
        .forEach((rec) => {
          const l1 = rec.pMeta?.l1 || rec.proj;
          const goalId = rec.doc.lifeGoalId || l1?.lifeGoalId || '';
          const goal = goalId ? goalById.get(goalId) : null;
          const gKey = l1 ? `l1::${l1.id}` : 'inbox';
          if (!groupsMap.has(gKey)) {
            groupsMap.set(gKey, {
              key: gKey,
              l1Name: l1 ? l1.name : '미분류 (수신함)',
              code: l1 && Store?.getParaCode ? Store.getParaCode(l1) : '',
              color: rec.pMeta?.color || '#64748b',
              goalTitle: goal?.title || '',
              goalColor: goal?.color || '',
              items: []
            });
          }
          groupsMap.get(gKey).items.push(rec);
        });

      const snapshots = (Store?.getWeeklySnapshots ? Store.getWeeklySnapshots() : []).filter((s) => {
        if (!s || !Array.isArray(s.doneRange)) return false;
        return s.doneRange[1] >= archiveStartYmd && s.doneRange[0] <= archiveEndYmd;
      });

      return {
        kpis: {
          highlights: allHighlights.length,
          quantRate,
          deliverables: delivIdSet.size,
          ownerRate
        },
        compBars,
        groups: Array.from(groupsMap.values()),
        highlights: filteredHighlights,
        snapshots
      };
    }

    function formatStarBlock(hm) {
      const parts = [];
      if (hm.starS) parts.push(`- **상황(S)**: ${hm.starS}`);
      if (hm.starT) parts.push(`- **과제(T)**: ${hm.starT}`);
      if (hm.starA) parts.push(`- **행동(A)**: ${hm.starA}`);
      if (hm.starR) parts.push(`- **결과(R)**: ${hm.starR}`);
      if (!parts.length && hm.starNote) parts.push(`- **STAR 메모**: ${hm.starNote}`);
      return parts;
    }

    function buildArchiveMarkdownReport(arch, { enforceAiPrivacy = false } = {}) {
      let excludedHidden = 0;
      const lines = [
        `# 누적 성과 리포트 (${archiveStartYmd} ~ ${archiveEndYmd})`,
        '',
        `- 핵심 성과: **${arch.kpis.highlights}건** · 정량 지표 기록률: **${arch.kpis.quantRate}%** · 확보 산출물(R): **${arch.kpis.deliverables}건** · 주도 수행 비중: **${arch.kpis.ownerRate}%**`,
        ''
      ];
      if (arch.compBars.length) {
        lines.push(`- 역량 분포: ${arch.compBars.map((b) => `${b.tag}(${b.count})`).join(' · ')}`, '');
      }

      arch.groups.forEach((grp) => {
        const grpLines = [];
        grp.items.forEach((rec) => {
          if (enforceAiPrivacy && Store?.getEffectiveDocAiVisibility) {
            const vis = Store.getEffectiveDocAiVisibility(rec.doc).visibility;
            if (vis === 'hidden') { excludedHidden++; return; }
            if (vis === 'title-only') {
              grpLines.push(`### ${rec.title} (${rec.effDate || '-'})`, '- (세부 내용 비공개 설정)', '');
              return;
            }
          }
          const metaChips = [
            rec.hm.impactLevel ? `임팩트 ${rec.hm.impactLevel}` : '',
            rec.hm.roleType ? `역할: ${rec.hm.roleType}` : '',
            rec.effDate || '',
            rec.hm.competencyTags.join(' ')
          ].filter(Boolean).join(' | ');
          grpLines.push(`### ${rec.title}${metaChips ? ` (${metaChips})` : ''}`);
          if (rec.hm.quantMetric) grpLines.push(`- **정량 성과**: ${rec.hm.quantMetric}`);
          grpLines.push(...formatStarBlock(rec.hm));
          if (rec.deliverables.length) {
            grpLines.push(`- **증빙 산출물(R)**: ${rec.deliverables.map((d) => String(d.name || '').replace(/\.md$/i, '')).join(', ')}`);
          }
          grpLines.push('');
        });
        if (grpLines.length) {
          const goalSuffix = grp.goalTitle ? ` · 목표: ${grp.goalTitle}` : '';
          lines.push(`## ${grp.code ? `[${grp.code}] ` : ''}${grp.l1Name}${goalSuffix}`, '', ...grpLines);
        }
      });

      return { md: lines.join('\n').trim() + '\n', excludedHidden };
    }

    function openPrintableArchiveHtml(arch) {
      const groupsHtml = arch.groups.map((grp) => `
        <section class="pr-group">
          <h2 style="border-left:4px solid ${esc(grp.color)}; padding-left:10px;">
            ${grp.code ? `<span class="pr-code">${esc(grp.code)}</span> ` : ''}${esc(grp.l1Name)}
            ${grp.goalTitle ? `<span class="pr-goal">🎯 ${esc(grp.goalTitle)}</span>` : ''}
          </h2>
          ${grp.items.map((rec) => {
            const starRows = [
              rec.hm.starS ? `<div><b>S (상황):</b> ${esc(rec.hm.starS)}</div>` : '',
              rec.hm.starT ? `<div><b>T (과제):</b> ${esc(rec.hm.starT)}</div>` : '',
              rec.hm.starA ? `<div><b>A (행동):</b> ${esc(rec.hm.starA)}</div>` : '',
              rec.hm.starR ? `<div><b>R (결과):</b> ${esc(rec.hm.starR)}</div>` : '',
              (!rec.hm.starS && !rec.hm.starT && !rec.hm.starA && !rec.hm.starR && rec.hm.starNote) ? `<div><b>STAR:</b> ${esc(rec.hm.starNote)}</div>` : ''
            ].filter(Boolean).join('');
            return `
              <article class="pr-card">
                <div class="pr-card-head">
                  <strong>${esc(rec.title)}</strong>
                  <span class="pr-meta">
                    ${rec.hm.impactLevel ? `<span class="pr-badge">임팩트 ${esc(rec.hm.impactLevel)}</span>` : ''}
                    ${rec.hm.roleType ? `<span class="pr-badge">${esc(rec.hm.roleType)}</span>` : ''}
                    ${rec.effDate ? `<span>${esc(rec.effDate)}</span>` : ''}
                  </span>
                </div>
                ${rec.hm.quantMetric ? `<div class="pr-metric">📈 ${esc(rec.hm.quantMetric)}</div>` : ''}
                ${starRows ? `<div class="pr-star">${starRows}</div>` : ''}
                ${rec.hm.competencyTags.length ? `<div class="pr-tags">${rec.hm.competencyTags.map((t) => `<span>${esc(t)}</span>`).join('')}</div>` : ''}
                ${rec.deliverables.length ? `<div class="pr-deliv">📎 증빙 산출물: ${rec.deliverables.map((d) => esc(String(d.name || '').replace(/\.md$/i, ''))).join(', ')}</div>` : ''}
              </article>
            `;
          }).join('')}
        </section>
      `).join('');

      const html = `<!DOCTYPE html><html lang="ko"><head><meta charset="UTF-8">
        <title>누적 성과 리포트 (${esc(archiveStartYmd)} ~ ${esc(archiveEndYmd)})</title>
        <style>
          body { font-family: -apple-system, BlinkMacSystemFont, "Pretendard", "Malgun Gothic", sans-serif; color:#1e293b; margin:0; padding:32px; background:#fafaf8; line-height:1.6; }
          .pr-wrap { max-width:900px; margin:0 auto; background:#fff; padding:36px 40px; border-radius:16px; box-shadow:0 4px 20px rgba(15,23,42,0.06); }
          h1 { margin:0 0 6px; font-size:1.55rem; }
          .pr-sub { color:#64748b; font-size:0.9rem; margin-bottom:20px; }
          .pr-kpis { display:grid; grid-template-columns:repeat(4,1fr); gap:12px; margin-bottom:24px; }
          .pr-kpi { background:#f8fafc; border:1px solid #e2e8f0; border-radius:10px; padding:12px 14px; }
          .pr-kpi span { display:block; font-size:0.75rem; color:#64748b; }
          .pr-kpi strong { font-size:1.25rem; color:#0f172a; }
          .pr-group { margin-top:24px; }
          .pr-group h2 { font-size:1.08rem; margin:0 0 12px; display:flex; align-items:center; gap:8px; }
          .pr-code { font-size:0.75rem; background:#f1f5f9; padding:2px 6px; border-radius:6px; color:#475569; }
          .pr-goal { font-size:0.78rem; font-weight:500; color:#4f46e5; }
          .pr-card { border:1px solid #e2e8f0; border-radius:12px; padding:14px 16px; margin-bottom:10px; break-inside:avoid; }
          .pr-card-head { display:flex; justify-content:space-between; align-items:center; gap:12px; margin-bottom:6px; }
          .pr-meta { font-size:0.78rem; color:#64748b; display:flex; gap:6px; align-items:center; }
          .pr-badge { background:#eef2ff; color:#4338ca; padding:2px 7px; border-radius:999px; font-weight:700; font-size:0.72rem; }
          .pr-metric { color:#15803d; background:#f0fdf4; border:1px solid #bbf7d0; padding:6px 10px; border-radius:8px; font-weight:600; font-size:0.86rem; margin:6px 0; }
          .pr-star { font-size:0.84rem; color:#334155; display:flex; flex-direction:column; gap:4px; margin:6px 0; }
          .pr-tags { display:flex; flex-wrap:wrap; gap:6px; margin-top:8px; }
          .pr-tags span { font-size:0.72rem; background:#f1f5f9; color:#334155; padding:2px 8px; border-radius:999px; }
          .pr-deliv { font-size:0.78rem; color:#475569; margin-top:8px; padding-top:6px; border-top:1px dashed #e2e8f0; }
          .pr-actions { text-align:right; margin-bottom:14px; }
          .pr-btn { background:#4f46e5; color:#fff; border:none; border-radius:8px; padding:8px 16px; font-weight:600; cursor:pointer; }
          @media print { body { background:#fff; padding:0; } .pr-wrap { box-shadow:none; padding:0; } .pr-actions { display:none; } }
        </style>
      </head><body>
        <div class="pr-wrap">
          <div class="pr-actions"><button class="pr-btn" onclick="window.print()">🖨️ 인쇄 / PDF 저장</button></div>
          <h1>누적 성과 리포트</h1>
          <div class="pr-sub">조회 기간: ${esc(archiveStartYmd)} ~ ${esc(archiveEndYmd)}</div>
          <div class="pr-kpis">
            <div class="pr-kpi"><span>⭐ 핵심 성과</span><strong>${arch.kpis.highlights}건</strong></div>
            <div class="pr-kpi"><span>정량 지표 기록률</span><strong>${arch.kpis.quantRate}%</strong></div>
            <div class="pr-kpi"><span>확보 산출물(R)</span><strong>${arch.kpis.deliverables}건</strong></div>
            <div class="pr-kpi"><span>주도 수행 비중</span><strong>${arch.kpis.ownerRate}%</strong></div>
          </div>
          ${groupsHtml || '<p style="color:#64748b;">선택한 기간에 등록된 핵심 성과(⭐)가 없습니다.</p>'}
        </div>
      </body></html>`;

      const win = window.open('', '_blank', 'width=980,height=780');
      if (win) {
        win.document.open();
        win.document.write(html);
        win.document.close();
      } else {
        hooks.showToast?.('팝업이 차단되어 인쇄용 창을 열지 못했습니다. 팝업 허용 후 다시 시도해 주세요.');
      }
    }

    // ---- Cross-View Sync, Undo Snapshot, Drag-Drop, Quick Date, Action Toast, Context Menu & Scroll Lock ----
    function emitTasksUpdated(detail = {}) {
      try {
        window.dispatchEvent(new CustomEvent('tasks:updated', {
          detail: { source: 'weekly-report', ...detail }
        }));
      } catch (_) {}
    }

    function persistAndSyncDoc(doc, { completionChanged = false, skipGlobalRender = false } = {}) {
      if (!Store || !doc) return;
      Store.touchNode?.(doc);
      Store.persistFS?.();
      Store.persistRelations?.();
      if (completionChanged) {
        try { Store.notifyDocCompletionChanged?.(doc); } catch (_) {}
      }
      hooks.pushDriveNow?.();
      emitTasksUpdated({ docId: doc.id });
      if (!skipGlobalRender) {
        hooks.saveAndRender?.();
      }
    }

    function captureDocUndoSnapshot(doc) {
      const rels = Store?.getRelationsForNode ? Store.getRelationsForNode(doc.id) : { projects: [] };
      const projectIds = (rels.projects || [])
        .map((x) => x?.node?.id)
        .filter(Boolean);
      return {
        docId: doc.id,
        completed: Boolean(doc.completed),
        completedAt: doc.completedAt ?? null,
        status: doc.status || 'todo',
        endDate: doc.endDate || '',
        startDate: doc.startDate || '',
        projectIds
      };
    }

    function restoreDocProjectRelations(docId, projectIds) {
      if (!Store) return;
      const curRels = Store.getRelationsForNode ? Store.getRelationsForNode(docId) : { projects: [] };
      (curRels.projects || []).forEach((x) => {
        const relId = x?.rel?.id || x?.relation?.id;
        if (relId) Store.removeRelation?.(relId);
      });
      (projectIds || []).forEach((pid) => {
        if (pid && pid !== '__inbox__') {
          Store.addRelation?.({ sourceId: docId, targetId: pid, type: 'project' });
        }
      });
    }

    function restoreDocUndoSnapshot(snap) {
      if (!snap || !Store) return;
      const doc = Store.findNodeAndParent(snap.docId)?.node;
      if (!doc) return;
      const prevComp = Boolean(doc.completed);
      doc.completed = snap.completed;
      doc.completedAt = snap.completedAt;
      doc.status = snap.status;
      doc.endDate = snap.endDate;
      doc.startDate = snap.startDate;
      restoreDocProjectRelations(doc.id, snap.projectIds);
      persistAndSyncDoc(doc, { completionChanged: prevComp !== Boolean(doc.completed) });
      renderPreserveScroll({ flashCardId: doc.id });
      showActionToast('↩️ 변경 사항을 되돌렸습니다.', [], 2400);
    }

    function clearActionToast() {
      if (actionToastTimer) {
        clearTimeout(actionToastTimer);
        actionToastTimer = null;
      }
      const host = container.querySelector('#wr-action-toast');
      if (host) {
        host.classList.remove('is-show');
        host.innerHTML = '';
      }
    }

    function showActionToast(message, actions = [], durationMs = 5000) {
      const host = container.querySelector('#wr-action-toast');
      if (!host) {
        hooks.showToast?.(message);
        return;
      }
      if (actionToastTimer) {
        clearTimeout(actionToastTimer);
        actionToastTimer = null;
      }
      host.innerHTML = `
        <span class="wr-atoast-msg">${esc(message)}</span>
        <div class="wr-atoast-acts">
          ${actions.map((a, idx) => `<button type="button" class="wr-atoast-btn${a.primary ? ' is-primary' : ''}" data-wr-atoast="${idx}">${esc(a.label)}</button>`).join('')}
        </div>
      `;
      host.classList.add('is-show');
      host.querySelectorAll('[data-wr-atoast]').forEach((btn) => {
        btn.addEventListener('click', (e) => {
          e.stopPropagation();
          const idx = Number(btn.dataset.wrAtoast);
          clearActionToast();
          try { actions[idx]?.onClick?.(); } catch (_) {}
        });
      });
      actionToastTimer = setTimeout(() => clearActionToast(), durationMs);
    }

    function moveCardToColumnAndLane(docId, targetBucket, targetLaneId) {
      if (!Store || presentationMode) return;
      const doc = Store.findNodeAndParent(docId)?.node;
      if (!doc) return;

      const ranges = getWeekRanges();
      const undoSnap = captureDocUndoSnapshot(doc);
      const prevComp = Boolean(doc.completed);
      const curProjId = undoSnap.projectIds[0] || '__inbox__';
      const eYmd = String(doc.endDate || '').slice(0, 10);
      const compYmd = tsToYmd(doc.completedAt);

      let statusLabel = '';
      let dateNote = '';

      if (targetBucket === 'done') {
        doc.completed = true;
        if (Store.setDocStatus) Store.setDocStatus(doc, 'done', { syncDates: false });
        else doc.status = 'done';
        if (!compYmd || compYmd < ranges.doneStart || compYmd > ranges.doneEnd) {
          doc.completedAt = Date.parse(`${ranges.doneFri}T17:00:00`);
        }
        statusLabel = '완료';
        dateNote = `완료일: ${shortMd(tsToYmd(doc.completedAt))}`;
      } else if (targetBucket === 'inProgress') {
        doc.completed = false;
        doc.completedAt = null;
        if (Store.setDocStatus) Store.setDocStatus(doc, 'doing', { syncDates: false });
        else doc.status = 'doing';
        if (!eYmd || eYmd < ranges.inProgStart || eYmd > ranges.inProgEnd) {
          doc.endDate = ranges.inProgFri;
        }
        statusLabel = '진행중';
        dateNote = `마감일: ${shortMd(doc.endDate)}`;
      } else if (targetBucket === 'upcoming') {
        doc.completed = false;
        doc.completedAt = null;
        if (Store.setDocStatus) Store.setDocStatus(doc, 'todo', { syncDates: false });
        else doc.status = 'todo';
        if (!eYmd || eYmd < ranges.upStart || eYmd > ranges.upEnd) {
          doc.endDate = ranges.upWed;
        }
        statusLabel = '예정';
        dateNote = `예정일: ${shortMd(doc.endDate)}`;
      }

      let projNote = '';
      if (targetLaneId && targetLaneId !== curProjId) {
        restoreDocProjectRelations(doc.id, targetLaneId === '__inbox__' ? [] : [targetLaneId]);
        const targetProj = targetLaneId === '__inbox__'
          ? null
          : (Store.getParaEntities('project', { onlyActive: false }) || []).find((p) => p.id === targetLaneId);
        projNote = ` · 프로젝트: ${targetProj ? targetProj.name : '미분류(수신함)'}`;
      }

      persistAndSyncDoc(doc, { completionChanged: prevComp !== Boolean(doc.completed) });
      renderPreserveScroll({ flashCardId: doc.id });

      const colName = targetBucket === 'done' ? '지난주 완료' : (targetBucket === 'inProgress' ? '이번주 진행' : '다음주 예정');
      const actions = [];
      if (targetBucket === 'done') {
        actions.push({
          label: '📎 산출물 연결',
          primary: true,
          onClick: () => hooks.openDeliverableModal?.(doc, targetLaneId === '__inbox__' ? '' : targetLaneId)
        });
      }
      actions.push({
        label: '↩️ 실행 취소',
        onClick: () => restoreDocUndoSnapshot(undoSnap)
      });
      showActionToast(`${colName}로 이동 (상태: ${statusLabel}, ${dateNote}${projNote})`, actions, 5000);
    }

    function applyQuickDateToDoc(docId, ymd) {
      if (!Store || !ymd || !/^\d{4}-\d{2}-\d{2}$/.test(ymd)) return;
      const doc = Store.findNodeAndParent(docId)?.node;
      if (!doc) return;
      const undoSnap = captureDocUndoSnapshot(doc);
      const ranges = getWeekRanges();

      let colMovedNote = '';
      if (doc.completed) {
        doc.completedAt = Date.parse(`${ymd}T17:00:00`);
        colMovedNote = `완료일 → ${shortMd(ymd)}`;
      } else {
        doc.endDate = ymd;
        if (ymd >= ranges.upStart && ymd <= ranges.upEnd) {
          if (Store.setDocStatus) Store.setDocStatus(doc, 'todo', { syncDates: false });
          else doc.status = 'todo';
          colMovedNote = `마감일 → ${shortMd(ymd)} (다음주 예정 이동)`;
        } else if (ymd >= ranges.inProgStart && ymd <= ranges.inProgEnd) {
          if (Store.setDocStatus) Store.setDocStatus(doc, 'doing', { syncDates: false });
          else doc.status = 'doing';
          colMovedNote = `마감일 → ${shortMd(ymd)} (이번주 진행 이동)`;
        } else {
          colMovedNote = `마감일 → ${shortMd(ymd)}`;
        }
      }

      persistAndSyncDoc(doc, { completionChanged: false });
      closeCardContextMenu();
      renderPreserveScroll({ flashCardId: doc.id });
      showActionToast(`📅 날짜 변경 완료: ${colMovedNote}`, [
        { label: '↩️ 실행 취소', onClick: () => restoreDocUndoSnapshot(undoSnap) }
      ], 5000);
    }

    function updateMiniKpisInPlace() {
      const kpiHost = container.querySelector('.wr-mini-kpis');
      if (!kpiHost) return;
      const live = buildLiveWeekData();
      lastRenderedLiveData = live;
      const k = live.kpis;
      const starEl = kpiHost.querySelector('.wr-mkpi.is-star b');
      if (starEl) starEl.textContent = `${k.highlights}건`;
      const rateEl = kpiHost.querySelector('.wr-mkpi.is-rate b');
      if (rateEl) rateEl.textContent = `${k.rate}%`;
    }

    function scheduleFilterGraceRemoval(docId, cardEl, revertPatch) {
      if (filterGraceTimers.has(docId)) {
        clearTimeout(filterGraceTimers.get(docId));
        filterGraceTimers.delete(docId);
      }
      cardEl.classList.add('is-filter-leaving');
      let banner = cardEl.querySelector('.wr-grace-banner');
      if (!banner) {
        banner = document.createElement('div');
        banner.className = 'wr-grace-banner';
        cardEl.appendChild(banner);
      }
      banner.innerHTML = '<span>필터 조건 해제됨</span><button type="button" class="wr-grace-undo">↩️ 되돌리기</button>';
      banner.querySelector('.wr-grace-undo')?.addEventListener('click', (e) => {
        e.stopPropagation();
        if (filterGraceTimers.has(docId)) {
          clearTimeout(filterGraceTimers.get(docId));
          filterGraceTimers.delete(docId);
        }
        const doc = Store?.findNodeAndParent(docId)?.node;
        if (doc) {
          Store.updateHighlightMeta?.(doc, revertPatch);
          persistAndSyncDoc(doc, { skipGlobalRender: true });
          cardEl.classList.remove('is-filter-leaving');
          banner.remove();
          patchCardInPlace(docId, { checkFilterGrace: false });
        }
      });
      const tid = setTimeout(() => {
        filterGraceTimers.delete(docId);
        renderPreserveScroll();
      }, 1500);
      filterGraceTimers.set(docId, tid);
    }

    // Layer 1 Zero-Jump Scroll Preservation: Surgical In-Place DOM Update
    function patchCardInPlace(docId, { checkFilterGrace = true } = {}) {
      const doc = Store?.findNodeAndParent(docId)?.node;
      if (!doc) return;
      const hm = getHighlightMeta(doc);

      const cardEls = container.querySelectorAll(`[data-wr-card="${CSS.escape(docId)}"]`);
      cardEls.forEach((cardEl) => {
        cardEl.classList.toggle('is-key-card', Boolean(hm.isKeyHighlight));

        const starBtn = cardEl.querySelector('[data-wr-star]');
        if (starBtn) {
          starBtn.classList.toggle('is-on', Boolean(hm.isKeyHighlight));
          starBtn.textContent = hm.isKeyHighlight ? '⭐' : '☆';
          starBtn.title = hm.isKeyHighlight ? '핵심 성과 해제' : '⭐ 핵심 성과로 표시';
        }

        const meetChk = cardEl.querySelector('[data-wr-meet]');
        if (meetChk) {
          meetChk.checked = hm.includeInMeeting !== false;
        }

        // Update Impact & RoleType badges inside .wr-card-row2 without full re-render
        let row2 = cardEl.querySelector('.wr-card-row2');
        if (!row2 && (hm.impactLevel || hm.roleType)) {
          row2 = document.createElement('div');
          row2.className = 'wr-card-row2';
          cardEl.appendChild(row2);
        }
        if (row2) {
          row2.querySelectorAll('.wr-badge-impact, .wr-badge-roletype').forEach((n) => n.remove());
          if (hm.impactLevel) {
            const b = document.createElement('span');
            b.className = `wr-badge wr-badge-impact is-impact-${hm.impactLevel.toLowerCase()}`;
            b.textContent = `${hm.impactLevel}급`;
            row2.prepend(b);
          }
          if (hm.roleType) {
            const r = document.createElement('span');
            r.className = 'wr-badge wr-badge-roletype is-role-type';
            r.textContent = hm.roleType;
            row2.appendChild(r);
          }
        }

        // Filter grace period (1.5s) when user toggles off active quick filter condition
        if (checkFilterGrace) {
          if (quickFilter === 'highlights' && !hm.isKeyHighlight) {
            scheduleFilterGraceRemoval(docId, cardEl, { isKeyHighlight: true });
          } else if (quickFilter === 'meeting' && hm.includeInMeeting === false) {
            scheduleFilterGraceRemoval(docId, cardEl, { includeInMeeting: true });
          } else if (filterGraceTimers.has(docId)) {
            clearTimeout(filterGraceTimers.get(docId));
            filterGraceTimers.delete(docId);
            cardEl.classList.remove('is-filter-leaving');
            cardEl.querySelector('.wr-grace-banner')?.remove();
          }
        }
      });

      // Also patch Data Sheet inline row if active
      const sheetRow = container.querySelector(`tr[data-wr-doc="${CSS.escape(docId)}"]`);
      if (sheetRow) {
        const sb = sheetRow.querySelector('[data-wr-star]');
        if (sb) {
          sb.classList.toggle('is-on', Boolean(hm.isKeyHighlight));
          sb.textContent = hm.isKeyHighlight ? '⭐' : '☆';
        }
        const mc = sheetRow.querySelector('[data-wr-meet]');
        if (mc) mc.checked = hm.includeInMeeting !== false;
      }

      updateMiniKpisInPlace();
    }

    function closeCardContextMenu() {
      if (ctxMenuEl) {
        ctxMenuEl.remove();
        ctxMenuEl = null;
      }
      ctxMenuDocId = null;
    }

    function openCardContextMenu(docId, clientX, clientY) {
      closeCardContextMenu();
      if (presentationMode) return;
      const doc = Store?.findNodeAndParent(docId)?.node;
      if (!doc) return;
      hooks.closeAllGlobalMenus?.();

      ctxMenuDocId = docId;
      const shell = container.querySelector('.wr-shell') || container;
      const ranges = getWeekRanges();
      const menu = document.createElement('div');
      menu.className = 'wr-ctx-menu';
      menu.id = 'wr-card-ctx-menu';
      ctxMenuEl = menu;

      const renderMenuInner = () => {
        const curHm = getHighlightMeta(doc);
        const curDateVal = doc.completed
          ? (tsToYmd(doc.completedAt) || todayYmd)
          : (String(doc.endDate || '').slice(0, 10) || '');
        const cleanTitle = String(doc.name || '').replace(/\.md$/i, '').trim();
        menu.innerHTML = `
          <div class="wr-ctx-head" title="${esc(cleanTitle)}">${esc(cleanTitle)}</div>
          <button type="button" class="wr-ctx-item is-strong" data-wr-ctx="toggle-star">
            <span>${curHm.isKeyHighlight ? '⭐ 핵심 성과 해제' : '⭐ 핵심 성과 지정'}</span>
          </button>
          <div class="wr-ctx-sep"></div>
          <div class="wr-ctx-sec">
            <div class="wr-ctx-sec-lbl">임팩트 등급</div>
            <div class="wr-ctx-seg">
              ${['S', 'A', 'B', 'C', ''].map((lv) => `
                <button type="button" class="wr-ctx-seg-btn${curHm.impactLevel === lv ? ' is-on' : ''}" data-wr-ctx-impact="${lv}">${lv || '없음'}</button>
              `).join('')}
            </div>
          </div>
          <div class="wr-ctx-sec">
            <div class="wr-ctx-sec-lbl">기여 역할</div>
            <div class="wr-ctx-seg">
              ${['주도', '협업', '지원'].map((rl) => `
                <button type="button" class="wr-ctx-seg-btn${curHm.roleType === rl ? ' is-on' : ''}" data-wr-ctx-role="${rl}">${rl}</button>
              `).join('')}
            </div>
          </div>
          <div class="wr-ctx-sep"></div>
          <div class="wr-ctx-sec">
            <div class="wr-ctx-sec-lbl">📅 ${doc.completed ? '완료일 지정' : '마감·예정일 지정'}</div>
            <div class="wr-ctx-quick-dates">
              <button type="button" class="wr-ctx-qdate" data-wr-ctx-qdate="${esc(todayYmd)}">오늘</button>
              <button type="button" class="wr-ctx-qdate" data-wr-ctx-qdate="${esc(ranges.doneFri)}">지난주 금</button>
              <button type="button" class="wr-ctx-qdate" data-wr-ctx-qdate="${esc(ranges.inProgFri)}">이번주 금</button>
              <button type="button" class="wr-ctx-qdate" data-wr-ctx-qdate="${esc(ranges.upMon)}">다음주 월</button>
            </div>
            <input type="date" class="wr-ctx-date-inp" id="wr-ctx-date-inp" value="${esc(curDateVal)}">
          </div>
          <div class="wr-ctx-sep"></div>
          <button type="button" class="wr-ctx-item" data-wr-ctx="toggle-meet">
            <span>${curHm.includeInMeeting !== false ? '🎯 이번 주 회의 안건 제외' : '🎯 이번 주 회의 안건 포함'}</span>
          </button>
          <button type="button" class="wr-ctx-item" data-wr-ctx="open-star">
            <span>📝 STAR 성과 메모 편집</span>
          </button>
          <button type="button" class="wr-ctx-item" data-wr-ctx="open-props">
            <span>📋 카드 속성 · 소속 설정 열기</span>
          </button>
        `;

        menu.querySelector('[data-wr-ctx="toggle-star"]')?.addEventListener('click', (ev) => {
          ev.stopPropagation();
          const cur = getHighlightMeta(doc);
          Store?.updateHighlightMeta?.(doc, { isKeyHighlight: !cur.isKeyHighlight });
          persistAndSyncDoc(doc, { skipGlobalRender: true });
          patchCardInPlace(doc.id, { checkFilterGrace: true });
          renderMenuInner();
        });

        menu.querySelectorAll('[data-wr-ctx-impact]').forEach((btn) => {
          btn.addEventListener('click', (ev) => {
            ev.stopPropagation();
            const lv = btn.dataset.wrCtxImpact || '';
            Store?.updateHighlightMeta?.(doc, { impactLevel: lv });
            persistAndSyncDoc(doc, { skipGlobalRender: true });
            patchCardInPlace(doc.id, { checkFilterGrace: false });
            renderMenuInner();
          });
        });

        menu.querySelectorAll('[data-wr-ctx-role]').forEach((btn) => {
          btn.addEventListener('click', (ev) => {
            ev.stopPropagation();
            const cur = getHighlightMeta(doc);
            const rl = btn.dataset.wrCtxRole || '';
            Store?.updateHighlightMeta?.(doc, { roleType: cur.roleType === rl ? '' : rl });
            persistAndSyncDoc(doc, { skipGlobalRender: true });
            patchCardInPlace(doc.id, { checkFilterGrace: false });
            renderMenuInner();
          });
        });

        menu.querySelectorAll('[data-wr-ctx-qdate]').forEach((btn) => {
          btn.addEventListener('click', (ev) => {
            ev.stopPropagation();
            applyQuickDateToDoc(doc.id, btn.dataset.wrCtxQdate);
          });
        });

        menu.querySelector('#wr-ctx-date-inp')?.addEventListener('change', (ev) => {
          ev.stopPropagation();
          if (ev.target.value) applyQuickDateToDoc(doc.id, ev.target.value);
        });

        menu.querySelector('[data-wr-ctx="toggle-meet"]')?.addEventListener('click', (ev) => {
          ev.stopPropagation();
          const cur = getHighlightMeta(doc);
          Store?.updateHighlightMeta?.(doc, { includeInMeeting: !(cur.includeInMeeting !== false) });
          persistAndSyncDoc(doc, { skipGlobalRender: true });
          patchCardInPlace(doc.id, { checkFilterGrace: true });
          renderMenuInner();
        });

        menu.querySelector('[data-wr-ctx="open-star"]')?.addEventListener('click', (ev) => {
          ev.stopPropagation();
          closeCardContextMenu();
          modalDocId = doc.id;
          renderPreserveScroll();
        });

        menu.querySelector('[data-wr-ctx="open-props"]')?.addEventListener('click', (ev) => {
          ev.stopPropagation();
          closeCardContextMenu();
          if (typeof hooks.openCardProps === 'function') hooks.openCardProps(doc, () => renderPreserveScroll());
          else hooks.launchItemDirectly?.(doc);
        });
      };

      renderMenuInner();
      shell.appendChild(menu);

      // Position menu relative to shell & clamp within right/bottom boundaries
      const shellRect = shell.getBoundingClientRect ? shell.getBoundingClientRect() : { left: 0, top: 0, width: 1200, height: 800 };
      const menuW = menu.offsetWidth || 256;
      const menuH = menu.offsetHeight || 340;
      let relX = clientX - shellRect.left;
      let relY = clientY - shellRect.top;
      if (relX + menuW > shellRect.width - 8) relX = Math.max(8, shellRect.width - menuW - 8);
      if (relY + menuH > shellRect.height - 8) relY = Math.max(8, shellRect.height - menuH - 8);
      menu.style.left = `${Math.max(8, Math.round(relX))}px`;
      menu.style.top = `${Math.max(8, Math.round(relY))}px`;
    }

    // Layer 2 Zero-Jump Fallback Lock: Preserve & restore scroll coordinates across full re-render
    function renderPreserveScroll({ flashCardId = null } = {}) {
      const prevBoardScroll = container.querySelector('.wr-board-scroll')?.scrollTop || 0;
      const prevTableScroll = container.querySelector('.wr-table-wrap')?.scrollTop || 0;
      const prevArchScroll = container.querySelector('.wr-arch-scroll')?.scrollTop || 0;
      pendingFlashCardId = flashCardId || null;
      render();
      const applyScroll = () => {
        const b = container.querySelector('.wr-board-scroll');
        if (b && prevBoardScroll > 0) b.scrollTop = prevBoardScroll;
        const t = container.querySelector('.wr-table-wrap');
        if (t && prevTableScroll > 0) t.scrollTop = prevTableScroll;
        const a = container.querySelector('.wr-arch-scroll');
        if (a && prevArchScroll > 0) a.scrollTop = prevArchScroll;
      };
      applyScroll();
      if (typeof requestAnimationFrame === 'function') {
        requestAnimationFrame(applyScroll);
      }
    }

    // ---- Presentation Mode Toggle ----
    function setPresentationMode(enable) {
      const next = Boolean(enable);
      if (next === presentationMode) return;
      closeCardContextMenu();
      presentationMode = next;
      if (presentationMode) {
        prevWindowMaxBeforePres = Boolean(hooks.isWindowMaximized?.());
        hooks.setWindowMaximized?.(true);
      } else {
        if (!prevWindowMaxBeforePres) {
          hooks.setWindowMaximized?.(false);
        }
      }
      renderPreserveScroll();
    }

    // ---- Keyboard Shortcuts & Global Outside Click ----
    const onGlobalKeyDown = (e) => {
      if (!document.body.contains(container)) return;
      if (e.key === 'Escape') {
        if (ctxMenuEl) {
          closeCardContextMenu();
          return;
        }
        if (modalDocId) {
          modalDocId = null;
          renderPreserveScroll();
          return;
        }
        if (projDropdownOpen || exportMenuOpen) {
          projDropdownOpen = false;
          exportMenuOpen = false;
          renderPreserveScroll();
          return;
        }
        if (presentationMode) {
          setPresentationMode(false);
          return;
        }
      }
      if (e.key === '/' && !e.ctrlKey && !e.metaKey && !e.altKey && !presentationMode && activeTab !== 'archive') {
        const tag = String(e.target?.tagName || '').toUpperCase();
        if (tag === 'INPUT' || tag === 'TEXTAREA' || tag === 'SELECT' || e.target?.isContentEditable) return;
        const inp = container.querySelector('#wr-search-inp');
        if (inp) {
          e.preventDefault();
          inp.focus();
          inp.select();
        }
      }
    };
    const onGlobalMouseDown = (e) => {
      if (ctxMenuEl && !ctxMenuEl.contains(e.target)) {
        closeCardContextMenu();
      }
    };
    document.addEventListener('keydown', onGlobalKeyDown);
    document.addEventListener('mousedown', onGlobalMouseDown);

    // ---- Render Sub-components ----
    function renderSwimlaneCard(card, bucket, laneId, isSnapshot) {
      const hm = card.hm || {};
      const isDelayed = bucket === 'inProgress' && card.isDelayed;
      const dday = (bucket !== 'done' && card.targetYmd) ? diffDaysYmd(todayYmd, card.targetYmd) : null;
      const ddayText = dday === null ? '' : (dday === 0 ? 'D-Day' : (dday > 0 ? `D-${dday}` : `D+${Math.abs(dday)}`));
      const editable = !isSnapshot && !presentationMode;
      const bucketCls = bucket === 'done' ? 'is-done' : (bucket === 'upcoming' ? 'is-upcoming' : 'is-inprog');
      const isFlashing = pendingFlashCardId && pendingFlashCardId === card.id;

      const metaParts = [];
      if (hm.impactLevel) {
        metaParts.push(`<span class="wr-badge wr-badge-impact is-impact-${esc(hm.impactLevel.toLowerCase())}">${esc(hm.impactLevel)}급</span>`);
      }
      if (bucket === 'done') {
        if (card.priorityLabel && card.priorityLabel !== '일반') {
          metaParts.push(`<span class="wr-badge is-prio-${card.priorityRank}">${esc(card.priorityLabel)}</span>`);
        }
        if (card.role === 'R') metaParts.push('<span class="wr-badge is-role-r">산출물</span>');
        if (card.compYmd || card.effDate) metaParts.push(`<span class="wr-date-txt">${esc(shortMd(card.compYmd || card.effDate))} 완료</span>`);
        if (card.deliverableCount > 0) metaParts.push(`<span class="wr-chip-deliv">📎 산출물 ${card.deliverableCount}건</span>`);
      } else {
        if (isDelayed) {
          metaParts.push('<span class="wr-badge is-delayed">🚨 지연</span>');
        } else if (card.priorityLabel && card.priorityLabel !== '일반') {
          metaParts.push(`<span class="wr-badge is-prio-${card.priorityRank}">${esc(card.priorityLabel)}</span>`);
        }
        if (card.targetYmd) {
          metaParts.push(`<span class="wr-date-txt">목표 ${esc(shortMd(card.targetYmd))}</span>`);
        }
        if (ddayText) {
          metaParts.push(`<span class="wr-dday${dday < 0 ? ' is-late' : (dday <= 1 ? ' is-soon' : '')}">${esc(ddayText)}</span>`);
        }
        if (card.deliverableCount > 0) metaParts.push(`<span class="wr-chip-deliv">📎 ${card.deliverableCount}</span>`);
      }
      if (hm.roleType) {
        metaParts.push(`<span class="wr-badge wr-badge-roletype is-role-type">${esc(hm.roleType)}</span>`);
      }

      return `
        <article class="wr-card wr-swimlane-card ${bucketCls}${isDelayed ? ' is-delayed-card' : ''}${hm.isKeyHighlight ? ' is-key-card' : ''}${isFlashing ? ' is-just-moved' : ''}" data-wr-card="${esc(card.id)}" data-card-id="${esc(card.id)}" data-wr-bucket="${esc(bucket)}" data-wr-lane-id="${esc(laneId)}" draggable="${editable ? 'true' : 'false'}">
          <div class="wr-card-row1">
            <button type="button" class="wr-card-title" data-wr-modal="${esc(card.id)}" title="${editable ? '클릭: 상세 · STAR 편집 / 우클릭: 빠른 속성 메뉴 / 드래그: 컬럼 이동' : '클릭하여 상세 보기'}">${highlightText(card.title, searchQuery)}</button>
            <div class="wr-card-controls">
              ${isSnapshot ? (hm.isKeyHighlight ? '<span class="wr-star-static" title="핵심 성과">⭐</span>' : '') : `
                <button type="button" class="wr-star-btn${hm.isKeyHighlight ? ' is-on' : ''}" data-wr-star="${esc(card.id)}" title="${hm.isKeyHighlight ? '핵심 성과 해제' : '⭐ 핵심 성과로 표시'}">${hm.isKeyHighlight ? '⭐' : '☆'}</button>
                ${!presentationMode ? `
                  <label class="wr-meet-chk" title="주간회의 요약·확정에 포함">
                    <input type="checkbox" data-wr-meet="${esc(card.id)}" ${hm.includeInMeeting !== false ? 'checked' : ''}>
                  </label>
                ` : ''}
              `}
            </div>
          </div>
          ${hm.quantMetric ? `<div class="wr-card-metric">${highlightText(hm.quantMetric, searchQuery)}</div>` : ''}
          ${isDelayed && card.delayReason ? `<div class="wr-card-delay-reason">${highlightText(card.delayReason, searchQuery)}</div>` : ''}
          ${metaParts.length > 0 ? `<div class="wr-card-row2">${metaParts.join('')}</div>` : ''}
        </article>
      `;
    }

    function renderSwimlaneTab(liveData, confirmedSnap) {
      const usingSnap = Boolean(confirmedSnap && !viewLiveWhenConfirmed);
      const viewData = usingSnap ? confirmedSnap : liveData;
      const lanes = viewData.lanes || [];
      const kpis = viewData.kpis || { rate: 0, done: 0, inProgress: 0, upcoming: 0, delayed: 0, highlights: 0 };
      const commentVal = usingSnap ? (confirmedSnap.comment || '') : (Store?.getWeeklyComment?.(liveData.weekKey) || '');
      const presets = Store?.getWeeklyFilterPresets ? Store.getWeeklyFilterPresets() : [];
      const { ordered, projMetaMap } = getProjectOrderingAndColors();
      const rDone = viewData.ranges?.done || viewData.doneRange || ['', ''];
      const rProg = viewData.ranges?.inProgress || viewData.inProgressRange || viewData.nextRange || ['', ''];
      const rUp = viewData.ranges?.upcoming || viewData.upcomingRange || ['', ''];

      const filteredProjOpts = ordered.filter((p) => {
        if (!projDropdownQuery.trim()) return true;
        return String(p.name || '').toLowerCase().includes(projDropdownQuery.trim().toLowerCase());
      });

      return `
        ${confirmedSnap ? `
          <div class="wr-snap-banner${usingSnap ? '' : ' is-live-preview'}">
            <div class="wr-snap-banner-left">
              <span>${usingSnap ? '🔒 <b>확정 이력 · 편집 잠금 (읽기 전용 스냅샷)</b>' : '👁️ <b>실시간 데이터 편집 중</b>'}</span>
              <span class="wr-snap-time">확정 시각: ${esc(tsToYmdHm(Date.parse(confirmedSnap.confirmedAt)))}</span>
            </div>
            ${!presentationMode ? `
              <div class="wr-snap-banner-acts">
                <button type="button" class="wr-btn-xs" id="wr-snap-toggle-live">${usingSnap ? '👁️ 실시간 데이터 보기' : '📌 확정 스냅샷 보기'}</button>
                <button type="button" class="wr-btn-xs is-primary" id="wr-snap-resync">🔄 현재 데이터로 다시 동기화</button>
                <button type="button" class="wr-btn-xs is-danger" id="wr-snap-delete">확정 해제</button>
              </div>
            ` : ''}
          </div>
        ` : ''}

        <!-- 3.2 Compact Weekly Summary Strip (Always visible including Presentation Mode) -->
        <div class="wr-summary-strip">
          <div class="wr-comment-box">
            <span class="wr-comment-ico">💡</span>
            ${usingSnap || presentationMode
              ? `<div class="wr-comment-readonly">${commentVal ? esc(commentVal) : '<span class="wr-muted">주간 한 줄 총평이 아직 입력되지 않았습니다.</span>'}</div>`
              : `<input type="text" id="wr-comment-inp" class="wr-comment-inp" value="${esc(commentVal)}" placeholder="주간 한 줄 총평을 입력하세요... (주차별 자동 저장)">`}
          </div>
          <div class="wr-mini-kpis">
            <span class="wr-mkpi is-rate">완료율 <b>${kpis.rate}%</b></span>
            <span class="wr-mkpi is-done">지난주 완료 <b>${kpis.done}건</b></span>
            <span class="wr-mkpi is-inprog">이번주 진행 <b>${kpis.inProgress ?? kpis.next ?? 0}건</b></span>
            <span class="wr-mkpi is-upcoming">다음주 예정 <b>${kpis.upcoming ?? 0}건</b></span>
            ${kpis.delayed > 0 ? `<span class="wr-mkpi is-delay has-alert">🚨 지연 <b>${kpis.delayed}건</b></span>` : ''}
            <span class="wr-mkpi is-star">⭐ 핵심 성과 <b>${kpis.highlights}건</b></span>
          </div>
        </div>

        ${!presentationMode && !usingSnap ? `
          <!-- 6.1 & 6.2 Search, Filter, Presets & 2-Level Sort Bar -->
          <div class="wr-filter-bar">
            <div class="wr-filter-row">
              <div class="wr-search-wrap">
                <span class="wr-search-ico">🔍</span>
                <input type="text" id="wr-search-inp" class="wr-search-inp" value="${esc(searchQuery)}" placeholder="제목·성과·STAR·태그·요구사항 검색 (단축키 /)">
                ${searchQuery ? '<button type="button" class="wr-search-clear" id="wr-search-clear" title="검색어 초기화">✕</button>' : ''}
              </div>

              <div class="wr-proj-dd-wrap">
                <button type="button" class="wr-dd-btn${selectedProjectIds.size > 0 ? ' is-active' : ''}" id="wr-proj-dd-btn">
                  📁 프로젝트 ${selectedProjectIds.size > 0 ? `(${selectedProjectIds.size}개 선택)` : '전체'} ▾
                </button>
                ${projDropdownOpen ? `
                  <div class="wr-proj-dd-menu" id="wr-proj-dd-menu">
                    <input type="text" id="wr-proj-dd-search" class="wr-proj-dd-search" value="${esc(projDropdownQuery)}" placeholder="프로젝트명 검색...">
                    <div class="wr-proj-dd-acts">
                      <button type="button" class="wr-link-btn" id="wr-proj-clear">전체 보기</button>
                      <button type="button" class="wr-link-btn" id="wr-proj-select-inbox">미분류 포함</button>
                    </div>
                    <div class="wr-proj-dd-list">
                      <label class="wr-proj-dd-item">
                        <input type="checkbox" data-wr-pchk="__inbox__" ${selectedProjectIds.has('__inbox__') ? 'checked' : ''}>
                        <span class="wr-dot" style="background:#64748b;"></span>
                        <span>📥 미분류 (수신함)</span>
                      </label>
                      ${filteredProjOpts.map((p) => {
                        const meta = projMetaMap.get(p.id);
                        return `
                          <label class="wr-proj-dd-item">
                            <input type="checkbox" data-wr-pchk="${esc(p.id)}" ${selectedProjectIds.has(p.id) ? 'checked' : ''}>
                            <span class="wr-dot" style="background:${esc(meta?.color || '#6366f1')};"></span>
                            <span>${meta?.code ? `<small class="wr-pcode">${esc(meta.code)}</small> ` : ''}${esc(p.name)}</span>
                          </label>
                        `;
                      }).join('')}
                    </div>
                  </div>
                ` : ''}
              </div>

              <div class="wr-role-chips">
                ${[
                  { k: 'T', l: '할일' },
                  { k: 'M', l: '마일스톤' },
                  { k: 'R', l: '산출물' },
                  { k: 'S', l: '자료' }
                ].map((r) => {
                  const active = r.k === 'S' ? (!hideDocs && roleFilter.has('S')) : roleFilter.has(r.k);
                  return `<button type="button" class="wr-chip${active ? ' is-on' : ''}" data-wr-role-chip="${r.k}">${r.l}</button>`;
                }).join('')}
              </div>

              <label class="wr-inline-toggle" title="완료·진행·예정이 모두 0건인 프로젝트 레인 표시">
                <input type="checkbox" id="wr-show-empty" ${showEmptyLanes ? 'checked' : ''}>
                <span>빈 프로젝트 표시</span>
              </label>
            </div>

            <div class="wr-filter-row wr-filter-row2">
              <div class="wr-quick-chips">
                ${[
                  { k: 'all', l: '전체' },
                  { k: 'meeting', l: '🎯 회의 핵심만' },
                  { k: 'highlights', l: '⭐ 핵심 성과만' },
                  { k: 'deliverables', l: '📎 산출물(R) 보유' },
                  { k: 'delayed', l: '🚨 지연·이슈' }
                ].map((q) => `<button type="button" class="wr-qchip${quickFilter === q.k ? ' is-active' : ''}" data-wr-qfilter="${q.k}">${q.l}</button>`).join('')}
              </div>

              <div class="wr-sort-controls">
                <span class="wr-sort-lbl">레인 정렬</span>
                <select id="wr-lane-sort" class="wr-sel-xs">
                  <option value="default"${laneSort === 'default' ? ' selected' : ''}>L1 우선순위(기본)</option>
                  <option value="delayed"${laneSort === 'delayed' ? ' selected' : ''}>🚨 지연·이슈 우선</option>
                  <option value="doneDesc"${laneSort === 'doneDesc' ? ' selected' : ''}>완료 건수 많은 순</option>
                  <option value="progressDesc"${laneSort === 'progressDesc' ? ' selected' : ''}>진행률 높은 순</option>
                  <option value="progressAsc"${laneSort === 'progressAsc' ? ' selected' : ''}>진행률 낮은 순</option>
                  <option value="nameAsc"${laneSort === 'nameAsc' ? ' selected' : ''}>프로젝트명 가나다순</option>
                </select>
                <span class="wr-sort-lbl">카드 정렬</span>
                <select id="wr-card-sort1" class="wr-sel-xs" title="1차 카드 정렬 기준">
                  <option value="priority"${cardSort1 === 'priority' ? ' selected' : ''}>1차: 우선순위</option>
                  <option value="impact"${cardSort1 === 'impact' ? ' selected' : ''}>1차: 임팩트 등급</option>
                  <option value="date"${cardSort1 === 'date' ? ' selected' : ''}>1차: 완료일/목표일</option>
                  <option value="difficulty"${cardSort1 === 'difficulty' ? ' selected' : ''}>1차: 난이도</option>
                  <option value="duration"${cardSort1 === 'duration' ? ' selected' : ''}>1차: 소요 기간</option>
                  <option value="deliverables"${cardSort1 === 'deliverables' ? ' selected' : ''}>1차: 산출물(R) 수</option>
                  <option value="title"${cardSort1 === 'title' ? ' selected' : ''}>1차: 제목</option>
                </select>
                <button type="button" class="wr-dir-btn" id="wr-card-sort1-dir" title="1차 정렬 방향 전환">${cardSort1Asc ? '▲' : '▼'}</button>
                <select id="wr-card-sort2" class="wr-sel-xs" title="2차 카드 정렬 기준">
                  <option value="impact"${cardSort2 === 'impact' ? ' selected' : ''}>2차: 임팩트 등급</option>
                  <option value="priority"${cardSort2 === 'priority' ? ' selected' : ''}>2차: 우선순위</option>
                  <option value="date"${cardSort2 === 'date' ? ' selected' : ''}>2차: 완료일/목표일</option>
                  <option value="difficulty"${cardSort2 === 'difficulty' ? ' selected' : ''}>2차: 난이도</option>
                  <option value="duration"${cardSort2 === 'duration' ? ' selected' : ''}>2차: 소요 기간</option>
                  <option value="deliverables"${cardSort2 === 'deliverables' ? ' selected' : ''}>2차: 산출물(R) 수</option>
                  <option value="title"${cardSort2 === 'title' ? ' selected' : ''}>2차: 제목</option>
                </select>
                <button type="button" class="wr-dir-btn" id="wr-card-sort2-dir" title="2차 정렬 방향 전환">${cardSort2Asc ? '▲' : '▼'}</button>
              </div>
            </div>

            <div class="wr-preset-row">
              <span class="wr-sort-lbl">필터 프리셋 (${presets.length}/5):</span>
              ${presets.map((p) => `
                <span class="wr-preset-chip">
                  <button type="button" class="wr-preset-apply" data-wr-preset-apply="${esc(p.id)}">${esc(p.name)}</button>
                  <button type="button" class="wr-preset-del" data-wr-preset-del="${esc(p.id)}" title="프리셋 삭제">×</button>
                </span>
              `).join('')}
              <button type="button" class="wr-btn-xs" id="wr-preset-save">＋ 현재 조건 저장</button>
              <button type="button" class="wr-btn-xs" id="wr-filter-reset">초기화</button>
              <span class="wr-dnd-hint">💡 카드 드래그로 상태·날짜 자동 이동 · 우클릭으로 빠른 속성 편집</span>
            </div>
          </div>
        ` : ''}

        <!-- 3.3 3-Column Project Swimlane Board (190px + 3x 1fr) -->
        <div class="wr-board-scroll">
          <div class="wr-board-col-headers">
            <div class="wr-col-h is-proj">프로젝트 · 진척도</div>
            <div class="wr-col-h is-done">✅ 지난주 완료 (${shortMd(rDone[0])}~${shortMd(rDone[1])})</div>
            <div class="wr-col-h is-inprog">🔄 이번주 진행 (${shortMd(rProg[0])}~${shortMd(rProg[1])} + 지연)</div>
            <div class="wr-col-h is-upcoming">🗓️ 다음주 예정 (${shortMd(rUp[0])}~${shortMd(rUp[1])})</div>
          </div>

          ${lanes.length === 0 ? `
            <div class="wr-empty-board">
              <div class="wr-empty-ico">📊</div>
              <div class="wr-empty-title">해당 주차 및 필터 조건에 표시할 업무 항목이 없습니다.</div>
              <div class="wr-empty-sub">주차를 이동하거나 퀵 필터를 '전체'로 변경해 보세요.</div>
            </div>
          ` : `
            <div class="wr-lanes">
              ${lanes.map((ln) => {
                const isCollapsed = collapsedLanes.has(ln.id);
                const doneArr = ln.done || [];
                const progArr = ln.inProgress || ln.next || [];
                const upArr = ln.upcoming || [];
                const delayedCnt = progArr.filter((x) => x.isDelayed).length;
                return `
                  <section class="wr-lane${isCollapsed ? ' is-collapsed' : ''}" data-wr-lane="${esc(ln.id)}">
                    <div class="wr-lane-proj" style="background:${esc(ln.bg)}; border-right-color:${esc(ln.border)};">
                      <div class="wr-lane-proj-top">
                        <div class="wr-lane-proj-title-wrap">
                          <span class="wr-dot-lg" style="background:${esc(ln.color)};"></span>
                          <div class="wr-lane-proj-names">
                            ${ln.code && !ln.isInbox ? `<span class="wr-lane-code">${esc(ln.code)}</span>` : ''}
                            <h3 class="wr-lane-name">${esc(ln.name)}</h3>
                          </div>
                        </div>
                        <button type="button" class="wr-lane-toggle" data-wr-lane-toggle="${esc(ln.id)}" title="${isCollapsed ? '레인 펼치기' : '레인 접기'}">${isCollapsed ? '▸' : '▾'}</button>
                      </div>
                      <div class="wr-lane-counts">완료 <b>${doneArr.length}</b> · 진행 <b>${progArr.length}</b> · 예정 <b>${upArr.length}</b></div>
                      ${Number.isFinite(ln.progress) ? `
                        <div class="wr-lane-prog">
                          <div class="wr-lane-prog-track"><div class="wr-lane-prog-fill" style="width:${Math.max(0, Math.min(100, ln.progress))}%; background:${esc(ln.color)};"></div></div>
                          <span class="wr-lane-prog-pct">${ln.progress}%</span>
                        </div>
                      ` : ''}
                      ${delayedCnt > 0 ? `<div class="wr-lane-delay-pill">🚨 지연 ${delayedCnt}건</div>` : ''}
                    </div>

                    ${!isCollapsed ? `
                      <div class="wr-lane-col wr-lane-done wr-drop-zone" data-wr-drop-col="done" data-wr-drop-lane="${esc(ln.id)}">
                        <div class="wr-col-mobile-lbl is-done">✅ 지난주 완료 (${doneArr.length})</div>
                        ${doneArr.length === 0
                          ? '<div class="wr-lane-empty">완료 실적 없음</div>'
                          : doneArr.map((c) => renderSwimlaneCard(c, 'done', ln.id, usingSnap)).join('')}
                      </div>
                      <div class="wr-lane-col wr-lane-inprog wr-drop-zone" data-wr-drop-col="inProgress" data-wr-drop-lane="${esc(ln.id)}">
                        <div class="wr-col-mobile-lbl is-inprog">🔄 이번주 진행 (${progArr.length})</div>
                        ${progArr.length === 0
                          ? '<div class="wr-lane-empty">진행 항목 없음</div>'
                          : progArr.map((c) => renderSwimlaneCard(c, 'inProgress', ln.id, usingSnap)).join('')}
                      </div>
                      <div class="wr-lane-col wr-lane-upcoming wr-drop-zone" data-wr-drop-col="upcoming" data-wr-drop-lane="${esc(ln.id)}">
                        <div class="wr-col-mobile-lbl is-upcoming">🗓️ 다음주 예정 (${upArr.length})</div>
                        ${upArr.length === 0
                          ? '<div class="wr-lane-empty">예정 항목 없음</div>'
                          : upArr.map((c) => renderSwimlaneCard(c, 'upcoming', ln.id, usingSnap)).join('')}
                      </div>
                    ` : `
                      <div class="wr-lane-collapsed-summary">
                        접힘 — 지난주 완료 ${doneArr.length}건 · 이번주 진행 ${progArr.length}건 · 다음주 예정 ${upArr.length}건${delayedCnt > 0 ? ` · 🚨 지연 ${delayedCnt}건` : ''}
                      </div>
                    `}
                  </section>
                `;
              }).join('')}
            </div>
          `}

          <!-- 3.4 Bottom Collapsible Reference Docs Drawer (Collapsed by default) -->
          ${!presentationMode ? `
            <details class="wr-ref-drawer">
              <summary class="wr-ref-drawer-head">
                📚 참고 자료(자료 유형) 별도 보관함 — <b>${liveData.refDocs.length}건</b>
                <span class="wr-ref-hint">(회의 화면 노이즈 방지를 위해 기본 접힘)</span>
              </summary>
              <div class="wr-ref-drawer-body">
                ${liveData.refDocs.length === 0
                  ? '<div class="wr-ref-empty">이 기간에 생성·연결된 참고 자료가 없습니다.</div>'
                  : liveData.refDocs.map((r) => `
                    <button type="button" class="wr-ref-item" data-wr-open-doc="${esc(r.id)}">
                      <span class="wr-dot" style="background:${esc(r.pMeta?.color || '#64748b')};"></span>
                      <span class="wr-ref-proj">${esc(r.proj ? r.proj.name : '수신함')}</span>
                      <span class="wr-ref-title">${highlightText(r.title, searchQuery)}</span>
                      <span class="wr-ref-date">${esc(r.updYmd || '-')}</span>
                    </button>
                  `).join('')}
              </div>
            </details>
          ` : ''}
        </div>
      `;
    }

    function renderSheetTab(liveData) {
      const activeCols = COLUMNS_DEF.filter((c) => selectedCols.has(c.key));
      const rows = buildSheetRows(liveData);

      const renderRowHtml = (r, idx) => `
        <tr data-wr-doc="${esc(r.rec.id)}">
          <td class="wr-td-idx">${idx + 1}</td>
          ${activeCols.map((c) => {
            if (c.key === 'highlight') {
              return `<td class="wr-td-center"><button type="button" class="wr-star-btn${r.rec.hm.isKeyHighlight ? ' is-on' : ''}" data-wr-star="${esc(r.rec.id)}" title="핵심 성과 토글">${r.rec.hm.isKeyHighlight ? '⭐' : '☆'}</button></td>`;
            }
            if (c.key === 'meeting') {
              return `<td class="wr-td-center"><input type="checkbox" data-wr-meet="${esc(r.rec.id)}" ${r.rec.hm.includeInMeeting !== false ? 'checked' : ''} title="회의 포함"></td>`;
            }
            if (c.key === 'title') {
              return `<td class="wr-td-title"><button type="button" class="wr-title-btn" data-wr-modal="${esc(r.rec.id)}">${highlightText(r.cells.title, searchQuery)}</button></td>`;
            }
            if (c.key === 'role') {
              return `<td><span class="sb-role-pill-xs is-role-${r.rec.role.toLowerCase()}">${esc(r.cells.role)}</span></td>`;
            }
            if (c.key === 'quantMetric' && r.cells.quantMetric !== '-') {
              return `<td><span class="wr-sheet-metric">${highlightText(r.cells.quantMetric, searchQuery)}</span></td>`;
            }
            return `<td>${esc(r.cells[c.key])}</td>`;
          }).join('')}
        </tr>
      `;

      let tbodyHtml = '';
      if (sheetGroupBy === 'none') {
        tbodyHtml = rows.map((r, i) => renderRowHtml(r, i)).join('');
      } else {
        const gMap = new Map();
        rows.forEach((r) => {
          const gKey = sheetGroupBy === 'project'
            ? r.cells.project
            : (r.rec.doc.completed ? '✅ 완료' : (r.rec.isDelayed ? '🚨 지연' : '📌 예정/진행'));
          if (!gMap.has(gKey)) gMap.set(gKey, []);
          gMap.get(gKey).push(r);
        });
        let runningIdx = 0;
        gMap.forEach((list, gLabel) => {
          tbodyHtml += `<tr class="wr-group-tr"><td colspan="${activeCols.length + 1}">${esc(gLabel)} (${list.length}건)</td></tr>`;
          list.forEach((r) => { tbodyHtml += renderRowHtml(r, runningIdx++); });
        });
      }

      return `
        <div class="wr-sheet-bar">
          <div class="wr-sheet-bar-left">
            <div class="wr-search-wrap">
              <span class="wr-search-ico">🔍</span>
              <input type="text" id="wr-search-inp" class="wr-search-inp" value="${esc(searchQuery)}" placeholder="시트 내 검색 (단축키 /)">
              ${searchQuery ? '<button type="button" class="wr-search-clear" id="wr-search-clear">✕</button>' : ''}
            </div>
            <select id="wr-sheet-group" class="wr-sel-xs" title="행 그룹핑">
              <option value="none"${sheetGroupBy === 'none' ? ' selected' : ''}>그룹핑: 없음</option>
              <option value="project"${sheetGroupBy === 'project' ? ' selected' : ''}>그룹핑: 프로젝트별</option>
              <option value="status"${sheetGroupBy === 'status' ? ' selected' : ''}>그룹핑: 상태별</option>
            </select>
            <div class="wr-col-preset-grp">
              <button type="button" class="wr-btn-xs" data-wr-colpreset="meeting">회의 핵심</button>
              <button type="button" class="wr-btn-xs" data-wr-colpreset="performance">성과 정리</button>
              <button type="button" class="wr-btn-xs" data-wr-colpreset="all">전체 컬럼</button>
              <button type="button" class="wr-btn-xs${sheetColsOpen ? ' is-primary' : ''}" id="wr-sheet-cols-toggle">⚙️ 컬럼 선택 (${activeCols.length})</button>
            </div>
          </div>
          <div class="wr-sheet-bar-right">
            <span class="wr-sheet-hint">Tip: 헤더 <b>Shift+클릭</b>으로 다중 정렬</span>
            <button type="button" class="wr-btn-xs" id="wr-copy-md">📋 마크다운 표 복사</button>
            <button type="button" class="wr-btn-xs is-primary" id="wr-export-csv">📊 CSV 다운로드</button>
          </div>
        </div>

        ${sheetColsOpen ? `
          <div class="wr-sheet-cols-drawer">
            ${COLUMNS_DEF.map((c) => `
              <label class="wr-col-chk">
                <input type="checkbox" data-wr-col="${c.key}" ${selectedCols.has(c.key) ? 'checked' : ''}>
                <span>${esc(c.label)}</span>
              </label>
            `).join('')}
          </div>
        ` : ''}

        <div class="wr-table-wrap">
          ${rows.length === 0
            ? `<div class="wr-empty">표시할 항목이 없습니다. 주차 또는 검색/필터 조건을 확인해 주세요.</div>`
            : `
              <table class="wr-table">
                <thead>
                  <tr>
                    <th class="wr-th-idx">#</th>
                    ${activeCols.map((c) => {
                      const sIdx = sheetSorts.findIndex((s) => s.key === c.key);
                      const sObj = sIdx >= 0 ? sheetSorts[sIdx] : null;
                      const ind = sObj ? ` <span class="wr-sort-ord">${sheetSorts.length > 1 ? (sIdx + 1) : ''}${sObj.asc ? '▲' : '▼'}</span>` : '';
                      return `<th class="is-sortable" data-wr-sheet-sort="${c.key}" title="클릭: 단일 정렬 · Shift+클릭: 다중 정렬">${esc(c.label)}${ind}</th>`;
                    }).join('')}
                  </tr>
                </thead>
                <tbody>${tbodyHtml}</tbody>
              </table>
            `}
        </div>
      `;
    }

    function renderArchiveTab() {
      const arch = buildArchiveData();
      const maxBar = arch.compBars.length ? Math.max(...arch.compBars.map((b) => b.count), 1) : 1;
      const years = [today.getFullYear(), today.getFullYear() - 1, today.getFullYear() - 2];
      const viewingSnap = archiveViewSnapshotKey
        ? arch.snapshots.find((s) => s.weekKey === archiveViewSnapshotKey) || null
        : null;

      return `
        <div class="wr-arch-bar">
          <div class="wr-arch-presets">
            <select id="wr-arch-year" class="wr-sel-xs" title="연도 선택">
              ${years.map((y) => `<option value="${y}"${archiveYear === y ? ' selected' : ''}>${y}년</option>`).join('')}
            </select>
            ${[
              { k: '3m', l: '최근 3개월' },
              { k: 'q1', l: '1분기' },
              { k: 'q2', l: '2분기' },
              { k: 'q3', l: '3분기' },
              { k: 'q4', l: '4분기' },
              { k: 'h1', l: '상반기' },
              { k: 'h2', l: '하반기' },
              { k: 'year', l: '올해 전체' }
            ].map((p) => `<button type="button" class="wr-qchip${archivePreset === p.k ? ' is-active' : ''}" data-wr-arch-preset="${p.k}">${p.l}</button>`).join('')}
            <div class="wr-arch-dates">
              <input type="date" id="wr-arch-start" class="wr-date-inp" value="${esc(archiveStartYmd)}">
              <span>~</span>
              <input type="date" id="wr-arch-end" class="wr-date-inp" value="${esc(archiveEndYmd)}">
            </div>
          </div>
          <div class="wr-arch-exports">
            <button type="button" class="wr-btn-xs" id="wr-arch-copy-md">📄 누적 성과 리포트 복사</button>
            <button type="button" class="wr-btn-xs" id="wr-arch-print-html">🖨️ 인쇄용 HTML</button>
            <button type="button" class="wr-btn-xs is-primary" id="wr-arch-ai-prompt">✨ AI 성과 요약 프롬프트</button>
          </div>
        </div>

        <div class="wr-arch-scroll">
          <!-- 4 Cumulative KPIs -->
          <div class="wr-arch-kpis">
            <div class="wr-arch-kpi is-star"><span>⭐ 핵심 성과 건수</span><strong>${arch.kpis.highlights}건</strong></div>
            <div class="wr-arch-kpi is-quant"><span>📈 정량 지표 기록률</span><strong>${arch.kpis.quantRate}%</strong></div>
            <div class="wr-arch-kpi is-deliv"><span>📎 확보 산출물(R) 총합</span><strong>${arch.kpis.deliverables}건</strong></div>
            <div class="wr-arch-kpi is-owner"><span>🧭 주도(Owner) 수행 비중</span><strong>${arch.kpis.ownerRate}%</strong></div>
          </div>

          <div class="wr-arch-grid">
            <!-- Left/Main: Competency Bar Chart + Grouped STAR Performance Cards -->
            <div class="wr-arch-main">
              <section class="wr-arch-panel">
                <div class="wr-arch-panel-head">
                  <h3>📊 역량 태그별 성과 분포</h3>
                  ${archiveCompetencyFilter ? `<button type="button" class="wr-btn-xs" id="wr-arch-comp-clear">필터 해제 (${esc(archiveCompetencyFilter)}) ✕</button>` : '<span class="wr-muted">막대를 클릭하면 해당 역량 성과만 필터링</span>'}
                </div>
                ${arch.compBars.length === 0
                  ? '<div class="wr-arch-empty-sm">역량 태그가 기록된 핵심 성과가 아직 없습니다. 카드를 클릭해 ⭐ 핵심 성과와 역량 태그를 기록해 보세요.</div>'
                  : `
                    <div class="wr-comp-bars">
                      ${arch.compBars.map((b) => `
                        <button type="button" class="wr-comp-bar-row${archiveCompetencyFilter === b.tag ? ' is-selected' : ''}" data-wr-comp-filter="${esc(b.tag)}">
                          <span class="wr-comp-bar-lbl">${esc(b.tag)}</span>
                          <div class="wr-comp-bar-track"><div class="wr-comp-bar-fill" style="width:${Math.round((b.count / maxBar) * 100)}%;"></div></div>
                          <span class="wr-comp-bar-val">${b.count}건</span>
                        </button>
                      `).join('')}
                    </div>
                  `}
              </section>

              <section class="wr-arch-panel">
                <div class="wr-arch-panel-head">
                  <h3>🏆 프로젝트 · 상위 목표(L1)별 핵심 성과 & STAR 기록</h3>
                  <span class="wr-muted">${arch.highlights.length}건</span>
                </div>
                ${arch.groups.length === 0
                  ? '<div class="wr-arch-empty-sm">조회 기간 내 ⭐ 핵심 성과로 지정된 항목이 없습니다. 스윔레인이나 데이터 시트에서 ⭐ 별표를 눌러 핵심 성과를 모아보세요.</div>'
                  : arch.groups.map((grp) => `
                    <div class="wr-arch-group">
                      <div class="wr-arch-group-head" style="border-left-color:${esc(grp.color)};">
                        <span class="wr-dot" style="background:${esc(grp.color)};"></span>
                        ${grp.code ? `<span class="wr-lane-code">${esc(grp.code)}</span>` : ''}
                        <strong>${esc(grp.l1Name)}</strong>
                        ${grp.goalTitle ? `<span class="wr-goal-tag">🎯 ${esc(grp.goalTitle)}</span>` : ''}
                        <span class="wr-muted">(${grp.items.length}건)</span>
                      </div>
                      <div class="wr-arch-cards">
                        ${grp.items.map((rec) => {
                          const starHtml = [
                            rec.hm.starS ? `<div><b>S</b> ${esc(rec.hm.starS)}</div>` : '',
                            rec.hm.starT ? `<div><b>T</b> ${esc(rec.hm.starT)}</div>` : '',
                            rec.hm.starA ? `<div><b>A</b> ${esc(rec.hm.starA)}</div>` : '',
                            rec.hm.starR ? `<div><b>R</b> ${esc(rec.hm.starR)}</div>` : '',
                            (!rec.hm.starS && !rec.hm.starT && !rec.hm.starA && !rec.hm.starR && rec.hm.starNote) ? `<div><b>STAR</b> ${esc(rec.hm.starNote)}</div>` : ''
                          ].filter(Boolean).join('');
                          return `
                            <article class="wr-star-card">
                              <div class="wr-star-card-top">
                                <button type="button" class="wr-card-title" data-wr-modal="${esc(rec.id)}">${esc(rec.title)}</button>
                                <div class="wr-star-card-badges">
                                  ${rec.hm.impactLevel ? `<span class="wr-badge is-impact-${esc(rec.hm.impactLevel.toLowerCase())}">${esc(rec.hm.impactLevel)}급</span>` : ''}
                                  ${rec.hm.roleType ? `<span class="wr-badge is-role-type">${esc(rec.hm.roleType)}</span>` : ''}
                                  ${rec.effDate ? `<span class="wr-date-txt">${esc(rec.effDate)}</span>` : ''}
                                </div>
                              </div>
                              ${rec.hm.quantMetric ? `<div class="wr-card-metric">📈 ${esc(rec.hm.quantMetric)}</div>` : ''}
                              ${starHtml ? `<div class="wr-star-lines">${starHtml}</div>` : ''}
                              ${rec.hm.competencyTags.length ? `<div class="wr-tag-row">${rec.hm.competencyTags.map((t) => `<span class="wr-ctag">${esc(t)}</span>`).join('')}</div>` : ''}
                              ${rec.deliverables.length ? `
                                <div class="wr-deliv-row">
                                  <span>📎 증빙 산출물:</span>
                                  ${rec.deliverables.map((d) => `<button type="button" class="wr-deliv-link" data-wr-open-doc="${esc(d.id)}">${esc(String(d.name || '').replace(/\.md$/i, ''))}</button>`).join('')}
                                </div>
                              ` : ''}
                            </article>
                          `;
                        }).join('')}
                      </div>
                    </div>
                  `).join('')}
              </section>
            </div>

            <!-- Right: Weekly Snapshots Timeline -->
            <aside class="wr-arch-side">
              <section class="wr-arch-panel">
                <div class="wr-arch-panel-head">
                  <h3>📌 주간 스냅샷 타임라인</h3>
                  <span class="wr-muted">${arch.snapshots.length}주 확정</span>
                </div>
                ${arch.snapshots.length === 0
                  ? '<div class="wr-arch-empty-sm">확정된 주간 스냅샷이 없습니다. 주간 스윔레인 상단의 [📌 주간 확정] 버튼으로 매주 기록을 고정해 두세요.</div>'
                  : `
                    <div class="wr-snap-timeline">
                      ${arch.snapshots.map((s) => `
                        <div class="wr-snap-tl-item${archiveViewSnapshotKey === s.weekKey ? ' is-open' : ''}">
                          <button type="button" class="wr-snap-tl-btn" data-wr-snap-inspect="${esc(s.weekKey)}">
                            <div class="wr-snap-tl-head">
                              <strong>${esc(s.label || s.weekKey)}</strong>
                              <span class="wr-snap-tl-rate">${s.kpis?.rate ?? 0}%</span>
                            </div>
                            <div class="wr-snap-tl-meta">완료 ${s.kpis?.done ?? 0} · 예정 ${s.kpis?.next ?? 0} · ⭐ ${s.kpis?.highlights ?? 0}</div>
                            ${s.comment ? `<div class="wr-snap-tl-cmt">"${esc(s.comment)}"</div>` : ''}
                          </button>
                          <button type="button" class="wr-snap-tl-jump" data-wr-snap-jump="${esc(s.weekKey)}" title="스윔레인 탭에서 이 주차 열기">↗</button>
                        </div>
                      `).join('')}
                    </div>
                  `}
                ${viewingSnap ? `
                  <div class="wr-snap-preview-box">
                    <div class="wr-snap-preview-head">
                      <strong>${esc(viewingSnap.label || viewingSnap.weekKey)} 확정본</strong>
                      <button type="button" class="wr-btn-xs" id="wr-snap-copy-one">📋 요약 복사</button>
                    </div>
                    ${viewingSnap.comment ? `<div class="wr-snap-preview-cmt">💡 ${esc(viewingSnap.comment)}</div>` : ''}
                    ${(viewingSnap.lanes || []).map((ln) => `
                      <div class="wr-snap-preview-lane">
                        <div class="wr-snap-pl-title"><span class="wr-dot" style="background:${esc(ln.color || '#6366f1')};"></span> ${esc(ln.name)}</div>
                        ${(ln.done || []).map((c) => `<div class="wr-snap-pl-item">✅ ${esc(c.title)}${c.hm?.quantMetric ? ` <em>(${esc(c.hm.quantMetric)})</em>` : ''}</div>`).join('')}
                        ${(ln.inProgress || ln.next || []).map((c) => `<div class="wr-snap-pl-item">${c.isDelayed ? '🚨' : '🔄'} ${esc(c.title)}</div>`).join('')}
                        ${(ln.upcoming || []).map((c) => `<div class="wr-snap-pl-item">🗓️ ${esc(c.title)}</div>`).join('')}
                      </div>
                    `).join('')}
                  </div>
                ` : ''}
              </section>
            </aside>
          </div>
        </div>
      `;
    }

    function renderStarModal() {
      if (!modalDocId || !Store) return '';
      const doc = Store.findNodeAndParent(modalDocId)?.node;
      if (!doc) return '';
      const hm = getHighlightMeta(doc);
      const cleanTitle = String(doc.name || '').replace(/\.md$/i, '');
      const delivs = getLinkedDeliverablesForDoc(doc);
      const allTagChoices = Array.from(new Set([...COMPETENCY_PRESETS, ...hm.competencyTags]));

      return `
        <div class="wr-modal-backdrop" id="wr-star-modal-backdrop">
          <div class="wr-modal-card" role="dialog" aria-modal="true">
            <div class="wr-modal-head">
              <div class="wr-modal-title-wrap">
                <span class="wr-badge is-role-type">${esc(roleLabel(Store.getCardRole(doc)))}</span>
                <h3>${esc(cleanTitle)}</h3>
              </div>
              <div class="wr-modal-head-acts">
                <button type="button" class="wr-btn-xs" id="wr-m-open-md">📝 원문 열기</button>
                <button type="button" class="wr-btn-xs" id="wr-m-open-props">⚙️ 카드 속성</button>
                <button type="button" class="wr-modal-close" id="wr-m-close">✕</button>
              </div>
            </div>

            <div class="wr-modal-body">
              <div class="wr-m-toggle-row">
                <label class="wr-m-pill-chk">
                  <input type="checkbox" id="wr-m-key" ${hm.isKeyHighlight ? 'checked' : ''}>
                  <span>⭐ 핵심 성과로 지정 (성과 아카이브 집계)</span>
                </label>
                <label class="wr-m-pill-chk">
                  <input type="checkbox" id="wr-m-meet" ${hm.includeInMeeting !== false ? 'checked' : ''}>
                  <span>📋 주간회의 요약·확정에 포함</span>
                </label>
              </div>

              <div class="wr-m-grid2">
                <div class="wr-m-field">
                  <label>임팩트 등급</label>
                  <div class="wr-m-seg" id="wr-m-impact-grp">
                    ${['', 'S', 'A', 'B', 'C'].map((lv) => `
                      <button type="button" class="wr-seg-btn${hm.impactLevel === lv ? ' is-on' : ''}" data-wr-m-impact="${lv}">${lv ? `${lv}급` : '미지정'}</button>
                    `).join('')}
                  </div>
                </div>
                <div class="wr-m-field">
                  <label>기여 역할</label>
                  <div class="wr-m-seg" id="wr-m-role-grp">
                    ${['', '주도', '협업', '지원'].map((rl) => `
                      <button type="button" class="wr-seg-btn${hm.roleType === rl ? ' is-on' : ''}" data-wr-m-role="${rl}">${rl || '미지정'}</button>
                    `).join('')}
                  </div>
                </div>
              </div>

              <div class="wr-m-field">
                <label for="wr-m-quant">📈 정량 성과 한 줄</label>
                <input type="text" id="wr-m-quant" class="wr-m-inp" value="${esc(hm.quantMetric)}" placeholder="예: 회의 준비 시간 주 40분 단축 / 동기화 누락 0건 달성 / 효율 +12%">
              </div>

              <div class="wr-m-field">
                <label>🏷️ 역량 태그</label>
                <div class="wr-m-tag-chips" id="wr-m-tag-chips">
                  ${allTagChoices.map((t) => `
                    <button type="button" class="wr-chip${hm.competencyTags.includes(t) ? ' is-on' : ''}" data-wr-m-tag="${esc(t)}">${esc(t)}</button>
                  `).join('')}
                </div>
                <div class="wr-m-tag-add">
                  <input type="text" id="wr-m-tag-custom" class="wr-m-inp" placeholder="커스텀 역량 태그 추가 (예: #설계역량) 후 Enter">
                  <button type="button" class="wr-btn-xs" id="wr-m-tag-add-btn">＋ 추가</button>
                </div>
              </div>

              <div class="wr-m-field">
                <label>📝 STAR 성과 메모</label>
                <div class="wr-star-grid">
                  <div class="wr-star-input-row">
                    <span class="wr-star-lbl">S 상황</span>
                    <input type="text" id="wr-m-star-s" class="wr-m-inp" value="${esc(hm.starS)}" placeholder="배경 및 기존 문제 상황">
                  </div>
                  <div class="wr-star-input-row">
                    <span class="wr-star-lbl">T 과제</span>
                    <input type="text" id="wr-m-star-t" class="wr-m-inp" value="${esc(hm.starT)}" placeholder="해결해야 할 핵심 목표·과제">
                  </div>
                  <div class="wr-star-input-row">
                    <span class="wr-star-lbl">A 행동</span>
                    <input type="text" id="wr-m-star-a" class="wr-m-inp" value="${esc(hm.starA)}" placeholder="직접 수행한 설계·개선·협업 행동">
                  </div>
                  <div class="wr-star-input-row">
                    <span class="wr-star-lbl">R 결과</span>
                    <input type="text" id="wr-m-star-r" class="wr-m-inp" value="${esc(hm.starR)}" placeholder="정량·정성적 성과 및 파급효과">
                  </div>
                </div>
                <textarea id="wr-m-star-note" class="wr-m-textarea" rows="2" placeholder="자유 요약 메모 (선택)...">${esc(hm.starNote)}</textarea>
              </div>

              <div class="wr-m-field">
                <label>📎 연결된 증빙 산출물(R) (${delivs.length}건)</label>
                ${delivs.length === 0
                  ? '<div class="wr-m-empty-deliv">하위 또는 참조로 연결된 산출물(R) 파일이 없습니다.</div>'
                  : `
                    <div class="wr-m-deliv-list">
                      ${delivs.map((d) => `
                        <button type="button" class="wr-deliv-link" data-wr-open-doc="${esc(d.id)}">📄 ${esc(String(d.name || '').replace(/\.md$/i, ''))}</button>
                      `).join('')}
                    </div>
                  `}
              </div>
            </div>

            <div class="wr-modal-foot">
              <button type="button" class="wr-btn-subtle" id="wr-m-cancel">취소</button>
              <button type="button" class="wr-btn-primary" id="wr-m-save">💾 성과 기록 저장</button>
            </div>
          </div>
        </div>
      `;
    }

    function bindModalEvents() {
      if (!modalDocId) return;
      const doc = Store?.findNodeAndParent(modalDocId)?.node;
      if (!doc) return;
      const curHm = getHighlightMeta(doc);
      let draftImpact = curHm.impactLevel;
      let draftRole = curHm.roleType;
      const draftTags = new Set(curHm.competencyTags);

      const closeModal = () => { modalDocId = null; renderPreserveScroll(); };
      container.querySelector('#wr-m-close')?.addEventListener('click', closeModal);
      container.querySelector('#wr-m-cancel')?.addEventListener('click', closeModal);
      container.querySelector('#wr-star-modal-backdrop')?.addEventListener('click', (e) => {
        if (e.target.id === 'wr-star-modal-backdrop') closeModal();
      });

      container.querySelector('#wr-m-open-md')?.addEventListener('click', () => {
        hooks.launchItemDirectly?.(doc);
      });
      container.querySelector('#wr-m-open-props')?.addEventListener('click', () => {
        modalDocId = null;
        if (typeof hooks.openCardProps === 'function') hooks.openCardProps(doc, () => renderPreserveScroll());
        else hooks.launchItemDirectly?.(doc);
      });

      container.querySelectorAll('[data-wr-m-impact]').forEach((btn) => {
        btn.addEventListener('click', () => {
          draftImpact = btn.dataset.wrMImpact || '';
          container.querySelectorAll('[data-wr-m-impact]').forEach((b) => b.classList.toggle('is-on', b === btn));
        });
      });
      container.querySelectorAll('[data-wr-m-role]').forEach((btn) => {
        btn.addEventListener('click', () => {
          draftRole = btn.dataset.wrMRole || '';
          container.querySelectorAll('[data-wr-m-role]').forEach((b) => b.classList.toggle('is-on', b === btn));
        });
      });

      const bindTagChip = (btn) => {
        btn.addEventListener('click', () => {
          const t = btn.dataset.wrMTag;
          if (!t) return;
          if (draftTags.has(t)) draftTags.delete(t);
          else draftTags.add(t);
          btn.classList.toggle('is-on', draftTags.has(t));
        });
      };
      container.querySelectorAll('[data-wr-m-tag]').forEach(bindTagChip);

      const addCustomTag = () => {
        const inp = container.querySelector('#wr-m-tag-custom');
        const raw = String(inp?.value || '').trim();
        if (!raw) return;
        const tag = raw.startsWith('#') ? raw : `#${raw}`;
        draftTags.add(tag);
        const host = container.querySelector('#wr-m-tag-chips');
        if (host && !host.querySelector(`[data-wr-m-tag="${CSS.escape(tag)}"]`)) {
          const b = document.createElement('button');
          b.type = 'button';
          b.className = 'wr-chip is-on';
          b.dataset.wrMTag = tag;
          b.textContent = tag;
          bindTagChip(b);
          host.appendChild(b);
        }
        if (inp) inp.value = '';
      };
      container.querySelector('#wr-m-tag-add-btn')?.addEventListener('click', addCustomTag);
      container.querySelector('#wr-m-tag-custom')?.addEventListener('keydown', (e) => {
        if (e.key === 'Enter') { e.preventDefault(); addCustomTag(); }
      });

      container.querySelector('#wr-m-save')?.addEventListener('click', () => {
        const starS = container.querySelector('#wr-m-star-s')?.value || '';
        const starT = container.querySelector('#wr-m-star-t')?.value || '';
        const starA = container.querySelector('#wr-m-star-a')?.value || '';
        const starR = container.querySelector('#wr-m-star-r')?.value || '';
        const starNote = container.querySelector('#wr-m-star-note')?.value || '';
        Store?.updateHighlightMeta?.(doc, {
          isKeyHighlight: Boolean(container.querySelector('#wr-m-key')?.checked),
          includeInMeeting: Boolean(container.querySelector('#wr-m-meet')?.checked),
          impactLevel: draftImpact,
          roleType: draftRole,
          quantMetric: container.querySelector('#wr-m-quant')?.value || '',
          competencyTags: Array.from(draftTags),
          starS,
          starT,
          starA,
          starR,
          starNote
        });
        persistAndSyncDoc(doc, { completionChanged: false });
        modalDocId = null;
        hooks.showToast?.('💾 성과 · STAR 기록이 저장되었습니다.');
        renderPreserveScroll();
      });

      container.querySelectorAll('.wr-modal-card [data-wr-open-doc]').forEach((btn) => {
        btn.addEventListener('click', () => {
          const targetDoc = Store?.findNodeAndParent(btn.dataset.wrOpenDoc)?.node;
          if (targetDoc) hooks.launchItemDirectly?.(targetDoc);
        });
      });
    }

    // ---- Main Render ----
    function render() {
      closeCardContextMenu();
      const liveData = buildLiveWeekData();
      lastRenderedLiveData = liveData;
      const confirmedSnap = getConfirmedSnapshotForWeek(liveData.weekKey);
      const usingSnap = Boolean(confirmedSnap && !viewLiveWhenConfirmed);

      container.innerHTML = `
        <div class="wr-shell${presentationMode ? ' is-presentation' : ''}">
          <!-- 3.1 Top Header Bar & 3-View Tabs & Week Navigator -->
          <header class="wr-topbar">
            <div class="wr-topbar-left">
              <div class="wr-app-title">📋 주간회의 리포트</div>
              ${!presentationMode ? `
                <nav class="wr-tabs" role="tablist">
                  <button type="button" class="wr-tab${activeTab === 'swimlane' ? ' active' : ''}" data-wr-tab="swimlane">📊 주간 스윔레인</button>
                  <button type="button" class="wr-tab${activeTab === 'sheet' ? ' active' : ''}" data-wr-tab="sheet">📋 데이터 시트</button>
                  <button type="button" class="wr-tab${activeTab === 'archive' ? ' active' : ''}" data-wr-tab="archive">🏆 성과 아카이브</button>
                </nav>
              ` : ''}
              ${activeTab !== 'archive' ? `
                <div class="wr-week-nav">
                  <button type="button" class="wr-wnav-btn" id="wr-week-prev" title="이전 주">◀</button>
                  <span class="wr-week-label" title="완료: ${esc(liveData.doneRange[0])}~${esc(liveData.doneRange[1])} / 진행: ${esc(liveData.inProgressRange[0])}~${esc(liveData.inProgressRange[1])} / 예정: ${esc(liveData.upcomingRange[0])}~${esc(liveData.upcomingRange[1])}">${esc(liveData.label)}</span>
                  <button type="button" class="wr-wnav-btn" id="wr-week-next" title="다음 주">▶</button>
                  <button type="button" class="wr-wnav-today" id="wr-week-today">이번 주로</button>
                </div>
              ` : ''}
            </div>

            <div class="wr-topbar-right">
              ${presentationMode ? `
                <button type="button" class="wr-btn-danger" id="wr-exit-pres">✕ 발표 모드 종료 (ESC)</button>
              ` : `
                ${activeTab === 'swimlane' ? `
                  <button type="button" class="wr-btn-subtle" id="wr-btn-pres" title="발표 모드 (창 최대화 · 드래그/우클릭 자동 잠금)">🖥️ 발표 모드</button>
                  <button type="button" class="wr-btn-subtle${confirmedSnap ? ' is-confirmed' : ''}" id="wr-btn-confirm-week" title="이번 주차 보고 내용을 불변 스냅샷으로 확정 저장">
                    ${confirmedSnap ? '✅ 주간 확정됨' : '📌 주간 확정'}
                  </button>
                ` : ''}
                ${activeTab !== 'archive' ? `
                  <div class="wr-export-dd-wrap">
                    <button type="button" class="wr-btn-primary" id="wr-copy-briefing">📋 회의 요약 복사</button>
                    <button type="button" class="wr-btn-primary wr-btn-caret" id="wr-export-more" title="보조 내보내기 메뉴">▾</button>
                    ${exportMenuOpen ? `
                      <div class="wr-export-menu" id="wr-export-menu">
                        <button type="button" class="wr-exp-item" id="wr-exp-briefing">📋 3단 회의 요약 복사 (Markdown)</button>
                        <button type="button" class="wr-exp-item" id="wr-exp-md-table">📋 마크다운 표 복사</button>
                        <button type="button" class="wr-exp-item" id="wr-exp-csv">📊 CSV 다운로드 (UTF-8)</button>
                        <button type="button" class="wr-exp-item" id="wr-exp-ai">🤖 AI 주간보고 다듬기 프롬프트 복사</button>
                      </div>
                    ` : ''}
                  </div>
                ` : ''}
              `}
            </div>
          </header>

          <div class="wr-body">
            ${activeTab === 'swimlane' ? renderSwimlaneTab(liveData, confirmedSnap) : ''}
            ${activeTab === 'sheet' ? renderSheetTab(liveData) : ''}
            ${activeTab === 'archive' ? renderArchiveTab() : ''}
          </div>

          <div class="wr-action-toast" id="wr-action-toast" aria-live="polite"></div>
          ${renderStarModal()}
        </div>
      `;

      // Clear temporary move-flash class after 1s
      if (pendingFlashCardId) {
        const flashId = pendingFlashCardId;
        pendingFlashCardId = null;
        setTimeout(() => {
          container.querySelectorAll(`[data-wr-card="${CSS.escape(flashId)}"]`).forEach((el) => {
            el.classList.remove('is-just-moved');
          });
        }, 1050);
      }

      // Close right-click context menu on board scroll
      container.querySelector('.wr-board-scroll')?.addEventListener('scroll', () => {
        if (ctxMenuEl) closeCardContextMenu();
      }, { passive: true });

      // ---- Bind Topbar Events ----
      container.querySelectorAll('[data-wr-tab]').forEach((btn) => {
        btn.addEventListener('click', () => {
          activeTab = btn.dataset.wrTab || 'swimlane';
          projDropdownOpen = false;
          exportMenuOpen = false;
          render();
        });
      });

      container.querySelector('#wr-week-prev')?.addEventListener('click', () => {
        doneMon = addDays(doneMon, -7);
        viewLiveWhenConfirmed = false;
        render();
      });
      container.querySelector('#wr-week-next')?.addEventListener('click', () => {
        doneMon = addDays(doneMon, 7);
        viewLiveWhenConfirmed = false;
        render();
      });
      container.querySelector('#wr-week-today')?.addEventListener('click', () => {
        doneMon = getDefaultReportDoneMonday(new Date());
        viewLiveWhenConfirmed = false;
        render();
      });

      container.querySelector('#wr-btn-pres')?.addEventListener('click', () => setPresentationMode(true));
      container.querySelector('#wr-exit-pres')?.addEventListener('click', () => setPresentationMode(false));

      container.querySelector('#wr-btn-confirm-week')?.addEventListener('click', () => {
        if (confirmedSnap) {
          if (!confirm(`${liveData.label}은(는) 이미 확정되었습니다.\n현재 실시간 데이터로 스냅샷을 다시 갱신할까요?`)) return;
        }
        confirmCurrentWeekSnapshot();
      });

      container.querySelector('#wr-copy-briefing')?.addEventListener('click', () => {
        const md = buildBriefingMarkdown(usingSnap ? confirmedSnap : liveData, usingSnap);
        copyToClipboard(md, '📋 3단 주간회의 브리핑 요약을 클립보드에 복사했습니다.');
      });
      container.querySelector('#wr-export-more')?.addEventListener('click', (e) => {
        e.stopPropagation();
        exportMenuOpen = !exportMenuOpen;
        projDropdownOpen = false;
        renderPreserveScroll();
      });
      container.querySelector('#wr-exp-briefing')?.addEventListener('click', () => {
        exportMenuOpen = false;
        const md = buildBriefingMarkdown(usingSnap ? confirmedSnap : liveData, usingSnap);
        copyToClipboard(md, '📋 3단 주간회의 브리핑 요약을 클립보드에 복사했습니다.');
        renderPreserveScroll();
      });
      container.querySelector('#wr-exp-md-table')?.addEventListener('click', () => {
        exportMenuOpen = false;
        const activeCols = COLUMNS_DEF.filter((c) => selectedCols.has(c.key));
        copySheetMarkdown(buildSheetRows(liveData), activeCols, `${liveData.doneRange[0]} ~ ${liveData.upcomingRange[1]}`);
        renderPreserveScroll();
      });
      container.querySelector('#wr-exp-csv')?.addEventListener('click', () => {
        exportMenuOpen = false;
        const activeCols = COLUMNS_DEF.filter((c) => selectedCols.has(c.key));
        exportSheetCsv(buildSheetRows(liveData), activeCols, `${liveData.doneRange[0]}_${liveData.upcomingRange[1]}`);
        renderPreserveScroll();
      });
      container.querySelector('#wr-exp-ai')?.addEventListener('click', () => {
        exportMenuOpen = false;
        const { prompt, excludedHidden } = buildAiWeeklyPrompt(liveData);
        const note = excludedHidden > 0 ? ` (비공개 항목 ${excludedHidden}건 자동 제외됨)` : '';
        copyToClipboard(prompt, `🤖 AI 주간보고 프롬프트를 복사했습니다.${note}`);
        renderPreserveScroll();
      });

      // ---- Snapshot Banner Controls ----
      container.querySelector('#wr-snap-toggle-live')?.addEventListener('click', () => {
        viewLiveWhenConfirmed = !viewLiveWhenConfirmed;
        renderPreserveScroll();
      });
      container.querySelector('#wr-snap-resync')?.addEventListener('click', () => {
        confirmCurrentWeekSnapshot();
      });
      container.querySelector('#wr-snap-delete')?.addEventListener('click', () => {
        if (!confirm(`${liveData.label}의 확정 스냅샷을 삭제하고 실시간 보기로 전환할까요?`)) return;
        Store?.deleteWeeklySnapshot?.(liveData.weekKey);
        viewLiveWhenConfirmed = false;
        hooks.showToast?.('확정 스냅샷이 해제되었습니다.');
        renderPreserveScroll();
      });

      // ---- Weekly One-Line Comment ----
      const cmtInp = container.querySelector('#wr-comment-inp');
      if (cmtInp) {
        let cmtTimer = null;
        cmtInp.addEventListener('input', () => {
          const val = cmtInp.value;
          if (cmtTimer) clearTimeout(cmtTimer);
          cmtTimer = setTimeout(() => {
            Store?.setWeeklyComment?.(liveData.weekKey, val);
          }, 300);
        });
        cmtInp.addEventListener('blur', () => {
          if (cmtTimer) clearTimeout(cmtTimer);
          Store?.setWeeklyComment?.(liveData.weekKey, cmtInp.value);
        });
      }

      // ---- Search Input (150ms Debounce) ----
      const searchInp = container.querySelector('#wr-search-inp');
      if (searchInp) {
        searchInp.addEventListener('input', () => {
          const val = searchInp.value;
          if (searchDebounceTimer) clearTimeout(searchDebounceTimer);
          searchDebounceTimer = setTimeout(() => {
            searchQuery = val;
            renderPreserveScroll();
            const el = container.querySelector('#wr-search-inp');
            if (el) { el.focus(); el.setSelectionRange(el.value.length, el.value.length); }
          }, 150);
        });
      }
      container.querySelector('#wr-search-clear')?.addEventListener('click', () => {
        searchQuery = '';
        renderPreserveScroll();
      });

      // ---- Project Multi-Select Dropdown ----
      container.querySelector('#wr-proj-dd-btn')?.addEventListener('click', (e) => {
        e.stopPropagation();
        projDropdownOpen = !projDropdownOpen;
        exportMenuOpen = false;
        renderPreserveScroll();
        if (projDropdownOpen) {
          container.querySelector('#wr-proj-dd-search')?.focus();
        }
      });
      container.querySelector('#wr-proj-dd-search')?.addEventListener('input', (e) => {
        projDropdownQuery = e.target.value;
        renderPreserveScroll();
        const s = container.querySelector('#wr-proj-dd-search');
        if (s) { s.focus(); s.setSelectionRange(s.value.length, s.value.length); }
      });
      container.querySelector('#wr-proj-clear')?.addEventListener('click', () => {
        selectedProjectIds.clear();
        renderPreserveScroll();
      });
      container.querySelector('#wr-proj-select-inbox')?.addEventListener('click', () => {
        selectedProjectIds.add('__inbox__');
        renderPreserveScroll();
      });
      container.querySelectorAll('[data-wr-pchk]').forEach((chk) => {
        chk.addEventListener('change', () => {
          const pid = chk.dataset.wrPchk;
          if (chk.checked) selectedProjectIds.add(pid);
          else selectedProjectIds.delete(pid);
          renderPreserveScroll();
        });
      });

      // ---- Role Chips & Quick Filter Chips & 2-Level Sort ----
      container.querySelectorAll('[data-wr-role-chip]').forEach((btn) => {
        btn.addEventListener('click', () => {
          const k = btn.dataset.wrRoleChip;
          if (k === 'S') {
            hideDocs = !hideDocs;
            if (!hideDocs) roleFilter.add('S');
            else roleFilter.delete('S');
          } else {
            if (roleFilter.has(k)) roleFilter.delete(k);
            else roleFilter.add(k);
          }
          renderPreserveScroll();
        });
      });
      container.querySelector('#wr-show-empty')?.addEventListener('change', (e) => {
        showEmptyLanes = e.target.checked;
        renderPreserveScroll();
      });
      container.querySelectorAll('[data-wr-qfilter]').forEach((btn) => {
        btn.addEventListener('click', () => {
          quickFilter = btn.dataset.wrQfilter || 'all';
          renderPreserveScroll();
        });
      });
      container.querySelector('#wr-lane-sort')?.addEventListener('change', (e) => { laneSort = e.target.value; renderPreserveScroll(); });
      container.querySelector('#wr-card-sort1')?.addEventListener('change', (e) => { cardSort1 = e.target.value; renderPreserveScroll(); });
      container.querySelector('#wr-card-sort1-dir')?.addEventListener('click', () => { cardSort1Asc = !cardSort1Asc; renderPreserveScroll(); });
      container.querySelector('#wr-card-sort2')?.addEventListener('change', (e) => { cardSort2 = e.target.value; renderPreserveScroll(); });
      container.querySelector('#wr-card-sort2-dir')?.addEventListener('click', () => { cardSort2Asc = !cardSort2Asc; renderPreserveScroll(); });

      // ---- Filter Presets (max 5) ----
      container.querySelector('#wr-preset-save')?.addEventListener('click', () => {
        const curPresets = Store?.getWeeklyFilterPresets ? Store.getWeeklyFilterPresets() : [];
        if (curPresets.length >= 5) {
          hooks.showToast?.('필터 프리셋은 최대 5개까지 저장할 수 있습니다. 기존 프리셋을 삭제 후 저장해 주세요.');
          return;
        }
        const name = prompt('저장할 필터 프리셋 이름을 입력하세요 (예: 월요 팀회의용):');
        if (!name || !name.trim()) return;
        const saved = Store?.saveWeeklyFilterPreset?.({
          name: name.trim(),
          hideDocs,
          quickFilter,
          sortLane: laneSort,
          sortCard: [cardSort1, cardSort2, 'date'],
          selectedProjects: Array.from(selectedProjectIds),
          roles: Array.from(roleFilter),
          search: searchQuery,
          showEmptyLanes
        });
        if (saved?.error === 'LIMIT') {
          hooks.showToast?.('프리셋은 최대 5개까지 저장할 수 있습니다.');
        } else if (saved) {
          hooks.showToast?.(`💾 필터 프리셋 "${saved.name}"이(가) 저장되었습니다.`);
          renderPreserveScroll();
        }
      });
      container.querySelectorAll('[data-wr-preset-apply]').forEach((btn) => {
        btn.addEventListener('click', () => {
          const p = (Store?.getWeeklyFilterPresets?.() || []).find((x) => x.id === btn.dataset.wrPresetApply);
          if (!p) return;
          hideDocs = p.hideDocs !== false;
          quickFilter = p.quickFilter || 'all';
          laneSort = p.sortLane || 'default';
          if (Array.isArray(p.sortCard) && p.sortCard.length >= 2) {
            cardSort1 = p.sortCard[0];
            cardSort2 = p.sortCard[1];
          }
          selectedProjectIds = new Set(Array.isArray(p.selectedProjects) ? p.selectedProjects : []);
          roleFilter.clear();
          (Array.isArray(p.roles) ? p.roles : ['T', 'M', 'R']).forEach((r) => roleFilter.add(r));
          if (hideDocs) roleFilter.delete('S');
          searchQuery = String(p.search || '');
          showEmptyLanes = Boolean(p.showEmptyLanes);
          hooks.showToast?.(`🎯 프리셋 "${p.name}" 적용됨`);
          renderPreserveScroll();
        });
      });
      container.querySelectorAll('[data-wr-preset-del]').forEach((btn) => {
        btn.addEventListener('click', () => {
          Store?.deleteWeeklyFilterPreset?.(btn.dataset.wrPresetDel);
          renderPreserveScroll();
        });
      });
      container.querySelector('#wr-filter-reset')?.addEventListener('click', () => {
        searchQuery = '';
        selectedProjectIds.clear();
        roleFilter.clear();
        ['T', 'M', 'R'].forEach((r) => roleFilter.add(r));
        hideDocs = true;
        quickFilter = 'all';
        showEmptyLanes = false;
        laneSort = 'default';
        cardSort1 = 'priority'; cardSort1Asc = false;
        cardSort2 = 'impact'; cardSort2Asc = false;
        renderPreserveScroll();
      });

      // ---- Lane Collapse Toggle ----
      container.querySelectorAll('[data-wr-lane-toggle]').forEach((btn) => {
        btn.addEventListener('click', () => {
          const lid = btn.dataset.wrLaneToggle;
          if (collapsedLanes.has(lid)) collapsedLanes.delete(lid);
          else collapsedLanes.add(lid);
          renderPreserveScroll();
        });
      });

      // ---- Card Interactions: Zero-Jump Surgical Star/Meeting Patch, STAR Modal, Drag & Drop, Right-Click Menu ----
      container.querySelectorAll('[data-wr-star]').forEach((btn) => {
        btn.addEventListener('click', (e) => {
          e.stopPropagation();
          const doc = Store?.findNodeAndParent(btn.dataset.wrStar)?.node;
          if (!doc) return;
          const hm = getHighlightMeta(doc);
          Store?.updateHighlightMeta?.(doc, { isKeyHighlight: !hm.isKeyHighlight });
          persistAndSyncDoc(doc, { skipGlobalRender: true });
          // Surgical DOM patch -> 0px scroll jump!
          patchCardInPlace(doc.id, { checkFilterGrace: true });
        });
      });
      container.querySelectorAll('[data-wr-meet]').forEach((chk) => {
        chk.addEventListener('change', (e) => {
          e.stopPropagation();
          const doc = Store?.findNodeAndParent(chk.dataset.wrMeet)?.node;
          if (!doc) return;
          Store?.updateHighlightMeta?.(doc, { includeInMeeting: chk.checked });
          persistAndSyncDoc(doc, { skipGlobalRender: true });
          // Surgical DOM patch -> 0px scroll jump!
          patchCardInPlace(doc.id, { checkFilterGrace: true });
        });
      });
      container.querySelectorAll('[data-wr-modal]').forEach((btn) => {
        btn.addEventListener('click', () => {
          const id = btn.dataset.wrModal;
          const doc = Store?.findNodeAndParent(id)?.node;
          if (!doc) {
            hooks.showToast?.('원본 카드가 삭제되었거나 찾을 수 없습니다. (확정 스냅샷 기록)');
            return;
          }
          modalDocId = id;
          renderPreserveScroll();
        });
      });
      container.querySelectorAll('[data-wr-open-doc]').forEach((btn) => {
        btn.addEventListener('click', () => {
          const doc = Store?.findNodeAndParent(btn.dataset.wrOpenDoc)?.node;
          if (doc) hooks.launchItemDirectly?.(doc);
        });
      });

      // ---- Swimlane Card Drag & Drop + Right-Click Context Menu ----
      const canEditSwimlane = activeTab === 'swimlane' && !usingSnap && !presentationMode;
      container.querySelectorAll('.wr-swimlane-card').forEach((cardEl) => {
        const cardId = cardEl.dataset.wrCard;
        const bucket = cardEl.dataset.wrBucket;
        const laneId = cardEl.dataset.wrLaneId;

        cardEl.addEventListener('contextmenu', (e) => {
          e.preventDefault();
          e.stopPropagation();
          if (!canEditSwimlane || !cardId) return;
          openCardContextMenu(cardId, e.clientX, e.clientY);
        });

        if (canEditSwimlane) {
          cardEl.addEventListener('dragstart', (e) => {
            closeCardContextMenu();
            draggedCardId = cardId;
            draggedFromBucket = bucket;
            draggedFromLaneId = laneId;
            cardEl.classList.add('is-dragging');
            if (e.dataTransfer) {
              e.dataTransfer.effectAllowed = 'move';
              try { e.dataTransfer.setData('text/plain', cardId); } catch (_) {}
            }
          });
          cardEl.addEventListener('dragend', () => {
            cardEl.classList.remove('is-dragging');
            draggedCardId = null;
            draggedFromBucket = null;
            draggedFromLaneId = null;
            container.querySelectorAll('.wr-drop-zone.is-drag-over').forEach((z) => z.classList.remove('is-drag-over'));
          });
        }
      });

      if (canEditSwimlane) {
        container.querySelectorAll('.wr-drop-zone').forEach((zone) => {
          zone.addEventListener('dragover', (e) => {
            if (!draggedCardId) return;
            e.preventDefault();
            if (e.dataTransfer) e.dataTransfer.dropEffect = 'move';
            zone.classList.add('is-drag-over');
          });
          zone.addEventListener('dragenter', (e) => {
            if (!draggedCardId) return;
            e.preventDefault();
            zone.classList.add('is-drag-over');
          });
          zone.addEventListener('dragleave', (e) => {
            if (!zone.contains(e.relatedTarget)) {
              zone.classList.remove('is-drag-over');
            }
          });
          zone.addEventListener('drop', (e) => {
            e.preventDefault();
            zone.classList.remove('is-drag-over');
            const targetCol = zone.dataset.wrDropCol;
            const targetLane = zone.dataset.wrDropLane;
            const movingId = draggedCardId || (e.dataTransfer ? e.dataTransfer.getData('text/plain') : '');
            if (!movingId || !targetCol) return;
            if (targetCol === draggedFromBucket && targetLane === draggedFromLaneId) return;
            moveCardToColumnAndLane(movingId, targetCol, targetLane);
          });
        });
      }

      // ---- Data Sheet Controls ----
      container.querySelector('#wr-sheet-group')?.addEventListener('change', (e) => {
        sheetGroupBy = e.target.value || 'none';
        renderPreserveScroll();
      });
      container.querySelector('#wr-sheet-cols-toggle')?.addEventListener('click', () => {
        sheetColsOpen = !sheetColsOpen;
        renderPreserveScroll();
      });
      container.querySelectorAll('[data-wr-colpreset]').forEach((btn) => {
        btn.addEventListener('click', () => {
          const list = COL_PRESETS[btn.dataset.wrColpreset] || COL_PRESETS.meeting;
          selectedCols.clear();
          list.forEach((k) => selectedCols.add(k));
          saveSelectedCols(selectedCols);
          renderPreserveScroll();
        });
      });
      container.querySelectorAll('[data-wr-col]').forEach((chk) => {
        chk.addEventListener('change', () => {
          if (chk.checked) selectedCols.add(chk.dataset.wrCol);
          else if (selectedCols.size > 1) selectedCols.delete(chk.dataset.wrCol);
          saveSelectedCols(selectedCols);
          renderPreserveScroll();
        });
      });
      container.querySelectorAll('[data-wr-sheet-sort]').forEach((th) => {
        th.addEventListener('click', (e) => {
          const k = th.dataset.wrSheetSort;
          const existingIdx = sheetSorts.findIndex((s) => s.key === k);
          if (e.shiftKey) {
            if (existingIdx >= 0) sheetSorts[existingIdx].asc = !sheetSorts[existingIdx].asc;
            else sheetSorts.push({ key: k, asc: true });
          } else {
            if (existingIdx === 0 && sheetSorts.length === 1) sheetSorts[0].asc = !sheetSorts[0].asc;
            else sheetSorts = [{ key: k, asc: true }];
          }
          renderPreserveScroll();
        });
      });
      container.querySelector('#wr-copy-md')?.addEventListener('click', () => {
        const activeCols = COLUMNS_DEF.filter((c) => selectedCols.has(c.key));
        copySheetMarkdown(buildSheetRows(liveData), activeCols, `${liveData.doneRange[0]} ~ ${liveData.upcomingRange[1]}`);
      });
      container.querySelector('#wr-export-csv')?.addEventListener('click', () => {
        const activeCols = COLUMNS_DEF.filter((c) => selectedCols.has(c.key));
        exportSheetCsv(buildSheetRows(liveData), activeCols, `${liveData.doneRange[0]}_${liveData.upcomingRange[1]}`);
      });

      // ---- Archive Tab Controls ----
      container.querySelector('#wr-arch-year')?.addEventListener('change', (e) => {
        archiveYear = Number(e.target.value) || today.getFullYear();
        if (archivePreset !== '3m' && archivePreset !== 'custom') applyArchivePreset(archivePreset);
        renderPreserveScroll();
      });
      container.querySelectorAll('[data-wr-arch-preset]').forEach((btn) => {
        btn.addEventListener('click', () => {
          applyArchivePreset(btn.dataset.wrArchPreset);
          renderPreserveScroll();
        });
      });
      container.querySelector('#wr-arch-start')?.addEventListener('change', (e) => {
        archivePreset = 'custom';
        archiveStartYmd = e.target.value || archiveStartYmd;
        renderPreserveScroll();
      });
      container.querySelector('#wr-arch-end')?.addEventListener('change', (e) => {
        archivePreset = 'custom';
        archiveEndYmd = e.target.value || archiveEndYmd;
        renderPreserveScroll();
      });
      container.querySelectorAll('[data-wr-comp-filter]').forEach((btn) => {
        btn.addEventListener('click', () => {
          const tag = btn.dataset.wrCompFilter;
          archiveCompetencyFilter = archiveCompetencyFilter === tag ? '' : tag;
          renderPreserveScroll();
        });
      });
      container.querySelector('#wr-arch-comp-clear')?.addEventListener('click', () => {
        archiveCompetencyFilter = '';
        renderPreserveScroll();
      });
      container.querySelectorAll('[data-wr-snap-inspect]').forEach((btn) => {
        btn.addEventListener('click', () => {
          const wk = btn.dataset.wrSnapInspect;
          archiveViewSnapshotKey = archiveViewSnapshotKey === wk ? '' : wk;
          renderPreserveScroll();
        });
      });
      container.querySelectorAll('[data-wr-snap-jump]').forEach((btn) => {
        btn.addEventListener('click', () => {
          const wk = btn.dataset.wrSnapJump;
          const snap = (Store?.getWeeklySnapshots?.() || []).find((s) => s.weekKey === wk);
          const doneStart = snap?.ranges?.done?.[0] || snap?.doneRange?.[0];
          if (doneStart) {
            const parsed = parseYmd(doneStart);
            if (parsed) doneMon = getMondayOfWeek(parsed);
          }
          viewLiveWhenConfirmed = false;
          activeTab = 'swimlane';
          render();
        });
      });
      container.querySelector('#wr-snap-copy-one')?.addEventListener('click', () => {
        const snap = (Store?.getWeeklySnapshots?.() || []).find((s) => s.weekKey === archiveViewSnapshotKey);
        if (snap) copyToClipboard(buildBriefingMarkdown(snap, true), '📋 확정 스냅샷 회의 요약을 복사했습니다.');
      });
      container.querySelector('#wr-arch-copy-md')?.addEventListener('click', () => {
        const arch = buildArchiveData();
        const { md } = buildArchiveMarkdownReport(arch, { enforceAiPrivacy: false });
        copyToClipboard(md, `📄 누적 성과 리포트(${arch.highlights.length}건)를 클립보드에 복사했습니다.`);
      });
      container.querySelector('#wr-arch-print-html')?.addEventListener('click', () => {
        openPrintableArchiveHtml(buildArchiveData());
      });
      container.querySelector('#wr-arch-ai-prompt')?.addEventListener('click', () => {
        const arch = buildArchiveData();
        const { md, excludedHidden } = buildArchiveMarkdownReport(arch, { enforceAiPrivacy: true });
        const prompt = [
          '아래 누적 성과 데이터를 바탕으로 분기·연간 업무 리뷰용 성과 요약 초안을 작성해 주세요.',
          '- 프로젝트별 핵심 기여도와 정량 지표를 중심으로 구조화하고, 역량별 강점을 3~5줄로 정리해 주세요.',
          '- 모든 문장은 객관적이고 전문적인 업무 성과 리뷰 어조로 작성해 주세요.',
          '',
          md
        ].join('\n');
        const note = excludedHidden > 0 ? ` (비공개 항목 ${excludedHidden}건 자동 제외됨)` : '';
        copyToClipboard(prompt, `✨ AI 성과 요약 프롬프트를 복사했습니다.${note}`);
      });

      // Close dropdowns when clicking outside inside shell
      container.querySelector('.wr-shell')?.addEventListener('click', (e) => {
        if (projDropdownOpen && !e.target.closest('.wr-proj-dd-wrap')) {
          projDropdownOpen = false;
          renderPreserveScroll();
        }
        if (exportMenuOpen && !e.target.closest('.wr-export-dd-wrap')) {
          exportMenuOpen = false;
          renderPreserveScroll();
        }
      });

      bindModalEvents();
    }

    render();

    return {
      refresh: renderPreserveScroll,
      moveCardToColumnAndLane,
      applyQuickDateToDoc,
      openCardContextMenu,
      closeCardContextMenu,
      destroy() {
        document.removeEventListener('keydown', onGlobalKeyDown);
        document.removeEventListener('mousedown', onGlobalMouseDown);
        closeCardContextMenu();
        clearActionToast();
        for (const tid of filterGraceTimers.values()) clearTimeout(tid);
        filterGraceTimers.clear();
        if (searchDebounceTimer) clearTimeout(searchDebounceTimer);
      }
    };
  }

  global.BrainWeeklyReport = {
    mountWeeklyReportApp,
    getIsoWeekKey,
    getDefaultReportDoneMonday,
    compareWithEmptyLast
  };
})(window);
