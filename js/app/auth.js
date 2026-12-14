/* ══ AUTH & TRACKING LOGIC ══ */
try {
  if (window.supabase) {
    const supabaseUrl = 'https://hdhvrlkizorscvehttzd.supabase.co';
    const supabaseKey = 'eyJhbGciOiJIUzI1NiIsInR5cCI6IkpXVCJ9.eyJpc3MiOiJzdXBhYmFzZSIsInJlZiI6ImhkaHZybGtpem9yc2N2ZWh0dHpkIiwicm9sZSI6ImFub24iLCJpYXQiOjE3NzcyNjMwNzIsImV4cCI6MjA5MjgzOTA3Mn0.m6L3oEVAfyp2TjYmBCfDRo_30rdsWLEsGVZzRZIy3MU';
    const supabase = window.supabase.createClient(supabaseUrl, supabaseKey);
    window.supabaseClient = supabase; // Expose for admin-ui.js

    // Handle PKCE code exchange or token hash from Supabase email verification links
    const urlAuthParams = new URLSearchParams(window.location.search);
    const authCode = urlAuthParams.get('code');
    const tokenHash = urlAuthParams.get('token_hash');
    const authType = urlAuthParams.get('type') || 'signup';

    if (authCode) {
      supabase.auth.exchangeCodeForSession(authCode).then(({ data, error }) => {
        if (error) {
          console.error('PKCE exchange error:', error);
          alert('This email link is invalid or expired.');
        } else {
          window.history.replaceState({}, document.title, window.location.pathname);
          window.location.reload();
        }
      });
    } else if (tokenHash && authType) {
      supabase.auth.verifyOtp({ token_hash: tokenHash, type: authType }).then(({ error }) => {
        if (error) {
          alert('This email link is invalid or expired.');
        } else {
          window.history.replaceState({}, document.title, window.location.pathname);
          window.location.reload();
        }
      });
    }

    const authOverlay = document.getElementById('authOverlay');
    const authForm = document.getElementById('authForm');
    const authEmail = document.getElementById('authEmail');
    const authPassword = document.getElementById('authPassword');
    const btnSignIn = document.getElementById('btnSignIn');
    const btnSignUp = document.getElementById('btnSignUp');
    const btnForgotPwd = document.getElementById('btnForgotPwd');
    const authMsg = document.getElementById('authMsg');

    function getCookie(name) {
      let match = document.cookie.match(new RegExp('(^| )' + name + '=([^;]+)'));
      if (match) return match[2];
      return null;
    }

    function setCookie(name, value, days) {
      let d = new Date();
      d.setTime(d.getTime() + 24*60*60*1000*days);
      document.cookie = name + "=" + value + ";path=/;expires=" + d.toGMTString();
    }

    // ── Device Recognition (v3 — Serverless & Safari ITP Resistant) ─────────
    // 1. Primary: Server-set HttpOnly mr_device_id (immune to Safari 7-day wipe)
    // 2. Secondary: Client storage mirror for instant synchronous access
    // 3. Telemetry: FingerprintJS visitorId preserved as secondary signal
    // 4. Server sync: Captures salted ip_hash (UU PDP safe) + Vercel city/country

    let fpDeviceId = localStorage.getItem('capsules_device_id') || 
                     sessionStorage.getItem('capsules_device_id') || 
                     getCookie('mr_device_id') ||
                     getCookie('capsules_device_id');

    // Track whether stored ID is a real fingerprint or a random fallback
    const hadStoredFingerprint = fpDeviceId && !fpDeviceId.startsWith('dev_');

    if (!fpDeviceId) {
      fpDeviceId = 'dev_' + Math.random().toString(36).substr(2, 9);
    }

    function syncToStorages(id) {
      try { localStorage.setItem('capsules_device_id', id); } catch(e) {}
      try { sessionStorage.setItem('capsules_device_id', id); } catch(e) {}
      setCookie('capsules_device_id', id, 365);
    }
    if (hadStoredFingerprint) {
      syncToStorages(fpDeviceId);
    }

    function getDeviceId() { return fpDeviceId; }

    // Parse User-Agent into a human-readable device name
    function getDeviceName() {
      var ua = navigator.userAgent || '';
      var browser = 'Unknown Browser';
      var os = 'Unknown OS';
      // Detect browser
      if (/CriOS/i.test(ua)) browser = 'Chrome iOS';
      else if (/FxiOS/i.test(ua)) browser = 'Firefox iOS';
      else if (/EdgiOS/i.test(ua)) browser = 'Edge iOS';
      else if (/OPiOS/i.test(ua)) browser = 'Opera iOS';
      else if (/Edg\//i.test(ua)) { var m = ua.match(/Edg\/(\d+)/); browser = 'Edge' + (m ? ' ' + m[1] : ''); }
      else if (/OPR\//i.test(ua)) { var m = ua.match(/OPR\/(\d+)/); browser = 'Opera' + (m ? ' ' + m[1] : ''); }
      else if (/Chrome\//.test(ua) && !/Chromium/.test(ua)) { var m = ua.match(/Chrome\/(\d+)/); browser = 'Chrome' + (m ? ' ' + m[1] : ''); }
      else if (/Safari\//.test(ua) && !/Chrome/.test(ua)) { var m = ua.match(/Version\/(\d+)/); browser = 'Safari' + (m ? ' ' + m[1] : ''); }
      else if (/Firefox\//.test(ua)) { var m = ua.match(/Firefox\/(\d+)/); browser = 'Firefox' + (m ? ' ' + m[1] : ''); }
      // Detect OS (with iPad Safari desktop-mode detection via touchpoints)
      if (/iPad/.test(ua) || (/Macintosh/.test(ua) && navigator.maxTouchPoints > 1)) os = 'iPad';
      else if (/iPhone/.test(ua)) os = 'iPhone';
      else if (/Android/.test(ua)) os = 'Android';
      else if (/Mac OS X/.test(ua)) os = 'macOS';
      else if (/Windows/.test(ua)) os = 'Windows';
      else if (/Linux/.test(ua)) os = 'Linux';
      else if (/CrOS/.test(ua)) os = 'ChromeOS';
      return browser + ' / ' + os;
    }

    function showDeviceBanError() {
      const waUrl = 'https://wa.me/6281372406462?text=' + encodeURIComponent('Hi alchemist4real, my Mr. Capsules account is blocked. Could you unblock it?');
      document.body.innerHTML = `
        <div style="display:flex; height:100vh; width:100vw; background:var(--page-finish), var(--c1); color:var(--c3); justify-content:center; align-items:center; flex-direction:column; text-align:center; position:fixed; z-index:99999999; top:0; left:0; padding:24px;">
          <div style="max-width:480px; width:100%; background:linear-gradient(var(--sheen-hi), transparent 65%, var(--sheen-lo)), var(--c2); border:1.5px solid var(--danger); border-radius:12px; padding:36px 24px; box-shadow:0 10px 30px rgba(0,0,0,0.5);">
            <div class="mx-badge" style="margin:0 auto 14px;"><svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><circle cx="12" cy="12" r="9"/><path d="m5.7 5.7 12.6 12.6"/></svg></div>
            <h1 style="font-size:2rem; margin-bottom:12px; letter-spacing:1px; font-family:var(--font-sans); color:var(--danger);">ACCESS BLOCKED</h1>
            <p style="color:var(--text-muted); font-size:1rem; line-height:1.5; margin-bottom:24px;">The admin blocked this device or account.</p>
            <div style="display:flex; flex-direction:column; gap:10px;">
              <a href="${waUrl}" target="_blank" rel="noopener" style="display:flex; align-items:center; justify-content:center; gap:8px; background:var(--wa-bg, #25D366); color:var(--wa-ink, #ffffff); padding:12px 20px; text-decoration:none; border-radius:var(--radius-pill); font-weight:bold; font-size:13.5px; box-shadow:0 4px 14px var(--wa-glow, rgba(37,211,102,0.35));">
                <svg width="18" height="18" viewBox="0 0 24 24" fill="currentColor"><path d="M.057 24l1.687-6.163c-1.041-1.804-1.588-3.849-1.587-5.946.003-6.556 5.338-11.891 11.893-11.891 3.181.001 6.167 1.24 8.413 3.488 2.245 2.248 3.481 5.236 3.48 8.414-.003 6.557-5.338 11.892-11.893 11.892-1.99-.001-3.951-.5-5.688-1.448l-6.305 1.654zm6.597-3.807c1.676.995 3.276 1.591 5.392 1.592 5.448 0 9.886-4.434 9.889-9.885.002-5.462-4.415-9.89-9.881-9.892-5.452 0-9.887 4.434-9.889 9.884-.001 2.225.651 3.891 1.746 5.634l-.999 3.648 3.742-.981zm11.387-5.464c-.074-.124-.272-.198-.57-.347-.297-.149-1.758-.868-2.031-.967-.272-.099-.47-.149-.669.149-.198.297-.768.967-.941 1.165-.173.198-.347.223-.644.074-.297-.149-1.255-.462-2.39-1.475-.883-.788-1.48-1.761-1.653-2.059-.173-.297-.018-.458.13-.606.134-.133.297-.347.446-.521.151-.172.2-.296.3-.495.099-.198.05-.372-.025-.521-.075-.148-.669-1.611-.916-2.206-.242-.579-.487-.501-.669-.51l-.57-.01c-.198 0-.52.074-.792.372s-1.04 1.016-1.04 2.479 1.065 2.876 1.213 3.074c.149.198 2.095 3.2 5.076 4.487.709.306 1.263.489 1.694.626.712.226 1.36.194 1.872.118.571-.085 1.758-.719 2.006-1.413.248-.695.248-1.29.173-1.414z"/></svg>
                <span>ASK TO UNBLOCK</span>
              </a>
              <a href="/?logout=true" style="font-size:12px; color:var(--text-muted); text-decoration:underline; margin-top:6px;">SIGN OUT</a>
            </div>
          </div>
        </div>
      `;
    }

    // Promise that resolves when device ID is finalized
    let _resolveDeviceReady;
    const deviceIdReady = new Promise(resolve => { _resolveDeviceReady = resolve; });

    // FingerprintJS: secondary telemetry & fallback seed
    const FP_TIMEOUT = 3000;
    let fpTimedOut = false;
    const fpTimer = setTimeout(() => {
      fpTimedOut = true;
      if (!hadStoredFingerprint) syncToStorages(fpDeviceId);
      _resolveDeviceReady();
    }, FP_TIMEOUT);

    import('/fp.js').then(FingerprintJS => FingerprintJS.load()).then(fp => fp.get()).then(result => {
      clearTimeout(fpTimer);
      window._cachedFpVisitorId = result.visitorId;
      if (!hadStoredFingerprint && fpDeviceId.startsWith('dev_')) {
        fpDeviceId = result.visitorId;
        syncToStorages(fpDeviceId);
      }
      if (!fpTimedOut) _resolveDeviceReady();
      if (window.bannedDevicesList && (window.bannedDevicesList.includes(fpDeviceId) || window.bannedDevicesList.includes(result.visitorId))) {
        showDeviceBanError();
      }
    }).catch(err => {
      clearTimeout(fpTimer);
      console.warn("FingerprintJS couldn't load. Using serverless fallback device ID.", err);
      if (!hadStoredFingerprint) syncToStorages(fpDeviceId);
      if (!fpTimedOut) _resolveDeviceReady();
    });

    async function syncDeviceId(session) {
      if (!session || !session.user) return;
      await deviceIdReady;
      const currentDev = getDeviceId();
      const devName = getDeviceName();
      const ua = (navigator.userAgent || '').substring(0, 512);

      let browser = 'Unknown Browser';
      let os = 'Unknown OS';
      if (/CriOS/i.test(ua)) browser = 'Chrome iOS';
      else if (/FxiOS/i.test(ua)) browser = 'Firefox iOS';
      else if (/EdgiOS/i.test(ua)) browser = 'Edge iOS';
      else if (/OPiOS/i.test(ua)) browser = 'Opera iOS';
      else if (/Edg\//i.test(ua)) browser = 'Edge';
      else if (/OPR\//i.test(ua)) browser = 'Opera';
      else if (/Chrome\//.test(ua) && !/Chromium/.test(ua)) browser = 'Chrome';
      else if (/Safari\//.test(ua) && !/Chrome/.test(ua)) browser = 'Safari';
      else if (/Firefox\//.test(ua)) browser = 'Firefox';

      if (/iPad/.test(ua) || (/Macintosh/.test(ua) && navigator.maxTouchPoints > 1)) os = 'iPad';
      else if (/iPhone/.test(ua)) os = 'iPhone';
      else if (/Android/.test(ua)) os = 'Android';
      else if (/Mac OS X/.test(ua)) os = 'macOS';
      else if (/Windows/.test(ua)) os = 'Windows';
      else if (/Linux/.test(ua)) os = 'Linux';
      else if (/CrOS/.test(ua)) os = 'ChromeOS';

      const isSafari = /Safari/i.test(ua) && !/Chrome|Chromium|Edg|OPR/i.test(ua);
      const devType = os === 'iPad' ? 'tablet' : (/iPhone|Android/i.test(os) ? 'mobile' : 'desktop');

      try {
        const token = session.access_token;
        const res = await fetch('/api/device', {
          method: 'POST',
          headers: {
            'Content-Type': 'application/json',
            'Authorization': token ? `Bearer ${token}` : ''
          },
          body: JSON.stringify({
            client_device_id: currentDev,
            fingerprint: window._cachedFpVisitorId || null,
            browser: browser,
            os: os,
            device_type: devType,
            is_safari: isSafari
          })
        });

        if (res.ok) {
          const data = await res.json();
          if (data.banned) {
            showDeviceBanError();
            return;
          }
          if (data.device_id && data.device_id !== currentDev) {
            fpDeviceId = data.device_id;
            syncToStorages(fpDeviceId);
          }
        }
      } catch (e) {
        console.warn('Serverless device sync error, falling back to client-side sync:', e);
        try {
          await supabase.from('user_devices').upsert([{
            user_id: session.user.id,
            device_id: currentDev,
            device_name: devName,
            user_agent: ua,
            last_seen: new Date().toISOString()
          }], { onConflict: 'user_id,device_id' }).select();
        } catch (err) {}
      }
    }

    let isSignupAllowed = true;
    let isGuestAllowed = true;
    let isMaintenance = false;

    // Maintenance closes the app for everyone except admins. The overlay goes up at once and
    // comes down only after /api/admin confirms the signed-in account is an admin.
    let adminCheck = null;
    function isAdminSession() {
      if (!adminCheck) {
        adminCheck = supabase.auth.getSession().then(async ({ data }) => {
          const token = data && data.session && data.session.access_token;
          if (!token) return false;
          const res = await fetch('/api/admin', {
            method: 'POST',
            headers: { 'Content-Type': 'application/json', 'Authorization': 'Bearer ' + token },
            body: JSON.stringify({ action: 'check' })
          });
          const body = await res.json().catch(() => ({}));
          return !!(res.ok && body.success);
        }).catch(() => false);
        // A failed check may be a network blip; let the next call try again.
        adminCheck.then(ok => { if (!ok) adminCheck = null; });
      }
      return adminCheck;
    }
    function setMaintenanceOverlay(on) {
      const mo = document.getElementById('maintenanceOverlay');
      if (!mo) return;
      if (!on) { mo.style.display = 'none'; return; }
      mo.style.display = 'flex';
      isAdminSession().then(ok => { if (ok && isMaintenance) mo.style.display = 'none'; });
    }

    const configReady = fetch('/api/config', { cache: 'no-store' })
      .then(r => r.json())
      .then(async config => {
        if (config.deviceId && (!fpDeviceId || fpDeviceId.startsWith('dev_'))) {
          fpDeviceId = config.deviceId;
          syncToStorages(fpDeviceId);
        }
        window.bannedDevicesList = config.bannedDevices || [];
        // Wait for device fingerprint to be finalized before checking ban
        await deviceIdReady;
        const dId = getDeviceId();
        if (window.bannedDevicesList.includes(dId) || (window._cachedFpVisitorId && window.bannedDevicesList.includes(window._cachedFpVisitorId))) {
          showDeviceBanError();
          return;
        }

        isMaintenance = config.maintenanceMode === true;
        if (isMaintenance) setMaintenanceOverlay(true);
        isSignupAllowed = config.allowSignup !== false && !isMaintenance;
        if (!isSignupAllowed && btnSignUp) {
          btnSignUp.textContent = 'SIGN UP';
          btnSignUp.style.opacity = '0.9';
          btnSignUp.style.borderColor = 'var(--text-main)';
          btnSignUp.title = 'Ask the admin for an account.';
        }
        isGuestAllowed = config.allowGuest !== false && !isMaintenance;
        const btnGuestEl = document.getElementById('btnGuest');
        if (!isGuestAllowed && btnGuestEl) {
          btnGuestEl.style.display = 'none';
        }
      }).catch(e => console.error('Failed to load config', e));
    const btnLogout = document.getElementById('btnLogout');
    
    let isTracking = false;
    let currentUsername = "user";
    const authUsername = document.getElementById('authUsername');
    const btnSaveUsername = document.getElementById('btnSaveUsername');
    const btnForceReload = document.getElementById('btnForceReload');

    // The on-page greeting is gone; this now only refreshes what depends on
    // the username (the owner's global reload key). The name is kept so the
    // existing callers stay as they are.
    function updateGreeting() {
      if (!btnForceReload) return;
      btnForceReload.style.display = currentUsername === 'alchemist4real' ? '' : 'none';
    }
    updateGreeting();

    // Errors from Supabase arrive as long sentences: show them short and upper case,
    // like every other line under the pills.
    function authErr(m) {
      const s = String(m || '');
      if (/invalid login credentials/i.test(s)) return 'WRONG EMAIL OR PASSWORD.';
      if (/not confirmed/i.test(s)) return 'CONFIRM YOUR EMAIL FIRST.';
      if (/already (been )?registered/i.test(s)) return 'THAT EMAIL ALREADY HAS AN ACCOUNT.';
      if (/rate limit|too many/i.test(s)) return 'TOO MANY TRIES, WAIT A MINUTE.';
      if (/at least 6/i.test(s)) return 'PASSWORD NEEDS 6+ CHARACTERS.';
      if (/different from the old/i.test(s)) return 'USE A NEW PASSWORD.';
      // The server refuses the account when an Access switch is off.
      if (/database error saving new user/i.test(s)) return 'SIGN UP IS CLOSED.';
      if (/failed to fetch|network/i.test(s)) return "YOU'RE OFFLINE.";
      return s.toUpperCase();
    }

    function showAuthMsg(msg, isError = false) {
      authMsg.textContent = msg;
      authMsg.style.display = 'block';
      authMsg.style.color = isError ? 'var(--danger)' : 'var(--c3)';
    }

    function fmtTime(sec) {
      sec = parseInt(sec, 10) || 0;
      const d = Math.floor(sec / 86400);
      const h = Math.floor((sec % 86400) / 3600).toString().padStart(2, '0');
      const m = Math.floor((sec % 3600) / 60).toString().padStart(2, '0');
      const s = (sec % 60).toString().padStart(2, '0');
      if (d > 0) return `${d}d ${h}:${m}:${s}`;
      return `${h}:${m}:${s}`;
    }

    // Personal uptime goes through /api/uptime?scope=user (service role on the server, JWT checked there).
    async function fetchUserUptime(accessToken) {
      const res = await fetch('/api/uptime?scope=user', {
        headers: { 'Authorization': 'Bearer ' + accessToken }
      });
      if (!res.ok) return null;
      const json = await res.json();
      return json && json.success ? (parseInt(json.total_uptime, 10) || 0) : null;
    }
    // keepalive lets the request finish while the page is being hidden or unloaded.
    function saveUserUptime(accessToken, totalUptime, keepalive = false) {
      return fetch('/api/uptime?scope=user', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json', 'Authorization': 'Bearer ' + accessToken },
        body: JSON.stringify({ total_uptime: Math.max(0, Math.floor(totalUptime || 0)) }),
        keepalive: keepalive
      }).catch(e => console.log('Local uptime save error', e));
    }

    let baseUptime = 0;
    let sessionUptime = 0;
    let localUptime = 0;

    // Strict Onboarding Logic
    window.checkOnboarding = async function(session) {
      if (!session || !session.user || !session.user.user_metadata) return;
      const meta = session.user.user_metadata;
      
      const st = document.getElementById('stage');
      const usernameModal = document.getElementById('usernameSetupModal');
      const divisionModal = document.getElementById('divisionSetupModal');
      const interactionModal = document.getElementById('interactionModeModal');
      
      // Defer if onboarding modal DOM nodes have not finished loading
      if (!usernameModal || !divisionModal || !interactionModal) {
        if (document.readyState === 'loading') {
          document.addEventListener('DOMContentLoaded', () => window.checkOnboarding(session), { once: true });
          return;
        }
      }
      
      // Close all onboarding modals first
      if (usernameModal) usernameModal.classList.remove('active');
      if (divisionModal) divisionModal.classList.remove('active');
      if (interactionModal) interactionModal.classList.remove('active');
      
      // Guest users skip all onboarding
      if (meta.is_guest) {
        if (st) { st.style.opacity = '1'; st.style.pointerEvents = 'auto'; }
        return;
      }
      
      if (!meta.username) {
        if (usernameModal) usernameModal.classList.add('active');
        if (st) { st.style.opacity = '0'; st.style.pointerEvents = 'none'; }
        return;
      }
      
      if (!meta.division_selected) {
        // Check if this is a legacy user who already has a division in DB
        try {
          const res = await fetch('/api/divisions', {
            method: 'POST',
            headers: { 'Content-Type': 'application/json', 'Authorization': `Bearer ${session.access_token}` },
            body: JSON.stringify({ action: 'get_my_division' })
          });
          const data = await res.json();
          if (res.ok && data.division) {
            // Legacy user already has a division — auto-sync metadata
            await supabase.auth.updateUser({ data: { division_selected: true } });
            // Continue to next check (tour) instead of showing division modal
          } else {
            if (divisionModal) divisionModal.classList.add('active');
            if (st) { st.style.opacity = '0'; st.style.pointerEvents = 'none'; }
            return;
          }
        } catch(e) {
          // On error, show division modal to be safe
          if (divisionModal) divisionModal.classList.add('active');
          if (st) { st.style.opacity = '0'; st.style.pointerEvents = 'none'; }
          return;
        }
      }
      
      if (!meta.tour_completed) {
        if (interactionModal) interactionModal.classList.add('active');
        if (st) { st.style.opacity = '0'; st.style.pointerEvents = 'none'; }
        return;
      }
      
      // All onboarding complete
      if (st) { st.style.opacity = '1'; st.style.pointerEvents = 'auto'; }
    };
    const checkOnboarding = window.checkOnboarding;

    // Check initial session
    supabase.auth.getSession().then(async ({ data: { session } }) => {
      if (session) {
        if(session.user && ((session.user.user_metadata && session.user.user_metadata.banned) || (session.user.app_metadata && session.user.app_metadata.banned))) {
          showDeviceBanError();
          await supabase.auth.signOut();
          return;
        }

        if(session.user) {
          fetchUserUptime(session.access_token).then((total) => {
            if (total) {
              baseUptime = total;
              localUptime = baseUptime + sessionUptime;
              const vl = document.getElementById('valLocal');
              if(vl) vl.textContent = fmtTime(localUptime);
            }
          }).catch(e => console.log('User uptime read error', e));
          
          if(session.user.user_metadata) {
            if (session.user.user_metadata.uptime !== undefined) {
              // Legacy migration
              baseUptime = Math.max(baseUptime, parseInt(session.user.user_metadata.uptime, 10) || 0);
            }
            if (session.user.user_metadata.username) {
              currentUsername = session.user.user_metadata.username;
              authUsername.value = currentUsername;
              updateGreeting();
            }
            if (session.user.user_metadata.low_perf_mode !== undefined) {
              const pref = session.user.user_metadata.low_perf_mode ? 'on' : 'off';
              try { localStorage.setItem('mr_low_perf', pref); } catch(e) {}
              if (isLowPerfMode !== session.user.user_metadata.low_perf_mode) {
                applyPerfMode(pref, false);
              }
            }
            if (session.user.user_metadata.persona !== undefined) {
              const p = session.user.user_metadata.persona;
              try { localStorage.setItem('mr_persona', p); } catch(e) {}
              if (currentPersona !== p) {
                applyPersona(p, false, false);
              }
            }
          }
        }
        syncDeviceId(session);
        setupGuestRestrictions(session);
        authOverlay.classList.add('hidden');
        // the page loader waits for this before it fades out (js/app/loader.js)
        window.__mxSession = true;
        window.dispatchEvent(new Event('mx:session'));
        await checkOnboarding(session);
        startTracking();
      } else {
        // Redirect unauthenticated visitors to dedicated landing page auth portal
        window.location.href = '/?auth=required';
      }
    });
    
    // Always start tracking, even for anonymous lock-screen visitors
    // startTracking() moved to SIGNED_IN state

    supabase.auth.onAuthStateChange(async (event, session) => {
      if (event === 'SIGNED_IN') {
        if(session && session.user && ((session.user.user_metadata && session.user.user_metadata.banned) || (session.user.app_metadata && session.user.app_metadata.banned))) {
          showDeviceBanError();
          await supabase.auth.signOut();
          return;
        }
        if(session && session.user) {
          try {
             supabase.from('activity_logs').upsert({
                log_id: 'online_' + session.user.email + '_' + Date.now(),
                type: 'online',
                time: new Date().toISOString(),
                user_name: session.user.user_metadata?.username || session.user.email,
                email: session.user.email,
                dev_str: navigator.userAgent
             }, { onConflict: 'log_id' }).then(() => {});
          } catch(e) {}

          fetchUserUptime(session.access_token).then((total) => {
            if (total) {
              baseUptime = total;
              localUptime = baseUptime + sessionUptime;
              const vl = document.getElementById('valLocal');
              if(vl) vl.textContent = fmtTime(localUptime);
            }
          }).catch(e => console.log('User uptime read error', e));
          if(session.user.user_metadata) {
            if (session.user.user_metadata.uptime !== undefined) {
              baseUptime = Math.max(baseUptime, parseInt(session.user.user_metadata.uptime, 10) || 0);
            }
            if (session.user.user_metadata.username) {
              currentUsername = session.user.user_metadata.username;
              authUsername.value = currentUsername;
              updateGreeting();
            }
            if (session.user.user_metadata.low_perf_mode !== undefined) {
              const pref = session.user.user_metadata.low_perf_mode ? 'on' : 'off';
              try { localStorage.setItem('mr_low_perf', pref); } catch(e) {}
              if (isLowPerfMode !== session.user.user_metadata.low_perf_mode) {
                applyPerfMode(pref, false);
              }
            }
            if (session.user.user_metadata.persona !== undefined) {
              const p = session.user.user_metadata.persona;
              try { localStorage.setItem('mr_persona', p); } catch(e) {}
              if (currentPersona !== p) {
                applyPersona(p, false, false);
              }
            }
          }
          syncDeviceId(session);
          setupGuestRestrictions(session);
          startTracking();
        }
        authOverlay.classList.add('hidden');
        if (!window.__mxSession) { window.__mxSession = true; window.dispatchEvent(new Event('mx:session')); }
        await checkOnboarding(session);
      } else if (event === 'SIGNED_OUT') {
        try {
          const rm = [];
          for (let i = 0; i < localStorage.length; i++) {
            const k = localStorage.key(i);
            if (k && k.startsWith('mrc_modstore:')) rm.push(k);
          }
          rm.forEach(k => localStorage.removeItem(k));
        } catch (e) {}
        window.location.href = '/?logout=true';
      } else if (event === 'PASSWORD_RECOVERY') {
        const modal = document.getElementById('resetPasswordModal');
        if (modal) modal.classList.add('active');
        
        document.getElementById('btnSubmitNewPassword').onclick = async () => {
          const newPassword = document.getElementById('newPasswordInput').value;
          const msgEl = document.getElementById('resetPasswordMsg');
          if (newPassword && newPassword.trim() !== '') {
            msgEl.style.color = 'var(--text-main)';
            msgEl.textContent = 'SAVING…';
            const { error } = await supabase.auth.updateUser({ password: newPassword });
            if (error) {
              msgEl.style.color = 'var(--danger)';
              msgEl.textContent = authErr(error.message);
            } else {
              msgEl.style.color = 'var(--accent)';
              msgEl.textContent = 'PASSWORD SAVED.';
              setTimeout(() => {
                modal.classList.remove('active');
                window.location.reload();
              }, 1500);
            }
          } else {
            msgEl.style.color = 'var(--danger)';
            msgEl.textContent = 'ENTER A PASSWORD.';
          }
        };
        
        document.getElementById('btnCancelNewPassword').onclick = () => {
          if (modal) modal.classList.remove('active');
        };
      }
    });

    // Deferred: register onboarding handlers after DOM is fully parsed
    // (modal HTML is defined after this script block, so elements don't exist yet)
    document.addEventListener('DOMContentLoaded', () => {
      const setupUsernameInput = document.getElementById('setupUsernameInput');
      const btnSubmitSetupUsername = document.getElementById('btnSubmitSetupUsername');
      const setupUsernameMsg = document.getElementById('setupUsernameMsg');

      if (btnSubmitSetupUsername && setupUsernameInput) {
        btnSubmitSetupUsername.addEventListener('click', async () => {
          const val = setupUsernameInput.value.trim().toLowerCase();
          if (val.length < 3 || !/^[a-z0-9_]+$/.test(val)) {
            setupUsernameMsg.style.color = 'var(--danger)';
            setupUsernameMsg.textContent = 'USE 3+ LETTERS, DIGITS OR _.';
            return;
          }
          btnSubmitSetupUsername.textContent = 'SAVING…';
          const { error } = await supabase.auth.updateUser({
            data: { username: val }
          });
          if (!error) {
            currentUsername = val;
            authUsername.value = currentUsername;
            updateGreeting();
            document.getElementById('usernameSetupModal').classList.remove('active');
            // Force session refresh to get updated metadata
            const { data } = await supabase.auth.refreshSession();
            if(data.session) await checkOnboarding(data.session);
          } else {
            btnSubmitSetupUsername.textContent = 'CONTINUE';
            setupUsernameMsg.style.color = 'var(--danger)';
            setupUsernameMsg.textContent = authErr(error.message);
          }
        });
      }

      const btnSubmitSetupDivision = document.getElementById('btnSubmitSetupDivision');
      const setupDivisionSelect = document.getElementById('setupDivisionSelect');
      const setupWhatsappInput = document.getElementById('setupWhatsappInput');
      const setupDivisionMsg = document.getElementById('setupDivisionMsg');

      if (btnSubmitSetupDivision) {
        btnSubmitSetupDivision.addEventListener('click', async () => {
          const division_id = setupDivisionSelect.value;
          const whatsapp = setupWhatsappInput.value.trim();
          if (!division_id) {
            setupDivisionMsg.style.color = 'var(--danger)';
            setupDivisionMsg.textContent = 'PICK A TEAM.';
            return;
          }
          btnSubmitSetupDivision.textContent = 'SAVING…';
          
          try {
            const { data: { session } } = await supabase.auth.getSession();
            const res = await fetch('/api/divisions', {
              method: 'POST',
              headers: { 'Content-Type': 'application/json', 'Authorization': `Bearer ${session.access_token}` },
              body: JSON.stringify({ action: 'join_division', division_id, whatsapp })
            });
            
            const resData = await res.json();
            if (!res.ok) throw new Error(resData.error || "COULDN'T JOIN THE TEAM.");
            
            // Mark division as selected in user metadata
            const { error } = await supabase.auth.updateUser({ data: { division_selected: true } });
            if (error) throw error;
            
            document.getElementById('divisionSetupModal').classList.remove('active');
            // Force session refresh to get updated metadata
            const { data: refreshed } = await supabase.auth.refreshSession();
            if(refreshed.session) await checkOnboarding(refreshed.session);
          } catch(e) {
            btnSubmitSetupDivision.textContent = 'CONTINUE';
            setupDivisionMsg.style.color = 'var(--danger)';
            setupDivisionMsg.textContent = authErr(e.message);
          }
        });
      }
    });

    // Icon keys in the settings card show their state instead of changing text.
    function keyState(btn, state, ms = 2000) {
      if (!btn) return;
      btn.dataset.state = state;
      btn.disabled = state === 'busy';
      clearTimeout(btn._stateTimer);
      if (state !== 'busy') btn._stateTimer = setTimeout(() => { delete btn.dataset.state; btn.disabled = false; }, ms);
    }
    window.keyState = keyState;

    btnSaveUsername.addEventListener('click', async () => {
      const val = authUsername.value.trim().toLowerCase();
      if (!val) return;
      keyState(btnSaveUsername, 'busy');
      const { error } = await supabase.auth.updateUser({
        data: { username: val }
      });
      if (!error) {
        currentUsername = val;
        updateGreeting();
        keyState(btnSaveUsername, 'ok');
      } else {
        keyState(btnSaveUsername, 'err');
        console.error(error);
      }
    });

    const settingsNewPassword = document.getElementById('settingsNewPassword');
    const btnUpdatePassword = document.getElementById('btnUpdatePassword');
    if (btnUpdatePassword && settingsNewPassword) {
      btnUpdatePassword.addEventListener('click', async () => {
        const val = settingsNewPassword.value;
        if (!val) return;
        keyState(btnUpdatePassword, 'busy');
        const { error } = await supabase.auth.updateUser({ password: val });
        if (!error) {
          settingsNewPassword.value = '';
          keyState(btnUpdatePassword, 'ok');
        } else {
          keyState(btnUpdatePassword, 'err');
          console.error(error);
        }
      });
    }

    function isValidEmail(email) {
      return /^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email);
    }

    btnSignIn.addEventListener('click', async () => {
      const email = authEmail.value ? authEmail.value.trim().toLowerCase() : '';
      const password = authPassword.value ? authPassword.value.trim() : '';
      if (!email || !password) {
        showAuthMsg("ENTER EMAIL AND PASSWORD.", true);
        return;
      }
      if (!isValidEmail(email)) {
        showAuthMsg("INVALID EMAIL.", true);
        return;
      }
      btnSignIn.textContent = 'SIGNING IN…';
      btnSignIn.disabled = true;
      const { error } = await supabase.auth.signInWithPassword({
        email: email,
        password: password,
      });
      btnSignIn.textContent = 'SIGN IN';
      btnSignIn.disabled = false;
      if (error) showAuthMsg(authErr(error.message), true);
    });

    btnSignUp.addEventListener('click', async () => {
      await configReady;
      if (!isSignupAllowed) {
        showAuthMsg("SIGN UP IS CLOSED.", false);
        openContactModal('request_access');
        return;
      }
      const email = authEmail.value ? authEmail.value.trim().toLowerCase() : '';
      const password = authPassword.value ? authPassword.value.trim() : '';
      if (!email || !password) {
        showAuthMsg("ENTER EMAIL AND PASSWORD.", true);
        return;
      }
      if (!isValidEmail(email)) {
        showAuthMsg("INVALID EMAIL.", true);
        return;
      }
      if (password.length < 6) {
        showAuthMsg("PASSWORD NEEDS 6+ CHARACTERS.", true);
        return;
      }

      btnSignUp.textContent = 'SIGNING UP…';
      btnSignUp.disabled = true;
      showAuthMsg("SIGNING UP…", false);

      try {
        const defaultUsername = email.split('@')[0].replace(/[^a-zA-Z0-9_]/g, '_').toLowerCase();
        const { data, error } = await supabase.auth.signUp({
          email: email,
          password: password,
          options: {
            data: {
              username: defaultUsername
            }
          }
        });

        if (error) {
          showAuthMsg(authErr(error.message), true);
        } else {
          if (data.user && data.user.identities && data.user.identities.length === 0) {
            showAuthMsg("THAT EMAIL ALREADY HAS AN ACCOUNT.", true);
          } else if (data.session) {
            showAuthMsg("SIGNING IN…", false);
            authOverlay.classList.add('hidden');
            if (window.checkOnboarding) await window.checkOnboarding(data.session);
            window.location.reload();
          } else {
            showAuthMsg("CHECK YOUR EMAIL TO CONFIRM.", false);
          }
        }
      } catch (err) {
        showAuthMsg(err.message ? authErr(err.message) : "COULDN'T SIGN UP.", true);
      } finally {
        btnSignUp.textContent = 'SIGN UP';
        btnSignUp.disabled = false;
      }
    });

    [authEmail, authPassword].forEach(input => {
      if (input) {
        input.addEventListener('keydown', (e) => {
          if (e.key === 'Enter') {
            e.preventDefault();
            btnSignIn.click();
          }
        });
      }
    });

    const btnGuest = document.getElementById('btnGuest');
    if (btnGuest) {
      btnGuest.addEventListener('click', async () => {
        await configReady;
        if (!isGuestAllowed) {
          btnGuest.style.display = 'none';
          showAuthMsg(isMaintenance ? 'MAINTENANCE: ONLY ADMINS CAN SIGN IN.' : 'GUEST MODE IS OFF.', false);
          return;
        }
        btnGuest.textContent = 'LOADING…';
        btnGuest.disabled = true;
        
        const randomId = Math.floor(Math.random() * 10000);
        const email = `guest_${Date.now()}_${randomId}@mrcapsules.com`;
        // Unique random password per guest (a shared password let anyone log into any guest account)
        const password = Array.from(crypto.getRandomValues(new Uint8Array(24)), b => b.toString(16).padStart(2, '0')).join('') + 'Aa1!';
        
        const { data, error } = await supabase.auth.signUp({
          email,
          password,
          options: {
            data: {
              username: 'Guest_' + randomId,
              division_selected: true,
              tour_completed: true,
              is_guest: true
            }
          }
        });
        
        if (error) {
          showAuthMsg(/database error saving new user/i.test(error.message || '') ? 'GUEST MODE IS OFF.' : "COULDN'T START GUEST MODE.", true);
          btnGuest.textContent = 'TRY AS GUEST';
          btnGuest.disabled = false;
          return;
        }
        
        let activeSession = data.session;
        
        // If no session (email confirmation required), try direct sign-in
        if (!activeSession) {
          const { data: signInData, error: signInErr } = await supabase.auth.signInWithPassword({ email, password });
          if (signInErr || !signInData.session) {
            showAuthMsg("COULDN'T START GUEST MODE.", true);
            btnGuest.textContent = 'TRY AS GUEST';
            btnGuest.disabled = false;
            return;
          }
          activeSession = signInData.session;
          // Set metadata since signUp options.data may not have been applied
          await supabase.auth.updateUser({
            data: {
              username: 'Guest_' + randomId,
              division_selected: true,
              tour_completed: true,
              is_guest: true
            }
          });
        }
        
        // Guests are read-only: they are not placed in any division.
        window.location.reload();
      });
    }

    // ── Forgot Password & Contact Admin Modal Engine ──
    const forgotPasswordModal = document.getElementById('forgotPasswordModal');
    const forgotModalEmail = document.getElementById('forgotModalEmail');
    const contactModalTitle = document.getElementById('contactModalTitle');
    const contactModalSubtitle = document.getElementById('contactModalSubtitle');
    const autoResetSection = document.getElementById('autoResetSection');
    const btnContactWa = document.getElementById('btnContactWa');
    const btnContactWaText = document.getElementById('btnContactWaText');
    const btnContactEmail = document.getElementById('btnContactEmail');
    const btnCopyAdminWa = document.getElementById('btnCopyAdminWa');
    const copyAdminWaText = document.getElementById('copyAdminWaText');
    const btnCopyAdminEmail = document.getElementById('btnCopyAdminEmail');
    const copyAdminEmailText = document.getElementById('copyAdminEmailText');
    const btnSendResetLink = document.getElementById('btnSendResetLink');
    const forgotModalMsg = document.getElementById('forgotModalMsg');
    const btnCloseForgotModal = document.getElementById('btnCloseForgotModal');
    const footerContactAdmin = document.getElementById('footerContactAdmin');

    const ADMIN_WA_RAW = '081372406462';
    const ADMIN_WA_INTL = '6281372406462';
    const ADMIN_EMAIL_ADDR = 'muqorroben@gmail.com';

    let currentContactMode = 'forgot_password'; // 'forgot_password' | 'request_access'

    function updateContactLinks() {
      const email = (forgotModalEmail ? forgotModalEmail.value : '').trim();
      if (btnContactWa) {
        let text = '';
        if (currentContactMode === 'request_access') {
          text = email
            ? `Hi, I'd like a Mr. Capsules account, please. My email: ${email}`
            : `Hi, I'd like a Mr. Capsules account, please.`;
        } else {
          text = email
            ? `Hi, I forgot my Mr. Capsules password. Please set a new one. My email: ${email}`
            : `Hi, I forgot my Mr. Capsules password. Please set a new one.`;
        }
        btnContactWa.href = `https://wa.me/${ADMIN_WA_INTL}?text=${encodeURIComponent(text)}`;
      }
      if (btnContactEmail) {
        let subject = '';
        let body = '';
        if (currentContactMode === 'request_access') {
          subject = `Mr. Capsules account request`;
          body = email
            ? `Hi,\n\nI'd like a Mr. Capsules account, please.\nMy email: ${email}\n\nThanks!`
            : `Hi,\n\nI'd like a Mr. Capsules account, please.\n\nThanks!`;
        } else {
          subject = `Mr. Capsules password reset`;
          body = email
            ? `Hi,\n\nI forgot my Mr. Capsules password. Please set a new one.\nMy email: ${email}\n\nThanks!`
            : `Hi,\n\nI forgot my Mr. Capsules password. Please set a new one.\n\nThanks!`;
        }
        btnContactEmail.href = `mailto:${ADMIN_EMAIL_ADDR}?subject=${encodeURIComponent(subject)}&body=${encodeURIComponent(body)}`;
      }
    }

    function openContactModal(mode = 'forgot_password') {
      currentContactMode = mode;
      if (!forgotPasswordModal) return;
      if (forgotModalEmail && authEmail) {
        forgotModalEmail.value = authEmail.value || '';
      }
      if (forgotModalMsg) {
        forgotModalMsg.textContent = '';
      }

      const btnContactWaText = document.getElementById('btnContactWaText');
      if (mode === 'request_access') {
        if (contactModalTitle) contactModalTitle.textContent = 'GET AN ACCOUNT';
        if (contactModalSubtitle) contactModalSubtitle.textContent = 'Ask the admin to make you an account.';
        if (btnContactWaText) btnContactWaText.textContent = 'ASK ON WHATSAPP';
        if (autoResetSection) autoResetSection.style.display = 'none';
      } else {
        if (contactModalTitle) contactModalTitle.textContent = 'FORGOT PASSWORD';
        if (contactModalSubtitle) contactModalSubtitle.textContent = 'Ask the admin for a new password.';
        if (btnContactWaText) btnContactWaText.textContent = 'ASK ON WHATSAPP';
        if (autoResetSection) autoResetSection.style.display = '';
      }

      updateContactLinks();
      forgotPasswordModal.classList.add('active');
    }

    function closeForgotModal() {
      if (forgotPasswordModal) {
        forgotPasswordModal.classList.remove('active');
      }
    }

    if (btnForgotPwd) {
      btnForgotPwd.addEventListener('click', () => {
        openContactModal('forgot_password');
      });
    }

    if (footerContactAdmin) {
      footerContactAdmin.addEventListener('click', (e) => {
        e.preventDefault();
        openContactModal(!isSignupAllowed ? 'request_access' : 'forgot_password');
      });
    }

    if (btnCloseForgotModal) {
      btnCloseForgotModal.addEventListener('click', () => {
        closeForgotModal();
      });
    }

    if (forgotPasswordModal) {
      forgotPasswordModal.addEventListener('click', (e) => {
        if (e.target === forgotPasswordModal) {
          closeForgotModal();
        }
      });
    }

    document.addEventListener('keydown', (e) => {
      if (e.key === 'Escape' && forgotPasswordModal && forgotPasswordModal.classList.contains('active')) {
        closeForgotModal();
      }
    });

    if (forgotModalEmail) {
      forgotModalEmail.addEventListener('input', () => {
        updateContactLinks();
        if (authEmail) authEmail.value = forgotModalEmail.value;
      });
    }

    if (btnCopyAdminWa) {
      btnCopyAdminWa.addEventListener('click', () => {
        navigator.clipboard.writeText(ADMIN_WA_RAW).then(() => {
          if (copyAdminWaText) {
            const orig = copyAdminWaText.textContent;
            copyAdminWaText.textContent = 'COPIED';
            setTimeout(() => {
              copyAdminWaText.textContent = orig;
            }, 2000);
          }
          if (forgotModalMsg) {
            forgotModalMsg.style.color = 'var(--accent)';
            forgotModalMsg.textContent = `COPIED: ${ADMIN_WA_RAW}`;
          }
        }).catch(() => {
          if (forgotModalMsg) {
            forgotModalMsg.style.color = 'var(--text-main)';
            forgotModalMsg.textContent = `WHATSAPP: ${ADMIN_WA_RAW}`;
          }
        });
      });
    }

    if (btnCopyAdminEmail) {
      btnCopyAdminEmail.addEventListener('click', () => {
        navigator.clipboard.writeText(ADMIN_EMAIL_ADDR).then(() => {
          if (copyAdminEmailText) {
            const orig = copyAdminEmailText.textContent;
            copyAdminEmailText.textContent = 'COPIED';
            setTimeout(() => {
              copyAdminEmailText.textContent = orig;
            }, 2000);
          }
          if (forgotModalMsg) {
            forgotModalMsg.style.color = 'var(--accent)';
            forgotModalMsg.textContent = `COPIED: ${ADMIN_EMAIL_ADDR}`;
          }
        }).catch(() => {
          if (forgotModalMsg) {
            forgotModalMsg.style.color = 'var(--text-main)';
            forgotModalMsg.textContent = `EMAIL: ${ADMIN_EMAIL_ADDR}`;
          }
        });
      });
    }

    if (btnSendResetLink) {
      btnSendResetLink.addEventListener('click', async () => {
        const email = (forgotModalEmail ? forgotModalEmail.value : '').trim();
        if (!email) {
          if (forgotModalMsg) {
            forgotModalMsg.style.color = 'var(--danger)';
            forgotModalMsg.textContent = "ENTER YOUR EMAIL.";
          }
          return;
        }
        if (!isValidEmail(email)) {
          if (forgotModalMsg) {
            forgotModalMsg.style.color = 'var(--danger)';
            forgotModalMsg.textContent = "INVALID EMAIL.";
          }
          return;
        }
        if (forgotModalMsg) {
          forgotModalMsg.style.color = 'var(--text-main)';
          forgotModalMsg.textContent = "SENDING…";
        }
        btnSendResetLink.disabled = true;
        try {
          const { error } = await supabase.auth.resetPasswordForEmail(email, {
            redirectTo: window.location.origin + window.location.pathname
          });
          if (error) {
            if (forgotModalMsg) {
              forgotModalMsg.style.color = 'var(--danger)';
              forgotModalMsg.textContent = "COULDN'T SEND THE LINK.";
            }
          } else {
            if (forgotModalMsg) {
              forgotModalMsg.style.color = 'var(--accent)';
              forgotModalMsg.textContent = "RESET LINK SENT TO YOUR INBOX.";
            }
          }
        } catch(e) {
          if (forgotModalMsg) {
            forgotModalMsg.style.color = 'var(--danger)';
            forgotModalMsg.textContent = "COULDN'T SEND THE LINK.";
          }
        } finally {
          btnSendResetLink.disabled = false;
        }
      });
    }
    
    
    btnLogout.addEventListener('click', async () => {
      try {
         const { data: { session } } = await supabase.auth.getSession();
         if (session && session.user) {
            await supabase.from('activity_logs').upsert({
               log_id: 'offline_' + session.user.email + '_' + Date.now(),
               type: 'offline',
               time: new Date().toISOString(),
               user_name: session.user.user_metadata?.username || session.user.email,
               email: session.user.email,
               dev_str: navigator.userAgent
            }, { onConflict: 'log_id' });
         }
      } catch(e) {}
      supabase.auth.signOut();
    });

    const valLocal = document.getElementById('valLocal');
    const valGlobal = document.getElementById('valGlobal');
    const onlineCount = document.getElementById('onlineCount');
    const settingsModal = document.getElementById('settingsModal');

    document.getElementById('btnSettings').addEventListener('click', () => {
      settingsModal.classList.add('active');
    });
    
    const closeSettings = () => settingsModal.classList.remove('active');
    document.getElementById('btnSettingsClose').addEventListener('click', closeSettings);
    // click outside the card, or Escape, closes it too
    settingsModal.addEventListener('click', (e) => { if (e.target === settingsModal) closeSettings(); });
    document.addEventListener('keydown', (e) => {
      if (e.key === 'Escape' && settingsModal.classList.contains('active')) closeSettings();
    });
    const btnLaunchTour = document.getElementById('btnLaunchTour');
    if (btnLaunchTour) btnLaunchTour.addEventListener('click', () => {
      closeSettings();
      document.getElementById('interactionModeModal').classList.add('active');
    });

    const btnManualSync = document.getElementById('btnManualSyncCatalog');
    if (btnManualSync) {
      btnManualSync.addEventListener('click', async () => {
        keyState(btnManualSync, 'busy');
        try {
          const fresh = await backgroundSync(true, true);
          const totalFiles = fresh?.files?.length || 0;
          btnManualSync.title = `Up to date: ${totalFiles} files`;
          keyState(btnManualSync, 'ok');
        } catch(e) {
          btnManualSync.title = "Couldn't sync.";
          keyState(btnManualSync, 'err');
        }
      });
    }

    function startTracking() {
      if(isTracking) return;
      isTracking = true;

      // Presence & Broadcast
      // Private channel: realtime.messages RLS lets signed-in users join presence
      // and only admins send broadcasts (reload, announcements, bans).
      const sessionRoom = supabase.channel('mrc-online', {
        config: { private: true, broadcast: { self: true, ack: true } }
      });
      sessionRoom.on('presence', { event: 'sync' }, () => {
        const state = sessionRoom.presenceState();
        const count = Object.keys(state).length;
        onlineCount.textContent = count;
      }).on('broadcast', { event: 'force_reload' }, () => {
        const ro = document.getElementById('reloadOverlay');
        const rc = document.getElementById('reloadCountdown');
        if (ro && rc) {
          ro.style.display = 'flex';
          let cnt = 3;
          rc.textContent = cnt;
          const iv = setInterval(() => {
            cnt--;
            if(cnt > 0) rc.textContent = cnt;
            else {
              clearInterval(iv);
              window.location.href = window.location.href.split('?')[0] + '?t=' + new Date().getTime();
            }
          }, 1000);
        } else {
          window.location.href = window.location.href.split('?')[0] + '?t=' + new Date().getTime();
        }
      }).on('broadcast', { event: 'announcement' }, (payload) => {
        const msg = payload.payload.message;
        if(msg) {
          const tContainer = document.getElementById('toastContainer');
          if(tContainer) {
            const toast = document.createElement('div');
            toast.className = 'app-toast app-toast-strong';
            // Use textContent to prevent XSS from broadcast payloads
            toast.textContent = String(msg);
            tContainer.appendChild(toast);
            requestAnimationFrame(() => toast.classList.add('in'));
            setTimeout(() => {
              toast.classList.remove('in');
              setTimeout(() => toast.remove(), 300);
            }, 6000);
          }
        }
      }).on('broadcast', { event: 'maintenance_on' }, () => {
        isMaintenance = true;
        setMaintenanceOverlay(true);
      }).on('broadcast', { event: 'maintenance_off' }, () => {
        isMaintenance = false;
        setMaintenanceOverlay(false);
      }).on('broadcast', { event: 'ban_device' }, (payload) => {
        if(payload.payload && payload.payload.deviceId === getDeviceId()) {
          showDeviceBanError();
        }
      }).on('broadcast', { event: 'unban_device' }, (payload) => {
        if(payload.payload && payload.payload.deviceId === getDeviceId()) {
          window.location.reload();
        }
      });
      (async () => {
        try {
          const { data } = await supabase.auth.getSession();
          if (data && data.session && data.session.access_token) supabase.realtime.setAuth(data.session.access_token);
        } catch (e) {}
        sessionRoom.subscribe(async (status) => {
        if (status === 'SUBSCRIBED') {
           var trackEmail = '';
           var trackUser = 'User';
           try {
             var sess = await supabase.auth.getSession();
             if (sess && sess.data && sess.data.session && sess.data.session.user) {
               var u = sess.data.session.user;
               trackEmail = u.email || '';
               trackUser = (u.user_metadata && u.user_metadata.username) || (u.email ? u.email.split('@')[0] : 'User');
             } else {
               trackEmail = localStorage.getItem('capsule_guest_email') || '';
               trackUser = localStorage.getItem('capsule_guest_name') || (trackEmail ? trackEmail.split('@')[0] : 'Guest');
             }
           } catch(e) {}
           await sessionRoom.track({ user: trackUser, email: trackEmail, joined_at: new Date().toISOString() });
        }
        });
      })();

      btnForceReload.addEventListener('click', async () => {
        if (confirm("Reload Mr. Capsules on every open device?")) {
          keyState(btnForceReload, 'busy');
          await sessionRoom.send({
            type: 'broadcast',
            event: 'force_reload',
            payload: {}
          });
          keyState(btnForceReload, 'ok');
        }
      });

      // Uptime Tick - uses backend API to bypass RLS
      var uptimeToken = '';
      supabase.auth.getSession().then(s => {
        if (s.data && s.data.session) uptimeToken = s.data.session.access_token;
        
        // Initial global uptime fetch
        fetch('/api/uptime', {
          method: 'POST',
          headers: { 'Content-Type': 'application/json', 'Authorization': 'Bearer ' + uptimeToken },
          body: JSON.stringify({ action: 'get' })
        })
        .then(res => res.json())
        .then(initData => {
          if (initData.success) valGlobal.textContent = fmtTime(initData.total_uptime);
          else valGlobal.textContent = '00:00:00';
        })
        .catch(e => { valGlobal.textContent = '00:00:00'; });
      }).catch(e => { valGlobal.textContent = '00:00:00'; });
      
      // Cache session token to avoid calling getSession() every 10s
      let cachedUptimeToken = uptimeToken;
      let cachedUserId = null;
      supabase.auth.getSession().then(s => {
        if (s.data && s.data.session) {
          cachedUptimeToken = s.data.session.access_token;
          cachedUserId = s.data.session.user?.id;
        }
      });
      // Refresh cached token on auth state change
      supabase.auth.onAuthStateChange((event, session) => {
        if (session) {
          cachedUptimeToken = session.access_token;
          cachedUserId = session.user?.id;
        }
      });

      setInterval(async () => {
        sessionUptime += 10;
        localUptime = baseUptime + sessionUptime;
        valLocal.textContent = fmtTime(localUptime);
        
        // Save local uptime every 60s
        if (sessionUptime % 60 === 0 && cachedUserId) {
          if (cachedUptimeToken) saveUserUptime(cachedUptimeToken, localUptime);
        }

        // Global uptime sync using cached token
        if (!cachedUptimeToken) return;
        try {
          var res = await fetch('/api/uptime', {
            method: 'POST',
            headers: { 'Content-Type': 'application/json', 'Authorization': 'Bearer ' + cachedUptimeToken },
            body: JSON.stringify({ action: 'increment', seconds: 10 }),
            priority: 'low'
          });
          var data = await res.json();
          if (data.success) {
            valGlobal.textContent = fmtTime(data.total_uptime);
          }
        } catch(e) {
          console.log('Global uptime sync error', e);
        }
      }, 10000);

      // Cache session info for pagehide (async calls get killed by browser)
      let cachedSessionForUnload = null;
      supabase.auth.getSession().then(({ data: { session } }) => {
        cachedSessionForUnload = session;
      });
      supabase.auth.onAuthStateChange((event, session) => {
        cachedSessionForUnload = session;
      });

      // Final work on leave. pagehide and visibilitychange replace beforeunload/unload so bfcache stays eligible.
      function saveUptimeOnHide() {
        if (cachedUserId && cachedUptimeToken && sessionUptime % 60 !== 0) {
          saveUserUptime(cachedUptimeToken, localUptime, true);
        }
      }
      window.addEventListener('pagehide', () => {
        const session = cachedSessionForUnload;
        if (session && session.user) {
          // Use sendBeacon for reliable delivery during page unload
          const offlinePayload = JSON.stringify({
            log_id: 'offline_' + session.user.email + '_' + Date.now(),
            type: 'offline',
            time: new Date().toISOString(),
            user_name: session.user.user_metadata?.username || session.user.email,
            email: session.user.email,
            dev_str: navigator.userAgent
          });
          try {
            if (window.Telemetry && typeof window.Telemetry.track === 'function') {
              window.Telemetry.track('auth:logout', { reason: 'page_unload' });
              window.Telemetry.flush();
            }
            navigator.sendBeacon('/api/telemetry', new Blob([JSON.stringify({
              events: [{
                event_type: 'auth:logout',
                payload: { reason: 'page_unload' },
                user_email: session.user.email,
                user_id: session.user.id,
                created_at: new Date().toISOString()
              }]
            })], { type: 'application/json' }));
          } catch(e) {
            try { supabase.from('activity_logs').upsert(JSON.parse(offlinePayload), { onConflict: 'log_id' }).then(() => {}); } catch(err) {}
          }
        }
        saveUptimeOnHide();
      });
      // Tab switch or mobile background: persist uptime only (no logout event), keepalive so it survives.
      document.addEventListener('visibilitychange', () => {
        if (document.visibilityState === 'hidden') saveUptimeOnHide();
      });
    }
  }
} catch (e) {
  console.log("Auth & Tracking logic skipped:", e);
}
