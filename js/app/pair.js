/* ══ QR Scan-to-Login & Cross-Device Phone Remote Controller ══
 *
 * Uses Supabase Realtime Broadcast on an ephemeral 128-bit channel:
 *   mrc-pair-<code_hex>
 *
 * Security model:
 * - Pairing code, 6-digit visual PIN, and AES-GCM-256 key live strictly inside
 *   the URL hash fragment (#pair=<code>.<pin>.<keyB64>) so they are never sent
 *   to Vercel/CDN/server access logs.
 * - For Scan-to-Login, the phone encrypts its Supabase session tokens with the
 *   ephemeral AES-GCM-256 key using Web Crypto API before broadcasting.
 * - Passwords are never transmitted. Pairing codes expire after 2 minutes.
 * - Once paired, the same channel acts as a low-latency handheld remote.
 */
(function () {
  'use strict';

  const PAIR_TTL_MS = 2 * 60 * 1000;
  const QR_CDN_URL = 'https://cdn.jsdelivr.net/npm/qrcode-generator@1.4.4/qrcode.min.js';
  const PAGE = document.body && document.body.dataset ? document.body.dataset.page : '';
  const IS_INDEX = !document.getElementById('iframeViewer');

  let activeChannel = null;
  let activeKey = null;
  let activeCode = '';
  let activePin = '';
  let expireTimer = 0;
  let tickTimer = 0;
  let expiresAt = 0;
  let mode = 'idle'; // idle | host | remote | approving
  let remoteState = { title: 'MR. CAPSULES', viewing: false, barHidden: false };
  let lastControls = null;

  // ── Web Crypto helpers ──
  function toBase64Url(bytes) {
    let bin = '';
    for (let i = 0; i < bytes.length; i += 1) bin += String.fromCharCode(bytes[i]);
    return btoa(bin).replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/, '');
  }

  function fromBase64Url(str) {
    const pad = '='.repeat((4 - (str.length % 4)) % 4);
    const bin = atob(str.replace(/-/g, '+').replace(/_/g, '/') + pad);
    const out = new Uint8Array(bin.length);
    for (let i = 0; i < bin.length; i += 1) out[i] = bin.charCodeAt(i);
    return out;
  }

  function randomHex(byteLen) {
    const bytes = new Uint8Array(byteLen);
    crypto.getRandomValues(bytes);
    return Array.from(bytes, (b) => b.toString(16).padStart(2, '0')).join('');
  }

  function randomPin() {
    const arr = new Uint32Array(1);
    crypto.getRandomValues(arr);
    return String(arr[0] % 1000000).padStart(6, '0');
  }

  async function createAesKey() {
    const raw = new Uint8Array(32);
    crypto.getRandomValues(raw);
    const key = await crypto.subtle.importKey('raw', raw, 'AES-GCM', false, ['encrypt', 'decrypt']);
    return { key, b64: toBase64Url(raw) };
  }

  async function importAesKey(b64) {
    const raw = fromBase64Url(b64);
    if (raw.length !== 32) throw new Error('Invalid pairing key');
    return crypto.subtle.importKey('raw', raw, 'AES-GCM', false, ['encrypt', 'decrypt']);
  }

  async function encryptJson(key, obj) {
    const iv = new Uint8Array(12);
    crypto.getRandomValues(iv);
    const data = new TextEncoder().encode(JSON.stringify(obj));
    const ct = new Uint8Array(await crypto.subtle.encrypt({ name: 'AES-GCM', iv }, key, data));
    return { iv: toBase64Url(iv), ct: toBase64Url(ct) };
  }

  async function decryptJson(key, payload) {
    if (!payload || !payload.iv || !payload.ct) throw new Error('Invalid encrypted payload');
    const iv = fromBase64Url(payload.iv);
    const ct = fromBase64Url(payload.ct);
    const plain = await crypto.subtle.decrypt({ name: 'AES-GCM', iv }, key, ct);
    return JSON.parse(new TextDecoder().decode(plain));
  }

  function safeToast(msg, ms) {
    if (typeof window.showToast === 'function') window.showToast(msg, ms || 2800);
  }

  function waitForSupabase(timeoutMs) {
    if (window.supabaseClient) return Promise.resolve(window.supabaseClient);
    return new Promise((resolve) => {
      const start = Date.now();
      const t = setInterval(() => {
        if (window.supabaseClient) {
          clearInterval(t);
          resolve(window.supabaseClient);
        } else if (Date.now() - start > (timeoutMs || 10000)) {
          clearInterval(t);
          resolve(null);
        }
      }, 150);
    });
  }

  let qrLoadPromise = null;
  function loadQrLib() {
    if (typeof window.qrcode === 'function') return Promise.resolve(true);
    if (qrLoadPromise) return qrLoadPromise;
    qrLoadPromise = new Promise((resolve) => {
      const s = document.createElement('script');
      s.src = QR_CDN_URL;
      s.async = true;
      s.onload = () => resolve(typeof window.qrcode === 'function');
      s.onerror = () => resolve(false);
      document.head.appendChild(s);
    });
    return qrLoadPromise;
  }

  function renderQrSvg(container, url) {
    if (!container) return;
    container.replaceChildren();
    loadQrLib().then((ok) => {
      container.replaceChildren();
      if (!ok || typeof window.qrcode !== 'function') {
        const msg = document.createElement('div');
        msg.className = 'pair-qr-fallback';
        msg.textContent = 'COPY LINK BELOW';
        container.appendChild(msg);
        return;
      }
      const qr = window.qrcode(0, 'M');
      qr.addData(url);
      qr.make();
      const count = qr.getModuleCount();
      const margin = 2;
      const size = count + margin * 2;
      const ns = 'http://www.w3.org/2000/svg';
      const svg = document.createElementNS(ns, 'svg');
      svg.setAttribute('viewBox', `0 0 ${size} ${size}`);
      svg.setAttribute('role', 'img');
      svg.setAttribute('aria-label', 'Pairing QR code');
      svg.classList.add('pair-qr-svg');

      const bg = document.createElementNS(ns, 'rect');
      bg.setAttribute('width', String(size));
      bg.setAttribute('height', String(size));
      bg.setAttribute('fill', '#DCF4A2');
      svg.appendChild(bg);

      const pathParts = [];
      for (let r = 0; r < count; r += 1) {
        for (let c = 0; c < count; c += 1) {
          if (qr.isDark(r, c)) {
            pathParts.push(`M${c + margin},${r + margin}h1v1h-1z`);
          }
        }
      }
      const path = document.createElementNS(ns, 'path');
      path.setAttribute('d', pathParts.join(''));
      path.setAttribute('fill', '#0055A4');
      svg.appendChild(path);
      container.appendChild(svg);
    });
  }

  function clearTimers() {
    if (expireTimer) { clearTimeout(expireTimer); expireTimer = 0; }
    if (tickTimer) { clearInterval(tickTimer); tickTimer = 0; }
  }

  function cleanupChannel() {
    clearTimers();
    if (activeChannel && window.supabaseClient) {
      try { window.supabaseClient.removeChannel(activeChannel); } catch (e) {}
    }
    activeChannel = null;
    activeKey = null;
    activeCode = '';
    activePin = '';
    mode = 'idle';
  }

  function parsePairHash() {
    const hash = window.location.hash || '';
    const m = hash.match(/#pair=([a-f0-9]{24,64})\.(\d{6})\.([A-Za-z0-9\-_]{40,48})/);
    if (!m) return null;
    return { code: m[1], pin: m[2], keyB64: m[3] };
  }

  function clearPairHash() {
    try {
      if (history.replaceState) {
        history.replaceState(null, '', window.location.pathname + window.location.search);
      }
    } catch (e) {}
  }

  // ── Host UI (Desktop / PC / Tablet showing QR) ──
  function ensurePairModal() {
    let modal = document.getElementById('pairModal');
    if (modal) return modal;
    modal = document.createElement('div');
    modal.id = 'pairModal';
    modal.className = 'mx-overlay';
    modal.setAttribute('role', 'dialog');
    modal.setAttribute('aria-modal', 'true');
    modal.setAttribute('aria-labelledby', 'pairModalTitle');

    modal.innerHTML =
      '<div class="mx-card pair-card">' +
        '<div class="mx-head"><span id="pairModalTitle">PAIR PHONE</span>' +
          '<button type="button" class="mx-x" id="btnClosePairModal" aria-label="Close" title="Close"><svg viewBox="0 0 24 24" aria-hidden="true"><path d="M19 6.41L17.59 5 12 10.59 6.41 5 5 6.41 10.59 12 5 17.59 6.41 19 12 13.41 17.59 19 19 17.59 13.41 12z"/></svg></button>' +
        '</div>' +
        '<p class="mx-sub" id="pairModalSub">Scan with your phone to sign in or control this screen.</p>' +
        '<div class="pair-qr-box" id="pairQrBox"></div>' +
        '<div class="pair-pin-row">' +
          '<span class="pair-pin-lbl">CODE</span>' +
          '<strong class="pair-pin" id="pairPinVal">------</strong>' +
          '<span class="pair-timer" id="pairTimerVal">02:00</span>' +
        '</div>' +
        '<div class="pair-status" id="pairStatus">WAITING FOR PHONE…</div>' +
        '<div class="mx-grid2">' +
          '<button type="button" class="auth-btn auth-btn-outline" id="btnPairCopy">COPY LINK</button>' +
          '<button type="button" class="auth-btn auth-btn-outline" id="btnPairRefresh">NEW QR</button>' +
        '</div>' +
        '<button type="button" class="mx-link" id="btnPairCancel">CLOSE</button>' +
      '</div>';

    document.body.appendChild(modal);
    modal.querySelector('#btnClosePairModal').addEventListener('click', closePairModal);
    modal.querySelector('#btnPairCancel').addEventListener('click', closePairModal);
    modal.querySelector('#btnPairRefresh').addEventListener('click', () => startHostPairing());
    modal.querySelector('#btnPairCopy').addEventListener('click', async () => {
      const link = modal.dataset.pairUrl || '';
      if (!link) return;
      try {
        await navigator.clipboard.writeText(link);
        safeToast('Pair link copied', 2200);
      } catch (e) {
        safeToast('Copy failed', 2200);
      }
    });
    modal.addEventListener('click', (e) => {
      if (e.target === modal) closePairModal();
    });
    return modal;
  }

  function closePairModal() {
    const modal = document.getElementById('pairModal');
    if (modal) modal.classList.remove('active');
    if (mode === 'host' && !document.body.dataset.mrcRemoteActive) {
      cleanupChannel();
    }
  }

  function updateHostCountdown() {
    const el = document.getElementById('pairTimerVal');
    if (!el) return;
    const rem = Math.max(0, Math.ceil((expiresAt - Date.now()) / 1000));
    const mm = String(Math.floor(rem / 60)).padStart(2, '0');
    const ss = String(rem % 60).padStart(2, '0');
    el.textContent = `${mm}:${ss}`;
  }

  function getHostViewerState() {
    const viewer = document.getElementById('iframeViewer');
    const titleEl = document.getElementById('iframeTitle');
    const songEl = document.getElementById('mSong');
    const chEl = document.getElementById('crtCh');
    const viewing = Boolean(viewer && viewer.classList.contains('active'));
    const barHidden = Boolean(viewer && viewer.classList.contains('bar-hidden'));
    let title = 'MR. CAPSULES';
    if (viewing && titleEl && titleEl.textContent.trim()) {
      title = titleEl.textContent.trim();
    } else if (songEl && songEl.textContent.trim()) {
      const pos = chEl && chEl.textContent.trim() ? ` · ${chEl.textContent.trim()}` : '';
      title = `${songEl.textContent.trim()}${pos}`.toUpperCase();
    }
    return { title, viewing, barHidden };
  }

  function broadcastHostState() {
    if (!activeChannel || mode !== 'host') return;
    try {
      const state = getHostViewerState();
      activeChannel.send({
        type: 'broadcast',
        event: 'state',
        payload: state
      }).catch(() => {});
      if (state.viewing && lastControls) {
        activeChannel.send({
          type: 'broadcast',
          event: 'controls',
          payload: lastControls
        }).catch(() => {});
      }
    } catch (e) {}
  }

  function requestHostRescan() {
    const frame = document.getElementById('viewerFrame');
    if (frame && frame.contentWindow) {
      try { frame.contentWindow.postMessage({ __mrcRemote: 'scan' }, '*'); } catch (e) {}
    }
  }

  function execRemoteCommand(cmd) {
    if (!cmd || !cmd.action) return;
    const viewer = document.getElementById('iframeViewer');
    const viewing = Boolean(viewer && viewer.classList.contains('active'));
    const frame = document.getElementById('viewerFrame');

    switch (cmd.action) {
      case 'prev':
        if (viewing && window.MrcRemoteHost && typeof window.MrcRemoteHost.prevModule === 'function') {
          if (!window.MrcRemoteHost.prevModule()) safeToast('First module', 1500);
        } else {
          document.getElementById('btnPrev')?.click();
        }
        break;
      case 'next':
        if (viewing) {
          document.getElementById('btnIframeNext')?.click();
        } else {
          document.getElementById('btnNext')?.click();
        }
        break;
      case 'open_close':
        if (viewing) {
          document.getElementById('btnIframeBack')?.click();
        } else {
          document.getElementById('btnPlay')?.click();
        }
        break;
      case 'home':
        if (viewing) document.getElementById('btnIframeBack')?.click();
        break;
      case 'toggle_bar':
        if (viewing) {
          if (viewer.classList.contains('bar-hidden')) document.getElementById('btnIframeShowBar')?.click();
          else document.getElementById('btnIframeHideBar')?.click();
        }
        break;
      case 'fullscreen':
        if (viewing) document.getElementById('btnIframeFullscreen')?.click();
        else if (document.fullscreenElement) document.exitFullscreen().catch(() => {});
        else document.documentElement.requestFullscreen?.().catch(() => {});
        break;
      case 'scroll_up':
        if (viewing && frame && frame.contentWindow) {
          frame.contentWindow.postMessage({ __mrcRemote: 'scroll', delta: -420 }, '*');
        } else {
          window.scrollBy({ top: -320, behavior: 'smooth' });
        }
        break;
      case 'scroll_down':
        if (viewing && frame && frame.contentWindow) {
          frame.contentWindow.postMessage({ __mrcRemote: 'scroll', delta: 420 }, '*');
        } else {
          window.scrollBy({ top: 320, behavior: 'smooth' });
        }
        break;
      case 'sync':
        document.getElementById('btnManualSyncCatalog')?.click();
        break;
      case 'rescan':
        requestHostRescan();
        break;
      case 'zoom_in':
        if (viewing && frame && frame.contentWindow) {
          frame.contentWindow.postMessage({ __mrcRemote: 'zoom', delta: 0.15 }, '*');
        }
        break;
      case 'zoom_out':
        if (viewing && frame && frame.contentWindow) {
          frame.contentWindow.postMessage({ __mrcRemote: 'zoom', delta: -0.15 }, '*');
        }
        break;
      case 'zoom_reset':
        if (viewing && frame && frame.contentWindow) {
          frame.contentWindow.postMessage({ __mrcRemote: 'zoom', reset: true }, '*');
        }
        break;
      case 'cursor_move':
        if (viewing && frame && frame.contentWindow) {
          frame.contentWindow.postMessage({ __mrcRemote: 'cursor_move', dx: Number(cmd.dx) || 0, dy: Number(cmd.dy) || 0 }, '*');
        }
        break;
      case 'cursor_click':
        if (viewing && frame && frame.contentWindow) {
          frame.contentWindow.postMessage({ __mrcRemote: 'cursor_click' }, '*');
        }
        break;
      case 'cursor_rclick':
        if (viewing && frame && frame.contentWindow) {
          frame.contentWindow.postMessage({ __mrcRemote: 'cursor_rclick' }, '*');
        }
        break;
      case 'cursor_scroll':
        if (viewing && frame && frame.contentWindow) {
          frame.contentWindow.postMessage({ __mrcRemote: 'cursor_scroll', delta: Number(cmd.delta) || 0 }, '*');
        }
        break;
      case 'cursor_hide':
        if (viewing && frame && frame.contentWindow) {
          frame.contentWindow.postMessage({ __mrcRemote: 'cursor_hide' }, '*');
        }
        break;
      case 'ctrl_click':
        if (viewing && frame && frame.contentWindow && cmd.cid) {
          frame.contentWindow.postMessage({ __mrcRemote: 'click', cid: String(cmd.cid) }, '*');
        }
        break;
      case 'ctrl_input':
        if (viewing && frame && frame.contentWindow && cmd.cid) {
          frame.contentWindow.postMessage({
            __mrcRemote: 'input',
            cid: String(cmd.cid),
            value: String(cmd.value || ''),
            submit: Boolean(cmd.submit)
          }, '*');
        }
        break;
      default:
        break;
    }

    setTimeout(broadcastHostState, 120);
  }

  async function startHostPairing() {
    cleanupChannel();
    const settings = document.getElementById('settingsModal');
    if (settings) settings.classList.remove('active');

    const modal = ensurePairModal();
    const statusEl = modal.querySelector('#pairStatus');
    const pinEl = modal.querySelector('#pairPinVal');
    const qrBox = modal.querySelector('#pairQrBox');

    mode = 'host';
    activeCode = randomHex(16);
    activePin = randomPin();
    const generated = await createAesKey();
    activeKey = generated.key;
    expiresAt = Date.now() + PAIR_TTL_MS;

    const targetPath = IS_INDEX ? '/' : '/app';
    const pairUrl = `${window.location.origin}${targetPath}#pair=${activeCode}.${activePin}.${generated.b64}`;
    modal.dataset.pairUrl = pairUrl;
    pinEl.textContent = `${activePin.slice(0, 3)} ${activePin.slice(3)}`;
    statusEl.textContent = 'WAITING FOR PHONE…';
    statusEl.classList.remove('is-connected');
    renderQrSvg(qrBox, pairUrl);
    updateHostCountdown();
    modal.classList.add('active');

    clearTimers();
    tickTimer = setInterval(updateHostCountdown, 1000);
    expireTimer = setTimeout(() => {
      if (mode === 'host' && !document.body.dataset.mrcRemoteActive) {
        statusEl.textContent = 'EXPIRED · TAP NEW QR';
        cleanupChannel();
      }
    }, PAIR_TTL_MS);

    const client = await waitForSupabase(10000);
    if (!client) {
      statusEl.textContent = 'OFFLINE · RETRY';
      return;
    }

    const ch = client.channel(`mrc-pair-${activeCode}`, {
      config: { broadcast: { self: false } }
    });
    activeChannel = ch;

    const hostResume = () => {
      try {
        sessionStorage.setItem('mrc_remote_resume', JSON.stringify({ code: activeCode, pin: activePin }));
      } catch (e) {}
    };

    ch.on('broadcast', { event: 'auth' }, async (msg) => {
      if (Date.now() > expiresAt) return;
      try {
        const data = await decryptJson(activeKey, msg.payload);
        if (!data || data.pin !== activePin || !data.access_token || !data.refresh_token) return;
        statusEl.textContent = 'SIGNING IN…';
        const { error } = await client.auth.setSession({
          access_token: data.access_token,
          refresh_token: data.refresh_token
        });
        if (error) {
          statusEl.textContent = 'LOGIN FAILED';
          return;
        }
        clearTimers();
        document.body.dataset.mrcRemoteActive = '1';
        statusEl.textContent = 'SIGNED IN · REMOTE LIVE';
        statusEl.classList.add('is-connected');
        safeToast('Signed in from phone', 3000);
        if (IS_INDEX) {
          hostResume();
          setTimeout(() => { window.location.href = '/app'; }, 450);
        } else {
          setTimeout(() => {
            modal.classList.remove('active');
            broadcastHostState();
          }, 600);
        }
      } catch (e) {
        statusEl.textContent = 'INVALID PAIR PAYLOAD';
      }
    });

    ch.on('broadcast', { event: 'hello_remote' }, (msg) => {
      if (msg.payload && msg.payload.pin === activePin) {
        clearTimers();
        document.body.dataset.mrcRemoteActive = '1';
        statusEl.textContent = 'PHONE CONNECTED';
        statusEl.classList.add('is-connected');
        safeToast('Phone remote connected', 2500);
        setTimeout(() => {
          modal.classList.remove('active');
          broadcastHostState();
        }, 450);
      }
    });

    ch.on('broadcast', { event: 'cmd' }, (msg) => {
      execRemoteCommand(msg.payload);
    });

    ch.on('broadcast', { event: 'request_state' }, () => {
      broadcastHostState();
      requestHostRescan();
    });

    ch.on('broadcast', { event: 'disconnect' }, () => {
      delete document.body.dataset.mrcRemoteActive;
      safeToast('Phone remote disconnected', 2500);
      cleanupChannel();
    });

    ch.subscribe();
  }

  // ── Phone Approval Sheet + Remote Controller UI ──
  function ensureApproveModal(info) {
    let modal = document.getElementById('pairApproveModal');
    if (modal) modal.remove();
    modal = document.createElement('div');
    modal.id = 'pairApproveModal';
    modal.className = 'mx-overlay active';
    modal.setAttribute('role', 'dialog');
    modal.setAttribute('aria-modal', 'true');
    modal.innerHTML =
      '<div class="mx-card pair-card">' +
        '<div class="mx-head"><span>CONNECT DEVICE</span>' +
          '<button type="button" class="mx-x" id="btnApproveClose" aria-label="Close"><svg viewBox="0 0 24 24" aria-hidden="true"><path d="M19 6.41L17.59 5 12 10.59 6.41 5 5 6.41 10.59 12 5 17.59 6.41 19 12 13.41 17.59 19 19 17.59 13.41 12z"/></svg></button>' +
        '</div>' +
        '<p class="mx-sub">Match this code with the screen you scanned.</p>' +
        '<div class="pair-pin-big" id="pairApprovePin"></div>' +
        '<div class="pair-status" id="pairApproveStatus">READY TO CONNECT</div>' +
        '<div class="mx-stack">' +
          '<button type="button" class="auth-btn" id="btnApproveLoginRemote">SIGN IN &amp; CONTROL</button>' +
          '<button type="button" class="auth-btn auth-btn-outline" id="btnApproveRemoteOnly">CONTROL ONLY</button>' +
          '<button type="button" class="mx-link" id="btnApproveCancel">CANCEL</button>' +
        '</div>' +
      '</div>';
    modal.querySelector('#pairApprovePin').textContent = `${info.pin.slice(0, 3)} ${info.pin.slice(3)}`;
    document.body.appendChild(modal);
    return modal;
  }

  function makeEl(tag, cls, text) {
    const el = document.createElement(tag);
    if (cls) el.className = cls;
    if (text !== undefined) el.textContent = text;
    return el;
  }

  function sendCmd(payload) {
    if (!activeChannel) return;
    if (navigator.vibrate) try { navigator.vibrate(14); } catch (e) {}
    activeChannel.send({ type: 'broadcast', event: 'cmd', payload }).catch(() => {});
  }

  function parseRgb(col) {
    if (!col || typeof col !== 'string') return null;
    const s = col.trim();
    let m = s.match(/^rgb\((\d{1,3}),\s*(\d{1,3}),\s*(\d{1,3})\)$/i);
    if (m) return [Math.min(255, +m[1]), Math.min(255, +m[2]), Math.min(255, +m[3])];
    m = s.match(/^#([0-9a-f]{3}|[0-9a-f]{6})$/i);
    if (m) {
      const h = m[1].length === 3 ? m[1].split('').map((x) => x + x).join('') : m[1];
      return [parseInt(h.slice(0, 2), 16), parseInt(h.slice(2, 4), 16), parseInt(h.slice(4, 6), 16)];
    }
    return null;
  }

  function luminance(rgb) {
    const ch = rgb.map((v) => {
      const c = v / 255;
      return c <= 0.03928 ? c / 12.92 : Math.pow((c + 0.055) / 1.055, 2.4);
    });
    return 0.2126 * ch[0] + 0.7152 * ch[1] + 0.0722 * ch[2];
  }

  function mixRgb(a, b, t) {
    return [
      Math.round(a[0] + (b[0] - a[0]) * t),
      Math.round(a[1] + (b[1] - a[1]) * t),
      Math.round(a[2] + (b[2] - a[2]) * t)
    ];
  }

  function rgbCss(rgb) {
    return `rgb(${rgb[0]}, ${rgb[1]}, ${rgb[2]})`;
  }

  function applyRemoteTheme(theme, viewing) {
    const ov = document.getElementById('remoteController');
    if (!ov) return;
    const vars = ['--rm-bg', '--rm-surface', '--rm-fg', '--rm-accent', '--rm-on-accent'];
    if (!viewing || !theme) {
      vars.forEach((v) => ov.style.removeProperty(v));
      return;
    }
    const bg = parseRgb(theme.bg);
    if (!bg) {
      vars.forEach((v) => ov.style.removeProperty(v));
      return;
    }
    const bgLum = luminance(bg);
    const isDark = bgLum < 0.42;
    const fgRaw = parseRgb(theme.fg);
    const fg = fgRaw && Math.abs(luminance(fgRaw) - bgLum) > 0.28
      ? fgRaw
      : (isDark ? [242, 245, 249] : [18, 24, 34]);
    const surface = isDark ? mixRgb(bg, [255, 255, 255], 0.08) : mixRgb(bg, [0, 0, 0], 0.06);
    const accRaw = parseRgb(theme.accent);
    const accent = accRaw && Math.abs(luminance(accRaw) - bgLum) > 0.14 ? accRaw : fg;
    const onAccent = luminance(accent) > 0.48 ? [15, 23, 32] : [255, 255, 255];

    ov.style.setProperty('--rm-bg', rgbCss(bg));
    ov.style.setProperty('--rm-surface', rgbCss(surface));
    ov.style.setProperty('--rm-fg', rgbCss(fg));
    ov.style.setProperty('--rm-accent', rgbCss(accent));
    ov.style.setProperty('--rm-on-accent', rgbCss(onAccent));
  }

  function renderAdaptiveControls(controls) {
    const host = document.getElementById('remoteAdaptiveArea');
    const browsePad = document.getElementById('remoteBrowsePad');
    const viewBar = document.getElementById('remoteViewBar');
    if (!host) return;

    const viewing = Boolean(remoteState.viewing);
    applyRemoteTheme(controls && controls.theme, viewing);
    if (browsePad) browsePad.hidden = viewing;
    if (viewBar) viewBar.hidden = !viewing;
    host.hidden = !viewing;
    host.replaceChildren();
    if (!viewing) return;

    const c = controls || {};
    const tabs = Array.isArray(c.tabs) ? c.tabs : [];
    const choices = Array.isArray(c.choices) ? c.choices : [];
    const actions = Array.isArray(c.actions) ? c.actions : [];
    const inputs = Array.isArray(c.inputs) ? c.inputs : [];
    const sliders = Array.isArray(c.sliders) ? c.sliders : [];
    const selects = Array.isArray(c.selects) ? c.selects : [];
    const toggles = Array.isArray(c.toggles) ? c.toggles : [];
    const generic = Array.isArray(c.generic) ? c.generic : [];
    const total = Number(c.total) || (tabs.length + choices.length + actions.length + inputs.length + sliders.length + selects.length + toggles.length + generic.length + (c.qPrev ? 1 : 0) + (c.qNext ? 1 : 0));
    const zoomPct = Number(c.zoom) || 100;
    const hasAny = total > 0;

    // 0. Zoom + Touchpad + Rescan utility strip
    const util = makeEl('div', 'remote-util-bar');
    const zOut = makeEl('button', 'remote-util-btn', 'ZOOM -');
    zOut.type = 'button';
    zOut.addEventListener('click', () => sendCmd({ action: 'zoom_out' }));
    const zVal = makeEl('button', 'remote-util-btn remote-util-val', zoomPct + '%');
    zVal.type = 'button';
    zVal.title = 'Reset zoom';
    zVal.addEventListener('click', () => sendCmd({ action: 'zoom_reset' }));
    const zIn = makeEl('button', 'remote-util-btn', 'ZOOM +');
    zIn.type = 'button';
    zIn.addEventListener('click', () => sendCmd({ action: 'zoom_in' }));
    const padBtn = makeEl('button', 'remote-util-btn remote-util-pad', 'TOUCHPAD');
    padBtn.type = 'button';
    padBtn.addEventListener('click', openTouchpadModal);
    util.appendChild(zOut);
    util.appendChild(zVal);
    util.appendChild(zIn);
    util.appendChild(padBtn);
    host.appendChild(util);

    const statusLine = makeEl('div', 'remote-scan-line');
    const foundTxt = makeEl('span', 'remote-section-lbl', total + ' CONTROLS FOUND');
    const rescanBtn = makeEl('button', 'remote-rescan-pill', 'RESCAN');
    rescanBtn.type = 'button';
    rescanBtn.addEventListener('click', () => {
      rescanBtn.textContent = 'SCANNING…';
      sendCmd({ action: 'rescan' });
      setTimeout(() => { rescanBtn.textContent = 'RESCAN'; }, 550);
    });
    statusLine.appendChild(foundTxt);
    statusLine.appendChild(rescanBtn);
    host.appendChild(statusLine);

    // 1. Shoulder Tabs (e.g. Lecture / Quiz / Flashcard)
    if (tabs.length) {
      const strip = makeEl('div', 'remote-tabs');
      tabs.forEach((t) => {
        const b = makeEl('button', 'remote-tab' + (t.active ? ' is-active' : ''), t.label);
        b.type = 'button';
        b.addEventListener('click', () => sendCmd({ action: 'ctrl_click', cid: t.id }));
        strip.appendChild(b);
      });
      host.appendChild(strip);
    }

    // 2. Adaptive Live Input Boxes (fill-in / isian / search / contenteditable)
    if (inputs.length) {
      host.appendChild(makeEl('div', 'remote-section-lbl', 'REMOTE KEYBOARD (' + inputs.length + ')'));
      inputs.forEach((inp) => {
        const row = makeEl('form', 'remote-input-row');
        const field = makeEl('input', 'auth-input remote-input');
        field.type = inp.kind === 'number' ? 'number' : (inp.kind === 'password' ? 'password' : (inp.kind === 'email' ? 'email' : 'text'));
        field.placeholder = (inp.label || 'TYPE ANSWER').toUpperCase();
        field.value = inp.value || '';
        field.setAttribute('data-mrc-input-id', inp.id);
        let liveTimer = 0;
        field.addEventListener('input', () => {
          if (liveTimer) clearTimeout(liveTimer);
          liveTimer = setTimeout(() => {
            sendCmd({ action: 'ctrl_input', cid: inp.id, value: field.value, submit: false });
          }, 120);
        });
        const sendBtn = makeEl('button', 'remote-send-btn', 'ENTER');
        sendBtn.type = 'submit';
        row.addEventListener('submit', (e) => {
          e.preventDefault();
          if (liveTimer) clearTimeout(liveTimer);
          sendCmd({ action: 'ctrl_input', cid: inp.id, value: field.value, submit: true });
        });
        row.appendChild(field);
        row.appendChild(sendBtn);
        host.appendChild(row);
      });
    }

    // 3. Arcade Choice Diamond (A / B / C / D / E)
    if (choices.length) {
      const label = makeEl('div', 'remote-section-lbl', 'CHOICES');
      host.appendChild(label);
      const grid = makeEl('div', 'remote-choices' + (choices.length === 5 ? ' is-5' : ''));
      choices.forEach((ch) => {
        const btn = makeEl('button', 'remote-choice' + (ch.active ? ' is-active' : ''));
        btn.type = 'button';
        const k = makeEl('strong', 'remote-choice-key', ch.key || '?');
        const sub = makeEl('span', 'remote-choice-txt', (ch.label || '').replace(/^[A-E][.)\s:]+/i, '').trim() || 'OPTION');
        btn.appendChild(k);
        btn.appendChild(sub);
        btn.addEventListener('click', () => sendCmd({ action: 'ctrl_click', cid: ch.id }));
        grid.appendChild(btn);
      });
      host.appendChild(grid);
    }

    // 4. Question Step Nav (inside module)
    if (c.qPrev || c.qNext) {
      const nav = makeEl('div', 'remote-qnav');
      const prevBtn = makeEl('button', 'remote-key remote-key-sm', c.qPrev ? ('< ' + c.qPrev.label.toUpperCase()) : '< PREV');
      prevBtn.type = 'button';
      prevBtn.disabled = !c.qPrev;
      if (c.qPrev) prevBtn.addEventListener('click', () => sendCmd({ action: 'ctrl_click', cid: c.qPrev.id }));
      const nextBtn = makeEl('button', 'remote-key remote-key-sm remote-key-primary', c.qNext ? (c.qNext.label.toUpperCase() + ' >') : 'NEXT >');
      nextBtn.type = 'button';
      nextBtn.disabled = !c.qNext;
      if (c.qNext) nextBtn.addEventListener('click', () => sendCmd({ action: 'ctrl_click', cid: c.qNext.id }));
      nav.appendChild(prevBtn);
      nav.appendChild(nextBtn);
      host.appendChild(nav);
    }

    // 5. Quiz / Module Action Buttons (Check, Reveal, Flip, Hint, Reset)
    if (actions.length) {
      const actGrid = makeEl('div', 'remote-actions');
      actions.forEach((a) => {
        const b = makeEl('button', 'remote-action' + (a.active ? ' is-active' : ''), a.label.toUpperCase());
        b.type = 'button';
        b.addEventListener('click', () => sendCmd({ action: 'ctrl_click', cid: a.id }));
        actGrid.appendChild(b);
      });
      host.appendChild(actGrid);
    }

    // 5b. Dropdowns (<select>)
    if (selects.length) {
      selects.forEach((sel) => {
        const wrap = makeEl('div', 'remote-field-wrap');
        wrap.appendChild(makeEl('div', 'remote-section-lbl', (sel.label || 'SELECT').toUpperCase()));
        const sEl = makeEl('select', 'auth-input remote-select');
        (sel.options || []).forEach((o) => {
          const opt = makeEl('option', '', o.l || o.v);
          opt.value = o.v;
          if (String(o.v) === String(sel.value)) opt.selected = true;
          sEl.appendChild(opt);
        });
        sEl.addEventListener('change', () => sendCmd({ action: 'ctrl_input', cid: sel.id, value: sEl.value, submit: false }));
        wrap.appendChild(sEl);
        host.appendChild(wrap);
      });
    }

    // 5c. Sliders (<input type="range">)
    if (sliders.length) {
      sliders.forEach((sl) => {
        const wrap = makeEl('div', 'remote-field-wrap');
        const valLbl = makeEl('div', 'remote-section-lbl', (sl.label || 'SLIDER').toUpperCase() + ' · ' + sl.value);
        const rEl = makeEl('input', 'remote-slider');
        rEl.type = 'range';
        rEl.min = sl.min;
        rEl.max = sl.max;
        rEl.step = sl.step;
        rEl.value = sl.value;
        let slTimer = 0;
        rEl.addEventListener('input', () => {
          valLbl.textContent = (sl.label || 'SLIDER').toUpperCase() + ' · ' + rEl.value;
          if (slTimer) clearTimeout(slTimer);
          slTimer = setTimeout(() => sendCmd({ action: 'ctrl_input', cid: sl.id, value: rEl.value, submit: false }), 60);
        });
        wrap.appendChild(valLbl);
        wrap.appendChild(rEl);
        host.appendChild(wrap);
      });
    }

    // 5d. Toggles / Checkboxes
    if (toggles.length) {
      const tGrid = makeEl('div', 'remote-actions');
      toggles.forEach((tg) => {
        const b = makeEl('button', 'remote-action' + (tg.active ? ' is-active' : ''), (tg.active ? 'ON · ' : 'OFF · ') + tg.label.toUpperCase());
        b.type = 'button';
        b.addEventListener('click', () => sendCmd({ action: 'ctrl_click', cid: tg.id }));
        tGrid.appendChild(b);
      });
      host.appendChild(tGrid);
    }

    // 6. Generic / custom clickable controls detected aggressively
    if (generic.length) {
      const label = makeEl('div', 'remote-section-lbl', 'MORE CONTROLS');
      host.appendChild(label);
      const genGrid = makeEl('div', 'remote-actions');
      generic.forEach((g) => {
        const b = makeEl('button', 'remote-action' + (g.active ? ' is-active' : ''), g.label.toUpperCase());
        b.type = 'button';
        b.addEventListener('click', () => sendCmd({ action: 'ctrl_click', cid: g.id }));
        genGrid.appendChild(b);
      });
      host.appendChild(genGrid);
    }

    if (!hasAny) {
      const empty = makeEl('div', 'remote-empty', 'NO BUTTONS DETECTED · USE TOUCHPAD OR SCROLL');
      host.appendChild(empty);
    }
  }

  // ── Full-screen Virtual Touchpad Modal ──
  function openTouchpadModal() {
    let modal = document.getElementById('remoteTouchpadModal');
    if (modal) modal.remove();

    modal = makeEl('div', 'remote-pad-overlay active');
    modal.id = 'remoteTouchpadModal';
    modal.setAttribute('role', 'dialog');
    modal.setAttribute('aria-modal', 'true');
    modal.setAttribute('aria-label', 'Touchpad');

    // Inherit live chameleon theme variables from #remoteController
    const rc = document.getElementById('remoteController');
    if (rc) {
      ['--rm-bg', '--rm-surface', '--rm-fg', '--rm-accent', '--rm-on-accent'].forEach((v) => {
        const val = rc.style.getPropertyValue(v);
        if (val) modal.style.setProperty(v, val);
      });
    }

    const head = makeEl('div', 'remote-head');
    head.appendChild(makeEl('span', 'remote-live', 'TOUCHPAD'));
    const closeBtn = makeEl('button', 'mx-row-btn', 'CLOSE');
    closeBtn.type = 'button';
    head.appendChild(closeBtn);
    modal.appendChild(head);

    const body = makeEl('div', 'remote-pad-body');
    const surface = makeEl('div', 'remote-pad-surface');
    surface.appendChild(makeEl('span', 'remote-pad-hint', 'DRAG TO MOVE · TAP TO CLICK'));
    const scrollStrip = makeEl('div', 'remote-pad-scroll');
    scrollStrip.appendChild(makeEl('span', 'remote-pad-scroll-lbl', 'SCROLL'));
    body.appendChild(surface);
    body.appendChild(scrollStrip);
    modal.appendChild(body);

    const foot = makeEl('div', 'remote-pad-foot');
    const leftBtn = makeEl('button', 'remote-key remote-key-sm remote-key-primary', 'LEFT CLICK');
    leftBtn.type = 'button';
    const rightBtn = makeEl('button', 'remote-key remote-key-sm', 'RIGHT CLICK');
    rightBtn.type = 'button';
    foot.appendChild(leftBtn);
    foot.appendChild(rightBtn);
    modal.appendChild(foot);

    document.body.appendChild(modal);

    // Smooth rAF-throttled drag tracking + tap-to-click detection
    let lastX = 0, lastY = 0, startX = 0, startY = 0, downTime = 0, moved = false;
    let pendingDx = 0, pendingDy = 0, rafId = 0;

    function flushMove() {
      rafId = 0;
      if (pendingDx !== 0 || pendingDy !== 0) {
        sendCmd({ action: 'cursor_move', dx: Math.round(pendingDx), dy: Math.round(pendingDy) });
        pendingDx = 0;
        pendingDy = 0;
      }
    }

    surface.addEventListener('pointerdown', (e) => {
      surface.setPointerCapture?.(e.pointerId);
      lastX = startX = e.clientX;
      lastY = startY = e.clientY;
      downTime = Date.now();
      moved = false;
    });
    surface.addEventListener('pointermove', (e) => {
      if (!downTime) return;
      const dx = e.clientX - lastX;
      const dy = e.clientY - lastY;
      lastX = e.clientX;
      lastY = e.clientY;
      if (Math.hypot(e.clientX - startX, e.clientY - startY) > 6) moved = true;
      // Slight pointer sensitivity boost (1.8x) for comfy one-thumb reach
      pendingDx += dx * 1.85;
      pendingDy += dy * 1.85;
      if (!rafId) rafId = requestAnimationFrame(flushMove);
    });
    const endPointer = () => {
      if (!downTime) return;
      const elapsed = Date.now() - downTime;
      downTime = 0;
      if (!moved && elapsed < 260) {
        sendCmd({ action: 'cursor_click' });
      }
    };
    surface.addEventListener('pointerup', endPointer);
    surface.addEventListener('pointercancel', () => { downTime = 0; });

    // Dedicated right-edge vertical scroll strip
    let sy = 0, scrollPending = 0, sRaf = 0;
    function flushScroll() {
      sRaf = 0;
      if (scrollPending !== 0) {
        sendCmd({ action: 'cursor_scroll', delta: Math.round(scrollPending) });
        scrollPending = 0;
      }
    }
    scrollStrip.addEventListener('pointerdown', (e) => {
      scrollStrip.setPointerCapture?.(e.pointerId);
      sy = e.clientY;
    });
    scrollStrip.addEventListener('pointermove', (e) => {
      if (!sy) return;
      const dy = sy - e.clientY;
      sy = e.clientY;
      scrollPending += dy * 3.0;
      if (!sRaf) sRaf = requestAnimationFrame(flushScroll);
    });
    scrollStrip.addEventListener('pointerup', () => { sy = 0; });
    scrollStrip.addEventListener('pointercancel', () => { sy = 0; });

    leftBtn.addEventListener('click', () => sendCmd({ action: 'cursor_click' }));
    rightBtn.addEventListener('click', () => sendCmd({ action: 'cursor_rclick' }));
    closeBtn.addEventListener('click', () => {
      sendCmd({ action: 'cursor_hide' });
      modal.remove();
    });
  }

  function openQuickKeyboardModal(fieldInfo) {
    let modal = document.getElementById('remoteKeyboardModal');
    if (modal) modal.remove();
    modal = makeEl('div', 'mx-overlay active');
    modal.id = 'remoteKeyboardModal';
    modal.setAttribute('role', 'dialog');
    modal.setAttribute('aria-modal', 'true');
    const card = makeEl('div', 'mx-card pair-card');
    const head = makeEl('div', 'mx-head');
    head.appendChild(makeEl('span', '', 'REMOTE KEYBOARD'));
    const x = makeEl('button', 'mx-x', '×');
    x.type = 'button';
    x.setAttribute('aria-label', 'Close');
    x.addEventListener('click', () => modal.remove());
    head.appendChild(x);
    card.appendChild(head);
    card.appendChild(makeEl('p', 'mx-sub', (fieldInfo.label || 'TYPE ON THIS DEVICE').toUpperCase()));
    const form = makeEl('form', 'remote-input-row');
    const inp = makeEl('input', 'auth-input remote-input');
    inp.type = fieldInfo.kind === 'number' ? 'number' : (fieldInfo.kind === 'password' ? 'password' : (fieldInfo.kind === 'email' ? 'email' : 'text'));
    inp.value = fieldInfo.value || '';
    inp.placeholder = (fieldInfo.label || 'TYPE HERE').toUpperCase();
    let t = 0;
    inp.addEventListener('input', () => {
      if (t) clearTimeout(t);
      t = setTimeout(() => sendCmd({ action: 'ctrl_input', cid: fieldInfo.id, value: inp.value, submit: false }), 120);
    });
    const sendBtn = makeEl('button', 'remote-send-btn', 'ENTER');
    sendBtn.type = 'submit';
    form.addEventListener('submit', (e) => {
      e.preventDefault();
      if (t) clearTimeout(t);
      sendCmd({ action: 'ctrl_input', cid: fieldInfo.id, value: inp.value, submit: true });
      modal.remove();
    });
    form.appendChild(inp);
    form.appendChild(sendBtn);
    card.appendChild(form);
    modal.appendChild(card);
    document.body.appendChild(modal);
    setTimeout(() => { try { inp.focus(); } catch (e) {} }, 60);
  }

  function openRemoteController() {
    let ov = document.getElementById('remoteController');
    if (ov) ov.remove();
    ov = document.createElement('div');
    ov.id = 'remoteController';
    ov.className = 'remote-overlay active';
    ov.setAttribute('role', 'dialog');
    ov.setAttribute('aria-modal', 'true');
    ov.setAttribute('aria-label', 'Phone Remote Controller');
    ov.innerHTML =
      '<div class="remote-head">' +
        '<span class="remote-live"><i></i>ADAPTIVE REMOTE</span>' +
        '<button type="button" class="mx-row-btn" id="btnRemoteDisconnect">DONE</button>' +
      '</div>' +
      '<div class="remote-screen">' +
        '<span class="remote-mode" id="remoteModeBadge">BROWSING</span>' +
        '<div class="remote-title" id="remoteTitleVal">MR. CAPSULES</div>' +
      '</div>' +
      '<div id="remoteAdaptiveArea" class="remote-adaptive" hidden></div>' +
      '<div id="remoteBrowsePad" class="remote-browse-pad">' +
        '<div class="remote-transport">' +
          '<button type="button" class="remote-key" data-cmd="prev" aria-label="Previous">' +
            '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.4" stroke-linecap="round" stroke-linejoin="round"><path d="m15 18-6-6 6-6"/></svg>' +
            '<span>PREV</span>' +
          '</button>' +
          '<button type="button" class="remote-key remote-key-primary" data-cmd="open_close" id="btnRemoteMain">' +
            '<svg viewBox="0 0 24 24" fill="currentColor"><path d="M8 5v14l11-7z"/></svg>' +
            '<span id="btnRemoteMainLbl">OPEN</span>' +
          '</button>' +
          '<button type="button" class="remote-key" data-cmd="next" aria-label="Next">' +
            '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.4" stroke-linecap="round" stroke-linejoin="round"><path d="m9 18 6-6-6-6"/></svg>' +
            '<span>NEXT</span>' +
          '</button>' +
        '</div>' +
        '<div class="remote-foot">' +
          '<button type="button" class="auth-btn auth-btn-outline" data-cmd="sync">SYNC</button>' +
          '<button type="button" class="auth-btn auth-btn-outline" data-cmd="fullscreen">FULLSCREEN</button>' +
        '</div>' +
      '</div>' +
      '<div id="remoteViewBar" class="remote-view-bar" hidden>' +
        '<div class="remote-mini-row">' +
          '<button type="button" class="remote-mini" data-cmd="scroll_up">SCROLL ▲</button>' +
          '<button type="button" class="remote-mini" data-cmd="scroll_down">SCROLL ▼</button>' +
          '<button type="button" class="remote-mini" data-cmd="toggle_bar">BAR</button>' +
          '<button type="button" class="remote-mini" data-cmd="fullscreen">FULL</button>' +
        '</div>' +
        '<div class="remote-mini-row">' +
          '<button type="button" class="remote-mini" data-cmd="prev">MOD ◄</button>' +
          '<button type="button" class="remote-mini" data-cmd="home">EXIT</button>' +
          '<button type="button" class="remote-mini" data-cmd="rescan">SCAN</button>' +
          '<button type="button" class="remote-mini" data-cmd="next">MOD ►</button>' +
        '</div>' +
      '</div>';

    document.body.appendChild(ov);

    ov.querySelectorAll('[data-cmd]').forEach((btn) => {
      btn.addEventListener('click', () => {
        sendCmd({ action: btn.getAttribute('data-cmd') });
      });
    });

    ov.querySelector('#btnRemoteDisconnect').addEventListener('click', () => {
      if (activeChannel) {
        activeChannel.send({ type: 'broadcast', event: 'disconnect', payload: {} }).catch(() => {});
      }
      ov.remove();
      cleanupChannel();
    });

    renderAdaptiveControls(lastControls);
    if (activeChannel) {
      activeChannel.send({ type: 'broadcast', event: 'request_state', payload: {} }).catch(() => {});
    }
  }

  function updateRemoteUi(state) {
    remoteState = Object.assign(remoteState, state || {});
    const modeBadge = document.getElementById('remoteModeBadge');
    const titleEl = document.getElementById('remoteTitleVal');
    const mainLbl = document.getElementById('btnRemoteMainLbl');
    if (modeBadge) modeBadge.textContent = remoteState.viewing ? 'IN MODULE · GAMEPAD' : 'BROWSING';
    if (titleEl) titleEl.textContent = String(remoteState.title || 'MR. CAPSULES').toUpperCase();
    if (mainLbl) mainLbl.textContent = remoteState.viewing ? 'CLOSE' : 'OPEN';
    renderAdaptiveControls(lastControls);
  }

  async function handleIncomingPair(info) {
    clearPairHash();
    mode = 'approving';
    const modal = ensureApproveModal(info);
    const statusEl = modal.querySelector('#pairApproveStatus');
    const btnLogin = modal.querySelector('#btnApproveLoginRemote');
    const btnRemote = modal.querySelector('#btnApproveRemoteOnly');
    const btnCancel = modal.querySelector('#btnApproveCancel');
    const btnClose = modal.querySelector('#btnApproveClose');

    const closeAll = () => {
      modal.remove();
      cleanupChannel();
    };
    btnCancel.addEventListener('click', closeAll);
    btnClose.addEventListener('click', closeAll);

    const client = await waitForSupabase(10000);
    if (!client) {
      statusEl.textContent = 'OFFLINE · RETRY';
      btnLogin.disabled = true;
      btnRemote.disabled = true;
      return;
    }

    const ch = client.channel(`mrc-pair-${info.code}`, {
      config: { broadcast: { self: false } }
    });
    activeChannel = ch;
    ch.on('broadcast', { event: 'state' }, (msg) => updateRemoteUi(msg.payload));
    ch.on('broadcast', { event: 'controls' }, (msg) => {
      lastControls = msg.payload || null;
      renderAdaptiveControls(lastControls);
    });
    ch.on('broadcast', { event: 'input_focus' }, (msg) => {
      const f = msg.payload;
      if (!f || !f.id) return;
      // If touchpad modal is open, close pointer first so phone keyboard is usable
      const existing = document.querySelector('[data-mrc-input-id="' + String(f.id).replace(/[^a-zA-Z0-9_-]/g, '') + '"]');
      if (existing) {
        try { existing.focus(); existing.scrollIntoView({ block: 'center', behavior: 'smooth' }); } catch (e) {}
      } else {
        openQuickKeyboardModal(f);
      }
    });
    let subResolve;
    const subscribed = new Promise((resolve) => { subResolve = resolve; });
    ch.subscribe((status) => {
      if (status === 'SUBSCRIBED') subResolve(true);
      else if (status === 'CHANNEL_ERROR' || status === 'TIMED_OUT') subResolve(false);
    });
    const waitSubscribed = () => Promise.race([
      subscribed,
      new Promise((resolve) => setTimeout(() => resolve(true), 4000))
    ]);

    btnLogin.addEventListener('click', async () => {
      btnLogin.disabled = true;
      btnRemote.disabled = true;
      statusEl.textContent = 'ENCRYPTING SESSION…';
      try {
        const { data: { session } } = await client.auth.getSession();
        if (!session || !session.access_token || !session.refresh_token) {
          statusEl.textContent = 'SIGN IN ON THIS PHONE FIRST';
          btnLogin.disabled = false;
          btnRemote.disabled = false;
          return;
        }
        await waitSubscribed();
        const key = await importAesKey(info.keyB64);
        const enc = await encryptJson(key, {
          pin: info.pin,
          access_token: session.access_token,
          refresh_token: session.refresh_token
        });
        await ch.send({ type: 'broadcast', event: 'auth', payload: enc });
        mode = 'remote';
        modal.remove();
        openRemoteController();
        setTimeout(() => {
          ch.send({ type: 'broadcast', event: 'request_state', payload: {} }).catch(() => {});
        }, 2200);
      } catch (e) {
        statusEl.textContent = 'PAIR FAILED · TRY AGAIN';
        btnLogin.disabled = false;
        btnRemote.disabled = false;
      }
    });

    btnRemote.addEventListener('click', async () => {
      btnLogin.disabled = true;
      btnRemote.disabled = true;
      statusEl.textContent = 'CONNECTING…';
      await waitSubscribed();
      await ch.send({ type: 'broadcast', event: 'hello_remote', payload: { pin: info.pin } });
      mode = 'remote';
      modal.remove();
      openRemoteController();
    });
  }

  // Keep connected phone remote updated whenever desktop changes module/bar/controls state
  window.addEventListener('mrc:viewer-state', (e) => {
    if (e.detail && !e.detail.viewing) lastControls = null;
    setTimeout(broadcastHostState, 60);
  });
  window.addEventListener('mrc:remote-controls', (e) => {
    lastControls = e.detail || null;
    if (activeChannel && mode === 'host') {
      try {
        activeChannel.send({
          type: 'broadcast',
          event: 'controls',
          payload: lastControls
        }).catch(() => {});
      } catch (err) {}
    }
  });
  window.addEventListener('mrc:remote-focus', (e) => {
    if (activeChannel && mode === 'host' && e.detail) {
      try {
        activeChannel.send({
          type: 'broadcast',
          event: 'input_focus',
          payload: e.detail
        }).catch(() => {});
      } catch (err) {}
    }
  });

  // Wire buttons on both index.html and app.html
  document.addEventListener('click', (e) => {
    const trigger = e.target.closest('#btnOpenPairModal, #btnQrLogin');
    if (trigger) {
      e.preventDefault();
      void startHostPairing();
    }
  });

  document.addEventListener('keydown', (e) => {
    if (e.key === 'Escape') {
      const m = document.getElementById('pairModal');
      if (m && m.classList.contains('active')) closePairModal();
    }
  });

  // Resume paired remote seamlessly after QR Scan-to-Login redirects from / to /app
  async function maybeResumeHostRemote() {
    if (IS_INDEX) return;
    let saved = null;
    try {
      const raw = sessionStorage.getItem('mrc_remote_resume');
      if (raw) {
        sessionStorage.removeItem('mrc_remote_resume');
        saved = JSON.parse(raw);
      }
    } catch (e) {}
    if (!saved || !saved.code || !saved.pin) return;
    const client = await waitForSupabase(10000);
    if (!client) return;
    mode = 'host';
    activeCode = saved.code;
    activePin = saved.pin;
    document.body.dataset.mrcRemoteActive = '1';
    const ch = client.channel(`mrc-pair-${activeCode}`, {
      config: { broadcast: { self: false } }
    });
    activeChannel = ch;
    ch.on('broadcast', { event: 'cmd' }, (msg) => execRemoteCommand(msg.payload));
    ch.on('broadcast', { event: 'request_state' }, () => broadcastHostState());
    ch.on('broadcast', { event: 'disconnect' }, () => {
      delete document.body.dataset.mrcRemoteActive;
      safeToast('Phone remote disconnected', 2500);
      cleanupChannel();
    });
    ch.subscribe((status) => {
      if (status === 'SUBSCRIBED') {
        safeToast('Phone remote ready', 2500);
        setTimeout(broadcastHostState, 200);
      }
    });
  }

  window.MrcPair = { start: startHostPairing };

  const incoming = parsePairHash();
  if (incoming) {
    void handleIncomingPair(incoming);
  } else {
    void maybeResumeHostRemote();
  }
})();
