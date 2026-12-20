(function (global) {
  'use strict';

  const MOBILE_LAYOUT_KEY = 'brainOS_mobile_layout_v1';
  const MOBILE_MODE_OVERRIDE_KEY = 'brainOS_mobile_mode_override_v1';

  // Share the exact same view-option keys as desktop dashboard so settings stay in sync
  const TOP3_OPTS_KEY = 'brainOS_top3_meta_opts_v1';
  const TODAY_TASK_OPTS_KEY = 'brainOS_today_task_meta_opts_v1';
  const INBOX_OPTS_KEY = 'brainOS_inbox_meta_opts_v1';
  const PROJ_OPTS_KEY = 'brainOS_proj_view_opts_v1';
  const COLLAPSED_PROJ_KEY = 'brainOS_collapsed_proj_ids_v1';
  const TODAY_PROJ_FILTER_KEY = 'brainOS_today_proj_filter_v1';
  const TODAY_GROUP_MODE_KEY = 'brainOS_today_proj_group_mode_v1';
  const TODAY_GROUP_COLLAPSED_KEY = 'brainOS_today_proj_group_collapsed_v1';

  const DEFAULT_TOP3_OPTS = { parentCard: true, subCards: true, project: true, taskTitle: true, nextAction: true, energy: true, urgent: true, time: true, period: false };
  const DEFAULT_TODAY_TASK_OPTS = { parentCard: false, subCards: false, project: true, taskTitle: true, nextAction: true, energy: true, urgent: true, time: true, period: false };
  const DEFAULT_INBOX_OPTS = { project: true, taskTitle: true, nextAction: true, energy: true, urgent: true, period: true, role: true, snippet: false };
  const DEFAULT_PROJ_OPTS = { level: true, code: true, progress: true, dday: true, status: true, linkedCount: true, overdue: true };

  const DEFAULT_MOBILE_MODULES = [
    { id: 'focus-now', icon: '🎯', name: '지금 할 1개', visible: true },
    { id: 'quickmemo', icon: '📝', name: '빠른 메모', visible: true },
    { id: 'top3', icon: '⭐', name: '핵심 3가지', visible: true },
    { id: 'today', icon: '📌', name: '오늘 할일', visible: true },
    { id: 'routine', icon: '🔁', name: '루틴함', visible: true },
    { id: 'inbox', icon: '📥', name: '수신함', visible: true },
    { id: 'projects', icon: '🚀', name: '프로젝트', visible: true },
    { id: 'gantt', icon: '📊', name: '간트차트', visible: true },
    { id: 'calendar', icon: '📅', name: '구글 캘린더', visible: true },
    { id: 'route', icon: '🗺️', name: '일정 루트', visible: true },
    { id: 'wiki', icon: '🏡', name: '나만의 위키', visible: true },
    { id: 'markdown', icon: '✍️', name: '마크다운 편집기', visible: true }
  ];

  let mobTodayDayOffset = 0; // 0 = 오늘, 1 = 내일
  let mobMemoDayOffset = 0;  // 0 = 오늘, 1 = 내일
  let mobFocusTimerDocId = '';
  let mobFocusTimerEndMs = 0;
  let mobFocusTimerInterval = null;
  const mobFocusDeferredOrder = [];
  let mobFocusRestExpanded = false;
  let fileSearchOpen = false;
  let fileSearchQuery = '';
  let fileSearchDebounceTimer = null;
  let viewportMode = 'auto'; // 'auto' | 'pc' | 'iphone14pro'
  let savedPcPanelState = null; // In-memory only: never overwrites PC localStorage settings!

  function stopMobFocusTimer() {
    if (mobFocusTimerInterval) {
      clearInterval(mobFocusTimerInterval);
      mobFocusTimerInterval = null;
    }
    mobFocusTimerDocId = '';
    mobFocusTimerEndMs = 0;
  }

  function formatMobFriendlyDday(diffDays) {
    const d = Number(diffDays);
    if (!Number.isFinite(d)) return '';
    if (d === 0) return '오늘까지';
    if (d === 1) return '내일까지';
    if (d === 2) return '모레까지';
    if (d > 2) return `${d}일 남음`;
    if (d === -1) return '어제 마감';
    return `${Math.abs(d)}일 지남`;
  }

  function getMobRemainingDayInfo(now = new Date()) {
    const daysKo = ['일', '월', '화', '수', '목', '금', '토'];
    const dateLabel = `${now.getMonth() + 1}월 ${now.getDate()}일 ${daysKo[now.getDay()]}요일`;
    const timeLabel = `${String(now.getHours()).padStart(2, '0')}:${String(now.getMinutes()).padStart(2, '0')}`;
    const nowMin = now.getHours() * 60 + now.getMinutes();
    const remMin = Math.max(0, 24 * 60 - nowMin);
    const rH = Math.floor(remMin / 60);
    const rM = remMin % 60;
    const remainLabel = remMin <= 0
      ? '오늘 하루 마감'
      : (rH > 0 && rM > 0 ? `오늘 남은 시간 ${rH}시간 ${rM}분` : (rH > 0 ? `오늘 남은 시간 ${rH}시간` : `오늘 남은 시간 ${rM}분`));
    return { dateLabel, timeLabel, remainLabel, nowMin, remMin };
  }

  function buildMobDonutRingSvg(done, total, { size = 60, stroke = 6 } = {}) {
    const d = Math.max(0, Number(done) || 0);
    const t = Math.max(0, Number(total) || 0);
    const ratio = t > 0 ? Math.max(0, Math.min(1, d / t)) : 0;
    const r = (size - stroke) / 2;
    const circ = 2 * Math.PI * r;
    const offset = circ * (1 - ratio);
    const color = ratio >= 1 && t > 0 ? '#10b981' : '#4f46e5';
    return `
      <div class="sb-ring-wrap" style="width:${size}px; height:${size}px;">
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

  const INBOX_ALLOWED_EXT_RE = /\.(pptx?|xlsx?|xlsm|csv|md|markdown|docx?|hwpx?|pdf|html?)$/i;

  function esc(s) {
    return String(s ?? '')
      .replace(/&/g, '&amp;')
      .replace(/</g, '&lt;')
      .replace(/>/g, '&gt;')
      .replace(/"/g, '&quot;');
  }

  function getTodayYMD() {
    const d = new Date();
    return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`;
  }

  function shiftMobYmd(ymd, deltaDays = 0) {
    const m = String(ymd || '').match(/^(\d{4})-(\d{2})-(\d{2})$/);
    const d = m ? new Date(Number(m[1]), Number(m[2]) - 1, Number(m[3])) : new Date();
    d.setDate(d.getDate() + Number(deltaDays || 0));
    return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`;
  }

  function loadJsonOpts(key, defaults) {
    try {
      const raw = localStorage.getItem(key);
      if (raw) return { ...defaults, ...JSON.parse(raw) };
    } catch (_) {}
    return { ...defaults };
  }

  function saveJsonOpts(key, obj) {
    try { localStorage.setItem(key, JSON.stringify(obj)); } catch (_) {}
  }

  function loadCollapsedProjSet() {
    try {
      const raw = localStorage.getItem(COLLAPSED_PROJ_KEY);
      const arr = raw ? JSON.parse(raw) : [];
      return new Set(Array.isArray(arr) ? arr : []);
    } catch (_) {
      return new Set();
    }
  }

  function saveCollapsedProjSet(set) {
    try { localStorage.setItem(COLLAPSED_PROJ_KEY, JSON.stringify(Array.from(set))); } catch (_) {}
  }

  function getPrimaryNextAction(doc) {
    const acts = Array.isArray(doc?.nextActions) ? doc.nextActions : [];
    const open = acts.find((a) => a && !a.done && String(a.text || '').trim());
    if (open) return String(open.text).trim();
    const any = acts.find((a) => a && String(a.text || '').trim());
    return any ? String(any.text).trim() : '';
  }

  function isInboxDocAllowed(doc) {
    if (!doc || doc.type !== 'doc') return false;
    const dMime = String(doc.driveFile?.mimeType || '').toLowerCase();
    if (dMime === 'application/vnd.google-apps.document' || dMime === 'application/vnd.google-apps.spreadsheet' || dMime === 'application/vnd.google-apps.presentation') return true;
    const name = String(doc.name || '').trim();
    if (!name) return false;
    if (/\.[a-z0-9]{1,10}$/i.test(name)) return INBOX_ALLOWED_EXT_RE.test(name);
    return true;
  }

  function loadMobileLayout() {
    try {
      const raw = localStorage.getItem(MOBILE_LAYOUT_KEY);
      if (raw) {
        const parsed = JSON.parse(raw);
        if (Array.isArray(parsed) && parsed.length > 0) {
          const map = new Map(DEFAULT_MOBILE_MODULES.map((m) => [m.id, m]));
          const out = [];
          const seen = new Set();
          parsed.forEach((item) => {
            const def = map.get(item?.id);
            if (def && !seen.has(def.id)) {
              seen.add(def.id);
              out.push({ ...def, visible: item.visible !== false });
            }
          });
          DEFAULT_MOBILE_MODULES.forEach((def) => {
            if (!seen.has(def.id)) {
              if (def.id === 'focus-now') out.unshift({ ...def });
              else out.push({ ...def });
            }
          });
          return out;
        }
      }
    } catch (_) {}
    return DEFAULT_MOBILE_MODULES.map((m) => ({ ...m }));
  }

  function saveMobileLayout(list) {
    try { localStorage.setItem(MOBILE_LAYOUT_KEY, JSON.stringify(list)); } catch (_) {}
  }

  function isPhoneDevice() {
    const narrow = typeof window !== 'undefined' && window.innerWidth <= 768;
    const ua = typeof navigator !== 'undefined' && /Android|iPhone|iPad|iPod|Mobile/i.test(navigator.userAgent || '');
    return narrow || ua;
  }

  // ---- Lightweight Markdown Renderer for Mobile Reader (delegates to BrainMarkdown when available) ----
  function renderSimpleMarkdown(mdText) {
    const raw = String(mdText || '');
    if (global.BrainMarkdown && typeof global.BrainMarkdown.render === 'function') {
      return global.BrainMarkdown.render(raw);
    }
    const lines = raw.replace(/\r\n/g, '\n').split('\n');
    const out = [];
    let inCode = false;
    let codeBuf = [];
    let inList = null; // 'ul' | 'ol'
    let inTable = false;
    let tableRows = [];

    const inlineFmt = (str) => {
      let s = esc(str);
      // Inline code
      s = s.replace(/`([^`]+)`/g, '<code class="sbm-md-code">$1</code>');
      // Protect CommonMark backslash-escaped punctuation
      const escToks = [];
      s = s.replace(/\\(&amp;|&lt;|&gt;|&quot;|&#39;|[\\`*_{}\[\]()#+\-.!|~/$@^:=,;?"'])/g, (_, ch) => {
        const idx = escToks.length;
        escToks.push(ch);
        return `@@MESC_${idx}@@`;
      });
      // Wiki links [[Title]]
      s = s.replace(/\[\[([^\]]+)\]\]/g, (_, title) => {
        const clean = title.split('|')[0].trim();
        const label = (title.split('|')[1] || clean).trim();
        return `<a href="#" class="sbm-wiki-link" data-m-wiki-title="${esc(clean)}">${esc(label)}</a>`;
      });
      // Markdown links [text](url)
      s = s.replace(/\[([^\]]+)\]\((https?:\/\/[^)]+)\)/g, '<a href="$2" target="_blank" rel="noopener noreferrer">$1</a>');
      // Bold & Italic & Strike
      s = s.replace(/\*\*([^*]+)\*\*/g, '<strong>$1</strong>');
      s = s.replace(/\*([^*]+)\*/g, '<em>$1</em>');
      s = s.replace(/~~([^~]+)~~/g, '<del>$1</del>');
      s = s.replace(/@@MESC_(\d+)@@/g, (_, idx) => escToks[Number(idx)] || '');
      return s;
    };

    const flushList = () => {
      if (inList) {
        out.push(`</${inList}>`);
        inList = null;
      }
    };

    const flushTable = () => {
      if (!inTable) return;
      inTable = false;
      if (tableRows.length) {
        const head = tableRows[0];
        const body = tableRows.slice(1).filter((r) => !r.every((c) => /^[-:\s]+$/.test(c)));
        out.push('<div class="sbm-md-table-wrap"><table class="sbm-md-table"><thead><tr>'
          + head.map((c) => `<th>${inlineFmt(c.trim())}</th>`).join('')
          + '</tr></thead><tbody>'
          + body.map((r) => '<tr>' + r.map((c) => `<td>${inlineFmt(c.trim())}</td>`).join('') + '</tr>').join('')
          + '</tbody></table></div>');
      }
      tableRows = [];
    };

    for (let i = 0; i < lines.length; i++) {
      const line = lines[i];
      if (/^```/.test(line.trim())) {
        flushList();
        flushTable();
        if (inCode) {
          out.push(`<pre class="sbm-md-pre"><code>${esc(codeBuf.join('\n'))}</code></pre>`);
          inCode = false;
          codeBuf = [];
        } else {
          inCode = true;
          codeBuf = [];
        }
        continue;
      }
      if (inCode) {
        codeBuf.push(line);
        continue;
      }

      // Table row
      if (/^\|.*\|$/.test(line.trim())) {
        flushList();
        inTable = true;
        const cells = line.trim().slice(1, -1).split('|');
        tableRows.push(cells);
        continue;
      } else if (inTable) {
        flushTable();
      }

      if (!line.trim()) {
        flushList();
        continue;
      }

      // Horizontal rule
      if (/^(-{3,}|\*{3,}|_{3,})$/.test(line.trim())) {
        flushList();
        out.push('<hr class="sbm-md-hr">');
        continue;
      }

      // Headings
      const hMatch = line.match(/^(#{1,6})\s+(.*)$/);
      if (hMatch) {
        flushList();
        const lvl = hMatch[1].length;
        out.push(`<h${lvl} class="sbm-md-h${lvl}">${inlineFmt(hMatch[2])}</h${lvl}>`);
        continue;
      }

      // Blockquote
      if (/^>\s?/.test(line)) {
        flushList();
        out.push(`<blockquote class="sbm-md-quote">${inlineFmt(line.replace(/^>\s?/, ''))}</blockquote>`);
        continue;
      }

      // Checkbox list item
      const chkMatch = line.match(/^\s*[-*+]\s+\[([ xX])\]\s+(.*)$/);
      if (chkMatch) {
        if (inList !== 'ul') { flushList(); out.push('<ul class="sbm-md-ul">'); inList = 'ul'; }
        const checked = chkMatch[1].toLowerCase() === 'x';
        out.push(`<li class="sbm-md-chk-li">${checked ? '☑️' : '⬜'} ${inlineFmt(chkMatch[2])}</li>`);
        continue;
      }

      // Unordered list
      const ulMatch = line.match(/^\s*[-*+]\s+(.*)$/);
      if (ulMatch) {
        if (inList !== 'ul') { flushList(); out.push('<ul class="sbm-md-ul">'); inList = 'ul'; }
        out.push(`<li>${inlineFmt(ulMatch[1])}</li>`);
        continue;
      }

      // Ordered list
      const olMatch = line.match(/^\s*\d+\.\s+(.*)$/);
      if (olMatch) {
        if (inList !== 'ol') { flushList(); out.push('<ol class="sbm-md-ol">'); inList = 'ol'; }
        out.push(`<li>${inlineFmt(olMatch[1])}</li>`);
        continue;
      }

      flushList();
      out.push(`<p class="sbm-md-p">${inlineFmt(line)}</p>`);
    }

    if (inCode) out.push(`<pre class="sbm-md-pre"><code>${esc(codeBuf.join('\n'))}</code></pre>`);
    flushList();
    flushTable();
    return out.join('\n') || '<div class="sbm-empty">내용이 비어 있습니다.</div>';
  }

  // ---- UI State ----
  let activeTab = 'all'; // 'all' | moduleId
  let layoutEditorOpen = false;
  let backupPanelOpen = false;
  let mobileActive = false;
  let openOptsPanel = ''; // '' | 'top3' | 'today' | 'today-proj-filter' | 'inbox' | 'projects'
  const mobileTodayProjCollapsed = new Set();
  let mobileTodayProjTopOnly = false;

  function loadTodayProjFilterSet() {
    try {
      const raw = localStorage.getItem(TODAY_PROJ_FILTER_KEY);
      const arr = raw ? JSON.parse(raw) : [];
      return new Set(Array.isArray(arr) ? arr.filter((x) => typeof x === 'string' && x) : []);
    } catch (_) { return new Set(); }
  }
  function saveTodayProjFilterSet(set) {
    try { localStorage.setItem(TODAY_PROJ_FILTER_KEY, JSON.stringify(Array.from(set))); } catch (_) {}
  }
  function loadTodayProjGroupMode() {
    try {
      const raw = localStorage.getItem(TODAY_GROUP_MODE_KEY);
      return raw === null ? true : raw === '1';
    } catch (_) { return true; }
  }
  function saveTodayProjGroupMode(val) {
    try { localStorage.setItem(TODAY_GROUP_MODE_KEY, val ? '1' : '0'); } catch (_) {}
  }
  function loadTodayProjGroupCollapsedSet() {
    try {
      const raw = localStorage.getItem(TODAY_GROUP_COLLAPSED_KEY);
      const arr = raw ? JSON.parse(raw) : [];
      return new Set(Array.isArray(arr) ? arr.filter((x) => typeof x === 'string' && x) : []);
    } catch (_) { return new Set(); }
  }
  function saveTodayProjGroupCollapsedSet(set) {
    try { localStorage.setItem(TODAY_GROUP_COLLAPSED_KEY, JSON.stringify(Array.from(set))); } catch (_) {}
  }

  function buildMobileTodayProjTree(activeProjects, todayDocs) {
    const Store = global.BrainStore;
    const { out, map, childrenMap } = buildOrderedProjects(activeProjects || []);
    const roots = childrenMap.get('__ROOT__') || [];
    const descendantsMap = new Map();
    const collectDesc = (pid, acc) => {
      (childrenMap.get(pid) || []).forEach((k) => {
        if (acc.includes(k.id)) return;
        acc.push(k.id);
        collectDesc(k.id, acc);
      });
      return acc;
    };
    (activeProjects || []).forEach((p) => descendantsMap.set(p.id, collectDesc(p.id, [])));

    const directCountMap = new Map();
    let unassignedCount = 0;
    (todayDocs || []).forEach((doc) => {
      if (!doc || !Store) return;
      const rels = Store.getRelationsForNode(doc.id);
      const pids = (rels.projects || []).map((x) => x.node?.id).filter((id) => id && map.has(id));
      if (pids.length === 0) unassignedCount += 1;
      else pids.forEach((pid) => directCountMap.set(pid, (directCountMap.get(pid) || 0) + 1));
    });

    const subtreeCountMap = new Map();
    (activeProjects || []).forEach((p) => {
      let cnt = directCountMap.get(p.id) || 0;
      (descendantsMap.get(p.id) || []).forEach((cid) => { cnt += (directCountMap.get(cid) || 0); });
      subtreeCountMap.set(p.id, cnt);
    });

    return { ordered: out || [], roots, map, childrenMap, descendantsMap, directCountMap, subtreeCountMap, unassignedCount };
  }

  function filterMobileTodayDocs(todayDocs, filterSet) {
    const Store = global.BrainStore;
    if (!filterSet || filterSet.size === 0) return todayDocs || [];
    return (todayDocs || []).filter((doc) => {
      if (!doc || !Store) return false;
      const rels = Store.getRelationsForNode(doc.id);
      const pids = (rels.projects || []).map((x) => x.node?.id).filter(Boolean);
      if (pids.length === 0) return filterSet.has('__UNASSIGNED__');
      return pids.some((pid) => filterSet.has(pid));
    });
  }

  function renderMobileTodayProjFilterHtml(activeProjects, todayDocs, filterSet) {
    if (openOptsPanel !== 'today-proj-filter') return '';
    const tree = buildMobileTodayProjTree(activeProjects, todayDocs);
    const rootIdxMap = new Map(tree.roots.map((r, i) => [r.id, i]));
    const renderBranch = (proj, level) => {
      const kids = tree.childrenMap.get(proj.id) || [];
      const hasKids = kids.length > 0;
      const isCollapsed = mobileTodayProjCollapsed.has(proj.id);
      const descIds = tree.descendantsMap.get(proj.id) || [];
      const isChecked = filterSet.has(proj.id);
      const someDescChecked = !isChecked && descIds.some((id) => filterSet.has(id));
      const cnt = hasKids ? (tree.subtreeCountMap.get(proj.id) || 0) : (tree.directCountMap.get(proj.id) || 0);
      const padLeft = Math.max(0, (level - 1) * 14);
      const l1Color = level === 1
        ? (global.BrainViewEngine?.getL1ProjectColor?.(proj, rootIdxMap.get(proj.id) ?? -1) || '#4f46e5')
        : '';
      const rowHtml = `
        <div class="sb-tpf-row sb-tpf-lv${Math.min(level, 3)}${isChecked ? ' is-selected' : ''}" style="padding-left:${padLeft}px;">
          ${hasKids
            ? `<button type="button" class="sb-tpf-exp-btn" data-m-tpf-toggle="${esc(proj.id)}">${isCollapsed ? '+' : '−'}</button>`
            : `<span class="sb-tpf-exp-spacer">${level > 1 ? '↳' : ''}</span>`}
          <label class="sb-tpf-lbl">
            <input type="checkbox" data-m-tpf-chk="${esc(proj.id)}" data-m-tpf-level="${level}"${isChecked ? ' checked' : ''}${someDescChecked ? ' data-m-tpf-indet="1"' : ''}>
            <span class="sb-tpf-lv-tag"${level === 1 ? ` style="background:${esc(l1Color)}22; color:${esc(l1Color)};"` : ''}>L${level}</span>
            <span class="sb-tpf-name">${esc(proj.name)}</span>
            ${cnt > 0 ? `<span class="sb-tpf-cnt">${cnt}</span>` : ''}
          </label>
          ${level === 1 ? `<input type="color" class="sb-tpf-color-inp" data-m-tpf-color="${esc(proj.id)}" value="${esc(l1Color)}" title="L1 오늘 할일 컬러 변경">` : ''}
        </div>
      `;
      if (!hasKids || isCollapsed) return rowHtml;
      return rowHtml + kids.map((k) => renderBranch(k, level + 1)).join('');
    };
    const rowsHtml = tree.roots.length > 0
      ? tree.roots.map((r) => renderBranch(r, 1)).join('')
      : `<div class="sbm-empty" style="padding:6px 0;">진행 중인 프로젝트가 없습니다.</div>`;
    return `
      <div class="sbm-tpf-panel">
        <div class="sb-tpf-head">
          <span style="font-size:0.75rem; font-weight:700; color:var(--text-secondary);">🔍 프로젝트 필터 (L1 하위 펼치기)</span>
          <div class="sb-tpf-head-btns">
            <button type="button" class="sb-tpf-mini-btn" data-m-tpf-top-only="1">${mobileTodayProjTopOnly ? '＋ 펼치기' : '− 1레벨만'}</button>
            <button type="button" class="sb-tpf-mini-btn${filterSet.size > 0 ? ' is-active' : ''}" data-m-tpf-reset="1">초기화</button>
          </div>
        </div>
        <div class="sb-tpf-list" style="max-height:240px;">
          <div class="sb-tpf-row sb-tpf-unassigned${filterSet.has('__UNASSIGNED__') ? ' is-selected' : ''}">
            <span class="sb-tpf-exp-spacer"></span>
            <label class="sb-tpf-lbl">
              <input type="checkbox" data-m-tpf-chk="__UNASSIGNED__" data-m-tpf-level="0"${filterSet.has('__UNASSIGNED__') ? ' checked' : ''}>
              <span class="sb-tpf-name">📥 프로젝트 미지정</span>
              ${tree.unassignedCount > 0 ? `<span class="sb-tpf-cnt">${tree.unassignedCount}</span>` : ''}
            </label>
          </div>
          ${rowsHtml}
        </div>
      </div>
    `;
  }

  function renderMobileTodayProjActiveChipsHtml(activeProjects, filterSet) {
    if (!filterSet || filterSet.size === 0) return '';
    const map = new Map((activeProjects || []).map((p) => [p.id, p]));
    const chips = [];
    filterSet.forEach((pid) => {
      if (pid === '__UNASSIGNED__') chips.push({ id: '__UNASSIGNED__', label: '📥 미지정' });
      else if (map.has(pid)) chips.push({ id: pid, label: map.get(pid).name });
    });
    if (chips.length === 0) return '';
    const visible = chips.slice(0, 6);
    const hiddenCount = chips.length - visible.length;
    return `
      <div class="sb-tpf-active-bar" style="margin-bottom:8px;">
        ${visible.map((c) => `<span class="sb-tpf-chip">${esc(c.label)}<button type="button" class="sb-tpf-chip-x" data-m-tpf-remove-chip="${esc(c.id)}">×</button></span>`).join('')}
        ${hiddenCount > 0 ? `<span class="sb-tpf-chip-more">+${hiddenCount}</span>` : ''}
        <button type="button" class="sb-tpf-clear-link" data-m-tpf-reset="1">전체 보기</button>
      </div>
    `;
  }
  let mdSearchQuery = '';
  let wikiSearchQuery = '';
  let wikiCatTab = 'resources'; // 'resources' (기본 첫 화면) | 'uncategorized' | resourceId
  let inboxSubTab = 'unassigned'; // 'unassigned' | 'todayAdded'
  let ganttProjFilter = '';
  let ganttMaxLevel = 99;
  let ganttRangeDays = 14; // 3 | 7 | 14 | 28 | 90
  let quickMemoToast = '';
  let savedMainScrollTop = 0;
  let savedWikiListScrollTop = 0;
  let readerState = null; // { kind: 'md' | 'wiki' | 'local-md', id, title, content, mode: 'view'|'split'|'edit', history: [] }

  function captureMobileScroll() {
    const shell = document.getElementById('sb-mobile-shell');
    if (!shell) return;
    const mainEl = shell.querySelector('.sbm-main');
    if (mainEl) savedMainScrollTop = mainEl.scrollTop;
    const wikiList = shell.querySelector('[data-m-mod="wiki"] .sbm-scroll-list');
    if (wikiList) savedWikiListScrollTop = wikiList.scrollTop;
  }

  function restoreMobileScroll() {
    requestAnimationFrame(() => {
      const shell = document.getElementById('sb-mobile-shell');
      if (!shell) return;
      const mainEl = shell.querySelector('.sbm-main');
      if (mainEl) mainEl.scrollTop = savedMainScrollTop;
      const wikiList = shell.querySelector('[data-m-mod="wiki"] .sbm-scroll-list');
      if (wikiList) wikiList.scrollTop = savedWikiListScrollTop;
    });
  }

  function shouldShowMobile() {
    try {
      const ov = sessionStorage.getItem(MOBILE_MODE_OVERRIDE_KEY);
      if (ov === 'mobile') return true;
      if (ov === 'desktop') return false;
    } catch (_) {}
    return isPhoneDevice();
  }

  function snapshotPcPanelState() {
    if (savedPcPanelState) return;
    const sidebar = document.getElementById('sidebar');
    const rightPanel = document.getElementById('right-panel');
    const resizerL = document.getElementById('resizer-left');
    const resizerR = document.getElementById('resizer-right');
    savedPcPanelState = {
      sidebarDisplay: sidebar ? sidebar.style.display : '',
      sidebarWidth: sidebar ? sidebar.style.width : '',
      rightDisplay: rightPanel ? rightPanel.style.display : '',
      rightWidth: rightPanel ? rightPanel.style.width : '',
      resizerLDisplay: resizerL ? resizerL.style.display : '',
      resizerRDisplay: resizerR ? resizerR.style.display : ''
    };
  }

  function restorePcPanelState() {
    if (!savedPcPanelState) return;
    const sidebar = document.getElementById('sidebar');
    const rightPanel = document.getElementById('right-panel');
    const resizerL = document.getElementById('resizer-left');
    const resizerR = document.getElementById('resizer-right');
    if (sidebar) {
      sidebar.style.display = savedPcPanelState.sidebarDisplay;
      sidebar.style.width = savedPcPanelState.sidebarWidth;
    }
    if (rightPanel) {
      rightPanel.style.display = savedPcPanelState.rightDisplay;
      rightPanel.style.width = savedPcPanelState.rightWidth;
    }
    if (resizerL) resizerL.style.display = savedPcPanelState.resizerLDisplay;
    if (resizerR) resizerR.style.display = savedPcPanelState.resizerRDisplay;
    savedPcPanelState = null;
  }

  function cleanupViewportInlineArtifacts() {
    const clearProps = (el) => {
      if (!el || !el.style) return;
      ['width', 'height', 'maxWidth', 'max-width', 'minWidth', 'transform', 'transformOrigin', 'zoom', 'overflow', 'overflowX', 'overflowY', 'paddingTop'].forEach((prop) => {
        try { el.style[prop] = ''; } catch (_) {}
      });
    };
    clearProps(document.documentElement);
    clearProps(document.body);
    clearProps(document.getElementById('os-window'));
    clearProps(document.getElementById('sb-mobile-shell'));
    document.documentElement.style.removeProperty('--sbm-preview-scale');
    document.body.classList.remove('is-iphone14-preview', 'mode-iphone14pro', 'mode-pc', 'mode-auto', 'is-mobile-view');
    const existingBar = document.getElementById('sbm-iphone14-bar');
    if (existingBar) existingBar.remove();
    if (iphone14BarEl) {
      try { iphone14BarEl.remove(); } catch (_) {}
      iphone14BarEl = null;
    }
  }

  function setViewportMode(nextMode) {
    const target = (nextMode === 'pc' || nextMode === 'iphone14pro' || nextMode === 'auto') ? nextMode : 'auto';
    const prevMode = viewportMode;

    // Save PC panel state strictly in memory before entering mobile/preview mode (never writes to localStorage!)
    if (prevMode !== 'iphone14pro' && !mobileActive && (target === 'iphone14pro' || (target === 'auto' && isPhoneDevice()))) {
      snapshotPcPanelState();
    }

    // Complete cleanup of all previous mode classes, bars, and inline style artifacts
    cleanupViewportInlineArtifacts();

    viewportMode = target;
    const effectiveMobile = target === 'iphone14pro' ? true : (target === 'pc' ? false : isPhoneDevice());
    iphone14Preview = target === 'iphone14pro';
    mobileActive = effectiveMobile;

    try {
      if (target === 'auto') sessionStorage.removeItem(MOBILE_MODE_OVERRIDE_KEY);
      else sessionStorage.setItem(MOBILE_MODE_OVERRIDE_KEY, effectiveMobile ? 'mobile' : 'desktop');
    } catch (_) {}

    document.body.classList.add(`mode-${target}`);
    document.body.classList.toggle('is-mobile-view', effectiveMobile);
    document.body.classList.toggle('is-iphone14-preview', iphone14Preview);
    document.body.classList.toggle('mode-iphone14pro', iphone14Preview);

    const btn = document.getElementById('btn-iphone14-preview');
    if (btn) btn.classList.toggle('active', iphone14Preview);

    const shell = ensureShellElement();
    if (iphone14Preview) {
      ensureIphone14Bar();
      updateIphone14Scale();
      shell.style.display = 'flex';
      renderMobileShell();
    } else if (effectiveMobile) {
      shell.style.display = 'flex';
      renderMobileShell();
    } else {
      shell.style.display = 'none';
      // Close mobile search overlay cleanly when leaving mobile/preview
      fileSearchOpen = false;
      // Restore exact PC sidebar & right-panel visibility from memory
      restorePcPanelState();
    }
    return viewportMode;
  }

  function setMobileMode(enable) {
    if (enable) {
      // Preserve iphone14pro mode if already active; otherwise enter mobile auto/preview cleanly
      if (viewportMode === 'iphone14pro') {
        setViewportMode('iphone14pro');
      } else {
        setViewportMode(window.innerWidth > 820 ? 'iphone14pro' : 'auto');
        if (!mobileActive) {
          // Explicit mobile request on wide viewport -> use iphone14pro frame
          setViewportMode('iphone14pro');
        }
      }
    } else {
      setViewportMode('pc');
    }
  }

  function ensureShellElement() {
    let shell = document.getElementById('sb-mobile-shell');
    if (!shell) {
      shell = document.createElement('div');
      shell.id = 'sb-mobile-shell';
      shell.className = 'sbm-shell';
      shell.style.display = 'none';
      document.body.appendChild(shell);
    }
    return shell;
  }

  function openCardPropsSafe(doc) {
    if (!doc) return;
    const modalEl = document.getElementById('card-props-modal');
    if (modalEl) modalEl.style.zIndex = '25000';
    if (global.BrainParaDashboard && typeof global.BrainParaDashboard.openCardProps === 'function') {
      global.BrainParaDashboard.openCardProps(doc);
    } else {
      openMobileDocReader(doc, false);
    }
  }

  function openProjectPropsSafe(proj) {
    if (!proj) return;
    const modalEl = document.getElementById('para-entity-modal');
    if (modalEl) modalEl.style.zIndex = '25000';
    if (global.BrainParaDashboard && typeof global.BrainParaDashboard.openProjectModal === 'function') {
      global.BrainParaDashboard.openProjectModal(proj, 'project');
    }
  }

  function openMobileDocReader(doc, startEditing = false) {
    if (!doc) return;
    if (!readerState) captureMobileScroll();
    readerState = {
      kind: 'md',
      id: doc.id,
      title: String(doc.name || '제목 없음').replace(/\.md$/i, ''),
      content: String(doc.summary || ''),
      mode: startEditing ? 'split' : 'view',
      history: []
    };
    renderMobileShell();
  }

  function openMobileWikiReader(page, pushHistory = false) {
    if (!page) return;
    if (!readerState) captureMobileScroll();
    const prevHistory = (pushHistory && readerState) ? [...(readerState.history || []), { ...readerState, history: [] }] : [];
    readerState = {
      kind: 'wiki',
      id: page.id,
      title: page.title || '위키 문서',
      icon: page.icon || '📘',
      content: String(page.content || page.body || page.summary || ''),
      mode: 'view',
      history: prevHistory
    };
    renderMobileShell();
  }

  function quickCreateDoc({ title, body = '', role = 'T', isCore = false, forToday = false, location = '', targetDate = '' }) {
    const Store = global.BrainStore;
    if (!Store || !String(title || '').trim()) return null;
    const todayStr = getTodayYMD();
    const root = Store.state.fileSystem;
    if (!Array.isArray(root.children)) root.children = [];
    const folderName = role === 'R' ? '자료 메모' : '일일 메모';
    let folder = root.children.find((c) => c.type === 'folder' && c.name === folderName);
    if (!folder) {
      folder = Store.touchNode({ id: Store.genId(), type: 'folder', name: folderName, icon: role === 'R' ? '📚' : '📝', children: [] });
      root.children.unshift(folder);
    }
    if (!Array.isArray(folder.children)) folder.children = [];

    // @프로젝트, #일정(#오늘~#내일, #D0~D10), $행동 및 ![장소] 자동 추출
    const extractProj = global.BrainProjectMention?.extractProjectMentionsAndStrip;
    const extractDates = global.BrainProjectMention?.extractDateHashtagsAndStrip;
    const extractActs = global.BrainProjectMention?.extractActionMentionsAndStrip;
    const titleP = extractProj ? extractProj(String(title || '')) : { cleanText: String(title || '').trim(), matchedProjects: [] };
    const bodyP = extractProj ? extractProj(String(body || '')) : { cleanText: String(body || ''), matchedProjects: [] };
    const titleD = extractDates ? extractDates(titleP.cleanText, todayStr) : { cleanText: titleP.cleanText, startDate: '', endDate: '' };
    const bodyD = extractDates ? extractDates(bodyP.cleanText, todayStr) : { cleanText: bodyP.cleanText, startDate: '', endDate: '' };
    const titleA = extractActs ? extractActs(titleD.cleanText) : { cleanText: titleD.cleanText, matchedActions: [], totalSec: 0, totalMins: 0 };
    const bodyA = extractActs ? extractActs(bodyD.cleanText) : { cleanText: bodyD.cleanText, matchedActions: [], totalSec: 0, totalMins: 0 };
    const matchedActMap = new Map();
    [...(titleA.matchedActions || []), ...(bodyA.matchedActions || [])].forEach((a) => matchedActMap.set(a.id, a));
    const matchedActs = Array.from(matchedActMap.values());
    const actTotalMins = matchedActs.reduce((acc, a) => acc + Math.max(0, Number(a.totalSec || 0)), 0) > 0
      ? Math.max(1, Math.round(matchedActs.reduce((acc, a) => acc + Math.max(0, Number(a.totalSec || 0)), 0) / 60))
      : 0;
    const parsedHashStart = titleD.startDate || bodyD.startDate || '';
    const parsedHashEnd = titleD.endDate || bodyD.endDate || '';
    const bangLocRe = /!\[([^\]]+)\](?!\()/;
    const tLocM = titleA.cleanText.match(bangLocRe);
    const bLocM = !tLocM ? bodyA.cleanText.match(bangLocRe) : null;
    const rawLoc = String(location || tLocM?.[1] || bLocM?.[1] || '').trim();
    const resolvedLoc = rawLoc && Store.resolveSavedLocation ? Store.resolveSavedLocation(rawLoc) : null;
    const finalLocation = (role === 'L') ? rawLoc : (resolvedLoc?.matched ? resolvedLoc.address : rawLoc);
    const cleanTitle = (tLocM ? titleA.cleanText.replace(bangLocRe, '').replace(/\s{2,}/g, ' ').trim() : titleA.cleanText) || rawLoc || String(title || '').trim();
    const cleanBody = bodyA.cleanText;

    const matchedProjs = new Map();
    [...(titleP.matchedProjects || []), ...(bodyP.matchedProjects || [])].forEach((p) => matchedProjs.set(p.id, p));

    const icon = role === 'A' ? '⏱️' : (role === 'L' ? '📍' : (role === 'T' ? '☑️' : (role === 'N' ? '📝' : (role === 'R' ? '📚' : '📝'))));
    const tag = role === 'A' ? `#행동 #${todayStr}` : (role === 'L' ? `#장소 #${todayStr}` : (role === 'T' ? `#T #${todayStr}` : (role === 'N' ? `#메모 #${todayStr}` : (role === 'R' ? `#자료 #R #${todayStr}` : `#수신함 #${todayStr}`))));
    const customTags = role === 'A' ? ['행동', 'A'] : (role === 'L' ? ['장소', 'L'] : (role === 'T' ? ['T'] : (role === 'N' ? ['메모'] : (role === 'R' ? ['자료', 'R'] : ['수신함']))));
    const cardKind = role === 'A' ? 'action' : (role === 'L' ? 'location' : (role === 'T' ? 'task' : (role === 'N' ? 'memo' : (role === 'R' ? 'doc' : 'note'))));

    // 오늘 할일 / 프로젝트 할일 기본 생성 시각 ~ +1시간 자동 지정 ($행동 호출 시 측정 소요시간 우선 적용)
    const defWin = Store.getDefaultTaskTimeWindow ? Store.getDefaultTaskTimeWindow() : null;
    const baseDate = String(targetDate || todayStr).trim() || todayStr;
    const shouldSetDefaultTime = (role === 'T' || matchedActs.length > 0) && (forToday || isCore || matchedProjs.size > 0 || matchedActs.length > 0);
    const finalStartDate = parsedHashStart || (forToday ? baseDate : (shouldSetDefaultTime ? baseDate : ''));
    const finalEndDate = parsedHashEnd || finalStartDate;
    const finalStartTime = (shouldSetDefaultTime && (!parsedHashStart || parsedHashStart === todayStr) && baseDate === todayStr && defWin) ? defWin.startTime : '';
    let finalEndTime = (shouldSetDefaultTime && (!parsedHashStart || parsedHashStart === todayStr) && baseDate === todayStr && defWin) ? defWin.endTime : '';
    if (finalStartTime && actTotalMins > 0 && /^\d{1,2}:\d{2}$/.test(finalStartTime)) {
      const [hh, mm] = finalStartTime.split(':').map(Number);
      const endM = Math.min(23 * 60 + 59, hh * 60 + mm + actTotalMins);
      finalEndTime = `${String(Math.floor(endM / 60)).padStart(2, '0')}:${String(endM % 60).padStart(2, '0')}`;
    }

    const doc = Store.touchNode({
      id: Store.genId(),
      type: 'doc',
      name: cleanTitle.endsWith('.md') ? cleanTitle : `${cleanTitle}.md`,
      icon,
      tag,
      customTags,
      cardRole: role,
      cardKind,
      isTodayCore: Boolean(isCore),
      completed: false,
      startDate: finalStartDate,
      endDate: finalEndDate,
      startTime: finalStartTime,
      endTime: finalEndTime,
      coreTime: finalStartTime,
      location: finalLocation,
      isSchedule: Boolean(finalLocation),
      summary: (cleanBody || `# ${cleanTitle}\n\n`) + (finalLocation && !cleanBody.includes(finalLocation) ? `\n- 장소: ${finalLocation}\n` : ''),
      link: '',
      dailyDate: finalStartDate || baseDate
    });
    folder.children.unshift(doc);
    matchedProjs.forEach((p) => {
      Store.addRelation?.({ sourceId: doc.id, targetId: p.id, type: 'project', label: p.name });
    });
    Store.persistFS();
    if (matchedProjs.size > 0) Store.persistRelations?.();
    return doc;
  }

  function renderCardMetaPills(doc, opts, todayStr) {
    const Store = global.BrainStore;
    const pills = [];
    const cleanTitle = String(doc.name || '').replace(/\.md$/i, '');
    const primaryNa = getPrimaryNextAction(doc);

    if (opts.project && Store) {
      const rels = Store.getRelationsForNode(doc.id);
      const proj = (rels.projects || []).find((x) => x.node?.type === 'para-entity')?.node;
      if (proj) pills.push(`<span class="sbm-pill is-proj">${esc(Store.getParaCode(proj))} ${esc(proj.name)}</span>`);
    }
    if (primaryNa && opts.nextAction !== false && opts.taskTitle !== false) {
      pills.push(`<span class="sbm-pill is-out">🎯 ${esc(cleanTitle)}</span>`);
    }
    if (opts.role) {
      const role = doc.cardRole || (doc.cardKind === 'task' ? 'T' : 'S');
      const rLbl = role === 'L' ? '📍 장소(L)' : (role === 'T' ? '☑️ 할일(T)' : (role === 'R' ? '📚 자료(R)' : '📝 메모(S)'));
      pills.push(`<span class="sbm-pill">${rLbl}</span>`);
    }
    const locTxt = global.BrainRouteWidget?.extractLocationFromDoc
      ? global.BrainRouteWidget.extractLocationFromDoc(doc)
      : String(doc.location || '').trim();
    if (locTxt) {
      pills.push(`<span class="sbm-pill" style="background:rgba(16,185,129,0.14); color:#047857;">📍 ${esc(locTxt.slice(0, 18))}</span>`);
    }
    if (doc.taskKind && doc.taskKind !== 'general' && Store?.getTaskTypeById) {
      const tk = Store.getTaskTypeById(doc.taskKind);
      if (tk) pills.push(`<span class="sbm-pill">${esc(tk.icon || '🏷️')} ${esc(tk.name)}</span>`);
    }
    if (doc.lifeGoalId && Store?.getLifeGoalById) {
      const lg = Store.getLifeGoalById(doc.lifeGoalId);
      if (lg) pills.push(`<span class="sbm-pill">🎯 ${esc(lg.title.slice(0, 10))}</span>`);
    }
    if (opts.urgent && doc.isUrgent) {
      pills.push(`<span class="sbm-pill is-urgent">🔥 긴급</span>`);
    }
    if (opts.energy && doc.energyLevel) {
      const eMap = { high: '⚡ 고에너지', medium: '🔋 보통', low: '🌙 저에너지' };
      pills.push(`<span class="sbm-pill">${eMap[doc.energyLevel] || esc(doc.energyLevel)}</span>`);
    }
    if (opts.time && Number(doc.estimatedMinutes) > 0) {
      pills.push(`<span class="sbm-pill">⏱ ${Number(doc.estimatedMinutes)}분</span>`);
    }
    const routineTxt = global.BrainViewEngine?.formatRoutineBadge?.(doc);
    if (routineTxt) {
      pills.push(`<span class="sbm-pill" style="background:rgba(16,185,129,0.16); color:#047857; font-weight:700;">${esc(routineTxt)}</span>`);
    }
    if (opts.period && (doc.startDate || doc.endDate)) {
      const pStr = doc.startDate && doc.endDate && doc.startDate !== doc.endDate
        ? `${doc.startDate.slice(5)}~${doc.endDate.slice(5)}`
        : (doc.endDate || doc.startDate).slice(5);
      const isLate = doc.endDate && doc.endDate < todayStr && !doc.completed;
      pills.push(`<span class="sbm-pill${isLate ? ' is-urgent' : ''}">📅 ${esc(pStr)}</span>`);
    }
    return pills.join('');
  }

  function renderCardHierarchyHtml(doc, opts) {
    const Store = global.BrainStore;
    if (!Store || (!opts.parentCard && !opts.subCards)) return '';
    const rows = [];
    if (opts.parentCard && doc.parentCardId) {
      const pNode = Store.findNodeAndParent(doc.parentCardId)?.node;
      if (pNode) {
        rows.push(`<div class="sbm-hier-row" data-m-open="${esc(pNode.id)}">⬆️ 상위: ${esc(String(pNode.name || '').replace(/\.md$/i, ''))}</div>`);
      }
    }
    if (opts.subCards && Array.isArray(doc.subCardIds) && doc.subCardIds.length > 0) {
      const subs = doc.subCardIds
        .map((sid) => Store.findNodeAndParent(sid)?.node)
        .filter(Boolean);
      subs.forEach((sub) => {
        const subNa = getPrimaryNextAction(sub);
        const subTitle = String(sub.name || '').replace(/\.md$/i, '');
        rows.push(`<div class="sbm-hier-row is-sub" data-m-open="${esc(sub.id)}">↳ ${sub.completed ? '✓ ' : ''}${esc(subNa ? `▶ ${subNa} (${subTitle})` : subTitle)}</div>`);
      });
    }
    return rows.length ? `<div class="sbm-hier-wrap">${rows.join('')}</div>` : '';
  }

  function renderCardListItem(doc, opts, todayStr, { showPromoteToday = false, l1Meta = null, moveDayOffset = null, moveIsMemo = false } = {}) {
    const cleanTitle = String(doc.name || '').replace(/\.md$/i, '');
    const primaryNa = getPrimaryNextAction(doc);
    const nextStep = global.BrainViewEngine?.getNextStepInfo?.(doc) || null;
    const role = doc.cardRole || (doc.cardKind === 'task' ? 'T' : 'S');
    const naPrefix = (role === 'R' || role === 'S') ? '📝 보완: ' : '▶ ';
    const headline = (opts.nextAction !== false && primaryNa) ? `${naPrefix}${primaryNa}` : cleanTitle;
    const isNaHead = Boolean(opts.nextAction !== false && primaryNa);
    const nextStepHtml = nextStep
      ? `<div class="sb-next-step-highlight is-step" style="margin-top:3px;">⏭️ 다음 단계: ${esc(nextStep.nextAction ? `${nextStep.nextAction} (${nextStep.title})` : nextStep.title)}</div>`
      : '';
    const metaHtml = renderCardMetaPills(doc, opts, todayStr);
    const hierHtml = renderCardHierarchyHtml(doc, opts);
    let snippetHtml = '';
    if (opts.snippet && doc.summary) {
      const plain = String(doc.summary).replace(/<!--[\s\S]*?-->/g, '').replace(/^#+\s*/gm, '').replace(/\s+/g, ' ').trim().slice(0, 80);
      if (plain) snippetHtml = `<div class="sbm-item-snip">${esc(plain)}</div>`;
    }
    const l1Style = l1Meta?.l1Color
      ? ` style="border-left:4px solid ${esc(l1Meta.l1Color)}; background:color-mix(in srgb, ${esc(l1Meta.l1Color)} 7%, var(--bg-surface, transparent));"`
      : '';
    const moveDayBtnHtml = (moveDayOffset === 0 || moveDayOffset === 1)
      ? `<button type="button" class="sb-move-day-btn" data-m-move-day="${esc(doc.id)}" data-m-move-offset="${moveDayOffset}" data-m-move-memo="${moveIsMemo ? '1' : '0'}" title="${moveDayOffset === 1 ? '내일로 이동' : '오늘로 이동'}">${moveDayOffset === 1 ? '내일→' : '←오늘'}</button>`
      : '';
    return `
      <div class="sbm-item${l1Meta ? ' has-l1-color' : ''}"${l1Style} data-m-doc="${esc(doc.id)}">
        <button type="button" class="sbm-chk${doc.completed ? ' is-done' : ''}" data-m-done="${esc(doc.id)}" title="완료">${doc.completed ? '✓' : ''}</button>
        <div class="sbm-item-body" data-m-open="${esc(doc.id)}">
          <div class="sbm-item-head${isNaHead ? ' is-na' : ''}">${l1Meta?.l1Color ? `<span class="sb-today-l1-dot" style="background:${esc(l1Meta.l1Color)}; margin-right:5px;" title="L1: ${esc(l1Meta.l1Name)}"></span>` : ''}${esc(headline)}</div>
          ${nextStepHtml}
          ${metaHtml ? `<div class="sbm-item-sub">${metaHtml}</div>` : ''}
          ${snippetHtml}
          ${hierHtml}
        </div>
        ${moveDayBtnHtml}
        ${showPromoteToday ? `<button type="button" class="sbm-mini-btn" data-m-today="${esc(doc.id)}" title="오늘 할일로 이동">오늘</button>` : ''}
      </div>
    `;
  }

  function renderOptsPanelHtml(panelKey, opts, items) {
    if (openOptsPanel !== panelKey) return '';
    return `
      <div class="sbm-opts-panel">
        ${items.map((it) => `
          <label class="sbm-opt-chk">
            <input type="checkbox" data-m-opt-group="${esc(panelKey)}" data-m-opt-key="${esc(it.k)}"${opts[it.k] ? ' checked' : ''}>
            <span>${esc(it.lbl)}</span>
          </label>
        `).join('')}
      </div>
    `;
  }

  function getProjectLevel(proj, allMap) {
    let lv = 1;
    let cur = proj;
    const seen = new Set();
    while (cur && cur.parentProjectId && !seen.has(cur.id)) {
      seen.add(cur.id);
      const p = allMap.get(cur.parentProjectId);
      if (!p) break;
      lv++;
      cur = p;
    }
    return lv;
  }

  function buildOrderedProjects(projects) {
    if (global.BrainViewEngine && typeof global.BrainViewEngine.buildOrderedProjects === 'function') {
      return global.BrainViewEngine.buildOrderedProjects(projects);
    }
    const map = new Map(projects.map((p) => [p.id, p]));
    const childrenMap = new Map();
    projects.forEach((p) => {
      const pid = (p.parentProjectId && map.has(p.parentProjectId)) ? p.parentProjectId : '__ROOT__';
      if (!childrenMap.has(pid)) childrenMap.set(pid, []);
      childrenMap.get(pid).push(p);
    });
    const out = [];
    const walk = (pid, depth) => {
      const list = childrenMap.get(pid) || [];
      list.forEach((p) => {
        const kids = childrenMap.get(p.id) || [];
        out.push({ proj: p, depth, childCount: kids.length });
        walk(p.id, depth + 1);
      });
    };
    walk('__ROOT__', 0);
    return { out, map, childrenMap };
  }

  function renderMobileGanttHtml(activeProjects, todayStr) {
    const Store = global.BrainStore;
    if (!activeProjects.length) {
      return `<div class="sbm-empty">표시할 진행 중인 프로젝트가 없습니다.</div>`;
    }
    const { out: orderedAll, map: projMap, childrenMap } = buildOrderedProjects(activeProjects);

    // Filter by specific project (and its descendants) if selected
    let visibleSet = null;
    if (ganttProjFilter && projMap.has(ganttProjFilter)) {
      visibleSet = new Set();
      const collect = (id) => {
        visibleSet.add(id);
        (childrenMap.get(id) || []).forEach((c) => collect(c.id));
      };
      collect(ganttProjFilter);
    }

    const filtered = orderedAll.filter(({ proj, depth }) => {
      if (visibleSet && !visibleSet.has(proj.id)) return false;
      return (depth + 1) <= ganttMaxLevel;
    });

    // Build rows (Project + active tasks)
    const rows = [];
    let minDate = todayStr;
    let maxDate = todayStr;
    const extendRange = (d) => {
      if (!d || !/^\d{4}-\d{2}-\d{2}$/.test(d)) return;
      if (d < minDate) minDate = d;
      if (d > maxDate) maxDate = d;
    };

    const includedTaskIds = new Set();

    filtered.forEach(({ proj, depth }) => {
      const pStart = proj.startDate || todayStr;
      const pEnd = proj.endDate || proj.dueDate || pStart;
      extendRange(pStart);
      extendRange(pEnd);
      const linked = Store.getLinkedDocsForPara ? Store.getLinkedDocsForPara(proj.id) : [];
      const tasks = linked.filter((d) => d && d.type === 'doc' && !d.completed && (d.cardRole === 'T' || d.cardKind === 'task' || d.startDate || d.endDate));
      const firstOpenTask = tasks[0] || null;
      const projNa = firstOpenTask ? (getPrimaryNextAction(firstOpenTask) || String(firstOpenTask.name || '').replace(/\.md$/i, '')) : '';

      rows.push({
        kind: 'project',
        id: proj.id,
        depth,
        name: `${Store.getParaCode(proj)} ${proj.name}`,
        nextAction: projNa,
        taskCount: tasks.length,
        start: pStart,
        end: pEnd,
        progress: Number(proj.progress || 0),
        isMilestone: Boolean(proj.isMilestone)
      });

      tasks.forEach((t) => {
        includedTaskIds.add(t.id);
        const ts = t.startDate || t.endDate || pStart;
        const te = t.endDate || t.startDate || ts;
        extendRange(ts);
        extendRange(te);
        rows.push({
          kind: 'task',
          id: t.id,
          depth: depth + 1,
          name: String(t.name || '').replace(/\.md$/i, ''),
          nextAction: getPrimaryNextAction(t),
          start: ts,
          end: te,
          isMilestone: Boolean(t.isMilestone) || (ts === te && /마일스톤|milestone|발표|마감/i.test(t.name || ''))
        });
      });
    });

    // 프로젝트에 속하지 않은 단독 일정 할일도 전체 보기일 때 함께 표시
    if (!ganttProjFilter) {
      const standaloneTasks = Store.collectAllNodes(Store.state.fileSystem)
        .filter((d) => d && d.type === 'doc' && !d.completed && !includedTaskIds.has(d.id) && (d.startDate || d.endDate) && (d.cardRole === 'T' || d.cardKind === 'task' || d.isSchedule))
        .slice(0, 20);
      standaloneTasks.forEach((t) => {
        const ts = t.startDate || t.endDate;
        const te = t.endDate || t.startDate;
        extendRange(ts);
        extendRange(te);
        rows.push({
          kind: 'task',
          id: t.id,
          depth: 0,
          name: String(t.name || '').replace(/\.md$/i, ''),
          nextAction: getPrimaryNextAction(t),
          start: ts,
          end: te,
          isMilestone: Boolean(t.isMilestone)
        });
      });
    }

    const parseD = (ymd) => {
      const [y, m, d] = ymd.split('-').map(Number);
      return new Date(y, (m || 1) - 1, d || 1);
    };
    const dayMs = 86400000;
    const totalDays = [3, 7, 14, 28, 90].includes(ganttRangeDays) ? ganttRangeDays : 14;
    const startDt = new Date(parseD(todayStr).getTime() - (totalDays <= 7 ? 0 : 2) * dayMs);
    const dayPx = totalDays >= 90 ? 5 : (totalDays >= 28 ? 11 : (totalDays >= 14 ? 18 : (totalDays >= 7 ? 32 : 64)));
    const labelStep = totalDays >= 90 ? 14 : (totalDays >= 28 ? 5 : (totalDays >= 14 ? 2 : 1));
    const timelineW = totalDays * dayPx;

    const days = [];
    for (let i = 0; i < totalDays; i++) {
      const dt = new Date(startDt.getTime() + i * dayMs);
      const ymd = `${dt.getFullYear()}-${String(dt.getMonth() + 1).padStart(2, '0')}-${String(dt.getDate()).padStart(2, '0')}`;
      days.push({ ymd, label: `${dt.getMonth() + 1}/${dt.getDate()}`, isToday: ymd === todayStr, isSun: dt.getDay() === 0 });
    }
    const todayIdx = days.findIndex((d) => d.isToday);

    const calcBar = (s, e) => {
      const sOff = Math.floor((parseD(s) - startDt) / dayMs);
      const eOff = Math.floor((parseD(e) - startDt) / dayMs);
      const left = Math.max(0, sOff) * dayPx;
      const span = Math.max(1, eOff - sOff + 1);
      const width = Math.max(Math.max(14, dayPx), span * dayPx);
      return { left, width };
    };

    return `
      <div class="sbm-gantt-controls">
        <select id="sbm-gantt-proj-sel" class="sbm-select">
          <option value="">전체 항목</option>
          ${orderedAll.map(({ proj, depth }) => `<option value="${esc(proj.id)}"${proj.id === ganttProjFilter ? ' selected' : ''}>${'· '.repeat(depth)}L${depth + 1} ${esc(proj.name)}</option>`).join('')}
        </select>
        <select id="sbm-gantt-lv-sel" class="sbm-select" style="flex:0 0 70px;">
          <option value="1"${ganttMaxLevel === 1 ? ' selected' : ''}>L1</option>
          <option value="2"${ganttMaxLevel === 2 ? ' selected' : ''}>L2</option>
          <option value="3"${ganttMaxLevel === 3 ? ' selected' : ''}>L3</option>
          <option value="99"${ganttMaxLevel >= 99 ? ' selected' : ''}>전체</option>
        </select>
        <select id="sbm-gantt-range-sel" class="sbm-select" style="flex:0 0 74px;">
          <option value="3"${totalDays === 3 ? ' selected' : ''}>3일</option>
          <option value="7"${totalDays === 7 ? ' selected' : ''}>1주</option>
          <option value="14"${totalDays === 14 ? ' selected' : ''}>2주</option>
          <option value="28"${totalDays === 28 ? ' selected' : ''}>4주</option>
          <option value="90"${totalDays === 90 ? ' selected' : ''}>3달</option>
        </select>
      </div>
      <div class="sbm-gantt-scroll">
        <div class="sbm-gantt-inner" style="min-width:${198 + timelineW}px;">
          <div class="sbm-gantt-head">
            <div class="sbm-gantt-sticky-col">프로젝트·할일 / 다음행동</div>
            <div class="sbm-gantt-days" style="width:${timelineW}px;">
              ${days.map((d, i) => `<div class="sbm-gantt-day${d.isToday ? ' is-today' : ''}${d.isSun ? ' is-sun' : ''}" style="width:${dayPx}px;">${i % labelStep === 0 || d.isToday ? esc(d.label) : ''}</div>`).join('')}
            </div>
          </div>
          ${rows.map((r) => {
            const { left, width } = calcBar(r.start, r.end);
            const barLabel = r.nextAction ? `▶ ${r.nextAction}` : r.name;
            return `
              <div class="sbm-gantt-row is-${r.kind}" data-m-gantt-kind="${r.kind}" data-m-gantt-id="${esc(r.id)}">
                <div class="sbm-gantt-sticky-col" style="padding-left:${6 + r.depth * 10}px;">
                  ${r.kind === 'project'
                    ? `
                      <div class="sbm-gantt-name">🚀 ${esc(r.name)} <span class="sbm-gantt-cnt">(${r.taskCount || 0})</span></div>
                      ${r.nextAction ? `<div class="sbm-gantt-na">▶ ${esc(r.nextAction)}</div>` : `<div class="sbm-gantt-sub">다음행동 없음</div>`}
                    `
                    : `
                      ${r.nextAction
                        ? `<div class="sbm-gantt-na is-primary">▶ ${esc(r.nextAction)}</div><div class="sbm-gantt-sub">🎯 ${esc(r.name)}</div>`
                        : `<div class="sbm-gantt-name">☑️ ${esc(r.name)}</div>`}
                    `}
                </div>
                <div class="sbm-gantt-track" style="width:${timelineW}px;">
                  ${todayIdx >= 0 ? `<div class="sbm-gantt-today-line" style="left:${todayIdx * dayPx + dayPx / 2}px;"></div>` : ''}
                  ${r.isMilestone
                    ? `<div class="sbm-gantt-diamond" style="left:${left + 4}px;" title="${esc(r.name)} (${esc(r.end)})">◆</div>`
                    : `<div class="sbm-gantt-bar is-${r.kind}" style="left:${left}px;width:${width}px;"><span>${esc(barLabel)}</span></div>`}
                </div>
              </div>
            `;
          }).join('')}
        </div>
      </div>
    `;
  }

  function renderReaderOverlayHtml() {
    if (!readerState) return '';
    const isWiki = readerState.kind === 'wiki';
    const isLocal = readerState.kind === 'local-md';
    const mode = readerState.mode || 'view'; // 'view' | 'split' | 'edit'
    const toolbarHtml = `
      <div class="sbm-md-toolbar">
        <button type="button" class="sbm-tb-btn" data-m-fmt="h1">H1</button>
        <button type="button" class="sbm-tb-btn" data-m-fmt="h2">H2</button>
        <button type="button" class="sbm-tb-btn" data-m-fmt="bold"><strong>B</strong></button>
        <button type="button" class="sbm-tb-btn" data-m-fmt="chk">☑️</button>
        <button type="button" class="sbm-tb-btn" data-m-fmt="ul">• 목록</button>
        <button type="button" class="sbm-tb-btn" data-m-fmt="tbl">표</button>
        <button type="button" class="sbm-tb-btn" data-m-fmt="wiki">[[위키]]</button>
      </div>
    `;
    const readerDoc = (readerState.kind === 'md' && readerState.id && global.BrainStore?.findNodeAndParent)
      ? global.BrainStore.findNodeAndParent(readerState.id)?.node
      : null;
    const readerSavedLocs = (readerDoc && global.BrainStore?.getSavedLocations)
      ? global.BrainStore.getSavedLocations().filter((p) => p.id !== readerDoc.id)
      : [];
    const readerLocBarHtml = readerDoc ? `
      <div class="sbm-reader-loc-bar">
        <div class="sbm-reader-loc-row">
          <span class="sbm-reader-loc-ico">📍</span>
          <input type="text" id="sbm-reader-location" class="sbm-reader-loc-inp" value="${esc(readerDoc.location || '')}" placeholder="위치/장소 입력 (! 입력 시 저장장소 선택)">
          <button type="button" class="sbm-mini-btn" id="sbm-reader-loc-save">저장</button>
        </div>
        ${readerSavedLocs.length > 0 ? `
          <div class="sbm-reader-loc-chips">
            ${readerSavedLocs.slice(0, 10).map((p) => `<button type="button" class="sbm-loc-chip" data-m-rloc-pick="${esc(p.name)}" title="${esc(p.address)}">📍 ${esc(p.name)}</button>`).join('')}
          </div>
        ` : ''}
      </div>
    ` : '';

    return `
      <div class="sbm-reader-overlay" id="sbm-reader-overlay">
        <header class="sbm-reader-bar">
          <button type="button" class="sbm-top-btn" id="sbm-reader-back">${(readerState.history && readerState.history.length) ? '← 이전' : '✕ 닫기'}</button>
          <div class="sbm-reader-title">${isWiki ? esc(readerState.icon || '📘') + ' ' : '📄 '}${esc(readerState.title)}</div>
          <div class="sbm-reader-acts">
            ${!isLocal ? `
              <button type="button" class="sbm-top-btn${mode === 'view' ? ' active' : ''}" data-m-rmode="view" title="읽기 모드">📖</button>
              <button type="button" class="sbm-top-btn${mode === 'split' ? ' active' : ''}" data-m-rmode="split" title="실시간 프리뷰 편집">🌓 프리뷰</button>
              <button type="button" class="sbm-top-btn${mode === 'edit' ? ' active' : ''}" data-m-rmode="edit" title="전체 편집">✏️</button>
            ` : ''}
            ${readerState.kind === 'md' ? `<button type="button" class="sbm-top-btn" id="sbm-reader-props" title="카드 속성">⚙️</button>` : ''}
            ${isLocal ? `<button type="button" class="sbm-top-btn active" id="sbm-reader-import">💾 저장</button>` : ''}
          </div>
        </header>
        ${readerLocBarHtml}
        <div class="sbm-reader-body${mode === 'split' ? ' is-split' : ''}">
          ${mode === 'split'
            ? `
              <div class="sbm-split-preview sbm-md-render" id="sbm-reader-live-preview">${renderSimpleMarkdown(readerState.content)}</div>
              ${toolbarHtml}
              <textarea id="sbm-reader-editor" class="sbm-split-ta" placeholder="마크다운을 입력하면 위 프리뷰에 실시간 반영됩니다...">${esc(readerState.content)}</textarea>
              <div class="sbm-reader-edit-foot">
                <button type="button" class="sbm-btn is-primary" id="sbm-reader-save">💾 변경사항 저장</button>
              </div>
            `
            : mode === 'edit'
              ? `
                ${toolbarHtml}
                <textarea id="sbm-reader-editor" class="sbm-reader-textarea">${esc(readerState.content)}</textarea>
                <div class="sbm-reader-edit-foot">
                  <button type="button" class="sbm-btn is-primary" id="sbm-reader-save">💾 변경사항 저장</button>
                </div>
              `
              : `<div class="sbm-md-render" id="sbm-reader-render">${renderSimpleMarkdown(readerState.content)}</div>`
          }
        </div>
      </div>
    `;
  }

  function renderMobileShell(opts = {}) {
    const shell = ensureShellElement();
    const Store = global.BrainStore;
    if (!Store || !Store.state?.fileSystem) return;
    Store.recalcAllProjectProgress?.();
    const prevMainScrollTop = opts?.resetScroll ? 0 : (shell.querySelector('.sbm-main')?.scrollTop || 0);
    const prevWinScrollY = opts?.resetScroll ? 0 : (window.scrollY || 0);

    const layout = loadMobileLayout();
    const visibleMods = layout.filter((m) => m.visible);
    const todayStr = getTodayYMD();

    const top3Opts = loadJsonOpts(TOP3_OPTS_KEY, DEFAULT_TOP3_OPTS);
    const todayOpts = loadJsonOpts(TODAY_TASK_OPTS_KEY, DEFAULT_TODAY_TASK_OPTS);
    const inboxOpts = loadJsonOpts(INBOX_OPTS_KEY, DEFAULT_INBOX_OPTS);
    const projOpts = loadJsonOpts(PROJ_OPTS_KEY, DEFAULT_PROJ_OPTS);
    const collapsedProjs = loadCollapsedProjSet();

    const allDocs = Store.collectAllNodes(Store.state.fileSystem).filter((n) => n && n.type === 'doc');
    const filterOutParentsWithChild = (list) => {
      const idSet = new Set(list.map((d) => d?.id).filter(Boolean));
      const docMap = new Map(list.filter(Boolean).map((d) => [d.id, d]));
      const parents = new Set();
      list.forEach((d) => { if (d?.parentCardId && idSet.has(d.parentCardId)) parents.add(d.parentCardId); });
      const leaves = list.filter((d) => d && !parents.has(d.id));
      const leafMap = new Map(leaves.map((d) => [d.id, d]));
      // 병렬(순서 미지정) 하위 2개 이상은 모두 표시, 직렬(prevStepId)은 미완료 선행 단계만 우선 표시
      return leaves.filter((d) => {
        const prevId = d.prevStepId || '';
        if (!prevId) return true;
        const prev = leafMap.get(prevId) || docMap.get(prevId);
        return !(prev && !prev.completed);
      });
    };
    const Engine = global.BrainViewEngine;
    const coreDocs = Engine?.getCoreDocs
      ? Engine.getCoreDocs(allDocs, todayStr)
      : filterOutParentsWithChild(
          allDocs.filter((d) => Boolean(d.isTodayCore) && !d.completed && (Store.isCardDateArrived ? Store.isCardDateArrived(d, todayStr) : true))
        ).slice(0, 3);
    const todayDocs = Engine?.getTodayDocs
      ? Engine.getTodayDocs(allDocs, todayStr)
      : filterOutParentsWithChild(allDocs.filter((d) => {
          if (d.completed || !isInboxDocAllowed(d)) return false;
          const s = d.startDate || '';
          const e = d.endDate || '';
          if (s && e) return todayStr >= s && todayStr <= e;
          return s === todayStr || e === todayStr;
        }));
    const routineDocs = Engine?.getRoutineDocs ? Engine.getRoutineDocs(allDocs) : [];
    const weekDays = Engine?.getCurrentWeekDays ? Engine.getCurrentWeekDays(todayStr) : [];
    const inboxDocs = Store.getUnassignedNodes().filter((n) => (Engine?.isInboxAllowedDoc ? Engine.isInboxAllowedDoc(n) : isInboxDocAllowed(n)));
    const sharedBuckets = Engine?.getInboxPeriodBuckets ? Engine.getInboxPeriodBuckets(allDocs, todayStr) : null;
    const todayAddedDocs = sharedBuckets ? sharedBuckets.todayAddedDocs : [];
    const activeProjects = Store.getParaEntities('project', { onlyActive: true });
    const missingPlanDocs = sharedBuckets ? sharedBuckets.missingPlanDocs : [];
    const { out: orderedProjects, map: projMap } = buildOrderedProjects(activeProjects);

    const allWikiPages = global.BrainWiki ? global.BrainWiki.getAllPages() : [];
    const wikiQ = wikiSearchQuery.trim().toLowerCase();
    const filteredWiki = wikiQ
      ? allWikiPages.filter((p) => String(p.title || '').toLowerCase().includes(wikiQ) || String(p.content || p.summary || '').toLowerCase().includes(wikiQ))
      : allWikiPages;

    const mdQ = mdSearchQuery.trim().toLowerCase();
    const allMdDocs = allDocs
      .filter((d) => /\.md$/i.test(d.name || '') || d.cardKind === 'note' || d.cardKind === 'doc')
      .sort((a, b) => (b.updatedAt || b.createdAt || 0) - (a.updatedAt || a.createdAt || 0));
    const filteredMd = mdQ
      ? allMdDocs.filter((d) => String(d.name || '').toLowerCase().includes(mdQ) || String(d.summary || '').toLowerCase().includes(mdQ))
      : allMdDocs;

    const modsToRender = activeTab === 'all'
      ? visibleMods
      : layout.filter((m) => m.id === activeTab);

    const renderModuleCard = (mod) => {
      if (mod.id === 'focus-now') {
        const dayInfo = getMobRemainingDayInfo(new Date());
        const todayMsLocal = (() => {
          const m = String(todayStr).match(/^(\d{4})-(\d{2})-(\d{2})$/);
          return m ? new Date(Number(m[1]), Number(m[2]) - 1, Number(m[3])).getTime() : new Date().setHours(0, 0, 0, 0);
        })();
        const DAY_MS_M = 86400000;
        const parseHmMin = (hm) => {
          const m = String(hm || '').match(/^(\d{1,2}):(\d{2})$/);
          return m ? Number(m[1]) * 60 + Number(m[2]) : null;
        };
        const seenOpen = new Set();
        const openPool = [];
        [...coreDocs.filter((d) => d && !d.completed), ...todayDocs.filter((d) => d && !d.completed)].forEach((d) => {
          if (!d || seenOpen.has(d.id)) return;
          seenOpen.add(d.id);
          openPool.push(d);
        });
        openPool.sort((a, b) => {
          const da = mobFocusDeferredOrder.indexOf(a.id);
          const db = mobFocusDeferredOrder.indexOf(b.id);
          if (da === -1 && db === -1) return 0;
          if (da === -1) return -1;
          if (db === -1) return 1;
          return da - db;
        });
        const todayDoneDocs = allDocs.filter((d) => {
          if (!d || !d.completed) return false;
          const compTs = Number(d.completedAt || 0);
          if (compTs > 0) {
            const cd = new Date(compTs);
            const cYmd = `${cd.getFullYear()}-${String(cd.getMonth() + 1).padStart(2, '0')}-${String(cd.getDate()).padStart(2, '0')}`;
            if (cYmd === todayStr) return true;
          }
          return d.coreAssignedDate === todayStr || d.endDate === todayStr;
        });

        const focusThree = openPool.slice(0, 3);
        const heroDoc = focusThree[0] || null;
        const nextTwo = focusThree.slice(1, 3);
        const restOpen = openPool.slice(3);
        const ringTotal = Math.max(focusThree.length + todayDoneDocs.length, Math.min(3, openPool.length + todayDoneDocs.length));
        const ringDone = todayDoneDocs.length;

        const getProjInfo = (doc) => {
          const rels = Store.getRelationsForNode(doc.id);
          const p = (rels.projects || []).find((x) => x.node?.type === 'para-entity')?.node;
          return p ? { name: p.name, color: p.color || '#4f46e5' } : null;
        };
        const getFirstStep = (doc) => {
          const na = getPrimaryNextAction(doc);
          if (na) return na;
          const line = String(doc?.summary || '')
            .replace(/<!--[\s\S]*?-->/g, '')
            .replace(/^#+\s*[^\n]*\n?/, '')
            .split('\n')
            .map((l) => l.replace(/^[-*>\s\[\]xX]+/, '').trim())
            .find((l) => l.length >= 2);
          return line ? line.slice(0, 48) : '문서 열고 5분만 시작하기';
        };
        const getFriendlyDue = (doc) => {
          const due = doc?.endDate || '';
          const m = String(due).match(/^(\d{4})-(\d{2})-(\d{2})$/);
          if (!m) return '';
          const diff = Math.round((new Date(Number(m[1]), Number(m[2]) - 1, Number(m[3])).getTime() - todayMsLocal) / DAY_MS_M);
          return formatMobFriendlyDday(diff);
        };

        let heroHtml = '';
        if (heroDoc) {
          const hTitle = String(heroDoc.name || '').replace(/\.md$/i, '');
          const hProj = getProjInfo(heroDoc);
          const hMins = Math.max(5, Number(heroDoc.estimatedMinutes || 30));
          const hFirst = getFirstStep(heroDoc);
          const hDue = getFriendlyDue(heroDoc);
          const isRunning = mobFocusTimerDocId === heroDoc.id && mobFocusTimerEndMs > Date.now();
          const remSec = isRunning ? Math.max(0, Math.ceil((mobFocusTimerEndMs - Date.now()) / 1000)) : 0;
          const timerTxt = isRunning
            ? `⏸ ${String(Math.floor(remSec / 60)).padStart(2, '0')}:${String(remSec % 60).padStart(2, '0')}`
            : `▶ ${hMins}분 시작`;
          heroHtml = `
            <div class="sb-fn-hero" data-mfn-hero-id="${esc(heroDoc.id)}" data-m-doc="${esc(heroDoc.id)}">
              <div class="sb-fn-hero-eyebrow">▶ 지금 할 일 1개</div>
              <div class="sb-fn-hero-title" data-mfn-open="${esc(heroDoc.id)}">${esc(hTitle)}</div>
              <div class="sb-fn-hero-meta">
                ${hProj ? `<span class="sb-fn-chip is-proj"><span class="sb-fn-dot" style="background:${esc(hProj.color)};"></span>${esc(hProj.name)}</span>` : ''}
                <span class="sb-fn-chip is-time">⏱ ${hMins}분</span>
                ${hDue ? `<span class="sb-fn-chip is-due">📅 ${esc(hDue)}</span>` : ''}
                <span class="sb-fn-chip is-step">첫 단계: ${esc(hFirst)}</span>
              </div>
              <div class="sb-fn-hero-actions">
                <button type="button" class="sb-fn-btn-start${isRunning ? ' is-running' : ''}" id="sbm-fn-start-btn" data-mfn-start="${esc(heroDoc.id)}" data-mfn-mins="${hMins}">${timerTxt}</button>
                <button type="button" class="sb-fn-btn-done" data-mfn-done="${esc(heroDoc.id)}">✓ 완료</button>
                <button type="button" class="sb-fn-btn-defer" data-mfn-defer="${esc(heroDoc.id)}">다음으로</button>
                <button type="button" class="sb-fn-btn-defer" data-mfn-tomorrow="${esc(heroDoc.id)}">📅 내일로</button>
              </div>
            </div>
          `;
        } else {
          heroHtml = `
            <div class="sb-fn-hero is-empty">
              <div class="sb-fn-hero-eyebrow">🎉 오늘 할 일 완료</div>
              <div class="sb-fn-hero-title">남아 있는 핵심 할 일이 없습니다</div>
            </div>
          `;
        }

        const nextTwoHtml = nextTwo.length > 0 ? `
          <div class="sb-fn-next-sec">
            <div class="sb-fn-sec-lbl">다음 ${nextTwo.length}개</div>
            <div class="sb-fn-next-list">
              ${nextTwo.map((d, idx) => {
                const t = String(d.name || '').replace(/\.md$/i, '');
                const p = getProjInfo(d);
                const mins = Math.max(5, Number(d.estimatedMinutes || 30));
                const due = getFriendlyDue(d);
                const dotCol = idx === 0 ? '#f59e0b' : '#10b981';
                return `
                  <div class="sb-fn-next-row" data-mfn-promote="${esc(d.id)}" data-m-doc="${esc(d.id)}">
                    <span class="sb-fn-dot" style="background:${dotCol};"></span>
                    <span class="sb-fn-next-title">${esc(t)}</span>
                    <span class="sb-fn-next-meta">⏱ ${mins}분${p ? ` · ${esc(p.name)}` : ''}${due ? ` · ${esc(due)}` : ''}</span>
                  </div>
                `;
              }).join('')}
            </div>
          </div>
        ` : '';

        const tlStartMin = 0;
        const tlEndMin = 24 * 60;
        const toTlPct = (m) => Math.max(0, Math.min(100, ((m - tlStartMin) / (tlEndMin - tlStartMin)) * 100));
        const nowPct = toTlPct(dayInfo.nowMin);

        const buildMobTlSegments = (entries) => {
          const segs = [];
          let hasAbove = false;
          let hasRow2 = false;
          let lastAbovePct = -999;
          let useRow2 = false;
          entries.sort((a, b) => a.lp - b.lp);
          entries.forEach((it) => {
            const isNarrow = it.wp < 14 || (it.label.length * 1.3 > it.wp);
            const insideTxt = isNarrow ? '' : esc(it.label);
            segs.push(`<div class="sb-fn-tl-seg ${it.cls}" data-mfn-open="${esc(it.id)}" style="left:${it.lp.toFixed(2)}%; width:${Math.max(2, it.wp).toFixed(2)}%;" title="${esc(it.tooltip)}">${insideTxt}</div>`);
            if (isNarrow) {
              hasAbove = true;
              if (it.lp - lastAbovePct < 20) {
                useRow2 = !useRow2;
              } else {
                useRow2 = false;
              }
              if (useRow2) hasRow2 = true;
              lastAbovePct = it.lp;
              const alignRight = it.lp > 76 ? ' is-align-right' : '';
              segs.push(`<div class="sb-fn-tl-above-lbl ${it.cls}${useRow2 ? ' is-row2' : ''}${alignRight}" data-mfn-open="${esc(it.id)}" style="left:${it.lp.toFixed(2)}%;" title="${esc(it.tooltip)}">${esc(it.label)}</div>`);
            }
          });
          return { html: segs.join(''), hasAbove, hasRow2 };
        };

        const todayEntries = [];
        todayDoneDocs.forEach((d) => {
          const sm = parseHmMin(d.startTime || d.coreTime);
          const em = parseHmMin(d.endTime);
          const dName = String(d.name || '').replace(/\.md$/i, '');
          if (sm !== null) {
            const eVal = em !== null && em > sm ? em : Math.min(tlEndMin, sm + Math.max(20, Number(d.estimatedMinutes || 30)));
            const lp = toTlPct(sm);
            const wp = Math.max(2, toTlPct(eVal) - lp);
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
            const wp = Math.max(2.2, toTlPct(eVal) - lp);
            const dName = String(d.name || '').replace(/\.md$/i, '');
            todayEntries.push({ id: d.id, lp, wp, cls: 'is-now', label: dName, tooltip: `${d.startTime || d.coreTime} ${dName}` });
          }
        });
        if (heroDoc && !shownTodayIds.has(heroDoc.id)) {
          const dur = Math.max(25, Number(heroDoc.estimatedMinutes || 30));
          const sVal = Math.max(tlStartMin, Math.min(tlEndMin - dur, dayInfo.nowMin + 5));
          const eVal = Math.min(tlEndMin, sVal + dur);
          const lp = toTlPct(sVal);
          const wp = Math.max(2.4, toTlPct(eVal) - lp);
          const hName = String(heroDoc.name || '').replace(/\.md$/i, '');
          todayEntries.push({ id: heroDoc.id, lp, wp, cls: 'is-now', label: hName, tooltip: `지금 할 일: ${hName}` });
        }
        const todayTl = buildMobTlSegments(todayEntries);

        const tmrDateObj = new Date(todayMsLocal + DAY_MS_M);
        const daysKoTmr = ['일', '월', '화', '수', '목', '금', '토'];
        const tmrDateLbl = `${tmrDateObj.getMonth() + 1}월 ${tmrDateObj.getDate()}일 ${daysKoTmr[tmrDateObj.getDay()]}요일`;
        const tmrDocs = (sharedBuckets?.tomorrowDocs || []).filter((d) => d && !d.completed);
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
          const wp = Math.max(2.4, toTlPct(eVal) - lp);
          const tmPrefix = sm !== null ? `${d.startTime || d.coreTime} ` : '';
          tmrEntries.push({ id: d.id, lp, wp, cls: 'is-tmr', label: dName, tooltip: `${tmPrefix}${dName}` });
        });
        const tmrTl = buildMobTlSegments(tmrEntries);
        const tmrChipsHtml = tmrDocs.length > 0
          ? `<div class="sb-fn-tmr-chips">${tmrDocs.slice(0, 8).map((d) => {
              const dName = String(d.name || '').replace(/\.md$/i, '');
              const tm = String(d.startTime || d.coreTime || '').trim();
              return `<button type="button" class="sb-fn-tmr-chip" data-mfn-open="${esc(d.id)}">${tm ? `<span class="sb-fn-tmr-chip-time">🕒 ${esc(tm)}</span>` : '<span>📌</span>'}<span>${esc(dName)}</span></button>`;
            }).join('')}</div>`
          : `<div class="sbm-empty" style="padding:6px 0; text-align:left; font-size:0.75rem;">내일 예정된 할 일이 아직 없습니다.</div>`;

        const restHtml = mobFocusRestExpanded && restOpen.length > 0 ? `
          <div class="sb-fn-rest-list">
            ${restOpen.map((d) => `
              <div class="sb-fn-next-row" data-mfn-promote="${esc(d.id)}" data-m-doc="${esc(d.id)}">
                <span class="sb-fn-dot" style="background:#94a3b8;"></span>
                <span class="sb-fn-next-title">${esc(String(d.name || '').replace(/\.md$/i, ''))}</span>
                ${getFriendlyDue(d) ? `<span class="sb-fn-next-meta">${esc(getFriendlyDue(d))}</span>` : ''}
              </div>
            `).join('')}
          </div>
        ` : '';

        return `
          <section class="sbm-card sb-fn-card" data-m-mod="focus-now">
            <div class="sb-fn-head">
              <div>
                <h2 class="sb-fn-title" style="font-size:1.05rem;">오늘의 핵심 3가지</h2>
                <div class="sb-fn-sub">${esc(dayInfo.dateLabel)} · ${esc(dayInfo.timeLabel)}<br><strong>${esc(dayInfo.remainLabel)}</strong></div>
              </div>
              ${buildMobDonutRingSvg(ringDone, ringTotal, { size: 60, stroke: 6 })}
            </div>
            ${heroHtml}
            ${nextTwoHtml}
            <div class="sb-fn-timeline">
              <div class="sb-fn-tl-head">
                <span><strong>오늘 타임라인</strong> · <span class="sb-fn-tl-now-txt">지금 ${esc(dayInfo.timeLabel)}</span></span>
                <span class="sb-fn-tl-rem">${esc(dayInfo.remainLabel)}</span>
              </div>
              <div class="sb-fn-tl-bar${todayTl.hasAbove ? ' has-above-lbls' : ''}${todayTl.hasRow2 ? ' has-above-row2' : ''}">
                ${todayTl.html}
                <div class="sb-fn-tl-now-line" style="left:${nowPct.toFixed(2)}%;"></div>
              </div>
              <div class="sb-fn-tl-ticks"><span>00</span><span>04</span><span>08</span><span>12</span><span>16</span><span>20</span><span>24</span></div>
            </div>
            <div class="sb-fn-timeline is-tomorrow">
              <div class="sb-fn-tl-head">
                <span><strong>내일 타임라인</strong> · ${esc(tmrDateLbl)}</span>
                <span class="sbm-cnt">${tmrDocs.length}건</span>
              </div>
              <div class="sb-fn-tl-bar${tmrTl.hasAbove ? ' has-above-lbls' : ''}${tmrTl.hasRow2 ? ' has-above-row2' : ''}">
                ${tmrTl.html}
              </div>
              <div class="sb-fn-tl-ticks"><span>00</span><span>04</span><span>08</span><span>12</span><span>16</span><span>20</span><span>24</span></div>
              ${tmrChipsHtml}
            </div>
            ${restOpen.length > 0 ? `
              <div class="sb-fn-foot">
                <button type="button" class="sb-fn-foot-link" id="sbm-fn-toggle-rest">${mobFocusRestExpanded ? '▾' : '▸'} 나머지 할 일 ${restOpen.length}개 보기</button>
              </div>
              ${restHtml}
            ` : ''}
          </section>
        `;
      }
      if (mod.id === 'quickmemo') {
        return `
          <section class="sbm-card" data-m-mod="quickmemo">
            <div class="sbm-card-head">
              <span>📝 빠른 메모</span>
              ${quickMemoToast ? `<span class="sbm-toast-pill">${esc(quickMemoToast)}</span>` : ''}
            </div>
            <textarea id="sbm-qm-text" class="sbm-textarea sbm-textarea-lg" rows="5" placeholder="떠오른 생각·할일·장소를 편하게 적으세요... (@프로젝트, ![장소] 자동완성)"></textarea>
            <div class="sbm-qm-loc-row">
              <span class="sbm-reader-loc-ico">📍</span>
              <input type="text" id="sbm-qm-loc" class="sbm-reader-loc-inp" placeholder="위치/장소 (선택 · ! 입력 시 저장장소 선택)">
            </div>
            <div class="sbm-qm-acts sbm-qm-acts-4">
              <button type="button" class="sbm-btn" id="sbm-qm-inbox">📥 수신함</button>
              <button type="button" class="sbm-btn is-primary" id="sbm-qm-today">📌 오늘할일</button>
              <button type="button" class="sbm-btn is-res" id="sbm-qm-res">📝 메모</button>
              <button type="button" class="sbm-btn is-loc" id="sbm-qm-place">📍 장소</button>
            </div>
          </section>
        `;
      }
      if (mod.id === 'top3') {
        const SupaM = global.BrainSupabaseDailyCards;
        const ExtM = global.BrainExternalAppSync;
        const focusedExt = ExtM?.getFocusedAppGroups
          ? ExtM.getFocusedAppGroups(SupaM?.getCardsForDate ? SupaM.getCardsForDate(todayStr) : [])
          : [];
        const extFocusHtml = focusedExt.map((g) => {
          const meta = g.meta || {};
          const summaryTxt = g.summaryLabel || `${g.doneCount}/${g.totalCount} · ${ExtM?.formatDurationKo ? ExtM.formatDurationKo(g.totalDurationMinutes || 0) : '0분'}`;
          return `
            <div class="sb-top3-ext-focus-card" role="button" tabindex="0" data-m-focus-ext-app="${esc(g.appId)}" style="--ext-color:${esc(meta.colorHex || '#0D9488')}; --ext-tint:${esc(meta.tintRgba || 'rgba(13,148,136,0.08)')}; --ext-border:${esc(meta.borderRgba || 'rgba(13,148,136,0.35)')};">
              <div class="sb-top3-ext-left">
                <span class="sb-ext-app-dot" style="background:${esc(meta.colorHex || '#0D9488')};"></span>
                <span>${esc(meta.icon || '⚡')}</span>
                <span class="sb-top3-ext-label">${esc(meta.displayName || g.appId)} · ${esc(summaryTxt)}</span>
              </div>
              <span class="sb-top3-ext-jump">이동 →</span>
            </div>
          `;
        }).join('');
        return `
          <section class="sbm-card" data-m-mod="top3">
            <div class="sbm-card-head">
              <span>⭐ 오늘의 핵심 3가지</span>
              <div class="sbm-head-right">
                <span class="sbm-cnt">${coreDocs.length}/3</span>
                <button type="button" class="sbm-mini-btn${openOptsPanel === 'top3' ? ' active' : ''}" data-m-toggle-opts="top3">⚙️ 속성</button>
              </div>
            </div>
            ${renderOptsPanelHtml('top3', top3Opts, [
              { k: 'taskTitle', lbl: '할일제목' }, { k: 'nextAction', lbl: '다음행동' },
              { k: 'parentCard', lbl: '상위카드' }, { k: 'subCards', lbl: '하위카드' },
              { k: 'project', lbl: '프로젝트' }, { k: 'energy', lbl: '에너지' },
              { k: 'urgent', lbl: '긴급' }, { k: 'time', lbl: '예상시간' }, { k: 'period', lbl: '기간' }
            ])}
            <div class="sbm-list">
              ${extFocusHtml}
              ${coreDocs.length ? coreDocs.map((d) => renderCardListItem(d, top3Opts, todayStr)).join('') : (!extFocusHtml ? `<div class="sbm-empty">오늘의 핵심이 비어 있습니다.</div>` : '')}
            </div>
            <form class="sbm-add-row" id="sbm-core-add-form">
              <input type="text" id="sbm-core-add-inp" placeholder="핵심 할일 바로 추가...">
              <button type="submit" class="sbm-btn is-primary">추가</button>
            </form>
          </section>
        `;
      }
      if (mod.id === 'today') {
        const tomorrowStr = shiftMobYmd(todayStr, 1);
        const dayTaskList = mobTodayDayOffset === 1 ? (sharedBuckets?.tomorrowDocs || []) : todayDocs;
        const moveTaskToOffset = mobTodayDayOffset === 1 ? 0 : 1;
        const todayProjFilterSet = loadTodayProjFilterSet();
        const filteredTodayDocs = filterMobileTodayDocs(dayTaskList, todayProjFilterSet);
        const isGroupMode = loadTodayProjGroupMode();
        const collapsedGroups = loadTodayProjGroupCollapsedSet();
        const sortedPack = Engine?.sortTodayDocsByL1
          ? Engine.sortTodayDocsByL1(filteredTodayDocs, activeProjects)
          : { sortedDocs: filteredTodayDocs, l1MetaByDocId: new Map() };
        const sortedTodayDocs = sortedPack.sortedDocs || filteredTodayDocs;
        const l1MetaByDocId = sortedPack.l1MetaByDocId || new Map();

        const Supa = global.BrainSupabaseDailyCards;
        const Ext = global.BrainExternalAppSync;
        const mobSupaCards = (Supa?.getCardsForDate) ? Supa.getCardsForDate(todayStr) : [];
        const mobSecCol = Ext?.getTodaySectionCollapseState ? Ext.getTodaySectionCollapseState() : { todayTasks: false, externalApps: false, quickMemo: false };
        const mobAllCol = Boolean(mobSecCol.todayTasks && mobSecCol.externalApps && mobSecCol.quickMemo);
        const mobExtSet = Ext?.getSettings ? Ext.getSettings() : { externalViewMode: 'group_by_app' };
        const mobViewMode = mobExtSet.externalViewMode === 'timeline' ? 'timeline' : 'group_by_app';
        const mobGcal = Ext?.getGcalSyncSummary ? Ext.getGcalSyncSummary() : { enabled: false, status: 'off' };

        const renderMobOneSupaCard = (card, meta) => {
          const isDone = card.status === 'done' || card.completed;
          const subtitle = Supa?.getPayloadSubtitle ? Supa.getPayloadSubtitle(card) : '';
          const hasLink = Supa?.isSafeDeepLink ? Supa.isSafeDeepLink(card.deep_link) : false;
          const syncEntry = Ext?.getSyncEntry ? Ext.getSyncEntry(card.id) : null;
          const hasMd = Boolean(syncEntry?.mdCardId && global.BrainStore?.findNodeAndParent?.(syncEntry.mdCardId)?.node);
          const styleAttr = `style="--ext-color:${esc(meta.colorHex)}; --ext-tint:${esc(meta.tintRgba)}; --ext-border:${esc(meta.borderRgba)};"`;
          return `
            <div class="sbm-item is-external-card${isDone ? ' is-done' : ''}" ${styleAttr} data-m-supa-id="${esc(card.id)}">
              <button type="button" class="sbm-chk${isDone ? ' is-checked' : ''}" data-m-supa-act="toggle" aria-label="외부 카드 완료 토글">${isDone ? '✓' : ''}</button>
              <div class="sbm-item-body" data-m-supa-act="open">
                <div class="sbm-item-title-row">
                  <span class="sb-ext-source-badge" style="color:${esc(meta.colorHex)}; background:${esc(meta.tintStrongRgba)}; border-color:${esc(meta.borderRgba)};">${esc(meta.icon)} ${esc(meta.displayName)}</span>
                  ${card.category ? `<span class="sb-ext-cat-badge">${esc(card.category)}</span>` : ''}
                  <span class="sbm-item-title${isDone ? ' is-done-strike' : ''}">${esc(card.title)}</span>
                  ${hasMd ? `<span class="sb-ext-md-pill">MD</span>` : ''}
                </div>
                ${subtitle ? `<div class="sbm-item-sub">${esc(subtitle)}</div>` : ''}
              </div>
              ${hasLink ? `<button type="button" class="sb-ext-deeplink-btn" style="color:${esc(meta.colorHex)}; border-color:${esc(meta.borderRgba)};" data-m-supa-act="deeplink" title="원본 앱 열기">↗</button>` : ''}
            </div>
          `;
        };

        const mobExtGroups = Ext?.groupCardsByApp ? Ext.groupCardsByApp(mobSupaCards) : [];
        let mobExtBodyHtml = '';
        if (!mobSupaCards.length) {
          mobExtBodyHtml = `<div class="sbm-empty">오늘 연동된 외부 앱 카드가 없습니다.</div>`;
        } else if (mobViewMode === 'timeline') {
          const sortedExt = Ext?.sortCardsForTimeline ? Ext.sortCardsForTimeline(mobSupaCards) : mobSupaCards;
          mobExtBodyHtml = sortedExt.map((c) => renderMobOneSupaCard(c, Ext.getAppMeta(c.source_app, c))).join('');
        } else {
          mobExtBodyHtml = mobExtGroups.map((g) => {
            const meta = g.meta;
            const isCol = Boolean(meta.collapsed);
            const isFocused = Boolean(g.isFocus || meta.isFocus);
            const summaryTxt = g.summaryLabel || `${g.doneCount}/${g.totalCount} · ${Ext?.formatDurationKo ? Ext.formatDurationKo(g.totalDurationMinutes || 0) : '0분'}`;
            return `
              <div class="sb-ext-app-group${isCol ? ' is-collapsed' : ''}${isFocused ? ' is-focus-group' : ''}" data-m-ext-group="${esc(g.appId)}" style="--ext-color:${esc(meta.colorHex)}; --ext-tint:${esc(meta.tintRgba)}; --ext-border:${esc(meta.borderRgba)};">
                <div class="sb-ext-group-head" data-m-ext-group-toggle="${esc(g.appId)}">
                  <span class="sb-ext-group-left">
                    <span class="sb-ext-app-dot" style="background:${esc(meta.colorHex)};"></span>
                    <span>${esc(meta.icon)}</span>
                    <span class="sb-ext-group-name">${esc(meta.displayName)}</span>
                    <span class="sb-ext-group-cnt" style="color:${esc(meta.colorHex)}; background:${esc(meta.tintStrongRgba)};">${esc(summaryTxt)}</span>
                  </span>
                  <span class="sb-ext-group-right">
                    <button type="button" class="sb-ext-focus-btn${isFocused ? ' is-active' : ''}" data-m-ext-group-focus="${esc(g.appId)}" title="${isFocused ? '중점업무 해제' : '중점업무 지정'}">${isFocused ? '⭐' : '☆'}</button>
                    <span class="sb-ext-group-chev">${isCol ? '▸' : '▾'}</span>
                  </span>
                </div>
                <div class="sb-sec-collapse-wrap">
                  <div class="sb-sec-collapse-inner sb-ext-group-body">
                    ${g.cards.map((c) => renderMobOneSupaCard(c, meta)).join('')}
                  </div>
                </div>
              </div>
            `;
          }).join('');
        }

        let todayBodyHtml = '';
        if (filteredTodayDocs.length === 0) {
          todayBodyHtml = (todayProjFilterSet.size > 0 && dayTaskList.length > 0)
            ? `<div class="sbm-empty">선택한 프로젝트에 해당하는 ${mobTodayDayOffset === 1 ? '내일' : '오늘'} 할일이 없습니다. <button type="button" class="sbm-mini-btn" data-m-tpf-reset="1" style="margin-left:6px;">전체 보기</button></div>`
            : `<div class="sbm-empty">${mobTodayDayOffset === 1 ? '내일 예정된 할일이 없습니다.' : '오늘 예정된 할일이 없습니다.'}</div>`;
        } else if (filteredTodayDocs.length > 0 && isGroupMode && Engine?.buildTodayTasksProjectTree) {
          const tree = Engine.buildTodayTasksProjectTree(filteredTodayDocs, activeProjects);
          const renderMobGroupNode = (node) => {
            const isCol = collapsedGroups.has(node.id);
            const lv = Math.min(node.level, 3);
            const l1Color = node.l1Color || '#4f46e5';
            const headStyle = lv === 1
              ? ` style="border-left:4px solid ${esc(l1Color)}; background:color-mix(in srgb, ${esc(l1Color)} 11%, var(--bg-surface, transparent));"`
              : ` style="border-left:3px solid ${esc(l1Color)}88; background:color-mix(in srgb, ${esc(l1Color)} 5%, var(--bg-surface, transparent));"`;
            const bodyStyle = ` style="border-left:2px solid ${esc(l1Color)}33;"`;
            return `
              <div class="sb-tg-node sb-tg-lv${lv}${isCol ? ' is-collapsed' : ''}">
                <div class="sb-tg-head"${headStyle} data-m-tg-toggle="${esc(node.id)}">
                  <button type="button" class="sb-tg-exp-btn" data-m-tg-toggle="${esc(node.id)}">${isCol ? '+' : '−'}</button>
                  <span class="sb-tg-lv-pill" style="background:${esc(l1Color)}22; color:${esc(l1Color)};">L${node.level}</span>
                  <span class="sb-tg-name">${esc(node.proj.name)}</span>
                  <span class="sb-tg-cnt">${node.totalCount}건</span>
                </div>
                ${!isCol ? `
                  <div class="sb-tg-body"${bodyStyle}>
                    ${node.directDocs.map((d) => renderCardListItem(d, todayOpts, todayStr, { l1Meta: tree.l1MetaByDocId.get(d.id) || null, moveDayOffset: moveTaskToOffset })).join('')}
                    ${node.children.map((ch) => renderMobGroupNode(ch)).join('')}
                  </div>
                ` : ''}
              </div>
            `;
          };
          const unCol = collapsedGroups.has('__UNASSIGNED__');
          const unHtml = tree.unassignedDocs.length > 0 ? `
            <div class="sb-tg-node sb-tg-lv1 sb-tg-unassigned${unCol ? ' is-collapsed' : ''}">
              <div class="sb-tg-head" data-m-tg-toggle="__UNASSIGNED__">
                <button type="button" class="sb-tg-exp-btn" data-m-tg-toggle="__UNASSIGNED__">${unCol ? '+' : '−'}</button>
                <span class="sb-tg-name">📥 프로젝트 미지정</span>
                <span class="sb-tg-cnt">${tree.unassignedDocs.length}건</span>
              </div>
              ${!unCol ? `
                <div class="sb-tg-body">
                  ${tree.unassignedDocs.map((d) => renderCardListItem(d, todayOpts, todayStr, { moveDayOffset: moveTaskToOffset })).join('')}
                </div>
              ` : ''}
            </div>
          ` : '';
          todayBodyHtml = tree.roots.map(renderMobGroupNode).join('') + unHtml;
        } else if (filteredTodayDocs.length > 0) {
          todayBodyHtml = sortedTodayDocs.map((d) => renderCardListItem(d, todayOpts, todayStr, { l1Meta: l1MetaByDocId.get(d.id) || null, moveDayOffset: moveTaskToOffset })).join('');
        }

        const memoTargetStr = mobMemoDayOffset === 1 ? tomorrowStr : todayStr;
        const dayMemoDocs = Engine?.getTodayMemoDocs
          ? Engine.getTodayMemoDocs(allDocs, memoTargetStr)
          : [];
        const moveMemoToOffset = mobMemoDayOffset === 1 ? 0 : 1;
        const taskDoneCnt = dayTaskList.filter((d) => d?.completed).length;
        const taskIncCnt = Math.max(0, dayTaskList.length - taskDoneCnt);
        const extDoneCnt = mobSupaCards.filter((c) => c.status === 'done' || c.completed).length;
        const extIncCnt = Math.max(0, mobSupaCards.length - extDoneCnt);
        const mobMemoPreview = dayMemoDocs[0] ? String(dayMemoDocs[0].name || '').replace(/\.md$/i, '').slice(0, 26) : '메모 없음';
        const gcalDotCls = mobGcal.enabled ? `is-${mobGcal.status || 'pending'}` : 'is-off';

        return `
          <section class="sbm-card" data-m-mod="today">
            <div class="sb-today-sections-ctrl-bar" style="margin-bottom:8px;">
              <button type="button" class="sb-ctrl-chip-btn" id="sbm-collapse-all-btn">${mobAllCol ? '▸ 전체 펼치기' : '▾ 전체 접기'}</button>
              <div class="sb-ext-view-seg">
                <button type="button" class="sb-ext-view-btn${mobViewMode === 'group_by_app' ? ' active' : ''}" data-m-ext-view="group_by_app">묶음</button>
                <button type="button" class="sb-ext-view-btn${mobViewMode === 'timeline' ? ' active' : ''}" data-m-ext-view="timeline">시간순</button>
              </div>
            </div>

            <!-- 1. 오늘할일 -->
            <div class="sb-collapsible-sec${mobSecCol.todayTasks ? ' is-collapsed' : ''}" data-m-sec-key="todayTasks">
              <div class="sbm-card-head sb-sec-acc-head" data-m-sec-toggle="todayTasks" role="button" tabindex="0" aria-expanded="${mobSecCol.todayTasks ? 'false' : 'true'}">
                <span style="display:inline-flex; align-items:center; gap:5px; min-width:0;">
                  <span class="sb-sec-chev">${mobSecCol.todayTasks ? '▸' : '▾'}</span>
                  <span>📌 ${mobTodayDayOffset === 1 ? '내일 할일' : '오늘할일'}</span>
                  <span class="sb-sec-summary-pill">${taskIncCnt}/${dayTaskList.length}</span>
                  <span class="sb-day-seg">
                    <button type="button" class="sb-day-seg-btn${mobTodayDayOffset === 0 ? ' active' : ''}" data-m-td-day="0">오늘</button>
                    <button type="button" class="sb-day-seg-btn${mobTodayDayOffset === 1 ? ' active' : ''}" data-m-td-day="1">내일</button>
                  </span>
                </span>
                <div class="sbm-head-right">
                  <button type="button" class="sbm-mini-btn${isGroupMode ? ' active' : ''}" id="sbm-today-group-toggle">📂</button>
                  <button type="button" class="sbm-mini-btn${(openOptsPanel === 'today-proj-filter' || todayProjFilterSet.size > 0) ? ' active' : ''}" data-m-toggle-opts="today-proj-filter">🔍${todayProjFilterSet.size > 0 ? `(${todayProjFilterSet.size})` : ''}</button>
                  <button type="button" class="sbm-mini-btn ai-only" id="sbm-ai-antilate-btn">⏰</button>
                  <button type="button" class="sbm-mini-btn${openOptsPanel === 'today' ? ' active' : ''}" data-m-toggle-opts="today">⚙️</button>
                </div>
              </div>
              <div class="sb-sec-collapse-wrap">
                <div class="sb-sec-collapse-inner">
                  ${renderMobileTodayProjFilterHtml(activeProjects, dayTaskList, todayProjFilterSet)}
                  ${renderOptsPanelHtml('today', todayOpts, [
                    { k: 'taskTitle', lbl: '할일제목' }, { k: 'nextAction', lbl: '다음행동' },
                    { k: 'parentCard', lbl: '상위카드' }, { k: 'subCards', lbl: '하위카드' },
                    { k: 'project', lbl: '프로젝트' }, { k: 'energy', lbl: '에너지' },
                    { k: 'urgent', lbl: '긴급' }, { k: 'time', lbl: '예상시간' }, { k: 'period', lbl: '기간' }
                  ])}
                  ${renderMobileTodayProjActiveChipsHtml(activeProjects, todayProjFilterSet)}
                  <div class="sbm-list">${todayBodyHtml}</div>
                  <form class="sbm-add-row" id="sbm-today-add-form">
                    <input type="text" id="sbm-today-add-inp" placeholder="${mobTodayDayOffset === 1 ? '내일 할일' : '오늘 할일'} 바로 추가...">
                    <button type="submit" class="sbm-btn is-primary">추가</button>
                  </form>
                </div>
              </div>
            </div>

            <!-- 2. 외부앱연동 -->
            <div class="sb-collapsible-sec sb-mob-sec-divider${mobSecCol.externalApps ? ' is-collapsed' : ''}" data-m-sec-key="externalApps">
              <div class="sbm-card-head sb-sec-acc-head" data-m-sec-toggle="externalApps" role="button" tabindex="0" aria-expanded="${mobSecCol.externalApps ? 'false' : 'true'}">
                <span style="display:inline-flex; align-items:center; gap:5px; min-width:0;">
                  <span class="sb-sec-chev">${mobSecCol.externalApps ? '▸' : '▾'}</span>
                  <span>⚡ 외부앱연동</span>
                  <span class="sb-sec-summary-pill sb-sec-ext-pill">${mobExtGroups.length}개 앱 · ${extIncCnt}/${mobSupaCards.length}</span>
                  <span class="sb-ext-gcal-dot ${gcalDotCls}"></span>
                </span>
                <button type="button" class="sbm-mini-btn" id="sbm-ext-refresh-btn">🔄</button>
              </div>
              <div class="sb-sec-collapse-wrap">
                <div class="sb-sec-collapse-inner">
                  <div class="sbm-list">${mobExtBodyHtml}</div>
                </div>
              </div>
            </div>

            <!-- 3. 메모 -->
            <div class="sb-collapsible-sec sb-mob-sec-divider${mobSecCol.quickMemo ? ' is-collapsed' : ''}" data-m-sec-key="quickMemo">
              <div class="sbm-card-head sb-sec-acc-head" data-m-sec-toggle="quickMemo" role="button" tabindex="0" aria-expanded="${mobSecCol.quickMemo ? 'false' : 'true'}">
                <span style="display:inline-flex; align-items:center; gap:5px; min-width:0;">
                  <span class="sb-sec-chev">${mobSecCol.quickMemo ? '▸' : '▾'}</span>
                  <span>📝 ${mobMemoDayOffset === 1 ? '내일 메모' : '메모'}</span>
                  ${mobSecCol.quickMemo ? `<span class="sb-sec-memo-preview">${esc(mobMemoPreview)}</span>` : `<span class="sb-sec-summary-pill">${dayMemoDocs.length}건</span>`}
                  <span class="sb-day-seg">
                    <button type="button" class="sb-day-seg-btn${mobMemoDayOffset === 0 ? ' active' : ''}" data-m-tm-day="0">오늘</button>
                    <button type="button" class="sb-day-seg-btn${mobMemoDayOffset === 1 ? ' active' : ''}" data-m-tm-day="1">내일</button>
                  </span>
                </span>
              </div>
              <div class="sb-sec-collapse-wrap">
                <div class="sb-sec-collapse-inner">
                  <div class="sbm-list">
                    ${dayMemoDocs.length
                      ? dayMemoDocs.map((d) => renderCardListItem(d, todayOpts, todayStr, { moveDayOffset: moveMemoToOffset, moveIsMemo: true })).join('')
                      : `<div class="sbm-empty">${mobMemoDayOffset === 1 ? '내일 메모가 없습니다.' : '오늘 메모가 없습니다.'}</div>`}
                  </div>
                  <form class="sbm-add-row" id="sbm-memo-add-form">
                    <input type="text" id="sbm-memo-add-inp" placeholder="${mobMemoDayOffset === 1 ? '내일 메모' : '오늘 메모'} 바로 추가...">
                    <button type="submit" class="sbm-btn">추가</button>
                  </form>
                </div>
              </div>
            </div>
          </section>
        `;
      }
      if (mod.id === 'routine') {
        return `
          <section class="sbm-card" data-m-mod="routine">
            <div class="sbm-card-head">
              <span>🔁 루틴함 (주간 체크)</span>
              <div class="sbm-head-right">
                <span class="sbm-cnt">${routineDocs.length}개</span>
                <button type="button" class="sbm-mini-btn" id="sbm-routine-sync-gcal" title="구글 캘린더에 1개월(30일) 단위로 루틴 반영">📅 1개월 캘린더</button>
              </div>
            </div>
            ${routineDocs.length === 0 ? `
              <div class="sbm-empty">등록된 루틴이 없습니다. 아래에서 추가하거나 AI비서에게 루틴 등록을 요청해 보세요.</div>
            ` : `
              <div style="display:flex; flex-direction:column; gap:8px;">
                ${routineDocs.map((doc, rIdx) => {
                  const cleanTitle = String(doc.name || '').replace(/\.md$/i, '');
                  const primaryNa = getPrimaryNextAction(doc);
                  const rTime = String(doc.routine?.time || doc.startTime || '').trim();
                  const schedSet = new Set(Engine.normalizeRoutineDays(doc.routine?.days || []));
                  const prog = Engine.getRoutineWeekProgress(doc, weekDays);
                  return `
                    <div class="sbm-routine-card" draggable="true" data-m-rdoc="${esc(doc.id)}" style="padding:8px 10px; border-radius:10px; border:1px solid var(--border, rgba(148,163,184,0.28)); background:rgba(16,185,129,0.05);">
                      <div style="display:flex; align-items:center; justify-content:space-between; gap:6px;">
                        <div style="display:flex; align-items:center; gap:6px; min-width:0; flex:1;" data-m-open="${esc(doc.id)}">
                          <span class="sb-routine-grip" title="드래그하여 순서 변경">⋮⋮</span>
                          <div style="min-width:0;">
                            <div style="font-size:13px; font-weight:700;">${esc(cleanTitle)}${rTime ? ` <span style="font-size:11px; opacity:0.78;">⏰ ${esc(rTime)}</span>` : ''}</div>
                            ${primaryNa ? `<div style="font-size:11.5px; color:#2563eb; font-weight:600; margin-top:2px;">▶ ${esc(primaryNa)}</div>` : ''}
                          </div>
                        </div>
                        <div style="display:flex; align-items:center; gap:3px; flex-shrink:0;">
                          ${rIdx > 0 ? `<button type="button" class="sbm-mini-btn" data-m-rmove="${esc(doc.id)}::up" title="위로 이동" style="padding:2px 5px; font-size:10px;">▲</button>` : ''}
                          ${rIdx < routineDocs.length - 1 ? `<button type="button" class="sbm-mini-btn" data-m-rmove="${esc(doc.id)}::down" title="아래로 이동" style="padding:2px 5px; font-size:10px;">▼</button>` : ''}
                          <span class="sbm-cnt">${prog.done}/${prog.scheduled}</span>
                        </div>
                      </div>
                      <div style="display:grid; grid-template-columns:repeat(7, minmax(0, 1fr)); gap:4px; margin-top:8px;">
                        ${weekDays.map((w) => {
                          const isSched = schedSet.has(w.dayNum);
                          const isChecked = Engine.isRoutineCheckedOnDate(doc, w.ymd);
                          return `
                            <button type="button" class="sb-rw-chk${isChecked ? ' is-checked' : ''}${isSched ? ' is-sched' : ' is-off'}${w.isToday ? ' is-today' : ''}"
                              data-m-rday="${esc(doc.id)}::${w.ymd}" style="width:100%; height:34px; flex-direction:column; font-size:11px; line-height:1.1;">
                              <span>${w.label}</span>
                              <strong>${isChecked ? '✓' : (isSched ? '○' : '·')}</strong>
                            </button>
                          `;
                        }).join('')}
                      </div>
                    </div>
                  `;
                }).join('')}
              </div>
            `}
            <form class="sbm-add-row" id="sbm-routine-add-form" style="margin-top:8px;">
              <input type="text" id="sbm-routine-add-inp" placeholder="새 루틴 추가 (평일 08:00 기본)...">
              <button type="submit" class="sbm-btn is-primary">추가</button>
            </form>
          </section>
        `;
      }
      if (mod.id === 'inbox') {
        const todayDoneInboxDocs = sharedBuckets?.todayDoneDocs || [];
        const displayInboxDocs = inboxSubTab === 'todayAdded'
          ? todayAddedDocs
          : (inboxSubTab === 'todayDone'
            ? todayDoneInboxDocs
            : (inboxSubTab === 'missingPlan' ? missingPlanDocs : inboxDocs));
        return `
          <section class="sbm-card" data-m-mod="inbox">
            <div class="sbm-card-head">
              <span>📥 수신함</span>
              <div class="sbm-head-right">
                <span class="sbm-cnt">${displayInboxDocs.length}건</span>
                <button type="button" class="sbm-mini-btn ai-only" id="sbm-ai-inbox-clean-btn" title="AI비서 수신함 정리(테스트 삭제 + 프로젝트 연결)">🧹 AI정리</button>
                <button type="button" class="sbm-mini-btn${openOptsPanel === 'inbox' ? ' active' : ''}" data-m-toggle-opts="inbox">⚙️ 속성</button>
              </div>
            </div>
            <div class="sbm-wiki-tabs" style="margin-bottom:8px;">
              <button type="button" class="sbm-wiki-tab${inboxSubTab === 'unassigned' ? ' active' : ''}" data-m-inbox-tab="unassigned">📥 미분류 (${inboxDocs.length})</button>
              <button type="button" class="sbm-wiki-tab${inboxSubTab === 'todayAdded' ? ' active' : ''}" data-m-inbox-tab="todayAdded">📝 오늘 추가 (${todayAddedDocs.length})</button>
              <button type="button" class="sbm-wiki-tab${inboxSubTab === 'todayDone' ? ' active' : ''}" data-m-inbox-tab="todayDone">✅ 오늘 완료 (${todayDoneInboxDocs.length})</button>
              <button type="button" class="sbm-wiki-tab${inboxSubTab === 'missingPlan' ? ' active' : ''}" data-m-inbox-tab="missingPlan">⚡ 계획미지정 (${missingPlanDocs.length})</button>
            </div>
            ${renderOptsPanelHtml('inbox', inboxOpts, [
              { k: 'taskTitle', lbl: '할일제목' }, { k: 'nextAction', lbl: '다음행동' },
              { k: 'project', lbl: '프로젝트' }, { k: 'role', lbl: '역할(T/R/S)' },
              { k: 'urgent', lbl: '긴급' }, { k: 'energy', lbl: '에너지' },
              { k: 'period', lbl: '기간' }, { k: 'snippet', lbl: '본문요약' }
            ])}
            <div class="sbm-list sbm-scroll-list">
              ${displayInboxDocs.length ? displayInboxDocs.map((d) => renderCardListItem(d, inboxOpts, todayStr, { showPromoteToday: inboxSubTab !== 'todayDone' })).join('') : `<div class="sbm-empty">${inboxSubTab === 'todayAdded' ? '오늘 새로 추가된 메모가 없습니다.' : (inboxSubTab === 'todayDone' ? '오늘 완료한 일이 아직 없습니다.' : (inboxSubTab === 'missingPlan' ? '프로젝트 내 다음행동·기간 미지정 항목이 없습니다.' : '수신함이 비어 있습니다.'))}</div>`}
            </div>
          </section>
        `;
      }
      if (mod.id === 'projects') {
        const isHiddenByCollapse = (p) => {
          let cur = p;
          const seen = new Set();
          while (cur && cur.parentProjectId && !seen.has(cur.id)) {
            seen.add(cur.id);
            if (collapsedProjs.has(cur.parentProjectId)) return true;
            cur = projMap.get(cur.parentProjectId);
          }
          return false;
        };
        const visibleProjRows = orderedProjects.filter(({ proj }) => !isHiddenByCollapse(proj));
        // Group visible rows under each L1 root card (only L1 gets a border)
        const groupedRoots = [];
        let curGroup = null;
        visibleProjRows.forEach((entry) => {
          if (entry.depth === 0 || !curGroup) {
            curGroup = { root: entry, subs: [] };
            groupedRoots.push(curGroup);
          } else {
            curGroup.subs.push(entry);
          }
        });
        const renderMobProjRow = ({ proj: p, depth, childCount }, isRoot) => {
          const isCollapsed = collapsedProjs.has(p.id);
          const linkedCnt = Store.getLinkedDocsForPara ? Store.getLinkedDocsForPara(p.id).length : 0;
          const due = p.endDate || p.dueDate || '';
          let ddayHtml = '';
          if (projOpts.dday && due) {
            const diff = Math.round((new Date(due) - new Date(todayStr)) / 86400000);
            const dText = formatMobFriendlyDday(diff);
            ddayHtml = `<span class="sbm-pill${diff < 0 && projOpts.overdue ? ' is-urgent' : ''}">${esc(dText)}</span>`;
          }
          const statusMap = { active: '진행', hold: '대기', completed: '완료' };
          const lifeGoal = isRoot && p.lifeGoalId && Store.getLifeGoalById ? Store.getLifeGoalById(p.lifeGoalId) : null;
          const nextProj = p.nextProjectId && Store.findParaEntity ? Store.findParaEntity(p.nextProjectId) : null;
          const subIndentPx = isRoot ? 0 : Math.min(3, depth - 1) * 14;
          return `
            <div class="${isRoot ? 'sbm-proj-head-row' : 'sbm-proj-sub-item'}" style="${subIndentPx > 0 ? `margin-left:${subIndentPx}px;` : ''}" data-m-proj="${esc(p.id)}">
              <div class="sbm-proj-top">
                <div class="sbm-proj-title-wrap">
                  ${childCount > 0
                    ? `<button type="button" class="sbm-fold-btn" data-m-proj-fold="${esc(p.id)}">${isCollapsed ? '▸' : '▾'}</button>`
                    : (!isRoot ? `<span class="sbm-sub-arrow">↳</span>` : '')}
                  ${p.isImportant ? `<span class="sb-proj-star-mark" title="중요">★</span>` : ''}
                  <strong>${esc(p.name)}</strong>
                  ${projOpts.code ? `<span class="sb-proj-code-quiet">${esc(Store.getParaCode(p))}</span>` : ''}
                  ${projOpts.level ? `<span class="sb-proj-lv-quiet">L${Number.isFinite(Number(depth)) ? depth + 1 : 1}</span>` : ''}
                  ${isCollapsed && childCount > 0 ? `<span class="sbm-pill">+${childCount}</span>` : ''}
                </div>
                ${projOpts.progress ? `<span class="sbm-cnt">${Number(p.progress || 0)}%</span>` : ''}
              </div>
              <div class="sbm-item-sub">
                ${lifeGoal ? `<span class="sbm-pill">🎯 ${esc(lifeGoal.title.slice(0, 10))}</span>` : ''}
                ${nextProj ? `<span class="sb-next-proc-pill">→ ${esc(nextProj.name.slice(0, 10))}</span>` : ''}
                ${projOpts.status ? `<span class="sbm-pill">${statusMap[p.status] || '진행'}</span>` : ''}
                ${ddayHtml}
                ${projOpts.linkedCount && linkedCnt > 0 ? `<span class="sbm-pill">🗂 ${linkedCnt}</span>` : ''}
              </div>
              ${isRoot && projOpts.progress ? `<div class="sbm-prog-bar"><div style="width:${Math.max(0, Math.min(100, Number(p.progress || 0)))}%"></div></div>` : ''}
            </div>
          `;
        };
        return `
          <section class="sbm-card" data-m-mod="projects">
            <div class="sbm-card-head">
              <span>🚀 프로젝트</span>
              <div class="sbm-head-right">
                <span class="sbm-cnt">${activeProjects.length}개</span>
                <button type="button" class="sbm-mini-btn${openOptsPanel === 'projects' ? ' active' : ''}" data-m-toggle-opts="projects">⚙️ 속성</button>
              </div>
            </div>
            ${renderOptsPanelHtml('projects', projOpts, [
              { k: 'level', lbl: '레벨' }, { k: 'code', lbl: '코드' },
              { k: 'progress', lbl: '진행률' }, { k: 'dday', lbl: 'D-Day' },
              { k: 'status', lbl: '상태' }, { k: 'linkedCount', lbl: '연결할일' },
              { k: 'overdue', lbl: '지연경고' }
            ])}
            <div class="sbm-proj-groups sbm-scroll-list">
              ${groupedRoots.length
                ? groupedRoots.map(({ root, subs }) => `
                  <div class="sbm-proj-group-card${root.proj.isImportant ? ' is-important-card' : ''}">
                    <div class="sbm-proj-group-head${subs.length > 0 ? ' has-children' : ''}">
                      ${renderMobProjRow(root, true)}
                    </div>
                    ${subs.length > 0 ? `
                      <div class="sbm-proj-group-body">
                        ${subs.map((s) => renderMobProjRow(s, false)).join('')}
                      </div>
                    ` : ''}
                  </div>
                `).join('')
                : `<div class="sbm-empty">진행 중인 항목이 없습니다.</div>`}
            </div>
          </section>
        `;
      }
      if (mod.id === 'gantt') {
        return `
          <section class="sbm-card sbm-gantt-unified-card" data-m-mod="gantt">
            <div class="sbm-card-head">
              <span>📊 간트차트 (PC 동일 뷰)</span>
              <span class="sbm-cnt">좌우·상하 스크롤</span>
            </div>
            <div id="sbm-gantt-unified-host" class="sb-gantt-widget-host sbm-unified-gantt-host"></div>
          </section>
        `;
      }
      if (mod.id === 'calendar') {
        return `
          <section class="sbm-card" data-m-mod="calendar">
            <div class="sbm-card-head">
              <span>📅 구글 캘린더</span>
              <div class="sbm-head-right">
                <button type="button" class="sbm-mini-btn is-accent" id="sbm-gcal-sync-btn" title="구글 캘린더 양방향 동기화 (일정 가져오기 + 내보내기 + 루틴 1개월 반영)">🔄 동기화</button>
                <a href="https://calendar.google.com" target="_blank" rel="noopener noreferrer" class="sbm-mini-btn" style="text-decoration:none;" title="구글 캘린더 앱/웹 열기">↗ 열기</a>
              </div>
            </div>
            <div id="sbm-gcal-host" class="sbm-gcal-host" style="min-height:420px; overflow-x:auto;"></div>
          </section>
        `;
      }
      if (mod.id === 'wiki') {
        const resources = Store.getParaEntities('resource', { onlyActive: true });
        const resourceWiki = filteredWiki.filter((p) => p.categoryId && p.categoryId !== 'uncategorized');
        const uncatWiki = filteredWiki.filter((p) => !p.categoryId || p.categoryId === 'uncategorized');
        const shownWiki = wikiCatTab === 'resources'
          ? resourceWiki
          : wikiCatTab === 'uncategorized'
            ? uncatWiki
            : filteredWiki.filter((p) => p.categoryId === wikiCatTab);

        let wikiBodyHtml = '';
        if (wikiCatTab === 'resources') {
          const groups = new Map();
          shownWiki.forEach((p) => {
            const cat = p.category || '자료';
            if (!groups.has(cat)) groups.set(cat, []);
            groups.get(cat).push(p);
          });
          wikiBodyHtml = groups.size
            ? Array.from(groups.entries()).map(([catName, list]) => `
              <div class="sbm-wiki-group">
                <div class="sbm-wiki-group-head">📁 ${esc(catName)} <span>(${list.length})</span></div>
                <div class="sbm-chip-list">
                  ${list.map((p) => `<button type="button" class="sbm-wiki-chip" data-m-wiki="${esc(p.id)}">${esc(p.icon || '📘')} ${esc(p.title)}</button>`).join('')}
                </div>
              </div>
            `).join('')
            : `<div class="sbm-empty">자료로 분류된 위키 문서가 없습니다. 미분류 탭을 확인하거나 문서에 자료를 연결해 보세요.</div>`;
        } else {
          wikiBodyHtml = shownWiki.length
            ? `<div class="sbm-chip-list">${shownWiki.map((p) => `<button type="button" class="sbm-wiki-chip" data-m-wiki="${esc(p.id)}">${esc(p.icon || '📘')} ${esc(p.title)}</button>`).join('')}</div>`
            : `<div class="sbm-empty">일치하는 위키 문서가 없습니다.</div>`;
        }

        return `
          <section class="sbm-card" data-m-mod="wiki">
            <div class="sbm-card-head">
              <span>🏡 나만의 위키</span>
              <span class="sbm-cnt">${shownWiki.length}개</span>
            </div>
            <div class="sbm-wiki-tabs">
              <button type="button" class="sbm-wiki-tab${wikiCatTab === 'resources' ? ' active' : ''}" data-m-wcat="resources">📚 자료별 분류 (${resourceWiki.length})</button>
              <button type="button" class="sbm-wiki-tab${wikiCatTab === 'uncategorized' ? ' active' : ''}" data-m-wcat="uncategorized">📂 미분류 (${uncatWiki.length})</button>
              ${resources.map((r) => `<button type="button" class="sbm-wiki-tab${wikiCatTab === r.id ? ' active' : ''}" data-m-wcat="${esc(r.id)}">${esc(r.name)}</button>`).join('')}
            </div>
            <input type="search" id="sbm-wiki-search" class="sbm-search-inp" value="${esc(wikiSearchQuery)}" placeholder="위키 문서 검색...">
            <div class="sbm-scroll-list">
              ${wikiBodyHtml}
            </div>
          </section>
        `;
      }
      if (mod.id === 'markdown') {
        return `
          <section class="sbm-card" data-m-mod="markdown">
            <div class="sbm-card-head">
              <span>✍️ 마크다운 파일</span>
              <div class="sbm-head-right">
                <label class="sbm-mini-btn" style="cursor:pointer;">
                  📂 파일 열기
                  <input type="file" id="sbm-md-file-input" accept=".md,.markdown,.txt" style="display:none;">
                </label>
                <button type="button" class="sbm-mini-btn is-accent" id="sbm-new-md-btn">＋ 새 MD</button>
              </div>
            </div>
            <input type="search" id="sbm-md-search" class="sbm-search-inp" value="${esc(mdSearchQuery)}" placeholder="마크다운 파일명·내용 검색...">
            <div class="sbm-list sbm-scroll-list">
              ${filteredMd.length
                ? filteredMd.map((d) => `
                  <button type="button" class="sbm-md-row" data-m-open-md="${esc(d.id)}">
                    <span class="sbm-md-name">📝 ${esc(String(d.name || '').replace(/\.md$/i, ''))}</span>
                    <span class="sbm-cnt">읽기 →</span>
                  </button>
                `).join('')
                : `<div class="sbm-empty">마크다운 파일이 없습니다.</div>`}
            </div>
          </section>
        `;
      }
      if (mod.id === 'route') {
        return `
          <section class="sbm-card" data-m-mod="route">
            <div class="sbm-card-head">
              <span>🗺️ 일정 루트 · 지도</span>
              <span class="sbm-cnt">${esc(todayStr)}</span>
            </div>
            <div id="sbm-route-host" class="sbm-route-host" style="min-height:280px;"></div>
          </section>
        `;
      }
      return '';
    };

    const authUser = global.BrainAuth?.getUser?.() || null;
    const lastAcc = global.BrainAuth?.getLastAccount?.() || null;
    const hasDrive = Boolean(global.BrainAuth?.hasDriveAccess?.());
    const isInApp = Boolean(global.BrainAuth?.isInAppBrowser?.());
    const signedInEmail = authUser?.email || (lastAcc && !lastAcc.isGuest ? lastAcc.email : '');
    const curFontScalePct = Math.round((global.BrainFontScale?.get?.() || 1) * 100);

    shell.innerHTML = `
      <header class="sbm-topbar">
        <div class="sbm-brand">🧠 세컨드 브레인 <small>모바일</small></div>
        <div class="sbm-top-acts">
          <button type="button" class="sbm-top-btn${fileSearchOpen ? ' active' : ''}" id="sbm-open-file-search" title="파일 · 메모 · 시트 · 폴더 검색" aria-label="파일 검색">🔍</button>
          <button type="button" class="sbm-top-btn ai-only" id="sbm-open-ai-manager" title="AI비서 열기">🤖 AI비서</button>
          <button type="button" class="sbm-top-btn" id="sbm-open-syntax-guide" title="빠른 입력 기호 사용법 (@ · ! · # · $)">💡 기호</button>
          <button type="button" class="sbm-top-btn" id="sbm-open-reverse" title="일정 역산 (출발·준비·이동시간 계산)">⏰ 역산</button>
          <button type="button" class="sbm-top-btn${authUser ? ' is-auth-ok' : ' is-auth-need'}" id="sbm-open-auth" title="${signedInEmail ? esc(signedInEmail) : 'Google 로그인 및 계정 설정'}">
            ${authUser ? (hasDrive ? '🟢 계정' : '🟡 계정') : '🔐 로그인'}
          </button>
          <button type="button" class="sbm-top-btn${backupPanelOpen ? ' active' : ''}" id="sbm-toggle-backup" title="백업 파일 내보내기·불러오기 및 Drive 동기화">💾 백업</button>
          <button type="button" class="sbm-top-btn${layoutEditorOpen ? ' active' : ''}" id="sbm-toggle-layout">⚙️ 배치</button>
          <button type="button" class="sbm-top-btn" id="sbm-switch-desktop">🖥️ PC</button>
        </div>
      </header>

      ${fileSearchOpen ? `
        <div class="sbm-file-search-overlay" id="sbm-file-search-overlay">
          <div class="sbm-fs-bar">
            <span class="sbm-fs-ico">🔍</span>
            <input type="search" id="sbm-file-search-input" class="sbm-fs-input" value="${esc(fileSearchQuery)}" placeholder="파일명, 폴더, #태그, 내용 검색..." autocomplete="off">
            <button type="button" class="sbm-mini-btn" id="sbm-file-search-close">닫기</button>
          </div>
          <div class="sbm-fs-results" id="sbm-file-search-results"></div>
        </div>
      ` : ''}

      ${backupPanelOpen ? (() => {
        const accInfo = global.BrainAppAuth?.getAccountMismatchInfo ? global.BrainAppAuth.getAccountMismatchInfo(signedInEmail) : { currentEmail: signedInEmail, lastEmail: '', isMismatch: false };
        const lastDaily = signedInEmail && global.BrainDrive?.getDailyBackupMarker ? global.BrainDrive.getDailyBackupMarker(signedInEmail) : '';
        const lastWeekly = signedInEmail && global.BrainDrive?.getWeeklyBackupMarker ? global.BrainDrive.getWeeklyBackupMarker(signedInEmail) : '';
        return `
        <div class="sbm-layout-editor" id="sbm-backup-panel">
          <div class="sbm-le-head">
            <strong>💾 백업 파일 &amp; Drive DB 동기화</strong>
            <button type="button" class="sbm-mini-btn" id="sbm-backup-close">✕ 닫기</button>
          </div>
          <div style="display:flex; flex-direction:column; gap:10px; margin-top:8px;">
            <div style="padding:8px 10px; border-radius:8px; border:1px solid ${accInfo.isMismatch ? 'rgba(239,68,68,0.6)' : 'var(--border, rgba(148,163,184,0.3))'}; background:${accInfo.isMismatch ? 'rgba(239,68,68,0.1)' : 'rgba(59,130,246,0.08)'};">
              <div style="font-size:11px; opacity:0.75;">현재 로그인 계정</div>
              <div style="font-size:14.5px; font-weight:800; word-break:break-all; margin-top:2px;">👤 ${esc(signedInEmail || '로그인되지 않음')}</div>
              ${accInfo.lastEmail ? `<div style="font-size:11px; opacity:0.8; margin-top:2px;">직전 동기화 계정: <b>${esc(accInfo.lastEmail)}</b></div>` : ''}
              ${accInfo.isMismatch ? `
                <div style="margin-top:6px; padding:6px 8px; border-radius:6px; background:rgba(239,68,68,0.16); color:#ef4444; font-size:12px; font-weight:800;">
                  ⚠️ 다른 계정입니다! (직전: ${esc(accInfo.lastEmail)})
                </div>
              ` : ''}
            </div>
            <div>
              <div style="font-size:12px; font-weight:700; margin-bottom:6px; opacity:0.85;">📁 로컬 백업 파일 (JSON)</div>
              <div style="display:flex; gap:8px; flex-wrap:wrap;">
                <button type="button" class="sbm-btn is-primary" id="sbm-export-json" style="flex:1; min-width:130px;">⬇️ 백업 파일 내보내기</button>
                <button type="button" class="sbm-btn" id="sbm-import-json" style="flex:1; min-width:130px;">⬆️ 백업 파일 불러오기</button>
                <input type="file" id="sbm-import-json-input" accept=".json,application/json" style="display:none;">
              </div>
            </div>
            <div style="border-top:1px solid var(--border, rgba(148,163,184,0.25)); padding-top:8px;">
              <div style="font-size:12px; font-weight:700; margin-bottom:6px; opacity:0.85;">☁️ Google Drive DB (비교 미리보기 후 실행)</div>
              <div style="display:flex; gap:8px; flex-wrap:wrap;">
                <button type="button" class="sbm-btn" id="sbm-drive-export" style="flex:1; min-width:130px;">☁️⬆️ 드라이브로 내보내기</button>
                <button type="button" class="sbm-btn is-primary" id="sbm-drive-import" style="flex:1; min-width:130px;">☁️⬇️ 서버에서 받아오기</button>
              </div>
              <div style="display:flex; gap:6px; margin-top:8px; flex-wrap:wrap;">
                <button type="button" class="sbm-mini-btn" id="sbm-drive-daily-bak">🗓️ 일일 백업 (7일${lastDaily ? ` · ${esc(lastDaily)}` : ''})</button>
                <button type="button" class="sbm-mini-btn" id="sbm-drive-weekly-bak">🏛️ 장기기억 주간 백업 (영구${lastWeekly ? ` · ${esc(lastWeekly)}` : ''})</button>
              </div>
              <div style="font-size:11px; opacity:0.75; margin-top:6px; line-height:1.45;">
                🛡️ 내보내기 직전 <code>backups/pre-export-*</code>(최근 10개) 자동 보존 · 🏛️ 주간 백업(<code>long-term-weekly/</code>) 영구 보관
              </div>
            </div>
          </div>
        </div>
      `;
      })() : ''}

      ${isInApp ? `
        <div class="sbm-auth-banner is-warn">
          <span>⚠️ 카카오톡·네이버 등 인앱 브라우저에서는 Google 로그인이 차단됩니다. 메뉴에서 <strong>외부 브라우저(Chrome/Safari)</strong>로 열어 주세요.</span>
        </div>
      ` : (!authUser || !hasDrive) ? `
        <div class="sbm-auth-banner">
          <div class="sbm-auth-banner-txt">
            ${authUser
              ? `<strong>${esc(authUser.email)}</strong> · Drive/캘린더 재연결 필요`
              : `<strong>Google 로그인</strong>하면 PC 데이터·Drive·캘린더가 자동 동기화됩니다`}
          </div>
          <div class="sbm-auth-banner-btns">
            <button type="button" class="sbm-mini-btn is-accent" id="sbm-banner-login">${authUser ? '🔄 재연결' : '🔐 로그인'}</button>
            <button type="button" class="sbm-mini-btn" id="sbm-banner-cfg">⚙️ 설정</button>
          </div>
        </div>
      ` : ''}

      ${layoutEditorOpen ? `
        <div class="sbm-layout-editor">
          <div class="sbm-le-head">
            <strong>📱 모바일 화면 배치 · 글자 크기</strong>
            <button type="button" class="sbm-mini-btn" id="sbm-le-reset">↺ 기본값</button>
          </div>
          <div class="sb-font-scale-row" style="padding:8px 4px; border-bottom:1px solid var(--border, rgba(148,163,184,0.25)); margin-bottom:6px;">
            <span style="font-size:0.82rem; font-weight:700;">🔤 글자 크기</span>
            <div class="sb-font-scale-ctrls">
              <button type="button" class="sb-fs-btn" id="sbm-fs-down">가-</button>
              <span class="sb-fs-val" id="sbm-fs-val">${curFontScalePct}%</span>
              <button type="button" class="sb-fs-btn" id="sbm-fs-up">가+</button>
              <button type="button" class="sb-fs-btn" id="sbm-fs-reset" title="기본 크기">↺</button>
            </div>
          </div>
          <div class="sbm-le-list">
            ${layout.map((m, idx) => `
              <div class="sbm-le-row">
                <label class="sbm-le-chk">
                  <input type="checkbox" data-mle-vis="${esc(m.id)}"${m.visible ? ' checked' : ''}>
                  <span>${m.icon} ${esc(m.name)}</span>
                </label>
                <div class="sbm-le-btns">
                  <button type="button" class="sbm-mini-btn" data-mle-up="${idx}"${idx === 0 ? ' disabled' : ''}>▲</button>
                  <button type="button" class="sbm-mini-btn" data-mle-dn="${idx}"${idx === layout.length - 1 ? ' disabled' : ''}>▼</button>
                </div>
              </div>
            `).join('')}
          </div>
        </div>
      ` : ''}

      <main class="sbm-main">
        ${modsToRender.map(renderModuleCard).join('')}
      </main>

      <nav class="sbm-bottom-nav">
        <button type="button" class="sbm-nav-btn${activeTab === 'all' ? ' active' : ''}" data-m-tab="all">
          <span>🏠</span><small>전체</small>
        </button>
        <button type="button" class="sbm-nav-btn ai-only" id="sbm-nav-ai-manager">
          <span>🤖</span><small>AI비서</small>
        </button>
        ${visibleMods.map((m) => `
          <button type="button" class="sbm-nav-btn${activeTab === m.id ? ' active' : ''}" data-m-tab="${esc(m.id)}">
            <span>${m.icon}</span><small>${esc(m.name.replace(/\s.*/, ''))}</small>
          </button>
        `).join('')}
      </nav>

      ${renderReaderOverlayHtml()}
    `;

    // ---- Top & Nav bindings ----
    const openMobileAuthModal = () => {
      if (global.BrainAppAuth?.openAuthModal) {
        global.BrainAppAuth.openAuthModal();
      } else {
        const btn = document.getElementById('btn-google-auth');
        if (btn) btn.click();
      }
    };
    const openMobileAiManager = () => {
      if (global.BrainManagerAI && typeof global.BrainManagerAI.open === 'function') {
        global.BrainManagerAI.open();
      }
    };
    shell.querySelector('#sbm-open-ai-manager')?.addEventListener('click', openMobileAiManager);
    shell.querySelector('#sbm-nav-ai-manager')?.addEventListener('click', openMobileAiManager);

    // ---- Mobile File Search (reuses PC Store.searchAll with title, #tag, path match & debounce) ----
    const renderMobileFileSearchResults = (rawQuery) => {
      const resEl = shell.querySelector('#sbm-file-search-results');
      if (!resEl) return;
      const q = String(rawQuery || '').trim();
      if (!q) {
        resEl.innerHTML = `<div class="sbm-fs-empty">검색어를 입력하면 폴더 · 메모 · 시트 · 업로드 파일을 찾습니다.</div>`;
        return;
      }
      const qLower = q.toLowerCase();
      const baseRes = Store.searchAll ? Store.searchAll(q, null) : { files: [], paraEntities: [] };
      const fileHits = new Map();
      (baseRes.files || []).forEach((n) => { if (n?.id) fileHits.set(n.id, n); });
      // Also match relative folder path string
      if (Store.collectAllNodes && Store.state?.fileSystem) {
        const getPathStr = (node) => {
          const parts = [];
          let cur = node;
          const seen = new Set();
          while (cur && cur.id !== 'root' && !seen.has(cur.id)) {
            seen.add(cur.id);
            parts.unshift(cur.name || '');
            const found = Store.findNodeAndParent?.(cur.id);
            cur = found?.parent || null;
          }
          return parts.filter(Boolean).join(' / ');
        };
        Store.collectAllNodes(Store.state.fileSystem).forEach((n) => {
          if (!n || n.id === 'root' || fileHits.has(n.id)) return;
          const pathStr = getPathStr(n).toLowerCase();
          const tagStr = `${n.tag || ''} ${(Array.isArray(n.customTags) ? n.customTags.join(' ') : '')}`.toLowerCase();
          if (pathStr.includes(qLower) || tagStr.includes(qLower)) {
            fileHits.set(n.id, n);
          }
        });
      }
      const files = Array.from(fileHits.values()).slice(0, 30);
      const paraList = (baseRes.paraEntities || []).slice(0, 8);
      if (!files.length && !paraList.length) {
        resEl.innerHTML = `<div class="sbm-fs-empty">"${esc(q)}"에 해당하는 파일·폴더·프로젝트가 없습니다.</div>`;
        return;
      }
      const getDisplayPath = (n) => {
        try {
          const parts = [];
          let cur = Store.findNodeAndParent?.(n.id)?.parent;
          const seen = new Set();
          while (cur && cur.id !== 'root' && !seen.has(cur.id)) {
            seen.add(cur.id);
            parts.unshift(cur.name || '');
            cur = Store.findNodeAndParent?.(cur.id)?.parent;
          }
          return parts.filter(Boolean).join(' / ') || '루트';
        } catch (_) {
          return '';
        }
      };
      const iconForNode = (n) => {
        if (n.type === 'folder') return '📁';
        if (/\.(xlsx?|xlsm|csv)$/i.test(n.name || '')) return '📊';
        if (/\.pdf$/i.test(n.name || '')) return '📖';
        return n.icon || '📝';
      };
      const badgeForNode = (n) => {
        if (n.type === 'folder') return '폴더';
        if (/\.(xlsx?|xlsm|csv)$/i.test(n.name || '')) return '시트';
        if (/\.(md|markdown)$/i.test(n.name || '')) return '메모';
        return '파일';
      };
      let html = '';
      if (files.length) {
        html += `<div class="sbm-fs-sec-title">파일 · 폴더 (${files.length})</div>`;
        html += files.map((n) => `
          <button type="button" class="sbm-fs-row" data-m-fs-kind="node" data-m-fs-id="${esc(n.id)}">
            <span class="sbm-fs-row-ico">${iconForNode(n)}</span>
            <span class="sbm-fs-row-main">
              <span class="sbm-fs-row-name">${esc(String(n.name || '').replace(/\.md$/i, ''))}</span>
              <span class="sbm-fs-row-path">${esc(getDisplayPath(n))}${n.tag ? ` · ${esc(String(n.tag).split(/\s+/)[0])}` : ''}</span>
            </span>
            <span class="sbm-fs-row-badge">${badgeForNode(n)}</span>
          </button>
        `).join('');
      }
      if (paraList.length) {
        html += `<div class="sbm-fs-sec-title">프로젝트 · 영역 · 자료 (${paraList.length})</div>`;
        html += paraList.map((e) => `
          <button type="button" class="sbm-fs-row" data-m-fs-kind="para" data-m-fs-id="${esc(e.id)}">
            <span class="sbm-fs-row-ico">${e.icon || '🚀'}</span>
            <span class="sbm-fs-row-main">
              <span class="sbm-fs-row-name">${esc(e.name)}</span>
              <span class="sbm-fs-row-path">${esc(e.paraType === 'project' ? '프로젝트' : (e.paraType === 'area' ? '영역' : '자료'))}</span>
            </span>
            <span class="sbm-fs-row-badge">PARA</span>
          </button>
        `).join('');
      }
      resEl.innerHTML = html;

      resEl.querySelectorAll('[data-m-fs-id]').forEach((btn) => {
        btn.addEventListener('click', () => {
          const kind = btn.dataset.mFsKind;
          const id = btn.dataset.mFsId;
          fileSearchOpen = false;
          if (kind === 'node') {
            const node = Store.findNodeAndParent?.(id)?.node;
            if (node) {
              if (node.type === 'folder') {
                // Show folder's docs cleanly or open first child / switch to PC explorer if requested
                const firstDoc = (node.children || []).find((c) => c && c.type === 'doc');
                if (firstDoc) {
                  openMobileDocReader(firstDoc, false);
                } else {
                  setViewportMode('pc');
                  global.BrainApp?.openFolder?.(node);
                }
              } else {
                openMobileDocReader(node, false);
              }
            }
          } else if (kind === 'para') {
            const ent = Store.findParaEntity?.(id);
            if (ent) openProjectPropsSafe(ent);
          }
          renderMobileShell();
        });
      });
    };

    shell.querySelector('#sbm-open-file-search')?.addEventListener('click', () => {
      fileSearchOpen = !fileSearchOpen;
      if (fileSearchOpen) {
        backupPanelOpen = false;
        layoutEditorOpen = false;
      }
      renderMobileShell();
      if (fileSearchOpen) {
        setTimeout(() => shell.querySelector('#sbm-file-search-input')?.focus(), 40);
      }
    });
    shell.querySelector('#sbm-file-search-close')?.addEventListener('click', () => {
      fileSearchOpen = false;
      renderMobileShell();
    });
    if (fileSearchOpen) {
      const fsInp = shell.querySelector('#sbm-file-search-input');
      renderMobileFileSearchResults(fileSearchQuery);
      fsInp?.addEventListener('input', () => {
        fileSearchQuery = fsInp.value;
        if (fileSearchDebounceTimer) clearTimeout(fileSearchDebounceTimer);
        fileSearchDebounceTimer = setTimeout(() => renderMobileFileSearchResults(fileSearchQuery), 180);
      });
      fsInp?.addEventListener('keydown', (e) => {
        if (e.key === 'Escape') {
          fileSearchOpen = false;
          renderMobileShell();
        }
      });
    }

    shell.querySelector('#sbm-open-syntax-guide')?.addEventListener('click', () => {
      if (global.BrainSyntaxGuide?.open) {
        global.BrainSyntaxGuide.open();
      }
    });

    shell.querySelector('#sbm-open-reverse')?.addEventListener('click', () => {
      if (global.BrainAppSchedule?.openReverseSchedule) {
        global.BrainAppSchedule.openReverseSchedule();
      }
    });

    shell.querySelector('#sbm-fs-down')?.addEventListener('click', () => {
      global.BrainFontScale?.step?.(-1);
      renderMobileShell();
    });
    shell.querySelector('#sbm-fs-up')?.addEventListener('click', () => {
      global.BrainFontScale?.step?.(1);
      renderMobileShell();
    });
    shell.querySelector('#sbm-fs-reset')?.addEventListener('click', () => {
      global.BrainFontScale?.reset?.();
      renderMobileShell();
    });

    // Mobile Today / Tomorrow toggles & move-to-tomorrow/today buttons
    shell.querySelectorAll('[data-m-td-day]').forEach((btn) => {
      btn.addEventListener('click', (e) => {
        e.stopPropagation();
        const next = Number(btn.dataset.mTdDay || 0) === 1 ? 1 : 0;
        if (mobTodayDayOffset !== next) {
          mobTodayDayOffset = next;
          renderMobileShell();
        }
      });
    });
    shell.querySelectorAll('[data-m-tm-day]').forEach((btn) => {
      btn.addEventListener('click', (e) => {
        e.stopPropagation();
        const next = Number(btn.dataset.mTmDay || 0) === 1 ? 1 : 0;
        if (mobMemoDayOffset !== next) {
          mobMemoDayOffset = next;
          renderMobileShell();
        }
      });
    });
    shell.querySelectorAll('[data-m-move-day]').forEach((btn) => {
      btn.addEventListener('click', (e) => {
        e.stopPropagation();
        const docId = btn.dataset.mMoveDay;
        const targetOffset = Number(btn.dataset.mMoveOffset || 1) === 1 ? 1 : 0;
        const isMemo = btn.dataset.mMoveMemo === '1';
        const doc = Store.findNodeAndParent(docId)?.node;
        if (!doc) return;
        const targetYmd = shiftMobYmd(todayStr, targetOffset);
        Store.saveStateForUndo?.();
        Store.updateCardSchedule(doc, { startDate: targetYmd, endDate: targetYmd });
        if (isMemo) doc.dailyDate = targetYmd;
        if (targetOffset === 1 && doc.isTodayCore) Store.setCardTodayCore?.(doc, false);
        Store.touchNode(doc);
        Store.persistFS();
        global.BrainParaDashboard?.renderAll?.();
        renderMobileShell();
      });
    });
    shell.querySelector('#sbm-memo-add-form')?.addEventListener('submit', (e) => {
      e.preventDefault();
      const inp = shell.querySelector('#sbm-memo-add-inp');
      const v = String(inp?.value || '').trim();
      if (!v) return;
      const targetYmd = shiftMobYmd(todayStr, mobMemoDayOffset);
      quickCreateDoc({ title: v, role: 'N', forToday: true, targetDate: targetYmd });
      if (inp) inp.value = '';
      renderMobileShell();
      global.BrainParaDashboard?.renderAll?.();
    });

    // ---- Mobile 'focus-now' ADHD Focus Card Bindings ----
    shell.querySelectorAll('[data-mfn-open]').forEach((el) => {
      el.addEventListener('click', (e) => {
        e.stopPropagation();
        if (el.dataset.mfnOpen) openMobileDocReader(el.dataset.mfnOpen);
      });
    });
    shell.querySelectorAll('[data-mfn-start]').forEach((btn) => {
      btn.addEventListener('click', (e) => {
        e.stopPropagation();
        const docId = btn.dataset.mfnStart;
        const mins = Math.max(5, Number(btn.dataset.mfnMins || 30));
        if (mobFocusTimerDocId === docId && mobFocusTimerEndMs > Date.now()) {
          stopMobFocusTimer();
          renderMobileShell();
          return;
        }
        stopMobFocusTimer();
        const doc = Store.findNodeAndParent(docId)?.node;
        if (doc) {
          Store.setDocStatus?.(doc, 'doing');
          Store.touchNode(doc);
          Store.persistFS();
        }
        mobFocusTimerDocId = docId;
        mobFocusTimerEndMs = Date.now() + mins * 60 * 1000;
        mobFocusTimerInterval = setInterval(() => {
          const liveBtn = document.getElementById('sbm-fn-start-btn');
          const remSec = Math.max(0, Math.ceil((mobFocusTimerEndMs - Date.now()) / 1000));
          if (remSec <= 0) {
            stopMobFocusTimer();
            renderMobileShell();
            return;
          }
          if (liveBtn && liveBtn.dataset.mfnStart === mobFocusTimerDocId) {
            liveBtn.textContent = `⏸ ${String(Math.floor(remSec / 60)).padStart(2, '0')}:${String(remSec % 60).padStart(2, '0')}`;
            liveBtn.classList.add('is-running');
          }
        }, 1000);
        renderMobileShell();
        global.BrainParaDashboard?.renderAll?.();
      });
    });
    shell.querySelectorAll('[data-mfn-done]').forEach((btn) => {
      btn.addEventListener('click', (e) => {
        e.stopPropagation();
        const docId = btn.dataset.mfnDone;
        const doc = Store.findNodeAndParent(docId)?.node;
        if (!doc) return;
        if (mobFocusTimerDocId === docId) stopMobFocusTimer();
        Store.saveStateForUndo?.();
        if (Store.setDocStatus) {
          Store.setDocStatus(doc, 'done', { silent: true });
        } else {
          doc.completed = true;
          doc.completedAt = Date.now();
          doc.status = 'done';
        }
        Store.touchNode(doc);
        Store.persistFS();
        Store.notifyDocCompletionChanged?.(doc);
        renderMobileShell();
        global.BrainParaDashboard?.renderAll?.();
      });
    });
    shell.querySelectorAll('[data-mfn-defer]').forEach((btn) => {
      btn.addEventListener('click', (e) => {
        e.stopPropagation();
        const docId = btn.dataset.mfnDefer;
        const doc = Store.findNodeAndParent(docId)?.node;
        if (!doc) return;
        if (mobFocusTimerDocId === docId) stopMobFocusTimer();
        const idx = mobFocusDeferredOrder.indexOf(docId);
        if (idx >= 0) mobFocusDeferredOrder.splice(idx, 1);
        mobFocusDeferredOrder.push(docId);
        renderMobileShell();
      });
    });
    shell.querySelectorAll('[data-mfn-tomorrow]').forEach((btn) => {
      btn.addEventListener('click', (e) => {
        e.stopPropagation();
        const docId = btn.dataset.mfnTomorrow;
        const doc = Store.findNodeAndParent(docId)?.node;
        if (!doc) return;
        if (mobFocusTimerDocId === docId) stopMobFocusTimer();
        const tmrYmd = shiftMobYmd(todayStr, 1);
        Store.saveStateForUndo?.();
        Store.updateCardSchedule(doc, { startDate: tmrYmd, endDate: tmrYmd });
        if (doc.isTodayCore) Store.setCardTodayCore?.(doc, false);
        Store.touchNode(doc);
        Store.persistFS();
        renderMobileShell();
        global.BrainParaDashboard?.renderAll?.();
      });
    });
    shell.querySelectorAll('[data-mfn-promote]').forEach((row) => {
      row.addEventListener('click', () => {
        const docId = row.dataset.mfnPromote;
        if (!docId) return;
        const idx = mobFocusDeferredOrder.indexOf(docId);
        if (idx >= 0) mobFocusDeferredOrder.splice(idx, 1);
        const heroEl = shell.querySelector('[data-mfn-hero-id]');
        const curHeroId = heroEl?.dataset?.mfnHeroId || '';
        if (curHeroId && curHeroId !== docId) {
          const hi = mobFocusDeferredOrder.indexOf(curHeroId);
          if (hi >= 0) mobFocusDeferredOrder.splice(hi, 1);
          mobFocusDeferredOrder.push(curHeroId);
        }
        renderMobileShell();
      });
    });
    shell.querySelector('#sbm-fn-toggle-rest')?.addEventListener('click', () => {
      mobFocusRestExpanded = !mobFocusRestExpanded;
      renderMobileShell();
    });
    shell.querySelector('#sbm-open-auth')?.addEventListener('click', openMobileAuthModal);
    shell.querySelector('#sbm-banner-cfg')?.addEventListener('click', openMobileAuthModal);
    shell.querySelector('#sbm-banner-login')?.addEventListener('click', () => {
      const cfg = global.BrainAppAuth?.getFirebaseConfig?.();
      if (!global.BrainAuth?.isConfigComplete?.(cfg)) {
        openMobileAuthModal();
        return;
      }
      if (global.BrainAppAuth?.login) {
        global.BrainAppAuth.login();
      } else {
        openMobileAuthModal();
      }
    });
    shell.querySelector('#sbm-toggle-backup')?.addEventListener('click', () => {
      backupPanelOpen = !backupPanelOpen;
      if (backupPanelOpen) layoutEditorOpen = false;
      renderMobileShell();
    });
    shell.querySelector('#sbm-backup-close')?.addEventListener('click', () => {
      backupPanelOpen = false;
      renderMobileShell();
    });
    shell.querySelector('#sbm-export-json')?.addEventListener('click', () => {
      if (global.BrainAppAuth?.exportBackupJson) {
        global.BrainAppAuth.exportBackupJson();
      } else {
        document.getElementById('btn-export-json')?.click();
      }
    });
    shell.querySelector('#sbm-import-json')?.addEventListener('click', () => {
      shell.querySelector('#sbm-import-json-input')?.click();
    });
    shell.querySelector('#sbm-import-json-input')?.addEventListener('change', async (e) => {
      const file = e.target.files?.[0];
      if (!file) return;
      if (global.BrainAppAuth?.importBackupJsonFile) {
        await global.BrainAppAuth.importBackupJsonFile(file);
      }
      e.target.value = '';
      backupPanelOpen = false;
      renderMobileShell();
    });
    shell.querySelector('#sbm-drive-export')?.addEventListener('click', () => {
      if (!authUser) {
        openMobileAuthModal();
        return;
      }
      global.BrainAppAuth?.exportDrive?.();
    });
    shell.querySelector('#sbm-drive-import')?.addEventListener('click', () => {
      if (!authUser) {
        openMobileAuthModal();
        return;
      }
      global.BrainAppAuth?.importDrive?.();
    });
    shell.querySelector('#sbm-drive-daily-bak')?.addEventListener('click', () => {
      if (!authUser) {
        openMobileAuthModal();
        return;
      }
      global.BrainAppAuth?.runDriveDailyBackup?.();
    });
    shell.querySelector('#sbm-drive-weekly-bak')?.addEventListener('click', () => {
      if (!authUser) {
        openMobileAuthModal();
        return;
      }
      global.BrainAppAuth?.runDriveWeeklyBackup?.();
    });
    shell.querySelector('#sbm-toggle-layout')?.addEventListener('click', () => {
      layoutEditorOpen = !layoutEditorOpen;
      if (layoutEditorOpen) backupPanelOpen = false;
      renderMobileShell();
    });
    shell.querySelector('#sbm-ai-antilate-btn')?.addEventListener('click', () => {
      global.BrainManagerAI?.open?.({
        prefill: '내일 오전 9시 [장소] 일정이 있고 [출발지]에서 출발해. 늦지 않게 예비시간 포함 출발·준비·전날 취침 시간까지 역산해서 일정 등록 제안해줘.'
      });
    });
    shell.querySelector('#sbm-ai-inbox-clean-btn')?.addEventListener('click', () => {
      global.BrainManagerAI?.open?.({ openInboxClean: true });
    });
    shell.querySelector('#sbm-switch-desktop')?.addEventListener('click', () => setMobileMode(false));
    shell.querySelectorAll('[data-m-inbox-tab]').forEach((b) => {
      b.addEventListener('click', () => {
        inboxSubTab = b.dataset.mInboxTab || 'unassigned';
        renderMobileShell();
      });
    });
    shell.querySelectorAll('[data-m-tab]').forEach((b) => {
      b.addEventListener('click', () => {
        activeTab = b.dataset.mTab || 'all';
        renderMobileShell();
      });
    });

    // ---- Mobile Routine Box handlers ----
    shell.querySelector('#sbm-routine-sync-gcal')?.addEventListener('click', async () => {
      if (global.BrainGoogleCalendar?.syncRoutinesToGoogleCalendar) {
        await global.BrainGoogleCalendar.syncRoutinesToGoogleCalendar({ interactive: true, showToast: true, force: false });
        renderMobileShell();
      }
    });
    shell.querySelectorAll('[data-m-rmove]').forEach((btn) => {
      btn.addEventListener('click', (e) => {
        e.stopPropagation();
        const [docId, dir] = String(btn.dataset.mRmove || '').split('::');
        const idx = routineDocs.findIndex((d) => d.id === docId);
        if (idx < 0) return;
        const target = dir === 'up' ? routineDocs[idx - 1] : routineDocs[idx + 1];
        if (!target) return;
        if (Engine?.reorderRoutineDocs?.(allDocs, docId, target.id, dir === 'down')) {
          renderMobileShell();
          global.BrainParaDashboard?.renderAll?.();
        }
      });
    });
    let mobDragRoutineId = null;
    shell.querySelectorAll('.sbm-routine-card[data-m-rdoc]').forEach((card) => {
      const rId = card.dataset.mRdoc;
      card.addEventListener('dragstart', (e) => {
        mobDragRoutineId = rId;
        card.classList.add('is-dragging');
        e.dataTransfer.effectAllowed = 'move';
        try { e.dataTransfer.setData('text/plain', rId); } catch (_) {}
      });
      card.addEventListener('dragover', (e) => {
        if (!mobDragRoutineId || mobDragRoutineId === rId) return;
        e.preventDefault();
        const rect = card.getBoundingClientRect();
        const isAfter = (e.clientY - rect.top) >= rect.height / 2;
        card.classList.toggle('is-drop-before', !isAfter);
        card.classList.toggle('is-drop-after', isAfter);
      });
      card.addEventListener('dragleave', () => card.classList.remove('is-drop-before', 'is-drop-after'));
      card.addEventListener('drop', (e) => {
        if (!mobDragRoutineId || mobDragRoutineId === rId) return;
        e.preventDefault();
        const rect = card.getBoundingClientRect();
        const isAfter = (e.clientY - rect.top) >= rect.height / 2;
        const fromId = mobDragRoutineId;
        mobDragRoutineId = null;
        if (Engine?.reorderRoutineDocs?.(allDocs, fromId, rId, isAfter)) {
          renderMobileShell();
          global.BrainParaDashboard?.renderAll?.();
        }
      });
      card.addEventListener('dragend', () => {
        mobDragRoutineId = null;
        shell.querySelectorAll('.sbm-routine-card.is-dragging, .sbm-routine-card.is-drop-before, .sbm-routine-card.is-drop-after')
          .forEach((el) => el.classList.remove('is-dragging', 'is-drop-before', 'is-drop-after'));
      });
    });

    // ---- Mobile Today Tasks L1->L2->L3 grouping handlers ----
    shell.querySelector('#sbm-today-group-toggle')?.addEventListener('click', (e) => {
      e.stopPropagation();
      saveTodayProjGroupMode(!loadTodayProjGroupMode());
      renderMobileShell();
    });
    shell.querySelectorAll('[data-m-tg-toggle]').forEach((el) => {
      el.addEventListener('click', (e) => {
        e.stopPropagation();
        const gid = el.dataset.mTgToggle;
        if (!gid) return;
        const set = loadTodayProjGroupCollapsedSet();
        if (set.has(gid)) set.delete(gid);
        else set.add(gid);
        saveTodayProjGroupCollapsedSet(set);
        renderMobileShell();
      });
    });
    shell.querySelectorAll('[data-m-rday]').forEach((btn) => {
      btn.addEventListener('click', (e) => {
        e.stopPropagation();
        const [docId, ymd] = String(btn.dataset.mRday || '').split('::');
        const doc = Store.findNodeAndParent(docId)?.node;
        if (!doc || !ymd) return;
        global.BrainViewEngine?.toggleRoutineCheckedOnDate?.(doc, ymd);
        global.BrainAppAuth?.scheduleDriveSync?.();
        renderMobileShell();
      });
    });
    shell.querySelector('#sbm-routine-add-form')?.addEventListener('submit', (e) => {
      e.preventDefault();
      const inp = shell.querySelector('#sbm-routine-add-inp');
      const title = String(inp?.value || '').trim();
      if (!title) return;
      const doc = createMobileDoc({ title, role: 'T', kind: 'task', startDate: '', endDate: '' });
      if (doc) {
        doc.icon = '🔁';
        doc.startTime = '08:00';
        doc.coreTime = '08:00';
        doc.routine = {
          enabled: true,
          days: [1, 2, 3, 4, 5],
          time: '08:00',
          checkedDates: {},
          lastCompletedDate: '',
          calendarSyncedUntil: '',
          gcalSeriesIds: []
        };
        Store.touchNode(doc);
        Store.persistFS();
        global.BrainGoogleCalendar?.syncRoutinesToGoogleCalendar?.({ interactive: false, targetDoc: doc, showToast: false, force: true });
      }
      if (inp) inp.value = '';
      renderMobileShell();
    });

    // ---- Layout Editor bindings ----
    shell.querySelector('#sbm-le-reset')?.addEventListener('click', () => {
      saveMobileLayout(DEFAULT_MOBILE_MODULES.map((m) => ({ ...m })));
      renderMobileShell();
    });
    shell.querySelectorAll('[data-mle-vis]').forEach((chk) => {
      chk.addEventListener('change', () => {
        const cur = loadMobileLayout();
        const item = cur.find((x) => x.id === chk.dataset.mleVis);
        if (item) item.visible = chk.checked;
        saveMobileLayout(cur);
        renderMobileShell();
      });
    });
    shell.querySelectorAll('[data-mle-up]').forEach((btn) => {
      btn.addEventListener('click', () => {
        const idx = Number(btn.dataset.mleUp);
        const cur = loadMobileLayout();
        if (idx > 0 && idx < cur.length) {
          [cur[idx - 1], cur[idx]] = [cur[idx], cur[idx - 1]];
          saveMobileLayout(cur);
          renderMobileShell();
        }
      });
    });
    shell.querySelectorAll('[data-mle-dn]').forEach((btn) => {
      btn.addEventListener('click', () => {
        const idx = Number(btn.dataset.mleDn);
        const cur = loadMobileLayout();
        if (idx >= 0 && idx < cur.length - 1) {
          [cur[idx], cur[idx + 1]] = [cur[idx + 1], cur[idx]];
          saveMobileLayout(cur);
          renderMobileShell();
        }
      });
    });

    // ---- View Options ("보기 속성") bindings ----
    shell.querySelectorAll('[data-m-toggle-opts]').forEach((btn) => {
      btn.addEventListener('click', () => {
        const k = btn.dataset.mToggleOpts;
        openOptsPanel = (openOptsPanel === k) ? '' : k;
        renderMobileShell();
      });
    });
    shell.querySelectorAll('[data-m-opt-group]').forEach((chk) => {
      chk.addEventListener('change', () => {
        const grp = chk.dataset.mOptGroup;
        const key = chk.dataset.mOptKey;
        const map = {
          top3: [TOP3_OPTS_KEY, DEFAULT_TOP3_OPTS],
          today: [TODAY_TASK_OPTS_KEY, DEFAULT_TODAY_TASK_OPTS],
          inbox: [INBOX_OPTS_KEY, DEFAULT_INBOX_OPTS],
          projects: [PROJ_OPTS_KEY, DEFAULT_PROJ_OPTS]
        };
        const pair = map[grp];
        if (!pair) return;
        const cur = loadJsonOpts(pair[0], pair[1]);
        cur[key] = chk.checked;
        saveJsonOpts(pair[0], cur);
        renderMobileShell();
      });
    });

    // ---- Mobile Today Tasks hierarchical project filter bindings ----
    shell.querySelectorAll('input[data-m-tpf-indet="1"]').forEach((chk) => { chk.indeterminate = true; });
    shell.querySelectorAll('[data-m-tpf-toggle]').forEach((btn) => {
      btn.addEventListener('click', (e) => {
        e.stopPropagation();
        const pid = btn.dataset.mTpfToggle;
        if (!pid) return;
        if (mobileTodayProjCollapsed.has(pid)) mobileTodayProjCollapsed.delete(pid);
        else mobileTodayProjCollapsed.add(pid);
        mobileTodayProjTopOnly = false;
        renderMobileShell();
      });
    });
    shell.querySelectorAll('[data-m-tpf-top-only]').forEach((btn) => {
      btn.addEventListener('click', (e) => {
        e.stopPropagation();
        mobileTodayProjTopOnly = !mobileTodayProjTopOnly;
        mobileTodayProjCollapsed.clear();
        if (mobileTodayProjTopOnly) {
          const tree = buildMobileTodayProjTree(activeProjects, todayDocs);
          tree.ordered.forEach(({ proj }) => {
            if ((tree.childrenMap.get(proj.id) || []).length > 0) mobileTodayProjCollapsed.add(proj.id);
          });
        }
        renderMobileShell();
      });
    });
    shell.querySelectorAll('[data-m-tpf-reset]').forEach((btn) => {
      btn.addEventListener('click', (e) => {
        e.stopPropagation();
        saveTodayProjFilterSet(new Set());
        renderMobileShell();
      });
    });
    shell.querySelectorAll('[data-m-tpf-remove-chip]').forEach((btn) => {
      btn.addEventListener('click', (e) => {
        e.stopPropagation();
        const set = loadTodayProjFilterSet();
        const pid = btn.dataset.mTpfRemoveChip;
        if (pid) set.delete(pid);
        saveTodayProjFilterSet(set);
        renderMobileShell();
      });
    });
    shell.querySelectorAll('[data-m-tpf-color]').forEach((inp) => {
      inp.addEventListener('click', (e) => e.stopPropagation());
      inp.addEventListener('change', (e) => {
        e.stopPropagation();
        const pid = inp.dataset.mTpfColor;
        const color = inp.value;
        if (!pid || !color) return;
        Store.updateParaEntity(pid, { color });
        renderMobileShell();
        global.BrainParaDashboard?.renderAll?.();
      });
    });
    shell.querySelectorAll('[data-m-tpf-chk]').forEach((chk) => {
      chk.addEventListener('change', (e) => {
        e.stopPropagation();
        const set = loadTodayProjFilterSet();
        const pid = chk.dataset.mTpfChk;
        const lv = Number(chk.dataset.mTpfLevel || 0);
        if (!pid) return;
        if (pid === '__UNASSIGNED__') {
          if (chk.checked) set.add(pid);
          else set.delete(pid);
        } else if (lv === 1) {
          const tree = buildMobileTodayProjTree(activeProjects, todayDocs);
          const desc = tree.descendantsMap.get(pid) || [];
          if (chk.checked) {
            set.add(pid);
            desc.forEach((cid) => set.add(cid));
          } else {
            set.delete(pid);
            desc.forEach((cid) => set.delete(cid));
          }
        } else {
          if (chk.checked) set.add(pid);
          else set.delete(pid);
        }
        saveTodayProjFilterSet(set);
        renderMobileShell();
      });
    });

    // ---- Supabase External daily_cards + FR-01..FR-05 Mobile Controls ----
    shell.querySelector('#sbm-collapse-all-btn')?.addEventListener('click', (e) => {
      e.stopPropagation();
      const Ext = global.BrainExternalAppSync;
      if (!Ext) return;
      Ext.setAllTodaySectionsCollapsed(!Ext.areAllTodaySectionsCollapsed());
      renderMobileShell();
    });
    shell.querySelectorAll('[data-m-ext-view]').forEach((btn) => {
      btn.addEventListener('click', (e) => {
        e.stopPropagation();
        const Ext = global.BrainExternalAppSync;
        if (!Ext) return;
        Ext.updateSettings({ externalViewMode: btn.dataset.mExtView === 'timeline' ? 'timeline' : 'group_by_app' });
        renderMobileShell();
      });
    });
    shell.querySelectorAll('[data-m-sec-toggle]').forEach((head) => {
      head.addEventListener('click', (e) => {
        if (e.target.closest('button, input, select, label, .sb-day-seg')) return;
        const Ext = global.BrainExternalAppSync;
        if (!Ext) return;
        Ext.toggleTodaySectionCollapsed(head.dataset.mSecToggle);
        renderMobileShell();
      });
    });
    shell.querySelectorAll('[data-m-ext-group-focus]').forEach((btn) => {
      btn.addEventListener('click', (e) => {
        e.stopPropagation();
        const Ext = global.BrainExternalAppSync;
        const appId = btn.dataset.mExtGroupFocus;
        if (!Ext?.toggleAppGroupFocus || !appId) return;
        Ext.toggleAppGroupFocus(appId);
        renderMobileShell();
        global.BrainParaDashboard?.renderAll?.();
      });
    });
    shell.querySelectorAll('[data-m-focus-ext-app]').forEach((el) => {
      el.addEventListener('click', (e) => {
        e.stopPropagation();
        const Ext = global.BrainExternalAppSync;
        const appId = el.dataset.mFocusExtApp;
        if (!appId) return;
        Ext?.setTodaySectionCollapsed?.('externalApps', false);
        Ext?.updateAppRegistry?.(appId, { collapsed: false });
        if (Ext?.getSettings?.().externalViewMode === 'timeline') {
          Ext.updateSettings({ externalViewMode: 'group_by_app' });
        }
        activeTab = 'all';
        renderMobileShell();
        setTimeout(() => {
          const target = shell.querySelector(`[data-m-ext-group="${appId}"]`);
          if (target) {
            target.scrollIntoView({ behavior: 'smooth', block: 'center' });
            target.classList.add('sb-pulse-highlight');
            setTimeout(() => target.classList.remove('sb-pulse-highlight'), 1600);
          }
        }, 80);
      });
    });
    shell.querySelectorAll('[data-m-ext-group-toggle]').forEach((head) => {
      head.addEventListener('click', (e) => {
        if (e.target.closest('[data-m-ext-group-focus]')) return;
        e.stopPropagation();
        const Ext = global.BrainExternalAppSync;
        if (!Ext) return;
        Ext.toggleAppGroupCollapsed(head.dataset.mExtGroupToggle);
        renderMobileShell();
      });
    });
    shell.querySelector('#sbm-ext-refresh-btn')?.addEventListener('click', async (e) => {
      e.stopPropagation();
      const Supa = global.BrainSupabaseDailyCards;
      if (!Supa) return;
      await Supa.fetchTodayCards({ force: true, silent: true });
      renderMobileShell();
    });
    shell.querySelectorAll('[data-m-supa-id]').forEach((row) => {
      const Supa = global.BrainSupabaseDailyCards;
      const Ext = global.BrainExternalAppSync;
      const cardId = row.dataset.mSupaId;
      const card = Supa?.getCardById?.(cardId);
      if (!Supa || !card) return;
      row.querySelector('[data-m-supa-act="toggle"]')?.addEventListener('click', async (e) => {
        e.stopPropagation();
        if (Ext?.completeExternalCard) {
          const res = await Ext.completeExternalCard(card);
          if (!res?.ok && !res?.queued && !res?.modalOpened) {
            quickMemoToast = `⚠️ Supabase 동기화 실패`;
          }
          renderMobileShell();
        } else {
          const res = await Supa.toggleCardStatus(cardId);
          if (!res?.ok) {
            quickMemoToast = `⚠️ Supabase 동기화 실패`;
            renderMobileShell();
          }
        }
      });
      const openFn = (e) => {
        e.stopPropagation();
        if (Supa.isSafeDeepLink?.(card.deep_link)) Supa.openDeepLink(card);
      };
      row.querySelector('[data-m-supa-act="deeplink"]')?.addEventListener('click', openFn);
      row.querySelector('[data-m-supa-act="open"]')?.addEventListener('click', openFn);
    });

    // ---- Quick Memo (4 buttons: 수신함 / 오늘할일 / 자료 / 장소) ----
    const attachMention = global.BrainProjectMention?.attach || global.BrainParaDashboard?.attachProjectMentionAutocomplete;
    if (attachMention) {
      attachMention(shell.querySelector('#sbm-qm-text'));
      attachMention(shell.querySelector('#sbm-qm-loc'), { locationOnly: true });
      attachMention(shell.querySelector('#sbm-core-add-inp'));
      attachMention(shell.querySelector('#sbm-today-add-inp'));
      attachMention(shell.querySelector('#sbm-memo-add-inp'));
    }

    const saveQuickMemo = (role, forToday, label) => {
      const val = String(shell.querySelector('#sbm-qm-text')?.value || '').trim();
      const locVal = String(shell.querySelector('#sbm-qm-loc')?.value || '').trim();
      if (!val) return;
      quickCreateDoc({ title: val.split('\n')[0].slice(0, 50), body: val, role, forToday, location: locVal });
      quickMemoToast = `✓ ${label}`;
      renderMobileShell();
      setTimeout(() => {
        quickMemoToast = '';
        const el = document.querySelector('.sbm-toast-pill');
        if (el) el.remove();
      }, 2200);
    };
    shell.querySelector('#sbm-qm-inbox')?.addEventListener('click', () => saveQuickMemo('N', false, '수신함(메모) 저장됨'));
    shell.querySelector('#sbm-qm-today')?.addEventListener('click', () => saveQuickMemo('T', true, '오늘할일 저장됨'));
    shell.querySelector('#sbm-qm-res')?.addEventListener('click', () => saveQuickMemo('N', true, '오늘 메모로 저장됨'));
    shell.querySelector('#sbm-qm-place')?.addEventListener('click', () => saveQuickMemo('L', false, '저장 장소로 등록됨'));

    shell.querySelector('#sbm-core-add-form')?.addEventListener('submit', (e) => {
      e.preventDefault();
      const val = String(shell.querySelector('#sbm-core-add-inp')?.value || '').trim();
      if (!val) return;
      quickCreateDoc({ title: val, role: 'T', isCore: coreDocs.length < 3, forToday: true });
      renderMobileShell();
    });
    shell.querySelector('#sbm-today-add-form')?.addEventListener('submit', (e) => {
      e.preventDefault();
      const val = String(shell.querySelector('#sbm-today-add-inp')?.value || '').trim();
      if (!val) return;
      const targetYmd = shiftMobYmd(todayStr, mobTodayDayOffset);
      quickCreateDoc({ title: val, role: 'T', isCore: false, forToday: true, targetDate: targetYmd });
      renderMobileShell();
    });

    // ---- Card Actions & Card Properties ----
    shell.querySelectorAll('[data-m-done]').forEach((btn) => {
      btn.addEventListener('click', (e) => {
        e.stopPropagation();
        const doc = Store.findNodeAndParent(btn.dataset.mDone)?.node;
        if (!doc) return;
        doc.completed = !doc.completed;
        doc.completedAt = doc.completed ? Date.now() : 0;
        doc.status = doc.completed ? 'done' : 'todo';
        Store.touchNode(doc);
        Store.persistFS();
        Store.notifyDocCompletionChanged?.(doc);
        renderMobileShell();
      });
    });
    shell.querySelectorAll('[data-m-open]').forEach((el) => {
      el.addEventListener('click', (e) => {
        e.stopPropagation();
        const docId = el.dataset.mOpen;
        if (docId) openMobileDocReader(docId);
      });
    });
    shell.querySelectorAll('[data-m-today]').forEach((btn) => {
      btn.addEventListener('click', (e) => {
        e.stopPropagation();
        const doc = Store.findNodeAndParent(btn.dataset.mToday)?.node;
        if (!doc) return;
        Store.setCardRole(doc, 'T');
        Store.updateCardSchedule(doc, { startDate: todayStr, endDate: todayStr });
        renderMobileShell();
      });
    });

    // ---- Project Fold & Project Properties ----
    shell.querySelectorAll('[data-m-proj-fold]').forEach((btn) => {
      btn.addEventListener('click', (e) => {
        e.stopPropagation();
        const pid = btn.dataset.mProjFold;
        const set = loadCollapsedProjSet();
        if (set.has(pid)) set.delete(pid);
        else set.add(pid);
        saveCollapsedProjSet(set);
        renderMobileShell();
      });
    });
    shell.querySelectorAll('[data-m-proj]').forEach((el) => {
      el.addEventListener('click', (e) => {
        if (e.target.closest('[data-m-proj-fold]')) return;
        const proj = Store.findParaEntity?.(el.dataset.mProj) || Store.findNodeAndParent(el.dataset.mProj)?.node;
        if (proj) openProjectPropsSafe(proj);
      });
    });

    // ---- Gantt Chart bindings ----
    shell.querySelector('#sbm-gantt-proj-sel')?.addEventListener('change', (e) => {
      ganttProjFilter = e.target.value || '';
      renderMobileShell();
    });
    shell.querySelector('#sbm-gantt-lv-sel')?.addEventListener('change', (e) => {
      ganttMaxLevel = Number(e.target.value) || 99;
      renderMobileShell();
    });
    shell.querySelector('#sbm-gantt-range-sel')?.addEventListener('change', (e) => {
      ganttRangeDays = Number(e.target.value) || 14;
      renderMobileShell();
    });
    shell.querySelectorAll('[data-m-gantt-id]').forEach((row) => {
      row.addEventListener('click', () => {
        const id = row.dataset.mGanttId;
        const kind = row.dataset.mGanttKind;
        const node = Store.findNodeAndParent(id)?.node;
        if (!node) return;
        if (kind === 'project') openProjectPropsSafe(node);
        else openCardPropsSafe(node);
      });
    });

    // ---- Wiki Search & Built-in Reader ----
    const wikiSearchEl = shell.querySelector('#sbm-wiki-search');
    if (wikiSearchEl) {
      wikiSearchEl.addEventListener('input', () => {
        wikiSearchQuery = wikiSearchEl.value;
        renderMobileShell();
        const nextEl = shell.querySelector('#sbm-wiki-search');
        if (nextEl) { nextEl.focus(); nextEl.setSelectionRange(nextEl.value.length, nextEl.value.length); }
      });
    }
    shell.querySelectorAll('[data-m-wcat]').forEach((btn) => {
      btn.addEventListener('click', () => {
        wikiCatTab = btn.dataset.mWcat || 'resources';
        savedWikiListScrollTop = 0;
        renderMobileShell();
      });
    });
    shell.querySelectorAll('[data-m-wiki]').forEach((btn) => {
      btn.addEventListener('click', () => {
        const page = global.BrainWiki?.findPageById?.(btn.dataset.mWiki);
        if (page) openMobileWikiReader(page, false);
      });
    });

    // ---- Markdown Search, Local File Open & Built-in Reader ----
    const mdSearchEl = shell.querySelector('#sbm-md-search');
    if (mdSearchEl) {
      mdSearchEl.addEventListener('input', () => {
        mdSearchQuery = mdSearchEl.value;
        renderMobileShell();
        const nextEl = shell.querySelector('#sbm-md-search');
        if (nextEl) { nextEl.focus(); nextEl.setSelectionRange(nextEl.value.length, nextEl.value.length); }
      });
    }
    shell.querySelector('#sbm-new-md-btn')?.addEventListener('click', () => {
      const doc = quickCreateDoc({ title: `새 메모 ${todayStr}`, role: 'S', forToday: false });
      if (doc) openMobileDocReader(doc, true);
    });
    shell.querySelectorAll('[data-m-open-md]').forEach((btn) => {
      btn.addEventListener('click', () => {
        const doc = Store.findNodeAndParent(btn.dataset.mOpenMd)?.node;
        if (doc) openMobileDocReader(doc, false);
      });
    });
    shell.querySelector('#sbm-md-file-input')?.addEventListener('change', (e) => {
      const file = e.target.files?.[0];
      if (!file) return;
      const reader = new FileReader();
      reader.onload = () => {
        readerState = {
          kind: 'local-md',
          id: null,
          title: file.name.replace(/\.md$/i, ''),
          content: String(reader.result || ''),
          editing: false,
          history: []
        };
        renderMobileShell();
      };
      reader.readAsText(file, 'utf-8');
    });

    // ---- Built-in Reader / Editor Overlay bindings ----
    if (readerState) {
      const bindWikiLinksInPreview = (rootEl) => {
        if (!rootEl) return;
        rootEl.querySelectorAll('[data-m-wiki-title]').forEach((a) => {
          a.addEventListener('click', (e) => {
            e.preventDefault();
            const title = a.dataset.mWikiTitle;
            const page = global.BrainWiki?.findPageByTitle?.(title);
            if (page) {
              openMobileWikiReader(page, true);
            } else {
              const doc = global.BrainWiki?.findDocNodeByTitle?.(title);
              if (doc) openMobileDocReader(doc, false);
            }
          });
        });
      };

      shell.querySelector('#sbm-reader-back')?.addEventListener('click', () => {
        if (readerState.history && readerState.history.length > 0) {
          readerState = readerState.history.pop();
          renderMobileShell();
        } else {
          readerState = null;
          renderMobileShell();
          restoreMobileScroll();
        }
      });

      shell.querySelectorAll('[data-m-rmode]').forEach((btn) => {
        btn.addEventListener('click', () => {
          const ta = shell.querySelector('#sbm-reader-editor');
          if (ta) readerState.content = ta.value;
          readerState.mode = btn.dataset.mRmode || 'view';
          renderMobileShell();
        });
      });

      // Live Preview sync while typing in split mode
      const editorTa = shell.querySelector('#sbm-reader-editor');
      const livePrev = shell.querySelector('#sbm-reader-live-preview');
      if (editorTa) {
        editorTa.addEventListener('input', () => {
          readerState.content = editorTa.value;
          if (livePrev) {
            livePrev.innerHTML = renderSimpleMarkdown(editorTa.value);
            bindWikiLinksInPreview(livePrev);
          }
        });
      }

      // Formatting toolbar buttons
      shell.querySelectorAll('[data-m-fmt]').forEach((btn) => {
        btn.addEventListener('click', () => {
          const ta = shell.querySelector('#sbm-reader-editor');
          if (!ta) return;
          const start = ta.selectionStart || 0;
          const end = ta.selectionEnd || 0;
          const sel = ta.value.slice(start, end);
          const kind = btn.dataset.mFmt;
          let ins = sel;
          if (kind === 'h1') ins = `\n# ${sel || '제목'}`;
          else if (kind === 'h2') ins = `\n## ${sel || '소제목'}`;
          else if (kind === 'bold') ins = `**${sel || '강조'}**`;
          else if (kind === 'chk') ins = `\n- [ ] ${sel || '할일'}`;
          else if (kind === 'ul') ins = `\n- ${sel || '항목'}`;
          else if (kind === 'tbl') ins = `\n| 항목 | 내용 |\n|---|---|\n| ${sel || '값1'} | 값2 |\n`;
          else if (kind === 'wiki') ins = `[[${sel || '문서명'}]]`;
          ta.value = ta.value.slice(0, start) + ins + ta.value.slice(end);
          readerState.content = ta.value;
          ta.focus();
          ta.setSelectionRange(start + ins.length, start + ins.length);
          if (livePrev) {
            livePrev.innerHTML = renderSimpleMarkdown(ta.value);
            bindWikiLinksInPreview(livePrev);
          }
        });
      });

      const readerLocInp = shell.querySelector('#sbm-reader-location');
      if (readerLocInp && attachMention) {
        attachMention(readerLocInp, { locationOnly: true });
      }
      const persistReaderLocation = (silent = false) => {
        if (!readerLocInp || readerState.kind !== 'md' || !readerState.id) return;
        const doc = Store.findNodeAndParent(readerState.id)?.node;
        if (!doc) return;
        const rawLoc = String(readerLocInp.value || '').trim();
        const resolved = (Store.getCardRole(doc) !== 'L' && rawLoc && Store.resolveSavedLocation)
          ? Store.resolveSavedLocation(rawLoc)
          : null;
        const nextLoc = resolved?.matched ? resolved.address : rawLoc;
        if (nextLoc !== String(doc.location || '').trim()) {
          doc.location = nextLoc;
          doc.geoLat = null;
          doc.geoLng = null;
          if (nextLoc && !doc.isSchedule && Store.getCardRole(doc) === 'T') doc.isSchedule = true;
          Store.touchNode(doc);
          Store.persistFS();
          global.BrainRouteWidget?.refreshMounted?.();
        }
        if (!silent) {
          const btn = shell.querySelector('#sbm-reader-loc-save');
          if (btn) {
            btn.textContent = '✓ 저장됨';
            setTimeout(() => { if (btn) btn.textContent = '저장'; }, 1400);
          }
        }
      };
      shell.querySelector('#sbm-reader-loc-save')?.addEventListener('click', () => persistReaderLocation(false));
      readerLocInp?.addEventListener('keydown', (ev) => {
        if (ev.key === 'Enter') {
          ev.preventDefault();
          persistReaderLocation(false);
          readerLocInp.blur();
        }
      });
      shell.querySelectorAll('[data-m-rloc-pick]').forEach((btn) => {
        btn.addEventListener('click', () => {
          const nm = String(btn.dataset.mRlocPick || '').trim();
          if (readerLocInp && nm) {
            readerLocInp.value = `![${nm}]`;
            persistReaderLocation(false);
          }
        });
      });

      shell.querySelector('#sbm-reader-props')?.addEventListener('click', () => {
        persistReaderLocation(true);
        if (readerState.kind === 'md' && readerState.id) {
          const doc = Store.findNodeAndParent(readerState.id)?.node;
          if (doc) openCardPropsSafe(doc);
        }
      });
      shell.querySelector('#sbm-reader-import')?.addEventListener('click', () => {
        const doc = quickCreateDoc({ title: readerState.title || `가져온 문서 ${todayStr}`, body: readerState.content, role: 'R', forToday: false });
        if (doc) {
          readerState.kind = 'md';
          readerState.id = doc.id;
          renderMobileShell();
        }
      });
      shell.querySelector('#sbm-reader-save')?.addEventListener('click', () => {
        persistReaderLocation(true);
        const ta = shell.querySelector('#sbm-reader-editor');
        const nextText = ta ? ta.value : readerState.content;
        readerState.content = nextText;
        if (readerState.kind === 'md' && readerState.id) {
          const doc = Store.findNodeAndParent(readerState.id)?.node;
          if (doc) {
            doc.summary = nextText;
            Store.touchNode(doc);
            Store.persistFS();
          }
        } else if (readerState.kind === 'wiki' && readerState.id) {
          const page = global.BrainWiki?.findPageById?.(readerState.id);
          if (page) {
            page.content = nextText;
            if ('summary' in page) page.summary = nextText;
            Store.touchNode(page);
            Store.persistFS();
          }
        }
        readerState.mode = 'view';
        renderMobileShell();
      });
      bindWikiLinksInPreview(shell.querySelector('#sbm-reader-overlay'));
    }

    // ---- Google Calendar mount & sync ----
    shell.querySelector('#sbm-gcal-sync-btn')?.addEventListener('click', async () => {
      if (!authUser) {
        openMobileAuthModal();
        return;
      }
      if (global.BrainGoogleCalendar?.syncTwoWayGoogleCalendar) {
        await global.BrainGoogleCalendar.syncTwoWayGoogleCalendar({
          onDone: () => renderMobileShell()
        });
      }
    });
    const gcalHost = shell.querySelector('#sbm-gcal-host');
    if (gcalHost && global.BrainGoogleCalendar?.renderDashboardCalendarWidget) {
      try {
        global.BrainGoogleCalendar.renderDashboardCalendarWidget(gcalHost, {
          onOpenFullCalendar: () => {
            activeTab = 'calendar';
            renderMobileShell({ resetScroll: true });
          }
        });
      } catch (e) {
        console.warn('[MobileGcal]', e);
      }
    }
    const routeHost = shell.querySelector('#sbm-route-host');
    if (routeHost && global.BrainRouteWidget?.renderRouteWidget) {
      try {
        global.BrainRouteWidget.renderRouteWidget(routeHost, {
          dateYmd: todayStr,
          compact: true
        });
      } catch (e) {
        console.warn('[MobileRoute]', e);
      }
    }
    const ganttHost = shell.querySelector('#sbm-gantt-unified-host');
    if (ganttHost && global.BrainParaDashboard?.renderUnifiedGantt) {
      try {
        global.BrainParaDashboard.renderUnifiedGantt(ganttHost, { mode: 'home' });
      } catch (e) {
        console.warn('[MobileGantt]', e);
      }
    }
    if (!opts?.resetScroll && (prevMainScrollTop > 0 || prevWinScrollY > 0)) {
      const nextMain = shell.querySelector('.sbm-main');
      if (nextMain && prevMainScrollTop > 0) nextMain.scrollTop = prevMainScrollTop;
      if (prevWinScrollY > 0) window.scrollTo(0, prevWinScrollY);
      requestAnimationFrame(() => {
        const nm = shell.querySelector('.sbm-main');
        if (nm && prevMainScrollTop > 0) nm.scrollTop = prevMainScrollTop;
        if (prevWinScrollY > 0) window.scrollTo(0, prevWinScrollY);
      });
    }
  }

  let iphone14Preview = false;
  let iphone14BarEl = null;

  function updateIphone14Scale() {
    if (!iphone14Preview) return;
    const availH = Math.max(480, window.innerHeight - 80);
    const availW = Math.max(360, window.innerWidth - 40);
    // iPhone 14 Pro 실제 논리 해상도: 393 × 852 (+ 베젤 24px)
    const scale = Math.min(1, availH / 880, availW / 425);
    document.documentElement.style.setProperty('--sbm-preview-scale', scale.toFixed(3));
  }

  function ensureIphone14Bar() {
    if (iphone14BarEl && document.body.contains(iphone14BarEl)) return iphone14BarEl;
    iphone14BarEl = document.createElement('div');
    iphone14BarEl.id = 'sbm-iphone14-bar';
    iphone14BarEl.className = 'sbm-iphone14-bar';
    iphone14BarEl.innerHTML = `
      <span>📱 iPhone 14 Pro 뷰 (393 × 852 · 1:1 비율)</span>
      <button type="button" id="sbm-iphone14-exit">✕ PC 뷰로 복귀 (Alt+M)</button>
    `;
    document.body.appendChild(iphone14BarEl);
    iphone14BarEl.querySelector('#sbm-iphone14-exit')?.addEventListener('click', () => {
      setIphone14Preview(false);
    });
    return iphone14BarEl;
  }

  function setIphone14Preview(enable) {
    setViewportMode(enable ? 'iphone14pro' : 'pc');
  }

  function installMobileLongPressToContextMenu(shell) {
    if (!document.body.dataset.sbmLongPressBound) {
      document.body.dataset.sbmLongPressBound = '1';
      let lpTimer1 = null;
      let lpTimer2 = null;
      let lpFired = false;
      let lpTarget = null;
      let startX = 0;
      let startY = 0;

      const cancelLp = () => {
        if (lpTimer1) { clearTimeout(lpTimer1); lpTimer1 = null; }
        if (lpTimer2) { clearTimeout(lpTimer2); lpTimer2 = null; }
        lpTarget = null;
      };

      const openDirectPropsForTarget = (targetEl) => {
        if (!targetEl) return false;
        const Store = global.BrainStore;
        const docEl = targetEl.closest?.('[data-m-doc], [data-m-open], [data-m-open-md], [data-doc-id], [data-tdoc]');
        const docId = docEl?.dataset?.mDoc || docEl?.dataset?.mOpen || docEl?.dataset?.mOpenMd || docEl?.dataset?.docId || docEl?.dataset?.tdoc || '';
        if (docId && Store) {
          const doc = Store.findNodeAndParent(docId)?.node;
          if (doc) {
            openCardPropsSafe(doc);
            return true;
          }
        }
        const projEl = targetEl.closest?.('[data-m-proj], [data-proj-id]');
        const projId = projEl?.dataset?.mProj || projEl?.dataset?.projId || '';
        if (projId && Store && global.BrainParaDashboard?.openProjectModal) {
          const proj = Store.findParaEntity?.(projId);
          if (proj) {
            global.BrainParaDashboard.openProjectModal(proj, 'project');
            return true;
          }
        }
        return false;
      };

      const startLp = (target, x, y) => {
        cancelLp();
        if (!target || target.closest('input, textarea, select, [contenteditable="true"]')) return;
        lpTarget = target;
        startX = x;
        startY = y;
        lpFired = false;

        // 1단계 (1초): PC 우클릭 컨텍스트 메뉴 열기
        lpTimer1 = setTimeout(() => {
          lpTimer1 = null;
          if (!lpTarget) return;
          lpFired = true;
          try { window.getSelection?.()?.removeAllRanges?.(); } catch (_) {}
          try { navigator.vibrate?.(25); } catch (_) {}
          const evt = new MouseEvent('contextmenu', {
            bubbles: true,
            cancelable: true,
            clientX: startX,
            clientY: startY,
            button: 2
          });
          lpTarget.dispatchEvent(evt);
          const menuEl = document.getElementById('sb-card-ctx-menu');
          if (menuEl) menuEl.style.zIndex = '30000';
        }, 1000);

        // 2단계 (2초): 계속 누르고 있으면 우클릭 메뉴 닫고 카드/프로젝트 속성 바로가기
        lpTimer2 = setTimeout(() => {
          lpTimer2 = null;
          const heldTarget = lpTarget;
          if (!heldTarget) return;
          lpFired = true;
          try { window.getSelection?.()?.removeAllRanges?.(); } catch (_) {}
          const menuEl = document.getElementById('sb-card-ctx-menu');
          if (menuEl) menuEl.remove();
          if (openDirectPropsForTarget(heldTarget)) {
            try { navigator.vibrate?.([30, 40, 55]); } catch (_) {}
          }
          setTimeout(() => { lpFired = false; }, 450);
        }, 2000);
      };

      document.addEventListener('touchstart', (e) => {
        if (!e.touches || e.touches.length !== 1) { cancelLp(); return; }
        const t = e.touches[0];
        startLp(e.target, t.clientX, t.clientY);
      }, { passive: true });

      document.addEventListener('selectstart', (e) => {
        if (!e.target?.closest?.('#sb-mobile-shell')) return;
        if (e.target.closest('input, textarea, [contenteditable="true"], .sbm-reader-body')) return;
        e.preventDefault();
      });

      document.addEventListener('touchmove', (e) => {
        if ((!lpTimer1 && !lpTimer2) || !e.touches || !e.touches[0]) return;
        const t = e.touches[0];
        if (Math.hypot(t.clientX - startX, t.clientY - startY) > 12) {
          cancelLp();
        }
      }, { passive: true });

      document.addEventListener('touchend', (e) => {
        if (lpFired) {
          e.preventDefault();
          e.stopPropagation();
          try { window.getSelection?.()?.removeAllRanges?.(); } catch (_) {}
          setTimeout(() => { lpFired = false; }, 350);
        }
        cancelLp();
      }, { passive: false });

      document.addEventListener('touchcancel', cancelLp, { passive: true });

      // PC iPhone 14 Pro 디버그 뷰에서도 마우스 1초(우클릭)/2초(속성) 테스트 지원
      document.addEventListener('mousedown', (e) => {
        if (e.button !== 0 || !iphone14Preview) return;
        if (!e.target?.closest?.('#sb-mobile-shell')) return;
        startLp(e.target, e.clientX, e.clientY);
      });
      document.addEventListener('mousemove', (e) => {
        if ((!lpTimer1 && !lpTimer2) || !iphone14Preview) return;
        if (Math.hypot(e.clientX - startX, e.clientY - startY) > 10) cancelLp();
      });
      document.addEventListener('mouseup', () => {
        if (lpFired) setTimeout(() => { lpFired = false; }, 350);
        cancelLp();
      });

      document.addEventListener('click', (e) => {
        if (lpFired) {
          e.preventDefault();
          e.stopPropagation();
        }
      }, true);
    }

    if (shell && !shell.dataset.sbmCtxBound) {
      shell.dataset.sbmCtxBound = '1';
      shell.addEventListener('contextmenu', (e) => {
        const projEl = e.target.closest?.('[data-m-proj]');
        if (projEl && projEl.dataset.mProj && global.BrainParaDashboard?.openProjectTagColorMenu) {
          global.BrainParaDashboard.openProjectTagColorMenu(e, projEl.dataset.mProj);
          const menuEl = document.getElementById('sb-card-ctx-menu');
          if (menuEl) menuEl.style.zIndex = '30000';
          return;
        }
        const docEl = e.target.closest?.('[data-m-doc], [data-m-open], [data-m-open-md]');
        const docId = docEl?.dataset?.mDoc || docEl?.dataset?.mOpen || docEl?.dataset?.mOpenMd || '';
        if (docId && global.BrainParaDashboard?.openCardContextMenu) {
          global.BrainParaDashboard.openCardContextMenu(e, docId);
          const menuEl = document.getElementById('sb-card-ctx-menu');
          if (menuEl) menuEl.style.zIndex = '30000';
        }
      });
    }
  }

  function initMobileView() {
    const shell = ensureShellElement();
    installMobileLongPressToContextMenu(shell);
    ['btn-toggle-mobile-view', 'btn-sidebar-mobile-view'].forEach((id) => {
      const btn = document.getElementById(id);
      if (btn && !btn.dataset.bound) {
        btn.dataset.bound = '1';
        btn.addEventListener('click', () => {
          if (iphone14Preview) setIphone14Preview(false);
          else setMobileMode(!mobileActive);
        });
      }
    });
    const iphoneBtn = document.getElementById('btn-iphone14-preview');
    if (iphoneBtn && !iphoneBtn.dataset.bound) {
      iphoneBtn.dataset.bound = '1';
      iphoneBtn.addEventListener('click', () => setIphone14Preview(!iphone14Preview));
    }
    if (!document.body.dataset.sbmKeyBound) {
      document.body.dataset.sbmKeyBound = '1';
      document.addEventListener('keydown', (e) => {
        if (e.altKey && !e.ctrlKey && !e.metaKey && String(e.key || '').toLowerCase() === 'm') {
          e.preventDefault();
          if (window.innerWidth > 820) {
            setIphone14Preview(!iphone14Preview);
          } else {
            setMobileMode(!mobileActive);
          }
        }
      });
    }
    if (shouldShowMobile()) {
      setTimeout(() => setViewportMode(window.innerWidth > 820 ? 'iphone14pro' : 'auto'), 120);
    }
    window.addEventListener('resize', () => {
      if (viewportMode === 'iphone14pro') {
        updateIphone14Scale();
        return;
      }
      if (viewportMode === 'pc') {
        return;
      }
      // viewportMode === 'auto'
      const shouldBeMobile = isPhoneDevice();
      if (shouldBeMobile !== mobileActive) {
        setViewportMode('auto');
      }
    });
    window.addEventListener('supabase-daily-cards:updated', () => {
      if (mobileActive) renderMobileShell();
    });
    window.addEventListener('external-app-sync:changed', () => {
      if (mobileActive) renderMobileShell();
    });
  }

  global.BrainMobileView = {
    init: initMobileView,
    render: renderMobileShell,
    setViewportMode,
    getViewportMode: () => viewportMode,
    setMobileMode,
    setIphone14Preview,
    openDocReader: openMobileDocReader,
    isActive: () => mobileActive,
    isIphone14Preview: () => iphone14Preview
  };

  if (document.readyState === 'loading') {
    document.addEventListener('DOMContentLoaded', initMobileView);
  } else {
    setTimeout(initMobileView, 80);
  }
})(window);
