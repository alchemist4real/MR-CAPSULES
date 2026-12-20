/* ══ IFRAME LOGIC ══ */
const iframeViewer = document.getElementById('iframeViewer');
const viewerFrame = document.getElementById('viewerFrame');
const iframeTitle = document.getElementById('iframeTitle');

let currentViewerIndex = -1;
let activeModuleAbortController = null;
let openModulePath = null;
const APP_DOC_TITLE = document.title;

// The module frame is a separate document: it cannot see the page's custom
// properties, so the stand-in pages below get the palette that is on now
// (Avocado or Chrome, tokens.css) written into their own styles.
function viewerPalette() {
  const cs = getComputedStyle(document.documentElement);
  const v = (name, fallback) => (cs.getPropertyValue(name) || '').trim() || fallback;
  const p = { c1: v('--c1', '#DCF4A2'), c2: v('--c2', '#C7E885'), c3: v('--c3', '#0055A4'), c4: v('--c4', '#003870') };
  // the finish: brushed page and a light across the panel; all clear in Avocado
  const finish = v('--page-finish', 'none');
  p.page = (finish.includes('var(') ? 'none' : finish) + ', ' + p.c1;
  p.panel = 'linear-gradient(' + v('--sheen-hi', 'transparent') + ', transparent 65%, ' + v('--sheen-lo', 'transparent') + '), ' + p.c2;
  return p;
}

function setIframeProgress(percent, statusText) {
  const bar = document.getElementById('loaderProgressBar');
  const txt = document.getElementById('loaderStatusText');
  const pct = document.getElementById('loaderPercentText');
  if (bar) bar.style.width = percent + '%';
  if (txt && statusText) txt.textContent = statusText;
  if (pct) pct.textContent = Math.round(percent) + '%';
}

async function openFile(path, name, index = -1, opts = {}) {
  if (window.CapsuleTracker) {
    window.CapsuleTracker.trackModuleView(path, name);
  }
  if (isCurrentUserGuest && !opts.skipGuestLimit) {
    let views = parseInt(localStorage.getItem('mr_guest_views') || '0', 10);
    if (views >= 3) {
      openGuestLimitModal('NO PREVIEWS LEFT', 'Guests can open 3 modules.');
      clearModuleUrl();
      return;
    }
  }
  if (isCurrentUserGuest) {
    try { localStorage.setItem('mr_guest_last_module', path); } catch (e) {}
  }

  // Keep the open module in the address bar (#m=...), so a reload or a shared
  // link opens it again and the browser's back button closes it.
  openModulePath = path;
  setModuleUrl(path);
  document.title = name + ' - ' + APP_DOC_TITLE;

  if (activeModuleAbortController) {
    activeModuleAbortController.abort();
  }
  activeModuleAbortController = new AbortController();
  const signal = activeModuleAbortController.signal;

  iframeTitle.textContent = name.toUpperCase();
  iframeViewer.classList.add('active');
  document.documentElement.classList.add('viewer-open');
  window.dispatchEvent(new CustomEvent('mrc:viewer-state', { detail: { viewing: true, title: name || '' } }));
  if (iframeViewer.classList.contains('bar-hidden')) {
    requestAnimationFrame(() => applyShowBarRatio(readShowBarRatio(), true));
  }
  currentViewerIndex = index;
  updateNextFileButton();

  // Show the module loader (3D logo, the module's name, progress)
  const iframeLoader = document.getElementById('iframeLoader');
  if (iframeLoader) iframeLoader.classList.remove('hidden');
  const modTitle = document.getElementById('loaderModuleName');
  if (modTitle) modTitle.textContent = name.toUpperCase();
  setIframeProgress(15, 'OPENING…');

  // Reset frame with a stand-in in the current palette
  const pal = viewerPalette();
  viewerFrame.src = 'about:blank';
  viewerFrame.srcdoc = `<!DOCTYPE html>
<html>
<head>
  <meta charset="utf-8">
  <style>
    body {
      background: ${pal.page};
      color: ${pal.c3};
      font-family: monospace, sans-serif;
      display: flex;
      flex-direction: column;
      align-items: center;
      justify-content: center;
      height: 100vh;
      margin: 0;
      gap: 16px;
      user-select: none;
    }
    .box {
      background: ${pal.panel};
      border: 1.5px solid ${pal.c3};
      border-radius: 8px;
      padding: 24px 32px;
      text-align: center;
      box-shadow: 4px 4px 0px ${pal.c3};
      max-width: 420px;
      width: 85%;
    }
    .badge {
      display: inline-block;
      border: 1.5px solid ${pal.c3};
      border-radius: 99px;
      padding: 3px 12px;
      font-size: 11px;
      font-weight: 700;
      letter-spacing: 1px;
      margin-bottom: 12px;
    }
    .title {
      font-size: 16px;
      font-weight: 700;
      letter-spacing: 0.5px;
      margin-bottom: 14px;
    }
    .bar {
      height: 14px;
      border: 1.5px solid ${pal.c3};
      border-radius: 3px;
      padding: 2px;
      background: ${pal.c1};
      overflow: hidden;
      margin-bottom: 10px;
    }
    .fill {
      height: 100%;
      background: repeating-linear-gradient(90deg, ${pal.c3}, ${pal.c3} 6px, transparent 6px, transparent 10px);
      animation: fillAnim 1.4s ease-in-out infinite;
    }
    @keyframes fillAnim {
      0% { width: 15%; }
      50% { width: 75%; }
      100% { width: 95%; }
    }
    .sub {
      font-size: 11px;
      opacity: 0.85;
      letter-spacing: 0.5px;
    }
  </style>
</head>
<body>
  <div class="box">
    <div class="title">LOADING…</div>
    <div class="bar"><div class="fill"></div></div>
  </div>
</body>
</html>`;

  try {
    const cleanPath = path.replace(/^\/+/, '');
    const encodedPath = encodePathSegments(cleanPath);
    const primaryRepo = (window.appData && window.appData.mountedRepo) || 'MR-CAPSULES-CONTENT';
    const fallbackRepo = 'MR-CAPSULES';
    const owner = 'alchemist4real';

    const cacheBuster = `?t=${Date.now()}`;
    const urlsToTry = [];
    if (window.location.hostname === 'localhost' || window.location.hostname === '127.0.0.1') {
      urlsToTry.push({ url: `/${encodedPath}${cacheBuster}`, type: 'local' });
    }
    urlsToTry.push({
      url: `https://cdn.jsdelivr.net/gh/${owner}/${primaryRepo}@main/${encodedPath}${cacheBuster}`,
      type: 'jsdelivr'
    });
    urlsToTry.push({
      url: `https://raw.githubusercontent.com/${owner}/${primaryRepo}/main/${encodedPath}${cacheBuster}`,
      type: 'raw-primary'
    });
    if (primaryRepo !== fallbackRepo) {
      urlsToTry.push({
        url: `https://raw.githubusercontent.com/${owner}/${fallbackRepo}/main/${encodedPath}${cacheBuster}`,
        type: 'raw-fallback'
      });
    }
    urlsToTry.push({
      url: `/api/content?file=${encodedPath}`,
      type: 'api-proxy'
    });

    let htmlText = null;
    let successfulUrl = null;
    let lastErr = null;

    setIframeProgress(45, 'LOADING…');

    for (const target of urlsToTry) {
      try {
        const fetchPromise = fetch(target.url, {
          signal,
          cache: 'no-cache',
          headers: { 'Cache-Control': 'no-cache', 'Pragma': 'no-cache' }
        });
        const timeoutMs = target.type === 'jsdelivr' ? 4000 : 7000;
        const timeoutPromise = new Promise((_, reject) => setTimeout(() => reject(new Error('Timeout')), timeoutMs));
        const res = await Promise.race([fetchPromise, timeoutPromise]);
        if (res.ok) {
          const text = await res.text();
          if (text && text.trim().length > 10) {
            htmlText = text;
            successfulUrl = target.url;
            break;
          }
        }
      } catch (e) {
        if (e.name === 'AbortError') return;
        lastErr = e;
      }
    }

    if (!htmlText) {
      throw new Error("It may be missing, or you're offline.");
    }

    setIframeProgress(85, 'PREPARING…');

    // Determine base URL directory for resolving relative images and styles inside iframe
    let baseHref = '';
    if (successfulUrl) {
      const cleanUrl = successfulUrl.split('?')[0];
      const lastSlashIndex = cleanUrl.lastIndexOf('/');
      baseHref = lastSlashIndex >= 0 ? cleanUrl.substring(0, lastSlashIndex + 1) : '';
    }

    if (baseHref && !htmlText.includes('<base ') && !htmlText.includes('<base>')) {
      if (/<head[^>]*>/i.test(htmlText)) {
        htmlText = htmlText.replace(/(<head[^>]*>)/i, `$1\n  <base href="${baseHref}">`);
      } else {
        htmlText = `<base href="${baseHref}">\n` + htmlText;
      }
    }

    setIframeProgress(100, 'READY');
    
    const hideLoader = () => {
      if (iframeLoader) iframeLoader.classList.add('hidden');
    };
    // Modules run in a sandboxed (opaque-origin) frame so they cannot read the
    // app's session. Their localStorage is shimmed and synced to the user's cloud account.
    if (window.__mrcActiveModulePath && window.__mrcActiveModulePath !== cleanPath) {
      flushCloudModstore(true);
    }
    window.__mrcActiveModulePath = cleanPath;
    window.__mrcModuleNs = 'mrc_modstore:' + cleanPath;
    let initialSeed = loadModuleStore(window.__mrcModuleNs, htmlText);
    setIframeProgress(94, 'SYNCING CLOUD…');
    const cloudInit = await hydrateModuleFromCloud(cleanPath, window.__mrcModuleNs, initialSeed);
    initialSeed = cloudInit.seed;
    htmlText = injectModuleStorageShim(htmlText, initialSeed, cloudInit.meta);
    viewerFrame.addEventListener('load', () => {
      hideLoader();
      postCloudToFrame({ type: 'status', ...window.__mrcCloudMeta });
    }, { once: true });
    viewerFrame.srcdoc = htmlText;
    setTimeout(hideLoader, 300);
  } catch (err) {
    if (err.name === 'AbortError') return;
    console.error("Failed to load module:", err);
    if (iframeLoader) iframeLoader.classList.add('hidden');
    const pal = viewerPalette();
    viewerFrame.srcdoc = `<!DOCTYPE html>
<html>
<head>
  <meta charset="utf-8">
  <style>
    body {
      background: ${pal.page};
      color: ${pal.c3};
      font-family: monospace, sans-serif;
      display: flex;
      flex-direction: column;
      align-items: center;
      justify-content: center;
      height: 100vh;
      margin: 0;
      padding: 24px;
      box-sizing: border-box;
      user-select: none;
    }
    .card {
      background: ${pal.panel};
      border: 1.5px solid ${pal.c3};
      border-radius: 8px;
      padding: 28px 32px;
      max-width: 460px;
      width: 90%;
      text-align: center;
      box-shadow: 4px 4px 0px ${pal.c3};
    }
    .badge {
      display: inline-block;
      background: ${pal.c4};
      color: ${pal.c1};
      border-radius: 99px;
      padding: 3px 12px;
      font-size: 11px;
      font-weight: 700;
      letter-spacing: 1px;
      margin-bottom: 14px;
    }
    h2 {
      margin: 0 0 10px 0;
      font-size: 1.25rem;
      color: ${pal.c4};
      letter-spacing: 0.5px;
    }
    p {
      font-size: 12px;
      line-height: 1.6;
      margin-bottom: 20px;
      opacity: 0.9;
    }
    .btn {
      background: ${pal.c3};
      color: ${pal.c1};
      border: 1.5px solid ${pal.c4};
      padding: 8px 22px;
      border-radius: 99px;
      font-family: inherit;
      font-size: 12px;
      font-weight: 700;
      cursor: pointer;
      box-shadow: 2px 2px 0px ${pal.c4};
    }
    .btn:hover { background: ${pal.c4}; }
  </style>
</head>
<body>
  <div class="card">
    <div class="badge">ERROR</div>
    <h2>COULDN'T OPEN THIS MODULE</h2>
    <p>${err.message}</p>
    <button class="btn" onclick="location.reload()">TRY AGAIN</button>
  </div>
</body>
</html>`;
  }
}

