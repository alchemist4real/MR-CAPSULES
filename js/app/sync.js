/* Progress sync: what modules keep in localStorage, saved to the user's account.

   On the device, for each module path:
     mrc_modstore:<path>  { key: value }
     mrc_modmeta:<path>   { ts: { key: ms }, n: changes so far, d: 1 = not in the cloud yet }
   Nothing leaves the device until the user agrees in the consent card. Agreeing
   sends everything already saved here, then each change as it happens. */
window.mrcSync = (function () {
  const STORE = 'mrc_modstore:', META = 'mrc_modmeta:', OWNER = 'mrc_modowner', DONE = 'mrc_modsynced', EARLY_OWNER = 'mrc_modearly';
  // Progress from before each module had its own store. Which module a key belongs
  // to is only known once that module is opened (loadModuleStore), so it travels as one.
  const EARLY = 'content/_earlier.html';
  const APP_KEY = /^(mr_|mrc|mx-|sb-|capsules_|supabase|theme)/i;
  const SENSITIVE = /^sb-|supabase|auth|token|password|secret/i;
  const CONSENT_VERSION = 1;
  const MAX_MODULE = 512 * 1024, MAX_BATCH = 1500 * 1024, MAX_ITEMS = 60;
  // The first change goes up at once. After that at most one save per GAP, plus one when
  // a module is closed or the page is left: the store takes about 500 writes an hour in total.
  const FIRST_DELAY = 700, GAP = 30000, POLL_GAP = 5000, BUSY_WAIT = 60000;

  let user = null;        // { id, name, guest }
  let consent;            // undefined = not known yet, null = never asked, 'granted', 'declined'
  let ready = Promise.resolve();
  let timer = 0, lastSend = 0, lastPoll = 0, fails = 0, busy = false, running = null;
  const tooLarge = new Set();
  const $ = (id) => document.getElementById(id);

  // ---- On the device ----
  function json(key) {
    try { return JSON.parse(localStorage.getItem(key)) || {}; } catch (e) { return {}; }
  }
  const read = (path) => json(STORE + path);
  function copyOf(path) { return { data: read(path), ts: json(META + path).ts || {} }; }
  function write(path, copy, meta) {
    try {
      localStorage.setItem(STORE + path, JSON.stringify(copy.data));
      localStorage.setItem(META + path, JSON.stringify(Object.assign({}, meta, { ts: copy.ts })));
      return true;
    } catch (e) { return false; }
  }
  function paths() {
    const out = [];
    for (let i = 0; i < localStorage.length; i++) {
      const k = localStorage.key(i);
      if (k && k.startsWith(STORE)) out.push(k.slice(STORE.length));
    }
    return out;
  }
  // No meta: saved before sync existed, so the cloud may not have it.
  const isPending = (path) => {
    if (tooLarge.has(path)) return false;
    const raw = localStorage.getItem(META + path);
    return raw ? !!json(META + path).d : Object.keys(read(path)).length > 0;
  };
  const pending = () => paths().filter(isPending);
  function wipe() {
    Object.keys(localStorage).forEach((k) => { if (/^mrc_mod(store:|meta:|owner$|synced$)/.test(k)) localStorage.removeItem(k); });
  }

  // One change made by a module
  function record(path, m) {
    const copy = copyOf(path), meta = json(META + path), now = Date.now();
    if (m.op === 'set' && typeof m.key === 'string') {
      if (SENSITIVE.test(m.key) || m.key.startsWith('mrc_mod')) return;
      if (copy.data[m.key] === String(m.value)) return;
      copy.data[m.key] = String(m.value);
      copy.ts[m.key] = now;
    } else if (m.op === 'remove' && typeof m.key === 'string') {
      if (!(m.key in copy.data)) return;
      delete copy.data[m.key];
      copy.ts[m.key] = now;
    } else if (m.op === 'clear') {
      Object.keys(copy.data).forEach((k) => { copy.ts[k] = now; });
      copy.data = {};
    } else return;
    if (JSON.stringify(copy.data).length > MAX_MODULE) return badge('error', 'This module saves too much to keep.');
    tooLarge.delete(path);
    write(path, copy, { n: (meta.n || 0) + 1, d: 1 });
    if (consent === 'granted') { badge('syncing', 'Saving…'); schedule(); }
  }

  function collectEarly() {
    // Those keys carry no name. The first account to sync here takes them, nobody after it.
    const first = localStorage.getItem(EARLY_OWNER);
    if (first && first !== user.id) return;
    try { localStorage.setItem(EARLY_OWNER, user.id); } catch (e) { return; }
    const copy = copyOf(EARLY);
    let added = false;
    Object.keys(localStorage).forEach((k) => {
      if (APP_KEY.test(k) || SENSITIVE.test(k) || k in copy.data) return;
      copy.data[k] = localStorage.getItem(k);
      added = true;
    });
    if (added && JSON.stringify(copy.data).length <= MAX_MODULE) write(EARLY, copy, { n: 1, d: 1 });
  }

  // ---- Server ----
  async function api(body, opts) {
    const { data: { session } } = await window.supabaseClient.auth.getSession();
    if (!session) throw new Error('Signed out');
    const res = await fetch('/api/modstore', Object.assign({
      method: body ? 'POST' : 'GET',
      headers: { 'Content-Type': 'application/json', Authorization: 'Bearer ' + session.access_token },
      cache: 'no-store'
    }, body ? { body: JSON.stringify(body) } : {}, opts || {}));
    const out = await res.json().catch(() => ({}));
    if (!res.ok) {
      if (out.code === 'consent') { consent = 'declined'; paint(); }
      throw Object.assign(new Error(out.error || 'HTTP ' + res.status), { code: out.code });
    }
    return out;
  }

  // Sends these modules and takes in what the cloud has. Returns how many failed.
  async function send(list, opts, onProgress) {
    const who = user && user.id;
    let failed = 0, done = 0;
    for (let i = 0; i < list.length;) {
      const items = [], sent = {};
      let size = 0;
      while (i < list.length && items.length < MAX_ITEMS) {
        const path = list[i], item = Object.assign({ module: path }, copyOf(path)), len = JSON.stringify(item).length;
        if (items.length && size + len > MAX_BATCH) break;
        items.push(item); size += len; sent[path] = json(META + path).n || 0; i++;
      }
      const out = await api({ action: 'sync', items }, opts);
      if (!user || user.id !== who) throw new Error('Signed out');
      const answered = {};
      (out.items || []).forEach((r) => { if (r && r.module) answered[r.module] = r; });
      items.forEach(({ module: path }) => {
        const r = answered[path];
        if (!r || r.error) {
          if (r && r.code === 'too_large') tooLarge.add(path);
          if (r && r.code === 'busy') busy = true;
          failed++;
          return;
        }
        const meta = json(META + path), now = copyOf(path);
        const next = window.MrcMerge.merge(r, now);
        const changed = JSON.stringify(next.data) !== JSON.stringify(now.data);
        // still unsent if the module saved again while this was on its way
        const newer = (meta.n || 0) !== sent[path];
        if (Object.keys(next.data).length || Object.keys(next.ts).length) write(path, next, { n: meta.n || 0, d: newer ? 1 : 0 });
        if (changed && path === window.__mrcActiveModulePath) postCloudToFrame({ type: 'pull', data: next.data, updatedAt: Date.now() });
      });
      done += items.length;
      if (onProgress) onProgress(done, list.length);
    }
    return failed;
  }

  // One send at a time; the next one picks up whatever is waiting by then.
  function run(job) {
    const p = (running || Promise.resolve()).catch(() => {}).then(job);
    running = p;
    p.catch(() => {}).then(() => { if (running === p) running = null; });
    return p;
  }

  function schedule(delay) {
    if (timer || consent !== 'granted') return;
    const wait = delay || Math.max(FIRST_DELAY, lastSend + GAP - Date.now());
    timer = setTimeout(() => { timer = 0; sendPending(); }, wait);
  }

  function sendPending() {
    clearTimeout(timer); timer = 0;
    if (consent !== 'granted') return Promise.resolve(false);
    return run(async () => {
      const list = pending();
      if (!list.length) { settle(); return true; }
      lastSend = Date.now();
      try {
        if (await send(list)) throw new Error('Some modules were not saved');
        fails = 0;
        settle();
        return true;
      } catch (e) {
        if (consent !== 'granted') return false;
        fails++;
        badge('offline', 'Saved on this device. Trying again soon.');
        schedule(Math.max(busy ? BUSY_WAIT : 0, Math.min(5000 * Math.pow(2, fails - 1), 300000)));
        busy = false;
        return false;
      }
    });
  }

  function settle() {
    if (pending().length) { badge('syncing', 'Saving…'); schedule(); }
    else if (tooLarge.has(window.__mrcActiveModulePath)) badge('error', 'This module saves too much to sync.');
    else badge('live', 'Progress is saved to your account.');
  }

  // Leaving the page: the browser lets small requests finish (64 KB in total).
  function flush() {
    if (consent !== 'granted') return;
    const list = pending();
    if (!list.length) return;
    const small = list.reduce((n, p) => n + JSON.stringify(copyOf(p)).length * 2, 0) < 60000;
    if (document.visibilityState === 'hidden' && small && list.length <= MAX_ITEMS) send(list, { keepalive: true }).catch(() => {});
    else sendPending();
  }

  // ---- Badge in the module bar ----
  function badge(state, message) {
    if (!window.__mrcActiveModulePath) return;
    updateCloudBadge(state, message, state === 'live' ? Date.now() : undefined, user ? user.name : '');
  }
  function badgeIdle() {
    if (!user) badge('offline', 'Sign in to sync progress.');
    else if (user.guest) badge('guest', 'Guest progress stays on this device.');
    else if (consent === 'granted') settle();
    else if (consent === undefined) badge('offline', 'Saved on this device.');
    else badge('off', 'Saved on this device only. Tap to turn on sync.');
  }
  function tap() {
    if (!user || user.guest) return;
    if (consent === 'granted') refresh(true);
    else if (consent === undefined) load().then(() => { if (consent !== 'granted') ask(); });
    else ask();
  }

  // Newest copy of a module before it opens. Never holds it up for long.
  async function open(path) {
    const limit = new Promise((r) => setTimeout(r, 3800));
    await Promise.race([ready, limit]);
    if (consent === 'granted') {
      badge('syncing', 'Syncing…');
      const job = run(() => send([path])).then((failed) => { if (failed) throw new Error('Not synced'); settle(); })
        .catch(() => { badge('offline', 'Saved on this device. Trying again soon.'); schedule(5000); });
      await Promise.race([job, limit]);
    } else badgeIdle();
  }

  // Another device may have saved something newer.
  function refresh(force) {
    const path = window.__mrcActiveModulePath;
    if (!path || consent !== 'granted') return;
    if (!force && Date.now() - lastPoll < POLL_GAP) return;
    lastPoll = Date.now();
    if (force) badge('syncing', 'Syncing…');
    run(() => send([path])).then(() => settle()).catch(() => badge('offline', 'Saved on this device.'));
  }

  // ---- Everything already on this device ----
  function syncAll(onProgress) {
    collectEarly();
    const list = paths().filter((p) => !tooLarge.has(p));
    // ask for it even when there is none here: another device may have some
    if (!list.includes(EARLY)) list.push(EARLY);
    return run(async () => {
      const failed = await send(list, null, onProgress);
      if (!failed) try { localStorage.setItem(DONE, user.id); } catch (e) {}
      settle();
      return { total: list.filter((p) => p !== EARLY).length, failed };
    });
  }

  // ---- Consent ----
  function load() {
    return api().then((r) => { consent = r.consent; }).catch(() => {}).then(() => { paint(); badgeIdle(); });
  }

  // Called with the session on load and after sign-in; prompt = the app is ready for questions.
  function start(session, prompt) {
    const u = session.user, meta = u.user_metadata || {}, mail = String(u.email || '').toLowerCase();
    if (!user || user.id !== u.id) {
      user = { id: u.id, name: meta.username || 'you', guest: meta.is_guest === true || mail.startsWith('guest_') || mail.endsWith('@mrcapsules.com') };
      consent = undefined;
      // Progress another account left on this device is not this user's to upload.
      const owner = localStorage.getItem(OWNER);
      if (owner && owner !== u.id) wipe();
      try { localStorage.setItem(OWNER, u.id); } catch (e) {}
      ready = user.guest ? Promise.resolve() : load().then(() => {
        if (consent !== 'granted') return;
        if (localStorage.getItem(DONE) === user.id) { if (pending().length) sendPending(); }
        else syncAll().catch(() => schedule(15000));
      });
      if (user.guest) paint();
    }
    if (prompt) ready.then(() => { if (user && !user.guest && consent === null && !$('syncConsentModal').classList.contains('active')) ask(); });
  }

  // Signing out: send what is waiting, for at most this long.
  async function finish(ms) {
    if (consent === 'granted' && pending().length) await Promise.race([sendPending(), new Promise((r) => setTimeout(r, ms))]);
  }
  function signedOut() {
    clearTimeout(timer); timer = 0;
    // Unsent progress stays for this account; start() removes it if someone else signs in.
    if ((user && user.guest) || !pending().length) wipe();
    user = null; consent = undefined;
  }

  // ---- Consent card and settings ----
  function ask() {
    const modal = $('syncConsentModal');
    if (!modal) return;
    $('syncConsentMsg').textContent = '';
    $('btnSyncYes').disabled = $('btnSyncNo').disabled = false;
    $('btnSyncYes').querySelector('span').textContent = 'TURN ON SYNC';
    $('btnSyncNo').textContent = 'NOT NOW';
    modal.classList.add('active');
  }
  const close = () => $('syncConsentModal').classList.remove('active');

  async function agree() {
    const yes = $('btnSyncYes'), no = $('btnSyncNo'), msg = $('syncConsentMsg'), label = yes.querySelector('span');
    yes.disabled = no.disabled = true;
    label.textContent = 'SYNCING…';
    msg.textContent = '';
    try {
      if (consent !== 'granted') {
        await api({ action: 'consent', status: 'granted', version: CONSENT_VERSION });
        consent = 'granted';
        paint();
      }
      const open = window.__mrcActiveModulePath, before = open && JSON.stringify(read(open));
      const r = await syncAll((n, all) => { label.textContent = 'SYNCING ' + n + ' OF ' + all; });
      if (r.failed) throw new Error('failed');
      label.textContent = 'DONE';
      msg.textContent = r.total ? r.total + (r.total === 1 ? ' MODULE SYNCED.' : ' MODULES SYNCED.') : 'SYNC IS ON.';
      setTimeout(() => {
        close();
        // the open module started from the older copy
        if (open && open === window.__mrcActiveModulePath && JSON.stringify(read(open)) !== before) {
          openFile(open, $('iframeTitle').textContent, currentViewerIndex, { skipGuestLimit: true });
        }
      }, 1300);
    } catch (e) {
      yes.disabled = no.disabled = false;
      label.textContent = 'TRY AGAIN';
      if (consent === 'granted') {
        no.textContent = 'CLOSE';
        msg.textContent = 'SYNC IS ON. SOME PROGRESS IS STILL WAITING.';
        schedule(15000);
      } else msg.textContent = "COULDN'T TURN ON SYNC.";
    }
  }

  async function decline() {
    if (consent === 'granted') return close();
    close();
    const before = consent;
    consent = 'declined';
    paint(); badgeIdle();
    try { await api({ action: 'consent', status: 'declined', version: CONSENT_VERSION }); } catch (e) { consent = before; }
  }

  function paint() {
    const row = $('syncRow'), del = $('syncDeleteRow'), box = $('syncToggleCb');
    if (!row) return;
    row.hidden = del.hidden = !user || user.guest;
    box.checked = consent === 'granted';
    box.disabled = consent === undefined;
  }

  function bind() {
    const box = $('syncToggleCb'), del = $('btnSyncDelete');
    if (!box) return;
    $('btnSyncYes').addEventListener('click', agree);
    $('btnSyncNo').addEventListener('click', decline);
    box.addEventListener('change', async () => {
      if (box.checked) { box.checked = false; ask(); return; }
      box.disabled = true;
      try {
        await sendPending();
        await api({ action: 'consent', status: 'declined', version: CONSENT_VERSION });
        consent = 'declined';
        clearTimeout(timer); timer = 0;
      } catch (e) { if (typeof showAppToast === 'function') showAppToast("Couldn't turn off sync.", 3000); }
      paint(); badgeIdle();
    });
    let sure = 0;
    del.addEventListener('click', async () => {
      if (!sure) {
        del.textContent = 'SURE?';
        sure = setTimeout(() => { sure = 0; del.textContent = 'DELETE'; }, 4000);
        return;
      }
      clearTimeout(sure); sure = 0;
      del.disabled = true; del.textContent = 'DELETING…';
      clearTimeout(timer); timer = 0;
      const before = consent;
      consent = 'declined'; // nothing new goes up while the copy is deleted
      let label = 'DELETED';
      try {
        await run(() => api({ action: 'forget' }));
        // turning sync on again must send everything again
        localStorage.removeItem(DONE);
        paths().forEach((p) => { const m = json(META + p); m.d = 1; try { localStorage.setItem(META + p, JSON.stringify(m)); } catch (e) {} });
      } catch (e) { label = 'TRY AGAIN'; consent = undefined; await load(); if (consent === undefined) consent = before; }
      del.textContent = label;
      paint(); badgeIdle();
      setTimeout(() => { del.disabled = false; del.textContent = 'DELETE'; }, 2500);
    });
    paint();
  }
  if (document.readyState === 'loading') document.addEventListener('DOMContentLoaded', bind); else bind();

  window.addEventListener('online', () => { fails = 0; if (user && !user.guest && consent === undefined) load().then(sendPending); else sendPending(); });
  window.addEventListener('focus', () => refresh(false));
  window.addEventListener('pagehide', flush);
  document.addEventListener('visibilitychange', () => { if (document.visibilityState === 'visible') refresh(false); else flush(); });

  return { EARLY, read, record, open, flush, refresh, tap, start, finish, signedOut };
})();
