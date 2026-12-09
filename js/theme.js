/* Hidden theme switch. Tapping any Mr. Capsules logo (the flat one, the 3D
   one, on any page) turns the site from Avocado to Chrome and back, slowly,
   like a chameleon's skin: the new skin spreads out from the tapped logo with
   a front of cells and a faint shimmer riding it (a view transition, see
   tokens.css). Without view transitions the colours glide instead.
   Loaded in <head>, so a saved choice is on before the first paint. */
(function () {
  var KEY = 'mx-theme', root = document.documentElement, morphTimer = 0;

  function saved() {
    try { return localStorage.getItem(KEY) === 'chrome' ? 'chrome' : ''; } catch (e) { return ''; }
  }
  function set(theme) {
    if (theme) root.setAttribute('data-theme', theme); else root.removeAttribute('data-theme');
    icons(theme);
  }
  // The tab icons follow too: /logo.svg and /favicon.svg have graphite twins,
  // /logo-chrome.svg and /favicon-chrome.svg. The icon links come before this
  // script in every page's <head>, so they are already there.
  function icons(theme) {
    var ls = document.querySelectorAll('link[rel~="icon"]');
    for (var i = 0; i < ls.length; i++) {
      var base = (ls[i].getAttribute('href') || '').replace('-chrome.svg', '.svg');
      if (base !== '/logo.svg' && base !== '/favicon.svg') continue;
      ls[i].setAttribute('href', theme ? base.replace('.svg', '-chrome.svg') : base);
    }
  }
  set(saved());

  function still() {
    return window.matchMedia && matchMedia('(prefers-reduced-motion: reduce)').matches;
  }

  // the shimmer's ring tracks the spreading front: same time, same easing
  function shimmer(x, y, scaleTo) {
    if (root.classList.contains('perf-lite') || !document.body) return;
    var el = document.createElement('div');
    el.className = 'mx-chameleon';
    el.setAttribute('aria-hidden', 'true');
    el.style.left = x + 'px';
    el.style.top = y + 'px';
    document.body.appendChild(el);
    if (!el.animate) { el.remove(); return; }
    var a = el.animate([
      { transform: 'translate(-50%, -50%) scale(.02)', opacity: 0 },
      { opacity: 0.95, offset: 0.12 },
      { opacity: 0.8, offset: 0.7 },
      { transform: 'translate(-50%, -50%) scale(' + (scaleTo || 1) + ')', opacity: 0 }
    ], scaleTo ? { duration: 3600, easing: 'cubic-bezier(.4, 0, .3, 1)' } : { duration: 3400, easing: 'cubic-bezier(.3, .1, .3, 1)' });
    a.onfinish = a.oncancel = function () { el.remove(); };
  }

  // Switch: at once for a reader who asked for less motion; else as a skin
  // spreading from (x, y); else, without view transitions, as a colour glide.
  function apply(theme, x, y) {
    if (still()) { set(theme); return; }
    if (document.startViewTransition) {
      // the skin must reach the farthest corner with its whole fringe (0.26 vmax, tokens.css)
      var w = innerWidth, h = innerHeight, vmax = Math.max(w, h);
      var far = Math.max(Math.hypot(x, y), Math.hypot(w - x, y), Math.hypot(x, h - y), Math.hypot(w - x, h - y));
      var end = far + 0.26 * vmax;
      root.style.setProperty('--mx-x', x + 'px');
      root.style.setProperty('--mx-y', y + 'px');
      root.style.setProperty('--mx-end', end + 'px');
      root.classList.add('theme-vt');
      var done = function () {
        root.classList.remove('theme-vt');
        ['--mx-x', '--mx-y', '--mx-end'].forEach(function (k) { root.style.removeProperty(k); });
      };
      try {
        // The shimmer is made inside the new state, so it shows only where the new skin has
        // spread. Its ring (about 0.745 of its 1.5 vmax radius) ends just inside the front.
        var ring = (end - 0.12 * vmax) / (0.745 * 1.5 * vmax);
        document.startViewTransition(function () { set(theme); shimmer(x, y, ring); }).finished.then(done, done);
        return;
      } catch (e) { done(); }
    }
    // The class must be on before the attribute changes, so the change itself is what transitions.
    root.classList.add('theme-morph');
    clearTimeout(morphTimer);
    morphTimer = setTimeout(function () { root.classList.remove('theme-morph'); }, 4200);
    shimmer(x, y);
    set(theme);
  }

  function toggle(x, y) {
    var next = root.getAttribute('data-theme') === 'chrome' ? '' : 'chrome';
    try { if (next) localStorage.setItem(KEY, next); else localStorage.removeItem(KEY); } catch (e) {}
    apply(next, x, y);
  }

  // Capture phase, so the tap is the theme's alone: the app's logo sits in a
  // link and the docs' logo in a tab link, and neither should also fire.
  document.addEventListener('click', function (e) {
    var logo = e.target && e.target.closest && e.target.closest('img[src^="/logo.svg"], .mxl');
    if (!logo) return;
    e.preventDefault();
    e.stopPropagation();
    var r = logo.getBoundingClientRect();
    toggle(e.clientX || r.left + r.width / 2, e.clientY || r.top + r.height / 2);
  }, true);

  // another tab switched: follow it
  window.addEventListener('storage', function (e) {
    if (e.key === KEY && saved() !== (root.getAttribute('data-theme') || '')) apply(saved(), innerWidth / 2, innerHeight / 2);
  });

  window.MxTheme = {
    toggle: toggle,
    get: function () { return root.getAttribute('data-theme') || 'avocado'; }
  };
})();
