(function (global) {
  'use strict';

  const Icons = global.BrainIcons;
  const svg = (name, size = 16, cls = '') => (Icons ? Icons.svg(name, size, cls) : '');

  function esc(s) {
    return String(s ?? '')
      .replace(/&/g, '&amp;')
      .replace(/</g, '&lt;')
      .replace(/>/g, '&gt;')
      .replace(/"/g, '&quot;');
  }

  function formatRelativeTime(ts) {
    const n = Number(ts || 0);
    if (!n) return '방금 전';
    const diffSec = Math.max(0, Math.floor((Date.now() - n) / 1000));
    if (diffSec < 60) return '방금 전';
    const mins = Math.floor(diffSec / 60);
    if (mins < 60) return `${mins}분 전`;
    const hours = Math.floor(mins / 60);
    if (hours < 24) return `${hours}시간 전`;
    const days = Math.floor(hours / 24);
    if (days < 30) return `${days}일 전`;
    const d = new Date(n);
    return `${d.getMonth() + 1}월 ${d.getDate()}일`;
  }

  function getGreeting(now = new Date()) {
    const h = now.getHours();
    if (h >= 5 && h < 12) return '좋은 아침이에요';
    if (h >= 12 && h < 18) return '좋은 오후예요';
    return '좋은 저녁이에요';
  }

  function getKoreanFullDate(now = new Date()) {
    return now.toLocaleDateString('ko-KR', {
      year: 'numeric',
      month: 'long',
      day: 'numeric',
      weekday: 'long'
    });
  }

  function computeDdayInfo(dueDateStr) {
    if (!dueDateStr) return { text: '미지정', days: null, urgent: false, overdue: false };
    const m = String(dueDateStr).match(/^(\d{4})-(\d{2})-(\d{2})$/);
    if (!m) return { text: '미지정', days: null, urgent: false, overdue: false };
    const today = new Date();
    const t0 = new Date(today.getFullYear(), today.getMonth(), today.getDate()).getTime();
    const target = new Date(Number(m[1]), Number(m[2]) - 1, Number(m[3])).getTime();
    const days = Math.round((target - t0) / 86400000);
    if (days < 0) return { text: `D+${Math.abs(days)}`, days, urgent: true, overdue: true };
    if (days === 0) return { text: 'D-Day', days: 0, urgent: true, overdue: false };
    return { text: `D-${days}`, days, urgent: days <= 7, overdue: false };
  }

  function isThisMonth(ts) {
    if (!ts) return false;
    const d = new Date(Number(ts));
    const now = new Date();
    return d.getFullYear() === now.getFullYear() && d.getMonth() === now.getMonth();
  }

  function mountParaDashboard(hooks) {
    const Store = global.BrainStore;
    const gtd = global.BrainGtdSecondBrain
      ? global.BrainGtdSecondBrain.createGtdSecondBrain(hooks)
      : null;
    const projectWorkspace = global.BrainProjectWorkspace
      ? global.BrainProjectWorkspace.createProjectWorkspace({
          ...hooks,
          openExtractModal: (doc) => gtd?.openExtractModal(doc),
          openCardPropertiesModal: (doc, cb) => gtd?.openCardPropertiesModal(doc, cb || renderAll)
        })
      : null;

    let googleCalendarInstance = null;
    function getGoogleCalendar() {
      if (!googleCalendarInstance && global.BrainGoogleCalendar) {
        googleCalendarInstance = global.BrainGoogleCalendar.createGoogleCalendar({
          ...hooks,
          openCardProps: (doc) => openCardProps(doc),
          onDataChanged: () => renderAll(),
          getAllVisibleDocs: () => getAllVisibleDocs(),
          openProjectDetail,
          onBackHome: () => {
            activeView = 'home';
            renderAll();
          }
        });
      }
      return googleCalendarInstance;
    }

    function openGoogleCalendarWindow() {
      const cal = getGoogleCalendar();
      if (!cal) return;
      if (global.BrainWindowManager && typeof global.BrainWindowManager.openWindow === 'function') {
        const host = document.createElement('div');
        host.className = 'gcal-os-window-host';
        host.style.cssText = 'height:100%; overflow:auto; padding:10px 12px; background:var(--bg-canvas);';
        global.BrainWindowManager.openWindow({
          id: 'win-google-calendar',
          title: '구글 캘린더 · 실시간 일정표',
          icon: '📅',
          meta: '일 · 주 · 월 블럭 일정 및 드래그 배치',
          width: Math.min(1200, window.innerWidth - 60),
          height: Math.min(760, window.innerHeight - 64),
          contentEl: host
        });
        cal.renderCalendarView(host);
        return;
      }
      activeView = 'calendar';
      renderAll();
    }

    function openGanttWindow(opts = {}) {
      if (global.BrainWindowManager && typeof global.BrainWindowManager.openWindow === 'function') {
        const host = document.createElement('div');
        host.className = 'sb-gantt-os-window-host';
        host.style.cssText = 'height:100%; display:flex; flex-direction:column; padding:10px 12px; background:var(--bg-canvas); overflow:hidden; box-sizing:border-box;';
        global.BrainWindowManager.openWindow({
          id: opts.fixedProjectId ? `win-gantt-${opts.fixedProjectId}` : 'win-unified-gantt',
          title: opts.title || '계층 간트차트 · 마일스톤',
          icon: '📊',
          meta: '자유 크기 조절 · 과거/미래 기간 · L1/L2 테두리',
          width: Math.min(1320, window.innerWidth - 48),
          height: Math.min(820, window.innerHeight - 56),
          contentEl: host
        });
        renderUnifiedGantt(host, { ...opts, inWindow: true });
        return;
      }
      activeView = 'master-gantt';
      renderAll();
    }

    const INBOX_ALLOWED_EXT_RE = /\.(pptx?|xlsx?|xlsm|csv|md|markdown|docx?|hwpx?|pdf|html?)$/i;
    function isInboxAllowedDoc(doc) {
      if (!doc || doc.type !== 'doc') return false;
      if (hooks.isSpreadsheetItem?.(doc)) return true;
      const dMime = String(doc.driveFile?.mimeType || '').toLowerCase();
      if (dMime === 'application/vnd.google-apps.document' || dMime === 'application/vnd.google-apps.spreadsheet' || dMime === 'application/vnd.google-apps.presentation') return true;
      const name = String(doc.name || '').trim();
      if (!name) return false;
      // 확장자가 있는 파일은 문서 확장자(pptx, xlsx, md, doc/docx, hwp/hwpx, pdf, html 등)만 수신함에 표시
      // (.js, .css, .json, .ps1, .bat 등 코드/시스템 파일은 탐색기에서만 표시)
      if (/\.[a-z0-9]{1,10}$/i.test(name)) {
        return INBOX_ALLOWED_EXT_RE.test(name);
      }
      // 확장자 없는 일반 메모/할일 카드는 허용
      return true;
    }

    function computeInboxPeriodBuckets() {
      const todayYmd = hooks.getTodayYMD();
      if (global.BrainViewEngine && typeof global.BrainViewEngine.getInboxPeriodBuckets === 'function') {
        return global.BrainViewEngine.getInboxPeriodBuckets(getAllVisibleDocs(), todayYmd);
      }
      const [ty, tm, td] = todayYmd.split('-').map(Number);
      const tMs = Date.UTC(ty, tm - 1, td);
      const toYmd = (ms) => {
        const d = new Date(ms);
        return `${d.getUTCFullYear()}-${String(d.getUTCMonth() + 1).padStart(2, '0')}-${String(d.getUTCDate()).padStart(2, '0')}`;
      };
      const tomorrowYmd = toYmd(tMs + 86400000);
      const weekEndYmd = toYmd(tMs + 7 * 86400000);
      const openDocs = getAllVisibleDocs().filter((d) => !d.completed && isInboxAllowedDoc(d));

      const overdueDocs = openDocs
        .filter((d) => {
          const r = Store.getCardRole(d);
          if (r === 'R' || r === 'S') return false;
          return Boolean(d.endDate && d.endDate < todayYmd);
        })
        .sort((a, b) => String(a.endDate || '').localeCompare(String(b.endDate || '')));

      const todayDocs = openDocs.filter((d) => {
        const s = d.startDate || '';
        const e = d.endDate || '';
        if (s && e) return todayYmd >= s && todayYmd <= e;
        return s === todayYmd || e === todayYmd;
      });

      const tomorrowDocs = openDocs.filter((d) => {
        const s = d.startDate || '';
        const e = d.endDate || '';
        if (s && e) return tomorrowYmd >= s && tomorrowYmd <= e;
        return s === tomorrowYmd || e === tomorrowYmd;
      });

      const weekDocs = openDocs.filter((d) => {
        const s = d.startDate || '';
        const e = d.endDate || '';
        if (s && e) return s <= weekEndYmd && e >= todayYmd;
        const single = e || s;
        return Boolean(single && single >= todayYmd && single <= weekEndYmd);
      });

      const toLocalYmd = (ts) => {
        const n = Number(ts);
        if (!n || Number.isNaN(n)) return '';
        const dt = new Date(n);
        return `${dt.getFullYear()}-${String(dt.getMonth() + 1).padStart(2, '0')}-${String(dt.getDate()).padStart(2, '0')}`;
      };
      // 지정/미지정 여부와 관계없이 오늘 추가된 모든 메모·문서 (구글드라이브 오늘 추가/수정된 .md 포함 · 최신순)
      const parseIsoMs = (iso) => {
        if (!iso) return 0;
        const ms = Date.parse(iso);
        return Number.isFinite(ms) ? ms : 0;
      };
      const todayAddedDocs = getAllVisibleDocs()
        .filter((d) => {
          if (!d || d.name === 'AI_매니저_DB_인덱스.md' || !isInboxAllowedDoc(d)) return false;
          if (d.sourceGoogleCalendar || d.sourceGoogleTasks) return false;
          const cMs = parseIsoMs(d.driveCreatedTime);
          if (cMs) return toLocalYmd(cMs) === todayYmd;
          if (d.createdAt) return toLocalYmd(d.createdAt) === todayYmd;
          return false;
        })
        .sort((a, b) => Math.max(Number(b.createdAt || 0), parseIsoMs(b.driveCreatedTime)) - Math.max(Number(a.createdAt || 0), parseIsoMs(a.driveCreatedTime)));

      // 진행 중 프로젝트에 속하지만 다음행동 또는 기간이 미지정인 항목 (자료 R/S 제외)
      const activeProjIdSet = new Set(Store.getParaEntities('project', { onlyActive: true }).map((p) => p.id));
      const missingPlanDocs = openDocs
        .filter((d) => {
          if (!d || d.name === 'AI_매니저_DB_인덱스.md') return false;
          const r = Store.getCardRole(d);
          if (r === 'R' || r === 'S') return false;
          const rels = Store.getRelationsForNode(d.id);
          const inActiveProj = (rels.projects || []).some((x) => x.node && activeProjIdSet.has(x.node.id));
          if (!inActiveProj) return false;
          const hasNextAction = Array.isArray(d.nextActions) && d.nextActions.some((a) => a && !a.done && String(a.text || '').trim());
          const hasPeriod = Boolean((d.startDate && String(d.startDate).trim()) || (d.endDate && String(d.endDate).trim()));
          return !hasNextAction || !hasPeriod;
        })
        .sort((a, b) => (Number(b.updatedAt || b.createdAt || 0) - Number(a.updatedAt || a.createdAt || 0)));

      return { todayYmd, tomorrowYmd, weekEndYmd, overdueDocs, todayDocs, tomorrowDocs, weekDocs, todayAddedDocs, missingPlanDocs };
    }

    function formatPeriodBadgeHtml(doc, todayYmd) {
      const s = doc.startDate || '';
      const e = doc.endDate || '';
      if (!s && !e) return '';
      const fmt = (ymd) => ymd.slice(5).replace('-', '/');
      if (!doc.completed && e && e < todayYmd) {
        return `<span class="sb-period-pill is-overdue">⚠️ 기간지남 · ${esc(fmt(e))}</span>`;
      }
      if (s && e && s !== e) {
        return `<span class="sb-period-pill">📅 ${esc(fmt(s))} ~ ${esc(fmt(e))}</span>`;
      }
      return `<span class="sb-period-pill">📅 ${esc(fmt(e || s))}</span>`;
    }

    function formatNextActionEnergyHtml(doc) {
      const openActions = (Array.isArray(doc?.nextActions) ? doc.nextActions : [])
        .filter((a) => !a.done && String(a.text || '').trim());
      const firstAct = openActions[0] || null;
      const energy = firstAct?.energy || doc?.gtdEnergy || '';
      if (!firstAct && !energy) return '';
      const extraCnt = openActions.length > 1 ? ` +${openActions.length - 1}` : '';
      const energyCls = energy.includes('높') ? 'is-high' : (energy.includes('낮') ? 'is-low' : 'is-mid');
      return `
        <div class="sb-inbox-gtd-meta">
          ${firstAct ? `<span class="sb-inbox-na-pill" title="다음 행동">▶ ${esc(firstAct.text)}${extraCnt}</span>` : ''}
          ${energy ? `<span class="sb-inbox-energy-pill ${energyCls}" title="에너지">⚡ ${esc(energy.replace(/^@/, ''))}</span>` : ''}
        </div>
      `;
    }

    function openCardProps(doc) {
      if (!doc) return;
      if (gtd && typeof gtd.openCardPropertiesModal === 'function') {
        gtd.openCardPropertiesModal(doc, renderAll);
      } else {
        hooks.launchItemDirectly(doc);
      }
    }

    let activeView = 'home'; // 'home' (오늘) | 'status-board' | 'inbox' | 'next-actions' | 'calendar' | 'project' | 'project-detail' | 'task-detail' | 'master-gantt' | 'area' | 'resource' | 'archive' | 'review' | 'history'
    let statusBoardSubTab = 'board'; // 'board' | 'slim-gantt'
    let statusBoardDoneExpanded = false;
    function isLocalHostEnv() {
      if (document.body?.classList?.contains('is-local-access')) return true;
      const proto = String(window.location?.protocol || '').toLowerCase();
      const host = String(window.location?.hostname || '').toLowerCase();
      if (proto === 'file:') return true;
      if (!host || host === 'localhost' || host === '127.0.0.1' || host === '::1' || host === '0.0.0.0') return true;
      if (/^(192\.168\.|10\.|172\.(1[6-9]|2\d|3[01])\.)/.test(host) || host.endsWith('.local')) return true;
      return false;
    }
    let activeProjectId = null;
    let activeTaskDocId = null;
    let inboxTab = 'all';    // 'all' | 'overdue' | 'today' | 'tomorrow' | 'week' | 'memos' | 'files' | 'tasks' | 'done'
    let homeInboxTab = 'unclassified'; // 'unclassified' | 'all' | 'todayAdded' | 'noDateOrOverdue' | 'today' | 'tomorrow' | 'week'
    let homeInboxTagFilter = '';
    const CORE_ROLLOVER_KEY = 'sb_last_core_rollover_ymd_v1';
    const COMPANY_EMAIL_KEY = 'sb_company_email_v1';

    function getDocTagList(doc) {
      if (!doc) return [];
      const set = new Set();
      if (Array.isArray(doc.customTags)) {
        doc.customTags.forEach((t) => {
          const c = String(t || '').trim().replace(/^#+/, '');
          if (c) set.add(c);
        });
      }
      const rawTag = String(doc.tag || '');
      const re = /#([^\s#,;]+)/g;
      let m;
      while ((m = re.exec(rawTag)) !== null) {
        const c = String(m[1] || '').trim();
        if (c) set.add(c);
      }
      return Array.from(set);
    }

    const RECENT_PROJ_MENTION_KEY = 'sb_recent_project_mentions_v1';

    function loadRecentProjectMentions() {
      try {
        const raw = localStorage.getItem(RECENT_PROJ_MENTION_KEY);
        const parsed = raw ? JSON.parse(raw) : [];
        if (!Array.isArray(parsed)) return [];
        return parsed.filter((x) => x && (x.id || x.name));
      } catch (_) {
        return [];
      }
    }

    function recordRecentProjectMention(projOrId) {
      if (!projOrId) return;
      const id = typeof projOrId === 'string' ? projOrId.trim() : String(projOrId.id || '').trim();
      const name = typeof projOrId === 'object' ? String(projOrId.name || projOrId.title || '').trim() : '';
      if (!id && !name) return;
      const list = loadRecentProjectMentions().filter((x) => {
        if (id && x.id) return x.id !== id;
        if (name && x.name) return x.name.toLowerCase() !== name.toLowerCase();
        return true;
      });
      list.unshift({ id, name, at: Date.now() });
      try {
        localStorage.setItem(RECENT_PROJ_MENTION_KEY, JSON.stringify(list.slice(0, 40)));
      } catch (_) {}
    }

    function getRecentProjectMentionRankMap() {
      const list = loadRecentProjectMentions();
      const byId = new Map();
      const byName = new Map();
      list.forEach((entry, idx) => {
        if (entry.id && !byId.has(entry.id)) byId.set(entry.id, idx);
        const nm = String(entry.name || '').trim().toLowerCase();
        if (nm && !byName.has(nm)) byName.set(nm, idx);
      });
      return { byId, byName };
    }

    function sortProjectsByRecentMention(projs) {
      const arr = Array.isArray(projs) ? projs.slice() : [];
      if (arr.length <= 1) return arr;
      const { byId, byName } = getRecentProjectMentionRankMap();
      if (byId.size === 0 && byName.size === 0) return arr;
      const rankOf = (p) => {
        if (!p) return Infinity;
        if (p.id && byId.has(p.id)) return byId.get(p.id);
        const nm = String(p.name || p.title || '').trim().toLowerCase();
        if (nm && byName.has(nm)) return byName.get(nm);
        return Infinity;
      };
      return arr
        .map((p, idx) => ({ p, idx, rank: rankOf(p) }))
        .sort((a, b) => (a.rank !== b.rank ? a.rank - b.rank : a.idx - b.idx))
        .map((x) => x.p);
    }

    function isProjectRecentlyMentioned(proj) {
      if (!proj) return false;
      const { byId, byName } = getRecentProjectMentionRankMap();
      if (proj.id && byId.has(proj.id)) return true;
      const nm = String(proj.name || proj.title || '').trim().toLowerCase();
      return Boolean(nm && byName.has(nm));
    }

    function extractProjectMentionsAndStrip(rawText, opts = {}) {
      const text = String(rawText || '');
      if (!text.includes('@')) return { cleanText: text, matchedProjects: [], createdProjects: [] };
      const createIfMissing = Boolean(opts && opts.createIfMissing);
      const activeProjs = (Store.getParaEntities('project', { onlyActive: true }) || []).slice();
      const matchedMap = new Map();
      const createdProjects = [];
      let out = text;

      const isValidAutoProjectName = (rawName, bracketed = false) => {
        const s = String(rawName || '').trim();
        if (s.length < (bracketed ? 1 : 2) || s.length > 40) return false;
        if (/^\d+$/.test(s)) return false;
        if (/(?:https?:\/\/|www\.|\.(?:com|net|org|kr|io|co|jp|dev|app)\b)/i.test(s)) return false;
        if (/[\\/:*?"<>|=]/.test(s)) return false;
        return true;
      };

      const findOrCreateProject = (rawName, bracketed = false) => {
        const cleanName = String(rawName || '').trim();
        if (!cleanName) return null;
        const key = cleanName.toLowerCase();
        let hit = bracketed
          ? (activeProjs.find((p) => String(p.name || '').trim().toLowerCase() === key)
            || activeProjs.find((p) => String(p.name || '').trim().toLowerCase().includes(key)))
          : (activeProjs.find((p) => String(p.name || '').trim().toLowerCase().replace(/\s+/g, '') === key)
            || activeProjs.find((p) => String(p.name || '').trim().toLowerCase().startsWith(key)));
        if (!hit && createIfMissing && typeof Store.declareParaEntity === 'function' && isValidAutoProjectName(cleanName, bracketed)) {
          hit = Store.declareParaEntity({
            paraType: 'project',
            name: cleanName,
            status: 'active'
          });
          if (hit) {
            if (!activeProjs.some((p) => p.id === hit.id)) activeProjs.push(hit);
            createdProjects.push(hit);
          }
        }
        return hit || null;
      };

      // 1) @[프로젝트명] 형식 우선 추출
      out = out.replace(/@\[([^\]]+)\]/g, (full, inner) => {
        const hit = findOrCreateProject(inner, true);
        if (hit) {
          matchedMap.set(hit.id, hit);
          return '';
        }
        return full;
      });

      // 2) @프로젝트명 (공백 없는 단일 토큰) 보조 추출
      out = out.replace(/(^|\s)@([^\s@\[\],.;:!?]{2,30})/g, (full, lead, token) => {
        const hit = findOrCreateProject(token, false);
        if (hit) {
          matchedMap.set(hit.id, hit);
          return lead;
        }
        return full;
      });

      const matchedProjects = Array.from(matchedMap.values());
      matchedProjects.forEach((p) => recordRecentProjectMention(p));

      return {
        cleanText: out.replace(/[ \t]{2,}/g, ' ').replace(/\n{3,}/g, '\n\n').trim(),
        matchedProjects,
        createdProjects
      };
    }

    function extractDateHashtagsAndStrip(rawText, baseTodayYmd = '') {
      const text = String(rawText || '');
      if (!text.includes('#')) return { cleanText: text, startDate: '', endDate: '', matchedRaw: '' };
      const todayYmd = (baseTodayYmd && /^\d{4}-\d{2}-\d{2}$/.test(baseTodayYmd))
        ? baseTodayYmd
        : (typeof hooks.getTodayYMD === 'function' ? hooks.getTodayYMD() : (() => {
            const d = new Date();
            return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`;
          })());
      const shiftYmd = (ymd, deltaDays) => {
        const dt = new Date(`${ymd}T12:00:00`);
        if (Number.isNaN(dt.getTime())) return ymd;
        dt.setDate(dt.getDate() + Number(deltaDays || 0));
        return `${dt.getFullYear()}-${String(dt.getMonth() + 1).padStart(2, '0')}-${String(dt.getDate()).padStart(2, '0')}`;
      };
      const baseYear = Number(todayYmd.slice(0, 4)) || new Date().getFullYear();

      const resolveDateAtom = (rawAtom) => {
        let tok = String(rawAtom || '').trim().replace(/^#+/, '');
        if (tok.startsWith('(') && tok.endsWith(')')) tok = tok.slice(1, -1).trim();
        if (!tok) return '';
        if (tok === '오늘') return todayYmd;
        if (tok === '내일') return shiftYmd(todayYmd, 1);
        if (tok === '모레') return shiftYmd(todayYmd, 2);
        if (tok === '글피') return shiftYmd(todayYmd, 3);
        if (tok === '어제') return shiftYmd(todayYmd, -1);
        const dm = tok.match(/^[dD]([+-]?)(\d{1,3})$/);
        if (dm) {
          const sign = dm[1] === '-' ? -1 : 1;
          return shiftYmd(todayYmd, sign * Number(dm[2]));
        }
        // 6자리 YYMMDD (예: 261211 -> 2026-12-11)
        const yymmdd = tok.match(/^(\d{2})(\d{2})(\d{2})$/);
        if (yymmdd) {
          const yy = 2000 + Number(yymmdd[1]);
          const mm = Number(yymmdd[2]);
          const dd = Number(yymmdd[3]);
          if (mm >= 1 && mm <= 12 && dd >= 1 && dd <= 31) {
            return `${yy}-${String(mm).padStart(2, '0')}-${String(dd).padStart(2, '0')}`;
          }
        }
        // 8자리 YYYYMMDD (예: 20261211 -> 2026-12-11)
        const yyyymmdd = tok.match(/^(\d{4})(\d{2})(\d{2})$/);
        if (yyyymmdd) {
          const mm = Number(yyyymmdd[2]);
          const dd = Number(yyyymmdd[3]);
          if (mm >= 1 && mm <= 12 && dd >= 1 && dd <= 31) {
            return `${yyyymmdd[1]}-${String(mm).padStart(2, '0')}-${String(dd).padStart(2, '0')}`;
          }
        }
        // 4자리 MMDD (예: 1211 -> 올해-12-11)
        const mmdd4 = tok.match(/^(\d{2})(\d{2})$/);
        if (mmdd4) {
          const mm = Number(mmdd4[1]);
          const dd = Number(mmdd4[2]);
          if (mm >= 1 && mm <= 12 && dd >= 1 && dd <= 31) {
            return `${baseYear}-${String(mm).padStart(2, '0')}-${String(dd).padStart(2, '0')}`;
          }
        }
        const ymdM = tok.match(/^(\d{4})-(\d{1,2})-(\d{1,2})$/);
        if (ymdM) {
          const mm = Number(ymdM[2]);
          const dd = Number(ymdM[3]);
          if (mm >= 1 && mm <= 12 && dd >= 1 && dd <= 31) {
            return `${ymdM[1]}-${String(mm).padStart(2, '0')}-${String(dd).padStart(2, '0')}`;
          }
        }
        const mdSlash = tok.match(/^(\d{1,2})[./](\d{1,2})$/);
        if (mdSlash) {
          const mm = Number(mdSlash[1]);
          const dd = Number(mdSlash[2]);
          if (mm >= 1 && mm <= 12 && dd >= 1 && dd <= 31) {
            return `${baseYear}-${String(mm).padStart(2, '0')}-${String(dd).padStart(2, '0')}`;
          }
        }
        const mdKor = tok.match(/^(\d{1,2})월(\d{1,2})일$/);
        if (mdKor) {
          const mm = Number(mdKor[1]);
          const dd = Number(mdKor[2]);
          if (mm >= 1 && mm <= 12 && dd >= 1 && dd <= 31) {
            return `${baseYear}-${String(mm).padStart(2, '0')}-${String(dd).padStart(2, '0')}`;
          }
        }
        return '';
      };

      const innerDatePat = '(?:\\d{8}|\\d{6}|\\d{4}-\\d{1,2}-\\d{1,2}|\\d{4}|\\d{1,2}[./]\\d{1,2}|\\d{1,2}월\\d{1,2}일|오늘|내일|모레|글피|어제|[dD][+-]?\\d{1,3})';
      const parenAtomPat = `\\(${innerDatePat}\\)`;
      const bareAtomPat = '(?:오늘|내일|모레|글피|어제|[dD][+-]?\\d{1,3}|\\d{4}-\\d{1,2}-\\d{1,2}|\\d{1,2}[./]\\d{1,2}|\\d{1,2}월\\d{1,2}일)';
      let startDate = '';
      let endDate = '';
      let matchedRaw = '';
      let out = text;

      // 0) 괄호 날짜 범위 우선: #(261211)-#(261220), #(261211)~#(261220), #(261211)-(261220)
      const parenRangeRe = new RegExp(`(^|\\s)#(${parenAtomPat})\\s*[-~]\\s*#?(${parenAtomPat})(?=\\s|$|[,.;:!?\\)\\]])`, 'g');
      out = out.replace(parenRangeRe, (full, lead, leftAtom, rightAtom) => {
        const s = resolveDateAtom(leftAtom);
        const e = resolveDateAtom(rightAtom);
        if (s && e) {
          if (!startDate) {
            if (e >= s) { startDate = s; endDate = e; }
            else { startDate = e; endDate = s; }
            matchedRaw = full.trim();
          }
          return lead;
        }
        return full;
      });

      // 0-b) 괄호 단일 날짜: #(261211), #(20261211), #(1211)
      const parenSingleRe = new RegExp(`(^|\\s)#(${parenAtomPat})(?=\\s|$|[,.;:!?\\)\\]])`, 'g');
      out = out.replace(parenSingleRe, (full, lead, atom) => {
        const d = resolveDateAtom(atom);
        if (d) {
          if (!startDate) {
            startDate = d;
            endDate = d;
            matchedRaw = full.trim();
          }
          return lead;
        }
        return full;
      });

      // 1) 기존 범위 형식: #오늘~#내일, #오늘~내일, #D0~D10, #D0~#D10, #오늘 ~ #D3 등
      const rangeRe = new RegExp(`(^|\\s)#(${bareAtomPat})\\s*~\\s*#?(${bareAtomPat})(?=\\s|$|[,.;:!?\\)\\]])`, 'g');
      out = out.replace(rangeRe, (full, lead, leftAtom, rightAtom) => {
        const s = resolveDateAtom(leftAtom);
        const e = resolveDateAtom(rightAtom);
        if (s && e) {
          if (!startDate) {
            if (e >= s) {
              startDate = s;
              endDate = e;
            } else {
              startDate = e;
              endDate = s;
            }
            matchedRaw = full.trim();
          }
          return lead;
        }
        return full;
      });

      // 2) 기존 단일 형식: #오늘, #내일, #D0, #D3, #D+5, #12/25 등
      const singleRe = new RegExp(`(^|\\s)#(${bareAtomPat})(?=\\s|$|[,.;:!?\\)\\]])`, 'g');
      out = out.replace(singleRe, (full, lead, atom) => {
        const d = resolveDateAtom(atom);
        if (d) {
          if (!startDate) {
            startDate = d;
            endDate = d;
            matchedRaw = full.trim();
          }
          return lead;
        }
        return full;
      });

      return {
        cleanText: out.replace(/[ \t]{2,}/g, ' ').replace(/\n{3,}/g, '\n\n').trim(),
        startDate,
        endDate,
        matchedRaw
      };
    }

    function extractTimeHashtagsAndStrip(rawText) {
      const text = String(rawText || '');
      if (!text.includes('#')) return { cleanText: text, startTime: '', endTime: '', matchedRaw: '' };
      const parseTimeAtom = (raw) => {
        let tok = String(raw || '').trim().replace(/^#+/, '');
        if (tok.startsWith('(') && tok.endsWith(')')) tok = tok.slice(1, -1).trim();
        let m = tok.match(/^(\d{1,2}):(\d{2})$/);
        if (m) {
          const hh = Number(m[1]), mm = Number(m[2]);
          if (hh >= 0 && hh <= 23 && mm >= 0 && mm <= 59) return `${String(hh).padStart(2, '0')}:${String(mm).padStart(2, '0')}`;
        }
        m = tok.match(/^(\d{1,2})시(?:(\d{1,2})분?)?$/);
        if (m) {
          const hh = Number(m[1]), mm = Number(m[2] || 0);
          if (hh >= 0 && hh <= 23 && mm >= 0 && mm <= 59) return `${String(hh).padStart(2, '0')}:${String(mm).padStart(2, '0')}`;
        }
        return '';
      };
      const tPat = '(?:\\(?\\d{1,2}:\\d{2}\\)?|\\(?\\d{1,2}시(?:\\d{1,2}분?)?\\)?)';
      let startTime = '';
      let endTime = '';
      let matchedRaw = '';
      let out = text;

      const tRangeRe = new RegExp(`(^|\\s)#(${tPat})\\s*[-~]\\s*#?(${tPat})(?=\\s|$|[,.;:!?\\)\\]])`, 'g');
      out = out.replace(tRangeRe, (full, lead, a, b) => {
        const st = parseTimeAtom(a);
        const en = parseTimeAtom(b);
        if (st && en) {
          if (!startTime) { startTime = st; endTime = en; matchedRaw = full.trim(); }
          return lead;
        }
        return full;
      });

      const tSingleRe = new RegExp(`(^|\\s)#(${tPat})(?=\\s|$|[,.;:!?\\)\\]])`, 'g');
      out = out.replace(tSingleRe, (full, lead, a) => {
        const st = parseTimeAtom(a);
        if (st) {
          if (!startTime) { startTime = st; matchedRaw = full.trim(); }
          return lead;
        }
        return full;
      });

      return {
        cleanText: out.replace(/[ \t]{2,}/g, ' ').replace(/\n{3,}/g, '\n\n').trim(),
        startTime,
        endTime,
        matchedRaw
      };
    }

    let projMentionPopEl = null;
    function closeProjMentionPop() {
      if (projMentionPopEl) projMentionPopEl.style.display = 'none';
    }

    function attachProjectMentionAutocomplete(inputEl, opts = {}) {
      if (!inputEl || inputEl.dataset.projMentionBound === '1') return;
      inputEl.dataset.projMentionBound = '1';
      const locationOnly = Boolean(opts && opts.locationOnly);
      let activeIdx = 0;
      let curMatches = [];
      let curMode = 'project'; // 'project' | 'location'
      let curTokenStart = -1;
      let curCaret = -1;

      let vvBound = false;
      const positionPop = () => {
        if (!projMentionPopEl || projMentionPopEl.style.display === 'none') return;
        const isMobile = window.innerWidth <= 768 || (window.matchMedia && window.matchMedia('(pointer: coarse)').matches);
        const vv = window.visualViewport;
        const vvTop = vv ? vv.offsetTop : 0;
        const vvLeft = vv ? vv.offsetLeft : 0;
        const vvH = vv ? vv.height : window.innerHeight;
        const vvW = vv ? vv.width : window.innerWidth;

        if (isMobile) {
          projMentionPopEl.classList.add('is-mobile-dock');
          const maxPopH = Math.min(185, Math.max(96, Math.floor(vvH * 0.42)));
          projMentionPopEl.style.maxHeight = `${maxPopH}px`;
          projMentionPopEl.style.width = `${Math.max(220, Math.floor(vvW - 16))}px`;
          projMentionPopEl.style.minWidth = '0';
          projMentionPopEl.style.left = `${Math.round(vvLeft + 8)}px`;
          const actualH = Math.min(maxPopH, projMentionPopEl.offsetHeight || 130);
          const dockTop = Math.max(vvTop + 8, Math.round(vvTop + vvH - actualH - 8));
          projMentionPopEl.style.top = `${dockTop}px`;
          return;
        }

        projMentionPopEl.classList.remove('is-mobile-dock');
        projMentionPopEl.style.maxHeight = '240px';
        projMentionPopEl.style.width = '';
        const rect = inputEl.getBoundingClientRect();
        const popH = projMentionPopEl.offsetHeight || 180;
        const spaceBelow = (vvTop + vvH) - rect.bottom;
        const top = spaceBelow >= popH + 10 ? rect.bottom + 4 : Math.max(vvTop + 8, rect.top - popH - 4);
        const left = Math.min(vvLeft + vvW - 270, Math.max(vvLeft + 8, rect.left));
        projMentionPopEl.style.left = `${Math.round(left)}px`;
        projMentionPopEl.style.top = `${Math.round(top)}px`;
        projMentionPopEl.style.minWidth = `${Math.min(320, Math.max(220, rect.width * 0.75))}px`;
      };

      const ensurePop = () => {
        if (!projMentionPopEl) {
          projMentionPopEl = document.createElement('div');
          projMentionPopEl.id = 'sb-proj-mention-pop';
          projMentionPopEl.className = 'sb-proj-mention-pop';
          document.body.appendChild(projMentionPopEl);
          document.addEventListener('click', (ev) => {
            if (projMentionPopEl && projMentionPopEl.style.display !== 'none' && !projMentionPopEl.contains(ev.target) && ev.target !== inputEl) {
              closeProjMentionPop();
            }
          });
        }
        if (!vvBound && window.visualViewport) {
          vvBound = true;
          window.visualViewport.addEventListener('resize', positionPop);
          window.visualViewport.addEventListener('scroll', positionPop);
        }
        return projMentionPopEl;
      };

      const applyPick = (item) => {
        if (!item || curTokenStart < 0) return;
        const val = String(inputEl.value || '');
        const before = val.slice(0, curTokenStart);
        let after = val.slice(curCaret);
        if ((curMode === 'location' || curMode === 'action') && after.startsWith(']')) after = after.slice(1);
        let insert = '';
        if (curMode === 'location') {
          insert = locationOnly ? `![${item.name}]` : `![${item.name}] `;
        } else if (curMode === 'action') {
          insert = /\s/.test(item.name) ? `$[${item.name}] ` : `$${item.name} `;
        } else {
          recordRecentProjectMention(item);
          insert = `@[${item.name}] `;
        }
        inputEl.value = before + insert + after;
        const nextPos = before.length + insert.length;
        try { inputEl.setSelectionRange(nextPos, nextPos); } catch (_) {}
        inputEl.focus();
        inputEl.dispatchEvent(new Event('input', { bubbles: true }));
        closeProjMentionPop();
      };

      const renderPop = () => {
        const pop = ensurePop();
        if (curMatches.length === 0) {
          closeProjMentionPop();
          return;
        }
        const isMobile = window.innerWidth <= 768 || (window.matchMedia && window.matchMedia('(pointer: coarse)').matches);
        const headTitle = curMode === 'location'
          ? `📍 ![장소] 저장된 장소 지정${isMobile ? ' (탭하여 선택)' : ' (Enter 선택)'}`
          : (curMode === 'action'
            ? `⏱️ $행동 호출 · 측정 소요시간 자동 반영${isMobile ? ' (탭하여 선택)' : ' (Enter 선택)'}`
            : `🚀 @프로젝트 · 최근 호출순${isMobile ? ' (탭하여 선택)' : ' (Enter 선택)'}`);
        pop.classList.toggle('is-loc-mode', curMode === 'location');
        pop.classList.toggle('is-act-mode', curMode === 'action');
        const fmtSecShort = (sec) => {
          const s = Math.max(0, Math.round(Number(sec || 0)));
          const m = Math.floor(s / 60);
          const r = s % 60;
          if (m > 0 && r > 0) return `${m}분 ${r}초`;
          if (m > 0) return `${m}분`;
          return `${r}초`;
        };
        pop.innerHTML = `
          <div class="sb-pm-head">
            <span>${headTitle}</span>
            <button type="button" class="sb-pm-close" data-pm-close aria-label="닫기">✕</button>
          </div>
          <div class="sb-pm-list">
            ${curMatches.map((item, idx) => curMode === 'location' ? `
              <button type="button" class="sb-pm-item${idx === activeIdx ? ' is-active' : ''}" data-pm-idx="${idx}">
                <span class="sb-pm-code is-loc">📍</span>
                <span class="sb-pm-name">${esc(item.name)}${item.address && item.address !== item.name ? ` <small style="opacity:0.68; font-weight:400;">(${esc(item.address.slice(0, 26))})</small>` : ''}</span>
              </button>
            ` : (curMode === 'action' ? `
              <button type="button" class="sb-pm-item${idx === activeIdx ? ' is-active' : ''}" data-pm-idx="${idx}">
                <span class="sb-pm-code is-act">⏱️</span>
                <span class="sb-pm-name">${esc(item.name)} <small style="opacity:0.75; font-weight:600; color:#0f766e;">(${fmtSecShort(item.totalSec)})</small></span>
              </button>
            ` : `
              <button type="button" class="sb-pm-item${idx === activeIdx ? ' is-active' : ''}" data-pm-idx="${idx}">
                <span class="sb-pm-code">${esc(Store.getParaCode(item) || 'P')}</span>
                <span class="sb-pm-name">${esc(item.name)}${isProjectRecentlyMentioned(item) ? ' <span class="sb-pm-recent-tag">최근</span>' : ''}</span>
              </button>
            `)).join('')}
          </div>
        `;
        pop.style.display = 'block';
        positionPop();
        pop.querySelector('[data-pm-close]')?.addEventListener('pointerdown', (ev) => {
          ev.preventDefault();
          ev.stopPropagation();
          closeProjMentionPop();
        });
        pop.querySelectorAll('[data-pm-idx]').forEach((b) => {
          const idxNum = Number(b.dataset.pmIdx);
          b.addEventListener('mousedown', (ev) => {
            if (isMobile) return;
            ev.preventDefault();
            applyPick(curMatches[idxNum]);
          });
          b.addEventListener('click', (ev) => {
            if (!isMobile) return;
            ev.preventDefault();
            ev.stopPropagation();
            applyPick(curMatches[idxNum]);
          });
        });
      };

      const updateMention = () => {
        const val = String(inputEl.value || '');
        const pos = typeof inputEl.selectionStart === 'number' ? inputEl.selectionStart : val.length;
        const upToCaret = val.slice(0, pos);

        // 1) ![장소명] 또는 !장소명 트리거 검사 (저장된 장소 카드 자동완성)
        const locM = upToCaret.match(/(?:^|[\s(])(!\[?)([^\s@\[\]\n!]{0,24})$/);
        if (locM) {
          const prefix = locM[1]; // '!' or '!['
          const q = String(locM[2] || '').trim().toLowerCase();
          const savedPlaces = Store.getSavedLocations ? Store.getSavedLocations(hooks.isItemVisible) : [];
          const hits = savedPlaces
            .filter((p) => !q || p.name.toLowerCase().includes(q) || p.address.toLowerCase().includes(q))
            .slice(0, 12);
          if (hits.length > 0) {
            curMode = 'location';
            curTokenStart = pos - locM[2].length - prefix.length;
            curCaret = pos;
            curMatches = hits;
            activeIdx = 0;
            renderPop();
            return;
          }
        }

        if (locationOnly) {
          curMatches = [];
          curTokenStart = -1;
          closeProjMentionPop();
          return;
        }

        // 1.5) $행동명 또는 $[행동명] 트리거 검사 (저장된 행동(A) 카드 자동완성)
        const actM = upToCaret.match(/(?:^|[\s(])(\$\[?)([^\s@\[\]\$\n]{0,24})$/);
        if (actM) {
          const prefix = actM[1]; // '$' or '$['
          const q = String(actM[2] || '').trim().toLowerCase();
          const savedActions = Store.getSavedActions ? Store.getSavedActions(hooks.isItemVisible) : [];
          const hits = savedActions
            .filter((a) => !q || String(a.name || '').toLowerCase().includes(q))
            .slice(0, 12);
          if (hits.length > 0) {
            curMode = 'action';
            curTokenStart = pos - actM[2].length - prefix.length;
            curCaret = pos;
            curMatches = hits;
            activeIdx = 0;
            renderPop();
            return;
          }
        }

        // 2) @프로젝트명 트리거 검사 (최근 호출 내역 우선 정렬)
        const m = upToCaret.match(/(?:^|[\s(\[])@([^\s@\[\]\n]{0,24})$/);
        if (!m) {
          curMatches = [];
          curTokenStart = -1;
          closeProjMentionPop();
          return;
        }
        curMode = 'project';
        const q = String(m[1] || '').trim().toLowerCase();
        curTokenStart = pos - m[1].length - 1;
        curCaret = pos;
        const activeProjs = sortProjectsByRecentMention(Store.getParaEntities('project', { onlyActive: true }) || []);
        curMatches = activeProjs
          .filter((p) => {
            if (!q) return true;
            const n = String(p.name || '').toLowerCase();
            const code = String(Store.getParaCode(p) || '').toLowerCase();
            return n.includes(q) || code.includes(q);
          })
          .slice(0, 12);
        activeIdx = 0;
        renderPop();
      };

      inputEl.addEventListener('input', updateMention);
      inputEl.addEventListener('focus', () => {
        if (projMentionPopEl && projMentionPopEl.style.display !== 'none') {
          setTimeout(positionPop, 180);
        }
      });
      inputEl.addEventListener('keydown', (e) => {
        if (!projMentionPopEl || projMentionPopEl.style.display === 'none' || curMatches.length === 0) return;
        if (e.key === 'ArrowDown') {
          e.preventDefault();
          activeIdx = (activeIdx + 1) % curMatches.length;
          renderPop();
        } else if (e.key === 'ArrowUp') {
          e.preventDefault();
          activeIdx = (activeIdx - 1 + curMatches.length) % curMatches.length;
          renderPop();
        } else if (e.key === 'Enter' || e.key === 'Tab') {
          e.preventDefault();
          e.stopPropagation();
          applyPick(curMatches[activeIdx]);
        } else if (e.key === 'Escape') {
          e.preventDefault();
          closeProjMentionPop();
        }
      });
    }

    function extractActionMentionsAndStrip(text) {
      const raw = String(text || '');
      const savedActions = Store.getSavedActions ? Store.getSavedActions(hooks.isItemVisible) : [];
      if (!raw || savedActions.length === 0) {
        return { cleanText: raw.trim(), matchedActions: [], totalSec: 0, totalMins: 0 };
      }
      const matchedMap = new Map();
      const findAction = (token) => {
        const q = String(token || '').trim().toLowerCase();
        if (!q) return null;
        return savedActions.find((a) => String(a.name || '').toLowerCase() === q)
          || savedActions.find((a) => String(a.name || '').toLowerCase().startsWith(q))
          || savedActions.find((a) => String(a.name || '').toLowerCase().includes(q))
          || null;
      };
      const cleaned = raw.replace(/\$\[([^\]]+)\]|(?<=^|[\s(])\$([^\s@\[\]\$\n,.;!?]+)/g, (full, bracketed, bare) => {
        const tok = String(bracketed || bare || '').trim();
        const hit = findAction(tok);
        if (!hit) return full;
        matchedMap.set(hit.id, hit);
        return hit.name;
      }).replace(/\s{2,}/g, ' ').trim();
      const matchedActions = Array.from(matchedMap.values());
      const totalSec = matchedActions.reduce((acc, a) => acc + Math.max(0, Number(a.totalSec || 0)), 0);
      const totalMins = totalSec > 0 ? Math.max(1, Math.round(totalSec / 60)) : 0;
      return { cleanText: cleaned, matchedActions, totalSec, totalMins };
    }

    global.BrainProjectMention = {
      attach: attachProjectMentionAutocomplete,
      extractProjectMentionsAndStrip,
      extractDateHashtagsAndStrip,
      extractTimeHashtagsAndStrip,
      extractActionMentionsAndStrip,
      recordRecentProjectMention,
      sortProjectsByRecentMention,
      isProjectRecentlyMentioned
    };

    function rolloverTodayCoreIfNewDay() {
      const todayYmd = hooks.getTodayYMD();
      let lastYmd = '';
      try { lastYmd = localStorage.getItem(CORE_ROLLOVER_KEY) || ''; } catch (_) {}
      const isNewDay = Boolean(lastYmd && lastYmd < todayYmd);
      const allDocs = Store.collectAllNodes(Store.state.fileSystem).filter((n) => n && n.type === 'doc');
      let changed = false;

      allDocs.forEach((d) => {
        if (!d.isTodayCore) return;
        const assignedYmd = String(d.coreAssignedDate || '').trim();
        if (isNewDay || (assignedYmd && assignedYmd < todayYmd)) {
          d.isTodayCore = false;
          d.coreAssignedDate = '';
          Store.touchNode(d);
          changed = true;
        }
      });

      if (isNewDay) {
        const dfp = hooks.loadDfpState();
        if (Array.isArray(dfp.top3) && dfp.top3.length > 0) {
          dfp.top3 = [];
          hooks.saveDfpState(dfp);
          changed = true;
        }
      }

      if (lastYmd !== todayYmd) {
        try { localStorage.setItem(CORE_ROLLOVER_KEY, todayYmd); } catch (_) {}
      }
      if (changed) {
        Store.persistFS();
      }
    }

    let urlQuickCaptureHandled = false;
    function processUrlQuickCaptureOnce() {
      if (urlQuickCaptureHandled || typeof window === 'undefined') return;
      urlQuickCaptureHandled = true;
      try {
        const params = new URLSearchParams(window.location.search || '');
        const rawMemo = String(params.get('quick_memo') || params.get('quickmemo') || params.get('memo') || '').trim();
        if (!rawMemo) return;
        const roleParam = String(params.get('role') || '').trim().toUpperCase();
        const projParam = String(params.get('project') || '').trim().toLowerCase();
        let paraType = '';
        let paraId = '';
        if (projParam) {
          const hit = (Store.getParaEntities('project', { onlyActive: true }) || [])
            .find((p) => String(p.name || '').trim().toLowerCase().includes(projParam));
          if (hit) { paraType = 'project'; paraId = hit.id; }
        }
        captureQuickMemo({
          title: '',
          body: rawMemo,
          cardRole: ['T', 'N', 'S', 'M'].includes(roleParam) ? roleParam : 'N',
          isQuickMemo: !paraId && !roleParam,
          paraType,
          paraId
        });
        params.delete('quick_memo');
        params.delete('quickmemo');
        params.delete('memo');
        params.delete('role');
        params.delete('project');
        const nextSearch = params.toString();
        const nextUrl = `${window.location.pathname}${nextSearch ? `?${nextSearch}` : ''}${window.location.hash || ''}`;
        window.history.replaceState({}, '', nextUrl);
      } catch (_) {}
    }

    function buildTodayBriefingData() {
      const todayYmd = hooks.getTodayYMD();
      const weekday = ['일', '월', '화', '수', '목', '금', '토'][new Date().getDay()];
      const dfp = hooks.loadDfpState();
      const coreDocs = filterOutParentsWhenChildPresent(getTodayCoreCards());
      const legacyTop3 = (dfp.top3 || []).filter((t) => !t.docId || !coreDocs.some((d) => d.id === t.docId));
      const buckets = computeInboxPeriodBuckets();
      const todayDocs = filterOutParentsWhenChildPresent(buckets.todayDocs || []);
      const activeProjs = getActiveProjects();
      const tree = global.BrainViewEngine?.buildTodayTasksProjectTree
        ? global.BrainViewEngine.buildTodayTasksProjectTree(todayDocs, activeProjs)
        : { roots: [], unassignedDocs: todayDocs };
      const getProjLabel = (doc) => {
        const rels = Store.getRelationsForNode(doc.id);
        const p = (rels.projects || []).find((x) => x.node?.type === 'para-entity')?.node;
        return p ? p.name : '';
      };
      return { todayYmd, weekday, coreDocs, legacyTop3, todayDocs, tree, getProjLabel };
    }

    function buildTodayBriefingPlainText() {
      const { todayYmd, weekday, coreDocs, legacyTop3, tree, getProjLabel } = buildTodayBriefingData();
      const lines = [
        `[세컨드 브레인] ${todayYmd} (${weekday}) 오늘의 핵심 & 할일`,
        '========================================',
        '',
        `⭐ 오늘의 핵심 (${coreDocs.length + legacyTop3.length}건)`
      ];
      if (coreDocs.length === 0 && legacyTop3.length === 0) {
        lines.push('- 지정된 핵심 할일 없음');
      } else {
        coreDocs.forEach((d, idx) => {
          const title = String(d.name || '').replace(/\.md$/i, '');
          const na = getPrimaryNextAction(d);
          const pName = getProjLabel(d);
          const tStr = d.coreTime ? ` [${formatKoreanTime(d.coreTime)}]` : '';
          lines.push(`${idx + 1}. [${d.completed ? 'x' : ' '}] ${title}${tStr}${pName ? ` (${pName})` : ''}`);
          if (na) lines.push(`   ▶ 다음 행동: ${na}`);
        });
        legacyTop3.forEach((t, idx) => {
          lines.push(`${coreDocs.length + idx + 1}. [ ] ${t.title}${t.time ? ` [${formatKoreanTime(t.time)}]` : ''}`);
        });
      }

      lines.push('', '📌 오늘 할일 (프로젝트별)');
      const pushNode = (node, depth = 0) => {
        const indent = '  '.repeat(depth);
        lines.push(`${indent}■ ${node.proj.name} (${node.totalCount}건)`);
        (node.directDocs || []).forEach((d) => {
          const title = String(d.name || '').replace(/\.md$/i, '');
          const na = getPrimaryNextAction(d);
          const tStr = (d.coreTime || d.startTime) ? ` [${formatKoreanTime(d.coreTime || d.startTime)}]` : '';
          lines.push(`${indent}  - [${d.completed ? 'x' : ' '}] ${title}${tStr}`);
          if (na) lines.push(`${indent}      ▶ ${na}`);
        });
        (node.children || []).forEach((c) => pushNode(c, depth + 1));
      };
      (tree.roots || []).forEach((r) => pushNode(r, 0));
      if ((tree.unassignedDocs || []).length > 0) {
        lines.push(`■ 프로젝트 미지정 (${tree.unassignedDocs.length}건)`);
        tree.unassignedDocs.forEach((d) => {
          const title = String(d.name || '').replace(/\.md$/i, '');
          const na = getPrimaryNextAction(d);
          const tStr = (d.coreTime || d.startTime) ? ` [${formatKoreanTime(d.coreTime || d.startTime)}]` : '';
          lines.push(`  - [${d.completed ? 'x' : ' '}] ${title}${tStr}`);
          if (na) lines.push(`      ▶ ${na}`);
        });
      }
      return {
        subject: `[세컨드 브레인] ${todayYmd} (${weekday}) 오늘의 핵심 & 할일`,
        body: lines.join('\n')
      };
    }

    function exportTodayBriefingPdf() {
      const { todayYmd, weekday, coreDocs, legacyTop3, todayDocs, tree, getProjLabel } = buildTodayBriefingData();
      const renderTreeHtml = (node, depth = 0) => `
        <div class="grp" style="margin-left:${depth * 14}px;">
          <div class="grp-title">L${node.level} · ${esc(node.proj.name)} <span>(${node.totalCount}건)</span></div>
          ${(node.directDocs || []).map((d) => {
            const na = getPrimaryNextAction(d);
            const tStr = (d.coreTime || d.startTime) ? formatKoreanTime(d.coreTime || d.startTime) : '';
            return `<div class="row"><span class="chk">${d.completed ? '☑' : '☐'}</span><div class="row-main"><div class="row-title">${esc(String(d.name || '').replace(/\.md$/i, ''))}${tStr ? ` <span class="time">${esc(tStr)}</span>` : ''}</div>${na ? `<div class="na">▶ ${esc(na)}</div>` : ''}</div></div>`;
          }).join('')}
          ${(node.children || []).map((c) => renderTreeHtml(c, depth + 1)).join('')}
        </div>
      `;

      const html = `<!DOCTYPE html>
<html lang="ko">
<head>
<meta charset="UTF-8">
<title>세컨드 브레인 ${esc(todayYmd)} 오늘의 핵심 & 할일</title>
<style>
  @page { size: A4; margin: 14mm 14mm; }
  body { font-family: -apple-system, BlinkMacSystemFont, "Malgun Gothic", "Apple SD Gothic Neo", sans-serif; color: #0f172a; margin: 0; padding: 18px 22px; line-height: 1.5; }
  .head { display: flex; justify-content: space-between; align-items: flex-end; border-bottom: 2px solid #4f46e5; padding-bottom: 10px; margin-bottom: 16px; }
  .head h1 { margin: 0; font-size: 20px; color: #1e1b4b; }
  .head .meta { font-size: 12px; color: #64748b; }
  h2 { font-size: 14px; margin: 16px 0 8px; padding: 5px 10px; background: #eef2ff; color: #3730a3; border-left: 4px solid #4f46e5; border-radius: 4px; }
  .core-box { border: 1px solid #c7d2fe; border-radius: 8px; padding: 10px 12px; background: #fafbff; }
  .grp { margin-bottom: 10px; }
  .grp-title { font-size: 12.5px; font-weight: 800; color: #334155; margin: 6px 0 4px; padding-bottom: 2px; border-bottom: 1px solid #e2e8f0; }
  .grp-title span { font-weight: 500; color: #64748b; }
  .row { display: flex; align-items: flex-start; gap: 7px; padding: 4px 2px; font-size: 12.5px; border-bottom: 1px dashed #f1f5f9; }
  .chk { font-size: 13px; color: #4f46e5; flex-shrink: 0; }
  .row-main { flex: 1; }
  .row-title { font-weight: 600; }
  .time { font-size: 11px; color: #4f46e5; background: #eef2ff; padding: 1px 5px; border-radius: 4px; margin-left: 4px; }
  .proj-pill { font-size: 10.5px; color: #475569; background: #f1f5f9; padding: 1px 6px; border-radius: 999px; margin-left: 4px; }
  .na { font-size: 11.5px; color: #64748b; margin-top: 2px; }
  .no-print { text-align: right; margin-bottom: 12px; }
  .no-print button { padding: 7px 14px; border: none; border-radius: 8px; background: #4f46e5; color: #fff; font-weight: 700; cursor: pointer; }
  @media print { .no-print { display: none; } body { padding: 0; } }
</style>
</head>
<body>
  <div class="no-print"><button onclick="window.print()">📄 PDF로 저장 / 인쇄</button></div>
  <div class="head">
    <h1>⭐ 오늘의 핵심 &amp; 할일 브리핑</h1>
    <div class="meta">${esc(todayYmd)} (${esc(weekday)}) · 핵심 ${coreDocs.length + legacyTop3.length}건 · 오늘 할일 ${todayDocs.length}건</div>
  </div>
  <h2>⭐ 오늘의 핵심 3가지</h2>
  <div class="core-box">
    ${(coreDocs.length === 0 && legacyTop3.length === 0) ? '<div class="na">지정된 오늘의 핵심이 없습니다.</div>' : ''}
    ${coreDocs.map((d, i) => {
      const na = getPrimaryNextAction(d);
      const pName = getProjLabel(d);
      const tStr = d.coreTime ? formatKoreanTime(d.coreTime) : '';
      return `<div class="row"><span class="chk">${i + 1}. ${d.completed ? '☑' : '☐'}</span><div class="row-main"><div class="row-title">${esc(String(d.name || '').replace(/\.md$/i, ''))}${tStr ? ` <span class="time">${esc(tStr)}</span>` : ''}${pName ? `<span class="proj-pill">${esc(pName)}</span>` : ''}</div>${na ? `<div class="na">▶ ${esc(na)}</div>` : ''}</div></div>`;
    }).join('')}
    ${legacyTop3.map((t, i) => `<div class="row"><span class="chk">${coreDocs.length + i + 1}. ☐</span><div class="row-main"><div class="row-title">${esc(t.title)}${t.time ? ` <span class="time">${esc(formatKoreanTime(t.time))}</span>` : ''}</div></div></div>`).join('')}
  </div>
  <h2>📌 오늘 할일 (프로젝트별)</h2>
  ${(tree.roots || []).map((r) => renderTreeHtml(r, 0)).join('')}
  ${(tree.unassignedDocs || []).length > 0 ? `
    <div class="grp">
      <div class="grp-title">📥 프로젝트 미지정 <span>(${tree.unassignedDocs.length}건)</span></div>
      ${tree.unassignedDocs.map((d) => {
        const na = getPrimaryNextAction(d);
        const tStr = (d.coreTime || d.startTime) ? formatKoreanTime(d.coreTime || d.startTime) : '';
        return `<div class="row"><span class="chk">${d.completed ? '☑' : '☐'}</span><div class="row-main"><div class="row-title">${esc(String(d.name || '').replace(/\.md$/i, ''))}${tStr ? ` <span class="time">${esc(tStr)}</span>` : ''}</div>${na ? `<div class="na">▶ ${esc(na)}</div>` : ''}</div></div>`;
      }).join('')}
    </div>
  ` : ''}
</body>
</html>`;

      const win = window.open('', '_blank', 'width=860,height=920');
      if (!win) {
        hooks.showToast('팝업이 차단되었습니다. 브라우저 팝업을 허용한 뒤 다시 눌러 주세요.');
        return;
      }
      win.document.open();
      win.document.write(html);
      win.document.close();
      setTimeout(() => { try { win.focus(); win.print(); } catch (_) {} }, 250);
    }

    function openTodayBriefingMailModal() {
      const { subject, body } = buildTodayBriefingPlainText();
      let savedEmail = '';
      try { savedEmail = localStorage.getItem(COMPANY_EMAIL_KEY) || ''; } catch (_) {}
      const old = document.getElementById('sb-briefing-mail-modal');
      if (old) old.remove();
      const overlay = document.createElement('div');
      overlay.id = 'sb-briefing-mail-modal';
      overlay.className = 'modal-overlay';
      overlay.style.cssText = 'display:flex; z-index:26600;';
      overlay.innerHTML = `
        <div class="modal-content" style="max-width:560px; width:94vw; padding:18px; border-radius:14px;">
          <div style="display:flex; align-items:center; justify-content:space-between; margin-bottom:10px;">
            <strong style="font-size:15px;">✉️ 오늘의 핵심 · 할일 회사 메일 보내기</strong>
            <button type="button" class="sb-btn-subtle" id="sb-bm-close">✕</button>
          </div>
          <div style="display:flex; flex-direction:column; gap:8px;">
            <label style="font-size:12px; font-weight:700;">받는 메일 주소 (회사 이메일 · 자동 저장)
              <input type="email" id="sb-bm-to" class="edit-input" style="width:100%; margin-top:4px;" value="${esc(savedEmail)}" placeholder="예: name@company.com">
            </label>
            <label style="font-size:12px; font-weight:700;">메일 제목
              <input type="text" id="sb-bm-subj" class="edit-input" style="width:100%; margin-top:4px;" value="${esc(subject)}">
            </label>
            <label style="font-size:12px; font-weight:700;">본문 미리보기 (수정 가능)
              <textarea id="sb-bm-body" rows="11" class="sb-field-textarea" style="width:100%; margin-top:4px; font-size:12px; font-family:inherit;">${esc(body)}</textarea>
            </label>
            <div style="display:flex; gap:6px; flex-wrap:wrap; justify-content:flex-end; margin-top:4px;">
              <button type="button" class="sb-btn-subtle" id="sb-bm-copy">📋 내용 복사</button>
              <button type="button" class="sb-btn-subtle" id="sb-bm-pdf">📄 PDF 함께 저장</button>
              <button type="button" class="sb-btn-subtle" id="sb-bm-mailto">✉️ 기본 메일 앱</button>
              <button type="button" class="sb-btn-primary-sm" id="sb-bm-gmail">📨 Gmail로 보내기</button>
            </div>
          </div>
        </div>
      `;
      document.body.appendChild(overlay);
      const saveEmail = () => {
        const to = String(overlay.querySelector('#sb-bm-to')?.value || '').trim();
        try { localStorage.setItem(COMPANY_EMAIL_KEY, to); } catch (_) {}
        return to;
      };
      overlay.addEventListener('click', (e) => { if (e.target === overlay) overlay.remove(); });
      overlay.querySelector('#sb-bm-close')?.addEventListener('click', () => overlay.remove());
      overlay.querySelector('#sb-bm-pdf')?.addEventListener('click', () => exportTodayBriefingPdf());
      overlay.querySelector('#sb-bm-copy')?.addEventListener('click', async () => {
        const s = overlay.querySelector('#sb-bm-subj')?.value || '';
        const b = overlay.querySelector('#sb-bm-body')?.value || '';
        try {
          await navigator.clipboard.writeText(`${s}\n\n${b}`);
          hooks.showToast('📋 오늘의 핵심·할일 브리핑이 클립보드에 복사되었습니다.');
        } catch (_) {
          hooks.showToast('복사에 실패했습니다. 본문을 직접 선택해 복사해 주세요.');
        }
      });
      overlay.querySelector('#sb-bm-mailto')?.addEventListener('click', () => {
        const to = saveEmail();
        const s = overlay.querySelector('#sb-bm-subj')?.value || '';
        const b = overlay.querySelector('#sb-bm-body')?.value || '';
        window.location.href = `mailto:${encodeURIComponent(to)}?subject=${encodeURIComponent(s)}&body=${encodeURIComponent(b)}`;
      });
      overlay.querySelector('#sb-bm-gmail')?.addEventListener('click', () => {
        const to = saveEmail();
        const s = overlay.querySelector('#sb-bm-subj')?.value || '';
        const b = overlay.querySelector('#sb-bm-body')?.value || '';
        const url = `https://mail.google.com/mail/?view=cm&fs=1&to=${encodeURIComponent(to)}&su=${encodeURIComponent(s)}&body=${encodeURIComponent(b)}`;
        window.open(url, '_blank', 'noopener');
      });
    }

    function openRoutineTimerModal(doc, { onComplete } = {}) {
      if (!doc) return;
      const cleanTitle = String(doc.name || '루틴').replace(/\.md$/i, '');
      if (!doc.routine) doc.routine = { enabled: true, days: [1, 2, 3, 4, 5], time: '', completedDates: {} };
      if (!doc.routine.timer || !Array.isArray(doc.routine.timer.sets) || doc.routine.timer.sets.length === 0) {
        doc.routine.timer = {
          sets: [
            { label: '1세트', workSec: 60, restSec: 15 },
            { label: '2세트', workSec: 60, restSec: 15 },
            { label: '3세트', workSec: 60, restSec: 0 }
          ]
        };
      }
      let sets = doc.routine.timer.sets.map((s, i) => ({
        label: String(s?.label || `${i + 1}세트`),
        workSec: Math.max(5, Number(s?.workSec || 60)),
        restSec: Math.max(0, Number(s?.restSec || 0))
      }));

      let curIdx = 0;
      let phase = 'work'; // 'work' | 'rest' | 'done'
      let remainSec = sets[0]?.workSec || 60;
      let running = false;
      let tickHandle = null;

      const beep = (freq = 880, dur = 0.18) => {
        try {
          const ctx = new (window.AudioContext || window.webkitAudioContext)();
          const osc = ctx.createOscillator();
          const gain = ctx.createGain();
          osc.type = 'sine';
          osc.frequency.value = freq;
          gain.gain.value = 0.12;
          osc.connect(gain);
          gain.connect(ctx.destination);
          osc.start();
          setTimeout(() => { osc.stop(); ctx.close(); }, dur * 1000);
        } catch (_) {}
      };

      const old = document.getElementById('sb-routine-timer-modal');
      if (old) old.remove();
      const overlay = document.createElement('div');
      overlay.id = 'sb-routine-timer-modal';
      overlay.className = 'modal-overlay';
      overlay.style.cssText = 'display:flex; z-index:26600;';
      document.body.appendChild(overlay);

      const stopTimer = () => {
        running = false;
        if (tickHandle) { clearInterval(tickHandle); tickHandle = null; }
      };

      const persistSets = () => {
        doc.routine.timer = { sets: sets.map((s) => ({ ...s })) };
        Store.touchNode(doc);
        Store.persistFS();
      };

      const fmtSec = (sec) => {
        const s = Math.max(0, Math.floor(sec));
        return `${String(Math.floor(s / 60)).padStart(2, '0')}:${String(s % 60).padStart(2, '0')}`;
      };

      const advancePhase = () => {
        const curSet = sets[curIdx];
        if (!curSet) {
          stopTimer();
          phase = 'done';
          render();
          return;
        }
        if (phase === 'work' && curSet.restSec > 0 && curIdx < sets.length - 1) {
          phase = 'rest';
          remainSec = curSet.restSec;
          beep(660, 0.16);
        } else if (curIdx < sets.length - 1) {
          curIdx += 1;
          phase = 'work';
          remainSec = sets[curIdx].workSec;
          beep(880, 0.22);
        } else {
          stopTimer();
          phase = 'done';
          remainSec = 0;
          beep(1046, 0.3);
          const Engine = global.BrainViewEngine;
          const todayYmd = hooks.getTodayYMD();
          if (Engine && !Engine.isRoutineCheckedOnDate(doc, todayYmd)) {
            Engine.toggleRoutineCheckedOnDate(doc, todayYmd);
            Store.touchNode(doc);
            Store.persistFS();
          }
          hooks.showToast(`🎉 "${cleanTitle}" 전체 ${sets.length}세트 완료! 오늘 루틴이 자동 체크되었습니다.`);
          if (typeof onComplete === 'function') onComplete();
        }
        render();
      };

      const startTimer = () => {
        if (running) return;
        if (phase === 'done') {
          curIdx = 0;
          phase = 'work';
          remainSec = sets[0]?.workSec || 60;
        }
        running = true;
        tickHandle = setInterval(() => {
          remainSec -= 1;
          if (remainSec <= 0) {
            advancePhase();
          } else {
            const clk = overlay.querySelector('#sb-rt-clock');
            if (clk) clk.textContent = fmtSec(remainSec);
          }
        }, 1000);
        render();
      };

      const render = () => {
        const curSet = sets[curIdx] || sets[0];
        const phaseTxt = phase === 'done'
          ? '🎉 모든 세트 완료!'
          : (phase === 'rest' ? `😮‍💨 휴식 중 (${curSet?.label || ''} 후)` : `🔥 ${curSet?.label || `${curIdx + 1}세트`} 진행 중 (${curIdx + 1}/${sets.length})`);
        overlay.innerHTML = `
          <div class="modal-content" style="max-width:480px; width:94vw; padding:18px; border-radius:14px;">
            <div style="display:flex; align-items:center; justify-content:space-between; margin-bottom:10px;">
              <strong style="font-size:15px;">⏱️ ${esc(cleanTitle)} — 세트 타이머</strong>
              <button type="button" class="sb-btn-subtle" id="sb-rt-close">✕</button>
            </div>
            <div class="sb-rt-stage is-${phase}">
              <div class="sb-rt-phase">${esc(phaseTxt)}</div>
              <div class="sb-rt-clock" id="sb-rt-clock">${fmtSec(remainSec)}</div>
              <div class="sb-rt-controls">
                <button type="button" class="sb-btn-primary-sm" id="sb-rt-toggle">${running ? '⏸ 일시정지' : (phase === 'done' ? '🔁 다시 시작' : '▶ 시작')}</button>
                <button type="button" class="sb-btn-subtle" id="sb-rt-next"${phase === 'done' ? ' disabled' : ''}>⏭ 현재 세트 완료</button>
                <button type="button" class="sb-btn-subtle" id="sb-rt-reset">↺ 초기화</button>
              </div>
            </div>
            <div style="margin-top:12px;">
              <div style="display:flex; align-items:center; justify-content:space-between; margin-bottom:6px;">
                <span style="font-size:12px; font-weight:700;">세트 구성 (${sets.length}세트)</span>
                <button type="button" class="sb-btn-subtle" id="sb-rt-add-set" style="font-size:11.5px;">＋ 세트 추가</button>
              </div>
              <div style="display:flex; flex-direction:column; gap:5px; max-height:190px; overflow-y:auto;">
                ${sets.map((s, idx) => `
                  <div class="sb-rt-set-row${idx === curIdx && phase !== 'done' ? ' is-current' : ''}${idx < curIdx || phase === 'done' ? ' is-done' : ''}">
                    <span class="sb-rt-set-num">${idx < curIdx || phase === 'done' ? '✓' : idx + 1}</span>
                    <input type="text" class="edit-input input-sm" data-rt-lbl="${idx}" value="${esc(s.label)}" style="flex:1; min-width:80px;">
                    <label style="font-size:11px; display:flex; align-items:center; gap:3px;">실행<input type="number" min="5" max="3600" class="edit-input input-sm" data-rt-work="${idx}" value="${s.workSec}" style="width:62px;">초</label>
                    <label style="font-size:11px; display:flex; align-items:center; gap:3px;">휴식<input type="number" min="0" max="600" class="edit-input input-sm" data-rt-rest="${idx}" value="${s.restSec}" style="width:54px;">초</label>
                    ${sets.length > 1 ? `<button type="button" class="sb-btn-subtle" data-rt-del="${idx}" style="padding:2px 6px; color:#ef4444;">✕</button>` : ''}
                  </div>
                `).join('')}
              </div>
            </div>
          </div>
        `;
        overlay.querySelector('#sb-rt-close')?.addEventListener('click', () => { stopTimer(); persistSets(); overlay.remove(); if (typeof onComplete === 'function') onComplete(); });
        overlay.querySelector('#sb-rt-toggle')?.addEventListener('click', () => { if (running) { stopTimer(); render(); } else startTimer(); });
        overlay.querySelector('#sb-rt-next')?.addEventListener('click', () => advancePhase());
        overlay.querySelector('#sb-rt-reset')?.addEventListener('click', () => {
          stopTimer();
          curIdx = 0;
          phase = 'work';
          remainSec = sets[0]?.workSec || 60;
          render();
        });
        overlay.querySelector('#sb-rt-add-set')?.addEventListener('click', () => {
          const last = sets[sets.length - 1] || { workSec: 60, restSec: 15 };
          sets.push({ label: `${sets.length + 1}세트`, workSec: last.workSec, restSec: last.restSec || 15 });
          persistSets();
          render();
        });
        overlay.querySelectorAll('[data-rt-lbl]').forEach((inp) => {
          inp.addEventListener('change', () => { sets[Number(inp.dataset.rtLbl)].label = inp.value.trim() || `${Number(inp.dataset.rtLbl) + 1}세트`; persistSets(); });
        });
        overlay.querySelectorAll('[data-rt-work]').forEach((inp) => {
          inp.addEventListener('change', () => {
            const idx = Number(inp.dataset.rtWork);
            sets[idx].workSec = Math.max(5, Number(inp.value) || 60);
            if (idx === curIdx && !running && phase === 'work') remainSec = sets[idx].workSec;
            persistSets();
            render();
          });
        });
        overlay.querySelectorAll('[data-rt-rest]').forEach((inp) => {
          inp.addEventListener('change', () => { sets[Number(inp.dataset.rtRest)].restSec = Math.max(0, Number(inp.value) || 0); persistSets(); });
        });
        overlay.querySelectorAll('[data-rt-del]').forEach((btn) => {
          btn.addEventListener('click', () => {
            const idx = Number(btn.dataset.rtDel);
            sets.splice(idx, 1);
            if (curIdx >= sets.length) curIdx = Math.max(0, sets.length - 1);
            if (!running) remainSec = sets[curIdx]?.workSec || 60;
            persistSets();
            render();
          });
        });
      };

      overlay.addEventListener('click', (e) => {
        if (e.target === overlay) {
          stopTimer();
          persistSets();
          overlay.remove();
          if (typeof onComplete === 'function') onComplete();
        }
      });
      render();
    }
    let dragProjectId = null;
    let projectFilter = 'all'; // 'all' | 'active' | 'hold'
    let archiveFilter = 'all'; // 'all' | 'project' | 'area' | 'resource'
    let showInlineComposer = false;
    let showLifeExpanded = true;
    let lifeUserToggled = false;
    let sidebarAppsOpen = false;
    let sidebarMoreOpen = false;
    let openClassifyPopover = null; // { itemId, paraType }
    let inlineSubTargetId = null;
    const expandedDashIds = new Set();

    // Persisted Inbox card 2nd-line display options (applies to ALL Inbox tabs: 전체/기간지남/오늘/내일/이번주)
    const INBOX_OPTS_KEY = 'brainOS_inbox_meta_opts_v1';
    const DEFAULT_INBOX_OPTS = {
      project: true,
      taskTitle: true,
      nextAction: true,
      energy: true,
      urgent: true,
      period: true,
      role: true,
      snippet: false
    };
    let inboxMetaOpts = (() => {
      try {
        const raw = localStorage.getItem(INBOX_OPTS_KEY);
        if (raw) return { ...DEFAULT_INBOX_OPTS, ...JSON.parse(raw) };
      } catch (_) {}
      return { ...DEFAULT_INBOX_OPTS };
    })();
    function saveInboxMetaOpts() {
      try { localStorage.setItem(INBOX_OPTS_KEY, JSON.stringify(inboxMetaOpts)); } catch (_) {}
    }
    let showInboxOptsPop = false;
    let lastSavedQuickDocId = null;

    // Persisted Today's Core display options (managed independently from Today Tasks!)
    const TOP3_OPTS_KEY = 'brainOS_top3_meta_opts_v1';
    const DEFAULT_TOP3_OPTS = { parentCard: true, subCards: true, project: true, taskTitle: true, nextAction: true, energy: true, urgent: true, time: true, period: false };
    let top3MetaOpts = (() => {
      try { const raw = localStorage.getItem(TOP3_OPTS_KEY); if (raw) return { ...DEFAULT_TOP3_OPTS, ...JSON.parse(raw) }; } catch (_) {}
      return { ...DEFAULT_TOP3_OPTS };
    })();
    function saveTop3MetaOpts() { try { localStorage.setItem(TOP3_OPTS_KEY, JSON.stringify(top3MetaOpts)); } catch (_) {} }
    let showTop3OptsPop = false;

    // Persisted Today Tasks display options (managed independently from Today's Core!)
    const TODAY_TASK_OPTS_KEY = 'brainOS_today_task_meta_opts_v1';
    const DEFAULT_TODAY_TASK_OPTS = { parentCard: false, subCards: false, project: true, taskTitle: true, nextAction: true, energy: true, urgent: true, time: true, period: false };
    let todayTaskMetaOpts = (() => {
      try { const raw = localStorage.getItem(TODAY_TASK_OPTS_KEY); if (raw) return { ...DEFAULT_TODAY_TASK_OPTS, ...JSON.parse(raw) }; } catch (_) {}
      return { ...DEFAULT_TODAY_TASK_OPTS };
    })();
    function saveTodayTaskMetaOpts() { try { localStorage.setItem(TODAY_TASK_OPTS_KEY, JSON.stringify(todayTaskMetaOpts)); } catch (_) {} }
    let showTodayTaskOptsPop = false;

    // Persisted Today Tasks hierarchical project filter (shared with mobile via localStorage)
    const TODAY_PROJ_FILTER_KEY = 'brainOS_today_proj_filter_v1';
    const todayProjFilterIds = new Set((() => {
      try {
        const raw = localStorage.getItem(TODAY_PROJ_FILTER_KEY);
        const arr = raw ? JSON.parse(raw) : [];
        return Array.isArray(arr) ? arr.filter((x) => typeof x === 'string' && x) : [];
      } catch (_) { return []; }
    })());
    function saveTodayProjFilterIds() {
      try { localStorage.setItem(TODAY_PROJ_FILTER_KEY, JSON.stringify(Array.from(todayProjFilterIds))); } catch (_) {}
    }
    let showTodayProjFilterPop = false;
    const todayProjFilterCollapsed = new Set();
    let todayProjFilterTopOnly = false;

    // Persisted Today Tasks L1->L2->L3 project grouping mode & collapsed group IDs (shared with mobile)
    const TODAY_GROUP_MODE_KEY = 'brainOS_today_proj_group_mode_v1';
    const TODAY_GROUP_COLLAPSED_KEY = 'brainOS_today_proj_group_collapsed_v1';
    let todayProjGroupMode = (() => {
      try {
        const raw = localStorage.getItem(TODAY_GROUP_MODE_KEY);
        return raw === null ? true : raw === '1';
      } catch (_) { return true; }
    })();
    function saveTodayProjGroupMode() {
      try { localStorage.setItem(TODAY_GROUP_MODE_KEY, todayProjGroupMode ? '1' : '0'); } catch (_) {}
    }
    const todayProjGroupCollapsed = new Set((() => {
      try {
        const raw = localStorage.getItem(TODAY_GROUP_COLLAPSED_KEY);
        const arr = raw ? JSON.parse(raw) : [];
        return Array.isArray(arr) ? arr.filter((x) => typeof x === 'string' && x) : [];
      } catch (_) { return []; }
    })());
    function saveTodayProjGroupCollapsed() {
      try { localStorage.setItem(TODAY_GROUP_COLLAPSED_KEY, JSON.stringify(Array.from(todayProjGroupCollapsed))); } catch (_) {}
    }
    const TODAY_MEMO_GROUP_MODE_KEY = 'brainOS_today_memo_group_mode_v1';
    const TODAY_MEMO_GROUP_COLLAPSED_KEY = 'brainOS_today_memo_group_collapsed_v1';
    let todayMemoGroupMode = (() => {
      try { return localStorage.getItem(TODAY_MEMO_GROUP_MODE_KEY) === '1'; } catch (_) { return false; }
    })();
    function saveTodayMemoGroupMode() {
      try { localStorage.setItem(TODAY_MEMO_GROUP_MODE_KEY, todayMemoGroupMode ? '1' : '0'); } catch (_) {}
    }
    let todayTasksDayOffset = 0; // 0 = 오늘, 1 = 내일
    let todayMemosDayOffset = 0; // 0 = 오늘, 1 = 내일
    function shiftYmdByDays(ymd, deltaDays = 0) {
      const m = String(ymd || '').match(/^(\d{4})-(\d{2})-(\d{2})$/);
      const d = m ? new Date(Number(m[1]), Number(m[2]) - 1, Number(m[3])) : new Date();
      d.setDate(d.getDate() + Number(deltaDays || 0));
      return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`;
    }
    function moveCardBetweenTodayTomorrow(doc, targetOffset, { isMemo = false } = {}) {
      if (!doc) return;
      const targetYmd = shiftYmdByDays(hooks.getTodayYMD(), targetOffset);
      Store.saveStateForUndo();
      Store.updateCardSchedule(doc, { startDate: targetYmd, endDate: targetYmd });
      if (isMemo) doc.dailyDate = targetYmd;
      if (targetOffset === 1 && doc.isTodayCore) Store.setCardTodayCore(doc, false);
      Store.touchNode(doc);
      hooks.saveAndRender();
      renderAll();
      const title = String(doc.name || '').replace(/\.md$/i, '');
      const lbl = targetOffset === 1 ? (isMemo ? '내일 메모' : '내일 할일') : (isMemo ? '오늘 메모' : '오늘 할일');
      hooks.showToast(`📅 "${title}" → ${lbl}(${targetYmd})로 이동했습니다.`);
    }
    const todayMemoGroupCollapsed = new Set((() => {
      try {
        const raw = localStorage.getItem(TODAY_MEMO_GROUP_COLLAPSED_KEY);
        const arr = raw ? JSON.parse(raw) : [];
        return Array.isArray(arr) ? arr.filter((x) => typeof x === 'string' && x) : [];
      } catch (_) { return []; }
    })());
    function saveTodayMemoGroupCollapsed() {
      try { localStorage.setItem(TODAY_MEMO_GROUP_COLLAPSED_KEY, JSON.stringify(Array.from(todayMemoGroupCollapsed))); } catch (_) {}
    }

    function buildTodayProjTreeData(todayDocs = []) {
      const allProjs = getActiveProjects();
      const ordered = (global.BrainViewEngine && typeof global.BrainViewEngine.buildOrderedProjects === 'function')
        ? global.BrainViewEngine.buildOrderedProjects(allProjs)
        : { out: allProjs.map((proj) => ({ proj, level: 1 })), map: new Map(allProjs.map((p) => [p.id, p])), childrenMap: new Map([['__ROOT__', allProjs]]) };
      const childrenMap = ordered.childrenMap || new Map();
      const map = ordered.map || new Map();
      const roots = childrenMap.get('__ROOT__') || [];

      const descendantsMap = new Map();
      const collectDesc = (pid, acc) => {
        const kids = childrenMap.get(pid) || [];
        kids.forEach((k) => {
          if (acc.includes(k.id)) return;
          acc.push(k.id);
          collectDesc(k.id, acc);
        });
        return acc;
      };
      allProjs.forEach((p) => {
        descendantsMap.set(p.id, collectDesc(p.id, []));
      });

      const directCountMap = new Map();
      let unassignedCount = 0;
      (todayDocs || []).forEach((doc) => {
        if (!doc) return;
        const rels = Store.getRelationsForNode(doc.id);
        const pids = (rels.projects || []).map((x) => x.node?.id).filter((id) => id && map.has(id));
        if (pids.length === 0) {
          unassignedCount += 1;
        } else {
          pids.forEach((pid) => directCountMap.set(pid, (directCountMap.get(pid) || 0) + 1));
        }
      });

      const subtreeCountMap = new Map();
      allProjs.forEach((p) => {
        let cnt = directCountMap.get(p.id) || 0;
        (descendantsMap.get(p.id) || []).forEach((cid) => {
          cnt += (directCountMap.get(cid) || 0);
        });
        subtreeCountMap.set(p.id, cnt);
      });

      return { ordered: ordered.out || [], roots, map, childrenMap, descendantsMap, directCountMap, subtreeCountMap, unassignedCount };
    }

    function filterTodayDocsByProjects(docs = []) {
      if (todayProjFilterIds.size === 0) return docs;
      return (docs || []).filter((doc) => {
        if (!doc) return false;
        const rels = Store.getRelationsForNode(doc.id);
        const pids = (rels.projects || []).map((x) => x.node?.id).filter(Boolean);
        if (pids.length === 0) return todayProjFilterIds.has('__UNASSIGNED__');
        return pids.some((pid) => todayProjFilterIds.has(pid));
      });
    }

    // Persisted Project Table display options & Home Project tab ('active' | 'hold' | 'completed')
    const PROJ_OPTS_KEY = 'brainOS_proj_view_opts_v1';
    const DEFAULT_PROJ_OPTS = { level: true, code: true, progress: true, dday: true, status: true, linkedCount: true, overdue: true };
    let projViewOpts = (() => {
      try { const raw = localStorage.getItem(PROJ_OPTS_KEY); if (raw) return { ...DEFAULT_PROJ_OPTS, ...JSON.parse(raw) }; } catch (_) {}
      return { ...DEFAULT_PROJ_OPTS };
    })();
    function saveProjViewOpts() { try { localStorage.setItem(PROJ_OPTS_KEY, JSON.stringify(projViewOpts)); } catch (_) {} }
    let showProjOptsPop = false;
    let homeProjTab = 'active'; // 'active' | 'hold' | 'completed'
    const COLLAPSED_PROJ_KEY = 'brainOS_collapsed_proj_ids_v1';
    const collapsedProjIds = new Set((() => {
      try {
        const raw = localStorage.getItem(COLLAPSED_PROJ_KEY);
        const arr = raw ? JSON.parse(raw) : [];
        return Array.isArray(arr) ? arr : [];
      } catch (_) { return []; }
    })());
    function saveCollapsedProjIds() {
      try { localStorage.setItem(COLLAPSED_PROJ_KEY, JSON.stringify(Array.from(collapsedProjIds))); } catch (_) {}
    }

    function getPrimaryNextAction(doc) {
      const openActions = (Array.isArray(doc?.nextActions) ? doc.nextActions : []).filter((a) => a && !a.done && String(a.text || '').trim());
      if (openActions[0]) return String(openActions[0].text).trim();
      const anyAct = (Array.isArray(doc?.nextActions) ? doc.nextActions : []).find((a) => a && String(a.text || '').trim());
      return anyAct ? String(anyAct.text).trim() : '';
    }

    function resolveCardTitleAndSub(doc, opts) {
      const cleanTitle = String(doc?.name || '').replace(/\.md$/i, '');
      const primaryNa = getPrimaryNextAction(doc);
      const showNa = opts?.nextAction !== false;
      const subNaText = (primaryNa && showNa && primaryNa !== cleanTitle) ? primaryNa : '';
      return { headline: cleanTitle, isNaHead: false, showOutcomeTitle: false, subNaText, cleanTitle, primaryNa };
    }

    function renderTop3MetaLineHtml(doc, todayYmd, opts = top3MetaOpts) {
      const pills = [];
      const { primaryNa } = resolveCardTitleAndSub(doc, opts);
      if (opts.project) {
        const rels = Store.getRelationsForNode(doc.id);
        const proj = (rels.projects || []).find((x) => x.node?.type === 'para-entity')?.node;
        if (proj) pills.push(`<span class="sb-inbox-proj-pill">${esc(Store.getParaCode(proj))} ${esc(proj.name)}</span>`);
      }
      const nextStep = global.BrainViewEngine?.getNextStepInfo?.(doc);
      if (nextStep) {
        const nsTxt = nextStep.nextAction ? `${nextStep.nextAction} (${nextStep.title})` : nextStep.title;
        pills.unshift(`<span class="sb-next-step-highlight is-step" title="연결된 다음 단계">⏭️ 다음 단계: ${esc(nsTxt)}</span>`);
      }
      if (opts.urgent && doc.isUrgent) pills.push(`<span class="sb-inbox-urgent-pill">🔥 긴급</span>`);
      if (opts.nextAction && !primaryNa && Store.getCardRole(doc) === 'T') {
        pills.push(`<span class="sb-na-missing-pill">⚡ 다음행동 미지정</span>`);
      }
      if (opts.energy) {
        const openActions = (Array.isArray(doc?.nextActions) ? doc.nextActions : []).filter((a) => !a.done && String(a.text || '').trim());
        const energy = openActions[0]?.energy || doc?.gtdEnergy || '';
        if (energy) {
          const cls = energy.includes('높') ? 'is-high' : (energy.includes('낮') ? 'is-low' : 'is-mid');
          pills.push(`<span class="sb-inbox-energy-pill ${cls}">⚡ ${esc(energy.replace(/^@/, ''))}</span>`);
        }
      }
      if (opts.period) {
        const routineTxt = global.BrainViewEngine?.formatRoutineBadge?.(doc);
        if (routineTxt) pills.push(`<span class="sb-inbox-proj-pill" style="background:rgba(16,185,129,0.16); color:#047857;" title="매주 반복 루틴">${esc(routineTxt)}</span>`);
        const pHtml = formatPeriodBadgeHtml(doc, todayYmd);
        if (pHtml) pills.push(pHtml);
      }
      return pills.length ? `<div class="sb-inbox-gtd-meta">${pills.join('')}</div>` : '';
    }

    function renderTop3HierarchyTextHtml(doc, opts = top3MetaOpts) {
      const lines = [];
      if (opts.parentCard) {
        const parentDoc = doc.parentCardId ? Store.findNodeAndParent(doc.parentCardId)?.node : null;
        if (parentDoc) {
          const pName = String(parentDoc.name || '').replace(/\.md$/i, '');
          lines.push(
            `<div class="sb-card-hier-line">` +
            `<span class="sb-card-hier-lbl">⬆️ 상위</span>` +
            `<button type="button" class="sb-card-hier-chip is-parent" data-open-rel-doc="${esc(parentDoc.id)}" title="상위 카드 속성 열기">${esc(pName)}</button>` +
            `</div>`
          );
        }
      }
      if (opts.subCards) {
        const subs = Store.getSubCards(doc.id, hooks.isItemVisible);
        if (subs.length > 0) {
          lines.push(
            `<div class="sb-card-hier-line">` +
            `<span class="sb-card-hier-lbl">↳ 하위</span>` +
            `<div class="sb-card-hier-chips">` +
            subs.slice(0, 5).map((s, idx) =>
              `<button type="button" class="sb-card-hier-chip${s.completed ? ' is-done' : ''}" data-open-rel-doc="${esc(s.id)}" title="하위 카드 속성 열기">${s.completed ? '✓' : `${idx + 1}.`} ${esc(String(s.name || '').replace(/\.md$/i, ''))}</button>`
            ).join('') +
            (subs.length > 5 ? `<span class="sb-muted-sm">+${subs.length - 5}</span>` : '') +
            `</div>` +
            `</div>`
          );
        }
      }
      return lines.length ? `<div class="sb-card-hier-box">${lines.join('')}</div>` : '';
    }

    function renderTop3OptsPopoverHtml() {
      const items = [
        { k: 'taskTitle', lbl: '🎯 할일 제목(결과)' },
        { k: 'nextAction', lbl: '▶ 다음 행동' },
        { k: 'parentCard', lbl: '⬆️ 상위카드' },
        { k: 'subCards', lbl: '↳ 하위카드' },
        { k: 'project', lbl: '소속 프로젝트' },
        { k: 'energy', lbl: '에너지' },
        { k: 'urgent', lbl: '긴급 여부' },
        { k: 'time', lbl: '목표 시각' },
        { k: 'period', lbl: '기간' }
      ];
      return `
        <div class="sb-inbox-opts-wrap">
          <button type="button" class="sb-link-btn" id="sb-top3-opts-btn" title="오늘의 핵심 표시 항목 선택">⚙️ 표시</button>
          ${showTop3OptsPop ? `
            <div class="sb-inbox-opts-pop">
              <div class="sb-iop-title">오늘의 핵심 표시</div>
              ${items.map((o) => `<label class="sb-iop-row"><input type="checkbox" data-top3-opt="${o.k}"${top3MetaOpts[o.k] ? ' checked' : ''}><span>${o.lbl}</span></label>`).join('')}
            </div>
          ` : ''}
        </div>
      `;
    }

    function renderTodayTaskOptsPopoverHtml() {
      const items = [
        { k: 'taskTitle', lbl: '🎯 할일 제목(결과)' },
        { k: 'nextAction', lbl: '▶ 다음 행동' },
        { k: 'parentCard', lbl: '⬆️ 상위카드' },
        { k: 'subCards', lbl: '↳ 하위카드' },
        { k: 'project', lbl: '소속 프로젝트' },
        { k: 'energy', lbl: '에너지' },
        { k: 'urgent', lbl: '긴급 여부' },
        { k: 'time', lbl: '목표 시각' },
        { k: 'period', lbl: '기간' }
      ];
      return `
        <div class="sb-inbox-opts-wrap">
          <button type="button" class="sb-link-btn" id="sb-today-opts-btn" title="오늘 할일 표시 항목 선택 (핵심과 별도 관리)">⚙️ 표시</button>
          ${showTodayTaskOptsPop ? `
            <div class="sb-inbox-opts-pop">
              <div class="sb-iop-title">오늘 할일 표시</div>
              ${items.map((o) => `<label class="sb-iop-row"><input type="checkbox" data-today-opt="${o.k}"${todayTaskMetaOpts[o.k] ? ' checked' : ''}><span>${o.lbl}</span></label>`).join('')}
            </div>
          ` : ''}
        </div>
      `;
    }

    function renderTodayProjFilterPopoverHtml(todayDocs = []) {
      const selCount = todayProjFilterIds.size;
      let popBodyHtml = '';
      if (showTodayProjFilterPop) {
        const tree = buildTodayProjTreeData(todayDocs);
        const rootIdxMap = new Map(tree.roots.map((r, i) => [r.id, i]));
        const renderBranch = (proj, level) => {
          const kids = tree.childrenMap.get(proj.id) || [];
          const hasKids = kids.length > 0;
          const isCollapsed = todayProjFilterCollapsed.has(proj.id);
          const descIds = tree.descendantsMap.get(proj.id) || [];
          const isChecked = todayProjFilterIds.has(proj.id);
          const someDescChecked = !isChecked && descIds.some((id) => todayProjFilterIds.has(id));
          const code = Store.getParaCode(proj);
          const cnt = hasKids ? (tree.subtreeCountMap.get(proj.id) || 0) : (tree.directCountMap.get(proj.id) || 0);
          const padLeft = Math.max(0, (level - 1) * 14);
          const l1Color = level === 1
            ? (global.BrainViewEngine?.getL1ProjectColor?.(proj, rootIdxMap.get(proj.id) ?? -1) || '#4f46e5')
            : '';
          const rowHtml = `
            <div class="sb-tpf-row sb-tpf-lv${Math.min(level, 3)}${isChecked ? ' is-selected' : ''}" style="padding-left:${padLeft}px;">
              ${hasKids
                ? `<button type="button" class="sb-tpf-exp-btn" data-tpf-toggle="${esc(proj.id)}" title="${isCollapsed ? '하위 프로젝트 펼치기' : '하위 프로젝트 접기'}">${isCollapsed ? '+' : '−'}</button>`
                : `<span class="sb-tpf-exp-spacer">${level > 1 ? '↳' : ''}</span>`}
              <label class="sb-tpf-lbl">
                <input type="checkbox" data-tpf-chk="${esc(proj.id)}" data-tpf-level="${level}"${isChecked ? ' checked' : ''}${someDescChecked ? ' data-tpf-indet="1"' : ''}>
                <span class="sb-tpf-lv-tag"${level === 1 ? ` style="background:${esc(l1Color)}22; color:${esc(l1Color)};"` : ''}>L${level}</span>
                <span class="sb-tpf-name" title="${esc(code ? `${code} ${proj.name}` : proj.name)}">${esc(proj.name)}</span>
                ${cnt > 0 ? `<span class="sb-tpf-cnt">${cnt}</span>` : ''}
              </label>
              ${level === 1 ? `<input type="color" class="sb-tpf-color-inp" data-tpf-color="${esc(proj.id)}" value="${esc(l1Color)}" title="이 L1 프로젝트 오늘 할일 컬러 변경">` : ''}
            </div>
          `;
          if (!hasKids || isCollapsed) return rowHtml;
          return rowHtml + kids.map((k) => renderBranch(k, level + 1)).join('');
        };

        const rowsHtml = tree.roots.length > 0
          ? tree.roots.map((r) => renderBranch(r, 1)).join('')
          : `<div class="sb-muted-sm" style="padding:6px 2px;">진행 중인 프로젝트가 없습니다.</div>`;

        popBodyHtml = `
          <div class="sb-inbox-opts-pop sb-tpf-pop" id="sb-today-proj-filter-pop">
            <div class="sb-tpf-head">
              <span class="sb-iop-title" style="border:none; padding:0;">프로젝트 필터</span>
              <div class="sb-tpf-head-btns">
                <button type="button" class="sb-tpf-mini-btn" data-tpf-top-only="1" title="1레벨만 보기 / 모두 펼치기">${todayProjFilterTopOnly ? '＋ 펼치기' : '− 1레벨만'}</button>
                <button type="button" class="sb-tpf-mini-btn${selCount > 0 ? ' is-active' : ''}" data-tpf-reset="1" title="필터 초기화 (전체 보기)">초기화</button>
              </div>
            </div>
            <div class="sb-tpf-hint">체크 시 선택한 프로젝트의 오늘 할일만 표시 · L1 체크 시 하위 일괄 선택</div>
            <div class="sb-tpf-list">
              <div class="sb-tpf-row sb-tpf-unassigned${todayProjFilterIds.has('__UNASSIGNED__') ? ' is-selected' : ''}">
                <span class="sb-tpf-exp-spacer"></span>
                <label class="sb-tpf-lbl">
                  <input type="checkbox" data-tpf-chk="__UNASSIGNED__" data-tpf-level="0"${todayProjFilterIds.has('__UNASSIGNED__') ? ' checked' : ''}>
                  <span class="sb-tpf-name">📥 프로젝트 미지정</span>
                  ${tree.unassignedCount > 0 ? `<span class="sb-tpf-cnt">${tree.unassignedCount}</span>` : ''}
                </label>
              </div>
              ${rowsHtml}
            </div>
          </div>
        `;
      }
      return `
        <div class="sb-inbox-opts-wrap">
          <button type="button" class="sb-link-btn sb-tpf-trigger${selCount > 0 ? ' is-active' : ''}" id="sb-today-proj-filter-btn" title="프로젝트별 오늘 할일 필터링 (L1 하위 펼치기/접기)">🔍 프로젝트${selCount > 0 ? ` (${selCount})` : ''}</button>
          ${popBodyHtml}
        </div>
      `;
    }

    function renderTodayProjActiveChipsHtml() {
      if (todayProjFilterIds.size === 0) return '';
      const allProjs = getActiveProjects();
      const map = new Map(allProjs.map((p) => [p.id, p]));
      const chips = [];
      todayProjFilterIds.forEach((pid) => {
        if (pid === '__UNASSIGNED__') {
          chips.push({ id: '__UNASSIGNED__', label: '📥 미지정' });
        } else if (map.has(pid)) {
          chips.push({ id: pid, label: map.get(pid).name });
        }
      });
      if (chips.length === 0) return '';
      const visible = chips.slice(0, 6);
      const hiddenCount = chips.length - visible.length;
      return `
        <div class="sb-tpf-active-bar">
          ${visible.map((c) => `<span class="sb-tpf-chip">${esc(c.label)}<button type="button" class="sb-tpf-chip-x" data-tpf-remove-chip="${esc(c.id)}" title="필터 해제">×</button></span>`).join('')}
          ${hiddenCount > 0 ? `<span class="sb-tpf-chip-more">+${hiddenCount}</span>` : ''}
          <button type="button" class="sb-tpf-clear-link" data-tpf-reset="1">전체 보기</button>
        </div>
      `;
    }

    function renderProjOptsPopoverHtml(btnId = 'sb-proj-opts-btn') {
      const items = [
        { k: 'level', lbl: '계층 (Lv.)' },
        { k: 'code', lbl: '프로젝트 코드' },
        { k: 'progress', lbl: '진행도 바' },
        { k: 'dday', lbl: '마감 D-Day' },
        { k: 'status', lbl: '상태 배지' },
        { k: 'linkedCount', lbl: '연결 카드 수' },
        { k: 'overdue', lbl: '누락 알림' }
      ];
      return `
        <div class="sb-inbox-opts-wrap">
          <button type="button" class="sb-link-btn" id="${btnId}" title="프로젝트 속성 표시 항목 선택">⚙️ 표시</button>
          ${showProjOptsPop ? `
            <div class="sb-inbox-opts-pop">
              <div class="sb-iop-title">프로젝트 표시 항목</div>
              ${items.map((o) => `<label class="sb-iop-row"><input type="checkbox" data-proj-opt="${o.k}"${projViewOpts[o.k] ? ' checked' : ''}><span>${o.lbl}</span></label>`).join('')}
            </div>
          ` : ''}
        </div>
      `;
    }

    function renderInboxMetaLineHtml(doc, todayYmd) {
      const pills = [];
      if (inboxMetaOpts.project) {
        const rels = Store.getRelationsForNode(doc.id);
        const proj = (rels.projects || []).find((x) => x.node?.type === 'para-entity')?.node;
        const area = !proj ? (rels.areas || []).find((x) => x.node?.type === 'para-entity')?.node : null;
        const res = (!proj && !area) ? (rels.resources || []).find((x) => x.node?.type === 'para-entity')?.node : null;
        const ent = proj || area || res;
        if (ent) {
          pills.push(`<span class="sb-inbox-proj-pill">${esc(Store.getParaCode(ent))} ${esc(ent.name)}</span>`);
        } else if (Store.getCardRole(doc) === 'T' || Store.getCardRole(doc) === 'M') {
          pills.push(`<span class="sb-no-proj-pill" title="프로젝트 미배정 단독 할 일">프로젝트 없음</span>`);
        }
      }
      if (inboxMetaOpts.urgent && doc.isUrgent) {
        pills.push(`<span class="sb-inbox-urgent-pill">🔥 긴급</span>`);
      }
      const inboxRoutineTxt = global.BrainViewEngine?.formatRoutineBadge?.(doc);
      if (inboxRoutineTxt) {
        pills.push(`<span class="sb-inbox-proj-pill" style="background:rgba(16,185,129,0.16); color:#047857;" title="매주 반복 루틴">${esc(inboxRoutineTxt)}</span>`);
      }
      if (inboxMetaOpts.nextAction) {
        const nextStep = global.BrainViewEngine?.getNextStepInfo?.(doc);
        if (nextStep) {
          const nsTxt = nextStep.nextAction ? `${nextStep.nextAction} (${nextStep.title})` : nextStep.title;
          pills.unshift(`<span class="sb-next-step-highlight is-step" title="연결된 다음 단계">⏭️ 다음 단계: ${esc(nsTxt)}</span>`);
        }
      }
      if (inboxMetaOpts.energy) {
        const openActions = (Array.isArray(doc?.nextActions) ? doc.nextActions : [])
          .filter((a) => !a.done && String(a.text || '').trim());
        const energy = openActions[0]?.energy || doc?.gtdEnergy || '';
        if (energy) {
          const energyCls = energy.includes('높') ? 'is-high' : (energy.includes('낮') ? 'is-low' : 'is-mid');
          pills.push(`<span class="sb-inbox-energy-pill ${energyCls}" title="에너지">⚡ ${esc(energy.replace(/^@/, ''))}</span>`);
        }
      }
      if (inboxMetaOpts.period) {
        const pHtml = formatPeriodBadgeHtml(doc, todayYmd);
        if (pHtml) pills.push(pHtml);
      }
      if (inboxMetaOpts.snippet) {
        const snippet = String(doc.summary || '').replace(/<!--[\s\S]*?-->/g, '').replace(/^#+\s*/gm, '').replace(/\s+/g, ' ').trim();
        if (snippet) pills.push(`<span class="sb-inbox-snip-inline">${esc(snippet.slice(0, 60))}</span>`);
      }
      if (pills.length === 0) return '';
      return `<div class="sb-inbox-gtd-meta">${pills.join('')}</div>`;
    }

    function renderInboxOptsPopoverHtml(btnId = 'sb-inbox-opts-btn') {
      const optItems = [
        { k: 'taskTitle', lbl: '🎯 할일 제목(결과)' },
        { k: 'nextAction', lbl: '▶ 다음 행동' },
        { k: 'project', lbl: '소속 프로젝트·영역' },
        { k: 'energy', lbl: '에너지' },
        { k: 'urgent', lbl: '긴급 여부' },
        { k: 'period', lbl: '기간' },
        { k: 'role', lbl: '카드 유형(T/S/R/M)' },
        { k: 'snippet', lbl: '본문 요약' }
      ];
      return `
        <div class="sb-inbox-opts-wrap">
          <button type="button" class="sb-link-btn" id="${btnId}" title="수신함 카드 둘째줄 표시 항목 선택">⚙️ 표시</button>
          ${showInboxOptsPop ? `
            <div class="sb-inbox-opts-pop">
              <div class="sb-iop-title">카드 표시 항목 (전체 탭 공통)</div>
              ${optItems.map((o) => `
                <label class="sb-iop-row">
                  <input type="checkbox" data-inbox-opt="${o.k}"${inboxMetaOpts[o.k] ? ' checked' : ''}>
                  <span>${o.lbl}</span>
                </label>
              `).join('')}
            </div>
          ` : ''}
        </div>
      `;
    }

    const $ = (id) => document.getElementById(id);

    function openProjectDetail(projectId, initialTab = 'cards') {
      if (!projectId || !Store.findParaEntity(projectId)) return;
      activeProjectId = projectId;
      activeTaskDocId = null;
      activeView = 'project-detail';
      if (projectWorkspace && initialTab) projectWorkspace.setDetailTab(initialTab);
      renderAll();
    }

    function openTaskDetail(docId, initialTab = 'cards') {
      if (!docId || !Store.findNodeAndParent(docId)?.node) return;
      activeTaskDocId = docId;
      activeProjectId = null;
      activeView = 'task-detail';
      if (projectWorkspace && initialTab) projectWorkspace.setDetailTab(initialTab);
      renderAll();
    }

    function deleteCardNode(doc) {
      if (!doc || doc.id === 'root') return false;
      const found = Store.findNodeAndParent(doc.id);
      if (!found || !found.parent || !Array.isArray(found.parent.children)) return false;
      // Collect linked project IDs before removal so Lv.2+ projects auto-demote if <= 1 task remains
      const affectedProjectIds = new Set();
      const rels = Store.getRelationsForNode?.(doc.id);
      (rels?.projects || []).forEach((x) => { if (x?.node?.id) affectedProjectIds.add(x.node.id); });
      if (doc.projectId) affectedProjectIds.add(doc.projectId);
      if (doc.promotedProjectId) affectedProjectIds.add(doc.promotedProjectId);
      if (doc.parentCardId) {
        const pNode = Store.findNodeAndParent(doc.parentCardId)?.node;
        if (pNode?.promotedProjectId) affectedProjectIds.add(pNode.promotedProjectId);
      }
      Store.saveStateForUndo();
      Store.recordDeletedNode?.(doc);
      found.parent.children = found.parent.children.filter((c) => c.id !== doc.id);
      Store.state.relations = (Store.state.relations || []).filter((r) => r.sourceId !== doc.id && r.targetId !== doc.id);
      Store.persistRelations();
      affectedProjectIds.forEach((pid) => {
        Store.demoteProjectIfNeeded?.(pid, { sourceDocId: doc.id });
      });
      hooks.saveAndRender();
      renderAll();
      return true;
    }

    function getTodayCoreCards() {
      if (typeof Store.getActiveTodayCoreDocs === 'function') {
        return Store.getActiveTodayCoreDocs(hooks.isItemVisible);
      }
      return getAllVisibleDocs()
        .filter((d) => Boolean(d.isTodayCore) && !d.completed)
        .sort((a, b) => (a.coreOrder || a.createdAt || 0) - (b.coreOrder || b.createdAt || 0));
    }

    function getDoneCoreTodayCount() {
      const todayStart = new Date();
      todayStart.setHours(0, 0, 0, 0);
      const t0 = todayStart.getTime();
      return getAllVisibleDocs().filter((d) => d.completed && Number(d.completedAt || 0) >= t0 && (d.isTodayCore || Store.getCardRole(d) === 'T')).length;
    }

    // ---- Data Helpers ----
    function getAllVisibleDocs() {
      return Store.collectAllNodes(Store.state.fileSystem)
        .filter((n) => n && n.type === 'doc' && hooks.isItemVisible(n));
    }

    function getActiveProjects() {
      return Store.getParaEntities('project', { onlyActive: true })
        .sort((a, b) => {
          const da = computeDdayInfo(a.dueDate).days;
          const db = computeDdayInfo(b.dueDate).days;
          if (da !== null && db !== null && da !== db) return da - db;
          if (da !== null) return -1;
          if (db !== null) return 1;
          return (b.updatedAt || b.createdAt || 0) - (a.updatedAt || a.createdAt || 0);
        });
    }

    function getUnifiedInboxData() {
      const unassignedDocs = Store.getUnassignedNodes(hooks.isItemVisible)
        .filter(isInboxAllowedDoc)
        .sort((a, b) => (b.updatedAt || b.createdAt || 0) - (a.updatedAt || a.createdAt || 0));
      const dfp = hooks.loadDfpState();
      const memos = unassignedDocs.filter((d) => !hooks.isSpreadsheetItem(d) && (!d.driveFile || /\.md$/i.test(d.name || '')));
      const files = unassignedDocs.filter((d) => !memos.includes(d));
      const backlogTasks = (dfp.backlog || []).filter((t) => !t.docId || !unassignedDocs.some((d) => d.id === t.docId));
      return {
        unassignedDocs,
        memos,
        files,
        backlogTasks,
        doneTasks: dfp.archive || [],
        totalCount: unassignedDocs.length + backlogTasks.length
      };
    }

    function getLinkedCount(entityId) {
      const seen = new Set();
      (Store.state.relations || []).forEach((r) => {
        if (r.sourceId === entityId || r.targetId === entityId) {
          const otherId = r.sourceId === entityId ? r.targetId : r.sourceId;
          const n = Store.findNodeAndParent(otherId)?.node;
          if (n && hooks.isItemVisible(n)) seen.add(n.id);
        }
      });
      return seen.size;
    }

    function getDocPrimaryParaLabel(doc) {
      const rels = Store.getRelationsForNode(doc.id);
      if (rels.projects?.length) return '프로젝트';
      if (rels.areas?.length) return '영역';
      if (rels.resources?.length) return '자료';
      if (rels.archives?.length) return '보관';
      return '수신함';
    }

    function computeKpis() {
      const projects = getActiveProjects();
      const dueThisWeek = projects.filter((p) => {
        const d = computeDdayInfo(p.dueDate).days;
        return d !== null && d <= 7;
      }).length;
      const inbox = getUnifiedInboxData();
      const archivedThisMonth = Store.getParaEntities('archive').filter((e) => isThisMonth(e.archivedAt || e.updatedAt)).length;
      return {
        activeProjects: projects.length,
        dueThisWeek,
        inboxCount: inbox.totalCount,
        archivedThisMonth
      };
    }

    // ---- Project Edit / Create Modal (with Life Goal, Hierarchy Parent, Past R-Card Reuse, 5-Why Link) ----
    function renderPemReuseRecommendations() {
      const box = $('pem-reuse-box');
      const listEl = $('pem-reuse-list');
      if (!box || !listEl) return;
      const pType = $('pem-type')?.value || 'project';
      const isEdit = Boolean($('pem-id')?.value?.trim());
      if (pType !== 'project' || isEdit) {
        box.style.display = 'none';
        return;
      }
      const q = `${$('pem-name')?.value || ''} ${$('pem-summary')?.value || ''}`.trim();
      const recs = Store.getRecommendedDeliverables(q).slice(0, 5);
      if (recs.length === 0) {
        box.style.display = 'none';
        return;
      }
      box.style.display = 'block';
      listEl.innerHTML = recs.map(({ doc, project }) => `
        <label class="sb-pem-reuse-row">
          <input type="checkbox" class="sb-pem-reuse-chk" value="${esc(doc.id)}">
          <span>
            <strong>${esc(doc.name.replace(/\.md$/i, ''))}</strong>
            <small>${esc(Store.getParaCode(project))} ${esc(project.name)} · ♻️ ${Number(doc.reuseCount || 0)}회</small>
          </span>
        </label>
      `).join('');
    }

    function openProjectModal(entity = null, defaultType = 'project') {
      const modal = $('para-entity-modal');
      if (!modal) return;
      const isEdit = Boolean(entity);
      const pType = entity?.paraType || defaultType;
      const typeLabelMap = { project: '프로젝트', area: '영역', resource: '자료', archive: '보관 항목' };

      $('pem-title').textContent = isEdit
        ? `${typeLabelMap[pType] || '항목'} 편집`
        : `새 ${typeLabelMap[pType] || '프로젝트'} 만들기`;
      $('pem-id').value = entity?.id || '';
      $('pem-type').value = pType;
      $('pem-name').value = entity?.name || '';
      $('pem-summary').value = entity?.summary || '';
      const aiVisSel = $('pem-ai-visibility');
      if (aiVisSel) {
        aiVisSel.value = Store.getParaAiVisibility ? Store.getParaAiVisibility(entity) : (entity?.aiVisibility || 'open');
      }

      const projFields = $('pem-project-fields');
      if (projFields) projFields.style.display = pType === 'project' ? 'grid' : 'none';
      if (pType === 'project') {
        $('pem-due').value = entity?.dueDate || '';
        const catSel = $('pem-category');
        if (catSel) catSel.value = entity?.projectCategory || '';
        const tplField = $('pem-template-field');
        const tplSel = $('pem-template-source');
        if (tplField) tplField.style.display = isEdit ? 'none' : '';
        if (tplSel && !isEdit) {
          Store.ensureArchivedProjectTemplates?.();
          const allProjs = (Store.state.paraEntities || []).filter((e) => e.paraType === 'project');
          const templates = allProjs.filter((e) => e.isTemplate);
          const others = allProjs.filter((e) => !e.isTemplate);
          tplSel.innerHTML =
            `<option value="">불러오지 않음 (빈 프로젝트로 시작)</option>` +
            (templates.length ? `<optgroup label="📐 아카이브 기본 템플릿">${templates.map((t) => `<option value="${esc(t.id)}" data-cat="${esc(t.projectCategory || '')}">${esc(t.name)}</option>`).join('')}</optgroup>` : '') +
            (others.length ? `<optgroup label="📂 기존 진행·완료 프로젝트 절차 복제">${others.map((p) => `<option value="${esc(p.id)}" data-cat="${esc(p.projectCategory || '')}">${p.archived ? '[완료] ' : '[진행] '}${esc(p.name)}${p.projectCategory ? ` (${esc(p.projectCategory)})` : ''}</option>`).join('')}</optgroup>` : '');
          tplSel.value = '';
        }
        const sdChk = $('pem-sameday');
        if (sdChk) {
          const today = hooks.getTodayYMD();
          sdChk.checked = Boolean(entity && entity.dueDate === today && (!entity.startDate || entity.startDate === today));
        }
        $('pem-status').value = entity?.status || 'active';
        $('pem-progress').value = String(entity?.progress ?? 0);
        $('pem-progress-val').textContent = `${entity?.progress ?? 0}%`;

        // Populate Life Goal 5 selector
        const lgSel = $('pem-life-goal');
        if (lgSel) {
          const goals = (Store.state.lifeGoals || []).filter((g) => g.title);
          lgSel.innerHTML = `<option value="">연결 안 함</option>` +
            goals.map((g, i) => `<option value="${esc(g.id)}"${entity?.lifeGoalId === g.id ? ' selected' : ''}>목표 ${i + 1}: ${esc(g.title)}</option>`).join('');
        }
        // Populate Parent Project (Hierarchy Level) selector
        const ppSel = $('pem-parent-proj');
        if (ppSel) {
          const projs = Store.getParaEntities('project', { onlyActive: true }).filter((p) => p.id !== entity?.id);
          ppSel.innerHTML = `<option value="">최상위 프로젝트 (Lv.1)</option>` +
            projs.map((p) => `<option value="${esc(p.id)}"${entity?.parentProjectId === p.id ? ' selected' : ''}>Lv.${Store.getProjectLevel(p.id)} · ${esc(Store.getParaCode(p))} ${esc(p.name)}</option>`).join('');
        }
        const colorInp = $('pem-color');
        if (colorInp) {
          const defColor = global.BrainViewEngine?.getL1ProjectColor?.(entity || { id: 'new' }) || '#4f46e5';
          colorInp.value = (entity?.color && /^#[0-9a-f]{6}$/i.test(entity.color)) ? entity.color : defColor;
        }
      }

      const reqBtn = $('pem-open-req-btn');
      if (reqBtn) reqBtn.style.display = pType === 'project' ? 'inline-flex' : 'none';

      const completeBtn = $('pem-complete-archive-btn');
      if (completeBtn) {
        completeBtn.style.display = (isEdit && pType === 'project' && !entity.archived) ? 'inline-flex' : 'none';
      }
      const delBtn = $('pem-delete-btn');
      if (delBtn) delBtn.style.display = isEdit ? 'inline-flex' : 'none';

      const wfHost = $('pem-workflow-diagram');
      if (wfHost) {
        if (isEdit && pType === 'project') {
          wfHost.style.display = 'block';
          renderPemWorkflowDiagram(entity);
        } else {
          wfHost.style.display = 'none';
          wfHost.innerHTML = '';
        }
      }

      renderPemReuseRecommendations();
      modal.style.display = 'flex';
      setTimeout(() => $('pem-name')?.focus(), 20);
    }

    function renderPemWorkflowDiagram(entity, pickerSlot = '') {
      const host = $('pem-workflow-diagram');
      if (!host || !entity) return;
      const allActive = (Store.getParaEntities('project', { onlyActive: true }) || []).filter((p) => p.id !== entity.id);
      const parentP = entity.parentProjectId ? Store.findParaEntity?.(entity.parentProjectId) : null;
      const prevP = entity.prevProjectId ? Store.findParaEntity?.(entity.prevProjectId) : null;
      const nextP = entity.nextProjectId ? Store.findParaEntity?.(entity.nextProjectId) : null;
      const childProjs = allActive.filter((p) => p.parentProjectId === entity.id);

      const slotBtn = (slot, icon, label, targetP) => `
        <div class="sb-pem-wf-slot${pickerSlot === slot ? ' is-picking' : ''}${targetP ? ' is-filled' : ''}">
          <button type="button" class="sb-pem-wf-slot-btn" data-pwf-pick="${slot}">
            <span class="sb-pem-wf-lbl">${icon} ${label}</span>
            <strong class="sb-pem-wf-val">${targetP ? esc(targetP.name) : '+ 선택'}</strong>
          </button>
          ${targetP ? `<button type="button" class="sb-pem-wf-x" data-pwf-clear="${slot}" title="연결 해제">✕</button>` : ''}
        </div>
      `;

      const pickerLabels = {
        parent: '⬆️ 상위 프로젝트 선택',
        prev: '⬅️ 이전 프로세스 프로젝트 선택',
        next: '➡️ 다음 프로세스 프로젝트 선택',
        child: '⬇️ 하위 프로젝트로 연결할 프로젝트 선택'
      };

      const pickerCandidates = pickerSlot === 'child'
        ? allActive.filter((p) => p.parentProjectId !== entity.id && p.id !== entity.parentProjectId)
        : allActive;

      host.innerHTML = `
        <div class="sb-pem-wf-head">🔀 2D 프로젝트 체계도 (상위·하위 · 이전·다음 프로세스 연결)</div>
        <div class="sb-pem-wf-grid">
          <div class="sb-pem-wf-row-center">${slotBtn('parent', '⬆️', '상위 프로젝트', parentP)}</div>
          <div class="sb-pem-wf-vconn">│</div>
          <div class="sb-pem-wf-row-mid">
            ${slotBtn('prev', '⬅️', '이전 프로세스', prevP)}
            <span class="sb-pem-wf-hconn">→</span>
            <div class="sb-pem-wf-center-node">🚀 ${esc(entity.name)}</div>
            <span class="sb-pem-wf-hconn">→</span>
            ${slotBtn('next', '➡️', '다음 프로세스', nextP)}
          </div>
          <div class="sb-pem-wf-vconn">│</div>
          <div class="sb-pem-wf-row-bottom">
            <div class="sb-pem-wf-children">
              ${childProjs.map((cp) => `
                <span class="sb-pem-wf-child-chip">
                  <span>↳ ${esc(cp.name)}</span>
                  <button type="button" data-pwf-unchild="${esc(cp.id)}" title="하위 연결 해제">✕</button>
                </span>
              `).join('')}
              <button type="button" class="sb-pem-wf-add-child" data-pwf-pick="child">＋ 하위 프로젝트 연결</button>
            </div>
          </div>
        </div>
        ${pickerSlot ? `
          <div class="sb-pem-wf-picker">
            <div class="sb-pem-wf-picker-head">
              <span>${pickerLabels[pickerSlot] || '프로젝트 선택'}</span>
              <button type="button" class="sb-btn-subtle" data-pwf-pick="" style="padding:1px 6px; font-size:11px;">닫기</button>
            </div>
            <div class="sb-pem-wf-picker-list">
              ${pickerCandidates.length > 0 ? pickerCandidates.map((p) => `
                <button type="button" class="sb-pem-wf-picker-item" data-pwf-assign="${pickerSlot}::${esc(p.id)}">
                  <span>Lv.${Store.getProjectLevel(p.id)}</span>
                  <strong>${esc(p.name)}</strong>
                </button>
              `).join('') : `<div class="sb-muted-sm" style="padding:6px;">연결 가능한 다른 프로젝트가 없습니다.</div>`}
            </div>
          </div>
        ` : ''}
      `;

      host.querySelectorAll('[data-pwf-pick]').forEach((b) => {
        b.addEventListener('click', () => {
          const nextSlot = b.dataset.pwfPick || '';
          renderPemWorkflowDiagram(entity, pickerSlot === nextSlot ? '' : nextSlot);
        });
      });

      host.querySelectorAll('[data-pwf-clear]').forEach((b) => {
        b.addEventListener('click', (e) => {
          e.stopPropagation();
          const slot = b.dataset.pwfClear;
          if (slot === 'parent') {
            Store.setProjectParent?.(entity.id, '');
            if ($('pem-parent-proj')) $('pem-parent-proj').value = '';
          } else if (slot === 'prev') {
            const oldPrev = entity.prevProjectId ? Store.findParaEntity?.(entity.prevProjectId) : null;
            if (oldPrev && oldPrev.nextProjectId === entity.id) Store.updateParaEntity(oldPrev.id, { nextProjectId: '' });
            Store.updateParaEntity(entity.id, { prevProjectId: '' });
          } else if (slot === 'next') {
            const oldNext = entity.nextProjectId ? Store.findParaEntity?.(entity.nextProjectId) : null;
            if (oldNext && oldNext.prevProjectId === entity.id) Store.updateParaEntity(oldNext.id, { prevProjectId: '' });
            Store.updateParaEntity(entity.id, { nextProjectId: '' });
          }
          hooks.saveAndRender();
          renderPemWorkflowDiagram(Store.findParaEntity(entity.id) || entity, '');
        });
      });

      host.querySelectorAll('[data-pwf-unchild]').forEach((b) => {
        b.addEventListener('click', () => {
          const cid = b.dataset.pwfUnchild;
          if (cid) Store.setProjectParent?.(cid, '');
          hooks.saveAndRender();
          renderPemWorkflowDiagram(Store.findParaEntity(entity.id) || entity, '');
        });
      });

      host.querySelectorAll('[data-pwf-assign]').forEach((b) => {
        b.addEventListener('click', () => {
          const [slot, targetId] = String(b.dataset.pwfAssign || '').split('::');
          if (!slot || !targetId) return;
          if (slot === 'parent') {
            Store.setProjectParent?.(entity.id, targetId);
            if ($('pem-parent-proj')) $('pem-parent-proj').value = targetId;
          } else if (slot === 'child') {
            Store.setProjectParent?.(targetId, entity.id);
          } else if (slot === 'prev') {
            Store.updateParaEntity(entity.id, { prevProjectId: targetId });
            Store.updateParaEntity(targetId, { nextProjectId: entity.id });
          } else if (slot === 'next') {
            Store.updateParaEntity(entity.id, { nextProjectId: targetId });
            Store.updateParaEntity(targetId, { prevProjectId: entity.id });
          }
          hooks.saveAndRender();
          renderPemWorkflowDiagram(Store.findParaEntity(entity.id) || entity, '');
        });
      });
    }

    function bindProjectModalOnce() {
      const modal = $('para-entity-modal');
      if (!modal || modal.dataset.bound === '1') return;
      modal.dataset.bound = '1';

      const close = () => { modal.style.display = 'none'; };
      $('pem-close-btn')?.addEventListener('click', close);
      $('pem-cancel-btn')?.addEventListener('click', close);
      modal.addEventListener('click', (e) => { if (e.target === modal) close(); });

      $('pem-progress')?.addEventListener('input', (e) => {
        if ($('pem-progress-val')) $('pem-progress-val').textContent = `${e.target.value}%`;
      });
      modal.querySelectorAll('[data-pem-swatch]').forEach((sw) => {
        sw.addEventListener('click', () => {
          const c = sw.dataset.pemSwatch;
          if (c && $('pem-color')) $('pem-color').value = c;
        });
      });
      $('pem-sameday')?.addEventListener('change', (e) => {
        if (e.target.checked && $('pem-due')) {
          $('pem-due').value = hooks.getTodayYMD();
        }
      });
      $('pem-edit-life-goals-btn')?.addEventListener('click', (e) => {
        e.preventDefault();
        e.stopPropagation();
        gtd?.openLifeGoalsModal();
      });
      $('pem-category')?.addEventListener('change', (e) => {
        const cat = e.target.value;
        const tplSel = $('pem-template-source');
        if (!cat || !tplSel || $('pem-id')?.value?.trim()) return;
        const matchOpt = Array.from(tplSel.options).find((o) => o.dataset.cat === cat);
        if (matchOpt) tplSel.value = matchOpt.value;
      });
      $('pem-name')?.addEventListener('input', renderPemReuseRecommendations);
      $('pem-summary')?.addEventListener('input', renderPemReuseRecommendations);

      $('pem-open-req-btn')?.addEventListener('click', () => {
        let id = $('pem-id').value.trim();
        if (!id) {
          const name = $('pem-name').value.trim();
          if (!name) {
            hooks.showToast('요구사항 분석을 열기 전에 프로젝트 이름을 먼저 입력해 주세요.');
            $('pem-name').focus();
            return;
          }
          const created = Store.declareParaEntity({
            paraType: 'project',
            name,
            summary: $('pem-summary').value.trim(),
            dueDate: $('pem-due').value.trim(),
            status: $('pem-status').value || 'active',
            progress: Number($('pem-progress').value || 0),
            lifeGoalId: $('pem-life-goal')?.value || '',
            parentProjectId: $('pem-parent-proj')?.value || ''
          });
          if (!created) return;
          id = created.id;
          $('pem-id').value = id;
          hooks.saveAndRender();
        }
        close();
        openProjectDetail(id, 'requirements');
        projectWorkspace?.openRequirementEditorModal(id, null, () => renderAll());
      });

      $('pem-form')?.addEventListener('submit', (e) => {
        e.preventDefault();
        const id = $('pem-id').value.trim();
        const pType = $('pem-type').value || 'project';
        const name = $('pem-name').value.trim();
        const summary = $('pem-summary').value.trim();
        const aiVisibility = $('pem-ai-visibility')?.value || 'open';
        if (!name) {
          $('pem-name').focus();
          return;
        }
        Store.saveStateForUndo();
        if (id) {
          const patch = { name, summary, aiVisibility };
          if (pType === 'project') {
            patch.dueDate = $('pem-due').value.trim();
            patch.status = $('pem-status').value || 'active';
            patch.progress = Number($('pem-progress').value || 0);
            patch.lifeGoalId = $('pem-life-goal')?.value || '';
            patch.projectCategory = $('pem-category')?.value || '';
            patch.color = $('pem-color')?.value || '';
            if (patch.status === 'completed') {
              patch.archived = true;
              patch.progress = 100;
            }
          }
          Store.updateParaEntity(id, patch);
          if (pType === 'project') {
            Store.setProjectParent(id, $('pem-parent-proj')?.value || '');
          }
          global.BrainManagerAI?.syncIndexDoc?.();
          hooks.showToast(`"${name}" 수정되었습니다.`);
        } else {
          const created = Store.declareParaEntity({
            paraType: pType,
            name,
            summary,
            aiVisibility,
            archived: pType === 'archive',
            dueDate: pType === 'project' ? $('pem-due').value.trim() : '',
            status: pType === 'project' ? ($('pem-status').value || 'active') : '',
            progress: pType === 'project' ? Number($('pem-progress').value || 0) : 0,
            lifeGoalId: pType === 'project' ? ($('pem-life-goal')?.value || '') : '',
            parentProjectId: pType === 'project' ? ($('pem-parent-proj')?.value || '') : '',
            color: pType === 'project' ? ($('pem-color')?.value || '') : ''
          });
          if (created && pType === 'project') {
            const catVal = $('pem-category')?.value || '';
            if (catVal) {
              created.projectCategory = catVal;
              Store.persistParaEntities?.();
            }
            const tplSrcId = $('pem-template-source')?.value || '';
            let clonedSteps = 0;
            if (tplSrcId && typeof Store.cloneProjectWorkflowTemplate === 'function') {
              clonedSteps = Store.cloneProjectWorkflowTemplate(tplSrcId, created);
            }
            // Pull checked recommended past R-cards & increment reuseCount!
            let reused = 0;
            modal.querySelectorAll('.sb-pem-reuse-chk:checked').forEach((chk) => {
              const rdoc = Store.findNodeAndParent(chk.value)?.node;
              if (rdoc) {
                Store.addRelation({ sourceId: rdoc.id, targetId: created.id, type: 'project', label: '재사용 인용' });
                Store.incrementCardReuse(rdoc.id);
                reused++;
              }
            });
            const notes = [];
            if (clonedSteps > 0) notes.push(`업무 절차 ${clonedSteps}단계 복사 (요구사항 재정의·차이점 식별 포함)`);
            if (reused > 0) notes.push(`과거 산출물 ${reused}건 불러오기`);
            hooks.showToast(
              notes.length > 0
                ? `"${created.name}" 생성 완료! (${notes.join(' · ')})`
                : `"${created.name}" 생성되었습니다.`
            );
          } else if (created) {
            hooks.showToast(`"${created.name}" 생성되었습니다.`);
          }
        }
        close();
        hooks.saveAndRender();
        renderAll();
      });

      $('pem-complete-archive-btn')?.addEventListener('click', () => {
        const id = $('pem-id').value.trim();
        const ent = Store.findParaEntity(id);
        if (!ent) return;
        close();
        if (projectWorkspace) {
          projectWorkspace.openProjectCompleteModal(ent, () => renderAll());
        } else {
          Store.completeAndArchiveProject(id);
          hooks.saveAndRender();
          renderAll();
        }
      });

      $('pem-delete-btn')?.addEventListener('click', () => {
        const id = $('pem-id').value.trim();
        const ent = Store.findParaEntity(id);
        if (!ent || !confirm(`"${ent.name}" 선언을 삭제할까요? (연결된 물리 파일은 삭제되지 않습니다)`)) return;
        Store.removeParaEntity(id);
        close();
        hooks.saveAndRender();
        renderAll();
        hooks.showToast(`"${ent.name}" 삭제되었습니다.`);
      });
    }

    // ---- Quick Classify Popover ([P] [A] [R] buttons — Multi-Select Supported!) ----
    function openQuickClassifyMenu(anchorEl, doc, paraType) {
      closeQuickClassifyMenu();
      const pop = document.createElement('div');
      pop.className = 'sb-quick-classify-pop';
      pop.id = 'sb-quick-classify-pop';

      const typeNames = { project: '프로젝트', area: '영역', resource: '자료' };

      const getConnectedSet = () => {
        const rels = Store.getRelationsForNode(doc.id);
        const list = paraType === 'project' ? rels.projects : (paraType === 'area' ? rels.areas : rels.resources);
        return new Set((list || []).map((x) => x.node?.id).filter(Boolean));
      };

      const renderPopContent = () => {
        const entities = Store.getParaEntities(paraType, { onlyActive: true });
        const connectedSet = getConnectedSet();
        pop.innerHTML =
          `<div class="sb-qcp-head">` +
          `  <span>${typeNames[paraType]} 연결 <small style="opacity:0.7;">(중복 선택)</small></span>` +
          `  <button type="button" class="sb-icon-btn-xs" data-qcp-close="1">${svg('close', 12)}</button>` +
          `</div>` +
          `<div class="sb-qcp-list">` +
          (entities.length > 0
            ? entities.map((e) => {
                const isOn = connectedSet.has(e.id);
                return (
                  `<button type="button" class="sb-qcp-item ${isOn ? 'is-selected' : ''}" data-eid="${esc(e.id)}">` +
                  `  <span class="sb-qcp-chk">${isOn ? '☑' : '☐'}</span>` +
                  `  <span class="sb-code-pill-xs">${esc(Store.getParaCode(e))}</span>` +
                  `  <span style="flex:1; overflow:hidden; text-overflow:ellipsis;">${esc(e.name)}</span>` +
                  `</button>`
                );
              }).join('')
            : `<div class="sb-qcp-empty">아직 ${typeNames[paraType]}가 없어요</div>`) +
          `</div>` +
          `<form class="sb-qcp-create">` +
          `  <input type="text" class="sb-qcp-input" placeholder="새 ${typeNames[paraType]} 만들고 연결...">` +
          `  <button type="submit" class="sb-qcp-submit">추가</button>` +
          `</form>` +
          `<div class="sb-qcp-foot">` +
          `  <span class="sb-muted-sm">${connectedSet.size}개 연결됨</span>` +
          `  <button type="button" class="sb-btn-primary-xs" data-qcp-done="1">완료</button>` +
          `</div>`;

        pop.querySelector('[data-qcp-close]')?.addEventListener('click', closeQuickClassifyMenu);
        pop.querySelector('[data-qcp-done]')?.addEventListener('click', () => {
          closeQuickClassifyMenu();
          renderAll();
        });

        pop.querySelectorAll('.sb-qcp-item').forEach((btn) => {
          btn.addEventListener('click', () => {
            const eid = btn.dataset.eid;
            const ent = Store.findParaEntity(eid);
            if (!ent) return;
            const existing = (Store.state.relations || []).find(
              (r) => r.type === paraType && (
                (r.sourceId === doc.id && r.targetId === ent.id) ||
                (r.sourceId === ent.id && r.targetId === doc.id)
              )
            );
            if (existing) {
              Store.removeRelation(existing.id);
              hooks.showToast(`"${doc.name.replace(/\.md$/i, '')}" ↔ ${typeNames[paraType]} [${ent.name}] 연결 해제`);
            } else {
              Store.addRelation({ sourceId: doc.id, targetId: ent.id, type: paraType });
              const subCnt = Store.getAllDescendantCards(doc.id).length;
              const subNote = subCnt > 0 && (paraType === 'project' || paraType === 'area') ? ` (하위 ${subCnt}건 자동 상속)` : '';
              hooks.showToast(`"${doc.name.replace(/\.md$/i, '')}" → ${typeNames[paraType]} [${ent.name}] 연결됨${subNote}`);
            }
            Store.touchNode(doc);
            hooks.saveAndRender();
            renderPopContent();
          });
        });

        pop.querySelector('.sb-qcp-create')?.addEventListener('submit', (e) => {
          e.preventDefault();
          const inp = pop.querySelector('.sb-qcp-input');
          const newName = String(inp?.value || '').trim();
          if (!newName) return;
          const created = Store.declareParaEntity({ paraType, name: newName });
          if (created) {
            Store.addRelation({ sourceId: doc.id, targetId: created.id, type: paraType });
            Store.touchNode(doc);
            hooks.saveAndRender();
            hooks.showToast(`새 ${typeNames[paraType]} "${created.name}" 생성 및 연결 완료`);
            renderPopContent();
          }
        });
      };

      document.body.appendChild(pop);
      const rect = anchorEl.getBoundingClientRect();
      const popW = 248;
      const left = Math.max(8, Math.min(window.innerWidth - popW - 10, rect.right - popW));
      const top = Math.min(window.innerHeight - 290, rect.bottom + 6);
      pop.style.left = `${left}px`;
      pop.style.top = `${top}px`;

      pop.addEventListener('click', (e) => e.stopPropagation());
      renderPopContent();
      openClassifyPopover = pop;
    }

    function closeQuickClassifyMenu() {
      if (openClassifyPopover) {
        openClassifyPopover.remove();
        openClassifyPopover = null;
      }
    }

    // ---- Quick Memo Capture (Unified MD Card: Inbox / Core / Sub-Card) ----
    function captureQuickMemo({
      title = '',
      body = '',
      addToTodo = false,
      isTodayCore = false,
      cardRole = '',
      isQuickMemo = false,
      coreTime = '',
      customTags = [],
      paraType = '',
      paraId = '',
      parentDoc = null,
      startDate = '',
      endDate = ''
    }) {
      const rawTitleIn = String(title || '').trim();
      const rawBodyIn = String(body || '').trim();
      if (!rawTitleIn && !rawBodyIn) return null;

      const titleMention = extractProjectMentionsAndStrip(rawTitleIn);
      const bodyMention = extractProjectMentionsAndStrip(rawBodyIn);
      const titleDateRes = extractDateHashtagsAndStrip(titleMention.cleanText);
      const bodyDateRes = extractDateHashtagsAndStrip(bodyMention.cleanText);
      const titleTimeRes = extractTimeHashtagsAndStrip(titleDateRes.cleanText);
      const bodyTimeRes = extractTimeHashtagsAndStrip(bodyDateRes.cleanText);
      const titleActRes = extractActionMentionsAndStrip(titleTimeRes.cleanText);
      const bodyActRes = extractActionMentionsAndStrip(bodyTimeRes.cleanText);
      const matchedActionMap = new Map();
      [...titleActRes.matchedActions, ...bodyActRes.matchedActions].forEach((a) => matchedActionMap.set(a.id, a));
      const matchedActions = Array.from(matchedActionMap.values());
      const actionTotalSec = matchedActions.reduce((acc, a) => acc + Math.max(0, Number(a.totalSec || 0)), 0);
      const actionTotalMins = actionTotalSec > 0 ? Math.max(1, Math.round(actionTotalSec / 60)) : 0;

      const parsedHashStart = titleDateRes.startDate || bodyDateRes.startDate || '';
      const parsedHashEnd = titleDateRes.endDate || bodyDateRes.endDate || '';
      const parsedHashStartTime = titleTimeRes.startTime || bodyTimeRes.startTime || '';
      const parsedHashEndTime = titleTimeRes.endTime || bodyTimeRes.endTime || '';
      const bangLocRe = /!\[([^\]]+)\](?!\()/;
      const titleBangM = titleActRes.cleanText.match(bangLocRe);
      const bodyBangM = !titleBangM ? bodyActRes.cleanText.match(bangLocRe) : null;
      const rawParsedLoc = (titleBangM?.[1] || bodyBangM?.[1] || '').trim();
      const resolvedLoc = rawParsedLoc && Store.resolveSavedLocation ? Store.resolveSavedLocation(rawParsedLoc) : null;
      const parsedLocation = resolvedLoc?.matched ? resolvedLoc.address : rawParsedLoc;
      const rawTitle = rawParsedLoc && titleBangM
        ? (titleActRes.cleanText.replace(bangLocRe, '').replace(/\s{2,}/g, ' ').trim() || rawParsedLoc)
        : titleActRes.cleanText;
      const rawBody = bodyActRes.cleanText;
      const mentionedProjs = new Map();
      [...titleMention.matchedProjects, ...bodyMention.matchedProjects].forEach((p) => mentionedProjs.set(p.id, p));

      Store.saveStateForUndo();
      const todayStr = hooks.getTodayYMD();
      const inboxFolder = hooks.getOrCreateDailyMemoFolder();
      const firstLine = (rawTitle || rawBody.split('\n')[0] || '메모')
        .replace(/^[#\-*\s]+/, '')
        .slice(0, 44)
        .trim() || '메모';
      const fileName = hooks.getUniqueNameInFolder(inboxFolder, firstLine, '.md');
      const now = Date.now();
      let coreFlag = Boolean(isTodayCore || addToTodo);
      if (coreFlag && getTodayCoreCards().length >= 3) {
        coreFlag = false;
        hooks.showToast('오늘의 핵심은 최대 3개까지만 등록할 수 있습니다. (수신함에 일반 카드로 저장됨)');
      }
      const roleVal = ['T', 'A', 'N', 'S', 'R', 'M', 'L'].includes(cardRole) ? cardRole : (coreFlag ? 'T' : 'N');
      const cleanTags = Array.isArray(customTags)
        ? customTags.map((t) => String(t).trim().replace(/^#+/, '')).filter(Boolean)
        : String(customTags || '').split(/[,\s]+/).map((t) => t.trim().replace(/^#+/, '')).filter(Boolean);
      const effStartIn = parsedHashStart || String(startDate || '').trim();
      const effEndIn = parsedHashEnd || String(endDate || '').trim();
      const hasAnyMeta = Boolean(paraId || mentionedProjs.size > 0 || effStartIn || effEndIn || parsedHashStartTime || coreFlag || parentDoc || matchedActions.length > 0);

      // 오늘 할일 / 프로젝트 할일 기본값: 별도 시간 지시 없으면 오늘 + 생성시각 ~ +1시간 (단, #시간 또는 $행동 호출 시 우선 반영!)
      const defWin = Store.getDefaultTaskTimeWindow ? Store.getDefaultTaskTimeWindow() : null;
      const explicitTime = String(parsedHashStartTime || coreTime || '').trim();
      const isTaskWithProjOrToday = (roleVal === 'T' || matchedActions.length > 0) && (coreFlag || addToTodo || effStartIn === todayStr || paraType === 'project' || mentionedProjs.size > 0 || matchedActions.length > 0 || (!effStartIn && !effEndIn && !isQuickMemo));
      const finalStartDate = effStartIn || ((isTaskWithProjOrToday || parsedHashStartTime) && defWin ? defWin.startDate : '');
      const finalEndDate = effEndIn || finalStartDate;
      let finalStartTime = explicitTime;
      let finalEndTime = String(parsedHashEndTime || '').trim();
      const durMinsToUse = actionTotalMins > 0 ? actionTotalMins : 60;
      if (!finalStartTime && isTaskWithProjOrToday && defWin && (!startDate || startDate === todayStr)) {
        finalStartTime = defWin.startTime;
        if (actionTotalMins > 0 && /^\d{1,2}:\d{2}$/.test(finalStartTime)) {
          const [hh, mm] = finalStartTime.split(':').map(Number);
          const endM = Math.min(23 * 60 + 59, hh * 60 + mm + durMinsToUse);
          finalEndTime = `${String(Math.floor(endM / 60)).padStart(2, '0')}:${String(endM % 60).padStart(2, '0')}`;
        } else {
          finalEndTime = defWin.endTime;
        }
      } else if (finalStartTime && !finalEndTime && /^\d{1,2}:\d{2}$/.test(finalStartTime)) {
        const [hh, mm] = finalStartTime.split(':').map(Number);
        const endM = Math.min(23 * 60 + 59, hh * 60 + mm + durMinsToUse);
        finalEndTime = `${String(Math.floor(endM / 60)).padStart(2, '0')}:${String(endM % 60).padStart(2, '0')}`;
      }
      const actionSummaryNote = matchedActions.length > 0
        ? `\n\n- ⏱️ 호출된 행동: ${matchedActions.map((a) => `${a.name} (${Math.max(1, Math.round((a.totalSec || 0) / 60))}분)`).join(', ')}\n`
        : '';

      const newDoc = {
        id: Store.genId(),
        type: 'doc',
        name: fileName,
        icon: roleVal === 'A' ? '⏱️' : (roleVal === 'L' ? '📍' : (roleVal === 'T' ? '☑️' : (roleVal === 'R' ? '📦' : (roleVal === 'S' ? '📚' : '📝')))),
        tag: cleanTags.length
          ? cleanTags.map((t) => `#${t}`).join(' ')
          : (roleVal === 'A' ? `#행동 #${todayStr}` : (roleVal === 'L' ? `#장소 #${todayStr}` : ((paraId || mentionedProjs.size > 0) ? `#메모 #${todayStr}` : (isQuickMemo ? '#빠른메모' : `#수신함 #${todayStr}`)))),
        customTags: cleanTags,
        cardRole: roleVal,
        cardKind: roleVal === 'A' ? 'action' : (roleVal === 'L' ? 'location' : (roleVal === 'T' ? 'task' : (roleVal === 'N' ? 'memo' : (roleVal === 'R' ? 'deliverable' : 'note')))),
        isQuickMemo: Boolean(isQuickMemo) && !hasAnyMeta,
        isTodayCore: coreFlag,
        coreAssignedDate: coreFlag ? todayStr : '',
        coreTime: finalStartTime,
        startTime: finalStartTime,
        endTime: finalEndTime,
        isSchedule: Boolean(explicitTime || parsedLocation || matchedActions.length > 0),
        location: parsedLocation,
        linkedActionIds: matchedActions.map((a) => a.id),
        completed: false,
        parentCardId: parentDoc ? parentDoc.id : '',
        summary: (rawBody ? (rawTitle ? `# ${rawTitle}\n\n${rawBody}` : rawBody) : `# ${firstLine}`)
          + (parsedLocation && !rawBody.includes(parsedLocation) ? `\n\n- 장소: ${parsedLocation}\n` : '')
          + actionSummaryNote,
        link: '',
        dailyDate: todayStr,
        createdAt: now,
        updatedAt: now
      };
      inboxFolder.children.unshift(newDoc);

      if (finalStartDate || finalEndDate) {
        Store.updateCardSchedule(newDoc, { startDate: finalStartDate || finalEndDate, endDate: finalEndDate || finalStartDate });
      }
      if (paraType && paraId && Store.findParaEntity(paraId)) {
        Store.addRelation({ sourceId: newDoc.id, targetId: paraId, type: paraType });
      }
      mentionedProjs.forEach((p) => {
        Store.addRelation({ sourceId: newDoc.id, targetId: p.id, type: 'project', label: p.name });
      });
      if (parentDoc) {
        Store.linkSubCard(parentDoc, newDoc, { inheritPara: true });
        expandedDashIds.add(parentDoc.id);
      }

      const linkedProjNames = Array.from(mentionedProjs.values()).map((p) => p.name);
      hooks.saveAndRender();
      hooks.syncDocAfterSave(newDoc);
      renderAll();
      hooks.showToast(
        parentDoc
          ? `↳ 하위 카드 저장됨: ${firstLine}`
          : (linkedProjNames.length > 0
            ? `🚀 [${linkedProjNames.join(', ')}]에 바로 지정 저장됨: ${firstLine}`
            : (coreFlag
              ? `★ 오늘의 핵심 + 수신함에 저장됨: ${firstLine}`
              : (paraId ? `저장됨: ${fileName}` : `수신함(Inbox)에 자동 저장됨: ${fileName}`)))
      );
      return newDoc;
    }

    // ---- Render Left Sidebar inside Home Shell ----
    function renderSidebar() {
      const navEl = $('para-nav-list');
      const miniTreeEl = $('para-home-mini-tree');
      const foldersEl = $('para-home-folders');
      const footerEl = $('para-sidebar-status');
      if (!navEl) return;

      const kpis = computeKpis();
      const areaCnt = Store.getParaEntities('area', { onlyActive: true }).length;
      const resCnt = Store.getParaEntities('resource', { onlyActive: true }).length;
      const archCnt = Store.getParaEntities('archive').length;
      const reviewAlertCnt = getReviewAlerts().totalAlerts;

      const nextActCnt = Store.getProjectNextActionEntries(null, hooks.isItemVisible).length;
      const routineCnt = global.BrainViewEngine?.getRoutineDocs
        ? global.BrainViewEngine.getRoutineDocs(getAllVisibleDocs()).length
        : 0;
      const boardIconSvg = `<svg width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round"><rect x="3" y="3" width="18" height="18" rx="3"/><path d="M9 3v18"/><path d="M15 3v18"/></svg>`;
      const moreIconSvg = `<svg width="16" height="16" viewBox="0 0 24 24" fill="currentColor" aria-hidden="true"><circle cx="5" cy="12" r="2"/><circle cx="12" cy="12" r="2"/><circle cx="19" cy="12" r="2"/></svg>`;

      // 핵심 5개 메뉴만 기본 노출 (오늘 · 수신함 · 캘린더 · 프로젝트 · 진행 상태)
      const primaryItems = [
        { id: 'home', label: '오늘', icon: 'home', badge: 0 },
        { id: 'inbox', label: '수신함', icon: 'inbox', badge: kpis.inboxCount },
        { id: 'calendar', label: '캘린더', icon: 'calendar', badge: 0 },
        { id: 'project', label: '프로젝트', icon: 'project', badge: kpis.activeProjects, subtle: true },
        { id: 'status-board', label: '진행 상태', customSvg: boardIconSvg, badge: 0 }
      ];

      // 나머지 메뉴는 '더보기' 안에 정리
      const secondaryItems = [
        { id: 'routine', label: '루틴함', icon: 'clock', badge: routineCnt },
        { id: 'next-actions', label: '다음 행동', icon: 'check', badge: nextActCnt },
        { id: 'wiki', label: '나만의 위키', icon: 'resource', badge: global.BrainWiki ? global.BrainWiki.getAllPages().length : 0, subtle: true },
        { id: 'master-gantt', label: '전체 간트', icon: 'chart', badge: 0 },
        { id: 'area', label: '영역', icon: 'area', badge: areaCnt, subtle: true },
        { id: 'resource', label: '자료', icon: 'resource', badge: resCnt, subtle: true },
        { id: 'archive', label: '보관', icon: 'archive', badge: archCnt, subtle: true }
      ];

      const secondaryViewIds = new Set([...secondaryItems.map((x) => x.id), 'review', 'stats', 'security', 'history']);
      const isSecondaryActive = secondaryViewIds.has(activeView);

      const renderNavBtn = (it) => `
        <button type="button" class="sb-nav-item${activeView === it.id ? ' active' : ''}" data-pnav="${it.id}">
          <span class="sb-nav-ico">${it.customSvg || svg(it.icon, 16)}</span>
          <span class="sb-nav-lbl">${it.label}</span>
          ${it.badge > 0 ? `<span class="sb-nav-badge${it.subtle ? ' subtle' : ''}">${it.badge}</span>` : ''}
        </button>
      `;

      const restrictedCnt = [
        ...Store.getParaEntities('project', { onlyActive: true }),
        ...Store.getParaEntities('area', { onlyActive: true }),
        ...Store.getParaEntities('resource', { onlyActive: true })
      ].filter((e) => (Store.getParaAiVisibility ? Store.getParaAiVisibility(e) : (e.aiVisibility || 'open')) !== 'open').length;

      const moreBodyHtml = sidebarMoreOpen ? `
        <div class="sb-nav-more-group">
          ${secondaryItems.map(renderNavBtn).join('')}
          <div class="sb-nav-sep"></div>
          <button type="button" class="sb-nav-item${activeView === 'review' ? ' active' : ''}" data-pnav="review">
            <span class="sb-nav-ico">${svg('review', 16)}</span>
            <span class="sb-nav-lbl">주간 리뷰</span>
            ${reviewAlertCnt > 0 ? `<span class="sb-nav-dot" title="정리가 필요한 항목 ${reviewAlertCnt}건"></span>` : ''}
          </button>
          <button type="button" class="sb-nav-item${activeView === 'stats' ? ' active' : ''}" data-pnav="stats">
            <span class="sb-nav-ico">${svg('chart', 16)}</span>
            <span class="sb-nav-lbl">관심도 통계</span>
          </button>
          <button type="button" class="sb-nav-item${activeView === 'security' ? ' active' : ''}" data-pnav="security">
            <span class="sb-nav-ico"><svg width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round"><path d="M12 22s8-4 8-10V5l-8-3-8 3v7c0 6 8 10 8 10z"/></svg></span>
            <span class="sb-nav-lbl">보안</span>
            ${restrictedCnt > 0 ? `<span class="sb-nav-badge subtle" title="AI 노출 제한(제목만/비공개) 항목 수">${restrictedCnt}</span>` : ''}
          </button>
          <button type="button" class="sb-nav-item${activeView === 'history' ? ' active' : ''}" data-pnav="history">
            <span class="sb-nav-ico">${svg('clock', 16)}</span>
            <span class="sb-nav-lbl">변경 이력</span>
          </button>
          <button type="button" class="sb-nav-item" data-paction="explorer">
            <span class="sb-nav-ico">${svg('explorer', 16)}</span>
            <span class="sb-nav-lbl">탐색기</span>
          </button>
          <button type="button" class="sb-nav-item" data-paction="toggle-apps">
            <span class="sb-nav-ico">${svg('apps', 16)}</span>
            <span class="sb-nav-lbl">앱</span>
            <span class="sb-nav-chev">${svg(sidebarAppsOpen ? 'chevronDown' : 'chevronRight', 13)}</span>
          </button>
          ${sidebarAppsOpen ? renderSidebarAppsHtml() : ''}
        </div>
      ` : '';

      navEl.innerHTML =
        primaryItems.map(renderNavBtn).join('') +
        `<div class="sb-nav-sep"></div>` +
        `<button type="button" class="sb-nav-item sb-nav-more-btn${isSecondaryActive && !sidebarMoreOpen ? ' is-has-active' : ''}" data-paction="toggle-more" aria-expanded="${sidebarMoreOpen ? 'true' : 'false'}">` +
        `  <span class="sb-nav-ico">${moreIconSvg}</span>` +
        `  <span class="sb-nav-lbl">더보기</span>` +
        (isSecondaryActive && !sidebarMoreOpen ? `<span class="sb-nav-dot" title="더보기 안에 현재 열린 메뉴가 있습니다"></span>` : '') +
        `  <span class="sb-nav-chev">${svg(sidebarMoreOpen ? 'chevronDown' : 'chevronRight', 13)}</span>` +
        `</button>` +
        moreBodyHtml;

      navEl.querySelectorAll('[data-pnav]').forEach((btn) => {
        btn.addEventListener('click', () => {
          const target = btn.dataset.pnav;
          if (target === 'wiki') {
            hooks.launchBuiltinApp('personal-wiki');
            return;
          }
          if (target === 'calendar') {
            openGoogleCalendarWindow();
            return;
          }
          activeView = target;
          renderAll();
        });
      });

      navEl.querySelector('[data-paction="toggle-more"]')?.addEventListener('click', () => {
        sidebarMoreOpen = !sidebarMoreOpen;
        renderSidebar();
      });
      navEl.querySelector('[data-paction="explorer"]')?.addEventListener('click', () => {
        hooks.setHomeMode(false);
      });
      navEl.querySelector('[data-paction="toggle-apps"]')?.addEventListener('click', () => {
        sidebarAppsOpen = !sidebarAppsOpen;
        renderSidebar();
      });
      navEl.querySelectorAll('[data-builtin-app]').forEach((btn) => {
        btn.addEventListener('click', () => hooks.launchBuiltinApp(btn.dataset.builtinApp));
      });
      navEl.querySelectorAll('[data-pinned-id]').forEach((btn) => {
        btn.addEventListener('click', () => {
          const node = Store.findNodeAndParent(btn.dataset.pinnedId)?.node;
          if (node) hooks.launchItemDirectly(node);
        });
      });
      navEl.querySelector('[data-paction="add-app"]')?.addEventListener('click', () => {
        hooks.openPinAppModal();
      });

      // Mini PARA Tree & Folders are tucked inside '더보기' so primary sidebar stays clean
      if (miniTreeEl) {
        const treeSec = miniTreeEl.closest('.sb-sidebar-section') || miniTreeEl.parentElement;
        if (treeSec && treeSec !== navEl) treeSec.style.display = sidebarMoreOpen ? '' : 'none';
      }
      if (foldersEl) {
        const folderSec = foldersEl.closest('.sb-sidebar-section') || foldersEl.parentElement;
        if (folderSec && folderSec !== navEl) folderSec.style.display = sidebarMoreOpen ? '' : 'none';
      }

      // Mini PARA Tree
      if (miniTreeEl) {
        const proj = getActiveProjects().slice(0, 4);
        const areas = Store.getParaEntities('area', { onlyActive: true }).slice(0, 3);
        const res = Store.getParaEntities('resource', { onlyActive: true }).slice(0, 3);
        const allMini = [...proj, ...areas, ...res];
        if (allMini.length === 0) {
          miniTreeEl.innerHTML =
            `<button type="button" class="sb-empty-inline-btn" id="sb-sidebar-empty-proj">` +
            `아직 프로젝트가 없어요 · <b>만들기</b>` +
            `</button>`;
          $('sb-sidebar-empty-proj')?.addEventListener('click', () => openProjectModal(null, 'project'));
        } else {
          miniTreeEl.innerHTML = allMini.map((ent) => `
            <button type="button" class="sb-mini-tree-row${(activeView === 'project-detail' && activeProjectId === ent.id) || (activeView === 'resource-detail' && activeResourceId === ent.id) ? ' active' : ''}" data-open-ent="${esc(ent.id)}" title="${esc(Store.getParaCode(ent))} ${esc(ent.name)}">
              <span class="sb-dot-ind type-${ent.paraType}"></span>
              <span class="sb-mini-tree-code">${esc(Store.getParaCode(ent))}</span>
              <span class="sb-mini-tree-name">${esc(ent.name)}</span>
              <span class="sb-mini-tree-cnt">${getLinkedCount(ent.id)}</span>
            </button>
          `).join('');
          miniTreeEl.querySelectorAll('[data-open-ent]').forEach((b) => {
            b.addEventListener('click', () => {
              const ent = Store.findParaEntity(b.dataset.openEnt);
              if (!ent) return;
              if (ent.paraType === 'project') {
                openProjectDetail(ent.id, 'cards');
              } else if (ent.paraType === 'resource') {
                openResourceDetail(ent.id);
              } else {
                hooks.setHomeMode(false);
                hooks.openParaVirtualView({ mode: 'entity', entityId: ent.id });
              }
            });
          });
        }
      }

      // Physical Folders ("내 폴더")
      if (foldersEl) {
        const topFolders = (Store.state.fileSystem?.children || [])
          .filter((c) => c && c.type === 'folder' && hooks.isItemVisible(c));
        if (topFolders.length === 0) {
          foldersEl.innerHTML =
            `<button type="button" class="sb-empty-inline-btn" id="sb-sidebar-empty-folder">` +
            `아직 폴더가 없어요 · <b>만들기</b>` +
            `</button>`;
          $('sb-sidebar-empty-folder')?.addEventListener('click', () => {
            hooks.setHomeMode(false);
            hooks.createNew('folder');
          });
        } else {
          foldersEl.innerHTML = topFolders.map((f) => `
            <button type="button" class="sb-mini-tree-row" data-open-folder="${esc(f.id)}">
              <span class="sb-nav-ico">${svg('folder', 14)}</span>
              <span class="sb-mini-tree-name">${esc(f.name)}</span>
            </button>
          `).join('');
          foldersEl.querySelectorAll('[data-open-folder]').forEach((b) => {
            b.addEventListener('click', () => {
              const found = Store.findNodeAndParent(b.dataset.openFolder)?.node;
              if (found) {
                hooks.setHomeMode(false);
                hooks.openPhysicalFolder(found);
              }
            });
          });
        }
      }

      if (footerEl) {
        footerEl.textContent = hooks.getSidebarStatusText();
      }
    }

    function renderSidebarAppsHtml() {
      const pinned = (Store.state.pinnedAppIds || [])
        .map((id) => Store.findNodeAndParent(id)?.node)
        .filter((n) => n && hooks.isItemVisible(n));
      return `
        <div class="sb-nav-subapps">
          <button type="button" class="sb-nav-subitem" data-builtin-app="relation-map">${svg('graph', 14)}<span>관계 맵</span></button>
          <button type="button" class="sb-nav-subitem" data-builtin-app="spreadsheet">${svg('sheet', 14)}<span>엑셀 시트</span></button>
          <button type="button" class="sb-nav-subitem" data-builtin-app="origin">${svg('chart', 14)}<span>Origin 그래프</span></button>
          <button type="button" class="sb-nav-subitem" data-builtin-app="ocr-extractor">${svg('scan', 14)}<span>OCR 추출기</span></button>
          <button type="button" class="sb-nav-subitem" data-builtin-app="pdf-viewer">${svg('doc', 14)}<span>PDF 뷰어</span></button>
          <button type="button" class="sb-nav-subitem" data-builtin-app="weekly-report">${svg('chart', 14)}<span>주간회의 리포트</span></button>
          <button type="button" class="sb-nav-subitem" data-builtin-app="smart-paste-editor">${svg('sparkle', 14)}<span>Zed 스마트 에디터</span></button>
          <button type="button" class="sb-nav-subitem" data-builtin-app="screen-capture">${svg('sparkle', 14)}<span>화면 캡처</span></button>
          <button type="button" class="sb-nav-subitem" data-builtin-app="markdown">${svg('doc', 14)}<span>새 마크다운</span></button>
          ${pinned.map((it) => `
            <button type="button" class="sb-nav-subitem" data-pinned-id="${esc(it.id)}">
              ${svg('apps', 13)}<span>${esc(it.name.replace(/\.(html?|md|xlsx)$/i, ''))}</span>
            </button>
          `).join('')}
          <button type="button" class="sb-nav-subitem sb-nav-subadd" data-paction="add-app">${svg('plus', 13)}<span>앱 추가</span></button>
        </div>
      `;
    }

    // ---- Collapsible Left Sidebar Toggle ----
    const SIDEBAR_HIDDEN_KEY = 'brainOS_home_sidebar_hidden_v1';
    function applySidebarCollapsed(hidden) {
      const shell = $('home-screen');
      if (shell) shell.classList.toggle('is-sidebar-hidden', Boolean(hidden));
      try { localStorage.setItem(SIDEBAR_HIDDEN_KEY, hidden ? '1' : '0'); } catch (_) {}
    }
    const isMobileViewport = () => window.innerWidth <= 768;
    try {
      if (isMobileViewport() || localStorage.getItem(SIDEBAR_HIDDEN_KEY) === '1') {
        const shell = $('home-screen');
        if (shell) shell.classList.add('is-sidebar-hidden');
      }
    } catch (_) {}
    $('btn-collapse-home-sidebar')?.addEventListener('click', () => applySidebarCollapsed(true));
    $('btn-expand-home-sidebar')?.addEventListener('click', () => applySidebarCollapsed(false));
    $('para-home-sidebar')?.addEventListener('click', (e) => {
      if (!isMobileViewport()) return;
      if (e.target.closest('.sb-nav-item, .sb-nav-subitem, .sb-tree-row, .sb-sidebar-status-btn')) {
        const shell = $('home-screen');
        if (shell) shell.classList.add('is-sidebar-hidden');
      }
    });
    document.querySelector('#home-screen .sb-home-main')?.addEventListener('click', () => {
      if (!isMobileViewport()) return;
      const shell = $('home-screen');
      if (shell && !shell.classList.contains('is-sidebar-hidden')) {
        shell.classList.add('is-sidebar-hidden');
      }
    });

    // ---- ADHD-Friendly Focus Helpers (Friendly D-Day, Remaining Time, Donut Ring, 30m Timer) ----
    function formatFriendlyDday(diffDays) {
      const d = Number(diffDays);
      if (!Number.isFinite(d)) return '';
      if (d === 0) return '오늘까지';
      if (d === 1) return '내일까지';
      if (d === 2) return '모레까지';
      if (d > 2) return `${d}일 남음`;
      if (d === -1) return '어제 마감';
      return `${Math.abs(d)}일 지남`;
    }

    function getRemainingDayInfo(now = new Date()) {
      const daysKo = ['일', '월', '화', '수', '목', '금', '토'];
      const dateLabel = `${now.getMonth() + 1}월 ${now.getDate()}일 ${daysKo[now.getDay()]}요일`;
      const hh = String(now.getHours()).padStart(2, '0');
      const mm = String(now.getMinutes()).padStart(2, '0');
      const timeLabel = `${hh}:${mm}`;
      const nowMin = now.getHours() * 60 + now.getMinutes();
      const remMin = Math.max(0, 24 * 60 - nowMin);
      const rH = Math.floor(remMin / 60);
      const rM = remMin % 60;
      const remainLabel = remMin <= 0
        ? '오늘 하루 마감'
        : (rH > 0 && rM > 0 ? `오늘 남은 시간 ${rH}시간 ${rM}분` : (rH > 0 ? `오늘 남은 시간 ${rH}시간` : `오늘 남은 시간 ${rM}분`));
      return { dateLabel, timeLabel, remainLabel, nowMin, remMin };
    }

    function buildDonutRingSvg(done, total, { size = 66, stroke = 6.5 } = {}) {
      const d = Math.max(0, Number(done) || 0);
      const t = Math.max(0, Number(total) || 0);
      const ratio = t > 0 ? Math.max(0, Math.min(1, d / t)) : 0;
      const r = (size - stroke) / 2;
      const circ = 2 * Math.PI * r;
      const offset = circ * (1 - ratio);
      const color = ratio >= 1 && t > 0 ? '#10b981' : '#4f46e5';
      return `
        <div class="sb-ring-wrap" style="width:${size}px; height:${size}px;" title="완료 ${d} / 전체 ${t}">
          <svg width="${size}" height="${size}" viewBox="0 0 ${size} ${size}" class="sb-ring-svg" aria-hidden="true">
            <circle cx="${size / 2}" cy="${size / 2}" r="${r.toFixed(2)}" fill="none" stroke="rgba(148,163,184,0.22)" stroke-width="${stroke}"/>
            <circle cx="${size / 2}" cy="${size / 2}" r="${r.toFixed(2)}" fill="none" stroke="${color}" stroke-width="${stroke}" stroke-linecap="round"
              stroke-dasharray="${circ.toFixed(2)}" stroke-dashoffset="${offset.toFixed(2)}"
              transform="rotate(-90 ${size / 2} ${size / 2})"/>
          </svg>
          <div class="sb-ring-center">
            <span class="sb-ring-frac">${d}/${t}</span>
            <span class="sb-ring-lbl">완료</span>
          </div>
        </div>
      `;
    }

    let focusTimerDocId = '';
    let focusTimerEndMs = 0;
    let focusTimerInterval = null;
    const focusDeferredOrder = []; // docIds pushed to back of focus queue
    let focusRestExpanded = false;

    function stopFocusNowTimer() {
      if (focusTimerInterval) {
        clearInterval(focusTimerInterval);
        focusTimerInterval = null;
      }
      focusTimerDocId = '';
      focusTimerEndMs = 0;
    }

    // ---- Customizable Drag-and-Drop & Asymmetric (RowSpan + ColSpan) Dashboard Layout ----
    const DASH_LAYOUT_KEY = 'brainOS_dash_layout_v4';
    const DASH_FOCUS_NOW_MIGRATED_KEY = 'brainOS_dash_added_focus_now_v1';
    const DEFAULT_DASH_LAYOUT = [
      { id: 'focus-now', cols: 12, rows: 1, heightPx: 0 },
      { id: 'top3', cols: 6, rows: 2, heightPx: 0 },
      { id: 'inbox', cols: 6, rows: 1, heightPx: 0 },
      { id: 'routine-widget', cols: 6, rows: 1, heightPx: 0 },
      { id: 'recent', cols: 6, rows: 1, heightPx: 0 }
    ];
    const DASH_APP_CARDS = [
      { id: 'app:personal-wiki', app: 'personal-wiki', icon: '🏡', name: '나만의 나무위키', desc: 'Obsidian Digital Garden · 지식 그래프 · @위키 · @@카드' },
      { id: 'app:smart-paste-editor', app: 'smart-paste-editor', icon: '⚡', name: 'Zed 스마트 에디터', desc: 'Zed 다크 · WYSIWYG 수식 · Excel/HWP 스마트 붙여넣기 (단일 HTML)' },
      { id: 'app:weekly-report', app: 'weekly-report', icon: '📋', name: '주간회의 리포트', desc: '기간별 완료 이력 · 마일스톤 · 자료 데이터 시트 출력' },
      { id: 'app:pdf-viewer', app: 'pdf-viewer', icon: '📖', name: 'PDF 뷰어', desc: '형광펜 · 텍스트 강조 · 점선 연결 포스트잇' },
      { id: 'app:ocr-extractor', app: 'ocr-extractor', icon: '📄', name: 'OCR 추출기', desc: 'HWP · PPTX · PDF 텍스트/OCR 전처리' },
      { id: 'app:screen-capture', app: 'screen-capture', icon: '📸', name: '화면 캡처', desc: 'PrintScreen 영역 지정 → 로컬 폴더 저장' },
      { id: 'app:spreadsheet', app: 'spreadsheet', icon: '📊', name: '엑셀 시트', desc: '빈 시트 초안 열기 · 수식 · 표 분석' },
      { id: 'app:origin', app: 'origin', icon: '📈', name: 'Origin 그래프', desc: '과학/공학 논문용 그래프 플로팅' },
      { id: 'app:relation-map', app: 'relation-map', icon: '🕸️', name: 'PARA 관계 맵', desc: '프로젝트별 카드유형 클러스터 그래프' },
      { id: 'app:markdown', app: 'markdown', icon: '📝', name: '새 마크다운', desc: '실시간 수식(e^5, a/b, int) MD 스튜디오' },
      { id: 'app:calendar', view: 'calendar', icon: '📅', name: '구글 캘린더', desc: '일 · 주 · 월 블럭 일정 및 인박스 드래그 배치' }
    ];
    let dashWidgetPickerOpen = false;
    let dragDashWidgetId = null;
    let dragDashDropSide = null; // 'top' | 'bottom' | 'left' | 'right'
    let dragInboxDocId = null;
    const PROJ_GRAPH_PID_KEY = 'brainOS_dash_proj_graph_pid_v1';
    let selectedProjGraphId = '';
    try { selectedProjGraphId = localStorage.getItem(PROJ_GRAPH_PID_KEY) || ''; } catch (_) {}
    const GANTT_MAX_LV_KEY = 'brainOS_dash_gantt_maxlv_v2';
    let ganttWidgetMaxLevel = 2;
    try {
      const savedLv = Number(localStorage.getItem(GANTT_MAX_LV_KEY));
      if (Number.isFinite(savedLv) && savedLv >= 1) ganttWidgetMaxLevel = savedLv;
    } catch (_) {}
    const GANTT_PROJ_KEY = 'brainOS_dash_gantt_proj_v1';
    const GANTT_SELECTED_PROJS_KEY = 'brainOS_dash_gantt_proj_ids_v1';
    let ganttSelectedProjIds = (() => {
      try {
        const raw = localStorage.getItem(GANTT_SELECTED_PROJS_KEY);
        if (raw) {
          const arr = JSON.parse(raw);
          if (Array.isArray(arr)) return arr.filter(Boolean);
        }
        const legacy = localStorage.getItem(GANTT_PROJ_KEY) || '';
        if (legacy) return [legacy];
      } catch (_) {}
      return [];
    })();
    function saveGanttSelectedProjIds() {
      try {
        localStorage.setItem(GANTT_SELECTED_PROJS_KEY, JSON.stringify(ganttSelectedProjIds));
        localStorage.setItem(GANTT_PROJ_KEY, ganttSelectedProjIds[0] || '');
      } catch (_) {}
    }
    const GANTT_COLLAPSED_KEY = 'brainOS_gantt_collapsed_v1';
    let ganttCollapsedIds = (() => {
      try {
        const raw = localStorage.getItem(GANTT_COLLAPSED_KEY);
        if (raw) {
          const arr = JSON.parse(raw);
          if (Array.isArray(arr)) return new Set(arr.filter(Boolean));
        }
      } catch (_) {}
      return new Set();
    })();
    function saveGanttCollapsedIds() {
      try {
        localStorage.setItem(GANTT_COLLAPSED_KEY, JSON.stringify(Array.from(ganttCollapsedIds)));
      } catch (_) {}
    }
    const GANTT_RANGE_KEY = 'brainOS_dash_gantt_range_m_v1';
    let ganttRangeMonths = 14; // 3 | 7 | 14 | 28 | 90 (days)
    try {
      const savedM = Number(localStorage.getItem(GANTT_RANGE_KEY));
      if ([3, 7, 14, 28, 90].includes(savedM)) ganttRangeMonths = savedM;
    } catch (_) {}
    const GANTT_COLS_KEY = 'brainOS_gantt_col_widths_v2';
    let ganttColCfg = (() => {
      try {
        const raw = localStorage.getItem(GANTT_COLS_KEY);
        if (raw) {
          const p = JSON.parse(raw);
          return {
            nameW: Math.max(120, Math.min(420, Number(p.nameW) || 210)),
            naW: Math.max(110, Math.min(380, Number(p.naW) || 190)),
            dayPx: Math.max(12, Math.min(90, Number(p.dayPx) || 32)),
            rowH: Math.max(28, Math.min(100, Number(p.rowH) || 36)),
            bodyH: Math.max(240, Math.min(1600, Number(p.bodyH) || 640)),
            hideNa: p.hideNa !== false,
            showDone: Boolean(p.showDone),
            unit: ['day', '3day', 'week', 'month', 'quarter'].includes(p.unit) ? p.unit : 'day',
            startDate: typeof p.startDate === 'string' && /^\d{4}-\d{2}-\d{2}$/.test(p.startDate) ? p.startDate : '',
            endDate: typeof p.endDate === 'string' && /^\d{4}-\d{2}-\d{2}$/.test(p.endDate) ? p.endDate : ''
          };
        }
      } catch (_) {}
      return { nameW: 210, naW: 190, dayPx: 32, rowH: 36, bodyH: 640, hideNa: true, showDone: false, unit: 'day', startDate: '', endDate: '' };
    })();
    function saveGanttColCfg() { try { localStorage.setItem(GANTT_COLS_KEY, JSON.stringify(ganttColCfg)); } catch (_) {} }

    function normalizeDashItem(x) {
      const cols = Number.isFinite(Number(x?.cols))
        ? Math.max(4, Math.min(12, Math.round(Number(x.cols))))
        : (Number(x?.span || 1) >= 2 ? 12 : 6);
      const heightPx = Number.isFinite(Number(x?.heightPx)) && Number(x.heightPx) >= 160
        ? Math.min(1600, Math.round(Number(x.heightPx)))
        : 0;
      const rows = Number(x?.rows || 1) >= 2 ? 2 : 1;
      return { id: String(x?.id || ''), cols, rows, heightPx };
    }

    function loadDashLayout() {
      try {
        const raw = localStorage.getItem(DASH_LAYOUT_KEY);
        if (raw) {
          const parsed = JSON.parse(raw);
          if (Array.isArray(parsed) && parsed.length > 0) {
            const cleaned = parsed.map(normalizeDashItem).filter((x) => x.id && x.id !== 'life');
            if (!localStorage.getItem(DASH_FOCUS_NOW_MIGRATED_KEY)) {
              localStorage.setItem(DASH_FOCUS_NOW_MIGRATED_KEY, '1');
              if (!cleaned.some((x) => x.id === 'focus-now')) {
                cleaned.unshift({ id: 'focus-now', cols: 12, rows: 1, heightPx: 0 });
                saveDashLayout(cleaned);
              }
            }
            return cleaned;
          }
        }
      } catch (_) {}
      try { localStorage.setItem(DASH_FOCUS_NOW_MIGRATED_KEY, '1'); } catch (_) {}
      return DEFAULT_DASH_LAYOUT.map((x) => ({ ...x }));
    }

    function saveDashLayout(list) {
      try { localStorage.setItem(DASH_LAYOUT_KEY, JSON.stringify(list)); } catch (_) {}
    }

    // ---- Render Home Dashboard Main View (Customizable Drag-and-Drop Widget Grid) ----
    function renderHomeView(canvas) {
      Store.syncOverdueTasksToWaiting();
      const now = new Date();
      const kpis = computeKpis();
      const projects = getActiveProjects();
      const dfp = hooks.loadDfpState();
      const todayStr = hooks.getTodayYMD();
      const doneToday = Math.min(3, getDoneCoreTodayCount() + Number(dfp.completedDates?.[todayStr] || 0));
      const inbox = getUnifiedInboxData();
      const periodBuckets = computeInboxPeriodBuckets();
      const recentDocs = getAllVisibleDocs()
        .sort((a, b) => (b.updatedAt || b.createdAt || 0) - (a.updatedAt || a.createdAt || 0))
        .slice(0, 4);
      const wrCfg = Store.state.weeklyReviewConfig || { reviewWeekday: 0, lastReviewedDate: '' };
      const isWeeklyReviewDay = Number(wrCfg.reviewWeekday) === now.getDay() && wrCfg.lastReviewedDate !== todayStr;
      const dayKoNames = ['일요일', '월요일', '화요일', '수요일', '목요일', '금요일', '토요일'];
      const activeLifeGoals = (Store.state.lifeGoals || []).filter((g) => g.title);

      const nextSched = hooks.computeNextScheduleInstance(dfp, now);
      const clockStr = `${String(now.getHours()).padStart(2, '0')}:${String(now.getMinutes()).padStart(2, '0')}`;
      let schedPillText = '일정 없음';
      let lifeAutoExpand = false;
      if (nextSched) {
        const departTime = new Date(nextSched.arrival.getTime() - (nextSched.travel + nextSched.buffer) * 60000);
        const prepTime = new Date(departTime.getTime() - nextSched.prep * 60000);
        const minsToPrep = Math.round((prepTime.getTime() - now.getTime()) / 60000);
        const minsToDepart = Math.round((departTime.getTime() - now.getTime()) / 60000);
        schedPillText = `${nextSched.sched.title} · ${hooks.formatHHMM(departTime)} 출발`;
        if (minsToPrep <= 0 || minsToDepart <= 90) lifeAutoExpand = true;
      }
      if (!lifeUserToggled) {
        showLifeExpanded = Boolean(nextSched || lifeAutoExpand);
      }

      canvas.innerHTML = `
        ${isWeeklyReviewDay ? `
          <div class="sb-review-alarm-banner">
            <span>🗓️ 오늘은 매주 설정하신 <b>주간 리뷰할 시간 (${dayKoNames[wrCfg.reviewWeekday]})</b>입니다! 수신함 · 대기 목록 · 언젠가 목록을 점검해 보세요.</span>
            <button type="button" class="sb-btn-primary-sm" data-jump-view="review">주간 리뷰 시작 →</button>
          </div>
        ` : ''}

        <!-- Greeting & Clock/Schedule Header -->
        <header class="sb-home-header">
          <div>
            <h1 class="sb-greeting-title">${getGreeting(now)}</h1>
            <p class="sb-greeting-date">${getKoreanFullDate(now)}</p>
          </div>
          <div class="sb-home-header-pills">
            <span class="sb-meta-pill sb-clock-pill" id="home-clock">${clockStr}</span>
            <button type="button" class="sb-meta-pill sb-sched-pill" id="sb-open-schedule-btn">
              ${svg('calendar', 14)}
              <span id="dfp-next-schedule-badge">${esc(schedPillText)}</span>
            </button>
          </div>
        </header>

        <!-- Dashboard Layout Customization Toolbar -->
        <div class="sb-dash-design-bar">
          <span class="sb-muted-sm">⋮⋮ 드래그 이동 · ⇕ 2행 길게(좌 1개+우 2개 배치) · ↘ 모서리 크기 조절</span>
          <div class="sb-dash-design-acts">
            <button type="button" class="sb-btn-subtle" id="sb-toggle-widget-picker">🧩 위젯 · 배치 설정</button>
            <button type="button" class="sb-link-btn" id="sb-reset-dash-layout">↺ 기본 배치</button>
          </div>
        </div>

        <section class="sb-card sb-widget-picker${dashWidgetPickerOpen ? '' : ' is-hidden'}" id="sb-widget-picker">
          <div style="display:flex; align-items:center; justify-content:space-between; gap:8px; flex-wrap:wrap; margin-bottom:8px;">
            <div class="sb-wp-title" style="margin:0;">표시할 위젯 및 배치를 자유롭게 선택하세요</div>
            <div style="display:flex; gap:5px; flex-wrap:wrap;">
              <button type="button" class="sb-mini-ghost" data-dash-preset="asym-left">◧ 좌 길게 + 우 2단</button>
              <button type="button" class="sb-mini-ghost" data-dash-preset="asym-right">◨ 좌 2단 + 우 길게</button>
              <button type="button" class="sb-mini-ghost" data-dash-preset="grid-2col">⊞ 2열 균등</button>
              <button type="button" class="sb-mini-ghost" data-dash-preset="stack-1col">☰ 1열 넓게</button>
            </div>
          </div>
          <div class="sb-wp-grid" id="sb-wp-grid"></div>
        </section>

        <!-- Drag-and-Drop & Asymmetric 12-Column Dense Widget Grid -->
        <section class="sb-dash-grid" id="sb-dash-grid"></section>
      `;

      const dashLayout = loadDashLayout();
      const dashGridEl = $('sb-dash-grid');

      const buildWidgetHtml = (w) => {
        const cols = Math.max(4, Math.min(12, Number(w.cols || 6)));
        const rows = Number(w.rows || 1) >= 2 ? 2 : 1;
        const hStyle = w.heightPx >= 160 ? `height:${w.heightPx}px;` : '';
        const wrap = (id, innerHtml) => `
          <div class="sb-dash-widget${w.heightPx >= 160 ? ' has-custom-h' : ''}${rows >= 2 ? ' is-row-span-2' : ''}" draggable="true" data-wid="${esc(id)}" data-cols="${cols}" data-rows="${rows}" style="grid-column: span ${cols}; grid-row: span ${rows}; ${hStyle}">
            <div class="sb-dash-wbar">
              <span class="sb-dash-drag-grip" title="드래그하여 위치 이동">⋮⋮ 이동</span>
              <div class="sb-dash-wctrls">
                <button type="button" class="sb-dash-wbtn${rows >= 2 ? ' active' : ''}" data-wrows="${esc(id)}" title="세로 2행 길게 / 1행 전환 (좌 1개 + 우 2개 배치 가능)">${rows >= 2 ? '⇕ 2행' : '⇕ 1행'}</button>
                <button type="button" class="sb-dash-wbtn" data-wspan="${esc(id)}" title="가로 폭 빠른 전환 (${cols}/12칸)">${cols >= 10 ? '◫ 반폭' : '⬌ 전체폭'}</button>
                <button type="button" class="sb-dash-wbtn is-del" data-wrem="${esc(id)}" title="대시보드에서 숨기기">✕</button>
              </div>
            </div>
            <div class="sb-dash-wbody">${innerHtml}</div>
            <div class="sb-dash-resize-handle" data-wresize="${esc(id)}" title="드래그하여 위젯 가로·세로 크기 조절">↘</div>
          </div>
        `;

        if (w.id === 'life-goals') {
          return wrap('life-goals', `
            <div class="sb-card" style="padding:12px 14px;">
              <div style="display:flex; align-items:center; justify-content:space-between; gap:8px; flex-wrap:wrap;">
                <div class="sb-goals-strip-left">
                  <span class="sb-goals-strip-title">🎯 인생 중요 목표</span>
                  ${activeLifeGoals.length > 0
                    ? activeLifeGoals.map((g) => {
                        const pCnt = projects.filter((p) => p.lifeGoalId === g.id).length;
                        return `<span class="sb-goal-chip" style="--gcol:${esc(g.color || '#4f46e5')}" title="${esc(g.desc || g.title)}">${esc(g.title)}${pCnt > 0 ? ` · ${pCnt}` : ''}</span>`;
                      }).join('')
                    : `<span class="sb-goals-empty">아직 인생 중요 목표 5가지를 설정하지 않았습니다</span>`}
                </div>
                <button type="button" class="sb-link-btn" id="sb-btn-edit-life-goals">목표 5가지 설정 →</button>
              </div>
            </div>
          `);
        }

        if (w.id === 'kpi-strip') {
          return wrap('kpi-strip', `
            <div class="sb-kpi-grid" style="margin:0;">
              <button type="button" class="sb-kpi-card" data-jump-view="project">
                <div class="sb-kpi-icon">${svg('project', 17)}</div>
                <div class="sb-kpi-label">진행 중 프로젝트</div>
                <div class="sb-kpi-val">${kpis.activeProjects}</div>
              </button>
              <button type="button" class="sb-kpi-card" data-jump-view="project">
                <div class="sb-kpi-icon">${svg('clock', 17)}</div>
                <div class="sb-kpi-label">이번 주 마감</div>
                <div class="sb-kpi-val">${kpis.dueThisWeek}</div>
              </button>
              <button type="button" class="sb-kpi-card" data-jump-view="inbox">
                <div class="sb-kpi-icon">${svg('inbox', 17)}</div>
                <div class="sb-kpi-label">수신함 미분류</div>
                <div class="sb-kpi-val">${kpis.inboxCount}</div>
              </button>
              <button type="button" class="sb-kpi-card" data-jump-view="archive">
                <div class="sb-kpi-icon">${svg('archive', 17)}</div>
                <div class="sb-kpi-label">이번 달 보관</div>
                <div class="sb-kpi-val">${kpis.archivedThisMonth}</div>
              </button>
            </div>
          `);
        }

        if (w.id === 'routine-widget') {
          return wrap('routine-widget', `
            <div class="sb-card sb-routine-widget-card">
              <div id="sb-home-routine-widget-host"></div>
            </div>
          `, true);
        }
        if (w.id === 'route-widget') {
          if (isLocalHostEnv()) return '';
          return wrap('route-widget', `
            <div class="sb-card sb-route-widget-card">
              <div id="sb-home-route-widget-host" class="sb-route-widget-host"></div>
            </div>
          `);
        }
        if (w.id === 'status-board-widget') {
          return wrap('status-board-widget', `
            <div class="sb-card sb-sboard-widget-card">
              <div class="sb-card-head" style="margin-bottom:8px;">
                <div class="sb-card-title-wrap">
                  <span class="sb-card-ico">📌</span>
                  <h2 class="sb-card-title">카드 진행 상태</h2>
                </div>
                <button type="button" class="sb-link-btn" data-open-status-board>전체 보드 ${svg('arrowRight', 13)}</button>
              </div>
              <div id="sb-home-status-board-host" class="sb-sboard-widget-host"></div>
            </div>
          `);
        }
        if (w.id === 'gantt-widget') {
          return wrap('gantt-widget', `
            <div class="sb-card sb-gantt-widget-card">
              <div id="sb-home-gantt-widget-host" class="sb-gantt-widget-host"></div>
            </div>
          `);
        }

        if (w.id === 'wiki-graph') {
          return wrap('wiki-graph', `
            <div class="sb-card sb-graph-widget-card">
              <div class="sb-card-head" style="margin-bottom:8px;">
                <div class="sb-card-title-wrap">
                  <span class="sb-card-ico">🕸️</span>
                  <h2 class="sb-card-title">나무위키 상호참조 그래프</h2>
                </div>
                <button type="button" class="sb-link-btn" data-dock-app="personal-wiki">위키 열기 ${svg('arrowRight', 13)}</button>
              </div>
              <div id="sb-home-wiki-graph-host" class="sb-dash-graph-host"></div>
            </div>
          `);
        }

        if (w.id === 'project-graph') {
          const allActiveProjs = getActiveProjects();
          if (!selectedProjGraphId || !allActiveProjs.some((p) => p.id === selectedProjGraphId)) {
            selectedProjGraphId = allActiveProjs[0]?.id || '';
          }
          return wrap('project-graph', `
            <div class="sb-card sb-graph-widget-card">
              <div class="sb-card-head" style="margin-bottom:8px; flex-wrap:wrap; gap:6px;">
                <div class="sb-card-title-wrap">
                  <span class="sb-card-ico">🔀</span>
                  <h2 class="sb-card-title">프로젝트 관계·절차 그래프</h2>
                </div>
                <div class="sb-card-head-actions" style="gap:6px;">
                  <select id="sb-proj-graph-select" class="sb-select-sm" style="max-width:170px;" title="그래프를 표시할 프로젝트 선택">
                    ${allActiveProjs.length === 0
                      ? `<option value="">진행 중 프로젝트 없음</option>`
                      : allActiveProjs.map((p) => `<option value="${esc(p.id)}"${p.id === selectedProjGraphId ? ' selected' : ''}>${esc(Store.getParaCode(p))} ${esc(p.name)}</option>`).join('')}
                  </select>
                  ${selectedProjGraphId ? `<button type="button" class="sb-link-btn" id="sb-proj-graph-open-btn">상세 ${svg('arrowRight', 13)}</button>` : ''}
                </div>
              </div>
              <div id="sb-home-proj-graph-host" class="sb-dash-graph-host"></div>
            </div>
          `);
        }

        if (w.id === 'calendar-widget') {
          return wrap('calendar-widget', `
            <div class="sb-card sb-gcal-home-card">
              <div class="sb-card-head" style="margin-bottom:8px;">
                <div class="sb-card-title-wrap">
                  <span class="sb-card-ico">${svg('calendar', 16)}</span>
                  <h2 class="sb-card-title">구글 캘린더 · 실시간 일정표</h2>
                </div>
              </div>
              <div id="sb-home-gcal-widget" class="sb-home-gcal-widget"></div>
            </div>
          `, true);
        }

        if (w.id === 'focus-now') {
          const allVis = getAllVisibleDocs();
          const dayInfo = getRemainingDayInfo(now);
          const todayYmd = todayStr;
          const todayMsLocal = (() => {
            const m = String(todayYmd).match(/^(\d{4})-(\d{2})-(\d{2})$/);
            return m ? new Date(Number(m[1]), Number(m[2]) - 1, Number(m[3])).getTime() : new Date().setHours(0, 0, 0, 0);
          })();
          const DAY_MS_FN = 86400000;
          const parseHmMin = (hm) => {
            const m = String(hm || '').match(/^(\d{1,2}):(\d{2})$/);
            if (!m) return null;
            return Number(m[1]) * 60 + Number(m[2]);
          };

          // 후보 수집: 오늘의 핵심 + 오늘 할일 (미완료 우선, 완료도 링 계산용으로 집계)
          const coreOpen = getTodayCoreCards().filter((d) => d && !d.completed);
          const todayOpenRaw = (periodBuckets.todayDocs || []).filter((d) => d && !d.completed);
          const seenOpen = new Set();
          const openPool = [];
          [...coreOpen, ...todayOpenRaw].forEach((d) => {
            if (!d || seenOpen.has(d.id)) return;
            seenOpen.add(d.id);
            openPool.push(d);
          });
          // 사용자가 '다음으로 미루기' 누른 카드는 뒤로 배치
          openPool.sort((a, b) => {
            const da = focusDeferredOrder.indexOf(a.id);
            const db = focusDeferredOrder.indexOf(b.id);
            if (da === -1 && db === -1) return 0;
            if (da === -1) return -1;
            if (db === -1) return 1;
            return da - db;
          });

          const todayDoneDocs = allVis.filter((d) => {
            if (!d || !d.completed) return false;
            const compTs = Number(d.completedAt || 0);
            if (compTs > 0) {
              const cd = new Date(compTs);
              const cYmd = `${cd.getFullYear()}-${String(cd.getMonth() + 1).padStart(2, '0')}-${String(cd.getDate()).padStart(2, '0')}`;
              if (cYmd === todayYmd) return true;
            }
            return d.coreAssignedDate === todayYmd || d.endDate === todayYmd;
          });

          const focusThree = openPool.slice(0, 3);
          const heroDoc = focusThree[0] || null;
          const nextTwo = focusThree.slice(1, 3);
          const restOpen = openPool.slice(3);

          const ringTotal = Math.max(focusThree.length + todayDoneDocs.length, Math.min(3, openPool.length + todayDoneDocs.length));
          const ringDone = todayDoneDocs.length;

          const getDocProjLabel = (doc) => {
            const rels = Store.getRelationsForNode(doc.id);
            const p = (rels.projects || []).find((x) => x.node?.type === 'para-entity')?.node;
            return p ? { name: p.name, color: p.color || '#4f46e5' } : null;
          };
          const getFirstStepLine = (doc) => {
            const nas = Array.isArray(doc?.nextActions) ? doc.nextActions : [];
            const firstOpen = nas.find((a) => a && !a.done && String(a.text || '').trim());
            if (firstOpen) return String(firstOpen.text).trim();
            const anyNa = nas.find((a) => a && String(a.text || '').trim());
            if (anyNa) return String(anyNa.text).trim();
            const firstBody = String(doc?.summary || '')
              .replace(/<!--[\s\S]*?-->/g, '')
              .replace(/^#+\s*[^\n]*\n?/, '')
              .split('\n')
              .map((l) => l.replace(/^[-*>\s\[\]xX]+/, '').trim())
              .find((l) => l.length >= 2);
            return firstBody ? firstBody.slice(0, 56) : '문서 열고 첫 5분만 시작하기';
          };
          const getFriendlyDueForDoc = (doc) => {
            const due = doc?.endDate || '';
            if (!due) return '';
            const m = String(due).match(/^(\d{4})-(\d{2})-(\d{2})$/);
            if (!m) return '';
            const dueMs = new Date(Number(m[1]), Number(m[2]) - 1, Number(m[3])).getTime();
            const diff = Math.round((dueMs - todayMsLocal) / DAY_MS_FN);
            return formatFriendlyDday(diff);
          };

          // Hero Card HTML
          let heroHtml = '';
          if (heroDoc) {
            const hTitle = String(heroDoc.name || '').replace(/\.md$/i, '');
            const hProj = getDocProjLabel(heroDoc);
            const hMins = Math.max(5, Number(heroDoc.estimatedMinutes || 30));
            const hFirstStep = getFirstStepLine(heroDoc);
            const hDueText = getFriendlyDueForDoc(heroDoc);
            const isTimerActive = focusTimerDocId === heroDoc.id && focusTimerEndMs > Date.now();
            const remSec = isTimerActive ? Math.max(0, Math.ceil((focusTimerEndMs - Date.now()) / 1000)) : 0;
            const timerTxt = isTimerActive
              ? `⏸ ${String(Math.floor(remSec / 60)).padStart(2, '0')}:${String(remSec % 60).padStart(2, '0')}`
              : `▶ ${hMins}분 시작`;
            heroHtml = `
              <div class="sb-fn-hero" data-fn-hero-id="${esc(heroDoc.id)}">
                <div class="sb-fn-hero-eyebrow">▶ 지금 할 일 1개</div>
                <div class="sb-fn-hero-title" data-fn-open="${esc(heroDoc.id)}" title="클릭하여 마크다운 문서 열기">${esc(hTitle)}</div>
                <div class="sb-fn-hero-meta">
                  ${hProj ? `<span class="sb-fn-chip is-proj"><span class="sb-fn-dot" style="background:${esc(hProj.color)};"></span>${esc(hProj.name)}</span>` : ''}
                  <span class="sb-fn-chip is-time">⏱ ${hMins}분</span>
                  ${hDueText ? `<span class="sb-fn-chip is-due">📅 ${esc(hDueText)}</span>` : ''}
                  <span class="sb-fn-chip is-step">첫 단계: ${esc(hFirstStep)}</span>
                </div>
                <div class="sb-fn-hero-actions">
                  <button type="button" class="sb-fn-btn-start${isTimerActive ? ' is-running' : ''}" id="sb-fn-start-btn" data-fn-start="${esc(heroDoc.id)}" data-fn-mins="${hMins}">${timerTxt}</button>
                  <button type="button" class="sb-fn-btn-done" data-fn-done="${esc(heroDoc.id)}">✓ 완료</button>
                  <button type="button" class="sb-fn-btn-defer" data-fn-defer="${esc(heroDoc.id)}">다음으로 미루기</button>
                  <button type="button" class="sb-fn-btn-defer" data-fn-tomorrow="${esc(heroDoc.id)}" title="이 할 일을 내일 날짜로 이동합니다">📅 내일로 미루기</button>
                </div>
              </div>
            `;
          } else {
            heroHtml = `
              <div class="sb-fn-hero is-empty">
                <div class="sb-fn-hero-eyebrow">🎉 오늘 할 일 완료</div>
                <div class="sb-fn-hero-title">지금 남아 있는 핵심 할 일이 없습니다</div>
                <div class="sb-muted-sm">아래 '오늘 할일'에서 새 할일을 추가하거나 편안히 쉬어가세요.</div>
              </div>
            `;
          }

          // Next 2 compact rows
          const nextTwoHtml = nextTwo.length > 0 ? `
            <div class="sb-fn-next-sec">
              <div class="sb-fn-sec-lbl">다음 ${nextTwo.length}개</div>
              <div class="sb-fn-next-list">
                ${nextTwo.map((d, idx) => {
                  const t = String(d.name || '').replace(/\.md$/i, '');
                  const p = getDocProjLabel(d);
                  const mins = Math.max(5, Number(d.estimatedMinutes || 30));
                  const dueTxt = getFriendlyDueForDoc(d);
                  const dotCol = idx === 0 ? '#f59e0b' : '#10b981';
                  return `
                    <div class="sb-fn-next-row" data-fn-promote="${esc(d.id)}" title="클릭하면 '지금 할 일 1개'로 바로 올립니다">
                      <span class="sb-fn-dot" style="background:${dotCol};"></span>
                      <span class="sb-fn-next-title">${esc(t)}</span>
                      <span class="sb-fn-next-meta">⏱ ${mins}분${p ? ` · ${esc(p.name)}` : ''}${dueTxt ? ` · ${esc(dueTxt)}` : ''}</span>
                    </div>
                  `;
                }).join('')}
              </div>
            </div>
          ` : '';

          // Today & Tomorrow Timeline (00:00 ~ 24:00, 좁은 블록은 라벨을 막대 위에 표시)
          const tlStartMin = 0;
          const tlEndMin = 24 * 60;
          const tlSpan = tlEndMin - tlStartMin;
          const toTlPct = (m) => Math.max(0, Math.min(100, ((m - tlStartMin) / tlSpan) * 100));
          const nowPct = toTlPct(dayInfo.nowMin);

          const buildTlSegmentsHtml = (entries) => {
            const segs = [];
            let hasAbove = false;
            let hasRow2 = false;
            let lastAbovePct = -999;
            let useRow2 = false;
            entries.sort((a, b) => a.lp - b.lp);
            entries.forEach((it) => {
              const isNarrow = it.wp < 11 || (it.label.length * 0.9 > it.wp);
              const insideTxt = isNarrow ? '' : esc(it.label);
              segs.push(`<div class="sb-fn-tl-seg ${it.cls}" data-fn-open="${esc(it.id)}" style="left:${it.lp.toFixed(2)}%; width:${Math.max(1.6, it.wp).toFixed(2)}%;" title="${esc(it.tooltip)}">${insideTxt}</div>`);
              if (isNarrow) {
                hasAbove = true;
                if (it.lp - lastAbovePct < 14) {
                  useRow2 = !useRow2;
                } else {
                  useRow2 = false;
                }
                if (useRow2) hasRow2 = true;
                lastAbovePct = it.lp;
                const alignRight = it.lp > 82 ? ' is-align-right' : '';
                segs.push(`<div class="sb-fn-tl-above-lbl ${it.cls}${useRow2 ? ' is-row2' : ''}${alignRight}" data-fn-open="${esc(it.id)}" style="left:${it.lp.toFixed(2)}%;" title="${esc(it.tooltip)}">${esc(it.label)}</div>`);
              }
            });
            return { html: segs.join(''), hasAbove, hasRow2 };
          };

          // 오늘 타임라인: 한 일 = "✓ 완료한 일", 미완인 일 = 실제 할 일 이름
          const todayEntries = [];
          todayDoneDocs.forEach((d) => {
            const sm = parseHmMin(d.startTime || d.coreTime);
            const em = parseHmMin(d.endTime);
            const dName = String(d.name || '').replace(/\.md$/i, '');
            if (sm !== null) {
              const eVal = em !== null && em > sm ? em : Math.min(tlEndMin, sm + Math.max(20, Number(d.estimatedMinutes || 30)));
              const lp = toTlPct(sm);
              const wp = Math.max(1.8, toTlPct(eVal) - lp);
              todayEntries.push({ id: d.id, lp, wp, cls: 'is-done', label: '✓ 완료한 일', tooltip: `✓ 완료한 일: ${dName}` });
            }
          });
          const shownTodayIds = new Set();
          openPool.forEach((d) => {
            const sm = parseHmMin(d.startTime || d.coreTime);
            const em = parseHmMin(d.endTime);
            if (sm !== null) {
              shownTodayIds.add(d.id);
              const dur = Math.max(25, Number(d.estimatedMinutes || 30));
              const eVal = em !== null && em > sm ? em : Math.min(tlEndMin, sm + dur);
              const lp = toTlPct(sm);
              const wp = Math.max(2.0, toTlPct(eVal) - lp);
              const dName = String(d.name || '').replace(/\.md$/i, '');
              todayEntries.push({ id: d.id, lp, wp, cls: 'is-now', label: dName, tooltip: `${d.startTime || d.coreTime} ${dName}` });
            }
          });
          if (heroDoc && !shownTodayIds.has(heroDoc.id)) {
            const dur = Math.max(25, Number(heroDoc.estimatedMinutes || 30));
            const sVal = Math.max(tlStartMin, Math.min(tlEndMin - dur, dayInfo.nowMin + 5));
            const eVal = Math.min(tlEndMin, sVal + dur);
            const lp = toTlPct(sVal);
            const wp = Math.max(2.2, toTlPct(eVal) - lp);
            const hName = String(heroDoc.name || '').replace(/\.md$/i, '');
            todayEntries.push({ id: heroDoc.id, lp, wp, cls: 'is-now', label: hName, tooltip: `지금 할 일: ${hName}` });
          }
          const todayTl = buildTlSegmentsHtml(todayEntries);

          // 내일 타임라인 (00~24시, 각 블록과 칩에 실제 할 일 이름 표기)
          const tmrDateObj = new Date(todayMsLocal + DAY_MS_FN);
          const daysKoTmr = ['일', '월', '화', '수', '목', '금', '토'];
          const tmrDateLbl = `${tmrDateObj.getMonth() + 1}월 ${tmrDateObj.getDate()}일 ${daysKoTmr[tmrDateObj.getDay()]}요일`;
          const tmrDocs = (periodBuckets.tomorrowDocs || []).filter((d) => d && !d.completed);
          const tmrEntries = [];
          let nextAutoMin = 9 * 60;
          tmrDocs.forEach((d) => {
            const dName = String(d.name || '').replace(/\.md$/i, '');
            const sm = parseHmMin(d.startTime || d.coreTime);
            const em = parseHmMin(d.endTime);
            const dur = Math.max(30, Number(d.estimatedMinutes || 60));
            const sVal = sm !== null ? sm : Math.min(tlEndMin - dur, nextAutoMin);
            const eVal = em !== null && em > sVal ? em : Math.min(tlEndMin, sVal + dur);
            if (sm === null) nextAutoMin = Math.min(tlEndMin - 30, eVal + 15);
            const lp = toTlPct(sVal);
            const wp = Math.max(2.2, toTlPct(eVal) - lp);
            const tmPrefix = sm !== null ? `${d.startTime || d.coreTime} ` : '';
            tmrEntries.push({ id: d.id, lp, wp, cls: 'is-tmr', label: dName, tooltip: `${tmPrefix}${dName}` });
          });
          const tmrTl = buildTlSegmentsHtml(tmrEntries);
          const tmrChipsHtml = tmrDocs.length > 0
            ? `<div class="sb-fn-tmr-chips">${tmrDocs.slice(0, 8).map((d) => {
                const dName = String(d.name || '').replace(/\.md$/i, '');
                const tm = String(d.startTime || d.coreTime || '').trim();
                return `<button type="button" class="sb-fn-tmr-chip" data-fn-open="${esc(d.id)}" title="클릭하여 마크다운 열기">${tm ? `<span class="sb-fn-tmr-chip-time">🕒 ${esc(tm)}</span>` : '<span>📌</span>'}<span>${esc(dName)}</span></button>`;
              }).join('')}</div>`
            : `<div class="sb-muted-sm" style="margin-top:2px;">내일 예정된 할 일이 아직 없습니다.</div>`;

          const timelineHtml = `
            <div class="sb-fn-timeline">
              <div class="sb-fn-tl-head">
                <span><strong>오늘 타임라인</strong> · <span class="sb-fn-tl-now-txt">지금 ${esc(dayInfo.timeLabel)}</span></span>
                <span class="sb-fn-tl-rem">${esc(dayInfo.remainLabel)}</span>
              </div>
              <div class="sb-fn-tl-bar${todayTl.hasAbove ? ' has-above-lbls' : ''}${todayTl.hasRow2 ? ' has-above-row2' : ''}">
                ${todayTl.html}
                <div class="sb-fn-tl-now-line" style="left:${nowPct.toFixed(2)}%;" title="현재 시각 ${esc(dayInfo.timeLabel)}"></div>
              </div>
              <div class="sb-fn-tl-ticks">
                <span>00</span><span>04</span><span>08</span><span>12</span><span>16</span><span>20</span><span>24</span>
              </div>
            </div>
            <div class="sb-fn-timeline is-tomorrow">
              <div class="sb-fn-tl-head">
                <span><strong>내일 타임라인</strong> · ${esc(tmrDateLbl)}</span>
                <span class="sb-muted-sm">${tmrDocs.length}건 예정</span>
              </div>
              <div class="sb-fn-tl-bar${tmrTl.hasAbove ? ' has-above-lbls' : ''}${tmrTl.hasRow2 ? ' has-above-row2' : ''}">
                ${tmrTl.html}
              </div>
              <div class="sb-fn-tl-ticks">
                <span>00</span><span>04</span><span>08</span><span>12</span><span>16</span><span>20</span><span>24</span>
              </div>
              ${tmrChipsHtml}
            </div>
          `;

          const restListHtml = focusRestExpanded && restOpen.length > 0 ? `
            <div class="sb-fn-rest-list">
              ${restOpen.map((d) => {
                const t = String(d.name || '').replace(/\.md$/i, '');
                const dueTxt = getFriendlyDueForDoc(d);
                return `
                  <div class="sb-fn-next-row" data-fn-promote="${esc(d.id)}" title="클릭하면 '지금 할 일 1개'로 올립니다">
                    <span class="sb-fn-dot" style="background:#94a3b8;"></span>
                    <span class="sb-fn-next-title">${esc(t)}</span>
                    ${dueTxt ? `<span class="sb-fn-next-meta">${esc(dueTxt)}</span>` : ''}
                  </div>
                `;
              }).join('')}
            </div>
          ` : '';

          return wrap('focus-now', `
            <div class="sb-card sb-fn-card">
              <div class="sb-fn-head">
                <div>
                  <h2 class="sb-fn-title">오늘의 핵심 3가지</h2>
                  <div class="sb-fn-sub">${esc(dayInfo.dateLabel)} · ${esc(dayInfo.timeLabel)} · <strong>${esc(dayInfo.remainLabel)}</strong></div>
                </div>
                ${buildDonutRingSvg(ringDone, ringTotal, { size: 66, stroke: 6.5 })}
              </div>
              ${heroHtml}
              ${nextTwoHtml}
              ${timelineHtml}
              <div class="sb-fn-foot">
                ${restOpen.length > 0 ? `<button type="button" class="sb-fn-foot-link" id="sb-fn-toggle-rest">${focusRestExpanded ? '▾' : '▸'} 나머지 할 일 ${restOpen.length}개 보기</button>` : ''}
                <button type="button" class="sb-fn-foot-link" data-jump-view="status-board">▸ 진행 중 · 막힘 · 완료 보드 보기</button>
              </div>
              ${restListHtml}
            </div>
          `);
        }

        if (w.id === 'projects') {
          const allActiveProjs = getActiveProjects();
          const runningCnt = allActiveProjs.filter((p) => p.status !== 'hold').length;
          const holdCnt = allActiveProjs.filter((p) => p.status === 'hold').length;
          const completedCnt = Store.getParaEntities('project', { onlyArchived: true }).length;
          return wrap('projects', `
            <div class="sb-card sb-projects-card">
              <div class="sb-card-head">
                <div class="sb-card-title-wrap">
                  <span class="sb-card-ico">${svg('project', 16)}</span>
                  <h2 class="sb-card-title">프로젝트</h2>
                </div>
                <div class="sb-card-head-actions">
                  ${renderProjOptsPopoverHtml('sb-proj-opts-btn')}
                  <button type="button" class="sb-link-btn" id="sb-btn-new-proj-inline">＋ 추가</button>
                  <button type="button" class="sb-link-btn" data-jump-view="project">전체 보기 ${svg('arrowRight', 13)}</button>
                </div>
              </div>
              <div class="sb-home-inbox-tabs" style="margin-bottom:8px;">
                <button type="button" class="sb-hi-tab${homeProjTab === 'active' ? ' active' : ''}" data-hptab="active">진행중 <span>${runningCnt}</span></button>
                <button type="button" class="sb-hi-tab${homeProjTab === 'hold' ? ' active' : ''}" data-hptab="hold">대기중 <span>${holdCnt}</span></button>
                <button type="button" class="sb-hi-tab${homeProjTab === 'completed' ? ' active' : ''}" data-hptab="completed">완료 <span>${completedCnt}</span></button>
              </div>
              <div id="sb-home-projects-body" class="sb-proj-scroll-body"></div>
            </div>
          `);
        }
        if (w.id === 'top3') {
          const Ext = global.BrainExternalAppSync;
          const tmrYmd = shiftYmdByDays(hooks.getTodayYMD(), 1);
          const todayYmdNow = hooks.getTodayYMD();
          const activeDayTaskDocs = todayTasksDayOffset === 1 ? (periodBuckets.tomorrowDocs || []) : (periodBuckets.todayDocs || []);
          const todaySupaCards = (todayTasksDayOffset === 0 && global.BrainSupabaseDailyCards?.getCardsForDate)
            ? global.BrainSupabaseDailyCards.getCardsForDate(todayYmdNow)
            : (global.BrainSupabaseDailyCards?.getTodayCards ? global.BrainSupabaseDailyCards.getTodayCards() : []);
          const allVisibleDocsForMemo = Store.getAllDocs ? Store.getAllDocs() : [];
          const activeDayMemoDocs = todayMemosDayOffset === 1
            ? (global.BrainViewEngine?.getTodayMemoDocs ? global.BrainViewEngine.getTodayMemoDocs(allVisibleDocsForMemo, tmrYmd) : [])
            : (periodBuckets.todayMemoDocs || []);

          // FR-05: 3-Section Collapse States (isolated from explorer toggles & per-app collapsed)
          const secCollapse = Ext?.getTodaySectionCollapseState ? Ext.getTodaySectionCollapseState() : { todayTasks: false, externalApps: false, quickMemo: false };
          const allCollapsed = Boolean(secCollapse.todayTasks && secCollapse.externalApps && secCollapse.quickMemo);
          const extSettings = Ext?.getSettings ? Ext.getSettings() : { externalViewMode: 'group_by_app' };
          const extViewMode = extSettings.externalViewMode === 'timeline' ? 'timeline' : 'group_by_app';
          const gcalSum = Ext?.getGcalSyncSummary ? Ext.getGcalSyncSummary() : { enabled: false, status: 'off' };

          // Summary metrics for collapsed headers
          const taskTotal = activeDayTaskDocs.length;
          const taskDone = activeDayTaskDocs.filter((d) => d?.completed).length;
          const taskIncomplete = Math.max(0, taskTotal - taskDone);
          const taskDueTodayCnt = activeDayTaskDocs.filter((d) => !d?.completed && d?.endDate === todayYmdNow).length;

          const extGroups = Ext?.groupCardsByApp ? Ext.groupCardsByApp(todaySupaCards) : [];
          const extAppCnt = extGroups.length;
          const extTotal = todaySupaCards.length;
          const extDone = todaySupaCards.filter((c) => c.status === 'done' || c.completed).length;
          const extIncomplete = Math.max(0, extTotal - extDone);

          const memoDraftTxt = Ext?.getMemoDraft ? Ext.getMemoDraft() : '';
          const firstMemoTitle = activeDayMemoDocs[0] ? String(activeDayMemoDocs[0].name || '').replace(/\.md$/i, '').trim() : '';
          const memoPreviewRaw = memoDraftTxt.trim() || firstMemoTitle;
          const memoPreviewText = memoPreviewRaw ? (memoPreviewRaw.split(/\r?\n/)[0].slice(0, 30) + (memoPreviewRaw.length > 30 ? '…' : '')) : '메모 없음';
          const memoIsDirty = Boolean(memoDraftTxt.trim());
          const gcalDotClass = gcalSum.enabled ? `is-${gcalSum.status || 'pending'}` : 'is-off';
          const gcalDotTitle = gcalSum.enabled
            ? (gcalSum.status === 'synced' ? 'Google Calendar 동기화됨' : gcalSum.status === 'error' ? 'Google Calendar 동기화 오류' : 'Google Calendar 대기/권한 필요')
            : 'Google Calendar 연동 꺼짐';

          return wrap('top3', `
            <div class="sb-card sb-top3-card${cols >= 10 ? ' is-wide-top3' : ''}">
              <div class="sb-card-head">
                <div class="sb-card-title-wrap">
                  <span class="sb-card-ico">${svg('star', 16)}</span>
                  <h2 class="sb-card-title">오늘의 핵심 3가지</h2>
                </div>
                <div class="sb-card-head-actions">
                  <button type="button" class="sb-link-btn" id="sb-today-pdf-btn" title="오늘의 핵심 + 오늘 할일을 PDF로 저장·인쇄">📄 PDF</button>
                  <button type="button" class="sb-link-btn" id="sb-today-mail-btn" title="오늘의 핵심 + 오늘 할일을 회사 메일로 보내기">✉️ 메일</button>
                  ${renderTop3OptsPopoverHtml()}
                  <span class="sb-pill-counter" id="dfp-completion-badge">${doneToday} / 3</span>
                </div>
              </div>
              <div class="sb-top3-list" id="sb-home-top3-list"></div>

              <!-- FR-05 상단 제어 바: 전체 펼치기/접기 + 외부 앱 보기 토글 -->
              <div class="sb-today-sections-ctrl-bar">
                <button type="button" class="sb-ctrl-chip-btn" id="sb-today-collapse-all-btn" title="오늘할일 · 외부앱연동 · 메모 섹션 전체 접기/펼치기">
                  <span>${allCollapsed ? '▸ 전체 펼치기' : '▾ 전체 접기'}</span>
                </button>
                <div class="sb-ext-view-seg" role="group" aria-label="외부 앱 보기 모드">
                  <button type="button" class="sb-ext-view-btn${extViewMode === 'group_by_app' ? ' active' : ''}" data-ext-view="group_by_app" title="앱 단위 묶음 보기">묶음 보기</button>
                  <button type="button" class="sb-ext-view-btn${extViewMode === 'timeline' ? ' active' : ''}" data-ext-view="timeline" title="시간순 통합 보기">시간순 통합</button>
                </div>
              </div>

              <!-- 섹션 1: 오늘할일 (내부 PARA 카드 전용) -->
              <section class="sb-today-sub-sec sb-collapsible-sec${secCollapse.todayTasks ? ' is-collapsed' : ''}" data-sec-key="todayTasks">
                <div class="sb-today-sub-head sb-sec-acc-head" role="button" tabindex="0" aria-expanded="${secCollapse.todayTasks ? 'false' : 'true'}" aria-controls="section-body-todayTasks" data-sec-toggle="todayTasks">
                  <span class="sb-sec-title-group">
                    <span class="sb-sec-chev" aria-hidden="true">${secCollapse.todayTasks ? '▸' : '▾'}</span>
                    <span>📌 ${todayTasksDayOffset === 1 ? '내일 할일' : '오늘할일'}</span>
                    <span class="sb-sec-summary-pill" title="미완료 / 전체">${taskIncomplete} / ${taskTotal}</span>
                    ${taskDueTodayCnt > 0 ? `<span class="sb-sec-due-pill" title="당일 마감 미완료">마감 ${taskDueTodayCnt}</span>` : ''}
                    <span class="sb-day-seg" data-stop-prop="1">
                      <button type="button" class="sb-day-seg-btn${todayTasksDayOffset === 0 ? ' active' : ''}" data-td-day="0">오늘</button>
                      <button type="button" class="sb-day-seg-btn${todayTasksDayOffset === 1 ? ' active' : ''}" data-td-day="1">내일</button>
                    </span>
                  </span>
                  <div class="sb-sec-head-acts" data-stop-prop="1">
                    <button type="button" class="sb-link-btn sb-tpf-trigger${todayProjGroupMode ? ' is-active' : ''}" id="sb-today-group-toggle-btn" title="같은 프로젝트(L1→L2→L3)끼리 묶어서 (−)/(+) 접기·펼치기">📂 묶음</button>
                    ${renderTodayProjFilterPopoverHtml(activeDayTaskDocs)}
                    ${renderTodayTaskOptsPopoverHtml()}
                  </div>
                </div>
                <div id="section-body-todayTasks" class="sb-sec-collapse-wrap">
                  <div class="sb-sec-collapse-inner">
                    ${renderTodayProjActiveChipsHtml()}
                    <div class="sb-today-sub-list" id="sb-home-today-tasks-list"></div>
                    <form class="sb-top3-quick-form sb-today-quick-form" id="sb-today-task-quick-form">
                      <input type="text" id="sb-today-task-quick-input" class="sb-inline-input" placeholder="${todayTasksDayOffset === 1 ? '내일 할일' : '오늘 할일'} 입력 (@로 프로젝트 호출) 후 Enter...">
                      <input type="time" id="sb-today-task-quick-time" class="sb-time-mini-input" title="목표 시각 (선택)">
                      <button type="submit" class="sb-btn-subtle">추가</button>
                    </form>
                  </div>
                </div>
              </section>

              <!-- 섹션 2: 외부앱연동 (Supabase daily_cards 전용 · 앱별 색상 및 묶음) -->
              <section class="sb-today-ext-sec sb-collapsible-sec${secCollapse.externalApps ? ' is-collapsed' : ''}" data-sec-key="externalApps">
                <div class="sb-today-sub-head sb-sec-acc-head" role="button" tabindex="0" aria-expanded="${secCollapse.externalApps ? 'false' : 'true'}" aria-controls="section-body-externalApps" data-sec-toggle="externalApps">
                  <span class="sb-sec-title-group">
                    <span class="sb-sec-chev" aria-hidden="true">${secCollapse.externalApps ? '▸' : '▾'}</span>
                    <span>⚡ 외부앱연동</span>
                    <span class="sb-sec-summary-pill sb-sec-ext-pill" title="연동 앱 수 · 미완료 / 전체">${extAppCnt}개 앱 · ${extIncomplete}/${extTotal}</span>
                    <span class="sb-ext-gcal-dot ${gcalDotClass}" title="${esc(gcalDotTitle)}"></span>
                  </span>
                  <div class="sb-sec-head-acts" data-stop-prop="1">
                    <button type="button" class="sb-link-btn" id="sb-ext-refresh-btn" title="외부 앱 카드 즉시 새로고침">🔄 동기화</button>
                  </div>
                </div>
                <div id="section-body-externalApps" class="sb-sec-collapse-wrap">
                  <div class="sb-sec-collapse-inner">
                    <div class="sb-today-sub-list sb-ext-apps-list" id="sb-home-external-apps-list"></div>
                  </div>
                </div>
              </section>

              <!-- 섹션 3: 메모 (오늘/내일 메모) -->
              <section class="sb-today-memo-sec sb-collapsible-sec${secCollapse.quickMemo ? ' is-collapsed' : ''}" id="sb-today-memo-sec" data-sec-key="quickMemo">
                <div class="sb-today-sub-head sb-sec-acc-head" role="button" tabindex="0" aria-expanded="${secCollapse.quickMemo ? 'false' : 'true'}" aria-controls="section-body-quickMemo" data-sec-toggle="quickMemo">
                  <span class="sb-sec-title-group">
                    <span class="sb-sec-chev" aria-hidden="true">${secCollapse.quickMemo ? '▸' : '▾'}</span>
                    <span>📝 ${todayMemosDayOffset === 1 ? '내일 메모' : '메모'}</span>
                    ${secCollapse.quickMemo
                      ? `<span class="sb-sec-memo-preview">${esc(memoPreviewText)}</span>`
                      : `<span class="sb-sec-summary-pill">${activeDayMemoDocs.length}건</span>`}
                    <span class="sb-sec-save-badge${memoIsDirty ? ' is-dirty' : ''}" id="sb-memo-save-state">${memoIsDirty ? '수정 중' : '저장됨'}</span>
                    <span class="sb-day-seg" data-stop-prop="1">
                      <button type="button" class="sb-day-seg-btn${todayMemosDayOffset === 0 ? ' active' : ''}" data-tm-day="0">오늘</button>
                      <button type="button" class="sb-day-seg-btn${todayMemosDayOffset === 1 ? ' active' : ''}" data-tm-day="1">내일</button>
                    </span>
                  </span>
                  <div class="sb-sec-head-acts" data-stop-prop="1">
                    <button type="button" class="sb-link-btn sb-tpf-trigger${todayMemoGroupMode ? ' is-active' : ''}" id="sb-today-memo-group-toggle-btn" title="같은 프로젝트(L1→L2→L3)끼리 묶어서 (−)/(+) 접기·펼치기">📂 묶음</button>
                  </div>
                </div>
                <div id="section-body-quickMemo" class="sb-sec-collapse-wrap">
                  <div class="sb-sec-collapse-inner">
                    <div class="sb-today-sub-list sb-today-memo-list" id="sb-home-today-memos-list"></div>
                    <form class="sb-top3-quick-form sb-today-quick-form" id="sb-today-memo-quick-form">
                      <input type="text" id="sb-today-memo-quick-input" class="sb-inline-input" placeholder="${todayMemosDayOffset === 1 ? '내일 메모' : '오늘 메모'} 입력 (@로 프로젝트 호출 · 미분류함에서 드래그 가능) 후 Enter...">
                      <button type="submit" class="sb-btn-subtle">추가</button>
                    </form>
                  </div>
                </div>
              </section>

              <div class="sb-card-foot-right">
                <button type="button" class="sb-link-btn" data-jump-inbox-tab="today">오늘 할일 전체 보기 ${svg('arrowRight', 13)}</button>
              </div>
            </div>
          `);
        }
        if (w.id === 'inbox') {
          const lastSavedDoc = lastSavedQuickDocId ? Store.findNodeAndParent(lastSavedQuickDocId)?.node : null;
          const allCount = (periodBuckets.allDocsList || []).length;
          const unclassCount = (periodBuckets.unclassifiedDocs || []).length;
          const noDateOverdueCount = (periodBuckets.noDateOrOverdueDocs || []).length;
          return wrap('inbox', `
            <div class="sb-card sb-inbox-card">
              <div class="sb-card-head">
                <div class="sb-card-title-wrap">
                  <span class="sb-card-ico">${svg('inbox', 16)}</span>
                  <h2 class="sb-card-title">수신함 (Inbox)</h2>
                </div>
                <div class="sb-card-head-actions">
                  ${renderInboxOptsPopoverHtml('sb-inbox-opts-btn')}
                  <button type="button" class="sb-link-btn" id="sb-toggle-quick-memo">＋ 빠른 메모</button>
                  <button type="button" class="sb-link-btn" data-jump-view="calendar">📅 캘린더</button>
                </div>
              </div>
              <div class="sb-home-inbox-tabs" id="sb-home-inbox-tabs">
                <button type="button" class="sb-hi-tab${homeInboxTab === 'all' ? ' active' : ''}" data-hitab="all" title="모든 미완료 카드 전체 보기">전체 <span>${allCount}</span></button>
                <button type="button" class="sb-hi-tab${homeInboxTab === 'unclassified' ? ' active' : ''}${unclassCount > 0 ? ' is-accent' : ''}" data-hitab="unclassified" title="빠른 메모로 입력된 미분류 카드 (오늘 할일·오늘 메모로 드래그 가능)">📥 미분류함 <span>${unclassCount}</span></button>
                <button type="button" class="sb-hi-tab${homeInboxTab === 'todayAdded' ? ' active' : ''}" data-hitab="todayAdded" title="PARA 지정 여부와 관계없이 오늘 새로 추가된 메모">📝 오늘 추가 <span>${periodBuckets.todayAddedDocs.length}</span></button>
                <button type="button" class="sb-hi-tab${homeInboxTab === 'todayDone' ? ' active' : ''}" data-hitab="todayDone" title="오늘 완료한 할 일 목록">✅ 오늘 완료 <span>${(periodBuckets.todayDoneDocs || []).length}</span></button>
                <button type="button" class="sb-hi-tab${(homeInboxTab === 'noDateOrOverdue' || homeInboxTab === 'overdue' || homeInboxTab === 'missingPlan') ? ' active' : ''}${periodBuckets.overdueDocs.length > 0 ? ' is-danger' : ''}" data-hitab="noDateOrOverdue" title="기간이 지난 할일과 기간이 미지정인 할일을 한곳에서 관리">⏰ 기간미지정/기간지남 <span>${noDateOverdueCount}</span></button>
                <button type="button" class="sb-hi-tab${homeInboxTab === 'today' ? ' active' : ''}" data-hitab="today">오늘 할일 <span>${periodBuckets.todayDocs.length}</span></button>
                <button type="button" class="sb-hi-tab${homeInboxTab === 'tomorrow' ? ' active' : ''}" data-hitab="tomorrow">내일 할일 <span>${periodBuckets.tomorrowDocs.length}</span></button>
                <button type="button" class="sb-hi-tab${homeInboxTab === 'week' ? ' active' : ''}" data-hitab="week">이번 주 <span>${periodBuckets.weekDocs.length}</span></button>
              </div>
              <div class="sb-quick-composer${showInlineComposer ? '' : ' is-hidden'}" id="sb-inline-composer">
                <textarea id="sb-qm-body" rows="5" class="sb-field-textarea sb-qm-tall-textarea" placeholder="떠오르는 생각, 메모, 할일을 편하게 바로 적으세요... (@로 프로젝트 바로 지정 · Ctrl+Enter 저장)"></textarea>
                <div class="sb-qm-foot">
                  <span class="sb-muted-sm">일단 기록하고 저장한 뒤, 필요할 때 세부 속성을 지정하세요.</span>
                  <button type="button" class="sb-btn-primary-sm" id="sb-qm-save">저장</button>
                </div>
              </div>
              ${lastSavedDoc ? `
                <div class="sb-qm-postsave-bar" id="sb-qm-postsave-bar">
                  <span class="sb-qm-ps-txt">💾 "${esc(lastSavedDoc.name.replace(/\.md$/i, ''))}" 저장됨</span>
                  <div style="display:flex; gap:6px; align-items:center;">
                    <button type="button" class="sb-btn-primary-xs" id="sb-qm-open-props">⚙️ 세부 속성 지정</button>
                    <button type="button" class="sb-icon-btn-xs" id="sb-qm-dismiss-ps" title="닫기">✕</button>
                  </div>
                </div>
              ` : ''}
              <div class="sb-inbox-preview-list" id="sb-home-inbox-list"></div>
            </div>
          `);
        }
        if (w.id === 'apps-dock') {
          return wrap('apps-dock', `
            <div class="sb-card sb-apps-dock-card">
              <div class="sb-card-head">
                <div class="sb-card-title-wrap">
                  <span class="sb-card-ico">${svg('apps', 16)}</span>
                  <h2 class="sb-card-title">내장 앱 빠른 실행</h2>
                </div>
                <button type="button" class="sb-link-btn" id="sb-dock-add-pinned">＋ 앱 고정</button>
              </div>
              <div class="sb-apps-dock-grid">
                ${DASH_APP_CARDS.map((ac) => `
                  <button type="button" class="sb-dock-tile" ${ac.app ? `data-dock-app="${esc(ac.app)}"` : `data-jump-view="${esc(ac.view)}"`} title="${esc(ac.desc)}">
                    <span class="sb-dock-ico">${ac.icon}</span>
                    <span class="sb-dock-name">${esc(ac.name)}</span>
                  </button>
                `).join('')}
              </div>
            </div>
          `, true);
        }
        if (w.id === 'recent') {
          return wrap('recent', `
            <div class="sb-card sb-recent-card">
              <div class="sb-card-head">
                <div class="sb-card-title-wrap">
                  <span class="sb-card-ico">${svg('doc', 16)}</span>
                  <h2 class="sb-card-title">최근 자료</h2>
                </div>
                <button type="button" class="sb-link-btn" id="sb-open-explorer-from-recent">탐색기에서 전체 보기 ${svg('arrowRight', 13)}</button>
              </div>
              <div class="sb-recent-grid" id="sb-home-recent-grid"></div>
            </div>
          `, true);
        }
        const appDef = DASH_APP_CARDS.find((a) => a.id === w.id);
        if (appDef) {
          return wrap(w.id, `
            <div class="sb-card sb-app-widget-card">
              <div class="sb-app-widget-body">
                <div class="sb-app-widget-ico">${appDef.icon}</div>
                <div class="sb-app-widget-info">
                  <div class="sb-app-widget-name">${esc(appDef.name)}</div>
                  <div class="sb-muted-sm">${esc(appDef.desc)}</div>
                </div>
                <button type="button" class="sb-btn-primary-sm" ${appDef.app ? `data-dock-app="${esc(appDef.app)}"` : `data-jump-view="${esc(appDef.view)}"`}>열기 →</button>
              </div>
            </div>
          `, true);
        }
        return '';
      };

      if (dashGridEl) dashGridEl.innerHTML = dashLayout.map(buildWidgetHtml).join('');

      // ---- Bind 'focus-now' ADHD Focus Widget Interactions ----
      if (dashGridEl) {
        dashGridEl.querySelectorAll('[data-fn-open]').forEach((el) => {
          el.addEventListener('click', () => {
            const doc = Store.findNodeAndParent(el.dataset.fnOpen)?.node;
            if (doc) hooks.launchItemDirectly(doc);
          });
        });
        dashGridEl.querySelectorAll('[data-fn-start]').forEach((btn) => {
          btn.addEventListener('click', (e) => {
            e.stopPropagation();
            const docId = btn.dataset.fnStart;
            const mins = Math.max(5, Number(btn.dataset.fnMins || 30));
            if (focusTimerDocId === docId && focusTimerEndMs > Date.now()) {
              stopFocusNowTimer();
              hooks.showToast('⏸ 집중 타이머를 중지했습니다.');
              renderAll();
              return;
            }
            stopFocusNowTimer();
            const doc = Store.findNodeAndParent(docId)?.node;
            if (doc) {
              if (Store.setDocStatus) Store.setDocStatus(doc, 'doing', { silent: true });
              Store.touchNode(doc);
              hooks.saveAndRender();
            }
            focusTimerDocId = docId;
            focusTimerEndMs = Date.now() + mins * 60 * 1000;
            hooks.showToast(`🔥 ${mins}분 집중 타이머를 시작합니다!`);
            focusTimerInterval = setInterval(() => {
              const liveBtn = $('sb-fn-start-btn');
              const remSec = Math.max(0, Math.ceil((focusTimerEndMs - Date.now()) / 1000));
              if (remSec <= 0) {
                stopFocusNowTimer();
                hooks.showToast('🎉 집중 타이머가 완료되었습니다! 수고하셨습니다.');
                renderAll();
                return;
              }
              if (liveBtn && liveBtn.dataset.fnStart === focusTimerDocId) {
                liveBtn.textContent = `⏸ ${String(Math.floor(remSec / 60)).padStart(2, '0')}:${String(remSec % 60).padStart(2, '0')}`;
                liveBtn.classList.add('is-running');
              }
            }, 1000);
            renderAll();
          });
        });
        dashGridEl.querySelectorAll('[data-fn-done]').forEach((btn) => {
          btn.addEventListener('click', (e) => {
            e.stopPropagation();
            const docId = btn.dataset.fnDone;
            const doc = Store.findNodeAndParent(docId)?.node;
            if (!doc) return;
            if (focusTimerDocId === docId) stopFocusNowTimer();
            Store.saveStateForUndo();
            if (Store.setDocStatus) {
              Store.setDocStatus(doc, 'done', { silent: true });
            } else {
              doc.completed = true;
              doc.completedAt = Date.now();
              doc.status = 'done';
            }
            Store.touchNode(doc);
            hooks.saveAndRender();
            Store.notifyDocCompletionChanged?.(doc);
            renderAll();
            hooks.showToast(`✅ "${String(doc.name || '').replace(/\.md$/i, '')}" 완료! 링이 한 칸 채워졌습니다.`);
          });
        });
        dashGridEl.querySelectorAll('[data-fn-defer]').forEach((btn) => {
          btn.addEventListener('click', (e) => {
            e.stopPropagation();
            const docId = btn.dataset.fnDefer;
            const doc = Store.findNodeAndParent(docId)?.node;
            if (!doc) return;
            if (focusTimerDocId === docId) stopFocusNowTimer();
            const idx = focusDeferredOrder.indexOf(docId);
            if (idx >= 0) focusDeferredOrder.splice(idx, 1);
            focusDeferredOrder.push(docId);
            // 오늘 남은 다른 포커스 후보가 없으면 내일로 이동
            const otherOpen = [...getTodayCoreCards(), ...(periodBuckets.todayDocs || [])]
              .filter((d) => d && !d.completed && d.id !== docId);
            if (otherOpen.length === 0) {
              moveCardBetweenTodayTomorrow(doc, 1, { isMemo: false });
              return;
            }
            hooks.showToast(`⏭️ "${String(doc.name || '').replace(/\.md$/i, '')}"을(를) 다음 순서로 미뤘습니다.`);
            renderAll();
          });
        });
        dashGridEl.querySelectorAll('[data-fn-tomorrow]').forEach((btn) => {
          btn.addEventListener('click', (e) => {
            e.stopPropagation();
            const docId = btn.dataset.fnTomorrow;
            const doc = Store.findNodeAndParent(docId)?.node;
            if (!doc) return;
            if (focusTimerDocId === docId) stopFocusNowTimer();
            moveCardBetweenTodayTomorrow(doc, 1, { isMemo: false });
          });
        });
        dashGridEl.querySelectorAll('[data-fn-promote]').forEach((row) => {
          row.addEventListener('click', () => {
            const docId = row.dataset.fnPromote;
            if (!docId) return;
            const idx = focusDeferredOrder.indexOf(docId);
            if (idx >= 0) focusDeferredOrder.splice(idx, 1);
            // 현재 hero를 뒤로 밀어 선택한 카드가 맨 위로 오게 처리
            const heroEl = dashGridEl.querySelector('[data-fn-hero-id]');
            const curHeroId = heroEl?.dataset?.fnHeroId || '';
            if (curHeroId && curHeroId !== docId) {
              const hi = focusDeferredOrder.indexOf(curHeroId);
              if (hi >= 0) focusDeferredOrder.splice(hi, 1);
              focusDeferredOrder.push(curHeroId);
            }
            const doc = Store.findNodeAndParent(docId)?.node;
            if (doc && !doc.isTodayCore && getTodayCoreCards().length < 3) {
              Store.setCardTodayCore(doc, true);
              hooks.saveAndRender();
            }
            renderAll();
          });
        });
        dashGridEl.querySelector('#sb-fn-toggle-rest')?.addEventListener('click', () => {
          focusRestExpanded = !focusRestExpanded;
          renderAll();
        });
      }

      const wpGrid = $('sb-wp-grid');
      if (wpGrid) {
        const activeIds = new Set(dashLayout.map((x) => x.id));
        const catalog = [
          { id: 'focus-now', icon: '🎯', name: '오늘의 핵심 3가지 (지금 할 1개 포커스 · 타임라인)' },
          { id: 'status-board-widget', icon: '📌', name: '카드 진행 상태 (할 일 · 진행 중 · 막힘 · 완료)' },
          { id: 'top3', icon: '⭐', name: '오늘의 핵심 · 오늘 할일' },
          { id: 'routine-widget', icon: '🔁', name: '루틴함 (주간 체크 · 캘린더 1개월)' },
          { id: 'inbox', icon: '📥', name: '수신함 (기간별 탭)' },
          { id: 'recent', icon: '📄', name: '최근 자료' },
          { id: 'projects', icon: '🚀', name: '진행 중 프로젝트' },
          { id: 'life-goals', icon: '🎯', name: '인생 중요 목표' },
          { id: 'kpi-strip', icon: '📊', name: '요약 KPI 4종' },
          { id: 'calendar-widget', icon: '📅', name: '구글 캘린더 (실시간 시간표)' },
          ...(isLocalHostEnv() ? [] : [{ id: 'route-widget', icon: '🗺️', name: '오늘 일정 루트 (네이버 지도 · A+B)' }]),
          { id: 'gantt-widget', icon: '📊', name: '간트차트 (계층·마일스톤·다음행동)' },
          { id: 'wiki-graph', icon: '🕸️', name: '나무위키 상호참조 그래프' },
          { id: 'project-graph', icon: '🔀', name: '프로젝트 관계·절차 그래프' },
          { id: 'apps-dock', icon: '⚡', name: '내장 앱 빠른 실행 보드' },
          ...DASH_APP_CARDS.map((a) => ({ id: a.id, icon: a.icon, name: `${a.name} 앱 카드` }))
        ];
        wpGrid.innerHTML = catalog.map((c) => `
          <label class="sb-wp-item${activeIds.has(c.id) ? ' active' : ''}">
            <input type="checkbox" data-wp-toggle="${esc(c.id)}" ${activeIds.has(c.id) ? 'checked' : ''}>
            <span>${c.icon} ${esc(c.name)}</span>
          </label>
        `).join('');
        wpGrid.querySelectorAll('[data-wp-toggle]').forEach((chk) => {
          chk.addEventListener('change', () => {
            const wid = chk.dataset.wpToggle;
            const cur = loadDashLayout();
            if (chk.checked) {
              if (!cur.some((x) => x.id === wid)) {
                cur.push({
                  id: wid,
                  cols: (wid === 'life' || wid === 'focus-now' || wid === 'gantt-widget' || wid === 'status-board-widget') ? 12 : 6,
                  heightPx: (wid === 'calendar-widget' || wid === 'route-widget' || wid === 'wiki-graph' || wid === 'project-graph' || wid === 'gantt-widget') ? 420 : (wid === 'status-board-widget' ? 520 : 0)
                });
              }
            } else {
              const idx = cur.findIndex((x) => x.id === wid);
              if (idx >= 0) cur.splice(idx, 1);
            }
            saveDashLayout(cur);
            renderAll();
          });
        });
      }

      $('sb-toggle-widget-picker')?.addEventListener('click', () => {
        dashWidgetPickerOpen = !dashWidgetPickerOpen;
        $('sb-widget-picker')?.classList.toggle('is-hidden', !dashWidgetPickerOpen);
      });
      $('sb-reset-dash-layout')?.addEventListener('click', () => {
        saveDashLayout(DEFAULT_DASH_LAYOUT.map((x) => ({ ...x })));
        hooks.showToast('↺ 대시보드 기본 배치로 복원되었습니다.');
        renderAll();
      });
      $('sb-dock-add-pinned')?.addEventListener('click', () => hooks.openPinAppModal?.());
      canvas.querySelectorAll('[data-dock-app]').forEach((b) => {
        b.addEventListener('click', () => hooks.launchBuiltinApp?.(b.dataset.dockApp));
      });
      canvas.querySelectorAll('[data-dash-preset]').forEach((b) => {
        b.addEventListener('click', () => {
          const cur = loadDashLayout();
          const p = b.dataset.dashPreset;
          if (p === 'asym-left') {
            cur.forEach((x, i) => { x.cols = 6; x.rows = i === 0 ? 2 : 1; x.heightPx = 0; });
          } else if (p === 'asym-right') {
            cur.forEach((x, i) => { x.cols = 6; x.rows = i === 1 ? 2 : 1; x.heightPx = 0; });
          } else if (p === 'grid-2col') {
            cur.forEach((x) => { x.cols = 6; x.rows = 1; x.heightPx = 0; });
          } else if (p === 'stack-1col') {
            cur.forEach((x) => { x.cols = 12; x.rows = 1; x.heightPx = 0; });
          }
          saveDashLayout(cur);
          renderAll();
        });
      });
      canvas.querySelectorAll('[data-wrows]').forEach((b) => {
        b.addEventListener('click', () => {
          const cur = loadDashLayout();
          const item = cur.find((x) => x.id === b.dataset.wrows);
          if (item) {
            item.rows = Number(item.rows || 1) >= 2 ? 1 : 2;
            saveDashLayout(cur);
            renderAll();
          }
        });
      });
      canvas.querySelectorAll('[data-wspan]').forEach((b) => {
        b.addEventListener('click', () => {
          const cur = loadDashLayout();
          const item = cur.find((x) => x.id === b.dataset.wspan);
          if (item) {
            item.cols = Number(item.cols || 6) >= 10 ? 6 : 12;
            saveDashLayout(cur);
            renderAll();
          }
        });
      });
      canvas.querySelectorAll('[data-wrem]').forEach((b) => {
        b.addEventListener('click', () => {
          const cur = loadDashLayout().filter((x) => x.id !== b.dataset.wrem);
          saveDashLayout(cur);
          renderAll();
        });
      });

      // Drag-Resize Dashboard Widgets (Width in 12-col steps + Height in px)!
      canvas.querySelectorAll('[data-wresize]').forEach((handle) => {
        handle.addEventListener('mousedown', (e) => {
          e.preventDefault();
          e.stopPropagation();
          const wid = handle.dataset.wresize;
          const wEl = handle.closest('.sb-dash-widget');
          if (!wEl || !dashGridEl) return;

          const gridRect = dashGridEl.getBoundingClientRect();
          const startRect = wEl.getBoundingClientRect();
          const startX = e.clientX;
          const startY = e.clientY;
          const origW = startRect.width;
          const origH = startRect.height;
          let latestCols = Number(wEl.dataset.cols || 6);
          let latestH = Math.round(origH);
          const colUnit = Math.max(40, gridRect.width / 12);

          wEl.setAttribute('draggable', 'false');
          wEl.classList.add('is-resizing', 'has-custom-h');

          const pill = document.createElement('div');
          pill.className = 'sb-dash-resize-pill';
          wEl.appendChild(pill);

          const updatePill = () => {
            pill.textContent = `${latestCols}/12폭 · ${latestH}px`;
          };
          updatePill();

          const onMove = (mv) => {
            const dx = mv.clientX - startX;
            const dy = mv.clientY - startY;
            const targetW = Math.max(colUnit * 4, Math.min(gridRect.width, origW + dx));
            latestCols = Math.max(4, Math.min(12, Math.round(targetW / colUnit)));
            latestH = Math.max(180, Math.min(1600, Math.round(origH + dy)));
            wEl.style.gridColumn = `span ${latestCols}`;
            wEl.style.height = `${latestH}px`;
            wEl.classList.add('has-custom-h');
            wEl.dataset.cols = String(latestCols);
            wEl.querySelector('.sb-top3-card')?.classList.toggle('is-wide-top3', latestCols >= 10);
            updatePill();
          };

          const onUp = () => {
            document.removeEventListener('mousemove', onMove);
            document.removeEventListener('mouseup', onUp);
            wEl.setAttribute('draggable', 'true');
            wEl.classList.remove('is-resizing');
            pill.remove();
            const cur = loadDashLayout();
            const item = cur.find((x) => x.id === wid);
            if (item) {
              item.cols = latestCols;
              item.heightPx = latestH;
              saveDashLayout(cur);
            }
            if (wid === 'gantt-widget') {
              const gHost = $('sb-home-gantt-widget-host');
              if (gHost) renderUnifiedGantt(gHost, { mode: 'dashboard' });
            }
            if (wid === 'route-widget') {
              const rHost = $('sb-home-route-widget-host');
              if (rHost) global.BrainRouteWidget?.triggerResize?.(rHost);
            }
            hooks.showToast(`📐 위젯 크기 저장 (${latestCols}/12폭 · ${latestH}px)`);
          };

          document.addEventListener('mousemove', onMove);
          document.addEventListener('mouseup', onUp);
        });
      });

      // Drag-and-Drop Widget 4-Direction Relative Placement (Top/Bottom Blue Bar · Left/Right Green Bar -> 2-Col 6:6)!
      const clearWidgetDropClasses = () => {
        canvas.querySelectorAll('.sb-dash-widget').forEach((x) => {
          x.classList.remove('is-drop-target', 'is-drop-top', 'is-drop-bottom', 'is-drop-left', 'is-drop-right');
        });
      };
      canvas.querySelectorAll('.sb-dash-widget[data-wid]').forEach((wEl) => {
        wEl.addEventListener('dragstart', (e) => {
          if (e.target.closest('.sb-route-map-wrap, .sb-route-map-canvas')) {
            e.preventDefault();
            return;
          }
          if (e.target.closest('input, textarea, select, button, .sb-dash-resize-handle, .sb-inbox-item-wrap, .sb-today-sub-row, .sb-top3-card-block, .sb-proj-row, .sb-route-stop-row, .sb-sboard-card, .sb-sboard-done-rail')) {
            return;
          }
          dragDashWidgetId = wEl.dataset.wid;
          dragDashDropSide = null;
          wEl.classList.add('is-dragging');
          e.dataTransfer.effectAllowed = 'move';
          try { e.dataTransfer.setData('text/plain', dragDashWidgetId); } catch (_) {}
        });
        wEl.addEventListener('dragend', () => {
          dragDashWidgetId = null;
          dragDashDropSide = null;
          canvas.querySelectorAll('.sb-dash-widget').forEach((x) => {
            x.classList.remove('is-dragging', 'is-drop-target', 'is-drop-top', 'is-drop-bottom', 'is-drop-left', 'is-drop-right');
          });
        });
        wEl.addEventListener('dragover', (e) => {
          if (!dragDashWidgetId || dragDashWidgetId === wEl.dataset.wid) return;
          e.preventDefault();
          const rect = wEl.getBoundingClientRect();
          const rx = Math.max(0, Math.min(1, (e.clientX - rect.left) / Math.max(1, rect.width)));
          const ry = Math.max(0, Math.min(1, (e.clientY - rect.top) / Math.max(1, rect.height)));
          const dLeft = rx;
          const dRight = 1 - rx;
          const dTop = ry;
          const dBottom = 1 - ry;
          const minD = Math.min(dTop, dBottom, dLeft, dRight);
          let side = 'bottom';
          if (minD === dLeft) side = 'left';
          else if (minD === dRight) side = 'right';
          else if (minD === dTop) side = 'top';
          dragDashDropSide = side;
          clearWidgetDropClasses();
          wEl.classList.add(`is-drop-${side}`);
        });
        wEl.addEventListener('dragleave', (e) => {
          if (!wEl.contains(e.relatedTarget)) {
            wEl.classList.remove('is-drop-target', 'is-drop-top', 'is-drop-bottom', 'is-drop-left', 'is-drop-right');
          }
        });
        wEl.addEventListener('drop', (e) => {
          if (!dragDashWidgetId) return;
          e.preventDefault();
          const side = dragDashDropSide || 'bottom';
          clearWidgetDropClasses();
          const targetId = wEl.dataset.wid;
          if (!targetId || dragDashWidgetId === targetId) return;
          const cur = loadDashLayout();
          const fromIdx = cur.findIndex((x) => x.id === dragDashWidgetId);
          if (fromIdx < 0) return;
          const [moved] = cur.splice(fromIdx, 1);
          const toIdx = cur.findIndex((x) => x.id === targetId);
          if (toIdx < 0) return;
          if (side === 'left' || side === 'right') {
            moved.cols = 6;
            cur[toIdx].cols = 6;
            const insIdx = side === 'left' ? toIdx : toIdx + 1;
            cur.splice(insIdx, 0, moved);
            saveDashLayout(cur);
            hooks.showToast('🧩 두 위젯이 2열 나란히(6:6) 배치되었습니다.');
          } else {
            const insIdx = side === 'top' ? toIdx : toIdx + 1;
            cur.splice(insIdx, 0, moved);
            saveDashLayout(cur);
            hooks.showToast(`🧩 위젯이 ${side === 'top' ? '위쪽' : '아래쪽'}으로 배치되었습니다.`);
          }
          dragDashWidgetId = null;
          dragDashDropSide = null;
          renderAll();
        });
      });

      // Bind view jumps
      canvas.querySelectorAll('[data-jump-view]').forEach((el) => {
        el.addEventListener('click', () => {
          if (el.dataset.jumpView === 'calendar') {
            openGoogleCalendarWindow();
            return;
          }
          activeView = el.dataset.jumpView;
          renderAll();
        });
      });
      canvas.querySelectorAll('[data-jump-inbox-tab]').forEach((el) => {
        el.addEventListener('click', () => {
          activeView = 'inbox';
          inboxTab = el.dataset.jumpInboxTab || 'tasks';
          renderAll();
        });
      });
      $('sb-open-schedule-btn')?.addEventListener('click', () => hooks.openScheduleModal());
      $('sb-life-open-sched')?.addEventListener('click', (e) => {
        e.stopPropagation();
        hooks.openScheduleModal();
      });
      $('sb-life-toggle-bar')?.addEventListener('click', () => {
        lifeUserToggled = true;
        showLifeExpanded = !showLifeExpanded;
        $('sb-life-body')?.classList.toggle('is-hidden', !showLifeExpanded);
        const chev = $('sb-life-toggle-bar')?.querySelector('.sb-life-chev');
        if (chev) chev.innerHTML = svg(showLifeExpanded ? 'chevronDown' : 'chevronRight', 15);
      });
      $('sb-btn-new-proj-inline')?.addEventListener('click', () => openProjectModal(null, 'project'));
      $('sb-btn-edit-life-goals')?.addEventListener('click', () => gtd?.openLifeGoalsModal());
      $('sb-open-explorer-from-recent')?.addEventListener('click', () => hooks.setHomeMode(false));

      // Fill Projects Table (filtered by 진행중 / 대기중 / 완료 tab)
      const homeProjList = homeProjTab === 'completed'
        ? Store.getParaEntities('project', { onlyArchived: true })
        : (homeProjTab === 'hold'
          ? projects.filter((p) => p.status === 'hold')
          : projects.filter((p) => p.status !== 'hold'));
      renderProjectsTableInto($('sb-home-projects-body'), homeProjList, true);

      canvas.querySelectorAll('[data-hptab]').forEach((b) => {
        b.addEventListener('click', () => { homeProjTab = b.dataset.hptab || 'active'; renderAll(); });
      });
      $('sb-proj-opts-btn')?.addEventListener('click', (e) => { e.stopPropagation(); showProjOptsPop = !showProjOptsPop; renderAll(); });
      canvas.querySelectorAll('[data-proj-opt]').forEach((chk) => {
        chk.addEventListener('change', () => { projViewOpts[chk.dataset.projOpt] = chk.checked; saveProjViewOpts(); renderAll(); });
      });

      // Fill Top 3 (Unified Inbox/Project MD Cards with isTodayCore: true) + Today Tasks below it
      renderHomeTop3Into($('sb-home-top3-list'), dfp);
      renderHomeTodayTasksInto(
        $('sb-home-today-tasks-list'),
        todayTasksDayOffset === 1 ? (periodBuckets.tomorrowDocs || []) : (periodBuckets.todayDocs || [])
      );
      renderHomeExternalAppsInto(
        $('sb-home-external-apps-list'),
        global.BrainSupabaseDailyCards?.getCardsForDate
          ? global.BrainSupabaseDailyCards.getCardsForDate(hooks.getTodayYMD())
          : []
      );

      // FR-05: 3-Section Collapse / Expand & Top Control Bar
      const ExtDash = global.BrainExternalAppSync;
      const updateAllCollapseBtnLabel = () => {
        const btn = $('sb-today-collapse-all-btn');
        if (!btn || !ExtDash) return;
        const allCol = ExtDash.areAllTodaySectionsCollapsed();
        btn.innerHTML = `<span>${allCol ? '▸ 전체 펼치기' : '▾ 전체 접기'}</span>`;
      };
      const applySectionCollapseDom = (key, isCol) => {
        const secEl = canvas.querySelector(`.sb-collapsible-sec[data-sec-key="${key}"]`);
        if (!secEl) return;
        secEl.classList.toggle('is-collapsed', isCol);
        const headEl = secEl.querySelector(`[data-sec-toggle="${key}"]`);
        if (headEl) headEl.setAttribute('aria-expanded', isCol ? 'false' : 'true');
        const chevEl = headEl?.querySelector('.sb-sec-chev');
        if (chevEl) chevEl.textContent = isCol ? '▸' : '▾';
        // Update memo preview text dynamically when collapsed
        if (key === 'quickMemo' && isCol && headEl) {
          const inp = $('sb-today-memo-quick-input');
          const draft = String(inp?.value || '').trim();
          const stBadge = $('sb-memo-save-state');
          if (stBadge) {
            stBadge.textContent = draft ? '수정 중' : '저장됨';
            stBadge.classList.toggle('is-dirty', Boolean(draft));
          }
        }
      };

      canvas.querySelectorAll('[data-stop-prop="1"]').forEach((el) => {
        el.addEventListener('click', (e) => e.stopPropagation());
        el.addEventListener('keydown', (e) => e.stopPropagation());
      });

      canvas.querySelectorAll('[data-sec-toggle]').forEach((headEl) => {
        const key = headEl.dataset.secToggle;
        if (!key) return;
        const doToggle = () => {
          if (!ExtDash) return;
          const nextState = ExtDash.toggleTodaySectionCollapsed(key);
          applySectionCollapseDom(key, Boolean(nextState[key]));
          updateAllCollapseBtnLabel();
        };
        headEl.addEventListener('click', (e) => {
          if (e.target.closest('button, input, select, label, [data-stop-prop="1"]')) return;
          doToggle();
        });
        headEl.addEventListener('keydown', (e) => {
          if (e.key === 'Enter' || e.key === ' ') {
            if (e.target !== headEl) return;
            e.preventDefault();
            doToggle();
          }
        });
        // Drag hover >= 500ms auto-expand on collapsed section header
        let hoverTimer = null;
        headEl.addEventListener('dragenter', () => {
          if (!ExtDash?.isTodaySectionCollapsed?.(key)) return;
          headEl.classList.add('is-drag-hover-expand');
          if (hoverTimer) clearTimeout(hoverTimer);
          hoverTimer = setTimeout(() => {
            hoverTimer = null;
            if (ExtDash.isTodaySectionCollapsed(key)) {
              ExtDash.setTodaySectionCollapsed(key, false);
              applySectionCollapseDom(key, false);
              updateAllCollapseBtnLabel();
            }
            headEl.classList.remove('is-drag-hover-expand');
          }, 500);
        });
        headEl.addEventListener('dragover', (e) => {
          if (ExtDash?.isTodaySectionCollapsed?.(key)) e.preventDefault();
        });
        headEl.addEventListener('dragleave', (e) => {
          if (headEl.contains(e.relatedTarget)) return;
          if (hoverTimer) { clearTimeout(hoverTimer); hoverTimer = null; }
          headEl.classList.remove('is-drag-hover-expand');
        });
        headEl.addEventListener('drop', () => {
          if (hoverTimer) { clearTimeout(hoverTimer); hoverTimer = null; }
          headEl.classList.remove('is-drag-hover-expand');
        });
      });

      $('sb-today-collapse-all-btn')?.addEventListener('click', (e) => {
        e.stopPropagation();
        if (!ExtDash) return;
        const target = !ExtDash.areAllTodaySectionsCollapsed();
        const next = ExtDash.setAllTodaySectionsCollapsed(target);
        ['todayTasks', 'externalApps', 'quickMemo'].forEach((k) => applySectionCollapseDom(k, Boolean(next[k])));
        updateAllCollapseBtnLabel();
      });

      canvas.querySelectorAll('[data-ext-view]').forEach((btn) => {
        btn.addEventListener('click', (e) => {
          e.stopPropagation();
          if (!ExtDash) return;
          const mode = btn.dataset.extView === 'timeline' ? 'timeline' : 'group_by_app';
          ExtDash.updateSettings({ externalViewMode: mode });
          renderAll();
        });
      });

      $('sb-ext-refresh-btn')?.addEventListener('click', async (e) => {
        e.stopPropagation();
        const Supa = global.BrainSupabaseDailyCards;
        if (!Supa) return;
        hooks.showToast?.('🔄 외부 앱 카드를 동기화 중...');
        const res = await Supa.fetchTodayCards({ force: true, silent: false });
        if (res?.ok) {
          if (ExtDash?.getSettings?.().gcalEnabled) {
            ExtDash.flushPendingQueue?.().catch(() => {});
          }
          hooks.showToast?.(`✅ 외부 앱 카드 ${res.cards?.length || 0}건 동기화 완료`);
        } else if (res?.skipped) {
          hooks.showToast?.('ℹ️ 설정에서 Supabase x-sync-token을 먼저 입력해 주세요.');
        } else {
          hooks.showToast?.(`⚠️ 동기화 실패: ${res?.error || '오류'}`);
        }
      });

      // Memo quick input draft restore & dirty indicator
      const memoInp = $('sb-today-memo-quick-input');
      if (memoInp && ExtDash) {
        const savedDraft = ExtDash.getMemoDraft();
        if (savedDraft && !memoInp.value) memoInp.value = savedDraft;
        memoInp.addEventListener('input', () => {
          ExtDash.saveMemoDraft(memoInp.value);
          const stBadge = $('sb-memo-save-state');
          if (stBadge) {
            const dirty = Boolean(memoInp.value.trim());
            stBadge.textContent = dirty ? '수정 중' : '저장됨';
            stBadge.classList.toggle('is-dirty', dirty);
          }
        });
      }
      canvas.querySelectorAll('[data-td-day]').forEach((btn) => {
        btn.addEventListener('click', (e) => {
          e.stopPropagation();
          const next = Number(btn.dataset.tdDay || 0) === 1 ? 1 : 0;
          if (todayTasksDayOffset !== next) {
            todayTasksDayOffset = next;
            renderAll();
          }
        });
      });
      canvas.querySelectorAll('[data-tm-day]').forEach((btn) => {
        btn.addEventListener('click', (e) => {
          e.stopPropagation();
          const next = Number(btn.dataset.tmDay || 0) === 1 ? 1 : 0;
          if (todayMemosDayOffset !== next) {
            todayMemosDayOffset = next;
            renderAll();
          }
        });
      });

      $('sb-top3-opts-btn')?.addEventListener('click', (e) => { e.stopPropagation(); showTop3OptsPop = !showTop3OptsPop; showTodayTaskOptsPop = false; showTodayProjFilterPop = false; renderAll(); });
      canvas.querySelectorAll('[data-top3-opt]').forEach((chk) => {
        chk.addEventListener('change', () => { top3MetaOpts[chk.dataset.top3Opt] = chk.checked; saveTop3MetaOpts(); renderAll(); });
      });
      $('sb-today-opts-btn')?.addEventListener('click', (e) => { e.stopPropagation(); showTodayTaskOptsPop = !showTodayTaskOptsPop; showTop3OptsPop = false; showTodayProjFilterPop = false; renderAll(); });
      canvas.querySelectorAll('[data-today-opt]').forEach((chk) => {
        chk.addEventListener('change', () => { todayTaskMetaOpts[chk.dataset.todayOpt] = chk.checked; saveTodayTaskMetaOpts(); renderAll(); });
      });

      // Bind Today Tasks & Today Memos hierarchical project grouping toggles
      $('sb-today-group-toggle-btn')?.addEventListener('click', (e) => {
        e.stopPropagation();
        todayProjGroupMode = !todayProjGroupMode;
        saveTodayProjGroupMode();
        renderAll();
      });
      $('sb-today-memo-group-toggle-btn')?.addEventListener('click', (e) => {
        e.stopPropagation();
        todayMemoGroupMode = !todayMemoGroupMode;
        saveTodayMemoGroupMode();
        renderAll();
      });

      // Bind Today Tasks hierarchical project filter popover & chips
      $('sb-today-proj-filter-btn')?.addEventListener('click', (e) => {
        e.stopPropagation();
        showTodayProjFilterPop = !showTodayProjFilterPop;
        showTodayTaskOptsPop = false;
        showTop3OptsPop = false;
        renderAll();
      });
      $('sb-today-proj-filter-pop')?.addEventListener('click', (e) => { e.stopPropagation(); });
      canvas.querySelectorAll('input[data-tpf-indet="1"]').forEach((chk) => { chk.indeterminate = true; });
      canvas.querySelectorAll('[data-tpf-toggle]').forEach((btn) => {
        btn.addEventListener('click', (e) => {
          e.stopPropagation();
          const pid = btn.dataset.tpfToggle;
          if (!pid) return;
          if (todayProjFilterCollapsed.has(pid)) todayProjFilterCollapsed.delete(pid);
          else todayProjFilterCollapsed.add(pid);
          todayProjFilterTopOnly = false;
          renderAll();
        });
      });
      canvas.querySelectorAll('[data-tpf-top-only]').forEach((btn) => {
        btn.addEventListener('click', (e) => {
          e.stopPropagation();
          todayProjFilterTopOnly = !todayProjFilterTopOnly;
          todayProjFilterCollapsed.clear();
          if (todayProjFilterTopOnly) {
            const tree = buildTodayProjTreeData(periodBuckets.todayDocs);
            tree.ordered.forEach(({ proj }) => {
              if ((tree.childrenMap.get(proj.id) || []).length > 0) todayProjFilterCollapsed.add(proj.id);
            });
          }
          renderAll();
        });
      });
      canvas.querySelectorAll('[data-tpf-reset]').forEach((btn) => {
        btn.addEventListener('click', (e) => {
          e.stopPropagation();
          todayProjFilterIds.clear();
          saveTodayProjFilterIds();
          renderAll();
        });
      });
      canvas.querySelectorAll('[data-tpf-remove-chip]').forEach((btn) => {
        btn.addEventListener('click', (e) => {
          e.stopPropagation();
          const pid = btn.dataset.tpfRemoveChip;
          if (pid) todayProjFilterIds.delete(pid);
          saveTodayProjFilterIds();
          renderAll();
        });
      });
      canvas.querySelectorAll('[data-tpf-color]').forEach((inp) => {
        inp.addEventListener('click', (e) => e.stopPropagation());
        inp.addEventListener('change', (e) => {
          e.stopPropagation();
          const pid = inp.dataset.tpfColor;
          const color = inp.value;
          if (!pid || !color) return;
          Store.updateParaEntity(pid, { color });
          hooks.saveAndRender();
          renderAll();
        });
      });
      canvas.querySelectorAll('[data-tpf-chk]').forEach((chk) => {
        chk.addEventListener('change', (e) => {
          e.stopPropagation();
          const pid = chk.dataset.tpfChk;
          const lv = Number(chk.dataset.tpfLevel || 0);
          if (!pid) return;
          if (pid === '__UNASSIGNED__') {
            if (chk.checked) todayProjFilterIds.add(pid);
            else todayProjFilterIds.delete(pid);
          } else if (lv === 1) {
            const tree = buildTodayProjTreeData(periodBuckets.todayDocs);
            const desc = tree.descendantsMap.get(pid) || [];
            if (chk.checked) {
              todayProjFilterIds.add(pid);
              desc.forEach((cid) => todayProjFilterIds.add(cid));
            } else {
              todayProjFilterIds.delete(pid);
              desc.forEach((cid) => todayProjFilterIds.delete(cid));
            }
          } else {
            if (chk.checked) todayProjFilterIds.add(pid);
            else todayProjFilterIds.delete(pid);
          }
          saveTodayProjFilterIds();
          renderAll();
        });
      });

      // Bind Inbox Display Options popover (Home)
      $('sb-inbox-opts-btn')?.addEventListener('click', (e) => {
        e.stopPropagation();
        showInboxOptsPop = !showInboxOptsPop;
        renderAll();
      });
      canvas.querySelectorAll('[data-inbox-opt]').forEach((chk) => {
        chk.addEventListener('change', () => {
          inboxMetaOpts[chk.dataset.inboxOpt] = chk.checked;
          saveInboxMetaOpts();
          renderAll();
        });
      });
      $('sb-today-pdf-btn')?.addEventListener('click', () => exportTodayBriefingPdf());
      $('sb-today-mail-btn')?.addEventListener('click', () => openTodayBriefingMailModal());
      attachProjectMentionAutocomplete($('sb-top3-quick-input'));
      attachProjectMentionAutocomplete($('sb-today-task-quick-input'));
      attachProjectMentionAutocomplete($('sb-today-memo-quick-input'));
      attachProjectMentionAutocomplete($('sb-qm-body'));

      $('sb-top3-quick-form')?.addEventListener('submit', (e) => {
        e.preventDefault();
        const inp = $('sb-top3-quick-input');
        const timeInp = $('sb-top3-quick-time');
        const title = String(inp?.value || '').trim();
        if (!title) return;
        if (getTodayCoreCards().length >= 3) {
          hooks.showToast('오늘의 핵심은 최대 3개까지만 등록할 수 있습니다.');
          return;
        }
        const coreTime = String(timeInp?.value || '').trim();
        if (inp) inp.value = '';
        if (timeInp) timeInp.value = '';
        captureQuickMemo({
          title,
          body: `# ${title}\n\n`,
          cardRole: 'T',
          isTodayCore: true,
          coreTime
        });
      });

      $('sb-today-task-quick-form')?.addEventListener('submit', (e) => {
        e.preventDefault();
        const inp = $('sb-today-task-quick-input');
        const timeInp = $('sb-today-task-quick-time');
        const title = String(inp?.value || '').trim();
        if (!title) return;
        const coreTime = String(timeInp?.value || '').trim();
        if (inp) inp.value = '';
        if (timeInp) timeInp.value = '';
        const targetYmd = shiftYmdByDays(hooks.getTodayYMD(), todayTasksDayOffset);
        captureQuickMemo({
          title,
          body: `# ${title}\n\n`,
          cardRole: 'T',
          isTodayCore: false,
          coreTime,
          startDate: targetYmd,
          endDate: targetYmd
        });
      });

      $('sb-today-memo-quick-form')?.addEventListener('submit', (e) => {
        e.preventDefault();
        const inp = $('sb-today-memo-quick-input');
        const title = String(inp?.value || '').trim();
        if (!title) return;
        if (inp) inp.value = '';
        global.BrainExternalAppSync?.saveMemoDraft?.('');
        const stBadge = $('sb-memo-save-state');
        if (stBadge) { stBadge.textContent = '저장됨'; stBadge.classList.remove('is-dirty'); }
        const targetYmd = shiftYmdByDays(hooks.getTodayYMD(), todayMemosDayOffset);
        const created = captureQuickMemo({
          title,
          body: `# ${title}\n\n`,
          cardRole: 'N',
          isTodayCore: false,
          startDate: targetYmd,
          endDate: targetYmd
        });
        if (created && todayMemosDayOffset === 1) {
          created.dailyDate = targetYmd;
          Store.touchNode(created);
          hooks.saveAndRender();
          renderAll();
        }
      });

      // Fill Quick Memo Composer
      $('sb-toggle-quick-memo')?.addEventListener('click', () => {
        showInlineComposer = !showInlineComposer;
        $('sb-inline-composer')?.classList.toggle('is-hidden', !showInlineComposer);
        if (showInlineComposer) $('sb-qm-body')?.focus();
      });
      // Home Inbox Direct Tabs
      canvas.querySelectorAll('[data-hitab]').forEach((btn) => {
        btn.addEventListener('click', () => {
          homeInboxTab = btn.dataset.hitab || 'all';
          renderAll();
        });
      });

      // Home Quick Memo Period Presets
      canvas.querySelectorAll('[data-qm-preset]').forEach((btn) => {
        btn.addEventListener('click', () => {
          const p = btn.dataset.qmPreset;
          if ($('sb-qm-role')) $('sb-qm-role').value = 'T';
          if (p === 'today') {
            if ($('sb-qm-start')) $('sb-qm-start').value = periodBuckets.todayYmd;
            if ($('sb-qm-end')) $('sb-qm-end').value = periodBuckets.todayYmd;
          } else if (p === 'tomorrow') {
            if ($('sb-qm-start')) $('sb-qm-start').value = periodBuckets.tomorrowYmd;
            if ($('sb-qm-end')) $('sb-qm-end').value = periodBuckets.tomorrowYmd;
          } else if (p === 'week') {
            if ($('sb-qm-start')) $('sb-qm-start').value = periodBuckets.todayYmd;
            if ($('sb-qm-end')) $('sb-qm-end').value = periodBuckets.weekEndYmd;
          }
        });
      });

      const doQuickSave = () => {
        const body = String($('sb-qm-body')?.value || '').trim();
        if (!body) return;
        showInlineComposer = false;
        const created = captureQuickMemo({
          title: '',
          body,
          cardRole: 'N',
          isQuickMemo: true,
          isTodayCore: false
        });
        if (created) {
          lastSavedQuickDocId = created.id;
          renderAll();
        }
      };
      $('sb-qm-save')?.addEventListener('click', doQuickSave);
      $('sb-qm-open-props')?.addEventListener('click', () => {
        const doc = lastSavedQuickDocId ? Store.findNodeAndParent(lastSavedQuickDocId)?.node : null;
        if (doc) openCardProps(doc);
      });
      $('sb-qm-dismiss-ps')?.addEventListener('click', () => {
        lastSavedQuickDocId = null;
        renderAll();
      });
      $('sb-qm-body')?.addEventListener('keydown', (e) => {
        if ((e.ctrlKey || e.metaKey) && e.key === 'Enter') {
          e.preventDefault();
          doQuickSave();
        }
      });

      // Fill Live Google Calendar Widget if placed on Dashboard
      const gcalWidgetHost = $('sb-home-gcal-widget');
      if (gcalWidgetHost) {
        getGoogleCalendar()?.renderDashboardCalendarWidget(gcalWidgetHost, {
          onOpenFullCalendar: () => {
            openGoogleCalendarWindow();
          }
        });
      }

      // Fill Naver Maps Today Route Widget (Hybrid A+B) — disabled in local mode
      const routeWidgetHost = $('sb-home-route-widget-host');
      if (!isLocalHostEnv() && routeWidgetHost && global.BrainRouteWidget?.renderRouteWidget) {
        global.BrainRouteWidget.renderRouteWidget(routeWidgetHost, {
          showToast: hooks.showToast,
          getOrCreateDailyMemoFolder: hooks.getOrCreateDailyMemoFolder,
          getUniqueNameInFolder: hooks.getUniqueNameInFolder,
          syncDocAfterSave: hooks.syncDocAfterSave,
          deleteCardNode,
          saveAndRender: () => {
            hooks.saveAndRender?.();
            renderAll();
          }
        });
      }

      // Fill Card Status Board Widget
      const statusBoardHost = $('sb-home-status-board-host');
      if (statusBoardHost) {
        renderStatusBoardView(statusBoardHost, { compact: true });
      }
      canvas.querySelector('[data-open-status-board]')?.addEventListener('click', () => {
        activeView = 'status-board';
        statusBoardSubTab = 'board';
        renderAll();
      });

      // Fill Routine Box Widget (Weekly Mon-Sun checkboxes)
      const routineWidgetHost = $('sb-home-routine-widget-host');
      if (routineWidgetHost) {
        renderRoutineBoxInto(routineWidgetHost, { compact: true });
      }

      // Fill Unified Hierarchical Gantt Chart Widget
      const ganttWidgetHost = $('sb-home-gantt-widget-host');
      if (ganttWidgetHost) {
        renderUnifiedGantt(ganttWidgetHost, { mode: 'dashboard' });
      }

      // Fill Wiki Cross-Reference Knowledge Graph Widget
      const wikiGraphHost = $('sb-home-wiki-graph-host');
      if (wikiGraphHost) {
        renderDashWikiGraphWidget(wikiGraphHost);
      }

      // Fill Project Relation & Procedure Graph Widget
      const projGraphHost = $('sb-home-proj-graph-host');
      if (projGraphHost) {
        renderDashProjectGraphWidget(projGraphHost, selectedProjGraphId);
        $('sb-proj-graph-select')?.addEventListener('change', (e) => {
          selectedProjGraphId = e.target.value || '';
          try { localStorage.setItem(PROJ_GRAPH_PID_KEY, selectedProjGraphId); } catch (_) {}
          renderDashProjectGraphWidget(projGraphHost, selectedProjGraphId);
        });
        $('sb-proj-graph-open-btn')?.addEventListener('click', () => {
          if (!selectedProjGraphId) return;
          selectedEntityId = selectedProjGraphId;
          activeView = 'project-detail';
          renderAll();
        });
      }

      // Bind Inbox Card -> Today's Core, Today's Tasks, & Today's Memos Drag-Drop Auto-Convert
      const bindCardDropZone = (zoneEl, targetMode) => {
        if (!zoneEl) return;
        zoneEl.addEventListener('dragover', (e) => {
          if (dragDashWidgetId) return;
          const hasDoc = Boolean(dragInboxDocId) || Array.from(e.dataTransfer?.types || []).includes('application/x-brain-doc-id');
          if (!hasDoc) return;
          e.preventDefault();
          e.stopPropagation();
          zoneEl.classList.add('is-card-drop-over');
        });
        zoneEl.addEventListener('dragleave', (e) => {
          if (!zoneEl.contains(e.relatedTarget)) zoneEl.classList.remove('is-card-drop-over');
        });
        zoneEl.addEventListener('drop', (e) => {
          if (dragDashWidgetId) return;
          const docId = dragInboxDocId || e.dataTransfer?.getData('application/x-brain-doc-id') || '';
          if (!docId) return;
          e.preventDefault();
          e.stopPropagation();
          zoneEl.classList.remove('is-card-drop-over');
          dragInboxDocId = null;
          const doc = Store.findNodeAndParent(docId)?.node;
          if (!doc) return;
          const todayYmd = hooks.getTodayYMD();
          const title = String(doc.name || '').replace(/\.md$/i, '');
          doc.isQuickMemo = false;

          if (targetMode === 'memo') {
            Store.setCardRole(doc, 'N');
            Store.setCardTodayCore(doc, false);
            Store.updateCardSchedule(doc, { startDate: todayYmd, endDate: todayYmd });
            Store.touchNode(doc);
            hooks.saveAndRender();
            renderAll();
            hooks.showToast(`📝 "${title}" → 오늘 메모(N)로 전환 + 오늘 날짜 지정되었습니다!`);
            return;
          }

          Store.setCardRole(doc, 'T');
          Store.updateCardSchedule(doc, { startDate: todayYmd, endDate: todayYmd });
          if (targetMode === 'core') {
            if (!doc.isTodayCore && getTodayCoreCards().length >= 3) {
              Store.touchNode(doc);
              hooks.saveAndRender();
              renderAll();
              hooks.showToast(`📌 "${title}" → 할일(T) 전환 + 오늘 날짜 지정됨 (오늘의 핵심은 최대 3개까지)`);
              return;
            }
            Store.setCardTodayCore(doc, true);
            Store.touchNode(doc);
            hooks.saveAndRender();
            renderAll();
            hooks.showToast(`⭐ "${title}" → 할일(T) 전환 + 오늘 날짜 + 오늘의 핵심 승격 완료!`);
          } else {
            Store.touchNode(doc);
            hooks.saveAndRender();
            renderAll();
            hooks.showToast(`📌 "${title}" → 할일(T) 전환 + 오늘 할일로 이동되었습니다!`);
          }
        });
      };
      bindCardDropZone($('sb-home-top3-list'), 'core');
      bindCardDropZone(canvas.querySelector('.sb-today-sub-sec'), 'task');
      bindCardDropZone(canvas.querySelector('.sb-today-memo-sec'), 'memo');

      // Fill Today/Tomorrow Memos List (오늘/내일 메모 — 오늘 할일과 동일한 카드·L1컬러·묶음 인터페이스 + 통합 우클릭 메뉴)
      const todayMemoListEl = $('sb-home-today-memos-list');
      if (todayMemoListEl) {
        const tmrYmdMemo = shiftYmdByDays(hooks.getTodayYMD(), 1);
        const allDocsMemo = Store.getAllDocs ? Store.getAllDocs() : [];
        const memos = todayMemosDayOffset === 1
          ? (global.BrainViewEngine?.getTodayMemoDocs ? global.BrainViewEngine.getTodayMemoDocs(allDocsMemo, tmrYmdMemo) : [])
          : (periodBuckets.todayMemoDocs || []);
        if (memos.length === 0) {
          todayMemoListEl.innerHTML = `<div class="sb-empty-line sb-today-memo-empty"><span>${todayMemosDayOffset === 1 ? '내일 메모가 없습니다 · 아래에서 바로 입력하거나 오늘 메모에서 [내일→]로 이동하세요' : '오늘 메모가 없습니다 · 미분류함에서 카드를 드래그하거나 아래에서 바로 입력하세요'}</span></div>`;
        } else {
          const activeProjs = getActiveProjects();
          const renderOneMemoRow = (doc, l1Meta = null, { grouped = false } = {}) => {
            const title = String(doc.name || '').replace(/\.md$/i, '');
            const rels = Store.getRelationsForNode(doc.id);
            const proj = (rels.projects || []).find((x) => x.node?.type === 'para-entity')?.node || null;
            const res = (rels.resources || []).find((x) => x.node?.type === 'para-entity')?.node || null;
            const pills = [];
            if (!grouped && proj) pills.push(`<span class="sb-inbox-proj-pill">${esc(Store.getParaCode(proj))} ${esc(proj.name)}</span>`);
            if (res) pills.push(`<span class="sb-inbox-proj-pill" style="background:rgba(16,185,129,0.14); color:#047857;">📚 ${esc(res.name)}</span>`);
            const rawSnippet = String(doc.summary || '')
              .replace(/<!--[\s\S]*?-->/g, '')
              .replace(/^#+\s*[^\n]*\n?/, '')
              .replace(/^##\s*[📅✅]\s*Google\s+(?:Calendar|Tasks)\s+상세\s*내역\s*$/gm, '')
              .replace(/^#+\s*/gm, '')
              .replace(/\s+/g, ' ')
              .trim();
            const snippet = (rawSnippet && rawSnippet !== title) ? rawSnippet.slice(0, 56) : '';
            if (snippet) pills.push(`<span class="sb-inbox-snip-inline">${esc(snippet)}</span>`);
            const metaHtml = pills.length ? `<div class="sb-inbox-gtd-meta">${pills.join('')}</div>` : '';
            const isCompact = !metaHtml;
            const rowStyle = l1Meta?.l1Color
              ? ` style="--l1-color:${esc(l1Meta.l1Color)}; border-left:${grouped ? '3px' : '4px'} solid ${esc(l1Meta.l1Color)}; background:color-mix(in srgb, ${esc(l1Meta.l1Color)} ${grouped ? '5%' : '7%'}, var(--bg-surface, transparent));"`
              : '';
            return `
              <div class="sb-today-sub-row sb-today-memo-item${isCompact ? ' is-compact-row' : ''}${l1Meta ? ' has-l1-color' : ''}"${rowStyle} draggable="true" data-doc-id="${esc(doc.id)}" data-memo-doc-id="${esc(doc.id)}" title="${l1Meta ? `[L1: ${esc(l1Meta.l1Name)}] ` : ''}클릭: 문서 열기 · 우클릭: 속성/분류">
                <div class="sb-today-sub-headrow">
                  <span class="sb-role-pill-xs is-role-n">메모</span>
                  <div class="sb-today-sub-main" data-memo-open-props="1">
                    <div class="sb-today-sub-top">
                      ${(!grouped && l1Meta?.l1Color) ? `<span class="sb-today-l1-dot" style="background:${esc(l1Meta.l1Color)};" title="L1: ${esc(l1Meta.l1Name)}"></span>` : ''}
                      <span class="sb-today-sub-title">${esc(title)}</span>
                    </div>
                    ${metaHtml}
                  </div>
                  <button type="button" class="sb-move-day-btn" data-memo-move-day="1" title="${todayMemosDayOffset === 1 ? '오늘 메모로 이동' : '내일 메모로 이동'}">${todayMemosDayOffset === 1 ? '←오늘' : '내일→'}</button>
                  <button type="button" class="sb-mini-icon-act" data-memo-open-doc="1" title="문서 바로 열기">↗</button>
                </div>
              </div>
            `;
          };

          if (todayMemoGroupMode && global.BrainViewEngine?.buildTodayTasksProjectTree) {
            const tree = global.BrainViewEngine.buildTodayTasksProjectTree(memos, activeProjs);
            const renderMemoGroupNode = (node) => {
              const isCollapsed = todayMemoGroupCollapsed.has(node.id);
              const lv = Math.min(node.level, 3);
              const l1Color = node.l1Color || '#4f46e5';
              const headStyle = lv === 1
                ? ` style="border-left:4px solid ${esc(l1Color)}; background:color-mix(in srgb, ${esc(l1Color)} 11%, var(--bg-surface, transparent));"`
                : ` style="border-left:3px solid ${esc(l1Color)}88; background:color-mix(in srgb, ${esc(l1Color)} 5%, var(--bg-surface, transparent));"`;
              const bodyStyle = lv >= 1 ? ` style="border-left:2px solid ${esc(l1Color)}33;"` : '';
              return `
                <div class="sb-tg-node sb-tg-lv${lv}${isCollapsed ? ' is-collapsed' : ''}">
                  <div class="sb-tg-head"${headStyle} data-tm-fold="${esc(node.id)}" title="${isCollapsed ? '클릭하여 펼치기' : '클릭하여 접기'}">
                    <button type="button" class="sb-tg-exp-btn" data-tm-fold="${esc(node.id)}" aria-label="${isCollapsed ? '펼치기' : '접기'}">${isCollapsed ? '+' : '−'}</button>
                    <span class="sb-tg-lv-pill" style="background:${esc(l1Color)}22; color:${esc(l1Color)};">L${node.level}</span>
                    <span class="sb-tg-name">${esc(node.proj.name)}</span>
                    <span class="sb-tg-cnt">${node.totalCount}건</span>
                  </div>
                  ${!isCollapsed ? `
                    <div class="sb-tg-body"${bodyStyle}>
                      ${(node.directDocs || []).map((d) => renderOneMemoRow(d, tree.l1MetaByDocId.get(d.id) || null, { grouped: true })).join('')}
                      ${(node.children || []).map(renderMemoGroupNode).join('')}
                    </div>
                  ` : ''}
                </div>
              `;
            };
            const unassCollapsed = todayMemoGroupCollapsed.has('__UNASSIGNED_MEMO__');
            const unassHtml = tree.unassignedDocs.length > 0 ? `
              <div class="sb-tg-node sb-tg-lv1 sb-tg-unassigned${unassCollapsed ? ' is-collapsed' : ''}">
                <div class="sb-tg-head" data-tm-fold="__UNASSIGNED_MEMO__" title="${unassCollapsed ? '클릭하여 펼치기' : '클릭하여 접기'}">
                  <button type="button" class="sb-tg-exp-btn" data-tm-fold="__UNASSIGNED_MEMO__" aria-label="${unassCollapsed ? '펼치기' : '접기'}">${unassCollapsed ? '+' : '−'}</button>
                  <span class="sb-tg-lv-pill" style="background:rgba(148,163,184,0.18); color:var(--text-muted);">미지정</span>
                  <span class="sb-tg-name">프로젝트 미지정</span>
                  <span class="sb-tg-cnt">${tree.unassignedDocs.length}건</span>
                </div>
                ${!unassCollapsed ? `
                  <div class="sb-tg-body">
                    ${tree.unassignedDocs.map((d) => renderOneMemoRow(d, null, { grouped: true })).join('')}
                  </div>
                ` : ''}
              </div>
            ` : '';
            todayMemoListEl.innerHTML = `<div class="sb-tg-tree">${tree.roots.map(renderMemoGroupNode).join('')}${unassHtml}</div>`;
            todayMemoListEl.querySelectorAll('.sb-tg-head[data-tm-fold]').forEach((headEl) => {
              headEl.addEventListener('click', (e) => {
                e.stopPropagation();
                const gid = headEl.dataset.tmFold;
                if (!gid) return;
                if (todayMemoGroupCollapsed.has(gid)) todayMemoGroupCollapsed.delete(gid);
                else todayMemoGroupCollapsed.add(gid);
                saveTodayMemoGroupCollapsed();
                renderAll();
              });
            });
          } else {
            const sortedInfo = global.BrainViewEngine?.sortTodayDocsByL1
              ? global.BrainViewEngine.sortTodayDocsByL1(memos, activeProjs)
              : { sortedDocs: memos, l1MetaByDocId: new Map() };
            todayMemoListEl.innerHTML = sortedInfo.sortedDocs
              .map((doc) => renderOneMemoRow(doc, sortedInfo.l1MetaByDocId.get(doc.id) || null, { grouped: false }))
              .join('');
          }

          todayMemoListEl.querySelectorAll('[data-memo-doc-id]').forEach((row) => {
            const doc = Store.findNodeAndParent(row.dataset.memoDocId)?.node;
            if (!doc) return;
            row.addEventListener('dragstart', (e) => {
              e.stopPropagation();
              dragInboxDocId = doc.id;
              row.classList.add('is-dragging');
              e.dataTransfer.effectAllowed = 'move';
              try {
                e.dataTransfer.setData('application/x-brain-doc-id', doc.id);
                e.dataTransfer.setData('text/plain', doc.id);
              } catch (_) {}
            });
            row.addEventListener('dragend', () => {
              row.classList.remove('is-dragging');
              setTimeout(() => { dragInboxDocId = null; }, 50);
            });
            row.querySelector('[data-memo-move-day]')?.addEventListener('click', (e) => {
              e.stopPropagation();
              moveCardBetweenTodayTomorrow(doc, todayMemosDayOffset === 1 ? 0 : 1, { isMemo: true });
            });
            row.querySelector('[data-memo-open-doc]')?.addEventListener('click', (e) => {
              e.stopPropagation();
              hooks.openNode(doc);
            });
            row.addEventListener('click', () => hooks.launchItemDirectly(doc));
            row.addEventListener('dblclick', () => hooks.openNode(doc));
          });
        }
      }

      // Fill Inbox Preview List (filtered by active Home Inbox Tab)
      renderInboxPreviewInto($('sb-home-inbox-list'), inbox, periodBuckets);

      // Fill Recent Materials
      renderRecentDocsInto($('sb-home-recent-grid'), recentDocs);

      // Bind & render live Reverse-Time Traffic Light & Outing Checklist
      bindLifeTrafficControls();
      refreshTrafficLightVisuals();
    }

    // ---- Unified Hierarchical Gantt Chart (Dashboard · Master Gantt · Project Detail) ----
    const ganttPickerCollapsed = new Set();

    function renderUnifiedGantt(container, opts = {}) {
      if (!container) return;
      const mode = opts.mode || 'dashboard'; // 'dashboard' | 'master' | 'project'
      const fixedProjectId = String(opts.fixedProjectId || '').trim();
      const customTitle = opts.title || (mode === 'project' ? '프로젝트 계층 간트차트 · 마일스톤 · 다음행동' : '계층 간트차트 · 마일스톤 · 다음행동');
      const allActiveProjs = getActiveProjects();
      const projMap = new Map(allActiveProjs.map((p) => [p.id, p]));

      // Fixed project might be archived/done; ensure it's in projMap if mode === 'project'
      if (fixedProjectId && !projMap.has(fixedProjectId)) {
        const fixedEnt = Store.findParaEntity(fixedProjectId);
        if (fixedEnt) projMap.set(fixedEnt.id, fixedEnt);
      }

      const sortProjs = (list) => [...list].sort((a, b) => {
        const oa = Number(a.ganttOrder || 0);
        const ob = Number(b.ganttOrder || 0);
        if (oa !== ob) return oa - ob;
        return String(a.name || '').localeCompare(String(b.name || ''), 'ko');
      });

      const subProjsByParent = new Map();
      const rootProjs = [];
      sortProjs(Array.from(projMap.values())).forEach((p) => {
        if (p.parentProjectId && projMap.has(p.parentProjectId) && p.parentProjectId !== p.id) {
          if (!subProjsByParent.has(p.parentProjectId)) subProjsByParent.set(p.parentProjectId, []);
          subProjsByParent.get(p.parentProjectId).push(p);
        } else {
          rootProjs.push(p);
        }
      });

      // Build hierarchical project list for the structured Project Filter Picker (Lv.1 -> Lv.2 -> Lv.3 ...)
      const pickerItems = [];
      const buildPickerTree = (proj, depth, isLast, visited = new Set()) => {
        if (!proj || visited.has(proj.id)) return;
        visited.add(proj.id);
        const children = subProjsByParent.get(proj.id) || [];
        pickerItems.push({
          proj,
          depth,
          isLast,
          level: depth + 1,
          hasChildren: children.length > 0,
          childCount: children.length
        });
        if (children.length > 0 && !ganttPickerCollapsed.has(proj.id)) {
          children.forEach((ch, idx) => buildPickerTree(ch, depth + 1, idx === children.length - 1, visited));
        }
      };

      const pickerRoots = fixedProjectId && projMap.has(fixedProjectId)
        ? [projMap.get(fixedProjectId)]
        : rootProjs;
      pickerRoots.forEach((rp, idx) => buildPickerTree(rp, 0, idx === pickerRoots.length - 1));

      // Local selection for 'project' mode vs shared persisted selection for 'dashboard'/'master'
      let activeSelectedIds = [];
      if (mode === 'project') {
        if (!Array.isArray(container._localGanttProjIds)) container._localGanttProjIds = [];
        container._localGanttProjIds = container._localGanttProjIds.filter((id) => projMap.has(id));
        activeSelectedIds = container._localGanttProjIds;
      } else {
        ganttSelectedProjIds = ganttSelectedProjIds.filter((id) => projMap.has(id));
        activeSelectedIds = ganttSelectedProjIds;
      }

      const setSelectedIds = (nextIds) => {
        const clean = Array.from(new Set((nextIds || []).filter((id) => projMap.has(id))));
        if (mode === 'project') {
          container._localGanttProjIds = clean;
        } else {
          ganttSelectedProjIds = clean;
          saveGanttSelectedProjIds();
        }
      };

      const pickerLabel = (() => {
        if (activeSelectedIds.length === 0) {
          return fixedProjectId && projMap.has(fixedProjectId)
            ? `📁 ${projMap.get(fixedProjectId).name} (전체)`
            : '📁 전체 프로젝트';
        }
        if (activeSelectedIds.length === 1) {
          const p = projMap.get(activeSelectedIds[0]);
          return `📁 ${p ? p.name : '선택됨'}`;
        }
        const first = projMap.get(activeSelectedIds[0]);
        return `📁 ${first ? first.name : '프로젝트'} 외 ${activeSelectedIds.length - 1}개`;
      })();

      const showPicker = mode !== 'project' || pickerItems.length > 1;
      const isPickerOpen = Boolean(container._ganttPickerOpen);

      const todayStr = hooks.getTodayYMD();
      const parseYmd = (s) => {
        if (!s || !/^\d{4}-\d{2}-\d{2}$/.test(s)) return null;
        const [y, m, d] = s.split('-').map(Number);
        return Date.UTC(y, m - 1, d);
      };
      const fmtUtcYmd = (ms) => {
        const dt = new Date(ms);
        return `${dt.getUTCFullYear()}-${String(dt.getUTCMonth() + 1).padStart(2, '0')}-${String(dt.getUTCDate()).padStart(2, '0')}`;
      };
      const todayMs = parseYmd(todayStr) || Date.now();
      const DAY_MS = 86400000;
      const activeUnit = ['day', '3day', 'week', 'month', 'quarter'].includes(ganttColCfg.unit) ? ganttColCfg.unit : 'day';
      const showDone = Boolean(ganttColCfg.showDone);
      const isMoreOpen = Boolean(container._ganttMoreOpen);
      const getUnitDefaultRange = (unit) => {
        const nowD = new Date(todayMs);
        const y = nowD.getUTCFullYear();
        const m = nowD.getUTCMonth();
        if (unit === 'day') {
          // 이번 주 월요일 ~ 다음 주 일요일 (14일)
          const dow = nowD.getUTCDay();
          const monOffset = dow === 0 ? -6 : (1 - dow);
          const weekMonMs = todayMs + monOffset * DAY_MS;
          return { start: fmtUtcYmd(weekMonMs), end: fmtUtcYmd(weekMonMs + 13 * DAY_MS) };
        }
        if (unit === 'week') {
          return { start: fmtUtcYmd(todayMs - 7 * DAY_MS), end: fmtUtcYmd(todayMs + 48 * DAY_MS) };
        }
        if (unit === 'month') {
          const s = Date.UTC(y, m - 1, 1);
          const e = Date.UTC(y, m + 5, 0);
          return { start: fmtUtcYmd(s), end: fmtUtcYmd(e) };
        }
        if (unit === 'quarter') {
          const s = Date.UTC(y, 0, 1);
          const e = Date.UTC(y, 12, 0);
          return { start: fmtUtcYmd(s), end: fmtUtcYmd(e) };
        }
        // '3day'
        return { start: fmtUtcYmd(todayMs - 7 * DAY_MS), end: fmtUtcYmd(todayMs + 22 * DAY_MS) };
      };
      const unitDef = getUnitDefaultRange(activeUnit);
      let activeStartYmd = ganttColCfg.startDate || unitDef.start;
      let activeEndYmd = ganttColCfg.endDate || unitDef.end;
      if (parseYmd(activeEndYmd) < parseYmd(activeStartYmd)) {
        activeEndYmd = fmtUtcYmd(parseYmd(activeStartYmd) + 13 * DAY_MS);
      }
      const minCutoffMs = parseYmd(activeStartYmd);
      const maxCutoffMs = parseYmd(activeEndYmd);
      const isDefaultTwoWeeks = activeUnit === 'day' && !ganttColCfg.startDate && !ganttColCfg.endDate;

      const toolbarHtml = `
        <div class="sb-card-head sb-gantt-unified-head sb-gantt-slim-bar" style="margin-bottom:8px; flex-wrap:wrap; gap:8px;">
          <div class="sb-gantt-slim-left">
            ${opts.hideHeaderTitle ? '' : `
              <div class="sb-card-title-wrap" style="margin-right:6px;">
                <span class="sb-card-ico">📊</span>
                <h2 class="sb-card-title">${esc(customTitle)}</h2>
              </div>
            `}
            <span class="sb-gantt-slim-lbl">표시 기간</span>
            <button type="button" class="sb-gantt-preset-pill${isDefaultTwoWeeks ? ' is-active' : ''}" data-gantt-date-reset title="이번 주 + 다음 주(14일) 일 단위로 초기화">이번 주 + 다음 주</button>
            <div class="sb-gantt-date-range" title="간트차트 표시 기간 직접 지정">
              <input type="date" class="sb-select-sm sb-gantt-date-inp" data-gantt-start-inp value="${esc(activeStartYmd)}">
              <span class="sb-gantt-date-tilde">~</span>
              <input type="date" class="sb-select-sm sb-gantt-date-inp" data-gantt-end-inp value="${esc(activeEndYmd)}">
            </div>
          </div>
          <div class="sb-card-head-actions sb-gantt-slim-right" style="gap:8px; flex-wrap:wrap;">
            ${showPicker ? `
              <div class="sb-gantt-proj-picker" data-gantt-picker-wrap>
                <button type="button" class="sb-select-sm sb-gantt-picker-btn${activeSelectedIds.length > 0 ? ' is-filtered' : ''}" data-gantt-picker-toggle title="표시할 프로젝트를 체크로 선택/해제">
                  <span class="sb-gantt-picker-lbl">${esc(pickerLabel)}</span>
                  <span class="sb-gantt-picker-caret">▾</span>
                </button>
                ${isPickerOpen ? `
                  <div class="sb-gantt-proj-menu" data-gantt-picker-menu>
                    <div class="sb-gantt-proj-menu-head">
                      <span>프로젝트 표시 선택</span>
                      <div class="sb-gantt-proj-menu-acts">
                        <button type="button" class="sb-gantt-mini-btn" data-gantt-pick-all>전체 선택</button>
                      </div>
                    </div>
                    <div class="sb-gantt-proj-menu-list">
                      ${pickerItems.length === 0 ? `<div class="sb-muted-sm" style="padding:10px;">표시할 프로젝트가 없습니다.</div>` : pickerItems.map((it) => {
                        const checked = activeSelectedIds.length === 0 || activeSelectedIds.includes(it.proj.id);
                        const pCollapsed = ganttPickerCollapsed.has(it.proj.id);
                        const indentPx = it.depth * 16;
                        return `
                          <div class="sb-gantt-pick-row${checked ? ' is-selected' : ''}" style="padding-left:${indentPx + 6}px;">
                            ${it.hasChildren
                              ? `<button type="button" class="sb-gantt-pick-exp" data-gantt-pick-exp="${esc(it.proj.id)}">${pCollapsed ? '+' : '−'}</button>`
                              : `<span class="sb-gantt-pick-exp-sp">${it.depth > 0 ? (it.isLast ? '└' : '├') : ''}</span>`}
                            <input type="checkbox" class="sb-gantt-pick-chk" data-gantt-pick-chk="${esc(it.proj.id)}"${checked ? ' checked' : ''} title="체크로 표시/해제">
                            <button type="button" class="sb-gantt-pick-name" data-gantt-pick-only="${esc(it.proj.id)}" title="클릭하면 이 프로젝트만 단독 보기">
                              <span class="sb-gantt-lv-pill is-lv-${Math.min(4, it.level)}">Lv.${it.level}</span>
                              <span class="sb-gantt-pick-title">${esc(it.proj.name)}</span>
                              ${it.hasChildren ? `<span class="sb-gantt-pick-cnt">(${it.childCount})</span>` : ''}
                            </button>
                          </div>
                        `;
                      }).join('')}
                    </div>
                    <div class="sb-gantt-proj-menu-foot">
                      <span>체크박스: 프로젝트 표시/해제 · 이름 클릭: 단독 보기</span>
                    </div>
                  </div>
                ` : ''}
              </div>
            ` : ''}
            <label class="sb-gantt-done-toggle" title="완료된 카드도 간트에 표시">
              <input type="checkbox" data-gantt-toggle-done${showDone ? ' checked' : ''}>
              <span>완료 보기</span>
            </label>
            <button type="button" class="sb-select-sm sb-gantt-act-btn" data-gantt-print-pdf title="간트차트를 PDF로 출력/저장">🖨️ PDF 출력</button>
            <div class="sb-gantt-more-wrap" data-gantt-more-wrap>
              <button type="button" class="sb-select-sm sb-gantt-act-btn${isMoreOpen ? ' is-active' : ''}" data-gantt-more-toggle title="행 높이, 단위, 다음행동 칸, 새 창 등 추가 설정">⋯ 더보기</button>
              ${isMoreOpen ? `
                <div class="sb-gantt-more-menu" data-gantt-more-menu>
                  <div class="sb-gantt-more-row">
                    <span class="sb-gantt-more-lbl">칸 단위</span>
                    <div class="sb-gantt-unit-group" role="group">
                      ${[
                        { k: 'day', l: '일' },
                        { k: '3day', l: '3일' },
                        { k: 'week', l: '주' },
                        { k: 'month', l: '달' },
                        { k: 'quarter', l: '분기' }
                      ].map((u) => `<button type="button" class="sb-gantt-unit-btn${activeUnit === u.k ? ' is-active' : ''}" data-gantt-unit="${u.k}">${u.l}</button>`).join('')}
                    </div>
                  </div>
                  <div class="sb-gantt-more-row">
                    <span class="sb-gantt-more-lbl">펼침 깊이</span>
                    <select class="sb-select-sm" data-gantt-level-sel>
                      <option value="1"${ganttWidgetMaxLevel === 1 ? ' selected' : ''}>Lv.1 까지</option>
                      <option value="2"${ganttWidgetMaxLevel === 2 ? ' selected' : ''}>Lv.2 까지 (기본)</option>
                      <option value="3"${ganttWidgetMaxLevel === 3 ? ' selected' : ''}>Lv.3 까지</option>
                      <option value="4"${ganttWidgetMaxLevel === 4 ? ' selected' : ''}>Lv.4 까지</option>
                      <option value="99"${ganttWidgetMaxLevel >= 99 ? ' selected' : ''}>전체 레벨</option>
                    </select>
                  </div>
                  <div class="sb-gantt-more-row">
                    <span class="sb-gantt-more-lbl">행 높이 (${ganttColCfg.rowH || 36}px)</span>
                    <input type="range" data-gantt-rowh-range min="28" max="100" step="2" value="${ganttColCfg.rowH || 36}" style="width:120px;">
                  </div>
                  <div class="sb-gantt-more-acts">
                    <button type="button" class="sb-select-sm sb-gantt-act-btn" data-gantt-expand-all>⊕ 모두 펼치기</button>
                    <button type="button" class="sb-select-sm sb-gantt-act-btn" data-gantt-collapse-all>⊖ 모두 접기</button>
                    <button type="button" class="sb-select-sm sb-gantt-act-btn${!ganttColCfg.hideNa ? ' is-active' : ''}" data-gantt-toggle-na>${ganttColCfg.hideNa ? '👁 다음행동 칸 보기' : '🙈 다음행동 칸 숨김'}</button>
                    ${opts.inWindow ? '' : `<button type="button" class="sb-select-sm sb-gantt-act-btn sb-gantt-fs-btn" data-gantt-open-win>🪟 새 창</button>`}
                  </div>
                </div>
              ` : ''}
            </div>
          </div>
        </div>
      `;

      if (projMap.size === 0) {
        container.innerHTML = `${toolbarHtml}<div class="sb-empty-line"><span>진행 중인 프로젝트가 없습니다.</span></div>`;
        return;
      }

      const maxLevel = ganttWidgetMaxLevel;

      const rows = [];
      const seenDocIds = new Set();
      const allCollapsibleIds = [];

      const getProjectOpenDocs = (projId) => {
        const rels = Store.getRelationsForNode(projId);
        return (rels.projects || [])
          .map((x) => x.node)
          .filter((n) => {
            if (!n || n.type !== 'doc' || !hooks.isItemVisible(n)) return false;
            if (!['T', 'M'].includes(Store.getCardRole(n))) return false;
            if (!showDone && n.completed) return false;
            // 프로젝트로 승격된 할일은 프로젝트 행과 중복 분리되지 않도록 할일 행에서 제외
            if (n.promotedProjectId && projMap.has(n.promotedProjectId)) return false;
            return true;
          });
      };

      const getProjectNextAction = (projId) => {
        const docs = getProjectOpenDocs(projId).filter((d) => !d.completed);
        for (const d of docs) {
          const na = getPrimaryNextAction(d);
          if (na) return na;
        }
        return docs[0] ? String(docs[0].name || '').replace(/\.md$/i, '') : '';
      };

      const orderByProcessChain = (list) => {
        if (!Array.isArray(list) || list.length <= 1) return list || [];
        const base = [...list].sort((a, b) => {
          const sa = parseYmd(a.startDate || a.endDate || '') || Number.MAX_SAFE_INTEGER;
          const sb = parseYmd(b.startDate || b.endDate || '') || Number.MAX_SAFE_INTEGER;
          if (sa !== sb) return sa - sb;
          return String(a.name || '').localeCompare(String(b.name || ''), 'ko');
        });
        const byId = new Map(base.map((d) => [d.id, d]));
        const nextMap = new Map();
        const prevMap = new Map();
        base.forEach((d) => {
          if (d.nextStepId && byId.has(d.nextStepId) && d.nextStepId !== d.id) {
            if (!nextMap.has(d.id)) nextMap.set(d.id, d.nextStepId);
            if (!prevMap.has(d.nextStepId)) prevMap.set(d.nextStepId, d.id);
          }
          if (d.prevStepId && byId.has(d.prevStepId) && d.prevStepId !== d.id) {
            if (!prevMap.has(d.id)) prevMap.set(d.id, d.prevStepId);
            if (!nextMap.has(d.prevStepId)) nextMap.set(d.prevStepId, d.id);
          }
        });
        const placed = new Set();
        const out = [];
        for (const item of base) {
          if (placed.has(item.id)) continue;
          let head = item.id;
          const backGuard = new Set([head]);
          while (prevMap.has(head)) {
            const pId = prevMap.get(head);
            if (!pId || placed.has(pId) || backGuard.has(pId)) break;
            backGuard.add(pId);
            head = pId;
          }
          let cur = head;
          while (cur && byId.has(cur) && !placed.has(cur)) {
            placed.add(cur);
            out.push(byId.get(cur));
            cur = nextMap.get(cur) || '';
          }
        }
        return out;
      };

      const orderProjectsByProcessChain = (list) => {
        if (!Array.isArray(list) || list.length <= 1) return list || [];
        const byId = new Map(list.map((p) => [p.id, p]));
        const nextMap = new Map();
        const prevMap = new Map();
        list.forEach((p) => {
          if (p.nextProjectId && byId.has(p.nextProjectId) && p.nextProjectId !== p.id) {
            if (!nextMap.has(p.id)) nextMap.set(p.id, p.nextProjectId);
            if (!prevMap.has(p.nextProjectId)) prevMap.set(p.nextProjectId, p.id);
          }
          if (p.prevProjectId && byId.has(p.prevProjectId) && p.prevProjectId !== p.id) {
            if (!prevMap.has(p.id)) prevMap.set(p.id, p.prevProjectId);
            if (!nextMap.has(p.prevProjectId)) nextMap.set(p.prevProjectId, p.id);
          }
        });
        if (nextMap.size === 0) return list;
        const placed = new Set();
        const out = [];
        for (const item of list) {
          if (placed.has(item.id)) continue;
          let head = item.id;
          const backGuard = new Set([head]);
          while (prevMap.has(head)) {
            const pId = prevMap.get(head);
            if (!pId || placed.has(pId) || backGuard.has(pId)) break;
            backGuard.add(pId);
            head = pId;
          }
          let cur = head;
          while (cur && byId.has(cur) && !placed.has(cur)) {
            placed.add(cur);
            out.push(byId.get(cur));
            cur = nextMap.get(cur) || '';
          }
        }
        return out;
      };

      const walkDoc = (doc, level) => {
        if (level > maxLevel || seenDocIds.has(doc.id)) return;
        if (!showDone && doc.completed) return;
        const sMs = parseYmd(doc.startDate || doc.endDate || '');
        const eMs = parseYmd(doc.endDate || doc.startDate || '');
        // 표시 기간 이전 종료 일정은 간트차트에서 제외
        if (eMs && eMs < minCutoffMs) return;
        seenDocIds.add(doc.id);
        const role = Store.getCardRole(doc);
        const isMilestone = role === 'M';
        const docStatus = Store.getDocStatus ? Store.getDocStatus(doc) : (doc.completed ? 'done' : 'todo');
        const subs = level < maxLevel
          ? orderByProcessChain(Store.getSubCards(doc.id, hooks.isItemVisible).filter((c) => {
              if (!['T', 'M'].includes(Store.getCardRole(c))) return false;
              if (!showDone && c.completed) return false;
              if (c.promotedProjectId && projMap.has(c.promotedProjectId)) return false;
              const ce = parseYmd(c.endDate || c.startDate || '');
              return !(ce && ce < minCutoffMs);
            }))
          : [];
        const hasChildren = subs.length > 0;
        const isCollapsed = hasChildren && ganttCollapsedIds.has(doc.id);
        if (hasChildren) allCollapsibleIds.push(doc.id);

        rows.push({
          kind: isMilestone ? 'milestone' : 'task',
          id: doc.id,
          level,
          title: String(doc.name || '').replace(/\.md$/i, ''),
          nextAction: getPrimaryNextAction(doc),
          startMs: sMs,
          endMs: eMs,
          startStr: doc.startDate || doc.endDate || '',
          endStr: doc.endDate || doc.startDate || '',
          completed: Boolean(doc.completed),
          docStatus,
          blockedReason: String(doc.blockedReason || '').trim(),
          hasChildren,
          isCollapsed,
          childCount: subs.length,
          doc
        });
        if (hasChildren && !isCollapsed) {
          subs.forEach((sub) => walkDoc(sub, level + 1));
        }
      };

      const seenProjIds = new Set();
      const walkProj = (proj, level, visitedP = seenProjIds) => {
        if (!proj || level > maxLevel || visitedP.has(proj.id)) return;
        visitedP.add(proj.id);
        const pDocs = getProjectOpenDocs(proj.id).filter((d) => {
          const de = parseYmd(d.endDate || d.startDate || '');
          return !(de && de < minCutoffMs);
        });
        const childSubProjs = orderProjectsByProcessChain((subProjsByParent.get(proj.id) || []).filter((sp) => !visitedP.has(sp.id)));
        // 하위 프로젝트에 이미 소속된 할일은 상위 프로젝트 행과 이중 분리되지 않도록 하위 프로젝트 아래에만 표시
        const subProjDocIdSet = new Set();
        childSubProjs.forEach((sp) => {
          getProjectOpenDocs(sp.id).forEach((sd) => subProjDocIdSet.add(sd.id));
        });
        const directPDocs = pDocs.filter((d) => !subProjDocIdSet.has(d.id));
        const pDocIdSet = new Set(directPDocs.map((d) => d.id));
        const rootDocs = orderByProcessChain(directPDocs.filter((d) => !d.parentCardId || !pDocIdSet.has(d.parentCardId)));
        const directChildCount = rootDocs.length + childSubProjs.length;
        const hasChildren = level < maxLevel && directChildCount > 0;
        const isCollapsed = hasChildren && ganttCollapsedIds.has(proj.id);
        if (hasChildren) allCollapsibleIds.push(proj.id);

        // 같은 일이 프로젝트 행 레인과 자식 행에 두 번 그려지는 중복 제거:
        // 프로젝트가 접혀 있거나 최대 레벨이라 자식 행이 보이지 않을 때만 프로젝트 행에 세그먼트 표시
        const showSegmentsOnProjRow = isCollapsed || !hasChildren || level >= maxLevel;
        const activeSegments = showSegmentsOnProjRow
          ? pDocs
              .filter((d) => Store.getCardRole(d) === 'T' && (d.startDate || d.endDate))
              .map((d) => {
                const s = parseYmd(d.startDate || d.endDate);
                const e = parseYmd(d.endDate || d.startDate);
                const tTitle = String(d.name || '').replace(/\.md$/i, '');
                return {
                  id: d.id,
                  label: tTitle,
                  fullTitle: tTitle,
                  startMs: s,
                  endMs: Math.max(s, e),
                  completed: Boolean(d.completed),
                  docStatus: Store.getDocStatus ? Store.getDocStatus(d) : (d.completed ? 'done' : 'todo'),
                  blockedReason: String(d.blockedReason || '').trim(),
                  doc: d
                };
              })
              .filter((seg) => seg.endMs >= minCutoffMs)
              .sort((a, b) => a.startMs - b.startMs)
          : [];

        const rawProjS = parseYmd(proj.startDate || '') || (activeSegments[0]?.startMs) || null;
        const rawProjE = parseYmd(proj.dueDate || '') || (activeSegments.length ? Math.max(...activeSegments.map((x) => x.endMs)) : null);
        const sMs = showSegmentsOnProjRow && rawProjE && rawProjE >= minCutoffMs ? (rawProjS || rawProjE) : null;
        const eMs = showSegmentsOnProjRow && rawProjE && rawProjE >= minCutoffMs ? Math.max(sMs, rawProjE) : null;
        rows.push({
          kind: 'project',
          id: proj.id,
          level,
          code: Store.getParaCode(proj),
          title: proj.name,
          nextAction: getProjectNextAction(proj.id),
          startMs: sMs,
          endMs: eMs,
          startStr: proj.startDate || '',
          endStr: proj.dueDate || '',
          progress: Number(proj.progress || 0),
          segments: activeSegments,
          hasChildren,
          isCollapsed,
          childCount: directChildCount,
          proj
        });

        if (hasChildren && !isCollapsed) {
          rootDocs.forEach((d) => walkDoc(d, level + 1));
          childSubProjs.forEach((sp) => walkProj(sp, level + 1, visitedP));
        }
      };

      // Determine top-level roots to display (deduplicated strictly by ID)
      if (activeSelectedIds.length > 0) {
        const selectedSet = new Set(activeSelectedIds);
        const isAncestorSelected = (pid) => {
          let cur = projMap.get(pid);
          const guard = new Set();
          while (cur && cur.parentProjectId && !guard.has(cur.parentProjectId)) {
            guard.add(cur.parentProjectId);
            if (selectedSet.has(cur.parentProjectId)) return true;
            cur = projMap.get(cur.parentProjectId);
          }
          return false;
        };
        const topSelected = orderProjectsByProcessChain(Array.from(selectedSet)
          .filter((id) => projMap.has(id) && !isAncestorSelected(id))
          .map((id) => projMap.get(id)));
        topSelected.forEach((p) => walkProj(p, 1, seenProjIds));
      } else if (fixedProjectId && projMap.has(fixedProjectId)) {
        walkProj(projMap.get(fixedProjectId), 1, seenProjIds);
      } else {
        orderProjectsByProcessChain(rootProjs).forEach((p) => walkProj(p, 1, seenProjIds));
      }

      const Engine = global.BrainViewEngine;
      let l1Counter = -1;
      let curL1Color = '#4f46e5';
      let curL2Counter = -1;
      let curL1GroupIdx = -1;
      const l1GroupHasLv3 = new Map();

      rows.forEach((r) => {
        if ((r.level || 1) === 1) {
          curL1GroupIdx += 1;
          l1GroupHasLv3.set(curL1GroupIdx, false);
        } else if ((r.level || 1) >= 3) {
          l1GroupHasLv3.set(curL1GroupIdx, true);
        }
        r._l1GroupIdx = curL1GroupIdx;
      });

      rows.forEach((r, idx) => {
        const lv = r.level || 1;
        const hasLv3 = Boolean(l1GroupHasLv3.get(r._l1GroupIdx));
        if (lv === 1) {
          l1Counter += 1;
          curL1Color = (r.proj && r.proj.borderColor)
            || (Engine?.getL1ProjectColor ? Engine.getL1ProjectColor(r.proj || { id: r.id }, l1Counter) : '#4f46e5');
          curL2Counter = -1;
          r.branchColor = curL1Color;
          r.l1Color = curL1Color;
          r.l2Color = curL1Color;
          r.isL1Start = true;
        } else {
          if (lv === 2) curL2Counter += 1;
          r.branchColor = (hasLv3 && curL2Counter >= 0 && Engine?.getHierarchyBranchColor)
            ? Engine.getHierarchyBranchColor(curL1Color, curL2Counter)
            : curL1Color;
          r.l1Color = curL1Color;
          r.l2Color = r.branchColor;
          r.isL1Start = false;
        }
        const nextRow = rows[idx + 1];
        const nextLv = nextRow ? (nextRow.level || 1) : 1;
        r.isL1End = !nextRow || nextLv === 1;
        r.isInL2Group = hasLv3 && lv >= 2;
        r.isL2Start = hasLv3 && lv === 2;
        r.isL2End = hasLv3 && lv >= 2 && (!nextRow || nextLv <= 2);
      });

      // 지정 기간 및 단위(일 / 3일 / 주 / 달 / 분기)를 좌우 스크롤 없이 100% 화면 폭에 맞춤
      const totalDays = Math.max(1, Math.round((maxCutoffMs - minCutoffMs) / DAY_MS) + 1);
      const minMs = minCutoffMs;
      const maxEndMs = maxCutoffMs + DAY_MS;
      const spanMs = Math.max(DAY_MS, maxEndMs - minMs);

      const hideNa = Boolean(ganttColCfg.hideNa);
      const nameW = ganttColCfg.nameW;
      const naW = hideNa ? 0 : ganttColCfg.naW;
      const rowH = Math.max(28, Math.min(100, Number(ganttColCfg.rowH || 36)));
      const bodyH = Math.max(240, Math.min(1600, Number(ganttColCfg.bodyH || 640)));
      const toPct = (ms) => Math.max(0, Math.min(100, ((ms - minMs) / spanMs) * 100));
      const todayInRange = todayMs >= minMs && todayMs < maxEndMs;
      const todayPct = toPct(todayMs + DAY_MS * 0.25);

      // 단위별 헤더 칸 목록 생성
      const wds = ['일', '월', '화', '수', '목', '금', '토'];
      const unitCols = [];
      if (activeUnit === 'month') {
        let cur = new Date(minMs);
        let y = cur.getUTCFullYear();
        let m = cur.getUTCMonth();
        while (Date.UTC(y, m, 1) < maxEndMs && unitCols.length < 36) {
          const cStart = Math.max(minMs, Date.UTC(y, m, 1));
          const cEnd = Math.min(maxEndMs, Date.UTC(y, m + 1, 1));
          const lp = toPct(cStart);
          const wp = Math.max(0, toPct(cEnd) - lp);
          if (wp > 0.2) {
            unitCols.push({ leftPct: lp, widthPct: wp, lbl: `${y !== new Date(todayMs).getUTCFullYear() ? `${String(y).slice(2)}.` : ''}${m + 1}월` });
          }
          m += 1;
          if (m >= 12) { m = 0; y += 1; }
        }
      } else if (activeUnit === 'quarter') {
        let cur = new Date(minMs);
        let y = cur.getUTCFullYear();
        let q = Math.floor(cur.getUTCMonth() / 3);
        while (Date.UTC(y, q * 3, 1) < maxEndMs && unitCols.length < 24) {
          const cStart = Math.max(minMs, Date.UTC(y, q * 3, 1));
          const cEnd = Math.min(maxEndMs, Date.UTC(y, (q + 1) * 3, 1));
          const lp = toPct(cStart);
          const wp = Math.max(0, toPct(cEnd) - lp);
          if (wp > 0.2) {
            unitCols.push({ leftPct: lp, widthPct: wp, lbl: `${String(y).slice(2)}년 ${q + 1}분기` });
          }
          q += 1;
          if (q >= 4) { q = 0; y += 1; }
        }
      } else {
        const stepDays = activeUnit === 'day' ? 1 : (activeUnit === '3day' ? 3 : 7);
        for (let d = 0; d < totalDays; d += stepDays) {
          const cStart = minMs + d * DAY_MS;
          const cEnd = Math.min(maxEndMs, cStart + stepDays * DAY_MS);
          const lp = toPct(cStart);
          const wp = Math.max(0, toPct(cEnd) - lp);
          const dt = new Date(cStart);
          const isTodayCol = cStart <= todayMs && todayMs < cEnd;
          const ymdCol = fmtUtcYmd(cStart);
          const dowCol = dt.getUTCDay();
          const mark = activeUnit === 'day' && Store.getCalendarDateMark ? Store.getCalendarDateMark(ymdCol) : null;
          const colCls = [];
          if (isTodayCol) colCls.push('is-today-col');
          if (activeUnit === 'day') {
            if (dowCol === 0) colCls.push('is-sun-col');
            else if (dowCol === 6) colCls.push('is-sat-col');
            if (mark && mark.type) colCls.push(`is-mark-${mark.type}-col`);
          }
          let lbl = `${dt.getUTCMonth() + 1}/${dt.getUTCDate()}`;
          if (activeUnit === 'day') {
            const markShort = mark && mark.label ? `<span class="sb-gantt-mark-dot" title="${esc(mark.label)}">${esc(mark.label.slice(0, 3))}</span>` : '';
            lbl = isTodayCol
              ? `<span class="sb-gantt-day-wd is-today">오늘</span><span class="sb-gantt-day-num is-today">${dt.getUTCDate()}</span>${markShort}`
              : `<span class="sb-gantt-day-wd">${wds[dowCol]}</span><span class="sb-gantt-day-num">${dt.getUTCDate()}</span>${markShort}`;
          } else if (activeUnit === 'week') {
            lbl = `${dt.getUTCMonth() + 1}/${dt.getUTCDate()}주`;
          }
          unitCols.push({
            leftPct: lp,
            widthPct: wp,
            lbl,
            isTodayCol,
            isHtml: activeUnit === 'day',
            extraCls: colCls.join(' '),
            markTitle: mark?.label ? `${ymdCol} · ${mark.label}` : ymdCol
          });
        }
      }

      // Compute overlap lanes only when collapsed project row has multiple segments
      const computeRowLayout = (r) => {
        if (r.kind === 'project' && Array.isArray(r.segments) && r.segments.length > 0) {
          const items = r.segments
            .filter((seg) => seg.startMs < maxEndMs && (seg.endMs + DAY_MS) > minMs)
            .map((seg, si) => {
              const sl = toPct(Math.max(minMs, seg.startMs));
              const sr = toPct(Math.min(maxEndMs, Math.max(seg.startMs + DAY_MS, seg.endMs + DAY_MS)));
              const sw = Math.max(0.8, sr - sl);
              return { seg, si, sl, sw, sr: sl + sw };
            })
            .sort((a, b) => a.sl - b.sl || a.sr - b.sr);
          const laneEnds = [];
          items.forEach((it) => {
            let assigned = -1;
            for (let li = 0; li < laneEnds.length; li++) {
              if (laneEnds[li] <= it.sl - 0.3) {
                assigned = li;
                break;
              }
            }
            if (assigned < 0) {
              assigned = laneEnds.length;
              laneEnds.push(it.sr);
            } else {
              laneEnds[assigned] = it.sr;
            }
            it.lane = assigned;
          });
          const laneCount = Math.max(1, laneEnds.length);
          const actualH = laneCount > 1 ? Math.max(rowH, laneCount * 24 + (laneCount - 1) * 4 + 8) : rowH;
          return { laneCount, actualH, segLayouts: items };
        }
        return { laneCount: 1, actualH: rowH, segLayouts: [] };
      };
      const rowLayouts = rows.map(computeRowLayout);

      const outerWidget = container.closest('.sb-dash-widget');
      const useOuterHeight = Boolean(opts.inWindow || (outerWidget && outerWidget.classList.contains('has-custom-h')));
      // 슬림 간트는 뷰포트 기준 고정 높이를 주어 상단 날짜 헤더(.sb-gantt-sticky-top)가 스크롤 시 고정되도록 보장
      const splitHeightStyle = opts.mode === 'slim'
        ? 'height:calc(100vh - 250px); min-height:420px; max-height:820px;'
        : (useOuterHeight ? '' : `height:${bodyH}px;`);

      const rowCls = (r) =>
        `sb-gantt-cell-row is-${r.kind} is-lv-${Math.min(4, r.level)}${r.completed ? ' is-done' : ''}`
        + `${r.isL1Start ? ' is-l1-group-start' : ''}${r.isL1End ? ' is-l1-group-end' : ''}`
        + `${r.isInL2Group ? ' is-in-l2-group' : ''}${r.isL2Start ? ' is-l2-group-start' : ''}${r.isL2End ? ' is-l2-group-end' : ''}`;

      const rowStyleVars = (r) =>
        `--gantt-l1-color:${esc(r.l1Color || '#4f46e5')}; --gantt-l2-color:${esc(r.l2Color || r.l1Color || '#64748b')};`;

      const l1GapHtml = () => '';
      const gridLinesHtml = unitCols.map((uc) =>
        `<div class="sb-gantt-grid-col ${uc.extraCls || (uc.isTodayCol ? 'is-today-col' : '')}" style="left:${uc.leftPct.toFixed(3)}%; width:${uc.widthPct.toFixed(3)}%;"></div>`
      ).join('');

      container.innerHTML = `
        ${toolbarHtml}
        <div class="sb-gantt-split sb-gantt-clean sb-gantt-slim sb-gantt-pinned-layout sb-gantt-fit-100${hideNa ? ' is-na-hidden' : ''}${opts.inWindow ? ' is-in-window' : ''}" style="--gantt-row-h:${rowH}px; ${splitHeightStyle}">
          <div class="sb-gantt-sticky-top">
            <div class="sb-gantt-head-cell sb-gantt-col-name" style="width:${nameW}px;">프로젝트</div>
            <div class="sb-gantt-resizer" data-gantt-resize="nameW" title="드래그하여 항목 너비 조절"></div>
            ${hideNa ? '' : `
              <div class="sb-gantt-head-cell sb-gantt-col-na" style="width:${naW}px;">⚡ 당장 다음 행동</div>
              <div class="sb-gantt-resizer" data-gantt-resize="naW" title="드래그하여 다음 행동 너비 조절"></div>
            `}
            <div class="sb-gantt-head-timeline-vp">
              <div class="sb-gantt-pane-head sb-gantt-ticks-head" style="width:100%;">
                ${unitCols.map((uc) => `<span class="sb-gantt-tick-col ${uc.extraCls || (uc.isTodayCol ? 'is-today-col' : '')}" title="${esc(uc.markTitle || '')}" style="left:${uc.leftPct.toFixed(3)}%; width:${uc.widthPct.toFixed(3)}%;">${uc.isHtml ? uc.lbl : esc(uc.lbl)}</span>`).join('')}
              </div>
            </div>
          </div>

          <div class="sb-gantt-scroll-body">
            <div class="sb-gantt-pane sb-gantt-pane-name sb-gantt-col-name" style="width:${nameW}px;">
              <div class="sb-gantt-pane-rows">
                ${rows.map((r, idx) => {
                  const lay = rowLayouts[idx];
                  const indent = Math.max(0, r.level - 1) * 14;
                  const toggleBtnHtml = r.hasChildren
                    ? `<button type="button" class="sb-gantt-toggle-btn${r.isCollapsed ? ' is-collapsed' : ''}" data-gantt-toggle="${esc(r.id)}" title="${r.isCollapsed ? '하위 항목 펼치기' : '하위 항목 접기'}">${r.isCollapsed ? '+' : '−'}</button>`
                    : `<span class="sb-gantt-toggle-spacer"></span>`;
                  const projDotHtml = r.kind === 'project'
                    ? `<span class="sb-gantt-proj-dot" style="background:${esc(r.l1Color || '#4f46e5')};"></span>`
                    : '';
                  const blockedBadgeName = (r.docStatus === 'blocked' && r.blockedReason)
                    ? `<span class="sb-gantt-blocked-pill" title="막힌 이유: ${esc(r.blockedReason)}">🚧 ${esc(r.blockedReason)}</span>`
                    : '';
                  return `
                    <div class="${rowCls(r)}" data-gantt-kind="${r.kind}" data-gantt-id="${esc(r.id)}" data-lanes="${lay.laneCount}" style="${rowStyleVars(r)} padding-left:${indent + 8}px; height:${lay.actualH}px; min-height:${lay.actualH}px; max-height:${lay.actualH}px;">
                      ${toggleBtnHtml}
                      ${projDotHtml}
                      <span class="sb-gantt-name-txt" title="${esc(r.title)}${r.blockedReason ? ` — 🚧 막힘: ${esc(r.blockedReason)}` : ''}">${esc(r.title)}</span>
                      ${blockedBadgeName}
                      ${r.isCollapsed && r.childCount > 0 ? `<span class="sb-gantt-collapsed-cnt" title="접힌 하위 항목 ${r.childCount}개">+${r.childCount}</span>` : ''}
                    </div>${l1GapHtml(r, idx)}
                  `;
                }).join('')}
              </div>
            </div>

            <div class="sb-gantt-resizer" data-gantt-resize="nameW" title="드래그하여 항목 너비 조절"></div>

            ${hideNa ? '' : `
              <div class="sb-gantt-pane sb-gantt-pane-na sb-gantt-col-na" style="width:${naW}px;">
                <div class="sb-gantt-pane-rows">
                  ${rows.map((r, idx) => {
                    const lay = rowLayouts[idx];
                    return `
                      <div class="${rowCls(r)}" data-gantt-kind="${r.kind}" data-gantt-id="${esc(r.id)}" data-lanes="${lay.laneCount}" title="${esc(r.nextAction || '')}" style="${rowStyleVars(r)} height:${lay.actualH}px; min-height:${lay.actualH}px; max-height:${lay.actualH}px;">
                        ${r.nextAction ? `<span class="sb-gantt-na-txt">▶ ${esc(r.nextAction)}</span>` : `<span class="sb-muted-sm">—</span>`}
                      </div>${l1GapHtml(r, idx)}
                    `;
                  }).join('')}
                </div>
              </div>

              <div class="sb-gantt-resizer" data-gantt-resize="naW" title="드래그하여 다음 행동 너비 조절"></div>
            `}

            <div class="sb-gantt-pane sb-gantt-pane-timeline">
              <div class="sb-gantt-timeline-inner" style="width:100%;">
                <div class="sb-gantt-pane-rows" style="position:relative;">
                  ${rows.map((r, idx) => {
                    const lay = rowLayouts[idx];
                    const singleBarH = Math.max(20, lay.actualH - 10);
                    const singleBarTop = Math.max(4, Math.floor((lay.actualH - singleBarH) / 2));
                    let barHtml = '';
                    if (r.kind === 'milestone' && (r.endMs || r.startMs)) {
                      const posMs = r.endMs || r.startMs;
                      if (posMs >= minMs && posMs < maxEndMs) {
                        const posPct = toPct(posMs);
                        barHtml =
                          `<span class="sb-gantt-diamond${r.completed ? ' is-done' : ''}" data-doc-id="${esc(r.id)}" style="left:${posPct.toFixed(2)}%;" title="◆ 마일스톤: ${esc(r.title)} (${esc(r.endStr || r.startStr)})"></span>` +
                          `<span class="sb-gantt-ms-lbl" style="left:calc(${posPct.toFixed(2)}% + 12px);">◆ ${esc(r.title)}</span>`;
                      }
                    } else if (r.kind === 'project') {
                      if (lay.segLayouts.length > 0) {
                        const isMultiLane = lay.laneCount > 1;
                        const laneH = isMultiLane
                          ? Math.max(20, Math.floor((lay.actualH - 8 - (lay.laneCount - 1) * 4) / lay.laneCount))
                          : singleBarH;
                        barHtml = lay.segLayouts.map((it) => {
                          const seg = it.seg;
                          const stCls = `is-status-${seg.docStatus || (seg.completed ? 'done' : 'todo')}`;
                          const topPx = isMultiLane ? (4 + it.lane * (laneH + 4)) : singleBarTop;
                          const spanDays = Math.max(1, Math.round((seg.endMs - seg.startMs) / DAY_MS) + 1);
                          const isShort = spanDays <= 1 || it.sw < 10;
                          const blkTxt = (seg.docStatus === 'blocked' && seg.blockedReason) ? ` · 🚧 ${seg.blockedReason}` : '';
                          return `<div class="sb-gantt-bar-seg ${stCls}${isMultiLane ? ' is-stacked' : ''}${isShort ? ' is-ext-lbl' : ''}" data-seg-doc="${esc(seg.id)}" data-doc-id="${esc(seg.id)}" data-start-ms="${seg.startMs}" data-end-ms="${seg.endMs}" data-bar-title="${esc(seg.label)}" data-lane="${it.lane}" style="left:${it.sl.toFixed(2)}%; width:${it.sw.toFixed(2)}%; top:${topPx}px; height:${laneH}px;" title="${esc(seg.fullTitle)}${esc(blkTxt)} (드래그하여 일정 이동·기간 조절 / 우클릭 상태 변경)">`
                            + `<span class="sb-gantt-bar-handle is-left" data-gantt-bar-resize="left" title="드래그하여 시작일 조정"></span>`
                            + `<span class="sb-gantt-bar-lbl">${esc(seg.label)}${blkTxt ? `<span class="sb-gantt-bar-blk-txt">${esc(blkTxt)}</span>` : ''}</span>`
                            + `<span class="sb-gantt-bar-handle is-right" data-gantt-bar-resize="right" title="드래그하여 종료일 조정"></span>`
                            + `<span class="sb-gantt-port is-t" data-gantt-port="t" data-port-doc="${esc(seg.id)}" title="상단 중앙 포트 클릭 → 다른 카드 포트 클릭하여 연결"></span>`
                            + `<span class="sb-gantt-port is-b" data-gantt-port="b" data-port-doc="${esc(seg.id)}" title="하단 중앙 포트 클릭 → 다른 카드 포트 클릭하여 연결"></span>`
                            + `<span class="sb-gantt-port is-l" data-gantt-port="l" data-port-doc="${esc(seg.id)}" title="좌측 중앙 포트 클릭 → 다른 카드 포트 클릭하여 연결"></span>`
                            + `<span class="sb-gantt-port is-r" data-gantt-port="r" data-port-doc="${esc(seg.id)}" title="우측 중앙 포트 클릭 → 다른 카드 포트 클릭하여 연결"></span>`
                            + `</div>`
                            + `<span class="sb-gantt-bar-ext-lbl" data-ext-for="${esc(seg.id)}" style="${isShort ? '' : 'display:none; '}left:calc(${(it.sl + it.sw).toFixed(2)}% + 6px); top:${topPx}px; height:${laneH}px; line-height:${laneH}px;">${esc(seg.label)}${blkTxt ? ` <span class="sb-gantt-blocked-pill is-inline">🚧 ${esc(seg.blockedReason)}</span>` : ''}</span>`;
                        }).join('');
                      }
                    } else if (r.startMs && r.endMs) {
                      const barStart = Math.max(minMs, r.startMs);
                      const barEnd = Math.min(maxEndMs, Math.max(r.startMs + DAY_MS, r.endMs + DAY_MS));
                      if (barEnd > barStart) {
                        const leftPct = toPct(barStart);
                        const widthPct = Math.max(0.8, toPct(barEnd) - leftPct);
                        const stCls = `is-status-${r.docStatus || (r.completed ? 'done' : 'todo')}`;
                        const spanDays = Math.max(1, Math.round((r.endMs - r.startMs) / DAY_MS) + 1);
                        const isShort = spanDays <= 1 || widthPct < 10;
                        const blkTxt = (r.docStatus === 'blocked' && r.blockedReason) ? ` · 🚧 ${r.blockedReason}` : '';
                        barHtml = `<div class="sb-gantt-bar ${stCls}${isShort ? ' is-ext-lbl' : ''}" data-doc-id="${esc(r.id)}" data-start-ms="${r.startMs}" data-end-ms="${r.endMs}" data-bar-title="${esc(r.title)}" style="left:${leftPct.toFixed(2)}%; width:${widthPct.toFixed(2)}%; top:${singleBarTop}px; height:${singleBarH}px;" title="${esc(r.title)} (${esc(r.startStr || '')} ~ ${esc(r.endStr || '')})${esc(blkTxt)} · 드래그하여 기간 조정 / 우클릭 상태 변경">`
                          + `<span class="sb-gantt-bar-handle is-left" data-gantt-bar-resize="left" title="드래그하여 시작일 조정"></span>`
                          + `<span class="sb-gantt-bar-lbl">${esc(r.title)}${blkTxt ? `<span class="sb-gantt-bar-blk-txt">${esc(blkTxt)}</span>` : ''}</span>`
                          + `<span class="sb-gantt-bar-handle is-right" data-gantt-bar-resize="right" title="드래그하여 종료일 조정"></span>`
                          + `<span class="sb-gantt-port is-t" data-gantt-port="t" data-port-doc="${esc(r.id)}" title="상단 중앙 포트 클릭 → 다른 카드 포트 클릭하여 연결"></span>`
                          + `<span class="sb-gantt-port is-b" data-gantt-port="b" data-port-doc="${esc(r.id)}" title="하단 중앙 포트 클릭 → 다른 카드 포트 클릭하여 연결"></span>`
                          + `<span class="sb-gantt-port is-l" data-gantt-port="l" data-port-doc="${esc(r.id)}" title="좌측 중앙 포트 클릭 → 다른 카드 포트 클릭하여 연결"></span>`
                          + `<span class="sb-gantt-port is-r" data-gantt-port="r" data-port-doc="${esc(r.id)}" title="우측 중앙 포트 클릭 → 다른 카드 포트 클릭하여 연결"></span>`
                          + `</div>`
                          + `<span class="sb-gantt-bar-ext-lbl" data-ext-for="${esc(r.id)}" style="${isShort ? '' : 'display:none; '}left:calc(${(leftPct + widthPct).toFixed(2)}% + 6px); top:${singleBarTop}px; height:${singleBarH}px; line-height:${singleBarH}px;">${esc(r.title)}${blkTxt ? ` <span class="sb-gantt-blocked-pill is-inline">🚧 ${esc(r.blockedReason)}</span>` : ''}</span>`;
                      }
                    } else {
                      barHtml = `<span class="sb-gantt-nodate">일정 미지정</span>`;
                    }
                    return `
                      <div class="${rowCls(r)} sb-gantt-bar-row" data-gantt-kind="${r.kind}" data-gantt-id="${esc(r.id)}" data-lanes="${lay.laneCount}" style="${rowStyleVars(r)} height:${lay.actualH}px; min-height:${lay.actualH}px; max-height:${lay.actualH}px;">
                        ${gridLinesHtml}
                        ${todayInRange ? `<div class="sb-gantt-today-line" style="left:${todayPct.toFixed(2)}%;" title="오늘 (${todayStr})"></div>` : ''}
                        ${barHtml}
                      </div>${l1GapHtml(r, idx)}
                    `;
                  }).join('')}
                  <svg class="sb-gantt-dep-svg" data-gantt-dep-svg></svg>
                </div>
              </div>
            </div>
          </div>
        </div>
        ${(opts.inWindow || opts.mode === 'slim') ? '' : `<div class="sb-gantt-v-resizer" data-gantt-vresize title="드래그하여 간트차트 내부 세로 높이 늘리기/줄이기"><span>⋯</span></div>`}
      `;

      const rerenderSelf = () => renderUnifiedGantt(container, opts);

      // Bind '완료 보기' toggle
      container.querySelector('[data-gantt-toggle-done]')?.addEventListener('change', (e) => {
        ganttColCfg.showDone = Boolean(e.target.checked);
        saveGanttColCfg();
        rerenderSelf();
      });

      // Bind '🖨️ PDF 출력' button (A4 landscape printable Gantt chart with pixel-locked row alignment)
      container.querySelector('[data-gantt-print-pdf]')?.addEventListener('click', (e) => {
        e.stopPropagation();
        const splitSrc = container.querySelector('.sb-gantt-split');
        if (!splitSrc) return;
        const win = window.open('', '_blank', 'width=1280,height=860');
        if (!win) {
          hooks.showToast?.('⚠️ 팝업이 차단되었습니다. 팝업 허용 후 다시 눌러 주세요.');
          return;
        }
        const clone = splitSrc.cloneNode(true);
        // 1) 라이브 DOM에서 각 행의 실제 높이를 측정해 모든 패인(이름/다음행동/타임라인)에 동일 고정 높이 부여
        const srcPanes = Array.from(splitSrc.querySelectorAll('.sb-gantt-scroll-body > .sb-gantt-pane'));
        const clonePanes = Array.from(clone.querySelectorAll('.sb-gantt-scroll-body > .sb-gantt-pane'));
        if (srcPanes.length > 0 && srcPanes.length === clonePanes.length) {
          const paneChildren = srcPanes.map((p) => Array.from(p.querySelector('.sb-gantt-pane-rows')?.children || []).filter((el) => el.tagName.toLowerCase() !== 'svg'));
          const cloneChildren = clonePanes.map((p) => Array.from(p.querySelector('.sb-gantt-pane-rows')?.children || []).filter((el) => el.tagName.toLowerCase() !== 'svg'));
          const rowCount = Math.max(...paneChildren.map((c) => c.length), 0);
          for (let i = 0; i < rowCount; i++) {
            let maxH = 0;
            paneChildren.forEach((list) => {
              const el = list[i];
              if (!el) return;
              const h = Math.ceil(el.getBoundingClientRect().height);
              if (h > maxH) maxH = h;
            });
            if (maxH > 0) {
              cloneChildren.forEach((list) => {
                const el = list[i];
                if (!el) return;
                el.style.height = `${maxH}px`;
                el.style.minHeight = `${maxH}px`;
                el.style.maxHeight = `${maxH}px`;
                el.style.boxSizing = 'border-box';
              });
            }
          }
        }
        // 2) 상단 헤더 높이도 동일하게 잠금 + 라이브 스크롤바 보정 padding-right 제거 (프린트엔 스크롤바 없으므로 세로 날짜줄 100% 일치!)
        const srcTop = splitSrc.querySelector('.sb-gantt-sticky-top');
        const cloneTop = clone.querySelector('.sb-gantt-sticky-top');
        if (srcTop && cloneTop) {
          const topH = Math.ceil(srcTop.getBoundingClientRect().height);
          if (topH > 0) {
            cloneTop.style.height = `${topH}px`;
            cloneTop.style.minHeight = `${topH}px`;
            cloneTop.style.maxHeight = `${topH}px`;
          }
          cloneTop.style.paddingRight = '0px';
        }
        // 3) 포트 점/리사이저 등 편집 전용 요소는 출력물에서 숨김
        clone.querySelectorAll('.sb-gantt-port, .sb-gantt-dep-handle').forEach((el) => el.remove());

        const rangeTxt = `${fmtUtcYmd(minMs)} ~ ${fmtUtcYmd(maxEndMs - DAY_MS)}`;
        const styleLinks = Array.from(document.querySelectorAll('link[rel="stylesheet"]'))
          .map((l) => `<link rel="stylesheet" href="${l.href}">`)
          .join('\n');
        win.document.write(`<!DOCTYPE html>
<html lang="ko">
<head>
  <meta charset="UTF-8">
  <title>간트차트 출력 (${esc(rangeTxt)})</title>
  ${styleLinks}
  <style>
    @page { size: A4 landscape; margin: 8mm; }
    * { box-sizing: border-box !important; }
    html, body { height: auto !important; min-height: 100% !important; overflow: auto !important; background: #ffffff !important; color: #0f172a !important; }
    body { padding: 10px !important; margin: 0 !important; font-family: Pretendard, -apple-system, sans-serif; }
    .sb-print-hdr { display:flex; align-items:center; justify-content:space-between; margin-bottom:8px; border-bottom:2px solid #0f172a; padding-bottom:5px; }
    .sb-print-hdr h2 { margin:0; font-size:15px; }
    .sb-print-hdr span { font-size:11px; color:#475569; }
    .sb-gantt-split { display:flex !important; flex-direction:column !important; height: auto !important; max-height: none !important; overflow: visible !important; border: 1px solid #cbd5e1 !important; width: 100% !important; }
    .sb-gantt-sticky-top { position: static !important; padding-right: 0 !important; display: flex !important; flex-direction: row !important; align-items: stretch !important; overflow: visible !important; width: 100% !important; }
    .sb-gantt-scroll-body { display: flex !important; flex-direction: row !important; align-items: flex-start !important; overflow: visible !important; height: auto !important; max-height: none !important; width: 100% !important; }
    .sb-gantt-pane { flex-shrink: 0 !important; }
    .sb-gantt-head-timeline-vp, .sb-gantt-pane-timeline { flex: 1 1 auto !important; min-width: 0 !important; width: auto !important; overflow: visible !important; }
    .sb-gantt-pane-rows { display: block !important; margin: 0 !important; padding: 0 !important; }
    .sb-gantt-cell-row { display: flex !important; align-items: center !important; margin: 0 !important; padding-top: 0 !important; padding-bottom: 0 !important; overflow: hidden !important; white-space: nowrap !important; line-height: 1.2 !important; }
    .sb-gantt-bar-row { overflow: visible !important; }
    .sb-gantt-l1-gap { margin: 0 !important; padding: 0 !important; display: block !important; }
    .sb-gantt-resizer { width: 1px !important; background: #cbd5e1 !important; flex-shrink: 0 !important; }
    .sb-gantt-bar, .sb-gantt-bar-seg, .sb-gantt-grid-col, .sb-gantt-tick-col, .sb-gantt-cell-row { -webkit-print-color-adjust: exact !important; print-color-adjust: exact !important; }
    .sb-print-bar { margin-bottom: 8px; display:flex; gap:8px; justify-content:flex-end; position: sticky; top: 0; background: rgba(255,255,255,0.92); padding: 4px 0; z-index: 20; }
    @media print { .sb-print-bar { display: none !important; } html, body { overflow: visible !important; } }
  </style>
</head>
<body>
  <div class="sb-print-bar">
    <button type="button" onclick="window.print()" style="padding:6px 14px; border-radius:8px; border:none; background:#4f46e5; color:#fff; font-weight:700; cursor:pointer;">🖨️ 인쇄 / PDF 저장</button>
    <button type="button" onclick="window.close()" style="padding:6px 12px; border-radius:8px; border:1px solid #cbd5e1; background:#fff; cursor:pointer;">닫기</button>
  </div>
  <div class="sb-print-hdr">
    <h2>📊 ${esc(customTitle)}</h2>
    <span>기간: ${esc(rangeTxt)} · 출력일: ${esc(todayStr)}</span>
  </div>
  ${clone.outerHTML}
  <script>setTimeout(() => { try { window.print(); } catch (_) {} }, 350);</script>
</body>
</html>`);
        win.document.close();
      });

      // Bind '⋯ 더보기' popover
      container.querySelector('[data-gantt-more-toggle]')?.addEventListener('click', (e) => {
        e.stopPropagation();
        container._ganttMoreOpen = !container._ganttMoreOpen;
        if (!container._ganttMoreOpen) container._ganttPickerOpen = false;
        rerenderSelf();
      });
      container.querySelector('[data-gantt-more-menu]')?.addEventListener('click', (e) => {
        e.stopPropagation();
      });

      // Bind hierarchical project filter picker
      container.querySelector('[data-gantt-picker-toggle]')?.addEventListener('click', (e) => {
        e.stopPropagation();
        container._ganttPickerOpen = !container._ganttPickerOpen;
        rerenderSelf();
      });
      container.querySelector('[data-gantt-picker-menu]')?.addEventListener('click', (e) => {
        e.stopPropagation();
      });
      container.querySelector('[data-gantt-pick-all]')?.addEventListener('click', () => {
        setSelectedIds([]);
        container._ganttPickerOpen = false;
        rerenderSelf();
      });
      container.querySelectorAll('[data-gantt-pick-exp]').forEach((btn) => {
        btn.addEventListener('click', (e) => {
          e.stopPropagation();
          const pid = btn.dataset.ganttPickExp;
          if (ganttPickerCollapsed.has(pid)) ganttPickerCollapsed.delete(pid);
          else ganttPickerCollapsed.add(pid);
          rerenderSelf();
        });
      });
      container.querySelectorAll('[data-gantt-pick-chk]').forEach((chk) => {
        chk.addEventListener('change', () => {
          const pid = chk.dataset.ganttPickChk;
          const allRootIds = pickerRoots.map((p) => p.id);
          const next = new Set(activeSelectedIds.length === 0 ? allRootIds : activeSelectedIds);
          if (chk.checked) next.add(pid);
          else next.delete(pid);
          // 모든 루트가 선택되면 빈 배열(= 전체 보기)로 정규화
          const allRootsChecked = allRootIds.length > 0 && allRootIds.every((id) => next.has(id));
          setSelectedIds(allRootsChecked ? [] : Array.from(next));
          rerenderSelf();
        });
      });
      container.querySelectorAll('[data-gantt-pick-only]').forEach((btn) => {
        btn.addEventListener('click', () => {
          const pid = btn.dataset.ganttPickOnly;
          setSelectedIds([pid]);
          container._ganttPickerOpen = false;
          rerenderSelf();
        });
      });

      // Close more/picker popover on outside click
      if (container._ganttOutsideClick) {
        document.removeEventListener('click', container._ganttOutsideClick);
        container._ganttOutsideClick = null;
      }
      if (isPickerOpen || isMoreOpen) {
        container._ganttOutsideClick = (ev) => {
          const moreEl = container.querySelector('[data-gantt-more-wrap]');
          const pickerEl = container.querySelector('[data-gantt-picker-wrap]');
          const insideMore = moreEl && moreEl.contains(ev.target);
          const insidePicker = pickerEl && pickerEl.contains(ev.target);
          if (!insideMore && !insidePicker) {
            container._ganttMoreOpen = false;
            container._ganttPickerOpen = false;
            document.removeEventListener('click', container._ganttOutsideClick);
            container._ganttOutsideClick = null;
            if (document.body.contains(container)) rerenderSelf();
          }
        };
        setTimeout(() => {
          if (container._ganttOutsideClick) document.addEventListener('click', container._ganttOutsideClick);
        }, 0);
      }

      // Bind Expand All / Collapse All
      container.querySelector('[data-gantt-expand-all]')?.addEventListener('click', () => {
        allCollapsibleIds.forEach((id) => ganttCollapsedIds.delete(id));
        Array.from(projMap.keys()).forEach((id) => ganttCollapsedIds.delete(id));
        saveGanttCollapsedIds();
        rerenderSelf();
      });
      container.querySelector('[data-gantt-collapse-all]')?.addEventListener('click', () => {
        allCollapsibleIds.forEach((id) => ganttCollapsedIds.add(id));
        saveGanttCollapsedIds();
        rerenderSelf();
      });

      // Bind individual (+) / (-) toggles
      container.querySelectorAll('[data-gantt-toggle]').forEach((btn) => {
        btn.addEventListener('click', (e) => {
          e.stopPropagation();
          const id = btn.dataset.ganttToggle;
          if (!id) return;
          if (ganttCollapsedIds.has(id)) ganttCollapsedIds.delete(id);
          else ganttCollapsedIds.add(id);
          saveGanttCollapsedIds();
          rerenderSelf();
        });
      });

      // Bind Level / Custom Date Range / Hide-NA / Unit / Row Height / New Window controls
      container.querySelector('[data-gantt-level-sel]')?.addEventListener('change', (e) => {
        ganttWidgetMaxLevel = Number(e.target.value || 2);
        try { localStorage.setItem(GANTT_MAX_LV_KEY, String(ganttWidgetMaxLevel)); } catch (_) {}
        rerenderSelf();
      });
      container.querySelector('[data-gantt-start-inp]')?.addEventListener('change', (e) => {
        const val = String(e.target.value || '').trim();
        if (/^\d{4}-\d{2}-\d{2}$/.test(val)) {
          ganttColCfg.startDate = val;
          saveGanttColCfg();
          rerenderSelf();
        }
      });
      container.querySelector('[data-gantt-end-inp]')?.addEventListener('change', (e) => {
        const val = String(e.target.value || '').trim();
        if (/^\d{4}-\d{2}-\d{2}$/.test(val)) {
          ganttColCfg.endDate = val;
          saveGanttColCfg();
          rerenderSelf();
        }
      });
      container.querySelector('[data-gantt-date-reset]')?.addEventListener('click', () => {
        ganttColCfg.unit = 'day';
        ganttColCfg.startDate = '';
        ganttColCfg.endDate = '';
        saveGanttColCfg();
        rerenderSelf();
      });
      container.querySelector('[data-gantt-toggle-na]')?.addEventListener('click', () => {
        ganttColCfg.hideNa = !ganttColCfg.hideNa;
        saveGanttColCfg();
        rerenderSelf();
      });
      container.querySelectorAll('[data-gantt-unit]').forEach((btn) => {
        btn.addEventListener('click', () => {
          const nextUnit = String(btn.dataset.ganttUnit || 'day');
          ganttColCfg.unit = nextUnit;
          ganttColCfg.startDate = '';
          ganttColCfg.endDate = '';
          saveGanttColCfg();
          rerenderSelf();
        });
      });
      container.querySelector('[data-gantt-rowh-range]')?.addEventListener('input', (e) => {
        const nextH = Math.max(28, Math.min(100, Number(e.target.value) || 36));
        ganttColCfg.rowH = nextH;
        saveGanttColCfg();
        const splitEl = container.querySelector('.sb-gantt-split');
        if (splitEl) splitEl.style.setProperty('--gantt-row-h', `${nextH}px`);
        container.querySelectorAll('.sb-gantt-cell-row[data-lanes]').forEach((rowEl) => {
          const lanes = Math.max(1, Number(rowEl.dataset.lanes || 1));
          const actualH = lanes > 1 ? Math.max(nextH, lanes * 24 + (lanes - 1) * 4 + 8) : nextH;
          rowEl.style.height = `${actualH}px`;
          rowEl.style.minHeight = `${actualH}px`;
          if (rowEl.classList.contains('sb-gantt-bar-row')) {
            const singleBarH = Math.max(20, actualH - 10);
            const singleBarTop = Math.max(4, Math.floor((actualH - singleBarH) / 2));
            const laneH = lanes > 1
              ? Math.max(20, Math.floor((actualH - 8 - (lanes - 1) * 4) / lanes))
              : singleBarH;
            rowEl.querySelectorAll('.sb-gantt-bar-seg[data-lane]').forEach((segEl) => {
              const li = Number(segEl.dataset.lane || 0);
              const topPx = lanes > 1 ? (4 + li * (laneH + 4)) : singleBarTop;
              segEl.style.top = `${topPx}px`;
              segEl.style.height = `${laneH}px`;
            });
            rowEl.querySelectorAll('.sb-gantt-bar').forEach((barEl) => {
              barEl.style.top = `${singleBarTop}px`;
              barEl.style.height = `${singleBarH}px`;
            });
            rowEl.querySelectorAll('.sb-gantt-bar-ext-lbl').forEach((extEl) => {
              extEl.style.top = `${singleBarTop}px`;
              extEl.style.height = `${singleBarH}px`;
              extEl.style.lineHeight = `${singleBarH}px`;
            });
          }
        });
      });

      container.querySelector('[data-gantt-open-win]')?.addEventListener('click', () => {
        container._ganttMoreOpen = false;
        openGanttWindow(opts);
      });

      // Sync horizontal scroll, vertical scrollbar gutter, and automatic overflow labels (Lv.1 ~ Lv.4+)
      const timelineBodyPane = container.querySelector('.sb-gantt-pane-timeline');
      const timelineHeadVp = container.querySelector('.sb-gantt-head-timeline-vp');
      const stickyTopEl = container.querySelector('.sb-gantt-sticky-top');
      const scrollBodyEl = container.querySelector('.sb-gantt-scroll-body');
      const syncGanttBarOverflowLabels = () => {
        const innerW = timelineBodyPane?.querySelector('.sb-gantt-timeline-inner')?.clientWidth || 0;
        container.querySelectorAll('.sb-gantt-bar[data-doc-id], .sb-gantt-bar-seg[data-doc-id]').forEach((barEl) => {
          const docId = barEl.dataset.docId;
          const rowEl = barEl.closest('.sb-gantt-bar-row');
          const extEl = rowEl?.querySelector(`.sb-gantt-bar-ext-lbl[data-ext-for="${CSS.escape(docId)}"]`);
          const lblEl = barEl.querySelector('.sb-gantt-bar-lbl');
          if (!extEl || !lblEl) return;
          const barW = barEl.clientWidth || 0;
          const textW = lblEl.scrollWidth || 0;
          const overflows = barW < 52 || textW > (barW - 10);
          barEl.classList.toggle('is-ext-lbl', overflows);
          if (overflows) {
            extEl.style.display = 'inline-block';
            const leftVal = parseFloat(barEl.style.left || '0');
            const widthVal = parseFloat(barEl.style.width || '0');
            const rightPct = leftVal + widthVal;
            if (innerW > 0 && rightPct > 84 && leftVal > 18) {
              extEl.style.left = 'auto';
              extEl.style.right = `calc(${(100 - leftVal).toFixed(2)}% + 6px)`;
            } else {
              extEl.style.right = 'auto';
              extEl.style.left = `calc(${rightPct.toFixed(2)}% + 6px)`;
            }
          } else {
            extEl.style.display = 'none';
          }
        });
      };
      const syncGanttHeaderGutter = () => {
        if (stickyTopEl && scrollBodyEl) {
          const sbw = Math.max(0, scrollBodyEl.offsetWidth - scrollBodyEl.clientWidth);
          stickyTopEl.style.paddingRight = `${sbw}px`;
        }
        syncGanttBarOverflowLabels();
      };
      requestAnimationFrame(syncGanttHeaderGutter);
      if (timelineBodyPane && timelineHeadVp) {
        timelineBodyPane.addEventListener('scroll', () => {
          timelineHeadVp.scrollLeft = timelineBodyPane.scrollLeft;
        }, { passive: true });
      }

      // Bind column width drag-resizers (updates both pinned header and body columns together)
      container.querySelectorAll('[data-gantt-resize]').forEach((resizer) => {
        resizer.addEventListener('mousedown', (e) => {
          e.preventDefault();
          e.stopPropagation();
          const key = resizer.dataset.ganttResize;
          const colSelector = key === 'nameW' ? '.sb-gantt-col-name' : '.sb-gantt-col-na';
          const targets = Array.from(container.querySelectorAll(colSelector));
          if (targets.length === 0) return;
          const startX = e.clientX;
          const startW = targets[0].getBoundingClientRect().width;
          resizer.classList.add('is-dragging');
          const onMove = (mv) => {
            const nextW = Math.max(110, Math.min(420, Math.round(startW + (mv.clientX - startX))));
            targets.forEach((el) => { el.style.width = `${nextW}px`; });
            ganttColCfg[key] = nextW;
            syncGanttBarOverflowLabels();
          };
          const onUp = () => {
            document.removeEventListener('mousemove', onMove);
            document.removeEventListener('mouseup', onUp);
            resizer.classList.remove('is-dragging');
            saveGanttColCfg();
            syncGanttBarOverflowLabels();
          };
          document.addEventListener('mousemove', onMove);
          document.addEventListener('mouseup', onUp);
        });
      });

      // Bind inner vertical height drag-resizer (also expands outer widget if inside dashboard widget)
      const vResizer = container.querySelector('[data-gantt-vresize]');
      const splitElForV = container.querySelector('.sb-gantt-split');
      if (vResizer && splitElForV) {
        vResizer.addEventListener('mousedown', (e) => {
          e.preventDefault();
          e.stopPropagation();
          const startY = e.clientY;
          const startH = splitElForV.getBoundingClientRect().height;
          const outerW = container.closest('.sb-dash-widget');
          const outerStartH = outerW ? outerW.getBoundingClientRect().height : 0;
          vResizer.classList.add('is-dragging');
          const onMove = (mv) => {
            const dy = mv.clientY - startY;
            const nextH = Math.max(240, Math.min(1600, Math.round(startH + dy)));
            ganttColCfg.bodyH = nextH;
            if (outerW && outerW.classList.contains('has-custom-h')) {
              const nextOuterH = Math.max(300, Math.min(1600, Math.round(outerStartH + dy)));
              outerW.style.height = `${nextOuterH}px`;
            } else {
              splitElForV.style.height = `${nextH}px`;
            }
          };
          const onUp = () => {
            document.removeEventListener('mousemove', onMove);
            document.removeEventListener('mouseup', onUp);
            vResizer.classList.remove('is-dragging');
            saveGanttColCfg();
            if (outerW && outerW.classList.contains('has-custom-h')) {
              const wid = outerW.dataset.wid;
              const cur = loadDashLayout();
              const item = cur.find((x) => x.id === wid);
              if (item) {
                item.heightPx = Math.max(300, Math.min(1600, Math.round(outerW.getBoundingClientRect().height)));
                saveDashLayout(cur);
              }
            }
          };
          document.addEventListener('mousemove', onMove);
          document.addEventListener('mouseup', onUp);
        });
      }

      // Bind bar drag-to-resize (left/right handles) & drag-to-move (bar body)
      let suppressGanttClick = false;
      container.querySelectorAll('.sb-gantt-bar[data-doc-id], .sb-gantt-bar-seg[data-doc-id]').forEach((barEl) => {
        barEl.addEventListener('mousedown', (e) => {
          if (e.button !== 0) return;
          if (e.target.closest('.sb-gantt-port')) return;
          const docId = barEl.dataset.docId;
          const origStartMs = Number(barEl.dataset.startMs || 0);
          const origEndMs = Number(barEl.dataset.endMs || 0);
          if (!docId || !origStartMs || !origEndMs) return;
          const handleEl = e.target.closest('[data-gantt-bar-resize]');
          const dragKind = handleEl ? handleEl.dataset.ganttBarResize : 'move';
          const innerEl = timelineBodyPane?.querySelector('.sb-gantt-timeline-inner');
          const trackW = innerEl?.getBoundingClientRect().width || 1;
          const pxPerDay = trackW / Math.max(1, spanMs / DAY_MS);
          const startX = e.clientX;
          let moved = false;
          let curStartMs = origStartMs;
          let curEndMs = origEndMs;
          let tipEl = null;

          const fmtShort = (ms) => {
            const dt = new Date(ms);
            return `${dt.getUTCMonth() + 1}/${dt.getUTCDate()}`;
          };

          const onMove = (mv) => {
            const dx = mv.clientX - startX;
            if (!moved && Math.abs(dx) < 4) return;
            if (!moved) {
              moved = true;
              barEl.classList.add('is-bar-dragging');
              tipEl = document.createElement('div');
              tipEl.className = 'sb-gantt-drag-tip';
              document.body.appendChild(tipEl);
            }
            const deltaDays = Math.round(dx / Math.max(4, pxPerDay));
            if (dragKind === 'left') {
              curStartMs = Math.min(origEndMs, origStartMs + deltaDays * DAY_MS);
              curEndMs = origEndMs;
            } else if (dragKind === 'right') {
              curStartMs = origStartMs;
              curEndMs = Math.max(origStartMs, origEndMs + deltaDays * DAY_MS);
            } else {
              curStartMs = origStartMs + deltaDays * DAY_MS;
              curEndMs = origEndMs + deltaDays * DAY_MS;
            }
            const visStart = Math.max(minMs, curStartMs);
            const visEnd = Math.min(maxEndMs, Math.max(curStartMs + DAY_MS, curEndMs + DAY_MS));
            const lp = toPct(visStart);
            const wp = Math.max(0.8, toPct(visEnd) - lp);
            barEl.style.left = `${lp.toFixed(2)}%`;
            barEl.style.width = `${wp.toFixed(2)}%`;
            const rowEl = barEl.closest('.sb-gantt-bar-row');
            const extEl = rowEl?.querySelector(`.sb-gantt-bar-ext-lbl[data-ext-for="${CSS.escape(docId)}"]`);
            if (extEl && extEl.style.display !== 'none') {
              extEl.style.right = 'auto';
              extEl.style.left = `calc(${(lp + wp).toFixed(2)}% + 6px)`;
            }
            if (tipEl) {
              const sTxt = fmtShort(curStartMs);
              const eTxt = fmtShort(curEndMs);
              tipEl.textContent = sTxt === eTxt ? sTxt : `${sTxt} ~ ${eTxt}`;
              tipEl.style.left = `${mv.clientX + 10}px`;
              tipEl.style.top = `${mv.clientY - 28}px`;
            }
          };

          const onUp = () => {
            document.removeEventListener('mousemove', onMove);
            document.removeEventListener('mouseup', onUp);
            barEl.classList.remove('is-bar-dragging');
            if (tipEl) { tipEl.remove(); tipEl = null; }
            if (!moved) return;
            suppressGanttClick = true;
            setTimeout(() => { suppressGanttClick = false; }, 120);
            if (curStartMs === origStartMs && curEndMs === origEndMs) return;
            const doc = Store.findNodeAndParent(docId)?.node;
            if (!doc) return;
            const nextStart = fmtUtcYmd(curStartMs);
            const nextEnd = fmtUtcYmd(curEndMs);
            const prevBodyTop = container.querySelector('.sb-gantt-scroll-body')?.scrollTop || 0;
            const prevTimelineLeft = container.querySelector('.sb-gantt-pane-timeline')?.scrollLeft || 0;
            Store.updateCardSchedule(doc, { startDate: nextStart, endDate: nextEnd });
            Store.persistFS();
            hooks.saveAndRender();
            rerenderSelf();
            requestAnimationFrame(() => {
              const sb = container.querySelector('.sb-gantt-scroll-body');
              if (sb) sb.scrollTop = prevBodyTop;
              const tp = container.querySelector('.sb-gantt-pane-timeline');
              const th = container.querySelector('.sb-gantt-head-timeline-vp');
              if (tp) tp.scrollLeft = prevTimelineLeft;
              if (th) th.scrollLeft = prevTimelineLeft;
            });
            hooks.showToast?.(`📅 "${String(doc.name || '').replace(/\.md$/i, '')}" 기간: ${nextStart.slice(5)} ~ ${nextEnd.slice(5)}`);
          };

          document.addEventListener('mousemove', onMove);
          document.addEventListener('mouseup', onUp);
        });

        // Right-click bar -> open card context menu with quick status change (할 일 / 진행 중 / 막힘 / 완료)
        barEl.addEventListener('contextmenu', (e) => {
          const docId = barEl.dataset.docId;
          if (!docId) return;
          openCardContextMenu(e, docId);
        });
      });

      // Click bar segment -> open that specific task card .md directly!
      container.querySelectorAll('[data-seg-doc]').forEach((seg) => {
        seg.addEventListener('click', (e) => {
          if (e.target.closest('.sb-gantt-port')) return;
          e.stopPropagation();
          if (suppressGanttClick) return;
          const doc = Store.findNodeAndParent(seg.dataset.segDoc)?.node;
          if (doc) hooks.launchItemDirectly(doc);
        });
      });

      // ---- 4방향 포트(상/하/좌/우 중앙) 클릭 연결 상태 ----
      let pendingPort = null; // { docId, side: 't'|'b'|'l'|'r', el }
      const clearPendingPort = () => {
        if (pendingPort?.el) pendingPort.el.classList.remove('is-selected');
        pendingPort = null;
        container.classList.remove('is-gantt-connecting');
      };
      container.querySelectorAll('[data-gantt-port]').forEach((portEl) => {
        portEl.addEventListener('click', (e) => {
          e.preventDefault();
          e.stopPropagation();
          const docId = portEl.dataset.portDoc;
          const side = portEl.dataset.ganttPort;
          if (!docId || !side) return;
          if (!pendingPort) {
            pendingPort = { docId, side, el: portEl };
            portEl.classList.add('is-selected');
            container.classList.add('is-gantt-connecting');
            const fromDoc = Store.findNodeAndParent(docId)?.node;
            const sideLbl = { t: '위', b: '아래', l: '왼쪽', r: '오른쪽' }[side] || side;
            hooks.showToast?.(`🔗 "${String(fromDoc?.name || '').replace(/\.md$/i, '')}" (${sideLbl}) 선택됨 → 연결할 카드의 상/하/좌/우 포트를 클릭하세요 (ESC 취소)`);
            return;
          }
          if (pendingPort.docId === docId) {
            if (pendingPort.side === side) {
              clearPendingPort();
              return;
            }
            pendingPort.el.classList.remove('is-selected');
            pendingPort = { docId, side, el: portEl };
            portEl.classList.add('is-selected');
            return;
          }
          // 연결 완료!
          const fromDoc = Store.findNodeAndParent(pendingPort.docId)?.node;
          const toDoc = Store.findNodeAndParent(docId)?.node;
          if (fromDoc && toDoc) {
            Store.saveStateForUndo?.();
            fromDoc.nextStepId = toDoc.id;
            toDoc.prevStepId = fromDoc.id;
            fromDoc.ganttLinkMeta = {
              toId: toDoc.id,
              fromSide: pendingPort.side,
              toSide: side,
              bendOffset: 0
            };
            Store.touchNode(fromDoc);
            Store.touchNode(toDoc);
            Store.persistFS();
            hooks.saveAndRender();
            clearPendingPort();
            drawGanttDepArrows();
            hooks.showToast?.(`🔗 "${String(fromDoc.name || '').replace(/\.md$/i, '')}" → "${String(toDoc.name || '').replace(/\.md$/i, '')}" 연결됨 (화살표 중간 점을 드래그해 꺾임 조정 가능)`);
          } else {
            clearPendingPort();
          }
        });
      });
      const onGanttPortEsc = (ev) => {
        if (ev.key === 'Escape' && pendingPort) clearPendingPort();
      };
      if (!container._ganttEscBound) {
        container._ganttEscBound = true;
        document.addEventListener('keydown', onGanttPortEsc);
      }

      // ---- 다음 프로세스(prevStepId -> nextStepId) SVG 꺾임 화살표 + 중간 꺾임 드래그 핸들 ----
      const buildRoundedOrthoPath = (pts, radius = 7) => {
        if (!pts || pts.length < 2) return '';
        // 연속 중복/동일선상 점 정리
        const clean = [pts[0]];
        for (let i = 1; i < pts.length; i++) {
          const prev = clean[clean.length - 1];
          if (Math.hypot(pts[i][0] - prev[0], pts[i][1] - prev[1]) > 0.5) {
            clean.push(pts[i]);
          }
        }
        if (clean.length < 2) return '';
        let d = `M ${clean[0][0].toFixed(1)} ${clean[0][1].toFixed(1)}`;
        for (let i = 1; i < clean.length - 1; i++) {
          const p0 = clean[i - 1];
          const p1 = clean[i];
          const p2 = clean[i + 1];
          const dx1 = p1[0] - p0[0], dy1 = p1[1] - p0[1];
          const dx2 = p2[0] - p1[0], dy2 = p2[1] - p1[1];
          const len1 = Math.hypot(dx1, dy1);
          const len2 = Math.hypot(dx2, dy2);
          const r = Math.min(radius, len1 / 2, len2 / 2);
          if (r < 1) {
            d += ` L ${p1[0].toFixed(1)} ${p1[1].toFixed(1)}`;
          } else {
            const ax = p1[0] - (dx1 / len1) * r;
            const ay = p1[1] - (dy1 / len1) * r;
            const bx = p1[0] + (dx2 / len2) * r;
            const by = p1[1] + (dy2 / len2) * r;
            d += ` L ${ax.toFixed(1)} ${ay.toFixed(1)} Q ${p1[0].toFixed(1)} ${p1[1].toFixed(1)} ${bx.toFixed(1)} ${by.toFixed(1)}`;
          }
        }
        const last = clean[clean.length - 1];
        d += ` L ${last[0].toFixed(1)} ${last[1].toFixed(1)}`;
        return d;
      };

      const drawGanttDepArrows = () => {
        const svgEl = container.querySelector('[data-gantt-dep-svg]');
        const rowsHost = svgEl?.parentElement;
        if (!svgEl || !rowsHost) return;
        const hostRect = rowsHost.getBoundingClientRect();
        const w = Math.max(1, Math.round(rowsHost.scrollWidth || hostRect.width));
        const h = Math.max(1, Math.round(rowsHost.scrollHeight || hostRect.height));
        svgEl.setAttribute('width', String(w));
        svgEl.setAttribute('height', String(h));
        svgEl.setAttribute('viewBox', `0 0 ${w} ${h}`);

        const posMap = new Map();
        rowsHost.querySelectorAll('.sb-gantt-bar[data-doc-id], .sb-gantt-bar-seg[data-doc-id], .sb-gantt-diamond[data-doc-id]').forEach((el) => {
          const did = el.dataset.docId;
          if (!did || posMap.has(did)) return;
          const r = el.getBoundingClientRect();
          if (r.width <= 0 && r.height <= 0) return;
          posMap.set(did, {
            left: r.left - hostRect.left,
            right: r.right - hostRect.left,
            top: r.top - hostRect.top,
            bottom: r.bottom - hostRect.top,
            midX: (r.left + r.right) / 2 - hostRect.left,
            midY: (r.top + r.bottom) / 2 - hostRect.top
          });
        });

        const edges = [];
        const edgeKeys = new Set();
        const addEdge = (fromId, toId) => {
          if (!fromId || !toId || fromId === toId) return;
          const k = `${fromId}->${toId}`;
          if (edgeKeys.has(k)) return;
          if (!posMap.has(fromId) || !posMap.has(toId)) return;
          edgeKeys.add(k);
          edges.push([fromId, toId]);
        };

        posMap.forEach((_, did) => {
          const d = Store.findNodeAndParent(did)?.node;
          if (!d) return;
          if (d.nextStepId) addEdge(d.id, d.nextStepId);
          if (d.prevStepId) addEdge(d.prevStepId, d.id);
        });

        if (edges.length === 0) {
          svgEl.innerHTML = '';
          return;
        }

        const getAnchor = (box, side, inset = 0) => {
          if (side === 't') return { x: box.midX, y: box.top - inset, dx: 0, dy: -1 };
          if (side === 'b') return { x: box.midX, y: box.bottom + inset, dx: 0, dy: 1 };
          if (side === 'l') return { x: box.left - inset, y: box.midY, dx: -1, dy: 0 };
          return { x: box.right + inset, y: box.midY, dx: 1, dy: 0 };
        };

        const pickAutoSides = (a, b) => {
          // 대상이 오른쪽에 떨어져 있으면 우->좌, 세로로 겹치면 하->상 / 상->하로 깔끔하게 자동 선택
          if (b.left >= a.right + 12) return { fromSide: 'r', toSide: 'l' };
          if (a.left >= b.right + 12) return { fromSide: 'l', toSide: 'r' };
          if (b.top >= a.bottom + 4) return { fromSide: 'b', toSide: 't' };
          if (a.top >= b.bottom + 4) return { fromSide: 't', toSide: 'b' };
          return { fromSide: 'r', toSide: 'l' };
        };

        const computeEdgeRoute = (fromId, toId) => {
          const a = posMap.get(fromId);
          const b = posMap.get(toId);
          const fromDoc = Store.findNodeAndParent(fromId)?.node;
          const meta = (fromDoc?.ganttLinkMeta && fromDoc.ganttLinkMeta.toId === toId) ? fromDoc.ganttLinkMeta : null;
          const auto = pickAutoSides(a, b);
          const fromSide = meta?.fromSide || auto.fromSide;
          const toSide = meta?.toSide || auto.toSide;
          const bendOffset = Number(meta?.bendOffset || 0);

          const p1 = getAnchor(a, fromSide, 1);
          const p2 = getAnchor(b, toSide, 3);
          const stub = 14;
          const s1 = [p1.x + p1.dx * stub, p1.y + p1.dy * stub];
          const s2 = [p2.x + p2.dx * stub, p2.y + p2.dy * stub];
          const fromHoriz = (fromSide === 'l' || fromSide === 'r');
          const toHoriz = (toSide === 'l' || toSide === 'r');

          let pts = [];
          let handleX = 0;
          let handleY = 0;
          let bendAxis = 'x'; // 'x' = 좌우로 꺾임 조절, 'y' = 상하로 꺾임 조절

          if (fromHoriz && toHoriz) {
            const forward = (fromSide === 'r' && toSide === 'l' && s2[0] >= s1[0])
              || (fromSide === 'l' && toSide === 'r' && s2[0] <= s1[0]);
            if (forward) {
              const midX = (s1[0] + s2[0]) / 2 + bendOffset;
              pts = [[p1.x, p1.y], [midX, p1.y], [midX, p2.y], [p2.x, p2.y]];
              handleX = midX;
              handleY = (p1.y + p2.y) / 2;
              bendAxis = 'x';
            } else {
              const midY = (Math.abs(p2.y - p1.y) < 16 ? (p1.y + 20) : (p1.y + p2.y) / 2) + bendOffset;
              pts = [[p1.x, p1.y], s1, [s1[0], midY], [s2[0], midY], s2, [p2.x, p2.y]];
              handleX = (s1[0] + s2[0]) / 2;
              handleY = midY;
              bendAxis = 'y';
            }
          } else if (!fromHoriz && !toHoriz) {
            const forward = (fromSide === 'b' && toSide === 't' && s2[1] >= s1[1])
              || (fromSide === 't' && toSide === 'b' && s2[1] <= s1[1]);
            if (forward) {
              const midY = (s1[1] + s2[1]) / 2 + bendOffset;
              pts = [[p1.x, p1.y], [p1.x, midY], [p2.x, midY], [p2.x, p2.y]];
              handleX = (p1.x + p2.x) / 2;
              handleY = midY;
              bendAxis = 'y';
            } else {
              const midX = (Math.abs(p2.x - p1.x) < 20 ? (p1.x + 28) : (p1.x + p2.x) / 2) + bendOffset;
              pts = [[p1.x, p1.y], s1, [midX, s1[1]], [midX, s2[1]], s2, [p2.x, p2.y]];
              handleX = midX;
              handleY = (s1[1] + s2[1]) / 2;
              bendAxis = 'x';
            }
          } else if (fromHoriz && !toHoriz) {
            // 수평 출발 -> 수직 도착: 깔끔한 ㄴ자(또는 중간 꺾임)
            const cornerX = p2.x + bendOffset;
            pts = [[p1.x, p1.y], [cornerX, p1.y], [cornerX, s2[1]], [p2.x, s2[1]], [p2.x, p2.y]];
            handleX = cornerX;
            handleY = (p1.y + s2[1]) / 2;
            bendAxis = 'x';
          } else {
            // 수직 출발 -> 수평 도착
            const cornerY = p2.y + bendOffset;
            pts = [[p1.x, p1.y], [p1.x, cornerY], [s2[0], cornerY], [s2[0], p2.y], [p2.x, p2.y]];
            handleX = (p1.x + s2[0]) / 2;
            handleY = cornerY;
            bendAxis = 'y';
          }

          return { dPath: buildRoundedOrthoPath(pts, 7), handleX, handleY, bendAxis, fromSide, toSide, bendOffset };
        };

        const markerId = `sb-gantt-arrow-${Math.random().toString(36).slice(2, 8)}`;
        const pathsHtml = edges.map(([fromId, toId]) => {
          const rt = computeEdgeRoute(fromId, toId);
          return `
            <g class="sb-gantt-dep-group" data-dep-from="${esc(fromId)}" data-dep-to="${esc(toId)}">
              <path class="sb-gantt-dep-hit" d="${rt.dPath}" data-dep-from="${esc(fromId)}" data-dep-to="${esc(toId)}" title="화살표 중간 점을 드래그해 꺾임 조절 · 우클릭: 연결 해제" />
              <path class="sb-gantt-dep-path" d="${rt.dPath}" marker-end="url(#${markerId})" />
              <circle class="sb-gantt-dep-handle" cx="${rt.handleX.toFixed(1)}" cy="${rt.handleY.toFixed(1)}" r="5"
                data-dep-from="${esc(fromId)}" data-dep-to="${esc(toId)}" data-dep-axis="${rt.bendAxis}"
                data-dep-fside="${rt.fromSide}" data-dep-tside="${rt.toSide}"
                style="cursor:${rt.bendAxis === 'x' ? 'ew-resize' : 'ns-resize'};"
                title="드래그하여 화살표 꺾임 위치 조절 · 더블클릭: 초기화 · 우클릭: 연결 해제"></circle>
            </g>
          `;
        }).join('');

        svgEl.innerHTML = `
          <defs>
            <marker id="${markerId}" viewBox="0 0 8 8" refX="7" refY="4" markerWidth="6" markerHeight="6" orient="auto-start-reverse">
              <path d="M 0 1 L 7 4 L 0 7 z" fill="#4f46e5"></path>
            </marker>
          </defs>
          ${pathsHtml}
        `;

        // 중간 꺾임 핸들 드래그 / 더블클릭 초기화 / 우클릭 해제 바인딩
        svgEl.querySelectorAll('.sb-gantt-dep-handle').forEach((hEl) => {
          hEl.addEventListener('mousedown', (ev) => {
            if (ev.button !== 0) return;
            ev.preventDefault();
            ev.stopPropagation();
            const fromId = hEl.dataset.depFrom;
            const toId = hEl.dataset.depTo;
            const axis = hEl.dataset.depAxis || 'x';
            const fromDoc = Store.findNodeAndParent(fromId)?.node;
            if (!fromDoc) return;
            if (!fromDoc.ganttLinkMeta || fromDoc.ganttLinkMeta.toId !== toId) {
              fromDoc.ganttLinkMeta = {
                toId,
                fromSide: hEl.dataset.depFside || 'r',
                toSide: hEl.dataset.depTside || 'l',
                bendOffset: 0
              };
            }
            const origOffset = Number(fromDoc.ganttLinkMeta.bendOffset || 0);
            const startX = ev.clientX;
            const startY = ev.clientY;
            const onMove = (mv) => {
              const delta = axis === 'x' ? (mv.clientX - startX) : (mv.clientY - startY);
              fromDoc.ganttLinkMeta.bendOffset = Math.round(origOffset + delta);
              const rt = computeEdgeRoute(fromId, toId);
              const grp = hEl.closest('.sb-gantt-dep-group');
              grp?.querySelector('.sb-gantt-dep-path')?.setAttribute('d', rt.dPath);
              grp?.querySelector('.sb-gantt-dep-hit')?.setAttribute('d', rt.dPath);
              hEl.setAttribute('cx', rt.handleX.toFixed(1));
              hEl.setAttribute('cy', rt.handleY.toFixed(1));
            };
            const onUp = () => {
              document.removeEventListener('mousemove', onMove);
              document.removeEventListener('mouseup', onUp);
              Store.touchNode(fromDoc);
              Store.persistFS();
              hooks.saveAndRender();
            };
            document.addEventListener('mousemove', onMove);
            document.addEventListener('mouseup', onUp);
          });
          hEl.addEventListener('dblclick', (ev) => {
            ev.preventDefault();
            ev.stopPropagation();
            const fromId = hEl.dataset.depFrom;
            const fromDoc = Store.findNodeAndParent(fromId)?.node;
            if (fromDoc?.ganttLinkMeta) {
              fromDoc.ganttLinkMeta.bendOffset = 0;
              Store.touchNode(fromDoc);
              Store.persistFS();
              drawGanttDepArrows();
              hooks.showToast?.('↩️ 화살표 꺾임 위치가 초기화되었습니다.');
            }
          });
        });

        svgEl.querySelectorAll('.sb-gantt-dep-hit, .sb-gantt-dep-handle').forEach((el) => {
          el.addEventListener('contextmenu', (ev) => {
            ev.preventDefault();
            ev.stopPropagation();
            const fromId = el.dataset.depFrom;
            const toId = el.dataset.depTo;
            const fromDoc = Store.findNodeAndParent(fromId)?.node;
            const toDoc = Store.findNodeAndParent(toId)?.node;
            if (!fromDoc) return;
            if (!confirm(`"${String(fromDoc.name || '').replace(/\.md$/i, '')}" → "${String(toDoc?.name || '').replace(/\.md$/i, '')}" 연결을 해제할까요?`)) return;
            if (fromDoc.nextStepId === toId) fromDoc.nextStepId = '';
            if (toDoc && toDoc.prevStepId === fromId) toDoc.prevStepId = '';
            if (fromDoc.ganttLinkMeta?.toId === toId) delete fromDoc.ganttLinkMeta;
            Store.touchNode(fromDoc);
            if (toDoc) Store.touchNode(toDoc);
            Store.persistFS();
            hooks.saveAndRender();
            drawGanttDepArrows();
            hooks.showToast?.('🔗 프로세스 연결이 해제되었습니다.');
          });
        });
      };
      requestAnimationFrame(() => drawGanttDepArrows());

      // ---- 간트 프로젝트 행 우클릭 메뉴 (프로젝트에 바로 할일 추가) ----
      const openGanttProjectContextMenu = (e, projId) => {
        const proj = Store.findParaEntity(projId);
        if (!proj) return;
        e.preventDefault();
        e.stopPropagation();
        if (!cardCtxMenuEl) {
          cardCtxMenuEl = document.createElement('div');
          cardCtxMenuEl.id = 'sb-card-ctx-menu';
          cardCtxMenuEl.className = 'sb-card-ctx-menu';
          document.body.appendChild(cardCtxMenuEl);
        }
        cardCtxMenuEl.innerHTML = `
          <div class="sb-ctx-head">🚀 ${esc(Store.getParaCode(proj) || 'P')} · ${esc(String(proj.name || '').slice(0, 22))}</div>
          <button type="button" class="sb-ctx-item" data-gp-act="add-task" style="font-weight:700; color:#4f46e5;">➕ 이 프로젝트에 할일 추가</button>
          <button type="button" class="sb-ctx-item" data-gp-act="open-detail">📂 프로젝트 상세 열기</button>
          <button type="button" class="sb-ctx-item" data-gp-act="edit-proj">⚙️ 프로젝트 속성 편집</button>
          <div class="sb-ctx-sep"></div>
          <button type="button" class="sb-ctx-item" data-gp-act="rename-proj">✏️ 이름 변경</button>
          <button type="button" class="sb-ctx-item" data-gp-act="delete-proj" style="color:#dc2626; font-weight:700;">🗑️ 삭제</button>
        `;
        cardCtxMenuEl.style.display = 'block';
        const menuW = cardCtxMenuEl.offsetWidth || 220;
        const menuH = cardCtxMenuEl.offsetHeight || 210;
        cardCtxMenuEl.style.left = `${Math.min(window.innerWidth - menuW - 8, Math.max(8, e.clientX))}px`;
        cardCtxMenuEl.style.top = `${Math.min(window.innerHeight - menuH - 8, Math.max(8, e.clientY))}px`;

        cardCtxMenuEl.querySelector('[data-gp-act="add-task"]')?.addEventListener('click', () => {
          closeCardCtxMenu();
          const rawTitle = prompt(`🚀 [${proj.name}]에 추가할 할일 제목을 입력하세요:\n(![장소명], #(261211)-#(261220), $행동명 지원 · 기본 일정: 오늘 · 현재시각~+1시간)`);
          if (!rawTitle || !rawTitle.trim()) return;
          const defWin = Store.getDefaultTaskTimeWindow ? Store.getDefaultTaskTimeWindow() : null;
          const todayYmd = defWin ? defWin.startDate : hooks.getTodayYMD();
          captureQuickMemo({
            title: rawTitle.trim(),
            cardRole: 'T',
            paraType: 'project',
            paraId: proj.id,
            startDate: todayYmd,
            endDate: todayYmd
          });
          ganttCollapsedIds.delete(proj.id);
          rerenderSelf();
        });
        cardCtxMenuEl.querySelector('[data-gp-act="open-detail"]')?.addEventListener('click', () => {
          closeCardCtxMenu();
          openProjectDetail(proj.id);
        });
        cardCtxMenuEl.querySelector('[data-gp-act="edit-proj"]')?.addEventListener('click', () => {
          closeCardCtxMenu();
          openProjectModal(proj, 'project');
        });
        cardCtxMenuEl.querySelector('[data-gp-act="rename-proj"]')?.addEventListener('click', () => {
          closeCardCtxMenu();
          const nextName = prompt('✏️ 프로젝트 새 이름을 입력하세요:', proj.name || '');
          if (!nextName || !nextName.trim() || nextName.trim() === proj.name) return;
          Store.saveStateForUndo?.();
          Store.renameParaEntity?.(proj.id, nextName.trim());
          hooks.saveAndRender();
          renderAll();
          hooks.showToast(`✏️ 프로젝트 이름이 "${nextName.trim()}"(으)로 변경되었습니다.`);
        });
        cardCtxMenuEl.querySelector('[data-gp-act="delete-proj"]')?.addEventListener('click', () => {
          closeCardCtxMenu();
          if (!confirm(`🗑️ "${proj.name}" 프로젝트를 삭제할까요?\n(연결된 카드는 삭제되지 않고 미배정 상태로 남습니다.)`)) return;
          Store.saveStateForUndo?.();
          Store.removeParaEntity?.(proj.id);
          hooks.saveAndRender();
          renderAll();
          hooks.showToast(`🗑️ "${proj.name}" 프로젝트가 삭제되었습니다.`);
        });
      };

      // Click & Right-click row -> open project/card or quick status context menu
      container.querySelectorAll('.sb-gantt-cell-row[data-gantt-id]').forEach((row) => {
        row.addEventListener('click', () => {
          if (suppressGanttClick) return;
          const kind = row.dataset.ganttKind;
          const id = row.dataset.ganttId;
          if (kind === 'project') {
            if (mode === 'project' && id === fixedProjectId) {
              const ent = Store.findParaEntity(id);
              if (ent) openProjectModal(ent, 'project');
            } else {
              openProjectDetail(id);
            }
          } else {
            const doc = Store.findNodeAndParent(id)?.node;
            if (doc) hooks.launchItemDirectly(doc);
          }
        });
        row.addEventListener('contextmenu', (e) => {
          const kind = row.dataset.ganttKind;
          const id = row.dataset.ganttId;
          if (kind === 'task' || kind === 'milestone') {
            openCardContextMenu(e, id);
          } else if (kind === 'project') {
            openGanttProjectContextMenu(e, id);
          }
        });
      });
    }

    function renderDashGanttWidget(container) {
      renderUnifiedGantt(container, { mode: 'dashboard' });
    }

    function renderDashWikiGraphWidget(container) {
      if (!container) return;
      const Wiki = window.BrainWiki;
      const allPages = Wiki ? Wiki.getAllPages() : [];
      if (allPages.length === 0) {
        container.innerHTML = `<div class="sb-empty-line"><span>등록된 나무위키 자료(S) 문서가 아직 없습니다.</span></div>`;
        return;
      }
      const resources = Store.getParaEntities('resource', { onlyActive: true });
      const palette = ['#6366f1', '#0ea5e9', '#10b981', '#f59e0b', '#ec4899', '#8b5cf6'];
      const catColorMap = new Map();
      resources.forEach((r, idx) => catColorMap.set(r.id, palette[idx % palette.length]));

      const graphNodes = allPages.slice(0, 22);
      const gw = 560, gh = 240, cx = gw / 2, cy = gh / 2;
      const posMap = new Map();
      graphNodes.forEach((p, i) => {
        const ring = i < 7 ? 0.52 : 0.90;
        const ang = (Math.PI * 2 * i) / Math.max(1, graphNodes.length) - Math.PI / 2;
        posMap.set(p.title.toLowerCase(), {
          p,
          x: cx + Math.cos(ang) * (gw * 0.40 * ring),
          y: cy + Math.sin(ang) * (gh * 0.39 * ring),
          color: catColorMap.get(p.categoryId) || '#64748b'
        });
      });
      const edgesSvg = [];
      let edgeCount = 0;
      graphNodes.forEach((p) => {
        const from = posMap.get(p.title.toLowerCase());
        if (!from) return;
        Wiki.extractWikiLinks(p.content).forEach((targetTitle) => {
          const to = posMap.get(targetTitle.toLowerCase());
          if (to && to !== from) {
            edgeCount++;
            edgesSvg.push(`<line x1="${from.x.toFixed(1)}" y1="${from.y.toFixed(1)}" x2="${to.x.toFixed(1)}" y2="${to.y.toFixed(1)}" stroke="rgba(148,163,184,0.45)" stroke-width="1.3" />`);
          }
        });
      });
      const nodesSvg = Array.from(posMap.values()).map(({ p, x, y, color }) => {
        const cites = Store.getDeliverableCitationCount(p.id);
        const r = Math.min(12, 6 + cites * 1.4);
        return `
          <g class="sb-dash-gnode" data-wgraph-page="${esc(p.id)}" data-dg-wiki="${esc(p.title)}" style="cursor:pointer;">
            <circle cx="${x.toFixed(1)}" cy="${y.toFixed(1)}" r="${r}" fill="${color}" stroke="#ffffff" stroke-width="1.5" />
            <text x="${x.toFixed(1)}" y="${(y + r + 11).toFixed(1)}" text-anchor="middle" class="sb-dash-glabel">${esc(p.title.slice(0, 12))}</text>
          </g>
        `;
      }).join('');

      container.innerHTML = `
        <svg class="sb-dash-graph-svg" viewBox="0 0 ${gw} ${gh}">
          ${edgesSvg.join('')}
          ${nodesSvg}
        </svg>
        <div class="sb-dash-graph-foot">
          <span>문서 ${allPages.length}개 · 상호참조 ${edgeCount}건</span>
          <span>노드 클릭 시 위키 바로 열기</span>
        </div>
      `;
      container.querySelectorAll('[data-wgraph-page]').forEach((g) => {
        g.addEventListener('click', () => {
          if (typeof window.openPersonalWikiWindow === 'function') {
            window.openPersonalWikiWindow(g.dataset.wgraphPage, true);
          }
        });
      });
      window.BrainWiki?.attachWikiCoreHover?.(container);
    }

    function renderDashProjectGraphWidget(container, projId) {
      if (!container) return;
      const proj = projId ? Store.findParaEntity(projId) : null;
      if (!proj) {
        container.innerHTML = `<div class="sb-empty-line"><span>표시할 프로젝트를 선택해 주세요.</span></div>`;
        return;
      }
      const rels = Store.getRelationsForNode(proj.id);
      const linkedDocs = [];
      const seen = new Set();
      (rels.all || []).forEach((x) => {
        if (x?.node?.type === 'doc' && hooks.isItemVisible(x.node) && !seen.has(x.node.id)) {
          seen.add(x.node.id);
          linkedDocs.push(x.node);
        }
      });

      const tasks = linkedDocs.filter((d) => { const r = Store.getCardRole(d); return r === 'T' || r === 'M'; }).slice(0, 10);
      const refs = linkedDocs.filter((d) => { const r = Store.getCardRole(d); return r === 'S' || r === 'R'; }).slice(0, 8);

      const gw = 560, gh = 240;
      const rootX = gw / 2, rootY = 34;
      const posMap = new Map();
      const edges = [];

      const placeRow = (list, yPos, colorFn) => {
        const n = list.length;
        if (n === 0) return;
        const padX = 52;
        const step = n === 1 ? 0 : (gw - padX * 2) / (n - 1);
        list.forEach((d, idx) => {
          const x = n === 1 ? gw / 2 : padX + step * idx;
          const y = yPos + (idx % 2 === 1 && n > 5 ? 16 : 0);
          posMap.set(d.id, { doc: d, x, y, color: colorFn(d) });
        });
      };

      placeRow(tasks, 118, (d) => (d.completed ? '#10b981' : (Store.getCardRole(d) === 'M' ? '#f59e0b' : '#3b82f6')));
      placeRow(refs, 198, (d) => (Store.getCardRole(d) === 'R' ? '#ec4899' : '#8b5cf6'));

      // Edges: Project -> Root tasks & Hierarchy parent -> child
      tasks.forEach((d) => {
        const cur = posMap.get(d.id);
        if (!cur) return;
        if (d.parentCardId && posMap.has(d.parentCardId)) {
          const par = posMap.get(d.parentCardId);
          edges.push(`<line x1="${par.x.toFixed(1)}" y1="${par.y.toFixed(1)}" x2="${cur.x.toFixed(1)}" y2="${cur.y.toFixed(1)}" stroke="#3b82f6" stroke-width="1.6" marker-end="url(#sb-pg-arrow)" />`);
        } else {
          edges.push(`<line x1="${rootX}" y1="${rootY + 12}" x2="${cur.x.toFixed(1)}" y2="${(cur.y - 10).toFixed(1)}" stroke="rgba(99,102,241,0.45)" stroke-width="1.3" />`);
        }
        // Horizontal 2D Workflow Step links (prev -> next)
        if (d.nextStepId && posMap.has(d.nextStepId)) {
          const nxt = posMap.get(d.nextStepId);
          edges.push(`<line x1="${cur.x.toFixed(1)}" y1="${cur.y.toFixed(1)}" x2="${nxt.x.toFixed(1)}" y2="${nxt.y.toFixed(1)}" stroke="#06b6d4" stroke-width="1.8" marker-end="url(#sb-pg-arrow)" />`);
        }
        // Legacy peer process links (⇄)
        (Array.isArray(d.peerProcessIds) ? d.peerProcessIds : []).forEach((pid) => {
          if (pid > d.id && posMap.has(pid)) {
            const peer = posMap.get(pid);
            edges.push(`<line x1="${cur.x.toFixed(1)}" y1="${cur.y.toFixed(1)}" x2="${peer.x.toFixed(1)}" y2="${peer.y.toFixed(1)}" stroke="#06b6d4" stroke-width="1.4" stroke-dasharray="4 3" />`);
          }
        });
        // Task -> Ref S/R docs
        Store.getTaskReferencedDocs(d.id).forEach((rd) => {
          if (posMap.has(rd.id)) {
            const target = posMap.get(rd.id);
            edges.push(`<line x1="${cur.x.toFixed(1)}" y1="${(cur.y + 8).toFixed(1)}" x2="${target.x.toFixed(1)}" y2="${(target.y - 8).toFixed(1)}" stroke="rgba(139,92,246,0.5)" stroke-width="1.2" stroke-dasharray="2 2" />`);
          }
        });
      });

      // Edges: Project -> unreferenced S/R docs
      refs.forEach((d) => {
        const cur = posMap.get(d.id);
        if (!cur) return;
        const hasTaskLink = tasks.some((t) => Store.getTaskReferencedDocs(t.id).some((rd) => rd.id === d.id));
        if (!hasTaskLink) {
          edges.push(`<line x1="${rootX}" y1="${rootY + 12}" x2="${cur.x.toFixed(1)}" y2="${(cur.y - 8).toFixed(1)}" stroke="rgba(148,163,184,0.3)" stroke-width="1" />`);
        }
      });

      const nodesSvg = Array.from(posMap.values()).map(({ doc, x, y, color }) => {
        const role = Store.getCardRole(doc);
        const title = String(doc.name || '').replace(/\.md$/i, '');
        return `
          <g class="sb-dash-gnode" data-pgraph-doc="${esc(doc.id)}" data-dg-card="${esc(title)}" style="cursor:pointer;">
            <circle cx="${x.toFixed(1)}" cy="${y.toFixed(1)}" r="9" fill="${color}" stroke="#ffffff" stroke-width="1.5" />
            <text x="${x.toFixed(1)}" y="${(y + 3).toFixed(1)}" text-anchor="middle" fill="#ffffff" font-size="8.5" font-weight="700">${esc(role)}</text>
            <text x="${x.toFixed(1)}" y="${(y + 20).toFixed(1)}" text-anchor="middle" class="sb-dash-glabel">${esc(title.slice(0, 11))}</text>
          </g>
        `;
      }).join('');

      container.innerHTML = `
        <svg class="sb-dash-graph-svg" viewBox="0 0 ${gw} ${gh}">
          <defs>
            <marker id="sb-pg-arrow" viewBox="0 0 10 10" refX="8" refY="5" markerWidth="5" markerHeight="5" orient="auto-start-reverse">
              <path d="M 0 1 L 10 5 L 0 9 z" fill="#3b82f6" />
            </marker>
          </defs>
          ${edges.join('')}
          <g class="sb-dash-gnode" id="sb-pgraph-root" style="cursor:pointer;">
            <rect x="${rootX - 68}" y="${rootY - 14}" width="136" height="26" rx="13" fill="#4f46e5" stroke="#c7d2fe" stroke-width="1.5" />
            <text x="${rootX}" y="${rootY + 3}" text-anchor="middle" fill="#ffffff" font-size="10.5" font-weight="700">${esc(proj.name.slice(0, 16))}</text>
          </g>
          ${nodesSvg}
        </svg>
        <div class="sb-dash-graph-foot">
          <span>할일·마일스톤 ${tasks.length} · 자료·산출물 ${refs.length}</span>
          <span>🔵 할일 · 🟣 자료 · 🩷 산출물 · ┄ 동급절차</span>
        </div>
      `;
      container.querySelector('#sb-pgraph-root')?.addEventListener('click', () => {
        selectedEntityId = proj.id;
        activeView = 'project-detail';
        renderAll();
      });
      container.querySelectorAll('[data-pgraph-doc]').forEach((g) => {
        g.addEventListener('click', () => {
          const doc = Store.findNodeAndParent(g.dataset.pgraphDoc)?.node;
          if (doc) openCardProps(doc);
        });
      });
      window.BrainWiki?.attachWikiCoreHover?.(container);
    }

    function renderProjectsTableInto(container, projects, compact = false) {
      if (!container) return;
      if (projects.length === 0) {
        container.innerHTML = `
          <div class="sb-empty-line">
            <span>아직 진행 중인 프로젝트가 없어요</span>
            <button type="button" class="sb-empty-cta" data-empty-create-proj="1">· 새 프로젝트 만들기</button>
          </div>
        `;
        container.querySelector('[data-empty-create-proj]')?.addEventListener('click', () => openProjectModal(null, 'project'));
        return;
      }

      // Sort hierarchically (Lv.1 parent followed immediately by Lv.2/Lv.3 children)
      const projMap = new Map(projects.map((p) => [p.id, p]));
      const childrenByParent = new Map();
      const roots = [];
      projects.forEach((p) => {
        if (p.parentProjectId && projMap.has(p.parentProjectId)) {
          if (!childrenByParent.has(p.parentProjectId)) childrenByParent.set(p.parentProjectId, []);
          childrenByParent.get(p.parentProjectId).push(p);
        } else {
          roots.push(p);
        }
      });
      const countDescProjs = (pid, seen = new Set()) => {
        const kids = childrenByParent.get(pid) || [];
        let total = 0;
        kids.forEach((k) => {
          if (seen.has(k.id)) return;
          seen.add(k.id);
          total += 1 + countDescProjs(k.id, seen);
        });
        return total;
      };
      // Collect visible subtree per root so each top-level group renders as its own clean bordered card
      const collectSubtree = (root) => {
        const out = [];
        const walkSub = (p, visited = new Set()) => {
          if (!p || visited.has(p.id)) return;
          visited.add(p.id);
          out.push(p);
          if (childrenByParent.has(p.id) && !collapsedProjIds.has(p.id)) {
            childrenByParent.get(p.id).forEach((child) => walkSub(child, visited));
          }
        };
        walkSub(root);
        return out;
      };

      const PROJ_GRP_MODE_KEY = 'sb_proj_group_mode_v1';
      let projGroupMode = 'default';
      try { projGroupMode = localStorage.getItem(PROJ_GRP_MODE_KEY) === 'custom' ? 'custom' : 'default'; } catch (_) {}

      // Respect manual L1 sortOrder
      roots.sort((a, b) => {
        const sa = Number.isFinite(Number(a.sortOrder)) ? Number(a.sortOrder) : (Number(a.paraNumber || 0) * 100);
        const sb = Number.isFinite(Number(b.sortOrder)) ? Number(b.sortOrder) : (Number(b.paraNumber || 0) * 100);
        return sa - sb;
      });

      const parentProjIds = Array.from(childrenByParent.keys());
      const allCollapsed = parentProjIds.length > 0 && parentProjIds.every((id) => collapsedProjIds.has(id));

      const renderOneProjRow = (p, isCardHead = false) => {
        const dday = computeDdayInfo(p.dueDate);
        const isHold = p.status === 'hold';
        const prog = Math.max(0, Math.min(100, Number(p.progress || 0)));
        const linkedCnt = getLinkedCount(p.id);
        const code = Store.getParaCode(p);
        const lv = Store.getProjectLevel(p.id);
        const hasKids = (childrenByParent.get(p.id) || []).length > 0;
        const isFolded = hasKids && collapsedProjIds.has(p.id);
        const foldedCnt = isFolded ? countDescProjs(p.id) : 0;
        const nextProj = p.nextProjectId ? Store.findParaEntity?.(p.nextProjectId) : null;
        const lifeGoal = p.lifeGoalId ? Store.getLifeGoalById?.(p.lifeGoalId) : null;
        const subIndentPx = isCardHead ? 0 : (lv <= 2 ? 0 : (lv - 2) * 20);
        const tagCol = isCardHead ? (p.color || Store.getTagColor?.(p.tagLabel) || '') : '';
        const tagChipStyle = tagCol ? ` style="border:1px solid ${esc(tagCol)}; color:${esc(tagCol)}; background:color-mix(in srgb, ${esc(tagCol)} 10%, var(--bg-surface));"` : '';
        return `
          <div class="sb-proj-row ${isCardHead ? 'sb-proj-card-head-row' : 'sb-proj-sub-row'} is-lv-${Math.min(4, lv)}${p.isImportant ? ' is-important-proj' : ''}" draggable="true" data-pid="${esc(p.id)}" data-is-l1="${isCardHead ? '1' : '0'}" style="${subIndentPx > 0 ? `margin-left:${subIndentPx}px;` : ''}">
            <div class="sb-proj-name-wrap">
              ${hasKids
                ? `<button type="button" class="sb-proj-fold-btn" data-pact="toggle-fold" title="${isFolded ? '하위 할일 펼치기' : '하위 할일 접기'}">${isFolded ? '▸' : '▾'}</button>`
                : (lv > 1 ? `<span class="sb-sub-arrow">↳</span>` : `<span class="sb-proj-fold-spacer"></span>`)}
              <button type="button" class="sb-proj-name-btn" data-pact="detail" title="클릭하여 열기 · 우클릭하여 그룹/태그/테두리 색 지정 · 드래그하여 위아래 정렬 또는 하위 편입">
                ${p.isImportant ? `<span class="sb-proj-star-mark" title="중요">★</span>` : ''}
                ${isCardHead ? `<span class="sb-comp-badge is-project" title="프로젝트 컴포넌트 (Lv.${lv})">프로젝트</span>` : ''}
                <span class="sb-proj-name">${esc(p.name)}</span>
                <span class="sb-proj-meta-inline">
                  ${p.groupName && projGroupMode !== 'custom' ? `<span class="sb-proj-grp-chip">📁 ${esc(p.groupName)}</span>` : ''}
                  ${p.tagLabel ? `<span class="sb-tag-chip sb-tag-chip-inline"${tagChipStyle}>#${esc(p.tagLabel)}</span>` : ''}
                  ${projViewOpts.code ? `<span class="sb-proj-code-quiet">${esc(code)}</span>` : ''}
                  ${projViewOpts.level ? `<span class="sb-proj-lv-quiet is-lv-${Math.min(4, lv)}">L${lv}</span>` : ''}
                  ${isCardHead && lifeGoal ? `<span class="sb-proj-goal-quiet" title="인생 주요목표: ${esc(lifeGoal.title)}">🎯 ${esc(lifeGoal.title.slice(0, 10))}</span>` : ''}
                  ${foldedCnt > 0 ? `<span class="sb-proj-folded-cnt" title="접힌 하위 항목 ${foldedCnt}개">+${foldedCnt}</span>` : ''}
                  ${nextProj ? `<span class="sb-next-proc-pill" title="다음 연결 항목: ${esc(nextProj.name)}">→ ${esc(nextProj.name.slice(0, 12))}</span>` : ''}
                  ${projViewOpts.linkedCount && linkedCnt > 0 ? `<span class="sb-proj-linked-mini" title="연결된 할일 ${linkedCnt}건">${linkedCnt}</span>` : ''}
                </span>
              </button>
              ${lv > 1 ? `<button type="button" class="sb-mini-icon-act sb-proj-hover-act" data-pact="unnest" title="상하관계 해제 (최상위 독립)">⤴</button>` : ''}
            </div>
            <div class="sb-proj-prog-cell" data-pact="step-prog" title="클릭하여 진행도 +10% 조절">
              ${projViewOpts.progress ? `<div class="sb-prog-track"><div class="sb-prog-fill" style="width:${prog}%;"></div></div><span class="sb-prog-pct">${prog}%</span>` : `<span class="sb-muted-sm">—</span>`}
            </div>
            <div class="sb-proj-cell-center">
              ${projViewOpts.dday ? `<button type="button" class="sb-dday-pill${dday.urgent ? ' is-urgent' : ''}${dday.days === null ? ' is-empty' : ''}" data-pact="edit" title="마감일·속성 편집">${esc(dday.text)}</button>` : `<span class="sb-muted-sm">—</span>`}
            </div>
            <div class="sb-proj-cell-center">
              ${projViewOpts.status ? `<button type="button" class="sb-status-pill ${p.archived ? 'is-done' : (isHold ? 'is-hold' : 'is-active')}" data-pact="toggle-status" title="클릭하여 진행/대기 전환">${p.archived ? '완료' : (isHold ? '대기' : '진행')}</button>` : `<span class="sb-muted-sm">—</span>`}
            </div>
            <div class="sb-proj-act-cell">
              ${p.archived
                ? `<button type="button" class="sb-complete-link" data-pact="restore-arch">복원</button>`
                : `<button type="button" class="sb-complete-link" data-pact="complete" title="완료 처리 후 보관함 이동">완료</button>`}
            </div>
          </div>
        `;
      };

      const renderRootCard = (root) => {
        const subtree = collectSubtree(root);
        const head = subtree[0];
        const children = subtree.slice(1);
        const rootColor = root.color || Store.getTagColor?.(root.tagLabel) || '';
        const cardStyle = rootColor ? ` style="border-color:${esc(rootColor)} !important;"` : '';
        return `
          <div class="sb-proj-group-card${root.isImportant ? ' is-important-card' : ''}" data-root-pid="${esc(root.id)}"${cardStyle}>
            <div class="sb-proj-group-head${children.length > 0 ? ' has-children' : ''}">
              ${renderOneProjRow(head, true)}
            </div>
            ${children.length > 0 ? `
              <div class="sb-proj-group-body">
                ${children.map((c) => renderOneProjRow(c, false)).join('')}
              </div>
            ` : ''}
          </div>
        `;
      };

      const activeRoots = roots.filter((p) => p.status !== 'hold' && !p.archived);
      const pendingRoots = roots.filter((p) => p.status === 'hold' && !p.archived);
      const archivedRoots = roots.filter((p) => p.archived);
      const showGroupDividers = activeRoots.length > 0 && pendingRoots.length > 0;

      const renderRootsBodyHtml = () => {
        if (projGroupMode === 'custom') {
          const allVisibleRoots = [...activeRoots, ...pendingRoots, ...archivedRoots];
          const grpMap = new Map();
          allVisibleRoots.forEach((r) => {
            const gKey = String(r.groupName || r.tagLabel || '').trim() || '미분류';
            if (!grpMap.has(gKey)) grpMap.set(gKey, []);
            grpMap.get(gKey).push(r);
          });
          const keys = Array.from(grpMap.keys()).sort((a, b) => {
            if (a === '미분류') return 1;
            if (b === '미분류') return -1;
            return a.localeCompare(b, 'ko');
          });
          return keys.map((gName) => {
            const list = grpMap.get(gName) || [];
            return `
              <div class="sb-proj-grp-divider is-active"><span class="sb-grp-dot"></span><span>📁 ${esc(gName)}</span><span class="sb-grp-cnt">${list.length}</span></div>
              <div class="sb-proj-groups">${list.map(renderRootCard).join('')}</div>
            `;
          }).join('');
        }
        return `
          ${showGroupDividers ? `<div class="sb-proj-grp-divider is-active"><span class="sb-grp-dot"></span><span>진행 중</span><span class="sb-grp-cnt">${activeRoots.length}</span></div>` : ''}
          <div class="sb-proj-groups">
            ${activeRoots.map(renderRootCard).join('')}
          </div>
          ${showGroupDividers ? `<div class="sb-proj-grp-divider is-pending"><span class="sb-grp-dot"></span><span>대기 · 미진행</span><span class="sb-grp-cnt">${pendingRoots.length}</span></div>` : ''}
          ${pendingRoots.length > 0 ? `<div class="sb-proj-groups">${pendingRoots.map(renderRootCard).join('')}</div>` : ''}
          ${archivedRoots.length > 0 ? `<div class="sb-proj-groups">${archivedRoots.map(renderRootCard).join('')}</div>` : ''}
        `;
      };

      container.innerHTML = `
        <div class="sb-proj-unnest-zone" id="sb-proj-unnest-zone" style="display:none; padding:7px 10px; margin-bottom:8px; border:1.5px dashed #6366f1; border-radius:9px; background:rgba(99,102,241,0.08); color:#4f46e5; font-size:0.78rem; font-weight:700; text-align:center;">
          ⬆️ 여기로 드롭하면 상위에서 분리되어 최상위(L1)로 독립됩니다
        </div>
        <div class="sb-proj-table sb-proj-card-mode">
          <div class="sb-proj-thead">
            <span class="sb-proj-th-name">
              <span>할일 계층</span>
              <button type="button" class="sb-proj-fold-all-btn${projGroupMode === 'custom' ? ' is-active' : ''}" data-pact="toggle-group-mode" title="우클릭으로 지정한 그룹/태그별로 묶어 보기">${projGroupMode === 'custom' ? '📁 그룹핑 ON' : '📁 그룹핑'}</button>
              ${parentProjIds.length > 0 ? `<button type="button" class="sb-proj-fold-all-btn" data-pact="toggle-all-fold" title="하위 항목 전체 접기/펼치기">${allCollapsed ? '▸ 전체 펼치기' : '▾ 전체 접기'}</button>` : ''}
            </span>
            <span>진행도</span>
            <span class="sb-proj-cell-center">마감</span>
            <span class="sb-proj-cell-center">상태</span>
            <span class="sb-proj-act-cell">작업</span>
          </div>
          ${renderRootsBodyHtml()}
        </div>
      `;

      container.querySelector('[data-pact="toggle-group-mode"]')?.addEventListener('click', (e) => {
        e.stopPropagation();
        const nextMode = projGroupMode === 'custom' ? 'default' : 'custom';
        try { localStorage.setItem(PROJ_GRP_MODE_KEY, nextMode); } catch (_) {}
        renderProjectsTableInto(container, projects, compact);
      });

      container.querySelector('[data-pact="toggle-all-fold"]')?.addEventListener('click', (e) => {
        e.stopPropagation();
        if (allCollapsed) parentProjIds.forEach((id) => collapsedProjIds.delete(id));
        else parentProjIds.forEach((id) => collapsedProjIds.add(id));
        saveCollapsedProjIds();
        renderProjectsTableInto(container, projects, compact);
      });

      const unnestZone = container.querySelector('#sb-proj-unnest-zone');
      const theadDrop = container.querySelector('.sb-proj-thead');
      [unnestZone, theadDrop].forEach((zoneEl) => {
        if (!zoneEl) return;
        zoneEl.addEventListener('dragover', (e) => {
          if (!dragProjectId) return;
          e.preventDefault();
          zoneEl.classList.add('is-drag-over');
        });
        zoneEl.addEventListener('dragleave', () => zoneEl.classList.remove('is-drag-over'));
        zoneEl.addEventListener('drop', (e) => {
          e.preventDefault();
          zoneEl.classList.remove('is-drag-over');
          if (!dragProjectId) return;
          const dragged = Store.findParaEntity(dragProjectId);
          if (dragged && dragged.parentProjectId) {
            Store.setProjectParent(dragProjectId, '');
            hooks.saveAndRender();
            renderAll();
            hooks.showToast(`⤴ "${dragged.name}" 항목이 최상위(L1)로 독립되었습니다.`);
          }
        });
      });

      const clearAllDropVisuals = () => {
        container.querySelectorAll('.sb-proj-row, .sb-proj-group-card').forEach((el) => {
          el.classList.remove('is-drag-over', 'is-drop-before', 'is-drop-after');
        });
      };

      const reorderL1Roots = (draggedId, targetId, position) => {
        const dragged = Store.findParaEntity(draggedId);
        const target = Store.findParaEntity(targetId);
        if (!dragged || !target) return false;
        if (dragged.parentProjectId) Store.setProjectParent(draggedId, '');
        const orderedIds = roots.map((r) => r.id).filter((id) => id !== draggedId);
        const targetIdx = orderedIds.indexOf(targetId);
        if (targetIdx < 0) return false;
        const insertIdx = position === 'before' ? targetIdx : targetIdx + 1;
        orderedIds.splice(insertIdx, 0, draggedId);
        orderedIds.forEach((id, idx) => {
          Store.updateParaEntity(id, { sortOrder: (idx + 1) * 10 });
        });
        if (projGroupMode === 'custom' && target.groupName !== undefined) {
          Store.updateParaEntity(draggedId, { groupName: target.groupName || '' });
        }
        hooks.saveAndRender();
        renderAll();
        return true;
      };

      container.querySelectorAll('.sb-proj-row').forEach((row) => {
        const pid = row.dataset.pid;
        const ent = Store.findParaEntity(pid);
        if (!ent) return;
        const isL1Row = row.dataset.isL1 === '1';
        const groupCardEl = row.closest('.sb-proj-group-card');

        row.querySelector('[data-pact="toggle-fold"]')?.addEventListener('click', (e) => {
          e.stopPropagation();
          if (collapsedProjIds.has(pid)) collapsedProjIds.delete(pid);
          else collapsedProjIds.add(pid);
          saveCollapsedProjIds();
          renderProjectsTableInto(container, projects, compact);
        });

        row.addEventListener('dragstart', (e) => {
          dragProjectId = pid;
          row.classList.add('is-dragging');
          e.dataTransfer.effectAllowed = 'move';
          if (unnestZone && ent.parentProjectId) unnestZone.style.display = 'block';
        });
        row.addEventListener('dragend', () => {
          dragProjectId = null;
          row.classList.remove('is-dragging');
          if (unnestZone) { unnestZone.style.display = 'none'; unnestZone.classList.remove('is-drag-over'); }
          clearAllDropVisuals();
        });
        row.addEventListener('dragover', (e) => {
          e.preventDefault();
          if (!dragProjectId || dragProjectId === pid) return;
          clearAllDropVisuals();
          const rect = row.getBoundingClientRect();
          const relY = (e.clientY - rect.top) / Math.max(1, rect.height);
          if (isL1Row && relY < 0.32) {
            (groupCardEl || row).classList.add('is-drop-before');
            row.dataset.dropZone = 'before';
          } else if (isL1Row && relY > 0.68) {
            (groupCardEl || row).classList.add('is-drop-after');
            row.dataset.dropZone = 'after';
          } else {
            row.classList.add('is-drag-over');
            row.dataset.dropZone = 'nest';
          }
        });
        row.addEventListener('dragleave', () => {
          row.classList.remove('is-drag-over');
          groupCardEl?.classList.remove('is-drop-before', 'is-drop-after');
        });
        row.addEventListener('drop', (e) => {
          e.preventDefault();
          const zone = row.dataset.dropZone || 'nest';
          clearAllDropVisuals();
          if (!dragProjectId || dragProjectId === pid) return;
          if (isL1Row && (zone === 'before' || zone === 'after')) {
            reorderL1Roots(dragProjectId, pid, zone);
            return;
          }
          if (Store.setProjectParent(dragProjectId, pid)) {
            const childEnt = Store.findParaEntity(dragProjectId);
            hooks.saveAndRender();
            renderAll();
            hooks.showToast(`📂 "${childEnt?.name || ''}" → "${ent.name}" 하위(L${Store.getProjectLevel(dragProjectId)})로 편입됨`);
          }
        });

        row.querySelector('[data-pact="detail"]')?.addEventListener('click', () => {
          openProjectDetail(ent.id, 'cards');
        });
        row.querySelector('[data-pact="unnest"]')?.addEventListener('click', (e) => {
          e.stopPropagation();
          Store.setProjectParent(ent.id, '');
          hooks.saveAndRender();
          renderAll();
          hooks.showToast(`⤴ "${ent.name}" 상하관계가 해제되어 Lv.1이 되었습니다.`);
        });
        row.querySelectorAll('[data-pact="edit"]').forEach((b) => {
          b.addEventListener('click', () => openProjectModal(ent, 'project'));
        });
        row.querySelector('[data-pact="step-prog"]')?.addEventListener('click', () => {
          const stats = Store.getProjectTaskStats ? Store.getProjectTaskStats(ent.id) : { done: 0, total: 0, progress: Number(ent.progress || 0) };
          Store.recalcProjectProgress?.(ent.id, { persist: true });
          renderAll();
          hooks.showToast(`📊 "${ent.name}" 진행률은 완료된 할 일 비율(${stats.done}/${stats.total} · ${stats.progress}%)로 자동 계산됩니다.`);
        });
        row.querySelector('[data-pact="toggle-status"]')?.addEventListener('click', () => {
          const nextStatus = ent.status === 'hold' ? 'active' : 'hold';
          Store.updateParaEntity(ent.id, { status: nextStatus });
          hooks.saveAndRender();
          renderAll();
          hooks.showToast(`"${ent.name}" 상태: ${nextStatus === 'hold' ? '보류' : '진행'}`);
        });
        row.querySelector('[data-pact="restore-arch"]')?.addEventListener('click', () => {
          Store.archiveParaEntity(ent.id, false);
          hooks.saveAndRender();
          renderAll();
          hooks.showToast(`"${ent.name}" 진행중 프로젝트로 복원되었습니다.`);
        });
        row.querySelector('[data-pact="complete"]')?.addEventListener('click', () => {
          if (projectWorkspace) {
            projectWorkspace.openProjectCompleteModal(ent, () => renderAll());
          } else {
            Store.completeAndArchiveProject(ent.id);
            hooks.saveAndRender();
            renderAll();
            hooks.showToast(`"${ent.name}" 완료 후 보관함(Archives)으로 보냈습니다.`);
          }
        });
      });
    }

    // Shared recursive sub-card renderer for Dashboard Top 3 & Inbox
    function renderSubCardsTreeHtml(parentDocId, depth = 1, visited = new Set()) {
      if (visited.has(parentDocId) || depth > 4) return '';
      const nextVis = new Set(visited);
      nextVis.add(parentDocId);
      const kids = Store.getSubCards(parentDocId, hooks.isItemVisible);
      if (kids.length === 0) return '';

      return kids.map((child) => {
        const subKids = Store.getSubCards(child.id, hooks.isItemVisible);
        const hasSub = subKids.length > 0;
        const isExp = expandedDashIds.has(child.id);
        const role = Store.getCardRole(child);
        const cleanTitle = String(child.name || '').replace(/\.md$/i, '');
        const primaryNa = getPrimaryNextAction(child);
        const subNa = (primaryNa && primaryNa !== cleanTitle) ? primaryNa : '';
        return `
          <div class="sb-dash-subcard-row${child.completed ? ' is-done' : ''}" data-subdoc-id="${esc(child.id)}" data-parentdoc-id="${esc(parentDocId)}" style="padding-left:${depth * 18}px">
            <span class="sb-sub-arrow">↳</span>
            ${hasSub
              ? `<button type="button" class="sb-tree-toggle sb-tree-toggle-xs" data-sact="toggle-sub" title="${isExp ? '하위 접기' : '하위 펼치기'}">${isExp ? '−' : '+'}</button>`
              : ''}
            <button type="button" class="sb-checkbox-box sb-checkbox-xs${child.completed ? ' is-checked' : ''}" data-sact="complete" title="${child.completed ? '완료 취소' : '완료 처리'}">${child.completed ? svg('check', 10) : ''}</button>
            <span class="sb-role-pill-xs is-role-${role.toLowerCase()}" data-sact="cycle-role" title="클릭하여 자료형태 변경">${role}</span>
            <div class="sb-subcard-text-col" data-sact="open" title="클릭하여 카드 속성 열기">
              <button type="button" class="sb-subcard-title" data-sact="open">${esc(cleanTitle)}</button>
              ${subNa ? `<div class="sb-card-sub-na">▶ ${esc(subNa)}</div>` : ''}
            </div>
            <div class="sb-subcard-acts">
              <button type="button" class="sb-mini-icon-act${child.isTodayCore ? ' is-star-on' : ''}" data-sact="toggle-core" title="오늘의 핵심 토글">${child.isTodayCore ? '★' : '☆'}</button>
              <button type="button" class="sb-mini-icon-act" data-sact="add-sub" title="하위 카드 추가">+</button>
              <button type="button" class="sb-mini-icon-act" data-sact="unlink" title="상위 할일 연결 취소">⤴</button>
              <button type="button" class="sb-mini-icon-act is-del" data-sact="del" title="카드 삭제">✕</button>
            </div>
          </div>
          ${inlineSubTargetId === child.id ? renderInlineDashSubFormHtml(child.id, depth + 1) : ''}
          ${hasSub && isExp ? renderSubCardsTreeHtml(child.id, depth + 1, nextVis) : ''}
        `;
      }).join('');
    }

    function renderInlineDashSubFormHtml(parentId, depth = 1) {
      return `
        <form class="sb-inline-sub-form sb-inline-sub-compact" data-dash-sub-parent="${esc(parentId)}" style="margin-left:${depth * 18}px">
          <span class="sb-sub-arrow">↳</span>
          <input type="text" class="sb-field-input sb-sub-title-inp" placeholder="하위 카드 제목..." required>
          <select class="sb-field-select sb-sub-role-sel">
            <option value="T">T</option>
            <option value="S">S</option>
            <option value="R">R</option>
          </select>
          <button type="submit" class="sb-btn-primary-sm">추가</button>
          <button type="button" class="sb-btn-subtle" data-cancel-dash-sub="1">취소</button>
        </form>
      `;
    }

    function bindSubCardEvents(container) {
      container.querySelectorAll('.sb-dash-subcard-row[data-subdoc-id]').forEach((row) => {
        const child = Store.findNodeAndParent(row.dataset.subdocId)?.node;
        if (!child) return;
        row.querySelector('[data-sact="toggle-sub"]')?.addEventListener('click', (e) => {
          e.stopPropagation();
          if (expandedDashIds.has(child.id)) expandedDashIds.delete(child.id);
          else expandedDashIds.add(child.id);
          renderAll();
        });
        row.querySelectorAll('[data-sact="open"]').forEach((el) => {
          el.addEventListener('click', (e) => { e.stopPropagation(); openCardProps(child); });
        });
        row.querySelector('[data-sact="unlink"]')?.addEventListener('click', (e) => {
          e.stopPropagation();
          const pid = row.dataset.parentdocId || child.parentCardId || '';
          Store.unlinkSubCard?.(pid, child.id);
          hooks.saveAndRender();
          renderAll();
          hooks.showToast('⤴ 상위·하위 할일 연결이 취소되었습니다.');
        });
        row.querySelector('[data-sact="cycle-role"]')?.addEventListener('click', (e) => {
          e.stopPropagation();
          const cur = Store.getCardRole(child);
          const next = cur === 'T' ? 'S' : (cur === 'S' ? 'R' : 'T');
          Store.setCardRole(child, next);
          hooks.saveAndRender();
          renderAll();
        });
        row.querySelector('[data-sact="toggle-core"]')?.addEventListener('click', (e) => {
          e.stopPropagation();
          const next = !child.isTodayCore;
          const ok = Store.setCardTodayCore(child, next);
          if (!ok && next) {
            hooks.showToast('오늘의 핵심은 최대 3개까지만 등록할 수 있습니다.');
            return;
          }
          hooks.saveAndRender();
          renderAll();
        });
        row.querySelector('[data-sact="add-sub"]')?.addEventListener('click', (e) => {
          e.stopPropagation();
          inlineSubTargetId = inlineSubTargetId === child.id ? null : child.id;
          expandedDashIds.add(child.id);
          renderAll();
          container.querySelector('.sb-sub-title-inp')?.focus();
        });
        row.querySelector('[data-sact="complete"]')?.addEventListener('click', (e) => {
          e.stopPropagation();
          if (child.completed) {
            child.completed = false;
            child.completedAt = 0;
            Store.touchNode(child);
            hooks.saveAndRender();
            Store.notifyDocCompletionChanged?.(child);
            renderAll();
          } else if (Store.getCardRole(child) === 'T' && projectWorkspace) {
            projectWorkspace.openTaskCompletionModal(child);
          } else {
            child.completed = true;
            child.completedAt = Date.now();
            Store.touchNode(child);
            hooks.saveAndRender();
            Store.notifyDocCompletionChanged?.(child);
            renderAll();
          }
        });
        row.querySelector('[data-sact="del"]')?.addEventListener('click', (e) => {
          e.stopPropagation();
          if (deleteCardNode(child)) hooks.showToast('하위 카드가 삭제되었습니다.');
        });
      });

      container.querySelectorAll('.sb-inline-sub-form[data-dash-sub-parent]').forEach((form) => {
        form.addEventListener('submit', (e) => {
          e.preventDefault();
          const pDoc = Store.findNodeAndParent(form.dataset.dashSubParent)?.node;
          const title = form.querySelector('.sb-sub-title-inp')?.value || '';
          const role = form.querySelector('.sb-sub-role-sel')?.value || 'T';
          if (!pDoc || !title.trim()) return;
          inlineSubTargetId = null;
          captureQuickMemo({ title, body: `# ${title.trim()}\n\n`, cardRole: role, parentDoc: pDoc });
        });
        form.querySelector('[data-cancel-dash-sub]')?.addEventListener('click', () => {
          inlineSubTargetId = null;
          renderAll();
        });
      });
    }

    function filterOutParentsWhenChildPresent(docs = []) {
      const idSet = new Set(docs.map((d) => d?.id).filter(Boolean));
      const docMap = new Map(docs.filter(Boolean).map((d) => [d.id, d]));

      // 1) 상위 레벨과 하위 레벨이 함께 있으면 상위 숨김 (하위 레벨만 표시)
      const parentsWithChildInList = new Set();
      docs.forEach((d) => {
        if (d?.parentCardId && idSet.has(d.parentCardId)) {
          parentsWithChildInList.add(d.parentCardId);
        }
      });
      const leafDocs = docs.filter((d) => d && !parentsWithChildInList.has(d.id));
      const leafMap = new Map(leafDocs.map((d) => [d.id, d]));

      // 2) 같은 상위를 갖는 하위 2개 이상:
      //    - 순서가 정해져 있지 않은(병렬) 하위들은 모두 함께 표시
      //    - 직렬 순서(prevStepId -> nextStepId)가 정해져 있고 선행 단계가 아직 미완료면 선행 단계만 표시
      return leafDocs.filter((d) => {
        const prevId = d.prevStepId || '';
        if (!prevId) return true;
        const prevInList = leafMap.get(prevId) || docMap.get(prevId);
        if (prevInList && !prevInList.completed) return false;
        return true;
      });
    }

    function renderHomeExternalAppsInto(container, supaCards = []) {
      if (!container) return;
      const Supa = global.BrainSupabaseDailyCards;
      const Ext = global.BrainExternalAppSync;
      const list = Array.isArray(supaCards) ? supaCards : [];
      if (!list.length) {
        const cfgOk = Supa?.isConfigured?.();
        container.innerHTML = `<div class="sb-today-sub-empty">${cfgOk ? '오늘 연동된 외부 앱 카드가 없습니다.' : '외부 앱 연동 미설정 · 설정에서 Supabase 토큰을 입력해 주세요.'}</div>`;
        return;
      }

      const extSettings = Ext?.getSettings ? Ext.getSettings() : { externalViewMode: 'group_by_app', compactSingleCardHeader: false, autoCollapseOnAllDone: false };
      const viewMode = extSettings.externalViewMode === 'timeline' ? 'timeline' : 'group_by_app';
      const gcalSum = Ext?.getGcalSyncSummary ? Ext.getGcalSyncSummary() : { enabled: false };

      const renderOneExtCard = (card, meta) => {
        const isDone = card.status === 'done' || card.completed;
        const subtitle = Supa?.getPayloadSubtitle ? Supa.getPayloadSubtitle(card) : '';
        const hasLink = Supa?.isSafeDeepLink ? Supa.isSafeDeepLink(card.deep_link) : false;
        const syncEntry = Ext?.getSyncEntry ? Ext.getSyncEntry(card.id) : null;
        const mdDocId = syncEntry?.mdCardId || '';
        const hasMdDoc = Boolean(mdDocId && Store.findNodeAndParent?.(mdDocId)?.node);
        const startHM = card.start_time ? (String(card.start_time).match(/(\d{1,2}:\d{2})/)?.[1] || '') : '';
        const styleAttr = `style="--ext-color:${esc(meta.colorHex)}; --ext-tint:${esc(meta.tintRgba)}; --ext-border:${esc(meta.borderRgba)};"`;
        return `
          <div class="sb-today-sub-row is-external-card${isDone ? ' is-ext-done' : ''}" draggable="false" ${styleAttr} data-supa-card-id="${esc(card.id)}" title="${hasLink ? `${esc(meta.displayName)}에서 열기` : `${esc(meta.displayName)} 연동 카드`}">
            <div class="sb-today-sub-headrow">
              <button type="button" class="sb-checkbox-box sb-checkbox-xs${isDone ? ' is-checked' : ''}" data-supa-act="toggle" title="${isDone ? '완료 해제 (MD 상태: reopened)' : '완료 처리 (MD 등록 · 동기화)'}">${isDone ? svg('check', 10) : ''}</button>
              <div class="sb-today-sub-main" data-supa-act="open">
                <div class="sb-today-sub-top">
                  <span class="sb-ext-source-badge" style="color:${esc(meta.colorHex)}; background:${esc(meta.tintStrongRgba)}; border-color:${esc(meta.borderRgba)};" title="출처 앱: ${esc(meta.appId)}">${esc(meta.icon)} ${esc(meta.displayName)}</span>
                  ${card.category ? `<span class="sb-ext-cat-badge">${esc(card.category)}</span>` : ''}
                  <span class="sb-today-sub-title${isDone ? ' is-done-strike' : ''}">${esc(card.title)}</span>
                  ${startHM ? `<span class="sb-top3-time">${esc(startHM)}</span>` : ''}
                  ${hasMdDoc ? `<button type="button" class="sb-ext-md-pill" data-supa-act="open-md" data-md-id="${esc(mdDocId)}" title="등록된 MD 카드 열기">MD</button>` : ''}
                </div>
                ${subtitle ? `<div class="sb-card-sub-na">${esc(subtitle)}</div>` : ''}
              </div>
              ${hasLink ? `<button type="button" class="sb-ext-deeplink-btn" style="color:${esc(meta.colorHex)}; border-color:${esc(meta.borderRgba)};" data-supa-act="deeplink" title="원본 앱에서 열기">↗</button>` : ''}
            </div>
          </div>
        `;
      };

      if (viewMode === 'timeline') {
        const sorted = Ext?.sortCardsForTimeline ? Ext.sortCardsForTimeline(list) : list;
        container.innerHTML = sorted.map((card) => {
          const meta = Ext?.getAppMeta ? Ext.getAppMeta(card.source_app, card) : { appId: 'external_default', displayName: card.source_app || '외부 앱', icon: '⚡', colorHex: '#0D9488', tintRgba: 'rgba(13,148,136,0.08)', tintStrongRgba: 'rgba(13,148,136,0.14)', borderRgba: 'rgba(13,148,136,0.35)' };
          return renderOneExtCard(card, meta);
        }).join('');
      } else {
        const groups = Ext?.groupCardsByApp ? Ext.groupCardsByApp(list) : [];
        container.innerHTML = groups.map((g) => {
          const meta = g.meta;
          const isCompactSingle = Boolean(extSettings.compactSingleCardHeader && g.totalCount === 1);
          const autoCol = Boolean(extSettings.autoCollapseOnAllDone && g.allDone && !global.BrainExternalAppSync?.getRegisteredApps?.().find((a) => a.appId === g.appId)?.autoCollapsedHandled);
          const isCollapsed = Boolean(meta.collapsed || autoCol);
          const summaryTxt = g.summaryLabel || `${g.doneCount}/${g.totalCount} · ${Ext?.formatDurationKo ? Ext.formatDurationKo(g.totalDurationMinutes || 0) : '0분'}`;
          const isFocused = Boolean(g.isFocus || meta.isFocus);
          const syncIcon = !gcalSum.enabled ? '' : (g.syncStatus === 'synced' ? '<span class="sb-ext-gcal-ico is-synced" title="Google Calendar 동기화됨">📅</span>' : (g.syncStatus === 'error' ? '<span class="sb-ext-gcal-ico is-error" title="Google Calendar 오류">⚠️</span>' : '<span class="sb-ext-gcal-ico is-pending" title="Google Calendar 동기화 대기">⏳</span>'));
          return `
            <div class="sb-ext-app-group${isCollapsed ? ' is-collapsed' : ''}${isCompactSingle ? ' is-compact-single' : ''}${isFocused ? ' is-focus-group' : ''}" data-ext-group="${esc(g.appId)}" style="--ext-color:${esc(meta.colorHex)}; --ext-tint:${esc(meta.tintRgba)}; --ext-border:${esc(meta.borderRgba)};">
              <div class="sb-ext-group-head" role="button" tabindex="0" aria-expanded="${isCollapsed ? 'false' : 'true'}" data-ext-group-toggle="${esc(g.appId)}" data-all-done="${g.allDone ? '1' : '0'}">
                <span class="sb-ext-group-left">
                  <span class="sb-ext-app-dot" style="background:${esc(meta.colorHex)};"></span>
                  <span class="sb-ext-group-ico">${esc(meta.icon)}</span>
                  <span class="sb-ext-group-name">${esc(meta.displayName)}</span>
                  <span class="sb-ext-group-cnt" style="color:${esc(meta.colorHex)}; background:${esc(meta.tintStrongRgba)};" title="완료/전체 · 총 소요시간">${esc(summaryTxt)}</span>
                  ${syncIcon}
                </span>
                <span class="sb-ext-group-right">
                  <button type="button" class="sb-ext-focus-btn${isFocused ? ' is-active' : ''}" data-ext-group-focus="${esc(g.appId)}" title="${isFocused ? '중점업무에서 해제' : '이 외부 앱 탭을 중점업무로 지정'}" aria-label="중점업무 토글">${isFocused ? '⭐' : '☆'}</button>
                  <span class="sb-ext-group-chev" aria-hidden="true">${isCollapsed ? '▸' : '▾'}</span>
                </span>
              </div>
              <div class="sb-sec-collapse-wrap">
                <div class="sb-sec-collapse-inner sb-ext-group-body">
                  ${g.cards.map((c) => renderOneExtCard(c, meta)).join('')}
                </div>
              </div>
            </div>
          `;
        }).join('');

        container.querySelectorAll('[data-ext-group-focus]').forEach((btn) => {
          btn.addEventListener('click', (e) => {
            e.stopPropagation();
            const appId = btn.dataset.extGroupFocus;
            if (!appId || !Ext?.toggleAppGroupFocus) return;
            const next = Ext.toggleAppGroupFocus(appId);
            hooks.showToast?.(next?.isFocus ? `⭐ [${next.displayName || appId}] 탭을 중점업무로 지정했습니다.` : `[${next?.displayName || appId}] 탭을 중점업무에서 해제했습니다.`);
            renderAll();
          });
        });

        container.querySelectorAll('[data-ext-group-toggle]').forEach((head) => {
          const toggleFn = () => {
            const appId = head.dataset.extGroupToggle;
            const allDone = head.dataset.allDone === '1';
            if (!appId || !Ext?.toggleAppGroupCollapsed) return;
            Ext.toggleAppGroupCollapsed(appId, allDone);
            renderHomeExternalAppsInto(container, list);
          };
          head.addEventListener('click', (e) => {
            if (e.target.closest('[data-ext-group-focus]')) return;
            e.stopPropagation();
            toggleFn();
          });
          head.addEventListener('keydown', (e) => {
            if (e.target.closest('[data-ext-group-focus]')) return;
            if (e.key === 'Enter' || e.key === ' ') { e.preventDefault(); toggleFn(); }
          });
        });
      }

      // Bind external card interactions (drag isolated, completion -> MD pipeline + GCal)
      container.querySelectorAll('.sb-today-sub-row[data-supa-card-id]').forEach((row) => {
        const cardId = row.dataset.supaCardId;
        const card = Supa?.getCardById?.(cardId);
        if (!card) return;
        row.querySelector('[data-supa-act="toggle"]')?.addEventListener('click', async (e) => {
          e.stopPropagation();
          if (Ext?.completeExternalCard) {
            await Ext.completeExternalCard(card);
          } else {
            await Supa.toggleCardStatus(cardId);
          }
        });
        row.querySelector('[data-supa-act="open-md"]')?.addEventListener('click', (e) => {
          e.stopPropagation();
          const mdId = e.currentTarget?.dataset?.mdId;
          const doc = mdId ? Store.findNodeAndParent?.(mdId)?.node : null;
          if (doc) hooks.launchItemDirectly(doc);
        });
        const openHandler = (e) => {
          e.stopPropagation();
          if (Supa.isSafeDeepLink?.(card.deep_link)) {
            Supa.openDeepLink(card);
          }
        };
        row.querySelector('[data-supa-act="deeplink"]')?.addEventListener('click', openHandler);
        row.querySelector('[data-supa-act="open"]')?.addEventListener('click', openHandler);
      });
    }

    function renderHomeTodayTasksInto(container, todayDocs = []) {
      if (!container) return;
      const projFilteredDocs = filterTodayDocsByProjects(todayDocs);
      const dedupedTodayDocs = filterOutParentsWhenChildPresent(projFilteredDocs);

      if (!dedupedTodayDocs || dedupedTodayDocs.length === 0) {
        if (todayProjFilterIds.size > 0 && todayDocs.length > 0) {
          container.innerHTML = `<div class="sb-today-sub-empty">선택한 프로젝트에 해당하는 오늘 할일이 없습니다. <button type="button" class="sb-link-btn" data-tpf-reset="1" style="margin-left:6px;">전체 보기</button></div>`;
          container.querySelector('[data-tpf-reset]')?.addEventListener('click', () => {
            todayProjFilterIds.clear();
            saveTodayProjFilterIds();
            renderAll();
          });
        } else {
          container.innerHTML = `<div class="sb-today-sub-empty">오늘 예정된 할일이 없습니다.</div>`;
        }
        return;
      }
      const activeProjs = getActiveProjects();
      const renderOneTodayRow = (doc, l1Meta, { grouped = false } = {}) => {
        const { headline: displayHeadline, subNaText } = resolveCardTitleAndSub(doc, todayTaskMetaOpts);
        const metaHtml = renderTop3MetaLineHtml(doc, hooks.getTodayYMD(), todayTaskMetaOpts);
        const hierHtml = renderTop3HierarchyTextHtml(doc, todayTaskMetaOpts);
        const isCompact = !subNaText && !metaHtml && !hierHtml;
        const rowStyle = l1Meta?.l1Color
          ? ` style="--l1-color:${esc(l1Meta.l1Color)}; border-left:${grouped ? '3px' : '4px'} solid ${esc(l1Meta.l1Color)}; background:color-mix(in srgb, ${esc(l1Meta.l1Color)} ${grouped ? '5%' : '7%'}, var(--bg-surface, transparent));"`
          : '';
        return `
          <div class="sb-today-sub-row${isCompact ? ' is-compact-row' : ''}${hierHtml ? ' has-hier' : ''}${l1Meta ? ' has-l1-color' : ''}"${rowStyle} draggable="true" data-tdoc="${esc(doc.id)}" title="${l1Meta ? `[L1: ${esc(l1Meta.l1Name)}] ` : ''}클릭하여 카드 속성 보기 · 드래그하여 구글 캘린더 배치">
            <div class="sb-today-sub-headrow">
              <button type="button" class="sb-checkbox-box sb-checkbox-xs${doc.completed ? ' is-checked' : ''}" data-tact="complete" title="완료 처리">${doc.completed ? svg('check', 10) : ''}</button>
              <div class="sb-today-sub-main" data-tact="open">
                <div class="sb-today-sub-top">
                  ${(!grouped && l1Meta?.l1Color) ? `<span class="sb-today-l1-dot" style="background:${esc(l1Meta.l1Color)};" title="L1: ${esc(l1Meta.l1Name)}"></span>` : ''}
                  ${doc.isTodayCore ? `<span class="sb-core-dot-star">★</span>` : ''}
                  <span class="sb-today-sub-title">${esc(displayHeadline)}</span>
                  ${todayTaskMetaOpts.time && (doc.startTime || doc.coreTime) ? `<span class="sb-top3-time">${esc(formatKoreanTime(doc.startTime || doc.coreTime))}</span>` : ''}
                </div>
                ${subNaText ? `<div class="sb-card-sub-na">▶ ${esc(subNaText)}</div>` : ''}
                ${metaHtml}
              </div>
              <button type="button" class="sb-move-day-btn" data-tact="move-day" title="${todayTasksDayOffset === 1 ? '오늘 할일로 이동' : '내일 할일로 이동'}">${todayTasksDayOffset === 1 ? '←오늘' : '내일→'}</button>
              <button type="button" class="sb-mini-icon-act${doc.isTodayCore ? ' is-star-on' : ''}" data-tact="toggle-core" title="${doc.isTodayCore ? '주요업무(오늘의 핵심)에서 내리기' : '주요업무(오늘의 핵심)로 올리기'}">${doc.isTodayCore ? '★' : '☆'}</button>
            </div>
            ${hierHtml}
          </div>
        `;
      };

      let nativeHtml = '';
      if (dedupedTodayDocs && dedupedTodayDocs.length > 0) {
        if (todayProjGroupMode && global.BrainViewEngine?.buildTodayTasksProjectTree) {
          const tree = global.BrainViewEngine.buildTodayTasksProjectTree(dedupedTodayDocs, activeProjs);
          const renderGroupNode = (node) => {
            const isCollapsed = todayProjGroupCollapsed.has(node.id);
            const lv = Math.min(node.level, 3);
            const l1Color = node.l1Color || '#4f46e5';
            const headStyle = lv === 1
              ? ` style="border-left:4px solid ${esc(l1Color)}; background:color-mix(in srgb, ${esc(l1Color)} 11%, var(--bg-surface, transparent));"`
              : ` style="border-left:3px solid ${esc(l1Color)}88; background:color-mix(in srgb, ${esc(l1Color)} 5%, var(--bg-surface, transparent));"`;
            const bodyStyle = lv >= 1 ? ` style="border-left:2px solid ${esc(l1Color)}33;"` : '';
            return `
              <div class="sb-tg-node sb-tg-lv${lv}${isCollapsed ? ' is-collapsed' : ''}">
                <div class="sb-tg-head"${headStyle} data-tg-toggle="${esc(node.id)}" title="${isCollapsed ? '클릭하여 펼치기' : '클릭하여 접기'}">
                  <button type="button" class="sb-tg-exp-btn" data-tg-toggle="${esc(node.id)}" aria-label="${isCollapsed ? '펼치기' : '접기'}">${isCollapsed ? '+' : '−'}</button>
                  <span class="sb-tg-lv-pill" style="background:${esc(l1Color)}22; color:${esc(l1Color)};">L${node.level}</span>
                  <span class="sb-tg-name">${esc(node.proj.name)}</span>
                  <span class="sb-tg-cnt">${node.totalCount}건</span>
                </div>
                ${!isCollapsed ? `
                  <div class="sb-tg-body"${bodyStyle}>
                    ${node.directDocs.map((d) => renderOneTodayRow(d, tree.l1MetaByDocId.get(d.id) || null, { grouped: true })).join('')}
                    ${node.children.map((ch) => renderGroupNode(ch)).join('')}
                  </div>
                ` : ''}
              </div>
            `;
          };

          const unassCollapsed = todayProjGroupCollapsed.has('__UNASSIGNED__');
          const unassHtml = tree.unassignedDocs.length > 0 ? `
            <div class="sb-tg-node sb-tg-lv1 sb-tg-unassigned${unassCollapsed ? ' is-collapsed' : ''}">
              <div class="sb-tg-head" data-tg-toggle="__UNASSIGNED__">
                <button type="button" class="sb-tg-exp-btn" data-tg-toggle="__UNASSIGNED__">${unassCollapsed ? '+' : '−'}</button>
                <span class="sb-tg-name">📥 프로젝트 미지정</span>
                <span class="sb-tg-cnt">${tree.unassignedDocs.length}건</span>
              </div>
              ${!unassCollapsed ? `
                <div class="sb-tg-body">
                  ${tree.unassignedDocs.map((d) => renderOneTodayRow(d, null, { grouped: true })).join('')}
                </div>
              ` : ''}
            </div>
          ` : '';

          if (tree.skipSingleRootWrapper && tree.roots.length === 1) {
            const onlyRoot = tree.roots[0];
            const directHtml = (onlyRoot.directDocs || []).map((d) => renderOneTodayRow(d, tree.l1MetaByDocId.get(d.id) || null, { grouped: true })).join('');
            const kidsHtml = (onlyRoot.children || []).length === 1 && (onlyRoot.directDocs || []).length === 0
              ? (onlyRoot.children[0].directDocs || []).map((d) => renderOneTodayRow(d, tree.l1MetaByDocId.get(d.id) || null, { grouped: true })).join('') + (onlyRoot.children[0].children || []).map(renderGroupNode).join('')
              : (onlyRoot.children || []).map(renderGroupNode).join('');
            nativeHtml = directHtml + kidsHtml;
          } else {
            nativeHtml = tree.roots.map(renderGroupNode).join('') + unassHtml;
          }
        } else {
          const sortedPack = global.BrainViewEngine?.sortTodayDocsByL1
            ? global.BrainViewEngine.sortTodayDocsByL1(dedupedTodayDocs, activeProjs)
            : { sortedDocs: dedupedTodayDocs, l1MetaByDocId: new Map() };
          const sortedTodayDocs = sortedPack.sortedDocs || dedupedTodayDocs;
          const l1MetaByDocId = sortedPack.l1MetaByDocId || new Map();

          const maxShown = todayProjFilterIds.size > 0 ? 50 : 20;
          nativeHtml = sortedTodayDocs.slice(0, maxShown).map((doc) => renderOneTodayRow(doc, l1MetaByDocId.get(doc.id) || null, { grouped: false })).join('');
        }
      }

      container.innerHTML = nativeHtml;

      container.querySelectorAll('[data-tg-toggle]').forEach((el) => {
        el.addEventListener('click', (e) => {
          e.stopPropagation();
          const gid = el.dataset.tgToggle;
          if (!gid) return;
          if (todayProjGroupCollapsed.has(gid)) todayProjGroupCollapsed.delete(gid);
          else todayProjGroupCollapsed.add(gid);
          saveTodayProjGroupCollapsed();
          renderHomeTodayTasksInto(container, todayDocs);
        });
      });

      container.querySelectorAll('.sb-today-sub-row[data-tdoc]').forEach((row) => {
        const doc = Store.findNodeAndParent(row.dataset.tdoc)?.node;
        if (!doc) return;
        row.addEventListener('dragstart', (e) => {
          e.stopPropagation();
          dragInboxDocId = doc.id;
          row.classList.add('is-dragging');
          e.dataTransfer.effectAllowed = 'move';
          try {
            e.dataTransfer.setData('application/x-brain-doc-id', doc.id);
            e.dataTransfer.setData('text/plain', doc.id);
          } catch (_) {}
        });
        row.addEventListener('dragend', () => {
          dragInboxDocId = null;
          row.classList.remove('is-dragging');
          document.querySelectorAll('.is-card-drop-over').forEach((el) => el.classList.remove('is-card-drop-over'));
        });
        row.querySelectorAll('[data-tact="open"]').forEach((el) => {
          el.addEventListener('click', () => hooks.launchItemDirectly(doc));
        });
        row.querySelectorAll('[data-open-rel-doc]').forEach((el) => {
          el.addEventListener('click', (e) => {
            e.stopPropagation();
            const relDoc = Store.findNodeAndParent(el.dataset.openRelDoc)?.node;
            if (relDoc) openCardProps(relDoc);
          });
        });
        row.querySelector('[data-tact="move-day"]')?.addEventListener('click', (e) => {
          e.stopPropagation();
          moveCardBetweenTodayTomorrow(doc, todayTasksDayOffset === 1 ? 0 : 1, { isMemo: false });
        });
        row.querySelector('[data-tact="toggle-core"]')?.addEventListener('click', (e) => {
          e.stopPropagation();
          const next = !doc.isTodayCore;
          if (next && getTodayCoreCards().length >= 3) {
            hooks.showToast('오늘의 핵심은 최대 3개까지만 등록할 수 있습니다.');
            return;
          }
          Store.setCardTodayCore(doc, next);
          hooks.saveAndRender();
          renderAll();
          hooks.showToast(next ? '⭐ 오늘의 핵심(주요업무)으로 올렸습니다!' : '오늘의 핵심에서 내렸습니다.');
        });
        row.querySelector('[data-tact="complete"]')?.addEventListener('click', (e) => {
          e.stopPropagation();
          if (doc.completed) {
            doc.completed = false;
            doc.completedAt = 0;
            doc.status = 'todo';
            Store.touchNode(doc);
            hooks.saveAndRender();
            Store.notifyDocCompletionChanged?.(doc);
            renderAll();
          } else if (Store.getCardRole(doc) === 'T' && projectWorkspace) {
            projectWorkspace.openTaskCompletionModal(doc);
          } else {
            doc.completed = true;
            doc.completedAt = Date.now();
            doc.status = 'done';
            Store.touchNode(doc);
            hooks.saveAndRender();
            Store.notifyDocCompletionChanged?.(doc);
            renderAll();
          }
        });
      });
    }

    function renderHomeTop3Into(container, dfp) {
      if (!container) return;
      const coreDocs = filterOutParentsWhenChildPresent(getTodayCoreCards());
      const legacyTasks = (dfp.top3 || []).filter((t) => !t.docId || !coreDocs.some((d) => d.id === t.docId));
      const Ext = global.BrainExternalAppSync;
      const focusedExtGroups = Ext?.getFocusedAppGroups
        ? Ext.getFocusedAppGroups(
            global.BrainSupabaseDailyCards?.getCardsForDate
              ? global.BrainSupabaseDailyCards.getCardsForDate(hooks.getTodayYMD())
              : []
          )
        : [];

      if (coreDocs.length === 0 && legacyTasks.length === 0 && focusedExtGroups.length === 0) {
        container.innerHTML = `
          <div class="sb-empty-line">
            <span>오늘의 핵심으로 지정된 카드가 없어요</span>
            <button type="button" class="sb-empty-cta" id="sb-empty-focus-top3">· 아래에서 추가하거나 수신함에서 ★ 체크</button>
          </div>
        `;
        $('sb-empty-focus-top3')?.addEventListener('click', () => $('sb-top3-quick-input')?.focus());
        return;
      }

      const extFocusHtml = focusedExtGroups.map((g) => {
        const meta = g.meta || {};
        const summaryTxt = g.summaryLabel || `${g.doneCount}/${g.totalCount} · ${Ext?.formatDurationKo ? Ext.formatDurationKo(g.totalDurationMinutes || 0) : '0분'}`;
        return `
          <div class="sb-top3-ext-focus-card" role="button" tabindex="0" data-focus-ext-app="${esc(g.appId)}" data-focus-item-type="external_app_group" style="--ext-color:${esc(meta.colorHex || '#0D9488')}; --ext-tint:${esc(meta.tintRgba || 'rgba(13,148,136,0.08)')}; --ext-border:${esc(meta.borderRgba || 'rgba(13,148,136,0.35)')};" title="클릭하여 ${esc(meta.displayName || g.appId)} 탭으로 이동 · 펼침">
            <div class="sb-top3-ext-left">
              <span class="sb-ext-app-dot" style="background:${esc(meta.colorHex || '#0D9488')};"></span>
              <span class="sb-top3-ext-ico">${esc(meta.icon || '⚡')}</span>
              <span class="sb-top3-ext-label">${esc(meta.displayName || g.appId)} · ${esc(summaryTxt)}</span>
            </div>
            <div class="sb-top3-ext-acts">
              <button type="button" class="sb-mini-icon-act" data-focus-ext-unpin="${esc(g.appId)}" title="중점업무에서 해제">✕</button>
              <span class="sb-top3-ext-jump">이동 →</span>
            </div>
          </div>
        `;
      }).join('');

      const docsHtml = coreDocs.map((doc, idx) => {
        const subKids = Store.getSubCards(doc.id, hooks.isItemVisible);
        const hasSub = subKids.length > 0;
        const isExp = expandedDashIds.has(doc.id);
        const rels = Store.getRelationsForNode(doc.id);
        const proj = (rels.projects || []).find((x) => x.node?.type === 'para-entity')?.node;
        const { headline: displayHeadline, subNaText } = resolveCardTitleAndSub(doc, top3MetaOpts);
        const rankCls = idx === 0 ? ' is-rank-1' : (idx === 1 ? ' is-rank-2' : (idx === 2 ? ' is-rank-3' : ''));
        const top3MetaHtml = renderTop3MetaLineHtml(doc, hooks.getTodayYMD(), top3MetaOpts);
        const top3HierHtml = renderTop3HierarchyTextHtml(doc, top3MetaOpts);
        const isCompactCore = !subNaText && !top3MetaHtml && !top3HierHtml;
        return `
          <div class="sb-top3-card-block${rankCls}${isCompactCore ? ' is-compact-row' : ''}${top3HierHtml ? ' has-hier' : ''}" draggable="true" data-core-doc="${esc(doc.id)}" data-focus-item-type="task" title="드래그하여 구글 캘린더 시간표로 바로 배치할 수 있습니다">
            <div class="sb-top3-row">
              <span class="sb-rank-num is-rank-${idx + 1}">${idx + 1}</span>
              ${hasSub
                ? `<button type="button" class="sb-tree-toggle" data-cact="toggle-sub" title="${isExp ? '하위 접기' : '하위 펼치기'}">${isExp ? '−' : '+'}</button>`
                : ''}
              <button type="button" class="sb-checkbox-box" data-cact="complete" title="완료 처리" aria-label="완료">${svg('check', 12)}</button>
              <div style="flex:1; min-width:0; display:flex; flex-direction:column; gap:2px;">
                <div style="display:flex; align-items:center; gap:6px; min-width:0;">
                  <button type="button" class="sb-top3-title sb-top3-title-btn" data-cact="open" title="클릭하여 카드 열기">${esc(displayHeadline)}</button>
                  ${top3MetaOpts.time && doc.coreTime ? `<span class="sb-top3-time">${esc(formatKoreanTime(doc.coreTime))}</span>` : ''}
                </div>
                ${subNaText ? `<div class="sb-card-sub-na">▶ ${esc(subNaText)}</div>` : ''}
                ${top3MetaHtml}
              </div>
              <div class="sb-top3-row-acts">
                <button type="button" class="sb-mini-icon-act" data-cact="move-up" title="위로 이동"${idx === 0 ? ' disabled' : ''}>↑</button>
                <button type="button" class="sb-mini-icon-act" data-cact="move-down" title="아래로 이동"${idx === coreDocs.length - 1 ? ' disabled' : ''}>↓</button>
                <button type="button" class="sb-mini-icon-act" data-cact="add-sub" title="하위 카드 추가">+</button>
                <button type="button" class="sb-mini-icon-act" data-cact="unpin" title="완료하지 않고 오늘의 핵심에서 내리기">−</button>
                <button type="button" class="sb-mini-icon-act is-del" data-cact="delete" title="완료하지 않고 카드 삭제">${svg('trash', 12)}</button>
              </div>
            </div>
            ${top3HierHtml}
            ${inlineSubTargetId === doc.id ? renderInlineDashSubFormHtml(doc.id, 1) : ''}
            ${hasSub && isExp ? renderSubCardsTreeHtml(doc.id, 1) : ''}
          </div>
        `;
      }).join('');

      const legacyHtml = legacyTasks.map((t, idx) => `
        <div class="sb-top3-row" data-tidx="${idx}">
          <button type="button" class="sb-checkbox-box" data-tact="done" title="완료 처리" aria-label="완료">${svg('check', 12)}</button>
          <span class="sb-top3-title" contenteditable="true" spellcheck="false">${esc(t.title)}</span>
          ${t.time ? `<span class="sb-top3-time">${esc(formatKoreanTime(t.time))}</span>` : ''}
          <button type="button" class="sb-mini-icon-act is-del" data-tact="remove" title="완료 없이 목록에서 삭제">✕</button>
        </div>
      `).join('');

      container.innerHTML = extFocusHtml + docsHtml + legacyHtml;

      // Bind external_app_group focus summary card click -> expand & scroll to tab
      container.querySelectorAll('[data-focus-ext-app]').forEach((cardEl) => {
        const appId = cardEl.dataset.focusExtApp;
        const jumpToExtGroup = () => {
          if (!appId || !Ext) return;
          // Ensure outer externalApps section AND target app group are expanded
          Ext.setTodaySectionCollapsed?.('externalApps', false);
          Ext.updateAppRegistry?.(appId, { collapsed: false });
          if (Ext.getSettings?.().externalViewMode === 'timeline') {
            Ext.updateSettings({ externalViewMode: 'group_by_app' });
          }
          renderAll();
          setTimeout(() => {
            const target = document.querySelector(`[data-ext-group="${appId}"]`);
            if (target) {
              target.scrollIntoView({ behavior: 'smooth', block: 'center' });
              target.classList.add('sb-pulse-highlight');
              setTimeout(() => target.classList.remove('sb-pulse-highlight'), 1600);
            }
          }, 80);
        };
        cardEl.addEventListener('click', (e) => {
          if (e.target.closest('[data-focus-ext-unpin]')) return;
          jumpToExtGroup();
        });
        cardEl.addEventListener('keydown', (e) => {
          if (e.target.closest('[data-focus-ext-unpin]')) return;
          if (e.key === 'Enter' || e.key === ' ') { e.preventDefault(); jumpToExtGroup(); }
        });
        cardEl.querySelector('[data-focus-ext-unpin]')?.addEventListener('click', (e) => {
          e.stopPropagation();
          Ext?.setAppGroupFocus?.(appId, false);
          renderAll();
        });
      });

      container.querySelectorAll('.sb-top3-card-block[data-core-doc]').forEach((block) => {
        const doc = Store.findNodeAndParent(block.dataset.coreDoc)?.node;
        if (!doc) return;
        block.addEventListener('dragstart', (e) => {
          e.stopPropagation();
          dragInboxDocId = doc.id;
          block.classList.add('is-dragging');
          e.dataTransfer.effectAllowed = 'move';
          try {
            e.dataTransfer.setData('application/x-brain-doc-id', doc.id);
            e.dataTransfer.setData('text/plain', doc.id);
          } catch (_) {}
        });
        block.addEventListener('dragend', () => {
          dragInboxDocId = null;
          block.classList.remove('is-dragging');
          document.querySelectorAll('.is-card-drop-over').forEach((el) => el.classList.remove('is-card-drop-over'));
        });
        block.querySelector('[data-cact="toggle-sub"]')?.addEventListener('click', (e) => {
          e.stopPropagation();
          if (expandedDashIds.has(doc.id)) expandedDashIds.delete(doc.id);
          else expandedDashIds.add(doc.id);
          renderAll();
        });
        block.querySelectorAll('[data-cact="open"]').forEach((el) => {
          el.addEventListener('click', () => hooks.launchItemDirectly(doc));
        });
        block.querySelectorAll('[data-open-rel-doc]').forEach((el) => {
          el.addEventListener('click', (e) => {
            e.stopPropagation();
            const relDoc = Store.findNodeAndParent(el.dataset.openRelDoc)?.node;
            if (relDoc) openCardProps(relDoc);
          });
        });
        block.querySelector('[data-cact="complete"]')?.addEventListener('click', () => {
          if (projectWorkspace) projectWorkspace.openTaskCompletionModal(doc);
          else {
            doc.completed = true;
            doc.completedAt = Date.now();
            Store.touchNode(doc);
            hooks.saveAndRender();
            Store.notifyDocCompletionChanged?.(doc);
            renderAll();
          }
        });
        block.querySelector('[data-cact="move-up"]')?.addEventListener('click', (e) => {
          e.stopPropagation();
          if (Store.moveTodayCoreOrder?.(doc.id, -1, hooks.isItemVisible)) {
            hooks.saveAndRender();
            renderAll();
          }
        });
        block.querySelector('[data-cact="move-down"]')?.addEventListener('click', (e) => {
          e.stopPropagation();
          if (Store.moveTodayCoreOrder?.(doc.id, 1, hooks.isItemVisible)) {
            hooks.saveAndRender();
            renderAll();
          }
        });
        block.querySelector('[data-cact="add-sub"]')?.addEventListener('click', (e) => {
          e.stopPropagation();
          inlineSubTargetId = inlineSubTargetId === doc.id ? null : doc.id;
          expandedDashIds.add(doc.id);
          renderAll();
          container.querySelector('.sb-sub-title-inp')?.focus();
        });
        block.querySelector('[data-cact="unpin"]')?.addEventListener('click', (e) => {
          e.stopPropagation();
          Store.setCardTodayCore(doc, false);
          hooks.saveAndRender();
          renderAll();
          hooks.showToast(`"${doc.name.replace(/\.md$/i, '')}" 오늘의 핵심에서 내렸습니다. (완료 안 함 · 수신함/프로젝트 유지)`);
        });
        block.querySelector('[data-cact="delete"]')?.addEventListener('click', (e) => {
          e.stopPropagation();
          const name = doc.name.replace(/\.md$/i, '');
          if (deleteCardNode(doc)) {
            hooks.showToast(`"${name}" 카드를 삭제했습니다.`);
          }
        });
      });

      bindSubCardEvents(container);

      container.querySelectorAll('.sb-top3-row[data-tidx]').forEach((row) => {
        const idx = Number(row.dataset.tidx);
        const task = legacyTasks[idx];
        row.querySelector('[data-tact="done"]')?.addEventListener('click', () => {
          const cur = hooks.loadDfpState();
          const rIdx = cur.top3.findIndex((x) => x.id === task?.id);
          if (rIdx >= 0) {
            const removed = cur.top3.splice(rIdx, 1)[0];
            const todayStr = hooks.getTodayYMD();
            cur.archive.unshift({ ...removed, completedAt: todayStr });
            if (!cur.completedDates) cur.completedDates = {};
            cur.completedDates[todayStr] = Number(cur.completedDates[todayStr] || 0) + 1;
            hooks.saveDfpState(cur);
            renderAll();
            hooks.showToast(`완료됨: ${removed.title}`);
          }
        });
        row.querySelector('[data-tact="remove"]')?.addEventListener('click', () => {
          const cur = hooks.loadDfpState();
          cur.top3 = (cur.top3 || []).filter((x) => x.id !== task?.id);
          hooks.saveDfpState(cur);
          renderAll();
          hooks.showToast('완료하지 않고 오늘의 핵심에서 삭제했습니다.');
        });
      });
    }

    function formatKoreanTime(hhmm) {
      const m = String(hhmm || '').match(/^(\d{1,2}):(\d{2})$/);
      if (!m) return hhmm;
      const h = Number(m[1]);
      const mm = m[2];
      const ampm = h < 12 ? '오전' : '오후';
      const h12 = h % 12 === 0 ? 12 : h % 12;
      return `${ampm} ${h12}:${mm}`;
    }

    function groupDocsByPara(docs) {
      const groupMap = new Map();
      const getGroupInfo = (doc) => {
        const rels = Store.getRelationsForNode(doc.id);
        const proj = (rels.projects || []).find((x) => x.node?.type === 'para-entity')?.node;
        if (proj) return { key: `project::${proj.id}`, kind: 'project', badge: '프로젝트', title: `${Store.getParaCode(proj)} ${proj.name}`, order: 1 };
        const area = (rels.areas || []).find((x) => x.node?.type === 'para-entity')?.node;
        if (area) return { key: `area::${area.id}`, kind: 'area', badge: '영역', title: `${Store.getParaCode(area)} ${area.name}`, order: 2 };
        const res = (rels.resources || []).find((x) => x.node?.type === 'para-entity')?.node;
        if (res) return { key: `resource::${res.id}`, kind: 'resource', badge: '자료', title: `${Store.getParaCode(res)} ${res.name}`, order: 3 };
        return { key: 'unassigned', kind: 'unassigned', badge: '프로젝트 없음', title: '프로젝트 없음 (단독 할 일)', order: 4 };
      };
      (docs || []).forEach((doc) => {
        const g = getGroupInfo(doc);
        if (!groupMap.has(g.key)) groupMap.set(g.key, { ...g, docs: [] });
        groupMap.get(g.key).docs.push(doc);
      });
      return Array.from(groupMap.values()).sort((a, b) => (a.order - b.order) || a.title.localeCompare(b.title, 'ko'));
    }

    function renderInboxPreviewInto(container, inbox, buckets = null) {
      if (!container) return;
      const b = buckets || computeInboxPeriodBuckets();
      let listSource = b.allDocsList || inbox.unassignedDocs || [];
      if (homeInboxTab === 'unclassified') listSource = b.unclassifiedDocs || [];
      else if (homeInboxTab === 'todayAdded') listSource = b.todayAddedDocs || [];
      else if (homeInboxTab === 'todayDone') listSource = b.todayDoneDocs || [];
      else if (homeInboxTab === 'noDateOrOverdue' || homeInboxTab === 'overdue' || homeInboxTab === 'missingPlan') listSource = b.noDateOrOverdueDocs || [];
      else if (homeInboxTab === 'today') listSource = b.todayDocs || [];
      else if (homeInboxTab === 'tomorrow') listSource = b.tomorrowDocs || [];
      else if (homeInboxTab === 'week') listSource = b.weekDocs || [];

      const unclassHintHtml = homeInboxTab === 'unclassified'
        ? `<div class="sb-unclass-hint">💡 빠른 메모로 입력된 미분류 카드입니다. 카드를 왼쪽 <b>오늘 할일</b> 또는 <b>오늘 메모</b>로 드래그하면 오늘 날짜의 할일/메모로 바로 전환됩니다.</div>`
        : '';

      // 수신함 특정 #태그 필터링 바 계산
      const tagCountMap = new Map();
      listSource.forEach((d) => {
        getDocTagList(d).forEach((tg) => {
          tagCountMap.set(tg, (tagCountMap.get(tg) || 0) + 1);
        });
      });
      const sortedTags = Array.from(tagCountMap.entries())
        .sort((a, c) => (c[1] - a[1]) || a[0].localeCompare(c[0], 'ko'))
        .slice(0, 14);
      if (homeInboxTagFilter && !tagCountMap.has(homeInboxTagFilter)) {
        homeInboxTagFilter = '';
      }
      const tagBarHtml = unclassHintHtml + (sortedTags.length > 0 ? `
        <div class="sb-inbox-tag-bar" id="sb-inbox-tag-bar">
          <button type="button" class="sb-itag-chip${!homeInboxTagFilter ? ' is-active' : ''}" data-itag-filter="">전체 태그</button>
          ${sortedTags.map(([tg, cnt]) => `
            <button type="button" class="sb-itag-chip${homeInboxTagFilter === tg ? ' is-active' : ''}" data-itag-filter="${esc(tg)}">#${esc(tg)} <span>${cnt}</span></button>
          `).join('')}
        </div>
      ` : '');

      const filteredSource = homeInboxTagFilter
        ? listSource.filter((d) => getDocTagList(d).includes(homeInboxTagFilter))
        : listSource;

      const sourceIdSet = new Set(filteredSource.map((d) => d.id));
      const rootDocs = (homeInboxTab === 'all'
        ? filteredSource.filter((d) => !d.parentCardId || !sourceIdSet.has(d.parentCardId))
        : filteredSource
      ).slice(0, homeInboxTab === 'all' ? 200 : 120);

      if (rootDocs.length === 0 && (homeInboxTab !== 'all' || homeInboxTagFilter || inbox.backlogTasks.length === 0)) {
        const emptyMsgs = {
          all: '표시할 카드가 없습니다',
          unclassified: '미분류함이 깨끗하게 비어 있어요 👍',
          todayAdded: '오늘 새로 추가된 메모가 아직 없어요',
          noDateOrOverdue: '기간 미지정 · 기간 지난 할일이 없어요 👍',
          missingPlan: '기간 미지정 · 기간 지난 할일이 없어요 👍',
          overdue: '기간이 지난 미완료 할일이 없어요 👍',
          today: '오늘 예정된 할일이 없어요',
          tomorrow: '내일 예정된 할일이 없어요',
          week: '이번 주 예정된 할일이 없어요'
        };
        container.innerHTML = `${tagBarHtml}
          <div class="sb-empty-line">
            <span>${homeInboxTagFilter ? `#${esc(homeInboxTagFilter)} 태그 항목이 없습니다.` : (emptyMsgs[homeInboxTab] || '항목이 비어 있어요')}</span>
            <button type="button" class="sb-empty-cta" id="sb-empty-new-memo">· 빠른 메모/할일 추가</button>
          </div>
        `;
        container.querySelectorAll('[data-itag-filter]').forEach((btn) => {
          btn.addEventListener('click', () => {
            const next = btn.dataset.itagFilter || '';
            homeInboxTagFilter = homeInboxTagFilter === next ? '' : next;
            renderInboxPreviewInto(container, inbox, b);
          });
        });
        $('sb-empty-new-memo')?.addEventListener('click', () => {
          showInlineComposer = true;
          $('sb-inline-composer')?.classList.remove('is-hidden');
          $('sb-qm-body')?.focus();
        });
        return;
      }

      const renderDocRow = (doc) => {
        const role = Store.getCardRole(doc);
        const canComplete = role === 'T' || role === 'M';
        const subKids = Store.getSubCards(doc.id, hooks.isItemVisible);
        const hasSub = subKids.length > 0;
        const isExp = expandedDashIds.has(doc.id);
        const { headline: displayHeadline, subNaText } = resolveCardTitleAndSub(doc, inboxMetaOpts);
        const metaLineHtml = renderInboxMetaLineHtml(doc, b.todayYmd);
        return `
          <div class="sb-inbox-item-wrap" draggable="true" data-doc-id="${esc(doc.id)}" title="드래그하여 오늘 할일 · 오늘 메모 · 캘린더로 배치할 수 있습니다">
            <div class="sb-inbox-item${canComplete && !doc.completed && doc.endDate && doc.endDate < b.todayYmd ? ' is-overdue-row' : ''}">
              ${hasSub
                ? `<button type="button" class="sb-tree-toggle" data-iact="toggle-sub" title="${isExp ? '하위 접기' : '하위 펼치기'}">${isExp ? '−' : '+'}</button>`
                : (canComplete
                  ? `<button type="button" class="sb-checkbox-sm${doc.completed ? ' checked' : ''}" data-iact="complete" title="완료 처리">${doc.completed ? '✓' : ''}</button>`
                  : `<span class="sb-nocomplete-dot" title="자료·메모는 완료 체크 불필요">•</span>`)}
              <div class="sb-inbox-item-text" data-open-doc="1" title="클릭하여 카드 속성 · 소속 · 다음 행동 편집">
                <div class="sb-inbox-item-title-row">
                  ${inboxMetaOpts.role ? `<span class="sb-role-pill-xs is-role-${role.toLowerCase()}">${role === 'N' ? '메모' : role}</span>` : ''}
                  ${doc.isTodayCore ? `<span class="sb-core-dot-star" title="오늘의 핵심">★</span>` : ''}
                  <span class="sb-inbox-item-title">${esc(displayHeadline)}</span>
                </div>
                ${subNaText ? `<div class="sb-card-sub-na">▶ ${esc(subNaText)}</div>` : ''}
                ${metaLineHtml}
              </div>
              <div class="sb-par-btns sb-par-btns-minimal">
                <button type="button" class="sb-mini-icon-act" data-iact="add-sub" title="하위 카드 추가">+</button>
              </div>
            </div>
            ${inlineSubTargetId === doc.id ? renderInlineDashSubFormHtml(doc.id, 1) : ''}
            ${hasSub && isExp ? renderSubCardsTreeHtml(doc.id, 1) : ''}
          </div>
        `;
      };

      const groups = groupDocsByPara(rootDocs);
      const rowsHtml = groups.map((grp) => `
        <div class="sb-inbox-group is-grp-${grp.kind}">
          <div class="sb-inbox-group-head">
            <span class="sb-inbox-grp-badge is-grp-${grp.kind}">${esc(grp.badge)}</span>
            <span class="sb-inbox-grp-title">${esc(grp.title)}</span>
            <span class="sb-inbox-grp-cnt">${grp.docs.length}</span>
          </div>
          <div class="sb-inbox-group-items">
            ${grp.docs.map(renderDocRow).join('')}
          </div>
        </div>
      `).join('');

      const taskPreviewHtml = homeInboxTab === 'all' && rootDocs.length < 3
        ? inbox.backlogTasks.slice(0, 3 - rootDocs.length).map((t) => `
            <div class="sb-inbox-item is-task">
              <span class="sb-inbox-item-ico">${svg('star', 14)}</span>
              <div class="sb-inbox-item-text">
                <div class="sb-inbox-item-title">${esc(t.title)}</div>
                <div class="sb-inbox-item-snippet">할 일 대기 목록</div>
              </div>
              <button type="button" class="sb-mini-ghost" data-promote-task="${esc(t.id)}" title="오늘의 핵심으로 올리기">핵심</button>
            </div>
          `).join('')
        : '';

      container.innerHTML = tagBarHtml + rowsHtml + taskPreviewHtml;

      container.querySelectorAll('[data-itag-filter]').forEach((btn) => {
        btn.addEventListener('click', () => {
          const next = btn.dataset.itagFilter || '';
          homeInboxTagFilter = homeInboxTagFilter === next ? '' : next;
          renderInboxPreviewInto(container, inbox, b);
        });
      });

      container.querySelectorAll('.sb-inbox-item-wrap[data-doc-id]').forEach((wrap) => {
        const doc = Store.findNodeAndParent(wrap.dataset.docId)?.node;
        if (!doc) return;
        wrap.addEventListener('dragstart', (e) => {
          e.stopPropagation();
          dragInboxDocId = doc.id;
          wrap.classList.add('is-dragging');
          e.dataTransfer.effectAllowed = 'move';
          try {
            e.dataTransfer.setData('application/x-brain-doc-id', doc.id);
            e.dataTransfer.setData('text/plain', doc.id);
          } catch (_) {}
        });
        wrap.addEventListener('dragend', () => {
          dragInboxDocId = null;
          wrap.classList.remove('is-dragging');
          document.querySelectorAll('.is-card-drop-over').forEach((el) => el.classList.remove('is-card-drop-over'));
        });
        wrap.querySelector('[data-iact="complete"]')?.addEventListener('click', (e) => {
          e.stopPropagation();
          doc.completed = !doc.completed;
          doc.completedAt = doc.completed ? Date.now() : 0;
          Store.touchNode(doc);
          hooks.saveAndRender();
          Store.notifyDocCompletionChanged?.(doc);
          renderAll();
          hooks.showToast(doc.completed ? `✅ "${doc.name.replace(/\.md$/i, '')}" 완료 처리됨` : '미완료로 복원됨');
        });
        wrap.querySelector('[data-iact="toggle-sub"]')?.addEventListener('click', (e) => {
          e.stopPropagation();
          if (expandedDashIds.has(doc.id)) expandedDashIds.delete(doc.id);
          else expandedDashIds.add(doc.id);
          renderAll();
        });
        wrap.querySelector('[data-iact="cycle-role"]')?.addEventListener('click', (e) => {
          e.stopPropagation();
          const cur = Store.getCardRole(doc);
          const next = cur === 'T' ? 'S' : (cur === 'S' ? 'R' : 'T');
          Store.setCardRole(doc, next);
          hooks.saveAndRender();
          renderAll();
        });
        wrap.querySelector('[data-iact="clarify"]')?.addEventListener('click', (e) => {
          e.stopPropagation();
          gtd?.openClarifyModal(doc);
        });
        wrap.querySelector('[data-iact="extract"]')?.addEventListener('click', (e) => {
          e.stopPropagation();
          gtd?.openExtractModal(doc);
        });
        wrap.querySelector('[data-iact="toggle-core"]')?.addEventListener('click', (e) => {
          e.stopPropagation();
          const next = !doc.isTodayCore;
          Store.setCardTodayCore(doc, next);
          hooks.saveAndRender();
          renderAll();
          hooks.showToast(next ? '★ 오늘의 핵심에 올렸습니다.' : '오늘의 핵심에서 내렸습니다.');
        });
        wrap.querySelector('[data-iact="add-sub"]')?.addEventListener('click', (e) => {
          e.stopPropagation();
          inlineSubTargetId = inlineSubTargetId === doc.id ? null : doc.id;
          expandedDashIds.add(doc.id);
          renderAll();
          container.querySelector('.sb-sub-title-inp')?.focus();
        });
        wrap.querySelector('[data-open-doc]')?.addEventListener('click', () => hooks.launchItemDirectly(doc));
        wrap.querySelectorAll('[data-par]').forEach((btn) => {
          btn.addEventListener('click', (e) => {
            e.stopPropagation();
            openQuickClassifyMenu(btn, doc, btn.dataset.par);
          });
        });
      });

      bindSubCardEvents(container);

      container.querySelectorAll('[data-promote-task]').forEach((btn) => {
        btn.addEventListener('click', () => {
          const cur = hooks.loadDfpState();
          const idx = cur.backlog.findIndex((x) => x.id === btn.dataset.promoteTask);
          if (idx >= 0) {
            const [picked] = cur.backlog.splice(idx, 1);
            hooks.saveDfpState(cur);
            captureQuickMemo({ title: picked.title, cardRole: 'T', isTodayCore: true });
          }
        });
      });
    }

    function renderRecentDocsInto(container, docs) {
      if (!container) return;
      if (docs.length === 0) {
        container.innerHTML = `
          <div class="sb-empty-line">
            <span>아직 최근 자료가 없어요</span>
            <button type="button" class="sb-empty-cta" id="sb-empty-create-doc">· 새 메모 만들기</button>
          </div>
        `;
        $('sb-empty-create-doc')?.addEventListener('click', () => hooks.createNew('doc'));
        return;
      }

      container.innerHTML = docs.map((doc) => `
        <button type="button" class="sb-recent-item" data-rdoc="${esc(doc.id)}">
          <span class="sb-recent-ico">${svg(hooks.isSpreadsheetItem(doc) ? 'sheet' : 'doc', 16)}</span>
          <div class="sb-recent-meta">
            <div class="sb-recent-name">${esc(doc.name.replace(/\.md$/i, ''))}</div>
            <div class="sb-recent-sub">${esc(getDocPrimaryParaLabel(doc))} · ${esc(formatRelativeTime(doc.updatedAt || doc.createdAt))}</div>
          </div>
        </button>
      `).join('');

      container.querySelectorAll('[data-rdoc]').forEach((btn) => {
        btn.addEventListener('click', () => {
          const doc = Store.findNodeAndParent(btn.dataset.rdoc)?.node;
          if (doc) hooks.launchItemDirectly(doc);
        });
      });
    }

    function bindLifeTrafficControls() {
      $('dfp-toggle-checklist-add')?.addEventListener('click', () => {
        const f = $('dfp-checklist-form');
        if (f) {
          f.classList.toggle('is-hidden');
          if (!f.classList.contains('is-hidden')) $('dfp-checklist-input')?.focus();
        }
      });
      $('dfp-reset-checklist')?.addEventListener('click', () => {
        const cur = hooks.loadDfpState();
        (cur.checklist || []).forEach((c) => { c.checked = false; });
        hooks.saveDfpState(cur);
        refreshTrafficLightVisuals();
      });
      $('dfp-checklist-form')?.addEventListener('submit', (e) => {
        e.preventDefault();
        const inp = $('dfp-checklist-input');
        const txt = String(inp?.value || '').trim();
        if (!txt) return;
        const cur = hooks.loadDfpState();
        cur.checklist.push({ id: `c-${Store.genId()}`, text: txt, checked: false });
        hooks.saveDfpState(cur);
        if (inp) inp.value = '';
        refreshTrafficLightVisuals();
      });
    }

    function refreshTrafficLightVisuals() {
      // 일정 신호등 기능 삭제됨
    }

    // ---- Render Unified Inbox View ----
    function renderInboxView(canvas) {
      const inbox = getUnifiedInboxData();
      const projects = Store.getParaEntities('project', { onlyActive: true });
      const areas = Store.getParaEntities('area', { onlyActive: true });
      const resources = Store.getParaEntities('resource', { onlyActive: true });

      const paraOptionsHtml =
        `<option value="">PARA 미선택 (수신함에 자동 저장)</option>` +
        (projects.length ? `<optgroup label="프로젝트">${projects.map((e) => `<option value="project::${esc(e.id)}">${esc(e.name)}</option>`).join('')}</optgroup>` : '') +
        (areas.length ? `<optgroup label="영역">${areas.map((e) => `<option value="area::${esc(e.id)}">${esc(e.name)}</option>`).join('')}</optgroup>` : '') +
        (resources.length ? `<optgroup label="자료">${resources.map((e) => `<option value="resource::${esc(e.id)}">${esc(e.name)}</option>`).join('')}</optgroup>` : '');

      const buckets = computeInboxPeriodBuckets();
      const { todayYmd, tomorrowYmd, weekEndYmd, overdueDocs, todayDocs: todayTaskDocs, tomorrowDocs: tomorrowTaskDocs, weekDocs: weekTaskDocs, todayAddedDocs, todayDoneDocs = [], missingPlanDocs } = buckets;

      canvas.innerHTML = `
        <header class="sb-page-header">
          <div>
            <h1 class="sb-page-title">수신함 (Inbox)</h1>
            <p class="sb-page-sub">기간별(기간지남 · 오늘 · 내일 · 이번 주)로 할일을 바로 관리하고, 카드를 눌러 기간·소속 프로젝트·다음 행동을 설정하세요.</p>
          </div>
          <div style="display:flex; align-items:center; gap:8px;">
            ${renderInboxOptsPopoverHtml('sb-inbox-full-opts-btn')}
            <button type="button" class="sb-btn-subtle" id="sb-inbox-sync-gtasks" title="Google Tasks와 내 할일 양방향 동기화">✅ 구글 태스크 동기화</button>
            <button type="button" class="sb-btn-subtle" id="sb-inbox-open-cal">📅 구글 캘린더 보기</button>
          </div>
        </header>

        <section class="sb-card sb-inbox-composer-card">
          <div class="sb-composer-grid sb-composer-grid-4">
            <input type="text" id="sb-inbox-title" class="sb-field-input" placeholder="메모 / 할일 / 마일스톤 제목 (선택)">
            <select id="sb-inbox-role-select" class="sb-field-select" title="카드 유형">
              <option value="T">T 할일</option>
              <option value="S">S 소스</option>
              <option value="R">R 자료</option>
              <option value="M">M 마일</option>
              <option value="N" selected>N 메모</option>
              <option value="L">📍 L 장소</option>
            </select>
            <select id="sb-inbox-para-select" class="sb-field-select">${paraOptionsHtml}</select>
            <div class="sb-qm-period-row">
              <input type="date" id="sb-inbox-start" class="sb-field-input" title="시작일">
              <span style="color:var(--text-muted); font-size:0.75rem;">~</span>
              <input type="date" id="sb-inbox-date" class="sb-field-input" title="종료 / 마감일">
            </div>
          </div>
          <div class="sb-qm-preset-strip">
            <span class="sb-muted-sm">기간 빠른 설정:</span>
            <button type="button" class="sb-mini-ghost" data-ipreset="today">오늘 할일</button>
            <button type="button" class="sb-mini-ghost" data-ipreset="tomorrow">내일 할일</button>
            <button type="button" class="sb-mini-ghost" data-ipreset="week">이번 주</button>
            <button type="button" class="sb-mini-ghost" data-ipreset="clear">기간 초기화</button>
          </div>
          <textarea id="sb-inbox-body" rows="2" class="sb-field-textarea" placeholder="떠오르는 아이디어, 회의 메모, 할 일을 빠르게 기록하세요... (@프로젝트, ![장소], #오늘~#내일, #D0~D10 · Ctrl+Enter 저장)"></textarea>
          <div class="sb-qm-foot">
            <label class="sb-check-inline">
              <input type="checkbox" id="sb-inbox-add-todo">
              <span>★ 오늘의 핵심에 올리기 (체크 시 대시보드 오늘의 핵심에 표시)</span>
            </label>
            <button type="button" class="sb-btn-primary" id="sb-inbox-save-btn">수신함에 저장</button>
          </div>
        </section>

        <section class="sb-card">
          <div class="sb-subtabs">
            <button type="button" class="sb-subtab${inboxTab === 'all' ? ' active' : ''}" data-itab="all">전체 <span>${inbox.totalCount}</span></button>
            <button type="button" class="sb-subtab${inboxTab === 'todayAdded' ? ' active' : ''}" data-itab="todayAdded" title="PARA 지정 여부와 관계없이 오늘 새로 추가된 모든 메모">📝 오늘 추가 <span>${todayAddedDocs.length}</span></button>
            <button type="button" class="sb-subtab${inboxTab === 'todayDone' ? ' active' : ''}" data-itab="todayDone" title="오늘 완료한 할 일 목록">✅ 오늘 완료 <span>${todayDoneDocs.length}</span></button>
            <button type="button" class="sb-subtab${inboxTab === 'missingPlan' ? ' active' : ''}" data-itab="missingPlan" title="진행 프로젝트에 속하지만 다음행동 또는 기간이 미지정인 항목">⚡ 계획미지정 <span>${missingPlanDocs.length}</span></button>
            <button type="button" class="sb-subtab${inboxTab === 'overdue' ? ' active' : ''}${overdueDocs.length > 0 ? ' is-danger' : ''}" data-itab="overdue">⚠️ 기간지남 <span>${overdueDocs.length}</span></button>
            <button type="button" class="sb-subtab${inboxTab === 'today' ? ' active' : ''}" data-itab="today">오늘 할일 <span>${todayTaskDocs.length}</span></button>
            <button type="button" class="sb-subtab${inboxTab === 'tomorrow' ? ' active' : ''}" data-itab="tomorrow">내일 할일 <span>${tomorrowTaskDocs.length}</span></button>
            <button type="button" class="sb-subtab${inboxTab === 'week' ? ' active' : ''}" data-itab="week">이번 주 할일 <span>${weekTaskDocs.length}</span></button>
            <button type="button" class="sb-subtab${inboxTab === 'memos' ? ' active' : ''}" data-itab="memos">미분류 메모 <span>${inbox.memos.length}</span></button>
            <button type="button" class="sb-subtab${inboxTab === 'files' ? ' active' : ''}" data-itab="files">미분류 파일 <span>${inbox.files.length}</span></button>
            <button type="button" class="sb-subtab${inboxTab === 'done' ? ' active' : ''}" data-itab="done">완료된 할 일 <span>${inbox.doneTasks.length}</span></button>
          </div>
          <div class="sb-inbox-full-list" id="sb-inbox-full-list"></div>
        </section>
      `;

      attachProjectMentionAutocomplete($('sb-inbox-title'));
      attachProjectMentionAutocomplete($('sb-inbox-body'));

      $('sb-inbox-sync-gtasks')?.addEventListener('click', () => {
        global.BrainGoogleTasks?.syncTwoWayGoogleTasks?.({
          interactive: true,
          silent: false,
          showToast: hooks.showToast,
          onDone: () => renderAll()
        });
      });
      $('sb-inbox-open-cal')?.addEventListener('click', () => {
        openGoogleCalendarWindow();
      });
      $('sb-inbox-full-opts-btn')?.addEventListener('click', (e) => {
        e.stopPropagation();
        showInboxOptsPop = !showInboxOptsPop;
        renderInboxView(canvas);
      });
      canvas.querySelectorAll('[data-inbox-opt]').forEach((chk) => {
        chk.addEventListener('change', () => {
          inboxMetaOpts[chk.dataset.inboxOpt] = chk.checked;
          saveInboxMetaOpts();
          renderInboxView(canvas);
        });
      });

      canvas.querySelectorAll('[data-ipreset]').forEach((btn) => {
        btn.addEventListener('click', () => {
          const p = btn.dataset.ipreset;
          if (p === 'clear') {
            if ($('sb-inbox-start')) $('sb-inbox-start').value = '';
            if ($('sb-inbox-date')) $('sb-inbox-date').value = '';
            return;
          }
          if ($('sb-inbox-role-select')) $('sb-inbox-role-select').value = 'T';
          if (p === 'today') {
            if ($('sb-inbox-start')) $('sb-inbox-start').value = todayYmd;
            if ($('sb-inbox-date')) $('sb-inbox-date').value = todayYmd;
          } else if (p === 'tomorrow') {
            if ($('sb-inbox-start')) $('sb-inbox-start').value = tomorrowYmd;
            if ($('sb-inbox-date')) $('sb-inbox-date').value = tomorrowYmd;
          } else if (p === 'week') {
            if ($('sb-inbox-start')) $('sb-inbox-start').value = todayYmd;
            if ($('sb-inbox-date')) $('sb-inbox-date').value = weekEndYmd;
          }
        });
      });

      const doInboxSave = () => {
        const paraVal = $('sb-inbox-para-select')?.value || '';
        const [pType, pId] = paraVal.includes('::') ? paraVal.split('::') : ['', ''];
        const role = $('sb-inbox-role-select')?.value || 'S';
        const isCore = Boolean($('sb-inbox-add-todo')?.checked);
        const startVal = String($('sb-inbox-start')?.value || '').trim();
        const dateVal = String($('sb-inbox-date')?.value || '').trim();
        const created = captureQuickMemo({
          title: $('sb-inbox-title')?.value || '',
          body: $('sb-inbox-body')?.value || '',
          cardRole: (isCore || startVal || dateVal) && role === 'S' ? 'T' : role,
          isTodayCore: isCore,
          paraType: pType,
          paraId: pId
        });
        if (created && (startVal || dateVal)) {
          Store.updateCardSchedule(created, {
            startDate: startVal || dateVal,
            endDate: dateVal || startVal
          });
          hooks.saveAndRender();
          renderAll();
        }
      };
      $('sb-inbox-save-btn')?.addEventListener('click', doInboxSave);
      $('sb-inbox-body')?.addEventListener('keydown', (e) => {
        if ((e.ctrlKey || e.metaKey) && e.key === 'Enter') { e.preventDefault(); doInboxSave(); }
      });

      canvas.querySelectorAll('[data-itab]').forEach((b) => {
        b.addEventListener('click', () => {
          inboxTab = b.dataset.itab;
          renderInboxView(canvas);
        });
      });

      const listEl = $('sb-inbox-full-list');
      if (!listEl) return;

      if (inboxTab === 'done') {
        if (inbox.doneTasks.length === 0) {
          listEl.innerHTML = `<div class="sb-empty-line"><span>완료된 할 일이 아직 없어요</span></div>`;
          return;
        }
        listEl.innerHTML =
          `<div class="sb-list-toolbar"><button type="button" class="sb-link-btn" id="sb-clear-done-tasks">완료 기록 비우기</button></div>` +
          inbox.doneTasks.slice(0, 50).map((t, idx) => `
            <div class="sb-inbox-full-row is-done">
              <div class="sb-inbox-item-text">
                <div class="sb-inbox-item-title">${esc(t.title)}</div>
                <div class="sb-inbox-item-snippet">완료일 · ${esc(t.completedAt || '')}</div>
              </div>
              <button type="button" class="sb-btn-subtle" data-restore-task="${idx}">대기로 복원</button>
            </div>
          `).join('');
        $('sb-clear-done-tasks')?.addEventListener('click', () => {
          const cur = hooks.loadDfpState();
          cur.archive = [];
          hooks.saveDfpState(cur);
          renderAll();
        });
        listEl.querySelectorAll('[data-restore-task]').forEach((btn) => {
          btn.addEventListener('click', () => {
            const cur = hooks.loadDfpState();
            const [item] = cur.archive.splice(Number(btn.dataset.restoreTask), 1);
            if (item) {
              cur.backlog.unshift(item);
              hooks.saveDfpState(cur);
              renderAll();
            }
          });
        });
        return;
      }

      const docsToShow = inboxTab === 'todayAdded'
        ? todayAddedDocs
        : (inboxTab === 'todayDone'
          ? todayDoneDocs
          : (inboxTab === 'missingPlan'
          ? missingPlanDocs
          : (inboxTab === 'overdue'
            ? overdueDocs
            : (inboxTab === 'today'
              ? todayTaskDocs
              : (inboxTab === 'tomorrow'
                ? tomorrowTaskDocs
                : (inboxTab === 'week'
                  ? weekTaskDocs
                  : (inboxTab === 'memos'
                    ? inbox.memos
                    : (inboxTab === 'files' ? inbox.files : (inboxTab === 'all' ? inbox.unassignedDocs : [])))))))));
      const tasksToShow = (inboxTab === 'tasks' || inboxTab === 'all') ? inbox.backlogTasks : [];

      if (docsToShow.length === 0 && tasksToShow.length === 0) {
        listEl.innerHTML = `<div class="sb-empty-line"><span>정리할 항목이 없어요 · 완벽해요!</span></div>`;
        return;
      }

      let html = '';
      if (inboxTab === 'tasks') {
        html += `
          <form class="sb-top3-quick-form sb-mb-sm" id="sb-backlog-add-form">
            <input type="text" id="sb-backlog-add-input" class="sb-inline-input" placeholder="대기 할 일 추가 후 Enter...">
            <button type="submit" class="sb-btn-primary-sm">추가</button>
          </form>
        `;
      }

      const renderFullInboxRow = (doc) => {
        const role = Store.getCardRole(doc);
        const canComplete = role === 'T' || role === 'M';
        const subKids = Store.getSubCards(doc.id, hooks.isItemVisible);
        const hasSub = subKids.length > 0;
        const isExp = expandedDashIds.has(doc.id);
        const { headline: displayHeadline, subNaText } = resolveCardTitleAndSub(doc, inboxMetaOpts);
        const metaLineHtml = renderInboxMetaLineHtml(doc, todayYmd);
        const isOverdue = canComplete && !doc.completed && doc.endDate && doc.endDate < todayYmd;
        return `
          <div class="sb-inbox-item-wrap" data-doc-id="${esc(doc.id)}">
            <div class="sb-inbox-full-row${isOverdue ? ' is-overdue-row' : ''}">
              ${hasSub
                ? `<button type="button" class="sb-tree-toggle" data-iact="toggle-sub" title="${isExp ? '하위 접기' : '하위 펼치기'}">${isExp ? '−' : '+'}</button>`
                : (canComplete
                  ? `<button type="button" class="sb-checkbox-sm${doc.completed ? ' checked' : ''}" data-iact="complete" title="완료 처리">${doc.completed ? '✓' : ''}</button>`
                  : `<span class="sb-nocomplete-dot" title="자료·메모는 완료 체크 불필요">•</span>`)}
              <div class="sb-inbox-item-text" data-open-doc="1" title="클릭하여 카드 속성 · 소속 · 다음 행동 편집">
                <div class="sb-inbox-item-title-row">
                  ${inboxMetaOpts.role ? `<span class="sb-role-pill-xs is-role-${role.toLowerCase()}">${role === 'N' ? '메모' : role}</span>` : ''}
                  ${doc.isTodayCore ? `<span class="sb-core-dot-star" title="오늘의 핵심">★</span>` : ''}
                  <span class="sb-inbox-item-title">${esc(displayHeadline)}</span>
                </div>
                ${subNaText ? `<div class="sb-card-sub-na">▶ ${esc(subNaText)}</div>` : ''}
                ${metaLineHtml}
              </div>
              <div class="sb-par-btns sb-par-btns-minimal">
                <button type="button" class="sb-mini-icon-act" data-iact="add-sub" title="하위 카드 추가">+</button>
                <button type="button" class="sb-mini-icon-act is-del" data-iact="del" title="삭제">${svg('trash', 12)}</button>
              </div>
            </div>
            ${inlineSubTargetId === doc.id ? renderInlineDashSubFormHtml(doc.id, 1) : ''}
            ${hasSub && isExp ? renderSubCardsTreeHtml(doc.id, 1) : ''}
          </div>
        `;
      };

      const fullGroups = groupDocsByPara(docsToShow);
      html += fullGroups.map((grp) => `
        <div class="sb-inbox-group is-grp-${grp.kind}">
          <div class="sb-inbox-group-head">
            <span class="sb-inbox-grp-badge is-grp-${grp.kind}">${esc(grp.badge)}</span>
            <span class="sb-inbox-grp-title">${esc(grp.title)}</span>
            <span class="sb-inbox-grp-cnt">${grp.docs.length}</span>
          </div>
          <div class="sb-inbox-group-items">
            ${grp.docs.map(renderFullInboxRow).join('')}
          </div>
        </div>
      `).join('');

      html += tasksToShow.map((t) => `
        <div class="sb-inbox-full-row" data-task-id="${esc(t.id)}">
          <span class="sb-inbox-item-ico">${svg('star', 15)}</span>
          <div class="sb-inbox-item-text">
            <div class="sb-inbox-item-title">${esc(t.title)}</div>
            <div class="sb-inbox-item-snippet">할 일 대기 목록</div>
          </div>
          <div class="sb-par-btns">
            <button type="button" class="sb-btn-subtle" data-tact="up">핵심 3가지로</button>
            <button type="button" class="sb-btn-subtle" data-tact="done">완료</button>
            <button type="button" class="sb-mini-ghost" data-tact="del" title="삭제">${svg('trash', 13)}</button>
          </div>
        </div>
      `).join('');

      listEl.innerHTML = html;

      $('sb-backlog-add-form')?.addEventListener('submit', (e) => {
        e.preventDefault();
        const inp = $('sb-backlog-add-input');
        const title = String(inp?.value || '').trim();
        if (!title) return;
        const cur = hooks.loadDfpState();
        cur.backlog.unshift({ id: `t-${Store.genId()}`, title });
        hooks.saveDfpState(cur);
        renderAll();
      });

      listEl.querySelectorAll('.sb-inbox-item-wrap[data-doc-id]').forEach((row) => {
        const doc = Store.findNodeAndParent(row.dataset.docId)?.node;
        if (!doc) return;
        row.querySelector('[data-iact="complete"]')?.addEventListener('click', (e) => {
          e.stopPropagation();
          doc.completed = !doc.completed;
          doc.completedAt = doc.completed ? Date.now() : 0;
          Store.touchNode(doc);
          hooks.saveAndRender();
          Store.notifyDocCompletionChanged?.(doc);
          renderAll();
          hooks.showToast(doc.completed ? `✅ "${doc.name.replace(/\.md$/i, '')}" 완료 처리됨` : '미완료로 복원됨');
        });
        row.querySelector('[data-iact="toggle-sub"]')?.addEventListener('click', (e) => {
          e.stopPropagation();
          if (expandedDashIds.has(doc.id)) expandedDashIds.delete(doc.id);
          else expandedDashIds.add(doc.id);
          renderAll();
        });
        row.querySelector('[data-iact="cycle-role"]')?.addEventListener('click', (e) => {
          e.stopPropagation();
          const cur = Store.getCardRole(doc);
          const next = cur === 'T' ? 'S' : (cur === 'S' ? 'R' : 'T');
          Store.setCardRole(doc, next);
          hooks.saveAndRender();
          renderAll();
        });
        row.querySelector('[data-iact="clarify"]')?.addEventListener('click', (e) => {
          e.stopPropagation();
          gtd?.openClarifyModal(doc);
        });
        row.querySelector('[data-iact="extract"]')?.addEventListener('click', (e) => {
          e.stopPropagation();
          gtd?.openExtractModal(doc);
        });
        row.querySelector('[data-iact="toggle-core"]')?.addEventListener('click', (e) => {
          e.stopPropagation();
          const next = !doc.isTodayCore;
          Store.setCardTodayCore(doc, next);
          hooks.saveAndRender();
          renderAll();
          hooks.showToast(next ? '★ 오늘의 핵심에 올렸습니다.' : '오늘의 핵심에서 내렸습니다.');
        });
        row.querySelector('[data-iact="add-sub"]')?.addEventListener('click', (e) => {
          e.stopPropagation();
          inlineSubTargetId = inlineSubTargetId === doc.id ? null : doc.id;
          expandedDashIds.add(doc.id);
          renderAll();
          listEl.querySelector('.sb-sub-title-inp')?.focus();
        });
        row.querySelector('[data-iact="del"]')?.addEventListener('click', (e) => {
          e.stopPropagation();
          if (deleteCardNode(doc)) hooks.showToast('카드가 삭제되었습니다.');
        });
        row.querySelector('[data-open-doc]')?.addEventListener('click', () => hooks.launchItemDirectly(doc));
        row.querySelector('[data-locate-doc]')?.addEventListener('click', () => hooks.navigateToNode(doc));
        row.querySelectorAll('[data-par]').forEach((btn) => {
          btn.addEventListener('click', (e) => {
            e.stopPropagation();
            openQuickClassifyMenu(btn, doc, btn.dataset.par);
          });
        });
      });

      bindSubCardEvents(listEl);

      listEl.querySelectorAll('[data-task-id]').forEach((row) => {
        const tid = row.dataset.taskId;
        row.querySelector('[data-tact="up"]')?.addEventListener('click', () => {
          const cur = hooks.loadDfpState();
          if (cur.top3.length >= 3) { hooks.showToast('오늘의 핵심 3가지가 모두 찼습니다.'); return; }
          const idx = cur.backlog.findIndex((x) => x.id === tid);
          if (idx >= 0) { cur.top3.push(cur.backlog.splice(idx, 1)[0]); hooks.saveDfpState(cur); renderAll(); }
        });
        row.querySelector('[data-tact="done"]')?.addEventListener('click', () => {
          const cur = hooks.loadDfpState();
          const idx = cur.backlog.findIndex((x) => x.id === tid);
          if (idx >= 0) {
            cur.archive.unshift({ ...cur.backlog.splice(idx, 1)[0], completedAt: hooks.getTodayYMD() });
            hooks.saveDfpState(cur);
            renderAll();
          }
        });
        row.querySelector('[data-tact="del"]')?.addEventListener('click', () => {
          const cur = hooks.loadDfpState();
          cur.backlog = cur.backlog.filter((x) => x.id !== tid);
          hooks.saveDfpState(cur);
          renderAll();
        });
      });
    }

    // ---- Render PARA Stage Views (Project / Area / Resource / Archive) ----
    function renderParaStageView(canvas, stageType) {
      const meta = {
        project: { title: '프로젝트', sub: '마감일과 명확한 완료 기준이 있는 목표를 관리하고, 완료되면 보관소로 보내세요.' },
        area: { title: '영역', sub: '건강, 재무, 업무 등 지속적으로 기준을 유지해야 하는 책임 영역입니다.' },
        resource: { title: '자료', sub: '향후 참고할 지식, 가이드, 레퍼런스 주제를 모아 두는 공간입니다.' },
        archive: { title: '보관 (Archives)', sub: '완료된 프로젝트와 더 이상 활성 상태가 아닌 영역·자료를 안전하게 보관합니다.' }
      }[stageType];

      if (stageType === 'project') {
        const allActive = getActiveProjects();
        const allCompleted = Store.getParaEntities('project', { onlyArchived: true });
        const filtered = projectFilter === 'completed'
          ? allCompleted
          : (projectFilter === 'hold'
            ? allActive.filter((p) => p.status === 'hold')
            : (projectFilter === 'active'
              ? allActive.filter((p) => p.status !== 'hold')
              : allActive));
        canvas.innerHTML = `
          <header class="sb-page-header">
            <div>
              <h1 class="sb-page-title">${meta.title}</h1>
              <p class="sb-page-sub">${meta.sub}</p>
            </div>
            <div style="display:flex; gap:8px; align-items:center;">
              ${renderProjOptsPopoverHtml('sb-stage-proj-opts-btn')}
              <button type="button" class="sb-btn-subtle" id="sb-stage-qr-import">📥 CSV 복원</button>
              <button type="button" class="sb-btn-primary" id="sb-stage-add-btn">＋ 새 프로젝트</button>
            </div>
          </header>
          <section class="sb-card">
            <div class="sb-subtabs">
              <button type="button" class="sb-subtab${projectFilter === 'active' || projectFilter === 'all' ? ' active' : ''}" data-pf="active">진행중 프로젝트 <span>${allActive.filter((p) => p.status !== 'hold').length}</span></button>
              <button type="button" class="sb-subtab${projectFilter === 'hold' ? ' active' : ''}" data-pf="hold">대기중 프로젝트 <span>${allActive.filter((p) => p.status === 'hold').length}</span></button>
              <button type="button" class="sb-subtab${projectFilter === 'completed' ? ' active' : ''}" data-pf="completed">완료 프로젝트 <span>${allCompleted.length}</span></button>
            </div>
            <div id="sb-stage-proj-table"></div>
          </section>
        `;
        $('sb-stage-add-btn')?.addEventListener('click', () => openProjectModal(null, 'project'));
        $('sb-stage-proj-opts-btn')?.addEventListener('click', (e) => {
          e.stopPropagation();
          showProjOptsPop = !showProjOptsPop;
          renderParaStageView(canvas, 'project');
        });
        canvas.querySelectorAll('[data-proj-opt]').forEach((chk) => {
          chk.addEventListener('change', () => {
            projViewOpts[chk.dataset.projOpt] = chk.checked;
            saveProjViewOpts();
            renderParaStageView(canvas, 'project');
          });
        });
        $('sb-stage-qr-import')?.addEventListener('click', () => {
          global.BrainQrSync?.openQrImportModal({ ...hooks, onRestored: () => renderAll() });
        });
        canvas.querySelectorAll('[data-pf]').forEach((b) => {
          b.addEventListener('click', () => { projectFilter = b.dataset.pf; renderParaStageView(canvas, 'project'); });
        });
        renderProjectsTableInto($('sb-stage-proj-table'), filtered, false);
        return;
      }

      if (stageType === 'archive') {
        const allArchived = Store.getParaEntities('archive').sort((a, b) => (b.archivedAt || 0) - (a.archivedAt || 0));
        const filtered = archiveFilter === 'all' ? allArchived : allArchived.filter((e) => e.paraType === archiveFilter);
        const typeKo = { project: '프로젝트', area: '영역', resource: '자료' };

        canvas.innerHTML = `
          <header class="sb-page-header">
            <div>
              <h1 class="sb-page-title">${meta.title}</h1>
              <p class="sb-page-sub">${meta.sub}</p>
            </div>
            <button type="button" class="sb-btn-subtle" id="sb-archive-qr-import">📥 CSV 복원</button>
          </header>
          <section class="sb-card">
            <div class="sb-subtabs">
              <button type="button" class="sb-subtab${archiveFilter === 'all' ? ' active' : ''}" data-af="all">전체 <span>${allArchived.length}</span></button>
              <button type="button" class="sb-subtab${archiveFilter === 'project' ? ' active' : ''}" data-af="project">완료 프로젝트 <span>${allArchived.filter((e) => e.paraType === 'project').length}</span></button>
              <button type="button" class="sb-subtab${archiveFilter === 'area' ? ' active' : ''}" data-af="area">보관 영역 <span>${allArchived.filter((e) => e.paraType === 'area').length}</span></button>
              <button type="button" class="sb-subtab${archiveFilter === 'resource' ? ' active' : ''}" data-af="resource">보관 자료 <span>${allArchived.filter((e) => e.paraType === 'resource').length}</span></button>
            </div>
            <div class="sb-entity-grid" id="sb-archive-grid"></div>
          </section>
        `;
        canvas.querySelectorAll('[data-af]').forEach((b) => {
          b.addEventListener('click', () => { archiveFilter = b.dataset.af; renderParaStageView(canvas, 'archive'); });
        });
        $('sb-archive-qr-import')?.addEventListener('click', () => {
          global.BrainQrSync?.openQrImportModal({ ...hooks, onRestored: () => renderAll() });
        });
        const grid = $('sb-archive-grid');
        if (filtered.length === 0) {
          grid.innerHTML = `<div class="sb-empty-line"><span>보관된 항목이 아직 없어요 · 프로젝트를 완료하면 이곳에 차곡차곡 쌓입니다.</span></div>`;
          return;
        }
        grid.innerHTML = filtered.map((ent) => `
          <div class="sb-entity-card" data-eid="${esc(ent.id)}">
            <div class="sb-entity-card-top">
              <span class="sb-status-pill is-done">${typeKo[ent.paraType] || '보관'} · 완료</span>
              <span class="sb-entity-date">보관 · ${esc(formatRelativeTime(ent.archivedAt || ent.updatedAt))}</span>
            </div>
            <div class="sb-entity-card-title">${esc(ent.name)}</div>
            <div class="sb-entity-card-desc">${esc(ent.summary || `연결된 자료 ${getLinkedCount(ent.id)}건`)}</div>
            <div class="sb-entity-card-foot">
              <button type="button" class="sb-link-btn" data-eact="open">자료 보기 (${getLinkedCount(ent.id)})</button>
              <div class="sb-flex-gap-xs">
                <button type="button" class="sb-btn-subtle" data-eact="qr" title="자료구조 DB CSV로 내보내기">📄 CSV</button>
                <button type="button" class="sb-btn-subtle" data-eact="restore">활성으로 복원</button>
              </div>
            </div>
          </div>
        `).join('');
        grid.querySelectorAll('.sb-entity-card').forEach((card) => {
          const ent = Store.findParaEntity(card.dataset.eid);
          if (!ent) return;
          card.querySelector('[data-eact="open"]')?.addEventListener('click', () => {
            hooks.setHomeMode(false);
            hooks.openParaVirtualView({ mode: 'entity', entityId: ent.id });
          });
          card.querySelector('[data-eact="qr"]')?.addEventListener('click', () => {
            const pkg = global.BrainQrSync?.buildParaEntityCsv(ent.id);
            if (pkg) global.BrainQrSync.openQrExportModal(pkg, hooks);
          });
          card.querySelector('[data-eact="restore"]')?.addEventListener('click', () => {
            Store.archiveParaEntity(ent.id, false);
            hooks.saveAndRender();
            renderAll();
            hooks.showToast(`"${ent.name}" 활성 목록으로 복원했습니다.`);
          });
        });
        return;
      }

      // Area or Resource view
      const list = Store.getParaEntities(stageType, { onlyActive: true });
      canvas.innerHTML = `
        <header class="sb-page-header">
          <div>
            <h1 class="sb-page-title">${meta.title}</h1>
            <p class="sb-page-sub">${meta.sub}</p>
          </div>
          <div style="display:flex; gap:8px;">
            <button type="button" class="sb-btn-subtle" id="sb-stage-qr-import">📥 CSV 복원</button>
            <button type="button" class="sb-btn-primary" id="sb-stage-add-btn">＋ 새 ${meta.title}</button>
          </div>
        </header>
        <section class="sb-card">
          <div class="sb-entity-grid" id="sb-stage-entity-grid"></div>
        </section>
      `;
      $('sb-stage-add-btn')?.addEventListener('click', () => openProjectModal(null, stageType));
      $('sb-stage-qr-import')?.addEventListener('click', () => {
        global.BrainQrSync?.openQrImportModal({ ...hooks, onRestored: () => renderAll() });
      });
      const grid = $('sb-stage-entity-grid');
      if (list.length === 0) {
        grid.innerHTML = `
          <div class="sb-empty-line">
            <span>아직 등록된 ${meta.title}가 없어요</span>
            <button type="button" class="sb-empty-cta" id="sb-empty-stage-add">· 새 ${meta.title} 만들기</button>
          </div>
        `;
        $('sb-empty-stage-add')?.addEventListener('click', () => openProjectModal(null, stageType));
        return;
      }
      grid.innerHTML = list.map((ent) => `
        <div class="sb-entity-card" data-eid="${esc(ent.id)}">
          <div class="sb-entity-card-top">
            <span class="sb-card-ico">${svg(stageType, 15)}</span>
            <span class="sb-entity-date">연결 자료 ${getLinkedCount(ent.id)}건</span>
          </div>
          <div class="sb-entity-card-title">${esc(ent.name)}</div>
          <div class="sb-entity-card-desc">${esc(ent.summary || '설명 없음 · 클릭하여 편집')}</div>
          <div class="sb-entity-card-foot">
            <button type="button" class="sb-link-btn" data-eact="open">탐색기에서 열기</button>
            <div class="sb-flex-gap-xs">
              <button type="button" class="sb-btn-subtle" data-eact="qr" title="자료구조 DB CSV로 내보내기">📄 CSV</button>
              <button type="button" class="sb-btn-subtle" data-eact="edit">편집</button>
              <button type="button" class="sb-btn-subtle" data-eact="archive">보관</button>
            </div>
          </div>
        </div>
      `).join('');

      grid.querySelectorAll('.sb-entity-card').forEach((card) => {
        const ent = Store.findParaEntity(card.dataset.eid);
        if (!ent) return;
        card.querySelector('[data-eact="open"]')?.addEventListener('click', () => {
          if (stageType === 'resource') {
            openResourceDetail(ent.id);
            return;
          }
          hooks.setHomeMode(false);
          hooks.openParaVirtualView({ mode: 'entity', entityId: ent.id });
        });
        card.querySelector('[data-eact="qr"]')?.addEventListener('click', () => {
          const pkg = global.BrainQrSync?.buildParaEntityCsv(ent.id);
          if (pkg) global.BrainQrSync.openQrExportModal(pkg, hooks);
        });
        card.querySelector('[data-eact="edit"]')?.addEventListener('click', () => openProjectModal(ent, stageType));
        card.querySelector('[data-eact="archive"]')?.addEventListener('click', () => {
          Store.archiveParaEntity(ent.id, true);
          hooks.saveAndRender();
          renderAll();
          hooks.showToast(`"${ent.name}" 보관소로 이동했습니다.`);
        });
      });
    }

    // ---- Weekly Review View (오래된 프로젝트 · 미분류 알림 · 단계별 요약) ----
    function getReviewAlerts() {
      const projects = getActiveProjects();
      const now = Date.now();
      const STALE_MS = 14 * 86400000;
      const staleOrOverdue = projects.filter((p) => {
        const dday = computeDdayInfo(p.dueDate);
        const untouched = now - (p.updatedAt || p.createdAt || now) >= STALE_MS;
        return dday.overdue || (dday.days !== null && dday.days <= 7) || p.status === 'hold' || untouched;
      });
      const inbox = getUnifiedInboxData();
      return {
        staleOrOverdue,
        inbox,
        totalAlerts: staleOrOverdue.length + (inbox.totalCount > 0 ? 1 : 0)
      };
    }

    function renderWeeklyReviewView(canvas) {
      Store.syncOverdueTasksToWaiting();
      const { staleOrOverdue, inbox } = getReviewAlerts();
      const activeProjs = getActiveProjects();
      const projsWithoutNextAction = activeProjs.filter((p) => Store.getProjectNextActionEntries(p.id, hooks.isItemVisible).length === 0);
      const allDocs = getAllVisibleDocs();
      const waitingDocs = allDocs.filter((d) => !d.completed && d.gtdStatus === 'waiting');
      const somedayDocs = allDocs.filter((d) => !d.completed && d.gtdStatus === 'someday');
      const wrCfg = Store.state.weeklyReviewConfig || { reviewWeekday: 0, checklist: { inbox: false, waiting: false, someday: false }, lastReviewedDate: '' };
      const dayKo = ['일요일', '월요일', '화요일', '수요일', '목요일', '금요일', '토요일'];

      const pCount = activeProjs.length;
      const aCount = Store.getParaEntities('area', { onlyActive: true }).length;
      const rCount = Store.getParaEntities('resource', { onlyActive: true }).length;
      const archCount = Store.getParaEntities('archive').length;
      const classifiedPct = allDocs.length > 0
        ? Math.round(((allDocs.length - inbox.unassignedDocs.length) / allDocs.length) * 100)
        : 100;

      canvas.innerHTML = `
        <header class="sb-page-header">
          <div>
            <h1 class="sb-page-title">주간 리뷰 (GTD + PARA)</h1>
            <p class="sb-page-sub">수신함 비우기 → 대기/누락 목록 확인 → 언젠가 목록 훑기 → 다음 행동 없는 프로젝트 점검까지 한 번에 완료하세요.</p>
          </div>
          <div class="sb-flex-gap-xs">
            <label class="sb-date-field">
              <span>매주 알림 요일</span>
              <select id="sb-wr-weekday" class="sb-field-select">
                ${dayKo.map((d, i) => `<option value="${i}"${Number(wrCfg.reviewWeekday) === i ? ' selected' : ''}>매주 ${d}</option>`).join('')}
              </select>
            </label>
            <button type="button" class="sb-btn-subtle" id="sb-wr-mark-done">✓ 이번 주 리뷰 완료</button>
            <button type="button" class="sb-btn-primary" id="sb-save-weekly-note">주간 리뷰 MD 저장</button>
          </div>
        </header>

        <!-- GTD 3단계 주간 리뷰 체크리스트 -->
        <section class="sb-card sb-wr-checklist-card">
          <div class="sb-card-head">
            <h2 class="sb-card-title">📋 GTD 주간 리뷰 체크리스트</h2>
            <span class="sb-page-sub" style="margin:0;">${wrCfg.lastReviewedDate ? `최근 완료일: ${esc(wrCfg.lastReviewedDate)}` : '아직 완료 기록 없음'}</span>
          </div>
          <div class="sb-wr-steps">
            <label class="sb-wr-step-row">
              <input type="checkbox" data-wr-chk="inbox"${wrCfg.checklist?.inbox ? ' checked' : ''}>
              <span><b>1. 수신함 비우기</b> (현재 미분류 ${inbox.totalCount}건)</span>
              <button type="button" class="sb-link-btn" id="sb-review-goto-inbox">수신함 열기 →</button>
            </label>
            <label class="sb-wr-step-row">
              <input type="checkbox" data-wr-chk="waiting"${wrCfg.checklist?.waiting ? ' checked' : ''}>
              <span><b>2. 프로젝트 대기 · 누락 목록 확인</b> (위임·기간누락 ${waitingDocs.length}건)</span>
              <button type="button" class="sb-link-btn" data-jump-na="1">다음 행동/대기 열기 →</button>
            </label>
            <label class="sb-wr-step-row">
              <input type="checkbox" data-wr-chk="someday"${wrCfg.checklist?.someday ? ' checked' : ''}>
              <span><b>3. 언젠가(Someday) 목록 훑기</b> (현재 ${somedayDocs.length}건)</span>
            </label>
          </div>
        </section>

        <!-- 단계별 PARA 요약 -->
        <section class="sb-kpi-grid">
          <div class="sb-kpi-card is-static">
            <div class="sb-kpi-icon">${svg('project', 16)}</div>
            <div class="sb-kpi-label">프로젝트 (다음행동 없음 ${projsWithoutNextAction.length})</div>
            <div class="sb-kpi-val">${pCount}</div>
          </div>
          <div class="sb-kpi-card is-static">
            <div class="sb-kpi-icon">${svg('area', 16)}</div>
            <div class="sb-kpi-label">영역</div>
            <div class="sb-kpi-val">${aCount}</div>
          </div>
          <div class="sb-kpi-card is-static">
            <div class="sb-kpi-icon">${svg('resource', 16)}</div>
            <div class="sb-kpi-label">자료</div>
            <div class="sb-kpi-val">${rCount}</div>
          </div>
          <div class="sb-kpi-card is-static">
            <div class="sb-kpi-icon">${svg('archive', 16)}</div>
            <div class="sb-kpi-label">보관 · 분류율 ${classifiedPct}%</div>
            <div class="sb-kpi-val">${archCount}</div>
          </div>
        </section>

        <!-- 다음 행동 없는 프로젝트 점검 -->
        <section class="sb-card">
          <div class="sb-card-head">
            <div class="sb-card-title-wrap">
              <span class="sb-card-ico">${svg('alert', 16)}</span>
              <h2 class="sb-card-title">다음 행동이 없는 프로젝트 점검 (${projsWithoutNextAction.length})</h2>
            </div>
          </div>
          ${projsWithoutNextAction.length === 0
            ? `<div class="sb-empty-line"><span>모든 활성 프로젝트에 다음 행동이 정의되어 있어요 · 완벽해요!</span></div>`
            : `<div class="sb-req-list">
                ${projsWithoutNextAction.map((p) => `
                  <div class="sb-req-row is-overdue-row">
                    <span><span class="sb-code-pill-xs">${esc(Store.getParaCode(p))}</span> <strong>${esc(p.name)}</strong> <small style="color:var(--danger);">다음 행동 0건</small></span>
                    <button type="button" class="sb-mini-accent" data-wr-add-na="${esc(p.id)}">＋ 다음 행동 정의</button>
                  </div>
                `).join('')}
              </div>`}
        </section>

        <section class="sb-home-grid">
          <div class="sb-card">
            <div class="sb-card-head">
              <div class="sb-card-title-wrap">
                <span class="sb-card-ico">${svg('alert', 16)}</span>
                <h2 class="sb-card-title">오래되거나 마감 임박 프로젝트 (${staleOrOverdue.length})</h2>
              </div>
            </div>
            <div id="sb-review-projects"></div>
          </div>

          <div class="sb-card">
            <div class="sb-card-head">
              <div class="sb-card-title-wrap">
                <span class="sb-card-ico">${svg('clock', 16)}</span>
                <h2 class="sb-card-title">대기 · 누락 (${waitingDocs.length}) & 언젠가 (${somedayDocs.length})</h2>
              </div>
            </div>
            <div class="sb-inbox-full-list">
              ${waitingDocs.slice(0, 4).map((d) => `
                <div class="sb-inbox-full-row is-overdue-row">
                  <div class="sb-inbox-item-text">
                    <div class="sb-inbox-item-title">${d.missedToWaiting ? '🔴 기간누락' : '⏳ 위임대기'} · ${esc(d.name.replace(/\.md$/i, ''))}</div>
                  </div>
                  <button type="button" class="sb-btn-subtle" data-wr-clarify="${esc(d.id)}">명확화</button>
                </div>
              `).join('')}
              ${somedayDocs.slice(0, 4).map((d) => `
                <div class="sb-inbox-full-row">
                  <div class="sb-inbox-item-text">
                    <div class="sb-inbox-item-title">☁️ 언젠가 · ${esc(d.name.replace(/\.md$/i, ''))}</div>
                  </div>
                  <button type="button" class="sb-btn-subtle" data-wr-clarify="${esc(d.id)}">활성화</button>
                </div>
              `).join('')}
              ${waitingDocs.length === 0 && somedayDocs.length === 0 ? `<div class="sb-empty-line"><span>대기 목록과 언젠가 목록이 깔끔합니다.</span></div>` : ''}
            </div>
          </div>
        </section>
      `;

      $('sb-wr-weekday')?.addEventListener('change', (e) => {
        Store.updateWeeklyReviewConfig({ reviewWeekday: Number(e.target.value) });
        hooks.showToast(`🗓️ 매주 ${dayKo[Number(e.target.value)]}에 주간 리뷰 알림이 표시됩니다.`);
      });
      $('sb-wr-mark-done')?.addEventListener('click', () => {
        const today = hooks.getTodayYMD();
        Store.updateWeeklyReviewConfig({ lastReviewedDate: today, checklist: { inbox: true, waiting: true, someday: true } });
        Store.logChange({ category: 'general', message: `주간 리뷰 완료 (${today})` });
        hooks.showToast('✅ 이번 주 주간 리뷰를 완료 표시했습니다!');
        renderWeeklyReviewView(canvas);
      });
      canvas.querySelectorAll('[data-wr-chk]').forEach((chk) => {
        chk.addEventListener('change', () => {
          Store.updateWeeklyReviewConfig({ checklist: { [chk.dataset.wrChk]: Boolean(chk.checked) } });
        });
      });
      canvas.querySelector('[data-jump-na]')?.addEventListener('click', () => {
        activeView = 'next-actions';
        renderAll();
      });
      canvas.querySelectorAll('[data-wr-add-na]').forEach((b) => {
        b.addEventListener('click', () => openProjectDetail(b.dataset.wrAddNa, 'next-actions'));
      });
      canvas.querySelectorAll('[data-wr-clarify]').forEach((b) => {
        b.addEventListener('click', () => {
          const doc = Store.findNodeAndParent(b.dataset.wrClarify)?.node;
          if (doc) gtd?.openClarifyModal(doc);
        });
      });

      $('sb-review-goto-inbox')?.addEventListener('click', () => {
        activeView = 'inbox';
        renderAll();
      });

      const projWrap = $('sb-review-projects');
      if (staleOrOverdue.length === 0) {
        projWrap.innerHTML = `<div class="sb-empty-line"><span>지연되거나 오래된 프로젝트가 없어요 · 순조롭게 진행 중입니다.</span></div>`;
      } else {
        renderProjectsTableInto(projWrap, staleOrOverdue, true);
      }

      $('sb-save-weekly-note')?.addEventListener('click', () => {
        const today = hooks.getTodayYMD();
        const summaryBody =
          `## ${today} GTD + PARA 주간 리뷰\n\n` +
          `### 단계별 요약\n` +
          `- **프로젝트**: ${pCount}건 (다음 행동 없음 ${projsWithoutNextAction.length}건 · 점검 필요 ${staleOrOverdue.length}건)\n` +
          `- **영역**: ${aCount}건 · **자료**: ${rCount}건 · **보관**: ${archCount}건\n` +
          `- **수신함 미분류**: ${inbox.totalCount}건 (전체 분류율 ${classifiedPct}%)\n` +
          `- **대기/누락**: ${waitingDocs.length}건 · **언젠가**: ${somedayDocs.length}건\n\n` +
          `### 다음 행동 없는 프로젝트\n` +
          (projsWithoutNextAction.length ? projsWithoutNextAction.map((p) => `- ${Store.getParaCode(p)} ${p.name}`).join('\n') : '- 없음') +
          `\n\n### 다음 주 핵심 목표\n- \n`;
        const doc = captureQuickMemo({ title: `${today} 주간 리뷰`, body: summaryBody });
        if (doc) hooks.launchItemDirectly(doc);
      });
    }

    // ---- Dedicated Resource Knowledge Workspace (v0.9) ----
    let activeResourceId = null;
    let resDetailSort = 'citations'; // 'citations' | 'updated' | 'name'
    let resDetailTag = 'all';
    let resDetailQuery = '';

    function openResourceDetail(resourceId) {
      if (!resourceId) return;
      activeResourceId = resourceId;
      activeView = 'resource-detail';
      renderAll();
    }

    function renderResourceDetailView(canvas, resourceId) {
      const ent = Store.findParaEntity(resourceId);
      if (!ent) {
        activeView = 'resource';
        activeResourceId = null;
        renderAll();
        return;
      }
      const code = Store.getParaCode(ent);
      const linkedDocs = Store.getProjectLinkedDocs(ent.id, hooks.isItemVisible);
      const allTagsSet = new Set();
      let totalCitations = 0;
      let totalReports = 0;
      const citingProjectsMap = new Map();

      linkedDocs.forEach((d) => {
        const cites = Store.getDeliverableCitationCount(d.id);
        totalCitations += cites;
        totalReports += Array.isArray(d.embeddedReports) ? d.embeddedReports.length : 0;
        Store.getCardTags(d).forEach((t) => allTagsSet.add(t));
        const rels = Store.getRelationsForNode(d.id);
        (rels.projects || []).forEach(({ node }) => {
          if (node && !citingProjectsMap.has(node.id)) citingProjectsMap.set(node.id, node);
        });
        const refTasks = Store.getTasksReferencingDoc ? Store.getTasksReferencingDoc(d.id, hooks.isItemVisible) : [];
        refTasks.forEach((td) => {
          const tRels = Store.getRelationsForNode(td.id);
          (tRels.projects || []).forEach(({ node }) => {
            if (node && !citingProjectsMap.has(node.id)) citingProjectsMap.set(node.id, node);
          });
        });
      });

      const citingProjects = Array.from(citingProjectsMap.values());
      const allTags = Array.from(allTagsSet);
      const q = resDetailQuery.trim().toLowerCase();
      let filtered = linkedDocs.filter((d) => {
        if (resDetailTag !== 'all' && !Store.getCardTags(d).includes(resDetailTag)) return false;
        if (q) {
          const hay = `${d.name || ''} ${d.wikiCoreSummary || ''} ${d.summary || ''}`.toLowerCase();
          if (!hay.includes(q)) return false;
        }
        return true;
      });
      filtered.sort((a, b) => {
        if (resDetailSort === 'citations') return Store.getDeliverableCitationCount(b.id) - Store.getDeliverableCitationCount(a.id);
        if (resDetailSort === 'name') return String(a.name || '').localeCompare(String(b.name || ''), 'ko');
        return (b.updatedAt || b.createdAt || 0) - (a.updatedAt || a.createdAt || 0);
      });

      canvas.innerHTML = `
        <header class="sb-page-header">
          <div>
            <div style="display:flex; align-items:center; gap:8px; margin-bottom:4px;">
              <button type="button" class="sb-mini-ghost" id="sb-resd-back">← 자료 목록</button>
              <span class="sb-code-pill-xs">${esc(code)}</span>
              <span class="sb-muted-sm">지식 리소스 워크스페이스</span>
            </div>
            <h1 class="sb-page-title">📚 ${esc(ent.name)}</h1>
            <p class="sb-page-sub">${esc(ent.summary || '이 리소스에 축적된 지식 문서, 핵심 요약, 인용 현황, 활용 프로젝트를 한눈에 관리합니다.')}</p>
          </div>
          <div style="display:flex; gap:6px; flex-wrap:wrap; align-items:center;">
            <button type="button" class="sb-btn-primary" id="sb-resd-new-doc">＋ 새 지식 문서</button>
            <button type="button" class="sb-btn-subtle" id="sb-resd-qr">📄 CSV 내보내기</button>
            <button type="button" class="sb-btn-subtle" id="sb-resd-edit">✏️ 리소스 편집</button>
            <button type="button" class="sb-btn-subtle" id="sb-resd-explorer">📂 탐색기</button>
          </div>
        </header>

        <section class="sb-resd-kpis">
          <div class="sb-resd-kpi"><span>축적된 지식 문서</span><strong>${linkedDocs.length}건</strong></div>
          <div class="sb-resd-kpi"><span>누적 인용·참조</span><strong>${totalCitations}회</strong></div>
          <div class="sb-resd-kpi"><span>활용 중인 프로젝트</span><strong>${citingProjects.length}개</strong></div>
          <div class="sb-resd-kpi"><span>첨부 HTML·PDF 보고서</span><strong>${totalReports}건</strong></div>
        </section>

        ${citingProjects.length > 0 ? `
          <section class="sb-card" style="margin-bottom:14px; padding:12px 14px;">
            <div style="font-size:0.8rem; font-weight:700; margin-bottom:8px;">🚀 이 리소스를 활용 중인 프로젝트</div>
            <div style="display:flex; gap:6px; flex-wrap:wrap;">
              ${citingProjects.map((p) => `<button type="button" class="sb-filter-chip active" data-resd-proj="${esc(p.id)}">${esc(Store.getParaCode(p))} ${esc(p.name)}</button>`).join('')}
            </div>
          </section>
        ` : ''}

        <section class="sb-card">
          <div style="display:flex; align-items:center; justify-content:space-between; gap:8px; flex-wrap:wrap; margin-bottom:10px;">
            <div style="display:flex; gap:5px; flex-wrap:wrap; align-items:center;">
              <button type="button" class="sb-filter-chip${resDetailTag === 'all' ? ' active' : ''}" data-resd-tag="all">전체 (${linkedDocs.length})</button>
              ${allTags.slice(0, 14).map((t) => `<button type="button" class="sb-filter-chip${resDetailTag === t ? ' active' : ''}" data-resd-tag="${esc(t)}">#${esc(t)}</button>`).join('')}
            </div>
            <div style="display:flex; gap:6px; align-items:center;">
              <input type="text" id="sb-resd-search" class="sb-field-input" value="${esc(resDetailQuery)}" placeholder="리소스 내 문서 검색..." style="width:180px; padding:5px 9px; font-size:0.78rem;">
              <select id="sb-resd-sort" class="sb-field-select" style="padding:5px 8px; font-size:0.76rem;">
                <option value="citations"${resDetailSort === 'citations' ? ' selected' : ''}>인용수 높은 순</option>
                <option value="updated"${resDetailSort === 'updated' ? ' selected' : ''}>최근 수정순</option>
                <option value="name"${resDetailSort === 'name' ? ' selected' : ''}>이름순</option>
              </select>
            </div>
          </div>

          <div class="sb-resd-grid">
            ${filtered.length === 0
              ? `<div class="sb-empty-line"><span>조건에 맞는 지식 문서가 없습니다. 상단 [+ 새 지식 문서] 버튼으로 첫 문서를 작성해 보세요.</span></div>`
              : filtered.map((d) => {
                  const cleanTitle = String(d.name || '').replace(/\.md$/i, '');
                  const cites = Store.getDeliverableCitationCount(d.id);
                  const tags = Store.getCardTags(d);
                  const repCnt = Array.isArray(d.embeddedReports) ? d.embeddedReports.length : 0;
                  const core = String(d.wikiCoreSummary || '').trim() || String(d.summary || '').replace(/^#+\s*/gm, '').replace(/:::[\s\S]*?:::/g, '').trim().slice(0, 110);
                  return `
                    <div class="sb-resd-card" data-resd-doc="${esc(d.id)}">
                      <div class="sb-resd-card-top">
                        <span class="sb-resd-card-title">${esc(d.wikiIcon || d.icon || '📄')} ${esc(cleanTitle)}</span>
                        <span class="sb-cite-mini">인용 ${cites}</span>
                      </div>
                      <div class="sb-resd-card-core">${esc(core || '핵심 요약 없음')}</div>
                      <div class="sb-resd-card-meta">
                        ${tags.slice(0, 4).map((t) => `<span class="sb-tag-chip-xs">#${esc(t)}</span>`).join('')}
                        ${repCnt > 0 ? `<span class="sb-tag-chip-xs">📎 보고서 ${repCnt}</span>` : ''}
                      </div>
                      <div class="sb-resd-card-foot">
                        <button type="button" class="sb-mini-ghost" data-ract="wiki">🏡 위키</button>
                        <button type="button" class="sb-mini-ghost" data-ract="edit">📝 MD 편집</button>
                        <button type="button" class="sb-mini-ghost" data-ract="props">⚙️ 속성</button>
                      </div>
                    </div>
                  `;
                }).join('')}
          </div>
        </section>
      `;

      $('sb-resd-back')?.addEventListener('click', () => { activeView = 'resource'; activeResourceId = null; renderAll(); });
      $('sb-resd-new-doc')?.addEventListener('click', () => {
        if (global.BrainWiki) {
          const p = global.BrainWiki.ensurePage('제목없음', ent.id);
          if (p) {
            p.doc.summary = `# ${p.title}\n\n:::core\n이 문서의 핵심 요약을 입력하세요.\n:::\n\n여기에 내용을 작성하세요.\n`;
            Store.touchNode(p.doc); Store.persistFS();
            renderAll();
            hooks.launchItemDirectly(p.doc);
          }
        }
      });
      $('sb-resd-qr')?.addEventListener('click', () => {
        const pkg = global.BrainQrSync?.buildParaEntityCsv(ent.id);
        if (pkg) global.BrainQrSync.openQrExportModal(pkg, hooks);
      });
      $('sb-resd-edit')?.addEventListener('click', () => openProjectModal(ent, 'resource'));
      $('sb-resd-explorer')?.addEventListener('click', () => {
        hooks.setHomeMode(false);
        hooks.openParaVirtualView({ mode: 'entity', entityId: ent.id });
      });
      canvas.querySelectorAll('[data-resd-proj]').forEach((b) => {
        b.addEventListener('click', () => openProjectDetail(b.dataset.resdProj, 'cards'));
      });
      canvas.querySelectorAll('[data-resd-tag]').forEach((b) => {
        b.addEventListener('click', () => { resDetailTag = b.dataset.resdTag || 'all'; renderResourceDetailView(canvas, resourceId); });
      });
      $('sb-resd-search')?.addEventListener('input', (e) => { resDetailQuery = e.target.value; renderResourceDetailView(canvas, resourceId); });
      $('sb-resd-sort')?.addEventListener('change', (e) => { resDetailSort = e.target.value; renderResourceDetailView(canvas, resourceId); });
      canvas.querySelectorAll('.sb-resd-card[data-resd-doc]').forEach((card) => {
        const doc = Store.findNodeAndParent(card.dataset.resdDoc)?.node;
        if (!doc) return;
        card.querySelector('[data-ract="wiki"]')?.addEventListener('click', () => hooks.launchBuiltinApp?.('personal-wiki', doc.id));
        card.querySelector('[data-ract="edit"]')?.addEventListener('click', () => hooks.launchItemDirectly(doc));
        card.querySelector('[data-ract="props"]')?.addEventListener('click', () => openCardProps(doc));
      });
    }

    // ---- Main Render Dispatcher ----
    function renderRoutineBoxInto(container, { compact = false } = {}) {
      if (!container) return;
      const Engine = global.BrainViewEngine;
      const allDocs = getAllVisibleDocs();
      Engine?.syncRoutinesForToday?.(allDocs, hooks.getTodayYMD());
      const routines = Engine?.getRoutineDocs ? Engine.getRoutineDocs(allDocs) : [];
      const weekDays = Engine?.getCurrentWeekDays ? Engine.getCurrentWeekDays(hooks.getTodayYMD()) : [];

      container.innerHTML = `
        <div class="sb-card-head" style="margin-bottom:8px;">
          <div class="sb-card-title-wrap">
            <span class="sb-card-ico">🔁</span>
            <div>
              <h2 class="sb-card-title">루틴함 (주간 체크)</h2>
              <div class="sb-muted-sm">하루 완료해도 사라지지 않음 · 1개월(30일) 단위 구글 캘린더 자동 연동</div>
            </div>
          </div>
          <div class="sb-card-head-actions">
            <button type="button" class="sb-link-btn" data-rb-sync-gcal="1" title="등록된 루틴을 향후 1개월(30일) 구글 캘린더에 반영 · 만료 시 자동 연장">📅 캘린더 1개월 반영</button>
            ${compact ? `<button type="button" class="sb-link-btn" data-rb-open-full="1">전체 →</button>` : ''}
          </div>
        </div>

        ${routines.length === 0 ? `
          <div class="sb-empty-line"><span>등록된 반복 루틴이 아직 없습니다. 아래에서 바로 추가하거나 AI비서에게 루틴 등록을 요청해 보세요.</span></div>
        ` : `
          <div class="sb-routine-table">
            <div class="sb-routine-head-row">
              <div class="sb-routine-col-name">루틴 / 다음 행동</div>
              <div class="sb-routine-week-grid">
                ${weekDays.map((w) => `
                  <div class="sb-rw-head-cell${w.isToday ? ' is-today' : ''}">
                    <span>${w.label}</span>
                    <small>${w.shortDate}</small>
                  </div>
                `).join('')}
              </div>
              <div class="sb-routine-col-prog">이번 주</div>
            </div>
            ${routines.map((doc) => {
              const cleanTitle = String(doc.name || '').replace(/\.md$/i, '');
              const primaryNa = getPrimaryNextAction(doc);
              const rTime = String(doc.routine?.time || doc.startTime || '').trim();
              const schedSet = new Set(Engine.normalizeRoutineDays(doc.routine?.days || []));
              const prog = Engine.getRoutineWeekProgress(doc, weekDays);
              const untilTxt = doc.routine?.calendarSyncedUntil ? `📅 ~${doc.routine.calendarSyncedUntil.slice(5)}` : '📅 미반영';
              const timerSets = Array.isArray(doc.routine?.timer?.sets) ? doc.routine.timer.sets : [];
              const timerLabel = timerSets.length > 0 ? `⏱️ ${timerSets.length}세트` : '⏱️ 타이머';
              const rKindMeta = Engine?.getRoutineKindMeta ? Engine.getRoutineKindMeta(doc) : { kind: 'quota', icon: '🏋️', short: '운동/공부류 · 할당량', color: '#059669', bg: 'rgba(16,185,129,0.12)' };
              const todayYmd = hooks.getTodayYMD();
              // 시간 엄수류(punctual): 오늘 또는 이번 주 가장 최근 완료일의 완료 시각 & 목표 대비 차이 표시
              let pDelta = null;
              let pDeltaYmd = '';
              if (rKindMeta.kind === 'punctual' && Engine?.getRoutinePunctualDelta) {
                const candidates = [todayYmd, ...weekDays.map((w) => w.ymd).reverse()];
                for (const candYmd of candidates) {
                  const dlt = Engine.getRoutinePunctualDelta(doc, candYmd);
                  if (dlt) { pDelta = dlt; pDeltaYmd = candYmd; break; }
                }
              }
              return `
                <div class="sb-routine-row" draggable="true" data-rdoc="${esc(doc.id)}">
                  <div class="sb-routine-col-name" data-ract="open" title="클릭: MD 내용 열기 · 우클릭: 루틴 속성·이름변경·삭제 · 좌측 손잡이 드래그로 순서 변경">
                    <div class="sb-routine-name-line">
                      <span class="sb-routine-grip" title="드래그하여 루틴 순서 변경">⋮⋮</span>
                      <strong>${esc(cleanTitle)}</strong>
                      <span class="sb-routine-kind-pill" style="background:${rKindMeta.bg}; color:${rKindMeta.color};" title="${esc(rKindMeta.label || rKindMeta.short)}">${rKindMeta.icon} ${esc(rKindMeta.short)}</span>
                      ${rTime ? `<span class="sb-routine-time-tag">⏰ ${esc(rTime)}</span>` : ''}
                      ${pDelta ? `<button type="button" class="sb-routine-pdelta-btn is-${pDelta.status}" data-ract="edit-ptime" data-ymd="${esc(pDeltaYmd)}" title="완료 시각 클릭하여 임의로 수정 (목표 ${esc(pDelta.targetHm || '미지정')})">${esc(pDelta.badgeText)}</button>` : ''}
                      <button type="button" class="sb-routine-timer-btn${timerSets.length > 0 ? ' is-set' : ''}" data-ract="timer" title="루틴 세트 타이머 실행·설정">${timerLabel}</button>
                      <span class="sb-muted-sm" style="font-size:11px;">${esc(untilTxt)}</span>
                    </div>
                    ${primaryNa ? `<div class="sb-routine-na-line">▶ ${esc(primaryNa)}</div>` : ''}
                  </div>
                  <div class="sb-routine-week-grid">
                    ${weekDays.map((w) => {
                      const isSched = schedSet.has(w.dayNum);
                      const isChecked = Engine.isRoutineCheckedOnDate(doc, w.ymd);
                      const isFailed = !isChecked && Engine.isRoutineFailedOnDate?.(doc, w.ymd, todayYmd);
                      const dayDelta = (isChecked && rKindMeta.kind === 'punctual') ? Engine.getRoutinePunctualDelta?.(doc, w.ymd) : null;
                      return `
                        <button type="button" class="sb-rw-chk${isChecked ? ' is-checked' : ''}${isFailed ? ' is-failed' : ''}${isSched ? ' is-sched' : ' is-off'}${w.isToday ? ' is-today' : ''}"
                          data-ract="toggle-day" data-ymd="${w.ymd}"
                          title="${w.ymd} (${w.label}) ${isChecked ? (dayDelta ? `완료됨 (${dayDelta.badgeText}) · 클릭해 취소` : '완료됨 · 클릭해 취소') : (isFailed ? '자정 경과 실패 처리됨 · 클릭 시 완료로 변경' : (isSched ? '예정된 루틴 · 클릭해 완료 체크' : '비예정 요일 · 클릭해 추가 체크'))}">
                          ${isChecked ? '✓' : (isFailed ? '✕' : (isSched ? '○' : '·'))}
                        </button>
                      `;
                    }).join('')}
                  </div>
                  <div class="sb-routine-col-prog">
                    <span class="sb-routine-prog-pill${prog.scheduled > 0 && prog.done >= prog.scheduled ? ' is-all-done' : ''}">${prog.done}/${prog.scheduled}</span>
                    ${prog.failed > 0 ? `<span class="sb-routine-fail-pill" title="자정 경과 미완료 실패 ${prog.failed}회">실패 ${prog.failed}</span>` : ''}
                  </div>
                </div>
              `;
            }).join('')}
          </div>
        `}

        <form class="sb-routine-add-form" data-rb-add-form="1">
          <input type="text" class="edit-input input-sm" data-rb-title placeholder="새 루틴 이름 (예: 아침 스트레칭)..." style="flex:1; min-width:130px;">
          <input type="text" class="edit-input input-sm" data-rb-na placeholder="구체적 첫 행동 (선택)..." style="flex:1; min-width:120px;">
          <select class="sb-select-sm" data-rb-kind style="height:30px; font-size:11.5px;" title="루틴 종류">
            <option value="quota">🏋️ 운동/공부류 (할당량)</option>
            <option value="punctual">⏰ 약속류 (시간엄수)</option>
          </select>
          <input type="time" class="edit-input input-sm" data-rb-time value="08:00" style="width:105px;">
          <div class="sb-routine-day-picks">
            ${[
              { d: 1, l: '월' }, { d: 2, l: '화' }, { d: 3, l: '수' },
              { d: 4, l: '목' }, { d: 5, l: '금' }, { d: 6, l: '토' }, { d: 0, l: '일' }
            ].map((w) => `
              <label class="sb-rday-chip">
                <input type="checkbox" data-rb-day="${w.d}"${w.d >= 1 && w.d <= 5 ? ' checked' : ''}>
                <span>${w.l}</span>
              </label>
            `).join('')}
          </div>
          <button type="submit" class="sb-btn-primary-sm">＋ 루틴 추가</button>
        </form>
      `;

      container.querySelector('[data-rb-open-full]')?.addEventListener('click', () => {
        activeView = 'routine';
        renderAll();
      });

      container.querySelector('[data-rb-sync-gcal]')?.addEventListener('click', async () => {
        const cal = getGoogleCalendar();
        if (cal?.syncRoutinesToGoogleCalendar) {
          await cal.syncRoutinesToGoogleCalendar({ interactive: true, showToast: true, force: false });
          renderRoutineBoxInto(container, { compact });
        } else {
          hooks.showToast?.('⚠️ Google Calendar 모듈을 불러오지 못했습니다.');
        }
      });

      let dragRoutineId = null;
      const clearRoutineDragClasses = () => {
        container.querySelectorAll('.sb-routine-row.is-dragging, .sb-routine-row.is-drop-before, .sb-routine-row.is-drop-after')
          .forEach((el) => el.classList.remove('is-dragging', 'is-drop-before', 'is-drop-after'));
      };
      container.querySelectorAll('.sb-routine-row[data-rdoc]').forEach((row) => {
        const doc = Store.findNodeAndParent(row.dataset.rdoc)?.node;
        if (!doc) return;
        row.addEventListener('dragstart', (e) => {
          e.stopPropagation();
          dragRoutineId = doc.id;
          row.classList.add('is-dragging');
          e.dataTransfer.effectAllowed = 'move';
          try { e.dataTransfer.setData('application/x-brain-routine-id', doc.id); } catch (_) {}
          try { e.dataTransfer.setData('text/plain', doc.id); } catch (_) {}
        });
        row.addEventListener('dragover', (e) => {
          if (!dragRoutineId || dragRoutineId === doc.id) return;
          e.preventDefault();
          e.stopPropagation();
          e.dataTransfer.dropEffect = 'move';
          const rect = row.getBoundingClientRect();
          const isAfter = (e.clientY - rect.top) >= rect.height / 2;
          row.classList.toggle('is-drop-before', !isAfter);
          row.classList.toggle('is-drop-after', isAfter);
        });
        row.addEventListener('dragleave', () => {
          row.classList.remove('is-drop-before', 'is-drop-after');
        });
        row.addEventListener('drop', (e) => {
          const fromId = dragRoutineId || e.dataTransfer?.getData('application/x-brain-routine-id') || '';
          if (!fromId || fromId === doc.id) return;
          e.preventDefault();
          e.stopPropagation();
          const rect = row.getBoundingClientRect();
          const isAfter = (e.clientY - rect.top) >= rect.height / 2;
          clearRoutineDragClasses();
          dragRoutineId = null;
          if (Engine?.reorderRoutineDocs?.(getAllVisibleDocs(), fromId, doc.id, isAfter)) {
            hooks.saveAndRender();
            renderRoutineBoxInto(container, { compact });
          }
        });
        row.addEventListener('dragend', () => {
          dragRoutineId = null;
          clearRoutineDragClasses();
        });
        row.querySelector('[data-ract="timer"]')?.addEventListener('click', (e) => {
          e.stopPropagation();
          openRoutineTimerModal(doc, { onComplete: () => renderRoutineBoxInto(container, { compact }) });
        });
        row.querySelector('[data-ract="edit-ptime"]')?.addEventListener('click', (e) => {
          e.stopPropagation();
          const ymd = e.currentTarget.dataset.ymd || hooks.getTodayYMD();
          const curHm = doc.routine?.completedTimes?.[ymd] || '';
          const targetHm = doc.routine?.time || doc.startTime || '';
          const nextHm = prompt(`⏰ [${String(doc.name || '').replace(/\.md$/i, '')}] (${ymd}) 실제 완료 시각을 HH:MM 형식으로 입력하세요:\n(목표 시각: ${targetHm || '미지정'})`, curHm);
          if (nextHm === null) return;
          if (!Engine?.setRoutineCompletedTime?.(doc, ymd, nextHm.trim())) {
            hooks.showToast?.('⚠️ 올바른 시간 형식(예: 08:55)으로 입력해 주세요.');
            return;
          }
          hooks.saveAndRender();
          renderRoutineBoxInto(container, { compact });
          const updated = Engine.getRoutinePunctualDelta?.(doc, ymd);
          hooks.showToast?.(`⏰ 완료 시각 수정됨: ${updated?.badgeText || nextHm}`);
        });
        row.querySelector('[data-ract="open"]')?.addEventListener('click', () => hooks.launchItemDirectly(doc));
        row.addEventListener('contextmenu', (e) => openCardContextMenu(e, doc.id));
        row.querySelectorAll('[data-ract="toggle-day"]').forEach((btn) => {
          btn.addEventListener('click', (e) => {
            e.stopPropagation();
            const ymd = btn.dataset.ymd;
            if (!ymd) return;
            const checked = Engine?.toggleRoutineCheckedOnDate?.(doc, ymd);
            hooks.saveAndRender();
            renderRoutineBoxInto(container, { compact });
            if (checked && String(doc.routine?.kind || 'quota') === 'punctual') {
              const dlt = Engine?.getRoutinePunctualDelta?.(doc, ymd);
              if (dlt) hooks.showToast?.(`⏰ 완료 기록됨: ${dlt.badgeText} (배지 클릭 시 시간 수정 가능)`);
            }
          });
        });
      });

      container.querySelector('[data-rb-add-form]')?.addEventListener('submit', (e) => {
        e.preventDefault();
        const form = e.currentTarget;
        const title = String(form.querySelector('[data-rb-title]')?.value || '').trim();
        if (!title) return;
        const na = String(form.querySelector('[data-rb-na]')?.value || '').trim();
        const rTime = String(form.querySelector('[data-rb-time]')?.value || '').trim();
        const rKind = String(form.querySelector('[data-rb-kind]')?.value || 'quota').trim();
        const days = Array.from(form.querySelectorAll('[data-rb-day]:checked'))
          .map((c) => Number(c.dataset.rbDay))
          .filter((n) => Number.isFinite(n));
        if (days.length === 0) {
          hooks.showToast?.('⚠️ 반복할 요일을 1개 이상 체크해 주세요.');
          return;
        }
        const folder = hooks.getOrCreateDailyMemoFolder?.() || Store.state.fileSystem;
        if (!Array.isArray(folder.children)) folder.children = [];
        const doc = Store.touchNode({
          id: Store.genId(),
          type: 'doc',
          name: title.endsWith('.md') ? title : `${title}.md`,
          icon: '🔁',
          tag: '#T #루틴',
          customTags: ['T', '루틴'],
          cardRole: 'T',
          cardKind: 'task',
          completed: false,
          startTime: rTime,
          coreTime: rTime,
          routine: {
            enabled: true,
            kind: rKind === 'punctual' ? 'punctual' : 'quota',
            days: Engine?.normalizeRoutineDays ? Engine.normalizeRoutineDays(days) : days,
            time: rTime,
            checkedDates: {},
            lastCompletedDate: '',
            calendarSyncedUntil: '',
            gcalSeriesIds: []
          },
          nextActions: na ? [{ id: Store.genId(), text: na, done: false }] : [],
          summary: `# ${title}\n\n${na ? `- ⚡ 다음 행동: ${na}\n` : ''}`,
          dailyDate: hooks.getTodayYMD()
        });
        folder.children.unshift(doc);
        Store.persistFS();
        hooks.showToast?.(`🔁 "${title}" 루틴이 등록되었습니다. (구글 캘린더 1개월 반영 중...)`);
        getGoogleCalendar()?.syncRoutinesToGoogleCalendar?.({ interactive: false, targetDoc: doc, showToast: false, force: true })
          ?.finally(() => renderAll());
        renderAll();
      });
    }

    function renderRoutinePageView(canvas) {
      canvas.innerHTML = `
        <header class="sb-page-header">
          <div>
            <div class="sb-eyebrow">WEEKLY ROUTINE TRACKER</div>
            <h1 class="sb-page-title">🔁 루틴함</h1>
            <p class="sb-page-sub">오늘 할일과 분리되어 관리됩니다. 하루 완료 체크를 해도 사라지지 않으며, 구글 캘린더에 1개월(30일) 단위로 자동 등록·연장됩니다.</p>
          </div>
        </header>
        <section class="sb-card" id="sb-routine-full-host"></section>
      `;
      renderRoutineBoxInto($('sb-routine-full-host'), { compact: false });
    }

    let statsPeriodDays = 0; // 0 = 전체, 7, 30, 90

    function computeParaCommitStats(days = 0) {
      const cutoffMs = days > 0 ? (Date.now() - days * 86400000) : 0;
      const allDocs = getAllVisibleDocs().filter((d) => d && d.name !== 'AI_매니저_DB_인덱스.md');
      const logs = Array.isArray(Store.state.changeLogs) ? Store.state.changeLogs : [];

      const buildGroup = (paraType) => {
        const entities = Store.getParaEntities(paraType, { onlyActive: false }) || [];
        const map = new Map();
        entities.forEach((ent) => {
          map.set(ent.id, {
            id: ent.id,
            paraType,
            code: Store.getParaCode(ent),
            name: String(ent.name || '이름 없음'),
            archived: Boolean(ent.archived || ent.status === 'archived' || ent.status === 'completed'),
            docCount: 0,
            completedDocs: 0,
            logCount: 0,
            totalCommits: 0
          });
        });

        const relKey = paraType === 'project' ? 'projects' : (paraType === 'area' ? 'areas' : 'resources');
        allDocs.forEach((d) => {
          const ts = Math.max(Number(d.updatedAt || 0), Number(d.createdAt || 0), Number(d.completedAt || 0));
          if (cutoffMs > 0 && ts < cutoffMs) return;
          const rels = Store.getRelationsForNode(d.id);
          const linkedIds = new Set(
            (rels[relKey] || [])
              .map((x) => x?.node?.id)
              .filter((id) => id && map.has(id))
          );
          linkedIds.forEach((eid) => {
            const row = map.get(eid);
            row.docCount += 1;
            if (d.completed) row.completedDocs += 1;
            row.totalCommits += 1;
          });
        });

        logs.forEach((log) => {
          if (!log) return;
          const ts = Number(log.ts || (log.date ? Date.parse(log.date) : 0) || 0);
          if (cutoffMs > 0 && ts < cutoffMs) return;
          const pName = String(log.projectName || '').trim().toLowerCase();
          if (!pName) return;
          for (const row of map.values()) {
            const rn = row.name.trim().toLowerCase();
            if (rn && (rn === pName || pName.includes(rn) || rn.includes(pName))) {
              row.logCount += 1;
              row.totalCommits += 1;
              break;
            }
          }
        });

        const rows = Array.from(map.values())
          .sort((a, b) => (b.totalCommits - a.totalCommits) || (b.docCount - a.docCount) || a.name.localeCompare(b.name, 'ko'));
        const sumCommits = rows.reduce((s, r) => s + r.totalCommits, 0);
        const maxCommits = rows.reduce((m, r) => Math.max(m, r.totalCommits), 0);
        return { rows, sumCommits, maxCommits };
      };

      const area = buildGroup('area');
      const project = buildGroup('project');
      const resource = buildGroup('resource');
      return { area, project, resource };
    }

    function renderParaStatsView(canvas) {
      const stats = computeParaCommitStats(statsPeriodDays);
      const topArea = stats.area.rows.find((r) => r.totalCommits > 0) || null;
      const topProj = stats.project.rows.find((r) => r.totalCommits > 0) || null;
      const topRes = stats.resource.rows.find((r) => r.totalCommits > 0) || null;
      const grandTotal = stats.area.sumCommits + stats.project.sumCommits + stats.resource.sumCommits;

      const renderBarSection = ({ title, subtitle, icon, colorCls, group, paraType }) => {
        const activeRows = group.rows.filter((r) => r.totalCommits > 0);
        const zeroCount = group.rows.length - activeRows.length;
        return `
          <section class="sb-card sb-stats-card">
            <div class="sb-card-head">
              <div class="sb-card-title-wrap">
                <span class="sb-card-ico">${icon}</span>
                <div>
                  <h2 class="sb-card-title">${title}</h2>
                  <div class="sb-muted-sm">${subtitle} · 총 ${group.sumCommits}회 활동</div>
                </div>
              </div>
              <span class="sb-nav-badge subtle">${activeRows.length}개 활성</span>
            </div>
            ${activeRows.length === 0 ? `
              <div class="sb-empty-line"><span>선택한 기간에 기록된 활동이 없습니다.</span></div>
            ` : `
              <div class="sb-bar-chart-list">
                ${activeRows.map((r, idx) => {
                  const pctOfMax = group.maxCommits > 0 ? Math.max(4, Math.round((r.totalCommits / group.maxCommits) * 100)) : 0;
                  const sharePct = group.sumCommits > 0 ? Math.round((r.totalCommits / group.sumCommits) * 100) : 0;
                  return `
                    <div class="sb-bar-row" data-stat-jump="${paraType}::${esc(r.id)}" title="클릭하여 ${esc(r.name)} 상세 보기">
                      <div class="sb-bar-row-top">
                        <div class="sb-bar-label">
                          <span class="sb-bar-rank">${idx + 1}</span>
                          <span class="sb-bar-code">${esc(r.code)}</span>
                          <strong class="sb-bar-name">${esc(r.name)}</strong>
                          ${r.archived ? '<span class="sb-muted-sm">(완료/보관)</span>' : ''}
                        </div>
                        <div class="sb-bar-nums">
                          <b>${r.totalCommits}</b><span class="sb-muted-sm">회</span>
                          <span class="sb-bar-pct">${sharePct}%</span>
                          <span class="sb-muted-sm">(문서 ${r.docCount}${r.logCount > 0 ? ` · 로그 ${r.logCount}` : ''})</span>
                        </div>
                      </div>
                      <div class="sb-bar-track">
                        <div class="sb-bar-fill ${colorCls}" style="width:${pctOfMax}%;"></div>
                      </div>
                    </div>
                  `;
                }).join('')}
              </div>
              ${zeroCount > 0 ? `<div class="sb-muted-sm" style="margin-top:8px;">활동 0건인 ${paraType === 'area' ? '영역' : (paraType === 'project' ? '프로젝트' : '자료')} ${zeroCount}개는 숨김 처리됨</div>` : ''}
            `}
          </section>
        `;
      };

      canvas.innerHTML = `
        <header class="sb-page-header">
          <div>
            <div class="sb-eyebrow">PARA COMMIT &amp; INTEREST ANALYTICS</div>
            <h1 class="sb-page-title">📊 프로젝트 · 영역 · 자료별 커밋 통계</h1>
            <p class="sb-page-sub">문서 생성·수정·완료 및 변경 이력 커밋을 집계해 내 관심도와 에너지가 어디에 집중되고 있는지 한눈에 보여줍니다.</p>
          </div>
          <div class="sb-subtabs" style="margin:0;">
            ${[
              { d: 7, lbl: '최근 7일' },
              { d: 30, lbl: '최근 30일' },
              { d: 90, lbl: '최근 90일' },
              { d: 0, lbl: '전체 기간' }
            ].map((p) => `<button type="button" class="sb-subtab${statsPeriodDays === p.d ? ' active' : ''}" data-stats-days="${p.d}">${p.lbl}</button>`).join('')}
          </div>
        </header>

        <div class="sb-stats-kpi-grid">
          <div class="sb-card sb-stats-kpi">
            <div class="sb-kpi-label">총 PARA 활동 (커밋)</div>
            <div class="sb-kpi-val">${grandTotal}회</div>
          </div>
          <div class="sb-card sb-stats-kpi">
            <div class="sb-kpi-label">🧭 최고 관심 영역</div>
            <div class="sb-kpi-val is-sm">${topArea ? `${esc(topArea.name)} (${Math.round((topArea.totalCommits / Math.max(1, stats.area.sumCommits)) * 100)}%)` : '-'}</div>
          </div>
          <div class="sb-card sb-stats-kpi">
            <div class="sb-kpi-label">🚀 최다 커밋 프로젝트</div>
            <div class="sb-kpi-val is-sm">${topProj ? `${esc(topProj.name)} (${topProj.totalCommits}회)` : '-'}</div>
          </div>
          <div class="sb-card sb-stats-kpi">
            <div class="sb-kpi-label">📚 최다 축적 자료</div>
            <div class="sb-kpi-val is-sm">${topRes ? `${esc(topRes.name)} (${topRes.totalCommits}회)` : '-'}</div>
          </div>
        </div>

        <div class="sb-stats-sections">
          ${renderBarSection({ title: '영역(Area)별 관심도', subtitle: '지속적으로 에너지를 쏟고 있는 삶의 영역', icon: '🧭', colorCls: 'is-area', group: stats.area, paraType: 'area' })}
          ${renderBarSection({ title: '프로젝트(Project)별 커밋 통계', subtitle: '실행·산출이 가장 활발한 프로젝트 순위', icon: '🚀', colorCls: 'is-project', group: stats.project, paraType: 'project' })}
          ${renderBarSection({ title: '자료(Resource)별 축적 통계', subtitle: '지식·리서치가 가장 많이 쌓인 관심 주제', icon: '📚', colorCls: 'is-resource', group: stats.resource, paraType: 'resource' })}
        </div>
      `;

      canvas.querySelectorAll('[data-stats-days]').forEach((btn) => {
        btn.addEventListener('click', () => {
          statsPeriodDays = Number(btn.dataset.statsDays || 0);
          renderParaStatsView(canvas);
        });
      });

      canvas.querySelectorAll('[data-stat-jump]').forEach((row) => {
        row.addEventListener('click', () => {
          const [pt, eid] = String(row.dataset.statJump || '').split('::');
          if (pt === 'project' && eid) {
            openProjectDetail(eid);
          } else if (pt === 'resource' && eid) {
            activeResourceId = eid;
            activeView = 'resource-detail';
            renderAll();
          } else if (pt === 'area') {
            activeView = 'area';
            renderAll();
          }
        });
      });
    }

    let securityFilterTab = 'all'; // 'all' | 'project' | 'area' | 'resource'
    let securitySearchQuery = '';

    function renderSecurityView(canvas) {
      const cfg = global.AIGuard?.loadConfig ? global.AIGuard.loadConfig() : { egressEnabled: true, strictMode: false, localOnlyMode: false };
      const allProjects = Store.getParaEntities('project', { onlyActive: true });
      const allAreas = Store.getParaEntities('area', { onlyActive: true });
      const allResources = Store.getParaEntities('resource', { onlyActive: true });

      const orderedProjs = global.BrainViewEngine?.buildOrderedProjects
        ? global.BrainViewEngine.buildOrderedProjects(allProjects)
        : { out: allProjects.map((proj) => ({ proj, level: 1 })), childrenMap: new Map() };
      const projChildrenMap = orderedProjs.childrenMap || new Map();
      const collectProjDesc = (pid, acc = []) => {
        (projChildrenMap.get(pid) || []).forEach((k) => {
          if (acc.includes(k.id)) return;
          acc.push(k.id);
          collectProjDesc(k.id, acc);
        });
        return acc;
      };

      const allEntities = [
        ...orderedProjs.out.map(({ proj, level }) => ({ ent: proj, kind: 'project', level, descIds: collectProjDesc(proj.id, []) })),
        ...allAreas.map((ent) => ({ ent, kind: 'area', level: 1, descIds: [] })),
        ...allResources.map((ent) => ({ ent, kind: 'resource', level: 1, descIds: [] }))
      ];

      const getOwnVis = (ent) => (Store.getParaAiVisibility ? Store.getParaAiVisibility(ent) : (ent?.aiVisibility || 'open'));
      const getEffVis = (ent) => (Store.getEffectiveParaAiVisibility ? Store.getEffectiveParaAiVisibility(ent) : { visibility: getOwnVis(ent), inheritedFrom: null });

      let cntOpen = 0;
      let cntTitle = 0;
      let cntHidden = 0;
      allEntities.forEach(({ ent }) => {
        const v = getEffVis(ent).visibility;
        if (v === 'hidden') cntHidden += 1;
        else if (v === 'title-only') cntTitle += 1;
        else cntOpen += 1;
      });

      const q = securitySearchQuery.trim().toLowerCase();
      const matchesFilter = (item) => {
        if (securityFilterTab !== 'all' && item.kind !== securityFilterTab) return false;
        if (!q) return true;
        return String(item.ent?.name || '').toLowerCase().includes(q)
          || String(Store.getParaCode(item.ent) || '').toLowerCase().includes(q);
      };

      const filteredProjects = allEntities.filter((x) => x.kind === 'project' && matchesFilter(x));
      const filteredAreas = allEntities.filter((x) => x.kind === 'area' && matchesFilter(x));
      const filteredResources = allEntities.filter((x) => x.kind === 'resource' && matchesFilter(x));
      const filteredAll = [...filteredProjects, ...filteredAreas, ...filteredResources];

      const renderRow = (item) => {
        const { ent, kind, level, descIds } = item;
        const ownVis = getOwnVis(ent);
        const eff = getEffVis(ent);
        const rels = Store.getRelationsForNode(ent.id);
        const linkedCnt = (rels.docs || []).length;
        const code = Store.getParaCode(ent);
        const padLeft = kind === 'project' ? Math.max(0, (level - 1) * 18) : 0;
        const kindBadge = kind === 'project'
          ? `<span class="sb-sec-lv-badge is-lv${Math.min(level, 3)}">L${level}</span>`
          : (kind === 'area' ? `<span class="sb-sec-kind-badge is-area">영역</span>` : `<span class="sb-sec-kind-badge is-res">자료</span>`);
        const inheritNote = (eff.inheritedFrom && eff.visibility !== ownVis)
          ? `<span class="sb-sec-inherit-pill" title="상위 프로젝트의 더 엄격한 설정이 자동 상속됩니다">↳ 상위 "${esc(eff.inheritedFrom.name)}" ${eff.visibility === 'hidden' ? '비공개' : '제목만'} 상속</span>`
          : '';
        return `
          <div class="sb-sec-row is-vis-${esc(eff.visibility)}" data-sec-row="${esc(ent.id)}">
            <div class="sb-sec-row-info" style="padding-left:${padLeft}px;">
              ${kind === 'project' && level > 1 ? `<span class="sb-sec-branch">↳</span>` : ''}
              ${kindBadge}
              <div class="sb-sec-name-wrap">
                <div class="sb-sec-name-line">
                  <strong class="sb-sec-name">${esc(ent.name)}</strong>
                  ${code ? `<span class="sb-sec-code">${esc(code)}</span>` : ''}
                  <span class="sb-sec-card-cnt">카드 ${linkedCnt}개</span>
                </div>
                ${inheritNote}
              </div>
            </div>
            <div class="sb-sec-row-acts">
              <div class="sb-sec-seg" role="group" aria-label="AI 공개 범위">
                <button type="button" class="sb-sec-seg-btn is-open${ownVis === 'open' ? ' active' : ''}" data-sec-set="${esc(ent.id)}::open" title="제목 + 본문 + 다음행동 모두 AI에 공개">🟢 전체 공개</button>
                <button type="button" class="sb-sec-seg-btn is-title${ownVis === 'title-only' ? ' active' : ''}" data-sec-set="${esc(ent.id)}::title-only" title="본문은 숨기고 제목·일정·상태만 공개">🟡 제목만</button>
                <button type="button" class="sb-sec-seg-btn is-hidden${ownVis === 'hidden' ? ' active' : ''}" data-sec-set="${esc(ent.id)}::hidden" title="AI비서 인덱스·컨텍스트·전송에서 완전 차단">🔒 비공개</button>
              </div>
              ${descIds.length > 0 ? `<button type="button" class="sb-sec-mini-btn" data-sec-cascade="${esc(ent.id)}" title="현재 설정(${ownVis === 'open' ? '전체 공개' : (ownVis === 'title-only' ? '제목만' : '비공개')})을 하위 프로젝트 ${descIds.length}개에 일괄 적용">하위 일괄(${descIds.length})</button>` : ''}
              <button type="button" class="sb-sec-mini-btn" data-sec-edit="${esc(ent.id)}" title="상세 속성 편집">⚙️ 속성</button>
            </div>
          </div>
        `;
      };

      const renderSection = (title, icon, list) => {
        if (list.length === 0) return '';
        return `
          <div class="sb-card sb-sec-group-card">
            <div class="sb-sec-group-head">
              <h3>${icon} ${title} <span class="sb-muted-sm">(${list.length}개)</span></h3>
            </div>
            <div class="sb-sec-list">
              ${list.map(renderRow).join('')}
            </div>
          </div>
        `;
      };

      canvas.innerHTML = `
        <div class="sb-page-head">
          <div>
            <div class="sb-eyebrow">AI SECURITY & EXPOSURE</div>
            <h1 class="sb-page-title">🛡️ 보안 · AI 노출 범위 관리</h1>
            <p class="sb-page-sub">프로젝트 · 영역 · 자료별로 AI비서에게 공개할 정보 범위(전체 공개 / 제목만 / 완전 비공개)를 한눈에 설정합니다.</p>
          </div>
          <div style="display:flex; gap:8px; flex-wrap:wrap;">
            <button type="button" class="sb-btn-subtle" id="sb-sec-open-advanced">⚙️ 고급 보안 설정 (가명화·전송기록)</button>
          </div>
        </div>

        <div class="sb-sec-kpi-grid">
          <div class="sb-sec-kpi">
            <span class="sb-sec-kpi-lbl">전체 PARA 항목</span>
            <strong class="sb-sec-kpi-val">${allEntities.length}</strong>
          </div>
          <div class="sb-sec-kpi is-open">
            <span class="sb-sec-kpi-lbl">🟢 전체 공개 (제목+본문)</span>
            <strong class="sb-sec-kpi-val">${cntOpen}</strong>
          </div>
          <div class="sb-sec-kpi is-title">
            <span class="sb-sec-kpi-lbl">🟡 제목·메타만 공개</span>
            <strong class="sb-sec-kpi-val">${cntTitle}</strong>
          </div>
          <div class="sb-sec-kpi is-hidden">
            <span class="sb-sec-kpi-lbl">🔒 AI 완전 비공개</span>
            <strong class="sb-sec-kpi-val">${cntHidden}</strong>
          </div>
        </div>

        <div class="sb-card sb-sec-global-card">
          <div class="sb-sec-global-grid">
            <label class="sb-sec-switch-box">
              <input type="checkbox" id="sb-sec-egress-on"${cfg.egressEnabled !== false ? ' checked' : ''}>
              <div>
                <strong>🤖 AI 전송 허용</strong>
                <div class="sb-muted-sm">끄면 AI비서 호출이 즉시 차단됩니다.</div>
              </div>
            </label>
            <label class="sb-sec-switch-box">
              <input type="checkbox" id="sb-sec-strict-mode"${cfg.strictMode ? ' checked' : ''}>
              <div>
                <strong>🛡️ 엄격 보안 모드</strong>
                <div class="sb-muted-sm">켜면 매 전송 전 확인창·가명 치환·미확인 제공자 제목만 제한이 작동합니다.</div>
              </div>
            </label>
            <label class="sb-sec-switch-box">
              <input type="checkbox" id="sb-sec-local-only"${cfg.localOnlyMode ? ' checked' : ''}>
              <div>
                <strong>🔒 로컬 전용 모드</strong>
                <div class="sb-muted-sm">켜면 클라우드 AI·Drive·캘린더 외부 전송을 모두 차단합니다.</div>
              </div>
            </label>
          </div>
        </div>

        <div class="sb-sec-toolbar">
          <div class="sb-home-inbox-tabs" style="margin:0;">
            <button type="button" class="sb-hi-tab${securityFilterTab === 'all' ? ' active' : ''}" data-sec-tab="all">전체 <span>${allEntities.length}</span></button>
            <button type="button" class="sb-hi-tab${securityFilterTab === 'project' ? ' active' : ''}" data-sec-tab="project">🚀 프로젝트 <span>${allProjects.length}</span></button>
            <button type="button" class="sb-hi-tab${securityFilterTab === 'area' ? ' active' : ''}" data-sec-tab="area">🧭 영역 <span>${allAreas.length}</span></button>
            <button type="button" class="sb-hi-tab${securityFilterTab === 'resource' ? ' active' : ''}" data-sec-tab="resource">📚 자료 <span>${allResources.length}</span></button>
          </div>
          <div class="sb-sec-toolbar-right">
            <input type="search" id="sb-sec-search" class="sb-inline-input" style="max-width:210px;" value="${esc(securitySearchQuery)}" placeholder="이름·코드 검색...">
            <button type="button" class="sb-sec-mini-btn" data-sec-bulk="open" title="현재 필터 목록 전체 공개로 변경">🟢 일괄 공개</button>
            <button type="button" class="sb-sec-mini-btn" data-sec-bulk="title-only" title="현재 필터 목록 제목만으로 변경">🟡 일괄 제목만</button>
            <button type="button" class="sb-sec-mini-btn" data-sec-bulk="hidden" title="현재 필터 목록 비공개로 변경">🔒 일괄 비공개</button>
          </div>
        </div>

        ${filteredAll.length === 0 ? `
          <div class="sb-card"><div class="sb-today-sub-empty" style="padding:16px; text-align:center;">표시할 프로젝트·영역·자료 항목이 없습니다.</div></div>
        ` : `
          ${renderSection('프로젝트 (L1 → 하위 계층)', '🚀', filteredProjects)}
          ${renderSection('영역 (Areas)', '🧭', filteredAreas)}
          ${renderSection('자료 (Resources)', '📚', filteredResources)}
        `}
      `;

      $('sb-sec-open-advanced')?.addEventListener('click', () => {
        global.AIGuard?.openSettingsModal?.({ onClose: () => renderAll() });
      });
      $('sb-sec-egress-on')?.addEventListener('change', (e) => {
        global.AIGuard?.saveConfig?.({ egressEnabled: Boolean(e.target.checked) });
        hooks.showToast(e.target.checked ? '🤖 AI 전송이 허용되었습니다.' : '⛔ AI 전송이 차단되었습니다.');
      });
      $('sb-sec-strict-mode')?.addEventListener('change', (e) => {
        global.AIGuard?.saveConfig?.({ strictMode: Boolean(e.target.checked) });
        hooks.showToast(e.target.checked ? '🛡️ 엄격 보안 모드가 켜졌습니다.' : '⚡ 엄격 보안 모드가 해제되었습니다.');
      });
      $('sb-sec-local-only')?.addEventListener('change', (e) => {
        global.AIGuard?.saveConfig?.({ localOnlyMode: Boolean(e.target.checked) });
        hooks.showToast(e.target.checked ? '🔒 로컬 전용 모드가 켜졌습니다.' : '🌐 로컬 전용 모드가 해제되었습니다.');
      });
      canvas.querySelectorAll('[data-sec-tab]').forEach((btn) => {
        btn.addEventListener('click', () => {
          securityFilterTab = btn.dataset.secTab || 'all';
          renderSecurityView(canvas);
        });
      });
      $('sb-sec-search')?.addEventListener('input', (e) => {
        securitySearchQuery = e.target.value || '';
        renderSecurityView(canvas);
        const inp = $('sb-sec-search');
        if (inp) {
          inp.focus();
          const len = inp.value.length;
          inp.setSelectionRange(len, len);
        }
      });

      const visLabelMap = { open: '🟢 전체 공개', 'title-only': '🟡 제목만 공개', hidden: '🔒 완전 비공개' };
      canvas.querySelectorAll('[data-sec-set]').forEach((btn) => {
        btn.addEventListener('click', () => {
          const [entId, nextVis] = String(btn.dataset.secSet || '').split('::');
          if (!entId || !nextVis) return;
          Store.updateParaEntity(entId, { aiVisibility: nextVis });
          global.BrainManagerAI?.syncIndexDoc?.();
          hooks.saveAndRender();
          renderSidebar();
          renderSecurityView(canvas);
          const ent = Store.findParaEntity(entId);
          hooks.showToast(`"${ent?.name || '항목'}" → ${visLabelMap[nextVis] || nextVis}`);
        });
      });

      canvas.querySelectorAll('[data-sec-cascade]').forEach((btn) => {
        btn.addEventListener('click', () => {
          const pid = btn.dataset.secCascade;
          const item = allEntities.find((x) => x.ent.id === pid);
          if (!item) return;
          const ownVis = getOwnVis(item.ent);
          item.descIds.forEach((cid) => Store.updateParaEntity(cid, { aiVisibility: ownVis }));
          global.BrainManagerAI?.syncIndexDoc?.();
          hooks.saveAndRender();
          renderSidebar();
          renderSecurityView(canvas);
          hooks.showToast(`"${item.ent.name}" 하위 ${item.descIds.length}개 프로젝트에 ${visLabelMap[ownVis]} 일괄 적용됨`);
        });
      });

      canvas.querySelectorAll('[data-sec-bulk]').forEach((btn) => {
        btn.addEventListener('click', () => {
          const nextVis = btn.dataset.secBulk;
          if (!nextVis || filteredAll.length === 0) return;
          if (!confirm(`현재 표시된 ${filteredAll.length}개 항목을 모두 [${visLabelMap[nextVis]}]로 변경할까요?`)) return;
          filteredAll.forEach(({ ent }) => Store.updateParaEntity(ent.id, { aiVisibility: nextVis }));
          global.BrainManagerAI?.syncIndexDoc?.();
          hooks.saveAndRender();
          renderSidebar();
          renderSecurityView(canvas);
          hooks.showToast(`${filteredAll.length}개 항목 → ${visLabelMap[nextVis]} 일괄 적용됨`);
        });
      });

      canvas.querySelectorAll('[data-sec-edit]').forEach((btn) => {
        btn.addEventListener('click', () => {
          const ent = Store.findParaEntity(btn.dataset.secEdit);
          if (ent) openProjectModal(ent, ent.paraType);
        });
      });
    }

    // ---- Status Board (New Default Main View & Dashboard Widget) + Slim Gantt Tab ----
    const SBOARD_CARD_SIZE_KEY = 'brainOS_sboard_card_size_v1';
    let statusBoardCardSize = (() => {
      try {
        const s = localStorage.getItem(SBOARD_CARD_SIZE_KEY);
        if (['compact', 'normal', 'tall'].includes(s)) return s;
      } catch (_) {}
      return 'normal';
    })();
    const SBOARD_TODO_DDAY_KEY = 'brainOS_sboard_todo_ddays_v2';
    const SBOARD_DDAY_OPTS = [
      { key: 'all', lbl: '전체' },
      { key: '0', lbl: '오늘', min: -9999, max: 0 },
      { key: '1', lbl: 'D-1', min: 1, max: 1 },
      { key: '2', lbl: 'D-2', min: 2, max: 2 },
      { key: '3', lbl: 'D-3', min: 3, max: 3 },
      { key: '7', lbl: 'D-7', min: 4, max: 7 },
      { key: '14', lbl: 'D-14', min: 8, max: 14 },
      { key: '30', lbl: 'D-30', min: 15, max: 30 }
    ];
    let statusBoardTodoDdays = (() => {
      try {
        const raw = localStorage.getItem(SBOARD_TODO_DDAY_KEY);
        if (raw) {
          const arr = JSON.parse(raw);
          if (Array.isArray(arr)) {
            const valid = arr.filter((k) => k !== 'all' && SBOARD_DDAY_OPTS.some((o) => o.key === k));
            return new Set(valid);
          }
        }
      } catch (_) {}
      return new Set();
    })();
    const saveStatusBoardTodoDdays = () => {
      try { localStorage.setItem(SBOARD_TODO_DDAY_KEY, JSON.stringify(Array.from(statusBoardTodoDdays))); } catch (_) {}
    };

    function renderStatusBoardView(canvas, opts = {}) {
      if (!canvas) return;
      const isCompact = Boolean(opts.compact);
      if (Store.normalizeAllDocStatuses?.()) {
        Store.persistFS?.();
      }
      const todayStr = hooks.getTodayYMD();
      const parseLocalYmdMs = (ymd) => {
        if (!ymd || !/^\d{4}-\d{2}-\d{2}$/.test(ymd)) return null;
        const [y, m, d] = ymd.split('-').map(Number);
        return new Date(y, m - 1, d).getTime();
      };
      const todayMs = parseLocalYmdMs(todayStr) || new Date().setHours(0, 0, 0, 0);
      const DAY_MS = 86400000;

      // Current week boundaries (Mon 00:00 ~ next Mon 00:00 local)
      const nowD = new Date(todayMs);
      const dow = nowD.getDay();
      const monOffset = dow === 0 ? -6 : (1 - dow);
      const weekStartMs = todayMs + monOffset * DAY_MS;
      const weekEndMs = weekStartMs + 7 * DAY_MS;

      const isSlimGantt = !isCompact && statusBoardSubTab === 'slim-gantt';
      const sizeCtrlHtml = `
        <div class="sb-sboard-size-group" role="group" aria-label="카드 길이 조절" title="카드 길이(높이) 줄이기·늘리기">
          <button type="button" class="sb-sboard-size-btn${statusBoardCardSize === 'compact' ? ' is-active' : ''}" data-sb-card-size="compact">좁게</button>
          <button type="button" class="sb-sboard-size-btn${statusBoardCardSize === 'normal' ? ' is-active' : ''}" data-sb-card-size="normal">보통</button>
          <button type="button" class="sb-sboard-size-btn${statusBoardCardSize === 'tall' ? ' is-active' : ''}" data-sb-card-size="tall">넓게</button>
        </div>
      `;

      const headerHtml = isCompact ? `
        <div class="sb-sboard-compact-bar">
          <span class="sb-muted-sm">카드 길이</span>
          ${sizeCtrlHtml}
        </div>
      ` : `
        <div class="sb-sboard-head">
          <div class="sb-sboard-head-left">
            <div class="sb-eyebrow sb-sboard-eyebrow">${isSlimGantt ? 'SLIM GANTT' : 'STATUS BOARD'}</div>
            <h1 class="sb-page-title sb-sboard-title">${isSlimGantt ? '슬림 간트' : '진행 상태'}</h1>
            <p class="sb-page-sub sb-sboard-sub">
              ${isSlimGantt
                ? '기간은 이번 주 + 다음 주(14일), 막대 색은 분류가 아니라 상태입니다. 행은 프로젝트별로 묶었습니다.'
                : '할 일을 언제가 아니라, 지금 어디쯤인지로 봅니다. 완료는 접어 두고 열려 있는 일만 펼칩니다.'}
            </p>
          </div>
          <div class="sb-sboard-head-right">
            <div style="display:flex; align-items:center; gap:8px; flex-wrap:wrap; justify-content:flex-end;">
              ${!isSlimGantt ? sizeCtrlHtml : ''}
              <div class="sb-sboard-tabs" role="tablist" aria-label="진행 상태 및 슬림 간트 전환">
                <button type="button" role="tab" aria-selected="${!isSlimGantt}" class="sb-sboard-tab${!isSlimGantt ? ' is-active' : ''}" data-sb-subtab="board">진행 상태</button>
                <button type="button" role="tab" aria-selected="${isSlimGantt}" class="sb-sboard-tab${isSlimGantt ? ' is-active' : ''}" data-sb-subtab="slim-gantt">슬림 간트</button>
              </div>
            </div>
            ${isSlimGantt ? `
              <div class="sb-sboard-gantt-legend">
                <span><i class="sb-sleg-pill is-todo"></i>할 일</span>
                <span><i class="sb-sleg-pill is-doing"></i>진행 중</span>
                <span><i class="sb-sleg-pill is-blocked"></i>막힘</span>
                <span><i class="sb-sleg-today"></i>오늘</span>
              </div>
            ` : ''}
          </div>
        </div>
      `;

      if (isSlimGantt) {
        canvas.innerHTML = `
          <div class="sb-sboard-shell">
            ${headerHtml}
            <div class="sb-card sb-gantt-widget-card sb-sboard-gantt-card">
              <div id="sb-slim-gantt-host" class="sb-gantt-widget-host"></div>
            </div>
          </div>
        `;
        canvas.querySelectorAll('[data-sb-subtab]').forEach((btn) => {
          btn.addEventListener('click', () => {
            statusBoardSubTab = btn.dataset.sbSubtab === 'slim-gantt' ? 'slim-gantt' : 'board';
            renderStatusBoardView(canvas);
          });
        });
        renderUnifiedGantt($('sb-slim-gantt-host'), { mode: 'slim', hideHeaderTitle: true });
        return;
      }

      // Build project lookup & colors for project tag chips
      const allProjs = Store.getParaEntities('project');
      const Engine = global.BrainViewEngine;
      const projColorMap = new Map();
      allProjs.forEach((p, idx) => {
        const col = p.borderColor || (Engine?.getL1ProjectColor ? Engine.getL1ProjectColor(p, idx) : '#4f46e5');
        projColorMap.set(p.id, { id: p.id, name: p.name, color: col });
      });

      const getDocProjectInfo = (doc) => {
        const rels = Store.getRelationsForNode(doc.id);
        const pEnt = (rels.projects || []).find((x) => x.node?.type === 'para-entity')?.node;
        if (!pEnt) return null;
        const info = projColorMap.get(pEnt.id);
        return info || { id: pEnt.id, name: pEnt.name, color: pEnt.borderColor || '#4f46e5' };
      };

      const taskDocs = getAllVisibleDocs().filter((d) => {
        if (!d || d.type !== 'doc') return false;
        const role = Store.getCardRole(d);
        return role === 'T' || role === 'M';
      });

      const buckets = { todo: [], doing: [], blocked: [], done: [] };
      taskDocs.forEach((d) => {
        const st = Store.getDocStatus ? Store.getDocStatus(d) : (d.completed ? 'done' : 'todo');
        (buckets[st] || buckets.todo).push(d);
      });

      const sortByDueSoon = (a, b) => {
        const ae = a.endDate || a.startDate || '';
        const be = b.endDate || b.startDate || '';
        if (ae && be && ae !== be) return ae.localeCompare(be);
        if (ae && !be) return -1;
        if (!ae && be) return 1;
        return Number(b.updatedAt || 0) - Number(a.updatedAt || 0);
      };
      buckets.todo.sort(sortByDueSoon);
      buckets.doing.sort(sortByDueSoon);
      buckets.blocked.sort(sortByDueSoon);
      buckets.done.sort((a, b) => Number(b.completedAt || b.updatedAt || 0) - Number(a.completedAt || a.updatedAt || 0));

      const todayTodoCount = [...buckets.todo, ...buckets.doing, ...buckets.blocked].filter((d) => {
        if (d.isTodayCore) return true;
        const s = d.startDate || '';
        const e = d.endDate || '';
        if (e === todayStr || s === todayStr) return true;
        if (s && e && s <= todayStr && e >= todayStr) return true;
        return false;
      }).length;

      const weekDoneDocs = buckets.done.filter((d) => {
        const ts = Number(d.completedAt || 0);
        if (ts > 0) return ts >= weekStartMs && ts < weekEndMs;
        const em = parseLocalYmdMs(d.endDate || '');
        if (em !== null) return em >= weekStartMs && em < weekEndMs;
        const um = Number(d.updatedAt || 0);
        return um >= weekStartMs && um < weekEndMs;
      });
      const weekDoneCount = weekDoneDocs.length;

      const todayDoneCount = buckets.done.filter((d) => {
        const ts = Number(d.completedAt || 0);
        if (ts > 0) {
          const cd = new Date(ts);
          const cYmd = `${cd.getFullYear()}-${String(cd.getMonth() + 1).padStart(2, '0')}-${String(cd.getDate()).padStart(2, '0')}`;
          if (cYmd === todayStr) return true;
        }
        return d.coreAssignedDate === todayStr || d.endDate === todayStr;
      }).length;
      const todayTotalCount = todayTodoCount + todayDoneCount;

      const formatDueBadge = (doc) => {
        const due = doc.endDate || '';
        if (!due) return '';
        const dueMs = parseLocalYmdMs(due);
        if (dueMs === null) return '';
        const diff = Math.round((dueMs - todayMs) / DAY_MS);
        const label = formatFriendlyDday(diff);
        if (diff < 0) {
          return `<span class="sb-sboard-due is-overdue">${esc(label)}</span>`;
        }
        if (diff === 0) {
          return `<span class="sb-sboard-due is-today">${esc(label)}</span>`;
        }
        if (diff <= 2) {
          return `<span class="sb-sboard-due is-soon">${esc(label)}</span>`;
        }
        return `<span class="sb-sboard-due">${esc(label)}</span>`;
      };

      const renderCardHtml = (doc, statusKey) => {
        const title = String(doc.name || '').replace(/\.md$/i, '');
        const proj = getDocProjectInfo(doc);
        const agent = String(doc.assignedAgent || '').trim();
        const nas = Array.isArray(doc.nextActions) ? doc.nextActions : [];
        const totalNa = nas.length;
        const doneNa = nas.filter((a) => a && a.done).length;
        const pct = totalNa > 0 ? Math.round((doneNa / totalNa) * 100) : (statusKey === 'done' ? 100 : 0);
        const dueHtml = formatDueBadge(doc);
        const blockedReason = String(doc.blockedReason || '').trim();

        return `
          <article class="sb-sboard-card is-${statusKey}" draggable="true" data-sb-card-id="${esc(doc.id)}" title="클릭: MD 내용 열기 · 우클릭: 속성·상태 빠른 변경 · 드래그: 상태 이동">
            <div class="sb-sboard-card-title">${esc(title)}</div>
            <div class="sb-sboard-card-meta">
              <div class="sb-sboard-card-chips">
                ${proj ? `<span class="sb-sboard-proj-chip" data-sb-proj-chip="${esc(proj.id || '')}" style="--pcol:${esc(proj.color)};" title="우클릭: 이 프로젝트에 하위 할일 추가">${esc(proj.name)}</span>` : ''}
                ${agent ? `<span class="sb-sboard-agent-chip">${esc(agent)}</span>` : ''}
              </div>
              ${dueHtml}
            </div>
            <div class="sb-sboard-prog-row">
              <div class="sb-sboard-prog-track">
                <div class="sb-sboard-prog-fill is-${statusKey}" style="width:${pct}%;"></div>
              </div>
              <span class="sb-sboard-prog-txt">${doneNa}/${totalNa}</span>
            </div>
            ${statusKey === 'blocked' ? `
              <button type="button" class="sb-sboard-blocked-banner" data-sb-edit-reason="${esc(doc.id)}" title="클릭하여 막힌 이유 수정">
                막힘 · ${esc(blockedReason || '막힌 이유 입력...')}
              </button>
            ` : ''}
          </article>
        `;
      };

      const hasDdayFilter = statusBoardTodoDdays.size > 0;
      const activeDdayOptObjs = SBOARD_DDAY_OPTS.filter((o) => o.key !== 'all' && statusBoardTodoDdays.has(o.key));
      const filteredTodoDocs = !hasDdayFilter
        ? buckets.todo
        : buckets.todo.filter((d) => {
            const due = String(d.endDate || d.startDate || '').slice(0, 10);
            const dueMs = parseLocalYmdMs(due);
            if (dueMs === null) return false;
            const diff = Math.round((dueMs - todayMs) / DAY_MS);
            return activeDdayOptObjs.some((o) => diff >= o.min && diff <= o.max);
          });

      const todoDdayFilterHtml = `
        <div class="sb-sboard-dday-bar" role="group" aria-label="할 일 D-day 마감 필터 (중복 선택 가능)">
          ${SBOARD_DDAY_OPTS.map((o) => {
            const isActive = o.key === 'all' ? !hasDdayFilter : statusBoardTodoDdays.has(o.key);
            return `
              <button type="button" class="sb-sboard-dday-btn${isActive ? ' is-active' : ''}" data-sb-todo-dday="${o.key}" title="${o.key === 'all' ? '전체 할 일 보기 (필터 해제)' : `${o.lbl} 포함/제외 토글 (중복 선택 가능)`}">${o.lbl}</button>
            `;
          }).join('')}
        </div>
      `;

      const renderColHtml = (key, label, docs, { extraHeadHtml = '', countText = '' } = {}) => `
        <section class="sb-sboard-col is-${key}" data-sb-drop-col="${key}">
          <header class="sb-sboard-col-head">
            <div class="sb-sboard-col-title">
              <span class="sb-sboard-dot is-${key}"></span>
              <span>${label}</span>
            </div>
            <span class="sb-sboard-col-cnt">${countText || docs.length}</span>
          </header>
          ${extraHeadHtml || `<div class="sb-sboard-dday-bar is-spacer" aria-hidden="true"></div>`}
          <div class="sb-sboard-col-body">
            ${docs.length === 0
              ? `<div class="sb-sboard-empty">${key === 'todo' && hasDdayFilter ? '선택한 D-day 구간에 해당하는 할 일이 없습니다' : '카드를 이곳으로 드래그하세요'}</div>`
              : docs.map((d) => renderCardHtml(d, key)).join('')}
          </div>
        </section>
      `;

      const doneColHtml = statusBoardDoneExpanded
        ? `
          <section class="sb-sboard-col is-done" data-sb-drop-col="done">
            <header class="sb-sboard-col-head">
              <div class="sb-sboard-col-title">
                <span class="sb-sboard-dot is-done"></span>
                <span>완료</span>
              </div>
              <div style="display:flex; align-items:center; gap:6px;">
                <span class="sb-sboard-col-cnt" title="이번 주 완료 ${weekDoneCount}건 / 전체 완료 ${buckets.done.length}건">${weekDoneCount}</span>
                <button type="button" class="sb-sboard-done-collapse-btn" data-sb-toggle-done-col title="완료 칸 접기">접기 ◂</button>
              </div>
            </header>
            <div class="sb-sboard-dday-bar is-spacer" aria-hidden="true"></div>
            <div class="sb-sboard-col-body">
              ${buckets.done.length === 0
                ? `<div class="sb-sboard-empty">완료된 카드가 없습니다</div>`
                : buckets.done.slice(0, 60).map((d) => renderCardHtml(d, 'done')).join('')}
            </div>
          </section>
        `
        : `
          <aside class="sb-sboard-done-rail" data-sb-drop-col="done" data-sb-toggle-done-col role="button" tabindex="0" title="클릭하여 완료 칸 펼치기 · 카드를 드래그해 놓으면 완료 처리">
            <div class="sb-sboard-done-rail-top">
              <span class="sb-sboard-done-rail-lbl">완료</span>
              <strong class="sb-sboard-done-rail-num">${weekDoneCount}</strong>
              <span class="sb-sboard-done-rail-arrow">▸</span>
            </div>
            <div class="sb-sboard-done-rail-foot">이번 주<br>접혀 있음</div>
          </aside>
        `;

      const sbDayInfo = getRemainingDayInfo(new Date());
      const sbActiveChips = [
        buckets.doing.length > 0 ? `<span class="sb-sboard-chip is-doing"><span class="sb-sboard-dot is-doing"></span>진행 중 ${buckets.doing.length}</span>` : '',
        buckets.blocked.length > 0 ? `<span class="sb-sboard-chip is-blocked"><span class="sb-sboard-dot is-blocked"></span>막힘 ${buckets.blocked.length}</span>` : '',
        weekDoneCount > 0 ? `<span class="sb-sboard-chip is-done"><span class="sb-sboard-dot is-done"></span>이번 주 완료 ${weekDoneCount}</span>` : ''
      ].filter(Boolean).join('');
      const sbProgressHeadline = todayTotalCount === 0
        ? '오늘 예정된 할 일이 아직 없어요'
        : (todayDoneCount >= todayTotalCount
          ? `오늘 할 일 ${todayTotalCount}개를 모두 끝냈어요!`
          : `오늘 할 일 ${todayTotalCount}개 중 ${todayDoneCount}개 완료`);

      canvas.innerHTML = `
        <div class="sb-sboard-shell${isCompact ? ' is-compact' : ''} is-size-${statusBoardCardSize}">
          ${headerHtml}
          <div class="sb-sboard-ring-banner">
            ${buildDonutRingSvg(todayDoneCount, todayTotalCount, { size: 74, stroke: 7 })}
            <div class="sb-sboard-ring-info">
              <div class="sb-sboard-ring-title">${esc(sbProgressHeadline)}</div>
              <div class="sb-sboard-ring-sub">${esc(sbDayInfo.dateLabel)} · 지금 ${esc(sbDayInfo.timeLabel)} · <strong>${esc(sbDayInfo.remainLabel)}</strong></div>
              ${sbActiveChips ? `<div class="sb-sboard-ring-chips">${sbActiveChips}</div>` : ''}
            </div>
          </div>

          <div class="sb-sboard-grid${statusBoardDoneExpanded ? ' is-done-expanded' : ''}">
            ${renderColHtml('todo', '할 일', filteredTodoDocs, {
              extraHeadHtml: todoDdayFilterHtml,
              countText: hasDdayFilter ? `${filteredTodoDocs.length}/${buckets.todo.length}` : String(buckets.todo.length)
            })}
            ${renderColHtml('doing', '진행 중', buckets.doing)}
            ${renderColHtml('blocked', '막힘', buckets.blocked)}
            ${doneColHtml}
          </div>
        </div>
      `;

      // 모든 컬럼(할 일 / 진행 중 / 막힘 / 완료)의 첫 번째 카드 시작 줄을 정확히 수평 정렬
      const syncSboardCardTopBaseline = () => {
        const todoBar = canvas.querySelector('.sb-sboard-col.is-todo .sb-sboard-dday-bar');
        if (!todoBar) return;
        const h = Math.ceil(todoBar.getBoundingClientRect().height);
        if (h <= 0) return;
        canvas.querySelectorAll('.sb-sboard-dday-bar.is-spacer').forEach((sp) => {
          sp.style.height = `${h}px`;
          sp.style.minHeight = `${h}px`;
          sp.style.boxSizing = 'border-box';
        });
      };
      requestAnimationFrame(syncSboardCardTopBaseline);

      // Todo D-day filter pills (중복 선택 가능: 전체 / 오늘 / D-1 / D-2 / D-3 / D-7 / D-14 / D-30)
      canvas.querySelectorAll('[data-sb-todo-dday]').forEach((btn) => {
        btn.addEventListener('click', (e) => {
          e.stopPropagation();
          const next = btn.dataset.sbTodoDday;
          if (!SBOARD_DDAY_OPTS.some((o) => o.key === next)) return;
          if (next === 'all') {
            statusBoardTodoDdays.clear();
          } else {
            if (statusBoardTodoDdays.has(next)) statusBoardTodoDdays.delete(next);
            else statusBoardTodoDdays.add(next);
          }
          saveStatusBoardTodoDdays();
          renderStatusBoardView(canvas, opts);
        });
      });

      // Card size toggle (좁게 / 보통 / 넓게)
      canvas.querySelectorAll('[data-sb-card-size]').forEach((btn) => {
        btn.addEventListener('click', () => {
          const next = btn.dataset.sbCardSize;
          if (!['compact', 'normal', 'tall'].includes(next)) return;
          statusBoardCardSize = next;
          try { localStorage.setItem(SBOARD_CARD_SIZE_KEY, next); } catch (_) {}
          renderStatusBoardView(canvas, opts);
        });
      });

      // Tab switch
      canvas.querySelectorAll('[data-sb-subtab]').forEach((btn) => {
        btn.addEventListener('click', () => {
          statusBoardSubTab = btn.dataset.sbSubtab === 'slim-gantt' ? 'slim-gantt' : 'board';
          renderStatusBoardView(canvas);
        });
      });

      // Expand / collapse Done column
      canvas.querySelectorAll('[data-sb-toggle-done-col]').forEach((el) => {
        el.addEventListener('click', (e) => {
          e.stopPropagation();
          statusBoardDoneExpanded = !statusBoardDoneExpanded;
          renderStatusBoardView(canvas, opts);
        });
      });

      // Edit blocked reason inline via prompt
      canvas.querySelectorAll('[data-sb-edit-reason]').forEach((btn) => {
        btn.addEventListener('click', (e) => {
          e.stopPropagation();
          const docId = btn.dataset.sbEditReason;
          const doc = Store.findNodeAndParent(docId)?.node;
          if (!doc) return;
          const next = prompt('막힌 이유를 한 줄로 입력해 주세요:', doc.blockedReason || '');
          if (next === null) return;
          Store.setDocStatus(doc, 'blocked', { blockedReason: next.trim(), silentLog: true });
          hooks.saveAndRender();
          hooks.showToast?.('막힌 이유가 저장되었습니다.');
        });
      });

      // Project chip right-click -> 이 프로젝트에 하위 할일 바로 추가 (Item 20)
      canvas.querySelectorAll('[data-sb-proj-chip]').forEach((chipEl) => {
        chipEl.addEventListener('contextmenu', (e) => {
          const pid = chipEl.dataset.sbProjChip;
          const proj = pid ? Store.getParaEntityById(pid) : null;
          if (!proj) return;
          e.preventDefault();
          e.stopPropagation();
          if (!cardCtxMenuEl) {
            cardCtxMenuEl = document.createElement('div');
            cardCtxMenuEl.id = 'sb-card-ctx-menu';
            cardCtxMenuEl.className = 'sb-card-ctx-menu';
            document.body.appendChild(cardCtxMenuEl);
          }
          cardCtxMenuEl.innerHTML = `
            <div class="sb-ctx-head">🚀 ${esc(Store.getParaCode(proj) || 'P')} · ${esc(String(proj.name || '').slice(0, 22))}</div>
            <button type="button" class="sb-ctx-item" data-sbp-act="add-task" style="font-weight:700; color:#4f46e5;">➕ 이 프로젝트에 하위 할일 추가</button>
            <button type="button" class="sb-ctx-item" data-sbp-act="open-detail">📂 프로젝트 상세 열기</button>
            <button type="button" class="sb-ctx-item" data-sbp-act="edit-proj">⚙️ 프로젝트 속성 편집</button>
          `;
          cardCtxMenuEl.style.display = 'block';
          const mw = cardCtxMenuEl.offsetWidth || 220;
          const mh = cardCtxMenuEl.offsetHeight || 150;
          cardCtxMenuEl.style.left = `${Math.min(window.innerWidth - mw - 8, Math.max(8, e.clientX))}px`;
          cardCtxMenuEl.style.top = `${Math.min(window.innerHeight - mh - 8, Math.max(8, e.clientY))}px`;
          cardCtxMenuEl.querySelector('[data-sbp-act="add-task"]')?.addEventListener('click', () => {
            closeCardCtxMenu();
            const rawTitle = prompt(`🚀 [${proj.name}]에 추가할 하위 할일 제목을 입력하세요:\n(#오늘~#내일, #D0~D10, ![장소명] 지원)`);
            if (!rawTitle || !rawTitle.trim()) return;
            const defWin = Store.getDefaultTaskTimeWindow ? Store.getDefaultTaskTimeWindow() : null;
            const tdYmd = defWin ? defWin.startDate : hooks.getTodayYMD();
            captureQuickMemo({
              title: rawTitle.trim(),
              cardRole: 'T',
              paraType: 'project',
              paraId: proj.id,
              startDate: tdYmd,
              endDate: tdYmd
            });
            renderStatusBoardView(canvas, opts);
          });
          cardCtxMenuEl.querySelector('[data-sbp-act="open-detail"]')?.addEventListener('click', () => {
            closeCardCtxMenu();
            openProjectDetail(proj.id);
          });
          cardCtxMenuEl.querySelector('[data-sbp-act="edit-proj"]')?.addEventListener('click', () => {
            closeCardCtxMenu();
            openProjectModal(proj, 'project');
          });
        });
      });

      // Card click -> 바로 MD 내용 열기 / Right-click -> 카드 속성 및 상태 변경 메뉴
      let draggedCardId = null;
      canvas.querySelectorAll('[data-sb-card-id]').forEach((cardEl) => {
        const docId = cardEl.dataset.sbCardId;
        cardEl.addEventListener('click', (e) => {
          if (e.ctrlKey || e.metaKey) return;
          const doc = Store.findNodeAndParent(docId)?.node;
          if (doc) hooks.launchItemDirectly(doc);
        });
        cardEl.addEventListener('contextmenu', (e) => {
          openCardContextMenu(e, docId);
        });
        cardEl.addEventListener('dragstart', (e) => {
          draggedCardId = docId;
          cardEl.classList.add('is-dragging');
          if (e.dataTransfer) {
            e.dataTransfer.effectAllowed = 'move';
            e.dataTransfer.setData('text/plain', docId);
          }
        });
        cardEl.addEventListener('dragend', () => {
          draggedCardId = null;
          cardEl.classList.remove('is-dragging');
          canvas.querySelectorAll('.is-drop-over').forEach((el) => el.classList.remove('is-drop-over'));
        });
      });

      // Column drop targets
      canvas.querySelectorAll('[data-sb-drop-col]').forEach((colEl) => {
        const targetStatus = colEl.dataset.sbDropCol;
        colEl.addEventListener('dragover', (e) => {
          e.preventDefault();
          if (e.dataTransfer) e.dataTransfer.dropEffect = 'move';
          colEl.classList.add('is-drop-over');
        });
        colEl.addEventListener('dragleave', (e) => {
          if (!colEl.contains(e.relatedTarget)) {
            colEl.classList.remove('is-drop-over');
          }
        });
        colEl.addEventListener('drop', (e) => {
          e.preventDefault();
          colEl.classList.remove('is-drop-over');
          const cid = draggedCardId || e.dataTransfer?.getData('text/plain') || '';
          if (!cid || !targetStatus) return;
          const doc = Store.findNodeAndParent(cid)?.node;
          if (!doc) return;
          const prevStatus = Store.getDocStatus ? Store.getDocStatus(doc) : (doc.completed ? 'done' : 'todo');
          if (prevStatus === targetStatus) return;

          let blockedReason;
          if (targetStatus === 'blocked' && !String(doc.blockedReason || '').trim()) {
            const input = prompt('막힌 이유를 한 줄로 입력해 주세요 (건너뛰려면 취소):', '');
            if (input !== null) blockedReason = input.trim();
          }
          const prevStart = String(doc.startDate || '').trim();
          const prevEnd = String(doc.endDate || '').trim();
          const prevStTime = String(doc.startTime || '').trim();
          const prevEnTime = String(doc.endTime || '').trim();
          const setOpts = blockedReason !== undefined ? { blockedReason } : {};
          if (targetStatus === 'todo' && hasDdayFilter) {
            setOpts.targetDateYmd = todayYmd;
          }
          Store.setDocStatus(doc, targetStatus, setOpts);
          hooks.saveAndRender();
          const labelMap = { todo: '할 일', doing: '진행 중', blocked: '막힘', done: '완료' };
          const dateUpdated =
            String(doc.startDate || '').trim() !== prevStart ||
            String(doc.endDate || '').trim() !== prevEnd ||
            String(doc.startTime || '').trim() !== prevStTime ||
            String(doc.endTime || '').trim() !== prevEnTime;
          const dateLabel = dateUpdated
            ? ` · 📅 ${doc.startDate && doc.endDate && doc.startDate !== doc.endDate ? `${doc.startDate}~${doc.endDate}` : (doc.endDate || doc.startDate)}${doc.startTime ? ` ${doc.startTime}${doc.endTime ? `~${doc.endTime}` : ''}` : ''}`
            : '';
          hooks.showToast?.(`"${String(doc.name || '').replace(/\.md$/i, '')}" → [${labelMap[targetStatus] || targetStatus}]${dateLabel}`);
        });
      });
    }

    function renderAll() {
      Store.recalcAllProjectProgress?.();
      rolloverTodayCoreIfNewDay();
      processUrlQuickCaptureOnce();
      if (typeof window !== 'undefined' && !window.__brainTaskPromoteBound) {
        window.__brainTaskPromoteBound = true;
        window.addEventListener('brainos:task-promoted', (ev) => {
          const p = ev?.detail?.project;
          if (p) {
            hooks.showToast?.(`🚀 할 일이 2개 이상 모여 "${p.name}" 프로젝트 컴포넌트로 자동 승격되었습니다!`);
          }
        });
        window.addEventListener('brainos:project-demoted', (ev) => {
          const info = ev?.detail;
          if (info) {
            hooks.showToast?.(
              info.remainingTaskName
                ? `↩️ Lv.${info.level} "${info.projectName}"이(가) 할일 1개 이하로 강등되어 "${info.remainingTaskName}"이(가) '프로젝트 없음' 단독 할일로 전환되었습니다.`
                : `↩️ Lv.${info.level} "${info.projectName}" 프로젝트가 해제되었습니다.`
            );
          }
        });
        window.addEventListener('brainos:parent-period-extended', (ev) => {
          const list = ev?.detail?.extended || [];
          if (list.length > 0) {
            const first = list[0];
            const pName = String(first.parentDoc?.name || '상위업무').replace(/\.md$/i, '');
            const rangeTxt = first.newStart && first.newEnd && first.newStart !== first.newEnd
              ? `${first.newStart} ~ ${first.newEnd}`
              : (first.newEnd || first.newStart);
            const extra = list.length > 1 ? ` 외 상위 ${list.length - 1}건` : '';
            hooks.showToast?.(`📅 상위업무 "${pName}"${extra} 기간이 하위 할일에 맞춰 ${rangeTxt}(으)로 자동 연장되었습니다.`);
          }
        });
      }
      const prevInboxScrollTop = $('sb-home-inbox-list')?.scrollTop || 0;
      const prevMainScrollTop = document.querySelector('#home-screen .sb-home-main')?.scrollTop || 0;
      const prevCanvasScrollTop = $('para-main-canvas')?.scrollTop || 0;
      const prevWinScrollY = window.scrollY || 0;
      const prevTodayTasksScrollTop = $('sb-home-today-tasks-list')?.scrollTop || 0;
      const prevTodayMemosScrollTop = $('sb-home-today-memos-list')?.scrollTop || 0;
      const prevGanttScrollTop = document.querySelector('#sb-home-gantt-widget-host .sb-gantt-scroll-body')?.scrollTop || 0;
      const prevGanttScrollLeft = document.querySelector('#sb-home-gantt-widget-host .sb-gantt-pane-timeline')?.scrollLeft || 0;
      const prevMasterGanttTop = document.querySelector('#sb-master-gantt-unified-host .sb-gantt-scroll-body')?.scrollTop || 0;
      const prevMasterGanttLeft = document.querySelector('#sb-master-gantt-unified-host .sb-gantt-pane-timeline')?.scrollLeft || 0;
      bindProjectModalOnce();
      renderSidebar();
      const canvas = $('para-main-canvas');
      if (!canvas) return;
      const homeShell = $('home-screen');
      if (homeShell) homeShell.classList.toggle('is-calendar-wide', activeView === 'calendar');
      canvas.classList.toggle('is-full-width', activeView === 'calendar' || activeView === 'wiki' || activeView === 'status-board');
      if (activeView === 'status-board') renderStatusBoardView(canvas);
      else if (activeView === 'home') renderHomeView(canvas);
      else if (activeView === 'inbox') renderInboxView(canvas);
      else if (activeView === 'routine') renderRoutinePageView(canvas);
      else if (activeView === 'calendar') {
        const cal = getGoogleCalendar();
        if (cal) cal.renderCalendarView(canvas);
      }
      else if (activeView === 'wiki' && global.BrainWiki) {
        canvas.innerHTML = `<div id="sb-wiki-inline-host" style="height:calc(100vh - 82px); border-radius:12px; overflow:hidden; border:1px solid #293142;"></div>`;
        global.BrainWiki.mountWikiApp($('sb-wiki-inline-host'), {
          showToast: hooks.showToast,
          openDoc: (doc) => hooks.launchItemDirectly(doc),
          openCardProps: (doc) => openCardProps(doc)
        });
      }
      else if (activeView === 'next-actions' && gtd) gtd.renderNextActionsView(canvas, { onOpenProjectDetail: openProjectDetail });
      else if (activeView === 'master-gantt') {
        canvas.innerHTML = `
          <div class="sb-page-head">
            <div>
              <div class="sb-eyebrow">MASTER GANTT</div>
              <h1 class="sb-page-title">전체 프로젝트 간트차트</h1>
              <p class="sb-page-sub">대시보드와 동일한 계층 간트차트 UI로 프로젝트 분류·선택 및 (+)/(−) 펼치기·접기를 지원합니다.</p>
            </div>
          </div>
          <div class="sb-card sb-gantt-widget-card sb-master-gantt-card">
            <div id="sb-master-gantt-unified-host" class="sb-gantt-widget-host"></div>
          </div>
        `;
        renderUnifiedGantt($('sb-master-gantt-unified-host'), { mode: 'master' });
      }
      else if (activeView === 'stats') renderParaStatsView(canvas);
      else if (activeView === 'security') renderSecurityView(canvas);
      else if (activeView === 'history' && gtd) gtd.renderChangeHistoryView(canvas);
      else if (activeView === 'review') renderWeeklyReviewView(canvas);
      else if (activeView === 'resource-detail' && activeResourceId) {
        renderResourceDetailView(canvas, activeResourceId);
      } else if (activeView === 'task-detail' && projectWorkspace && activeTaskDocId) {
        projectWorkspace.renderTaskDetailView?.(canvas, activeTaskDocId, {
          onBack: () => {
            activeView = 'project';
            activeTaskDocId = null;
            renderAll();
          },
          onOpenTaskDetail: openTaskDetail,
          onOpenProjectDetail: openProjectDetail
        });
      } else if (activeView === 'project-detail' && projectWorkspace && activeProjectId) {
        projectWorkspace.renderProjectDetailView(canvas, activeProjectId, {
          onBack: () => {
            activeView = 'project';
            activeProjectId = null;
            renderAll();
          },
          onOpenProjectModal: (ent) => openProjectModal(ent, 'project'),
          onOpenTaskDetail: openTaskDetail
        });
      } else {
        renderParaStageView(canvas, (activeView === 'project-detail' || activeView === 'task-detail') ? 'project' : activeView);
      }
      const hasAnySavedScroll = prevInboxScrollTop > 0 || prevMainScrollTop > 0 || prevCanvasScrollTop > 0
        || prevWinScrollY > 0 || prevTodayTasksScrollTop > 0 || prevTodayMemosScrollTop > 0
        || prevGanttScrollTop > 0 || prevGanttScrollLeft > 0 || prevMasterGanttTop > 0 || prevMasterGanttLeft > 0;
      if (hasAnySavedScroll) {
        requestAnimationFrame(() => {
          const inboxEl = $('sb-home-inbox-list');
          if (inboxEl && prevInboxScrollTop > 0) inboxEl.scrollTop = prevInboxScrollTop;
          const mainEl = document.querySelector('#home-screen .sb-home-main');
          if (mainEl && prevMainScrollTop > 0) mainEl.scrollTop = prevMainScrollTop;
          const canvasEl = $('para-main-canvas');
          if (canvasEl && prevCanvasScrollTop > 0) canvasEl.scrollTop = prevCanvasScrollTop;
          if (prevWinScrollY > 0) window.scrollTo(0, prevWinScrollY);
          const ttEl = $('sb-home-today-tasks-list');
          if (ttEl && prevTodayTasksScrollTop > 0) ttEl.scrollTop = prevTodayTasksScrollTop;
          const tmEl = $('sb-home-today-memos-list');
          if (tmEl && prevTodayMemosScrollTop > 0) tmEl.scrollTop = prevTodayMemosScrollTop;
          const ganttBody = document.querySelector('#sb-home-gantt-widget-host .sb-gantt-scroll-body');
          if (ganttBody && prevGanttScrollTop > 0) ganttBody.scrollTop = prevGanttScrollTop;
          const ganttTp = document.querySelector('#sb-home-gantt-widget-host .sb-gantt-pane-timeline');
          const ganttTh = document.querySelector('#sb-home-gantt-widget-host .sb-gantt-head-timeline-vp');
          if (ganttTp && prevGanttScrollLeft > 0) ganttTp.scrollLeft = prevGanttScrollLeft;
          if (ganttTh && prevGanttScrollLeft > 0) ganttTh.scrollLeft = prevGanttScrollLeft;
          const mgBody = document.querySelector('#sb-master-gantt-unified-host .sb-gantt-scroll-body');
          if (mgBody && prevMasterGanttTop > 0) mgBody.scrollTop = prevMasterGanttTop;
          const mgTp = document.querySelector('#sb-master-gantt-unified-host .sb-gantt-pane-timeline');
          const mgTh = document.querySelector('#sb-master-gantt-unified-host .sb-gantt-head-timeline-vp');
          if (mgTp && prevMasterGanttLeft > 0) mgTp.scrollLeft = prevMasterGanttLeft;
          if (mgTh && prevMasterGanttLeft > 0) mgTh.scrollLeft = prevMasterGanttLeft;
        });
      }
    }

    // ---- #15 Multi-Select Cards & #16 Right-Click Quick PARA Context Menu ----
    const selectedCardIds = new Set();
    let cardCtxMenuEl = null;
    let bulkBarEl = null;

    function getDocIdFromEl(target) {
      const relEl = target?.closest?.('[data-open-rel-doc]');
      if (relEl && relEl.dataset.openRelDoc) {
        return { id: relEl.dataset.openRelDoc, el: relEl };
      }
      const el = target?.closest?.('[data-doc-id], [data-memo-doc-id], [data-inbox-id], [data-card-id], [data-td-id], [data-top3-id], [data-tdoc], [data-core-doc]');
      if (!el) return { id: '', el: null };
      const id = el.dataset.docId || el.dataset.memoDocId || el.dataset.inboxId || el.dataset.cardId || el.dataset.tdId || el.dataset.top3Id || el.dataset.tdoc || el.dataset.coreDoc || '';
      return { id, el };
    }

    function closeCardCtxMenu() {
      if (cardCtxMenuEl) cardCtxMenuEl.style.display = 'none';
    }

    function applyParaBatch(docIds, paraType, paraId) {
      const ent = Store.findParaEntity(paraId);
      if (!ent || !docIds.length) return;
      let cnt = 0;
      docIds.forEach((did) => {
        const node = Store.findNodeAndParent(did)?.node;
        if (!node) return;
        const exists = (Store.state.relations || []).some((r) => r.type === paraType && ((r.sourceId === did && r.targetId === paraId) || (r.sourceId === paraId && r.targetId === did)));
        if (!exists) {
          Store.addRelation({ sourceId: did, targetId: paraId, type: paraType, label: ent.name });
        }
        cnt++;
      });
      Store.persistRelations?.();
      hooks.saveAndRender();
      renderAll();
      const typeLabel = paraType === 'project' ? '프로젝트' : (paraType === 'area' ? '영역' : '자료');
      hooks.showToast(`✅ ${cnt}개 카드를 [${typeLabel}] "${ent.name}"에 지정했습니다.`);
    }

    function syncSelectedCardVisuals() {
      document.querySelectorAll('.is-bulk-selected').forEach((el) => el.classList.remove('is-bulk-selected'));
      if (selectedCardIds.size > 0) {
        selectedCardIds.forEach((id) => {
          document.querySelectorAll(`[data-doc-id="${id}"], [data-inbox-id="${id}"], [data-card-id="${id}"], [data-td-id="${id}"], [data-top3-id="${id}"], [data-tdoc="${id}"], [data-core-doc="${id}"]`)
            .forEach((el) => el.classList.add('is-bulk-selected'));
        });
      }
      renderBulkActionBar();
    }

    function renderBulkActionBar() {
      if (!bulkBarEl) {
        bulkBarEl = document.createElement('div');
        bulkBarEl.id = 'sb-bulk-card-bar';
        bulkBarEl.className = 'sb-bulk-card-bar';
        bulkBarEl.style.display = 'none';
        document.body.appendChild(bulkBarEl);
      }
      if (selectedCardIds.size === 0) {
        bulkBarEl.style.display = 'none';
        return;
      }
      const projs = Store.getParaEntities('project', { onlyActive: true });
      const areas = Store.getParaEntities('area', { onlyActive: true });
      const resources = Store.getParaEntities('resource', { onlyActive: true });
      bulkBarEl.style.display = 'flex';
      bulkBarEl.innerHTML = `
        <span class="sb-bulk-cnt">☑️ ${selectedCardIds.size}개 선택됨 <small>(Ctrl+클릭으로 추가/해제)</small></span>
        <select class="sb-select-sm" id="sb-bulk-proj-sel">
          <option value="">🚀 프로젝트 일괄 지정...</option>
          ${projs.map((p) => `<option value="${esc(p.id)}">${esc(Store.getParaCode(p))} ${esc(p.name)}</option>`).join('')}
        </select>
        <select class="sb-select-sm" id="sb-bulk-area-sel">
          <option value="">🧭 영역 일괄 지정...</option>
          ${areas.map((a) => `<option value="${esc(a.id)}">${esc(a.name)}</option>`).join('')}
        </select>
        <select class="sb-select-sm" id="sb-bulk-res-sel">
          <option value="">📚 자료 일괄 지정...</option>
          ${resources.map((r) => `<option value="${esc(r.id)}">${esc(r.name)}</option>`).join('')}
        </select>
        <button type="button" class="sb-btn-soft-sm" id="sb-bulk-clear">✕ 선택 해제</button>
      `;
      const ids = Array.from(selectedCardIds);
      bulkBarEl.querySelector('#sb-bulk-proj-sel')?.addEventListener('change', (e) => {
        if (!e.target.value) return;
        applyParaBatch(ids, 'project', e.target.value);
        selectedCardIds.clear();
        syncSelectedCardVisuals();
      });
      bulkBarEl.querySelector('#sb-bulk-area-sel')?.addEventListener('change', (e) => {
        if (!e.target.value) return;
        applyParaBatch(ids, 'area', e.target.value);
        selectedCardIds.clear();
        syncSelectedCardVisuals();
      });
      bulkBarEl.querySelector('#sb-bulk-res-sel')?.addEventListener('change', (e) => {
        if (!e.target.value) return;
        applyParaBatch(ids, 'resource', e.target.value);
        selectedCardIds.clear();
        syncSelectedCardVisuals();
      });
      bulkBarEl.querySelector('#sb-bulk-clear')?.addEventListener('click', () => {
        selectedCardIds.clear();
        syncSelectedCardVisuals();
      });
    }

    function openCardPeriodPickerModal(targetIds) {
      const ids = Array.isArray(targetIds) ? targetIds.filter(Boolean) : [];
      if (ids.length === 0) return;
      const firstDoc = Store.findNodeAndParent(ids[0])?.node;
      if (!firstDoc || firstDoc.type !== 'doc') return;

      const existingOverlay = document.getElementById('sb-period-picker-backdrop');
      if (existingOverlay) existingOverlay.remove();

      const todayYmd = hooks.getTodayYMD();
      const parseLocalYmd = (ymd) => {
        const m = String(ymd || '').match(/^(\d{4})-(\d{2})-(\d{2})$/);
        if (!m) return null;
        return new Date(Number(m[1]), Number(m[2]) - 1, Number(m[3]));
      };
      const fmtYmd = (d) => `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`;
      const fmtShort = (ymd) => (ymd && /^\d{4}-\d{2}-\d{2}$/.test(ymd)) ? `${Number(ymd.slice(5, 7))}/${Number(ymd.slice(8, 10))}` : '';
      const addDaysLocal = (ymd, delta) => {
        const dt = parseLocalYmd(ymd) || new Date();
        dt.setDate(dt.getDate() + delta);
        return fmtYmd(dt);
      };

      const initStart = String(firstDoc.startDate || '').trim();
      const initEnd = String(firstDoc.endDate || firstDoc.startDate || '').trim();
      const baseDate = parseLocalYmd(initStart || todayYmd) || new Date();
      let viewYear = baseDate.getFullYear();
      let viewMonth = baseDate.getMonth(); // 0-indexed
      let pickedStart = '';
      let pickedEnd = '';
      let hoverYmd = '';
      let step = 'start'; // 'start' | 'end'

      const titleLabel = ids.length > 1
        ? `선택한 ${ids.length}개 카드`
        : String(firstDoc.name || '').replace(/\.md$/i, '');

      const backdrop = document.createElement('div');
      backdrop.id = 'sb-period-picker-backdrop';
      backdrop.className = 'sb-period-picker-backdrop';

      const close = () => {
        backdrop.remove();
        document.removeEventListener('keydown', onKeyDown);
      };
      const onKeyDown = (ev) => {
        if (ev.key === 'Escape') {
          ev.preventDefault();
          close();
        }
      };

      const applyRange = (sYmd, eYmd) => {
        const finalStart = String(sYmd || '').trim();
        const finalEnd = String(eYmd || finalStart).trim();
        Store.saveStateForUndo?.();
        let cnt = 0;
        ids.forEach((did) => {
          const d = Store.findNodeAndParent(did)?.node;
          if (!d || d.type !== 'doc') return;
          d.startDate = finalStart;
          d.endDate = finalEnd;
          if (finalStart) {
            d.dailyDate = finalStart;
            if (finalStart !== todayYmd && finalEnd !== todayYmd && d.isTodayCore) {
              d.isTodayCore = false;
              d.coreAssignedDate = '';
            }
          } else {
            d.isTodayCore = false;
            d.coreAssignedDate = '';
          }
          Store.touchNode(d);
          cnt++;
        });
        Store.persistFS();
        selectedCardIds.clear();
        syncSelectedCardVisuals();
        hooks.saveAndRender();
        global.BrainAppAuth?.pushDriveNow?.();
        renderAll();
        if (global.BrainMobileView?.isActive?.()) global.BrainMobileView.render();
        close();
        if (!finalStart) {
          hooks.showToast(`📅 ${cnt > 1 ? `${cnt}개 카드` : `"${titleLabel}"`} 기간이 초기화되었습니다.`);
        } else {
          const rangeStr = finalStart === finalEnd ? fmtShort(finalStart) : `${fmtShort(finalStart)} ~ ${fmtShort(finalEnd)}`;
          hooks.showToast(`📅 ${cnt > 1 ? `${cnt}개 카드` : `"${titleLabel}"`} 기간: ${rangeStr}`);
        }
      };

      const renderCalendar = () => {
        const firstDay = new Date(viewYear, viewMonth, 1);
        const startDow = firstDay.getDay();
        const daysInMonth = new Date(viewYear, viewMonth + 1, 0).getDate();
        const prevMonthDays = new Date(viewYear, viewMonth, 0).getDate();
        const dows = ['일', '월', '화', '수', '목', '금', '토'];

        // 미리보기 범위 계산
        let rangeA = pickedStart || '';
        let rangeB = pickedEnd || (step === 'end' && hoverYmd ? hoverYmd : pickedStart);
        if (rangeA && rangeB && rangeA > rangeB) {
          const tmp = rangeA;
          rangeA = rangeB;
          rangeB = tmp;
        }

        const cells = [];
        for (let i = 0; i < 42; i++) {
          let cellDate;
          let isOther = false;
          if (i < startDow) {
            cellDate = new Date(viewYear, viewMonth - 1, prevMonthDays - startDow + 1 + i);
            isOther = true;
          } else if (i >= startDow + daysInMonth) {
            cellDate = new Date(viewYear, viewMonth + 1, i - (startDow + daysInMonth) + 1);
            isOther = true;
          } else {
            cellDate = new Date(viewYear, viewMonth, i - startDow + 1);
          }
          const ymd = fmtYmd(cellDate);
          const dow = cellDate.getDay();
          const isToday = ymd === todayYmd;
          const isStart = Boolean(rangeA && ymd === rangeA);
          const isEnd = Boolean(rangeB && ymd === rangeB);
          const isInRange = Boolean(rangeA && rangeB && ymd > rangeA && ymd < rangeB);
          const isOrig = Boolean(!pickedStart && initStart && ymd >= initStart && ymd <= (initEnd || initStart));
          const cls = [
            'sb-pp-day',
            isOther ? 'is-other' : '',
            dow === 0 ? 'is-sun' : (dow === 6 ? 'is-sat' : ''),
            isToday ? 'is-today' : '',
            isOrig ? 'is-orig' : '',
            isInRange ? 'is-in-range' : '',
            isStart ? 'is-start' : '',
            isEnd ? 'is-end' : ''
          ].filter(Boolean).join(' ');
          cells.push(`<button type="button" class="${cls}" data-pp-ymd="${ymd}">${cellDate.getDate()}</button>`);
        }

        const curRangeText = initStart
          ? (initStart === initEnd ? fmtShort(initStart) : `${fmtShort(initStart)} ~ ${fmtShort(initEnd)}`)
          : '미지정';

        backdrop.innerHTML = `
          <div class="sb-period-picker-modal" role="dialog" aria-modal="true" aria-label="기간 재지정">
            <div class="sb-pp-head">
              <div class="sb-pp-head-info">
                <div class="sb-pp-title">📅 기간 재지정</div>
                <div class="sb-pp-sub">${esc(titleLabel.slice(0, 32))} <span class="sb-pp-cur">(현재: ${esc(curRangeText)})</span></div>
              </div>
              <button type="button" class="sb-pp-close" data-pp-close="1" aria-label="닫기">✕</button>
            </div>

            <div class="sb-pp-steps">
              <span class="sb-pp-step${step === 'start' ? ' is-active' : ' is-done'}">
                ① 시작일${pickedStart ? `: <b>${esc(fmtShort(pickedStart))}</b>` : ' 선택'}
              </span>
              <span class="sb-pp-arrow">→</span>
              <span class="sb-pp-step${step === 'end' ? ' is-active' : ''}">
                ② 종료일${pickedEnd ? `: <b>${esc(fmtShort(pickedEnd))}</b>` : ' 선택'}
              </span>
            </div>

            <div class="sb-pp-nav">
              <button type="button" class="sb-pp-nav-btn" data-pp-nav="-1" title="이전 달">‹</button>
              <strong class="sb-pp-month">${viewYear}년 ${viewMonth + 1}월</strong>
              <button type="button" class="sb-pp-nav-btn" data-pp-nav="1" title="다음 달">›</button>
              <button type="button" class="sb-pp-today-btn" data-pp-jump-today="1">오늘</button>
            </div>

            <div class="sb-pp-dows">
              ${dows.map((w, idx) => `<span class="${idx === 0 ? 'is-sun' : (idx === 6 ? 'is-sat' : '')}">${w}</span>`).join('')}
            </div>
            <div class="sb-pp-grid">${cells.join('')}</div>

            <div class="sb-pp-presets">
              <button type="button" class="sb-pp-chip" data-pp-preset="today">오늘</button>
              <button type="button" class="sb-pp-chip" data-pp-preset="tomorrow">내일</button>
              <button type="button" class="sb-pp-chip" data-pp-preset="3days">오늘~3일</button>
              <button type="button" class="sb-pp-chip" data-pp-preset="week">이번 주</button>
              <button type="button" class="sb-pp-chip is-clear" data-pp-preset="clear">기간 초기화</button>
            </div>

            <div class="sb-pp-foot">
              <span class="sb-pp-hint">${step === 'start' ? '달력에서 시작일을 클릭하세요' : '종료일을 클릭하면 바로 적용됩니다 (같은 날 = 당일)'}</span>
              <div class="sb-pp-foot-acts">
                ${pickedStart ? `<button type="button" class="sb-pp-btn is-primary" data-pp-apply-single="1">${esc(fmtShort(pickedStart))} 당일 적용</button>` : ''}
                <button type="button" class="sb-pp-btn" data-pp-close="1">취소</button>
              </div>
            </div>
          </div>
        `;

        backdrop.querySelectorAll('[data-pp-close]').forEach((b) => b.addEventListener('click', close));
        backdrop.querySelectorAll('[data-pp-nav]').forEach((b) => {
          b.addEventListener('click', () => {
            const delta = Number(b.dataset.ppNav || 0);
            const next = new Date(viewYear, viewMonth + delta, 1);
            viewYear = next.getFullYear();
            viewMonth = next.getMonth();
            renderCalendar();
          });
        });
        backdrop.querySelector('[data-pp-jump-today]')?.addEventListener('click', () => {
          const td = parseLocalYmd(todayYmd) || new Date();
          viewYear = td.getFullYear();
          viewMonth = td.getMonth();
          renderCalendar();
        });
        backdrop.querySelector('[data-pp-apply-single]')?.addEventListener('click', () => {
          if (pickedStart) applyRange(pickedStart, pickedStart);
        });
        backdrop.querySelectorAll('[data-pp-preset]').forEach((b) => {
          b.addEventListener('click', () => {
            const p = b.dataset.ppPreset;
            if (p === 'today') applyRange(todayYmd, todayYmd);
            else if (p === 'tomorrow') {
              const tmr = addDaysLocal(todayYmd, 1);
              applyRange(tmr, tmr);
            } else if (p === '3days') {
              applyRange(todayYmd, addDaysLocal(todayYmd, 2));
            } else if (p === 'week') {
              const td = parseLocalYmd(todayYmd) || new Date();
              const diffToSun = (7 - td.getDay()) % 7;
              applyRange(todayYmd, addDaysLocal(todayYmd, diffToSun));
            } else if (p === 'clear') {
              applyRange('', '');
            }
          });
        });

        backdrop.querySelectorAll('[data-pp-ymd]').forEach((cell) => {
          const ymd = cell.dataset.ppYmd;
          cell.addEventListener('mouseenter', () => {
            if (step === 'end' && hoverYmd !== ymd) {
              hoverYmd = ymd;
              // 호버 시 DOM 전체 리렌더 대신 클래스만 빠르게 업데이트
              const a = pickedStart <= hoverYmd ? pickedStart : hoverYmd;
              const b = pickedStart <= hoverYmd ? hoverYmd : pickedStart;
              backdrop.querySelectorAll('[data-pp-ymd]').forEach((c) => {
                const cy = c.dataset.ppYmd;
                c.classList.toggle('is-start', cy === a);
                c.classList.toggle('is-end', cy === b);
                c.classList.toggle('is-in-range', cy > a && cy < b);
              });
            }
          });
          cell.addEventListener('click', () => {
            if (step === 'start') {
              pickedStart = ymd;
              pickedEnd = '';
              hoverYmd = ymd;
              step = 'end';
              renderCalendar();
            } else {
              const s = pickedStart <= ymd ? pickedStart : ymd;
              const e = pickedStart <= ymd ? ymd : pickedStart;
              applyRange(s, e);
            }
          });
        });
      };

      backdrop.addEventListener('click', (ev) => {
        if (ev.target === backdrop) close();
      });
      document.addEventListener('keydown', onKeyDown);
      document.body.appendChild(backdrop);
      renderCalendar();
    }

    function openCardContextMenu(e, docId) {
      const doc = Store.findNodeAndParent(docId)?.node;
      if (!doc || doc.type !== 'doc') return;
      e.preventDefault();
      e.stopPropagation();

      if (!cardCtxMenuEl) {
        cardCtxMenuEl = document.createElement('div');
        cardCtxMenuEl.id = 'sb-card-ctx-menu';
        cardCtxMenuEl.className = 'sb-card-ctx-menu';
        document.body.appendChild(cardCtxMenuEl);
      }

      const targetIds = (selectedCardIds.size > 1 && selectedCardIds.has(docId))
        ? Array.from(selectedCardIds)
        : [docId];
      const role = Store.getCardRole(doc);
      const isTask = role === 'T' || role === 'M';
      const projs = Store.getParaEntities('project', { onlyActive: true });
      const areas = Store.getParaEntities('area', { onlyActive: true });
      const resources = Store.getParaEntities('resource', { onlyActive: true });
      const cleanName = String(doc.name || '').replace(/\.md$/i, '');

      const roleDefs = [
        { k: 'T', lbl: '할일' },
        { k: 'A', lbl: '행동' },
        { k: 'S', lbl: '소스' },
        { k: 'R', lbl: '자료' },
        { k: 'M', lbl: '마일' },
        { k: 'N', lbl: '메모' },
        { k: 'L', lbl: '장소' }
      ];

      // 같은 프로젝트 내 다른 할일(다음 프로세스 연결 후보) 수집
      const docRels = Store.getRelationsForNode ? Store.getRelationsForNode(doc.id) : { projects: [] };
      const linkedProjIds = (docRels.projects || []).map((x) => x?.node?.id).filter(Boolean);
      const nextStepCandidates = [];
      if (isTask && targetIds.length === 1) {
        const candSeen = new Set([doc.id]);
        const addCand = (d) => {
          if (!d || d.type !== 'doc' || candSeen.has(d.id) || !hooks.isItemVisible(d)) return;
          if (!['T', 'M'].includes(Store.getCardRole(d))) return;
          candSeen.add(d.id);
          nextStepCandidates.push(d);
        };
        linkedProjIds.forEach((pid) => {
          const prel = Store.getRelationsForNode(pid);
          (prel.projects || []).forEach((x) => addCand(x?.node));
        });
        if (nextStepCandidates.length === 0) {
          Store.collectAllNodes(Store.state.fileSystem)
            .filter((n) => n && n.type === 'doc' && !n.completed)
            .slice(0, 20)
            .forEach(addCand);
        }
      }
      const curNextDoc = doc.nextStepId ? Store.findNodeAndParent(doc.nextStepId)?.node : null;

      const tagSwatches = ['#4f46e5', '#0284c7', '#059669', '#d97706', '#e11d48', '#7c3aed', '#0891b2', '#64748b'];
      const curDocTags = Store.getCardTags ? Store.getCardTags(doc) : [];
      const curPrimaryTag = curDocTags[0] || '';
      const curTagCol = doc.tagColor || (curPrimaryTag ? Store.getTagColor?.(curPrimaryTag) : '') || '';

      const curDocStatus = Store.getDocStatus ? Store.getDocStatus(doc) : (doc.completed ? 'done' : 'todo');
      const statusDefs = [
        { k: 'todo', lbl: '할 일' },
        { k: 'doing', lbl: '진행 중' },
        { k: 'blocked', lbl: '막힘' },
        { k: 'done', lbl: '완료' }
      ];

      cardCtxMenuEl.innerHTML = `
        <div class="sb-ctx-status-bar" role="group" aria-label="진행 상태 빠른 변경">
          ${statusDefs.map((sd) => `
            <button type="button" class="sb-ctx-status-btn is-${sd.k}${curDocStatus === sd.k ? ' is-active' : ''}" data-ctx-status="${sd.k}" title="진행 상태를 '${sd.lbl}'으로 변경">
              <i class="sb-sboard-dot is-${sd.k}"></i><span>${sd.lbl}</span>
            </button>
          `).join('')}
        </div>
        <div class="sb-ctx-role-bar" role="group" aria-label="카드 역할 빠른 변경">
          ${roleDefs.map((rd) => `
            <button type="button" class="sb-ctx-role-btn is-role-${rd.k}${role === rd.k ? ' is-active' : ''}" data-ctx-role="${rd.k}" title="${rd.k} (${rd.lbl})로 변경">
              <b>${rd.k}</b><span>${rd.lbl}</span>
            </button>
          `).join('')}
        </div>
        <div class="sb-ctx-head">${targetIds.length > 1 ? `☑️ 선택한 ${targetIds.length}개 카드 일괄 지정` : `${role === 'L' ? '📍 장소' : (isTask ? '☑️ 할일' : '📝 소스/자료')} · ${esc(cleanName.slice(0, 22))}`}</div>
        <div class="sb-ctx-color-box">
          <div class="sb-ctx-sec" style="padding:0 0 4px;">🎨 구분 태그 · 테두리 색</div>
          <div class="sb-ctx-tag-row">
            <input type="text" id="sb-ctx-tag-inp" class="sb-ctx-tag-inp" value="${esc(curPrimaryTag)}" placeholder="구분 태그 (예: 업무, 핵심)">
            <button type="button" class="sb-ctx-tag-save" data-ctx-save-tag="1">적용</button>
          </div>
          <div class="sb-ctx-swatches">
            ${tagSwatches.map((col) => `<button type="button" class="sb-ctx-swatch${curTagCol === col ? ' is-active' : ''}" data-ctx-color="${col}" style="background:${col};" title="태그·테두리 색 ${col}"></button>`).join('')}
            <button type="button" class="sb-ctx-swatch is-clear" data-ctx-color="" title="색상 초기화">✕</button>
          </div>
          <div class="sb-ctx-tag-row" style="margin-top:6px; margin-bottom:0;">
            <input type="text" id="sb-ctx-grp-inp" class="sb-ctx-tag-inp" value="${esc(doc.customGroup || '')}" placeholder="📁 사용자 그룹명 지정">
            <button type="button" class="sb-ctx-tag-save" data-ctx-save-grp="1">그룹</button>
          </div>
        </div>
        <button type="button" class="sb-ctx-item" data-ctx-act="reschedule" style="font-weight:700; color:#4f46e5;">📅 기간 재지정 (달력)</button>
        <button type="button" class="sb-ctx-item" data-ctx-act="props">⚙️ 카드 속성 열기</button>
        ${targetIds.length === 1 ? `<button type="button" class="sb-ctx-item" data-ctx-act="rename">✏️ 이름 변경</button>` : ''}
        <button type="button" class="sb-ctx-item" data-ctx-act="delete" style="color:#dc2626; font-weight:700;">🗑️ ${targetIds.length > 1 ? `선택한 ${targetIds.length}개 삭제` : '삭제'}</button>
        <button type="button" class="sb-ctx-item" data-ctx-act="workspace" style="font-weight:700; color:#0284c7;">📊 할일 워크스페이스 · 간트</button>
        <button type="button" class="sb-ctx-item" data-ctx-act="breakdown" style="font-weight:700; color:#6366f1;">🧩 AI 업무 쪼개기</button>
        <button type="button" class="sb-ctx-item" data-ctx-act="toggle-sel">${selectedCardIds.has(docId) ? '☑ 복수 선택에서 제거' : '☐ 복수 선택에 추가'}</button>
        ${(isTask && targetIds.length === 1 && (nextStepCandidates.length > 0 || curNextDoc)) ? `
          <div class="sb-ctx-sep"></div>
          <div class="sb-ctx-sec">🔗 다음 프로세스 연결 ${curNextDoc ? `(현재: ${esc(String(curNextDoc.name || '').replace(/\.md$/i, '').slice(0, 14))})` : ''}</div>
          <div class="sb-ctx-scroll">
            ${curNextDoc ? `<button type="button" class="sb-ctx-item" data-ctx-next-step="" style="color:#ef4444;">✕ 다음 프로세스 연결 해제</button>` : ''}
            ${nextStepCandidates.slice(0, 15).map((cd) => `
              <button type="button" class="sb-ctx-item${doc.nextStepId === cd.id ? ' is-active' : ''}" data-ctx-next-step="${esc(cd.id)}">
                ${doc.nextStepId === cd.id ? '✓ ' : '→ '}${esc(String(cd.name || '').replace(/\.md$/i, '').slice(0, 26))}
              </button>
            `).join('')}
          </div>
        ` : ''}
        <div class="sb-ctx-sep"></div>
        <div class="sb-ctx-sec">🚀 상위 항목 바로 지정</div>
        <div class="sb-ctx-scroll">
          ${projs.length ? projs.map((p) => `<button type="button" class="sb-ctx-item" data-ctx-para="project" data-ctx-pid="${esc(p.id)}">${esc(Store.getParaCode(p))} ${esc(p.name)}</button>`).join('') : `<div class="sb-ctx-empty">진행 중 항목 없음</div>`}
        </div>
        <div class="sb-ctx-sep"></div>
        <div class="sb-ctx-sec">🧭 영역 바로 지정</div>
        <div class="sb-ctx-scroll">
          ${areas.length ? areas.map((a) => `<button type="button" class="sb-ctx-item" data-ctx-para="area" data-ctx-pid="${esc(a.id)}">${esc(a.name)}</button>`).join('') : `<div class="sb-ctx-empty">등록된 영역 없음</div>`}
        </div>
        ${!isTask ? `
          <div class="sb-ctx-sep"></div>
          <div class="sb-ctx-sec">📚 자료 바로 지정</div>
          <div class="sb-ctx-scroll">
            ${resources.length ? resources.map((r) => `<button type="button" class="sb-ctx-item" data-ctx-para="resource" data-ctx-pid="${esc(r.id)}">${esc(r.name)}</button>`).join('') : `<div class="sb-ctx-empty">등록된 자료 없음</div>`}
          </div>
        ` : ''}
      `;

      cardCtxMenuEl.style.display = 'block';
      const menuW = cardCtxMenuEl.offsetWidth || 248;
      const menuH = cardCtxMenuEl.offsetHeight || 440;
      const x = Math.min(window.innerWidth - menuW - 8, Math.max(8, e.clientX));
      const y = Math.min(window.innerHeight - menuH - 8, Math.max(8, e.clientY));
      cardCtxMenuEl.style.left = `${x}px`;
      cardCtxMenuEl.style.top = `${y}px`;

      const applyTagAndColorToTargets = (tagVal, colorVal, applyColor = false) => {
        const cleanTag = String(tagVal || '').trim().replace(/^#+/, '');
        targetIds.forEach((did) => {
          const d = Store.findNodeAndParent(did)?.node;
          if (!d || d.type !== 'doc') return;
          if (cleanTag) {
            const existing = Store.getCardTags ? Store.getCardTags(d) : [];
            const nextTags = [cleanTag, ...existing.filter((t) => t !== cleanTag)];
            Store.setCardTags?.(d, nextTags);
          }
          if (applyColor) {
            d.tagColor = colorVal || '';
            if (cleanTag) Store.setTagColor?.(cleanTag, colorVal || '');
          }
          Store.touchNode(d);
        });
        Store.persistFS();
        selectedCardIds.clear();
        syncSelectedCardVisuals();
        hooks.saveAndRender();
        renderAll();
      };

      cardCtxMenuEl.querySelector('#sb-ctx-tag-inp')?.addEventListener('keydown', (ev) => {
        if (ev.key === 'Enter') {
          ev.preventDefault();
          const val = cardCtxMenuEl.querySelector('#sb-ctx-tag-inp')?.value || '';
          applyTagAndColorToTargets(val, curTagCol, false);
          closeCardCtxMenu();
          hooks.showToast('🏷️ 구분 태그가 적용되었습니다.');
        }
      });
      cardCtxMenuEl.querySelector('[data-ctx-save-tag]')?.addEventListener('click', () => {
        const val = cardCtxMenuEl.querySelector('#sb-ctx-tag-inp')?.value || '';
        applyTagAndColorToTargets(val, curTagCol, false);
        closeCardCtxMenu();
        hooks.showToast('🏷️ 구분 태그가 적용되었습니다.');
      });
      const saveCardCustomGroup = () => {
        const gVal = String(cardCtxMenuEl.querySelector('#sb-ctx-grp-inp')?.value || '').trim();
        targetIds.forEach((did) => {
          const d = Store.findNodeAndParent(did)?.node;
          if (!d || d.type !== 'doc') return;
          d.customGroup = gVal;
          Store.touchNode(d);
        });
        Store.persistFS();
        selectedCardIds.clear();
        syncSelectedCardVisuals();
        hooks.saveAndRender();
        renderAll();
        closeCardCtxMenu();
        hooks.showToast(gVal ? `📁 "${gVal}" 그룹으로 지정되었습니다.` : '📁 그룹 지정이 해제되었습니다.');
      };
      cardCtxMenuEl.querySelector('#sb-ctx-grp-inp')?.addEventListener('keydown', (ev) => {
        if (ev.key === 'Enter') { ev.preventDefault(); saveCardCustomGroup(); }
      });
      cardCtxMenuEl.querySelector('[data-ctx-save-grp]')?.addEventListener('click', saveCardCustomGroup);
      cardCtxMenuEl.querySelectorAll('[data-ctx-color]').forEach((sw) => {
        sw.addEventListener('click', () => {
          const col = sw.dataset.ctxColor || '';
          const tagInputVal = cardCtxMenuEl.querySelector('#sb-ctx-tag-inp')?.value || curPrimaryTag;
          applyTagAndColorToTargets(tagInputVal, col, true);
          closeCardCtxMenu();
          hooks.showToast(col ? '🎨 태그·테두리 색상이 적용되었습니다.' : '🎨 태그·테두리 색상이 초기화되었습니다.');
        });
      });

      cardCtxMenuEl.querySelectorAll('[data-ctx-status]').forEach((b) => {
        b.addEventListener('click', () => {
          const nextSt = b.dataset.ctxStatus;
          closeCardCtxMenu();
          if (!nextSt || !['todo', 'doing', 'blocked', 'done'].includes(nextSt)) return;
          Store.saveStateForUndo?.();
          let blockedReason;
          if (nextSt === 'blocked') {
            const existingReason = targetIds.length === 1 ? String(doc.blockedReason || '') : '';
            const input = prompt('막힌 이유를 한 줄로 입력해 주세요 (생략하려면 취소):', existingReason);
            if (input !== null) blockedReason = input.trim();
          }
          let dateUpdatedCnt = 0;
          let lastDateLabel = '';
          targetIds.forEach((did) => {
            const d = Store.findNodeAndParent(did)?.node;
            if (!d || d.type !== 'doc') return;
            const prevS = String(d.startDate || '').trim();
            const prevE = String(d.endDate || '').trim();
            const prevStT = String(d.startTime || '').trim();
            const prevEnT = String(d.endTime || '').trim();
            if (Store.setDocStatus) {
              Store.setDocStatus(d, nextSt, blockedReason !== undefined ? { blockedReason, silent: true } : { silent: true });
            } else {
              d.status = nextSt;
              d.completed = nextSt === 'done';
              d.completedAt = nextSt === 'done' ? Date.now() : 0;
              if (blockedReason !== undefined) d.blockedReason = blockedReason;
            }
            if (
              String(d.startDate || '').trim() !== prevS ||
              String(d.endDate || '').trim() !== prevE ||
              String(d.startTime || '').trim() !== prevStT ||
              String(d.endTime || '').trim() !== prevEnT
            ) {
              dateUpdatedCnt++;
              lastDateLabel = `${d.startDate && d.endDate && d.startDate !== d.endDate ? `${d.startDate}~${d.endDate}` : (d.endDate || d.startDate)}${d.startTime ? ` ${d.startTime}${d.endTime ? `~${d.endTime}` : ''}` : ''}`;
            }
          });
          Store.persistFS();
          global.BrainAppAuth?.pushDriveNow?.();
          if (selectedCardIds.size > 0) {
            selectedCardIds.clear();
            syncSelectedCardVisuals();
          }
          hooks.saveAndRender();
          renderAll();
          const stLbl = { todo: '할 일', doing: '진행 중', blocked: '막힘', done: '완료' }[nextSt] || nextSt;
          const dateSuffix = dateUpdatedCnt > 0
            ? (targetIds.length === 1 ? ` · 📅 ${lastDateLabel}` : ` · 📅 날짜 반영 ${dateUpdatedCnt}건`)
            : '';
          hooks.showToast(targetIds.length > 1
            ? `📌 선택한 ${targetIds.length}개 카드 → [${stLbl}]${dateSuffix}`
            : `📌 "${cleanName}" → [${stLbl}]${dateSuffix}`);
        });
      });

      cardCtxMenuEl.querySelectorAll('[data-ctx-role]').forEach((b) => {
        b.addEventListener('click', () => {
          const nextRole = b.dataset.ctxRole;
          closeCardCtxMenu();
          if (!nextRole || !['T', 'A', 'S', 'R', 'M', 'N', 'L'].includes(nextRole)) return;
          Store.saveStateForUndo?.();
          let changedCnt = 0;
          targetIds.forEach((did) => {
            const d = Store.findNodeAndParent(did)?.node;
            if (!d || d.type !== 'doc') return;
            if (Store.setCardRole?.(d, nextRole)) changedCnt += 1;
          });
          if (changedCnt > 0) {
            if (selectedCardIds.size > 0) {
              selectedCardIds.clear();
              syncSelectedCardVisuals();
            }
            hooks.saveAndRender();
            renderAll();
            const rLabel = { T: 'T (할일)', A: 'A (⏱️ 행동)', S: 'S (소스)', R: 'R (자료)', M: 'M (마일스톤)', N: 'N (메모)', L: 'L (📍 장소)' }[nextRole] || nextRole;
            hooks.showToast(targetIds.length > 1
              ? `🔄 선택한 ${changedCnt}개 카드를 ${rLabel}로 변경했습니다.`
              : `🔄 카드 속성을 ${rLabel}로 변경했습니다.`);
          }
        });
      });

      cardCtxMenuEl.querySelectorAll('[data-ctx-next-step]').forEach((b) => {
        b.addEventListener('click', () => {
          const nextId = String(b.dataset.ctxNextStep || '').trim();
          closeCardCtxMenu();
          Store.saveStateForUndo?.();
          const nextDoc = nextId ? Store.findNodeAndParent(nextId)?.node : null;
          if (Store.linkProcessStep?.(doc, nextDoc)) {
            hooks.saveAndRender();
            renderAll();
            hooks.showToast(nextDoc
              ? `🔗 다음 프로세스 연결: "${cleanName}" → "${String(nextDoc.name || '').replace(/\.md$/i, '')}"`
              : '🔗 다음 프로세스 연결을 해제했습니다.');
          } else {
            hooks.showToast('⚠️ 순환 연결은 설정할 수 없습니다.');
          }
        });
      });

      cardCtxMenuEl.querySelector('[data-ctx-act="toggle-done"]')?.addEventListener('click', () => {
        closeCardCtxMenu();
        const nextDone = !doc.completed;
        targetIds.forEach((did) => {
          const d = Store.findNodeAndParent(did)?.node;
          if (!d) return;
          d.completed = nextDone;
          d.completedAt = nextDone ? Date.now() : 0;
          d.status = nextDone ? 'done' : 'todo';
          Store.touchNode(d);
          global.BrainGoogleTasks?.pushTaskCompletionNow?.(d);
        });
        Store.persistFS();
        hooks.saveAndRender();
        global.BrainAppAuth?.pushDriveNow?.();
        renderAll();
        hooks.showToast(nextDone ? `☑️ 완료 처리되었습니다.` : `↩️ 완료가 해제되었습니다.`);
      });
      cardCtxMenuEl.querySelector('[data-ctx-act="reschedule"]')?.addEventListener('click', () => {
        closeCardCtxMenu();
        openCardPeriodPickerModal(targetIds);
      });
      cardCtxMenuEl.querySelector('[data-ctx-act="props"]')?.addEventListener('click', () => {
        closeCardCtxMenu();
        openCardProps(doc);
      });
      cardCtxMenuEl.querySelector('[data-ctx-act="rename"]')?.addEventListener('click', () => {
        closeCardCtxMenu();
        const curTitle = String(doc.name || '').replace(/\.md$/i, '');
        const nextTitle = prompt('✏️ 새 이름을 입력하세요:', curTitle);
        if (!nextTitle || !nextTitle.trim() || nextTitle.trim() === curTitle) return;
        const cleanNext = nextTitle.trim();
        Store.saveStateForUndo?.();
        doc.name = cleanNext.endsWith('.md') ? cleanNext : `${cleanNext}.md`;
        if (typeof doc.summary === 'string' && doc.summary.startsWith(`# ${curTitle}`)) {
          doc.summary = `# ${cleanNext}${doc.summary.slice(curTitle.length + 2)}`;
        }
        Store.touchNode(doc);
        Store.persistFS();
        hooks.saveAndRender();
        renderAll();
        if (global.BrainMobileView?.isActive?.()) global.BrainMobileView.render();
        hooks.showToast(`✏️ 이름이 "${cleanNext}"(으)로 변경되었습니다.`);
      });
      cardCtxMenuEl.querySelector('[data-ctx-act="delete"]')?.addEventListener('click', () => {
        closeCardCtxMenu();
        const msg = targetIds.length > 1
          ? `🗑️ 선택한 ${targetIds.length}개 카드를 삭제할까요?`
          : `🗑️ "${cleanName}" 카드를 삭제할까요?`;
        if (!confirm(msg)) return;
        Store.saveStateForUndo?.();
        let removed = 0;
        targetIds.forEach((did) => {
          const found = Store.findNodeAndParent(did);
          if (found && found.parent && Array.isArray(found.parent.children)) {
            const idx = found.parent.children.findIndex((c) => c && c.id === did);
            if (idx >= 0) {
              found.parent.children.splice(idx, 1);
              removed++;
            }
          }
        });
        if (removed > 0) {
          selectedCardIds.clear();
          syncSelectedCardVisuals();
          Store.persistFS();
          hooks.saveAndRender();
          renderAll();
          if (global.BrainMobileView?.isActive?.()) global.BrainMobileView.render();
          hooks.showToast(removed > 1 ? `🗑️ ${removed}개 카드가 삭제되었습니다.` : `🗑️ "${cleanName}" 카드가 삭제되었습니다.`);
        }
      });
      cardCtxMenuEl.querySelector('[data-ctx-act="workspace"]')?.addEventListener('click', () => {
        closeCardCtxMenu();
        openTaskDetail(doc.id, 'cards');
      });
      cardCtxMenuEl.querySelector('[data-ctx-act="breakdown"]')?.addEventListener('click', () => {
        closeCardCtxMenu();
        if (global.BrainManagerAI?.openTaskBreakdown) {
          global.BrainManagerAI.openTaskBreakdown({ docId: doc.id, onDone: () => renderAll() });
        } else {
          hooks.showToast('⚠️ AI비서 모듈을 불러오지 못했습니다.');
        }
      });
      cardCtxMenuEl.querySelector('[data-ctx-act="toggle-sel"]')?.addEventListener('click', () => {
        closeCardCtxMenu();
        if (selectedCardIds.has(docId)) selectedCardIds.delete(docId);
        else selectedCardIds.add(docId);
        syncSelectedCardVisuals();
      });
      cardCtxMenuEl.querySelectorAll('[data-ctx-para]').forEach((b) => {
        b.addEventListener('click', () => {
          closeCardCtxMenu();
          applyParaBatch(targetIds, b.dataset.ctxPara, b.dataset.ctxPid);
          if (selectedCardIds.size > 0) {
            selectedCardIds.clear();
            syncSelectedCardVisuals();
          }
        });
      });
    }

    function openProjectTagColorMenu(e, pid) {
      const ent = Store.findParaEntity?.(pid);
      if (!ent) return;
      e.preventDefault();
      e.stopPropagation();

      if (!cardCtxMenuEl) {
        cardCtxMenuEl = document.createElement('div');
        cardCtxMenuEl.id = 'sb-card-ctx-menu';
        cardCtxMenuEl.className = 'sb-card-ctx-menu';
        document.body.appendChild(cardCtxMenuEl);
      }

      const tagSwatches = ['#4f46e5', '#0284c7', '#059669', '#d97706', '#e11d48', '#7c3aed', '#0891b2', '#64748b'];
      const curTag = ent.tagLabel || '';
      const curGrp = ent.groupName || '';
      const curCol = ent.color || (curTag ? Store.getTagColor?.(curTag) : '') || '';
      const existingGroups = Array.from(new Set(
        (Store.state.paraEntities || [])
          .filter((x) => x && x.paraType === 'project' && x.groupName)
          .map((x) => String(x.groupName).trim())
      )).slice(0, 6);

      cardCtxMenuEl.innerHTML = `
        <div class="sb-ctx-head">📌 ${esc(String(ent.name || '').slice(0, 24))}</div>
        <div class="sb-ctx-color-box">
          <div class="sb-ctx-sec" style="padding:0 0 4px;">📁 사용자 그룹 지정</div>
          <div class="sb-ctx-tag-row">
            <input type="text" id="sb-pctx-grp-inp" class="sb-ctx-tag-inp" value="${esc(curGrp)}" placeholder="그룹명 (예: 회사, 개인, 1분기)">
            <button type="button" class="sb-ctx-tag-save" data-pctx-save-grp="1">그룹</button>
          </div>
          ${existingGroups.length ? `
            <div class="sb-ctx-grp-chips">
              ${existingGroups.map((g) => `<button type="button" class="sb-ctx-grp-chip${curGrp === g ? ' is-active' : ''}" data-pctx-pick-grp="${esc(g)}">${esc(g)}</button>`).join('')}
              ${curGrp ? `<button type="button" class="sb-ctx-grp-chip is-clear" data-pctx-pick-grp="">해제</button>` : ''}
            </div>
          ` : ''}
          <div class="sb-ctx-sec" style="padding:6px 0 4px;">🎨 구분 태그 · L1 테두리 색</div>
          <div class="sb-ctx-tag-row">
            <input type="text" id="sb-pctx-tag-inp" class="sb-ctx-tag-inp" value="${esc(curTag)}" placeholder="구분 태그 (예: 회사, 개인, 핵심)">
            <button type="button" class="sb-ctx-tag-save" data-pctx-save-tag="1">적용</button>
          </div>
          <div class="sb-ctx-swatches">
            ${tagSwatches.map((col) => `<button type="button" class="sb-ctx-swatch${curCol === col ? ' is-active' : ''}" data-pctx-color="${col}" style="background:${col};" title="태그·테두리 색 ${col}"></button>`).join('')}
            <button type="button" class="sb-ctx-swatch is-clear" data-pctx-color="" title="색상 초기화">✕</button>
          </div>
        </div>
        <div class="sb-ctx-sep"></div>
        <button type="button" class="sb-ctx-item" data-pctx-act="open">📂 상세 워크스페이스 열기</button>
        <button type="button" class="sb-ctx-item" data-pctx-act="edit">⚙️ 속성 편집</button>
        <button type="button" class="sb-ctx-item" data-pctx-act="important">${ent.isImportant ? '⭐ 중요 해제' : '⭐ 중요 표시'}</button>
        <div class="sb-ctx-sep"></div>
        <button type="button" class="sb-ctx-item" data-pctx-act="rename">✏️ 이름 변경</button>
        <button type="button" class="sb-ctx-item" data-pctx-act="delete" style="color:#dc2626; font-weight:700;">🗑️ 삭제</button>
      `;

      cardCtxMenuEl.style.display = 'block';
      const menuW = cardCtxMenuEl.offsetWidth || 248;
      const menuH = cardCtxMenuEl.offsetHeight || 310;
      cardCtxMenuEl.style.left = `${Math.min(window.innerWidth - menuW - 8, Math.max(8, e.clientX))}px`;
      cardCtxMenuEl.style.top = `${Math.min(window.innerHeight - menuH - 8, Math.max(8, e.clientY))}px`;

      const saveProjGroup = (gVal) => {
        const cleanG = String(gVal || '').trim();
        Store.updateParaEntity(ent.id, { groupName: cleanG });
        hooks.saveAndRender();
        renderAll();
        closeCardCtxMenu();
        hooks.showToast(cleanG ? `📁 "${cleanG}" 그룹으로 지정되었습니다.` : '📁 그룹 지정이 해제되었습니다.');
      };
      cardCtxMenuEl.querySelector('#sb-pctx-grp-inp')?.addEventListener('keydown', (ev) => {
        if (ev.key === 'Enter') { ev.preventDefault(); saveProjGroup(cardCtxMenuEl.querySelector('#sb-pctx-grp-inp')?.value || ''); }
      });
      cardCtxMenuEl.querySelector('[data-pctx-save-grp]')?.addEventListener('click', () => {
        saveProjGroup(cardCtxMenuEl.querySelector('#sb-pctx-grp-inp')?.value || '');
      });
      cardCtxMenuEl.querySelectorAll('[data-pctx-pick-grp]').forEach((btn) => {
        btn.addEventListener('click', () => saveProjGroup(btn.dataset.pctxPickGrp || ''));
      });

      const saveProjTagColor = (tagVal, colorVal, applyColor = false) => {
        const cleanTag = String(tagVal || '').trim().replace(/^#+/, '');
        const patch = { tagLabel: cleanTag };
        if (applyColor) {
          patch.color = colorVal || '';
          if (cleanTag) Store.setTagColor?.(cleanTag, colorVal || '');
        }
        Store.updateParaEntity(ent.id, patch);
        hooks.saveAndRender();
        renderAll();
      };

      cardCtxMenuEl.querySelector('#sb-pctx-tag-inp')?.addEventListener('keydown', (ev) => {
        if (ev.key === 'Enter') {
          ev.preventDefault();
          saveProjTagColor(cardCtxMenuEl.querySelector('#sb-pctx-tag-inp')?.value || '', curCol, false);
          closeCardCtxMenu();
          hooks.showToast('🏷️ 구분 태그가 저장되었습니다.');
        }
      });
      cardCtxMenuEl.querySelector('[data-pctx-save-tag]')?.addEventListener('click', () => {
        saveProjTagColor(cardCtxMenuEl.querySelector('#sb-pctx-tag-inp')?.value || '', curCol, false);
        closeCardCtxMenu();
        hooks.showToast('🏷️ 구분 태그가 저장되었습니다.');
      });
      cardCtxMenuEl.querySelectorAll('[data-pctx-color]').forEach((sw) => {
        sw.addEventListener('click', () => {
          const col = sw.dataset.pctxColor || '';
          const tagInputVal = cardCtxMenuEl.querySelector('#sb-pctx-tag-inp')?.value || curTag;
          saveProjTagColor(tagInputVal, col, true);
          closeCardCtxMenu();
          hooks.showToast(col ? '🎨 태그·테두리 색상이 적용되었습니다.' : '🎨 태그·테두리 색상이 초기화되었습니다.');
        });
      });
      cardCtxMenuEl.querySelector('[data-pctx-act="open"]')?.addEventListener('click', () => {
        closeCardCtxMenu();
        openProjectDetail(ent.id, 'cards');
      });
      cardCtxMenuEl.querySelector('[data-pctx-act="edit"]')?.addEventListener('click', () => {
        closeCardCtxMenu();
        openProjectModal(ent, 'project');
      });
      cardCtxMenuEl.querySelector('[data-pctx-act="important"]')?.addEventListener('click', () => {
        closeCardCtxMenu();
        Store.updateParaEntity(ent.id, { isImportant: !ent.isImportant });
        hooks.saveAndRender();
        renderAll();
      });
      cardCtxMenuEl.querySelector('[data-pctx-act="rename"]')?.addEventListener('click', () => {
        closeCardCtxMenu();
        const nextName = prompt('✏️ 새 이름을 입력하세요:', ent.name || '');
        if (!nextName || !nextName.trim() || nextName.trim() === ent.name) return;
        Store.saveStateForUndo?.();
        Store.renameParaEntity?.(ent.id, nextName.trim());
        hooks.saveAndRender();
        renderAll();
        if (global.BrainMobileView?.isActive?.()) global.BrainMobileView.render();
        hooks.showToast(`✏️ 이름이 "${nextName.trim()}"(으)로 변경되었습니다.`);
      });
      cardCtxMenuEl.querySelector('[data-pctx-act="delete"]')?.addEventListener('click', () => {
        closeCardCtxMenu();
        if (!confirm(`🗑️ "${ent.name}" 항목을 삭제할까요?\n(연결된 카드는 삭제되지 않고 미배정 상태로 남습니다.)`)) return;
        Store.saveStateForUndo?.();
        Store.removeParaEntity?.(ent.id);
        hooks.saveAndRender();
        renderAll();
        if (global.BrainMobileView?.isActive?.()) global.BrainMobileView.render();
        hooks.showToast(`🗑️ "${ent.name}" 항목이 삭제되었습니다.`);
      });
    }

    const homeCanvasRoot = $('para-main-canvas');
    if (homeCanvasRoot && !homeCanvasRoot.dataset.bulkCtxBound) {
      homeCanvasRoot.dataset.bulkCtxBound = '1';
      homeCanvasRoot.addEventListener('click', (e) => {
        if (!(e.ctrlKey || e.metaKey)) return;
        const { id } = getDocIdFromEl(e.target);
        if (!id) return;
        const node = Store.findNodeAndParent(id)?.node;
        if (!node || node.type !== 'doc') return;
        e.preventDefault();
        e.stopPropagation();
        if (selectedCardIds.has(id)) selectedCardIds.delete(id);
        else selectedCardIds.add(id);
        syncSelectedCardVisuals();
      }, true);
      homeCanvasRoot.addEventListener('contextmenu', (e) => {
        const projEl = e.target.closest?.('[data-pid], [data-open-subproj]');
        const pid = projEl?.dataset?.pid || projEl?.dataset?.openSubproj;
        if (pid && Store.findParaEntity?.(pid)) {
          openProjectTagColorMenu(e, pid);
          return;
        }
        const { id } = getDocIdFromEl(e.target);
        if (!id) return;
        const node = Store.findNodeAndParent(id)?.node;
        if (!node || node.type !== 'doc') return;
        openCardContextMenu(e, id);
      });
    }
    document.addEventListener('click', (e) => {
      if (cardCtxMenuEl && cardCtxMenuEl.style.display !== 'none' && !cardCtxMenuEl.contains(e.target)) {
        closeCardCtxMenu();
      }
    });

    // Bind sidebar "+ 새 폴더" button & footer settings click
    $('para-btn-add-folder')?.addEventListener('click', () => {
      hooks.setHomeMode(false);
      hooks.createNew('folder');
    });
    $('para-btn-add-para')?.addEventListener('click', () => openProjectModal(null, 'project'));
    $('para-sidebar-status')?.addEventListener('click', () => hooks.openSettingsModal());
    document.addEventListener('click', () => closeQuickClassifyMenu());

    const api = {
      renderAll,
      refreshTrafficLightVisuals,
      setActiveView(v) {
        activeView = v || 'home';
        renderAll();
      },
      openProjectDetail,
      openTaskDetail,
      openResourceDetail,
      openCardProps,
      openTaskCompletionModal(doc, projectId) {
        projectWorkspace?.openTaskCompletionModal(doc, projectId);
      },
      openProjectModal,
      captureQuickMemo,
      computeKpis
    };

    global.BrainParaDashboard.openCardProps = openCardProps;
    global.BrainParaDashboard.openTaskCompletionModal = api.openTaskCompletionModal;
    global.BrainParaDashboard.openCardContextMenu = openCardContextMenu;
    global.BrainParaDashboard.openProjectTagColorMenu = openProjectTagColorMenu;
    global.BrainParaDashboard.openProjectModal = openProjectModal;
    global.BrainParaDashboard.openProjectDetail = openProjectDetail;
    global.BrainParaDashboard.openTaskDetail = openTaskDetail;
    global.BrainParaDashboard.renderAll = api.renderAll;
    global.BrainParaDashboard.renderUnifiedGantt = renderUnifiedGantt;
    global.BrainParaDashboard.getGoogleCalendar = getGoogleCalendar;
    global.BrainParaDashboard.attachProjectMentionAutocomplete = attachProjectMentionAutocomplete;

    // 주간회의 리포트 등 외부 창에서 카드 상태·날짜 변경 시 오늘 화면·캘린더 즉시 동기화
    window.addEventListener('tasks:updated', () => {
      try {
        renderAll();
      } catch (_) {}
    });
    // Supabase 외부 daily_cards 조회/상태 변경 시 오늘 화면 즉시 반영
    window.addEventListener('supabase-daily-cards:updated', () => {
      try {
        if (activeView === 'home') renderAll();
      } catch (_) {}
    });
    // 외부 앱 설정/레지스트리/Google Calendar 상태 변경 시 오늘 화면 즉시 반영
    window.addEventListener('external-app-sync:changed', (e) => {
      try {
        const tp = e?.detail?.type;
        if (tp === 'today-sections' || tp === 'registry') return;
        if (activeView === 'home') renderAll();
      } catch (_) {}
    });

    return api;
  }

  global.BrainParaDashboard = {
    mountParaDashboard
  };
})(window);
