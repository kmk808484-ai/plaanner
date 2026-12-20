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

  function formatShortDate(ymd) {
    const m = String(ymd || '').match(/^(\d{4})-(\d{2})-(\d{2})$/);
    if (!m) return '';
    return `${Number(m[2])}/${Number(m[3])}`;
  }

  function parseYmdToDayMs(ymd) {
    const m = String(ymd || '').match(/^(\d{4})-(\d{2})-(\d{2})$/);
    if (!m) return null;
    return Date.UTC(Number(m[1]), Number(m[2]) - 1, Number(m[3]));
  }

  function formatDayMsToYmd(ms) {
    const d = new Date(ms);
    return `${d.getUTCFullYear()}-${String(d.getUTCMonth() + 1).padStart(2, '0')}-${String(d.getUTCDate()).padStart(2, '0')}`;
  }

  function addDaysYmd(ymd, deltaDays) {
    const base = parseYmdToDayMs(ymd) ?? parseYmdToDayMs(getTodayYmd());
    return formatDayMsToYmd(base + deltaDays * 86400000);
  }

  function getTodayYmd() {
    const d = new Date();
    return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`;
  }

  function getRoleMeta(role) {
    if (role === 'T') return { code: 'T', label: '할일', cls: 'is-role-t', title: '할일 (T) — 클릭하여 유형 변경' };
    if (role === 'S') return { code: 'S', label: '소스', cls: 'is-role-s', title: '소스 (S) — 클릭하여 유형 변경' };
    if (role === 'R') return { code: 'R', label: '자료', cls: 'is-role-r', title: '자료 (R) — 클릭하여 유형 변경' };
    if (role === 'M') return { code: 'M', label: '마일', cls: 'is-role-m', title: '마일 (M) — 클릭하여 유형 변경' };
    if (role === 'N') return { code: 'N', label: '메모', cls: 'is-role-n', title: '메모 (N) — 클릭하여 유형 변경' };
    if (role === 'L') return { code: 'L', label: '장소', cls: 'is-role-l', title: '장소 (L) — 저장 장소 카드' };
    return { code: 'S', label: '소스', cls: 'is-role-s', title: '소스 (S)' };
  }

  function nextRoleCode(role) {
    if (role === 'T') return 'S';
    if (role === 'S') return 'R';
    if (role === 'R') return 'M';
    if (role === 'M') return 'N';
    if (role === 'N') return 'L';
    return 'T';
  }

  function getResultSubtypeLabel(st) {
    if (st === 'trial_error') return '시행착오';
    if (st === 'mistake') return '실수유형';
    return '산출물';
  }

  function isCardDelayed(doc) {
    if (!doc || doc.completed) return false;
    const todayMs = parseYmdToDayMs(getTodayYmd());
    const endMs = parseYmdToDayMs(doc.endDate);
    if (endMs !== null && endMs < todayMs) return true;
    return false;
  }

  function isCardExtended(doc) {
    if (!doc || !doc.plannedEndDate || !doc.endDate) return false;
    const plannedMs = parseYmdToDayMs(doc.plannedEndDate);
    const endMs = parseYmdToDayMs(doc.endDate);
    return plannedMs !== null && endMs !== null && endMs > plannedMs;
  }

  function createProjectWorkspace(hooks) {
    const Store = global.BrainStore;
    const $ = (id) => document.getElementById(id);

    // State inside Project Detail Workspace
    let detailTab = 'cards'; // 'cards' | 'next-actions' | 'requirements' | 'gantt' | 'risks' | 'templates'
    let cardRoleFilter = 'all'; // 'all' | 'T' | 'S' | 'R' | 'M' | 'trial_error' | 'mistake' | 'open' | 'done'
    let riskLevelFilter = 'all'; // 'all' | 'A' | 'B' | 'C'
    let projNaCtx = 'all';
    let projNaTime = 'all';
    let projNaEnergy = 'all';
    let editingGanttDocId = null;
    let inlineSubParentId = null;
    const collapsedCardIds = new Set();
    const expandedSubProjIds = new Set();
    let openActionMenuDocId = null;
    let showViewOptsMenu = false;

    const VIEW_OPTS_KEY = 'brainOS_proj_card_view_opts_v1';
    let cardViewOpts = (() => {
      const def = { difficulty: true, period: true, tags: true, flags: true, refs: true, reqs: true, citations: true };
      try {
        const raw = localStorage.getItem(VIEW_OPTS_KEY);
        if (raw) return { ...def, ...JSON.parse(raw) };
      } catch (_) {}
      return def;
    })();
    function saveCardViewOpts() {
      try { localStorage.setItem(VIEW_OPTS_KEY, JSON.stringify(cardViewOpts)); } catch (_) {}
    }

    const CARD_SORT_KEY = 'brainOS_proj_card_sort_v1';
    let cardSortMode = (() => {
      try {
        const v = localStorage.getItem(CARD_SORT_KEY);
        if (['smart', 'manual', 'group', 'type', 'period', 'important', 'name'].includes(v)) return v;
      } catch (_) {}
      return 'smart';
    })();
    function saveCardSortMode() {
      try { localStorage.setItem(CARD_SORT_KEY, cardSortMode); } catch (_) {}
    }

    // Requirement Editor Modal state
    let reqEditProjectId = null;
    let reqEditId = null;
    let reqEditOnSave = null;

    // Project Complete & Archive Modal state
    let completeProjId = null;
    let completeProjOnDone = null;
    let completeStagedMap = new Map(); // specId -> File[]

    // Completion Modal state
    let completionTargetDoc = null;
    let completionProjectId = null;
    let completionMode = 'internal'; // 'internal' | 'external'
    let stagedFiles = []; // File[]

    function getPrimaryProjectForDoc(doc) {
      if (!doc) return null;
      const rels = Store.getRelationsForNode(doc.id);
      const proj = (rels.projects || []).find((x) => x.node?.type === 'para-entity')?.node;
      return proj || null;
    }

    function readFileAsBase64(file) {
      return new Promise((resolve, reject) => {
        const reader = new FileReader();
        reader.onload = () => {
          const res = String(reader.result || '');
          const idx = res.indexOf(',');
          resolve(idx >= 0 ? res.slice(idx + 1) : res);
        };
        reader.onerror = () => reject(reader.error || new Error('파일 읽기 실패'));
        reader.readAsDataURL(file);
      });
    }

    function readFileAsText(file) {
      return new Promise((resolve, reject) => {
        const reader = new FileReader();
        reader.onload = () => resolve(String(reader.result || ''));
        reader.onerror = () => reject(reader.error || new Error('텍스트 읽기 실패'));
        reader.readAsText(file, 'utf-8');
      });
    }

    // ---- Sync Project Risks -> Real Markdown File linked to Project ----
    function syncProjectRiskMarkdownDoc(projectEntity) {
      if (!projectEntity) return null;
      Store.normalizeParaEntityFields(projectEntity);
      const mdText = Store.renderRisksToMarkdown(projectEntity);
      const folder = hooks.getOrCreateDailyMemoFolder();
      let doc = projectEntity.riskDocId ? Store.findNodeAndParent(projectEntity.riskDocId)?.node : null;

      if (!doc) {
        const fileName = hooks.getUniqueNameInFolder(folder, `${projectEntity.name} - 리스크 관리`, '.md');
        doc = Store.touchNode({
          id: Store.genId(),
          type: 'doc',
          name: fileName,
          icon: '⚠️',
          tag: '#리스크 #시나리오',
          customTags: ['리스크', '시나리오'],
          cardRole: 'S',
          cardKind: 'note',
          summary: mdText,
          link: ''
        });
        if (!Array.isArray(folder.children)) folder.children = [];
        folder.children.unshift(doc);
        projectEntity.riskDocId = doc.id;
        Store.persistParaEntities();
        Store.addRelation({ sourceId: doc.id, targetId: projectEntity.id, type: 'project', label: '리스크 관리' });
      } else {
        doc.summary = mdText;
        if (!doc.cardRole) doc.cardRole = 'S';
        Store.touchNode(doc);
      }
      Store.persistFS();
      hooks.syncDocAfterSave?.(doc);
      return doc;
    }

    // ---- Task Completion Modal (Internal Multi-Upload vs External Template MD) ----
    function applyTemplateVars(tplText, doc, projectEntity) {
      const today = hooks.getTodayYMD();
      const title = String(doc?.name || '').replace(/\.md$/i, '');
      const projName = projectEntity ? `${Store.getParaCode(projectEntity)} ${projectEntity.name}` : '미지정';
      return String(tplText || '')
        .replace(/\{\{제목\}\}/g, title)
        .replace(/\{\{날짜\}\}/g, today)
        .replace(/\{\{프로젝트\}\}/g, projName);
    }

    function populateCompletionTemplates(projectEntity) {
      const sel = $('tcm-template-select');
      if (!sel) return;
      const globals = Store.getGlobalTemplates();
      const projTpls = Array.isArray(projectEntity?.templates) ? projectEntity.templates : [];
      let html = `<option value="">-- MD 템플릿 선택 (글로벌 / 프로젝트) --</option>`;
      if (projTpls.length > 0) {
        html += `<optgroup label="프로젝트 전용 (${esc(projectEntity.name)})">`;
        projTpls.forEach((t) => {
          html += `<option value="project::${esc(t.id)}">${esc(t.name)}</option>`;
        });
        html += `</optgroup>`;
      }
      if (globals.length > 0) {
        html += `<optgroup label="글로벌 템플릿">`;
        globals.forEach((t) => {
          html += `<option value="global::${esc(t.id)}">${esc(t.name)}</option>`;
        });
        html += `</optgroup>`;
      }
      sel.innerHTML = html;
    }

    function renderStagedFilesList() {
      const wrap = $('tcm-staged-list');
      if (!wrap) return;
      if (stagedFiles.length === 0) {
        wrap.innerHTML = `<div class="sb-tcm-empty">아직 선택된 산출물 파일이 없습니다. 여러 파일을 한 번에 추가할 수 있습니다.</div>`;
        return;
      }
      wrap.innerHTML = stagedFiles.map((f, idx) => {
        const kb = Math.max(1, Math.round((f.size || 0) / 1024));
        return (
          `<div class="sb-tcm-file-row">` +
          `  <span class="sb-tcm-file-name">${svg('doc', 14)} ${esc(f.name)}</span>` +
          `  <span class="sb-tcm-file-size">${kb} KB</span>` +
          `  <button type="button" class="sb-icon-btn-xs" data-rm-file="${idx}" title="제거">✕</button>` +
          `</div>`
        );
      }).join('');
      wrap.querySelectorAll('[data-rm-file]').forEach((btn) => {
        btn.addEventListener('click', () => {
          stagedFiles.splice(Number(btn.dataset.rmFile), 1);
          renderStagedFilesList();
        });
      });
    }

    function switchCompletionMode(mode) {
      completionMode = mode === 'external' ? 'external' : 'internal';
      $('tcm-tab-internal')?.classList.toggle('active', completionMode === 'internal');
      $('tcm-tab-external')?.classList.toggle('active', completionMode === 'external');
      $('tcm-panel-internal')?.classList.toggle('is-hidden', completionMode !== 'internal');
      $('tcm-panel-external')?.classList.toggle('is-hidden', completionMode !== 'external');
    }

    function bindCompletionModalOnce() {
      const modal = $('task-completion-modal');
      if (!modal || modal.dataset.bound === '1') return;
      modal.dataset.bound = '1';

      const close = () => {
        modal.style.display = 'none';
        completionTargetDoc = null;
        stagedFiles = [];
      };
      $('tcm-close-btn')?.addEventListener('click', close);
      $('tcm-cancel-btn')?.addEventListener('click', close);
      modal.addEventListener('click', (e) => { if (e.target === modal) close(); });

      $('tcm-tab-internal')?.addEventListener('click', () => switchCompletionMode('internal'));
      $('tcm-tab-external')?.addEventListener('click', () => switchCompletionMode('external'));

      const fileInp = $('tcm-file-input');
      const dropzone = $('tcm-dropzone');
      $('tcm-pick-files-btn')?.addEventListener('click', () => fileInp?.click());
      fileInp?.addEventListener('change', (e) => {
        const files = Array.from(e.target.files || []);
        files.forEach((f) => stagedFiles.push(f));
        fileInp.value = '';
        renderStagedFilesList();
      });
      dropzone?.addEventListener('dragover', (e) => {
        e.preventDefault();
        dropzone.classList.add('is-dragover');
      });
      dropzone?.addEventListener('dragleave', () => dropzone.classList.remove('is-dragover'));
      dropzone?.addEventListener('drop', (e) => {
        e.preventDefault();
        dropzone.classList.remove('is-dragover');
        const files = Array.from(e.dataTransfer?.files || []);
        files.forEach((f) => stagedFiles.push(f));
        renderStagedFilesList();
      });

      $('tcm-template-select')?.addEventListener('change', (e) => {
        const val = String(e.target.value || '');
        if (!val) return;
        const [scope, tid] = val.split('::');
        const proj = completionProjectId ? Store.findParaEntity(completionProjectId) : getPrimaryProjectForDoc(completionTargetDoc);
        let tpl = null;
        if (scope === 'project' && proj) {
          tpl = (proj.templates || []).find((t) => t.id === tid);
        } else {
          tpl = Store.getGlobalTemplates().find((t) => t.id === tid);
        }
        if (tpl && $('tcm-ext-editor')) {
          $('tcm-ext-editor').value = applyTemplateVars(tpl.content, completionTargetDoc, proj);
          $('tcm-ext-editor').focus();
        }
      });

      $('tcm-save-tpl-btn')?.addEventListener('click', () => {
        const content = String($('tcm-ext-editor')?.value || '').trim();
        if (!content) {
          hooks.showToast('템플릿으로 저장할 마크다운 내용을 먼저 입력해 주세요.');
          return;
        }
        const name = prompt('새 템플릿 이름을 입력하세요:');
        if (!name || !name.trim()) return;
        const proj = completionProjectId ? Store.findParaEntity(completionProjectId) : getPrimaryProjectForDoc(completionTargetDoc);
        const scope = (proj && confirm(`"${proj.name}" 프로젝트 전용 템플릿으로 저장할까요?\n(취소를 누르면 글로벌 템플릿으로 저장됩니다)`))
          ? 'project'
          : 'global';
        if (scope === 'project' && proj) {
          Store.saveProjectTemplate(proj.id, { name: name.trim(), content });
        } else {
          Store.saveGlobalTemplate({ name: name.trim(), content });
        }
        populateCompletionTemplates(proj);
        hooks.showToast(`📝 ${scope === 'project' ? '프로젝트' : '글로벌'} 템플릿 "${name.trim()}" 저장됨`);
      });

      $('tcm-quick-done-btn')?.addEventListener('click', () => {
        if (!completionTargetDoc) return;
        Store.saveStateForUndo();
        completionTargetDoc.completed = true;
        completionTargetDoc.completedAt = Date.now();
        completionTargetDoc.completionMode = 'quick';
        Store.touchNode(completionTargetDoc);
        close();
        hooks.saveAndRender();
        Store.notifyDocCompletionChanged?.(completionTargetDoc);
        hooks.showToast('✅ 할일이 완료 처리되었습니다.');
      });

      $('tcm-confirm-btn')?.addEventListener('click', async () => {
        if (!completionTargetDoc) return;
        const taskDoc = completionTargetDoc;
        const proj = completionProjectId ? Store.findParaEntity(completionProjectId) : getPrimaryProjectForDoc(taskDoc);
        const folder = hooks.getOrCreateDailyMemoFolder();
        if (!Array.isArray(folder.children)) folder.children = [];

        Store.saveStateForUndo();

        if (completionMode === 'internal') {
          const noteText = String($('tcm-int-note')?.value || '').trim();
          if (stagedFiles.length === 0 && !noteText) {
            hooks.showToast('내부처리 산출물 파일을 1개 이상 업로드하거나 처리 메모를 입력해 주세요.');
            return;
          }

          let createdCnt = 0;
          for (const file of stagedFiles) {
            const lower = String(file.name || '').toLowerCase();
            const isText = /\.(md|txt|csv|json|html?|xml|yml|yaml|js|ts|py|css)$/i.test(lower);
            const isXlsx = /\.(xlsx|xls)$/i.test(lower);
            let summary = `내부처리 산출물 파일: **${file.name}** (${Math.max(1, Math.round((file.size || 0) / 1024))} KB)`;
            let uploadedBlobBase64 = '';
            let sheetData = null;

            try {
              if (isText) {
                summary = await readFileAsText(file);
              } else if (isXlsx && global.BrainSpreadsheet?.importXlsxFileToWorkbook) {
                const wb = await global.BrainSpreadsheet.importXlsxFileToWorkbook(file);
                if (wb) {
                  sheetData = wb;
                  summary = global.BrainSpreadsheet.workbookToMarkdownSummary(wb);
                } else {
                  uploadedBlobBase64 = await readFileAsBase64(file);
                }
              } else {
                uploadedBlobBase64 = await readFileAsBase64(file);
              }
            } catch (_) {
              try { uploadedBlobBase64 = await readFileAsBase64(file); } catch (__) {}
            }

            const dot = file.name.lastIndexOf('.');
            const base = dot > 0 ? file.name.slice(0, dot) : file.name;
            const ext = dot > 0 ? file.name.slice(dot) : '';
            const uniqueName = hooks.getUniqueNameInFolder(folder, base, ext);

            const delivDoc = Store.touchNode({
              id: Store.genId(),
              type: 'doc',
              name: uniqueName,
              icon: isXlsx ? '📊' : (isText ? '📄' : '📎'),
              tag: '#산출물 #내부처리',
              customTags: ['산출물', '내부처리'],
              cardRole: 'R',
              cardKind: 'deliverable',
              parentCardId: taskDoc.id,
              summary,
              link: '',
              sheetData: sheetData || undefined,
              uploadedBlobBase64: uploadedBlobBase64 || undefined,
              uploadedMime: file.type || 'application/octet-stream',
              uploadedSize: file.size || 0
            });
            folder.children.unshift(delivDoc);
            Store.linkSubCard(taskDoc, delivDoc, { inheritPara: true });
            if (proj) {
              Store.addRelation({ sourceId: delivDoc.id, targetId: proj.id, type: 'project', label: '산출물' });
            }
            hooks.syncDocAfterSave?.(delivDoc);
            createdCnt++;
          }

          if (noteText) {
            const cleanTaskTitle = String(taskDoc.name || '할일').replace(/\.md$/i, '');
            const noteFileName = hooks.getUniqueNameInFolder(folder, `${cleanTaskTitle} - 내부처리 기록`, '.md');
            const noteDoc = Store.touchNode({
              id: Store.genId(),
              type: 'doc',
              name: noteFileName,
              icon: '📋',
              tag: '#산출물 #내부처리',
              customTags: ['산출물', '내부처리'],
              cardRole: 'R',
              cardKind: 'deliverable',
              parentCardId: taskDoc.id,
              summary: `# ${cleanTaskTitle} — 내부처리 기록\n\n${noteText}`,
              link: ''
            });
            folder.children.unshift(noteDoc);
            Store.linkSubCard(taskDoc, noteDoc, { inheritPara: true });
            if (proj) {
              Store.addRelation({ sourceId: noteDoc.id, targetId: proj.id, type: 'project', label: '산출물' });
            }
            hooks.syncDocAfterSave?.(noteDoc);
            createdCnt++;
          }

          taskDoc.completed = true;
          taskDoc.completedAt = Date.now();
          taskDoc.completionMode = 'internal';
          collapsedCardIds.delete(taskDoc.id);
          Store.touchNode(taskDoc);
          close();
          hooks.saveAndRender();
          Store.notifyDocCompletionChanged?.(taskDoc);
          hooks.showToast(`📦 내부처리 완료! 산출물 ${createdCnt}건이 하위로 연결되었습니다.`);
          return;
        }

        // External processing (Large MD Template Editor)
        const extBody = String($('tcm-ext-editor')?.value || '').trim();
        if (!extBody) {
          hooks.showToast('외부처리 결과 마크다운 내용을 입력해 주세요.');
          $('tcm-ext-editor')?.focus();
          return;
        }
        const cleanTaskTitle = String(taskDoc.name || '할일').replace(/\.md$/i, '');
        const extTitle = String($('tcm-ext-title')?.value || '').trim() || `${cleanTaskTitle} - 외부처리 결과`;
        const fileName = hooks.getUniqueNameInFolder(folder, extTitle, '.md');
        const extDoc = Store.touchNode({
          id: Store.genId(),
          type: 'doc',
          name: fileName,
          icon: '📝',
          tag: '#산출물 #외부처리',
          customTags: ['산출물', '외부처리'],
          cardRole: 'R',
          cardKind: 'deliverable',
          parentCardId: taskDoc.id,
          summary: extBody,
          link: ''
        });
        folder.children.unshift(extDoc);
        Store.linkSubCard(taskDoc, extDoc, { inheritPara: true });
        if (proj) {
          Store.addRelation({ sourceId: extDoc.id, targetId: proj.id, type: 'project', label: '외부처리 결과' });
        }
        hooks.syncDocAfterSave?.(extDoc);

        taskDoc.completed = true;
        taskDoc.completedAt = Date.now();
        taskDoc.completionMode = 'external';
        collapsedCardIds.delete(taskDoc.id);
        Store.touchNode(taskDoc);
        close();
        hooks.saveAndRender();
        Store.notifyDocCompletionChanged?.(taskDoc);
        hooks.showToast(`📝 외부처리 완료! 결과 문서("${fileName}")가 하위로 연결되었습니다.`);
      });
    }

    function openTaskCompletionModal(doc, projectId = null) {
      if (!doc) return;
      Store.saveStateForUndo();
      doc.completed = true;
      doc.completedAt = Date.now();
      Store.touchNode(doc);
      Store.persistFS();
      const pid = projectId || getPrimaryProjectForDoc(doc)?.id || null;
      if (pid) Store.recalcProjectProgress?.(pid);
      hooks.saveAndRender();
      Store.notifyDocCompletionChanged?.(doc);
      if (typeof hooks.onDashboardChanged === 'function') hooks.onDashboardChanged();
      const cleanName = String(doc.name || '').replace(/\.md$/i, '');
      hooks.showToast(`✅ "${cleanName}" 완료 처리되었습니다.`);
    }

    // ---- Helper: Create Card / Event inside Project (or as Sub-Card) ----
    function createProjectCard(projectEntity, {
      title = '',
      role = 'T',
      tagsRaw = '',
      startDate = '',
      endDate = '',
      startTime = '',
      endTime = '',
      isTodayCore = false,
      isUrgent = false,
      difficulty = 'medium',
      parentDoc = null,
      taskKind = 'general',
      lifeGoalId = ''
    }) {
      const rawTitle = String(title || '').trim();
      if (!rawTitle) return null;
      const bangLocRe = /!\[([^\]]+)\](?!\()/;
      const bangLocMatch = rawTitle.match(bangLocRe);
      const rawParsedLoc = bangLocMatch && bangLocMatch[1].trim() ? bangLocMatch[1].trim() : '';
      const resolvedLoc = rawParsedLoc && Store.resolveSavedLocation ? Store.resolveSavedLocation(rawParsedLoc) : null;
      const parsedLocation = resolvedLoc?.matched ? resolvedLoc.address : rawParsedLoc;
      const strippedTitle = rawParsedLoc
        ? rawTitle.replace(bangLocRe, '').replace(/\s{2,}/g, ' ').trim()
        : rawTitle;
      const cleanTitle = strippedTitle || rawParsedLoc || rawTitle;
      Store.saveStateForUndo();
      const folder = hooks.getOrCreateDailyMemoFolder();
      if (!Array.isArray(folder.children)) folder.children = [];
      const fileName = hooks.getUniqueNameInFolder(folder, cleanTitle, '.md');
      const parsedTags = String(tagsRaw || '')
        .split(/[,\s]+/)
        .map((t) => t.trim().replace(/^#+/, ''))
        .filter(Boolean);
      const roleVal = ['T', 'N', 'S', 'R', 'M', 'L'].includes(role) ? role : 'T';
      const defWin = Store.getDefaultTaskTimeWindow ? Store.getDefaultTaskTimeWindow() : null;
      const finalStartDate = String(startDate || '').trim() || (roleVal === 'T' && defWin ? defWin.startDate : '');
      const finalEndDate = String(endDate || '').trim() || finalStartDate;
      const finalStartTime = String(startTime || '').trim() || (roleVal === 'T' && !startDate && !endDate && defWin ? defWin.startTime : '');
      const finalEndTime = String(endTime || '').trim() || (roleVal === 'T' && !startDate && !endDate && defWin ? defWin.endTime : '');
      const kindVal = roleVal === 'M'
        ? 'milestone'
        : (roleVal === 'L' ? 'location' : (roleVal === 'N' ? 'memo' : (roleVal === 'R' ? 'deliverable' : (finalStartDate || finalEndDate ? 'event' : (roleVal === 'T' ? 'task' : 'note')))));
      const cleanTaskKind = String(taskKind || 'general').trim() || 'general';
      const defaultSummary = (roleVal === 'T' && Store.renderTaskTypeTemplate)
        ? Store.renderTaskTypeTemplate(cleanTaskKind, {
          title: cleanTitle,
          projectName: projectEntity?.name || String(parentDoc?.name || '').replace(/\.md$/i, '') || '미지정'
        })
        : `# ${cleanTitle}\n\n`;

      const wantCore = Boolean(isTodayCore);
      let finalCore = false;
      if (wantCore) {
        if (Store.getActiveTodayCoreDocs && Store.getActiveTodayCoreDocs().length >= 3) {
          hooks.showToast('오늘의 핵심은 최대 3개까지만 등록할 수 있습니다. (일반 카드로 추가됨)');
        } else {
          finalCore = true;
        }
      }

      const doc = Store.touchNode({
        id: Store.genId(),
        type: 'doc',
        name: fileName,
        icon: roleVal === 'L' ? '📍' : (roleVal === 'M' ? '◆' : (roleVal === 'T' ? '☑️' : (roleVal === 'N' ? '📝' : '📄'))),
        tag: parsedTags.map((t) => `#${t}`).join(' ') || (roleVal === 'L' ? '#장소' : (roleVal === 'M' ? '#마일스톤' : (roleVal === 'T' ? '#할일' : (roleVal === 'N' ? '#메모' : '#자료')))),
        customTags: parsedTags,
        cardRole: roleVal,
        cardKind: kindVal,
        taskKind: roleVal === 'T' ? cleanTaskKind : undefined,
        lifeGoalId: String(lifeGoalId || '').trim(),
        difficulty: roleVal === 'T' ? (['easy', 'medium', 'hard'].includes(difficulty) ? difficulty : 'medium') : undefined,
        extractStage: roleVal === 'S' ? 1 : undefined,
        isTodayCore: finalCore,
        coreOrder: finalCore ? Date.now() : 0,
        isUrgent: Boolean(isUrgent),
        isProjectNotice: false,
        completed: false,
        startDate: finalStartDate,
        endDate: finalEndDate,
        plannedEndDate: finalEndDate,
        startTime: finalStartTime,
        endTime: finalEndTime,
        coreTime: finalStartTime,
        location: parsedLocation,
        parentCardId: parentDoc ? parentDoc.id : '',
        summary: (defaultSummary || `# ${cleanTitle}\n\n`) + (parsedLocation ? `\n- 장소: ${parsedLocation}\n` : ''),
        link: ''
      });
      folder.children.unshift(doc);
      if (projectEntity) {
        Store.addRelation({ sourceId: doc.id, targetId: projectEntity.id, type: 'project' });
        Store.logChange({
          category: 'task',
          projectName: projectEntity.name,
          message: `[${Store.getParaCode(projectEntity)}] ${getRoleMeta(roleVal).label} "${cleanTitle}" 추가`
        });
      }
      if (parentDoc) {
        Store.linkSubCard(parentDoc, doc, { inheritPara: true });
        collapsedCardIds.delete(parentDoc.id);
      }
      hooks.syncDocAfterSave?.(doc);
      hooks.saveAndRender();
      return doc;
    }

    // ---- Project Detail Workspace Main Renderer ----
    function renderProjectDetailView(canvas, projectId, { onBack, onOpenProjectModal, onOpenTaskDetail }) {
      const proj = Store.findParaEntity(projectId);
      if (!proj) {
        onBack?.();
        return;
      }
      Store.normalizeParaEntityFields(proj);
      Store.syncOverdueTasksToWaiting();
      const code = Store.getParaCode(proj);
      const lv = Store.getProjectLevel(proj.id);
      const parentProj = proj.parentProjectId ? Store.findParaEntity(proj.parentProjectId) : null;
      const lifeGoal = Store.getLifeGoalById(proj.lifeGoalId);
      const linkedDocs = Store.getProjectLinkedDocs(proj.id, hooks.isItemVisible);
      const totalTasks = linkedDocs.filter((d) => Store.getCardRole(d) === 'T').length;
      const doneTasks = linkedDocs.filter((d) => Store.getCardRole(d) === 'T' && d.completed).length;
      const datedCount = linkedDocs.filter((d) => (d.startDate && d.endDate) || (Store.getCardRole(d) === 'M' && (d.endDate || d.startDate))).length;
      const naCount = Store.getProjectNextActionEntries(proj.id, hooks.isItemVisible).length;
      const missedTasks = Store.getProjectOverdueMissedTasks(proj.id, hooks.isItemVisible);
      const reqCount = (proj.requirements || []).filter((r) => r.verdict !== 'drop').length;
      const isHold = proj.status === 'hold';
      if (detailTab === 'risks') detailTab = 'cards';

      canvas.innerHTML = `
        <header class="sb-pd-header${missedTasks.length > 0 ? ' is-overdue-proj' : ''}">
          <div class="sb-pd-header-left">
            <div class="sb-flex-gap-xs">
              <button type="button" class="sb-btn-subtle" id="sb-pd-back-btn" title="${parentProj ? `한 단계 상위(${esc(parentProj.name)})로 이동` : '상위 목록으로 이동'}">← 상위로</button>
              <span class="sb-lv-badge">L${lv}</span>
              ${lifeGoal ? `<span class="sb-goal-chip" style="--gcol:${esc(lifeGoal.color || '#4f46e5')}">🎯 ${esc(lifeGoal.title)}</span>` : ''}
            </div>
            <div class="sb-pd-title-row">
              <span class="sb-code-pill">${esc(code)}</span>
              <h1 class="sb-page-title">${esc(proj.name)}</h1>
              <span class="sb-status-pill ${isHold ? 'is-hold' : 'is-active'}">${proj.archived ? '보관됨' : (isHold ? '대기' : '진행')}</span>
              ${proj.dueDate ? `<span class="sb-dday-pill">마감 ${esc(proj.dueDate)}</span>` : ''}
              ${missedTasks.length > 0 ? `<span class="sb-overdue-badge">⚠️ 수행일 누락 ${missedTasks.length}건 → 대기 이동됨</span>` : ''}
            </div>
            <p class="sb-page-sub">
              ${esc(proj.summary || '하위 할일 · 업무 프로세스 · 다음행동 · 요구사항 · 간트차트 · 템플릿을 한 곳에서 관리합니다.')}
            </p>
          </div>
          <div class="sb-pd-header-actions">
            <button type="button" class="sb-btn-subtle" id="sb-pd-breakdown-btn" style="color:#6366f1; font-weight:700;" title="AI비서와 함께 이 할일을 시간 단위 하위 할일·체크박스로 쪼개기">🧩 AI 업무 쪼개기</button>
            <button type="button" class="sb-btn-subtle" id="sb-pd-qr-btn" title="이 항목과 하위 할일을 자료구조 DB CSV로 내보내기">📄 CSV 내보내기</button>
            <button type="button" class="sb-btn-subtle" id="sb-pd-edit-btn">속성 편집</button>
            ${!proj.archived ? `<button type="button" class="sb-btn-primary-sm" id="sb-pd-archive-btn">완료 검증 · 보관</button>` : ''}
          </div>
        </header>

        <div class="sb-pd-summary-strip">
          <div class="sb-pd-mini-stat"><span>전체 항목</span><strong>${linkedDocs.length}</strong></div>
          <div class="sb-pd-mini-stat"><span>다음 행동</span><strong>${naCount}건</strong></div>
          <div class="sb-pd-mini-stat"><span>할일 완료</span><strong>${doneTasks} / ${totalTasks}</strong></div>
          <div class="sb-pd-mini-stat ${missedTasks.length > 0 ? 'is-danger' : ''}"><span>수행일 누락</span><strong>${missedTasks.length}건</strong></div>
          <div class="sb-pd-mini-stat sb-pd-prog-stat">
            <span>진행도 ${proj.progress}%</span>
            <div class="sb-prog-track"><div class="sb-prog-fill" style="width:${proj.progress}%"></div></div>
          </div>
        </div>

        <section class="sb-card sb-pd-main-card">
          <div class="sb-subtabs" id="sb-pd-tabs">
            <button type="button" class="sb-subtab${detailTab === 'cards' ? ' active' : ''}" data-pd-tab="cards">구성 · 할일 트리 (${linkedDocs.length})</button>
            <button type="button" class="sb-subtab${detailTab === 'process' ? ' active' : ''}" data-pd-tab="process">🔀 업무 프로세스</button>
            <button type="button" class="sb-subtab${detailTab === 'next-actions' ? ' active' : ''}" data-pd-tab="next-actions">다음 행동 (${naCount})</button>
            <button type="button" class="sb-subtab${detailTab === 'requirements' ? ' active' : ''}" data-pd-tab="requirements">요구사항 · 산출물 (${reqCount})</button>
            <button type="button" class="sb-subtab${detailTab === 'gantt' ? ' active' : ''}" data-pd-tab="gantt">간트차트 (${datedCount})</button>
            <button type="button" class="sb-subtab${detailTab === 'templates' ? ' active' : ''}" data-pd-tab="templates">템플릿 · 종류</button>
          </div>
          <div id="sb-pd-tab-body"></div>
        </section>
      `;

      const rerender = () => renderProjectDetailView(canvas, projectId, { onBack, onOpenProjectModal, onOpenTaskDetail });
      $('sb-pd-back-btn')?.addEventListener('click', () => {
        if (parentProj) {
          if (global.BrainParaDashboard?.openProjectDetail) {
            global.BrainParaDashboard.openProjectDetail(parentProj.id, 'cards');
          } else {
            renderProjectDetailView(canvas, parentProj.id, { onBack, onOpenProjectModal, onOpenTaskDetail });
          }
        } else {
          onBack?.();
        }
      });
      $('sb-pd-breakdown-btn')?.addEventListener('click', () => {
        if (global.BrainManagerAI?.openTaskBreakdown) {
          global.BrainManagerAI.openTaskBreakdown({ projectId: proj.id, onDone: rerender });
        } else {
          hooks.showToast('⚠️ AI비서 모듈을 불러오지 못했습니다.');
        }
      });
      $('sb-pd-qr-btn')?.addEventListener('click', () => {
        if (!global.BrainQrSync) { hooks.showToast('CSV 내보내기 모듈을 불러오지 못했습니다.'); return; }
        const pkg = global.BrainQrSync.buildParaEntityCsv(proj.id);
        if (pkg) global.BrainQrSync.openQrExportModal(pkg, hooks);
      });
      $('sb-pd-edit-btn')?.addEventListener('click', () => onOpenProjectModal?.(proj));
      $('sb-pd-archive-btn')?.addEventListener('click', () => {
        openProjectCompleteModal(proj, () => onBack?.());
      });

      canvas.querySelectorAll('[data-pd-tab]').forEach((btn) => {
        btn.addEventListener('click', () => {
          detailTab = btn.dataset.pdTab || 'cards';
          rerender();
        });
      });

      const body = $('sb-pd-tab-body');
      if (detailTab === 'cards') {
        renderProjectCardsTab(body, proj, linkedDocs, rerender, { canvas, onBack, onOpenProjectModal, onOpenTaskDetail });
      } else if (detailTab === 'process') {
        renderProjectProcessTab(body, proj, linkedDocs, rerender, { onBack, onOpenProjectModal, canvas });
      } else if (detailTab === 'next-actions') {
        renderProjectNextActionsTab(body, proj, linkedDocs, rerender);
      } else if (detailTab === 'requirements') {
        renderProjectRequirementsTab(body, proj, rerender);
      } else if (detailTab === 'gantt') {
        renderProjectGanttTab(body, proj, linkedDocs, rerender);
      } else {
        renderProjectTemplatesTab(body, proj, rerender);
      }
    }

    // ---- Tab: 2D Project Business Process (Parent / Prev / Current / Next Project + Ordered Task Procedure Chain) ----
    let pwProcPickerSlot = null; // null | 'parent' | 'prev' | 'next'
    function renderProjectProcessTab(container, proj, linkedDocs, rerender, ctx = {}) {
      if (!container || !proj) return;
      const allProjs = Store.getParaEntities('project', { onlyActive: false }).filter((p) => p.id !== proj.id && !p.isTemplate);
      const parentProj = proj.parentProjectId ? Store.findParaEntity(proj.parentProjectId) : null;
      const prevProj = proj.prevProjectId ? Store.findParaEntity(proj.prevProjectId) : null;
      const nextProj = proj.nextProjectId ? Store.findParaEntity(proj.nextProjectId) : null;

      // Order project's T/M task cards along prevStepId -> nextStepId chain
      const taskDocs = linkedDocs.filter((d) => ['T', 'M'].includes(Store.getCardRole(d)));
      const byId = new Map(taskDocs.map((d) => [d.id, d]));
      const heads = taskDocs.filter((d) => !d.prevStepId || !byId.has(d.prevStepId));
      const orderedTasks = [];
      const seen = new Set();
      const walkChain = (cur) => {
        let ptr = cur;
        while (ptr && !seen.has(ptr.id)) {
          seen.add(ptr.id);
          orderedTasks.push(ptr);
          ptr = ptr.nextStepId ? byId.get(ptr.nextStepId) : null;
        }
      };
      heads.forEach(walkChain);
      taskDocs.forEach((d) => { if (!seen.has(d.id)) walkChain(d); });

      const getNa = (d) => {
        const acts = Array.isArray(d?.nextActions) ? d.nextActions : [];
        const open = acts.find((a) => a && !a.done && String(a.text || '').trim());
        return open ? String(open.text).trim() : '';
      };
      const trunc = (s, n = 14) => { const t = String(s || '').trim(); return t.length > n ? `${t.slice(0, n - 1)}…` : t; };

      // Build 2D Project Process SVG
      const W = 620, H = 266, cx = 310;
      const uid = `pwp_${Math.random().toString(36).slice(2, 7)}`;
      const topBox = { x: 212, y: 10, w: 196, h: 42 };
      const leftBox = { x: 14, y: 95, w: 160, h: 52 };
      const midBox = { x: 216, y: 90, w: 188, h: 62 };
      const rightBox = { x: 446, y: 95, w: 160, h: 52 };

      // 완료되지 않은 단계가 왼쪽에서 제일 먼저 보이고, 완료된 단계는 오른쪽으로 정렬되어 밀려남
      const activeOrdered = [
        ...orderedTasks.filter((t) => !t.completed),
        ...orderedTasks.filter((t) => t.completed)
      ];
      const shownSteps = activeOrdered.slice(0, 4);
      const totalBottom = shownSteps.length + 1;
      const slotW = totalBottom >= 5 ? 108 : (totalBottom === 4 ? 128 : 142);
      const slotGap = totalBottom >= 5 ? 12 : 18;
      const rowW = totalBottom * slotW + Math.max(0, totalBottom - 1) * slotGap;
      const rowX = Math.max(12, Math.round((W - rowW) / 2));
      const subY = 198, subH = 52, busY = 175;

      const svgParts = [`
        <defs>
          <marker id="${uid}_a" viewBox="0 0 10 10" refX="8" refY="5" markerWidth="6" markerHeight="6" orient="auto-start-reverse"><path d="M0 1.2L9 5L0 8.8z" fill="#38bdf8"/></marker>
          <marker id="${uid}_p" viewBox="0 0 10 10" refX="8" refY="5" markerWidth="6" markerHeight="6" orient="auto-start-reverse"><path d="M0 1.2L9 5L0 8.8z" fill="#818cf8"/></marker>
          <marker id="${uid}_s" viewBox="0 0 10 10" refX="8" refY="5" markerWidth="5.5" markerHeight="5.5" orient="auto-start-reverse"><path d="M0 1.2L9 5L0 8.8z" fill="#10b981"/></marker>
          <linearGradient id="${uid}_g" x1="0" y1="0" x2="1" y2="1"><stop offset="0%" stop-color="#4f46e5"/><stop offset="100%" stop-color="#0284c7"/></linearGradient>
        </defs>
        <text x="16" y="84" class="wf2d-axis-lbl">◀ 이전 프로젝트</text>
        <text x="604" y="84" text-anchor="end" class="wf2d-axis-lbl">다음 프로젝트 ▶</text>
        <text x="16" y="188" class="wf2d-axis-lbl">▼ 프로젝트 내부 업무 절차 (${orderedTasks.length}단계)</text>
        <line x1="${cx}" y1="${topBox.y + topBox.h}" x2="${cx}" y2="${midBox.y - 3}" stroke="#818cf8" stroke-width="1.8" marker-end="url(#${uid}_p)" />
        <line x1="${leftBox.x + leftBox.w}" y1="121" x2="${midBox.x - 3}" y2="121" stroke="${prevProj ? '#38bdf8' : 'rgba(148,163,184,0.45)'}" stroke-width="1.8" ${prevProj ? '' : 'stroke-dasharray="4 3"'} marker-end="url(#${uid}_a)" />
        <line x1="${midBox.x + midBox.w}" y1="121" x2="${rightBox.x - 3}" y2="121" stroke="${nextProj ? '#38bdf8' : 'rgba(148,163,184,0.45)'}" stroke-width="1.8" ${nextProj ? '' : 'stroke-dasharray="4 3"'} marker-end="url(#${uid}_a)" />
        <line x1="${cx}" y1="${midBox.y + midBox.h}" x2="${cx}" y2="${busY}" stroke="#10b981" stroke-width="1.6" />
      `];

      const subCenters = Array.from({ length: totalBottom }, (_, i) => rowX + i * (slotW + slotGap) + slotW / 2);
      if (subCenters.length > 1) svgParts.push(`<line x1="${subCenters[0]}" y1="${busY}" x2="${subCenters[subCenters.length - 1]}" y2="${busY}" stroke="#10b981" stroke-width="1.4" opacity="0.65" />`);
      subCenters.forEach((sx, i) => {
        const isAdd = i >= shownSteps.length;
        svgParts.push(`<line x1="${sx}" y1="${busY}" x2="${sx}" y2="${subY - 3}" stroke="${isAdd ? 'rgba(148,163,184,0.45)' : '#10b981'}" stroke-width="1.4" ${isAdd ? 'stroke-dasharray="3 3"' : ''} marker-end="url(#${uid}_s)" />`);
      });
      // 하위 단계는 기본 병렬(연결선 없음)이며, 실제로 nextStepId/prevStepId가 연결된 경우에만 화살표(→) 표시
      for (let i = 0; i < shownSteps.length - 1; i++) {
        const curSt = shownSteps[i];
        const nextSt = shownSteps[i + 1];
        const isSerialLinked = (curSt?.nextStepId && curSt.nextStepId === nextSt?.id)
          || (nextSt?.prevStepId && nextSt.prevStepId === curSt?.id);
        if (isSerialLinked && nextSt?.stepFlowMode !== 'parallel') {
          const x1 = rowX + i * (slotW + slotGap) + slotW;
          const x2 = rowX + (i + 1) * (slotW + slotGap) - 3;
          const my = subY + subH / 2;
          svgParts.push(`<line x1="${x1}" y1="${my}" x2="${x2}" y2="${my}" stroke="#10b981" stroke-width="1.5" marker-end="url(#${uid}_s)" />`);
        }
      }

      // Top: Parent Project
      if (parentProj) {
        svgParts.push(`
          <g class="wf2d-node is-parent is-clickable" data-pwp-open-proj="${esc(parentProj.id)}">
            <rect x="${topBox.x}" y="${topBox.y}" width="${topBox.w}" height="${topBox.h}" rx="9" class="wf2d-rect-parent" />
            <text x="${cx}" y="${topBox.y + 16}" text-anchor="middle" class="wf2d-kicker">⬆️ 상위 프로젝트</text>
            <text x="${cx}" y="${topBox.y + 33}" text-anchor="middle" class="wf2d-label">${esc(trunc(parentProj.name, 18))}</text>
          </g>
          <g class="wf2d-mini-act is-del" data-pwp-clear="parent" title="상위 프로젝트 해제"><circle cx="${topBox.x + topBox.w - 4}" cy="${topBox.y + 4}" r="9" class="wf2d-act-bg"/><text x="${topBox.x + topBox.w - 4}" y="${topBox.y + 7.5}" text-anchor="middle" class="wf2d-act-txt">✕</text></g>
        `);
      } else {
        svgParts.push(`<g class="wf2d-node is-empty is-clickable" data-pwp-pick="parent"><rect x="${topBox.x}" y="${topBox.y}" width="${topBox.w}" height="${topBox.h}" rx="9" class="wf2d-rect-empty"/><text x="${cx}" y="${topBox.y + 25}" text-anchor="middle" class="wf2d-empty-txt">＋ 상위 프로젝트 지정</text></g>`);
      }

      // Left: Prev Project
      if (prevProj) {
        svgParts.push(`
          <g class="wf2d-node is-step is-clickable" data-pwp-open-proj="${esc(prevProj.id)}">
            <rect x="${leftBox.x}" y="${leftBox.y}" width="${leftBox.w}" height="${leftBox.h}" rx="9" class="wf2d-rect-step" />
            <text x="${leftBox.x + leftBox.w / 2}" y="${leftBox.y + 19}" text-anchor="middle" class="wf2d-kicker">◀ 이전 프로젝트</text>
            <text x="${leftBox.x + leftBox.w / 2}" y="${leftBox.y + 38}" text-anchor="middle" class="wf2d-label">${esc(trunc(prevProj.name, 14))}</text>
          </g>
          <g class="wf2d-mini-act is-del" data-pwp-clear="prev" title="이전 프로젝트 해제"><circle cx="${leftBox.x + leftBox.w - 4}" cy="${leftBox.y + 4}" r="9" class="wf2d-act-bg"/><text x="${leftBox.x + leftBox.w - 4}" y="${leftBox.y + 7.5}" text-anchor="middle" class="wf2d-act-txt">✕</text></g>
        `);
      } else {
        svgParts.push(`<g class="wf2d-node is-empty is-clickable" data-pwp-pick="prev"><rect x="${leftBox.x}" y="${leftBox.y}" width="${leftBox.w}" height="${leftBox.h}" rx="9" class="wf2d-rect-empty"/><text x="${leftBox.x + leftBox.w / 2}" y="${leftBox.y + 30}" text-anchor="middle" class="wf2d-empty-txt">＋ 이전 프로젝트 지정</text></g>`);
      }

      // Center: Current Project
      svgParts.push(`
        <g class="wf2d-node is-current">
          <rect x="${midBox.x}" y="${midBox.y}" width="${midBox.w}" height="${midBox.h}" rx="11" fill="url(#${uid}_g)" stroke="#c7d2fe" stroke-width="2" />
          <text x="${cx}" y="${midBox.y + 23}" text-anchor="middle" fill="#e0e7ff" font-size="10" font-weight="700">🚀 ${esc(Store.getParaCode(proj))} · 진행 ${Number(proj.progress || 0)}%</text>
          <text x="${cx}" y="${midBox.y + 44}" text-anchor="middle" fill="#ffffff" font-size="12.5" font-weight="700">${esc(trunc(proj.name, 15))}</text>
        </g>
      `);

      // Right: Next Project
      if (nextProj) {
        svgParts.push(`
          <g class="wf2d-node is-step is-clickable" data-pwp-open-proj="${esc(nextProj.id)}">
            <rect x="${rightBox.x}" y="${rightBox.y}" width="${rightBox.w}" height="${rightBox.h}" rx="9" class="wf2d-rect-step" />
            <text x="${rightBox.x + rightBox.w / 2}" y="${rightBox.y + 19}" text-anchor="middle" class="wf2d-kicker">다음 프로젝트 ▶</text>
            <text x="${rightBox.x + rightBox.w / 2}" y="${rightBox.y + 38}" text-anchor="middle" class="wf2d-label">${esc(trunc(nextProj.name, 14))}</text>
          </g>
          <g class="wf2d-mini-act is-del" data-pwp-clear="next" title="다음 프로젝트 해제"><circle cx="${rightBox.x + rightBox.w - 4}" cy="${rightBox.y + 4}" r="9" class="wf2d-act-bg"/><text x="${rightBox.x + rightBox.w - 4}" y="${rightBox.y + 7.5}" text-anchor="middle" class="wf2d-act-txt">✕</text></g>
        `);
      } else {
        svgParts.push(`<g class="wf2d-node is-empty is-clickable" data-pwp-pick="next"><rect x="${rightBox.x}" y="${rightBox.y}" width="${rightBox.w}" height="${rightBox.h}" rx="9" class="wf2d-rect-empty"/><text x="${rightBox.x + rightBox.w / 2}" y="${rightBox.y + 30}" text-anchor="middle" class="wf2d-empty-txt">＋ 다음 프로젝트 지정</text></g>`);
      }

      // Bottom: Ordered Task Procedure Steps
      shownSteps.forEach((st, idx) => {
        const sx = rowX + idx * (slotW + slotGap);
        const sName = String(st.name || '').replace(/\.md$/i, '');
        const sNa = getNa(st);
        const sMain = sNa ? `▶ ${sNa}` : sName;
        const sSub = sNa ? sName : `[${idx + 1}] ${Store.getCardRole(st)}`;
        svgParts.push(`
          <g class="wf2d-node is-sub${st.completed ? ' is-done' : ''} is-clickable" data-pwp-open-doc="${esc(st.id)}">
            <rect x="${sx}" y="${subY}" width="${slotW}" height="${subH}" rx="8" class="wf2d-rect-sub" />
            <text x="${sx + slotW / 2}" y="${subY + 22}" text-anchor="middle" class="wf2d-label">${esc(trunc(sMain, slotW < 115 ? 9 : 11))}</text>
            <text x="${sx + slotW / 2}" y="${subY + 40}" text-anchor="middle" class="wf2d-sub-outcome">${esc(trunc(sSub, slotW < 115 ? 11 : 13))}</text>
            <title>[${idx + 1}] 다음행동: ${esc(sNa || '미지정')} / 결과: ${esc(sName)} (클릭하여 속성 열기)</title>
          </g>
        `);
      });

      const addX = rowX + shownSteps.length * (slotW + slotGap);
      svgParts.push(`
        <g class="wf2d-node is-empty is-clickable" data-pwp-focus-add="1">
          <rect x="${addX}" y="${subY}" width="${slotW}" height="${subH}" rx="8" class="wf2d-rect-empty" />
          <text x="${addX + slotW / 2}" y="${subY + 24}" text-anchor="middle" class="wf2d-empty-txt">＋ 절차 추가</text>
          <text x="${addX + slotW / 2}" y="${subY + 40}" text-anchor="middle" class="wf2d-empty-sub">${orderedTasks.length > 4 ? `(외 +${orderedTasks.length - 4}단계)` : '새 단계 연결'}</text>
        </g>
      `);

      const slotTitles = { parent: '⬆️ 상위 프로젝트 지정', prev: '◀ 이전 프로젝트 지정 (양방향)', next: '▶ 다음 프로젝트 지정 (양방향)' };

      container.innerHTML = `
        <div class="sb-pw-process-wrap" style="display:flex; flex-direction:column; gap:12px;">
          <div class="sb-cpm-field">
            <label style="font-weight:700; font-size:0.82rem;">🎯 프로젝트 업무 목적 · 최종 결과</label>
            <div style="display:flex; gap:6px; margin-top:4px;">
              <textarea id="pw-proc-purpose" class="edit-input" rows="2" style="flex:1;" placeholder="이 프로젝트의 핵심 목적과 최종 산출 결과를 서술하세요...">${esc(proj.processPurpose || proj.summary || '')}</textarea>
              <button type="button" class="sb-btn-primary-sm" id="pw-proc-save-purpose">저장</button>
            </div>
          </div>

          <div class="sb-wf2d-canvas">
            <svg class="wf2d-svg" viewBox="0 0 ${W} ${H}" xmlns="http://www.w3.org/2000/svg">${svgParts.join('')}</svg>
          </div>

          ${pwProcPickerSlot ? `
            <div class="sb-wf2d-picker">
              <div class="sb-wf2d-picker-head">
                <strong>${slotTitles[pwProcPickerSlot] || '프로젝트 지정'}</strong>
                <div style="display:flex; gap:5px;">
                  ${(pwProcPickerSlot === 'parent' && parentProj) || (pwProcPickerSlot === 'prev' && prevProj) || (pwProcPickerSlot === 'next' && nextProj)
                    ? `<button type="button" class="sb-btn-soft-sm" style="color:#dc2626;" data-pwp-clear="${esc(pwProcPickerSlot)}">✕ 지정 취소</button>` : ''}
                  <button type="button" class="sb-icon-btn-xs" id="pw-proc-picker-close">✕</button>
                </div>
              </div>
              ${pwProcPickerSlot === 'next' ? `
                <div style="display:flex; gap:6px; margin-bottom:6px;">
                  <input type="text" id="pw-proc-new-next-proj" class="edit-input input-sm" style="flex:1;" placeholder="새 다음 프로젝트(동급) 이름 입력...">
                  <button type="button" class="sb-btn-primary-sm" id="pw-proc-create-next-proj">＋ 다음 프로젝트 생성</button>
                </div>
              ` : ''}
              <div class="sb-cpm-chip-list" style="max-height:130px; overflow-y:auto;">
                ${allProjs.length === 0
                  ? `<span class="sb-muted-sm">선택할 다른 프로젝트가 없습니다.</span>`
                  : allProjs.map((p) => `<button type="button" class="sb-cpm-para-chip" data-pwp-assign-proj="${esc(p.id)}">🚀 ${esc(Store.getParaCode(p))} ${esc(p.name)}</button>`).join('')}
              </div>
            </div>
          ` : ''}

          <div class="sb-cpm-section" style="margin:0;">
            <div class="sb-cpm-sec-title">📋 전체 업무 절차 단계 (${orderedTasks.length}단계 · <code>→ 직렬</code> / <code>║ 병렬</code> 전환 및 해제 가능)</div>
            <div style="display:flex; flex-wrap:wrap; align-items:center; gap:6px; margin:8px 0;">
              ${orderedTasks.length === 0
                ? `<span class="sb-muted-sm">아직 등록된 업무 절차 단계가 없습니다. 아래에서 첫 단계를 추가하세요.</span>`
                : activeOrdered.map((st, idx) => {
                    const na = getNa(st);
                    const sName = String(st.name || '').replace(/\.md$/i, '');
                    const isPar = st.stepFlowMode === 'parallel';
                    return `${idx > 0 ? `<span class="wf2d-axis-lbl" style="font-size:0.9rem; color:${isPar ? '#a855f7' : ''};">${isPar ? '║' : '→'}</span>` : ''}<span class="sb-cpm-para-chip${st.completed ? ' active' : ''}" style="display:inline-flex; align-items:center; gap:5px;"><button type="button" style="background:none; border:none; color:inherit; cursor:pointer; padding:0; font:inherit;" data-pwp-open-doc="${esc(st.id)}" title="클릭하여 속성 열기">${st.completed ? '✓' : `[${idx + 1}]`} <b>${esc(na ? `▶ ${na}` : sName)}</b>${na ? ` <small style="opacity:0.7;">(${esc(sName)})</small>` : ''}</button><button type="button" class="sb-icon-btn-xs" data-pwp-toggle-flow="${esc(st.id)}" title="직렬(→)/병렬(║) 전환">${isPar ? '║' : '→'}</button><button type="button" class="sb-icon-btn-xs" style="color:#dc2626;" data-pwp-unlink-doc="${esc(st.id)}" title="이 프로젝트에서 연결 해제">✕</button></span>`;
                  }).join('')}
            </div>
            <form id="pw-proc-add-step-form" style="display:flex; gap:6px; flex-wrap:wrap;">
              <input type="text" id="pw-proc-step-title" class="edit-input input-sm" style="flex:1; min-width:160px;" placeholder="새 절차 단계 할일(결과) 제목...">
              <input type="text" id="pw-proc-step-na" class="edit-input input-sm" style="flex:1; min-width:160px;" placeholder="⚡ 1:1 다음 행동 (선택)...">
              <button type="submit" class="sb-btn-primary-sm">＋ 절차 단계 추가</button>
            </form>
          </div>
        </div>
      `;

      container.querySelector('#pw-proc-save-purpose')?.addEventListener('click', () => {
        const val = String(container.querySelector('#pw-proc-purpose')?.value || '').trim();
        proj.processPurpose = val;
        if (!proj.summary) proj.summary = val;
        Store.persistParaEntities();
        hooks.saveAndRender();
        hooks.showToast('💾 프로젝트 업무 목적이 저장되었습니다.');
      });

      container.querySelectorAll('[data-pwp-open-doc]').forEach((el) => {
        el.addEventListener('click', (e) => {
          e.stopPropagation();
          const doc = Store.findNodeAndParent(el.getAttribute('data-pwp-open-doc'))?.node;
          if (doc) {
            if (typeof hooks.launchItemDirectly === 'function') hooks.launchItemDirectly(doc);
            else hooks.openCardProps?.(doc);
          }
        });
        // 프로젝트 업무프로세스 단계 노드 우클릭 시 완료 처리 / 완료 해제
        el.addEventListener('contextmenu', (e) => {
          e.preventDefault();
          e.stopPropagation();
          const doc = Store.findNodeAndParent(el.getAttribute('data-pwp-open-doc'))?.node;
          if (!doc) return;
          document.getElementById('sb-wf2d-node-ctx')?.remove();
          const menu = document.createElement('div');
          menu.id = 'sb-wf2d-node-ctx';
          menu.className = 'sb-card-ctx-menu';
          menu.style.left = `${Math.min(window.innerWidth - 230, Math.max(8, e.clientX))}px`;
          menu.style.top = `${Math.min(window.innerHeight - 140, Math.max(8, e.clientY))}px`;
          const dTitle = String(doc.name || '').replace(/\.md$/i, '');
          menu.innerHTML = `
            <div class="sb-ctx-head">${esc(dTitle.slice(0, 22))}</div>
            <button type="button" class="sb-ctx-item" data-pctx="toggle-done" style="font-weight:700; color:${doc.completed ? '#f59e0b' : '#10b981'};">${doc.completed ? '↩️ 완료 해제' : '☑️ 완료 처리'}</button>
            <button type="button" class="sb-ctx-item" data-pctx="open">⚙️ 카드 속성 열기</button>
          `;
          document.body.appendChild(menu);
          const closeM = (ev) => {
            if (!ev || !menu.contains(ev.target)) { menu.remove(); document.removeEventListener('click', closeM); }
          };
          setTimeout(() => document.addEventListener('click', closeM), 10);
          menu.querySelector('[data-pctx="toggle-done"]')?.addEventListener('click', () => {
            menu.remove();
            doc.completed = !doc.completed;
            doc.completedAt = doc.completed ? Date.now() : 0;
            Store.touchNode(doc);
            Store.persistFS();
            hooks.saveAndRender();
            Store.notifyDocCompletionChanged?.(doc);
            hooks.showToast(doc.completed ? `☑️ "${dTitle}" 완료 처리됨` : `↩️ "${dTitle}" 완료 해제됨`);
            rerender();
          });
          menu.querySelector('[data-pctx="open"]')?.addEventListener('click', () => {
            menu.remove();
            hooks.openCardProps?.(doc);
          });
        });
      });

      container.querySelectorAll('[data-pwp-open-proj]').forEach((el) => {
        el.addEventListener('click', (e) => {
          e.stopPropagation();
          const pid = el.getAttribute('data-pwp-open-proj');
          if (pid && ctx.canvas) renderProjectDetailView(ctx.canvas, pid, { onBack: ctx.onBack, onOpenProjectModal: ctx.onOpenProjectModal });
        });
      });

      container.querySelectorAll('[data-pwp-pick]').forEach((el) => {
        el.addEventListener('click', (e) => {
          e.stopPropagation();
          const slot = el.getAttribute('data-pwp-pick');
          pwProcPickerSlot = pwProcPickerSlot === slot ? null : slot;
          rerender();
        });
      });

      container.querySelector('#pw-proc-picker-close')?.addEventListener('click', () => {
        pwProcPickerSlot = null;
        rerender();
      });

      container.querySelector('#pw-proc-create-next-proj')?.addEventListener('click', () => {
        const title = String(container.querySelector('#pw-proc-new-next-proj')?.value || '').trim();
        if (!title) return;
        const newProj = Store.declareParaEntity({
          paraType: 'project',
          name: title,
          parentProjectId: proj.parentProjectId || ''
        });
        if (newProj) {
          if (proj.nextProjectId) {
            const oldN = Store.findParaEntity(proj.nextProjectId);
            if (oldN && oldN.prevProjectId === proj.id) oldN.prevProjectId = '';
          }
          proj.nextProjectId = newProj.id;
          newProj.prevProjectId = proj.id;
          Store.persistParaEntities();
          pwProcPickerSlot = null;
          hooks.saveAndRender();
          hooks.showToast(`🚀 다음 프로젝트(동급) "${title}"이 생성 및 연결되었습니다.`);
          rerender();
        }
      });

      container.querySelectorAll('[data-pwp-toggle-flow]').forEach((btn) => {
        btn.addEventListener('click', (e) => {
          e.stopPropagation();
          const doc = Store.findNodeAndParent(btn.getAttribute('data-pwp-toggle-flow'))?.node;
          if (!doc) return;
          doc.stepFlowMode = doc.stepFlowMode === 'parallel' ? 'serial' : 'parallel';
          Store.touchNode(doc);
          hooks.saveAndRender();
          hooks.showToast(doc.stepFlowMode === 'parallel' ? '║ 병렬 단계로 변경되었습니다.' : '→ 직렬 단계로 변경되었습니다.');
          rerender();
        });
      });

      container.querySelectorAll('[data-pwp-unlink-doc]').forEach((btn) => {
        btn.addEventListener('click', (e) => {
          e.stopPropagation();
          const docId = btn.getAttribute('data-pwp-unlink-doc');
          if (!docId) return;
          Store.state.relations = (Store.state.relations || []).filter((r) => !(r.type === 'project' && ((r.sourceId === docId && r.targetId === proj.id) || (r.sourceId === proj.id && r.targetId === docId))));
          Store.persistRelations?.();
          hooks.saveAndRender();
          hooks.showToast('✕ 해당 단계의 프로젝트 연결이 해제되었습니다.');
          rerender();
        });
      });

      container.querySelectorAll('[data-pwp-clear]').forEach((el) => {
        el.addEventListener('click', (e) => {
          e.stopPropagation();
          const dir = el.getAttribute('data-pwp-clear');
          if (dir === 'parent') Store.setProjectParent(proj.id, '');
          else if (dir === 'prev' && proj.prevProjectId) {
            const oldP = Store.findParaEntity(proj.prevProjectId);
            if (oldP && oldP.nextProjectId === proj.id) oldP.nextProjectId = '';
            proj.prevProjectId = '';
            Store.persistParaEntities();
          } else if (dir === 'next' && proj.nextProjectId) {
            const oldN = Store.findParaEntity(proj.nextProjectId);
            if (oldN && oldN.prevProjectId === proj.id) oldN.prevProjectId = '';
            proj.nextProjectId = '';
            Store.persistParaEntities();
          }
          hooks.saveAndRender();
          rerender();
        });
      });

      container.querySelectorAll('[data-pwp-assign-proj]').forEach((btn) => {
        btn.addEventListener('click', () => {
          const targetId = btn.dataset.pwpAssignProj;
          const target = Store.findParaEntity(targetId);
          if (!target || !pwProcPickerSlot) return;
          if (pwProcPickerSlot === 'parent') {
            Store.setProjectParent(proj.id, target.id);
          } else if (pwProcPickerSlot === 'prev') {
            if (proj.prevProjectId) {
              const oldP = Store.findParaEntity(proj.prevProjectId);
              if (oldP && oldP.nextProjectId === proj.id) oldP.nextProjectId = '';
            }
            proj.prevProjectId = target.id;
            target.nextProjectId = proj.id;
            Store.persistParaEntities();
          } else if (pwProcPickerSlot === 'next') {
            if (proj.nextProjectId) {
              const oldN = Store.findParaEntity(proj.nextProjectId);
              if (oldN && oldN.prevProjectId === proj.id) oldN.prevProjectId = '';
            }
            proj.nextProjectId = target.id;
            target.prevProjectId = proj.id;
            Store.persistParaEntities();
          }
          pwProcPickerSlot = null;
          hooks.saveAndRender();
          hooks.showToast('🔀 프로젝트 업무 프로세스가 연결되었습니다.');
          rerender();
        });
      });

      container.querySelector('[data-pwp-focus-add]')?.addEventListener('click', () => {
        container.querySelector('#pw-proc-step-title')?.focus();
      });

      container.querySelector('#pw-proc-add-step-form')?.addEventListener('submit', (e) => {
        e.preventDefault();
        const title = String(container.querySelector('#pw-proc-step-title')?.value || '').trim();
        const na = String(container.querySelector('#pw-proc-step-na')?.value || '').trim();
        if (!title) return;
        const created = createProjectCard(proj, { title, cardRole: 'T' });
        if (created) {
          if (na) Store.addNextActionToDoc(created, { text: na, context: '@PC', time: '@30분', energy: '@중간' });
          const lastStep = orderedTasks[orderedTasks.length - 1];
          if (lastStep && lastStep.id !== created.id) {
            lastStep.nextStepId = created.id;
            created.prevStepId = lastStep.id;
            Store.touchNode(lastStep);
            Store.touchNode(created);
            Store.persistFS();
          }
          hooks.saveAndRender();
          hooks.showToast(`🔀 "${title}" 절차 단계가 추가·연결되었습니다.`);
          rerender();
        }
      });
    }

    // ---- Tab 1: Project Structure & Hierarchical Cards Tree ----
    function renderProjectCardsTab(container, proj, linkedDocs, rerender, ctx = {}) {
      const childProjs = Store.getParaEntities('project', { onlyActive: false })
        .filter((p) => p && p.parentProjectId === proj.id && !p.isTemplate);
      // Collect all custom tags inside this project
      const allTagsSet = new Set();
      linkedDocs.forEach((d) => Store.getCardTags(d).forEach((t) => allTagsSet.add(t)));
      const allTags = Array.from(allTagsSet);

      const HIDE_DONE_KEY = 'sb_pw_hide_completed_v1';
      let hideCompletedCards = false;
      try { hideCompletedCards = localStorage.getItem(HIDE_DONE_KEY) === '1'; } catch (_) {}

      const matchesFilter = (doc) => {
        if (cardRoleFilter === 'P') return false; // 프로젝트 필터일 때는 하위 프로젝트 항목만 표시
        if (hideCompletedCards && cardRoleFilter !== 'done' && doc.completed) return false;
        const role = Store.getCardRole(doc);
        if (cardRoleFilter === 'T' && role !== 'T') return false;
        if (cardRoleFilter === 'N' && role !== 'N') return false;
        if (cardRoleFilter === 'S' && role !== 'S') return false;
        if (cardRoleFilter === 'R' && role !== 'R') return false;
        if (cardRoleFilter === 'M' && role !== 'M') return false;
        if (cardRoleFilter === 'trial_error' && !(role === 'R' && doc.resultSubtype === 'trial_error')) return false;
        if (cardRoleFilter === 'mistake' && !(role === 'R' && doc.resultSubtype === 'mistake')) return false;
        if (cardRoleFilter === 'open' && doc.completed) return false;
        if (cardRoleFilter === 'done' && !doc.completed) return false;
        return true;
      };

      const extractNumOrder = (d) => {
        const code = Store.getCardHierarchyCode ? String(Store.getCardHierarchyCode(d) || '') : '';
        const m = code.match(/(\d+)(?!.*\d)/);
        if (m) return Number(m[1]);
        return Number(d.createdAt || 0);
      };

      const getSchedSortKey = (d) => {
        const dt = String(d.startDate || d.endDate || '').trim();
        if (!dt) return '';
        const tm = String(d.startTime || d.coreTime || '23:59').trim();
        return `${dt} ${tm}`;
      };

      // 정렬 기준별 정렬 (기본 스마트 / 수동 드래그 / 사용자 그룹 / 타입별 / 기간별 / 중요도순 / 이름순)
      const roleRank = { T: 0, M: 1, R: 2, S: 3 };
      const sortProjectCardsSmart = (list) => {
        const arr = [...(list || [])];
        if (cardSortMode === 'manual') {
          return arr.sort((a, b) => {
            const ma = Number.isFinite(Number(a.manualOrder)) ? Number(a.manualOrder) : (extractNumOrder(a) * 100);
            const mb = Number.isFinite(Number(b.manualOrder)) ? Number(b.manualOrder) : (extractNumOrder(b) * 100);
            return ma - mb;
          });
        }
        if (cardSortMode === 'type') {
          return arr.sort((a, b) => {
            const ra = roleRank[Store.getCardRole(a)] ?? 9;
            const rb = roleRank[Store.getCardRole(b)] ?? 9;
            if (ra !== rb) return ra - rb;
            const ka = getSchedSortKey(a) || '9999-99-99';
            const kb = getSchedSortKey(b) || '9999-99-99';
            return ka.localeCompare(kb) || (extractNumOrder(a) - extractNumOrder(b));
          });
        }
        if (cardSortMode === 'period') {
          return arr.sort((a, b) => {
            const ka = String(a.endDate || a.startDate || '').trim();
            const kb = String(b.endDate || b.startDate || '').trim();
            if (ka && !kb) return -1;
            if (!ka && kb) return 1;
            if (ka !== kb) return ka.localeCompare(kb);
            return (extractNumOrder(a) - extractNumOrder(b));
          });
        }
        if (cardSortMode === 'important') {
          const score = (d) => (d.isProjectNotice ? 100 : 0) + (d.isUrgent ? 30 : 0) + (d.isTodayCore ? 20 : 0) + (d.isImportant ? 15 : 0) - (d.completed ? 50 : 0);
          return arr.sort((a, b) => (score(b) - score(a)) || (extractNumOrder(a) - extractNumOrder(b)));
        }
        if (cardSortMode === 'name') {
          return arr.sort((a, b) => String(a.name || '').localeCompare(String(b.name || ''), 'ko'));
        }

        const byId = new Map(arr.map((d) => [d.id, d]));
        const placed = new Set();
        const out = [];

        const pushWithNextChain = (d) => {
          let cur = d;
          let guard = 0;
          while (cur && !placed.has(cur.id) && guard < 100) {
            placed.add(cur.id);
            out.push(cur);
            cur = cur.nextStepId && byId.has(cur.nextStepId) ? byId.get(cur.nextStepId) : null;
            guard += 1;
          }
        };

        arr.filter((d) => d.isProjectNotice).forEach(pushWithNextChain);

        const scheduled = arr
          .filter((d) => !placed.has(d.id) && getSchedSortKey(d))
          .sort((a, b) => getSchedSortKey(a).localeCompare(getSchedSortKey(b)) || (extractNumOrder(a) - extractNumOrder(b)));
        scheduled.forEach(pushWithNextChain);

        const unscheduled = arr
          .filter((d) => !placed.has(d.id))
          .sort((a, b) => (extractNumOrder(a) - extractNumOrder(b)) || (Number(a.createdAt || 0) - Number(b.createdAt || 0)));
        unscheduled.forEach(pushWithNextChain);

        return out;
      };

      const linkedIdSet = new Set(linkedDocs.map((d) => d.id));
      // Build parent -> children map among project docs
      const childrenByParent = new Map();
      const hasParentInProject = new Set();

      linkedDocs.forEach((d) => {
        const kids = Store.getSubCards(d.id, hooks.isItemVisible).filter((k) => linkedIdSet.has(k.id));
        if (kids.length > 0) {
          childrenByParent.set(d.id, sortProjectCardsSmart(kids));
          kids.forEach((k) => hasParentInProject.add(k.id));
        }
      });

      const hasMatchingDescendant = (docId, visited = new Set()) => {
        if (visited.has(docId)) return false;
        visited.add(docId);
        const kids = childrenByParent.get(docId) || [];
        return kids.some((k) => matchesFilter(k) || hasMatchingDescendant(k.id, visited));
      };

      const rootDocs = linkedDocs.filter((d) => !hasParentInProject.has(d.id));
      const visibleRoots = sortProjectCardsSmart(
        rootDocs.filter((d) => matchesFilter(d) || hasMatchingDescendant(d.id))
      );

      const renderNodeRecursive = (doc, depth = 0, visited = new Set()) => {
        if (visited.has(doc.id)) return '';
        const nextVisited = new Set(visited);
        nextVisited.add(doc.id);

        const role = Store.getCardRole(doc);
        const rMeta = getRoleMeta(role);
        const canComplete = role === 'T' || role === 'M';
        const kids = (childrenByParent.get(doc.id) || []).filter((k) => matchesFilter(k) || hasMatchingDescendant(k.id));
        const allKids = childrenByParent.get(doc.id) || [];
        const hasKids = allKids.length > 0;
        const isExpanded = !collapsedCardIds.has(doc.id) || cardRoleFilter !== 'all';
        const tags = Store.getCardTags(doc);
        const delayed = isCardDelayed(doc);
        const extended = isCardExtended(doc);
        const cleanTitle = String(doc.name || '').replace(/\.md$/i, '');
        const periodHtml = (cardViewOpts.period && doc.startDate && doc.endDate)
          ? `<span class="sb-period-pill${delayed ? ' is-delayed' : (extended ? ' is-extended' : '')}">${formatShortDate(doc.startDate)}~${formatShortDate(doc.endDate)}${delayed ? ' 지연' : ''}</span>`
          : '';
        const compBadge = (canComplete && doc.completed)
          ? `<span class="sb-comp-badge">${doc.completionMode === 'internal' ? '내부완료' : (doc.completionMode === 'external' ? '외부완료' : '완료')}</span>`
          : '';
        const citeCnt = (role === 'R' || role === 'S') ? Store.getDeliverableCitationCount(doc.id) : 0;
        const reuseBadge = (cardViewOpts.citations && (role === 'R' || role === 'S') && citeCnt > 0)
          ? `<span class="sb-reuse-badge" title="할일 참조 및 재사용 누적 인용수">📎 인용 ${citeCnt}회</span>`
          : '';
        const extractBadge = role === 'S'
          ? `<button type="button" class="sb-extract-pill is-ex-${Number(doc.extractStage || 1)}" data-act="extract" title="추출 1~4단계">추출 ${Number(doc.extractStage || 1)}</button>`
          : '';
        const diffVal = doc.difficulty || 'medium';
        const difficultySel = (cardViewOpts.difficulty && role === 'T')
          ? `<select class="sb-subtype-mini sb-diff-mini is-diff-${diffVal}" data-act="difficulty" title="난이도">` +
            `  <option value="easy"${diffVal === 'easy' ? ' selected' : ''}>쉬움</option>` +
            `  <option value="medium"${diffVal === 'medium' ? ' selected' : ''}>중간</option>` +
            `  <option value="hard"${diffVal === 'hard' ? ' selected' : ''}>어려움</option>` +
            `</select>`
          : '';
        const subtypeSel = role === 'R'
          ? `<select class="sb-subtype-mini" data-act="subtype" title="산출물 분류">` +
            `  <option value="output"${(!doc.resultSubtype || doc.resultSubtype === 'output') ? ' selected' : ''}>산출물</option>` +
            `  <option value="trial_error"${doc.resultSubtype === 'trial_error' ? ' selected' : ''}>시행착오</option>` +
            `  <option value="mistake"${doc.resultSubtype === 'mistake' ? ' selected' : ''}>실수유형</option>` +
            `</select>`
          : '';
        const isRunning = Store.isTaskCurrentlyRunning(doc);
        const linkedReqs = cardViewOpts.reqs
          ? Store.getCardLinkedRequirementIds(doc).map((rid) => (proj.requirements || []).find((r) => r.id === rid)).filter(Boolean)
          : [];
        const linkedRefs = (cardViewOpts.refs && canComplete)
          ? Store.getTaskReferencedDocs(doc.id, hooks.isItemVisible)
          : [];
        const isMenuOpen = openActionMenuDocId === doc.id;
        const hCode = Store.getCardHierarchyCode ? Store.getCardHierarchyCode(doc) : '';

        const isImportant = Boolean(doc.isImportant || doc.isTodayCore || doc.isUrgent);
        const nextProcHtml = (() => {
          if (!doc.nextStepId) return '';
          const nextDoc = Store.findNodeAndParent(doc.nextStepId)?.node;
          if (!nextDoc) return '';
          const nextTitle = String(nextDoc.name || '').replace(/\.md$/i, '');
          return `<span class="sb-next-proc-pill" title="다음 프로세스: ${esc(nextTitle)}">→ ${esc(nextTitle.slice(0, 14))}</span>`;
        })();
        const visibleTags = cardViewOpts.tags ? tags.slice(0, 4) : [];
        const hasSubMeta = linkedReqs.length > 0 || linkedRefs.length > 0;

        const lvClass = `is-lv-${Math.min(4, depth + 1)}`;
        const taskTypeObj = (role === 'T' && doc.taskKind && doc.taskKind !== 'general' && Store.getTaskTypeById)
          ? Store.getTaskTypeById(doc.taskKind)
          : null;
        const resolvedTagColor = depth === 0
          ? (doc.tagColor || tags.map((t) => Store.getTagColor?.(t)).find(Boolean) || '')
          : '';
        const l1BorderStyle = (depth === 0 && resolvedTagColor)
          ? ` style="border-color:${esc(resolvedTagColor)} !important;"`
          : '';
        let html = `
          <div class="sb-tree-card-block ${lvClass}${depth > 0 ? ' is-sub-block' : ''}"${depth === 0 ? ` data-l1-block="${esc(doc.id)}"` : ''} style="margin-left:${Math.min(depth, 4) * 20}px">
            <div class="sb-tree-card-row ${lvClass}${depth > 0 ? ' is-subcard' : ''}${canComplete && doc.completed ? ' is-done' : ''}${doc.missedToWaiting ? ' is-overdue-row' : ''}${doc.isProjectNotice ? ' is-project-notice' : ''}${isImportant && !doc.completed ? ' is-important-card' : ''}" data-doc-id="${esc(doc.id)}"${depth === 0 ? ` draggable="true" data-l1-drag="${esc(doc.id)}"` : ''}${l1BorderStyle}>
              <div class="sb-tc-main">
                ${depth > 0 ? `<span class="sb-sub-arrow">↳</span>` : ''}
                ${hasKids
                  ? `<button type="button" class="sb-tree-toggle" data-act="toggle-sub" title="${isExpanded ? '하위 접기' : '하위 펼치기'}">${isExpanded ? '−' : '+'}</button>`
                  : (!canComplete
                    ? `<span class="sb-nocomplete-dot is-left-dot" title="자료/산출물은 완료 체크 불필요">•</span>`
                    : `<span class="sb-tree-toggle-spacer"></span>`)}
                ${canComplete
                  ? `<button type="button" class="sb-checkbox-box${doc.completed ? ' is-checked' : ''}" data-act="complete" title="${doc.completed ? '완료 취소' : '완료 처리'}">${doc.completed ? svg('check', 11) : ''}</button>`
                  : (hasKids
                    ? `<span class="sb-nocomplete-dot" title="자료/산출물은 완료 체크 불필요">•</span>`
                    : `<span class="sb-tree-chk-spacer" aria-hidden="true"></span>`)}
                <button type="button" class="sb-role-pill ${rMeta.cls}" data-act="cycle-role" title="${esc(rMeta.title)}">${rMeta.label}</button>
                ${doc.isProjectNotice ? `<span class="sb-tc-flag-ico is-notice" title="상단 공지">📢</span>` : ''}
                ${cardViewOpts.flags && doc.isUrgent ? `<span class="sb-tc-flag-ico is-urgent" title="긴급">🔥</span>` : ''}
                ${cardViewOpts.flags && doc.isTodayCore ? `<span class="sb-tc-flag-ico is-core" title="오늘의 핵심">★</span>` : ''}
                <button type="button" class="sb-tc-title" data-act="open-md" title="클릭하여 MD 뷰어 바로 열기">${esc(cleanTitle)}</button>
                ${taskTypeObj ? `<span class="sb-task-kind-pill" title="할일 종류: ${esc(taskTypeObj.name)}">${esc(taskTypeObj.icon || '🏷️')} ${esc(taskTypeObj.name)}</span>` : ''}
              </div>
              <div class="sb-tc-right">
                ${doc.customGroup && cardSortMode !== 'group' ? `<span class="sb-proj-grp-chip">📁 ${esc(doc.customGroup)}</span>` : ''}
                ${visibleTags.map((t) => {
                  const tc = Store.getTagColor?.(t) || (depth === 0 ? doc.tagColor : '') || '';
                  const tStyle = tc ? ` style="border:1px solid ${esc(tc)}; color:${esc(tc)}; background:color-mix(in srgb, ${esc(tc)} 10%, var(--bg-surface));"` : '';
                  return `<span class="sb-tag-chip sb-tag-chip-inline"${tStyle}>#${esc(t)}<button type="button" class="sb-tag-rm" data-rm-tag="${esc(t)}" title="태그 삭제">×</button></span>`;
                }).join('')}
                ${nextProcHtml}
                ${isRunning ? `<span class="sb-running-pill">수행중</span>` : ''}
                ${compBadge}
                ${reuseBadge}
                ${extractBadge}
                ${periodHtml}
                ${difficultySel}
                ${subtypeSel}
                ${hCode ? `<span class="sb-tc-code-quiet" title="계층 번호">${esc(hCode)}</span>` : ''}
                <div class="sb-tc-actions sb-tc-actions-compact">
                  <button type="button" class="sb-mini-icon-act${doc.isImportant ? ' is-star-on' : ' is-hover-subtle'}" data-act="toggle-important" title="${doc.isImportant ? '중요업무 해제' : '중요업무로 강조'}">${doc.isImportant ? '★' : '☆'}</button>
                  <div class="sb-card-menu-wrap">
                    <button type="button" class="sb-mini-ghost sb-card-menu-trigger${isMenuOpen ? ' active' : ''}" data-act="toggle-menu" title="할일 옵션 열기">⋯</button>
                    ${isMenuOpen ? `
                      <div class="sb-card-action-pop" data-menu-pop="${esc(doc.id)}">
                        <button type="button" class="sb-cap-item is-accent" data-act="open-workspace">📊 워크스페이스 · 간트 열기</button>
                        <button type="button" class="sb-cap-item${doc.isImportant ? ' is-on' : ''}" data-act="toggle-important">${doc.isImportant ? '⭐ 중요업무 해제' : '⭐ 중요업무 지정'}</button>
                        <button type="button" class="sb-cap-item${doc.isProjectNotice ? ' is-on' : ''}" data-act="toggle-notice">${doc.isProjectNotice ? '📢 공지 해제' : '📢 상단 공지 고정'}</button>
                        <button type="button" class="sb-cap-item${doc.isTodayCore ? ' is-on' : ''}" data-act="toggle-core">${doc.isTodayCore ? '★ 핵심 해제' : '☆ 핵심 지정'}</button>
                        <button type="button" class="sb-cap-item${doc.isUrgent ? ' is-on' : ''}" data-act="toggle-urgent">${doc.isUrgent ? '🔥 긴급 해제' : '🔥 긴급 지정'}</button>
                        <button type="button" class="sb-cap-item" data-act="add-sub">＋ 하위 할일 추가</button>
                        <button type="button" class="sb-cap-item" data-act="edit-tags"># 태그 편집</button>
                        <button type="button" class="sb-cap-item" data-act="open">⚙️ 속성 · 템플릿 · 목표</button>
                        ${canComplete && !doc.completed ? `<button type="button" class="sb-cap-item is-accent" data-act="complete">✓ 완료 처리</button>` : ''}
                        <div class="sb-cap-sep"></div>
                        <button type="button" class="sb-cap-item is-danger" data-act="delete">🗑️ 삭제</button>
                      </div>
                    ` : ''}
                  </div>
                </div>
              </div>
            </div>
            ${hasSubMeta ? `
              <div class="sb-tc-submeta">
                ${linkedReqs.map((r) => `<button type="button" class="sb-tc-link-chip is-req" data-jump-req="${esc(r.id)}" title="연결된 요구사항 열기">📋 ${esc(r.title)}</button>`).join('')}
                ${linkedRefs.map((refDoc) => `<button type="button" class="sb-tc-link-chip is-ref" data-jump-ref="${esc(refDoc.id)}" title="참조 자료/산출물 열기">📎 ${esc(String(refDoc.name || '').replace(/\.md$/i, ''))}</button>`).join('')}
              </div>
            ` : ''}
          </div>
        `;

        if (inlineSubParentId === doc.id) {
          html += `
            <form class="sb-inline-sub-form" data-sub-parent="${esc(doc.id)}" style="margin-left:${(Math.min(depth, 4) + 1) * 20}px">
              <span class="sb-sub-arrow">↳</span>
              <input type="text" class="sb-field-input sb-sub-title-inp" placeholder="하위 할일 제목" required>
              <select class="sb-field-select sb-sub-role-sel">
                <option value="T">할일</option>
                <option value="S">소스</option>
                <option value="R">자료</option>
                <option value="M">마일</option>
                <option value="N">메모</option>
              </select>
              <label class="sb-check-inline"><input type="checkbox" class="sb-sub-core-chk"><span>핵심</span></label>
              <label class="sb-check-inline"><input type="checkbox" class="sb-sub-urgent-chk"><span>긴급</span></label>
              <button type="submit" class="sb-btn-primary-sm">추가</button>
              <button type="button" class="sb-btn-subtle" data-cancel-sub="1">취소</button>
            </form>
          `;
        }

        if (hasKids && isExpanded) {
          const toShow = cardRoleFilter !== 'all' ? kids : allKids;
          toShow.forEach((child) => {
            html += renderNodeRecursive(child, depth + 1, nextVisited);
          });
        }
        return html;
      };

      const recs = Store.getRecommendedDeliverables(`${proj.name} ${proj.summary || ''}`, allTags)
        .filter((x) => x.project.id !== proj.id && !linkedIdSet.has(x.doc.id))
        .slice(0, 4);

      const showSubProjectsInList = (cardRoleFilter === 'all' || cardRoleFilter === 'T' || cardRoleFilter === 'open' || cardRoleFilter === 'done');
      const filteredChildProjs = showSubProjectsInList
        ? childProjs.filter((cp) => {
          if (hideCompletedCards && (cp.status === 'completed' || cp.archived)) return false;
          if (cardRoleFilter === 'open') return cp.status !== 'completed' && !cp.archived;
          if (cardRoleFilter === 'done') return cp.status === 'completed' || cp.archived;
          return true;
        })
        : [];
      const renderSubProjRecursive = (cp, subDepth = 0, seenP = new Set()) => {
        if (!cp || seenP.has(cp.id)) return '';
        const nextSeen = new Set(seenP);
        nextSeen.add(cp.id);
        const cpDocs = Store.getProjectLinkedDocs(cp.id, hooks.isItemVisible);
        const cpTasks = cpDocs.filter((d) => Store.getCardRole(d) === 'T');
        const cpDone = cpTasks.filter((d) => d.completed).length;
        const cpProg = Math.max(0, Math.min(100, Number(cp.progress || 0)));
        const grandChildProjs = Store.getParaEntities('project', { onlyActive: false })
          .filter((p) => p && p.parentProjectId === cp.id && !p.archived);
        const hasExpandable = grandChildProjs.length > 0 || cpDocs.length > 0;
        const isSubExp = expandedSubProjIds.has(cp.id);
        const marginLeftPx = subDepth * 20;
        const nextSubProj = cp.nextProjectId ? Store.findParaEntity?.(cp.nextProjectId) : null;
        const cpDocsVisible = hideCompletedCards ? cpDocs.filter((d) => !d.completed) : cpDocs;
        const subLvClass = `is-lv-${Math.min(4, subDepth + 1)}`;
        const cpTagColor = subDepth === 0 ? (cp.color || Store.getTagColor?.(cp.tagLabel) || '') : '';
        const cpBorderStyle = (subDepth === 0 && cpTagColor) ? ` style="border-color:${esc(cpTagColor)} !important;"` : '';
        const cpTagStyle = cpTagColor ? ` style="border:1px solid ${esc(cpTagColor)}; color:${esc(cpTagColor)}; background:color-mix(in srgb, ${esc(cpTagColor)} 10%, var(--bg-surface));"` : '';

        let out = `
          <div class="sb-tree-card-block ${subLvClass}${subDepth > 0 ? ' is-sub-block' : ''}" style="margin-left:${marginLeftPx}px;">
            <div class="sb-pd-node-row sb-pd-subproj-row sb-tree-card-row ${subLvClass}${subDepth > 0 ? ' is-subcard' : ''} is-subproj-role-row" data-open-subproj="${esc(cp.id)}"${cpBorderStyle}>
              <div class="sb-tc-main">
                ${subDepth > 0 ? `<span class="sb-sub-arrow">↳</span>` : ''}
                ${hasExpandable
                  ? `<button type="button" class="sb-tree-toggle" data-toggle-subproj="${esc(cp.id)}" title="${isSubExp ? '하위 할일 접기' : '하위 할일 펼치기'}">${isSubExp ? '−' : '+'}</button>`
                  : `<span class="sb-tree-toggle-spacer"></span>`}
                <span class="sb-tree-chk-spacer" aria-hidden="true"></span>
                <span class="sb-role-pill is-role-t">할일</span>
                <strong class="sb-tc-title sb-pd-subproj-title">${esc(cp.name)}</strong>
              </div>
              <div class="sb-tc-right">
                ${cp.tagLabel ? `<span class="sb-tag-chip sb-tag-chip-inline"${cpTagStyle}>#${esc(cp.tagLabel)}</span>` : ''}
                ${nextSubProj ? `<span class="sb-next-proc-pill" title="다음 연결 할일: ${esc(nextSubProj.name)}">→ ${esc(nextSubProj.name.slice(0, 12))}</span>` : ''}
                <span class="sb-pd-subproj-stat">하위 ${cpDone}/${cpTasks.length} · 총 ${cpDocs.length}</span>
                <div class="sb-prog-track sb-pd-subproj-track"><div class="sb-prog-fill" style="width:${cpProg}%"></div></div>
                <span class="sb-prog-pct">${cpProg}%</span>
                <span class="sb-tc-code-quiet">${esc(Store.getParaCode(cp))}</span>
                <button type="button" class="sb-icon-btn-xs sb-proj-hover-act" data-unnest-subproj="${esc(cp.id)}" title="상위에서 분리(최상위 독립)">✕</button>
              </div>
            </div>
          </div>
        `;
        if (isSubExp) {
          out += grandChildProjs.map((gp) => renderSubProjRecursive(gp, subDepth + 1, nextSeen)).join('');
          if (cpDocsVisible.length > 0) {
            const subCardIndent = 20 + subDepth * 20;
            const childLvClass = `is-lv-${Math.min(4, subDepth + 2)}`;
            out += sortProjectCardsSmart(cpDocsVisible).map((sd) => {
              const sRole = Store.getCardRole(sd);
              const sTitle = String(sd.name || '').replace(/\.md$/i, '');
              return `
                <div class="sb-tree-card-block ${childLvClass} is-sub-block" style="margin-left:${subCardIndent}px;">
                  <div class="sb-subproj-inline-card ${childLvClass}${sd.completed ? ' is-done' : ''}" data-open-subdoc="${esc(sd.id)}">
                    <span class="sb-sub-arrow">↳</span>
                    <span class="sb-role-pill-xs is-role-${sRole.toLowerCase()}">${sRole}</span>
                    <span class="sb-subproj-inline-title">${esc(sTitle)}</span>
                    ${sd.endDate ? `<span class="sb-period-pill">${esc(formatShortDate(sd.endDate))}</span>` : ''}
                  </div>
                </div>
              `;
            }).join('');
          }
        }
        return out;
      };
      const subProjRowsHtml = filteredChildProjs.map((cp) => renderSubProjRecursive(cp, 0)).join('');
      const taskTypesList = Store.getTaskTypes ? Store.getTaskTypes() : [];

      container.innerHTML = `
        <!-- Top Quick Add Form -->
        <form class="sb-pd-add-event-box sb-pd-add-top" id="sb-pd-add-card-form">
          <div class="sb-pd-add-head">＋ 하위 할일 · 메모 · 항목 추가</div>
          <div class="sb-pd-add-grid sb-pd-add-grid-4">
            <input type="text" id="sb-pd-new-title" class="sb-field-input" placeholder="제목 (@로 다른 항목 추가 지정 가능)" required>
            <select id="sb-pd-new-role" class="sb-field-select" title="항목 역할">
              <option value="T">할일</option>
              <option value="S">소스</option>
              <option value="R">자료</option>
              <option value="M">마일</option>
              <option value="N">메모</option>
            </select>
            <select id="sb-pd-new-kind" class="sb-field-select" title="할일 종류 (선택한 기본 MD 템플릿 자동 적용)">
              ${taskTypesList.map((t) => `<option value="${esc(t.id)}">${esc(t.icon || '🏷️')} ${esc(t.name)}</option>`).join('')}
            </select>
            <input type="text" id="sb-pd-new-tags" class="sb-field-input" placeholder="태그">
          </div>
          <div class="sb-pd-add-grid-2">
            <label class="sb-date-field"><span>시작일</span><input type="date" id="sb-pd-new-start" class="sb-field-input"></label>
            <label class="sb-date-field"><span>종료일</span><input type="date" id="sb-pd-new-end" class="sb-field-input"></label>
            <label class="sb-check-inline"><input type="checkbox" id="sb-pd-new-sameday"><span>당일처리</span></label>
            <label class="sb-check-inline"><input type="checkbox" id="sb-pd-new-core"><span>오늘의 핵심</span></label>
            <label class="sb-check-inline"><input type="checkbox" id="sb-pd-new-urgent"><span>긴급</span></label>
            <div style="display:flex; gap:6px; align-items:center;">
              <button type="submit" class="sb-btn-primary-sm">추가</button>
              <button type="button" id="sb-pd-add-memo-btn" class="sb-btn-soft-sm" title="입력한 제목을 이 프로젝트의 메모(N)로 바로 추가">📝 메모 추가</button>
            </div>
          </div>
        </form>

        <div class="sb-pd-filter-bar sb-pd-filter-bar-split">
          <div class="sb-filter-group">
            ${[
              { k: 'all', lbl: '전체' },
              { k: 'T', lbl: '할일' },
              { k: 'S', lbl: '소스' },
              { k: 'R', lbl: '자료' },
              { k: 'M', lbl: '마일' },
              { k: 'N', lbl: '메모' },
              { k: 'open', lbl: '미완료' },
              { k: 'done', lbl: '완료' }
            ].map((f) => `<button type="button" class="sb-filter-chip${cardRoleFilter === f.k ? ' active' : ''}" data-role-filter="${f.k}">${f.lbl}</button>`).join('')}
          </div>
          <div class="sb-view-opts-wrap" style="display:flex; align-items:center; gap:8px; flex-wrap:wrap;">
            <select id="sb-pw-sort-sel" class="sb-select-sm" title="프로젝트 항목 정렬 · 그룹핑 기준 선택" style="height:26px; font-size:0.74rem;">
              <option value="smart"${cardSortMode === 'smart' ? ' selected' : ''}>정렬: 기본 (일정·흐름)</option>
              <option value="manual"${cardSortMode === 'manual' ? ' selected' : ''}>정렬: 수동 (드래그)</option>
              <option value="group"${cardSortMode === 'group' ? ' selected' : ''}>그룹: 사용자 그룹별</option>
              <option value="type"${cardSortMode === 'type' ? ' selected' : ''}>정렬: 타입별</option>
              <option value="period"${cardSortMode === 'period' ? ' selected' : ''}>정렬: 기간별</option>
              <option value="important"${cardSortMode === 'important' ? ' selected' : ''}>정렬: 중요도순</option>
              <option value="name"${cardSortMode === 'name' ? ' selected' : ''}>정렬: 이름순</option>
            </select>
            <label class="sb-check-inline sb-hide-done-toggle" title="완료된 할일 카드를 목록에서 숨깁니다">
              <input type="checkbox" id="sb-pw-hide-done"${hideCompletedCards ? ' checked' : ''}>
              <span>완료 숨기기</span>
            </label>
            <button type="button" class="sb-mini-ghost${showViewOptsMenu ? ' active' : ''}" id="sb-pd-view-opts-btn" title="항목 옆 표시 옵션 설정">표시 옵션 ▾</button>
            ${showViewOptsMenu ? `
              <div class="sb-view-opts-pop" id="sb-pd-view-opts-pop">
                ${[
                  { k: 'difficulty', lbl: '난이도' },
                  { k: 'flags', lbl: '핵심 · 긴급' },
                  { k: 'period', lbl: '기간' },
                  { k: 'tags', lbl: '태그' },
                  { k: 'reqs', lbl: '연결 요구사항' },
                  { k: 'refs', lbl: '참조 자료' },
                  { k: 'citations', lbl: '인용수' }
                ].map((o) => `
                  <label class="sb-vopt-row">
                    <input type="checkbox" data-vopt-key="${o.k}" ${cardViewOpts[o.k] ? 'checked' : ''}>
                    <span>${o.lbl}</span>
                  </label>
                `).join('')}
              </div>
            ` : ''}
          </div>
        </div>

        <div class="sb-pd-tree-list">
          ${subProjRowsHtml}
          ${(() => {
            if (visibleRoots.length === 0) {
              return !subProjRowsHtml ? `<div class="sb-empty-line"><span>등록된 항목이 없습니다.</span></div>` : '';
            }
            const renderGroupWithArrows = (arr) => arr.map((d, i) => {
              const prev = i > 0 ? arr[i - 1] : null;
              const isLinkedFromPrev = prev && ((prev.nextStepId && prev.nextStepId === d.id) || (d.prevStepId && d.prevStepId === prev.id));
              return (isLinkedFromPrev ? `<div class="sb-next-proc-arrow"><span class="sb-next-proc-stem"></span><span>↓ 다음 프로세스</span></div>` : '') + renderNodeRecursive(d, 0);
            }).join('');

            if (cardSortMode === 'type') {
              const buckets = [
                { k: 'T', cls: 'is-active', lbl: '할일', items: visibleRoots.filter((d) => Store.getCardRole(d) === 'T') },
                { k: 'S', cls: 'is-pending', lbl: '소스', items: visibleRoots.filter((d) => Store.getCardRole(d) === 'S') },
                { k: 'R', cls: 'is-done', lbl: '자료', items: visibleRoots.filter((d) => Store.getCardRole(d) === 'R') },
                { k: 'M', cls: 'is-important', lbl: '마일', items: visibleRoots.filter((d) => Store.getCardRole(d) === 'M') },
                { k: 'N', cls: 'is-pending', lbl: '메모', items: visibleRoots.filter((d) => Store.getCardRole(d) === 'N') }
              ].filter((b) => b.items.length > 0);
              if (buckets.length <= 1) return renderGroupWithArrows(visibleRoots);
              return buckets.map((b) => `<div class="sb-proj-grp-divider ${b.cls}"><span class="sb-grp-dot"></span><span>${b.lbl}</span><span class="sb-grp-cnt">${b.items.length}</span></div>` + renderGroupWithArrows(b.items)).join('');
            }

            if (cardSortMode === 'period') {
              const withDate = visibleRoots.filter((d) => d.startDate || d.endDate);
              const noDate = visibleRoots.filter((d) => !d.startDate && !d.endDate);
              if (withDate.length === 0 || noDate.length === 0) return renderGroupWithArrows(visibleRoots);
              return `<div class="sb-proj-grp-divider is-active"><span class="sb-grp-dot"></span><span>기간 배정됨</span><span class="sb-grp-cnt">${withDate.length}</span></div>` + renderGroupWithArrows(withDate) +
                `<div class="sb-proj-grp-divider is-pending"><span class="sb-grp-dot"></span><span>기간 미지정</span><span class="sb-grp-cnt">${noDate.length}</span></div>` + renderGroupWithArrows(noDate);
            }

            if (cardSortMode === 'group') {
              const grpMap = new Map();
              visibleRoots.forEach((d) => {
                const tags = Store.getCardTags ? Store.getCardTags(d) : [];
                const gKey = String(d.customGroup || tags[0] || '').trim() || '미분류';
                if (!grpMap.has(gKey)) grpMap.set(gKey, []);
                grpMap.get(gKey).push(d);
              });
              const keys = Array.from(grpMap.keys()).sort((a, b) => {
                if (a === '미분류') return 1;
                if (b === '미분류') return -1;
                return a.localeCompare(b, 'ko');
              });
              return keys.map((gName) => {
                const list = grpMap.get(gName) || [];
                return `<div class="sb-proj-grp-divider is-active"><span class="sb-grp-dot"></span><span>📁 ${esc(gName)}</span><span class="sb-grp-cnt">${list.length}</span></div>` + renderGroupWithArrows(list);
              }).join('');
            }

            if (cardSortMode === 'name' || cardSortMode === 'important' || cardSortMode === 'manual') {
              return renderGroupWithArrows(visibleRoots);
            }

            const impRoots = visibleRoots.filter((d) => !d.completed && (d.isImportant || d.isTodayCore || d.isUrgent));
            const impIds = new Set(impRoots.map((d) => d.id));
            const inProgRoots = visibleRoots.filter((d) => !d.completed && !impIds.has(d.id) && (Store.isTaskCurrentlyRunning(d) || d.startDate || d.endDate));
            const inProgIds = new Set(inProgRoots.map((d) => d.id));
            const pendingRoots = visibleRoots.filter((d) => !d.completed && !impIds.has(d.id) && !inProgIds.has(d.id));
            const doneRoots = visibleRoots.filter((d) => d.completed);
            const activeGroupCount = [impRoots, inProgRoots, pendingRoots, doneRoots].filter((g) => g.length > 0).length;
            if (activeGroupCount <= 1) {
              return renderGroupWithArrows(visibleRoots);
            }
            let out = '';
            if (impRoots.length > 0) {
              out += `<div class="sb-proj-grp-divider is-important"><span class="sb-grp-dot"></span><span>중요 업무</span><span class="sb-grp-cnt">${impRoots.length}</span></div>` + renderGroupWithArrows(impRoots);
            }
            if (inProgRoots.length > 0) {
              out += `<div class="sb-proj-grp-divider is-active"><span class="sb-grp-dot"></span><span>진행 중 · 일정 배정</span><span class="sb-grp-cnt">${inProgRoots.length}</span></div>` + renderGroupWithArrows(inProgRoots);
            }
            if (pendingRoots.length > 0) {
              out += `<div class="sb-proj-grp-divider is-pending"><span class="sb-grp-dot"></span><span>미진행 · 대기</span><span class="sb-grp-cnt">${pendingRoots.length}</span></div>` + renderGroupWithArrows(pendingRoots);
            }
            if (doneRoots.length > 0) {
              out += `<div class="sb-proj-grp-divider is-done"><span class="sb-grp-dot"></span><span>완료됨</span><span class="sb-grp-cnt">${doneRoots.length}</span></div>` + renderGroupWithArrows(doneRoots);
            }
            return out;
          })()}
        </div>

        ${recs.length > 0 ? `
          <div class="sb-reuse-rec-box sb-reuse-rec-bottom">
            <div class="sb-reuse-rec-head">♻️ 재사용 추천 (인용수 높은 순)</div>
            <div class="sb-reuse-rec-grid">
              ${recs.map(({ doc: rdoc, project: rproj, citations }) => `
                <div class="sb-reuse-rec-item">
                  <div class="sb-reuse-rec-info">
                    <strong>${esc(rdoc.name.replace(/\.md$/i, ''))}</strong>
                    <span>${esc(Store.getParaCode(rproj))} ${esc(rproj.name)} · ${getResultSubtypeLabel(rdoc.resultSubtype)} · 📎 인용 ${Number(citations ?? Store.getDeliverableCitationCount(rdoc.id))}회</span>
                  </div>
                  <button type="button" class="sb-mini-accent" data-reuse-doc="${esc(rdoc.id)}">＋ 불러오기</button>
                </div>
              `).join('')}
            </div>
          </div>
        ` : ''}
      `;

      // Bind Sub-Project expand/collapse (+/−), inline sub-doc open, and enter sub-project
      container.querySelectorAll('[data-toggle-subproj]').forEach((btn) => {
        btn.addEventListener('click', (e) => {
          e.stopPropagation();
          const cid = btn.dataset.toggleSubproj;
          if (!cid) return;
          if (expandedSubProjIds.has(cid)) expandedSubProjIds.delete(cid);
          else expandedSubProjIds.add(cid);
          rerender();
        });
      });
      container.querySelectorAll('[data-open-subdoc]').forEach((el) => {
        el.addEventListener('click', (e) => {
          e.stopPropagation();
          const sd = Store.findNodeAndParent(el.dataset.openSubdoc)?.node;
          if (sd) {
            if (typeof hooks.launchItemDirectly === 'function') hooks.launchItemDirectly(sd);
            else hooks.openCardPropertiesModal?.(sd, rerender);
          }
        });
      });
      container.querySelectorAll('[data-open-subproj]').forEach((cardEl) => {
        cardEl.addEventListener('click', (e) => {
          if (e.target.closest('[data-toggle-subproj], [data-unnest-subproj]')) return;
          const cid = cardEl.dataset.openSubproj;
          if (cid && ctx.canvas) {
            renderProjectDetailView(ctx.canvas, cid, { onBack: ctx.onBack, onOpenProjectModal: ctx.onOpenProjectModal });
          }
        });
      });
      container.querySelectorAll('[data-unnest-subproj]').forEach((btn) => {
        btn.addEventListener('click', (e) => {
          e.stopPropagation();
          const cid = btn.dataset.unnestSubproj;
          const cp = Store.findParaEntity(cid);
          if (!cp) return;
          Store.setProjectParent(cid, '');
          hooks.saveAndRender();
          hooks.showToast(`⤴ "${cp.name}" 하위 프로젝트가 최상위(Lv.1)로 분리되었습니다.`);
          rerender();
        });
      });

      // Bind Filters & View Options
      container.querySelectorAll('[data-role-filter]').forEach((btn) => {
        btn.addEventListener('click', () => {
          cardRoleFilter = btn.dataset.roleFilter || 'all';
          openActionMenuDocId = null;
          rerender();
        });
      });

      $('sb-pw-sort-sel')?.addEventListener('change', (e) => {
        cardSortMode = e.target.value || 'smart';
        saveCardSortMode();
        rerender();
      });

      // L1 Card Drag-and-Drop Vertical Reorder
      let dragL1CardId = null;
      const clearL1DropHints = () => {
        container.querySelectorAll('[data-l1-drag]').forEach((el) => {
          el.classList.remove('is-dragging', 'is-drop-before', 'is-drop-after');
        });
      };
      container.querySelectorAll('[data-l1-drag]').forEach((rowEl) => {
        const cid = rowEl.dataset.l1Drag;
        if (!cid) return;
        rowEl.addEventListener('dragstart', (e) => {
          dragL1CardId = cid;
          rowEl.classList.add('is-dragging');
          e.dataTransfer.effectAllowed = 'move';
        });
        rowEl.addEventListener('dragend', () => {
          dragL1CardId = null;
          clearL1DropHints();
        });
        rowEl.addEventListener('dragover', (e) => {
          if (!dragL1CardId || dragL1CardId === cid) return;
          e.preventDefault();
          clearL1DropHints();
          const rect = rowEl.getBoundingClientRect();
          const isTop = (e.clientY - rect.top) < (rect.height / 2);
          rowEl.classList.add(isTop ? 'is-drop-before' : 'is-drop-after');
          rowEl.dataset.l1DropPos = isTop ? 'before' : 'after';
        });
        rowEl.addEventListener('dragleave', () => {
          rowEl.classList.remove('is-drop-before', 'is-drop-after');
        });
        rowEl.addEventListener('drop', (e) => {
          e.preventDefault();
          const pos = rowEl.dataset.l1DropPos || 'after';
          const draggedId = dragL1CardId;
          dragL1CardId = null;
          clearL1DropHints();
          if (!draggedId || draggedId === cid) return;
          const orderedIds = visibleRoots.map((d) => d.id).filter((id) => id !== draggedId);
          const targetIdx = orderedIds.indexOf(cid);
          if (targetIdx < 0) return;
          orderedIds.splice(pos === 'before' ? targetIdx : targetIdx + 1, 0, draggedId);
          orderedIds.forEach((id, idx) => {
            const node = Store.findNodeAndParent(id)?.node;
            if (node) {
              node.manualOrder = (idx + 1) * 10;
              Store.touchNode(node);
            }
          });
          if (cardSortMode === 'group') {
            const draggedNode = Store.findNodeAndParent(draggedId)?.node;
            const targetNode = Store.findNodeAndParent(cid)?.node;
            if (draggedNode && targetNode) {
              draggedNode.customGroup = targetNode.customGroup || '';
            }
          } else {
            cardSortMode = 'manual';
            saveCardSortMode();
          }
          Store.persistFS();
          hooks.saveAndRender();
          rerender();
        });
      });
      $('sb-pw-hide-done')?.addEventListener('change', (e) => {
        try { localStorage.setItem(HIDE_DONE_KEY, e.target.checked ? '1' : '0'); } catch (_) {}
        rerender();
      });
      $('sb-pd-view-opts-btn')?.addEventListener('click', (e) => {
        e.stopPropagation();
        showViewOptsMenu = !showViewOptsMenu;
        rerender();
      });
      container.querySelectorAll('[data-vopt-key]').forEach((chk) => {
        chk.addEventListener('change', () => {
          cardViewOpts[chk.dataset.voptKey] = chk.checked;
          saveCardViewOpts();
          rerender();
        });
      });

      // Bind linked requirement / reference quick-jump chips under each card
      container.querySelectorAll('[data-jump-req]').forEach((b) => {
        b.addEventListener('click', (e) => {
          e.stopPropagation();
          openRequirementEditorModal(proj.id, b.dataset.jumpReq, rerender);
        });
      });
      container.querySelectorAll('[data-jump-ref]').forEach((b) => {
        b.addEventListener('click', (e) => {
          e.stopPropagation();
          const refDoc = Store.findNodeAndParent(b.dataset.jumpRef)?.node;
          if (refDoc) {
            if (typeof hooks.launchItemDirectly === 'function') hooks.launchItemDirectly(refDoc);
            else hooks.openCardPropertiesModal?.(refDoc, rerender);
          }
        });
      });

      // Bind Card Row Actions
      container.querySelectorAll('.sb-tree-card-row[data-doc-id]').forEach((row) => {
        const doc = Store.findNodeAndParent(row.dataset.docId)?.node;
        if (!doc) return;

        row.querySelector('[data-act="toggle-sub"]')?.addEventListener('click', () => {
          if (collapsedCardIds.has(doc.id)) collapsedCardIds.delete(doc.id);
          else collapsedCardIds.add(doc.id);
          rerender();
        });

        row.querySelector('[data-act="open-md"]')?.addEventListener('click', () => {
          if (typeof hooks.launchItemDirectly === 'function') hooks.launchItemDirectly(doc);
          else hooks.openCardPropertiesModal?.(doc, rerender);
        });

        row.querySelector('[data-act="cycle-role"]')?.addEventListener('click', () => {
          const next = nextRoleCode(Store.getCardRole(doc));
          Store.setCardRole(doc, next);
          hooks.saveAndRender();
          hooks.showToast(`카드 유형이 ${next}(${getRoleMeta(next).label})로 변경되었습니다.`);
          rerender();
        });

        row.querySelector('[data-act="toggle-menu"]')?.addEventListener('click', (e) => {
          e.stopPropagation();
          openActionMenuDocId = openActionMenuDocId === doc.id ? null : doc.id;
          rerender();
        });

        row.querySelector('[data-act="difficulty"]')?.addEventListener('change', (e) => {
          Store.setCardDifficulty(doc, e.target.value);
          hooks.saveAndRender();
          rerender();
        });

        row.querySelector('[data-act="subtype"]')?.addEventListener('change', (e) => {
          Store.setCardResultSubtype(doc, e.target.value);
          hooks.saveAndRender();
          rerender();
        });

        const cardBlockEl = row.closest('.sb-tree-card-block') || row;
        cardBlockEl.querySelectorAll('[data-rm-tag]').forEach((rmBtn) => {
          rmBtn.addEventListener('click', (e) => {
            e.stopPropagation();
            const targetTag = rmBtn.dataset.rmTag;
            const nextTags = Store.getCardTags(doc).filter((t) => t !== targetTag);
            Store.setCardTags(doc, nextTags);
            hooks.saveAndRender();
            rerender();
          });
        });

        row.querySelector('[data-act="open-workspace"]')?.addEventListener('click', () => {
          openActionMenuDocId = null;
          if (typeof ctx.onOpenTaskDetail === 'function') ctx.onOpenTaskDetail(doc.id, 'cards');
          else global.BrainParaDashboard?.openTaskDetail?.(doc.id, 'cards');
        });

        row.querySelectorAll('[data-act="open"]').forEach((b) => {
          b.addEventListener('click', () => {
            openActionMenuDocId = null;
            if (typeof hooks.openCardPropertiesModal === 'function') hooks.openCardPropertiesModal(doc, rerender);
            else hooks.launchItemDirectly(doc);
          });
        });

        row.querySelector('[data-act="toggle-urgent"]')?.addEventListener('click', () => {
          openActionMenuDocId = null;
          const next = !doc.isUrgent;
          Store.setCardUrgent(doc, next);
          hooks.saveAndRender();
          hooks.showToast(next ? '🔥 긴급으로 표시했습니다.' : '긴급 표시를 해제했습니다.');
          rerender();
        });

        row.querySelector('[data-act="extract"]')?.addEventListener('click', (e) => {
          e.stopPropagation();
          hooks.openExtractModal?.(doc);
        });

        row.querySelector('[data-act="delete"]')?.addEventListener('click', (e) => {
          e.stopPropagation();
          const found = Store.findNodeAndParent(doc.id);
          if (found?.parent?.children) {
            Store.saveStateForUndo();
            found.parent.children = found.parent.children.filter((c) => c.id !== doc.id);
            Store.state.relations = (Store.state.relations || []).filter((r) => r.sourceId !== doc.id && r.targetId !== doc.id);
            Store.persistRelations();
            Store.logChange({ category: 'task', projectName: proj.name, message: `카드 삭제: "${doc.name}"` });
            hooks.saveAndRender();
            hooks.showToast(`"${doc.name.replace(/\.md$/i, '')}" 카드가 삭제되었습니다.`);
            rerender();
          }
        });

        row.querySelectorAll('[data-act="toggle-important"]').forEach((btn) => {
          btn.addEventListener('click', (e) => {
            e.stopPropagation();
            openActionMenuDocId = null;
            doc.isImportant = !doc.isImportant;
            Store.touchNode(doc);
            Store.persistFS();
            hooks.saveAndRender();
            hooks.showToast(doc.isImportant ? '⭐ 프로젝트 중요업무로 강조했습니다.' : '중요업무 지정을 해제했습니다.');
            rerender();
          });
        });

        row.querySelector('[data-act="toggle-notice"]')?.addEventListener('click', () => {
          openActionMenuDocId = null;
          const next = !doc.isProjectNotice;
          Store.setCardNotice(doc, next);
          hooks.saveAndRender();
          hooks.showToast(next ? '📢 프로젝트 상단 공지로 고정했습니다.' : '프로젝트 공지를 해제했습니다.');
          rerender();
        });

        row.querySelector('[data-act="toggle-core"]')?.addEventListener('click', () => {
          openActionMenuDocId = null;
          const next = !doc.isTodayCore;
          const ok = Store.setCardTodayCore(doc, next);
          if (!ok && next) {
            hooks.showToast('오늘의 핵심은 최대 3개까지만 등록할 수 있습니다.');
            rerender();
            return;
          }
          hooks.saveAndRender();
          hooks.showToast(next ? '★ 오늘의 핵심에 올렸습니다.' : '오늘의 핵심에서 내렸습니다.');
          rerender();
        });

        row.querySelector('[data-act="add-sub"]')?.addEventListener('click', () => {
          openActionMenuDocId = null;
          inlineSubParentId = inlineSubParentId === doc.id ? null : doc.id;
          collapsedCardIds.delete(doc.id);
          rerender();
          container.querySelector('.sb-sub-title-inp')?.focus();
        });

        row.querySelector('[data-act="edit-tags"]')?.addEventListener('click', () => {
          openActionMenuDocId = null;
          const cur = Store.getCardTags(doc).join(', ');
          const next = prompt('쉼표 또는 공백으로 구분된 태그를 입력하세요 (비우면 모두 삭제):', cur);
          if (next === null) return;
          Store.setCardTags(doc, next);
          hooks.saveAndRender();
          rerender();
        });

        row.querySelectorAll('[data-act="complete"]').forEach((btn) => {
          btn.addEventListener('click', () => {
            if (doc.completed) {
              doc.completed = false;
              doc.completedAt = 0;
              Store.touchNode(doc);
              hooks.saveAndRender();
              Store.notifyDocCompletionChanged?.(doc);
              rerender();
            } else if (Store.getCardRole(doc) === 'T') {
              openTaskCompletionModal(doc, proj.id);
            } else {
              doc.completed = true;
              doc.completedAt = Date.now();
              Store.touchNode(doc);
              hooks.saveAndRender();
              Store.notifyDocCompletionChanged?.(doc);
              rerender();
            }
          });
        });
      });

      // Bind Past Deliverable Reuse buttons
      container.querySelectorAll('[data-reuse-doc]').forEach((btn) => {
        btn.addEventListener('click', () => {
          const srcDoc = Store.findNodeAndParent(btn.dataset.reuseDoc)?.node;
          if (!srcDoc) return;
          Store.addRelation({ sourceId: srcDoc.id, targetId: proj.id, type: 'project', label: '재사용 인용' });
          const cnt = Store.incrementCardReuse(srcDoc.id);
          Store.logChange({
            category: 'relation',
            projectName: proj.name,
            message: `과거 산출물 재사용 불러오기: "${srcDoc.name}" (누적 ${cnt}회)`
          });
          hooks.saveAndRender();
          hooks.showToast(`♻️ "${srcDoc.name.replace(/\.md$/i, '')}" 프로젝트로 불러왔습니다! (재사용 ${cnt}회)`);
          rerender();
        });
      });

      // Bind inline sub-card form
      container.querySelector('.sb-inline-sub-form')?.addEventListener('submit', (e) => {
        e.preventDefault();
        const form = e.currentTarget;
        const parentDoc = Store.findNodeAndParent(form.dataset.subParent)?.node;
        const title = form.querySelector('.sb-sub-title-inp')?.value || '';
        const role = form.querySelector('.sb-sub-role-sel')?.value || 'T';
        const isCore = Boolean(form.querySelector('.sb-sub-core-chk')?.checked);
        const isUrgent = Boolean(form.querySelector('.sb-sub-urgent-chk')?.checked);
        if (!parentDoc || !title.trim()) return;
        inlineSubParentId = null;
        createProjectCard(proj, { title, role, isTodayCore: isCore, isUrgent, parentDoc });
        hooks.showToast(`↳ 하위 카드 "${title.trim()}" 추가됨`);
        rerender();
      });
      container.querySelector('[data-cancel-sub]')?.addEventListener('click', () => {
        inlineSubParentId = null;
        rerender();
      });

      // Same-day checkbox auto-fills today's start & end dates
      const sameDayChk = $('sb-pd-new-sameday');
      const startInp = $('sb-pd-new-start');
      const endInp = $('sb-pd-new-end');
      sameDayChk?.addEventListener('change', () => {
        if (sameDayChk.checked) {
          const today = getTodayYmd();
          if (startInp) startInp.value = today;
          if (endInp) endInp.value = today;
        }
      });

      // Bind bottom quick-add card/event form
      global.BrainProjectMention?.attach?.($('sb-pd-new-title'));
      $('sb-pd-add-card-form')?.addEventListener('submit', (e) => {
        e.preventDefault();
        const rawTitle = $('sb-pd-new-title')?.value || '';
        const mentionRes = global.BrainProjectMention?.extractProjectMentionsAndStrip
          ? global.BrainProjectMention.extractProjectMentionsAndStrip(rawTitle)
          : { cleanText: rawTitle, matchedProjects: [] };
        const dateRes = global.BrainProjectMention?.extractDateHashtagsAndStrip
          ? global.BrainProjectMention.extractDateHashtagsAndStrip(mentionRes.cleanText)
          : { cleanText: mentionRes.cleanText, startDate: '', endDate: '' };
        const title = dateRes.cleanText || rawTitle;
        const role = $('sb-pd-new-role')?.value || 'T';
        const taskKind = $('sb-pd-new-kind')?.value || 'general';
        const tagsRaw = $('sb-pd-new-tags')?.value || '';
        const isSameDay = Boolean($('sb-pd-new-sameday')?.checked);
        const today = getTodayYmd();
        const startDate = dateRes.startDate || (isSameDay ? today : ($('sb-pd-new-start')?.value || ''));
        const endDate = dateRes.endDate || (isSameDay ? today : ($('sb-pd-new-end')?.value || ''));
        const isTodayCore = Boolean($('sb-pd-new-core')?.checked);
        const isUrgent = Boolean($('sb-pd-new-urgent')?.checked);
        if (!title.trim()) return;
        if (startDate && endDate && endDate < startDate) {
          hooks.showToast('종료일은 시작일 이후여야 합니다.');
          return;
        }
        const createdDoc = createProjectCard(proj, { title, role, taskKind, tagsRaw, startDate, endDate, isTodayCore, isUrgent });
        if (createdDoc && mentionRes.matchedProjects.length > 0) {
          mentionRes.matchedProjects.forEach((mp) => {
            if (mp && mp.id !== proj.id) {
              Store.addRelation({ sourceId: createdDoc.id, targetId: mp.id, type: 'project', label: mp.name });
            }
          });
          Store.persistRelations?.();
        }
        hooks.showToast(`"${title.trim()}" 추가되었습니다.`);
        rerender();
      });

      $('sb-pd-add-memo-btn')?.addEventListener('click', () => {
        const titleInp = $('sb-pd-new-title');
        const rawTitle = String(titleInp?.value || '').trim();
        if (!rawTitle) {
          if ($('sb-pd-new-role')) $('sb-pd-new-role').value = 'N';
          titleInp?.focus();
          hooks.showToast('📝 메모 제목을 입력한 뒤 [메모 추가] 또는 Enter를 누르세요.');
          return;
        }
        const mentionRes = global.BrainProjectMention?.extractProjectMentionsAndStrip
          ? global.BrainProjectMention.extractProjectMentionsAndStrip(rawTitle)
          : { cleanText: rawTitle, matchedProjects: [] };
        const dateRes = global.BrainProjectMention?.extractDateHashtagsAndStrip
          ? global.BrainProjectMention.extractDateHashtagsAndStrip(mentionRes.cleanText)
          : { cleanText: mentionRes.cleanText, startDate: '', endDate: '' };
        const title = dateRes.cleanText || rawTitle;
        const tagsRaw = $('sb-pd-new-tags')?.value || '';
        const isSameDay = Boolean($('sb-pd-new-sameday')?.checked);
        const today = getTodayYmd();
        const startDate = dateRes.startDate || (isSameDay ? today : ($('sb-pd-new-start')?.value || ''));
        const endDate = dateRes.endDate || (isSameDay ? today : ($('sb-pd-new-end')?.value || ''));
        const createdDoc = createProjectCard(proj, { title, role: 'N', tagsRaw, startDate, endDate });
        if (createdDoc && mentionRes.matchedProjects.length > 0) {
          mentionRes.matchedProjects.forEach((mp) => {
            if (mp && mp.id !== proj.id) {
              Store.addRelation({ sourceId: createdDoc.id, targetId: mp.id, type: 'project', label: mp.name });
            }
          });
          Store.persistRelations?.();
        }
        hooks.showToast(`📝 "${title.trim()}" 메모가 프로젝트에 추가되었습니다.`);
        rerender();
      });
    }

    // ---- Tab 2: Unified Interactive Gantt Chart (Identical to Dashboard Gantt UI) ----
    function renderProjectGanttTab(container, proj, linkedDocs, rerender) {
      if (global.BrainParaDashboard && typeof global.BrainParaDashboard.renderUnifiedGantt === 'function') {
        container.innerHTML = `
          <div class="sb-card sb-gantt-widget-card">
            <div id="sb-proj-gantt-unified-host" class="sb-gantt-widget-host"></div>
          </div>
        `;
        const host = container.querySelector('#sb-proj-gantt-unified-host');
        global.BrainParaDashboard.renderUnifiedGantt(host, {
          mode: 'project',
          fixedProjectId: proj.id,
          title: `${proj.name} · 계층 간트차트 · 마일스톤 · 다음행동`,
          onChanged: rerender
        });
        return;
      }
      const todayYmd = getTodayYmd();
      const todayMs = parseYmdToDayMs(todayYmd);
      const datedDocs = linkedDocs
        .filter((d) => (d.startDate && d.endDate && parseYmdToDayMs(d.startDate) !== null && parseYmdToDayMs(d.endDate) !== null) || (Store.getCardRole(d) === 'M' && (d.endDate || d.startDate)))
        .sort((a, b) => (parseYmdToDayMs(a.startDate || a.endDate) || 0) - (parseYmdToDayMs(b.startDate || b.endDate) || 0));

      let minMs = todayMs - 2 * 86400000;
      let maxMs = todayMs + 14 * 86400000;
      datedDocs.forEach((d) => {
        const s = parseYmdToDayMs(d.startDate || d.endDate);
        const e = parseYmdToDayMs(d.endDate || d.startDate);
        const pe = parseYmdToDayMs(d.plannedEndDate);
        if (s && s < minMs) minMs = s - 86400000;
        if (e && e > maxMs) maxMs = e + 2 * 86400000;
        if (pe && pe > maxMs) maxMs = pe + 2 * 86400000;
      });
      const totalDays = Math.max(10, Math.round((maxMs - minMs) / 86400000) + 1);
      const todayPct = Math.max(0, Math.min(100, ((todayMs - minMs) / (totalDays * 86400000)) * 100));

      // Generate ~6 evenly spaced axis labels
      const tickCount = Math.min(8, totalDays);
      const ticksHtml = Array.from({ length: tickCount }).map((_, i) => {
        const ratio = i / Math.max(1, tickCount - 1);
        const tickMs = minMs + Math.round(ratio * (totalDays - 1)) * 86400000;
        return `<span class="sb-gantt-tick">${formatShortDate(formatDayMsToYmd(tickMs))}</span>`;
      }).join('');

      const rowsHtml = datedDocs.map((d) => {
        const isMs = Store.getCardRole(d) === 'M';
        const sStr = d.startDate || d.endDate;
        const eStr = d.endDate || d.startDate;
        const sMs = parseYmdToDayMs(sStr);
        const eMs = parseYmdToDayMs(eStr);
        const leftPct = Math.max(0, ((sMs - minMs) / (totalDays * 86400000)) * 100);
        const widthPct = Math.max(3, (((eMs - sMs) + 86400000) / (totalDays * 86400000)) * 100);
        const delayed = isCardDelayed(d);
        const extended = isCardExtended(d);
        const barCls = isMs
          ? 'is-milestone'
          : (d.completed ? 'is-done' : (delayed ? 'is-delayed' : (extended ? 'is-extended' : 'is-normal')));
        const statusTag = isMs
          ? '◆ 마일스톤'
          : (d.completed ? '완료' : (delayed ? '지연됨' : (extended ? '기간 연장됨' : '정상')));
        const cleanTitle = String(d.name || '').replace(/\.md$/i, '');
        const isEditing = editingGanttDocId === d.id;

        let plannedMarkerHtml = '';
        if (extended && d.plannedEndDate) {
          const pMs = parseYmdToDayMs(d.plannedEndDate);
          const pPct = Math.max(0, Math.min(100, (((pMs - minMs) + 86400000) / (totalDays * 86400000)) * 100));
          plannedMarkerHtml = `<div class="sb-gantt-planned-mark" style="left:${pPct}%" title="원래 계획 종료일: ${esc(d.plannedEndDate)}"></div>`;
        }

        return `
          <div class="sb-gantt-row" data-gdoc-id="${esc(d.id)}">
            <div class="sb-gantt-label">
              <div class="sb-gantt-label-top">
                <button type="button" class="sb-tc-title" data-gact="open">${isMs ? '◆ ' : ''}${esc(cleanTitle)}</button>
                <span class="sb-gantt-status-pill ${barCls}">${statusTag}</span>
              </div>
              <div class="sb-gantt-label-sub">
                <span>${isMs ? esc(eStr) : `${esc(sStr)} ~ ${esc(eStr)}`}</span>
                <button type="button" class="sb-empty-cta" data-gact="edit-period">기간 수정</button>
              </div>
            </div>
            <div class="sb-gantt-track" data-gact="edit-period" title="클릭하여 기간 수정">
              <div class="sb-gantt-today-line" style="left:${todayPct}%"></div>
              ${plannedMarkerHtml}
              ${isMs
                ? `<span class="sb-gantt-milestone" style="left:${Math.min(98, leftPct)}%" title="◆ ${esc(cleanTitle)} (${esc(eStr)})">◆</span>`
                : `<div class="sb-gantt-bar ${barCls}" style="left:${leftPct}%; width:${Math.min(100 - leftPct, widthPct)}%;"><span>${formatShortDate(sStr)}~${formatShortDate(eStr)}</span></div>`}
            </div>
          </div>
          ${isEditing ? `
            <form class="sb-gantt-edit-strip" data-gedit-id="${esc(d.id)}">
              <span class="sb-gantt-edit-name">${esc(cleanTitle)} 기간 조정:</span>
              <input type="date" class="sb-field-input sb-ge-start" value="${esc(d.startDate)}" required>
              <span>~</span>
              <input type="date" class="sb-field-input sb-ge-end" value="${esc(d.endDate)}" required>
              <button type="button" class="sb-btn-subtle" data-ge-extend="3">+3일 연장</button>
              <button type="button" class="sb-btn-subtle" data-ge-extend="7">+7일 연장</button>
              <button type="submit" class="sb-btn-primary-sm">저장</button>
              <button type="button" class="sb-btn-subtle" data-ge-cancel="1">취소</button>
            </form>
          ` : ''}
        `;
      }).join('');

      container.innerHTML = `
        <div class="sb-gantt-legend">
          <span class="sb-legend-item"><i class="sb-lg-dot is-normal"></i>정상 진행</span>
          <span class="sb-legend-item"><i class="sb-lg-dot is-delayed"></i>마감 지연 (기간 수정 필요)</span>
          <span class="sb-legend-item"><i class="sb-lg-dot is-extended"></i>기간 연장됨 (원래 계획 대비)</span>
          <span class="sb-legend-item"><i class="sb-lg-dot is-done"></i>완료</span>
          <span class="sb-legend-item"><i class="sb-lg-today"></i>오늘 (${todayYmd})</span>
        </div>

        ${datedDocs.length > 0 ? `
          <div class="sb-gantt-board">
            <div class="sb-gantt-head">
              <div class="sb-gantt-head-left">세부 이벤트 / 할일</div>
              <div class="sb-gantt-head-axis">${ticksHtml}</div>
            </div>
            ${rowsHtml}
          </div>
        ` : `<div class="sb-empty-line"><span>아직 기간이 입력된 세부 이벤트가 없습니다. 아래에서 기간과 함께 이벤트를 등록하면 간트차트가 표시됩니다.</span></div>`}

        <form class="sb-pd-add-event-box" id="sb-gantt-add-form">
          <div class="sb-pd-add-head">＋ 간트차트 세부 이벤트 / 일정 추가</div>
          <div class="sb-pd-add-grid-2">
            <input type="text" id="sb-ge-new-title" class="sb-field-input" placeholder="세부 이벤트 / 할일 이름" required>
            <label class="sb-date-field"><span>시작일</span><input type="date" id="sb-ge-new-start" class="sb-field-input" value="${todayYmd}" required></label>
            <label class="sb-date-field"><span>종료일</span><input type="date" id="sb-ge-new-end" class="sb-field-input" value="${addDaysYmd(todayYmd, 5)}" required></label>
            <button type="submit" class="sb-btn-primary-sm">＋ 일정 등록</button>
          </div>
        </form>
      `;

      container.querySelectorAll('.sb-gantt-row[data-gdoc-id]').forEach((row) => {
        const doc = Store.findNodeAndParent(row.dataset.gdocId)?.node;
        if (!doc) return;
        row.querySelector('[data-gact="open"]')?.addEventListener('click', (e) => {
          e.stopPropagation();
          if (typeof hooks.launchItemDirectly === 'function') hooks.launchItemDirectly(doc);
          else hooks.openCardPropertiesModal?.(doc, rerender);
        });
        row.querySelectorAll('[data-gact="edit-period"]').forEach((el) => {
          el.addEventListener('click', () => {
            editingGanttDocId = editingGanttDocId === doc.id ? null : doc.id;
            rerender();
          });
        });
      });

      const editForm = container.querySelector('.sb-gantt-edit-strip');
      if (editForm) {
        const doc = Store.findNodeAndParent(editForm.dataset.geditId)?.node;
        editForm.querySelectorAll('[data-ge-extend]').forEach((btn) => {
          btn.addEventListener('click', () => {
            const days = Number(btn.dataset.geExtend || 3);
            const endInp = editForm.querySelector('.sb-ge-end');
            if (endInp) endInp.value = addDaysYmd(endInp.value || todayYmd, days);
          });
        });
        editForm.querySelector('[data-ge-cancel]')?.addEventListener('click', () => {
          editingGanttDocId = null;
          rerender();
        });
        editForm.addEventListener('submit', (e) => {
          e.preventDefault();
          if (!doc) return;
          const s = editForm.querySelector('.sb-ge-start')?.value || '';
          const en = editForm.querySelector('.sb-ge-end')?.value || '';
          if (!s || !en || en < s) {
            hooks.showToast('종료일은 시작일 이후여야 합니다.');
            return;
          }
          Store.updateCardSchedule(doc, { startDate: s, endDate: en, preservePlannedEnd: true });
          editingGanttDocId = null;
          hooks.saveAndRender();
          hooks.showToast('📅 기간이 수정되어 간트차트에 반영되었습니다.');
          rerender();
        });
      }

      $('sb-gantt-add-form')?.addEventListener('submit', (e) => {
        e.preventDefault();
        const title = $('sb-ge-new-title')?.value || '';
        const startDate = $('sb-ge-new-start')?.value || '';
        const endDate = $('sb-ge-new-end')?.value || '';
        if (!title.trim() || !startDate || !endDate || endDate < startDate) {
          hooks.showToast('제목과 올바른 시작일~종료일을 입력해 주세요.');
          return;
        }
        createProjectCard(proj, { title, role: 'T', tagsRaw: '일정', startDate, endDate });
        hooks.showToast(`📅 이벤트 "${title.trim()}" 간트차트에 추가됨`);
        rerender();
      });
    }

    // ---- Tab 3: Project Risk Management (A/B/C Scenarios + Auto MD File) ----
    function renderProjectRisksTab(container, proj, rerender) {
      const risks = Array.isArray(proj.risks) ? proj.risks : [];
      const cntA = risks.filter((r) => r.level === 'A').length;
      const cntB = risks.filter((r) => r.level === 'B').length;
      const cntC = risks.filter((r) => r.level === 'C').length;
      const filtered = riskLevelFilter === 'all' ? risks : risks.filter((r) => r.level === riskLevelFilter);
      const sorted = [...filtered].sort((a, b) => 'ABC'.indexOf(a.level) - 'ABC'.indexOf(b.level));

      container.innerHTML = `
        <div class="sb-risk-topbar">
          <div class="sb-filter-group">
            <button type="button" class="sb-filter-chip${riskLevelFilter === 'all' ? ' active' : ''}" data-rlv="all">전체 (${risks.length})</button>
            <button type="button" class="sb-filter-chip is-risk-a${riskLevelFilter === 'A' ? ' active' : ''}" data-rlv="A">A등급 고위험 (${cntA})</button>
            <button type="button" class="sb-filter-chip is-risk-b${riskLevelFilter === 'B' ? ' active' : ''}" data-rlv="B">B등급 중위험 (${cntB})</button>
            <button type="button" class="sb-filter-chip is-risk-c${riskLevelFilter === 'C' ? ' active' : ''}" data-rlv="C">C등급 저위험 (${cntC})</button>
          </div>
          <button type="button" class="sb-btn-subtle" id="sb-open-risk-md-btn">${svg('doc', 14)} 리스크 MD 문서 열기</button>
        </div>

        <form class="sb-risk-form" id="sb-add-risk-form">
          <div class="sb-risk-form-grid">
            <input type="text" id="sb-risk-scenario" class="sb-field-input" placeholder="예상 시나리오 (예: 외부 API 응답 지연)" required>
            <select id="sb-risk-level" class="sb-field-select">
              <option value="A">A등급 — 고위험 (즉시 대응)</option>
              <option value="B" selected>B등급 — 중위험 (계획 필요)</option>
              <option value="C">C등급 — 저위험 (모니터링)</option>
            </select>
          </div>
          <div class="sb-risk-form-grid-2">
            <input type="text" id="sb-risk-desc" class="sb-field-input" placeholder="예상되는 리스크 영향 (예: 배포 일정 3일 이상 지연)" required>
            <input type="text" id="sb-risk-mitigation" class="sb-field-input" placeholder="대응 방안 / 플랜 B (예: 로컬 캐시 폴백 전환)">
            <button type="submit" class="sb-btn-primary-sm">＋ 리스크 등록 (MD 반영)</button>
          </div>
        </form>

        <div class="sb-risk-list">
          ${sorted.length > 0 ? sorted.map((r) => `
            <div class="sb-risk-card is-lv-${esc(r.level.toLowerCase())}" data-risk-id="${esc(r.id)}">
              <div class="sb-risk-card-head">
                <span class="sb-risk-grade-badge is-lv-${esc(r.level.toLowerCase())}">${esc(r.level)}등급</span>
                <strong class="sb-risk-scenario">${esc(r.scenario)}</strong>
                <div class="sb-risk-card-controls">
                  <select class="sb-field-select sb-risk-lv-sel" title="리스크 등급 변경">
                    <option value="A"${r.level === 'A' ? ' selected' : ''}>A등급</option>
                    <option value="B"${r.level === 'B' ? ' selected' : ''}>B등급</option>
                    <option value="C"${r.level === 'C' ? ' selected' : ''}>C등급</option>
                  </select>
                  <select class="sb-field-select sb-risk-st-sel" title="대응 상태 변경">
                    <option value="monitoring"${r.status === 'monitoring' ? ' selected' : ''}>모니터링</option>
                    <option value="mitigating"${r.status === 'mitigating' ? ' selected' : ''}>대응 중</option>
                    <option value="resolved"${r.status === 'resolved' ? ' selected' : ''}>해소됨</option>
                  </select>
                  <button type="button" class="sb-icon-btn-xs" data-risk-del="1" title="삭제">✕</button>
                </div>
              </div>
              <div class="sb-risk-body">
                <div><span class="sb-risk-lbl">예상 리스크:</span> ${esc(r.risk)}</div>
                ${r.mitigation ? `<div><span class="sb-risk-lbl">대응 방안:</span> ${esc(r.mitigation)}</div>` : ''}
              </div>
            </div>
          `).join('') : `<div class="sb-empty-line"><span>등록된 예상 리스크가 없습니다. 시나리오별 리스크를 A/B/C 등급으로 등록하면 마크다운(.md)으로 자동 관리됩니다.</span></div>`}
        </div>
      `;

      container.querySelectorAll('[data-rlv]').forEach((btn) => {
        btn.addEventListener('click', () => {
          riskLevelFilter = btn.dataset.rlv || 'all';
          rerender();
        });
      });

      $('sb-open-risk-md-btn')?.addEventListener('click', () => {
        const doc = syncProjectRiskMarkdownDoc(proj);
        hooks.saveAndRender();
        if (doc) hooks.launchItemDirectly(doc);
      });

      $('sb-add-risk-form')?.addEventListener('submit', (e) => {
        e.preventDefault();
        const scenario = $('sb-risk-scenario')?.value || '';
        const risk = $('sb-risk-desc')?.value || '';
        const level = $('sb-risk-level')?.value || 'B';
        const mitigation = $('sb-risk-mitigation')?.value || '';
        if (!scenario.trim() || !risk.trim()) return;
        Store.addProjectRisk(proj.id, { scenario, risk, level, mitigation });
        syncProjectRiskMarkdownDoc(proj);
        hooks.saveAndRender();
        hooks.showToast(`⚠️ ${level}등급 리스크가 등록되고 MD 문서에 동기화되었습니다.`);
        rerender();
      });

      container.querySelectorAll('.sb-risk-card[data-risk-id]').forEach((card) => {
        const rid = card.dataset.riskId;
        card.querySelector('.sb-risk-lv-sel')?.addEventListener('change', (e) => {
          Store.updateProjectRisk(proj.id, rid, { level: e.target.value });
          syncProjectRiskMarkdownDoc(proj);
          hooks.saveAndRender();
          rerender();
        });
        card.querySelector('.sb-risk-st-sel')?.addEventListener('change', (e) => {
          Store.updateProjectRisk(proj.id, rid, { status: e.target.value });
          syncProjectRiskMarkdownDoc(proj);
          hooks.saveAndRender();
          rerender();
        });
        card.querySelector('[data-risk-del]')?.addEventListener('click', () => {
          Store.deleteProjectRisk(proj.id, rid);
          syncProjectRiskMarkdownDoc(proj);
          hooks.saveAndRender();
          rerender();
        });
      });
    }

    // ---- Reusable Task Types (할일 종류 & 기본 MD 템플릿) Manager ----
    function renderTaskTypesManagerSection(host, onChanged) {
      if (!host || !Store.getTaskTypes) return;
      const types = Store.getTaskTypes();
      let editingId = '';
      const draw = () => {
        const curTypes = Store.getTaskTypes();
        const editObj = editingId ? curTypes.find((t) => t.id === editingId) : null;
        host.innerHTML = `
          <div class="sb-ttm-box">
            <div class="sb-ttm-head">
              <div>
                <strong>🏷️ 할일 종류별 기본 템플릿 관리</strong>
                <span class="sb-muted-sm">할일 생성·편집 시 종류를 선택하면 연결된 기본 MD 템플릿이 자동 적용됩니다.</span>
              </div>
              <button type="button" class="sb-btn-subtle" data-ttm-new="1">＋ 새 할일 종류</button>
            </div>
            <div class="sb-ttm-grid">
              ${curTypes.map((t) => `
                <div class="sb-ttm-card${editingId === t.id ? ' is-editing' : ''}" data-ttm-id="${esc(t.id)}">
                  <div class="sb-ttm-card-top">
                    <span><b>${esc(t.icon || '🏷️')} ${esc(t.name)}</b>${t.isBuiltIn ? '' : ' <em class="sb-ttm-custom">커스텀</em>'}</span>
                    <div class="sb-ttm-acts">
                      <button type="button" class="sb-mini-ghost" data-ttm-edit="${esc(t.id)}">편집</button>
                      ${(!t.isBuiltIn || t.isCustomized) ? `<button type="button" class="sb-icon-btn-xs" data-ttm-del="${esc(t.id)}" title="${t.isBuiltIn ? '기본값으로 복원' : '삭제'}">${t.isBuiltIn ? '↺' : '✕'}</button>` : ''}
                    </div>
                  </div>
                  <pre class="sb-tpl-preview">${esc(String(t.template || '').slice(0, 150))}</pre>
                </div>
              `).join('')}
            </div>
            ${(editingId === '__NEW__' || editObj) ? `
              <form class="sb-ttm-editor" id="sb-ttm-form">
                <div class="sb-pd-add-head">${editObj ? `✏️ "${esc(editObj.name)}" 템플릿 수정` : '＋ 새 할일 종류 · 기본 템플릿 추가'}</div>
                <div class="sb-ttm-form-row">
                  <input type="text" id="sb-ttm-icon" class="sb-field-input" style="width:64px; text-align:center;" value="${esc(editObj?.icon || '🏷️')}" placeholder="아이콘">
                  <input type="text" id="sb-ttm-name" class="sb-field-input" style="flex:1;" value="${esc(editObj?.name || '')}" placeholder="종류 이름 (예: 고객 대응, 디자인 시안)" required>
                </div>
                <textarea id="sb-ttm-tpl" rows="6" class="sb-field-textarea" placeholder="# {{제목}}&#10;&#10;- 작성일: {{날짜}}&#10;- 상위: {{프로젝트}}&#10;&#10;## 체크리스트&#10;- [ ] " required>${esc(editObj?.template || '# {{제목}}\n\n- **일자**: {{날짜}}\n- **상위**: {{프로젝트}}\n\n## 핵심 목표\n- \n\n## 실행 체크리스트\n- [ ] \n')}</textarea>
                <div class="sb-qm-foot">
                  <span class="sb-muted-sm">사용 가능 변수: <code>{{제목}}</code> <code>{{날짜}}</code> <code>{{프로젝트}}</code></span>
                  <div style="display:flex; gap:6px;">
                    <button type="button" class="sb-btn-subtle" id="sb-ttm-cancel">취소</button>
                    <button type="submit" class="sb-btn-primary-sm">💾 저장</button>
                  </div>
                </div>
              </form>
            ` : ''}
          </div>
        `;
        host.querySelector('[data-ttm-new]')?.addEventListener('click', () => {
          editingId = '__NEW__';
          draw();
        });
        host.querySelectorAll('[data-ttm-edit]').forEach((b) => {
          b.addEventListener('click', () => {
            editingId = b.dataset.ttmEdit || '';
            draw();
          });
        });
        host.querySelectorAll('[data-ttm-del]').forEach((b) => {
          b.addEventListener('click', () => {
            const id = b.dataset.ttmDel;
            Store.deleteTaskType(id);
            if (editingId === id) editingId = '';
            hooks.showToast('할일 종류 설정이 갱신되었습니다.');
            draw();
            onChanged?.();
          });
        });
        host.querySelector('#sb-ttm-cancel')?.addEventListener('click', () => {
          editingId = '';
          draw();
        });
        host.querySelector('#sb-ttm-form')?.addEventListener('submit', (e) => {
          e.preventDefault();
          const icon = host.querySelector('#sb-ttm-icon')?.value || '🏷️';
          const name = host.querySelector('#sb-ttm-name')?.value || '';
          const template = host.querySelector('#sb-ttm-tpl')?.value || '';
          if (!name.trim()) return;
          Store.saveTaskType({
            id: editObj ? editObj.id : '',
            name,
            icon,
            template
          });
          editingId = '';
          hooks.showToast(`🏷️ "${name.trim()}" 기본 템플릿이 저장되었습니다.`);
          draw();
          onChanged?.();
        });
      };
      draw();
    }

    // ---- Tab 4: Global & Project MD Template Manager ----
    function renderProjectTemplatesTab(container, proj, rerender) {
      const globals = Store.getGlobalTemplates();
      const projTpls = Array.isArray(proj.templates) ? proj.templates : [];

      const renderTplList = (list, scope) => {
        if (list.length === 0) {
          return `<div class="sb-empty-line"><span>등록된 ${scope === 'project' ? '전용' : '글로벌'} 템플릿이 없습니다.</span></div>`;
        }
        return list.map((t) => `
          <div class="sb-tpl-card" data-tpl-scope="${scope}" data-tpl-id="${esc(t.id)}">
            <div class="sb-tpl-card-head">
              <strong>${esc(t.name)}</strong>
              <button type="button" class="sb-icon-btn-xs" data-tpl-del="1" title="삭제">✕</button>
            </div>
            <pre class="sb-tpl-preview">${esc(String(t.content || '').slice(0, 220))}</pre>
          </div>
        `).join('');
      };

      container.innerHTML = `
        <div id="sb-pd-task-types-host"></div>

        <form class="sb-tpl-form" id="sb-add-tpl-form" style="margin-top:16px;">
          <div class="sb-pd-add-head">＋ 새 외부처리 MD 템플릿 추가 (변수: <code>{{제목}}</code>, <code>{{날짜}}</code>, <code>{{프로젝트}}</code>)</div>
          <div class="sb-risk-form-grid">
            <input type="text" id="sb-tpl-name" class="sb-field-input" placeholder="템플릿 이름 (예: 주간 고객사 메일 회신 양식)" required>
            <select id="sb-tpl-scope" class="sb-field-select">
              <option value="project">이 항목 전용 (${esc(proj.name)})</option>
              <option value="global">글로벌 템플릿 (모든 할일 공용)</option>
            </select>
          </div>
          <textarea id="sb-tpl-content" rows="5" class="sb-field-textarea" placeholder="# {{제목}}&#10;&#10;- 날짜: {{날짜}}&#10;- 상위: {{프로젝트}}&#10;&#10;## 처리 내용&#10;- " required></textarea>
          <div class="sb-qm-foot">
            <span class="sb-page-sub" style="margin:0;">할일 완료 시 [외부처리] 메모장에서 바로 선택해 사용할 수 있습니다.</span>
            <button type="submit" class="sb-btn-primary-sm">＋ 템플릿 저장</button>
          </div>
        </form>

        <div class="sb-tpl-columns">
          <div>
            <h3 class="sb-tpl-col-title">전용 템플릿 (${projTpls.length})</h3>
            ${renderTplList(projTpls, 'project')}
          </div>
          <div>
            <h3 class="sb-tpl-col-title">글로벌 템플릿 (${globals.length})</h3>
            ${renderTplList(globals, 'global')}
          </div>
        </div>
      `;

      renderTaskTypesManagerSection($('sb-pd-task-types-host'), () => {});

      $('sb-add-tpl-form')?.addEventListener('submit', (e) => {
        e.preventDefault();
        const name = $('sb-tpl-name')?.value || '';
        const scope = $('sb-tpl-scope')?.value || 'project';
        const content = $('sb-tpl-content')?.value || '';
        if (!name.trim() || !content.trim()) return;
        if (scope === 'project') {
          Store.saveProjectTemplate(proj.id, { name, content });
        } else {
          Store.saveGlobalTemplate({ name, content });
        }
        hooks.saveAndRender();
        hooks.showToast(`📝 "${name.trim()}" 템플릿이 저장되었습니다.`);
        rerender();
      });

      container.querySelectorAll('.sb-tpl-card').forEach((card) => {
        card.querySelector('[data-tpl-del]')?.addEventListener('click', () => {
          const scope = card.dataset.tplScope;
          const tid = card.dataset.tplId;
          if (scope === 'project') Store.deleteProjectTemplate(proj.id, tid);
          else Store.deleteGlobalTemplate(tid);
          hooks.saveAndRender();
          rerender();
        });
      });
    }

    // ---- Tab: Project Next Actions (현재 수행중 할일 + 상황/시간/에너지 필터 + 누락 대기) ----
    function renderProjectNextActionsTab(container, proj, linkedDocs, rerender) {
      Store.syncOverdueTasksToWaiting();
      const opts = Store.state.gtdTagOptions || { contexts: ['@PC', '@폰', '@외출', '@집'], times: ['@15분', '@30분', '@1시간', '@2시간'], energies: ['@높음', '@중간', '@낮음'] };
      const runningTasks = linkedDocs.filter((d) => Store.isTaskCurrentlyRunning(d));
      const allTasks = linkedDocs.filter((d) => !d.completed && Store.getCardRole(d) === 'T');
      const missedTasks = Store.getProjectOverdueMissedTasks(proj.id, hooks.isItemVisible);
      const entries = Store.getProjectNextActionEntries(proj.id, hooks.isItemVisible).filter((e) => {
        if (projNaCtx !== 'all' && e.context !== projNaCtx) return false;
        if (projNaTime !== 'all' && e.time !== projNaTime) return false;
        if (projNaEnergy !== 'all' && e.energy !== projNaEnergy) return false;
        return true;
      });

      const mkTagRow = (lbl, grp, list, cur, attr) => `
        <div class="sb-gtd-filter-row">
          <span class="sb-gtd-flbl">${lbl}</span>
          <div class="sb-filter-group">
            <button type="button" class="sb-filter-chip${cur === 'all' ? ' active' : ''}" ${attr}="all">전체</button>
            ${list.map((t) => `<button type="button" class="sb-filter-chip${cur === t ? ' active' : ''}" ${attr}="${esc(t)}">${esc(t)}</button>`).join('')}
            <button type="button" class="sb-filter-chip sb-add-tag-chip" data-pna-addtag="${grp}">＋ 추가</button>
          </div>
        </div>
      `;

      container.innerHTML = `
        <div class="sb-gtd-filter-box">
          ${mkTagRow('상황', 'contexts', opts.contexts || [], projNaCtx, 'data-pctx')}
          ${mkTagRow('허용 시간', 'times', opts.times || [], projNaTime, 'data-ptime')}
          ${mkTagRow('인지적 부하', 'energies', opts.energies || [], projNaEnergy, 'data-penergy')}
        </div>

        <div class="sb-pna-section">
          <h3 class="sb-tpl-col-title">🔥 현재 수행 중인 할일 (${runningTasks.length}건 · 오늘 날짜와 기간 일치)</h3>
          ${runningTasks.length === 0
            ? `<div class="sb-empty-line"><span>오늘 수행 기간에 해당하는 할일이 없습니다. 할일에 시작일~종료일을 지정해 보세요.</span></div>`
            : runningTasks.map((t) => `
              <div class="sb-running-task-box" data-rtask="${esc(t.id)}">
                <div class="sb-rtask-head">
                  <strong>${esc(t.name.replace(/\.md$/i, ''))}</strong>
                  <span class="sb-period-pill">${formatShortDate(t.startDate)}~${formatShortDate(t.endDate)}</span>
                </div>
                <form class="sb-rtask-na-form">
                  <input type="text" class="sb-field-input sb-rtna-txt" placeholder="이 할일의 다음 액션 입력 (예: 시안 피드백 메일 발송)" required>
                  <select class="sb-field-select sb-rtna-ctx">${(opts.contexts || []).map((c) => `<option value="${esc(c)}">${esc(c)}</option>`).join('')}</select>
                  <select class="sb-field-select sb-rtna-time">${(opts.times || []).map((tm) => `<option value="${esc(tm)}">${esc(tm)}</option>`).join('')}</select>
                  <select class="sb-field-select sb-rtna-en">${(opts.energies || []).map((en) => `<option value="${esc(en)}">${esc(en)}</option>`).join('')}</select>
                  <button type="submit" class="sb-btn-primary-sm">＋ 다음 행동</button>
                </form>
              </div>
            `).join('')}
        </div>

        <div class="sb-pna-section">
          <h3 class="sb-tpl-col-title">🎯 프로젝트 다음 행동 목록 (${entries.length}건)</h3>
          ${entries.length === 0
            ? `<div class="sb-empty-line"><span>필터에 해당하는 다음 행동이 없습니다.</span></div>`
            : `<div class="sb-na-item-list">
                ${entries.map((it) => `
                  <div class="sb-na-row" data-pna-doc="${esc(it.doc.id)}" data-pna-id="${esc(it.id)}" data-pna-kind="${it.kind}">
                    <button type="button" class="sb-checkbox-box" data-pna-done="1" title="완료">${svg('check', 11)}</button>
                    <div class="sb-na-row-main">
                      <div class="sb-na-text">${esc(it.text)} ${it.isRunningTask ? `<span class="sb-running-pill">현재 수행중</span>` : ''}</div>
                      <div class="sb-na-meta">할일: ${esc(it.doc.name.replace(/\.md$/i, ''))}</div>
                    </div>
                    <div class="sb-na-tags">
                      <span class="sb-gtd-tag is-ctx">${esc(it.context)}</span>
                      <span class="sb-gtd-tag is-time">${esc(it.time)}</span>
                      <span class="sb-gtd-tag is-en">${esc(it.energy)}</span>
                    </div>
                  </div>
                `).join('')}
              </div>`}
        </div>

        ${allTasks.length > 0 ? `
          <form class="sb-pd-add-event-box" id="sb-pna-quick-form">
            <div class="sb-pd-add-head">＋ 프로젝트 할일에 다음 행동 바로 등록</div>
            <div class="sb-pd-add-grid-2">
              <select id="sb-pna-target-doc" class="sb-field-select">
                ${allTasks.map((t) => `<option value="${esc(t.id)}">${esc(t.name.replace(/\.md$/i, ''))}</option>`).join('')}
              </select>
              <input type="text" id="sb-pna-text" class="sb-field-input" placeholder="구체적 다음 행동..." required>
              <select id="sb-pna-ctx" class="sb-field-select">${(opts.contexts || []).map((c) => `<option value="${esc(c)}">${esc(c)}</option>`).join('')}</select>
              <select id="sb-pna-time" class="sb-field-select">${(opts.times || []).map((tm) => `<option value="${esc(tm)}">${esc(tm)}</option>`).join('')}</select>
              <select id="sb-pna-en" class="sb-field-select">${(opts.energies || []).map((en) => `<option value="${esc(en)}">${esc(en)}</option>`).join('')}</select>
              <button type="submit" class="sb-btn-primary-sm">＋ 추가</button>
            </div>
          </form>
        ` : ''}

        ${missedTasks.length > 0 ? `
          <div class="sb-pna-section sb-overdue-box">
            <h3 class="sb-tpl-col-title" style="color:var(--danger);">⚠️ 수행일 누락 → 대기 목록 이동됨 (${missedTasks.length}건)</h3>
            ${missedTasks.map((d) => `
              <div class="sb-inbox-full-row is-overdue-row" data-mdoc="${esc(d.id)}">
                <div class="sb-inbox-item-text">
                  <div class="sb-inbox-item-title">${esc(d.name.replace(/\.md$/i, ''))}</div>
                  <div class="sb-inbox-item-snippet">원래 마감일: ${esc(d.endDate)}</div>
                </div>
                <button type="button" class="sb-btn-subtle" data-mact="resched">마감 +3일 재설정 & 복귀</button>
              </div>
            `).join('')}
          </div>
        ` : ''}
      `;

      container.querySelectorAll('[data-pctx]').forEach((b) => b.addEventListener('click', () => { projNaCtx = b.dataset.pctx; rerender(); }));
      container.querySelectorAll('[data-ptime]').forEach((b) => b.addEventListener('click', () => { projNaTime = b.dataset.ptime; rerender(); }));
      container.querySelectorAll('[data-penergy]').forEach((b) => b.addEventListener('click', () => { projNaEnergy = b.dataset.penergy; rerender(); }));
      container.querySelectorAll('[data-pna-addtag]').forEach((b) => b.addEventListener('click', () => {
        const val = prompt('추가할 태그를 입력하세요 (예: @카페, @45분, @최상):');
        if (!val || !val.trim()) return;
        Store.addCustomGtdTag(b.dataset.pnaAddtag, val);
        rerender();
      }));

      container.querySelectorAll('.sb-running-task-box').forEach((box) => {
        const doc = Store.findNodeAndParent(box.dataset.rtask)?.node;
        box.querySelector('.sb-rtask-na-form')?.addEventListener('submit', (e) => {
          e.preventDefault();
          if (!doc) return;
          Store.addNextActionToDoc(doc, {
            text: box.querySelector('.sb-rtna-txt')?.value || '',
            context: box.querySelector('.sb-rtna-ctx')?.value || '@PC',
            time: box.querySelector('.sb-rtna-time')?.value || '@30분',
            energy: box.querySelector('.sb-rtna-en')?.value || '@중간'
          });
          hooks.saveAndRender();
          rerender();
        });
      });

      $('sb-pna-quick-form')?.addEventListener('submit', (e) => {
        e.preventDefault();
        const doc = Store.findNodeAndParent($('sb-pna-target-doc')?.value)?.node;
        if (!doc) return;
        Store.addNextActionToDoc(doc, {
          text: $('sb-pna-text')?.value || '',
          context: $('sb-pna-ctx')?.value || '@PC',
          time: $('sb-pna-time')?.value || '@30분',
          energy: $('sb-pna-en')?.value || '@중간'
        });
        hooks.saveAndRender();
        rerender();
      });

      container.querySelectorAll('.sb-na-row[data-pna-doc]').forEach((row) => {
        const doc = Store.findNodeAndParent(row.dataset.pnaDoc)?.node;
        row.querySelector('[data-pna-done]')?.addEventListener('click', () => {
          if (!doc) return;
          if (row.dataset.pnaKind === 'sub-action') {
            Store.toggleNextActionOnDoc(doc, row.dataset.pnaId);
            hooks.saveAndRender();
          } else {
            doc.completed = true; doc.completedAt = Date.now(); doc.gtdStatus = 'done'; Store.touchNode(doc);
            hooks.saveAndRender();
            Store.notifyDocCompletionChanged?.(doc);
          }
          rerender();
        });
      });

      container.querySelectorAll('[data-mdoc]').forEach((row) => {
        const doc = Store.findNodeAndParent(row.dataset.mdoc)?.node;
        row.querySelector('[data-mact="resched"]')?.addEventListener('click', () => {
          if (!doc) return;
          Store.updateCardSchedule(doc, { endDate: addDaysYmd(getTodayYmd(), 3), preservePlannedEnd: true });
          doc.missedToWaiting = false;
          doc.gtdStatus = 'next';
          hooks.saveAndRender();
          rerender();
        });
      });
    }

    // ---- Tab: Requirements (5-Why MD Editor + Keep/Reduce/Drop Cycle) + Deliverables + Evaluation Criteria ----
    function bindReqModalOnce() {
      const modal = $('req-editor-modal');
      if (!modal || modal.dataset.bound === '1') return;
      modal.dataset.bound = '1';
      const close = () => { modal.style.display = 'none'; };
      $('rem-close-btn')?.addEventListener('click', close);
      $('rem-cancel-btn')?.addEventListener('click', close);
      modal.addEventListener('click', (e) => { if (e.target === modal) close(); });

      const saveCurrentReq = (advanceToNext = false) => {
        const proj = Store.findParaEntity(reqEditProjectId);
        if (!proj) return;
        Store.normalizeParaEntityFields(proj);
        const title = String($('rem-title-inp')?.value || '').trim() || '요구사항';
        const content = String($('rem-md-editor')?.value || '');
        const verdictEl = modal.querySelector('input[name="rem-verdict"]:checked');
        const verdict = verdictEl ? verdictEl.value : 'pending';

        let curIdx = proj.requirements.findIndex((r) => r.id === reqEditId);
        if (curIdx >= 0) {
          proj.requirements[curIdx] = { ...proj.requirements[curIdx], title, content, verdict, updatedAt: Date.now() };
        } else {
          const item = { id: `req-${Store.genId()}`, title, content, verdict, updatedAt: Date.now() };
          proj.requirements.push(item);
          reqEditId = item.id;
          curIdx = proj.requirements.length - 1;
        }
        Store.persistParaEntities();
        const vKo = { keep: '유지', reduce: '줄임', drop: '삭제(통과 못함)', pending: '보류' };
        Store.logChange({ category: 'requirement', projectName: proj.name, message: `요구사항 판정 [${vKo[verdict]}]: "${title}"` });
        hooks.saveAndRender();
        reqEditOnSave?.();

        if (advanceToNext) {
          const nextReq = proj.requirements.find((r, i) => i > curIdx && r.verdict === 'pending')
            || proj.requirements.find((r) => r.id !== reqEditId && r.verdict === 'pending');
          if (nextReq) {
            openRequirementEditorModal(proj.id, nextReq.id, reqEditOnSave);
            hooks.showToast(`다음 요구사항("${nextReq.title}")으로 이동했습니다.`);
            return;
          }
          hooks.showToast('모든 요구사항 판정 사이클을 완료했습니다! 산출물·평가 기준을 확인하세요.');
        } else {
          hooks.showToast(`요구사항 "${title}" 저장됨 (${vKo[verdict]})`);
        }
        close();
      };

      $('rem-save-btn')?.addEventListener('click', () => saveCurrentReq(false));
      $('rem-save-next-btn')?.addEventListener('click', () => saveCurrentReq(true));
    }

    function openRequirementEditorModal(projectId, reqId = null, onSave = null) {
      bindReqModalOnce();
      const proj = Store.findParaEntity(projectId);
      const modal = $('req-editor-modal');
      if (!proj || !modal) return;
      Store.normalizeParaEntityFields(proj);
      reqEditProjectId = projectId;
      reqEditId = reqId;
      reqEditOnSave = onSave;

      const existing = reqId ? proj.requirements.find((r) => r.id === reqId) : null;
      if ($('rem-proj-badge')) $('rem-proj-badge').textContent = `${Store.getParaCode(proj)} ${proj.name}`;
      if ($('rem-title-inp')) $('rem-title-inp').value = existing?.title || '';
      if ($('rem-md-editor')) {
        $('rem-md-editor').value = existing?.content || Store.createDefaultRequirementTemplate(existing?.title || '', proj.name);
      }
      const v = existing?.verdict || 'keep';
      modal.querySelectorAll('input[name="rem-verdict"]').forEach((r) => { r.checked = r.value === v; });
      modal.style.display = 'flex';
      setTimeout(() => $('rem-title-inp')?.focus(), 20);
    }

    function renderProjectRequirementsTab(container, proj, rerender) {
      Store.normalizeParaEntityFields(proj);
      const reqs = proj.requirements || [];
      const specs = proj.deliverableSpecs || [];
      const evals = proj.evaluationCriteria || [];
      const vBadge = {
        keep: `<span class="sb-comp-badge">유지 (본질 일치)</span>`,
        reduce: `<span class="sb-period-pill is-extended">줄임 (재작성)</span>`,
        drop: `<span class="sb-overdue-badge">삭제 (제외됨)</span>`,
        pending: `<span class="sb-status-pill is-hold">판정 대기</span>`
      };

      container.innerHTML = `
        <!-- 1. 요구사항 분석 (5-Why + 판정 빼기 사이클) -->
        <div class="sb-req-block">
          <div class="sb-card-head">
            <h3 class="sb-tpl-col-title" style="margin:0;">1. 요구사항 분석 (5-Why · 본질 요구 · 판정 빼기 사이클)</h3>
            <button type="button" class="sb-btn-primary-sm" id="sb-req-add-btn">＋ 요구사항 추가 (5-Why MD 편집창)</button>
          </div>
          ${reqs.length === 0
            ? `<div class="sb-empty-line"><span>등록된 요구사항이 없습니다. [＋ 요구사항 추가]를 눌러 5-Why 분석과 판정(유지/줄임/삭제)을 진행하세요.</span></div>`
            : `<div class="sb-req-list">
                ${reqs.map((r) => {
                  const linkedCards = Store.getCardsLinkedToRequirement(proj.id, r.id, hooks.isItemVisible);
                  const allProjDocs = Store.getProjectLinkedDocs(proj.id, hooks.isItemVisible);
                  const unlinkedDocs = allProjDocs.filter((d) => !linkedCards.some((lc) => lc.id === d.id));
                  return `
                    <div class="sb-req-card-wrap${r.verdict === 'drop' ? ' is-dropped' : ''}" data-req-id="${esc(r.id)}">
                      <div class="sb-req-row">
                        <div class="sb-req-main" data-ract="edit">
                          <strong>📋 ${esc(r.title)}</strong>
                          ${vBadge[r.verdict || 'pending']}
                          <span class="sb-muted-sm">연결 카드 ${linkedCards.length}건</span>
                        </div>
                        <div class="sb-flex-gap-xs">
                          <button type="button" class="sb-btn-subtle" data-ract="edit">5-Why MD 편집 · 판정</button>
                          <button type="button" class="sb-mini-icon-act is-del" data-ract="del">${svg('trash', 12)}</button>
                        </div>
                      </div>
                      <div class="sb-req-linked-cards">
                        ${linkedCards.map((c) => {
                          const rMeta = getRoleMeta(Store.getCardRole(c));
                          return `
                            <span class="sb-req-linked-chip">
                              <button type="button" class="sb-req-lc-open" data-req-open-card="${esc(c.id)}">
                                <span class="sb-role-pill-xs is-role-${rMeta.code.toLowerCase()}">${rMeta.label}</span>
                                <span>${esc(String(c.name || '').replace(/\.md$/i, ''))}</span>
                              </button>
                              <button type="button" class="sb-tag-rm" data-req-unlink-card="${esc(c.id)}" data-req-target="${esc(r.id)}" title="연결 해제">×</button>
                            </span>
                          `;
                        }).join('')}
                        ${unlinkedDocs.length > 0 ? `
                          <select class="sb-req-link-sel" data-req-link-sel="${esc(r.id)}">
                            <option value="">＋ 카드 연결...</option>
                            ${unlinkedDocs.map((d) => `<option value="${esc(d.id)}">[${getRoleMeta(Store.getCardRole(d)).label}] ${esc(String(d.name || '').replace(/\.md$/i, ''))}</option>`).join('')}
                          </select>
                        ` : ''}
                      </div>
                    </div>
                  `;
                }).join('')}
              </div>`}
        </div>

        <!-- 2. 예상 산출물 정의 -->
        <div class="sb-req-block">
          <h3 class="sb-tpl-col-title">2. 예상 산출물 정의 (프로젝트 완료 시 해당 파일 업로드)</h3>
          <div class="sb-req-list">
            ${specs.map((s) => `
              <div class="sb-req-row" data-spec-id="${esc(s.id)}">
                <span>📦 <strong>${esc(s.title)}</strong> ${(s.uploadedDocIds?.length || 0) > 0 ? `<span class="sb-comp-badge">업로드 ${s.uploadedDocIds.length}건</span>` : ''}</span>
                <button type="button" class="sb-mini-icon-act is-del" data-sdel="1">✕</button>
              </div>
            `).join('')}
          </div>
          <form class="sb-top3-quick-form" id="sb-spec-add-form">
            <input type="text" id="sb-spec-title-inp" class="sb-inline-input" placeholder="예상 산출물 이름 (예: 3쪽 이내 최종 보고서 PDF, 테스트 결과 시트)" required>
            <button type="submit" class="sb-btn-primary-sm">＋ 산출물 정의 추가</button>
          </form>
        </div>
      `;

      $('sb-req-add-btn')?.addEventListener('click', () => openRequirementEditorModal(proj.id, null, rerender));
      container.querySelectorAll('.sb-req-card-wrap[data-req-id]').forEach((wrap) => {
        const rid = wrap.dataset.reqId;
        wrap.querySelectorAll('[data-ract="edit"]').forEach((b) => b.addEventListener('click', () => openRequirementEditorModal(proj.id, rid, rerender)));
        wrap.querySelector('[data-ract="del"]')?.addEventListener('click', () => {
          proj.requirements = proj.requirements.filter((r) => r.id !== rid);
          Store.persistParaEntities();
          rerender();
        });
        wrap.querySelectorAll('[data-req-open-card]').forEach((b) => {
          b.addEventListener('click', () => {
            const cDoc = Store.findNodeAndParent(b.dataset.reqOpenCard)?.node;
            if (cDoc) {
              if (typeof hooks.launchItemDirectly === 'function') hooks.launchItemDirectly(cDoc);
              else hooks.openCardPropertiesModal?.(cDoc, rerender);
            }
          });
        });
        wrap.querySelectorAll('[data-req-unlink-card]').forEach((b) => {
          b.addEventListener('click', (e) => {
            e.stopPropagation();
            const cDoc = Store.findNodeAndParent(b.dataset.reqUnlinkCard)?.node;
            if (cDoc) {
              Store.toggleCardRequirementLink(cDoc, rid);
              hooks.saveAndRender();
              rerender();
            }
          });
        });
        wrap.querySelector('[data-req-link-sel]')?.addEventListener('change', (e) => {
          const docId = e.target.value;
          if (!docId) return;
          const cDoc = Store.findNodeAndParent(docId)?.node;
          if (cDoc) {
            Store.toggleCardRequirementLink(cDoc, rid);
            hooks.saveAndRender();
            hooks.showToast(`📋 "${cDoc.name.replace(/\.md$/i, '')}" 카드가 요구사항에 연결되었습니다.`);
            rerender();
          }
        });
      });

      $('sb-spec-add-form')?.addEventListener('submit', (e) => {
        e.preventDefault();
        const title = String($('sb-spec-title-inp')?.value || '').trim();
        if (!title) return;
        proj.deliverableSpecs.push({ id: `spec-${Store.genId()}`, title, uploadedDocIds: [] });
        Store.persistParaEntities();
        Store.logChange({ category: 'requirement', projectName: proj.name, message: `예상 산출물 정의 추가: "${title}"` });
        rerender();
      });
      container.querySelectorAll('[data-spec-id]').forEach((row) => {
        row.querySelector('[data-sdel]')?.addEventListener('click', () => {
          proj.deliverableSpecs = proj.deliverableSpecs.filter((s) => s.id !== row.dataset.specId);
          Store.persistParaEntities();
          rerender();
        });
      });

      $('sb-eval-add-form')?.addEventListener('submit', (e) => {
        e.preventDefault();
        const verb = String($('sb-ev-verb')?.value || '').trim();
        const condition = String($('sb-ev-cond')?.value || '').trim();
        const successCheck = String($('sb-ev-check')?.value || '').trim();
        if (!verb || !condition || !successCheck) return;
        proj.evaluationCriteria.push({ id: `ev-${Store.genId()}`, verb, condition, successCheck, passed: false });
        Store.persistParaEntities();
        Store.logChange({ category: 'requirement', projectName: proj.name, message: `평가 기준 추가: ${verb} (${condition})` });
        rerender();
      });
      container.querySelectorAll('[data-eval-id]').forEach((row) => {
        row.querySelector('[data-evdel]')?.addEventListener('click', () => {
          proj.evaluationCriteria = proj.evaluationCriteria.filter((x) => x.id !== row.dataset.evalId);
          Store.persistParaEntities();
          rerender();
        });
      });
    }

    // ---- Project Complete & Archive Modal (Deliverable Uploads + Evaluation + Next Project/Action Choice) ----
    function bindProjectCompleteModalOnce() {
      const modal = $('project-complete-modal');
      if (!modal || modal.dataset.bound === '1') return;
      modal.dataset.bound = '1';
      const close = () => { modal.style.display = 'none'; completeStagedMap.clear(); };
      $('pcm-close-btn')?.addEventListener('click', close);
      $('pcm-cancel-btn')?.addEventListener('click', close);
      modal.addEventListener('click', (e) => { if (e.target === modal) close(); });

      modal.querySelectorAll('input[name="pcm-next-mode"]').forEach((r) => {
        r.addEventListener('change', () => {
          const val = modal.querySelector('input[name="pcm-next-mode"]:checked')?.value || 'archive-only';
          $('pcm-existing-wrap')?.classList.toggle('is-hidden', val !== 'existing');
          $('pcm-new-wrap')?.classList.toggle('is-hidden', val !== 'new');
        });
      });

      $('pcm-confirm-btn')?.addEventListener('click', async () => {
        const proj = Store.findParaEntity(completeProjId);
        if (!proj) return;
        Store.normalizeParaEntityFields(proj);
        const folder = hooks.getOrCreateDailyMemoFolder();
        if (!Array.isArray(folder.children)) folder.children = [];

        // 1. Upload staged deliverable files
        let uploadedTotal = 0;
        for (const [specId, files] of completeStagedMap.entries()) {
          const spec = (proj.deliverableSpecs || []).find((s) => s.id === specId);
          for (const file of files) {
            const isText = /\.(md|txt|csv|json|html?)$/i.test(file.name);
            let summary = `프로젝트 완료 산출물: **${file.name}**`;
            let b64 = '';
            try {
              if (isText) summary = await readFileAsText(file);
              else b64 = await readFileAsBase64(file);
            } catch (_) {}
            const dot = file.name.lastIndexOf('.');
            const uniqueName = hooks.getUniqueNameInFolder(folder, dot > 0 ? file.name.slice(0, dot) : file.name, dot > 0 ? file.name.slice(dot) : '');
            const delivDoc = Store.touchNode({
              id: Store.genId(),
              type: 'doc',
              name: uniqueName,
              icon: '📦',
              tag: `#산출물 #완료산출물`,
              customTags: ['산출물', '완료산출물'],
              cardRole: 'R',
              cardKind: 'deliverable',
              resultSubtype: 'output',
              reuseCount: 0,
              summary,
              uploadedBlobBase64: b64 || undefined,
              uploadedMime: file.type || 'application/octet-stream',
              link: ''
            });
            folder.children.unshift(delivDoc);
            Store.addRelation({ sourceId: delivDoc.id, targetId: proj.id, type: 'project', label: spec ? `산출물: ${spec.title}` : '완료 산출물' });
            if (spec) {
              if (!Array.isArray(spec.uploadedDocIds)) spec.uploadedDocIds = [];
              spec.uploadedDocIds.push(delivDoc.id);
            }
            hooks.syncDocAfterSave?.(delivDoc);
            uploadedTotal++;
          }
        }

        // 2. Save evaluation checklist states
        modal.querySelectorAll('[data-pcm-eval-id]').forEach((chk) => {
          const ev = (proj.evaluationCriteria || []).find((x) => x.id === chk.dataset.pcmEvalId);
          if (ev) ev.passed = Boolean(chk.checked);
        });

        // 3. Handle archive follow-up choice
        const nextMode = modal.querySelector('input[name="pcm-next-mode"]:checked')?.value || 'archive-only';
        let followMsg = '단순 보관';
        if (nextMode === 'existing') {
          const nextId = $('pcm-existing-proj-sel')?.value || '';
          const nextEnt = Store.findParaEntity(nextId);
          if (nextEnt) {
            proj.nextProjectId = nextEnt.id;
            followMsg = `후속 연결: ${nextEnt.name}`;
          }
        } else if (nextMode === 'new') {
          const newName = String($('pcm-new-proj-name')?.value || '').trim();
          const newAction = String($('pcm-new-first-action')?.value || '').trim();
          if (newName) {
            const nextProj = Store.declareParaEntity({ paraType: 'project', name: newName, status: 'active', lifeGoalId: proj.lifeGoalId || '' });
            if (nextProj) {
              proj.nextProjectId = nextProj.id;
              if (newAction) {
                const naDoc = createProjectCard(nextProj, { title: newAction, role: 'T', tagsRaw: '후속액션' });
                if (naDoc) Store.addNextActionToDoc(naDoc, { text: newAction, context: '@PC', time: '@30분', energy: '@중간' });
              }
              followMsg = `후속 프로젝트 생성: ${nextProj.name}`;
            }
          }
        }

        Store.completeAndArchiveProject(proj.id);
        Store.logChange({
          category: 'archive',
          projectName: proj.name,
          message: `프로젝트 완료 → 아카이브 (산출물 ${uploadedTotal}건 업로드 · ${followMsg})`
        });
        close();
        hooks.saveAndRender();
        hooks.showToast(`📦 "${proj.name}" 완료 및 아카이브 처리되었습니다! (${followMsg})`);
        completeProjOnDone?.();
      });
    }

    function openProjectCompleteModal(proj, onDone = null) {
      if (!proj) return;
      bindProjectCompleteModalOnce();
      const modal = $('project-complete-modal');
      if (!modal) return;
      Store.normalizeParaEntityFields(proj);
      completeProjId = proj.id;
      completeProjOnDone = onDone;
      completeStagedMap = new Map();

      if ($('pcm-proj-title')) $('pcm-proj-title').textContent = `${Store.getParaCode(proj)} ${proj.name}`;

      // 1. Deliverables upload list
      const specsWrap = $('pcm-deliverables-list');
      const specs = (proj.deliverableSpecs || []).length > 0
        ? proj.deliverableSpecs
        : [{ id: 'spec-general', title: '최종 산출물 파일 (선택 업로드)' }];
      if (specsWrap) {
        specsWrap.innerHTML = specs.map((s) => `
          <div class="sb-pcm-spec-row" data-pspec="${esc(s.id)}">
            <div>
              <strong>📦 ${esc(s.title)}</strong>
              <div class="sb-pcm-file-hint" id="pcm-hint-${esc(s.id)}">파일 미선택</div>
            </div>
            <label class="sb-btn-subtle" style="cursor:pointer;">
              파일 업로드
              <input type="file" multiple style="display:none;" data-pspec-inp="${esc(s.id)}">
            </label>
          </div>
        `).join('');
        specsWrap.querySelectorAll('[data-pspec-inp]').forEach((inp) => {
          inp.addEventListener('change', (e) => {
            const sid = inp.dataset.pspecInp;
            const list = Array.from(e.target.files || []);
            completeStagedMap.set(sid, list);
            const h = $(`pcm-hint-${sid}`);
            if (h) h.textContent = list.length ? `선택됨: ${list.map((f) => f.name).join(', ')}` : '파일 미선택';
          });
        });
      }

      // 2. Evaluation criteria check
      const evalWrap = $('pcm-eval-list');
      const evals = proj.evaluationCriteria || [];
      if (evalWrap) {
        evalWrap.innerHTML = evals.length === 0
          ? `<div class="sb-tcm-empty">등록된 평가 기준이 없습니다. (프로젝트 상세 &gt; 요구사항·평가 탭에서 추가 가능)</div>`
          : evals.map((ev) => `
            <label class="sb-pcm-eval-item">
              <input type="checkbox" data-pcm-eval-id="${esc(ev.id)}"${ev.passed ? ' checked' : ''}>
              <span><b>${esc(ev.verb)}</b> · 조건: ${esc(ev.condition)} · 판별: ${esc(ev.successCheck)}</span>
            </label>
          `).join('');
      }

      // 3. Existing projects dropdown
      const exSel = $('pcm-existing-proj-sel');
      if (exSel) {
        const others = Store.getParaEntities('project', { onlyActive: true }).filter((p) => p.id !== proj.id);
        exSel.innerHTML = `<option value="">-- 이어갈 프로젝트 선택 --</option>` +
          others.map((p) => `<option value="${esc(p.id)}">${esc(Store.getParaCode(p))} ${esc(p.name)}</option>`).join('');
      }

      // Reset radio to archive-only
      modal.querySelectorAll('input[name="pcm-next-mode"]').forEach((r) => { r.checked = r.value === 'archive-only'; });
      $('pcm-existing-wrap')?.classList.add('is-hidden');
      $('pcm-new-wrap')?.classList.add('is-hidden');
      if ($('pcm-new-proj-name')) $('pcm-new-proj-name').value = '';
      if ($('pcm-new-first-action')) $('pcm-new-first-action').value = '';

      modal.style.display = 'flex';
    }

    // ---- Unified Task Detail Workspace (Any Task Card gets Sub-Tasks, Gantt Chart, Templates/Kind, Life Goal, AI Scope) ----
    function renderTaskDetailView(canvas, docId, { onBack, onOpenTaskDetail, onOpenProjectDetail } = {}) {
      const doc = Store.findNodeAndParent(docId)?.node;
      if (!doc) {
        onBack?.();
        return;
      }
      const cleanTitle = String(doc.name || '').replace(/\.md$/i, '');
      const role = Store.getCardRole(doc);
      const rMeta = getRoleMeta(role);
      const parentCard = doc.parentCardId ? Store.findNodeAndParent(doc.parentCardId)?.node : null;
      const rels = Store.getRelationsForNode ? Store.getRelationsForNode(doc.id) : { projects: [] };
      const linkedProj = (rels.projects || []).map((x) => x?.node).find((p) => p && p.type === 'para-entity') || null;
      const allDesc = Store.getAllDescendantCards ? Store.getAllDescendantCards(doc.id, hooks.isItemVisible) : [];
      const allTreeItems = [doc, ...allDesc];
      const totalSubTasks = allDesc.filter((d) => Store.getCardRole(d) === 'T').length;
      const doneSubTasks = allDesc.filter((d) => Store.getCardRole(d) === 'T' && d.completed).length;
      const progressPct = totalSubTasks > 0 ? Math.round((doneSubTasks / totalSubTasks) * 100) : (doc.completed ? 100 : 0);
      const datedItems = allTreeItems.filter((d) => d.startDate || d.endDate);
      const lifeGoals = (Store.state.lifeGoals || []).filter((g) => g && g.title);
      const effGoal = Store.getEffectiveDocLifeGoal ? Store.getEffectiveDocLifeGoal(doc) : { goal: null, inherited: false };
      const taskTypes = Store.getTaskTypes ? Store.getTaskTypes() : [];
      const curTaskKind = doc.taskKind || 'general';
      const curAiVis = ['open', 'title-only', 'hidden'].includes(doc.aiVisibility) ? doc.aiVisibility : 'open';
      const effAiVis = Store.getEffectiveDocAiVisibility ? Store.getEffectiveDocAiVisibility(doc) : { visibility: curAiVis, reason: '' };
      if (!['cards', 'gantt', 'templates'].includes(detailTab)) detailTab = 'cards';

      const rerender = () => renderTaskDetailView(canvas, docId, { onBack, onOpenTaskDetail, onOpenProjectDetail });

      canvas.innerHTML = `
        <header class="sb-pd-header">
          <div class="sb-pd-header-left">
            <div class="sb-flex-gap-xs">
              <button type="button" class="sb-btn-subtle" id="sb-td-back-btn" title="한 단계 상위로 이동">← 상위로</button>
              ${effGoal.goal ? `<span class="sb-goal-chip" style="--gcol:${esc(effGoal.goal.color || '#4f46e5')}">🎯 ${esc(effGoal.goal.title)}${effGoal.inherited ? ' (상속)' : ''}</span>` : ''}
            </div>
            <div class="sb-pd-title-row">
              <span class="sb-role-pill ${rMeta.cls}">${rMeta.label}</span>
              <h1 class="sb-page-title">${esc(cleanTitle)}</h1>
              <span class="sb-status-pill ${doc.completed ? 'is-done' : 'is-active'}">${doc.completed ? '완료' : '진행'}</span>
              ${(doc.startDate || doc.endDate) ? `<span class="sb-dday-pill">${esc(doc.startDate || '?')} ~ ${esc(doc.endDate || '?')}</span>` : ''}
            </div>
            <div class="sb-td-unified-bar">
              <label class="sb-td-inline-field">
                <span>🎯 인생 주요목표</span>
                <select id="sb-td-life-goal" class="sb-field-select">
                  <option value="">${effGoal.inherited && effGoal.goal ? `상속 (${esc(effGoal.goal.title)})` : '연결 안 함'}</option>
                  ${lifeGoals.map((g, i) => `<option value="${esc(g.id)}"${doc.lifeGoalId === g.id ? ' selected' : ''}>목표 ${i + 1}: ${esc(g.title)}</option>`).join('')}
                </select>
              </label>
              <label class="sb-td-inline-field">
                <span>🏷️ 할일 종류</span>
                <select id="sb-td-task-kind" class="sb-field-select">
                  ${taskTypes.map((t) => `<option value="${esc(t.id)}"${curTaskKind === t.id ? ' selected' : ''}>${esc(t.icon || '🏷️')} ${esc(t.name)}</option>`).join('')}
                </select>
              </label>
              <button type="button" class="sb-btn-subtle" id="sb-td-apply-tpl-btn" title="선택한 할일 종류의 기본 MD 템플릿을 본문에 적용">📝 기본 템플릿 적용</button>
              <label class="sb-td-inline-field" title="${esc(effAiVis.reason || 'AI 공개 범위')}">
                <span>🛡️ AI 공개</span>
                <select id="sb-td-ai-vis" class="sb-field-select">
                  <option value="open"${curAiVis === 'open' ? ' selected' : ''}>🌐 전문 (open)</option>
                  <option value="title-only"${curAiVis === 'title-only' ? ' selected' : ''}>🏷️ 제목만</option>
                  <option value="hidden"${curAiVis === 'hidden' ? ' selected' : ''}>🔒 차단</option>
                </select>
              </label>
            </div>
          </div>
          <div class="sb-pd-header-actions">
            <button type="button" class="sb-btn-subtle" id="sb-td-breakdown-btn" style="color:#6366f1; font-weight:700;">🧩 AI 업무 쪼개기</button>
            <button type="button" class="sb-btn-subtle" id="sb-td-props-btn">⚙️ 상세 속성</button>
            <button type="button" class="sb-btn-primary-sm" id="sb-td-toggle-done-btn">${doc.completed ? '↩️ 완료 해제' : '✓ 완료 처리'}</button>
          </div>
        </header>

        <div class="sb-pd-summary-strip">
          <div class="sb-pd-mini-stat"><span>하위 할일</span><strong>${allDesc.length}건</strong></div>
          <div class="sb-pd-mini-stat"><span>완료 / 전체</span><strong>${doneSubTasks} / ${totalSubTasks}</strong></div>
          <div class="sb-pd-mini-stat"><span>일정 배정</span><strong>${datedItems.length}건</strong></div>
          <div class="sb-pd-mini-stat"><span>마감일</span><strong>${esc(doc.endDate || '미지정')}</strong></div>
          <div class="sb-pd-mini-stat sb-pd-prog-stat">
            <span>진행도 ${progressPct}%</span>
            <div class="sb-prog-track"><div class="sb-prog-fill" style="width:${progressPct}%"></div></div>
          </div>
        </div>

        <section class="sb-card sb-pd-main-card">
          <div class="sb-subtabs" id="sb-td-tabs">
            <button type="button" class="sb-subtab${detailTab === 'cards' ? ' active' : ''}" data-td-tab="cards">구성 · 하위 할일 트리 (${allDesc.length})</button>
            <button type="button" class="sb-subtab${detailTab === 'gantt' ? ' active' : ''}" data-td-tab="gantt">📊 간트차트 (${datedItems.length})</button>
            <button type="button" class="sb-subtab${detailTab === 'templates' ? ' active' : ''}" data-td-tab="templates">📝 본문 · 템플릿 · 종류</button>
          </div>
          <div id="sb-td-tab-body"></div>
        </section>
      `;

      $('sb-td-back-btn')?.addEventListener('click', () => {
        if (parentCard) onOpenTaskDetail?.(parentCard.id, 'cards');
        else if (linkedProj) onOpenProjectDetail?.(linkedProj.id, 'cards');
        else onBack?.();
      });
      $('sb-td-life-goal')?.addEventListener('change', (e) => {
        doc.lifeGoalId = String(e.target.value || '').trim();
        Store.touchNode(doc);
        Store.persistFS();
        hooks.saveAndRender();
        hooks.showToast('🎯 인생 주요목표 연결이 저장되었습니다.');
        rerender();
      });
      $('sb-td-task-kind')?.addEventListener('change', (e) => {
        const nextKind = e.target.value || 'general';
        doc.taskKind = nextKind;
        if (Store.isDocSummaryEmptyOrDefault?.(doc) && Store.renderTaskTypeTemplate) {
          doc.summary = Store.renderTaskTypeTemplate(nextKind, {
            title: cleanTitle,
            projectName: linkedProj?.name || String(parentCard?.name || '').replace(/\.md$/i, '') || '미지정'
          });
          hooks.showToast('🏷️ 할일 종류 변경 및 기본 템플릿이 본문에 자동 채워졌습니다.');
        } else {
          hooks.showToast('🏷️ 할일 종류가 변경되었습니다. (기본 템플릿 적용 버튼으로 본문에 삽입 가능)');
        }
        Store.touchNode(doc);
        Store.persistFS();
        hooks.saveAndRender();
        rerender();
      });
      $('sb-td-apply-tpl-btn')?.addEventListener('click', () => {
        if (!Store.renderTaskTypeTemplate) return;
        const tplText = Store.renderTaskTypeTemplate(doc.taskKind || 'general', {
          title: cleanTitle,
          projectName: linkedProj?.name || String(parentCard?.name || '').replace(/\.md$/i, '') || '미지정'
        });
        if (Store.isDocSummaryEmptyOrDefault?.(doc)) {
          doc.summary = tplText;
        } else {
          doc.summary = `${String(doc.summary || '').trimEnd()}\n\n---\n\n${tplText}`;
        }
        Store.touchNode(doc);
        Store.persistFS();
        hooks.saveAndRender();
        hooks.showToast('📝 기본 템플릿이 본문에 적용되었습니다.');
        detailTab = 'templates';
        rerender();
      });
      $('sb-td-ai-vis')?.addEventListener('change', (e) => {
        doc.aiVisibility = e.target.value || 'open';
        Store.touchNode(doc);
        Store.persistFS();
        hooks.saveAndRender();
        hooks.showToast('🛡️ AI 공개범위가 저장되었습니다.');
        rerender();
      });
      $('sb-td-breakdown-btn')?.addEventListener('click', () => {
        if (global.BrainManagerAI?.openTaskBreakdown) {
          global.BrainManagerAI.openTaskBreakdown({ docId: doc.id, onDone: rerender });
        } else {
          hooks.showToast('⚠️ AI비서 모듈을 불러오지 못했습니다.');
        }
      });
      $('sb-td-props-btn')?.addEventListener('click', () => hooks.openCardPropertiesModal?.(doc, rerender));
      $('sb-td-toggle-done-btn')?.addEventListener('click', () => {
        doc.completed = !doc.completed;
        doc.completedAt = doc.completed ? Date.now() : 0;
        doc.status = doc.completed ? 'done' : 'todo';
        Store.touchNode(doc);
        Store.persistFS();
        hooks.saveAndRender();
        Store.notifyDocCompletionChanged?.(doc);
        rerender();
      });
      canvas.querySelectorAll('[data-td-tab]').forEach((b) => {
        b.addEventListener('click', () => {
          detailTab = b.dataset.tdTab || 'cards';
          rerender();
        });
      });

      const body = $('sb-td-tab-body');
      if (!body) return;

      if (detailTab === 'cards') {
        const renderSubTree = (parentId, depth = 0, seen = new Set()) => {
          const kids = Store.getSubCards ? Store.getSubCards(parentId, hooks.isItemVisible) : [];
          return kids.map((k) => {
            if (!k || seen.has(k.id)) return '';
            const nextSeen = new Set(seen);
            nextSeen.add(k.id);
            const kRole = Store.getCardRole(k);
            const kMeta = getRoleMeta(kRole);
            const kTitle = String(k.name || '').replace(/\.md$/i, '');
            const kType = (kRole === 'T' && k.taskKind && k.taskKind !== 'general' && Store.getTaskTypeById) ? Store.getTaskTypeById(k.taskKind) : null;
            const lvCls = `is-lv-${Math.min(4, depth + 2)}`;
            return `
              <div class="sb-tree-card-block ${lvCls} is-sub-block" style="margin-left:${Math.min(depth, 4) * 20}px">
                <div class="sb-tree-card-row ${lvCls} is-subcard${k.completed ? ' is-done' : ''}" data-td-doc="${esc(k.id)}">
                  <div class="sb-tc-main">
                    ${depth > 0 ? `<span class="sb-sub-arrow">↳</span>` : ''}
                    <button type="button" class="sb-checkbox-box${k.completed ? ' is-checked' : ''}" data-td-act="done">${k.completed ? svg('check', 11) : ''}</button>
                    <span class="sb-role-pill ${kMeta.cls}">${kMeta.label}</span>
                    <button type="button" class="sb-tc-title" data-td-act="open-md" title="클릭하여 MD 뷰어 바로 열기">${esc(kTitle)}</button>
                    ${kType ? `<span class="sb-task-kind-pill">${esc(kType.icon || '🏷️')} ${esc(kType.name)}</span>` : ''}
                  </div>
                  <div class="sb-tc-right">
                    ${(k.startDate || k.endDate) ? `<span class="sb-period-pill">${esc(formatShortDate(k.startDate || k.endDate))}~${esc(formatShortDate(k.endDate || k.startDate))}</span>` : ''}
                    <button type="button" class="sb-mini-ghost" data-td-act="zoom" title="이 하위 할일의 워크스페이스·간트 열기">📊</button>
                    <button type="button" class="sb-mini-ghost" data-td-act="props" title="속성 편집">⚙️</button>
                  </div>
                </div>
              </div>
              ${renderSubTree(k.id, depth + 1, nextSeen)}
            `;
          }).join('');
        };

        const subTreeHtml = renderSubTree(doc.id, 0);
        body.innerHTML = `
          <div class="sb-pd-tree-list">
            ${subTreeHtml || `<div class="sb-empty-line"><span>아직 하위 할일이 없습니다. 아래에서 추가하거나 🧩 AI 업무 쪼개기를 이용해 보세요.</span></div>`}
          </div>
          <form class="sb-pd-add-event-box" id="sb-td-add-sub-form">
            <div class="sb-pd-add-head">＋ 하위 할일 추가</div>
            <div class="sb-pd-add-grid sb-pd-add-grid-4">
              <input type="text" id="sb-td-new-title" class="sb-field-input" placeholder="하위 할일 제목" required>
              <select id="sb-td-new-role" class="sb-field-select">
                <option value="T">할일</option>
                <option value="S">자료</option>
                <option value="R">산출물</option>
                <option value="M">마일스톤</option>
              </select>
              <select id="sb-td-new-kind" class="sb-field-select" title="할일 종류 (기본 템플릿 연동)">
                ${taskTypes.map((t) => `<option value="${esc(t.id)}">${esc(t.icon || '🏷️')} ${esc(t.name)}</option>`).join('')}
              </select>
              <input type="text" id="sb-td-new-tags" class="sb-field-input" placeholder="태그">
            </div>
            <div class="sb-pd-add-grid-2">
              <label class="sb-date-field"><span>시작일</span><input type="date" id="sb-td-new-start" class="sb-field-input"></label>
              <label class="sb-date-field"><span>종료일</span><input type="date" id="sb-td-new-end" class="sb-field-input"></label>
              <label class="sb-check-inline"><input type="checkbox" id="sb-td-new-sameday"><span>당일처리</span></label>
              <button type="submit" class="sb-btn-primary-sm">＋ 추가</button>
            </div>
          </form>
        `;

        body.querySelectorAll('[data-td-doc]').forEach((row) => {
          const kidDoc = Store.findNodeAndParent(row.dataset.tdDoc)?.node;
          if (!kidDoc) return;
          row.querySelector('[data-td-act="done"]')?.addEventListener('click', () => {
            kidDoc.completed = !kidDoc.completed;
            kidDoc.completedAt = kidDoc.completed ? Date.now() : 0;
            kidDoc.status = kidDoc.completed ? 'done' : 'todo';
            Store.touchNode(kidDoc);
            Store.persistFS();
            hooks.saveAndRender();
            Store.notifyDocCompletionChanged?.(kidDoc);
            rerender();
          });
          row.querySelectorAll('[data-td-act="open-md"]').forEach((b) => {
            b.addEventListener('click', () => {
              if (typeof hooks.launchItemDirectly === 'function') hooks.launchItemDirectly(kidDoc);
              else hooks.openCardPropertiesModal?.(kidDoc, rerender);
            });
          });
          row.querySelectorAll('[data-td-act="props"]').forEach((b) => {
            b.addEventListener('click', () => hooks.openCardPropertiesModal?.(kidDoc, rerender));
          });
          row.querySelector('[data-td-act="zoom"]')?.addEventListener('click', () => onOpenTaskDetail?.(kidDoc.id, 'cards'));
        });

        $('sb-td-new-sameday')?.addEventListener('change', (e) => {
          if (e.target.checked) {
            const today = getTodayYmd();
            if ($('sb-td-new-start')) $('sb-td-new-start').value = today;
            if ($('sb-td-new-end')) $('sb-td-new-end').value = today;
          }
        });
        $('sb-td-add-sub-form')?.addEventListener('submit', (e) => {
          e.preventDefault();
          const title = $('sb-td-new-title')?.value || '';
          const rVal = $('sb-td-new-role')?.value || 'T';
          const taskKind = $('sb-td-new-kind')?.value || 'general';
          const tagsRaw = $('sb-td-new-tags')?.value || '';
          const today = getTodayYmd();
          const isSame = Boolean($('sb-td-new-sameday')?.checked);
          const startDate = isSame ? today : ($('sb-td-new-start')?.value || '');
          const endDate = isSame ? today : ($('sb-td-new-end')?.value || '');
          if (!title.trim()) return;
          if (startDate && endDate && endDate < startDate) {
            hooks.showToast('종료일은 시작일 이후여야 합니다.');
            return;
          }
          createProjectCard(linkedProj, { title, role: rVal, taskKind, tagsRaw, startDate, endDate, parentDoc: doc });
          hooks.showToast(`"${title.trim()}" 하위 할일이 추가되었습니다.`);
          rerender();
        });
      } else if (detailTab === 'gantt') {
        const parseYmd = (s) => {
          const m = String(s || '').match(/^(\d{4})-(\d{2})-(\d{2})/);
          if (!m) return null;
          return new Date(Number(m[1]), Number(m[2]) - 1, Number(m[3]));
        };
        const toYmd = (dt) => `${dt.getFullYear()}-${String(dt.getMonth() + 1).padStart(2, '0')}-${String(dt.getDate()).padStart(2, '0')}`;
        const addDays = (dt, n) => new Date(dt.getFullYear(), dt.getMonth(), dt.getDate() + n);
        const diffDays = (a, b) => Math.round((b - a) / 86400000);
        const todayDt = parseYmd(getTodayYmd()) || new Date();

        const rows = [];
        const pushTree = (node, depth = 0, seen = new Set()) => {
          if (!node || seen.has(node.id)) return;
          seen.add(node.id);
          rows.push({ doc: node, depth });
          const kids = Store.getSubCards ? Store.getSubCards(node.id, hooks.isItemVisible) : [];
          kids.forEach((k) => pushTree(k, depth + 1, seen));
        };
        pushTree(doc, 0);

        let minDt = addDays(todayDt, -3);
        let maxDt = addDays(todayDt, 21);
        rows.forEach(({ doc: item }) => {
          const s = parseYmd(item.startDate || item.endDate);
          const e = parseYmd(item.endDate || item.startDate);
          if (s && s < minDt) minDt = addDays(s, -2);
          if (e && e > maxDt) maxDt = addDays(e, 3);
        });
        const totalSpanDays = Math.max(14, diffDays(minDt, maxDt) + 1);
        const todayOffsetPct = Math.max(0, Math.min(100, (diffDays(minDt, todayDt) / totalSpanDays) * 100));
        const tickCount = Math.min(10, Math.max(5, Math.floor(totalSpanDays / 3)));
        const ticks = [];
        for (let i = 0; i <= tickCount; i++) {
          const dOff = Math.round((totalSpanDays * i) / tickCount);
          const dObj = addDays(minDt, dOff);
          ticks.push({ pct: (dOff / totalSpanDays) * 100, label: `${dObj.getMonth() + 1}/${dObj.getDate()}` });
        }
        const lvColors = ['#4f46e5', '#0d9488', '#d97706', '#64748b'];

        body.innerHTML = `
          <div class="sb-tgantt-wrap">
            <div class="sb-tgantt-head">
              <div class="sb-tgantt-col-name">할일 계층 (${rows.length})</div>
              <div class="sb-tgantt-col-axis">
                ${ticks.map((tk) => `<span class="sb-tgantt-tick" style="left:${tk.pct.toFixed(2)}%;">${esc(tk.label)}</span>`).join('')}
              </div>
            </div>
            <div class="sb-tgantt-rows">
              ${rows.map(({ doc: item, depth }) => {
                const sDt = parseYmd(item.startDate || item.endDate);
                const eDt = parseYmd(item.endDate || item.startDate);
                const hasDates = Boolean(sDt && eDt);
                const barLeft = hasDates ? Math.max(0, (diffDays(minDt, sDt) / totalSpanDays) * 100) : 0;
                const barWidth = hasDates ? Math.max(2.5, ((Math.max(0, diffDays(sDt, eDt)) + 1) / totalSpanDays) * 100) : 0;
                const itemTitle = String(item.name || '').replace(/\.md$/i, '');
                return `
                  <div class="sb-tgantt-row${item.completed ? ' is-done' : ''}" data-tg-doc="${esc(item.id)}">
                    <div class="sb-tgantt-cell-name" style="padding-left:${10 + depth * 18}px;">
                      ${depth > 0 ? `<span class="sb-sub-arrow">↳</span>` : ''}
                      <button type="button" class="sb-tgantt-name-btn" data-tg-open="${esc(item.id)}" title="클릭하여 기간·속성 편집">${esc(itemTitle)}</button>
                    </div>
                    <div class="sb-tgantt-cell-track">
                      <span class="sb-tgantt-today-line" style="left:${todayOffsetPct.toFixed(2)}%;"></span>
                      ${hasDates
                        ? `<button type="button" class="sb-tgantt-bar${item.completed ? ' is-done' : ''}" data-tg-open="${esc(item.id)}" style="left:${barLeft.toFixed(2)}%; width:${Math.min(100 - barLeft, barWidth).toFixed(2)}%;" title="${esc(itemTitle)}: ${esc(toYmd(sDt))} ~ ${esc(toYmd(eDt))}">${esc(formatShortDate(toYmd(sDt)))}~${esc(formatShortDate(toYmd(eDt)))}</button>`
                        : `<button type="button" class="sb-tgantt-nodate-btn" data-tg-open="${esc(item.id)}">+ 일정 지정</button>`}
                    </div>
                  </div>
                `;
              }).join('')}
            </div>
          </div>

          <form class="sb-pd-add-event-box" id="sb-td-gantt-add-form" style="margin-top:12px;">
            <div class="sb-pd-add-head">＋ 간트차트에 일정 있는 하위 할일 추가</div>
            <div class="sb-pd-add-grid-2">
              <input type="text" id="sb-td-g-title" class="sb-field-input" placeholder="하위 할일 제목" required>
              <label class="sb-date-field"><span>시작일</span><input type="date" id="sb-td-g-start" class="sb-field-input" value="${esc(getTodayYmd())}" required></label>
              <label class="sb-date-field"><span>종료일</span><input type="date" id="sb-td-g-end" class="sb-field-input" value="${esc(getTodayYmd())}" required></label>
              <button type="submit" class="sb-btn-primary-sm">＋ 일정 추가</button>
            </div>
          </form>
        `;

        body.querySelectorAll('[data-tg-open]').forEach((b) => {
          b.addEventListener('click', () => {
            const targetDoc = Store.findNodeAndParent(b.dataset.tgOpen)?.node;
            if (targetDoc) {
              if (typeof hooks.launchItemDirectly === 'function') hooks.launchItemDirectly(targetDoc);
              else hooks.openCardPropertiesModal?.(targetDoc, rerender);
            }
          });
        });
        $('sb-td-gantt-add-form')?.addEventListener('submit', (e) => {
          e.preventDefault();
          const title = $('sb-td-g-title')?.value || '';
          const startDate = $('sb-td-g-start')?.value || '';
          const endDate = $('sb-td-g-end')?.value || '';
          if (!title.trim()) return;
          if (startDate && endDate && endDate < startDate) {
            hooks.showToast('종료일은 시작일 이후여야 합니다.');
            return;
          }
          createProjectCard(linkedProj, { title, role: 'T', taskKind: doc.taskKind || 'general', startDate, endDate, parentDoc: doc });
          hooks.showToast(`📊 "${title.trim()}" 일정이 간트차트에 추가되었습니다.`);
          rerender();
        });
      } else {
        body.innerHTML = `
          <div class="sb-td-body-box">
            <div class="sb-ttm-head">
              <strong>📝 이 할일의 본문 (Markdown)</strong>
              <div style="display:flex; gap:6px;">
                <button type="button" class="sb-btn-subtle" id="sb-td-body-apply-tpl">📋 현재 종류(${esc(Store.getTaskTypeById?.(curTaskKind)?.name || '일반')}) 템플릿 삽입</button>
                <button type="button" class="sb-btn-primary-sm" id="sb-td-body-save">💾 본문 저장</button>
              </div>
            </div>
            <textarea id="sb-td-summary-editor" rows="10" class="sb-field-textarea">${esc(doc.summary || '')}</textarea>
          </div>
          <div id="sb-td-task-types-host" style="margin-top:16px;"></div>
        `;
        $('sb-td-body-apply-tpl')?.addEventListener('click', () => {
          const ed = $('sb-td-summary-editor');
          if (!ed || !Store.renderTaskTypeTemplate) return;
          const tpl = Store.renderTaskTypeTemplate(doc.taskKind || 'general', {
            title: cleanTitle,
            projectName: linkedProj?.name || String(parentCard?.name || '').replace(/\.md$/i, '') || '미지정'
          });
          ed.value = ed.value.trim() ? `${ed.value.trimEnd()}\n\n---\n\n${tpl}` : tpl;
          hooks.showToast('📋 기본 템플릿을 삽입했습니다. [본문 저장]을 눌러 확정하세요.');
        });
        $('sb-td-body-save')?.addEventListener('click', () => {
          doc.summary = $('sb-td-summary-editor')?.value || '';
          Store.touchNode(doc);
          Store.persistFS();
          hooks.saveAndRender();
          hooks.showToast('💾 본문이 저장되었습니다.');
        });
        renderTaskTypesManagerSection($('sb-td-task-types-host'), () => rerender());
      }
    }

    return {
      renderProjectDetailView,
      renderTaskDetailView,
      renderTaskTypesManagerSection,
      openTaskCompletionModal,
      openRequirementEditorModal,
      openProjectCompleteModal,
      syncProjectRiskMarkdownDoc,
      getRoleMeta,
      nextRoleCode,
      isCardDelayed,
      isCardExtended,
      setDetailTab(tab) {
        detailTab = tab || 'cards';
      }
    };
  }

  global.BrainProjectWorkspace = {
    createProjectWorkspace
  };
})(window);