function updateNextFileButton() {
  const btnNext = document.getElementById('btnIframeNext');
  if (!btnNext) return;
  
  let nextIndex = -1;
  if (currentViewerIndex >= 0) {
    for (let i = currentViewerIndex + 1; i < catalog.length; i++) {
      if (catalog[i].type === 'file') {
        nextIndex = i;
        break;
      }
    }
  }
  
  if (nextIndex !== -1) {
    btnNext.style.display = '';
    const t = catalog[nextIndex].title;
    // label and title are clipped by CSS (ellipsis); on phones only NEXT and the arrow show
    btnNext.innerHTML = '<span class="vb-next-label">NEXT</span><span class="vb-next-title"></span>' +
      '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.4" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><polyline points="9 18 15 12 9 6"></polyline></svg>';
    btnNext.querySelector('.vb-next-title').textContent = t;
    btnNext.title = 'Next: ' + t;
    btnNext.setAttribute('aria-label', 'Next module: ' + t);
    btnNext.onclick = () => {
      diveIn(nextIndex);
    };
  } else {
    btnNext.style.display = 'none';
  }
}

window.MrcRemoteHost = {
  prevModule() {
    if (typeof currentViewerIndex === 'number' && currentViewerIndex > 0 && typeof diveIn === 'function') {
      diveIn(currentViewerIndex - 1);
      return true;
    }
    return false;
  },
  isViewing() {
    return Boolean(iframeViewer && iframeViewer.classList.contains('active'));
  }
};

function closeViewer() {
  flushCloudModstore(true);
  if (activeModuleAbortController) activeModuleAbortController.abort();
  iframeViewer.classList.remove('active');
  document.documentElement.classList.remove('viewer-open');
  window.dispatchEvent(new CustomEvent('mrc:viewer-state', { detail: { viewing: false, title: '' } }));
  const iframeLoader = document.getElementById('iframeLoader');
  if (iframeLoader) iframeLoader.classList.add('hidden');
  window.__mrcActiveModulePath = null;
  window.__mrcModuleNs = null;
  updateCloudBadge('idle', '', 0);
  viewerFrame.src = 'about:blank';
  viewerFrame.srcdoc = '';
  openModulePath = null;
  document.title = APP_DOC_TITLE;
  if (document.fullscreenElement) document.exitFullscreen();
}

document.getElementById('btnIframeBack').addEventListener('click', () => {
  // If this page added the #m= entry, step back over it: the popstate handler
  // closes the viewer, and the back button does not reopen the module.
  const st = history.state;
  if (st && st.mrcDoc === MRC_DOC_ID && st.mrcPushed && readModuleFromUrl()) {
    history.back();
    return;
  }
  closeViewer();
  clearModuleUrl();
});

