(function (global) {
  'use strict';

  function esc(s) {
    return String(s ?? '')
      .replace(/&/g, '&amp;')
      .replace(/</g, '&lt;')
      .replace(/>/g, '&gt;')
      .replace(/"/g, '&quot;');
  }

  function toYmd(d) {
    return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`;
  }

  function tsToYmd(ts) {
    if (!ts) return '';
    const d = new Date(Number(ts));
    if (Number.isNaN(d.getTime())) return '';
    return toYmd(d);
  }

  function getMondayOfWeek(d = new Date()) {
    const copy = new Date(d.getFullYear(), d.getMonth(), d.getDate());
    const day = copy.getDay();
    const diff = day === 0 ? -6 : 1 - day;
    copy.setDate(copy.getDate() + diff);
    return copy;
  }

  function tsToYmdHm(ts) {
    if (!ts) return '-';
    const d = new Date(Number(ts));
    if (Number.isNaN(d.getTime())) return '-';
    const hh = String(d.getHours()).padStart(2, '0');
    const mm = String(d.getMinutes()).padStart(2, '0');
    return `${toYmd(d)} ${hh}:${mm}`;
  }

  const COLUMNS_DEF = [
    { key: 'title', label: '제목', defaultOn: true },
    { key: 'role', label: '유형', defaultOn: true },
    { key: 'project', label: '프로젝트', defaultOn: true },
    { key: 'createdTime', label: '생성 시각', defaultOn: true },
    { key: 'status', label: '상태 / 완료일', defaultOn: true },
    { key: 'period', label: '기간', defaultOn: true },
    { key: 'difficulty', label: '난이도', defaultOn: false },
    { key: 'flags', label: '핵심 · 긴급', defaultOn: true },
    { key: 'nextAction', label: '다음 행동', defaultOn: false },
    { key: 'energy', label: '에너지', defaultOn: false },
    { key: 'refs', label: '참조 자료 · 산출물', defaultOn: true },
    { key: 'reqs', label: '연결 요구사항', defaultOn: true },
    { key: 'citations', label: '인용수', defaultOn: false },
    { key: 'tags', label: '태그', defaultOn: false },
    { key: 'summary', label: '요약', defaultOn: false }
  ];

  const COLS_PREF_KEY = 'brainOS_weekly_report_cols_v1';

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
    return '자료';
  }

  function diffLabel(diff) {
    if (diff === 'easy') return '쉬움';
    if (diff === 'hard') return '어려움';
    return '중간';
  }

  function mountWeeklyReportApp(container, hooks = {}) {
    if (!container) return;
    const Store = global.BrainStore;
    const today = new Date();
    const todayYmd = toYmd(today);
    const sundayOfWeek = new Date(getMondayOfWeek(today).getTime() + 6 * 86400000);
    let startYmd = toYmd(getMondayOfWeek(today));
    let endYmd = toYmd(sundayOfWeek);
    let statusFilter = 'all'; // 'all' | 'done' | 'upcoming'
    let includeRelatedMaterials = true;
    let projectFilter = 'all';
    const roleFilter = new Set(['T', 'M', 'R', 'S']);
    const selectedCols = loadSelectedCols();
    let sortBy = 'date'; // 'date' | 'project' | 'role' | 'title'
    let sortAsc = false;

    function getAllDocs() {
      if (!Store) return [];
      return Store.collectAllNodes(Store.state.fileSystem)
        .filter((n) => n && n.type === 'doc' && (typeof hooks.isItemVisible === 'function' ? hooks.isItemVisible(n) : true));
    }

    function docMatchesPeriod(doc, role) {
      const compYmd = tsToYmd(doc.completedAt);
      const updYmd = tsToYmd(doc.updatedAt || doc.createdAt);
      const sYmd = doc.startDate || '';
      const eYmd = doc.endDate || '';
      const inRange = (ymd) => Boolean(ymd && ymd >= startYmd && ymd <= endYmd);
      const overlapsRange = Boolean(sYmd && eYmd && sYmd <= endYmd && eYmd >= startYmd);

      if (role === 'T' || role === 'M') {
        if (statusFilter === 'done') {
          if (!doc.completed) return false;
          return inRange(compYmd) || inRange(eYmd) || inRange(updYmd);
        }
        if (statusFilter === 'upcoming') {
          if (doc.completed) return false;
          return inRange(sYmd) || inRange(eYmd) || overlapsRange;
        }
        // 'all': both completed and upcoming/in-progress within range
        return inRange(compYmd) || inRange(sYmd) || inRange(eYmd) || overlapsRange || (doc.completed && inRange(updYmd));
      }
      // S (자료) / R (산출물): matched by created/updated/period in range
      return inRange(updYmd) || inRange(sYmd) || inRange(eYmd) || overlapsRange;
    }

    function buildRows() {
      const docs = getAllDocs();
      const matchedMap = new Map();

      docs.forEach((doc) => {
        const role = Store.getCardRole(doc);
        if (!roleFilter.has(role)) return;
        const rels = Store.getRelationsForNode(doc.id);
        const proj = (rels.projects || []).find((x) => x.node?.type === 'para-entity')?.node || null;
        if (projectFilter !== 'all') {
          if (projectFilter === 'none' && proj) return;
          if (projectFilter !== 'none' && proj?.id !== projectFilter) return;
        }
        if (docMatchesPeriod(doc, role)) {
          matchedMap.set(doc.id, { doc, role, proj });
        }
      });

      // Also pull in referenced S/R materials linked to matched T/M tasks when includeRelatedMaterials is on
      if (includeRelatedMaterials) {
        Array.from(matchedMap.values()).forEach(({ doc, role }) => {
          if (role !== 'T' && role !== 'M') return;
          const refs = Store.getTaskReferencedDocs(doc.id, hooks.isItemVisible);
          refs.forEach((refDoc) => {
            const rRole = Store.getCardRole(refDoc);
            if (!roleFilter.has(rRole) || matchedMap.has(refDoc.id)) return;
            const rels = Store.getRelationsForNode(refDoc.id);
            const proj = (rels.projects || []).find((x) => x.node?.type === 'para-entity')?.node || null;
            matchedMap.set(refDoc.id, { doc: refDoc, role: rRole, proj });
          });
        });
      }

      const rows = Array.from(matchedMap.values()).map(({ doc, role, proj }) => {
        const cleanTitle = String(doc.name || '').replace(/\.md$/i, '');
        const compYmd = tsToYmd(doc.completedAt);
        const effDate = compYmd || doc.startDate || doc.endDate || tsToYmd(doc.updatedAt || doc.createdAt);
        const isFuture = !doc.completed && Boolean((doc.startDate && doc.startDate > todayYmd) || (!doc.startDate && doc.endDate && doc.endDate > todayYmd));
        const statusStr = (role === 'T' || role === 'M')
          ? (doc.completed
            ? `완료 (${compYmd || effDate || '-'})`
            : (isFuture ? `예정 (${doc.startDate || doc.endDate})` : `진행중 (${doc.endDate || doc.startDate || '-'})`))
          : (role === 'R' ? '산출물' : '참고자료');
        const periodStr = (doc.startDate && doc.endDate)
          ? (doc.startDate === doc.endDate ? doc.startDate : `${doc.startDate} ~ ${doc.endDate}`)
          : (doc.endDate || doc.startDate || '-');
        const flagsArr = [];
        if (doc.isTodayCore) flagsArr.push('★핵심');
        if (doc.isUrgent) flagsArr.push('🔥긴급');

        const openNas = (Array.isArray(doc.nextActions) ? doc.nextActions : []).filter((a) => String(a.text || '').trim());
        const naStr = openNas.map((a) => `${a.done ? '✓' : '▶'} ${a.text}`).join(', ') || '-';
        const energyStr = (openNas[0]?.energy || doc.gtdEnergy || '').replace(/^@/, '') || '-';

        const refs = (role === 'T' || role === 'M') ? Store.getTaskReferencedDocs(doc.id, hooks.isItemVisible) : [];
        const refsStr = refs.map((x) => String(x.name || '').replace(/\.md$/i, '')).join(', ') || '-';

        const reqIds = Store.getCardLinkedRequirementIds(doc);
        const reqTitles = reqIds.map((rid) => {
          if (proj && Array.isArray(proj.requirements)) {
            const found = proj.requirements.find((r) => r.id === rid);
            if (found) return found.title;
          }
          return '';
        }).filter(Boolean);
        const reqsStr = reqTitles.join(', ') || '-';

        const citations = (role === 'R' || role === 'S') ? Store.getDeliverableCitationCount(doc.id) : 0;
        const tagsStr = Store.getCardTags(doc).map((t) => `#${t}`).join(' ') || '-';
        const summaryStr = String(doc.summary || '').replace(/^#+\s*/gm, '').replace(/\s+/g, ' ').trim().slice(0, 90) || '-';

        return {
          doc,
          role,
          proj,
          effDate,
          cells: {
            title: cleanTitle,
            role: roleLabel(role),
            project: proj ? `${Store.getParaCode(proj)} ${proj.name}` : '수신함',
            createdTime: tsToYmdHm(doc.createdAt || doc.updatedAt),
            status: statusStr,
            period: periodStr,
            difficulty: role === 'T' ? diffLabel(doc.difficulty) : '-',
            flags: flagsArr.join(' ') || '-',
            nextAction: naStr,
            energy: energyStr,
            refs: refsStr,
            reqs: reqsStr,
            citations: citations > 0 ? `${citations}회` : '-',
            tags: tagsStr,
            summary: summaryStr
          }
        };
      });

      rows.sort((a, b) => {
        let cmp = 0;
        if (sortBy === 'date') cmp = String(a.effDate || '').localeCompare(String(b.effDate || ''));
        else if (sortBy === 'project') cmp = a.cells.project.localeCompare(b.cells.project, 'ko');
        else if (sortBy === 'role') cmp = a.cells.role.localeCompare(b.cells.role, 'ko');
        else cmp = a.cells.title.localeCompare(b.cells.title, 'ko');
        return sortAsc ? cmp : -cmp;
      });

      return rows;
    }

    function exportCsv(rows, activeCols) {
      const q = (v) => `"${String(v ?? '').replace(/"/g, '""')}"`;
      const header = activeCols.map((c) => q(c.label)).join(',');
      const body = rows.map((r) => activeCols.map((c) => q(r.cells[c.key])).join(',')).join('\r\n');
      const bom = '\uFEFF';
      const blob = new Blob([bom + header + '\r\n' + body], { type: 'text/csv;charset=utf-8;' });
      const url = URL.createObjectURL(blob);
      const a = document.createElement('a');
      a.href = url;
      a.download = `주간회의_리포트_${startYmd}_${endYmd}.csv`;
      document.body.appendChild(a);
      a.click();
      a.remove();
      setTimeout(() => URL.revokeObjectURL(url), 2000);
      hooks.showToast?.(`📊 CSV 파일이 다운로드되었습니다. (${rows.length}건)`);
    }

    async function copyMarkdownTable(rows, activeCols) {
      const clean = (v) => String(v ?? '-').replace(/\|/g, '\\|').replace(/\r?\n/g, ' ');
      const header = `| ${activeCols.map((c) => c.label).join(' | ')} |`;
      const sep = `| ${activeCols.map(() => '---').join(' | ')} |`;
      const lines = rows.map((r) => `| ${activeCols.map((c) => clean(r.cells[c.key])).join(' | ')} |`);
      const md = `## 주간회의 리포트 (${startYmd} ~ ${endYmd})\n\n${header}\n${sep}\n${lines.join('\n')}`;
      try {
        await navigator.clipboard.writeText(md);
        hooks.showToast?.(`📋 마크다운 데이터 시트(${rows.length}건)를 클립보드에 복사했습니다.`);
      } catch (_) {
        hooks.showToast?.('클립보드 복사에 실패했습니다.');
      }
    }

    function render() {
      const projects = Store ? Store.getParaEntities('project', { onlyActive: false }) : [];
      const rows = buildRows();
      const activeCols = COLUMNS_DEF.filter((c) => selectedCols.has(c.key));
      const doneCnt = rows.filter((r) => (r.role === 'T' || r.role === 'M') && r.doc.completed).length;
      const upcomingCnt = rows.filter((r) => (r.role === 'T' || r.role === 'M') && !r.doc.completed).length;
      const msCnt = rows.filter((r) => r.role === 'M').length;
      const matCnt = rows.filter((r) => r.role === 'S' || r.role === 'R').length;

      container.innerHTML = `
        <div class="wr-shell">
          <div class="wr-controls">
            <div class="wr-row">
              <div class="wr-field-grp">
                <label class="wr-lbl">기간</label>
                <input type="date" id="wr-start" class="sb-field-input" value="${esc(startYmd)}">
                <span>~</span>
                <input type="date" id="wr-end" class="sb-field-input" value="${esc(endYmd)}">
                <button type="button" class="sb-mini-ghost" data-wr-preset="last-week">지난 주</button>
                <button type="button" class="sb-mini-ghost" data-wr-preset="this-week">이번 주</button>
                <button type="button" class="sb-mini-ghost" data-wr-preset="next-week">다음 주 (예정)</button>
                <button type="button" class="sb-mini-ghost" data-wr-preset="next-14d">향후 2주</button>
                <button type="button" class="sb-mini-ghost" data-wr-preset="month">이번 달</button>
              </div>
              <div class="wr-field-grp">
                <select id="wr-status-sel" class="sb-field-select" title="완료/예정 상태 필터">
                  <option value="all"${statusFilter === 'all' ? ' selected' : ''}>전체 (완료 + 예정/진행)</option>
                  <option value="done"${statusFilter === 'done' ? ' selected' : ''}>완료된 항목만</option>
                  <option value="upcoming"${statusFilter === 'upcoming' ? ' selected' : ''}>예정 · 진행중만</option>
                </select>
                <select id="wr-proj-sel" class="sb-field-select">
                  <option value="all">전체 프로젝트</option>
                  <option value="none"${projectFilter === 'none' ? ' selected' : ''}>수신함 (미지정)</option>
                  ${projects.map((p) => `<option value="${esc(p.id)}"${projectFilter === p.id ? ' selected' : ''}>${esc(Store.getParaCode(p))} ${esc(p.name)}</option>`).join('')}
                </select>
                <label class="sb-check-inline"><input type="checkbox" id="wr-inc-rel" ${includeRelatedMaterials ? 'checked' : ''}><span>연결 자료·산출물 포함</span></label>
              </div>
            </div>

            <div class="wr-row wr-row-sub">
              <div class="wr-field-grp">
                <span class="wr-lbl">유형:</span>
                ${[
                  { k: 'T', l: '할일' },
                  { k: 'M', l: '마일스톤' },
                  { k: 'R', l: '산출물' },
                  { k: 'S', l: '자료' }
                ].map((r) => `
                  <label class="sb-check-inline wr-chip-chk">
                    <input type="checkbox" data-wr-role="${r.k}" ${roleFilter.has(r.k) ? 'checked' : ''}>
                    <span>${r.l}</span>
                  </label>
                `).join('')}
              </div>

              <div class="wr-field-grp wr-export-grp">
                <button type="button" class="sb-btn-subtle" id="wr-copy-md">📋 마크다운 표 복사</button>
                <button type="button" class="sb-btn-primary-sm" id="wr-export-csv">📊 CSV 다운로드</button>
              </div>
            </div>

            <div class="wr-cols-picker">
              <span class="wr-lbl">표시 속성 선택:</span>
              <div class="wr-cols-list">
                ${COLUMNS_DEF.map((c) => `
                  <label class="sb-check-inline wr-col-chk">
                    <input type="checkbox" data-wr-col="${c.key}" ${selectedCols.has(c.key) ? 'checked' : ''}>
                    <span>${esc(c.label)}</span>
                  </label>
                `).join('')}
              </div>
            </div>
          </div>

          <div class="wr-kpi-strip" style="grid-template-columns:repeat(5, minmax(0, 1fr));">
            <div class="wr-kpi"><span>전체 항목</span><strong>${rows.length}건</strong></div>
            <div class="wr-kpi is-done"><span>완료 처리</span><strong>${doneCnt}건</strong></div>
            <div class="wr-kpi"><span>예정 · 진행</span><strong style="color:#4f46e5;">${upcomingCnt}건</strong></div>
            <div class="wr-kpi is-ms"><span>마일스톤</span><strong>${msCnt}건</strong></div>
            <div class="wr-kpi is-mat"><span>자료 · 산출물</span><strong>${matCnt}건</strong></div>
          </div>

          <div class="wr-table-wrap">
            ${rows.length === 0
              ? `<div class="wr-empty">선택한 기간(${esc(startYmd)} ~ ${esc(endYmd)})에 해당하는 항목이 없습니다.<br><small>기간을 넓히거나 "완료된 할일만" 체크를 해제해 보세요.</small></div>`
              : `
                <table class="wr-table">
                  <thead>
                    <tr>
                      <th class="wr-th-idx">#</th>
                      ${activeCols.map((c) => {
                        const sortable = ['title', 'role', 'project', 'status'].includes(c.key);
                        const sKey = c.key === 'status' ? 'date' : c.key;
                        return `<th${sortable ? ` class="is-sortable" data-wr-sort="${sKey}"` : ''}>${esc(c.label)}${sortable && sortBy === sKey ? (sortAsc ? ' ▲' : ' ▼') : ''}</th>`;
                      }).join('')}
                    </tr>
                  </thead>
                  <tbody>
                    ${rows.map((r, idx) => `
                      <tr data-wr-doc="${esc(r.doc.id)}">
                        <td class="wr-td-idx">${idx + 1}</td>
                        ${activeCols.map((c) => {
                          if (c.key === 'title') {
                            return `<td class="wr-td-title"><button type="button" class="wr-title-btn" data-wr-open="${esc(r.doc.id)}">${esc(r.cells.title)}</button></td>`;
                          }
                          if (c.key === 'role') {
                            return `<td><span class="sb-role-pill-xs is-role-${r.role.toLowerCase()}">${esc(r.cells.role)}</span></td>`;
                          }
                          return `<td>${esc(r.cells[c.key])}</td>`;
                        }).join('')}
                      </tr>
                    `).join('')}
                  </tbody>
                </table>
              `}
          </div>
        </div>
      `;

      // Bind controls
      container.querySelector('#wr-start')?.addEventListener('change', (e) => { startYmd = e.target.value || startYmd; render(); });
      container.querySelector('#wr-end')?.addEventListener('change', (e) => { endYmd = e.target.value || endYmd; render(); });
      container.querySelector('#wr-status-sel')?.addEventListener('change', (e) => { statusFilter = e.target.value || 'all'; render(); });
      container.querySelector('#wr-proj-sel')?.addEventListener('change', (e) => { projectFilter = e.target.value || 'all'; render(); });
      container.querySelector('#wr-inc-rel')?.addEventListener('change', (e) => { includeRelatedMaterials = e.target.checked; render(); });

      container.querySelectorAll('[data-wr-preset]').forEach((b) => {
        b.addEventListener('click', () => {
          const now = new Date();
          const p = b.dataset.wrPreset;
          const mon = getMondayOfWeek(now);
          if (p === 'this-week') {
            startYmd = toYmd(mon);
            endYmd = toYmd(new Date(mon.getFullYear(), mon.getMonth(), mon.getDate() + 6));
          } else if (p === 'last-week') {
            startYmd = toYmd(new Date(mon.getFullYear(), mon.getMonth(), mon.getDate() - 7));
            endYmd = toYmd(new Date(mon.getFullYear(), mon.getMonth(), mon.getDate() - 1));
          } else if (p === 'next-week') {
            startYmd = toYmd(new Date(mon.getFullYear(), mon.getMonth(), mon.getDate() + 7));
            endYmd = toYmd(new Date(mon.getFullYear(), mon.getMonth(), mon.getDate() + 13));
            if (statusFilter === 'done') statusFilter = 'upcoming';
          } else if (p === 'next-14d') {
            startYmd = toYmd(now);
            endYmd = toYmd(new Date(now.getFullYear(), now.getMonth(), now.getDate() + 14));
            if (statusFilter === 'done') statusFilter = 'upcoming';
          } else if (p === 'month') {
            startYmd = toYmd(new Date(now.getFullYear(), now.getMonth(), 1));
            endYmd = toYmd(new Date(now.getFullYear(), now.getMonth() + 1, 0));
          }
          render();
        });
      });

      container.querySelectorAll('[data-wr-role]').forEach((chk) => {
        chk.addEventListener('change', () => {
          if (chk.checked) roleFilter.add(chk.dataset.wrRole);
          else roleFilter.delete(chk.dataset.wrRole);
          render();
        });
      });

      container.querySelectorAll('[data-wr-col]').forEach((chk) => {
        chk.addEventListener('change', () => {
          if (chk.checked) selectedCols.add(chk.dataset.wrCol);
          else if (selectedCols.size > 1) selectedCols.delete(chk.dataset.wrCol);
          saveSelectedCols(selectedCols);
          render();
        });
      });

      container.querySelectorAll('[data-wr-sort]').forEach((th) => {
        th.addEventListener('click', () => {
          const k = th.dataset.wrSort;
          if (sortBy === k) sortAsc = !sortAsc;
          else { sortBy = k; sortAsc = true; }
          render();
        });
      });

      container.querySelectorAll('[data-wr-open]').forEach((btn) => {
        btn.addEventListener('click', () => {
          const doc = Store.findNodeAndParent(btn.dataset.wrOpen)?.node;
          if (doc && typeof hooks.openCardProps === 'function') {
            hooks.openCardProps(doc, render);
          } else if (doc && typeof hooks.launchItemDirectly === 'function') {
            hooks.launchItemDirectly(doc);
          }
        });
      });

      container.querySelector('#wr-copy-md')?.addEventListener('click', () => copyMarkdownTable(rows, activeCols));
      container.querySelector('#wr-export-csv')?.addEventListener('click', () => exportCsv(rows, activeCols));
    }

    render();
    return { refresh: render };
  }

  global.BrainWeeklyReport = {
    mountWeeklyReportApp
  };
})(window);
