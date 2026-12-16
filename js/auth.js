(function (global) {
  'use strict';

  const FIREBASE_SDK_VERSION = '10.14.1';
  const DRIVE_SCOPE = 'https://www.googleapis.com/auth/drive';
  const CALENDAR_SCOPE = 'https://www.googleapis.com/auth/calendar';
  const TASKS_SCOPE = 'https://www.googleapis.com/auth/tasks';
  const DRIVE_TOKEN_KEY = 'brainOS_drive_access_token_v2';
  const DRIVE_TOKEN_EXP_KEY = 'brainOS_drive_access_exp_v2';
  const DRIVE_TOKEN_EMAIL_KEY = 'brainOS_drive_access_email_v2';
  const DRIVE_TOKEN_SCOPE_VER_KEY = 'brainOS_drive_access_scope_ver_v2';
  const CURRENT_OAUTH_SCOPE_VER = 2; // v2: drive + calendar(full) + tasks
  const DRIVE_CONSENTED_KEY = 'brainOS_drive_consented_emails_v1';
  const LAST_ACCOUNT_KEY = 'brainOS_last_account_v1';
  const DRIVE_TOKEN_TTL_MS = 55 * 60 * 1000; // Google OAuth access token ~60m

  let sdkLoadPromise = null;
  let firebaseApp = null;
  let firebaseAuth = null;
  let unsubscribeAuth = null;
  let activeConfigKey = '';
  let currentUser = null;
  let stateChangeCallback = null;

  function getConsentedEmails() {
    try {
      const raw = localStorage.getItem(DRIVE_CONSENTED_KEY);
      const arr = raw ? JSON.parse(raw) : [];
      return new Set(Array.isArray(arr) ? arr.map((e) => String(e).toLowerCase()) : []);
    } catch (_) {
      return new Set();
    }
  }

  function markEmailConsented(email) {
    const clean = String(email || '').trim().toLowerCase();
    if (!clean) return;
    try {
      const set = getConsentedEmails();
      set.add(clean);
      localStorage.setItem(DRIVE_CONSENTED_KEY, JSON.stringify(Array.from(set)));
    } catch (_) {}
  }

  function hasConsentedBefore(email) {
    const clean = String(email || '').trim().toLowerCase();
    if (!clean) return getConsentedEmails().size > 0;
    return getConsentedEmails().has(clean);
  }

  function saveLastAccount(acc) {
    if (!acc || !acc.email) return;
    try {
      localStorage.setItem(LAST_ACCOUNT_KEY, JSON.stringify({
        email: String(acc.email).trim().toLowerCase(),
        name: String(acc.name || acc.email),
        picture: String(acc.picture || ''),
        isGuest: Boolean(acc.isGuest),
        savedAt: Date.now()
      }));
    } catch (_) {}
  }

  function getLastAccount() {
    try {
      const raw = localStorage.getItem(LAST_ACCOUNT_KEY);
      if (!raw) return null;
      const parsed = JSON.parse(raw);
      return parsed && parsed.email ? parsed : null;
    } catch (_) {
      return null;
    }
  }

  function clearLastAccount() {
    try { localStorage.removeItem(LAST_ACCOUNT_KEY); } catch (_) {}
  }

  let memDriveToken = null; // { token, exp, email, scopeVer }

  function getTokenScopeVersion() {
    if (memDriveToken && memDriveToken.token && Date.now() < memDriveToken.exp) {
      return Number(memDriveToken.scopeVer || CURRENT_OAUTH_SCOPE_VER);
    }
    try {
      const sv = sessionStorage.getItem(DRIVE_TOKEN_SCOPE_VER_KEY);
      if (sv) return Number(sv);
    } catch (_) {}
    try {
      const lv = localStorage.getItem(DRIVE_TOKEN_SCOPE_VER_KEY);
      if (lv) return Number(lv);
    } catch (_) {}
    return 1;
  }

  function extractOAuthAccessToken(result) {
    if (!result) return '';
    if (result?.credential?.accessToken) return String(result.credential.accessToken);
    try {
      const cred = global.firebase?.auth?.GoogleAuthProvider?.credentialFromResult?.(result);
      if (cred?.accessToken) return String(cred.accessToken);
    } catch (_) {}
    if (result?.credential?.oauthAccessToken) return String(result.credential.oauthAccessToken);
    if (result?._tokenResponse?.oauthAccessToken) return String(result._tokenResponse.oauthAccessToken);
    return '';
  }

  function saveDriveToken(token, email) {
    const cleanToken = String(token || '').trim();
    if (!cleanToken) return;
    const cleanEmail = String(email || '').trim().toLowerCase();
    const expMs = Date.now() + DRIVE_TOKEN_TTL_MS;
    const expStr = String(expMs);
    const verStr = String(CURRENT_OAUTH_SCOPE_VER);

    // 1) 메모리 캐시에 최우선 저장 (localStorage 용량 초과 시에도 토큰 유지)
    memDriveToken = {
      token: cleanToken,
      exp: expMs,
      email: cleanEmail,
      scopeVer: CURRENT_OAUTH_SCOPE_VER
    };

    // 2) sessionStorage에 독립 저장
    try {
      sessionStorage.setItem(DRIVE_TOKEN_KEY, cleanToken);
      sessionStorage.setItem(DRIVE_TOKEN_EXP_KEY, expStr);
      sessionStorage.setItem(DRIVE_TOKEN_EMAIL_KEY, cleanEmail);
      sessionStorage.setItem(DRIVE_TOKEN_SCOPE_VER_KEY, verStr);
    } catch (_) {}

    // 3) localStorage에 독립 저장 (QuotaExceededError가 발생해도 위 1, 2는 유지)
    try {
      localStorage.setItem(DRIVE_TOKEN_KEY, cleanToken);
      localStorage.setItem(DRIVE_TOKEN_EXP_KEY, expStr);
      localStorage.setItem(DRIVE_TOKEN_EMAIL_KEY, cleanEmail);
      localStorage.setItem(DRIVE_TOKEN_SCOPE_VER_KEY, verStr);
    } catch (err) {
      console.warn('[BrainAuth] localStorage token persist skipped:', err?.name || err);
    }

    if (cleanEmail) markEmailConsented(cleanEmail);
    try {
      if (typeof global.dispatchEvent === 'function' && typeof CustomEvent === 'function') {
        global.dispatchEvent(new CustomEvent('brain-oauth-token-ready', { detail: { email: cleanEmail } }));
      }
    } catch (_) {}
  }

  function clearDriveAccessToken() {
    memDriveToken = null;
    try {
      sessionStorage.removeItem(DRIVE_TOKEN_KEY);
      sessionStorage.removeItem(DRIVE_TOKEN_EXP_KEY);
      sessionStorage.removeItem(DRIVE_TOKEN_EMAIL_KEY);
      sessionStorage.removeItem(DRIVE_TOKEN_SCOPE_VER_KEY);
    } catch (_) {}
    try {
      localStorage.removeItem(DRIVE_TOKEN_KEY);
      localStorage.removeItem(DRIVE_TOKEN_EXP_KEY);
      localStorage.removeItem(DRIVE_TOKEN_EMAIL_KEY);
      localStorage.removeItem(DRIVE_TOKEN_SCOPE_VER_KEY);
    } catch (_) {}
  }

  function readTokenFromStorage(storage) {
    try {
      const token = storage.getItem(DRIVE_TOKEN_KEY);
      const exp = Number(storage.getItem(DRIVE_TOKEN_EXP_KEY) || 0);
      const email = String(storage.getItem(DRIVE_TOKEN_EMAIL_KEY) || '').trim().toLowerCase();
      const scopeVer = Number(storage.getItem(DRIVE_TOKEN_SCOPE_VER_KEY) || 1);
      if (token && exp && Date.now() < exp) {
        return { token, exp, email, scopeVer };
      }
    } catch (_) {}
    return null;
  }

  function getDriveAccessToken() {
    const user = getUser() || getLastAccount();
    const userEmail = String(user?.email || '').trim().toLowerCase();
    const isEmailMatch = (tokEmail) => !tokEmail || !userEmail || tokEmail === userEmail;

    // 1) 메모리 캐시 우선 확인
    if (memDriveToken && memDriveToken.token && Date.now() < memDriveToken.exp) {
      if (user && isEmailMatch(memDriveToken.email)) {
        return memDriveToken.token;
      }
    }

    // 2) sessionStorage -> localStorage 순으로 유효한 토큰 확인
    const fromSess = readTokenFromStorage(sessionStorage);
    if (fromSess && user && isEmailMatch(fromSess.email)) {
      memDriveToken = fromSess;
      return fromSess.token;
    }

    const fromLocal = readTokenFromStorage(localStorage);
    if (fromLocal && user && isEmailMatch(fromLocal.email)) {
      memDriveToken = fromLocal;
      return fromLocal.token;
    }

    return null;
  }

  function hasDriveAccess() {
    return Boolean(getDriveAccessToken());
  }

  function isFileProtocol() {
    return global.location && global.location.protocol === 'file:';
  }

  function isInAppBrowser() {
    const ua = String(global.navigator?.userAgent || '');
    return /KAKAOTALK|NAVER\(|Line\/|Instagram|FBAN|FBAV|DaumApps|Whale\/.*Mobile.*wv|; wv\)/i.test(ua);
  }

  function isMobileBrowser() {
    const ua = String(global.navigator?.userAgent || '');
    const uaMobile = /Android|iPhone|iPad|iPod|Mobile|webOS|BlackBerry|IEMobile|Opera Mini/i.test(ua);
    const coarse = typeof global.matchMedia === 'function' && global.matchMedia('(pointer: coarse)').matches;
    const narrow = typeof global.innerWidth === 'number' && global.innerWidth <= 820;
    return uaMobile || (coarse && narrow);
  }

  function normalizeConfig(cfg) {
    const c = cfg || {};
    const out = {
      apiKey: String(c.apiKey || '').trim(),
      authDomain: String(c.authDomain || '').trim(),
      projectId: String(c.projectId || '').trim()
    };
    if (c.storageBucket) out.storageBucket = String(c.storageBucket).trim();
    if (c.messagingSenderId) out.messagingSenderId = String(c.messagingSenderId).trim();
    if (c.appId) out.appId = String(c.appId).trim();
    return out;
  }

  function isConfigComplete(cfg) {
    const c = normalizeConfig(cfg);
    return Boolean(c.apiKey && c.authDomain && c.projectId);
  }

  // Firebase Console에서 복사한 const firebaseConfig = { ... } 전체 텍스트를 자동 파싱
  function parseFirebaseConfigText(rawText) {
    const text = String(rawText || '').trim();
    if (!text) return null;

    const extract = (key) => {
      const re = new RegExp(`["']?${key}["']?\\s*:\\s*["']([^"']+)["']`);
      const m = text.match(re);
      return m ? m[1].trim() : '';
    };

    const parsed = {
      apiKey: extract('apiKey'),
      authDomain: extract('authDomain'),
      projectId: extract('projectId'),
      storageBucket: extract('storageBucket'),
      messagingSenderId: extract('messagingSenderId'),
      appId: extract('appId')
    };

    if (!parsed.apiKey && !parsed.authDomain && !parsed.projectId) {
      return null;
    }
    if (!parsed.authDomain && parsed.projectId) {
      parsed.authDomain = `${parsed.projectId}.firebaseapp.com`;
    }
    return parsed;
  }

  function loadScript(src) {
    return new Promise((resolve, reject) => {
      const existing = document.querySelector(`script[src="${src}"]`);
      if (existing && existing.dataset.loaded === 'true') {
        resolve();
        return;
      }
      const script = document.createElement('script');
      script.src = src;
      script.async = true;
      script.onload = () => {
        script.dataset.loaded = 'true';
        resolve();
      };
      script.onerror = () => reject(new Error(`스크립트 로드 실패: ${src}`));
      document.head.appendChild(script);
    });
  }

  async function ensureFirebaseSdk() {
    if (global.firebase && global.firebase.auth) return;
    if (!sdkLoadPromise) {
      sdkLoadPromise = (async () => {
        await loadScript(`https://www.gstatic.com/firebasejs/${FIREBASE_SDK_VERSION}/firebase-app-compat.js`);
        await loadScript(`https://www.gstatic.com/firebasejs/${FIREBASE_SDK_VERSION}/firebase-auth-compat.js`);
      })().catch((err) => {
        sdkLoadPromise = null;
        throw err;
      });
    }
    await sdkLoadPromise;
  }

  function formatFirebaseUser(fbUser) {
    if (!fbUser || !fbUser.email) return null;
    return {
      uid: fbUser.uid,
      email: String(fbUser.email).trim().toLowerCase(),
      name: fbUser.displayName || fbUser.email,
      picture: fbUser.photoURL || '',
      emailVerified: fbUser.emailVerified !== false
    };
  }

  async function init(firebaseConfig, onChange) {
    if (typeof onChange === 'function') {
      stateChangeCallback = onChange;
    }

    const cfg = normalizeConfig(firebaseConfig);
    if (!isConfigComplete(cfg) || isFileProtocol()) {
      currentUser = null;
      return false;
    }

    const nextKey = `${cfg.apiKey}|${cfg.authDomain}|${cfg.projectId}`;
    if (firebaseAuth && activeConfigKey === nextKey) {
      return true;
    }

    await ensureFirebaseSdk();

    if (unsubscribeAuth) {
      unsubscribeAuth();
      unsubscribeAuth = null;
    }

    const FIXED_APP_NAME = 'sb-auth-main';
    const existingApp = Array.isArray(global.firebase.apps)
      ? global.firebase.apps.find((a) => a && a.name === FIXED_APP_NAME)
      : null;

    if (existingApp) {
      const exOpt = existingApp.options || {};
      const exKey = `${exOpt.apiKey || ''}|${exOpt.authDomain || ''}|${exOpt.projectId || ''}`;
      if (exKey === nextKey) {
        firebaseApp = existingApp;
      } else {
        try { await existingApp.delete(); } catch (_) {}
        firebaseApp = global.firebase.initializeApp(cfg, FIXED_APP_NAME);
      }
    } else {
      firebaseApp = global.firebase.initializeApp(cfg, FIXED_APP_NAME);
    }
    firebaseAuth = firebaseApp.auth();
    activeConfigKey = nextKey;

    try {
      await firebaseAuth.setPersistence(global.firebase.auth.Auth.Persistence.LOCAL);
    } catch (_) {}

    currentUser = formatFirebaseUser(firebaseAuth.currentUser);

    // 모바일 signInWithRedirect 복귀 결과 처리 (사용자 + Drive/Calendar OAuth 토큰 저장)
    try {
      const redirRes = await firebaseAuth.getRedirectResult();
      if (redirRes && redirRes.user) {
        currentUser = formatFirebaseUser(redirRes.user);
        if (currentUser && currentUser.email) {
          saveLastAccount({ ...currentUser, isGuest: false });
        }
        const redirToken = extractOAuthAccessToken(redirRes);
        if (redirToken && currentUser) {
          saveDriveToken(redirToken, currentUser.email);
        }
        if (typeof stateChangeCallback === 'function' && currentUser) {
          stateChangeCallback(currentUser);
        }
      }
    } catch (redirErr) {
      console.warn('[BrainAuth] getRedirectResult warning:', redirErr?.code || redirErr?.message || redirErr);
    }

    await new Promise((resolve) => {
      let settled = false;
      const done = () => {
        if (settled) return;
        settled = true;
        resolve();
      };
      const timer = setTimeout(done, 1500);
      unsubscribeAuth = firebaseAuth.onAuthStateChanged((fbUser) => {
        currentUser = formatFirebaseUser(fbUser);
        if (currentUser && currentUser.email) {
          saveLastAccount({ ...currentUser, isGuest: false });
        }
        if (typeof stateChangeCallback === 'function') {
          stateChangeCallback(currentUser);
        }
        clearTimeout(timer);
        done();
      });
    });

    return true;
  }

  async function signInWithGoogle(firebaseConfig, options = {}) {
    if (isFileProtocol()) {
      throw new Error(
        'Firebase Google 로그인은 file://에서 동작하지 않습니다. local-bridge/로컬연결_실행.bat으로 http://localhost:4820을 열거나 GitHub Pages에서 접속해 주세요.'
      );
    }

    const cfg = normalizeConfig(firebaseConfig);
    if (!isConfigComplete(cfg)) {
      throw new Error('먼저 아래에 Firebase 설정(apiKey, authDomain, projectId)을 입력하고 저장해 주세요.');
    }

    // 인앱 브라우저(카카오톡·네이버 등)는 Google OAuth 정책상 차단되므로 즉시 안내
    if (isInAppBrowser()) {
      throw new Error(
        '카카오톡·네이버 등 인앱 브라우저에서는 Google 로그인이 차단됩니다. 우측 상단(또는 하단) 메뉴에서 [외부 브라우저(Chrome/Safari)로 열기]를 눌러 접속해 주세요.'
      );
    }

    // 이미 같은 설정으로 초기화되어 있으면 await 없이 바로 진행 (모바일 브라우저 탭 제스처 유지!)
    const nextKey = `${cfg.apiKey}|${cfg.authDomain}|${cfg.projectId}`;
    if (!firebaseAuth || activeConfigKey !== nextKey) {
      await init(cfg, stateChangeCallback);
    }

    const provider = new global.firebase.auth.GoogleAuthProvider();
    if (options.requestDrive !== false) {
      provider.addScope(DRIVE_SCOPE);
      provider.addScope(CALENDAR_SCOPE);
      provider.addScope(TASKS_SCOPE);
    } else {
      if (options.requestCalendar) provider.addScope(CALENDAR_SCOPE);
      if (options.requestTasks) provider.addScope(TASKS_SCOPE);
    }

    const customParams = {};
    const hintEmail = String(options.loginHint || (!options.switchAccount ? getLastAccount()?.email : '') || '').trim().toLowerCase();
    if (hintEmail && !options.switchAccount) {
      customParams.login_hint = hintEmail;
    }
    if (options.forceConsent) {
      customParams.prompt = 'consent';
    } else if (options.switchAccount) {
      customParams.prompt = 'select_account';
    } else if (options.requestDrive !== false && !hasConsentedBefore(hintEmail)) {
      // 첫 동의 때만 consent 요청, 이후에는 동의/계정선택 창을 다시 띄우지 않음
      customParams.prompt = hintEmail ? 'consent' : 'select_account consent';
    } else if (options.prompt) {
      customParams.prompt = options.prompt;
    }
    if (Object.keys(customParams).length > 0) {
      provider.setCustomParameters(customParams);
    }

    // 명시적으로 리다이렉트 요청 시에만 바로 redirect 사용
    if (options.useRedirect) {
      await firebaseAuth.signInWithRedirect(provider);
      return null;
    }

    // 최신 모바일 브라우저(Safari ITP / Chrome 3rd-party storage 차단)에서는
    // github.io <-> firebaseapp.com 간 signInWithRedirect 세션이 유실될 수 있으므로
    // 사용자 탭 제스처 안에서 signInWithPopup을 우선 시도하고, 팝업이 차단될 때만 redirect로 폴백합니다.
    try {
      const result = await firebaseAuth.signInWithPopup(provider);
      currentUser = formatFirebaseUser(result.user);
      if (currentUser && currentUser.email) {
        saveLastAccount({ ...currentUser, isGuest: false });
      }
      const accessToken = extractOAuthAccessToken(result);
      if (accessToken && currentUser) {
        saveDriveToken(accessToken, currentUser.email);
      }
      return currentUser;
    } catch (err) {
      const code = err?.code || '';
      if (code === 'auth/popup-blocked' || code === 'auth/operation-not-supported-in-this-environment') {
        if (isMobileBrowser()) {
          await firebaseAuth.signInWithRedirect(provider);
          return null;
        }
        throw new Error('브라우저에서 로그인 팝업이 차단되었습니다. 팝업 차단을 해제하고 다시 시도해 주세요.');
      }
      if (code === 'auth/popup-closed-by-user') {
        throw new Error('Google 로그인 창이 닫혔습니다.');
      }
      if (code === 'auth/unauthorized-domain') {
        throw new Error(
          `현재 도메인(${global.location.hostname})이 Firebase 승인된 도메인에 없습니다. Firebase Console → Authentication → Settings → 승인된 도메인에 추가해 주세요.`
        );
      }
      if (code === 'auth/operation-not-allowed') {
        throw new Error(
          'Firebase Console → Authentication → Sign-in method에서 [Google] 로그인을 사용 설정(ON)해 주세요.'
        );
      }
      if (code === 'auth/invalid-api-key') {
        throw new Error('Firebase apiKey가 올바르지 않습니다. firebaseConfig 값을 다시 확인해 주세요.');
      }
      throw new Error(err?.message || 'Firebase Google 로그인에 실패했습니다.');
    }
  }

  async function reconnectDrive(firebaseConfig, forceConsent = false) {
    const user = getUser();
    return signInWithGoogle(firebaseConfig, {
      requestDrive: true,
      loginHint: user?.email || '',
      forceConsent
    });
  }

  async function signOut() {
    currentUser = null;
    clearDriveAccessToken();
    if (firebaseAuth) {
      try {
        await firebaseAuth.signOut();
      } catch (_) {}
    }
  }

  function getUser() {
    if (firebaseAuth && firebaseAuth.currentUser) {
      currentUser = formatFirebaseUser(firebaseAuth.currentUser);
    }
    return currentUser;
  }

  async function getToken(forceRefresh = false) {
    if (!firebaseAuth || !firebaseAuth.currentUser) return null;
    try {
      return await firebaseAuth.currentUser.getIdToken(forceRefresh);
    } catch (_) {
      return null;
    }
  }

  function isSignedIn() {
    return Boolean(getUser());
  }

  function isOwner(ownerEmail) {
    const user = getUser();
    const target = String(ownerEmail || '').trim().toLowerCase();
    if (!user || !target || !user.emailVerified) return false;
    return user.email === target;
  }

  global.BrainAuth = {
    DRIVE_SCOPE,
    CALENDAR_SCOPE,
    TASKS_SCOPE,
    CURRENT_OAUTH_SCOPE_VER,
    isFileProtocol,
    isMobileBrowser,
    isInAppBrowser,
    isConfigComplete,
    parseFirebaseConfigText,
    init,
    signInWithGoogle,
    reconnectDrive,
    signOut,
    getUser,
    getToken,
    getDriveAccessToken,
    getTokenScopeVersion,
    hasDriveAccess,
    clearDriveAccessToken,
    saveLastAccount,
    getLastAccount,
    clearLastAccount,
    hasConsentedBefore,
    isSignedIn,
    isOwner
  };
})(window);
