/* ============================================================
   Second Brain OS — Shared View Data & Filter Engine
   PC(para-dashboard.js · project-workspace.js)와 모바일(mobile-view.js)이
   핵심3 · 오늘할일 · 수신함(오늘추가·계획미지정·기간별) · 간트 계층 · 다음단계를
   단일 소스(Single Source of Truth)로 공유합니다.
   ============================================================ */
(function (global) {
  'use strict';

  const INDEX_DOC_NAME = 'AI_매니저_DB_인덱스.md';
  const ALLOWED_DOC_EXT_RE = /\.(md|markdown|txt|pptx?|xlsx?|csv|docx?|hwpx?|pdf|html?|htm|gdoc|gsheet|gslides)$/i;
  const WEEKDAY_LABELS = ['일', '월', '화', '수', '목', '금', '토'];
  const WEEKDAY_ORDER = [1, 2, 3, 4, 5, 6, 0]; // 월~일 표시 순서

  function getWeekdayFromYmd(ymd) {
    const m = String(ymd || '').match(/^(\d{4})-(\d{2})-(\d{2})$/);
    if (!m) return new Date().getDay();
    return new Date(Number(m[1]), Number(m[2]) - 1, Number(m[3])).getDay();
  }

  function normalizeRoutineDays(rawDays) {
    if (!Array.isArray(rawDays)) return [];
    const koMap = { 일: 0, 월: 1, 화: 2, 수: 3, 목: 4, 금: 5, 토: 6, sun: 0, mon: 1, tue: 2, wed: 3, thu: 4, fri: 5, sat: 6 };
    const out = new Set();
    rawDays.forEach((v) => {
      if (typeof v === 'number' && v >= 0 && v <= 6) {
        out.add(Math.floor(v));
      } else {
        const s = String(v || '').trim().toLowerCase().replace(/요일$/, '');
        if (koMap[s] !== undefined) out.add(koMap[s]);
        else if (/^[0-6]$/.test(s)) out.add(Number(s));
      }
    });
    return WEEKDAY_ORDER.filter((d) => out.has(d));
  }

  function isRoutineEnabled(doc) {
    return Boolean(doc?.routine?.enabled && Array.isArray(doc.routine.days) && doc.routine.days.length > 0);
  }

  function isRoutineActiveOnYmd(doc, ymd) {
    if (!isRoutineEnabled(doc)) return false;
    const wd = getWeekdayFromYmd(ymd);
    return doc.routine.days.includes(wd);
  }

  function formatRoutineBadge(doc) {
    if (!isRoutineEnabled(doc)) return '';
    const days = normalizeRoutineDays(doc.routine.days);
    let dayTxt = '';
    if (days.length === 7) dayTxt = '매일';
    else if (days.length === 5 && [1, 2, 3, 4, 5].every((d) => days.includes(d))) dayTxt = '평일';
    else if (days.length === 2 && days.includes(0) && days.includes(6)) dayTxt = '주말';
    else dayTxt = `매주 ${days.map((d) => WEEKDAY_LABELS[d]).join('·')}`;
    const timeStr = String(doc.routine.time || doc.startTime || doc.coreTime || '').trim();
    return `🔁 ${dayTxt}${timeStr ? ` ${timeStr}` : ''}`;
  }

  // 이번 주 월~일 7일 배열 반환 [{ ymd, dayNum, label, shortDate, isToday }]
  function getCurrentWeekDays(anchorYmd = toLocalYmd()) {
    const m = String(anchorYmd || '').match(/^(\d{4})-(\d{2})-(\d{2})$/);
    const base = m ? new Date(Number(m[1]), Number(m[2]) - 1, Number(m[3])) : new Date();
    const wd = base.getDay(); // 0=Sun..6=Sat
    const diffToMon = wd === 0 ? -6 : (1 - wd);
    const mon = new Date(base.getFullYear(), base.getMonth(), base.getDate() + diffToMon);
    const todayYmd = toLocalYmd();
    const out = [];
    for (let i = 0; i < 7; i++) {
      const dt = new Date(mon.getFullYear(), mon.getMonth(), mon.getDate() + i);
      const ymd = `${dt.getFullYear()}-${String(dt.getMonth() + 1).padStart(2, '0')}-${String(dt.getDate()).padStart(2, '0')}`;
      const dNum = dt.getDay();
      out.push({
        ymd,
        dayNum: dNum,
        label: WEEKDAY_LABELS[dNum],
        shortDate: `${dt.getMonth() + 1}/${dt.getDate()}`,
        isToday: ymd === todayYmd
      });
    }
    return out;
  }

  function isRoutineCheckedOnDate(doc, ymd) {
    if (!doc?.routine?.checkedDates || !ymd) return false;
    return Boolean(doc.routine.checkedDates[ymd]);
  }

  function nowLocalHHMM() {
    const now = new Date();
    return `${String(now.getHours()).padStart(2, '0')}:${String(now.getMinutes()).padStart(2, '0')}`;
  }

  function parseHmToMinsSimple(hm) {
    const m = String(hm || '').trim().match(/^(\d{1,2}):(\d{2})$/);
    if (!m) return null;
    const hh = Number(m[1]), mm = Number(m[2]);
    if (hh < 0 || hh > 23 || mm < 0 || mm > 59) return null;
    return hh * 60 + mm;
  }

  function isRoutineFailedOnDate(doc, ymd, todayYmd = toLocalYmd()) {
    if (!doc?.routine || !ymd) return false;
    if (isRoutineCheckedOnDate(doc, ymd)) return false;
    if (doc.routine.failedDates && doc.routine.failedDates[ymd]) return true;
    if (ymd < todayYmd && isRoutineActiveOnYmd(doc, ymd)) return true;
    return false;
  }

  function getRoutinePunctualDelta(doc, ymd) {
    if (!doc?.routine || !ymd) return null;
    if (!isRoutineCheckedOnDate(doc, ymd)) return null;
    const actualHm = String(doc.routine.completedTimes?.[ymd] || '').trim();
    if (!actualHm) return null;
    const targetHm = String(doc.routine.time || doc.startTime || doc.coreTime || '').trim();
    const actM = parseHmToMinsSimple(actualHm);
    const tgtM = parseHmToMinsSimple(targetHm);
    if (actM === null) return null;
    if (tgtM === null) {
      return { actualHm, targetHm: '', diffMins: 0, status: 'ontime', badgeText: `🕒 ${actualHm}` };
    }
    const diffMins = actM - tgtM;
    let status = 'ontime';
    let diffTxt = '정시';
    if (diffMins < 0) {
      status = 'early';
      diffTxt = `-${Math.abs(diffMins)}분 일찍`;
    } else if (diffMins > 0) {
      status = 'late';
      diffTxt = `+${diffMins}분 지각`;
    }
    return { actualHm, targetHm, diffMins, status, badgeText: `🕒 ${actualHm} (${diffTxt})` };
  }

  function setRoutineCompletedTime(doc, ymd, hhmm) {
    const Store = global.BrainStore;
    if (!doc || !doc.routine || !ymd) return false;
    const clean = String(hhmm || '').trim();
    if (parseHmToMinsSimple(clean) === null) return false;
    const [h, m] = clean.split(':');
    const norm = `${String(Number(h)).padStart(2, '0')}:${String(Number(m)).padStart(2, '0')}`;
    if (!doc.routine.checkedDates || typeof doc.routine.checkedDates !== 'object') doc.routine.checkedDates = {};
    if (!doc.routine.completedTimes || typeof doc.routine.completedTimes !== 'object') doc.routine.completedTimes = {};
    doc.routine.checkedDates[ymd] = true;
    doc.routine.completedTimes[ymd] = norm;
    if (doc.routine.failedDates && doc.routine.failedDates[ymd]) delete doc.routine.failedDates[ymd];
    Store?.touchNode?.(doc);
    Store?.persistFS?.();
    return true;
  }

  function toggleRoutineCheckedOnDate(doc, ymd, customTime = '') {
    const Store = global.BrainStore;
    if (!doc || !doc.routine || !ymd) return false;
    if (!doc.routine.checkedDates || typeof doc.routine.checkedDates !== 'object') {
      doc.routine.checkedDates = {};
    }
    if (!doc.routine.completedTimes || typeof doc.routine.completedTimes !== 'object') {
      doc.routine.completedTimes = {};
    }
    if (!doc.routine.failedDates || typeof doc.routine.failedDates !== 'object') {
      doc.routine.failedDates = {};
    }
    const nextVal = !doc.routine.checkedDates[ymd];
    if (nextVal) {
      doc.routine.checkedDates[ymd] = true;
      doc.routine.lastCompletedDate = ymd;
      delete doc.routine.failedDates[ymd];
      if (String(doc.routine.kind || 'quota') === 'punctual') {
        const tm = parseHmToMinsSimple(customTime) !== null ? customTime : nowLocalHHMM();
        doc.routine.completedTimes[ymd] = tm;
      }
    } else {
      delete doc.routine.checkedDates[ymd];
      delete doc.routine.completedTimes[ymd];
      const todayYmd = toLocalYmd();
      if (ymd < todayYmd && isRoutineActiveOnYmd(doc, ymd)) {
        doc.routine.failedDates[ymd] = true;
      }
    }
    // 루틴은 하루 완료해도 사라지지 않도록 completed는 항상 false 유지
    doc.completed = false;
    doc.completedAt = 0;
    Store?.touchNode?.(doc);
    Store?.persistFS?.();
    return nextVal;
  }

  function getRoutineWeekProgress(doc, weekDays = getCurrentWeekDays()) {
    const schedDays = new Set(normalizeRoutineDays(doc?.routine?.days || []));
    const todayYmd = toLocalYmd();
    let scheduled = 0;
    let done = 0;
    let failed = 0;
    weekDays.forEach((w) => {
      if (schedDays.has(w.dayNum)) {
        scheduled += 1;
        if (isRoutineCheckedOnDate(doc, w.ymd)) done += 1;
        else if (isRoutineFailedOnDate(doc, w.ymd, todayYmd)) failed += 1;
      }
    });
    return { done, scheduled, failed };
  }

  function getRoutineDocs(allDocs) {
    return (allDocs || [])
      .filter((d) => d && isRoutineEnabled(d) && isInboxAllowedDoc(d))
      .sort((a, b) => {
        const oa = Number.isFinite(Number(a.routine?.order)) ? Number(a.routine.order) : Number.MAX_SAFE_INTEGER;
        const ob = Number.isFinite(Number(b.routine?.order)) ? Number(b.routine.order) : Number.MAX_SAFE_INTEGER;
        if (oa !== ob) return oa - ob;
        const ta = String(a.routine?.time || a.startTime || '99:99');
        const tb = String(b.routine?.time || b.startTime || '99:99');
        return ta.localeCompare(tb) || String(a.name || '').localeCompare(String(b.name || ''), 'ko');
      });
  }

  function reorderRoutineDocs(allDocs, fromDocId, toDocId, insertAfter = false) {
    const Store = global.BrainStore;
    if (!fromDocId || !toDocId || fromDocId === toDocId) return false;
    const list = getRoutineDocs(allDocs);
    const fromIdx = list.findIndex((d) => d.id === fromDocId);
    const toIdx = list.findIndex((d) => d.id === toDocId);
    if (fromIdx < 0 || toIdx < 0) return false;
    const [moved] = list.splice(fromIdx, 1);
    let targetIdx = list.findIndex((d) => d.id === toDocId);
    if (targetIdx < 0) return false;
    if (insertAfter) targetIdx += 1;
    list.splice(targetIdx, 0, moved);
    list.forEach((doc, idx) => {
      if (!doc.routine || typeof doc.routine !== 'object') return;
      doc.routine.order = idx;
      Store?.touchNode?.(doc);
    });
    Store?.persistFS?.();
    return true;
  }

  // 자정(12시) 경과 시 미완료 루틴은 기간지남에서 제거하고 실패(failedDates)로 기록 + completed 보정
  function syncRoutinesForToday(allDocs, todayYmd = toLocalYmd()) {
    const Store = global.BrainStore;
    const weekDays = getCurrentWeekDays(new Date());
    let changed = false;
    (allDocs || []).forEach((d) => {
      if (!isRoutineEnabled(d)) return;
      if (!d.routine.checkedDates || typeof d.routine.checkedDates !== 'object') d.routine.checkedDates = {};
      if (!d.routine.failedDates || typeof d.routine.failedDates !== 'object') d.routine.failedDates = {};
      if (d.completed) {
        const compYmd = d.completedAt ? toLocalYmd(d.completedAt) : (d.routine.lastCompletedDate || todayYmd);
        if (compYmd) d.routine.checkedDates[compYmd] = true;
        d.completed = false;
        d.completedAt = 0;
        changed = true;
      }
      // 자정(12시) 지난 미완료 예정일은 실패 기록으로 남기고, 카드 날짜가 과거에 묶여있지 않도록 정리
      weekDays.forEach((w) => {
        if (w.ymd < todayYmd && isRoutineActiveOnYmd(d, w.ymd) && !d.routine.checkedDates[w.ymd]) {
          if (!d.routine.failedDates[w.ymd]) {
            d.routine.failedDates[w.ymd] = true;
            changed = true;
          }
        }
      });
      if ((d.endDate && d.endDate < todayYmd) || (d.startDate && d.startDate < todayYmd)) {
        d.startDate = isRoutineActiveOnYmd(d, todayYmd) ? todayYmd : '';
        d.endDate = d.startDate;
        if (d.docStatus === 'blocked') d.docStatus = 'todo';
        changed = true;
      }
    });
    if (changed && Store?.persistFS) Store.persistFS({ silent: true });
  }

  function toLocalYmd(ts) {
    if (!ts) {
      const now = new Date();
      return `${now.getFullYear()}-${String(now.getMonth() + 1).padStart(2, '0')}-${String(now.getDate()).padStart(2, '0')}`;
    }
    const n = Number(ts);
    if (!n || Number.isNaN(n)) return '';
    const dt = new Date(n);
    return `${dt.getFullYear()}-${String(dt.getMonth() + 1).padStart(2, '0')}-${String(dt.getDate()).padStart(2, '0')}`;
  }

  function isInboxAllowedDoc(node) {
    if (!node || node.type !== 'doc') return false;
    const name = String(node.name || '').trim();
    if (!name || name === INDEX_DOC_NAME) return false;
    if (node.driveFile && node.driveFile.mimeType) {
      const m = String(node.driveFile.mimeType).toLowerCase();
      if (m.startsWith('image/') || m.startsWith('video/') || m.startsWith('audio/')) return false;
    }
    if (/\.[a-z0-9]{1,8}$/i.test(name)) {
      return ALLOWED_DOC_EXT_RE.test(name);
    }
    return true;
  }

  function getPrimaryNextAction(doc) {
    const list = Array.isArray(doc?.nextActions) ? doc.nextActions : [];
    const open = list.find((a) => a && !a.done && String(a.text || '').trim());
    if (open) return String(open.text).trim();
    return '';
  }

  function hasOpenNextAction(doc) {
    return Boolean(getPrimaryNextAction(doc));
  }

  function getNextStepInfo(doc) {
    const Store = global.BrainStore;
    if (!doc || !Store) return null;
    if (doc.nextStepId) {
      const nxt = Store.findNodeAndParent(doc.nextStepId)?.node;
      if (nxt && !nxt.completed) {
        return {
          id: nxt.id,
          title: String(nxt.name || '').replace(/\.md$/i, '').trim(),
          nextAction: getPrimaryNextAction(nxt),
          doc: nxt
        };
      }
    }
    // 하위 카드 중 미완료 선행 단계가 있으면 다음 단계로 반환
    if (Array.isArray(doc.subCardIds) && doc.subCardIds.length > 0) {
      const kids = doc.subCardIds
        .map((id) => Store.findNodeAndParent(id)?.node)
        .filter((n) => n && !n.completed);
      if (kids.length > 0) {
        const ready = kids.find((k) => {
          if (!k.prevStepId) return true;
          const prev = Store.findNodeAndParent(k.prevStepId)?.node;
          return !prev || Boolean(prev.completed);
        }) || kids[0];
        return {
          id: ready.id,
          title: String(ready.name || '').replace(/\.md$/i, '').trim(),
          nextAction: getPrimaryNextAction(ready),
          doc: ready
        };
      }
    }
    return null;
  }

  function filterOutParentsWithActiveChild(docs) {
    const Store = global.BrainStore;
    if (!Store || !Array.isArray(docs)) return [];
    const listSet = new Set(docs.map((d) => d.id));
    return docs.filter((d) => {
      if (Array.isArray(d.subCardIds) && d.subCardIds.length > 0) {
        const activeKids = d.subCardIds
          .map((sid) => Store.findNodeAndParent(sid)?.node)
          .filter((n) => n && !n.completed);
        if (activeKids.length > 0 && activeKids.some((k) => listSet.has(k.id))) {
          return false;
        }
      }
      if (d.prevStepId) {
        const prev = Store.findNodeAndParent(d.prevStepId)?.node;
        if (prev && !prev.completed && listSet.has(prev.id)) {
          return false;
        }
      }
      return true;
    });
  }

  function getCoreDocs(allDocs, todayYmd = toLocalYmd()) {
    const Store = global.BrainStore;
    const raw = (allDocs || []).filter(
      (d) => d && Boolean(d.isTodayCore) && !d.completed && (Store?.isCardDateArrived ? Store.isCardDateArrived(d, todayYmd) : true)
    );
    return filterOutParentsWithActiveChild(raw).slice(0, 3);
  }

  function getTodayDocs(allDocs, todayYmd = toLocalYmd()) {
    syncRoutinesForToday(allDocs, todayYmd);
    const Store = global.BrainStore;
    const raw = (allDocs || []).filter((d) => {
      if (!d || d.completed || !isInboxAllowedDoc(d)) return false;
      // 루틴은 오늘 할일에 넣지 않고 별도 [루틴함]에서 관리
      if (isRoutineEnabled(d)) return false;
      // 오늘 할일은 할일(T) 카드만 표시 (메모·자료·소스·마일스톤 제외)
      const r = Store ? Store.getCardRole(d) : (d.cardRole || 'S');
      if (r !== 'T') return false;
      const s = d.startDate || '';
      const e = d.endDate || '';
      if (s && e) return todayYmd >= s && todayYmd <= e;
      return s === todayYmd || e === todayYmd;
    });
    return filterOutParentsWithActiveChild(raw);
  }

  function getTodayMemoDocs(allDocs, todayYmd = toLocalYmd()) {
    const Store = global.BrainStore;
    return (allDocs || [])
      .filter((d) => {
        if (!d || d.completed || !isInboxAllowedDoc(d)) return false;
        const r = Store ? Store.getCardRole(d) : (d.cardRole || 'S');
        if (r !== 'N') return false;
        const s = d.startDate || '';
        const e = d.endDate || '';
        if (s && e) return todayYmd >= s && todayYmd <= e;
        return s === todayYmd || e === todayYmd;
      })
      .sort((a, b) => (Number(b.updatedAt || b.createdAt || 0) - Number(a.updatedAt || a.createdAt || 0)));
  }

  function isUnclassifiedQuickMemo(d, Store) {
    if (!d || d.completed || !isInboxAllowedDoc(d)) return false;
    if (isRoutineEnabled(d) || d.isTodayCore) return false;
    if (d.startDate || d.endDate) return false;
    const r = Store ? Store.getCardRole(d) : (d.cardRole || 'S');
    if (r === 'R' || r === 'M') return false;
    if (Store?.getRelationsForNode) {
      const rels = Store.getRelationsForNode(d.id);
      const hasPara = (rels.projects?.length || 0) > 0
        || (rels.areas?.length || 0) > 0
        || (rels.resources?.length || 0) > 0
        || (rels.archives?.length || 0) > 0;
      if (hasPara) return false;
    }
    const isQmTag = /#빠른메모\b/.test(String(d.tag || '')) || (Array.isArray(d.customTags) && d.customTags.includes('빠른메모'));
    return Boolean(d.isQuickMemo || r === 'N' || isQmTag);
  }

  function getInboxPeriodBuckets(allDocs, todayYmd = toLocalYmd()) {
    syncRoutinesForToday(allDocs, todayYmd);
    const Store = global.BrainStore;
    const [ty, tm, td] = todayYmd.split('-').map(Number);
    const tMs = Date.UTC(ty, tm - 1, td);
    const toUtcYmd = (ms) => {
      const d = new Date(ms);
      return `${d.getUTCFullYear()}-${String(d.getUTCMonth() + 1).padStart(2, '0')}-${String(d.getUTCDate()).padStart(2, '0')}`;
    };
    const tomorrowYmd = toUtcYmd(tMs + 86400000);
    const weekEndYmd = toUtcYmd(tMs + 7 * 86400000);

    const visibleDocs = Array.isArray(allDocs) ? allDocs : [];
    const openDocs = visibleDocs.filter((d) => d && !d.completed && isInboxAllowedDoc(d));

    // 전체 카드 (미완료·허용 문서 전체, 최근 수정/생성순)
    const allDocsList = [...openDocs].sort(
      (a, b) => (Number(b.updatedAt || b.createdAt || 0) - Number(a.updatedAt || a.createdAt || 0))
    );

    // 미분류함: 빠른메모로 입력되어 아무 속성(소속·기간 등)도 설정되지 않은 카드
    const unclassifiedDocs = openDocs
      .filter((d) => isUnclassifiedQuickMemo(d, Store))
      .sort((a, b) => (Number(b.createdAt || b.updatedAt || 0) - Number(a.createdAt || a.updatedAt || 0)));

    const overdueDocs = openDocs
      .filter((d) => {
        if (isRoutineEnabled(d)) return false;
        const r = Store ? Store.getCardRole(d) : (d.cardRole || 'T');
        if (r === 'R' || r === 'S' || r === 'N' || r === 'A' || r === 'L') return false;
        return Boolean(d.endDate && d.endDate < todayYmd);
      })
      .sort((a, b) => String(a.endDate || '').localeCompare(String(b.endDate || '')));

    const todayDocs = openDocs.filter((d) => {
      if (isRoutineEnabled(d)) return false;
      const r = Store ? Store.getCardRole(d) : (d.cardRole || 'S');
      if (r === 'N' || r === 'A' || r === 'L') return false;
      const s = d.startDate || '';
      const e = d.endDate || '';
      if (s && e) return todayYmd >= s && todayYmd <= e;
      return s === todayYmd || e === todayYmd;
    });

    const todayMemoDocs = getTodayMemoDocs(visibleDocs, todayYmd);

    const tomorrowDocs = openDocs.filter((d) => {
      if (isRoutineEnabled(d)) return false;
      const r = Store ? Store.getCardRole(d) : (d.cardRole || 'S');
      if (r === 'N' || r === 'A' || r === 'L') return false;
      const s = d.startDate || '';
      const e = d.endDate || '';
      if (s && e) return tomorrowYmd >= s && tomorrowYmd <= e;
      return s === tomorrowYmd || e === tomorrowYmd;
    });

    const weekDocs = openDocs.filter((d) => {
      if (isRoutineEnabled(d)) return false;
      const r = Store ? Store.getCardRole(d) : (d.cardRole || 'S');
      if (r === 'N' || r === 'A' || r === 'L') return false;
      const s = d.startDate || '';
      const e = d.endDate || '';
      if (s && e) return s <= weekEndYmd && e >= todayYmd;
      const single = e || s;
      return Boolean(single && single >= todayYmd && single <= weekEndYmd);
    });

    // 지정/미지정 여부와 관계없이 오늘 새로 추가된 모든 메모·문서 (구글드라이브 오늘 추가/수정된 .md 포함)
    const parseIsoMs = (iso) => {
      if (!iso) return 0;
      const ms = Date.parse(iso);
      return Number.isFinite(ms) ? ms : 0;
    };
    const isDriveMdAddedOrModifiedToday = (d) => {
      if (!d) return false;
      const isMd = /\.md$/i.test(String(d.name || ''));
      if (!isMd) return false;
      const cMs = parseIsoMs(d.driveCreatedTime);
      const mMs = parseIsoMs(d.driveModifiedTime || d.driveFile?.uploadedAt);
      if (cMs && toLocalYmd(cMs) === todayYmd) return true;
      if (mMs && toLocalYmd(mMs) === todayYmd) return true;
      return false;
    };
    const getTodayAddedSortTs = (d) => Math.max(
      Number(d.createdAt || 0),
      parseIsoMs(d.driveModifiedTime || d.driveFile?.uploadedAt),
      parseIsoMs(d.driveCreatedTime),
      Number(d.updatedAt || 0)
    );
    const todayAddedDocs = visibleDocs
      .filter((d) => {
        if (!d || !isInboxAllowedDoc(d)) return false;
        if (isDriveMdAddedOrModifiedToday(d)) return true;
        if (d.createdAt) return toLocalYmd(d.createdAt) === todayYmd;
        return d.dailyDate === todayYmd;
      })
      .sort((a, b) => getTodayAddedSortTs(b) - getTodayAddedSortTs(a));

    // 계획미지정:
    // 1) 진행 중 프로젝트 내 할일(T/M): 다음행동 또는 기간 미지정
    // 2) 진행 중 프로젝트 또는 자료(Resource)에 속한 자료(R/S) 중 미완료: 추가 보완할 점(다음행동) 미지정
    const activeProjIdSet = new Set((Store?.getParaEntities?.('project', { onlyActive: true }) || []).map((p) => p.id));
    const activeResIdSet = new Set((Store?.getParaEntities?.('resource', { onlyActive: true }) || []).map((r) => r.id));
    const missingPlanDocs = openDocs
      .filter((d) => {
        if (!Store) return false;
        const r = Store.getCardRole(d);
        if (r === 'N') return false;
        const rels = Store.getRelationsForNode(d.id);
        const inActiveProj = (rels.projects || []).some((x) => x.node && activeProjIdSet.has(x.node.id));
        const inActiveRes = (rels.resources || []).some((x) => x.node && activeResIdSet.has(x.node.id));
        const hasNa = hasOpenNextAction(d);
        if (r === 'R' || r === 'S') {
          if (!inActiveProj && !inActiveRes) return false;
          return !hasNa;
        }
        if (!inActiveProj) return false;
        const hasPeriod = isRoutineEnabled(d) || Boolean((d.startDate && String(d.startDate).trim()) || (d.endDate && String(d.endDate).trim()));
        return !hasNa || !hasPeriod;
      })
      .sort((a, b) => (Number(b.updatedAt || b.createdAt || 0) - Number(a.updatedAt || a.createdAt || 0)));

    // 기간미지정 할일/마일스톤 (루틴 제외, startDate/endDate 모두 없음)
    const noDateDocs = openDocs
      .filter((d) => {
        if (isRoutineEnabled(d)) return false;
        const r = Store ? Store.getCardRole(d) : (d.cardRole || 'S');
        if (r !== 'T' && r !== 'M') return false;
        const hasPeriod = Boolean((d.startDate && String(d.startDate).trim()) || (d.endDate && String(d.endDate).trim()));
        return !hasPeriod;
      })
      .sort((a, b) => (Number(b.updatedAt || b.createdAt || 0) - Number(a.updatedAt || a.createdAt || 0)));

    // 기간미지정 / 기간지남 통합 버킷 (기간지남 우선, 중복 제거)
    const seenNoDateOverdue = new Set();
    const noDateOrOverdueDocs = [];
    [...overdueDocs, ...noDateDocs].forEach((d) => {
      if (!d || seenNoDateOverdue.has(d.id)) return;
      seenNoDateOverdue.add(d.id);
      noDateOrOverdueDocs.push(d);
    });

    // 오늘 완료한 일 (completedAt이 오늘이거나, 오늘 핵심/마감일 중 완료된 문서)
    const todayDoneDocs = visibleDocs
      .filter((d) => {
        if (!d || !d.completed) return false;
        const ts = Number(d.completedAt || 0);
        if (ts > 0 && toLocalYmd(ts) === todayYmd) return true;
        return d.coreAssignedDate === todayYmd || d.endDate === todayYmd;
      })
      .sort((a, b) => Number(b.completedAt || b.updatedAt || 0) - Number(a.completedAt || a.updatedAt || 0));

    return {
      todayYmd,
      tomorrowYmd,
      weekEndYmd,
      allDocsList,
      unclassifiedDocs,
      overdueDocs,
      noDateDocs,
      noDateOrOverdueDocs,
      todayDocs,
      todayMemoDocs,
      todayDoneDocs,
      tomorrowDocs,
      weekDocs,
      todayAddedDocs,
      missingPlanDocs
    };
  }

  function buildOrderedProjects(projects) {
    const list = Array.isArray(projects) ? projects : [];
    const map = new Map(list.map((p) => [p.id, p]));
    const childrenMap = new Map();
    list.forEach((p) => {
      const pid = (p.parentProjectId && map.has(p.parentProjectId)) ? p.parentProjectId : '__ROOT__';
      if (!childrenMap.has(pid)) childrenMap.set(pid, []);
      childrenMap.get(pid).push(p);
    });
    childrenMap.forEach((arr) => {
      arr.sort((a, b) => (Number(a.ganttOrder || 0) - Number(b.ganttOrder || 0)) || String(a.name || '').localeCompare(String(b.name || ''), 'ko'));
    });
    const out = [];
    const visited = new Set();
    const walk = (pid, level) => {
      (childrenMap.get(pid) || []).forEach((p) => {
        if (visited.has(p.id)) return;
        visited.add(p.id);
        const kids = childrenMap.get(p.id) || [];
        out.push({ proj: p, level, depth: level - 1, childCount: kids.length });
        walk(p.id, level + 1);
      });
    };
    walk('__ROOT__', 1);
    return { out, map, childrenMap };
  }

  const DEFAULT_L1_PALETTE = [
    '#4f46e5', // Indigo
    '#0284c7', // Sky Blue
    '#059669', // Emerald
    '#d97706', // Amber
    '#e11d48', // Rose
    '#7c3aed', // Violet
    '#0891b2', // Cyan
    '#ea580c', // Orange
    '#0d9488', // Teal
    '#db2777'  // Pink
  ];

  function hashString(str) {
    let h = 0;
    const s = String(str || '');
    for (let i = 0; i < s.length; i++) {
      h = ((h << 5) - h + s.charCodeAt(i)) | 0;
    }
    return Math.abs(h);
  }

  function getL1ProjectForProject(projOrId, projMap) {
    if (!projOrId) return null;
    const map = projMap instanceof Map ? projMap : new Map();
    let cur = typeof projOrId === 'string' ? map.get(projOrId) : projOrId;
    if (!cur) return null;
    const seen = new Set();
    while (cur && cur.parentProjectId && !seen.has(cur.id)) {
      seen.add(cur.id);
      const parent = map.get(cur.parentProjectId);
      if (!parent) break;
      cur = parent;
    }
    return cur;
  }

  function getL1ProjectColor(l1Proj, l1Index = -1) {
    if (!l1Proj) return '';
    const custom = String(l1Proj.color || '').trim();
    if (/^#[0-9a-f]{3,8}$/i.test(custom)) return custom;
    const idx = l1Index >= 0 ? l1Index : hashString(l1Proj.id || l1Proj.name);
    return DEFAULT_L1_PALETTE[idx % DEFAULT_L1_PALETTE.length];
  }

  // 오늘 할일을 같은 L1 프로젝트끼리 연속 배치되도록 정렬하고, 각 카드의 L1 컬러 메타 반환
  function sortTodayDocsByL1(docs = [], activeProjects = []) {
    const Store = global.BrainStore;
    const list = Array.isArray(docs) ? docs.filter(Boolean) : [];
    const projs = Array.isArray(activeProjects)
      ? activeProjects
      : (Store?.getParaEntities ? Store.getParaEntities('project', { onlyActive: true }) : []);
    const { out, map, childrenMap } = buildOrderedProjects(projs);
    const roots = childrenMap.get('__ROOT__') || [];
    const l1OrderMap = new Map();
    const l1ColorMap = new Map();
    roots.forEach((r, idx) => {
      l1OrderMap.set(r.id, idx);
      l1ColorMap.set(r.id, getL1ProjectColor(r, idx));
    });
    const projOrderMap = new Map();
    out.forEach(({ proj }, idx) => projOrderMap.set(proj.id, idx));

    const l1MetaByDocId = new Map();
    const decorated = list.map((doc, origIdx) => {
      let bestProj = null;
      let bestProjOrder = Number.MAX_SAFE_INTEGER;
      let bestL1 = null;
      let bestL1Order = Number.MAX_SAFE_INTEGER;
      if (Store?.getRelationsForNode && doc.id) {
        const rels = Store.getRelationsForNode(doc.id);
        const linkedProjs = (rels.projects || []).map((x) => x?.node).filter((p) => p && p.type === 'para-entity');
        for (const p of linkedProjs) {
          const pInMap = map.get(p.id) || p;
          const l1 = getL1ProjectForProject(pInMap, map) || pInMap;
          const l1Ord = l1OrderMap.has(l1.id) ? l1OrderMap.get(l1.id) : (roots.length + 1000);
          const pOrd = projOrderMap.has(pInMap.id) ? projOrderMap.get(pInMap.id) : Number.MAX_SAFE_INTEGER;
          if (l1Ord < bestL1Order || (l1Ord === bestL1Order && pOrd < bestProjOrder)) {
            bestL1Order = l1Ord;
            bestProjOrder = pOrd;
            bestProj = pInMap;
            bestL1 = l1;
          }
        }
      }
      const l1Color = bestL1 ? (l1ColorMap.get(bestL1.id) || getL1ProjectColor(bestL1)) : '';
      if (bestL1) {
        l1MetaByDocId.set(doc.id, {
          l1Id: bestL1.id,
          l1Name: bestL1.name,
          l1Color,
          projId: bestProj?.id || bestL1.id,
          projName: bestProj?.name || bestL1.name
        });
      }
      const timeStr = String(doc.coreTime || doc.startTime || '').trim();
      return { doc, origIdx, bestL1Order, bestProjOrder, timeStr };
    });

    decorated.sort((a, b) => {
      if (a.bestL1Order !== b.bestL1Order) return a.bestL1Order - b.bestL1Order;
      if (a.bestProjOrder !== b.bestProjOrder) return a.bestProjOrder - b.bestProjOrder;
      // 같은 프로젝트 안에서는 시간 지정 일정 우선 -> 핵심(★) 우선 -> 원래 순서
      if (a.timeStr && b.timeStr && a.timeStr !== b.timeStr) return a.timeStr.localeCompare(b.timeStr);
      if (a.timeStr && !b.timeStr) return -1;
      if (!a.timeStr && b.timeStr) return 1;
      if (Boolean(a.doc.isTodayCore) !== Boolean(b.doc.isTodayCore)) return a.doc.isTodayCore ? -1 : 1;
      return a.origIdx - b.origIdx;
    });

    return {
      sortedDocs: decorated.map((x) => x.doc),
      l1MetaByDocId,
      l1ColorMap
    };
  }

  // 오늘 할일을 L1 -> L2 -> L3 프로젝트 계층 트리로 묶어 반환 (할일이 있는 프로젝트 분기만 포함)
  function buildTodayTasksProjectTree(docs = [], activeProjects = []) {
    const Store = global.BrainStore;
    const list = Array.isArray(docs) ? docs.filter(Boolean) : [];
    const projs = Array.isArray(activeProjects)
      ? activeProjects
      : (Store?.getParaEntities ? Store.getParaEntities('project', { onlyActive: true }) : []);
    const { out, map, childrenMap } = buildOrderedProjects(projs);
    const rootProjs = childrenMap.get('__ROOT__') || [];
    const l1ColorMap = new Map();
    const levelMap = new Map();
    rootProjs.forEach((r, idx) => l1ColorMap.set(r.id, getL1ProjectColor(r, idx)));
    out.forEach(({ proj, level }) => levelMap.set(proj.id, level));

    const directDocsByProjId = new Map();
    const unassignedDocs = [];
    const l1MetaByDocId = new Map();

    const sortDirect = (arr) => arr.sort((a, b) => {
      const ta = String(a.coreTime || a.startTime || '').trim();
      const tb = String(b.coreTime || b.startTime || '').trim();
      if (ta && tb && ta !== tb) return ta.localeCompare(tb);
      if (ta && !tb) return -1;
      if (!ta && tb) return 1;
      if (Boolean(a.isTodayCore) !== Boolean(b.isTodayCore)) return a.isTodayCore ? -1 : 1;
      return String(a.name || '').localeCompare(String(b.name || ''), 'ko');
    });

    list.forEach((doc) => {
      let chosenProj = null;
      if (Store?.getRelationsForNode && doc.id) {
        const rels = Store.getRelationsForNode(doc.id);
        const linked = (rels.projects || [])
          .map((x) => x?.node)
          .filter((p) => p && p.type === 'para-entity' && map.has(p.id));
        if (linked.length > 0) {
          // 가장 구체적인(깊은 레벨 L3 > L2 > L1) 연결 프로젝트 우선 배치
          linked.sort((a, b) => (levelMap.get(b.id) || 1) - (levelMap.get(a.id) || 1));
          chosenProj = map.get(linked[0].id);
        }
      }
      if (!chosenProj) {
        unassignedDocs.push(doc);
        return;
      }
      const l1 = getL1ProjectForProject(chosenProj, map) || chosenProj;
      const l1Color = l1ColorMap.get(l1.id) || getL1ProjectColor(l1);
      l1MetaByDocId.set(doc.id, {
        l1Id: l1.id,
        l1Name: l1.name,
        l1Color,
        projId: chosenProj.id,
        projName: chosenProj.name
      });
      if (!directDocsByProjId.has(chosenProj.id)) directDocsByProjId.set(chosenProj.id, []);
      directDocsByProjId.get(chosenProj.id).push(doc);
    });

    const hexToHsl = (hex) => {
      const m = String(hex || '#4f46e5').replace('#', '').match(/^([0-9a-f]{6})$/i);
      if (!m) return { h: 243, s: 75, l: 59 };
      const r = parseInt(m[1].slice(0, 2), 16) / 255;
      const g = parseInt(m[1].slice(2, 4), 16) / 255;
      const b = parseInt(m[1].slice(4, 6), 16) / 255;
      const max = Math.max(r, g, b), min = Math.min(r, g, b);
      let h = 0, s = 0;
      const l = (max + min) / 2;
      if (max !== min) {
        const d = max - min;
        s = l > 0.5 ? d / (2 - max - min) : d / (max + min);
        if (max === r) h = ((g - b) / d + (g < b ? 6 : 0)) / 6;
        else if (max === g) h = ((b - r) / d + 2) / 6;
        else h = ((r - g) / d + 4) / 6;
      }
      return { h: Math.round(h * 360), s: Math.round(s * 100), l: Math.round(l * 100) };
    };

    const getHierarchyBranchColor = (l1Hex, l2Index = 0) => {
      if (l2Index < 0) return l1Hex;
      const { h, s, l } = hexToHsl(l1Hex);
      const hueOffsets = [0, 14, -14, 24, -24, 8, -8];
      const lightOffsets = [0, 9, -8, 14, -12, 5, -5];
      const nh = (h + hueOffsets[l2Index % hueOffsets.length] + 360) % 360;
      const ns = Math.max(38, Math.min(88, s));
      const nl = Math.max(32, Math.min(68, l + lightOffsets[l2Index % lightOffsets.length]));
      return `hsl(${nh}, ${ns}%, ${nl}%)`;
    };

    const buildNode = (proj, level, l1Root, l1Color) => {
      const kids = (childrenMap.get(proj.id) || [])
        .map((k) => buildNode(k, level + 1, l1Root, l1Color))
        .filter(Boolean);
      const directDocs = sortDirect([...(directDocsByProjId.get(proj.id) || [])]);
      const totalCount = directDocs.length + kids.reduce((sum, c) => sum + c.totalCount, 0);
      if (totalCount === 0) return null;
      // 불필요한 중간 단일 레벨 자동 생략 (예: L1 아래 다른 L2 없이 단일 L2 → L3만 있는 경우 L2 생략)
      if (level > 1 && directDocs.length === 0 && kids.length === 1) {
        return kids[0];
      }
      return {
        id: proj.id,
        proj,
        level,
        l1Id: l1Root.id,
        l1Name: l1Root.name,
        l1Color,
        directDocs,
        children: kids,
        totalCount
      };
    };

    const roots = rootProjs
      .map((r, idx) => buildNode(r, 1, r, l1ColorMap.get(r.id) || getL1ProjectColor(r, idx)))
      .filter(Boolean);

    sortDirect(unassignedDocs);
    // L1이 단 1개뿐이고 미지정 할일도 없다면 최상위 L1 래퍼도 표시할 필요 없음
    const skipSingleRootWrapper = roots.length === 1 && unassignedDocs.length === 0;
    return { roots, unassignedDocs, l1MetaByDocId, skipSingleRootWrapper };
  }

  function getHierarchyBranchColorPublic(l1Hex, l2Index = 0) {
    if (l2Index < 0) return l1Hex;
    const m = String(l1Hex || '#4f46e5').replace('#', '').match(/^([0-9a-f]{6})$/i);
    let h = 243, s = 75, l = 59;
    if (m) {
      const r = parseInt(m[1].slice(0, 2), 16) / 255;
      const g = parseInt(m[1].slice(2, 4), 16) / 255;
      const b = parseInt(m[1].slice(4, 6), 16) / 255;
      const max = Math.max(r, g, b), min = Math.min(r, g, b);
      l = (max + min) / 2;
      if (max !== min) {
        const d = max - min;
        s = l > 0.5 ? d / (2 - max - min) : d / (max + min);
        if (max === r) h = ((g - b) / d + (g < b ? 6 : 0)) / 6;
        else if (max === g) h = ((b - r) / d + 2) / 6;
        else h = ((r - g) / d + 4) / 6;
      }
      h = Math.round(h * 360); s = Math.round(s * 100); l = Math.round(l * 100);
    }
    const hueOffsets = [0, 14, -14, 24, -24, 8, -8];
    const lightOffsets = [0, 9, -8, 14, -12, 5, -5];
    const nh = (h + hueOffsets[l2Index % hueOffsets.length] + 360) % 360;
    const ns = Math.max(40, Math.min(88, s));
    const nl = Math.max(32, Math.min(66, l + lightOffsets[l2Index % lightOffsets.length]));
    return `hsl(${nh}, ${ns}%, ${nl}%)`;
  }

  function getRoutineKindMeta(doc) {
    const k = String(doc?.routine?.kind || 'quota').trim();
    if (k === 'punctual') {
      return { kind: 'punctual', icon: '⏰', short: '약속류 · 시간엄수', label: '약속류 (시간 엄수 중요)', color: '#e11d48', bg: 'rgba(225, 29, 72, 0.12)' };
    }
    return { kind: 'quota', icon: '🏋️', short: '운동/공부류 · 할당량', label: '운동/공부류 (할당량 충족 중요)', color: '#059669', bg: 'rgba(16, 185, 129, 0.12)' };
  }

  global.BrainViewEngine = {
    INDEX_DOC_NAME,
    WEEKDAY_LABELS,
    WEEKDAY_ORDER,
    DEFAULT_L1_PALETTE,
    toLocalYmd,
    getWeekdayFromYmd,
    normalizeRoutineDays,
    isRoutineEnabled,
    isRoutineActiveOnYmd,
    formatRoutineBadge,
    getRoutineKindMeta,
    getCurrentWeekDays,
    isRoutineCheckedOnDate,
    isRoutineFailedOnDate,
    getRoutinePunctualDelta,
    setRoutineCompletedTime,
    toggleRoutineCheckedOnDate,
    getRoutineWeekProgress,
    getRoutineDocs,
    reorderRoutineDocs,
    syncRoutinesForToday,
    isInboxAllowedDoc,
    getPrimaryNextAction,
    hasOpenNextAction,
    getNextStepInfo,
    filterOutParentsWithActiveChild,
    getCoreDocs,
    getTodayDocs,
    getTodayMemoDocs,
    isUnclassifiedQuickMemo,
    getInboxPeriodBuckets,
    buildOrderedProjects,
    getL1ProjectForProject,
    getL1ProjectColor,
    getHierarchyBranchColor: getHierarchyBranchColorPublic,
    sortTodayDocsByL1,
    buildTodayTasksProjectTree
  };
})(window);
