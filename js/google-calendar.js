(function (global) {
  'use strict';

  function esc(s) {
    return String(s ?? '')
      .replace(/&/g, '&amp;')
      .replace(/</g, '&lt;')
      .replace(/>/g, '&gt;')
      .replace(/"/g, '&quot;');
  }

  const GCAL_COLORS = [
    '#1a73e8', // Google Blue (Peacock/Blueberry)
    '#0b8043', // Basil Green
    '#8e24aa', // Grape Purple
    '#e67c73', // Flamingo
    '#f4511e', // Tangerine
    '#039be5', // Peacock
    '#3f51b5', // Blueberry
    '#d50000'  // Tomato Red
  ];

  const DAY_KO = ['일', '월', '화', '수', '목', '금', '토'];

  function ymdFromDate(d) {
    return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`;
  }

  function parseYmd(ymd) {
    const m = String(ymd || '').match(/^(\d{4})-(\d{2})-(\d{2})$/);
    if (!m) return new Date();
    return new Date(Number(m[1]), Number(m[2]) - 1, Number(m[3]));
  }

  function addDays(dateObj, delta) {
    const d = new Date(dateObj.getFullYear(), dateObj.getMonth(), dateObj.getDate());
    d.setDate(d.getDate() + delta);
    return d;
  }

  function parseHHMMToMinutes(str) {
    const m = String(str || '').trim().match(/^(\d{1,2}):(\d{2})$/);
    if (!m) return null;
    const h = Math.max(0, Math.min(23, Number(m[1])));
    const min = Math.max(0, Math.min(59, Number(m[2])));
    return h * 60 + min;
  }

  function formatHourLabel(hour) {
    if (hour === 0) return '';
    if (hour < 12) return `오전 ${hour}시`;
    if (hour === 12) return '오후 12시';
    return `오후 ${hour - 12}시`;
  }

  const SB_GCAL_MARKER = '[Second Brain OS 동기화 일정]';
  const GCAL_PRIMARY_EVENTS_URL = 'https://www.googleapis.com/calendar/v3/calendars/primary/events';

  function isGcalImportedDocShared(doc) {
    if (!doc || doc.type !== 'doc') return false;
    if (doc.sourceGoogleCalendar) return true;
    const tagStr = String(doc.tag || '');
    if (/#구글캘린더(?:\s|$)|#GoogleCalendar(?:\s|$)/i.test(tagStr)) return true;
    if (Array.isArray(doc.customTags)) {
      return doc.customTags.some((t) => {
        const clean = String(t || '').trim().replace(/^#+/, '').toLowerCase();
        return clean === '구글캘린더' || clean === 'googlecalendar';
      });
    }
    return false;
  }

  // 옵션 C: 완료 시 [Second Brain OS 동기화 일정] 마커가 있는 SB 생성 Google Calendar 이벤트만 안전하게 자동 삭제
  async function deleteSbCalendarEventNow(doc) {
    const Store = global.BrainStore;
    if (!doc || !doc.completed || !doc.googleEventId) return { ok: false, skipped: 'no_event' };
    if (isGcalImportedDocShared(doc)) return { ok: false, skipped: 'external_event' };
    if (doc.googleCalendarId && doc.googleCalendarId !== 'primary') return { ok: false, skipped: 'secondary_calendar' };
    const token = global.BrainAuth?.getDriveAccessToken?.() || '';
    if (!token) return { ok: false, skipped: 'no_token' };
    if (global.AIGuard && !global.AIGuard.canEgress('calendar')) return { ok: false, skipped: 'egress_blocked' };

    const evId = String(doc.googleEventId).trim();
    if (!evId) return { ok: false, skipped: 'no_event' };

    // 항상 완료 tombstone을 기록하여 이후 동기화에서 재수입되지 않도록 보호
    Store?.recordExternalCompletedTombstone?.('gcal', `primary::${evId}`, { silent: true });
    Store?.recordExternalCompletedTombstone?.('gcal', evId, { silent: true });

    const evUrl = `${GCAL_PRIMARY_EVENTS_URL}/${encodeURIComponent(evId)}`;
    const authHeaders = { Authorization: `Bearer ${token}` };
    try {
      const getRes = await fetch(evUrl, { method: 'GET', headers: authHeaders });
      if (getRes.status === 404 || getRes.status === 410) {
        doc.googleEventId = '';
        doc.googleEventLink = '';
        doc.googleSyncedAt = 0;
        Store?.persistFS?.({ silent: true });
        return { ok: true, alreadyDeleted: true };
      }
      if (!getRes.ok) return { ok: false, status: getRes.status };
      const remEv = await getRes.json().catch(() => null);
      // 마커가 없는 사용자 직접 생성 일정은 절대 삭제하지 않음 (tombstone으로만 재수입 차단)
      if (!remEv || !String(remEv.description || '').includes(SB_GCAL_MARKER)) {
        return { ok: false, skipped: 'not_sb_created' };
      }
      const delRes = await fetch(evUrl, { method: 'DELETE', headers: authHeaders });
      if (delRes.ok || delRes.status === 204 || delRes.status === 404 || delRes.status === 410) {
        doc.googleEventId = '';
        doc.googleEventLink = '';
        doc.googleSyncedAt = 0;
        Store?.persistFS?.({ silent: true });
        return { ok: true, deleted: true };
      }
      return { ok: false, status: delRes.status };
    } catch (err) {
      console.warn('[GCal completion DELETE deferred]', doc.name, err);
      return { ok: false, error: err };
    }
  }

  function createGoogleCalendar(hooks) {
    const Store = global.BrainStore;
    let viewMode = 'week'; // 'day' | 'week' | 'month'
    let cursorDate = new Date();
    let miniMonthDate = new Date(cursorDate.getFullYear(), cursorDate.getMonth(), 1);
    const hiddenLayers = new Set(); // layer keys hidden by user checkboxes
    let quickAddState = null; // { date, endDate, startTime, endTime }
    let dragDocId = null;
    const SIDEBAR_WIDTH_KEY = 'brainOS_gcal_sidebar_w_v1';
    const GCAL_L1_FILTER_KEY = 'brainOS_gcal_l1_filter_v1';
    let calL1FilterId = (() => {
      try { return String(localStorage.getItem(GCAL_L1_FILTER_KEY) || ''); } catch (_) { return ''; }
    })();
    function saveCalL1FilterId(val) {
      calL1FilterId = String(val || '');
      try { localStorage.setItem(GCAL_L1_FILTER_KEY, calL1FilterId); } catch (_) {}
    }
    function getL1ProjectFilterOptions() {
      const allProjs = Store.getParaEntities('project', { onlyActive: true }) || [];
      const ordered = global.BrainViewEngine?.buildOrderedProjects
        ? global.BrainViewEngine.buildOrderedProjects(allProjs)
        : { map: new Map(allProjs.map((p) => [p.id, p])), childrenMap: new Map([['__ROOT__', allProjs]]) };
      const roots = ordered.childrenMap.get('__ROOT__') || [];
      return {
        map: ordered.map,
        roots: roots.map((r, idx) => ({
          id: r.id,
          name: r.name,
          code: Store.getParaCode(r),
          color: global.BrainViewEngine?.getL1ProjectColor?.(r, idx) || getProjectColor(r.id)
        }))
      };
    }
    function renderCalL1FilterSelectHtml(selectId) {
      const { roots } = getL1ProjectFilterOptions();
      const activeObj = roots.find((r) => r.id === calL1FilterId);
      const borderStyle = activeObj
        ? ` style="border-color:${esc(activeObj.color)}; color:${esc(activeObj.color)}; font-weight:700;"`
        : (calL1FilterId === '__UNASSIGNED__' ? ' style="border-color:#64748b; font-weight:700;"' : '');
      return `
        <select id="${esc(selectId)}" class="gcal-l1-filter-sel"${borderStyle} title="1레벨(L1) 프로젝트 종류별 일정 필터">
          <option value=""${!calL1FilterId ? ' selected' : ''}>🔎 전체 (모든 L1)</option>
          ${roots.map((r) => `<option value="${esc(r.id)}"${calL1FilterId === r.id ? ' selected' : ''}>● ${esc(r.name)}</option>`).join('')}
          <option value="__UNASSIGNED__"${calL1FilterId === '__UNASSIGNED__' ? ' selected' : ''}>📌 미지정·생활일정</option>
        </select>
      `;
    }
    const GCAL_API_BASE = 'https://www.googleapis.com/calendar/v3/calendars/primary/events';
    let isGcalSyncing = false;
    let lastGcalSyncAt = 0;

    function getLocalTzOffsetStr() {
      const offMin = -new Date().getTimezoneOffset();
      const sign = offMin >= 0 ? '+' : '-';
      const abs = Math.abs(offMin);
      return `${sign}${String(Math.floor(abs / 60)).padStart(2, '0')}:${String(abs % 60).padStart(2, '0')}`;
    }

    async function gcalFetch(url, token, options = {}) {
      if (global.AIGuard && !global.AIGuard.canEgress('calendar')) {
        const err = new Error(global.AIGuard.getEgressBlockReason('calendar') || '로컬 전용 모드에서는 Google 캘린더 외부 전송이 차단됩니다.');
        err.status = 403;
        err.reason = 'EGRESS_BLOCKED';
        throw err;
      }
      const headers = {
        Authorization: `Bearer ${token}`,
        ...(options.headers || {})
      };
      const res = await fetch(url, { ...options, headers });
      if (!res.ok) {
        const data = await res.json().catch(() => ({}));
        const msg = data?.error?.message || `Google Calendar HTTP ${res.status}`;
        const reason = data?.error?.errors?.[0]?.reason || '';
        const err = new Error(msg);
        err.status = res.status;
        err.reason = reason;
        throw err;
      }
      return res.json();
    }

    async function ensureCalendarToken(forceConsent = false) {
      const Auth = global.BrainAuth;
      if (!Auth) throw new Error('Google 인증 모듈을 찾을 수 없습니다.');
      const existing = Auth.getDriveAccessToken();
      const targetVer = Number(Auth.CURRENT_OAUTH_SCOPE_VER || 2);
      const curVer = Number(Auth.getTokenScopeVersion?.() || 1);
      if (!forceConsent && existing && curVer >= targetVer) {
        return existing;
      }
      const fbCfg = Store?.state?.settings?.firebaseConfig;
      if (!fbCfg || !Auth.isConfigComplete(fbCfg)) {
        if (existing) return existing;
        throw new Error('Firebase 설정이 완료되지 않았습니다. 먼저 Google 로그인을 설정해 주세요.');
      }
      try {
        await Auth.signInWithGoogle(fbCfg, {
          requestDrive: true,
          requestCalendar: true,
          requestTasks: true,
          forceConsent: forceConsent || Boolean(existing && curVer < targetVer)
        });
      } catch (err) {
        // 팝업 차단 또는 창 닫기 시에도 기존 토큰이 있으면 기본 캘린더 동기화는 계속 진행
        if (!forceConsent && existing) {
          console.warn('[GCal scope upgrade skipped, using existing token]', err);
          return existing;
        }
        throw err;
      }
      const token = Auth.getDriveAccessToken();
      if (!token) {
        if (existing) return existing;
        throw new Error('Google Calendar 접근 토큰을 받지 못했습니다.');
      }
      return token;
    }

    function isGoogleCalendarImportedDoc(doc) {
      if (!doc || doc.type !== 'doc') return false;
      if (doc.sourceGoogleCalendar) return true;
      const tagStr = String(doc.tag || '');
      if (/#구글캘린더(?:\s|$)|#GoogleCalendar(?:\s|$)/i.test(tagStr)) return true;
      if (Array.isArray(doc.customTags)) {
        return doc.customTags.some((t) => {
          const clean = String(t || '').trim().replace(/^#+/, '').toLowerCase();
          return clean === '구글캘린더' || clean === 'googlecalendar';
        });
      }
      return false;
    }

    function removeDocFromFileSystem(docId) {
      const found = Store.findNodeAndParent(docId);
      if (!found || !found.parent || !Array.isArray(found.parent.children)) return false;
      const idx = found.parent.children.findIndex((c) => c && c.id === docId);
      if (idx < 0) return false;
      found.parent.children.splice(idx, 1);
      if (Array.isArray(Store.state.relations)) {
        Store.state.relations = Store.state.relations.filter((r) => r.sourceId !== docId && r.targetId !== docId);
      }
      return true;
    }

    const GCAL_DETAIL_VER = 2;
    const GCAL_DETAIL_START = '<!-- gcal-details:start -->';
    const GCAL_DETAIL_END = '<!-- gcal-details:end -->';

    function decodeHtmlEntities(str) {
      return String(str || '')
        .replace(/&nbsp;/gi, ' ')
        .replace(/&amp;/gi, '&')
        .replace(/&lt;/gi, '<')
        .replace(/&gt;/gi, '>')
        .replace(/&quot;/gi, '"')
        .replace(/&#39;|&apos;/gi, "'")
        .replace(/&#(\d+);/g, (_, n) => {
          const code = Number(n);
          return Number.isFinite(code) ? String.fromCharCode(code) : _;
        });
    }

    function gcalHtmlToMarkdown(raw) {
      const s = String(raw || '').trim();
      if (!s) return '';
      if (!/<[a-z][\s\S]*>/i.test(s)) {
        return decodeHtmlEntities(s).replace(/\r\n?/g, '\n').trim();
      }
      let out = s.replace(/\r\n?/g, '\n');
      // <a href="url">label</a> -> [label](url)
      out = out.replace(/<a\b[^>]*href=["']([^"']+)["'][^>]*>([\s\S]*?)<\/a>/gi, (_, href, label) => {
        const cleanHref = decodeHtmlEntities(href).trim();
        const cleanLabel = decodeHtmlEntities(String(label || '').replace(/<[^>]+>/g, '')).trim();
        if (!cleanHref) return cleanLabel;
        if (!cleanLabel || cleanLabel === cleanHref) return cleanHref;
        return `[${cleanLabel}](${cleanHref})`;
      });
      out = out.replace(/<(?:b|strong)\b[^>]*>([\s\S]*?)<\/(?:b|strong)>/gi, '**$1**');
      out = out.replace(/<(?:i|em)\b[^>]*>([\s\S]*?)<\/(?:i|em)>/gi, '*$1*');
      out = out.replace(/<br\s*\/?>/gi, '\n');
      out = out.replace(/<li\b[^>]*>/gi, '\n- ');
      out = out.replace(/<\/li>/gi, '');
      out = out.replace(/<\/(?:p|div|h[1-6]|tr|ul|ol|blockquote)>/gi, '\n\n');
      out = out.replace(/<(?:p|div|h[1-6]|tr|ul|ol|blockquote)\b[^>]*>/gi, '');
      out = out.replace(/<[^>]+>/g, '');
      out = decodeHtmlEntities(out);
      return out
        .replace(/[ \t]+\n/g, '\n')
        .replace(/\n{3,}/g, '\n\n')
        .trim();
    }

    function formatGcalDurationLabel(startIso, endIso) {
      const sMs = Date.parse(startIso || '');
      const eMs = Date.parse(endIso || '');
      if (!Number.isFinite(sMs) || !Number.isFinite(eMs) || eMs <= sMs) return '';
      const totalMin = Math.round((eMs - sMs) / 60000);
      if (totalMin <= 0) return '';
      const h = Math.floor(totalMin / 60);
      const m = totalMin % 60;
      if (h > 0 && m > 0) return `${h}시간 ${m}분`;
      if (h > 0) return `${h}시간`;
      return `${m}분`;
    }

    function formatGcalDayOfWeek(ymd) {
      if (!/^\d{4}-\d{2}-\d{2}$/.test(String(ymd || ''))) return '';
      const d = parseYmd(ymd);
      const days = ['일', '월', '화', '수', '목', '금', '토'];
      return days[d.getDay()] || '';
    }

    function formatGcalIsoDateTime(isoStr) {
      const ms = Date.parse(isoStr || '');
      if (!Number.isFinite(ms)) return '';
      const d = new Date(ms);
      const ymd = ymdFromDate(d);
      const hh = String(d.getHours()).padStart(2, '0');
      const mm = String(d.getMinutes()).padStart(2, '0');
      return `${ymd} ${hh}:${mm}`;
    }

    function buildGoogleCalendarDetailMarkdown(ev, meta) {
      const { startDate, endDate, startTime, endTime, remoteLoc, calendarName } = meta || {};
      const lines = [GCAL_DETAIL_START, '## 📅 Google Calendar 상세 내역', ''];

      if (calendarName) {
        lines.push(`- **캘린더**: ${calendarName}`);
      }

      // 1) 일시
      const sDow = formatGcalDayOfWeek(startDate);
      const eDow = formatGcalDayOfWeek(endDate);
      if (startTime) {
        const dur = formatGcalDurationLabel(ev.start?.dateTime, ev.end?.dateTime);
        const sameDay = !endDate || endDate === startDate;
        const whenStr = sameDay
          ? `${startDate} (${sDow}) ${startTime}${endTime ? ` ~ ${endTime}` : ''}${dur ? ` (${dur})` : ''}`
          : `${startDate} (${sDow}) ${startTime} ~ ${endDate} (${eDow}) ${endTime || ''}${dur ? ` (${dur})` : ''}`;
        const tzName = ev.start?.timeZone || '';
        lines.push(`- **일시**: ${whenStr}${tzName ? ` · \`${tzName}\`` : ''}`);
      } else {
        const sameDay = !endDate || endDate === startDate;
        const whenStr = sameDay
          ? `${startDate} (${sDow}) 종일`
          : `${startDate} (${sDow}) ~ ${endDate} (${eDow}) 종일`;
        lines.push(`- **일시**: ${whenStr}`);
      }

      // 2) 장소
      if (remoteLoc) {
        lines.push(`- **장소**: ${remoteLoc}`);
      }

      // 3) 화상회의 / 접속 링크
      const confLinks = [];
      const seenConfUri = new Set();
      const confName = String(ev.conferenceData?.conferenceSolution?.name || '').trim();
      const entryPoints = Array.isArray(ev.conferenceData?.entryPoints) ? ev.conferenceData.entryPoints : [];
      entryPoints.forEach((ep) => {
        if (!ep) return;
        const uri = String(ep.uri || '').trim();
        const typeLabelMap = { video: confName || '화상회의', phone: '전화', sip: 'SIP', more: '추가 정보' };
        const typeLbl = typeLabelMap[ep.entryPointType] || ep.entryPointType || '링크';
        const extras = [];
        if (ep.meetingCode) extras.push(`코드: \`${ep.meetingCode}\``);
        if (ep.pin) extras.push(`PIN: \`${ep.pin}\``);
        if (ep.passcode) extras.push(`암호: \`${ep.passcode}\``);
        if (uri && !seenConfUri.has(uri)) {
          seenConfUri.add(uri);
          const lbl = ep.label && ep.label !== uri ? `${typeLbl} (${ep.label})` : typeLbl;
          confLinks.push(`[${lbl}](${uri})${extras.length ? ` (${extras.join(', ')})` : ''}`);
        } else if (!uri && extras.length) {
          confLinks.push(`${typeLbl}: ${extras.join(', ')}`);
        }
      });
      if (ev.hangoutLink && !seenConfUri.has(ev.hangoutLink)) {
        seenConfUri.add(ev.hangoutLink);
        confLinks.push(`[Google Meet 참여](${ev.hangoutLink})`);
      }
      if (confLinks.length > 0) {
        lines.push(`- **화상회의**: ${confLinks.join(' · ')}`);
      }

      // 4) 주최자 / 작성자
      const fmtPerson = (p) => {
        if (!p) return '';
        const name = String(p.displayName || '').trim();
        const email = String(p.email || '').trim();
        if (name && email && name !== email) return `${name} (\`${email}\`)`;
        return name || (email ? `\`${email}\`` : '');
      };
      const orgStr = fmtPerson(ev.organizer);
      const creatorStr = fmtPerson(ev.creator);
      if (orgStr) lines.push(`- **주최자**: ${orgStr}`);
      if (creatorStr && creatorStr !== orgStr) lines.push(`- **작성자**: ${creatorStr}`);

      // 5) 상태 / 공개 / 유형 / 반복
      const statusMap = { confirmed: '확정', tentative: '미정', cancelled: '취소됨' };
      const visMap = { default: '', public: '공개', private: '비공개', confidential: '비공개' };
      const transpMap = { opaque: '바쁨', transparent: '한가함' };
      const evTypeMap = { outOfOffice: '부재중', focusTime: '집중 시간', workingLocation: '근무 위치', fromGmail: 'Gmail 자동 등록' };
      const metaChips = [];
      if (ev.status && statusMap[ev.status]) metaChips.push(statusMap[ev.status]);
      if (ev.transparency && transpMap[ev.transparency]) metaChips.push(transpMap[ev.transparency]);
      if (ev.visibility && visMap[ev.visibility]) metaChips.push(visMap[ev.visibility]);
      if (ev.eventType && evTypeMap[ev.eventType]) metaChips.push(evTypeMap[ev.eventType]);
      if (ev.recurringEventId || (Array.isArray(ev.recurrence) && ev.recurrence.length > 0)) metaChips.push('반복 일정');
      if (metaChips.length > 0) {
        lines.push(`- **상태**: ${metaChips.join(' · ')}`);
      }

      // 6) 알림
      if (ev.reminders) {
        if (ev.reminders.useDefault) {
          lines.push('- **알림**: 기본 알림 사용');
        } else if (Array.isArray(ev.reminders.overrides) && ev.reminders.overrides.length > 0) {
          const remStr = ev.reminders.overrides
            .map((r) => {
              const method = r.method === 'email' ? '이메일' : '팝업';
              const mins = Number(r.minutes || 0);
              const tLbl = mins >= 1440 && mins % 1440 === 0
                ? `${mins / 1440}일 전`
                : (mins >= 60 && mins % 60 === 0 ? `${mins / 60}시간 전` : `${mins}분 전`);
              return `${method} ${tLbl}`;
            })
            .join(', ');
          lines.push(`- **알림**: ${remStr}`);
        }
      }

      // 7) 원본 링크 & 갱신 시각
      if (ev.htmlLink) {
        lines.push(`- **원본 일정**: [Google Calendar에서 보기](${ev.htmlLink})`);
      }
      const updatedFmt = formatGcalIsoDateTime(ev.updated);
      if (updatedFmt) {
        lines.push(`- **캘린더 수정시각**: ${updatedFmt}`);
      }

      // 8) 참석자
      const attendees = Array.isArray(ev.attendees) ? ev.attendees : [];
      if (attendees.length > 0) {
        const rsvpIcon = { accepted: '✅', declined: '❌', tentative: '❓', needsAction: '⏳' };
        const rsvpText = { accepted: '수락', declined: '거절', tentative: '미정', needsAction: '미응답' };
        lines.push('', `### 👥 참석자 (${attendees.length}명)`);
        attendees.forEach((a) => {
          if (!a) return;
          const ico = rsvpIcon[a.responseStatus] || '•';
          const stLbl = rsvpText[a.responseStatus] || '';
          const who = fmtPerson(a) || '(알 수 없음)';
          const roles = [];
          if (a.organizer) roles.push('주최자');
          if (a.optional) roles.push('선택');
          if (a.resource) roles.push('회의실/리소스');
          if (stLbl) roles.push(stLbl);
          const roleSuffix = roles.length ? ` *(${roles.join(' · ')})*` : '';
          const commentSuffix = a.comment ? ` — "${String(a.comment).trim()}"` : '';
          lines.push(`- ${ico} ${who}${roleSuffix}${commentSuffix}`);
        });
      }

      // 9) 상세 설명 (HTML -> Markdown 변환)
      const cleanDesc = gcalHtmlToMarkdown(ev.description);
      if (cleanDesc) {
        lines.push('', '### 📝 상세 설명', '', cleanDesc);
      }

      // 10) 첨부파일
      const attachments = Array.isArray(ev.attachments) ? ev.attachments : [];
      if (attachments.length > 0) {
        lines.push('', `### 📎 첨부파일 (${attachments.length}개)`);
        attachments.forEach((att) => {
          if (!att) return;
          const attTitle = String(att.title || att.fileUrl || '첨부파일').trim();
          const attUrl = String(att.fileUrl || '').trim();
          lines.push(attUrl ? `- [${attTitle}](${attUrl})` : `- ${attTitle}`);
        });
      }

      lines.push('', GCAL_DETAIL_END);
      return lines.join('\n');
    }

    function mergeGoogleCalendarSummary(existingSummary, title, detailBlock, legacyDesc, legacyLoc) {
      const cur = String(existingSummary || '').trim();
      const sIdx = cur.indexOf(GCAL_DETAIL_START);
      const eIdx = cur.indexOf(GCAL_DETAIL_END);
      if (sIdx >= 0 && eIdx > sIdx) {
        const before = cur.slice(0, sIdx).trimEnd();
        const after = cur.slice(eIdx + GCAL_DETAIL_END.length).trim();
        const head = before || `# ${title}`;
        return `${head}\n\n${detailBlock}${after ? `\n\n${after}` : ''}\n`;
      }
      // 이전 단순 포맷(`# title\n\n(description)\n\n- 장소: ...`)과 동일하면 깔끔히 업그레이드
      const legacyPlain = `# ${title}\n\n${legacyDesc ? `${legacyDesc}\n\n` : ''}${legacyLoc ? `- 장소: ${legacyLoc}\n` : ''}`.trim();
      if (!cur || cur === `# ${title}` || cur === legacyPlain) {
        return `# ${title}\n\n${detailBlock}\n`;
      }
      // 사용자가 기존 본문에 직접 메모를 작성해둔 경우, 사용자 메모를 보존하고 아래에 상세 내역 병합
      return `${cur}\n\n${detailBlock}\n`;
    }

    const GCAL_CALENDAR_LIST_URL = 'https://www.googleapis.com/calendar/v3/users/me/calendarList';

    function gcalEventsUrl(calendarId) {
      const cid = String(calendarId || 'primary').trim() || 'primary';
      return `https://www.googleapis.com/calendar/v3/calendars/${encodeURIComponent(cid)}/events`;
    }

    async function fetchAllGoogleCalendars(token, { interactive = false } = {}) {
      const cals = [];
      let pageToken = '';
      let pageCount = 0;
      try {
        do {
          pageCount++;
          const url = `${GCAL_CALENDAR_LIST_URL}?showHidden=false&maxResults=250${pageToken ? `&pageToken=${encodeURIComponent(pageToken)}` : ''}`;
          const data = await gcalFetch(url, token, { method: 'GET' });
          const items = Array.isArray(data.items) ? data.items : [];
          items.forEach((c) => {
            if (!c || !c.id || c.deleted || c.hidden) return;
            // 기본 캘린더는 항상 포함, 보조/공유/구독 캘린더는 Google Calendar에서 체크(selected !== false)된 항목 포함
            if (c.primary || c.selected !== false) {
              cals.push({
                id: c.primary ? 'primary' : c.id,
                rawId: c.id,
                name: String(c.summaryOverride || c.summary || (c.primary ? '기본 캘린더' : c.id)).trim(),
                primary: Boolean(c.primary),
                accessRole: String(c.accessRole || '')
              });
            }
          });
          pageToken = data.nextPageToken || '';
        } while (pageToken && pageCount < 5);
      } catch (err) {
        console.warn('[GCal calendarList fallback to primary]', err);
      }

      if (cals.length === 0) {
        cals.push({ id: 'primary', rawId: 'primary', name: '기본 캘린더', primary: true, accessRole: 'owner' });
      }
      // primary를 맨 앞에 배치
      cals.sort((a, b) => (a.primary === b.primary ? 0 : (a.primary ? -1 : 1)));
      return cals;
    }

    async function fetchAllEventsForCalendar(token, calendarId, timeMin, timeMax) {
      const all = [];
      let pageToken = '';
      let pageCount = 0;
      const baseUrl = gcalEventsUrl(calendarId);
      do {
        pageCount++;
        const listUrl = `${baseUrl}?timeMin=${encodeURIComponent(timeMin)}&timeMax=${encodeURIComponent(timeMax)}&singleEvents=true&orderBy=startTime&maxResults=250${pageToken ? `&pageToken=${encodeURIComponent(pageToken)}` : ''}`;
        const listData = await gcalFetch(listUrl, token, { method: 'GET' });
        const items = Array.isArray(listData.items) ? listData.items : [];
        items.forEach((ev) => all.push(ev));
        pageToken = listData.nextPageToken || '';
      } while (pageToken && pageCount < 10);
      return all;
    }

    async function syncTwoWayGoogleCalendar({ onDone, interactive = true, silent = false, skipDriveSync = false, skipTasksSync = false } = {}) {
      if (isGcalSyncing) return { ok: false, skipped: 'busy' };
      const preToken = !interactive ? (global.BrainAuth?.getDriveAccessToken?.() || '') : '';
      if (!interactive && !preToken) {
        return { ok: false, skipped: 'no_token' };
      }
      isGcalSyncing = true;
      if (!silent) {
        hooks.showToast?.('🔄 Google Calendar 전체 캘린더 양방향 동기화 중...');
      }

      const runWithToken = async (token) => {
        const now = new Date();
        const rangeStart = addDays(now, -30);
        const rangeEnd = addDays(now, 180);
        const startLimitYmd = ymdFromDate(rangeStart);
        const endLimitYmd = ymdFromDate(rangeEnd);
        const timeMin = new Date(rangeStart.getFullYear(), rangeStart.getMonth(), rangeStart.getDate()).toISOString();
        const timeMax = new Date(rangeEnd.getFullYear(), rangeEnd.getMonth(), rangeEnd.getDate(), 23, 59, 59).toISOString();

        // 1) PULL: Google Calendar (기본 + 보조/공유/구독 전체 캘린더, 페이징 포함) -> Second Brain
        const calendars = await fetchAllGoogleCalendars(token, { interactive });
        const fetchedCalKeySet = new Set();
        const remoteKeySet = new Set();
        const remotePrimaryIdSet = new Set();
        const remotePrimaryEvents = new Map();
        const SB_GCAL_MARKER = '[Second Brain OS 동기화 일정]';

        const allDocs = Store.collectAllNodes(Store.state.fileSystem).filter((n) => n && n.type === 'doc');
        const normalizeRoutineTitleKey = (raw) => String(raw || '')
          .replace(/\.md$/i, '')
          .replace(/[🔁✓☑️✅]/g, '')
          .replace(/[\s,.;:!?·•\-_/()\[\]{}]+/g, '')
          .trim()
          .toLowerCase();
        const isRoutineDoc = (d) => Boolean(
          d && (
            (global.BrainViewEngine?.isRoutineEnabled && global.BrainViewEngine.isRoutineEnabled(d))
            || d.routine?.enabled
            || /#루틴(?:\s|$)/.test(String(d.tag || ''))
          )
        );
        const isMemoOrNoteDoc = (d) => {
          if (!d) return false;
          const role = Store.getCardRole ? Store.getCardRole(d) : String(d.cardRole || '');
          if (role === 'N' || role === 'S' || role === 'R' || role === 'L' || role === 'A') return true;
          if (d.cardKind === 'memo' || d.cardKind === 'note' || d.cardKind === 'location' || d.cardKind === 'action') return true;
          if (d.isQuickMemo) return true;
          return false;
        };
        const isMilestoneDoc = (d) => {
          if (!d) return false;
          const role = Store.getCardRole ? Store.getCardRole(d) : String(d.cardRole || '');
          return role === 'M' || d.cardKind === 'milestone';
        };
        // 세컨드 브레인에서 할일(T)로 분류된 카드와 Google Tasks 원본은 시간/기간과 무관하게 Google Tasks 전용 (캘린더+태스크 이중 등록 원천 차단)
        // Google Calendar 원본(#구글캘린더)과 마일스톤(M)만 Google Calendar에서 관리
        const isTasksManagedDoc = (d) => {
          if (!d) return false;
          if (d.sourceGoogleTasks) return true;
          if (isGoogleCalendarImportedDoc(d)) return false;
          if (isMilestoneDoc(d)) return false;
          if (d.googleTaskId) return true;
          const role = Store.getCardRole ? Store.getCardRole(d) : String(d.cardRole || '');
          return role === 'T' || d.cardKind === 'task' || /#할일/.test(String(d.tag || ''));
        };
        const routineNameSet = new Set();
        const routineSeriesIdSet = new Set();
        allDocs.forEach((d) => {
          if (!isRoutineDoc(d)) return;
          const k = normalizeRoutineTitleKey(d.name);
          if (k) routineNameSet.add(k);
          if (Array.isArray(d.routine?.gcalSeriesIds)) {
            d.routine.gcalSeriesIds.forEach((sid) => { if (sid) routineSeriesIdSet.add(String(sid)); });
          }
        });
        const isRoutineRemoteEvent = (ev) => {
          if (!ev) return false;
          if (ev.extendedProperties?.private?.sbRoutineId) return true;
          if (String(ev.description || '').includes('[SecondBrain Routine:')) return true;
          if (ev.recurringEventId && routineSeriesIdSet.has(String(ev.recurringEventId))) return true;
          if (ev.id && routineSeriesIdSet.has(String(ev.id))) return true;
          const rawSum = String(ev.summary || '').trim();
          if (rawSum.includes('🔁')) return true;
          const key = normalizeRoutineTitleKey(rawSum);
          if (key && routineNameSet.has(key)) return true;
          return false;
        };

        const byCompositeKey = new Map();
        const byLegacyEventId = new Map();
        const bySignature = new Map();
        const tasksManagedTitleDateSet = new Set();
        const makeEventSig = (rawTitle, sDate, sTime) => {
          const t = normalizeRoutineTitleKey(rawTitle);
          if (!t || !sDate) return '';
          return `${t}::${sDate}::${String(sTime || '').trim()}`;
        };
        const makeDateOnlySig = (rawTitle, sDate) => {
          const t = normalizeRoutineTitleKey(rawTitle);
          if (!t || !sDate) return '';
          return `${t}::${sDate}`;
        };
        const toTrunc52 = (rawTitle) => String(rawTitle || '').replace(/[\\/:*?"<>|]/g, '_').slice(0, 52);
        const registerDocSignatures = (d, rawTitle) => {
          const dDate = d.startDate || d.endDate || '';
          const dTime = String(d.startTime || d.coreTime || '').trim();
          const sig = makeEventSig(rawTitle, dDate, dTime);
          if (sig && (!bySignature.has(sig) || d.completed || !isGoogleCalendarImportedDoc(d))) {
            bySignature.set(sig, d);
          }
          const dOnlySig = makeDateOnlySig(rawTitle, dDate);
          if (dOnlySig && (!dTime || d.completed) && (!bySignature.has(`dateonly::${dOnlySig}`) || d.completed || !isGoogleCalendarImportedDoc(d))) {
            bySignature.set(`dateonly::${dOnlySig}`, d);
          }
          if (!isRoutineDoc(d) && !isMemoOrNoteDoc(d) && isTasksManagedDoc(d) && dOnlySig) {
            tasksManagedTitleDateSet.add(dOnlySig);
          }
        };
        allDocs.forEach((d) => {
          if (d.completed && d.googleEventId) {
            Store.syncCompletedExternalTombstonesForDoc?.(d, { silent: true, skipPersist: true });
          }
          if (d.googleEventId) {
            const calKey = String(d.googleCalendarId || 'primary');
            byCompositeKey.set(`${calKey}::${d.googleEventId}`, d);
            if (!d.googleCalendarId || d.googleCalendarId === 'primary') {
              byLegacyEventId.set(d.googleEventId, d);
            }
          }
          registerDocSignatures(d, d.name);
          if (d.sourceTitle && d.sourceTitle !== d.name) {
            registerDocSignatures(d, d.sourceTitle);
          }
        });

        let pulledNew = 0;
        let pulledUpdated = 0;
        let pulledDeleted = 0;
        let syncedCalendarCount = 0;
        let relationsChanged = false;
        const linkDocToProjects = (doc, projects) => {
          if (!doc || !Array.isArray(projects) || projects.length === 0) return;
          const rels = Store.getRelationsForNode ? Store.getRelationsForNode(doc.id) : { projects: [] };
          const existingIds = new Set((rels.projects || []).map((x) => x?.node?.id).filter(Boolean));
          projects.forEach((mp) => {
            if (mp && mp.id && !existingIds.has(mp.id)) {
              Store.addRelation({ sourceId: doc.id, targetId: mp.id, type: 'project', label: mp.name });
              existingIds.add(mp.id);
              relationsChanged = true;
            }
          });
        };
        const extractGcalProjects = (rawTitle, rawDesc) => {
          const PM = global.BrainProjectMention;
          if (!PM?.extractProjectMentionsAndStrip) {
            return { cleanTitle: rawTitle, matchedProjects: [] };
          }
          const tRes = PM.extractProjectMentionsAndStrip(rawTitle, { createIfMissing: true });
          const dText = gcalHtmlToMarkdown(rawDesc || '');
          const dRes = dText.includes('@') ? PM.extractProjectMentionsAndStrip(dText, { createIfMissing: true }) : { matchedProjects: [] };
          const map = new Map();
          (tRes.matchedProjects || []).forEach((p) => { if (p?.id) map.set(p.id, p); });
          (dRes.matchedProjects || []).forEach((p) => { if (p?.id) map.set(p.id, p); });
          return {
            cleanTitle: (tRes.cleanText || '').trim() || rawTitle,
            matchedProjects: Array.from(map.values())
          };
        };
        const folder = typeof hooks.getOrCreateDailyMemoFolder === 'function'
          ? hooks.getOrCreateDailyMemoFolder()
          : Store.state.fileSystem;
        if (!Array.isArray(folder.children)) folder.children = [];

        for (const cal of calendars) {
          const calKey = cal.primary ? 'primary' : cal.rawId;
          let remoteItems = [];
          try {
            remoteItems = await fetchAllEventsForCalendar(token, cal.primary ? 'primary' : cal.rawId, timeMin, timeMax);
            fetchedCalKeySet.add(calKey);
            syncedCalendarCount++;
          } catch (calErr) {
            if (cal.primary) throw calErr;
            console.warn('[GCal secondary calendar fetch skipped]', cal.name, calErr);
            continue;
          }

          remoteItems.forEach((ev) => {
            if (!ev || ev.status === 'cancelled' || !ev.id) return;
            // 루틴에 등록된 항목(반복 시리즈·🔁 접두사·루틴 이름 일치)은 일반 할일 카드로 중복 가져오기 방지
            if (isRoutineRemoteEvent(ev)) {
              return;
            }
            const compKey = `${calKey}::${ev.id}`;
            remoteKeySet.add(compKey);
            if (cal.primary) {
              remotePrimaryIdSet.add(ev.id);
              remotePrimaryEvents.set(ev.id, ev);
            }

            const rawTitle = String(ev.summary || '(제목 없는 일정)').trim();
            const projExt = extractGcalProjects(rawTitle, ev.description);
            const title = projExt.cleanTitle || rawTitle;
            let startDate = '';
            let endDate = '';
            let startTime = '';
            let endTime = '';

            if (ev.start?.dateTime) {
              const sd = new Date(ev.start.dateTime);
              const ed = ev.end?.dateTime ? new Date(ev.end.dateTime) : new Date(sd.getTime() + 3600000);
              startDate = ymdFromDate(sd);
              endDate = ymdFromDate(ed);
              startTime = `${String(sd.getHours()).padStart(2, '0')}:${String(sd.getMinutes()).padStart(2, '0')}`;
              endTime = `${String(ed.getHours()).padStart(2, '0')}:${String(ed.getMinutes()).padStart(2, '0')}`;
            } else if (ev.start?.date) {
              startDate = ev.start.date;
              // Google Calendar all-day end.date is exclusive
              const rawEnd = ev.end?.date ? parseYmd(ev.end.date) : addDays(parseYmd(startDate), 1);
              endDate = ymdFromDate(addDays(rawEnd, -1));
              if (endDate < startDate) endDate = startDate;
            }
            if (!startDate) return;

            const isSbCreatedEvent = String(ev.description || '').includes(SB_GCAL_MARKER);
            const remoteUpdatedMs = ev.updated ? Date.parse(ev.updated) : 0;
            const remoteLoc = String(ev.location || '').trim();
            const detailBlock = buildGoogleCalendarDetailMarkdown(ev, {
              title,
              startDate,
              endDate,
              startTime,
              endTime,
              remoteLoc,
              calendarName: cal.name
            });
            const truncTitle = toTrunc52(title);
            const sig = makeEventSig(title, startDate, startTime);
            const sigTrunc = truncTitle !== title ? makeEventSig(truncTitle, startDate, startTime) : '';
            const dOnlySig = makeDateOnlySig(title, startDate);
            const dOnlySigTrunc = truncTitle !== title ? makeDateOnlySig(truncTitle, startDate) : '';
            const existing = byCompositeKey.get(compKey)
              || (cal.primary ? byLegacyEventId.get(ev.id) : null)
              || (sig ? bySignature.get(sig) : null)
              || (sigTrunc ? bySignature.get(sigTrunc) : null)
              || (dOnlySig ? bySignature.get(`dateonly::${dOnlySig}`) : null)
              || (dOnlySigTrunc ? bySignature.get(`dateonly::${dOnlySigTrunc}`) : null);

            if (existing) {
              // Google Tasks 전용(세컨드 브레인 할일 T · GTasks 원본)의 옛날 SB 복제 캘린더 이벤트는 재연결·덮어쓰기하지 않고 정리 대상 유지
              if (cal.primary && isSbCreatedEvent && isTasksManagedDoc(existing)) {
                return;
              }
              if (!existing.sourceTitle && title) existing.sourceTitle = title;
              // 메모/노트로 전환된 카드 또는 이미 완료된 카드는 구글 캘린더 PULL로 덮어쓰지 않고 그대로 보호 (+ tombstone 보장)
              if (isMemoOrNoteDoc(existing) || existing.completed) {
                if (existing.completed) {
                  Store.recordExternalCompletedTombstone?.('gcal', compKey, { silent: true, skipPersist: true });
                  if (cal.primary) Store.recordExternalCompletedTombstone?.('gcal', ev.id, { silent: true, skipPersist: true });
                }
                return;
              }
              // 기존 동기화 카드에 구글캘린더 링크가 걸려있었다면 제거하여 일반 할일(.md) 카드로 동작하도록 정리
              if (existing.link && /calendar\.google\.com|google\.com\/calendar/i.test(existing.link)) existing.link = '';
              if (existing.googleEventLink) existing.googleEventLink = '';
              if (!existing.googleEventId) existing.googleEventId = ev.id;
              existing.googleCalendarId = calKey;
              existing.googleCalendarName = cal.name;
              byCompositeKey.set(compKey, existing);
              if (cal.primary) byLegacyEventId.set(ev.id, existing);

              const localUpdatedMs = Number(existing.updatedAt || 0);
              const lastSyncedMs = Number(existing.googleSyncedAt || 0);
              // 세컨드 브레인에서 마지막 동기화 이후 직접 수정한 카드인지 확인 (로컬 수정 우선!)
              const hasLocalEdits = lastSyncedMs > 0 && localUpdatedMs > lastSyncedMs + 1500;
              const needsDetailUpgrade = Number(existing.gcalDetailVer || 0) < GCAL_DETAIL_VER;

              if (hasLocalEdits) {
                // 로컬에서 수정한 내용은 PULL로 덮어쓰지 않고, 이어지는 PUSH 단계에서 구글 캘린더로 보냄!
                if (needsDetailUpgrade) {
                  existing.summary = mergeGoogleCalendarSummary(existing.summary, title, detailBlock, ev.description, remoteLoc);
                  existing.gcalDetailVer = GCAL_DETAIL_VER;
                }
              } else if (remoteUpdatedMs > Math.max(localUpdatedMs, lastSyncedMs) + 2000 || needsDetailUpgrade) {
                // 구글 캘린더 쪽이 더 최신이거나 상세내역 최초 업그레이드인 경우만 PULL 반영
                existing.startDate = startDate;
                existing.endDate = endDate;
                existing.startTime = startTime;
                existing.endTime = endTime;
                if (startTime) existing.coreTime = startTime;
                else existing.coreTime = '';
                existing.location = remoteLoc;
                existing.summary = mergeGoogleCalendarSummary(existing.summary, title, detailBlock, ev.description, remoteLoc);
                existing.gcalDetailVer = GCAL_DETAIL_VER;
                Store.touchNode(existing);
                existing.googleSyncedAt = Date.now();
                pulledUpdated++;
              }
              if (projExt.matchedProjects.length > 0) {
                linkDocToProjects(existing, projExt.matchedProjects);
              }
            } else {
              // 이미 완료 처리되어 tombstone에 기록된 Google Calendar 이벤트는 재수입 원천 차단
              if (
                Store.isExternalCompletedTombstoned?.('gcal', compKey)
                || (cal.primary && Store.isExternalCompletedTombstoned?.('gcal', ev.id))
              ) {
                return;
              }
              // 과거 SB가 중복 생성한 고아 이벤트가 로컬 Google Tasks 전용 할일(T)과 (제목+날짜)로 일치하면 새 캘린더 카드로 재등록하지 않고 정리 대상 유지
              if (
                cal.primary && isSbCreatedEvent
                && ((dOnlySig && tasksManagedTitleDateSet.has(dOnlySig)) || (dOnlySigTrunc && tasksManagedTitleDateSet.has(dOnlySigTrunc)))
              ) {
                return;
              }
              // 이미 기간이 지난 과거 일정(endDate < 오늘)은 새 미완료(기간지남) 카드로 다시 가져오지 않음
              const todayYmdNow = ymdFromDate(now);
              if (endDate < todayYmdNow) {
                return;
              }
              const safeName = `${title.replace(/[\\/:*?"<>|]/g, '_').slice(0, 52)}.md`;
              const newDoc = Store.touchNode({
                id: Store.genId(),
                type: 'doc',
                name: safeName,
                sourceTitle: title,
                icon: '☑️',
                tag: '#할일',
                customTags: [],
                sourceGoogleCalendar: true,
                cardRole: 'T',
                cardKind: 'task',
                isSchedule: true,
                completed: false,
                startDate,
                endDate,
                startTime,
                endTime,
                coreTime: startTime,
                location: remoteLoc,
                googleEventId: ev.id,
                googleCalendarId: calKey,
                googleCalendarName: cal.name,
                googleEventLink: '',
                link: '',
                gcalDetailVer: GCAL_DETAIL_VER,
                googleSyncedAt: Date.now(),
                summary: `# ${title}\n\n${detailBlock}\n`,
                dailyDate: startDate
              });
              folder.children.unshift(newDoc);
              byCompositeKey.set(compKey, newDoc);
              if (cal.primary) byLegacyEventId.set(ev.id, newDoc);
              if (sig) bySignature.set(sig, newDoc);
              if (sigTrunc) bySignature.set(sigTrunc, newDoc);
              if (dOnlySig) bySignature.set(`dateonly::${dOnlySig}`, newDoc);
              if (dOnlySigTrunc) bySignature.set(`dateonly::${dOnlySigTrunc}`, newDoc);
              if (projExt.matchedProjects.length > 0) {
                linkDocToProjects(newDoc, projExt.matchedProjects);
              }
              pulledNew++;
            }
          });
        }
        if (relationsChanged) {
          Store.persistRelations?.();
        }

        // 1-B) DELETE: 이번 동기화에서 정상 조회된 캘린더 중 원격에서 삭제된 #구글캘린더 항목 및 루틴/중복 복제 카드 정리
        allDocs.forEach((d) => {
          if (isRoutineDoc(d)) return; // 루틴 본체 카드는 절대 삭제하지 않음
          const isSyncedCopy = isGoogleCalendarImportedDoc(d) || Boolean(d.sourceGoogleTasks || d.googleEventId || d.googleTaskId);
          // 이미 구글 캘린더/태스크에서 할일로 중복 복제된 루틴 이름 카드는 자동 정리
          const normKey = normalizeRoutineTitleKey(d.name);
          if (isSyncedCopy && ((normKey && routineNameSet.has(normKey)) || String(d.name || '').includes('🔁'))) {
            if (removeDocFromFileSystem(d.id)) {
              pulledDeleted++;
            }
            return;
          }
          if (!isGoogleCalendarImportedDoc(d)) return;
          const calKey = String(d.googleCalendarId || 'primary');
          if (!fetchedCalKeySet.has(calKey)) return;
          const dStart = d.startDate || d.endDate || '';
          const dEnd = d.endDate || d.startDate || '';
          // 동기화 기간 범위 안의 항목(또는 날짜 없는 고아 항목)만 정리
          const inWindow = !dStart || (dEnd >= startLimitYmd && dStart <= endLimitYmd);
          if (!inWindow) return;
          const compKey = `${calKey}::${d.googleEventId || ''}`;
          if (!d.googleEventId || !remoteKeySet.has(compKey)) {
            if (removeDocFromFileSystem(d.id)) {
              pulledDeleted++;
            }
          }
        });

        // 1-C) DEDUPE: 같은 (제목 + 날짜 + 시간)으로 중복 생성된 구글 캘린더/태스크 복제 카드 자동 정리 (1개만 유지)
        const currentDocs = Store.collectAllNodes(Store.state.fileSystem).filter((n) => n && n.type === 'doc');
        const dupGroups = new Map();
        currentDocs.forEach((d) => {
          if (isRoutineDoc(d)) return;
          const dDate = d.startDate || d.endDate || '';
          const dTime = String(d.startTime || d.coreTime || '').trim();
          const sig = makeEventSig(d.name, dDate, dTime);
          if (!sig) return;
          if (!dupGroups.has(sig)) dupGroups.set(sig, []);
          dupGroups.get(sig).push(d);
        });
        dupGroups.forEach((group) => {
          if (group.length <= 1) return;
          // 유지 우선순위: 1) 로컬 원본(비-구글가져오기) 2) 프로젝트 연결 있음 3) 최근 수정됨
          const scoreDoc = (d) => {
            let s = 0;
            if (!isGoogleCalendarImportedDoc(d) && !d.sourceGoogleTasks) s += 1000;
            const rels = Store.getRelationsForNode ? Store.getRelationsForNode(d.id) : { projects: [] };
            if ((rels.projects || []).length > 0) s += 100;
            if (d.googleEventId) s += 20;
            if (d.completed) s += 5;
            return s;
          };
          group.sort((a, b) => (scoreDoc(b) - scoreDoc(a)) || (Number(b.updatedAt || 0) - Number(a.updatedAt || 0)));
          const keeper = group[0];
          for (let i = 1; i < group.length; i++) {
            const dup = group[i];
            // 구글에서 가져온 복제본만 자동 정리 (사용자가 직접 만든 별도 로컬 노트는 보호)
            if (isGoogleCalendarImportedDoc(dup) || dup.sourceGoogleTasks) {
              if (!keeper.googleEventId && dup.googleEventId) {
                keeper.googleEventId = dup.googleEventId;
                keeper.googleCalendarId = dup.googleCalendarId || 'primary';
              }
              if (!keeper.googleTaskId && dup.googleTaskId) {
                keeper.googleTaskId = dup.googleTaskId;
                keeper.googleTaskListId = dup.googleTaskListId || '@default';
              }
              if (removeDocFromFileSystem(dup.id)) {
                pulledDeleted++;
              }
            }
          }
        });

        // 1-D) DEDUPE REMOTE: Google Tasks 전용(세컨드 브레인 할일 T · GTasks 원본) 및 완료 처리된 카드의 SB 생성 Google Calendar 이벤트 자동 제거 (옵션 C)
        let dedupedRemoteEvents = 0;
        const deletedRemoteEventIds = new Set();
        const tasksManagedByTitleDate = new Set();
        const afterDedupeDocs = Store.collectAllNodes(Store.state.fileSystem).filter((n) => n && n.type === 'doc');
        afterDedupeDocs.forEach((d) => {
          if (isRoutineDoc(d) || isMemoOrNoteDoc(d)) return;
          if (!isTasksManagedDoc(d) && !d.completed) return;
          const dDate = d.startDate || d.endDate || '';
          const k = makeDateOnlySig(d.name, dDate);
          if (k) tasksManagedByTitleDate.add(k);
          if (d.sourceTitle) {
            const ks = makeDateOnlySig(d.sourceTitle, dDate);
            if (ks) tasksManagedByTitleDate.add(ks);
          }
        });
        for (const d of afterDedupeDocs) {
          if (!d.googleEventId || isGoogleCalendarImportedDoc(d)) continue;
          if (!isTasksManagedDoc(d) && !d.completed) continue;
          if (d.googleCalendarId && d.googleCalendarId !== 'primary') continue;
          const remEv = remotePrimaryEvents.get(d.googleEventId);
          if (!remEv || !String(remEv.description || '').includes(SB_GCAL_MARKER)) continue;
          if (d.completed) {
            Store.recordExternalCompletedTombstone?.('gcal', `primary::${d.googleEventId}`, { silent: true, skipPersist: true });
            Store.recordExternalCompletedTombstone?.('gcal', d.googleEventId, { silent: true, skipPersist: true });
          }
          try {
            await gcalFetch(`${GCAL_API_BASE}/${encodeURIComponent(d.googleEventId)}`, token, { method: 'DELETE' });
            deletedRemoteEventIds.add(d.googleEventId);
            remotePrimaryIdSet.delete(d.googleEventId);
            d.googleEventId = '';
            d.googleEventLink = '';
            d.googleSyncedAt = 0;
            dedupedRemoteEvents++;
          } catch (err) {
            if (err?.status === 401 || err?.status === 403) throw err;
            if (err?.status === 404 || err?.status === 410) {
              deletedRemoteEventIds.add(d.googleEventId);
              d.googleEventId = '';
              d.googleEventLink = '';
              d.googleSyncedAt = 0;
            }
          }
        }
        // 로컬 연결(googleEventId)이 끊긴 고아 SB 복제 이벤트도 tombstone 또는 (제목+시작날짜) 일치 시 정리
        const linkedGcalEventIds = new Set(afterDedupeDocs.filter((d) => d.googleEventId).map((d) => d.googleEventId));
        for (const [evId, remEv] of remotePrimaryEvents.entries()) {
          if (deletedRemoteEventIds.has(evId) || linkedGcalEventIds.has(evId)) continue;
          if (!String(remEv.description || '').includes(SB_GCAL_MARKER)) continue;
          const isTombstoned = Store.isExternalCompletedTombstoned?.('gcal', `primary::${evId}`)
            || Store.isExternalCompletedTombstoned?.('gcal', evId);
          const evDate = remEv.start?.date || (remEv.start?.dateTime ? ymdFromDate(new Date(remEv.start.dateTime)) : '');
          const evSum = remEv.summary || '';
          const key = evDate ? makeDateOnlySig(evSum, evDate) : '';
          const truncKey = evDate ? makeDateOnlySig(toTrunc52(evSum), evDate) : '';
          const matchesLocal = Boolean((key && tasksManagedByTitleDate.has(key)) || (truncKey && tasksManagedByTitleDate.has(truncKey)));
          if (!isTombstoned && !matchesLocal) continue;
          try {
            await gcalFetch(`${GCAL_API_BASE}/${encodeURIComponent(evId)}`, token, { method: 'DELETE' });
            deletedRemoteEventIds.add(evId);
            remotePrimaryIdSet.delete(evId);
            dedupedRemoteEvents++;
          } catch (err) {
            if (err?.status === 401 || err?.status === 403) throw err;
          }
        }
        Store.persistCompletedExternalIds?.({ silent: true });

        // 2) PUSH: Second Brain -> Google Calendar (기본 캘린더 primary만 대상, 루틴 카드는 전용 반복 동기화로만 처리)
        const remoteIdSet = remotePrimaryIdSet;
        const tz = getLocalTzOffsetStr();
        const docsToPush = Store.collectAllNodes(Store.state.fileSystem)
          .filter((d) => {
            if (!d || d.type !== 'doc' || d.completed) return false;
            // 메모/노트/소스/자료/장소/행동 카드는 구글 캘린더로 보내지 않음
            if (isMemoOrNoteDoc(d)) return false;
            // 루틴 카드는 syncRoutinesToGoogleCalendarInternal에서만 반복 일정으로 반영 (일반 일정 중복 푸시 방지)
            if (isRoutineDoc(d)) return false;
            // 세컨드 브레인 할일(T) 및 Google Tasks 원본은 Google Calendar에 절대 등록하지 않음 (Google Tasks 전용)
            if (isTasksManagedDoc(d) || d.sourceGoogleTasks) return false;
            // 보조/공유/구독 캘린더에서 가져온 일정은 primary로 중복 푸시하지 않음
            if (d.googleCalendarId && d.googleCalendarId !== 'primary') return false;
            const s = d.startDate || d.endDate || '';
            const e = d.endDate || d.startDate || '';
            if (!s || !e) return false;
            if (e < startLimitYmd || s > endLimitYmd) return false;
            // #구글캘린더로 가져온 일정이 로컬에서 수정되지 않았다면 다시 푸시하지 않음
            if (isGoogleCalendarImportedDoc(d) && d.googleEventId && Number(d.updatedAt || 0) <= Number(d.googleSyncedAt || 0) + 1500) {
              return false;
            }
            return true;
          })
          .slice(0, 120);

        let pushedCreated = 0;
        let pushedUpdated = 0;
        let pushFailed = 0;
        let lastPushErrMsg = '';

        for (const doc of docsToPush) {
          const rawS = doc.startDate || doc.endDate;
          const rawE = doc.endDate || doc.startDate;
          const sYmd = rawS <= rawE ? rawS : rawE;
          const eYmd = rawE >= rawS ? rawE : rawS;
          const cleanName = String(doc.name || '할일').replace(/\.md$/i, '').trim();
          const openNa = (Array.isArray(doc.nextActions) ? doc.nextActions : []).find((a) => a && !a.done && String(a.text || '').trim());
          const descLines = [];
          if (openNa) descLines.push(`⚡ 다음 행동: ${openNa.text}`);
          if (doc.taskPurpose) descLines.push(`🎯 목적: ${doc.taskPurpose}`);
          descLines.push('[Second Brain OS 동기화 일정]');

          const stTime = String(doc.startTime || doc.coreTime || '').trim();
          let startObj;
          let endObj;
          if (/^\d{1,2}:\d{2}$/.test(stTime)) {
            const [sh, sm] = stTime.split(':').map(Number);
            const pad2 = (n) => String(n).padStart(2, '0');
            const stIso = `${sYmd}T${pad2(sh)}:${pad2(sm)}:00${tz}`;
            let enTime = String(doc.endTime || '').trim();
            let eh = sh;
            let em = sm;
            if (/^\d{1,2}:\d{2}$/.test(enTime)) {
              [eh, em] = enTime.split(':').map(Number);
            }
            // 같은 날짜에 종료 시간이 시작 시간 이하이면 자동으로 +60분 보정 (Google API 400 방지)
            if (sYmd === eYmd && (eh * 60 + em <= sh * 60 + sm)) {
              const endMins = Math.min(23 * 60 + 55, sh * 60 + sm + 60);
              eh = Math.floor(endMins / 60);
              em = endMins % 60;
              if (eh * 60 + em <= sh * 60 + sm) {
                eh = 23;
                em = 59;
              }
            }
            const ianaTz = (Intl.DateTimeFormat?.().resolvedOptions?.().timeZone) || 'Asia/Seoul';
            const enIso = `${eYmd}T${pad2(eh)}:${pad2(em)}:00${tz}`;
            startObj = { dateTime: stIso, timeZone: ianaTz };
            endObj = { dateTime: enIso, timeZone: ianaTz };
          } else {
            const nextEnd = ymdFromDate(addDays(parseYmd(eYmd), 1));
            startObj = { date: sYmd };
            endObj = { date: nextEnd };
          }

          const docLoc = (() => {
            if (doc.location && String(doc.location).trim()) return String(doc.location).trim();
            const nm = String(doc.name || '').replace(/\.md$/i, '');
            const mb1 = nm.match(/!\[([^\]]+)\](?!\()/);
            if (mb1 && mb1[1].trim()) return mb1[1].trim();
            const sum = String(doc.summary || '');
            const m1 = sum.match(/(?:^|\n)\s*[-*•]?\s*장소\s*[:：]\s*([^\n]+)/i);
            if (m1 && m1[1].trim()) return m1[1].trim();
            const m2 = sum.match(/📍\s*([^\n,|]+)/);
            if (m2 && m2[1].trim()) return m2[1].trim();
            const mb2 = sum.match(/!\[([^\]]+)\](?!\()/);
            return (mb2 && mb2[1].trim()) ? mb2[1].trim() : '';
          })();

          const bodyObj = {
            summary: cleanName,
            description: descLines.join('\n'),
            start: startObj,
            end: endObj
          };
          if (docLoc) bodyObj.location = docLoc;

          const createRemoteEvent = async () => {
            const created = await gcalFetch(GCAL_API_BASE, token, {
              method: 'POST',
              headers: { 'Content-Type': 'application/json' },
              body: JSON.stringify(bodyObj)
            });
            if (created?.id) {
              doc.googleEventId = created.id;
              doc.googleEventLink = created.htmlLink || '';
              doc.googleSyncedAt = Date.now();
              pushedCreated++;
            }
          };

          if (doc.googleEventId) {
            const needsPush = Number(doc.updatedAt || 0) > Number(doc.googleSyncedAt || 0) + 1500
              || (!isGoogleCalendarImportedDoc(doc) && !remoteIdSet.has(doc.googleEventId));
            if (needsPush) {
              try {
                await gcalFetch(`${GCAL_API_BASE}/${encodeURIComponent(doc.googleEventId)}`, token, {
                  method: 'PATCH',
                  headers: { 'Content-Type': 'application/json' },
                  body: JSON.stringify(bodyObj)
                });
                doc.googleSyncedAt = Date.now();
                pushedUpdated++;
              } catch (err) {
                if (err?.status === 401 || err?.status === 403) throw err;
                if (err?.status === 404 || err?.status === 410) {
                  // 구글 캘린더에서 삭제된 로컬 고유 일정이면 새로 다시 등록
                  doc.googleEventId = '';
                  try {
                    await createRemoteEvent();
                  } catch (e2) {
                    if (e2?.status === 401 || e2?.status === 403) throw e2;
                    pushFailed++;
                    lastPushErrMsg = e2?.message || String(e2);
                    console.warn('[GCal PUSH recreate error]', cleanName, e2);
                  }
                } else {
                  pushFailed++;
                  lastPushErrMsg = err?.message || String(err);
                  console.warn('[GCal PUSH patch error]', cleanName, err);
                }
              }
            }
          } else {
            try {
              await createRemoteEvent();
            } catch (err) {
              if (err?.status === 401 || err?.status === 403) throw err;
              pushFailed++;
              lastPushErrMsg = err?.message || String(err);
              console.warn('[GCal PUSH post error]', cleanName, err);
            }
          }
        }

        // 3) ROUTINE 1개월(30일) 단위 자동 등록 · 만료 시 다음 1개월 자동 연장
        // 루틴은 일반 캘린더 동기화에서 자동 복제하지 않음 (루틴 화면의 수동 반영 버튼 사용 시에만 등록)
        const routineSynced = 0;

        lastGcalSyncAt = Date.now();
        Store.persistFS();
        hooks.saveAndRender?.(skipDriveSync ? { skipDriveSync: true } : undefined);
        global.BrainRouteWidget?.refreshMounted?.();
        return { ok: true, syncedCalendarCount, pulledNew, pulledUpdated, pulledDeleted, dedupedRemoteEvents, pushedCreated, pushedUpdated, pushFailed, lastPushErrMsg, routineSynced };
      };

      try {
        let token = interactive ? await ensureCalendarToken(false) : preToken;
        let res;
        try {
          res = await runWithToken(token);
        } catch (err) {
          if (interactive && (err?.status === 401 || (err?.status === 403 && /insufficient|scope|permission/i.test(`${err.reason} ${err.message}`)))) {
            token = await ensureCalendarToken(true);
            res = await runWithToken(token);
          } else {
            throw err;
          }
        }
        let tasksRes = null;
        if (!skipTasksSync && global.BrainGoogleTasks?.syncTwoWayGoogleTasks) {
          try {
            tasksRes = await global.BrainGoogleTasks.syncTwoWayGoogleTasks({
              interactive: false,
              silent: true,
              skipDriveSync,
              showToast: hooks.showToast
            });
          } catch (tErr) {
            console.warn('[GCal -> GTasks auto-sync]', tErr);
          }
        }
        if (res && typeof res === 'object') {
          res.tasksRes = tasksRes;
        }
        if (!silent) {
          const acctEmail = global.BrainAuth?.getUser?.()?.email || global.BrainAuth?.getLastAccount?.()?.email || '';
          const acctPart = acctEmail ? `${acctEmail} · ` : '';
          const calPart = res.syncedCalendarCount > 0 ? `${res.syncedCalendarCount}개 캘린더 · ` : '';
          const delPart = res.pulledDeleted > 0 ? ` · 삭제 ${res.pulledDeleted}건` : '';
          const dedupePart = res.dedupedRemoteEvents > 0 ? ` · 중복정리 ${res.dedupedRemoteEvents}건` : '';
          const routinePart = res.routineSynced > 0 ? ` · 루틴 1개월 반영 ${res.routineSynced}건` : '';
          const failPart = res.pushFailed > 0 ? ` · 전송실패 ${res.pushFailed}건(${res.lastPushErrMsg})` : '';
          let tasksPart = '';
          if (tasksRes?.ok) {
            const tPulled = (tasksRes.pulledNew || 0) + (tasksRes.pulledUpdated || 0);
            const tPushed = (tasksRes.pushedCreated || 0) + (tasksRes.pushedUpdated || 0);
            const tDedupe = tasksRes.dedupedRemoteTasks > 0 ? `/중복정리 ${tasksRes.dedupedRemoteTasks}` : '';
            tasksPart = ` · 할일(Tasks) 가져옴 ${tPulled}/보냄 ${tPushed}${tDedupe}건`;
          }
          hooks.showToast?.(
            `📅 구글 캘린더 동기화 완료! (${acctPart}${calPart}가져옴 ${res.pulledNew + res.pulledUpdated}건${delPart}${dedupePart} · 보냄 ${res.pushedCreated + res.pushedUpdated}건${tasksPart}${routinePart}${failPart})`
          );
        }
        if (typeof onDone === 'function') onDone(res);
        return res;
      } catch (err) {
        if (!silent) {
          if (err?.status === 403 && (/accessNotConfigured|Calendar API has not been used|disabled/i.test(`${err.reason} ${err.message}`))) {
            hooks.showToast?.('⚠️ Google Cloud Console에서 [Google Calendar API]를 먼저 사용 설정(Enable)해 주세요.');
          } else {
            hooks.showToast?.(`⚠️ 구글 캘린더 동기화 실패: ${err?.message || err}`);
          }
        }
        return { ok: false, error: err };
      } finally {
        isGcalSyncing = false;
      }
    }

    const AUTO_DAILY_SYNC_KEY = 'brainOS_auto_gcal_daily_sync_v1';

    function isLocalHostEnv() {
      try {
        if (typeof document !== 'undefined' && document.body?.classList?.contains('is-local-access')) return true;
        const proto = String(global.location?.protocol || '').toLowerCase();
        const host = String(global.location?.hostname || '').toLowerCase();
        if (proto === 'file:') return true;
        if (!host || host === 'localhost' || host === '127.0.0.1' || host === '::1' || host === '0.0.0.0') return true;
        if (/^(192\.168\.|10\.|172\.(1[6-9]|2\d|3[01])\.)/.test(host) || host.endsWith('.local')) return true;
      } catch (_) {}
      return false;
    }

    async function maybeAutoDailySync({ email = '', onDone } = {}) {
      if (isLocalHostEnv()) return { ok: false, skipped: 'local' };
      const cleanEmail = String(email || global.BrainAuth?.getUser?.()?.email || '').trim().toLowerCase();
      if (!cleanEmail || cleanEmail === 'guest@local.offline') return { ok: false, skipped: 'no_user' };
      const todayYmd = ymdFromDate(new Date());

      let syncMap = {};
      try {
        const raw = localStorage.getItem(AUTO_DAILY_SYNC_KEY);
        if (raw) {
          const parsed = JSON.parse(raw);
          if (parsed && typeof parsed === 'object') syncMap = parsed;
        }
      } catch (_) {}

      if (syncMap[cleanEmail] === todayYmd) {
        return { ok: false, skipped: 'already_today' };
      }
      if (isGcalSyncing) {
        return { ok: false, skipped: 'busy' };
      }
      if (!global.BrainAuth?.getDriveAccessToken?.()) {
        return { ok: false, skipped: 'no_token' };
      }

      const res = await syncTwoWayGoogleCalendar({
        onDone,
        interactive: false,
        silent: true,
        skipDriveSync: true
      });
      if (res?.ok) {
        try {
          syncMap[cleanEmail] = todayYmd;
          localStorage.setItem(AUTO_DAILY_SYNC_KEY, JSON.stringify(syncMap));
        } catch (_) {}
        const delPart = res.pulledDeleted > 0 ? ` · 삭제 ${res.pulledDeleted}건` : '';
        const routinePart = res.routineSynced > 0 ? ` · 루틴 ${res.routineSynced}건` : '';
        let tasksPart = '';
        if (res.tasksRes?.ok) {
          const tPulled = (res.tasksRes.pulledNew || 0) + (res.tasksRes.pulledUpdated || 0);
          const tPushed = (res.tasksRes.pushedCreated || 0) + (res.tasksRes.pushedUpdated || 0);
          tasksPart = ` · 할일(Tasks) 가져옴 ${tPulled}/보냄 ${tPushed}건`;
        }
        hooks.showToast?.(
          `📅 오늘 첫 접속 · 구글 캘린더 자동 동기화 완료 (가져옴 ${res.pulledNew + res.pulledUpdated}건${delPart} · 보냄 ${res.pushedCreated + res.pushedUpdated}건${tasksPart}${routinePart})`
        );
      }
      return res;
    }

    const GCAL_BYDAY_MAP = ['SU', 'MO', 'TU', 'WE', 'TH', 'FR', 'SA'];

    async function removeRoutineFromGoogleCalendar(doc) {
      if (!doc || !doc.routine) return;
      const ids = Array.isArray(doc.routine.gcalSeriesIds) ? [...doc.routine.gcalSeriesIds] : [];
      if (ids.length === 0) return;
      const token = global.BrainAuth?.getDriveAccessToken?.();
      if (!token) return;
      for (const eid of ids) {
        try {
          await gcalFetch(`${GCAL_API_BASE}/${encodeURIComponent(eid)}`, token, { method: 'DELETE' });
        } catch (_) {}
      }
      if (doc.routine) {
        doc.routine.gcalSeriesIds = [];
        doc.routine.calendarSyncedUntil = '';
      }
    }

    async function syncRoutinesToGoogleCalendarInternal(token, { targetDoc = null, force = false } = {}) {
      const Engine = global.BrainViewEngine;
      if (!Engine || !token) return { ok: false, syncedCount: 0, skippedCount: 0 };
      const allDocs = Store.collectAllNodes(Store.state.fileSystem).filter((n) => n && n.type === 'doc');
      const routineDocs = targetDoc
        ? (Engine.isRoutineEnabled(targetDoc) ? [targetDoc] : [])
        : Engine.getRoutineDocs(allDocs);

      const todayYmd = hooks.getTodayYMD();
      const tzOffset = getLocalTzOffsetStr();
      let syncedCount = 0;
      let skippedCount = 0;

      for (const doc of routineDocs) {
        const days = Engine.normalizeRoutineDays(doc.routine?.days || []);
        if (days.length === 0) continue;

        const prevUntil = String(doc.routine.calendarSyncedUntil || '').trim();
        // 한 달이 지나지 않았고 강제 재등록이 아니면 건너뜀 (만료 1일 전~만료 후 자동 연장)
        const renewTriggerYmd = prevUntil ? ymdFromDate(addDays(parseYmd(prevUntil), -1)) : '';
        if (!force && prevUntil && todayYmd < renewTriggerYmd) {
          skippedCount += 1;
          continue;
        }

        // 강제 재등록(요일/시간 변경) 시 기존 시리즈 삭제 후 새 1개월 블록 등록
        if (force && Array.isArray(doc.routine.gcalSeriesIds) && doc.routine.gcalSeriesIds.length > 0) {
          for (const oldId of doc.routine.gcalSeriesIds) {
            try {
              await gcalFetch(`${GCAL_API_BASE}/${encodeURIComponent(oldId)}`, token, { method: 'DELETE' });
            } catch (_) {}
          }
          doc.routine.gcalSeriesIds = [];
          doc.routine.calendarSyncedUntil = '';
        }

        const startBaseYmd = (!force && prevUntil && prevUntil >= todayYmd)
          ? ymdFromDate(addDays(parseYmd(prevUntil), 1))
          : todayYmd;
        const winEndYmd = ymdFromDate(addDays(parseYmd(startBaseYmd), 30)); // 1개월(30일) 기준

        // Google Calendar에 해당 기간에 이미 등록된 다음 루틴 일정이 있는지 확인
        const checkMin = `${startBaseYmd}T00:00:00${tzOffset}`;
        const checkMax = `${winEndYmd}T23:59:59${tzOffset}`;
        try {
          const checkUrl = `${GCAL_API_BASE}?privateExtendedProperty=${encodeURIComponent(`sbRoutineId=${doc.id}`)}&timeMin=${encodeURIComponent(checkMin)}&timeMax=${encodeURIComponent(checkMax)}&singleEvents=true&maxResults=5`;
          const checkData = await gcalFetch(checkUrl, token, { method: 'GET' });
          if (Array.isArray(checkData?.items) && checkData.items.length > 0) {
            doc.routine.calendarSyncedUntil = winEndYmd;
            Store.touchNode(doc);
            skippedCount += 1;
            continue;
          }
        } catch (_) {}

        // 시작일 이후 첫 번째 해당 요일 찾기
        let firstMatch = null;
        for (let i = 0; i <= 30; i++) {
          const cand = addDays(parseYmd(startBaseYmd), i);
          if (days.includes(cand.getDay())) {
            firstMatch = ymdFromDate(cand);
            break;
          }
        }
        if (!firstMatch) continue;

        const byDayStr = days.map((d) => GCAL_BYDAY_MAP[d]).filter(Boolean).join(',');
        const cleanTitle = String(doc.name || '루틴').replace(/\.md$/i, '').trim();
        const primaryNa = Engine.getPrimaryNextAction(doc);
        const rTime = String(doc.routine.time || doc.startTime || doc.coreTime || '').trim();
        const startMin = parseHHMMToMinutes(rTime);
        const durMins = Math.max(15, Number(doc.estimatedMinutes || 30));
        const untilCompact = winEndYmd.replace(/-/g, '');

        let startObj;
        let endObj;
        let rrule;
        const ianaTz = (Intl.DateTimeFormat?.().resolvedOptions?.().timeZone) || 'Asia/Seoul';
        if (startMin !== null) {
          const sHH = minutesToHHMM(startMin);
          const totalEndMin = startMin + durMins;
          const endDateYmd = totalEndMin >= 24 * 60 ? ymdFromDate(addDays(parseYmd(firstMatch), 1)) : firstMatch;
          const eHH = minutesToHHMM(totalEndMin % (24 * 60));
          startObj = { dateTime: `${firstMatch}T${sHH}:00${tzOffset}`, timeZone: ianaTz };
          endObj = { dateTime: `${endDateYmd}T${eHH}:00${tzOffset}`, timeZone: ianaTz };
          rrule = `RRULE:FREQ=WEEKLY;BYDAY=${byDayStr};UNTIL=${untilCompact}T235959Z`;
        } else {
          const nextDay = ymdFromDate(addDays(parseYmd(firstMatch), 1));
          startObj = { date: firstMatch };
          endObj = { date: nextDay };
          rrule = `RRULE:FREQ=WEEKLY;BYDAY=${byDayStr};UNTIL=${untilCompact}`;
        }

        const body = {
          summary: `🔁 ${cleanTitle}`,
          description: `[SecondBrain Routine:${doc.id}]${primaryNa ? `\n▶ 다음 행동: ${primaryNa}` : ''}\n(1개월 단위 자동 등록: ${startBaseYmd} ~ ${winEndYmd})`,
          start: startObj,
          end: endObj,
          recurrence: [rrule],
          extendedProperties: {
            private: {
              sbRoutineId: String(doc.id),
              sbRoutineUntil: winEndYmd
            }
          }
        };

        const created = await gcalFetch(GCAL_API_BASE, token, {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify(body)
        });
        doc.routine.calendarSyncedUntil = winEndYmd;
        if (!Array.isArray(doc.routine.gcalSeriesIds)) doc.routine.gcalSeriesIds = [];
        if (created?.id) doc.routine.gcalSeriesIds.push(created.id);
        Store.touchNode(doc);
        syncedCount += 1;
      }

      if (syncedCount > 0) Store.persistFS();
      return { ok: true, syncedCount, skippedCount };
    }

    async function syncRoutinesToGoogleCalendar({ interactive = true, targetDoc = null, showToast = true, force = false } = {}) {
      try {
        let token = await ensureCalendarToken(false).catch(() => '');
        if (!token && interactive) token = await ensureCalendarToken(true);
        if (!token) {
          if (showToast) hooks.showToast?.('⚠️ Google Calendar 연결이 필요합니다. 먼저 Google 로그인해 주세요.');
          return { ok: false, syncedCount: 0 };
        }
        const res = await syncRoutinesToGoogleCalendarInternal(token, { targetDoc, force });
        if (showToast) {
          if (res.syncedCount > 0) {
            hooks.showToast?.(`📅 루틴 ${res.syncedCount}건을 Google 캘린더에 1개월(30일) 단위로 반영했습니다.`);
          } else {
            hooks.showToast?.('✅ 모든 루틴이 이미 향후 1개월 Google 캘린더에 반영되어 있습니다.');
          }
        }
        return res;
      } catch (err) {
        if (showToast) hooks.showToast?.(`⚠️ 루틴 캘린더 반영 실패: ${err?.message || err}`);
        return { ok: false, error: err };
      }
    }
    let sidebarWidthPx = (() => {
      try {
        const v = Number(localStorage.getItem(SIDEBAR_WIDTH_KEY));
        if (Number.isFinite(v) && v >= 200 && v <= 520) return v;
      } catch (_) {}
      return 276;
    })();

    function diffDaysYmd(aYmd, bYmd) {
      const a = parseYmd(aYmd);
      const b = parseYmd(bYmd);
      return Math.round((b.getTime() - a.getTime()) / 86400000);
    }

    function minutesToHHMM(mins) {
      const clamped = Math.max(0, Math.min(23 * 60 + 55, Math.round(mins)));
      return `${String(Math.floor(clamped / 60)).padStart(2, '0')}:${String(clamped % 60).padStart(2, '0')}`;
    }

    function renderInboxDraggablePanelHtml() {
      const docs = typeof hooks.getAllVisibleDocs === 'function' ? hooks.getAllVisibleDocs() : [];
      const openTasks = docs
        .filter((d) => !d.completed && (Store.getCardRole(d) === 'T' || Store.getCardRole(d) === 'M' || !d.startDate))
        .sort((a, b) => (a.startDate ? 1 : 0) - (b.startDate ? 1 : 0))
        .slice(0, 20);
      return `
        <div class="gcal-inbox-drag">
          <div class="gcal-layers-title">📥 수신함 할일 <small style="font-weight:500; opacity:0.75;">(클릭: 속성 · 드래그: 배치)</small></div>
          <div class="gcal-inbox-drag-list">
            ${openTasks.length === 0
              ? `<div class="sb-muted-sm" style="padding:4px;">배치할 미완료 할일이 없습니다.</div>`
              : openTasks.map((d) => {
                  const role = Store.getCardRole(d);
                  const rels = Store.getRelationsForNode(d.id);
                  const proj = (rels.projects || [])[0]?.node || null;
                  const projBadge = proj ? `${Store.getParaCode(proj)} ${proj.name}` : '수신함';
                  const cleanName = String(d.name || '').replace(/\.md$/i, '');
                  return `
                    <div class="gcal-inbox-chip" draggable="true" data-gcal-drag-doc="${esc(d.id)}" data-gcal-inbox-doc="${esc(d.id)}" title="${esc(cleanName)} · [${esc(projBadge)}] — 클릭하여 카드 속성 보기 · 캘린더로 드래그하여 배치">
                      <div class="gcal-inbox-chip-top">
                        <span class="gcal-inbox-chip-grip">⋮⋮</span>
                        <span class="sb-role-pill-xs is-role-${role.toLowerCase()}">${esc(role)}</span>
                        <span class="gcal-inbox-chip-name">${esc(cleanName)}</span>
                      </div>
                      <div class="gcal-inbox-chip-meta">
                        <span class="gcal-inbox-chip-proj">${esc(projBadge)}</span>
                        ${d.startDate ? `<span class="gcal-inbox-chip-date">${esc(d.startDate.slice(5).replace('-', '/'))}</span>` : `<span class="gcal-inbox-chip-date is-unsched">미배정</span>`}
                      </div>
                    </div>
                  `;
                }).join('')}
          </div>
        </div>
      `;
    }

    function getProjectColor(projId, idxFallback = 0) {
      if (!projId) return '#1a73e8';
      const projs = Store.getParaEntities('project', { onlyActive: true });
      const idx = projs.findIndex((p) => p.id === projId);
      const ent = idx >= 0 ? projs[idx] : null;
      if (ent?.lifeGoalId) {
        const lg = Store.getLifeGoalById?.(ent.lifeGoalId);
        if (lg?.color) return lg.color;
      }
      return GCAL_COLORS[(idx >= 0 ? idx : idxFallback) % GCAL_COLORS.length];
    }

    // Collect unified events from Second Brain docs + life schedules
    function collectEventsForRange(rangeStartYmd, rangeEndYmd) {
      const todayYmd = hooks.getTodayYMD();
      const events = [];
      const docs = typeof hooks.getAllVisibleDocs === 'function' ? hooks.getAllVisibleDocs() : [];
      const { map: activeProjMap, roots: l1Roots } = getL1ProjectFilterOptions();
      const l1ColorById = new Map(l1Roots.map((r) => [r.id, r.color]));
      const resolveDocL1 = (doc) => {
        const rels = Store.getRelationsForNode(doc.id);
        const linked = (rels.projects || []).map((x) => x?.node).filter((p) => p && p.type === 'para-entity');
        if (linked.length === 0) return { primaryProj: null, l1Proj: null, l1Ids: new Set() };
        const l1Ids = new Set();
        let firstL1 = null;
        linked.forEach((p) => {
          const pInMap = activeProjMap.get(p.id) || p;
          const l1 = global.BrainViewEngine?.getL1ProjectForProject
            ? global.BrainViewEngine.getL1ProjectForProject(pInMap, activeProjMap)
            : pInMap;
          if (l1) {
            l1Ids.add(l1.id);
            if (!firstL1) firstL1 = l1;
          }
        });
        return { primaryProj: linked[0], l1Proj: firstL1, l1Ids };
      };
      const matchesCalL1Filter = (l1Ids) => {
        if (!calL1FilterId) return true;
        if (calL1FilterId === '__UNASSIGNED__') return !l1Ids || l1Ids.size === 0;
        return Boolean(l1Ids && l1Ids.has(calL1FilterId));
      };

      docs.forEach((doc) => {
        const { primaryProj, l1Proj, l1Ids } = resolveDocL1(doc);
        if (!matchesCalL1Filter(l1Ids)) return;

        // 루틴 카드는 별도 1개월 반복 블록으로 캘린더에 표시
        if (global.BrainViewEngine?.isRoutineEnabled?.(doc)) {
          const days = global.BrainViewEngine.normalizeRoutineDays(doc.routine.days);
          const untilYmd = doc.routine.calendarSyncedUntil || ymdFromDate(addDays(parseYmd(todayYmd), 30));
          const effStart = rangeStartYmd;
          const effEnd = rangeEndYmd <= untilYmd ? rangeEndYmd : untilYmd;
          if (effStart <= effEnd) {
            const sObj = parseYmd(effStart);
            const eObj = parseYmd(effEnd);
            const startMin = parseHHMMToMinutes(doc.routine.time || doc.startTime || doc.coreTime || '');
            const isTimed = startMin !== null;
            const durMins = Math.max(15, Number(doc.estimatedMinutes || 30));
            const endMin = isTimed ? Math.min(24 * 60, startMin + durMins) : null;
            const cleanName = String(doc.name || '').replace(/\.md$/i, '');
            const rColor = l1Proj ? (l1ColorById.get(l1Proj.id) || '#059669') : '#059669';
            for (let cur = new Date(sObj); cur <= eObj; cur = addDays(cur, 1)) {
              if (!days.includes(cur.getDay())) continue;
              const dYmd = ymdFromDate(cur);
              const isDoneDay = global.BrainViewEngine.isRoutineCheckedOnDate(doc, dYmd);
              events.push({
                id: `routine:${doc.id}:${dYmd}`,
                kind: 'doc',
                doc,
                title: `🔁 ${isDoneDay ? '✓ ' : ''}${cleanName}`,
                startYmd: dYmd,
                endYmd: dYmd,
                isAllDay: !isTimed,
                startMin,
                endMin,
                color: isDoneDay ? '#64748b' : rColor,
                isOverdue: false,
                completed: isDoneDay,
                projLabel: l1Proj ? `🔁 ${l1Proj.name}` : '🔁 루틴'
              });
            }
          }
          return;
        }

        // 보기 설정 (할일 / 노트 표시 여부) 적용
        const role = Store.getCardRole(doc);
        let roleVis = { showTask: true, showMemo: false };
        try {
          const rvRaw = localStorage.getItem('brainOS_gcal_view_roles_v1');
          if (rvRaw) {
            const rv = JSON.parse(rvRaw);
            roleVis = { showTask: rv.showTask !== false, showMemo: Boolean(rv.showMemo) };
          }
        } catch (_) {}
        const isNoteLike = role === 'N' || role === 'S' || role === 'R';
        if (isNoteLike && !roleVis.showMemo) return;
        if (!isNoteLike && !roleVis.showTask) return;

        const s = doc.startDate || doc.endDate || '';
        const e = doc.endDate || doc.startDate || '';
        if (!s || !e) return;
        const startYmd = s <= e ? s : e;
        const endYmd = s <= e ? e : s;
        if (endYmd < rangeStartYmd || startYmd > rangeEndYmd) return;

        const isOverdue = !doc.completed && endYmd < todayYmd;

        const layerKey = isOverdue
          ? 'layer:overdue'
          : (role === 'M'
            ? 'layer:milestone'
            : (primaryProj ? `proj:${primaryProj.id}` : 'layer:unassigned'));

        if (hiddenLayers.has(layerKey)) return;

        const startMin = parseHHMMToMinutes(doc.startTime || doc.coreTime || '');
        const endMinRaw = parseHHMMToMinutes(doc.endTime || '');
        const isTimed = startMin !== null && startYmd === endYmd;
        const hasLocation = Boolean(
          global.BrainRouteWidget?.extractLocationFromDoc
            ? global.BrainRouteWidget.extractLocationFromDoc(doc)
            : (doc.location || /!\[([^\]]+)\](?!\()/.test(String(doc.name || '') + '\n' + String(doc.summary || '')))
        );

        let color = '#1a73e8';
        if (doc.completed) color = '#64748b';
        else if (hasLocation) color = '#dc2626'; // 장소 태그가 있는 할일/일정: 빨간색
        else if (isOverdue) color = '#d93025'; // Google Calendar Tomato Red
        else if (role === 'M') color = '#e37400'; // Milestone Amber
        else if (l1Proj) color = l1ColorById.get(l1Proj.id) || getProjectColor(primaryProj.id);
        else if (primaryProj) color = getProjectColor(primaryProj.id);
        const endMin = isTimed
          ? (endMinRaw !== null && endMinRaw > startMin ? endMinRaw : Math.min(24 * 60, startMin + 60))
          : null;

        events.push({
          id: `doc:${doc.id}`,
          kind: 'doc',
          doc,
          title: (role === 'M' ? '◆ ' : (doc.completed ? '✓ ' : '')) + String(doc.name || '').replace(/\.md$/i, ''),
          startYmd,
          endYmd,
          isAllDay: !isTimed,
          startMin,
          endMin,
          color,
          isOverdue,
          completed: Boolean(doc.completed),
          projLabel: primaryProj ? `${Store.getParaCode(primaryProj)} ${primaryProj.name}` : ''
        });
      });

      // Also include life schedules (dfp.schedules)
      if (!hiddenLayers.has('layer:life') && (!calL1FilterId || calL1FilterId === '__UNASSIGNED__')) {
        const dfp = hooks.loadDfpState?.() || {};
        const schedules = Array.isArray(dfp.schedules) ? dfp.schedules : [];
        const startObj = parseYmd(rangeStartYmd);
        const endObj = parseYmd(rangeEndYmd);
        for (let d = new Date(startObj); d <= endObj; d = addDays(d, 1)) {
          const dYmd = ymdFromDate(d);
          const wd = d.getDay();
          schedules.forEach((sc) => {
            const match = sc.type === 'recurring'
              ? Array.isArray(sc.weekdays) && sc.weekdays.includes(wd)
              : sc.date === dYmd;
            if (!match) return;
            const tMin = parseHHMMToMinutes(sc.time || '09:00');
            if (tMin === null) return;
            events.push({
              id: `sched:${sc.id}:${dYmd}`,
              kind: 'schedule',
              sched: sc,
              title: `🚦 ${sc.title || '일정'}`,
              startYmd: dYmd,
              endYmd: dYmd,
              isAllDay: false,
              startMin: tMin,
              endMin: Math.min(24 * 60, tMin + 60),
              color: '#0b8043',
              isOverdue: false,
              completed: false,
              projLabel: '생활 일정'
            });
          });
        }
      }

      return events;
    }

    function renderMiniCalendarHtml(todayYmd) {
      const y = miniMonthDate.getFullYear();
      const m = miniMonthDate.getMonth();
      const firstDay = new Date(y, m, 1);
      const startDow = firstDay.getDay();
      const gridStart = addDays(firstDay, -startDow);
      const cursorYmd = ymdFromDate(cursorDate);

      const cells = [];
      for (let i = 0; i < 42; i++) {
        const d = addDays(gridStart, i);
        const ymd = ymdFromDate(d);
        const isOther = d.getMonth() !== m;
        const isToday = ymd === todayYmd;
        const isSel = ymd === cursorYmd;
        cells.push(`
          <button type="button" class="gcal-mini-cell${isOther ? ' is-other' : ''}${isToday ? ' is-today' : ''}${isSel && !isToday ? ' is-selected' : ''}" data-gcal-jump="${ymd}">
            ${d.getDate()}
          </button>
        `);
      }

      return `
        <div class="gcal-mini">
          <div class="gcal-mini-head">
            <span class="gcal-mini-title">${y}년 ${m + 1}월</span>
            <div class="gcal-mini-nav">
              <button type="button" class="gcal-icon-btn-sm" data-gcal-mini="-1" title="이전 달">‹</button>
              <button type="button" class="gcal-icon-btn-sm" data-gcal-mini="1" title="다음 달">›</button>
            </div>
          </div>
          <div class="gcal-mini-dows">${DAY_KO.map((w) => `<span>${w}</span>`).join('')}</div>
          <div class="gcal-mini-grid">${cells.join('')}</div>
        </div>
      `;
    }

    function renderLayersHtml() {
      const projects = Store.getParaEntities('project', { onlyActive: true });
      const items = [
        { key: 'layer:unassigned', label: '수신함 · 일반 할일', color: '#1a73e8' },
        { key: 'layer:overdue', label: '⚠️ 기간지남 미완료', color: '#d93025' },
        { key: 'layer:milestone', label: '◆ 마일스톤', color: '#e37400' },
        { key: 'layer:life', label: '🚦 생활 일정 (신호등)', color: '#0b8043' },
        ...projects.map((p, idx) => ({
          key: `proj:${p.id}`,
          label: `${Store.getParaCode(p)} ${p.name}`,
          color: getProjectColor(p.id, idx)
        }))
      ];

      return `
        <div class="gcal-layers">
          <div class="gcal-layers-title">내 캘린더</div>
          ${items.map((it) => {
            const checked = !hiddenLayers.has(it.key);
            return `
              <label class="gcal-layer-row">
                <input type="checkbox" class="gcal-layer-chk" data-gcal-layer="${esc(it.key)}" ${checked ? 'checked' : ''} style="accent-color:${esc(it.color)};">
                <span class="gcal-layer-name">${esc(it.label)}</span>
              </label>
            `;
          }).join('')}
        </div>
      `;
    }

    // ---- Month View (Google Calendar 7-Col Block Grid with Multi-Day Spanning Pills) ----
    function renderMonthViewHtml(todayYmd) {
      const y = cursorDate.getFullYear();
      const m = cursorDate.getMonth();
      const firstOfMonth = new Date(y, m, 1);
      const gridStart = addDays(firstOfMonth, -firstOfMonth.getDay());
      const gridEnd = addDays(gridStart, 41);
      const events = collectEventsForRange(ymdFromDate(gridStart), ymdFromDate(gridEnd));

      const weeksHtml = [];
      for (let w = 0; w < 6; w++) {
        const weekDays = [];
        for (let d = 0; d < 7; d++) weekDays.push(addDays(gridStart, w * 7 + d));
        const wStartYmd = ymdFromDate(weekDays[0]);
        const wEndYmd = ymdFromDate(weekDays[6]);

        // Filter events touching this week & pack into rows (Google Calendar style multi-day bars!)
        const weekEvs = events
          .filter((ev) => ev.endYmd >= wStartYmd && ev.startYmd <= wEndYmd)
          .map((ev) => {
            const cStart = ev.startYmd < wStartYmd ? wStartYmd : ev.startYmd;
            const cEnd = ev.endYmd > wEndYmd ? wEndYmd : ev.endYmd;
            const colStart = weekDays.findIndex((dd) => ymdFromDate(dd) === cStart);
            const colEnd = weekDays.findIndex((dd) => ymdFromDate(dd) === cEnd);
            return { ...ev, colStart: Math.max(0, colStart), colEnd: Math.max(0, colEnd), span: Math.max(1, colEnd - colStart + 1) };
          })
          .sort((a, b) => (b.span - a.span) || (a.colStart - b.colStart) || ((a.startMin ?? -1) - (b.startMin ?? -1)));

        const tracks = []; // Array of boolean[7]
        const placed = [];
        weekEvs.forEach((ev) => {
          let trackIdx = -1;
          for (let t = 0; t < tracks.length; t++) {
            let free = true;
            for (let c = ev.colStart; c <= ev.colEnd; c++) {
              if (tracks[t][c]) { free = false; break; }
            }
            if (free) { trackIdx = t; break; }
          }
          if (trackIdx === -1) {
            trackIdx = tracks.length;
            tracks.push(Array(7).fill(false));
          }
          for (let c = ev.colStart; c <= ev.colEnd; c++) tracks[trackIdx][c] = true;
          placed.push({ ...ev, trackIdx });
        });

        const maxVisibleTracks = 4;
        const barsHtml = placed
          .filter((ev) => ev.trackIdx < maxVisibleTracks)
          .map((ev) => {
            const leftPct = (ev.colStart / 7) * 100;
            const widthPct = (ev.span / 7) * 100;
            const topPx = 28 + ev.trackIdx * 23;
            const timePrefix = !ev.isAllDay && ev.startMin !== null
              ? `${String(Math.floor(ev.startMin / 60)).padStart(2, '0')}:${String(ev.startMin % 60).padStart(2, '0')} `
              : '';
            return `
              <button type="button" class="gcal-m-bar${ev.completed ? ' is-done' : ''}${ev.isAllDay ? ' is-solid' : ' is-timed'}"
                ${ev.kind === 'doc' ? `draggable="true" data-gcal-drag-doc="${esc(ev.doc.id)}"` : ''}
                data-gcal-ev="${esc(ev.id)}"
                style="left:calc(${leftPct}% + 2px); width:calc(${widthPct}% - 5px); top:${topPx}px; --ev-color:${esc(ev.color)};"
                title="${esc(ev.title)}${ev.projLabel ? ` (${ev.projLabel})` : ''} — 드래그하여 날짜 이동">
                ${!ev.isAllDay ? `<span class="gcal-dot" style="background:${esc(ev.color)};"></span>` : ''}
                <span class="gcal-bar-txt">${esc(timePrefix + ev.title)}</span>
              </button>
            `;
          }).join('');

        const overflowByCol = Array(7).fill(0);
        placed.filter((ev) => ev.trackIdx >= maxVisibleTracks).forEach((ev) => {
          for (let c = ev.colStart; c <= ev.colEnd; c++) overflowByCol[c]++;
        });

        const MARK_META = {
          holiday: { icon: '🔴', defaultLabel: '공휴일', cls: 'is-mark-holiday' },
          anniversary: { icon: '🎉', defaultLabel: '기념일', cls: 'is-mark-anniversary' },
          leave: { icon: '🏖️', defaultLabel: '연차', cls: 'is-mark-leave' },
          event: { icon: '⭐', defaultLabel: '이벤트', cls: 'is-mark-event' }
        };

        weeksHtml.push(`
          <div class="gcal-m-week">
            <div class="gcal-m-cells">
              ${weekDays.map((d, ci) => {
                const ymd = ymdFromDate(d);
                const isToday = ymd === todayYmd;
                const isOther = d.getMonth() !== m;
                const dow = d.getDay();
                const dayLabel = d.getDate() === 1 ? `${d.getMonth() + 1}월 1일` : `${d.getDate()}`;
                const mark = Store.getCalendarDateMark ? Store.getCalendarDateMark(ymd) : null;
                const mMeta = mark && MARK_META[mark.type] ? MARK_META[mark.type] : null;
                const markPill = mMeta
                  ? `<span class="gcal-m-mark-pill ${mMeta.cls}" title="${esc(mark.label || mMeta.defaultLabel)} (우클릭: 변경/해제)">${mMeta.icon} ${esc(mark.label || mMeta.defaultLabel)}</span>`
                  : '';
                return `
                  <div class="gcal-m-cell${isOther ? ' is-other' : ''}${dow === 0 ? ' is-sun' : (dow === 6 ? ' is-sat' : '')}${mMeta ? ` ${mMeta.cls}` : ''}" data-gcal-slot-date="${ymd}" title="우클릭: 공휴일·기념일·연차·이벤트 지정">
                    <div class="gcal-m-dayhead">
                      <span class="gcal-m-daynum${isToday ? ' is-today' : ''}${dow === 0 || mark?.type === 'holiday' ? ' is-holiday-num' : (dow === 6 ? ' is-sat-num' : '')}">${dayLabel}</span>
                      ${markPill}
                    </div>
                    ${overflowByCol[ci] > 0 ? `<div class="gcal-m-more">+${overflowByCol[ci]}개 더보기</div>` : ''}
                  </div>
                `;
              }).join('')}
            </div>
            <div class="gcal-m-bars-layer">${barsHtml}</div>
          </div>
        `);
      }

      return `
        <div class="gcal-month-wrap">
          <div class="gcal-m-dow-row">${DAY_KO.map((w, idx) => `<div class="gcal-m-dow${idx === 0 ? ' is-sun' : (idx === 6 ? ' is-sat' : '')}">${w}</div>`).join('')}</div>
          <div class="gcal-m-body">${weeksHtml.join('')}</div>
        </div>
      `;
    }

    // ---- Week & Day Views (Google Calendar Hourly Time Grid + All-Day Spanning Strip + Red Now Line) ----
    function renderTimeGridHtml(days, todayYmd) {
      const colCount = days.length;
      const startYmd = ymdFromDate(days[0]);
      const endYmd = ymdFromDate(days[colCount - 1]);
      const events = collectEventsForRange(startYmd, endYmd);

      const allDayEvs = events
        .filter((ev) => ev.isAllDay)
        .map((ev) => {
          const cStart = ev.startYmd < startYmd ? startYmd : ev.startYmd;
          const cEnd = ev.endYmd > endYmd ? endYmd : ev.endYmd;
          const colStart = days.findIndex((dd) => ymdFromDate(dd) === cStart);
          const colEnd = days.findIndex((dd) => ymdFromDate(dd) === cEnd);
          return { ...ev, colStart: Math.max(0, colStart), colEnd: Math.max(0, colEnd), span: Math.max(1, colEnd - colStart + 1) };
        })
        .sort((a, b) => (b.span - a.span) || (a.colStart - b.colStart));

      // Pack all-day multi-day bars into tracks
      const adTracks = [];
      const adPlaced = [];
      allDayEvs.forEach((ev) => {
        let tIdx = -1;
        for (let t = 0; t < adTracks.length; t++) {
          let ok = true;
          for (let c = ev.colStart; c <= ev.colEnd; c++) if (adTracks[t][c]) { ok = false; break; }
          if (ok) { tIdx = t; break; }
        }
        if (tIdx === -1) { tIdx = adTracks.length; adTracks.push(Array(colCount).fill(false)); }
        for (let c = ev.colStart; c <= ev.colEnd; c++) adTracks[tIdx][c] = true;
        adPlaced.push({ ...ev, tIdx });
      });

      const adHeight = Math.max(30, adTracks.length * 24 + 8);
      const adBarsHtml = adPlaced.map((ev) => {
        const leftPct = (ev.colStart / colCount) * 100;
        const widthPct = (ev.span / colCount) * 100;
        const topPx = 4 + ev.tIdx * 24;
        return `
          <div role="button" tabindex="0" class="gcal-ad-bar${ev.completed ? ' is-done' : ''}"
            ${ev.kind === 'doc' ? `draggable="true" data-gcal-drag-doc="${esc(ev.doc.id)}"` : ''}
            data-gcal-ev="${esc(ev.id)}"
            style="left:calc(${leftPct}% + 2px); width:calc(${widthPct}% - 5px); top:${topPx}px; background:${esc(ev.color)};"
            title="${esc(ev.title)}${ev.projLabel ? ` (${ev.projLabel})` : ''} — 아래 시간표로 드래그하여 시간 배치">
            ${ev.kind === 'doc' ? '<span class="gcal-ad-grip">⋮⋮</span>' : ''}<span class="gcal-ad-txt">${esc(ev.title)}</span>
          </div>
        `;
      }).join('');

      const hourHeight = 48; // 48px per hour
      const now = new Date();
      const nowMinutes = now.getHours() * 60 + now.getMinutes();
      const nowTopPx = (nowMinutes / 60) * hourHeight;

      const hoursGutterHtml = Array.from({ length: 24 }, (_, h) => `
        <div class="gcal-t-gutter-slot" style="height:${hourHeight}px;">
          <span>${formatHourLabel(h)}</span>
        </div>
      `).join('');

      const dayColsHtml = days.map((d) => {
        const dYmd = ymdFromDate(d);
        const isToday = dYmd === todayYmd;
        const dayTimed = events
          .filter((ev) => !ev.isAllDay && ev.startYmd === dYmd)
          .sort((a, b) => (a.startMin - b.startMin) || ((b.endMin - b.startMin) - (a.endMin - a.startMin)));

        // Simple overlap column packing
        const lanes = [];
        const laidOut = dayTimed.map((ev) => {
          let lane = lanes.findIndex((endM) => endM <= ev.startMin);
          if (lane === -1) { lane = lanes.length; lanes.push(ev.endMin); }
          else lanes[lane] = ev.endMin;
          return { ...ev, lane };
        });
        const totalLanes = Math.max(1, lanes.length);

        const blocksHtml = laidOut.map((ev) => {
          const top = (ev.startMin / 60) * hourHeight;
          const height = Math.max(22, ((ev.endMin - ev.startMin) / 60) * hourHeight - 2);
          const wPct = 100 / totalLanes;
          const lPct = ev.lane * wPct;
          const sH = `${String(Math.floor(ev.startMin / 60)).padStart(2, '0')}:${String(ev.startMin % 60).padStart(2, '0')}`;
          const eH = `${String(Math.floor(ev.endMin / 60)).padStart(2, '0')}:${String(ev.endMin % 60).padStart(2, '0')}`;
          return `
            <div class="gcal-t-block${ev.completed ? ' is-done' : ''}"
              ${ev.kind === 'doc' ? `draggable="true" data-gcal-drag-doc="${esc(ev.doc.id)}"` : ''}
              data-gcal-ev="${esc(ev.id)}"
              data-start-min="${ev.startMin}"
              data-end-min="${ev.endMin}"
              style="top:${top}px; height:${height}px; left:calc(${lPct}% + 2px); width:calc(${wPct}% - 5px); background:${esc(ev.color)};"
              title="${esc(ev.title)} (${sH}~${eH}) — 드래그하여 이동 · 하단 경계 드래그로 시간 늘리기">
              <div class="gcal-t-block-title">${esc(ev.title)}</div>
              <div class="gcal-t-block-time">${sH} – ${eH}</div>
              ${ev.kind === 'doc' ? `<div class="gcal-t-resize-handle" data-gcal-resize-doc="${esc(ev.doc.id)}" title="아래·위로 드래그해 시간 블록 늘리기/줄이기"></div>` : ''}
            </div>
          `;
        }).join('');

        const slotsHtml = Array.from({ length: 24 }, (_, h) => {
          const hh = `${String(h).padStart(2, '0')}:00`;
          return `<div class="gcal-t-hour-cell" style="height:${hourHeight}px;" data-gcal-slot-date="${dYmd}" data-gcal-slot-time="${hh}"></div>`;
        }).join('');

        return `
          <div class="gcal-t-col${isToday ? ' is-today' : ''}">
            ${slotsHtml}
            <div class="gcal-t-events-layer">${blocksHtml}</div>
            ${isToday ? `<div class="gcal-now-line" style="top:${nowTopPx}px;"><span class="gcal-now-dot"></span></div>` : ''}
          </div>
        `;
      }).join('');

      return `
        <div class="gcal-timegrid-wrap">
          <div class="gcal-tg-header" id="gcal-tg-header">
            <div class="gcal-tg-tz">GMT+09</div>
            <div class="gcal-tg-days-head" style="grid-template-columns:repeat(${colCount}, minmax(0, 1fr));">
              ${days.map((d) => {
                const ymd = ymdFromDate(d);
                const isToday = ymd === todayYmd;
                return `
                  <div class="gcal-tg-dayhead${isToday ? ' is-today' : ''}">
                    <span class="gcal-tg-dow">${DAY_KO[d.getDay()]}</span>
                    <button type="button" class="gcal-tg-datecircle${isToday ? ' is-today' : ''}" data-gcal-day-focus="${ymd}">${d.getDate()}</button>
                  </div>
                `;
              }).join('')}
            </div>
          </div>

          <div class="gcal-tg-allday-row" id="gcal-tg-allday-row">
            <div class="gcal-tg-ad-lbl">종일</div>
            <div class="gcal-tg-ad-grid" style="min-height:${adHeight}px; grid-template-columns:repeat(${colCount}, minmax(0, 1fr));">
              ${days.map((d) => `<div class="gcal-tg-ad-cell" data-gcal-slot-date="${ymdFromDate(d)}" data-gcal-allday="1"></div>`).join('')}
              <div class="gcal-tg-ad-bars">${adBarsHtml}</div>
            </div>
          </div>

          <div class="gcal-tg-scroll" id="gcal-tg-scroll">
            <div class="gcal-tg-body">
              <div class="gcal-t-gutter">${hoursGutterHtml}</div>
              <div class="gcal-t-cols" style="grid-template-columns:repeat(${colCount}, minmax(0, 1fr));">${dayColsHtml}</div>
            </div>
          </div>
        </div>
      `;
    }

    function renderQuickAddPopoverHtml() {
      if (!quickAddState) return '';
      const projects = Store.getParaEntities('project', { onlyActive: true });
      return `
        <div class="gcal-qadd-backdrop" id="gcal-qadd-backdrop">
          <form class="gcal-qadd-card" id="gcal-qadd-form">
            <div class="gcal-qadd-head">
              <span>📅 새 할일 · 일정 추가</span>
              <button type="button" class="gcal-icon-btn-sm" id="gcal-qadd-close">✕</button>
            </div>
            <input type="text" id="gcal-qa-title" class="gcal-qa-title-inp" placeholder="제목 및 시간 추가" required autofocus>
            <div class="gcal-qa-row">
              <label>시작일 <input type="date" id="gcal-qa-start" value="${esc(quickAddState.date)}"></label>
              <label>종료일 <input type="date" id="gcal-qa-end" value="${esc(quickAddState.endDate || quickAddState.date)}"></label>
            </div>
            <div class="gcal-qa-row">
              <label>시작 시간 <input type="time" id="gcal-qa-stime" value="${esc(quickAddState.startTime || '')}"></label>
              <label>종료 시간 <input type="time" id="gcal-qa-etime" value="${esc(quickAddState.endTime || '')}"></label>
            </div>
            <div class="gcal-qa-row">
              <label style="flex:1; width:100%;">📍 장소 (구글 캘린더 · 오늘 일정 루트 연동)
                <input type="text" id="gcal-qa-location" placeholder="예: 서울역, 강남역, 도로명 주소 (입력 시 오늘 루트 자동 반영)">
              </label>
            </div>
            <div class="gcal-qa-row">
              <label>유형
                <select id="gcal-qa-role">
                  <option value="T" selected>T 할일</option>
                  <option value="M">◆ M 마일스톤</option>
                  <option value="S">S 자료</option>
                </select>
              </label>
              <label>소속 프로젝트
                <select id="gcal-qa-proj">
                  <option value="">미지정 (수신함)</option>
                  ${projects.map((p) => `<option value="${esc(p.id)}">${esc(Store.getParaCode(p))} ${esc(p.name)}</option>`).join('')}
                </select>
              </label>
            </div>
            <div class="gcal-qa-row" style="gap:14px;">
              <label class="sb-check-inline" style="font-size:0.78rem;">
                <input type="checkbox" id="gcal-qa-core">
                <span>⭐ 오늘의 핵심에 표시</span>
              </label>
              <label class="sb-check-inline" style="font-size:0.78rem;">
                <input type="checkbox" id="gcal-qa-schedule" ${quickAddState.startTime ? 'checked' : ''}>
                <span>📅 일정(스케줄) 태그 (신호등 연동)</span>
              </label>
            </div>
            <div class="gcal-qadd-foot">
              <button type="button" class="sb-btn-subtle" id="gcal-qadd-cancel">취소</button>
              <button type="submit" class="gcal-save-btn">저장</button>
            </div>
          </form>
        </div>
      `;
    }

    function getHeaderDateTitle() {
      const y = cursorDate.getFullYear();
      const m = cursorDate.getMonth() + 1;
      const d = cursorDate.getDate();
      if (viewMode === 'month') return `${y}년 ${m}월`;
      if (viewMode === 'day') return `${y}년 ${m}월 ${d}일 (${DAY_KO[cursorDate.getDay()]})`;
      if (viewMode === '3day') {
        const end3 = addDays(cursorDate, 2);
        return `${y}년 ${m}월 ${d}일 – ${end3.getMonth() + 1}월 ${end3.getDate()}일`;
      }
      const weekStart = addDays(cursorDate, -cursorDate.getDay());
      const weekEnd = addDays(weekStart, 6);
      if (weekStart.getMonth() === weekEnd.getMonth()) {
        return `${weekStart.getFullYear()}년 ${weekStart.getMonth() + 1}월 ${weekStart.getDate()}일 – ${weekEnd.getDate()}일`;
      }
      return `${weekStart.getFullYear()}년 ${weekStart.getMonth() + 1}월 ${weekStart.getDate()}일 – ${weekEnd.getMonth() + 1}월 ${weekEnd.getDate()}일`;
    }

    function renderCalendarView(canvas) {
      if (!canvas) return;
      const todayYmd = hooks.getTodayYMD();

      let mainGridHtml = '';
      if (viewMode === 'month') {
        mainGridHtml = renderMonthViewHtml(todayYmd);
      } else if (viewMode === 'day') {
        mainGridHtml = renderTimeGridHtml([cursorDate], todayYmd);
      } else if (viewMode === '3day') {
        mainGridHtml = renderTimeGridHtml([cursorDate, addDays(cursorDate, 1), addDays(cursorDate, 2)], todayYmd);
      } else {
        const weekStart = addDays(cursorDate, -cursorDate.getDay());
        const days = Array.from({ length: 7 }, (_, i) => addDays(weekStart, i));
        mainGridHtml = renderTimeGridHtml(days, todayYmd);
      }

      canvas.innerHTML = `
        <div class="gcal-shell">
          <header class="gcal-topbar">
            <div class="gcal-topbar-left">
              ${typeof hooks.onBackHome === 'function' ? `<button type="button" class="gcal-today-btn" id="gcal-btn-home" title="홈 대시보드로 돌아가기">← 홈</button>` : ''}
              <span class="gcal-brand-badge">📅</span>
              <span class="gcal-brand-txt">캘린더</span>
              <button type="button" class="gcal-today-btn" id="gcal-btn-today">오늘</button>
              <div class="gcal-nav-arrows">
                <button type="button" class="gcal-icon-btn" id="gcal-btn-prev" title="이전">‹</button>
                <button type="button" class="gcal-icon-btn" id="gcal-btn-next" title="다음">›</button>
              </div>
              <h2 class="gcal-date-title">${esc(getHeaderDateTitle())}</h2>
            </div>
            <div class="gcal-topbar-right">
              ${renderCalL1FilterSelectHtml('gcal-l1-filter-full')}
              <button type="button" class="gcal-today-btn" id="gcal-btn-sync-2way" title="구글 캘린더와 내 일정 양방향 동기화 (받기 + 보내기)">🔄 구글 동기화</button>
              <button type="button" class="gcal-today-btn" id="gcal-btn-sync-tasks" title="Google Tasks와 내 할일 양방향 동기화 (받기 + 보내기)">✅ 태스크 동기화</button>
              <div class="gcal-view-switch">
                <button type="button" class="gcal-vbtn${viewMode === 'day' ? ' active' : ''}" data-gcal-mode="day">일</button>
                <button type="button" class="gcal-vbtn${viewMode === '3day' ? ' active' : ''}" data-gcal-mode="3day">3일</button>
                <button type="button" class="gcal-vbtn${viewMode === 'week' ? ' active' : ''}" data-gcal-mode="week">7일</button>
                <button type="button" class="gcal-vbtn${viewMode === 'month' ? ' active' : ''}" data-gcal-mode="month">월</button>
              </div>
              <button type="button" class="gcal-create-pill" id="gcal-btn-create">＋ 일정 만들기</button>
            </div>
          </header>

          <div class="gcal-body-split">
            <aside class="gcal-sidebar" id="gcal-sidebar" style="width:${sidebarWidthPx}px;">
              ${renderMiniCalendarHtml(todayYmd)}
              ${renderInboxDraggablePanelHtml()}
              ${renderLayersHtml()}
            </aside>
            <div class="gcal-sidebar-resizer" id="gcal-sidebar-resizer" title="드래그하여 왼쪽 바 크기 조절"></div>
            <div class="gcal-main-area">
              ${mainGridHtml}
            </div>
          </div>
          ${renderQuickAddPopoverHtml()}
        </div>
      `;

      // Left sidebar drag-resizer (persisted in localStorage)
      const sidebarEl = canvas.querySelector('#gcal-sidebar');
      const resizerEl = canvas.querySelector('#gcal-sidebar-resizer');
      if (sidebarEl && resizerEl) {
        resizerEl.addEventListener('mousedown', (e) => {
          e.preventDefault();
          const startX = e.clientX;
          const startW = sidebarEl.getBoundingClientRect().width || sidebarWidthPx;
          resizerEl.classList.add('is-dragging');
          document.body.style.cursor = 'col-resize';
          const onMove = (mv) => {
            const nextW = Math.max(200, Math.min(520, Math.round(startW + (mv.clientX - startX))));
            sidebarWidthPx = nextW;
            sidebarEl.style.width = `${nextW}px`;
          };
          const onUp = () => {
            document.removeEventListener('mousemove', onMove);
            document.removeEventListener('mouseup', onUp);
            resizerEl.classList.remove('is-dragging');
            document.body.style.cursor = '';
            try { localStorage.setItem(SIDEBAR_WIDTH_KEY, String(sidebarWidthPx)); } catch (_) {}
          };
          document.addEventListener('mousemove', onMove);
          document.addEventListener('mouseup', onUp);
        });
      }

      // Month view date cell right-click -> 공휴일 / 기념일 / 연차 / 이벤트 지정 메뉴 (간트차트와 실시간 연동)
      canvas.querySelectorAll('.gcal-m-cell[data-gcal-slot-date]').forEach((cell) => {
        cell.addEventListener('contextmenu', (e) => {
          e.preventDefault();
          e.stopPropagation();
          const ymd = cell.dataset.gcalSlotDate;
          if (!ymd || !Store.setCalendarDateMark) return;
          const oldMenu = document.getElementById('sb-gcal-date-ctx');
          if (oldMenu) oldMenu.remove();
          const curMark = Store.getCalendarDateMark ? Store.getCalendarDateMark(ymd) : null;
          const menu = document.createElement('div');
          menu.id = 'sb-gcal-date-ctx';
          menu.className = 'sb-card-ctx-menu';
          menu.style.cssText = 'position:fixed; z-index:32000; min-width:190px; display:block;';
          const opts = [
            { type: 'holiday', icon: '🔴', label: '공휴일 지정' },
            { type: 'anniversary', icon: '🎉', label: '기념일 지정' },
            { type: 'leave', icon: '🏖️', label: '연차 지정' },
            { type: 'event', icon: '⭐', label: '이벤트 지정' }
          ];
          menu.innerHTML = `
            <div class="sb-ctx-head">📅 ${esc(ymd)} 날짜 표식</div>
            ${opts.map((o) => `
              <button type="button" class="sb-ctx-item${curMark?.type === o.type ? ' is-active' : ''}" data-gcal-mark="${o.type}">${o.icon} ${o.label}</button>
            `).join('')}
            ${curMark && curMark.isCustom ? `
              <div class="sb-ctx-sep"></div>
              <button type="button" class="sb-ctx-item" data-gcal-mark="" style="color:#ef4444;">✕ 지정 해제</button>
            ` : ''}
          `;
          document.body.appendChild(menu);
          const mw = menu.offsetWidth || 195;
          const mh = menu.offsetHeight || 190;
          menu.style.left = `${Math.min(window.innerWidth - mw - 8, Math.max(8, e.clientX))}px`;
          menu.style.top = `${Math.min(window.innerHeight - mh - 8, Math.max(8, e.clientY))}px`;

          const closeMenu = () => { menu.remove(); document.removeEventListener('click', closeMenu); };
          setTimeout(() => document.addEventListener('click', closeMenu), 0);

          menu.querySelectorAll('[data-gcal-mark]').forEach((btn) => {
            btn.addEventListener('click', (ev) => {
              ev.stopPropagation();
              const mType = btn.dataset.gcalMark;
              closeMenu();
              if (!mType) {
                Store.setCalendarDateMark(ymd, null);
                hooks.showToast?.(`📅 ${ymd} 날짜 표식을 해제했습니다.`);
              } else {
                const defNames = { holiday: '공휴일', anniversary: '기념일', leave: '연차', event: '이벤트' };
                const input = prompt(`${ymd} ${defNames[mType]} 이름을 입력하세요 (비워두면 "${defNames[mType]}"):`, curMark?.type === mType ? (curMark.label || '') : '');
                if (input === null) return;
                const finalLabel = input.trim() || defNames[mType];
                Store.setCalendarDateMark(ymd, { type: mType, label: finalLabel });
                hooks.showToast?.(`📅 ${ymd} → [${finalLabel}] 지정됨 (간트차트에도 반영)`);
              }
              renderCalendarView(canvas);
              hooks.onDataChanged?.();
            });
          });
        });
      });

      // Clicking an inbox task chip opens Card Properties Modal (project, role, attributes)
      canvas.querySelectorAll('[data-gcal-inbox-doc]').forEach((chip) => {
        chip.addEventListener('click', (e) => {
          e.stopPropagation();
          const docId = chip.dataset.gcalInboxDoc;
          const doc = Store.findNodeAndParent(docId)?.node;
          if (doc && typeof hooks.openCardProps === 'function') {
            hooks.openCardProps(doc);
          }
        });
      });

      // Exact 0px Alignment Fix: match Day Header & All-Day Row right padding to Time-Grid vertical scrollbar width!
      const tgScroll = canvas.querySelector('#gcal-tg-scroll');
      if (tgScroll) {
        tgScroll.scrollTop = 8 * 48 - 16;
        requestAnimationFrame(() => {
          const sbW = Math.max(0, tgScroll.offsetWidth - tgScroll.clientWidth);
          const hd = canvas.querySelector('#gcal-tg-header');
          const ad = canvas.querySelector('#gcal-tg-allday-row');
          if (hd) hd.style.paddingRight = `${sbW}px`;
          if (ad) ad.style.paddingRight = `${sbW}px`;
        });
      }

      // Drag-and-Drop: Inbox tasks & existing Calendar blocks -> drop onto any Date / All-day / Hourly slot!
      let suppressNextSlotClick = false;
      const HOUR_PX = 48;

      canvas.querySelectorAll('[data-gcal-drag-doc]').forEach((el) => {
        el.addEventListener('dragstart', (e) => {
          if (e.target.closest('.gcal-t-resize-handle')) {
            e.preventDefault();
            return;
          }
          dragDocId = el.dataset.gcalDragDoc;
          el.classList.add('is-dragging');
          e.dataTransfer.effectAllowed = 'move';
          try { e.dataTransfer.setData('text/plain', dragDocId); } catch (_) {}
        });
        el.addEventListener('dragend', () => {
          dragDocId = null;
          canvas.querySelectorAll('.is-dragging, .is-drop-over').forEach((n) => n.classList.remove('is-dragging', 'is-drop-over'));
        });
      });

      // Bottom-edge drag resize on existing time blocks (15-min snap)
      canvas.querySelectorAll('[data-gcal-resize-doc]').forEach((handle) => {
        handle.addEventListener('mousedown', (e) => {
          e.preventDefault();
          e.stopPropagation();
          const docId = handle.dataset.gcalResizeDoc;
          const blockEl = handle.closest('.gcal-t-block');
          const doc = Store.findNodeAndParent(docId)?.node;
          if (!blockEl || !doc) return;

          const startMin = Number(blockEl.dataset.startMin || 0);
          const origEndMin = Number(blockEl.dataset.endMin || (startMin + 60));
          const startY = e.clientY;
          let latestEndMin = origEndMin;
          const timeLbl = blockEl.querySelector('.gcal-t-block-time');
          const prevDraggable = blockEl.getAttribute('draggable');
          blockEl.setAttribute('draggable', 'false');
          blockEl.classList.add('is-resizing');

          const onMove = (mv) => {
            const deltaPx = mv.clientY - startY;
            const deltaQuarters = Math.round((deltaPx / HOUR_PX) * 4);
            latestEndMin = Math.max(startMin + 15, Math.min(24 * 60, origEndMin + deltaQuarters * 15));
            const newH = Math.max(20, ((latestEndMin - startMin) / 60) * HOUR_PX - 2);
            blockEl.style.height = `${newH}px`;
            if (timeLbl) {
              const sH = minutesToHHMM(startMin);
              const eH = latestEndMin >= 24 * 60 ? '24:00' : minutesToHHMM(latestEndMin);
              timeLbl.textContent = `${sH} – ${eH}`;
            }
          };

          const onUp = () => {
            document.removeEventListener('mousemove', onMove);
            document.removeEventListener('mouseup', onUp);
            if (prevDraggable !== null) blockEl.setAttribute('draggable', prevDraggable);
            blockEl.classList.remove('is-resizing');
            suppressNextSlotClick = true;
            setTimeout(() => { suppressNextSlotClick = false; }, 120);

            if (latestEndMin !== origEndMin) {
              const endStr = latestEndMin >= 24 * 60 ? '23:59' : minutesToHHMM(latestEndMin);
              doc.startTime = minutesToHHMM(startMin);
              doc.endTime = endStr;
              doc.coreTime = doc.startTime;
              Store.touchNode(doc);
              hooks.syncDocAfterSave?.(doc);
              hooks.saveAndRender();
              hooks.showToast?.(`⏱️ "${String(doc.name || '').replace(/\.md$/i, '')}" 시간 조정: ${doc.startTime} – ${endStr}`);
              renderCalendarView(canvas);
            }
          };

          document.addEventListener('mousemove', onMove);
          document.addEventListener('mouseup', onUp);
        });
      });

      // Drag on empty time-grid column to stretch & create a new time block!
      canvas.querySelectorAll('.gcal-t-col').forEach((colEl) => {
        colEl.addEventListener('mousedown', (e) => {
          if (e.button !== 0) return;
          if (e.target.closest('.gcal-t-block, .gcal-t-resize-handle')) return;
          const cell = e.target.closest('.gcal-t-hour-cell');
          if (!cell) return;
          const date = cell.dataset.gcalSlotDate;
          if (!date) return;

          const colRect = colEl.getBoundingClientRect();
          const relStartY = Math.max(0, e.clientY - colRect.top);
          const anchorMin = Math.floor((relStartY / HOUR_PX) * 2) * 30; // 30-min grid start
          const startClientY = e.clientY;
          let dragged = false;
          let previewEl = null;
          let curStartM = anchorMin;
          let curEndM = Math.min(24 * 60, anchorMin + 60);

          const onMove = (mv) => {
            if (!dragged && Math.abs(mv.clientY - startClientY) < 12) return;
            dragged = true;
            const relCurY = Math.max(0, Math.min(24 * HOUR_PX, mv.clientY - colRect.top));
            const curMin = Math.round((relCurY / HOUR_PX) * 4) * 15;
            curStartM = Math.max(0, Math.min(anchorMin, curMin));
            curEndM = Math.min(24 * 60, Math.max(anchorMin + 30, curMin));
            if (curEndM - curStartM < 15) curEndM = Math.min(24 * 60, curStartM + 30);

            if (!previewEl) {
              previewEl = document.createElement('div');
              previewEl.className = 'gcal-t-drag-preview';
              colEl.appendChild(previewEl);
            }
            const topPx = (curStartM / 60) * HOUR_PX;
            const hPx = Math.max(22, ((curEndM - curStartM) / 60) * HOUR_PX - 2);
            previewEl.style.top = `${topPx}px`;
            previewEl.style.height = `${hPx}px`;
            const eStr = curEndM >= 24 * 60 ? '23:59' : minutesToHHMM(curEndM);
            previewEl.innerHTML = `<div class="gcal-t-block-title">새 일정</div><div class="gcal-t-block-time">${minutesToHHMM(curStartM)} – ${eStr}</div>`;
          };

          const onUp = () => {
            document.removeEventListener('mousemove', onMove);
            document.removeEventListener('mouseup', onUp);
            if (previewEl) previewEl.remove();
            if (dragged) {
              suppressNextSlotClick = true;
              setTimeout(() => { suppressNextSlotClick = false; }, 120);
              const eStr = curEndM >= 24 * 60 ? '23:59' : minutesToHHMM(curEndM);
              quickAddState = {
                date,
                endDate: date,
                startTime: minutesToHHMM(curStartM),
                endTime: eStr
              };
              renderCalendarView(canvas);
            }
          };

          document.addEventListener('mousemove', onMove);
          document.addEventListener('mouseup', onUp);
        });
      });

      const getFullDraggedDocId = (e) => (
        dragDocId
        || e.dataTransfer?.getData('application/x-brain-doc-id')
        || e.dataTransfer?.getData('text/plain')
        || ''
      );
      canvas.querySelectorAll('[data-gcal-slot-date]').forEach((cell) => {
        cell.addEventListener('dragover', (e) => {
          const types = Array.from(e.dataTransfer?.types || []);
          if (!dragDocId && !types.includes('application/x-brain-doc-id') && !types.includes('text/plain')) return;
          e.preventDefault();
          e.dataTransfer.dropEffect = 'move';
          cell.classList.add('is-drop-over');
        });
        cell.addEventListener('dragleave', () => cell.classList.remove('is-drop-over'));
        cell.addEventListener('drop', (e) => {
          const id = getFullDraggedDocId(e);
          dragDocId = null;
          if (!id) return;
          e.preventDefault();
          cell.classList.remove('is-drop-over');
          const doc = Store.findNodeAndParent(id)?.node;
          if (!doc) return;

          const dropDate = cell.dataset.gcalSlotDate;
          const dropTime = cell.dataset.gcalSlotTime || '';
          const isAllDayDrop = cell.dataset.gcalAllday === '1';

          if (dropTime) {
            const oldStartM = parseHHMMToMinutes(doc.startTime || doc.coreTime || '');
            const oldEndM = parseHHMMToMinutes(doc.endTime || '');
            const durMin = (oldStartM !== null && oldEndM !== null && oldEndM > oldStartM) ? (oldEndM - oldStartM) : 60;
            const baseStartM = parseHHMMToMinutes(dropTime) ?? 540;
            const rect = cell.getBoundingClientRect();
            const halfSnap = (rect.height > 10 && (e.clientY - rect.top) >= rect.height / 2) ? 30 : 0;
            const newStartM = Math.min(23 * 60 + 30, baseStartM + halfSnap);
            Store.updateCardSchedule(doc, { startDate: dropDate, endDate: dropDate });
            doc.startTime = minutesToHHMM(newStartM);
            doc.endTime = minutesToHHMM(Math.min(23 * 60 + 55, newStartM + durMin));
            doc.coreTime = doc.startTime;
            if (doc.routine?.enabled) doc.routine.time = doc.startTime;
          } else {
            const spanDays = (doc.startDate && doc.endDate && doc.endDate >= doc.startDate)
              ? diffDaysYmd(doc.startDate, doc.endDate)
              : 0;
            const nextEnd = ymdFromDate(addDays(parseYmd(dropDate), spanDays));
            Store.updateCardSchedule(doc, { startDate: dropDate, endDate: nextEnd });
            if (isAllDayDrop) {
              doc.startTime = '';
              doc.endTime = '';
            }
          }

          Store.touchNode(doc);
          hooks.syncDocAfterSave?.(doc);
          hooks.saveAndRender();
          hooks.showToast?.(`📅 "${String(doc.name || '').replace(/\.md$/i, '')}" → ${dropDate}${doc.startTime ? ` ${doc.startTime}–${doc.endTime}` : ''}로 일정 배치됨`);
          renderCalendarView(canvas);
        });
      });

      // L1 Project filter binding (Full Calendar)
      canvas.querySelector('#gcal-l1-filter-full')?.addEventListener('change', (e) => {
        saveCalL1FilterId(e.target.value || '');
        renderCalendarView(canvas);
      });

      // Navigation bindings
      canvas.querySelector('#gcal-btn-home')?.addEventListener('click', () => {
        hooks.onBackHome?.();
      });
      canvas.querySelector('#gcal-btn-sync-2way')?.addEventListener('click', () => {
        syncTwoWayGoogleCalendar({ onDone: () => renderCalendarView(canvas) });
      });
      canvas.querySelector('#gcal-btn-sync-tasks')?.addEventListener('click', () => {
        global.BrainGoogleTasks?.syncTwoWayGoogleTasks?.({
          interactive: true,
          silent: false,
          showToast: hooks.showToast,
          onDone: () => renderCalendarView(canvas)
        });
      });
      canvas.querySelector('#gcal-btn-today')?.addEventListener('click', () => {
        cursorDate = new Date();
        miniMonthDate = new Date(cursorDate.getFullYear(), cursorDate.getMonth(), 1);
        renderCalendarView(canvas);
      });

      canvas.querySelector('#gcal-btn-prev')?.addEventListener('click', () => {
        if (viewMode === 'day') cursorDate = addDays(cursorDate, -1);
        else if (viewMode === '3day') cursorDate = addDays(cursorDate, -3);
        else if (viewMode === 'week') cursorDate = addDays(cursorDate, -7);
        else cursorDate = new Date(cursorDate.getFullYear(), cursorDate.getMonth() - 1, 1);
        miniMonthDate = new Date(cursorDate.getFullYear(), cursorDate.getMonth(), 1);
        renderCalendarView(canvas);
      });

      canvas.querySelector('#gcal-btn-next')?.addEventListener('click', () => {
        if (viewMode === 'day') cursorDate = addDays(cursorDate, 1);
        else if (viewMode === '3day') cursorDate = addDays(cursorDate, 3);
        else if (viewMode === 'week') cursorDate = addDays(cursorDate, 7);
        else cursorDate = new Date(cursorDate.getFullYear(), cursorDate.getMonth() + 1, 1);
        miniMonthDate = new Date(cursorDate.getFullYear(), cursorDate.getMonth(), 1);
        renderCalendarView(canvas);
      });

      canvas.querySelectorAll('[data-gcal-mode]').forEach((btn) => {
        btn.addEventListener('click', () => {
          viewMode = btn.dataset.gcalMode || 'week';
          renderCalendarView(canvas);
        });
      });

      canvas.querySelector('#gcal-btn-create')?.addEventListener('click', () => {
        quickAddState = { date: ymdFromDate(cursorDate), endDate: ymdFromDate(cursorDate), startTime: '', endTime: '' };
        renderCalendarView(canvas);
      });

      // Mini calendar
      canvas.querySelectorAll('[data-gcal-mini]').forEach((btn) => {
        btn.addEventListener('click', () => {
          const delta = Number(btn.dataset.gcalMini || 0);
          miniMonthDate = new Date(miniMonthDate.getFullYear(), miniMonthDate.getMonth() + delta, 1);
          renderCalendarView(canvas);
        });
      });

      canvas.querySelectorAll('[data-gcal-jump]').forEach((btn) => {
        btn.addEventListener('click', () => {
          cursorDate = parseYmd(btn.dataset.gcalJump);
          miniMonthDate = new Date(cursorDate.getFullYear(), cursorDate.getMonth(), 1);
          renderCalendarView(canvas);
        });
      });

      canvas.querySelectorAll('[data-gcal-day-focus]').forEach((btn) => {
        btn.addEventListener('click', () => {
          cursorDate = parseYmd(btn.dataset.gcalDayFocus);
          viewMode = 'day';
          renderCalendarView(canvas);
        });
      });

      // Calendar layer checkboxes
      canvas.querySelectorAll('[data-gcal-layer]').forEach((chk) => {
        chk.addEventListener('change', () => {
          const k = chk.dataset.gcalLayer;
          if (chk.checked) hiddenLayers.delete(k);
          else hiddenLayers.add(k);
          renderCalendarView(canvas);
        });
      });

      // Click event block -> Card Properties Modal (or schedule modal for life schedules)
      canvas.querySelectorAll('[data-gcal-ev]').forEach((btn) => {
        btn.addEventListener('click', (e) => {
          if (suppressNextSlotClick || e.target.closest('.gcal-t-resize-handle')) return;
          e.stopPropagation();
          const evId = btn.dataset.gcalEv || '';
          if (evId.startsWith('doc:')) {
            const docId = evId.slice(4);
            const doc = Store.findNodeAndParent(docId)?.node;
            if (doc && typeof hooks.openCardProps === 'function') {
              hooks.openCardProps(doc);
            }
          } else if (evId.startsWith('sched:')) {
            hooks.openScheduleModal?.();
          }
        });
      });

      // Click empty date/time slot -> Quick Add Event prefilled with that date & hour!
      canvas.querySelectorAll('[data-gcal-slot-date]').forEach((cell) => {
        cell.addEventListener('click', (e) => {
          if (suppressNextSlotClick) return;
          if (e.target.closest('[data-gcal-ev]')) return;
          const date = cell.dataset.gcalSlotDate;
          const stTime = cell.dataset.gcalSlotTime || '';
          let enTime = '';
          if (stTime) {
            const h = Number(stTime.split(':')[0] || 0);
            enTime = `${String(Math.min(23, h + 1)).padStart(2, '0')}:00`;
          }
          quickAddState = { date, endDate: date, startTime: stTime, endTime: enTime };
          renderCalendarView(canvas);
        });
      });

      // Quick Add Modal bindings
      const closeQuickAdd = () => {
        quickAddState = null;
        renderCalendarView(canvas);
      };
      canvas.querySelector('#gcal-qadd-close')?.addEventListener('click', closeQuickAdd);
      canvas.querySelector('#gcal-qadd-cancel')?.addEventListener('click', closeQuickAdd);
      canvas.querySelector('#gcal-qadd-backdrop')?.addEventListener('click', (e) => {
        if (e.target.id === 'gcal-qadd-backdrop') closeQuickAdd();
      });

      canvas.querySelector('#gcal-qadd-form')?.addEventListener('submit', (e) => {
        e.preventDefault();
        const title = String(canvas.querySelector('#gcal-qa-title')?.value || '').trim();
        if (!title) return;
        const startDate = canvas.querySelector('#gcal-qa-start')?.value || todayYmd;
        const endDate = canvas.querySelector('#gcal-qa-end')?.value || startDate;
        const startTime = canvas.querySelector('#gcal-qa-stime')?.value || '';
        const endTime = canvas.querySelector('#gcal-qa-etime')?.value || '';
        const location = String(canvas.querySelector('#gcal-qa-location')?.value || '').trim();
        const role = canvas.querySelector('#gcal-qa-role')?.value || 'T';
        const projId = canvas.querySelector('#gcal-qa-proj')?.value || '';
        const isCore = Boolean(canvas.querySelector('#gcal-qa-core')?.checked);
        const isSched = Boolean(canvas.querySelector('#gcal-qa-schedule')?.checked);

        const folder = hooks.getOrCreateDailyMemoFolder();
        const fileName = hooks.getUniqueNameInFolder(folder, title, '.md');
        const newDoc = Store.touchNode({
          id: Store.genId(),
          type: 'doc',
          name: fileName,
          icon: isSched ? '📅' : (role === 'M' ? '◆' : (role === 'T' ? '☑️' : '📄')),
          tag: isSched ? `#일정 #${startDate}` : `#${startDate}`,
          tags: isSched ? ['일정'] : [],
          isSchedule: isSched,
          travelMins: 30,
          bufferMins: 10,
          cardRole: role,
          isTodayCore: isCore,
          coreTime: startTime,
          startDate,
          endDate: endDate >= startDate ? endDate : startDate,
          startTime,
          endTime,
          location,
          completed: false,
          summary: `# ${title}\n\n${location ? `- 장소: ${location}\n` : ''}`,
          link: '',
          dailyDate: startDate
        });
        folder.children.unshift(newDoc);
        if (projId && Store.findParaEntity(projId)) {
          Store.addRelation({ sourceId: newDoc.id, targetId: projId, type: 'project' });
        }
        hooks.syncDocAfterSave?.(newDoc);
        hooks.saveAndRender();
        global.BrainRouteWidget?.refreshMounted?.();
        quickAddState = null;
        hooks.showToast(`📅 "${title}" 일정이 캘린더에 추가되었습니다.${location ? ` (📍 ${location})` : ''}`);
        renderCalendarView(canvas);
      });
    }

    // ---- Compact Live Google Calendar Widget for Dashboard Home (1일 / 3일 / 7일 / 월 + Drag-to-Time + Block Resize) ----
    let widgetDate = new Date();
    let widgetViewMode = '1'; // '1' | '3' | '7' | 'month'
    let widgetDragDocId = null;

    function renderDashboardCalendarWidget(container, { onOpenFullCalendar } = {}) {
      if (!container) return;
      const todayYmd = hooks.getTodayYMD();
      const isMonth = widgetViewMode === 'month';
      const numDays = isMonth ? 7 : Number(widgetViewMode || 1);
      const baseStart = widgetViewMode === '7'
        ? addDays(widgetDate, -widgetDate.getDay())
        : widgetDate;
      const days = isMonth
        ? []
        : Array.from({ length: numDays }, (_, i) => addDays(baseStart, i));

      let startYmd = '';
      let endYmd = '';
      let monthGridStart = null;
      if (isMonth) {
        const firstOfMonth = new Date(widgetDate.getFullYear(), widgetDate.getMonth(), 1);
        monthGridStart = addDays(firstOfMonth, -firstOfMonth.getDay());
        startYmd = ymdFromDate(monthGridStart);
        endYmd = ymdFromDate(addDays(monthGridStart, 41));
      } else {
        startYmd = ymdFromDate(days[0]);
        endYmd = ymdFromDate(days[days.length - 1]);
      }

      const events = collectEventsForRange(startYmd, endYmd);
      const allDayEvs = events.filter((e) => e.isAllDay);
      const timedEvs = events.filter((e) => !e.isAllDay);

      // Also gather today's unscheduled core/today task cards so user can drag them straight onto calendar hours!
      const allDocs = typeof hooks.getAllVisibleDocs === 'function' ? hooks.getAllVisibleDocs() : [];
      const { map: wProjMap } = getL1ProjectFilterOptions();
      const docMatchesL1 = (d) => {
        if (!calL1FilterId) return true;
        const rels = Store.getRelationsForNode(d.id);
        const linked = (rels.projects || []).map((x) => x?.node).filter((p) => p && p.type === 'para-entity');
        if (calL1FilterId === '__UNASSIGNED__') return linked.length === 0;
        return linked.some((p) => {
          const pInMap = wProjMap.get(p.id) || p;
          const l1 = global.BrainViewEngine?.getL1ProjectForProject
            ? global.BrainViewEngine.getL1ProjectForProject(pInMap, wProjMap)
            : pInMap;
          return l1 && l1.id === calL1FilterId;
        });
      };
      const topDraggableTasks = allDocs
        .filter((d) => !d.completed && !parseHHMMToMinutes(d.startTime || d.coreTime || '') && (d.isTodayCore || d.startDate === todayYmd || d.endDate === todayYmd) && docMatchesL1(d))
        .slice(0, 15);
      const adDocIds = new Set(allDayEvs.map((e) => e.doc?.id).filter(Boolean));
      const extraTodayChips = topDraggableTasks.filter((d) => !adDocIds.has(d.id));

      const now = new Date();
      const nowMin = now.getHours() * 60 + now.getMinutes();
      const hourW = 116; // wide horizontal 116px/hour so wrapped titles read effortlessly
      const startHour = 0;
      const endHour = 24;
      const totalHours = endHour - startHour;
      const totalWidth = totalHours * hourW;
      const nowLeft = ((nowMin - startHour * 60) / 60) * hourW;
      const laneH = 82; // roomy 82px lane height for time + 3~4 wrapped lines of title

      const dateTitle = isMonth
        ? `${widgetDate.getFullYear()}년 ${widgetDate.getMonth() + 1}월`
        : (numDays === 1
          ? `${days[0].getMonth() + 1}월 ${days[0].getDate()}일 (${DAY_KO[days[0].getDay()]})`
          : `${days[0].getMonth() + 1}/${days[0].getDate()} – ${days[days.length - 1].getMonth() + 1}/${days[days.length - 1].getDate()}`);

      let bodyHtml = '';
      if (isMonth) {
        const curMonth = widgetDate.getMonth();
        const markTypeLabel = { holiday: '공휴일', anniversary: '기념일', leave: '연차', event: '이벤트' };
        const cells = Array.from({ length: 42 }, (_, i) => {
          const d = addDays(monthGridStart, i);
          const ymd = ymdFromDate(d);
          const isToday = ymd === todayYmd;
          const isOther = d.getMonth() !== curMonth;
          const dow = d.getDay();
          const mark = Store.getCalendarDateMark ? Store.getCalendarDateMark(ymd) : null;
          const markCls = mark?.type ? ` is-mark-${mark.type}` : '';
          const dowCls = dow === 0 ? ' is-sun' : (dow === 6 ? ' is-sat' : '');
          const markLabel = mark?.label || (mark?.type ? (markTypeLabel[mark.type] || '') : '');
          const dayEvs = events.filter((ev) => ev.startYmd <= ymd && ev.endYmd >= ymd).slice(0, 3);
          return `
            <div class="gcal-wm-cell${isOther ? ' is-other' : ''}${isToday ? ' is-today' : ''}${dowCls}${markCls}" data-gw-drop-date="${ymd}" title="우클릭: 공휴일/기념일/연차/이벤트 지정">
              <div class="gcal-wm-day">
                <span>${d.getDate()}</span>
                ${markLabel ? `<span class="gcal-m-mark-pill is-${esc(mark.type)}" title="${esc(markLabel)}">${esc(markLabel)}</span>` : ''}
              </div>
              <div class="gcal-wm-evs">
                ${dayEvs.map((ev) => `
                  <button type="button" class="gcal-wm-pill"
                    ${ev.kind === 'doc' ? `draggable="true" data-gw-drag-doc="${esc(ev.doc.id)}"` : ''}
                    data-gw-ev="${esc(ev.id)}"
                    style="background:${esc(ev.color)};"
                    title="${esc(ev.title)}">${esc(ev.title)}</button>
                `).join('')}
              </div>
            </div>
          `;
        }).join('');
        bodyHtml = `
          <div class="gcal-wm-wrap">
            <div class="gcal-wm-dows">${DAY_KO.map((w, idx) => `<span class="${idx === 0 ? 'is-sun' : (idx === 6 ? 'is-sat' : '')}">${w}</span>`).join('')}</div>
            <div class="gcal-wm-grid">${cells}</div>
          </div>
        `;
      } else {
        // Pack overlapping timed events into non-overlapping horizontal sub-lanes per day
        // Ensure short events (<45m) reserve enough visual horizontal space so wrapped titles never collide
        const packDayLanes = (list) => {
          const laneEnds = [];
          const placed = list.map((ev) => {
            const s = Math.max(startHour * 60, ev.startMin);
            const e = Math.min(endHour * 60, Math.max(s + 15, ev.endMin));
            const visualEnd = Math.min(endHour * 60, Math.max(e, s + 42));
            let lane = laneEnds.findIndex((endM) => endM <= s);
            if (lane < 0) {
              lane = laneEnds.length;
              laneEnds.push(visualEnd);
            } else {
              laneEnds[lane] = visualEnd;
            }
            return { ev, lane, clampedStart: s, clampedEnd: e };
          });
          return { placed, laneCount: Math.max(1, laneEnds.length) };
        };

        const hasTodayInView = days.some((d) => ymdFromDate(d) === todayYmd);
        const ALLDAY_DONE_KEY = 'brainOS_gcal_show_done_allday_v1';
        let showDoneAllDay = false;
        try { showDoneAllDay = localStorage.getItem(ALLDAY_DONE_KEY) === '1'; } catch (_) {}
        const visibleAllDayEvs = showDoneAllDay ? allDayEvs : allDayEvs.filter((ev) => !ev.completed);
        const hiddenDoneAllDayCnt = allDayEvs.filter((ev) => ev.completed).length;

        bodyHtml = `
          ${(allDayEvs.length > 0 || extraTodayChips.length > 0) ? `
            <div class="gcal-w-allday">
              <div class="gcal-w-ad-headcol">
                <span class="gcal-w-ad-lbl">오늘·종일</span>
                <label class="gcal-ad-done-toggle" title="오늘·종일 할일 중 완료된 항목 표시/숨기기">
                  <input type="checkbox" data-gw-toggle-done-allday${showDoneAllDay ? ' checked' : ''}>
                  <span>완료 보기${hiddenDoneAllDayCnt > 0 ? `(${hiddenDoneAllDayCnt})` : ''}</span>
                </label>
              </div>
              <div class="gcal-w-ad-chips">
                ${visibleAllDayEvs.slice(0, 40).map((ev) => `
                  <div role="button" tabindex="0" class="gcal-w-ad-chip${ev.completed ? ' is-done' : ''}"
                    ${ev.kind === 'doc' ? `draggable="true" data-gw-drag-doc="${esc(ev.doc.id)}"` : ''}
                    data-gw-ev="${esc(ev.id)}"
                    style="background:${esc(ev.color)};"
                    title="${esc(ev.title)} — 아래 가로 타임라인으로 드래그하여 시간 배치">${ev.kind === 'doc' ? '<span class="gcal-ad-grip">⋮⋮</span>' : ''}${esc(ev.title)}</div>
                `).join('')}
                ${extraTodayChips.map((d) => `
                  <div role="button" tabindex="0" class="gcal-w-ad-chip is-today-task"
                    draggable="true"
                    data-gw-drag-doc="${esc(d.id)}"
                    data-gw-ev="doc:${esc(d.id)}"
                    title="${esc(d.name.replace(/\.md$/i, ''))} — 아래 가로 타임라인으로 드래그하여 시간 배치"><span class="gcal-ad-grip">⋮⋮</span>📌 ${esc(d.name.replace(/\.md$/i, ''))}</div>
                `).join('')}
              </div>
            </div>
          ` : ''}

          <div class="gcal-wh-scroll" id="gcal-w-scroll">
            <div class="gcal-wh-canvas" style="width:${totalWidth + 74}px;">
              <div class="gcal-wh-axis-row">
                <div class="gcal-wh-corner">날짜 \ 시간</div>
                <div class="gcal-wh-hours" style="width:${totalWidth}px;">
                  ${Array.from({ length: totalHours }, (_, i) => {
                    const h = startHour + i;
                    const isCurH = hasTodayInView && now.getHours() === h;
                    return `<div class="gcal-wh-hlabel${isCurH ? ' is-now-hour' : ''}" style="width:${hourW}px;">${String(h).padStart(2, '0')}:00</div>`;
                  }).join('')}
                  ${hasTodayInView && nowLeft >= 0 && nowLeft <= totalWidth ? `<div class="gcal-wh-axis-now" style="left:${nowLeft}px;" title="현재 시각 ${minutesToHHMM(nowMin)}"><span>${minutesToHHMM(nowMin)}</span></div>` : ''}
                </div>
              </div>

              <div class="gcal-wh-rows">
                ${days.map((d) => {
                  const dYmd = ymdFromDate(d);
                  const isToday = dYmd === todayYmd;
                  const dTimed = timedEvs.filter((ev) => ev.startYmd === dYmd).sort((a, b) => a.startMin - b.startMin);
                  const { placed, laneCount } = packDayLanes(dTimed);
                  const minLanes = numDays === 1 ? Math.max(2, laneCount) : laneCount;
                  const rowH = minLanes * laneH + 12;
                  const effLaneCount = Math.max(1, laneCount);
                  const blockSlotH = Math.max(34, Math.floor((rowH - 8) / effLaneCount));
                  return `
                    <div class="gcal-wh-day-row${isToday ? ' is-today' : ''}" style="height:${rowH}px;">
                      <div class="gcal-wh-day-lbl${isToday ? ' is-today' : ''}">
                        <span class="gcal-wh-day-num">${d.getMonth() + 1}/${d.getDate()}</span>
                        <span class="gcal-wh-day-dow">${DAY_KO[d.getDay()]}${isToday ? ' · 오늘' : ''}</span>
                      </div>
                      <div class="gcal-wh-track" style="width:${totalWidth}px; height:${rowH}px;">
                        <div class="gcal-wh-cells">
                          ${Array.from({ length: totalHours }, (_, i) => `<div class="gcal-wh-hcell gcal-w-hcell" style="width:${hourW}px;" data-gw-add-date="${dYmd}" data-gw-add-hour="${startHour + i}"></div>`).join('')}
                        </div>
                        ${placed.map(({ ev, lane, clampedStart, clampedEnd }) => {
                          const leftPx = ((clampedStart - startHour * 60) / 60) * hourW;
                          const wPx = Math.max(78, ((clampedEnd - clampedStart) / 60) * hourW - 3);
                          const topPx = 4 + lane * blockSlotH;
                          const blkH = Math.max(30, blockSlotH - 3);
                          const sH = minutesToHHMM(ev.startMin);
                          const eH = minutesToHHMM(ev.endMin);
                          return `
                            <div class="gcal-w-block gcal-wh-block${ev.completed ? ' is-done' : ''}"
                              ${ev.kind === 'doc' ? `draggable="true" data-gw-drag-doc="${esc(ev.doc.id)}"` : ''}
                              data-gw-ev="${esc(ev.id)}"
                              data-start-min="${ev.startMin}"
                              data-end-min="${ev.endMin}"
                              style="left:${leftPx}px; width:${wPx}px; top:${topPx}px; height:${blkH}px; background:${esc(ev.color)};"
                              title="${esc(ev.title)} (${sH}–${eH}) — 드래그 이동 · 오른쪽 경계 드래그로 시간 길이 조절">
                              <span class="gcal-w-btime">${sH}–${eH}</span>
                              <span class="gcal-w-btitle">${esc(ev.title)}</span>
                              ${ev.kind === 'doc' ? `<div class="gcal-w-resize-handle gcal-wh-resize-handle" data-gw-resize-doc="${esc(ev.doc.id)}" title="좌우로 드래그해 시간 블록 길이 조절"></div>` : ''}
                            </div>
                          `;
                        }).join('')}
                        ${isToday && nowLeft >= 0 && nowLeft <= totalWidth ? `<div class="gcal-wh-now-line" style="left:${nowLeft}px;"><span class="gcal-wh-now-dot"></span></div>` : ''}
                      </div>
                    </div>
                  `;
                }).join('')}
              </div>
            </div>
          </div>
        `;
      }

      container.innerHTML = `
        <div class="gcal-widget-shell">
          <div class="gcal-w-toolbar">
            <div class="gcal-w-nav">
              <button type="button" class="sb-mini-ghost" data-gw-act="today">오늘</button>
              <button type="button" class="sb-mini-ghost" data-gw-act="prev">‹</button>
              <button type="button" class="sb-mini-ghost" data-gw-act="next">›</button>
              <strong class="gcal-w-title">${esc(dateTitle)}</strong>
            </div>
            <div class="gcal-w-right">
              ${(() => {
                let rv = { showTask: true, showMemo: false };
                try {
                  const raw = localStorage.getItem('brainOS_gcal_view_roles_v1');
                  if (raw) {
                    const p = JSON.parse(raw);
                    rv = { showTask: p.showTask !== false, showMemo: Boolean(p.showMemo) };
                  }
                } catch (_) {}
                return `
                  <label class="gcal-ad-done-toggle" title="캘린더에 할일(T/M) 표시"><input type="checkbox" data-gw-role-toggle="showTask"${rv.showTask ? ' checked' : ''}><span>할일</span></label>
                  <label class="gcal-ad-done-toggle" title="캘린더에 노트/메모(N/S/R) 표시"><input type="checkbox" data-gw-role-toggle="showMemo"${rv.showMemo ? ' checked' : ''}><span>노트</span></label>
                `;
              })()}
              ${renderCalL1FilterSelectHtml('gcal-l1-filter-widget')}
              <button type="button" class="sb-mini-ghost" data-gw-act="sync-gcal" title="구글 캘린더 양방향 동기화 (받기 + 보내기)">🔄 동기화</button>
              <button type="button" class="sb-mini-ghost${widgetViewMode === '1' ? ' is-active' : ''}" data-gw-view="1">일간</button>
              <button type="button" class="sb-mini-ghost${widgetViewMode === '3' ? ' is-active' : ''}" data-gw-view="3">3일</button>
              <button type="button" class="sb-mini-ghost${widgetViewMode === '7' ? ' is-active' : ''}" data-gw-view="7">7일</button>
              <button type="button" class="sb-mini-ghost${widgetViewMode === 'month' ? ' is-active' : ''}" data-gw-view="month">월</button>
              <button type="button" class="sb-link-btn" data-gw-act="full">전체 →</button>
            </div>
          </div>

          ${bodyHtml}

          <div class="gcal-w-foot">
            <span>오늘 시간 일정 <b>${timedEvs.filter((e) => e.startYmd === todayYmd).length}건</b> · 종일 <b>${allDayEvs.length}건</b></span>
            <span class="sb-muted-sm">← 가로 스크롤 · 할일 드래그 → 시간 배치 · 우측 경계 드래그 → 길이 조절</span>
          </div>
        </div>
      `;

      const sc = container.querySelector('#gcal-w-scroll');
      if (sc) {
        const focusPx = Math.max(0, nowLeft - hourW * 1.5);
        sc.scrollLeft = focusPx;
        // Allow smooth vertical mouse wheel to pan horizontally when there is no vertical overflow
        sc.addEventListener('wheel', (e) => {
          if (Math.abs(e.deltaY) > Math.abs(e.deltaX) && sc.scrollHeight <= sc.clientHeight + 2) {
            e.preventDefault();
            sc.scrollLeft += e.deltaY;
          }
        }, { passive: false });
      }

      let suppressWidgetClick = false;

      container.querySelector('[data-gw-act="today"]')?.addEventListener('click', () => {
        widgetDate = new Date();
        renderDashboardCalendarWidget(container, { onOpenFullCalendar });
      });
      container.querySelector('[data-gw-act="sync-gcal"]')?.addEventListener('click', async () => {
        await syncTwoWayGoogleCalendar({
          onDone: () => renderDashboardCalendarWidget(container, { onOpenFullCalendar })
        });
      });
      container.querySelector('[data-gw-act="prev"]')?.addEventListener('click', () => {
        if (widgetViewMode === 'month') widgetDate = new Date(widgetDate.getFullYear(), widgetDate.getMonth() - 1, 1);
        else widgetDate = addDays(widgetDate, -Number(widgetViewMode || 1));
        renderDashboardCalendarWidget(container, { onOpenFullCalendar });
      });
      container.querySelector('[data-gw-act="next"]')?.addEventListener('click', () => {
        if (widgetViewMode === 'month') widgetDate = new Date(widgetDate.getFullYear(), widgetDate.getMonth() + 1, 1);
        else widgetDate = addDays(widgetDate, Number(widgetViewMode || 1));
        renderDashboardCalendarWidget(container, { onOpenFullCalendar });
      });
      container.querySelector('[data-gw-act="full"]')?.addEventListener('click', () => {
        if (typeof onOpenFullCalendar === 'function') onOpenFullCalendar();
      });
      container.querySelector('#gcal-l1-filter-widget')?.addEventListener('change', (e) => {
        saveCalL1FilterId(e.target.value || '');
        renderDashboardCalendarWidget(container, { onOpenFullCalendar });
      });
      container.querySelectorAll('[data-gw-view]').forEach((b) => {
        b.addEventListener('click', () => {
          widgetViewMode = String(b.dataset.gwView || '1');
          renderDashboardCalendarWidget(container, { onOpenFullCalendar });
        });
      });

      // Drag start on widget chips & time blocks
      container.querySelectorAll('[data-gw-drag-doc]').forEach((el) => {
        el.addEventListener('dragstart', (e) => {
          if (e.target.closest('.gcal-w-resize-handle')) {
            e.preventDefault();
            return;
          }
          widgetDragDocId = el.dataset.gwDragDoc;
          el.classList.add('is-dragging');
          e.dataTransfer.effectAllowed = 'move';
          try {
            e.dataTransfer.setData('application/x-brain-doc-id', widgetDragDocId);
            e.dataTransfer.setData('text/plain', widgetDragDocId);
          } catch (_) {}
        });
        el.addEventListener('dragend', () => {
          widgetDragDocId = null;
          container.querySelectorAll('.is-dragging, .is-drop-over').forEach((n) => n.classList.remove('is-dragging', 'is-drop-over'));
        });
      });

      // Drop onto hourly cells (accepts widget chips, Top-3 cards, and Inbox cards!)
      const extractDraggedDocId = (e) => {
        return e.dataTransfer?.getData('application/x-brain-doc-id')
          || widgetDragDocId
          || e.dataTransfer?.getData('text/plain')
          || '';
      };

      container.querySelectorAll('.gcal-w-hcell').forEach((cell) => {
        cell.addEventListener('dragover', (e) => {
          e.preventDefault();
          e.dataTransfer.dropEffect = 'move';
          cell.classList.add('is-drop-over');
        });
        cell.addEventListener('dragleave', () => cell.classList.remove('is-drop-over'));
        cell.addEventListener('drop', (e) => {
          e.preventDefault();
          cell.classList.remove('is-drop-over');
          const docId = extractDraggedDocId(e);
          widgetDragDocId = null;
          const doc = docId ? Store.findNodeAndParent(docId)?.node : null;
          if (!doc) return;

          const dropDate = cell.dataset.gwAddDate;
          const dropHour = Number(cell.dataset.gwAddHour || 9);
          const rect = cell.getBoundingClientRect();
          const halfSnap = (e.clientX - rect.left) >= rect.width / 2 ? 30 : 0;
          const newStartMin = Math.min(23 * 60 + 30, dropHour * 60 + halfSnap);
          const oldStartM = parseHHMMToMinutes(doc.startTime || doc.coreTime || '');
          const oldEndM = parseHHMMToMinutes(doc.endTime || '');
          const durMin = (oldStartM !== null && oldEndM !== null && oldEndM > oldStartM) ? (oldEndM - oldStartM) : 60;

          Store.updateCardSchedule(doc, { startDate: dropDate, endDate: dropDate });
          doc.startTime = minutesToHHMM(newStartMin);
          doc.endTime = minutesToHHMM(Math.min(23 * 60 + 55, newStartMin + durMin));
          doc.coreTime = doc.startTime;
          if (doc.routine?.enabled) doc.routine.time = doc.startTime;
          Store.touchNode(doc);
          hooks.syncDocAfterSave?.(doc);
          hooks.saveAndRender();
          hooks.showToast?.(`📅 "${String(doc.name || '').replace(/\.md$/i, '')}" → ${dropDate} ${doc.startTime}–${doc.endTime} 배치됨`);
          hooks.onDataChanged?.();
        });
      });

      // Drop onto month cells
      container.querySelectorAll('.gcal-wm-cell[data-gw-drop-date]').forEach((cell) => {
        cell.addEventListener('dragover', (e) => {
          e.preventDefault();
          cell.classList.add('is-drop-over');
        });
        cell.addEventListener('dragleave', () => cell.classList.remove('is-drop-over'));
        cell.addEventListener('drop', (e) => {
          e.preventDefault();
          cell.classList.remove('is-drop-over');
          const docId = extractDraggedDocId(e);
          widgetDragDocId = null;
          const doc = docId ? Store.findNodeAndParent(docId)?.node : null;
          if (!doc) return;
          const dropDate = cell.dataset.gwDropDate;
          Store.updateCardSchedule(doc, { startDate: dropDate, endDate: dropDate });
          Store.touchNode(doc);
          hooks.syncDocAfterSave?.(doc);
          hooks.saveAndRender();
          hooks.showToast?.(`📅 "${String(doc.name || '').replace(/\.md$/i, '')}" → ${dropDate}로 이동됨`);
          hooks.onDataChanged?.();
        });
        cell.addEventListener('contextmenu', (e) => {
          if (e.target.closest('.gcal-wm-pill')) return;
          e.preventDefault();
          e.stopPropagation();
          const ymd = cell.dataset.gwDropDate;
          if (!ymd || !Store.setCalendarDateMark) return;
          const existing = Store.getCalendarDateMark ? Store.getCalendarDateMark(ymd) : null;
          let menu = document.getElementById('gcal-date-mark-menu');
          if (!menu) {
            menu = document.createElement('div');
            menu.id = 'gcal-date-mark-menu';
            menu.className = 'sb-card-ctx-menu';
            document.body.appendChild(menu);
            document.addEventListener('click', (ev) => {
              if (menu && menu.style.display !== 'none' && !menu.contains(ev.target)) menu.style.display = 'none';
            });
          }
          const defs = [
            { t: 'holiday', ico: '🔴', lbl: '공휴일 지정' },
            { t: 'anniversary', ico: '🎂', lbl: '기념일 지정' },
            { t: 'leave', ico: '🌴', lbl: '연차 지정' },
            { t: 'event', ico: '🎉', lbl: '이벤트 지정' }
          ];
          menu.innerHTML = `
            <div class="sb-ctx-head">📅 ${esc(ymd)} 날짜 표시${existing?.label ? ` (${esc(existing.label)})` : ''}</div>
            ${defs.map((d) => `<button type="button" class="sb-ctx-item" data-gcal-mark="${d.t}">${d.ico} ${d.lbl}</button>`).join('')}
            ${existing?.isCustom ? `<div class="sb-ctx-sep"></div><button type="button" class="sb-ctx-item" data-gcal-mark="clear" style="color:#ef4444;">✕ 지정 해제</button>` : ''}
          `;
          menu.style.display = 'block';
          const mw = menu.offsetWidth || 190;
          const mh = menu.offsetHeight || 180;
          menu.style.left = `${Math.min(window.innerWidth - mw - 8, Math.max(8, e.clientX))}px`;
          menu.style.top = `${Math.min(window.innerHeight - mh - 8, Math.max(8, e.clientY))}px`;
          menu.querySelectorAll('[data-gcal-mark]').forEach((btn) => {
            btn.addEventListener('click', () => {
              const t = btn.dataset.gcalMark;
              menu.style.display = 'none';
              if (t === 'clear') {
                Store.setCalendarDateMark(ymd, null);
                hooks.showToast?.(`📅 ${ymd} 표시가 해제되었습니다.`);
              } else {
                const defaultName = { holiday: '공휴일', anniversary: '기념일', leave: '연차', event: '이벤트' }[t] || '';
                const label = prompt(`${ymd} ${defaultName} 이름 (비워두면 '${defaultName}'으로 표시):`, existing?.label || defaultName);
                if (label === null) return;
                Store.setCalendarDateMark(ymd, { type: t, label: label.trim() || defaultName });
                hooks.showToast?.(`📅 ${ymd} → ${label.trim() || defaultName} 지정됨 (간트·캘린더 자동 반영)`);
              }
              renderDashboardCalendarWidget(container, { onOpenFullCalendar });
              hooks.onDataChanged?.();
            });
          });
        });
      });

      // Right-edge horizontal drag resize on widget time blocks (15-min snap)
      container.querySelectorAll('[data-gw-resize-doc]').forEach((handle) => {
        handle.addEventListener('mousedown', (e) => {
          e.preventDefault();
          e.stopPropagation();
          const docId = handle.dataset.gwResizeDoc;
          const blockEl = handle.closest('.gcal-w-block');
          const doc = Store.findNodeAndParent(docId)?.node;
          if (!blockEl || !doc) return;

          const startMin = Number(blockEl.dataset.startMin || 0);
          const origEndMin = Number(blockEl.dataset.endMin || (startMin + 60));
          const startX = e.clientX;
          let latestEndMin = origEndMin;
          const timeLbl = blockEl.querySelector('.gcal-w-btime');
          const prevDrag = blockEl.getAttribute('draggable');
          blockEl.setAttribute('draggable', 'false');
          blockEl.classList.add('is-resizing');

          const onMove = (mv) => {
            const deltaPx = mv.clientX - startX;
            const deltaQuarters = Math.round((deltaPx / hourW) * 4);
            latestEndMin = Math.max(startMin + 15, Math.min(24 * 60, origEndMin + deltaQuarters * 15));
            const newW = Math.max(28, ((latestEndMin - startMin) / 60) * hourW - 2);
            blockEl.style.width = `${newW}px`;
            if (timeLbl) {
              const eH = latestEndMin >= 24 * 60 ? '24:00' : minutesToHHMM(latestEndMin);
              timeLbl.textContent = `${minutesToHHMM(startMin)}–${eH}`;
            }
          };

          const onUp = () => {
            document.removeEventListener('mousemove', onMove);
            document.removeEventListener('mouseup', onUp);
            if (prevDrag !== null) blockEl.setAttribute('draggable', prevDrag);
            blockEl.classList.remove('is-resizing');
            suppressWidgetClick = true;
            setTimeout(() => { suppressWidgetClick = false; }, 120);
            if (latestEndMin !== origEndMin) {
              const endStr = latestEndMin >= 24 * 60 ? '23:59' : minutesToHHMM(latestEndMin);
              doc.startTime = minutesToHHMM(startMin);
              doc.endTime = endStr;
              doc.coreTime = doc.startTime;
              Store.touchNode(doc);
              hooks.syncDocAfterSave?.(doc);
              hooks.saveAndRender();
              hooks.showToast?.(`⏱️ "${String(doc.name || '').replace(/\.md$/i, '')}" 시간 길이 조정: ${doc.startTime}–${endStr}`);
              renderDashboardCalendarWidget(container, { onOpenFullCalendar });
            }
          };

          document.addEventListener('mousemove', onMove);
          document.addEventListener('mouseup', onUp);
        });
      });

      container.querySelectorAll('[data-gw-ev]').forEach((btn) => {
        btn.addEventListener('click', (e) => {
          if (suppressWidgetClick || e.target.closest('.gcal-w-resize-handle')) return;
          e.stopPropagation();
          const evId = btn.dataset.gwEv || '';
          if (evId.startsWith('doc:')) {
            const doc = Store.findNodeAndParent(evId.slice(4))?.node;
            if (doc && typeof hooks.openCardProps === 'function') hooks.openCardProps(doc);
          } else if (evId.startsWith('sched:')) {
            hooks.openScheduleModal?.();
          }
        });
      });
      container.querySelector('[data-gw-toggle-done-allday]')?.addEventListener('change', (e) => {
        try { localStorage.setItem('brainOS_gcal_show_done_allday_v1', e.target.checked ? '1' : '0'); } catch (_) {}
        renderDashboardCalendarWidget(container, { onOpenFullCalendar });
      });
      container.querySelectorAll('[data-gw-role-toggle]').forEach((chk) => {
        chk.addEventListener('change', () => {
          let cur = { showTask: true, showMemo: false };
          try {
            const raw = localStorage.getItem('brainOS_gcal_view_roles_v1');
            if (raw) cur = { ...cur, ...JSON.parse(raw) };
          } catch (_) {}
          cur[chk.dataset.gwRoleToggle] = Boolean(chk.checked);
          try { localStorage.setItem('brainOS_gcal_view_roles_v1', JSON.stringify(cur)); } catch (_) {}
          renderDashboardCalendarWidget(container, { onOpenFullCalendar });
        });
      });
      container.querySelectorAll('[data-gw-add-date]').forEach((cell) => {
        cell.addEventListener('click', () => {
          if (suppressWidgetClick) return;
          const d = cell.dataset.gwAddDate;
          const h = Number(cell.dataset.gwAddHour || 9);
          cursorDate = parseYmd(d);
          quickAddState = {
            date: d,
            endDate: d,
            startTime: `${String(h).padStart(2, '0')}:00`,
            endTime: `${String(Math.min(23, h + 1)).padStart(2, '0')}:00`
          };
          if (typeof onOpenFullCalendar === 'function') onOpenFullCalendar();
        });
      });
    }

    const liveDateCache = new Map();
    async function fetchTodayEventsLive({ force = false, dateYmd = '' } = {}) {
      const targetYmd = /^\d{4}-\d{2}-\d{2}$/.test(String(dateYmd || '')) ? String(dateYmd) : hooks.getTodayYMD();
      const cached = liveDateCache.get(targetYmd);
      if (!force && cached && (Date.now() - cached.at) < 30000) {
        return cached.items;
      }
      const token = global.BrainAuth?.getDriveAccessToken?.();
      if (!token) return [];
      try {
        const [yy, mm, dd] = targetYmd.split('-').map(Number);
        const timeMin = new Date(yy, mm - 1, dd, 0, 0, 0).toISOString();
        const timeMax = new Date(yy, mm - 1, dd, 23, 59, 59).toISOString();
        const listUrl = `${GCAL_API_BASE}?timeMin=${encodeURIComponent(timeMin)}&timeMax=${encodeURIComponent(timeMax)}&singleEvents=true&orderBy=startTime&maxResults=100`;
        const listData = await gcalFetch(listUrl, token, { method: 'GET' });
        const rawItems = Array.isArray(listData?.items) ? listData.items : [];
        const parsed = [];
        rawItems.forEach((ev) => {
          if (!ev || ev.status === 'cancelled' || !ev.id) return;
          const rawTitle = String(ev.summary || '(제목 없는 일정)').trim();
          const desc = String(ev.description || '').trim();
          const bangM = (rawTitle + '\n' + desc).match(/!\[([^\]]+)\](?!\()/);
          const location = String(ev.location || (bangM?.[1] || '')).trim();
          if (!location) return;
          let time = '';
          let endTime = '';
          if (ev.start?.dateTime) {
            const sd = new Date(ev.start.dateTime);
            time = `${String(sd.getHours()).padStart(2, '0')}:${String(sd.getMinutes()).padStart(2, '0')}`;
          }
          if (ev.end?.dateTime) {
            const ed = new Date(ev.end.dateTime);
            endTime = `${String(ed.getHours()).padStart(2, '0')}:${String(ed.getMinutes()).padStart(2, '0')}`;
          }
          const cleanTitle = rawTitle.replace(/!\[([^\]]+)\](?!\()/g, '').replace(/\s{2,}/g, ' ').trim() || location;
          const cleanMemo = desc
            .replace(/\[Second Brain OS 동기화 일정\]/g, '')
            .replace(/!\[([^\]]+)\](?!\()/g, '')
            .replace(/\s+/g, ' ')
            .trim()
            .slice(0, 120);
          parsed.push({
            googleEventId: ev.id,
            title: cleanTitle,
            memo: cleanMemo,
            time,
            endTime,
            location
          });
        });
        liveDateCache.set(targetYmd, { at: Date.now(), items: parsed });
        return parsed;
      } catch (_) {
        return cached ? cached.items : [];
      }
    }

    const api = {
      renderCalendarView,
      renderDashboardCalendarWidget,
      syncTwoWayGoogleCalendar,
      maybeAutoDailySync,
      syncRoutinesToGoogleCalendar,
      removeRoutineFromGoogleCalendar,
      fetchTodayEventsLive,
      setViewMode(m) { viewMode = m; }
    };
    activeCalendarInstance = api;
    return api;
  }

  let activeCalendarInstance = null;

  function resolveCalendarInstance() {
    if (activeCalendarInstance) return activeCalendarInstance;
    if (global.BrainParaDashboard && typeof global.BrainParaDashboard.getGoogleCalendar === 'function') {
      const inst = global.BrainParaDashboard.getGoogleCalendar();
      if (inst) {
        activeCalendarInstance = inst;
        return inst;
      }
    }
    return null;
  }

  global.BrainGoogleCalendar = {
    createGoogleCalendar,
    getInstance: resolveCalendarInstance,
    renderCalendarView: (container) => resolveCalendarInstance()?.renderCalendarView?.(container),
    renderDashboardCalendarWidget: (container, opts) => resolveCalendarInstance()?.renderDashboardCalendarWidget?.(container, opts),
    syncTwoWayGoogleCalendar: (opts) => resolveCalendarInstance()?.syncTwoWayGoogleCalendar?.(opts),
    maybeAutoDailySync: (opts) => resolveCalendarInstance()?.maybeAutoDailySync?.(opts),
    syncRoutinesToGoogleCalendar: (opts) => resolveCalendarInstance()?.syncRoutinesToGoogleCalendar?.(opts),
    removeRoutineFromGoogleCalendar: (doc) => resolveCalendarInstance()?.removeRoutineFromGoogleCalendar?.(doc),
    deleteSbCalendarEventNow,
    fetchTodayEventsLive: (opts) => resolveCalendarInstance()?.fetchTodayEventsLive?.(opts)
  };
})(window);
