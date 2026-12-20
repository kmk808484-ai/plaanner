(function (global) {
  'use strict';

  const LEGACY_V6_DB_KEY = 'brainOS_v6_DB';
  const LEGACY_DB_KEY = 'brainOS_DB';
  const LEGACY_CHAT_KEY = 'brainOS_chat_history';
  const LEGACY_CLAIMED_KEY = 'brainOS_legacy_claimed_by';
  const SETTINGS_KEY = 'brainOS_api_settings';
  const THEME_KEY = 'brainOS_theme';

  // 보안: 배포 코드에 개인 Firebase 프로젝트 키/ID를 하드코딩하지 않습니다.
  // 사용자는 로그인 모달(⚙️ Firebase 설정) 또는 로컬 bridge-config.json에서 본인 프로젝트를 설정합니다.
  const DEFAULT_FIREBASE_CONFIG = {
    apiKey: '',
    authDomain: '',
    projectId: '',
    storageBucket: '',
    messagingSenderId: '',
    appId: ''
  };

  let activeUserEmail = '';

  function createLockedPlaceholderFS() {
    return {
      id: 'root',
      name: '잠김',
      type: 'folder',
      icon: '🔒',
      children: []
    };
  }

  const PARA_ROOTS = [
    { id: 'para-projects', paraRoot: 'project', name: '1. 프로젝트', icon: '🚀', tag: '#프로젝트' },
    { id: 'para-areas', paraRoot: 'area', name: '2. 영역', icon: '🧭', tag: '#영역' },
    { id: 'para-resources', paraRoot: 'resource', name: '3. 자료', icon: '📚', tag: '#자료' },
    { id: 'para-archives', paraRoot: 'archive', name: '4. 보관', icon: '📦', tag: '#보관' }
  ];

  // 이전 버전에서 물리 트리에 자동 생성된 빈 PARA 스텁 폴더만 안전하게 정리 (파일이 들어있는 폴더는 절대 건드리지 않음)
  function cleanupEmptyAutoParaFolders(fs = state.fileSystem) {
    if (!fs || !Array.isArray(fs.children)) return false;
    const autoIds = new Set(['para-projects', 'para-areas', 'para-resources', 'para-archives']);
    const before = fs.children.length;
    fs.children = fs.children.filter((c) => {
      if (!c || c.type !== 'folder') return true;
      if (autoIds.has(c.id) && (!Array.isArray(c.children) || c.children.length === 0)) {
        return false;
      }
      return true;
    });
    return fs.children.length !== before;
  }

  function findParaEntity(entityId) {
    if (!entityId) return null;
    return (state.paraEntities || []).find((e) => e.id === entityId) || null;
  }

  function resolveAnyNode(id) {
    if (!id) return null;
    const ent = findParaEntity(id);
    if (ent) return ent;
    return findNodeAndParent(id)?.node || null;
  }

  const DELETED_PARA_TTL_MS = 30 * 24 * 60 * 60 * 1000;

  function pruneDeletedParaIds(map, nowMs = Date.now()) {
    const out = {};
    if (!map || typeof map !== 'object') return out;
    const cutoff = nowMs - DELETED_PARA_TTL_MS;
    Object.keys(map).forEach((id) => {
      const ts = Number(map[id] || 0);
      if (id && Number.isFinite(ts) && ts >= cutoff) {
        out[id] = ts;
      }
    });
    return out;
  }

  function persistDeletedParaIds(options = {}) {
    if (!activeUserEmail) return;
    state.deletedParaIds = pruneDeletedParaIds(state.deletedParaIds);
    try {
      localStorage.setItem(getUserKeys(activeUserEmail).deletedParaIds, JSON.stringify(state.deletedParaIds));
    } catch (_) {}
    if (!options.silent) {
      setSyncMeta({ updatedAt: Date.now(), hasUserEdits: true });
      if (!options.skipDriveSync) {
        global.BrainAppAuth?.scheduleDriveSync?.();
      }
    }
  }

  const COMPLETED_EXTERNAL_TTL_MS = 90 * 24 * 60 * 60 * 1000;

  function pruneCompletedExternalIds(raw, nowMs = Date.now()) {
    const out = { gcal: {}, gtasks: {} };
    if (!raw || typeof raw !== 'object') return out;
    const cutoff = nowMs - COMPLETED_EXTERNAL_TTL_MS;
    ['gcal', 'gtasks'].forEach((kind) => {
      const src = raw[kind];
      if (!src || typeof src !== 'object') return;
      Object.keys(src).forEach((id) => {
        const ts = Number(src[id] || 0);
        if (id && Number.isFinite(ts) && ts >= cutoff) {
          out[kind][id] = ts;
        }
      });
    });
    return out;
  }

  function mergeCompletedExternalIds(localMap, cloudMap, nowMs = Date.now()) {
    const merged = { gcal: {}, gtasks: {} };
    [localMap, cloudMap].forEach((src) => {
      if (!src || typeof src !== 'object') return;
      ['gcal', 'gtasks'].forEach((kind) => {
        const bucket = src[kind];
        if (!bucket || typeof bucket !== 'object') return;
        Object.keys(bucket).forEach((id) => {
          const ts = Number(bucket[id] || 0);
          if (id && Number.isFinite(ts) && ts > Number(merged[kind][id] || 0)) {
            merged[kind][id] = ts;
          }
        });
      });
    });
    return pruneCompletedExternalIds(merged, nowMs);
  }

  function persistCompletedExternalIds(options = {}) {
    if (!activeUserEmail) return;
    state.completedExternalIds = pruneCompletedExternalIds(state.completedExternalIds);
    try {
      localStorage.setItem(getUserKeys(activeUserEmail).completedExternalIds, JSON.stringify(state.completedExternalIds));
    } catch (_) {}
    if (!options.silent) {
      setSyncMeta({ updatedAt: Date.now(), hasUserEdits: true });
      if (!options.skipDriveSync) {
        global.BrainAppAuth?.scheduleDriveSync?.();
      }
    }
  }

  function recordExternalCompletedTombstone(kind, id, options = {}) {
    if (kind !== 'gcal' && kind !== 'gtasks') return false;
    const clean = String(id || '').trim();
    if (!clean) return false;
    if (!state.completedExternalIds || typeof state.completedExternalIds !== 'object') {
      state.completedExternalIds = { gcal: {}, gtasks: {} };
    }
    if (!state.completedExternalIds[kind] || typeof state.completedExternalIds[kind] !== 'object') {
      state.completedExternalIds[kind] = {};
    }
    state.completedExternalIds[kind][clean] = Date.now();
    if (!options.skipPersist) {
      persistCompletedExternalIds({ silent: Boolean(options.silent), skipDriveSync: Boolean(options.skipDriveSync) });
    }
    return true;
  }

  function clearExternalCompletedTombstone(kind, id, options = {}) {
    if (kind !== 'gcal' && kind !== 'gtasks') return false;
    const clean = String(id || '').trim();
    if (!clean) return false;
    const bucket = state.completedExternalIds?.[kind];
    if (!bucket || !Object.prototype.hasOwnProperty.call(bucket, clean)) return false;
    delete bucket[clean];
    if (!options.skipPersist) {
      persistCompletedExternalIds({ silent: Boolean(options.silent), skipDriveSync: Boolean(options.skipDriveSync) });
    }
    return true;
  }

  function isExternalCompletedTombstoned(kind, id) {
    if (kind !== 'gcal' && kind !== 'gtasks') return false;
    const clean = String(id || '').trim();
    if (!clean) return false;
    const ts = Number(state.completedExternalIds?.[kind]?.[clean] || 0);
    if (!ts) return false;
    return ts >= Date.now() - COMPLETED_EXTERNAL_TTL_MS;
  }

  function syncCompletedExternalTombstonesForDoc(doc, options = {}) {
    if (!doc || typeof doc !== 'object') return false;
    let changed = false;
    const gcalKeys = [];
    if (doc.googleEventId) {
      const calKey = String(doc.googleCalendarId || 'primary').trim() || 'primary';
      gcalKeys.push(`${calKey}::${doc.googleEventId}`);
      if (calKey === 'primary') gcalKeys.push(String(doc.googleEventId));
    }
    const gtaskId = doc.googleTaskId ? String(doc.googleTaskId).trim() : '';

    if (doc.completed) {
      gcalKeys.forEach((k) => {
        if (recordExternalCompletedTombstone('gcal', k, { skipPersist: true })) changed = true;
      });
      if (gtaskId && recordExternalCompletedTombstone('gtasks', gtaskId, { skipPersist: true })) changed = true;
    } else {
      gcalKeys.forEach((k) => {
        if (clearExternalCompletedTombstone('gcal', k, { skipPersist: true })) changed = true;
      });
      if (gtaskId && clearExternalCompletedTombstone('gtasks', gtaskId, { skipPersist: true })) changed = true;
    }
    if (changed && !options.skipPersist) {
      persistCompletedExternalIds({ silent: options.silent !== false, skipDriveSync: Boolean(options.skipDriveSync) });
    }
    return changed;
  }

  function persistParaEntities(options = {}) {
    if (!activeUserEmail) return;
    try {
      localStorage.setItem(getUserKeys(activeUserEmail).paraEntities, JSON.stringify(state.paraEntities));
    } catch (_) {}
    if (!options.silent) {
      setSyncMeta({ updatedAt: Date.now(), hasUserEdits: true });
      if (!options.skipDriveSync) {
        global.BrainAppAuth?.scheduleDriveSync?.();
      }
    }
  }

  const DEFAULT_GLOBAL_TEMPLATES = [
    {
      id: 'gtpl-ext-report',
      name: '외부 처리 결과 보고서',
      content:
        '# {{제목}} — 외부 처리 결과\n\n' +
        '- **처리일시**: {{날짜}}\n' +
        '- **관련 프로젝트**: {{프로젝트}}\n' +
        '- **처리 대상 / 담당**: \n\n' +
        '## 1. 처리 요약\n- \n\n' +
        '## 2. 핵심 결과 및 협의 내용\n- \n\n' +
        '## 3. 후속 조치 (Next Action)\n- [ ] \n'
    },
    {
      id: 'gtpl-meeting-note',
      name: '외부 미팅 · 협의 기록',
      content:
        '# {{제목}} — 미팅 기록\n\n' +
        '- **일시**: {{날짜}}\n' +
        '- **참석자**: \n' +
        '- **프로젝트**: {{프로젝트}}\n\n' +
        '## 논의 안건\n1. \n\n' +
        '## 결정 사항\n- \n\n' +
        '## 공유/참고 링크\n- \n'
    },
    {
      id: 'gtpl-simple-log',
      name: '간단 완료 메모',
      content:
        '# {{제목}} 완료 기록 ({{날짜}})\n\n' +
        '- 완료 내용: \n' +
        '- 비고: \n'
    }
  ];

  // ---- 통합 할일 종류 & 기본 MD 템플릿 연동 ----
  const DEFAULT_TASK_TYPES = [
    {
      id: 'general',
      name: '일반 할일',
      icon: '📌',
      template:
        '# {{제목}}\n\n' +
        '- **작성일**: {{날짜}}\n' +
        '- **연결 상위**: {{프로젝트}}\n\n' +
        '## 목표 · 완료 기준\n- \n\n' +
        '## 실행 체크리스트\n- [ ] \n\n' +
        '## 결과 · 메모\n- \n'
    },
    {
      id: 'plan',
      name: '기획 · 조사',
      icon: '🧭',
      template:
        '# {{제목}} (기획 · 조사)\n\n' +
        '- **기준일**: {{날짜}}\n' +
        '- **상위 항목**: {{프로젝트}}\n\n' +
        '## 1. 배경 및 목적 (Why)\n- \n\n' +
        '## 2. 조사 · 리서치 포인트\n- [ ] \n\n' +
        '## 3. 비교 · 의사결정\n- \n\n' +
        '## 4. 다음 행동\n- [ ] \n'
    },
    {
      id: 'build',
      name: '실행 · 제작',
      icon: '🛠️',
      template:
        '# {{제목}} (실행 · 제작)\n\n' +
        '- **일자**: {{날짜}}\n' +
        '- **상위 항목**: {{프로젝트}}\n\n' +
        '## 요구사항 · 범위\n- \n\n' +
        '## 작업 단계\n- [ ] 설계 / 준비\n- [ ] 핵심 구현 / 제작\n- [ ] 검증 / 마무리\n\n' +
        '## 이슈 · 트러블슈팅\n- \n\n' +
        '## 산출물 · 링크\n- \n'
    },
    {
      id: 'meeting',
      name: '회의 · 미팅',
      icon: '🗣️',
      template:
        '# {{제목}} — 회의록\n\n' +
        '- **일시**: {{날짜}}\n' +
        '- **참석자**: \n' +
        '- **관련 항목**: {{프로젝트}}\n\n' +
        '## 논의 안건\n1. \n\n' +
        '## 핵심 결정 사항\n- \n\n' +
        '## 후속 액션 (Action Items)\n- [ ] \n'
    },
    {
      id: 'study',
      name: '학습 · 정리',
      icon: '📚',
      template:
        '# {{제목}} — 학습 정리\n\n' +
        '- **학습일**: {{날짜}}\n' +
        '- **출처 / 참고**: \n\n' +
        '## 핵심 개념 요약\n- \n\n' +
        '## 실전 적용 아이디어\n- [ ] \n\n' +
        '## 남은 질문 · 추가 조사\n- \n'
    },
    {
      id: 'routine',
      name: '루틴 · 점검',
      icon: '🔁',
      template:
        '# {{제목}} — 루틴 점검\n\n' +
        '- **점검일**: {{날짜}}\n\n' +
        '## 점검 항목\n- [ ] \n\n' +
        '## 완료 기준 · 회고\n- \n'
    }
  ];

  function getTaskTypesStorageKey() {
    return activeUserEmail ? `brainOS_task_types_${activeUserEmail}` : 'brainOS_task_types_guest';
  }

  function loadStoredTaskTypesRaw() {
    try {
      const raw = localStorage.getItem(getTaskTypesStorageKey());
      if (!raw) return [];
      const arr = JSON.parse(raw);
      return Array.isArray(arr) ? arr.filter((x) => x && x.id && x.name) : [];
    } catch (_) {
      return [];
    }
  }

  function persistStoredTaskTypesRaw(list) {
    try {
      localStorage.setItem(getTaskTypesStorageKey(), JSON.stringify(list));
    } catch (_) {}
  }

  function getTaskTypes() {
    const stored = loadStoredTaskTypesRaw();
    const overrideMap = new Map(stored.map((x) => [x.id, x]));
    const builtInIds = new Set(DEFAULT_TASK_TYPES.map((x) => x.id));
    const merged = DEFAULT_TASK_TYPES.map((def) => {
      const ov = overrideMap.get(def.id);
      return ov
        ? { ...def, name: String(ov.name || def.name), icon: String(ov.icon || def.icon), template: String(ov.template ?? def.template), isBuiltIn: true, isCustomized: true }
        : { ...def, isBuiltIn: true, isCustomized: false };
    });
    stored.forEach((x) => {
      if (!builtInIds.has(x.id)) {
        merged.push({
          id: String(x.id),
          name: String(x.name),
          icon: String(x.icon || '🏷️'),
          template: String(x.template || ''),
          isBuiltIn: false,
          isCustomized: true
        });
      }
    });
    return merged;
  }

  function getTaskTypeById(id) {
    const all = getTaskTypes();
    return all.find((t) => t.id === id) || all[0];
  }

  function saveTaskType({ id, name, icon = '🏷️', template = '' }) {
    const cleanName = String(name || '').trim();
    if (!cleanName) return null;
    const cleanId = String(id || '').trim() || `tk_${Date.now().toString(36)}_${Math.random().toString(36).slice(2, 6)}`;
    const stored = loadStoredTaskTypesRaw();
    const nextItem = {
      id: cleanId,
      name: cleanName,
      icon: String(icon || '🏷️').trim() || '🏷️',
      template: String(template || '')
    };
    const idx = stored.findIndex((x) => x.id === cleanId);
    if (idx >= 0) stored[idx] = nextItem;
    else stored.push(nextItem);
    persistStoredTaskTypesRaw(stored);
    return getTaskTypeById(cleanId);
  }

  function deleteTaskType(id) {
    if (!id) return false;
    const stored = loadStoredTaskTypesRaw();
    const next = stored.filter((x) => x.id !== id);
    persistStoredTaskTypesRaw(next);
    return next.length !== stored.length;
  }

  function renderTaskTypeTemplate(typeOrId, { title = '', date = '', projectName = '' } = {}) {
    const tObj = typeof typeOrId === 'string' ? getTaskTypeById(typeOrId) : (typeOrId || getTaskTypeById('general'));
    const ymd = date || (typeof getLocalYmd === 'function' ? getLocalYmd() : new Date().toISOString().slice(0, 10));
    const cleanTitle = String(title || '새 할일').replace(/\.md$/i, '').trim() || '새 할일';
    const cleanProj = String(projectName || '미지정').trim() || '미지정';
    return String(tObj?.template || '')
      .replace(/\{\{제목\}\}/g, cleanTitle)
      .replace(/\{\{날짜\}\}/g, ymd)
      .replace(/\{\{프로젝트\}\}/g, cleanProj);
  }

  function isDocSummaryEmptyOrDefault(doc) {
    if (!doc) return true;
    const raw = String(doc.summary || '').trim();
    if (!raw) return true;
    const cleanTitle = String(doc.name || '').replace(/\.md$/i, '').trim();
    return raw === `# ${cleanTitle}` || raw === cleanTitle;
  }

  // ---- 구분 태그 색상 맵 (L1 테두리 및 태그 칩 연동) ----
  function getTagColorsStorageKey() {
    return activeUserEmail ? `brainOS_tag_colors_${activeUserEmail}` : 'brainOS_tag_colors_guest';
  }

  function getAllTagColors() {
    try {
      const raw = localStorage.getItem(getTagColorsStorageKey());
      if (!raw) return {};
      const parsed = JSON.parse(raw);
      return (parsed && typeof parsed === 'object') ? parsed : {};
    } catch (_) {
      return {};
    }
  }

  function getTagColor(tag) {
    const k = String(tag || '').trim().replace(/^#+/, '');
    if (!k) return '';
    const map = getAllTagColors();
    const col = String(map[k] || '').trim();
    return /^#[0-9a-f]{3,8}$/i.test(col) ? col : '';
  }

  function setTagColor(tag, color) {
    const k = String(tag || '').trim().replace(/^#+/, '');
    if (!k) return '';
    const map = getAllTagColors();
    const c = String(color || '').trim();
    if (/^#[0-9a-f]{3,8}$/i.test(c)) {
      map[k] = c;
    } else {
      delete map[k];
    }
    try { localStorage.setItem(getTagColorsStorageKey(), JSON.stringify(map)); } catch (_) {}
    return map[k] || '';
  }

  function getParaPrefixLetter(paraType) {
    if (paraType === 'project') return 'P';
    if (paraType === 'resource') return 'R';
    if (paraType === 'area') return 'A';
    return 'P';
  }

  function nextParaNumberForType(paraType) {
    let maxNum = 0;
    (state.paraEntities || []).forEach((e) => {
      if (e && e.paraType === paraType) {
        const n = Number(e.paraNumber || 0);
        if (Number.isFinite(n) && n > maxNum) maxNum = n;
      }
    });
    return maxNum + 1;
  }

  function ensureParaNumbers() {
    let changed = false;
    ['project', 'area', 'resource'].forEach((t) => {
      const list = (state.paraEntities || []).filter((e) => e && e.paraType === t);
      const used = new Set();
      list.forEach((e) => {
        const n = Number(e.paraNumber || 0);
        if (Number.isInteger(n) && n > 0 && !used.has(n)) {
          used.add(n);
        } else {
          e.paraNumber = 0;
        }
      });
      let cursor = 1;
      list.forEach((e) => {
        if (!e.paraNumber) {
          while (used.has(cursor)) cursor++;
          e.paraNumber = cursor;
          used.add(cursor);
          changed = true;
        }
      });
    });
    return changed;
  }

  function getParaCode(ent) {
    if (!ent) return 'P-00';
    normalizeParaEntityFields(ent);
    const num = String(Math.max(1, Number(ent.paraNumber || 1))).padStart(2, '0');
    return `${getParaPrefixLetter(ent.paraType)}-${num}`;
  }

  function getSbFolderName(ent) {
    if (!ent) return 'P-00_기타';
    const safeTitle = String(ent.name || '이름없음')
      .trim()
      .replace(/[<>:"/\\|?*\x00-\x1f]/g, '_')
      .replace(/[. ]+$/g, '')
      .slice(0, 60) || '이름없음';
    return `${getParaCode(ent)}_${safeTitle}`;
  }

  function stripSbPrefix(fileName) {
    return String(fileName || '').replace(/^[PRA]-\d{2}-[TSR]-/i, '');
  }

  const DEFAULT_GTD_TAG_OPTIONS = {
    contexts: ['@PC', '@폰', '@외출', '@집'],
    times: ['@15분', '@30분', '@1시간', '@2시간'],
    energies: ['@높음', '@중간', '@낮음']
  };

  const DEFAULT_LIFE_GOALS = [
    { id: 'lg-1', title: '', desc: '', color: '#4f46e5' },
    { id: 'lg-2', title: '', desc: '', color: '#0ea5e9' },
    { id: 'lg-3', title: '', desc: '', color: '#10b981' },
    { id: 'lg-4', title: '', desc: '', color: '#f59e0b' },
    { id: 'lg-5', title: '', desc: '', color: '#e11d48' }
  ];

  const DEFAULT_WEEKLY_REVIEW_CONFIG = {
    reviewWeekday: 0, // 0=일, 1=월 ... 6=토
    checklist: { inbox: false, waiting: false, someday: false },
    lastReviewedDate: ''
  };

  function createDefaultRequirementTemplate(title = '', projectName = '') {
    const t = String(title || '').trim() || '(처음 떠오른 요구 한 줄)';
    const p = String(projectName || '').trim();
    return (
      `# 요구사항: ${t}\n\n` +
      `- 요청자: \n` +
      `- 구분: 필수 / 내가 덧붙임\n` +
      `- 관련 프로젝트: ${p}\n\n` +
      `## 다섯 번 질문 (답은 매번 한 문장)\n` +
      `1. 왜? \n` +
      `2. 왜? \n` +
      `3. 왜? \n` +
      `4. 왜? \n` +
      `5. 왜? \n` +
      `## 막혔을 때 (3번 이후 답이 안 나오면 여기로)\n` +
      `- 막힌 단계: \n` +
      `- 대안 질문: 어떻게 하면 되지? / 다른 방법은? / 이게 없으면? / 누가 이미 해결했지?\n` +
      `- 답 (한 문장): \n` +
      `## 본질 요구 (5번 답을 요구로 다시 쓰기)\n` +
      `- \n`
    );
  }

  function normalizeParaEntityFields(e) {
    if (!e || typeof e !== 'object') return e;
    if (e.paraType === 'archive') {
      e.paraType = 'project';
      e.archived = true;
    }
    if (!['project', 'area', 'resource'].includes(e.paraType)) {
      e.paraType = 'project';
    }
    e.archived = Boolean(e.archived);
    e.createdAt = Number(e.createdAt) || Date.now();
    e.updatedAt = Number(e.updatedAt) || e.createdAt;
    if (e.archived && !e.archivedAt) e.archivedAt = e.updatedAt;
    if (!e.archived) e.archivedAt = 0;
    if (!Number.isInteger(Number(e.paraNumber)) || Number(e.paraNumber) < 1) {
      e.paraNumber = nextParaNumberForType(e.paraType);
    } else {
      e.paraNumber = Number(e.paraNumber);
    }

    if (e.paraType === 'project') {
      if (!['active', 'hold', 'completed'].includes(e.status)) {
        e.status = e.archived ? 'completed' : 'active';
      }
      if (e.archived && e.status !== 'completed') e.status = 'completed';
      e.dueDate = typeof e.dueDate === 'string' ? e.dueDate.trim() : '';
      const p = Number(e.progress);
      e.progress = Number.isFinite(p) ? Math.max(0, Math.min(100, Math.round(p))) : (e.archived ? 100 : 0);
      if (!Array.isArray(e.templates)) e.templates = [];
      if (!Array.isArray(e.risks)) e.risks = [];
      if (typeof e.riskDocId !== 'string') e.riskDocId = '';
      if (typeof e.lifeGoalId !== 'string') e.lifeGoalId = '';
      if (typeof e.parentProjectId !== 'string') e.parentProjectId = '';
      if (!Array.isArray(e.requirements)) e.requirements = [];
      if (!Array.isArray(e.deliverableSpecs)) e.deliverableSpecs = [];
      if (!Array.isArray(e.evaluationCriteria)) e.evaluationCriteria = [];
      if (typeof e.ganttOrder !== 'number' || !Number.isFinite(e.ganttOrder)) e.ganttOrder = e.paraNumber || 0;
      if (typeof e.nextProjectId !== 'string') e.nextProjectId = '';
      if (typeof e.taskKind !== 'string' || !e.taskKind.trim()) e.taskKind = 'general';
      e.componentType = 'project';
      if (!Number.isInteger(Number(e.level)) || Number(e.level) < 1) {
        e.level = e.parentProjectId ? 2 : 1;
      } else {
        e.level = Number(e.level);
      }
    }
    return e;
  }

  function declareParaEntity({
    paraType = 'project',
    name = '',
    summary = '',
    archived = false,
    status = '',
    dueDate = '',
    progress = 0,
    lifeGoalId = '',
    parentProjectId = '',
    aiVisibility = 'open',
    color = ''
  }) {
    const isArchiveCall = paraType === 'archive';
    const cleanType = ['project', 'area', 'resource'].includes(paraType) ? paraType : 'project';
    const isArchived = Boolean(archived || isArchiveCall);
    const cleanName = String(name || '').trim();
    if (!cleanName) return null;

    const dup = (state.paraEntities || []).find(
      (e) => e.paraType === cleanType && String(e.name || '').trim().toLowerCase() === cleanName.toLowerCase()
    );
    if (dup) {
      normalizeParaEntityFields(dup);
      if (dup.archived !== isArchived) {
        dup.archived = isArchived;
        dup.archivedAt = isArchived ? Date.now() : 0;
      }
      if (cleanType === 'project') {
        if (status && ['active', 'hold', 'completed'].includes(status)) dup.status = status;
        if (dueDate) dup.dueDate = String(dueDate).trim();
        if (Number.isFinite(Number(progress)) && Number(progress) > 0) {
          dup.progress = Math.max(0, Math.min(100, Math.round(Number(progress))));
        }
      }
      dup.updatedAt = Date.now();
      persistParaEntities();
      return dup;
    }

    const now = Date.now();
    const iconMap = { project: '🚀', area: '🧭', resource: '📚' };
    const tagMap = { project: '#프로젝트', area: '#영역', resource: '#자료' };
    const entity = normalizeParaEntityFields({
      id: `para-${cleanType}-${genId()}`,
      type: 'para-entity',
      isVirtual: true,
      paraType: cleanType,
      archived: isArchived,
      archivedAt: isArchived ? now : 0,
      status: cleanType === 'project'
        ? (['active', 'hold', 'completed'].includes(status) ? status : (isArchived ? 'completed' : 'active'))
        : undefined,
      dueDate: cleanType === 'project' ? String(dueDate || '').trim() : undefined,
      progress: cleanType === 'project'
        ? (isArchived ? 100 : Math.max(0, Math.min(100, Math.round(Number(progress) || 0))))
        : undefined,
      lifeGoalId: cleanType === 'project' ? String(lifeGoalId || '').trim() : undefined,
      parentProjectId: cleanType === 'project' ? String(parentProjectId || '').trim() : undefined,
      name: cleanName,
      icon: iconMap[cleanType],
      tag: tagMap[cleanType],
      summary: String(summary || '').trim(),
      aiVisibility: ['open', 'title-only', 'hidden'].includes(aiVisibility) ? aiVisibility : 'open',
      color: /^#[0-9a-f]{3,8}$/i.test(String(color || '').trim()) ? String(color).trim() : '',
      createdAt: now,
      updatedAt: now
    });
    state.paraEntities.push(entity);
    persistParaEntities();
    logChange({
      category: 'project',
      projectName: entity.name,
      message: `${getParaCode(entity)} "${entity.name}" (${cleanType === 'project' ? '프로젝트' : (cleanType === 'area' ? '영역' : '자료')}) 생성`
    });
    return entity;
  }

  function updateParaEntity(entityId, patch = {}) {
    const ent = findParaEntity(entityId);
    if (!ent) return null;
    if (patch.name !== undefined && String(patch.name).trim()) {
      ent.name = String(patch.name).trim();
    }
    if (patch.summary !== undefined) {
      ent.summary = String(patch.summary || '').trim();
    }
    if (patch.paraType && ['project', 'area', 'resource'].includes(patch.paraType)) {
      ent.paraType = patch.paraType;
    }
    if (patch.aiVisibility && ['open', 'title-only', 'hidden'].includes(patch.aiVisibility)) {
      ent.aiVisibility = patch.aiVisibility;
    }
    if (patch.color !== undefined) {
      const c = String(patch.color || '').trim();
      ent.color = /^#[0-9a-f]{3,8}$/i.test(c) ? c : '';
    }
    if (ent.paraType === 'project') {
      if (patch.status && ['active', 'hold', 'completed'].includes(patch.status)) {
        ent.status = patch.status;
      }
      if (patch.dueDate !== undefined) {
        ent.dueDate = String(patch.dueDate || '').trim();
      }
      if (patch.progress !== undefined && Number.isFinite(Number(patch.progress))) {
        ent.progress = Math.max(0, Math.min(100, Math.round(Number(patch.progress))));
      }
      if (patch.lifeGoalId !== undefined) ent.lifeGoalId = String(patch.lifeGoalId || '').trim();
      if (patch.parentProjectId !== undefined) ent.parentProjectId = String(patch.parentProjectId || '').trim();
      if (Array.isArray(patch.requirements)) ent.requirements = patch.requirements;
      if (Array.isArray(patch.deliverableSpecs)) ent.deliverableSpecs = patch.deliverableSpecs;
      if (Array.isArray(patch.evaluationCriteria)) ent.evaluationCriteria = patch.evaluationCriteria;
      if (patch.ganttOrder !== undefined && Number.isFinite(Number(patch.ganttOrder))) ent.ganttOrder = Number(patch.ganttOrder);
      if (patch.nextProjectId !== undefined) ent.nextProjectId = String(patch.nextProjectId || '').trim();
      if (patch.taskKind !== undefined) ent.taskKind = String(patch.taskKind || 'general').trim() || 'general';
      if (patch.tagLabel !== undefined) ent.tagLabel = String(patch.tagLabel || '').trim().replace(/^#+/, '');
      if (patch.groupName !== undefined) ent.groupName = String(patch.groupName || '').trim();
      if (patch.sortOrder !== undefined && Number.isFinite(Number(patch.sortOrder))) ent.sortOrder = Number(patch.sortOrder);
    }
    if (patch.archived !== undefined) {
      ent.archived = Boolean(patch.archived);
      ent.archivedAt = ent.archived ? (ent.archivedAt || Date.now()) : 0;
      if (ent.paraType === 'project') {
        if (ent.archived) {
          ent.status = 'completed';
          if (ent.progress < 100) ent.progress = 100;
        } else if (ent.status === 'completed') {
          ent.status = 'active';
        }
      }
    }
    ent.updatedAt = Date.now();
    normalizeParaEntityFields(ent);
    persistParaEntities();
    return ent;
  }

  const AI_VIS_RANK = { open: 0, 'title-only': 1, hidden: 2 };

  function getParaAiVisibility(entityOrId) {
    const ent = typeof entityOrId === 'string' ? findParaEntity(entityOrId) : entityOrId;
    if (!ent) return 'open';
    return ['open', 'title-only', 'hidden'].includes(ent.aiVisibility) ? ent.aiVisibility : 'open';
  }

  // 프로젝트 계층(상위 L1→L2→L3)을 포함해 엔티티의 실효 AI 노출 범위 반환 (가장 엄격한 설정 우선)
  function getEffectiveParaAiVisibility(entityOrId) {
    const ent = typeof entityOrId === 'string' ? findParaEntity(entityOrId) : entityOrId;
    if (!ent) return { visibility: 'open', inheritedFrom: null };
    let best = getParaAiVisibility(ent);
    let inheritedFrom = null;
    if (ent.paraType === 'project') {
      const seen = new Set([ent.id]);
      let curPid = ent.parentProjectId || '';
      while (curPid && !seen.has(curPid)) {
        seen.add(curPid);
        const parent = findParaEntity(curPid);
        if (!parent) break;
        const pVis = getParaAiVisibility(parent);
        if ((AI_VIS_RANK[pVis] || 0) > (AI_VIS_RANK[best] || 0)) {
          best = pVis;
          inheritedFrom = parent;
        }
        curPid = parent.parentProjectId || '';
      }
    }
    return { visibility: best, inheritedFrom };
  }

  // 카드 자체 설정 + 연결된 프로젝트(및 상위)·영역·자료 중 가장 엄격한 AI 공개 범위 계산
  function getEffectiveDocAiVisibility(doc) {
    if (!doc) return { visibility: 'hidden', reason: '유효하지 않은 카드' };
    if (doc.isLocalOnly) return { visibility: 'hidden', reason: '로컬 전용 카드' };
    let best = ['open', 'title-only', 'hidden'].includes(doc.aiVisibility) ? doc.aiVisibility : 'open';
    let reason = best === 'hidden' ? '카드 비공개' : (best === 'title-only' ? '카드 제목만 공개' : '');
    if (best === 'hidden') return { visibility: 'hidden', reason };

    // 상위 할일 카드 계층(parentCardId) 상속 확인
    if (doc.parentCardId) {
      const seenCards = new Set([doc.id]);
      let curParentId = doc.parentCardId;
      while (curParentId && !seenCards.has(curParentId)) {
        seenCards.add(curParentId);
        const pCard = findNodeAndParent(curParentId)?.node;
        if (!pCard) break;
        const pVis = ['open', 'title-only', 'hidden'].includes(pCard.aiVisibility) ? pCard.aiVisibility : 'open';
        if ((AI_VIS_RANK[pVis] || 0) > (AI_VIS_RANK[best] || 0)) {
          best = pVis;
          reason = `상위 할일 "${String(pCard.name || '').replace(/\.md$/i, '')}" ${best === 'hidden' ? 'AI 비공개' : '제목만 공개'}`;
          if (best === 'hidden') return { visibility: 'hidden', reason };
        }
        curParentId = pCard.parentCardId || '';
      }
    }

    if (doc.id) {
      const rels = getRelationsForNode(doc.id);
      const linked = [
        ...(rels.projects || []).map((x) => ({ node: x?.node, label: '상위 할일' })),
        ...(rels.areas || []).map((x) => ({ node: x?.node, label: '영역' })),
        ...(rels.resources || []).map((x) => ({ node: x?.node, label: '자료' }))
      ];
      for (const item of linked) {
        const ent = item.node;
        if (!ent || ent.type !== 'para-entity') continue;
        const eff = getEffectiveParaAiVisibility(ent);
        if ((AI_VIS_RANK[eff.visibility] || 0) > (AI_VIS_RANK[best] || 0)) {
          best = eff.visibility;
          const srcName = eff.inheritedFrom ? `${eff.inheritedFrom.name}(상위)` : ent.name;
          reason = `${item.label} "${srcName}" ${best === 'hidden' ? 'AI 비공개' : '제목만 공개'}`;
          if (best === 'hidden') break;
        }
      }
    }
    return { visibility: best, reason };
  }

  // 할일 자체 lifeGoalId -> 상위 할일 카드 -> 연결된 상위 프로젝트(및 그 조상) 순으로 실효 인생 주요목표 조회
  function getEffectiveDocLifeGoal(doc) {
    if (!doc) return { goal: null, inherited: false, sourceName: '' };
    if (doc.lifeGoalId) {
      const own = getLifeGoalById(doc.lifeGoalId);
      if (own) return { goal: own, inherited: false, sourceName: '' };
    }
    if (doc.parentCardId) {
      const seen = new Set([doc.id]);
      let pid = doc.parentCardId;
      while (pid && !seen.has(pid)) {
        seen.add(pid);
        const pCard = findNodeAndParent(pid)?.node;
        if (!pCard) break;
        if (pCard.lifeGoalId) {
          const g = getLifeGoalById(pCard.lifeGoalId);
          if (g) return { goal: g, inherited: true, sourceName: String(pCard.name || '').replace(/\.md$/i, '') };
        }
        pid = pCard.parentCardId || '';
      }
    }
    if (doc.id) {
      const rels = getRelationsForNode(doc.id);
      for (const rel of (rels.projects || [])) {
        let cur = rel?.node;
        const seenP = new Set();
        while (cur && !seenP.has(cur.id)) {
          seenP.add(cur.id);
          if (cur.lifeGoalId) {
            const g = getLifeGoalById(cur.lifeGoalId);
            if (g) return { goal: g, inherited: true, sourceName: cur.name || '' };
          }
          cur = cur.parentProjectId ? findParaEntity(cur.parentProjectId) : null;
        }
      }
    }
    return { goal: null, inherited: false, sourceName: '' };
  }

  function completeAndArchiveProject(entityId) {
    return updateParaEntity(entityId, {
      status: 'completed',
      progress: 100,
      archived: true
    });
  }

  function archiveParaEntity(entityId, archived = true) {
    return Boolean(updateParaEntity(entityId, { archived: Boolean(archived) }));
  }

  function removeParaEntity(entityId) {
    const cleanId = String(entityId || '').trim();
    if (!cleanId) return false;
    const before = (state.paraEntities || []).length;
    state.paraEntities = (state.paraEntities || []).filter((e) => e.id !== cleanId);
    if (state.paraEntities.length !== before) {
      if (!state.deletedParaIds || typeof state.deletedParaIds !== 'object') state.deletedParaIds = {};
      state.deletedParaIds[cleanId] = Date.now();
      state.paraEntities.forEach((e) => {
        if (e && e.parentProjectId === cleanId) {
          e.parentProjectId = '';
          e.updatedAt = Date.now();
        }
      });
      persistDeletedParaIds({ silent: true });
      persistParaEntities();
      // 해당 가상 엔티티에 걸린 관계만 정리 (물리 파일은 그대로 보존)
      const relBefore = state.relations.length;
      state.relations = state.relations.filter((r) => r.sourceId !== cleanId && r.targetId !== cleanId);
      if (state.relations.length !== relBefore) persistRelations();
      return true;
    }
    return false;
  }

  function renameParaEntity(entityId, newName) {
    const clean = String(newName || '').trim();
    if (!clean) return false;
    const ent = findParaEntity(entityId);
    if (!ent) return false;
    ent.name = clean;
    persistParaEntities();
    return true;
  }

  function getParaEntities(paraType, opts = {}) {
    let list = [...(state.paraEntities || [])];
    list.forEach((e) => normalizeParaEntityFields(e));
    if (paraType === 'archive') {
      list = list.filter((e) => Boolean(e.archived));
      if (opts.subType) list = list.filter((e) => e.paraType === opts.subType);
      return list;
    }
    if (paraType) {
      list = list.filter((e) => e.paraType === paraType);
    }
    if (opts.onlyActive) {
      list = list.filter((e) => !e.archived);
    } else if (opts.onlyArchived) {
      list = list.filter((e) => Boolean(e.archived));
    }
    return list;
  }

  // 레거시(v30~v31) 폴더형 PARA → 가상 엔티티로 변환. 물리 파일은 절대 삭제하지 않음.
  function normalizeParaWorkspace() {
    const fs = state.fileSystem;
    if (!fs || !Array.isArray(fs.children)) return false;
    if (!Array.isArray(state.paraEntities)) state.paraEntities = [];
    if (!Array.isArray(state.relations)) state.relations = [];
    let changed = false;

    const collectDocs = (node, out = []) => {
      (node.children || []).forEach((c) => {
        if (c.type === 'doc') out.push(c);
        else if (c.type === 'folder') collectDocs(c, out);
      });
      return out;
    };

    const legacyFolders = [];
    const walk = (node) => {
      (node.children || []).forEach((c) => {
        if (c && c.type === 'folder') {
          if (c.paraType && ['project', 'area', 'resource', 'archive'].includes(c.paraType)) legacyFolders.push(c);
          walk(c);
        }
      });
    };
    walk(fs);

    legacyFolders.forEach((folder) => {
      const pType = folder.paraType;
      const exists = state.paraEntities.some((e) => e.id === folder.id);
      const entityId = folder.id;
      if (!exists) {
        const iconMap = { project: '🚀', area: '🧭', resource: '📚', archive: '📦' };
        state.paraEntities.push({
          id: entityId,
          type: 'para-entity',
          isVirtual: true,
          paraType: pType,
          name: folder.name,
          icon: iconMap[pType],
          tag: folder.tag || '',
          summary: folder.summary || '',
          createdAt: Date.now()
        });
      }
      // 폴더 내부 물리 파일들은 엔티티와 관계로 연결
      collectDocs(folder).forEach((doc) => {
        const dup = state.relations.some((r) => r.type === pType &&
          ((r.sourceId === doc.id && r.targetId === entityId) || (r.sourceId === entityId && r.targetId === doc.id)));
        if (!dup && pType !== 'archive') {
          state.relations.push({ id: `rel-${genId()}`, sourceId: doc.id, targetId: entityId, type: pType, label: '', createdAt: Date.now() });
        } else if (!dup && pType === 'archive') {
          state.relations.push({ id: `rel-${genId()}`, sourceId: doc.id, targetId: entityId, type: 'archive', label: '', createdAt: Date.now() });
        }
      });
      // 물리 폴더는 일반 폴더로 남기되 ID 충돌 방지를 위해 새 ID 부여
      folder.id = `folder-${genId()}`;
      delete folder.paraType;
      if (folder.icon === '🚀' || folder.icon === '🧭' || folder.icon === '📚' || folder.icon === '📦') folder.icon = '📁';
      changed = true;
    });

    // 빈 폴더(레거시 자동 생성 스텁) 정리 — 파일이 남아 있으면 일반 폴더로 유지
    const pruneEmpty = (node) => {
      if (!Array.isArray(node.children)) return;
      node.children.forEach(pruneEmpty);
      const before = node.children.length;
      node.children = node.children.filter((c) => {
        if (c.type !== 'folder') return true;
        const wasLegacy = c.paraRoot || String(c.id || '').startsWith('folder-') && legacyFolders.includes(c);
        return !(wasLegacy && (!c.children || c.children.length === 0));
      });
      if (node.children.length !== before) changed = true;
    };
    pruneEmpty(fs);
    // paraRoot 표식이 남은 비어있지 않은 폴더는 일반 폴더로 전환
    (fs.children || []).forEach((c) => {
      if (c.paraRoot) {
        delete c.paraRoot;
        changed = true;
      }
    });
    if (cleanupEmptyAutoParaFolders(fs)) changed = true;
    // Step 1 backward-compat migration: ensure componentType='project', level, and doc.projectId (string|null)
    (state.paraEntities || []).forEach((e) => { if (e) normalizeParaEntityFields(e); });
    recomputeAllProjectLevels();
    collectDocs(fs).forEach((d) => {
      if (d && d.type === 'doc') {
        const nextPid = getDocProjectId(d);
        if (d.projectId !== nextPid) {
          d.projectId = nextPid;
          changed = true;
        }
      }
    });
    return changed;
  }

  function getUnassignedNodes(visibilityFilter = null) {
    // 3개 영역(프로젝트 · 영역 · 리소스) 중 하나라도 연결되어 있으면(아카이브된 프로젝트/영역/리소스 포함) 미지정 즉시 해제
    const validParaEntityIds = new Set(
      (state.paraEntities || [])
        .filter((e) => ['project', 'area', 'resource', 'archive'].includes(e.paraType))
        .map((e) => e.id)
    );
    const linkedToParaSet = new Set();
    (state.relations || []).forEach((r) => {
      if (r.type === 'project' || r.type === 'area' || r.type === 'resource' || r.type === 'archive') {
        if (validParaEntityIds.has(r.sourceId)) linkedToParaSet.add(r.targetId);
        if (validParaEntityIds.has(r.targetId)) linkedToParaSet.add(r.sourceId);
        // 엔티티와 직접 연결된 경우 모두 미지정 해제
        linkedToParaSet.add(r.sourceId);
        linkedToParaSet.add(r.targetId);
      }
    });

    // 상위 폴더가 프로젝트/영역/자료/보관에 지정되어 있으면 그 하위 모든 문서도 예외 없이 자동 승계(미지정 해제)
    const markFolderDescendantsAssigned = (node, inheritedAssigned = false) => {
      if (!node) return;
      const isAssignedHere = inheritedAssigned || (node.id !== 'root' && linkedToParaSet.has(node.id));
      if (isAssignedHere && node.id !== 'root') linkedToParaSet.add(node.id);
      if (Array.isArray(node.children)) {
        node.children.forEach((child) => markFolderDescendantsAssigned(child, isAssignedHere));
      }
    };
    markFolderDescendantsAssigned(state.fileSystem, false);

    const allNodes = collectAllNodes(state.fileSystem);
    return allNodes.filter((n) => {
      if (!n || n.type !== 'doc') return false;
      if (typeof visibilityFilter === 'function' && !visibilityFilter(n)) return false;
      return !linkedToParaSet.has(n.id);
    });
  }

  function createGuestDefaultData() {
    return {
      id: 'root',
      name: '물리적 자료 보관소 (게스트)',
      type: 'folder',
      icon: '💾',
      children: [
        {
          id: 'guest-welcome-folder',
          name: '시작 가이드',
          type: 'folder',
          icon: '📁',
          children: [
            {
              id: 'guest-welcome-note',
              type: 'doc',
              name: '오프라인 게스트 안내.md',
              icon: '📘',
              tag: '#오프라인 #게스트 #MD',
              link: '',
              summary:
                '## 오프라인 게스트 모드입니다\n\n' +
                '좌측 상단 **🧭 PARA 트리**는 관계 기반 가상 뷰이고, 하단 **💾 물리적 자료 보관소**가 실제 파일 본체입니다.\n\n' +
                '- 물리적 파일은 한 곳에 안전하게 보관하고, 여러 **🚀 프로젝트 · 🧭 영역 · 📚 리소스**에 중복 없이 관계로 연결해 보세요.'
            }
          ]
        }
      ]
    };
  }

  function createDefaultData() {
    return {
      id: 'root',
      name: '물리적 자료 보관소',
      type: 'folder',
      icon: '💾',
      children: [
        {
          id: 'welcome-folder',
          name: '시작 가이드',
          type: 'folder',
          icon: '📁',
          children: [
            {
              id: 'welcome-note',
              type: 'doc',
              name: 'Second Brain OS 사용법.md',
              icon: '✨',
              tag: '#가이드 #MD #PARA',
              link: '',
              summary:
                '## 환영합니다!\n\n' +
                '이 앱은 **🧭 PARA 가상 트리**와 **💾 물리적 자료 보관소(Google Drive 백업 본체)**가 분리된 차세대 Second Brain OS입니다.\n\n' +
                '### 핵심 구조\n' +
                '- **💾 물리적 자료 보관소**: 실제 파일 본체가 저장되고 Google Drive(`SecondBrainOS`)로 백업됩니다.\n' +
                '- **🧭 PARA 트리**: 프로젝트·영역·리소스·아카이브를 선언하고 물리 파일을 관계로 연결하면, 각 프로젝트에서 관련 파일들이 **가상 뷰(허상)**로 보입니다.\n' +
                '- **🕸️ 관계 맵**: 선언된 PARA 열매를 클릭하면 연결된 자료들이 옵시디언처럼 방사형으로 펼쳐집니다.'
            }
          ]
        }
      ]
    };
  }

  function getUserKeys(email) {
    const clean = String(email || '').trim().toLowerCase();
    const prefix = `brainOS_u_${encodeURIComponent(clean)}_`;
    return {
      db: `${prefix}DB`,
      chat: `${prefix}chat`,
      relations: `${prefix}relations`,
      paraEntities: `${prefix}para_entities`,
      deletedParaIds: `${prefix}deleted_para_ids`,
      completedExternalIds: `${prefix}completed_ext_ids`,
      pinnedApps: `${prefix}pinned_apps`,
      syncMeta: `${prefix}sync_meta`,
      globalTemplates: `${prefix}global_templates`,
      lifeGoals: `${prefix}life_goals`,
      gtdTagOptions: `${prefix}gtd_tags`,
      weeklyReview: `${prefix}weekly_review`,
      weeklyReportData: `${prefix}weekly_report_data`,
      changeLogs: `${prefix}change_logs`
    };
  }

  function loadSettings() {
    const emptyKeys = { gemini: '', openai: '', anthropic: '', grok: '' };
    const sessionKeys = global.BrainSecurity ? global.BrainSecurity.loadSessionKeys() : emptyKeys;
    const defaults = {
      keys: { ...emptyKeys, ...sessionKeys },
      customModels: { gemini: '', openai: '', anthropic: '', grok: '' },
      lastProvider: 'gemini',
      lastModel: 'gemini-3.5-flash-lite',
      localBridgeUrl: 'http://127.0.0.1:4820',
      firebaseConfig: { ...DEFAULT_FIREBASE_CONFIG },
      ownerEmail: ''
    };
    try {
      const raw = localStorage.getItem(SETTINGS_KEY);
      if (!raw) return defaults;
      const parsed = JSON.parse(raw);
      const savedFb = parsed.firebaseConfig || {};
      const mergedFb = {
        apiKey: String(savedFb.apiKey || '').trim(),
        authDomain: String(savedFb.authDomain || '').trim(),
        projectId: String(savedFb.projectId || '').trim(),
        storageBucket: String(savedFb.storageBucket || '').trim(),
        messagingSenderId: String(savedFb.messagingSenderId || '').trim(),
        appId: String(savedFb.appId || '').trim()
      };

      // 보안 마이그레이션: 과거 localStorage에 평문 API 키가 남아있다면 세션 메모리로 이전하고 즉시 제거
      let activeKeys = { ...emptyKeys, ...sessionKeys };
      const legacyKeys = parsed.keys || {};
      const hasLegacyPlaintext = Object.values(legacyKeys).some((v) => Boolean(String(v || '').trim()));
      if (hasLegacyPlaintext) {
        activeKeys = {
          gemini: activeKeys.gemini || String(legacyKeys.gemini || '').trim(),
          openai: activeKeys.openai || String(legacyKeys.openai || '').trim(),
          anthropic: activeKeys.anthropic || String(legacyKeys.anthropic || '').trim(),
          grok: activeKeys.grok || String(legacyKeys.grok || '').trim()
        };
        if (global.BrainSecurity) {
          global.BrainSecurity.saveSessionKeys(activeKeys);
        }
        try {
          const scrubbed = { ...parsed, keys: emptyKeys };
          localStorage.setItem(SETTINGS_KEY, JSON.stringify(scrubbed));
        } catch (_) {}
      }

      // 기본 모델 전환 1회 마이그레이션: 기존 기본값(gemini-4-neon) -> gemini-3.5-flash-lite
      try {
        const migKey = 'brainOS_lastModel_default_35fl_v1';
        if (!localStorage.getItem(migKey)) {
          localStorage.setItem(migKey, '1');
          if (!parsed.lastModel || parsed.lastModel === 'gemini-4-neon') {
            parsed.lastModel = 'gemini-3.5-flash-lite';
            localStorage.setItem(SETTINGS_KEY, JSON.stringify({ ...parsed, keys: emptyKeys }));
          }
        }
      } catch (_) {}

      return {
        ...defaults,
        ...parsed,
        keys: activeKeys,
        customModels: { ...defaults.customModels, ...(parsed.customModels || {}) },
        firebaseConfig: mergedFb
      };
    } catch (e) {
      return defaults;
    }
  }

  let syncMeta = {
    updatedAt: 0,
    lastSyncedAt: 0,
    driveDbFileId: '',
    hasUserEdits: false
  };

  const state = {
    fileSystem: createLockedPlaceholderFS(),
    currentFolder: null,
    selectedItem: null,
    undoStack: [],
    clipboard: null,
    settings: loadSettings(),
    chatHistory: [],
    relations: [],
    paraEntities: [],
    deletedParaIds: {},
    completedExternalIds: { gcal: {}, gtasks: {} },
    pinnedAppIds: [],
    globalTemplates: [],
    lifeGoals: JSON.parse(JSON.stringify(DEFAULT_LIFE_GOALS)),
    gtdTagOptions: JSON.parse(JSON.stringify(DEFAULT_GTD_TAG_OPTIONS)),
    weeklyReviewConfig: JSON.parse(JSON.stringify(DEFAULT_WEEKLY_REVIEW_CONFIG)),
    weeklySnapshots: [],
    weeklyFilterPresets: [],
    weeklyComments: {},
    changeLogs: [],
    attachedContextIds: []
  };
  state.currentFolder = state.fileSystem;

  function getActiveUserEmail() {
    return activeUserEmail;
  }

  function switchUser(email) {
    const clean = String(email || '').trim().toLowerCase();
    if (!clean) {
      clearActiveWorkspace();
      return;
    }

    activeUserEmail = clean;
    const keys = getUserKeys(clean);

    // 1. 해당 계정 전용 DB 로드 (없으면 기존 단일 계정 레거시 DB 1회 마이그레이션 검토)
    let loadedFS = null;
    let loadedChat = [];
    let hasLocalUserDb = false;

    try {
      const saved = localStorage.getItem(keys.db);
      if (saved) {
        loadedFS = JSON.parse(saved);
        hasLocalUserDb = true;
      } else {
        // 기존 ownerEmail 또는 최초 사용자가 레거시 단일 DB를 보유한 경우 1회 안전 이전
        const isGuest = clean === 'guest@local.offline';
        const claimedBy = String(localStorage.getItem(LEGACY_CLAIMED_KEY) || '').trim().toLowerCase();
        const prevOwner = String(state.settings.ownerEmail || '').trim().toLowerCase();
        const legacyRaw = localStorage.getItem(LEGACY_V6_DB_KEY) || localStorage.getItem(LEGACY_DB_KEY);
        const canClaimLegacy = !isGuest && Boolean(legacyRaw) && (
          claimedBy === clean ||
          (!claimedBy && (!prevOwner || prevOwner === clean))
        );

        if (canClaimLegacy) {
          loadedFS = JSON.parse(legacyRaw);
          localStorage.setItem(keys.db, JSON.stringify(loadedFS));
          localStorage.setItem(LEGACY_CLAIMED_KEY, clean);
          hasLocalUserDb = true;

          const legacyChatRaw = localStorage.getItem(LEGACY_CHAT_KEY);
          if (legacyChatRaw) {
            try {
              loadedChat = JSON.parse(legacyChatRaw) || [];
              localStorage.setItem(keys.chat, JSON.stringify(loadedChat));
            } catch (_) {}
          }
        }
      }
    } catch (e) {
      console.error('계정별 DB 로드 오류:', e);
    }

    if (!loadedFS) {
      loadedFS = clean === 'guest@local.offline' ? createGuestDefaultData() : createDefaultData();
    }

    // 2. 해당 계정 전용 채팅 로드
    if (loadedChat.length === 0) {
      try {
        const rawChat = localStorage.getItem(keys.chat);
        loadedChat = rawChat ? JSON.parse(rawChat) : [];
      } catch (_) {
        loadedChat = [];
      }
    }

    // 3. 해당 계정 전용 동기화 메타 로드 (타 계정의 driveDbFileId와 절대 섞이지 않음)
    const defaultMeta = {
      updatedAt: hasLocalUserDb ? Date.now() : 0,
      lastSyncedAt: 0,
      driveDbFileId: '',
      hasUserEdits: hasLocalUserDb
    };
    try {
      const rawMeta = localStorage.getItem(keys.syncMeta);
      syncMeta = rawMeta ? { ...defaultMeta, ...JSON.parse(rawMeta) } : defaultMeta;
    } catch (_) {
      syncMeta = defaultMeta;
    }

    // 4. 해당 계정 전용 관계(Relations) 및 홈 화면 고정 앱 로드
    let loadedRelations = [];
    let loadedPinnedApps = [];
    let loadedParaEntities = [];
    let loadedDeletedParaIds = {};
    let loadedCompletedExternalIds = { gcal: {}, gtasks: {} };
    let loadedGlobalTemplates = null;
    let loadedLifeGoals = null;
    let loadedGtdTags = null;
    let loadedWeeklyReview = null;
    let loadedWeeklyReportData = null;
    let loadedChangeLogs = [];
    try { const r = localStorage.getItem(keys.relations); if (r) loadedRelations = JSON.parse(r) || []; } catch (_) {}
    try { const r = localStorage.getItem(keys.pinnedApps); if (r) loadedPinnedApps = JSON.parse(r) || []; } catch (_) {}
    try { const r = localStorage.getItem(keys.paraEntities); if (r) loadedParaEntities = JSON.parse(r) || []; } catch (_) {}
    try { const r = localStorage.getItem(keys.deletedParaIds); if (r) loadedDeletedParaIds = JSON.parse(r) || {}; } catch (_) {}
    try { const r = localStorage.getItem(keys.completedExternalIds); if (r) loadedCompletedExternalIds = JSON.parse(r) || { gcal: {}, gtasks: {} }; } catch (_) {}
    try { const r = localStorage.getItem(keys.globalTemplates); if (r) loadedGlobalTemplates = JSON.parse(r); } catch (_) {}
    try { const r = localStorage.getItem(keys.lifeGoals); if (r) loadedLifeGoals = JSON.parse(r); } catch (_) {}
    try { const r = localStorage.getItem(keys.gtdTagOptions); if (r) loadedGtdTags = JSON.parse(r); } catch (_) {}
    try { const r = localStorage.getItem(keys.weeklyReview); if (r) loadedWeeklyReview = JSON.parse(r); } catch (_) {}
    try { const r = localStorage.getItem(keys.weeklyReportData); if (r) loadedWeeklyReportData = JSON.parse(r); } catch (_) {}
    try { const r = localStorage.getItem(keys.changeLogs); if (r) loadedChangeLogs = JSON.parse(r) || []; } catch (_) {}

    state.fileSystem = loadedFS;
    state.currentFolder = state.fileSystem;
    state.selectedItem = null;
    state.undoStack = [];
    state.clipboard = null;
    state.chatHistory = Array.isArray(loadedChat) ? loadedChat : [];
    state.relations = Array.isArray(loadedRelations) ? loadedRelations : [];
    state.paraEntities = Array.isArray(loadedParaEntities) ? loadedParaEntities : [];
    state.deletedParaIds = pruneDeletedParaIds(loadedDeletedParaIds);
    state.completedExternalIds = pruneCompletedExternalIds(loadedCompletedExternalIds);
    state.pinnedAppIds = Array.isArray(loadedPinnedApps) ? loadedPinnedApps : [];
    state.globalTemplates = Array.isArray(loadedGlobalTemplates)
      ? loadedGlobalTemplates
      : JSON.parse(JSON.stringify(DEFAULT_GLOBAL_TEMPLATES));
    state.lifeGoals = Array.isArray(loadedLifeGoals) && loadedLifeGoals.length === 5
      ? loadedLifeGoals
      : JSON.parse(JSON.stringify(DEFAULT_LIFE_GOALS));
    state.gtdTagOptions = loadedGtdTags && typeof loadedGtdTags === 'object'
      ? {
          contexts: Array.isArray(loadedGtdTags.contexts) && loadedGtdTags.contexts.length ? loadedGtdTags.contexts : [...DEFAULT_GTD_TAG_OPTIONS.contexts],
          times: Array.isArray(loadedGtdTags.times) && loadedGtdTags.times.length ? loadedGtdTags.times : [...DEFAULT_GTD_TAG_OPTIONS.times],
          energies: Array.isArray(loadedGtdTags.energies) && loadedGtdTags.energies.length ? loadedGtdTags.energies : [...DEFAULT_GTD_TAG_OPTIONS.energies]
        }
      : JSON.parse(JSON.stringify(DEFAULT_GTD_TAG_OPTIONS));
    state.weeklyReviewConfig = loadedWeeklyReview && typeof loadedWeeklyReview === 'object'
      ? {
          ...DEFAULT_WEEKLY_REVIEW_CONFIG,
          ...loadedWeeklyReview,
          checklist: { ...DEFAULT_WEEKLY_REVIEW_CONFIG.checklist, ...(loadedWeeklyReview.checklist || {}) }
        }
      : JSON.parse(JSON.stringify(DEFAULT_WEEKLY_REVIEW_CONFIG));
    state.weeklySnapshots = Array.isArray(loadedWeeklyReportData?.weeklySnapshots) ? loadedWeeklyReportData.weeklySnapshots : [];
    state.weeklyFilterPresets = Array.isArray(loadedWeeklyReportData?.weeklyFilterPresets) ? loadedWeeklyReportData.weeklyFilterPresets : [];
    state.weeklyComments = (loadedWeeklyReportData?.weeklyComments && typeof loadedWeeklyReportData.weeklyComments === 'object') ? loadedWeeklyReportData.weeklyComments : {};
    state.changeLogs = Array.isArray(loadedChangeLogs) ? loadedChangeLogs : [];
    state.attachedContextIds = [];

    // 이전 버전(폴더형 PARA) → 가상 PARA 엔티티 구조로 자동 마이그레이션 & 고유 넘버링 보장
    const migrated = normalizeParaWorkspace();
    const numbered = ensureParaNumbers();
    const statusMigrated = normalizeAllDocStatuses();
    if (migrated || numbered || statusMigrated) {
      try {
        localStorage.setItem(keys.db, JSON.stringify(state.fileSystem));
        localStorage.setItem(keys.relations, JSON.stringify(state.relations));
        localStorage.setItem(keys.paraEntities, JSON.stringify(state.paraEntities));
      } catch (_) {}
    }
  }

  const VALID_DOC_STATUSES = ['todo', 'doing', 'blocked', 'done'];

  function inferDocStatus(doc) {
    if (!doc) return 'todo';
    if (doc.completed === true) return 'done';
    if (Array.isArray(doc.nextActions) && doc.nextActions.some((a) => a && a.done)) return 'doing';
    return 'todo';
  }

  function getLocalTodayYmdForStatus() {
    const d = new Date();
    return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`;
  }

  function hasHomeworkKeyword(docOrName) {
    const name = typeof docOrName === 'string' ? docOrName : String(docOrName?.name || '');
    return /\[숙제\]/.test(name);
  }

  function normalizeDocStatus(doc) {
    if (!doc || doc.type !== 'doc') return false;
    let changed = false;
    // 소스로 가져온 카드 중 제목에 [숙제] 키워드가 있으면 자동으로 할일(T)로 분류 (수동 변경한 카드는 존중)
    if (!doc.cardRoleManual && (!doc.cardRole || doc.cardRole === 'S') && hasHomeworkKeyword(doc)) {
      doc.cardRole = 'T';
      doc.cardKind = 'task';
      if (!doc.icon || ['📚', '📝', '📄', '📘', '📗'].includes(doc.icon)) {
        doc.icon = '☑️';
      }
      changed = true;
    }
    if (!VALID_DOC_STATUSES.includes(doc.status)) {
      doc.status = inferDocStatus(doc);
      changed = true;
    }
    if (doc.completed === true && doc.status !== 'done') {
      doc.status = 'done';
      if (!doc.completedAt) doc.completedAt = Date.now();
      changed = true;
    } else if (doc.status === 'done' && doc.completed === undefined) {
      doc.completed = true;
      if (!doc.completedAt) doc.completedAt = Date.now();
      changed = true;
    } else if (doc.completed === false && doc.status === 'done') {
      doc.status = inferDocStatus(doc);
      changed = true;
    }
    if (doc.blockedReason !== undefined && typeof doc.blockedReason !== 'string') {
      doc.blockedReason = String(doc.blockedReason || '');
      changed = true;
    }
    // 마감 지연(endDate < 오늘) 미완료 할일은 자동으로 '막힘(blocked)' 상태로 이동
    // (단, 사용자가 오늘 직접 할 일/진행 중으로 옮긴 카드(overdueUnblockedDate === 오늘)는 존중)
    if (!doc.completed && ['T', 'M'].includes(getCardRole(doc))) {
      const todayYmd = getLocalTodayYmdForStatus();
      const due = String(doc.endDate || '').slice(0, 10);
      if (due && /^\d{4}-\d{2}-\d{2}$/.test(due) && due < todayYmd) {
        if (doc.status !== 'blocked' && doc.overdueUnblockedDate !== todayYmd) {
          doc.status = 'blocked';
          if (!String(doc.blockedReason || '').trim()) {
            doc.blockedReason = '마감 지연';
          }
          changed = true;
        }
      } else if (doc.overdueUnblockedDate) {
        delete doc.overdueUnblockedDate;
        changed = true;
      }
    }
    return changed;
  }

  function normalizeAllDocStatuses() {
    let changed = false;
    collectAllNodes(state.fileSystem).forEach((n) => {
      if (n && n.type === 'doc' && normalizeDocStatus(n)) changed = true;
    });
    return changed;
  }

  function getDocStatus(doc) {
    if (!doc) return 'todo';
    if (doc.completed === true) return 'done';
    if (VALID_DOC_STATUSES.includes(doc.status) && doc.status !== 'done') return doc.status;
    return inferDocStatus(doc);
  }

  function parseHmToMinsForStatus(hm) {
    const m = String(hm || '').trim().match(/^(\d{1,2}):(\d{2})$/);
    if (!m) return null;
    const h = Number(m[1]);
    const mi = Number(m[2]);
    if (h < 0 || h > 23 || mi < 0 || mi > 59) return null;
    return h * 60 + mi;
  }

  function formatMinsToHmForStatus(totalMins) {
    const clamped = Math.max(0, Math.min(23 * 60 + 59, Math.round(totalMins)));
    const h = Math.floor(clamped / 60);
    const mi = clamped % 60;
    return `${String(h).padStart(2, '0')}:${String(mi).padStart(2, '0')}`;
  }

  function setDocStatus(doc, nextStatus, opts = {}) {
    if (!doc || !VALID_DOC_STATUSES.includes(nextStatus)) return false;
    const prevStatus = getDocStatus(doc);
    const todayYmd = getLocalTodayYmdForStatus();
    const ymdRe = /^\d{4}-\d{2}-\d{2}$/;
    const prevStartRaw = String(doc.startDate || '').trim();
    const prevEndRaw = String(doc.endDate || '').trim();
    const prevStartTime = String(doc.startTime || '').trim();
    const prevEndTime = String(doc.endTime || '').trim();
    const oldStart = ymdRe.test(prevStartRaw.slice(0, 10)) ? prevStartRaw.slice(0, 10) : '';
    const oldEnd = ymdRe.test(prevEndRaw.slice(0, 10)) ? prevEndRaw.slice(0, 10) : '';
    const isTaskLike = ['T', 'M'].includes(getCardRole(doc));
    const shouldSyncDates = opts.syncDates !== false && isTaskLike && prevStatus !== nextStatus;

    const shiftPassedTimeForToday = () => {
      if (String(doc.endDate || '').slice(0, 10) !== todayYmd) return;
      const endMins = parseHmToMinsForStatus(doc.endTime);
      if (endMins === null) return;
      const now = new Date();
      const nowMins = now.getHours() * 60 + now.getMinutes();
      if (endMins <= nowMins) {
        const startMins = parseHmToMinsForStatus(doc.startTime);
        const dur = (startMins !== null && endMins > startMins)
          ? Math.max(15, Math.min(360, endMins - startMins))
          : 60;
        const newStart = Math.min(nowMins, 23 * 60 + 45);
        const newEnd = Math.min(newStart + dur, 23 * 60 + 59);
        doc.startTime = formatMinsToHmForStatus(newStart);
        doc.endTime = formatMinsToHmForStatus(newEnd);
        if (doc.coreTime) doc.coreTime = doc.startTime;
      }
    };

    doc.status = nextStatus;
    if (nextStatus === 'done') {
      doc.completed = true;
      if (!doc.completedAt) doc.completedAt = Date.now();
      delete doc.overdueUnblockedDate;
      if (opts.blockedReason === undefined && doc.blockedReason === '마감 지연') {
        doc.blockedReason = '';
      }
      if (shouldSyncDates) {
        if (oldEnd && oldEnd < todayYmd) {
          if (!doc.plannedEndDate) doc.plannedEndDate = oldEnd;
          if (!oldStart || oldStart === oldEnd || oldStart > todayYmd) {
            doc.startDate = todayYmd;
          }
          doc.endDate = todayYmd;
        } else if (oldStart && oldStart > todayYmd) {
          doc.startDate = todayYmd;
          doc.endDate = todayYmd;
        } else if (!oldStart && !oldEnd) {
          doc.startDate = todayYmd;
          doc.endDate = todayYmd;
        }
      }
    } else {
      doc.completed = false;
      doc.completedAt = 0;
      if (nextStatus === 'blocked') {
        delete doc.overdueUnblockedDate;
      } else {
        if (shouldSyncDates) {
          if (nextStatus === 'doing') {
            if (oldEnd && oldEnd < todayYmd) {
              if (!doc.plannedEndDate) doc.plannedEndDate = oldEnd;
              if (!oldStart || oldStart === oldEnd || oldStart > todayYmd) {
                doc.startDate = todayYmd;
              }
              doc.endDate = todayYmd;
            } else if (oldStart && oldStart > todayYmd) {
              doc.startDate = todayYmd;
              if (!oldEnd || oldEnd < todayYmd) doc.endDate = todayYmd;
            } else if (!oldStart && !oldEnd) {
              doc.startDate = todayYmd;
              doc.endDate = todayYmd;
            } else if (oldStart && !oldEnd) {
              doc.endDate = oldStart >= todayYmd ? oldStart : todayYmd;
            } else if (!oldStart && oldEnd) {
              doc.startDate = todayYmd;
            }
            if (String(doc.endDate || '').slice(0, 10) === todayYmd) {
              shiftPassedTimeForToday();
            }
          } else if (nextStatus === 'todo') {
            if (oldEnd && oldEnd < todayYmd) {
              if (!doc.plannedEndDate) doc.plannedEndDate = oldEnd;
              if (!oldStart || oldStart === oldEnd || oldStart > todayYmd) {
                doc.startDate = todayYmd;
              }
              doc.endDate = todayYmd;
              shiftPassedTimeForToday();
            } else if (!oldStart && !oldEnd && opts.targetDateYmd && ymdRe.test(String(opts.targetDateYmd))) {
              doc.startDate = String(opts.targetDateYmd);
              doc.endDate = String(opts.targetDateYmd);
            } else if (prevStatus === 'blocked' && oldEnd === todayYmd) {
              shiftPassedTimeForToday();
            }
          }
        }
        const finalDue = String(doc.endDate || '').slice(0, 10);
        if (finalDue && ymdRe.test(finalDue) && finalDue < todayYmd) {
          doc.overdueUnblockedDate = todayYmd;
        } else {
          delete doc.overdueUnblockedDate;
        }
        if (opts.blockedReason === undefined && doc.blockedReason === '마감 지연') {
          doc.blockedReason = '';
        }
      }
    }
    if (opts.blockedReason !== undefined) {
      doc.blockedReason = String(opts.blockedReason || '').trim();
    }
    const dateChanged =
      String(doc.startDate || '').trim() !== prevStartRaw ||
      String(doc.endDate || '').trim() !== prevEndRaw ||
      String(doc.startTime || '').trim() !== prevStartTime ||
      String(doc.endTime || '').trim() !== prevEndTime;
    if (dateChanged) {
      syncParentTaskPeriod(doc);
    }
    touchNode(doc);
    if (prevStatus !== nextStatus && (prevStatus === 'done' || nextStatus === 'done')) {
      syncCompletedExternalTombstonesForDoc(doc, { silent: true });
    }
    if (!opts.silent) {
      persistFS();
      if ((prevStatus !== nextStatus && (prevStatus === 'done' || nextStatus === 'done')) || dateChanged) {
        notifyDocCompletionChanged(doc);
      }
    } else if (prevStatus !== nextStatus && (prevStatus === 'done' || nextStatus === 'done')) {
      global.BrainGoogleTasks?.pushTaskCompletionNow?.(doc);
      if (doc.completed) global.BrainGoogleCalendar?.deleteSbCalendarEventNow?.(doc);
    }
    if (prevStatus !== nextStatus && !opts.silentLog) {
      const labelMap = { todo: '할 일', doing: '진행 중', blocked: '막힘', done: '완료' };
      const rels = getRelationsForNode(doc.id);
      const proj = (rels.projects || []).find((x) => x.node?.type === 'para-entity')?.node;
      const dateNote = dateChanged
        ? ` · 📅 ${doc.startDate && doc.endDate && doc.startDate !== doc.endDate ? `${doc.startDate}~${doc.endDate}` : (doc.endDate || doc.startDate)}`
        : '';
      logChange({
        category: 'task',
        projectName: proj?.name || '',
        message: `진행 상태 변경 ("${String(doc.name || '').replace(/\.md$/i, '')}"): ${labelMap[prevStatus] || prevStatus} → ${labelMap[nextStatus] || nextStatus}${nextStatus === 'blocked' && doc.blockedReason ? ` (${doc.blockedReason})` : ''}${dateNote}`
      });
    }
    return true;
  }

  function clearActiveWorkspace() {
    activeUserEmail = '';
    syncMeta = {
      updatedAt: 0,
      lastSyncedAt: 0,
      driveDbFileId: '',
      hasUserEdits: false
    };
    state.fileSystem = createLockedPlaceholderFS();
    state.currentFolder = state.fileSystem;
    state.selectedItem = null;
    state.undoStack = [];
    state.clipboard = null;
    state.chatHistory = [];
    state.relations = [];
    state.paraEntities = [];
    state.deletedParaIds = {};
    state.completedExternalIds = { gcal: {}, gtasks: {} };
    state.pinnedAppIds = [];
    state.globalTemplates = [];
    state.lifeGoals = JSON.parse(JSON.stringify(DEFAULT_LIFE_GOALS));
    state.gtdTagOptions = JSON.parse(JSON.stringify(DEFAULT_GTD_TAG_OPTIONS));
    state.weeklyReviewConfig = JSON.parse(JSON.stringify(DEFAULT_WEEKLY_REVIEW_CONFIG));
    state.weeklySnapshots = [];
    state.weeklyFilterPresets = [];
    state.weeklyComments = {};
    state.changeLogs = [];
    state.attachedContextIds = [];
  }

  function getSyncMeta() {
    return { ...syncMeta };
  }

  function setSyncMeta(patch) {
    syncMeta = { ...syncMeta, ...(patch || {}) };
    if (activeUserEmail) {
      try {
        localStorage.setItem(getUserKeys(activeUserEmail).syncMeta, JSON.stringify(syncMeta));
      } catch (_) {}
    }
    return { ...syncMeta };
  }

  function genId() {
    return Date.now().toString(36) + '-' + Math.random().toString(36).slice(2, 7);
  }

  function regenerateIds(node) {
    node.id = genId();
    if (node.children) node.children.forEach(regenerateIds);
  }

  function persistFS(options = {}) {
    if (!activeUserEmail) return;
    normalizeAllDocStatuses();
    recalcAllProjectProgress({ persist: true });
    try {
      localStorage.setItem(getUserKeys(activeUserEmail).db, JSON.stringify(state.fileSystem));
    } catch (_) {}
    if (!options.silent) {
      setSyncMeta({ updatedAt: Date.now(), hasUserEdits: true });
      if (!options.skipDriveSync) {
        global.BrainAppAuth?.scheduleDriveSync?.();
      }
    }
  }

  function getProjectTaskStats(projOrId) {
    const pid = typeof projOrId === 'string' ? projOrId : projOrId?.id;
    if (!pid) return { total: 0, done: 0, progress: 0 };
    const rels = getRelationsForNode(pid);
    const seen = new Set();
    const tasks = [];
    (rels.projects || []).forEach(({ node }) => {
      if (!node || node.type !== 'doc' || seen.has(node.id)) return;
      seen.add(node.id);
      if (getCardRole(node) === 'T') {
        tasks.push(node);
      }
    });
    const total = tasks.length;
    const done = tasks.filter((d) => Boolean(d.completed) || getDocStatus(d) === 'done').length;
    const progress = total > 0 ? Math.round((done / total) * 100) : 0;
    return { total, done, progress };
  }

  function recalcProjectProgress(projOrId, { persist = false } = {}) {
    const ent = typeof projOrId === 'string' ? findParaEntity(projOrId) : projOrId;
    if (!ent || ent.paraType !== 'project') return 0;
    const stats = getProjectTaskStats(ent.id);
    if (ent.progress !== stats.progress) {
      ent.progress = stats.progress;
      if (persist) persistParaEntities({ silent: true });
    }
    return ent.progress;
  }

  function recalcAllProjectProgress({ persist = false } = {}) {
    let changed = false;
    (state.paraEntities || []).forEach((ent) => {
      if (!ent || ent.paraType !== 'project') return;
      const stats = getProjectTaskStats(ent.id);
      if (ent.progress !== stats.progress) {
        ent.progress = stats.progress;
        changed = true;
      }
    });
    if (changed && persist) persistParaEntities({ silent: true });
    return changed;
  }

  function persistSettings() {
    try {
      // 보안: 평문 AI API 키는 절대 localStorage에 저장하지 않습니다.
      const safeToPersist = {
        ...state.settings,
        keys: { gemini: '', openai: '', anthropic: '', grok: '' }
      };
      localStorage.setItem(SETTINGS_KEY, JSON.stringify(safeToPersist));
      if (global.BrainSecurity) {
        global.BrainSecurity.saveSessionKeys(state.settings.keys);
      }
    } catch (_) {}
  }

  function persistChat(options = {}) {
    if (!activeUserEmail) return;
    try {
      localStorage.setItem(getUserKeys(activeUserEmail).chat, JSON.stringify(state.chatHistory.slice(-60)));
    } catch (_) {}
    if (!options.silent) {
      setSyncMeta({ updatedAt: Date.now(), hasUserEdits: true });
    }
  }

  function persistRelations(options = {}) {
    if (!activeUserEmail) return;
    recalcAllProjectProgress({ persist: true });
    try {
      localStorage.setItem(getUserKeys(activeUserEmail).relations, JSON.stringify(state.relations));
    } catch (_) {}
    if (!options.silent) {
      setSyncMeta({ updatedAt: Date.now(), hasUserEdits: true });
      global.BrainAppAuth?.scheduleDriveSync?.();
    }
  }

  function persistPinnedApps(options = {}) {
    if (!activeUserEmail) return;
    try {
      localStorage.setItem(getUserKeys(activeUserEmail).pinnedApps, JSON.stringify(state.pinnedAppIds));
    } catch (_) {}
    if (!options.silent) {
      setSyncMeta({ updatedAt: Date.now(), hasUserEdits: true });
    }
  }

  const SYMMETRIC_REL_TYPES = ['project', 'area', 'resource', 'archive', 'related'];
  const VALID_REL_TYPES = ['project', 'area', 'resource', 'archive', 'parent', 'related', 'reference'];

  let _isPropagatingPara = false;

  function addRelation({ sourceId, targetId, type = 'project', label = '', skipPropagate = false }) {
    if (!sourceId || !targetId || sourceId === targetId) return null;
    const cleanType = VALID_REL_TYPES.includes(type) ? type : 'related';
    const cleanLabel = String(label || '').trim();
    const isSym = SYMMETRIC_REL_TYPES.includes(cleanType);
    const dup = state.relations.find((r) => {
      if (isSym) {
        return r.type === cleanType && (
          (r.sourceId === sourceId && r.targetId === targetId) ||
          (r.sourceId === targetId && r.targetId === sourceId)
        );
      }
      return r.type === cleanType && r.sourceId === sourceId && r.targetId === targetId;
    });
    const sNode = resolveAnyNode(sourceId);
    const tNode = resolveAnyNode(targetId);
    let rel = dup;
    if (dup) {
      if (cleanLabel) {
        dup.label = cleanLabel;
        persistRelations();
      }
    } else {
      rel = {
        id: `rel-${genId()}`,
        sourceId,
        targetId,
        type: cleanType,
        label: cleanLabel,
        createdAt: Date.now()
      };
      state.relations.push(rel);
      persistRelations();
      if (sNode && tNode) {
        const projTarget = sNode.paraType === 'project' ? sNode : (tNode.paraType === 'project' ? tNode : null);
        logChange({
          category: 'relation',
          projectName: projTarget?.name || '',
          message: `관계 연결(${cleanType}): "${sNode.name}" ↔ "${tNode.name}"${cleanLabel ? ` (${cleanLabel})` : ''}`
        });
      }
    }

    // 상위 할일에 프로젝트/영역이 지정되면 하위 일들도 자연스럽게 동일 소속 상속
    if (!skipPropagate && !_isPropagatingPara && sNode && tNode) {
      _isPropagatingPara = true;
      try {
        if (cleanType === 'project' || cleanType === 'area') {
          const docNode = sNode.type === 'doc' ? sNode : (tNode.type === 'doc' ? tNode : null);
          const entNode = sNode.type === 'para-entity' ? sNode : (tNode.type === 'para-entity' ? tNode : null);
          if (docNode && entNode) {
            const descendants = getAllDescendantCards(docNode.id);
            descendants.forEach((desc) => {
              addRelation({ sourceId: desc.id, targetId: entNode.id, type: cleanType, skipPropagate: true });
            });
          }
        } else if (cleanType === 'parent' && sNode.type === 'doc' && tNode.type === 'doc') {
          const parentRels = getRelationsForNode(sNode.id);
          const targets = [tNode, ...getAllDescendantCards(tNode.id)];
          (parentRels.projects || []).forEach(({ node }) => {
            if (node?.type === 'para-entity') {
              targets.forEach((d) => addRelation({ sourceId: d.id, targetId: node.id, type: 'project', skipPropagate: true }));
            }
          });
          (parentRels.areas || []).forEach(({ node }) => {
            if (node?.type === 'para-entity') {
              targets.forEach((d) => addRelation({ sourceId: d.id, targetId: node.id, type: 'area', skipPropagate: true }));
            }
          });
        }
      } finally {
        _isPropagatingPara = false;
      }
    }

    return rel;
  }

  function removeRelation(relId) {
    const targetRel = (state.relations || []).find((r) => r.id === relId);
    const before = state.relations.length;
    state.relations = state.relations.filter((r) => r.id !== relId);
    if (state.relations.length !== before) {
      persistRelations();
      if (targetRel) {
        const sNode = resolveAnyNode(targetRel.sourceId);
        const tNode = resolveAnyNode(targetRel.targetId);
        if (sNode && tNode) {
          logChange({
            category: 'relation',
            projectName: sNode.paraType === 'project' ? sNode.name : (tNode.paraType === 'project' ? tNode.name : ''),
            message: `관계 해제(${targetRel.type}): "${sNode.name}" ↔ "${tNode.name}"`
          });
        }
      }
      return true;
    }
    return false;
  }

  function getRelationsForNode(nodeId) {
    const projects = [];
    const areas = [];
    const resources = [];
    const parents = [];
    const children = [];
    const related = [];
    const references = [];
    const referencedBy = [];

    const archives = [];
    const seenProj = new Set();
    const seenArea = new Set();
    const seenRes = new Set();
    const seenArch = new Set();
    const pushParaEntry = (type, entry) => {
      const id = entry?.node?.id;
      if (!id) return;
      if (type === 'project') { if (!seenProj.has(id)) { seenProj.add(id); projects.push(entry); } }
      else if (type === 'area') { if (!seenArea.has(id)) { seenArea.add(id); areas.push(entry); } }
      else if (type === 'resource') { if (!seenRes.has(id)) { seenRes.add(id); resources.push(entry); } }
      else if (type === 'archive') { if (!seenArch.has(id)) { seenArch.add(id); archives.push(entry); } }
    };

    for (const r of state.relations) {
      if (r.type === 'project' || r.type === 'area' || r.type === 'resource' || r.type === 'archive' || r.type === 'related') {
        if (r.sourceId === nodeId || r.targetId === nodeId) {
          const otherId = r.sourceId === nodeId ? r.targetId : r.sourceId;
          const other = resolveAnyNode(otherId);
          if (other) {
            if (r.type === 'related') related.push({ rel: r, node: other });
            else pushParaEntry(r.type, { rel: r, node: other });
          }
        }
      } else if (r.type === 'parent') {
        if (r.targetId === nodeId) {
          const other = resolveAnyNode(r.sourceId);
          if (other) parents.push({ rel: r, node: other });
        } else if (r.sourceId === nodeId) {
          const other = resolveAnyNode(r.targetId);
          if (other) children.push({ rel: r, node: other });
        }
      } else if (r.type === 'reference') {
        if (r.sourceId === nodeId) {
          const other = resolveAnyNode(r.targetId);
          if (other) references.push({ rel: r, node: other });
        } else if (r.targetId === nodeId) {
          const other = resolveAnyNode(r.sourceId);
          if (other) referencedBy.push({ rel: r, node: other });
        }
      }
    }

    // 1) 탐색기 상위 폴더 → 하위 문서/폴더 PARA 지정 무조건 승계 (Doc/Folder 관점)
    const fsPath = getPathToNode(nodeId);
    if (Array.isArray(fsPath) && fsPath.length > 1) {
      const ancestorIds = new Set(
        fsPath.slice(0, -1)
          .filter((n) => n && n.id && n.id !== 'root')
          .map((n) => n.id)
      );
      if (ancestorIds.size > 0) {
        for (const r of state.relations) {
          if (r.type !== 'project' && r.type !== 'area' && r.type !== 'resource' && r.type !== 'archive') continue;
          let ancId = '';
          let otherId = '';
          if (ancestorIds.has(r.sourceId)) { ancId = r.sourceId; otherId = r.targetId; }
          else if (ancestorIds.has(r.targetId)) { ancId = r.targetId; otherId = r.sourceId; }
          if (!ancId || !otherId) continue;
          const other = resolveAnyNode(otherId);
          if (other && other.type === 'para-entity') {
            pushParaEntry(r.type, {
              rel: { ...r, inheritedFromFolderId: ancId },
              node: other,
              inherited: true
            });
          }
        }
      }
    }

    // 2) PARA 엔티티 관점: 폴더가 연결되어 있으면 그 하위 모든 문서(doc)를 예외 없이 자동 포함
    //    (하위 프로젝트는 상위 프로젝트 상세 뷰의 전용 "하위 프로젝트" 카드 영역에 독립 계층으로 표시)
    if (findParaEntity(nodeId)) {
      const expandFoldersInBucket = (bucket, type) => {
        const snapshot = bucket.slice();
        snapshot.forEach(({ rel, node }) => {
          if (node && node.type === 'folder') {
            const descDocs = collectAllNodes(node).filter((c) => c && c.type === 'doc');
            descDocs.forEach((doc) => {
              pushParaEntry(type, {
                rel: { ...rel, inheritedFromFolderId: node.id },
                node: doc,
                inherited: true
              });
            });
          }
        });
      };
      expandFoldersInBucket(projects, 'project');
      expandFoldersInBucket(areas, 'area');
      expandFoldersInBucket(resources, 'resource');
      expandFoldersInBucket(archives, 'archive');
    }

    const all = [...projects, ...areas, ...resources, ...archives];
    return { projects, areas, resources, archives, all, parents, children, related, references, referencedBy };
  }

  function collectAllNodes(currentNode = state.fileSystem, list = []) {
    if (!currentNode) return list;
    if (currentNode.id !== 'root') list.push(currentNode);
    if (Array.isArray(currentNode.children)) {
      currentNode.children.forEach((c) => collectAllNodes(c, list));
    }
    return list;
  }

  function getSortMode() {
    try {
      return localStorage.getItem('brainOS_sort_mode') || 'default';
    } catch (_) {
      return 'default';
    }
  }

  function setSortMode(mode) {
    try {
      localStorage.setItem('brainOS_sort_mode', mode || 'default');
    } catch (_) {}
  }

  function saveStateForUndo() {
    state.undoStack.push(JSON.stringify(state.fileSystem));
    if (state.undoStack.length > 30) state.undoStack.shift();
  }

  function findNodeAndParent(id, currentNode = state.fileSystem, parent = null) {
    if (!currentNode) return null;
    if (currentNode.id === id) return { node: currentNode, parent };
    if (currentNode.children) {
      for (const child of currentNode.children) {
        const res = findNodeAndParent(id, child, currentNode);
        if (res) return res;
      }
    }
    return null;
  }

  function isDescendant(ancestorId, targetId) {
    const found = findNodeAndParent(ancestorId);
    if (!found) return false;
    return Boolean(findNodeAndParent(targetId, found.node));
  }

  function getPathToNode(targetId, currentNode = state.fileSystem, path = []) {
    const nextPath = [...path, currentNode];
    if (currentNode.id === targetId) return nextPath;
    if (currentNode.children) {
      for (const child of currentNode.children) {
        const res = getPathToNode(targetId, child, nextPath);
        if (res) return res;
      }
    }
    return null;
  }

  function searchNodes(query, currentNode = state.fileSystem, results = []) {
    const q = query.trim().toLowerCase();
    if (!q) return results;
    if (currentNode.id !== 'root') {
      const hay = `${currentNode.name || ''} ${currentNode.tag || ''} ${currentNode.summary || ''}`.toLowerCase();
      if (hay.includes(q)) results.push(currentNode);
    }
    if (currentNode.children) {
      currentNode.children.forEach((c) => searchNodes(q, c, results));
    }
    return results;
  }

  function collectDocsInFolder(folder, docs = []) {
    if (!folder || !folder.children) return docs;
    for (const child of folder.children) {
      if (child.type === 'doc') docs.push(child);
      else if (child.type === 'folder') collectDocsInFolder(child, docs);
    }
    return docs;
  }

  function getTheme() {
    return localStorage.getItem(THEME_KEY) || 'light';
  }

  function setTheme(theme) {
    localStorage.setItem(THEME_KEY, theme);
    document.documentElement.setAttribute('data-theme', theme);
  }

  function persistGlobalTemplates(options = {}) {
    if (!activeUserEmail) return;
    try {
      localStorage.setItem(getUserKeys(activeUserEmail).globalTemplates, JSON.stringify(state.globalTemplates || []));
    } catch (_) {}
    if (!options.silent) {
      setSyncMeta({ updatedAt: Date.now(), hasUserEdits: true });
    }
  }

  function getGlobalTemplates() {
    if (!Array.isArray(state.globalTemplates) || state.globalTemplates.length === 0) {
      state.globalTemplates = JSON.parse(JSON.stringify(DEFAULT_GLOBAL_TEMPLATES));
    }
    return state.globalTemplates;
  }

  function saveGlobalTemplate({ id = '', name = '', content = '' }) {
    const cleanName = String(name || '').trim();
    if (!cleanName) return null;
    const list = getGlobalTemplates();
    const existing = id ? list.find((t) => t.id === id) : null;
    if (existing) {
      existing.name = cleanName;
      existing.content = String(content ?? '');
      existing.updatedAt = Date.now();
      persistGlobalTemplates();
      return existing;
    }
    const created = {
      id: `gtpl-${genId()}`,
      name: cleanName,
      content: String(content ?? ''),
      updatedAt: Date.now()
    };
    list.push(created);
    persistGlobalTemplates();
    return created;
  }

  function deleteGlobalTemplate(id) {
    const list = getGlobalTemplates();
    const before = list.length;
    state.globalTemplates = list.filter((t) => t.id !== id);
    if (state.globalTemplates.length !== before) {
      persistGlobalTemplates();
      return true;
    }
    return false;
  }

  function saveProjectTemplate(projectId, { id = '', name = '', content = '' }) {
    const ent = findParaEntity(projectId);
    const cleanName = String(name || '').trim();
    if (!ent || !cleanName) return null;
    normalizeParaEntityFields(ent);
    if (!Array.isArray(ent.templates)) ent.templates = [];
    const existing = id ? ent.templates.find((t) => t.id === id) : null;
    if (existing) {
      existing.name = cleanName;
      existing.content = String(content ?? '');
      existing.updatedAt = Date.now();
    } else {
      ent.templates.push({
        id: `ptpl-${genId()}`,
        name: cleanName,
        content: String(content ?? ''),
        updatedAt: Date.now()
      });
    }
    ent.updatedAt = Date.now();
    persistParaEntities();
    return existing || ent.templates[ent.templates.length - 1];
  }

  function deleteProjectTemplate(projectId, tplId) {
    const ent = findParaEntity(projectId);
    if (!ent || !Array.isArray(ent.templates)) return false;
    const before = ent.templates.length;
    ent.templates = ent.templates.filter((t) => t.id !== tplId);
    if (ent.templates.length !== before) {
      ent.updatedAt = Date.now();
      persistParaEntities();
      return true;
    }
    return false;
  }

  // ---- Project Risk Management (A/B/C Severity + Scenario -> Markdown Sync) ----
  function addProjectRisk(projectId, { scenario = '', risk = '', level = 'B', mitigation = '', status = 'monitoring' }) {
    const ent = findParaEntity(projectId);
    if (!ent) return null;
    normalizeParaEntityFields(ent);
    const cleanScenario = String(scenario || '').trim();
    const cleanRisk = String(risk || '').trim();
    if (!cleanScenario && !cleanRisk) return null;
    const item = {
      id: `risk-${genId()}`,
      scenario: cleanScenario || '기본 시나리오',
      risk: cleanRisk || cleanScenario,
      level: ['A', 'B', 'C'].includes(level) ? level : 'B',
      mitigation: String(mitigation || '').trim(),
      status: ['monitoring', 'mitigating', 'resolved'].includes(status) ? status : 'monitoring',
      createdAt: Date.now(),
      updatedAt: Date.now()
    };
    ent.risks.push(item);
    ent.updatedAt = Date.now();
    persistParaEntities();
    return item;
  }

  function updateProjectRisk(projectId, riskId, patch = {}) {
    const ent = findParaEntity(projectId);
    if (!ent || !Array.isArray(ent.risks)) return null;
    const item = ent.risks.find((r) => r.id === riskId);
    if (!item) return null;
    if (patch.scenario !== undefined) item.scenario = String(patch.scenario || '').trim();
    if (patch.risk !== undefined) item.risk = String(patch.risk || '').trim();
    if (patch.level && ['A', 'B', 'C'].includes(patch.level)) item.level = patch.level;
    if (patch.mitigation !== undefined) item.mitigation = String(patch.mitigation || '').trim();
    if (patch.status && ['monitoring', 'mitigating', 'resolved'].includes(patch.status)) item.status = patch.status;
    item.updatedAt = Date.now();
    ent.updatedAt = Date.now();
    persistParaEntities();
    return item;
  }

  function deleteProjectRisk(projectId, riskId) {
    const ent = findParaEntity(projectId);
    if (!ent || !Array.isArray(ent.risks)) return false;
    const before = ent.risks.length;
    ent.risks = ent.risks.filter((r) => r.id !== riskId);
    if (ent.risks.length !== before) {
      ent.updatedAt = Date.now();
      persistParaEntities();
      return true;
    }
    return false;
  }

  function renderRisksToMarkdown(ent) {
    if (!ent) return '';
    normalizeParaEntityFields(ent);
    const code = getParaCode(ent);
    const statusMap = { monitoring: '모니터링', mitigating: '대응 중', resolved: '해소됨' };
    const levelLabel = {
      A: '🔴 A등급 (고위험 · 즉시 대응)',
      B: '🟠 B등급 (중위험 · 계획 수립)',
      C: '🟢 C등급 (저위험 · 관찰)'
    };
    const grouped = { A: [], B: [], C: [] };
    (ent.risks || []).forEach((r) => {
      const lv = ['A', 'B', 'C'].includes(r.level) ? r.level : 'B';
      grouped[lv].push(r);
    });
    const lines = [
      `# ${code} ${ent.name} — 리스크 관리 (시나리오 분석)`,
      '',
      `- 최종 갱신: ${new Date().toLocaleString('ko-KR')}`,
      `- 요약: **A등급 ${grouped.A.length}건** · **B등급 ${grouped.B.length}건** · **C등급 ${grouped.C.length}건**`,
      ''
    ];
    ['A', 'B', 'C'].forEach((lv) => {
      lines.push(`## ${levelLabel[lv]}`);
      if (grouped[lv].length === 0) {
        lines.push('- 등록된 리스크 없음');
      } else {
        lines.push('| 시나리오 | 예상 리스크 | 대응 방안 | 상태 |');
        lines.push('|---|---|---|---|');
        grouped[lv].forEach((r) => {
          const escCell = (v) => String(v || '-').replace(/\|/g, '\\|').replace(/\n/g, ' ');
          lines.push(`| ${escCell(r.scenario)} | ${escCell(r.risk)} | ${escCell(r.mitigation)} | ${statusMap[r.status] || '모니터링'} |`);
        });
      }
      lines.push('');
    });
    return lines.join('\n');
  }

  // ---- Unified Card Helpers (Role T/N/S/R/M/L/A, Subtype, Reuse, Extract, GTD, Sub-Cards, Tags, Schedule) ----
  function getCardRole(doc) {
    if (!doc) return 'S';
    if (['T', 'N', 'S', 'R', 'M', 'L', 'A'].includes(doc.cardRole)) return doc.cardRole;
    if (doc.cardKind === 'action' || /#행동|#action\b/i.test(String(doc.tag || ''))) return 'A';
    if (doc.cardKind === 'location' || /#장소|#location\b/i.test(String(doc.tag || ''))) return 'L';
    if (doc.cardKind === 'memo') return 'N';
    if (doc.cardKind === 'milestone') return 'M';
    if (doc.cardKind === 'deliverable') return 'R';
    if (doc.cardKind === 'task' || doc.cardKind === 'event' || doc.isTodayCore || /#할일|#todo\b/i.test(String(doc.tag || '')) || hasHomeworkKeyword(doc)) return 'T';
    if (/#마일스톤|#milestone\b/i.test(String(doc.tag || ''))) return 'M';
    if (/#산출물|#결과|#result\b/i.test(String(doc.tag || ''))) return 'R';
    return 'S';
  }

  function setCardRole(doc, role, resultSubtype) {
    if (!doc || !['T', 'N', 'S', 'R', 'M', 'L', 'A'].includes(role)) return false;
    doc.cardRole = role;
    doc.cardRoleManual = true;
    if (role === 'T') {
      doc.cardKind = 'task';
      if (doc.icon === '📚' || doc.icon === '📝' || doc.icon === '📍' || doc.icon === '⏱️') doc.icon = '☑️';
    }
    if (role === 'N') {
      doc.cardKind = 'memo';
      if (!doc.icon || doc.icon === '📚' || doc.icon === '☑️' || doc.icon === '📍' || doc.icon === '⏱️') doc.icon = '📝';
    }
    if (role === 'L') {
      doc.cardKind = 'location';
      doc.icon = '📍';
    }
    if (role === 'A') {
      doc.cardKind = 'action';
      doc.icon = '⏱️';
      if (!doc.actionMeta || typeof doc.actionMeta !== 'object') {
        doc.actionMeta = { durationSec: 0, steps: [] };
      }
    }
    if (role === 'M') doc.cardKind = 'milestone';
    if (role === 'R') {
      doc.cardKind = 'deliverable';
      if (resultSubtype && ['output', 'trial_error', 'mistake'].includes(resultSubtype)) {
        doc.resultSubtype = resultSubtype;
      } else if (!doc.resultSubtype) {
        doc.resultSubtype = 'output';
      }
    }
    if (role === 'S') {
      if (['deliverable', 'milestone', 'memo', 'task', 'location', 'action'].includes(doc.cardKind)) doc.cardKind = 'note';
    }
    touchNode(doc);
    persistFS();
    return true;
  }

  // 기본 할일 생성 시각 기준 시간창 (오늘 날짜, 현재 시각 ~ +1시간)
  function getDefaultTaskTimeWindow(baseDate = new Date()) {
    const d = baseDate instanceof Date && !Number.isNaN(baseDate.getTime()) ? new Date(baseDate.getTime()) : new Date();
    const ymd = `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`;
    const sh = d.getHours();
    const sm = d.getMinutes();
    const startTime = `${String(sh).padStart(2, '0')}:${String(sm).padStart(2, '0')}`;
    const endMins = Math.min(23 * 60 + 59, sh * 60 + sm + 60);
    const eh = Math.floor(endMins / 60);
    const em = endMins % 60;
    const endTime = `${String(eh).padStart(2, '0')}:${String(em).padStart(2, '0')}`;
    return { startDate: ymd, endDate: ymd, startTime, endTime };
  }

  // 저장된 장소 카드(cardRole === 'L') 목록 반환
  function getSavedLocations(isVisibleFn = null) {
    if (!state.fileSystem) return [];
    const allDocs = collectAllNodes(state.fileSystem).filter((n) => n && n.type === 'doc');
    const out = [];
    allDocs.forEach((doc) => {
      if (typeof isVisibleFn === 'function' && !isVisibleFn(doc)) return;
      if (getCardRole(doc) !== 'L') return;
      const name = String(doc.name || '').replace(/\.md$/i, '').trim();
      if (!name) return;
      let addr = String(doc.location || doc.address || '').trim();
      if (!addr && doc.summary) {
        const m1 = String(doc.summary).match(/(?:^|\n)\s*[-*•]?\s*(?:주소|장소)\s*[:：]\s*([^\n]+)/i);
        if (m1 && m1[1].trim()) addr = m1[1].trim();
        else {
          const firstBodyLine = String(doc.summary)
            .split('\n')
            .map((l) => l.trim())
            .find((l) => l && !l.startsWith('#') && !/^[-*•]?\s*$/.test(l));
          if (firstBodyLine) addr = firstBodyLine.replace(/^[-*•📍]\s*/, '').trim();
        }
      }
      out.push({
        id: doc.id,
        name,
        address: addr || name,
        lat: Number.isFinite(Number(doc.geoLat)) ? Number(doc.geoLat) : null,
        lng: Number.isFinite(Number(doc.geoLng)) ? Number(doc.geoLng) : null,
        doc
      });
    });
    return out.sort((a, b) => a.name.localeCompare(b.name, 'ko'));
  }

  // 장소명 또는 "![장소명]"을 저장된 장소 카드와 매칭해 주소/좌표 해석
  function resolveSavedLocation(rawQuery) {
    const clean = String(rawQuery || '').replace(/^!\[/, '').replace(/\]$/, '').trim();
    if (!clean) return { matched: false, name: '', address: '', lat: null, lng: null, doc: null };
    const key = clean.toLowerCase();
    const keyNoSp = key.replace(/\s+/g, '');
    const places = getSavedLocations();
    const hit =
      places.find((p) => p.name.toLowerCase() === key)
      || places.find((p) => p.name.toLowerCase().replace(/\s+/g, '') === keyNoSp)
      || places.find((p) => p.address.toLowerCase() === key);
    if (hit) {
      return { matched: true, name: hit.name, address: hit.address, lat: hit.lat, lng: hit.lng, doc: hit.doc };
    }
    return { matched: false, name: clean, address: clean, lat: null, lng: null, doc: null };
  }

  // 행동(cardRole === 'A') 총 소요시간(초) 계산 (하위 프로세스 단계가 있으면 합산)
  function getActionTotalSeconds(doc, visited = new Set()) {
    if (!doc || visited.has(doc.id)) return 0;
    visited.add(doc.id);
    const meta = doc.actionMeta && typeof doc.actionMeta === 'object' ? doc.actionMeta : {};
    const steps = Array.isArray(meta.steps) ? meta.steps : [];
    if (steps.length > 0) {
      return steps.reduce((acc, st) => {
        if (!st) return acc;
        if (st.linkedActionId) {
          const linked = findNodeAndParent(st.linkedActionId)?.node;
          if (linked && !visited.has(linked.id)) {
            const linkedSec = getActionTotalSeconds(linked, visited);
            if (linkedSec > 0) return acc + linkedSec;
          }
        }
        return acc + Math.max(0, Number(st.durationSec || 0));
      }, 0);
    }
    return Math.max(0, Number(meta.durationSec || 0));
  }

  // 저장된 행동 카드(cardRole === 'A') 목록 반환
  function getSavedActions(isVisibleFn = null) {
    if (!state.fileSystem) return [];
    const allDocs = collectAllNodes(state.fileSystem).filter((n) => n && n.type === 'doc');
    const out = [];
    allDocs.forEach((doc) => {
      if (typeof isVisibleFn === 'function' && !isVisibleFn(doc)) return;
      if (getCardRole(doc) !== 'A') return;
      const name = String(doc.name || '').replace(/\.md$/i, '').trim();
      if (!name) return;
      out.push({
        id: doc.id,
        name,
        totalSec: getActionTotalSeconds(doc),
        steps: Array.isArray(doc.actionMeta?.steps) ? doc.actionMeta.steps : [],
        doc
      });
    });
    return out.sort((a, b) => a.name.localeCompare(b.name, 'ko'));
  }

  // 캘린더 날짜 표식 (공휴일 / 기념일 / 연차 / 이벤트) — 간트차트 & 구글 캘린더 월별뷰 공유
  const CALENDAR_MARKS_KEY = 'brainOS_calendar_marks_v1';
  const FIXED_KR_HOLIDAYS = {
    '01-01': '신정',
    '03-01': '삼일절',
    '05-05': '어린이날',
    '06-06': '현충일',
    '08-15': '광복절',
    '10-03': '개천절',
    '10-09': '한글날',
    '12-25': '성탄절'
  };

  function getAllCalendarMarks() {
    try {
      const raw = localStorage.getItem(CALENDAR_MARKS_KEY);
      if (raw) {
        const parsed = JSON.parse(raw);
        if (parsed && typeof parsed === 'object') return parsed;
      }
    } catch (_) {}
    return {};
  }

  function saveAllCalendarMarks(map) {
    try {
      localStorage.setItem(CALENDAR_MARKS_KEY, JSON.stringify(map && typeof map === 'object' ? map : {}));
    } catch (_) {}
  }

  function getCalendarDateMark(ymd) {
    const clean = String(ymd || '').slice(0, 10);
    if (!/^\d{4}-\d{2}-\d{2}$/.test(clean)) return null;
    const custom = getAllCalendarMarks()[clean];
    if (custom && custom.type) {
      return { type: custom.type, label: String(custom.label || ''), isCustom: true };
    }
    const mmdd = clean.slice(5);
    if (FIXED_KR_HOLIDAYS[mmdd]) {
      return { type: 'holiday', label: FIXED_KR_HOLIDAYS[mmdd], isBuiltin: true };
    }
    return null;
  }

  function setCalendarDateMark(ymd, mark) {
    const clean = String(ymd || '').slice(0, 10);
    if (!/^\d{4}-\d{2}-\d{2}$/.test(clean)) return false;
    const all = getAllCalendarMarks();
    if (!mark || !mark.type) {
      delete all[clean];
    } else {
      all[clean] = {
        type: String(mark.type),
        label: String(mark.label || '').trim()
      };
    }
    saveAllCalendarMarks(all);
    return true;
  }

  // 다음 프로세스 직렬 연결 (prevDoc -> nextDoc)
  function linkProcessStep(prevDoc, nextDoc) {
    if (!prevDoc || prevDoc.type !== 'doc') return false;
    // 기존 nextStep 해제
    if (prevDoc.nextStepId && prevDoc.nextStepId !== nextDoc?.id) {
      const oldNext = findNodeAndParent(prevDoc.nextStepId)?.node;
      if (oldNext && oldNext.prevStepId === prevDoc.id) oldNext.prevStepId = '';
    }
    if (!nextDoc || nextDoc.id === prevDoc.id) {
      prevDoc.nextStepId = '';
      touchNode(prevDoc);
      persistFS();
      return true;
    }
    // 순환 참조 방지
    let cur = nextDoc;
    const guard = new Set([prevDoc.id]);
    while (cur && cur.nextStepId && !guard.has(cur.nextStepId)) {
      guard.add(cur.nextStepId);
      cur = findNodeAndParent(cur.nextStepId)?.node;
    }
    if (cur && cur.nextStepId === prevDoc.id) return false;
    if (nextDoc.prevStepId && nextDoc.prevStepId !== prevDoc.id) {
      const oldPrev = findNodeAndParent(nextDoc.prevStepId)?.node;
      if (oldPrev && oldPrev.nextStepId === nextDoc.id) oldPrev.nextStepId = '';
    }
    prevDoc.nextStepId = nextDoc.id;
    nextDoc.prevStepId = prevDoc.id;
    touchNode(prevDoc);
    touchNode(nextDoc);
    persistFS();
    return true;
  }

  function setCardResultSubtype(doc, subtype) {
    if (!doc || !['output', 'trial_error', 'mistake'].includes(subtype)) return false;
    doc.cardRole = 'R';
    doc.cardKind = 'deliverable';
    doc.resultSubtype = subtype;
    touchNode(doc);
    persistFS();
    return true;
  }

  function incrementCardReuse(docId) {
    const doc = findNodeAndParent(docId)?.node;
    if (!doc) return 0;
    doc.reuseCount = Number(doc.reuseCount || 0) + 1;
    touchNode(doc);
    persistFS();
    return doc.reuseCount;
  }

  function getRecommendedDeliverables(queryText = '', extraTags = []) {
    const rawTokens = `${queryText || ''} ${(Array.isArray(extraTags) ? extraTags.join(' ') : String(extraTags || ''))}`
      .toLowerCase()
      .split(/[\s,#/_\-()\[\]]+/)
      .map((t) => t.trim())
      .filter((t) => t.length >= 2);
    const tokenSet = new Set(rawTokens);

    const archivedProjects = getParaEntities('project', { onlyArchived: true });
    const allProjects = getParaEntities('project');
    const results = [];
    const seenDoc = new Set();

    const scanProjects = archivedProjects.length > 0 ? archivedProjects : allProjects;
    scanProjects.forEach((proj) => {
      const projHay = `${proj.name || ''} ${proj.summary || ''} ${proj.tag || ''}`.toLowerCase();
      let projScore = 0;
      tokenSet.forEach((tk) => {
        if (projHay.includes(tk)) projScore += 3;
      });

      const docs = getProjectLinkedDocs(proj.id);
      docs.forEach((doc) => {
        if (seenDoc.has(doc.id)) return;
        if (getCardRole(doc) !== 'R') return;
        const docTags = getCardTags(doc).map((t) => t.toLowerCase());
        const docHay = `${doc.name || ''} ${doc.summary || ''} ${docTags.join(' ')}`.toLowerCase();
        let score = projScore + (proj.archived ? 2 : 0) + Math.min(3, Number(doc.reuseCount || 0));
        tokenSet.forEach((tk) => {
          if (docHay.includes(tk)) score += 4;
        });
        const citeBoost = getDeliverableCitationCount(doc.id) * 2;
        if (tokenSet.size === 0 || (score + citeBoost) > (proj.archived ? 2 : 0)) {
          seenDoc.add(doc.id);
          results.push({ doc, project: proj, score: score + citeBoost, citations: getDeliverableCitationCount(doc.id) });
        }
      });
    });

    return results.sort((a, b) => (b.citations - a.citations) || (b.score - a.score) || (Number(b.doc.reuseCount || 0) - Number(a.doc.reuseCount || 0)));
  }

  // ---- Deliverable/Source Citation Count, Task <-> Reference Matching, Card <-> Requirement Linking, Difficulty & Urgency ----
  function getDocReferencingTasks(refDocId, isVisibleFn = null) {
    if (!refDocId) return [];
    const seen = new Set();
    const out = [];
    (state.relations || []).forEach((r) => {
      if (r.type !== 'reference') return;
      let otherId = null;
      if (r.targetId === refDocId) otherId = r.sourceId;
      else if (r.sourceId === refDocId) otherId = r.targetId;
      if (!otherId || seen.has(otherId)) return;
      const node = findNodeAndParent(otherId)?.node;
      if (!node || node.type !== 'doc') return;
      if (typeof isVisibleFn === 'function' && !isVisibleFn(node)) return;
      const role = getCardRole(node);
      if (role === 'T' || role === 'M') {
        seen.add(otherId);
        out.push(node);
      }
    });
    return out;
  }

  function getDeliverableCitationCount(docId) {
    if (!docId) return 0;
    const node = findNodeAndParent(docId)?.node;
    const taskRefs = getDocReferencingTasks(docId).length;
    const reuse = Number(node?.reuseCount || 0);
    return taskRefs + reuse;
  }

  function getTaskReferencedDocs(taskDocId, isVisibleFn = null) {
    if (!taskDocId) return [];
    const seen = new Set();
    const out = [];
    (state.relations || []).forEach((r) => {
      if (r.type !== 'reference') return;
      let otherId = null;
      if (r.sourceId === taskDocId) otherId = r.targetId;
      else if (r.targetId === taskDocId) otherId = r.sourceId;
      if (!otherId || seen.has(otherId)) return;
      const node = findNodeAndParent(otherId)?.node;
      if (!node || node.type !== 'doc') return;
      if (typeof isVisibleFn === 'function' && !isVisibleFn(node)) return;
      const role = getCardRole(node);
      if (role === 'S' || role === 'R') {
        seen.add(otherId);
        out.push(node);
      }
    });
    return out;
  }

  function toggleTaskReferenceDoc(taskDocId, refDocId) {
    if (!taskDocId || !refDocId || taskDocId === refDocId) return false;
    const existing = (state.relations || []).find(
      (r) => r.type === 'reference' && (
        (r.sourceId === taskDocId && r.targetId === refDocId) ||
        (r.sourceId === refDocId && r.targetId === taskDocId)
      )
    );
    if (existing) {
      removeRelation(existing.id);
      return false;
    }
    addRelation({ sourceId: taskDocId, targetId: refDocId, type: 'reference', label: '참조' });
    return true;
  }

  function getCardLinkedRequirementIds(doc) {
    if (!doc || !Array.isArray(doc.linkedReqIds)) return [];
    return doc.linkedReqIds.filter(Boolean);
  }

  function toggleCardRequirementLink(doc, reqId) {
    if (!doc || !reqId) return false;
    if (!Array.isArray(doc.linkedReqIds)) doc.linkedReqIds = [];
    const idx = doc.linkedReqIds.indexOf(reqId);
    if (idx >= 0) {
      doc.linkedReqIds.splice(idx, 1);
      touchNode(doc);
      persistFS();
      return false;
    }
    doc.linkedReqIds.push(reqId);
    touchNode(doc);
    persistFS();
    return true;
  }

  function getCardsLinkedToRequirement(projectId, reqId, isVisibleFn = null) {
    if (!projectId || !reqId) return [];
    const docs = getProjectLinkedDocs(projectId, isVisibleFn);
    return docs.filter((d) => Array.isArray(d.linkedReqIds) && d.linkedReqIds.includes(reqId));
  }

  function setCardDifficulty(doc, diff) {
    if (!doc) return;
    doc.difficulty = ['easy', 'medium', 'hard'].includes(diff) ? diff : 'medium';
    touchNode(doc);
    persistFS();
  }

  function setCardUrgent(doc, flag) {
    if (!doc) return;
    doc.isUrgent = Boolean(flag);
    touchNode(doc);
    persistFS();
  }

  // ---- Life Goals (5), GTD Tags, Weekly Review, Project Hierarchy, Change Logs, Relation Export/Import ----
  function persistLifeGoals() {
    if (!activeUserEmail) return;
    try { localStorage.setItem(getUserKeys(activeUserEmail).lifeGoals, JSON.stringify(state.lifeGoals || [])); } catch (_) {}
    setSyncMeta({ updatedAt: Date.now(), hasUserEdits: true });
  }

  function saveLifeGoals(goalsArr) {
    const clean = DEFAULT_LIFE_GOALS.map((def, idx) => {
      const src = Array.isArray(goalsArr) ? (goalsArr[idx] || {}) : {};
      return {
        id: src.id || def.id,
        title: String(src.title || '').trim(),
        desc: String(src.desc || '').trim(),
        color: src.color || def.color
      };
    });
    state.lifeGoals = clean;
    persistLifeGoals();
    logChange({ category: 'goal', message: '인생 중요 목표 5가지 업데이트' });
    return clean;
  }

  function getLifeGoalById(id) {
    if (!id) return null;
    return (state.lifeGoals || []).find((g) => g.id === id && g.title) || null;
  }

  function persistGtdTagOptions() {
    if (!activeUserEmail) return;
    try { localStorage.setItem(getUserKeys(activeUserEmail).gtdTagOptions, JSON.stringify(state.gtdTagOptions)); } catch (_) {}
  }

  function addCustomGtdTag(group, rawTag) {
    if (!['contexts', 'times', 'energies'].includes(group)) return '';
    let clean = String(rawTag || '').trim();
    if (!clean) return '';
    if (!clean.startsWith('@')) clean = `@${clean}`;
    if (!state.gtdTagOptions[group]) state.gtdTagOptions[group] = [];
    if (!state.gtdTagOptions[group].includes(clean)) {
      state.gtdTagOptions[group].push(clean);
      persistGtdTagOptions();
    }
    return clean;
  }

  function persistWeeklyReviewConfig() {
    if (!activeUserEmail) return;
    try { localStorage.setItem(getUserKeys(activeUserEmail).weeklyReview, JSON.stringify(state.weeklyReviewConfig)); } catch (_) {}
  }

  function updateWeeklyReviewConfig(patch = {}) {
    state.weeklyReviewConfig = {
      ...DEFAULT_WEEKLY_REVIEW_CONFIG,
      ...(state.weeklyReviewConfig || {}),
      ...patch,
      checklist: {
        ...DEFAULT_WEEKLY_REVIEW_CONFIG.checklist,
        ...(state.weeklyReviewConfig?.checklist || {}),
        ...(patch.checklist || {})
      }
    };
    persistWeeklyReviewConfig();
    return state.weeklyReviewConfig;
  }

  // ---- Weekly Report (B-Plan Swimlane + Archive) Data & Highlight Meta ----
  function persistWeeklyReportData(options = {}) {
    if (!activeUserEmail) return;
    try {
      const payload = {
        weeklySnapshots: Array.isArray(state.weeklySnapshots) ? state.weeklySnapshots : [],
        weeklyFilterPresets: Array.isArray(state.weeklyFilterPresets) ? state.weeklyFilterPresets : [],
        weeklyComments: (state.weeklyComments && typeof state.weeklyComments === 'object') ? state.weeklyComments : {}
      };
      localStorage.setItem(getUserKeys(activeUserEmail).weeklyReportData, JSON.stringify(payload));
    } catch (_) {}
    if (!options.silent) {
      setSyncMeta({ updatedAt: Date.now(), hasUserEdits: true });
      if (!options.skipDriveSync) {
        global.BrainAppAuth?.scheduleDriveSync?.();
      }
    }
  }

  function getHighlightMeta(doc) {
    const raw = (doc && doc.highlightMeta && typeof doc.highlightMeta === 'object') ? doc.highlightMeta : {};
    const validImpact = ['S', 'A', 'B', 'C'].includes(raw.impactLevel) ? raw.impactLevel : '';
    const validRole = ['주도', '협업', '지원'].includes(raw.roleType) ? raw.roleType : '';
    const tags = Array.isArray(raw.competencyTags)
      ? raw.competencyTags.map((t) => String(t || '').trim()).filter(Boolean)
      : [];
    return {
      isKeyHighlight: Boolean(raw.isKeyHighlight),
      includeInMeeting: raw.includeInMeeting !== undefined ? Boolean(raw.includeInMeeting) : true,
      impactLevel: validImpact,
      roleType: validRole,
      quantMetric: String(raw.quantMetric || '').trim(),
      competencyTags: tags,
      starNote: String(raw.starNote || '').trim(),
      starS: String(raw.starS || '').trim(),
      starT: String(raw.starT || '').trim(),
      starA: String(raw.starA || '').trim(),
      starR: String(raw.starR || '').trim()
    };
  }

  function updateHighlightMeta(doc, patch = {}) {
    if (!doc || typeof doc !== 'object') return null;
    const cur = getHighlightMeta(doc);
    const merged = { ...cur, ...(patch || {}) };
    if (Array.isArray(merged.competencyTags)) {
      merged.competencyTags = Array.from(new Set(
        merged.competencyTags
          .map((t) => String(t || '').trim())
          .filter(Boolean)
          .map((t) => (t.startsWith('#') ? t : `#${t}`))
      )).slice(0, 12);
    } else {
      merged.competencyTags = [];
    }
    if (!['S', 'A', 'B', 'C', ''].includes(merged.impactLevel)) merged.impactLevel = '';
    if (!['주도', '협업', '지원', ''].includes(merged.roleType)) merged.roleType = '';
    merged.isKeyHighlight = Boolean(merged.isKeyHighlight);
    merged.includeInMeeting = merged.includeInMeeting !== false;
    merged.quantMetric = String(merged.quantMetric || '').trim();
    merged.starNote = String(merged.starNote || '').trim();
    merged.starS = String(merged.starS || '').trim();
    merged.starT = String(merged.starT || '').trim();
    merged.starA = String(merged.starA || '').trim();
    merged.starR = String(merged.starR || '').trim();
    doc.highlightMeta = merged;
    touchNode(doc);
    persistFS();
    return doc.highlightMeta;
  }

  function getWeeklySnapshots() {
    return Array.isArray(state.weeklySnapshots) ? state.weeklySnapshots : [];
  }

  function saveWeeklySnapshot(snapshot) {
    if (!snapshot || !snapshot.weekKey) return null;
    if (!Array.isArray(state.weeklySnapshots)) state.weeklySnapshots = [];
    const cloned = JSON.parse(JSON.stringify(snapshot));
    const idx = state.weeklySnapshots.findIndex((s) => s && s.weekKey === cloned.weekKey);
    if (idx >= 0) state.weeklySnapshots[idx] = cloned;
    else state.weeklySnapshots.unshift(cloned);
    state.weeklySnapshots.sort((a, b) => String(b.weekKey || '').localeCompare(String(a.weekKey || '')));
    persistWeeklyReportData();
    global.BrainAppAuth?.pushDriveNow?.();
    return cloned;
  }

  function deleteWeeklySnapshot(weekKey) {
    if (!weekKey || !Array.isArray(state.weeklySnapshots)) return false;
    const before = state.weeklySnapshots.length;
    state.weeklySnapshots = state.weeklySnapshots.filter((s) => s && s.weekKey !== weekKey);
    if (state.weeklySnapshots.length !== before) {
      persistWeeklyReportData();
      return true;
    }
    return false;
  }

  function getWeeklyFilterPresets() {
    return Array.isArray(state.weeklyFilterPresets) ? state.weeklyFilterPresets : [];
  }

  function saveWeeklyFilterPreset(preset) {
    if (!preset || !String(preset.name || '').trim()) return null;
    if (!Array.isArray(state.weeklyFilterPresets)) state.weeklyFilterPresets = [];
    const cleanName = String(preset.name).trim().slice(0, 32);
    const id = preset.id || `wrp-${genId()}`;
    const entry = {
      id,
      name: cleanName,
      hideDocs: preset.hideDocs !== false,
      quickFilter: String(preset.quickFilter || 'all'),
      sortLane: String(preset.sortLane || 'default'),
      sortCard: Array.isArray(preset.sortCard) ? preset.sortCard.slice(0, 3) : ['priority', 'impact', 'date'],
      selectedProjects: Array.isArray(preset.selectedProjects) ? preset.selectedProjects : [],
      roles: Array.isArray(preset.roles) ? preset.roles : ['T', 'M', 'R'],
      search: String(preset.search || ''),
      showEmptyLanes: Boolean(preset.showEmptyLanes)
    };
    const idx = state.weeklyFilterPresets.findIndex((p) => p && (p.id === id || p.name === cleanName));
    if (idx >= 0) {
      state.weeklyFilterPresets[idx] = entry;
    } else {
      if (state.weeklyFilterPresets.length >= 5) {
        return { error: 'LIMIT', max: 5 };
      }
      state.weeklyFilterPresets.push(entry);
    }
    persistWeeklyReportData();
    return entry;
  }

  function deleteWeeklyFilterPreset(id) {
    if (!id || !Array.isArray(state.weeklyFilterPresets)) return false;
    const before = state.weeklyFilterPresets.length;
    state.weeklyFilterPresets = state.weeklyFilterPresets.filter((p) => p && p.id !== id);
    if (state.weeklyFilterPresets.length !== before) {
      persistWeeklyReportData();
      return true;
    }
    return false;
  }

  function getWeeklyComment(weekKey) {
    if (!weekKey || !state.weeklyComments || typeof state.weeklyComments !== 'object') return '';
    return String(state.weeklyComments[weekKey] || '');
  }

  function setWeeklyComment(weekKey, text) {
    if (!weekKey) return;
    if (!state.weeklyComments || typeof state.weeklyComments !== 'object') state.weeklyComments = {};
    state.weeklyComments[weekKey] = String(text || '');
    persistWeeklyReportData();
  }

  function getLocalYmd(d = new Date()) {
    return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`;
  }

  function persistChangeLogs() {
    if (!activeUserEmail) return;
    try { localStorage.setItem(getUserKeys(activeUserEmail).changeLogs, JSON.stringify((state.changeLogs || []).slice(0, 400))); } catch (_) {}
  }

  function logChange({ category = 'general', projectName = '', message = '' }) {
    if (!activeUserEmail || !message) return;
    const now = new Date();
    const entry = {
      id: `log-${genId()}`,
      date: getLocalYmd(now),
      time: `${String(now.getHours()).padStart(2, '0')}:${String(now.getMinutes()).padStart(2, '0')}`,
      ts: now.getTime(),
      category: String(category || 'general'),
      projectName: String(projectName || '').trim(),
      message: String(message || '').trim()
    };
    if (!Array.isArray(state.changeLogs)) state.changeLogs = [];
    state.changeLogs.unshift(entry);
    if (state.changeLogs.length > 400) state.changeLogs.length = 400;
    persistChangeLogs();
  }

  function getChangeLogsGroupedByDate(filterCat = 'all', query = '') {
    const q = String(query || '').trim().toLowerCase();
    const groups = new Map();
    (state.changeLogs || []).forEach((log) => {
      if (filterCat !== 'all' && log.category !== filterCat) return;
      if (q && !`${log.projectName || ''} ${log.message || ''} ${log.date || ''}`.toLowerCase().includes(q)) return;
      const d = log.date || '기타';
      if (!groups.has(d)) groups.set(d, []);
      groups.get(d).push(log);
    });
    return Array.from(groups.entries()).sort((a, b) => b[0].localeCompare(a[0]));
  }

  // ---- Project Hierarchy (Level 1 = Top, Drag & Drop Nesting / Unnesting) ----
  function getProjectLevel(projectId) {
    let level = 1;
    let cur = findParaEntity(projectId);
    const seen = new Set();
    while (cur && cur.parentProjectId && !seen.has(cur.id)) {
      seen.add(cur.id);
      const p = findParaEntity(cur.parentProjectId);
      if (!p) break;
      level++;
      cur = p;
      if (level > 10) break;
    }
    return level;
  }

  function isProjectAncestor(possibleAncestorId, targetId) {
    let cur = findParaEntity(targetId);
    const seen = new Set();
    while (cur && cur.parentProjectId && !seen.has(cur.id)) {
      seen.add(cur.id);
      if (cur.parentProjectId === possibleAncestorId) return true;
      cur = findParaEntity(cur.parentProjectId);
    }
    return false;
  }

  function recomputeAllProjectLevels() {
    (state.paraEntities || []).forEach((e) => {
      if (e && e.paraType === 'project') {
        e.componentType = 'project';
        e.level = getProjectLevel(e.id);
      }
    });
  }

  function setProjectParent(childId, parentId = '') {
    const child = findParaEntity(childId);
    if (!child || child.paraType !== 'project') return false;
    if (parentId && (parentId === childId || isProjectAncestor(childId, parentId))) return false;
    child.parentProjectId = parentId ? String(parentId) : '';
    child.updatedAt = Date.now();
    recomputeAllProjectLevels();
    persistParaEntities();
    const parent = parentId ? findParaEntity(parentId) : null;
    logChange({
      category: 'project',
      projectName: child.name,
      message: parent
        ? `프로젝트 계층 변경: "${child.name}" → "${parent.name}" 하위 (Lv.${getProjectLevel(child.id)})`
        : `프로젝트 계층 해제: "${child.name}" 최상위 (Lv.1)`
    });
    return true;
  }

  // ---- GTD Next Actions & Current Running Tasks & Overdue->Waiting Auto-Sync ----
  function isTaskCurrentlyRunning(doc, todayYmd = getLocalYmd()) {
    if (!doc || doc.completed) return false;
    if (getCardRole(doc) !== 'T') return false;
    const s = String(doc.startDate || '').trim();
    const e = String(doc.endDate || '').trim();
    if (!s && !e) return false;
    if (s && e) return todayYmd >= s && todayYmd <= e;
    if (s) return todayYmd >= s;
    return todayYmd <= e;
  }

  function addNextActionToDoc(doc, { text = '', context = '@PC', time = '@30분', energy = '@중간' }) {
    if (!doc || !String(text || '').trim()) return null;
    if (!Array.isArray(doc.nextActions)) doc.nextActions = [];
    const na = {
      id: `na-${genId()}`,
      text: String(text).trim(),
      context: String(context || '@PC').trim(),
      time: String(time || '@30분').trim(),
      energy: String(energy || '@중간').trim(),
      done: false,
      createdAt: Date.now()
    };
    doc.nextActions.push(na);
    touchNode(doc);
    persistFS();
    const rels = getRelationsForNode(doc.id);
    const proj = (rels.projects || []).find((x) => x.node?.type === 'para-entity')?.node;
    logChange({
      category: 'task',
      projectName: proj?.name || '',
      message: `다음 행동 추가 ("${doc.name.replace(/\.md$/i, '')}"): ${na.text} [${na.context} ${na.time} ${na.energy}]`
    });
    return na;
  }

  function toggleNextActionOnDoc(doc, naId) {
    if (!doc || !Array.isArray(doc.nextActions)) return false;
    const item = doc.nextActions.find((x) => x.id === naId);
    if (!item) return false;
    item.done = !item.done;
    if (item.done && !doc.completed && getDocStatus(doc) === 'todo') {
      doc.status = 'doing';
    }
    touchNode(doc);
    persistFS();
    return true;
  }

  function deleteNextActionOnDoc(doc, naId) {
    if (!doc || !Array.isArray(doc.nextActions)) return false;
    const before = doc.nextActions.length;
    doc.nextActions = doc.nextActions.filter((x) => x.id !== naId);
    if (doc.nextActions.length !== before) {
      touchNode(doc);
      persistFS();
      return true;
    }
    return false;
  }

  function syncOverdueTasksToWaiting(todayYmd = getLocalYmd()) {
    let movedCount = 0;
    collectAllNodes(state.fileSystem).forEach((doc) => {
      if (!doc || doc.type !== 'doc' || doc.completed) return;
      if (getCardRole(doc) !== 'T') return;
      if (doc.endDate && doc.endDate < todayYmd) {
        if (doc.gtdStatus !== 'waiting' || !doc.missedToWaiting) {
          doc.gtdStatus = 'waiting';
          doc.missedToWaiting = true;
          movedCount++;
        }
      } else if (doc.missedToWaiting && (!doc.endDate || doc.endDate >= todayYmd)) {
        doc.missedToWaiting = false;
        if (doc.gtdStatus === 'waiting' && !doc.delegatedTo) doc.gtdStatus = 'active';
      }
    });
    if (movedCount > 0) persistFS({ silent: true });
    return movedCount;
  }

  function getProjectOverdueMissedTasks(projectId, visibilityFilter = null, todayYmd = getLocalYmd()) {
    return getProjectLinkedDocs(projectId, visibilityFilter).filter((d) =>
      !d.completed && getCardRole(d) === 'T' && ((d.endDate && d.endDate < todayYmd) || d.missedToWaiting)
    );
  }

  function getProjectNextActionEntries(projectId, visibilityFilter = null) {
    const docs = projectId
      ? getProjectLinkedDocs(projectId, visibilityFilter)
      : collectAllNodes(state.fileSystem).filter((n) => n && n.type === 'doc' && (!visibilityFilter || visibilityFilter(n)));
    const entries = [];
    const todayYmd = getLocalYmd();
    docs.forEach((doc) => {
      if (doc.completed) return;
      const rels = getRelationsForNode(doc.id);
      const proj = projectId
        ? findParaEntity(projectId)
        : ((rels.projects || []).find((x) => x.node?.type === 'para-entity')?.node || null);
      const running = isTaskCurrentlyRunning(doc, todayYmd);
      // 1. Explicit sub nextActions on this doc
      if (Array.isArray(doc.nextActions)) {
        doc.nextActions.forEach((na) => {
          if (na.done) return;
          entries.push({
            kind: 'sub-action',
            id: na.id,
            text: na.text,
            context: na.context || '@PC',
            time: na.time || '@30분',
            energy: na.energy || '@중간',
            doc,
            project: proj,
            isRunningTask: running
          });
        });
      }
      // 2. Standalone next action card (gtdStatus === 'next')
      if (doc.gtdStatus === 'next' && getCardRole(doc) === 'T') {
        entries.push({
          kind: 'card-action',
          id: `card-${doc.id}`,
          text: String(doc.name || '').replace(/\.md$/i, ''),
          context: doc.gtdContext || '@PC',
          time: doc.gtdTime || '@30분',
          energy: doc.gtdEnergy || '@중간',
          doc,
          project: proj,
          isRunningTask: running
        });
      }
    });
    return entries;
  }

  // ---- Local Folder Relation File Export & Import (Skipping Missing Files Silently!) ----
  function getNodeRelativePathString(nodeId) {
    const pathNodes = getPathToNode(nodeId) || [];
    if (pathNodes.length <= 1) return '';
    return pathNodes.slice(1).map((n) => n.name).join('/');
  }

  function buildRelationsExportPayload() {
    const docMetaById = {};
    collectAllNodes(state.fileSystem).forEach((n) => {
      if (!n || n.id === 'root') return;
      docMetaById[n.id] = {
        id: n.id,
        name: n.name,
        type: n.type,
        relPath: getNodeRelativePathString(n.id),
        cardRole: n.type === 'doc' ? getCardRole(n) : undefined,
        resultSubtype: n.resultSubtype || undefined,
        isTodayCore: Boolean(n.isTodayCore) || undefined,
        aiVisibility: n.aiVisibility || undefined,
        customTags: Array.isArray(n.customTags) ? n.customTags : undefined,
        startDate: n.startDate || undefined,
        endDate: n.endDate || undefined,
        gtdStatus: n.gtdStatus || undefined,
        gtdContext: n.gtdContext || undefined,
        gtdTime: n.gtdTime || undefined,
        gtdEnergy: n.gtdEnergy || undefined,
        nextActions: Array.isArray(n.nextActions) && n.nextActions.length ? n.nextActions : undefined,
        status: n.status || undefined,
        blockedReason: n.blockedReason || undefined,
        assignedAgent: n.assignedAgent || undefined,
        completed: n.completed !== undefined ? Boolean(n.completed) : undefined,
        completedAt: n.completedAt || undefined,
        extractStage: n.extractStage || undefined,
        reuseCount: n.reuseCount || undefined,
        highlightMeta: (n.highlightMeta && typeof n.highlightMeta === 'object') ? n.highlightMeta : undefined,
        cardOrigin: n.cardOrigin || undefined,
        externalOrigin: (n.externalOrigin && typeof n.externalOrigin === 'object') ? n.externalOrigin : undefined
      };
    });

    const exportedRelations = (state.relations || []).map((r) => {
      const s = resolveAnyNode(r.sourceId);
      const t = resolveAnyNode(r.targetId);
      return {
        id: r.id,
        type: r.type,
        label: r.label || '',
        sourceKind: s?.type === 'para-entity' ? 'para' : 'node',
        sourceId: r.sourceId,
        sourcePath: s?.type === 'para-entity' ? s.id : getNodeRelativePathString(r.sourceId),
        sourceName: s?.name || '',
        targetKind: t?.type === 'para-entity' ? 'para' : 'node',
        targetId: r.targetId,
        targetPath: t?.type === 'para-entity' ? t.id : getNodeRelativePathString(r.targetId),
        targetName: t?.name || ''
      };
    });

    return {
      format: 'secondbrain-relations-v1',
      exportedAt: new Date().toISOString(),
      paraEntities: state.paraEntities || [],
      deletedParaIds: pruneDeletedParaIds(state.deletedParaIds),
      lifeGoals: state.lifeGoals || [],
      weeklySnapshots: state.weeklySnapshots || [],
      weeklyFilterPresets: state.weeklyFilterPresets || [],
      weeklyComments: state.weeklyComments || {},
      fileMeta: Object.values(docMetaById),
      relations: exportedRelations
    };
  }

  function importRelationsExportPayload(payload) {
    if (!payload || !Array.isArray(payload.relations)) {
      throw new Error('올바른 관계 파일(.json) 형식이 아닙니다.');
    }

    // Build lookup index of existing files in current workspace/local folder
    const allNodes = collectAllNodes(state.fileSystem);
    const byId = new Map();
    const byPath = new Map();
    const byName = new Map();
    allNodes.forEach((n) => {
      byId.set(n.id, n);
      const rp = getNodeRelativePathString(n.id).toLowerCase();
      if (rp) byPath.set(rp, n);
      const nm = String(n.name || '').toLowerCase();
      if (nm && !byName.has(nm)) byName.set(nm, n);
    });

    // 1. Merge PARA entities (respecting deletedParaIds tombstones)
    const deletedMap = pruneDeletedParaIds(state.deletedParaIds);
    if (payload.deletedParaIds && typeof payload.deletedParaIds === 'object') {
      Object.keys(payload.deletedParaIds).forEach((id) => {
        const ts = Number(payload.deletedParaIds[id] || 0);
        if (id && Number.isFinite(ts) && ts > Number(deletedMap[id] || 0)) deletedMap[id] = ts;
      });
    }
    state.deletedParaIds = pruneDeletedParaIds(deletedMap);
    let paraAdded = 0;
    const paraIdRemap = new Map();
    (payload.paraEntities || []).forEach((ent) => {
      if (!ent || !ent.name) return;
      const entTs = Math.max(Number(ent.updatedAt || 0), Number(ent.createdAt || 0));
      if (ent.id && Number(state.deletedParaIds[ent.id] || 0) >= entTs && state.deletedParaIds[ent.id]) return;
      const existing = findParaEntity(ent.id) || (state.paraEntities || []).find(
        (e) => e.paraType === ent.paraType && String(e.name).toLowerCase() === String(ent.name).toLowerCase()
      );
      if (existing) {
        paraIdRemap.set(ent.id, existing.id);
      } else {
        const clone = normalizeParaEntityFields(JSON.parse(JSON.stringify(ent)));
        state.paraEntities.push(clone);
        paraIdRemap.set(ent.id, clone.id);
        paraAdded++;
      }
    });
    if (paraAdded > 0) {
      ensureParaNumbers();
      persistParaEntities();
    }

    // 1-b. Merge weekly report snapshots, filter presets, and comments
    let wrChanged = false;
    if (Array.isArray(payload.weeklySnapshots) && payload.weeklySnapshots.length > 0) {
      const snapMap = new Map((state.weeklySnapshots || []).map((s) => [s.weekKey, s]));
      payload.weeklySnapshots.forEach((s) => {
        if (s && s.weekKey && !snapMap.has(s.weekKey)) {
          snapMap.set(s.weekKey, JSON.parse(JSON.stringify(s)));
          wrChanged = true;
        }
      });
      state.weeklySnapshots = Array.from(snapMap.values()).sort((a, b) => String(b.weekKey || '').localeCompare(String(a.weekKey || '')));
    }
    if (Array.isArray(payload.weeklyFilterPresets) && payload.weeklyFilterPresets.length > 0) {
      const existingNames = new Set((state.weeklyFilterPresets || []).map((p) => p.name));
      payload.weeklyFilterPresets.forEach((p) => {
        if (p && p.name && !existingNames.has(p.name) && (state.weeklyFilterPresets || []).length < 5) {
          state.weeklyFilterPresets.push(JSON.parse(JSON.stringify(p)));
          existingNames.add(p.name);
          wrChanged = true;
        }
      });
    }
    if (payload.weeklyComments && typeof payload.weeklyComments === 'object') {
      if (!state.weeklyComments || typeof state.weeklyComments !== 'object') state.weeklyComments = {};
      Object.keys(payload.weeklyComments).forEach((k) => {
        if (!state.weeklyComments[k] && payload.weeklyComments[k]) {
          state.weeklyComments[k] = String(payload.weeklyComments[k]);
          wrChanged = true;
        }
      });
    }
    if (wrChanged) persistWeeklyReportData({ silent: true });

    // 2. Restore file metadata only for files that actually exist in current folder (ignore missing!)
    let metaApplied = 0;
    let missingFiles = 0;
    (payload.fileMeta || []).forEach((fm) => {
      const node = byId.get(fm.id)
        || (fm.relPath ? byPath.get(String(fm.relPath).toLowerCase()) : null)
        || (fm.name ? byName.get(String(fm.name).toLowerCase()) : null);
      if (!node) {
        missingFiles++;
        return; // 지정 폴더에 파일이 없으면 무시하고 넘어감
      }
      if (fm.cardRole) node.cardRole = fm.cardRole;
      if (fm.resultSubtype) node.resultSubtype = fm.resultSubtype;
      if (fm.isTodayCore !== undefined) node.isTodayCore = Boolean(fm.isTodayCore);
      if (fm.aiVisibility && ['open', 'title-only', 'hidden'].includes(fm.aiVisibility)) node.aiVisibility = fm.aiVisibility;
      if (Array.isArray(fm.customTags)) node.customTags = fm.customTags;
      if (fm.startDate) node.startDate = fm.startDate;
      if (fm.endDate) node.endDate = fm.endDate;
      if (fm.gtdStatus) node.gtdStatus = fm.gtdStatus;
      if (fm.gtdContext) node.gtdContext = fm.gtdContext;
      if (fm.gtdTime) node.gtdTime = fm.gtdTime;
      if (fm.gtdEnergy) node.gtdEnergy = fm.gtdEnergy;
      if (Array.isArray(fm.nextActions)) node.nextActions = fm.nextActions;
      if (fm.status && VALID_DOC_STATUSES.includes(fm.status)) node.status = fm.status;
      if (fm.blockedReason !== undefined) node.blockedReason = String(fm.blockedReason || '');
      if (fm.assignedAgent !== undefined) node.assignedAgent = String(fm.assignedAgent || '');
      if (fm.completed !== undefined) node.completed = Boolean(fm.completed);
      if (fm.completedAt) node.completedAt = Number(fm.completedAt) || 0;
      if (fm.extractStage) node.extractStage = fm.extractStage;
      if (fm.reuseCount) node.reuseCount = fm.reuseCount;
      if (fm.highlightMeta && typeof fm.highlightMeta === 'object') node.highlightMeta = JSON.parse(JSON.stringify(fm.highlightMeta));
      if (fm.cardOrigin) node.cardOrigin = String(fm.cardOrigin);
      if (fm.externalOrigin && typeof fm.externalOrigin === 'object') node.externalOrigin = JSON.parse(JSON.stringify(fm.externalOrigin));
      normalizeDocStatus(node);
      metaApplied++;
    });

    // 3. Restore relations only when BOTH endpoints exist (skip missing files silently!)
    let relRestored = 0;
    let relSkippedMissing = 0;
    const resolveEndpoint = (kind, id, relPath, name) => {
      if (kind === 'para') {
        const mapped = paraIdRemap.get(id) || id;
        return findParaEntity(mapped)?.id || null;
      }
      const node = byId.get(id)
        || (relPath ? byPath.get(String(relPath).toLowerCase()) : null)
        || (name ? byName.get(String(name).toLowerCase()) : null);
      return node ? node.id : null;
    };

    (payload.relations || []).forEach((r) => {
      const sId = resolveEndpoint(r.sourceKind, r.sourceId, r.sourcePath, r.sourceName);
      const tId = resolveEndpoint(r.targetKind, r.targetId, r.targetPath, r.targetName);
      if (!sId || !tId) {
        relSkippedMissing++;
        return; // 파일이 없으면 조용히 무시하고 넘어감
      }
      if (addRelation({ sourceId: sId, targetId: tId, type: r.type, label: r.label || '' })) {
        relRestored++;
      }
    });

    if (metaApplied > 0) persistFS();
    logChange({
      category: 'relation',
      message: `관계 파일 불러오기: 관계 ${relRestored}건 복원 (미존재 파일 ${relSkippedMissing}건 무시)`
    });
    return { paraAdded, metaApplied, relRestored, relSkippedMissing, missingFiles };
  }

  function isCardDateArrived(doc, todayYmd = getLocalYmd()) {
    if (!doc) return false;
    const s = String(doc.startDate || '').trim();
    const e = String(doc.endDate || '').trim();
    if (/^\d{4}-\d{2}-\d{2}$/.test(s)) return s <= todayYmd;
    if (/^\d{4}-\d{2}-\d{2}$/.test(e)) return e <= todayYmd;
    return true;
  }

  function getActiveTodayCoreDocs(visibilityFilter = null) {
    const todayYmd = getLocalYmd();
    return collectAllNodes(state.fileSystem)
      .filter((n) => n && n.type === 'doc' && Boolean(n.isTodayCore) && !n.completed && isCardDateArrived(n, todayYmd) && (typeof visibilityFilter !== 'function' || visibilityFilter(n)))
      .sort((a, b) => {
        const oa = Number.isFinite(Number(a.coreOrder)) ? Number(a.coreOrder) : 9999;
        const ob = Number.isFinite(Number(b.coreOrder)) ? Number(b.coreOrder) : 9999;
        if (oa !== ob) return oa - ob;
        return (a.createdAt || 0) - (b.createdAt || 0);
      });
  }

  function setCardTodayCore(doc, flag, timeStr) {
    if (!doc) return false;
    const nextFlag = Boolean(flag);
    if (nextFlag && !doc.isTodayCore && !doc.completed && isCardDateArrived(doc)) {
      const current = getActiveTodayCoreDocs().filter((d) => d.id !== doc.id);
      if (current.length >= 3) {
        return false; // Max 3 Today's Core limit
      }
      doc.coreOrder = current.length;
    }
    doc.isTodayCore = nextFlag;
    if (timeStr !== undefined) doc.coreTime = String(timeStr || '').trim();
    if (doc.isTodayCore && !doc.cardRole) doc.cardRole = 'T';
    touchNode(doc);
    persistFS();
    return true;
  }

  function moveTodayCoreOrder(docId, delta) {
    const list = getActiveTodayCoreDocs();
    const idx = list.findIndex((d) => d.id === docId);
    const targetIdx = idx + delta;
    if (idx < 0 || targetIdx < 0 || targetIdx >= list.length) return false;
    const [moved] = list.splice(idx, 1);
    list.splice(targetIdx, 0, moved);
    list.forEach((d, i) => { d.coreOrder = i; touchNode(d); });
    persistFS();
    return true;
  }

  function setCardNotice(doc, flag) {
    if (!doc) return;
    doc.isProjectNotice = Boolean(flag);
    touchNode(doc);
    persistFS();
  }

  // ---- Hierarchical PARA Card Numbering: [P-01-01-01], [A-01-01], [R-01-01], [AR-P-01-01], [AR-A-01-01], [AR-R-01-01] ----
  function pad2(n) {
    return String(Math.max(1, Number(n) || 1)).padStart(2, '0');
  }

  function getCardHierarchyCode(doc) {
    if (!doc || doc.type !== 'doc') return '';
    // Walk up parent chain to root doc
    const chain = [];
    const seen = new Set();
    let cur = doc;
    while (cur && !seen.has(cur.id)) {
      seen.add(cur.id);
      chain.unshift(cur);
      if (cur.parentCardId) {
        cur = findNodeAndParent(cur.parentCardId)?.node || null;
      } else {
        break;
      }
    }
    const rootDoc = chain[0] || doc;
    const rels = getRelationsForNode(rootDoc.id);
    let primaryEnt = (rels.projects || []).find((x) => x.node?.type === 'para-entity')?.node
      || (rels.areas || []).find((x) => x.node?.type === 'para-entity')?.node
      || (rels.resources || []).find((x) => x.node?.type === 'para-entity')?.node
      || (rels.archives || []).find((x) => x.node?.type === 'para-entity')?.node
      || null;

    if (!primaryEnt) {
      const allUnassigned = getUnassignedNodes()
        .filter((d) => !d.parentCardId)
        .sort((a, b) => (a.createdAt || 0) - (b.createdAt || 0));
      const rootIdx = Math.max(0, allUnassigned.findIndex((d) => d.id === rootDoc.id)) + 1;
      const segs = ['IN', pad2(rootIdx)];
      for (let i = 1; i < chain.length; i++) {
        const siblings = getSubCards(chain[i - 1].id).sort((a, b) => (a.createdAt || 0) - (b.createdAt || 0));
        const cIdx = Math.max(0, siblings.findIndex((s) => s.id === chain[i].id)) + 1;
        segs.push(pad2(cIdx));
      }
      return `[${segs.join('-')}]`;
    }

    const baseType = primaryEnt.paraType || 'project';
    const typeCode = baseType === 'area' ? 'A' : (baseType === 'resource' ? 'R' : 'P');
    const prefix = primaryEnt.archived ? `AR-${typeCode}` : typeCode;
    const sameList = getParaEntities(baseType, primaryEnt.archived ? { onlyArchived: true } : { onlyActive: true })
      .sort((a, b) => (a.createdAt || 0) - (b.createdAt || 0));
    const entIdx = Math.max(0, sameList.findIndex((e) => e.id === primaryEnt.id)) + 1;

    // Root cards in this entity
    const entDocs = getProjectLinkedDocs(primaryEnt.id);
    const entIdSet = new Set(entDocs.map((d) => d.id));
    const entRoots = entDocs
      .filter((d) => !d.parentCardId || !entIdSet.has(d.parentCardId))
      .sort((a, b) => (a.createdAt || 0) - (b.createdAt || 0));
    const rootIdx = Math.max(0, entRoots.findIndex((d) => d.id === rootDoc.id)) + 1;

    const segs = [prefix, pad2(entIdx), pad2(rootIdx)];
    for (let i = 1; i < chain.length; i++) {
      const siblings = getSubCards(chain[i - 1].id).sort((a, b) => (a.createdAt || 0) - (b.createdAt || 0));
      const cIdx = Math.max(0, siblings.findIndex((s) => s.id === chain[i].id)) + 1;
      segs.push(pad2(cIdx));
    }
    return `[${segs.join('-')}]`;
  }

  // ---- Built-in "세컨드 브레인" Project + v0.1 Requirements & Changelog MD Document ----
  function ensureBuiltInVersionProject() {
    const existingProj = getParaEntities('project', { onlyActive: false })
      .find((p) => String(p.name || '').trim() === '세컨드 브레인');
    const proj = existingProj || declareParaEntity({
      paraType: 'project',
      name: '세컨드 브레인',
      summary: '세컨드 브레인 OS 버전별 요구사항 및 기능 개선 이력 관리 (v0.1~)',
      status: 'active',
      progress: 80
    });
    if (!proj) return null;

    const docName = '세컨드브레인_v0.1_요구사항_및_수정사항.md';
    const allDocs = collectAllNodes(state.fileSystem).filter((n) => n && n.type === 'doc');
    const existingDoc = allDocs.find((d) => d.name === docName);
    if (!existingDoc) {
      const targetFolder = (state.fileSystem.children || []).find((c) => c.type === 'folder') || state.fileSystem;
      if (!Array.isArray(targetFolder.children)) targetFolder.children = [];
      const v01Content = [
        '# 세컨드 브레인 v0.1 — 요구사항 및 수정사항 이력',
        '',
        '> 기준일: 2026-11-27 | 현재 버전: **v0.1**',
        '',
        '## v0.1 수정사항 추적 표',
        '',
        '| 번호 | 영역 | 요구사항 | 조치 내역 | 상태 |',
        '|---|---|---|---|---|',
        '| 1 | 마크다운 에디터 | `-` 말머리 즉시 입력·종료(Backspace/Enter), 줄간격 통일, 글자크기·자간·정렬·표 툴바, 프리뷰 `\\` 수식·`@`/`@@` 호출, PDF 추출, 노란 테두리 제거 | Zed 분할 에디터에 말머리 모드, 타이포/정렬/표 툴바, 프리뷰 직접 `\\` 수식 & `@`/`@@` 팝업, PDF 인쇄 추출, `outline:none` 적용 | 완료 |',
        '| 2 | 나만의 나무위키 | 자료(S) 카드와 통합, `@`=자료(위키) / `@@`=할일·마일스톤(기간·프로젝트 필터), 새창 열기, 자료 분류함 카테고리 연동 | 자료(S) 카드 ↔ 나무위키 양방향 연동, `@@` 필터 팝업, 독립 OS 윈도우 실행, Resource 분류 카테고리 동기화 | 완료 |',
        '| 3 | 프로그램 UI | 멀티 프로세스 최소화 태스크바 (창 내려감/복원) | 하단 글래스 태스크바 상시 표시로 멀티 윈도우 전환·최소화·복원 지원 | 완료 |',
        '| 4 | 탐색기 | 로켓 등 이모티콘 제거, `[P-00-00-00]`/`[AR-P-00]` 계층 넘버링, PARA 트리 `(+)/(-)` | PARA/파일 이모티콘 전면 제거, `getCardHierarchyCode()` 계층 넘버링 적용, `(+)`/`(-)` 토글 적용 | 완료 |',
        '| 5 | 프로젝트 관리 | 새 프로젝트 모달 하단 잘림 수정, 평가기준·리스크 제거, 프로젝트 공지 최상단 고정 + 금색 테두리 | 모달 스크롤 수정, 평가기준/리스크 제거, `📢 프로젝트 공지` 최상단 고정 및 금색 테두리 구현 | 완료 |',
        '| 6 | 변경이력 | 나무위키 문서 추가/제거 이력 포함 | 위키 생성·삭제 시 `BrainStore.logChange(wiki)` 자동 기록 | 완료 |',
        '| 7 | 앱 정리 | PDF 변환기 앱 삭제 | 메뉴·도크·런처 및 `js/pdf-converter.js` 완전 제거 | 완료 |',
        '| 8 | 라이트 모드 | 라이트 모드에서 탐색기 다크 고정 및 글자 가시성 개선 | 라이트/다크 테마 분기 스타일 적용으로 가시성 복구 | 완료 |',
        '| 9 | 오늘의 핵심 | 1등 빨간·2등 금색·3등 파란 테두리 + 위아래 순서 이동 | 1/2/3등 테두리 색상 및 `↑`/`↓` 순서 이동 구현 | 완료 |',
        '| 10 | 오늘의 핵심 제한 | 최대 3개 초과 등록 차단 | `setCardTodayCore` 및 빠른 입력에서 3개 초과 시 차단·안내 | 완료 |',
        '| 11 | 수신함 UI | 카드 간격 확대 | 수신함 카드 간격(`gap`) 및 내부 여백 확대 | 완료 |',
        '| 12 | 나무위키 핵심 | `핵심` 소제목 전용 구획 + `@` 링크 호버 시 핵심만 미리보기 | 위키 `핵심(coreSummary)` 구획 및 호버 프리뷰 카드 구현 | 완료 |'
      ].join('\n');
      const vDoc = touchNode({
        id: genId(),
        type: 'doc',
        name: docName,
        icon: '📄',
        tag: '#v0.1 #요구사항 #수정사항',
        customTags: ['v0.1', '요구사항', '수정사항'],
        cardRole: 'S',
        cardKind: 'note',
        wikiCoreSummary: '세컨드 브레인 v0.1 12대 기능 개선(마크다운·나무위키·탐색기 넘버링·프로젝트 공지·오늘의 핵심 1/2/3등) 통합 추적 문서',
        summary: v01Content,
        link: ''
      });
      targetFolder.children.unshift(vDoc);
      addRelation({ sourceId: vDoc.id, targetId: proj.id, type: 'project', label: '버전 이력' });
      persistFS();
    }

    // Seed v0.2 Changelog MD Document
    const v02Name = '세컨드브레인_v0.2_요구사항_및_수정사항.md';
    const allDocs2 = collectAllNodes(state.fileSystem).filter((n) => n && n.type === 'doc');
    const targetFolder2 = (state.fileSystem.children || []).find((c) => c.type === 'folder') || state.fileSystem;
    if (!Array.isArray(targetFolder2.children)) targetFolder2.children = [];

    if (!allDocs2.some((d) => d.name === v02Name)) {
      const v02Content = [
        '# 세컨드 브레인 v0.2 — 요구사항 및 수정사항 이력',
        '',
        '> 기준일: 2026-11-27 | 현재 버전: **v0.2** | 보안 기준: **100% 오프라인 · CDR(무해화) 준수**',
        '',
        '## v0.2 수정사항 추적 표',
        '',
        '| 번호 | 영역 | 요구사항 | 조치 내역 | 상태 |',
        '|---|---|---|---|---|',
        '| 1 | 마크다운 복사 | MD 내용 전체를 MD 문법 원문으로 클립보드 복사 | Zed 에디터 툴바 및 나만의 나무위키 상단에 `📋 MD 복사` 버튼 추가 | 완료 |',
        '| 2 | 홈 구글캘린더 뷰 & 길이조절 | 일간·3일·7일·월 뷰 전환 + 시간블럭 길이 조절 | 홈 위젯 `일간/3일/7일/월` 전환 및 15분 단위 블록 하단 드래그 리사이즈 적용 | 완료 |',
        '| 3 | 할일 → 캘린더 드래그 | 캘린더 상단·오늘의 핵심·수신함 할일 카드를 시간표로 드래그 배치 | `오늘·종일` 칩, `오늘의 핵심`, `수신함` 카드 모두 시간표 셀로 직접 드래그·드롭 배치 지원 | 완료 |',
        '| 4 | 수신함 PARA 그루핑 | 프로젝트별·영역별·자료별·미분류 그루핑 | 홈 수신함 및 전체 수신함 뷰에 `프로젝트 / 영역 / 자료 / 미분류` 자동 그루핑 적용 | 완료 |',
        '| 5 | QR 내보내기 · CSV 복원 | 오늘 변경이력 + 프로젝트·영역·자료·아카이브 QR 내보내기 및 다른 로컬 PC 복원 (CDR 안전) | 외부 통신 0건 순수 로컬 ISO/IEC 18004 QR 인코더 + 수식 인젝션 방어 RFC-4180 CSV 내보내기/멀티프레임 복원 엔진(`js/qr-sync.js`) 구현 | 완료 |',
        '| 6 | AI 보고서 나무위키 규범 | AI에게 붙여넣어 보고서를 나무위키 규격으로 작성하는 가이드 카드 + 안전 HTML 삽입 | `AI_보고서_나무위키_작성_규범_가이드.md` 자료 카드 자동 생성 + CDR 무해화 HTML 렌더러(`html-render`, `<details>`) 적용 | 완료 |'
      ].join('\n');
      const v02Doc = touchNode({
        id: genId(),
        type: 'doc',
        name: v02Name,
        icon: '',
        tag: '#v0.2 #요구사항 #수정사항 #CDR',
        customTags: ['v0.2', '요구사항', '수정사항', 'CDR'],
        cardRole: 'S',
        cardKind: 'note',
        wikiCoreSummary: '세컨드 브레인 v0.2 6대 개선(MD 원문 복사, 홈 캘린더 일/3일/7일/월·드래그·리사이즈, 수신함 PARA 그루핑, CDR 안전 오프라인 QR/CSV 복원, AI 보고서 규범 가이드)',
        summary: v02Content,
        link: ''
      });
      targetFolder2.children.unshift(v02Doc);
      addRelation({ sourceId: v02Doc.id, targetId: proj.id, type: 'project', label: '버전 이력' });
      persistFS();
    }

    // Seed AI Report -> Personal Wiki Style Guide Card (Ready-to-paste Prompt + Safe HTML & CDR Rules)
    const guideName = 'AI_보고서_나무위키_작성_규범_가이드.md';
    if (!allDocs2.some((d) => d.name === guideName)) {
      const guideContent = [
        '# AI 보고서 → 나만의 나무위키 작성 규범 가이드',
        '',
        '> 아래 **[AI 복사용 프롬프트]**를 그대로 복사(우측 상단 `📋 MD 복사` 활용)해서 AI에게 붙여넣은 뒤, 주제나 원문을 주면 세컨드 브레인 나무위키에 즉시 스며드는 보고서가 생성됩니다.',
        '',
        '## 1. AI에게 그대로 붙여넣는 프롬프트 템플릿',
        '',
        '```markdown',
        '당신은 내 개인 지식 베이스(세컨드 브레인 · 나만의 나무위키)에 저장할 기술/업무 보고서를 작성하는 전문가입니다.',
        '아래 규범을 반드시 지켜 순수 마크다운(Markdown) 원문으로 출력해 주세요.',
        '',
        '[작성 규범]',
        '1. 첫 문단에 반드시 `> 핵심 요약:`으로 시작하는 1~2줄 핵심 결론을 작성한다. (위키 상단 핵심란 및 링크 호버 미리보기용)',
        '2. 제목 계층은 `# 문서 제목`, `## 대분류`, `### 소분류` 3단계까지만 사용한다. (우측 목차 TOC 자동 연동)',
        '3. 목록은 `- ` 하이픈 말머리를 사용하고, 문단과 표 사이에는 빈 줄을 1줄씩 둔다.',
        '4. 비교·일정·수치는 반드시 표준 마크다운 표(`| 항목 | 내용 | 비고 |`)로 정리한다.',
        '5. 수식은 인라인 `$...$`, 블록 `$$ ... $$` LaTeX 문법을 사용한다.',
        '6. 연관된 다른 지식/자료 문서는 `@[자료제목]`, 연관된 실행 할일은 `@@[할일제목]` 형식으로 표기한다.',
        '7. 접기/펼치기나 강조 박스가 필요하면 아래 CDR 안전 정적 HTML만 제한적으로 사용한다:',
        '   - `<details><summary>상세 보기</summary>내용</details>`',
        '   - ```html-render 코드블록 안의 정적 `<table>`, `<div>`, `<span>`, `<mark>`, `<kbd>`',
        '8. 보안(CDR) 금지 사항: `<script>`, `<iframe>`, `<object>`, `<embed>`, `<form>`, `onclick/onerror` 이벤트 속성, 외부 URL 리소스(`http://...`)는 절대 포함하지 않는다.',
        '```',
        '',
        '## 2. HTML 삽입 가능 여부 및 CDR 보안 지침',
        '',
        '| 구분 | 허용 여부 | 설명 |',
        '|---|---|---|',
        '| `<details>` / `<summary>` | 허용 (안전) | 긴 부록·로그·참고 표를 접어두는 아코디언 UI로 자동 렌더링 |',
        '| `html-render` 블록 내 정적 HTML | 허용 (자동 무해화) | `<div>`, `<span>`, `<table>`, `<mark>`, `<kbd>` 등 정적 구조 태그만 허용 |',
        '| `<script>`, `<iframe>`, `on*` 속성 | **차단 (CDR 자동 제거)** | 사내 CDR 보안 정책 준수를 위해 실행형 태그·이벤트 핸들러·`javascript:` URI는 렌더링 전 DOM 파서에서 완전 제거 |',
        '| 외부 네트워크 이미지/CDN 호출 | **권장 안 함** | 폐쇄망·사내망에서 깨지거나 외부 유출 위험이 있으므로 로컬 이미지 업로드(`🖼️ 이미지`) 사용 |',
        '',
        '## 3. 안전 HTML 접기 블록 예시 (실제 동작 확인)',
        '',
        '<details><summary>▶ 클릭하여 CDR 보안 준수 체크리스트 펼치기</summary><p>1. 외부 API·CDN 호출 0건 (오프라인 완결 동작)<br>2. QR/CSV 내보내기 시 수식 인젝션(=, +, -, @) 자동 무해화<br>3. HTML 렌더링 시 DOM 화이트리스트 기반 스크립트·이벤트 속성 완전 제거</p></details>'
      ].join('\n');
      const guideDoc = touchNode({
        id: genId(),
        type: 'doc',
        name: guideName,
        icon: '',
        tag: '#AI가이드 #나무위키규범 #CDR보안',
        customTags: ['AI가이드', '나무위키규범', 'CDR보안'],
        cardRole: 'S',
        cardKind: 'note',
        wikiCoreSummary: 'AI에게 보고서를 요청할 때 붙여넣는 나무위키 표준 프롬프트 규범 및 CDR 안전 정적 HTML(<details>, html-render) 사용 가이드',
        summary: guideContent,
        link: ''
      });
      targetFolder2.children.unshift(guideDoc);
      addRelation({ sourceId: guideDoc.id, targetId: proj.id, type: 'project', label: 'AI 작성 규범' });
      persistFS();
    }

    // Seed "LaTeX 수식 기호 레퍼런스" from user's attached HTML into Personal Wiki ("공학 노트" Resource)
    const latexRefName = 'LaTeX_수식_기호_레퍼런스.md';
    if (!allDocs2.some((d) => d.name === latexRefName)) {
      const existingEngRes = getParaEntities('resource', { onlyActive: false })
        .find((r) => String(r.name || '').trim() === '공학 노트');
      const engRes = existingEngRes || declareParaEntity({
        paraType: 'resource',
        name: '공학 노트',
        summary: '열유체공학 · 수학 · LaTeX 수식 레퍼런스 모음'
      });

      const latexRefContent = [
        '# LaTeX 수식 기호 레퍼런스',
        '',
        '> 열유체공학 전공 문서 및 일반 수학 공식을 작성할 때 필요한 핵심 **LaTeX 명령어 모음**입니다.',
        '',
        '## 1. 열유체 수식 기호',
        '',
        '유체역학 및 열전달에서 가장 빈번하게 쓰이는 기호, 유량(dot), 상태량, 무차원수 목록입니다.',
        '',
        '| 분류 | 명령어 | 기호 (렌더링) | 설명 |',
        '|---|---|---|---|',
        '| 유량 및 평균 | `\\dot{m}` | $\\dot{m}$ | 질량 유량 |',
        '| 유량 및 평균 | `\\dot{V}` | $\\dot{V}$ | 체적 유량 (또는 $Q$) |',
        '| 유량 및 평균 | `\\dot{Q}` | $\\dot{Q}$ | 열전달률 |',
        '| 유량 및 평균 | `\\dot{W}` | $\\dot{W}$ | 일률, 동력 |',
        '| 유량 및 평균 | `\\vec{V}` | $\\vec{V}$ | 속도 벡터 |',
        '| 유량 및 평균 | `\\bar{h}` | $\\bar{h}$ | 평균 대류열전달계수 |',
        '| 열전달 (Heat Transfer) | `q\'\'` 또는 `q^{\\prime\\prime}` | $q\'\'$ | 열유속 (단위 면적당) |',
        '| 열전달 (Heat Transfer) | `k`, `h`, `U` | $k$, $h$, $U$ | 열전도율, 대류열전달계수, 총괄계수 |',
        '| 열전달 (Heat Transfer) | `\\alpha`, `\\epsilon` | $\\alpha$, $\\epsilon$ | 열확산계수, 방사율 |',
        '| 열전달 (Heat Transfer) | `\\sigma` | $\\sigma$ | 스테판-볼츠만 상수 |',
        '| 유체역학 및 미적분 | `\\rho`, `\\mu`, `\\nu` | $\\rho$, $\\mu$, $\\nu$ | 밀도, 점성계수, 동점성계수 |',
        '| 유체역학 및 미적분 | `\\tau_w` | $\\tau_w$ | 벽면 전단응력 |',
        '| 유체역학 및 미적분 | `\\nabla P`, `\\Delta P_{friction}` | $\\nabla P$, $\\Delta P_{friction}$ | 압력 구배, 마찰 압력 강하 |',
        '| 유체역학 및 미적분 | `\\frac{D\\vec{V}}{Dt}` | $\\frac{D\\vec{V}}{Dt}$ | 물질 도함수 |',
        '| 상태량 및 무차원수 | `c_p`, `c_v` | $c_p$, $c_v$ | 정압 비열, 정적 비열 |',
        '| 상태량 및 무차원수 | `\\eta_{th}`, `COP_{HP}` | $\\eta_{th}$, $COP_{HP}$ | 열효율, 성적계수 |',
        '| 상태량 및 무차원수 | `\\mathrm{Re}`, `\\mathrm{Nu}` | $\\mathrm{Re}$, $\\mathrm{Nu}$ | 레이놀즈수, 누셀트수 (정자체) |',
        '',
        '## 2. 수학 대형 연산자 (Big Operators)',
        '',
        '| 분류 | 명령어 | 기호 (렌더링) | 설명 |',
        '|---|---|---|---|',
        '| 적분 (Integrals) | `\\int`, `\\iint`, `\\oint` | $\\int$, $\\iint$, $\\oint$ | 부정적분, 이중적분, 선적분 |',
        '| 적분 (Integrals) | `\\int_{a}^{b}` | $\\int_{a}^{b}$ | 정적분 (아래끝 a, 위끝 b) |',
        '| 적분 (Integrals) | `\\sum`, `\\prod` | $\\sum$, $\\prod$ | 합계(시그마), 연속 곱(파이) |',
        '| 극한 및 논리 연산 | `\\lim_{x \\to \\infty}` | $\\lim_{x \\to \\infty}$ | 극한 (화살표 및 무한대) |',
        '| 극한 및 논리 연산 | `\\bigcup`, `\\bigcap` | $\\bigcup$, $\\bigcap$ | 대형 합집합, 교집합 |',
        '',
        '## 💡 첨자 입력 시 필수 주의사항',
        '',
        '> 연산자 뒤에 아래첨자(`_`)와 위첨자(`^`)를 사용하여 범위를 지정할 때, 묶이는 조건이 2글자 이상이면 반드시 **중괄호 `{}`**로 감싸주어야 문자가 쪼개지지 않고 기호 위아래로 정확하게 배치됩니다.',
        '',
        '- **잘못된 예:** `\\sum_i=1^n`',
        '- **올바른 예:** `\\sum_{i=1}^{n}` → $\\sum_{i=1}^{n}$'
      ].join('\n');

      const latexDoc = touchNode({
        id: genId(),
        type: 'doc',
        name: latexRefName,
        icon: '',
        tag: '#수학 #열유체 #LaTeX #공학노트',
        customTags: ['수학', '열유체', 'LaTeX', '공학노트'],
        cardRole: 'S',
        cardKind: 'note',
        wikiCoreSummary: '열유체공학(유량·열전달·유체역학·무차원수) 및 수학 대형 연산자(적분·시그마·극한·집합) 핵심 LaTeX 명령어 레퍼런스',
        summary: latexRefContent,
        link: ''
      });
      targetFolder2.children.unshift(latexDoc);
      if (engRes) addRelation({ sourceId: latexDoc.id, targetId: engRes.id, type: 'resource', label: '공학 노트' });
      addRelation({ sourceId: latexDoc.id, targetId: proj.id, type: 'project', label: '수식 레퍼런스' });
      persistFS();
    }

    // Seed v0.3 Changelog MD Document into Personal Wiki (auto-updated per release)
    const v03Name = '세컨드브레인_v0.3_요구사항_및_수정사항.md';
    if (!allDocs2.some((d) => d.name === v03Name)) {
      const v03Content = [
        '# 세컨드 브레인 v0.3 — 요구사항 및 수정사항 이력',
        '',
        '> 기준일: 2026-11-27 | 현재 버전: **v0.3**',
        '',
        '## v0.3 수정사항 추적 표',
        '',
        '| 번호 | 영역 | 요구사항 | 조치 내역 | 상태 |',
        '|---|---|---|---|---|',
        '| 1 | QR 내보내기 | A4 그래픽 배치판에서 직접 드래그앤드랍으로 QR 위치·크기 구성 후 PDF 출력 | `210×297mm` 1:1 그래픽 A4 스테이지, 드래그 이동·모서리 크기 조절·빠른 프리셋·정확 좌표 PDF 인쇄 구현 | 완료 |',
        '| 2 | 나만의 나무위키 | `핵심`에서 호버 안내 문구 제거, `핵심` 글자 장평 확대, 업데이트 이력 나무위키 자동 반영 | `핵심` 타이틀 정제 + 장평(`scaleX`·`letter-spacing`) 확대 + v0.3 이력 자동 등록 | 완료 |',
        '| 3 | 빠른 메모 | 제목·시간 칸 제거, 넓은 기록 텍스트박스, 저장 후 세부 속성(자료/할일·기간·프로젝트) 지정 | 초간단 대형 텍스트박스 캡처 + 저장 직후 1클릭 세부 속성 지정 바 추가 | 완료 |',
        '| 4 | 오늘의 핵심 · 오늘 할일 · 프로젝트 | 오늘의 핵심/오늘 할일 `⚙️ 표시` 설정 추가, 프로젝트 `진행중/대기중/완료` 탭 분리 + 프로젝트 `⚙️ 표시` 설정 | 위젯별 `⚙️ 표시` 체크박스 팝오버 및 프로젝트 3탭(진행중·대기중·완료) 분리 적용 | 완료 |',
        '| 5 | 마크다운 프리뷰 수식 & 말머리 | 수식 클릭 시 아래/위첨자 직접 입력 + 첨자 크기 최적화, 프리뷰 말머리 Backspace 삭제 수정, 말머리 드롭다운(`-`, `1.`, `1)`, `i.`, `가.`, 체크박스) | 클릭형 수식 첨자 편집 팝오버, 첨자 `0.68em` 최적화, `<li>` Backspace 탈출 수정, 6종 목록 스타일 드롭다운 적용 | 완료 |',
        '| 6 | 마크다운 소제목 · 스타일 | `#1 #2 #3` 레벨별 소제목(숫자 클수록 작게), `Ctrl+B` 굵게, 글자 색상 팔레트, 폰트 선택기 + 디자인 고도화 | `#1~#4` 실시간 소제목, 프리뷰/코드 `Ctrl+B`, 8색 글자 팔레트, 4종 폰트 선택기 및 모던 툴바 적용 | 완료 |'
      ].join('\n');
      const v03Doc = touchNode({
        id: genId(),
        type: 'doc',
        name: v03Name,
        icon: '📘',
        wikiIcon: '📘',
        tag: '#v0.3 #업데이트 #세컨드브레인',
        customTags: ['v0.3', '업데이트', '세컨드브레인'],
        cardRole: 'S',
        cardKind: 'note',
        wikiCoreSummary: '세컨드 브레인 v0.3 업데이트: QR 그래픽 A4 드래그 배치 PDF, 빠른 메모 단순화, 오늘의핵심/프로젝트 표시설정 및 탭 분리, 마크다운 수식 첨자 클릭편집·6종 말머리·#1~#3 소제목·색상·폰트',
        summary: v03Content,
        link: ''
      });
      targetFolder2.children.unshift(v03Doc);
      addRelation({ sourceId: v03Doc.id, targetId: proj.id, type: 'project', label: '버전 이력' });
      persistFS();
    }

    // Seed v0.4 Changelog MD Document into Personal Wiki
    const v04Name = '세컨드브레인_v0.4_요구사항_및_수정사항.md';
    if (!allDocs2.some((d) => d.name === v04Name)) {
      const v04Content = [
        '# 세컨드 브레인 v0.4 — 요구사항 및 수정사항 이력',
        '',
        '> 기준일: 2026-11-27 | 현재 버전: **v0.4**',
        '',
        '## v0.4 수정사항 추적 표',
        '',
        '| 번호 | 영역 | 요구사항 | 조치 내역 | 상태 |',
        '|---|---|---|---|---|',
        '| 1 | 나무위키 편집 | 편집 시 작은 인라인 창 대신 MD 전용 새 OS 창으로 넓게 열기 | `✏️ 편집` 클릭 시 대형 독립 MD 에디터 창 실행 + 저장 시 나무위키 화면 실시간 동기화 | 완료 |',
        '| 2 | 주석 · 출처 (각주) | 전문 문서처럼 본문에 `[1]` 각주 표시 및 문서 하단에 출처/주석 자동 정리 | `[1] 주석·출처` 툴바 버튼 + `[^1]` / `[^내용]` 문법 지원 + 하단 `각주 및 출처 (References)` 영역 렌더링 | 완료 |',
        '| 3 | 말머리 단순화 & 자동 넘버링 | 말머리 드롭다운은 `-`, `○`, `☐` 3종만 유지, `1.`/`1)`/`가.`/`i.` 직접 타이핑 시 자동 목록 시작 | 3종 말머리 드롭다운 정리 + 프리뷰에서 `1.`, `1)`, `가.`, `i.`, `○` + Space 즉시 목록 변환 | 완료 |',
        '| 4 | 디자인 고도화 | MD 편집기 · 나만의 나무위키 · 파일 탐색기 전체 UI 디자인 리파인 | 기능 100% 유지하면서 글래스 툴바, 카드 호버 입체감, 타이포그래피·간격·색감 전면 다듬기 | 완료 |'
      ].join('\n');
      const v04Doc = touchNode({
        id: genId(),
        type: 'doc',
        name: v04Name,
        icon: '📘',
        wikiIcon: '📘',
        tag: '#v0.4 #업데이트 #세컨드브레인',
        customTags: ['v0.4', '업데이트', '세컨드브레인'],
        cardRole: 'S',
        cardKind: 'note',
        wikiCoreSummary: '세컨드 브레인 v0.4: 나무위키 독립 대형 MD 편집창, 전문 문서 주석/출처(각주), 3종 말머리+자동 넘버링, MD·위키·탐색기 디자인 리파인',
        summary: v04Content,
        link: ''
      });
      targetFolder2.children.unshift(v04Doc);
      addRelation({ sourceId: v04Doc.id, targetId: proj.id, type: 'project', label: '버전 이력' });
      persistFS();
    }

    // Seed v0.5 Changelog MD Document into Personal Wiki
    const v05Name = '세컨드브레인_v0.5_요구사항_및_수정사항.md';
    if (!allDocs2.some((d) => String(d.name || '').trim() === v05Name)) {
      const v05Content = [
        '# 세컨드 브레인 v0.5 요구사항 및 수정사항',
        '',
        '> 기준일: 2026-11-28 | 현재 버전: **v0.5**',
        '',
        '## v0.5 QR 출력·인식 품질 개선 추적 표',
        '',
        '| 번호 | 영역 | 요구사항 | 조치 내역 | 상태 |',
        '|---|---|---|---|---|',
        '| 1 | 무손실 PNG 출력 | JPEG 압축으로 모듈 경계가 뭉개지는 현상 제거 | 모든 QR 캔버스 내보내기·인쇄 이미지를 100% 무손실 `image/png` + `image-rendering: pixelated`로 고정 | 완료 |',
        '| 2 | 모듈 크기 & Quiet Zone | 모듈 크기 8~10px 이상 확대 + 최소 4모듈 이상 여백 확보 | 모듈당 10px 렌더링 + 5모듈 순백 Quiet Zone + A4 인쇄 기본 72mm 대형 배치 적용 | 완료 |',
        '| 3 | QR당 데이터량 최적화 | 630B(V17) 고밀도 → 300~400자 저밀도로 분할 안정화 | QR 1개당 Base45 ~320자 분할로 버전(V9~V12) 저밀도 유지 및 모바일 카메라 인식률 극대화 | 완료 |',
        '| 4 | 오류 정정 레벨 상향 | L(7%) → M(15%) / Q(25%) 지원 | ISO/IEC 18004 ECC Q(25%, 기본값) 및 M(15%) RS 블록 테이블 구현 및 UI 전환 옵션 제공 | 완료 |',
        '| 5 | 조각 무결성 검증 | 문서 ID + CRC32 체크섬으로 누락·손상·혼합 자동 감지 | `SB1:<문서ID>:<번호/전체>:<CRC32>:<Base45>` 프레임 규격 적용, 손상·혼합·누락 번호 정확 안내 | 완료 |',
        '| 6 | Gzip + Base45 + 영숫자 모드 | 본문 압축 후 QR 영숫자 모드로 저장 효율 극대화 | 오프라인 `CompressionStream(gzip)` + RFC 9285 Base45 + QR Alphanumeric Mode(`0b0010`, 5.5bit/자) 구현 | 완료 |',
        '| 7 | 마크다운 표 중복 헤더 축약 | 반복되는 `|---|---|` 구분선 제거로 용량 절감 | 내보내기 시 구분선을 `|~|` 토큰으로 축약하고 복원 시 원본 마크다운 표로 자동 복구 | 완료 |',
        '| 8 | 2열 A4 배치 & 드래그 편집 | 2열 배치 + 충분한 여백으로 인쇄 효율 및 인식률 향상 | A4 그래픽 드래그·리사이즈 편집기 기본 배치를 2열 72mm 그리드(페이지당 최대 6개, 다중 페이지)로 개선 | 완료 |'
      ].join('\n');
      const v05Doc = touchNode({
        id: genId(),
        type: 'doc',
        name: v05Name,
        icon: '📱',
        wikiIcon: '📱',
        tag: '#v0.5 #QR개선 #업데이트 #세컨드브레인',
        customTags: ['v0.5', 'QR개선', '업데이트', '세컨드브레인'],
        cardRole: 'S',
        cardKind: 'note',
        wikiCoreSummary: '세컨드 브레인 v0.5: QR 무손실 PNG, 10px 모듈+5모듈 여백, ECC Q/M, CRC32+문서ID 검증, Gzip+Base45 영숫자 모드, 마크다운 표 축약, 2열 A4 배치',
        summary: v05Content,
        link: ''
      });
      targetFolder2.children.unshift(v05Doc);
      addRelation({ sourceId: v05Doc.id, targetId: proj.id, type: 'project', label: '버전 이력' });
      persistFS();
    }

    // Seed v0.6 Changelog MD Document into Personal Wiki
    const v06Name = '세컨드브레인_v0.6_요구사항_및_수정사항.md';
    if (!allDocs2.some((d) => String(d.name || '').trim() === v06Name)) {
      const v06Content = [
        '# 세컨드 브레인 v0.6 요구사항 및 수정사항',
        '',
        '> 기준일: 2026-11-28 | 현재 버전: **v0.6**',
        '',
        '## v0.6 수정사항 추적 표',
        '',
        '| 번호 | 영역 | 요구사항 | 조치 내역 | 상태 |',
        '|---|---|---|---|---|',
        '| 1 | 나무위키 AI 보고서 삽입 | AI에게 받은 HTML·PDF 보고서를 위키 문서 본문 안에 자연스럽게 삽입·열람 | `📎 보고서 삽입` 모달(HTML 코드/파일·PDF 파일 첨부) + `:::report[제목]{id=... type=...}:::` 및 `html-report` 코드펜스 지원 + 샌드박스 인라인 뷰어(높이 조절·새 창 크게 보기·다운로드·제거) 구현 | 완료 |',
        '| 2 | 수신함·하위카드 깨짐 수정 | 상위 카드 테두리와 하위 카드 영역이 어긋나는 UI 깨짐 개선 | `.sb-inbox-item-wrap` 단일 통합 카드 컨테이너로 재구성해 상위 카드·하위 카드 테두리와 여백 정렬 수정 | 완료 |',
        '| 3 | 구글 캘린더 새 창 실행 | 구글 캘린더 클릭 시 기존 화면을 덮지 않고 독립 새 창으로 열기 | 사이드바·대시보드·수신함·독의 모든 캘린더 진입점을 `openGoogleCalendarWindow()` OS 멀티 윈도우로 연결 | 완료 |',
        '| 4 | QR 출력 페이지 지정 | QR PDF 내보내기 시 몇 페이지를 출력할지 시작~끝 페이지 입력 | QR 내보내기 모달에 `📄 출력 페이지 지정 (시작 ~ 끝)` 입력 추가 및 선택 페이지 범위만 인쇄하도록 적용 | 완료 |',
        '| 5 | 기간별 변경이력 & 스마트 병합 | 기간을 지정해 변경이력·변동 항목을 내보내고 기존 프로젝트·자료에 변경사항 스마트 반영 | `일별 변경 이력`에 기간 선택(`시작일~종료일`, 오늘/7일/30일 프리셋) 내보내기 추가 + 복원 시 기존 프로젝트·자료·카드 자동 매칭 후 변경 필드만 반영하고 중복 이력 자동 제외 | 완료 |'
      ].join('\n');
      const v06Doc = touchNode({
        id: genId(),
        type: 'doc',
        name: v06Name,
        icon: '🚀',
        wikiIcon: '🚀',
        tag: '#v0.6 #보고서임베드 #스마트병합 #업데이트 #세컨드브레인',
        customTags: ['v0.6', '보고서임베드', '스마트병합', '업데이트', '세컨드브레인'],
        cardRole: 'S',
        cardKind: 'note',
        wikiCoreSummary: '세컨드 브레인 v0.6: 나무위키 HTML·PDF AI 보고서 인라인 삽입, 상위/하위 카드 테두리 깨짐 수정, 구글 캘린더 OS 새 창, QR 출력 페이지 범위 지정, 기간별 변경이력 내보내기 및 기존 항목 스마트 병합',
        summary: v06Content,
        link: ''
      });
      targetFolder2.children.unshift(v06Doc);
      addRelation({ sourceId: v06Doc.id, targetId: proj.id, type: 'project', label: '버전 이력' });
      persistFS();
    }

    // Seed v0.7 Changelog MD Document into Personal Wiki
    const v07Name = '세컨드브레인_v0.7_요구사항_및_수정사항.md';
    if (!allDocs2.some((d) => String(d.name || '').trim() === v07Name)) {
      const v07Content = [
        '# 세컨드 브레인 v0.7 요구사항 및 수정사항',
        '',
        '> 기준일: 2026-11-28 | 현재 버전: **v0.7**',
        '',
        '## v0.7 수정사항 추적 표',
        '',
        '| 번호 | 영역 | 요구사항 | 조치 내역 | 상태 |',
        '|---|---|---|---|---|',
        '| 1 | 나무위키 새 문서 & 작업창 확대 | `+` 새 문서 추가 시에도 좁은 인라인 대신 대형 MD 새 창으로 시작 + `핵심` 고정 공간 축소 방안 | `+` 클릭 시 즉시 대형 독립 MD 창(프리뷰 직접편집 모드) 실행 + 위키 `핵심` 영역 접기/펼치기(`접기 ▴`/`펼치기 ▾`) 토글 추가 | 완료 |',
        '| 2 | 점선 네모박스(□) 비주얼 수식편집기 | 적분(`∫`)·시그마(`∑`)·분수·행렬 등에 점선 네모박스(`□`)를 클릭해 숫자를 바로 입력하는 수식 편집 경험 | 네이버/한글 스타일 `∑ 비주얼 수식 편집기`(점선 네모박스 직접 입력 + Tab 이동 + 실시간 LaTeX 동기화) 및 프리뷰 내 적분(`∫`) 클릭 시 위·아래 점선박스 즉시 입력 팝오버 구현 | 완료 |',
        '| 3 | 네이버 블로그 스타일 MD 툴바 UI | 직관적이고 깔끔한 2단 도구 리본(1단: 아이콘+라벨 삽입 리본 / 2단: 서식·폰트·크기·정렬 바)으로 전면 개편 | 1단 삽입 리본(사진·표·수식·주석·구분선·소스코드·@자료·@@할일·클립→MD + 우측 모드/저장) 및 2단 슬림 서식 바 적용 | 완료 |'
      ].join('\n');
      const v07Doc = touchNode({
        id: genId(),
        type: 'doc',
        name: v07Name,
        icon: '✨',
        wikiIcon: '✨',
        tag: '#v0.7 #수식편집기 #MD디자인 #업데이트 #세컨드브레인',
        customTags: ['v0.7', '수식편집기', 'MD디자인', '업데이트', '세컨드브레인'],
        cardRole: 'S',
        cardKind: 'note',
        wikiCoreSummary: '세컨드 브레인 v0.7: 나무위키 새 문서 독립 대형 MD창 + 핵심 접기/펼치기, 점선 네모박스(□) 비주얼 수식편집기 & 인라인 적분 입력, 네이버 블로그 스타일 2단 MD 툴바 UI',
        summary: v07Content,
        link: ''
      });
      targetFolder2.children.unshift(v07Doc);
      addRelation({ sourceId: v07Doc.id, targetId: proj.id, type: 'project', label: '버전 이력' });
      persistFS();
    }

    // Seed v0.8 Changelog MD Document into Personal Wiki
    const v08Name = '세컨드브레인_v0.8_요구사항_및_수정사항.md';
    if (!allDocs2.some((d) => String(d.name || '').trim() === v08Name)) {
      const v08Content = [
        '# 세컨드 브레인 v0.8 요구사항 및 수정사항',
        '',
        '> 기준일: 2026-11-28 | 현재 버전: **v0.8**',
        '',
        '## v0.8 수정사항 추적 표',
        '',
        '| 번호 | 영역 | 요구사항 | 조치 내역 | 상태 |',
        '|---|---|---|---|---|',
        '| 1 | 수식 선택·이어쓰기·정션박스 즉시 활성화 | 수식 입력 후 같은 줄 이어쓰기, 클릭 즉시 점선박스 팝오버 활성화 | `previewBody` 이벤트 위임 + 인라인 수식 뒤 공백 앵커 및 블록 수식 뒤 빈 줄 자동 배치 + 수식편집기 오픈 시 점선박스 즉시 활성화 | 완료 |',
        '| 2 | MD 핵심박스 & 참조 자동 활성화 | MD 어느 위치든 `⭐ 핵심박스` 삽입 + 나무위키 참조 시 즉시 활성화 | `:::core ... :::` 문법 + 툴바 버튼 추가, 저장 시 `wikiCoreSummary` 자동 동기화로 `@문서` 호버 즉시 활성화 | 완료 |',
        '| 3 | 프리뷰 `@자료`·`@@할일` + URL·유튜브 바로재생 | 프리뷰 모드에서 `@자료`/`@@할일` 자동완성 활성화 + URL 링크 및 유튜브 바로 재생 | 자동완성 팝업을 최상위 레이어로 이동 + `🔗 링크·유튜브` 버튼 + 유튜브 URL 감지 시 인라인 `▶ 바로 재생` 플레이어 카드 렌더링 | 완료 |',
        '| 4 | 구분선 다음 줄 포커스 수정 | 구분선(`---`) 입력 후 다음 줄이 눌리지 않는 버그 해결 | 구분선 삽입 시 하단에 `<p><br></p>` 자동 생성 및 커서 즉시 이동 | 완료 |',
        '| 5 | 네이버 스타일 표 편집기 | 행·열 `+` 추가, 다중 셀 드래그 선택 후 셀 병합·행/열 분할·너비/높이 맞춤·좌/중/우 정렬·표 스타일 선택 | `.zed-tbl-block` 상단/좌측 `+` 바, 드래그 셀 선택(연녹색), 플로팅 표 도구(병합·분할·맞춤·정렬·5종 스타일·삭제) 구현 | 완료 |',
        '| 6 | 나무위키 `제목없음` 즉시 생성 & 제목 연동 | 팝업 없이 `제목없음` 생성 + 새 문서 템플릿에 핵심 칸 포함 + MD `# 제목` 변경 시 위키 제목 연동 | `+` 클릭 시 팝업 없이 `제목없음` + `:::core` 템플릿으로 대형 MD 창 즉시 실행 + `# 제목` 편집 시 파일·창·위키 제목 자동 연동 | 완료 |',
        '| 7 | 드래그 글자 주석·출처 & 구분선 적층 버그 수정 | 드래그한 글자 뒤에 주석 생성 + 주석 아래 구분선 적층 버그 수정 | 프리뷰 선택 범위 끝에 `[^N]` 자동 부착 + `domToMarkdown` 각주 정의 보존 및 각주 상단에 구분선 삽입 고정 | 완료 |',
        '| 8 | 사진 캡션(`그림 1.`)·드래그 크기조절·앨범·`@@@` 파란 상호참조 | 사진 하단 이름·자동 넘버링, 상하/좌우/대각선 드래그 리사이즈, `2×2`/`1×4` 앨범, `@@@그림`/`@@@표` 파란색 클릭 이동 | `<figure>` 자동 넘버링+편집 캡션+3방향 리사이즈 핸들, `사진 ▾` 앨범 삽입, `@@@` 자동완성 및 파란색 클릭 점프 링크 구현 | 완료 |'
      ].join('\n');
      const v08Doc = touchNode({
        id: genId(),
        type: 'doc',
        name: v08Name,
        icon: '💎',
        wikiIcon: '💎',
        tag: '#v0.8 #표편집기 #사진앨범 #상호참조 #유튜브 #업데이트',
        customTags: ['v0.8', '표편집기', '사진앨범', '상호참조', '유튜브', '업데이트'],
        cardRole: 'S',
        cardKind: 'note',
        wikiCoreSummary: '세컨드 브레인 v0.8: 수식 이어쓰기·정션박스 즉시활성화, MD 핵심박스, 프리뷰 @/@@/@@@·유튜브 바로재생, 네이버 스타일 표편집기, 제목없음 즉시생성·제목연동, 사진 캡션·리사이즈·2×2/1×4 앨범',
        summary: v08Content,
        link: ''
      });
      targetFolder2.children.unshift(v08Doc);
      addRelation({ sourceId: v08Doc.id, targetId: proj.id, type: 'project', label: '버전 이력' });
      persistFS();
    }

    // Seed v0.9 Changelog MD Document into Personal Wiki
    const v09Name = '세컨드브레인_v0.9_요구사항_및_수정사항.md';
    if (!allDocs2.some((d) => String(d.name || '').trim() === v09Name)) {
      const v09Content = [
        '# 세컨드 브레인 v0.9 요구사항 및 수정사항',
        '',
        '> 기준일: 2026-11-28 | 현재 버전: **v0.9**',
        '',
        '## v0.9 수정사항 추적 표',
        '',
        '| 번호 | 영역 | 요구사항 | 조치 내역 | 상태 |',
        '|---|---|---|---|---|',
        '| 1 | 참조자료·산출물 매칭 필터 & 인용수 정렬 | 자료 분류(미분류 + 분류별) 필터링 및 인용수 순 정렬 | 카드 속성 매칭 섹션에 `전체`/`미분류`/리소스별 필터 칩 추가 및 인용수 내림차순 정렬 적용 | 완료 |',
        '| 2 | 나무위키 하단 인용 현황 | 문서 최하단에 현재 문서를 인용 중인 프로젝트·자료·문서 표시 | `.dg-citations-sec` 섹션 자동 생성 (연결 프로젝트·소속 자료·백링크 위키·참조 할일 1클릭 이동) | 완료 |',
        '| 3 | 주간회의 리포트 생성 시각 | 자료·프로젝트·할일 생성 시각 추가 | 주간회의 리포트 테이블·CSV·MD에 `생성 시각 (YYYY-MM-DD HH:MM)` 기본 컬럼 추가 | 완료 |',
        '| 4 | 나무위키 카드 속성 연동 & 위키 메인 홈 그래프 | 위키 내 카드 DB 속성 변경 연동 + 태그·카테고리·상호참조 그래프 메인 홈 화면 | 헤더 `⚙️ 속성` DB 실시간 동기화 버튼 + 좌측 `🏡 나만의 나무위키` 홈 전환(SVG 상호참조 지식 그래프·카테고리·태그 클라우드) 구현 | 완료 |',
        '| 5 | HTML·PDF 보고서 형광펜·강조·포스트잇 | 첨부 HTML/PDF 보고서에서 형광펜 강조 및 드래그 포스트잇 사용 | 보고서 카드에 3색 형광펜(`🖍️ 노랑/초록/파랑`) + 드래그 가능한 영구 `📌 포스트잇` 레이어 구현 | 완료 |',
        '| 6 | 나무위키 새 창 보기 & 전체 PDF 출력 | 독립 새 창 문서 열람 + 첨부 HTML/PDF 전체(스크롤 미잘림) PDF 출력 | `↗ 새 창` OS 윈도우 뷰어 + `🖨️ PDF` 전체 흐름 확장 인쇄 구현 | 완료 |',
        '| 7 | 우측 상단 글로벌 빠른 메모 새 창 | 헤더 우측 상단에 기본 UI와 어우러지는 빠른 메모 플로팅 새 창 추가 | `#btn-global-quick-memo`(`Alt+N`) 버튼 및 플로팅 빠른 메모 OS 창(즉시 저장·할일/자료/프로젝트 지정·최근 메모) 구현 | 완료 |',
        '| 8 | 물리적 자료 보관소 폴더 레벨 `−`/`+` 조절 | 탐색기 폴더 트리 하위 펼침 레벨 조절 | `물리적 자료 보관소` 헤더에 `−` / `L1~전체` / `＋` 깊이 조절 버튼 구현 | 완료 |',
        '| 9 | PARA 리소스 전용 워크스페이스 | PARA 트리에서 리소스 클릭 시 탐색기 대신 유의미한 리소스 전용 화면 표시 | `renderResourceDetailView` 구현 (KPI 4종·활용 프로젝트·태그 필터·인용수 순 지식 카드·즉시 문서 생성) | 완료 |'
      ].join('\n');
      const v09Doc = touchNode({
        id: genId(),
        type: 'doc',
        name: v09Name,
        icon: '🌟',
        wikiIcon: '🌟',
        tag: '#v0.9 #위키홈 #리소스워크스페이스 #빠른메모 #업데이트',
        customTags: ['v0.9', '위키홈', '리소스워크스페이스', '빠른메모', '업데이트'],
        cardRole: 'S',
        cardKind: 'note',
        wikiCoreSummary: '세컨드 브레인 v0.9: 참조자료 분류필터·인용수 정렬, 위키 하단 인용현황·속성연동·홈 지식그래프·새창·전체PDF, 보고서 형광펜·포스트잇, 우측상단 빠른메모 새창, 탐색기 폴더레벨 ±, 전용 리소스 워크스페이스',
        summary: v09Content,
        link: ''
      });
      targetFolder2.children.unshift(v09Doc);
      addRelation({ sourceId: v09Doc.id, targetId: proj.id, type: 'project', label: '버전 이력' });
      persistFS();
    }

    // Seed v1.0 Changelog MD Document into Personal Wiki
    const v10Name = '세컨드브레인_v1.0_요구사항_및_수정사항.md';
    if (!allDocs2.some((d) => String(d.name || '').trim() === v10Name)) {
      const v10Content = [
        '# 세컨드 브레인 v1.0 요구사항 및 수정사항',
        '',
        '> 기준일: 2026-11-28 | 현재 버전: **v1.0**',
        '',
        '## v1.0 수정사항 추적 표',
        '',
        '| 번호 | 영역 | 요구사항 | 조치 내역 | 상태 |',
        '|---|---|---|---|---|',
        '| 1 | 대시보드 기본 위젯 정리 & 비대칭 배치 자유도 | 인생중요목표·진행중 프로젝트 기본 제거(선택 추가 가능) + 좌 길게 1개·우 짧게 2개 등 비대칭 배치 지원 | `인생 중요 목표`·`요약 KPI`·`진행 중 프로젝트`를 선택형 위젯으로 전환, `⇕ 2행/1행` 스팬 토글 + `좌 길게 + 우 2단` 등 4종 배치 프리셋 + `grid-auto-flow: dense` 적용 | 완료 |',
        '| 2 | QR 목표 출력 페이지 수 자동 분배 | 44개 QR을 16페이지로 설정 시 페이지당 QR 개수를 자동 축소 분배 | `#sb-qr-target-pages` 입력 시 `perPage = ceil(total / targetPages)`로 자동 분배하고 A4 배치판 및 PDF 인쇄에 실시간 반영 | 완료 |',
        '| 3 | 스마트 활성 창 새로고침 (`F5` / `Ctrl+R`) | 전체 페이지 리로드 대신 현재 활성화된 새 창 또는 활성 화면만 새로고침 | `F5`/`Ctrl+R` 인터셉트 → 포커스된 OS 창(`getFocusedWindow`) 또는 현재 활성 뷰만 부드럽게 갱신 (`Ctrl+Shift+R`로 전체 리로드 유지) | 완료 |',
        '| 4 | 나무위키 `⚙️ 속성` 및 `📝 빠른 메모` 안정화 | 위키 `⚙️ 속성` 클릭 시 카드 속성 모달 정상 표시 및 우측 상단 빠른 메모 즉시 작동 | `paraDashboard.openCardProps` 직접 연동(`z-index: 21000`) 및 `window.BrainStore` 참조 수정 완료 | 완료 |',
        '| 5 | 오늘의 핵심 · 오늘 할일 속성 & 핵심 승격/강등 | 오늘 할일 클릭 시 카드 속성 모달 열기 + 주요업무(오늘의 핵심)로 올리기/내리기 버튼 추가 | 오늘 할일 행 클릭 → 카드 속성 모달, 우측 `☆/★` 버튼으로 주요업무 즉시 승격/강등 지원 | 완료 |'
      ].join('\n');
      const v10Doc = touchNode({
        id: genId(),
        type: 'doc',
        name: v10Name,
        icon: '🏆',
        wikiIcon: '🏆',
        tag: '#v1.0 #대시보드자유배치 #스마트새로고침 #QR분배 #업데이트',
        customTags: ['v1.0', '대시보드자유배치', '스마트새로고침', 'QR분배', '업데이트'],
        cardRole: 'S',
        cardKind: 'note',
        wikiCoreSummary: '세컨드 브레인 v1.0: 대시보드 기본 위젯 정리 & 비대칭 2행 배치, QR 목표 페이지 수 자동 분배, F5/Ctrl+R 활성 창 스마트 새로고침, 오늘 할일 속성 및 주요업무 올리기/내리기',
        summary: v10Content,
        link: ''
      });
      targetFolder2.children.unshift(v10Doc);
      addRelation({ sourceId: v10Doc.id, targetId: proj.id, type: 'project', label: '버전 이력' });
      persistFS();
    }

    // Seed v1.1 Changelog MD Document into Personal Wiki
    const v11Name = '세컨드브레인_v1.1_요구사항_및_수정사항.md';
    if (!allDocs2.some((d) => String(d.name || '').trim() === v11Name)) {
      const v11Content = [
        '# 세컨드 브레인 v1.1 요구사항 및 수정사항',
        '',
        '> 기준일: 2026-11-23 | 현재 버전: **v1.1**',
        '',
        '## v1.1 수정사항 추적 표',
        '',
        '| 번호 | 영역 | 요구사항 | 조치 내역 | 상태 |',
        '|---|---|---|---|---|',
        '| 1 | MD ↔ 엑셀 표 삽입 (영역 드래그) | 표 삽입 클릭 시 엑셀 시트 연동, 드래그한 영역만 선택해 다시 표 삽입 클릭 시 마크다운 표로 삽입 | `⊞ 표 삽입` 토글로 내장 엑셀 시트 실행 + `getSelectedRange()`로 드래그 영역만 정확히 추출해 수식 계산 결과 포함 마크다운 표 삽입 | 완료 |',
        '| 2 | MD 화이트/다크 모드 | 마크다운 에디터를 화이트모드·다크모드로 나눠서 보기/편집 지원 | MD 툴바에 `☀️ 라이트 / 🌙 다크` 전환 버튼 추가 및 `localStorage` 상태 유지 | 완료 |',
        '| 3 | 마크다운 표 테두리 그리기 | 표 전체 및 선택 셀의 테두리(전체/외곽/가로/없음/상·하·좌·우/색상) 직접 그리기 | 표 편집 메뉴에 테두리 프리셋·방향별 토글·색상 피커 추가 및 HTML 표 직렬화 보존 | 완료 |',
        '| 4 | `@@` 문서 참조 요약 썸네일 | MD에서 `@@`으로 문서 참조 시 링크에 요약 썸네일 미리보기 표시 | `attachWikiCoreHover`를 `@`·`@@` 전체로 확장하고 핵심 요약 + 본문 첫 이미지 썸네일 표시 | 완료 |',
        '| 5 | 나무위키 가로 이미지 & 액자 텍스트 제거 | 가로로 배치한 이미지가 위키에서 세로로 커지지 않고 가로 배열 유지 + 사진앨범 액자 텍스트 제거 | `renderWikiMarkdown`에 `:::album` 및 한 줄 다중 이미지 가로 그리드 렌더링 추가, 액자 상단 `사진 앨범` 문구 제거 | 완료 |',
        '| 6 | 각주(참조) 상단 삽입 시 자동 순번 재정렬 | 1, 2번 위에 새 참조를 추가하면 3번이 위에 뜨는 문제 해결 | 문서 위→아래 등장 순서대로 `[1], [2], [3]...` 및 하단 References 목록 자동 재넘버링 적용 | 완료 |'
      ].join('\n');
      const v11Doc = touchNode({
        id: genId(),
        type: 'doc',
        name: v11Name,
        icon: '✨',
        wikiIcon: '✨',
        tag: '#v1.1 #MD엑셀표 #MD라이트다크 #표테두리 #각주순번 #업데이트',
        customTags: ['v1.1', 'MD엑셀표', 'MD라이트다크', '표테두리', '각주순번', '업데이트'],
        cardRole: 'S',
        cardKind: 'note',
        wikiCoreSummary: '세컨드 브레인 v1.1: MD↔엑셀 드래그 영역 표 삽입, MD 화이트/다크 모드, 표 테두리 그리기, @@ 요약 썸네일, 나무위키 가로 이미지 유지 및 액자 텍스트 제거, 각주 상단 삽입 자동 순번 재정렬',
        summary: v11Content,
        link: ''
      });
      targetFolder2.children.unshift(v11Doc);
      addRelation({ sourceId: v11Doc.id, targetId: proj.id, type: 'project', label: '버전 이력' });
      persistFS();
    }

    // Seed AI App Compatibility Guide MD Document into Personal Wiki
    const aiGuideName = '세컨드브레인_AI_앱_개발_호환성_가이드.md';
    if (!allDocs2.some((d) => String(d.name || '').trim() === aiGuideName)) {
      const aiGuideContent = [
        '# 세컨드 브레인 AI 앱 개발 호환성 가이드',
        '',
        ':::core',
        '다른 AI(ChatGPT, Claude, Gemini 등)에게 세컨드 브레인 OS 안에서 바로 실행할 새 앱(HTML)을 만들어 달라고 요청할 때 참고·복사해 전달하는 공식 호환성 규격서입니다. 생성된 코드는 상단 `앱 ▾ → ＋ 앱 추가 → ✨ AI 새 앱 붙여넣기`에 붙여넣으면 즉시 등록·실행됩니다.',
        ':::',
        '',
        '## 1. AI에게 복사해서 붙여넣을 프롬프트 템플릿',
        '',
        '```text',
        '아래 "세컨드 브레인 OS HTML 앱 호환 규격"을 100% 준수하는 단일 HTML 파일 앱을 만들어줘.',
        '- 모든 HTML, CSS, JavaScript를 단일 .html 파일 하나에 인라인으로 포함할 것 (외부 CDN/폰트/스크립트 링크 금지, 완전 오프라인 동작).',
        '- 앱은 sandboxed iframe (Blob URL) 안에서 실행되므로 window.top / window.parent 접근, target="_top" / target="_parent" 링크, 상대경로 페이지 이동(location.href = "index.html")을 절대 사용하지 말 것.',
        '- 내부 단계/섹션 이동은 <a href="#section-id"> 또는 버튼 클릭 시 DOM 표시/숨김(display/class 토글) 및 element.scrollIntoView()로 처리할 것.',
        '- 상태 저장이 필요하면 localStorage 키에 고유 접두사(예: sb_app_<앱이름>_)를 사용하고 try/catch로 감쌀 것.',
        '- iframe 창 크기가 자유롭게 리사이즈되므로 반응형 레이아웃(width: 100%, min-height: 100vh, box-sizing: border-box)과 깔끔한 타이포그래피를 적용할 것.',
        '- 내가 원하는 앱 기능: [여기에 원하는 앱 설명 입력]',
        '```',
        '',
        '## 2. 필수 호환성 규격 체크리스트',
        '',
        '| 항목 | 필수 규칙 | 금지 사항 |',
        '|---|---|---|',
        '| 파일 구조 | 단일 `<!DOCTYPE html>` 파일에 `<style>` + `<script>` 모두 인라인 포함 | 외부 CSS/JS 파일 분리, 외부 CDN(`unpkg`, `jsdelivr`, Google Fonts 등) 필수 의존 |',
        '| 오프라인 동작 | 100% 로컬 브라우저(오프라인·폐쇄망)에서 즉시 실행 | 로그인·외부 API 서버가 없으면 화면이 깨지는 구조 |',
        '| 내부 링크/이동 | `#id` 앵커 스크롤 또는 JS 상태 기반 탭/스텝 전환 (`button` 권장) | `target="_top"`, `window.top.location`, 상대경로 이동(`href="page2.html"`) |',
        '| 데이터 저장 | `localStorage` 사용 시 `sb_app_<영문앱명>_*` 고유 키 + `try/catch` | `brainOS_*` 시스템 예약 키 덮어쓰기 |',
        '| 레이아웃/UI | `100%` 유동 폭, 다크/라이트 가독성 확보, 깔끔한 미니멀 스타일 | 고정 폭(`width: 1400px`)으로 가로 스크롤 유발 |',
        '| 내보내기/불러오기 | 데이터 백업이 필요하면 JSON/CSV 다운로드 및 파일 입력(`<input type="file">`) 제공 | 서버 DB 저장 전제 |',
        '',
        '## 3. 세컨드 브레인 OS 실행 환경 명세',
        '',
        '- **실행 방식**: `Blob URL` 기반 `<iframe>` 윈도우 (`openHtmlWindow`)',
        '- **허용 권한(`sandbox`)**: `allow-scripts`, `allow-same-origin`, `allow-forms`, `allow-modals`, `allow-popups`, `allow-downloads`',
        '- **보안 차단**: `allow-top-navigation` 비활성화 (앱 내부 링크나 스크립트가 메인 OS 창을 덮어쓰는 현상 원천 차단)',
        '- **등록 위치**: `앱 ▾ → ＋ 앱 추가 → ✨ AI 새 앱 붙여넣기`에 코드 붙여넣기 → 물리 저장소 `내 앱` 폴더에 `.html` 자동 저장 및 앱 메뉴 고정',
        '',
        '## 4. 최소 호환 템플릿 예시',
        '',
        '```html',
        '<!DOCTYPE html>',
        '<html lang="ko">',
        '<head>',
        '  <meta charset="UTF-8">',
        '  <meta name="viewport" content="width=device-width, initial-scale=1.0">',
        '  <title>내 미니 앱</title>',
        '  <style>',
        '    * { box-sizing: border-box; }',
        '    body { margin: 0; padding: 20px; font-family: -apple-system, BlinkMacSystemFont, "Segoe UI", sans-serif; background: #f8fafc; color: #0f172a; }',
        '    .card { max-width: 720px; margin: 0 auto; background: #fff; border: 1px solid #e2e8f0; border-radius: 12px; padding: 20px; }',
        '  </style>',
        '</head>',
        '<body>',
        '  <div class="card">',
        '    <h1 style="margin-top:0;">🧩 내 미니 앱</h1>',
        '    <p>오프라인에서 바로 동작하는 단일 HTML 앱 템플릿입니다.</p>',
        '  </div>',
        '  <script>',
        '    const STORAGE_KEY = "sb_app_demo_v1";',
        '    // 여기에 앱 로직 작성',
        '  </script>',
        '</body>',
        '</html>',
        '```'
      ].join('\n');
      const aiGuideDoc = touchNode({
        id: genId(),
        type: 'doc',
        name: aiGuideName,
        icon: '🤖',
        wikiIcon: '🤖',
        tag: '#AI앱가이드 #호환성 #HTML앱 #개발규격 #세컨드브레인',
        customTags: ['AI앱가이드', '호환성', 'HTML앱', '개발규격', '세컨드브레인'],
        cardRole: 'S',
        cardKind: 'note',
        wikiCoreSummary: 'AI에게 세컨드 브레인 OS 호환 단일 HTML 앱을 제작 요청할 때 참고·복사해 전달하는 공식 개발 호환성 가이드 및 프롬프트 템플릿',
        summary: aiGuideContent,
        link: ''
      });
      targetFolder2.children.unshift(aiGuideDoc);
      addRelation({ sourceId: aiGuideDoc.id, targetId: proj.id, type: 'project', label: '개발 가이드' });
      persistFS();
    }

    // Seed v1.2 Changelog MD Document into Personal Wiki
    const v12Name = '세컨드브레인_v1.2_요구사항_및_수정사항.md';
    if (!allDocs2.some((d) => String(d.name || '').trim() === v12Name)) {
      const v12Content = [
        '# 세컨드 브레인 v1.2 요구사항 및 수정사항',
        '',
        '> 기준일: 2026-11-23 | 현재 버전: **v1.2**',
        '',
        '## v1.2 수정사항 추적 표',
        '',
        '| 번호 | 영역 | 요구사항 | 조치 내역 | 상태 |',
        '|---|---|---|---|---|',
        '| 1 | `@@@` 표/그림 참조 범위 제한 | `@@@` 자동완성 표/그림 참조 기능을 현재 편집 중인 문서로만 국한 | `js/zed-markdown-editor.js`의 `getCrossRefItems`에서 타 위키 문서 스캔 제거, 현재 문서의 그림·표만 노출 | 완료 |',
        '| 2 | HTML 앱 내부 링크 이동 버그 수정 | HTML 앱에서 순서/앵커 링크 클릭 시 메인 윈도우 대기화면으로 돌아가는 버그 수정 | `js/app.js` `openHtmlWindow` iframe에 `sandbox`(상위 창 이동 차단) 적용 + capture-phase 클릭 인터셉터로 `#id` 내부 스크롤 및 상대경로 이탈 차단 | 완료 |',
        '| 3 | QR 추출 제거 → 자료구조 DB CSV 전환 | QR코드 생성/인쇄 기능 제거하고 자료구조 DB CSV 내보내기·복원으로 단순화 | `js/qr-sync.js` 내보내기/복원 모달을 UTF-8 CSV 미리보기·`.csv` 다운로드·복사·스마트병합 복원으로 개편, 대시보드/프로젝트/이력 버튼 문구 CSV로 통일 | 완료 |',
        '| 4 | AI 새 앱 코드 붙여넣기 & 호환성 가이드 | `＋ 앱 추가`에서 AI가 생성한 HTML 코드를 붙여넣어 즉시 앱 등록 + 나무위키에 AI 호환성 가이드 `.md` 문서 등록 | `#pin-app-modal`에 `✨ AI 새 앱 붙여넣기` 탭 추가(`내 앱` 폴더 자동 저장·고정·즉시 실행) + `세컨드브레인_AI_앱_개발_호환성_가이드.md` 위키 자동 시딩 | 완료 |'
      ].join('\n');
      const v12Doc = touchNode({
        id: genId(),
        type: 'doc',
        name: v12Name,
        icon: '✨',
        wikiIcon: '✨',
        tag: '#v1.2 #표참조제한 #HTML링크수정 #CSVDB #AI앱추가 #업데이트',
        customTags: ['v1.2', '표참조제한', 'HTML링크수정', 'CSVDB', 'AI앱추가', '업데이트'],
        cardRole: 'S',
        cardKind: 'note',
        wikiCoreSummary: '세컨드 브레인 v1.2: @@@ 현재 문서 표/그림 참조 제한, HTML 앱 내부 링크 이탈 버그 수정, QR 제거 및 자료구조 DB CSV 내보내기/복원 전환, AI 새 앱 코드 붙여넣기 등록 및 AI 호환성 가이드 위키 문서 추가',
        summary: v12Content,
        link: ''
      });
      targetFolder2.children.unshift(v12Doc);
      addRelation({ sourceId: v12Doc.id, targetId: proj.id, type: 'project', label: '버전 이력' });
      persistFS();
    }

    // Seed v1.3 Changelog MD Document into Personal Wiki
    const v13Name = '세컨드브레인_v1.3_요구사항_및_수정사항.md';
    if (!allDocs2.some((d) => String(d.name || '').trim() === v13Name)) {
      const v13Content = [
        '# 세컨드 브레인 v1.3 요구사항 및 수정사항',
        '',
        '> 기준일: 2026-11-23 | 현재 버전: **v1.3**',
        '',
        '## v1.3 수정사항 추적 표',
        '',
        '| 번호 | 영역 | 요구사항 | 조치 내역 | 상태 |',
        '|---|---|---|---|---|',
        '| 1 | `@@` 문서 참조 인라인 핵심 박스 | `@@` 문서 참조 시 마우스 호버 썸네일이 아니라, 링크 바로 아래에 네모난 핵심 요약 박스가 표시되어 참조 문서의 핵심 내용이 바로 보이도록 변경 | `js/zed-markdown-editor.js` 및 `js/personal-wiki.js`에서 `@@[문서명]` 렌더링 및 자동완성 삽입 시 링크 하단에 `.zed-card-ref-box`/`.dg-card-ref-box` 핵심 요약 박스 즉시 표시(마크다운 저장 시 원본 `@@[문서명]` 유지) | 완료 |'
      ].join('\n');
      const v13Doc = touchNode({
        id: genId(),
        type: 'doc',
        name: v13Name,
        icon: '✨',
        wikiIcon: '✨',
        tag: '#v1.3 #문서참조 #핵심박스 #업데이트',
        customTags: ['v1.3', '문서참조', '핵심박스', '업데이트'],
        cardRole: 'S',
        cardKind: 'note',
        wikiCoreSummary: '세컨드 브레인 v1.3: @@ 문서 참조 시 링크 바로 아래에 참조 문서의 핵심 내용이 담긴 네모 박스(핵심 요약 카드)를 인라인으로 표시',
        summary: v13Content,
        link: ''
      });
      targetFolder2.children.unshift(v13Doc);
      addRelation({ sourceId: v13Doc.id, targetId: proj.id, type: 'project', label: '버전 이력' });
      persistFS();
    }

    // Seed v1.4 Changelog MD Document into Personal Wiki
    const v14Name = '세컨드브레인_v1.4_요구사항_및_수정사항.md';
    if (!allDocs2.some((d) => String(d.name || '').trim() === v14Name)) {
      const v14Content = [
        '# 세컨드 브레인 v1.4 요구사항 및 수정사항',
        '',
        '> 기준일: 2026-11-29 | 현재 버전: **v1.4**',
        '',
        ':::core',
        '세컨드 브레인 v1.4: 나만의 위키 메인 홈 즉시 열기, 대시보드 그래프 위젯 2종(위키/프로젝트), AI 핵심 요약 요청 버튼, 수신함→오늘의 핵심/오늘 할일 드래그 자동 전환, 위젯 4방향 상대 배치(좌·우 6:6), 할일(T) 업무절차도 다이어그램 & @@ 참조 네모박스, 로컬연결_실행.bat PowerShell 인코딩(UTF-8 BOM) 버그 수정',
        ':::',
        '',
        '## v1.4 구현 및 검증 내역',
        '',
        '| 번호 | 요청 사항 | 구현 내용 | 검증 |',
        '|---|---|---|---|',
        '| 1 | 나만의 위키 실행 시 메인 화면 바로 열기 | 나만의 위키 진입 시 특정 문서 링크가 아니면 즉시 위키 메인 홈(상호참조 지식 그래프·카테고리·태그 클라우드)이 열리도록 변경 (`isHomeMode`, `openHomeInMounted`) | 통과 |',
        '| 2 | 프로젝트·나무위키 상호참조 그래프 대시보드 위젯 | `🧩 위젯 · 배치 설정`에 `🕸️ 나무위키 상호참조 그래프` 및 `🔀 프로젝트 관계·절차 그래프`(프로젝트 선택 드롭다운 포함) 위젯 2종 추가 | 통과 |',
        '| 3 | 요약 AI에게 핵심 요약 요청 | 위키 핵심 박스 및 MD 핵심박스 헤더에 `✨ AI 요약 요청` 버튼 추가 (API 키 연동 시 LLM 자동 요약, 오프라인 시 스마트 핵심 추출 + AI 프롬프트 클립보드 복사) | 통과 |',
        '| 4 | 수신함 카드 → 오늘의 핵심 / 오늘 할일 드래그 자동 이동 | 수신함 카드를 오늘 할일 또는 오늘의 핵심 칸으로 드래그·드롭하면 자동으로 할일(`T`) 전환 + 오늘 날짜 지정(핵심 칸 드롭 시 핵심 승격까지) 처리 | 통과 |',
        '| 5 | 위젯 드래그 4방향(위/아래/왼쪽/오른쪽) 상대 위치 배치 | 위젯 드래그 시 커서 위치에 따라 상·하(파란 바) / 좌·우(초록 바) 상대 위치를 활성화하며, 좌·우 드롭 시 두 위젯을 자동으로 2열 나란히(`cols: 6`) 배치 | 통과 |',
        '| 6 | 할일(T) 업무절차도 다이어그램 & 위키 참조 네모박스 | 카드 속성 모달에 `🔀 업무 절차도` 섹션 추가(상위 프로젝트/카드 자동 표시 · 업무 목적 서술 · 완료 단계 다이어그램 `[상위] → [1] → [2]` · `⇄ 동급 레벨 프로세스` 양방향 연결). 나무위키/MD에서 할일 참조(`@@[할일]`) 호버/표시 시 핵심 대신 업무절차도 네모박스 표시 | 통과 |',
        '| 7 | `로컬연결_실행.bat` 실행 오류 해결 | Windows PowerShell 5.1이 UTF-8 BOM 없는 한글 `.ps1` 파일을 ANSI로 오인해 파싱 오류로 중단되던 문제를 `local-bridge.ps1` UTF-8 BOM 변환 및 `.bat` 실행 경로 안정화로 해결 | 통과 |',
        '',
        '## 수정된 파일',
        '',
        '- `js/ai-client.js` — `BrainAI.requestCoreSummary()` LLM/오프라인 스마트 요약 추가',
        '- `js/personal-wiki.js` — 위키 메인 홈 즉시 열기, AI 요약 버튼, 할일 업무절차도 호버/인라인 네모박스',
        '- `js/zed-markdown-editor.js` — MD 핵심박스 AI 요약 버튼 및 할일 `@@` 업무절차도 박스 연동',
        '- `js/para-dashboard.js` — 그래프 위젯 2종, 4방향 위젯 드래그 배치, 수신함→오늘/핵심 드래그 자동 전환',
        '- `js/gtd-secondbrain.js` — 카드 속성 모달 `🔀 업무 절차도` 섹션 및 양방향 동급 프로세스 연결',
        '- `js/app.js` — 위키 창 재진입 시 홈 화면 복귀 처리',
        '- `js/store.js` — v1.4 나무위키 업데이트 이력 자동 시드 등록',
        '- `css/style.css` — 4방향 드롭 바, 그래프 위젯, AI 요약 버튼, 업무절차도 다이어그램/툴팁 스타일',
        '- `index.html` — 스크립트/스타일 캐시 버전 갱신',
        '- `local-bridge/local-bridge.ps1`, `local-bridge.ps1`, `로컬연결_실행.bat`, `local-bridge/로컬연결_실행.bat` — UTF-8 BOM 적용 및 실행 경로 안정화'
      ].join('\n');
      const v14Doc = touchNode({
        id: genId(),
        type: 'doc',
        name: v14Name,
        icon: '🚀',
        wikiIcon: '🚀',
        tag: '#v1.4 #업데이트 #위키 #그래프 #업무절차도 #로컬브릿지',
        customTags: ['v1.4', '업데이트', '위키', '그래프', '업무절차도', '로컬브릿지'],
        cardRole: 'S',
        cardKind: 'note',
        wikiCoreSummary: '세컨드 브레인 v1.4: 위키 메인 홈 즉시 열기, 대시보드 그래프 위젯 2종, AI 핵심 요약 요청, 수신함→오늘/핵심 드래그 자동 전환, 위젯 4방향 배치(6:6), 할일 업무절차도 다이어그램 & @@ 참조 네모박스, 로컬연결_실행.bat 오류 수정',
        summary: v14Content,
        link: ''
      });
      targetFolder2.children.unshift(v14Doc);
      addRelation({ sourceId: v14Doc.id, targetId: proj.id, type: 'project', label: '버전 이력' });
      persistFS();
    }

    // Seed v1.5 Changelog MD Document into Personal Wiki
    const v15Name = '세컨드브레인_v1.5_요구사항_및_수정사항.md';
    if (!allDocs2.some((d) => String(d.name || '').trim() === v15Name)) {
      const v15Content = [
        '# 세컨드 브레인 v1.5 요구사항 및 수정사항',
        '',
        '> 기준일: 2026-11-29 | 현재 버전: **v1.5**',
        '',
        ':::core',
        '세컨드 브레인 v1.5: 할일(T) 업무절차도를 2D SVG 벡터 다이어그램(▲ 상위 프로젝트/업무 · ◀ 이전 단계 → ★ 현재 업무 → ▶ 다음 단계 · ▼ 하위 카드 순서 배열)으로 고도화하고, 벡터에서 빈 칸 클릭으로 카드 직접 지정 및 지정된 카드 클릭 시 해당 카드 속성 모달 즉시 열기 구현',
        ':::',
        '',
        '## v1.5 구현 및 검증 내역',
        '',
        '| 번호 | 요청 사항 | 구현 내용 | 검증 |',
        '|---|---|---|---|',
        '| 1 | 2D 벡터(SVG) 업무절차도 다이어그램 | 현재 업무를 중앙에 두고 위(상위 프로젝트/업무), 좌·우(이전 단계 `prevStepId` → 현재 → 다음 단계 `nextStepId`), 아래(하위 실행 카드 `[1] → [2] → [3]` 순서 배열)를 그래픽 SVG 벡터로 렌더링 | 통과 |',
        '| 2 | 벡터 내 직접 지정 및 즉시 속성 열기 | 빈 벡터 노드를 클릭하면 인라인 카드 검색·지정 피커(새 하위 카드 생성 포함)가 열리며, 이전/다음 단계는 양방향 자동 연동. 지정된 벡터 카드를 클릭하면 즉시 해당 카드의 속성 모달로 이동 | 통과 |',
        '| 3 | 위키/MD `@@` 참조 및 프로젝트 그래프 연동 | 나무위키·MD `@@[할일]` 호버/인라인 네모박스에서도 동일한 2D SVG 벡터 업무절차도 표시, 프로젝트 관계·절차 그래프 위젯에도 `prevStepId → nextStepId` 수평 절차 화살표 반영 | 통과 |',
        '',
        '## 수정된 파일',
        '',
        '- `js/personal-wiki.js` — 공통 2D SVG 벡터 렌더러 `build2DWorkflowSvg()` 및 `buildTaskWorkflowPreviewHtml()` 업그레이드',
        '- `js/gtd-secondbrain.js` — 카드 속성 모달 2D 벡터 인터랙션(클릭 지정/양방향 연결/즉시 속성 열기/인라인 피커)',
        '- `js/para-dashboard.js` — 프로젝트 관계·절차 그래프 위젯에 `prevStepId → nextStepId` 화살표 추가',
        '- `css/style.css` — 2D SVG 벡터 노드·화살표·인라인 피커·다크/라이트 테마 스타일',
        '- `js/store.js`, `index.html` — v1.5 나무위키 업데이트 이력 시드 등록 및 캐시 버전 갱신'
      ].join('\n');
      const v15Doc = touchNode({
        id: genId(),
        type: 'doc',
        name: v15Name,
        icon: '🧭',
        wikiIcon: '🧭',
        tag: '#v1.5 #업데이트 #2D벡터 #업무절차도 #SVG',
        customTags: ['v1.5', '업데이트', '2D벡터', '업무절차도', 'SVG'],
        cardRole: 'S',
        cardKind: 'note',
        wikiCoreSummary: '세컨드 브레인 v1.5: 2D SVG 벡터 업무절차도(상위/이전·다음/하위 순서), 벡터 내 카드 직접 지정 및 클릭 시 해당 카드 속성 즉시 열기',
        summary: v15Content,
        link: ''
      });
      targetFolder2.children.unshift(v15Doc);
      addRelation({ sourceId: v15Doc.id, targetId: proj.id, type: 'project', label: '버전 이력' });
      persistFS();
    }

    // Seed v1.6 Changelog MD Document into Personal Wiki
    const v16Name = '세컨드브레인_v1.6_요구사항_및_수정사항.md';
    if (!allDocs2.some((d) => String(d.name || '').trim() === v16Name)) {
      const v16Content = [
        '# 세컨드 브레인 v1.6 요구사항 및 수정사항',
        '',
        '> 기준일: 2026-11-29 | 현재 버전: **v1.6**',
        '',
        ':::core',
        '세컨드 브레인 v1.6: 오늘 할일 하단 바로 추가 폼 추가, 오늘의 핵심 전체폭 3열 직사각형 + 2D 업무흐름도 인라인 플로팅, 오늘 할일 전체폭 정사각형 카드 그리드, 오늘의 핵심 vs 오늘 할일 ⚙️ 표시(업무흐름도 ON/OFF 포함) 완전 분리 관리',
        ':::',
        '',
        '## v1.6 구현 및 검증 내역',
        '',
        '| 번호 | 요청 사항 | 구현 내용 | 검증 |',
        '|---|---|---|---|',
        '| 1 | 오늘 할일 바로 추가 폼 | `📌 오늘 할일` 하단에 제목·목표 시각 입력 및 Enter 즉시 추가 폼(`#sb-today-task-quick-form`) 추가 (자동으로 할일 `T` + 오늘 날짜 지정) | 통과 |',
        '| 2 | 오늘의 핵심 전체폭 3열 직사각형 + 2D 업무흐름도 | `top3` 위젯을 전체폭(`cols >= 10`)으로 확장 시 오늘의 핵심 3가지를 1줄 3열 직사각형 카드로 배치하고 하단에 2D SVG 업무흐름도를 바로 표시 | 통과 |',
        '| 3 | 오늘 할일 전체폭 정사각형 카드 그리드 + 2D 업무흐름도 | 전체폭 확장 시 오늘 할일 카드들을 정사각형 그리드 카드로 배치하고 선택 시 2D SVG 업무흐름도를 카드 내부에 바로 표시 | 통과 |',
        '| 4 | 오늘의 핵심 vs 오늘 할일 보기 설정 별도 관리 | `top3MetaOpts`와 `todayTaskMetaOpts`를 별도 `localStorage` 키 및 별도 `⚙️ 표시` 팝오버로 분리하고 각각 `🔀 업무흐름도 (2D)` 토글 지원 | 통과 |',
        '',
        '## 수정된 파일',
        '',
        '- `js/para-dashboard.js` — `todayTaskMetaOpts` 분리, `#sb-today-task-quick-form` 추가, 전체폭 `.is-wide-top3` 및 2D 업무흐름도 카드 슬롯 렌더링',
        '- `css/style.css` — 전체폭 3열 직사각형 오늘의 핵심 / 정사각형 오늘 할일 그리드 및 2D 업무흐름도 슬롯 스타일',
        '- `js/store.js`, `index.html` — v1.6 나무위키 업데이트 이력 시드 등록 및 캐시 버전 갱신'
      ].join('\n');
      const v16Doc = touchNode({
        id: genId(),
        type: 'doc',
        name: v16Name,
        icon: '📐',
        wikiIcon: '📐',
        tag: '#v1.6 #업데이트 #오늘할일 #오늘의핵심 #업무흐름도 #전체폭',
        customTags: ['v1.6', '업데이트', '오늘할일', '오늘의핵심', '업무흐름도', '전체폭'],
        cardRole: 'S',
        cardKind: 'note',
        wikiCoreSummary: '세컨드 브레인 v1.6: 오늘 할일 바로 추가, 전체폭 3열 직사각형 핵심/정사각형 오늘할일 + 2D 업무흐름도 인라인 표시, 핵심·오늘할일 표시 설정 완전 분리',
        summary: v16Content,
        link: ''
      });
      targetFolder2.children.unshift(v16Doc);
      addRelation({ sourceId: v16Doc.id, targetId: proj.id, type: 'project', label: '버전 이력' });
      persistFS();
    }

    // Seed v1.7 Changelog MD Document into Personal Wiki
    const v17Name = '세컨드브레인_v1.7_요구사항_및_수정사항.md';
    if (!allDocs2.some((d) => String(d.name || '').trim() === v17Name)) {
      const v17Content = [
        '# 세컨드 브레인 v1.7 요구사항 및 수정사항',
        '',
        '> 기준일: 2026-11-29 | 현재 버전: **v1.7**',
        '',
        ':::core',
        '세컨드 브레인 v1.7: 오늘의 핵심·오늘 할일 카드 보기 설정을 텍스트 기반 ⬆️ 상위카드 / ↳ 하위카드 표시로 변경, 보기 항목 해제 시 줄·카드 높이를 자동 축소해 가시성 개선, MD/위키 @@[할일] 2D 업무절차도 기본 크기 축소(320px) 및 S/M/L 버튼·드래그 리사이즈 추가',
        ':::',
        '',
        '## v1.7 구현 및 검증 내역',
        '',
        '| 번호 | 요청 사항 | 구현 내용 | 검증 |',
        '|---|---|---|---|',
        '| 1 | 대시보드 카드 상위/하위카드 텍스트 보기 설정 | 오늘의 핵심 및 오늘 할일의 `⚙️ 표시` 메뉴에서 SVG 대신 `⬆️ 상위카드`, `↳ 하위카드` 텍스트 칩으로 각각 독립 표시/숨김(클릭 시 해당 카드 속성 바로 열기) | 통과 |',
        '| 2 | 보기 설정 해제 시 줄·카드 높이 자동 축소 | 고정 높이/정사각형 비율을 제거하고 `.is-compact-row` 및 `height: auto`를 적용해 표시 항목을 끌수록 카드·줄 높이가 콤팩트하게 줄어들도록 개선 | 통과 |',
        '| 3 | MD/위키 `@@[할일]` 업무절차도 크기 축소 및 조절 | 기본 표시 폭을 320px로 축소하고 헤더에 `S`(240px) / `M`(320px) / `L`(480px) 크기 버튼(localStorage 저장) 및 가로 드래그 리사이즈(`resize: horizontal`) 지원 | 통과 |',
        '',
        '## 수정된 파일',
        '',
        '- `js/para-dashboard.js` — `parentCard`/`subCards` 독립 옵션 및 클릭 가능한 상위·하위 텍스트 라인 렌더링',
        '- `js/personal-wiki.js` — MD/위키 업무절차도 기본 320px 축소, `S`/`M`/`L` 크기 조절 버튼 및 영구 저장',
        '- `css/style.css` — 보기 해제 시 동적 줄 높이(`.is-compact-row`), 상위/하위 칩 스타일, 업무절차도 리사이즈 스타일',
        '- `js/store.js`, `index.html` — v1.7 나무위키 업데이트 이력 시드 등록 및 캐시 버전 갱신'
      ].join('\n');
      const v17Doc = touchNode({
        id: genId(),
        type: 'doc',
        name: v17Name,
        icon: '🎚️',
        wikiIcon: '🎚️',
        tag: '#v1.7 #업데이트 #상위하위카드 #가시성 #크기조절',
        customTags: ['v1.7', '업데이트', '상위하위카드', '가시성', '크기조절'],
        cardRole: 'S',
        cardKind: 'note',
        wikiCoreSummary: '세컨드 브레인 v1.7: 핵심·오늘할일 상위/하위카드 텍스트 보기 설정 및 줄 높이 자동 축소, MD/위키 @@[할일] 업무절차도 320px 기본 축소 + S/M/L·드래그 크기 조절',
        summary: v17Content,
        link: ''
      });
      targetFolder2.children.unshift(v17Doc);
      addRelation({ sourceId: v17Doc.id, targetId: proj.id, type: 'project', label: '버전 이력' });
      persistFS();
    }

    // Seed v1.8 Changelog MD Document into Personal Wiki
    const v18Name = '세컨드브레인_v1.8_요구사항_및_수정사항.md';
    if (!allDocs2.some((d) => String(d.name || '').trim() === v18Name)) {
      const v18Content = [
        '# 세컨드 브레인 v1.8 요구사항 및 수정사항',
        '',
        '> 기준일: 2026-11-29 | 현재 버전: **v1.8**',
        '',
        ':::core',
        '세컨드 브레인 v1.8: MD 문서 표의 + 행/열 추가 바를 일반 보기/호버 시 숨기고 표를 직접 클릭했을 때만 활성화하도록 변경, 열려 있는 MD 편집기에 로컬 .md 파일 또는 카드 드래그 시 바로 열리도록 지원',
        ':::',
        '',
        '## v1.8 구현 및 검증 내역',
        '',
        '| 번호 | 요청 사항 | 구현 내용 | 검증 |',
        '|---|---|---|---|',
        '| 1 | MD 표 `+` 버튼 클릭 시에만 활성화 | `.zed-tbl-colbar`/`.zed-tbl-rowbar`의 기본 표시 및 `:hover` 활성화를 제거하고, 표 블록(`.zed-tbl-block`)을 직접 클릭해 `.is-tbl-active`가 부여된 경우에만 `+` 바가 나타나도록 변경 | 통과 |',
        '| 2 | 열린 MD 편집기에 `.md` 파일 드래그하여 바로 열기 | MD 편집기 창(`.zed-editor-root`) 전역에 드래그·드롭 핸들러를 추가해 로컬 `.md`/`.markdown`/`.txt` 파일 또는 내부 카드 드래그 시 즉시 MD 편집기에서 열리도록 구현 | 통과 |',
        '',
        '## 수정된 파일',
        '',
        '- `js/zed-markdown-editor.js` — 표 클릭 시 `.is-tbl-active` 토글 및 `.zed-editor-root` `.md` 파일/카드 드래그·드롭 열기 지원',
        '- `js/app.js` — `onOpenDroppedMd` 콜백 연결(로컬 MD 파일 자동 가져오기 및 즉시 열기)',
        '- `css/style.css` — 표 `+` 바 클릭 전용 표시 및 MD 편집기 드롭 하이라이트 스타일',
        '- `js/store.js`, `index.html` — v1.8 나무위키 업데이트 이력 시드 등록 및 캐시 버전 갱신'
      ].join('\n');
      const v18Doc = touchNode({
        id: genId(),
        type: 'doc',
        name: v18Name,
        icon: '📝',
        wikiIcon: '📝',
        tag: '#v1.8 #업데이트 #MD편집기 #표 #드래그열기',
        customTags: ['v1.8', '업데이트', 'MD편집기', '표', '드래그열기'],
        cardRole: 'S',
        cardKind: 'note',
        wikiCoreSummary: '세컨드 브레인 v1.8: MD 표 + 행/열 바를 표 클릭 시에만 표시, 열린 MD 편집기에 .md 파일 드래그 시 바로 열기 지원',
        summary: v18Content,
        link: ''
      });
      targetFolder2.children.unshift(v18Doc);
      addRelation({ sourceId: v18Doc.id, targetId: proj.id, type: 'project', label: '버전 이력' });
      persistFS();
    }

    // Seed v1.9 Changelog MD Document into Personal Wiki
    const v19Name = '세컨드브레인_v1.9_요구사항_및_수정사항.md';
    if (!allDocs2.some((d) => String(d.name || '').trim() === v19Name)) {
      const v19Content = [
        '# 세컨드 브레인 v1.9 요구사항 및 수정사항',
        '',
        '> 기준일: 2026-11-29 | 현재 버전: **v1.9**',
        '',
        ':::core',
        '세컨드 브레인 v1.9: MD 편집기 및 나만의 나무위키에 섹션 단위 스마트 자동 넘버링 엔진 도입 — 번호 항목 사이에 하위 불릿(-)이나 빈 줄이 끼어도 1→2→3→4 연속 번호가 자동 유지되며 WYSIWYG 저장 시에도 번호와 들여쓰기가 손실 없이 보존됨',
        ':::',
        '',
        '## v1.9 구현 및 검증 내역',
        '',
        '| 번호 | 요청 사항 | 구현 내용 | 검증 |',
        '|---|---|---|---|',
        '| 1 | MD 하위 불릿/빈 줄 사이 스마트 자동 넘버링 | 섹션 단위 `sectionOlCounters`를 도입해 `1.` → `- 하위` → `1.`(또는 `2.`) → `- 하위` → `1.`(또는 `3.`) 패턴을 자동으로 `1. → 2. → 3. → 4.` 연속 번호(`<ol start="N">`)로 인식·렌더링 (`#` 제목 또는 `---` 구분선에서만 1로 리셋) | 통과 |',
        '| 2 | 들여쓰기 계층 및 WYSIWYG 왕복 저장 보존 | 번호 항목 아래 불릿에 `.zed-sub-ul` 시각 들여쓰기를 자동 적용하고, `serializeVisualToMarkdown`이 `start`/`data-ol-start` 및 들여쓰기를 그대로 마크다운으로 보존하도록 수정 | 통과 |',
        '| 3 | 나만의 나무위키 동일 넘버링 엔진 적용 | `js/personal-wiki.js`의 `renderWikiMarkdown`에도 동일한 섹션 단위 스마트 자동 넘버링과 하위 불릿 들여쓰기 적용 | 통과 |',
        '',
        '## 수정된 파일',
        '',
        '- `js/zed-markdown-editor.js` — 섹션 단위 스마트 OL 넘버링(`dec`/`paren`/`roman`/`hangul`) + 계층 들여쓰기 + WYSIWYG 직렬화 보존',
        '- `js/personal-wiki.js` — 위키 마크다운 렌더러 스마트 OL 자동 넘버링 및 `.dg-sub-ul` 지원',
        '- `css/style.css` — `.zed-sub-ul`, `.zed-sub-ol`, `.dg-sub-ul`, `.dg-ol-dec` 들여쓰기 스타일',
        '- `js/store.js`, `index.html` — v1.9 나무위키 업데이트 이력 시드 등록 및 캐시 버전 갱신'
      ].join('\n');
      const v19Doc = touchNode({
        id: genId(),
        type: 'doc',
        name: v19Name,
        icon: '🔢',
        wikiIcon: '🔢',
        tag: '#v1.9 #업데이트 #MD편집기 #자동넘버링 #리스트',
        customTags: ['v1.9', '업데이트', 'MD편집기', '자동넘버링', '리스트'],
        cardRole: 'S',
        cardKind: 'note',
        wikiCoreSummary: '세컨드 브레인 v1.9: MD/위키 하위 불릿·빈 줄이 섞인 번호 목록의 스마트 자동 넘버링(1→2→3→4 연속 유지) 및 WYSIWYG 왕복 보존',
        summary: v19Content,
        link: ''
      });
      targetFolder2.children.unshift(v19Doc);
      addRelation({ sourceId: v19Doc.id, targetId: proj.id, type: 'project', label: '버전 이력' });
      persistFS();
    }

    // Seed v1.10 Changelog MD Document into Personal Wiki
    const v110Name = '세컨드브레인_v1.10_요구사항_및_수정사항.md';
    if (!allDocs2.some((d) => String(d.name || '').trim() === v110Name)) {
      const v110Content = [
        '# 세컨드 브레인 v1.10 요구사항 및 수정사항',
        '',
        '> 기준일: 2026-11-29 | 현재 버전: **v1.10**',
        '',
        ':::core',
        '세컨드 브레인 v1.10: 수신함(Inbox)에 문서 확장자(pptx/ppt, xlsx/xls/xlsm/csv, md/markdown, docx/doc, hwpx/hwp, pdf, html/htm 및 확장자 없는 메모 카드)만 표시하고, .js/.css/.json/.ps1/.bat 등 코드·시스템 파일은 탐색기에서만 보이도록 필터링 적용',
        ':::',
        '',
        '## v1.10 구현 및 검증 내역',
        '',
        '| 번호 | 요청 사항 | 구현 내용 | 검증 |',
        '|---|---|---|---|',
        '| 1 | 수신함 문서 확장자 전용 필터링 | `js/para-dashboard.js`에 `isInboxAllowedDoc()` 필터를 도입해 `pptx/ppt`, `xlsx/xls/xlsm/csv`, `md/markdown`, `docx/doc`, `hwpx/hwp`, `pdf`, `html/htm` 및 확장자 없는 일반 카드만 수신함(`getUnifiedInboxData`, `computeInboxPeriodBuckets`)에 표시하고 `.js` 등 코드 파일은 탐색기 전용으로 분리 | 통과 |',
        '',
        '## 수정된 파일',
        '',
        '- `js/para-dashboard.js` — `INBOX_ALLOWED_EXT_RE` 및 `isInboxAllowedDoc()` 필터 추가',
        '- `js/store.js`, `index.html` — v1.10 나무위키 업데이트 이력 시드 등록 및 캐시 버전 갱신'
      ].join('\n');
      const v110Doc = touchNode({
        id: genId(),
        type: 'doc',
        name: v110Name,
        icon: '📥',
        wikiIcon: '📥',
        tag: '#v1.10 #업데이트 #수신함 #필터링 #확장자',
        customTags: ['v1.10', '업데이트', '수신함', '필터링', '확장자'],
        cardRole: 'S',
        cardKind: 'note',
        wikiCoreSummary: '세컨드 브레인 v1.10: 수신함에 문서 확장자(pptx/xlsx/md/docx/hwpx/pdf/html 등)만 표시하고 .js 등 코드 파일은 탐색기에서만 표시되도록 필터링',
        summary: v110Content,
        link: ''
      });
      targetFolder2.children.unshift(v110Doc);
      addRelation({ sourceId: v110Doc.id, targetId: proj.id, type: 'project', label: '버전 이력' });
      persistFS();
    }

    // Seed v1.11 Changelog MD Document into Personal Wiki
    const v111Name = '세컨드브레인_v1.11_요구사항_및_수정사항.md';
    if (!allDocs2.some((d) => String(d.name || '').trim() === v111Name)) {
      const v111Content = [
        '# 세컨드 브레인 v1.11 요구사항 및 수정사항',
        '',
        '> 기준일: 2026-11-29 | 현재 버전: **v1.11**',
        '',
        ':::core',
        '세컨드 브레인 v1.11: 탐색기 상위 폴더가 프로젝트·영역·자료·보관(PARA)에 지정되어 있으면 그 하위의 모든 문서와 하위 폴더가 예외 없이 상위 폴더의 PARA 지정을 자동 승계하도록 코어 관계 엔진(getRelationsForNode, getUnassignedNodes) 업그레이드',
        ':::',
        '',
        '## v1.11 구현 및 검증 내역',
        '',
        '| 번호 | 요청 사항 | 구현 내용 | 검증 |',
        '|---|---|---|---|',
        '| 1 | 탐색기 상위 폴더 → 하위 문서 PARA 무조건 승계 | `js/store.js`의 `getRelationsForNode()`에서 파일시스템 경로(`getPathToNode`) 상 모든 상위 폴더의 `project`/`area`/`resource`/`archive` 연결을 하위 문서에 자동 승계하고, PARA 엔티티 조회 시에도 연결된 폴더 하위의 모든 문서를 예외 없이 포함하도록 구현 | 통과 |',
        '| 2 | 상위 폴더 지정 시 하위 문서 수신함 미지정 자동 해제 | `getUnassignedNodes()`에서 PARA에 지정된 폴더의 모든 하위 문서를 재귀적으로 할당 처리해, 상위 폴더가 지정된 문서가 수신함 미지정으로 남지 않도록 보완 | 통과 |',
        '',
        '## 수정된 파일',
        '',
        '- `js/store.js` — `getRelationsForNode()` 양방향 폴더 승계 로직 및 `getUnassignedNodes()` 재귀 하위 승계 + v1.11 나무위키 이력 시드',
        '- `index.html` — `js/store.js` 캐시 버전 갱신'
      ].join('\n');
      const v111Doc = touchNode({
        id: genId(),
        type: 'doc',
        name: v111Name,
        icon: '🗂️',
        wikiIcon: '🗂️',
        tag: '#v1.11 #업데이트 #탐색기 #상위폴더 #승계 #PARA',
        customTags: ['v1.11', '업데이트', '탐색기', '상위폴더', '승계', 'PARA'],
        cardRole: 'S',
        cardKind: 'note',
        wikiCoreSummary: '세컨드 브레인 v1.11: 탐색기 상위 폴더의 프로젝트·영역·자료·보관 지정을 하위 모든 문서가 예외 없이 자동 승계(대시보드·위키·수신함·프로젝트 상세 전역 반영)',
        summary: v111Content,
        link: ''
      });
      targetFolder2.children.unshift(v111Doc);
      addRelation({ sourceId: v111Doc.id, targetId: proj.id, type: 'project', label: '버전 이력' });
      persistFS();
    }

    // Seed v2.0 Changelog MD Document into Personal Wiki
    const v20Name = '세컨드브레인_v2.0_요구사항_및_수정사항.md';
    if (!allDocs2.some((d) => String(d.name || '').trim() === v20Name)) {
      const v20Content = [
        '# 세컨드 브레인 v2.0 요구사항 및 수정사항',
        '',
        '> 기준일: 2026-11-29 | 현재 버전: **v2.0**',
        '',
        ':::core',
        '세컨드 브레인 v2.0: 마지막 계정 자동 진입(잠금 생략)·LOCAL 로그인 유지·무동의 재연결·백그라운드 Drive 전체 동기화(인생목적/레이아웃 포함), 다음 행동 최우선 1:1 표시(핵심3/오늘할일/수신함/2D 업무절차도/속성 최상단), 하위 할일 2개 이상 프로젝트 자동 승격, 4종 아카이브 프로젝트 템플릿(시장조사·보고서작성·회의준비·문제해결) 및 절차 복제(요구사항 재정의·차이점 식별 선행), 커스터마이징 가능한 모바일 전용 화면 구현',
        ':::',
        '',
        '## v2.0 구현 및 검증 내역',
        '',
        '| 번호 | 요청 사항 | 구현 내용 | 검증 |',
        '|---|---|---|---|',
        '| 1 | 잠금 생략 · LOCAL 유지 · 무동의 재연결 · 로컬 우선 진입 | `BrainAuth` persistence를 `LOCAL`로 전환, 마지막 사용 계정(`brainOS_last_account_v1`)이 있으면 잠금화면 없이 로컬 데이터를 즉시 열고 Drive는 백그라운드 동기화. 진짜 로그아웃은 "계정 전환" 클릭 시에만 수행하며 첫 동의 이후에는 계정선택/동의 창 생략 | 통과 |',
        '| 2 | 다음 행동 최우선 1:1 표시 (대시보드·수신함·2D 업무절차도) | 오늘의 핵심 3가지·오늘 할일·수신함·2D SVG 업무절차도 모두 `▶ 다음 행동`을 1줄 메인 제목으로 표시하고, 하단에 소속 프로젝트 및 `🎯 할일(결과)`를 작은 글씨로 표시 | 통과 |',
        '| 3 | 하위 할일 2개 이상 시 프로젝트 자동 승격 | `Store.promoteTaskToProjectIfNeeded()`를 `linkSubCard()`에 연동해 하위 할일(`T`/`M`)이 2개 이상 모이면 상위 할일을 프로젝트로 자동 승격 및 하위 할일 일괄 연결 | 통과 |',
        '| 4 | Drive 자동 동기화 & 인생목적·설정 전체 인계 | `buildCloudPayload()`/`applyCloudPayload()`를 v10.0으로 확장해 `lifeGoals`(인생목적), `dfpState`, `gtdTagOptions`, `weeklyReviewConfig`, 대시보드·모바일 레이아웃 및 표시 설정까지 전부 Google Drive로 자동 동기화 | 통과 |',
        '| 5 | 카드 속성 모달 최상단 `⚡ 다음 행동` 정의 | 카드 속성 모달(`js/gtd-secondbrain.js`)에서 할일(T)일 때 1:1 다음 행동 정의 섹션을 최상단에 배치 | 통과 |',
        '| 6 | 4종 아카이브 템플릿 & 유사 프로젝트 절차 복제 | 아카이브에 **시장조사 · 보고서작성 · 회의준비 · 문제해결** 기본 템플릿 4종 자동 시드. 새 프로젝트 생성 시 템플릿/기존 프로젝트의 업무 흐름도만 복사(산출물 `R`·요구사항 제외)하고 맨 앞에 `[1] 요구사항 재정의 → [2] 이전과 차이점 식별` 자동 삽입 | 통과 |',
        '| 7 | 휴대폰 전용 모바일 화면 (사용자 배치 조절) | `js/mobile-view.js` 신설: 핵심3가지·오늘할일·수신함·프로젝트·구글캘린더·나만의위키·마크다운편집기·빠른메모 8종을 모바일 최적화 화면으로 제공하며 `⚙️ 배치`에서 순서·표시 여부 자유 조절 | 통과 |',
        '',
        '## 수정된 파일',
        '',
        '- `js/auth.js` — `LOCAL` persistence, 마지막 계정 저장/해제, 첫 동의 이후 무동의 재연결',
        '- `js/app.js` — 마지막 계정 잠금 생략 빠른 진입, 백그라운드 Drive 동기화, v10.0 전체 클라우드 페이로드(인생목적·설정 포함)',
        '- `js/store.js` — 2+ 하위 할일 프로젝트 자동 승격, 4종 아카이브 프로젝트 템플릿 시드, `cloneProjectWorkflowTemplate()`, v2.0 위키 이력',
        '- `js/para-dashboard.js` — 다음 행동 최우선 렌더링(핵심3/오늘할일/수신함), 프로젝트 종류/템플릿 불러오기 UI 연동',
        '- `js/personal-wiki.js` — 2D SVG 업무절차도 노드 다음 행동 최우선 + 결과 하단 소형 표시',
        '- `js/gtd-secondbrain.js` — 카드 속성 모달 최상단 1:1 다음 행동 정의 섹션',
        '- `js/mobile-view.js` — 휴대폰 전용 커스터마이징 가능 모바일 뷰 신규 모듈',
        '- `css/style.css`, `index.html` — 모바일 뷰·다음 행동 스타일 및 스크립트/캐시 버전 갱신'
      ].join('\n');
      const v20Doc = touchNode({
        id: genId(),
        type: 'doc',
        name: v20Name,
        icon: '🌟',
        wikiIcon: '🌟',
        tag: '#v2.0 #업데이트 #자동로그인 #다음행동 #템플릿 #모바일뷰',
        customTags: ['v2.0', '업데이트', '자동로그인', '다음행동', '템플릿', '모바일뷰'],
        cardRole: 'S',
        cardKind: 'note',
        wikiCoreSummary: '세컨드 브레인 v2.0: 잠금 생략·LOCAL 로그인 유지·Drive 전체 동기화(인생목적 포함), 다음 행동 최우선 1:1 표시, 하위 할일 2개+ 프로젝트 자동 승격, 4종 아카이브 템플릿 & 절차 복제, 커스텀 모바일 화면',
        summary: v20Content,
        link: ''
      });
      targetFolder2.children.unshift(v20Doc);
      addRelation({ sourceId: v20Doc.id, targetId: proj.id, type: 'project', label: '버전 이력' });
      persistFS();
    }

    // Seed v2.1 Changelog MD Document into Personal Wiki
    const v21Name = '세컨드브레인_v2.1_요구사항_및_수정사항.md';
    if (!allDocs2.some((d) => String(d.name || '').trim() === v21Name)) {
      const v21Content = [
        '# 세컨드 브레인 v2.1 요구사항 및 수정사항',
        '',
        '> 기준일: 2026-11-29 | 현재 버전: **v2.1**',
        '',
        ':::core',
        '세컨드 브레인 v2.1: Google Docs(📘) 및 Google Sheets(📗)를 Drive 동기화·URL 링크 모두에서 세컨드 브레인 내장 리더(HTML 문서 / CSV 테이블 + Google 원본 프리뷰 전환 + 본문/CSV 복사 + 검색/AI 컨텍스트 자동 캐시)로 바로 읽을 수 있도록 지원',
        ':::',
        '',
        '## v2.1 구현 및 검증 내역',
        '',
        '| 번호 | 요청 사항 | 구현 내용 | 검증 |',
        '|---|---|---|---|',
        '| 1 | Google Docs / Sheets Drive 스캔 및 내보내기 API 연동 | `js/drive-sync.js`의 `scanAppFolder()`에서 `application/vnd.google-apps.document`/`spreadsheet`/`presentation`을 포함하고, Drive Export API(`exportGoogleDocHtml`, `exportGoogleDocText`, `exportGoogleSheetCsv`) 및 URL 파서(`parseGoogleWorkspaceUrl`) 추가 | 통과 |',
        '| 2 | 세컨드 브레인 내장 Google Docs / Sheets 리더 뷰어 | `openDriveFileViewer()` 및 `renderDrivePreviewBox()`에 Google Docs(정제 HTML 문서 페이퍼) · Google Sheets(스크롤 CSV 표) 내장 리더, `🌐 Google 원본 보기` 전환, 본문/CSV 복사, `summary` 자동 캐시(검색·AI 컨텍스트 연동) 구현 | 통과 |',
        '| 3 | Google Docs / Sheets URL 링크 및 수신함 지원 | 카드 링크에 `docs.google.com/document/d/...` 또는 `spreadsheets/d/...` URL이 있으면 세컨드 브레인 창에서 바로 열며, 수신함 필터(`isInboxAllowedDoc`)에서도 Google Docs/Sheets 자동 허용 | 통과 |',
        '',
        '## 수정된 파일',
        '',
        '- `js/drive-sync.js` — Google Docs/Sheets 스캔 허용, Export API(`text/html`, `text/plain`, `text/csv`), URL 파서 추가',
        '- `js/app.js` — Google Docs/Sheets 인라인 미리보기, 내장 리더 창, URL 직접 열기, 본문 자동 캐시',
        '- `js/para-dashboard.js`, `js/mobile-view.js` — 수신함 허용 목록에 Google Docs/Sheets 추가',
        '- `css/style.css`, `js/store.js`, `index.html` — Google Docs/Sheets 리더 스타일, v2.1 위키 이력 시드 및 캐시 버전 갱신'
      ].join('\n');
      const v21Doc = touchNode({
        id: genId(),
        type: 'doc',
        name: v21Name,
        icon: '📘',
        wikiIcon: '📘',
        tag: '#v2.1 #업데이트 #GoogleDocs #GoogleSheets #드라이브',
        customTags: ['v2.1', '업데이트', 'GoogleDocs', 'GoogleSheets', '드라이브'],
        cardRole: 'S',
        cardKind: 'note',
        wikiCoreSummary: '세컨드 브레인 v2.1: Google Docs & Google Sheets 내장 리더(HTML 문서 / CSV 표 + Google 원본 프리뷰 + 검색/AI 컨텍스트 자동 캐시 + URL 직접 열기)',
        summary: v21Content,
        link: ''
      });
      targetFolder2.children.unshift(v21Doc);
      addRelation({ sourceId: v21Doc.id, targetId: proj.id, type: 'project', label: '버전 이력' });
      persistFS();
    }

    // Seed v2.2 Changelog MD Document into Personal Wiki
    const v22Name = '세컨드브레인_v2.2_요구사항_및_수정사항.md';
    if (!allDocs2.some((d) => String(d.name || '').trim() === v22Name)) {
      const v22Content = [
        '# 세컨드 브레인 v2.2 요구사항 및 수정사항',
        '',
        '> 기준일: 2026-11-30 | 현재 버전: **v2.2**',
        '',
        ':::core',
        '세컨드 브레인 v2.2: 상위·하위 할일 연결 취소(해제) 기능 추가, 하위 할일 2개+ 프로젝트 승격 시 원래 소속 프로젝트의 하위 프로젝트로 자동 종속 보장, 하위 할일 글자 크기 확대 및 다음 행동 제목보다 더 크게 강조, 계층 간트차트 대시보드 위젯(레벨 깊이 선택 · 당장 다음 행동 · 마일스톤 다이아몬드 도형) 추가',
        ':::',
        '',
        '## v2.2 구현 및 검증 내역',
        '',
        '| 번호 | 요청 사항 | 구현 내용 | 검증 |',
        '|---|---|---|---|',
        '| 1 | 상위·하위 할일 연결 취소 가능 | `Store.unlinkSubCard()` 추가, 카드 속성 모달 배너(`✕ 상위 해제`), 2D SVG 벡터(상위/하위 노드 `✕`), 대시보드 하위 카드 행(`⤴`) 어디서나 1클릭으로 상하 연결 취소 가능 | 통과 |',
        '| 2 | 프로젝트 승격 시 원래 프로젝트의 하위 프로젝트로 종속 | `promoteTaskToProjectIfNeeded()`에서 원래 소속 프로젝트가 있으면 `setProjectParent()`를 명시 호출해 하위 프로젝트 종속 및 인생목표 승계 보장 | 통과 |',
        '| 3 | 하위 할일 글자 크게 + 다음 행동이 할일 제목보다 크게 표시 | `.is-next-action-head`(0.96rem/800) 및 `.sb-subcard-title`(0.92rem/700)로 하위 할일과 다음 행동을 일반 할일과 동일한 큰 가독성으로 표시하고 결과 제목은 하단 소형 표시 | 통과 |',
        '| 4 | 계층 간트차트 대시보드 위젯 (레벨 선택 · 다음 행동 · 마일스톤 다이아몬드) | `🧩 위젯 · 배치 설정`에 `📊 간트차트 (계층·마일스톤·다음행동)` 위젯 추가: Lv.1/Lv.2/Lv.3/전체 레벨 필터, 상위→하위 트리 일정 바, 당장 다음 행동 컬럼, 마일스톤(`M`) 황금 다이아몬드 도형(`◆`) 지원 | 통과 |',
        '',
        '## 수정된 파일',
        '',
        '- `js/store.js` — `unlinkSubCard()` 추가, `promoteTaskToProjectIfNeeded()` 하위 프로젝트 종속 보장, v2.2 위키 이력 시드',
        '- `js/personal-wiki.js`, `js/gtd-secondbrain.js` — 2D 벡터 및 카드 속성 배너 상위/하위 연결 취소 버튼 추가',
        '- `js/para-dashboard.js` — 하위 할일 다음행동 우선·연결취소 버튼 + `gantt-widget` 계층 간트차트 위젯 구현',
        '- `css/style.css`, `index.html` — 다음행동/하위할일 확대 타이포, 간트차트·다이아몬드 마일스톤 스타일, 캐시 버전 갱신'
      ].join('\n');
      const v22Doc = touchNode({
        id: genId(),
        type: 'doc',
        name: v22Name,
        icon: '📊',
        wikiIcon: '📊',
        tag: '#v2.2 #업데이트 #간트차트 #마일스톤 #하위할일 #다음행동',
        customTags: ['v2.2', '업데이트', '간트차트', '마일스톤', '하위할일', '다음행동'],
        cardRole: 'S',
        cardKind: 'note',
        wikiCoreSummary: '세컨드 브레인 v2.2: 상위·하위 할일 연결 취소, 승격 시 하위 프로젝트 종속 보장, 하위 할일·다음행동 큰 글자 가독성, 계층 간트차트 위젯(레벨 선택·다음행동·마일스톤 다이아몬드)',
        summary: v22Content,
        link: ''
      });
      targetFolder2.children.unshift(v22Doc);
      addRelation({ sourceId: v22Doc.id, targetId: proj.id, type: 'project', label: '버전 이력' });
      persistFS();
    }

    // Seed v2.3 Changelog MD Document into Personal Wiki
    const v23Name = '세컨드브레인_v2.3_요구사항_및_수정사항.md';
    if (!allDocs2.some((d) => String(d.name || '').trim() === v23Name)) {
      const v23Content = [
        '# 세컨드 브레인 v2.3 요구사항 및 수정사항',
        '',
        '> 기준일: 2026-11-30 | 현재 버전: **v2.3**',
        '',
        ':::core',
        '세컨드 브레인 v2.3: 계층 간트차트 위젯을 3분할 리사이즈·독립 스크롤(계층항목 · 다음행동 · 기간 타임라인 + 기간 확대/축소 슬라이더)로 고도화하고, 특정 프로젝트 기준 필터링(선택 프로젝트의 하위 레벨까지 전개) 및 진행 중인 할일 단위 분할 막대·막대 내부 텍스트 라벨 표시 추가',
        ':::',
        '',
        '## v2.3 구현 및 검증 내역',
        '',
        '| 번호 | 요청 사항 | 구현 내용 | 검증 |',
        '|---|---|---|---|',
        '| 1 | 계층항목 · 다음행동 · 기간 독립 스크롤 및 폭 리사이즈 | 간트차트를 3개 독립 스크롤 패인 + 드래그 경계선(`.sb-gantt-resizer`, 폭 저장) + 기간 확대/축소 슬라이더(`#sb-gantt-zoom-range`)로 재구성 | 통과 |',
        '| 2 | 진행 중인 할일 단위 분할 막대 & 막대 내부 글자 표시 | 프로젝트 막대를 실제 진행 중인 할일 단위로 분할(`.sb-gantt-bar-seg`)하고 각 할일 막대 내부에 다음행동/할일 텍스트(`.sb-gantt-bar-lbl`)를 직접 표시(클릭 시 해당 할일 카드 바로 열기) | 통과 |',
        '| 3 | 특정 프로젝트 기준 필터링 + 레벨 깊이 조합 | 헤더에 프로젝트 선택 드롭다운(`#sb-gantt-proj-sel`)을 추가해 특정 프로젝트만 선택 시 해당 프로젝트를 기준으로 하위 레벨(Lv.1~Lv.3/전체)까지 전개 | 통과 |',
        '',
        '## 수정된 파일',
        '',
        '- `js/para-dashboard.js` — 3분할 리사이즈·스크롤 간트차트, 특정 프로젝트 기준 필터, 진행 할일 단위 분할 막대 및 내부 라벨 렌더링',
        '- `css/style.css` — 3분할 간트 패인, 드래그 리사이저, 분할 막대 및 막대 내부 라벨 스타일',
        '- `js/store.js`, `index.html` — v2.3 나무위키 이력 시드 등록 및 캐시 버전 갱신'
      ].join('\n');
      const v23Doc = touchNode({
        id: genId(),
        type: 'doc',
        name: v23Name,
        icon: '📅',
        wikiIcon: '📅',
        tag: '#v2.3 #업데이트 #간트차트 #리사이즈 #프로젝트필터',
        customTags: ['v2.3', '업데이트', '간트차트', '리사이즈', '프로젝트필터'],
        cardRole: 'S',
        cardKind: 'note',
        wikiCoreSummary: '세컨드 브레인 v2.3: 3분할 리사이즈·스크롤 간트차트(계층항목·다음행동·기간), 특정 프로젝트 기준 필터링, 진행 할일 단위 분할 막대 내부 글자 표시',
        summary: v23Content,
        link: ''
      });
      targetFolder2.children.unshift(v23Doc);
      addRelation({ sourceId: v23Doc.id, targetId: proj.id, type: 'project', label: '버전 이력' });
      persistFS();
    }

    // Seed v2.4 Changelog MD Document into Personal Wiki
    const v24Name = '세컨드브레인_v2.4_요구사항_및_수정사항.md';
    if (!allDocs2.some((d) => String(d.name || '').trim() === v24Name)) {
      const v24Content = [
        '# 세컨드 브레인 v2.4 요구사항 및 수정사항',
        '',
        '> 기준일: 2026-11-30 | 현재 버전: **v2.4**',
        '',
        ':::core',
        '세컨드 브레인 v2.4: Google Calendar API v3 양방향 연동(내 일정·할일 → 구글 캘린더 보내기 + 구글 캘린더 일정 → 세컨드 브레인 받아오기) 구현 및 전체 캘린더·대시보드 캘린더 위젯에 🔄 구글 동기화 버튼 추가',
        ':::',
        '',
        '## v2.4 구현 및 검증 내역',
        '',
        '| 번호 | 요청 사항 | 구현 내용 | 검증 |',
        '|---|---|---|---|',
        '| 1 | Google OAuth 캘린더 권한(`calendar.events`) 통합 | `js/auth.js`에 `https://www.googleapis.com/auth/calendar.events` 스코프를 추가해 Google 로그인 시 Drive와 Calendar 권한을 함께 획득(기존 토큰 권한 부족 시 자동 재동의) | 통과 |',
        '| 2 | Google Calendar 양방향 동기화 (보내기 + 받아오기) | `js/google-calendar.js`에 `syncTwoWayGoogleCalendar()` 구현: 구글 캘린더 일정을 세컨드 브레인 `#일정 #GoogleCalendar` 카드로 가져오고(`googleEventId` 매칭으로 중복 방지), 세컨드 브레인 할일·일정(다음행동·목적 설명 포함)을 구글 캘린더에 생성/수정 반영 | 통과 |',
        '| 3 | 전체 캘린더 & 대시보드 위젯 동기화 버튼 | 전체 캘린더 상단(`🔄 구글 동기화`) 및 대시보드 캘린더 위젯(`🔄 동기화`)에서 1클릭 양방향 동기화 실행 지원 | 통과 |',
        '',
        '## 수정된 파일',
        '',
        '- `js/auth.js` — `CALENDAR_SCOPE` (`calendar.events`) 스코프 추가',
        '- `js/google-calendar.js` — Google Calendar API v3 양방향 Pull/Push 동기화 엔진 및 UI 버튼 추가',
        '- `js/store.js`, `index.html` — v2.4 나무위키 이력 시드 등록 및 캐시 버전 갱신'
      ].join('\n');
      const v24Doc = touchNode({
        id: genId(),
        type: 'doc',
        name: v24Name,
        icon: '📆',
        wikiIcon: '📆',
        tag: '#v2.4 #업데이트 #구글캘린더 #양방향동기화 #일정',
        customTags: ['v2.4', '업데이트', '구글캘린더', '양방향동기화', '일정'],
        cardRole: 'S',
        cardKind: 'note',
        wikiCoreSummary: '세컨드 브레인 v2.4: Google Calendar API v3 양방향 연동(내 일정 보내기 + 구글 캘린더 일정 받아오기, 중복 방지 및 다음행동 설명 포함)',
        summary: v24Content,
        link: ''
      });
      targetFolder2.children.unshift(v24Doc);
      addRelation({ sourceId: v24Doc.id, targetId: proj.id, type: 'project', label: '버전 이력' });
      persistFS();
    }

    // Seed v2.5 Changelog MD Document into Personal Wiki
    const v25Name = '세컨드브레인_v2.5_요구사항_및_수정사항.md';
    if (!allDocs2.some((d) => String(d.name || '').trim() === v25Name)) {
      const v25Content = [
        '# 세컨드 브레인 v2.5 요구사항 및 수정사항',
        '',
        '> 기준일: 2026-11-30 | 현재 버전: **v2.5**',
        '',
        ':::core',
        '세컨드 브레인 v2.5: 프로젝트 대시보드 위젯의 8개 개수 제한을 제거하고 전체 목록을 스크롤로 탐색할 수 있도록 개선, 상위·하위 프로젝트 계층을 개별(▾/▸) 및 전체 접기/펼치기 지원',
        ':::',
        '',
        '## v2.5 구현 및 검증 내역',
        '',
        '| 번호 | 요청 사항 | 구현 내용 | 검증 |',
        '|---|---|---|---|',
        '| 1 | 프로젝트 위젯 보기 개수 제한 해제 및 스크롤 탐색 | `homeProjList.slice(0, 8)` 제한을 제거하고 `.sb-proj-scroll-body` 스크롤 영역을 적용해 등록된 모든 프로젝트를 쭉 내려서 확인 가능 | 통과 |',
        '| 2 | 상위·하위 프로젝트 계층 접기/펼치기 | 하위 프로젝트를 가진 상위 프로젝트에 `▾/▸` 접기·펼치기 버튼과 접힌 하위 개수(`+N`) 배지, 헤더 `전체 접기/펼치기` 버튼 추가(접힘 상태 `localStorage` 자동 저장) | 통과 |',
        '',
        '## 수정된 파일',
        '',
        '- `js/para-dashboard.js` — 프로젝트 위젯 8개 제한 제거, `collapsedProjIds` 계층 접기/펼치기 및 전체 접기/펼치기 구현',
        '- `css/style.css` — `.sb-proj-scroll-body`, `.sb-proj-fold-btn`, `.sb-proj-folded-cnt` 스타일 추가',
        '- `js/store.js`, `index.html` — v2.5 나무위키 이력 시드 등록 및 캐시 버전 갱신'
      ].join('\n');
      const v25Doc = touchNode({
        id: genId(),
        type: 'doc',
        name: v25Name,
        icon: '🚀',
        wikiIcon: '🚀',
        tag: '#v2.5 #업데이트 #프로젝트위젯 #계층접기 #스크롤',
        customTags: ['v2.5', '업데이트', '프로젝트위젯', '계층접기', '스크롤'],
        cardRole: 'S',
        cardKind: 'note',
        wikiCoreSummary: '세컨드 브레인 v2.5: 프로젝트 위젯 개수 제한 해제(전체 스크롤 탐색) 및 상위·하위 프로젝트 계층 접기/펼치기 지원',
        summary: v25Content,
        link: ''
      });
      targetFolder2.children.unshift(v25Doc);
      addRelation({ sourceId: v25Doc.id, targetId: proj.id, type: 'project', label: '버전 이력' });
      persistFS();
    }

    // Seed v2.6 Changelog MD Document into Personal Wiki
    const v26Name = '세컨드브레인_v2.6_요구사항_및_수정사항.md';
    if (!allDocs2.some((d) => String(d.name || '').trim() === v26Name)) {
      const v26Content = [
        '# 세컨드 브레인 v2.6 요구사항 및 수정사항',
        '',
        '> 기준일: 2026-11-30 | 현재 버전: **v2.6**',
        '',
        ':::core',
        '세컨드 브레인 v2.6: 프로젝트 상세 워크스페이스에 🔀 업무 프로세스 탭 추가 — 프로젝트 단위 2D SVG 벡터(▲ 상위 프로젝트 · ◀ 이전 프로젝트 → ★ 현재 프로젝트 → ▶ 다음 프로젝트 · ▼ 내부 할일 절차 체인)와 프로젝트 목적 서술·즉시 절차 단계 추가 구현',
        ':::',
        '',
        '## v2.6 구현 및 검증 내역',
        '',
        '| 번호 | 요청 사항 | 구현 내용 | 검증 |',
        '|---|---|---|---|',
        '| 1 | 프로젝트 전용 `🔀 업무 프로세스` 탭 신설 | `js/project-workspace.js`에 프로젝트 업무 목적 서술(`processPurpose`), 2D SVG 벡터(상위·이전·현재·다음 프로젝트 양방향 연결 + 내부 할일 절차 `[1]→[2]→[3]`), 전체 절차 흐름도 스트립 및 새 절차 단계 즉시 추가 폼 구현 | 통과 |',
        '',
        '## 수정된 파일',
        '',
        '- `js/project-workspace.js` — `renderProjectProcessTab()` 2D 프로젝트 업무 프로세스 탭 구현',
        '- `js/store.js`, `index.html` — v2.6 나무위키 이력 시드 등록 및 캐시 버전 갱신'
      ].join('\n');
      const v26Doc = touchNode({
        id: genId(),
        type: 'doc',
        name: v26Name,
        icon: '🔀',
        wikiIcon: '🔀',
        tag: '#v2.6 #업데이트 #프로젝트 #업무프로세스 #2D벡터',
        customTags: ['v2.6', '업데이트', '프로젝트', '업무프로세스', '2D벡터'],
        cardRole: 'S',
        cardKind: 'note',
        wikiCoreSummary: '세컨드 브레인 v2.6: 프로젝트 상세에 🔀 업무 프로세스 탭 추가(상위/이전·다음 프로젝트 2D SVG 벡터 연결 + 내부 절차 체인 관리)',
        summary: v26Content,
        link: ''
      });
      targetFolder2.children.unshift(v26Doc);
      addRelation({ sourceId: v26Doc.id, targetId: proj.id, type: 'project', label: '버전 이력' });
      persistFS();
    }

    // Seed v2.7 Changelog MD Document into Personal Wiki
    const v27Name = '세컨드브레인_v2.7_요구사항_및_수정사항.md';
    if (!allDocs2.some((d) => String(d.name || '').trim() === v27Name)) {
      const v27Content = [
        '# 세컨드 브레인 v2.7 요구사항 및 수정사항',
        '',
        '> 기준일: 2026-11-30 | 현재 버전: **v2.7**',
        '',
        ':::core',
        '세컨드 브레인 v2.7: 모바일 화면 전면 업그레이드 — 내장 마크다운 파일 읽기/편집(로컬 .md 열기 포함) & 내장 위키 뷰어, 빠른 메모 확장 + 3단 저장(수신함/오늘할일/자료), 카드·프로젝트 속성 모달 연동, PC와 동기화되는 전체 보기 속성(⚙️ 속성), 모바일 간트차트 추가',
        ':::',
        '',
        '## v2.7 구현 및 검증 내역',
        '',
        '| 번호 | 요청 사항 | 구현 내용 | 검증 |',
        '|---|---|---|---|',
        '| 1 | 모바일 마크다운 파일 읽기/편집 + 로컬 `.md` 열기 | `js/mobile-view.js`에 모바일 내장 마크다운 리더/편집기 오버레이(`.sbm-reader-overlay`), 전체 `.md` 검색, 스마트폰 로컬 `.md` 파일 불러오기 및 세컨드 브레인 저장 기능 구현 | 통과 |',
        '| 2 | 모바일 나만의 위키 읽기/편집 | 모바일 화면 위키 검색 및 내장 위키 뷰어 구현(`[[위키링크]]` 탐색 + 뒤로가기 히스토리 + 모바일 편집 저장) | 통과 |',
        '| 3 | 빠른 메모창 확대 + 3가지 저장 버튼 | 빠른 메모 입력창 높이 확대(`min-height: 145px`) 및 `📥 수신함 저장` / `📌 오늘할일 저장` / `📚 자료로 저장` 3개 버튼 제공 | 통과 |',
        '| 4 | 카드·프로젝트 속성 모달 & 전체 보기 속성 | `BrainParaDashboard.openCardProps` / `openProjectModal`을 모바일에 노출해 카드·프로젝트 탭 시 속성 모달 표시, 핵심3가지·오늘할일·수신함·프로젝트마다 `⚙️ 속성` 패널(PC `localStorage` 키와 실시간 동기화) 추가 | 통과 |',
        '| 5 | 모바일 간트차트 | `📊 간트차트` 모듈 추가(특정 프로젝트/레벨 필터, 좌우 스크롤 타임라인, 고정 항목/다음행동 열, 다이아몬드 마일스톤, 탭 시 속성 열기) 및 가로 스크롤 하단 내비게이션 적용 | 통과 |',
        '',
        '## 수정된 파일',
        '',
        '- `js/mobile-view.js` — 내장 MD/위키 리더, 빠른 메모 3단 저장, 보기 속성 패널, 모바일 간트차트, 카드/프로젝트 속성 연동',
        '- `js/para-dashboard.js` — `openCardProps`/`openProjectModal`/`openProjectDetail` 전역 노출 및 모바일 자동 갱신 연동',
        '- `css/style.css` — 모바일 오버레이, 간트차트, 3단 빠른 메모, 모바일 모달 반응형 스타일 추가',
        '- `js/store.js`, `index.html` — v2.7 나무위키 이력 시드 등록 및 캐시 버전 갱신'
      ].join('\n');
      const v27Doc = touchNode({
        id: genId(),
        type: 'doc',
        name: v27Name,
        icon: '📱',
        wikiIcon: '📱',
        tag: '#v2.7 #업데이트 #모바일 #마크다운 #위키 #간트차트',
        customTags: ['v2.7', '업데이트', '모바일', '마크다운', '위키', '간트차트'],
        cardRole: 'S',
        cardKind: 'note',
        wikiCoreSummary: '세컨드 브레인 v2.7: 모바일 내장 MD/위키 리더, 큰 빠른 메모(수신함/오늘할일/자료 3단 저장), 카드·프로젝트 속성 모달, 전체 보기 속성, 모바일 간트차트',
        summary: v27Content,
        link: ''
      });
      targetFolder2.children.unshift(v27Doc);
      addRelation({ sourceId: v27Doc.id, targetId: proj.id, type: 'project', label: '버전 이력' });
      persistFS();
    }

    // Seed v2.8 Changelog MD Document into Personal Wiki
    const v28Name = '세컨드브레인_v2.8_요구사항_및_수정사항.md';
    if (!allDocs2.some((d) => String(d.name || '').trim() === v28Name)) {
      const v28Content = [
        '# 세컨드 브레인 v2.8 요구사항 및 수정사항',
        '',
        '> 기준일: 2026-11-30 | 현재 버전: **v2.8**',
        '',
        ':::core',
        '세컨드 브레인 v2.8: 모바일 Google 로그인 팝업 탭 종료/취소 원인 해결(모바일 자동 signInWithRedirect + getRedirectResult + 인앱 브라우저 안내), 모바일 화면 상단 직접 로그인/계정 버튼 및 배너 추가, PC 화면 상단·사이드바·Alt+M 모바일 전환 버튼 강화',
        ':::',
        '',
        '## v2.8 구현 및 검증 내역',
        '',
        '| 번호 | 요청 사항 | 구현 내용 | 검증 |',
        '|---|---|---|---|',
        '| 1 | 모바일 로그인 탭 종료/취소 원인 해결 | 모바일 브라우저에서 `signInWithPopup` 대신 현재 탭에서 안전하게 이동·복귀하는 `signInWithRedirect` + `getRedirectResult()`(Drive/Calendar OAuth 토큰 자동 저장 포함)로 전환하고, 카카오톡·네이버 등 인앱 브라우저 차단 시 외부 브라우저 안내 표시 | 통과 |',
        '| 2 | 모바일 화면에서 바로 로그인 | 모바일 상단 바에 `🔐 로그인` / `🟢 계정` 버튼과 미로그인·재연결 배너를 추가하고 `#auth-modal`이 모바일 화면 최상단(`z-index: 26000`)에 반응형으로 열리도록 연동 | 통과 |',
        '| 3 | PC → 모바일 전환 접근성 개선 | PC 상단 바 `📱 모바일 화면` 버튼 강조, 좌측 사이드바 하단에 `📱 모바일 화면으로 전환` 전용 버튼 추가 및 단축키 `Alt+M` 지원 | 통과 |',
        '',
        '## 수정된 파일',
        '',
        '- `js/auth.js` — `isMobileBrowser()`, `isInAppBrowser()`, `signInWithRedirect` + `getRedirectResult()` 토큰 복구 구현',
        '- `js/app.js` — `window.BrainAppAuth` 노출 및 인증 상태 변경 시 모바일 화면 자동 갱신',
        '- `js/mobile-view.js`, `index.html`, `css/style.css` — 모바일 로그인 UI/배너, PC 사이드바 모바일 전환 버튼, `Alt+M` 단축키 및 반응형 모달 스타일',
        '- `js/store.js` — v2.8 나무위키 이력 시드 등록'
      ].join('\n');
      const v28Doc = touchNode({
        id: genId(),
        type: 'doc',
        name: v28Name,
        icon: '🔐',
        wikiIcon: '🔐',
        tag: '#v2.8 #업데이트 #모바일로그인 #Redirect #OAuth',
        customTags: ['v2.8', '업데이트', '모바일로그인', 'Redirect', 'OAuth'],
        cardRole: 'S',
        cardKind: 'note',
        wikiCoreSummary: '세컨드 브레인 v2.8: 모바일 Google 로그인 Redirect 전환(팝업 종료 해결), 모바일 직접 로그인 UI, PC→모바일 원클릭/Alt+M 전환',
        summary: v28Content,
        link: ''
      });
      targetFolder2.children.unshift(v28Doc);
      addRelation({ sourceId: v28Doc.id, targetId: proj.id, type: 'project', label: '버전 이력' });
      persistFS();
    }

    // Seed v2.9 Changelog MD Document into Personal Wiki
    const v29Name = '세컨드브레인_v2.9_요구사항_및_수정사항.md';
    if (!allDocs2.some((d) => String(d.name || '').trim() === v29Name)) {
      const v29Content = [
        '# 세컨드 브레인 v2.9 요구사항 및 수정사항',
        '',
        '> 기준일: 2026-11-30 | 현재 버전: **v2.9**',
        '',
        ':::core',
        '세컨드 브레인 v2.9: Google Calendar 양방향 동기화 정교화 — 구글 캘린더에서 삭제된 #구글캘린더 항목만 로컬에서 자동 삭제, 로컬 일정 → 구글 캘린더 전송 누락/오류 원인(조용한 catch, 시간 역전 400, 403 재인증 미트리거, 카드 역할 필터) 완전 수정',
        ':::',
        '',
        '## v2.9 구현 및 검증 내역',
        '',
        '| 번호 | 요청 사항 | 구현 내용 | 검증 |',
        '|---|---|---|---|',
        '| 1 | 구글 캘린더에서 삭제된 `#구글캘린더` 일정 자동 정리 | 가져온 일정에 `#구글캘린더` 태그 및 `sourceGoogleCalendar: true` 부여, 동기화 시 구글 캘린더 목록(`remoteIdSet`)에 존재하지 않는 `#구글캘린더`/`#GoogleCalendar` 항목만 로컬에서 자동 삭제(일반 세컨드 브레인 할일은 보호) | 통과 |',
        '| 2 | 내 일정 → 구글 캘린더 전송 누락 원인 해결 | 전송 중 `401/403` 권한 오류를 삼키던 `catch (_) {}` 제거해 자동 재동의 트리거, 같은 날 `endTime <= startTime` 400 오류 자동 보정(+60분), 날짜가 있는 모든 미완료 카드 전송(범위 `-30일 ~ +180일`, 최대 120건), 원격 삭제(404/410) 시 자동 재생성 및 실패 사유 토스트 표시 | 통과 |',
        '',
        '## 수정된 파일',
        '',
        '- `js/google-calendar.js` — `isGoogleCalendarImportedDoc`, `removeDocFromFileSystem`, 양방향 PUSH 오류 처리·시간 보정·`#구글캘린더` 삭제 동기화',
        '- `js/store.js`, `index.html` — v2.9 나무위키 이력 시드 등록 및 캐시 버전 갱신'
      ].join('\n');
      const v29Doc = touchNode({
        id: genId(),
        type: 'doc',
        name: v29Name,
        icon: '📅',
        wikiIcon: '📅',
        tag: '#v2.9 #업데이트 #구글캘린더 #양방향동기화',
        customTags: ['v2.9', '업데이트', '구글캘린더', '양방향동기화'],
        cardRole: 'S',
        cardKind: 'note',
        wikiCoreSummary: '세컨드 브레인 v2.9: 구글 캘린더 삭제 동기화(#구글캘린더 전용) 및 내 일정 → 구글 캘린더 전송 버그 수정',
        summary: v29Content,
        link: ''
      });
      targetFolder2.children.unshift(v29Doc);
      addRelation({ sourceId: v29Doc.id, targetId: proj.id, type: 'project', label: '버전 이력' });
      persistFS();
    }

    // Seed v2.10 Changelog MD Document into Personal Wiki
    const v210Name = '세컨드브레인_v2.10_요구사항_및_수정사항.md';
    if (!allDocs2.some((d) => String(d.name || '').trim() === v210Name)) {
      const v210Content = [
        '# 세컨드 브레인 v2.10 요구사항 및 수정사항',
        '',
        '> 기준일: 2026-11-30 | 현재 버전: **v2.10**',
        '',
        ':::core',
        '세컨드 브레인 v2.10: 모바일 다크/라이트 화면 전환, 간트차트 프로젝트·할일·다음행동 동시 표시, 나만의 위키 자료별 분류 기본 첫 화면(미분류 분리) 및 문서 복귀 시 스크롤 위치 복원, 모바일 실시간 프리뷰 분할 MD 편집기 구현',
        ':::',
        '',
        '## v2.10 구현 및 검증 내역',
        '',
        '| 번호 | 요청 사항 | 구현 내용 | 검증 |',
        '|---|---|---|---|',
        '| 1 | 모바일 다크/화이트 테마 전환 | 모바일 상단 바에 `🌙`/`☀️` 토글 버튼 추가, `BrainStore.getTheme/setTheme`과 PC 테마 메뉴 실시간 동기화 | 통과 |',
        '| 2 | 간트차트 프로젝트·할일·다음행동 표시 | 모바일 간트차트 고정 열을 `198px`로 확장해 프로젝트(`🚀` + 할일 수 + `▶ 다음행동`), 할일(`▶ 다음행동` 강조 + `🎯 할일(결과)`), 프로젝트 미배정 단독 일정 할일까지 함께 표시 | 통과 |',
        '| 3 | 나만의 위키 자료별 분류 기본 첫 화면 | PC(`js/personal-wiki.js`)와 모바일(`js/mobile-view.js`) 모두 기본 탭을 `📚 자료별 분류`로 설정하고 `📂 미분류`를 별도 탭으로 분리(사이드바 미분류 기본 접힘) | 통과 |',
        '| 4 | 위키 문서 보기 후 원래 스크롤 위치 복원 | PC 위키 홈(`.dg-center`) 및 모바일 위키(`.sbm-main` + `.sbm-scroll-list`) 스크롤 위치를 저장했다가 문서 닫기/홈 복귀 시 즉시 복원 | 통과 |',
        '| 5 | 모바일 PC형 실시간 프리뷰 MD 편집기 | 모바일 리더에 `📖 보기` / `🌓 프리뷰` / `✏️ 편집` 3모드와 서식 툴바(`H1`, `H2`, `B`, `체크`, `목록`, `표`, `[[위키]]`)를 추가해 입력 즉시 상단 프리뷰가 실시간 렌더링되도록 구현 | 통과 |',
        '',
        '## 수정된 파일',
        '',
        '- `js/personal-wiki.js` — `homeCatFilter = "resources"` 기본값, 미분류 분리, 홈/사이드바 스크롤 위치 복원',
        '- `js/mobile-view.js` — 다크/라이트 토글, 간트차트 확장, 위키 자료/미분류 탭, 스크롤 복원, 실시간 프리뷰 분할 MD 편집기',
        '- `css/style.css`, `js/store.js`, `index.html` — v2.10 스타일, 나무위키 이력 시드 및 캐시 버전 갱신'
      ].join('\n');
      const v210Doc = touchNode({
        id: genId(),
        type: 'doc',
        name: v210Name,
        icon: '✨',
        wikiIcon: '✨',
        tag: '#v2.10 #업데이트 #다크모드 #위키분류 #프리뷰편집 #간트차트',
        customTags: ['v2.10', '업데이트', '다크모드', '위키분류', '프리뷰편집', '간트차트'],
        cardRole: 'S',
        cardKind: 'note',
        wikiCoreSummary: '세컨드 브레인 v2.10: 모바일 다크/라이트 토글, 간트차트 프로젝트·할일·다음행동 표시, 위키 자료별 기본 첫 화면 + 스크롤 복원, 모바일 실시간 프리뷰 MD 편집기',
        summary: v210Content,
        link: ''
      });
      targetFolder2.children.unshift(v210Doc);
      addRelation({ sourceId: v210Doc.id, targetId: proj.id, type: 'project', label: '버전 이력' });
      persistFS();
    }

    // Seed v2.11 Changelog MD Document into Personal Wiki
    const v211Name = '세컨드브레인_v2.11_요구사항_및_수정사항.md';
    if (!allDocs2.some((d) => String(d.name || '').trim() === v211Name)) {
      const v211Content = [
        '# 세컨드 브레인 v2.11 요구사항 및 수정사항',
        '',
        '> 기준일: 2026-11-30 | 현재 버전: **v2.11**',
        '',
        ':::core',
        '세컨드 브레인 v2.11: 모바일 Google 로그인 실패 근본 원인 수정 — Firebase App 이름을 매번 바뀌는 Date.now()에서 고정값(sb-auth-main)으로 변경해 LOCAL 세션·Redirect 복귀 상태 유실 해결, 사용자 탭 제스처 유지 팝업 우선 + 팝업 차단 시 자동 Redirect 폴백 적용',
        ':::',
        '',
        '## v2.11 구현 및 검증 내역',
        '',
        '| 번호 | 요청 사항 | 구현 내용 | 검증 |',
        '|---|---|---|---|',
        '| 1 | Firebase App 이름 고정 (`sb-auth-main`) | 기존 `sb-auth-${Date.now()}`로 인해 새로고침/리다이렉트 복귀 시 `getRedirectResult()`와 `LOCAL` 세션 키가 매칭되지 않던 치명적 버그 수정 | 통과 |',
        '| 2 | 모바일 제스처 유지 팝업 우선 + Redirect 폴백 | 이미 초기화된 경우 불필요한 `await init()`을 생략해 모바일 브라우저 탭 제스처 안에서 `signInWithPopup` 실행(Safari ITP / Chrome 3rd-party 쿠키 차단 우회), 팝업 차단 시에만 `signInWithRedirect`로 자동 전환 | 통과 |',
        '',
        '## 수정된 파일',
        '',
        '- `js/auth.js` — 고정 `FIXED_APP_NAME = "sb-auth-main"` 및 모바일 제스처 보존 로그인 흐름',
        '- `js/store.js`, `index.html` — v2.11 나무위키 이력 시드 등록 및 캐시 버전 갱신'
      ].join('\n');
      const v211Doc = touchNode({
        id: genId(),
        type: 'doc',
        name: v211Name,
        icon: '🔑',
        wikiIcon: '🔑',
        tag: '#v2.11 #업데이트 #모바일로그인 #Firebase #버그수정',
        customTags: ['v2.11', '업데이트', '모바일로그인', 'Firebase', '버그수정'],
        cardRole: 'S',
        cardKind: 'note',
        wikiCoreSummary: '세컨드 브레인 v2.11: Firebase App 이름 고정(sb-auth-main) + 모바일 탭 제스처 보존 로그인으로 모바일 로그인 유실 근본 수정',
        summary: v211Content,
        link: ''
      });
      targetFolder2.children.unshift(v211Doc);
      addRelation({ sourceId: v211Doc.id, targetId: proj.id, type: 'project', label: '버전 이력' });
      persistFS();
    }

    // Seed v2.12 Changelog MD Document into Personal Wiki
    const v212Name = '세컨드브레인_v2.12_요구사항_및_수정사항.md';
    if (!allDocs2.some((d) => String(d.name || '').trim() === v212Name)) {
      const v212Content = [
        '# 세컨드 브레인 v2.12 요구사항 및 수정사항',
        '',
        '> 기준일: 2026-11-30 | 현재 버전: **v2.12**',
        '',
        ':::core',
        '세컨드 브레인 v2.12: iPhone 14 Pro(393×852) 전용 화면 최적화 — Dynamic Island·홈 인디케이터 safe-area 적용, iOS Safari 100dvh·입력창 자동 확대 방지(16px), 반투명 글래스 상·하단 바, Apple HIG 44pt 터치 영역 및 홈 화면 추가(PWA) 메타 적용',
        ':::',
        '',
        '## v2.12 구현 및 검증 내역',
        '',
        '| 번호 | 요청 사항 | 구현 내용 | 검증 |',
        '|---|---|---|---|',
        '| 1 | iOS Safe Area & 홈 화면 앱 메타 | `index.html`에 `viewport-fit=cover`, `apple-mobile-web-app-capable`, `black-translucent`, 라이트/다크 `theme-color` 추가 | 통과 |',
        '| 2 | iPhone 14 Pro 레이아웃·터치 최적화 | `css/style.css`에 `100dvh`, `env(safe-area-inset-top/bottom)` 상·하단 글래스 바, 입력창 `16px`(Safari 자동 줌 방지), `44pt` 터치 버튼/체크박스, `393px` 맞춤 1줄 헤더·단일 열 모달·간트차트 열 너비 최적화 | 통과 |',
        '',
        '## 수정된 파일',
        '',
        '- `index.html` — iOS 뷰포트(`viewport-fit=cover`) 및 Apple 웹앱 메타 태그 추가',
        '- `css/style.css` — iPhone 14 Pro 안전영역, 글래스모피즘 바, 16px 입력창, 393px 반응형 규칙 추가',
        '- `js/store.js` — v2.12 나무위키 이력 시드 등록'
      ].join('\n');
      const v212Doc = touchNode({
        id: genId(),
        type: 'doc',
        name: v212Name,
        icon: '📱',
        wikiIcon: '📱',
        tag: '#v2.12 #업데이트 #아이폰14Pro #iOS최적화 #PWA',
        customTags: ['v2.12', '업데이트', '아이폰14Pro', 'iOS최적화', 'PWA'],
        cardRole: 'S',
        cardKind: 'note',
        wikiCoreSummary: '세컨드 브레인 v2.12: iPhone 14 Pro(393×852) Dynamic Island/홈 인디케이터 안전영역, Safari 자동줌 방지, 글래스 바 최적화',
        summary: v212Content,
        link: ''
      });
      targetFolder2.children.unshift(v212Doc);
      addRelation({ sourceId: v212Doc.id, targetId: proj.id, type: 'project', label: '버전 이력' });
      persistFS();
    }

    // Seed v3.0 Changelog MD Document into Personal Wiki
    const v30Name = '세컨드브레인_v3.0_요구사항_및_수정사항.md';
    if (!allDocs2.some((d) => String(d.name || '').trim() === v30Name)) {
      const v30Content = [
        '# 세컨드 브레인 v3.0 요구사항 및 수정사항',
        '',
        '> 기준일: 2026-11-30 | 현재 버전: **v3.0**',
        '',
        ':::core',
        '세컨드 브레인 v3.0 대규모 18종 업그레이드: 하위 프로젝트 할일 상위 승계 버그 수정, 간트차트 기간(1/3/6/9개월·1년), Google Drive HTML/PDF 내부 뷰어, 2D 업무절차도/프로세스(숨김 해제·완료 우측밀기·동급 생성·병렬/직렬·상위/동위 취소·Lv.1 드래그 독립), 엑셀 행/열 다중선택+D삭제, MD 체크박스 및 말머리 소실 버그 수정, 업데이트 노트 세컨드브레인 영역 자동분류, 카드 복수선택·우클릭 지정·접이식 매칭, 자율 AI 브레인 매니저 구축',
        ':::',
        '',
        '## v3.0 구현 및 검증 내역 (18개 항목)',
        '',
        '| 번호 | 요청 사항 | 구현 내용 | 검증 |',
        '|---|---|---|---|',
        '| 1 | 상위 프로젝트 → 하위 프로젝트 할일 승계 | `js/store.js` `getRelationsForNode`에서 프로젝트 조회 시 모든 하위 프로젝트의 연결 할일·문서를 재귀 승계 | 통과 |',
        '| 2 | 간트차트 기간 조정 (1/3/6/9개월, 1년) | PC(`js/para-dashboard.js`)와 모바일(`js/mobile-view.js`) 간트차트에 기간 드롭다운 및 동적 눈금 적용 | 통과 |',
        '| 3 | Google Drive HTML/PDF 내부 뷰어 | `js/app.js` `openDriveFileViewer`에서 `.html` 직접 다운로드 후 내장 HTML 뷰어 실행, `.pdf` MIME 강제 보정(`application/pdf`)으로 내부 렌더링 | 통과 |',
        '| 4~9 | 2D 업무절차도 · 프로젝트 업무프로세스 | 숨겨진 하위 전체 관리/해제, 상위+하위 중복 제거, 완료 항목 우측 밀고 미완료 좌측 당김, 다음단계(동급) 즉시 생성, 직렬(`→`)/병렬(`║`) 전환, 상위·이전·다음 프로젝트 지정 취소 | 통과 |',
        '| 10 | 프로젝트 드래그앤드랍 Lv.1 독립 | 하위 프로젝트 드래그 시 상단 `⬆️ Lv.1 독립` 드롭존 표시 및 분리 지원 | 통과 |',
        '| 11 | 엑셀 행/열 다중 선택 + 우클릭/`D`키 삭제 | `js/spreadsheet-ui.js` Ctrl/Shift/드래그 다중 선택 및 우클릭 메뉴·`D`키 일괄 삭제 | 통과 |',
        '| 12~13 | MD 체크박스 + 말머리 소실 버그 수정 | `js/zed-markdown-editor.js` 인터랙티브 체크박스(`[] ` 및 툴바) 추가, `<div>` 내부 `<ul>/<ol>` 재귀 직렬화로 저장 후 말머리 사라짐 버그 수정 | 통과 |',
        '| 14 | 업데이트 노트 `세컨드브레인` 영역 자동 분류 | `js/store.js`에서 `세컨드브레인` 영역 자동 생성 및 모든 `세컨드브레인_v*` 노트 자동 연결 | 통과 |',
        '| 15~16 | 카드 복수 선택 일괄 지정 & 우클릭 메뉴 | `Ctrl+클릭` 다중 선택 하단 일괄 지정 바 + 카드 우클릭 즉시 지정(할일→프로젝트/영역, 소스→프로젝트/영역/자료) | 통과 |',
        '| 17 | 카드 속성 참조자료·산출물 기본 설명서 접힘 | `📖 기본(설명서)` 기본 탭으로 속성창 높이 대폭 축소, 탭 클릭 시 목록 전개 | 통과 |',
        '| 18 | 자율 AI 브레인 매니저 (`🤖 AI 매니저`) | `js/brain-manager-ai.js` 토큰 효율형 압축 DB 인덱스 + JSON 액션 스키마(프로젝트 자동 판단/신규 생성 + 할일·다음행동 DB 반영, 오프라인 폴백 포함) | 통과 |'
      ].join('\n');
      const v30Doc = touchNode({
        id: genId(),
        type: 'doc',
        name: v30Name,
        icon: '🚀',
        wikiIcon: '🚀',
        tag: '#v3.0 #업데이트 #AI매니저 #업무프로세스 #간트차트 #엑셀 #마크다운',
        customTags: ['v3.0', '업데이트', 'AI매니저', '업무프로세스', '간트차트', '엑셀', '마크다운'],
        cardRole: 'S',
        cardKind: 'note',
        wikiCoreSummary: '세컨드 브레인 v3.0: 18개 대규모 업그레이드(하위프로젝트 승계, 간트 1~12개월, Drive HTML/PDF, 2D 병렬/동급/해제, 엑셀 다중삭제, MD 체크박스/말머리수정, 복수선택·우클릭, 자율 AI 브레인 매니저)',
        summary: v30Content,
        link: ''
      });
      targetFolder2.children.unshift(v30Doc);
      addRelation({ sourceId: v30Doc.id, targetId: proj.id, type: 'project', label: '버전 이력' });
      persistFS();
    }

    // Seed v3.1 Changelog MD Document into Personal Wiki
    const v31Name = '세컨드브레인_v3.1_요구사항_및_수정사항.md';
    if (!allDocs2.some((d) => String(d.name || '').trim() === v31Name)) {
      const v31Content = [
        '# 세컨드 브레인 v3.1 요구사항 및 수정사항',
        '',
        '> 기준일: 2026-11-30 | 현재 버전: **v3.1**',
        '',
        ':::core',
        '세컨드 브레인 v3.1: AI 브레인 매니저를 고성능 플래그십 LLM API 전용(Gemini 2.5 Pro · GPT-4.1 · Claude Sonnet 4)으로 전면 개편 — 네이티브 Strict JSON 모드, 모달 내 API 키 직접 설정, 수신함·할일·프로젝트 풀 CRUD(생성/수정/분류/직렬·병렬 체인) 및 멀티턴 대화 문맥 지원',
        ':::',
        '',
        '## v3.1 구현 및 검증 내역',
        '',
        '| 번호 | 요청 사항 | 구현 내용 | 검증 |',
        '|---|---|---|---|',
        '| 1 | 플래그십 LLM API 직접 연동 | `js/brain-manager-ai.js`에서 오프라인 규칙 엔진을 제거하고 Gemini 2.5 Pro(`responseMimeType: application/json`), GPT-4.1(`json_object`), Claude Sonnet 4 API 직접 호출 + 모달 상단 API 키 입력·저장 바 구현 | 통과 |',
        '| 2 | 풀 DB 스냅샷 & 6종 자율 DB 조작 | 프로젝트·영역·자료·진행 할일·수신함 스냅샷 기반으로 `create_project`, `update_project`, `create_task`(직렬/병렬 절차 포함), `update_task`, `assign_para`, `create_resource_doc` 실행 + 멀티턴 문맥 유지 + 원클릭 프리셋(수신함 자동분류·핵심3가지 선정·밀린 일정 재조정) 지원 | 통과 |'
      ].join('\n');
      const v31Doc = touchNode({
        id: genId(),
        type: 'doc',
        name: v31Name,
        icon: '🤖',
        wikiIcon: '🤖',
        tag: '#v3.1 #업데이트 #AI매니저 #Gemini #GPT #Claude',
        customTags: ['v3.1', '업데이트', 'AI매니저', 'Gemini', 'GPT', 'Claude'],
        cardRole: 'S',
        cardKind: 'note',
        wikiCoreSummary: '세컨드 브레인 v3.1: AI 브레인 매니저를 Gemini 2.5 Pro / GPT-4.1 / Claude Sonnet 4 네이티브 JSON API 전용으로 전면 업그레이드',
        summary: v31Content,
        link: ''
      });
      targetFolder2.children.unshift(v31Doc);
      addRelation({ sourceId: v31Doc.id, targetId: proj.id, type: 'project', label: '버전 이력' });
      persistFS();
    }

    // Seed v3.2 Changelog MD Document into Personal Wiki
    const v32Name = '세컨드브레인_v3.2_요구사항_및_수정사항.md';
    if (!allDocs2.some((d) => String(d.name || '').trim() === v32Name)) {
      const v32Content = [
        '# 세컨드 브레인 v3.2 요구사항 및 수정사항',
        '',
        '> 기준일: 2026-11-30 | 현재 버전: **v3.2**',
        '',
        ':::core',
        '세컨드 브레인 v3.2 정교화: 엑셀 Ctrl 불연속 행/열 시각 선택 수정, AI 브레인 매니저 다중 제안(수락·거절·리플라이) 및 Gemini Neon/Hydrogen/3.6/3.5/3.1 모델+모던 채팅 UI 리디자인, 오늘 할일·핵심 상위+하위 중복 시 하위만 표시 및 우클릭 지원, 2D 절차도 병렬 기본(직렬만 화살표)·완료 즉시 숨김 좌측당김·하위지정 우클릭(+N건 해제), 상위 프로젝트 뷰에 하위 프로젝트 카드 표시 버그 수정',
        ':::',
        '',
        '## v3.2 구현 및 검증 내역',
        '',
        '| 번호 | 요청 사항 | 구현 내용 | 검증 |',
        '|---|---|---|---|',
        '| 1 | 엑셀 Ctrl 불연속 행/열 선택 표시 | `js/spreadsheet-ui.js` `updateSelectionVisuals()`에서 `extraSelectedRows`/`extraSelectedCols` 전체 하이라이트 적용 | 통과 |',
        '| 2 | AI 매니저 Gemini 모델 5종 + 다중 제안/수락/리플라이 + 모던 UI | `js/brain-manager-ai.js` & `js/ai-client.js`에 Gemini Neon·Hydrogen·3.6 Flash·3.5 Flash-Lite·3.1 Flash-Lite 추가, 다중 제안 카드(`✅ 수락`/`✕ 거절`/`💬 수정 의견` 리플라이) 및 모던 대화형 UI 구축 | 통과 |',
        '| 3 | 오늘 할일·핵심 상위+하위 중복 시 하위만 표시 & 우클릭 지원 | `js/para-dashboard.js` & `js/mobile-view.js`에 `filterOutParentsWhenChildPresent` 적용, `[data-tdoc]`/`[data-core-doc]` 우클릭·Ctrl 다중선택 연동 | 통과 |',
        '| 4 | 2D 절차도: 기본 병렬(연결선 없음) · 완료 숨김 좌측당김 · 우클릭(+N건) | `js/personal-wiki.js` & `js/gtd-secondbrain.js` & `js/project-workspace.js`에서 완료 하위카드 즉시 숨김, 실제 `nextStepId` 연결 시만 `→` 화살표 표시, `＋ 하위 지정(외 +N건)` 우클릭 시 전체 숨김 목록 팝오버(✕ 해제) 표시 | 통과 |',
        '| 5 | 상위 프로젝트 뷰에 하위 프로젝트 카드 표시 버그 수정 | `js/project-workspace.js` `renderProjectCardsTab` 상단에 `📂 하위 프로젝트` 카드 영역 추가(클릭 시 하위 프로젝트 진입, ✕ 분리) 및 `js/store.js` 불필요한 할일 평탄화 제거 | 통과 |'
      ].join('\n');
      const v32Doc = touchNode({
        id: genId(),
        type: 'doc',
        name: v32Name,
        icon: '💎',
        wikiIcon: '💎',
        tag: '#v3.2 #업데이트 #AI제안UI #업무절차도 #하위프로젝트 #엑셀',
        customTags: ['v3.2', '업데이트', 'AI제안UI', '업무절차도', '하위프로젝트', '엑셀'],
        cardRole: 'S',
        cardKind: 'note',
        wikiCoreSummary: '세컨드 브레인 v3.2: AI 다중 제안·수락·리플라이 모던 UI(Gemini Neon/Hydrogen 등), 엑셀 Ctrl 불연속 선택, 오늘 할일 하위 우선+우클릭, 2D 병렬/완료숨김/우클릭+N, 상위 프로젝트 내 하위 프로젝트 카드 표시',
        summary: v32Content,
        link: ''
      });
      targetFolder2.children.unshift(v32Doc);
      addRelation({ sourceId: v32Doc.id, targetId: proj.id, type: 'project', label: '버전 이력' });
      persistFS();
    }

    // Seed v3.3 Changelog MD Document into Personal Wiki
    const v33Name = '세컨드브레인_v3.3_요구사항_및_수정사항.md';
    if (!allDocs2.some((d) => String(d.name || '').trim() === v33Name)) {
      const v33Content = [
        '# 세컨드 브레인 v3.3 요구사항 및 수정사항',
        '',
        '> 기준일: 2026-11-30 | 현재 버전: **v3.3**',
        '',
        ':::core',
        '세컨드 브레인 v3.3: 오늘의 할일·오늘의 핵심 계층 필터 정교화 — 상위+하위 동시 존재 시 상위 숨기고 하위 표시, 같은 상위를 갖는 병렬(순서 미지정) 하위 2개 이상은 모두 표시, 직렬 순서(prevStepId)가 정해진 경우 미완료 선행 단계만 우선 표시',
        ':::',
        '',
        '## v3.3 구현 및 검증 내역',
        '',
        '| 번호 | 요청 사항 | 구현 내용 | 검증 |',
        '|---|---|---|---|',
        '| 1 | 같은 상위 아래 병렬 하위 복수 표시 & 직렬 선행 우선 | `js/para-dashboard.js` 및 `js/mobile-view.js`의 `filterOutParentsWhenChildPresent`에서 상위는 숨기되, `prevStepId`가 없는 병렬 하위들은 모두 함께 표시하고 직렬 연결된 경우 미완료 선행 단계만 먼저 표시하도록 개선 | 통과 |'
      ].join('\n');
      const v33Doc = touchNode({
        id: genId(),
        type: 'doc',
        name: v33Name,
        icon: '🔀',
        wikiIcon: '🔀',
        tag: '#v3.3 #업데이트 #병렬하위 #오늘할일 #계층필터',
        customTags: ['v3.3', '업데이트', '병렬하위', '오늘할일', '계층필터'],
        cardRole: 'S',
        cardKind: 'note',
        wikiCoreSummary: '세컨드 브레인 v3.3: 같은 상위의 병렬 하위 2개 이상 동시 표시 + 직렬 순서 시 선행 단계 우선 표시',
        summary: v33Content,
        link: ''
      });
      targetFolder2.children.unshift(v33Doc);
      addRelation({ sourceId: v33Doc.id, targetId: proj.id, type: 'project', label: '버전 이력' });
      persistFS();
    }

    // Seed v3.4 Changelog MD Document into Personal Wiki
    const v34Name = '세컨드브레인_v3.4_요구사항_및_수정사항.md';
    if (!allDocs2.some((d) => String(d.name || '').trim() === v34Name)) {
      const v34Content = [
        '# 세컨드 브레인 v3.4 요구사항 및 수정사항',
        '',
        '> 기준일: 2026-11-30 | 현재 버전: **v3.4**',
        '',
        ':::core',
        '세컨드 브레인 v3.4: 업무절차도·오늘할일 상위/하위 우클릭 완료처리·완료해제, 하위카드 완료 시 우측 정렬(미완료 좌측 우선), 프로젝트 상세 별도 하위프로젝트 칸 제거 후 구성·카드 트리 안에 🚀 프로젝트 속성으로 통합',
        ':::',
        '',
        '## v3.4 구현 및 검증 내역',
        '',
        '| 번호 | 요청 사항 | 구현 내용 | 검증 |',
        '|---|---|---|---|',
        '| 1 | 업무절차도 & 오늘할일 상위/하위 우클릭 완료/해제 | `js/para-dashboard.js`, `js/gtd-secondbrain.js`, `js/project-workspace.js` 우클릭 메뉴 최상단에 `☑️ 완료 처리` / `↩️ 완료 해제` 추가 및 인라인 상위/하위 링크 우클릭 지원 | 통과 |',
        '| 2 | 하위카드 완료 시 우측 밀림 & 미완료 좌측 우선 | `js/personal-wiki.js` 및 `js/project-workspace.js` 2D 절차도에서 `[...미완료(좌), ...완료(우)]` 정렬 적용 | 통과 |',
        '| 3 | 프로젝트 구성 트리에 `🚀 프로젝트` 속성 통합 | 별도 `하위 프로젝트` 상단 박스 제거, 필터 칩(`🚀 프로젝트`)·세부 추가 역할(`🚀 프로젝트`)·트리 목록 내 `🚀 프로젝트` 속성 행으로 통합 | 통과 |'
      ].join('\n');
      const v34Doc = touchNode({
        id: genId(),
        type: 'doc',
        name: v34Name,
        icon: '🚀',
        wikiIcon: '🚀',
        tag: '#v3.4 #업데이트 #우클릭완료 #프로젝트속성 #업무절차도',
        customTags: ['v3.4', '업데이트', '우클릭완료', '프로젝트속성', '업무절차도'],
        cardRole: 'S',
        cardKind: 'note',
        wikiCoreSummary: '세컨드 브레인 v3.4: 우클릭 완료/해제, 2D 하위카드 미완료 좌측/완료 우측 정렬, 프로젝트 상세 내 🚀 프로젝트 속성 통합',
        summary: v34Content,
        link: ''
      });
      targetFolder2.children.unshift(v34Doc);
      addRelation({ sourceId: v34Doc.id, targetId: proj.id, type: 'project', label: '버전 이력' });
      persistFS();
    }

    // Seed v3.5 Changelog MD Document into Personal Wiki
    const v35Name = '세컨드브레인_v3.5_요구사항_및_수정사항.md';
    if (!allDocs2.some((d) => String(d.name || '').trim() === v35Name)) {
      const v35Content = [
        '# 세컨드 브레인 v3.5 요구사항 및 수정사항',
        '',
        '> 기준일: 2026-12-01 | 현재 버전: **v3.5**',
        '',
        ':::core',
        '세컨드 브레인 v3.5: 로컬 환경(file://, localhost, 127.0.0.1, 사설 LAN IP) 접속 시 모든 AI 관련 버튼·채팅·매니저·요약·API 설정 UI를 자동 숨김 처리(외부 HTTPS 접속 시에는 정상 표시)',
        ':::',
        '',
        '## v3.5 구현 및 검증 내역',
        '',
        '| 번호 | 요청 사항 | 구현 내용 | 검증 |',
        '|---|---|---|---|',
        '| 1 | 로컬 접속 시 AI 관련 UI 전체 숨김 | `js/app.js` 초기화 시 로컬 호스트(`file:`, `localhost`, `127.0.0.1`, `192.168.*`, `10.*`, `172.16~31.*`)를 감지해 `body.is-local-access` 부여, `css/style.css`에서 AI 매니저·Multi-AI 채팅·AI 요약·API 키 설정·엑셀/HTML/위키/MD AI 버튼 전체 숨김 처리 | 통과 |'
      ].join('\n');
      const v35Doc = touchNode({
        id: genId(),
        type: 'doc',
        name: v35Name,
        icon: '🔒',
        wikiIcon: '🔒',
        tag: '#v3.5 #업데이트 #로컬모드 #AI숨김',
        customTags: ['v3.5', '업데이트', '로컬모드', 'AI숨김'],
        cardRole: 'S',
        cardKind: 'note',
        wikiCoreSummary: '세컨드 브레인 v3.5: 로컬 접속 시 AI 매니저·채팅·요약·API 설정 등 모든 AI UI 자동 숨김',
        summary: v35Content,
        link: ''
      });
      targetFolder2.children.unshift(v35Doc);
      addRelation({ sourceId: v35Doc.id, targetId: proj.id, type: 'project', label: '버전 이력' });
      persistFS();
    }

    // Seed v3.6 Changelog MD Document into Personal Wiki
    const v36Name = '세컨드브레인_v3.6_요구사항_및_수정사항.md';
    if (!allDocs2.some((d) => String(d.name || '').trim() === v36Name)) {
      const v36Content = [
        '# 세컨드 브레인 v3.6 요구사항 및 수정사항',
        '',
        '> 기준일: 2026-12-01 | 현재 버전: **v3.6**',
        '',
        ':::core',
        '세컨드 브레인 v3.6: AI 매니저 전용 영구 압축 인덱스 문서(AI_매니저_DB_인덱스.md) 도입 — 매 요청마다 전체 DB를 재탐색·JSON 직렬화하지 않고 초압축 마크다운 인덱스 문서를 상시 참조해 토큰 55~65% 절약 + 프롬프트 캐싱 극대화 + 사용자 분류 규칙 학습 메모 누적',
        ':::',
        '',
        '## v3.6 구현 및 검증 내역',
        '',
        '| 번호 | 요청 사항 | 구현 내용 | 검증 |',
        '|---|---|---|---|',
        '| 1 | AI 매니저 영구 DB 인덱스 문서(`AI_매니저_DB_인덱스.md`) | `js/brain-manager-ai.js`에서 DB 시그니처(`computeDbSignature`)가 바뀔 때만 인덱스 문서를 갱신하고, 변경 없을 때는 기존 문서를 그대로 재사용. 헤더에 예상 토큰 수(`~N토큰`), `📄 인덱스` 열기/직접 편집, `🔄` 즉시 동기화 버튼 및 `## 🧠 AI 매니저 학습 메모` 누적 기능 추가 | 통과 |'
      ].join('\n');
      const v36Doc = touchNode({
        id: genId(),
        type: 'doc',
        name: v36Name,
        icon: '🗂️',
        wikiIcon: '🗂️',
        tag: '#v3.6 #업데이트 #AI인덱스 #토큰절약 #프롬프트캐싱',
        customTags: ['v3.6', '업데이트', 'AI인덱스', '토큰절약', '프롬프트캐싱'],
        cardRole: 'S',
        cardKind: 'note',
        wikiCoreSummary: '세컨드 브레인 v3.6: AI_매니저_DB_인덱스.md 영구 압축 문서 상시 참조로 토큰 절약 + 프롬프트 캐싱 + 사용자 규칙 학습 메모',
        summary: v36Content,
        link: ''
      });
      targetFolder2.children.unshift(v36Doc);
      addRelation({ sourceId: v36Doc.id, targetId: proj.id, type: 'project', label: '버전 이력' });
      persistFS();
    }

    // Seed v3.7 Changelog MD Document into Personal Wiki
    const v37Name = '세컨드브레인_v3.7_요구사항_및_수정사항.md';
    if (!allDocs2.some((d) => String(d.name || '').trim() === v37Name)) {
      const v37Content = [
        '# 세컨드 브레인 v3.7 요구사항 및 수정사항',
        '',
        '> 기준일: 2026-12-01 | 현재 버전: **v3.7**',
        '',
        ':::core',
        '세컨드 브레인 v3.7: 휴대폰(모바일) 화면에도 🤖 AI 브레인 매니저 추가 — 상단 바·하단 탭 원클릭 실행, iPhone 14 Pro 안전영역 풀스크린 채팅 UI, 모바일 내장 MD 편집기로 DB 인덱스 문서 바로 열기(로컬 접속 시 자동 숨김 유지)',
        ':::',
        '',
        '## v3.7 구현 및 검증 내역',
        '',
        '| 번호 | 요청 사항 | 구현 내용 | 검증 |',
        '|---|---|---|---|',
        '| 1 | 모바일 버전 AI 매니저 추가 | `js/mobile-view.js` 상단 바(`🤖 AI`) 및 하단 내비게이션(`🤖 AI매니저`) 버튼 추가(`.ai-only` 클래스 적용으로 로컬 접속 시 자동 숨김 유지), `css/style.css`에 `100dvh`·Dynamic Island/홈 바 안전영역·`16px` 입력창 풀스크린 최적화, `js/brain-manager-ai.js` 모바일 인덱스 문서 내장 리더 연동 | 통과 |'
      ].join('\n');
      const v37Doc = touchNode({
        id: genId(),
        type: 'doc',
        name: v37Name,
        icon: '📱',
        wikiIcon: '📱',
        tag: '#v3.7 #업데이트 #모바일 #AI매니저 #아이폰최적화',
        customTags: ['v3.7', '업데이트', '모바일', 'AI매니저', '아이폰최적화'],
        cardRole: 'S',
        cardKind: 'note',
        wikiCoreSummary: '세컨드 브레인 v3.7: 휴대폰(모바일) 버전 🤖 AI 브레인 매니저 추가 및 iPhone 14 Pro 풀스크린 최적화',
        summary: v37Content,
        link: ''
      });
      targetFolder2.children.unshift(v37Doc);
      addRelation({ sourceId: v37Doc.id, targetId: proj.id, type: 'project', label: '버전 이력' });
      persistFS();
    }

    // Seed v3.8 Changelog MD Document into Personal Wiki
    const v38Name = '세컨드브레인_v3.8_요구사항_및_수정사항.md';
    if (!allDocs2.some((d) => String(d.name || '').trim() === v38Name)) {
      const v38Content = [
        '# 세컨드 브레인 v3.8 요구사항 및 수정사항',
        '',
        '> 기준일: 2026-12-01 | 현재 버전: **v3.8**',
        '',
        ':::core',
        '세컨드 브레인 v3.8: AI 매니저→AI비서 명칭 통일 및 iPhone 14 모바일 대형 입력창 개선, 대시보드·프로젝트 상세·왼쪽 전체 간트차트 단일 통합 UI 적용, 계층별(Lv.1→Lv.2→Lv.3) 프로젝트 분류·선택 필터, 간트차트 개별 (+)/(−) 펼치기·접기, 하위 할일 기간 초과 시 상위업무 기간 자동 연장',
        ':::',
        '',
        '## v3.8 구현 및 검증 내역',
        '',
        '| 번호 | 요청 사항 | 구현 내용 | 검증 |',
        '|---|---|---|---|',
        '| 1 | AI 매니저 → AI비서 명칭 변경 및 iPhone 14 모바일 입력창 확대 | `index.html`, `js/mobile-view.js`, `js/brain-manager-ai.js`의 모든 UI 명칭을 `AI비서`로 변경. `css/style.css` 및 `js/brain-manager-ai.js`에서 입력창 자동 높이 조절 + iPhone 14 모바일 풀폭 세로 배치·최소 높이 `108px`·`16px` 고가독성 스타일 적용 | 통과 |',
        '| 2 | 대시보드·프로젝트·왼쪽 전체 간트차트 UI 완전 통합 | `js/para-dashboard.js`에 공통 `renderUnifiedGantt` 컴포넌트를 구축해 대시보드 위젯, 왼쪽 `전체 간트`, `js/project-workspace.js` 프로젝트 상세 간트 탭이 모두 동일한 3분할 계층 간트 UI를 사용하도록 통합 | 통과 |',
        '| 3 | 간트차트 프로젝트 계층별 묶음 분류 및 특정 프로젝트 선택 보기 | `renderUnifiedGantt` 상단에 계층형 프로젝트 선택 팝오버(`Lv.1 → Lv.2 → Lv.3` 트리 구조, 하위 접기/펼치기, 이름 클릭 단일 선택 + 체크박스 다중 비교) 구현 | 통과 |',
        '| 4 | 간트차트 프로젝트·상위업무 개별 `(+)`/`(−)` 펼치기·접기 | 각 프로젝트 및 하위 할일이 있는 상위업무 행에 `(+)`/`(−)` 버튼과 접힌 항목 개수(`+N`) 배지 추가, `localStorage` 상태 영구 저장 및 상단 `⊕ 펼치기`/`⊖ 접기` 일괄 버튼 제공 | 통과 |',
        '| 5 | 하위 할일 기간 초과 시 상위업무 기간 자동 연장 | `js/store.js`에 `syncParentTaskPeriod()` 추가 및 `linkSubCard()`·`updateCardSchedule()`·AI비서 일정 수정 시 자동 연동해 하위 할일이 상위업무의 시작/종료 기간을 벗어나면 상위업무(및 연쇄 조상 업무·승격 프로젝트) 기간을 자동 연장하고 토스트 알림 표시 | 통과 |',
        '',
        '## 수정된 파일 목록',
        '- `index.html` — AI비서 버튼 명칭 변경 및 CSS/JS 캐시 버전 갱신',
        '- `css/style.css` — AI비서 iPhone 14 모바일 대형 입력창, 통합 간트 계층 프로젝트 선택기 및 `(+)`/`(−)` 토글 스타일 추가',
        '- `js/brain-manager-ai.js` — AI비서 명칭 변경, 입력창 자동 높이 확장, 일정 수정 시 상위업무 기간 자동 연장 연동',
        '- `js/mobile-view.js` — 모바일 상단·하단 내비게이션 `AI비서` 명칭 통일',
        '- `js/para-dashboard.js` — 통합 계층 간트차트(`renderUnifiedGantt`), 계층 프로젝트 선택기, 개별 `(+)`/`(−)` 접기/펼치기, 전체 간트 통일 및 상위업무 기간 연장 토스트 알림',
        '- `js/project-workspace.js` — 프로젝트 상세 간트 탭을 대시보드와 동일한 통합 간트 UI로 교체',
        '- `js/store.js` — `syncParentTaskPeriod()` 자동 기간 연장 로직 및 v3.8 나만의 나무위키 업데이트 노트 시드 추가'
      ].join('\n');
      const v38Doc = touchNode({
        id: genId(),
        type: 'doc',
        name: v38Name,
        icon: '📊',
        wikiIcon: '📊',
        tag: '#v3.8 #업데이트 #AI비서 #간트차트통합 #계층분류 #자동기간연장',
        customTags: ['v3.8', '업데이트', 'AI비서', '간트차트통합', '계층분류', '자동기간연장'],
        cardRole: 'S',
        cardKind: 'note',
        wikiCoreSummary: '세컨드 브레인 v3.8: AI비서 명칭·모바일 대형 입력창, 대시보드·프로젝트·전체 간트 UI 통일, 계층 프로젝트 선택 및 (+)/(−) 접기/펼치기, 하위 할일 초과 시 상위업무 기간 자동 연장',
        summary: v38Content,
        link: ''
      });
      targetFolder2.children.unshift(v38Doc);
      addRelation({ sourceId: v38Doc.id, targetId: proj.id, type: 'project', label: '버전 이력' });
      persistFS();
    }

    // Seed v3.9 Changelog MD Document into Personal Wiki
    const v39Name = '세컨드브레인_v3.9_요구사항_및_수정사항.md';
    if (!allDocs2.some((d) => String(d.name || '').trim() === v39Name)) {
      const v39Content = [
        '# 세컨드 브레인 v3.9 요구사항 및 수정사항',
        '',
        '> 기준일: 2026-12-01 | 현재 버전: **v3.9**',
        '',
        ':::core',
        '세컨드 브레인 v3.9: 미래 일자 핵심일 자동 대기(도래 시 노출), 상위일→하위일 기간 자동 인계 및 범위 초과 시 상위일 자동 확장, 단일 AI 보안 게이트웨이(js/ai-guard.js) 전면 도입(카드별 aiVisibility·민감태그/업무영역 자동 하향·관련 카드 5~10장 선별·가명 치환/복원·전송 전 확인 모달·본문 없는 전송 기록·제공자 등급표 🟢/🟡/🔴·로컬 LLM 127.0.0.1 지원·Drive/캘린더 포함 외부 전송 통합 통제)',
        ':::',
        '',
        '## v3.9 구현 및 검증 내역',
        '',
        '| 번호 | 요청 사항 | 구현 내용 | 검증 |',
        '|---|---|---|---|',
        '| 1 | 일자 미도래 핵심일은 도래 시 노출 | `js/store.js`에 `isCardDateArrived()` 추가 및 `getActiveTodayCoreDocs()`, `setCardTodayCore()`, `js/mobile-view.js`에 적용해 시작일(또는 종료일)이 미래인 핵심일은 해당 날짜가 도래해야 오늘의 핵심에 올라오도록 처리 | 통과 |',
        '| 2 | 하위일 생성 시 상위일 기간 자동 인계 + 범위 초과 시 상위일 확장 | `js/store.js` `linkSubCard()`에서 하위일에 날짜 미지정 시 상위일의 `startDate`/`endDate`를 자동 인계하고, 날짜를 지정해 상위일 범위를 넘으면 `syncParentTaskPeriod()`가 상위일(및 조상 업무) 기간을 자동 확장 | 통과 |',
        '| 3 | 단일 AI 보안 게이트웨이(`js/ai-guard.js`) 구축 | 6단계 파이프라인(`canEgress → filterCards → pickRelevant(5~10장) → redact → previewAndConfirm → restore → logEgress`) 구현. 카드별 `aiVisibility`(`open`/`title-only`/`hidden`) 및 민감 태그·업무 영역 자동 하향, 사람·기관·이메일·전화번호·로컬 경로 가명 치환 및 응답 복원, 카드별 글자 수·체크 해제 확인 모달, 본문 미저장 메타데이터 전송 기록 구현 | 통과 |',
        '| 4 | 제공자 등급표(`🟢/🟡/🔴`) 및 `local` 제공자(127.0.0.1 전용) | `AIGuard`에 `🟢 로컬(127.0.0.1)` / `🟡 학습 제외 확인됨` / `🔴 미확인(기본)` 배지 및 카드 등급별 전송 제한 정책(`🔴 미확인` 시 `open` 카드도 `title-only` 제한) 구현. Ollama/LM Studio용 `local` 제공자(`127.0.0.1`·`localhost`만 허용) 추가 | 통과 |',
        '| 5 | 모든 AI · Drive · 캘린더 호출을 `AIGuard` 단일 관문으로 통합 | `js/brain-manager-ai.js`(`requestProposals`), `js/ai-client.js`(`sendChat`, `requestCoreSummary`)가 `AIGuard.send()` 한 줄을 거치도록 전환하고, `js/drive-sync.js`(`driveFetch`)와 `js/google-calendar.js`(`gcalFetch`)가 `AIGuard.canEgress()`를 확인하도록 연동 | 통과 |',
        '',
        '## 수정된 파일 목록',
        '- `js/ai-guard.js` — 신규 단일 AI 보안 게이트웨이 (`canEgress`, `filterCards`, `pickRelevant`, `redact`/`restore`, `previewAndConfirm`, `logEgress`, `send`, `openSettingsModal`, 제공자 등급표, `127.0.0.1` 로컬 LLM)',
        '- `js/store.js` — `isCardDateArrived()` 미래 핵심일 필터, `linkSubCard()` 상위일 기간 인계, `aiVisibility` 직렬화 및 v3.9 업데이트 노트 시드 추가',
        '- `js/gtd-secondbrain.js` — 카드 속성 모달에 `🛡️ AI 공개(open / title-only / hidden)` 선택 UI 추가',
        '- `js/ai-client.js` — `local` 제공자 추가, `sendChat()`·`requestCoreSummary()`를 `AIGuard.send()` 경유로 전환',
        '- `js/brain-manager-ai.js` — `local` 제공자·제공자 등급 배지·`🛡️ 보안` 버튼 추가, `requestProposals()`를 전체 인덱스 전송 대신 `AIGuard.send()`(관련 카드 5~10장)로 전환',
        '- `js/drive-sync.js` / `js/google-calendar.js` — `AIGuard.canEgress()` 외부 전송 차단 연동',
        '- `js/mobile-view.js` / `js/app.js` / `css/style.css` / `index.html` — 미래 핵심일 필터, `local` 무키 허용, 보안 모달 스타일 및 스크립트/캐시 버전 갱신'
      ].join('\n');
      const v39Doc = touchNode({
        id: genId(),
        type: 'doc',
        name: v39Name,
        icon: '🛡️',
        wikiIcon: '🛡️',
        tag: '#v3.9 #업데이트 #AI보안 #AIGuard #로컬LLM #핵심일 #하위일기간인계',
        customTags: ['v3.9', '업데이트', 'AI보안', 'AIGuard', '로컬LLM', '핵심일', '하위일기간인계'],
        cardRole: 'S',
        cardKind: 'note',
        wikiCoreSummary: '세컨드 브레인 v3.9: 미래 일자 핵심일 도래 시 노출, 하위일 상위기간 인계/확장, js/ai-guard.js 단일 AI 보안 게이트웨이(카드 등급·가명 치환·전송 전 확인·로컬 LLM 127.0.0.1·본문 없는 기록)',
        summary: v39Content,
        link: ''
      });
      targetFolder2.children.unshift(v39Doc);
      addRelation({ sourceId: v39Doc.id, targetId: proj.id, type: 'project', label: '버전 이력' });
      persistFS();
    }

    // Seed v3.10 Changelog MD Document into Personal Wiki
    const v310Name = '세컨드브레인_v3.10_요구사항_및_수정사항.md';
    if (!allDocs2.some((d) => String(d.name || '').trim() === v310Name)) {
      const v310Content = [
        '# 세컨드 브레인 v3.10 요구사항 및 수정사항',
        '',
        '> 기준일: 2026-12-01 | 현재 버전: **v3.10**',
        '',
        ':::core',
        '세컨드 브레인 v3.10: AI비서 AIGuard 기본 제한 해제(`strictMode: false` 기본값) — 전송 전 확인창·미확인 제공자 본문 차단·자동 가명·카드 10장 제한을 기본 해제해 즉시 자유 전송 가능(로컬 접속 AI 숨김은 유지, 필요 시 🛡️ 보안 설정에서 엄격 보안 모드 ON 가능)',
        ':::',
        '',
        '## v3.10 구현 및 검증 내역',
        '',
        '| 번호 | 요청 사항 | 구현 내용 | 검증 |',
        '|---|---|---|---|',
        '| 1 | AI비서 AIGuard 제한 기본 해제 | `js/ai-guard.js`에 `strictMode` 옵션(기본 `false`)을 추가해 기본 상태에서 전송 전 확인 모달·🔴 미확인 본문 차단·자동 가명·10장 제한 없이 즉시 전송되도록 완화 (`🔒 로컬 전용`·`hidden` 카드 차단 및 본문 없는 전송 기록·로컬 LLM 127.0.0.1은 유지, 로컬 접속 시 AI 숨김 정책도 그대로 유지) | 통과 |',
        '| 2 | AI비서 전체 압축 인덱스 즉시 참조 복원 | `js/brain-manager-ai.js`에서 `strictMode`가 꺼져 있을 때 기존 압축 인덱스(`AI_매니저_DB_인덱스.md`)를 바로 참조해 빠르게 응답하도록 복원 | 통과 |',
        '',
        '## 수정된 파일 목록',
        '- `js/ai-guard.js` — `strictMode: false` 기본값 추가 및 자유 전송 경로 구현',
        '- `js/brain-manager-ai.js` — 자유 전송 시 전체 압축 인덱스 참조 및 헤더 상태 표시 갱신',
        '- `js/store.js` / `index.html` — v3.10 나만의 나무위키 업데이트 노트 시드 및 캐시 버전 갱신'
      ].join('\n');
      const v310Doc = touchNode({
        id: genId(),
        type: 'doc',
        name: v310Name,
        icon: '⚡',
        wikiIcon: '⚡',
        tag: '#v3.10 #업데이트 #AI비서 #자유전송 #AIGuard',
        customTags: ['v3.10', '업데이트', 'AI비서', '자유전송', 'AIGuard'],
        cardRole: 'S',
        cardKind: 'note',
        wikiCoreSummary: '세컨드 브레인 v3.10: AI비서 AIGuard 기본 제한(확인창·미확인 본문 차단·카드 수 제한) 기본 해제(로컬 접속 AI 숨김 유지)',
        summary: v310Content,
        link: ''
      });
      targetFolder2.children.unshift(v310Doc);
      addRelation({ sourceId: v310Doc.id, targetId: proj.id, type: 'project', label: '버전 이력' });
      persistFS();
    }

    // Seed v3.11 Changelog MD Document into Personal Wiki
    const v311Name = '세컨드브레인_v3.11_요구사항_및_수정사항.md';
    if (!allDocs2.some((d) => String(d.name || '').trim() === v311Name)) {
      const v311Content = [
        '# 세컨드 브레인 v3.11 요구사항 및 수정사항',
        '',
        '> 기준일: 2026-12-02 | 현재 버전: **v3.11**',
        '',
        ':::core',
        '세컨드 브레인 v3.11: AI비서 수신함 정리(assign_para) 무반응 버그 완전 수정 — 대상 프로젝트·영역·자료 미존재 시 자동 생성, 코드 접두사/한글 타입 정규화, 문서 ID 누락 시 제목 기반 수신함 매칭, 보관함(archive) 분류 지원 및 실패 로그 명시',
        ':::',
        '',
        '## v3.11 구현 및 검증 내역',
        '',
        '| 번호 | 요청 사항 | 구현 내용 | 검증 |',
        '|---|---|---|---|',
        '| 1 | AI비서 수신함 정리(`assign_para`) 실제 미반영 버그 수정 | `js/brain-manager-ai.js`의 `resolveParaId()`에 `autoCreate: true`, 코드 접두사(`[P1]`/`P1:`) 제거·부분 일치 검색, `normalizeParaType()`(한글/복수형/보관함 정규화), `resolveDoc()`(ID 누락 시 수신함 제목 매칭), `projectName`/`areaName`/`resourceName` 별칭 지원 및 실패 사유 로그 추가 | 통과 |',
        '| 2 | `store.js` 승격 프로젝트 기간 동기화 함수명 수정 | `js/store.js` `syncParentTaskPeriod()` 내부 `getParaEntityById` 오타를 `findParaEntity`로 수정 | 통과 |',
        '',
        '## 수정된 파일 목록',
        '- `js/brain-manager-ai.js` — `resolveDoc`, `normalizeParaType`, `resolveParaId(autoCreate)`, `assign_para` 수신함 분류 실행 로직 전면 보강',
        '- `js/store.js` / `index.html` — `findParaEntity` 수정, v3.11 나만의 나무위키 업데이트 노트 시드 및 캐시 버전 갱신'
      ].join('\n');
      const v311Doc = touchNode({
        id: genId(),
        type: 'doc',
        name: v311Name,
        icon: '📥',
        wikiIcon: '📥',
        tag: '#v3.11 #업데이트 #AI비서 #수신함정리 #버그수정',
        customTags: ['v3.11', '업데이트', 'AI비서', '수신함정리', '버그수정'],
        cardRole: 'S',
        cardKind: 'note',
        wikiCoreSummary: '세컨드 브레인 v3.11: AI비서 수신함 정리(assign_para) 미반영 버그 완전 수정(자동 생성·제목 매칭·보관함 지원)',
        summary: v311Content,
        link: ''
      });
      targetFolder2.children.unshift(v311Doc);
      addRelation({ sourceId: v311Doc.id, targetId: proj.id, type: 'project', label: '버전 이력' });
      persistFS();
    }

    // Seed v3.12 Changelog MD Document into Personal Wiki
    const v312Name = '세컨드브레인_v3.12_요구사항_및_수정사항.md';
    if (!allDocs2.some((d) => String(d.name || '').trim() === v312Name)) {
      const v312Content = [
        '# 세컨드 브레인 v3.12 요구사항 및 수정사항',
        '',
        '> 기준일: 2026-12-02 | 현재 버전: **v3.12**',
        '',
        ':::core',
        '세컨드 브레인 v3.12: AI비서에 쓸데없는 테스트·임시 파일 삭제(`delete_doc`) 액션 추가 및 수신함 정리 프롬프트·인덱스(최대 80건) 강화 — 수신함 정리 시 새 할일 중복 생성 대신 기존 수신함 카드를 직접 삭제(`delete_doc`)하거나 연관 프로젝트·영역·자료로 연결(`assign_para`)',
        ':::',
        '',
        '## v3.12 구현 및 검증 내역',
        '',
        '| 번호 | 요청 사항 | 구현 내용 | 검증 |',
        '|---|---|---|---|',
        '| 1 | AI비서 테스트·임시 파일 삭제(`delete_doc`) 지원 | `js/brain-manager-ai.js` 액션 스키마·`executeActions()`·배지(`🗑️ 삭제`)에 `delete_doc` 추가 (문서 삭제 + 연관 관계 정리 + 인덱스 문서 보호) | 통과 |',
        '| 2 | 수신함 정리 시 새 할일 중복 생성 방지 및 기존 카드 직접 분류 | 시스템 프롬프트에 수신함 정리 시 `create_task` 금지 및 기존 `docId` 대상 `assign_para`/`delete_doc` 일괄 생성 원칙 명시, 수신함 스냅샷 한도를 35건→80건으로 확대, 환영 화면에 `🧹 수신함 정리 (테스트 삭제 + 분류)` 원클릭 프리셋 추가 | 통과 |',
        '',
        '## 수정된 파일 목록',
        '- `js/brain-manager-ai.js` — `delete_doc` 액션 구현, 수신함 스냅샷 80건 확대, 수신함 정리 프롬프트·프리셋 강화',
        '- `js/store.js` / `index.html` — v3.12 나만의 나무위키 업데이트 노트 시드 및 캐시 버전 갱신'
      ].join('\n');
      const v312Doc = touchNode({
        id: genId(),
        type: 'doc',
        name: v312Name,
        icon: '🧹',
        wikiIcon: '🧹',
        tag: '#v3.12 #업데이트 #AI비서 #수신함정리 #파일삭제',
        customTags: ['v3.12', '업데이트', 'AI비서', '수신함정리', '파일삭제'],
        cardRole: 'S',
        cardKind: 'note',
        wikiCoreSummary: '세컨드 브레인 v3.12: AI비서 테스트 파일 삭제(delete_doc) 및 수신함 카드 직접 분류(assign_para) 강화',
        summary: v312Content,
        link: ''
      });
      targetFolder2.children.unshift(v312Doc);
      addRelation({ sourceId: v312Doc.id, targetId: proj.id, type: 'project', label: '버전 이력' });
      persistFS();
    }

    // Seed v3.13 Changelog MD Document into Personal Wiki
    const v313Name = '세컨드브레인_v3.13_요구사항_및_수정사항.md';
    if (!allDocs2.some((d) => String(d.name || '').trim() === v313Name)) {
      const v313Content = [
        '# 세컨드 브레인 v3.13 요구사항 및 수정사항',
        '',
        '> 기준일: 2026-12-02 | 현재 버전: **v3.13**',
        '',
        ':::core',
        '세컨드 브레인 v3.13: AI비서 `update_task`/`create_task`/`assign_para` 전 구간 프로젝트·영역·자료 지정 통합 처리(`applyAnyParaFields`) 및 액션 별칭(`assign_project`, `assign_resource`, `assign_area`, `update_doc`, `delete_task` 등) 지원 — 완료 처리뿐 아니라 프로젝트/자료/영역 지정이 어떤 액션 형식으로 와도 누락 없이 반영',
        ':::',
        '',
        '## v3.13 구현 및 검증 내역',
        '',
        '| 번호 | 요청 사항 | 구현 내용 | 검증 |',
        '|---|---|---|---|',
        '| 1 | `update_task` 등에서 프로젝트·영역·자료 지정 누락 수정 | `js/brain-manager-ai.js`에 공통 `linkDocToPara()`·`applyAnyParaFields()` 헬퍼를 추가해 `update_task`, `create_task`, `assign_para`, `create_resource_doc` 어디에 `projectId`/`projectName`/`areaId`/`areaName`/`resourceId`/`resourceName`/`paraId`/`paraName`이 들어와도 즉시 연결(미존재 시 자동 생성)하도록 통합 | 통과 |',
        '| 2 | AI 액션명 변형 별칭 전면 지원 | `assign_project`, `assign_area`, `assign_resource`, `link_project`, `link_resource`, `move_to_project`, `classify`, `move_doc`, `update_doc`, `delete_task`, `remove_doc` 등 변형 `op` 모두 정상 실행되도록 매핑하고 미지원 액션은 경고 로그 출력 | 통과 |',
        '',
        '## 수정된 파일 목록',
        '- `js/brain-manager-ai.js` — `linkDocToPara`, `applyAnyParaFields`, `update_task` PARA 연결 및 액션 별칭 매핑 추가',
        '- `js/store.js` / `index.html` — v3.13 나만의 나무위키 업데이트 노트 시드 및 캐시 버전 갱신'
      ].join('\n');
      const v313Doc = touchNode({
        id: genId(),
        type: 'doc',
        name: v313Name,
        icon: '🔗',
        wikiIcon: '🔗',
        tag: '#v3.13 #업데이트 #AI비서 #프로젝트지정 #자료지정',
        customTags: ['v3.13', '업데이트', 'AI비서', '프로젝트지정', '자료지정'],
        cardRole: 'S',
        cardKind: 'note',
        wikiCoreSummary: '세컨드 브레인 v3.13: AI비서 update_task/assign_para 프로젝트·영역·자료 지정 통합 및 액션 별칭 전면 지원',
        summary: v313Content,
        link: ''
      });
      targetFolder2.children.unshift(v313Doc);
      addRelation({ sourceId: v313Doc.id, targetId: proj.id, type: 'project', label: '버전 이력' });
      persistFS();
    }

    // Seed v3.14 Changelog MD Document into Personal Wiki
    const v314Name = '세컨드브레인_v3.14_요구사항_및_수정사항.md';
    if (!allDocs2.some((d) => String(d.name || '').trim() === v314Name)) {
      const v314Content = [
        '# 세컨드 브레인 v3.14 요구사항 및 수정사항',
        '',
        '> 기준일: 2026-12-02 | 현재 버전: **v3.14**',
        '',
        ':::core',
        '세컨드 브레인 v3.14: AI비서에 지각 방지 역산 스케줄링 프롬프트 및 일정 필드(`isSchedule`, `travelMins`, `bufferMins`) 내장 — 시간·장소·출발지 입력 시 이동+예비시간 출발 일정, 외출 준비 일정, 아침 일정 시 전날 취침 시간까지 역산해 일괄 등록 제안 및 🚦 역산 신호등 자동 연동',
        ':::',
        '',
        '## v3.14 구현 및 검증 내역',
        '',
        '| 번호 | 요청 사항 | 구현 내용 | 검증 |',
        '|---|---|---|---|',
        '| 1 | AI비서 지각 방지 역산 스케줄링 프롬프트 추가 | `js/brain-manager-ai.js` 시스템 프롬프트에 시간·장소·출발지 기반 이동시간+예비시간 출발 일정(`🚗`), 외출 준비 일정(`🎒`), 아침 일정 시 전날 취침 일정(`🌙`) 자동 역산 규칙 추가 및 `⏰ 지각 방지 역산 일정` 원클릭 템플릿 버튼 추가 | 통과 |',
        '| 2 | 역산 신호등 연동 필드(`isSchedule`, `travelMins`, `bufferMins`) 반영 | `create_task` 및 `update_task` 액션 실행 시 `isSchedule`, `travelMins`, `bufferMins`를 카드에 저장해 앱 내 🚦 일정 신호등과 자동 연동되도록 지원 | 통과 |',
        '',
        '## 수정된 파일 목록',
        '- `js/brain-manager-ai.js` — 지각 방지 역산 스케줄링 프롬프트, `travelMins`/`bufferMins`/`isSchedule` 처리 및 원클릭 템플릿 버튼 추가',
        '- `js/store.js` / `index.html` — v3.14 나만의 나무위키 업데이트 노트 시드 및 캐시 버전 갱신'
      ].join('\n');
      const v314Doc = touchNode({
        id: genId(),
        type: 'doc',
        name: v314Name,
        icon: '⏰',
        wikiIcon: '⏰',
        tag: '#v3.14 #업데이트 #AI비서 #지각방지 #역산일정 #취침시간',
        customTags: ['v3.14', '업데이트', 'AI비서', '지각방지', '역산일정', '취침시간'],
        cardRole: 'S',
        cardKind: 'note',
        wikiCoreSummary: '세컨드 브레인 v3.14: AI비서 지각 방지 역산 스케줄링(출발·준비·전날 취침 자동 계산 및 🚦 역산 신호등 연동)',
        summary: v314Content,
        link: ''
      });
      targetFolder2.children.unshift(v314Doc);
      addRelation({ sourceId: v314Doc.id, targetId: proj.id, type: 'project', label: '버전 이력' });
      persistFS();
    }

    // Seed v3.15 Changelog MD Document into Personal Wiki
    const v315Name = '세컨드브레인_v3.15_요구사항_및_수정사항.md';
    if (!allDocs2.some((d) => String(d.name || '').trim() === v315Name)) {
      const v315Content = [
        '# 세컨드 브레인 v3.15 요구사항 및 수정사항',
        '',
        '> 기준일: 2026-12-02 | 현재 버전: **v3.15**',
        '',
        ':::core',
        '세컨드 브레인 v3.15: 휴대폰(모바일) 화면에도 원클릭 `⏰ 지각방지` 역산 일정 버튼(오늘 할일 헤더)과 `🧹 AI정리` 수신함 정리 버튼(수신함 헤더) 추가 및 `BrainManagerAI.open({ prefill })` 프롬프트 자동 채움 연동',
        ':::',
        '',
        '## v3.15 구현 및 검증 내역',
        '',
        '| 번호 | 요청 사항 | 구현 내용 | 검증 |',
        '|---|---|---|---|',
        '| 1 | 모바일 화면 지각 방지 역산 일정 원클릭 실행 | `js/mobile-view.js` 오늘 할일 카드 헤더에 `⏰ 지각방지` 버튼(`.ai-only`) 추가, 탭 시 AI비서 모달이 지각 방지 역산 일정(출발·준비·전날 취침) 프롬프트가 채워진 상태로 즉시 열림 | 통과 |',
        '| 2 | 모바일 수신함 원클릭 AI 정리 버튼 & `open({ prefill })` 지원 | `js/mobile-view.js` 수신함 카드 헤더에 `🧹 AI정리` 버튼(`.ai-only`) 추가, `js/brain-manager-ai.js` `openManagerModal({ prefill })` 자동 입력·높이 조절 연동 | 통과 |',
        '',
        '## 수정된 파일 목록',
        '- `js/mobile-view.js` — 오늘 할일 `⏰ 지각방지` 버튼 및 수신함 `🧹 AI정리` 버튼 추가',
        '- `js/brain-manager-ai.js` — `open({ prefill })` 프리필 지원 추가',
        '- `js/store.js` / `index.html` — v3.15 나만의 나무위키 업데이트 노트 시드 및 캐시 버전 갱신'
      ].join('\n');
      const v315Doc = touchNode({
        id: genId(),
        type: 'doc',
        name: v315Name,
        icon: '📱',
        wikiIcon: '📱',
        tag: '#v3.15 #업데이트 #모바일 #지각방지 #AI비서',
        customTags: ['v3.15', '업데이트', '모바일', '지각방지', 'AI비서'],
        cardRole: 'S',
        cardKind: 'note',
        wikiCoreSummary: '세컨드 브레인 v3.15: 휴대폰(모바일) 화면 `⏰ 지각방지` 역산 일정 및 `🧹 AI정리` 원클릭 버튼 추가',
        summary: v315Content,
        link: ''
      });
      targetFolder2.children.unshift(v315Doc);
      addRelation({ sourceId: v315Doc.id, targetId: proj.id, type: 'project', label: '버전 이력' });
      persistFS();
    }

    // #14: 세컨드 브레인 업데이트 노트는 "세컨드브레인" 영역(Area)을 자동 생성해 일괄 분류
    let sbArea = state.paraEntities.find((e) => e && e.paraType === 'area' && String(e.name || '').trim() === '세컨드브레인');
    if (!sbArea) {
      sbArea = declareParaEntity({
        paraType: 'area',
        name: '세컨드브레인',
        description: '세컨드 브레인 OS 버전별 요구사항 및 업데이트 노트 관리 영역',
        icon: '🧠'
      });
    }
    if (sbArea) {
      const allUpdateDocs = collectAllNodes(state.fileSystem).filter((n) => n && n.type === 'doc' && /^세컨드브레인_v[\d.]+_요구사항_및_수정사항\.md$/.test(String(n.name || '').trim()));
      let areaLinked = false;
      allUpdateDocs.forEach((ud) => {
        const exists = state.relations.some((r) => r.type === 'area' && ((r.sourceId === ud.id && r.targetId === sbArea.id) || (r.sourceId === sbArea.id && r.targetId === ud.id)));
        if (!exists) {
          addRelation({ sourceId: ud.id, targetId: sbArea.id, type: 'area', label: '업데이트 노트' });
          areaLinked = true;
        }
      });
      if (areaLinked) persistRelations();
    }
    ensureArchivedProjectTemplates();
    return proj;
  }

  function getCardTags(doc) {
    if (!doc) return [];
    const set = new Set();
    if (Array.isArray(doc.customTags)) {
      doc.customTags.forEach((t) => {
        const c = String(t || '').trim().replace(/^#+/, '');
        if (c) set.add(c);
      });
    }
    const raw = String(doc.tag || '');
    const matches = raw.match(/#[^\s#]+/g) || [];
    matches.forEach((m) => {
      const c = m.replace(/^#+/, '').trim();
      if (c && !['MD', '수신함', '일일메모', 'Excel', '시트'].includes(c)) set.add(c);
    });
    return Array.from(set);
  }

  function setCardTags(doc, tagsArr) {
    if (!doc) return;
    const clean = Array.from(new Set(
      (Array.isArray(tagsArr) ? tagsArr : String(tagsArr || '').split(/[,\s]+/))
        .map((t) => String(t || '').trim().replace(/^#+/, ''))
        .filter(Boolean)
    ));
    doc.customTags = clean;
    doc.tag = clean.map((t) => `#${t}`).join(' ');
    touchNode(doc);
    persistFS();
  }

  function getSubCards(parentCardId, visibilityFilter = null) {
    if (!parentCardId) return [];
    const map = new Map();
    // 1. Direct parentCardId property
    collectAllNodes(state.fileSystem).forEach((n) => {
      if (!n || n.type !== 'doc' || n.id === parentCardId) return;
      if (n.parentCardId === parentCardId) {
        if (typeof visibilityFilter !== 'function' || visibilityFilter(n)) {
          map.set(n.id, n);
        }
      }
    });
    // 2. Relation DB parent -> child links
    (state.relations || []).forEach((r) => {
      if (r.type === 'parent' && r.sourceId === parentCardId) {
        const child = findNodeAndParent(r.targetId)?.node;
        if (child && child.type === 'doc' && child.id !== parentCardId) {
          if (typeof visibilityFilter !== 'function' || visibilityFilter(child)) {
            map.set(child.id, child);
          }
        }
      }
    });
    return Array.from(map.values()).sort((a, b) => (a.createdAt || 0) - (b.createdAt || 0));
  }

  function getAllDescendantCards(parentCardId, visibilityFilter = null) {
    if (!parentCardId) return [];
    const visited = new Set([parentCardId]);
    const result = [];
    const queue = [parentCardId];
    while (queue.length > 0) {
      const curId = queue.shift();
      const children = getSubCards(curId, visibilityFilter);
      for (const ch of children) {
        if (!ch || visited.has(ch.id)) continue;
        visited.add(ch.id);
        result.push(ch);
        queue.push(ch.id);
      }
    }
    return result;
  }

  function syncCardParaRelations(docId, { projectIds, areaIds, resourceIds } = {}) {
    const doc = findNodeAndParent(docId)?.node;
    if (!doc) return { added: 0, removed: 0, propagatedSubCount: 0 };
    const descendants = getAllDescendantCards(doc.id);
    let added = 0;
    let removed = 0;

    const syncOneType = (paraType, desiredIds) => {
      if (!Array.isArray(desiredIds)) return;
      const desiredSet = new Set(desiredIds.filter(Boolean));
      const existingRels = (state.relations || []).filter((r) => {
        if (r.type !== paraType) return false;
        if (r.sourceId !== doc.id && r.targetId !== doc.id) return false;
        const otherId = r.sourceId === doc.id ? r.targetId : r.sourceId;
        return Boolean(findParaEntity(otherId));
      });
      const existingEntityIds = new Set();
      existingRels.forEach((r) => {
        const otherId = r.sourceId === doc.id ? r.targetId : r.sourceId;
        existingEntityIds.add(otherId);
        if (!desiredSet.has(otherId)) {
          removeRelation(r.id);
          removed += 1;
        }
      });
      desiredSet.forEach((eid) => {
        if (!existingEntityIds.has(eid) && findParaEntity(eid)) {
          addRelation({ sourceId: doc.id, targetId: eid, type: paraType });
          added += 1;
        } else if (existingEntityIds.has(eid) && (paraType === 'project' || paraType === 'area')) {
          // Ensure existing descendants also inherit currently connected projects/areas
          descendants.forEach((desc) => {
            addRelation({ sourceId: desc.id, targetId: eid, type: paraType, skipPropagate: true });
          });
        }
      });
    };

    syncOneType('project', projectIds);
    syncOneType('area', areaIds);
    syncOneType('resource', resourceIds);
    touchNode(doc);
    persistFS();
    return { added, removed, propagatedSubCount: descendants.length };
  }

  function getDocProjectId(docOrId) {
    const doc = typeof docOrId === 'string' ? findNodeAndParent(docOrId)?.node : docOrId;
    if (!doc || !doc.id) return null;
    const rels = getRelationsForNode(doc.id);
    const directProj = (rels.projects || []).find((x) => x.node?.type === 'para-entity')?.node;
    if (directProj?.id) return directProj.id;
    if (doc.projectId && findParaEntity(doc.projectId)) return doc.projectId;
    return null;
  }

  function normalizeDocSchema(doc) {
    if (!doc || typeof doc !== 'object' || doc.type !== 'doc') return doc;
    const resolvedPid = getDocProjectId(doc);
    doc.projectId = resolvedPid || null;
    return doc;
  }

  function migrateDemotedProjectMetaToTask(proj, targetTask) {
    if (!proj || !targetTask || targetTask.type !== 'doc') return;
    // Preserve meaningful summary/purpose, dueDate, color, aiVisibility (skip auto-promotion boilerplate)
    const projSummary = String(proj.summary || '').trim();
    const isBoilerplate = projSummary === '할 일 2개 이상이 모여 자동 승격된 프로젝트' || projSummary === '하위 할일 2개 이상이 모여 자동 승격된 프로젝트';
    const curPurpose = String(targetTask.taskPurpose || '').trim();
    const curIsBoilerplate = curPurpose === '할 일 2개 이상이 모여 자동 승격된 프로젝트' || curPurpose === '하위 할일 2개 이상이 모여 자동 승격된 프로젝트';
    if (projSummary && !isBoilerplate && (!curPurpose || curIsBoilerplate)) {
      targetTask.taskPurpose = projSummary;
    }
    if (!String(targetTask.endDate || '').trim() && String(proj.dueDate || '').trim()) {
      targetTask.endDate = String(proj.dueDate).trim();
    }
    if (!String(targetTask.color || '').trim() && String(proj.color || '').trim()) {
      targetTask.color = String(proj.color).trim();
    }
    if ((!targetTask.aiVisibility || targetTask.aiVisibility === 'open') && proj.aiVisibility && proj.aiVisibility !== 'open') {
      targetTask.aiVisibility = proj.aiVisibility;
    }
    // Migrate connected deliverables (R) and memos (N) to the remaining task
    const rels = getRelationsForNode(proj.id);
    const relatedDocs = [
      ...(rels.docs || []),
      ...(rels.deliverables || [])
    ].map((x) => x?.node).filter((n) => n && n.type === 'doc' && n.id !== targetTask.id);
    const migratedSet = new Set();
    relatedDocs.forEach((rd) => {
      if (migratedSet.has(rd.id)) return;
      migratedSet.add(rd.id);
      const rRole = getCardRole(rd);
      if (rRole === 'R' || rRole === 'N' || rRole === 'S') {
        addRelation({ sourceId: targetTask.id, targetId: rd.id, type: 'reference', label: '강등 이관' });
      }
    });
    touchNode(targetTask);
  }

  /**
   * Auto-demote a Lv.2+ project when its linked task count drops to <= 1 (and has no child sub-projects).
   * MANDATORY EXCEPTION: Lv.1 (level === 1) projects are NEVER auto-demoted even with 0 or 1 task.
   */
  function demoteProjectIfNeeded(projectId, { sourceDocId = '' } = {}) {
    const cleanId = String(projectId || '').trim();
    if (!cleanId) return null;
    const proj = findParaEntity(cleanId);
    if (!proj || proj.paraType !== 'project') return null;

    // MANDATORY Lv.1 Exception Rule
    const lv = getProjectLevel(proj.id);
    if (lv <= 1) return null;

    // Keep container if it still has child sub-projects
    const childProjs = (state.paraEntities || []).filter((e) => e && e.paraType === 'project' && e.parentProjectId === proj.id);
    if (childProjs.length > 0) return null;

    // Count remaining task/milestone docs linked directly to this project via relations (single source of truth!)
    const allDocs = collectAllNodes(state.fileSystem).filter((n) => n && n.type === 'doc');
    const directLinkedTaskDocs = [];
    const seenIds = new Set();
    (state.relations || []).forEach((r) => {
      if (r.type !== 'project') return;
      const docId = r.sourceId === proj.id ? r.targetId : (r.targetId === proj.id ? r.sourceId : '');
      if (!docId || seenIds.has(docId)) return;
      const d = findNodeAndParent(docId)?.node;
      if (d && d.type === 'doc' && ['T', 'M'].includes(getCardRole(d))) {
        seenIds.add(docId);
        directLinkedTaskDocs.push(d);
      }
    });

    if (directLinkedTaskDocs.length > 1) return null;

    const parentProjIdBeforeDemote = proj.parentProjectId || '';
    const remainingTask = directLinkedTaskDocs[0] || null;
    if (remainingTask) {
      migrateDemotedProjectMetaToTask(proj, remainingTask);
      // Remove relation linking remaining task to the demoted project
      state.relations = (state.relations || []).filter((r) => !(
        r.type === 'project' && ((r.sourceId === remainingTask.id && r.targetId === proj.id) || (r.sourceId === proj.id && r.targetId === remainingTask.id))
      ));
      remainingTask.projectId = getDocProjectId(remainingTask);
      if (remainingTask.promotedProjectId === proj.id) {
        remainingTask.promotedProjectId = '';
      }
      if (remainingTask.parentCardId) {
        const pNode = findNodeAndParent(remainingTask.parentCardId)?.node;
        if (!pNode || pNode.promotedProjectId === proj.id || pNode.id === sourceDocId) {
          remainingTask.parentCardId = '';
        }
      }
      touchNode(remainingTask);
    }

    // Clear stale promotedProjectId/projectId on any doc referencing this dissolved project
    allDocs.forEach((d) => {
      if (d.promotedProjectId === proj.id) {
        d.promotedProjectId = '';
        touchNode(d);
      }
      if (d.projectId === proj.id) {
        d.projectId = getDocProjectId(d);
        if (d.projectId === proj.id) d.projectId = null;
        touchNode(d);
      }
    });

    const demotedInfo = {
      projectId: proj.id,
      projectName: proj.name,
      level: lv,
      remainingTaskId: remainingTask?.id || null,
      remainingTaskName: remainingTask ? String(remainingTask.name || '').replace(/\.md$/i, '') : ''
    };

    removeParaEntity(proj.id);
    if (remainingTask) {
      remainingTask.projectId = getDocProjectId(remainingTask);
      touchNode(remainingTask);
    }
    persistFS();
    persistRelations();
    logChange({
      category: 'project',
      projectName: demotedInfo.projectName,
      message: `Lv.${lv} 프로젝트 "${demotedInfo.projectName}" 할일 1개 이하로 단독 할일 자동 강등${demotedInfo.remainingTaskName ? ` (이관: "${demotedInfo.remainingTaskName}")` : ''}`
    });
    if (typeof global.dispatchEvent === 'function') {
      try {
        global.dispatchEvent(new CustomEvent('brainos:project-demoted', { detail: demotedInfo }));
      } catch (_) {}
    }
    // Cascade check to parent Lv.2+ project (never demotes Lv.1 due to guard at top)
    if (parentProjIdBeforeDemote) {
      demoteProjectIfNeeded(parentProjIdBeforeDemote, { sourceDocId });
    }
    return demotedInfo;
  }

  function unlinkSubCard(parentId, childId) {
    if (!childId) return false;
    const child = findNodeAndParent(childId)?.node;
    const parentDoc = parentId ? findNodeAndParent(parentId)?.node : null;
    const prevProjectIds = new Set();
    if (parentDoc?.promotedProjectId) prevProjectIds.add(parentDoc.promotedProjectId);
    if (child) {
      const cRels = getRelationsForNode(child.id);
      (cRels.projects || []).forEach((x) => { if (x?.node?.id) prevProjectIds.add(x.node.id); });
      if (child.projectId) prevProjectIds.add(child.projectId);
    }
    if (child && (!parentId || child.parentCardId === parentId)) {
      child.parentCardId = '';
      touchNode(child);
    }
    state.relations = (state.relations || []).filter((r) => {
      if (r.type !== 'parent') return true;
      if (parentId) return !(r.sourceId === parentId && r.targetId === childId);
      return r.targetId !== childId;
    });
    persistRelations();
    // If child belonged to parent's auto-promoted Lv.2+ project, unlink child from it & check demotion
    if (child && parentDoc?.promotedProjectId) {
      const promoPid = parentDoc.promotedProjectId;
      state.relations = (state.relations || []).filter((r) => !(
        r.type === 'project' && ((r.sourceId === child.id && r.targetId === promoPid) || (r.sourceId === promoPid && r.targetId === child.id))
      ));
      child.projectId = getDocProjectId(child);
      touchNode(child);
      persistRelations();
    }
    prevProjectIds.forEach((pid) => {
      demoteProjectIfNeeded(pid, { sourceDocId: parentId || '' });
    });
    persistFS();
    return true;
  }

  function promoteTaskToProjectIfNeeded(parentDoc) {
    if (!parentDoc || parentDoc.type !== 'doc') return null;
    const subTasks = getSubCards(parentDoc.id).filter((c) => ['T', 'M'].includes(getCardRole(c)));
    const parentIsTask = ['T', 'M'].includes(getCardRole(parentDoc));
    const totalBundledTasks = subTasks.length + (parentIsTask ? 1 : 0);
    // 2개 이상 할 일 묶음 = 프로젝트 컴포넌트로 자동 승격!
    if (totalBundledTasks < 2) return null;

    if (parentDoc.promotedProjectId) {
      const existingProj = findParaEntity(parentDoc.promotedProjectId);
      if (existingProj) {
        [parentDoc, ...subTasks, ...getAllDescendantCards(parentDoc.id)].forEach((d) => {
          d.projectId = existingProj.id;
          addRelation({ sourceId: d.id, targetId: existingProj.id, type: 'project', skipPropagate: true });
        });
        return null;
      }
    }

    const cleanName = String(parentDoc.name || '새 프로젝트').replace(/\.md$/i, '').trim() || '새 프로젝트';
    const parentRels = getRelationsForNode(parentDoc.id);
    const parentProj = (parentRels.projects || [])
      .map((x) => x.node)
      .find((n) => n && n.type === 'para-entity' && n.id !== parentDoc.promotedProjectId) || null;

    const promoted = declareParaEntity({
      paraType: 'project',
      name: cleanName,
      summary: String(parentDoc.taskPurpose || '').trim() || '할 일 2개 이상이 모여 자동 승격된 프로젝트',
      parentProjectId: parentProj ? parentProj.id : '',
      lifeGoalId: parentProj?.lifeGoalId || '',
      dueDate: parentDoc.endDate || ''
    });
    if (!promoted) return null;

    promoted.componentType = 'project';
    promoted.isAutoPromoted = true;

    // 원래 속해 있던 상위 프로젝트가 있으면 반드시 하위 프로젝트로 종속 보장!
    if (parentProj && promoted.id !== parentProj.id) {
      setProjectParent(promoted.id, parentProj.id);
    } else {
      promoted.level = getProjectLevel(promoted.id);
    }

    parentDoc.promotedProjectId = promoted.id;
    parentDoc.projectId = promoted.id;
    touchNode(parentDoc);
    [parentDoc, ...subTasks, ...getAllDescendantCards(parentDoc.id)].forEach((d) => {
      d.projectId = promoted.id;
      addRelation({ sourceId: d.id, targetId: promoted.id, type: 'project', skipPropagate: true });
      touchNode(d);
    });
    persistFS();
    persistParaEntities();
    persistRelations();
    return promoted;
  }

  function linkSubCard(parentDoc, childDoc, { inheritPara = true } = {}) {
    if (!parentDoc || !childDoc || parentDoc.id === childDoc.id) return false;
    childDoc.parentCardId = parentDoc.id;
    addRelation({ sourceId: parentDoc.id, targetId: childDoc.id, type: 'parent', label: childDoc.cardRole === 'R' ? '산출물' : '하위 카드' });
    if (inheritPara) {
      const parentRels = getRelationsForNode(parentDoc.id);
      const targets = [childDoc, ...getAllDescendantCards(childDoc.id)];
      (parentRels.projects || []).forEach(({ node }) => {
        if (node?.type === 'para-entity') {
          targets.forEach((d) => {
            d.projectId = node.id;
            addRelation({ sourceId: d.id, targetId: node.id, type: 'project', skipPropagate: true });
          });
        }
      });
      (parentRels.areas || []).forEach(({ node }) => {
        if (node?.type === 'para-entity') {
          targets.forEach((d) => addRelation({ sourceId: d.id, targetId: node.id, type: 'area', skipPropagate: true }));
        }
      });
      (parentRels.resources || []).forEach(({ node }) => {
        if (node?.type === 'para-entity') {
          targets.forEach((d) => addRelation({ sourceId: d.id, targetId: node.id, type: 'resource', skipPropagate: true }));
        }
      });
    }
    const promoted = promoteTaskToProjectIfNeeded(parentDoc);
    if (promoted && typeof global.dispatchEvent === 'function') {
      try {
        global.dispatchEvent(new CustomEvent('brainos:task-promoted', { detail: { project: promoted, parentDoc } }));
      } catch (_) {}
    }
    // 하위일 생성 시 날짜 미지정이면 상위일 기간 자동 인계, 지정된 날짜가 상위일 범위를 초과하면 상위일 자동 확장
    const isYmd = (s) => /^\d{4}-\d{2}-\d{2}$/.test(String(s || '').trim());
    const childHasDate = isYmd(childDoc.startDate) || isYmd(childDoc.endDate);
    const parentHasDate = isYmd(parentDoc.startDate) || isYmd(parentDoc.endDate);
    if (!childHasDate && parentHasDate) {
      if (isYmd(parentDoc.startDate)) childDoc.startDate = String(parentDoc.startDate).trim();
      if (isYmd(parentDoc.endDate)) childDoc.endDate = String(parentDoc.endDate).trim();
      if (!childDoc.plannedEndDate && childDoc.endDate) childDoc.plannedEndDate = childDoc.endDate;
    }
    touchNode(childDoc);
    syncParentTaskPeriod(childDoc);
    persistFS();
    return true;
  }

  // ---- Archived Project Templates (시장조사 · 보고서작성 · 회의준비 · 문제해결) & Workflow Cloning ----
  const DEFAULT_PROJECT_TEMPLATES = [
    {
      category: '시장조사',
      name: '[템플릿] 시장조사',
      summary: '시장·경쟁사·트렌드 조사 및 핵심 인사이트 도출 표준 절차',
      steps: [
        { title: '조사 범위 및 핵심 질문 정의', nextAction: '조사 대상 시장·고객군과 핵심 질문 3가지 적기', purpose: '조사 방향이 흐트러지지 않도록 명확한 범위 설정' },
        { title: '경쟁사·트렌드 1차 자료 수집', nextAction: '주요 경쟁사 3곳 자료와 최신 산업 리포트 검색·수집하기', purpose: '객관적인 비교 근거 데이터 확보' },
        { title: '경쟁력·차별점 비교 분석', nextAction: '가격·기능·포지셔닝 비교 매트릭스 작성하기', purpose: '우리만의 기회 영역과 차별화 포인트 도출' },
        { title: '시장조사 결론 및 시사점 정리', nextAction: '의사결정용 핵심 시사점 3줄 요약 작성하기', purpose: '다음 전략 수립에 바로 활용 가능한 결론 도출' }
      ]
    },
    {
      category: '보고서작성',
      name: '[템플릿] 보고서작성',
      summary: '목적 설정부터 아웃라인·초안·퇴고까지 보고서 작성 표준 절차',
      steps: [
        { title: '독자·목적·핵심 결론 설정', nextAction: '보고서 수신자와 1줄 핵심 메시지(BLUF) 작성하기', purpose: '설득력 있는 보고서 방향 고정' },
        { title: '목차(아웃라인) 구조 설계', nextAction: '배경-현황-분석-제안-실행계획 5단계 목차 잡기', purpose: '논리적 흐름과 분량 배분 확정' },
        { title: '근거 데이터 정리 및 초안 작성', nextAction: '핵심 수치·표·그래프를 배치하고 섹션별 초안 쓰기', purpose: '완성도 있는 1차 원고 완성' },
        { title: '검토·퇴고 및 최종 포맷 점검', nextAction: '논리 비약·오탈자·시각 가독성 최종 점검하기', purpose: '바로 제출 가능한 최종 품질 확보' }
      ]
    },
    {
      category: '회의준비',
      name: '[템플릿] 회의준비',
      summary: '아젠다 수립·사전 공유·진행·후속 액션까지 회의 준비 표준 절차',
      steps: [
        { title: '회의 목적 및 아젠다 확정', nextAction: '회의 목표 결론 1줄과 핵심 안건 3개 작성하기', purpose: '불필요한 논의를 줄이고 결정 중심 회의 설계' },
        { title: '사전 공유 브리핑 자료 작성', nextAction: '참석자가 3분 만에 읽을 현황 요약 1페이지 정리하기', purpose: '회의 전 참석자 배경지식 동기화' },
        { title: '참석자 초대 및 사전 안내 발송', nextAction: '일정·장소(링크)·아젠다를 참석자에게 공유하기', purpose: '참석자 준비도 확보 및 일정 확정' },
        { title: '회의록 양식·액션아이템 표 준비', nextAction: '결정사항/담당자/마감일 기록 템플릿 열어두기', purpose: '회의 직후 실행으로 바로 연결' }
      ]
    },
    {
      category: '문제해결',
      name: '[템플릿] 문제해결',
      summary: '현상 파악·근본원인(5-Why)·대안 평가·재발방지 표준 절차',
      steps: [
        { title: '현상 정의 및 재현 조건 기록', nextAction: '문제 증상·발생 시점·영향 범위를 사실 기반으로 적기', purpose: '추측이 아닌 객관적 문제 정의' },
        { title: '근본 원인 분석 (5-Why)', nextAction: '원인 가설 3가지를 세우고 실제 근거로 검증하기', purpose: '표면 증상이 아닌 진짜 원인 특정' },
        { title: '해결 대안 도출 및 최적안 선정', nextAction: '대안별 비용·효과·리스크 비교 후 1안 확정하기', purpose: '가장 효율적이고 안전한 해결책 선택' },
        { title: '조치 실행 및 재발 방지 검증', nextAction: '해결책 적용 후 정상 동작 및 재발 방지 체크하기', purpose: '완전한 문제 종결 및 지식 자산화' }
      ]
    }
  ];

  function ensureArchivedProjectTemplates() {
    if (!state.fileSystem) return;
    let tmplFolder = (state.fileSystem.children || []).find((c) => c.type === 'folder' && c.name === '프로젝트 템플릿');
    if (!tmplFolder) {
      tmplFolder = touchNode({
        id: genId(),
        type: 'folder',
        name: '프로젝트 템플릿',
        icon: '📐',
        children: []
      });
      if (!Array.isArray(state.fileSystem.children)) state.fileSystem.children = [];
      state.fileSystem.children.push(tmplFolder);
    }
    if (!Array.isArray(tmplFolder.children)) tmplFolder.children = [];

    let changed = false;
    DEFAULT_PROJECT_TEMPLATES.forEach((tpl) => {
      const exists = (state.paraEntities || []).find((e) => e.isTemplate && e.projectCategory === tpl.category);
      if (exists) return;

      const ent = declareParaEntity({
        paraType: 'project',
        name: tpl.name,
        summary: tpl.summary,
        status: 'done'
      });
      if (!ent) return;
      ent.archived = true;
      ent.archivedAt = Date.now();
      ent.isTemplate = true;
      ent.projectCategory = tpl.category;

      let prevDoc = null;
      tpl.steps.forEach((st) => {
        const doc = touchNode({
          id: genId(),
          type: 'doc',
          name: `${st.title}.md`,
          icon: '☑️',
          tag: `#T #템플릿 #${tpl.category}`,
          customTags: ['T', '템플릿', tpl.category],
          cardRole: 'T',
          cardKind: 'task',
          taskPurpose: st.purpose,
          nextActions: [{ id: `na_${genId()}`, text: st.nextAction, context: '@PC', time: '@30분', energy: '@중간', done: false }],
          summary: `# ${st.title}\n\n- **업무 목적**: ${st.purpose}\n- **다음 행동**: ${st.nextAction}\n`,
          link: ''
        });
        if (prevDoc) {
          doc.prevStepId = prevDoc.id;
          prevDoc.nextStepId = doc.id;
        }
        prevDoc = doc;
        tmplFolder.children.push(doc);
        addRelation({ sourceId: doc.id, targetId: ent.id, type: 'project', skipPropagate: true });
      });
      changed = true;
    });
    if (changed) {
      persistParaEntities();
      persistRelations();
      persistFS();
    }
  }

  function cloneProjectWorkflowTemplate(sourceProjId, targetProj) {
    if (!sourceProjId || !targetProj) return 0;
    const srcRels = getRelationsForNode(sourceProjId);
    // 산출물(R) 및 자료(S)는 제외하고 할일(T)/마일스톤(M) 업무 흐름도만 복사 (요구사항도 인계 안 함)
    const srcTasks = [];
    const seen = new Set();
    (srcRels.projects || []).forEach(({ node }) => {
      if (node && node.type === 'doc' && !seen.has(node.id)) {
        const role = getCardRole(node);
        if (role === 'T' || role === 'M') {
          seen.add(node.id);
          srcTasks.push(node);
        }
      }
    });

    const taskById = new Map(srcTasks.map((t) => [t.id, t]));
    const heads = srcTasks.filter((t) => !t.prevStepId || !taskById.has(t.prevStepId));
    const ordered = [];
    const visited = new Set();
    const walkChain = (cur) => {
      let ptr = cur;
      while (ptr && !visited.has(ptr.id)) {
        visited.add(ptr.id);
        ordered.push(ptr);
        ptr = ptr.nextStepId ? taskById.get(ptr.nextStepId) : null;
      }
    };
    heads.forEach(walkChain);
    srcTasks.forEach((t) => { if (!visited.has(t.id)) walkChain(t); });

    const folderName = String(targetProj.name || '프로젝트').trim();
    if (!Array.isArray(state.fileSystem.children)) state.fileSystem.children = [];
    let targetFolder = state.fileSystem.children.find((c) => c.type === 'folder' && c.name === folderName);
    if (!targetFolder) {
      targetFolder = touchNode({ id: genId(), type: 'folder', name: folderName, icon: '🚀', children: [] });
      state.fileSystem.children.unshift(targetFolder);
    }
    if (!Array.isArray(targetFolder.children)) targetFolder.children = [];

    const mandatoryPrefix = [
      {
        title: '요구사항 재정의',
        purpose: '이전 프로젝트의 요구사항을 인계받지 않고, 이번 프로젝트의 목표와 핵심 요구사항을 새로 정의합니다.',
        nextAction: '이번 프로젝트의 최종 목표와 핵심 요구사항 3가지 새로 적기'
      },
      {
        title: '이전과 차이점 식별',
        purpose: '참고한 이전 프로젝트 대비 달라진 조건·제약·범위·환경 변화를 명확히 구분합니다.',
        nextAction: '이전 프로젝트와 달라진 핵심 차이점·리스크 3가지 정리하기'
      }
    ];

    const createdDocs = [];
    const makeStepDoc = ({ title, purpose, nextAction, role = 'T' }) => {
      const cleanT = String(title || '단계').replace(/\.md$/i, '').trim();
      const doc = touchNode({
        id: genId(),
        type: 'doc',
        name: `${cleanT}.md`,
        icon: role === 'M' ? '◆' : '☑️',
        tag: `#${role}`,
        customTags: [role],
        cardRole: role,
        cardKind: 'task',
        completed: false,
        taskPurpose: purpose || '',
        nextActions: nextAction
          ? [{ id: `na_${genId()}`, text: nextAction, context: '@PC', time: '@30분', energy: '@중간', done: false }]
          : [],
        summary: `# ${cleanT}\n\n${purpose ? `- **업무 목적**: ${purpose}\n` : ''}${nextAction ? `- **다음 행동**: ${nextAction}\n` : ''}`,
        link: ''
      });
      targetFolder.children.push(doc);
      addRelation({ sourceId: doc.id, targetId: targetProj.id, type: 'project', skipPropagate: true });
      return doc;
    };

    mandatoryPrefix.forEach((m) => createdDocs.push(makeStepDoc(m)));

    ordered.forEach((srcDoc) => {
      const firstNa = (Array.isArray(srcDoc.nextActions) ? srcDoc.nextActions : []).find((a) => a && String(a.text || '').trim());
      createdDocs.push(makeStepDoc({
        title: String(srcDoc.name || '').replace(/\.md$/i, ''),
        purpose: String(srcDoc.taskPurpose || '').trim(),
        nextAction: firstNa ? String(firstNa.text).trim() : '',
        role: getCardRole(srcDoc)
      }));
    });

    for (let i = 0; i < createdDocs.length; i++) {
      if (i > 0) createdDocs[i].prevStepId = createdDocs[i - 1].id;
      if (i < createdDocs.length - 1) createdDocs[i].nextStepId = createdDocs[i + 1].id;
    }

    persistFS();
    persistRelations();
    return createdDocs.length;
  }

  function syncParentTaskPeriod(childDoc) {
    if (!childDoc || childDoc.type !== 'doc') return [];
    const isYmd = (s) => /^\d{4}-\d{2}-\d{2}$/.test(String(s || '').trim());
    let curStart = isYmd(childDoc.startDate) ? String(childDoc.startDate).trim() : (isYmd(childDoc.endDate) ? String(childDoc.endDate).trim() : '');
    let curEnd = isYmd(childDoc.endDate) ? String(childDoc.endDate).trim() : (isYmd(childDoc.startDate) ? String(childDoc.startDate).trim() : '');
    if (!curStart && !curEnd) return [];

    const extendedList = [];
    const visited = new Set([childDoc.id]);
    let cur = childDoc;
    let paraChanged = false;

    while (cur) {
      let parentId = cur.parentCardId || '';
      if (!parentId) {
        const parentRel = (state.relations || []).find((r) => r.type === 'parent' && r.targetId === cur.id);
        if (parentRel) parentId = parentRel.sourceId;
      }
      if (!parentId || visited.has(parentId)) break;
      visited.add(parentId);

      const parentDoc = findNodeAndParent(parentId)?.node;
      if (!parentDoc || parentDoc.type !== 'doc') break;

      const prevStart = String(parentDoc.startDate || '').trim();
      const prevEnd = String(parentDoc.endDate || '').trim();
      let changed = false;

      if (curEnd && (!isYmd(prevEnd) || curEnd > prevEnd)) {
        if (isYmd(prevEnd) && !parentDoc.plannedEndDate) {
          parentDoc.plannedEndDate = prevEnd;
        }
        parentDoc.endDate = curEnd;
        if (!parentDoc.plannedEndDate) parentDoc.plannedEndDate = curEnd;
        changed = true;
      }
      if (curStart && (!isYmd(prevStart) || curStart < prevStart)) {
        parentDoc.startDate = curStart;
        changed = true;
      }

      if (changed) {
        touchNode(parentDoc);
        if (parentDoc.promotedProjectId) {
          const promProj = findParaEntity(parentDoc.promotedProjectId);
          if (promProj) {
            if (parentDoc.endDate && (!isYmd(promProj.dueDate) || parentDoc.endDate > promProj.dueDate)) {
              promProj.dueDate = parentDoc.endDate;
              paraChanged = true;
            }
            if (parentDoc.startDate && (!isYmd(promProj.startDate) || parentDoc.startDate < promProj.startDate)) {
              promProj.startDate = parentDoc.startDate;
              paraChanged = true;
            }
          }
        }
        extendedList.push({
          parentDoc,
          prevStart,
          prevEnd,
          newStart: parentDoc.startDate || '',
          newEnd: parentDoc.endDate || ''
        });
      }

      if (isYmd(parentDoc.startDate) && (!curStart || parentDoc.startDate < curStart)) curStart = parentDoc.startDate;
      if (isYmd(parentDoc.endDate) && (!curEnd || parentDoc.endDate > curEnd)) curEnd = parentDoc.endDate;
      cur = parentDoc;
    }

    if (extendedList.length > 0) {
      persistFS();
      if (paraChanged) persistParaEntities();
      if (typeof global.dispatchEvent === 'function') {
        try {
          global.dispatchEvent(new CustomEvent('brainos:parent-period-extended', { detail: { childDoc, extended: extendedList } }));
        } catch (_) {}
      }
    }
    return extendedList;
  }

  function updateCardSchedule(doc, { startDate, endDate, preservePlannedEnd = true, skipDrivePush = false } = {}) {
    if (!doc) return false;
    const prevStart = String(doc.startDate || '').trim();
    const prevEnd = String(doc.endDate || '').trim();
    if (preservePlannedEnd && doc.endDate && !doc.plannedEndDate && endDate && endDate !== doc.endDate) {
      doc.plannedEndDate = doc.endDate;
    }
    if (startDate !== undefined) doc.startDate = String(startDate || '').trim();
    if (endDate !== undefined) doc.endDate = String(endDate || '').trim();
    if (!doc.plannedEndDate && doc.endDate) doc.plannedEndDate = doc.endDate;
    const dateChanged = String(doc.startDate || '').trim() !== prevStart || String(doc.endDate || '').trim() !== prevEnd;
    touchNode(doc);
    syncParentTaskPeriod(doc);
    persistFS();
    if (dateChanged && !skipDrivePush) {
      global.BrainAppAuth?.pushDriveNow?.();
    }
    return true;
  }

  function notifyDocCompletionChanged(doc, { skipDrivePush = false } = {}) {
    if (doc) {
      syncCompletedExternalTombstonesForDoc(doc, { silent: true });
    }
    if (!skipDrivePush) {
      global.BrainAppAuth?.pushDriveNow?.();
    }
    if (doc) {
      global.BrainGoogleTasks?.pushTaskCompletionNow?.(doc);
      if (doc.completed) {
        global.BrainGoogleCalendar?.deleteSbCalendarEventNow?.(doc);
      }
    }
  }

  function getProjectLinkedDocs(projectId, visibilityFilter = null) {
    const map = new Map();
    (state.relations || []).forEach((r) => {
      if (r.sourceId === projectId || r.targetId === projectId) {
        const otherId = r.sourceId === projectId ? r.targetId : r.sourceId;
        const found = findNodeAndParent(otherId)?.node;
        if (found && found.type === 'doc') {
          if (typeof visibilityFilter !== 'function' || visibilityFilter(found)) {
            map.set(found.id, found);
          }
        }
      }
    });
    return Array.from(map.values()).sort((a, b) => (b.updatedAt || b.createdAt || 0) - (a.updatedAt || a.createdAt || 0));
  }

  function touchNode(node) {
    if (!node || typeof node !== 'object') return node;
    const now = Date.now();
    if (!node.createdAt) node.createdAt = now;
    node.updatedAt = now;
    return node;
  }

  function searchAll(query, visibilityFilter = null) {
    const q = String(query || '').trim().toLowerCase();
    if (!q) return { files: [], paraEntities: [], relations: [] };

    const files = searchNodes(q).filter((n) => (typeof visibilityFilter === 'function' ? visibilityFilter(n) : true));
    const paraEntities = (state.paraEntities || []).filter((e) => {
      normalizeParaEntityFields(e);
      const statusKo = e.status === 'active' ? '진행' : (e.status === 'hold' ? '보류' : (e.status === 'completed' ? '완료' : ''));
      const typeKo = e.archived ? '보관 아카이브' : (e.paraType === 'project' ? '프로젝트' : (e.paraType === 'area' ? '영역' : '자료 리소스'));
      const hay = `${e.name || ''} ${e.tag || ''} ${e.summary || ''} ${e.dueDate || ''} ${statusKo} ${typeKo}`.toLowerCase();
      return hay.includes(q);
    });

    const relations = [];
    const seenRel = new Set();
    (state.relations || []).forEach((rel) => {
      const s = resolveAnyNode(rel.sourceId);
      const t = resolveAnyNode(rel.targetId);
      if (!s || !t) return;
      if (typeof visibilityFilter === 'function' && (!visibilityFilter(s) || !visibilityFilter(t))) return;
      const hay = `${rel.label || ''} ${rel.type || ''} ${s.name || ''} ${t.name || ''}`.toLowerCase();
      if (hay.includes(q) && !seenRel.has(rel.id)) {
        seenRel.add(rel.id);
        relations.push({ rel, source: s, target: t });
      }
    });

    return { files, paraEntities, relations };
  }

  // ================= Delete Linked Google Drive Files (Move to Trash) =================
  function recordDeletedNode(node) {
    if (!node) return;
    const driveIdsToTrash = [];
    const walk = (n) => {
      if (!n) return;
      if (n.type === 'folder') {
        (Array.isArray(n.children) ? n.children : []).forEach(walk);
        return;
      }
      if (n.driveDocId) driveIdsToTrash.push(String(n.driveDocId).trim());
      if (n.driveFile?.id) driveIdsToTrash.push(String(n.driveFile.id).trim());
    };
    walk(node);

    const token = global.BrainAuth?.getDriveAccessToken?.();
    if (token && global.BrainDrive?.trashFile && driveIdsToTrash.length > 0) {
      Array.from(new Set(driveIdsToTrash)).forEach((fid) => {
        global.BrainDrive.trashFile(token, fid).catch(() => {});
      });
    }
  }

  global.BrainStore = {
    DEFAULT_FIREBASE_CONFIG,
    PARA_ROOTS,
    state,
    getActiveUserEmail,
    switchUser,
    clearActiveWorkspace,
    normalizeParaWorkspace,
    normalizeParaEntityFields,
    findParaEntity,
    resolveAnyNode,
    persistParaEntities,
    persistDeletedParaIds,
    pruneDeletedParaIds,
    updateParaEntity,
    completeAndArchiveProject,
    archiveParaEntity,
    removeParaEntity,
    renameParaEntity,
    declareParaEntity,
    getParaEntities,
    getUnassignedNodes,
    ensureParaNumbers,
    getParaCode,
    getSbFolderName,
    stripSbPrefix,
    persistGlobalTemplates,
    getGlobalTemplates,
    saveGlobalTemplate,
    deleteGlobalTemplate,
    saveProjectTemplate,
    deleteProjectTemplate,
    addProjectRisk,
    updateProjectRisk,
    deleteProjectRisk,
    renderRisksToMarkdown,
    getCardRole,
    setCardRole,
    setCardResultSubtype,
    incrementCardReuse,
    getRecommendedDeliverables,
    getDocReferencingTasks,
    getDeliverableCitationCount,
    getTaskReferencedDocs,
    toggleTaskReferenceDoc,
    getCardLinkedRequirementIds,
    toggleCardRequirementLink,
    getCardsLinkedToRequirement,
    setCardDifficulty,
    setCardUrgent,
    createDefaultRequirementTemplate,
    persistLifeGoals,
    saveLifeGoals,
    getLifeGoalById,
    persistGtdTagOptions,
    addCustomGtdTag,
    persistWeeklyReviewConfig,
    updateWeeklyReviewConfig,
    persistWeeklyReportData,
    getHighlightMeta,
    updateHighlightMeta,
    getWeeklySnapshots,
    saveWeeklySnapshot,
    deleteWeeklySnapshot,
    getWeeklyFilterPresets,
    saveWeeklyFilterPreset,
    deleteWeeklyFilterPreset,
    getWeeklyComment,
    setWeeklyComment,
    getLocalYmd,
    logChange,
    getChangeLogsGroupedByDate,
    getProjectLevel,
    recomputeAllProjectLevels,
    setProjectParent,
    isTaskCurrentlyRunning,
    addNextActionToDoc,
    toggleNextActionOnDoc,
    deleteNextActionOnDoc,
    getDocStatus,
    setDocStatus,
    normalizeAllDocStatuses,
    getDefaultTaskTimeWindow,
    getSavedLocations,
    resolveSavedLocation,
    getActionTotalSeconds,
    getSavedActions,
    getAllCalendarMarks,
    getCalendarDateMark,
    setCalendarDateMark,
    linkProcessStep,
    syncOverdueTasksToWaiting,
    getProjectOverdueMissedTasks,
    getProjectNextActionEntries,
    buildRelationsExportPayload,
    importRelationsExportPayload,
    setCardTodayCore,
    getActiveTodayCoreDocs,
    isCardDateArrived,
    moveTodayCoreOrder,
    setCardNotice,
    getCardHierarchyCode,
    ensureBuiltInVersionProject,
    getCardTags,
    setCardTags,
    getSubCards,
    getAllDescendantCards,
    syncCardParaRelations,
    getDocProjectId,
    normalizeDocSchema,
    promoteTaskToProjectIfNeeded,
    demoteProjectIfNeeded,
    linkSubCard,
    unlinkSubCard,
    DEFAULT_PROJECT_TEMPLATES,
    ensureArchivedProjectTemplates,
    cloneProjectWorkflowTemplate,
    updateCardSchedule,
    notifyDocCompletionChanged,
    pruneCompletedExternalIds,
    mergeCompletedExternalIds,
    persistCompletedExternalIds,
    recordExternalCompletedTombstone,
    clearExternalCompletedTombstone,
    isExternalCompletedTombstoned,
    syncCompletedExternalTombstonesForDoc,
    syncParentTaskPeriod,
    getProjectLinkedDocs,
    getParaAiVisibility,
    getEffectiveParaAiVisibility,
    getEffectiveDocAiVisibility,
    getEffectiveDocLifeGoal,
    DEFAULT_TASK_TYPES,
    getTaskTypes,
    getTaskTypeById,
    saveTaskType,
    deleteTaskType,
    renderTaskTypeTemplate,
    isDocSummaryEmptyOrDefault,
    getAllTagColors,
    getTagColor,
    setTagColor,
    touchNode,
    searchAll,
    genId,
    regenerateIds,
    persistFS,
    persistSettings,
    persistChat,
    persistRelations,
    persistPinnedApps,
    addRelation,
    removeRelation,
    getRelationsForNode,
    getProjectTaskStats,
    recalcProjectProgress,
    recalcAllProjectProgress,
    collectAllNodes,
    getSortMode,
    setSortMode,
    getSyncMeta,
    setSyncMeta,
    saveStateForUndo,
    findNodeAndParent,
    isDescendant,
    getPathToNode,
    searchNodes,
    collectDocsInFolder,
    recordDeletedNode,
    getTheme,
    setTheme
  };
})(window);