const btnIframePopout = document.getElementById('btnIframePopout');
if (btnIframePopout) {
  btnIframePopout.addEventListener('click', () => {
    if (viewerFrame.srcdoc && viewerFrame.srcdoc.length > 50) {
      // Wrap in a sandboxed iframe: a bare blob: URL would inherit the app origin.
      const esc = viewerFrame.srcdoc.replace(/&/g, '&amp;').replace(/"/g, '&quot;');
      const wrapper = '<!DOCTYPE html><html><head><meta charset="utf-8"><title>Mr. Capsules</title>' +
        '<style>html,body{margin:0;height:100%;background:#000}iframe{border:0;width:100%;height:100%;display:block}</style></head>' +
        '<body><iframe sandbox="' + viewerFrame.getAttribute('sandbox') + '" allow="fullscreen; autoplay" srcdoc="' + esc + '"></iframe></body></html>';
      const blobUrl = URL.createObjectURL(new Blob([wrapper], { type: 'text/html;charset=utf-8' }));
      window.open(blobUrl, '_blank', 'noopener');
      setTimeout(() => URL.revokeObjectURL(blobUrl), 60000);
    }
  });
}

document.getElementById('btnIframeFullscreen').addEventListener('click', () => {
  if (!document.fullscreenElement) {
    document.documentElement.requestFullscreen().catch(err => console.log(err));
  } else {
    document.exitFullscreen();
  }
});

// ---- Collapsible viewer top bar (saved per device, draggable reveal pill) ----
const IFRAME_BAR_HIDDEN_KEY = 'mr_iframe_bar_hidden';
const IFRAME_BAR_HANDLE_X_KEY = 'mr_iframe_bar_handle_x';
const btnIframeHideBar = document.getElementById('btnIframeHideBar');
const btnIframeShowBar = document.getElementById('btnIframeShowBar');
const iframeHeaderEl = document.getElementById('iframeHeader');

let cachedSafeMargins = null;
function getSafeHorizontalMargins(forceRefresh = false) {
  if (cachedSafeMargins && !forceRefresh) return cachedSafeMargins;
  const probe = document.createElement('div');
  probe.style.cssText = 'position:fixed;visibility:hidden;pointer-events:none;padding-left:env(safe-area-inset-left,0px);padding-right:env(safe-area-inset-right,0px);';
  document.body.appendChild(probe);
  const cs = getComputedStyle(probe);
  cachedSafeMargins = {
    left: parseFloat(cs.paddingLeft) || 0,
    right: parseFloat(cs.paddingRight) || 0
  };
  probe.remove();
  return cachedSafeMargins;
}

function clampShowBarX(px, safe = getSafeHorizontalMargins()) {
  const vw = window.innerWidth || document.documentElement.clientWidth || 360;
  const half = ((btnIframeShowBar && btnIframeShowBar.offsetWidth) || 56) / 2;
  const minX = safe.left + half + 8;
  const maxX = Math.max(minX, vw - safe.right - half - 8);
  return Math.min(maxX, Math.max(minX, px));
}

function applyShowBarRatio(ratio, forceRefreshSafe = false) {
  if (!iframeViewer || !btnIframeShowBar) return;
  const r = Number(ratio);
  const valid = Number.isFinite(r) ? Math.min(1, Math.max(0, r)) : 0.5;
  const vw = window.innerWidth || document.documentElement.clientWidth || 360;
  const x = clampShowBarX(valid * vw, getSafeHorizontalMargins(forceRefreshSafe));
  iframeViewer.style.setProperty('--vb-handle-x', `${x.toFixed(1)}px`);
}

function readShowBarRatio() {
  try {
    const raw = localStorage.getItem(IFRAME_BAR_HANDLE_X_KEY);
    if (raw !== null && raw !== '') {
      const parsed = parseFloat(raw);
      if (Number.isFinite(parsed)) return Math.min(1, Math.max(0, parsed));
    }
  } catch (e) {}
  return 0.5;
}

function setViewerBarHidden(hidden, opts = {}) {
  if (!iframeViewer) return;
  const isHidden = Boolean(hidden);
  const shouldPersist = opts.persist !== false;
  const shouldFocus = opts.focus === true;

  iframeViewer.classList.toggle('bar-hidden', isHidden);
  if (btnIframeHideBar) btnIframeHideBar.setAttribute('aria-expanded', String(!isHidden));
  if (btnIframeShowBar) {
    btnIframeShowBar.setAttribute('aria-expanded', String(!isHidden));
    btnIframeShowBar.hidden = !isHidden;
    if (isHidden) {
      requestAnimationFrame(() => applyShowBarRatio(readShowBarRatio(), true));
    }
  }
  if (shouldPersist) {
    try { localStorage.setItem(IFRAME_BAR_HIDDEN_KEY, isHidden ? '1' : '0'); } catch (e) {}
  }
  if (shouldFocus) {
    if (isHidden && btnIframeShowBar) {
      btnIframeShowBar.focus({ preventScroll: true });
    } else if (!isHidden && btnIframeHideBar) {
      btnIframeHideBar.focus({ preventScroll: true });
    }
  }
}

if (btnIframeHideBar) {
  btnIframeHideBar.addEventListener('click', (e) => {
    setViewerBarHidden(true, { focus: e.detail === 0 });
  });
}

if (btnIframeShowBar) {
  let barHandleDrag = null;
  let suppressShowClick = false;

  btnIframeShowBar.addEventListener('pointerdown', (e) => {
    if (e.pointerType === 'mouse' && e.button !== 0) return;
    const rect = btnIframeShowBar.getBoundingClientRect();
    barHandleDrag = {
      id: e.pointerId,
      x0: e.clientX,
      y0: e.clientY,
      center0: rect.left + rect.width / 2,
      centerNow: rect.left + rect.width / 2,
      safe: getSafeHorizontalMargins(true),
      mode: null
    };
  });

  btnIframeShowBar.addEventListener('pointermove', (e) => {
    if (!barHandleDrag || e.pointerId !== barHandleDrag.id) return;
    const dx = e.clientX - barHandleDrag.x0;
    const dy = e.clientY - barHandleDrag.y0;

    if (!barHandleDrag.mode) {
      if (dy >= 20 && dy > Math.abs(dx)) {
        barHandleDrag = null;
        suppressShowClick = true;
        setTimeout(() => { suppressShowClick = false; }, 250);
        setViewerBarHidden(false, { focus: false });
        return;
      }
      if (Math.abs(dx) >= 6) {
        barHandleDrag.mode = 'drag';
        btnIframeShowBar.classList.add('dragging');
        try { btnIframeShowBar.setPointerCapture(e.pointerId); } catch (err) {}
      } else {
        return;
      }
    }

    if (barHandleDrag.mode === 'drag') {
      const x = clampShowBarX(barHandleDrag.center0 + dx, barHandleDrag.safe);
      barHandleDrag.centerNow = x;
      iframeViewer.style.setProperty('--vb-handle-x', `${x.toFixed(1)}px`);
    }
  });

  const endBarHandleDrag = (e) => {
    if (!barHandleDrag || (e && e.pointerId !== barHandleDrag.id)) return;
    const wasDragging = barHandleDrag.mode === 'drag';
    const finalX = barHandleDrag.centerNow;
    barHandleDrag = null;
    btnIframeShowBar.classList.remove('dragging');
    if (wasDragging) {
      suppressShowClick = true;
      setTimeout(() => { suppressShowClick = false; }, 50);
      const vw = window.innerWidth || document.documentElement.clientWidth || 360;
      const ratio = Math.min(1, Math.max(0, finalX / vw));
      try { localStorage.setItem(IFRAME_BAR_HANDLE_X_KEY, ratio.toFixed(4)); } catch (err) {}
    }
  };

  btnIframeShowBar.addEventListener('pointerup', endBarHandleDrag);
  btnIframeShowBar.addEventListener('pointercancel', endBarHandleDrag);

  btnIframeShowBar.addEventListener('click', (e) => {
    if (suppressShowClick) {
      e.preventDefault();
      e.stopPropagation();
      return;
    }
    setViewerBarHidden(false, { focus: e.detail === 0 });
  });
}

window.addEventListener('resize', () => {
  cachedSafeMargins = null;
  if (iframeViewer && iframeViewer.classList.contains('bar-hidden')) {
    applyShowBarRatio(readShowBarRatio(), true);
  }
});

// Restore saved viewer bar preference on boot
(function initViewerBarState() {
  let savedHidden = false;
  try { savedHidden = localStorage.getItem(IFRAME_BAR_HIDDEN_KEY) === '1'; } catch (e) {}
  setViewerBarHidden(savedHidden, { persist: false, focus: false });
})();

// ---- Sandboxed module storage + cloud sync bridge ----
const MODSTORE_SENSITIVE = /^sb-|supabase|auth|token|password|secret|^mrc_modstore:/i;
const MODSTORE_MAX_BYTES = 512 * 1024;
const MODSTORE_SYNC_DEBOUNCE_MS = 700;
const MODSTORE_POLL_COOLDOWN_MS = 5000;

window.__mrcActiveModulePath = null;
window.__mrcCloudMeta = { state: 'idle', username: '', updatedAt: 0, message: '' };
let mrcCloudDirty = false;
let mrcCloudTimer = null;
let mrcCloudInFlight = false;
let mrcCloudReschedule = false;
let mrcLastCloudUpdatedAt = 0;
let mrcLastCloudJson = '';
let mrcLastCloudPollTs = 0;

function mrcMergeKampungPenyebut(baseStr, incStr) {
  let a, b;
  try { a = JSON.parse(baseStr); } catch (e) { return incStr; }
  try { b = JSON.parse(incStr); } catch (e) { return baseStr; }
  if (!a || typeof a !== 'object' || a.v !== 1) return incStr;
  if (!b || typeof b !== 'object' || b.v !== 1) return baseStr;
  const merged = Object.assign({}, a, b, { v: 1 });
  const sk = Object.assign({}, a.sk && typeof a.sk === 'object' ? a.sk : {});
  const incSk = b.sk && typeof b.sk === 'object' ? b.sk : {};
  for (const id of Object.keys(incSk)) {
    const prev = sk[id], next = incSk[id];
    if (!next || typeof next !== 'object') continue;
    if (!prev || (Number(next.n) || 0) > (Number(prev.n) || 0) || ((Number(next.n) || 0) === (Number(prev.n) || 0) && (Number(next.m) || 0) > (Number(prev.m) || 0))) {
      sk[id] = next;
    }
  }
  merged.sk = sk;
  const wg = Object.assign({}, a.wg && typeof a.wg === 'object' ? a.wg : {});
  const incWg = b.wg && typeof b.wg === 'object' ? b.wg : {};
  for (const id of Object.keys(incWg)) {
    const av = wg[id] === undefined ? -1 : Number(wg[id]);
    const bv = Number(incWg[id]);
    if (Number.isFinite(bv)) wg[id] = Math.max(Number.isFinite(av) ? av : -1, bv);
  }
  merged.wg = wg;
  for (const field of ['kb', 'tb', 'cb', 'sc']) {
    const map = Object.assign({}, a[field] && typeof a[field] === 'object' ? a[field] : {});
    const incMap = b[field] && typeof b[field] === 'object' ? b[field] : {};
    for (const id of Object.keys(incMap)) {
      const prev = map[id], next = incMap[id];
      if (!next || typeof next !== 'object') continue;
      if (!prev || (Number(next.n) || 0) > (Number(prev.n) || 0)) map[id] = next;
    }
    if (Object.keys(map).length > 0 || a[field] || b[field]) merged[field] = map;
  }
  const seenEx = new Set();
  const exList = [];
  for (const list of [Array.isArray(b.ex) ? b.ex : [], Array.isArray(a.ex) ? a.ex : []]) {
    for (const entry of list) {
      if (!entry || typeof entry !== 'object') continue;
      const sig = String(entry.d || '') + JSON.stringify(entry.r || []);
      if (seenEx.has(sig)) continue;
      seenEx.add(sig);
      exList.push(entry);
      if (exList.length >= 8) break;
    }
    if (exList.length >= 8) break;
  }
  merged.ex = exList;
  merged.coins = Math.max(Number(a.coins) || 0, Number(b.coins) || 0);
  merged.best = Math.max(Number(a.best) || 0, Number(b.best) || 0);
  merged.streak = Math.max(Number(a.streak) || 0, Number(b.streak) || 0);
  merged.solved = Math.max(Number(a.solved) || 0, Number(b.solved) || 0);
  merged.name = (typeof b.name === 'string' && b.name.trim()) ? b.name : (typeof a.name === 'string' ? a.name : '');
  if (a.day && b.day && a.day === b.day) {
    merged.day = a.day;
    merged.dc = Math.max(Number(a.dc) || 0, Number(b.dc) || 0);
    merged.cd = Boolean(a.cd || b.cd);
  } else if (String(b.day || '') >= String(a.day || '')) {
    merged.day = b.day || '';
    merged.dc = Number(b.dc) || 0;
    merged.cd = Boolean(b.cd);
  } else {
    merged.day = a.day || '';
    merged.dc = Number(a.dc) || 0;
    merged.cd = Boolean(a.cd);
  }
  return JSON.stringify(merged);
}

function mrcMergeModuleStores(localObj, cloudObj) {
  const out = Object.assign({}, localObj || {});
  const inc = cloudObj || {};
  for (const k of Object.keys(inc)) {
    if (k === 'kampung-penyebut-v1' && typeof out[k] === 'string' && typeof inc[k] === 'string') {
      out[k] = mrcMergeKampungPenyebut(out[k], inc[k]);
    } else {
      out[k] = inc[k];
    }
  }
  return out;
}

function postCloudToFrame(msg) {
  try {
    if (viewerFrame && viewerFrame.contentWindow) {
      viewerFrame.contentWindow.postMessage(Object.assign({ __mrcCloud: 1 }, msg), '*');
    }
  } catch (e) {}
}

function updateCloudBadge(state, message, updatedAt, username) {
  const meta = {
    state: state || 'idle',
    username: username !== undefined ? username : (window.__mrcCloudMeta.username || ''),
    updatedAt: updatedAt !== undefined ? updatedAt : (window.__mrcCloudMeta.updatedAt || 0),
    message: message || ''
  };
  window.__mrcCloudMeta = meta;
  const btn = document.getElementById('iframeCloudStatus');
  const dot = document.getElementById('iframeCloudDot');
  const lbl = document.getElementById('iframeCloudLbl');
  if (btn && dot && lbl) {
    if (meta.state === 'idle') {
      btn.hidden = true;
      btn.style.display = 'none';
    } else {
      btn.hidden = false;
      btn.style.display = 'inline-flex';
      const labels = {
        live: 'SYNCED',
        syncing: 'SAVING…',
        offline: 'LOCAL',
        guest: 'GUEST',
        error: 'RETRY'
      };
      const colors = {
        live: '#16a34a',
        syncing: '#d97706',
        offline: '#6b7280',
        guest: '#6b7280',
        error: '#dc2626'
      };
      lbl.textContent = labels[meta.state] || 'CLOUD';
      dot.style.background = colors[meta.state] || 'currentColor';
      btn.title = meta.message || 'Click to sync cloud save now';
    }
  }
  postCloudToFrame({ type: 'status', ...meta });
}

async function getMrcAuthContext() {
  if (!window.supabaseClient) return null;
  try {
    const { data: { session } } = await window.supabaseClient.auth.getSession();
    if (!session || !session.access_token || !session.user) return null;
    const email = String(session.user.email || '').toLowerCase();
    const isGuest = email.startsWith('guest_') || email.endsWith('@mrcapsules.com') || session.user.user_metadata?.is_guest === true;
    const username = session.user.user_metadata?.username || (email ? email.split('@')[0] : 'Student');
    return { token: session.access_token, user: session.user, isGuest, username };
  } catch (e) {
    return null;
  }
}

function readLocalModstore(ns) {
  try {
    const raw = localStorage.getItem(ns);
    return raw ? (JSON.parse(raw) || {}) : {};
  } catch (e) {
    return {};
  }
}

async function hydrateModuleFromCloud(cleanPath, ns, localSeed) {
  mrcCloudDirty = false;
  if (mrcCloudTimer) { clearTimeout(mrcCloudTimer); mrcCloudTimer = null; }
  mrcLastCloudUpdatedAt = 0;
  mrcLastCloudJson = JSON.stringify(localSeed || {});
  const auth = await getMrcAuthContext();
  if (!auth) {
    updateCloudBadge('offline', 'Sign in to Mr. Capsules to sync progress.', 0, '');
    return { seed: localSeed, meta: window.__mrcCloudMeta };
  }
  if (auth.isGuest) {
    updateCloudBadge('guest', 'Guest progress is saved locally only.', 0, auth.username);
    return { seed: localSeed, meta: window.__mrcCloudMeta };
  }

  updateCloudBadge('syncing', 'Loading cloud save…', 0, auth.username);
  try {
    const controller = new AbortController();
    const timer = setTimeout(() => controller.abort(), 3800);
    const res = await fetch(`/api/modstore?module=${encodeURIComponent(cleanPath)}`, {
      method: 'GET',
      headers: { Authorization: `Bearer ${auth.token}` },
      cache: 'no-store',
      signal: controller.signal
    });
    clearTimeout(timer);
    if (res.status === 403) {
      updateCloudBadge('guest', 'Guest progress is saved locally only.', 0, auth.username);
      return { seed: localSeed, meta: window.__mrcCloudMeta };
    }
    if (!res.ok) throw new Error('HTTP ' + res.status);
    const payload = await res.json();
    const cloudData = (payload && payload.exists && payload.data && typeof payload.data === 'object') ? payload.data : {};
    const merged = mrcMergeModuleStores(localSeed, cloudData);
    const mergedJson = JSON.stringify(merged);
    if (mergedJson.length <= MODSTORE_MAX_BYTES) {
      try { localStorage.setItem(ns, mergedJson); } catch (e) {}
    }
    mrcLastCloudUpdatedAt = Number(payload.updatedAt) || 0;
    mrcLastCloudJson = JSON.stringify(cloudData);
    updateCloudBadge('live', `Synced to ${auth.username}`, mrcLastCloudUpdatedAt, auth.username);
    if (Object.keys(merged).length > 0 && mergedJson !== mrcLastCloudJson) {
      mrcCloudDirty = true;
      scheduleCloudModstoreSync(250);
    }
    return { seed: merged, meta: window.__mrcCloudMeta };
  } catch (e) {
    updateCloudBadge('offline', 'Offline — saved locally.', 0, auth.username);
    return { seed: localSeed, meta: window.__mrcCloudMeta };
  }
}

function scheduleCloudModstoreSync(delayMs = MODSTORE_SYNC_DEBOUNCE_MS) {
  if (!window.__mrcActiveModulePath || !window.__mrcModuleNs) return;
  if (window.__mrcCloudMeta.state === 'guest') return;
  if (mrcCloudTimer) clearTimeout(mrcCloudTimer);
  updateCloudBadge('syncing', 'Saving to cloud…');
  mrcCloudTimer = setTimeout(() => {
    mrcCloudTimer = null;
    void flushCloudModstore(false);
  }, delayMs);
}

async function flushCloudModstore(useKeepalive = false) {
  const modPath = window.__mrcActiveModulePath;
  const ns = window.__mrcModuleNs;
  if (!modPath || !ns) return false;
  if (!mrcCloudDirty) return true;
  if (mrcCloudInFlight && !useKeepalive) {
    mrcCloudReschedule = true;
    return false;
  }
  const auth = await getMrcAuthContext();
  if (!auth || auth.isGuest) return false;

  const snapshot = readLocalModstore(ns);
  const snapJson = JSON.stringify(snapshot);
  if (snapJson.length > MODSTORE_MAX_BYTES) {
    updateCloudBadge('error', 'Save exceeds 512 KB limit.');
    return false;
  }
  if (mrcCloudTimer) { clearTimeout(mrcCloudTimer); mrcCloudTimer = null; }
  mrcCloudDirty = false;
  mrcCloudInFlight = !useKeepalive;
  if (!useKeepalive) updateCloudBadge('syncing', 'Saving to cloud…', mrcLastCloudUpdatedAt, auth.username);

  try {
    const res = await fetch('/api/modstore', {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        Authorization: `Bearer ${auth.token}`
      },
      body: JSON.stringify({ module: modPath, data: snapshot }),
      cache: 'no-store',
      ...(useKeepalive ? { keepalive: true } : {})
    });
    if (res.status === 403) {
      updateCloudBadge('guest', 'Guest progress is saved locally only.', 0, auth.username);
      return false;
    }
    if (!res.ok) throw new Error('HTTP ' + res.status);
    const out = await res.json();
    if (out && out.data && typeof out.data === 'object') {
      const mergedStr = JSON.stringify(out.data);
      mrcLastCloudJson = mergedStr;
      mrcLastCloudUpdatedAt = Number(out.updatedAt) || Date.now();
      if (!mrcCloudDirty && window.__mrcModuleNs === ns) {
        try { localStorage.setItem(ns, mergedStr); } catch (e) {}
        if (out.merged) postCloudToFrame({ type: 'pull', data: out.data, updatedAt: mrcLastCloudUpdatedAt });
      }
    }
    updateCloudBadge('live', `Synced to ${auth.username}`, mrcLastCloudUpdatedAt, auth.username);
    return true;
  } catch (e) {
    mrcCloudDirty = true;
    if (!useKeepalive) updateCloudBadge('offline', 'Sync failed — saved locally, retrying.', mrcLastCloudUpdatedAt, auth.username);
    return false;
  } finally {
    if (!useKeepalive) {
      mrcCloudInFlight = false;
      if (mrcCloudReschedule) {
        mrcCloudReschedule = false;
        scheduleCloudModstoreSync(400);
      }
    }
  }
}

