(function (global) {
  'use strict';

  const MOBILE_LAYOUT_KEY = 'brainOS_mobile_layout_v1';
  const MOBILE_MODE_OVERRIDE_KEY = 'brainOS_mobile_mode_override_v1';

  const DEFAULT_MOBILE_MODULES = [
    { id: 'quickmemo', icon: '📝', name: '빠른 메모', visible: true },
    { id: 'top3', icon: '⭐', name: '핵심 3가지', visible: true },
    { id: 'today', icon: '📌', name: '오늘 할일', visible: true },
    { id: 'inbox', icon: '📥', name: '수신함', visible: true },
    { id: 'projects', icon: '🚀', name: '프로젝트', visible: true },
    { id: 'calendar', icon: '📅', name: '구글 캘린더', visible: true },
    { id: 'wiki', icon: '🏡', name: '나만의 위키', visible: true },
    { id: 'markdown', icon: '✍️', name: '마크다운 편집기', visible: true }
  ];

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
            if (!seen.has(def.id)) out.push({ ...def });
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

  let activeTab = 'all'; // 'all' | moduleId
  let layoutEditorOpen = false;
  let mobileActive = false;

  function shouldShowMobile() {
    try {
      const ov = sessionStorage.getItem(MOBILE_MODE_OVERRIDE_KEY);
      if (ov === 'mobile') return true;
      if (ov === 'desktop') return false;
    } catch (_) {}
    return isPhoneDevice();
  }

  function setMobileMode(enable) {
    mobileActive = Boolean(enable);
    try { sessionStorage.setItem(MOBILE_MODE_OVERRIDE_KEY, mobileActive ? 'mobile' : 'desktop'); } catch (_) {}
    document.body.classList.toggle('is-mobile-view', mobileActive);
    const shell = document.getElementById('sb-mobile-shell');
    if (shell) shell.style.display = mobileActive ? 'flex' : 'none';
    if (mobileActive) renderMobileShell();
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
    } else if (typeof global.openMarkdownWindow === 'function') {
      global.openMarkdownWindow(doc, 'view');
    }
  }

  function quickCreateDoc({ title, body = '', role = 'T', isCore = false, forToday = false }) {
    const Store = global.BrainStore;
    if (!Store || !title.trim()) return null;
    const todayStr = getTodayYMD();
    const root = Store.state.fileSystem;
    if (!Array.isArray(root.children)) root.children = [];
    let folder = root.children.find((c) => c.type === 'folder' && c.name === '일일 메모');
    if (!folder) {
      folder = Store.touchNode({ id: Store.genId(), type: 'folder', name: '일일 메모', icon: '📝', children: [] });
      root.children.unshift(folder);
    }
    if (!Array.isArray(folder.children)) folder.children = [];

    const cleanTitle = title.trim();
    const doc = Store.touchNode({
      id: Store.genId(),
      type: 'doc',
      name: cleanTitle.endsWith('.md') ? cleanTitle : `${cleanTitle}.md`,
      icon: role === 'T' ? '☑️' : '📝',
      tag: role === 'T' ? `#T #${todayStr}` : `#수신함 #${todayStr}`,
      customTags: role === 'T' ? ['T'] : ['수신함'],
      cardRole: role,
      cardKind: role === 'T' ? 'task' : 'note',
      isTodayCore: Boolean(isCore),
      completed: false,
      startDate: forToday ? todayStr : '',
      endDate: forToday ? todayStr : '',
      summary: body || `# ${cleanTitle}\n\n`,
      link: '',
      dailyDate: todayStr
    });
    folder.children.unshift(doc);
    Store.persistFS();
    return doc;
  }

  function renderCardListItem(doc, { showPromoteToday = false } = {}) {
    const Store = global.BrainStore;
    const cleanTitle = String(doc.name || '').replace(/\.md$/i, '');
    const primaryNa = getPrimaryNextAction(doc);
    const rels = Store ? Store.getRelationsForNode(doc.id) : { projects: [] };
    const proj = (rels.projects || []).find((x) => x.node?.type === 'para-entity')?.node;
    const headline = primaryNa ? `▶ ${primaryNa}` : cleanTitle;
    return `
      <div class="sbm-item" data-m-doc="${esc(doc.id)}">
        <button type="button" class="sbm-chk${doc.completed ? ' is-done' : ''}" data-m-done="${esc(doc.id)}" title="완료">${doc.completed ? '✓' : ''}</button>
        <div class="sbm-item-body" data-m-open="${esc(doc.id)}">
          <div class="sbm-item-head${primaryNa ? ' is-na' : ''}">${esc(headline)}</div>
          <div class="sbm-item-sub">
            ${proj ? `<span class="sbm-pill is-proj">${esc(Store.getParaCode(proj))} ${esc(proj.name)}</span>` : ''}
            ${primaryNa ? `<span class="sbm-pill is-out">🎯 ${esc(cleanTitle)}</span>` : ''}
          </div>
        </div>
        ${showPromoteToday ? `<button type="button" class="sbm-mini-btn" data-m-today="${esc(doc.id)}" title="오늘 할일로 이동">오늘</button>` : ''}
      </div>
    `;
  }

  function renderMobileShell() {
    const shell = ensureShellElement();
    const Store = global.BrainStore;
    if (!Store || !Store.state?.fileSystem) return;

    const layout = loadMobileLayout();
    const visibleMods = layout.filter((m) => m.visible);
    const todayStr = getTodayYMD();

    const allDocs = Store.collectAllNodes(Store.state.fileSystem).filter((n) => n && n.type === 'doc');
    const coreDocs = allDocs.filter((d) => Boolean(d.isTodayCore) && !d.completed).slice(0, 3);
    const todayDocs = allDocs.filter((d) => {
      if (d.completed || !isInboxDocAllowed(d)) return false;
      const s = d.startDate || '';
      const e = d.endDate || '';
      if (s && e) return todayStr >= s && todayStr <= e;
      return s === todayStr || e === todayStr;
    }).slice(0, 12);
    const inboxDocs = Store.getUnassignedNodes().filter(isInboxDocAllowed).slice(0, 12);
    const activeProjects = Store.getParaEntities('project', { onlyActive: true }).slice(0, 12);
    const wikiPages = global.BrainWiki ? global.BrainWiki.getAllPages().slice(0, 10) : [];
    const recentMd = allDocs
      .filter((d) => /\.md$/i.test(d.name || ''))
      .sort((a, b) => (b.updatedAt || b.createdAt || 0) - (a.updatedAt || a.createdAt || 0))
      .slice(0, 8);

    const modsToRender = activeTab === 'all'
      ? visibleMods
      : layout.filter((m) => m.id === activeTab);

    const renderModuleCard = (mod) => {
      if (mod.id === 'quickmemo') {
        return `
          <section class="sbm-card" data-m-mod="quickmemo">
            <div class="sbm-card-head"><span>📝 빠른 메모</span></div>
            <textarea id="sbm-qm-text" class="sbm-textarea" rows="2" placeholder="떠오른 생각·할일을 바로 적으세요..."></textarea>
            <div class="sbm-qm-acts">
              <button type="button" class="sbm-btn" id="sbm-qm-inbox">📥 수신함 저장</button>
              <button type="button" class="sbm-btn is-primary" id="sbm-qm-today">📌 오늘 할일 저장</button>
            </div>
          </section>
        `;
      }
      if (mod.id === 'top3') {
        return `
          <section class="sbm-card" data-m-mod="top3">
            <div class="sbm-card-head"><span>⭐ 오늘의 핵심 3가지</span><span class="sbm-cnt">${coreDocs.length}/3</span></div>
            <div class="sbm-list">
              ${coreDocs.length ? coreDocs.map((d) => renderCardListItem(d)).join('') : `<div class="sbm-empty">오늘의 핵심이 비어 있습니다.</div>`}
            </div>
            <form class="sbm-add-row" id="sbm-core-add-form">
              <input type="text" id="sbm-core-add-inp" placeholder="핵심 할일 바로 추가...">
              <button type="submit" class="sbm-btn is-primary">추가</button>
            </form>
          </section>
        `;
      }
      if (mod.id === 'today') {
        return `
          <section class="sbm-card" data-m-mod="today">
            <div class="sbm-card-head"><span>📌 오늘 할일</span><span class="sbm-cnt">${todayDocs.length}건</span></div>
            <div class="sbm-list">
              ${todayDocs.length ? todayDocs.map((d) => renderCardListItem(d)).join('') : `<div class="sbm-empty">오늘 예정된 할일이 없습니다.</div>`}
            </div>
            <form class="sbm-add-row" id="sbm-today-add-form">
              <input type="text" id="sbm-today-add-inp" placeholder="오늘 할일 바로 추가...">
              <button type="submit" class="sbm-btn is-primary">추가</button>
            </form>
          </section>
        `;
      }
      if (mod.id === 'inbox') {
        return `
          <section class="sbm-card" data-m-mod="inbox">
            <div class="sbm-card-head"><span>📥 수신함</span><span class="sbm-cnt">${inboxDocs.length}건</span></div>
            <div class="sbm-list">
              ${inboxDocs.length ? inboxDocs.map((d) => renderCardListItem(d, { showPromoteToday: true })).join('') : `<div class="sbm-empty">수신함이 비어 있습니다.</div>`}
            </div>
          </section>
        `;
      }
      if (mod.id === 'projects') {
        return `
          <section class="sbm-card" data-m-mod="projects">
            <div class="sbm-card-head"><span>🚀 프로젝트</span><span class="sbm-cnt">${activeProjects.length}개</span></div>
            <div class="sbm-list">
              ${activeProjects.length
                ? activeProjects.map((p) => `
                  <div class="sbm-proj-item" data-m-proj="${esc(p.id)}">
                    <div class="sbm-proj-top">
                      <strong>${esc(Store.getParaCode(p))} ${esc(p.name)}</strong>
                      <span class="sbm-cnt">${Number(p.progress || 0)}%</span>
                    </div>
                    <div class="sbm-prog-bar"><div style="width:${Math.max(0, Math.min(100, Number(p.progress || 0)))}%"></div></div>
                  </div>
                `).join('')
                : `<div class="sbm-empty">진행 중인 프로젝트가 없습니다.</div>`}
            </div>
          </section>
        `;
      }
      if (mod.id === 'calendar') {
        return `
          <section class="sbm-card" data-m-mod="calendar">
            <div class="sbm-card-head"><span>📅 구글 캘린더</span></div>
            <div id="sbm-gcal-host" class="sbm-gcal-host"></div>
          </section>
        `;
      }
      if (mod.id === 'wiki') {
        return `
          <section class="sbm-card" data-m-mod="wiki">
            <div class="sbm-card-head">
              <span>🏡 나만의 위키</span>
              <button type="button" class="sbm-mini-btn" id="sbm-open-wiki-full">전체 열기 →</button>
            </div>
            <div class="sbm-chip-list">
              ${wikiPages.length
                ? wikiPages.map((p) => `<button type="button" class="sbm-wiki-chip" data-m-wiki="${esc(p.id)}">${esc(p.icon || '📘')} ${esc(p.title)}</button>`).join('')
                : `<div class="sbm-empty">위키 문서가 없습니다.</div>`}
            </div>
          </section>
        `;
      }
      if (mod.id === 'markdown') {
        return `
          <section class="sbm-card" data-m-mod="markdown">
            <div class="sbm-card-head">
              <span>✍️ 마크다운 편집기</span>
              <button type="button" class="sbm-mini-btn" id="sbm-new-md-btn">＋ 새 MD</button>
            </div>
            <div class="sbm-list">
              ${recentMd.length
                ? recentMd.map((d) => `
                  <button type="button" class="sbm-md-row" data-m-open-md="${esc(d.id)}">
                    <span>📝 ${esc(String(d.name || '').replace(/\.md$/i, ''))}</span>
                    <span class="sbm-cnt">열기 →</span>
                  </button>
                `).join('')
                : `<div class="sbm-empty">최근 MD 문서가 없습니다.</div>`}
            </div>
          </section>
        `;
      }
      return '';
    };

    shell.innerHTML = `
      <header class="sbm-topbar">
        <div class="sbm-brand">🧠 세컨드 브레인 <small>모바일</small></div>
        <div class="sbm-top-acts">
          <button type="button" class="sbm-top-btn${layoutEditorOpen ? ' active' : ''}" id="sbm-toggle-layout">⚙️ 배치</button>
          <button type="button" class="sbm-top-btn" id="sbm-switch-desktop">🖥️ PC</button>
        </div>
      </header>

      ${layoutEditorOpen ? `
        <div class="sbm-layout-editor">
          <div class="sbm-le-head">
            <strong>📱 모바일 화면 배치 조절</strong>
            <button type="button" class="sbm-mini-btn" id="sbm-le-reset">↺ 기본값</button>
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
        ${visibleMods.slice(0, 5).map((m) => `
          <button type="button" class="sbm-nav-btn${activeTab === m.id ? ' active' : ''}" data-m-tab="${esc(m.id)}">
            <span>${m.icon}</span><small>${esc(m.name.replace(/\s.*/, ''))}</small>
          </button>
        `).join('')}
      </nav>
    `;

    // Bind top & nav controls
    shell.querySelector('#sbm-toggle-layout')?.addEventListener('click', () => {
      layoutEditorOpen = !layoutEditorOpen;
      renderMobileShell();
    });
    shell.querySelector('#sbm-switch-desktop')?.addEventListener('click', () => setMobileMode(false));
    shell.querySelectorAll('[data-m-tab]').forEach((b) => {
      b.addEventListener('click', () => {
        activeTab = b.dataset.mTab || 'all';
        renderMobileShell();
      });
    });

    // Layout editor bindings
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

    // Quick memo & quick adds
    shell.querySelector('#sbm-qm-inbox')?.addEventListener('click', () => {
      const val = String(shell.querySelector('#sbm-qm-text')?.value || '').trim();
      if (!val) return;
      quickCreateDoc({ title: val.split('\n')[0].slice(0, 40), body: val, role: 'S', forToday: false });
      renderMobileShell();
    });
    shell.querySelector('#sbm-qm-today')?.addEventListener('click', () => {
      const val = String(shell.querySelector('#sbm-qm-text')?.value || '').trim();
      if (!val) return;
      quickCreateDoc({ title: val.split('\n')[0].slice(0, 40), body: val, role: 'T', forToday: true });
      renderMobileShell();
    });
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
      quickCreateDoc({ title: val, role: 'T', isCore: false, forToday: true });
      renderMobileShell();
    });

    // Card actions
    shell.querySelectorAll('[data-m-done]').forEach((btn) => {
      btn.addEventListener('click', () => {
        const doc = Store.findNodeAndParent(btn.dataset.mDone)?.node;
        if (!doc) return;
        doc.completed = !doc.completed;
        doc.completedAt = doc.completed ? Date.now() : 0;
        Store.touchNode(doc);
        Store.persistFS();
        renderMobileShell();
      });
    });
    shell.querySelectorAll('[data-m-open]').forEach((el) => {
      el.addEventListener('click', () => {
        const doc = Store.findNodeAndParent(el.dataset.mOpen)?.node;
        if (doc) openCardPropsSafe(doc);
      });
    });
    shell.querySelectorAll('[data-m-today]').forEach((btn) => {
      btn.addEventListener('click', () => {
        const doc = Store.findNodeAndParent(btn.dataset.mToday)?.node;
        if (!doc) return;
        Store.setCardRole(doc, 'T');
        Store.updateCardSchedule(doc, { startDate: todayStr, endDate: todayStr });
        renderMobileShell();
      });
    });

    // Wiki & MD launches
    shell.querySelector('#sbm-open-wiki-full')?.addEventListener('click', () => {
      if (typeof global.openPersonalWikiWindow === 'function') global.openPersonalWikiWindow();
    });
    shell.querySelectorAll('[data-m-wiki]').forEach((btn) => {
      btn.addEventListener('click', () => {
        if (typeof global.openPersonalWikiWindow === 'function') global.openPersonalWikiWindow(btn.dataset.mWiki, true);
      });
    });
    shell.querySelector('#sbm-new-md-btn')?.addEventListener('click', () => {
      const doc = quickCreateDoc({ title: `새 메모 ${todayStr}`, role: 'S', forToday: false });
      if (doc && typeof global.openMarkdownWindow === 'function') global.openMarkdownWindow(doc, 'split');
      renderMobileShell();
    });
    shell.querySelectorAll('[data-m-open-md]').forEach((btn) => {
      btn.addEventListener('click', () => {
        const doc = Store.findNodeAndParent(btn.dataset.mOpenMd)?.node;
        if (doc && typeof global.openMarkdownWindow === 'function') global.openMarkdownWindow(doc, 'view');
      });
    });

    // Google Calendar mount
    const gcalHost = shell.querySelector('#sbm-gcal-host');
    if (gcalHost && global.BrainGoogleCalendar?.renderDashboardCalendarWidget) {
      global.BrainGoogleCalendar.renderDashboardCalendarWidget(gcalHost, {});
    }
  }

  function initMobileView() {
    ensureShellElement();
    const toggleBtn = document.getElementById('btn-toggle-mobile-view');
    if (toggleBtn && !toggleBtn.dataset.bound) {
      toggleBtn.dataset.bound = '1';
      toggleBtn.addEventListener('click', () => setMobileMode(!mobileActive));
    }
    if (shouldShowMobile()) {
      setTimeout(() => setMobileMode(true), 120);
    }
    window.addEventListener('resize', () => {
      if (!sessionStorage.getItem(MOBILE_MODE_OVERRIDE_KEY)) {
        setMobileMode(isPhoneDevice());
      }
    });
  }

  global.BrainMobileView = {
    init: initMobileView,
    render: renderMobileShell,
    setMobileMode,
    isActive: () => mobileActive
  };

  if (document.readyState === 'loading') {
    document.addEventListener('DOMContentLoaded', initMobileView);
  } else {
    setTimeout(initMobileView, 80);
  }
})(window);
