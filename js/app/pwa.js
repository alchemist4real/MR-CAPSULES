/* ── PWA helper: theme-color sync, Home Screen install, and content update alerts ── */
(function () {
  const CONTENT_ETAG_KEY = 'mr_last_content_etag';
  const ALERTS_ENABLED_KEY = 'mr_content_alerts';
  const AVOCADO_BG = '#DCF4A2';
  const CHROME_BG = '#ECEEF1';

  const isStandalone = () =>
    (window.matchMedia && window.matchMedia('(display-mode: standalone)').matches) ||
    window.navigator.standalone === true;

  const isIosDevice = () => {
    const ua = navigator.userAgent || '';
    const iOS = /iPhone|iPad|iPod/i.test(ua);
    // iPadOS 13+ reports Macintosh with touch points
    const iPadOS = navigator.platform === 'MacIntel' && navigator.maxTouchPoints > 1;
    return iOS || iPadOS;
  };

  if (isStandalone()) {
    document.documentElement.classList.add('pwa-standalone');
  }

  // Keep browser / iOS status bar tint synced with the active Avocado or Chrome theme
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

  // ── Install prompt (Android/Desktop Chromium native prompt, iPhone/iPad Safari guide) ──
  let deferredInstallPrompt = null;
  const installRow = document.getElementById('pwaInstallRow');
  const btnInstallApp = document.getElementById('btnInstallApp');
  const installModal = document.getElementById('installPwaModal');
  const btnCloseInstallModal = document.getElementById('btnCloseInstallModal');

  function updateInstallRowVisibility() {
    if (!installRow) return;
    if (isStandalone()) {
      installRow.hidden = true;
      return;
    }
    installRow.hidden = !(deferredInstallPrompt || isIosDevice());
  }

  window.addEventListener('beforeinstallprompt', (e) => {
    e.preventDefault();
    deferredInstallPrompt = e;
    updateInstallRowVisibility();
  });

  window.addEventListener('appinstalled', () => {
    deferredInstallPrompt = null;
    document.documentElement.classList.add('pwa-standalone');
    updateInstallRowVisibility();
    updateAlertsUi();
    safeToast('App installed.', 3000);
  });

  function openInstallModal() {
    if (!installModal) return;
    const settingsModal = document.getElementById('settingsModal');
    if (settingsModal) settingsModal.classList.remove('active');
    installModal.classList.add('active');
  }

  function closeInstallModal() {
    if (installModal) installModal.classList.remove('active');
  }

  if (btnInstallApp) {
    btnInstallApp.addEventListener('click', async () => {
      if (deferredInstallPrompt) {
        try {
          deferredInstallPrompt.prompt();
          await deferredInstallPrompt.userChoice;
        } catch (e) {}
        deferredInstallPrompt = null;
        updateInstallRowVisibility();
      } else if (isIosDevice()) {
        openInstallModal();
      }
    });
  }

  if (btnCloseInstallModal) btnCloseInstallModal.addEventListener('click', closeInstallModal);
  if (installModal) {
    installModal.addEventListener('click', (e) => {
      if (e.target === installModal) closeInstallModal();
    });
  }
  document.addEventListener('keydown', (e) => {
    if (e.key === 'Escape' && installModal && installModal.classList.contains('active')) {
      closeInstallModal();
    }
  });

  updateInstallRowVisibility();

  // ── Content update alerts (works on iOS 16.4+ Home Screen PWA, Android, Desktop) ──
  const alertsRow = document.getElementById('pwaAlertsRow');
  const alertsToggle = document.getElementById('contentAlertsCb');

  function canUseNotifications() {
    return typeof Notification !== 'undefined' && 'serviceWorker' in navigator;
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
            safeToast('Content alerts on.', 2800);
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
        safeToast('Content alerts off.', 2500);
      }
    });
  }

  updateAlertsUi();

  async function showContentNotification(moduleCount) {
    if (!isAlertsEnabled()) return;
    try {
      const reg = await navigator.serviceWorker.ready;
      if (!reg || typeof reg.showNotification !== 'function') return;
      await reg.showNotification('Content updated', {
        body: moduleCount > 0 ? `${moduleCount} modules ready in Mr. Capsules.` : 'New or updated modules are ready.',
        icon: '/assets/icons/icon-192.png',
        badge: '/assets/icons/icon-192.png',
        tag: 'mrc-content-update',
        renotify: true,
        data: { url: '/app' }
      });
    } catch (e) {}
  }

  window.addEventListener('mrc:content-etag', (e) => {
    const etag = e.detail && e.detail.etag;
    const moduleCount = (e.detail && e.detail.moduleCount) || 0;
    if (!etag) return;

    let previous = null;
    try { previous = localStorage.getItem(CONTENT_ETAG_KEY); } catch (err) {}
    try { localStorage.setItem(CONTENT_ETAG_KEY, etag); } catch (err) {}

    // First run baseline: store silently without nagging
    if (!previous) return;
    if (previous !== etag) {
      safeToast('Content updated.', 4000);
      if (document.visibilityState === 'hidden' || isAlertsEnabled()) {
        void showContentNotification(moduleCount);
      }
    }
  });

  // Clicking a notification focuses this window and asks the catalog to sync immediately
  if ('serviceWorker' in navigator) {
    navigator.serviceWorker.addEventListener('message', (event) => {
      if (event.data && event.data.type === 'MRC_CONTENT_UPDATED') {
        if (typeof window.backgroundSync === 'function') {
          void window.backgroundSync(true, true);
        }
        safeToast('Syncing latest content…', 3000);
      }
    });

    // Notify gently when a newer service worker takes control (never interrupt an open module)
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
