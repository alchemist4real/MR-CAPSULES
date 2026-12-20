/* ── PWA helper: theme-color sync, release modal, arrow install guide, Web Push (VAPID) ── */
(function () {
  const CONTENT_ETAG_KEY = 'mr_last_content_etag';
  const ALERTS_ENABLED_KEY = 'mr_content_alerts';
  const RELEASE_HIDE_KEY = 'mr_release_modal_hide_v1';
  const RELEASE_SESSION_KEY = 'mr_release_modal_seen_v1';
  const RELEASE_START_MS = Date.parse('2026-12-19T00:00:00+07:00');
  const RELEASE_END_MS = Date.parse('2026-12-26T23:59:59+07:00');
  const AVOCADO_BG = '#DCF4A2';
  const CHROME_BG = '#ECEEF1';

  const isStandalone = () =>
    (window.matchMedia && window.matchMedia('(display-mode: standalone)').matches) ||
    window.navigator.standalone === true;

  const isNativeApk = () => /MrCapsulesApp\//i.test(navigator.userAgent || '');

  const isIosPhone = () => /iPhone|iPod/i.test(navigator.userAgent || '');
  const isIpad = () => {
    const ua = navigator.userAgent || '';
    return /iPad/i.test(ua) || (navigator.platform === 'MacIntel' && navigator.maxTouchPoints > 1);
  };
  const isIosDevice = () => isIosPhone() || isIpad();
  const isAndroid = () => /Android/i.test(navigator.userAgent || '');

  const detectPlatform = () => {
    if (isIosPhone()) return 'iphone';
    if (isIpad()) return 'ipad';
    if (isAndroid()) return 'android';
    return 'desktop';
  };

  if (isStandalone()) {
    document.documentElement.classList.add('pwa-standalone');
  }

  // Keep browser / iOS status bar tint synced with Avocado or Chrome theme
  function syncThemeColor() {
    const meta = document.querySelector('meta[name="theme-color"]');
    if (!meta) return;
    const isChrome = document.documentElement.getAttribute('data-theme') === 'chrome';
    meta.setAttribute('content', isChrome ? CHROME_BG : AVOCADO_BG);
  }
  syncThemeColor();
  if (typeof MutationObserver !== 'undefined') {
    new MutationObserver(syncThemeColor).observe(document.documentElement, {
      attributes: true,
      attributeFilter: ['data-theme']
    });
  }

  function safeToast(msg, ms = 3500) {
    if (typeof window.showAppToast === 'function') {
      window.showAppToast(msg, ms);
    }
  }

  // ── Install prompt & animated arrow guide ──
  let deferredInstallPrompt = null;
  const installRow = document.getElementById('pwaInstallRow');
  const btnInstallApp = document.getElementById('btnInstallApp');
  const pwaGuideOverlay = document.getElementById('pwaGuideOverlay');
  const pwaGuideLabel = document.getElementById('pwaGuideLabel');
  const pwaGuideSteps = document.getElementById('pwaGuideSteps');
  const pwaGuideTitle = document.getElementById('pwaGuideTitle');
  const pwaGuideSub = document.getElementById('pwaGuideSub');
  const btnClosePwaGuide = document.getElementById('btnClosePwaGuide');

  const releaseModal = document.getElementById('releaseModal');
  const btnCloseRelease = document.getElementById('btnCloseRelease');
  const btnReleaseLater = document.getElementById('btnReleaseLater');
  const btnReleasePwa = document.getElementById('btnReleasePwa');
  const btnReleaseApk = document.getElementById('btnReleaseApk');
  const releaseDontShowCb = document.getElementById('releaseDontShowCb');
  const releaseActions = document.getElementById('releaseActions');

  const appsModal = document.getElementById('appsDownloadModal');
  const btnOpenAppsModal = document.getElementById('btnOpenAppsModal');
  const btnCloseAppsModal = document.getElementById('btnCloseAppsModal');
  const btnAppsLater = document.getElementById('btnAppsLater');
  const btnAppsPwa = document.getElementById('btnAppsPwa');
  const appsList = document.getElementById('appsDownloadList');

  function updateInstallRowVisibility() {
    if (!installRow) return;
    if (isStandalone() || isNativeApk()) {
      installRow.hidden = true;
      return;
    }
    installRow.hidden = false;
  }

  window.addEventListener('beforeinstallprompt', (e) => {
    e.preventDefault();
    deferredInstallPrompt = e;
    if (btnReleasePwa) {
      const span = btnReleasePwa.querySelector('span');
      if (span) span.textContent = 'INSTALL PWA';
    }
    updateInstallRowVisibility();
  });

  window.addEventListener('appinstalled', () => {
    deferredInstallPrompt = null;
    document.documentElement.classList.add('pwa-standalone');
    closeReleaseModal(true);
    closePwaGuide();
    updateInstallRowVisibility();
    updateAlertsUi();
    safeToast('App installed.', 3000);
  });

  function renderGuideSteps(platform) {
    if (!pwaGuideOverlay) return;
    const isBottom = platform === 'iphone';
    pwaGuideOverlay.setAttribute('data-guide', platform);
    pwaGuideOverlay.setAttribute('data-pos', isBottom ? 'bottom' : 'top-right');

    const cfg = {
      iphone: {
        label: 'TAP SHARE BELOW',
        title: 'ADD TO HOME',
        sub: 'Install Mr. Capsules on iPhone.',
        steps: [
          ['Tap <strong>Share</strong> at the bottom bar.', '<path d="M12 3v12"/><path d="m8 7 4-4 4 4"/><path d="M4 13v6a2 2 0 0 0 2 2h12a2 2 0 0 0 2-2v-6"/>'],
          ['Scroll and tap <strong>Add to Home Screen</strong>.', '<rect x="3" y="3" width="18" height="18" rx="4"/><path d="M12 8v8M8 12h8"/>'],
          ['Tap <strong>Add</strong>, then open from Home.', '<path d="M20 6 9 17l-5-5"/>']
        ]
      },
      ipad: {
        label: 'TAP SHARE ABOVE',
        title: 'ADD TO HOME',
        sub: 'Install Mr. Capsules on iPad.',
        steps: [
          ['Tap <strong>Share</strong> in the top toolbar.', '<path d="M12 3v12"/><path d="m8 7 4-4 4 4"/><path d="M4 13v6a2 2 0 0 0 2 2h12a2 2 0 0 0 2-2v-6"/>'],
          ['Tap <strong>Add to Home Screen</strong>.', '<rect x="3" y="3" width="18" height="18" rx="4"/><path d="M12 8v8M8 12h8"/>'],
          ['Tap <strong>Add</strong>, then open from Home.', '<path d="M20 6 9 17l-5-5"/>']
        ]
      },
      android: {
        label: 'OPEN MENU ABOVE',
        title: 'INSTALL PWA',
        sub: 'Install Mr. Capsules from your browser.',
        steps: [
          ['Tap the <strong>Menu</strong> button at the top.', '<circle cx="12" cy="5" r="1.5"/><circle cx="12" cy="12" r="1.5"/><circle cx="12" cy="19" r="1.5"/>'],
          ['Tap <strong>Install app</strong> or <strong>Add to Home</strong>.', '<rect x="3" y="3" width="18" height="18" rx="4"/><path d="M12 8v8M8 12h8"/>'],
          ['Open Mr. Capsules from your Home Screen.', '<path d="M20 6 9 17l-5-5"/>']
        ]
      },
      desktop: {
        label: 'INSTALL ABOVE',
        title: 'INSTALL PWA',
        sub: 'Add Mr. Capsules to your dock or desktop.',
        steps: [
          ['Click the <strong>Install</strong> or <strong>Share</strong> icon.', '<path d="M12 3v12"/><path d="m8 11 4 4 4-4"/><path d="M4 19h16"/>'],
          ['Choose <strong>Install</strong> or <strong>Add to Dock</strong>.', '<rect x="3" y="3" width="18" height="18" rx="4"/><path d="M12 8v8M8 12h8"/>'],
          ['Launch Mr. Capsules as its own app.', '<path d="M20 6 9 17l-5-5"/>']
        ]
      }
    };

    const chosen = cfg[platform] || cfg.desktop;
    if (pwaGuideLabel) pwaGuideLabel.textContent = chosen.label;
    if (pwaGuideTitle) pwaGuideTitle.textContent = chosen.title;
    if (pwaGuideSub) pwaGuideSub.textContent = chosen.sub;
    if (pwaGuideSteps) {
      pwaGuideSteps.innerHTML = chosen.steps
        .map((s, i) =>
          `<div class="mx-step"><span class="mx-step-num">${i + 1}</span>` +
          `<span class="mx-step-txt">${s[0]}</span>` +
          `<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true">${s[1]}</svg></div>`
        )
        .join('');
    }
  }

  function openPwaGuide() {
    if (!pwaGuideOverlay) return;
    const settingsModal = document.getElementById('settingsModal');
    if (settingsModal) settingsModal.classList.remove('active');
    if (releaseModal) releaseModal.classList.remove('active');
    if (appsModal) appsModal.classList.remove('active');
    renderGuideSteps(detectPlatform());
    pwaGuideOverlay.classList.add('active');
  }

  function detectDesktopOs() {
    const ua = navigator.userAgent || '';
    if (/Macintosh|Mac OS X/i.test(ua) && !isIosDevice()) return 'macos';
    if (/Windows/i.test(ua)) return 'windows';
    return 'desktop';
  }

  function openAppsModal() {
    if (!appsModal) return;
    const settingsModal = document.getElementById('settingsModal');
    if (settingsModal) settingsModal.classList.remove('active');
    if (appsList) {
      const plat = detectPlatform();
      const target = (plat === 'iphone' || plat === 'ipad')
        ? 'ios'
        : (plat === 'android' ? 'android' : detectDesktopOs());
      appsList.querySelectorAll('.mx-row[data-app-os]').forEach((row) => {
        if (row.getAttribute('data-app-os') === target) {
          row.setAttribute('data-this-device', 'true');
        } else {
          row.removeAttribute('data-this-device');
        }
      });
    }
    appsModal.classList.add('active');
  }

  function closeAppsModal() {
    if (appsModal) appsModal.classList.remove('active');
  }

  if (btnOpenAppsModal) btnOpenAppsModal.addEventListener('click', openAppsModal);
  if (btnCloseAppsModal) btnCloseAppsModal.addEventListener('click', closeAppsModal);
  if (btnAppsLater) btnAppsLater.addEventListener('click', closeAppsModal);
  if (btnAppsPwa) btnAppsPwa.addEventListener('click', triggerPwaInstall);
  if (appsModal) {
    appsModal.addEventListener('click', (e) => {
      if (e.target === appsModal) closeAppsModal();
    });
  }

  // Instant tactile feedback for native same-origin downloads (/download/*)
  document.addEventListener('click', (e) => {
    const link = e.target.closest('a[data-native-download]');
    if (!link) return;
    const label = link.getAttribute('data-native-download') || 'app';
    safeToast(`Downloading ${label}…`, 3200);
    const textNode = link.querySelector('span') || link;
    if (!link.dataset.origLabel) link.dataset.origLabel = textNode.textContent;
    textNode.textContent = 'STARTED';
    link.setAttribute('aria-busy', 'true');
    setTimeout(() => {
      if (link.dataset.origLabel) textNode.textContent = link.dataset.origLabel;
      link.removeAttribute('aria-busy');
    }, 1800);
  });

  function closePwaGuide() {
    if (pwaGuideOverlay) pwaGuideOverlay.classList.remove('active');
  }

  async function triggerPwaInstall() {
    if (deferredInstallPrompt) {
      try {
        deferredInstallPrompt.prompt();
        await deferredInstallPrompt.userChoice;
      } catch (e) {}
      deferredInstallPrompt = null;
      updateInstallRowVisibility();
      return;
    }
    openPwaGuide();
  }

  if (btnInstallApp) btnInstallApp.addEventListener('click', triggerPwaInstall);
  if (btnReleasePwa) {
    btnReleasePwa.addEventListener('click', async () => {
      if (releaseDontShowCb && releaseDontShowCb.checked) {
        try { localStorage.setItem(RELEASE_HIDE_KEY, '1'); } catch (e) {}
      }
      await triggerPwaInstall();
    });
  }
  if (btnClosePwaGuide) btnClosePwaGuide.addEventListener('click', closePwaGuide);
  if (pwaGuideOverlay) {
    pwaGuideOverlay.addEventListener('click', (e) => {
      if (e.target === pwaGuideOverlay) closePwaGuide();
    });
  }

  // ── 1-week release announcement modal (Android APK + iOS/iPad PWA) ──
  function persistReleaseChoice(forceHide = false) {
    try {
      sessionStorage.setItem(RELEASE_SESSION_KEY, '1');
      if (forceHide || (releaseDontShowCb && releaseDontShowCb.checked)) {
        localStorage.setItem(RELEASE_HIDE_KEY, '1');
      }
    } catch (e) {}
  }

  function closeReleaseModal(forceHide = false) {
    persistReleaseChoice(forceHide);
    if (releaseModal) releaseModal.classList.remove('active');
  }

  function applyReleaseDeviceLayout() {
    if (!releaseActions) return;
    const plat = detectPlatform();
    const isApple = plat === 'iphone' || plat === 'ipad';
    releaseActions.setAttribute('data-platform', isApple ? 'ios' : (plat === 'android' ? 'android' : 'desktop'));
    if (btnReleaseApk && btnReleasePwa) {
      if (isApple) {
        btnReleasePwa.classList.remove('auth-btn-outline');
        btnReleaseApk.classList.add('auth-btn-outline');
      } else if (plat === 'android') {
        btnReleaseApk.classList.remove('auth-btn-outline');
        btnReleasePwa.classList.add('auth-btn-outline');
      }
    }
  }

  function canShowReleaseModal() {
    if (!releaseModal) return false;
    if (isStandalone() || isNativeApk()) return false;
    const now = Date.now();
    if (now < RELEASE_START_MS || now > RELEASE_END_MS) return false;
    try {
      if (localStorage.getItem(RELEASE_HIDE_KEY) === '1') return false;
      if (sessionStorage.getItem(RELEASE_SESSION_KEY) === '1') return false;
    } catch (e) {}
    return true;
  }

  function isStageClear() {
    const loader = document.getElementById('mxLoader');
    if (loader && loader.classList.contains('active')) return false;
    const auth = document.getElementById('authOverlay');
    if (auth && !auth.classList.contains('hidden')) return false;
    const guide = document.getElementById('guideOverlay');
    if (guide && guide.classList.contains('active')) return false;
    const viewer = document.getElementById('iframeViewer');
    if (viewer && viewer.classList.contains('active')) return false;
    const maint = document.getElementById('maintenanceOverlay');
    if (maint && maint.style.display && maint.style.display !== 'none') return false;
    const anyModal = document.querySelector('.mx-overlay.active');
    if (anyModal) return false;
    return true;
  }

  if (releaseModal) {
    applyReleaseDeviceLayout();
    if (releaseDontShowCb) {
      releaseDontShowCb.addEventListener('change', () => {
        try {
          if (releaseDontShowCb.checked) localStorage.setItem(RELEASE_HIDE_KEY, '1');
          else localStorage.removeItem(RELEASE_HIDE_KEY);
        } catch (e) {}
      });
    }
    if (btnReleaseApk) {
      btnReleaseApk.addEventListener('click', () => {
        persistReleaseChoice(false);
      });
    }
    if (btnCloseRelease) btnCloseRelease.addEventListener('click', () => closeReleaseModal(false));
    if (btnReleaseLater) btnReleaseLater.addEventListener('click', () => closeReleaseModal(false));
    releaseModal.addEventListener('click', (e) => {
      if (e.target === releaseModal) closeReleaseModal(false);
    });

    if (canShowReleaseModal()) {
      let tries = 0;
      const timer = setInterval(() => {
        tries += 1;
        if (!canShowReleaseModal() || tries > 60) {
          clearInterval(timer);
          return;
        }
        if (isStageClear()) {
          clearInterval(timer);
          applyReleaseDeviceLayout();
          releaseModal.classList.add('active');
        }
      }, 600);
    }
  }

  document.addEventListener('keydown', (e) => {
    if (e.key !== 'Escape') return;
    if (pwaGuideOverlay && pwaGuideOverlay.classList.contains('active')) {
      closePwaGuide();
    } else if (appsModal && appsModal.classList.contains('active')) {
      closeAppsModal();
    } else if (releaseModal && releaseModal.classList.contains('active')) {
      closeReleaseModal(false);
    }
  });

  updateInstallRowVisibility();

  // ── Web Push (VAPID) + Content update alerts ──
  const alertsRow = document.getElementById('pwaAlertsRow');
  const alertsToggle = document.getElementById('contentAlertsCb');

  function canUseNotifications() {
    return typeof Notification !== 'undefined' && 'serviceWorker' in navigator;
  }

  function urlBase64ToUint8Array(base64String) {
    const padding = '='.repeat((4 - (base64String.length % 4)) % 4);
    const base64 = (base64String + padding).replace(/-/g, '+').replace(/_/g, '/');
    const rawData = atob(base64);
    const out = new Uint8Array(rawData.length);
    for (let i = 0; i < rawData.length; i += 1) {
      out[i] = rawData.charCodeAt(i);
    }
    return out;
  }

  async function getAuthBearer() {
    try {
      if (!window.supabaseClient) return null;
      const { data: { session } } = await window.supabaseClient.auth.getSession();
      return session && session.access_token ? session.access_token : null;
    } catch (e) {
      return null;
    }
  }

  async function subscribeToPush() {
    if (!('PushManager' in window) || !('serviceWorker' in navigator)) return false;
    try {
      const reg = await navigator.serviceWorker.ready;
      let sub = await reg.pushManager.getSubscription();
      if (!sub) {
        const keyRes = await fetch('/api/push/key', { cache: 'no-store' });
        if (!keyRes.ok) return false;
        const keyData = await keyRes.json();
        if (!keyData || !keyData.publicKey) return false;
        sub = await reg.pushManager.subscribe({
          userVisibleOnly: true,
          applicationServerKey: urlBase64ToUint8Array(keyData.publicKey)
        });
      }
      const token = await getAuthBearer();
      const saveRes = await fetch('/api/push/subscribe', {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          ...(token ? { Authorization: `Bearer ${token}` } : {})
        },
        body: JSON.stringify({
          subscription: sub.toJSON(),
          platform: detectPlatform() + (isStandalone() ? '-pwa' : '-web')
        })
      });
      return saveRes.ok;
    } catch (e) {
      return false;
    }
  }

  async function unsubscribeFromPush() {
    if (!('PushManager' in window) || !('serviceWorker' in navigator)) return;
    try {
      const reg = await navigator.serviceWorker.ready;
      const sub = await reg.pushManager.getSubscription();
      if (!sub) return;
      const endpoint = sub.endpoint;
      await fetch('/api/push/unsubscribe', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ endpoint })
      }).catch(() => {});
      await sub.unsubscribe().catch(() => {});
    } catch (e) {}
  }

  function isAlertsEnabled() {
    if (!canUseNotifications()) return false;
    try {
      return localStorage.getItem(ALERTS_ENABLED_KEY) === '1' && Notification.permission === 'granted';
    } catch (e) {
      return false;
    }
  }

  function updateAlertsUi() {
    if (!alertsRow || !alertsToggle) return;
    alertsRow.hidden = !canUseNotifications();
    alertsToggle.checked = isAlertsEnabled();
  }

  if (alertsToggle) {
    alertsToggle.addEventListener('change', async () => {
      if (!canUseNotifications()) {
        alertsToggle.checked = false;
        return;
      }
      if (alertsToggle.checked) {
        try {
          const perm = Notification.permission === 'granted'
            ? 'granted'
            : await Notification.requestPermission();
          if (perm === 'granted') {
            localStorage.setItem(ALERTS_ENABLED_KEY, '1');
            const pushed = await subscribeToPush();
            safeToast(pushed ? 'Push alerts on.' : 'Alerts on (in-app).', 3000);
          } else {
            localStorage.setItem(ALERTS_ENABLED_KEY, '0');
            alertsToggle.checked = false;
            safeToast('Allow notifications in settings.', 3500);
          }
        } catch (e) {
          alertsToggle.checked = false;
        }
      } else {
        try { localStorage.setItem(ALERTS_ENABLED_KEY, '0'); } catch (e) {}
        await unsubscribeFromPush();
        safeToast('Content alerts off.', 2500);
      }
    });
  }

  updateAlertsUi();
  if (isAlertsEnabled()) {
    void subscribeToPush();
  }

  async function showContentNotification(bodyText, tag = 'mrc-content-update') {
    if (!isAlertsEnabled()) return;
    try {
      const reg = await navigator.serviceWorker.ready;
      if (!reg || typeof reg.showNotification !== 'function') return;
      await reg.showNotification('Content updated', {
        body: bodyText || 'New or updated modules are ready.',
        icon: '/assets/icons/icon-192.png',
        badge: '/assets/icons/icon-192.png',
        tag,
        renotify: true,
        data: { url: '/app' }
      });
    } catch (e) {}
  }

  // ── Supabase Realtime listener (<1s live updates across Web, PWA, APK, Tauri) ──
  let lastRealtimeKey = '';
  let realtimeSubscribed = false;

  function handleRealtimeContentUpdate(msg) {
    const p = (msg && msg.payload) || msg || {};
    const key = String(p.sha || p.ts || p.body || '');
    if (key && key === lastRealtimeKey) return;
    if (key) lastRealtimeKey = key;

    const text = typeof p.body === 'string' && p.body.trim()
      ? p.body.trim()
      : 'New or updated modules are ready.';
    const tag = typeof p.tag === 'string' && p.tag.trim()
      ? p.tag.trim()
      : (p.sha ? `mrc-content-${String(p.sha).slice(0, 12)}` : 'mrc-content-update');

    safeToast(`Content updated: ${text}`, 4500);
    if (typeof window.backgroundSync === 'function') {
      void window.backgroundSync(true, true);
    }
    if (isAlertsEnabled()) {
      void showContentNotification(text, tag);
    }
  }

  function connectSupabaseRealtime() {
    if (realtimeSubscribed) return true;
    const client = window.supabaseClient;
    if (!client || typeof client.channel !== 'function') return false;
    try {
      realtimeSubscribed = true;
      client
        .channel('mrc-content-updates')
        .on('broadcast', { event: 'content_updated' }, handleRealtimeContentUpdate)
        .subscribe();
      return true;
    } catch (e) {
      realtimeSubscribed = false;
      return false;
    }
  }

  if (!connectSupabaseRealtime()) {
    let rtTries = 0;
    const rtTimer = setInterval(() => {
      rtTries += 1;
      if (connectSupabaseRealtime() || rtTries > 30) {
        clearInterval(rtTimer);
      }
    }, 500);
  }

  window.addEventListener('mrc:content-etag', (e) => {
    const etag = e.detail && e.detail.etag;
    const moduleCount = (e.detail && e.detail.moduleCount) || 0;
    if (!etag) return;

    let previous = null;
    try { previous = localStorage.getItem(CONTENT_ETAG_KEY); } catch (err) {}
    try { localStorage.setItem(CONTENT_ETAG_KEY, etag); } catch (err) {}

    if (!previous) return;
    if (previous !== etag) {
      safeToast('Content updated.', 4000);
      if (document.visibilityState === 'hidden' && isAlertsEnabled()) {
        const body = moduleCount > 0 ? `${moduleCount} modules ready in Mr. Capsules.` : 'New or updated modules are ready.';
        void showContentNotification(body);
      }
    }
  });

  if ('serviceWorker' in navigator) {
    navigator.serviceWorker.addEventListener('message', (event) => {
      if (event.data && event.data.type === 'MRC_CONTENT_UPDATED') {
        if (typeof window.backgroundSync === 'function') {
          void window.backgroundSync(true, true);
        }
        safeToast('Syncing latest content…', 3000);
      }
    });

    let hadController = !!navigator.serviceWorker.controller;
    navigator.serviceWorker.addEventListener('controllerchange', () => {
      if (!hadController) {
        hadController = true;
        return;
      }
      const viewer = document.getElementById('iframeViewer');
      if (viewer && viewer.classList.contains('active')) {
        safeToast('App updated. Reload after closing this module.', 4500);
      } else {
        safeToast('App updated.', 3000);
      }
    });
  }
})();
