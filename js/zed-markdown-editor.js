(function (global) {
  'use strict';

  function esc(s) {
    return String(s ?? '')
      .replace(/&/g, '&amp;')
      .replace(/</g, '&lt;')
      .replace(/>/g, '&gt;')
      .replace(/"/g, '&quot;');
  }

  const PI_COLORS = [
    { id: 'yellow', hl: 'rgba(253, 224, 71, 0.36)', strong: '#eab308', bg: '#fef9c3', border: '#eab308', text: '#713f12' },
    { id: 'green',  hl: 'rgba(134, 239, 172, 0.34)', strong: '#16a34a', bg: '#dcfce7', border: '#22c55e', text: '#14532d' },
    { id: 'blue',   hl: 'rgba(147, 197, 253, 0.34)', strong: '#2563eb', bg: '#dbeafe', border: '#3b82f6', text: '#1e3a8a' },
    { id: 'pink',   hl: 'rgba(249, 168, 212, 0.34)', strong: '#db2777', bg: '#fce7f3', border: '#ec4899', text: '#831843' },
    { id: 'orange', hl: 'rgba(253, 186, 116, 0.36)', strong: '#ea580c', bg: '#ffedd5', border: '#f97316', text: '#7c2d12' }
  ];
  const getPiCol = (id) => PI_COLORS.find((c) => c.id === id) || PI_COLORS[0];

  // ---- Smart Paste Helpers (Excel Table + HWP Noise Cleanup) ----
  function processExcelToMarkdown(htmlData, textData) {
    if (htmlData && /<table[\s>]/i.test(htmlData)) {
      try {
        const doc = new DOMParser().parseFromString(htmlData, 'text/html');
        const trs = Array.from(doc.querySelectorAll('table tr'));
        const matrix = trs
          .map((tr) => Array.from(tr.querySelectorAll('th, td')).map((td) => String(td.textContent || '').replace(/[\u200B\u00A0\uFEFF]/g, ' ').replace(/\s+/g, ' ').trim()))
          .filter((row) => row.some((c) => c !== ''));
        if (matrix.length > 0) {
          const cols = Math.max(...matrix.map((r) => r.length));
          const norm = matrix.map((r) => Array.from({ length: cols }, (_, i) => (r[i] || '').replace(/\|/g, '\\|')));
          return [`| ${norm[0].join(' | ')} |`, `| ${norm[0].map(() => '---').join(' | ')} |`, ...norm.slice(1).map((r) => `| ${r.join(' | ')} |`)].join('\n');
        }
      } catch (_) {}
    }
    const lines = String(textData || '').replace(/\r\n/g, '\n').trim().split('\n').filter((l) => l.trim());
    if (lines.length >= 1 && lines.some((l) => l.includes('\t'))) {
      const matrix = lines.map((l) => l.split('\t').map((c) => c.replace(/[\u200B\u00A0\uFEFF]/g, ' ').trim().replace(/\|/g, '\\|')));
      const cols = Math.max(...matrix.map((r) => r.length));
      const norm = matrix.map((r) => Array.from({ length: cols }, (_, i) => r[i] || ''));
      return [`| ${norm[0].join(' | ')} |`, `| ${norm[0].map(() => '---').join(' | ')} |`, ...norm.slice(1).map((r) => `| ${r.join(' | ')} |`)].join('\n');
    }
    return null;
  }

  function processHWPTextCleanup(raw) {
    return String(raw || '')
      .replace(/\r\n/g, '\n')
      .replace(/[\u200B\u200C\u200D\uFEFF]/g, '')
      .replace(/\u00A0/g, ' ')
      .replace(/^\s*[-–—]\s*\d+\s*[-–—]\s*$/gm, '')
      .replace(/^\s*(페이지|Page)\s*\d+\s*(\/\s*\d+)?\s*$/gim, '')
      .replace(/^\s*\d+\s*\/\s*\d+\s*$/gm, '')
      .replace(/[ \t]+$/gm, '')
      .replace(/\n{3,}/g, '\n\n')
      .replace(/℃/g, '°C').replace(/℉/g, '°F').replace(/㎛/g, 'μm').replace(/㎡/g, 'm²').replace(/㎥/g, 'm³')
      .trim();
  }

  function extractYoutubeId(url) {
    const s = String(url || '').trim();
    const m = s.match(/(?:youtube\.com\/(?:watch\?v=|embed\/|shorts\/)|youtu\.be\/)([A-Za-z0-9_-]{11})/);
    return m ? m[1] : '';
  }

  function buildYoutubeCardHtml(url, title = '') {
    const vid = extractYoutubeId(url);
    if (!vid) return `<a class="zed-url-link" href="${esc(url)}" target="_blank" rel="noopener noreferrer">${esc(title || url)}</a>`;
    const thumb = `https://img.youtube.com/vi/${vid}/hqdefault.jpg`;
    return `<div class="zed-yt-card" contenteditable="false" data-yt-url="${esc(url)}" data-yt-id="${esc(vid)}" data-yt-title="${esc(title || '')}">
      <div class="zed-yt-head">
        <span class="zed-yt-badge">▶ YouTube</span>
        <span class="zed-yt-title">${esc(title || url)}</span>
        <div class="zed-yt-acts">
          <button type="button" class="zed-mini-btn is-primary" data-yt-play="${esc(vid)}">▶ 바로 재생</button>
          <a class="zed-mini-btn" href="${esc(url)}" target="_blank" rel="noopener noreferrer">↗ 새 탭</a>
        </div>
      </div>
      <div class="zed-yt-stage" data-yt-stage="${esc(vid)}">
        <div class="zed-yt-thumb-wrap" data-yt-play="${esc(vid)}">
          <img src="${esc(thumb)}" alt="YouTube Thumbnail" class="zed-yt-thumb" onerror="this.style.display='none'">
          <div class="zed-yt-play-circle">▶</div>
        </div>
      </div>
    </div>`;
  }

  // ---- Render Markdown + LaTeX + Figures + Albums + Core Box + Tables + YouTube/URL + @Wiki/@@Card/@@@Xref ----
  function renderZedMarkdown(md) {
    const MD = global.BrainMarkdown;
    let src = String(md || '').replace(/\r\n/g, '\n');

    // Protect math blocks $$...$$ and inline $...$
    const mathTokens = [];
    src = src.replace(/\$\$([\s\S]+?)\$\$/g, (_, expr) => {
      const idx = mathTokens.length;
      const cleanExpr = expr.trim();
      const html = MD ? MD.renderLatexToHtml(cleanExpr, true) : esc(cleanExpr);
      mathTokens.push(`<div class="zed-math-block" contenteditable="false" data-raw-tex="${esc(cleanExpr)}">${html}</div>`);
      return `@@ZMATH${idx}@@`;
    });
    src = src.replace(/(?<!\\)\$([^\n$]+?)(?<!\\)\$/g, (_, expr) => {
      const idx = mathTokens.length;
      const cleanExpr = expr.trim();
      const html = MD ? MD.renderLatexToHtml(cleanExpr, false) : esc(cleanExpr);
      mathTokens.push(`<span class="zed-math-inline" contenteditable="false" data-raw-tex="${esc(cleanExpr)}">${html}</span>`);
      return `@@ZMATH${idx}@@`;
    });

    // Protect fenced code blocks
    const codeTokens = [];
    src = src.replace(/```(\w*)\n([\s\S]*?)```/g, (_, lang, code) => {
      const idx = codeTokens.length;
      codeTokens.push(`<pre class="zed-code-block"><code>${esc(code.replace(/\n$/, ''))}</code></pre>`);
      return `@@ZCODE${idx}@@`;
    });

    // Protect :::core ... ::: blocks (Wiki Core Summary box anywhere in MD!)
    const specialBlocks = [];
    src = src.replace(/:::core[ \t]*\n([\s\S]*?)\n?:::/gi, (_, body) => {
      const idx = specialBlocks.length;
      const inner = String(body || '').trim();
      specialBlocks.push(
        `<div class="zed-core-box" data-zed-core="1">` +
        `<div class="zed-core-box-head" contenteditable="false"><span class="zed-core-badge">핵심</span><span class="zed-core-hint">나무위키 참조 시 자동 활성화</span><button type="button" class="zed-core-ai-btn" data-zed-core-ai="1" contenteditable="false" title="AI에게 이 문서의 핵심 요약을 요청합니다 (오프라인 시 스마트 추출 + 프롬프트 복사)">✨ AI 요약 요청</button></div>` +
        `<div class="zed-core-body" contenteditable="true" data-placeholder="이 문서의 핵심 요약을 입력하세요...">${esc(inner).replace(/\n/g, '<br>')}</div>` +
        `</div>`
      );
      return `\n\n@@ZBLK${idx}@@\n\n`;
    });

    // Protect :::album[2x2|1x4|1x2|1x3] ... ::: photo grids
    let figCounter = 0;
    let tblCounter = 0;
    src = src.replace(/:::album\[([^\]]+)\][ \t]*\n([\s\S]*?)\n?:::/gi, (_, layoutRaw, body) => {
      const idx = specialBlocks.length;
      const layout = String(layoutRaw || '2x2').trim();
      const cols = layout === '1x4' ? 4 : (layout === '1x3' ? 3 : 2);
      const lines = String(body || '').split('\n').map((l) => l.trim()).filter(Boolean);
      const totalSlots = layout === '2x2' || layout === '1x4' ? 4 : (layout === '1x3' ? 3 : 2);
      const cellsHtml = [];
      for (let c = 0; c < totalSlots; c++) {
        const line = lines[c] || '';
        const imgM = line.match(/^!\[([^\]]*)\]\(([^)]+)\)(?:\{([^}]*)\})?$/);
        if (imgM) {
          figCounter++;
          const cap = imgM[1].replace(/^그림\s*\d+\.\s*/, '').trim();
          cellsHtml.push(
            `<figure class="zed-fig is-album-cell" contenteditable="false" data-fig-num="${figCounter}" data-fig-src="${esc(imgM[2])}" data-fig-cap="${esc(cap)}">` +
            `<div class="zed-fig-img-wrap"><img class="zed-md-img" src="${esc(imgM[2])}" alt="${esc(cap)}"></div>` +
            `<figcaption class="zed-fig-cap"><span class="zed-fig-num">그림 ${figCounter}.</span> <span class="zed-fig-name" contenteditable="true" data-placeholder="사진 이름...">${esc(cap)}</span></figcaption>` +
            `</figure>`
          );
        } else {
          cellsHtml.push(`<div class="zed-album-empty" contenteditable="false" data-album-slot="${c}"><span>🖼️ 클릭해 사진 추가</span></div>`);
        }
      }
      specialBlocks.push(
        `<div class="zed-photo-album" contenteditable="false" data-album-layout="${esc(layout)}" style="--album-cols:${cols};">` +
        `<div class="zed-album-head"><button type="button" class="zed-mini-btn is-del" data-album-del="1" title="앨범 삭제">✕</button></div>` +
        `<div class="zed-album-grid">${cellsHtml.join('')}</div>` +
        `</div>`
      );
      return `\n\n@@ZBLK${idx}@@\n\n`;
    });

    // Protect rich HTML tables (preserved when cells are merged/styled)
    src = src.replace(/<table\b[^>]*class="[^"]*zed-table[^"]*"[^>]*>[\s\S]*?<\/table>/gi, (rawTbl) => {
      tblCounter++;
      const idx = specialBlocks.length;
      const capM = rawTbl.match(/data-tbl-cap="([^"]*)"/i);
      const cap = capM ? capM[1] : '';
      specialBlocks.push(
        `<div class="zed-tbl-block" data-tbl-num="${tblCounter}" data-tbl-cap="${esc(cap)}">` +
        rawTbl +
        `<div class="zed-tbl-cap" contenteditable="false"><span class="zed-tbl-num">표 ${tblCounter}.</span> <span class="zed-tbl-name" contenteditable="true" data-placeholder="표 제목 입력...">${esc(cap)}</span><button type="button" class="zed-tbl-excel-btn" data-ztbl-excel="1" title="엑셀 시트로 표 편집">📊 엑셀 편집</button></div>` +
        `</div>`
      );
      return `\n\n@@ZBLK${idx}@@\n\n`;
    });

    // Extract footnote definitions ([^1]: text) & collect inline footnote refs ([^1] or [^주석내용])
    const fnDefs = new Map();
    const fnOrder = [];
    src = src.replace(/^\[\^([^\]]+)\]:\s*(.+)$/gm, (_, key, body) => {
      fnDefs.set(key.trim(), body.trim());
      return '';
    });

    const formatInline = (text) => {
      const inlineTokens = [];
      let s = String(text || '');
      // Inline footnotes: [^1] or [^주석/출처 내용]
      s = s.replace(/\[\^([^\]]+)\]/g, (_, rawKey) => {
        const k = rawKey.trim();
        let idx = fnOrder.findIndex((f) => f.key === k);
        if (idx === -1) {
          const fnText = fnDefs.has(k) ? fnDefs.get(k) : k;
          fnOrder.push({ key: k, text: fnText });
          idx = fnOrder.length - 1;
        }
        const num = idx + 1;
        const i = inlineTokens.length;
        inlineTokens.push(`<sup class="zed-fn-ref" contenteditable="false" data-fn-key="${esc(k)}" data-fn-text="${esc(fnOrder[idx].text)}" title="${esc(fnOrder[idx].text)}">[${num}]</sup>`);
        return `@@ZINL${i}@@`;
      });
      // Images ![caption](url){w=400 h=260}
      s = s.replace(/!\[([^\]]*)\]\(([^)]+)\)(?:\{([^}]*)\})?/g, (_, alt, url, attrStr) => {
        figCounter++;
        const i = inlineTokens.length;
        const cap = String(alt || '').replace(/^그림\s*\d+\.\s*/, '').trim();
        const wM = String(attrStr || '').match(/w=(\d+)/i);
        const hM = String(attrStr || '').match(/h=(\d+)/i);
        const styleParts = [];
        if (wM) styleParts.push(`width:${wM[1]}px`);
        if (hM) styleParts.push(`height:${hM[1]}px`);
        inlineTokens.push(
          `<figure class="zed-fig" contenteditable="false" data-fig-num="${figCounter}" data-fig-src="${esc(url)}" data-fig-cap="${esc(cap)}"${wM ? ` data-fig-w="${wM[1]}"` : ''}${hM ? ` data-fig-h="${hM[1]}"` : ''}>` +
          `<div class="zed-fig-img-wrap" style="${styleParts.join(';')}">` +
          `<img class="zed-md-img" src="${esc(url)}" alt="${esc(cap)}">` +
          `<span class="zed-fig-rz is-e" data-fig-rz="e" title="좌우 크기 조절"></span>` +
          `<span class="zed-fig-rz is-s" data-fig-rz="s" title="상하 크기 조절"></span>` +
          `<span class="zed-fig-rz is-se" data-fig-rz="se" title="대각선 크기 조절"></span>` +
          `</div>` +
          `<figcaption class="zed-fig-cap"><span class="zed-fig-num">그림 ${figCounter}.</span> <span class="zed-fig-name" contenteditable="true" data-placeholder="사진 이름 입력...">${esc(cap)}</span></figcaption>` +
          `</figure>`
        );
        return `@@ZINL${i}@@`;
      });
      // Inline code
      s = s.replace(/`([^`\n]+)`/g, (_, code) => {
        const i = inlineTokens.length;
        inlineTokens.push(`<code>${esc(code)}</code>`);
        return `@@ZINL${i}@@`;
      });
      // Safe colored span: <span style="color:#...">...</span>
      s = s.replace(/<span\s+style="color:\s*([#a-zA-Z0-9(),.\s]+);?">([\s\S]*?)<\/span>/gi, (_, col, txt) => {
        const i = inlineTokens.length;
        const safeCol = String(col || '').replace(/[^#a-zA-Z0-9(),.\s]/g, '').trim();
        inlineTokens.push(`<span class="zed-color-span" style="color:${safeCol};">${esc(txt)}</span>`);
        return `@@ZINL${i}@@`;
      });
      // @@@[Cross-Reference to Figure / Table] (blue clickable link!)
      s = s.replace(/@@@\[([^\]]+)\]/g, (_, target) => {
        const i = inlineTokens.length;
        const clean = String(target || '').trim();
        const label = clean.includes('::') ? clean.split('::').slice(1).join('::') : clean;
        inlineTokens.push(`<button type="button" class="zed-xref-link" contenteditable="false" data-zed-xref="${esc(clean)}" title="클릭하여 ${esc(clean)} 위치로 이동">${esc(label)}</button>`);
        return `@@ZINL${i}@@`;
      });
      // Helper: @@[Card Title] -> clickable link + inline rectangular Core Summary / Task Workflow Box right below
      const buildZedCardRefHtml = (rawTitle) => {
        const clean = String(rawTitle || '').trim();
        let info = global.BrainWiki?.getAnyDocPreviewByTitle?.(clean) || null;
        if (!info && global.BrainStore) {
          const allDocs = global.BrainStore.collectAllNodes(global.BrainStore.state.fileSystem).filter((n) => n && n.type === 'doc');
          const lc = clean.toLowerCase();
          const hit = allDocs.find((d) => String(d.name || '').replace(/\.md$/i, '').trim().toLowerCase() === lc);
          if (hit) {
            const rawBody = String(hit.summary || '');
            const coreM = rawBody.match(/:::core[ \t]*\n([\s\S]*?)\n?:::/i);
            const fallback = String(hit.wikiCoreSummary || '').trim()
              || (coreM ? coreM[1].trim() : '')
              || rawBody.replace(/:::[\s\S]*?:::/g, '').replace(/!\[[^\]]*\]\([^)]+\)/g, '').replace(/^#+\s*/gm, '').replace(/[*`~>]/g, '').trim().slice(0, 180);
            info = { title: String(hit.name || '').replace(/\.md$/i, '').trim(), core: fallback, role: global.BrainStore.getCardRole(hit), doc: hit };
          }
        }
        const isTask = info?.role === 'T' && info?.doc && typeof global.BrainWiki?.buildTaskWorkflowPreviewHtml === 'function';
        if (isTask) {
          return (
            `<span class="zed-card-ref-wrap" contenteditable="false" data-zed-card="${esc(clean)}">` +
            `<button type="button" class="zed-card-link is-task-ref" contenteditable="false" data-zed-card="${esc(clean)}">☑️ ${esc(clean)}</button>` +
            `<span class="zed-card-ref-box is-workflow-box" contenteditable="false" data-zed-card="${esc(clean)}" title="클릭하여 할일 속성 · 업무절차도 열기">` +
            global.BrainWiki.buildTaskWorkflowPreviewHtml(info.doc, { compact: true }) +
            `</span>` +
            `</span>`
          );
        }
        const coreText = (info && info.core) ? info.core : '핵심 요약 내용이 아직 없습니다.';
        return (
          `<span class="zed-card-ref-wrap" contenteditable="false" data-zed-card="${esc(clean)}">` +
          `<button type="button" class="zed-card-link" contenteditable="false" data-zed-card="${esc(clean)}">🃏 ${esc(clean)}</button>` +
          `<span class="zed-card-ref-box" contenteditable="false" data-zed-card="${esc(clean)}" title="클릭하여 참조 문서 열기">` +
          `<span class="zed-card-ref-box-head"><span class="zed-card-ref-box-badge">핵심</span><span class="zed-card-ref-box-title">${esc(info?.title || clean)}</span></span>` +
          `<span class="zed-card-ref-box-body">${esc(coreText)}</span>` +
          `</span>` +
          `</span>`
        );
      };

      const buildZedPlaceMapCardHtml = (rawPlace, syntax = 'bracket') => {
        const clean = String(rawPlace || '').trim();
        const resolved = global.BrainStore?.resolveSavedLocation ? global.BrainStore.resolveSavedLocation(clean) : null;
        const addr = resolved?.matched ? resolved.address : clean;
        const label = resolved?.matched && resolved.label ? resolved.label : clean;
        const mapUrl = `https://map.naver.com/p/search/${encodeURIComponent(addr)}`;
        const svgThumb = `<svg viewBox="0 0 120 72" width="120" height="72" aria-hidden="true">` +
          `<rect width="120" height="72" rx="6" fill="#e0f2fe"/>` +
          `<path d="M0 18 L120 12 M0 46 L120 52 M32 0 L28 72 M84 0 L92 72" stroke="#bae6fd" stroke-width="4" fill="none"/>` +
          `<path d="M10 62 Q48 34 110 20" stroke="#38bdf8" stroke-width="3" stroke-dasharray="4 3" fill="none"/>` +
          `<circle cx="60" cy="30" r="10" fill="#ef4444" opacity="0.22"/>` +
          `<path d="M60 16 C54 16 50 20.5 50 26 C50 33 60 44 60 44 C60 44 70 33 70 26 C70 20.5 66 16 60 16 Z" fill="#ef4444"/>` +
          `<circle cx="60" cy="25.5" r="3.6" fill="#ffffff"/>` +
          `</svg>`;
        return (
          `<span class="md-place-map-card" contenteditable="false" data-md-place="${esc(clean)}" data-md-place-syntax="${esc(syntax)}">` +
          `<span class="md-place-map-thumb">${svgThumb}</span>` +
          `<span class="md-place-map-info">` +
          `<span class="md-place-map-title">📍 ${esc(label)}</span>` +
          (addr !== label ? `<span class="md-place-map-addr">${esc(addr)}</span>` : '') +
          `<a class="md-place-map-link" href="${esc(mapUrl)}" target="_blank" rel="noopener noreferrer">🗺️ 네이버 지도 보기 ↗</a>` +
          `</span></span>`
        );
      };

      // @@[Card Title] -> clickable card badge + core summary box below
      s = s.replace(/@@\[([^\]]+)\]/g, (_, title) => {
        const i = inlineTokens.length;
        inlineTokens.push(buildZedCardRefHtml(title));
        return `@@ZINL${i}@@`;
      });
      // @[Project Name] -> clickable Project pill (wiki/namuwiki removed)
      s = s.replace(/(?<!@)@\[([^\]]+)\]/g, (_, title) => {
        const clean = title.trim();
        const i = inlineTokens.length;
        inlineTokens.push(`<button type="button" class="zed-proj-link md-proj-pill" contenteditable="false" data-zed-proj="${esc(clean)}">🚀 @${esc(clean)}</button>`);
        return `@@ZINL${i}@@`;
      });
      // ![장소명] (not followed by '(' image syntax) -> inline mini map card
      s = s.replace(/!\[([^\]]+)\](?!\()/g, (_, placeName) => {
        const i = inlineTokens.length;
        inlineTokens.push(buildZedPlaceMapCardHtml(placeName, 'bracket'));
        return `@@ZINL${i}@@`;
      });
      // Markdown links [Title](https://...) — YouTube becomes inline player card!
      s = s.replace(/\[([^\]]+)\]\((https?:\/\/[^\s)]+)\)/gi, (_, lbl, url) => {
        const i = inlineTokens.length;
        if (extractYoutubeId(url)) {
          inlineTokens.push(buildYoutubeCardHtml(url, lbl));
        } else {
          inlineTokens.push(`<a class="zed-url-link" contenteditable="false" href="${esc(url)}" target="_blank" rel="noopener noreferrer">${esc(lbl)}</a>`);
        }
        return `@@ZINL${i}@@`;
      });
      // Bare URLs (https://...) — YouTube becomes inline player card!
      s = s.replace(/(^|\s)(https?:\/\/[^\s<>"']+)/gi, (_, lead, url) => {
        const i = inlineTokens.length;
        if (extractYoutubeId(url)) {
          inlineTokens.push(`${lead}${buildYoutubeCardHtml(url, '')}`);
        } else {
          inlineTokens.push(`${lead}<a class="zed-url-link" contenteditable="false" href="${esc(url)}" target="_blank" rel="noopener noreferrer">${esc(url)}</a>`);
        }
        return `@@ZINL${i}@@`;
      });
      // Bare !장소명 -> inline mini map card
      s = s.replace(/(^|[\s(])!([가-힣A-Za-z0-9_.-]{1,24})(?=$|[\s.,;:?)])/g, (_, lead, placeName) => {
        const i = inlineTokens.length;
        inlineTokens.push(`${lead}${buildZedPlaceMapCardHtml(placeName, 'bare')}`);
        return `@@ZINL${i}@@`;
      });
      // #(261211)-#(261220), #(261211)~#(261220), #(261211) -> date badge
      s = s.replace(/(^|[\s(])(#\(\d{4,8}\)(?:\s*[-~]\s*#?\(\d{4,8}\))?)/g, (_, lead, rawTok) => {
        const i = inlineTokens.length;
        inlineTokens.push(`${lead}<span class="md-time-pill" contenteditable="false" data-md-raw="${esc(rawTok)}">📅 ${esc(rawTok)}</span>`);
        return `@@ZINL${i}@@`;
      });
      // #09:30~11:00, #09:30-11:00, #09:30, #(09:30), #9시30분, #14시~16시 -> time badge
      s = s.replace(/(^|[\s(])(#\(?\d{1,2}:\d{2}\)?(?:\s*[~-]\s*#?\(?\d{1,2}:\d{2}\)?)?|#\d{1,2}시(?:\s*\d{1,2}분)?(?:\s*[~-]\s*#?\d{1,2}시(?:\s*\d{1,2}분)?)?)/g, (_, lead, rawTok) => {
        const i = inlineTokens.length;
        inlineTokens.push(`${lead}<span class="md-time-pill is-clock" contenteditable="false" data-md-raw="${esc(rawTok)}">🕒 ${esc(rawTok)}</span>`);
        return `@@ZINL${i}@@`;
      });

      s = esc(s)
        .replace(/\\(&amp;|&lt;|&gt;|&quot;|&#39;|[\\`*_{}\[\]()#+\-.!|~/$@^:=,;?"'])/g, (_, ch) => {
          const i = inlineTokens.length;
          inlineTokens.push(ch);
          return `@@ZINL${i}@@`;
        })
        .replace(/\*\*(.+?)\*\*/g, '<strong>$1</strong>')
        .replace(/\*(.+?)\*/g, '<em>$1</em>')
        .replace(/~~(.+?)~~/g, '<del>$1</del>')
        // Single-word @@Card and @Project
        .replace(/(?:^|(\s))@@([가-힣A-Za-z0-9_]{2,30})(?=$|[\s.,;:!?)])/g, (_, sp, t) =>
          `${sp || ''}${buildZedCardRefHtml(t)}`)
        .replace(/(?:^|(\s))@([가-힣A-Za-z0-9_]{2,30})(?=$|[\s.,;:!?)])/g, (full, sp, t) => {
          if (/^(PC|폰|외출|집|회의|15분|30분|1시간|2시간|높음|중간|낮음)$/i.test(t)) return full;
          return `${sp || ''}<button type="button" class="zed-proj-link md-proj-pill" contenteditable="false" data-zed-proj="${esc(t)}">🚀 @${esc(t)}</button>`;
        });

      inlineTokens.forEach((h, i) => { s = s.replace(`@@ZINL${i}@@`, () => h); });
      return s;
    };

    // Smart section-scoped continuous OL auto-numbering across sub-bullets & blank lines
    const sectionOlCounters = new Map(); // key: `${style}:${indentBucket}` -> last emitted number
    const romanOrder = ['i', 'ii', 'iii', 'iv', 'v', 'vi', 'vii', 'viii', 'ix', 'x'];
    const hangulOrder = ['가', '나', '다', '라', '마', '바', '사', '아', '자', '차', '카', '타', '파', '하'];
    let activeSectionHasOl = false;

    const resetSectionCounters = () => {
      sectionOlCounters.clear();
      activeSectionHasOl = false;
    };
    const clearDeeperCounters = (indentBucket) => {
      Array.from(sectionOlCounters.keys()).forEach((k) => {
        const b = Number(k.split(':')[1] || 0);
        if (b > indentBucket) sectionOlCounters.delete(k);
      });
    };
    const nextOlNumber = (style, indentBucket, explicitNum) => {
      clearDeeperCounters(indentBucket);
      const key = `${style}:${indentBucket}`;
      const prev = sectionOlCounters.get(key) || 0;
      let next = explicitNum;
      if (prev > 0) {
        if (explicitNum === 1 || explicitNum <= prev + 1) next = prev + 1;
        else next = explicitNum;
      } else {
        next = Math.max(1, explicitNum || 1);
      }
      sectionOlCounters.set(key, next);
      activeSectionHasOl = true;
      return next;
    };
    const getIndentBucket = (rawLine) => {
      const m = String(rawLine || '').match(/^([ \t]*)/);
      const spaces = (m ? m[1] : '').replace(/\t/g, '  ').length;
      return Math.min(3, Math.floor(spaces / 2));
    };

    const blocks = src.split(/\n{2,}/);
    const out = blocks.map((blk) => {
      const rawBlk = blk.replace(/^\n+|\n+$/g, '');
      const t = rawBlk.trim();
      if (!t) return '';
      if (/^@@Z(MATH|CODE|BLK)\d+@@$/.test(t)) return t;
      // Markdown table
      const tLines = t.split('\n').map((l) => l.trim()).filter(Boolean);
      if (tLines.length >= 2 && tLines[0].includes('|') && /^\|?[\s:-]+\|/.test(tLines[1])) {
        tblCounter++;
        const parseR = (l) => l.replace(/^\||\|$/g, '').split(/(?<!\\)\|/).map((c) => c.trim());
        const head = parseR(tLines[0]);
        const body = tLines.slice(2).map(parseR);
        return `<div class="zed-tbl-block" data-tbl-num="${tblCounter}" data-tbl-cap="">` +
          `<table class="zed-table" data-tbl-style="default"><thead><tr>${head.map((h) => `<th>${formatInline(h)}</th>`).join('')}</tr></thead>` +
          `<tbody>${body.map((r) => `<tr>${r.map((c) => `<td>${formatInline(c)}</td>`).join('')}</tr>`).join('')}</tbody></table>` +
          `<div class="zed-tbl-cap" contenteditable="false"><span class="zed-tbl-num">표 ${tblCounter}.</span> <span class="zed-tbl-name" contenteditable="true" data-placeholder="표 제목 입력..."></span><button type="button" class="zed-tbl-excel-btn" data-ztbl-excel="1" title="엑셀 시트로 표 편집">📊 엑셀 편집</button></div>` +
          `</div>`;
      }
      // Line-by-line within paragraph block
      const lines = rawBlk.split('\n');
      let html = '';
      let listTag = '';
      let listKey = '';
      const closeList = () => {
        if (listTag) {
          html += `</${listTag.startsWith('ul') ? 'ul' : 'ol'}>`;
          listTag = '';
          listKey = '';
        }
      };
      const openOl = (olCls, styleName, indentBucket, explicitNum) => {
        const num = nextOlNumber(styleName, indentBucket, explicitNum);
        const key = `ol:${styleName}:${indentBucket}`;
        if (listKey !== key) {
          closeList();
          const subCls = indentBucket > 0 ? ` zed-sub-ol zed-indent-${indentBucket}` : '';
          const extraStyle = styleName === 'paren' ? ` style="counter-reset: zed-p ${num - 1};"` : '';
          html += `<ol class="${olCls}${subCls}" start="${num}" data-ol-start="${num}" data-indent="${indentBucket}"${extraStyle}>`;
          listTag = 'ol';
          listKey = key;
        }
      };

      lines.forEach((line) => {
        const tr = line.trim();
        if (!tr) return;
        const indentBucket = getIndentBucket(line);
        const numHm = tr.match(/^#([1-4])\s+(.+)$/);
        const hm = !numHm ? tr.match(/^(#{1,4})\s+(.+)$/) : null;
        const decM = tr.match(/^(\d+)\.\s+(.+)$/);
        const parenM = !decM ? tr.match(/^(\d+)\)\s+(.+)$/) : null;
        const romanM = !decM && !parenM ? tr.match(/^(i|ii|iii|iv|v|vi|vii|viii|ix|x)\.\s+(.+)$/i) : null;
        const hangulM = !decM && !parenM && !romanM ? tr.match(/^([가-힣])\.\s+(.+)$/) : null;

        if (numHm) {
          closeList();
          resetSectionCounters();
          const lv = Number(numHm[1]);
          html += `<h${lv}>${formatInline(numHm[2])}</h${lv}>`;
        } else if (hm) {
          closeList();
          resetSectionCounters();
          html += `<h${hm[1].length}>${formatInline(hm[2])}</h${hm[1].length}>`;
        } else if (/^[-*]\s+\[\s*[xX]?\s*\]\s+/.test(tr)) {
          const isSub = indentBucket > 0 || activeSectionHasOl;
          const uKey = `ul:check:${isSub ? Math.max(1, indentBucket) : 0}`;
          if (listKey !== uKey) {
            closeList();
            html += `<ul class="zed-check-list${isSub ? ' zed-sub-ul' : ''}" data-indent="${isSub ? Math.max(1, indentBucket) : 0}">`;
            listTag = 'ul';
            listKey = uKey;
          }
          const checked = /^[-*]\s+\[\s*[xX]\s*\]/.test(tr);
          html += `<li class="zed-check-li${checked ? ' is-checked' : ''}"><input type="checkbox" class="zed-chk-box" contenteditable="false"${checked ? ' checked' : ''}><span>${formatInline(tr.replace(/^[-*]\s+\[\s*[xX]?\s*\]\s+/, ''))}</span></li>`;
        } else if (/^○\s+/.test(tr)) {
          const isSub = indentBucket > 0 || activeSectionHasOl;
          const uKey = `ul:circle:${isSub ? Math.max(1, indentBucket) : 0}`;
          if (listKey !== uKey) {
            closeList();
            html += `<ul class="zed-ul-circle${isSub ? ' zed-sub-ul' : ''}" data-indent="${isSub ? Math.max(1, indentBucket) : 0}">`;
            listTag = 'ul-circle';
            listKey = uKey;
          }
          html += `<li>${formatInline(tr.replace(/^○\s+/, ''))}</li>`;
        } else if (/^(?:[-*•●▪■▸])\s+/.test(tr)) {
          const isSub = indentBucket > 0 || activeSectionHasOl;
          const uKey = `ul:disc:${isSub ? Math.max(1, indentBucket) : 0}`;
          if (listKey !== uKey) {
            closeList();
            html += `<ul${isSub ? ' class="zed-sub-ul"' : ''} data-indent="${isSub ? Math.max(1, indentBucket) : 0}">`;
            listTag = 'ul';
            listKey = uKey;
          }
          html += `<li>${formatInline(tr.replace(/^(?:[-*•●▪■▸])\s+/, ''))}</li>`;
        } else if (decM) {
          openOl('zed-ol-dec', 'dec', indentBucket, Number(decM[1]));
          html += `<li>${formatInline(decM[2])}</li>`;
        } else if (parenM) {
          openOl('zed-ol-paren', 'paren', indentBucket, Number(parenM[1]));
          html += `<li>${formatInline(parenM[2])}</li>`;
        } else if (romanM) {
          const rIdx = romanOrder.indexOf(romanM[1].toLowerCase());
          openOl('zed-ol-roman', 'roman', indentBucket, rIdx >= 0 ? rIdx + 1 : 1);
          html += `<li>${formatInline(romanM[2])}</li>`;
        } else if (hangulM) {
          const hIdx = hangulOrder.indexOf(hangulM[1]);
          openOl('zed-ol-hangul', 'hangul', indentBucket, hIdx >= 0 ? hIdx + 1 : 1);
          html += `<li>${formatInline(hangulM[2])}</li>`;
        } else if (tr.startsWith('>')) {
          closeList();
          html += `<blockquote>${formatInline(tr.replace(/^>\s?/, ''))}</blockquote>`;
        } else if (/^(-{3,}|\*{3,})$/.test(tr)) {
          closeList();
          resetSectionCounters();
          html += '<hr><p><br></p>';
        } else {
          closeList();
          html += `<p>${formatInline(line)}</p>`;
        }
      });
      closeList();
      return html;
    }).join('\n');

    let finalHtml = out;
    mathTokens.forEach((h, i) => { finalHtml = finalHtml.replace(`@@ZMATH${i}@@`, h); });
    codeTokens.forEach((h, i) => { finalHtml = finalHtml.replace(`@@ZCODE${i}@@`, h); });
    specialBlocks.forEach((h, i) => { finalHtml = finalHtml.replace(`@@ZBLK${i}@@`, h); });
    if (fnOrder.length > 0) {
      finalHtml += `
        <section class="zed-footnotes-sec" contenteditable="false">
          <div class="zed-fn-title">각주 및 출처 (References)</div>
          <ol class="zed-fn-list">
            ${fnOrder.map((fn, i) => `<li data-fn-item="${i + 1}" data-fn-key="${esc(fn.key)}" data-fn-text="${esc(fn.text)}"><span>${esc(fn.text)}</span></li>`).join('')}
          </ol>
        </section>
      `;
    }
    if (finalHtml && !finalHtml.trim().endsWith('</p>')) {
      finalHtml += '<p><br></p>';
    }
    return finalHtml || `<div class="zed-empty-hint">여기에 글이나 수식을 입력하세요.</div>`;
  }

  // ---- Unified Zed & Nova Dark Split Markdown & Math Studio ----
  function mountMathMarkdownEditor(container, options = {}) {
    if (!container) return null;
    const item = options.item || null;
    const onSave = options.onSave || (() => {});
    const onToast = options.onToast || (() => {});
    const onOpenWiki = options.onOpenWiki || ((title) => {
      if (global.BrainWiki && typeof global.openPersonalWikiWindow === 'function') {
        global.openPersonalWikiWindow(title);
      }
    });
    const onOpenCard = options.onOpenCard || ((doc) => {
      if (global.BrainParaDashboard && typeof global.BrainParaDashboard.openCardProps === 'function') {
        global.BrainParaDashboard.openCardProps(doc);
      }
    });

    let mode = options.initialMode === 'view' ? 'view' : (options.initialMode === 'edit' ? 'edit' : 'split');
    let previewRatio = 0.52;
    let rawPasteArmed = false;
    let acState = null; // { kind: 'wiki'|'card', source: 'ta'|'preview', start: number, query: string, items: [], selIdx: 0 }
    let cardAcFilter = 'all'; // 'all' | 'project' | 'area' | 'today' | 'tomorrow' | 'week'
    let fontSizePx = 15;
    let letterSpacingMode = 0; // 0: normal, 1: wide, 2: tight
    let textAlignMode = 'left'; // 'left' | 'center' | 'right'
    let pendingPiSel = null;
    let focusedPiId = null;

    container.innerHTML = '';
    const root = document.createElement('div');
    root.className = 'zed-md-shell';
    root.dataset.mode = mode;
    root.innerHTML = `
      <div class="zed-md-topbar zed-nb-topbar">
        <!-- Row 1: Naver Blog Style Visual Insert Ribbon + Right Actions -->
        <div class="zed-nb-row1">
          <div class="zed-nb-ribbon">
            <div class="zed-dd-wrap">
              <button type="button" class="zed-nb-tool" data-zdd-toggle="photo" title="사진 첨부 또는 사진 앨범(2×2 · 1×4) 삽입">
                <span class="zed-nb-ico">🖼️</span><span class="zed-nb-lbl">사진 ▾</span>
              </button>
              <div class="zed-dd-pop" data-zdd-menu="photo" style="display:none;">
                <button type="button" class="zed-dd-item" data-zact="img">🖼️ 단일 사진 첨부</button>
                <button type="button" class="zed-dd-item" data-zalbum="2x2">⊞ 2×2 사진 앨범 (4장)</button>
                <button type="button" class="zed-dd-item" data-zalbum="1x4">▦ 1×4 가로 앨범 (4장)</button>
                <button type="button" class="zed-dd-item" data-zalbum="1x2">◫ 1×2 사진 앨범 (2장)</button>
                <button type="button" class="zed-dd-item" data-zalbum="1x3">▤ 1×3 사진 앨범 (3장)</button>
              </div>
            </div>
            <input type="file" accept="image/*" data-zrole="img-inp" style="display:none;">
            <input type="file" accept="image/*" multiple data-zrole="album-inp" style="display:none;">
            <button type="button" class="zed-nb-tool" data-zact="table" title="클릭 시 엑셀 시트 연동 → 다시 클릭하면 마크다운 표로 삽입">
              <span class="zed-nb-ico">⊞</span><span class="zed-nb-lbl">표 삽입</span>
            </button>
            <button type="button" class="zed-nb-tool is-math" data-zact="math" title="비주얼 수식 편집기 열기 (Ctrl+M)">
              <span class="zed-nb-ico">√x</span><span class="zed-nb-lbl">수식</span>
            </button>
            <button type="button" class="zed-nb-tool" data-zact="core-box" title="어느 위치에든 나무위키 핵심 요약 박스 삽입">
              <span class="zed-nb-ico">⭐</span><span class="zed-nb-lbl">핵심박스</span>
            </button>
            <button type="button" class="zed-nb-tool" data-zact="link" title="URL 링크 또는 유튜브(바로 재생) 삽입">
              <span class="zed-nb-ico">🔗</span><span class="zed-nb-lbl">링크·유튜브</span>
            </button>
            <button type="button" class="zed-nb-tool" data-zact="footnote" title="드래그한 글자에 주석 · 출처 삽입">
              <span class="zed-nb-ico">[1]</span><span class="zed-nb-lbl">주석·출처</span>
            </button>
            <button type="button" class="zed-nb-tool" data-zact="hr" title="구분선 삽입">
              <span class="zed-nb-ico">—</span><span class="zed-nb-lbl">구분선</span>
            </button>
            <button type="button" class="zed-nb-tool" data-zact="code-block" title="소스코드 블록 삽입">
              <span class="zed-nb-ico">{ }</span><span class="zed-nb-lbl">소스코드</span>
            </button>
            <span class="zed-nb-vsep"></span>
            <button type="button" class="zed-nb-tool" data-zact="wiki-hint" title="@프로젝트 연결">
              <span class="zed-nb-ico">🚀</span><span class="zed-nb-lbl">@프로젝트</span>
            </button>
            <button type="button" class="zed-nb-tool" data-zact="card-hint" title="@@할일·마일스톤 카드 링크">
              <span class="zed-nb-ico">🃏</span><span class="zed-nb-lbl">@@할일</span>
            </button>
            <button type="button" class="zed-nb-tool" data-zact="xref-hint" title="@@@그림 · @@@표 번호 파란색 상호참조">
              <span class="zed-nb-ico">🔖</span><span class="zed-nb-lbl">@@@참조</span>
            </button>
            <button type="button" class="zed-nb-tool is-clip" data-zact="clip-md" title="Excel·HWP 클립보드 내용을 즉시 마크다운으로 변환·삽입">
              <span class="zed-nb-ico">📋</span><span class="zed-nb-lbl">클립→MD</span>
            </button>
          </div>
          <div class="zed-nb-actions">
            <div class="zed-mode-seg">
              <button type="button" class="zed-seg-btn${mode === 'view' ? ' active' : ''}" data-zmode="view">프리뷰</button>
              <button type="button" class="zed-seg-btn${mode === 'split' ? ' active' : ''}" data-zmode="split">분할</button>
              <button type="button" class="zed-seg-btn${mode === 'edit' ? ' active' : ''}" data-zmode="edit">코드</button>
            </div>
            <div class="md-fs-group" title="MD 보기 글자 크기 조절">
              <button type="button" class="md-fs-btn" data-zact="md-fs-dec" title="글자 작게">가-</button>
              <button type="button" class="md-fs-val" data-zact="md-fs-reset" title="클릭하여 기본 크기(100%)로 복원">100%</button>
              <button type="button" class="md-fs-btn" data-zact="md-fs-inc" title="글자 크게">가+</button>
            </div>
            <button type="button" class="zed-mini-btn" data-zact="md-theme" title="MD 화이트/다크 모드 전환">☀️ 화이트</button>
            <button type="button" class="zed-mini-btn" data-zact="copy-md" title="마크다운(MD) 원문 복사">MD복사</button>
            <button type="button" class="zed-mini-btn" data-zact="export-pdf" title="PDF 추출/인쇄">PDF</button>
            <button type="button" class="zed-mini-btn" data-zact="export-md" title=".md 파일 다운로드">.md</button>
            <button type="button" class="zed-nb-save-btn" data-zact="save" title="저장 (Ctrl+S)">저장</button>
          </div>
        </div>

        <!-- Row 2: Slim Typography & Paragraph Formatting Bar -->
        <div class="zed-nb-row2">
          <div class="zed-dd-wrap">
            <button type="button" class="zed-nb-fmt-btn" data-zdd-toggle="heading" title="본문 / #1~#4 제목 단계">본문 · 제목 ▾</button>
            <div class="zed-dd-pop" data-zdd-menu="heading" style="display:none;">
              <button type="button" class="zed-dd-item" data-zhead="1"><strong>#1 대제목 (가장 큼)</strong></button>
              <button type="button" class="zed-dd-item" data-zhead="2"><b>#2 중제목</b></button>
              <button type="button" class="zed-dd-item" data-zhead="3">#3 소제목</button>
              <button type="button" class="zed-dd-item" data-zhead="4"><small>#4 세제목 (작음)</small></button>
            </div>
          </div>
          <span class="zed-tb-sep"></span>
          <select class="zed-font-sel zed-nb-font-sel" data-zrole="font-sel" title="문서 폰트 선택">
            <option value="sans">Pretendard</option>
            <option value="gothic">맑은고딕</option>
            <option value="serif">명조 (Serif)</option>
            <option value="mono">코딩 (Mono)</option>
          </select>
          <div class="zed-nb-size-grp">
            <button type="button" class="zed-nb-fmt-btn" data-zact="font-dec" title="글자 작게">−</button>
            <span class="zed-nb-size-val" data-zrole="font-size-lbl">${fontSizePx}</span>
            <button type="button" class="zed-nb-fmt-btn" data-zact="font-inc" title="글자 크게">＋</button>
          </div>
          <span class="zed-tb-sep"></span>
          <button type="button" class="zed-nb-fmt-btn" data-zact="bold" title="굵게 (Ctrl+B)"><b>B</b></button>
          <button type="button" class="zed-nb-fmt-btn" data-zact="italic" title="기울임 (Ctrl+I)"><i>I</i></button>
          <div class="zed-dd-wrap">
            <button type="button" class="zed-nb-fmt-btn" data-zdd-toggle="color" title="글자 색상 변경"><span style="border-bottom:2px solid #facc15; font-weight:800; padding:0 2px;">A</span> ▾</button>
            <div class="zed-dd-pop zed-color-pop" data-zdd-menu="color" style="display:none;">
              <div class="zed-color-grid">
                <button type="button" class="zed-col-swatch" data-zcol="" title="기본색" style="background:#dcdfe4;"></button>
                <button type="button" class="zed-col-swatch" data-zcol="#f87171" title="빨강" style="background:#f87171;"></button>
                <button type="button" class="zed-col-swatch" data-zcol="#fb923c" title="주황" style="background:#fb923c;"></button>
                <button type="button" class="zed-col-swatch" data-zcol="#facc15" title="골드/노랑" style="background:#facc15;"></button>
                <button type="button" class="zed-col-swatch" data-zcol="#4ade80" title="초록" style="background:#4ade80;"></button>
                <button type="button" class="zed-col-swatch" data-zcol="#60a5fa" title="파랑" style="background:#60a5fa;"></button>
                <button type="button" class="zed-col-swatch" data-zcol="#c084fc" title="보라" style="background:#c084fc;"></button>
                <button type="button" class="zed-col-swatch" data-zcol="#94a3b8" title="회색" style="background:#94a3b8;"></button>
              </div>
            </div>
          </div>
          <span class="zed-tb-sep"></span>
          <button type="button" class="zed-nb-fmt-btn" data-zact="align" title="텍스트 정렬 (좌/중/우)">≡ 정렬</button>
          <div class="zed-dd-wrap">
            <button type="button" class="zed-nb-fmt-btn" data-zdd-toggle="bullet" title="말머리 선택 (기본 불릿 · 동그라미 · 체크박스)">• 말머리 ▾</button>
            <div class="zed-dd-pop" data-zdd-menu="bullet" style="display:none;">
              <button type="button" class="zed-dd-item" data-zlist="dash">- 기본 불릿 (-)</button>
              <button type="button" class="zed-dd-item" data-zlist="circle">○ 동그라미 (○)</button>
              <button type="button" class="zed-dd-item" data-zlist="check">☐ 체크박스</button>
            </div>
          </div>
          <button type="button" class="zed-nb-fmt-btn" data-zact="spacing" title="자간/장평 조절">자간</button>
        </div>
      </div>

      <div class="zed-md-split">
        <!-- Top Full-Width Live Preview Pane (Directly Editable even in Split Mode + Drag-to-Post-it) -->
        <div class="zed-preview-pane" data-zrole="preview-pane">
          <div class="zed-preview-scroll" data-zrole="preview-scroll">
            <svg class="mmd-pi-svg" data-zrole="pi-svg"></svg>
            <div class="zed-preview-body" data-zrole="preview-body" contenteditable="true" spellcheck="false"></div>
            <div class="mmd-pi-layer" data-zrole="pi-layer"></div>
            <div class="pdfv-sel-pop mmd-pi-sel-pop" data-zrole="pi-pop" style="display:none;">
              <button type="button" class="is-accent" data-zpi-create="1">📌 포스트잇 코멘트 달기</button>
            </div>
          </div>
        </div>

        <div class="zed-h-splitter" data-zrole="splitter" title="드래그하여 미리보기/편집 영역 높이 조절"></div>

        <!-- Bottom Zed Dark Markdown & Instant LaTeX Editor -->
        <div class="zed-editor-pane" data-zrole="editor-pane">
          <div class="zed-gutter" data-zrole="gutter">1</div>
          <textarea class="zed-textarea" data-zrole="textarea" wrap="off" spellcheck="false" placeholder="여기에 마크다운과 LaTeX 수식(\\int, \\frac, \\sum, \\mathcal{L}, ^, _)을 작성하세요.&#10;@ 입력 → 프로젝트 연결 · ! 입력 → 장소 지도 · #(261211) #09:30 → 날짜/시간 배지 · @@ 입력 → 카드 링크 · 이미지 Ctrl+V 붙여넣기 지원"></textarea>
        </div>
      </div>
      <div class="zed-ac-pop" data-zrole="ac-pop" style="display:none;"></div>

      <div class="zed-sheet-overlay" data-zrole="sheet-overlay" style="display:none;">
        <div class="zed-sheet-bar">
          <div class="zed-sheet-bar-left">
            <span class="zed-sheet-badge">📊 엑셀 시트 연동</span>
            <span class="zed-sheet-hint">원하는 영역을 드래그한 뒤 <b>표 삽입 완료</b>를 누르면 선택한 부분만 마크다운 표로 들어갑니다</span>
          </div>
          <div class="zed-sheet-bar-actions">
            <button type="button" class="zed-sheet-apply-btn" data-zrole="sheet-apply">✓ 표 삽입 (MD로 돌아가기)</button>
            <button type="button" class="zed-sheet-cancel-btn" data-zrole="sheet-cancel">✕ 취소</button>
          </div>
        </div>
        <div class="zed-sheet-mount" data-zrole="sheet-mount"></div>
      </div>

      <div class="zed-md-statusbar">
        <div class="zed-st-grp">
          <span data-zrole="st-cursor">Ln 1, Col 1</span>
          <span data-zrole="st-words">0자</span>
          <span data-zrole="st-paste" class="is-ok">Smart Paste (Excel · HWP · Image)</span>
        </div>
        <div class="zed-st-grp">
          <span class="is-accent">@ 위키 · @@ 카드 · $$ 수식</span>
          <span data-zrole="st-save">저장됨</span>
        </div>
      </div>
    `;
    container.appendChild(root);

    const $r = (name) => root.querySelector(`[data-zrole="${name}"]`);
    const previewPane = $r('preview-pane');
    const previewScroll = $r('preview-scroll');
    const piSvg = $r('pi-svg');
    const previewBody = $r('preview-body');
    const piLayer = $r('pi-layer');
    const piPop = $r('pi-pop');
    const splitter = $r('splitter');
    const editorPane = $r('editor-pane');
    const gutter = $r('gutter');
    const ta = $r('textarea');
    const acPop = $r('ac-pop');
    const imgInp = $r('img-inp');
    const stCursor = $r('st-cursor');
    const stWords = $r('st-words');
    const stPaste = $r('st-paste');
    const stSave = $r('st-save');

    ta.value = String(options.initialContent || '');

    function setMode(nextMode) {
      mode = ['split', 'edit', 'view'].includes(nextMode) ? nextMode : 'split';
      root.dataset.mode = mode;
      root.querySelectorAll('[data-zmode]').forEach((b) => b.classList.toggle('active', b.dataset.zmode === mode));
      if (mode === 'split') {
        previewPane.style.flex = `0 0 ${Math.round(previewRatio * 100)}%`;
        editorPane.style.flex = '1 1 auto';
      } else if (mode === 'view') {
        previewPane.style.flex = '1 1 100%';
      } else {
        editorPane.style.flex = '1 1 100%';
      }
      renderPreview();
    }

    function updateGutter() {
      const lineCount = Math.max(1, ta.value.split('\n').length);
      let html = '';
      for (let i = 1; i <= lineCount; i++) html += `<div class="zed-ln">${i}</div>`;
      gutter.innerHTML = html;
      gutter.scrollTop = ta.scrollTop;
    }

    function updateStatus() {
      const before = ta.value.slice(0, ta.selectionStart);
      const lines = before.split('\n');
      stCursor.textContent = `Ln ${lines.length}, Col ${lines[lines.length - 1].length + 1}`;
      stWords.textContent = `${ta.value.length}자`;
    }

    // ---- Drag-Text-to-Post-it inside Preview ----
    function getPostits() {
      if (item) {
        if (!Array.isArray(item.mdFloatingPostits)) item.mdFloatingPostits = [];
        return item.mdFloatingPostits;
      }
      if (!previewScroll._pi) previewScroll._pi = [];
      return previewScroll._pi;
    }

    function persistPostits() {
      if (item && typeof options.onPersistPostits === 'function') options.onPersistPostits(item);
    }

    function drawPiLines() {
      const list = getPostits();
      const sr = previewScroll.getBoundingClientRect();
      if (!sr.width) return;
      const svgW = Math.max(previewScroll.scrollWidth, sr.width);
      const svgH = Math.max(previewScroll.scrollHeight, sr.height);
      piSvg.setAttribute('width', String(svgW));
      piSvg.setAttribute('height', String(svgH));
      piSvg.setAttribute('viewBox', `0 0 ${svgW} ${svgH}`);

      const lines = [];
      list.forEach((p) => {
        const cardEl = piLayer.querySelector(`[data-zpi-card="${p.id}"]`);
        if (!cardEl) return;
        const col = getPiCol(p.color);
        const markEl = previewBody.querySelector(`mark.mmd-pi-hl[data-zpi-id="${p.id}"]`);
        let minX = p.anchorX || 120, maxX = minX + 36, midY = p.anchorY || 40;
        if (markEl) {
          const mr = markEl.getBoundingClientRect();
          minX = mr.left - sr.left + previewScroll.scrollLeft;
          maxX = mr.right - sr.left + previewScroll.scrollLeft;
          midY = mr.top - sr.top + previewScroll.scrollTop + mr.height / 2;
        }
        const cw = cardEl.offsetWidth || 215, ch = cardEl.offsetHeight || 100;
        const ax = (p.x + cw / 2) >= ((minX + maxX) / 2) ? maxX : minX;
        const px = (p.x + cw / 2) >= ((minX + maxX) / 2) ? p.x : p.x + cw;
        const py = Math.max(p.y + 14, Math.min(p.y + ch - 14, midY));
        const cpx1 = ax + (px - ax) * 0.45, cpx2 = px - (px - ax) * 0.45;
        lines.push(`
          <path d="M ${ax.toFixed(1)} ${midY.toFixed(1)} C ${cpx1.toFixed(1)} ${midY.toFixed(1)}, ${cpx2.toFixed(1)} ${py.toFixed(1)}, ${px.toFixed(1)} ${py.toFixed(1)}"
            fill="none" stroke="${col.strong}" stroke-width="${focusedPiId === p.id ? 2 : 1.35}" stroke-dasharray="4 3" stroke-linecap="round" opacity="0.88" />
          <circle cx="${ax.toFixed(1)}" cy="${midY.toFixed(1)}" r="3" fill="${col.strong}" />
          <circle cx="${px.toFixed(1)}" cy="${py.toFixed(1)}" r="2.5" fill="#1e2025" stroke="${col.strong}" stroke-width="1.5" />
        `);
      });
      piSvg.innerHTML = lines.join('');
    }

    function renderPostits() {
      const list = getPostits();
      list.forEach((p) => {
        const q = String(p.quote || '').trim();
        if (!q) return;
        const col = getPiCol(p.color);
        const walker = document.createTreeWalker(previewBody, NodeFilter.SHOW_TEXT, null);
        let n;
        while ((n = walker.nextNode())) {
          if (!n.nodeValue || n.parentElement?.closest('mark.mmd-pi-hl, .zed-math-inline, .zed-math-block')) continue;
          const idx = n.nodeValue.indexOf(q);
          if (idx >= 0) {
            const r = document.createRange();
            r.setStart(n, idx);
            r.setEnd(n, idx + q.length);
            const mark = document.createElement('mark');
            mark.className = 'mmd-pi-hl';
            mark.dataset.zpiId = p.id;
            mark.style.background = col.hl;
            mark.style.borderBottom = `1.5px dashed ${col.strong}`;
            try { r.surroundContents(mark); } catch (_) {}
            break;
          }
        }
      });

      piLayer.innerHTML = list.map((p) => {
        const col = getPiCol(p.color);
        return `
          <div class="pdfv-postit-card${focusedPiId === p.id ? ' is-focused' : ''}${p.collapsed ? ' is-collapsed' : ''}"
            data-zpi-card="${esc(p.id)}"
            style="left:${Math.round(p.x)}px; top:${Math.round(p.y)}px; --pi-bg:${col.bg}; --pi-bd:${col.border}; --pi-acc:${col.strong}; --pi-tx:${col.text};">
            <div class="pdfv-pi-head" data-zpi-drag="1">
              <span class="pdfv-pi-grip">⋮⋮ 📌</span>
              <div class="pdfv-pi-dots">
                ${PI_COLORS.map((c) => `<button type="button" class="pdfv-pi-dot${p.color === c.id ? ' active' : ''}" data-zpi-col="${c.id}" style="background:${c.strong};"></button>`).join('')}
              </div>
              <button type="button" class="pdfv-pi-btn" data-zpi-coll="1">${p.collapsed ? '▾' : '▴'}</button>
              <button type="button" class="pdfv-pi-btn" data-zpi-del="1">✕</button>
            </div>
            ${p.quote ? `<div class="pdfv-pi-quote">“${esc(p.quote.slice(0, 60))}”</div>` : ''}
            <textarea class="pdfv-pi-textarea" rows="2" placeholder="코멘트 입력...">${esc(p.text || '')}</textarea>
          </div>
        `;
      }).join('');

      piLayer.querySelectorAll('[data-zpi-card]').forEach((cardEl) => {
        const pid = cardEl.dataset.zpiCard;
        const note = list.find((x) => x.id === pid);
        if (!note) return;
        cardEl.querySelector('[data-zpi-drag]')?.addEventListener('mousedown', (e) => {
          if (e.target.closest('button')) return;
          e.preventDefault(); e.stopPropagation();
          focusedPiId = pid;
          const sx = e.clientX, sy = e.clientY, ox = note.x, oy = note.y;
          cardEl.classList.add('is-dragging');
          const onM = (mv) => {
            note.x = Math.max(8, Math.min(Math.max(40, previewScroll.scrollWidth - 225), ox + (mv.clientX - sx)));
            note.y = Math.max(8, Math.min(Math.max(40, previewScroll.scrollHeight - 80), oy + (mv.clientY - sy)));
            cardEl.style.left = `${Math.round(note.x)}px`;
            cardEl.style.top = `${Math.round(note.y)}px`;
            drawPiLines();
          };
          const onU = () => {
            document.removeEventListener('mousemove', onM);
            document.removeEventListener('mouseup', onU);
            cardEl.classList.remove('is-dragging');
            persistPostits();
          };
          document.addEventListener('mousemove', onM);
          document.addEventListener('mouseup', onU);
        });
        cardEl.querySelector('.pdfv-pi-textarea')?.addEventListener('input', (e) => { note.text = e.target.value; persistPostits(); });
        cardEl.querySelectorAll('[data-zpi-col]').forEach((b) => b.addEventListener('click', (e) => { e.stopPropagation(); note.color = b.dataset.zpiCol; persistPostits(); renderPreview(); }));
        cardEl.querySelector('[data-zpi-coll]')?.addEventListener('click', (e) => { e.stopPropagation(); note.collapsed = !note.collapsed; persistPostits(); renderPreview(); });
        cardEl.querySelector('[data-zpi-del]')?.addEventListener('click', (e) => { e.stopPropagation(); const i = list.findIndex((x) => x.id === pid); if (i >= 0) list.splice(i, 1); persistPostits(); renderPreview(); });
      });
      requestAnimationFrame(drawPiLines);
    }

    function serializeFigure(figEl) {
      const src = figEl.dataset.figSrc || figEl.querySelector('img')?.getAttribute('src') || '';
      const nameEl = figEl.querySelector('.zed-fig-name');
      const cap = (nameEl ? nameEl.textContent : (figEl.dataset.figCap || '')).trim();
      const w = figEl.dataset.figW || '';
      const h = figEl.dataset.figH || '';
      const attrs = [w ? `w=${w}` : '', h ? `h=${h}` : ''].filter(Boolean).join(' ');
      return `![${cap}](${src})${attrs ? `{${attrs}}` : ''}`;
    }

    function serializeInlineNode(node) {
      if (node.nodeType === 3) return node.nodeValue || '';
      if (node.nodeType !== 1) return '';
      const el = node;
      if (el.classList.contains('zed-empty-hint')) return '';
      if (el.classList.contains('zed-math-block')) return `\n$$\n${el.dataset.rawTex || ''}\n$$\n`;
      if (el.classList.contains('zed-math-inline')) return `$${el.dataset.rawTex || ''}$`;
      if (el.classList.contains('zed-xref-link')) return `@@@[${el.dataset.zedXref || ''}]`;
      if (el.classList.contains('zed-proj-link')) return `@[${el.dataset.zedProj || ''}]`;
      if (el.classList.contains('zed-wiki-link')) return `@[${el.dataset.zedWiki || ''}]`;
      if (el.classList.contains('md-place-map-card')) {
        const place = el.dataset.mdPlace || '';
        return el.dataset.mdPlaceSyntax === 'bare' ? `!${place}` : `![${place}]`;
      }
      if (el.classList.contains('md-time-pill')) {
        return el.dataset.mdRaw || String(el.textContent || '').replace(/^[📅🕒]\s*/, '').trim();
      }
      if (el.classList.contains('zed-card-ref-wrap')) return `@@[${el.dataset.zedCard || ''}]`;
      if (el.classList.contains('zed-card-link')) return `@@[${el.dataset.zedCard || ''}]`;
      if (el.classList.contains('zed-fn-ref')) return `[^${el.dataset.fnKey || el.dataset.fnText || '1'}]`;
      if (el.classList.contains('zed-yt-card')) {
        const u = el.dataset.ytUrl || '';
        const t = el.dataset.ytTitle || '';
        return t ? `[${t}](${u})` : u;
      }
      if (el.classList.contains('zed-fig')) return serializeFigure(el);
      if (el.tagName === 'A' && el.getAttribute('href')) {
        const href = el.getAttribute('href');
        const txt = (el.textContent || '').trim();
        return txt && txt !== href ? `[${txt}](${href})` : href;
      }
      if (el.tagName === 'IMG') return `![${el.getAttribute('alt') || 'image'}](${el.getAttribute('src') || ''})`;
      if (el.tagName === 'BR') return '\n';
      const inner = Array.from(el.childNodes).map(serializeInlineNode).join('');
      if (el.tagName === 'STRONG' || el.tagName === 'B') return inner ? `**${inner}**` : '';
      if (el.tagName === 'EM' || el.tagName === 'I') return inner ? `*${inner}*` : '';
      if (el.tagName === 'DEL' || el.tagName === 'S') return inner ? `~~${inner}~~` : '';
      if (el.tagName === 'CODE' && !el.closest('pre')) return inner ? `\`${inner}\`` : '';
      if (el.tagName === 'SPAN' && el.style?.color) return inner ? `<span style="color:${el.style.color}">${inner}</span>` : '';
      if (el.tagName === 'FONT' && el.getAttribute('color')) return inner ? `<span style="color:${el.getAttribute('color')}">${inner}</span>` : '';
      if (el.tagName === 'MARK') return inner;
      return inner;
    }

    function serializeTableBlock(tblEl, cap = '') {
      const hasMergedOrStyled = Boolean(
        tblEl.querySelector('[colspan], [rowspan], [style*="text-align"], [style*="width"], [style*="height"], [style*="border"]') ||
        (tblEl.dataset.tblStyle && tblEl.dataset.tblStyle !== 'default') ||
        (tblEl.dataset.tblBorder && tblEl.dataset.tblBorder !== 'default') ||
        cap
      );
      if (hasMergedOrStyled) {
        const clone = tblEl.cloneNode(true);
        clone.querySelectorAll('.is-sel-cell').forEach((c) => c.classList.remove('is-sel-cell'));
        if (cap) clone.setAttribute('data-tbl-cap', cap);
        else clone.removeAttribute('data-tbl-cap');
        return clone.outerHTML;
      }
      const rows = Array.from(tblEl.querySelectorAll('tr')).map((tr) =>
        Array.from(tr.querySelectorAll('th, td')).map((td) => Array.from(td.childNodes).map(serializeInlineNode).join('').trim().replace(/\|/g, '\\|'))
      ).filter((r) => r.length > 0);
      if (rows.length === 0) return '';
      const head = `| ${rows[0].join(' | ')} |`;
      const sep = `| ${rows[0].map(() => '---').join(' | ')} |`;
      const body = rows.slice(1).map((r) => `| ${r.join(' | ')} |`);
      return [head, sep, ...body].join('\n');
    }

    function domToMarkdown(containerEl) {
      const blocks = [];
      const footnoteDefs = [];
      const hangulList = ['가', '나', '다', '라', '마', '바', '사', '아', '자', '차', '카', '타', '파', '하'];
      const romanList = ['i', 'ii', 'iii', 'iv', 'v', 'vi', 'vii', 'viii', 'ix', 'x'];
      Array.from(containerEl.childNodes).forEach((node) => {
        if (node.nodeType === 3) {
          const t = (node.nodeValue || '').trim();
          if (t) blocks.push(t);
          return;
        }
        if (node.nodeType !== 1) return;
        const el = node;
        if (el.classList.contains('zed-empty-hint')) return;
        if (el.classList.contains('zed-footnotes-sec')) {
          el.querySelectorAll('li[data-fn-key]').forEach((li) => {
            const k = li.dataset.fnKey || '';
            const txt = li.dataset.fnText || li.textContent || '';
            if (k && txt) footnoteDefs.push(`[^${k}]: ${txt.trim()}`);
          });
          return;
        }
        if (el.classList.contains('zed-core-box')) {
          const bodyEl = el.querySelector('.zed-core-body');
          const txt = (bodyEl ? bodyEl.innerText : el.innerText || '').trim();
          blocks.push(`:::core\n${txt}\n:::`);
        } else if (el.classList.contains('zed-photo-album')) {
          const layout = el.dataset.albumLayout || '2x2';
          const lines = Array.from(el.querySelectorAll('.zed-album-grid > *')).map((child) => {
            if (child.classList.contains('zed-fig')) return serializeFigure(child);
            return '-';
          });
          blocks.push(`:::album[${layout}]\n${lines.join('\n')}\n:::`);
        } else if (el.classList.contains('zed-fig')) {
          blocks.push(serializeFigure(el));
        } else if (el.classList.contains('zed-yt-card')) {
          const u = el.dataset.ytUrl || '';
          const t = el.dataset.ytTitle || '';
          if (u) blocks.push(t ? `[${t}](${u})` : u);
        } else if (el.classList.contains('zed-tbl-block')) {
          const tblEl = el.querySelector('table.zed-table');
          const cap = (el.querySelector('.zed-tbl-name')?.textContent || '').trim();
          if (tblEl) {
            const outTbl = serializeTableBlock(tblEl, cap);
            if (outTbl) blocks.push(outTbl);
          }
        } else if (el.classList.contains('zed-math-block')) {
          blocks.push(`$$\n${el.dataset.rawTex || ''}\n$$`);
        } else if (el.tagName === 'PRE') {
          blocks.push('```\n' + (el.textContent || '').replace(/\n$/, '') + '\n```');
        } else if (el.tagName === 'H1') {
          blocks.push(`# ${Array.from(el.childNodes).map(serializeInlineNode).join('').trim()}`);
        } else if (el.tagName === 'H2') {
          blocks.push(`## ${Array.from(el.childNodes).map(serializeInlineNode).join('').trim()}`);
        } else if (el.tagName === 'H3') {
          blocks.push(`### ${Array.from(el.childNodes).map(serializeInlineNode).join('').trim()}`);
        } else if (el.tagName === 'H4') {
          blocks.push(`#### ${Array.from(el.childNodes).map(serializeInlineNode).join('').trim()}`);
        } else if (el.tagName === 'BLOCKQUOTE') {
          const lines = Array.from(el.childNodes).map(serializeInlineNode).join('').split('\n').map((l) => `> ${l.trim()}`);
          blocks.push(lines.join('\n'));
        } else if (el.tagName === 'HR') {
          blocks.push('---');
        } else if (el.tagName === 'UL' || el.tagName === 'OL') {
          const serializeListRecursive = (listNode, baseIndent = 0) => {
            const outLines = [];
            const isUl = listNode.tagName === 'UL';
            const isCheck = isUl && listNode.classList.contains('zed-check-list');
            const isCircle = isUl && listNode.classList.contains('zed-ul-circle');
            const rawInd = Number(listNode.dataset?.indent || (listNode.classList.contains('zed-sub-ul') ? 1 : 0));
            const ind = Math.max(baseIndent, rawInd);
            const pad = ind > 0 ? '  '.repeat(ind) : '';
            const startNum = !isUl ? Math.max(1, Number(listNode.getAttribute('start') || listNode.dataset?.olStart || 1)) : 1;

            Array.from(listNode.querySelectorAll(':scope > li')).forEach((li, idx) => {
              const nestedLists = [];
              const inlineParts = [];
              let chkBox = null;
              Array.from(li.childNodes).forEach((cn) => {
                if (cn.nodeType === 1 && (cn.tagName === 'UL' || cn.tagName === 'OL')) {
                  nestedLists.push(cn);
                } else if (cn.nodeType === 1 && cn.tagName === 'INPUT' && cn.type === 'checkbox') {
                  chkBox = cn;
                } else {
                  inlineParts.push(serializeInlineNode(cn));
                }
              });
              let txt = inlineParts.join('').replace(/\u200B/g, '').trim();
              if (isCheck || chkBox || li.classList.contains('zed-check-li')) {
                const isDone = chkBox ? chkBox.checked : /^☑/.test(txt);
                txt = txt.replace(/^[☑☐]\s*/, '');
                outLines.push(`${pad}- [${isDone ? 'x' : ' '}] ${txt}`);
              } else if (isUl) {
                outLines.push(`${pad}${isCircle ? '○' : '-'} ${txt}`);
              } else {
                const num = startNum + idx;
                if (listNode.classList.contains('zed-ol-paren')) outLines.push(`${pad}${num}) ${txt}`);
                else if (listNode.classList.contains('zed-ol-roman')) outLines.push(`${pad}${romanList[num - 1] || num}. ${txt}`);
                else if (listNode.classList.contains('zed-ol-hangul')) outLines.push(`${pad}${hangulList[num - 1] || num}. ${txt}`);
                else outLines.push(`${pad}${num}. ${txt}`);
              }
              nestedLists.forEach((nl) => {
                outLines.push(...serializeListRecursive(nl, ind + 1));
              });
            });
            return outLines;
          };
          const listLines = serializeListRecursive(el, 0);
          if (listLines.length) blocks.push(listLines.join('\n'));
        } else if (el.tagName === 'TABLE') {
          const outTbl = serializeTableBlock(el, '');
          if (outTbl) blocks.push(outTbl);
        } else if (el.querySelector && el.querySelector('ul, ol')) {
          // #13 버그 수정: execCommand('insertUnorderedList')가 <div> 안에 <ul>/<ol>을 감쌀 때 말머리 기호가 사라지지 않도록 보존!
          const subLines = [];
          Array.from(el.childNodes).forEach((cn) => {
            if (cn.nodeType === 1 && (cn.tagName === 'UL' || cn.tagName === 'OL')) {
              const isUl = cn.tagName === 'UL';
              const isCheck = isUl && cn.classList.contains('zed-check-list');
              const isCircle = isUl && cn.classList.contains('zed-ul-circle');
              Array.from(cn.querySelectorAll(':scope > li')).forEach((li, idx) => {
                const cb = li.querySelector(':scope > input[type="checkbox"]');
                const txt = Array.from(li.childNodes)
                  .filter((n) => !(n.nodeType === 1 && n.tagName === 'INPUT'))
                  .map(serializeInlineNode).join('').replace(/\u200B/g, '').trim();
                if (isCheck || cb) subLines.push(`- [${cb?.checked ? 'x' : ' '}] ${txt}`);
                else if (isUl) subLines.push(`${isCircle ? '○' : '-'} ${txt}`);
                else subLines.push(`${idx + 1}. ${txt}`);
              });
            } else {
              const t = serializeInlineNode(cn).replace(/\u200B/g, '').trim();
              if (t) subLines.push(t);
            }
          });
          if (subLines.length) blocks.push(subLines.join('\n'));
        } else {
          const txt = Array.from(el.childNodes).map(serializeInlineNode).join('').replace(/\n+$/, '');
          if (txt.trim() || el.querySelector('img, figure, .zed-yt-card')) blocks.push(txt);
        }
      });
      if (footnoteDefs.length > 0) {
        blocks.push(footnoteDefs.join('\n'));
      }
      return blocks.join('\n\n');
    }

    let previewSyncTimer = null;
    let isSyncingFromPreview = false;

    previewBody.addEventListener('focus', () => {
      const hint = previewBody.querySelector('.zed-empty-hint');
      if (hint) {
        previewBody.innerHTML = '<p><br></p>';
      }
    });

    // Cleanly unwrap <li> into a plain <p> (fixes Backspace & Enter exiting bullet/numbered list in preview!)
    function unwrapListItem(liEl) {
      const listEl = liEl?.parentElement;
      if (!listEl || !['UL', 'OL'].includes(listEl.tagName)) return;
      const p = document.createElement('p');
      while (liEl.firstChild) p.appendChild(liEl.firstChild);
      if (!p.textContent.trim() && !p.querySelector('img, span, button')) {
        p.innerHTML = '<br>';
      }
      const nextLis = [];
      let sib = liEl.nextElementSibling;
      while (sib) { nextLis.push(sib); sib = sib.nextElementSibling; }
      liEl.remove();

      const parent = listEl.parentNode;
      if (nextLis.length > 0) {
        const afterList = listEl.cloneNode(false);
        nextLis.forEach((n) => afterList.appendChild(n));
        parent.insertBefore(p, listEl.nextSibling);
        parent.insertBefore(afterList, p.nextSibling);
      } else {
        parent.insertBefore(p, listEl.nextSibling);
      }
      if (listEl.children.length === 0) listEl.remove();

      const sel = window.getSelection();
      if (sel) {
        const nr = document.createRange();
        nr.setStart(p, 0);
        nr.collapse(true);
        sel.removeAllRanges();
        sel.addRange(nr);
      }
      previewBody.dispatchEvent(new Event('input'));
    }

    // ---- Visual Dotted-Box Equation Studio (Naver/HWP Style — Screenshot 3) ----
    function openVisualEquationStudio({ targetMathEl = null, initialTex = '' } = {}) {
      document.getElementById('zed-veq-modal')?.remove();
      const isEditExisting = Boolean(targetMathEl);
      let isBlockMode = targetMathEl ? targetMathEl.classList.contains('zed-math-block') : true;

      // Visual token model: each token renders true math layout with clickable dotted-box <input> slots!
      const tokens = [];
      let activeSlotEl = null;

      // Seed initial token if editing an existing integral/sum/frac/etc. or raw text
      const seedInitial = (tex) => {
        const t = String(tex || '').trim();
        if (!t) return;
        const intM = t.match(/^\\(int|iint|oint)(?:_\{([^}]*)\}|_([A-Za-z0-9]))?(?:\^\{([^}]*)\}|\^([A-Za-z0-9]))?(.*)$/);
        if (intM) {
          tokens.push({ kind: 'int', sym: intM[1], low: intM[2] ?? intM[3] ?? '', high: intM[4] ?? intM[5] ?? '', body: (intM[6] || '').trim() });
          return;
        }
        const sumM = t.match(/^\\(sum|prod)(?:_\{([^}]*)\}|_([A-Za-z0-9]))?(?:\^\{([^}]*)\}|\^([A-Za-z0-9]))?(.*)$/);
        if (sumM) {
          tokens.push({ kind: 'sum', sym: sumM[1], low: sumM[2] ?? sumM[3] ?? '', high: sumM[4] ?? sumM[5] ?? '', body: (sumM[6] || '').trim() });
          return;
        }
        const fracM = t.match(/^\\frac\{([^}]*)\}\{([^}]*)\}$/);
        if (fracM) {
          tokens.push({ kind: 'frac', num: fracM[1], den: fracM[2] });
          return;
        }
        tokens.push({ kind: 'text', val: t });
      };
      seedInitial(initialTex);
      if (tokens.length === 0) {
        // Immediately activate an editable dotted-box slot on open!
        tokens.push({ kind: 'text', val: '' });
      }

      const tokenToLatex = (tk) => {
        if (tk.kind === 'int') {
          const lo = tk.low ? `_{${tk.low}}` : '_{}';
          const hi = tk.high ? `^{${tk.high}}` : '^{}';
          return `\\${tk.sym || 'int'}${lo}${hi}${tk.body ? ' ' + tk.body : ''}`;
        }
        if (tk.kind === 'sum') {
          const lo = tk.low ? `_{${tk.low}}` : '_{}';
          const hi = tk.high ? `^{${tk.high}}` : '^{}';
          return `\\${tk.sym || 'sum'}${lo}${hi}${tk.body ? ' ' + tk.body : ''}`;
        }
        if (tk.kind === 'lim') {
          return `\\lim_{${tk.low || ''}}${tk.body ? ' ' + tk.body : ''}`;
        }
        if (tk.kind === 'frac') {
          return `\\frac{${tk.num || ''}}{${tk.den || ''}}`;
        }
        if (tk.kind === 'sqrt') {
          return `\\sqrt{${tk.body || ''}}`;
        }
        if (tk.kind === 'subsup') {
          const lo = tk.low ? `_{${tk.low}}` : '';
          const hi = tk.high ? `^{${tk.high}}` : '';
          return `${tk.base || 'x'}${lo}${hi}`;
        }
        if (tk.kind === 'pmatrix') {
          return `\\begin{pmatrix}${tk.a || ''} & ${tk.b || ''} \\\\ ${tk.c || ''} & ${tk.d || ''}\\end{pmatrix}`;
        }
        return tk.val || '';
      };

      const modal = document.createElement('div');
      modal.id = 'zed-veq-modal';
      modal.className = 'modal-overlay';
      modal.style.zIndex = '22000';
      modal.innerHTML = `
        <div class="veq-dialog">
          <div class="veq-header">
            <div class="veq-head-left">
              <strong>∑ 비주얼 수식 편집기</strong>
              <span class="veq-head-sub">점선 네모박스(□)를 클릭해 숫자·문자를 바로 입력하세요 (Tab으로 다음 칸 이동)</span>
            </div>
            <button type="button" class="icon-btn-sm" id="veq-close">✕</button>
          </div>

          <!-- Row 1: Visual Math Structure Templates (like HWP / Naver Equation Editor) -->
          <div class="veq-tpl-row">
            <button type="button" class="veq-tpl-btn" data-veq-add="frac" title="분수 (□/□)">
              <span class="veq-ico-frac"><i>□</i><hr><i>□</i></span><span>분수</span>
            </button>
            <button type="button" class="veq-tpl-btn" data-veq-add="sqrt" title="제곱근 (√□)">
              <span class="veq-ico-lg">√□</span><span>제곱근</span>
            </button>
            <button type="button" class="veq-tpl-btn" data-veq-add="subsup" title="위·아래첨자">
              <span class="veq-ico-lg">□<sup>□</sup><sub>□</sub></span><span>첨자</span>
            </button>
            <button type="button" class="veq-tpl-btn is-hi" data-veq-add="int" title="정적분 / 부정적분 (위·아래 네모박스)">
              <span class="veq-ico-lg">∫<sup>□</sup><sub>□</sub></span><span>적분</span>
            </button>
            <button type="button" class="veq-tpl-btn is-hi" data-veq-add="sum" title="시그마 합 (위·아래 네모박스)">
              <span class="veq-ico-lg">∑<sup>□</sup><sub>□</sub></span><span>시그마</span>
            </button>
            <button type="button" class="veq-tpl-btn" data-veq-add="lim" title="극한 (lim)">
              <span class="veq-ico-lg">lim<sub>□</sub></span><span>극한</span>
            </button>
            <button type="button" class="veq-tpl-btn" data-veq-add="pmatrix" title="2×2 행렬">
              <span class="veq-ico-lg">(⊞)</span><span>2×2 행렬</span>
            </button>
            <button type="button" class="veq-tpl-btn" data-veq-add="text" title="일반 문자/식 추가">
              <span class="veq-ico-lg">x</span><span>문자</span>
            </button>
          </div>

          <!-- Row 2: Operators & Greek Symbols -->
          <div class="veq-sym-row">
            ${['+', '-', '=', '\\times', '\\div', '\\pm', '\\leq', '\\geq', '\\neq', '\\infty', '\\to', '\\cap', '\\cup', '\\alpha', '\\beta', '\\gamma', '\\theta', '\\lambda', '\\pi', '\\sigma', '\\omega', '\\partial', '\\nabla'].map((sym) => {
              const dispMap = {
                '\\times': '×', '\\div': '÷', '\\pm': '±', '\\leq': '≤', '\\geq': '≥', '\\neq': '≠',
                '\\infty': '∞', '\\to': '→', '\\cap': '∩', '\\cup': '∪',
                '\\alpha': 'α', '\\beta': 'β', '\\gamma': 'γ', '\\theta': 'θ', '\\lambda': 'λ',
                '\\pi': 'π', '\\sigma': 'σ', '\\omega': 'ω', '\\partial': '∂', '\\nabla': '∇'
              };
              return `<button type="button" class="veq-sym-btn" data-veq-sym="${esc(sym)}">${dispMap[sym] || sym}</button>`;
            }).join('')}
          </div>

          <!-- Action Bar -->
          <div class="veq-subbar">
            <div style="display:flex; align-items:center; gap:6px;">
              <button type="button" class="veq-mode-pill${isBlockMode ? ' active' : ''}" data-veq-display="block">중앙 블록 ($$...$$)</button>
              <button type="button" class="veq-mode-pill${!isBlockMode ? ' active' : ''}" data-veq-display="inline">문장 안 ($...$)</button>
            </div>
            <div style="display:flex; align-items:center; gap:6px;">
              <button type="button" class="veq-act-btn" id="veq-pop-last">⌫ 마지막 항목 삭제</button>
              <button type="button" class="veq-act-btn" id="veq-clear">초기화</button>
            </div>
          </div>

          <!-- Center Visual Dotted-Box Canvas -->
          <div class="veq-canvas" id="veq-canvas"></div>

          <!-- Bottom Live LaTeX Code Bar -->
          <div class="veq-latex-bar">
            <span class="veq-latex-lbl">LaTeX</span>
            <input type="text" id="veq-latex-inp" class="veq-latex-inp" placeholder="위 템플릿을 누르거나 직접 LaTeX를 입력하세요...">
          </div>

          <div class="veq-footer">
            <button type="button" class="btn btn-secondary btn-sm" id="veq-cancel">취소</button>
            <button type="button" class="btn btn-ai btn-sm" id="veq-insert">${isEditExisting ? '✓ 수식 적용' : '✓ 문서에 수식 삽입'}</button>
          </div>
        </div>
      `;
      document.body.appendChild(modal);

      const canvasEl = modal.querySelector('#veq-canvas');
      const latexInp = modal.querySelector('#veq-latex-inp');
      let manualLatexDirty = false;

      const syncLatexFromTokens = () => {
        const tex = tokens.map(tokenToLatex).filter(Boolean).join(' ').trim();
        if (latexInp) latexInp.value = tex;
        manualLatexDirty = false;
      };

      const makeSlot = (tk, field, placeholder = '', extraCls = '') => {
        const inp = document.createElement('input');
        inp.type = 'text';
        inp.className = `veq-slot${extraCls ? ' ' + extraCls : ''}${tk[field] ? ' has-val' : ''}`;
        inp.value = tk[field] || '';
        inp.placeholder = placeholder;
        inp.size = Math.max(1, (tk[field] || '').length + 1);
        inp.addEventListener('focus', () => { activeSlotEl = { inp, tk, field }; });
        inp.addEventListener('input', () => {
          tk[field] = inp.value;
          inp.size = Math.max(1, inp.value.length + 1);
          inp.classList.toggle('has-val', Boolean(inp.value.trim()));
          syncLatexFromTokens();
        });
        return inp;
      };

      const renderCanvas = (focusLastToken = false) => {
        canvasEl.innerHTML = '';
        if (tokens.length === 0) {
          const hint = document.createElement('div');
          hint.className = 'veq-empty-hint';
          hint.textContent = '위에서 [∫ 적분], [∑ 시그마], [분수], [행렬] 등을 클릭하면 점선 입력 박스가 생성됩니다.';
          canvasEl.appendChild(hint);
          syncLatexFromTokens();
          return;
        }
        let lastCreatedFirstSlot = null;
        tokens.forEach((tk, idx) => {
          const wrap = document.createElement('span');
          wrap.className = `veq-node veq-kind-${tk.kind}`;
          let firstSlot = null;

          if (tk.kind === 'int' || tk.kind === 'sum') {
            const opBox = document.createElement('span');
            opBox.className = 'veq-bigop-box';
            const sym = document.createElement('span');
            sym.className = 'veq-bigop-sym';
            sym.textContent = tk.kind === 'int' ? '∫' : '∑';
            const limCol = document.createElement('span');
            limCol.className = 'veq-lim-col';
            const hiInp = makeSlot(tk, 'high', '', 'is-lim');
            const loInp = makeSlot(tk, 'low', '', 'is-lim');
            limCol.appendChild(hiInp);
            limCol.appendChild(loInp);
            if (tk.kind === 'sum') {
              // Stack upper above ∑ and lower below ∑ (just like Screenshot 3!)
              const stack = document.createElement('span');
              stack.className = 'veq-sum-stack';
              stack.appendChild(hiInp);
              stack.appendChild(sym);
              stack.appendChild(loInp);
              opBox.appendChild(stack);
            } else {
              opBox.appendChild(sym);
              opBox.appendChild(limCol);
            }
            const bodyInp = makeSlot(tk, 'body', '', 'is-body');
            wrap.appendChild(opBox);
            wrap.appendChild(bodyInp);
            firstSlot = loInp;
          } else if (tk.kind === 'lim') {
            const stack = document.createElement('span');
            stack.className = 'veq-sum-stack';
            const sym = document.createElement('span');
            sym.className = 'veq-lim-word';
            sym.textContent = 'lim';
            const loInp = makeSlot(tk, 'low', '', 'is-lim');
            stack.appendChild(sym);
            stack.appendChild(loInp);
            const bodyInp = makeSlot(tk, 'body', '', 'is-body');
            wrap.appendChild(stack);
            wrap.appendChild(bodyInp);
            firstSlot = loInp;
          } else if (tk.kind === 'frac') {
            const fBox = document.createElement('span');
            fBox.className = 'veq-frac-box';
            const numInp = makeSlot(tk, 'num', '', 'is-frac');
            const bar = document.createElement('span');
            bar.className = 'veq-frac-bar';
            const denInp = makeSlot(tk, 'den', '', 'is-frac');
            fBox.appendChild(numInp);
            fBox.appendChild(bar);
            fBox.appendChild(denInp);
            wrap.appendChild(fBox);
            firstSlot = numInp;
          } else if (tk.kind === 'sqrt') {
            const sBox = document.createElement('span');
            sBox.className = 'veq-sqrt-box';
            const rad = document.createElement('span');
            rad.className = 'veq-sqrt-sym';
            rad.textContent = '√';
            const bodyInp = makeSlot(tk, 'body', '', 'is-rad');
            sBox.appendChild(rad);
            sBox.appendChild(bodyInp);
            wrap.appendChild(sBox);
            firstSlot = bodyInp;
          } else if (tk.kind === 'subsup') {
            const baseInp = makeSlot(tk, 'base', '', 'is-body');
            const limCol = document.createElement('span');
            limCol.className = 'veq-lim-col';
            const hiInp = makeSlot(tk, 'high', '', 'is-lim');
            const loInp = makeSlot(tk, 'low', '', 'is-lim');
            limCol.appendChild(hiInp);
            limCol.appendChild(loInp);
            wrap.appendChild(baseInp);
            wrap.appendChild(limCol);
            firstSlot = baseInp;
          } else if (tk.kind === 'pmatrix') {
            const mBox = document.createElement('span');
            mBox.className = 'veq-mat-box';
            const lp = document.createElement('span'); lp.className = 'veq-mat-paren'; lp.textContent = '(';
            const rp = document.createElement('span'); rp.className = 'veq-mat-paren'; rp.textContent = ')';
            const grid = document.createElement('span'); grid.className = 'veq-mat-grid';
            const aI = makeSlot(tk, 'a', '', 'is-mat');
            const bI = makeSlot(tk, 'b', '', 'is-mat');
            const cI = makeSlot(tk, 'c', '', 'is-mat');
            const dI = makeSlot(tk, 'd', '', 'is-mat');
            grid.append(aI, bI, cI, dI);
            mBox.append(lp, grid, rp);
            wrap.appendChild(mBox);
            firstSlot = aI;
          } else {
            const txtInp = makeSlot(tk, 'val', '', 'is-body');
            wrap.appendChild(txtInp);
            firstSlot = txtInp;
          }

          canvasEl.appendChild(wrap);
          if (idx === tokens.length - 1) lastCreatedFirstSlot = firstSlot;
        });

        syncLatexFromTokens();
        if (focusLastToken && lastCreatedFirstSlot) {
          setTimeout(() => lastCreatedFirstSlot.focus(), 10);
        }
      };

      const addTemplate = (kind) => {
        if (kind === 'int') tokens.push({ kind: 'int', sym: 'int', low: '', high: '', body: '' });
        else if (kind === 'sum') tokens.push({ kind: 'sum', sym: 'sum', low: '', high: '', body: '' });
        else if (kind === 'lim') tokens.push({ kind: 'lim', low: '', body: '' });
        else if (kind === 'frac') tokens.push({ kind: 'frac', num: '', den: '' });
        else if (kind === 'sqrt') tokens.push({ kind: 'sqrt', body: '' });
        else if (kind === 'subsup') tokens.push({ kind: 'subsup', base: '', low: '', high: '' });
        else if (kind === 'pmatrix') tokens.push({ kind: 'pmatrix', a: '', b: '', c: '', d: '' });
        else tokens.push({ kind: 'text', val: '' });
        renderCanvas(true);
      };

      modal.querySelectorAll('[data-veq-add]').forEach((b) => {
        b.addEventListener('click', () => addTemplate(b.dataset.veqAdd));
      });
      modal.querySelectorAll('[data-veq-sym]').forEach((b) => {
        b.addEventListener('click', () => {
          const sym = b.dataset.veqSym;
          if (activeSlotEl && document.body.contains(activeSlotEl.inp)) {
            const { inp, tk, field } = activeSlotEl;
            const pos = inp.selectionStart ?? inp.value.length;
            inp.value = inp.value.slice(0, pos) + sym + inp.value.slice(inp.selectionEnd ?? pos);
            tk[field] = inp.value;
            inp.size = Math.max(1, inp.value.length + 1);
            inp.classList.toggle('has-val', Boolean(inp.value.trim()));
            syncLatexFromTokens();
            inp.focus();
          } else {
            tokens.push({ kind: 'text', val: sym });
            renderCanvas(true);
          }
        });
      });
      modal.querySelectorAll('[data-veq-display]').forEach((b) => {
        b.addEventListener('click', () => {
          isBlockMode = b.dataset.veqDisplay === 'block';
          modal.querySelectorAll('[data-veq-display]').forEach((x) => x.classList.toggle('active', x === b));
        });
      });
      modal.querySelector('#veq-pop-last')?.addEventListener('click', () => {
        tokens.pop();
        renderCanvas(false);
      });
      modal.querySelector('#veq-clear')?.addEventListener('click', () => {
        tokens.length = 0;
        renderCanvas(false);
      });
      latexInp?.addEventListener('input', () => { manualLatexDirty = true; });

      const closeM = () => modal.remove();
      modal.querySelector('#veq-close')?.addEventListener('click', closeM);
      modal.querySelector('#veq-cancel')?.addEventListener('click', closeM);
      modal.addEventListener('click', (e) => { if (e.target === modal) closeM(); });

      const commitEquation = () => {
        const finalTex = String(manualLatexDirty ? latexInp.value : tokens.map(tokenToLatex).filter(Boolean).join(' ')).trim();
        if (!finalTex) { onToast('수식을 입력해 주세요.'); return; }
        if (targetMathEl) {
          targetMathEl.dataset.rawTex = finalTex;
          targetMathEl.innerHTML = global.BrainMarkdown ? global.BrainMarkdown.renderLatexToHtml(finalTex, targetMathEl.classList.contains('zed-math-block')) : esc(finalTex);
          previewBody.dispatchEvent(new Event('input'));
        } else if (mode === 'view' || document.activeElement === previewBody) {
          previewBody.focus();
          const sel = window.getSelection();
          let range = (sel && sel.rangeCount > 0 && previewBody.contains(sel.getRangeAt(0).commonAncestorContainer))
            ? sel.getRangeAt(0)
            : null;
          if (!range) {
            const lastP = document.createElement('p');
            lastP.innerHTML = '<br>';
            const fnSec = previewBody.querySelector('.zed-footnotes-sec');
            if (fnSec) previewBody.insertBefore(lastP, fnSec);
            else previewBody.appendChild(lastP);
            range = document.createRange();
            range.selectNodeContents(lastP);
            range.collapse(true);
          }
          if (isBlockMode) {
            const blk = document.createElement('div');
            blk.className = 'zed-math-block';
            blk.contentEditable = 'false';
            blk.dataset.rawTex = finalTex;
            blk.innerHTML = global.BrainMarkdown ? global.BrainMarkdown.renderLatexToHtml(finalTex, true) : esc(finalTex);
            const nextP = document.createElement('p');
            nextP.innerHTML = '<br>';
            const fnSec = previewBody.querySelector('.zed-footnotes-sec');
            const anchorBlk = range.startContainer.nodeType === 1
              ? range.startContainer.closest('p, div, h1, h2, h3, h4, ul, ol, blockquote')
              : range.startContainer.parentElement?.closest('p, div, h1, h2, h3, h4, ul, ol, blockquote');
            if (anchorBlk && anchorBlk.parentNode === previewBody && anchorBlk !== fnSec) {
              anchorBlk.after(blk, nextP);
            } else if (fnSec) {
              previewBody.insertBefore(blk, fnSec);
              previewBody.insertBefore(nextP, fnSec);
            } else {
              previewBody.append(blk, nextP);
            }
            const nr = document.createRange();
            nr.selectNodeContents(nextP);
            nr.collapse(true);
            sel.removeAllRanges();
            sel.addRange(nr);
          } else {
            const span = document.createElement('span');
            span.className = 'zed-math-inline';
            span.contentEditable = 'false';
            span.dataset.rawTex = finalTex;
            span.innerHTML = global.BrainMarkdown ? global.BrainMarkdown.renderLatexToHtml(finalTex, false) : esc(finalTex);
            const afterTxt = document.createTextNode('\u00A0');
            range.deleteContents();
            range.insertNode(afterTxt);
            range.insertNode(span);
            const nr = document.createRange();
            nr.setStart(afterTxt, 1);
            nr.collapse(true);
            sel.removeAllRanges();
            sel.addRange(nr);
          }
          previewBody.dispatchEvent(new Event('input'));
        } else {
          const wrapped = isBlockMode ? `\n$$\n${finalTex}\n$$\n\n` : `$${finalTex}$ `;
          const s = ta.selectionStart, en = ta.selectionEnd;
          ta.value = ta.value.slice(0, s) + wrapped + ta.value.slice(en);
          ta.setSelectionRange(s + wrapped.length, s + wrapped.length);
          handleInput();
          onSave(ta.value, true);
        }
        closeM();
      };
      modal.querySelector('#veq-insert')?.addEventListener('click', commitEquation);
      modal.addEventListener('keydown', (ev) => {
        if ((ev.ctrlKey || ev.metaKey) && ev.key === 'Enter') { ev.preventDefault(); commitEquation(); }
        if (ev.key === 'Escape') { ev.preventDefault(); closeM(); }
      });

      renderCanvas(tokens.length > 0);
    }

    // Floating Visual Dotted-Box Math Popover (Click ∫ / ∑ / any equation in preview to fill □ boxes directly!)
    function openMathEditPopover(mathEl) {
      root.querySelector('.zed-math-pop')?.remove();
      const rawTex = String(mathEl.dataset.rawTex || '');
      const isDisplay = mathEl.classList.contains('zed-math-block');

      const opM = rawTex.match(/^\\(int|iint|oint|sum|prod|lim)(?:_\{([^}]*)\}|_([A-Za-z0-9]))?(?:\^\{([^}]*)\}|\^([A-Za-z0-9]))?([\s\S]*)$/);
      const isBigOp = Boolean(opM);
      const opCmd = opM ? opM[1] : '';
      const opSymMap = { int: '∫', iint: '∬', oint: '∮', sum: '∑', prod: '∏', lim: 'lim' };
      const curSub = opM ? (opM[2] ?? opM[3] ?? '') : ((rawTex.match(/_\{([^}]*)\}|_([A-Za-z0-9])/) || [])[1] ?? (rawTex.match(/_([A-Za-z0-9])/) || [])[1] ?? '');
      const curSup = opM ? (opM[4] ?? opM[5] ?? '') : ((rawTex.match(/\^\{([^}]*)\}|\^([A-Za-z0-9])/) || [])[1] ?? (rawTex.match(/\^([A-Za-z0-9])/) || [])[1] ?? '');
      const curBody = opM ? String(opM[6] || '').trim() : '';

      const pop = document.createElement('div');
      pop.className = 'zed-math-pop';
      pop.innerHTML = `
        <div class="zed-mp-head">
          <span>∑ 점선박스(□) 바로 입력</span>
          <div style="display:flex; align-items:center; gap:4px;">
            <button type="button" class="zed-mini-btn" data-mp-studio="1" style="padding:2px 7px; font-size:0.7rem;" title="전체 수식편집기 열기">✨ 수식편집기</button>
            <button type="button" class="zed-mp-close" data-mp-close="1">✕</button>
          </div>
        </div>
        <div class="zed-mp-visual-box">
          ${isBigOp ? `
            <span class="veq-bigop-box">
              ${opCmd === 'sum' || opCmd === 'prod' || opCmd === 'lim'
                ? `<span class="veq-sum-stack">
                     ${opCmd !== 'lim' ? `<input type="text" class="veq-slot is-lim" data-mp-sup="1" value="${esc(curSup)}" placeholder="위">` : ''}
                     <span class="veq-bigop-sym">${opSymMap[opCmd] || '∑'}</span>
                     <input type="text" class="veq-slot is-lim" data-mp-sub="1" value="${esc(curSub)}" placeholder="아래">
                   </span>`
                : `<span class="veq-bigop-sym">${opSymMap[opCmd] || '∫'}</span>
                   <span class="veq-lim-col">
                     <input type="text" class="veq-slot is-lim" data-mp-sup="1" value="${esc(curSup)}" placeholder="위">
                     <input type="text" class="veq-slot is-lim" data-mp-sub="1" value="${esc(curSub)}" placeholder="아래">
                   </span>`}
            </span>
            <input type="text" class="veq-slot is-body" data-mp-body="1" value="${esc(curBody)}" placeholder="f(x) dx" style="min-width:74px;">
          ` : `
            <div class="zed-mp-row-2" style="width:100%;">
              <label><span>아래첨자 (_{ })</span><input type="text" class="zed-mp-inp" data-mp-sub="1" value="${esc(curSub)}" placeholder="예: 0, i=1"></label>
              <label><span>위첨자 (^{ })</span><input type="text" class="zed-mp-inp" data-mp-sup="1" value="${esc(curSup)}" placeholder="예: \\infty, n, 2"></label>
            </div>
          `}
        </div>
        <label class="zed-mp-full">
          <span>LaTeX 원문</span>
          <input type="text" class="zed-mp-inp" data-mp-tex="1" value="${esc(rawTex)}">
        </label>
        <div class="zed-mp-foot">
          <button type="button" class="zed-mini-btn" data-mp-close="1">취소</button>
          <button type="button" class="zed-mini-btn is-primary" data-mp-apply="1">적용</button>
        </div>
      `;
      previewScroll.appendChild(pop);

      const mRect = mathEl.getBoundingClientRect();
      const sRect = previewScroll.getBoundingClientRect();
      const left = Math.max(10, Math.min(previewScroll.clientWidth - 310, mRect.left - sRect.left + previewScroll.scrollLeft));
      const top = mRect.bottom - sRect.top + previewScroll.scrollTop + 6;
      pop.style.left = `${left}px`;
      pop.style.top = `${top}px`;

      const subInp = pop.querySelector('[data-mp-sub]');
      const supInp = pop.querySelector('[data-mp-sup]');
      const bodyInp = pop.querySelector('[data-mp-body]');
      const texInp = pop.querySelector('[data-mp-tex]');

      const syncSubSupToTex = () => {
        const sVal = (subInp?.value || '').trim();
        const uVal = (supInp?.value || '').trim();
        const bVal = (bodyInp?.value || '').trim();
        const subPart = sVal ? `_{${sVal}}` : '';
        const supPart = uVal ? `^{${uVal}}` : '';
        if (isBigOp) {
          texInp.value = `\\${opCmd}${subPart}${supPart}${bVal ? ' ' + bVal : ''}`;
        } else {
          let base = (texInp.value || rawTex).replace(/_\{[^}]*\}|_[A-Za-z0-9]/, '').replace(/\^\{[^}]*\}|\^[A-Za-z0-9]/, '');
          texInp.value = `${base}${subPart}${supPart}`;
        }
      };
      subInp?.addEventListener('input', syncSubSupToTex);
      supInp?.addEventListener('input', syncSubSupToTex);
      bodyInp?.addEventListener('input', syncSubSupToTex);

      const applyMath = () => {
        const nextTex = String(texInp.value || '').trim();
        if (nextTex) {
          mathEl.dataset.rawTex = nextTex;
          mathEl.innerHTML = global.BrainMarkdown ? global.BrainMarkdown.renderLatexToHtml(nextTex, isDisplay) : esc(nextTex);
          previewBody.dispatchEvent(new Event('input'));
        }
        pop.remove();
      };
      pop.querySelector('[data-mp-studio]')?.addEventListener('click', () => {
        const cur = String(texInp.value || rawTex);
        pop.remove();
        openVisualEquationStudio({ targetMathEl: mathEl, initialTex: cur });
      });
      pop.querySelector('[data-mp-apply]')?.addEventListener('click', applyMath);
      pop.querySelectorAll('[data-mp-close]').forEach((b) => b.addEventListener('click', () => pop.remove()));
      pop.querySelectorAll('input').forEach((inp) => {
        inp.addEventListener('keydown', (ev) => {
          if (ev.key === 'Enter') { ev.preventDefault(); applyMath(); }
          if (ev.key === 'Escape') { ev.preventDefault(); pop.remove(); }
        });
      });
      (subInp || supInp)?.focus();
    }

    previewBody.addEventListener('keydown', (e) => {
      // Ctrl+B bold inside editable preview
      if ((e.ctrlKey || e.metaKey) && e.key.toLowerCase() === 'b') {
        e.preventDefault();
        document.execCommand('bold');
        previewBody.dispatchEvent(new Event('input'));
        return;
      }

      // Handle autocomplete navigation in preview
      if (acState && acState.source === 'preview' && acState.items.length > 0) {
        if (e.key === 'ArrowDown') { e.preventDefault(); acState.selIdx = (acState.selIdx + 1) % acState.items.length; renderAc(); return; }
        if (e.key === 'ArrowUp') { e.preventDefault(); acState.selIdx = (acState.selIdx - 1 + acState.items.length) % acState.items.length; renderAc(); return; }
        if (e.key === 'Enter' || e.key === 'Tab') { e.preventDefault(); applyAcItem(acState.items[acState.selIdx]); return; }
        if (e.key === 'Escape') { e.preventDefault(); hideAc(); return; }
      }

      const sel = window.getSelection();
      if (!sel || !sel.rangeCount) return;
      const range = sel.getRangeAt(0);
      const anchorEl = range.startContainer.nodeType === 3 ? range.startContainer.parentElement : range.startContainer;
      const liEl = anchorEl?.closest?.('li');

      // Exit bullet/numbered mode cleanly on Backspace at start of <li> OR Enter on empty <li>
      if (liEl && previewBody.contains(liEl)) {
        const liText = (liEl.textContent || '').replace(/\u200B/g, '').trim();
        const isAtStart = range.collapsed && range.startOffset === 0 && (
          range.startContainer === liEl ||
          range.startContainer === liEl.firstChild ||
          (liEl.firstChild && range.startContainer.parentNode === liEl && !range.startContainer.previousSibling)
        );
        if (e.key === 'Backspace' && (isAtStart || liText === '')) {
          e.preventDefault();
          unwrapListItem(liEl);
          return;
        }
        if (e.key === 'Enter' && !e.shiftKey && liText === '') {
          e.preventDefault();
          unwrapListItem(liEl);
          return;
        }
      }

      // Immediate "- ", "#1/#2/#3/#4 ", and "\command" live conversion on Space in preview!
      if (e.key === ' ' && range.collapsed && range.startContainer.nodeType === 3) {
        const textNode = range.startContainer;
        const before = (textNode.nodeValue || '').slice(0, range.startOffset);
        // 0) "#1", "#2", "#3", "#4" + Space -> Heading H1..H4!
        const hNumM = before.match(/^\s*#([1-4])$/);
        if (hNumM) {
          e.preventDefault();
          const lv = Number(hNumM[1]);
          const rest = (textNode.nodeValue || '').slice(range.startOffset);
          const blockEl = anchorEl?.closest?.('p, div, h1, h2, h3, h4') || textNode.parentElement;
          const hEl = document.createElement(`h${lv}`);
          hEl.textContent = rest || '\u200B';
          if (blockEl && blockEl !== previewBody && blockEl.parentNode === previewBody) {
            previewBody.replaceChild(hEl, blockEl);
          } else {
            previewBody.appendChild(hEl);
          }
          const nr = document.createRange();
          nr.setStart(hEl.firstChild || hEl, rest ? 0 : 1);
          nr.collapse(true);
          sel.removeAllRanges();
          sel.addRange(nr);
          previewBody.dispatchEvent(new Event('input'));
          return;
        }
        // 0) "[]" or "[ ]" + Space -> interactive checkbox list (#12)
        if (/^\s*\[\s*\]$/.test(before) && !liEl) {
          e.preventDefault();
          const rest = (textNode.nodeValue || '').slice(range.startOffset);
          const blockEl = anchorEl?.closest?.('p, div') || textNode.parentElement;
          const ul = document.createElement('ul');
          ul.className = 'zed-check-list';
          const newLi = document.createElement('li');
          newLi.className = 'zed-check-li';
          const cb = document.createElement('input');
          cb.type = 'checkbox';
          cb.className = 'zed-chk-box';
          cb.contentEditable = 'false';
          const sp = document.createElement('span');
          sp.textContent = rest || '\u200B';
          newLi.appendChild(cb);
          newLi.appendChild(sp);
          ul.appendChild(newLi);
          if (blockEl && blockEl !== previewBody && blockEl.parentNode === previewBody) {
            previewBody.replaceChild(ul, blockEl);
          } else {
            previewBody.appendChild(ul);
          }
          const nr = document.createRange();
          nr.setStart(sp.firstChild || sp, rest ? 0 : 1);
          nr.collapse(true);
          sel.removeAllRanges();
          sel.addRange(nr);
          previewBody.dispatchEvent(new Event('input'));
          return;
        }
        // 1) "-" or "○" + Space -> bullet / circle list, AND "1." / "1)" / "가." / "i." + Space -> auto numbered list!
        if (/^\s*-$/.test(before) && !liEl) {
          e.preventDefault();
          textNode.nodeValue = (textNode.nodeValue || '').slice(range.startOffset);
          document.execCommand('insertUnorderedList');
          previewBody.dispatchEvent(new Event('input'));
          return;
        }
        const autoListSpec = !liEl && (
          /^\s*○$/.test(before) ? { tag: 'ul', cls: 'zed-ul-circle' } :
          /^\s*1\.$/.test(before) ? { tag: 'ol', cls: 'zed-ol-dec' } :
          /^\s*1\)$/.test(before) ? { tag: 'ol', cls: 'zed-ol-paren' } :
          /^\s*가\.$/.test(before) ? { tag: 'ol', cls: 'zed-ol-hangul' } :
          /^\s*i\.$/i.test(before) ? { tag: 'ol', cls: 'zed-ol-roman' } : null
        );
        if (autoListSpec) {
          e.preventDefault();
          const rest = (textNode.nodeValue || '').slice(range.startOffset);
          const blockEl = anchorEl?.closest?.('p, div') || textNode.parentElement;
          const listEl = document.createElement(autoListSpec.tag);
          listEl.className = autoListSpec.cls;
          const newLi = document.createElement('li');
          newLi.textContent = rest || '\u200B';
          listEl.appendChild(newLi);
          if (blockEl && blockEl !== previewBody && blockEl.parentNode === previewBody) {
            previewBody.replaceChild(listEl, blockEl);
          } else {
            previewBody.appendChild(listEl);
          }
          const nr = document.createRange();
          nr.setStart(newLi.firstChild || newLi, rest ? 0 : 1);
          nr.collapse(true);
          sel.removeAllRanges();
          sel.addRange(nr);
          previewBody.dispatchEvent(new Event('input'));
          return;
        }
        // 2) "\latexCmd" + Space -> immediate live rendered inline math!
        const texM = before.match(/(\\[A-Za-z]+(?:_\{[^}]*\}|\^\{[^}]*\}|\{[^}]*\})*)$/);
        if (texM) {
          e.preventDefault();
          const rawTex = texM[1];
          const prefix = before.slice(0, before.length - rawTex.length);
          const suffix = (textNode.nodeValue || '').slice(range.startOffset);
          const span = document.createElement('span');
          span.className = 'zed-math-inline';
          span.contentEditable = 'false';
          span.dataset.rawTex = rawTex;
          span.innerHTML = global.BrainMarkdown ? global.BrainMarkdown.renderLatexToHtml(rawTex, false) : esc(rawTex);
          const parent = textNode.parentNode;
          if (parent) {
            if (prefix) parent.insertBefore(document.createTextNode(prefix), textNode);
            parent.insertBefore(span, textNode);
            const afterNode = document.createTextNode('\u00A0' + suffix);
            parent.insertBefore(afterNode, textNode);
            parent.removeChild(textNode);
            const nr = document.createRange();
            nr.setStart(afterNode, 1);
            nr.collapse(true);
            sel.removeAllRanges();
            sel.addRange(nr);
            previewBody.dispatchEvent(new Event('input'));
          }
          return;
        }
      }
    });

    function syncCoreAndTitle(mdText) {
      const s = String(mdText || '');
      if (item) {
        const coreM = s.match(/:::core\s*\n([\s\S]*?)\n:::/i);
        if (coreM) {
          const nextCore = coreM[1].trim();
          if (nextCore !== (item.wikiCoreSummary || '')) {
            item.wikiCoreSummary = nextCore;
          }
        }
        const h1M = s.match(/^#\s+([^\n#][^\n]*)$/m);
        if (h1M) {
          const cleanH1 = h1M[1].replace(/[*`~]/g, '').trim();
          const curBase = String(item.name || '').replace(/\.md$/i, '').trim();
          if (cleanH1 && cleanH1 !== curBase) {
            item.name = cleanH1.endsWith('.md') ? cleanH1 : `${cleanH1}.md`;
            if (typeof options.onRenameTitle === 'function') options.onRenameTitle(item.name);
          }
        }
      }
    }

    previewBody.addEventListener('input', () => {
      checkPreviewAutocomplete();
      if (previewSyncTimer) clearTimeout(previewSyncTimer);
      previewSyncTimer = setTimeout(() => {
        isSyncingFromPreview = true;
        const nextMd = domToMarkdown(previewBody);
        ta.value = nextMd;
        syncCoreAndTitle(nextMd);
        updateGutter();
        updateStatus();
        stSave.textContent = '수정됨 · 저장 시 동기화';
        if (saveTimer) clearTimeout(saveTimer);
        saveTimer = setTimeout(() => {
          onSave(ta.value, true);
          stSave.textContent = '로컬 저장 · 저장 시 동기화';
        }, 650);
        isSyncingFromPreview = false;
      }, 180);
    });

    // Delegated click handler on previewBody (works immediately for freshly inserted math, YouTube, xref, wiki, cards, albums!)
    let pendingAlbumSlotTarget = null;
    const albumInp = $r('album-inp');
    previewBody.addEventListener('click', (ev) => {
      const target = ev.target;
      if (!target || !target.closest) return;

      // 1) Math inline/block click -> immediately open dotted-box popover!
      const mathEl = target.closest('.zed-math-inline, .zed-math-block');
      if (mathEl) {
        ev.stopPropagation();
        openMathEditPopover(mathEl);
        return;
      }

      // 2) YouTube inline play button / thumbnail -> swap to live playable YouTube iframe!
      const ytBtn = target.closest('[data-yt-play]');
      if (ytBtn) {
        ev.stopPropagation();
        const vid = ytBtn.dataset.ytPlay;
        const card = ytBtn.closest('.zed-yt-card');
        const stage = card?.querySelector(`[data-yt-stage="${vid}"]`);
        if (stage && vid) {
          stage.innerHTML = `<iframe class="zed-yt-iframe" src="https://www.youtube.com/embed/${encodeURIComponent(vid)}?autoplay=1" allow="accelerometer; autoplay; clipboard-write; encrypted-media; gyroscope; picture-in-picture" allowfullscreen></iframe>`;
        }
        return;
      }

      // 3) Cross-reference (@@@그림 / @@@표) blue link -> scroll & pulse target or jump to Wiki doc!
      const xrefBtn = target.closest('[data-zed-xref]');
      if (xrefBtn) {
        ev.stopPropagation();
        const rawRef = String(xrefBtn.dataset.zedXref || '').trim();
        let targetDocTitle = '';
        let targetLabel = rawRef;
        if (rawRef.includes('::')) {
          const parts = rawRef.split('::');
          targetDocTitle = parts[0].trim();
          targetLabel = parts.slice(1).join('::').trim();
        }
        const curTitle = String(item?.name || '').replace(/\.md$/i, '').trim();
        if (targetDocTitle && targetDocTitle !== curTitle) {
          onOpenWiki(targetDocTitle);
          onToast(`🔖 "${targetDocTitle}" 문서의 [${targetLabel}]로 이동했습니다.`);
          return;
        }
        const figM = targetLabel.match(/^그림\s*(\d+)/);
        const tblM = targetLabel.match(/^표\s*(\d+)/);
        let hit = null;
        if (figM) hit = previewBody.querySelector(`.zed-fig[data-fig-num="${figM[1]}"]`);
        else if (tblM) hit = previewBody.querySelector(`.zed-tbl-block[data-tbl-num="${tblM[1]}"]`);
        if (hit) {
          hit.scrollIntoView({ behavior: 'smooth', block: 'center' });
          hit.classList.add('is-xref-pulse');
          setTimeout(() => hit.classList.remove('is-xref-pulse'), 1400);
        } else {
          onToast(`"${targetLabel}" 대상을 현재 문서에서 찾지 못했습니다.`);
        }
        return;
      }

      // 4) @Project & @@Card links
      const projBtn = target.closest('[data-zed-proj]');
      if (projBtn) {
        ev.stopPropagation();
        const pName = String(projBtn.dataset.zedProj || '').trim().toLowerCase();
        const projs = global.BrainStore?.getParaEntities?.('project') || [];
        const hit = projs.find((p) => String(p.name || '').trim().toLowerCase() === pName)
          || projs.find((p) => String(p.name || '').trim().toLowerCase().includes(pName));
        if (hit && global.BrainParaDashboard?.openProjectDetail) {
          global.BrainParaDashboard.openProjectDetail(hit.id);
        } else {
          onToast(`🚀 프로젝트 "${projBtn.dataset.zedProj}"을(를) 찾지 못했습니다.`);
        }
        return;
      }
      const wikiBtn = target.closest('[data-zed-wiki]');
      if (wikiBtn) {
        ev.stopPropagation();
        onOpenWiki(wikiBtn.dataset.zedWiki);
        return;
      }
      const cardBtn = target.closest('[data-zed-card]');
      if (cardBtn) {
        ev.stopPropagation();
        const t = String(cardBtn.dataset.zedCard || '').trim().toLowerCase();
        if (global.BrainStore) {
          const allDocs = global.BrainStore.collectAllNodes(global.BrainStore.state.fileSystem).filter((n) => n && n.type === 'doc');
          const found = allDocs.find((d) => String(d.name || '').replace(/\.md$/i, '').trim().toLowerCase() === t);
          if (found) { onOpenCard(found); return; }
        }
        onToast(`"${cardBtn.dataset.zedCard}" 카드를 찾지 못했습니다.`);
        return;
      }

      // 5) Photo album delete & empty slot click-to-upload
      const albumDel = target.closest('[data-album-del]');
      if (albumDel) {
        ev.stopPropagation();
        albumDel.closest('.zed-photo-album')?.remove();
        previewBody.dispatchEvent(new Event('input'));
        return;
      }
      const albumSlot = target.closest('[data-album-slot]');
      if (albumSlot && albumInp) {
        ev.stopPropagation();
        pendingAlbumSlotTarget = albumSlot;
        albumInp.multiple = false;
        albumInp.click();
      }
    });

    // ---- Naver Blog Style Interactive Table Editor (Row/Col +, Drag-Select, Merge, Split, Fit, Align, Style) ----
    let activeTblMenu = null;
    function closeTblMenu() {
      activeTblMenu?.remove();
      activeTblMenu = null;
    }

    function enhanceTablesInPreview() {
      previewBody.querySelectorAll('.zed-tbl-block').forEach((blk) => {
        const tbl = blk.querySelector('table.zed-table');
        if (!tbl) return;

        // Remove stale overlays before rebuilding
        blk.querySelectorAll('.zed-tbl-colbar, .zed-tbl-rowbar').forEach((x) => x.remove());

        const getRows = () => Array.from(tbl.querySelectorAll('tr'));
        const getColCount = () => {
          const r0 = getRows()[0];
          if (!r0) return 0;
          return Array.from(r0.children).reduce((acc, c) => acc + (Number(c.colSpan) || 1), 0);
        };

        // Top Column "+" Bar
        const colBar = document.createElement('div');
        colBar.className = 'zed-tbl-colbar';
        colBar.contentEditable = 'false';
        const colCnt = Math.max(1, getColCount());
        for (let c = 0; c <= colCnt; c++) {
          const btn = document.createElement('button');
          btn.type = 'button';
          btn.className = 'zed-tbl-plus-btn';
          btn.textContent = '+';
          btn.title = `${c + 1}번째 위치에 열 추가`;
          btn.addEventListener('click', (e) => {
            e.stopPropagation();
            getRows().forEach((tr, rIdx) => {
              const cell = document.createElement(rIdx === 0 && tr.parentElement?.tagName === 'THEAD' ? 'th' : 'td');
              cell.textContent = rIdx === 0 ? `항목 ${colCnt + 1}` : '';
              const ref = tr.children[c] || null;
              tr.insertBefore(cell, ref);
            });
            enhanceTablesInPreview();
            previewBody.dispatchEvent(new Event('input'));
          });
          colBar.appendChild(btn);
        }
        blk.insertBefore(colBar, tbl);

        // Left Row "+" Bar
        const rowBar = document.createElement('div');
        rowBar.className = 'zed-tbl-rowbar';
        rowBar.contentEditable = 'false';
        const rowsList = getRows();
        for (let r = 0; r <= rowsList.length; r++) {
          const btn = document.createElement('button');
          btn.type = 'button';
          btn.className = 'zed-tbl-plus-btn';
          btn.textContent = '+';
          btn.title = `${r + 1}번째 위치에 행 추가`;
          btn.addEventListener('click', (e) => {
            e.stopPropagation();
            const tbody = tbl.querySelector('tbody') || tbl;
            const newTr = document.createElement('tr');
            const cols = Math.max(1, getColCount());
            for (let k = 0; k < cols; k++) {
              const td = document.createElement('td');
              td.innerHTML = '<br>';
              newTr.appendChild(td);
            }
            const targetTr = rowsList[r] || null;
            if (targetTr && targetTr.parentElement === tbody) tbody.insertBefore(newTr, targetTr);
            else tbody.appendChild(newTr);
            enhanceTablesInPreview();
            previewBody.dispatchEvent(new Event('input'));
          });
          rowBar.appendChild(btn);
        }
        blk.insertBefore(rowBar, tbl);

        // Multi-Cell Drag Selection + Naver Style Context Toolbar
        let dragAnchor = null;
        const clearSel = () => tbl.querySelectorAll('.is-sel-cell').forEach((c) => c.classList.remove('is-sel-cell'));
        const getCellPos = (cell) => {
          const tr = cell.closest('tr');
          const r = getRows().indexOf(tr);
          const c = Array.from(tr.children).indexOf(cell);
          return { r, c };
        };
        const selectRect = (a, b) => {
          clearSel();
          const p1 = getCellPos(a), p2 = getCellPos(b);
          const rMin = Math.min(p1.r, p2.r), rMax = Math.max(p1.r, p2.r);
          const cMin = Math.min(p1.c, p2.c), cMax = Math.max(p1.c, p2.c);
          const rs = getRows();
          for (let r = rMin; r <= rMax; r++) {
            const cells = Array.from(rs[r]?.children || []);
            for (let c = cMin; c <= cMax; c++) {
              if (cells[c]) cells[c].classList.add('is-sel-cell');
            }
          }
        };

        const openTblContextMenu = (anchorCell) => {
          closeTblMenu();
          const selCells = Array.from(tbl.querySelectorAll('.is-sel-cell'));
          const targets = selCells.length > 0 ? selCells : [anchorCell];
          const menu = document.createElement('div');
          menu.className = 'zed-tbl-menu';
          menu.contentEditable = 'false';
          menu.innerHTML = `
            <div class="zed-tm-row">
              <button type="button" data-tact="merge" ${targets.length < 2 ? 'disabled' : ''}>⊞ 셀 병합</button>
              <button type="button" data-tact="split-row">⊟ 행 분할</button>
              <button type="button" data-tact="split-col">◫ 열 분할</button>
              <button type="button" data-tact="fit-w">↔ 너비 맞춤</button>
              <button type="button" data-tact="fit-h">↕ 높이 맞춤</button>
            </div>
            <div class="zed-tm-row">
              <button type="button" data-tact="align-left">⬅ 좌측</button>
              <button type="button" data-tact="align-center">⬌ 가운데</button>
              <button type="button" data-tact="align-right">➡ 우측</button>
              <select data-tact="style-sel" title="표 스타일">
                <option value="default"${(tbl.dataset.tblStyle || 'default') === 'default' ? ' selected' : ''}>🎨 기본 스타일</option>
                <option value="accent"${tbl.dataset.tblStyle === 'accent' ? ' selected' : ''}>🟦 헤더 강조</option>
                <option value="striped"${tbl.dataset.tblStyle === 'striped' ? ' selected' : ''}>🦓 줄무늬</option>
                <option value="minimal"${tbl.dataset.tblStyle === 'minimal' ? ' selected' : ''}>📄 미니멀</option>
                <option value="darkcard"${tbl.dataset.tblStyle === 'darkcard' ? ' selected' : ''}>🌙 다크 카드</option>
              </select>
              <button type="button" data-tact="del-row" class="is-del">행 삭제</button>
              <button type="button" data-tact="del-col" class="is-del">열 삭제</button>
              <button type="button" data-tact="close">✕</button>
            </div>
            <div class="zed-tm-row zed-tm-border-row">
              <span class="zed-tm-lbl">테두리</span>
              <button type="button" data-tact="bd-all" title="모든 테두리 그리기">⊞ 전체</button>
              <button type="button" data-tact="bd-outer" title="외곽선만 그리기">▭ 외곽</button>
              <button type="button" data-tact="bd-horiz" title="가로선만 그리기">━ 가로</button>
              <button type="button" data-tact="bd-none" title="테두리 지우기">⬚ 없음</button>
              <span class="zed-tm-sep">|</span>
              <button type="button" data-tact="bd-top" title="선택 셀 상단 테두리 토글">▔상</button>
              <button type="button" data-tact="bd-bottom" title="선택 셀 하단 테두리 토글">▁하</button>
              <button type="button" data-tact="bd-left" title="선택 셀 좌측 테두리 토글">▏좌</button>
              <button type="button" data-tact="bd-right" title="선택 셀 우측 테두리 토글">▕우</button>
              <input type="color" data-tact="bd-color" value="#64748b" title="테두리 색상" style="width:22px;height:22px;padding:0;border:none;background:none;cursor:pointer;">
            </div>
          `;
          previewScroll.appendChild(menu);
          activeTblMenu = menu;
          const cRect = anchorCell.getBoundingClientRect();
          const sRect = previewScroll.getBoundingClientRect();
          menu.style.left = `${Math.max(8, Math.min(previewScroll.clientWidth - 420, cRect.left - sRect.left + previewScroll.scrollLeft))}px`;
          menu.style.top = `${Math.max(8, cRect.bottom - sRect.top + previewScroll.scrollTop + 6)}px`;

          const done = () => {
            clearSel();
            closeTblMenu();
            enhanceTablesInPreview();
            previewBody.dispatchEvent(new Event('input'));
          };

          menu.querySelector('[data-tact="merge"]')?.addEventListener('click', () => {
            if (targets.length < 2) return;
            const coords = targets.map((c) => ({ cell: c, ...getCellPos(c) }));
            const rMin = Math.min(...coords.map((x) => x.r)), rMax = Math.max(...coords.map((x) => x.r));
            const cMin = Math.min(...coords.map((x) => x.c)), cMax = Math.max(...coords.map((x) => x.c));
            const first = coords.find((x) => x.r === rMin && x.c === cMin)?.cell || targets[0];
            const mergedText = targets.map((c) => c.textContent.trim()).filter(Boolean).join(' ');
            first.rowSpan = (rMax - rMin) + 1;
            first.colSpan = (cMax - cMin) + 1;
            first.textContent = mergedText || first.textContent;
            targets.forEach((c) => { if (c !== first) c.remove(); });
            done();
          });
          menu.querySelector('[data-tact="split-row"]')?.addEventListener('click', () => {
            const cell = targets[0];
            if ((cell.rowSpan || 1) > 1) {
              const rs = cell.rowSpan;
              cell.rowSpan = 1;
              const rows = getRows();
              const startR = rows.indexOf(cell.closest('tr'));
              for (let r = startR + 1; r < startR + rs && rows[r]; r++) {
                const td = document.createElement('td');
                td.innerHTML = '<br>';
                rows[r].appendChild(td);
              }
            } else {
              const tr = cell.closest('tr');
              const newTr = document.createElement('tr');
              const cnt = Math.max(1, tr.children.length);
              for (let i = 0; i < cnt; i++) { const td = document.createElement('td'); td.innerHTML = '<br>'; newTr.appendChild(td); }
              tr.after(newTr);
            }
            done();
          });
          menu.querySelector('[data-tact="split-col"]')?.addEventListener('click', () => {
            const cell = targets[0];
            if ((cell.colSpan || 1) > 1) {
              const cs = cell.colSpan;
              cell.colSpan = 1;
              for (let i = 1; i < cs; i++) {
                const td = document.createElement(cell.tagName);
                td.innerHTML = '<br>';
                cell.after(td);
              }
            } else {
              const cIdx = Array.from(cell.closest('tr').children).indexOf(cell);
              getRows().forEach((tr, rIdx) => {
                const td = document.createElement(rIdx === 0 && tr.parentElement?.tagName === 'THEAD' ? 'th' : 'td');
                td.innerHTML = '<br>';
                const ref = tr.children[cIdx];
                if (ref) ref.after(td); else tr.appendChild(td);
              });
            }
            done();
          });
          menu.querySelector('[data-tact="fit-w"]')?.addEventListener('click', () => {
            const cnt = Math.max(1, getColCount());
            const pct = `${(100 / cnt).toFixed(1)}%`;
            tbl.style.tableLayout = 'fixed';
            tbl.querySelectorAll('th, td').forEach((c) => { c.style.width = pct; });
            done();
          });
          menu.querySelector('[data-tact="fit-h"]')?.addEventListener('click', () => {
            tbl.querySelectorAll('tr').forEach((tr) => { tr.style.height = '42px'; });
            done();
          });
          ['left', 'center', 'right'].forEach((al) => {
            menu.querySelector(`[data-tact="align-${al}"]`)?.addEventListener('click', () => {
              const colIdxs = new Set(targets.map((c) => Array.from(c.closest('tr').children).indexOf(c)));
              getRows().forEach((tr) => {
                colIdxs.forEach((ci) => { if (tr.children[ci]) tr.children[ci].style.textAlign = al; });
              });
              done();
            });
          });
          menu.querySelector('[data-tact="style-sel"]')?.addEventListener('change', (e) => {
            tbl.dataset.tblStyle = e.target.value || 'default';
            done();
          });
          menu.querySelector('[data-tact="del-row"]')?.addEventListener('click', () => {
            if (getRows().length <= 1) { blk.remove(); closeTblMenu(); previewBody.dispatchEvent(new Event('input')); return; }
            targets[0].closest('tr')?.remove();
            done();
          });
          menu.querySelector('[data-tact="del-col"]')?.addEventListener('click', () => {
            if (getColCount() <= 1) { blk.remove(); closeTblMenu(); previewBody.dispatchEvent(new Event('input')); return; }
            const ci = Array.from(targets[0].closest('tr').children).indexOf(targets[0]);
            getRows().forEach((tr) => { if (tr.children[ci]) tr.children[ci].remove(); });
            done();
          });

          // 표 테두리 직접 그리기 (전체/외곽/가로/없음 + 선택 셀 상/하/좌/우 토글)
          const getBdVal = () => `1.5px solid ${menu.querySelector('[data-tact="bd-color"]')?.value || '#64748b'}`;
          menu.querySelector('[data-tact="bd-all"]')?.addEventListener('click', () => {
            const bd = getBdVal();
            tbl.dataset.tblBorder = 'custom';
            tbl.querySelectorAll('th, td').forEach((c) => { c.style.border = bd; });
            done();
          });
          menu.querySelector('[data-tact="bd-none"]')?.addEventListener('click', () => {
            tbl.dataset.tblBorder = 'none';
            tbl.querySelectorAll('th, td').forEach((c) => { c.style.border = 'none'; });
            done();
          });
          menu.querySelector('[data-tact="bd-horiz"]')?.addEventListener('click', () => {
            const bd = getBdVal();
            tbl.dataset.tblBorder = 'custom';
            tbl.querySelectorAll('th, td').forEach((c) => {
              c.style.border = 'none';
              c.style.borderBottom = bd;
              if (c.tagName === 'TH') c.style.borderTop = bd;
            });
            done();
          });
          menu.querySelector('[data-tact="bd-outer"]')?.addEventListener('click', () => {
            const bd = getBdVal();
            tbl.dataset.tblBorder = 'custom';
            const rows = getRows();
            rows.forEach((tr, rIdx) => {
              const cells = Array.from(tr.children);
              cells.forEach((c, cIdx) => {
                c.style.border = 'none';
                if (rIdx === 0) c.style.borderTop = bd;
                if (rIdx === rows.length - 1) c.style.borderBottom = bd;
                if (cIdx === 0) c.style.borderLeft = bd;
                if (cIdx === cells.length - 1) c.style.borderRight = bd;
              });
            });
            done();
          });
          [
            ['bd-top', 'borderTop'],
            ['bd-bottom', 'borderBottom'],
            ['bd-left', 'borderLeft'],
            ['bd-right', 'borderRight']
          ].forEach(([actName, prop]) => {
            menu.querySelector(`[data-tact="${actName}"]`)?.addEventListener('click', () => {
              const bd = getBdVal();
              tbl.dataset.tblBorder = 'custom';
              targets.forEach((c) => {
                const hasCur = Boolean(c.style[prop] && c.style[prop] !== 'none');
                c.style[prop] = hasCur ? 'none' : bd;
              });
              done();
            });
          });

          menu.querySelector('[data-tact="close"]')?.addEventListener('click', () => { clearSel(); closeTblMenu(); });
        };

        tbl.querySelectorAll('th, td').forEach((cell) => {
          cell.addEventListener('mousedown', (e) => {
            if (e.button !== 0) return;
            dragAnchor = cell;
            clearSel();
            cell.classList.add('is-sel-cell');
          });
          cell.addEventListener('mouseover', () => {
            if (dragAnchor) selectRect(dragAnchor, cell);
          });
          cell.addEventListener('mouseup', (e) => {
            if (!dragAnchor) return;
            const moved = dragAnchor !== cell;
            dragAnchor = null;
            if (moved || e.shiftKey) openTblContextMenu(cell);
          });
          cell.addEventListener('contextmenu', (e) => {
            e.preventDefault();
            openTblContextMenu(cell);
          });
          cell.addEventListener('dblclick', () => openTblContextMenu(cell));
        });
      });
    }

    // ---- Figure Drag-Resize (East / South / Diagonal SE) ----
    function enhanceFiguresInPreview() {
      previewBody.querySelectorAll('.zed-fig').forEach((fig) => {
        const wrap = fig.querySelector('.zed-fig-img-wrap');
        if (!wrap) return;
        fig.querySelectorAll('[data-fig-rz]').forEach((handle) => {
          handle.addEventListener('mousedown', (e) => {
            e.preventDefault();
            e.stopPropagation();
            const dir = handle.dataset.figRz;
            const startX = e.clientX, startY = e.clientY;
            const rect = wrap.getBoundingClientRect();
            const origW = rect.width || 320, origH = rect.height || 200;
            const onMove = (mv) => {
              const dx = mv.clientX - startX, dy = mv.clientY - startY;
              if (dir === 'e' || dir === 'se') {
                const nw = Math.max(80, Math.min(920, Math.round(origW + dx)));
                wrap.style.width = `${nw}px`;
                fig.dataset.figW = String(nw);
              }
              if (dir === 's' || dir === 'se') {
                const nh = Math.max(60, Math.min(720, Math.round(origH + dy)));
                wrap.style.height = `${nh}px`;
                fig.dataset.figH = String(nh);
              }
            };
            const onUp = () => {
              document.removeEventListener('mousemove', onMove);
              document.removeEventListener('mouseup', onUp);
              previewBody.dispatchEvent(new Event('input'));
            };
            document.addEventListener('mousemove', onMove);
            document.addEventListener('mouseup', onUp);
          });
        });
      });
    }

    function renderPreview() {
      if (isSyncingFromPreview) return;
      closeTblMenu();
      previewBody.innerHTML = renderZedMarkdown(ta.value);
      enhanceTablesInPreview();
      enhanceFiguresInPreview();
      global.BrainWiki?.attachWikiCoreHover?.(previewBody);
      renderPostits();
    }

    // ---- @ Wiki & @@ Card Autocomplete ----
    function hideAc() {
      acPop.style.display = 'none';
      acState = null;
    }

    function getFilteredCardItems(queryLower) {
      if (!global.BrainStore) return [];
      const Store = global.BrainStore;
      const now = new Date();
      const toY = (d) => `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`;
      const todayYmd = toY(now);
      const tomorrowYmd = toY(new Date(now.getFullYear(), now.getMonth(), now.getDate() + 1));
      const weekEndYmd = toY(new Date(now.getFullYear(), now.getMonth(), now.getDate() + 7));

      return Store.collectAllNodes(Store.state.fileSystem)
        .filter((n) => {
          if (!n || n.type !== 'doc') return false;
          const r = Store.getCardRole(n);
          if (r !== 'T' && r !== 'M') return false; // @@ calls only Tasks (T) & Milestones (M)
          const rels = Store.getRelationsForNode(n.id);
          if (cardAcFilter === 'project' && !(rels.projects && rels.projects.length > 0)) return false;
          if (cardAcFilter === 'area' && !(rels.areas && rels.areas.length > 0)) return false;
          if (cardAcFilter === 'today') {
            const s = n.startDate || '', e = n.endDate || '';
            if (!(s === todayYmd || e === todayYmd || (s && e && todayYmd >= s && todayYmd <= e))) return false;
          }
          if (cardAcFilter === 'tomorrow') {
            const s = n.startDate || '', e = n.endDate || '';
            if (!(s === tomorrowYmd || e === tomorrowYmd || (s && e && tomorrowYmd >= s && tomorrowYmd <= e))) return false;
          }
          if (cardAcFilter === 'week') {
            const s = n.startDate || '', e = n.endDate || '';
            if (!((s && e && s <= weekEndYmd && e >= todayYmd) || ((e || s) >= todayYmd && (e || s) <= weekEndYmd))) return false;
          }
          const t = String(n.name || '').replace(/\.md$/i, '');
          return !queryLower || t.toLowerCase().includes(queryLower);
        })
        .slice(0, 12)
        .map((d) => ({
          title: String(d.name || '').replace(/\.md$/i, ''),
          code: Store.getCardHierarchyCode ? Store.getCardHierarchyCode(d) : '',
          role: Store.getCardRole(d) === 'M' ? '마일스톤' : '할일'
        }));
    }

    function getCrossRefItems(queryLower) {
      const out = [];
      // 현재 문서의 그림 및 표만 참조 대상으로 제한
      previewBody.querySelectorAll('.zed-fig').forEach((fig, i) => {
        const num = fig.dataset.figNum || String(i + 1);
        const cap = (fig.querySelector('.zed-fig-name')?.textContent || fig.dataset.figCap || '').trim();
        const label = cap ? `그림 ${num}. ${cap}` : `그림 ${num}`;
        if (!queryLower || label.toLowerCase().includes(queryLower)) {
          out.push({ title: label, refVal: label, code: `그림 ${num}`, category: '현재 문서' });
        }
      });
      previewBody.querySelectorAll('.zed-tbl-block').forEach((tb, i) => {
        const num = tb.dataset.tblNum || String(i + 1);
        const cap = (tb.querySelector('.zed-tbl-name')?.textContent || tb.dataset.tblCap || '').trim();
        const label = cap ? `표 ${num}. ${cap}` : `표 ${num}`;
        if (!queryLower || label.toLowerCase().includes(queryLower)) {
          out.push({ title: label, refVal: label, code: `표 ${num}`, category: '현재 문서' });
        }
      });
      return out.slice(0, 20);
    }

    function checkPreviewAutocomplete() {
      const sel = window.getSelection();
      if (!sel || !sel.rangeCount || !sel.isCollapsed) { hideAc(); return; }
      const range = sel.getRangeAt(0);
      if (range.startContainer.nodeType !== 3 || !previewBody.contains(range.startContainer)) { hideAc(); return; }
      const before = (range.startContainer.nodeValue || '').slice(0, range.startOffset);

      const xrefM = before.match(/@@@([^\s@\[\]\n]{0,24})$/);
      if (xrefM) {
        acState = { kind: 'xref', source: 'preview', textNode: range.startContainer, offset: range.startOffset, matchLen: xrefM[0].length, query: xrefM[1], items: getCrossRefItems(xrefM[1].toLowerCase()), selIdx: 0 };
        renderAc();
        return;
      }
      const cardM = before.match(/@@([^\s@\[\]\n]{0,24})$/);
      if (cardM) {
        acState = { kind: 'card', source: 'preview', textNode: range.startContainer, offset: range.startOffset, matchLen: cardM[0].length, query: cardM[1], items: getFilteredCardItems(cardM[1].toLowerCase()), selIdx: 0 };
        renderAc();
        return;
      }
      const getProjectAcItems = (qStr) => {
        const q = String(qStr || '').trim().toLowerCase();
        const rawProjs = (global.BrainStore?.getParaEntities?.('project') || [])
          .filter((p) => p && !p.archived);
        const sortedProjs = global.BrainProjectMention?.sortProjectsByRecentMention
          ? global.BrainProjectMention.sortProjectsByRecentMention(rawProjs)
          : rawProjs;
        const projs = sortedProjs
          .filter((p) => !q || String(p.name || '').toLowerCase().includes(q) || String(p.code || '').toLowerCase().includes(q))
          .slice(0, 12)
          .map((p) => {
            const isRecent = Boolean(global.BrainProjectMention?.isProjectRecentlyMentioned?.(p));
            return {
              id: p.id,
              title: p.name,
              code: p.code || '🚀',
              category: `${isRecent ? '🕒 최근 · ' : ''}프로젝트${p.level ? ` L${p.level}` : ''}`
            };
          });
        return projs;
      };

      const getPlaceAcItems = (qStr) => {
        const rawQ = String(qStr || '').trim();
        const q = rawQ.toLowerCase();
        const locs = (global.BrainStore?.getSavedLocations?.() || [])
          .filter((l) => !q || String(l.name || '').toLowerCase().includes(q) || String(l.address || '').toLowerCase().includes(q))
          .slice(0, 10)
          .map((l) => ({
            title: l.name,
            code: '📍',
            category: l.address || '저장된 장소'
          }));
        if (rawQ && !locs.some((l) => l.title.toLowerCase() === q)) {
          locs.push({ title: rawQ, code: '🗺️', category: '지도 카드로 바로 삽입' });
        }
        return locs;
      };

      const projM = before.match(/(?:^|[\s(])@([^\s@\[\]\n]{0,24})$/);
      if (projM) {
        acState = { kind: 'project', source: 'preview', textNode: range.startContainer, offset: range.startOffset, matchLen: projM[1].length + 1, query: projM[1], items: getProjectAcItems(projM[1]), selIdx: 0 };
        renderAc();
        return;
      }
      const placeM = before.match(/(?:^|[\s(])!([^\s!\[\]()\n]{0,24})$/);
      if (placeM) {
        acState = { kind: 'place', source: 'preview', textNode: range.startContainer, offset: range.startOffset, matchLen: placeM[1].length + 1, query: placeM[1], items: getPlaceAcItems(placeM[1]), selIdx: 0 };
        renderAc();
        return;
      }
      hideAc();
    }

    function checkAutocomplete() {
      const pos = ta.selectionStart;
      const before = ta.value.slice(0, pos);
      const xrefM = before.match(/@@@([^\s@\[\]\n]{0,24})$/);
      if (xrefM) {
        acState = { kind: 'xref', source: 'ta', start: pos - xrefM[0].length, query: xrefM[1], items: getCrossRefItems(xrefM[1].toLowerCase()), selIdx: 0 };
        renderAc();
        return;
      }
      const cardM = before.match(/@@([^\s@\[\]\n]{0,24})$/);
      if (cardM && global.BrainStore) {
        acState = { kind: 'card', source: 'ta', start: pos - cardM[0].length, query: cardM[1], items: getFilteredCardItems(cardM[1].toLowerCase()), selIdx: 0 };
        renderAc();
        return;
      }
      const projM = before.match(/(?:^|[\s(])@([^\s@\[\]\n]{0,24})$/);
      if (projM && global.BrainStore) {
        const q = projM[1].toLowerCase();
        const rawProjs = (global.BrainStore.getParaEntities?.('project') || [])
          .filter((p) => p && !p.archived);
        const sortedProjs = global.BrainProjectMention?.sortProjectsByRecentMention
          ? global.BrainProjectMention.sortProjectsByRecentMention(rawProjs)
          : rawProjs;
        const projs = sortedProjs
          .filter((p) => !q || String(p.name || '').toLowerCase().includes(q) || String(p.code || '').toLowerCase().includes(q))
          .slice(0, 12)
          .map((p) => {
            const isRecent = Boolean(global.BrainProjectMention?.isProjectRecentlyMentioned?.(p));
            return {
              id: p.id,
              title: p.name,
              code: p.code || '🚀',
              category: `${isRecent ? '🕒 최근 · ' : ''}프로젝트${p.level ? ` L${p.level}` : ''}`
            };
          });
        acState = { kind: 'project', source: 'ta', start: pos - projM[1].length - 1, query: projM[1], items: projs, selIdx: 0 };
        renderAc();
        return;
      }
      const placeM = before.match(/(?:^|[\s(])!([^\s!\[\]()\n]{0,24})$/);
      if (placeM) {
        const rawQ = placeM[1].trim();
        const q = rawQ.toLowerCase();
        const locs = (global.BrainStore?.getSavedLocations?.() || [])
          .filter((l) => !q || String(l.name || '').toLowerCase().includes(q) || String(l.address || '').toLowerCase().includes(q))
          .slice(0, 10)
          .map((l) => ({ title: l.name, code: '📍', category: l.address || '저장된 장소' }));
        if (rawQ && !locs.some((l) => l.title.toLowerCase() === q)) {
          locs.push({ title: rawQ, code: '🗺️', category: '지도 카드로 바로 삽입' });
        }
        acState = { kind: 'place', source: 'ta', start: pos - placeM[1].length - 1, query: placeM[1], items: locs, selIdx: 0 };
        renderAc();
        return;
      }
      hideAc();
    }

    function applyAcItem(it) {
      if (!acState || !it) return;
      if (acState.kind === 'project') {
        global.BrainProjectMention?.recordRecentProjectMention?.({ id: it.id || '', name: it.title || '' });
      }
      if (acState.source === 'preview' && acState.textNode) {
        const tn = acState.textNode;
        const val = tn.nodeValue || '';
        const start = Math.max(0, acState.offset - acState.matchLen);
        const prefix = val.slice(0, start);
        const suffix = val.slice(acState.offset);
        let insertedEl = null;
        if (acState.kind === 'xref') {
          const btn = document.createElement('button');
          btn.type = 'button';
          btn.contentEditable = 'false';
          const refVal = it.refVal || it.title;
          const lbl = refVal.includes('::') ? refVal.split('::').slice(1).join('::') : refVal;
          btn.className = 'zed-xref-link';
          btn.dataset.zedXref = refVal;
          btn.textContent = lbl;
          insertedEl = btn;
        } else if (acState.kind === 'card') {
          const clean = String(it.title || '').trim();
          const info = global.BrainWiki?.getAnyDocPreviewByTitle?.(clean) || null;
          const isTask = info?.role === 'T' && info?.doc && typeof global.BrainWiki?.buildTaskWorkflowPreviewHtml === 'function';
          const coreText = info?.core || '핵심 요약 내용이 아직 없습니다.';
          const wrap = document.createElement('span');
          wrap.className = 'zed-card-ref-wrap';
          wrap.contentEditable = 'false';
          wrap.dataset.zedCard = clean;
          if (isTask) {
            wrap.innerHTML =
              `<button type="button" class="zed-card-link is-task-ref" contenteditable="false" data-zed-card="${esc(clean)}">☑️ ${esc(clean)}</button>` +
              `<span class="zed-card-ref-box is-workflow-box" contenteditable="false" data-zed-card="${esc(clean)}" title="클릭하여 할일 속성 · 업무절차도 열기">` +
              global.BrainWiki.buildTaskWorkflowPreviewHtml(info.doc, { compact: true }) +
              `</span>`;
          } else {
            wrap.innerHTML =
              `<button type="button" class="zed-card-link" contenteditable="false" data-zed-card="${esc(clean)}">🃏 ${esc(clean)}</button>` +
              `<span class="zed-card-ref-box" contenteditable="false" data-zed-card="${esc(clean)}" title="클릭하여 참조 문서 열기">` +
              `<span class="zed-card-ref-box-head"><span class="zed-card-ref-box-badge">핵심</span><span class="zed-card-ref-box-title">${esc(info?.title || clean)}</span></span>` +
              `<span class="zed-card-ref-box-body">${esc(coreText)}</span>` +
              `</span>`;
          }
          insertedEl = wrap;
        } else if (acState.kind === 'place') {
          const clean = String(it.title || '').trim();
          const resolved = global.BrainStore?.resolveSavedLocation ? global.BrainStore.resolveSavedLocation(clean) : null;
          const addr = resolved?.matched ? resolved.address : clean;
          const label = resolved?.matched && resolved.label ? resolved.label : clean;
          const mapUrl = `https://map.naver.com/p/search/${encodeURIComponent(addr)}`;
          const wrap = document.createElement('span');
          wrap.className = 'md-place-map-card';
          wrap.contentEditable = 'false';
          wrap.dataset.mdPlace = clean;
          wrap.dataset.mdPlaceSyntax = 'bracket';
          wrap.innerHTML =
            `<span class="md-place-map-thumb"><svg viewBox="0 0 120 72" width="120" height="72" aria-hidden="true">` +
            `<rect width="120" height="72" rx="6" fill="#e0f2fe"/>` +
            `<path d="M0 18 L120 12 M0 46 L120 52 M32 0 L28 72 M84 0 L92 72" stroke="#bae6fd" stroke-width="4" fill="none"/>` +
            `<path d="M10 62 Q48 34 110 20" stroke="#38bdf8" stroke-width="3" stroke-dasharray="4 3" fill="none"/>` +
            `<circle cx="60" cy="30" r="10" fill="#ef4444" opacity="0.22"/>` +
            `<path d="M60 16 C54 16 50 20.5 50 26 C50 33 60 44 60 44 C60 44 70 33 70 26 C70 20.5 66 16 60 16 Z" fill="#ef4444"/>` +
            `<circle cx="60" cy="25.5" r="3.6" fill="#ffffff"/>` +
            `</svg></span>` +
            `<span class="md-place-map-info">` +
            `<span class="md-place-map-title">📍 ${esc(label)}</span>` +
            (addr !== label ? `<span class="md-place-map-addr">${esc(addr)}</span>` : '') +
            `<a class="md-place-map-link" href="${esc(mapUrl)}" target="_blank" rel="noopener noreferrer">🗺️ 네이버 지도 보기 ↗</a>` +
            `</span>`;
          insertedEl = wrap;
        } else {
          const btn = document.createElement('button');
          btn.type = 'button';
          btn.contentEditable = 'false';
          btn.className = 'zed-proj-link md-proj-pill';
          btn.dataset.zedProj = it.title;
          btn.textContent = `🚀 @${it.title}`;
          insertedEl = btn;
        }
        const parent = tn.parentNode;
        if (parent && insertedEl) {
          if (prefix) parent.insertBefore(document.createTextNode(prefix), tn);
          parent.insertBefore(insertedEl, tn);
          const afterNode = document.createTextNode('\u00A0' + suffix);
          parent.insertBefore(afterNode, tn);
          parent.removeChild(tn);
          const sel = window.getSelection();
          const r = document.createRange();
          r.setStart(afterNode, 1);
          r.collapse(true);
          sel.removeAllRanges();
          sel.addRange(r);
        }
        hideAc();
        previewBody.dispatchEvent(new Event('input'));
        return;
      }
      const pos = ta.selectionStart;
      const prefix = acState.kind === 'xref'
        ? '@@@'
        : (acState.kind === 'card' ? '@@' : (acState.kind === 'place' ? '!' : '@'));
      const ins = `${prefix}[${it.refVal || it.title}] `;
      ta.value = ta.value.slice(0, acState.start) + ins + ta.value.slice(pos);
      const nextPos = acState.start + ins.length;
      ta.setSelectionRange(nextPos, nextPos);
      hideAc();
      handleInput();
      ta.focus();
    }

    function renderAc() {
      if (!acState) { hideAc(); return; }
      const title = acState.kind === 'xref'
        ? '그림 · 표 상호참조 (@@@)'
        : (acState.kind === 'card'
          ? '할일 · 마일스톤 연결 (@@)'
          : (acState.kind === 'place' ? '📍 저장 장소 지도 연결 (!)' : '🚀 프로젝트 연결 (@)'));
      const filtersHtml = acState.kind === 'card' ? `
        <div class="zed-ac-filters">
          ${[
            { k: 'all', l: '전체' },
            { k: 'project', l: '프로젝트' },
            { k: 'area', l: '영역' },
            { k: 'today', l: '오늘' },
            { k: 'tomorrow', l: '내일' },
            { k: 'week', l: '이번주' }
          ].map((f) => `<button type="button" class="zed-ac-fchip${cardAcFilter === f.k ? ' active' : ''}" data-ac-filter="${f.k}">${f.l}</button>`).join('')}
        </div>
      ` : '';
      acPop.innerHTML = `
        <div class="zed-ac-head">${title}</div>
        ${filtersHtml}
        ${acState.items.length === 0
          ? `<div style="padding:8px; font-size:0.74rem; color:#6b7280;">일치하는 항목이 없습니다.</div>`
          : acState.items.map((it, idx) => `
            <button type="button" class="zed-ac-item${idx === acState.selIdx ? ' active' : ''}" data-ac-idx="${idx}">
              ${it.code ? `<span class="zed-ac-code">${esc(it.code)}</span>` : ''}
              <span class="zed-ac-name">${esc(it.title)}</span>
              ${it.role || it.category ? `<span class="zed-ac-sub">${esc(it.role || it.category)}</span>` : ''}
            </button>
          `).join('')}
      `;
      acPop.style.display = 'block';
      acPop.querySelectorAll('[data-ac-filter]').forEach((fb) => {
        fb.addEventListener('mousedown', (e) => {
          e.preventDefault();
          cardAcFilter = fb.dataset.acFilter || 'all';
          acState.items = getFilteredCardItems((acState.query || '').toLowerCase());
          acState.selIdx = 0;
          renderAc();
        });
      });
      acPop.querySelectorAll('[data-ac-idx]').forEach((b) => {
        b.addEventListener('mousedown', (e) => { e.preventDefault(); applyAcItem(acState.items[Number(b.dataset.acIdx)]); });
      });
    }

    // ---- Image Insert Helper (File Picker, Paste, Drag-and-Drop) ----
    function insertImageFile(file) {
      if (!file || !file.type.startsWith('image/')) return;
      const reader = new FileReader();
      reader.onload = () => {
        const s = ta.selectionStart, en = ta.selectionEnd;
        const md = `\n![${file.name || 'image'}](${reader.result})\n`;
        ta.value = ta.value.slice(0, s) + md + ta.value.slice(en);
        ta.setSelectionRange(s + md.length, s + md.length);
        handleInput();
        onToast(`🖼️ 이미지 "${file.name || '캡처'}" 삽입됨`);
      };
      reader.readAsDataURL(file);
    }

    let saveTimer = null;
    let lastSyncedContent = ta.value;
    function commitExplicitSave() {
      if (saveTimer) { clearTimeout(saveTimer); saveTimer = null; }
      lastSyncedContent = ta.value;
      onSave(ta.value, false);
      stSave.textContent = '저장·동기화됨 ✓';
    }
    function handleInput() {
      updateGutter();
      updateStatus();
      renderPreview();
      checkAutocomplete();
      stSave.textContent = '수정됨 · 저장 시 동기화';
      if (saveTimer) clearTimeout(saveTimer);
      saveTimer = setTimeout(() => {
        onSave(ta.value, true);
        stSave.textContent = '로컬 저장 · 저장 시 동기화';
      }, 650);
    }

    ta.addEventListener('input', handleInput);
    ta.addEventListener('scroll', () => { gutter.scrollTop = ta.scrollTop; });
    ta.addEventListener('keyup', updateStatus);
    ta.addEventListener('click', () => { updateStatus(); checkAutocomplete(); });

    // Paste: Image -> Embed, Excel -> Markdown Table, HWP -> Cleaned Text
    ta.addEventListener('paste', (e) => {
      const items = Array.from(e.clipboardData?.items || []);
      const imgIt = items.find((it) => it.type.startsWith('image/'));
      if (imgIt) {
        e.preventDefault();
        insertImageFile(imgIt.getAsFile());
        return;
      }
      if (rawPasteArmed) {
        rawPasteArmed = false;
        stPaste.textContent = '원본 텍스트 붙여넣기 (Ctrl+Shift+V)';
        return;
      }
      const htmlData = e.clipboardData?.getData('text/html') || '';
      const textData = e.clipboardData?.getData('text/plain') || '';
      const excelMd = processExcelToMarkdown(htmlData, textData);
      if (excelMd) {
        e.preventDefault();
        const s = ta.selectionStart, en = ta.selectionEnd;
        ta.value = ta.value.slice(0, s) + excelMd + ta.value.slice(en);
        ta.setSelectionRange(s + excelMd.length, s + excelMd.length);
        stPaste.textContent = '✓ Excel 표 → 마크다운 자동 변환';
        handleInput();
      } else if (textData && (/[\u200B\u00A0\uFEFF]/.test(textData) || /\n{3,}/.test(textData) || /^\s*[-–—]\s*\d+\s*[-–—]\s*$/m.test(textData))) {
        e.preventDefault();
        const cleaned = processHWPTextCleanup(textData);
        const s = ta.selectionStart, en = ta.selectionEnd;
        ta.value = ta.value.slice(0, s) + cleaned + ta.value.slice(en);
        ta.setSelectionRange(s + cleaned.length, s + cleaned.length);
        stPaste.textContent = '✓ HWP 텍스트 노이즈 정제 완료';
        handleInput();
      }
    });

    // Activate table "+" row/col controls ONLY when the table itself is clicked (hidden when just viewing)
    root.addEventListener('mousedown', (e) => {
      const clickedTbl = e.target.closest('.zed-tbl-block');
      previewBody.querySelectorAll('.zed-tbl-block.is-tbl-active').forEach((b) => {
        if (b !== clickedTbl) b.classList.remove('is-tbl-active');
      });
      if (clickedTbl) clickedTbl.classList.add('is-tbl-active');
    });

    // Drag-and-drop image OR .md file directly onto MD editor
    const isMdLikeFile = (f) => f && (/\.(md|markdown|txt)$/i.test(f.name || '') || f.type === 'text/markdown' || f.type === 'text/plain');

    root.addEventListener('dragover', (e) => {
      const types = Array.from(e.dataTransfer?.types || []);
      if (types.includes('Files') || types.includes('application/x-brain-doc-id')) {
        e.preventDefault();
        root.classList.add('zed-md-drop-active');
      }
    });
    root.addEventListener('dragleave', (e) => {
      if (!root.contains(e.relatedTarget)) root.classList.remove('zed-md-drop-active');
    });
    root.addEventListener('drop', async (e) => {
      root.classList.remove('zed-md-drop-active');
      const files = Array.from(e.dataTransfer?.files || []);
      const mdFile = files.find(isMdLikeFile);
      if (mdFile) {
        e.preventDefault();
        e.stopPropagation();
        try {
          const text = await mdFile.text();
          if (typeof opts.onOpenDroppedMd === 'function') {
            opts.onOpenDroppedMd({ fileName: mdFile.name, content: text });
          } else {
            ta.value = text;
            handleInput();
            onSave(ta.value, true);
            onToast(`📄 "${mdFile.name}" 파일을 열었습니다. (저장 버튼으로 동기화)`);
          }
        } catch (err) {
          onToast(`⚠️ MD 파일 열기 실패: ${err?.message || err}`);
        }
        return;
      }

      const imgFile = files.find((x) => x.type.startsWith('image/'));
      if (imgFile) {
        e.preventDefault();
        e.stopPropagation();
        insertImageFile(imgFile);
        return;
      }

      const draggedDocId = e.dataTransfer?.getData('application/x-brain-doc-id') || '';
      if (draggedDocId && global.BrainStore) {
        const droppedDoc = global.BrainStore.findNodeAndParent(draggedDocId)?.node;
        if (droppedDoc && droppedDoc.type === 'doc') {
          e.preventDefault();
          e.stopPropagation();
          if (typeof opts.onOpenDroppedMd === 'function') {
            opts.onOpenDroppedMd({ doc: droppedDoc });
          } else {
            ta.value = droppedDoc.summary || '';
            handleInput();
            onToast(`📄 "${String(droppedDoc.name || '').replace(/\.md$/i, '')}" 문서를 열었습니다.`);
          }
        }
      }
    });

    // Keyboard shortcuts & autocomplete navigation
    ta.addEventListener('keydown', (e) => {
      if (acState && acState.items.length > 0) {
        if (e.key === 'ArrowDown') { e.preventDefault(); acState.selIdx = (acState.selIdx + 1) % acState.items.length; renderAc(); return; }
        if (e.key === 'ArrowUp') { e.preventDefault(); acState.selIdx = (acState.selIdx - 1 + acState.items.length) % acState.items.length; renderAc(); return; }
        if (e.key === 'Enter' || e.key === 'Tab') { e.preventDefault(); applyAcItem(acState.items[acState.selIdx]); return; }
        if (e.key === 'Escape') { e.preventDefault(); hideAc(); return; }
      }
      if ((e.ctrlKey || e.metaKey) && e.shiftKey && e.key.toLowerCase() === 'v') {
        rawPasteArmed = true; setTimeout(() => { rawPasteArmed = false; }, 500); return;
      }
      if ((e.ctrlKey || e.metaKey) && e.key.toLowerCase() === 'm') {
        e.preventDefault();
        const s = ta.selectionStart, en = ta.selectionEnd, sel = ta.value.slice(s, en);
        ta.value = ta.value.slice(0, s) + `$$ ${sel} $$` + ta.value.slice(en);
        ta.setSelectionRange(s + 3, s + 3 + sel.length);
        handleInput();
      } else if ((e.ctrlKey || e.metaKey) && e.key.toLowerCase() === 'b') {
        e.preventDefault();
        const s = ta.selectionStart, en = ta.selectionEnd, sel = ta.value.slice(s, en) || '굵게';
        ta.value = ta.value.slice(0, s) + `**${sel}**` + ta.value.slice(en);
        ta.setSelectionRange(s + 2, s + 2 + sel.length);
        handleInput();
      } else if ((e.ctrlKey || e.metaKey) && e.key.toLowerCase() === 's') {
        e.preventDefault();
        commitExplicitSave();
      }
    });

    // Horizontal splitter drag
    splitter.addEventListener('mousedown', (e) => {
      e.preventDefault();
      const splitEl = root.querySelector('.zed-md-split');
      const rect = splitEl.getBoundingClientRect();
      splitter.classList.add('dragging');
      const onM = (mv) => {
        const r = Math.max(0.18, Math.min(0.82, (mv.clientY - rect.top) / rect.height));
        previewRatio = r;
        previewPane.style.flex = `0 0 ${Math.round(r * 100)}%`;
        drawPiLines();
      };
      const onU = () => {
        document.removeEventListener('mousemove', onM);
        document.removeEventListener('mouseup', onU);
        splitter.classList.remove('dragging');
      };
      document.addEventListener('mousemove', onM);
      document.addEventListener('mouseup', onU);
    });

    // Preview text-selection -> Post-it comment popup
    previewBody.addEventListener('mouseup', () => {
      setTimeout(() => {
        const sel = window.getSelection();
        if (!sel || sel.isCollapsed || !sel.rangeCount) { piPop.style.display = 'none'; pendingPiSel = null; return; }
        const range = sel.getRangeAt(0);
        if (!previewBody.contains(range.commonAncestorContainer)) { piPop.style.display = 'none'; return; }
        const quote = String(sel.toString() || '').replace(/\s+/g, ' ').trim();
        if (!quote) { piPop.style.display = 'none'; return; }
        const r = range.getBoundingClientRect(), sr = previewScroll.getBoundingClientRect();
        pendingPiSel = { quote, anchorX: r.right - sr.left + previewScroll.scrollLeft, anchorY: r.top - sr.top + previewScroll.scrollTop + r.height / 2 };
        piPop.style.left = `${Math.max(12, Math.min(sr.width - 190, r.left - sr.left + r.width / 2 - 80))}px`;
        piPop.style.top = `${Math.max(8, r.top - sr.top + previewScroll.scrollTop - 38)}px`;
        piPop.style.display = 'flex';
      }, 15);
    });
    piPop.querySelector('[data-zpi-create]')?.addEventListener('mousedown', (e) => e.preventDefault());
    piPop.querySelector('[data-zpi-create]')?.addEventListener('click', () => {
      if (!pendingPiSel) return;
      const list = getPostits(), sr = previewScroll.getBoundingClientRect();
      const note = {
        id: 'zpi-' + Date.now().toString(36),
        quote: pendingPiSel.quote,
        text: '',
        color: 'yellow',
        anchorX: pendingPiSel.anchorX,
        anchorY: pendingPiSel.anchorY,
        x: Math.max(24, Math.min(sr.width - 235, pendingPiSel.anchorX + 36)),
        y: Math.max(12, pendingPiSel.anchorY - 20),
        collapsed: false
      };
      list.push(note);
      focusedPiId = note.id;
      piPop.style.display = 'none';
      pendingPiSel = null;
      try { window.getSelection()?.removeAllRanges(); } catch (_) {}
      persistPostits();
      renderPreview();
      setTimeout(() => piLayer.querySelector(`[data-zpi-card="${note.id}"] textarea`)?.focus(), 30);
    });
    previewScroll.addEventListener('scroll', drawPiLines);

    // Topbar actions
    const applyTypo = () => {
      previewBody.style.fontSize = `${fontSizePx}px`;
      previewBody.style.letterSpacing = letterSpacingMode === 1 ? '0.04em' : (letterSpacingMode === 2 ? '-0.025em' : 'normal');
      previewBody.style.textAlign = textAlignMode;
    };

    root.querySelectorAll('[data-zmode]').forEach((b) => b.addEventListener('click', () => setMode(b.dataset.zmode)));

    // Close all toolbar dropdowns helper
    const closeAllZdd = () => {
      root.querySelectorAll('[data-zdd-menu]').forEach((m) => { m.style.display = 'none'; });
    };
    root.querySelectorAll('[data-zdd-toggle]').forEach((btn) => {
      btn.addEventListener('click', (e) => {
        e.stopPropagation();
        const key = btn.dataset.zddToggle;
        const menu = root.querySelector(`[data-zdd-menu="${key}"]`);
        const isOpen = menu && menu.style.display !== 'none';
        closeAllZdd();
        if (menu && !isOpen) menu.style.display = 'block';
      });
    });
    root.addEventListener('click', (e) => {
      if (!e.target.closest('.zed-dd-wrap')) closeAllZdd();
    });

    // 3-Style Bullet Picker (-, ○, checkbox)
    root.querySelectorAll('[data-zlist]').forEach((btn) => {
      btn.addEventListener('click', () => {
        const style = btn.dataset.zlist;
        closeAllZdd();
        const prefixMap = {
          dash: '- ',
          circle: '○ ',
          check: '- [ ] '
        };
        const pref = prefixMap[style] || '- ';
        if (style === 'check' && (document.activeElement === previewBody || mode === 'view')) {
          previewBody.focus();
          const ul = document.createElement('ul');
          ul.className = 'zed-check-list';
          const li = document.createElement('li');
          li.className = 'zed-check-li';
          const cb = document.createElement('input');
          cb.type = 'checkbox';
          cb.className = 'zed-chk-box';
          cb.contentEditable = 'false';
          const sp = document.createElement('span');
          sp.textContent = '\u200B';
          li.appendChild(cb);
          li.appendChild(sp);
          ul.appendChild(li);
          const sel = window.getSelection();
          if (sel && sel.rangeCount > 0 && previewBody.contains(sel.anchorNode)) {
            const curBlock = (sel.anchorNode.nodeType === 1 ? sel.anchorNode : sel.anchorNode.parentElement)?.closest?.('p, div, h1, h2, h3, h4, ul, ol');
            if (curBlock && curBlock.parentNode === previewBody) {
              curBlock.after(ul);
            } else {
              previewBody.appendChild(ul);
            }
          } else {
            previewBody.appendChild(ul);
          }
          const nr = document.createRange();
          nr.setStart(sp.firstChild, 1);
          nr.collapse(true);
          sel?.removeAllRanges();
          sel?.addRange(nr);
          previewBody.dispatchEvent(new Event('input'));
          return;
        }
        if (style === 'dash' && (document.activeElement === previewBody || mode === 'view')) {
          previewBody.focus();
          document.execCommand('insertUnorderedList');
          previewBody.dispatchEvent(new Event('input'));
          return;
        }
        const s = ta.selectionStart;
        const lineStart = ta.value.lastIndexOf('\n', Math.max(0, s - 1)) + 1;
        ta.value = ta.value.slice(0, lineStart) + pref + ta.value.slice(lineStart);
        ta.setSelectionRange(s + pref.length, s + pref.length);
        handleInput();
        if (mode === 'view') previewBody.focus();
        else ta.focus();
      });
    });

    // Interactive checkbox click handler in MD preview (#12)
    previewBody.addEventListener('change', (e) => {
      const cb = e.target.closest?.('input.zed-chk-box');
      if (!cb) return;
      const li = cb.closest('li.zed-check-li');
      if (li) li.classList.toggle('is-checked', cb.checked);
      previewBody.dispatchEvent(new Event('input'));
    });

    // Re-number all footnotes strictly in top-to-bottom document appearance order (1, 2, 3...)
    function renumberFootnotesInDom() {
      const refs = Array.from(previewBody.querySelectorAll('.zed-fn-ref'));
      let fnSec = previewBody.querySelector('.zed-footnotes-sec');
      if (refs.length === 0) {
        if (fnSec) fnSec.remove();
        return;
      }
      if (!fnSec) {
        fnSec = document.createElement('section');
        fnSec.className = 'zed-footnotes-sec';
        fnSec.contentEditable = 'false';
        fnSec.innerHTML = `<div class="zed-fn-title">각주 및 출처 (References)</div><ol class="zed-fn-list"></ol>`;
        previewBody.appendChild(fnSec);
      }
      const listEl = fnSec.querySelector('.zed-fn-list');
      if (listEl) listEl.innerHTML = '';

      const ordered = [];
      refs.forEach((sup) => {
        const text = String(sup.dataset.fnText || sup.title || '').trim();
        let idx = ordered.findIndex((o) => o.text === text && text !== '');
        if (idx === -1) {
          ordered.push({ num: ordered.length + 1, text });
          idx = ordered.length - 1;
        }
        const n = idx + 1;
        sup.dataset.fnKey = String(n);
        sup.textContent = `[${n}]`;
      });

      ordered.forEach((item) => {
        const li = document.createElement('li');
        li.dataset.fnItem = String(item.num);
        li.dataset.fnKey = String(item.num);
        li.dataset.fnText = item.text;
        li.innerHTML = `<span>${esc(item.text)}</span>`;
        listEl?.appendChild(li);
      });
    }

    function normalizeMarkdownFootnotesOrder(mdText) {
      let src = String(mdText || '');
      const defs = new Map();
      src = src.replace(/^\[\^([^\]]+)\]:\s*(.+)$/gm, (_, k, b) => {
        defs.set(k.trim(), b.trim());
        return '';
      });
      const order = [];
      const keyToNum = new Map();
      src = src.replace(/\[\^([^\]]+)\]/g, (_, rawK) => {
        const k = rawK.trim();
        if (!keyToNum.has(k)) {
          const n = order.length + 1;
          keyToNum.set(k, n);
          order.push({ num: n, text: defs.has(k) ? defs.get(k) : k });
        }
        return `[^${keyToNum.get(k)}]`;
      });
      if (order.length === 0) return mdText;
      const defBlock = order.map((o) => `[^${o.num}]: ${o.text}`).join('\n');
      return `${src.trimEnd()}\n\n${defBlock}`;
    }

    // Academic Footnote / Citation Insert Button (attaches directly to dragged/selected text & auto-renumbers top-to-bottom!)
    root.querySelector('[data-zact="footnote"]')?.addEventListener('click', () => {
      let savedRange = null;
      const sel = window.getSelection();
      if ((mode === 'view' || document.activeElement === previewBody) && sel && sel.rangeCount > 0 && previewBody.contains(sel.getRangeAt(0).commonAncestorContainer)) {
        savedRange = sel.getRangeAt(0).cloneRange();
      }
      const noteText = prompt('드래그한 글자에 달 주석 또는 출처 내용을 입력하세요:', '');
      if (!noteText || !noteText.trim()) return;
      const clean = noteText.trim();
      const tempKey = `tmp_${Date.now()}`;

      if (savedRange && (mode === 'view' || document.activeElement === previewBody)) {
        const endRange = savedRange.cloneRange();
        endRange.collapse(false);
        const sup = document.createElement('sup');
        sup.className = 'zed-fn-ref';
        sup.contentEditable = 'false';
        sup.dataset.fnKey = tempKey;
        sup.dataset.fnText = clean;
        sup.title = clean;
        sup.textContent = '[?]';
        endRange.insertNode(sup);
        renumberFootnotesInDom();
        previewBody.dispatchEvent(new Event('input'));
        onToast(`📎 주석/출처 [${sup.dataset.fnKey}] 추가 및 문서 순서대로 자동 재정렬됨`);
        return;
      }
      const en = ta.selectionEnd;
      const rawNext = `${ta.value.slice(0, en)}[^${tempKey}]${ta.value.slice(en)}\n\n[^${tempKey}]: ${clean}`;
      ta.value = normalizeMarkdownFootnotesOrder(rawNext);
      handleInput();
      onSave(ta.value, true);
      onToast('📎 주석/출처 추가 및 문서 순서대로 자동 재정렬됨');
    });

    // #1 ~ #4 Graduated Heading Picker
    root.querySelectorAll('[data-zhead]').forEach((btn) => {
      btn.addEventListener('click', () => {
        const lv = Number(btn.dataset.zhead || 2);
        closeAllZdd();
        const pref = `${'#'.repeat(lv)} `;
        const s = ta.selectionStart;
        const lineStart = ta.value.lastIndexOf('\n', Math.max(0, s - 1)) + 1;
        const afterLine = ta.value.slice(lineStart).replace(/^#{1,4}\s+|^#[1-4]\s+/, '');
        ta.value = ta.value.slice(0, lineStart) + pref + afterLine;
        ta.setSelectionRange(lineStart + pref.length, lineStart + pref.length);
        handleInput();
      });
    });

    // Bold button (works in both Preview and Textarea)
    root.querySelector('[data-zact="bold"]')?.addEventListener('click', () => {
      if (document.activeElement === previewBody || mode === 'view') {
        previewBody.focus();
        document.execCommand('bold');
        previewBody.dispatchEvent(new Event('input'));
      } else {
        const s = ta.selectionStart, en = ta.selectionEnd, sel = ta.value.slice(s, en) || '굵은 글씨';
        ta.value = ta.value.slice(0, s) + `**${sel}**` + ta.value.slice(en);
        ta.setSelectionRange(s + 2, s + 2 + sel.length);
        handleInput();
        ta.focus();
      }
    });

    // Text Color Palette (CDR-safe <span style="color:...">)
    root.querySelectorAll('[data-zcol]').forEach((btn) => {
      btn.addEventListener('click', () => {
        const col = btn.dataset.zcol || '';
        closeAllZdd();
        if (document.activeElement === previewBody || mode === 'view') {
          previewBody.focus();
          document.execCommand('foreColor', false, col || '#dcdfe4');
          previewBody.dispatchEvent(new Event('input'));
        } else {
          const s = ta.selectionStart, en = ta.selectionEnd, sel = ta.value.slice(s, en) || '색상 텍스트';
          const wrapped = col ? `<span style="color:${col}">${sel}</span>` : sel;
          ta.value = ta.value.slice(0, s) + wrapped + ta.value.slice(en);
          ta.setSelectionRange(s, s + wrapped.length);
          handleInput();
          ta.focus();
        }
      });
    });

    // Font Family Selector
    const fontSel = $r('font-sel');
    fontSel?.addEventListener('change', () => {
      const v = fontSel.value;
      const map = {
        sans: '"Pretendard", "Inter", -apple-system, sans-serif',
        serif: '"Noto Serif KR", "Batang", Georgia, serif',
        mono: '"JetBrains Mono", "D2Coding", Consolas, monospace',
        gothic: '"Malgun Gothic", "Nanum Gothic", sans-serif'
      };
      previewBody.style.fontFamily = map[v] || map.sans;
    });
    // ================= Excel Sheet ↔ Markdown Table Bidirectional Bridge =================
    const tableToolBtn = root.querySelector('[data-zact="table"]');
    const sheetOverlay = $r('sheet-overlay');
    const sheetMount = $r('sheet-mount');
    const sheetApplyBtn = $r('sheet-apply');
    const sheetCancelBtn = $r('sheet-cancel');
    const mdSplitEl = root.querySelector('.zed-md-split');

    let embeddedSheetCtrl = null;
    let isSheetModeOpen = false;
    let sheetEditTargetTbl = null; // 기존 표 블록(.zed-tbl-block)을 엑셀로 편집 중일 때 참조
    let sheetSavedSelection = { start: 0, end: 0, inPreview: false };

    function tableBlockToWorkbook(tblBlock) {
      const BS = global.BrainSpreadsheet;
      const wb = BS.createEmptyWorkbook('마크다운 표');
      const sheet = wb.sheets[0];
      const cellKey = BS._internals.cellKey;

      if (!tblBlock) {
        // 새 표 기본 템플릿
        sheet.cells[cellKey(0, 0)] = { raw: '항목', style: { bold: true } };
        sheet.cells[cellKey(0, 1)] = { raw: '내용', style: { bold: true } };
        sheet.cells[cellKey(0, 2)] = { raw: '비고', style: { bold: true } };
        return wb;
      }

      const tblEl = tblBlock.querySelector('table.zed-table');
      if (!tblEl) return wb;
      const trs = Array.from(tblEl.querySelectorAll('tr'));
      trs.forEach((tr, rIdx) => {
        const cells = Array.from(tr.querySelectorAll('th, td'));
        cells.forEach((td, cIdx) => {
          const txt = String(td.innerText || td.textContent || '').replace(/\r?\n/g, ' ').trim();
          if (txt !== '' || rIdx === 0) {
            const style = {};
            if (td.tagName === 'TH') style.bold = true;
            if (td.style.textAlign) style.align = td.style.textAlign;
            sheet.cells[cellKey(rIdx, cIdx)] = { raw: txt, style };
          }
        });
      });
      return wb;
    }

    function activeSheetToMarkdownTable(wb, selectedRange = null) {
      const BS = global.BrainSpreadsheet;
      const normalized = BS.normalizeWorkbook(wb);
      const sIdx = Math.max(0, Math.min(normalized.activeSheet || 0, normalized.sheets.length - 1));
      const sheet = normalized.sheets[sIdx];
      if (!sheet) return '';

      const ev = BS.createEvaluator(normalized);
      const { cellKey, formatDisplayValue } = BS._internals;

      let minR = Infinity, maxR = -1, minC = Infinity, maxC = -1;

      // 사용자가 엑셀에서 영역을 드래그해 선택한 경우 (2칸 이상 선택) → 드래그한 영역만 정확히 추출!
      const hasDraggedRange = Boolean(
        selectedRange &&
        Number.isInteger(selectedRange.r1) && Number.isInteger(selectedRange.r2) &&
        Number.isInteger(selectedRange.c1) && Number.isInteger(selectedRange.c2) &&
        (selectedRange.r2 > selectedRange.r1 || selectedRange.c2 > selectedRange.c1)
      );

      if (hasDraggedRange) {
        minR = Math.max(0, selectedRange.r1);
        maxR = Math.max(minR, selectedRange.r2);
        minC = Math.max(0, selectedRange.c1);
        maxC = Math.max(minC, selectedRange.c2);
      } else {
        // 단일 셀만 선택된 경우 실제 값이 들어있는 전체 사용 범위 추출
        for (const [addr, cell] of Object.entries(sheet.cells || {})) {
          if (!cell || cell.raw === undefined || cell.raw === null || String(cell.raw).trim() === '') continue;
          const parsed = BS._internals.parseCellRef(addr);
          if (!parsed) continue;
          if (parsed.row < minR) minR = parsed.row;
          if (parsed.row > maxR) maxR = parsed.row;
          if (parsed.col < minC) minC = parsed.col;
          if (parsed.col > maxC) maxC = parsed.col;
        }
      }

      if (maxR < 0 || maxC < 0) return '';

      const rows = [];
      for (let r = minR; r <= maxR; r++) {
        const rowArr = [];
        for (let c = minC; c <= maxC; c++) {
          const addr = cellKey(r, c);
          const cell = sheet.cells[addr];
          const val = formatDisplayValue(ev.evalCell(sIdx, addr), cell?.style);
          const clean = String(val ?? '').replace(/\|/g, '\\|').replace(/\r?\n/g, '<br>').trim();
          rowArr.push(clean);
        }
        rows.push(rowArr);
      }

      if (rows.length === 0) return '';
      const head = rows[0].map((v, i) => v || `열${i + 1}`);
      const sep = head.map((_, cIdx) => {
        const addr = cellKey(minR, minC + cIdx);
        const align = sheet.cells[addr]?.style?.align;
        if (align === 'center') return ':---:';
        if (align === 'right') return '---:';
        return '---';
      });
      const body = rows.length > 1 ? rows.slice(1) : [head.map(() => '')];
      return [
        `| ${head.join(' | ')} |`,
        `| ${sep.join(' | ')} |`,
        ...body.map((r) => `| ${r.join(' | ')} |`)
      ].join('\n');
    }

    function updateTableToolBtnUI() {
      if (!tableToolBtn) return;
      tableToolBtn.classList.toggle('is-sheet-active', isSheetModeOpen);
      const ico = tableToolBtn.querySelector('.zed-nb-ico');
      const lbl = tableToolBtn.querySelector('.zed-nb-lbl');
      if (ico) ico.textContent = isSheetModeOpen ? '✓' : '⊞';
      if (lbl) lbl.textContent = isSheetModeOpen ? '표 삽입 완료' : '표 삽입';
    }

    function closeExcelTableMode() {
      if (embeddedSheetCtrl) {
        try { embeddedSheetCtrl.destroy(); } catch (_) {}
        embeddedSheetCtrl = null;
      }
      if (sheetMount) sheetMount.innerHTML = '';
      if (sheetOverlay) sheetOverlay.style.display = 'none';
      if (mdSplitEl) mdSplitEl.style.display = '';
      isSheetModeOpen = false;
      sheetEditTargetTbl = null;
      updateTableToolBtnUI();
    }

    function openExcelTableMode(existingTblBlock = null) {
      const BS = global.BrainSpreadsheet;
      if (!BS || typeof BS.mountSpreadsheetUI !== 'function' || !sheetOverlay || !sheetMount) {
        // Fallback: 기본 마크다운 표 삽입
        const tblMd = '\n\n| 항목 | 내용 | 비고 |\n|---|---|---|\n|  |  |  |\n|  |  |  |\n\n';
        const s = ta.selectionStart, en = ta.selectionEnd;
        ta.value = ta.value.slice(0, s) + tblMd + ta.value.slice(en);
        handleInput();
        return;
      }

      // 현재 편집 위치 기억
      sheetSavedSelection = {
        start: ta.selectionStart || 0,
        end: ta.selectionEnd || 0,
        inPreview: mode === 'view' || document.activeElement === previewBody
      };
      if (sheetSavedSelection.inPreview) {
        ta.value = domToMarkdown(previewBody);
      }

      // 커서가 기존 표 블록 안에 있으면 해당 표를 자동으로 불러와 편집
      let targetBlk = existingTblBlock;
      if (!targetBlk && sheetSavedSelection.inPreview) {
        const sel = window.getSelection();
        if (sel && sel.rangeCount > 0) {
          const anchor = sel.anchorNode;
          const el = anchor?.nodeType === 1 ? anchor : anchor?.parentElement;
          targetBlk = el?.closest?.('.zed-tbl-block') || null;
        }
      }
      sheetEditTargetTbl = targetBlk;

      const wb = tableBlockToWorkbook(targetBlk);
      if (embeddedSheetCtrl) {
        try { embeddedSheetCtrl.destroy(); } catch (_) {}
        embeddedSheetCtrl = null;
      }
      sheetMount.innerHTML = '';
      if (mdSplitEl) mdSplitEl.style.display = 'none';
      sheetOverlay.style.display = 'flex';
      isSheetModeOpen = true;
      updateTableToolBtnUI();

      embeddedSheetCtrl = BS.mountSpreadsheetUI(sheetMount, {
        workbook: wb,
        initialAppMode: 'excel',
        hideAI: true,
        onToast
      });
    }

    function commitExcelTableToMarkdown() {
      if (!embeddedSheetCtrl) {
        closeExcelTableMode();
        return;
      }
      const wb = embeddedSheetCtrl.getWorkbook();
      const selRange = typeof embeddedSheetCtrl.getSelectedRange === 'function' ? embeddedSheetCtrl.getSelectedRange() : null;
      const mdTable = activeSheetToMarkdownTable(wb, selRange);
      const targetBlk = sheetEditTargetTbl;
      const savedSel = { ...sheetSavedSelection };

      closeExcelTableMode();

      if (!mdTable) {
        onToast('표에 입력된 내용이 없어 마크다운으로 돌아왔습니다.');
        return;
      }

      if (targetBlk && previewBody.contains(targetBlk)) {
        // 기존 표 블록을 새 마크다운 표로 교체
        const capText = (targetBlk.querySelector('.zed-tbl-name')?.textContent || '').trim();
        const tmpWrap = document.createElement('div');
        tmpWrap.innerHTML = renderMathMdToHtml(mdTable);
        const newBlk = tmpWrap.querySelector('.zed-tbl-block');
        if (newBlk) {
          if (capText) {
            const nameSpan = newBlk.querySelector('.zed-tbl-name');
            if (nameSpan) nameSpan.textContent = capText;
            newBlk.dataset.tblCap = capText;
          }
          targetBlk.replaceWith(newBlk);
          ta.value = domToMarkdown(previewBody);
          handleInput();
          onSave(ta.value, true);
          onToast('📊 엑셀 시트 내용이 마크다운 표에 반영되었습니다.');
          return;
        }
      }

      const wrappedTbl = `\n\n${mdTable}\n\n`;
      if (savedSel.inPreview) {
        ta.value = ta.value.trimEnd() + wrappedTbl;
        handleInput();
        onSave(ta.value, true);
      } else {
        const s = Math.min(savedSel.start, ta.value.length);
        const en = Math.min(savedSel.end, ta.value.length);
        ta.value = ta.value.slice(0, s) + wrappedTbl + ta.value.slice(en);
        ta.setSelectionRange(s + wrappedTbl.length, s + wrappedTbl.length);
        handleInput();
        onSave(ta.value, true);
      }
      onToast('📊 엑셀 표가 마크다운 표 형식으로 삽입되었습니다.');
    }

    tableToolBtn?.addEventListener('click', () => {
      if (isSheetModeOpen) {
        commitExcelTableToMarkdown();
      } else {
        openExcelTableMode(null);
      }
    });
    sheetApplyBtn?.addEventListener('click', commitExcelTableToMarkdown);
    sheetCancelBtn?.addEventListener('click', () => {
      closeExcelTableMode();
      onToast('표 삽입이 취소되었습니다.');
    });

    // 프리뷰 내 기존 표의 [📊 엑셀 편집] 버튼 클릭 시 해당 표를 엑셀 시트로 연동
    previewBody.addEventListener('click', (e) => {
      const excelBtn = e.target.closest('[data-ztbl-excel]');
      if (!excelBtn) return;
      e.preventDefault();
      e.stopPropagation();
      const blk = excelBtn.closest('.zed-tbl-block');
      if (blk) openExcelTableMode(blk);
    });
    const fontSizeLbl = $r('font-size-lbl');
    root.querySelector('[data-zact="font-dec"]')?.addEventListener('click', () => { fontSizePx = Math.max(12, fontSizePx - 1); if (fontSizeLbl) fontSizeLbl.textContent = String(fontSizePx); applyTypo(); });
    root.querySelector('[data-zact="font-inc"]')?.addEventListener('click', () => { fontSizePx = Math.min(24, fontSizePx + 1); if (fontSizeLbl) fontSizeLbl.textContent = String(fontSizePx); applyTypo(); });
    root.querySelector('[data-zact="spacing"]')?.addEventListener('click', () => {
      letterSpacingMode = (letterSpacingMode + 1) % 3;
      applyTypo();
      onToast(`자간: ${letterSpacingMode === 1 ? '넓게' : (letterSpacingMode === 2 ? '좁게' : '보통')}`);
    });
    root.querySelector('[data-zact="align"]')?.addEventListener('click', () => {
      textAlignMode = textAlignMode === 'left' ? 'center' : (textAlignMode === 'center' ? 'right' : 'left');
      applyTypo();
      onToast(`정렬: ${textAlignMode === 'left' ? '왼쪽' : (textAlignMode === 'center' ? '가운데' : '오른쪽')}`);
    });
    // MD 화이트모드 / 다크모드 독립 전환
    const mdThemeBtn = root.querySelector('[data-zact="md-theme"]');
    const applyMdTheme = (themeName) => {
      const isLight = themeName === 'light';
      root.classList.toggle('is-md-light', isLight);
      root.classList.toggle('is-md-dark', !isLight);
      if (mdThemeBtn) {
        mdThemeBtn.textContent = isLight ? '🌙 다크' : '☀️ 화이트';
      }
      try { localStorage.setItem('brainOS_md_theme', isLight ? 'light' : 'dark'); } catch (_) {}
    };
    const savedMdTheme = (() => {
      try { return localStorage.getItem('brainOS_md_theme') || 'dark'; } catch (_) { return 'dark'; }
    })();
    applyMdTheme(savedMdTheme);
    mdThemeBtn?.addEventListener('click', () => {
      applyMdTheme(root.classList.contains('is-md-light') ? 'dark' : 'light');
    });

    // MD 보기 글자 크기 조절 (60% ~ 200%, 10% 단위, 메모리 + localStorage + sessionStorage + cookie 저장)
    (() => {
      const FS_KEY = 'sb_md_view_font_scale_v1';
      const valBtn = root.querySelector('[data-zact="md-fs-reset"]');
      const clamp = (n) => Math.min(2.0, Math.max(0.6, Math.round(n * 10) / 10));
      const readScale = () => {
        if (Number.isFinite(window.__sbMdViewFontScale)) return clamp(window.__sbMdViewFontScale);
        try { const v = parseFloat(localStorage.getItem(FS_KEY)); if (Number.isFinite(v)) return (window.__sbMdViewFontScale = clamp(v)); } catch (_) {}
        try { const v = parseFloat(sessionStorage.getItem(FS_KEY)); if (Number.isFinite(v)) return (window.__sbMdViewFontScale = clamp(v)); } catch (_) {}
        try {
          const m = document.cookie.match(/(?:^|;\s*)sb_md_view_font_scale_v1=([^;]+)/);
          const v = m ? parseFloat(m[1]) : NaN;
          if (Number.isFinite(v)) return (window.__sbMdViewFontScale = clamp(v));
        } catch (_) {}
        return (window.__sbMdViewFontScale = 1);
      };
      const applyScale = (next) => {
        const clamped = clamp(next);
        window.__sbMdViewFontScale = clamped;
        try { localStorage.setItem(FS_KEY, String(clamped)); } catch (_) {}
        try { sessionStorage.setItem(FS_KEY, String(clamped)); } catch (_) {}
        try { document.cookie = `${FS_KEY}=${clamped}; path=/; max-age=31536000; SameSite=Lax`; } catch (_) {}
        const pct = `${Math.round(clamped * 100)}%`;
        root.style.setProperty('--md-font-scale', String(clamped));
        if (valBtn) valBtn.textContent = pct;
        document.querySelectorAll('.zed-md-shell').forEach((el) => el.style.setProperty('--md-font-scale', String(clamped)));
        document.querySelectorAll('[data-zact="md-fs-reset"], #dg-fs-reset').forEach((el) => { el.textContent = pct; });
        document.querySelectorAll('#dg-rendered-content').forEach((el) => el.style.setProperty('--md-font-scale', String(clamped)));
      };
      applyScale(readScale());
      root.querySelector('[data-zact="md-fs-dec"]')?.addEventListener('click', () => applyScale(readScale() - 0.1));
      root.querySelector('[data-zact="md-fs-inc"]')?.addEventListener('click', () => applyScale(readScale() + 0.1));
      valBtn?.addEventListener('click', () => applyScale(1));
    })();

    root.querySelector('[data-zact="copy-md"]')?.addEventListener('click', () => {
      const mdRaw = ta.value || '';
      if (navigator.clipboard && typeof navigator.clipboard.writeText === 'function') {
        navigator.clipboard.writeText(mdRaw)
          .then(() => onToast('📋 마크다운(MD) 원문 전체가 클립보드에 복사되었습니다.'))
          .catch(() => {
            ta.select();
            document.execCommand('copy');
            onToast('📋 마크다운(MD) 원문 전체가 클립보드에 복사되었습니다.');
          });
      } else {
        ta.select();
        document.execCommand('copy');
        onToast('📋 마크다운(MD) 원문 전체가 클립보드에 복사되었습니다.');
      }
    });
    root.querySelector('[data-zact="export-pdf"]')?.addEventListener('click', () => {
      const title = esc((options.fileName || '문서').replace(/\.md$/i, ''));
      const htmlContent = renderZedMarkdown(ta.value);
      const printWin = window.open('', '_blank', 'width=900,height=700');
      if (!printWin) { onToast('팝업 차단을 해제해 주세요.'); return; }
      printWin.document.write(`<!DOCTYPE html><html lang="ko"><head><meta charset="UTF-8"><title>${title}</title>
        <style>
          body { font-family: "Pretendard", "Malgun Gothic", sans-serif; color: #111827; padding: 32px 44px; line-height: 1.72; font-size: ${fontSizePx}px; text-align: ${textAlignMode}; }
          h1,h2,h3 { margin: 16px 0 8px; } h2 { border-bottom: 1px solid #e5e7eb; padding-bottom: 4px; }
          ul { padding-left: 24px; margin: 6px 0; } li { margin: 4px 0; line-height: 1.72; }
          table { width: 100%; border-collapse: collapse; margin: 12px 0; } th, td { border: 1px solid #cbd5e1; padding: 6px 10px; } th { background: #f1f5f9; }
          img { max-width: 100%; } .zed-math-block { text-align: center; padding: 10px; margin: 10px 0; background: #f8fafc; border-radius: 6px; }
          @media print { body { padding: 0; } }
        </style></head><body><h1>${title}</h1>${htmlContent}<script>setTimeout(()=>window.print(), 300);<\/script></body></html>`);
      printWin.document.close();
    });
    root.querySelector('[data-zact="math"]')?.addEventListener('click', () => {
      const sel = ta.value.slice(ta.selectionStart, ta.selectionEnd).trim();
      openVisualEquationStudio({ initialTex: sel });
    });
    root.querySelector('[data-zact="core-box"]')?.addEventListener('click', () => {
      const snippet = '\n\n:::core\n이 문서의 핵심 요약을 입력하세요.\n:::\n\n';
      if (mode === 'view' || document.activeElement === previewBody) {
        const box = document.createElement('div');
        box.className = 'zed-core-box';
        box.dataset.zedCore = '1';
        box.innerHTML = `<div class="zed-core-box-head" contenteditable="false"><span class="zed-core-badge">핵심</span><span class="zed-core-hint">나무위키 참조 시 자동 활성화</span><button type="button" class="zed-core-ai-btn" data-zed-core-ai="1" contenteditable="false" title="AI에게 이 문서의 핵심 요약을 요청합니다 (오프라인 시 스마트 추출 + 프롬프트 복사)">✨ AI 요약 요청</button></div><div class="zed-core-body" contenteditable="true" data-placeholder="이 문서의 핵심 요약을 입력하세요..."></div>`;
        const nextP = document.createElement('p');
        nextP.innerHTML = '<br>';
        const fnSec = previewBody.querySelector('.zed-footnotes-sec');
        if (fnSec) { previewBody.insertBefore(box, fnSec); previewBody.insertBefore(nextP, fnSec); }
        else previewBody.append(box, nextP);
        box.querySelector('.zed-core-body')?.focus();
        previewBody.dispatchEvent(new Event('input'));
        onToast('⭐ 핵심 박스가 삽입되었습니다. (나무위키 참조 시 자동 활성화)');
        return;
      }
      const s = ta.selectionStart, en = ta.selectionEnd;
      ta.value = ta.value.slice(0, s) + snippet + ta.value.slice(en);
      handleInput(); onSave(ta.value, true);
    });

    // Delegated ✨ AI 요약 요청 handler for MD Core Box header
    previewBody.addEventListener('click', async (e) => {
      const aiBtn = e.target.closest('[data-zed-core-ai]');
      if (!aiBtn) return;
      e.preventDefault();
      e.stopPropagation();
      if (aiBtn.disabled) return;
      const box = aiBtn.closest('.zed-core-box');
      const bodyEl = box?.querySelector('.zed-core-body');
      if (!bodyEl) return;
      aiBtn.disabled = true;
      const origTxt = aiBtn.textContent;
      aiBtn.textContent = '⏳ 요약 중...';
      try {
        const res = global.BrainAI?.requestCoreSummary
          ? await global.BrainAI.requestCoreSummary({
              title: fileName || item?.name || '',
              content: ta.value || '',
              doc: item || null
            })
          : { mode: 'offline', summary: String(ta.value || '').slice(0, 180), copied: false };
        if (res?.summary) {
          bodyEl.textContent = res.summary;
          if (item) item.wikiCoreSummary = res.summary;
          previewBody.dispatchEvent(new Event('input'));
          if (res.mode === 'llm') {
            onToast(`✨ AI(${res.provider}) 핵심 요약이 MD 핵심박스에 반영되었습니다!`);
          } else {
            onToast(
              res.copied
                ? '✨ 오프라인 스마트 핵심 추출 완료 · AI 요약 프롬프트가 클립보드에 복사되었습니다.'
                : '✨ 오프라인 스마트 핵심 추출이 MD 핵심박스에 반영되었습니다.'
            );
          }
        }
      } catch (err) {
        onToast(`⚠️ 요약 요청 실패: ${err?.message || err}`);
      } finally {
        if (aiBtn && document.body.contains(aiBtn)) {
          aiBtn.disabled = false;
          aiBtn.textContent = origTxt;
        }
      }
    });

    root.querySelector('[data-zact="link"]')?.addEventListener('click', () => {
      const url = prompt('참조할 URL 또는 유튜브 주소를 입력하세요 (예: https://youtu.be/...):', 'https://');
      if (!url || !url.trim() || url.trim() === 'https://') return;
      const cleanUrl = url.trim();
      const ytId = extractYoutubeId(cleanUrl);
      const label = ytId ? '' : (prompt('링크 표시 이름 (비우면 URL 그대로 표시):', '') || '').trim();
      const mdLink = label ? `[${label}](${cleanUrl})` : cleanUrl;
      if (mode === 'view' || document.activeElement === previewBody) {
        const fnSec = previewBody.querySelector('.zed-footnotes-sec');
        const holder = document.createElement('div');
        holder.innerHTML = ytId
          ? buildYoutubeCardHtml(cleanUrl, label)
          : `<p><a class="zed-url-link" contenteditable="false" href="${esc(cleanUrl)}" target="_blank" rel="noopener noreferrer">${esc(label || cleanUrl)}</a>&nbsp;</p>`;
        const nodeToInsert = holder.firstElementChild;
        const nextP = document.createElement('p');
        nextP.innerHTML = '<br>';
        if (nodeToInsert) {
          if (fnSec) { previewBody.insertBefore(nodeToInsert, fnSec); previewBody.insertBefore(nextP, fnSec); }
          else previewBody.append(nodeToInsert, nextP);
        }
        previewBody.dispatchEvent(new Event('input'));
        onToast(ytId ? '▶ 유튜브 플레이어가 삽입되었습니다.' : '🔗 URL 링크가 삽입되었습니다.');
        return;
      }
      const s = ta.selectionStart, en = ta.selectionEnd;
      ta.value = ta.value.slice(0, s) + mdLink + ' ' + ta.value.slice(en);
      handleInput(); onSave(ta.value, true);
    });

    root.querySelector('[data-zact="hr"]')?.addEventListener('click', () => {
      if (mode === 'view' || document.activeElement === previewBody) {
        const hr = document.createElement('hr');
        const nextP = document.createElement('p');
        nextP.innerHTML = '<br>';
        const fnSec = previewBody.querySelector('.zed-footnotes-sec');
        const sel = window.getSelection();
        let inserted = false;
        if (sel && sel.rangeCount > 0 && previewBody.contains(sel.getRangeAt(0).commonAncestorContainer)) {
          const anchorEl = sel.getRangeAt(0).startContainer.nodeType === 1
            ? sel.getRangeAt(0).startContainer.closest('p, div, h1, h2, h3, h4, ul, ol, blockquote')
            : sel.getRangeAt(0).startContainer.parentElement?.closest('p, div, h1, h2, h3, h4, ul, ol, blockquote');
          if (anchorEl && anchorEl.parentNode === previewBody && !anchorEl.classList.contains('zed-footnotes-sec')) {
            anchorEl.after(hr, nextP);
            inserted = true;
          }
        }
        if (!inserted) {
          if (fnSec) { previewBody.insertBefore(hr, fnSec); previewBody.insertBefore(nextP, fnSec); }
          else previewBody.append(hr, nextP);
        }
        const nr = document.createRange();
        nr.selectNodeContents(nextP);
        nr.collapse(true);
        sel?.removeAllRanges();
        sel?.addRange(nr);
        previewBody.focus();
        previewBody.dispatchEvent(new Event('input'));
        return;
      }
      const s = ta.selectionStart, en = ta.selectionEnd;
      ta.value = ta.value.slice(0, s) + '\n\n---\n\n' + ta.value.slice(en);
      ta.setSelectionRange(s + 7, s + 7);
      handleInput(); onSave(ta.value, true);
    });
    root.querySelector('[data-zact="code-block"]')?.addEventListener('click', () => {
      const s = ta.selectionStart, en = ta.selectionEnd, sel = ta.value.slice(s, en);
      const snippet = `\n\`\`\`\n${sel || '// 코드를 입력하세요'}\n\`\`\`\n`;
      ta.value = ta.value.slice(0, s) + snippet + ta.value.slice(en);
      ta.setSelectionRange(s + 5, s + 5 + (sel || '// 코드를 입력하세요').length);
      handleInput(); onSave(ta.value, true);
    });
    root.querySelector('[data-zact="italic"]')?.addEventListener('click', () => {
      if (mode === 'view' || document.activeElement === previewBody) {
        try { document.execCommand('italic', false, null); previewBody.dispatchEvent(new Event('input')); } catch (_) {}
      } else {
        const s = ta.selectionStart, en = ta.selectionEnd, sel = ta.value.slice(s, en) || '기울임';
        ta.value = ta.value.slice(0, s) + `*${sel}*` + ta.value.slice(en);
        ta.setSelectionRange(s + 1, s + 1 + sel.length);
        handleInput();
      }
    });
    root.querySelector('[data-zact="clip-md"]')?.addEventListener('click', async () => {
      let htmlData = '';
      let textData = '';
      try {
        if (navigator.clipboard && typeof navigator.clipboard.read === 'function') {
          const clipItems = await navigator.clipboard.read();
          for (const ci of clipItems) {
            if (ci.types.includes('text/html') && !htmlData) htmlData = await (await ci.getType('text/html')).text();
            if (ci.types.includes('text/plain') && !textData) textData = await (await ci.getType('text/plain')).text();
          }
        }
      } catch (_) {}
      if (!textData && !htmlData) {
        try { textData = await navigator.clipboard.readText(); } catch (_) {}
      }
      if (!textData && !htmlData) {
        const manual = prompt('클립보드 내용을 여기에 Ctrl+V 후 확인을 누르면 마크다운으로 자동 변환됩니다:');
        if (!manual) return;
        textData = manual;
      }
      const excelMd = processExcelToMarkdown(htmlData, textData);
      const converted = excelMd || processHWPTextCleanup(textData);
      if (!converted) return;
      const s = ta.selectionStart, en = ta.selectionEnd;
      ta.value = ta.value.slice(0, s) + converted + '\n' + ta.value.slice(en);
      ta.setSelectionRange(s + converted.length + 1, s + converted.length + 1);
      stPaste.textContent = excelMd ? '✓ 클립보드 Excel 표 → MD 변환 (로컬 저장)' : '✓ 클립보드 HWP 텍스트 → MD 정제 (로컬 저장)';
      handleInput();
      onSave(ta.value, true);
      onToast(excelMd ? '📋 클립보드 Excel 표를 변환했습니다. (저장 버튼으로 동기화)' : '📋 클립보드 텍스트를 정제했습니다. (저장 버튼으로 동기화)');
    });

    root.querySelector('[data-zact="img"]')?.addEventListener('click', () => { closeAllZdd(); imgInp.click(); });
    imgInp.addEventListener('change', (e) => { if (e.target.files?.[0]) insertImageFile(e.target.files[0]); imgInp.value = ''; });

    // Photo Album (2x2, 1x4, 1x2, 1x3) insert & slot upload
    root.querySelectorAll('[data-zalbum]').forEach((btn) => {
      btn.addEventListener('click', () => {
        const layout = btn.dataset.zalbum || '2x2';
        closeAllZdd();
        const cnt = (layout === '2x2' || layout === '1x4') ? 4 : (layout === '1x3' ? 3 : 2);
        const placeholderLines = Array.from({ length: cnt }, () => '-').join('\n');
        const blockMd = `\n\n:::album[${layout}]\n${placeholderLines}\n:::\n\n`;
        const s = ta.selectionStart, en = ta.selectionEnd;
        ta.value = ta.value.slice(0, s) + blockMd + ta.value.slice(en);
        handleInput();
        onSave(ta.value, true);
        onToast(`🖼️ ${layout} 사진 앨범이 삽입되었습니다. 빈 칸을 클릭해 사진을 채우세요.`);
      });
    });
    albumInp?.addEventListener('change', (e) => {
      const file = e.target.files?.[0];
      const slotEl = pendingAlbumSlotTarget;
      pendingAlbumSlotTarget = null;
      albumInp.value = '';
      if (!file || !slotEl) return;
      const reader = new FileReader();
      reader.onload = () => {
        const dataUrl = String(reader.result || '');
        const cleanCap = String(file.name || '').replace(/\.[^.]+$/, '');
        const figCount = previewBody.querySelectorAll('.zed-fig').length + 1;
        const fig = document.createElement('figure');
        fig.className = 'zed-fig is-album-cell';
        fig.contentEditable = 'false';
        fig.dataset.figNum = String(figCount);
        fig.dataset.figSrc = dataUrl;
        fig.dataset.figCap = cleanCap;
        fig.innerHTML = `<div class="zed-fig-img-wrap"><img class="zed-md-img" src="${esc(dataUrl)}" alt="${esc(cleanCap)}"></div>` +
          `<figcaption class="zed-fig-cap"><span class="zed-fig-num">그림 ${figCount}.</span> <span class="zed-fig-name" contenteditable="true" data-placeholder="사진 이름...">${esc(cleanCap)}</span></figcaption>`;
        slotEl.replaceWith(fig);
        previewBody.dispatchEvent(new Event('input'));
      };
      reader.readAsDataURL(file);
    });

    const triggerMention = (prefixStr) => {
      if (mode === 'view' || document.activeElement === previewBody) {
        previewBody.focus();
        const sel = window.getSelection();
        let range = (sel && sel.rangeCount > 0 && previewBody.contains(sel.getRangeAt(0).commonAncestorContainer))
          ? sel.getRangeAt(0)
          : null;
        if (!range) {
          const p = document.createElement('p');
          const tn = document.createTextNode(prefixStr);
          p.appendChild(tn);
          const fnSec = previewBody.querySelector('.zed-footnotes-sec');
          if (fnSec) previewBody.insertBefore(p, fnSec);
          else previewBody.appendChild(p);
          range = document.createRange();
          range.setStart(tn, prefixStr.length);
          range.collapse(true);
          sel.removeAllRanges();
          sel.addRange(range);
        } else {
          const tn = document.createTextNode(prefixStr);
          range.deleteContents();
          range.insertNode(tn);
          range.setStart(tn, prefixStr.length);
          range.collapse(true);
          sel.removeAllRanges();
          sel.addRange(range);
        }
        checkPreviewAutocomplete();
        return;
      }
      const s = ta.selectionStart;
      ta.value = ta.value.slice(0, s) + prefixStr + ta.value.slice(ta.selectionEnd);
      ta.setSelectionRange(s + prefixStr.length, s + prefixStr.length);
      handleInput(); ta.focus();
    };
    root.querySelector('[data-zact="wiki-hint"]')?.addEventListener('click', () => triggerMention('@'));
    root.querySelector('[data-zact="card-hint"]')?.addEventListener('click', () => triggerMention('@@'));
    root.querySelector('[data-zact="xref-hint"]')?.addEventListener('click', () => triggerMention('@@@'));
    root.querySelector('[data-zact="save"]')?.addEventListener('click', () => {
      commitExplicitSave();
    });
    root.querySelector('[data-zact="export-md"]')?.addEventListener('click', () => {
      const blob = new Blob([ta.value], { type: 'text/markdown;charset=utf-8' });
      const u = URL.createObjectURL(blob);
      const a = document.createElement('a');
      a.href = u;
      a.download = (options.fileName || 'note.md').endsWith('.md') ? (options.fileName || 'note.md') : `${options.fileName}.md`;
      document.body.appendChild(a); a.click(); a.remove();
      setTimeout(() => URL.revokeObjectURL(u), 2000);
    });

    updateGutter();
    updateStatus();
    setMode(mode);
    global.BrainMarkdown?.ensureKaTeX?.().then((k) => { if (k) renderPreview(); });

    return {
      setMode,
      getContent: () => ta.value,
      setContent(val) {
        ta.value = String(val || '');
        lastSyncedContent = ta.value;
        updateGutter();
        renderPreview();
      },
      isDirty: () => ta.value !== lastSyncedContent,
      save(silent = false) {
        if (silent) {
          if (saveTimer) { clearTimeout(saveTimer); saveTimer = null; }
          onSave(ta.value, true);
          return;
        }
        commitExplicitSave();
      },
      destroy() {
        if (saveTimer) { clearTimeout(saveTimer); saveTimer = null; }
        if (previewSyncTimer) { clearTimeout(previewSyncTimer); previewSyncTimer = null; }
      }
    };
  }

  // Expose under BrainMathMarkdown so existing app.js calls seamlessly use the new Zed & Nova Split Editor!
  global.BrainMathMarkdown = {
    mountMathMarkdownEditor
  };
})(window);
