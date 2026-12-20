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

  function parseYmdMs(ymd) {
    const m = String(ymd || '').match(/^(\d{4})-(\d{2})-(\d{2})$/);
    if (!m) return null;
    return Date.UTC(Number(m[1]), Number(m[2]) - 1, Number(m[3]));
  }

  function formatShortDate(ymd) {
    const m = String(ymd || '').match(/^(\d{4})-(\d{2})-(\d{2})$/);
    if (!m) return '';
    return `${Number(m[2])}/${Number(m[3])}`;
  }

  function formatDayMsYmd(ms) {
    const d = new Date(ms);
    return `${d.getUTCFullYear()}-${String(d.getUTCMonth() + 1).padStart(2, '0')}-${String(d.getUTCDate()).padStart(2, '0')}`;
  }

  function createGtdSecondBrain(hooks) {
    const Store = global.BrainStore;
    const $ = (id) => document.getElementById(id);

    // Next Actions filter state
    let naFilterContext = 'all';
    let naFilterTime = 'all';
    let naFilterEnergy = 'all';
    let naFilterProject = 'all';
    let naOnlyRunning = false;
    let naViewTab = 'actions'; // 'actions' | 'waiting' | 'someday'

    // Master Gantt filter state
    let mgFilter = 'all'; // 'all' | 'has-next' | 'overdue' | 'active'
    let mgGoalFilter = 'all';
    let mgDragProjId = null;

    // History filter state
    let histCatFilter = 'all';
    let histSearch = '';

    // Clarify Modal state
    let clarifyDoc = null;
    let clarifyTimerId = null;
    let clarifySecondsLeft = 120;
    let clarifyActionRows = [];

    // Extract Modal state
    let extractDoc = null;
    let extractStageCur = 1;

    // ==================== 1. GTD CLARIFY WIZARD ====================
    function stopClarifyTimer() {
      if (clarifyTimerId) {
        clearInterval(clarifyTimerId);
        clarifyTimerId = null;
      }
    }

    function renderClarifyActionRows() {
      const wrap = $('gcm-actions-list');
      const projBox = $('gcm-multi-project-box');
      if (!wrap) return;
      const opts = Store.state.gtdTagOptions || {};
      const ctxOpts = opts.contexts || ['@PC', '@폰', '@외출', '@집'];
      const timeOpts = opts.times || ['@15분', '@30분', '@1시간', '@2시간'];
      const enOpts = opts.energies || ['@높음', '@중간', '@낮음'];

      wrap.innerHTML = clarifyActionRows.map((row, idx) => `
        <div class="sb-gcm-action-row" data-ridx="${idx}">
          <input type="text" class="sb-field-input sb-gcm-act-text" value="${esc(row.text)}" placeholder="구체적 다음 행동 ${idx + 1} (예: 치과 예약 전화하기)">
          <select class="sb-field-select sb-gcm-act-ctx">${ctxOpts.map((c) => `<option value="${esc(c)}"${row.context === c ? ' selected' : ''}>${esc(c)}</option>`).join('')}</select>
          <select class="sb-field-select sb-gcm-act-time">${timeOpts.map((t) => `<option value="${esc(t)}"${row.time === t ? ' selected' : ''}>${esc(t)}</option>`).join('')}</select>
          <select class="sb-field-select sb-gcm-act-en">${enOpts.map((e) => `<option value="${esc(e)}"${row.energy === e ? ' selected' : ''}>${esc(e)}</option>`).join('')}</select>
          ${clarifyActionRows.length > 1 ? `<button type="button" class="sb-icon-btn-xs" data-rm-row="${idx}">✕</button>` : ''}
        </div>
      `).join('');

      wrap.querySelectorAll('.sb-gcm-action-row').forEach((el) => {
        const idx = Number(el.dataset.ridx);
        el.querySelector('.sb-gcm-act-text')?.addEventListener('input', (e) => { clarifyActionRows[idx].text = e.target.value; });
        el.querySelector('.sb-gcm-act-ctx')?.addEventListener('change', (e) => { clarifyActionRows[idx].context = e.target.value; });
        el.querySelector('.sb-gcm-act-time')?.addEventListener('change', (e) => { clarifyActionRows[idx].time = e.target.value; });
        el.querySelector('.sb-gcm-act-en')?.addEventListener('change', (e) => { clarifyActionRows[idx].energy = e.target.value; });
        el.querySelector('[data-rm-row]')?.addEventListener('click', () => {
          clarifyActionRows.splice(idx, 1);
          renderClarifyActionRows();
        });
      });

      const isMulti = clarifyActionRows.length >= 2;
      if (projBox) {
        projBox.classList.toggle('is-multi-active', isMulti);
        const hint = $('gcm-multi-project-hint');
        if (hint) {
          hint.textContent = isMulti
            ? '🚀 다음 행동이 2개 이상입니다! 새 프로젝트(P)를 자동 생성하고 이 할일과 다음 행동들을 프로젝트 안에 등록합니다.'
            : '기존 프로젝트에 연결하거나, 단독 다음 행동으로 둘 수 있습니다.';
        }
        const newProjInp = $('gcm-new-proj-name');
        if (isMulti && newProjInp && !newProjInp.value.trim() && clarifyDoc) {
          newProjInp.value = String(clarifyDoc.name || '').replace(/\.md$/i, '');
        }
      }
    }

    function bindClarifyModalOnce() {
      const modal = $('gtd-clarify-modal');
      if (!modal || modal.dataset.bound === '1') return;
      modal.dataset.bound = '1';

      const close = () => {
        stopClarifyTimer();
        modal.style.display = 'none';
        clarifyDoc = null;
      };
      $('gcm-close-btn')?.addEventListener('click', close);
      $('gcm-cancel-btn')?.addEventListener('click', close);
      modal.addEventListener('click', (e) => { if (e.target === modal) close(); });

      // Step 1: 행동 필요 없음 vs 행동 필요
      $('gcm-btn-no-action')?.addEventListener('click', () => {
        $('gcm-btn-no-action')?.classList.add('active');
        $('gcm-btn-yes-action')?.classList.remove('active');
        $('gcm-branch-no')?.classList.remove('is-hidden');
        $('gcm-branch-yes')?.classList.add('is-hidden');
      });
      $('gcm-btn-yes-action')?.addEventListener('click', () => {
        $('gcm-btn-yes-action')?.classList.add('active');
        $('gcm-btn-no-action')?.classList.remove('active');
        $('gcm-branch-yes')?.classList.remove('is-hidden');
        $('gcm-branch-no')?.classList.add('is-hidden');
      });

      // Branch NO: 버림 / 참고(R) / 언젠가
      $('gcm-act-trash')?.addEventListener('click', () => {
        if (!clarifyDoc) return;
        const name = clarifyDoc.name.replace(/\.md$/i, '');
        const found = Store.findNodeAndParent(clarifyDoc.id);
        if (found?.parent?.children) {
          Store.saveStateForUndo();
          Store.recordDeletedNode?.(clarifyDoc);
          found.parent.children = found.parent.children.filter((c) => c.id !== clarifyDoc.id);
          Store.state.relations = (Store.state.relations || []).filter((r) => r.sourceId !== clarifyDoc.id && r.targetId !== clarifyDoc.id);
          Store.persistRelations();
          Store.logChange({ category: 'task', message: `GTD 명확화 [버림]: "${name}" 삭제` });
        }
        close();
        hooks.saveAndRender();
        hooks.showToast(`🗑️ "${name}" 버림 처리(삭제)되었습니다.`);
      });

      $('gcm-act-ref')?.addEventListener('click', () => {
        if (!clarifyDoc) return;
        const selId = $('gcm-ref-resource-sel')?.value || '';
        const newResName = String($('gcm-ref-new-name')?.value || '').trim();
        let targetEnt = selId ? Store.findParaEntity(selId) : null;
        if (!targetEnt && newResName) {
          targetEnt = Store.declareParaEntity({ paraType: 'resource', name: newResName });
        }
        if (!targetEnt) {
          targetEnt = Store.declareParaEntity({ paraType: 'resource', name: '일반 참고 자료' });
        }
        Store.setCardRole(clarifyDoc, 'S');
        clarifyDoc.extractStage = clarifyDoc.extractStage || 1;
        clarifyDoc.gtdStatus = 'active';
        Store.addRelation({ sourceId: clarifyDoc.id, targetId: targetEnt.id, type: 'resource', label: '참고 자료' });
        Store.logChange({ category: 'task', message: `GTD 명확화 [참고 자료]: "${clarifyDoc.name}" → ${targetEnt.name}` });
        close();
        hooks.saveAndRender();
        hooks.showToast(`📚 참고 자료("${targetEnt.name}")로 분류되었습니다.`);
      });

      $('gcm-act-someday')?.addEventListener('click', () => {
        if (!clarifyDoc) return;
        clarifyDoc.gtdStatus = 'someday';
        clarifyDoc.isTodayCore = false;
        Store.touchNode(clarifyDoc);
        Store.logChange({ category: 'task', message: `GTD 명확화 [언젠가]: "${clarifyDoc.name}" 언젠가 목록 이동` });
        close();
        hooks.saveAndRender();
        hooks.showToast(`☁️ "${clarifyDoc.name.replace(/\.md$/i, '')}" 언젠가(Someday) 목록으로 보냈습니다.`);
      });

      // Branch YES: 2분 규칙 / 위임 / 다음 행동 정의
      $('gcm-2min-start')?.addEventListener('click', () => {
        stopClarifyTimer();
        clarifySecondsLeft = 120;
        const disp = $('gcm-2min-clock');
        const tick = () => {
          const m = Math.floor(clarifySecondsLeft / 60);
          const s = clarifySecondsLeft % 60;
          if (disp) disp.textContent = `${String(m).padStart(2, '0')}:${String(s).padStart(2, '0')}`;
          if (clarifySecondsLeft <= 0) {
            stopClarifyTimer();
            hooks.showToast('⏰ 2분이 지났습니다! 완료하거나 다음 행동으로 등록하세요.');
          } else {
            clarifySecondsLeft--;
          }
        };
        tick();
        clarifyTimerId = setInterval(tick, 1000);
      });

      $('gcm-2min-done')?.addEventListener('click', () => {
        if (!clarifyDoc) return;
        Store.setCardRole(clarifyDoc, 'T');
        clarifyDoc.completed = true;
        clarifyDoc.completedAt = Date.now();
        clarifyDoc.status = 'done';
        clarifyDoc.completionMode = '2min';
        clarifyDoc.gtdStatus = 'done';
        Store.touchNode(clarifyDoc);
        Store.logChange({ category: 'task', message: `GTD 2분 규칙 즉시 완료: "${clarifyDoc.name}"` });
        close();
        hooks.saveAndRender();
        Store.notifyDocCompletionChanged?.(clarifyDoc);
        hooks.showToast('⚡ 2분 규칙으로 즉시 완료했습니다!');
      });

      $('gcm-act-delegate')?.addEventListener('click', () => {
        if (!clarifyDoc) return;
        const who = String($('gcm-delegate-who')?.value || '').trim() || '담당자';
        Store.setCardRole(clarifyDoc, 'T');
        clarifyDoc.gtdStatus = 'waiting';
        clarifyDoc.delegatedTo = who;
        Store.touchNode(clarifyDoc);
        Store.logChange({ category: 'task', message: `GTD 위임(대기): "${clarifyDoc.name}" → ${who}` });
        close();
        hooks.saveAndRender();
        hooks.showToast(`🤝 "${who}"님께 위임하고 대기 목록으로 이동했습니다.`);
      });

      $('gcm-add-action-row')?.addEventListener('click', () => {
        clarifyActionRows.push({ text: '', context: '@PC', time: '@30분', energy: '@중간' });
        renderClarifyActionRows();
      });

      $('gcm-commit-next-actions')?.addEventListener('click', () => {
        if (!clarifyDoc) return;
        const validRows = clarifyActionRows.filter((r) => String(r.text || '').trim());
        if (validRows.length === 0) {
          hooks.showToast('구체적인 다음 행동을 1개 이상 입력해 주세요. (예: 치과 예약 전화하기)');
          return;
        }

        const existingProjId = $('gcm-existing-proj-sel')?.value || '';
        const newProjName = String($('gcm-new-proj-name')?.value || '').trim();
        let targetProj = existingProjId ? Store.findParaEntity(existingProjId) : null;

        // 2개 이상의 다음 행동이면 프로젝트 자동 생성!
        if (validRows.length >= 2 && !targetProj) {
          const pName = newProjName || String(clarifyDoc.name || '새 프로젝트').replace(/\.md$/i, '');
          targetProj = Store.declareParaEntity({ paraType: 'project', name: pName, status: 'active' });
        } else if (newProjName && !targetProj) {
          targetProj = Store.declareParaEntity({ paraType: 'project', name: newProjName, status: 'active' });
        }

        Store.setCardRole(clarifyDoc, 'T');
        const todayYmd = Store.getLocalYmd();
        if (!clarifyDoc.startDate) clarifyDoc.startDate = todayYmd;
        if (!clarifyDoc.endDate) clarifyDoc.endDate = formatDayMsYmd(parseYmdMs(todayYmd) + 7 * 86400000);
        clarifyDoc.gtdStatus = 'next';
        clarifyDoc.gtdContext = validRows[0].context;
        clarifyDoc.gtdTime = validRows[0].time;
        clarifyDoc.gtdEnergy = validRows[0].energy;

        if (targetProj) {
          Store.addRelation({ sourceId: clarifyDoc.id, targetId: targetProj.id, type: 'project', label: 'GTD 명확화' });
        }
        validRows.forEach((r) => {
          Store.addNextActionToDoc(clarifyDoc, r);
        });
        Store.touchNode(clarifyDoc);
        close();
        hooks.saveAndRender();
        hooks.showToast(
          targetProj
            ? `🎯 프로젝트 "${targetProj.name}"에 할일 및 다음 행동 ${validRows.length}건이 등록되었습니다!`
            : `🎯 다음 행동 "${validRows[0].text}" 등록 완료!`
        );
      });
    }

    function openClarifyModal(doc) {
      if (!doc) return;
      bindClarifyModalOnce();
      const modal = $('gtd-clarify-modal');
      if (!modal) return;
      clarifyDoc = doc;
      stopClarifyTimer();
      clarifySecondsLeft = 120;
      const cleanName = String(doc.name || '').replace(/\.md$/i, '');
      clarifyActionRows = [{ text: cleanName, context: doc.gtdContext || '@PC', time: doc.gtdTime || '@30분', energy: doc.gtdEnergy || '@중간' }];

      if ($('gcm-doc-title')) $('gcm-doc-title').textContent = cleanName;
      if ($('gcm-2min-clock')) $('gcm-2min-clock').textContent = '02:00';
      if ($('gcm-delegate-who')) $('gcm-delegate-who').value = doc.delegatedTo || '';
      if ($('gcm-ref-new-name')) $('gcm-ref-new-name').value = '';
      if ($('gcm-new-proj-name')) $('gcm-new-proj-name').value = '';

      const resSel = $('gcm-ref-resource-sel');
      if (resSel) {
        const resources = Store.getParaEntities('resource', { onlyActive: true });
        resSel.innerHTML = `<option value="">-- 기존 자료(R) 선택 --</option>` +
          resources.map((r) => `<option value="${esc(r.id)}">${esc(Store.getParaCode(r))} ${esc(r.name)}</option>`).join('');
      }
      const projSel = $('gcm-existing-proj-sel');
      if (projSel) {
        const projects = Store.getParaEntities('project', { onlyActive: true });
        projSel.innerHTML = `<option value="">(선택 안 함 / 2개 이상 시 새 프로젝트 자동 생성)</option>` +
          projects.map((p) => `<option value="${esc(p.id)}">${esc(Store.getParaCode(p))} ${esc(p.name)}</option>`).join('');
      }

      $('gcm-btn-yes-action')?.classList.add('active');
      $('gcm-btn-no-action')?.classList.remove('active');
      $('gcm-branch-yes')?.classList.remove('is-hidden');
      $('gcm-branch-no')?.classList.add('is-hidden');

      renderClarifyActionRows();
      modal.style.display = 'flex';
    }

    // ==================== 2. ALL NEXT ACTIONS VIEW (GTD + CONTEXT/TIME/ENERGY) ====================
    function renderNextActionsView(canvas, { onOpenProjectDetail }) {
      Store.syncOverdueTasksToWaiting();
      const opts = Store.state.gtdTagOptions || { contexts: [], times: [], energies: [] };
      const allProjects = Store.getParaEntities('project', { onlyActive: true });
      const allEntries = Store.getProjectNextActionEntries(null, hooks.isItemVisible);

      const filteredEntries = allEntries.filter((e) => {
        if (naFilterContext !== 'all' && e.context !== naFilterContext) return false;
        if (naFilterTime !== 'all' && e.time !== naFilterTime) return false;
        if (naFilterEnergy !== 'all' && e.energy !== naFilterEnergy) return false;
        if (naFilterProject !== 'all') {
          if (naFilterProject === 'none' && e.project) return false;
          if (naFilterProject !== 'none' && e.project?.id !== naFilterProject) return false;
        }
        if (naOnlyRunning && !e.isRunningTask) return false;
        return true;
      });

      const allDocs = Store.collectAllNodes(Store.state.fileSystem).filter((n) => n && n.type === 'doc' && hooks.isItemVisible(n));
      const waitingDocs = allDocs.filter((d) => !d.completed && d.gtdStatus === 'waiting');
      const somedayDocs = allDocs.filter((d) => !d.completed && d.gtdStatus === 'someday');

      // Group entries by project
      const grouped = new Map();
      filteredEntries.forEach((e) => {
        const key = e.project ? e.project.id : '__standalone__';
        if (!grouped.has(key)) grouped.set(key, { project: e.project, items: [] });
        grouped.get(key).items.push(e);
      });

      const renderTagGroup = (label, groupKey, list, activeVal, dataAttr) => `
        <div class="sb-gtd-filter-row">
          <span class="sb-gtd-flbl">${label}</span>
          <div class="sb-filter-group">
            <button type="button" class="sb-filter-chip${activeVal === 'all' ? ' active' : ''}" ${dataAttr}="all">전체</button>
            ${list.map((tag) => `<button type="button" class="sb-filter-chip${activeVal === tag ? ' active' : ''}" ${dataAttr}="${esc(tag)}">${esc(tag)}</button>`).join('')}
            <button type="button" class="sb-filter-chip sb-add-tag-chip" data-add-gtd-tag="${groupKey}">＋ 태그 추가</button>
          </div>
        </div>
      `;

      canvas.innerHTML = `
        <header class="sb-page-header">
          <div>
            <h1 class="sb-page-title">다음 행동 (GTD)</h1>
            <p class="sb-page-sub">현재 상황 · 허용 시간 · 인지적 부하(에너지)에 맞춰 지금 바로 실행할 다음 행동을 고르세요.</p>
          </div>
          <div class="sb-flex-gap-xs">
            <select id="sb-na-proj-filter" class="sb-field-select">
              <option value="all">모든 프로젝트</option>
              <option value="none"${naFilterProject === 'none' ? ' selected' : ''}>단독 행동 (프로젝트 없음)</option>
              ${allProjects.map((p) => `<option value="${esc(p.id)}"${naFilterProject === p.id ? ' selected' : ''}>${esc(Store.getParaCode(p))} ${esc(p.name)}</option>`).join('')}
            </select>
            <label class="sb-check-inline">
              <input type="checkbox" id="sb-na-only-running"${naOnlyRunning ? ' checked' : ''}>
              <span>현재 수행 중인 할일만</span>
            </label>
          </div>
        </header>

        <section class="sb-card">
          <div class="sb-subtabs">
            <button type="button" class="sb-subtab${naViewTab === 'actions' ? ' active' : ''}" data-natab="actions">다음 행동 <span>${filteredEntries.length}</span></button>
            <button type="button" class="sb-subtab${naViewTab === 'waiting' ? ' active' : ''}" data-natab="waiting">위임 · 누락 대기 <span>${waitingDocs.length}</span></button>
            <button type="button" class="sb-subtab${naViewTab === 'someday' ? ' active' : ''}" data-natab="someday">언젠가 (Someday) <span>${somedayDocs.length}</span></button>
          </div>

          ${naViewTab === 'actions' ? `
            <div class="sb-gtd-filter-box">
              ${renderTagGroup('상황 (Context)', 'contexts', opts.contexts || [], naFilterContext, 'data-fctx')}
              ${renderTagGroup('허용 시간 (Time)', 'times', opts.times || [], naFilterTime, 'data-ftime')}
              ${renderTagGroup('인지적 부하 (Energy)', 'energies', opts.energies || [], naFilterEnergy, 'data-fenergy')}
            </div>

            <div class="sb-na-groups" id="sb-na-groups">
              ${grouped.size === 0 ? `<div class="sb-empty-line"><span>조건에 맞는 다음 행동이 없어요. 수신함 카드의 [명확화] 또는 프로젝트 상세에서 다음 행동을 추가해 보세요.</span></div>` : Array.from(grouped.values()).map(({ project, items }) => {
                const missedCnt = project ? Store.getProjectOverdueMissedTasks(project.id, hooks.isItemVisible).length : 0;
                return `
                  <div class="sb-na-group-card${missedCnt > 0 ? ' is-overdue-proj' : ''}">
                    <div class="sb-na-group-head">
                      ${project
                        ? `<button type="button" class="sb-proj-name-btn" data-open-proj="${esc(project.id)}"><span class="sb-code-pill-xs">${esc(Store.getParaCode(project))}</span><strong>${esc(project.name)}</strong></button>`
                        : `<strong>단독 다음 행동 (프로젝트 미지정)</strong>`}
                      ${missedCnt > 0 ? `<span class="sb-overdue-badge">⚠️ 수행일 누락 ${missedCnt}건 (대기 이동됨)</span>` : ''}
                    </div>
                    <div class="sb-na-item-list">
                      ${items.map((it) => `
                        <div class="sb-na-row" data-doc-id="${esc(it.doc.id)}" data-na-id="${esc(it.id)}" data-kind="${it.kind}">
                          <button type="button" class="sb-checkbox-box" data-naact="done" title="다음 행동 완료">${svg('check', 11)}</button>
                          <div class="sb-na-row-main">
                            <div class="sb-na-text">${esc(it.text)} ${it.isRunningTask ? `<span class="sb-running-pill">현재 수행중</span>` : ''}</div>
                            <div class="sb-na-meta">원본 할일: <button type="button" class="sb-empty-cta" data-naact="open-doc">${esc(it.doc.name.replace(/\.md$/i, ''))}</button></div>
                          </div>
                          <div class="sb-na-tags">
                            <span class="sb-gtd-tag is-ctx">${esc(it.context)}</span>
                            <span class="sb-gtd-tag is-time">${esc(it.time)}</span>
                            <span class="sb-gtd-tag is-en">${esc(it.energy)}</span>
                          </div>
                        </div>
                      `).join('')}
                    </div>
                  </div>
                `;
              }).join('')}
            </div>
          ` : ''}

          ${naViewTab === 'waiting' ? `
            <div class="sb-inbox-full-list">
              ${waitingDocs.length === 0 ? `<div class="sb-empty-line"><span>위임 대기 중이거나 기간이 누락된 할일이 없습니다.</span></div>` : waitingDocs.map((d) => `
                <div class="sb-inbox-full-row${d.missedToWaiting ? ' is-overdue-row' : ''}" data-wdoc="${esc(d.id)}">
                  <div class="sb-inbox-item-text" data-wact="open">
                    <div class="sb-inbox-item-title">
                      ${d.missedToWaiting ? `<span class="sb-overdue-badge">기간 누락</span>` : `<span class="sb-status-pill is-hold">위임 대기</span>`}
                      ${esc(d.name.replace(/\.md$/i, ''))}
                    </div>
                    <div class="sb-inbox-item-snippet">
                      ${d.delegatedTo ? `위임 대상: ${esc(d.delegatedTo)}` : ''}
                      ${d.endDate ? ` · 마감 ${esc(d.endDate)}` : ''}
                    </div>
                  </div>
                  <div class="sb-flex-gap-xs">
                    <button type="button" class="sb-btn-subtle" data-wact="resume">다음 행동으로 복귀</button>
                    <button type="button" class="sb-btn-primary-sm" data-wact="done">완료</button>
                  </div>
                </div>
              `).join('')}
            </div>
          ` : ''}

          ${naViewTab === 'someday' ? `
            <div class="sb-inbox-full-list">
              ${somedayDocs.length === 0 ? `<div class="sb-empty-line"><span>언젠가(Someday) 목록이 비어 있습니다.</span></div>` : somedayDocs.map((d) => `
                <div class="sb-inbox-full-row" data-sdoc="${esc(d.id)}">
                  <div class="sb-inbox-item-text" data-sdact="open">
                    <div class="sb-inbox-item-title">☁️ ${esc(d.name.replace(/\.md$/i, ''))}</div>
                    <div class="sb-inbox-item-snippet">${esc(String(d.summary || '').slice(0, 90))}</div>
                  </div>
                  <div class="sb-flex-gap-xs">
                    <button type="button" class="sb-btn-subtle" data-sdact="clarify">명확화(활성화)</button>
                    <button type="button" class="sb-mini-icon-act is-del" data-sdact="del">${svg('trash', 12)}</button>
                  </div>
                </div>
              `).join('')}
            </div>
          ` : ''}
        </section>
      `;

      // Bind subtabs & filters
      canvas.querySelectorAll('[data-natab]').forEach((b) => b.addEventListener('click', () => {
        naViewTab = b.dataset.natab;
        renderNextActionsView(canvas, { onOpenProjectDetail });
      }));
      $('sb-na-proj-filter')?.addEventListener('change', (e) => {
        naFilterProject = e.target.value;
        renderNextActionsView(canvas, { onOpenProjectDetail });
      });
      $('sb-na-only-running')?.addEventListener('change', (e) => {
        naOnlyRunning = e.target.checked;
        renderNextActionsView(canvas, { onOpenProjectDetail });
      });
      canvas.querySelectorAll('[data-fctx]').forEach((b) => b.addEventListener('click', () => { naFilterContext = b.dataset.fctx; renderNextActionsView(canvas, { onOpenProjectDetail }); }));
      canvas.querySelectorAll('[data-ftime]').forEach((b) => b.addEventListener('click', () => { naFilterTime = b.dataset.ftime; renderNextActionsView(canvas, { onOpenProjectDetail }); }));
      canvas.querySelectorAll('[data-fenergy]').forEach((b) => b.addEventListener('click', () => { naFilterEnergy = b.dataset.fenergy; renderNextActionsView(canvas, { onOpenProjectDetail }); }));
      canvas.querySelectorAll('[data-add-gtd-tag]').forEach((b) => {
        b.addEventListener('click', () => {
          const grp = b.dataset.addGtdTag;
          const labelMap = { contexts: '상황 (예: @카페)', times: '허용 시간 (예: @45분)', energies: '에너지 (예: @최상)' };
          const val = prompt(`새 ${labelMap[grp]} 태그를 입력하세요:`);
          if (!val || !val.trim()) return;
          Store.addCustomGtdTag(grp, val);
          hooks.showToast(`태그 추가됨: ${val.startsWith('@') ? val : '@' + val}`);
          renderNextActionsView(canvas, { onOpenProjectDetail });
        });
      });

      canvas.querySelectorAll('[data-open-proj]').forEach((b) => b.addEventListener('click', () => onOpenProjectDetail?.(b.dataset.openProj)));

      canvas.querySelectorAll('.sb-na-row').forEach((row) => {
        const doc = Store.findNodeAndParent(row.dataset.docId)?.node;
        if (!doc) return;
        row.querySelector('[data-naact="open-doc"]')?.addEventListener('click', () => openCardPropertiesModal(doc, () => renderNextActionsView(canvas, opts)));
        row.querySelector('[data-naact="done"]')?.addEventListener('click', () => {
          if (row.dataset.kind === 'sub-action') {
            Store.toggleNextActionOnDoc(doc, row.dataset.naId);
            hooks.saveAndRender();
            hooks.showToast('✅ 다음 행동을 완료했습니다.');
          } else {
            doc.completed = true;
            doc.completedAt = Date.now();
            doc.status = 'done';
            doc.gtdStatus = 'done';
            Store.touchNode(doc);
            hooks.saveAndRender();
            Store.notifyDocCompletionChanged?.(doc);
            hooks.showToast('✅ 할일 완료됨');
          }
          renderNextActionsView(canvas, { onOpenProjectDetail });
        });
      });

      canvas.querySelectorAll('[data-wdoc]').forEach((row) => {
        const doc = Store.findNodeAndParent(row.dataset.wdoc)?.node;
        if (!doc) return;
        row.querySelector('[data-wact="open"]')?.addEventListener('click', () => openCardPropertiesModal(doc, () => renderNextActionsView(canvas, opts)));
        row.querySelector('[data-wact="resume"]')?.addEventListener('click', () => {
          doc.gtdStatus = 'next';
          doc.missedToWaiting = false;
          doc.endDate = formatDayMsYmd(parseYmdMs(Store.getLocalYmd()) + 3 * 86400000);
          Store.touchNode(doc);
          hooks.saveAndRender();
          hooks.showToast('🔄 다음 행동으로 복귀하고 마감일을 +3일 재조정했습니다.');
          renderNextActionsView(canvas, { onOpenProjectDetail });
        });
        row.querySelector('[data-wact="done"]')?.addEventListener('click', () => {
          doc.completed = true;
          doc.completedAt = Date.now();
          doc.status = 'done';
          doc.gtdStatus = 'done';
          doc.missedToWaiting = false;
          Store.touchNode(doc);
          hooks.saveAndRender();
          Store.notifyDocCompletionChanged?.(doc);
          renderNextActionsView(canvas, { onOpenProjectDetail });
        });
      });

      canvas.querySelectorAll('[data-sdoc]').forEach((row) => {
        const doc = Store.findNodeAndParent(row.dataset.sdoc)?.node;
        if (!doc) return;
        row.querySelector('[data-sdact="open"]')?.addEventListener('click', () => openCardPropertiesModal(doc, () => renderNextActionsView(canvas, opts)));
        row.querySelector('[data-sdact="clarify"]')?.addEventListener('click', () => openClarifyModal(doc));
        row.querySelector('[data-sdact="del"]')?.addEventListener('click', () => {
          const found = Store.findNodeAndParent(doc.id);
          if (found?.parent?.children) {
            Store.recordDeletedNode?.(doc);
            Store.recordDeletedNode?.(doc);
          found.parent.children = found.parent.children.filter((c) => c.id !== doc.id);
            hooks.saveAndRender();
            renderNextActionsView(canvas, { onOpenProjectDetail });
          }
        });
      });
    }

    // ==================== 3. PROGRESSIVE SUMMARIZATION 4-STAGE READER (추출) ====================
    function wrapSelectionInReader(tagName, className) {
      const reader = $('exm-reader-body');
      const sel = window.getSelection();
      if (!reader || !sel || sel.rangeCount === 0 || sel.isCollapsed) return false;
      const range = sel.getRangeAt(0);
      if (!reader.contains(range.commonAncestorContainer)) return false;
      const text = range.toString();
      if (!text.trim()) return false;
      const wrapper = document.createElement(tagName);
      wrapper.className = className;
      try {
        range.surroundContents(wrapper);
      } catch (_) {
        const frag = range.extractContents();
        wrapper.appendChild(frag);
        range.insertNode(wrapper);
      }
      sel.removeAllRanges();
      return true;
    }

    function saveExtractStateFromDom() {
      if (!extractDoc) return;
      const reader = $('exm-reader-body');
      if (reader) extractDoc.extractHtml = reader.innerHTML;
      extractDoc.extractStage = extractStageCur;
      const s1 = String($('exm-sum-1')?.value || '').trim();
      const s2 = String($('exm-sum-2')?.value || '').trim();
      const s3 = String($('exm-sum-3')?.value || '').trim();
      extractDoc.extractSummaryLines = [s1, s2, s3];
      if (extractStageCur >= 4 && (s1 || s2 || s3)) {
        const cleanBody = String(extractDoc.summary || '').replace(/^> \[3줄 요약\][\s\S]*?\n---\n\n/, '');
        const summaryBlock =
          `> [3줄 요약]\n` +
          (s1 ? `> 1. ${s1}\n` : '') +
          (s2 ? `> 2. ${s2}\n` : '') +
          (s3 ? `> 3. ${s3}\n` : '') +
          `---\n\n`;
        extractDoc.summary = summaryBlock + cleanBody;
      }
      Store.touchNode(extractDoc);
      Store.persistFS();
    }

    function updateExtractStageUI() {
      const stageLabels = {
        1: '1단계 · 원본 읽기 — [2단계 시작]을 눌러 중요한 문장을 드래그해 굵게 표시하세요.',
        2: '2단계 · 굵게 전처리 — 본문에서 중요한 문장을 마우스로 드래그하면 자동으로 굵게 표시됩니다.',
        3: '3단계 · 형광펜 전처리 — 굵은 문장 중 핵심 구절을 드래그하면 형광펜으로 강조됩니다. (부족하면 2단계 복귀 가능)',
        4: '4단계 · 내 말로 3줄 요약 — 맨 위 3줄 요약 칸에 핵심 내용을 내 언어로 정리하고 완료하세요.'
      };
      document.querySelectorAll('#exm-stepper .sb-ex-step').forEach((el) => {
        const st = Number(el.dataset.exstep);
        el.classList.toggle('active', st === extractStageCur);
        el.classList.toggle('done', st < extractStageCur);
      });
      if ($('exm-stage-guide')) $('exm-stage-guide').textContent = stageLabels[extractStageCur] || '';
      $('exm-summary-box')?.classList.toggle('is-hidden', extractStageCur < 4);
      $('exm-back-stage2')?.classList.toggle('is-hidden', extractStageCur !== 3);
      $('exm-btn-apply-bold')?.classList.toggle('is-hidden', extractStageCur !== 2);
      $('exm-btn-apply-hl')?.classList.toggle('is-hidden', extractStageCur !== 3);
      const nextBtn = $('exm-next-stage-btn');
      if (nextBtn) {
        if (extractStageCur === 1) nextBtn.textContent = '2단계(굵게) 시작 →';
        else if (extractStageCur === 2) nextBtn.textContent = '2단계 완료 → 3단계(형광펜)';
        else if (extractStageCur === 3) nextBtn.textContent = '3단계 완료 → 4단계(3줄 요약)';
        else nextBtn.textContent = '✓ 4단계(추출 완료) 저장';
      }
    }

    function bindExtractModalOnce() {
      const modal = $('extract-reader-modal');
      if (!modal || modal.dataset.bound === '1') return;
      modal.dataset.bound = '1';

      const close = () => {
        saveExtractStateFromDom();
        modal.style.display = 'none';
        extractDoc = null;
        hooks.saveAndRender();
      };
      $('exm-close-btn')?.addEventListener('click', close);
      modal.addEventListener('click', (e) => { if (e.target === modal) close(); });

      // Auto-format on mouse drag selection in Stage 2 (Bold) & Stage 3 (Highlight)!
      $('exm-reader-body')?.addEventListener('mouseup', () => {
        if (extractStageCur === 2) {
          if (wrapSelectionInReader('strong', 'sb-ex-bold')) saveExtractStateFromDom();
        } else if (extractStageCur === 3) {
          if (wrapSelectionInReader('mark', 'sb-ex-hl')) saveExtractStateFromDom();
        }
      });

      $('exm-btn-apply-bold')?.addEventListener('click', () => {
        if (wrapSelectionInReader('strong', 'sb-ex-bold')) saveExtractStateFromDom();
        else hooks.showToast('본문에서 굵게 만들 문장을 먼저 드래그 선택해 주세요.');
      });
      $('exm-btn-apply-hl')?.addEventListener('click', () => {
        if (wrapSelectionInReader('mark', 'sb-ex-hl')) saveExtractStateFromDom();
        else hooks.showToast('본문에서 형광펜으로 강조할 구절을 먼저 드래그 선택해 주세요.');
      });

      $('exm-back-stage2')?.addEventListener('click', () => {
        extractStageCur = 2;
        saveExtractStateFromDom();
        updateExtractStageUI();
        hooks.showToast('↩️ 2단계(굵게)로 돌아왔습니다. 부족한 문장을 추가로 굵게 표시하세요.');
      });

      $('exm-next-stage-btn')?.addEventListener('click', () => {
        if (extractStageCur < 4) {
          extractStageCur++;
          saveExtractStateFromDom();
          updateExtractStageUI();
          Store.logChange({ category: 'task', message: `자료 추출 ${extractStageCur}단계 진행: "${extractDoc?.name || ''}"` });
        } else {
          saveExtractStateFromDom();
          Store.logChange({ category: 'task', message: `자료 추출 4단계(3줄 요약) 완료: "${extractDoc?.name || ''}"` });
          modal.style.display = 'none';
          extractDoc = null;
          hooks.saveAndRender();
          hooks.showToast('✨ 4단계 점진적 요약(추출)이 완료되었습니다!');
        }
      });
    }

    function openExtractModal(doc) {
      if (!doc) return;
      bindExtractModalOnce();
      const modal = $('extract-reader-modal');
      if (!modal) return;
      extractDoc = doc;
      extractStageCur = Math.max(1, Math.min(4, Number(doc.extractStage || 2)));
      if ($('exm-doc-title')) $('exm-doc-title').textContent = String(doc.name || '').replace(/\.md$/i, '');

      const reader = $('exm-reader-body');
      if (reader) {
        if (doc.extractHtml) {
          reader.innerHTML = doc.extractHtml;
        } else {
          const raw = String(doc.summary || '내용이 없습니다. 마크다운 편집기에서 본문을 먼저 작성해 주세요.');
          reader.innerHTML = raw
            .split(/\n{2,}/)
            .map((p) => `<p>${esc(p).replace(/\n/g, '<br>')}</p>`)
            .join('');
        }
      }
      const lines = Array.isArray(doc.extractSummaryLines) ? doc.extractSummaryLines : ['', '', ''];
      if ($('exm-sum-1')) $('exm-sum-1').value = lines[0] || '';
      if ($('exm-sum-2')) $('exm-sum-2').value = lines[1] || '';
      if ($('exm-sum-3')) $('exm-sum-3').value = lines[2] || '';

      updateExtractStageUI();
      modal.style.display = 'flex';
    }

    // ==================== 4. MASTER GANTT CHART (ALL PROJECTS + DnD ORDER + FILTER) ====================
    function renderMasterGanttView(canvas, { onOpenProjectDetail }) {
      Store.syncOverdueTasksToWaiting();
      const todayYmd = Store.getLocalYmd();
      const todayMs = parseYmdMs(todayYmd);
      const goals = (Store.state.lifeGoals || []).filter((g) => g.title);

      let projects = Store.getParaEntities('project', { onlyActive: true });
      projects.sort((a, b) => (Number(a.ganttOrder || 0) - Number(b.ganttOrder || 0)) || (a.paraNumber - b.paraNumber));

      projects = projects.filter((p) => {
        if (mgGoalFilter !== 'all' && p.lifeGoalId !== mgGoalFilter) return false;
        const naCnt = Store.getProjectNextActionEntries(p.id, hooks.isItemVisible).length;
        const overdueCnt = Store.getProjectOverdueMissedTasks(p.id, hooks.isItemVisible).length;
        if (mgFilter === 'has-next' && naCnt === 0) return false;
        if (mgFilter === 'overdue' && overdueCnt === 0) return false;
        if (mgFilter === 'active' && p.status === 'hold') return false;
        return true;
      });

      // Compute timeline range across all projects and their dated cards
      let minMs = todayMs - 3 * 86400000;
      let maxMs = todayMs + 28 * 86400000;
      const projMeta = projects.map((p) => {
        const docs = Store.getProjectLinkedDocs(p.id, hooks.isItemVisible);
        const dated = docs.filter((d) => d.startDate && d.endDate);
        const milestones = docs.filter((d) => Store.getCardRole(d) === 'M' && (d.endDate || d.startDate));
        const naCnt = Store.getProjectNextActionEntries(p.id, hooks.isItemVisible).length;
        const overdueCnt = Store.getProjectOverdueMissedTasks(p.id, hooks.isItemVisible).length;
        let pStart = parseYmdMs(p.createdAt ? formatDayMsYmd(p.createdAt) : todayYmd);
        let pEnd = parseYmdMs(p.dueDate) || (todayMs + 14 * 86400000);
        dated.forEach((d) => {
          const s = parseYmdMs(d.startDate);
          const e = parseYmdMs(d.endDate);
          if (s && s < pStart) pStart = s;
          if (e && e > pEnd) pEnd = e;
        });
        if (pStart < minMs) minMs = pStart - 86400000;
        if (pEnd > maxMs) maxMs = pEnd + 2 * 86400000;
        return { p, dated, milestones, naCnt, overdueCnt, pStart, pEnd };
      });

      const totalDays = Math.max(14, Math.round((maxMs - minMs) / 86400000) + 1);
      const todayPct = Math.max(0, Math.min(100, ((todayMs - minMs) / (totalDays * 86400000)) * 100));
      const tickCount = 8;
      const ticksHtml = Array.from({ length: tickCount }).map((_, i) => {
        const tickMs = minMs + Math.round((i / (tickCount - 1)) * (totalDays - 1)) * 86400000;
        return `<span class="sb-gantt-tick">${formatShortDate(formatDayMsYmd(tickMs))}</span>`;
      }).join('');

      canvas.innerHTML = `
        <header class="sb-page-header">
          <div>
            <h1 class="sb-page-title">전체 프로젝트 간트차트</h1>
            <p class="sb-page-sub">모든 프로젝트와 마일스톤(◆)을 한눈에 조망합니다. 프로젝트 행을 드래그앤드롭하여 순서를 변경할 수 있습니다.</p>
          </div>
          <div class="sb-flex-gap-xs">
            <select id="sb-mg-goal-filter" class="sb-field-select">
              <option value="all">모든 인생 목표</option>
              ${goals.map((g) => `<option value="${esc(g.id)}"${mgGoalFilter === g.id ? ' selected' : ''}>🎯 ${esc(g.title)}</option>`).join('')}
            </select>
          </div>
        </header>

        <section class="sb-card">
          <div class="sb-pd-filter-bar">
            <div class="sb-filter-group">
              <button type="button" class="sb-filter-chip${mgFilter === 'all' ? ' active' : ''}" data-mgf="all">전체 프로젝트</button>
              <button type="button" class="sb-filter-chip${mgFilter === 'has-next' ? ' active' : ''}" data-mgf="has-next">다음 행동 있는 프로젝트만</button>
              <button type="button" class="sb-filter-chip${mgFilter === 'active' ? ' active' : ''}" data-mgf="active">진행 중만</button>
              <button type="button" class="sb-filter-chip is-risk-a${mgFilter === 'overdue' ? ' active' : ''}" data-mgf="overdue">누락/지연 프로젝트만</button>
            </div>
          </div>

          ${projMeta.length === 0 ? `<div class="sb-empty-line"><span>필터 조건에 맞는 프로젝트가 없습니다.</span></div>` : `
            <div class="sb-gantt-board">
              <div class="sb-gantt-head">
                <div class="sb-gantt-head-left">프로젝트 (드래그로 순서 변경)</div>
                <div class="sb-gantt-head-axis">${ticksHtml}</div>
              </div>
              ${projMeta.map(({ p, dated, milestones, naCnt, overdueCnt, pStart, pEnd }) => {
                const lv = Store.getProjectLevel(p.id);
                const leftPct = Math.max(0, ((pStart - minMs) / (totalDays * 86400000)) * 100);
                const widthPct = Math.max(4, (((pEnd - pStart) + 86400000) / (totalDays * 86400000)) * 100);
                const barCls = overdueCnt > 0 ? 'is-delayed' : (p.status === 'hold' ? 'is-extended' : 'is-normal');
                const goal = Store.getLifeGoalById(p.lifeGoalId);
                return `
                  <div class="sb-gantt-row sb-mg-proj-row${overdueCnt > 0 ? ' is-overdue-row' : ''}" draggable="true" data-mg-pid="${esc(p.id)}">
                    <div class="sb-gantt-label">
                      <div class="sb-gantt-label-top">
                        <span class="sb-drag-handle" title="드래그하여 순서 변경">⋮⋮</span>
                        <span class="sb-lv-badge">Lv.${lv}</span>
                        <button type="button" class="sb-tc-title" data-mg-open="${esc(p.id)}">${esc(Store.getParaCode(p))} ${esc(p.name)}</button>
                      </div>
                      <div class="sb-gantt-label-sub">
                        <span>다음행동 ${naCnt} · 일정 ${dated.length}${goal ? ` · 🎯${esc(goal.title)}` : ''}</span>
                        ${overdueCnt > 0 ? `<span class="sb-overdue-badge">누락 ${overdueCnt}</span>` : ''}
                      </div>
                    </div>
                    <div class="sb-gantt-track" data-mg-open="${esc(p.id)}">
                      <div class="sb-gantt-today-line" style="left:${todayPct}%"></div>
                      <div class="sb-gantt-bar ${barCls}" style="left:${leftPct}%; width:${Math.min(100 - leftPct, widthPct)}%;">
                        <span>${p.progress}% · ${p.dueDate ? `~${formatShortDate(p.dueDate)}` : '진행중'}</span>
                      </div>
                      ${milestones.map((m) => {
                        const msDay = parseYmdMs(m.endDate || m.startDate);
                        if (!msDay) return '';
                        const mPct = Math.max(1, Math.min(98, ((msDay - minMs) / (totalDays * 86400000)) * 100));
                        return `<span class="sb-gantt-milestone" style="left:${mPct}%" title="◆ 마일스톤: ${esc(m.name.replace(/\.md$/i, ''))} (${esc(m.endDate || m.startDate)})">◆</span>`;
                      }).join('')}
                    </div>
                  </div>
                `;
              }).join('')}
            </div>
          `}
        </section>
      `;

      $('sb-mg-goal-filter')?.addEventListener('change', (e) => { mgGoalFilter = e.target.value; renderMasterGanttView(canvas, { onOpenProjectDetail }); });
      canvas.querySelectorAll('[data-mgf]').forEach((b) => b.addEventListener('click', () => { mgFilter = b.dataset.mgf; renderMasterGanttView(canvas, { onOpenProjectDetail }); }));
      canvas.querySelectorAll('[data-mg-open]').forEach((b) => b.addEventListener('click', () => onOpenProjectDetail?.(b.dataset.mgOpen, 'gantt')));

      // Drag and drop reordering of projects in Master Gantt
      canvas.querySelectorAll('.sb-mg-proj-row[data-mg-pid]').forEach((row) => {
        row.addEventListener('dragstart', (e) => {
          mgDragProjId = row.dataset.mgPid;
          row.classList.add('is-dragging');
          e.dataTransfer.effectAllowed = 'move';
        });
        row.addEventListener('dragend', () => {
          mgDragProjId = null;
          row.classList.remove('is-dragging');
          canvas.querySelectorAll('.sb-mg-proj-row').forEach((r) => r.classList.remove('is-drag-over'));
        });
        row.addEventListener('dragover', (e) => {
          e.preventDefault();
          if (mgDragProjId && mgDragProjId !== row.dataset.mgPid) row.classList.add('is-drag-over');
        });
        row.addEventListener('dragleave', () => row.classList.remove('is-drag-over'));
        row.addEventListener('drop', (e) => {
          e.preventDefault();
          row.classList.remove('is-drag-over');
          const targetId = row.dataset.mgPid;
          if (!mgDragProjId || !targetId || mgDragProjId === targetId) return;
          const ordered = Store.getParaEntities('project', { onlyActive: true })
            .sort((a, b) => (Number(a.ganttOrder || 0) - Number(b.ganttOrder || 0)) || (a.paraNumber - b.paraNumber));
          const fromIdx = ordered.findIndex((p) => p.id === mgDragProjId);
          const toIdx = ordered.findIndex((p) => p.id === targetId);
          if (fromIdx < 0 || toIdx < 0) return;
          const [moved] = ordered.splice(fromIdx, 1);
          ordered.splice(toIdx, 0, moved);
          ordered.forEach((p, idx) => { p.ganttOrder = idx + 1; });
          Store.persistParaEntities();
          hooks.showToast('↕️ 전체 간트차트 프로젝트 순서가 변경되었습니다.');
          renderMasterGanttView(canvas, { onOpenProjectDetail });
        });
      });
    }

    // ==================== 5. LIFE GOALS 5 MODAL ====================
    function bindLifeGoalsModalOnce() {
      const modal = $('life-goals-modal');
      if (!modal || modal.dataset.bound === '1') return;
      modal.dataset.bound = '1';
      const close = () => { modal.style.display = 'none'; };
      $('lgm-close-btn')?.addEventListener('click', close);
      $('lgm-cancel-btn')?.addEventListener('click', close);
      modal.addEventListener('click', (e) => { if (e.target === modal) close(); });

      $('lgm-form')?.addEventListener('submit', (e) => {
        e.preventDefault();
        const goals = [0, 1, 2, 3, 4].map((i) => ({
          id: `lg-${i + 1}`,
          title: $(`lgm-title-${i}`)?.value || '',
          desc: $(`lgm-desc-${i}`)?.value || '',
          color: $(`lgm-color-${i}`)?.value || '#4f46e5'
        }));
        Store.saveLifeGoals(goals);
        close();
        // 열려 있는 카드 속성 모달 또는 프로젝트 편집 모달의 인생 주요목표 드롭다운 즉시 갱신
        const cpmModal = $('card-props-modal');
        if (cpmModal && cpmModal.style.display === 'flex' && cpmCurrentDocId) {
          const curDoc = Store.findNodeAndParent(cpmCurrentDocId)?.node;
          if (curDoc) {
            syncDraftFieldsToDoc(curDoc);
            renderCardPropsBody(curDoc);
          }
        }
        const pemSel = $('pem-life-goal');
        if (pemSel) {
          const prevVal = pemSel.value;
          const activeGoals = (Store.state.lifeGoals || []).filter((g) => g && g.title);
          pemSel.innerHTML = '<option value="">연결 안 함</option>' +
            activeGoals.map((g, idx) => `<option value="${esc(g.id)}"${prevVal === g.id ? ' selected' : ''}>목표 ${idx + 1}: ${esc(g.title)}</option>`).join('');
        }
        hooks.saveAndRender();
        hooks.showToast('🎯 인생 주요목표 5가지가 저장되었습니다.');
      });
    }

    function openLifeGoalsModal() {
      bindLifeGoalsModalOnce();
      const modal = $('life-goals-modal');
      if (!modal) return;
      const goals = Store.state.lifeGoals || [];
      [0, 1, 2, 3, 4].forEach((i) => {
        const g = goals[i] || {};
        if ($(`lgm-title-${i}`)) $(`lgm-title-${i}`).value = g.title || '';
        if ($(`lgm-desc-${i}`)) $(`lgm-desc-${i}`).value = g.desc || '';
        if ($(`lgm-color-${i}`)) $(`lgm-color-${i}`).value = g.color || ['#4f46e5', '#0ea5e9', '#10b981', '#f59e0b', '#e11d48'][i];
      });
      modal.style.zIndex = '31000';
      modal.style.display = 'flex';
    }

    // ==================== 6. DAILY CHANGE HISTORY VIEW (일별 변경 이력) ====================
    let histRangeStart = '';
    let histRangeEnd = '';
    function renderChangeHistoryView(canvas) {
      const todayYmd = Store.getLocalYmd();
      if (!histRangeStart) histRangeStart = todayYmd;
      if (!histRangeEnd) histRangeEnd = todayYmd;
      const shiftDays = (ymd, delta) => {
        const d = new Date(`${ymd}T12:00:00`);
        d.setDate(d.getDate() + delta);
        const y = d.getFullYear(), m = String(d.getMonth() + 1).padStart(2, '0'), day = String(d.getDate()).padStart(2, '0');
        return `${y}-${m}-${day}`;
      };
      const grouped = Store.getChangeLogsGroupedByDate(histCatFilter, histSearch);
      const catLabel = {
        project: '프로젝트',
        task: '할일·행동',
        relation: '관계 DB',
        requirement: '요구사항',
        wiki: '나무위키',
        archive: '아카이브',
        goal: '인생목표',
        general: '일반'
      };

      canvas.innerHTML = `
        <header class="sb-page-header">
          <div>
            <h1 class="sb-page-title">일별 변경 이력</h1>
            <p class="sb-page-sub">기간을 지정해 변경 이력과 변동된 프로젝트·자료·카드를 자료구조 DB CSV로 내보내고, 다른 PC에서 기존 항목과 스마트 병합할 수 있습니다.</p>
          </div>
          <div style="display:flex; gap:8px; flex-wrap:wrap; align-items:center;">
            <button type="button" class="sb-btn-subtle" id="sb-import-qr-csv-btn">📥 CSV 복원·스마트병합</button>
            <button type="button" class="sb-btn-primary" id="sb-export-today-log-md">오늘 이력 MD 저장</button>
          </div>
        </header>

        <section class="sb-card" style="margin-bottom:12px; padding:12px 14px;">
          <div style="display:flex; align-items:center; justify-content:space-between; gap:10px; flex-wrap:wrap;">
            <div style="display:flex; align-items:center; gap:6px; flex-wrap:wrap;">
              <strong style="font-size:0.82rem;">📅 기간별 변경이력 · 변동항목 내보내기</strong>
              <input type="date" id="sb-hist-start-date" class="sb-field-input" value="${esc(histRangeStart)}" style="padding:4px 8px; font-size:0.78rem;">
              <span class="sb-muted-sm">~</span>
              <input type="date" id="sb-hist-end-date" class="sb-field-input" value="${esc(histRangeEnd)}" style="padding:4px 8px; font-size:0.78rem;">
              <button type="button" class="sb-mini-ghost" data-hrange="today">오늘</button>
              <button type="button" class="sb-mini-ghost" data-hrange="7d">최근 7일</button>
              <button type="button" class="sb-mini-ghost" data-hrange="30d">최근 30일</button>
            </div>
            <button type="button" class="sb-btn-primary" id="sb-export-period-log-qr">📄 기간 변경이력 CSV 내보내기</button>
          </div>
        </section>

        <section class="sb-card">
          <div class="sb-pd-filter-bar">
            <div class="sb-filter-group">
              ${[
                { k: 'all', lbl: '전체' },
                { k: 'project', lbl: '프로젝트' },
                { k: 'task', lbl: '할일·다음행동' },
                { k: 'wiki', lbl: '나무위키' },
                { k: 'relation', lbl: '관계 DB' },
                { k: 'requirement', lbl: '요구사항' },
                { k: 'archive', lbl: '아카이브' }
              ].map((c) => `<button type="button" class="sb-filter-chip${histCatFilter === c.k ? ' active' : ''}" data-hcat="${c.k}">${c.lbl}</button>`).join('')}
              <input type="text" id="sb-hist-search" class="sb-field-input" value="${esc(histSearch)}" placeholder="이력 검색..." style="margin-left:auto; max-width:220px;">
            </div>
          </div>

          ${grouped.length === 0 ? `<div class="sb-empty-line"><span>기록된 변경 이력이 아직 없습니다. 프로젝트를 만들거나 관계를 연결하면 자동으로 날짜별 기록이 쌓입니다.</span></div>` : grouped.map(([dateStr, logs]) => `
            <div class="sb-hist-day-group">
              <div class="sb-hist-day-head">
                <strong>${esc(dateStr)}</strong>
                <span>${logs.length}건</span>
              </div>
              <div class="sb-hist-list">
                ${logs.map((l) => `
                  <div class="sb-hist-row">
                    <span class="sb-hist-time">${esc(l.time)}</span>
                    <span class="sb-hist-cat is-cat-${esc(l.category)}">${esc(catLabel[l.category] || '변경')}</span>
                    ${l.projectName ? `<span class="sb-code-pill-xs">${esc(l.projectName)}</span>` : ''}
                    <span class="sb-hist-msg">${esc(l.message)}</span>
                  </div>
                `).join('')}
              </div>
            </div>
          `).join('')}
        </section>
      `;

      canvas.querySelectorAll('[data-hcat]').forEach((b) => b.addEventListener('click', () => { histCatFilter = b.dataset.hcat; renderChangeHistoryView(canvas); }));
      $('sb-hist-search')?.addEventListener('input', (e) => { histSearch = e.target.value; renderChangeHistoryView(canvas); });
      $('sb-hist-start-date')?.addEventListener('change', (e) => { histRangeStart = e.target.value || todayYmd; });
      $('sb-hist-end-date')?.addEventListener('change', (e) => { histRangeEnd = e.target.value || todayYmd; });
      canvas.querySelectorAll('[data-hrange]').forEach((btn) => {
        btn.addEventListener('click', () => {
          const k = btn.dataset.hrange;
          histRangeEnd = todayYmd;
          histRangeStart = k === '30d' ? shiftDays(todayYmd, -29) : (k === '7d' ? shiftDays(todayYmd, -6) : todayYmd);
          renderChangeHistoryView(canvas);
        });
      });
      $('sb-export-period-log-qr')?.addEventListener('click', () => {
        if (!global.BrainQrSync) { hooks.showToast('CSV 내보내기 모듈을 불러오지 못했습니다.'); return; }
        const startDate = $('sb-hist-start-date')?.value || histRangeStart || todayYmd;
        const endDate = $('sb-hist-end-date')?.value || histRangeEnd || todayYmd;
        const pkg = global.BrainQrSync.buildPeriodHistoryCsv({ startDate, endDate });
        global.BrainQrSync.openQrExportModal(pkg, hooks);
      });
      $('sb-import-qr-csv-btn')?.addEventListener('click', () => {
        if (!global.BrainQrSync) { hooks.showToast('CSV 내보내기 모듈을 불러오지 못했습니다.'); return; }
        global.BrainQrSync.openQrImportModal({
          ...hooks,
          onRestored: () => renderChangeHistoryView(canvas)
        });
      });
      $('sb-export-today-log-md')?.addEventListener('click', () => {
        const today = Store.getLocalYmd();
        const todayLogs = (Store.state.changeLogs || []).filter((l) => l.date === today);
        const md = `# ${today} 세컨드 브레인 일일 변경 이력\n\n` +
          (todayLogs.length
            ? todayLogs.map((l) => `- **${l.time}** [${catLabel[l.category] || l.category}] ${l.projectName ? `(${l.projectName}) ` : ''}${l.message}`).join('\n')
            : '- 기록된 변경 없음');
        const folder = hooks.getOrCreateDailyMemoFolder();
        const name = hooks.getUniqueNameInFolder(folder, `${today} 변경 이력`, '.md');
        const doc = Store.touchNode({
          id: Store.genId(),
          type: 'doc',
          name,
          icon: '📜',
          tag: '#변경이력 #일일기록',
          cardRole: 'S',
          summary: md,
          link: ''
        });
        folder.children.unshift(doc);
        hooks.syncDocAfterSave?.(doc);
        hooks.saveAndRender();
        hooks.launchItemDirectly(doc);
        hooks.showToast(`📜 "${name}" 저장되었습니다.`);
      });
    }

    // ==================== 7. CARD PROPERTIES & MEMBERSHIP MODAL (카드 속성 · 소속 · 다음행동 · 명확화) ====================
    let cpmCurrentDocId = null;
    let cpmOnUpdated = null;
    let cpmSelectedProjects = new Set();
    let cpmSelectedAreas = new Set();
    let cpmSelectedResources = new Set();
    let cpmSelectedRole = 'T';
    let cpmWfPickerSlot = null; // null | 'parent' | 'prev' | 'next' | 'sub'
    let cpmWfPickerQuery = '';
    const cpmProjCollapsedIds = new Set();
    let cpmProjTopOnly = false;
    const cpmWfCollapsedIds = new Set();
    let cpmWfTopOnly = false;

    function renderCardPropsBody(doc) {
      const bodyEl = $('cpm-body');
      if (!bodyEl || !doc) return;
      const role = cpmSelectedRole || Store.getCardRole(doc);
      const subtype = doc.resultSubtype || 'output';
      const parentDoc = doc.parentCardId ? Store.findNodeAndParent(doc.parentCardId)?.node : null;
      const descendants = Store.getAllDescendantCards(doc.id, hooks.isItemVisible);
      const projects = Store.getParaEntities('project', { onlyActive: true });
      const areas = Store.getParaEntities('area', { onlyActive: true });
      const resources = Store.getParaEntities('resource', { onlyActive: true });
      const opts = Store.state.gtdTagOptions || { context: [], time: [], energy: [] };
      const actions = Array.isArray(doc.nextActions) ? doc.nextActions : [];
      const tagsStr = Store.getCardTags(doc).join(', ');
      const displayName = String(doc.name || '').replace(/\.md$/i, '');

      const renderMultiChips = (list, selectedSet, groupKey) => {
        if (!list.length) return `<span class="sb-muted-sm">등록된 항목이 없습니다. 아래에서 바로 추가할 수 있어요.</span>`;
        return list.map((ent) => {
          const active = selectedSet.has(ent.id);
          return `
            <button type="button" class="sb-cpm-para-chip ${active ? 'active' : ''}" data-cpm-para-group="${groupKey}" data-eid="${esc(ent.id)}">
              <span class="sb-cpm-chk">${active ? '✓' : '+'}</span>
              <span class="sb-code-pill-xs">${esc(Store.getParaCode(ent))}</span>
              <span>${esc(ent.name)}</span>
            </button>
          `;
        }).join('');
      };

      const renderHierarchicalProjectChips = (list, selectedSet) => {
        if (!list.length) return `<span class="sb-muted-sm">등록된 항목이 없습니다. 아래에서 바로 추가할 수 있어요.</span>`;
        const ordered = global.BrainViewEngine?.buildOrderedProjects
          ? global.BrainViewEngine.buildOrderedProjects(list).out
          : list.map((proj) => ({ proj, level: 1 }));
        // 1레벨 루트 프로젝트별로 하위(2레벨·3레벨...) 프로젝트들을 묶어 표시
        const rootGroups = [];
        let curGroup = null;
        ordered.forEach(({ proj, level }) => {
          if (level === 1 || !curGroup) {
            curGroup = { root: proj, children: [] };
            rootGroups.push(curGroup);
          } else {
            curGroup.children.push({ proj, level });
          }
        });
        const renderChip = (ent, level) => {
          const active = selectedSet.has(ent.id);
          const indentPrefix = level > 1 ? `${'↳'.repeat(Math.min(level - 1, 3))} ` : '';
          return `
            <button type="button" class="sb-cpm-para-chip ${active ? 'active' : ''}" data-cpm-para-group="project" data-eid="${esc(ent.id)}" style="${level === 1 ? 'font-weight:700;' : `margin-left:${Math.min(level - 1, 3) * 10}px;`}">
              <span class="sb-cpm-chk">${active ? '✓' : '+'}</span>
              <span class="sb-code-pill-xs">${esc(Store.getParaCode(ent))}</span>
              <span>${indentPrefix}${esc(ent.name)}</span>
            </button>
          `;
        };
        return `
          <div style="display:flex; flex-direction:column; gap:6px; width:100%;">
            ${rootGroups.map((g) => {
              const hasKids = g.children.length > 0;
              const isCollapsed = cpmProjTopOnly || cpmProjCollapsedIds.has(g.root.id);
              return `
                <div style="padding:6px 8px; border-radius:8px; border:1px solid var(--border, rgba(148,163,184,0.25)); background:rgba(148,163,184,0.05);">
                  <div style="display:flex; flex-wrap:wrap; gap:6px; align-items:center;">
                    ${hasKids ? `<button type="button" class="sb-icon-btn-xs" data-cpm-proj-collapse="${esc(g.root.id)}" title="${isCollapsed ? '하위 프로젝트 펼치기' : '하위 프로젝트 접기 (1레벨만 보기)'}" style="font-weight:800; width:22px; height:22px;">${isCollapsed ? '+' : '−'}</button>` : ''}
                    ${renderChip(g.root, 1)}
                    ${hasKids && isCollapsed ? `<span class="sb-muted-sm" style="font-size:11px;">(하위 ${g.children.length}개 접힘)</span>` : ''}
                  </div>
                  ${hasKids && !isCollapsed ? `
                    <div style="display:flex; flex-wrap:wrap; gap:5px; margin-top:5px; padding-top:5px; border-top:1px dashed rgba(148,163,184,0.22);">
                      ${g.children.map((ch) => renderChip(ch.proj, ch.level)).join('')}
                    </div>
                  ` : ''}
                </div>
              `;
            }).join('')}
          </div>
        `;
      };

      const renderHierarchicalWfCandidates = (candidates) => {
        if (!candidates.length) return `<span class="sb-muted-sm">선택할 수 있는 카드가 없습니다.</span>`;
        const byId = new Map(candidates.map((c) => [c.id, c]));
        const childrenMap = new Map();
        candidates.forEach((c) => {
          const pid = (c.parentCardId && byId.has(c.parentCardId)) ? c.parentCardId : '__ROOT__';
          if (!childrenMap.has(pid)) childrenMap.set(pid, []);
          childrenMap.get(pid).push(c);
        });
        const rootGroups = [];
        const visited = new Set();
        const collectDesc = (pid, level, out) => {
          (childrenMap.get(pid) || []).forEach((child) => {
            if (visited.has(child.id)) return;
            visited.add(child.id);
            out.push({ card: child, level });
            collectDesc(child.id, level + 1, out);
          });
        };
        (childrenMap.get('__ROOT__') || []).forEach((root) => {
          if (visited.has(root.id)) return;
          visited.add(root.id);
          const kids = [];
          collectDesc(root.id, 2, kids);
          rootGroups.push({ root, children: kids });
        });
        candidates.forEach((c) => {
          if (!visited.has(c.id)) {
            visited.add(c.id);
            rootGroups.push({ root: c, children: [] });
          }
        });

        const renderCardChip = (cand, level) => {
          const r = Store.getCardRole(cand);
          const isCur = (cpmWfPickerSlot === 'parent' && doc.parentCardId === cand.id)
            || (cpmWfPickerSlot === 'prev' && doc.prevStepId === cand.id)
            || (cpmWfPickerSlot === 'next' && doc.nextStepId === cand.id);
          const indentPrefix = level > 1 ? `${'↳'.repeat(Math.min(level - 1, 3))} ` : '';
          return `
            <button type="button" class="sb-cpm-para-chip ${isCur ? 'active' : ''}" data-wf2d-assign="${esc(cand.id)}" style="${level === 1 ? 'font-weight:700;' : `margin-left:${Math.min(level - 1, 3) * 10}px;`}">
              <span class="sb-role-pill-xs is-role-${r.toLowerCase()}">${r}</span>
              <span>${indentPrefix}${esc(String(cand.name || '').replace(/\.md$/i, ''))}</span>
            </button>
          `;
        };

        return `
          <div style="display:flex; flex-direction:column; gap:5px; width:100%;">
            ${rootGroups.map((g) => {
              const hasKids = g.children.length > 0;
              const isCollapsed = cpmWfTopOnly || cpmWfCollapsedIds.has(g.root.id);
              return `
                <div style="padding:5px 7px; border-radius:7px; border:1px solid var(--border, rgba(148,163,184,0.22)); background:rgba(148,163,184,0.04);">
                  <div style="display:flex; flex-wrap:wrap; gap:5px; align-items:center;">
                    ${hasKids ? `<button type="button" class="sb-icon-btn-xs" data-cpm-wf-collapse="${esc(g.root.id)}" title="${isCollapsed ? '하위 카드 펼치기' : '하위 카드 접기 (1레벨만 보기)'}" style="font-weight:800; width:20px; height:20px;">${isCollapsed ? '+' : '−'}</button>` : ''}
                    ${renderCardChip(g.root, 1)}
                    ${hasKids && isCollapsed ? `<span class="sb-muted-sm" style="font-size:11px;">(하위 ${g.children.length}개 접힘)</span>` : ''}
                  </div>
                  ${hasKids && !isCollapsed ? `
                    <div style="display:flex; flex-wrap:wrap; gap:4px; margin-top:4px; padding-top:4px; border-top:1px dashed rgba(148,163,184,0.2);">
                      ${g.children.map((ch) => renderCardChip(ch.card, ch.level)).join('')}
                    </div>
                  ` : ''}
                </div>
              `;
            }).join('')}
          </div>
        `;
      };

      const ctxOpts = (Array.isArray(opts.contexts) && opts.contexts.length) ? opts.contexts : ['@PC', '@폰', '@외출', '@집', '@회의'];
      const timeOpts = (Array.isArray(opts.times) && opts.times.length) ? opts.times : ['@15분', '@30분', '@1시간', '@2시간'];
      const energyOpts = (Array.isArray(opts.energies) && opts.energies.length) ? opts.energies : ['@높음', '@중간', '@낮음'];
      const difficulty = doc.difficulty || 'medium';

      // Available S/R reference docs (project docs first, sorted by citation count desc)
      const allVisibleDocs = Store.collectAllNodes(Store.state.fileSystem)
        .filter((n) => n && n.type === 'doc' && n.id !== doc.id && hooks.isItemVisible(n));
      const candidateRefs = allVisibleDocs
        .filter((n) => {
          const r = Store.getCardRole(n);
          return r === 'S' || r === 'R';
        })
        .sort((a, b) => (Store.getDeliverableCitationCount(b.id) - Store.getDeliverableCitationCount(a.id)));
      const linkedRefSet = new Set(Store.getTaskReferencedDocs(doc.id).map((x) => x.id));
      const referencingTasks = (role === 'S' || role === 'R') ? Store.getDocReferencingTasks(doc.id, hooks.isItemVisible) : [];
      const citationCount = (role === 'S' || role === 'R') ? Store.getDeliverableCitationCount(doc.id) : 0;

      // Project requirements from selected projects
      const projReqs = [];
      cpmSelectedProjects.forEach((pid) => {
        const pEnt = Store.findParaEntity(pid);
        if (pEnt && Array.isArray(pEnt.requirements)) {
          pEnt.requirements.forEach((req) => {
            if (req.verdict !== 'drop') projReqs.push({ proj: pEnt, req });
          });
        }
      });
      const linkedReqSet = new Set(Store.getCardLinkedRequirementIds(doc));

      // 2D Vector Workflow Diagram data (for role === 'T' or 'M')
      const selectedProjEntities = Array.from(cpmSelectedProjects)
        .map((pid) => Store.findParaEntity(pid))
        .filter(Boolean);
      const wf2dSvgHtml = global.BrainWiki?.build2DWorkflowSvg
        ? global.BrainWiki.build2DWorkflowSvg(doc, {
            interactive: true,
            selectedProjects: selectedProjEntities,
            isItemVisible: hooks.isItemVisible
          })
        : '';

      const wfPickerSlotMeta = {
        parent: { title: '⬆️ 상위 업무 카드 지정', hint: '이 카드가 속할 상위 카드를 선택하세요.' },
        prev: { title: '◀ 이전 단계 (선행 업무) 지정', hint: '업무 절차상 이 업무 직전에 수행하는 카드를 선택하세요. (양방향 자동 연결)' },
        next: { title: '▶ 다음 단계 (후행 업무) 지정', hint: '업무 절차상 이 업무 다음에 이어지는 카드를 선택하세요. (양방향 자동 연결)' },
        sub: { title: '▼ 하위 실행 카드 지정 · 추가', hint: '이 단계를 수행하기 위해 필요한 기존 카드를 연결하거나 새 하위 카드를 추가하세요.' }
      };
      const existingSubIds = new Set(Store.getSubCards(doc.id, hooks.isItemVisible).map((x) => x.id));
      const descendantIds = new Set(descendants.map((x) => x.id));
      const wfPickerQ = String(cpmWfPickerQuery || '').trim().toLowerCase();
      const wfPickerCandidates = cpmWfPickerSlot
        ? allVisibleDocs
            .filter((n) => {
              if (cpmWfPickerSlot === 'parent' && descendantIds.has(n.id)) return false;
              if (cpmWfPickerSlot === 'sub' && (existingSubIds.has(n.id) || n.id === doc.parentCardId)) return false;
              if ((cpmWfPickerSlot === 'prev' || cpmWfPickerSlot === 'next') && !['T', 'M'].includes(Store.getCardRole(n))) return false;
              if (wfPickerQ && !String(n.name || '').toLowerCase().includes(wfPickerQ)) return false;
              return true;
            })
            .sort((a, b) => {
              const aRels = Store.getRelationsForNode(a.id).projects || [];
              const bRels = Store.getRelationsForNode(b.id).projects || [];
              const aSameProj = aRels.some((x) => cpmSelectedProjects.has(x.node?.id)) ? 2 : 0;
              const bSameProj = bRels.some((x) => cpmSelectedProjects.has(x.node?.id)) ? 2 : 0;
              const aSamePar = (doc.parentCardId && a.parentCardId === doc.parentCardId) ? 1 : 0;
              const bSamePar = (doc.parentCardId && b.parentCardId === doc.parentCardId) ? 1 : 0;
              return (bSameProj + bSamePar) - (aSameProj + aSamePar);
            })
            .slice(0, 20)
        : [];

      const primaryAction = actions.find((a) => !a.done) || actions[0] || null;

      bodyEl.innerHTML = `
        ${(role === 'T' || role === 'M') ? `
          <div class="sb-cpm-section sb-cpm-nextaction-top">
            <div class="sb-cpm-sec-title">⚡ 다음 행동 (1:1 첫 행동 · 제일 먼저 정의) <span class="sb-muted-sm">할일은 결과이고, 지금 바로 실행할 첫 행동이 다음 행동입니다</span></div>
            <div class="sb-cpm-na-add" style="margin-top:4px;">
              <input type="text" id="cpm-primary-na-text" class="edit-input" style="flex:1; font-weight:600;" value="${esc(primaryAction?.text || '')}" placeholder="지금 당장 실행할 1:1 다음 행동을 먼저 적으세요 (예: 견적서 초안 메일 발송)...">
              <select id="cpm-primary-na-ctx" class="sb-select-sm">${ctxOpts.map((t) => `<option value="${esc(t)}"${primaryAction?.context === t ? ' selected' : ''}>${esc(t)}</option>`).join('')}</select>
              <select id="cpm-primary-na-time" class="sb-select-sm">${timeOpts.map((t) => `<option value="${esc(t)}"${primaryAction?.time === t ? ' selected' : ''}>${esc(t)}</option>`).join('')}</select>
              <select id="cpm-primary-na-energy" class="sb-select-sm">${energyOpts.map((t) => `<option value="${esc(t)}"${primaryAction?.energy === t ? ' selected' : ''}>${esc(t)}</option>`).join('')}</select>
            </div>
          </div>
        ` : ''}

        ${parentDoc || descendants.length > 0 ? `
          <div class="sb-cpm-hierarchy-banner">
            ${parentDoc ? `<button type="button" class="sb-cpm-parent-link" data-cpm-jump-doc="${esc(parentDoc.id)}">⬆️ 상위 일: <strong>${esc(parentDoc.name.replace(/\.md$/i, ''))}</strong></button><button type="button" class="sb-btn-soft-sm" id="cpm-unlink-parent-banner" style="color:#dc2626; padding:2px 7px; font-size:0.72rem;" title="상위 할일 연결 취소">✕ 상위 해제</button>` : ''}
            ${descendants.length > 0 ? `<span class="sb-cpm-inherit-note">↳ 하위 일 <strong>${descendants.length}건</strong>도 선택한 프로젝트·영역에 자동 소속됩니다.</span>` : ''}
          </div>
        ` : ''}

        <div class="sb-cpm-section">
          <div class="sb-cpm-row-2">
            <label class="sb-cpm-field" style="flex:1;">
              <span>카드 이름</span>
              <input type="text" id="cpm-name" class="edit-input" value="${esc(displayName)}">
            </label>
          </div>
        </div>

        <div class="sb-cpm-section">
          <div class="sb-cpm-sec-title" style="display:flex; align-items:center; justify-content:space-between; gap:8px; flex-wrap:wrap;">
            <span>📅 설정 기간 · 시간 블록 <span class="sb-muted-sm">(구글 캘린더 · 수신함 기간 탭 연동)</span></span>
            ${(role === 'R' || role === 'S' || role === 'L') ? '' : `
              <div style="display:flex; gap:5px; align-items:center;">
                <button type="button" class="sb-btn-soft-sm" id="cpm-toggle-mini-cal" style="font-size:11px; padding:3px 8px;" title="미니 달력으로 시작일·종료일 범위 선택">📅 달력 선택</button>
                <button type="button" class="sb-btn-soft-sm" id="cpm-toggle-clock-start" style="font-size:11px; padding:3px 8px;" title="아날로그 시계로 시간 선택 (시침 클릭 + AM/PM)">🕒 시계 선택</button>
              </div>
            `}
          </div>
          ${(role === 'R' || role === 'S' || role === 'L') ? `
            <div class="sb-muted-sm" style="padding:8px 10px; border-radius:8px; background:rgba(148,163,184,0.12);">
              ${role === 'L'
                ? '📍 장소(L) 카드는 자주 가는 위치를 기억해 두는 전용 카드입니다. 아래 위치 칸에 정확한 주소를 적어두면 ![카드제목]으로 자동완성되고 네이버 지도의 [📍 저장장소]에 핀으로 표시됩니다.'
                : `📚 자료(${role}) 카드는 기간지남이 의미 없으므로 기간을 설정하지 않습니다. (할일(T) 또는 마일스톤(M)으로 역할을 변경하면 기간을 설정할 수 있습니다.)`}
            </div>
          ` : `
            <div class="sb-cpm-row-2">
              <label class="sb-cpm-field">
                <span>시작일</span>
                <div class="sb-cpm-picker-input-wrap">
                  <input type="date" id="cpm-start" class="edit-input" value="${esc(doc.startDate || '')}">
                  <button type="button" class="sb-cpm-picker-ico-btn" data-cpm-open-cal="1" title="미니 달력 열기">📅</button>
                </div>
              </label>
              <label class="sb-cpm-field">
                <span>종료 / 마일스톤일</span>
                <div class="sb-cpm-picker-input-wrap">
                  <input type="date" id="cpm-end" class="edit-input" value="${esc(doc.endDate || '')}">
                  <button type="button" class="sb-cpm-picker-ico-btn" data-cpm-open-cal="1" title="미니 달력 열기">📅</button>
                </div>
              </label>
              <label class="sb-cpm-field" style="max-width:138px;">
                <span>시작 시간 (선택)</span>
                <div class="sb-cpm-picker-input-wrap">
                  <input type="time" id="cpm-start-time" class="edit-input" value="${esc(doc.startTime || doc.coreTime || '')}">
                  <button type="button" class="sb-cpm-picker-ico-btn" data-cpm-open-clock="start" title="시계로 시작 시간 선택">🕒</button>
                </div>
              </label>
              <label class="sb-cpm-field" style="max-width:138px;">
                <span>종료 시간 (선택)</span>
                <div class="sb-cpm-picker-input-wrap">
                  <input type="time" id="cpm-end-time" class="edit-input" value="${esc(doc.endTime || '')}">
                  <button type="button" class="sb-cpm-picker-ico-btn" data-cpm-open-clock="end" title="시계로 종료 시간 선택">🕒</button>
                </div>
              </label>
            </div>
            <div id="cpm-mini-cal-pop" class="sb-cpm-mini-cal-pop" style="display:none;"></div>
            <div id="cpm-clock-pop" class="sb-cpm-clock-pop" style="display:none;"></div>
            ${(() => {
              const rObj = doc.routine || {};
              const rOn = Boolean(rObj.enabled && Array.isArray(rObj.days) && rObj.days.length > 0);
              const rDays = new Set(Array.isArray(rObj.days) ? rObj.days.map(Number) : []);
              const rTime = String(rObj.time || doc.startTime || doc.coreTime || '');
              const rKind = String(rObj.kind || 'quota');
              const wdList = [
                { d: 1, lbl: '월' }, { d: 2, lbl: '화' }, { d: 3, lbl: '수' },
                { d: 4, lbl: '목' }, { d: 5, lbl: '금' }, { d: 6, lbl: '토' }, { d: 0, lbl: '일' }
              ];
              return `
                <div class="sb-cpm-routine-box" style="margin-top:10px; padding:10px; border-radius:9px; border:1px solid var(--border, rgba(148,163,184,0.3)); background:rgba(16,185,129,0.06);">
                  <div style="display:flex; align-items:center; justify-content:space-between; gap:8px; flex-wrap:wrap;">
                    <label class="sb-check-inline" style="font-weight:700;">
                      <input type="checkbox" id="cpm-routine-enabled"${rOn ? ' checked' : ''}>
                      <span>🔁 매주 반복 루틴</span>
                    </label>
                    <div style="display:flex; gap:4px; flex-wrap:wrap;">
                      <button type="button" class="sb-btn-soft-sm" data-cpm-routine-preset="weekdays" style="font-size:11px; padding:2px 7px;">평일</button>
                      <button type="button" class="sb-btn-soft-sm" data-cpm-routine-preset="weekend" style="font-size:11px; padding:2px 7px;">주말</button>
                      <button type="button" class="sb-btn-soft-sm" data-cpm-routine-preset="daily" style="font-size:11px; padding:2px 7px;">매일</button>
                      <button type="button" class="sb-btn-soft-sm" data-cpm-routine-preset="clear" style="font-size:11px; padding:2px 7px; color:#ef4444;">해제</button>
                    </div>
                  </div>
                  <div id="cpm-routine-controls" style="display:${rOn ? 'flex' : 'none'}; align-items:center; gap:8px; flex-wrap:wrap; margin-top:8px;">
                    <div style="display:flex; gap:5px; flex-wrap:wrap;">
                      ${wdList.map((w) => `
                        <label style="display:inline-flex; align-items:center; gap:3px; padding:3px 7px; border-radius:6px; border:1px solid var(--border, rgba(148,163,184,0.35)); background:var(--surface, #fff); font-size:12px; font-weight:700; cursor:pointer;">
                          <input type="checkbox" data-cpm-routine-day="${w.d}"${rDays.has(w.d) ? ' checked' : ''}>
                          <span>${w.lbl}</span>
                        </label>
                      `).join('')}
                    </div>
                    <label style="display:inline-flex; align-items:center; gap:5px; font-size:12px; font-weight:600;">
                      <span>⏰ 루틴 시간</span>
                      <input type="time" id="cpm-routine-time" class="edit-input input-sm" style="width:118px;" value="${esc(rTime)}">
                    </label>
                    <label style="display:inline-flex; align-items:center; gap:5px; font-size:12px; font-weight:600;">
                      <span>종류</span>
                      <select id="cpm-routine-kind" class="sb-select-sm" style="height:28px; font-size:11.5px;">
                        <option value="quota"${rKind !== 'punctual' ? ' selected' : ''}>🏋️ 운동/공부류 (할당량 충족)</option>
                        <option value="punctual"${rKind === 'punctual' ? ' selected' : ''}>⏰ 약속류 (시간 엄수)</option>
                      </select>
                    </label>
                  </div>
                </div>
              `;
            })()}
          `}
        </div>

        <div class="sb-cpm-section">
          <div class="sb-cpm-role-row">
            <span class="sb-cpm-label">카드 유형</span>
            <div class="sb-cpm-role-pills">
              ${[
                { code: 'T', lbl: '할일' },
                { code: 'A', lbl: '⏱️ 행동' },
                { code: 'S', lbl: '소스' },
                { code: 'R', lbl: '자료' },
                { code: 'M', lbl: '마일' },
                { code: 'N', lbl: '메모' },
                { code: 'L', lbl: '📍 장소' }
              ].map((r) => `
                <button type="button" class="sb-cpm-role-pill ${role === r.code ? 'active' : ''}" data-cpm-role="${r.code}">${r.lbl}</button>
              `).join('')}
            </div>
          </div>

          ${role === 'A' ? (() => {
            const am = (doc.actionMeta && typeof doc.actionMeta === 'object') ? doc.actionMeta : { durationSec: 0, steps: [] };
            const steps = Array.isArray(am.steps) ? am.steps : [];
            const totalSec = Store.getActionTotalSeconds ? Store.getActionTotalSeconds(doc) : Number(am.durationSec || 0);
            const totalMin = Math.floor(totalSec / 60);
            const totalRemSec = totalSec % 60;
            const directMin = Math.floor(Number(am.durationSec || 0) / 60);
            const directSec = Number(am.durationSec || 0) % 60;
            const savedActions = Store.getSavedActions ? Store.getSavedActions().filter((a) => a.id !== doc.id) : [];
            return `
              <div class="sb-cpm-action-box" id="cpm-action-box">
                <div class="sb-cpm-action-head">
                  <strong>⏱️ 행동 소요시간 · 프로세스 · 시간 측정</strong>
                  <span class="sb-cpm-action-total-pill" id="cpm-action-total-pill">총 ${totalMin}분${totalRemSec ? ` ${totalRemSec}초` : ''}</span>
                </div>
                <div class="sb-muted-sm" style="margin-bottom:8px;">
                  오늘 할일에는 표시되지 않으며, <b>구글 캘린더 일정</b> 및 <b>타임 역산</b>에 사용됩니다.
                </div>
                <div class="sb-cpm-action-timer-row">
                  <div class="sb-cpm-action-direct">
                    <span class="sb-muted-sm">단독 소요시간:</span>
                    <input type="number" id="cpm-action-min" class="edit-input input-sm" min="0" max="600" value="${directMin}" style="width:62px;"${steps.length > 0 ? ' disabled title="하위 프로세스 합산으로 자동 계산됩니다"' : ''}>분
                    <input type="number" id="cpm-action-sec" class="edit-input input-sm" min="0" max="59" value="${directSec}" style="width:56px;"${steps.length > 0 ? ' disabled' : ''}>초
                  </div>
                  <div class="sb-cpm-action-sw">
                    <span class="sb-cpm-sw-display" id="cpm-action-sw-display">00:00</span>
                    <button type="button" class="sb-btn-primary-sm" id="cpm-action-sw-toggle">▶ 측정 시작</button>
                    <button type="button" class="sb-btn-soft-sm" id="cpm-action-sw-apply" title="측정한 시간을 이 행동의 소요시간에 반영">💾 반영</button>
                    <button type="button" class="sb-btn-soft-sm" id="cpm-action-sw-reset">↺</button>
                  </div>
                </div>

                <div class="sb-cpm-action-steps-block">
                  <div class="sb-cpm-action-subhead">🔗 프로세스 (하위 행동 구성 — 예: 양치하기 3분 + 샤워하기 4분)</div>
                  <div class="sb-cpm-action-steps-list" id="cpm-action-steps-list">
                    ${steps.length === 0
                      ? `<div class="sb-muted-sm">등록된 하위 행동이 없습니다. 아래에서 기존 행동을 불러오거나 직접 추가하세요.</div>`
                      : steps.map((st, idx) => {
                          const sSec = Number(st.durationSec || 0);
                          const sm = Math.floor(sSec / 60);
                          const ss = sSec % 60;
                          return `
                            <div class="sb-cpm-action-step-row" data-astep-idx="${idx}">
                              <span class="sb-cpm-step-num">${idx + 1}</span>
                              <span class="sb-cpm-step-title">${esc(st.title || '단계')}</span>
                              <span class="sb-cpm-step-dur">${sm}분${ss ? ` ${ss}초` : ''}</span>
                              <button type="button" class="sb-btn-soft-sm" data-astep-measure="${idx}" style="font-size:11px; padding:2px 6px;" title="이 단계 소요시간을 스톱워치로 측정">⏱️ 측정</button>
                              <button type="button" class="sb-btn-soft-sm" data-astep-del="${idx}" style="font-size:11px; padding:2px 6px; color:#ef4444;">✕</button>
                            </div>
                          `;
                        }).join('')}
                  </div>
                  <div class="sb-cpm-action-step-add">
                    <input type="text" id="cpm-action-step-title" class="edit-input input-sm" placeholder="하위 행동명 (예: 양치하기)" style="flex:1; min-width:120px;">
                    <input type="number" id="cpm-action-step-min" class="edit-input input-sm" min="0" max="300" value="3" style="width:58px;">분
                    <button type="button" class="sb-btn-soft-sm" id="cpm-action-step-add-btn">＋ 추가</button>
                  </div>
                  ${savedActions.length > 0 ? `
                    <div class="sb-cpm-action-pick-row">
                      <select id="cpm-action-link-sel" class="sb-select-sm" style="flex:1; height:28px;">
                        <option value="">저장된 행동 카드에서 불러오기...</option>
                        ${savedActions.map((a) => `<option value="${esc(a.id)}">⏱️ ${esc(a.name)} (${Math.floor(a.totalSec / 60)}분${a.totalSec % 60 ? ` ${a.totalSec % 60}초` : ''})</option>`).join('')}
                      </select>
                      <button type="button" class="sb-btn-soft-sm" id="cpm-action-link-btn">＋ 연결</button>
                    </div>
                  ` : ''}
                </div>

                <div class="sb-cpm-action-reverse-box">
                  <div class="sb-cpm-action-subhead">⏰ 타임 역산 & 구글 캘린더 일정 추가</div>
                  <div style="display:flex; align-items:center; gap:8px; flex-wrap:wrap;">
                    <label style="display:inline-flex; align-items:center; gap:5px; font-size:12px; font-weight:600;">
                      <span>목표 완료/출발 시각</span>
                      <input type="time" id="cpm-action-target-time" class="edit-input input-sm" style="width:118px;" value="${esc(doc.endTime || '08:00')}">
                    </label>
                    <span class="sb-muted-sm" id="cpm-action-reverse-preview"></span>
                    <button type="button" class="sb-btn-primary-sm" id="cpm-action-apply-schedule" style="margin-left:auto;">📅 오늘 일정에 역산 반영</button>
                  </div>
                </div>
              </div>
            `;
          })() : ''}

          <div class="sb-cpm-unified-row">
            <label class="sb-cpm-field" style="flex:1; min-width:190px;">
              <span style="display:flex; align-items:center; justify-content:space-between; gap:6px;">
                <span>🎯 인생 주요목표 연결</span>
                <button type="button" class="sb-btn-soft-sm" id="cpm-edit-life-goals-btn" style="font-size:11px; padding:1px 7px; height:22px;">✏️ 목표 설정</button>
              </span>
              <select id="cpm-life-goal" class="sb-select-sm" style="height:30px; width:100%;">
                ${(() => {
                  const goals = (Store.state.lifeGoals || []).filter((g) => g && g.title);
                  const effG = Store.getEffectiveDocLifeGoal ? Store.getEffectiveDocLifeGoal(doc) : { goal: null, inherited: false };
                  return `<option value="">${effG.inherited && effG.goal ? `상속 (${esc(effG.goal.title)})` : '연결 안 함'}</option>` +
                    goals.map((g, i) => `<option value="${esc(g.id)}"${doc.lifeGoalId === g.id ? ' selected' : ''}>목표 ${i + 1}: ${esc(g.title)}</option>`).join('');
                })()}
              </select>
            </label>
            <div class="sb-cpm-field" style="justify-content:flex-end;">
              <span>📊 할일 간트 · 워크스페이스</span>
              <button type="button" class="sb-btn-soft-sm" id="cpm-open-workspace-btn" style="height:30px; color:#0284c7; font-weight:700; white-space:nowrap;" title="이 할일의 하위 트리 · 간트차트 워크스페이스를 엽니다">📊 간트 · 워크스페이스 열기</button>
            </div>
          </div>

          <div class="sb-cpm-check-row">
            <label class="sb-check-inline" title="진행 상태 보드 상태">
              <span>📌 상태:</span>
              <select id="cpm-doc-status" class="sb-select-sm" style="height:26px; font-size:0.74rem;">
                ${(() => {
                  const st = Store.getDocStatus ? Store.getDocStatus(doc) : (doc.completed ? 'done' : 'todo');
                  return `
                    <option value="todo"${st === 'todo' ? ' selected' : ''}>할 일</option>
                    <option value="doing"${st === 'doing' ? ' selected' : ''}>진행 중</option>
                    <option value="blocked"${st === 'blocked' ? ' selected' : ''}>막힘</option>
                    <option value="done"${st === 'done' ? ' selected' : ''}>완료</option>
                  `;
                })()}
              </select>
            </label>
            <label class="sb-check-inline" title="${esc((Store.getEffectiveDocAiVisibility?.(doc)?.reason) || 'AI 전송 시 이 할일의 공개 등급')}">
              <span>🛡️ AI 공개:</span>
              <select id="cpm-ai-vis" class="sb-select-sm" style="height:26px; font-size:0.74rem;">
                <option value="open"${(!doc.aiVisibility || doc.aiVisibility === 'open') ? ' selected' : ''}>🌐 전문 (open)</option>
                <option value="title-only"${doc.aiVisibility === 'title-only' ? ' selected' : ''}>🏷️ 제목만 (title-only)</option>
                <option value="hidden"${doc.aiVisibility === 'hidden' ? ' selected' : ''}>🔒 차단 (hidden)</option>
              </select>
            </label>
          </div>
          <div id="cpm-blocked-row" style="display:${(Store.getDocStatus ? Store.getDocStatus(doc) : '') === 'blocked' ? 'flex' : 'none'}; align-items:center; gap:8px; margin-top:6px;">
            <span class="sb-muted-sm" style="color:#dc2626; font-weight:600; white-space:nowrap;">🚫 막힌 이유:</span>
            <input type="text" id="cpm-blocked-reason" class="edit-input input-sm" style="flex:1;" value="${esc(doc.blockedReason || '')}" placeholder="예: 참고할 실기 영상이 아직 없음">
          </div>
        </div>

        <div class="sb-cpm-section">
          <div class="sb-cpm-sec-title">📍 위치 · 저장 장소 <span class="sb-muted-sm">${role === 'L' ? '(저장 장소 카드 — 다른 카드에서 ![카드제목]으로 자동완성 · 지도 저장장소에 표시)' : '(![장소명] 입력 시 저장된 장소 자동완성 · 지도 루트 연동)'}</span></div>
          <label class="sb-cpm-field">
            <input type="text" id="cpm-location" class="edit-input" placeholder="${role === 'L' ? '도로명·지번 주소 또는 정확한 상호명 (예: 경기도 남양주시 ...)' : '예: ![집], 서울역, 도로명 주소 (! 입력 시 저장장소 선택)'}" value="${esc(doc.location || '')}">
          </label>
          ${(() => {
            const savedLocs = Store.getSavedLocations ? Store.getSavedLocations().filter((p) => p.id !== doc.id) : [];
            if (role === 'L' || savedLocs.length === 0) return '';
            return `
              <div style="display:flex; flex-wrap:wrap; gap:5px; margin-top:6px;">
                ${savedLocs.slice(0, 12).map((p) => `
                  <button type="button" class="sb-btn-soft-sm" data-cpm-pick-loc="${esc(p.name)}" title="${esc(p.address)}" style="font-size:11px; padding:2px 8px;">📍 ${esc(p.name)}</button>
                `).join('')}
              </div>
            `;
          })()}
        </div>

        <div class="sb-cpm-section">
          <div class="sb-cpm-sec-title">🔗 소속 프로젝트 · 영역 · 자료 <span class="sb-muted-sm">(여러 개 중복 선택 가능)</span></div>

          <div class="sb-cpm-para-block" id="cpm-proj-section-block">
            <div class="sb-cpm-para-head">
              <div style="display:flex; align-items:center; gap:6px;">
                <span>🚀 프로젝트 컴포넌트 (${cpmSelectedProjects.size}개 선택)</span>
                <button type="button" class="sb-btn-soft-sm" id="cpm-proj-top-only-btn" style="font-size:11px; padding:2px 7px;" title="1레벨 상위 프로젝트만 보거나 전체 펼치기">${cpmProjTopOnly ? '＋ 모두 펼치기' : '− 1레벨만'}</button>
              </div>
              <div class="sb-cpm-quick-add">
                <input type="text" id="cpm-new-proj" class="edit-input input-sm" placeholder="새 프로젝트 바로 추가...">
                <button type="button" class="sb-btn-soft-sm" id="cpm-add-proj-btn">＋</button>
              </div>
            </div>
            ${cpmSelectedProjects.size === 0 ? `
              <div class="sb-cpm-no-proj-box" id="cpm-no-proj-box">
                <div class="sb-cpm-no-proj-title">
                  <span class="sb-no-proj-badge">프로젝트 없음</span>
                  <span>단독 할 일 상태입니다 (할 일 2개 이상 묶음 시 프로젝트로 자동 승격)</span>
                </div>
                <div class="sb-cpm-no-proj-actions">
                  <button type="button" class="sb-btn-soft-sm" id="cpm-assign-existing-proj-btn">기존 프로젝트에 배정</button>
                  <button type="button" class="sb-btn-primary-sm" id="cpm-promote-bundle-btn">＋ 할 일 추가/묶기로 새 프로젝트 전환</button>
                </div>
                <div id="cpm-bundle-form-wrap" style="display:none; margin-top:8px; gap:6px; align-items:center;">
                  <input type="text" id="cpm-bundle-task-input" class="edit-input input-sm" style="flex:1;" placeholder="함께 묶을 할 일 제목 입력 (Enter)...">
                  <button type="button" class="sb-btn-primary-sm" id="cpm-bundle-task-submit">묶기·전환</button>
                </div>
              </div>
            ` : ''}
            <div class="sb-cpm-chip-list" id="cpm-proj-chip-list">${renderHierarchicalProjectChips(projects, cpmSelectedProjects)}</div>
          </div>

          <div class="sb-cpm-para-block">
            <div class="sb-cpm-para-head">
              <span>🧭 영역 Area (${cpmSelectedAreas.size}개 선택)</span>
              <div class="sb-cpm-quick-add">
                <input type="text" id="cpm-new-area" class="edit-input input-sm" placeholder="새 영역 바로 추가...">
                <button type="button" class="sb-btn-soft-sm" id="cpm-add-area-btn">＋</button>
              </div>
            </div>
            <div class="sb-cpm-chip-list">${renderMultiChips(areas, cpmSelectedAreas, 'area')}</div>
          </div>

          <div class="sb-cpm-para-block">
            <div class="sb-cpm-para-head">
              <span>📚 자료 Resource (${cpmSelectedResources.size}개 선택)</span>
            </div>
            <div class="sb-cpm-chip-list">${renderMultiChips(resources, cpmSelectedResources, 'resource')}</div>
          </div>
        </div>

        ${projReqs.length > 0 ? `
          <div class="sb-cpm-section">
            <div class="sb-cpm-sec-title">📋 연결된 프로젝트 요구사항 <span class="sb-muted-sm">(${linkedReqSet.size}건 연결 · 카드↔요구사항 양방향 연동)</span></div>
            <div class="sb-cpm-chip-list">
              ${projReqs.map(({ proj: pEnt, req }) => {
                const isOn = linkedReqSet.has(req.id);
                return `
                  <button type="button" class="sb-cpm-para-chip ${isOn ? 'active' : ''}" data-cpm-req-toggle="${esc(req.id)}" title="${esc(pEnt.name)} 요구사항">
                    <span class="sb-cpm-chk">${isOn ? '✓' : '+'}</span>
                    <span class="sb-code-pill-xs">${esc(req.code || 'REQ')}</span>
                    <span>${esc(req.title || '요구사항')}</span>
                  </button>
                `;
              }).join('')}
            </div>
          </div>
        ` : ''}

        ${(role === 'T' || role === 'M') ? `
          <div class="sb-cpm-section sb-cpm-workflow-sec">
            <div class="sb-cpm-sec-title">🔀 2D 업무 절차도 (벡터) <span class="sb-muted-sm">(빈 칸 클릭 → 카드 지정 · 지정된 카드 클릭 → 해당 속성 바로 열기)</span></div>

            <label class="sb-cpm-field" style="margin-top:4px;">
              <span>업무 목적 서술</span>
              <textarea id="cpm-task-purpose" class="edit-input" rows="2" placeholder="이 할일을 왜 수행하며 어떤 결과로 이어지는지 간결하게 적으세요...">${esc(doc.taskPurpose || '')}</textarea>
            </label>

            <div class="sb-wf2d-canvas" id="cpm-wf2d-canvas">
              ${wf2dSvgHtml}
            </div>

            ${cpmWfPickerSlot ? `
              <div class="sb-wf2d-picker" id="cpm-wf2d-picker">
                <div class="sb-wf2d-picker-head">
                  <div>
                    <strong>${wfPickerSlotMeta[cpmWfPickerSlot]?.title || '카드 지정'}</strong>
                    <span class="sb-muted-sm" style="margin-left:6px;">${wfPickerSlotMeta[cpmWfPickerSlot]?.hint || ''}</span>
                  </div>
                  <button type="button" class="sb-icon-btn-xs" id="cpm-wf2d-picker-close" title="닫기">✕</button>
                </div>
                <div class="sb-wf2d-picker-tools">
                  <input type="text" id="cpm-wf2d-search" class="edit-input input-sm" value="${esc(cpmWfPickerQuery)}" placeholder="카드 이름 검색...">
                  <button type="button" class="sb-btn-soft-sm" id="cpm-wf2d-top-only-btn" style="font-size:11px; padding:2px 8px; white-space:nowrap;" title="1레벨 상위 카드만 보거나 하위 카드 펼치기">${cpmWfTopOnly ? '＋ 하위 펼치기' : '− 1레벨만'}</button>
                  ${cpmWfPickerSlot === 'parent' && parentDoc ? `<button type="button" class="sb-btn-soft-sm" id="cpm-wf2d-clear-parent" style="color:#dc2626;">상위 해제</button>` : ''}
                </div>
                ${cpmWfPickerSlot === 'sub' ? `
                  <div class="sb-wf2d-picker-tools" style="margin-top:4px;">
                    <input type="text" id="cpm-wf2d-newsub-title" class="edit-input input-sm" placeholder="새 하위 카드 제목 바로 입력 후 추가...">
                    <button type="button" class="sb-btn-primary-sm" id="cpm-wf2d-newsub-btn">＋ 새 하위 생성</button>
                  </div>
                  ${(() => {
                    const curSubs = Store.getSubCards(doc.id);
                    if (!curSubs.length) return '';
                    return `
                      <div style="margin-top:6px; padding:6px 8px; border-radius:8px; background:rgba(99,102,241,0.07); border:1px solid rgba(99,102,241,0.2);">
                        <div style="font-size:0.74rem; font-weight:700; margin-bottom:4px;">📋 현재 연결된 전체 하위 카드 (${curSubs.length}건 · 숨겨진 항목 포함 해제/병렬 전환 가능)</div>
                        <div class="sb-cpm-chip-list" style="max-height:110px; overflow-y:auto;">
                          ${curSubs.map((s) => `
                            <span class="sb-cpm-para-chip${s.completed ? ' active' : ''}" style="display:inline-flex; align-items:center; gap:5px;">
                              <button type="button" style="background:none; border:none; color:inherit; cursor:pointer; padding:0; font:inherit;" data-wf2d-open="${esc(s.id)}">${s.completed ? '✓ ' : ''}${esc(String(s.name || '').replace(/\.md$/i, ''))}</button>
                              <button type="button" class="sb-icon-btn-xs" data-wf2d-toggle-flow="${esc(s.id)}" title="직렬(→)/병렬(║) 전환">${s.stepFlowMode === 'parallel' ? '║' : '→'}</button>
                              <button type="button" class="sb-icon-btn-xs" style="color:#dc2626;" data-wf2d-unlink-sub="${esc(s.id)}" title="하위 연결 취소">✕</button>
                            </span>
                          `).join('')}
                        </div>
                      </div>
                    `;
                  })()}
                ` : ''}
                ${cpmWfPickerSlot === 'next' ? `
                  <div class="sb-wf2d-picker-tools" style="margin-top:4px;">
                    <input type="text" id="cpm-wf2d-newnext-title" class="edit-input input-sm" placeholder="새 다음단계(동급) 할일 제목 입력...">
                    <button type="button" class="sb-btn-primary-sm" id="cpm-wf2d-newnext-btn">＋ 다음단계(동급) 생성</button>
                  </div>
                ` : ''}
                <div class="sb-cpm-chip-list" style="margin-top:6px; max-height:210px; overflow-y:auto;">
                  ${renderHierarchicalWfCandidates(wfPickerCandidates)}
                </div>
              </div>
            ` : ''}
          </div>
        ` : ''}

        ${(role === 'T' || role === 'M') ? `
          <div class="sb-cpm-section">
            <div class="sb-cpm-sec-title">📎 참조 자료 · 산출물 매칭 <span class="sb-muted-sm">(${linkedRefSet.size}건 연결 · 탭 클릭 시 목록 펼침)</span></div>
            <div class="sb-cpm-ref-cats" style="display:flex; gap:5px; flex-wrap:wrap; margin-bottom:6px;">
              <button type="button" class="sb-filter-chip active" data-cpm-ref-cat="guide">📖 기본(설명서)</button>
              <button type="button" class="sb-filter-chip" data-cpm-ref-cat="all">전체 (${candidateRefs.length})</button>
              <button type="button" class="sb-filter-chip" data-cpm-ref-cat="uncategorized">미분류</button>
              ${Store.getParaEntities('resource', { onlyActive: true }).map((res) => `<button type="button" class="sb-filter-chip" data-cpm-ref-cat="${esc(res.id)}">${esc(res.name)}</button>`).join('')}
            </div>
            <div id="cpm-ref-guide-box" class="sb-muted-sm" style="padding:7px 10px; border-radius:8px; background:rgba(148,163,184,0.1); line-height:1.45;">
              💡 위에서 <b>자료 분류 탭</b>이나 <b>전체</b>를 누르면 참조자료·산출물 목록이 펼쳐집니다. (현재 연결됨: <b>${linkedRefSet.size}건</b>)
              ${linkedRefSet.size > 0 ? `<div class="sb-cpm-chip-list" style="margin-top:6px;">${candidateRefs.filter((r) => linkedRefSet.has(r.id)).map((refDoc) => `<button type="button" class="sb-cpm-para-chip active" data-cpm-ref-toggle="${esc(refDoc.id)}"><span class="sb-cpm-chk">✓</span><span>${esc(String(refDoc.name || '').replace(/\.md$/i, ''))}</span></button>`).join('')}</div>` : ''}
            </div>
            <div class="sb-cpm-chip-list" id="cpm-ref-match-list" style="display:none; max-height:160px; overflow-y:auto;">
              ${candidateRefs.length === 0
                ? `<span class="sb-muted-sm">매칭할 자료/산출물 카드가 아직 없습니다.</span>`
                : candidateRefs.slice().sort((a, b) => Store.getDeliverableCitationCount(b.id) - Store.getDeliverableCitationCount(a.id)).map((refDoc) => {
                    const isOn = linkedRefSet.has(refDoc.id);
                    const rRole = Store.getCardRole(refDoc);
                    const cites = Store.getDeliverableCitationCount(refDoc.id);
                    const rRels = Store.getRelationsForNode(refDoc.id);
                    const resIds = (rRels.resources || []).map((x) => x.node?.id).filter(Boolean);
                    const catAttr = resIds.length > 0 ? resIds.join(',') : 'uncategorized';
                    return `
                      <button type="button" class="sb-cpm-para-chip ${isOn ? 'active' : ''}" data-cpm-ref-toggle="${esc(refDoc.id)}" data-ref-cats="${esc(catAttr)}">
                        <span class="sb-cpm-chk">${isOn ? '✓' : '+'}</span>
                        <span class="sb-role-pill-xs is-role-${rRole.toLowerCase()}">${rRole === 'R' ? '산출물' : '자료'}</span>
                        <span>${esc(String(refDoc.name || '').replace(/\.md$/i, ''))}</span>
                        <span class="sb-cite-mini">인용 ${cites}</span>
                      </button>
                    `;
                  }).join('')}
            </div>
          </div>
        ` : `
          <div class="sb-cpm-section">
            <div class="sb-cpm-sec-title">📎 인용 현황 <span class="sb-reuse-badge">인용 ${citationCount}회</span></div>
            <div class="sb-cpm-chip-list">
              ${referencingTasks.length === 0
                ? `<span class="sb-muted-sm">아직 이 ${role === 'R' ? '산출물' : '자료'}을 참조 중인 할일이 없습니다.</span>`
                : referencingTasks.map((tDoc) => `
                  <button type="button" class="sb-cpm-para-chip active" data-cpm-jump-doc="${esc(tDoc.id)}">
                    <span>☑️ ${esc(String(tDoc.name || '').replace(/\.md$/i, ''))}</span>
                  </button>
                `).join('')}
            </div>
          </div>
        `}
      `;

      // Bind Project & Workflow Picker Level-1 (-) collapse / expand toggles
      bodyEl.querySelector('#cpm-assign-existing-proj-btn')?.addEventListener('click', () => {
        const listEl = bodyEl.querySelector('#cpm-proj-chip-list');
        if (listEl) {
          listEl.scrollIntoView({ behavior: 'smooth', block: 'center' });
          listEl.classList.add('sb-pulse-highlight');
          setTimeout(() => listEl.classList.remove('sb-pulse-highlight'), 1400);
        }
      });
      bodyEl.querySelector('#cpm-promote-bundle-btn')?.addEventListener('click', () => {
        const wrap = bodyEl.querySelector('#cpm-bundle-form-wrap');
        if (wrap) {
          wrap.style.display = 'flex';
          bodyEl.querySelector('#cpm-bundle-task-input')?.focus();
        }
      });
      const submitBundlePromote = () => {
        const inp = bodyEl.querySelector('#cpm-bundle-task-input');
        const newTitle = String(inp?.value || '').trim();
        if (!newTitle) return;
        syncDraftFieldsToDoc(doc);
        const root = Store.state.fileSystem;
        let inbox = (root.children || []).find((c) => c && c.type === 'folder' && (c.id === 'daily-memo-inbox' || c.name === '일일 메모함'));
        if (!inbox) {
          inbox = Store.touchNode({ id: 'daily-memo-inbox', type: 'folder', name: '일일 메모함', icon: '🗂️', tag: '#일일메모', children: [] });
          if (!Array.isArray(root.children)) root.children = [];
          root.children.unshift(inbox);
        }
        const safeName = newTitle.replace(/[\\/:*?"<>|]/g, '_').slice(0, 60);
        const newDoc = Store.touchNode({
          id: `doc-${Store.genId()}`,
          type: 'doc',
          name: safeName.endsWith('.md') ? safeName : `${safeName}.md`,
          icon: '☑️',
          cardRole: 'T',
          cardKind: 'task',
          projectId: null,
          summary: `# ${newTitle}\n\n`,
          completed: false,
          startDate: doc.startDate || Store.getLocalYmd(),
          endDate: doc.endDate || doc.startDate || Store.getLocalYmd(),
          createdAt: Date.now()
        });
        if (!Array.isArray(inbox.children)) inbox.children = [];
        inbox.children.unshift(newDoc);
        Store.setCardRole(doc, 'T');
        Store.linkSubCard(doc, newDoc, { inheritPara: true });
        const relsAfter = Store.getRelationsForNode(doc.id);
        cpmSelectedProjects = new Set((relsAfter.projects || []).map((x) => x.node?.id).filter(Boolean));
        Store.persistFS();
        hooks.saveAndRender();
        if (cpmOnUpdated) cpmOnUpdated();
        hooks.showToast(`🚀 "${newTitle}" 할 일이 묶여 프로젝트 컴포넌트로 전환되었습니다!`);
        renderCardPropsBody(doc);
      };
      bodyEl.querySelector('#cpm-bundle-task-submit')?.addEventListener('click', submitBundlePromote);
      bodyEl.querySelector('#cpm-bundle-task-input')?.addEventListener('keydown', (e) => {
        if (e.key === 'Enter') { e.preventDefault(); submitBundlePromote(); }
      });

      bodyEl.querySelector('#cpm-proj-top-only-btn')?.addEventListener('click', () => {
        cpmProjTopOnly = !cpmProjTopOnly;
        if (!cpmProjTopOnly) cpmProjCollapsedIds.clear();
        renderCardPropsBody(doc);
      });
      bodyEl.querySelectorAll('[data-cpm-proj-collapse]').forEach((btn) => {
        btn.addEventListener('click', (e) => {
          e.stopPropagation();
          const pid = btn.dataset.cpmProjCollapse;
          if (!pid) return;
          if (cpmProjTopOnly) {
            cpmProjTopOnly = false;
            projects.forEach((p) => { if (p.id !== pid) cpmProjCollapsedIds.add(p.id); });
            cpmProjCollapsedIds.delete(pid);
          } else if (cpmProjCollapsedIds.has(pid)) {
            cpmProjCollapsedIds.delete(pid);
          } else {
            cpmProjCollapsedIds.add(pid);
          }
          renderCardPropsBody(doc);
        });
      });
      bodyEl.querySelector('#cpm-wf2d-top-only-btn')?.addEventListener('click', () => {
        cpmWfTopOnly = !cpmWfTopOnly;
        if (!cpmWfTopOnly) cpmWfCollapsedIds.clear();
        renderCardPropsBody(doc);
      });
      bodyEl.querySelectorAll('[data-cpm-wf-collapse]').forEach((btn) => {
        btn.addEventListener('click', (e) => {
          e.stopPropagation();
          const cid = btn.dataset.cpmWfCollapse;
          if (!cid) return;
          if (cpmWfTopOnly) {
            cpmWfTopOnly = false;
            wfPickerCandidates.forEach((c) => { if (c.id !== cid) cpmWfCollapsedIds.add(c.id); });
            cpmWfCollapsedIds.delete(cid);
          } else if (cpmWfCollapsedIds.has(cid)) {
            cpmWfCollapsedIds.delete(cid);
          } else {
            cpmWfCollapsedIds.add(cid);
          }
          renderCardPropsBody(doc);
        });
      });

      // Bind routine toggle & weekday presets
      const rEnableChk = bodyEl.querySelector('#cpm-routine-enabled');
      const rCtrlBox = bodyEl.querySelector('#cpm-routine-controls');
      rEnableChk?.addEventListener('change', () => {
        if (rCtrlBox) rCtrlBox.style.display = rEnableChk.checked ? 'flex' : 'none';
      });
      bodyEl.querySelectorAll('[data-cpm-routine-preset]').forEach((btn) => {
        btn.addEventListener('click', () => {
          const p = btn.dataset.cpmRoutinePreset;
          const presetMap = {
            weekdays: [1, 2, 3, 4, 5],
            weekend: [6, 0],
            daily: [1, 2, 3, 4, 5, 6, 0],
            clear: []
          };
          const set = new Set(presetMap[p] || []);
          bodyEl.querySelectorAll('[data-cpm-routine-day]').forEach((c) => {
            c.checked = set.has(Number(c.dataset.cpmRoutineDay));
          });
          if (rEnableChk) rEnableChk.checked = set.size > 0;
          if (rCtrlBox) rCtrlBox.style.display = set.size > 0 ? 'flex' : 'none';
        });
      });

      // Bind interactive controls inside body
      bodyEl.querySelector('#cpm-task-kind')?.addEventListener('change', (e) => {
        const nextKind = e.target.value || 'general';
        doc.taskKind = nextKind;
        if (Store.isDocSummaryEmptyOrDefault?.(doc) && Store.renderTaskTypeTemplate) {
          const pName = (Store.getRelationsForNode?.(doc.id)?.projects || [])[0]?.node?.name || '';
          doc.summary = Store.renderTaskTypeTemplate(nextKind, {
            title: String(bodyEl.querySelector('#cpm-name')?.value || doc.name || '').replace(/\.md$/i, ''),
            projectName: pName
          });
          Store.touchNode(doc);
          Store.persistFS();
          hooks.showToast('🏷️ 선택한 할일 종류의 기본 MD 템플릿이 본문에 자동 적용되었습니다.');
        }
      });

      bodyEl.querySelector('#cpm-apply-kind-tpl')?.addEventListener('click', () => {
        const kindVal = bodyEl.querySelector('#cpm-task-kind')?.value || doc.taskKind || 'general';
        doc.taskKind = kindVal;
        if (Store.renderTaskTypeTemplate) {
          const pName = (Store.getRelationsForNode?.(doc.id)?.projects || [])[0]?.node?.name || '';
          const tpl = Store.renderTaskTypeTemplate(kindVal, {
            title: String(bodyEl.querySelector('#cpm-name')?.value || doc.name || '').replace(/\.md$/i, ''),
            projectName: pName
          });
          doc.summary = Store.isDocSummaryEmptyOrDefault?.(doc)
            ? tpl
            : `${String(doc.summary || '').trimEnd()}\n\n---\n\n${tpl}`;
          Store.touchNode(doc);
          Store.persistFS();
          hooks.saveAndRender();
          hooks.showToast(`📝 "${Store.getTaskTypeById?.(kindVal)?.name || '기본'}" 템플릿을 본문에 적용했습니다.`);
        }
      });

      bodyEl.querySelector('#cpm-open-workspace-btn')?.addEventListener('click', () => {
        saveCardPropsForm({ silent: true, closeAfter: true });
        global.BrainParaDashboard?.openTaskDetail?.(doc.id, 'gantt');
      });

      bodyEl.querySelectorAll('[data-cpm-jump-doc]').forEach((btn) => {
        btn.addEventListener('click', (e) => {
          const pid = e.currentTarget.dataset.cpmJumpDoc;
          const pNode = Store.findNodeAndParent(pid)?.node;
          if (pNode) {
            saveCardPropsForm({ silent: true, closeAfter: false });
            openCardPropertiesModal(pNode, cpmOnUpdated);
          }
        });
      });

      bodyEl.querySelectorAll('[data-cpm-ref-cat]').forEach((catBtn) => {
        catBtn.addEventListener('click', () => {
          const selCat = catBtn.dataset.cpmRefCat || 'guide';
          bodyEl.querySelectorAll('[data-cpm-ref-cat]').forEach((b) => b.classList.toggle('active', b === catBtn));
          const guideBox = bodyEl.querySelector('#cpm-ref-guide-box');
          const matchList = bodyEl.querySelector('#cpm-ref-match-list');
          if (selCat === 'guide') {
            if (guideBox) guideBox.style.display = '';
            if (matchList) matchList.style.display = 'none';
            return;
          }
          if (guideBox) guideBox.style.display = 'none';
          if (matchList) matchList.style.display = '';
          bodyEl.querySelectorAll('#cpm-ref-match-list [data-cpm-ref-toggle]').forEach((chip) => {
            if (selCat === 'all') { chip.style.display = ''; return; }
            const cats = String(chip.dataset.refCats || 'uncategorized').split(',');
            chip.style.display = cats.includes(selCat) ? '' : 'none';
          });
        });
      });

      bodyEl.querySelectorAll('[data-cpm-ref-toggle]').forEach((btn) => {
        btn.addEventListener('click', () => {
          syncDraftFieldsToDoc(doc);
          const refId = btn.dataset.cpmRefToggle;
          const linked = Store.toggleTaskReferenceDoc(doc.id, refId);
          hooks.saveAndRender();
          if (cpmOnUpdated) cpmOnUpdated();
          hooks.showToast(linked ? '📎 참조 자료/산출물이 연결되었습니다.' : '참조 연결이 해제되었습니다.');
          renderCardPropsBody(doc);
        });
      });

      bodyEl.querySelectorAll('[data-cpm-req-toggle]').forEach((btn) => {
        btn.addEventListener('click', () => {
          syncDraftFieldsToDoc(doc);
          const reqId = btn.dataset.cpmReqToggle;
          const linked = Store.toggleCardRequirementLink(doc, reqId);
          hooks.saveAndRender();
          if (cpmOnUpdated) cpmOnUpdated();
          hooks.showToast(linked ? '📋 프로젝트 요구사항과 연결되었습니다.' : '요구사항 연결이 해제되었습니다.');
          renderCardPropsBody(doc);
        });
      });

      // 2D SVG Vector Workflow Diagram Interactions (Click node -> open props, Click empty/edit -> inline picker)
      const unlinkPrevStep = (targetDoc) => {
        if (!targetDoc?.prevStepId) return;
        const oldPrev = Store.findNodeAndParent(targetDoc.prevStepId)?.node;
        if (oldPrev && oldPrev.nextStepId === targetDoc.id) {
          oldPrev.nextStepId = '';
          Store.touchNode(oldPrev);
        }
        targetDoc.prevStepId = '';
        Store.touchNode(targetDoc);
      };
      const unlinkNextStep = (targetDoc) => {
        if (!targetDoc?.nextStepId) return;
        const oldNext = Store.findNodeAndParent(targetDoc.nextStepId)?.node;
        if (oldNext && oldNext.prevStepId === targetDoc.id) {
          oldNext.prevStepId = '';
          Store.touchNode(oldNext);
        }
        targetDoc.nextStepId = '';
        Store.touchNode(targetDoc);
      };

      bodyEl.querySelectorAll('[data-wf2d-open]').forEach((nodeEl) => {
        nodeEl.addEventListener('click', (e) => {
          e.stopPropagation();
          const targetId = nodeEl.getAttribute('data-wf2d-open');
          const targetNode = Store.findNodeAndParent(targetId)?.node;
          if (targetNode) {
            saveCardPropsForm({ silent: true, closeAfter: false });
            openCardPropertiesModal(targetNode, cpmOnUpdated);
          }
        });
        // 업무절차도 상위/이전/다음/하위 할일 노드 우클릭 시 완료 처리 / 완료 해제 메뉴
        nodeEl.addEventListener('contextmenu', (e) => {
          e.preventDefault();
          e.stopPropagation();
          const targetId = nodeEl.getAttribute('data-wf2d-open');
          const targetNode = Store.findNodeAndParent(targetId)?.node;
          if (!targetNode) return;
          document.getElementById('sb-wf2d-node-ctx')?.remove();
          const menu = document.createElement('div');
          menu.id = 'sb-wf2d-node-ctx';
          menu.className = 'sb-card-ctx-menu';
          menu.style.left = `${Math.min(window.innerWidth - 230, Math.max(8, e.clientX))}px`;
          menu.style.top = `${Math.min(window.innerHeight - 160, Math.max(8, e.clientY))}px`;
          const tTitle = String(targetNode.name || '').replace(/\.md$/i, '');
          const isSubOfCur = targetNode.parentCardId === doc.id;
          menu.innerHTML = `
            <div class="sb-ctx-head">${esc(tTitle.slice(0, 22))}</div>
            <button type="button" class="sb-ctx-item" data-wctx="toggle-done" style="font-weight:700; color:${targetNode.completed ? '#f59e0b' : '#10b981'};">${targetNode.completed ? '↩️ 완료 해제' : '☑️ 완료 처리'}</button>
            <button type="button" class="sb-ctx-item" data-wctx="open">⚙️ 카드 속성 열기</button>
            ${isSubOfCur ? `<button type="button" class="sb-ctx-item" data-wctx="unlink" style="color:#dc2626;">✕ 하위 연결 취소</button>` : ''}
          `;
          document.body.appendChild(menu);
          const closeM = (ev) => {
            if (!ev || !menu.contains(ev.target)) {
              menu.remove();
              document.removeEventListener('click', closeM);
            }
          };
          setTimeout(() => document.addEventListener('click', closeM), 10);
          menu.querySelector('[data-wctx="toggle-done"]')?.addEventListener('click', () => {
            menu.remove();
            syncDraftFieldsToDoc(doc);
            targetNode.completed = !targetNode.completed;
            targetNode.completedAt = targetNode.completed ? Date.now() : 0;
            targetNode.status = targetNode.completed ? 'done' : 'todo';
            Store.touchNode(targetNode);
            Store.persistFS();
            hooks.saveAndRender();
            Store.notifyDocCompletionChanged?.(targetNode);
            if (cpmOnUpdated) cpmOnUpdated();
            hooks.showToast(targetNode.completed ? `☑️ "${tTitle}" 완료 처리됨` : `↩️ "${tTitle}" 완료 해제됨`);
            renderCardPropsBody(doc);
          });
          menu.querySelector('[data-wctx="open"]')?.addEventListener('click', () => {
            menu.remove();
            saveCardPropsForm({ silent: true, closeAfter: false });
            openCardPropertiesModal(targetNode, cpmOnUpdated);
          });
          menu.querySelector('[data-wctx="unlink"]')?.addEventListener('click', () => {
            menu.remove();
            syncDraftFieldsToDoc(doc);
            Store.unlinkSubCard?.(doc.id, targetNode.id);
            hooks.saveAndRender();
            if (cpmOnUpdated) cpmOnUpdated();
            hooks.showToast('↳ 하위 할일 연결이 취소되었습니다.');
            renderCardPropsBody(doc);
          });
        });
      });

      bodyEl.querySelectorAll('[data-wf2d-pick]').forEach((nodeEl) => {
        nodeEl.addEventListener('click', (e) => {
          e.stopPropagation();
          syncDraftFieldsToDoc(doc);
          const slot = nodeEl.getAttribute('data-wf2d-pick');
          cpmWfPickerSlot = (cpmWfPickerSlot === slot) ? null : slot;
          cpmWfPickerQuery = '';
          renderCardPropsBody(doc);
          bodyEl.querySelector('#cpm-wf2d-search')?.focus();
        });
        // 하위 지정(외 +N건) 우클릭 시 숨겨진 하위 카드 전체 목록 팝오버(열기/✕ 해제) 즉시 표시!
        if (nodeEl.getAttribute('data-wf2d-pick') === 'sub') {
          nodeEl.addEventListener('contextmenu', (e) => {
            e.preventDefault();
            e.stopPropagation();
            const curSubs = Store.getSubCards(doc.id);
            document.getElementById('sb-wf2d-sub-overflow-menu')?.remove();
            const menu = document.createElement('div');
            menu.id = 'sb-wf2d-sub-overflow-menu';
            menu.className = 'sb-card-ctx-menu';
            menu.style.left = `${Math.min(window.innerWidth - 260, Math.max(8, e.clientX))}px`;
            menu.style.top = `${Math.min(window.innerHeight - 280, Math.max(8, e.clientY))}px`;
            menu.innerHTML = `
              <div class="sb-ctx-head">📋 전체 하위 카드 (${curSubs.length}건 · 클릭 열기 / ✕ 해제)</div>
              <div class="sb-ctx-scroll" style="max-height:220px;">
                ${curSubs.length === 0
                  ? `<div class="sb-ctx-empty">연결된 하위 카드가 없습니다.</div>`
                  : curSubs.map((s, idx) => `
                    <div style="display:flex; align-items:center; justify-content:space-between; gap:4px; padding:2px 4px;">
                      <button type="button" class="sb-ctx-item" style="flex:1; margin:0;" data-ov-open="${esc(s.id)}">${s.completed ? '✓ ' : `${idx + 1}. `}${esc(String(s.name || '').replace(/\.md$/i, ''))}</button>
                      <button type="button" class="sb-icon-btn-xs" style="color:#dc2626;" data-ov-unlink="${esc(s.id)}" title="하위 연결 취소">✕</button>
                    </div>
                  `).join('')}
              </div>
            `;
            document.body.appendChild(menu);
            const closeOv = (ev) => {
              if (!ev || !menu.contains(ev.target)) {
                menu.remove();
                document.removeEventListener('click', closeOv);
              }
            };
            setTimeout(() => document.addEventListener('click', closeOv), 10);
            menu.querySelectorAll('[data-ov-open]').forEach((b) => {
              b.addEventListener('click', () => {
                menu.remove();
                const target = Store.findNodeAndParent(b.dataset.ovOpen)?.node;
                if (target) {
                  saveCardPropsForm({ silent: true, closeAfter: false });
                  openCardPropertiesModal(target, cpmOnUpdated);
                }
              });
            });
            menu.querySelectorAll('[data-ov-unlink]').forEach((b) => {
              b.addEventListener('click', () => {
                const subId = b.dataset.ovUnlink;
                menu.remove();
                syncDraftFieldsToDoc(doc);
                Store.unlinkSubCard?.(doc.id, subId);
                hooks.saveAndRender();
                if (cpmOnUpdated) cpmOnUpdated();
                hooks.showToast('↳ 하위 할일 연결이 취소되었습니다.');
                renderCardPropsBody(doc);
              });
            });
          });
        }
      });

      bodyEl.querySelector('#cpm-unlink-parent-banner')?.addEventListener('click', () => {
        syncDraftFieldsToDoc(doc);
        Store.unlinkSubCard?.(doc.parentCardId, doc.id);
        hooks.saveAndRender();
        if (cpmOnUpdated) cpmOnUpdated();
        hooks.showToast('⬆️ 상위 할일 연결이 취소되었습니다.');
        renderCardPropsBody(doc);
      });

      bodyEl.querySelectorAll('[data-wf2d-clear]').forEach((btnEl) => {
        btnEl.addEventListener('click', (e) => {
          e.stopPropagation();
          syncDraftFieldsToDoc(doc);
          const dir = btnEl.getAttribute('data-wf2d-clear');
          if (dir === 'prev') unlinkPrevStep(doc);
          else if (dir === 'next') unlinkNextStep(doc);
          else if (dir === 'parent') Store.unlinkSubCard?.(doc.parentCardId, doc.id);
          hooks.saveAndRender();
          if (cpmOnUpdated) cpmOnUpdated();
          hooks.showToast(dir === 'prev' ? '◀ 이전 단계 연결이 해제되었습니다.' : (dir === 'next' ? '▶ 다음 단계 연결이 해제되었습니다.' : '⬆️ 상위 할일 연결이 취소되었습니다.'));
          renderCardPropsBody(doc);
        });
      });

      bodyEl.querySelectorAll('[data-wf2d-clear-proj]').forEach((btnEl) => {
        btnEl.addEventListener('click', (e) => {
          e.stopPropagation();
          syncDraftFieldsToDoc(doc);
          const pid = btnEl.getAttribute('data-wf2d-clear-proj');
          if (pid) {
            cpmSelectedProjects.delete(pid);
            Store.state.relations = (Store.state.relations || []).filter((r) => !(r.type === 'project' && ((r.sourceId === doc.id && r.targetId === pid) || (r.sourceId === pid && r.targetId === doc.id))));
            doc.projectId = Store.getDocProjectId ? Store.getDocProjectId(doc) : null;
            Store.touchNode(doc);
            Store.persistRelations?.();
            const demoted = Store.demoteProjectIfNeeded?.(pid, { sourceDocId: doc.id });
            hooks.saveAndRender();
            if (cpmOnUpdated) cpmOnUpdated();
            hooks.showToast(demoted ? `↩️ 하위 프로젝트 "${demoted.projectName}"이(가) 단독 할일로 강등되었습니다.` : '🚀 상위 프로젝트 지정이 취소되었습니다.');
            renderCardPropsBody(doc);
          }
        });
      });

      bodyEl.querySelectorAll('[data-wf2d-toggle-flow]').forEach((btnEl) => {
        btnEl.addEventListener('click', (e) => {
          e.stopPropagation();
          syncDraftFieldsToDoc(doc);
          const subId = btnEl.getAttribute('data-wf2d-toggle-flow');
          const subNode = Store.findNodeAndParent(subId)?.node;
          if (subNode) {
            subNode.stepFlowMode = subNode.stepFlowMode === 'parallel' ? 'serial' : 'parallel';
            Store.touchNode(subNode);
            hooks.saveAndRender();
            if (cpmOnUpdated) cpmOnUpdated();
            hooks.showToast(subNode.stepFlowMode === 'parallel' ? '║ 병렬 실행 단계로 변경되었습니다.' : '→ 직렬 실행 단계로 변경되었습니다.');
            renderCardPropsBody(doc);
          }
        });
      });

      bodyEl.querySelector('#cpm-wf2d-newnext-btn')?.addEventListener('click', () => {
        const inp = bodyEl.querySelector('#cpm-wf2d-newnext-title');
        const title = String(inp?.value || '').trim();
        if (!title) return;
        syncDraftFieldsToDoc(doc);
        const parentFolder = Store.findNodeAndParent(doc.id)?.parent || Store.state.fileSystem;
        if (!Array.isArray(parentFolder.children)) parentFolder.children = [];
        const newDoc = Store.touchNode({
          id: Store.genId(),
          type: 'doc',
          name: title.endsWith('.md') ? title : `${title}.md`,
          icon: '☑️',
          tag: '#T',
          customTags: ['T'],
          cardRole: 'T',
          cardKind: 'task',
          completed: false,
          parentCardId: doc.parentCardId || '',
          prevStepId: doc.id,
          nextStepId: '',
          summary: `# ${title}\n\n`
        });
        parentFolder.children.unshift(newDoc);
        // Copy project links so sibling sits in same project
        cpmSelectedProjects.forEach((pid) => {
          Store.addRelation({ sourceId: newDoc.id, targetId: pid, type: 'project', label: '다음 단계(동급)' });
        });
        if (doc.parentCardId) {
          Store.linkSubCard?.(doc.parentCardId, newDoc.id);
        }
        unlinkNextStep(doc);
        doc.nextStepId = newDoc.id;
        Store.touchNode(doc);
        Store.persistFS();
        cpmWfPickerSlot = null;
        hooks.saveAndRender();
        if (cpmOnUpdated) cpmOnUpdated();
        hooks.showToast(`▶ 다음 단계(동급) "${title}"이 생성 및 연결되었습니다.`);
        renderCardPropsBody(doc);
      });

      bodyEl.querySelectorAll('[data-wf2d-unlink-sub]').forEach((btnEl) => {
        btnEl.addEventListener('click', (e) => {
          e.stopPropagation();
          syncDraftFieldsToDoc(doc);
          const subId = btnEl.getAttribute('data-wf2d-unlink-sub');
          if (subId) {
            Store.unlinkSubCard?.(doc.id, subId);
            hooks.saveAndRender();
            if (cpmOnUpdated) cpmOnUpdated();
            hooks.showToast('↳ 하위 할일 연결이 취소되었습니다.');
            renderCardPropsBody(doc);
          }
        });
      });

      bodyEl.querySelector('#cpm-wf2d-picker-close')?.addEventListener('click', () => {
        syncDraftFieldsToDoc(doc);
        cpmWfPickerSlot = null;
        cpmWfPickerQuery = '';
        renderCardPropsBody(doc);
      });

      bodyEl.querySelector('#cpm-wf2d-search')?.addEventListener('input', (e) => {
        cpmWfPickerQuery = e.target.value || '';
        renderCardPropsBody(doc);
        const inp = bodyEl.querySelector('#cpm-wf2d-search');
        if (inp) { inp.focus(); inp.setSelectionRange(inp.value.length, inp.value.length); }
      });

      bodyEl.querySelector('#cpm-wf2d-clear-parent')?.addEventListener('click', () => {
        syncDraftFieldsToDoc(doc);
        const oldParId = doc.parentCardId;
        doc.parentCardId = '';
        if (oldParId) {
          Store.state.relations = (Store.state.relations || []).filter((r) => !(r.type === 'parent' && r.sourceId === oldParId && r.targetId === doc.id));
          Store.persistRelations?.();
        }
        Store.touchNode(doc);
        cpmWfPickerSlot = null;
        hooks.saveAndRender();
        if (cpmOnUpdated) cpmOnUpdated();
        hooks.showToast('⬆️ 상위 업무 연결이 해제되었습니다.');
        renderCardPropsBody(doc);
      });

      bodyEl.querySelectorAll('[data-wf2d-assign]').forEach((btn) => {
        btn.addEventListener('click', () => {
          syncDraftFieldsToDoc(doc);
          const targetId = btn.dataset.wf2dAssign;
          const targetNode = Store.findNodeAndParent(targetId)?.node;
          if (!targetNode || !cpmWfPickerSlot) return;

          if (cpmWfPickerSlot === 'prev') {
            unlinkPrevStep(doc);
            if (targetNode.nextStepId && targetNode.nextStepId !== doc.id) {
              const oldTargetNext = Store.findNodeAndParent(targetNode.nextStepId)?.node;
              if (oldTargetNext && oldTargetNext.prevStepId === targetNode.id) {
                oldTargetNext.prevStepId = '';
                Store.touchNode(oldTargetNext);
              }
            }
            doc.prevStepId = targetNode.id;
            targetNode.nextStepId = doc.id;
            Store.touchNode(doc);
            Store.touchNode(targetNode);
            hooks.showToast(`◀ 이전 단계 지정됨: ${String(targetNode.name || '').replace(/\.md$/i, '')}`);
          } else if (cpmWfPickerSlot === 'next') {
            unlinkNextStep(doc);
            if (targetNode.prevStepId && targetNode.prevStepId !== doc.id) {
              const oldTargetPrev = Store.findNodeAndParent(targetNode.prevStepId)?.node;
              if (oldTargetPrev && oldTargetPrev.nextStepId === targetNode.id) {
                oldTargetPrev.nextStepId = '';
                Store.touchNode(oldTargetPrev);
              }
            }
            doc.nextStepId = targetNode.id;
            targetNode.prevStepId = doc.id;
            Store.touchNode(doc);
            Store.touchNode(targetNode);
            hooks.showToast(`▶ 다음 단계 지정됨: ${String(targetNode.name || '').replace(/\.md$/i, '')}`);
          } else if (cpmWfPickerSlot === 'parent') {
            if (doc.parentCardId) {
              const oldParId = doc.parentCardId;
              Store.state.relations = (Store.state.relations || []).filter((r) => !(r.type === 'parent' && r.sourceId === oldParId && r.targetId === doc.id));
            }
            Store.linkSubCard(targetNode, doc, { inheritPara: true });
            hooks.showToast(`⬆️ 상위 업무 지정됨: ${String(targetNode.name || '').replace(/\.md$/i, '')}`);
          } else if (cpmWfPickerSlot === 'sub') {
            Store.linkSubCard(doc, targetNode, { inheritPara: true });
            hooks.showToast(`▼ 하위 카드로 연결됨: ${String(targetNode.name || '').replace(/\.md$/i, '')}`);
          }

          cpmWfPickerSlot = null;
          cpmWfPickerQuery = '';
          hooks.saveAndRender();
          if (cpmOnUpdated) cpmOnUpdated();
          renderCardPropsBody(doc);
        });
      });

      bodyEl.querySelector('#cpm-wf2d-newsub-btn')?.addEventListener('click', () => {
        const title = String(bodyEl.querySelector('#cpm-wf2d-newsub-title')?.value || '').trim();
        if (!title) return;
        saveCardPropsForm({ silent: true, closeAfter: false });
        const folder = hooks.getOrCreateDailyMemoFolder();
        const fileName = hooks.getUniqueNameInFolder(folder, title, '.md');
        const subDoc = Store.touchNode({
          id: Store.genId(),
          type: 'doc',
          name: fileName,
          icon: '☑️',
          tag: '#T',
          cardRole: 'T',
          isTodayCore: false,
          completed: false,
          parentCardId: doc.id,
          summary: `# ${title}\n\n`,
          link: '',
          dailyDate: hooks.getTodayYMD()
        });
        folder.children.unshift(subDoc);
        Store.linkSubCard(doc, subDoc, { inheritPara: true });
        hooks.syncDocAfterSave?.(subDoc);
        cpmWfPickerSlot = null;
        cpmWfPickerQuery = '';
        hooks.saveAndRender();
        if (cpmOnUpdated) cpmOnUpdated();
        hooks.showToast(`▼ 하위 카드 "${title}" 생성 및 연결됨`);
        renderCardPropsBody(doc);
      });
      bodyEl.querySelector('#cpm-wf2d-newsub-title')?.addEventListener('keydown', (e) => {
        if (e.key === 'Enter') {
          e.preventDefault();
          bodyEl.querySelector('#cpm-wf2d-newsub-btn')?.click();
        }
      });

      bodyEl.querySelector('#cpm-is-schedule')?.addEventListener('change', (e) => {
        const checked = Boolean(e.target.checked);
        const extraEl = bodyEl.querySelector('#cpm-sched-extra');
        if (extraEl) extraEl.style.display = checked ? 'flex' : 'none';
        const tagsEl = bodyEl.querySelector('#cpm-tags');
        if (tagsEl) {
          let list = String(tagsEl.value || '').split(/[,\s]+/).map((t) => t.trim().replace(/^#+/, '')).filter(Boolean);
          if (checked && !list.some((t) => /^(일정|스케줄|schedule)$/i.test(t))) {
            list.unshift('일정');
          } else if (!checked) {
            list = list.filter((t) => !/^(일정|스케줄|schedule)$/i.test(t));
          }
          tagsEl.value = list.join(', ');
        }
        const stDateEl = bodyEl.querySelector('#cpm-start');
        if (checked && stDateEl && !stDateEl.value) {
          stDateEl.value = hooks.getTodayYMD();
        }
      });

      bodyEl.querySelector('#cpm-edit-life-goals-btn')?.addEventListener('click', (e) => {
        e.preventDefault();
        e.stopPropagation();
        syncDraftFieldsToDoc(doc);
        openLifeGoalsModal();
      });

      // --- 11. 미니 범위 달력 (첫 클릭=시작일, 둘째 클릭=종료일, 이전 날짜 클릭 시 첫 클릭이 마감일로 자동 반전) ---
      const miniCalPop = bodyEl.querySelector('#cpm-mini-cal-pop');
      const clockPop = bodyEl.querySelector('#cpm-clock-pop');
      const startDateEl = bodyEl.querySelector('#cpm-start');
      const endDateEl = bodyEl.querySelector('#cpm-end');
      const startTimeEl = bodyEl.querySelector('#cpm-start-time');
      const endTimeEl = bodyEl.querySelector('#cpm-end-time');

      if (miniCalPop && startDateEl && endDateEl) {
        const todayStr = hooks.getTodayYMD();
        const parseYmdParts = (s) => {
          const m = String(s || '').trim().match(/^(\d{4})-(\d{2})-(\d{2})$/);
          return m ? { y: Number(m[1]), m: Number(m[2]) - 1, d: Number(m[3]) } : null;
        };
        const fmtYmd = (y, m0, d) => `${y}-${String(m0 + 1).padStart(2, '0')}-${String(d).padStart(2, '0')}`;
        const initParts = parseYmdParts(startDateEl.value) || parseYmdParts(endDateEl.value) || parseYmdParts(todayStr) || { y: new Date().getFullYear(), m: new Date().getMonth(), d: 1 };
        let calYear = initParts.y;
        let calMonth = initParts.m;
        let calAnchor = null; // 첫 번째 클릭 날짜 (YYYY-MM-DD)

        const renderMiniCal = () => {
          const sVal = String(startDateEl.value || '').trim();
          const eVal = String(endDateEl.value || '').trim();
          const firstDay = new Date(calYear, calMonth, 1).getDay();
          const daysInMonth = new Date(calYear, calMonth + 1, 0).getDate();
          const wdLabels = ['일', '월', '화', '수', '목', '금', '토'];
          const cells = [];
          for (let i = 0; i < firstDay; i++) cells.push('<span class="sb-mcal-empty"></span>');
          for (let d = 1; d <= daysInMonth; d++) {
            const ymd = fmtYmd(calYear, calMonth, d);
            const cls = ['sb-mcal-day'];
            if (ymd === todayStr) cls.push('is-today');
            if (sVal && ymd === sVal) cls.push('is-start');
            if (eVal && ymd === eVal) cls.push('is-end');
            if (sVal && eVal && ymd > sVal && ymd < eVal) cls.push('is-in-range');
            if (calAnchor && ymd === calAnchor) cls.push('is-anchor');
            const dow = (firstDay + d - 1) % 7;
            if (dow === 0) cls.push('is-sun');
            if (dow === 6) cls.push('is-sat');
            cells.push(`<button type="button" class="${cls.join(' ')}" data-mcal-ymd="${ymd}">${d}</button>`);
          }
          const hintText = calAnchor
            ? `📌 기준일(${calAnchor}) 선택됨 · 다음 날짜 클릭 = 종료일 (이전 날짜 클릭 시 ${calAnchor}이 마감일)`
            : '날짜를 클릭해 시작일 → 종료일을 지정하세요 (이전 날짜 클릭 시 반전)';
          miniCalPop.innerHTML = `
            <div class="sb-mcal-head">
              <button type="button" class="sb-mcal-nav" data-mcal-nav="-1" title="이전 달">◀</button>
              <strong class="sb-mcal-ym">${calYear}년 ${calMonth + 1}월</strong>
              <button type="button" class="sb-mcal-nav" data-mcal-nav="1" title="다음 달">▶</button>
              <div class="sb-mcal-head-actions">
                <button type="button" class="sb-btn-soft-sm" data-mcal-act="today" style="font-size:11px; padding:2px 7px;">오늘</button>
                <button type="button" class="sb-btn-soft-sm" data-mcal-act="clear" style="font-size:11px; padding:2px 7px; color:#ef4444;">초기화</button>
                <button type="button" class="sb-btn-soft-sm" data-mcal-act="close" style="font-size:11px; padding:2px 7px;">닫기</button>
              </div>
            </div>
            <div class="sb-mcal-hint">${hintText}</div>
            <div class="sb-mcal-weekdays">${wdLabels.map((w, i) => `<span class="${i === 0 ? 'is-sun' : (i === 6 ? 'is-sat' : '')}">${w}</span>`).join('')}</div>
            <div class="sb-mcal-grid">${cells.join('')}</div>
          `;
          miniCalPop.querySelectorAll('[data-mcal-nav]').forEach((b) => {
            b.addEventListener('click', (ev) => {
              ev.stopPropagation();
              calMonth += Number(b.dataset.mcalNav || 0);
              if (calMonth < 0) { calMonth = 11; calYear--; }
              if (calMonth > 11) { calMonth = 0; calYear++; }
              renderMiniCal();
            });
          });
          miniCalPop.querySelector('[data-mcal-act="today"]')?.addEventListener('click', (ev) => {
            ev.stopPropagation();
            const tp = parseYmdParts(todayStr);
            if (tp) { calYear = tp.y; calMonth = tp.m; }
            startDateEl.value = todayStr;
            endDateEl.value = todayStr;
            calAnchor = todayStr;
            renderMiniCal();
          });
          miniCalPop.querySelector('[data-mcal-act="clear"]')?.addEventListener('click', (ev) => {
            ev.stopPropagation();
            startDateEl.value = '';
            endDateEl.value = '';
            calAnchor = null;
            renderMiniCal();
          });
          miniCalPop.querySelector('[data-mcal-act="close"]')?.addEventListener('click', (ev) => {
            ev.stopPropagation();
            miniCalPop.style.display = 'none';
            calAnchor = null;
          });
          miniCalPop.querySelectorAll('[data-mcal-ymd]').forEach((btn) => {
            btn.addEventListener('click', (ev) => {
              ev.stopPropagation();
              const picked = btn.dataset.mcalYmd;
              if (!picked) return;
              if (!calAnchor) {
                calAnchor = picked;
                startDateEl.value = picked;
                endDateEl.value = picked;
              } else {
                if (picked >= calAnchor) {
                  startDateEl.value = calAnchor;
                  endDateEl.value = picked;
                } else {
                  // 시작일자에서 이전 날짜를 클릭하면 처음 클릭한 날짜가 마감일이 됨
                  startDateEl.value = picked;
                  endDateEl.value = calAnchor;
                }
                calAnchor = null;
              }
              renderMiniCal();
            });
          });
        };

        const toggleMiniCal = () => {
          const willOpen = miniCalPop.style.display === 'none';
          if (clockPop) clockPop.style.display = 'none';
          miniCalPop.style.display = willOpen ? 'block' : 'none';
          if (willOpen) {
            const p = parseYmdParts(startDateEl.value) || parseYmdParts(endDateEl.value) || parseYmdParts(todayStr);
            if (p) { calYear = p.y; calMonth = p.m; }
            calAnchor = null;
            renderMiniCal();
          }
        };
        bodyEl.querySelector('#cpm-toggle-mini-cal')?.addEventListener('click', (e) => { e.preventDefault(); toggleMiniCal(); });
        bodyEl.querySelectorAll('[data-cpm-open-cal]').forEach((b) => {
          b.addEventListener('click', (e) => { e.preventDefault(); e.stopPropagation(); toggleMiniCal(); });
        });
      }

      // --- 12. 24시간 연속 아날로그 시계 피커 (1클릭=시작시간, 2클릭=종료시간, 시침 사이 5분 단위 연속 지정, 우클릭=시간 삭제) ---
      if (clockPop && startTimeEl && endTimeEl) {
        let clockStep = 'start'; // 'start' | 'end'

        const parseHmToMins = (val) => {
          const m = String(val || '').trim().match(/^(\d{1,2}):(\d{2})$/);
          if (!m) return null;
          const h = Number(m[1]);
          const mi = Number(m[2]);
          if (!Number.isFinite(h) || !Number.isFinite(mi) || h < 0 || h > 23 || mi < 0 || mi > 59) return null;
          return h * 60 + mi;
        };
        const minsToHm = (mins) => {
          const norm = ((Math.round(mins) % 1440) + 1440) % 1440;
          const h = Math.floor(norm / 60);
          const mi = norm % 60;
          return `${String(h).padStart(2, '0')}:${String(mi).padStart(2, '0')}`;
        };
        const describeSectorPath = (cx, cy, r, startMins, endMins) => {
          const sDeg = (startMins / 1440) * 360 - 90;
          let diff = (endMins - startMins + 1440) % 1440;
          if (diff <= 0) diff = 15;
          const eDeg = sDeg + (diff / 1440) * 360;
          const sRad = sDeg * (Math.PI / 180);
          const eRad = eDeg * (Math.PI / 180);
          const x1 = cx + r * Math.cos(sRad);
          const y1 = cy + r * Math.sin(sRad);
          const x2 = cx + r * Math.cos(eRad);
          const y2 = cy + r * Math.sin(eRad);
          const largeArc = diff > 720 ? 1 : 0;
          return `M ${cx} ${cy} L ${x1.toFixed(1)} ${y1.toFixed(1)} A ${r} ${r} 0 ${largeArc} 1 ${x2.toFixed(1)} ${y2.toFixed(1)} Z`;
        };

        // 시간 입력칸 우클릭으로도 즉시 삭제 가능
        [startTimeEl, endTimeEl].forEach((inp) => {
          inp.addEventListener('contextmenu', (ev) => {
            ev.preventDefault();
            inp.value = '';
            hooks.showToast?.(inp === startTimeEl ? '🕒 시작 시간이 삭제되었습니다.' : '🕒 종료 시간이 삭제되었습니다.');
            if (clockPop.style.display !== 'none') renderClockPop();
          });
        });

        const renderClockPop = () => {
          const cx = 116;
          const cy = 116;
          const ringR = 110;
          const numR = 90;
          const handR = 72;
          const sMins = parseHmToMins(startTimeEl.value);
          const eMins = parseHmToMins(endTimeEl.value);

          const ticksSvg = Array.from({ length: 48 }, (_, i) => {
            const isHour = i % 2 === 0;
            const deg = (i / 48) * 360 - 90;
            const rad = deg * (Math.PI / 180);
            const r1 = isHour ? ringR - 9 : ringR - 5;
            const r2 = ringR - 1;
            const x1 = cx + r1 * Math.cos(rad);
            const y1 = cy + r1 * Math.sin(rad);
            const x2 = cx + r2 * Math.cos(rad);
            const y2 = cy + r2 * Math.sin(rad);
            return `<line x1="${x1.toFixed(1)}" y1="${y1.toFixed(1)}" x2="${x2.toFixed(1)}" y2="${y2.toFixed(1)}" class="${isHour ? 'sb-clock-tick-hr' : 'sb-clock-tick-half'}"></line>`;
          }).join('');

          const numsSvg = Array.from({ length: 24 }, (_, h) => {
            const rad = ((h / 24) * 360 - 90) * (Math.PI / 180);
            const nx = cx + numR * Math.cos(rad);
            const ny = cy + numR * Math.sin(rad);
            const isMajor = h % 3 === 0;
            return `<text x="${nx.toFixed(1)}" y="${ny.toFixed(1)}" text-anchor="middle" dominant-baseline="central" class="sb-clock-svg-num${isMajor ? ' is-major' : ''}">${h}</text>`;
          }).join('');

          const handSvg = (mins, cls) => {
            if (mins === null) return '';
            const rad = ((mins / 1440) * 360 - 90) * (Math.PI / 180);
            const hx = cx + handR * Math.cos(rad);
            const hy = cy + handR * Math.sin(rad);
            return `<line x1="${cx}" y1="${cy}" x2="${hx.toFixed(1)}" y2="${hy.toFixed(1)}" class="${cls}"></line><circle cx="${hx.toFixed(1)}" cy="${hy.toFixed(1)}" r="7.5" class="${cls}-tip" data-clock-handle="${cls === 'sb-clock-hand' ? 'start' : 'end'}" style="cursor:grab;"></circle>`;
          };

          const wedgeSvg = (sMins !== null && eMins !== null && sMins !== eMins)
            ? `<path d="${describeSectorPath(cx, cy, handR, sMins, eMins)}" class="sb-clock-wedge"></path>`
            : '';

          const hint = (sMins !== null && eMins !== null)
            ? '✨ <b>시작/종료 원형 핸들</b>을 드래그해 미세 조정 (5분 단위) · 우클릭: 삭제'
            : (clockStep === 'start'
              ? '1️⃣ 시계 판을 클릭(또는 드래그)해 <b>시작 시간</b> 지정 (사이사이 5분 단위 · 우클릭: 삭제)'
              : `2️⃣ <b>시작(${startTimeEl.value || '--:--'})</b> 지정됨 · 클릭해 <b>종료 시간</b> 지정 (우클릭: 삭제)`);

          clockPop.innerHTML = `
            <div class="sb-clock-head">
              <div class="sb-clock-tabs">
                <button type="button" class="sb-clock-tab${clockStep === 'start' ? ' is-active' : ''}" data-clock-step="start">시작 ${esc(startTimeEl.value || '--:--')}</button>
                <button type="button" class="sb-clock-tab${clockStep === 'end' ? ' is-active' : ''}" data-clock-step="end">종료 ${esc(endTimeEl.value || '--:--')}</button>
              </div>
              <div style="display:flex; gap:4px;">
                <button type="button" class="sb-btn-soft-sm" data-clock-act="clear-all" style="font-size:11px; padding:2px 7px; color:#ef4444;">전체 삭제</button>
                <button type="button" class="sb-btn-soft-sm" data-clock-act="close" style="font-size:11px; padding:2px 7px;">닫기</button>
              </div>
            </div>
            <div class="sb-mcal-hint" style="text-align:center;">${hint}</div>
            <div class="sb-clock-body">
              <div class="sb-clock-face sb-clock-face-24" id="cpm-clock-dial-24" style="width:232px; height:232px; cursor:crosshair; touch-action:none;" title="좌클릭/드래그: 시간 지정·미세조정 (5분 단위 연속) · 우클릭: 시간 삭제">
                <svg class="sb-clock-svg" viewBox="0 0 232 232" width="232" height="232">
                  <circle cx="${cx}" cy="${cy}" r="${ringR}" class="sb-clock-ring"></circle>
                  <g data-clock-dynamic>
                    ${wedgeSvg}
                  </g>
                  ${ticksSvg}
                  ${numsSvg}
                  <g data-clock-hands>
                    ${handSvg(sMins, 'sb-clock-hand')}
                    ${handSvg(eMins, 'sb-clock-hand-end')}
                  </g>
                  <circle cx="${cx}" cy="${cy}" r="5" class="sb-clock-center"></circle>
                </svg>
              </div>
              <div class="sb-clock-readout">
                <span>시작</span> <strong>${esc(startTimeEl.value || '--:--')}</strong>
                <span style="margin:0 6px;">~</span>
                <span>종료</span> <strong>${esc(endTimeEl.value || '--:--')}</strong>
              </div>
            </div>
          `;

          clockPop.querySelectorAll('[data-clock-step]').forEach((b) => {
            b.addEventListener('click', (ev) => {
              ev.stopPropagation();
              clockStep = b.dataset.clockStep === 'end' ? 'end' : 'start';
              renderClockPop();
            });
          });
          clockPop.querySelector('[data-clock-act="clear-all"]')?.addEventListener('click', (ev) => {
            ev.stopPropagation();
            startTimeEl.value = '';
            endTimeEl.value = '';
            clockStep = 'start';
            renderClockPop();
          });
          clockPop.querySelector('[data-clock-act="close"]')?.addEventListener('click', (ev) => {
            ev.stopPropagation();
            clockPop.style.display = 'none';
          });

          const dial = clockPop.querySelector('#cpm-clock-dial-24');
          const calcMinsFromClient = (clientX, clientY) => {
            const rect = dial.getBoundingClientRect();
            const dx = clientX - (rect.left + rect.width / 2);
            const dy = clientY - (rect.top + rect.height / 2);
            let deg = Math.atan2(dy, dx) * (180 / Math.PI) + 90;
            if (deg < 0) deg += 360;
            const rawMins = (deg / 360) * 1440;
            return (Math.round(rawMins / 5) * 5) % 1440;
          };

          const updateLiveDialVisuals = () => {
            const curS = parseHmToMins(startTimeEl.value);
            const curE = parseHmToMins(endTimeEl.value);
            const dynG = clockPop.querySelector('[data-clock-dynamic]');
            if (dynG) {
              dynG.innerHTML = (curS !== null && curE !== null && curS !== curE)
                ? `<path d="${describeSectorPath(cx, cy, handR, curS, curE)}" class="sb-clock-wedge"></path>`
                : '';
            }
            const handsG = clockPop.querySelector('[data-clock-hands]');
            if (handsG) {
              handsG.innerHTML = `${handSvg(curS, 'sb-clock-hand')}${handSvg(curE, 'sb-clock-hand-end')}`;
            }
            const ro = clockPop.querySelector('.sb-clock-readout');
            if (ro) {
              ro.innerHTML = `<span>시작</span> <strong>${esc(startTimeEl.value || '--:--')}</strong><span style="margin:0 6px;">~</span><span>종료</span> <strong>${esc(endTimeEl.value || '--:--')}</strong>`;
            }
            const startTab = clockPop.querySelector('[data-clock-step="start"]');
            const endTab = clockPop.querySelector('[data-clock-step="end"]');
            if (startTab) startTab.textContent = `시작 ${startTimeEl.value || '--:--'}`;
            if (endTab) endTab.textContent = `종료 ${endTimeEl.value || '--:--'}`;
          };

          if (dial) {
            dial.addEventListener('contextmenu', (ev) => {
              ev.preventDefault();
              ev.stopPropagation();
              startTimeEl.value = '';
              endTimeEl.value = '';
              clockStep = 'start';
              hooks.showToast?.('🕒 설정된 시간이 삭제되었습니다.');
              renderClockPop();
            });
            const pickDragTarget = (ev) => {
              const handleEl = ev.target.closest?.('[data-clock-handle]');
              if (handleEl) return { target: handleEl.dataset.clockHandle, isHandle: true };
              const curS = parseHmToMins(startTimeEl.value);
              const curE = parseHmToMins(endTimeEl.value);
              if (curS !== null && curE !== null) {
                const rect = dial.getBoundingClientRect();
                const lx = ((ev.clientX - rect.left) / rect.width) * 232;
                const ly = ((ev.clientY - rect.top) / rect.height) * 232;
                const ptDist = (mins) => {
                  const rad = ((mins / 1440) * 360 - 90) * (Math.PI / 180);
                  const tx = cx + handR * Math.cos(rad);
                  const ty = cy + handR * Math.sin(rad);
                  return Math.hypot(lx - tx, ly - ty);
                };
                const ds = ptDist(curS);
                const de = ptDist(curE);
                if (Math.min(ds, de) <= 26) {
                  return { target: ds <= de ? 'start' : 'end', isHandle: true };
                }
                // 둘 다 지정된 상태에서 가까운 바늘을 드래그로 미세 조정
                const clickMins = calcMinsFromClient(ev.clientX, ev.clientY);
                const angDiff = (a, b) => {
                  const d = Math.abs(a - b) % 1440;
                  return Math.min(d, 1440 - d);
                };
                return { target: angDiff(clickMins, curS) <= angDiff(clickMins, curE) ? 'start' : 'end', isHandle: false, bothSet: true };
              }
              return { target: clockStep, isHandle: false, bothSet: false };
            };

            dial.addEventListener('pointerdown', (ev) => {
              if (ev.button !== 0) return;
              ev.preventDefault();
              const picked = pickDragTarget(ev);
              const activeTarget = picked.target;
              let moved = false;
              const startX = ev.clientX;
              const startY = ev.clientY;
              const applyAt = (clientX, clientY) => {
                const mins = calcMinsFromClient(clientX, clientY);
                const hm = minsToHm(mins);
                if (activeTarget === 'start') startTimeEl.value = hm;
                else endTimeEl.value = hm;
                updateLiveDialVisuals();
              };
              if (picked.isHandle) applyAt(ev.clientX, ev.clientY);

              const onMove = (mv) => {
                if (!moved && Math.hypot(mv.clientX - startX, mv.clientY - startY) >= 4) moved = true;
                if (moved || picked.isHandle) {
                  applyAt(mv.clientX, mv.clientY);
                }
              };
              const onUp = (up) => {
                document.removeEventListener('pointermove', onMove);
                document.removeEventListener('pointerup', onUp);
                applyAt(up.clientX, up.clientY);
                if (!picked.isHandle && !moved && !picked.bothSet) {
                  clockStep = activeTarget === 'start' ? 'end' : 'start';
                } else {
                  clockStep = activeTarget;
                }
                renderClockPop();
              };
              document.addEventListener('pointermove', onMove);
              document.addEventListener('pointerup', onUp);
            });
          }
        };

        const openClockFor = (target) => {
          const isOpen = clockPop.style.display !== 'none';
          if (miniCalPop) miniCalPop.style.display = 'none';
          if (isOpen && (!target || clockStep === target)) {
            clockPop.style.display = 'none';
            return;
          }
          clockStep = target === 'end' ? 'end' : 'start';
          clockPop.style.display = 'block';
          renderClockPop();
        };
        bodyEl.querySelector('#cpm-toggle-clock-start')?.addEventListener('click', (e) => { e.preventDefault(); openClockFor('start'); });
        bodyEl.querySelectorAll('[data-cpm-open-clock]').forEach((b) => {
          b.addEventListener('click', (e) => { e.preventDefault(); e.stopPropagation(); openClockFor(b.dataset.cpmOpenClock); });
        });
      }

      // --- 25. 행동(A) 스톱워치 · 하위 프로세스 · 타임 역산 바인딩 ---
      if (role === 'A') {
        if (!doc.actionMeta || typeof doc.actionMeta !== 'object') {
          doc.actionMeta = { durationSec: 0, steps: [] };
        }
        if (!Array.isArray(doc.actionMeta.steps)) doc.actionMeta.steps = [];

        if (bodyEl._actionSwTimer) {
          clearInterval(bodyEl._actionSwTimer);
          bodyEl._actionSwTimer = null;
        }
        let swElapsed = 0;
        let swRunning = false;
        let swStepIdx = null;
        const swDispEl = bodyEl.querySelector('#cpm-action-sw-display');
        const swToggleBtn = bodyEl.querySelector('#cpm-action-sw-toggle');
        const fmtSec = (s) => `${String(Math.floor(s / 60)).padStart(2, '0')}:${String(s % 60).padStart(2, '0')}`;
        const updateReversePreview = () => {
          const targetTimeEl = bodyEl.querySelector('#cpm-action-target-time');
          const prevEl = bodyEl.querySelector('#cpm-action-reverse-preview');
          if (!targetTimeEl || !prevEl) return;
          const totalSec = Store.getActionTotalSeconds ? Store.getActionTotalSeconds(doc) : Number(doc.actionMeta?.durationSec || 0);
          const totalMins = Math.max(1, Math.ceil(totalSec / 60));
          const m = String(targetTimeEl.value || '').match(/^(\d{1,2}):(\d{2})$/);
          if (!m) {
            prevEl.textContent = `총 ${Math.floor(totalSec / 60)}분 소요`;
            return;
          }
          const endM = Number(m[1]) * 60 + Number(m[2]);
          const startM = (endM - totalMins + 1440) % 1440;
          const sh = String(Math.floor(startM / 60)).padStart(2, '0');
          const sm = String(startM % 60).padStart(2, '0');
          prevEl.innerHTML = `→ <strong>${sh}:${sm} ~ ${targetTimeEl.value}</strong> (${totalMins}분 역산)`;
        };
        updateReversePreview();

        bodyEl.querySelector('#cpm-action-target-time')?.addEventListener('input', updateReversePreview);
        bodyEl.querySelector('#cpm-action-min')?.addEventListener('change', () => {
          const mm = Math.max(0, Number(bodyEl.querySelector('#cpm-action-min')?.value || 0));
          const ss = Math.max(0, Math.min(59, Number(bodyEl.querySelector('#cpm-action-sec')?.value || 0)));
          doc.actionMeta.durationSec = mm * 60 + ss;
          const pill = bodyEl.querySelector('#cpm-action-total-pill');
          if (pill) pill.textContent = `총 ${mm}분${ss ? ` ${ss}초` : ''}`;
          updateReversePreview();
        });
        bodyEl.querySelector('#cpm-action-sec')?.addEventListener('change', () => {
          const mm = Math.max(0, Number(bodyEl.querySelector('#cpm-action-min')?.value || 0));
          const ss = Math.max(0, Math.min(59, Number(bodyEl.querySelector('#cpm-action-sec')?.value || 0)));
          doc.actionMeta.durationSec = mm * 60 + ss;
          const pill = bodyEl.querySelector('#cpm-action-total-pill');
          if (pill) pill.textContent = `총 ${mm}분${ss ? ` ${ss}초` : ''}`;
          updateReversePreview();
        });

        const toggleSw = (targetStepIdx = null) => {
          if (swRunning && swStepIdx === targetStepIdx) {
            swRunning = false;
            clearInterval(bodyEl._actionSwTimer);
            bodyEl._actionSwTimer = null;
            if (swToggleBtn) swToggleBtn.textContent = '▶ 계속 측정';
          } else {
            if (targetStepIdx !== swStepIdx) {
              swElapsed = 0;
              swStepIdx = targetStepIdx;
            }
            swRunning = true;
            if (bodyEl._actionSwTimer) clearInterval(bodyEl._actionSwTimer);
            bodyEl._actionSwTimer = setInterval(() => {
              swElapsed++;
              if (swDispEl) swDispEl.textContent = fmtSec(swElapsed);
            }, 1000);
            if (swToggleBtn) swToggleBtn.textContent = swStepIdx !== null ? `⏸ 단계${swStepIdx + 1} 일시정지` : '⏸ 일시정지';
          }
          if (swDispEl) swDispEl.textContent = fmtSec(swElapsed);
        };
        swToggleBtn?.addEventListener('click', () => toggleSw(swStepIdx));
        bodyEl.querySelector('#cpm-action-sw-reset')?.addEventListener('click', () => {
          swRunning = false;
          if (bodyEl._actionSwTimer) { clearInterval(bodyEl._actionSwTimer); bodyEl._actionSwTimer = null; }
          swElapsed = 0;
          swStepIdx = null;
          if (swDispEl) swDispEl.textContent = '00:00';
          if (swToggleBtn) swToggleBtn.textContent = '▶ 측정 시작';
        });
        bodyEl.querySelector('#cpm-action-sw-apply')?.addEventListener('click', () => {
          if (swElapsed <= 0) { hooks.showToast?.('⏱️ 먼저 측정을 시작해 주세요.'); return; }
          swRunning = false;
          if (bodyEl._actionSwTimer) { clearInterval(bodyEl._actionSwTimer); bodyEl._actionSwTimer = null; }
          if (swStepIdx !== null && doc.actionMeta.steps[swStepIdx]) {
            doc.actionMeta.steps[swStepIdx].durationSec = swElapsed;
            hooks.showToast?.(`⏱️ "${doc.actionMeta.steps[swStepIdx].title}" 소요시간을 ${fmtSec(swElapsed)}로 저장했습니다.`);
          } else {
            doc.actionMeta.durationSec = swElapsed;
            hooks.showToast?.(`⏱️ 측정된 소요시간(${fmtSec(swElapsed)})을 반영했습니다.`);
          }
          swStepIdx = null;
          swElapsed = 0;
          renderCardPropsBody(doc);
        });
        bodyEl.querySelectorAll('[data-astep-measure]').forEach((b) => {
          b.addEventListener('click', () => {
            const idx = Number(b.dataset.astepMeasure);
            toggleSw(idx);
          });
        });
        bodyEl.querySelectorAll('[data-astep-del]').forEach((b) => {
          b.addEventListener('click', () => {
            const idx = Number(b.dataset.astepDel);
            if (idx >= 0) {
              doc.actionMeta.steps.splice(idx, 1);
              renderCardPropsBody(doc);
            }
          });
        });
        bodyEl.querySelector('#cpm-action-step-add-btn')?.addEventListener('click', () => {
          const titleInp = bodyEl.querySelector('#cpm-action-step-title');
          const minInp = bodyEl.querySelector('#cpm-action-step-min');
          const stTitle = String(titleInp?.value || '').trim();
          if (!stTitle) return;
          const stMin = Math.max(0, Number(minInp?.value || 0));
          doc.actionMeta.steps.push({ id: Store.genId(), title: stTitle, durationSec: stMin * 60 });
          renderCardPropsBody(doc);
        });
        bodyEl.querySelector('#cpm-action-link-btn')?.addEventListener('click', () => {
          const sel = bodyEl.querySelector('#cpm-action-link-sel');
          const lid = String(sel?.value || '').trim();
          if (!lid) return;
          const linkedDoc = Store.findNodeAndParent(lid)?.node;
          if (!linkedDoc) return;
          const sec = Store.getActionTotalSeconds ? Store.getActionTotalSeconds(linkedDoc) : 0;
          doc.actionMeta.steps.push({
            id: Store.genId(),
            title: String(linkedDoc.name || '').replace(/\.md$/i, ''),
            durationSec: sec,
            linkedActionId: linkedDoc.id
          });
          renderCardPropsBody(doc);
        });
        bodyEl.querySelector('#cpm-action-apply-schedule')?.addEventListener('click', () => {
          const targetVal = String(bodyEl.querySelector('#cpm-action-target-time')?.value || '').trim();
          const m = targetVal.match(/^(\d{1,2}):(\d{2})$/);
          if (!m) { hooks.showToast?.('목표 시각을 입력해 주세요.'); return; }
          const totalSec = Store.getActionTotalSeconds ? Store.getActionTotalSeconds(doc) : Number(doc.actionMeta?.durationSec || 0);
          const totalMins = Math.max(1, Math.ceil(totalSec / 60));
          const endM = Number(m[1]) * 60 + Number(m[2]);
          const startM = (endM - totalMins + 1440) % 1440;
          const sHm = `${String(Math.floor(startM / 60)).padStart(2, '0')}:${String(startM % 60).padStart(2, '0')}`;
          const todayYmd = hooks.getTodayYMD();
          if (startDateEl) startDateEl.value = todayYmd;
          if (endDateEl) endDateEl.value = todayYmd;
          if (startTimeEl) startTimeEl.value = sHm;
          if (endTimeEl) endTimeEl.value = targetVal;
          hooks.showToast?.(`📅 타임 역산 일정 반영됨: 오늘 ${sHm} ~ ${targetVal} (구글 캘린더 표시 · 오늘 할일 제외)`);
        });
      }

      bodyEl.querySelector('#cpm-doc-status')?.addEventListener('change', (e) => {
        const val = String(e.target.value || 'todo');
        const blkRow = bodyEl.querySelector('#cpm-blocked-row');
        if (blkRow) blkRow.style.display = val === 'blocked' ? 'flex' : 'none';
      });

      bodyEl.querySelectorAll('[data-cpm-role]').forEach((btn) => {
        btn.addEventListener('click', () => {
          syncDraftFieldsToDoc(doc);
          cpmSelectedRole = btn.dataset.cpmRole || 'T';
          renderCardPropsBody(doc);
        });
      });

      const cpmLocInput = bodyEl.querySelector('#cpm-location');
      if (cpmLocInput) {
        global.BrainParaDashboard?.attachProjectMentionAutocomplete?.(cpmLocInput, { locationOnly: true });
      }
      bodyEl.querySelectorAll('[data-cpm-pick-loc]').forEach((btn) => {
        btn.addEventListener('click', () => {
          const nm = String(btn.dataset.cpmPickLoc || '').trim();
          if (cpmLocInput && nm) {
            cpmLocInput.value = `![${nm}]`;
            cpmLocInput.focus();
          }
        });
      });

      bodyEl.querySelectorAll('[data-cpm-para-group]').forEach((btn) => {
        btn.addEventListener('click', () => {
          syncDraftFieldsToDoc(doc);
          const group = btn.dataset.cpmParaGroup;
          const eid = btn.dataset.eid;
          const targetSet = group === 'project' ? cpmSelectedProjects : (group === 'area' ? cpmSelectedAreas : cpmSelectedResources);
          if (targetSet.has(eid)) targetSet.delete(eid);
          else targetSet.add(eid);
          renderCardPropsBody(doc);
        });
      });

      bodyEl.querySelector('#cpm-add-proj-btn')?.addEventListener('click', () => {
        const name = String(bodyEl.querySelector('#cpm-new-proj')?.value || '').trim();
        if (!name) return;
        syncDraftFieldsToDoc(doc);
        const created = Store.declareParaEntity({ paraType: 'project', name });
        if (created) {
          cpmSelectedProjects.add(created.id);
          hooks.showToast(`🚀 새 프로젝트 "${created.name}" 생성 및 선택됨`);
          renderCardPropsBody(doc);
        }
      });

      bodyEl.querySelector('#cpm-add-area-btn')?.addEventListener('click', () => {
        const name = String(bodyEl.querySelector('#cpm-new-area')?.value || '').trim();
        if (!name) return;
        syncDraftFieldsToDoc(doc);
        const created = Store.declareParaEntity({ paraType: 'area', name });
        if (created) {
          cpmSelectedAreas.add(created.id);
          hooks.showToast(`🧭 새 영역 "${created.name}" 생성 및 선택됨`);
          renderCardPropsBody(doc);
        }
      });

      bodyEl.querySelector('#cpm-na-add-btn')?.addEventListener('click', () => {
        const text = String(bodyEl.querySelector('#cpm-na-text')?.value || '').trim();
        if (!text) return;
        syncDraftFieldsToDoc(doc);
        Store.addNextActionToDoc(doc, {
          text,
          context: bodyEl.querySelector('#cpm-na-ctx')?.value || '@PC',
          time: bodyEl.querySelector('#cpm-na-time')?.value || '@30분',
          energy: bodyEl.querySelector('#cpm-na-energy')?.value || '@중간'
        });
        hooks.saveAndRender();
        if (cpmOnUpdated) cpmOnUpdated();
        renderCardPropsBody(doc);
      });

      bodyEl.querySelector('#cpm-na-text')?.addEventListener('keydown', (e) => {
        if (e.key === 'Enter') {
          e.preventDefault();
          bodyEl.querySelector('#cpm-na-add-btn')?.click();
        }
      });

      bodyEl.querySelectorAll('[data-cpm-na-toggle]').forEach((btn) => {
        btn.addEventListener('click', () => {
          syncDraftFieldsToDoc(doc);
          Store.toggleNextActionOnDoc(doc, btn.dataset.cpmNaToggle);
          hooks.saveAndRender();
          if (cpmOnUpdated) cpmOnUpdated();
          renderCardPropsBody(doc);
        });
      });

      bodyEl.querySelectorAll('[data-cpm-na-del]').forEach((btn) => {
        btn.addEventListener('click', () => {
          syncDraftFieldsToDoc(doc);
          Store.deleteNextActionOnDoc(doc, btn.dataset.cpmNaDel);
          hooks.saveAndRender();
          if (cpmOnUpdated) cpmOnUpdated();
          renderCardPropsBody(doc);
        });
      });

      bodyEl.querySelector('#cpm-sub-add-btn')?.addEventListener('click', () => {
        const title = String(bodyEl.querySelector('#cpm-sub-title')?.value || '').trim();
        if (!title) return;
        saveCardPropsForm({ silent: true, closeAfter: false });
        const subRole = bodyEl.querySelector('#cpm-sub-role')?.value || 'T';
        const folder = hooks.getOrCreateDailyMemoFolder();
        const fileName = hooks.getUniqueNameInFolder(folder, title, '.md');
        const subDoc = Store.touchNode({
          id: Store.genId(),
          type: 'doc',
          name: fileName,
          icon: subRole === 'T' ? '☑️' : (subRole === 'R' ? '📦' : (subRole === 'M' ? '◆' : '📄')),
          tag: `#${subRole}`,
          cardRole: subRole,
          isTodayCore: false,
          completed: false,
          parentCardId: doc.id,
          summary: `# ${title}\n\n`,
          link: '',
          dailyDate: hooks.getTodayYMD()
        });
        folder.children.unshift(subDoc);
        Store.linkSubCard(doc, subDoc, { inheritPara: true });
        hooks.syncDocAfterSave?.(subDoc);
        hooks.saveAndRender();
        if (cpmOnUpdated) cpmOnUpdated();
        hooks.showToast(`↳ 하위 카드 "${title}" 추가됨 (상위 프로젝트 자동 상속)`);
        renderCardPropsBody(doc);
      });
    }

    function syncDraftFieldsToDoc(doc) {
      if (!doc) return;
      const bodyEl = $('cpm-body');
      if (!bodyEl) return;
      const nameVal = String(bodyEl.querySelector('#cpm-name')?.value || '').trim();
      if (nameVal) {
        const hasExt = /\.[a-z0-9]{1,6}$/i.test(doc.name || '');
        const ext = hasExt ? (doc.name.match(/\.[a-z0-9]{1,6}$/i)?.[0] || '.md') : '.md';
        doc.name = nameVal.endsWith(ext) ? nameVal : `${nameVal}${ext}`;
      }
      const coreEl = bodyEl.querySelector('#cpm-core');
      if (coreEl) {
        if (coreEl.checked && !doc.isTodayCore) {
          const ok = Store.setCardTodayCore(doc, true);
          if (!ok) {
            coreEl.checked = false;
            hooks.showToast('오늘의 핵심은 최대 3개까지만 등록할 수 있습니다.');
          }
        } else if (!coreEl.checked && doc.isTodayCore) {
          Store.setCardTodayCore(doc, false);
        }
      }
      const noticeEl = bodyEl.querySelector('#cpm-notice');
      if (noticeEl) doc.isProjectNotice = Boolean(noticeEl.checked);
      const urgentEl = bodyEl.querySelector('#cpm-urgent');
      if (urgentEl) doc.isUrgent = urgentEl.checked;
      const aiVisEl = bodyEl.querySelector('#cpm-ai-vis');
      if (aiVisEl && ['open', 'title-only', 'hidden'].includes(aiVisEl.value)) {
        doc.aiVisibility = aiVisEl.value;
      }
      const lgEl = bodyEl.querySelector('#cpm-life-goal');
      if (lgEl) {
        doc.lifeGoalId = String(lgEl.value || '').trim();
      }
      const tkEl = bodyEl.querySelector('#cpm-task-kind');
      if (tkEl) {
        doc.taskKind = String(tkEl.value || 'general').trim() || 'general';
      }
      const diffEl = bodyEl.querySelector('#cpm-difficulty');
      if (diffEl && cpmSelectedRole === 'T') doc.difficulty = diffEl.value || 'medium';
      const timeEl = bodyEl.querySelector('#cpm-core-time');
      if (timeEl) doc.coreTime = String(timeEl.value || '').trim();
      const compEl = bodyEl.querySelector('#cpm-completed');
      const statusEl = bodyEl.querySelector('#cpm-doc-status');
      const blockedReasonEl = bodyEl.querySelector('#cpm-blocked-reason');
      const agentEl = bodyEl.querySelector('#cpm-assigned-agent');
      if (agentEl) {
        doc.assignedAgent = String(agentEl.value || '').trim();
      }
      if (blockedReasonEl) {
        doc.blockedReason = String(blockedReasonEl.value || '').trim();
      }
      const isResourceRole = cpmSelectedRole === 'R' || cpmSelectedRole === 'S' || cpmSelectedRole === 'L';
      const startEl = bodyEl.querySelector('#cpm-start');
      const endEl = bodyEl.querySelector('#cpm-end');
      const stTimeEl = bodyEl.querySelector('#cpm-start-time');
      const enTimeEl = bodyEl.querySelector('#cpm-end-time');
      const prevModalStart = String(doc.startDate || '').trim();
      const prevModalEnd = String(doc.endDate || '').trim();
      const prevModalStTime = String(doc.startTime || '').trim();
      const prevModalEnTime = String(doc.endTime || '').trim();
      const formStartVal = startEl ? String(startEl.value || '').trim() : prevModalStart;
      const formEndVal = endEl ? String(endEl.value || '').trim() : prevModalEnd;
      const formStTimeVal = stTimeEl ? String(stTimeEl.value || '').trim() : prevModalStTime;
      const formEnTimeVal = enTimeEl ? String(enTimeEl.value || '').trim() : prevModalEnTime;
      const userEditedScheduleInModal =
        formStartVal !== prevModalStart ||
        formEndVal !== prevModalEnd ||
        formStTimeVal !== prevModalStTime ||
        formEnTimeVal !== prevModalEnTime;

      if (isResourceRole) {
        Store.updateCardSchedule(doc, { startDate: '', endDate: '' });
        doc.startTime = '';
        doc.endTime = '';
        doc.coreTime = '';
      } else {
        if (startEl || endEl) {
          Store.updateCardSchedule(doc, {
            startDate: formStartVal,
            endDate: formEndVal
          });
        }
        if (stTimeEl) doc.startTime = formStTimeVal;
        if (enTimeEl) doc.endTime = formEnTimeVal;
      }

      if (statusEl) {
        const nextSt = String(statusEl.value || 'todo');
        if (Store.setDocStatus) {
          Store.setDocStatus(doc, nextSt, {
            blockedReason: doc.blockedReason,
            silent: true,
            silentLog: true,
            syncDates: !isResourceRole && !userEditedScheduleInModal
          });
        } else {
          doc.status = nextSt;
          doc.completed = nextSt === 'done';
          if (doc.completed && !doc.completedAt) doc.completedAt = Date.now();
          if (!doc.completed) doc.completedAt = 0;
        }
      } else if (compEl) {
        doc.completed = compEl.checked;
        if (doc.completed && !doc.completedAt) doc.completedAt = Date.now();
        if (!doc.completed) doc.completedAt = 0;
        doc.status = doc.completed ? 'done' : ((Array.isArray(doc.nextActions) && doc.nextActions.some((a) => a && a.done)) ? 'doing' : 'todo');
      }
      const locEl = bodyEl.querySelector('#cpm-location');
      if (locEl) {
        const nextLoc = String(locEl.value || '').trim();
        if (nextLoc !== String(doc.location || '').trim()) {
          doc.location = nextLoc;
          doc.geoLat = null;
          doc.geoLng = null;
        }
      }
      const rEnableEl = bodyEl.querySelector('#cpm-routine-enabled');
      if (!isResourceRole && rEnableEl) {
        const checkedDays = Array.from(bodyEl.querySelectorAll('[data-cpm-routine-day]:checked'))
          .map((c) => Number(c.dataset.cpmRoutineDay))
          .filter((d) => Number.isFinite(d) && d >= 0 && d <= 6);
        const rTimeVal = String(bodyEl.querySelector('#cpm-routine-time')?.value || doc.startTime || doc.coreTime || '').trim();
        const rKindVal = String(bodyEl.querySelector('#cpm-routine-kind')?.value || doc.routine?.kind || 'quota').trim();
        if (rEnableEl.checked && checkedDays.length > 0) {
          doc.routine = {
            enabled: true,
            kind: rKindVal === 'punctual' ? 'punctual' : 'quota',
            days: global.BrainViewEngine?.normalizeRoutineDays ? global.BrainViewEngine.normalizeRoutineDays(checkedDays) : checkedDays,
            time: rTimeVal,
            checkedDates: (doc.routine?.checkedDates && typeof doc.routine.checkedDates === 'object') ? doc.routine.checkedDates : {},
            lastCompletedDate: doc.routine?.lastCompletedDate || '',
            calendarSyncedUntil: doc.routine?.calendarSyncedUntil || '',
            gcalSeriesIds: Array.isArray(doc.routine?.gcalSeriesIds) ? doc.routine.gcalSeriesIds : []
          };
          doc.completed = false;
          if (rTimeVal) {
            doc.startTime = rTimeVal;
            doc.coreTime = rTimeVal;
          }
          // Google Calendar 연결되어 있으면 1개월(30일) 단위 자동 반영
          global.BrainGoogleCalendar?.syncRoutinesToGoogleCalendar?.({ interactive: false, targetDoc: doc, showToast: false, force: true });
        } else {
          if (doc.routine?.gcalSeriesIds?.length) {
            global.BrainGoogleCalendar?.removeRoutineFromGoogleCalendar?.(doc);
          }
          doc.routine = null;
        }
      } else if (isResourceRole) {
        if (doc.routine?.gcalSeriesIds?.length) {
          global.BrainGoogleCalendar?.removeRoutineFromGoogleCalendar?.(doc);
        }
        doc.routine = null;
      }
      if (!isResourceRole && stTimeEl) {
        doc.coreTime = formStTimeVal;
      }
      if (cpmSelectedRole === 'A') {
        if (!doc.actionMeta || typeof doc.actionMeta !== 'object') doc.actionMeta = { durationSec: 0, steps: [] };
        const aMinEl = bodyEl.querySelector('#cpm-action-min');
        const aSecEl = bodyEl.querySelector('#cpm-action-sec');
        if (aMinEl && aSecEl && (!Array.isArray(doc.actionMeta.steps) || doc.actionMeta.steps.length === 0)) {
          doc.actionMeta.durationSec = Math.max(0, Number(aMinEl.value || 0)) * 60 + Math.max(0, Math.min(59, Number(aSecEl.value || 0)));
        }
        doc.isSchedule = Boolean(doc.startDate || doc.endDate);
      } else if (cpmSelectedRole === 'T' || cpmSelectedRole === 'M') {
        doc.isSchedule = true;
      } else {
        doc.isSchedule = false;
      }
      const subEl = bodyEl.querySelector('#cpm-subtype');
      if (subEl && cpmSelectedRole === 'R') {
        Store.setCardResultSubtype(doc, subEl.value);
      }
      const purposeEl = bodyEl.querySelector('#cpm-task-purpose');
      if (purposeEl) {
        doc.taskPurpose = String(purposeEl.value || '').trim();
      }
      const primaryNaEl = bodyEl.querySelector('#cpm-primary-na-text');
      if (primaryNaEl) {
        const naText = String(primaryNaEl.value || '').trim();
        const naCtx = bodyEl.querySelector('#cpm-primary-na-ctx')?.value || '@PC';
        const naTime = bodyEl.querySelector('#cpm-primary-na-time')?.value || '@30분';
        const naEnergy = bodyEl.querySelector('#cpm-primary-na-energy')?.value || '@중간';
        if (!Array.isArray(doc.nextActions)) doc.nextActions = [];
        const existingOpen = doc.nextActions.find((a) => !a.done) || doc.nextActions[0] || null;
        if (naText) {
          if (existingOpen) {
            existingOpen.text = naText;
            existingOpen.context = naCtx;
            existingOpen.time = naTime;
            existingOpen.energy = naEnergy;
          } else {
            Store.addNextActionToDoc(doc, { text: naText, context: naCtx, time: naTime, energy: naEnergy });
          }
        } else if (existingOpen && doc.nextActions.length === 1) {
          doc.nextActions = [];
        }
      }
    }

    function saveCardPropsForm({ silent = false, closeAfter = true } = {}) {
      const doc = Store.findNodeAndParent(cpmCurrentDocId)?.node;
      if (!doc) return null;
      const prevCompleted = Boolean(doc.completed);
      syncDraftFieldsToDoc(doc);
      Store.setCardRole(doc, cpmSelectedRole || Store.getCardRole(doc));
      const syncRes = Store.syncCardParaRelations(doc.id, {
        projectIds: Array.from(cpmSelectedProjects),
        areaIds: Array.from(cpmSelectedAreas),
        resourceIds: Array.from(cpmSelectedResources)
      });
      if (cpmSelectedProjects.size > 0 || cpmSelectedAreas.size > 0 || cpmSelectedResources.size > 0 || doc.startDate || doc.endDate || (cpmSelectedRole && cpmSelectedRole !== 'N')) {
        doc.isQuickMemo = false;
      }
      Store.touchNode(doc);
      Store.persistFS();
      hooks.syncDocAfterSave?.(doc);
      hooks.saveAndRender();
      if (Boolean(doc.completed) !== prevCompleted) {
        Store.notifyDocCompletionChanged?.(doc);
      }
      if (cpmOnUpdated) cpmOnUpdated();
      if (closeAfter) {
        const modal = $('card-props-modal');
        if (modal) modal.style.display = 'none';
      }
      if (!silent) {
        const subMsg = syncRes.propagatedSubCount > 0 && (cpmSelectedProjects.size > 0 || cpmSelectedAreas.size > 0)
          ? ` (하위 일 ${syncRes.propagatedSubCount}건 자동 상속)`
          : '';
        hooks.showToast(`💾 카드 속성 및 소속 정보가 저장되었습니다.${subMsg}`);
      }
      return doc;
    }

    function bindCardPropsModalOnce() {
      const modal = $('card-props-modal');
      if (!modal || modal.dataset.bound === '1') return;
      modal.dataset.bound = '1';
      const close = () => { modal.style.display = 'none'; };

      $('cpm-close-btn')?.addEventListener('click', close);
      $('cpm-cancel-btn')?.addEventListener('click', close);
      modal.addEventListener('click', (e) => { if (e.target === modal) close(); });

      $('cpm-save-btn')?.addEventListener('click', () => {
        saveCardPropsForm({ silent: false, closeAfter: true });
      });

      $('cpm-open-content-top')?.addEventListener('click', () => {
        const doc = saveCardPropsForm({ silent: true, closeAfter: true });
        if (doc) hooks.launchItemDirectly(doc);
      });

      $('cpm-btn-clarify')?.addEventListener('click', () => {
        const doc = saveCardPropsForm({ silent: true, closeAfter: true });
        if (doc) openClarifyModal(doc, cpmOnUpdated);
      });

      $('cpm-btn-extract')?.addEventListener('click', () => {
        const doc = saveCardPropsForm({ silent: true, closeAfter: true });
        if (doc) openExtractModal(doc, cpmOnUpdated);
      });

      $('cpm-btn-delete')?.addEventListener('click', () => {
        const found = Store.findNodeAndParent(cpmCurrentDocId);
        const doc = found?.node;
        if (!doc) return;
        if (!confirm(`"${doc.name.replace(/\.md$/i, '')}" 카드를 삭제할까요?`)) return;
        Store.saveStateForUndo();
        if (found.parent && Array.isArray(found.parent.children)) {
          Store.recordDeletedNode?.(doc);
          found.parent.children = found.parent.children.filter((c) => c.id !== doc.id);
        }
        Store.state.relations = (Store.state.relations || []).filter((r) => r.sourceId !== doc.id && r.targetId !== doc.id);
        Store.persistRelations();
        Store.persistFS();
        close();
        hooks.saveAndRender();
        if (cpmOnUpdated) cpmOnUpdated();
        hooks.showToast(`🗑️ "${doc.name.replace(/\.md$/i, '')}" 삭제되었습니다.`);
      });
    }

    function openCardPropertiesModal(doc, onUpdated = null) {
      if (!doc) return;
      bindCardPropsModalOnce();
      cpmCurrentDocId = doc.id;
      cpmOnUpdated = onUpdated;
      cpmSelectedRole = Store.getCardRole(doc);
      cpmWfPickerSlot = null;
      cpmWfPickerQuery = '';

      const rels = Store.getRelationsForNode(doc.id);
      cpmSelectedProjects = new Set((rels.projects || []).map((x) => x.node?.id).filter(Boolean));
      cpmSelectedAreas = new Set((rels.areas || []).map((x) => x.node?.id).filter(Boolean));
      cpmSelectedResources = new Set((rels.resources || []).map((x) => x.node?.id).filter(Boolean));

      renderCardPropsBody(doc);
      const modal = $('card-props-modal');
      if (modal) {
        modal.style.zIndex = '30000';
        modal.style.display = 'flex';
      }
    }

    return {
      openClarifyModal,
      openExtractModal,
      openLifeGoalsModal,
      openCardPropertiesModal,
      renderNextActionsView,
      renderMasterGanttView,
      renderChangeHistoryView
    };
  }

  global.BrainGtdSecondBrain = {
    createGtdSecondBrain
  };
})(window);
