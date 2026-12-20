/* 3D logo loader: markup, plus a full-screen overlay with show / hide.
   window.MxLoader.markup(extraClass) → HTML string for an inline loader
   window.MxLoader.show(text)         → full-screen loader with a short line
   window.MxLoader.hide()             → fade it out
   window.MxLoader.text(text)         → change the line while it is shown
   Loading lines follow one pattern: a short English verb, upper case, "…". */
(function () {
  // seven slices between the two faces make the slab read as solid at any angle
  const SLICES = [-0.42, -0.28, -0.14, 0, 0.14, 0.28, 0.42];

  function cleanClass(extraClass) {
    return String(extraClass || '').replace(/[^a-zA-Z0-9 _-]/g, '').trim();
  }

  function markup(extraClass) {
    const cls = cleanClass(extraClass);
    const slices = SLICES.map(k => `<i style="--z:calc(var(--mxl-t) * ${k})"></i>`).join('');
    return `<div class="mxl${cls ? ' ' + cls : ''}" aria-hidden="true"><div class="mxl-scene"><div class="mxl-box">` +
      '<span class="mxl-glass b"></span><span class="mxl-glass l"></span><span class="mxl-glass r"></span>' +
      '<span class="mxl-glass t"></span><span class="mxl-glass u"></span>' +
      `<div class="mxl-logo"><img class="back" src="/logo.svg" alt="">${slices}<img class="front" src="/logo.svg" alt=""></div>` +
      '<span class="mxl-glass f"></span>' +
      '</div></div></div>';
  }

  function buildElement(extraClass) {
    const wrap = document.createElement('div');
    wrap.innerHTML = markup('');
    const node = wrap.firstElementChild;
    const cls = cleanClass(extraClass);
    if (cls) cls.split(/\s+/).forEach(c => { if (c) node.classList.add(c); });
    return node;
  }

  // Fill every empty [data-mxl] placeholder already in the page.
  function hydrate(root) {
    (root || document).querySelectorAll('[data-mxl]:empty').forEach(el => {
      el.replaceWith(buildElement(el.getAttribute('data-mxl')));
    });
  }

  let overlay = null, hideTimer = 0;
  function ensureOverlay() {
    overlay = overlay || document.getElementById('mxLoader');
    if (!overlay) {
      overlay = document.createElement('div');
      overlay.id = 'mxLoader';
      overlay.className = 'mxl-overlay';
      overlay.setAttribute('role', 'status');
      overlay.setAttribute('aria-live', 'polite');
      overlay.innerHTML = markup() + '<div class="mxl-text">LOADING…</div>';
      document.body.appendChild(overlay);
    } else if (!overlay.querySelector('.mxl')) {
      overlay.insertAdjacentHTML('afterbegin', markup());
    }
    return overlay;
  }

  function text(t) {
    const el = ensureOverlay().querySelector('.mxl-text');
    if (el && t) el.textContent = t;
  }

  function show(t, opts) {
    clearTimeout(hideTimer);
    const el = ensureOverlay();
    text(t || 'LOADING…');
    el.classList.add('active');
    // never stick: a loader that outlives its job hides itself
    const max = (opts && opts.maxMs) || 12000;
    hideTimer = setTimeout(hide, max);
  }

  function hide() {
    clearTimeout(hideTimer);
    if (overlay || document.getElementById('mxLoader')) ensureOverlay().classList.remove('active');
  }

  // Go to another page with the loader up at once, so a slow next page
  // never looks like a frozen one.
  function go(url, replace) {
    show(url === '/app' || /^\/app\b/.test(url) ? 'OPENING…' : 'LOADING…');
    // one frame for the overlay to paint before the browser starts leaving
    requestAnimationFrame(() => setTimeout(() => {
      if (replace) location.replace(url); else location.assign(url);
    }, 30));
  }

  window.MxLoader = { markup, hydrate, show, hide, text, go };

  // plain links into the app get the loader too (START STUDYING, etc.)
  document.addEventListener('click', (e) => {
    const a = e.target.closest && e.target.closest('a[href^="/app"]');
    if (!a || a.target === '_blank' || e.metaKey || e.ctrlKey || e.shiftKey || e.button !== 0) return;
    if (location.pathname.replace(/\.html$/, '') === '/app') return;   // already there
    show('OPENING…');
  });

  function boot() {
    hydrate();
    const el = document.getElementById('mxLoader');
    if (!el) return;
    ensureOverlay();
    if (el.classList.contains('active')) {
      // shown from first paint (app.html): hide once the coverflow has cards,
      // or after a fallback so it can never block the page
      hideTimer = setTimeout(hide, 9000);
      // The loader stays until BOTH are true: the session is confirmed (auth.js sends
      // 'mx:session') and the coverflow has cards. Showing the page before the session is
      // known would flash a screen that a redirect or an onboarding step then replaces.
      const cf = document.getElementById('cf');
      let cards = !cf, session = !!window.__mxSession;
      const maybeHide = () => { if (cards && session) requestAnimationFrame(() => setTimeout(hide, 120)); };
      window.addEventListener('mx:session', () => { session = true; maybeHide(); }, { once: true });
      if (cf) {
        const done = () => { if (cf.children.length) { obs.disconnect(); cards = true; maybeHide(); } };
        const obs = new MutationObserver(done);
        obs.observe(cf, { childList: true });
        done();
      }
      maybeHide();
    }
  }
  if (document.readyState === 'loading') document.addEventListener('DOMContentLoaded', boot);
  else boot();

  // coming back with the browser's back button restores a cached page: drop the loader
  window.addEventListener('pageshow', (e) => { if (e.persisted) hide(); });
})();
