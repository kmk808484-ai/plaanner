(function (global) {
  'use strict';

  const SMART_PROVIDERS = {
    gemini: {
      label: 'Google Gemini',
      models: [
        { id: 'gemini-3.5-flash-lite', label: 'Gemini 3.5 Flash-Lite (기본)' },
        { id: 'gemini-3.6-flash', label: 'Gemini 3.6 Flash' },
        { id: 'gemini-3.1-flash-lite', label: 'Gemini 3.1 Flash-Lite' },
        { id: 'gemini-4-hydrogen', label: 'Gemini Hydrogen' },
        { id: 'gemini-4-neon', label: 'Gemini Neon' }
      ]
    },
    openai: {
      label: 'OpenAI GPT',
      models: [
        { id: 'gpt-4.1', label: 'GPT-4.1' },
        { id: 'gpt-4o', label: 'GPT-4o' },
        { id: 'gpt-4.1-mini', label: 'GPT-4.1 mini' }
      ]
    },
    anthropic: {
      label: 'Anthropic Claude',
      models: [
        { id: 'claude-sonnet-4-20250514', label: 'Claude Sonnet 4' },
        { id: 'claude-3-7-sonnet-latest', label: 'Claude 3.7 Sonnet' },
        { id: 'claude-3-5-haiku-latest', label: 'Claude 3.5 Haiku' }
      ]
    },
    local: {
      label: '🟢 로컬 LLM (127.0.0.1)',
      models: [
        { id: 'llama3.1', label: 'Llama 3.1 (Ollama)' },
        { id: 'qwen2.5', label: 'Qwen 2.5 (Ollama)' },
        { id: 'gemma3', label: 'Gemma 3 (Ollama)' },
        { id: 'local-model', label: 'LM Studio 모델' }
      ]
    }
  };

  const MANAGER_PREF_KEY = 'brainOS_ai_manager_pref_v2';
  const SCHEDULED_TASKS_KEY = 'brainOS_ai_scheduled_tasks_v1';
  const INDEX_DOC_NAME = 'AI_매니저_DB_인덱스.md';
  const MEMORY_HEADING = '## 🧠 AI 매니저 학습 메모 (사용자 규칙 · 직접 편집 가능)';
  const EDIT_HISTORY_HEADING = '## ✏️ 사용자 분류 수정 이력 (최근 30건 · 타이틀/분류 스타일 학습용)';
  const MAX_EDIT_HISTORY_LINES = 30;

  function getEntityAiVis(ent) {
    const Store = global.BrainStore;
    if (!ent) return 'open';
    if (Store?.getEffectiveParaAiVisibility) return Store.getEffectiveParaAiVisibility(ent).visibility;
    return ['open', 'title-only', 'hidden'].includes(ent.aiVisibility) ? ent.aiVisibility : 'open';
  }

  function getDocAiVis(doc) {
    const Store = global.BrainStore;
    if (!doc) return 'hidden';
    if (Store?.getEffectiveDocAiVisibility) return Store.getEffectiveDocAiVisibility(doc).visibility;
    if (doc.isLocalOnly || doc.aiVisibility === 'hidden') return 'hidden';
    return doc.aiVisibility === 'title-only' ? 'title-only' : 'open';
  }

  function computeDbSignature() {
    const Store = global.BrainStore;
    if (!Store) return '';
    const projs = Store.getParaEntities('project', { onlyActive: true });
    const areas = Store.getParaEntities('area', { onlyActive: true });
    const ress = Store.getParaEntities('resource', { onlyActive: true });
    const relLen = Array.isArray(Store.state.relations) ? Store.state.relations.length : 0;
    const allDocs = Store.collectAllNodes(Store.state.fileSystem).filter((n) => n && n.type === 'doc' && n.name !== INDEX_DOC_NAME);
    const maxDocTs = allDocs.reduce((m, d) => Math.max(m, Number(d.updatedAt || d.createdAt || 0)), 0);
    const maxProjTs = projs.reduce((m, p) => Math.max(m, Number(p.updatedAt || p.createdAt || 0)), 0);
    const visSig = [...projs, ...areas, ...ress].map((e) => `${e.id}:${e.aiVisibility || 'open'}`).join(',');
    return `v2:${getTodayYMD(0)}:${projs.length}:${areas.length}:${ress.length}:${relLen}:${allDocs.length}:${maxDocTs}:${maxProjTs}:${visSig.length}:${visSig}`;
  }

  function findIndexDoc() {
    const Store = global.BrainStore;
    if (!Store || !Store.state?.fileSystem) return null;
    return Store.collectAllNodes(Store.state.fileSystem).find((n) => n && n.type === 'doc' && String(n.name || '').trim() === INDEX_DOC_NAME) || null;
  }

  function extractMemorySection(rawText) {
    const text = String(rawText || '');
    const idx = text.indexOf(MEMORY_HEADING);
    if (idx < 0) {
      return `${MEMORY_HEADING}\n- (예: "민규심 관련 업무는 항상 해당 프로젝트에 배정해줘" 처럼 자주 쓰는 규칙을 자유롭게 적어두세요.)`;
    }
    const histIdx = text.indexOf(EDIT_HISTORY_HEADING, idx);
    return (histIdx >= 0 ? text.slice(idx, histIdx) : text.slice(idx)).trim();
  }

  function extractEditHistorySection(rawText) {
    const text = String(rawText || '');
    const idx = text.indexOf(EDIT_HISTORY_HEADING);
    if (idx < 0) {
      return `${EDIT_HISTORY_HEADING}\n- (아직 기록된 수정 이력이 없습니다. 분류 초안을 수정·컨펌하면 자동으로 기록되어 다음 분류에 반영됩니다.)`;
    }
    return text.slice(idx).trim();
  }

  function appendClassificationEditHistory(entries = []) {
    const clean = (Array.isArray(entries) ? entries : []).map((s) => String(s || '').trim()).filter(Boolean);
    if (clean.length === 0) return;
    getOrUpdateIndexDoc({ force: false, appendEditHistory: clean });
  }

  function buildCompactIndexMarkdown(existingText = '') {
    const db = buildRichDbSnapshot();
    const lines = [
      '# 🤖 AI 매니저 DB 인덱스 (자동 동기화 · 토큰 절약용)',
      `> 기준일: ${db.now} | 내일: ${db.tomorrow}`,
      '',
      '## 🚀 진행 프로젝트 (id|코드|이름|상위|마감|진행%)',
      ...(db.projects.length
        ? db.projects.map((p) => `- ${p.id}|${p.code}|${p.name}|${p.parentId || '-'}|${p.due || '-'}|${p.progress}%`)
        : ['- 없음']),
      '',
      '## 🧭 영역 (id|이름)',
      ...(db.areas.length ? db.areas.map((a) => `- ${a.id}|${a.name}`) : ['- 없음']),
      '',
      '## 📚 자료 (id|이름)',
      ...(db.resources.length ? db.resources.map((r) => `- ${r.id}|${r.name}`) : ['- 없음']),
      '',
      '## 📝 오늘 추가된 카드 (전체 역할 T/M/R/S 포함 — id|제목|현재역할|소속PARA|다음행동|요약)',
      ...(db.todayAddedDocs && db.todayAddedDocs.length
        ? db.todayAddedDocs.map((d) => `- ${d.id}|${d.title}|${d.role}|${d.para || '미지정'}|${d.nextAction || '-'}|${d.snippet || '-'}`)
        : ['- 없음']),
      '',
      '## ☑️ 활성 할일 (id|제목|다음행동|기간/루틴|핵심|프로젝트ID)',
      ...(db.activeTasks.length
        ? db.activeTasks.map((t) => `- ${t.id}|${t.title}|${t.nextAction || '-'}|${t.routineBadge ? t.routineBadge : `${t.start || '-'}${t.end && t.end !== t.start ? `~${t.end}` : ''}${t.time ? ` ${t.time}` : ''}`}|${t.isCore ? '★' : '-'}|${(t.projects || []).join(',') || '-'}`)
        : ['- 없음']),
      '',
      '## 🗂️ 최근 자료(R/S) 카드 (id|제목|역할|소속PARA|요약)',
      ...(db.recentResources && db.recentResources.length
        ? db.recentResources.map((d) => `- ${d.id}|${d.title}|${d.role}|${d.para || '미지정'}|${d.snippet || '-'}`)
        : ['- 없음']),
      '',
      '## 📥 수신함 (id|제목|역할|요약)',
      ...(db.inbox.length
        ? db.inbox.map((d) => `- ${d.id}|${d.title}|${d.role}|${d.nextAction || d.snippet || '-'}`)
        : ['- 없음']),
      '',
      '## 🚀 프로젝트 미지정 활성 할일 (영역·자료만 있거나 프로젝트 미연결 — id|제목|역할|현재소속|다음행동|요약)',
      ...(db.projectUnassignedTasks && db.projectUnassignedTasks.length
        ? db.projectUnassignedTasks.map((d) => `- ${d.id}|${d.title}|${d.role}|${d.para || '미지정'}|${d.nextAction || '-'}|${d.snippet || '-'}`)
        : ['- 없음']),
      '',
      '## 📚 위키 미분류 자료 (프로젝트에 연결됐으나 자료(Resource) 미지정 — id|제목|연결프로젝트|요약)',
      ...(db.wikiUncatResources && db.wikiUncatResources.length
        ? db.wikiUncatResources.map((d) => `- ${d.id}|${d.title}|${d.projects || '-'}|${d.snippet || '-'}`)
        : ['- 없음']),
      '',
      extractMemorySection(existingText),
      '',
      extractEditHistorySection(existingText)
    ];
    return lines.join('\n');
  }

  // DB 변경이 없으면 기존 인덱스 문서를 그대로 재사용(재탐색 0회 + 프롬프트 캐시 극대화!)
  function getOrUpdateIndexDoc({ force = false, appendMemory = '', appendEditHistory = [] } = {}) {
    const Store = global.BrainStore;
    if (!Store || !Store.state?.fileSystem) return { doc: null, content: '', estTokens: 0, updated: false };

    const sig = computeDbSignature();
    let doc = findIndexDoc();
    let updated = false;
    const hasHistAppend = Array.isArray(appendEditHistory) && appendEditHistory.length > 0;

    if (!doc) {
      const root = Store.state.fileSystem;
      if (!Array.isArray(root.children)) root.children = [];
      let folder = root.children.find((c) => c.type === 'folder' && c.name === '일일 메모');
      if (!folder) {
        folder = Store.touchNode({ id: Store.genId(), type: 'folder', name: '일일 메모', icon: '📝', children: [] });
        root.children.unshift(folder);
      }
      if (!Array.isArray(folder.children)) folder.children = [];
      let seedText = '';
      if (hasHistAppend) {
        seedText = `${EDIT_HISTORY_HEADING}\n${appendEditHistory.slice(-MAX_EDIT_HISTORY_LINES).map((e) => `- ${e}`).join('\n')}`;
      }
      const content = buildCompactIndexMarkdown(seedText);
      doc = Store.touchNode({
        id: Store.genId(),
        type: 'doc',
        name: INDEX_DOC_NAME,
        icon: '🗂️',
        tag: '#AI인덱스 #세컨드브레인',
        customTags: ['AI인덱스', '세컨드브레인'],
        cardRole: 'S',
        cardKind: 'note',
        aiIndexSignature: sig,
        summary: content
      });
      folder.children.unshift(doc);
      const sbArea = Store.state.paraEntities?.find((e) => e && e.paraType === 'area' && String(e.name || '').trim() === '세컨드브레인');
      if (sbArea) {
        Store.addRelation({ sourceId: doc.id, targetId: sbArea.id, type: 'area', label: 'AI DB 인덱스' });
        Store.persistRelations?.();
      }
      Store.persistFS();
      updated = true;
    } else if (force || doc.aiIndexSignature !== sig || appendMemory || hasHistAppend) {
      let memSec = extractMemorySection(doc.summary || '');
      let histSec = extractEditHistorySection(doc.summary || '');
      const incomingMems = (Array.isArray(appendMemory) ? appendMemory : [appendMemory])
        .map((m) => String(m || '').trim())
        .filter(Boolean);
      if (incomingMems.length > 0) {
        const curMemLines = memSec
          .split('\n')
          .slice(1)
          .map((l) => l.trim())
          .filter((l) => l.startsWith('- ') && !l.includes('자주 쓰는 규칙을 자유롭게 적어두세요'));
        incomingMems.forEach((m) => {
          const line = `- ${m.replace(/^-\s*/, '')}`;
          if (!curMemLines.some((ex) => ex.toLowerCase() === line.toLowerCase())) {
            curMemLines.push(line);
          }
        });
        memSec = `${MEMORY_HEADING}\n${curMemLines.slice(-60).join('\n')}`;
      }
      if (hasHistAppend) {
        const existingLines = histSec
          .split('\n')
          .slice(1)
          .map((l) => l.trim())
          .filter((l) => l.startsWith('- ') && !l.includes('아직 기록된 수정 이력이 없습니다'));
        const nextLines = [...existingLines, ...appendEditHistory.map((e) => `- ${e}`)].slice(-MAX_EDIT_HISTORY_LINES);
        histSec = `${EDIT_HISTORY_HEADING}\n${nextLines.join('\n')}`;
      }
      doc.summary = buildCompactIndexMarkdown(`${memSec}\n\n${histSec}`);
      doc.aiIndexSignature = sig;
      Store.touchNode(doc);
      Store.persistFS();
      updated = true;
    }

    const content = String(doc.summary || '');
    const estTokens = Math.max(1, Math.round(content.length / 2.6));
    return { doc, content, estTokens, updated };
  }

  function getLongTermMemoryText() {
    const doc = findIndexDoc();
    if (!doc || !doc.summary) return '';
    const sec = extractMemorySection(doc.summary);
    const lines = sec
      .split('\n')
      .slice(1)
      .map((l) => l.trim())
      .filter((l) => l.startsWith('- ') && !l.includes('자주 쓰는 규칙을 자유롭게 적어두세요'));
    return lines.join('\n');
  }

  function esc(s) {
    return String(s ?? '')
      .replace(/&/g, '&amp;')
      .replace(/</g, '&lt;')
      .replace(/>/g, '&gt;')
      .replace(/"/g, '&quot;');
  }

  function getTodayYMD(offsetDays = 0) {
    const d = new Date();
    d.setDate(d.getDate() + offsetDays);
    return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`;
  }

  function loadManagerPref() {
    const settings = global.BrainStore?.state?.settings || {};
    let saved = {};
    try { saved = JSON.parse(localStorage.getItem(MANAGER_PREF_KEY) || '{}') || {}; } catch (_) {}
    try {
      const migKey = 'brainOS_mgr_default_35fl_v1';
      if (!localStorage.getItem(migKey)) {
        localStorage.setItem(migKey, '1');
        if (saved.model === 'gemini-4-neon') {
          saved.model = 'gemini-3.5-flash-lite';
          localStorage.setItem(MANAGER_PREF_KEY, JSON.stringify({ provider: saved.provider || 'gemini', model: saved.model }));
        }
      }
    } catch (_) {}
    let provider = saved.provider || settings.lastProvider || 'gemini';
    if (!SMART_PROVIDERS[provider]) provider = 'gemini';
    const models = SMART_PROVIDERS[provider].models;
    const model = models.some((m) => m.id === saved.model) ? saved.model : models[0].id;
    return { provider, model };
  }

  function saveManagerPref(provider, model) {
    try { localStorage.setItem(MANAGER_PREF_KEY, JSON.stringify({ provider, model })); } catch (_) {}
  }

  function getApiKeyForProvider(provider) {
    return String(global.BrainStore?.state?.settings?.apiKeys?.[provider] || '').trim();
  }

  function saveApiKeyForProvider(provider, key) {
    const Store = global.BrainStore;
    if (!Store || !Store.state?.settings) return;
    if (!Store.state.settings.apiKeys) Store.state.settings.apiKeys = {};
    Store.state.settings.apiKeys[provider] = String(key || '').trim();
    Store.state.settings.lastProvider = provider;
    Store.persistSettings?.();
  }

  function buildRichDbSnapshot() {
    const Store = global.BrainStore;
    if (!Store) return {};
    const todayStr = getTodayYMD(0);
    const weekday = ['일', '월', '화', '수', '목', '금', '토'][new Date().getDay()];

    const projects = Store.getParaEntities('project', { onlyActive: true })
      .filter((p) => getEntityAiVis(p) !== 'hidden')
      .map((p) => ({
        id: p.id,
        code: Store.getParaCode(p),
        name: p.name,
        parentId: p.parentProjectId || '',
        due: p.dueDate || p.endDate || '',
        progress: Number(p.progress || 0),
        aiVisibility: getEntityAiVis(p)
      }));
    const areas = Store.getParaEntities('area', { onlyActive: true })
      .filter((a) => getEntityAiVis(a) !== 'hidden')
      .map((a) => ({ id: a.id, name: a.name, aiVisibility: getEntityAiVis(a) }));
    const resources = Store.getParaEntities('resource', { onlyActive: true })
      .filter((r) => getEntityAiVis(r) !== 'hidden')
      .map((r) => ({ id: r.id, name: r.name, aiVisibility: getEntityAiVis(r) }));

    const allDocs = Store.collectAllNodes(Store.state.fileSystem)
      .filter((n) => n && n.type === 'doc' && getDocAiVis(n) !== 'hidden');
    const getNa = (d) => {
      if (getDocAiVis(d) === 'title-only') return '';
      const open = (Array.isArray(d.nextActions) ? d.nextActions : []).find((a) => a && !a.done && String(a.text || '').trim());
      return open ? String(open.text).trim() : '';
    };
    const packDoc = (d) => {
      const rels = Store.getRelationsForNode(d.id);
      return {
        id: d.id,
        title: String(d.name || '').replace(/\.md$/i, ''),
        role: Store.getCardRole(d),
        nextAction: getNa(d),
        start: d.startDate || '',
        end: d.endDate || '',
        time: d.startTime || d.coreTime || '',
        routineBadge: global.BrainViewEngine?.formatRoutineBadge?.(d) || '',
        isCore: Boolean(d.isTodayCore),
        projects: (rels.projects || []).map((x) => x.node).filter((p) => p && getEntityAiVis(p) !== 'hidden').map((p) => p.id)
      };
    };

    const activeTasks = allDocs
      .filter((d) => !d.completed && (Store.getCardRole(d) === 'T' || Store.getCardRole(d) === 'M'))
      .slice(0, 60)
      .map(packDoc);

    const inboxRaw = Store.getUnassignedNodes()
      .filter((n) => n && n.type === 'doc' && n.name !== INDEX_DOC_NAME && getDocAiVis(n) !== 'hidden');
    const inboxIdSet = new Set(inboxRaw.map((n) => n.id));
    const inbox = inboxRaw
      .slice(0, 80)
      .map((d) => {
        const vis = getDocAiVis(d);
        return {
          id: d.id,
          title: String(d.name || '').replace(/\.md$/i, ''),
          role: Store.getCardRole(d),
          nextAction: getNa(d),
          snippet: vis === 'title-only' ? '[제목만 공개]' : String(d.summary || '').replace(/\s+/g, ' ').trim().slice(0, 80)
        };
      });

    const activeProjIdSet = new Set(projects.map((p) => p.id));
    const describePara = (d) => {
      const rels = Store.getRelationsForNode(d.id);
      const parts = [];
      (rels.projects || []).forEach((x) => { if (x?.node && getEntityAiVis(x.node) !== 'hidden') parts.push(`P:${x.node.name}`); });
      (rels.areas || []).forEach((x) => { if (x?.node && getEntityAiVis(x.node) !== 'hidden') parts.push(`A:${x.node.name}`); });
      (rels.resources || []).forEach((x) => { if (x?.node && getEntityAiVis(x.node) !== 'hidden') parts.push(`R:${x.node.name}`); });
      return parts.join(',');
    };

    // 활성 프로젝트에 연결되지 않은 미완료 할일(T/M) — 영역·자료만 연결됐거나 비활성 프로젝트에만 연결된 카드 포함
    const projectUnassignedTasks = allDocs
      .filter((d) => {
        if (!d || d.name === INDEX_DOC_NAME || inboxIdSet.has(d.id) || d.completed) return false;
        const r = Store.getCardRole(d);
        if (r !== 'T' && r !== 'M') return false;
        const rels = Store.getRelationsForNode(d.id);
        const hasActiveProj = (rels.projects || []).some((x) => x.node?.type === 'para-entity' && activeProjIdSet.has(x.node.id));
        return !hasActiveProj;
      })
      .slice(0, 80)
      .map((d) => {
        const vis = getDocAiVis(d);
        return {
          id: d.id,
          title: String(d.name || '').replace(/\.md$/i, ''),
          role: Store.getCardRole(d),
          para: describePara(d),
          nextAction: getNa(d),
          snippet: vis === 'title-only' ? '[제목만 공개]' : String(d.summary || '').replace(/\s+/g, ' ').trim().slice(0, 70)
        };
      });

    // 나무위키상 '미분류 자료'로 등재되는 S/R 카드 (프로젝트 등에 연결됐지만 자료(Resource) 미연결)
    const wikiUncatResources = allDocs
      .filter((d) => {
        if (!d || d.name === INDEX_DOC_NAME || inboxIdSet.has(d.id)) return false;
        const r = Store.getCardRole(d);
        if (r !== 'S' && r !== 'R') return false;
        const rels = Store.getRelationsForNode(d.id);
        const hasRes = (rels.resources || []).some((x) => x.node?.type === 'para-entity');
        return !hasRes;
      })
      .slice(0, 80)
      .map((d) => {
        const rels = Store.getRelationsForNode(d.id);
        const projNames = (rels.projects || []).map((x) => x.node).filter((p) => p && getEntityAiVis(p) !== 'hidden').map((p) => p.name).join(',');
        const vis = getDocAiVis(d);
        return {
          id: d.id,
          title: String(d.name || '').replace(/\.md$/i, ''),
          role: Store.getCardRole(d),
          projects: projNames,
          snippet: vis === 'title-only' ? '[제목만 공개]' : String(d.summary || '').replace(/\s+/g, ' ').trim().slice(0, 70)
        };
      });

    const toYmdLocal = (ts) => {
      if (!ts) return '';
      if (global.BrainViewEngine?.toLocalYmd) return global.BrainViewEngine.toLocalYmd(ts);
      const dt = new Date(Number(ts));
      if (Number.isNaN(dt.getTime())) return '';
      return `${dt.getFullYear()}-${String(dt.getMonth() + 1).padStart(2, '0')}-${String(dt.getDate()).padStart(2, '0')}`;
    };

    const todayAddedDocs = allDocs
      .filter((d) => {
        if (!d || d.name === INDEX_DOC_NAME) return false;
        if (/\.md$/i.test(String(d.name || ''))) {
          const cMs = d.driveCreatedTime ? Date.parse(d.driveCreatedTime) : 0;
          const mMs = (d.driveModifiedTime || d.driveFile?.uploadedAt) ? Date.parse(d.driveModifiedTime || d.driveFile?.uploadedAt) : 0;
          if ((cMs && toYmdLocal(cMs) === todayStr) || (mMs && toYmdLocal(mMs) === todayStr)) return true;
        }
        if (d.createdAt && toYmdLocal(d.createdAt) === todayStr) return true;
        return d.dailyDate === todayStr;
      })
      .sort((a, b) => Math.max(Number(b.createdAt || 0), b.driveModifiedTime ? Date.parse(b.driveModifiedTime) : 0, Number(b.updatedAt || 0)) - Math.max(Number(a.createdAt || 0), a.driveModifiedTime ? Date.parse(a.driveModifiedTime) : 0, Number(a.updatedAt || 0)))
      .slice(0, 60)
      .map((d) => {
        const vis = getDocAiVis(d);
        return {
          id: d.id,
          title: String(d.name || '').replace(/\.md$/i, ''),
          role: Store.getCardRole(d),
          para: describePara(d),
          nextAction: getNa(d),
          snippet: vis === 'title-only' ? '[제목만 공개]' : String(d.summary || '').replace(/\s+/g, ' ').trim().slice(0, 80)
        };
      });
    const todayAddedIdSet = new Set(todayAddedDocs.map((d) => d.id));

    const recentResources = allDocs
      .filter((d) => {
        if (!d || d.name === INDEX_DOC_NAME || todayAddedIdSet.has(d.id) || inboxIdSet.has(d.id)) return false;
        const r = Store.getCardRole(d);
        return r === 'R' || r === 'S';
      })
      .sort((a, b) => Number(b.updatedAt || b.createdAt || 0) - Number(a.updatedAt || a.createdAt || 0))
      .slice(0, 45)
      .map((d) => {
        const vis = getDocAiVis(d);
        return {
          id: d.id,
          title: String(d.name || '').replace(/\.md$/i, ''),
          role: Store.getCardRole(d),
          para: describePara(d),
          snippet: vis === 'title-only' ? '[제목만 공개]' : String(d.summary || '').replace(/\s+/g, ' ').trim().slice(0, 70)
        };
      });

    return { now: `${todayStr} (${weekday})`, tomorrow: getTodayYMD(1), projects, areas, resources, todayAddedDocs, activeTasks, recentResources, inbox, projectUnassignedTasks, wikiUncatResources };
  }

  function collectUnclassifiedBuckets() {
    const Store = global.BrainStore;
    if (!Store || !Store.state?.fileSystem) {
      return { unassignedInbox: [], projectUnassignedTasks: [], wikiUncatDocs: [] };
    }
    const unassignedInbox = Store.getUnassignedNodes()
      .filter((n) => n && n.type === 'doc' && n.name !== INDEX_DOC_NAME && getDocAiVis(n) !== 'hidden');
    const unassignedIdSet = new Set(unassignedInbox.map((n) => n.id));
    const activeProjIdSet = new Set(
      (Store.getParaEntities('project', { onlyActive: true }) || [])
        .filter((p) => getEntityAiVis(p) !== 'hidden')
        .map((p) => p.id)
    );
    const allDocsList = Store.collectAllNodes(Store.state.fileSystem)
      .filter((n) => n && n.type === 'doc' && n.name !== INDEX_DOC_NAME && getDocAiVis(n) !== 'hidden');

    const projectUnassignedTasks = allDocsList.filter((d) => {
      if (unassignedIdSet.has(d.id) || d.completed) return false;
      const r = Store.getCardRole(d);
      if (r !== 'T' && r !== 'M') return false;
      const rels = Store.getRelationsForNode(d.id);
      const hasActiveProj = (rels.projects || []).some((x) => x.node?.type === 'para-entity' && activeProjIdSet.has(x.node.id));
      return !hasActiveProj;
    });

    const wikiUncatDocs = allDocsList.filter((d) => {
      if (unassignedIdSet.has(d.id)) return false;
      const r = Store.getCardRole(d);
      if (r !== 'S' && r !== 'R') return false;
      const rels = Store.getRelationsForNode(d.id);
      const hasRes = (rels.resources || []).some((x) => x.node?.type === 'para-entity');
      return !hasRes;
    });

    return { unassignedInbox, projectUnassignedTasks, wikiUncatDocs };
  }

  function extractJsonBlock(text) {
    const raw = String(text || '').trim();
    const fenced = raw.match(/```(?:json)?\s*([\s\S]*?)```/i);
    const candidate = fenced ? fenced[1].trim() : raw;
    const first = candidate.indexOf('{');
    const last = candidate.lastIndexOf('}');
    const slice = (first >= 0 && last > first) ? candidate.slice(first, last + 1) : candidate;
    try {
      return JSON.parse(slice);
    } catch (_) {
      const cleaned = slice
        .replace(/^\s*\/\/.*$/gm, '')
        .replace(/,\s*([}\]])/g, '$1');
      return JSON.parse(cleaned);
    }
  }

  async function callSmartLLM({ provider, model, apiKey, systemPrompt, messages }) {
    if (!apiKey) {
      throw new Error(`${SMART_PROVIDERS[provider]?.label || provider} API 키를 먼저 입력하고 저장해 주세요.`);
    }

    if (provider === 'gemini') {
      const cleanModel = String(model || 'gemini-3.5-flash-lite').replace(/^models\//i, '').trim();
      const url = `https://generativelanguage.googleapis.com/v1beta/models/${encodeURIComponent(cleanModel)}:generateContent?key=${encodeURIComponent(apiKey)}`;
      const contents = messages.map((m) => ({
        role: m.role === 'assistant' ? 'model' : 'user',
        parts: [{ text: m.content }]
      }));
      const res = await fetch(url, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          systemInstruction: { parts: [{ text: systemPrompt }] },
          contents,
          generationConfig: { responseMimeType: 'application/json', temperature: 0.3, maxOutputTokens: 8192 }
        })
      });
      const data = await res.json().catch(() => ({}));
      if (!res.ok) throw new Error(`[${cleanModel}] ${data?.error?.message || `Gemini HTTP ${res.status}`}`);
      const text = (data?.candidates?.[0]?.content?.parts || []).map((p) => p.text || '').join('');
      if (!text) throw new Error('Gemini 응답이 비어 있습니다.');
      return text;
    }

    if (provider === 'openai') {
      const res = await fetch('https://api.openai.com/v1/chat/completions', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${apiKey}` },
        body: JSON.stringify({
          model: model || 'gpt-4.1',
          temperature: 0.3,
          response_format: { type: 'json_object' },
          messages: [{ role: 'system', content: systemPrompt }, ...messages.map((m) => ({ role: m.role, content: m.content }))]
        })
      });
      const data = await res.json().catch(() => ({}));
      if (!res.ok) throw new Error(`[${model}] ${data?.error?.message || `OpenAI HTTP ${res.status}`}`);
      return data?.choices?.[0]?.message?.content || '';
    }

    if (provider === 'anthropic') {
      const res = await fetch('https://api.anthropic.com/v1/messages', {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          'x-api-key': apiKey,
          'anthropic-version': '2023-06-01',
          'anthropic-dangerous-direct-browser-access': 'true'
        },
        body: JSON.stringify({
          model: model || 'claude-sonnet-4-20250514',
          max_tokens: 4096,
          temperature: 0.3,
          system: systemPrompt,
          messages: messages.map((m) => ({ role: m.role, content: m.content }))
        })
      });
      const data = await res.json().catch(() => ({}));
      if (!res.ok) throw new Error(`[${model}] ${data?.error?.message || `Claude HTTP ${res.status}`}`);
      return (data?.content || []).filter((b) => b.type === 'text').map((b) => b.text).join('');
    }
    throw new Error(`지원하지 않는 AI 제공자: ${provider}`);
  }

  // Persistent conversational thread + 40-turn memory + rolling digest across reloads & Drive sync
  const CHAT_STATE_KEY = 'brainOS_ai_manager_chat_v2';
  let thread = [];
  let apiHistory = [];
  let rollingMemo = [];

  function loadPersistedChatState() {
    try {
      const raw = localStorage.getItem(CHAT_STATE_KEY);
      if (!raw) return;
      const p = JSON.parse(raw);
      if (Array.isArray(p.thread)) thread = p.thread.slice(-40);
      if (Array.isArray(p.apiHistory)) apiHistory = p.apiHistory.slice(-40);
      if (Array.isArray(p.rollingMemo)) rollingMemo = p.rollingMemo.slice(-24);
    } catch (_) {}
  }

  function savePersistedChatState() {
    try {
      const compactThread = thread.slice(-40).map((m) => ({
        id: m.id,
        role: m.role,
        model: m.model,
        text: String(m.text || '').slice(0, 6000),
        learnedMemory: m.learnedMemory || '',
        proposals: Array.isArray(m.proposals)
          ? m.proposals.map((pr) => ({
              id: pr.id,
              badge: pr.badge,
              title: pr.title,
              summary: pr.summary,
              reason: pr.reason,
              status: pr.status,
              logs: (pr.logs || []).slice(0, 20),
              actions: pr.status === 'pending' ? pr.actions : []
            }))
          : undefined
      }));
      localStorage.setItem(CHAT_STATE_KEY, JSON.stringify({
        updatedAt: Date.now(),
        thread: compactThread,
        apiHistory: apiHistory.slice(-40),
        rollingMemo: rollingMemo.slice(-24)
      }));
    } catch (_) {}
  }

  function pushApiHistoryEntry(role, content) {
    const clean = String(content || '').trim();
    if (!clean) return;
    apiHistory.push({ role, content: clean.slice(0, 2400) });
    // 40개 초과 시 오래된 대화 핵심을 rollingMemo에 압축 보관하여 장기 문맥 유지
    while (apiHistory.length > 40) {
      const old1 = apiHistory.shift();
      const old2 = apiHistory[0]?.role === 'assistant' ? apiHistory.shift() : null;
      if (old1?.role === 'user') {
        const uLine = String(old1.content || '').replace(/\s+/g, ' ').trim().slice(0, 90);
        const aLine = old2 ? String(old2.content || '').replace(/\s+/g, ' ').trim().slice(0, 120) : '';
        rollingMemo.push(`Q: ${uLine}${aLine ? ` → A: ${aLine}` : ''}`);
        if (rollingMemo.length > 24) rollingMemo = rollingMemo.slice(-24);
      }
    }
    savePersistedChatState();
  }

  loadPersistedChatState();

  let showSettingsBar = false;
  let showScheduleBar = false;
  let showInboxCleanBar = false;
  let inboxCleanOpts = {
    includeInbox: true,
    includeProjectUnassigned: true,
    includeWikiUncat: false,
    allowDelete: true,
    preferProjectForTasks: true,
    dualAssignResource: true,
    suggestRename: false,
    extraNote: ''
  };
  let isBusy = false;
  let busyStatusText = '';
  let isScheduleRunning = false;

  function buildInboxCleanPrompt(opts = inboxCleanOpts, buckets = null) {
    const b = buckets || collectUnclassifiedBuckets();
    const targetParts = [];
    if (opts.includeInbox) targetParts.push(`수신함 미분류(${b.unassignedInbox.length}건)`);
    if (opts.includeProjectUnassigned) targetParts.push(`프로젝트 미지정 할일(${b.projectUnassignedTasks.length}건)`);
    if (opts.includeWikiUncat) targetParts.push(`위키 미분류 자료(${b.wikiUncatDocs.length}건)`);

    const ruleParts = [];
    if (opts.allowDelete) ruleParts.push('쓸데없는 테스트·임시·빈 메모는 삭제(delete_doc) 제안');
    else ruleParts.push('삭제(delete_doc) 금지 — 모든 항목 분류만 진행');
    if (opts.preferProjectForTasks) ruleParts.push('할일(T/M) 카드는 반드시 활성 프로젝트(project)에 우선 배정');
    if (opts.dualAssignResource) ruleParts.push('자료(S/R) 카드는 프로젝트와 자료(Resource)에 동시 배정');
    if (opts.suggestRename) ruleParts.push('모호한 카드 제목은 더 명확한 새 제목(newTitle)도 함께 제안');

    const lines = [
      `[수신함·미분류 맞춤 정리 요청]`,
      `- 정리 대상: ${targetParts.join(', ') || '미선택'}`,
      `- 처리 기준: ${ruleParts.join(' / ')} (새 할일 중복 생성 금지)`
    ];
    const extra = String(opts.extraNote || '').trim();
    if (extra) lines.push(`- 추가 요청: ${extra}`);
    return lines.join('\n');
  }

  function loadScheduledTasks() {
    try {
      const raw = localStorage.getItem(SCHEDULED_TASKS_KEY);
      const arr = raw ? JSON.parse(raw) : [];
      return Array.isArray(arr) ? arr : [];
    } catch (_) {
      return [];
    }
  }

  function saveScheduledTasks(list) {
    try {
      localStorage.setItem(SCHEDULED_TASKS_KEY, JSON.stringify(Array.isArray(list) ? list : []));
    } catch (_) {}
  }

  function addScheduledTask({ runAtDate, runAtTime = '09:00', repeat = 'once', prompt = '' }) {
    const cleanPrompt = String(prompt || '').trim();
    const cleanDate = String(runAtDate || getTodayYMD(0)).trim();
    const cleanTime = String(runAtTime || '09:00').trim() || '09:00';
    if (!cleanPrompt || !cleanDate) return null;
    const list = loadScheduledTasks();
    const item = {
      id: `aisch_${Date.now()}_${Math.random().toString(36).slice(2, 6)}`,
      runAtDate: cleanDate,
      runAtTime: cleanTime,
      repeat: ['once', 'daily', 'weekly'].includes(repeat) ? repeat : 'once',
      prompt: cleanPrompt,
      autoConfirm: true,
      status: 'pending',
      lastRunAt: 0,
      lastLog: ''
    };
    list.unshift(item);
    saveScheduledTasks(list);
    return item;
  }

  function advanceDateYmd(ymd, deltaDays) {
    const m = String(ymd || '').match(/^(\d{4})-(\d{2})-(\d{2})$/);
    if (!m) return getTodayYMD(deltaDays);
    const d = new Date(Number(m[1]), Number(m[2]) - 1, Number(m[3]) + deltaDays);
    return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`;
  }

  function isScheduleDueNow(item) {
    if (!item || item.status !== 'pending' || !item.runAtDate) return false;
    const [y, mo, da] = String(item.runAtDate).split('-').map(Number);
    const [hh, mm] = String(item.runAtTime || '09:00').split(':').map(Number);
    if (!y || !mo || !da) return false;
    const targetMs = new Date(y, mo - 1, da, Number.isFinite(hh) ? hh : 9, Number.isFinite(mm) ? mm : 0, 0).getTime();
    return Date.now() >= targetMs;
  }

  async function executeScheduledTaskAuto(jobId, { manualTrigger = false } = {}) {
    if (isScheduleRunning) return false;
    const list = loadScheduledTasks();
    const job = list.find((x) => x.id === jobId);
    if (!job) return false;

    const curPref = loadManagerPref();
    const isLocal = curPref.provider === 'local';
    const apiKey = isLocal ? '' : getApiKeyForProvider(curPref.provider);
    if (!isLocal && !apiKey) {
      job.lastLog = '⚠️ API 키가 설정되지 않아 자동 실행을 건너뛰었습니다.';
      saveScheduledTasks(list);
      if (modalEl && modalEl.style.display === 'flex') renderModalUi();
      return false;
    }

    isScheduleRunning = true;
    try {
      const res = await requestProposals(job.prompt, { provider: curPref.provider, model: curPref.model, apiKey });
      const prop = (res?.proposals || [])[0] || null;
      let execLogs = [];
      if (prop && Array.isArray(prop.actions) && prop.actions.length > 0) {
        const execRes = executeActions(prop.actions);
        execLogs = execRes.logs || [];
      }
      job.lastRunAt = Date.now();
      job.lastLog = execLogs.length > 0
        ? `✅ 무컨펌 자동 실행 완료 (${execLogs.length}건): ${execLogs.slice(0, 3).join(' · ')}`
        : `✅ 자동 응답 완료: ${String(res?.reply || '').slice(0, 80)}`;

      if (!manualTrigger) {
        if (job.repeat === 'daily') {
          job.runAtDate = advanceDateYmd(job.runAtDate, 1);
          while (isScheduleDueNow(job)) job.runAtDate = advanceDateYmd(job.runAtDate, 1);
          job.status = 'pending';
        } else if (job.repeat === 'weekly') {
          job.runAtDate = advanceDateYmd(job.runAtDate, 7);
          while (isScheduleDueNow(job)) job.runAtDate = advanceDateYmd(job.runAtDate, 7);
          job.status = 'pending';
        } else {
          job.status = 'done';
        }
      }
      saveScheduledTasks(list);

      thread.push({
        id: `sch_run_${Date.now()}`,
        role: 'ai',
        model: `⏰ 예약 자동 실행 (${job.runAtDate} ${job.runAtTime})`,
        text: `[예약 명령] ${job.prompt}\n\n${res?.reply || ''}`,
        proposals: prop ? [{ ...prop, status: 'accepted', logs: execLogs }] : []
      });
      if (modalEl && modalEl.style.display === 'flex') renderModalUi();
      return true;
    } catch (err) {
      job.lastRunAt = Date.now();
      job.lastLog = `⚠️ 자동 실행 오류: ${err?.message || String(err)}`;
      if (!manualTrigger && job.repeat === 'once') job.status = 'error';
      saveScheduledTasks(list);
      if (modalEl && modalEl.style.display === 'flex') renderModalUi();
      return false;
    } finally {
      isScheduleRunning = false;
    }
  }

  async function checkAndRunDueSchedules() {
    if (isScheduleRunning || isBusy) return;
    const list = loadScheduledTasks();
    const due = list.find(isScheduleDueNow);
    if (due) {
      await executeScheduledTaskAuto(due.id, { manualTrigger: false });
    }
  }

  const CLASSIFY_OPS = new Set([
    'assign_para', 'assign_project', 'assign_area', 'assign_resource',
    'link_project', 'link_resource', 'move_to_project', 'classify', 'move_doc'
  ]);
  const DELETE_OPS = new Set(['delete_doc', 'delete_task', 'remove_doc', 'remove_task', 'delete']);
  const RENAME_OPS = new Set(['rename_doc', 'rename_task', 'rename_card', 'update_title']);
  const EDITABLE_CARD_OPS = new Set(['rename_doc', 'rename_task', 'rename_card', 'update_title', 'update_task', 'update_doc', 'create_task', 'create_resource_doc']);

  function isClassificationAction(act) {
    const op = String(act?.op || '').trim().toLowerCase();
    return CLASSIFY_OPS.has(op) || DELETE_OPS.has(op);
  }

  function isEditableCardAction(act) {
    const op = String(act?.op || '').trim().toLowerCase();
    return EDITABLE_CARD_OPS.has(op);
  }

  function isClassificationProposal(prop) {
    if (!prop || !Array.isArray(prop.actions) || prop.actions.length === 0) return false;
    return prop.actions.some((a) => isClassificationAction(a) || isEditableCardAction(a));
  }

  function getActionCategoryKey(act) {
    const op = String(act?.op || '').trim().toLowerCase();
    if (DELETE_OPS.has(op)) return 'delete';
    if (op === 'assign_area') return 'area';
    if (op === 'assign_resource' || op === 'link_resource') return 'resource';
    if (act?.areaName || act?.areaId) return 'area';
    if (act?.resourceName || act?.resourceId) return 'resource';
    const raw = String(act?.paraType || '').trim().toLowerCase();
    if (raw === 'area' || raw === 'areas' || raw === 'a' || raw.includes('영역')) return 'area';
    if (raw === 'resource' || raw === 'resources' || raw === 'r' || raw === 's' || raw.includes('자료') || raw.includes('리소스')) return 'resource';
    if (raw === 'archive' || raw === 'archives' || raw.includes('보관') || raw.includes('아카이브')) return 'archive';
    return 'project';
  }

  function getActionTargetName(act) {
    return String(act?.paraName || act?.projectName || act?.areaName || act?.resourceName || act?.targetName || '').trim();
  }

  function formatTargetsSummary(act) {
    if (!act) return '-';
    if (act._isDelete || DELETE_OPS.has(String(act.op || '').trim().toLowerCase())) return '삭제';
    const catNames = { project: '프로젝트', area: '영역', resource: '자료' };
    const list = Array.isArray(act._targets) ? act._targets.filter((t) => t && t.paraName) : [];
    if (list.length === 0) return '미지정';
    return list.map((t) => `${catNames[t.paraType] || t.paraType}(${t.paraName})`).join(' + ');
  }

  function normalizeActionForDraft(act) {
    if (!act || typeof act !== 'object') return act;
    const copy = { ...act };
    if (typeof copy._checked !== 'boolean') copy._checked = !copy._fallback;
    if (isClassificationAction(copy)) {
      const cat = getActionCategoryKey(copy);
      const isDel = cat === 'delete' || Boolean(copy._isDelete);
      copy._isDelete = isDel;
      if (!Array.isArray(copy._targets)) {
        const targets = [];
        const addTarget = (pType, pId, pName) => {
          const rawT = String(pType || '').trim().toLowerCase();
          const normT = rawT.includes('영역') || rawT === 'area' ? 'area' : (rawT.includes('자료') || rawT === 'resource' || rawT === 'r' || rawT === 's' ? 'resource' : 'project');
          const cleanName = String(pName || '').trim();
          const cleanId = String(pId || '').trim();
          if (!cleanName && !cleanId) return;
          if (targets.some((x) => x.paraType === normT && x.paraName.toLowerCase() === cleanName.toLowerCase())) return;
          targets.push({ paraType: normT, paraId: cleanId, paraName: cleanName });
        };
        if (!isDel) {
          if (Array.isArray(copy.targets) && copy.targets.length > 0) {
            copy.targets.forEach((t) => {
              if (t && typeof t === 'object') addTarget(t.paraType || t.type, t.paraId || t.id, t.paraName || t.name);
            });
          } else {
            // archive는 선택지에서 제외 (자료로 변환)
            const cleanType = (cat === 'project' || cat === 'area' || cat === 'resource') ? cat : 'resource';
            const tName = getActionTargetName(copy);
            addTarget(cleanType, copy.paraId, tName);
            if (copy.projectName && cleanType !== 'project') addTarget('project', copy.projectId, copy.projectName);
            if (copy.areaName && cleanType !== 'area') addTarget('area', copy.areaId, copy.areaName);
            if (copy.resourceName && cleanType !== 'resource') addTarget('resource', copy.resourceId, copy.resourceName);
          }
        }
        copy._targets = targets;
      }
      if (isDel) {
        copy.op = 'delete_doc';
      } else {
        copy.op = 'assign_para';
        if (copy._targets.length === 0) copy._targets.push({ paraType: 'project', paraId: '', paraName: '' });
        copy.paraType = copy._targets[0].paraType;
        copy.paraName = copy._targets[0].paraName;
        copy.paraId = copy._targets[0].paraId || '';
      }
      if (!copy._origCaptured) {
        copy._origCaptured = true;
        copy._origSummary = formatTargetsSummary(copy);
        copy._origNewTitle = String(copy.newTitle || '').trim();
      }
      if (copy.newTitle && String(copy.newTitle).trim()) {
        copy._showTitleEdit = true;
      }
    } else if (isEditableCardAction(copy)) {
      const op = String(copy.op || '').trim().toLowerCase();
      if (RENAME_OPS.has(op)) {
        copy.op = 'rename_doc';
        copy.newTitle = String(copy.newTitle || copy.title || '').trim();
      } else if (op === 'update_task' || op === 'update_doc') {
        if (!copy.newTitle && copy.title && copy.docTitle && copy.title !== copy.docTitle) {
          copy.newTitle = String(copy.title).trim();
        } else if (!copy.newTitle && copy.title && !copy.docTitle) {
          copy.newTitle = String(copy.title).trim();
        }
      }
      if (!copy._origCaptured) {
        copy._origCaptured = true;
        copy._origTitle = String(copy.docTitle || copy.title || '').replace(/\.md$/i, '').trim();
        copy._origNewTitle = String(copy.newTitle || copy.title || '').replace(/\.md$/i, '').trim();
        copy._origNextAction = String(copy.nextAction || '').trim();
      }
    }
    return copy;
  }

  function isInboxClassifyRequest(promptText) {
    const t = String(promptText || '').trim();
    if (!t) return false;
    // 역할 전환(자료→할일), 다음행동 작성, 제목 변경, 날짜·시간 입력, 내용 읽기, 오늘 등록/추가 항목 변환 요청은 일반 AI 엔진으로 처리
    const isTransformOrEditReq = /(할일로|자료로|바꿔|전환|변경|다음\s*행동|다음행동|제목\s*(수정|변경|다듬)|이름\s*바꿔|오늘\s*(추가|등록|만든|올린)|내용\s*읽|날짜|시간\s*입력)/i.test(t);
    if (isTransformOrEditReq) return false;
    // 수신함·미분류·프로젝트 미지정·지정안된·위키 미분류 전수 분류 요청일 때 병렬 배치 가동
    const hasInboxWord = /(수신함|미분류|미지정|지정\s*안\s*된|지정안된|프로젝트\s*(없|미지정|안\s*된|안된|비어)|안\s*묶인|인박스|inbox|위키\s*미분류)/i.test(t);
    const hasActionWord = /(정리|분류|배정|초안|전수|일괄|삭제|처리)/i.test(t);
    return hasInboxWord && hasActionWord;
  }

  function extractTargetDateRange(promptStr, historyList = []) {
    const pad2 = (n) => String(n).padStart(2, '0');
    const shiftYmd = (baseYmd, deltaDays) => {
      const [y, m, d] = baseYmd.split('-').map(Number);
      const dt = new Date(y, m - 1, d + deltaDays);
      return `${dt.getFullYear()}-${pad2(dt.getMonth() + 1)}-${pad2(dt.getDate())}`;
    };
    const parseOne = (text) => {
      const s = String(text || '').trim();
      if (!s) return null;
      const todayYmd = getTodayYMD(0);
      const curYear = Number(todayYmd.slice(0, 4)) || new Date().getFullYear();

      // 1) Explicit range: "12월 5일~7일", "12월 5일부터 6일까지", "12/5~12/7"
      const koRange = s.match(/(\d{1,2})\s*월\s*(\d{1,2})\s*일\s*(?:~|-|부터)\s*(?:(\d{1,2})\s*월\s*)?(\d{1,2})\s*일/);
      if (koRange) {
        const m1 = Number(koRange[1]), d1 = Number(koRange[2]);
        const m2 = koRange[3] ? Number(koRange[3]) : m1, d2 = Number(koRange[4]);
        if (m1 >= 1 && m1 <= 12 && d1 >= 1 && d1 <= 31 && m2 >= 1 && m2 <= 12 && d2 >= 1 && d2 <= 31) {
          const st = `${curYear}-${pad2(m1)}-${pad2(d1)}`;
          const en = `${curYear}-${pad2(m2)}-${pad2(d2)}`;
          return st <= en ? { start: st, end: en, label: `${st} ~ ${en}` } : { start: en, end: st, label: `${en} ~ ${st}` };
        }
      }
      const slRange = s.match(/(\d{1,2})\/(\d{1,2})\s*(?:~|-|부터)\s*(?:(\d{1,2})\/)?(\d{1,2})/);
      if (slRange) {
        const m1 = Number(slRange[1]), d1 = Number(slRange[2]);
        const m2 = slRange[3] ? Number(slRange[3]) : m1, d2 = Number(slRange[4]);
        if (m1 >= 1 && m1 <= 12 && d1 >= 1 && d1 <= 31 && m2 >= 1 && m2 <= 12 && d2 >= 1 && d2 <= 31) {
          const st = `${curYear}-${pad2(m1)}-${pad2(d1)}`;
          const en = `${curYear}-${pad2(m2)}-${pad2(d2)}`;
          return st <= en ? { start: st, end: en, label: `${st} ~ ${en}` } : { start: en, end: st, label: `${en} ~ ${st}` };
        }
      }

      // 2) Relative ranges: 이번 주 / 지난 주 / 다음 주 / 최근 N일
      const recentN = s.match(/최근\s*(\d{1,2})\s*일/);
      if (recentN) {
        const n = Math.max(1, Math.min(31, Number(recentN[1])));
        const st = shiftYmd(todayYmd, -(n - 1));
        return { start: st, end: todayYmd, label: `최근 ${n}일 (${st} ~ ${todayYmd})` };
      }
      if (/(이번\s*주|금주)/.test(s)) {
        const nowD = new Date();
        const dow = nowD.getDay();
        const monOff = dow === 0 ? -6 : (1 - dow);
        const st = shiftYmd(todayYmd, monOff);
        const en = shiftYmd(st, 6);
        return { start: st, end: en, label: `이번 주 (${st} ~ ${en})` };
      }
      if (/(지난\s*주|저번\s*주|전주)/.test(s)) {
        const nowD = new Date();
        const dow = nowD.getDay();
        const monOff = (dow === 0 ? -6 : (1 - dow)) - 7;
        const st = shiftYmd(todayYmd, monOff);
        const en = shiftYmd(st, 6);
        return { start: st, end: en, label: `지난 주 (${st} ~ ${en})` };
      }
      if (/(다음\s*주|차주)/.test(s)) {
        const nowD = new Date();
        const dow = nowD.getDay();
        const monOff = (dow === 0 ? -6 : (1 - dow)) + 7;
        const st = shiftYmd(todayYmd, monOff);
        const en = shiftYmd(st, 6);
        return { start: st, end: en, label: `다음 주 (${st} ~ ${en})` };
      }

      // 3) Single dates
      const iso = s.match(/(\d{4})[-./](\d{1,2})[-./](\d{1,2})/);
      if (iso) {
        const ymd = `${iso[1]}-${pad2(Number(iso[2]))}-${pad2(Number(iso[3]))}`;
        return { start: ymd, end: ymd, label: ymd };
      }
      const ko = s.match(/(?:^|[^\d])(\d{1,2})\s*월\s*(\d{1,2})\s*일/);
      if (ko) {
        const mo = Number(ko[1]), da = Number(ko[2]);
        if (mo >= 1 && mo <= 12 && da >= 1 && da <= 31) {
          const ymd = `${curYear}-${pad2(mo)}-${pad2(da)}`;
          return { start: ymd, end: ymd, label: ymd };
        }
      }
      const slash = s.match(/(?:^|[\s(])(\d{1,2})\/(\d{1,2})(?:[\s)]|$)/);
      if (slash) {
        const mo = Number(slash[1]), da = Number(slash[2]);
        if (mo >= 1 && mo <= 12 && da >= 1 && da <= 31) {
          const ymd = `${curYear}-${pad2(mo)}-${pad2(da)}`;
          return { start: ymd, end: ymd, label: ymd };
        }
      }
      if (/(오늘|금일|당일)/.test(s)) return { start: todayYmd, end: todayYmd, label: todayYmd };
      if (/(그저께|그제)/.test(s)) { const y = getTodayYMD(-2); return { start: y, end: y, label: y }; }
      if (/(어제|작일)/.test(s)) { const y = getTodayYMD(-1); return { start: y, end: y, label: y }; }
      if (/내일/.test(s)) { const y = getTodayYMD(1); return { start: y, end: y, label: y }; }
      return null;
    };

    const direct = parseOne(promptStr);
    if (direct) return direct;
    // 후속 질문/정정("출발시간 기준", "시간순 정렬", "카드는 그게 전부야?", "응" 등)이면 최근 10개 대화에서 날짜 문맥 이어받기
    const isShortOrFollowUp = String(promptStr || '').length <= 52 || /^(아니|그거|걔네|다시|기준|정렬|출발|시간|전부|더|자세|응|ㅇㅇ|네|그럼|그래서|맞아)/.test(String(promptStr || '').trim());
    if (isShortOrFollowUp && Array.isArray(historyList) && historyList.length > 0) {
      for (let i = historyList.length - 1; i >= Math.max(0, historyList.length - 10); i--) {
        if (historyList[i]?.role === 'user') {
          const prevRange = parseOne(historyList[i].content);
          if (prevRange) return prevRange;
        }
      }
    }
    return null;
  }

  function buildContextualSearchQuery(userPrompt, historyList = []) {
    const cur = String(userPrompt || '').trim();
    if (!Array.isArray(historyList) || historyList.length === 0) return cur;
    const isFollowUp = cur.length <= 48 || /(그거|걔네|이거|저거|다시|기준|정렬|전부|자세히|아니|말고|바꿔|추가|삭제|응|ㅇㅇ|왜|몇|뭐)/.test(cur);
    if (!isFollowUp) return cur;
    const prevUsers = [];
    for (let i = historyList.length - 1; i >= 0 && prevUsers.length < 3; i--) {
      if (historyList[i]?.role === 'user' && historyList[i].content) {
        prevUsers.push(String(historyList[i].content).slice(0, 120));
      }
    }
    return prevUsers.length ? `${cur} ${prevUsers.join(' ')}` : cur;
  }

  function buildStatusBoardSummaryBlock(allDocs = []) {
    const Store = global.BrainStore;
    if (!Store || !Array.isArray(allDocs)) return '';
    const todayStr = getTodayYMD(0);
    const doing = [];
    const blocked = [];
    const overdue = [];
    allDocs.forEach((d) => {
      if (!d || d.name === INDEX_DOC_NAME) return;
      const role = Store.getCardRole(d);
      if (role !== 'T' && role !== 'M') return;
      const st = Store.getDocStatus ? Store.getDocStatus(d) : (d.completed ? 'done' : 'todo');
      const title = String(d.name || '').replace(/\.md$/i, '');
      const rels = Store.getRelationsForNode(d.id);
      const proj = (rels.projects || []).find((x) => x?.node && getEntityAiVis(x.node) !== 'hidden')?.node?.name || '';
      const nas = Array.isArray(d.nextActions) ? d.nextActions : [];
      const doneNa = nas.filter((a) => a && a.done).length;
      const prog = nas.length ? ` (${doneNa}/${nas.length})` : '';
      const due = d.endDate || '';
      const entry = `[${d.id}] "${title}"${proj ? ` [${proj}]` : ''}${due ? ` 마감:${due}` : ''}${prog}${d.assignedAgent ? ` 담당:${d.assignedAgent}` : ''}`;
      if (st === 'doing') doing.push(entry);
      else if (st === 'blocked') blocked.push(`${entry}${d.blockedReason ? ` | 막힌이유: ${d.blockedReason}` : ''}`);
      if (st !== 'done' && due && due < todayStr) overdue.push(`${entry} (상태:${st})`);
    });
    if (doing.length === 0 && blocked.length === 0 && overdue.length === 0) return '';
    return [
      '=== 📌 진행 상태 보드 실시간 현황 ===',
      `• 진행 중 (${doing.length}건): ${doing.slice(0, 18).join(' / ') || '없음'}`,
      `• 막힘 (${blocked.length}건): ${blocked.slice(0, 15).join(' / ') || '없음'}`,
      overdue.length ? `• 마감 지연 (${overdue.length}건): ${overdue.slice(0, 12).join(' / ')}` : ''
    ].filter(Boolean).join('\n');
  }

  function buildDateActivityBlock(dateRange, allDocs = [], restrictedDocs = []) {
    const Store = global.BrainStore;
    if (!Store || !dateRange || !dateRange.start) return '';
    const startYmd = dateRange.start;
    const endYmd = dateRange.end || startYmd;
    const inRange = (ymd) => Boolean(ymd && ymd >= startYmd && ymd <= endYmd);
    const toYmdLocal = (ts) => {
      if (!ts) return '';
      if (global.BrainViewEngine?.toLocalYmd) return global.BrainViewEngine.toLocalYmd(ts);
      const dt = new Date(Number(ts));
      if (Number.isNaN(dt.getTime())) return '';
      return `${dt.getFullYear()}-${String(dt.getMonth() + 1).padStart(2, '0')}-${String(dt.getDate()).padStart(2, '0')}`;
    };
    const fmtHm = (ts) => {
      if (!ts) return '';
      const dt = new Date(Number(ts));
      if (Number.isNaN(dt.getTime())) return '';
      return `${String(dt.getHours()).padStart(2, '0')}:${String(dt.getMinutes()).padStart(2, '0')}`;
    };
    const checkDocDateTags = (d) => {
      const tags = [];
      const cYmd = d.createdAt ? toYmdLocal(d.createdAt) : '';
      const uYmd = d.updatedAt ? toYmdLocal(d.updatedAt) : '';
      const doneYmd = d.completedAt ? toYmdLocal(d.completedAt) : '';
      const dYmd = String(d.dailyDate || '').slice(0, 10);
      const sYmd = String(d.startDate || '').slice(0, 10);
      const eYmd = String(d.endDate || sYmd).slice(0, 10);
      if (inRange(cYmd) || inRange(dYmd)) tags.push(`등록:${cYmd || dYmd}${d.createdAt ? ` ${fmtHm(d.createdAt)}` : ''}`);
      if (inRange(uYmd) && uYmd !== cYmd) tags.push(`수정:${uYmd} ${fmtHm(d.updatedAt)}`);
      if (inRange(doneYmd)) tags.push(`완료:${doneYmd} ${fmtHm(d.completedAt)}`);
      if (sYmd && sYmd <= endYmd && (eYmd || sYmd) >= startYmd) {
        tags.push(`일정:${sYmd}${eYmd && eYmd !== sYmd ? `~${eYmd}` : ''}`);
      }
      return tags;
    };

    const matchedOpen = [];
    allDocs.forEach((d) => {
      if (!d || d.name === INDEX_DOC_NAME) return;
      const tags = checkDocDateTags(d);
      if (tags.length > 0) {
        const schedStart = String(d.startTime || d.coreTime || '').trim();
        const sortKey = `${String(d.startDate || d.dailyDate || startYmd).slice(0, 10)}_${schedStart || '99:99'}`;
        matchedOpen.push({ doc: d, tags, schedStart, sortKey, sortTs: Number(d.updatedAt || d.createdAt || d.completedAt || 0) });
      }
    });
    // 실제 일정 날짜·시각(⏰일정시간) 오름차순 우선 정렬, 미지정은 뒤쪽
    matchedOpen.sort((a, b) => a.sortKey.localeCompare(b.sortKey) || (b.sortTs - a.sortTs));

    const matchedLocked = [];
    restrictedDocs.forEach((d) => {
      if (!d || d.name === INDEX_DOC_NAME) return;
      if (getDocAiVis(d) !== 'hidden' && !d.isLocalOnly) return;
      const tags = checkDocDateTags(d);
      if (tags.length > 0) matchedLocked.push({ doc: d, tags });
    });

    const dayLogs = (Array.isArray(Store.state?.changeLogs) ? Store.state.changeLogs : [])
      .filter((lg) => {
        if (!lg) return false;
        const y = lg.ymd || (lg.ts ? toYmdLocal(lg.ts) : '');
        return inRange(y);
      })
      .slice(0, 70);

    // 저장된 네이버 일정 루트 경유지(있을 경우)
    let routeLines = [];
    try {
      const extraRaw = localStorage.getItem('brainOS_naver_route_extra_v1');
      if (extraRaw) {
        const extras = JSON.parse(extraRaw);
        if (Array.isArray(extras)) {
          extras.forEach((st) => {
            const sy = String(st?.date || getTodayYMD(0)).slice(0, 10);
            if (inRange(sy)) {
              routeLines.push(`- ${sy} ⏰${st.time || '미지정'} "${st.title || st.address}" | 📍${st.address || ''}`);
            }
          });
        }
      }
    } catch (_) {}

    if (matchedOpen.length === 0 && matchedLocked.length === 0 && dayLogs.length === 0 && routeLines.length === 0) {
      return `=== 📅 ${dateRange.label} 전체 활동 및 등록 카드 조회 결과 ===\n- 해당 기간에 생성·수정·완료·일정 등록된 공개 카드 및 변경 이력이 없습니다.`;
    }

    const lines = [
      `=== 📅 ${dateRange.label} 전체 활동 및 등록 카드 전수 목록 (공개 카드 ${matchedOpen.length}건${matchedLocked.length > 0 ? ` · 🔒비공개 ${matchedLocked.length}건` : ''} · 변경이력 ${dayLogs.length}건) ===`,
      '(핵심 규칙1: "⏰일정시간"이 실제 출발·진행 시각입니다. "등록/수정/완료"는 카드 기록 타임스탬프일 뿐이므로 절대 출발시간으로 착각하지 마세요! ⏰일정시간이 미지정이면 솔직히 "출발/일정 시간 미지정"이라고 알려주세요.)',
      '(핵심 규칙2: 아래 목록은 이미 ⏰일정시간 오름차순으로 정렬되어 있습니다. 빠짐없이 프로젝트·주제별로 깔끔하게 요약해 주세요.)'
    ];

    matchedOpen.slice(0, 120).forEach(({ doc, tags, schedStart }) => {
      const title = String(doc.name || '').replace(/\.md$/i, '');
      const role = Store.getCardRole(doc);
      const vis = getDocAiVis(doc);
      const st = Store.getDocStatus ? Store.getDocStatus(doc) : (doc.completed ? 'done' : 'todo');
      const rels = Store.getRelationsForNode(doc.id);
      const proj = (rels.projects || []).find((x) => x?.node && getEntityAiVis(x.node) !== 'hidden')?.node?.name || '';
      const area = (rels.areas || []).find((x) => x?.node && getEntityAiVis(x.node) !== 'hidden')?.node?.name || '';
      const schedEnd = String(doc.endTime || '').trim();
      const schedTimeStr = schedStart ? `${schedStart}${schedEnd ? `~${schedEnd}` : ''}` : '미지정';
      const loc = global.BrainRouteWidget?.extractLocationFromDoc
        ? global.BrainRouteWidget.extractLocationFromDoc(doc)
        : String(doc.location || '').trim();
      const snippet = vis === 'title-only'
        ? '[제목만 공개]'
        : String(doc.summary || '').replace(/data:image\/[^)\s]+/gi, '[이미지]').replace(/\s+/g, ' ').trim().slice(0, 140);
      lines.push(
        `- [${doc.id}] "${title}" | ⏰일정시간:${schedTimeStr}${loc ? ` | 📍장소:${loc}` : ''} | 역할:${role} | 상태:${st}${st === 'blocked' && doc.blockedReason ? `(${doc.blockedReason})` : ''} | ${tags.join(',')}${proj ? ` | 프로젝트:${proj}` : (area ? ` | 영역:${area}` : ' | 미분류')}${snippet ? ` | 내용:${snippet}` : ''}`
      );
    });
    if (matchedOpen.length > 120) {
      lines.push(`... 외 ${matchedOpen.length - 120}건 더 있음`);
    }

    if (routeLines.length > 0) {
      lines.push(`\n[🗺️ ${dateRange.label} 저장된 일정 루트 경유지 (${routeLines.length}건)]`, ...routeLines);
    }

    if (matchedLocked.length > 0) {
      lines.push(`\n[🔒 ${dateRange.label} 보안/비공개 카드 ${matchedLocked.length}건 (본문 미공개 · 필요 시 request_temp_read 요청 가능)]`);
      matchedLocked.slice(0, 30).forEach(({ doc, tags }) => {
        lines.push(`- [${doc.id}] "${String(doc.name || '').replace(/\.md$/i, '')}" (${tags.join(',')})`);
      });
    }

    if (dayLogs.length > 0) {
      lines.push(`\n[📝 ${dateRange.label} 일별 변경 이력 (${dayLogs.length}건)]`);
      dayLogs.forEach((lg) => {
        const hm = lg.ts ? fmtHm(lg.ts) : '';
        lines.push(`- ${lg.ymd || ''} ${hm ? `${hm} ` : ''}[${lg.category || 'log'}${lg.projectName ? `/${lg.projectName}` : ''}] ${String(lg.message || '').slice(0, 140)}`);
      });
    }

    return lines.join('\n');
  }

  // 한국어 복합어("밥신청카드들에" -> "밥신청") 및 조사/접미사를 반복 제거해 핵심 검색 키워드 추출
  function extractCleanSearchKeywords(promptStr) {
    const raw = String(promptStr || '');
    const exactPhrases = [];
    const parenRe = /\(([^()]{1,24})\)|"([^"]{1,30})"|'([^']{1,30})'|\[([^\[\]]{1,24})\]/g;
    let m;
    while ((m = parenRe.exec(raw)) !== null) {
      const inner = String(m[1] || m[2] || m[3] || m[4] || '').trim();
      if (inner) {
        exactPhrases.push(inner.toLowerCase());
        if (m[0].startsWith('(')) exactPhrases.push(`(${inner})`.toLowerCase());
      }
    }

    const stopWords = new Set([
      '오늘', '어제', '내일', '모레', '그제', '그저께', '이번주', '지난주', '저번주', '다음주',
      '등록', '등록된', '추가', '추가된', '녀석', '녀석들', '애들', '애들에게', '카드', '카드들',
      '이름', '바꿔', '바꿔주고', '바꿔줘', '내용', '읽어서', '적절한', '제목', '제목과', '다음행동',
      '날짜', '날짜랑', '시간', '입력', '입력해줘', '할일', '할일로', '분류', '분류해줘', '분류된',
      '변경', '수정', '해줘', '전환', '만들어줘', '정리', '정리해줘', '프로젝트', '영역', '자료', '자료로',
      '관련', '관련된', '문서', '문서들', '요약', '요약해줘', '조회', '조회해서', '찾아서', '다찾아서',
      '알려줘', '전부', '모두', '전체', '뭐했지', '한일', '기준', '정렬', '시간순', '출발시간',
      '대해', '대한', '완료', '완료처리', '완료처리해줘', '완료해줘', '완료해', '처리', '처리해줘',
      '진행중', '진행', '막힘', '삭제', '삭제해줘', '지워줘', '없애줘', '체크', '체크해줘', '끝내줘',
      '상태', '보드', '수신함', '있는', '있어', '보여줘', '목록', '리스트', '한번', '다같이', '일괄',
      '메모', '메모들', '노트', '노트들', '일정', '일정들', '할일들', '항목', '항목들'
    ]);

    const suffixRe = /(완료처리해줘|완료처리|완료해줘|삭제해줘|바꿔줘|처리해줘|요약해줘|조회해서|다찾아서|찾아서|알려줘|관련된|관련|카드들에|카드들을|카드들이|카드들의|카드들은|카드들|카드에|카드를|카드가|카드는|카드|할일들에|할일들을|할일들|할일에|할일을|할일|일정들에|일정들|일정에|일정을|일정|메모들에|메모들|메모에|메모를|메모|노트들에|노트들|노트에|노트를|노트|문서들에|문서들을|문서들|문서에|문서를|문서|항목들에|항목들|항목|녀석들에|녀석들|녀석|애들에|애들|건들에|건들|내용|요약|조회|으로|에서|에게|한테|까지|부터|이랑|랑|하고|대해|대한|들을|들이|들의|들에|들은|들|은|는|이|가|을|를|의|로|와|과|도|만|에)$/;

    const stripToken = (tok) => {
      let cur = String(tok || '').trim().toLowerCase();
      for (let i = 0; i < 4; i++) {
        const next = cur.replace(suffixRe, '');
        if (!next || next === cur || next.length < 2) break;
        cur = next;
      }
      return cur;
    };

    const engTokens = (raw.match(/[a-zA-Z0-9_-]{2,}/g) || []).map((w) => w.toLowerCase());
    const rawTokens = raw
      .split(/[\s,./?!:;()\[\]{}"'`~@#$%^&*+=<>|\\]+/)
      .map(stripToken)
      .filter((w) => w.length >= 2 && !stopWords.has(w));

    const kwList = Array.from(new Set([...exactPhrases, ...engTokens, ...rawTokens]))
      .filter((w) => w.length >= 2 && !stopWords.has(w));

    return { kwList, exactPhrases, stopWords };
  }

  // 사용자 질문(및 직전 대화 문맥)과 일치하는 카드를 정밀 스코어링 (복합어·띄어쓰기 무시·역방향 제목 매칭 포함)
  function findMatchedCards(userPrompt, allDocs = [], targetDateRange = null, historyList = []) {
    const Store = global.BrainStore;
    if (!Store || !Array.isArray(allDocs) || allDocs.length === 0) return { kwList: [], scored: [] };
    const promptStr = buildContextualSearchQuery(userPrompt, historyList);
    if (!promptStr) return { kwList: [], scored: [] };

    const startYmd = targetDateRange?.start || getTodayYMD(0);
    const endYmd = targetDateRange?.end || startYmd;
    const toYmdLocal = (ts) => {
      if (!ts) return '';
      if (global.BrainViewEngine?.toLocalYmd) return global.BrainViewEngine.toLocalYmd(ts);
      const dt = new Date(Number(ts));
      if (Number.isNaN(dt.getTime())) return '';
      return `${dt.getFullYear()}-${String(dt.getMonth() + 1).padStart(2, '0')}-${String(dt.getDate()).padStart(2, '0')}`;
    };

    const mentionsToday = Boolean(targetDateRange) || /(오늘|금일|당일)/.test(promptStr);
    const mentionsResource = /(자료|결과|산출물|메모|노트|숙제)/.test(promptStr);
    const promptLower = promptStr.toLowerCase();
    const promptNoSpace = promptLower.replace(/\s+/g, '');

    // 질문/직전 대화에서 직접 언급된 프로젝트·영역 ID 자동 탐지
    const mentionedParaIds = new Set();
    const allParas = [
      ...(Store.getParaEntities('project', { onlyActive: false }) || []),
      ...(Store.getParaEntities('area', { onlyActive: false }) || [])
    ].filter((e) => e && getEntityAiVis(e) !== 'hidden');
    allParas.forEach((e) => {
      const nm = String(e.name || '').trim().toLowerCase();
      const nmNoSp = nm.replace(/\s+/g, '');
      const code = String(Store.getParaCode(e) || '').trim().toLowerCase();
      if ((nm.length >= 2 && (promptLower.includes(nm) || promptNoSpace.includes(nmNoSp))) || (code.length >= 3 && promptLower.includes(code))) {
        mentionedParaIds.add(e.id);
      }
    });

    const { kwList, exactPhrases, stopWords } = extractCleanSearchKeywords(promptStr);

    const scored = [];
    allDocs.forEach((d) => {
      if (!d || d.name === INDEX_DOC_NAME) return;
      const vis = getDocAiVis(d);
      if (vis === 'hidden') return;
      const cleanTitle = String(d.name || '').replace(/\.md$/i, '').trim();
      const titleL = cleanTitle.toLowerCase();
      const titleNoSpace = titleL.replace(/\s+/g, '');
      const tagL = String(d.tag || '').toLowerCase();
      const sumL = vis === 'open' ? String(d.summary || '').toLowerCase() : '';
      const role = Store.getCardRole(d);
      const cYmd = d.createdAt ? toYmdLocal(d.createdAt) : '';
      const uYmd = d.updatedAt ? toYmdLocal(d.updatedAt) : '';
      const isCreatedTarget = (cYmd && cYmd >= startYmd && cYmd <= endYmd) || (d.dailyDate && d.dailyDate >= startYmd && d.dailyDate <= endYmd);
      const isUpdatedTarget = (uYmd && uYmd >= startYmd && uYmd <= endYmd) || (d.completedAt && toYmdLocal(d.completedAt) >= startYmd && toYmdLocal(d.completedAt) <= endYmd);

      let score = 0;
      let strongTitleMatch = false;

      if (mentionedParaIds.size > 0) {
        const rels = Store.getRelationsForNode(d.id);
        const linked = [...(rels.projects || []), ...(rels.areas || [])].some((x) => x?.node && mentionedParaIds.has(x.node.id));
        if (linked) score += d.completed ? 14 : 26;
      }
      for (const ph of exactPhrases) {
        const phNoSp = ph.replace(/\s+/g, '');
        if (ph && (titleL.includes(ph) || (phNoSp.length >= 2 && titleNoSpace.includes(phNoSp)))) {
          score += 36;
          strongTitleMatch = true;
        }
      }
      for (const kw of kwList) {
        if (!kw) continue;
        const kwNoSp = kw.replace(/\s+/g, '');
        if (titleL.includes(kw) || (kwNoSp.length >= 2 && titleNoSpace.includes(kwNoSp))) {
          score += 24;
          strongTitleMatch = true;
        }
        if (tagL.includes(kw)) score += 10;
        if (sumL && sumL.includes(kw)) score += 6;
      }

      // 역방향 제목 매칭: 카드 제목(예: "밥신청")이 공백 제거한 질문("밥신청카드들에대해...") 안에 통째로 포함될 때
      if (!strongTitleMatch && titleNoSpace.length >= 2 && titleNoSpace.length <= 20 && !stopWords.has(titleNoSpace) && promptNoSpace.includes(titleNoSpace)) {
        score += 30;
        strongTitleMatch = true;
      }
      // 카드 제목의 핵심 단어(2글자 이상)가 공백 제거 질문에 포함될 때 (예: "[회사] 밥신청" -> "밥신청")
      if (!strongTitleMatch) {
        const titleWords = titleL.split(/[\s,./?!:;()\[\]{}_-]+/).filter((w) => w.length >= 2 && !stopWords.has(w));
        for (const tw of titleWords) {
          if (promptNoSpace.includes(tw)) {
            score += 18;
            strongTitleMatch = true;
            break;
          }
        }
      }

      if (mentionsToday && isCreatedTarget) {
        score += (mentionsResource && (role === 'S' || role === 'R')) ? 24 : 16;
      } else if (mentionsToday && isUpdatedTarget) {
        score += (mentionsResource && (role === 'S' || role === 'R')) ? 14 : 8;
      }
      if (promptStr.includes('결과') && titleL.includes('결과')) score += 40;

      if (score > 0) {
        scored.push({ doc: d, score, strongTitleMatch, cleanTitle, role, vis, isCreatedToday: isCreatedTarget });
      }
    });

    scored.sort((a, b) => {
      // 미완료 카드 우선 (단, 점수 차이가 크면 점수 우선)
      if (b.score !== a.score) return b.score - a.score;
      if (Boolean(a.doc.completed) !== Boolean(b.doc.completed)) return a.doc.completed ? 1 : -1;
      return Number(b.doc.updatedAt || b.doc.createdAt || 0) - Number(a.doc.updatedAt || a.doc.createdAt || 0);
    });

    return { kwList, scored };
  }

  // 사용자 질문(및 직전 대화 문맥)에서 프로젝트명·접두어·키워드와 일치하는 카드를 찾아 본문까지 상세 컨텍스트로 제공
  function buildMatchedCardsDetailBlock(userPrompt, allDocs = [], targetDateRange = null, historyList = []) {
    const Store = global.BrainStore;
    const { scored } = findMatchedCards(userPrompt, allDocs, targetDateRange, historyList);
    if (!Store || scored.length === 0) return '';

    const picked = scored.slice(0, 60);
    const lines = [
      `=== 요청·대화 문맥과 일치하는 대상 카드 상세 전문 (${picked.length}건 · 본문·시간·상태 포함) ===`,
      '(참고: UI의 "자료" 카드는 역할 S 또는 R이며, 할일로 바꾸려면 update_task에 "cardRole": "T"를 지정하세요. 상태 변경·완료·삭제 요청 시 아래 일치하는 카드들의 정확한 카드ID를 빠짐없이 actions에 넣으세요!)'
    ];
    picked.forEach(({ doc, cleanTitle, role, vis }) => {
      const rels = Store.getRelationsForNode(doc.id);
      const paraParts = [];
      (rels.projects || []).forEach((x) => { if (x?.node && getEntityAiVis(x.node) !== 'hidden') paraParts.push(`프로젝트:${x.node.name}(${x.node.id})`); });
      (rels.areas || []).forEach((x) => { if (x?.node && getEntityAiVis(x.node) !== 'hidden') paraParts.push(`영역:${x.node.name}`); });
      (rels.resources || []).forEach((x) => { if (x?.node && getEntityAiVis(x.node) !== 'hidden') paraParts.push(`자료:${x.node.name}(${x.node.id})`); });
      const rawBody = vis === 'title-only'
        ? '[제목만 공개 설정 — 본문 비공개]'
        : String(doc.summary || '').replace(/data:image\/[^)\s]+/gi, '[이미지]').trim().slice(0, 500);
      const openNa = (Array.isArray(doc.nextActions) ? doc.nextActions : []).find((a) => a && !a.done && a.text)?.text || '';
      const st = Store.getDocStatus ? Store.getDocStatus(doc) : (doc.completed ? 'done' : 'todo');
      const schedTime = String(doc.startTime || doc.coreTime || '').trim();
      const loc = global.BrainRouteWidget?.extractLocationFromDoc ? global.BrainRouteWidget.extractLocationFromDoc(doc) : String(doc.location || '').trim();
      lines.push(
        `--- [카드ID: ${doc.id}] 제목: "${cleanTitle}" | 역할:${role} | 상태:${st}${doc.completed ? '(완료됨)' : '(미완료)'}${st === 'blocked' && doc.blockedReason ? `(${doc.blockedReason})` : ''}${doc.startDate || doc.endDate ? ` | 기간:${doc.startDate || ''}~${doc.endDate || ''}` : ''}${schedTime ? ` | ⏰시간:${schedTime}` : ''}${loc ? ` | 📍장소:${loc}` : ''} | 소속:${paraParts.join(', ') || '미지정'}${openNa ? ` | 다음행동:${openNa}` : ''} ---`,
        rawBody || '(본문 없음)'
      );
    });
    return lines.join('\n');
  }

  async function requestInboxBatchClassification(userPrompt, { provider, model, apiKey, scope = null }) {
    const Store = global.BrainStore;
    const buckets = collectUnclassifiedBuckets();

    const mentionsProjFocus = /프로젝트/.test(userPrompt) && !/(위키|자료\s*미분류)/.test(userPrompt);
    const effScope = scope ? {
      includeInbox: Boolean(scope.includeInbox),
      includeProjectUnassigned: Boolean(scope.includeProjectUnassigned),
      includeWikiUncat: Boolean(scope.includeWikiUncat),
      allowDelete: Boolean(scope.allowDelete),
      preferProjectForTasks: Boolean(scope.preferProjectForTasks),
      dualAssignResource: Boolean(scope.dualAssignResource),
      suggestRename: Boolean(scope.suggestRename)
    } : {
      includeInbox: true,
      includeProjectUnassigned: true,
      includeWikiUncat: !mentionsProjFocus,
      allowDelete: !/삭제\s*(금지|하지\s*마|제외)/.test(userPrompt),
      preferProjectForTasks: true,
      dualAssignResource: true,
      suggestRename: /(제목\s*(다듬|수정|추천|제안))/.test(userPrompt)
    };

    const pickedInbox = effScope.includeInbox ? buckets.unassignedInbox : [];
    const pickedProjUnassigned = effScope.includeProjectUnassigned ? buckets.projectUnassignedTasks : [];
    const pickedWikiUncat = effScope.includeWikiUncat ? buckets.wikiUncatDocs : [];

    const projUnassignedIdSet = new Set(pickedProjUnassigned.map((d) => d.id));
    const wikiUncatIdSet = new Set(pickedWikiUncat.map((d) => d.id));

    const allInbox = [];
    const dedupIds = new Set();
    [...pickedInbox, ...pickedProjUnassigned, ...pickedWikiUncat].forEach((d) => {
      if (d && !dedupIds.has(d.id)) {
        dedupIds.add(d.id);
        allInbox.push(d);
      }
    });
    if (allInbox.length === 0) return null;

    const scopeParts = [];
    if (pickedInbox.length > 0) scopeParts.push(`수신함 ${pickedInbox.length}`);
    if (pickedProjUnassigned.length > 0) scopeParts.push(`프로젝트 미지정 할일 ${pickedProjUnassigned.length}`);
    if (pickedWikiUncat.length > 0) scopeParts.push(`위키 미분류 자료 ${pickedWikiUncat.length}`);
    const scopeSummaryLabel = scopeParts.join(' + ');

    const projects = Store.getParaEntities('project', { onlyActive: true })
      .filter((p) => getEntityAiVis(p) !== 'hidden')
      .map((p) => `${p.id}|${p.name}`);
    const areas = Store.getParaEntities('area', { onlyActive: true })
      .filter((a) => getEntityAiVis(a) !== 'hidden')
      .map((a) => `${a.id}|${a.name}`);
    const resources = Store.getParaEntities('resource', { onlyActive: true })
      .filter((r) => getEntityAiVis(r) !== 'hidden')
      .map((r) => `${r.id}|${r.name}`);
    const indexDoc = findIndexDoc();
    const memorySec = indexDoc ? extractMemorySection(indexDoc.summary || '') : '';
    const editHistSec = indexDoc ? extractEditHistorySection(indexDoc.summary || '') : '';

    const CHUNK_SIZE = 15;
    const chunks = [];
    for (let i = 0; i < allInbox.length; i += CHUNK_SIZE) {
      chunks.push(allInbox.slice(i, i + CHUNK_SIZE));
    }

    let completedChunks = 0;
    busyStatusText = `⏳ 병렬 배치로 총 ${allInbox.length}건(${scopeSummaryLabel}) 분류 중 (0/${chunks.length} 배치)...`;
    renderModalUi();

    const runOneChunk = async (chunkDocs, chunkIdx) => {
      const itemsText = chunkDocs.map((d) => {
        const title = String(d.name || '').replace(/\.md$/i, '').trim();
        const role = Store.getCardRole(d);
        const vis = getDocAiVis(d);
        const snip = vis === 'title-only' ? '[제목만 공개]' : String(d.summary || '').replace(/\s+/g, ' ').trim().slice(0, 70);
        if (projUnassignedIdSet.has(d.id)) {
          const rels = Store.getRelationsForNode(d.id);
          const curPara = [
            ...(rels.areas || []).map((x) => x.node?.name).filter(Boolean).map((n) => `영역:${n}`),
            ...(rels.resources || []).map((x) => x.node?.name).filter(Boolean).map((n) => `자료:${n}`)
          ].join(',');
          return `- ${d.id}|${title}|${role}|[프로젝트미지정할일·기존:${curPara || '없음'}·활성프로젝트(project)배정필수]|${snip || '-'}`;
        }
        if (wikiUncatIdSet.has(d.id)) {
          const rels = Store.getRelationsForNode(d.id);
          const pNames = (rels.projects || []).map((x) => x.node).filter((p) => p && getEntityAiVis(p) !== 'hidden').map((p) => p.name).join(',');
          return `- ${d.id}|${title}|${role}|[위키미분류자료·기존프로젝트:${pNames || '-'}·자료(Resource)배정필수]|${snip || '-'}`;
        }
        return `- ${d.id}|${title}|${role}|${snip || '-'}`;
      }).join('\n');

      const batchSysPrompt = [
        '당신은 Second Brain OS의 수신함·프로젝트 미지정·위키 미분류 전수 분류 엔진입니다.',
        `이번 배치(${chunkIdx + 1}/${chunks.length})에는 정확히 ${chunkDocs.length}개의 항목이 있습니다.`,
        `반드시 아래 ${chunkDocs.length}개 항목을 **단 1개도 빠뜨리지 말고 전부** actions 배열에 담아 응답하세요.`,
        '',
        '규칙:',
        effScope.allowDelete
          ? '- 테스트 메모·빈 메모·불필요한 임시 스크린샷은 `delete_doc`으로 처리하세요.'
          : '- **삭제 금지**: 사용자가 삭제를 비활성화했습니다. 절대 `delete_doc`을 사용하지 말고 모든 항목을 `assign_para`로 분류하세요.',
        '- 나머지 모든 항목은 성격에 맞게 `assign_para`로 `project`(프로젝트), `area`(영역), `resource`(자료) 중 하나로 분류하세요. (`archive`/보관함은 사용하지 마세요.)',
        effScope.preferProjectForTasks
          ? '- **중요(할일 프로젝트 우선 배정)**: 역할이 `T` 또는 `M`인 할일 카드와 `[프로젝트미지정할일]` 표시가 붙은 카드는 오늘 할일의 `프로젝트 미지정`에 남지 않도록 **반드시 가장 적합한 활성 프로젝트(`paraType: "project"`)에 배정**하세요! (영역/자료만 배정하지 마세요.)'
          : '- `[프로젝트미지정할일]` 표시가 붙은 카드는 가능한 한 활성 프로젝트(`paraType: "project"`)에 배정하세요.',
        effScope.dualAssignResource
          ? '- **중요(자료 동시 배정 원칙)**: 메모·참고문서·가이드·리포트·지식 정리 등 **자료 형태(`S`/`R` 성격)**의 카드를 프로젝트(`project`)로 분류할 때는, 나무위키에서 "미분류 자료"로 남지 않도록 **반드시 적절한 `resourceName`(자료 카테고리)도 함께 지정**하세요!'
          : '- 자료 형태(`S`/`R`) 카드는 성격에 맞는 프로젝트 또는 자료 카테고리로 배정하세요.',
        effScope.suggestRename
          ? '- **제목 다듬기 활성화**: 제목이 지나치게 모호하거나 임시 메모처럼 적힌 경우, `assign_para`에 `"newTitle": "명확하게 다듬은 제목"`을 함께 제안하세요. (이미 명확한 제목은 생략)'
          : '- 기존 카드 제목은 불필요하게 변경하지 마세요.',
        '- **[위키미분류자료]** 표시가 붙은 카드는 이미 프로젝트에는 연결돼 있지만 자료(Resource)가 비어 있는 카드입니다. 절대 삭제하지 말고(테스트가 아닌 한) 반드시 적절한 `paraType: "resource"` 자료 카테고리에 배정하세요.',
        '- 가능하면 아래 기존 프로젝트/영역/자료 목록의 정확한 이름과 `paraId`를 사용하세요. 마땅한 항목이 없으면 적절한 새 `paraName`을 지정하세요.',
        '- 아래 [사용자 분류 수정 이력]이 있다면 사용자가 카드 제목(네이밍) 패턴을 어떤 프로젝트·영역·자료로 분류하는지 경향을 파악해 동일한 스타일로 분류하세요.',
        '- 절대 `create_task`를 쓰지 마세요.',
        '',
        '=== 기존 프로젝트 (id|이름) ===',
        projects.join('\n') || '없음',
        '=== 기존 영역 (id|이름) ===',
        areas.join('\n') || '없음',
        '=== 기존 자료 (id|이름) ===',
        resources.join('\n') || '없음',
        memorySec ? `\n${memorySec}` : '',
        editHistSec ? `\n${editHistSec}` : '',
        '',
        '허용 스키마:',
        '- { "op": "assign_para", "docId": "ID", "docTitle": "제목", "paraType": "project|area|resource", "paraId": "기존ID또는빈문자", "paraName": "대상명", "resourceName": "자료형태일때추가할자료카테고리명(선택)", "areaName": "추가영역명(선택)", "newTitle": "제목다듬기제안(선택)" }',
        ...(effScope.allowDelete ? ['- { "op": "delete_doc", "docId": "ID", "docTitle": "제목", "reason": "삭제사유" }'] : []),
        '',
        '반드시 순수 JSON으로만 응답: { "actions": [ ... ] }'
      ].join('\n');

      const batchUserMsg = [
        `사용자 요청: ${userPrompt}`,
        '',
        `=== 분류 대상 항목 (${chunkDocs.length}건, 전부 빠짐없이 처리 필수) ===`,
        itemsText
      ].join('\n');

      const msgs = [{ role: 'user', content: batchUserMsg }];
      const raw = global.AIGuard?.send
        ? await global.AIGuard.send({
            provider,
            model,
            apiKey,
            query: batchUserMsg,
            systemPrompt: batchSysPrompt,
            messages: msgs,
            candidateCards: [],
            maxCards: 10,
            temperature: 0.2,
            kind: 'ai'
          })
        : await callSmartLLM({ provider, model, apiKey, systemPrompt: batchSysPrompt, messages: msgs });

      completedChunks += 1;
      busyStatusText = `⏳ 병렬 배치로 총 ${allInbox.length}건 분류 중 (${completedChunks}/${chunks.length} 배치 완료)...`;
      renderModalUi();

      const parsed = extractJsonBlock(raw);
      return Array.isArray(parsed?.actions) ? parsed.actions : (Array.isArray(parsed?.proposals?.[0]?.actions) ? parsed.proposals[0].actions : []);
    };

    // 최대 4개 배치 병렬 실행
    const results = new Array(chunks.length);
    let nextIdx = 0;
    const workerCount = Math.min(4, chunks.length);
    const workers = Array.from({ length: workerCount }, async () => {
      while (nextIdx < chunks.length) {
        const cur = nextIdx++;
        try {
          results[cur] = await runOneChunk(chunks[cur], cur);
        } catch (_) {
          results[cur] = [];
        }
      }
    });
    await Promise.all(workers);

    // 결과 병합 + 누락 항목 0건 보장(미응답 항목은 체크 해제 상태로 폼에 포함)
    const merged = [];
    const seenDocIds = new Set();
    const inboxById = new Map(allInbox.map((d) => [d.id, d]));

    for (const arr of results) {
      for (const rawAct of (arr || [])) {
        if (!rawAct || !rawAct.op) continue;
        const norm = normalizeActionForDraft(rawAct);
        if (!effScope.allowDelete && norm._isDelete) {
          norm._isDelete = false;
          norm.op = 'assign_para';
          norm._targets = [{ paraType: 'project', paraId: '', paraName: '' }];
          norm.paraType = 'project';
          norm.paraName = '';
          norm._checked = false;
        }
        const did = String(norm.docId || '').trim();
        if (did && seenDocIds.has(did)) continue;
        if (did && inboxById.has(did)) {
          seenDocIds.add(did);
          if (!norm.docTitle) norm.docTitle = String(inboxById.get(did).name || '').replace(/\.md$/i, '');
        }
        merged.push(norm);
      }
    }

    let missedCount = 0;
    for (const d of allInbox) {
      if (!seenDocIds.has(d.id)) {
        missedCount += 1;
        const role = Store.getCardRole(d);
        merged.push(normalizeActionForDraft({
          op: 'assign_para',
          docId: d.id,
          docTitle: String(d.name || '').replace(/\.md$/i, ''),
          paraType: (role === 'T' || role === 'M') ? 'project' : 'resource',
          paraId: '',
          paraName: '',
          _checked: false,
          _fallback: true
        }));
      }
    }

    const cnt = { project: 0, area: 0, resource: 0, delete: 0 };
    merged.forEach((a) => {
      if (a._isDelete) {
        cnt.delete += 1;
      } else {
        (Array.isArray(a._targets) ? a._targets : []).forEach((t) => {
          if (t && cnt[t.paraType] !== undefined) cnt[t.paraType] += 1;
        });
      }
    });

    const summaryLine = `총 ${allInbox.length}건 전수 분석 (${scopeSummaryLabel}, ${chunks.length}개 병렬 배치) — 프로젝트 ${cnt.project} · 영역 ${cnt.area} · 자료 ${cnt.resource} · 삭제 ${cnt.delete}${missedCount > 0 ? ` (보류 ${missedCount}건)` : ''}`;
    const prop = {
      id: `prop_${Date.now()}_batch`,
      badge: `분류 초안 (${allInbox.length}건)`,
      title: `미분류(${allInbox.length}건) 분류 초안 — ${scopeSummaryLabel}`,
      summary: summaryLine,
      reason: `선택하신 범위(${scopeSummaryLabel})를 기준으로 누락 없이 전수 분석했습니다.`,
      actions: merged,
      status: 'pending',
      logs: []
    };

    pushApiHistoryEntry('user', userPrompt);
    pushApiHistoryEntry('assistant', summaryLine);

    return {
      reply: `총 ${allInbox.length}건(${scopeSummaryLabel})을 ${chunks.length}개 배치로 병렬 분석했습니다. 아래 초안에서 확인·수정 후 [선택 항목 실행 컨펌] 또는 [수정 내용으로 AI 재요청]을 눌러 주세요.`,
      proposals: [prop]
    };
  }

  async function requestProposals(userPrompt, { provider, model, apiKey, classifyScope = null }) {
    const Store = global.BrainStore;
    const isStrict = Boolean(global.AIGuard?.loadConfig?.()?.strictMode);

    // 체크박스 가이드에서 직접 요청하거나 수신함/프로젝트 미지정 전수 분류 요청 시 병렬 배치 엔진 가동
    if (!isStrict && Store && (classifyScope || isInboxClassifyRequest(userPrompt))) {
      const batchRes = await requestInboxBatchClassification(userPrompt, { provider, model, apiKey, scope: classifyScope });
      if (batchRes) return batchRes;
      if (classifyScope) {
        return { reply: '선택하신 정리 대상에 해당하는 미분류 카드가 현재 없습니다. 다른 대상을 체크하거나 새 카드를 확인해 주세요.', proposals: [] };
      }
    }

    const activeProjs = Store?.getParaEntities ? Store.getParaEntities('project', { onlyActive: true }).filter((p) => getEntityAiVis(p) !== 'hidden') : [];
    const activeAreas = Store?.getParaEntities ? Store.getParaEntities('area', { onlyActive: true }).filter((a) => getEntityAiVis(a) !== 'hidden') : [];
    const allDocs = Store?.collectAllNodes
      ? Store.collectAllNodes(Store.state.fileSystem).filter((n) => n && n.type === 'doc' && n.name !== INDEX_DOC_NAME && getDocAiVis(n) !== 'hidden')
      : [];

    const targetDateRange = extractTargetDateRange(userPrompt, apiHistory);
    const matchedSearch = !isStrict ? findMatchedCards(userPrompt, allDocs, targetDateRange, apiHistory) : { kwList: [], scored: [] };
    const matchedCardsDetail = !isStrict ? buildMatchedCardsDetailBlock(userPrompt, allDocs, targetDateRange, apiHistory) : '';
    const statusBoardBlock = buildStatusBoardSummaryBlock(allDocs);

    // 보안/비공개(hidden / title-only / isLocalOnly) 문서는 본문 없이 제목·ID만 제공하여 AI가 일시 열람 승인 요청 가능하도록 지원
    const allRawDocs = Store?.collectAllNodes
      ? Store.collectAllNodes(Store.state.fileSystem).filter((n) => n && n.type === 'doc' && n.name !== INDEX_DOC_NAME)
      : [];
    const restrictedDocs = allRawDocs.filter((d) => d.isLocalOnly || getDocAiVis(d) === 'hidden' || getDocAiVis(d) === 'title-only');
    const dateActivityBlock = targetDateRange ? buildDateActivityBlock(targetDateRange, allDocs, restrictedDocs) : '';
    const ctxSearchText = buildContextualSearchQuery(userPrompt, apiHistory);
    const qTokens = extractCleanSearchKeywords(ctxSearchText).kwList;
    const scoreDocMatch = (d, includeBody = false) => {
      const hay = `${d.name || ''} ${d.tag || ''}${includeBody ? ` ${String(d.summary || '').slice(0, 1500)}` : ''}`.toLowerCase();
      const hayNoSp = hay.replace(/\s+/g, '');
      return qTokens.reduce((acc, tk) => acc + (hay.includes(tk) || hayNoSp.includes(tk.replace(/\s+/g, '')) ? 1 : 0), 0);
    };
    const matchedRestricted = restrictedDocs
      .map((d) => ({ d, s: scoreDocMatch(d, false) }))
      .filter((x) => x.s > 0)
      .sort((a, b) => b.s - a.s)
      .map((x) => x.d);
    const rankedRestricted = [...restrictedDocs].sort((a, b) => scoreDocMatch(b, false) - scoreDocMatch(a, false)).slice(0, 35);
    const restrictedBlock = rankedRestricted.length > 0
      ? [
          '=== 🔒 보안/비공개 문서 제목 목록 (본문 미공개 · 필요 시 request_temp_read로 1회 일시 열람 요청 가능) ===',
          ...rankedRestricted.map((d) => `- [${d.id}] ${String(d.name || '').replace(/\.md$/i, '')} (${d.isLocalOnly ? '로컬전용' : getDocAiVis(d)})`)
        ].join('\n')
      : '';

    // 현재 날짜·정확한 로컬 시각(HH:MM) + 현재 시각 이후 남은 빈 시간대 + 저장 장소 + 현재 위치(GPS)
    const nowDt = new Date();
    const todayYmdNow = getTodayYMD(0);
    const tomorrowYmdNow = getTodayYMD(1);
    const nowHm = `${String(nowDt.getHours()).padStart(2, '0')}:${String(nowDt.getMinutes()).padStart(2, '0')}`;
    const nowTotalMins = nowDt.getHours() * 60 + nowDt.getMinutes();
    const weekdayNames = ['일', '월', '화', '수', '목', '금', '토'];
    const todayWd = weekdayNames[nowDt.getDay()];

    const parseHmToMins = (hm) => {
      const m = String(hm || '').trim().match(/^(\d{1,2}):(\d{2})$/);
      if (!m) return null;
      return Number(m[1]) * 60 + Number(m[2]);
    };
    const fmtMinsToHm = (mins) => {
      const clamped = Math.max(0, Math.min(23 * 60 + 59, Math.round(mins)));
      return `${String(Math.floor(clamped / 60)).padStart(2, '0')}:${String(clamped % 60).padStart(2, '0')}`;
    };

    const todayScheduleDocs = allDocs.filter((d) => {
      if (!d || d.completed) return false;
      if (Store?.getCardRole && Store.getCardRole(d) === 'L') return false;
      const s = String(d.startDate || d.dailyDate || '').slice(0, 10);
      const e = String(d.endDate || s || '').slice(0, 10);
      if (d.isTodayCore || d.isToday) return true;
      if (!s) return false;
      return s <= todayYmdNow && (e >= todayYmdNow || s === todayYmdNow);
    }).sort((a, b) => String(a.startTime || a.coreTime || '99:99').localeCompare(String(b.startTime || b.coreTime || '99:99')));

    // 현재 시각 이후 오늘 남은 빈 시간대 자동 계산 (지나간 시간대 원천 차단!)
    const computeRemainingFreeSlots = (docsForDay, minStartMins, dayEndMins = 23 * 60 + 30) => {
      const busy = [];
      (docsForDay || []).forEach((d) => {
        const sm = parseHmToMins(d.startTime || d.coreTime);
        if (sm === null) return;
        const emRaw = parseHmToMins(d.endTime);
        const em = (emRaw !== null && emRaw > sm) ? emRaw : Math.min(23 * 60 + 59, sm + 60);
        if (em > minStartMins) busy.push([Math.max(minStartMins, sm), Math.min(dayEndMins, em)]);
      });
      busy.sort((a, b) => a[0] - b[0]);
      const merged = [];
      busy.forEach(([s, e]) => {
        if (!merged.length || s > merged[merged.length - 1][1]) merged.push([s, e]);
        else merged[merged.length - 1][1] = Math.max(merged[merged.length - 1][1], e);
      });
      const slots = [];
      let cursor = minStartMins;
      merged.forEach(([s, e]) => {
        if (s - cursor >= 15) slots.push({ startMins: cursor, endMins: s, label: `${fmtMinsToHm(cursor)}~${fmtMinsToHm(s)}` });
        cursor = Math.max(cursor, e);
      });
      if (dayEndMins - cursor >= 15) {
        slots.push({ startMins: cursor, endMins: dayEndMins, label: `${fmtMinsToHm(cursor)}~${fmtMinsToHm(dayEndMins)}` });
      }
      return slots;
    };

    const todayRemainingSlots = computeRemainingFreeSlots(todayScheduleDocs, Math.min(23 * 60 + 30, nowTotalMins + 5));
    const tomorrowDocs = allDocs.filter((d) => {
      if (!d || d.completed) return false;
      const s = String(d.startDate || '').slice(0, 10);
      const e = String(d.endDate || s || '').slice(0, 10);
      return s && s <= tomorrowYmdNow && e >= tomorrowYmdNow;
    });
    const tomorrowFreeSlots = computeRemainingFreeSlots(tomorrowDocs, 9 * 60);

    // 저장된 장소 카드(cardRole === 'L') + 현재 위치(GPS)
    const savedLocations = Store?.getSavedLocations ? Store.getSavedLocations() : [];
    const routeCfgNow = global.BrainRouteWidget?.loadCfg ? global.BrainRouteWidget.loadCfg() : null;
    let curGpsInfo = global.BrainRouteWidget?.getLastCachedGps ? global.BrainRouteWidget.getLastCachedGps(15 * 60 * 1000) : null;
    const mentionsCurrentLocation = /(현재\s*위치|지금\s*위치|내\s*위치|여기서|지금부터|걸어가|출발)/.test(String(userPrompt || ''));
    if (mentionsCurrentLocation && !curGpsInfo && global.BrainRouteWidget?.getCachedOrLiveGps) {
      try {
        curGpsInfo = await global.BrainRouteWidget.getCachedOrLiveGps({ force: false });
      } catch (_) {}
    }

    const savedLocationsBlock = [
      `=== 📍 저장된 장소 목록 (장소 카드 L: ${savedLocations.length}곳) & 현재 위치 ===`,
      curGpsInfo
        ? `- 🧭 사용자 현재 위치(GPS): ${curGpsInfo.roadAddress} (좌표: ${Number(curGpsInfo.lat).toFixed(5)}, ${Number(curGpsInfo.lng).toFixed(5)})`
        : '- 🧭 사용자 현재 위치(GPS): 위치 권한 미허용/미수신 (출발 장소는 "현재 위치"로 표기)',
      routeCfgNow?.originAddress
        ? `- 🏠 루트 기본 출발지: ${routeCfgNow.originName || '집'} (${routeCfgNow.originAddress})`
        : '',
      ...(savedLocations.length > 0
        ? savedLocations.slice(0, 30).map((p) => `- 📍 [${p.name}] 주소: ${p.address}`)
        : ['- (저장된 장소 카드가 아직 없음)'])
    ].filter(Boolean).join('\n');

    const todayScheduleBlock = [
      `=== ⏰ 현재 시각 및 오늘 일정·남은 빈 시간대 (${todayYmdNow} (${todayWd}) 현재 ${nowHm}) ===`,
      `- 🔴 현재 시각: ${todayYmdNow} ${nowHm} (절대 ${nowHm} 이전의 지나간 시간에 새 일정/밀린 숙제를 배치하지 마세요!)`,
      `- 🟢 오늘(${todayYmdNow}) 현재 시각 이후 남은 빈 시간대: ${todayRemainingSlots.length > 0 ? todayRemainingSlots.map((s) => s.label).join(', ') : '없음 (내일 이후로 배치하세요)'}`,
      `- 🔵 내일(${tomorrowYmdNow}) 빈 시간대: ${tomorrowFreeSlots.length > 0 ? tomorrowFreeSlots.map((s) => s.label).join(', ') : '09:00~22:00'}`,
      ...(todayScheduleDocs.length > 0
        ? todayScheduleDocs.slice(0, 30).map((d) => {
            const tmStart = String(d.startTime || d.coreTime || '').trim();
            const tmEnd = String(d.endTime || '').trim();
            const tm = tmStart ? `${tmStart}${tmEnd ? `~${tmEnd}` : ''}` : '종일';
            const passedTag = (tmStart && parseHmToMins(tmStart) !== null && parseHmToMins(tmStart) < nowTotalMins) ? '[이미 지난 시간]' : '';
            const title = String(d.name || '').replace(/\.md$/i, '');
            const loc = global.BrainRouteWidget?.extractLocationFromDoc ? global.BrainRouteWidget.extractLocationFromDoc(d) : String(d.location || '');
            const gcalTag = (d.sourceGoogleCalendar || d.googleEventId) ? '[구글캘린더]' : '';
            const snippet = String(d.summary || '').replace(/\s+/g, ' ').trim().slice(0, 90);
            return `- [${d.id}] ${tm} ${passedTag}${gcalTag} ${title}${loc ? ` | 📍장소: ${loc}` : ' | 장소미지정'}${snippet ? ` | 메모: ${snippet}` : ''}`;
          })
        : ['- 오늘 등록된 일정/할일 없음'])
    ].filter(Boolean).join('\n');

    const longTermMem = getLongTermMemoryText();
    const memoryTopBlock = longTermMem
      ? `=== 🧠 사용자가 알려준 영구 기억 & 개인 규칙 (최우선 준수) ===\n${longTermMem}`
      : '';
    const rollingBlock = rollingMemo.length > 0
      ? `=== 🧾 이전 대화 핵심 요약 (장기 문맥) ===\n${rollingMemo.map((l) => `- ${l}`).join('\n')}`
      : '';

    const contextBlock = isStrict
      ? [
          memoryTopBlock,
          rollingBlock,
          '=== 활성 프로젝트·영역 ===',
          `활성 프로젝트(${activeProjs.length}): ${activeProjs.slice(0, 20).map((p) => `${p.id}:${p.name}`).join(', ') || '없음'}`,
          `영역(${activeAreas.length}): ${activeAreas.slice(0, 15).map((a) => `${a.id}:${a.name}`).join(', ') || '없음'}`,
          savedLocationsBlock,
          statusBoardBlock,
          todayScheduleBlock,
          dateActivityBlock,
          restrictedBlock
        ].filter(Boolean).join('\n\n')
      : [
          memoryTopBlock,
          rollingBlock,
          savedLocationsBlock,
          statusBoardBlock,
          todayScheduleBlock,
          dateActivityBlock,
          matchedCardsDetail,
          restrictedBlock,
          '=== 참조 문서: AI_매니저_DB_인덱스.md ===\n' + getOrUpdateIndexDoc({ force: false }).content
        ].filter(Boolean).join('\n\n');

    const systemPrompt = [
      `당신은 사용자의 세컨드 브레인 OS(PARA + GTD + 진행 상태 보드)를 총괄하는 똑똑하고 눈치 빠른 전담 AI 비서입니다. (현재 시각: ${todayYmdNow} (${todayWd}) ${nowHm})`,
      '',
      '🔥 대화 이해 & 소통 핵심 원칙 (매우 중요):',
      '1. **말귀를 정확히 알아듣기**: 사용자가 짧은 후속 말("출발시간 기준", "시간순으로", "전부", "아니 그거 말고", "막힘으로 바꿔", "응")을 하면 직전 대화 맥락과 아래 데이터를 끝까지 연결해 의도를 정확히 파악하세요. 사용자가 틀렸다고 정정하면 절대 이전 답을 반복하지 말고, 즉시 정정된 기준대로 다시 정리해 답하세요.',
      '2. **질문·요약·분석 vs DB 변경 요청 명확히 구분**:',
      '   - 정보 조회·요약·일정 확인·분석·대화 질문이면 `proposals`를 빈 배열 `[]`로 두고 `reply`에 바로 핵심을 깔끔하고 충실하게 한국어 마크다운 불릿으로 답하세요.',
      '   - 일정 짜기·스케줄 조정·할일/프로젝트/장소 생성·수정·삭제·상태변경(`todo`/`doing`/`blocked`/`done`)·분류·루트입력·백업 등 실제 DB 변경 요청이면 **반드시** `proposals` 배열에 **1개의 실행 계획 객체(`{ title, summary, reason, actions: [...] }`)**를 채워 넣으세요! 절대로 `proposals`를 비운 채 `reply`에만 텍스트로 "[제안: ...]"이나 "아래 [실행 컨펌]을 눌러주세요"라고 쓰지 마세요!',
      '3. **⏰ 현재 시각 기준 미래 시간대만 배치 (과거 시간 금지!)**:',
      `   - 지금 시각은 **${todayYmdNow} ${nowHm}** 입니다.`,
      '   - 사용자가 "빈 일정에 넣어줘", "기간 지나간 숙제 넣어줘", "지금부터 ~해줘"라고 할 때 **절대로 현재 시각(' + nowHm + ')보다 과거의 시간대에 일정을 넣지 마세요!**',
      '   - 반드시 위 `[오늘 현재 시각 이후 남은 빈 시간대]` 또는 `[내일 빈 시간대]`에만 배치하세요.',
      '4. **📍 현재 위치 + 저장된 장소 연동 (이동·걸어가며 할일 패턴)**:',
      '   - 위 `[저장된 장소 목록 & 현재 위치]`를 반드시 참조하세요.',
      '   - 예: 사용자가 "지금부터 집까지 걸어가며 영어공부하기 30분간 할일 넣어줘"처럼 현재 위치에서 저장된 장소로 이동하며 하는 할일을 요청하면, 현재 시각(' + nowHm + ') 기준으로 2개의 연결된 일정을 생성하세요:',
      '     (1) `현재위치 출발` (`startDate`: 오늘, `startTime`: ' + nowHm + ', `endTime`: ' + nowHm + ', `location`: 현재 GPS 주소 또는 "현재 위치", `isSchedule`: true)',
      '     (2) `집까지 걸어가며 영어공부하기` (`startDate`: 오늘, `startTime`: ' + nowHm + ', `endTime`: ' + fmtMinsToHm(nowTotalMins + 30) + ', `location`: 저장된 "집"의 주소, `prevStepTitle`: "현재위치 출발", `isSchedule`: true)',
      '   - 사용자가 새 장소를 기억/저장해달라고 하면 `create_location` 액션(`{ "op": "create_location", "name": "장소명", "address": "주소" }`)을 사용하세요.',
      '5. **데이터 정직성 & 완료형 허풍 금지**:',
      '   - 카드의 `⏰일정시간`만이 실제 출발·진행 시각입니다. `등록/수정/완료` 시각은 저장 타임스탬프이므로 절대 출발시간으로 말하지 마세요.',
      '   - DB 변경은 사용자가 `[실행 컨펌]`을 눌러야 반영됩니다. `proposals`를 제안할 때는 "~완료 처리했습니다"처럼 이미 끝난 것처럼 말하지 말고 "~실행 계획을 준비했습니다. 아래 [실행 컨펌]을 눌러 반영해 주세요."라고 안내하세요.',
      '   - 답변에 내부 카드 ID(`mxbbw1t0-...`)를 덕지덕지 붙이지 말고 제목·시간·장소 위주로 깔끔하게 정리하세요. (JSON `actions` 안의 `docId`에는 정확한 ID를 넣으세요.)',
      '6. **적극적인 장기 기억 저장 (`memoryNote` / `memoryNotes`)**:',
      '   - 사용자가 선호·규칙·습관을 알려주면 `memoryNotes` 배열에 핵심 1줄씩 저장하세요(없으면 `[]`).',
      '',
      '실행 계획 작성 원칙:',
      '- **수신함(`## 📥 수신함`) 정리·분류·삭제 요청 시**: `create_task` 중복 생성 금지, 기존 카드 `id`를 `docId`에 넣어 `assign_para` 또는 `delete_doc`로 처리.',
      '- **진행 상태 보드 변경**: "진행 중으로 바꿔", "막힘 처리해줘(이유: ~)", "할 일로 돌려놔", "완료해줘" 요청 시 `update_task`의 `"status": "todo|doing|blocked|done"`, `"blockedReason"`을 사용하세요.',
      '- **할일 제목(`title`) vs 다음 행동(`nextAction`) 중복 금지**: `title`은 최종 결과물·목표(명사/결과형), `nextAction`은 5분 안에 착수할 구체적 첫 행동(동사형)으로 서로 다르게 작성.',
      '- **⏰ 지각 방지 역산 스케줄링**: 외출·출근·약속 일정 짜기 요청 시 이동시간+예비시간 역산 출발 일정 + 준비 시작 일정 + 전날 취침 일정까지 모두 `create_task` 또는 `update_task`로 `proposals[0].actions`에 빠짐없이 담으세요!',
      '- **🗺️ 오늘 일정 루트**: 오늘 동선/루트 요청 시 `[오늘 일정 및 장소 현황]`을 참조해 시간순으로 `set_today_route` 액션 구성.',
      '- **🔍 보안 문서 일시 열람**: 요약에 필요한 문서가 `🔒 보안/비공개 문서 제목 목록`에 있으면 추측하지 말고 `request_temp_read` 액션으로 1회 일시 열람 승인 요청.',
      '- **🔄 자료(S/R) → 할일(T) 전환**: 새 카드를 중복 생성하지 말고 각 기존 카드에 `update_task`로 `"cardRole": "T"`와 제목·다음행동·기간을 지정.',
      '- **💾 백업·Google Drive 동기화**: 백업/드라이브 요청 시 전용 액션(`export_backup_json`, `drive_daily_backup`, `drive_weekly_backup`, `drive_export`, `drive_import`) 사용.',
      '',
      '허용된 actions 스키마:',
      '1) { "op": "create_project", "name": "프로젝트명", "parentProjectId": "", "dueDate": "YYYY-MM-DD", "description": "목적" }',
      '2) { "op": "update_project", "projectId": "ID", "progress": 50, "status": "active|hold|completed", "dueDate": "YYYY-MM-DD", "parentProjectId": "" }',
      '3) { "op": "create_task", "title": "할일(결과)", "nextAction": "첫 행동", "status": "todo|doing|blocked|done(선택)", "blockedReason": "막힌이유(선택)", "assignedAgent": "담당자(선택)", "isToday": true, "isCore": false, "isUrgent": false, "isSchedule": false, "startDate": "YYYY-MM-DD", "endDate": "YYYY-MM-DD", "startTime": "HH:MM", "endTime": "HH:MM", "location": "장소/주소(선택)", "travelMins": 30, "bufferMins": 15, "projectId": "", "projectName": "", "areaId": "", "prevStepTitle": "" }',
      '4) { "op": "update_task", "docId": "기존카드ID", "docTitle": "기존카드제목", "newTitle": "변경할새제목(선택)", "cardRole": "T|M|S|R|L(선택)", "status": "todo|doing|blocked|done(선택)", "blockedReason": "막힌이유(선택)", "assignedAgent": "담당자(선택)", "nextAction": "구체적 첫 행동(선택)", "isToday": false, "isCore": false, "isUrgent": false, "isSchedule": false, "startDate": "YYYY-MM-DD", "endDate": "YYYY-MM-DD", "startTime": "HH:MM", "endTime": "HH:MM", "location": "장소/주소(선택)", "travelMins": 30, "bufferMins": 15, "completed": false }',
      '5) { "op": "assign_para", "docId": "기존수신함카드ID", "docTitle": "기존카드제목(ID보조)", "newTitle": "제목다듬기제안(선택)", "paraType": "project|area|resource", "paraId": "기존엔티티ID(없으면빈문자)", "paraName": "대상프로젝트/영역/자료이름(없으면자동생성)", "cardRole": "T|S|R|L(선택)", "nextAction": "첫행동(선택)" }',
      '6) { "op": "create_resource_doc", "title": "자료제목", "summary": "마크다운 본문", "resourceId": "", "projectId": "", "projectName": "", "areaId": "" }',
      '7) { "op": "delete_doc", "docId": "삭제할카드ID", "docTitle": "삭제할카드제목(ID보조)", "reason": "삭제사유" }',
      '8) { "op": "export_backup_json" }',
      '9) { "op": "drive_daily_backup" }',
      '10) { "op": "drive_weekly_backup" }',
      '11) { "op": "drive_export" }',
      '12) { "op": "drive_import" }',
      '13) { "op": "set_routine", "docId": "기존카드ID(신규면빈문자)", "title": "루틴 할일명", "days": ["월","수","금"], "time": "07:30", "nextAction": "첫 행동", "projectName": "", "areaName": "" }',
      '14) { "op": "delete_routine", "docId": "대상카드ID", "docTitle": "대상카드제목", "deleteCard": false }',
      '15) { "op": "sync_google_calendar" }',
      '16) { "op": "schedule_ai_task", "runAtDate": "YYYY-MM-DD", "runAtTime": "HH:MM", "repeat": "once|daily|weekly", "prompt": "예약 실행할 AI 명령" }',
      '17) { "op": "rename_doc", "docId": "기존카드ID", "docTitle": "현재제목", "newTitle": "제안새제목", "reason": "변경사유(선택)" }',
      '18) { "op": "set_today_route", "replace": true, "originName": "출발지명(선택)", "originAddress": "출발지주소(선택)", "stops": [{ "time": "14:00", "title": "일정명", "address": "장소명 또는 도로명주소", "docId": "연결할기존일정ID(선택)" }] }',
      '19) { "op": "request_temp_read", "docIds": ["카드ID1"], "docTitles": ["문서제목1"], "reason": "열람 사유", "summaryPrompt": "사용자 요약 요청" }',
      '20) { "op": "create_location", "name": "장소명(예: 집)", "address": "도로명/지번 주소" }',
      '',
      '반드시 주석(//) 없는 순수 RFC8259 JSON 객체 1개만 응답하세요.',
      '단순 질문/요약이면 "proposals": [] 로 두고, DB 변경/일정 등록/수정 요청이면 "proposals"에 아래 형식의 객체 1개를 반드시 넣으세요:',
      '{',
      '  "reply": "사용자에게 전하는 자연스러운 한국어 답변",',
      '  "memoryNote": "",',
      '  "memoryNotes": [],',
      '  "proposals": [',
      '    {',
      '      "title": "실행 계획 제목",',
      '      "summary": "변경 핵심 1줄 요약",',
      '      "reason": "이유 1줄",',
      '      "actions": [',
      '        { "op": "create_task", "title": "할일 제목", "startDate": "' + todayYmdNow + '", "endDate": "' + todayYmdNow + '", "startTime": "' + nowHm + '", "endTime": "' + fmtMinsToHm(nowTotalMins + 60) + '", "isSchedule": true }',
      '      ]',
      '    }',
      '  ]',
      '}',
      '',
      contextBlock
    ].join('\n');

    // 최근 20개 메시지(10턴)까지 전송해 긴 대화 맥락도 또렷하게 기억
    const msgs = [...apiHistory.slice(-20), { role: 'user', content: userPrompt }];
    const callModelJson = (messagesToSend) => global.AIGuard?.send
      ? global.AIGuard.send({
          provider,
          model,
          apiKey,
          query: userPrompt,
          systemPrompt,
          messages: messagesToSend,
          candidateCards: isStrict ? allDocs : [],
          maxCards: 12,
          temperature: 0.2,
          responseMimeType: provider === 'gemini' ? 'application/json' : undefined,
          kind: 'ai'
        })
      : callSmartLLM({ provider, model, apiKey, systemPrompt, messages: messagesToSend });

    const raw = await callModelJson(msgs);

    let parsed = null;
    try {
      parsed = extractJsonBlock(raw);
    } catch (_) {
      const plain = String(raw || '').trim();
      if (plain) {
        parsed = { reply: plain, proposals: [], memoryNote: '', memoryNotes: [] };
      }
    }
    if (!parsed || typeof parsed !== 'object') throw new Error('AI 응답을 해석하지 못했습니다. 다시 시도해 주세요.');

    const memList = [];
    if (parsed.memoryNote && String(parsed.memoryNote).trim()) memList.push(String(parsed.memoryNote).trim());
    if (Array.isArray(parsed.memoryNotes)) {
      parsed.memoryNotes.forEach((m) => {
        const s = String(m || '').trim();
        if (s && !memList.includes(s)) memList.push(s);
      });
    }
    // 사용자가 명시적으로 "기억해둬/외워둬/앞으로 ~해줘"라고 했는데 모델이 memoryNote를 비웠으면 자동 기록
    if (memList.length === 0 && /(기억해|외워|잊지\s*마|잊지마|앞으로는|항상\s+.+해줘)/.test(String(userPrompt || ''))) {
      const cleanedMem = String(userPrompt || '').replace(/^(기억해둬|기억해|외워둬|외워|잊지마|잊지\s*마)\s*[:：,-]?\s*/i, '').trim();
      if (cleanedMem.length >= 4 && cleanedMem.length <= 160) memList.push(cleanedMem);
    }
    if (memList.length > 0) {
      getOrUpdateIndexDoc({ force: false, appendMemory: memList });
    }

    // 경량 모델(Flash-Lite 등)이 action op 별칭을 쓰거나 proposals 안에 action을 직접 넣거나 root.actions에 넣어도 전부 복구
    const normalizeRawAction = (a) => {
      if (!a || typeof a !== 'object') return null;
      const copy = { ...a };
      const rawOp = String(copy.op || copy.action || copy.type || '').trim().toLowerCase();
      if (!rawOp) return null;
      if (['complete_task', 'complete_doc', 'complete_card', 'mark_done', 'done_task', 'finish_task'].includes(rawOp)) {
        copy.op = 'update_task';
        copy.status = 'done';
        copy.completed = true;
      } else if (['set_status', 'change_status', 'update_status'].includes(rawOp)) {
        copy.op = 'update_task';
      } else {
        copy.op = rawOp;
      }
      if (!copy.docId && (copy.cardId || copy.id)) copy.docId = copy.cardId || copy.id;
      if (!copy.docTitle && copy.title && copy.op !== 'create_task' && copy.op !== 'create_resource_doc') copy.docTitle = copy.title;
      if (copy.op === 'update_task' && copy.docId && !copy.docTitle && Store?.findNodeAndParent) {
        const found = Store.findNodeAndParent(copy.docId)?.node;
        if (found?.name) copy.docTitle = String(found.name).replace(/\.md$/i, '');
      }
      return normalizeActionForDraft(copy);
    };

    const extractProposalsFromParsed = (obj) => {
      if (!obj || typeof obj !== 'object') return [];
      const rawPropList = Array.isArray(obj.proposals) ? obj.proposals : [];
      const unwrappedPropActions = rawPropList.filter((p) => p && typeof p === 'object' && !Array.isArray(p.actions) && (p.op || p.action));
      const structuredProps = rawPropList.filter((p) => p && typeof p === 'object' && Array.isArray(p.actions));

      if (structuredProps.length > 0) {
        return structuredProps.map((p, idx) => ({
          id: `prop_${Date.now()}_${idx}`,
          badge: '실행 계획',
          title: p.title || '실행 계획',
          summary: p.summary || '',
          reason: p.reason || '',
          actions: p.actions.map(normalizeRawAction).filter(Boolean),
          status: 'pending',
          logs: []
        })).filter((p) => p.actions.length > 0).slice(0, 1);
      }
      if (unwrappedPropActions.length > 0) {
        const fixedActs = unwrappedPropActions.map(normalizeRawAction).filter(Boolean);
        if (fixedActs.length > 0) {
          return [{
            id: `prop_${Date.now()}_0`,
            badge: '실행 계획',
            title: obj.title || `요청 작업 실행 계획 (${fixedActs.length}건)`,
            summary: obj.summary || `총 ${fixedActs.length}건의 항목을 반영합니다.`,
            reason: obj.reason || '사용자 요청에 따른 실행 계획입니다.',
            actions: fixedActs,
            status: 'pending',
            logs: []
          }];
        }
      }
      if (Array.isArray(obj.actions) && obj.actions.length > 0) {
        const fixedActs = obj.actions.map(normalizeRawAction).filter(Boolean);
        if (fixedActs.length > 0) {
          return [{
            id: `prop_${Date.now()}_0`,
            badge: '실행 계획',
            title: obj.title || `요청 작업 실행 계획 (${fixedActs.length}건)`,
            summary: obj.summary || `총 ${fixedActs.length}건의 항목을 반영합니다.`,
            reason: obj.reason || '사용자 요청에 따른 실행 계획입니다.',
            actions: fixedActs,
            status: 'pending',
            logs: []
          }];
        }
      }
      return [];
    };

    let proposals = extractProposalsFromParsed(parsed);
    let finalReply = String(parsed.reply || '아래 실행 계획을 확인하고 [실행 컨펌] 또는 [취소]를 선택해 주세요.')
      .replace(/\n?\s*\[제안\s*:[^\]]+\]\s*/g, '')
      .trim();

    // 실행 버튼 실종 자동 복구: 답변에 실행 계획/컨펌 안내가 있거나 사용자가 일정/작업 등록·실행버튼 누락을 말했는데 proposals가 비어 있으면 즉시 1회 JSON 복구 호출
    const pText = String(userPrompt || '');
    const userRequestedDbAction = /(짜줘|넣어줘|등록해|추가해|만들어줘|바꿔줘|수정해줘|옮겨줘|조정해줘|반영해줘|실행\s*버튼|컨펌\s*버튼|버튼이\s*없)/.test(pText);
    const replyPromisedPlan = /(실행\s*계획|실행\s*컨펌|\[제안:|일정을\s*재조정|일정을\s*반영|아래\s*내용대로|준비했습니다)/.test(String(parsed.reply || ''));
    if (proposals.length === 0 && (replyPromisedPlan || userRequestedDbAction) && !/(요약|조회|알려줘|뭐했|몇\s*시|언제)/.test(pText)) {
      try {
        const repairMsgs = [
          ...msgs,
          { role: 'assistant', content: finalReply },
          {
            role: 'user',
            content: '방금 제안한 내용을 실제 DB에 반영할 수 있도록 proposals 배열에 1개의 실행 계획 객체({ title, summary, reason, actions: [...] })를 반드시 채워 넣어 순수 JSON으로만 다시 출력해 주세요. proposals를 절대 빈 배열로 두지 마세요.'
          }
        ];
        const repairedRaw = await callModelJson(repairMsgs);
        const repairedParsed = extractJsonBlock(repairedRaw);
        const repairedProps = extractProposalsFromParsed(repairedParsed);
        if (repairedProps.length > 0) {
          proposals = repairedProps;
          if (repairedParsed?.reply && String(repairedParsed.reply).trim().length > 10) {
            finalReply = String(repairedParsed.reply).replace(/\n?\s*\[제안\s*:[^\]]+\]\s*/g, '').trim();
          }
        }
      } catch (_) {}
    }

    // 안전망: 사용자가 명시적으로 일괄 상태 변경(완료/진행중/막힘/할일) 또는 일괄 삭제를 요청했는데
    // 경량 모델이 actions를 비워버렸거나 이미 처리한 것처럼 허풍을 쳤을 때 실제 일치 카드로 정확한 실행 계획 자동 생성
    const bulkStatusTarget =
      /(완료\s*처리|완료해|완료로|끝내|체크해|다\s*끝)/.test(pText) ? 'done'
      : (/(진행\s*중(으로)?\s*(바꿔|변경|처리|옮겨|이동))/.test(pText) ? 'doing'
      : (/(막힘(으로)?\s*(바꿔|변경|처리|옮겨|이동))/.test(pText) ? 'blocked'
      : (/(할\s*일(로)?\s*(돌려|바꿔|변경|처리|옮겨|되돌))/.test(pText) ? 'todo' : '')));
    const bulkDeleteIntent = /(모두|전부|다|일괄).*(삭제|지워|없애)|(삭제|지워|없애).*(모두|전부|다|일괄)/.test(pText);

    if (proposals.length === 0 && (bulkStatusTarget || bulkDeleteIntent) && !isStrict) {
      const strongMatches = (matchedSearch?.scored || []).filter((x) => x && x.doc && x.strongTitleMatch);
      const kwLabel = (matchedSearch?.kwList || []).slice(0, 2).join(', ') || '요청 대상';
      if (bulkStatusTarget) {
        const targetDocs = strongMatches
          .map((x) => x.doc)
          .filter((d) => {
            const curSt = Store?.getDocStatus ? Store.getDocStatus(d) : (d.completed ? 'done' : 'todo');
            if (bulkStatusTarget === 'done') return !d.completed && curSt !== 'done';
            return curSt !== bulkStatusTarget;
          })
          .slice(0, 40);
        const stLabelMap = { done: '완료', doing: '진행 중', blocked: '막힘', todo: '할 일' };
        const stLbl = stLabelMap[bulkStatusTarget] || bulkStatusTarget;
        if (targetDocs.length > 0) {
          proposals = [{
            id: `prop_${Date.now()}_bulk`,
            badge: '실행 계획',
            title: `'${kwLabel}' 관련 카드 ${targetDocs.length}건 ${stLbl} 처리`,
            summary: `검색된 '${kwLabel}' 관련 카드 ${targetDocs.length}건의 상태를 '${stLbl}'(으)로 일괄 변경합니다.`,
            reason: '사용자 일괄 상태 변경 요청에 따라 일치하는 카드를 전수 수집했습니다.',
            actions: targetDocs.map((d) => normalizeActionForDraft({
              op: 'update_task',
              docId: d.id,
              docTitle: String(d.name || '').replace(/\.md$/i, ''),
              status: bulkStatusTarget,
              completed: bulkStatusTarget === 'done',
              _checked: true
            })),
            status: 'pending',
            logs: []
          }];
          finalReply = `'${kwLabel}' 관련 카드 **${targetDocs.length}건**을 찾았습니다. 아래 실행 계획에서 대상을 확인하신 뒤 **[실행 컨펌]**을 눌러 ${stLbl} 처리해 주세요.`;
        } else {
          const alreadyCount = strongMatches.length;
          finalReply = alreadyCount > 0
            ? `'${kwLabel}' 관련 카드 ${alreadyCount}건이 이미 모두 **${stLbl}** 상태입니다.`
            : `현재 DB에서 '${kwLabel}'와 일치하는 미완료 카드를 찾지 못했습니다. 정확한 카드 제목을 알려주시면 다시 찾아드릴게요.`;
        }
      } else if (bulkDeleteIntent) {
        const targetDocs = strongMatches.map((x) => x.doc).slice(0, 30);
        if (targetDocs.length > 0) {
          proposals = [{
            id: `prop_${Date.now()}_bulkdel`,
            badge: '실행 계획',
            title: `'${kwLabel}' 관련 카드 ${targetDocs.length}건 일괄 삭제`,
            summary: `검색된 '${kwLabel}' 관련 카드 ${targetDocs.length}건을 삭제합니다.`,
            reason: '사용자 일괄 삭제 요청에 따라 일치하는 카드를 수집했습니다.',
            actions: targetDocs.map((d) => normalizeActionForDraft({
              op: 'delete_doc',
              docId: d.id,
              docTitle: String(d.name || '').replace(/\.md$/i, ''),
              reason: `'${kwLabel}' 일괄 삭제 요청`,
              _checked: true
            })),
            status: 'pending',
            logs: []
          }];
          finalReply = `'${kwLabel}' 관련 카드 **${targetDocs.length}건**을 찾았습니다. 삭제할 대상을 확인하신 뒤 **[실행 컨펌]**을 눌러 주세요.`;
        }
      }
    }

    // 과거 시간 배치 방지 안전망: "빈 일정/빈 시간/기간 지나간" 배치 요청에서 모델이 실수로 현재 시각(nowHm) 이전 시간을 넣었으면 남은 미래 빈 시간대로 자동 보정
    const isFreeSlotReq = /(빈\s*일정|빈\s*시간|남는\s*시간|기간\s*지나간|밀린|미뤄진|비어\s*있는)/.test(pText);
    const hasExplicitClockInPrompt = /\d{1,2}\s*시|\d{1,2}:\d{2}/.test(pText);
    if (proposals.length > 0 && isFreeSlotReq && !hasExplicitClockInPrompt) {
      let slotCursor = Math.min(23 * 60 + 30, nowTotalMins + 5);
      let shiftedAny = false;
      const pickNextFutureSlot = (durMins = 60) => {
        for (const sl of todayRemainingSlots) {
          const s = Math.max(sl.startMins, slotCursor);
          if (sl.endMins - s >= Math.min(30, durMins)) {
            const e = Math.min(sl.endMins, s + durMins);
            slotCursor = e + 10;
            return { date: todayYmdNow, startTime: fmtMinsToHm(s), endTime: fmtMinsToHm(e) };
          }
        }
        // 오늘 남은 빈 시간이 부족하면 내일 첫 빈 시간으로
        const tmSlot = tomorrowFreeSlots[0] || { startMins: 9 * 60, endMins: 22 * 60 };
        const s = tmSlot.startMins;
        const e = Math.min(tmSlot.endMins, s + durMins);
        tmSlot.startMins = e + 10;
        return { date: tomorrowYmdNow, startTime: fmtMinsToHm(s), endTime: fmtMinsToHm(e) };
      };
      proposals[0].actions.forEach((act) => {
        if (!act || !['create_task', 'update_task'].includes(act.op)) return;
        const sd = String(act.startDate || '').slice(0, 10);
        const stM = parseHmToMins(act.startTime);
        if ((sd && sd < todayYmdNow) || (sd === todayYmdNow && stM !== null && stM < nowTotalMins)) {
          const enM = parseHmToMins(act.endTime);
          const dur = (stM !== null && enM !== null && enM > stM) ? (enM - stM) : 60;
          const nextSlot = pickNextFutureSlot(dur);
          act.startDate = nextSlot.date;
          act.endDate = nextSlot.date;
          act.startTime = nextSlot.startTime;
          act.endTime = nextSlot.endTime;
          shiftedAny = true;
        }
      });
      if (shiftedAny) {
        finalReply = `${finalReply}\n\n*(⏰ 현재 시각 ${nowHm} 기준으로 이미 지난 시간대 대신 **이후 빈 시간대**로 자동 보정했습니다.)*`;
      }
    }

    // 실행 계획이 있는데 AI가 "완료 처리했습니다"처럼 과거형으로 허풍쳤다면 컨펌 안내 문구로 교정
    if (proposals.length > 0 && /(완료\s*처리했|반영했|삭제했|변경했|수정했|처리했습니다|적용했습니다)/.test(finalReply) && !/컨펌/.test(finalReply)) {
      finalReply = `${finalReply}\n\n*(아직 DB에 반영되지 않았습니다. 아래 **[실행 컨펌]**을 눌러야 실제로 적용됩니다.)*`;
    }

    const isSummaryQuery = /(요약|조회|찾아|알려줘|정리해)/.test(String(userPrompt || ''));
    const looksLikeEmptyStub = proposals.length === 0 && finalReply.length < 85 && /(요약해\s*드립니다|조회하여|확인해\s*드리|정리해\s*드리|알려\s*드리)/.test(finalReply);
    if (isSummaryQuery && looksLikeEmptyStub) {
      if (matchedRestricted.length > 0) {
        const pick = matchedRestricted.slice(0, 8);
        proposals = [{
          id: `prop_${Date.now()}_read`,
          badge: '일시 열람 요청',
          title: `🔒 보안 문서 ${pick.length}건 일시 열람 및 요약`,
          summary: `요청하신 내용과 관련된 보안/비공개 문서 ${pick.length}건을 1회만 일시 열람하여 요약합니다.`,
          reason: '보안이 설정된 문서의 본문을 확인하기 위해 1회 일시 열람 승인이 필요합니다.',
          actions: [{
            op: 'request_temp_read',
            docIds: pick.map((d) => d.id),
            docTitles: pick.map((d) => String(d.name || '').replace(/\.md$/i, '')),
            reason: '사용자 요약 요청에 따른 1회 일시 열람',
            summaryPrompt: userPrompt,
            _checked: true
          }],
          status: 'pending',
          logs: []
        }];
        finalReply = `요청하신 주제와 관련된 보안/비공개 문서 ${pick.length}건을 찾았습니다. 아래에서 **일시 열람을 컨펌**해 주시면 본문을 1회만 확인해 바로 요약해 드리겠습니다.`;
      } else {
        const matchedOpen = allDocs
          .map((d) => ({ d, s: scoreDocMatch(d, true) }))
          .filter((x) => x.s > 0)
          .sort((a, b) => b.s - a.s)
          .slice(0, 10)
          .map((x) => x.d);
        if (matchedOpen.length > 0) {
          const docsBody = matchedOpen.map((d, i) => `### [${i + 1}] ${String(d.name || '').replace(/\.md$/i, '')}\n${String(d.summary || '(내용 없음)').slice(0, 2500)}`).join('\n\n---\n\n');
          finalReply = await callSmartLLM({
            provider,
            model,
            apiKey,
            systemPrompt: '당신은 Second Brain OS의 AI비서입니다. 아래 문서들의 핵심 내용을 한국어 마크다운 불릿으로 정확하고 깔끔하게 요약해 주세요.',
            messages: [{ role: 'user', content: `요청: ${userPrompt}\n\n=== 검색된 관련 문서 (${matchedOpen.length}건) ===\n\n${docsBody}` }]
          });
        } else {
          finalReply = `현재 DB에서 해당 키워드(${qTokens.slice(0, 4).join(', ') || '요청어'})와 일치하는 공개 문서를 찾지 못했습니다.`;
        }
      }
    }

    pushApiHistoryEntry('user', userPrompt);
    pushApiHistoryEntry('assistant', finalReply);

    return {
      reply: finalReply,
      proposals,
      learnedMemory: memList.join(' · ')
    };
  }

  function executeActions(actions) {
    const Store = global.BrainStore;
    if (!Store || !Array.isArray(actions)) return { ok: false, logs: [], tempReadRequests: [] };
    Store.saveStateForUndo?.();

    const logs = [];
    const tempReadRequests = [];
    const createdProjByName = new Map();
    const createdDocByTitle = new Map();

    const getDailyFolder = () => {
      const root = Store.state.fileSystem;
      if (!Array.isArray(root.children)) root.children = [];
      let f = root.children.find((c) => c.type === 'folder' && c.name === '일일 메모');
      if (!f) {
        f = Store.touchNode({ id: Store.genId(), type: 'folder', name: '일일 메모', icon: '📝', children: [] });
        root.children.unshift(f);
      }
      if (!Array.isArray(f.children)) f.children = [];
      return f;
    };

    const normalizeParaType = (rawType) => {
      const t = String(rawType || '').trim().toLowerCase();
      if (t === 'project' || t === 'projects' || t === 'p' || t.includes('프로젝트')) return 'project';
      if (t === 'area' || t === 'areas' || t === 'a' || t.includes('영역')) return 'area';
      if (t === 'resource' || t === 'resources' || t === 'r' || t === 's' || t.includes('자료') || t.includes('리소스')) return 'resource';
      if (t === 'archive' || t === 'archives' || t.includes('보관') || t.includes('아카이브')) return 'archive';
      return 'project';
    };

    const resolveDoc = (act) => {
      const idCandidates = [act.docId, act.cardId, act.nodeId, act.id].filter(Boolean);
      for (const cid of idCandidates) {
        const hit = Store.findNodeAndParent(String(cid).trim())?.node;
        if (hit && hit.type === 'doc') return hit;
      }
      const titleCand = String(act.docTitle || act.cardTitle || act.title || act.name || '').replace(/\.md$/i, '').trim().toLowerCase();
      if (titleCand) {
        const allDocs = Store.collectAllNodes(Store.state.fileSystem).filter((n) => n && n.type === 'doc');
        // 1) 수신함(미분류) 문서 중 정확/부분 일치 우선
        const inboxDocs = Store.getUnassignedNodes().filter((n) => n && n.type === 'doc');
        const cleanName = (d) => String(d.name || '').replace(/\.md$/i, '').trim().toLowerCase();
        const exactInbox = inboxDocs.find((d) => cleanName(d) === titleCand);
        if (exactInbox) return exactInbox;
        const partialInbox = inboxDocs.find((d) => cleanName(d).includes(titleCand) || titleCand.includes(cleanName(d)));
        if (partialInbox) return partialInbox;
        // 2) 전체 문서 중 정확 일치 -> 공백/기호 정규화 일치 -> 부분 일치
        const exactAll = allDocs.find((d) => cleanName(d) === titleCand);
        if (exactAll) return exactAll;
        const normKey = (s) => String(s || '').replace(/[\s:：·\-()\[\]]+/g, '').toLowerCase();
        const normCand = normKey(titleCand);
        if (normCand) {
          const normHit = allDocs.find((d) => normKey(cleanName(d)) === normCand);
          if (normHit) return normHit;
        }
        const partialAll = allDocs.find((d) => cleanName(d).includes(titleCand) || (cleanName(d).length >= 3 && titleCand.includes(cleanName(d))));
        if (partialAll) return partialAll;
      }
      return null;
    };

    const createdParaByKey = new Map();
    const resolveParaId = (rawParaType, id, name, { autoCreate = false } = {}) => {
      const paraType = normalizeParaType(rawParaType);
      const findById = (eid) => (Store.findParaEntity ? Store.findParaEntity(eid) : Store.getParaEntityById?.(eid));
      if (id && findById(String(id).trim())) return String(id).trim();
      if (name) {
        // 접두사 코드 제거 (예: "[P1] 세컨드 브레인", "P1:세컨드 브레인", "A2 업무")
        const rawClean = String(name).trim();
        const clean = rawClean.replace(/^\[?[PAR]\d+(?:-\d+)*\]?[:\s-]*/i, '').trim() || rawClean;
        const cacheKey = `${paraType}::${clean.toLowerCase()}`;
        if (paraType === 'project' && createdProjByName.has(clean)) return createdProjByName.get(clean);
        if (createdParaByKey.has(cacheKey)) return createdParaByKey.get(cacheKey);

        const list = Store.getParaEntities(paraType, { onlyActive: false }) || [];
        const exact = list.find((e) => String(e.name || '').trim().toLowerCase() === clean.toLowerCase());
        if (exact) return exact.id;
        const partial = list.find((e) => {
          const en = String(e.name || '').trim().toLowerCase();
          return en && (en.includes(clean.toLowerCase()) || clean.toLowerCase().includes(en));
        });
        if (partial) return partial.id;

        if (autoCreate && clean && ['project', 'area', 'resource'].includes(paraType)) {
          const created = Store.declareParaEntity({
            paraType,
            name: clean,
            description: 'AI비서 수신함 분류 과정에서 자동 생성됨'
          });
          if (created) {
            createdParaByKey.set(cacheKey, created.id);
            if (paraType === 'project') createdProjByName.set(clean, created.id);
            const pLabel = paraType === 'project' ? '🚀 새 프로젝트' : (paraType === 'area' ? '🧭 새 영역' : '📚 새 자료');
            logs.push(`${pLabel} 자동 생성: ${created.name}`);
            return created.id;
          }
        }
      }
      return '';
    };

    const linkDocToPara = (doc, pType, rawId, rawName) => {
      if (!doc) return false;
      const normType = normalizeParaType(pType);
      if (normType === 'archive') {
        let archEnt = (Store.getParaEntities('archive', { onlyActive: false }) || [])[0];
        if (!archEnt) {
          archEnt = Store.declareParaEntity({ paraType: 'archive', name: '보관함', description: 'AI비서 수신함 정리 보관함' });
        }
        if (archEnt) {
          Store.addRelation({ sourceId: doc.id, targetId: archEnt.id, type: 'archive', label: 'AI 보관' });
          logs.push(`📦 보관함 이동: "${String(doc.name || '').replace(/\.md$/i, '')}" → [보관함]`);
          return true;
        }
        return false;
      }
      if (!rawId && !rawName) return false;
      const tid = resolveParaId(normType, rawId, rawName, { autoCreate: true });
      if (!tid) return false;
      const ent = Store.findParaEntity ? Store.findParaEntity(tid) : Store.getParaEntityById?.(tid);
      const exists = (Store.state.relations || []).some((r) => r.type === normType && ((r.sourceId === doc.id && r.targetId === tid) || (r.sourceId === tid && r.targetId === doc.id)));
      if (!exists) Store.addRelation({ sourceId: doc.id, targetId: tid, type: normType, label: ent?.name || 'AI 배정' });
      if (normType === 'resource' && (!doc.cardRole || doc.cardRole === 'I')) {
        Store.setCardRole?.(doc, 'S');
      }
      const badge = normType === 'project' ? '🚀 프로젝트' : (normType === 'area' ? '🧭 영역' : '📚 자료');
      logs.push(`🔗 ${badge} 지정: "${String(doc.name || '').replace(/\.md$/i, '')}" → [${ent?.name || rawName || tid}]`);
      return true;
    };

    const applyAnyParaFields = (doc, act) => {
      let linked = false;
      if (Array.isArray(act._targets) && act._targets.length > 0) {
        act._targets.forEach((t) => {
          if (!t || (!t.paraId && !t.paraName)) return;
          if (linkDocToPara(doc, t.paraType || 'project', t.paraId || '', t.paraName || '')) linked = true;
        });
        if (linked) return true;
      }
      if (act.projectId || act.projectName) {
        if (linkDocToPara(doc, 'project', act.projectId, act.projectName)) linked = true;
      }
      if (act.areaId || act.areaName) {
        if (linkDocToPara(doc, 'area', act.areaId, act.areaName)) linked = true;
      }
      if (act.resourceId || act.resourceName) {
        if (linkDocToPara(doc, 'resource', act.resourceId, act.resourceName)) linked = true;
      }
      if (act.paraType || act.paraId || act.paraName || act.targetId || act.targetName) {
        const pt = act.paraType || (act.op === 'assign_area' ? 'area' : (act.op === 'assign_resource' || act.op === 'link_resource' ? 'resource' : 'project'));
        if (linkDocToPara(doc, pt, act.paraId || act.targetId || '', act.paraName || act.targetName || '')) linked = true;
      }
      return linked;
    };

    actions.forEach((act) => {
      if (!act || !act.op) return;
      const op = String(act.op || '').trim().toLowerCase();
      if (op === 'create_project') {
        const name = String(act.name || '').trim();
        if (!name) return;
        const proj = Store.declareParaEntity({
          paraType: 'project',
          name,
          parentProjectId: act.parentProjectId || '',
          dueDate: act.dueDate || '',
          description: act.description || ''
        });
        if (proj) {
          createdProjByName.set(name, proj.id);
          logs.push(`🚀 새 프로젝트 생성: ${Store.getParaCode(proj)} ${proj.name}`);
        }
      } else if (op === 'update_project') {
        const ent = Store.findParaEntity(act.projectId);
        if (!ent) return;
        const patch = {};
        if (typeof act.progress === 'number') patch.progress = Math.max(0, Math.min(100, act.progress));
        if (act.status) patch.status = act.status;
        if (act.dueDate !== undefined) patch.dueDate = act.dueDate;
        Store.updateParaEntity(ent.id, patch);
        if (typeof act.parentProjectId === 'string') Store.setProjectParent?.(ent.id, act.parentProjectId);
        logs.push(`🛠️ 프로젝트 수정: ${ent.name}`);
      } else if (op === 'create_location' || op === 'save_location') {
        const pName = String(act.name || act.title || '').trim();
        const pAddr = String(act.address || act.location || pName).trim();
        if (!pName) return;
        const folder = getDailyFolder();
        const todayStr = getTodayYMD(0);
        const existing = (Store.getSavedLocations ? Store.getSavedLocations() : []).find((p) => p.name.toLowerCase() === pName.toLowerCase());
        if (existing?.doc) {
          existing.doc.location = pAddr;
          existing.doc.geoLat = null;
          existing.doc.geoLng = null;
          Store.touchNode(existing.doc);
          logs.push(`📍 저장 장소 갱신: ${pName} (${pAddr})`);
        } else {
          const doc = Store.touchNode({
            id: Store.genId(),
            type: 'doc',
            name: pName.endsWith('.md') ? pName : `${pName}.md`,
            icon: '📍',
            tag: `#장소 #${todayStr}`,
            customTags: ['장소'],
            cardRole: 'L',
            cardKind: 'location',
            location: pAddr,
            completed: false,
            summary: `# ${pName}\n\n- 주소: ${pAddr}\n`,
            dailyDate: todayStr
          });
          folder.children.unshift(doc);
          logs.push(`📍 저장 장소 등록: ${pName} (${pAddr})`);
        }
      } else if (op === 'create_task') {
        const title = String(act.title || '').trim();
        if (!title) return;
        const folder = getDailyFolder();
        const todayStr = getTodayYMD(0);
        const defWin = Store.getDefaultTaskTimeWindow ? Store.getDefaultTaskTimeWindow() : null;
        const hasProject = Boolean(act.projectId || act.projectName);
        const startDate = String(act.startDate || '').trim() || ((act.isToday || hasProject || !act.endDate) ? todayStr : '');
        const endDate = String(act.endDate || '').trim() || startDate;
        const naText = String(act.nextAction || '').trim();

        // 시작·종료 시각 기본값: 별도 지시 없으면 생성 시각 기준 +1시간 (다중일 간트 막대는 제외)
        const isSingleDayToday = startDate === todayStr && endDate === todayStr;
        let finalStartTime = String(act.startTime || '').trim();
        let finalEndTime = String(act.endTime || '').trim();
        if (!finalStartTime && isSingleDayToday && defWin) {
          finalStartTime = defWin.startTime;
          finalEndTime = finalEndTime || defWin.endTime;
        } else if (finalStartTime && !finalEndTime && /^\d{1,2}:\d{2}$/.test(finalStartTime)) {
          const [hh, mm] = finalStartTime.split(':').map(Number);
          const endM = Math.min(23 * 60 + 59, hh * 60 + mm + 60);
          finalEndTime = `${String(Math.floor(endM / 60)).padStart(2, '0')}:${String(endM % 60).padStart(2, '0')}`;
        }

        // 저장 장소 별칭("집", "![집]") 자동 해석
        const rawLoc = String(act.location || '').trim();
        const resolvedLoc = rawLoc && Store.resolveSavedLocation ? Store.resolveSavedLocation(rawLoc) : null;
        const finalLocation = resolvedLoc?.matched ? resolvedLoc.address : rawLoc;

        let prevDoc = null;
        if (act.prevStepTitle && createdDocByTitle.has(String(act.prevStepTitle).trim())) {
          prevDoc = createdDocByTitle.get(String(act.prevStepTitle).trim());
        }

        const doc = Store.touchNode({
          id: Store.genId(),
          type: 'doc',
          name: title.endsWith('.md') ? title : `${title}.md`,
          icon: '☑️',
          tag: `#T${startDate ? ` #${startDate}` : ''}`,
          customTags: ['T'],
          cardRole: 'T',
          cardKind: 'task',
          isTodayCore: Boolean(act.isCore),
          isUrgent: Boolean(act.isUrgent),
          isSchedule: Boolean(act.isSchedule || finalStartTime || finalLocation),
          travelMins: Number.isFinite(Number(act.travelMins)) ? Number(act.travelMins) : undefined,
          bufferMins: Number.isFinite(Number(act.bufferMins)) ? Number(act.bufferMins) : undefined,
          completed: act.status === 'done',
          completedAt: act.status === 'done' ? Date.now() : 0,
          status: ['todo', 'doing', 'blocked', 'done'].includes(act.status) ? act.status : 'todo',
          blockedReason: String(act.blockedReason || '').trim(),
          assignedAgent: String(act.assignedAgent || '').trim(),
          startDate,
          endDate,
          startTime: finalStartTime,
          endTime: finalEndTime,
          coreTime: finalStartTime,
          location: finalLocation,
          prevStepId: prevDoc ? prevDoc.id : '',
          nextStepId: '',
          nextActions: naText ? [{ id: Store.genId(), text: naText, done: false }] : [],
          summary: `# ${title}\n\n${finalLocation ? `- 장소: ${finalLocation}\n` : ''}${naText ? `- ⚡ 다음 행동: ${naText}\n` : ''}`,
          dailyDate: startDate || todayStr
        });
        if (prevDoc) {
          prevDoc.nextStepId = doc.id;
          Store.touchNode(prevDoc);
        }
        folder.children.unshift(doc);
        createdDocByTitle.set(title, doc);

        logs.push(`☑️ 할일 생성: ${title}${finalStartTime ? ` (${finalStartTime}${finalEndTime ? `~${finalEndTime}` : ''})` : ''}${finalLocation ? ` · 📍${finalLocation}` : ''}${naText ? ` (▶ ${naText})` : ''}`);
        applyAnyParaFields(doc, act);
      } else if (op === 'rename_doc' || op === 'rename_task' || op === 'rename_card' || op === 'update_title') {
        const doc = resolveDoc(act);
        if (!doc) {
          logs.push(`⚠️ 제목 변경 실패 (문서를 찾지 못함: ${act.docId || act.docTitle || act.title || 'ID 없음'})`);
          return;
        }
        const oldTitle = String(doc.name || '').replace(/\.md$/i, '').trim();
        const nextTitle = String(act.newTitle || (act.title && act.title !== oldTitle ? act.title : '') || '').replace(/\.md$/i, '').trim();
        if (!nextTitle || nextTitle === oldTitle) {
          logs.push(`ℹ️ 제목 변경 생략 (변경 없음: "${oldTitle}")`);
          return;
        }
        const hadMd = /\.md$/i.test(String(doc.name || ''));
        const hasExt = /\.[a-z0-9]{1,6}$/i.test(nextTitle);
        doc.name = (hadMd || !hasExt) ? `${nextTitle}.md` : nextTitle;
        if (typeof doc.summary === 'string' && doc.summary.startsWith(`# ${oldTitle}`)) {
          doc.summary = `# ${nextTitle}${doc.summary.slice(`# ${oldTitle}`.length)}`;
        }
        Store.touchNode(doc);
        logs.push(`✏️ 제목 변경: "${oldTitle}" → "${nextTitle}"`);
      } else if (op === 'update_task' || op === 'update_doc') {
        const doc = resolveDoc(act);
        if (!doc) {
          logs.push(`⚠️ 수정 대상 문서를 찾지 못했습니다 (${act.docId || act.docTitle || act.title || 'ID 없음'})`);
          return;
        }
        const oldTitle = String(doc.name || '').replace(/\.md$/i, '').trim();
        const requestedTitle = String(act.newTitle || (act.title && (!act.docTitle || act.title !== act.docTitle) ? act.title : '') || '').replace(/\.md$/i, '').trim();
        if (requestedTitle && requestedTitle !== oldTitle) {
          const hadMd = /\.md$/i.test(String(doc.name || ''));
          const hasExt = /\.[a-z0-9]{1,6}$/i.test(requestedTitle);
          doc.name = (hadMd || !hasExt) ? `${requestedTitle}.md` : requestedTitle;
          if (typeof doc.summary === 'string' && doc.summary.startsWith(`# ${oldTitle}`)) {
            doc.summary = `# ${requestedTitle}${doc.summary.slice(`# ${oldTitle}`.length)}`;
          }
          logs.push(`✏️ 제목 변경: "${oldTitle}" → "${requestedTitle}"`);
        }
        if (act.cardRole && ['T', 'M', 'S', 'R'].includes(act.cardRole)) {
          const prevRole = Store.getCardRole(doc);
          Store.setCardRole?.(doc, act.cardRole);
          if (prevRole !== act.cardRole) {
            const rLbl = { T: '할일(T)', M: '마일스톤(M)', R: '자료(R)', S: '소스(S)' };
            logs.push(`🔄 역할 전환: "${String(doc.name || '').replace(/\.md$/i, '')}" (${rLbl[prevRole] || prevRole} → ${rLbl[act.cardRole] || act.cardRole})`);
          }
        }
        if (act.isToday === true && !act.startDate && !doc.startDate) {
          doc.startDate = todayStr;
          if (!act.endDate && !doc.endDate) doc.endDate = todayStr;
        }
        if (typeof act.isCore === 'boolean') doc.isTodayCore = act.isCore;
        if (typeof act.isUrgent === 'boolean') doc.isUrgent = act.isUrgent;
        if (act.assignedAgent !== undefined) doc.assignedAgent = String(act.assignedAgent || '').trim();
        if (act.blockedReason !== undefined) doc.blockedReason = String(act.blockedReason || '').trim();
        if (act.status && ['todo', 'doing', 'blocked', 'done'].includes(act.status)) {
          if (Store.setDocStatus) {
            Store.setDocStatus(doc, act.status, { blockedReason: act.blockedReason, silent: true });
          } else {
            doc.status = act.status;
            doc.completed = act.status === 'done';
            doc.completedAt = act.status === 'done' ? Date.now() : 0;
          }
        } else if (typeof act.completed === 'boolean') {
          if (Store.setDocStatus) {
            Store.setDocStatus(doc, act.completed ? 'done' : 'todo', { silent: true });
          } else {
            doc.completed = act.completed;
            doc.completedAt = act.completed ? Date.now() : 0;
          }
        }
        if (act.startDate !== undefined) doc.startDate = act.startDate;
        if (act.endDate !== undefined) doc.endDate = act.endDate;
        if (act.startDate !== undefined || act.endDate !== undefined) {
          Store.syncParentTaskPeriod?.(doc);
        }
        if (act.startTime !== undefined) { doc.startTime = act.startTime; doc.coreTime = act.startTime; }
        if (act.endTime !== undefined) doc.endTime = act.endTime;
        if (act.location !== undefined) doc.location = String(act.location || '').trim();
        if (typeof act.isSchedule === 'boolean') doc.isSchedule = act.isSchedule;
        if (Number.isFinite(Number(act.travelMins))) doc.travelMins = Number(act.travelMins);
        if (Number.isFinite(Number(act.bufferMins))) doc.bufferMins = Number(act.bufferMins);
        if (act.nextAction) {
          if (!Array.isArray(doc.nextActions)) doc.nextActions = [];
          const open = doc.nextActions.find((a) => a && !a.done);
          if (open) open.text = act.nextAction;
          else doc.nextActions.unshift({ id: Store.genId(), text: act.nextAction, done: false });
        }
        applyAnyParaFields(doc, act);
        Store.touchNode(doc);
        logs.push(`✏️ 할일 수정: ${String(doc.name || '').replace(/\.md$/i, '')}`);
      } else if (['assign_para', 'assign_project', 'assign_area', 'assign_resource', 'link_project', 'link_resource', 'move_to_project', 'classify', 'move_doc'].includes(op)) {
        const doc = resolveDoc(act);
        if (!doc) {
          logs.push(`⚠️ 분류 실패 (문서를 찾지 못함: ${act.docId || act.docTitle || act.title || '미지정'})`);
          return;
        }
        const oldTitle = String(doc.name || '').replace(/\.md$/i, '').trim();
        const reqNewTitle = String(act.newTitle || '').replace(/\.md$/i, '').trim();
        let renamed = false;
        if (reqNewTitle && reqNewTitle !== oldTitle) {
          const hadMd = /\.md$/i.test(String(doc.name || ''));
          const hasExt = /\.[a-z0-9]{1,6}$/i.test(reqNewTitle);
          doc.name = (hadMd || !hasExt) ? `${reqNewTitle}.md` : reqNewTitle;
          if (typeof doc.summary === 'string' && doc.summary.startsWith(`# ${oldTitle}`)) {
            doc.summary = `# ${reqNewTitle}${doc.summary.slice(`# ${oldTitle}`.length)}`;
          }
          renamed = true;
          logs.push(`✏️ 제목 변경: "${oldTitle}" → "${reqNewTitle}"`);
        }
        const didLink = applyAnyParaFields(doc, act);
        if (!didLink && !renamed) {
          logs.push(`⚠️ 분류 실패 (대상 프로젝트/영역/자료 미지정: "${String(doc.name || '').replace(/\.md$/i, '')}")`);
          return;
        }
        if (act.cardRole && ['T', 'M', 'S', 'R'].includes(act.cardRole)) {
          Store.setCardRole?.(doc, act.cardRole);
        }
        if (act.nextAction) {
          if (!Array.isArray(doc.nextActions)) doc.nextActions = [];
          if (!doc.nextActions.some((a) => a && !a.done && a.text === act.nextAction)) {
            doc.nextActions.unshift({ id: Store.genId(), text: act.nextAction, done: false });
          }
        }
        Store.touchNode(doc);
      } else if (op === 'create_resource_doc') {
        const title = String(act.title || '').trim();
        if (!title) return;
        const folder = getDailyFolder();
        const doc = Store.touchNode({
          id: Store.genId(),
          type: 'doc',
          name: title.endsWith('.md') ? title : `${title}.md`,
          icon: '📚',
          tag: '#자료 #R',
          customTags: ['자료', 'R'],
          cardRole: 'R',
          cardKind: 'doc',
          summary: act.summary || `# ${title}\n\n`
        });
        folder.children.unshift(doc);
        logs.push(`📚 자료 생성: ${title}`);
        applyAnyParaFields(doc, act);
      } else if (['delete_doc', 'delete_task', 'remove_doc', 'remove_task', 'delete'].includes(op)) {
        const doc = resolveDoc(act);
        if (!doc) {
          logs.push(`⚠️ 삭제 실패 (문서를 찾지 못함: ${act.docId || act.docTitle || act.title || '미지정'})`);
          return;
        }
        if (String(doc.name || '').trim() === INDEX_DOC_NAME) {
          logs.push(`⚠️ 인덱스 문서는 보호되어 삭제할 수 없습니다.`);
          return;
        }
        const found = Store.findNodeAndParent(doc.id);
        if (found?.parent && Array.isArray(found.parent.children)) {
          Store.recordDeletedNode?.(doc);
          found.parent.children = found.parent.children.filter((c) => c.id !== doc.id);
          Store.state.relations = (Store.state.relations || []).filter((r) => r.sourceId !== doc.id && r.targetId !== doc.id);
          logs.push(`🗑️ 삭제 완료: "${String(doc.name || '').replace(/\.md$/i, '')}"${act.reason ? ` (${act.reason})` : ''}`);
        } else {
          logs.push(`⚠️ 삭제 실패 (상위 폴더 없음: "${String(doc.name || '').replace(/\.md$/i, '')}")`);
        }
      } else if (op === 'set_routine') {
        const rawDays = act.days || act.routineDays || act.routine?.days || [];
        const normDays = global.BrainViewEngine?.normalizeRoutineDays
          ? global.BrainViewEngine.normalizeRoutineDays(rawDays)
          : [];
        if (normDays.length === 0) {
          logs.push(`⚠️ 루틴 설정 실패 (반복 요일이 지정되지 않음: ${act.title || act.docTitle || '미지정'})`);
          return;
        }
        const rTime = String(act.time || act.routineTime || act.startTime || act.routine?.time || '').trim();
        let doc = resolveDoc(act);
        if (!doc) {
          const title = String(act.title || act.docTitle || '').trim();
          if (!title) return;
          const folder = getDailyFolder();
          const naText = String(act.nextAction || '').trim();
          doc = Store.touchNode({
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
            nextActions: naText ? [{ id: Store.genId(), text: naText, done: false }] : [],
            summary: `# ${title}\n\n${naText ? `- ⚡ 다음 행동: ${naText}\n` : ''}`,
            dailyDate: getTodayYMD(0)
          });
          folder.children.unshift(doc);
        }
        doc.routine = {
          enabled: true,
          days: normDays,
          time: rTime,
          checkedDates: (doc.routine?.checkedDates && typeof doc.routine.checkedDates === 'object') ? doc.routine.checkedDates : {},
          lastCompletedDate: doc.routine?.lastCompletedDate || '',
          calendarSyncedUntil: doc.routine?.calendarSyncedUntil || '',
          gcalSeriesIds: Array.isArray(doc.routine?.gcalSeriesIds) ? doc.routine.gcalSeriesIds : []
        };
        doc.completed = false;
        if (rTime) {
          doc.startTime = rTime;
          doc.coreTime = rTime;
        }
        if (act.nextAction) {
          if (!Array.isArray(doc.nextActions)) doc.nextActions = [];
          if (!doc.nextActions.some((a) => a && !a.done && a.text === act.nextAction)) {
            doc.nextActions.unshift({ id: Store.genId(), text: act.nextAction, done: false });
          }
        }
        applyAnyParaFields(doc, act);
        Store.touchNode(doc);
        global.BrainGoogleCalendar?.syncRoutinesToGoogleCalendar?.({ interactive: false, targetDoc: doc, showToast: false, force: true });
        const badge = global.BrainViewEngine?.formatRoutineBadge?.(doc) || '🔁 루틴';
        logs.push(`${badge} 설정 완료 (루틴함 등록 + 캘린더 1개월 반영): "${String(doc.name || '').replace(/\.md$/i, '')}"`);
      } else if (op === 'delete_routine' || op === 'remove_routine') {
        const doc = resolveDoc(act);
        if (!doc) {
          logs.push(`⚠️ 루틴 삭제 실패 (문서를 찾지 못함: ${act.docId || act.docTitle || act.title || '미지정'})`);
          return;
        }
        const cleanTitle = String(doc.name || '').replace(/\.md$/i, '');
        if (doc.routine?.gcalSeriesIds?.length) {
          global.BrainGoogleCalendar?.removeRoutineFromGoogleCalendar?.(doc);
        }
        if (act.deleteCard) {
          const found = Store.findNodeAndParent(doc.id);
          if (found?.parent && Array.isArray(found.parent.children)) {
            Store.recordDeletedNode?.(doc);
            found.parent.children = found.parent.children.filter((c) => c.id !== doc.id);
            Store.state.relations = (Store.state.relations || []).filter((r) => r.sourceId !== doc.id && r.targetId !== doc.id);
            logs.push(`🗑️ 루틴 카드 삭제 완료: "${cleanTitle}"`);
          }
        } else {
          doc.routine = null;
          Store.touchNode(doc);
          logs.push(`🔕 반복 루틴 해제 완료: "${cleanTitle}"`);
        }
      } else if (op === 'set_today_route' || op === 'update_today_route' || op === 'set_route' || op === 'add_route_stops') {
        if (!global.BrainRouteWidget) {
          logs.push('⚠️ 오늘 일정 루트 위젯 모듈을 찾을 수 없습니다.');
        } else {
          if (act.originName || act.originAddress) {
            const curCfg = global.BrainRouteWidget.loadCfg();
            global.BrainRouteWidget.saveCfg({
              ...curCfg,
              originName: act.originName ? String(act.originName).trim() : curCfg.originName,
              originAddress: act.originAddress ? String(act.originAddress).trim() : curCfg.originAddress
            });
          }
          const rawStops = Array.isArray(act.stops) ? act.stops : (act.address ? [act] : []);
          const manualToSave = [];
          const appliedLabels = [];
          rawStops.forEach((st) => {
            if (!st) return;
            const addr = String(st.address || st.location || '').trim();
            const title = String(st.title || st.name || addr).trim();
            const time = String(st.time || '').trim();
            if (!addr) return;
            const linkedDoc = st.docId ? Store.findNodeById?.(st.docId) : null;
            if (linkedDoc && linkedDoc.type === 'doc') {
              linkedDoc.location = addr;
              if (time && !linkedDoc.startTime) {
                linkedDoc.startTime = time;
                linkedDoc.coreTime = time;
              }
              if (!linkedDoc.startDate) {
                linkedDoc.startDate = todayStr;
                linkedDoc.endDate = linkedDoc.endDate || todayStr;
              }
              Store.touchNode(linkedDoc);
            } else {
              manualToSave.push({ time, title, address: addr });
            }
            appliedLabels.push(`${time ? `${time} ` : ''}${title}(${addr})`);
          });
          if (manualToSave.length > 0 || act.replace === true) {
            global.BrainRouteWidget.setManualStops(manualToSave, { replace: act.replace !== false });
          } else {
            global.BrainRouteWidget.refreshMounted();
          }
          logs.push(`🗺️ 오늘 일정 루트 반영 완료 (${appliedLabels.length}곳): ${appliedLabels.join(' → ') || '출발지 갱신'}`);
        }
      } else if (op === 'request_temp_read' || op === 'temp_read' || op === 'read_docs') {
        const ids = Array.isArray(act.docIds) ? act.docIds : (act.docId ? [act.docId] : []);
        const titles = Array.isArray(act.docTitles) ? act.docTitles : (act.docTitle ? [act.docTitle] : []);
        tempReadRequests.push({
          docIds: ids.map((x) => String(x || '').trim()).filter(Boolean),
          docTitles: titles.map((x) => String(x || '').trim()).filter(Boolean),
          reason: String(act.reason || '요약 요청').trim(),
          summaryPrompt: String(act.summaryPrompt || act.prompt || '승인된 문서들의 핵심 내용을 구조화하여 요약해 주세요.').trim()
        });
        const labelStr = (titles.length > 0 ? titles : ids).slice(0, 5).join(', ');
        logs.push(`🔓 일시 열람 승인 완료 (${Math.max(ids.length, titles.length)}건): ${labelStr || '지정 문서'} — 1회 열람 후 요약 생성을 시작합니다.`);
      } else if (op === 'sync_google_calendar' || op === 'sync_calendar' || op === 'sync_gcal') {
        if (global.BrainGoogleCalendar?.syncTwoWayGoogleCalendar) {
          global.BrainGoogleCalendar.syncTwoWayGoogleCalendar({
            onDone: () => {
              global.BrainParaDashboard?.renderAll?.();
              global.BrainRouteWidget?.refreshMounted?.();
              if (global.BrainMobileView?.isActive?.()) global.BrainMobileView.render();
            }
          });
          logs.push('📅 Google Calendar 양방향 동기화(일정 + 루틴 1개월 반영) 실행');
        } else {
          logs.push('⚠️ Google Calendar 동기화 모듈을 찾을 수 없습니다.');
        }
      } else if (op === 'schedule_ai_task') {
        const added = addScheduledTask({
          runAtDate: act.runAtDate || act.date || getTodayYMD(1),
          runAtTime: act.runAtTime || act.time || '09:00',
          repeat: act.repeat || 'once',
          prompt: act.prompt || act.command || ''
        });
        if (added) {
          const repLbl = added.repeat === 'daily' ? '매일' : (added.repeat === 'weekly' ? '매주' : '1회');
          logs.push(`⏰ AI 자동 예약 등록 완료 (${added.runAtDate} ${added.runAtTime} · ${repLbl} · 무컨펌 자동 실행): "${added.prompt}"`);
        } else {
          logs.push('⚠️ 예약 등록 실패 (날짜 또는 명령 내용이 비어 있습니다)');
        }
      } else if (op === 'export_backup_json') {
        if (global.BrainAppAuth?.exportBackupJson) {
          global.BrainAppAuth.exportBackupJson();
          logs.push('⬇️ 로컬 전체 백업 JSON 파일 다운로드 실행');
        } else {
          logs.push('⚠️ 로컬 JSON 백업 기능을 찾을 수 없습니다.');
        }
      } else if (op === 'drive_daily_backup') {
        if (global.BrainAppAuth?.runDriveDailyBackup) {
          global.BrainAppAuth.runDriveDailyBackup();
          logs.push('🗓️ Google Drive 일일 DB 백업 요청 실행 (7일 보관)');
        } else {
          logs.push('⚠️ Google Drive 일일 백업 기능을 찾을 수 없습니다.');
        }
      } else if (op === 'drive_weekly_backup') {
        if (global.BrainAppAuth?.runDriveWeeklyBackup) {
          global.BrainAppAuth.runDriveWeeklyBackup();
          logs.push('🏛️ Google Drive 장기기억 주간 DB 영구 백업 요청 실행');
        } else {
          logs.push('⚠️ 장기기억 주간 백업 기능을 찾을 수 없습니다.');
        }
      } else if (op === 'drive_export') {
        if (global.BrainAppAuth?.exportDrive) {
          global.BrainAppAuth.exportDrive();
          logs.push('☁️⬆️ Google Drive 내보내기 비교 미리보기 창 열기');
        } else {
          logs.push('⚠️ Google Drive 내보내기 기능을 찾을 수 없습니다.');
        }
      } else if (op === 'drive_import') {
        if (global.BrainAppAuth?.importDrive) {
          global.BrainAppAuth.importDrive();
          logs.push('☁️⬇️ Google Drive 받아오기 비교 미리보기 창 열기');
        } else {
          logs.push('⚠️ Google Drive 받아오기 기능을 찾을 수 없습니다.');
        }
      } else {
        logs.push(`⚠️ 지원하지 않는 액션 무시됨: ${act.op}`);
      }
    });

    if (tempReadRequests.length === 0 || actions.some((a) => !['request_temp_read', 'temp_read', 'read_docs'].includes(String(a?.op || '').toLowerCase()))) {
      Store.persistFS();
      Store.persistRelations?.();
      Store.persistParaEntities?.();
      // 실행 후 DB 인덱스 문서 자동 갱신 (사용자 학습 메모는 유지)
      getOrUpdateIndexDoc({ force: true });
      global.BrainParaDashboard?.renderAll?.();
      global.BrainRouteWidget?.refreshMounted?.();
      if (global.BrainMobileView?.isActive?.()) global.BrainMobileView.render();
    }
    return { ok: true, logs, tempReadRequests };
  }

  function formatActionPill(a) {
    const op = String(a?.op || '').trim().toLowerCase();
    if (op === 'request_temp_read' || op === 'temp_read' || op === 'read_docs') {
      const list = Array.isArray(a.docTitles) && a.docTitles.length > 0 ? a.docTitles : (Array.isArray(a.docIds) ? a.docIds : []);
      return `🔓 일시 열람 요청 (${list.length}건): ${list.slice(0, 4).join(', ')}${list.length > 4 ? ` 외 ${list.length - 4}건` : ''}`;
    }
    if (op === 'create_location' || op === 'save_location') return `📍 저장 장소 등록: ${a.name || a.title || ''}${a.address ? ` (${a.address})` : ''}`;
    if (op === 'create_project') return `🚀 새 프로젝트: ${a.name}`;
    if (op === 'update_project') return `🛠️ 프로젝트 수정`;
    if (op === 'create_task') {
      const dtStr = a.startDate ? `${a.startDate.slice(5)}` : '';
      const tmStr = a.startTime ? `${a.startTime}${a.endTime ? `~${a.endTime}` : ''}` : '';
      const when = [dtStr, tmStr].filter(Boolean).join(' ');
      return `☑️ ${a.title}${when ? ` [⏰ ${when}]` : ''}${a.location ? ` (📍 ${a.location})` : ''}${a.nextAction ? ` (▶ ${a.nextAction})` : ''}${a.projectName ? ` → ${a.projectName}` : ''}`;
    }
    if (op === 'rename_doc' || op === 'rename_task' || op === 'rename_card' || op === 'update_title') {
      return `✏️ 제목 변경: "${a.docTitle || a.docId || '카드'}" → "${a.newTitle || a.title || ''}"`;
    }
    if (op === 'update_task' || op === 'update_doc') {
      const target = a.projectName || a.areaName || a.resourceName || a.paraName;
      const ren = a.newTitle ? ` → "${a.newTitle}"` : '';
      const dtStr = a.startDate ? `${a.startDate.slice(5)}` : '';
      const tmStr = a.startTime ? `${a.startTime}${a.endTime ? `~${a.endTime}` : ''}` : '';
      const when = [dtStr, tmStr].filter(Boolean).join(' ');
      const stRaw = String(a.status || '').trim().toLowerCase();
      const stBadge = (stRaw === 'done' || a.completed === true)
        ? '✅ 완료 처리'
        : (stRaw === 'doing' ? '🔵 진행 중'
        : (stRaw === 'blocked' ? `🚧 막힘${a.blockedReason ? `(${a.blockedReason})` : ''}`
        : (stRaw === 'todo' ? '📝 할 일' : '✏️ 수정')));
      return `${stBadge}: ${a.docTitle || a.title || a.nextAction || '일정/속성'}${ren}${when ? ` [⏰ ${when}]` : ''}${a.location ? ` (📍 ${a.location})` : ''}${target ? ` → ${target}` : ''}`;
    }
    if (['assign_para', 'assign_project', 'assign_area', 'assign_resource', 'link_project', 'link_resource', 'move_to_project', 'classify', 'move_doc'].includes(op)) {
      return `🔗 분류: ${a.docTitle || a.title || a.docId || '카드'} → ${a.paraName || a.projectName || a.areaName || a.resourceName || a.targetName || a.paraType || 'PARA'}`;
    }
    if (op === 'create_resource_doc') return `📚 자료: ${a.title}`;
    if (['delete_doc', 'delete_task', 'remove_doc', 'remove_task', 'delete'].includes(op)) return `🗑️ 삭제: ${a.docTitle || a.title || a.docId || '카드'}${a.reason ? ` (${a.reason})` : ''}`;
    if (op === 'export_backup_json') return '⬇️ 로컬 JSON 백업 파일 다운로드';
    if (op === 'drive_daily_backup') return '🗓️ Google Drive 일일 백업 (7일 보관)';
    if (op === 'drive_weekly_backup') return '🏛️ Google Drive 장기기억 주간 영구 백업';
    if (op === 'drive_export') return '☁️⬆️ Google Drive 내보내기 (비교 후 업로드)';
    if (op === 'drive_import') return '☁️⬇️ Google Drive 받아오기 (비교 후 내려받기)';
    if (op === 'set_routine') {
      const days = Array.isArray(a.days || a.routineDays) ? (a.days || a.routineDays).join('·') : '';
      const tm = a.time || a.routineTime || '';
      return `🔁 루틴 설정: ${a.title || a.docTitle || '할일'} (${days}${tm ? ` ${tm}` : ''})`;
    }
    if (op === 'delete_routine' || op === 'remove_routine') {
      return `${a.deleteCard ? '🗑️ 루틴 카드 삭제' : '🔕 루틴 해제'}: ${a.docTitle || a.title || a.docId || '할일'}`;
    }
    if (op === 'set_today_route' || op === 'update_today_route' || op === 'set_route' || op === 'add_route_stops') {
      const stops = Array.isArray(a.stops) ? a.stops : [];
      const chain = stops.map((s) => `${s.time ? `${s.time} ` : ''}${s.title || s.address}(${s.address || ''})`).join(' → ');
      return `🗺️ 오늘 일정 루트 입력 (${stops.length}곳): ${chain || '경유지 갱신'}`;
    }
    if (op === 'sync_google_calendar' || op === 'sync_calendar' || op === 'sync_gcal') {
      return '📅 Google Calendar 양방향 동기화 (일정 + 루틴 1개월)';
    }
    if (op === 'schedule_ai_task') {
      return `⏰ AI 예약 (${a.runAtDate || ''} ${a.runAtTime || '09:00'} · 무컨펌): ${a.prompt || a.command || ''}`;
    }
    return a.op;
  }

  const PARA_TYPE_OPTIONS = [
    { key: 'project', icon: '🚀', label: '프로젝트' },
    { key: 'area', icon: '🧭', label: '영역' },
    { key: 'resource', icon: '📚', label: '자료' }
  ];

  // 진행 중(비-아카이브) 프로젝트를 L1 루트 하나 아래에 딸려있는 L2, L3 계층별 그룹으로 반환
  function buildLeveledProjectGroups(projects) {
    const list = (Array.isArray(projects) ? projects : []).filter((p) => p && !p.archived && p.status !== 'archived' && p.status !== 'completed');
    const ordered = global.BrainViewEngine?.buildOrderedProjects
      ? global.BrainViewEngine.buildOrderedProjects(list).out
      : (() => {
          const byId = new Map(list.map((p) => [p.id, p]));
          const childrenMap = new Map();
          list.forEach((p) => {
            const pid = (p.parentProjectId && byId.has(p.parentProjectId)) ? p.parentProjectId : '__ROOT__';
            if (!childrenMap.has(pid)) childrenMap.set(pid, []);
            childrenMap.get(pid).push(p);
          });
          const out = [];
          const seen = new Set();
          const walk = (pid, lv) => {
            (childrenMap.get(pid) || [])
              .sort((a, b) => String(a.name || '').localeCompare(String(b.name || ''), 'ko'))
              .forEach((p) => {
                if (seen.has(p.id)) return;
                seen.add(p.id);
                out.push({ proj: p, level: lv });
                walk(p.id, lv + 1);
              });
          };
          walk('__ROOT__', 1);
          return out;
        })();

    const rootGroups = [];
    let curGroup = null;
    ordered.forEach(({ proj, level }) => {
      if (level === 1 || !curGroup) {
        curGroup = { rootName: proj.name, items: [{ ...proj, _level: 1 }] };
        rootGroups.push(curGroup);
      } else {
        curGroup.items.push({ ...proj, _level: level });
      }
    });
    return rootGroups;
  }

  function renderTargetSelectOptions(paraType, curTarget, entitiesByType, rootProjGroups) {
    const catLabelMap = { project: '프로젝트', area: '영역', resource: '자료' };
    const cleanTarget = String(curTarget || '').trim();
    if (paraType === 'project') {
      const allProjs = rootProjGroups.flatMap((g) => g.items);
      const hasInList = cleanTarget && allProjs.some((e) => String(e.name || '').trim().toLowerCase() === cleanTarget.toLowerCase());
      return `
        <option value="">-- 프로젝트 선택 --</option>
        ${cleanTarget && !hasInList ? `<option value="${esc(cleanTarget)}" selected>✨ ${esc(cleanTarget)} (신규 생성)</option>` : ''}
        ${rootProjGroups.map((g) => `
          <optgroup label="🚀 [L1] ${esc(g.rootName)}">
            ${g.items.map((e) => {
              const sel = cleanTarget && String(e.name || '').trim().toLowerCase() === cleanTarget.toLowerCase();
              const indent = e._level > 1 ? `${'\u00A0\u00A0'.repeat(Math.min(e._level - 1, 3))}${'↳'.repeat(Math.min(e._level - 1, 2))} ` : '';
              const label = `${indent}[L${e._level}] ${e.name}`;
              return `<option value="${esc(e.name)}"${sel ? ' selected' : ''}>${esc(label)}</option>`;
            }).join('')}
          </optgroup>
        `).join('')}
        <option value="__CUSTOM__">✏️ 새 이름 직접 입력...</option>
      `;
    }
    const list = (entitiesByType[paraType] || []).filter((e) => e && !e.archived && e.status !== 'archived');
    const hasInList = cleanTarget && list.some((e) => String(e.name || '').trim().toLowerCase() === cleanTarget.toLowerCase());
    return `
      <option value="">-- ${catLabelMap[paraType] || '대상'} 선택 --</option>
      ${cleanTarget && !hasInList ? `<option value="${esc(cleanTarget)}" selected>✨ ${esc(cleanTarget)} (신규 생성)</option>` : ''}
      ${list.map((e) => {
        const sel = cleanTarget && String(e.name || '').trim().toLowerCase() === cleanTarget.toLowerCase();
        return `<option value="${esc(e.name)}"${sel ? ' selected' : ''}>${esc(e.name)}</option>`;
      }).join('')}
      <option value="__CUSTOM__">✏️ 새 이름 직접 입력...</option>
    `;
  }

  function renderClassificationDraftForm(msg, prop) {
    const Store = global.BrainStore;
    const activeProjs = Store?.getParaEntities ? Store.getParaEntities('project', { onlyActive: true }) : [];
    const leveledProjGroups = buildLeveledProjectGroups(activeProjs);
    const entitiesByType = {
      project: activeProjs,
      area: Store?.getParaEntities ? Store.getParaEntities('area', { onlyActive: true }) : [],
      resource: Store?.getParaEntities ? Store.getParaEntities('resource', { onlyActive: true }) : []
    };

    const cardItems = [];
    const editItems = [];
    const otherActions = [];
    let checkedTotal = 0;
    let delCount = 0;

    prop.actions.forEach((act, idx) => {
      if (!act) return;
      if (isClassificationAction(act)) {
        if (act._checked !== false) checkedTotal += 1;
        if (act._isDelete) delCount += 1;
        cardItems.push({ act, idx });
      } else if (isEditableCardAction(act)) {
        if (act._checked !== false) checkedTotal += 1;
        editItems.push({ act, idx });
      } else {
        if (act._checked !== false) checkedTotal += 1;
        otherActions.push({ act, idx });
      }
    });

    const draftHeaderLabel = cardItems.length > 0
      ? `카드별 분류·제목 초안 · 선택 ${checkedTotal} / ${prop.actions.length}건`
      : `AI 수정·제목 변경 초안 · 선택 ${checkedTotal} / ${prop.actions.length}건`;

    return `
      <div class="aim-draft-wrap" style="margin-top:8px;">
        <div style="display:flex; align-items:center; justify-content:space-between; gap:6px; flex-wrap:wrap; padding:6px 8px; border-radius:8px; background:rgba(59,130,246,0.08); font-size:12px;">
          <div><b>${draftHeaderLabel}</b>${delCount > 0 ? ` (삭제 예정 ${delCount}건)` : ''}</div>
          <div style="display:flex; gap:4px; flex-wrap:wrap;">
            <button type="button" class="aim-pill-btn" data-draft-bulk="${esc(msg.id)}::${esc(prop.id)}::all" style="font-size:11px; padding:3px 7px;">☑️ 전체선택</button>
            <button type="button" class="aim-pill-btn" data-draft-bulk="${esc(msg.id)}::${esc(prop.id)}::none" style="font-size:11px; padding:3px 7px;">☐ 전체해제</button>
            ${delCount > 0 ? `<button type="button" class="aim-pill-btn" data-draft-bulk="${esc(msg.id)}::${esc(prop.id)}::nodelete" style="font-size:11px; padding:3px 7px;">🛡️ 삭제만 해제</button>` : ''}
          </div>
        </div>
        <div class="aim-draft-scroll" data-draft-scroll="${esc(msg.id)}::${esc(prop.id)}" style="max-height:390px; overflow-y:auto; display:flex; flex-direction:column; gap:6px; margin-top:8px; padding-right:2px;">
          ${cardItems.map(({ act, idx }) => {
            const checked = act._checked !== false;
            const isDel = Boolean(act._isDelete);
            const title = String(act.docTitle || act.title || act.docId || '제목 없음').replace(/\.md$/i, '');
            const targets = Array.isArray(act._targets) ? act._targets : [];
            const curSum = formatTargetsSummary(act);
            const curNewTitle = String(act.newTitle || '').trim();
            const isModified = act._origCaptured && (act._origSummary !== curSum || (curNewTitle && curNewTitle !== title));
            const showRenameInp = !isDel && (Boolean(act._showTitleEdit) || Boolean(curNewTitle && curNewTitle !== title));
            return `
              <div class="aim-draft-card" style="border:1px solid ${isDel ? 'rgba(239,68,68,0.45)' : (isModified ? 'rgba(59,130,246,0.5)' : 'var(--border, rgba(148,163,184,0.28))')}; border-radius:9px; padding:8px 10px; opacity:${checked ? '1' : '0.48'}; background:${isDel ? 'rgba(239,68,68,0.05)' : (isModified ? 'rgba(59,130,246,0.05)' : 'transparent')};">
                <div style="display:flex; align-items:center; justify-content:space-between; gap:8px; flex-wrap:wrap;">
                  <label style="display:flex; align-items:center; gap:6px; flex:1; min-width:150px; cursor:pointer; margin:0;">
                    <input type="checkbox" data-draft-chk="${esc(msg.id)}::${esc(prop.id)}::${idx}"${checked ? ' checked' : ''}>
                    <span style="font-size:12.5px; font-weight:700; word-break:break-word;">${esc(title)}${act._fallback ? ' <small style="color:#f59e0b;">(직접 선택)</small>' : ''}${isModified ? ' <small style="color:#3b82f6;">(수정됨)</small>' : ''}</span>
                  </label>
                  <div style="display:flex; align-items:center; gap:4px; flex-wrap:wrap;">
                    ${!isDel ? `<button type="button" class="aim-pill-btn${showRenameInp ? ' active' : ''}" data-draft-toggle-rename="${esc(msg.id)}::${esc(prop.id)}::${idx}" title="카드 제목도 함께 변경" style="font-size:11px; padding:2px 7px;">✏️ 제목</button>` : ''}
                    ${!isDel ? `<button type="button" class="aim-pill-btn" data-draft-add-target="${esc(msg.id)}::${esc(prop.id)}::${idx}" title="이 카드에 영역·자료·프로젝트 분류 추가" style="font-size:11px; padding:2px 7px;">＋ 분류 추가</button>` : ''}
                    <button type="button" class="aim-pill-btn" data-draft-toggle-del="${esc(msg.id)}::${esc(prop.id)}::${idx}" style="font-size:11px; padding:2px 7px;${isDel ? ' background:#ef4444; color:#fff; border-color:#ef4444;' : ''}">${isDel ? '↩️ 삭제 취소' : '🗑️ 삭제'}</button>
                  </div>
                </div>
                ${showRenameInp ? `
                  <div style="display:flex; align-items:center; gap:6px; margin-top:6px;">
                    <span style="font-size:11px; color:var(--text-muted); white-space:nowrap;">새 제목:</span>
                    <input type="text" class="aim-key-inp" data-draft-title-inp="${esc(msg.id)}::${esc(prop.id)}::${idx}" data-draft-title-field="newTitle" value="${esc(curNewTitle || title)}" placeholder="변경할 새 제목을 직접 수정하세요..." style="flex:1; font-size:12px; padding:4px 8px;">
                  </div>
                ` : ''}
                ${isDel ? `
                  <div style="margin-top:5px; font-size:11.5px; color:#ef4444;">🗑️ 삭제 예정${act.reason ? ` (${esc(act.reason)})` : ''} — [삭제 취소]를 누르면 프로젝트/영역/자료로 분류할 수 있습니다.</div>
                ` : `
                  <div style="display:flex; flex-direction:column; gap:5px; margin-top:6px;">
                    ${targets.map((t, tIdx) => `
                      <div style="display:flex; align-items:center; gap:5px; flex-wrap:wrap;">
                        <select class="aim-draft-sel" data-draft-t-type="${esc(msg.id)}::${esc(prop.id)}::${idx}::${tIdx}" style="font-size:12px; padding:3px 6px; border-radius:6px; border:1px solid var(--border, rgba(148,163,184,0.35)); background:var(--surface, #fff); color:var(--text-primary, inherit);">
                          ${PARA_TYPE_OPTIONS.map((opt) => `<option value="${opt.key}"${opt.key === t.paraType ? ' selected' : ''}>${opt.icon} ${opt.label}</option>`).join('')}
                        </select>
                        <select class="aim-draft-sel" data-draft-t-name="${esc(msg.id)}::${esc(prop.id)}::${idx}::${tIdx}" style="flex:1; min-width:140px; font-size:12px; padding:3px 6px; border-radius:6px; border:1px solid var(--border, rgba(148,163,184,0.35)); background:var(--surface, #fff); color:var(--text-primary, inherit);">
                          ${renderTargetSelectOptions(t.paraType, t.paraName, entitiesByType, leveledProjGroups)}
                        </select>
                        ${targets.length > 1 ? `<button type="button" class="aim-pill-btn" data-draft-del-target="${esc(msg.id)}::${esc(prop.id)}::${idx}::${tIdx}" title="이 분류 제거" style="font-size:11px; padding:2px 7px; color:#ef4444;">－</button>` : ''}
                      </div>
                    `).join('')}
                  </div>
                `}
              </div>
            `;
          }).join('')}
          ${editItems.map(({ act, idx }) => {
            const checked = act._checked !== false;
            const op = String(act.op || '').trim().toLowerCase();
            const isCreate = op === 'create_task' || op === 'create_resource_doc';
            const isRename = op === 'rename_doc' || RENAME_OPS.has(op);
            const badgeTxt = isRename ? '✏️ 제목 변경' : (op === 'create_task' ? '☑️ 새 할일' : (op === 'create_resource_doc' ? '📚 새 자료' : '✏️ 카드 수정'));
            const origTitle = String(act.docTitle || act._origTitle || '').replace(/\.md$/i, '').trim();
            const titleField = isCreate ? 'title' : 'newTitle';
            const curDraftTitle = isCreate
              ? String(act.title || '').replace(/\.md$/i, '')
              : String(act.newTitle || (isRename ? '' : origTitle) || '').replace(/\.md$/i, '');
            const showNaInp = op === 'create_task' || op === 'update_task' || op === 'update_doc';
            const metaTags = [];
            if (act.cardRole && ['T', 'M', 'S', 'R'].includes(act.cardRole)) {
              const rLbl = { T: '할일(T)', M: '마일스톤(M)', R: '자료(R)', S: '소스(S)' };
              metaTags.push(`🔄 → ${rLbl[act.cardRole]}`);
            }
            if (act.projectName) metaTags.push(`🚀 ${act.projectName}`);
            if (act.startDate || act.endDate) metaTags.push(`📅 ${act.startDate || ''}${act.endDate && act.endDate !== act.startDate ? `~${act.endDate}` : ''}`);
            if (act.startTime) metaTags.push(`⏰ ${act.startTime}`);
            if (act.isCore) metaTags.push('⭐ 핵심');
            if (act.reason) metaTags.push(`💡 ${act.reason}`);
            return `
              <div class="aim-draft-card" style="border:1px solid rgba(99,102,241,0.38); border-radius:9px; padding:8px 10px; opacity:${checked ? '1' : '0.48'}; background:rgba(99,102,241,0.04);">
                <div style="display:flex; align-items:center; justify-content:space-between; gap:8px; flex-wrap:wrap;">
                  <label style="display:flex; align-items:center; gap:6px; cursor:pointer; margin:0;">
                    <input type="checkbox" data-draft-chk="${esc(msg.id)}::${esc(prop.id)}::${idx}"${checked ? ' checked' : ''}>
                    <span class="aim-prop-badge" style="font-size:11px; padding:2px 7px;">${badgeTxt}</span>
                    ${!isCreate && origTitle ? `<span style="font-size:11.5px; color:var(--text-muted); text-decoration:${isRename ? 'line-through' : 'none'};">기존: ${esc(origTitle)}</span>` : ''}
                  </label>
                </div>
                <div style="display:flex; flex-direction:column; gap:5px; margin-top:6px;">
                  <div style="display:flex; align-items:center; gap:6px;">
                    <span style="font-size:11px; font-weight:700; color:var(--text-secondary); white-space:nowrap;">${isCreate ? '제목:' : '새 제목:'}</span>
                    <input type="text" class="aim-key-inp" data-draft-title-inp="${esc(msg.id)}::${esc(prop.id)}::${idx}" data-draft-title-field="${titleField}" value="${esc(curDraftTitle)}" placeholder="${isCreate ? '할일/자료 제목 입력...' : '변경할 새 제목을 직접 수정하세요...'}" style="flex:1; font-size:12.5px; font-weight:600; padding:5px 8px;">
                  </div>
                  ${showNaInp ? `
                    <div style="display:flex; align-items:center; gap:6px;">
                      <span style="font-size:11px; color:var(--text-muted); white-space:nowrap;">▶ 다음행동:</span>
                      <input type="text" class="aim-key-inp" data-draft-na-inp="${esc(msg.id)}::${esc(prop.id)}::${idx}" value="${esc(act.nextAction || '')}" placeholder="첫 행동(선택 · 직접 수정 가능)" style="flex:1; font-size:12px; padding:4px 8px;">
                    </div>
                    <div style="display:flex; align-items:center; gap:6px; flex-wrap:wrap;">
                      <span style="font-size:11px; color:var(--text-muted); white-space:nowrap;">📅 일시:</span>
                      <input type="date" class="aim-select" data-draft-date-inp="${esc(msg.id)}::${esc(prop.id)}::${idx}" value="${esc(act.startDate || '')}" style="font-size:11.5px; padding:3px 6px; width:132px;">
                      <input type="time" class="aim-select" data-draft-time-inp="${esc(msg.id)}::${esc(prop.id)}::${idx}" value="${esc(act.startTime || '')}" style="font-size:11.5px; padding:3px 6px; width:104px;">
                    </div>
                  ` : ''}
                  ${metaTags.length > 0 ? `<div style="display:flex; flex-wrap:wrap; gap:5px; font-size:11px; color:var(--text-muted); margin-top:2px;">${metaTags.map((t) => `<span>${esc(t)}</span>`).join('<span>·</span>')}</div>` : ''}
                </div>
              </div>
            `;
          }).join('')}
          ${otherActions.length > 0 ? `
            <div class="aim-prop-actions-list" style="margin-top:6px;">
              ${otherActions.map(({ act }) => `<span class="aim-act-pill">${esc(formatActionPill(act))}</span>`).join('')}
            </div>
          ` : ''}
        </div>
      </div>
    `;
  }

  function collectDraftEditHistoryEntries(prop) {
    const todayStr = getTodayYMD(0);
    const entries = [];
    (prop?.actions || []).forEach((act) => {
      if (!act || !act._origCaptured || act._checked === false) return;
      const title = String(act.docTitle || act.title || act.docId || '').replace(/\.md$/i, '').trim();
      if (!title) return;
      if (isClassificationAction(act)) {
        const curSum = formatTargetsSummary(act);
        if (act._origSummary !== curSum) {
          entries.push(`[${todayStr}] "${title}": [AI초안: ${act._origSummary}] → [사용자수정: ${curSum}]`);
        }
        const curNew = String(act.newTitle || '').trim();
        if (curNew && curNew !== title && curNew !== act._origNewTitle) {
          entries.push(`[${todayStr}] 제목수정 "${title}" → "${curNew}"`);
        }
      } else if (isEditableCardAction(act)) {
        const curNew = String(act.newTitle || act.title || '').replace(/\.md$/i, '').trim();
        if (curNew && act._origNewTitle && curNew !== act._origNewTitle) {
          entries.push(`[${todayStr}] 제목 스타일 수정 "${act._origTitle || title}": [AI초안: ${act._origNewTitle}] → [사용자수정: ${curNew}]`);
        }
      }
    });
    return entries;
  }

  function buildReRequestPromptFromDraft(prop) {
    const changes = [];
    const titleChanges = [];
    const unchecked = [];
    (prop.actions || []).forEach((act) => {
      if (!act) return;
      const title = String(act.docTitle || act.title || act.docId || '').replace(/\.md$/i, '');
      if (act._checked === false) {
        unchecked.push(`"${title}"`);
        return;
      }
      if (isClassificationAction(act)) {
        const curSum = formatTargetsSummary(act);
        if (act._origCaptured && act._origSummary !== curSum) {
          changes.push(`- "${title}": ${act._origSummary} → ${curSum}`);
        }
        const curNew = String(act.newTitle || '').trim();
        if (curNew && curNew !== title) {
          titleChanges.push(`- "${title}" → "${curNew}"`);
        }
      } else if (isEditableCardAction(act)) {
        const curNew = String(act.newTitle || act.title || '').replace(/\.md$/i, '').trim();
        if (curNew && act._origNewTitle && curNew !== act._origNewTitle) {
          titleChanges.push(`- "${act._origTitle || title}": AI제안("${act._origNewTitle}") → 사용자수정("${curNew}")`);
        }
      }
    });
    const parts = ['방금 제시한 초안을 아래와 같이 수정했습니다. 내 네이밍·분류 스타일을 학습 메모 및 수정 이력에 반영하고, 수정된 기준으로 초안을 다시 작성해줘:'];
    if (titleChanges.length > 0) {
      parts.push('\n[제목 수정 항목]', ...titleChanges.slice(0, 30));
    }
    if (changes.length > 0) {
      parts.push('\n[분류 변경 항목]', ...changes.slice(0, 30));
    }
    if (unchecked.length > 0) {
      parts.push(`\n[체크 해제(보류/제외) 항목 ${unchecked.length}건]: ${unchecked.slice(0, 20).join(', ')}${unchecked.length > 20 ? ' 외' : ''}`);
    }
    if (changes.length === 0 && titleChanges.length === 0 && unchecked.length === 0) {
      parts.push('\n(아직 수정한 항목은 없으며, 더 정교한 제목·분류 초안으로 다시 정리해줘.)');
    }
    return parts.join('\n');
  }

  let modalEl = null;

  function renderModalUi({ preserveScroll = false } = {}) {
    const prevFeedScroll = preserveScroll ? (modalEl?.querySelector('#aim-feed')?.scrollTop ?? null) : null;
    const prevCleanScroll = preserveScroll ? (modalEl?.querySelector('#aim-clean-panel')?.scrollTop ?? null) : null;
    const prevDraftScrolls = new Map();
    if (preserveScroll && modalEl) {
      modalEl.querySelectorAll('.aim-draft-scroll[data-draft-scroll]').forEach((el) => {
        const key = el.dataset.draftScroll;
        if (key) prevDraftScrolls.set(key, el.scrollTop);
      });
    }
    const pref = loadManagerPref();
    const isLocalProv = pref.provider === 'local';
    const curKey = isLocalProv ? 'local' : getApiKeyForProvider(pref.provider);
    const provSpec = SMART_PROVIDERS[pref.provider] || SMART_PROVIDERS.gemini;
    const curModelObj = provSpec.models.find((m) => m.id === pref.model) || provSpec.models[0];
    const tierBadge = global.AIGuard?.getProviderBadge ? global.AIGuard.getProviderBadge(pref.provider) : { id: 'unverified', short: '🔴 미확인' };
    if (!curKey && !isLocalProv) showSettingsBar = true;

    modalEl.innerHTML = `
      <div class="aim-shell">
        <header class="aim-header">
          <div class="aim-header-left">
            <div class="aim-avatar">✨</div>
            <div>
              <div class="aim-title">AI비서 <span class="aig-tier-badge is-${esc(tierBadge.id)}" style="margin-left:4px;">${esc(tierBadge.short)}</span></div>
              <div class="aim-subtitle">
                <span class="aim-dot ${curKey ? 'is-ok' : 'is-err'}"></span>
                <span>${esc(curModelObj.label)}</span>
                <span style="opacity:0.75;">· ${global.AIGuard?.loadConfig?.()?.strictMode ? '🛡️ 엄격 보안 모드' : '⚡ 자유 전송 (제한 해제)'}</span>
              </div>
            </div>
          </div>
          <div class="aim-header-acts">
            <button type="button" class="aim-pill-btn${showInboxCleanBar ? ' active' : ''}" id="aim-toggle-clean" title="체크박스로 정리 대상과 방식을 선택해 수신함·미분류 정리 요청">🧹 수신함 정리</button>
            <button type="button" class="aim-pill-btn${showScheduleBar ? ' active' : ''}" id="aim-toggle-sched" title="지정 일시에 컨펌 없이 자동 실행할 AI 작업 예약">⏰ 예약${(() => { const n = loadScheduledTasks().filter((x) => x.status === 'pending').length; return n > 0 ? ` (${n})` : ''; })()}</button>
            <button type="button" class="aim-pill-btn" id="aim-open-guard" title="AI 보안 게이트웨이 · 제공자 등급표 · 로컬 LLM · 전송 기록">🛡️ 보안</button>
            <button type="button" class="aim-pill-btn" id="aim-open-index" title="AI 참고 인덱스 문서 열기·편집">📄 인덱스</button>
            <button type="button" class="aim-pill-btn${showSettingsBar ? ' active' : ''}" id="aim-toggle-cfg">⚙️ 모델·키</button>
            <button type="button" class="aim-pill-btn" id="aim-reset-chat" title="새 대화 시작">↺ 새 대화</button>
            <button type="button" class="aim-close-btn" id="aim-close">✕</button>
          </div>
        </header>

        ${showInboxCleanBar ? (() => {
          const buckets = collectUnclassifiedBuckets();
          const selectedTotal =
            (inboxCleanOpts.includeInbox ? buckets.unassignedInbox.length : 0) +
            (inboxCleanOpts.includeProjectUnassigned ? buckets.projectUnassignedTasks.length : 0) +
            (inboxCleanOpts.includeWikiUncat ? buckets.wikiUncatDocs.length : 0);
          return `
            <div class="aim-clean-panel" id="aim-clean-panel">
              <div class="aim-clean-head">
                <div>
                  <strong>🧹 수신함 · 미분류 정리 가이드</strong>
                  <span class="aim-clean-sub">원하는 정리 대상과 방식을 체크한 뒤 요청하세요</span>
                </div>
                <button type="button" class="aim-pill-btn" id="aim-clean-close" style="font-size:11px; padding:2px 7px;">✕ 닫기</button>
              </div>

              <div class="aim-clean-sec">
                <div class="aim-clean-sec-title">1. 정리 대상 선택</div>
                <div class="aim-clean-grid">
                  <label class="aim-clean-chk${inboxCleanOpts.includeInbox ? ' is-on' : ''}">
                    <input type="checkbox" data-clean-opt="includeInbox"${inboxCleanOpts.includeInbox ? ' checked' : ''}>
                    <span class="aim-clean-chk-body">
                      <span class="aim-clean-chk-top"><b>📥 수신함 미분류</b> <span class="aim-clean-cnt">${buckets.unassignedInbox.length}건</span></span>
                      <span class="aim-clean-chk-desc">프로젝트·영역·자료가 모두 비어 있는 카드</span>
                    </span>
                  </label>
                  <label class="aim-clean-chk${inboxCleanOpts.includeProjectUnassigned ? ' is-on' : ''}">
                    <input type="checkbox" data-clean-opt="includeProjectUnassigned"${inboxCleanOpts.includeProjectUnassigned ? ' checked' : ''}>
                    <span class="aim-clean-chk-body">
                      <span class="aim-clean-chk-top"><b>🚀 프로젝트 미지정 할일</b> <span class="aim-clean-cnt">${buckets.projectUnassignedTasks.length}건</span></span>
                      <span class="aim-clean-chk-desc">활성 프로젝트가 없는 미완료 할일(T/M)</span>
                    </span>
                  </label>
                  <label class="aim-clean-chk${inboxCleanOpts.includeWikiUncat ? ' is-on' : ''}">
                    <input type="checkbox" data-clean-opt="includeWikiUncat"${inboxCleanOpts.includeWikiUncat ? ' checked' : ''}>
                    <span class="aim-clean-chk-body">
                      <span class="aim-clean-chk-top"><b>📚 위키 미분류 자료</b> <span class="aim-clean-cnt">${buckets.wikiUncatDocs.length}건</span></span>
                      <span class="aim-clean-chk-desc">자료(Resource) 카테고리가 비어 있는 S/R 문서</span>
                    </span>
                  </label>
                </div>
              </div>

              <div class="aim-clean-sec">
                <div class="aim-clean-sec-title">2. 처리 방식 선택</div>
                <div class="aim-clean-opts-row">
                  <label class="aim-clean-pill${inboxCleanOpts.allowDelete ? ' is-on' : ''}">
                    <input type="checkbox" data-clean-opt="allowDelete"${inboxCleanOpts.allowDelete ? ' checked' : ''}>
                    <span>🗑️ 테스트·임시 메모 삭제 제안</span>
                  </label>
                  <label class="aim-clean-pill${inboxCleanOpts.preferProjectForTasks ? ' is-on' : ''}">
                    <input type="checkbox" data-clean-opt="preferProjectForTasks"${inboxCleanOpts.preferProjectForTasks ? ' checked' : ''}>
                    <span>🎯 할일(T/M)은 활성 프로젝트 우선 배정</span>
                  </label>
                  <label class="aim-clean-pill${inboxCleanOpts.dualAssignResource ? ' is-on' : ''}">
                    <input type="checkbox" data-clean-opt="dualAssignResource"${inboxCleanOpts.dualAssignResource ? ' checked' : ''}>
                    <span>📚 자료(S/R)는 프로젝트+자료 동시 배정</span>
                  </label>
                  <label class="aim-clean-pill${inboxCleanOpts.suggestRename ? ' is-on' : ''}">
                    <input type="checkbox" data-clean-opt="suggestRename"${inboxCleanOpts.suggestRename ? ' checked' : ''}>
                    <span>✏️ 모호한 제목 다듬기 제안</span>
                  </label>
                </div>
              </div>

              <div class="aim-clean-sec">
                <input type="text" id="aim-clean-extra" class="aim-key-inp" style="width:100%;" value="${esc(inboxCleanOpts.extraNote || '')}" placeholder="추가 분류 기준 (선택) 예: [12_3 숙제] 카드는 영어·투자·눈힘재활 프로젝트로 나눠줘">
              </div>

              <div class="aim-clean-foot">
                <button type="button" class="aim-pill-btn" id="aim-clean-fill-btn">📝 입력창에만 채우기</button>
                <button type="button" class="aim-save-key-btn" id="aim-clean-run-btn"${selectedTotal === 0 || isBusy ? ' disabled style="opacity:0.45;"' : ''}>🚀 선택한 대상 정리 요청 (${selectedTotal}건)</button>
              </div>
            </div>
          `;
        })() : ''}

        ${showScheduleBar ? (() => {
          const schedList = loadScheduledTasks();
          return `
            <div class="aim-sched-panel" style="padding:10px 14px; border-bottom:1px solid var(--border, rgba(148,163,184,0.25)); background:rgba(59,130,246,0.06); display:flex; flex-direction:column; gap:8px; max-height:280px; overflow-y:auto;">
              <div style="display:flex; align-items:center; justify-content:space-between; gap:8px;">
                <strong style="font-size:13px;">⏰ AI 예약 실행 (지정 일시에 컨펌 없이 자동 수행)</strong>
                <button type="button" class="aim-pill-btn" id="aim-sched-close" style="font-size:11px; padding:2px 7px;">✕ 닫기</button>
              </div>
              <form id="aim-sched-form" style="display:flex; flex-direction:column; gap:6px;">
                <div style="display:flex; gap:6px; flex-wrap:wrap; align-items:center;">
                  <input type="date" id="aim-sched-date" class="aim-select" value="${esc(getTodayYMD(1))}" style="width:138px;">
                  <input type="time" id="aim-sched-time" class="aim-select" value="09:00" style="width:105px;">
                  <select id="aim-sched-repeat" class="aim-select" style="width:92px;">
                    <option value="once">1회 실행</option>
                    <option value="daily">매일 반복</option>
                    <option value="weekly">매주 반복</option>
                  </select>
                  <button type="submit" class="aim-save-key-btn" style="margin-left:auto;">⏰ 예약 등록</button>
                </div>
                <input type="text" id="aim-sched-prompt" class="aim-key-inp" style="width:100%;" placeholder="예: 구글 캘린더 동기화하고 수신함 테스트 파일 정리해줘">
              </form>
              ${schedList.length > 0 ? `
                <div style="display:flex; flex-direction:column; gap:5px; margin-top:2px;">
                  ${schedList.map((j) => {
                    const repLbl = j.repeat === 'daily' ? '매일' : (j.repeat === 'weekly' ? '매주' : '1회');
                    const stBadge = j.status === 'pending' ? '🟢 대기' : (j.status === 'done' ? '✅ 완료' : '⚠️ 오류');
                    return `
                      <div style="padding:6px 8px; border-radius:8px; border:1px solid var(--border, rgba(148,163,184,0.28)); background:var(--surface, #fff); font-size:12px;">
                        <div style="display:flex; align-items:center; justify-content:space-between; gap:6px; flex-wrap:wrap;">
                          <span><b>${stBadge}</b> · 📅 ${esc(j.runAtDate)} ${esc(j.runAtTime)} (${repLbl})</span>
                          <div style="display:flex; gap:4px;">
                            <button type="button" class="aim-pill-btn" data-sched-run="${esc(j.id)}" style="font-size:11px; padding:2px 6px;" title="컨펌 없이 즉시 실행">▶ 지금 실행</button>
                            <button type="button" class="aim-pill-btn" data-sched-del="${esc(j.id)}" style="font-size:11px; padding:2px 6px; color:#ef4444;">🗑️</button>
                          </div>
                        </div>
                        <div style="margin-top:3px; font-weight:600; word-break:break-word;">${esc(j.prompt)}</div>
                        ${j.lastLog ? `<div style="margin-top:2px; font-size:11px; opacity:0.78;">${esc(j.lastLog)}</div>` : ''}
                      </div>
                    `;
                  }).join('')}
                </div>
              ` : `<div style="font-size:11.5px; opacity:0.75;">등록된 예약 작업이 없습니다. 앱이 열려 있을 때 예약 시각이 되면 컨펌 없이 자동 실행됩니다.</div>`}
            </div>
          `;
        })() : ''}

        ${showSettingsBar ? `
          <div class="aim-cfg-bar">
            <select id="aim-provider" class="aim-select">
              ${Object.entries(SMART_PROVIDERS).map(([k, v]) => `<option value="${k}"${k === pref.provider ? ' selected' : ''}>${esc(v.label)}</option>`).join('')}
            </select>
            <select id="aim-model" class="aim-select">
              ${provSpec.models.map((m) => `<option value="${esc(m.id)}"${m.id === pref.model ? ' selected' : ''}>${esc(m.label)}</option>`).join('')}
            </select>
            <input type="password" id="aim-apikey" class="aim-key-inp" value="${esc(curKey)}" placeholder="${esc(provSpec.label)} API 키 붙여넣기...">
            <button type="button" class="aim-save-key-btn" id="aim-save-key">저장</button>
          </div>
        ` : ''}

        <div class="aim-feed" id="aim-feed">
          ${thread.length === 0 ? `
            <div class="aim-welcome">
              <div class="aim-welcome-ico">🧠</div>
              <h4>무엇을 처리해 드릴까요?</h4>
              <p>명령하시면 현재 DB를 분석해 <b>실행 계획 1건</b>을 제시합니다.<br>확인 후 <b>실행 컨펌</b> 또는 <b>취소</b>만 선택하시면 바로 반영됩니다.</p>
              <div class="aim-preset-grid">
                <button type="button" class="aim-preset-card" id="aim-open-clean-guide">
                  <span>🧹</span><b>수신함 정리 (체크 선택)</b>
                </button>
                <button type="button" class="aim-preset-card" data-aim-preset="현재 진행 중인 할일과 마감일을 보고 오늘의 핵심 3가지를 선정해줘.">
                  <span>⭐</span><b>오늘 핵심 3가지 선정</b>
                </button>
                <button type="button" class="aim-preset-card" data-aim-preset="지금 전체 DB를 로컬 JSON 파일로 백업하고 Google Drive 일일 백업도 실행해줘.">
                  <span>💾</span><b>JSON + 드라이브 일일 백업</b>
                </button>
                <button type="button" class="aim-preset-card" data-aim-fill="내일 오전 9시 [장소] 일정이 있고 [출발지]에서 출발해. 늦지 않게 예비시간 포함 출발·준비·전날 취침 시간까지 역산해서 일정 등록해줘.">
                  <span>⏰</span><b>지각 방지 역산 일정 (출발·준비·취침)</b>
                </button>
              </div>
            </div>
          ` : thread.map((msg) => {
            if (msg.role === 'user') {
              return `<div class="aim-msg is-user"><div class="aim-bubble is-user">${esc(msg.text)}</div></div>`;
            }
            return `
              <div class="aim-msg is-ai">
                <div class="aim-bubble is-ai">
                  ${msg.model ? `<div class="aim-model-tag">✨ ${esc(msg.model)}</div>` : ''}
                  <div class="aim-reply-txt">${esc(msg.text)}</div>
                  ${msg.learnedMemory ? `<div style="margin-top:6px; padding:4px 9px; border-radius:8px; background:rgba(79,70,229,0.09); color:#4f46e5; font-size:0.74rem; font-weight:700;">🧠 장기 기억 저장됨: ${esc(msg.learnedMemory)}</div>` : ''}
                  ${(msg.proposals && msg.proposals.length > 0) ? `
                    <div class="aim-proposals">
                      ${msg.proposals.map((p) => `
                        <div class="aim-prop-card is-${p.status}">
                          <div class="aim-prop-top">
                            <span class="aim-prop-badge">${esc(p.badge)}</span>
                            <strong class="aim-prop-title">${esc(p.title)}</strong>
                          </div>
                          ${p.summary ? `<div class="aim-prop-summary">${esc(p.summary)}</div>` : ''}
                          ${p.reason ? `<div class="aim-prop-reason">💡 ${esc(p.reason)}</div>` : ''}
                          ${p.actions.length > 0 ? (
                            p.status === 'pending' && isClassificationProposal(p)
                              ? renderClassificationDraftForm(msg, p)
                              : `<div class="aim-prop-actions-list">${p.actions.map((a) => `<span class="aim-act-pill">${esc(formatActionPill(a))}</span>`).join('')}</div>`
                          ) : ''}
                          <div class="aim-prop-foot">
                            ${p.status === 'pending' ? (() => {
                              const selectedCnt = p.actions.filter((a) => a && a._checked !== false).length;
                              const isDraft = isClassificationProposal(p);
                              return `
                                <button type="button" class="aim-btn-accept" data-aim-accept="${esc(msg.id)}::${esc(p.id)}"${selectedCnt === 0 ? ' disabled style="opacity:0.45;"' : ''}>✅ ${isDraft ? `선택 항목 실행 컨펌 (${selectedCnt}건)` : '실행 컨펌'}</button>
                                ${isDraft ? `<button type="button" class="aim-btn-reply" data-aim-rerequest="${esc(msg.id)}::${esc(p.id)}">🔄 수정 내용으로 AI 재요청</button>` : `<button type="button" class="aim-btn-reply" data-aim-quote="${esc(p.title)}">💬 수정 요청</button>`}
                                <button type="button" class="aim-btn-reject" data-aim-reject="${esc(msg.id)}::${esc(p.id)}">✕ 취소</button>
                              `;
                            })() : p.status === 'accepted' ? `
                              <div class="aim-status-ok">✅ 컨펌되어 실행 완료되었습니다 (${p.logs.length}건)</div>
                              <div class="aim-exec-logs">${p.logs.map((l) => `<div>${esc(l)}</div>`).join('')}</div>
                            ` : `
                              <div class="aim-status-rej">✕ 취소되었습니다</div>
                            `}
                          </div>
                        </div>
                      `).join('')}
                    </div>
                  ` : ''}
                </div>
              </div>
            `;
          }).join('')}
          ${isBusy ? `<div class="aim-msg is-ai"><div class="aim-bubble is-ai aim-loading">${busyStatusText ? esc(busyStatusText) : `⏳ <b>${esc(curModelObj.label)}</b> 모델이 실행 계획을 준비하고 있습니다...`}</div></div>` : ''}
        </div>

        <form class="aim-composer" id="aim-form">
          <textarea id="aim-input" class="aim-input" rows="3" placeholder="${thread.length ? '다른 의견이나 수정 요청을 입력하세요... (Enter 전송, Shift+Enter 줄바꿈)' : '예: 구글 캘린더 동기화해줘 / 내일 오전 9시에 수신함 정리 예약해줘'}"></textarea>
          <div class="aim-composer-acts">
            <button type="submit" class="aim-send-btn" id="aim-send"${isBusy ? ' disabled' : ''}>전송 ↑</button>
            <button type="button" class="aim-pill-btn aim-composer-sched-btn" id="aim-composer-sched" title="입력한 명령을 지정 일시에 무컨펌 자동 실행 예약">⏰ 예약</button>
          </div>
        </form>
      </div>
    `;

    // Scroll feed to bottom (unless preserving scroll during draft checkbox edits)
    const feedEl = modalEl.querySelector('#aim-feed');
    if (feedEl) {
      if (prevFeedScroll !== null) feedEl.scrollTop = prevFeedScroll;
      else feedEl.scrollTop = feedEl.scrollHeight;
    }
    if (prevCleanScroll !== null) {
      const cleanEl = modalEl.querySelector('#aim-clean-panel');
      if (cleanEl) cleanEl.scrollTop = prevCleanScroll;
    }
    if (prevDraftScrolls.size > 0) {
      modalEl.querySelectorAll('.aim-draft-scroll[data-draft-scroll]').forEach((el) => {
        const key = el.dataset.draftScroll;
        if (key && prevDraftScrolls.has(key)) {
          el.scrollTop = prevDraftScrolls.get(key);
        }
      });
    }

    modalEl.querySelector('#aim-close')?.addEventListener('click', () => { modalEl.style.display = 'none'; });
    modalEl.querySelector('#aim-open-guard')?.addEventListener('click', () => {
      global.AIGuard?.openSettingsModal?.({
        onClose: () => {
          if (modalEl && modalEl.style.display === 'flex') renderModalUi({ preserveScroll: true });
        }
      });
    });
    modalEl.querySelector('#aim-open-index')?.addEventListener('click', () => {
      const { doc } = getOrUpdateIndexDoc({ force: false });
      if (!doc) return;
      modalEl.style.display = 'none';
      if (global.BrainMobileView?.isActive?.() && typeof global.BrainMobileView.openDocReader === 'function') {
        global.BrainMobileView.openDocReader(doc, true);
      } else if (typeof global.openMarkdownWindow === 'function') {
        global.openMarkdownWindow(doc, 'split');
      }
    });
    modalEl.querySelector('#aim-refresh-index')?.addEventListener('click', () => {
      const res = getOrUpdateIndexDoc({ force: true });
      thread.push({ id: `idx_${Date.now()}`, role: 'ai', text: `🔄 AI_매니저_DB_인덱스.md가 최신 DB 상태로 동기화되었습니다. (약 ${res.estTokens}토큰)` });
      renderModalUi();
    });
    modalEl.querySelector('#aim-toggle-clean')?.addEventListener('click', () => {
      showInboxCleanBar = !showInboxCleanBar;
      if (showInboxCleanBar) { showScheduleBar = false; }
      renderModalUi({ preserveScroll: true });
    });
    modalEl.querySelector('#aim-open-clean-guide')?.addEventListener('click', () => {
      showInboxCleanBar = true;
      showScheduleBar = false;
      renderModalUi({ preserveScroll: true });
    });
    modalEl.querySelector('#aim-clean-close')?.addEventListener('click', () => {
      showInboxCleanBar = false;
      renderModalUi({ preserveScroll: true });
    });
    modalEl.querySelectorAll('[data-clean-opt]').forEach((chk) => {
      chk.addEventListener('change', () => {
        const key = chk.dataset.cleanOpt;
        if (key && Object.prototype.hasOwnProperty.call(inboxCleanOpts, key)) {
          inboxCleanOpts[key] = Boolean(chk.checked);
          renderModalUi({ preserveScroll: true });
        }
      });
    });
    modalEl.querySelector('#aim-clean-extra')?.addEventListener('input', (e) => {
      inboxCleanOpts.extraNote = e.target.value;
    });
    modalEl.querySelector('#aim-toggle-cfg')?.addEventListener('click', () => { showSettingsBar = !showSettingsBar; renderModalUi(); });
    modalEl.querySelector('#aim-toggle-sched')?.addEventListener('click', () => {
      showScheduleBar = !showScheduleBar;
      if (showScheduleBar) showInboxCleanBar = false;
      renderModalUi();
    });
    modalEl.querySelector('#aim-sched-close')?.addEventListener('click', () => { showScheduleBar = false; renderModalUi(); });
    modalEl.querySelector('#aim-composer-sched')?.addEventListener('click', () => {
      const curTxt = String(modalEl.querySelector('#aim-input')?.value || '').trim();
      showScheduleBar = true;
      renderModalUi();
      setTimeout(() => {
        const sp = modalEl.querySelector('#aim-sched-prompt');
        if (sp) {
          if (curTxt) sp.value = curTxt;
          sp.focus();
        }
      }, 30);
    });
    modalEl.querySelector('#aim-sched-form')?.addEventListener('submit', (e) => {
      e.preventDefault();
      const d = modalEl.querySelector('#aim-sched-date')?.value || getTodayYMD(1);
      const t = modalEl.querySelector('#aim-sched-time')?.value || '09:00';
      const rep = modalEl.querySelector('#aim-sched-repeat')?.value || 'once';
      const pr = modalEl.querySelector('#aim-sched-prompt')?.value || '';
      const added = addScheduledTask({ runAtDate: d, runAtTime: t, repeat: rep, prompt: pr });
      if (added) {
        thread.push({
          id: `sch_add_${Date.now()}`,
          role: 'ai',
          text: `⏰ 예약 완료 (${added.runAtDate} ${added.runAtTime} · 컨펌 없이 자동 실행): "${added.prompt}"`
        });
        renderModalUi();
      }
    });
    modalEl.querySelectorAll('[data-sched-run]').forEach((b) => {
      b.addEventListener('click', () => {
        executeScheduledTaskAuto(b.dataset.schedRun, { manualTrigger: true });
      });
    });
    modalEl.querySelectorAll('[data-sched-del]').forEach((b) => {
      b.addEventListener('click', () => {
        const id = b.dataset.schedDel;
        saveScheduledTasks(loadScheduledTasks().filter((x) => x.id !== id));
        renderModalUi();
      });
    });
    modalEl.querySelector('#aim-reset-chat')?.addEventListener('click', () => {
      thread = [];
      apiHistory = [];
      rollingMemo = [];
      savePersistedChatState();
      renderModalUi();
    });

    modalEl.querySelector('#aim-provider')?.addEventListener('change', (e) => {
      const nextP = e.target.value;
      saveManagerPref(nextP, SMART_PROVIDERS[nextP]?.models[0]?.id || '');
      renderModalUi();
    });
    modalEl.querySelector('#aim-model')?.addEventListener('change', (e) => {
      const curP = modalEl.querySelector('#aim-provider')?.value || 'gemini';
      saveManagerPref(curP, e.target.value);
      renderModalUi();
    });
    modalEl.querySelector('#aim-save-key')?.addEventListener('click', () => {
      const p = modalEl.querySelector('#aim-provider')?.value || 'gemini';
      const m = modalEl.querySelector('#aim-model')?.value || SMART_PROVIDERS[p].models[0].id;
      const k = modalEl.querySelector('#aim-apikey')?.value || '';
      saveApiKeyForProvider(p, k);
      saveManagerPref(p, m);
      if (k.trim()) showSettingsBar = false;
      renderModalUi();
    });

    const handleSend = async (promptText, { classifyScope = null } = {}) => {
      const text = String(promptText || '').trim();
      if (!text || isBusy) return;
      const curPref = loadManagerPref();
      const keyField = modalEl.querySelector('#aim-apikey');
      if (keyField && keyField.value.trim()) saveApiKeyForProvider(curPref.provider, keyField.value.trim());
      const isLocal = curPref.provider === 'local';
      const apiKey = isLocal ? '' : getApiKeyForProvider(curPref.provider);
      if (!isLocal && !apiKey) {
        showSettingsBar = true;
        thread.push({ id: `m_${Date.now()}`, role: 'ai', text: `⚠️ 먼저 상단 [⚙️ 모델·키]에서 ${SMART_PROVIDERS[curPref.provider].label} API 키를 입력하고 저장해 주세요.` });
        renderModalUi();
        return;
      }

      thread.push({ id: `u_${Date.now()}`, role: 'user', text });
      savePersistedChatState();
      isBusy = true;
      busyStatusText = '';
      renderModalUi();

      try {
        const res = await requestProposals(text, { provider: curPref.provider, model: curPref.model, apiKey, classifyScope });
        const modelLabel = SMART_PROVIDERS[curPref.provider]?.models.find((m) => m.id === curPref.model)?.label || curPref.model;
        thread.push({ id: `a_${Date.now()}`, role: 'ai', model: modelLabel, text: res.reply, learnedMemory: res.learnedMemory || '', proposals: res.proposals });
      } catch (err) {
        thread.push({ id: `e_${Date.now()}`, role: 'ai', text: `⚠️ API 오류: ${err?.message || String(err)}` });
      } finally {
        isBusy = false;
        busyStatusText = '';
        savePersistedChatState();
        renderModalUi();
      }
    };

    modalEl.querySelector('#aim-clean-fill-btn')?.addEventListener('click', () => {
      const extraEl = modalEl.querySelector('#aim-clean-extra');
      if (extraEl) inboxCleanOpts.extraNote = extraEl.value;
      const generated = buildInboxCleanPrompt(inboxCleanOpts);
      showInboxCleanBar = false;
      renderModalUi({ preserveScroll: true });
      const inp = modalEl.querySelector('#aim-input');
      if (inp) {
        inp.value = generated;
        inp.focus();
        inp.dispatchEvent(new Event('input'));
      }
    });
    modalEl.querySelector('#aim-clean-run-btn')?.addEventListener('click', () => {
      const extraEl = modalEl.querySelector('#aim-clean-extra');
      if (extraEl) inboxCleanOpts.extraNote = extraEl.value;
      const scopeSnapshot = { ...inboxCleanOpts };
      const generated = buildInboxCleanPrompt(scopeSnapshot);
      showInboxCleanBar = false;
      handleSend(generated, { classifyScope: scopeSnapshot });
    });

    modalEl.querySelectorAll('[data-aim-preset]').forEach((b) => {
      b.addEventListener('click', () => handleSend(b.dataset.aimPreset));
    });
    modalEl.querySelectorAll('[data-aim-fill]').forEach((b) => {
      b.addEventListener('click', () => {
        const inp = modalEl.querySelector('#aim-input');
        if (inp) {
          inp.value = b.dataset.aimFill || '';
          inp.focus();
          inp.dispatchEvent(new Event('input'));
        }
      });
    });

    const inpEl = modalEl.querySelector('#aim-input');
    inpEl?.addEventListener('input', () => {
      inpEl.style.height = 'auto';
      const maxH = document.body.classList.contains('is-mobile-view') ? 220 : 180;
      inpEl.style.height = `${Math.min(maxH, inpEl.scrollHeight)}px`;
    });
    inpEl?.addEventListener('keydown', (e) => {
      if (e.key === 'Enter' && !e.shiftKey && !e.isComposing && !document.body.classList.contains('is-mobile-view')) {
        e.preventDefault();
        handleSend(inpEl.value);
      }
    });
    modalEl.querySelector('#aim-form')?.addEventListener('submit', (e) => {
      e.preventDefault();
      handleSend(inpEl?.value || '');
    });

    // Interactive Card-by-Card Multi-PARA Draft Form handlers
    const findProp = (mid, pid) => thread.find((m) => m.id === mid)?.proposals?.find((p) => p.id === pid);

    modalEl.querySelectorAll('[data-draft-chk]').forEach((chk) => {
      chk.addEventListener('change', () => {
        const [mid, pid, idxStr] = String(chk.dataset.draftChk || '').split('::');
        const prop = findProp(mid, pid);
        const act = prop?.actions?.[Number(idxStr)];
        if (!act) return;
        act._checked = Boolean(chk.checked);
        renderModalUi({ preserveScroll: true });
      });
    });

    modalEl.querySelectorAll('[data-draft-toggle-rename]').forEach((btn) => {
      btn.addEventListener('click', () => {
        const key = String(btn.dataset.draftToggleRename || '');
        const [mid, pid, idxStr] = key.split('::');
        const prop = findProp(mid, pid);
        const act = prop?.actions?.[Number(idxStr)];
        if (!act) return;
        act._showTitleEdit = !act._showTitleEdit;
        if (!act._showTitleEdit) act.newTitle = '';
        renderModalUi({ preserveScroll: true });
        if (act._showTitleEdit) {
          setTimeout(() => {
            modalEl.querySelector(`[data-draft-title-inp="${CSS.escape(key)}"]`)?.focus();
          }, 20);
        }
      });
    });

    modalEl.querySelectorAll('[data-draft-title-inp]').forEach((inp) => {
      inp.addEventListener('input', () => {
        const [mid, pid, idxStr] = String(inp.dataset.draftTitleInp || '').split('::');
        const field = inp.dataset.draftTitleField || 'newTitle';
        const prop = findProp(mid, pid);
        const act = prop?.actions?.[Number(idxStr)];
        if (!act) return;
        act[field] = inp.value;
        act._checked = true;
      });
    });

    modalEl.querySelectorAll('[data-draft-na-inp]').forEach((inp) => {
      inp.addEventListener('input', () => {
        const [mid, pid, idxStr] = String(inp.dataset.draftNaInp || '').split('::');
        const prop = findProp(mid, pid);
        const act = prop?.actions?.[Number(idxStr)];
        if (!act) return;
        act.nextAction = inp.value;
        act._checked = true;
      });
    });

    modalEl.querySelectorAll('[data-draft-date-inp]').forEach((inp) => {
      inp.addEventListener('change', () => {
        const [mid, pid, idxStr] = String(inp.dataset.draftDateInp || '').split('::');
        const prop = findProp(mid, pid);
        const act = prop?.actions?.[Number(idxStr)];
        if (!act) return;
        act.startDate = inp.value;
        if (!act.endDate || act.endDate < inp.value) act.endDate = inp.value;
        act._checked = true;
      });
    });

    modalEl.querySelectorAll('[data-draft-time-inp]').forEach((inp) => {
      inp.addEventListener('change', () => {
        const [mid, pid, idxStr] = String(inp.dataset.draftTimeInp || '').split('::');
        const prop = findProp(mid, pid);
        const act = prop?.actions?.[Number(idxStr)];
        if (!act) return;
        act.startTime = inp.value;
        act._checked = true;
      });
    });

    modalEl.querySelectorAll('[data-draft-bulk]').forEach((btn) => {
      btn.addEventListener('click', () => {
        const [mid, pid, mode] = String(btn.dataset.draftBulk || '').split('::');
        const prop = findProp(mid, pid);
        if (!prop) return;
        prop.actions.forEach((a) => {
          if (!a) return;
          if (mode === 'all') a._checked = true;
          else if (mode === 'none') a._checked = false;
          else if (mode === 'nodelete' && a._isDelete) a._checked = false;
        });
        renderModalUi({ preserveScroll: true });
      });
    });

    modalEl.querySelectorAll('[data-draft-toggle-del]').forEach((btn) => {
      btn.addEventListener('click', () => {
        const [mid, pid, idxStr] = String(btn.dataset.draftToggleDel || '').split('::');
        const prop = findProp(mid, pid);
        const act = prop?.actions?.[Number(idxStr)];
        if (!act) return;
        act._isDelete = !act._isDelete;
        act._checked = true;
        act._fallback = false;
        if (act._isDelete) {
          act.op = 'delete_doc';
          if (!act.reason) act.reason = '사용자 삭제 선택';
        } else {
          act.op = 'assign_para';
          if (!Array.isArray(act._targets) || act._targets.length === 0) {
            act._targets = [{ paraType: 'project', paraId: '', paraName: '' }];
          }
        }
        renderModalUi({ preserveScroll: true });
      });
    });

    modalEl.querySelectorAll('[data-draft-add-target]').forEach((btn) => {
      btn.addEventListener('click', () => {
        const [mid, pid, idxStr] = String(btn.dataset.draftAddTarget || '').split('::');
        const prop = findProp(mid, pid);
        const act = prop?.actions?.[Number(idxStr)];
        if (!act) return;
        if (!Array.isArray(act._targets)) act._targets = [];
        const used = new Set(act._targets.map((t) => t.paraType));
        const nextType = !used.has('area') ? 'area' : (!used.has('resource') ? 'resource' : 'project');
        act._targets.push({ paraType: nextType, paraId: '', paraName: '' });
        act._checked = true;
        act._isDelete = false;
        act.op = 'assign_para';
        renderModalUi({ preserveScroll: true });
      });
    });

    modalEl.querySelectorAll('[data-draft-del-target]').forEach((btn) => {
      btn.addEventListener('click', () => {
        const [mid, pid, idxStr, tIdxStr] = String(btn.dataset.draftDelTarget || '').split('::');
        const prop = findProp(mid, pid);
        const act = prop?.actions?.[Number(idxStr)];
        if (!act || !Array.isArray(act._targets) || act._targets.length <= 1) return;
        act._targets.splice(Number(tIdxStr), 1);
        renderModalUi({ preserveScroll: true });
      });
    });

    modalEl.querySelectorAll('[data-draft-t-type]').forEach((sel) => {
      sel.addEventListener('change', () => {
        const [mid, pid, idxStr, tIdxStr] = String(sel.dataset.draftTType || '').split('::');
        const prop = findProp(mid, pid);
        const act = prop?.actions?.[Number(idxStr)];
        const t = act?._targets?.[Number(tIdxStr)];
        if (!t) return;
        const nextType = sel.value;
        t.paraType = nextType;
        t.paraId = '';
        const Store = global.BrainStore;
        const list = Store?.getParaEntities ? Store.getParaEntities(nextType, { onlyActive: true }) : [];
        t.paraName = list[0]?.name || '';
        act._checked = true;
        act._fallback = false;
        renderModalUi({ preserveScroll: true });
      });
    });

    modalEl.querySelectorAll('[data-draft-t-name]').forEach((sel) => {
      sel.addEventListener('change', () => {
        const [mid, pid, idxStr, tIdxStr] = String(sel.dataset.draftTName || '').split('::');
        const prop = findProp(mid, pid);
        const act = prop?.actions?.[Number(idxStr)];
        const t = act?._targets?.[Number(tIdxStr)];
        if (!t) return;
        let val = sel.value;
        if (val === '__CUSTOM__') {
          const custom = prompt('새로 만들 프로젝트/영역/자료 이름을 입력해 주세요:', t.paraName || '');
          if (!custom || !custom.trim()) {
            renderModalUi({ preserveScroll: true });
            return;
          }
          val = custom.trim();
        }
        t.paraName = val;
        t.paraId = '';
        act._checked = true;
        act._fallback = false;
        renderModalUi({ preserveScroll: true });
      });
    });

    modalEl.querySelectorAll('[data-aim-rerequest]').forEach((b) => {
      b.addEventListener('click', () => {
        const [mid, pid] = String(b.dataset.aimRerequest || '').split('::');
        const prop = findProp(mid, pid);
        if (!prop || prop.status !== 'pending') return;
        const histEntries = collectDraftEditHistoryEntries(prop);
        if (histEntries.length > 0) appendClassificationEditHistory(histEntries);
        const followUp = buildReRequestPromptFromDraft(prop);
        handleSend(followUp);
      });
    });

    // Accept / Reject / Quote-Reply handlers
    modalEl.querySelectorAll('[data-aim-accept]').forEach((b) => {
      b.addEventListener('click', () => {
        const [mid, pid] = String(b.dataset.aimAccept || '').split('::');
        const msg = thread.find((m) => m.id === mid);
        const prop = msg?.proposals?.find((p) => p.id === pid);
        if (!prop || prop.status !== 'pending') return;
        const selectedActions = (prop.actions || []).filter((a) => a && a._checked !== false);
        if (selectedActions.length === 0) return;
        const histEntries = collectDraftEditHistoryEntries(prop);
        if (histEntries.length > 0) appendClassificationEditHistory(histEntries);
        const execRes = executeActions(selectedActions);
        if (histEntries.length > 0) {
          execRes.logs.push(`🧠 사용자 분류 수정 이력 ${histEntries.length}건 학습 메모에 자동 기록됨`);
        }
        // AI 작업 수행 후 Google Drive 동기화 확인(비교 미리보기)창 자동 연계 (단, 읽기 전용 일시열람 요청은 제외)
        const nonMutatingOps = new Set(['drive_export', 'drive_import', 'drive_daily_backup', 'drive_weekly_backup', 'export_backup_json', 'request_temp_read', 'temp_read', 'read_docs']);
        const hasNonDriveChange = selectedActions.some((a) => a && !nonMutatingOps.has(String(a.op || '').trim().toLowerCase()));
        if (hasNonDriveChange && global.BrainAppAuth?.exportDrive) {
          if (global.BrainAppAuth.isDriveConnected?.()) {
            execRes.logs.push('☁️ Google Drive 동기화(내보내기) 비교·컨펌 창을 열었습니다. 확인 후 컨펌하시면 드라이브에 반영됩니다.');
            setTimeout(() => {
              global.BrainAppAuth.exportDrive();
            }, 220);
          } else {
            execRes.logs.push('ℹ️ Google Drive 로그인 시 AI 작업 후 드라이브 동기화 컨펌 창이 자동으로 열립니다.');
          }
        }
        prop.status = 'accepted';
        prop.logs = execRes.logs;
        pushApiHistoryEntry('user', `[사용자 컨펌] "${prop.title}"에서 선택한 ${selectedActions.length}건을 실행하고 DB에 반영했습니다.`);
        savePersistedChatState();
        renderModalUi();

        // 일시 열람 승인된 문서들을 1회만 읽어 AI 요약 생성 (보안 설정은 그대로 유지)
        if (Array.isArray(execRes.tempReadRequests) && execRes.tempReadRequests.length > 0) {
          (async () => {
            const Store = global.BrainStore;
            const curPref = loadManagerPref();
            const isLocal = curPref.provider === 'local';
            const apiKey = isLocal ? '' : getApiKeyForProvider(curPref.provider);
            if (!isLocal && !apiKey) {
              thread.push({ id: `a_${Date.now()}`, role: 'ai', text: '⚠️ API 키가 설정되지 않아 일시 열람 요약을 진행할 수 없습니다.' });
              savePersistedChatState();
              renderModalUi();
              return;
            }
            const allRaw = Store?.collectAllNodes ? Store.collectAllNodes(Store.state.fileSystem).filter((n) => n && n.type === 'doc') : [];
            const approvedDocs = [];
            const seen = new Set();
            const prompts = [];
            execRes.tempReadRequests.forEach((req) => {
              if (req.summaryPrompt) prompts.push(req.summaryPrompt);
              (req.docIds || []).forEach((id) => {
                const d = Store?.findNodeAndParent?.(id)?.node;
                if (d && !seen.has(d.id)) { seen.add(d.id); approvedDocs.push(d); }
              });
              (req.docTitles || []).forEach((t) => {
                const norm = String(t || '').replace(/\.md$/i, '').trim().toLowerCase();
                const d = allRaw.find((x) => String(x.name || '').replace(/\.md$/i, '').trim().toLowerCase() === norm || String(x.name || '').toLowerCase().includes(norm));
                if (d && !seen.has(d.id)) { seen.add(d.id); approvedDocs.push(d); }
              });
            });
            if (approvedDocs.length === 0) {
              thread.push({ id: `a_${Date.now()}`, role: 'ai', text: '⚠️ 승인된 문서를 찾지 못했습니다.' });
              savePersistedChatState();
              renderModalUi();
              return;
            }
            isBusy = true;
            busyStatusText = `🔓 승인된 문서 ${approvedDocs.length}건 일시 열람 및 요약 중...`;
            renderModalUi();
            try {
              const docsText = approvedDocs.slice(0, 12).map((d, i) => {
                const t = String(d.name || '').replace(/\.md$/i, '');
                const body = String(d.summary || '(내용 없음)').slice(0, 4000);
                return `### [${i + 1}] ${t}\n${body}`;
              }).join('\n\n---\n\n');
              const sysP = '당신은 Second Brain OS의 전략적 AI비서입니다. 사용자가 1회 일시 열람을 승인한 문서들을 정확히 읽고, 핵심 정보만 구조화해서 한국어 마크다운으로 깔끔하게 요약해 주세요. 문서에 없는 내용은 지어내지 마세요.';
              const userMsg = `요청: ${prompts.join(' / ') || '아래 승인된 문서들의 핵심 내용을 요약해 주세요.'}\n\n=== 🔓 1회 일시 열람 승인 문서 (${approvedDocs.length}건) ===\n\n${docsText}`;
              const summaryReply = await callSmartLLM({
                provider: curPref.provider,
                model: curPref.model,
                apiKey,
                systemPrompt: sysP,
                messages: [{ role: 'user', content: userMsg }]
              });
              const modelLabel = SMART_PROVIDERS[curPref.provider]?.models.find((m) => m.id === curPref.model)?.label || curPref.model;
              const readListLbl = approvedDocs.map((d) => String(d.name || '').replace(/\.md$/i, '')).join(', ');
              thread.push({
                id: `a_${Date.now()}`,
                role: 'ai',
                model: `${modelLabel} · 🔓 일시열람 요약`,
                text: `🔓 **일시 열람 요약 완료** (${approvedDocs.length}건: ${readListLbl})\n*(보안 설정은 변경되지 않았으며 1회만 참조했습니다)*\n\n${summaryReply}`
              });
              pushApiHistoryEntry('assistant', String(summaryReply || ''));
            } catch (err) {
              thread.push({ id: `a_${Date.now()}`, role: 'ai', text: `❌ 일시 열람 요약 실패: ${err?.message || err}` });
            } finally {
              isBusy = false;
              busyStatusText = '';
              savePersistedChatState();
              renderModalUi();
            }
          })();
        }
      });
    });
    modalEl.querySelectorAll('[data-aim-reject]').forEach((b) => {
      b.addEventListener('click', () => {
        const [mid, pid] = String(b.dataset.aimReject || '').split('::');
        const msg = thread.find((m) => m.id === mid);
        const prop = msg?.proposals?.find((p) => p.id === pid);
        if (!prop || prop.status !== 'pending') return;
        prop.status = 'rejected';
        pushApiHistoryEntry('user', `[사용자 선택] "${prop.title}" 제안을 거절했습니다.`);
        savePersistedChatState();
        renderModalUi();
      });
    });
    modalEl.querySelectorAll('[data-aim-quote]').forEach((b) => {
      b.addEventListener('click', () => {
        if (inpEl) {
          inpEl.value = `"${b.dataset.aimQuote}" 제안에 대해: `;
          inpEl.focus();
        }
      });
    });
  }

  function openManagerModal(opts = {}) {
    if (document.body.classList.contains('is-local-access')) return;
    if (!isBusy) loadPersistedChatState();
    if (!modalEl) {
      modalEl = document.createElement('div');
      modalEl.id = 'sb-ai-manager-modal';
      modalEl.className = 'modal-overlay';
      modalEl.style.zIndex = '26500';
      modalEl.addEventListener('click', (e) => { if (e.target === modalEl) modalEl.style.display = 'none'; });
      document.body.appendChild(modalEl);
    }
    if (opts && opts.openInboxClean) {
      showInboxCleanBar = true;
      showScheduleBar = false;
    }
    renderModalUi();
    modalEl.style.display = 'flex';
    setTimeout(() => {
      const inp = modalEl.querySelector('#aim-input');
      if (inp) {
        if (opts && typeof opts.prefill === 'string' && opts.prefill.trim()) {
          inp.value = opts.prefill;
          inp.dispatchEvent(new Event('input'));
        }
        if (!opts?.openInboxClean) inp.focus();
      }
    }, 50);
  }

  function initManagerButton() {
    const btn = document.getElementById('btn-open-ai-manager');
    if (btn && !btn.dataset.bound) {
      btn.dataset.bound = '1';
      btn.addEventListener('click', openManagerModal);
    }
    if (!global.__brainAiSchedulePollerStarted) {
      global.__brainAiSchedulePollerStarted = true;
      setTimeout(() => { checkAndRunDueSchedules(); }, 3500);
      setInterval(() => { checkAndRunDueSchedules(); }, 30000);
    }
  }

  function openTaskBreakdown({ projectId = '', docId = '', onDone = null } = {}) {
    const Store = global.BrainStore;
    if (!Store) return;
    const proj = projectId ? (Store.findParaEntity ? Store.findParaEntity(projectId) : Store.getParaEntityById?.(projectId)) : null;
    const doc = docId ? Store.findNodeAndParent(docId)?.node : null;
    let linkedProj = proj;
    if (!linkedProj && doc) {
      const rels = Store.getRelationsForNode(doc.id);
      linkedProj = (rels.projects || []).find((x) => x.node?.type === 'para-entity')?.node || null;
    }

    const targetLabel = doc
      ? String(doc.name || '').replace(/\.md$/i, '')
      : (proj ? proj.name : '새 업무');
    const defaultDue = doc?.endDate || proj?.dueDate || '';

    const old = document.getElementById('sb-ai-breakdown-modal');
    if (old) old.remove();
    const overlay = document.createElement('div');
    overlay.id = 'sb-ai-breakdown-modal';
    overlay.className = 'modal-overlay';
    overlay.style.cssText = 'display:flex; z-index:26700;';
    document.body.appendChild(overlay);

    const state = {
      step: 'form', // 'form' | 'loading' | 'review'
      what: targetLabel,
      why: doc ? String(doc.summary || '').replace(/^#.*\n?/m, '').trim().slice(0, 180) : (proj?.description || proj?.summary || ''),
      deadline: defaultDue,
      timeUnit: '일주일 단위',
      process: '',
      outputPref: 'auto', // 'auto' | 'card' | 'checkbox'
      errorMsg: '',
      aiSummary: '',
      items: [] // [{ checked, mode: 'card'|'checkbox', title, amount, nextAction, startDate, endDate, reason }]
    };

    const runAiBreakdown = async () => {
      const pref = loadManagerPref();
      const isLocal = pref.provider === 'local';
      const apiKey = isLocal ? '' : getApiKeyForProvider(pref.provider);
      if (!isLocal && !apiKey) {
        state.errorMsg = `먼저 AI비서 상단 [⚙️ 모델·키]에서 ${SMART_PROVIDERS[pref.provider]?.label || pref.provider} API 키를 등록해 주세요.`;
        state.step = 'form';
        render();
        return;
      }
      state.step = 'loading';
      state.errorMsg = '';
      render();

      const todayStr = getTodayYMD(0);
      const sysPrompt = [
        '당신은 Second Brain OS의 GTD 업무 쪼개기(WBS) 전문 AI비서입니다.',
        `오늘 날짜는 ${todayStr}입니다.`,
        '사용자가 입력한 5가지 정보(무엇을, 왜, 마감기한, 시간 단위, 주요 업무 프로세스)를 바탕으로 실행 가능한 단위 업무로 쪼개 주세요.',
        '',
        '분할 원칙:',
        '- 각 항목의 `mode`는 `"card"`(독립 할일 카드로 생성) 또는 `"checkbox"`(너무 작거나 세부 체크항목이라 본문 체크박스로 삽입) 중 하나로 결정하세요.',
        state.outputPref === 'card'
          ? '- 사용자가 **할일 카드(`card`)**로 쪼개기를 원합니다. 모든 항목을 `mode: "card"`로 제안하세요.'
          : (state.outputPref === 'checkbox'
            ? '- 사용자가 **본문 체크박스(`checkbox`)**로 쪼개기를 원합니다. 모든 항목을 `mode: "checkbox"`로 제안하세요.'
            : '- 큰 단계/마일스톤/일정 배치가 필요한 단위는 `mode: "card"`, 15~30분 내외의 작은 세부 실행항목이나 쪼개기 애매한 보조 항목은 `mode: "checkbox"`로 적절히 혼합해 제안하세요.'),
        '- `startDate`, `endDate`는 오늘부터 마감기한 사이에 사용자가 요청한 시간 단위(예: 일주일 단위, 하루 단위, 2시간 단위 등)에 맞춰 현실적으로 배분하세요.',
        '- `amount`에는 예상 소요 시간 또는 분량(예: "1주차 · 약 4시간", "2시간", "30분")을 간결히 적으세요.',
        '- `nextAction`에는 바로 5분 안에 착수할 구체적 첫 행동을 적으세요.',
        '',
        '반드시 순수 JSON으로만 응답하세요:',
        '{',
        '  "summary": "전체 분할 전략 1~2문장 요약",',
        '  "items": [',
        '    {',
        '      "mode": "card|checkbox",',
        '      "title": "단위 업무 제목",',
        '      "amount": "예상 분량/시간 (예: 1주차 · 3시간)",',
        '      "nextAction": "바로 착수할 첫 행동",',
        '      "startDate": "YYYY-MM-DD",',
        '      "endDate": "YYYY-MM-DD",',
        '      "reason": "이 단위로 나눈 이유 1줄"',
        '    }',
        '  ]',
        '}'
      ].join('\n');

      const userMsg = [
        `대상 위치: ${doc ? `할일/카드 "${targetLabel}"` : `프로젝트 "${targetLabel}"`}${linkedProj ? ` (소속 프로젝트: ${linkedProj.name})` : ''}`,
        `1. 어떤 업무를 수행해야 하는지: ${state.what || targetLabel}`,
        `2. 왜 해야 하는지 (목적): ${state.why || '(미입력)'}`,
        `3. 마감기한: ${state.deadline || '(미지정 — 현실적 일정 제안)'}`,
        `4. 시간 단위 기준: ${state.timeUnit || '적절히 판단'}`,
        `5. 주요 업무 프로세스: ${state.process || '(미입력 — 표준 프로세스로 구성)'}`
      ].join('\n');

      try {
        const msgs = [{ role: 'user', content: userMsg }];
        const raw = global.AIGuard?.send
          ? await global.AIGuard.send({
              provider: pref.provider,
              model: pref.model,
              apiKey,
              query: userMsg,
              systemPrompt: sysPrompt,
              messages: msgs,
              candidateCards: [],
              maxCards: 5,
              temperature: 0.3,
              kind: 'ai'
            })
          : await callSmartLLM({ provider: pref.provider, model: pref.model, apiKey, systemPrompt: sysPrompt, messages: msgs });

        const parsed = extractJsonBlock(raw);
        const list = Array.isArray(parsed?.items) ? parsed.items : [];
        if (list.length === 0) throw new Error('AI가 분할 항목을 생성하지 못했습니다. 다시 시도해 주세요.');

        state.aiSummary = String(parsed.summary || '').trim();
        state.items = list.map((it) => ({
          checked: true,
          mode: (String(it.mode || '').toLowerCase() === 'checkbox') ? 'checkbox' : 'card',
          title: String(it.title || '').trim() || '세부 업무',
          amount: String(it.amount || it.estimatedAmount || '').trim(),
          nextAction: String(it.nextAction || '').trim(),
          startDate: String(it.startDate || '').trim(),
          endDate: String(it.endDate || '').trim(),
          reason: String(it.reason || '').trim()
        }));
        state.step = 'review';
      } catch (err) {
        state.errorMsg = `⚠️ AI 오류: ${err?.message || String(err)}`;
        state.step = 'form';
      }
      render();
    };

    const applyBreakdownConfirm = () => {
      const selected = state.items.filter((it) => it.checked && String(it.title || '').trim());
      if (selected.length === 0) return;

      Store.saveStateForUndo?.();
      const root = Store.state.fileSystem;
      if (!Array.isArray(root.children)) root.children = [];
      let folder = root.children.find((c) => c.type === 'folder' && c.name === '일일 메모');
      if (!folder) {
        folder = Store.touchNode({ id: Store.genId(), type: 'folder', name: '일일 메모', icon: '📝', children: [] });
        root.children.unshift(folder);
      }
      if (!Array.isArray(folder.children)) folder.children = [];

      const todayStr = getTodayYMD(0);
      const cardItems = selected.filter((it) => it.mode === 'card');
      const chkItems = selected.filter((it) => it.mode === 'checkbox');

      // 1) 할일 카드(T) 생성
      cardItems.forEach((it) => {
        const cleanT = String(it.title || '').trim();
        const na = String(it.nextAction || '').trim();
        const amt = String(it.amount || '').trim();
        const newDoc = Store.touchNode({
          id: Store.genId(),
          type: 'doc',
          name: cleanT.endsWith('.md') ? cleanT : `${cleanT}.md`,
          icon: '☑️',
          tag: `#T #업무쪼개기${it.startDate ? ` #${it.startDate}` : ''}`,
          customTags: ['T', '업무쪼개기'],
          cardRole: 'T',
          cardKind: 'task',
          completed: false,
          startDate: it.startDate || '',
          endDate: it.endDate || it.startDate || '',
          parentCardId: doc ? doc.id : '',
          nextActions: na ? [{ id: Store.genId(), text: na, done: false }] : [],
          summary: `# ${cleanT}\n\n${amt ? `- ⏱️ 예상 분량: ${amt}\n` : ''}${na ? `- ⚡ 다음 행동: ${na}\n` : ''}${it.reason ? `- 💡 메모: ${it.reason}\n` : ''}`,
          dailyDate: it.startDate || todayStr
        });
        folder.children.unshift(newDoc);
        if (linkedProj) {
          Store.addRelation({ sourceId: newDoc.id, targetId: linkedProj.id, type: 'project', label: linkedProj.name });
        }
        if (doc) {
          Store.linkSubCard?.(doc, newDoc, { inheritPara: true });
        }
      });

      // 2) 본문 체크박스 추가
      if (chkItems.length > 0) {
        const chkMdLines = [
          '',
          `## 🧩 업무 쪼개기 체크리스트 (${todayStr})`,
          ...chkItems.map((it) => `- [ ] ${it.title}${it.amount ? ` (${it.amount})` : ''}${it.endDate ? ` [~${it.endDate}]` : ''}${it.nextAction ? ` — ▶ ${it.nextAction}` : ''}`)
        ].join('\n');

        if (doc) {
          doc.summary = `${String(doc.summary || '').trimEnd()}\n${chkMdLines}\n`;
          Store.touchNode(doc);
        } else {
          const chkDocTitle = `${targetLabel} — 세부 체크리스트`;
          const chkDoc = Store.touchNode({
            id: Store.genId(),
            type: 'doc',
            name: `${chkDocTitle}.md`,
            icon: '☑️',
            tag: `#T #업무쪼개기 #체크리스트`,
            customTags: ['T', '업무쪼개기', '체크리스트'],
            cardRole: 'T',
            cardKind: 'task',
            completed: false,
            startDate: todayStr,
            endDate: state.deadline || todayStr,
            summary: `# ${chkDocTitle}\n${chkMdLines}\n`,
            dailyDate: todayStr
          });
          folder.children.unshift(chkDoc);
          if (linkedProj) {
            Store.addRelation({ sourceId: chkDoc.id, targetId: linkedProj.id, type: 'project', label: linkedProj.name });
          }
        }
      }

      Store.persistFS();
      Store.persistRelations?.();
      overlay.remove();
      if (typeof onDone === 'function') onDone();
      const msgParts = [];
      if (cardItems.length > 0) msgParts.push(`할일 카드 ${cardItems.length}건 추가`);
      if (chkItems.length > 0) msgParts.push(`본문 체크박스 ${chkItems.length}건 삽입`);
      if (typeof global.showToast === 'function') {
        global.showToast(`🧩 업무 쪼개기 완료: ${msgParts.join(' · ')}`);
      }
    };

    const render = () => {
      const checkedCount = state.items.filter((it) => it.checked).length;
      overlay.innerHTML = `
        <div class="modal-content aim-bd-modal">
          <div class="aim-bd-head">
            <div>
              <strong>🧩 AI 업무 쪼개기</strong>
              <span class="aim-bd-target">${doc ? '☑️ 카드' : '🚀 프로젝트'}: ${esc(targetLabel)}</span>
            </div>
            <button type="button" class="aim-pill-btn" id="aim-bd-close">✕</button>
          </div>

          ${state.step === 'form' ? `
            <div class="aim-bd-body">
              ${state.errorMsg ? `<div class="aim-bd-err">${esc(state.errorMsg)}</div>` : ''}
              <label class="aim-bd-field">
                <span>1. 어떤 업무를 수행해야 하나요?</span>
                <input type="text" id="aim-bd-what" class="aim-key-inp" value="${esc(state.what)}" placeholder="예: PT 앱 출시 준비, 영어 회화 루틴 구축">
              </label>
              <label class="aim-bd-field">
                <span>2. 왜 해야 하나요? (목적 · 기대 결과)</span>
                <textarea id="aim-bd-why" rows="2" class="aim-key-inp" placeholder="예: 4개월 뒤 실사용 가능한 MVP를 완성해 운동 기록을 자동화하기 위함">${esc(state.why)}</textarea>
              </label>
              <div class="aim-bd-row2">
                <label class="aim-bd-field">
                  <span>3. 마감기한은 언제인가요?</span>
                  <input type="date" id="aim-bd-deadline" class="aim-select" value="${esc(state.deadline)}">
                </label>
                <label class="aim-bd-field">
                  <span>4. 시간 단위를 얼마 기준으로 나눌까요?</span>
                  <input type="text" id="aim-bd-unit" class="aim-key-inp" value="${esc(state.timeUnit)}" placeholder="예: 일주일 단위, 2시간 단위, 하루 단위">
                </label>
              </div>
              <div class="aim-bd-unit-chips">
                ${['30분~1시간 단위', '하루 단위', '일주일 단위', '2주 단위', '월 단위'].map((u) => `
                  <button type="button" class="aim-pill-btn${state.timeUnit === u ? ' active' : ''}" data-bd-unit="${esc(u)}" style="font-size:11px; padding:2px 8px;">${esc(u)}</button>
                `).join('')}
              </div>
              <label class="aim-bd-field">
                <span>5. 주요 업무 프로세스 / 단계는 어떻게 되나요?</span>
                <textarea id="aim-bd-proc" rows="3" class="aim-key-inp" placeholder="예: 요구사항 정리 → 화면 설계 → 핵심 기능 개발 → 테스트 → 배포 (비워두면 AI가 표준 단계로 구성)">${esc(state.process)}</textarea>
              </label>
              <label class="aim-bd-field">
                <span>분할 결과 형태</span>
                <select id="aim-bd-pref" class="aim-select">
                  <option value="auto"${state.outputPref === 'auto' ? ' selected' : ''}>🤖 AI 자동 판단 (큰 단위=할일 카드, 작은 단위=본문 체크박스)</option>
                  <option value="card"${state.outputPref === 'card' ? ' selected' : ''}>📋 모두 할일 카드(T)로 쪼개기</option>
                  <option value="checkbox"${state.outputPref === 'checkbox' ? ' selected' : ''}>☑️ 모두 본문 체크박스로 넣기</option>
                </select>
              </label>
            </div>
            <div class="aim-bd-foot">
              <button type="button" class="aim-pill-btn" id="aim-bd-cancel">취소</button>
              <button type="button" class="aim-save-key-btn" id="aim-bd-run">✨ AI에게 업무 쪼개기 요청</button>
            </div>
          ` : state.step === 'loading' ? `
            <div class="aim-bd-loading">
              ⏳ AI가 마감기한과 시간 단위에 맞춰 업무를 쪼개고 있습니다...
            </div>
          ` : `
            <div class="aim-bd-body">
              ${state.aiSummary ? `<div class="aim-bd-summary">💡 ${esc(state.aiSummary)}</div>` : ''}
              <div style="display:flex; align-items:center; justify-content:space-between; gap:8px; margin-bottom:6px;">
                <strong style="font-size:12.5px;">제안된 분할 항목 (${checkedCount} / ${state.items.length}건 선택 · 제목/분량/방식 직접 수정 가능)</strong>
                <button type="button" class="aim-pill-btn" id="aim-bd-add-row" style="font-size:11px;">＋ 항목 추가</button>
              </div>
              <div class="aim-bd-list">
                ${state.items.map((it, idx) => `
                  <div class="aim-bd-item${it.checked ? '' : ' is-off'}">
                    <div class="aim-bd-item-top">
                      <input type="checkbox" data-bd-chk="${idx}"${it.checked ? ' checked' : ''}>
                      <select class="aim-select" data-bd-mode="${idx}" style="font-size:11.5px; padding:2px 6px;">
                        <option value="card"${it.mode === 'card' ? ' selected' : ''}>📋 할일 카드</option>
                        <option value="checkbox"${it.mode === 'checkbox' ? ' selected' : ''}>☑️ 본문 체크박스</option>
                      </select>
                      <input type="text" class="aim-key-inp" data-bd-title="${idx}" value="${esc(it.title)}" placeholder="업무 제목" style="flex:1; font-weight:700; font-size:12.5px;">
                      <button type="button" class="aim-pill-btn" data-bd-del="${idx}" style="font-size:11px; color:#ef4444; padding:2px 6px;">✕</button>
                    </div>
                    <div class="aim-bd-item-sub">
                      <input type="text" class="aim-key-inp" data-bd-amt="${idx}" value="${esc(it.amount)}" placeholder="예상 분량 (예: 2시간)" style="width:130px; font-size:11.5px;">
                      <input type="text" class="aim-key-inp" data-bd-na="${idx}" value="${esc(it.nextAction)}" placeholder="다음 행동 (선택)" style="flex:1; min-width:130px; font-size:11.5px;">
                      <input type="date" class="aim-select" data-bd-start="${idx}" value="${esc(it.startDate)}" style="width:124px; font-size:11px;">
                      <input type="date" class="aim-select" data-bd-end="${idx}" value="${esc(it.endDate)}" style="width:124px; font-size:11px;">
                    </div>
                  </div>
                `).join('')}
              </div>
            </div>
            <div class="aim-bd-foot">
              <button type="button" class="aim-pill-btn" id="aim-bd-back">← 질문 다시 수정</button>
              <button type="button" class="aim-save-key-btn" id="aim-bd-confirm"${checkedCount === 0 ? ' disabled style="opacity:0.45;"' : ''}>✅ 컨펌 및 반영 (${checkedCount}건)</button>
            </div>
          `}
        </div>
      `;

      overlay.querySelector('#aim-bd-close')?.addEventListener('click', () => overlay.remove());
      overlay.querySelector('#aim-bd-cancel')?.addEventListener('click', () => overlay.remove());
      overlay.querySelectorAll('[data-bd-unit]').forEach((b) => {
        b.addEventListener('click', () => {
          state.what = overlay.querySelector('#aim-bd-what')?.value || state.what;
          state.why = overlay.querySelector('#aim-bd-why')?.value || state.why;
          state.deadline = overlay.querySelector('#aim-bd-deadline')?.value || state.deadline;
          state.process = overlay.querySelector('#aim-bd-proc')?.value || state.process;
          state.outputPref = overlay.querySelector('#aim-bd-pref')?.value || state.outputPref;
          state.timeUnit = b.dataset.bdUnit || '';
          render();
        });
      });
      overlay.querySelector('#aim-bd-run')?.addEventListener('click', () => {
        state.what = overlay.querySelector('#aim-bd-what')?.value || '';
        state.why = overlay.querySelector('#aim-bd-why')?.value || '';
        state.deadline = overlay.querySelector('#aim-bd-deadline')?.value || '';
        state.timeUnit = overlay.querySelector('#aim-bd-unit')?.value || '';
        state.process = overlay.querySelector('#aim-bd-proc')?.value || '';
        state.outputPref = overlay.querySelector('#aim-bd-pref')?.value || 'auto';
        runAiBreakdown();
      });
      overlay.querySelector('#aim-bd-back')?.addEventListener('click', () => {
        state.step = 'form';
        render();
      });
      overlay.querySelector('#aim-bd-add-row')?.addEventListener('click', () => {
        state.items.push({ checked: true, mode: 'card', title: '', amount: '', nextAction: '', startDate: getTodayYMD(0), endDate: state.deadline || getTodayYMD(0), reason: '' });
        render();
      });
      overlay.querySelectorAll('[data-bd-chk]').forEach((el) => {
        el.addEventListener('change', () => { state.items[Number(el.dataset.bdChk)].checked = el.checked; render(); });
      });
      overlay.querySelectorAll('[data-bd-mode]').forEach((el) => {
        el.addEventListener('change', () => { state.items[Number(el.dataset.bdMode)].mode = el.value; });
      });
      overlay.querySelectorAll('[data-bd-title]').forEach((el) => {
        el.addEventListener('input', () => { state.items[Number(el.dataset.bdTitle)].title = el.value; });
      });
      overlay.querySelectorAll('[data-bd-amt]').forEach((el) => {
        el.addEventListener('input', () => { state.items[Number(el.dataset.bdAmt)].amount = el.value; });
      });
      overlay.querySelectorAll('[data-bd-na]').forEach((el) => {
        el.addEventListener('input', () => { state.items[Number(el.dataset.bdNa)].nextAction = el.value; });
      });
      overlay.querySelectorAll('[data-bd-start]').forEach((el) => {
        el.addEventListener('change', () => { state.items[Number(el.dataset.bdStart)].startDate = el.value; });
      });
      overlay.querySelectorAll('[data-bd-end]').forEach((el) => {
        el.addEventListener('change', () => { state.items[Number(el.dataset.bdEnd)].endDate = el.value; });
      });
      overlay.querySelectorAll('[data-bd-del]').forEach((el) => {
        el.addEventListener('click', () => { state.items.splice(Number(el.dataset.bdDel), 1); render(); });
      });
      overlay.querySelector('#aim-bd-confirm')?.addEventListener('click', applyBreakdownConfirm);
    };

    overlay.addEventListener('click', (e) => { if (e.target === overlay) overlay.remove(); });
    render();
  }

  global.BrainManagerAI = {
    open: openManagerModal,
    openTaskBreakdown,
    requestProposals,
    executeActions,
    buildRichDbSnapshot,
    syncIndexDoc: () => getOrUpdateIndexDoc({ force: true })
  };

  if (document.readyState === 'loading') {
    document.addEventListener('DOMContentLoaded', initManagerButton);
  } else {
    setTimeout(initManagerButton, 100);
  }
})(window);
