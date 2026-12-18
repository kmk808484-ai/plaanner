(function (global) {
  'use strict';

  function esc(s) {
    return String(s ?? '')
      .replace(/&/g, '&amp;')
      .replace(/</g, '&lt;')
      .replace(/>/g, '&gt;')
      .replace(/"/g, '&quot;');
  }

  function genId(prefix = 'pa') {
    return `${prefix}-${Date.now().toString(36)}-${Math.random().toString(36).slice(2, 6)}`;
  }

  const PALETTE = [
    { id: 'yellow', label: '노랑', hl: 'rgba(253, 224, 71, 0.44)', strong: '#eab308', bg: '#fef9c3', border: '#eab308', text: '#713f12' },
    { id: 'green',  label: '연두', hl: 'rgba(134, 239, 172, 0.44)', strong: '#16a34a', bg: '#dcfce7', border: '#22c55e', text: '#14532d' },
    { id: 'blue',   label: '하늘', hl: 'rgba(147, 197, 253, 0.44)', strong: '#2563eb', bg: '#dbeafe', border: '#3b82f6', text: '#1e3a8a' },
    { id: 'pink',   label: '핑크', hl: 'rgba(249, 168, 212, 0.44)', strong: '#db2777', bg: '#fce7f3', border: '#ec4899', text: '#831843' },
    { id: 'orange', label: '주황', hl: 'rgba(253, 186, 116, 0.46)', strong: '#ea580c', bg: '#ffedd5', border: '#f97316', text: '#7c2d12' }
  ];

  function getColor(id) {
    return PALETTE.find((c) => c.id === id) || PALETTE[0];
  }

  let pdfJsPromise = null;
  function ensurePdfJs() {
    if (global.pdfjsLib) return Promise.resolve(global.pdfjsLib);
    if (pdfJsPromise) return pdfJsPromise;
    pdfJsPromise = new Promise((resolve, reject) => {
      const s = document.createElement('script');
      s.src = 'apps/ocr-extractor/libs/pdf.min.js';
      s.onload = () => {
        if (global.pdfjsLib) {
          global.pdfjsLib.GlobalWorkerOptions.workerSrc = 'apps/ocr-extractor/libs/pdf.worker.min.js';
          resolve(global.pdfjsLib);
        } else {
          reject(new Error('PDF.js 로드 실패'));
        }
      };
      s.onerror = () => reject(new Error('오프라인 PDF.js 번들을 불러오지 못했습니다.'));
      document.head.appendChild(s);
    });
    return pdfJsPromise;
  }

  function loadLocalStoreKey(key) {
    if (!key) return null;
    try {
      const raw = localStorage.getItem(`brainOS_pdfv_${key}`);
      return raw ? JSON.parse(raw) : null;
    } catch (_) {
      return null;
    }
  }

  function saveLocalStoreKey(key, data) {
    if (!key) return;
    try {
      localStorage.setItem(`brainOS_pdfv_${key}`, JSON.stringify(data));
    } catch (_) {}
  }

  /**
   * Mounts the interactive PDF Viewer with:
   * - Crisp PDF.js canvas + selectable text layer
   * - Highlighter (형광펜) & Text Emphasis (밑줄 / 박스 강조)
   * - Text-drag-to-Post-it: highlights selected text, spawns a freely draggable Post-it note,
   *   and connects the highlighted text to the Post-it with a live thin dashed SVG line.
   * - Area-drag fallback for scanned PDFs without text layer.
   */
  async function mountPdfViewer(container, options = {}) {
    if (!container) return null;
    const item = options.item || null;
    const onPersist = options.onPersist || null;
    const onToast = options.onToast || (() => {});

    let pdfDoc = null;
    let pdfSourceName = options.fileName || item?.name || '';
    let storageKey = options.storageKey || (item ? '' : '');
    let curPage = 1;
    let totalPages = 0;
    const PDF_ZOOM_KEY = 'sb_pdf_zoom_scale_v1';
    const clampPdfZoom = (n) => Math.min(2.6, Math.max(0.6, +Number(n).toFixed(2)));
    const readPdfZoomScale = () => {
      if (Number.isFinite(window.__sbPdfZoomScale)) return clampPdfZoom(window.__sbPdfZoomScale);
      try { const v = parseFloat(localStorage.getItem(PDF_ZOOM_KEY)); if (Number.isFinite(v)) return (window.__sbPdfZoomScale = clampPdfZoom(v)); } catch (_) {}
      try { const v = parseFloat(sessionStorage.getItem(PDF_ZOOM_KEY)); if (Number.isFinite(v)) return (window.__sbPdfZoomScale = clampPdfZoom(v)); } catch (_) {}
      try {
        const m = document.cookie.match(/(?:^|;\s*)sb_pdf_zoom_scale_v1=([^;]+)/);
        const v = m ? parseFloat(m[1]) : NaN;
        if (Number.isFinite(v)) return (window.__sbPdfZoomScale = clampPdfZoom(v));
      } catch (_) {}
      return (window.__sbPdfZoomScale = 1.25);
    };
    const savePdfZoomScale = (val) => {
      const clamped = clampPdfZoom(val);
      window.__sbPdfZoomScale = clamped;
      try { localStorage.setItem(PDF_ZOOM_KEY, String(clamped)); } catch (_) {}
      try { sessionStorage.setItem(PDF_ZOOM_KEY, String(clamped)); } catch (_) {}
      try { document.cookie = `${PDF_ZOOM_KEY}=${clamped}; path=/; max-age=31536000; SameSite=Lax`; } catch (_) {}
      return clamped;
    };
    let zoomScale = readPdfZoomScale();
    let activeTool = 'select'; // 'select' | 'highlight' | 'underline' | 'box' | 'postit'
    let activeColor = 'yellow';
    let showListPanel = false;
    let focusedPostitId = null;

    // Normalized annotations store:
    // annotations: [{ id, page, kind: 'highlight'|'underline'|'box'|'postit', color, rects: [{x,y,w,h}], quote }]
    // postits: [{ id, annotId, page, color, quote, text, x, y, w, collapsed, createdAt }] (x,y in px relative to stage-inner or normalized)
    let state = { annotations: [], postits: [] };

    function loadStateForDoc() {
      if (item) {
        if (!item.pdfViewerData) item.pdfViewerData = { annotations: [], postits: [] };
        state = item.pdfViewerData;
        if (!Array.isArray(state.annotations)) state.annotations = [];
        if (!Array.isArray(state.postits)) state.postits = [];
      } else if (storageKey) {
        const saved = loadLocalStoreKey(storageKey);
        state = (saved && Array.isArray(saved.annotations) && Array.isArray(saved.postits))
          ? saved
          : { annotations: [], postits: [] };
      } else {
        state = { annotations: [], postits: [] };
      }
    }

    function persistState() {
      if (item) {
        item.pdfViewerData = state;
        if (typeof onPersist === 'function') onPersist(item);
      } else if (storageKey) {
        saveLocalStoreKey(storageKey, state);
      }
      updateListBadge();
    }

    container.innerHTML = '';
    const shell = document.createElement('div');
    shell.className = 'pdfv-shell';
    shell.innerHTML = `
      <div class="pdfv-toolbar">
        <div class="pdfv-tb-group">
          <button type="button" class="pdfv-btn pdfv-btn-primary" data-pv="open-file" title="로컬 PDF 파일 열기">📂 PDF 열기</button>
          <input type="file" accept=".pdf,application/pdf" data-pv="file-input" style="display:none;">
          <span class="pdfv-filename" data-pv="filename">${esc(pdfSourceName || '파일을 선택하세요')}</span>
        </div>

        <div class="pdfv-tb-group pdfv-nav-group">
          <button type="button" class="pdfv-btn" data-pv="prev" title="이전 페이지">‹</button>
          <span class="pdfv-page-info"><input type="number" class="pdfv-page-inp" data-pv="page-inp" min="1" value="1"> / <span data-pv="page-total">0</span></span>
          <button type="button" class="pdfv-btn" data-pv="next" title="다음 페이지">›</button>
          <span class="pdfv-sep"></span>
          <button type="button" class="pdfv-btn" data-pv="zoom-out" title="축소">−</button>
          <span class="pdfv-zoom-lbl" data-pv="zoom-lbl">${Math.round(zoomScale * 100)}%</span>
          <button type="button" class="pdfv-btn" data-pv="zoom-in" title="확대">＋</button>
        </div>

        <div class="pdfv-tb-group pdfv-tools-group">
          <button type="button" class="pdfv-tool-btn active" data-pv-tool="select" title="텍스트 드래그 선택 (형광펜 · 강조 · 포스트잇 팝업)">🖱️ 선택</button>
          <button type="button" class="pdfv-tool-btn" data-pv-tool="highlight" title="형광펜 (텍스트 드래그 또는 영역 드래그)">🖍️ 형광펜</button>
          <button type="button" class="pdfv-tool-btn" data-pv-tool="underline" title="텍스트 밑줄 강조">⎁ 밑줄강조</button>
          <button type="button" class="pdfv-tool-btn" data-pv-tool="box" title="텍스트 박스 강조">⬜ 박스강조</button>
          <button type="button" class="pdfv-tool-btn" data-pv-tool="postit" title="글자 드래그 → 포스트잇 생성 (점선 연결)">📌 포스트잇</button>
          <span class="pdfv-sep"></span>
          <div class="pdfv-colors" data-pv="colors">
            ${PALETTE.map((c) => `
              <button type="button" class="pdfv-cdot${c.id === activeColor ? ' active' : ''}" data-pv-color="${c.id}" style="background:${c.strong};" title="${c.label}"></button>
            `).join('')}
          </div>
          <span class="pdfv-sep"></span>
          <button type="button" class="pdfv-btn" data-pv="toggle-list" title="주석 · 포스트잇 목록">📑 주석 (<span data-pv="list-cnt">0</span>)</button>
        </div>
      </div>

      <div class="pdfv-workspace">
        <div class="pdfv-stage" data-pv="stage">
          <div class="pdfv-empty-drop" data-pv="empty-drop">
            <div class="pdfv-empty-ico">📖</div>
            <div class="pdfv-empty-title">PDF 파일을 열거나 여기에 드래그해서 놓으세요</div>
            <div class="pdfv-empty-sub">텍스트를 드래그하면 형광펜 · 밑줄/박스 강조 · 점선 연결 포스트잇을 바로 만들 수 있습니다.</div>
            <button type="button" class="pdfv-btn pdfv-btn-primary" data-pv="empty-open-btn">📂 PDF 파일 선택</button>
          </div>

          <div class="pdfv-board" data-pv="board" style="display:none;">
            <svg class="pdfv-connector-svg" data-pv="connector-svg"></svg>
            <div class="pdfv-page-wrap" data-pv="page-wrap">
              <canvas class="pdfv-canvas" data-pv="canvas"></canvas>
              <div class="pdfv-annot-layer" data-pv="annot-layer"></div>
              <div class="pdfv-text-layer" data-pv="text-layer"></div>
              <div class="pdfv-drag-box" data-pv="drag-box" style="display:none;"></div>
            </div>
            <div class="pdfv-postits-layer" data-pv="postits-layer"></div>
          </div>

          <!-- Floating selection popup -->
          <div class="pdfv-sel-pop" data-pv="sel-pop" style="display:none;">
            <button type="button" data-pv-act="highlight" title="선택 텍스트 형광펜">🖍️ 형광펜</button>
            <button type="button" data-pv-act="underline" title="선택 텍스트 밑줄 강조">⎁ 밑줄</button>
            <button type="button" data-pv-act="box" title="선택 텍스트 박스 강조">⬜ 강조</button>
            <button type="button" class="is-accent" data-pv-act="postit" title="형광펜 + 점선 연결 포스트잇 생성">📌 포스트잇</button>
          </div>
        </div>

        <aside class="pdfv-side-list" data-pv="side-list" style="display:none;"></aside>
      </div>
    `;
    container.appendChild(shell);

    const $pv = (name) => shell.querySelector(`[data-pv="${name}"]`);
    const fileInput = $pv('file-input');
    const filenameEl = $pv('filename');
    const pageInp = $pv('page-inp');
    const pageTotalEl = $pv('page-total');
    const zoomLblEl = $pv('zoom-lbl');
    const listCntEl = $pv('list-cnt');
    const stageEl = $pv('stage');
    const emptyDropEl = $pv('empty-drop');
    const boardEl = $pv('board');
    const connectorSvg = $pv('connector-svg');
    const pageWrapEl = $pv('page-wrap');
    const canvasEl = $pv('canvas');
    const annotLayerEl = $pv('annot-layer');
    const textLayerEl = $pv('text-layer');
    const dragBoxEl = $pv('drag-box');
    const postitsLayerEl = $pv('postits-layer');
    const selPopEl = $pv('sel-pop');
    const sideListEl = $pv('side-list');

    let pendingSelection = null; // { rects: [{x,y,w,h}], quote: string }
    let renderTask = null;

    function updateListBadge() {
      const total = state.annotations.length;
      if (listCntEl) listCntEl.textContent = String(total);
      if (showListPanel) renderSideList();
    }

    function setActiveTool(tool) {
      activeTool = tool;
      shell.querySelectorAll('[data-pv-tool]').forEach((b) => {
        b.classList.toggle('active', b.dataset.pvTool === tool);
      });
      pageWrapEl.dataset.tool = tool;
      hideSelPop();
    }

    function hideSelPop() {
      selPopEl.style.display = 'none';
      pendingSelection = null;
    }

    // ---- Render PDF Page + Selectable Text Layer ----
    async function renderPage(num) {
      if (!pdfDoc) return;
      curPage = Math.max(1, Math.min(totalPages, Number(num) || 1));
      pageInp.value = String(curPage);
      pageTotalEl.textContent = String(totalPages);
      zoomLblEl.textContent = `${Math.round(zoomScale * 100)}%`;
      hideSelPop();

      if (renderTask) {
        try { renderTask.cancel(); } catch (_) {}
      }

      const page = await pdfDoc.getPage(curPage);
      const viewport = page.getViewport({ scale: zoomScale });
      const dpr = Math.min(window.devicePixelRatio || 1, 2);

      canvasEl.width = Math.floor(viewport.width * dpr);
      canvasEl.height = Math.floor(viewport.height * dpr);
      canvasEl.style.width = `${viewport.width}px`;
      canvasEl.style.height = `${viewport.height}px`;
      pageWrapEl.style.width = `${viewport.width}px`;
      pageWrapEl.style.height = `${viewport.height}px`;

      const ctx = canvasEl.getContext('2d');
      ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
      renderTask = page.render({ canvasContext: ctx, viewport });
      try {
        await renderTask.promise;
      } catch (err) {
        if (err?.name !== 'RenderingCancelledException') console.warn(err);
      }

      // Build selectable text layer aligned with PDF viewport
      await buildTextLayer(page, viewport);

      // Render highlights, emphases, post-its, and dashed connectors
      renderAnnotationsAndPostits();
    }

    async function buildTextLayer(page, viewport) {
      textLayerEl.innerHTML = '';
      try {
        const textContent = await page.getTextContent();
        const frag = document.createDocumentFragment();
        const Util = global.pdfjsLib?.Util;

        textContent.items.forEach((it) => {
          if (!it.str) return;
          const span = document.createElement('span');
          span.textContent = it.str;
          span.className = 'pdfv-text-span';

          const tx = Util
            ? Util.transform(viewport.transform, it.transform)
            : [it.transform[0] * zoomScale, it.transform[1] * zoomScale, it.transform[2] * zoomScale, -it.transform[3] * zoomScale, it.transform[4] * zoomScale, viewport.height - it.transform[5] * zoomScale];

          const fontHeight = Math.hypot(tx[2], tx[3]) || Math.abs(tx[0]) || 12;
          const angle = Math.atan2(tx[1], tx[0]);
          const left = tx[4];
          const top = tx[5] - fontHeight;

          span.style.left = `${left}px`;
          span.style.top = `${top}px`;
          span.style.fontSize = `${fontHeight}px`;
          span.style.lineHeight = '1';
          if (it.width && it.width > 0) {
            span.style.width = `${it.width * zoomScale}px`;
          }
          if (Math.abs(angle) > 0.01) {
            span.style.transform = `rotate(${angle}rad)`;
          }
          frag.appendChild(span);
        });
        textLayerEl.appendChild(frag);
      } catch (err) {
        console.warn('PDF text layer skipped:', err);
      }
    }

    // ---- Render Annotations (Highlights / Emphases) + Draggable Post-its + Dashed SVG Connectors ----
    function renderAnnotationsAndPostits() {
      const pageAnnots = state.annotations.filter((a) => Number(a.page) === curPage);
      const pagePostits = state.postits.filter((p) => Number(p.page) === curPage);

      // 1. Render highlights & text emphases
      annotLayerEl.innerHTML = pageAnnots.map((a) => {
        const col = getColor(a.color);
        const isPostitLink = a.kind === 'postit';
        const isFocused = focusedPostitId && pagePostits.some((p) => p.id === focusedPostitId && p.annotId === a.id);
        return (a.rects || []).map((r) => {
          let style = `left:${r.x * 100}%; top:${r.y * 100}%; width:${r.w * 100}%; height:${r.h * 100}%;`;
          if (a.kind === 'highlight' || isPostitLink) {
            style += ` background:${col.hl};`;
          } else if (a.kind === 'underline') {
            style += ` border-bottom: 2.5px solid ${col.strong}; background: ${col.hl.replace(/0\.4[0-9]/, '0.14')};`;
          } else if (a.kind === 'box') {
            style += ` border: 2px solid ${col.strong}; background: ${col.hl.replace(/0\.4[0-9]/, '0.18')};`;
          }
          return `<div class="pdfv-annot-rect is-${esc(a.kind)}${isFocused ? ' is-focused' : ''}" data-annot-id="${esc(a.id)}" style="${style}" title="${esc(a.quote || '주석 (우클릭 삭제)')}"></div>`;
        }).join('');
      }).join('');

      // Click/right-click on annotation rect
      annotLayerEl.querySelectorAll('.pdfv-annot-rect').forEach((el) => {
        el.addEventListener('click', (e) => {
          e.stopPropagation();
          const aid = el.dataset.annotId;
          const linkedPostit = state.postits.find((p) => p.annotId === aid);
          if (linkedPostit) {
            focusedPostitId = linkedPostit.id;
            renderAnnotationsAndPostits();
            const card = postitsLayerEl.querySelector(`[data-postit-id="${linkedPostit.id}"] textarea`);
            card?.focus();
          }
        });
        el.addEventListener('contextmenu', (e) => {
          e.preventDefault();
          const aid = el.dataset.annotId;
          if (confirm('이 형광펜/강조 주석을 삭제할까요?')) {
            deleteAnnotation(aid);
          }
        });
      });

      // 2. Render draggable Post-it notes for this page
      postitsLayerEl.innerHTML = pagePostits.map((p) => {
        const col = getColor(p.color);
        const isFocused = focusedPostitId === p.id;
        return `
          <div class="pdfv-postit-card${isFocused ? ' is-focused' : ''}${p.collapsed ? ' is-collapsed' : ''}"
            data-postit-id="${esc(p.id)}"
            style="left:${Math.round(p.x)}px; top:${Math.round(p.y)}px; --pi-bg:${col.bg}; --pi-bd:${col.border}; --pi-acc:${col.strong}; --pi-tx:${col.text};">
            <div class="pdfv-pi-head" data-pi-drag="${esc(p.id)}" title="드래그하여 포스트잇 위치 이동">
              <span class="pdfv-pi-grip">⋮⋮ 📌</span>
              <div class="pdfv-pi-dots">
                ${PALETTE.map((c) => `<button type="button" class="pdfv-pi-dot${p.color === c.id ? ' active' : ''}" data-pi-recolor="${esc(p.id)}" data-pi-col="${c.id}" style="background:${c.strong};" title="${c.label}"></button>`).join('')}
              </div>
              <button type="button" class="pdfv-pi-btn" data-pi-collapse="${esc(p.id)}" title="${p.collapsed ? '펼치기' : '접기'}">${p.collapsed ? '▾' : '▴'}</button>
              <button type="button" class="pdfv-pi-btn" data-pi-del="${esc(p.id)}" title="삭제">✕</button>
            </div>
            ${p.quote ? `<div class="pdfv-pi-quote" title="${esc(p.quote)}">“${esc(p.quote.slice(0, 60))}${p.quote.length > 60 ? '…' : ''}”</div>` : ''}
            <textarea class="pdfv-pi-textarea" data-pi-text="${esc(p.id)}" rows="3" placeholder="포스트잇 메모 입력...">${esc(p.text || '')}</textarea>
          </div>
        `;
      }).join('');

      // Bind Post-it interactions (drag anywhere inside board, edit, recolor, collapse, delete)
      postitsLayerEl.querySelectorAll('.pdfv-postit-card').forEach((cardEl) => {
        const pid = cardEl.dataset.postitId;
        const postit = state.postits.find((p) => p.id === pid);
        if (!postit) return;

        cardEl.addEventListener('mousedown', () => {
          if (focusedPostitId !== pid) {
            focusedPostitId = pid;
            postitsLayerEl.querySelectorAll('.pdfv-postit-card').forEach((c) => c.classList.toggle('is-focused', c.dataset.postitId === pid));
            drawDashedConnectors();
          }
        });

        // Smooth Drag-anywhere inside viewer window!
        const headEl = cardEl.querySelector('[data-pi-drag]');
        headEl?.addEventListener('mousedown', (e) => {
          if (e.target.closest('button')) return;
          e.preventDefault();
          e.stopPropagation();
          const startX = e.clientX;
          const startY = e.clientY;
          const origX = postit.x;
          const origY = postit.y;
          cardEl.classList.add('is-dragging');

          const onMove = (mv) => {
            const dx = mv.clientX - startX;
            const dy = mv.clientY - startY;
            const maxX = Math.max(20, boardEl.scrollWidth - cardEl.offsetWidth - 8);
            const maxY = Math.max(20, boardEl.scrollHeight - cardEl.offsetHeight - 8);
            postit.x = Math.max(8, Math.min(maxX, origX + dx));
            postit.y = Math.max(8, Math.min(maxY, origY + dy));
            cardEl.style.left = `${Math.round(postit.x)}px`;
            cardEl.style.top = `${Math.round(postit.y)}px`;
            drawDashedConnectors();
          };

          const onUp = () => {
            document.removeEventListener('mousemove', onMove);
            document.removeEventListener('mouseup', onUp);
            cardEl.classList.remove('is-dragging');
            persistState();
          };

          document.addEventListener('mousemove', onMove);
          document.addEventListener('mouseup', onUp);
        });

        const ta = cardEl.querySelector('[data-pi-text]');
        ta?.addEventListener('input', () => {
          postit.text = ta.value;
          persistState();
        });

        cardEl.querySelectorAll('[data-pi-recolor]').forEach((b) => {
          b.addEventListener('click', (e) => {
            e.stopPropagation();
            const nextCol = b.dataset.piCol || 'yellow';
            postit.color = nextCol;
            const linkedAnnot = state.annotations.find((a) => a.id === postit.annotId);
            if (linkedAnnot) linkedAnnot.color = nextCol;
            persistState();
            renderAnnotationsAndPostits();
          });
        });

        cardEl.querySelector('[data-pi-collapse]')?.addEventListener('click', (e) => {
          e.stopPropagation();
          postit.collapsed = !postit.collapsed;
          persistState();
          renderAnnotationsAndPostits();
        });

        cardEl.querySelector('[data-pi-del]')?.addEventListener('click', (e) => {
          e.stopPropagation();
          deletePostit(pid);
        });
      });

      // 3. Draw thin dashed connectors between highlighted text & Post-its
      requestAnimationFrame(drawDashedConnectors);
    }

    function drawDashedConnectors() {
      const boardRect = boardEl.getBoundingClientRect();
      const pageRect = pageWrapEl.getBoundingClientRect();
      if (!boardRect.width || !pageRect.width) return;

      const svgW = Math.max(boardEl.scrollWidth, boardRect.width);
      const svgH = Math.max(boardEl.scrollHeight, boardRect.height);
      connectorSvg.setAttribute('width', String(svgW));
      connectorSvg.setAttribute('height', String(svgH));
      connectorSvg.setAttribute('viewBox', `0 0 ${svgW} ${svgH}`);

      const pageOffsetX = pageRect.left - boardRect.left;
      const pageOffsetY = pageRect.top - boardRect.top;
      const pageW = pageRect.width;
      const pageH = pageRect.height;

      const pagePostits = state.postits.filter((p) => Number(p.page) === curPage);
      const lines = [];

      pagePostits.forEach((p) => {
        const annot = state.annotations.find((a) => a.id === p.annotId);
        const cardEl = postitsLayerEl.querySelector(`[data-postit-id="${p.id}"]`);
        if (!annot || !annot.rects?.length || !cardEl) return;

        const col = getColor(p.color);
        const isFocused = focusedPostitId === p.id;

        // Compute bounding box of the highlighted text rects in board coordinates
        let minX = Infinity, minY = Infinity, maxX = -Infinity, maxY = -Infinity;
        annot.rects.forEach((r) => {
          const rx1 = pageOffsetX + r.x * pageW;
          const ry1 = pageOffsetY + r.y * pageH;
          const rx2 = rx1 + r.w * pageW;
          const ry2 = ry1 + r.h * pageH;
          if (rx1 < minX) minX = rx1;
          if (ry1 < minY) minY = ry1;
          if (rx2 > maxX) maxX = rx2;
          if (ry2 > maxY) maxY = ry2;
        });

        const cardX = p.x;
        const cardY = p.y;
        const cardW = cardEl.offsetWidth || 210;
        const cardH = cardEl.offsetHeight || 110;
        const cardCx = cardX + cardW / 2;
        const cardCy = cardY + cardH / 2;
        const textCx = (minX + maxX) / 2;
        const textCy = (minY + maxY) / 2;

        // Pick closest horizontal edge between highlighted text and post-it card
        let ax, ay, px, py;
        if (cardCx >= textCx) {
          ax = maxX;
          ay = textCy;
          px = cardX;
          py = Math.max(cardY + 14, Math.min(cardY + cardH - 14, textCy));
        } else {
          ax = minX;
          ay = textCy;
          px = cardX + cardW;
          py = Math.max(cardY + 14, Math.min(cardY + cardH - 14, textCy));
        }

        const cpx1 = ax + (px - ax) * 0.45;
        const cpy1 = ay;
        const cpx2 = px - (px - ax) * 0.45;
        const cpy2 = py;

        const strokeW = isFocused ? 2 : 1.35;
        const opacity = isFocused ? 0.95 : 0.78;
        lines.push(`
          <path d="M ${ax.toFixed(1)} ${ay.toFixed(1)} C ${cpx1.toFixed(1)} ${cpy1.toFixed(1)}, ${cpx2.toFixed(1)} ${cpy2.toFixed(1)}, ${px.toFixed(1)} ${py.toFixed(1)}"
            fill="none" stroke="${col.strong}" stroke-width="${strokeW}" stroke-dasharray="4 3" stroke-linecap="round" opacity="${opacity}" />
          <circle cx="${ax.toFixed(1)}" cy="${ay.toFixed(1)}" r="${isFocused ? 4 : 3}" fill="${col.strong}" opacity="${opacity}" />
          <circle cx="${px.toFixed(1)}" cy="${py.toFixed(1)}" r="${isFocused ? 3.5 : 2.5}" fill="#ffffff" stroke="${col.strong}" stroke-width="1.5" opacity="${opacity}" />
        `);
      });

      connectorSvg.innerHTML = lines.join('');
    }

    // ---- Create / Delete Annotations & Post-its ----
    function createAnnotation(kind, rects, quote = '') {
      if (!rects || rects.length === 0) return null;
      const annotId = genId('an');
      const annot = {
        id: annotId,
        page: curPage,
        kind, // 'highlight' | 'underline' | 'box' | 'postit'
        color: activeColor,
        rects,
        quote: String(quote || '').trim(),
        createdAt: Date.now()
      };
      state.annotations.push(annot);

      if (kind === 'postit') {
        const boardRect = boardEl.getBoundingClientRect();
        const pageRect = pageWrapEl.getBoundingClientRect();
        const pageOffsetX = pageRect.left - boardRect.left;
        const pageOffsetY = pageRect.top - boardRect.top;
        const firstR = rects[0];
        const anchorY = pageOffsetY + firstR.y * pageRect.height;

        // Place post-it cleanly to the right margin of the page (staggered if needed)
        const existingOnPage = state.postits.filter((p) => Number(p.page) === curPage).length;
        const spawnX = Math.min(
          Math.max(16, pageOffsetX + pageRect.width + 24),
          Math.max(24, boardEl.scrollWidth - 235)
        );
        const spawnY = Math.max(16, Math.min(boardEl.scrollHeight - 150, anchorY - 12 + (existingOnPage % 4) * 18));

        const postit = {
          id: genId('pi'),
          annotId,
          page: curPage,
          color: activeColor,
          quote: annot.quote,
          text: '',
          x: spawnX,
          y: spawnY,
          collapsed: false,
          createdAt: Date.now()
        };
        state.postits.push(postit);
        focusedPostitId = postit.id;
        persistState();
        renderAnnotationsAndPostits();
        onToast('📌 포스트잇이 생성되었습니다. 드래그하여 자유롭게 이동할 수 있습니다.');
        setTimeout(() => {
          postitsLayerEl.querySelector(`[data-postit-id="${postit.id}"] textarea`)?.focus();
        }, 30);
        return annot;
      }

      persistState();
      renderAnnotationsAndPostits();
      const labelMap = { highlight: '형광펜', underline: '밑줄 강조', box: '박스 강조' };
      onToast(`✨ ${labelMap[kind] || '주석'} 적용됨`);
      return annot;
    }

    function deleteAnnotation(annotId) {
      state.annotations = state.annotations.filter((a) => a.id !== annotId);
      state.postits = state.postits.filter((p) => p.annotId !== annotId);
      persistState();
      renderAnnotationsAndPostits();
    }

    function deletePostit(postitId) {
      const p = state.postits.find((x) => x.id === postitId);
      if (p) {
        state.annotations = state.annotations.filter((a) => a.id !== p.annotId);
        state.postits = state.postits.filter((x) => x.id !== postitId);
      }
      if (focusedPostitId === postitId) focusedPostitId = null;
      persistState();
      renderAnnotationsAndPostits();
    }

    // ---- Text Selection Handling (Drag Text -> Popup or Immediate Tool) ----
    function extractNormalizedSelection() {
      const sel = window.getSelection();
      if (!sel || sel.isCollapsed || sel.rangeCount === 0) return null;
      const range = sel.getRangeAt(0);
      if (!textLayerEl.contains(range.commonAncestorContainer)) return null;
      const quote = String(sel.toString() || '').replace(/\s+/g, ' ').trim();
      if (!quote) return null;

      const pageRect = pageWrapEl.getBoundingClientRect();
      if (!pageRect.width || !pageRect.height) return null;

      const clientRects = Array.from(range.getClientRects()).filter((r) => r.width > 1 && r.height > 1);
      if (!clientRects.length) return null;

      const normRects = clientRects.map((r) => ({
        x: Math.max(0, Math.min(1, (r.left - pageRect.left) / pageRect.width)),
        y: Math.max(0, Math.min(1, (r.top - pageRect.top) / pageRect.height)),
        w: Math.max(0.004, Math.min(1, r.width / pageRect.width)),
        h: Math.max(0.006, Math.min(1, r.height / pageRect.height))
      }));

      const lastR = clientRects[0];
      return { rects: normRects, quote, anchorClientX: lastR.left + lastR.width / 2, anchorClientY: lastR.top };
    }

    textLayerEl.addEventListener('mouseup', () => {
      setTimeout(() => {
        const info = extractNormalizedSelection();
        if (!info) {
          hideSelPop();
          return;
        }
        if (activeTool !== 'select') {
          createAnnotation(activeTool, info.rects, info.quote);
          try { window.getSelection()?.removeAllRanges(); } catch (_) {}
          return;
        }
        // In 'select' mode -> show floating action bar right above the dragged text!
        pendingSelection = info;
        const stageRect = stageEl.getBoundingClientRect();
        const left = Math.max(12, Math.min(stageRect.width - 280, info.anchorClientX - stageRect.left - 120));
        const top = Math.max(12, info.anchorClientY - stageRect.top + stageEl.scrollTop - 44);
        selPopEl.style.left = `${left}px`;
        selPopEl.style.top = `${top}px`;
        selPopEl.style.display = 'flex';
      }, 10);
    });

    selPopEl.querySelectorAll('[data-pv-act]').forEach((btn) => {
      btn.addEventListener('mousedown', (e) => e.preventDefault());
      btn.addEventListener('click', () => {
        if (!pendingSelection) return;
        const kind = btn.dataset.pvAct;
        createAnnotation(kind, pendingSelection.rects, pendingSelection.quote);
        hideSelPop();
        try { window.getSelection()?.removeAllRanges(); } catch (_) {}
      });
    });

    stageEl.addEventListener('contextmenu', (e) => {
      if (e.target.closest('.pdfv-annot-rect, .pdfv-postit-card')) return;
      const selTxt = String(window.getSelection?.()?.toString?.() || '').replace(/\s+/g, ' ').trim()
        || String(pendingSelection?.quote || '').trim();
      if (!selTxt) return;
      if (typeof global.BrainShowSelectionCardContextMenu === 'function') {
        e.preventDefault();
        e.stopPropagation();
        hideSelPop();
        global.BrainShowSelectionCardContextMenu(e.clientX, e.clientY, selTxt, opts?.item || null);
      }
    });

    // ---- Area-Drag Fallback (for scanned PDFs when highlight/underline/box/postit tool is selected & no text is selected) ----
    pageWrapEl.addEventListener('mousedown', (e) => {
      if (e.button !== 0) return;
      if (activeTool === 'select') {
        if (!e.target.closest('.pdfv-sel-pop')) hideSelPop();
        return;
      }
      // If user is starting on a text span, allow native text selection unless holding Alt
      if (e.target.classList.contains('pdfv-text-span') && !e.altKey) return;

      e.preventDefault();
      const pageRect = pageWrapEl.getBoundingClientRect();
      const startX = e.clientX - pageRect.left;
      const startY = e.clientY - pageRect.top;
      let moved = false;

      const onMove = (mv) => {
        const curX = Math.max(0, Math.min(pageRect.width, mv.clientX - pageRect.left));
        const curY = Math.max(0, Math.min(pageRect.height, mv.clientY - pageRect.top));
        if (!moved && Math.hypot(curX - startX, curY - startY) < 8) return;
        moved = true;
        const x = Math.min(startX, curX);
        const y = Math.min(startY, curY);
        const w = Math.abs(curX - startX);
        const h = Math.abs(curY - startY);
        dragBoxEl.style.display = 'block';
        dragBoxEl.style.left = `${x}px`;
        dragBoxEl.style.top = `${y}px`;
        dragBoxEl.style.width = `${w}px`;
        dragBoxEl.style.height = `${h}px`;
      };

      const onUp = (up) => {
        document.removeEventListener('mousemove', onMove);
        document.removeEventListener('mouseup', onUp);
        dragBoxEl.style.display = 'none';
        if (!moved) return;
        const curX = Math.max(0, Math.min(pageRect.width, up.clientX - pageRect.left));
        const curY = Math.max(0, Math.min(pageRect.height, up.clientY - pageRect.top));
        const x = Math.min(startX, curX) / pageRect.width;
        const y = Math.min(startY, curY) / pageRect.height;
        const w = Math.abs(curX - startX) / pageRect.width;
        const h = Math.abs(curY - startY) / pageRect.height;
        if (w > 0.008 && h > 0.008) {
          createAnnotation(activeTool, [{ x, y, w, h }], '');
        }
      };

      document.addEventListener('mousemove', onMove);
      document.addEventListener('mouseup', onUp);
    });

    // ---- Side Annotations List Panel ----
    function renderSideList() {
      if (!sideListEl) return;
      const kindNames = { highlight: '형광펜', underline: '밑줄강조', box: '박스강조', postit: '포스트잇' };
      const sorted = [...state.annotations].sort((a, b) => (a.page - b.page) || ((a.createdAt || 0) - (b.createdAt || 0)));
      sideListEl.innerHTML = `
        <div class="pdfv-sl-head">
          <span>📑 주석 · 포스트잇 (${sorted.length})</span>
          <button type="button" class="pdfv-pi-btn" data-sl-close="1">✕</button>
        </div>
        <div class="pdfv-sl-body">
          ${sorted.length === 0
            ? `<div class="pdfv-sl-empty">아직 주석이 없습니다.<br>PDF 글자를 드래그해 형광펜·강조·포스트잇을 만들어 보세요.</div>`
            : sorted.map((a) => {
                const col = getColor(a.color);
                const pi = a.kind === 'postit' ? state.postits.find((p) => p.annotId === a.id) : null;
                return `
                  <div class="pdfv-sl-item" data-sl-jump-page="${a.page}" data-sl-pi="${esc(pi?.id || '')}" style="border-left-color:${col.strong};">
                    <div class="pdfv-sl-item-top">
                      <span class="pdfv-sl-badge" style="background:${col.bg}; color:${col.text};">p.${a.page} · ${kindNames[a.kind] || '주석'}</span>
                      <button type="button" class="pdfv-pi-btn" data-sl-del="${esc(a.id)}" title="삭제">✕</button>
                    </div>
                    ${a.quote ? `<div class="pdfv-sl-quote">“${esc(a.quote.slice(0, 70))}”</div>` : ''}
                    ${pi?.text ? `<div class="pdfv-sl-note">${esc(pi.text)}</div>` : ''}
                  </div>
                `;
              }).join('')}
        </div>
      `;
      sideListEl.querySelector('[data-sl-close]')?.addEventListener('click', () => {
        showListPanel = false;
        sideListEl.style.display = 'none';
      });
      sideListEl.querySelectorAll('[data-sl-del]').forEach((b) => {
        b.addEventListener('click', (e) => {
          e.stopPropagation();
          deleteAnnotation(b.dataset.slDel);
        });
      });
      sideListEl.querySelectorAll('[data-sl-jump-page]').forEach((el) => {
        el.addEventListener('click', () => {
          const p = Number(el.dataset.slJumpPage || 1);
          const pid = el.dataset.slPi || null;
          focusedPostitId = pid || null;
          renderPage(p);
        });
      });
    }

    // ---- Load PDF from URL / ArrayBuffer / File ----
    async function loadPdfSource(source, displayName = '', customKey = '') {
      try {
        const pdfjsLib = await ensurePdfJs();
        const params = typeof source === 'string'
          ? { url: source, cMapUrl: 'apps/ocr-extractor/libs/cmaps/', cMapPacked: true }
          : { data: source, cMapUrl: 'apps/ocr-extractor/libs/cmaps/', cMapPacked: true };

        pdfDoc = await pdfjsLib.getDocument(params).promise;
        totalPages = pdfDoc.numPages || 1;
        curPage = 1;
        if (displayName) pdfSourceName = displayName;
        if (customKey) storageKey = customKey;
        filenameEl.textContent = pdfSourceName || 'PDF 문서';
        loadStateForDoc();
        updateListBadge();

        emptyDropEl.style.display = 'none';
        boardEl.style.display = 'flex';
        await renderPage(1);
      } catch (err) {
        console.error('PDF load failed:', err);
        onToast(`⚠️ PDF를 열 수 없습니다: ${err?.message || err}`);
      }
    }

    async function handleFileObject(file) {
      if (!file) return;
      if (!/\.pdf$/i.test(file.name) && file.type !== 'application/pdf') {
        onToast('PDF 파일(.pdf)만 열 수 있습니다.');
        return;
      }
      const buf = await file.arrayBuffer();
      const key = `${file.name}_${file.size}`;
      await loadPdfSource(new Uint8Array(buf), file.name, key);
      onToast(`📖 "${file.name}" 열림 (${totalPages}페이지)`);
    }

    // ---- Toolbar & Drag-Drop Bindings ----
    $pv('open-file')?.addEventListener('click', () => fileInput?.click());
    $pv('empty-open-btn')?.addEventListener('click', () => fileInput?.click());
    fileInput?.addEventListener('change', (e) => {
      const f = e.target.files?.[0];
      if (f) handleFileObject(f);
      fileInput.value = '';
    });

    stageEl.addEventListener('dragover', (e) => {
      e.preventDefault();
      stageEl.classList.add('is-drag-over');
    });
    stageEl.addEventListener('dragleave', () => stageEl.classList.remove('is-drag-over'));
    stageEl.addEventListener('drop', (e) => {
      e.preventDefault();
      stageEl.classList.remove('is-drag-over');
      const f = e.dataTransfer?.files?.[0];
      if (f) handleFileObject(f);
    });

    $pv('prev')?.addEventListener('click', () => { if (curPage > 1) renderPage(curPage - 1); });
    $pv('next')?.addEventListener('click', () => { if (curPage < totalPages) renderPage(curPage + 1); });
    pageInp?.addEventListener('change', () => renderPage(Number(pageInp.value || 1)));
    $pv('zoom-out')?.addEventListener('click', () => { zoomScale = savePdfZoomScale(zoomScale - 0.15); renderPage(curPage); });
    $pv('zoom-in')?.addEventListener('click', () => { zoomScale = savePdfZoomScale(zoomScale + 0.15); renderPage(curPage); });

    shell.querySelectorAll('[data-pv-tool]').forEach((b) => {
      b.addEventListener('click', () => setActiveTool(b.dataset.pvTool || 'select'));
    });
    shell.querySelectorAll('[data-pv-color]').forEach((b) => {
      b.addEventListener('click', () => {
        activeColor = b.dataset.pvColor || 'yellow';
        shell.querySelectorAll('[data-pv-color]').forEach((x) => x.classList.toggle('active', x.dataset.pvColor === activeColor));
      });
    });
    $pv('toggle-list')?.addEventListener('click', () => {
      showListPanel = !showListPanel;
      sideListEl.style.display = showListPanel ? 'flex' : 'none';
      if (showListPanel) renderSideList();
      setTimeout(drawDashedConnectors, 30);
    });

    // Redraw connectors on resize
    const ro = typeof ResizeObserver !== 'undefined' ? new ResizeObserver(() => drawDashedConnectors()) : null;
    if (ro) ro.observe(stageEl);

    setActiveTool('select');

    if (options.pdfUrl) {
      await loadPdfSource(options.pdfUrl, pdfSourceName, storageKey || options.pdfUrl.slice(-40));
    }

    return {
      loadPdfSource,
      handleFileObject,
      renderPage,
      destroy() {
        try { ro?.disconnect(); } catch (_) {}
      }
    };
  }

  global.BrainPdfViewer = {
    mountPdfViewer
  };
})(window);