async function pollCloudModstore(force = false) {
  const modPath = window.__mrcActiveModulePath;
  const ns = window.__mrcModuleNs;
  if (!modPath || !ns || !iframeViewer.classList.contains('active')) return;
  if (mrcCloudInFlight || mrcCloudDirty) {
    if (force) await flushCloudModstore(false);
    return;
  }
  if (!force && Date.now() - mrcLastCloudPollTs < MODSTORE_POLL_COOLDOWN_MS) return;
  const auth = await getMrcAuthContext();
  if (!auth || auth.isGuest) return;

  mrcLastCloudPollTs = Date.now();
  if (force) updateCloudBadge('syncing', 'Syncing…', mrcLastCloudUpdatedAt, auth.username);
  try {
    const sinceParam = force ? 0 : mrcLastCloudUpdatedAt;
    const res = await fetch(`/api/modstore?module=${encodeURIComponent(modPath)}&since=${sinceParam}`, {
      method: 'GET',
      headers: { Authorization: `Bearer ${auth.token}` },
      cache: 'no-store'
    });
    if (res.status === 403) {
      updateCloudBadge('guest', 'Guest progress is saved locally only.', 0, auth.username);
      return;
    }
    if (!res.ok) throw new Error('HTTP ' + res.status);
    const payload = await res.json();
    if (mrcCloudDirty || mrcCloudInFlight || window.__mrcModuleNs !== ns) return;
    if (payload && payload.exists && !payload.unchanged && payload.data) {
      const localNow = readLocalModstore(ns);
      const merged = mrcMergeModuleStores(localNow, payload.data);
      const mergedStr = JSON.stringify(merged);
      try { localStorage.setItem(ns, mergedStr); } catch (e) {}
      mrcLastCloudUpdatedAt = Number(payload.updatedAt) || mrcLastCloudUpdatedAt;
      mrcLastCloudJson = JSON.stringify(payload.data);
      postCloudToFrame({ type: 'pull', data: merged, updatedAt: mrcLastCloudUpdatedAt });
    }
    updateCloudBadge('live', `Synced to ${auth.username}`, mrcLastCloudUpdatedAt, auth.username);
  } catch (e) {
    updateCloudBadge('offline', 'Offline — saved locally.', mrcLastCloudUpdatedAt, auth.username);
  }
}

