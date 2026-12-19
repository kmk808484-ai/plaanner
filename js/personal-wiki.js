(function (global) {
  'use strict';

  function esc(s) {
    return String(s ?? '')
      .replace(/&/g, '&amp;')
      .replace(/</g, '&lt;')
      .replace(/>/g, '&gt;')
      .replace(/"/g, '&quot;');
  }

  function cleanTitle(name) {
    return String(name || '').replace(/\.md$/i, '').trim();
  }

  // Default: keep uncategorized collapsed so Resource categories stand out calmly
  const openCategories = new Set(['전체']);
  let activeMountRefresh = null;

  function pickWikiIcon(doc, title, category) {
    if (doc?.wikiIcon) return doc.wikiIcon;
    if (doc?.icon && doc.icon !== '📄') return doc.icon;
    const hay = `${title || ''} ${category || ''}`.toLowerCase();
    if (/latex|수식|라플라스|수학|공학|열유체|미적분|제어/.test(hay)) return '∑';
    if (/홈|home|digital garden/.test(hay)) return '🏡';
    if (/ai|보고서|프롬프트/.test(hay)) return '🤖';
    if (/가이드|연결|규범/.test(hay)) return '🌱';
    if (/v0\.|버전|요구사항|수정사항/.test(hay)) return '📘';
    return '📝';
  }

  // ---- Unified Source: All Resource (S) Cards in BrainStore ARE Wiki Pages ----
  function getAllPages() {
    const Store = global.BrainStore;
    if (!Store) return [];
    const docs = Store.collectAllNodes(Store.state.fileSystem)
      .filter((n) => {
        if (!n || n.type !== 'doc') return false;
        const r = Store.getCardRole(n);
        if (r === 'S') return true;
        if (r === 'N') {
          const rels = Store.getRelationsForNode(n.id);
          return (rels.resources || []).some((x) => x.node?.type === 'para-entity');
        }
        return false;
      });
    return docs.map((doc) => {
      const rels = Store.getRelationsForNode(doc.id);
      const resEnt = (rels.resources || []).find((x) => x.node?.type === 'para-entity')?.node || null;
      const title = cleanTitle(doc.name);
      const category = resEnt ? resEnt.name : '미분류 자료';
      return {
        id: doc.id,
        doc,
        title,
        icon: pickWikiIcon(doc, title, category),
        code: Store.getCardHierarchyCode ? Store.getCardHierarchyCode(doc) : '',
        categoryId: resEnt ? resEnt.id : 'uncategorized',
        category,
        coreSummary: String(doc.wikiCoreSummary || '').trim(),
        tags: Store.getCardTags(doc),
        content: String(doc.summary || ''),
        updatedAt: doc.updatedAt || doc.createdAt || 0
      };
    });
  }

  function findPageByTitle(title) {
    const t = cleanTitle(title).toLowerCase();
    if (!t) return null;
    return getAllPages().find((p) => p.title.toLowerCase() === t) || null;
  }

  function findPageById(id) {
    if (!id) return null;
    return getAllPages().find((p) => p.id === id) || null;
  }

  function getCoreSummaryByTitle(title) {
    const p = findPageByTitle(title);
    if (!p) return null;
    const fallback = String(p.content || '').replace(/^#+\s*/gm, '').replace(/\s+/g, ' ').trim().slice(0, 120);
    return {
      title: p.title,
      code: p.code,
      category: p.category,
      core: p.coreSummary || fallback || '핵심 요약이 아직 작성되지 않았습니다.'
    };
  }

  function ensurePage(title, resourceEntId = '') {
    const clean = cleanTitle(title);
    if (!clean) return null;
    const existing = findPageByTitle(clean);
    if (existing) return existing;

    const Store = global.BrainStore;
    if (!Store) return null;
    const targetFolder = (Store.state.fileSystem.children || []).find((c) => c.type === 'folder') || Store.state.fileSystem;
    if (!Array.isArray(targetFolder.children)) targetFolder.children = [];

    const newDoc = Store.touchNode({
      id: Store.genId(),
      type: 'doc',
      name: `${clean}.md`,
      icon: '📄',
      tag: '#자료 #나무위키',
      customTags: ['자료', '나무위키'],
      cardRole: 'S',
      cardKind: 'note',
      wikiCoreSummary: '',
      summary: `# ${clean}\n\n여기에 내용을 작성하세요.\n`,
      link: ''
    });
    targetFolder.children.unshift(newDoc);
    if (resourceEntId && resourceEntId !== 'uncategorized' && Store.findParaEntity(resourceEntId)) {
      Store.addRelation({ sourceId: newDoc.id, targetId: resourceEntId, type: 'resource', label: '위키 분류' });
    }
    Store.logChange({ category: 'wiki', message: `나무위키 자료 추가: "${clean}"` });
    Store.persistFS();
    return findPageById(newDoc.id);
  }

  function deleteWikiPage(pageId) {
    const Store = global.BrainStore;
    if (!Store || !pageId) return false;
    const found = Store.findNodeAndParent(pageId);
    if (!found || !found.parent || !Array.isArray(found.parent.children)) return false;
    const title = cleanTitle(found.node?.name);
    Store.saveStateForUndo();
    found.parent.children = found.parent.children.filter((c) => c.id !== pageId);
    Store.state.relations = (Store.state.relations || []).filter((r) => r.sourceId !== pageId && r.targetId !== pageId);
    Store.persistRelations();
    Store.persistFS();
    Store.logChange({ category: 'wiki', message: `나무위키 자료 삭제: "${title}"` });
    return true;
  }

  // Extract @wiki links from any markdown string
  function extractWikiLinks(text) {
    const out = new Set();
    const s = String(text || '');
    const bracketRe = /(?<!@)@\[([^\]]+)\]/g;
    let m;
    while ((m = bracketRe.exec(s)) !== null) {
      const t = m[1].trim();
      if (t) out.add(t);
    }
    const wordRe = /(?:^|[\s(])@([가-힣A-Za-z0-9_]{2,30})(?=$|[\s.,;:!?)])/g;
    while ((m = wordRe.exec(s)) !== null) {
      const t = m[1].trim();
      if (t && !/^(PC|폰|외출|집|회의|15분|30분|1시간|2시간|높음|중간|낮음)$/i.test(t)) out.add(t);
    }
    return Array.from(out);
  }

  function findDocNodeByTitle(title) {
    const clean = cleanTitle(title).toLowerCase();
    if (!clean) return null;
    const Store = global.BrainStore;
    if (!Store) return null;
    const allDocs = Store.collectAllNodes(Store.state.fileSystem).filter((n) => n && n.type === 'doc');
    return allDocs.find((d) => cleanTitle(d.name).toLowerCase() === clean)
      || allDocs.find((d) => cleanTitle(d.name).toLowerCase().includes(clean))
      || null;
  }

  function truncLabel(s, maxLen = 13) {
    const str = String(s || '').trim();
    return str.length > maxLen ? `${str.slice(0, maxLen - 1)}…` : str;
  }

  function getDocPrimaryNextAction(doc) {
    if (!doc) return '';
    const acts = Array.isArray(doc.nextActions) ? doc.nextActions : [];
    const open = acts.find((a) => a && !a.done && String(a.text || '').trim());
    if (open) return String(open.text).trim();
    const first = acts.find((a) => a && String(a.text || '').trim());
    return first ? String(first.text).trim() : '';
  }

  function build2DWorkflowSvg(doc, opts = {}) {
    if (!doc) return '';
    const Store = global.BrainStore;
    const interactive = Boolean(opts.interactive);
    const title = cleanTitle(doc.name);

    // Top: Parent Card or Selected Project(s)
    const parentDoc = (Store && doc.parentCardId) ? Store.findNodeAndParent(doc.parentCardId)?.node : null;
    let parentProjs = Array.isArray(opts.selectedProjects) ? opts.selectedProjects : null;
    if (!parentProjs && Store) {
      const rels = Store.getRelationsForNode(doc.id);
      parentProjs = (rels.projects || []).map((x) => x.node).filter(Boolean);
    }
    const topProj = (parentProjs && parentProjs.length > 0) ? parentProjs[0] : null;

    // Left / Right: Previous & Next Step Cards (2D horizontal workflow axis!)
    const prevDoc = (Store && doc.prevStepId) ? Store.findNodeAndParent(doc.prevStepId)?.node : null;
    const nextDoc = (Store && doc.nextStepId) ? Store.findNodeAndParent(doc.nextStepId)?.node : null;

    // Bottom: Ordered Sub-Cards required to execute this step
    // - 완료되지 않은 하위 카드가 왼쪽에서 제일 먼저 보이고, 완료된 카드는 오른쪽으로 정렬되어 밀려남
    const rawSubs = Store ? Store.getSubCards(doc.id, opts.isItemVisible || null) : [];
    const subSeen = new Set();
    const unifiedSubs = [];
    rawSubs.forEach((s) => {
      if (s && !subSeen.has(s.id) && s.id !== doc.parentCardId) {
        subSeen.add(s.id);
        unifiedSubs.push(s);
      }
    });
    const orderedSubs = [
      ...unifiedSubs.filter((s) => !s.completed),
      ...unifiedSubs.filter((s) => s.completed)
    ];
    const maxVisibleSubs = 4;
    const shownSubs = orderedSubs.slice(0, maxVisibleSubs);
    const extraSubCount = Math.max(0, orderedSubs.length - shownSubs.length);

    const uid = `wf2d_${Math.random().toString(36).slice(2, 7)}`;
    const W = 600, H = 266;
    const cx = 300;

    // Coordinates
    const topBox = { x: 202, y: 10, w: 196, h: 42 };
    const leftBox = { x: 14, y: 95, w: 156, h: 52 };
    const midBox = { x: 212, y: 90, w: 176, h: 62 };
    const rightBox = { x: 430, y: 95, w: 156, h: 52 };

    // Bottom row layout: shownSubs + (interactive ? 1 add slot : 0)
    const totalBottomSlots = shownSubs.length + (interactive ? 1 : (shownSubs.length === 0 ? 1 : 0));
    const slotW = totalBottomSlots >= 5 ? 104 : (totalBottomSlots === 4 ? 124 : 138);
    const slotGap = totalBottomSlots >= 5 ? 14 : 20;
    const totalRowW = totalBottomSlots * slotW + Math.max(0, totalBottomSlots - 1) * slotGap;
    const rowStartX = Math.max(12, Math.round((W - totalRowW) / 2));
    const subY = 198, subH = 52;

    const svgParts = [];

    // Marker definitions
    svgParts.push(`
      <defs>
        <marker id="${uid}_arr" viewBox="0 0 10 10" refX="8" refY="5" markerWidth="6" markerHeight="6" orient="auto-start-reverse">
          <path d="M 0 1.2 L 9 5 L 0 8.8 z" fill="#38bdf8" />
        </marker>
        <marker id="${uid}_arr_p" viewBox="0 0 10 10" refX="8" refY="5" markerWidth="6" markerHeight="6" orient="auto-start-reverse">
          <path d="M 0 1.2 L 9 5 L 0 8.8 z" fill="#818cf8" />
        </marker>
        <marker id="${uid}_arr_s" viewBox="0 0 10 10" refX="8" refY="5" markerWidth="5.5" markerHeight="5.5" orient="auto-start-reverse">
          <path d="M 0 1.2 L 9 5 L 0 8.8 z" fill="#10b981" />
        </marker>
        <linearGradient id="${uid}_midgrad" x1="0" y1="0" x2="1" y2="1">
          <stop offset="0%" stop-color="#4f46e5" />
          <stop offset="100%" stop-color="#0284c7" />
        </linearGradient>
      </defs>
    `);

    // Subtle 2D Axis labels
    svgParts.push(`
      <text x="16" y="84" class="wf2d-axis-lbl">◀ 이전 절차</text>
      <text x="584" y="84" text-anchor="end" class="wf2d-axis-lbl">다음 절차 ▶</text>
      <text x="16" y="188" class="wf2d-axis-lbl">▼ 하위 실행 카드 (순서)</text>
    `);

    // Connectors: Top -> Mid
    svgParts.push(`<line x1="${cx}" y1="${topBox.y + topBox.h}" x2="${cx}" y2="${midBox.y - 3}" stroke="#818cf8" stroke-width="1.8" marker-end="url(#${uid}_arr_p)" />`);

    // Connectors: Left -> Mid -> Right
    svgParts.push(`<line x1="${leftBox.x + leftBox.w}" y1="121" x2="${midBox.x - 3}" y2="121" stroke="${prevDoc ? '#38bdf8' : 'rgba(148,163,184,0.45)'}" stroke-width="1.8" ${prevDoc ? '' : 'stroke-dasharray="4 3"'} marker-end="url(#${uid}_arr)" />`);
    svgParts.push(`<line x1="${midBox.x + midBox.w}" y1="121" x2="${rightBox.x - 3}" y2="121" stroke="${nextDoc ? '#38bdf8' : 'rgba(148,163,184,0.45)'}" stroke-width="1.8" ${nextDoc ? '' : 'stroke-dasharray="4 3"'} marker-end="url(#${uid}_arr)" />`);

    // Connector: Mid -> Bottom Bus
    const busY = 175;
    svgParts.push(`<line x1="${cx}" y1="${midBox.y + midBox.h}" x2="${cx}" y2="${busY}" stroke="#10b981" stroke-width="1.6" />`);

    const subCenters = [];
    for (let i = 0; i < totalBottomSlots; i++) {
      subCenters.push(rowStartX + i * (slotW + slotGap) + slotW / 2);
    }
    if (subCenters.length > 1) {
      svgParts.push(`<line x1="${subCenters[0]}" y1="${busY}" x2="${subCenters[subCenters.length - 1]}" y2="${busY}" stroke="#10b981" stroke-width="1.4" opacity="0.65" />`);
    }
    subCenters.forEach((sx, i) => {
      const isAdd = i >= shownSubs.length;
      svgParts.push(`<line x1="${sx}" y1="${busY}" x2="${sx}" y2="${subY - 3}" stroke="${isAdd ? 'rgba(148,163,184,0.45)' : '#10b981'}" stroke-width="1.4" ${isAdd ? 'stroke-dasharray="3 3"' : ''} marker-end="url(#${uid}_arr_s)" />`);
    });
    // 하위 카드는 기본이 병렬(연결선 없음)이며, 실제로 nextStepId/prevStepId로 직렬 연결된 경우에만 화살표(→) 표시!
    for (let i = 0; i < shownSubs.length - 1; i++) {
      const curSub = shownSubs[i];
      const nextSub = shownSubs[i + 1];
      const isSerialLinked = (curSub?.nextStepId && curSub.nextStepId === nextSub?.id)
        || (nextSub?.prevStepId && nextSub.prevStepId === curSub?.id);
      if (isSerialLinked) {
        const x1 = rowStartX + i * (slotW + slotGap) + slotW;
        const x2 = rowStartX + (i + 1) * (slotW + slotGap) - 3;
        const my = subY + subH / 2;
        svgParts.push(`<line x1="${x1}" y1="${my}" x2="${x2}" y2="${my}" stroke="#10b981" stroke-width="1.5" marker-end="url(#${uid}_arr_s)" />`);
      }
    }

    // ---- TOP NODE (Parent Card / Project) ----
    if (parentDoc) {
      const pName = cleanTitle(parentDoc.name);
      svgParts.push(`
        <g class="wf2d-node is-parent${interactive ? ' is-clickable' : ''}" ${interactive ? `data-wf2d-open="${esc(parentDoc.id)}"` : ''}>
          <rect x="${topBox.x}" y="${topBox.y}" width="${topBox.w}" height="${topBox.h}" rx="9" class="wf2d-rect-parent" />
          <text x="${cx}" y="${topBox.y + 16}" text-anchor="middle" class="wf2d-kicker">⬆️ 상위 업무</text>
          <text x="${cx}" y="${topBox.y + 33}" text-anchor="middle" class="wf2d-label">${esc(truncLabel(pName, 18))}</text>
          <title>상위 업무: ${esc(pName)}${interactive ? ' (클릭하여 속성 열기)' : ''}</title>
        </g>
        ${interactive ? `
          <g class="wf2d-mini-act" data-wf2d-pick="parent" title="상위 업무 변경">
            <circle cx="${topBox.x + topBox.w - 24}" cy="${topBox.y + 4}" r="9" class="wf2d-act-bg" />
            <text x="${topBox.x + topBox.w - 24}" y="${topBox.y + 7.5}" text-anchor="middle" class="wf2d-act-txt">✎</text>
          </g>
          <g class="wf2d-mini-act is-del" data-wf2d-clear="parent" title="상위 할일 연결 취소">
            <circle cx="${topBox.x + topBox.w - 4}" cy="${topBox.y + 4}" r="9" class="wf2d-act-bg" />
            <text x="${topBox.x + topBox.w - 4}" y="${topBox.y + 7.5}" text-anchor="middle" class="wf2d-act-txt">✕</text>
          </g>
        ` : ''}
      `);
    } else if (topProj) {
      svgParts.push(`
        <g class="wf2d-node is-parent${interactive ? ' is-clickable' : ''}" ${interactive ? `data-wf2d-pick="parent"` : ''}>
          <rect x="${topBox.x}" y="${topBox.y}" width="${topBox.w}" height="${topBox.h}" rx="9" class="wf2d-rect-parent" />
          <text x="${cx}" y="${topBox.y + 16}" text-anchor="middle" class="wf2d-kicker">🚀 상위 프로젝트${parentProjs.length > 1 ? ` 외 ${parentProjs.length - 1}` : ''}</text>
          <text x="${cx}" y="${topBox.y + 33}" text-anchor="middle" class="wf2d-label">${esc(truncLabel(topProj.name, 18))}</text>
          <title>상위 프로젝트: ${esc(topProj.name)}${interactive ? ' (클릭하여 상위 업무 카드 지정 가능)' : ''}</title>
        </g>
        ${interactive ? `
          <g class="wf2d-mini-act is-del" data-wf2d-clear-proj="${esc(topProj.id)}" title="상위 프로젝트 지정 취소">
            <circle cx="${topBox.x + topBox.w - 4}" cy="${topBox.y + 4}" r="9" class="wf2d-act-bg" />
            <text x="${topBox.x + topBox.w - 4}" y="${topBox.y + 7.5}" text-anchor="middle" class="wf2d-act-txt">✕</text>
          </g>
        ` : ''}
      `);
    } else {
      svgParts.push(`
        <g class="wf2d-node is-empty${interactive ? ' is-clickable' : ''}" ${interactive ? `data-wf2d-pick="parent"` : ''}>
          <rect x="${topBox.x}" y="${topBox.y}" width="${topBox.w}" height="${topBox.h}" rx="9" class="wf2d-rect-empty" />
          <text x="${cx}" y="${topBox.y + 25}" text-anchor="middle" class="wf2d-empty-txt">${interactive ? '＋ 상위 업무 지정' : '상위 미지정'}</text>
        </g>
      `);
    }

    // ---- LEFT NODE (Previous Step: Next Action first, Outcome smaller below) ----
    if (prevDoc) {
      const pName = cleanTitle(prevDoc.name);
      const pNa = getDocPrimaryNextAction(prevDoc);
      const pMain = pNa ? `▶ ${pNa}` : pName;
      const pSub = pNa ? `결과: ${pName}` : (prevDoc.completed ? '✓ 완료 · 이전' : '◀ 이전 단계');
      svgParts.push(`
        <g class="wf2d-node is-step${prevDoc.completed ? ' is-done' : ''}${interactive ? ' is-clickable' : ''}" ${interactive ? `data-wf2d-open="${esc(prevDoc.id)}"` : ''}>
          <rect x="${leftBox.x}" y="${leftBox.y}" width="${leftBox.w}" height="${leftBox.h}" rx="9" class="wf2d-rect-step" />
          <text x="${leftBox.x + leftBox.w / 2}" y="${leftBox.y + 22}" text-anchor="middle" class="wf2d-label">${esc(truncLabel(pMain, 14))}</text>
          <text x="${leftBox.x + leftBox.w / 2}" y="${leftBox.y + 40}" text-anchor="middle" class="wf2d-sub-outcome">${esc(truncLabel(pSub, 17))}</text>
          <title>이전 단계 · 다음행동: ${esc(pNa || '미지정')} / 결과(할일): ${esc(pName)}${interactive ? ' (클릭하여 속성 열기)' : ''}</title>
        </g>
        ${interactive ? `
          <g class="wf2d-mini-act is-del" data-wf2d-clear="prev" title="이전 단계 연결 해제">
            <circle cx="${leftBox.x + leftBox.w - 4}" cy="${leftBox.y + 4}" r="9" class="wf2d-act-bg" />
            <text x="${leftBox.x + leftBox.w - 4}" y="${leftBox.y + 7.5}" text-anchor="middle" class="wf2d-act-txt">✕</text>
          </g>
        ` : ''}
      `);
    } else {
      svgParts.push(`
        <g class="wf2d-node is-empty${interactive ? ' is-clickable' : ''}" ${interactive ? `data-wf2d-pick="prev"` : ''}>
          <rect x="${leftBox.x}" y="${leftBox.y}" width="${leftBox.w}" height="${leftBox.h}" rx="9" class="wf2d-rect-empty" />
          <text x="${leftBox.x + leftBox.w / 2}" y="${leftBox.y + 30}" text-anchor="middle" class="wf2d-empty-txt">${interactive ? '＋ 이전 단계 지정' : '이전 단계 없음'}</text>
        </g>
      `);
    }

    // ---- CENTER NODE (Current Card: Next Action first, Outcome smaller below) ----
    const curNa = getDocPrimaryNextAction(doc);
    const curMain = curNa ? `▶ ${curNa}` : title;
    const curSub = curNa ? `🎯 ${title}` : `★ 현재 업무 · ${doc.completed ? '완료' : '진행중'}`;
    svgParts.push(`
      <g class="wf2d-node is-current">
        <rect x="${midBox.x}" y="${midBox.y}" width="${midBox.w}" height="${midBox.h}" rx="11" fill="url(#${uid}_midgrad)" stroke="#c7d2fe" stroke-width="2" />
        <text x="${cx}" y="${midBox.y + 27}" text-anchor="middle" fill="#ffffff" font-size="12" font-weight="700">${esc(truncLabel(curMain, 15))}</text>
        <text x="${cx}" y="${midBox.y + 47}" text-anchor="middle" fill="#dbeafe" font-size="9.5" font-weight="600">${esc(truncLabel(curSub, 19))}</text>
        <title>현재 업무 · 다음행동: ${esc(curNa || '미지정')} / 결과(할일): ${esc(title)}</title>
      </g>
    `);

    // ---- RIGHT NODE (Next Step: Next Action first, Outcome smaller below) ----
    if (nextDoc) {
      const nName = cleanTitle(nextDoc.name);
      const nNa = getDocPrimaryNextAction(nextDoc);
      const nMain = nNa ? `▶ ${nNa}` : nName;
      const nSub = nNa ? `결과: ${nName}` : (nextDoc.completed ? '✓ 완료 · 다음' : '다음 단계 ▶');
      svgParts.push(`
        <g class="wf2d-node is-step${nextDoc.completed ? ' is-done' : ''}${interactive ? ' is-clickable' : ''}" ${interactive ? `data-wf2d-open="${esc(nextDoc.id)}"` : ''}>
          <rect x="${rightBox.x}" y="${rightBox.y}" width="${rightBox.w}" height="${rightBox.h}" rx="9" class="wf2d-rect-step" />
          <text x="${rightBox.x + rightBox.w / 2}" y="${rightBox.y + 22}" text-anchor="middle" class="wf2d-label">${esc(truncLabel(nMain, 14))}</text>
          <text x="${rightBox.x + rightBox.w / 2}" y="${rightBox.y + 40}" text-anchor="middle" class="wf2d-sub-outcome">${esc(truncLabel(nSub, 17))}</text>
          <title>다음 단계 · 다음행동: ${esc(nNa || '미지정')} / 결과(할일): ${esc(nName)}${interactive ? ' (클릭하여 속성 열기)' : ''}</title>
        </g>
        ${interactive ? `
          <g class="wf2d-mini-act is-del" data-wf2d-clear="next" title="다음 단계 연결 해제">
            <circle cx="${rightBox.x + rightBox.w - 4}" cy="${rightBox.y + 4}" r="9" class="wf2d-act-bg" />
            <text x="${rightBox.x + rightBox.w - 4}" y="${rightBox.y + 7.5}" text-anchor="middle" class="wf2d-act-txt">✕</text>
          </g>
        ` : ''}
      `);
    } else {
      svgParts.push(`
        <g class="wf2d-node is-empty${interactive ? ' is-clickable' : ''}" ${interactive ? `data-wf2d-pick="next"` : ''}>
          <rect x="${rightBox.x}" y="${rightBox.y}" width="${rightBox.w}" height="${rightBox.h}" rx="9" class="wf2d-rect-empty" />
          <text x="${rightBox.x + rightBox.w / 2}" y="${rightBox.y + 30}" text-anchor="middle" class="wf2d-empty-txt">${interactive ? '＋ 다음 단계 지정' : '다음 단계 없음'}</text>
        </g>
      `);
    }

    // ---- BOTTOM ROW (Ordered Sub-Cards: Next Action first, Outcome smaller below) ----
    shownSubs.forEach((sub, idx) => {
      const sx = rowStartX + idx * (slotW + slotGap);
      const sName = cleanTitle(sub.name);
      const sNa = getDocPrimaryNextAction(sub);
      const sMain = sNa ? `▶ ${sNa}` : sName;
      const sSub = sNa ? sName : `${sub.completed ? '✓' : `[${idx + 1}]`} ${Store ? Store.getCardRole(sub) : 'T'}`;
      svgParts.push(`
        <g class="wf2d-node is-sub${sub.completed ? ' is-done' : ''}${interactive ? ' is-clickable' : ''}" ${interactive ? `data-wf2d-open="${esc(sub.id)}"` : ''}>
          <rect x="${sx}" y="${subY}" width="${slotW}" height="${subH}" rx="8" class="wf2d-rect-sub" />
          <text x="${sx + slotW / 2}" y="${subY + 22}" text-anchor="middle" class="wf2d-label">${esc(truncLabel(sMain, slotW < 115 ? 9 : 11))}</text>
          <text x="${sx + slotW / 2}" y="${subY + 40}" text-anchor="middle" class="wf2d-sub-outcome">${esc(truncLabel(sSub, slotW < 115 ? 11 : 13))}</text>
          <title>하위 카드 [${idx + 1}] · 다음행동: ${esc(sNa || '미지정')} / 결과: ${esc(sName)}${interactive ? ' (클릭하여 속성 열기)' : ''}</title>
        </g>
        ${interactive ? `
          <g class="wf2d-mini-act is-del" data-wf2d-unlink-sub="${esc(sub.id)}" title="하위 할일 연결 취소">
            <circle cx="${sx + slotW - 4}" cy="${subY + 4}" r="8.5" class="wf2d-act-bg" />
            <text x="${sx + slotW - 4}" y="${subY + 7.2}" text-anchor="middle" class="wf2d-act-txt">✕</text>
          </g>
        ` : ''}
      `);
    });

    if (interactive) {
      const addIdx = shownSubs.length;
      const ax = rowStartX + addIdx * (slotW + slotGap);
      svgParts.push(`
        <g class="wf2d-node is-empty is-clickable" data-wf2d-pick="sub">
          <rect x="${ax}" y="${subY}" width="${slotW}" height="${subH}" rx="8" class="wf2d-rect-empty" />
          <text x="${ax + slotW / 2}" y="${subY + 24}" text-anchor="middle" class="wf2d-empty-txt">＋ 하위 지정</text>
          <text x="${ax + slotW / 2}" y="${subY + 40}" text-anchor="middle" class="wf2d-empty-sub">${extraSubCount > 0 ? `(외 +${extraSubCount}건)` : '연결 · 추가'}</text>
        </g>
      `);
    } else if (shownSubs.length === 0) {
      const ax = rowStartX;
      svgParts.push(`
        <g class="wf2d-node is-empty">
          <rect x="${ax}" y="${subY}" width="${slotW}" height="${subH}" rx="8" class="wf2d-rect-empty" />
          <text x="${ax + slotW / 2}" y="${subY + 30}" text-anchor="middle" class="wf2d-empty-txt">하위 카드 없음</text>
        </g>
      `);
    }

    return `<svg class="wf2d-svg" viewBox="0 0 ${W} ${H}" xmlns="http://www.w3.org/2000/svg">${svgParts.join('')}</svg>`;
  }

  const WF_SVG_W_KEY = 'brainOS_wf_svg_w_v1';
  function getSavedWfSvgWidth() {
    try {
      const n = Number(localStorage.getItem(WF_SVG_W_KEY));
      if (Number.isFinite(n) && n >= 200 && n <= 680) return Math.round(n);
    } catch (_) {}
    return 320;
  }

  let wfSizeDelegatedBound = false;
  function ensureWfSizeDelegation() {
    if (wfSizeDelegatedBound || typeof document === 'undefined') return;
    wfSizeDelegatedBound = true;
    document.addEventListener('click', (e) => {
      const btn = e.target.closest('[data-wf-sz]');
      if (!btn) return;
      e.preventDefault();
      e.stopPropagation();
      const w = Math.max(200, Math.min(680, Number(btn.dataset.wfSz) || 320));
      try { localStorage.setItem(WF_SVG_W_KEY, String(w)); } catch (_) {}
      const box = btn.closest('.dg-wf-preview-box');
      const wrap = box?.querySelector('.dg-wf-svg-wrap');
      if (wrap) wrap.style.width = `${w}px`;
      box?.querySelectorAll('[data-wf-sz]').forEach((b) => b.classList.toggle('active', Number(b.dataset.wfSz) === w));
    }, true);
  }
  ensureWfSizeDelegation();

  function buildTaskWorkflowPreviewHtml(doc, { compact = false } = {}) {
    if (!doc) return '';
    const title = cleanTitle(doc.name);
    const purpose = String(doc.taskPurpose || '').trim();
    const svgHtml = build2DWorkflowSvg(doc, { interactive: false });
    const curW = getSavedWfSvgWidth();

    return `
      <div class="dg-wf-preview-box${compact ? ' is-compact' : ''}">
        <div class="dg-wf-head">
          <span class="dg-wf-badge">🔀 2D 업무절차도</span>
          <span class="dg-wf-title">${esc(title)}</span>
          <span class="dg-wf-status${doc.completed ? ' is-done' : ''}">${doc.completed ? '완료' : '진행중'}</span>
          ${compact ? `
            <span class="dg-wf-size-ctrls" contenteditable="false" title="그림 크기 조절 (모서리 드래그로도 조절 가능)">
              <button type="button" class="dg-wf-sz-btn${curW <= 260 ? ' active' : ''}" data-wf-sz="240">S</button>
              <button type="button" class="dg-wf-sz-btn${curW > 260 && curW <= 390 ? ' active' : ''}" data-wf-sz="320">M</button>
              <button type="button" class="dg-wf-sz-btn${curW > 390 ? ' active' : ''}" data-wf-sz="480">L</button>
            </span>
          ` : ''}
        </div>
        ${purpose ? `<div class="dg-wf-purpose"><span class="dg-wf-lbl">목적</span><span>${esc(purpose)}</span></div>` : ''}
        <div class="dg-wf-svg-wrap${compact ? ' is-resizable' : ''}"${compact ? ` style="width:${curW}px; max-width:100%;"` : ''}>${svgHtml}</div>
      </div>
    `;
  }

  function getAnyDocPreviewByTitle(title) {
    const clean = cleanTitle(title).toLowerCase();
    if (!clean) return null;
    const hit = findDocNodeByTitle(title);
    const Store = global.BrainStore;
    if (hit && Store && Store.getCardRole(hit) === 'T') {
      const rawBody = String(hit.summary || '');
      const coreM = rawBody.match(/:::core[ \t]*\n([\s\S]*?)\n?:::/i);
      const coreText = String(hit.wikiCoreSummary || '').trim() || (coreM ? coreM[1].trim() : '') || String(hit.taskPurpose || '').trim();
      return {
        title: cleanTitle(hit.name),
        code: hit.cardCode || 'T',
        role: 'T',
        doc: hit,
        core: coreText || '업무절차도 및 할일 내용을 확인하세요.',
        thumb: ''
      };
    }
    const wikiInfo = getCoreSummaryByTitle(title);
    if (wikiInfo) return { ...wikiInfo, role: hit && Store ? Store.getCardRole(hit) : 'S', doc: hit || null };
    if (!hit) return null;
    const rawBody = String(hit.summary || '');
    const coreM = rawBody.match(/:::core[ \t]*\n([\s\S]*?)\n?:::/i);
    const imgM = rawBody.match(/!\[[^\]]*\]\(([^)]+)\)/);
    let coreText = String(hit.wikiCoreSummary || '').trim() || (coreM ? coreM[1].trim() : '');
    if (!coreText) {
      coreText = rawBody
        .replace(/:::[\s\S]*?:::/g, '')
        .replace(/!\[[^\]]*\]\([^)]+\)/g, '')
        .replace(/^#+\s*/gm, '')
        .replace(/[*`~>]/g, '')
        .trim()
        .slice(0, 180);
    }
    return {
      title: cleanTitle(hit.name),
      code: hit.cardCode || hit.cardRole || '',
      role: Store ? Store.getCardRole(hit) : 'S',
      doc: hit,
      core: coreText || '요약 내용이 없습니다.',
      thumb: imgM ? imgM[1] : ''
    };
  }

  // Shared floating Core-Summary / Task-Workflow Hover Tooltip for @wiki & @@card links across Wiki & MD Editor
  let hoverTipEl = null;
  function attachWikiCoreHover(rootEl) {
    if (!rootEl) return;
    if (!hoverTipEl) {
      hoverTipEl = document.createElement('div');
      hoverTipEl.className = 'dg-core-hover-tip';
      hoverTipEl.style.display = 'none';
      document.body.appendChild(hoverTipEl);
    }
    rootEl.querySelectorAll('[data-dg-wiki], [data-zed-wiki], [data-dg-card], [data-zed-card]').forEach((btn) => {
      if (btn.dataset.coreHoverBound) return;
      btn.dataset.coreHoverBound = '1';
      btn.addEventListener('mouseenter', () => {
        const title = btn.dataset.dgWiki || btn.dataset.zedWiki || btn.dataset.dgCard || btn.dataset.zedCard || '';
        const info = getAnyDocPreviewByTitle(title);
        if (!info) return;
        const isTask = info.role === 'T' && info.doc;
        if (isTask) {
          hoverTipEl.classList.add('is-workflow-tip');
          hoverTipEl.innerHTML = buildTaskWorkflowPreviewHtml(info.doc, { compact: false });
        } else {
          hoverTipEl.classList.remove('is-workflow-tip');
          let thumbUrl = info.thumb || '';
          if (!thumbUrl) {
            const p = findPageByTitle(title);
            const m = String(p?.content || '').match(/!\[[^\]]*\]\(([^)]+)\)/);
            if (m) thumbUrl = m[1];
          }
          hoverTipEl.innerHTML = `
            <div class="dg-cht-head">
              <span class="dg-cht-title">${esc(info.title)}</span>
              ${info.code ? `<span class="dg-cht-code">${esc(info.code)}</span>` : ''}
            </div>
            ${thumbUrl ? `<div class="dg-cht-thumb"><img src="${esc(thumbUrl)}" alt=""></div>` : ''}
            <div class="dg-cht-lbl">핵심 요약</div>
            <div class="dg-cht-body">${esc(info.core)}</div>
          `;
        }
        const r = btn.getBoundingClientRect();
        hoverTipEl.style.display = 'block';
        const tipW = hoverTipEl.offsetWidth || 340;
        const tipH = hoverTipEl.offsetHeight || 160;
        const left = Math.max(12, Math.min(window.innerWidth - tipW - 12, r.left));
        const top = (r.bottom + 8 + tipH > window.innerHeight) ? Math.max(12, r.top - tipH - 8) : (r.bottom + 6);
        hoverTipEl.style.left = `${left}px`;
        hoverTipEl.style.top = `${top}px`;
      });
      btn.addEventListener('mouseleave', () => {
        if (hoverTipEl) hoverTipEl.style.display = 'none';
      });
    });
  }

  function extractHeadings(md) {
    const out = [];
    let idx = 0;
    String(md || '').split('\n').forEach((line) => {
      const m = line.trim().match(/^(#{1,3})\s+(.+)$/);
      if (m) out.push({ id: `dg-h-${idx++}`, level: m[1].length, text: m[2].replace(/[*`]/g, '').trim() });
    });
    return out;
  }

  // CDR-Safe Static HTML Sanitizer (allows safe structural HTML like <details>, <table>, <mark>, <kbd>, <div>, <span> while stripping scripts/iframes/event handlers)
  function sanitizeCdrSafeHtml(rawHtml) {
    const parser = new DOMParser();
    const doc = parser.parseFromString(`<div>${String(rawHtml || '')}</div>`, 'text/html');
    const blockedTags = new Set(['SCRIPT', 'IFRAME', 'OBJECT', 'EMBED', 'APPLET', 'FORM', 'INPUT', 'META', 'LINK', 'STYLE', 'BASE']);
    const walk = (node) => {
      const children = Array.from(node.childNodes);
      children.forEach((child) => {
        if (child.nodeType === 1) {
          if (blockedTags.has(child.tagName)) {
            child.remove();
            return;
          }
          Array.from(child.attributes).forEach((attr) => {
            const name = attr.name.toLowerCase();
            const val = String(attr.value || '').trim().toLowerCase();
            if (name.startsWith('on') || val.startsWith('javascript:') || val.startsWith('vbscript:') || (name === 'href' && val.startsWith('data:'))) {
              child.removeAttribute(attr.name);
            }
          });
          walk(child);
        }
      });
    };
    walk(doc.body);
    return doc.body.firstElementChild ? doc.body.firstElementChild.innerHTML : '';
  }

  function buildReportCardHtml({ idx, id, type, title, inline = false, postits = [] }) {
    const isPdf = type === 'pdf';
    const badge = isPdf ? '📑 PDF 보고서' : '🌐 HTML 보고서';
    const postitCnt = Array.isArray(postits) ? postits.length : 0;
    return `
      <div class="dg-report-card" data-dg-report-idx="${idx}" data-dg-report-id="${esc(id || '')}" data-dg-report-type="${esc(type || 'html')}">
        <div class="dg-report-head">
          <div class="dg-report-title-wrap">
            <span class="dg-report-badge is-${isPdf ? 'pdf' : 'html'}">${badge}</span>
            <strong class="dg-report-title">${esc(title || (isPdf ? '첨부 PDF 보고서' : '임베드 HTML 보고서'))}</strong>
          </div>
          <div class="dg-report-acts">
            ${!isPdf ? `
              <button type="button" class="dg-rep-btn" data-rep-hl="#fef08a" title="선택 텍스트 노랑 형광펜">🖍️ 노랑</button>
              <button type="button" class="dg-rep-btn" data-rep-hl="#bbf7d0" title="선택 텍스트 초록 형광펜">초록</button>
              <button type="button" class="dg-rep-btn" data-rep-hl="#bfdbfe" title="선택 텍스트 파랑 형광펜">파랑</button>
            ` : ''}
            <button type="button" class="dg-rep-btn" data-rep-act="add-postit" title="보고서에 포스트잇 메모 추가">📌 포스트잇${postitCnt > 0 ? ` (${postitCnt})` : ''}</button>
            <button type="button" class="dg-rep-btn" data-rep-act="h-sm" title="컴팩트 높이">작게</button>
            <button type="button" class="dg-rep-btn active" data-rep-act="h-md" title="기본 높이">보통</button>
            <button type="button" class="dg-rep-btn" data-rep-act="h-lg" title="넓게 보기">넓게</button>
            <button type="button" class="dg-rep-btn is-accent" data-rep-act="popout" title="새 창으로 크게 보기">↗ 새 창</button>
            <button type="button" class="dg-rep-btn" data-rep-act="download" title="원본 파일 다운로드">💾</button>
            ${!inline ? `<button type="button" class="dg-rep-btn is-del" data-rep-act="remove" title="문서에서 보고서 제거">✕</button>` : ''}
          </div>
        </div>
        <div class="dg-report-frame-wrap" style="height:520px; position:relative;">
          <iframe class="dg-report-iframe" data-dg-report-frame="${idx}" ${isPdf ? '' : 'sandbox="allow-scripts allow-same-origin"'} loading="lazy" title="${esc(title || '보고서')}"></iframe>
          <div class="dg-rep-postits" data-rep-postits="${idx}"></div>
        </div>
      </div>
    `;
  }

  function renderWikiMarkdown(md, doc = null) {
    const MD = global.BrainMarkdown;
    let src = String(md || '').replace(/\r\n/g, '\n');

    // Collect embedded report descriptors so caller can hydrate iframes safely via DOM
    const reportDescriptors = [];
    const attachedReports = Array.isArray(doc?.embeddedReports) ? doc.embeddedReports : [];

    // 1) Inline AI HTML Report fence: ```html-report ... ```
    const safeHtmlTokens = [];
    src = src.replace(/```html-report(?:\s+([^\n]*))?\n([\s\S]*?)```/gi, (_, maybeTitle, rawHtml) => {
      const repIdx = reportDescriptors.length;
      const title = String(maybeTitle || '').trim() || 'AI HTML 보고서';
      reportDescriptors.push({ idx: repIdx, id: `inline-${repIdx}`, type: 'html', title, content: rawHtml, inline: true });
      const idx = safeHtmlTokens.length;
      safeHtmlTokens.push(buildReportCardHtml({ idx: repIdx, id: `inline-${repIdx}`, type: 'html', title, inline: true }));
      return `@@DGHTML${idx}@@`;
    });

    // 2) Attached HTML / PDF Report embed tag: :::report[제목]{id=rep-xxx type=html|pdf}:::
    src = src.replace(/:::report\[([^\]]*)\]\{([^}]*)\}:::/gi, (_, rawTitle, attrStr) => {
      const idMatch = String(attrStr || '').match(/id=([^\s}]+)/i);
      const typeMatch = String(attrStr || '').match(/type=(html|pdf)/i);
      const repId = idMatch ? idMatch[1].trim() : '';
      const found = attachedReports.find((r) => r.id === repId);
      const repType = found?.type || (typeMatch ? typeMatch[1].toLowerCase() : 'html');
      const title = String(rawTitle || '').trim() || found?.title || '첨부 보고서';
      const repIdx = reportDescriptors.length;
      if (found) {
        reportDescriptors.push({
          idx: repIdx,
          id: found.id,
          type: repType,
          title,
          content: found.content || '',
          dataUrl: found.dataUrl || '',
          fileName: found.fileName || '',
          inline: false
        });
        const idx = safeHtmlTokens.length;
        safeHtmlTokens.push(buildReportCardHtml({ idx: repIdx, id: found.id, type: repType, title, inline: false, postits: found.postits || [] }));
        return `@@DGHTML${idx}@@`;
      }
      const idx = safeHtmlTokens.length;
      safeHtmlTokens.push(`<div class="dg-report-missing">📎 첨부 보고서(${esc(title)}) 데이터를 찾을 수 없습니다. [📎 보고서 삽입]으로 다시 첨부해 주세요.</div>`);
      return `@@DGHTML${idx}@@`;
    });

    // Preserve :::core ... ::: blocks so MD core boxes render identically in Wiki
    src = src.replace(/:::core[ \t]*\n([\s\S]*?)\n?:::/gi, (_, body) => {
      const idx = safeHtmlTokens.length;
      safeHtmlTokens.push(
        `<div class="zed-core-box"><div class="zed-core-box-head"><span class="zed-core-badge">핵심</span></div><div class="zed-core-body">${esc(String(body || '').trim()).replace(/\n/g, '<br>')}</div></div>`
      );
      return `@@DGHTML${idx}@@`;
    });

    // Preserve :::album[layout] ... ::: horizontal photo grids cleanly (without frame label text!)
    src = src.replace(/:::album\[([^\]]+)\][ \t]*\n([\s\S]*?)\n?:::/gi, (_, rawLayout, body) => {
      const idx = safeHtmlTokens.length;
      const layout = String(rawLayout || '2x2').trim();
      const cols = layout === '1x4' ? 4 : (layout === '1x3' ? 3 : 2);
      const imgLines = String(body || '').split('\n').map((l) => l.trim()).filter(Boolean);
      const cells = [];
      imgLines.forEach((line) => {
        const m = line.match(/^!\[([^\]]*)\]\(([^)]+)\)(?:\{([^}]*)\})?$/);
        if (m) {
          const cap = m[1].replace(/^그림\s*\d+\.\s*/, '').trim();
          cells.push(
            `<figure class="dg-album-cell">` +
            `<img src="${esc(m[2])}" alt="${esc(cap)}">` +
            (cap ? `<figcaption>${esc(cap)}</figcaption>` : '') +
            `</figure>`
          );
        }
      });
      safeHtmlTokens.push(
        `<div class="dg-photo-album" style="--album-cols:${cols};">${cells.join('')}</div>`
      );
      return `@@DGHTML${idx}@@`;
    });

    // Preserve rich HTML tables (<table class="zed-table">...</table>) with custom borders
    src = src.replace(/<table\b[^>]*class="[^"]*zed-table[^"]*"[^>]*>[\s\S]*?<\/table>/gi, (rawTbl) => {
      const idx = safeHtmlTokens.length;
      safeHtmlTokens.push(`<div class="dg-rich-tbl-wrap">${sanitizeCdrSafeHtml(rawTbl)}</div>`);
      return `@@DGHTML${idx}@@`;
    });

    // Preserve @@@[Figure/Table] blue cross-reference links
    src = src.replace(/@@@\[([^\]]+)\]/g, (_, target) => {
      const idx = safeHtmlTokens.length;
      const clean = String(target || '').trim();
      const label = clean.includes('::') ? clean.split('::').slice(1).join('::') : clean;
      const targetDoc = clean.includes('::') ? clean.split('::')[0].trim() : '';
      safeHtmlTokens.push(`<button type="button" class="zed-xref-link" ${targetDoc ? `data-dg-wiki="${esc(targetDoc)}"` : ''} title="참조: ${esc(clean)}">${esc(label)}</button>`);
      return `@@DGHTML${idx}@@`;
    });

    // Preserve CDR-safe HTML blocks wrapped in ```html-render ... ``` or <details>...</details>
    src = src.replace(/```html-render\n([\s\S]*?)```/gi, (_, raw) => {
      const idx = safeHtmlTokens.length;
      safeHtmlTokens.push(`<div class="dg-safe-html-block">${sanitizeCdrSafeHtml(raw)}</div>`);
      return `@@DGHTML${idx}@@`;
    });
    src = src.replace(/<details\b[\s\S]*?<\/details>/gi, (raw) => {
      const idx = safeHtmlTokens.length;
      safeHtmlTokens.push(`<div class="dg-safe-html-block">${sanitizeCdrSafeHtml(raw)}</div>`);
      return `@@DGHTML${idx}@@`;
    });

    const mathTokens = [];
    src = src.replace(/\$\$([\s\S]+?)\$\$/g, (_, expr) => {
      const idx = mathTokens.length;
      const rendered = MD ? MD.renderLatexToHtml(expr.trim(), true) : esc(expr);
      mathTokens.push(`<div class="dg-math-block">${rendered}</div>`);
      return `@@DGMATH${idx}@@`;
    });
    src = src.replace(/(?<!\\)\$([^\n$]+?)(?<!\\)\$/g, (_, expr) => {
      const idx = mathTokens.length;
      const rendered = MD ? MD.renderLatexToHtml(expr.trim(), false) : esc(expr);
      mathTokens.push(`<span class="dg-math-inline">${rendered}</span>`);
      return `@@DGMATH${idx}@@`;
    });

    src = src.replace(/@@\[([^\]]+)\]/g, (_, cTitle) => {
      const clean = cTitle.trim();
      const info = getAnyDocPreviewByTitle(clean);
      const isTask = info?.role === 'T' && info?.doc;
      const coreText = info?.core || '핵심 요약 내용이 아직 없습니다.';
      const idx = safeHtmlTokens.length;
      if (isTask) {
        safeHtmlTokens.push(
          `<span class="dg-card-ref-wrap">` +
          `<button type="button" class="dg-card-link is-task-ref" data-dg-card="${esc(clean)}">☑️ ${esc(clean)}</button>` +
          `<span class="dg-card-ref-box is-workflow-box" data-dg-card="${esc(clean)}" title="클릭하여 할일 속성 · 업무절차도 열기">` +
          buildTaskWorkflowPreviewHtml(info.doc, { compact: true }) +
          `</span>` +
          `</span>`
        );
      } else {
        safeHtmlTokens.push(
          `<span class="dg-card-ref-wrap">` +
          `<button type="button" class="dg-card-link" data-dg-card="${esc(clean)}">🃏 ${esc(clean)}</button>` +
          `<span class="dg-card-ref-box" data-dg-card="${esc(clean)}" title="클릭하여 참조 문서 열기">` +
          `<span class="dg-card-ref-box-head"><span class="dg-card-ref-box-badge">핵심</span><span class="dg-card-ref-box-title">${esc(info?.title || clean)}</span></span>` +
          `<span class="dg-card-ref-box-body">${esc(coreText)}</span>` +
          `</span>` +
          `</span>`
        );
      }
      return `@@DGHTML${idx}@@`;
    });
    src = src.replace(/(?<!@)@\[([^\]]+)\]/g, (_, wTitle) => {
      const exists = Boolean(findPageByTitle(wTitle.trim()));
      return `<button type="button" class="dg-wiki-link${exists ? '' : ' is-new'}" data-dg-wiki="${esc(wTitle.trim())}">${esc(wTitle.trim())}</button>`;
    });

    const codeTokens = [];
    src = src.replace(/```([a-z0-9_-]*)\n([\s\S]*?)```/gi, (_, lang, code) => {
      const idx = codeTokens.length;
      codeTokens.push(`<pre class="dg-code-block"><code>${esc(code.trimEnd())}</code></pre>`);
      return `@@DGCODE${idx}@@`;
    });

    // Parse academic footnotes: [^1]: text definitions AND inline [^주석/출처]
    const fnDefs = new Map();
    const fnOrder = [];
    src = src.replace(/^\[\^([^\]]+)\]:\s*(.+)$/gm, (_, key, body) => {
      fnDefs.set(key.trim(), body.trim());
      return '';
    });
    src = src.replace(/\[\^([^\]]+)\]/g, (_, rawKey) => {
      const k = rawKey.trim();
      let idx = fnOrder.findIndex((f) => f.key === k);
      if (idx === -1) {
        const text = fnDefs.has(k) ? fnDefs.get(k) : k;
        fnOrder.push({ key: k, text });
        idx = fnOrder.length - 1;
      }
      const num = idx + 1;
      return `<sup class="dg-fn-ref" id="dg-fnref-${num}"><a href="#dg-fn-${num}" data-dg-fn="${num}" title="${esc(fnOrder[idx].text)}">[${num}]</a></sup>`;
    });

    const lines = src.split('\n');
    const htmlLines = [];
    let inList = false;
    let hIdx = 0;
    const fmtInl = (line) => {
      // 한 줄에 이미지가 2개 이상 가로로 나열된 경우 자동으로 가로 그리드로 유지 (커져서 세로로 쌓이는 문제 방지)
      const multiImgs = Array.from(String(line || '').matchAll(/!\[([^\]]*)\]\(([^)]+)\)(?:\{([^}]*)\})?/g));
      const stripped = String(line || '').replace(/!\[([^\]]*)\]\(([^)]+)\)(?:\{([^}]*)\})?/g, '').trim();
      if (multiImgs.length >= 2 && !stripped) {
        const cols = Math.min(4, multiImgs.length);
        return `<div class="dg-img-row" style="--img-cols:${cols};">` +
          multiImgs.map((m) => {
            const cap = String(m[1] || '').replace(/^그림\s*\d+\.\s*/, '').trim();
            return `<figure class="dg-album-cell"><img src="${esc(m[2])}" alt="${esc(cap)}">${cap ? `<figcaption>${esc(cap)}</figcaption>` : ''}</figure>`;
          }).join('') +
          `</div>`;
      }
      return String(line || '')
        .replace(/<span\s+style="color:\s*([#a-zA-Z0-9(),.\s]+);?">([\s\S]*?)<\/span>/gi, (_, col, txt) => `<span style="color:${String(col).replace(/[^#a-zA-Z0-9(),.\s]/g, '')}">${txt}</span>`)
        .replace(/!\[([^\]]*)\]\(([^)]+)\)(?:\{([^}]*)\})?/g, (_, alt, url, attrStr) => {
          const wM = String(attrStr || '').match(/w=(\d+)/i);
          const styleAttr = wM ? ` style="max-width:min(100%, ${wM[1]}px);"` : '';
          return `<img class="dg-img" src="${esc(url)}" alt="${esc(alt)}"${styleAttr}>`;
        })
        .replace(/\*\*(.+?)\*\*/g, '<strong>$1</strong>')
        .replace(/\*(.+?)\*/g, '<em>$1</em>')
        .replace(/`([^`]+)`/g, '<code>$1</code>');
    };

    const wikiOlCounters = new Map();
    let wikiActiveHasOl = false;
    let openListTag = ''; // '' | 'ul' | 'ol'
    let openListKey = '';
    const closeWikiList = () => {
      if (openListTag) {
        htmlLines.push(`</${openListTag}>`);
        openListTag = '';
        openListKey = '';
      }
    };
    const resetWikiOl = () => {
      wikiOlCounters.clear();
      wikiActiveHasOl = false;
    };
    const nextWikiOlNum = (style, indentBucket, explicitNum) => {
      Array.from(wikiOlCounters.keys()).forEach((k) => {
        if (Number(k.split(':')[1] || 0) > indentBucket) wikiOlCounters.delete(k);
      });
      const key = `${style}:${indentBucket}`;
      const prev = wikiOlCounters.get(key) || 0;
      const next = prev > 0 ? ((explicitNum === 1 || explicitNum <= prev + 1) ? prev + 1 : explicitNum) : Math.max(1, explicitNum || 1);
      wikiOlCounters.set(key, next);
      wikiActiveHasOl = true;
      return next;
    };

    for (let i = 0; i < lines.length; i++) {
      const rawLine = lines[i];
      const trimmed = rawLine.trim();
      if (!trimmed) { closeWikiList(); continue; }

      // Markdown table support (| A | B |)
      if (trimmed.startsWith('|') && trimmed.endsWith('|') && i + 1 < lines.length && /^\|[\s:-]+\|/.test(lines[i + 1].trim())) {
        closeWikiList();
        const parseCells = (rowStr) => rowStr.replace(/^\|/, '').replace(/\|$/, '').split('|').map((c) => c.trim());
        const headers = parseCells(trimmed);
        i += 2; // skip separator row
        const bodyRows = [];
        while (i < lines.length && lines[i].trim().startsWith('|') && lines[i].trim().endsWith('|')) {
          bodyRows.push(parseCells(lines[i].trim()));
          i++;
        }
        i--; // step back for outer loop increment
        htmlLines.push(
          `<table class="dg-wiki-table"><thead><tr>${headers.map((h) => `<th>${fmtInl(h)}</th>`).join('')}</tr></thead>` +
          `<tbody>${bodyRows.map((cols) => `<tr>${cols.map((c) => `<td>${fmtInl(c)}</td>`).join('')}</tr>`).join('')}</tbody></table>`
        );
        continue;
      }

      const numHm = trimmed.match(/^#([1-4])\s+(.+)$/);
      const hm = !numHm ? trimmed.match(/^(#{1,4})\s+(.+)$/) : null;
      if (numHm || hm) {
        closeWikiList();
        resetWikiOl();
        const lv = numHm ? Number(numHm[1]) : hm[1].length;
        const txt = numHm ? numHm[2] : hm[2];
        htmlLines.push(`<h${lv} id="dg-h-${hIdx++}">${fmtInl(txt)}</h${lv}>`);
        continue;
      }

      const spM = rawLine.match(/^([ \t]*)/);
      const indentBucket = Math.min(3, Math.floor((spM ? spM[1] : '').replace(/\t/g, '  ').length / 2));
      const decM = trimmed.match(/^(\d+)\.\s+(.+)$/);
      const parenM = !decM ? trimmed.match(/^(\d+)\)\s+(.+)$/) : null;

      if (decM || parenM) {
        const style = decM ? 'dec' : 'paren';
        const explicitNum = Number((decM || parenM)[1]);
        const bodyTxt = (decM || parenM)[2];
        const nextNum = nextWikiOlNum(style, indentBucket, explicitNum);
        const key = `ol:${style}:${indentBucket}`;
        if (openListKey !== key) {
          closeWikiList();
          const cls = `dg-ol-${style}${indentBucket > 0 ? ' dg-sub-ol' : ''}`;
          htmlLines.push(`<ol class="${cls}" start="${nextNum}">`);
          openListTag = 'ol';
          openListKey = key;
        }
        htmlLines.push(`<li>${fmtInl(bodyTxt)}</li>`);
        continue;
      }

      if (/^[-*]\s+/.test(trimmed)) {
        const isSub = indentBucket > 0 || wikiActiveHasOl;
        const key = `ul:${isSub ? 1 : 0}`;
        if (openListKey !== key) {
          closeWikiList();
          htmlLines.push(`<ul${isSub ? ' class="dg-sub-ul"' : ''}>`);
          openListTag = 'ul';
          openListKey = key;
        }
        htmlLines.push(`<li>${fmtInl(trimmed.replace(/^[-*]\s+/, ''))}</li>`);
        continue;
      }

      closeWikiList();
      if (/^(-{3,}|\*{3,})$/.test(trimmed)) {
        resetWikiOl();
        htmlLines.push('<hr>');
      } else if (trimmed.startsWith('>')) htmlLines.push(`<blockquote>${fmtInl(trimmed.replace(/^>\s?/, ''))}</blockquote>`);
      else if (/^@@DG(MATH|HTML|CODE)\d+@@$/.test(trimmed)) htmlLines.push(trimmed);
      else htmlLines.push(`<p>${fmtInl(trimmed)}</p>`);
    }
    closeWikiList();

    let finalHtml = htmlLines.join('\n');
    mathTokens.forEach((h, i) => { finalHtml = finalHtml.replace(`@@DGMATH${i}@@`, h); });
    safeHtmlTokens.forEach((h, i) => { finalHtml = finalHtml.replace(`@@DGHTML${i}@@`, h); });
    codeTokens.forEach((h, i) => { finalHtml = finalHtml.replace(`@@DGCODE${i}@@`, h); });
    if (fnOrder.length > 0) {
      finalHtml += `
        <section class="dg-footnotes-sec">
          <div class="dg-fn-title">각주 및 출처 (References)</div>
          <ol class="dg-fn-list">
            ${fnOrder.map((fn, i) => `<li id="dg-fn-${i + 1}"><span>${fmtInl(fn.text)}</span> <a href="#dg-fnref-${i + 1}" class="dg-fn-back" data-dg-fnback="${i + 1}" title="본문으로 돌아가기">↩</a></li>`).join('')}
          </ol>
        </section>
      `;
    }
    if (doc) doc.__lastRenderedReports = reportDescriptors;
    return finalHtml;
  }

  // ---- Mount Obsidian Digital Garden 3-Column Wiki (Synced with Resource S Cards + Zed Preview Editor) ----
  function mountWikiApp(container, hooks = {}) {
    if (!container) return null;
    const Store = global.BrainStore;

    let activePageId = '';
    if (hooks.initialDocId) activePageId = hooks.initialDocId;
    else if (hooks.initialTitle) activePageId = ensurePage(hooks.initialTitle)?.id || '';

    let searchQuery = '';
    let isEditMode = false;
    let isHomeMode = !(hooks.initialDocId || hooks.initialTitle);
    let homeCatFilter = 'resources'; // 기본 첫 화면은 자료별 분류 (미분류 분리)
    let homeTagFilter = 'all';
    let savedHomeScrollTop = 0;
    let savedLeftScrollTop = 0;
    let showIconPicker = false;
    const LEFT_HIDE_KEY = 'brainOS_wiki_left_hidden_v1';
    const CORE_HIDE_KEY = 'brainOS_wiki_core_collapsed_v1';
    let leftHidden = false;
    let coreCollapsed = false;
    try { leftHidden = localStorage.getItem(LEFT_HIDE_KEY) === '1'; } catch (_) {}
    try { coreCollapsed = localStorage.getItem(CORE_HIDE_KEY) === '1'; } catch (_) {}
    const PRESET_WIKI_ICONS = [
      '∑', '∫', 'π', 'Δ', 'Ω', 'λ',
      '🏡', '🌱', '📘', '📝', '🤖', '⚡',
      '🔥', '💡', '📊', '🧪', '⚙️', '🧭',
      '📌', '🗂️', '🔒', '⭐', '🎯', '🧠'
    ];

    function getBacklinks(curPage) {
      if (!curPage || !Store) return [];
      const targetLower = curPage.title.toLowerCase();
      return Store.collectAllNodes(Store.state.fileSystem)
        .filter((n) => n && n.type === 'doc' && n.id !== curPage.id)
        .filter((d) => extractWikiLinks(d.summary || '').some((t) => t.toLowerCase() === targetLower));
    }

    function renderGraphSvg(curPage, outLinks, backlinkDocs) {
      const neighborsMap = new Map();
      outLinks.forEach((title) => {
        const p = findPageByTitle(title);
        neighborsMap.set(title.toLowerCase(), { title, exists: Boolean(p) });
      });
      backlinkDocs.forEach((d) => {
        const t = cleanTitle(d.name);
        neighborsMap.set(t.toLowerCase(), { title: t, exists: true });
      });
      const neighbors = Array.from(neighborsMap.values()).slice(0, 10);
      const w = 220, h = 160, cx = w / 2, cy = h / 2, r = 55;
      const edges = [], nodes = [];
      neighbors.forEach((nb, i) => {
        const angle = (Math.PI * 2 * i) / Math.max(1, neighbors.length) - Math.PI / 2;
        const nx = cx + Math.cos(angle) * r, ny = cy + Math.sin(angle) * r;
        edges.push(`<line x1="${cx}" y1="${cy}" x2="${nx.toFixed(1)}" y2="${ny.toFixed(1)}" stroke="rgba(234,179,8,0.4)" stroke-width="1.2" />`);
        nodes.push(`
          <g class="dg-graph-node" data-dg-wiki="${esc(nb.title)}" style="cursor:pointer;">
            <circle cx="${nx.toFixed(1)}" cy="${ny.toFixed(1)}" r="5" fill="${nb.exists ? '#eab308' : '#64748b'}" />
            <text x="${nx.toFixed(1)}" y="${(ny + 14).toFixed(1)}" text-anchor="middle" fill="#cbd5e1" font-size="9">${esc(nb.title.slice(0, 10))}</text>
          </g>
        `);
      });
      return `
        <svg class="dg-graph-svg" viewBox="0 0 ${w} ${h}">
          ${edges.join('')}${nodes.join('')}
          <circle cx="${cx}" cy="${cy}" r="8" fill="#facc15" stroke="#fef08a" stroke-width="2" />
          <text x="${cx}" y="${cy + 20}" text-anchor="middle" fill="#fef08a" font-size="9.5" font-weight="700">${esc((curPage?.title || '').slice(0, 12))}</text>
        </svg>
      `;
    }

    function render() {
      const allPages = getAllPages();
      let curPage = allPages.find((p) => p.id === activePageId) || allPages[0] || null;
      if (curPage) activePageId = curPage.id;

      const resources = Store ? Store.getParaEntities('resource', { onlyActive: true }) : [];
      const q = searchQuery.trim().toLowerCase();
      const filtered = q
        ? allPages.filter((p) => p.title.toLowerCase().includes(q) || p.content.toLowerCase().includes(q) || p.coreSummary.toLowerCase().includes(q))
        : allPages;

      // Group strictly by Resource (자료) categories
      const catGroups = [];
      resources.forEach((res) => {
        const list = filtered.filter((p) => p.categoryId === res.id);
        catGroups.push({ id: res.id, name: res.name, list });
      });
      const uncatList = filtered.filter((p) => p.categoryId === 'uncategorized');
      if (uncatList.length > 0 || catGroups.length === 0) {
        catGroups.push({ id: 'uncategorized', name: '미분류 자료', list: uncatList });
      }

      const outLinks = curPage ? extractWikiLinks(curPage.content) : [];
      const backlinks = getBacklinks(curPage);
      const headings = curPage ? extractHeadings(curPage.content) : [];

      const LEFT_W_KEY = 'brainOS_wiki_left_w_v1';
      let leftWidthPx = 240;
      try {
        const saved = Number(localStorage.getItem(LEFT_W_KEY));
        if (Number.isFinite(saved) && saved >= 180 && saved <= 480) leftWidthPx = saved;
      } catch (_) {}

      const buildWikiHomeHtml = () => {
        const tagCountMap = new Map();
        allPages.forEach((p) => (p.tags || []).forEach((t) => tagCountMap.set(t, (tagCountMap.get(t) || 0) + 1)));
        const allTags = Array.from(tagCountMap.entries()).sort((a, b) => b[1] - a[1]);

        const resourcePagesCount = allPages.filter((p) => p.categoryId !== 'uncategorized').length;
        const uncatPagesCount = allPages.length - resourcePagesCount;

        const homeFiltered = allPages.filter((p) => {
          if (homeCatFilter === 'resources' && p.categoryId === 'uncategorized') return false;
          else if (homeCatFilter !== 'all' && homeCatFilter !== 'resources' && p.categoryId !== homeCatFilter) return false;
          if (homeTagFilter !== 'all' && !(p.tags || []).includes(homeTagFilter)) return false;
          if (q && !(p.title.toLowerCase().includes(q) || p.coreSummary.toLowerCase().includes(q))) return false;
          return true;
        }).sort((a, b) => {
          const ca = Store ? Store.getDeliverableCitationCount(a.id) : 0;
          const cb = Store ? Store.getDeliverableCitationCount(b.id) : 0;
          return cb - ca;
        });

        // Build Interactive Knowledge Graph SVG
        const graphNodes = allPages.slice(0, 24);
        const gw = 760, gh = 250, cx = gw / 2, cy = gh / 2;
        const palette = ['#6366f1', '#0ea5e9', '#10b981', '#f59e0b', '#ec4899', '#8b5cf6'];
        const catColorMap = new Map();
        resources.forEach((r, idx) => catColorMap.set(r.id, palette[idx % palette.length]));
        const posMap = new Map();
        graphNodes.forEach((p, i) => {
          const ring = i < 8 ? 0.55 : 0.92;
          const ang = (Math.PI * 2 * i) / Math.max(1, graphNodes.length) - Math.PI / 2;
          posMap.set(p.title.toLowerCase(), {
            p,
            x: cx + Math.cos(ang) * (gw * 0.40 * ring),
            y: cy + Math.sin(ang) * (gh * 0.40 * ring),
            color: catColorMap.get(p.categoryId) || '#94a3b8'
          });
        });
        const edgesSvg = [];
        graphNodes.forEach((p) => {
          const from = posMap.get(p.title.toLowerCase());
          if (!from) return;
          extractWikiLinks(p.content).forEach((targetTitle) => {
            const to = posMap.get(targetTitle.toLowerCase());
            if (to && to !== from) {
              edgesSvg.push(`<line x1="${from.x.toFixed(1)}" y1="${from.y.toFixed(1)}" x2="${to.x.toFixed(1)}" y2="${to.y.toFixed(1)}" stroke="rgba(148,163,184,0.38)" stroke-width="1.4" />`);
            }
          });
        });
        const nodesSvg = Array.from(posMap.values()).map(({ p, x, y, color }) => {
          const cites = Store ? Store.getDeliverableCitationCount(p.id) : 0;
          const r = Math.min(13, 6 + cites * 1.5);
          return `
            <g class="dg-graph-node" data-dg-page="${esc(p.id)}" style="cursor:pointer;">
              <circle cx="${x.toFixed(1)}" cy="${y.toFixed(1)}" r="${r}" fill="${color}" stroke="#f8fafc" stroke-width="1.5" />
              <text x="${x.toFixed(1)}" y="${(y + r + 12).toFixed(1)}" text-anchor="middle" fill="#e2e8f0" font-size="10">${esc(p.title.slice(0, 14))}</text>
            </g>
          `;
        }).join('');

        return `
          <div class="dg-home-wrap">
            <div class="dg-home-head">
              <div>
                ${leftHidden ? `<button type="button" class="dg-btn" id="dg-btn-show-left" style="margin-bottom:8px;">☰ 왼쪽 배너 펼치기</button>` : ''}
                <h1 class="dg-hero-title">🏡 나만의 나무위키 홈</h1>
                <p style="margin:4px 0 0; font-size:0.82rem; color:#94a3b8;">카테고리 · 태그 · 상호참조 지식 그래프를 한눈에 탐색하세요 (총 ${allPages.length}개 문서)</p>
              </div>
              <button type="button" class="dg-btn is-primary" id="dg-home-new-btn">＋ 새 위키 문서</button>
            </div>

            <div class="dg-home-graph-card">
              <div class="dg-home-sec-title">🕸️ 상호참조 지식 그래프 <small>(노드 크기 = 인용수 · 클릭 시 문서 바로 열기)</small></div>
              <svg class="dg-home-graph-svg" viewBox="0 0 ${gw} ${gh}">
                ${edgesSvg.join('')}
                ${nodesSvg}
              </svg>
            </div>

            <div class="dg-home-filters">
              <div class="dg-home-filter-row">
                <span class="dg-home-flbl">카테고리</span>
                <button type="button" class="sb-filter-chip${homeCatFilter === 'resources' ? ' active' : ''}" data-wh-cat="resources">📚 자료별 분류 (${resourcePagesCount})</button>
                ${resources.map((r) => `<button type="button" class="sb-filter-chip${homeCatFilter === r.id ? ' active' : ''}" data-wh-cat="${esc(r.id)}">${esc(r.name)}</button>`).join('')}
                <button type="button" class="sb-filter-chip${homeCatFilter === 'uncategorized' ? ' active' : ''}" data-wh-cat="uncategorized">📂 미분류 (${uncatPagesCount})</button>
                <button type="button" class="sb-filter-chip${homeCatFilter === 'all' ? ' active' : ''}" data-wh-cat="all">전체 (${allPages.length})</button>
              </div>
              ${allTags.length > 0 ? `
                <div class="dg-home-filter-row">
                  <span class="dg-home-flbl">태그</span>
                  <button type="button" class="sb-filter-chip${homeTagFilter === 'all' ? ' active' : ''}" data-wh-tag="all">전체 태그</button>
                  ${allTags.slice(0, 18).map(([t, cnt]) => `<button type="button" class="sb-filter-chip${homeTagFilter === t ? ' active' : ''}" data-wh-tag="${esc(t)}">#${esc(t)} (${cnt})</button>`).join('')}
                </div>
              ` : ''}
            </div>

            <div class="dg-home-grid">
              ${homeFiltered.map((p) => {
                const cites = Store ? Store.getDeliverableCitationCount(p.id) : 0;
                return `
                  <button type="button" class="dg-home-card" data-dg-page="${esc(p.id)}">
                    <div class="dg-home-card-top">
                      <span class="dg-home-card-title">${esc(p.icon)} ${esc(p.title)}</span>
                      <span class="sb-cite-mini">인용 ${cites}</span>
                    </div>
                    <div class="dg-home-card-core">${esc(p.coreSummary || '핵심 요약 없음')}</div>
                    <div class="dg-home-card-meta">
                      <span class="dg-cat-pill">${esc(p.category)}</span>
                      ${(p.tags || []).slice(0, 3).map((t) => `<span class="dg-tag-pill">#${esc(t)}</span>`).join('')}
                    </div>
                  </button>
                `;
              }).join('') || `<div class="dg-r-empty">조건에 맞는 위키 문서가 없습니다.</div>`}
            </div>
          </div>
        `;
      };

      const buildBottomCitationsHtml = () => {
        if (!curPage || !Store) return '';
        const rels = Store.getRelationsForNode(curPage.id);
        const linkedProjects = (rels.projects || []).map((x) => x.node).filter(Boolean);
        const linkedResources = (rels.resources || []).map((x) => x.node).filter(Boolean);
        const refTasks = Store.getTasksReferencingDoc ? Store.getTasksReferencingDoc(curPage.id) : [];
        const total = linkedProjects.length + linkedResources.length + backlinks.length + refTasks.length;
        return `
          <section class="dg-citations-sec" id="dg-citations-sec">
            <div class="dg-citations-head">
              <strong>🔗 이 문서를 인용 중인 프로젝트 · 자료 · 문서</strong>
              <span class="sb-cite-mini">총 ${total}건</span>
            </div>
            ${total === 0
              ? `<div class="dg-citations-empty">아직 이 문서를 인용하거나 연결한 프로젝트·자료가 없습니다. 다른 문서에서 <code>@[${esc(curPage.title)}]</code>로 참조할 수 있습니다.</div>`
              : `
                <div class="dg-citations-chips">
                  ${linkedProjects.map((p) => `<span class="dg-cite-chip is-proj" title="연결된 프로젝트">🚀 ${esc(Store.getParaCode(p))} ${esc(p.name)}</span>`).join('')}
                  ${linkedResources.map((r) => `<span class="dg-cite-chip is-res" title="소속 자료 분류">📚 ${esc(Store.getParaCode(r))} ${esc(r.name)}</span>`).join('')}
                  ${backlinks.map((bp) => `<button type="button" class="dg-cite-chip is-wiki" data-dg-page="${esc(bp.id)}" title="이 문서를 @인용 중인 위키 문서">${esc(bp.icon)} ${esc(bp.title)}</button>`).join('')}
                  ${refTasks.map((td) => `<button type="button" class="dg-cite-chip is-task" data-dg-card="${esc(String(td.name || '').replace(/\.md$/i, ''))}" title="이 문서를 참조 중인 할일">☑️ ${esc(String(td.name || '').replace(/\.md$/i, ''))}</button>`).join('')}
                </div>
              `}
          </section>
        `;
      };

      container.innerHTML = `
        <div class="dg-shell${leftHidden ? ' is-left-hidden' : ''}">
          <!-- Left Sidebar: Resizable & Collapsible Resource Category Tree -->
          <aside class="dg-left" id="dg-left-sidebar" style="width:${leftWidthPx}px;${leftHidden ? 'display:none;' : ''}">
            <div class="dg-brand">
              <button type="button" id="dg-btn-home" class="dg-brand-home-btn${isHomeMode ? ' active' : ''}" title="나무위키 메인 홈 · 태그 · 지식 그래프">🏡 나만의 나무위키</button>
              <div style="display:flex; align-items:center; gap:4px;">
                <button type="button" class="dg-mini-btn" id="dg-btn-new" title="새 자료(위키) 문서 추가">+</button>
                <button type="button" class="dg-mini-btn" id="dg-btn-hide-left" title="왼쪽 배너 숨기기">◀</button>
              </div>
            </div>
            <div class="dg-search-wrap">
              <input type="text" id="dg-search-inp" class="dg-search-inp" value="${esc(searchQuery)}" placeholder="🔍 Search...">
            </div>
            <div class="dg-tree">
              ${catGroups.map((grp) => {
                const isOpen = openCategories.has(grp.name) || Boolean(q) || grp.list.some((p) => p.id === curPage?.id);
                return `
                  <div class="dg-cat-group">
                    <button type="button" class="dg-cat-head" data-dg-cat="${esc(grp.name)}">
                      <span class="dg-chev${isOpen ? ' open' : ''}">▸</span>
                      <span>${esc(grp.name)}</span>
                    </button>
                    ${isOpen ? `
                      <div class="dg-cat-items">
                        ${grp.list.length === 0
                          ? `<div class="dg-r-empty" style="padding-left:8px;">자료 없음</div>`
                          : grp.list.map((p) => `
                            <button type="button" class="dg-page-item${!isHomeMode && p.id === curPage?.id ? ' active' : ''}" data-dg-page="${esc(p.id)}" title="${esc(p.title)}">
                              <span class="dg-page-ico">${esc(p.icon)}</span>
                              <span class="dg-page-item-txt">${esc(p.title)}</span>
                            </button>
                          `).join('')}
                      </div>
                    ` : ''}
                  </div>
                `;
              }).join('')}
            </div>
          </aside>
          <div class="dg-left-resizer" id="dg-left-resizer" style="${leftHidden ? 'display:none;' : ''}" title="드래그하여 왼쪽 배너 크기 조절"></div>

          <!-- Center Column: Wiki Home OR Full-Bleed Article -->
          <main class="dg-center${isEditMode ? ' is-editing' : ''}" id="dg-center-scroll">
            ${isHomeMode ? buildWikiHomeHtml() : (curPage ? `
              <div class="dg-article-wrap${isEditMode ? ' is-editing-wide' : ''}">
                <div class="dg-article-top${isEditMode ? ' is-compact' : ''}">
                  <div class="dg-article-hero">
                    ${leftHidden ? `<button type="button" class="dg-btn" id="dg-btn-show-left" title="왼쪽 배너 펼치기" style="margin-right:4px;">☰</button>` : ''}
                    <div class="dg-ico-wrap">
                      <button type="button" class="dg-hero-ico-btn" id="dg-hero-ico-btn" title="클릭하여 아이콘 선택 또는 직접 입력">${esc(curPage.icon)}</button>
                      ${showIconPicker ? `
                        <div class="dg-icon-picker-pop" id="dg-icon-picker-pop">
                          <div class="dg-ip-title">아이콘 선택</div>
                          <div class="dg-ip-grid">
                            ${PRESET_WIKI_ICONS.map((ic) => `<button type="button" class="dg-ip-btn${curPage.icon === ic ? ' active' : ''}" data-pick-ico="${esc(ic)}">${esc(ic)}</button>`).join('')}
                          </div>
                          <form class="dg-ip-custom" id="dg-ip-custom-form">
                            <input type="text" id="dg-ico-custom-inp" class="dg-inp" value="${esc(curPage.icon)}" placeholder="직접 입력..." maxlength="4">
                            <button type="submit" class="dg-btn is-primary">적용</button>
                          </form>
                        </div>
                      ` : ''}
                    </div>
                    <div>
                      <h1 class="dg-hero-title">${esc(curPage.title)}</h1>
                      <div class="dg-hero-meta">
                        <span class="dg-cat-pill">${esc(curPage.category)}</span>
                        ${curPage.tags.map((t) => `<span class="dg-tag-pill">#${esc(t)}</span>`).join('')}
                      </div>
                    </div>
                  </div>
                  <div class="dg-article-acts">
                    <select id="dg-cat-assign" class="dg-inp" style="padding:4px 8px; font-size:0.74rem;" title="자료 분류 변경">
                      <option value="uncategorized"${curPage.categoryId === 'uncategorized' ? ' selected' : ''}>미분류 자료</option>
                      ${resources.map((r) => `<option value="${esc(r.id)}"${curPage.categoryId === r.id ? ' selected' : ''}>${esc(r.name)}</option>`).join('')}
                    </select>
                    <button type="button" class="dg-btn" id="dg-btn-card-props" title="카드 DB 속성 변경 (태그·상호참조·레벨·카테고리·프로젝트 실시간 동기화)">⚙️ 속성</button>
                    <button type="button" class="dg-btn" id="dg-btn-embed-report" title="AI HTML 또는 PDF 보고서를 문서 본문에 직접 삽입">📎 보고서 삽입</button>
                    <button type="button" class="dg-btn" id="dg-btn-popout-doc" title="이 문서를 독립 새 창으로 보기">↗ 새 창</button>
                    <button type="button" class="dg-btn" id="dg-btn-print-pdf" title="본문 및 첨부 HTML/PDF 보고서 전체 PDF 출력">🖨️ PDF</button>
                    <button type="button" class="dg-btn" id="dg-copy-md" title="마크다운 원문 전체 클립보드 복사">📋 MD</button>
                    <div class="md-fs-group" title="MD 보기 글자 크기 조절">
                      <button type="button" class="md-fs-btn" id="dg-fs-dec" title="글자 작게">가-</button>
                      <button type="button" class="md-fs-val" id="dg-fs-reset" title="클릭하여 기본 크기(100%)로 복원">${Math.round((() => {
                        const clamp = (n) => Math.min(2.0, Math.max(0.6, Math.round(n * 10) / 10));
                        if (Number.isFinite(window.__sbMdViewFontScale)) return clamp(window.__sbMdViewFontScale);
                        try { const v = parseFloat(localStorage.getItem('sb_md_view_font_scale_v1')); if (Number.isFinite(v)) return (window.__sbMdViewFontScale = clamp(v)); } catch (_) {}
                        try { const v = parseFloat(sessionStorage.getItem('sb_md_view_font_scale_v1')); if (Number.isFinite(v)) return (window.__sbMdViewFontScale = clamp(v)); } catch (_) {}
                        try { const m = document.cookie.match(/(?:^|;\s*)sb_md_view_font_scale_v1=([^;]+)/); const v = m ? parseFloat(m[1]) : NaN; if (Number.isFinite(v)) return (window.__sbMdViewFontScale = clamp(v)); } catch (_) {}
                        return (window.__sbMdViewFontScale = 1);
                      })() * 100)}%</button>
                      <button type="button" class="md-fs-btn" id="dg-fs-inc" title="글자 크게">가+</button>
                    </div>
                    <button type="button" class="dg-btn${isEditMode ? ' is-primary' : ''}" id="dg-toggle-edit">${isEditMode ? '보기' : '✏️ 편집'}</button>
                    <button type="button" class="dg-btn is-del" id="dg-del-page" title="자료 삭제">🗑️</button>
                  </div>
                </div>

                <!-- Dedicated Core Summary (핵심) Box (Collapsible for max workspace) -->
                <div class="dg-core-box${isEditMode || coreCollapsed ? ' is-compact' : ''}${coreCollapsed ? ' is-collapsed' : ''}">
                  <div class="dg-core-box-head" style="display:flex; align-items:center; justify-content:space-between; gap:8px;">
                    <div style="display:flex; align-items:center; gap:8px; min-width:0; flex:1;">
                      <span class="dg-core-label">핵심</span>
                      ${coreCollapsed && curPage.coreSummary ? `<span class="dg-core-preview-inline" style="font-size:0.76rem; color:#cbd5e1; overflow:hidden; text-overflow:ellipsis; white-space:nowrap;">${esc(curPage.coreSummary)}</span>` : ''}
                    </div>
                    <div style="display:flex; align-items:center; gap:6px; flex-shrink:0;">
                      <button type="button" class="dg-mini-btn dg-ai-sum-btn" id="dg-ai-core-btn" title="AI에게 이 문서의 핵심 요약을 요청합니다 (API 키 미연동 시 스마트 추출 + 프롬프트 복사)" style="width:auto; padding:2px 8px; font-size:0.68rem;">✨ AI 요약 요청</button>
                      <button type="button" class="dg-mini-btn" id="dg-toggle-core" title="${coreCollapsed ? '핵심 요약 펼치기' : '핵심 요약 접어서 본문 넓히기'}" style="width:auto; padding:2px 7px; font-size:0.68rem;">${coreCollapsed ? '펼치기 ▾' : '접기 ▴'}</button>
                    </div>
                  </div>
                  ${coreCollapsed ? '' : `<textarea id="dg-core-inp" class="dg-core-textarea" rows="${isEditMode ? '1' : '2'}" placeholder="이 자료의 핵심 요약 1~2줄을 입력하세요...">${esc(curPage.coreSummary)}</textarea>`}
                </div>

                ${isEditMode
                  ? `<div id="dg-zed-editor-host" class="dg-zed-editor-host"></div>`
                  : `<article class="dg-content" id="dg-rendered-content" style="--md-font-scale:${Number.isFinite(window.__sbMdViewFontScale) ? window.__sbMdViewFontScale : 1};">${renderWikiMarkdown(curPage.content, curPage.doc)}</article>${buildBottomCitationsHtml()}`}
              </div>
            ` : `
              <div class="dg-empty">
                ${leftHidden ? `<button type="button" class="dg-btn" id="dg-btn-show-left" style="margin-bottom:12px;">☰ 왼쪽 배너 펼치기</button><br>` : ''}
                등록된 자료(S) 문서가 없습니다. 좌측 <b>+</b> 버튼으로 첫 문서를 만드세요.
              </div>
            `)}
          </main>
        </div>
      `;

      // Left sidebar toggle (hide / show)
      container.querySelector('#dg-btn-hide-left')?.addEventListener('click', () => {
        leftHidden = true;
        try { localStorage.setItem(LEFT_HIDE_KEY, '1'); } catch (_) {}
        render();
      });
      container.querySelector('#dg-btn-show-left')?.addEventListener('click', () => {
        leftHidden = false;
        try { localStorage.setItem(LEFT_HIDE_KEY, '0'); } catch (_) {}
        render();
      });

      // Left sidebar drag-resizer (persisted in localStorage)
      const leftEl = container.querySelector('#dg-left-sidebar');
      const resizerEl = container.querySelector('#dg-left-resizer');
      if (leftEl && resizerEl) {
        resizerEl.addEventListener('mousedown', (e) => {
          e.preventDefault();
          const startX = e.clientX;
          const startW = leftEl.getBoundingClientRect().width || leftWidthPx;
          resizerEl.classList.add('is-dragging');
          document.body.style.cursor = 'col-resize';
          const onMove = (mv) => {
            const nextW = Math.max(180, Math.min(480, Math.round(startW + (mv.clientX - startX))));
            leftWidthPx = nextW;
            leftEl.style.width = `${nextW}px`;
          };
          const onUp = () => {
            document.removeEventListener('mousemove', onMove);
            document.removeEventListener('mouseup', onUp);
            resizerEl.classList.remove('is-dragging');
            document.body.style.cursor = '';
            try { localStorage.setItem(LEFT_W_KEY, String(leftWidthPx)); } catch (_) {}
          };
          document.addEventListener('mousemove', onMove);
          document.addEventListener('mouseup', onUp);
        });
      }

      // Click hero icon to open emoji/symbol picker + custom input
      container.querySelector('#dg-hero-ico-btn')?.addEventListener('click', (e) => {
        e.stopPropagation();
        showIconPicker = !showIconPicker;
        render();
      });
      container.querySelectorAll('[data-pick-ico]').forEach((btn) => {
        btn.addEventListener('click', (e) => {
          e.stopPropagation();
          if (!curPage) return;
          curPage.doc.wikiIcon = btn.dataset.pickIco;
          Store?.touchNode(curPage.doc);
          Store?.persistFS();
          showIconPicker = false;
          render();
        });
      });
      container.querySelector('#dg-ip-custom-form')?.addEventListener('submit', (e) => {
        e.preventDefault();
        if (!curPage) return;
        const val = String(container.querySelector('#dg-ico-custom-inp')?.value || '').trim();
        if (!val) return;
        curPage.doc.wikiIcon = val.slice(0, 4);
        Store?.touchNode(curPage.doc);
        Store?.persistFS();
        showIconPicker = false;
        render();
      });
      if (showIconPicker) {
        container.querySelector('#dg-center-scroll')?.addEventListener('click', (e) => {
          if (!e.target.closest('.dg-ico-wrap')) {
            showIconPicker = false;
            render();
          }
        }, { once: true });
      }

      // Mount Zed MD Preview Editor directly inside Wiki when editing!
      if (isEditMode && curPage && global.BrainMathMarkdown) {
        const host = container.querySelector('#dg-zed-editor-host');
        if (host) {
          global.BrainMathMarkdown.mountMathMarkdownEditor(host, {
            item: curPage.doc,
            initialContent: curPage.doc.summary || '',
            initialMode: 'split',
            fileName: curPage.doc.name,
            onToast: hooks.showToast,
            onOpenWiki: (t) => { const p = ensurePage(t); if (p) { activePageId = p.id; isEditMode = false; render(); } },
            onOpenCard: (d) => hooks.openCardProps?.(d),
            onSave: (newVal, silent) => {
              curPage.doc.summary = newVal;
              Store?.touchNode(curPage.doc);
              Store?.persistFS(silent ? { skipDriveSync: true } : undefined);
            }
          });
        }
      }

      // Bind Copy Raw Markdown button
      container.querySelector('#dg-copy-md')?.addEventListener('click', () => {
        if (!curPage) return;
        const mdText = curPage.doc.summary || '';
        if (navigator.clipboard?.writeText) {
          navigator.clipboard.writeText(mdText).then(() => hooks.showToast?.('📋 마크다운(MD) 원문 전체가 클립보드에 복사되었습니다.'));
        }
      });

      // Bind MD View Font Size controls (60% ~ 200%, 10% step, 메모리 + localStorage + sessionStorage + cookie 저장)
      (() => {
        const FS_KEY = 'sb_md_view_font_scale_v1';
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
          document.querySelectorAll('#dg-rendered-content').forEach((el) => el.style.setProperty('--md-font-scale', String(clamped)));
          document.querySelectorAll('.zed-md-shell').forEach((el) => el.style.setProperty('--md-font-scale', String(clamped)));
          document.querySelectorAll('#dg-fs-reset, [data-zact="md-fs-reset"]').forEach((el) => { el.textContent = pct; });
        };
        container.querySelector('#dg-fs-dec')?.addEventListener('click', () => applyScale(readScale() - 0.1));
        container.querySelector('#dg-fs-inc')?.addEventListener('click', () => applyScale(readScale() + 0.1));
        container.querySelector('#dg-fs-reset')?.addEventListener('click', () => applyScale(1));
      })();

      // Bind Core Summary auto-save
      const coreInp = container.querySelector('#dg-core-inp');
      coreInp?.addEventListener('input', () => {
        if (!curPage) return;
        curPage.doc.wikiCoreSummary = coreInp.value;
        Store?.touchNode(curPage.doc);
        Store?.persistFS();
      });

      // Bind Resource category assignment
      container.querySelector('#dg-cat-assign')?.addEventListener('change', (e) => {
        if (!curPage || !Store) return;
        const targetResId = e.target.value;
        // Remove existing resource relations
        const existing = (Store.state.relations || []).filter((r) => r.type === 'resource' && (r.sourceId === curPage.id || r.targetId === curPage.id));
        existing.forEach((r) => Store.removeRelation(r.id));
        if (targetResId && targetResId !== 'uncategorized') {
          Store.addRelation({ sourceId: curPage.id, targetId: targetResId, type: 'resource', label: '위키 분류' });
        }
        Store.persistFS();
        hooks.onChanged?.();
        render();
      });

      container.querySelector('#dg-search-inp')?.addEventListener('input', (e) => {
        searchQuery = e.target.value;
        render();
        const inp = container.querySelector('#dg-search-inp');
        if (inp) { inp.focus(); inp.setSelectionRange(inp.value.length, inp.value.length); }
      });

      container.querySelector('#dg-toggle-core')?.addEventListener('click', () => {
        coreCollapsed = !coreCollapsed;
        try { localStorage.setItem(CORE_HIDE_KEY, coreCollapsed ? '1' : '0'); } catch (_) {}
        render();
      });

      container.querySelector('#dg-ai-core-btn')?.addEventListener('click', async (e) => {
        if (!curPage) return;
        const btn = e.currentTarget;
        if (btn.disabled) return;
        btn.disabled = true;
        const origTxt = btn.textContent;
        btn.textContent = '⏳ 요약 중...';
        try {
          const res = global.BrainAI?.requestCoreSummary
            ? await global.BrainAI.requestCoreSummary({
                title: curPage.title,
                content: curPage.doc.summary || '',
                doc: curPage.doc
              })
            : { mode: 'offline', summary: String(curPage.doc.summary || '').slice(0, 180), copied: false };
          if (res?.summary) {
            curPage.doc.wikiCoreSummary = res.summary;
            Store?.touchNode(curPage.doc);
            Store?.persistFS();
            if (coreCollapsed) {
              coreCollapsed = false;
              try { localStorage.setItem(CORE_HIDE_KEY, '0'); } catch (_) {}
            }
            hooks.onChanged?.();
            render();
            if (res.mode === 'llm') {
              hooks.showToast?.(`✨ AI(${res.provider}) 핵심 요약이 자동 작성되었습니다!`);
            } else {
              hooks.showToast?.(
                res.copied
                  ? '✨ 오프라인 스마트 핵심 추출 완료 · AI 요약 프롬프트가 클립보드에 복사되었습니다.'
                  : '✨ 오프라인 스마트 핵심 추출이 완료되었습니다.'
              );
            }
          }
        } catch (err) {
          hooks.showToast?.(`⚠️ 요약 요청 실패: ${err?.message || err}`);
        } finally {
          if (btn && document.body.contains(btn)) {
            btn.disabled = false;
            btn.textContent = origTxt;
          }
        }
      });

      container.querySelector('#dg-btn-new')?.addEventListener('click', () => {
        const existingTitles = new Set(getAllPages().map((pg) => pg.title));
        let baseTitle = '제목없음';
        if (existingTitles.has(baseTitle)) {
          let n = 2;
          while (existingTitles.has(`제목없음 ${n}`)) n++;
          baseTitle = `제목없음 ${n}`;
        }
        const p = ensurePage(baseTitle, curPage?.categoryId !== 'uncategorized' ? curPage?.categoryId : '');
        if (p) {
          p.doc.summary = `# ${baseTitle}\n\n:::core\n이 문서의 핵심 요약을 입력하세요.\n:::\n\n여기에 내용을 작성하세요.\n`;
          Store?.touchNode(p.doc);
          Store?.persistFS();
          activePageId = p.id;
          hooks.onChanged?.();
          if (typeof hooks.openMdEditorWindow === 'function') {
            isEditMode = false;
            render();
            hooks.openMdEditorWindow(p.doc);
          } else {
            isEditMode = true;
            render();
          }
        }
      });

      container.querySelectorAll('[data-dg-cat]').forEach((b) => {
        b.addEventListener('click', () => {
          const c = b.dataset.dgCat;
          if (openCategories.has(c)) openCategories.delete(c);
          else openCategories.add(c);
          render();
        });
      });

      container.querySelector('#dg-btn-home')?.addEventListener('click', () => {
        const leftNav = container.querySelector('.dg-left-nav, .dg-sidebar');
        if (leftNav) savedLeftScrollTop = leftNav.scrollTop;
        isHomeMode = !isHomeMode;
        isEditMode = false;
        render();
        if (isHomeMode) {
          requestAnimationFrame(() => {
            const mainEl = container.querySelector('.dg-center, .dg-main');
            if (mainEl) mainEl.scrollTop = savedHomeScrollTop;
          });
        }
      });
      container.querySelector('#dg-home-new-btn')?.addEventListener('click', () => {
        container.querySelector('#dg-btn-new')?.click();
      });
      container.querySelectorAll('[data-wh-cat]').forEach((b) => {
        b.addEventListener('click', () => { homeCatFilter = b.dataset.whCat || 'resources'; savedHomeScrollTop = 0; render(); });
      });
      container.querySelectorAll('[data-wh-tag]').forEach((b) => {
        b.addEventListener('click', () => { homeTagFilter = b.dataset.whTag || 'all'; savedHomeScrollTop = 0; render(); });
      });

      container.querySelectorAll('[data-dg-page]').forEach((b) => {
        b.addEventListener('click', () => {
          if (isHomeMode) {
            const mainEl = container.querySelector('.dg-center, .dg-main');
            if (mainEl) savedHomeScrollTop = mainEl.scrollTop;
          }
          const leftNav = container.querySelector('.dg-left-nav, .dg-sidebar');
          if (leftNav) savedLeftScrollTop = leftNav.scrollTop;
          activePageId = b.dataset.dgPage;
          isHomeMode = false;
          isEditMode = false;
          render();
          requestAnimationFrame(() => {
            const nextLeft = container.querySelector('.dg-left-nav, .dg-sidebar');
            if (nextLeft) nextLeft.scrollTop = savedLeftScrollTop;
          });
        });
      });

      // Card DB Properties Sync Button (v0.9)
      container.querySelector('#dg-btn-card-props')?.addEventListener('click', () => {
        if (!curPage) return;
        if (typeof hooks.openCardProps === 'function') {
          hooks.openCardProps(curPage.doc);
        } else if (global.BrainParaDashboard?.openCardProps) {
          global.BrainParaDashboard.openCardProps(curPage.doc);
        }
      });

      // Popout Wiki Document in Standalone OS Window (v0.9)
      container.querySelector('#dg-btn-popout-doc')?.addEventListener('click', () => {
        if (!curPage) return;
        if (global.BrainWindowManager && typeof global.BrainWindowManager.openWindow === 'function') {
          const host = document.createElement('div');
          host.style.cssText = 'width:100%; height:100%; overflow:auto; padding:24px 32px; background:#0f172a; color:#e2e8f0;';
          host.innerHTML = `
            <div style="max-width:880px; margin:0 auto;">
              <div style="display:flex; align-items:center; gap:10px; margin-bottom:14px; padding-bottom:12px; border-bottom:1px solid rgba(148,163,184,0.2);">
                <span style="font-size:1.7rem;">${esc(curPage.icon)}</span>
                <div>
                  <h1 style="margin:0; font-size:1.4rem; color:#f8fafc;">${esc(curPage.title)}</h1>
                  <div style="margin-top:4px; display:flex; gap:6px; flex-wrap:wrap;">
                    <span class="dg-cat-pill">${esc(curPage.category)}</span>
                    ${curPage.tags.map((t) => `<span class="dg-tag-pill">#${esc(t)}</span>`).join('')}
                  </div>
                </div>
              </div>
              ${curPage.coreSummary ? `<div class="dg-core-box"><div class="dg-core-box-head"><span class="dg-core-label">핵심</span></div><div style="font-size:0.88rem; color:#f1f5f9;">${esc(curPage.coreSummary)}</div></div>` : ''}
              <article class="dg-content">${renderWikiMarkdown(curPage.content, curPage.doc)}</article>
            </div>
          `;
          // Hydrate any embedded report iframes inside the popout window too
          if (Array.isArray(curPage.doc.__lastRenderedReports)) {
            const repMap = new Map(curPage.doc.__lastRenderedReports.map((r) => [String(r.idx), r]));
            host.querySelectorAll('.dg-report-card[data-dg-report-idx]').forEach((c) => {
              const r = repMap.get(c.dataset.dgReportIdx);
              const f = c.querySelector('.dg-report-iframe');
              if (r && f) { if (r.type === 'pdf') f.src = r.dataUrl || ''; else f.srcdoc = r.content || ''; }
            });
          }
          global.BrainWindowManager.openWindow({
            id: `win-wiki-doc-${curPage.id}`,
            title: `${curPage.icon} ${curPage.title}`,
            icon: curPage.icon || '📄',
            meta: '나무위키 독립 문서 보기',
            width: Math.min(1040, window.innerWidth - 70),
            height: Math.min(760, window.innerHeight - 60),
            contentEl: host
          });
        }
      });

      // Full-Content PDF Print (expands full attached HTML & PDF reports, not clipped to viewport!) (v0.9)
      container.querySelector('#dg-btn-print-pdf')?.addEventListener('click', () => {
        if (!curPage) return;
        const printWin = window.open('', '_blank', 'width=980,height=780');
        if (!printWin) { hooks.showToast?.('팝업 차단을 해제해 주세요.'); return; }
        const renderedHtml = renderWikiMarkdown(curPage.content, curPage.doc);
        const reports = Array.isArray(curPage.doc.__lastRenderedReports) ? curPage.doc.__lastRenderedReports : [];
        const tempDiv = document.createElement('div');
        tempDiv.innerHTML = renderedHtml;
        // Replace clipped iframe report cards with full-flow expanded report sections for printing!
        tempDiv.querySelectorAll('.dg-report-card[data-dg-report-idx]').forEach((cardEl) => {
          const rep = reports.find((r) => String(r.idx) === cardEl.dataset.dgReportIdx);
          if (!rep) return;
          const sec = document.createElement('section');
          sec.className = 'print-report-full';
          if (rep.type === 'pdf') {
            sec.innerHTML = `
              <div class="print-rep-hdr">📑 첨부 PDF 보고서: ${esc(rep.title)}</div>
              <embed src="${esc(rep.dataUrl || '')}" type="application/pdf" style="width:100%; height:1050px; border:1px solid #cbd5e1;">
            `;
          } else {
            // Render full HTML report inline (extracting <body> + <style> so it flows across full PDF pages without clipping!)
            const parsed = new DOMParser().parseFromString(rep.content || '', 'text/html');
            parsed.querySelectorAll('script').forEach((s) => s.remove());
            const stylesHtml = Array.from(parsed.querySelectorAll('style')).map((s) => s.outerHTML).join('\n');
            const bodyHtml = parsed.body ? parsed.body.innerHTML : (rep.content || '');
            sec.innerHTML = `
              <div class="print-rep-hdr">🌐 첨부 HTML 보고서: ${esc(rep.title)}</div>
              <div class="print-rep-html-body">${stylesHtml}${bodyHtml}</div>
            `;
          }
          cardEl.replaceWith(sec);
        });

        printWin.document.write(`<!DOCTYPE html><html lang="ko"><head><meta charset="UTF-8"><title>${esc(curPage.title)} - PDF</title>
          <style>
            @page { size: A4; margin: 14mm; }
            body { font-family: "Pretendard", "Malgun Gothic", sans-serif; color: #0f172a; line-height: 1.7; font-size: 13.5px; padding: 12px 20px; }
            h1, h2, h3 { color: #0f172a; margin-top: 18px; }
            .core-box { border: 1.5px solid #eab308; background: #fefce8; padding: 10px 14px; border-radius: 8px; margin: 12px 0; }
            table { width: 100%; border-collapse: collapse; margin: 12px 0; }
            th, td { border: 1px solid #cbd5e1; padding: 6px 8px; text-align: left; }
            th { background: #f1f5f9; }
            img { max-width: 100%; height: auto; }
            .print-report-full { margin: 18px 0; border: 1px solid #cbd5e1; border-radius: 8px; padding: 12px; page-break-inside: auto; }
            .print-rep-hdr { font-weight: 800; font-size: 13px; color: #1e40af; padding-bottom: 6px; margin-bottom: 10px; border-bottom: 1px solid #e2e8f0; }
            .print-rep-html-body { overflow: visible !important; height: auto !important; max-height: none !important; }
            .dg-footnotes-sec { margin-top: 22px; padding-top: 10px; border-top: 1px solid #cbd5e1; font-size: 12px; color: #475569; }
          </style></head><body>
          <h1>${esc(curPage.icon)} ${esc(curPage.title)}</h1>
          ${curPage.coreSummary ? `<div class="core-box"><strong>핵심:</strong> ${esc(curPage.coreSummary)}</div>` : ''}
          ${tempDiv.innerHTML}
          <script>setTimeout(() => window.print(), 450);<\/script>
          </body></html>`);
        printWin.document.close();
      });

      container.querySelector('#dg-toggle-edit')?.addEventListener('click', () => {
        if (!curPage) return;
        if (typeof hooks.openMdEditorWindow === 'function') {
          hooks.openMdEditorWindow(curPage.doc);
        } else {
          isEditMode = !isEditMode;
          render();
        }
      });

      // Embed AI HTML / PDF Report Modal
      container.querySelector('#dg-btn-embed-report')?.addEventListener('click', () => {
        if (!curPage) return;
        document.getElementById('dg-embed-report-modal')?.remove();
        const modal = document.createElement('div');
        modal.id = 'dg-embed-report-modal';
        modal.className = 'modal-overlay';
        modal.style.zIndex = '20000';
        modal.innerHTML = `
          <div class="modal-card sb-modal-compact" style="max-width:620px; width:94%;">
            <div class="modal-header">
              <h3>📎 문서 내 AI 보고서 삽입 (HTML · PDF)</h3>
              <button type="button" class="icon-btn-sm" id="dg-rep-close">✕</button>
            </div>
            <div class="modal-body" style="display:flex; flex-direction:column; gap:12px;">
              <div style="display:flex; gap:6px;">
                <button type="button" class="sb-subtab active" data-rep-tab="html">🌐 HTML 보고서 (AI 출력/파일)</button>
                <button type="button" class="sb-subtab" data-rep-tab="pdf">📑 PDF 보고서 (파일 첨부)</button>
              </div>
              <div>
                <label class="sb-muted-sm" style="display:block; margin-bottom:4px;">보고서 제목</label>
                <input type="text" id="dg-rep-title" class="edit-input" placeholder="예: 2026 AI 분석 보고서" style="width:100%;">
              </div>
              <div id="dg-rep-html-pane" style="display:flex; flex-direction:column; gap:8px;">
                <div style="display:flex; align-items:center; gap:8px;">
                  <input type="file" id="dg-rep-html-file" accept=".html,.htm,text/html" style="font-size:0.78rem;">
                  <span class="sb-muted-sm">또는 아래에 AI가 생성한 HTML 코드를 붙여넣으세요</span>
                </div>
                <textarea id="dg-rep-html-code" class="sb-qr-textarea" rows="8" placeholder="<!DOCTYPE html><html>...</html> 또는 <div>...</div>"></textarea>
                <div class="sb-muted-sm" style="font-size:0.72rem;">🔒 샌드박스 iframe으로 안전하게 격리되어 위키 디자인과 충돌 없이 원본 보고서 그대로 표시됩니다.</div>
              </div>
              <div id="dg-rep-pdf-pane" style="display:none; flex-direction:column; gap:8px;">
                <input type="file" id="dg-rep-pdf-file" accept=".pdf,application/pdf" style="font-size:0.8rem;">
                <div class="sb-muted-sm" id="dg-rep-pdf-info" style="font-size:0.74rem;">PDF 파일을 선택하면 문서 내부에 바로 읽을 수 있는 인라인 뷰어와 새 창 버튼이 삽입됩니다.</div>
              </div>
            </div>
            <div class="modal-footer">
              <button type="button" class="btn btn-secondary btn-sm" id="dg-rep-cancel">취소</button>
              <button type="button" class="btn btn-ai btn-sm" id="dg-rep-insert">📎 본문에 보고서 삽입</button>
            </div>
          </div>
        `;
        document.body.appendChild(modal);

        let mode = 'html';
        let pdfDataUrl = '';
        let pdfFileName = '';
        const closeM = () => modal.remove();
        modal.querySelector('#dg-rep-close')?.addEventListener('click', closeM);
        modal.querySelector('#dg-rep-cancel')?.addEventListener('click', closeM);
        modal.addEventListener('click', (e) => { if (e.target === modal) closeM(); });

        modal.querySelectorAll('[data-rep-tab]').forEach((tabBtn) => {
          tabBtn.addEventListener('click', () => {
            mode = tabBtn.dataset.repTab;
            modal.querySelectorAll('[data-rep-tab]').forEach((b) => b.classList.toggle('active', b === tabBtn));
            modal.querySelector('#dg-rep-html-pane').style.display = mode === 'html' ? 'flex' : 'none';
            modal.querySelector('#dg-rep-pdf-pane').style.display = mode === 'pdf' ? 'flex' : 'none';
          });
        });

        modal.querySelector('#dg-rep-html-file')?.addEventListener('change', (e) => {
          const file = e.target.files?.[0];
          if (!file) return;
          const titleInp = modal.querySelector('#dg-rep-title');
          if (titleInp && !titleInp.value.trim()) titleInp.value = file.name.replace(/\.html?$/i, '');
          const reader = new FileReader();
          reader.onload = () => {
            const ta = modal.querySelector('#dg-rep-html-code');
            if (ta) ta.value = String(reader.result || '');
          };
          reader.readAsText(file, 'utf-8');
        });

        modal.querySelector('#dg-rep-pdf-file')?.addEventListener('change', (e) => {
          const file = e.target.files?.[0];
          if (!file) return;
          pdfFileName = file.name;
          const titleInp = modal.querySelector('#dg-rep-title');
          if (titleInp && !titleInp.value.trim()) titleInp.value = file.name.replace(/\.pdf$/i, '');
          const reader = new FileReader();
          reader.onload = () => {
            pdfDataUrl = String(reader.result || '');
            const info = modal.querySelector('#dg-rep-pdf-info');
            if (info) info.textContent = `✅ 준비됨: ${file.name} (${Math.round(file.size / 1024)} KB)`;
          };
          reader.readAsDataURL(file);
        });

        modal.querySelector('#dg-rep-insert')?.addEventListener('click', () => {
          const repTitle = String(modal.querySelector('#dg-rep-title')?.value || '').trim()
            || (mode === 'pdf' ? 'PDF 보고서' : 'AI HTML 보고서');
          if (!Array.isArray(curPage.doc.embeddedReports)) curPage.doc.embeddedReports = [];
          const repId = `rep-${Date.now().toString(36)}-${Math.random().toString(36).slice(2, 6)}`;

          if (mode === 'html') {
            const htmlCode = String(modal.querySelector('#dg-rep-html-code')?.value || '').trim();
            if (!htmlCode) { hooks.showToast?.('HTML 코드를 붙여넣거나 .html 파일을 선택해 주세요.'); return; }
            curPage.doc.embeddedReports.push({
              id: repId,
              type: 'html',
              title: repTitle,
              content: htmlCode,
              fileName: `${repTitle.replace(/[\\/:*?"<>|]/g, '_')}.html`,
              createdAt: Date.now()
            });
          } else {
            if (!pdfDataUrl) { hooks.showToast?.('PDF 파일을 선택해 주세요.'); return; }
            curPage.doc.embeddedReports.push({
              id: repId,
              type: 'pdf',
              title: repTitle,
              dataUrl: pdfDataUrl,
              fileName: pdfFileName || `${repTitle.replace(/[\\/:*?"<>|]/g, '_')}.pdf`,
              createdAt: Date.now()
            });
          }

          const tagLine = `\n\n:::report[${repTitle.replace(/[\[\]]/g, '')}]{id=${repId} type=${mode}}:::\n`;
          curPage.doc.summary = String(curPage.doc.summary || '').trimEnd() + tagLine;
          Store?.touchNode(curPage.doc);
          Store?.persistFS();
          closeM();
          hooks.showToast?.(`📎 "${repTitle}" 보고서가 문서에 삽입되었습니다.`);
          hooks.onChanged?.();
          render();
        });
      });

      // Hydrate embedded HTML & PDF report iframes and toolbar buttons
      if (curPage && Array.isArray(curPage.doc.__lastRenderedReports) && curPage.doc.__lastRenderedReports.length > 0) {
        const repMap = new Map(curPage.doc.__lastRenderedReports.map((r) => [String(r.idx), r]));
        container.querySelectorAll('.dg-report-card[data-dg-report-idx]').forEach((card) => {
          const rep = repMap.get(card.dataset.dgReportIdx);
          if (!rep) return;
          const frame = card.querySelector('.dg-report-iframe');
          const wrap = card.querySelector('.dg-report-frame-wrap');
          if (frame) {
            if (rep.type === 'pdf') {
              frame.src = rep.dataUrl || '';
            } else {
              frame.srcdoc = rep.content || '';
            }
          }
          const setH = (px, btnEl) => {
            if (wrap) wrap.style.height = `${px}px`;
            card.querySelectorAll('[data-rep-act^="h-"]').forEach((b) => b.classList.toggle('active', b === btnEl));
          };

          // Report Highlighter (HTML Reports) & Persistent Draggable Sticky Notes (HTML + PDF Reports) (v0.9)
          const storedRep = (curPage.doc.embeddedReports || []).find((r) => r.id === rep.id);
          const postitsHost = card.querySelector(`[data-rep-postits="${rep.idx}"]`);
          const renderRepPostits = () => {
            if (!postitsHost || !storedRep) return;
            const list = Array.isArray(storedRep.postits) ? storedRep.postits : [];
            postitsHost.innerHTML = list.map((p) => `
              <div class="dg-rep-pi" data-rpi-id="${esc(p.id)}" style="left:${Math.round(p.x || 16)}px; top:${Math.round(p.y || 16)}px; background:${esc(p.bg || '#fef9c3')}; border-color:${esc(p.border || '#eab308')};">
                <div class="dg-rep-pi-head" data-rpi-drag="1">
                  <span>📌 메모</span>
                  <button type="button" class="dg-rep-pi-del" data-rpi-del="1">✕</button>
                </div>
                <textarea class="dg-rep-pi-ta" rows="2" placeholder="강조/코멘트 입력...">${esc(p.text || '')}</textarea>
              </div>
            `).join('');
            postitsHost.querySelectorAll('.dg-rep-pi').forEach((piEl) => {
              const pid = piEl.dataset.rpiId;
              const note = list.find((x) => x.id === pid);
              if (!note) return;
              piEl.querySelector('.dg-rep-pi-ta')?.addEventListener('input', (e) => {
                note.text = e.target.value;
                Store?.touchNode(curPage.doc);
                Store?.persistFS();
              });
              piEl.querySelector('[data-rpi-del]')?.addEventListener('click', () => {
                storedRep.postits = list.filter((x) => x.id !== pid);
                Store?.touchNode(curPage.doc);
                Store?.persistFS();
                renderRepPostits();
              });
              piEl.querySelector('[data-rpi-drag]')?.addEventListener('mousedown', (e) => {
                if (e.target.closest('button')) return;
                e.preventDefault();
                const sx = e.clientX, sy = e.clientY, ox = note.x || 16, oy = note.y || 16;
                const onM = (mv) => {
                  note.x = Math.max(6, ox + (mv.clientX - sx));
                  note.y = Math.max(6, oy + (mv.clientY - sy));
                  piEl.style.left = `${Math.round(note.x)}px`;
                  piEl.style.top = `${Math.round(note.y)}px`;
                };
                const onU = () => {
                  document.removeEventListener('mousemove', onM);
                  document.removeEventListener('mouseup', onU);
                  Store?.touchNode(curPage.doc);
                  Store?.persistFS();
                };
                document.addEventListener('mousemove', onM);
                document.addEventListener('mouseup', onU);
              });
            });
          };
          renderRepPostits();

          card.querySelectorAll('[data-rep-hl]').forEach((hlBtn) => {
            hlBtn.addEventListener('click', () => {
              const color = hlBtn.dataset.repHl || '#fef08a';
              try {
                const fDoc = frame?.contentDocument;
                const fSel = fDoc?.getSelection?.();
                if (!fDoc || !fSel || !fSel.rangeCount || fSel.isCollapsed) {
                  hooks.showToast?.('HTML 보고서 안에서 강조할 글자를 먼저 드래그한 뒤 형광펜을 눌러주세요.');
                  return;
                }
                const range = fSel.getRangeAt(0);
                const mark = fDoc.createElement('mark');
                mark.style.background = color;
                mark.style.padding = '0 2px';
                mark.style.borderRadius = '3px';
                mark.appendChild(range.extractContents());
                range.insertNode(mark);
                fSel.removeAllRanges();
                if (storedRep) {
                  storedRep.content = fDoc.documentElement.outerHTML;
                  Store?.touchNode(curPage.doc);
                  Store?.persistFS();
                }
                hooks.showToast?.('🖍️ 보고서 형광펜 강조가 저장되었습니다.');
              } catch (_) {
                hooks.showToast?.('HTML 보고서 내 텍스트를 선택한 뒤 다시 시도해 주세요.');
              }
            });
          });

          card.querySelector('[data-rep-act="add-postit"]')?.addEventListener('click', () => {
            if (!storedRep) { hooks.showToast?.('첨부된 보고서에만 포스트잇을 저장할 수 있습니다.'); return; }
            if (!Array.isArray(storedRep.postits)) storedRep.postits = [];
            const idxN = storedRep.postits.length;
            storedRep.postits.push({
              id: `rpi-${Date.now().toString(36)}`,
              x: 20 + (idxN % 4) * 28,
              y: 20 + (idxN % 4) * 24,
              bg: '#fef9c3',
              border: '#eab308',
              text: ''
            });
            Store?.touchNode(curPage.doc);
            Store?.persistFS();
            renderRepPostits();
            postitsHost?.querySelector('.dg-rep-pi:last-child textarea')?.focus();
          });

          card.querySelector('[data-rep-act="h-sm"]')?.addEventListener('click', (e) => setH(320, e.currentTarget));
          card.querySelector('[data-rep-act="h-md"]')?.addEventListener('click', (e) => setH(520, e.currentTarget));
          card.querySelector('[data-rep-act="h-lg"]')?.addEventListener('click', (e) => setH(820, e.currentTarget));
          card.querySelector('[data-rep-act="popout"]')?.addEventListener('click', () => {
            if (global.BrainWindowManager && typeof global.BrainWindowManager.openWindow === 'function') {
              const host = document.createElement('div');
              host.style.cssText = 'width:100%; height:100%; background:#ffffff;';
              const popFrame = document.createElement('iframe');
              popFrame.style.cssText = 'width:100%; height:100%; border:none;';
              if (rep.type === 'pdf') {
                popFrame.src = rep.dataUrl || '';
              } else {
                popFrame.setAttribute('sandbox', 'allow-scripts');
                popFrame.srcdoc = rep.content || '';
              }
              host.appendChild(popFrame);
              global.BrainWindowManager.openWindow({
                id: `win-report-${rep.id}`,
                title: `${rep.type === 'pdf' ? '📑' : '🌐'} ${rep.title}`,
                icon: rep.type === 'pdf' ? '📑' : '🌐',
                meta: rep.type === 'pdf' ? 'PDF 보고서 뷰어' : 'HTML 보고서 뷰어',
                width: Math.min(1120, window.innerWidth - 70),
                height: Math.min(760, window.innerHeight - 70),
                contentEl: host
              });
            } else {
              const blob = rep.type === 'pdf'
                ? null
                : new Blob([rep.content || ''], { type: 'text/html;charset=utf-8' });
              const url = blob ? URL.createObjectURL(blob) : rep.dataUrl;
              if (url) window.open(url, '_blank', 'noopener,noreferrer');
            }
          });
          card.querySelector('[data-rep-act="download"]')?.addEventListener('click', () => {
            const a = document.createElement('a');
            if (rep.type === 'pdf') {
              a.href = rep.dataUrl || '';
              a.download = rep.fileName || `${rep.title}.pdf`;
            } else {
              const blob = new Blob([rep.content || ''], { type: 'text/html;charset=utf-8' });
              a.href = URL.createObjectURL(blob);
              a.download = rep.fileName || `${rep.title}.html`;
            }
            a.click();
          });
          card.querySelector('[data-rep-act="remove"]')?.addEventListener('click', () => {
            if (!confirm(`"${rep.title}" 보고서를 이 문서에서 제거할까요?`)) return;
            curPage.doc.embeddedReports = (curPage.doc.embeddedReports || []).filter((r) => r.id !== rep.id);
            const rx = new RegExp(`\\n*:::report\\[[^\\]]*\\]\\{[^}]*id=${rep.id.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')}[^}]*\\}:::\\n*`, 'gi');
            curPage.doc.summary = String(curPage.doc.summary || '').replace(rx, '\n\n').trim();
            Store?.touchNode(curPage.doc);
            Store?.persistFS();
            hooks.showToast?.(`"${rep.title}" 보고서를 제거했습니다.`);
            render();
          });
        });
      }

      container.querySelector('#dg-del-page')?.addEventListener('click', () => {
        if (!curPage || !confirm(`"${curPage.title}" 자료 문서를 삭제할까요?`)) return;
        if (deleteWikiPage(curPage.id)) {
          hooks.showToast?.(`"${curPage.title}" 삭제되었습니다. (변경이력 기록됨)`);
          hooks.onChanged?.();
          activePageId = '';
          isEditMode = false;
          render();
        }
      });

      container.querySelectorAll('[data-dg-wiki]').forEach((el) => {
        el.addEventListener('click', () => {
          const target = ensurePage(el.dataset.dgWiki);
          if (target) { activePageId = target.id; isEditMode = false; render(); }
        });
      });

      container.querySelectorAll('[data-dg-card]').forEach((el) => {
        el.addEventListener('click', () => {
          const t = cleanTitle(el.dataset.dgCard).toLowerCase();
          if (Store) {
            const found = Store.collectAllNodes(Store.state.fileSystem)
              .find((n) => n && n.type === 'doc' && cleanTitle(n.name).toLowerCase() === t);
            if (found) { hooks.openCardProps?.(found); return; }
          }
          hooks.showToast?.(`"${el.dataset.dgCard}" 카드를 찾지 못했습니다.`);
        });
      });

      container.querySelectorAll('[data-dg-note]').forEach((el) => {
        el.addEventListener('click', () => {
          const doc = Store?.findNodeAndParent(el.dataset.dgNote)?.node;
          if (doc) {
            if (Store.getCardRole(doc) === 'S') { activePageId = doc.id; isEditMode = false; render(); }
            else hooks.openDoc?.(doc);
          }
        });
      });

      container.querySelectorAll('[data-dg-toc]').forEach((b) => {
        b.addEventListener('click', () => {
          container.querySelector(`#${CSS.escape(b.dataset.dgToc)}`)?.scrollIntoView({ behavior: 'smooth', block: 'start' });
        });
      });

      attachWikiCoreHover(container);
    }

    activeMountRefresh = (targetTitleOrId, isId = false) => {
      if (targetTitleOrId === '__HOME__') {
        isHomeMode = true;
        isEditMode = false;
        render();
        return;
      }
      if (isId && targetTitleOrId) {
        activePageId = targetTitleOrId;
        isHomeMode = false;
      } else if (targetTitleOrId) {
        const p = ensurePage(targetTitleOrId);
        if (p) {
          activePageId = p.id;
          isHomeMode = false;
        }
      }
      isEditMode = false;
      render();
    };

    render();
    return {
      openByTitle: (t) => activeMountRefresh?.(t, false),
      openById: (id) => activeMountRefresh?.(id, true),
      openHome: () => activeMountRefresh?.('__HOME__', false)
    };
  }

  global.BrainWiki = {
    getAllPages,
    findPageByTitle,
    findPageById,
    findDocNodeByTitle,
    getCoreSummaryByTitle,
    getAnyDocPreviewByTitle,
    build2DWorkflowSvg,
    buildTaskWorkflowPreviewHtml,
    ensurePage,
    deleteWikiPage,
    extractWikiLinks,
    attachWikiCoreHover,
    mountWikiApp,
    openInMounted(titleOrId, isId = false) {
      if (typeof activeMountRefresh === 'function') {
        activeMountRefresh(titleOrId, isId);
        return true;
      }
      return false;
    },
    openHomeInMounted() {
      if (typeof activeMountRefresh === 'function') {
        activeMountRefresh('__HOME__', false);
        return true;
      }
      return false;
    },
    refreshMounted() {
      if (typeof activeMountRefresh === 'function') activeMountRefresh('', false);
    }
  };
})(window);
