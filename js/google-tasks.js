/* ==========================================================================
   Second Brain OS — Google Tasks 양방향 동기화 모듈 (REST API v1)
   - PULL: Google Tasks 전체 목록/할일 -> 세컨드 브레인 할일(.md) 카드 (상세내역 포함)
   - PUSH: 세컨드 브레인 할일 변경사항(완료 상태·제목·마감일·메모) -> Google Tasks 반영
   ========================================================================== */
(function (global) {
  'use strict';

  const GTASKS_API_BASE = 'https://tasks.googleapis.com/tasks/v1';
  const GTASKS_DETAIL_VER = 1;
  const GTASKS_DETAIL_START = '<!-- gtasks-details:start -->';
  const GTASKS_DETAIL_END = '<!-- gtasks-details:end -->';

  let isSyncing = false;
  let lastSyncAt = 0;

  function ymdFromDate(d) {
    const dt = d instanceof Date ? d : new Date(d);
    if (Number.isNaN(dt.getTime())) return '';
    return `${dt.getFullYear()}-${String(dt.getMonth() + 1).padStart(2, '0')}-${String(dt.getDate()).padStart(2, '0')}`;
  }

  function addDays(base, delta) {
    const d = new Date(base.getTime());
    d.setDate(d.getDate() + delta);
    return d;
  }

  function formatIsoLocal(isoStr) {
    const ms = Date.parse(isoStr || '');
    if (!Number.isFinite(ms)) return '';
    const d = new Date(ms);
    return `${ymdFromDate(d)} ${String(d.getHours()).padStart(2, '0')}:${String(d.getMinutes()).padStart(2, '0')}`;
  }

  function extractDueYmd(dueStr) {
    const s = String(dueStr || '').trim();
    const m = s.match(/^(\d{4}-\d{2}-\d{2})/);
    return m ? m[1] : '';
  }

  function toGoogleTasksDueIso(ymd) {
    const s = String(ymd || '').trim();
    if (!/^\d{4}-\d{2}-\d{2}$/.test(s)) return null;
    return `${s}T00:00:00.000Z`;
  }

  async function gtasksFetch(url, token, options = {}) {
    if (global.AIGuard && !global.AIGuard.canEgress('tasks')) {
      const err = new Error(global.AIGuard.getEgressBlockReason('tasks') || '로컬 전용 모드에서는 Google Tasks 외부 전송이 차단됩니다.');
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
      const msg = data?.error?.message || `Google Tasks HTTP ${res.status}`;
      const reason = data?.error?.errors?.[0]?.reason || data?.error?.status || '';
      const err = new Error(msg);
      err.status = res.status;
      err.reason = reason;
      throw err;
    }
    if (res.status === 204) return {};
    return res.json();
  }

  async function ensureTasksToken(forceConsent = false) {
    const Auth = global.BrainAuth;
    const Store = global.BrainStore;
    if (!Auth) throw new Error('Google 인증 모듈을 찾을 수 없습니다.');
    if (!forceConsent) {
      const existing = Auth.getDriveAccessToken();
      if (existing) return existing;
    }
    const fbCfg = Store?.state?.settings?.firebaseConfig;
    if (!fbCfg || !Auth.isConfigComplete(fbCfg)) {
      throw new Error('Firebase 설정이 완료되지 않았습니다. 먼저 Google 로그인을 설정해 주세요.');
    }
    await Auth.signInWithGoogle(fbCfg, {
      requestDrive: true,
      requestCalendar: true,
      requestTasks: true,
      forceConsent
    });
    const token = Auth.getDriveAccessToken();
    if (!token) throw new Error('Google Tasks 접근 토큰을 받지 못했습니다.');
    return token;
  }

  function isGoogleTasksImportedDoc(doc) {
    if (!doc || doc.type !== 'doc') return false;
    if (doc.sourceGoogleTasks) return true;
    const tagStr = String(doc.tag || '');
    if (/#구글태스크(?:\s|$)|#GoogleTasks(?:\s|$)/i.test(tagStr)) return true;
    if (Array.isArray(doc.customTags)) {
      return doc.customTags.some((t) => {
        const clean = String(t || '').trim().replace(/^#+/, '').toLowerCase();
        return clean === '구글태스크' || clean === 'googletasks';
      });
    }
    return false;
  }

  function removeDocFromFileSystem(Store, docId) {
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

  function getOrCreateDailyMemoFolder(Store) {
    const root = Store.state.fileSystem;
    if (!root) return null;
    if (!Array.isArray(root.children)) root.children = [];
    let folder = root.children.find((c) => c && c.type === 'folder' && (c.id === 'daily-memos' || c.name === '일일 메모' || c.name === '수신함'));
    if (!folder) {
      folder = Store.touchNode({
        id: 'daily-memos',
        type: 'folder',
        name: '일일 메모',
        icon: '📝',
        children: []
      });
      root.children.unshift(folder);
    }
    if (!Array.isArray(folder.children)) folder.children = [];
    return folder;
  }

  function buildGoogleTaskDetailMarkdown(task, listTitle) {
    const lines = [GTASKS_DETAIL_START, '## ✅ Google Tasks 상세 내역', ''];
    const isDone = task.status === 'completed';
    if (listTitle) lines.push(`- **목록**: ${listTitle}`);
    lines.push(`- **상태**: ${isDone ? '완료됨 ✅' : '진행중 ⬜'}`);
    const dueYmd = extractDueYmd(task.due);
    if (dueYmd) lines.push(`- **마감일**: ${dueYmd}`);
    if (isDone && task.completed) {
      const doneFmt = formatIsoLocal(task.completed);
      if (doneFmt) lines.push(`- **완료시각**: ${doneFmt}`);
    }
    const updFmt = formatIsoLocal(task.updated);
    if (updFmt) lines.push(`- **수정시각**: ${updFmt}`);
    if (task.webViewLink) {
      lines.push(`- **원본 링크**: [Google Tasks에서 보기](${task.webViewLink})`);
    }

    const notes = String(task.notes || '').trim();
    if (notes) {
      lines.push('', '### 📝 메모', '', notes);
    }

    const links = Array.isArray(task.links) ? task.links : [];
    if (links.length > 0) {
      lines.push('', `### 🔗 관련 링크 (${links.length}개)`);
      links.forEach((lk) => {
        if (!lk) return;
        const desc = String(lk.description || lk.type || lk.link || '링크').trim();
        const url = String(lk.link || '').trim();
        lines.push(url ? `- [${desc}](${url})` : `- ${desc}`);
      });
    }

    lines.push('', GTASKS_DETAIL_END);
    return lines.join('\n');
  }

  function mergeGoogleTaskSummary(existingSummary, title, detailBlock) {
    const cur = String(existingSummary || '').trim();
    const sIdx = cur.indexOf(GTASKS_DETAIL_START);
    const eIdx = cur.indexOf(GTASKS_DETAIL_END);
    if (sIdx >= 0 && eIdx > sIdx) {
      const before = cur.slice(0, sIdx).trimEnd();
      const after = cur.slice(eIdx + GTASKS_DETAIL_END.length).trim();
      const head = before || `# ${title}`;
      return `${head}\n\n${detailBlock}${after ? `\n\n${after}` : ''}\n`;
    }
    if (!cur || cur === `# ${title}`) {
      return `# ${title}\n\n${detailBlock}\n`;
    }
    return `${cur}\n\n${detailBlock}\n`;
  }

  function buildPushNotesForDoc(doc) {
    const lines = [];
    const openNa = (Array.isArray(doc.nextActions) ? doc.nextActions : []).find((a) => a && !a.done && String(a.text || '').trim());
    if (openNa) lines.push(`▶ 다음 행동: ${openNa.text}`);
    if (doc.taskPurpose) lines.push(`🎯 목적: ${doc.taskPurpose}`);
    if (doc.location) lines.push(`📍 장소: ${doc.location}`);
    lines.push('[Second Brain OS 동기화 할일]');
    return lines.join('\n');
  }

  async function syncTwoWayGoogleTasks({
    onDone,
    interactive = true,
    silent = false,
    skipDriveSync = false,
    showToast
  } = {}) {
    const Store = global.BrainStore;
    if (!Store) return { ok: false, skipped: 'no_store' };
    if (isSyncing) return { ok: false, skipped: 'busy' };

    const toast = typeof showToast === 'function'
      ? showToast
      : (msg) => {
          if (typeof global.showToast === 'function') global.showToast(msg);
        };

    const preToken = !interactive ? (global.BrainAuth?.getDriveAccessToken?.() || '') : '';
    if (!interactive && !preToken) {
      return { ok: false, skipped: 'no_token' };
    }

    isSyncing = true;
    if (!silent) {
      toast('🔄 Google Tasks 양방향 동기화 중...');
    }

    const runWithToken = async (token) => {
      // 1) 태스크 목록 조회
      const listsRes = await gtasksFetch(`${GTASKS_API_BASE}/users/@me/lists?maxResults=100`, token, { method: 'GET' });
      const taskLists = Array.isArray(listsRes.items) ? listsRes.items : [];
      const defaultList = taskLists[0] || { id: '@default', title: '내 할 일' };

      const allDocs = Store.collectAllNodes(Store.state.fileSystem).filter((n) => n && n.type === 'doc');
      const normTaskKey = (raw) => String(raw || '')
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
      const routineNameSet = new Set();
      const byTaskId = new Map();
      const byTitleDate = new Map();
      const toTrunc52 = (raw) => String(raw || '').replace(/[\\/:*?"<>|]/g, '_').slice(0, 52);
      const registerTaskTitleDate = (d, rawTitle) => {
        const tk = normTaskKey(rawTitle);
        const dd = d.endDate || d.startDate || '';
        if (!tk) return;
        const keyWithDate = `${tk}::${dd}`;
        if (!byTitleDate.has(keyWithDate) || d.completed || !d.sourceGoogleTasks) byTitleDate.set(keyWithDate, d);
        if (!byTitleDate.has(`${tk}::*`) || d.completed || !d.sourceGoogleTasks) byTitleDate.set(`${tk}::*`, d);
      };
      allDocs.forEach((d) => {
        if (d.completed && d.googleTaskId) {
          Store.syncCompletedExternalTombstonesForDoc?.(d, { silent: true, skipPersist: true });
        }
        if (isRoutineDoc(d)) {
          const rk = normTaskKey(d.name);
          if (rk) routineNameSet.add(rk);
        }
        if (d.googleTaskId) byTaskId.set(d.googleTaskId, d);
        registerTaskTitleDate(d, d.name);
        if (d.sourceTitle && d.sourceTitle !== d.name) {
          registerTaskTitleDate(d, d.sourceTitle);
        }
      });

      const remoteTaskIdSet = new Set();
      const remoteTaskById = new Map();
      const SB_GTASKS_MARKER = '[Second Brain OS 동기화 할일]';
      const isGoogleCalendarImportedDoc = (d) => {
        if (!d || d.type !== 'doc') return false;
        if (d.sourceGoogleCalendar) return true;
        const tagStr = String(d.tag || '');
        if (/#구글캘린더(?:\s|$)|#GoogleCalendar(?:\s|$)/i.test(tagStr)) return true;
        if (Array.isArray(d.customTags)) {
          return d.customTags.some((t) => {
            const clean = String(t || '').trim().replace(/^#+/, '').toLowerCase();
            return clean === '구글캘린더' || clean === 'googlecalendar';
          });
        }
        return false;
      };
      const isMilestoneDoc = (d) => {
        if (!d) return false;
        const role = Store.getCardRole ? Store.getCardRole(d) : String(d.cardRole || '');
        return role === 'M' || d.cardKind === 'milestone';
      };
      // Google Calendar 원본(#구글캘린더)과 마일스톤(M)만 Google Calendar 전용
      // 세컨드 브레인에서 할일(T)로 분류된 카드는 시간/다일 여부와 무관하게 Google Tasks 전용 (이중 등록 원천 차단)
      const isCalendarManagedDoc = (d) => {
        if (!d) return false;
        if (d.sourceGoogleTasks) return false;
        if (isGoogleCalendarImportedDoc(d)) return true;
        if (isMilestoneDoc(d)) return true;
        // 사용자가 직접 Google Calendar에 등록한 이벤트(SB 복제본은 GCal 동기화 단계에서 이미 삭제·초기화됨)는 Tasks로 이중 등록하지 않음
        if (d.googleEventId) return true;
        return false;
      };
      let pulledNew = 0;
      let pulledUpdated = 0;
      let pulledDeleted = 0;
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
      const extractTaskProjects = (rawTitle, rawNotes) => {
        const PM = global.BrainProjectMention;
        if (!PM?.extractProjectMentionsAndStrip) {
          return { cleanTitle: rawTitle, matchedProjects: [] };
        }
        const tRes = PM.extractProjectMentionsAndStrip(rawTitle, { createIfMissing: true });
        const nStr = String(rawNotes || '');
        const nRes = nStr.includes('@') ? PM.extractProjectMentionsAndStrip(nStr, { createIfMissing: true }) : { matchedProjects: [] };
        const map = new Map();
        (tRes.matchedProjects || []).forEach((p) => { if (p?.id) map.set(p.id, p); });
        (nRes.matchedProjects || []).forEach((p) => { if (p?.id) map.set(p.id, p); });
        return {
          cleanTitle: (tRes.cleanText || '').trim() || rawTitle,
          matchedProjects: Array.from(map.values())
        };
      };
      const folder = getOrCreateDailyMemoFolder(Store) || Store.state.fileSystem;

      // 2) PULL: Google Tasks -> Second Brain
      for (const list of taskLists) {
        if (!list || !list.id) continue;
        const listTitle = String(list.title || '내 할 일').trim();
        let pageToken = '';
        let safety = 0;
        do {
          safety++;
          const q = `showCompleted=true&showHidden=true&maxResults=100${pageToken ? `&pageToken=${encodeURIComponent(pageToken)}` : ''}`;
          const tasksRes = await gtasksFetch(
            `${GTASKS_API_BASE}/lists/${encodeURIComponent(list.id)}/tasks?${q}`,
            token,
            { method: 'GET' }
          );
          const items = Array.isArray(tasksRes.items) ? tasksRes.items : [];
          items.forEach((t) => {
            if (!t || !t.id || t.deleted) return;
            const rawTitle = String(t.title || '').trim();
            if (!rawTitle) return;
            // 루틴에 등록된 항목은 Google Tasks에서 일반 할일로 중복 가져오기 방지
            if (rawTitle.includes('🔁') || routineNameSet.has(normTaskKey(rawTitle))) {
              return;
            }
            remoteTaskIdSet.add(t.id);
            remoteTaskById.set(t.id, { task: t, listId: list.id });

            const projExt = extractTaskProjects(rawTitle, t.notes);
            const title = projExt.cleanTitle || rawTitle;
            const isDone = t.status === 'completed';
            const dueYmd = extractDueYmd(t.due);
            const remoteUpdatedMs = t.updated ? Date.parse(t.updated) : 0;
            const detailBlock = buildGoogleTaskDetailMarkdown(t, listTitle);
            const tk = normTaskKey(title);
            const truncTitle = toTrunc52(title);
            const tkTrunc = truncTitle !== title ? normTaskKey(truncTitle) : '';
            const existing = byTaskId.get(t.id)
              || (tk && dueYmd ? byTitleDate.get(`${tk}::${dueYmd}`) : null)
              || (tkTrunc && dueYmd ? byTitleDate.get(`${tkTrunc}::${dueYmd}`) : null)
              || (tk && !dueYmd ? byTitleDate.get(`${tk}::*`) : null)
              || (tkTrunc && !dueYmd ? byTitleDate.get(`${tkTrunc}::*`) : null);

            if (existing) {
              // Google Calendar 전용으로 옮겨진 일정(시간 지정/다일/마일스톤)의 옛날 SB 복제 태스크는 재연결·덮어쓰기하지 않고 정리 대상 유지
              if (!existing.sourceGoogleTasks && isCalendarManagedDoc(existing) && String(t.notes || '').includes(SB_GTASKS_MARKER)) {
                return;
              }
              if (!existing.sourceTitle && title) existing.sourceTitle = title;
              if (!existing.googleTaskId) existing.googleTaskId = t.id;
              existing.googleTaskListId = list.id;
              existing.googleTaskListTitle = listTitle;
              byTaskId.set(t.id, existing);

              // 로컬에서 이미 완료 처리한 카드는 PULL로 절대 미완료(false)로 되돌리지 않음!
              // Google Tasks 쪽이 아직 미완료(!isDone)라면 이어지는 PUSH 단계에서 완료(completed)를 반영하도록 유도
              if (existing.completed) {
                Store.recordExternalCompletedTombstone?.('gtasks', t.id, { silent: true, skipPersist: true });
                if (!isDone) {
                  existing.googleTasksSyncedAt = 0;
                  Store.touchNode(existing);
                }
                return;
              }

              const localUpdatedMs = Number(existing.updatedAt || 0);
              const lastSyncedMs = Number(existing.googleTasksSyncedAt || 0);
              const hasLocalEdits = lastSyncedMs > 0 && localUpdatedMs > lastSyncedMs + 1500;
              const needsDetailUpgrade = Number(existing.gtasksDetailVer || 0) < GTASKS_DETAIL_VER;
              if (!hasLocalEdits && (remoteUpdatedMs > Math.max(localUpdatedMs, lastSyncedMs) + 2000 || needsDetailUpgrade)) {
                existing.completed = isDone;
                if (isDone && t.completed) {
                  const cMs = Date.parse(t.completed);
                  if (Number.isFinite(cMs)) existing.completedAt = cMs;
                }
                if (dueYmd) {
                  existing.startDate = dueYmd;
                  existing.endDate = dueYmd;
                  if (!existing.dailyDate) existing.dailyDate = dueYmd;
                }
                existing.summary = mergeGoogleTaskSummary(existing.summary, title, detailBlock);
                existing.gtasksDetailVer = GTASKS_DETAIL_VER;
                Store.touchNode(existing);
                existing.googleTasksSyncedAt = Date.now();
                pulledUpdated++;
              }
              if (projExt.matchedProjects.length > 0) {
                linkDocToProjects(existing, projExt.matchedProjects);
              }
            } else {
              // 이미 완료 처리되어 tombstone에 기록된 Google Tasks 항목은 재수입 원천 차단
              if (Store.isExternalCompletedTombstoned?.('gtasks', t.id)) {
                return;
              }
              const todayYmd = ymdFromDate(new Date());
              // 이미 완료된 옛날 Google Tasks나 이미 기간이 지난 과거 태스크(dueYmd < 오늘)는 새 카드로 다시 가져오지 않음
              if (isDone || (dueYmd && dueYmd < todayYmd)) {
                return;
              }
              const safeName = `${title.replace(/[\\/:*?"<>|]/g, '_').slice(0, 52)}.md`;
              const newDoc = Store.touchNode({
                id: Store.genId(),
                type: 'doc',
                name: safeName,
                sourceTitle: title,
                icon: isDone ? '✅' : '☑️',
                tag: '#할일 #구글태스크',
                customTags: ['구글태스크'],
                sourceGoogleTasks: true,
                cardRole: 'T',
                cardKind: 'task',
                isSchedule: Boolean(dueYmd),
                completed: isDone,
                completedAt: isDone && t.completed && Number.isFinite(Date.parse(t.completed)) ? Date.parse(t.completed) : (isDone ? Date.now() : 0),
                startDate: dueYmd,
                endDate: dueYmd,
                googleTaskId: t.id,
                googleTaskListId: list.id,
                googleTaskListTitle: listTitle,
                gtasksDetailVer: GTASKS_DETAIL_VER,
                googleTasksSyncedAt: Date.now(),
                summary: `# ${title}\n\n${detailBlock}\n`,
                dailyDate: dueYmd || todayYmd
              });
              folder.children.unshift(newDoc);
              byTaskId.set(t.id, newDoc);
              if (tk) byTitleDate.set(`${tk}::${dueYmd}`, newDoc);
              if (tkTrunc) byTitleDate.set(`${tkTrunc}::${dueYmd}`, newDoc);
              if (projExt.matchedProjects.length > 0) {
                linkDocToProjects(newDoc, projExt.matchedProjects);
              }
              pulledNew++;
            }
          });
          pageToken = tasksRes.nextPageToken || '';
        } while (pageToken && safety < 5);
      }
      if (relationsChanged) {
        Store.persistRelations?.();
      }
      Store.persistCompletedExternalIds?.({ silent: true });

      // 2-B) DELETE: Google Tasks에서 삭제된 sourceGoogleTasks 카드 정리
      allDocs.forEach((d) => {
        if (!isGoogleTasksImportedDoc(d)) return;
        if (!d.googleTaskId || !remoteTaskIdSet.has(d.googleTaskId)) {
          if (removeDocFromFileSystem(Store, d.id)) {
            pulledDeleted++;
          }
        }
      });

      // 2-C) DEDUPE REMOTE: Google Calendar 전용(시간 지정/다일/마일스톤)으로 관리되는 카드에 과거 SB가 중복 등록한 Google Task 제거
      let dedupedRemoteTasks = 0;
      const curDocsAfterPull = Store.collectAllNodes(Store.state.fileSystem).filter((n) => n && n.type === 'doc');
      for (const d of curDocsAfterPull) {
        if (!d.googleTaskId || d.sourceGoogleTasks || !isCalendarManagedDoc(d)) continue;
        const entry = remoteTaskById.get(d.googleTaskId);
        if (!entry || !String(entry.task?.notes || '').includes(SB_GTASKS_MARKER)) continue;
        try {
          await gtasksFetch(
            `${GTASKS_API_BASE}/lists/${encodeURIComponent(entry.listId)}/tasks/${encodeURIComponent(d.googleTaskId)}`,
            token,
            { method: 'DELETE' }
          );
          d.googleTaskId = '';
          d.googleTaskListId = '';
          d.googleTaskListTitle = '';
          d.googleTasksSyncedAt = 0;
          dedupedRemoteTasks++;
        } catch (err) {
          if (err?.status === 401 || err?.status === 403) throw err;
          if (err?.status === 404 || err?.status === 410) {
            d.googleTaskId = '';
            d.googleTaskListId = '';
            d.googleTaskListTitle = '';
            d.googleTasksSyncedAt = 0;
          }
        }
      }

      // 3) PUSH: Second Brain -> Google Tasks
      const now = new Date();
      const winStart = ymdFromDate(addDays(now, -7));
      const winEnd = ymdFromDate(addDays(now, 30));

      const docsToPush = Store.collectAllNodes(Store.state.fileSystem)
        .filter((d) => {
          if (!d || d.type !== 'doc') return false;
          // 외부 앱 연동(Supabase daily_cards) 카드는 Google Calendar 전용 경로로만 동기화하고 Google Tasks에서는 제외
          if (d.cardOrigin === 'external_app' || d.externalOrigin?.externalCardId) return false;
          // 메모/노트/소스/자료/장소/행동 카드는 Google Tasks로 보내지 않음
          const role = Store.getCardRole ? Store.getCardRole(d) : String(d.cardRole || '');
          if (role === 'N' || role === 'S' || role === 'R' || role === 'L' || role === 'A' || d.cardKind === 'memo' || d.cardKind === 'note' || d.isQuickMemo) {
            return false;
          }
          // 루틴 카드는 Google Tasks로 중복 푸시하지 않음
          if (d.routine?.enabled || global.BrainViewEngine?.isRoutineEnabled?.(d)) return false;
          // 구글 캘린더 전용(시간 지정/다일/마일스톤/GCal 원본)은 Google Tasks로 중복 푸시하지 않음 (단, 이미 연결된 완료 할일 T의 완료 상태 반영은 허용)
          if (isCalendarManagedDoc(d) && !(d.googleTaskId && d.completed && role === 'T' && !d.sourceGoogleCalendar)) return false;
          // 이미 Google Tasks와 연결된 문서: 로컬 수정이 있는 경우만 푸시
          if (d.googleTaskId) {
            return Number(d.updatedAt || 0) > Number(d.googleTasksSyncedAt || 0) + 1500;
          }
          // 아직 연결되지 않은 로컬 할일: 미완료 + 할일(T) 카드 + (오늘 핵심 또는 최근/향후 30일 이내 날짜 배정)
          if (d.completed) return false;
          const isTaskCard = role === 'T' || d.cardRole === 'T' || d.cardKind === 'task' || /#할일/.test(String(d.tag || ''));
          if (!isTaskCard) return false;
          if (d.isTodayCore) return true;
          const dDate = d.endDate || d.startDate || '';
          return Boolean(dDate && dDate >= winStart && dDate <= winEnd);
        })
        .slice(0, 60);

      let pushedCreated = 0;
      let pushedUpdated = 0;
      let pushFailed = 0;

      for (const doc of docsToPush) {
        const cleanTitle = String(doc.name || '할일').replace(/\.md$/i, '').trim() || '할일';
        const dueYmd = doc.endDate || doc.startDate || '';
        const dueIso = toGoogleTasksDueIso(dueYmd);
        const bodyObj = doc.completed
          ? { title: cleanTitle, status: 'completed' }
          : { title: cleanTitle, status: 'needsAction', completed: null };
        if (dueIso) bodyObj.due = dueIso;
        if (!doc.sourceGoogleTasks) {
          bodyObj.notes = buildPushNotesForDoc(doc);
        }

        const listId = doc.googleTaskListId || defaultList.id || '@default';
        if (doc.googleTaskId) {
          try {
            await gtasksFetch(
              `${GTASKS_API_BASE}/lists/${encodeURIComponent(listId)}/tasks/${encodeURIComponent(doc.googleTaskId)}`,
              token,
              {
                method: 'PATCH',
                headers: { 'Content-Type': 'application/json' },
                body: JSON.stringify(bodyObj)
              }
            );
            doc.googleTasksSyncedAt = Date.now();
            pushedUpdated++;
          } catch (err) {
            if (err?.status === 401 || err?.status === 403) throw err;
            pushFailed++;
            console.warn('[GTasks PATCH error]', cleanTitle, err);
          }
        } else {
          try {
            const created = await gtasksFetch(
              `${GTASKS_API_BASE}/lists/${encodeURIComponent(listId)}/tasks`,
              token,
              {
                method: 'POST',
                headers: { 'Content-Type': 'application/json' },
                body: JSON.stringify(bodyObj)
              }
            );
            if (created?.id) {
              doc.googleTaskId = created.id;
              doc.googleTaskListId = listId;
              doc.googleTaskListTitle = defaultList.title || '내 할 일';
              doc.googleTasksSyncedAt = Date.now();
              pushedCreated++;
            }
          } catch (err) {
            if (err?.status === 401 || err?.status === 403) throw err;
            pushFailed++;
            console.warn('[GTasks POST error]', cleanTitle, err);
          }
        }
      }

      if (pulledNew > 0 || pulledUpdated > 0 || pulledDeleted > 0 || dedupedRemoteTasks > 0 || pushedCreated > 0 || pushedUpdated > 0) {
        Store.persistFS();
        if (!skipDriveSync && global.BrainAppAuth?.scheduleDriveSync) {
          global.BrainAppAuth.scheduleDriveSync();
        }
      }
      lastSyncAt = Date.now();
      return {
        ok: true,
        listCount: taskLists.length,
        pulledNew,
        pulledUpdated,
        pulledDeleted,
        dedupedRemoteTasks,
        pushedCreated,
        pushedUpdated,
        pushFailed
      };
    };

    try {
      let token = interactive ? await ensureTasksToken(false) : preToken;
      let res;
      try {
        res = await runWithToken(token);
      } catch (err) {
        const msg = String(err?.message || '').toLowerCase();
        const reason = String(err?.reason || '').toLowerCase();
        const isScopeOrAuth = err?.status === 401
          || (err?.status === 403 && (reason.includes('insufficient') || msg.includes('insufficient') || msg.includes('scope')));
        if (isScopeOrAuth && interactive) {
          if (!silent) toast('🔑 Google Tasks 접근 권한 승인을 위해 다시 로그인합니다...');
          token = await ensureTasksToken(true);
          res = await runWithToken(token);
        } else {
          throw err;
        }
      }

      if (typeof onDone === 'function') {
        try { onDone(res); } catch (_) {}
      }
      if (!silent && res?.ok) {
        const pulledCnt = (res.pulledNew || 0) + (res.pulledUpdated || 0);
        const pushedCnt = (res.pushedCreated || 0) + (res.pushedUpdated || 0);
        const delPart = res.pulledDeleted > 0 ? ` · 삭제 ${res.pulledDeleted}건` : '';
        const dedupePart = res.dedupedRemoteTasks > 0 ? ` · 중복정리 ${res.dedupedRemoteTasks}건` : '';
        const failPart = res.pushFailed > 0 ? ` · 실패 ${res.pushFailed}건` : '';
        toast(`✅ Google Tasks 동기화 완료! (가져옴 ${pulledCnt}건${delPart}${dedupePart} · 보냄 ${pushedCnt}건${failPart})`);
      }
      return res;
    } catch (err) {
      if (!silent) {
        const msg = String(err?.message || '');
        if (/not been used|disabled|accessNotConfigured/i.test(msg)) {
          toast('⚠️ Google Cloud Console에서 [Google Tasks API]를 먼저 사용 설정(Enable)해 주세요.');
        } else {
          toast(`⚠️ Google Tasks 동기화 실패: ${msg || err}`);
        }
      }
      return { ok: false, error: err };
    } finally {
      isSyncing = false;
    }
  }

  // 완료/미완료 토글 시 연결된 Google Tasks 항목에 즉시 status PATCH (토큰/ID 없으면 조용히 스킵, 다음 동기화에서 자동 반영)
  async function pushTaskCompletionNow(doc) {
    if (!doc || !doc.googleTaskId) return { ok: false, skipped: 'no_task_id' };
    const token = global.BrainAuth?.getDriveAccessToken?.() || '';
    if (!token) return { ok: false, skipped: 'no_token' };
    if (global.AIGuard && !global.AIGuard.canEgress('tasks')) return { ok: false, skipped: 'egress_blocked' };
    const listId = doc.googleTaskListId || '@default';
    const patchBody = doc.completed
      ? { status: 'completed' }
      : { status: 'needsAction', completed: null };
    try {
      await gtasksFetch(
        `${GTASKS_API_BASE}/lists/${encodeURIComponent(listId)}/tasks/${encodeURIComponent(doc.googleTaskId)}`,
        token,
        {
          method: 'PATCH',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify(patchBody)
        }
      );
      doc.googleTasksSyncedAt = Date.now();
      global.BrainStore?.persistFS?.({ silent: true });
      return { ok: true, status: patchBody.status };
    } catch (err) {
      console.warn('[GTasks completion PATCH deferred]', doc.name, err);
      return { ok: false, error: err };
    }
  }

  global.BrainGoogleTasks = {
    syncTwoWayGoogleTasks,
    pushTaskCompletionNow,
    isSyncing: () => isSyncing,
    getLastSyncAt: () => lastSyncAt
  };
})(window);