document.getElementById('iframeCloudStatus')?.addEventListener('click', () => {
  void pollCloudModstore(true);
});
window.addEventListener('focus', () => {
  if (iframeViewer && iframeViewer.classList.contains('active')) void pollCloudModstore(false);
});
document.addEventListener('visibilitychange', () => {
  if (document.visibilityState === 'visible') {
    if (iframeViewer && iframeViewer.classList.contains('active')) void pollCloudModstore(false);
  } else if (mrcCloudDirty) {
    void flushCloudModstore(true);
  }
});
window.addEventListener('pagehide', () => {
  if (mrcCloudDirty) void flushCloudModstore(true);
});

// Earlier paths of modules that were moved or renamed (newest name -> older names).
// 2026-12-08: block 3.3 left a stray ".gitkeep/" folder; SAM files and one 2.1
// file were renamed so they join their block's category.
const MODULE_PATH_HISTORY = {
  'content/semester 3/3.3/3.3 CBT_CBT 1 SAM TAYAD.html': ['content/semester 3/3.3/3.3 CBT_ CBT 1 SAM TAYAD.html', 'content/semester 3/3.3/.gitkeep/3.3 CBT_ CBT 1 SAM TAYAD.html'],
  'content/semester 3/3.3/3.3 CBT_SAM DAUF 2.0.html': ['content/semester 3/3.3/SAM_DAUF_2.0.html', 'content/semester 3/3.3/.gitkeep/SAM_DAUF_2.0.html'],
  'content/semester 3/3.3/3.3 CBT_SAM TAYAD 2.0.html': ['content/semester 3/3.3/SAM_TAYAD_2.0.html', 'content/semester 3/3.3/.gitkeep/SAM_TAYAD_2.0.html'],
  'content/semester 2/2.1/2.1 IDENT FISIO_Praktikum 1.html': ['content/semester 2/2.1/2.1 Ident Fisio_Praktikum 1.html']
};

function legacyModuleStore(ns) {
  const prefix = 'mrc_modstore:';
  const path = ns.slice(prefix.length);
  const olds = (MODULE_PATH_HISTORY[path] || []).slice();
  const gitkeep = path.replace(/\/([^/]+)$/, '/.gitkeep/$1');
  if (gitkeep !== path) olds.push(gitkeep);
  for (const old of olds) {
    const v = localStorage.getItem(prefix + old);
    if (v) return v;
  }
  return null;
}

function loadModuleStore(ns, htmlText) {
  try {
    const existing = localStorage.getItem(ns);
    if (existing) return JSON.parse(existing) || {};
    // Renamed or moved modules: carry saved progress over from an earlier path.
    const legacy = legacyModuleStore(ns);
    if (legacy) { localStorage.setItem(ns, legacy); return JSON.parse(legacy) || {}; }
  } catch (e) { return {}; }
  // First open since sandboxing: carry over progress the module saved on the app
  // origin before, matching only keys whose name (or its prefix) the module uses.
  const seed = {};
  try {
    for (let i = 0; i < localStorage.length; i++) {
      const k = localStorage.key(i);
      if (!k || MODSTORE_SENSITIVE.test(k)) continue;
      const cands = [k, k.slice(0, -1), k.slice(0, -2), k.split('.')[0]].filter(c => c && c.length >= 5);
      if (cands.some(c => htmlText.includes(c))) seed[k] = localStorage.getItem(k);
    }
    if (Object.keys(seed).length) localStorage.setItem(ns, JSON.stringify(seed));
  } catch (e) {}
  return seed;
}

