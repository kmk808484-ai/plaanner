/* ============================================================
   Second Brain OS — Unified AI Security Gateway (js/ai-guard.js)
   Pipeline:
     질문 → canEgress → filterCards → pickRelevant → redact
          → previewAndConfirm → (API 호출) → restore → logEgress
   ============================================================ */
(function (global) {
  'use strict';

  const CFG_KEY = 'brainOS_ai_guard_cfg_v1';
  const LOG_KEY = 'brainOS_ai_egress_log_v1';
  const MAX_LOGS = 200;

  const TIER_META = {
    local: { id: 'local', emoji: '🟢', label: '로컬 (127.0.0.1)', short: '🟢 로컬', desc: '내 PC 내부 127.0.0.1 전용 LLM (외부 전송 없음)' },
    verified: { id: 'verified', emoji: '🟡', label: '학습 제외 확인됨', short: '🟡 학습 제외 확인', desc: '사용자가 데이터 학습 제외(Zero-Retention) 요금제·설정을 확인한 제공자' },
    unverified: { id: 'unverified', emoji: '🔴', label: '미확인 (기본)', short: '🔴 미확인', desc: '학습 제외 여부 미확인 — 일반(open) 카드도 제목만(title-only)으로 제한됨' }
  };

  // 카드 등급 × 제공자 등급 전송 허용 정책
  const CARD_TIER_POLICY = {
    open: { local: 'open', verified: 'open', unverified: 'title-only' },
    'title-only': { local: 'title-only', verified: 'title-only', unverified: 'title-only' },
    hidden: { local: 'block', verified: 'block', unverified: 'block' }
  };

  const PROVIDER_LABELS = {
    local: '🟢 로컬 LLM (Ollama / LM Studio)',
    gemini: 'Gemini (Google)',
    openai: 'OpenAI (GPT)',
    anthropic: 'Claude (Anthropic)',
    grok: 'Grok (xAI)'
  };

  const DEFAULT_CFG = {
    strictMode: false, // 기본 해제: 전송 전 확인창·미확인 본문 차단·자동 가명·카드 수 제한을 기본 OFF (필요 시 🛡️ 보안 설정에서 ON)
    localOnlyMode: false,
    egressEnabled: true,
    providerTiers: {
      local: 'local',
      gemini: 'unverified',
      openai: 'unverified',
      anthropic: 'unverified',
      grok: 'unverified'
    },
    localEndpoint: 'http://127.0.0.1:11434/v1/chat/completions',
    localModel: 'llama3.1',
    sensitiveTags: ['민감', '기밀', '보안', '비공개', '개인정보', '대외비', '비밀', '사내', 'confidential', 'secret', 'private', 'sensitive'],
    workAreaKeywords: ['업무', '회사', '직장', '사내', 'work', 'office', 'company'],
    customPersonNames: [],
    customOrgNames: []
  };

  function esc(s) {
    return String(s ?? '').replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;').replace(/"/g, '&quot;');
  }

  function loadConfig() {
    try {
      const raw = localStorage.getItem(CFG_KEY);
      if (raw) {
        const p = JSON.parse(raw);
        return {
          ...DEFAULT_CFG,
          ...p,
          providerTiers: { ...DEFAULT_CFG.providerTiers, ...(p.providerTiers || {}), local: 'local' },
          sensitiveTags: Array.isArray(p.sensitiveTags) ? p.sensitiveTags : DEFAULT_CFG.sensitiveTags,
          workAreaKeywords: Array.isArray(p.workAreaKeywords) ? p.workAreaKeywords : DEFAULT_CFG.workAreaKeywords,
          customPersonNames: Array.isArray(p.customPersonNames) ? p.customPersonNames : [],
          customOrgNames: Array.isArray(p.customOrgNames) ? p.customOrgNames : []
        };
      }
    } catch (_) {}
    return { ...DEFAULT_CFG, providerTiers: { ...DEFAULT_CFG.providerTiers } };
  }

  function saveConfig(patch) {
    const cur = loadConfig();
    const next = {
      ...cur,
      ...(patch || {}),
      providerTiers: {
        ...cur.providerTiers,
        ...((patch && patch.providerTiers) || {}),
        local: 'local'
      }
    };
    try { localStorage.setItem(CFG_KEY, JSON.stringify(next)); } catch (_) {}
    return next;
  }

  function isLoopbackUrl(urlStr) {
    try {
      const u = new URL(String(urlStr || '').trim());
      if (u.protocol !== 'http:' && u.protocol !== 'https:') return false;
      const h = u.hostname.toLowerCase();
      return h === '127.0.0.1' || h === 'localhost' || h === '[::1]' || h === '::1';
    } catch (_) {
      return false;
    }
  }

  function getProviderTier(providerId) {
    const id = String(providerId || '').toLowerCase();
    if (id === 'local') return 'local';
    const cfg = loadConfig();
    const t = cfg.providerTiers?.[id];
    return t === 'verified' ? 'verified' : 'unverified';
  }

  function getProviderBadge(providerId) {
    const tier = getProviderTier(providerId);
    return TIER_META[tier] || TIER_META.unverified;
  }

  // ==================== 1. canEgress(kind) ====================
  function canEgress(kind = 'ai', opts = {}) {
    const cfg = loadConfig();
    const provider = String(opts.provider || '').toLowerCase();

    // 로컬 LLM (127.0.0.1 전용)
    if (kind === 'ai' && provider === 'local') {
      const endpoint = opts.endpoint || cfg.localEndpoint;
      if (!isLoopbackUrl(endpoint)) return false;
      return Boolean(cfg.egressEnabled);
    }

    // 로컬 전용 모드가 켜져 있으면 모든 외부(클라우드 AI · Drive · 캘린더) 즉시 차단
    if (cfg.localOnlyMode) return false;

    // AI 매니저 / 외부 AI 전송 스위치가 꺼져 있으면 차단
    if (kind === 'ai' && !cfg.egressEnabled) return false;

    return true;
  }

  function getEgressBlockReason(kind = 'ai', opts = {}) {
    const cfg = loadConfig();
    const provider = String(opts.provider || '').toLowerCase();
    if (kind === 'ai' && provider === 'local') {
      const endpoint = opts.endpoint || cfg.localEndpoint;
      if (!isLoopbackUrl(endpoint)) return '로컬 LLM 주소는 보안을 위해 127.0.0.1(localhost)만 허용됩니다.';
      if (!cfg.egressEnabled) return 'AI 전송 스위치가 꺼져 있습니다. [🛡️ AI 보안 설정]에서 켜 주세요.';
      return '';
    }
    if (cfg.localOnlyMode) {
      const kName = kind === 'drive'
        ? 'Google Drive'
        : (kind === 'calendar' ? 'Google 캘린더' : (kind === 'tasks' ? 'Google Tasks' : '외부 AI'));
      return `로컬 전용 모드가 켜져 있어 ${kName} 외부 전송이 차단되었습니다.`;
    }
    if (kind === 'ai' && !cfg.egressEnabled) {
      return 'AI 전송 스위치가 꺼져 있습니다. [🛡️ AI 보안 설정]에서 허용으로 변경해 주세요.';
    }
    return '';
  }

  // ==================== 2. filterCards(cards) ====================
  function resolveCardVisibility(card, cfg = loadConfig()) {
    if (!card) return { visibility: 'hidden', reason: '유효하지 않은 카드' };
    if (card.isLocalOnly) return { visibility: 'hidden', reason: '🔒 로컬 전용 카드 차단' };

    const Store = global.BrainStore;
    const paraEff = Store?.getEffectiveDocAiVisibility
      ? Store.getEffectiveDocAiVisibility(card)
      : { visibility: (['open', 'title-only', 'hidden'].includes(card.aiVisibility) ? card.aiVisibility : 'open'), reason: '' };
    if (paraEff.visibility === 'hidden') {
      return { visibility: 'hidden', reason: paraEff.reason || 'AI 비공개(hidden)' };
    }

    const tags = Store?.getCardTags ? Store.getCardTags(card) : [];
    const lowerTags = tags.map((t) => String(t || '').toLowerCase());
    const sensitiveSet = new Set((cfg.sensitiveTags || []).map((t) => String(t || '').toLowerCase().replace(/^#+/, '')));
    const matchedSens = lowerTags.find((t) => sensitiveSet.has(t));
    if (matchedSens) {
      return { visibility: 'hidden', reason: `민감 태그(#${matchedSens}) 자동 차단` };
    }

    let eff = paraEff.visibility;
    let reason = paraEff.reason || '';
    if (eff === 'open' && Store?.getRelationsForNode && card.id) {
      const rels = Store.getRelationsForNode(card.id);
      const areas = (rels?.areas || []).map((a) => String(a?.node?.name || '').toLowerCase());
      const workKws = (cfg.workAreaKeywords || []).map((k) => String(k || '').toLowerCase());
      const matchedArea = areas.find((an) => workKws.some((kw) => kw && an.includes(kw)));
      if (matchedArea) {
        eff = 'title-only';
        reason = '업무 영역 자동 하향(제목만)';
      }
    }
    return { visibility: eff, reason };
  }

  function filterCards(cards, { provider = 'gemini' } = {}) {
    const cfg = loadConfig();
    const tier = getProviderTier(provider);
    const Store = global.BrainStore;
    const list = Array.isArray(cards) ? cards : [];
    const out = [];

    for (const card of list) {
      if (!card) continue;
      if (card.isLocalOnly || card.aiVisibility === 'hidden') continue;

      const paraEff = Store?.getEffectiveDocAiVisibility
        ? Store.getEffectiveDocAiVisibility(card)
        : { visibility: (['open', 'title-only', 'hidden'].includes(card.aiVisibility) ? card.aiVisibility : 'open'), reason: '' };
      if (paraEff.visibility === 'hidden') continue;

      let effVis = paraEff.visibility;
      let downgradeReason = paraEff.reason || '';

      if (cfg.strictMode) {
        const base = resolveCardVisibility(card, cfg);
        if (base.visibility === 'hidden') continue;
        const policyResult = (CARD_TIER_POLICY[base.visibility] || CARD_TIER_POLICY.open)[tier] || 'block';
        if (policyResult === 'block') continue;
        effVis = policyResult;
        downgradeReason = base.reason;
        if (base.visibility === 'open' && policyResult === 'title-only') {
          downgradeReason = downgradeReason
            ? `${downgradeReason} · 제공자 ${TIER_META[tier].short}`
            : `제공자 ${TIER_META[tier].short} → 제목만 제한`;
        }
      }

      const cleanTitle = String(card.name || card.title || '제목 없음').replace(/\.md$/i, '').trim();
      const rawBody = String(card.summary || card.content || '').replace(/data:image\/[^)\s]+/gi, '[이미지]').trim();
      const trimmedBody = rawBody.length > 4000 ? `${rawBody.slice(0, 4000)}...(생략)` : rawBody;
      const nextAct = Array.isArray(card.nextActions)
        ? (card.nextActions.find((a) => a && !a.done && a.text)?.text || '')
        : '';
      const metaParts = [];
      if (card.cardRole) metaParts.push(`역할:${card.cardRole}`);
      if (card.startDate || card.endDate) metaParts.push(`기간:${card.startDate || ''}~${card.endDate || ''}`);
      if (card.completed) metaParts.push('완료');
      if (nextAct) metaParts.push(`다음행동:${nextAct}`);

      const contentForAi = effVis === 'title-only'
        ? `[카드ID:${card.id || '-'}] 제목: ${cleanTitle}${metaParts.length ? ` (${metaParts.join(', ')})` : ''} [제목만 허용]`
        : `[카드ID:${card.id || '-'}] 제목: ${cleanTitle}${metaParts.length ? ` (${metaParts.join(', ')})` : ''}\n본문: ${trimmedBody || '(내용 없음)'}`;

      out.push({
        card,
        id: card.id || '',
        title: cleanTitle,
        rawVisibility: card.aiVisibility || 'open',
        effectiveVisibility: effVis,
        downgradeReason,
        contentForAi,
        charCount: contentForAi.length
      });
    }
    return out;
  }

  // ==================== 3. pickRelevant(query, cards, max=10) ====================
  function pickRelevant(query, filteredCards, max = 10) {
    const list = Array.isArray(filteredCards) ? filteredCards : [];
    const limit = Math.max(1, Math.min(10, Number(max) || 10));
    if (list.length <= limit) return list;

    const q = String(query || '').toLowerCase().trim();
    const tokens = Array.from(new Set(
      q.split(/[\s,./?!:;()\[\]{}"'`~@#$%^&*+=<>|\\-]+/)
        .map((t) => t.trim())
        .filter((t) => t.length >= 2)
    ));

    const scored = list.map((item) => {
      const c = item.card || {};
      const titleL = String(item.title || '').toLowerCase();
      const bodyL = String(item.contentForAi || '').toLowerCase();
      const tagL = String(c.tag || '').toLowerCase() + ' ' + (Array.isArray(c.customTags) ? c.customTags.join(' ').toLowerCase() : '');
      let score = 0;

      for (const tok of tokens) {
        if (titleL.includes(tok)) score += 6;
        if (tagL.includes(tok)) score += 3;
        if (bodyL.includes(tok)) score += 1.5;
      }
      if (!c.completed) score += 1.0;
      if (c.isTodayCore) score += 1.2;
      if (c.isUrgent) score += 0.8;
      const ageDays = (Date.now() - Number(c.updatedAt || c.createdAt || 0)) / 86400000;
      if (Number.isFinite(ageDays) && ageDays >= 0 && ageDays <= 14) score += 0.6;

      return { item, score };
    });

    scored.sort((a, b) => b.score - a.score);
    return scored.slice(0, limit).map((x) => x.item);
  }

  // ==================== 4. redact(text) / restore(answer) ====================
  function createRedactionContext() {
    return {
      forward: new Map(), // original -> placeholder
      reverse: new Map(), // placeholder -> original
      counters: { 사람: 0, 기관: 0, 이메일: 0, 전화번호: 0, 식별번호: 0, 경로: 0 }
    };
  }

  function escapeRegex(s) {
    return String(s).replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
  }

  function redact(text, ctx = null) {
    const context = ctx || createRedactionContext();
    let out = String(text ?? '');
    if (!out) return { text: out, map: context.reverse, context, count: 0 };

    const cfg = loadConfig();
    const tokenFor = (kind, rawVal) => {
      const clean = String(rawVal || '').trim();
      if (!clean) return rawVal;
      if (context.forward.has(clean)) return context.forward.get(clean);
      context.counters[kind] = (context.counters[kind] || 0) + 1;
      const ph = `[${kind}${context.counters[kind]}]`;
      context.forward.set(clean, ph);
      context.reverse.set(ph, clean);
      return ph;
    };

    // 1) 사용자 지정 사람/기관 이름 우선 치환
    (cfg.customPersonNames || []).filter((n) => String(n || '').trim().length >= 2).forEach((name) => {
      const re = new RegExp(escapeRegex(String(name).trim()), 'g');
      out = out.replace(re, (m) => tokenFor('사람', m));
    });
    (cfg.customOrgNames || []).filter((n) => String(n || '').trim().length >= 2).forEach((org) => {
      const re = new RegExp(escapeRegex(String(org).trim()), 'g');
      out = out.replace(re, (m) => tokenFor('기관', m));
    });

    // 2) 로컬 파일 경로 (Windows C:\..., UNC \\..., POSIX /Users/...)
    out = out.replace(/[A-Za-z]:\\[^\s"'<>|\n\r]+/g, (m) => tokenFor('경로', m));
    out = out.replace(/\\\\[A-Za-z0-9._-]+\\[^\s"'<>|\n\r]+/g, (m) => tokenFor('경로', m));
    out = out.replace(/\/(?:Users|home|var|etc|opt)\/[^\s"'<>|\n\r]+/g, (m) => tokenFor('경로', m));

    // 3) 이메일
    out = out.replace(/[a-zA-Z0-9._%+-]+@[a-zA-Z0-9.-]+\.[a-zA-Z]{2,}/g, (m) => tokenFor('이메일', m));

    // 4) 주민/식별번호
    out = out.replace(/\b\d{6}-[1-4]\d{6}\b/g, (m) => tokenFor('식별번호', m));

    // 5) 전화번호
    out = out.replace(/(?:01[016789]|02|0[3-6][1-5]|070)[-\s]?\d{3,4}[-\s]?\d{4}/g, (m) => tokenFor('전화번호', m));

    // 6) 기관·회사명 패턴
    out = out.replace(/(?:\(주\)|주식회사\s*)[가-힣A-Za-z0-9]{2,15}/g, (m) => tokenFor('기관', m));
    out = out.replace(/[가-힣A-Za-z0-9]{2,12}(?:주식회사|대학교|대학원|병원|은행|증권|보험|연구소|연구원|위원회|공사|공단|재단|협회|본부|센터|그룹)/g, (m) => tokenFor('기관', m));

    // 7) 한국어 사람 이름 + 호칭/직함 패턴
    out = out.replace(/([가-힣]{2,4})(\s*(?:님|씨|대표|이사|상무|전무|부사장|사장|팀장|부장|차장|과장|대리|주임|사원|교수|박사|원장|선생님|매니저|실장|본부장|변호사|회계사))/g, (full, namePart, titlePart) => {
      // 흔한 일반 명사 오탐 방지
      if (/^(담당|고객|사용|작성|관리|대표|개발|기획|운영|지원|교육|연구|사업|마케팅|영업|디자인)$/.test(namePart)) return full;
      return `${tokenFor('사람', namePart)}${titlePart}`;
    });

    return { text: out, map: context.reverse, context, count: context.reverse.size };
  }

  function restore(answer, mapOrCtx) {
    let out = String(answer ?? '');
    if (!out || !mapOrCtx) return out;
    const revMap = mapOrCtx instanceof Map ? mapOrCtx : (mapOrCtx.reverse instanceof Map ? mapOrCtx.reverse : null);
    if (!revMap || revMap.size === 0) return out;
    revMap.forEach((orig, placeholder) => {
      out = out.split(placeholder).join(orig);
    });
    return out;
  }

  // ==================== 5. previewAndConfirm(payload) ====================
  function previewAndConfirm(payload) {
    return new Promise((resolve) => {
      let modal = document.getElementById('sb-ai-guard-confirm-modal');
      if (!modal) {
        modal = document.createElement('div');
        modal.id = 'sb-ai-guard-confirm-modal';
        modal.className = 'modal-overlay aig-overlay';
        document.body.appendChild(modal);
      }
      modal.style.zIndex = '30060';
      if (modal.parentNode === document.body) document.body.appendChild(modal);

      const provider = payload.provider || 'gemini';
      const model = payload.model || '';
      const tierInfo = getProviderBadge(provider);
      const cards = Array.isArray(payload.cards) ? payload.cards : [];
      const selectedSet = new Set(cards.map((_, i) => i));
      const basePromptChars = Number(payload.promptChars || 0);
      const redactedCount = Number(payload.redactedCount || 0);
      const redactedPairs = payload.redactionMap ? Array.from(payload.redactionMap.entries()) : [];
      let showRedactedPreview = false;

      const render = () => {
        const chosenCards = cards.filter((_, i) => selectedSet.has(i));
        const cardsChars = chosenCards.reduce((acc, c) => acc + (c.charCount || 0), 0);
        const totalChars = basePromptChars + cardsChars;
        const estTokens = Math.max(1, Math.round(totalChars / 2.6));

        modal.innerHTML = `
          <div class="aig-shell">
            <header class="aig-head">
              <div class="aig-head-left">
                <span class="aig-shield">🛡️</span>
                <div>
                  <div class="aig-title">AI 전송 전 보안 확인</div>
                  <div class="aig-sub">승인한 내용만 전송되며, 전송 기록에는 본문을 저장하지 않습니다.</div>
                </div>
              </div>
              <button type="button" class="aig-close" id="aig-x">✕</button>
            </header>

            <div class="aig-body">
              <div class="aig-target-box">
                <div class="aig-target-row">
                  <span class="aig-lbl">전송 대상</span>
                  <strong>${esc(PROVIDER_LABELS[provider] || provider)}</strong>
                  <span class="aig-model-pill">${esc(model || '기본 모델')}</span>
                  <span class="aig-tier-badge is-${tierInfo.id}" title="${esc(tierInfo.desc)}">${esc(tierInfo.short)}</span>
                </div>
                <div class="aig-target-meta">
                  <span>총 전송량: <b>${totalChars.toLocaleString()}자</b> (약 ~${estTokens.toLocaleString()}토큰)</span>
                  <span>·</span>
                  <span>가명·가리기: <b>${redactedCount}건</b></span>
                  <button type="button" class="aig-link-btn" id="aig-open-cfg">⚙️ 제공자 등급·보안 설정</button>
                </div>
              </div>

              ${tierInfo.id === 'unverified' ? `
                <div class="aig-warn-banner">
                  🔴 현재 제공자는 <b>학습 제외 미확인</b> 상태입니다. 일반(open) 카드도 자동으로 <b>제목만(title-only)</b> 전송됩니다.
                  <button type="button" class="aig-inline-verify" id="aig-quick-verify">🟡 학습 제외 확인함으로 변경</button>
                </div>
              ` : ''}

              ${redactedPairs.length > 0 ? `
                <div class="aig-redact-box">
                  <div class="aig-redact-head">
                    <span>🕵️ 자동 가명·가리기 적용됨 (${redactedPairs.length}건 · 응답 수신 시 원래 이름으로 복원)</span>
                    <button type="button" class="aig-link-btn" id="aig-toggle-redact">${showRedactedPreview ? '숨기기' : '치환 목록 보기'}</button>
                  </div>
                  ${showRedactedPreview ? `
                    <div class="aig-redact-list">
                      ${redactedPairs.slice(0, 20).map(([ph, orig]) => `<span class="aig-redact-pill"><code>${esc(ph)}</code> ← ${esc(orig.slice(0, 24))}</span>`).join('')}
                    </div>
                  ` : ''}
                </div>
              ` : ''}

              <div class="aig-cards-sec">
                <div class="aig-cards-head">
                  <span>📎 함께 전송할 관련 카드 (${chosenCards.length} / ${cards.length}장 · 최대 10장)</span>
                  ${cards.length > 0 ? `
                    <div class="aig-cards-acts">
                      <button type="button" class="aig-mini-btn" id="aig-chk-all">전체 선택</button>
                      <button type="button" class="aig-mini-btn" id="aig-chk-none">전체 해제</button>
                    </div>
                  ` : ''}
                </div>
                ${cards.length === 0 ? `
                  <div class="aig-empty">첨부된 카드 없이 질문 텍스트(${basePromptChars.toLocaleString()}자)만 전송합니다.</div>
                ` : `
                  <div class="aig-cards-list">
                    ${cards.map((c, idx) => `
                      <label class="aig-card-row${selectedSet.has(idx) ? '' : ' is-unchecked'}">
                        <input type="checkbox" data-aig-card-idx="${idx}"${selectedSet.has(idx) ? ' checked' : ''}>
                        <span class="aig-vis-pill is-${c.effectiveVisibility}">${c.effectiveVisibility === 'open' ? '🌐 전문' : '🏷️ 제목만'}</span>
                        <span class="aig-card-name" title="${esc(c.title)}">${esc(c.title)}</span>
                        ${c.downgradeReason ? `<span class="aig-reason-pill">${esc(c.downgradeReason)}</span>` : ''}
                        <span class="aig-char-cnt">${(c.charCount || 0).toLocaleString()}자</span>
                      </label>
                    `).join('')}
                  </div>
                `}
              </div>
            </div>

            <footer class="aig-foot">
              <button type="button" class="aig-btn-cancel" id="aig-cancel">✕ 취소</button>
              <button type="button" class="aig-btn-ok" id="aig-approve">✅ 승인 및 전송 (${totalChars.toLocaleString()}자)</button>
            </footer>
          </div>
        `;

        modal.style.display = 'flex';

        const close = (approved) => {
          modal.style.display = 'none';
          const finalCards = cards.filter((_, i) => selectedSet.has(i));
          resolve({ approved, selectedCards: finalCards });
        };

        modal.querySelector('#aig-x')?.addEventListener('click', () => close(false));
        modal.querySelector('#aig-cancel')?.addEventListener('click', () => close(false));
        modal.querySelector('#aig-approve')?.addEventListener('click', () => close(true));
        modal.querySelector('#aig-toggle-redact')?.addEventListener('click', () => {
          showRedactedPreview = !showRedactedPreview;
          render();
        });
        modal.querySelector('#aig-chk-all')?.addEventListener('click', () => {
          cards.forEach((_, i) => selectedSet.add(i));
          render();
        });
        modal.querySelector('#aig-chk-none')?.addEventListener('click', () => {
          selectedSet.clear();
          render();
        });
        modal.querySelectorAll('[data-aig-card-idx]').forEach((chk) => {
          chk.addEventListener('change', () => {
            const idx = Number(chk.dataset.aigCardIdx);
            if (chk.checked) selectedSet.add(idx);
            else selectedSet.delete(idx);
            render();
          });
        });
        modal.querySelector('#aig-quick-verify')?.addEventListener('click', () => {
          saveConfig({ providerTiers: { [provider]: 'verified' } });
          close(false);
          global.BrainParaDashboard?.showToast?.(`🟡 ${PROVIDER_LABELS[provider] || provider} 제공자를 '학습 제외 확인됨'으로 변경했습니다. 다시 전송해 주세요.`);
        });
        modal.querySelector('#aig-open-cfg')?.addEventListener('click', () => {
          openSettingsModal();
        });
      };

      render();
    });
  }

  // ==================== 6. logEgress() — 본문 미저장 ====================
  function getEgressLogs() {
    try {
      const raw = localStorage.getItem(LOG_KEY);
      if (raw) {
        const arr = JSON.parse(raw);
        if (Array.isArray(arr)) return arr;
      }
    } catch (_) {}
    return [];
  }

  function logEgress({ kind = 'ai', provider = '', model = '', cardIds = [], charCount = 0, redactedCount = 0, status = 'sent' } = {}) {
    const logs = getEgressLogs();
    logs.unshift({
      ts: new Date().toISOString(),
      kind,
      provider,
      model,
      tier: provider ? getProviderTier(provider) : '',
      cardIds: Array.isArray(cardIds) ? cardIds.filter(Boolean) : [],
      cardCount: Array.isArray(cardIds) ? cardIds.filter(Boolean).length : 0,
      charCount: Number(charCount) || 0,
      redactedCount: Number(redactedCount) || 0,
      status
    });
    if (logs.length > MAX_LOGS) logs.length = MAX_LOGS;
    try { localStorage.setItem(LOG_KEY, JSON.stringify(logs)); } catch (_) {}
  }

  function clearEgressLogs() {
    try { localStorage.removeItem(LOG_KEY); } catch (_) {}
  }

  // ==================== Low-level Provider Dispatch (incl. 127.0.0.1 Local LLM) ====================
  async function callLocalOpenAICompatible(endpoint, model, systemPrompt, messages, apiKey = '') {
    if (!isLoopbackUrl(endpoint)) {
      throw new Error('보안 차단: 로컬 LLM 엔드포인트는 127.0.0.1 또는 localhost만 허용됩니다.');
    }
    const headers = { 'Content-Type': 'application/json' };
    if (apiKey && apiKey.trim()) headers.Authorization = `Bearer ${apiKey.trim()}`;
    const res = await fetch(endpoint, {
      method: 'POST',
      headers,
      body: JSON.stringify({
        model: model || 'llama3.1',
        messages: [
          ...(systemPrompt ? [{ role: 'system', content: systemPrompt }] : []),
          ...messages.map((m) => ({ role: m.role, content: m.content }))
        ]
      })
    });
    const data = await res.json().catch(() => ({}));
    if (!res.ok) throw new Error(data?.error?.message || `로컬 LLM HTTP ${res.status} 오류`);
    const text = data?.choices?.[0]?.message?.content;
    if (!text) throw new Error('로컬 LLM 응답 본문이 비어 있습니다.');
    return text;
  }

  async function dispatchProviderCall({ provider, model, apiKey, systemPrompt, messages, temperature, responseMimeType, localEndpoint }) {
    const prov = String(provider || '').toLowerCase();
    const key = String(apiKey || '').trim();

    if (prov === 'local') {
      const cfg = loadConfig();
      const ep = localEndpoint || cfg.localEndpoint || 'http://127.0.0.1:11434/v1/chat/completions';
      const mdl = model || cfg.localModel || 'llama3.1';
      return callLocalOpenAICompatible(ep, mdl, systemPrompt, messages, key);
    }

    if (!key) {
      throw new Error(`${PROVIDER_LABELS[prov] || prov} API 키가 설정되지 않았습니다.`);
    }

    if (prov === 'gemini') {
      const cleanModel = String(model || 'gemini-3.5-flash-lite').replace(/^models\//i, '').trim();
      const url = `https://generativelanguage.googleapis.com/v1beta/models/${encodeURIComponent(cleanModel)}:generateContent?key=${encodeURIComponent(key)}`;
      const body = {
        systemInstruction: { parts: [{ text: systemPrompt }] },
        contents: messages.map((m) => ({
          role: m.role === 'assistant' ? 'model' : 'user',
          parts: [{ text: m.content }]
        }))
      };
      body.generationConfig = {
        maxOutputTokens: 8192,
        ...(Number.isFinite(temperature) ? { temperature } : {}),
        ...(responseMimeType ? { responseMimeType } : {})
      };
      const res = await fetch(url, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify(body)
      });
      const data = await res.json().catch(() => ({}));
      if (!res.ok) throw new Error(`[${cleanModel}] ${data?.error?.message || `Gemini HTTP ${res.status}`}`);
      const text = (data?.candidates?.[0]?.content?.parts || []).map((p) => p.text || '').join('');
      if (!text) throw new Error('Gemini 응답이 비어 있습니다.');
      return text;
    }

    if (prov === 'openai' || prov === 'grok') {
      const ep = prov === 'grok' ? 'https://api.x.ai/v1/chat/completions' : 'https://api.openai.com/v1/chat/completions';
      const body = {
        model: model || (prov === 'grok' ? 'grok-3' : 'gpt-4o'),
        messages: [
          { role: 'system', content: systemPrompt },
          ...messages.map((m) => ({ role: m.role, content: m.content }))
        ]
      };
      if (Number.isFinite(temperature)) body.temperature = temperature;
      const res = await fetch(ep, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${key}` },
        body: JSON.stringify(body)
      });
      const data = await res.json().catch(() => ({}));
      if (!res.ok) throw new Error(`[${body.model}] ${data?.error?.message || `HTTP ${res.status}`}`);
      const text = data?.choices?.[0]?.message?.content;
      if (!text) throw new Error('AI 응답 본문이 비어 있습니다.');
      return text;
    }

    if (prov === 'anthropic') {
      const body = {
        model: model || 'claude-sonnet-4-20250514',
        max_tokens: 4096,
        system: systemPrompt,
        messages: messages.map((m) => ({ role: m.role, content: m.content }))
      };
      if (Number.isFinite(temperature)) body.temperature = temperature;
      const res = await fetch('https://api.anthropic.com/v1/messages', {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          'x-api-key': key,
          'anthropic-version': '2023-06-01',
          'anthropic-dangerous-direct-browser-access': 'true'
        },
        body: JSON.stringify(body)
      });
      const data = await res.json().catch(() => ({}));
      if (!res.ok) throw new Error(`[${body.model}] ${data?.error?.message || `Claude HTTP ${res.status}`}`);
      const text = (data?.content || []).filter((b) => b.type === 'text').map((b) => b.text).join('');
      if (!text) throw new Error('Claude 응답 본문이 비어 있습니다.');
      return text;
    }

    throw new Error(`지원하지 않는 AI 제공자입니다: ${provider}`);
  }

  // ==================== Unified Single Entry: AIGuard.send() ====================
  async function send({
    provider = 'gemini',
    model = '',
    apiKey = '',
    query = '',
    systemPrompt = '',
    messages = [],
    candidateCards = [],
    maxCards = 10,
    temperature,
    responseMimeType,
    localEndpoint,
    kind = 'ai'
  } = {}) {
    const cfg = loadConfig();
    const effEndpoint = localEndpoint || cfg.localEndpoint;
    const effModel = provider === 'local' ? (model || cfg.localModel) : model;

    // 1. canEgress
    if (!canEgress(kind, { provider, endpoint: effEndpoint })) {
      const reason = getEgressBlockReason(kind, { provider, endpoint: effEndpoint });
      logEgress({ kind, provider, model: effModel, cardIds: [], charCount: 0, redactedCount: 0, status: 'blocked' });
      throw new Error(`🛡️ ${reason || '보안 정책에 의해 AI 전송이 차단되었습니다.'}`);
    }

    // 2. filterCards
    const filtered = filterCards(candidateCards, { provider });

    // 기본(strictMode: false): 전송 전 확인창·미확인 본문 차단·자동 가명·카드 수 제한 없이 즉시 전송
    if (!cfg.strictMode) {
      const cardsBlock = filtered.length > 0
        ? `\n\n=== [참조 카드 (${filtered.length}장)] ===\n` + filtered.map((c, i) => `(${i + 1}) ${c.contentForAi}`).join('\n\n')
        : '';
      const finalSys = String(systemPrompt || '') + cardsBlock;
      const totalChars = finalSys.length + (messages || []).reduce((s, m) => s + String(m.content || '').length, 0);

      const answer = await dispatchProviderCall({
        provider,
        model: effModel,
        apiKey,
        systemPrompt: finalSys,
        messages,
        temperature,
        responseMimeType,
        localEndpoint: effEndpoint
      });

      logEgress({
        kind,
        provider,
        model: effModel,
        cardIds: filtered.map((c) => c.id),
        charCount: totalChars,
        redactedCount: 0,
        status: 'sent'
      });
      return answer;
    }

    // 3. pickRelevant (엄격 보안 모드 시 최대 5~10장만)
    const lastUserMsg = query || ([...messages].reverse().find((m) => m && m.role === 'user')?.content || '');
    const relevant = pickRelevant(lastUserMsg, filtered, maxCards);

    // 4. redact (질문 + 시스템 프롬프트 + 관련 카드 모두 동일 컨텍스트로 가명 처리)
    const rCtx = createRedactionContext();
    const redactedSys = redact(systemPrompt, rCtx).text;
    const redactedMessages = (messages || []).map((m) => ({
      role: m.role,
      content: redact(m.content, rCtx).text
    }));
    const redactedCards = relevant.map((item) => {
      const rText = redact(item.contentForAi, rCtx).text;
      return {
        ...item,
        redactedContent: rText,
        charCount: rText.length
      };
    });

    const promptChars = redactedSys.length + redactedMessages.reduce((s, m) => s + m.content.length, 0);

    // 5. previewAndConfirm (사용자 승인 필수)
    const confirmRes = await previewAndConfirm({
      provider,
      model: effModel,
      cards: redactedCards,
      promptChars,
      redactedCount: rCtx.reverse.size,
      redactionMap: rCtx.reverse
    });

    if (!confirmRes.approved) {
      logEgress({
        kind,
        provider,
        model: effModel,
        cardIds: [],
        charCount: 0,
        redactedCount: rCtx.reverse.size,
        status: 'cancelled'
      });
      throw new Error('사용자가 AI 전송을 취소했습니다.');
    }

    const chosenCards = confirmRes.selectedCards || [];
    const cardsBlock = chosenCards.length > 0
      ? `\n\n=== [승인된 관련 카드 (${chosenCards.length}장)] ===\n` + chosenCards.map((c, i) => `(${i + 1}) ${c.redactedContent}`).join('\n\n')
      : '';
    const finalSystemPrompt = redactedSys + cardsBlock;
    const totalChars = finalSystemPrompt.length + redactedMessages.reduce((s, m) => s + m.content.length, 0);

    // 6. 실제 API 호출
    const rawAnswer = await dispatchProviderCall({
      provider,
      model: effModel,
      apiKey,
      systemPrompt: finalSystemPrompt,
      messages: redactedMessages,
      temperature,
      responseMimeType,
      localEndpoint: effEndpoint
    });

    // 7. restore (가명 → 원래 이름 복원)
    const restoredAnswer = restore(rawAnswer, rCtx);

    // 8. logEgress (본문 없이 메타데이터만 저장)
    logEgress({
      kind,
      provider,
      model: effModel,
      cardIds: chosenCards.map((c) => c.id),
      charCount: totalChars,
      redactedCount: rCtx.reverse.size,
      status: 'sent'
    });

    return restoredAnswer;
  }

  // ==================== Security Settings & Egress Log Modal ====================
  function openSettingsModal({ onClose } = {}) {
    let modal = document.getElementById('sb-ai-guard-settings-modal');
    if (!modal) {
      modal = document.createElement('div');
      modal.id = 'sb-ai-guard-settings-modal';
      modal.className = 'modal-overlay aig-overlay';
      document.body.appendChild(modal);
    }
    modal.style.zIndex = '30050';
    // Ensure modal sits at top of document.body stacking order
    if (modal.parentNode === document.body) document.body.appendChild(modal);

    const render = () => {
      const cfg = loadConfig();
      const logs = getEgressLogs();
      const cloudProviders = ['gemini', 'openai', 'anthropic', 'grok'];

      modal.innerHTML = `
        <div class="aig-shell aig-shell-lg">
          <header class="aig-head">
            <div class="aig-head-left">
              <span class="aig-shield">🛡️</span>
              <div>
                <div class="aig-title">AI 보안 게이트웨이 · 제공자 등급 · 전송 기록</div>
                <div class="aig-sub">모든 AI·Drive·캘린더 전송을 한 곳에서 통제하고 본문 없이 기록합니다.</div>
              </div>
            </div>
            <button type="button" class="aig-close" id="aigs-close">✕</button>
          </header>

          <div class="aig-body">
            <section class="aigs-sec">
              <h4>1. 외부 전송 통제 (canEgress)</h4>
              <label class="aigs-toggle-row">
                <input type="checkbox" id="aigs-strict-mode"${cfg.strictMode ? ' checked' : ''}>
                <div>
                  <strong>🛡️ 엄격 보안 모드 (기본 OFF · 자유 전송)</strong>
                  <div class="aigs-hint">켜면 매 전송 전 확인창 표시, 🔴 미확인 제공자 본문 차단(제목만), 자동 가명 치환, 관련 카드 최대 10장 제한이 활성화됩니다. 끄면 제한 없이 즉시 전송됩니다.</div>
                </div>
              </label>
              <label class="aigs-toggle-row">
                <input type="checkbox" id="aigs-local-only"${cfg.localOnlyMode ? ' checked' : ''}>
                <div>
                  <strong>🔒 로컬 전용 모드</strong>
                  <div class="aigs-hint">켜면 클라우드 AI · Google Drive · Google 캘린더 외부 전송을 모두 즉시 차단합니다. (127.0.0.1 로컬 LLM만 허용)</div>
                </div>
              </label>
              <label class="aigs-toggle-row">
                <input type="checkbox" id="aigs-egress-on"${cfg.egressEnabled ? ' checked' : ''}>
                <div>
                  <strong>🤖 AI 전송 허용 스위치</strong>
                  <div class="aigs-hint">끄면 AI비서·채팅·핵심요약 호출이 즉시 차단됩니다.</div>
                </div>
              </label>
            </section>

            <section class="aigs-sec">
              <h4>2. 제공자 등급표 & 로컬 LLM (127.0.0.1 전용)</h4>
              <div class="aigs-tier-grid">
                <div class="aigs-prov-row is-local">
                  <span class="aig-tier-badge is-local">🟢 로컬</span>
                  <strong>로컬 LLM (Ollama / LM Studio)</strong>
                  <span class="aigs-hint">open/title-only 모두 허용 · 127.0.0.1만 허용</span>
                </div>
                <div class="aigs-local-inputs">
                  <input type="text" id="aigs-local-url" class="edit-input input-sm" value="${esc(cfg.localEndpoint)}" placeholder="http://127.0.0.1:11434/v1/chat/completions">
                  <input type="text" id="aigs-local-model" class="edit-input input-sm" style="max-width:170px;" value="${esc(cfg.localModel)}" placeholder="모델명 (예: llama3.1)">
                </div>
                ${cloudProviders.map((pid) => {
                  const t = cfg.providerTiers[pid] || 'unverified';
                  return `
                    <div class="aigs-prov-row">
                      <span class="aig-tier-badge is-${t}">${TIER_META[t].short}</span>
                      <strong>${esc(PROVIDER_LABELS[pid])}</strong>
                      <select class="sb-select-sm" data-aigs-tier="${pid}">
                        <option value="unverified"${t === 'unverified' ? ' selected' : ''}>🔴 미확인 (open 카드 제목만 전송)</option>
                        <option value="verified"${t === 'verified' ? ' selected' : ''}>🟡 학습 제외 확인됨 (open 전문 허용)</option>
                      </select>
                    </div>
                  `;
                }).join('')}
              </div>
            </section>

            <section class="aigs-sec">
              <h4>3. 추가 가명 처리 목록 (쉼표로 구분)</h4>
              <div class="aigs-redact-inputs">
                <label>
                  <span>사람 이름 → [사람N]</span>
                  <input type="text" id="aigs-persons" class="edit-input input-sm" value="${esc((cfg.customPersonNames || []).join(', '))}" placeholder="예: 홍길동, 김철수">
                </label>
                <label>
                  <span>기관·회사명 → [기관N]</span>
                  <input type="text" id="aigs-orgs" class="edit-input input-sm" value="${esc((cfg.customOrgNames || []).join(', '))}" placeholder="예: 삼성전자, 경상국립대">
                </label>
              </div>
            </section>

            <section class="aigs-sec">
              <div class="aigs-log-head">
                <h4>4. 전송 기록 (${logs.length}건 · 본문 미저장)</h4>
                <button type="button" class="aig-mini-btn" id="aigs-clear-logs">기록 비우기</button>
              </div>
              <div class="aigs-log-list">
                ${logs.length === 0 ? `<div class="aig-empty">아직 전송 기록이 없습니다.</div>` : logs.slice(0, 40).map((lg) => `
                  <div class="aigs-log-row is-${esc(lg.status || 'sent')}">
                    <span class="aigs-log-ts">${esc(String(lg.ts || '').replace('T', ' ').slice(0, 19))}</span>
                    <span class="aig-tier-badge is-${esc(lg.tier || 'unverified')}">${esc((TIER_META[lg.tier] || TIER_META.unverified).emoji)} ${esc(lg.provider || lg.kind)}</span>
                    <span class="aigs-log-meta">${esc(lg.model || '')} · 카드 ${lg.cardCount || 0}장 (${(lg.charCount || 0).toLocaleString()}자) · 가명 ${lg.redactedCount || 0}건</span>
                    <span class="aigs-log-st">${lg.status === 'sent' ? '전송' : (lg.status === 'blocked' ? '차단' : '취소')}</span>
                  </div>
                `).join('')}
              </div>
            </section>
          </div>

          <footer class="aig-foot">
            <button type="button" class="aig-btn-ok" id="aigs-save">💾 저장 후 닫기</button>
          </footer>
        </div>
      `;

      modal.style.display = 'flex';

      const saveAndClose = () => {
        const localUrl = String(modal.querySelector('#aigs-local-url')?.value || '').trim();
        if (localUrl && !isLoopbackUrl(localUrl)) {
          alert('로컬 LLM 주소는 보안을 위해 127.0.0.1 또는 localhost만 입력할 수 있습니다.');
          return;
        }
        const nextTiers = { local: 'local' };
        modal.querySelectorAll('[data-aigs-tier]').forEach((sel) => {
          nextTiers[sel.dataset.aigsTier] = sel.value === 'verified' ? 'verified' : 'unverified';
        });
        const splitCsv = (s) => String(s || '').split(',').map((x) => x.trim()).filter(Boolean);
        saveConfig({
          strictMode: Boolean(modal.querySelector('#aigs-strict-mode')?.checked),
          localOnlyMode: Boolean(modal.querySelector('#aigs-local-only')?.checked),
          egressEnabled: Boolean(modal.querySelector('#aigs-egress-on')?.checked),
          providerTiers: nextTiers,
          localEndpoint: localUrl || DEFAULT_CFG.localEndpoint,
          localModel: String(modal.querySelector('#aigs-local-model')?.value || '').trim() || DEFAULT_CFG.localModel,
          customPersonNames: splitCsv(modal.querySelector('#aigs-persons')?.value),
          customOrgNames: splitCsv(modal.querySelector('#aigs-orgs')?.value)
        });
        modal.style.display = 'none';
        if (typeof onClose === 'function') onClose();
      };

      const closeOnly = () => {
        modal.style.display = 'none';
        if (typeof onClose === 'function') onClose();
      };
      modal.onclick = (e) => { if (e.target === modal) closeOnly(); };
      modal.querySelector('#aigs-close')?.addEventListener('click', closeOnly);
      modal.querySelector('#aigs-save')?.addEventListener('click', saveAndClose);
      modal.querySelector('#aigs-clear-logs')?.addEventListener('click', () => {
        clearEgressLogs();
        render();
      });
    };

    render();
  }

  global.AIGuard = {
    TIER_META,
    CARD_TIER_POLICY,
    PROVIDER_LABELS,
    loadConfig,
    saveConfig,
    isLoopbackUrl,
    getProviderTier,
    getProviderBadge,
    canEgress,
    getEgressBlockReason,
    resolveCardVisibility,
    filterCards,
    pickRelevant,
    redact,
    restore,
    previewAndConfirm,
    logEgress,
    getEgressLogs,
    clearEgressLogs,
    send,
    openSettingsModal
  };
})(window);
