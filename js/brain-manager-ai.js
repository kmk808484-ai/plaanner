(function (global) {
  'use strict';

  const SMART_PROVIDERS = {
    gemini: {
      label: 'Google Gemini',
      models: [
        { id: 'gemini-4-neon', label: 'Gemini Neon (추천)' },
        { id: 'gemini-4-hydrogen', label: 'Gemini Hydrogen' },
        { id: 'gemini-3.6-flash', label: 'Gemini 3.6 Flash' },
        { id: 'gemini-3.5-flash-lite', label: 'Gemini 3.5 Flash-Lite' },
        { id: 'gemini-3.1-flash-lite', label: 'Gemini 3.1 Flash-Lite' }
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
  const INDEX_DOC_NAME = 'AI_매니저_DB_인덱스.md';
  const MEMORY_HEADING = '## 🧠 AI 매니저 학습 메모 (사용자 규칙 · 직접 편집 가능)';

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
    return `${projs.length}:${areas.length}:${ress.length}:${relLen}:${allDocs.length}:${maxDocTs}:${maxProjTs}`;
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
    return text.slice(idx).trim();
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
      '## ☑️ 활성 할일 (id|제목|다음행동|기간|핵심|프로젝트ID)',
      ...(db.activeTasks.length
        ? db.activeTasks.map((t) => `- ${t.id}|${t.title}|${t.nextAction || '-'}|${t.start || '-'}${t.end && t.end !== t.start ? `~${t.end}` : ''}${t.time ? ` ${t.time}` : ''}|${t.isCore ? '★' : '-'}|${(t.projects || []).join(',') || '-'}`)
        : ['- 없음']),
      '',
      '## 📥 수신함 (id|제목|역할|요약)',
      ...(db.inbox.length
        ? db.inbox.map((d) => `- ${d.id}|${d.title}|${d.role}|${d.nextAction || d.snippet || '-'}`)
        : ['- 없음']),
      '',
      extractMemorySection(existingText)
    ];
    return lines.join('\n');
  }

  // DB 변경이 없으면 기존 인덱스 문서를 그대로 재사용(재탐색 0회 + 프롬프트 캐시 극대화!)
  function getOrUpdateIndexDoc({ force = false, appendMemory = '' } = {}) {
    const Store = global.BrainStore;
    if (!Store || !Store.state?.fileSystem) return { doc: null, content: '', estTokens: 0, updated: false };

    const sig = computeDbSignature();
    let doc = findIndexDoc();
    let updated = false;

    if (!doc) {
      const root = Store.state.fileSystem;
      if (!Array.isArray(root.children)) root.children = [];
      let folder = root.children.find((c) => c.type === 'folder' && c.name === '일일 메모');
      if (!folder) {
        folder = Store.touchNode({ id: Store.genId(), type: 'folder', name: '일일 메모', icon: '📝', children: [] });
        root.children.unshift(folder);
      }
      if (!Array.isArray(folder.children)) folder.children = [];
      const content = buildCompactIndexMarkdown('');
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
    } else if (force || doc.aiIndexSignature !== sig || appendMemory) {
      let baseText = String(doc.summary || '');
      if (appendMemory) {
        const memSec = extractMemorySection(baseText);
        if (!memSec.includes(appendMemory)) {
          baseText = `${memSec}\n- ${appendMemory}`;
        }
      }
      doc.summary = buildCompactIndexMarkdown(baseText);
      doc.aiIndexSignature = sig;
      Store.touchNode(doc);
      Store.persistFS();
      updated = true;
    }

    const content = String(doc.summary || '');
    const estTokens = Math.max(1, Math.round(content.length / 2.6));
    return { doc, content, estTokens, updated };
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

    const projects = Store.getParaEntities('project', { onlyActive: true }).map((p) => ({
      id: p.id,
      code: Store.getParaCode(p),
      name: p.name,
      parentId: p.parentProjectId || '',
      due: p.dueDate || p.endDate || '',
      progress: Number(p.progress || 0)
    }));
    const areas = Store.getParaEntities('area', { onlyActive: true }).map((a) => ({ id: a.id, name: a.name }));
    const resources = Store.getParaEntities('resource', { onlyActive: true }).map((r) => ({ id: r.id, name: r.name }));

    const allDocs = Store.collectAllNodes(Store.state.fileSystem).filter((n) => n && n.type === 'doc');
    const getNa = (d) => {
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
        isCore: Boolean(d.isTodayCore),
        projects: (rels.projects || []).map((x) => x.node?.id).filter(Boolean)
      };
    };

    const activeTasks = allDocs
      .filter((d) => !d.completed && (Store.getCardRole(d) === 'T' || Store.getCardRole(d) === 'M'))
      .slice(0, 60)
      .map(packDoc);

    const inbox = Store.getUnassignedNodes()
      .filter((n) => n && n.type === 'doc' && n.name !== INDEX_DOC_NAME)
      .slice(0, 80)
      .map((d) => ({
        id: d.id,
        title: String(d.name || '').replace(/\.md$/i, ''),
        role: Store.getCardRole(d),
        nextAction: getNa(d),
        snippet: String(d.summary || '').replace(/\s+/g, ' ').trim().slice(0, 80)
      }));

    return { now: `${todayStr} (${weekday})`, tomorrow: getTodayYMD(1), projects, areas, resources, activeTasks, inbox };
  }

  function extractJsonBlock(text) {
    const raw = String(text || '').trim();
    const fenced = raw.match(/```(?:json)?\s*([\s\S]*?)```/i);
    const candidate = fenced ? fenced[1].trim() : raw;
    const first = candidate.indexOf('{');
    const last = candidate.lastIndexOf('}');
    if (first >= 0 && last > first) return JSON.parse(candidate.slice(first, last + 1));
    return JSON.parse(candidate);
  }

  async function callSmartLLM({ provider, model, apiKey, systemPrompt, messages }) {
    if (!apiKey) {
      throw new Error(`${SMART_PROVIDERS[provider]?.label || provider} API 키를 먼저 입력하고 저장해 주세요.`);
    }

    if (provider === 'gemini') {
      const cleanModel = String(model || 'gemini-4-neon').replace(/^models\//i, '').trim();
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
          generationConfig: { responseMimeType: 'application/json', temperature: 0.3 }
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

  // Conversational thread: [{ id, role: 'user'|'ai', text, model?, proposals?: [{ id, badge, title, summary, reason, actions, status: 'pending'|'accepted'|'rejected', logs?: [] }] }]
  let thread = [];
  let apiHistory = [];
  let showSettingsBar = false;
  let isBusy = false;

  async function requestProposals(userPrompt, { provider, model, apiKey }) {
    const Store = global.BrainStore;
    const isStrict = Boolean(global.AIGuard?.loadConfig?.()?.strictMode);
    const activeProjs = Store?.getParaEntities ? Store.getParaEntities('project', { onlyActive: true }) : [];
    const activeAreas = Store?.getParaEntities ? Store.getParaEntities('area', { onlyActive: true }) : [];
    const allDocs = Store?.collectAllNodes
      ? Store.collectAllNodes(Store.state.fileSystem).filter((n) => n && n.type === 'doc' && n.name !== INDEX_DOC_NAME)
      : [];

    const contextBlock = isStrict
      ? [
          '=== 활성 프로젝트·영역 ===',
          `활성 프로젝트(${activeProjs.length}): ${activeProjs.slice(0, 20).map((p) => `${p.id}:${p.name}`).join(', ') || '없음'}`,
          `영역(${activeAreas.length}): ${activeAreas.slice(0, 15).map((a) => `${a.id}:${a.name}`).join(', ') || '없음'}`
        ].join('\n')
      : [
          '=== 참조 문서: AI_매니저_DB_인덱스.md ===',
          getOrUpdateIndexDoc({ force: false }).content
        ].join('\n');

    const systemPrompt = [
      '당신은 Second Brain OS(PARA + GTD 기반)의 전략적 AI비서입니다.',
      isStrict
        ? '아래 [활성 프로젝트·영역]과 보안 게이트웨이가 선별한 [승인된 관련 카드]를 참조해, 사용자 명령에 대해 **단 1개의 명확한 실행 계획(proposals 배열에 1개만)**을 제시하고 컨펌(실행 여부)을 받으세요.'
        : '아래 [AI_매니저_DB_인덱스.md] 문서(프로젝트·영역·자료·할일·수신함·사용자 학습 메모)를 참조해, 사용자 명령에 대해 **단 1개의 명확한 실행 계획(proposals 배열에 1개만)**을 제시하고 컨펌(실행 여부)을 받으세요.',
      '여러 대안을 나열하지 말고, 가장 정확하고 바로 실행 가능한 1개 계획만 간결하게 제시하세요. 사용자가 수정 의견을 주면 그 피드백을 반영해 수정된 1개 계획을 다시 제시하세요.',
      '',
      '실행 계획 작성 원칙:',
      '- **수신함(`## 📥 수신함`) 정리·분류·삭제 요청 시에는 절대 `create_task`로 새 할일을 중복 생성하지 말고**, 반드시 `## 📥 수신함` 목록의 기존 카드 `id`를 `docId`에 넣어 `assign_para`(연관 프로젝트·영역·자료·보관함 연결) 또는 `delete_doc`(쓸모없는 테스트·임시·빈 파일 삭제)로 처리하세요.',
      '- 하나의 실행 계획 `actions` 배열 안에 수신함 카드 여러 장의 `delete_doc`와 `assign_para`를 한꺼번에 담아 일괄 정리할 수 있습니다.',
      '- 새로 할일을 만들어 달라는 요청(`create_task`)에는 결과(title)와 1:1 구체적 첫 행동(nextAction)을 반드시 포함하세요.',
      '- **⏰ 지각 방지 역산 스케줄링 규칙 (사용자 습관 반영)**: 사용자가 특정 일정의 **시간·장소·출발지**를 알려주거나 외출·약속 일정을 잡아 달라고 하면, 지각을 막기 위해 반드시 아래 순서로 시간을 역산해 `isSchedule: true` 일정 세트를 `actions`에 함께 구성하세요:',
      '  1) 출발지→장소 예상 이동시간(`travelMins`) + 지각 방지 예비시간(`bufferMins`, 기본 15~20분)을 합산해 **출발 시각** 역산 → `create_task`로 "🚗 [장소] 출발 (예비시간 포함)" 등록',
      '  2) 출발 시각에서 외출 준비시간(기본 40~60분)을 역산해 **준비 시작 시각** 계산 → `create_task`로 "🎒 [일정명] 외출 준비 시작" 등록',
      '  3) 본 일정이 **아침(오전 11:00 이전)**이거나 기상 시각이 이른 경우, 준비 시작 시각에서 수면 7~7.5시간을 역산해 **전날(`startDate` = 일정 전날 YYYY-MM-DD) 취침 일정**("🌙 [일정명] 대비 취침")도 함께 등록',
      '  4) 본 일정 `create_task`에도 `isSchedule: true`, `startTime`, `travelMins`, `bufferMins`를 채워 앱의 🚦 역산 신호등과 자동 연동되도록 구성 (단 1개의 최적 실행안으로 제시)',
      '- **💾 백업·Google Drive 동기화 요청 시**: 사용자가 JSON 백업 파일 내보내기, Google Drive 일일 백업(7일 보관), 장기기억 주간 영구 백업, Drive 내보내기/받아오기를 요청하면 아래 백업/Drive 전용 액션을 담아 컨펌을 받으세요.',
      '- 단순 질문/상담이면 proposals를 빈 배열 []로 두고 reply에 충실히 답하세요.',
      '- 사용자가 향후에도 계속 적용할 만한 분류 기준/선호를 알려줬다면 memoryNote에 1줄 규칙으로 요약해 주세요(없으면 빈 문자열).',
      '',
      '허용된 actions 스키마:',
      '1) { "op": "create_project", "name": "프로젝트명", "parentProjectId": "", "dueDate": "YYYY-MM-DD", "description": "목적" }',
      '2) { "op": "update_project", "projectId": "ID", "progress": 50, "status": "active|hold|completed", "dueDate": "YYYY-MM-DD", "parentProjectId": "" }',
      '3) { "op": "create_task", "title": "할일(결과)", "nextAction": "첫 행동", "isToday": true, "isCore": false, "isUrgent": false, "isSchedule": false, "startDate": "YYYY-MM-DD", "endDate": "YYYY-MM-DD", "startTime": "HH:MM", "travelMins": 30, "bufferMins": 15, "projectId": "", "projectName": "", "areaId": "", "prevStepTitle": "" }',
      '4) { "op": "update_task", "docId": "기존카드ID", "docTitle": "기존카드제목", "title": "", "nextAction": "", "isCore": true, "isUrgent": false, "isSchedule": false, "startDate": "YYYY-MM-DD", "endDate": "YYYY-MM-DD", "startTime": "HH:MM", "travelMins": 30, "bufferMins": 15, "completed": false }',
      '5) { "op": "assign_para", "docId": "기존수신함카드ID", "docTitle": "기존카드제목(ID보조)", "paraType": "project|area|resource|archive", "paraId": "기존엔티티ID(없으면빈문자)", "paraName": "대상프로젝트/영역/자료이름(없으면자동생성)", "cardRole": "T|S|R(선택)", "nextAction": "첫행동(선택)" }',
      '6) { "op": "create_resource_doc", "title": "자료제목", "summary": "마크다운 본문", "resourceId": "", "projectId": "", "projectName": "", "areaId": "" }',
      '7) { "op": "delete_doc", "docId": "삭제할카드ID", "docTitle": "삭제할카드제목(ID보조)", "reason": "삭제사유(예: 테스트파일)" }',
      '8) { "op": "export_backup_json" } — 전체 DB를 로컬 JSON 백업 파일로 다운로드',
      '9) { "op": "drive_daily_backup" } — Google Drive에 오늘자 일일 DB 백업 저장 (7일 경과분 자동 삭제)',
      '10) { "op": "drive_weekly_backup" } — Google Drive(long-term-weekly 폴더)에 장기기억 주간 DB 영구 백업 저장',
      '11) { "op": "drive_export" } — 로컬 vs 드라이브 비교 미리보기 창을 열어 Google Drive로 내보내기 진행',
      '12) { "op": "drive_import" } — 로컬 vs 드라이브 비교 미리보기 창을 열어 Google Drive에서 받아오기 진행',
      '',
      '반드시 아래 순수 JSON 형식으로만 응답하세요 (proposals는 실행할 작업이 있을 때 정확히 1개만, 단순 질문이면 빈 배열 []):',
      '{',
      '  "reply": "사용자에게 전하는 분석 및 실행 요약 (한국어, 1~2문장)",',
      '  "memoryNote": "향후 참고할 사용자 분류 규칙 1줄 (선택, 없으면 빈 문자열)",',
      '  "proposals": [',
      '    {',
      '      "badge": "실행 계획",',
      '      "title": "실행 제목 (간결하게)",',
      '      "summary": "컨펌 시 DB·백업에 적용되는 핵심 변경 내용 요약",',
      '      "reason": "이대로 처리하는 핵심 이유 1문장",',
      '      "actions": [ ... ]',
      '    }',
      '  ]',
      '}',
      '',
      contextBlock
    ].join('\n');

    const msgs = [...apiHistory.slice(-8), { role: 'user', content: userPrompt }];
    const raw = global.AIGuard?.send
      ? await global.AIGuard.send({
          provider,
          model,
          apiKey,
          query: userPrompt,
          systemPrompt,
          messages: msgs,
          candidateCards: isStrict ? allDocs : [],
          maxCards: 10,
          temperature: 0.3,
          kind: 'ai'
        })
      : await callSmartLLM({ provider, model, apiKey, systemPrompt, messages: msgs });
    const parsed = extractJsonBlock(raw);
    if (!parsed || typeof parsed !== 'object') throw new Error('AI 응답 JSON을 해석하지 못했습니다.');
    if (parsed.memoryNote && String(parsed.memoryNote).trim()) {
      getOrUpdateIndexDoc({ force: false, appendMemory: String(parsed.memoryNote).trim() });
    }
    const proposals = (Array.isArray(parsed.proposals) ? parsed.proposals : []).slice(0, 1).map((p, idx) => ({
      id: `prop_${Date.now()}_${idx}`,
      badge: '실행 계획',
      title: p.title || '실행 계획',
      summary: p.summary || '',
      reason: p.reason || '',
      actions: Array.isArray(p.actions) ? p.actions : [],
      status: 'pending',
      logs: []
    }));

    apiHistory.push({ role: 'user', content: userPrompt });
    apiHistory.push({ role: 'assistant', content: JSON.stringify({ reply: parsed.reply || '', proposals: proposals.map((p) => ({ title: p.title, summary: p.summary })) }) });
    if (apiHistory.length > 16) apiHistory = apiHistory.slice(-16);

    return { reply: parsed.reply || '아래 실행 계획을 확인하고 [실행 컨펌] 또는 [취소]를 선택해 주세요.', proposals };
  }

  function executeActions(actions) {
    const Store = global.BrainStore;
    if (!Store || !Array.isArray(actions)) return { ok: false, logs: [] };
    Store.saveStateForUndo?.();

    const logs = [];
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
        // 2) 전체 문서 중 정확 일치
        const exactAll = allDocs.find((d) => cleanName(d) === titleCand);
        if (exactAll) return exactAll;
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
      } else if (op === 'create_task') {
        const title = String(act.title || '').trim();
        if (!title) return;
        const folder = getDailyFolder();
        const todayStr = getTodayYMD(0);
        const startDate = act.startDate || (act.isToday ? todayStr : '');
        const endDate = act.endDate || startDate;
        const naText = String(act.nextAction || '').trim();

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
          isSchedule: Boolean(act.isSchedule || act.startTime),
          travelMins: Number.isFinite(Number(act.travelMins)) ? Number(act.travelMins) : undefined,
          bufferMins: Number.isFinite(Number(act.bufferMins)) ? Number(act.bufferMins) : undefined,
          completed: false,
          startDate,
          endDate,
          startTime: act.startTime || '',
          coreTime: act.startTime || '',
          prevStepId: prevDoc ? prevDoc.id : '',
          nextStepId: '',
          nextActions: naText ? [{ id: Store.genId(), text: naText, done: false }] : [],
          summary: `# ${title}\n\n${naText ? `- ⚡ 다음 행동: ${naText}\n` : ''}`,
          dailyDate: startDate || todayStr
        });
        if (prevDoc) {
          prevDoc.nextStepId = doc.id;
          Store.touchNode(prevDoc);
        }
        folder.children.unshift(doc);
        createdDocByTitle.set(title, doc);

        logs.push(`☑️ 할일 생성: ${title}${naText ? ` (▶ ${naText})` : ''}`);
        applyAnyParaFields(doc, act);
      } else if (op === 'update_task' || op === 'update_doc') {
        const doc = resolveDoc(act);
        if (!doc) {
          logs.push(`⚠️ 수정 대상 문서를 찾지 못했습니다 (${act.docId || act.docTitle || act.title || 'ID 없음'})`);
          return;
        }
        if (act.title && !act.docTitle) doc.name = act.title.endsWith('.md') ? act.title : `${act.title}.md`;
        if (act.cardRole && ['T', 'M', 'S', 'R'].includes(act.cardRole)) Store.setCardRole?.(doc, act.cardRole);
        if (typeof act.isCore === 'boolean') doc.isTodayCore = act.isCore;
        if (typeof act.isUrgent === 'boolean') doc.isUrgent = act.isUrgent;
        if (typeof act.completed === 'boolean') {
          doc.completed = act.completed;
          doc.completedAt = act.completed ? Date.now() : 0;
        }
        if (act.startDate !== undefined) doc.startDate = act.startDate;
        if (act.endDate !== undefined) doc.endDate = act.endDate;
        if (act.startDate !== undefined || act.endDate !== undefined) {
          Store.syncParentTaskPeriod?.(doc);
        }
        if (act.startTime !== undefined) { doc.startTime = act.startTime; doc.coreTime = act.startTime; }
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
        const didLink = applyAnyParaFields(doc, act);
        if (!didLink) {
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
          found.parent.children = found.parent.children.filter((c) => c.id !== doc.id);
          Store.state.relations = (Store.state.relations || []).filter((r) => r.sourceId !== doc.id && r.targetId !== doc.id);
          logs.push(`🗑️ 삭제 완료: "${String(doc.name || '').replace(/\.md$/i, '')}"${act.reason ? ` (${act.reason})` : ''}`);
        } else {
          logs.push(`⚠️ 삭제 실패 (상위 폴더 없음: "${String(doc.name || '').replace(/\.md$/i, '')}")`);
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

    Store.persistFS();
    Store.persistRelations?.();
    Store.persistParaEntities?.();
    // 실행 후 DB 인덱스 문서 자동 갱신 (사용자 학습 메모는 유지)
    getOrUpdateIndexDoc({ force: true });
    global.BrainParaDashboard?.renderAll?.();
    if (global.BrainMobileView?.isActive?.()) global.BrainMobileView.render();
    return { ok: true, logs };
  }

  function formatActionPill(a) {
    const op = String(a?.op || '').trim().toLowerCase();
    if (op === 'create_project') return `🚀 새 프로젝트: ${a.name}`;
    if (op === 'update_project') return `🛠️ 프로젝트 수정`;
    if (op === 'create_task') return `☑️ ${a.title}${a.nextAction ? ` (▶ ${a.nextAction})` : ''}${a.projectName ? ` → ${a.projectName}` : ''}`;
    if (op === 'update_task' || op === 'update_doc') {
      const target = a.projectName || a.areaName || a.resourceName || a.paraName;
      return `✏️ 수정: ${a.docTitle || a.title || a.nextAction || '일정/속성'}${target ? ` → ${target}` : ''}`;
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
    return a.op;
  }

  let modalEl = null;

  function renderModalUi() {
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
            <button type="button" class="aim-pill-btn" id="aim-open-guard" title="AI 보안 게이트웨이 · 제공자 등급표 · 로컬 LLM · 전송 기록">🛡️ 보안</button>
            <button type="button" class="aim-pill-btn" id="aim-open-index" title="AI 참고 인덱스 문서 열기·편집">📄 인덱스</button>
            <button type="button" class="aim-pill-btn${showSettingsBar ? ' active' : ''}" id="aim-toggle-cfg">⚙️ 모델·키</button>
            <button type="button" class="aim-pill-btn" id="aim-reset-chat" title="새 대화 시작">↺ 새 대화</button>
            <button type="button" class="aim-close-btn" id="aim-close">✕</button>
          </div>
        </header>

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
                <button type="button" class="aim-preset-card" data-aim-preset="수신함에 있는 항목들을 전수 분석해서 쓸데없는 테스트·임시 파일은 삭제(delete_doc)하고, 나머지 카드는 연관된 프로젝트·영역·자료로 분류(assign_para)할 실행 계획을 짜줘. (새 할일 중복 생성 금지)">
                  <span>🧹</span><b>수신함 정리 (테스트 삭제 + 분류)</b>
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
                          ${p.actions.length > 0 ? `
                            <div class="aim-prop-actions-list">
                              ${p.actions.map((a) => `<span class="aim-act-pill">${esc(formatActionPill(a))}</span>`).join('')}
                            </div>
                          ` : ''}
                          <div class="aim-prop-foot">
                            ${p.status === 'pending' ? `
                              <button type="button" class="aim-btn-accept" data-aim-accept="${esc(msg.id)}::${esc(p.id)}">✅ 실행 컨펌</button>
                              <button type="button" class="aim-btn-reject" data-aim-reject="${esc(msg.id)}::${esc(p.id)}">✕ 취소</button>
                              <button type="button" class="aim-btn-reply" data-aim-quote="${esc(p.title)}">💬 수정 요청</button>
                            ` : p.status === 'accepted' ? `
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
          ${isBusy ? `<div class="aim-msg is-ai"><div class="aim-bubble is-ai aim-loading">⏳ <b>${esc(curModelObj.label)}</b> 모델이 실행 계획을 준비하고 있습니다...</div></div>` : ''}
        </div>

        <form class="aim-composer" id="aim-form">
          <textarea id="aim-input" class="aim-input" rows="3" placeholder="${thread.length ? '다른 의견이나 수정 요청을 입력하세요... (Enter 전송, Shift+Enter 줄바꿈)' : '예: 오늘 할일로 경쟁사 분석 넣고 프로젝트 알아서 배정해줘 (없으면 새로 만들어줘)'}"></textarea>
          <button type="submit" class="aim-send-btn" id="aim-send"${isBusy ? ' disabled' : ''}>전송 ↑</button>
        </form>
      </div>
    `;

    // Scroll feed to bottom
    const feedEl = modalEl.querySelector('#aim-feed');
    if (feedEl) feedEl.scrollTop = feedEl.scrollHeight;

    modalEl.querySelector('#aim-close')?.addEventListener('click', () => { modalEl.style.display = 'none'; });
    modalEl.querySelector('#aim-open-guard')?.addEventListener('click', () => {
      global.AIGuard?.openSettingsModal?.();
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
    modalEl.querySelector('#aim-toggle-cfg')?.addEventListener('click', () => { showSettingsBar = !showSettingsBar; renderModalUi(); });
    modalEl.querySelector('#aim-reset-chat')?.addEventListener('click', () => { thread = []; apiHistory = []; renderModalUi(); });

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

    const handleSend = async (promptText) => {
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
      isBusy = true;
      renderModalUi();

      try {
        const res = await requestProposals(text, { provider: curPref.provider, model: curPref.model, apiKey });
        const modelLabel = SMART_PROVIDERS[curPref.provider]?.models.find((m) => m.id === curPref.model)?.label || curPref.model;
        thread.push({ id: `a_${Date.now()}`, role: 'ai', model: modelLabel, text: res.reply, proposals: res.proposals });
      } catch (err) {
        thread.push({ id: `e_${Date.now()}`, role: 'ai', text: `⚠️ API 오류: ${err?.message || String(err)}` });
      } finally {
        isBusy = false;
        renderModalUi();
      }
    };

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

    // Accept / Reject / Quote-Reply handlers
    modalEl.querySelectorAll('[data-aim-accept]').forEach((b) => {
      b.addEventListener('click', () => {
        const [mid, pid] = String(b.dataset.aimAccept || '').split('::');
        const msg = thread.find((m) => m.id === mid);
        const prop = msg?.proposals?.find((p) => p.id === pid);
        if (!prop || prop.status !== 'pending') return;
        const execRes = executeActions(prop.actions);
        prop.status = 'accepted';
        prop.logs = execRes.logs;
        apiHistory.push({ role: 'user', content: `[사용자 선택] "${prop.title}" 제안을 수락하고 DB에 반영했습니다.` });
        renderModalUi();
      });
    });
    modalEl.querySelectorAll('[data-aim-reject]').forEach((b) => {
      b.addEventListener('click', () => {
        const [mid, pid] = String(b.dataset.aimReject || '').split('::');
        const msg = thread.find((m) => m.id === mid);
        const prop = msg?.proposals?.find((p) => p.id === pid);
        if (!prop || prop.status !== 'pending') return;
        prop.status = 'rejected';
        apiHistory.push({ role: 'user', content: `[사용자 선택] "${prop.title}" 제안을 거절했습니다.` });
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
    if (!modalEl) {
      modalEl = document.createElement('div');
      modalEl.id = 'sb-ai-manager-modal';
      modalEl.className = 'modal-overlay';
      modalEl.style.zIndex = '26500';
      modalEl.addEventListener('click', (e) => { if (e.target === modalEl) modalEl.style.display = 'none'; });
      document.body.appendChild(modalEl);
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
        inp.focus();
      }
    }, 50);
  }

  function initManagerButton() {
    const btn = document.getElementById('btn-open-ai-manager');
    if (btn && !btn.dataset.bound) {
      btn.dataset.bound = '1';
      btn.addEventListener('click', openManagerModal);
    }
  }

  global.BrainManagerAI = {
    open: openManagerModal,
    requestProposals,
    executeActions,
    buildRichDbSnapshot
  };

  if (document.readyState === 'loading') {
    document.addEventListener('DOMContentLoaded', initManagerButton);
  } else {
    setTimeout(initManagerButton, 100);
  }
})(window);