function injectModuleStorageShim(html, seed, cloudMeta) {
  const seedJson = JSON.stringify(seed || {}).replace(/</g, '\\u003c');
  const metaJson = JSON.stringify(cloudMeta || { state: 'idle', username: '', updatedAt: 0, message: '' }).replace(/</g, '\\u003c');
  const perfCss = '<style data-mrc-perf>html,body{-webkit-overflow-scrolling:touch;overscroll-behavior-y:contain;}button,a,label{-webkit-tap-highlight-color:transparent;touch-action:manipulation;}</style>';
  const remoteScript = '<script>(function(){' +
    'var map=Object.create(null),seq=0,lastSig="",scanTimer=0,curZoom=1,cx=0.5,cy=0.5,ptr=null,ring=null,ptrHide=0;' +
    'function collect(root,out,depth){if(!root||depth>3)return;var q;try{q=root.querySelectorAll("*");}catch(e){return;}for(var i=0;i<q.length&&out.length<1200;i++){var el=q[i];out.push(el);if(el.shadowRoot)collect(el.shadowRoot,out,depth+1);if(el.tagName==="IFRAME"){try{if(el.contentDocument)collect(el.contentDocument,out,depth+1);}catch(e){}}}}' +
    'function isVis(el){if(!el||el.disabled)return false;var tag=el.tagName;if(tag==="SCRIPT"||tag==="STYLE"||tag==="META"||tag==="LINK"||tag==="HEAD"||tag==="HTML"||tag==="BODY")return false;var s;try{s=getComputedStyle(el);}catch(e){return false;}if(s.display==="none"||s.visibility==="hidden"||parseFloat(s.opacity)===0)return false;var r=el.getBoundingClientRect();return r.width>=14&&r.height>=14;}' +
    'function lbl(el){var t=(el.getAttribute("aria-label")||el.getAttribute("data-label")||el.innerText||el.value||el.getAttribute("placeholder")||el.title||"").replace(/\\s+/g," ").trim();return t.slice(0,34);}' +
    'function reg(el){var id=el.getAttribute("data-mrc-cid");if(!id){id="c"+(++seq);el.setAttribute("data-mrc-cid",id);}map[id]=el;return id;}' +
    'function isActive(el){return el.classList.contains("active")||el.classList.contains("selected")||el.classList.contains("is-active")||el.classList.contains("checked")||el.getAttribute("aria-selected")==="true"||el.getAttribute("aria-pressed")==="true"||el.getAttribute("aria-checked")==="true"||el.checked===true;}' +
    'function parseCol(c){if(!c)return null;c=String(c).trim();var m=c.match(/^rgba?\\((\\d+),\\s*(\\d+),\\s*(\\d+)(?:,\\s*([\\d.]+))?\\)/i);if(m){if(m[4]!==undefined&&parseFloat(m[4])<0.2)return null;return "rgb("+m[1]+","+m[2]+","+m[3]+")";}if(/^#[0-9a-f]{3,8}$/i.test(c))return c;return null;}' +
    'function sampleTheme(){' +
    'var rootStyle=getComputedStyle(document.documentElement),bodyStyle=document.body?getComputedStyle(document.body):rootStyle;' +
    'var bg=parseCol(bodyStyle.backgroundColor)||parseCol(rootStyle.backgroundColor);' +
    'var fg=parseCol(bodyStyle.color)||parseCol(rootStyle.color);' +
    'var accent=null;' +
    'var vars=["--primary","--accent","--brand","--theme-color","--c3","--main-color"];' +
    'for(var vi=0;vi<vars.length;vi++){var vv=parseCol(rootStyle.getPropertyValue(vars[vi]));if(vv){accent=vv;break;}}' +
    'if(!accent){var mt=document.querySelector("meta[name=theme-color]");if(mt)accent=parseCol(mt.getAttribute("content"));}' +
    'if(!accent){var ab=document.querySelector(".tab.active,.tab-btn.active,[aria-selected=true],button.primary,.btn-primary,header,nav");if(ab){var ac=parseCol(getComputedStyle(ab).backgroundColor);if(ac&&ac!==bg)accent=ac;}}' +
    'return {bg:bg||"",fg:fg||"",accent:accent||""};' +
    '}' +
    'function isClickableCustom(el){if(el.hasAttribute("onclick")||el.hasAttribute("data-action")||el.hasAttribute("data-tab")||el.hasAttribute("data-option")||el.getAttribute("role")==="button"||el.getAttribute("role")==="menuitem"||el.getAttribute("role")==="listitem"||el.getAttribute("tabindex")==="0")return true;try{if(getComputedStyle(el).cursor==="pointer"&&el.children.length<=3&&el.getBoundingClientRect().height<=96)return true;}catch(e){}return false;}' +
    'function scan(){' +
    'map=Object.create(null);' +
    'var tabs=[],choices=[],actions=[],inputs=[],sliders=[],selects=[],toggles=[],generic=[],qPrev=null,qNext=null,seen=new Set(),all=[];' +
    'collect(document,all,0);' +
    'for(var i=0;i<all.length;i++){' +
    'var el=all[i];if(seen.has(el)||!isVis(el))continue;' +
    'var tag=el.tagName.toLowerCase(),type=(el.type||"").toLowerCase(),role=(el.getAttribute("role")||"").toLowerCase(),cls=(typeof el.className==="string"?el.className:"").toLowerCase();' +
    'var isStd=tag==="button"||tag==="input"||tag==="select"||tag==="textarea"||tag==="summary"||tag==="a"||role==="tab"||role==="button"||role==="switch"||role==="checkbox"||role==="radio";' +
    'if(!isStd&&!isClickableCustom(el))continue;' +
    'seen.add(el);' +
    'var txt=lbl(el),tl=txt.toLowerCase();' +
    'if(tag==="select"){if(selects.length<4){var opts=[];for(var oi=0;oi<el.options.length&&oi<24;oi++){opts.push({v:String(el.options[oi].value),l:String(el.options[oi].text||el.options[oi].value).slice(0,28)});}selects.push({id:reg(el),label:(el.getAttribute("aria-label")||el.name||"SELECT").slice(0,22),value:String(el.value||""),options:opts});}continue;}' +
    'if(tag==="input"&&type==="range"){if(sliders.length<4)sliders.push({id:reg(el),label:(el.getAttribute("aria-label")||el.name||"SLIDER").slice(0,22),min:el.min||"0",max:el.max||"100",step:el.step||"1",value:el.value||"0"});continue;}' +
    'if(tag==="input"&&type==="checkbox"||role==="switch"||role==="checkbox"){if(toggles.length<8){var tlab=el.closest("label")||(el.id?document.querySelector("label[for=\\""+el.id+"\\"]"):null)||el.parentElement;toggles.push({id:reg(el),label:(tlab?lbl(tlab):txt||"TOGGLE").slice(0,24),active:isActive(el)});}continue;}' +
    'if(tag==="textarea"||el.isContentEditable||(tag==="input"&&(type==="text"||type==="number"||type==="search"||type==="email"||type==="password"||type==="tel"||type==="url"))){if(inputs.length<8)inputs.push({id:reg(el),label:(el.getAttribute("placeholder")||el.getAttribute("aria-label")||el.name||(el.isContentEditable?"TEXT BOX":"TYPE ANSWER")).slice(0,26),value:el.isContentEditable?String(el.innerText||"").slice(0,80):(type==="password"?"":String(el.value||"").slice(0,80)),kind:type==="number"?"number":(type==="password"?"password":(type==="email"?"email":"text")),isCE:!!el.isContentEditable});continue;}' +
    'if(tag==="input"&&type==="radio"){var rlab=el.closest("label")||(el.id?document.querySelector("label[for=\\""+el.id+"\\"]"):null)||el.parentElement;if(choices.length<6)choices.push({id:reg(el),key:String.fromCharCode(65+choices.length),label:(rlab?lbl(rlab):txt||String.fromCharCode(65+choices.length)).slice(0,28),active:!!el.checked});continue;}' +
    'if(!txt)continue;' +
    'if(role==="tab"||el.hasAttribute("data-tab")||el.hasAttribute("data-mode")||el.hasAttribute("data-view")||/\\btab\\b|\\btab-btn\\b|\\bnav-tab\\b|\\bmode-btn\\b/.test(cls)){if(tabs.length<8)tabs.push({id:reg(el),label:txt.slice(0,18),active:isActive(el)});continue;}' +
    'if(/\\b(option|choice|opt|answer-btn|quiz-opt|mcq-opt|opsi|pilihan)\\b/.test(cls)||el.hasAttribute("data-option")||el.hasAttribute("data-choice")||/^[a-f][.)\\s:]/i.test(txt)){if(choices.length<6){var km=txt.match(/^([A-F])[.)\\s:]/i);choices.push({id:reg(el),key:km?km[1].toUpperCase():String.fromCharCode(65+choices.length),label:txt.slice(0,30),active:isActive(el)});}continue;}' +
    'if(!qPrev&&/^(prev|previous|back|kembali|sebelumnya|<|←|«)\\b/i.test(tl)){qPrev={id:reg(el),label:txt.slice(0,16)};continue;}' +
    'if(!qNext&&/^(next|lanjut|berikutnya|forward|>|→|»)\\b/i.test(tl)){qNext={id:reg(el),label:txt.slice(0,16)};continue;}' +
    'if(/\\b(check|submit|verify|answer|reveal|show|cek|jawab|kunci|pembahasan|explain|hint|petunjuk|flip|balik|reset|retry|ulang|mulai|start|finish|selesai|score|skor|bookmark|simpan|save|flag|tandai|dark|light|theme|tema|audio|play|pause|mute|shuffle|acak)\\b/i.test(tl)){if(actions.length<8)actions.push({id:reg(el),label:txt.slice(0,18),active:isActive(el)});continue;}' +
    'if((tag==="button"||tag==="summary"||role==="button"||isClickableCustom(el))&&tag!=="a"&&generic.length<12){generic.push({id:reg(el),label:txt.slice(0,18),active:isActive(el)});}' +
    'else if(tag==="a"&&el.getAttribute("href")&&el.getAttribute("href").charAt(0)==="#"&&generic.length<12){generic.push({id:reg(el),label:txt.slice(0,18),active:isActive(el)});}' +
    '}' +
    'var total=tabs.length+choices.length+actions.length+inputs.length+sliders.length+selects.length+toggles.length+generic.length+(qPrev?1:0)+(qNext?1:0);' +
    'var out={tabs:tabs,choices:choices,actions:actions,inputs:inputs,sliders:sliders,selects:selects,toggles:toggles,qPrev:qPrev,qNext:qNext,generic:generic.slice(0,(choices.length||actions.length||tabs.length)?6:12),total:total,zoom:Math.round(curZoom*100),theme:sampleTheme()};' +
    'var sig=JSON.stringify(out);if(sig!==lastSig){lastSig=sig;try{parent.postMessage({__mrcRemoteControls:1,controls:out},"*");}catch(e){}}' +
    '}' +
    'function sched(){if(scanTimer)clearTimeout(scanTimer);scanTimer=setTimeout(scan,160);}' +
    'function applyZoom(val){curZoom=Math.max(0.5,Math.min(3,Math.round(val*100)/100));if("zoom" in document.documentElement.style){document.documentElement.style.zoom=curZoom===1?"":String(curZoom);document.documentElement.style.transform="";}else{document.documentElement.style.transformOrigin="0 0";document.documentElement.style.transform=curZoom===1?"":"scale("+curZoom+")";}sched();}' +
    'function ensurePtr(){if(!ptr){ptr=document.createElement("div");ptr.setAttribute("data-mrc-ptr","1");ptr.style.cssText="position:fixed;z-index:2147483647;width:22px;height:22px;pointer-events:none;left:0;top:0;transform:translate(-999px,-999px);transition:opacity 0.15s ease;filter:drop-shadow(0 2px 4px rgba(0,0,0,0.45));";ptr.innerHTML=\'<svg viewBox="0 0 24 24" width="22" height="22"><path d="M4 3l16 9-7 2-3 7z" fill="#DCF4A2" stroke="#0055A4" stroke-width="2" stroke-linejoin="round"/></svg>\';ring=document.createElement("div");ring.style.cssText="position:fixed;z-index:2147483646;pointer-events:none;border:2px solid #0055A4;border-radius:6px;background:rgba(220,244,162,0.16);display:none;transition:all 0.08s ease;";(document.body||document.documentElement).appendChild(ring);(document.body||document.documentElement).appendChild(ptr);}}' +
    'function placePtr(){ensurePtr();if(ptrHide)clearTimeout(ptrHide);var x=Math.max(2,Math.min(window.innerWidth-4,Math.round(cx*window.innerWidth)));var y=Math.max(2,Math.min(window.innerHeight-4,Math.round(cy*window.innerHeight)));ptr.style.opacity="1";ptr.style.transform="translate("+x+"px,"+y+"px)";var prevDisplay=ptr.style.display;var hit=document.elementFromPoint(x,y);if(hit&&hit!==document.body&&hit!==document.documentElement){var hr=hit.getBoundingClientRect();if(hr.width<window.innerWidth*0.9&&hr.height<window.innerHeight*0.7){ring.style.display="block";ring.style.left=hr.left+"px";ring.style.top=hr.top+"px";ring.style.width=hr.width+"px";ring.style.height=hr.height+"px";}else{ring.style.display="none";}}else{ring.style.display="none";}return {x:x,y:y,hit:hit};}' +
    'function hidePtr(){if(ptr)ptr.style.opacity="0";if(ring)ring.style.display="none";}' +
    'function fireClick(right){var p=placePtr();var el=p.hit;if(!el)return;var opts={bubbles:true,cancelable:true,view:window,clientX:p.x,clientY:p.y,button:right?2:0};if(right){el.dispatchEvent(new MouseEvent("contextmenu",opts));}else{el.dispatchEvent(new PointerEvent("pointerdown",opts));el.dispatchEvent(new MouseEvent("mousedown",opts));el.dispatchEvent(new PointerEvent("pointerup",opts));el.dispatchEvent(new MouseEvent("mouseup",opts));if(typeof el.focus==="function")try{el.focus();}catch(e){}if(typeof el.click==="function")el.click();else el.dispatchEvent(new MouseEvent("click",opts));}if(ptr){ptr.animate([{transform:"translate("+p.x+"px,"+p.y+"px) scale(1)"},{transform:"translate("+p.x+"px,"+p.y+"px) scale(0.75)"},{transform:"translate("+p.x+"px,"+p.y+"px) scale(1)"}],{duration:160});}sched();}' +
    'window.addEventListener("message",function(e){' +
    'var d=e.data;if(!d||!d.__mrcRemote)return;' +
    'if(d.__mrcRemote==="scroll"){var dy=Number(d.delta)||0;try{window.scrollBy({top:dy,behavior:"smooth"});}catch(err){window.scrollBy(0,dy);}return;}' +
    'if(d.__mrcRemote==="zoom"){if(d.reset)applyZoom(1);else if(typeof d.value==="number")applyZoom(d.value);else applyZoom(curZoom+(Number(d.delta)||0));return;}' +
    'if(d.__mrcRemote==="scan"){lastSig="";scan();return;}' +
    'if(d.__mrcRemote==="cursor_move"){cx=Math.max(0,Math.min(1,cx+(Number(d.dx)||0)/Math.max(1,window.innerWidth)));cy=Math.max(0,Math.min(1,cy+(Number(d.dy)||0)/Math.max(1,window.innerHeight)));placePtr();return;}' +
    'if(d.__mrcRemote==="cursor_click"){fireClick(false);return;}' +
    'if(d.__mrcRemote==="cursor_rclick"){fireClick(true);return;}' +
    'if(d.__mrcRemote==="cursor_scroll"){var sy=Number(d.delta)||0;try{window.scrollBy({top:sy,behavior:"auto"});}catch(err){window.scrollBy(0,sy);}placePtr();return;}' +
    'if(d.__mrcRemote==="cursor_hide"){hidePtr();return;}' +
    'if(d.__mrcRemote==="click"){var el=map[d.cid];if(el){try{el.scrollIntoView({block:"center",behavior:"smooth"});}catch(err){}try{el.click();}catch(err){}sched();}return;}' +
    'if(d.__mrcRemote==="input"){var inp=map[d.cid];if(inp){try{inp.focus();if(inp.isContentEditable){inp.innerText=String(d.value||"");}else{var proto=inp.tagName==="TEXTAREA"?HTMLTextAreaElement.prototype:HTMLInputElement.prototype;var setter=Object.getOwnPropertyDescriptor(proto,"value");if(setter&&setter.set)setter.set.call(inp,String(d.value||""));else inp.value=String(d.value||"");}inp.dispatchEvent(new Event("input",{bubbles:true}));inp.dispatchEvent(new Event("change",{bubbles:true}));if(d.submit){inp.dispatchEvent(new KeyboardEvent("keydown",{key:"Enter",code:"Enter",bubbles:true}));inp.dispatchEvent(new KeyboardEvent("keyup",{key:"Enter",code:"Enter",bubbles:true}));if(inp.form&&typeof inp.form.requestSubmit==="function")try{inp.form.requestSubmit();}catch(fe){}}}catch(err){}sched();}}' +
    '});' +
    'document.addEventListener("focusin",function(e){var el=e.target;if(!el)return;var tag=(el.tagName||"").toLowerCase(),t=(el.type||"").toLowerCase();if(tag==="textarea"||el.isContentEditable||(tag==="input"&&/^(text|number|search|email|password|tel|url|)$/.test(t))){try{parent.postMessage({__mrcRemoteFocus:1,field:{id:reg(el),label:(el.getAttribute("placeholder")||el.getAttribute("aria-label")||el.name||"INPUT").slice(0,26),value:el.isContentEditable?String(el.innerText||"").slice(0,120):(t==="password"?"":String(el.value||"").slice(0,120)),kind:t==="number"?"number":(t==="password"?"password":(t==="email"?"email":"text"))}},"*");}catch(err){}}},true);' +
    'document.addEventListener("click",sched,true);' +
    'document.addEventListener("DOMContentLoaded",sched);' +
    'window.addEventListener("load",sched);' +
    'try{new MutationObserver(sched).observe(document.documentElement,{childList:true,subtree:true,attributes:true,attributeFilter:["class","aria-selected","aria-pressed","aria-checked","checked","style","hidden"]});}catch(err){}' +
    'setTimeout(scan,300);' +
    '})();<\/script>';
  const shim = perfCss + remoteScript + '<script>(function(){window.__MRC_HOST__=true;window.__MRC_CLOUD_META__=' + metaJson + ';' +
    'try{window.localStorage.getItem("__probe");return;}catch(e){}' +
    'var d=Object.create(null),seed=' + seedJson + ';for(var k in seed)d[k]=String(seed[k]);' +
    'function post(m){try{parent.postMessage(Object.assign({__mrcStore:1},m),"*");}catch(e){}}' +
    'function mk(store,persist){var api={getItem:function(k){k=String(k);return k in store?store[k]:null;},' +
    'setItem:function(k,v){k=String(k);v=String(v);store[k]=v;if(persist)post({op:"set",key:k,value:v});},' +
    'removeItem:function(k){k=String(k);delete store[k];if(persist)post({op:"remove",key:k});},' +
    'clear:function(){for(var k in store)delete store[k];if(persist)post({op:"clear"});},' +
    'key:function(i){return Object.keys(store)[i]||null;}};' +
    'Object.defineProperty(api,"length",{get:function(){return Object.keys(store).length;}});' +
    'return new Proxy(api,{get:function(t,p){if(p in t)return t[p];return typeof p==="string"&&p in store?store[p]:undefined;},' +
    'set:function(t,p,v){t.setItem(p,v);return true;},deleteProperty:function(t,p){t.removeItem(p);return true;}});}' +
    'try{Object.defineProperty(window,"localStorage",{value:mk(d,true),configurable:true});}catch(e){}' +
    'try{Object.defineProperty(window,"sessionStorage",{value:mk(Object.create(null),false),configurable:true});}catch(e){}' +
    '})();<\/script>';
  if (/<head[^>]*>/i.test(html)) return html.replace(/(<head[^>]*>)/i, m => m + shim);
  if (/<html[^>]*>/i.test(html)) return html.replace(/(<html[^>]*>)/i, m => m + '<head>' + shim + '</head>');
  return shim + html;
}

