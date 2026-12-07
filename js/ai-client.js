(function (global) {
  'use strict';

  const PROVIDERS = {
    gemini: {
      id: 'gemini',
      label: 'Gemini',
      displayName: '✨ Gemini (Google)',
      models: [
        { id: 'gemini-3.5-flash-lite', label: 'Gemini 3.5 Flash-Lite (기본)' },
        { id: 'gemini-3.6-flash', label: 'Gemini 3.6 Flash' },
        { id: 'gemini-3.1-flash-lite', label: 'Gemini 3.1 Flash-Lite' },
        { id: 'gemini-4-hydrogen', label: 'Gemini Hydrogen (고성능)' },
        { id: 'gemini-4-neon', label: 'Gemini Neon' }
      ]
    },
    openai: {
      id: 'openai',
      label: 'OpenAI',
      displayName: '🟢 OpenAI (GPT)',
      models: [
        { id: 'gpt-4o', label: 'GPT-4o' },
        { id: 'gpt-4o-mini', label: 'GPT-4o Mini (빠름)' },
        { id: 'o3-mini', label: 'o3-mini (추론)' }
      ]
    },
    anthropic: {
      id: 'anthropic',
      label: 'Claude',
      displayName: '🟠 Claude (Anthropic)',
      models: [
        { id: 'claude-sonnet-4-20250514', label: 'Claude Sonnet 4' },
        { id: 'claude-3-7-sonnet-latest', label: 'Claude 3.7 Sonnet' },
        { id: 'claude-3-5-haiku-latest', label: 'Claude 3.5 Haiku (빠름)' }
      ]
    },
    grok: {
      id: 'grok',
      label: 'Grok',
      displayName: '⚡ Grok (xAI)',
      models: [
        { id: 'grok-3', label: 'Grok 3' },
        { id: 'grok-3-mini', label: 'Grok 3 Mini (빠름)' },
        { id: 'grok-2-latest', label: 'Grok 2 Latest' }
      ]
    },
    local: {
      id: 'local',
      label: '로컬 LLM',
      displayName: '🟢 로컬 LLM (127.0.0.1 · Ollama / LM Studio)',
      models: [
        { id: 'llama3.1', label: 'Llama 3.1 (Ollama)' },
        { id: 'qwen2.5', label: 'Qwen 2.5 (Ollama)' },
        { id: 'gemma3', label: 'Gemma 3 (Ollama)' },
        { id: 'local-model', label: 'LM Studio 기본 모델' }
      ]
    }
  };

  function buildSystemPrompt(contextDocs) {
    let base =
      '당신은 사용자의 개인 지식 관리 시스템(Second Brain OS)에 통합된 AI 어시스턴트입니다. ' +
      '명확하고 구조화된 한국어 마크다운으로 답변하세요.';

    const colorNames = {
      yellow: '노란 형광펜',
      green: '민트 형광펜',
      pink: '핑크 형광펜',
      blue: '블루 형광펜'
    };

    const docsWithMarkers = (contextDocs || []).filter((d) => Array.isArray(d.aiMarkers) && d.aiMarkers.length > 0);
    if (docsWithMarkers.length > 0) {
      base +=
        '\n\n[중요 지침 — AI 형광펜 마커]\n' +
        '사용자가 HTML/문서 뷰어에서 중요하거나 질문하고 싶은 구간에 형광펜 마커를 표시해 두었습니다. ' +
        '사용자가 "거기 마커 쳐놓은 거", "형광펜 표시한 부분", "마커 1번", "표시해 둔 곳 어떻게 생각해?" 등 마커를 언급하면 ' +
        '아래 [⭐ AI 마커 목록]을 최우선으로 참고하여 해당 부분을 중점적으로 분석·피드백하세요.\n';

      docsWithMarkers.forEach((doc) => {
        base += `\n=== [⭐ AI 마커 — 문서: ${doc.name}] ===\n`;
        doc.aiMarkers.forEach((m, idx) => {
          const num = m.number || (idx + 1);
          const colorLabel = colorNames[m.color] || m.color || '형광펜';
          base += `• [마커 #${num} / ${colorLabel}]\n`;
          base += `  - 표시한 원문: "${m.text}"\n`;
          if (m.note) base += `  - 사용자 메모: ${m.note}\n`;
          if (m.context && m.context !== m.text) base += `  - 주변 문맥: ${m.context}\n`;
        });
      });
    }

    if (contextDocs && contextDocs.length > 0) {
      base += '\n\n아래는 사용자가 현재 세컨드 브레인에서 첨부한 문서/메모 전체 컨텍스트입니다:\n';
      contextDocs.forEach((doc, idx) => {
        const rawSummary = String(doc.summary || '');
        // HTML 문서가 매우 길면 토큰 절약을 위해 적당히 잘라서 전달 (마커 원문은 위에서 이미 전문 제공됨)
        const trimmedSummary = rawSummary.length > 16000
          ? rawSummary.slice(0, 16000) + '\n... (이하 생략됨)'
          : rawSummary;
        base +=
          `\n--- [메모 ${idx + 1}] ---\n` +
          `제목: ${doc.name}\n` +
          (doc.tag ? `태그: ${doc.tag}\n` : '') +
          (doc.link ? `링크: ${doc.link}\n` : '') +
          `내용:\n${trimmedSummary || '(내용 없음)'}\n`;
      });
    }
    return base;
  }

  // 연속된 같은 role 메시지를 병합해 Anthropic / Gemini 규격에 맞게 정규화
  function normalizeConversation(messages) {
    const cleaned = [];
    for (const m of messages) {
      if (!m || !m.content) continue;
      if (m.role !== 'user' && m.role !== 'assistant') continue;
      const last = cleaned[cleaned.length - 1];
      if (last && last.role === m.role) {
        last.content += '\n\n' + m.content;
      } else {
        cleaned.push({ role: m.role, content: m.content });
      }
    }
    // 첫 메시지가 assistant라면 제거 (Anthropic/Gemini 요구사항)
    while (cleaned.length > 0 && cleaned[0].role !== 'user') {
      cleaned.shift();
    }
    return cleaned;
  }

  async function callOpenAICompatible(endpoint, apiKey, model, systemPrompt, messages) {
    const res = await fetch(endpoint, {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        Authorization: `Bearer ${apiKey}`
      },
      body: JSON.stringify({
        model,
        messages: [
          { role: 'system', content: systemPrompt },
          ...messages.map((m) => ({ role: m.role, content: m.content }))
        ]
      })
    });

    const data = await res.json().catch(() => ({}));
    if (!res.ok) {
      throw new Error(data?.error?.message || `HTTP ${res.status} 오류가 발생했습니다.`);
    }
    const text = data?.choices?.[0]?.message?.content;
    if (!text) throw new Error('응답 본문이 비어 있습니다.');
    return text;
  }

  async function callGemini(apiKey, model, systemPrompt, messages) {
    const rawModel = String(model || '').trim();
    const cleanModel = rawModel.replace(/^models\//i, '') || PROVIDERS.gemini.models[0].id;
    if (!/^[a-zA-Z0-9._-]+$/.test(cleanModel)) {
      throw new Error(
        `잘못된 Gemini 모델명입니다: "${rawModel}". ⚙️ API 설정의 [커스텀 모델명] 칸을 비우거나 영문 모델 ID(예: gemini-3.5-flash-lite)를 입력해 주세요.`
      );
    }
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
        contents
      })
    });

    const data = await res.json().catch(() => ({}));
    if (!res.ok) {
      throw new Error(`[모델: ${cleanModel}] ${data?.error?.message || `Gemini HTTP ${res.status} 오류`}`);
    }
    const parts = data?.candidates?.[0]?.content?.parts || [];
    const text = parts.map((p) => p.text || '').join('');
    if (!text) throw new Error('Gemini 응답이 비어 있습니다. (안전 필터 또는 모델명 확인 필요)');
    return text;
  }

  async function callAnthropic(apiKey, model, systemPrompt, messages) {
    const res = await fetch('https://api.anthropic.com/v1/messages', {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        'x-api-key': apiKey,
        'anthropic-version': '2023-06-01',
        'anthropic-dangerous-direct-browser-access': 'true'
      },
      body: JSON.stringify({
        model,
        max_tokens: 4096,
        system: systemPrompt,
        messages: messages.map((m) => ({ role: m.role, content: m.content }))
      })
    });

    const data = await res.json().catch(() => ({}));
    if (!res.ok) {
      throw new Error(data?.error?.message || `Anthropic HTTP ${res.status} 오류`);
    }
    const text = (data?.content || [])
      .filter((b) => b.type === 'text')
      .map((b) => b.text)
      .join('');
    if (!text) throw new Error('Claude 응답이 비어 있습니다.');
    return text;
  }

  async function sendChat({ provider, model, apiKey, messages, contextDocs }) {
    const isLocal = String(provider || '').toLowerCase() === 'local';
    if (!isLocal && (!apiKey || !apiKey.trim())) {
      throw new Error(`${PROVIDERS[provider]?.label || provider} API 키가 설정되지 않았습니다. 우측 상단 [⚙️ API 설정]에서 키를 입력해 주세요.`);
    }

    const normalized = normalizeConversation(messages);
    if (normalized.length === 0) {
      throw new Error('전송할 메시지가 없습니다.');
    }

    const trimmedKey = String(apiKey || '').trim();

    // 모든 AI 호출을 단일 보안 게이트웨이(js/ai-guard.js)로 경유
    if (global.AIGuard && typeof global.AIGuard.send === 'function') {
      const baseSysPrompt = buildSystemPrompt([]); // 문서는 AIGuard filterCards -> pickRelevant -> redact -> previewAndConfirm 경유
      const lastQ = [...normalized].reverse().find((m) => m.role === 'user')?.content || '';
      return global.AIGuard.send({
        provider,
        model,
        apiKey: trimmedKey,
        query: lastQ,
        systemPrompt: baseSysPrompt,
        messages: normalized,
        candidateCards: Array.isArray(contextDocs) ? contextDocs : [],
        maxCards: 10,
        kind: 'ai'
      });
    }

    const systemPrompt = buildSystemPrompt(contextDocs);
    switch (provider) {
      case 'gemini':
        return callGemini(trimmedKey, model, systemPrompt, normalized);
      case 'openai':
        return callOpenAICompatible('https://api.openai.com/v1/chat/completions', trimmedKey, model, systemPrompt, normalized);
      case 'anthropic':
        return callAnthropic(trimmedKey, model, systemPrompt, normalized);
      case 'grok':
        return callOpenAICompatible('https://api.x.ai/v1/chat/completions', trimmedKey, model, systemPrompt, normalized);
      default:
        throw new Error(`지원하지 않는 AI 제공자입니다: ${provider}`);
    }
  }

  function extractSmartOfflineSummary(title, rawContent) {
    const cleaned = String(rawContent || '')
      .replace(/:::core[ \t]*\n[\s\S]*?\n?:::/gi, '')
      .replace(/```[\s\S]*?```/g, '')
      .replace(/!\[[^\]]*\]\([^)]+\)(?:\{[^}]*\})?/g, '')
      .replace(/:::[\s\S]*?:::/g, '')
      .replace(/\[([^\]]+)\]\([^)]+\)/g, '$1')
      .replace(/@@?@?\[([^\]]+)\]/g, '$1')
      .replace(/\r/g, '');

    const lines = cleaned.split('\n').map((l) => l.trim()).filter(Boolean);
    const headings = [];
    const bullets = [];
    const bodyLines = [];
    lines.forEach((line) => {
      if (/^#{1,4}\s+/.test(line)) {
        const h = line.replace(/^#{1,4}\s+/, '').replace(/[*`~]/g, '').trim();
        if (h && h !== title) headings.push(h);
      } else if (/^[-*+]\s+/.test(line) || /^\d+\.\s+/.test(line)) {
        const b = line.replace(/^([-*+]|\d+\.)\s+/, '').replace(/[*`~>]/g, '').trim();
        if (b.length >= 6) bullets.push(b);
      } else if (!/^\|/.test(line) && !/^---+$/.test(line)) {
        const t = line.replace(/[*`~>]/g, '').trim();
        if (t.length >= 8) bodyLines.push(t);
      }
    });

    const parts = [];
    if (bodyLines.length > 0) parts.push(bodyLines[0]);
    if (bullets.length > 0) parts.push(bullets.slice(0, 2).join(' · '));
    else if (headings.length > 0) parts.push(`주요 항목: ${headings.slice(0, 4).join(', ')}`);
    if (parts.length === 0 && bodyLines.length > 1) parts.push(bodyLines.slice(0, 2).join(' '));
    const joined = parts.join(' / ').replace(/\s+/g, ' ').trim();
    if (!joined) return title ? `${title} 문서의 핵심 내용을 정리해 주세요.` : '요약할 본문 내용이 아직 없습니다.';
    return joined.length > 220 ? `${joined.slice(0, 217)}...` : joined;
  }

  function findActiveApiConfig() {
    const settings = global.BrainStore?.state?.settings;
    const guardCfg = global.AIGuard?.loadConfig?.();
    if (settings?.lastProvider === 'local') {
      return { provider: 'local', model: guardCfg?.localModel || 'llama3.1', apiKey: '' };
    }
    if (!settings || !settings.keys) return null;
    const order = [settings.lastProvider, 'gemini', 'openai', 'anthropic', 'grok']
      .filter((p, idx, arr) => p && PROVIDERS[p] && arr.indexOf(p) === idx);
    for (const provider of order) {
      const apiKey = String(settings.keys[provider] || '').trim();
      if (apiKey) {
        const customModel = String(settings.customModels?.[provider] || '').trim();
        const isLast = provider === settings.lastProvider && String(settings.lastModel || '').trim();
        const model = customModel || (isLast ? String(settings.lastModel).trim() : PROVIDERS[provider].models[0].id);
        return { provider, model, apiKey };
      }
    }
    return null;
  }

  async function requestCoreSummary({ title = '', content = '', doc = null } = {}) {
    const cleanTitle = String(title || doc?.name || '').replace(/\.md$/i, '').trim();
    const rawBody = String(content || doc?.summary || '');
    const strippedForPrompt = rawBody
      .replace(/:::core[ \t]*\n[\s\S]*?\n?:::/gi, '')
      .replace(/data:image\/[^)\s]+/gi, '[이미지]')
      .trim();

    const prompt =
      `다음 문서의 핵심 내용을 1~3문장의 간결하고 명확한 한국어 핵심 요약으로 정리해 주세요. ` +
      `불필요한 인사말·서론·마크다운 제목 없이 핵심 요약 본문만 출력하세요.\n\n` +
      `[문서 제목] ${cleanTitle || '제목 없음'}` +
      (doc ? '' : `\n[문서 본문]\n${strippedForPrompt.slice(0, 8000) || '(본문 없음)'}`);

    const cfg = findActiveApiConfig();
    if (cfg && (cfg.provider === 'local' || typeof navigator === 'undefined' || navigator.onLine !== false)) {
      try {
        const summary = global.AIGuard?.send
          ? await global.AIGuard.send({
              provider: cfg.provider,
              model: cfg.model,
              apiKey: cfg.apiKey,
              query: cleanTitle || '핵심 요약',
              systemPrompt: '당신은 문서 핵심 요약 전용 어시스턴트입니다. 한국어 1~3문장으로 간결하게 요약하세요.',
              messages: [{ role: 'user', content: prompt }],
              candidateCards: doc ? [doc] : [],
              maxCards: 1,
              kind: 'ai'
            })
          : await sendChat({
              provider: cfg.provider,
              model: cfg.model,
              apiKey: cfg.apiKey,
              messages: [{ role: 'user', content: prompt }],
              contextDocs: doc ? [doc] : []
            });
        const cleanSummary = String(summary || '').replace(/^["'“”\s]+|["'“”\s]+$/g, '').trim();
        if (cleanSummary) {
          return { mode: 'llm', provider: cfg.provider, summary: cleanSummary, prompt, copied: false };
        }
      } catch (err) {
        const extracted = extractSmartOfflineSummary(cleanTitle, rawBody);
        let copied = false;
        try {
          if (navigator.clipboard?.writeText) {
            await navigator.clipboard.writeText(prompt);
            copied = true;
          }
        } catch (_) {}
        return { mode: 'offline', summary: extracted, prompt, copied, error: err?.message || String(err) };
      }
    }

    const extracted = extractSmartOfflineSummary(cleanTitle, rawBody);
    let copied = false;
    try {
      if (navigator.clipboard?.writeText) {
        await navigator.clipboard.writeText(prompt);
        copied = true;
      }
    } catch (_) {}
    return { mode: 'offline', summary: extracted, prompt, copied };
  }

  global.BrainAI = {
    PROVIDERS,
    sendChat,
    requestCoreSummary,
    extractSmartOfflineSummary
  };
})(window);