window.addEventListener('message', (e) => {
  const m = e.data;
  // Sandboxed module iframe posts from an opaque origin ("null"); anything else must be this origin.
  if (e.origin !== 'null' && e.origin !== window.location.origin) return;
  if (!m || !viewerFrame || e.source !== viewerFrame.contentWindow) return;
  if (m.__mrcRemoteControls === 1) {
    window.dispatchEvent(new CustomEvent('mrc:remote-controls', { detail: m.controls }));
    return;
  }
  if (m.__mrcRemoteFocus === 1) {
    window.dispatchEvent(new CustomEvent('mrc:remote-focus', { detail: m.field }));
    return;
  }
  if (m.__mrcCloudReq === 1) {
    if (m.op === 'status') {
      postCloudToFrame({ type: 'status', ...window.__mrcCloudMeta });
    } else if (m.op === 'sync') {
      void pollCloudModstore(true);
    }
    return;
  }
  if (m.__mrcStore !== 1) return;
  const ns = window.__mrcModuleNs;
  if (!ns) return;
  let store = readLocalModstore(ns);
  if (m.op === 'set' && typeof m.key === 'string') {
    if (MODSTORE_SENSITIVE.test(m.key)) return;
    store[m.key] = String(m.value);
  } else if (m.op === 'remove' && typeof m.key === 'string') {
    delete store[m.key];
  } else if (m.op === 'clear') {
    store = {};
  } else {
    return;
  }
  const json = JSON.stringify(store);
  if (json.length > MODSTORE_MAX_BYTES) return;
  try { localStorage.setItem(ns, json); } catch (err) {}
  mrcCloudDirty = true;
  scheduleCloudModstoreSync(MODSTORE_SYNC_DEBOUNCE_MS);
});

// ---- Open module in the URL (reload, share links, back button) ----
// The open module lives in the hash as #m=<path>, e.g.
//   /app#m=content/semester 2/2.1/2.1 CBT_Pull up 1.html
// Only paths that are in the catalog are opened. A module opened from another
// module (NEXT) replaces the entry, so there is at most one module entry and
// the back button always returns to the catalog.
const MRC_DOC_ID = Math.random().toString(36).slice(2);
const PENDING_MODULE_KEY = 'mr_pending_module';
const PENDING_MODULE_TTL_MS = 30 * 60 * 1000;

function readModuleFromUrl() {
  const h = (location.hash || '').replace(/^#/, '');
  if (!h) return null;
  let p = null;
  try { p = new URLSearchParams(h).get('m'); } catch (e) { return null; }
  if (!p || typeof p !== 'string') return null;
  p = p.replace(/^\/+/, '');
  if (!p.startsWith('content/') || !/\.html?$/i.test(p) || p.split('/').includes('..')) return null;
  return p;
}

function moduleHash(path) {
  return '#m=' + encodeURIComponent(path).replace(/%2F/gi, '/');
}

function setModuleUrl(path) {
  const url = location.pathname + location.search + moduleHash(path);
  try {
    const st = history.state;
    const ownEntry = st && st.mrcDoc === MRC_DOC_ID;
    if (readModuleFromUrl()) {
      // already on a module entry (reload, NEXT, back/forward): replace it
      history.replaceState({ mrcDoc: MRC_DOC_ID, mrcPushed: !!(ownEntry && st.mrcPushed), mrcModule: path }, '', url);
    } else {
      history.pushState({ mrcDoc: MRC_DOC_ID, mrcPushed: true, mrcModule: path }, '', url);
    }
  } catch (e) {}
}

function clearModuleUrl() {
  try { sessionStorage.removeItem(PENDING_MODULE_KEY); } catch (e) {}
  if (!location.hash) return;
  try { history.replaceState({ mrcDoc: MRC_DOC_ID }, '', location.pathname + location.search); } catch (e) {}
}

function findModuleInCatalog(path) {
  const data = rawData || window.appData;
  if (!data) return null;
  let target = path;
  const has = (p) => (data.files || []).some(f => f.path === p);
  if (!has(target)) {
    // the module was renamed or moved: follow it to its newest path
    target = null;
    for (const newer of Object.keys(MODULE_PATH_HISTORY)) {
      if (MODULE_PATH_HISTORY[newer].includes(path) && has(newer)) { target = newer; break; }
    }
    if (!target) return null;
  }
  for (const sem of data.semesters || []) {
    for (const blk of sem.blocks || []) {
      for (const cat of blk.categories || []) {
        for (const file of cat.files || []) {
          if (file.path === target) return { sem, blk, cat, file };
        }
      }
    }
  }
  const flat = (data.files || []).find(f => f.path === target);
  return flat ? { file: flat } : null;
}

// Walk the coverflow down to the module's category, as if the user had tapped
// through it, so BACK and NEXT work as usual. Returns the module's index.
function showModuleInCoverflow(found) {
  const data = rawData || window.appData;
  if (isFlatMode || !found.sem) {
    navHistory = [];
    loadCatalog(data.files || []);
  } else {
    navHistory = [];
    loadCatalog(data.semesters || []);
    for (const [item, children] of [[found.sem, found.sem.blocks], [found.blk, found.blk.categories], [found.cat, found.cat.files]]) {
      navHistory.push({ array: catalog, index: Math.max(0, catalog.indexOf(item)) });
      loadCatalog(children || []);
    }
  }
  const idx = catalog.findIndex(c => c.type === 'file' && c.path === found.file.path);
  if (idx >= 0) buildCoverflow(idx);
  return idx;
}

function restoreModule(path) {
  const found = findModuleInCatalog(path);
  if (!found) {
    clearModuleUrl();
    if (iframeViewer.classList.contains('active')) closeViewer();
    if (typeof showAppToast === 'function') showAppToast('That module is no longer available.', 3500);
    return;
  }
  let skipGuestLimit = false;
  if (isCurrentUserGuest) {
    const semTitle = found.sem ? found.sem.title : (found.file.semesterName || '');
    if (/3/.test(semTitle)) {
      clearModuleUrl();
      openGuestLimitModal('MEMBERS ONLY', 'Semester 3 is for members.');
      return;
    }
    // Reopening the module a guest already had open does not use a preview.
    if (localStorage.getItem('mr_guest_last_module') !== found.file.path) {
      let views = parseInt(localStorage.getItem('mr_guest_views') || '0', 10);
      if (views >= 3) {
        clearModuleUrl();
        openGuestLimitModal('NO PREVIEWS LEFT', 'Guests can open 3 modules.');
        return;
      }
      views++;
      try { localStorage.setItem('mr_guest_views', views); } catch (e) {}
      if (typeof updateGuestBanner === 'function') updateGuestBanner();
    }
    skipGuestLimit = true;
  }
  const idx = showModuleInCoverflow(found);
  try { sessionStorage.removeItem(PENDING_MODULE_KEY); } catch (e) {}
  openFile(found.file.path, found.file.title, idx, { skipGuestLimit });
}

// Waits for the signed-in session and the catalog.
function whenAppReady() {
  return new Promise((resolve) => {
    const ready = () => window.__mxSession && rawData && (rawData.files || []).length > 0;
    if (ready()) return resolve();
    const started = Date.now();
    const iv = setInterval(() => {
      if (ready()) { clearInterval(iv); resolve(); }
      else if (Date.now() - started > 60000) clearInterval(iv);
    }, 100);
  });
}

window.addEventListener('popstate', () => {
  const path = readModuleFromUrl();
  const open = iframeViewer.classList.contains('active');
  if (path) {
    if (!open || path !== openModulePath) whenAppReady().then(() => restoreModule(path));
  } else if (open) {
    closeViewer();
  }
});

(function restoreModuleOnBoot() {
  let path = readModuleFromUrl();
  if (path) {
    // Kept for this tab, so the module still opens after a detour to sign in.
    try { sessionStorage.setItem(PENDING_MODULE_KEY, JSON.stringify({ path, at: Date.now() })); } catch (e) {}
  } else {
    try {
      const pending = JSON.parse(sessionStorage.getItem(PENDING_MODULE_KEY) || 'null');
      sessionStorage.removeItem(PENDING_MODULE_KEY);
      if (pending && typeof pending.path === 'string' && Date.now() - pending.at < PENDING_MODULE_TTL_MS) {
        path = pending.path;
        try { history.replaceState({ mrcDoc: MRC_DOC_ID }, '', location.pathname + location.search + moduleHash(path)); } catch (e) {}
        path = readModuleFromUrl();
      }
    } catch (e) {}
  }
  if (!path) return;
  whenAppReady().then(() => {
    // the user may have moved on while the app was loading
    if (readModuleFromUrl() === path && !iframeViewer.classList.contains('active')) restoreModule(path);
  });
})();

// Boot
init();
