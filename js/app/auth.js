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
          alert('Email confirmation link is invalid or expired.');
        } else {
          window.history.replaceState({}, document.title, window.location.pathname);
          window.location.reload();
        }
      });
    } else if (tokenHash && authType) {
      supabase.auth.verifyOtp({ token_hash: tokenHash, type: authType }).then(({ error }) => {
        if (error) {
          alert('Email link is invalid or expired.');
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
      const waUrl = 'https://wa.me/6281372406462?text=' + encodeURIComponent('halo, alchemist4real ganteng +99999 aura, pls buka blokir akun saya dong, semoga ujianya lancar terus ya ganteng');
      document.body.innerHTML = `
        <div style="display:flex; height:100vh; width:100vw; background:var(--c1); color:var(--c3); justify-content:center; align-items:center; flex-direction:column; text-align:center; position:fixed; z-index:99999999; top:0; left:0; padding:24px;">
          <div style="max-width:480px; width:100%; background:var(--c2); border:1.5px solid var(--danger); border-radius:12px; padding:36px 24px; box-shadow:0 10px 30px rgba(0,0,0,0.5);">
            <div style="font-size:44px; margin-bottom:12px;">🚫</div>
            <h1 style="font-size:2rem; margin-bottom:12px; letter-spacing:1px; font-family:var(--font-sans); color:var(--danger);">ACCESS RESTRICTED</h1>
            <p style="color:var(--text-muted); font-size:1rem; line-height:1.5; margin-bottom:24px;">This device or account has been blocked or suspended by the administrator.</p>
            <div style="display:flex; flex-direction:column; gap:10px;">
              <a href="${waUrl}" target="_blank" rel="noopener" style="display:flex; align-items:center; justify-content:center; gap:8px; background:#25D366; color:#ffffff; padding:12px 20px; text-decoration:none; border-radius:var(--radius-pill); font-weight:bold; font-size:13.5px; box-shadow:0 4px 14px rgba(37,211,102,0.35);">
                <svg width="18" height="18" viewBox="0 0 24 24" fill="currentColor"><path d="M.057 24l1.687-6.163c-1.041-1.804-1.588-3.849-1.587-5.946.003-6.556 5.338-11.891 11.893-11.891 3.181.001 6.167 1.24 8.413 3.488 2.245 2.248 3.481 5.236 3.48 8.414-.003 6.557-5.338 11.892-11.893 11.892-1.99-.001-3.951-.5-5.688-1.448l-6.305 1.654zm6.597-3.807c1.676.995 3.276 1.591 5.392 1.592 5.448 0 9.886-4.434 9.889-9.885.002-5.462-4.415-9.89-9.881-9.892-5.452 0-9.887 4.434-9.889 9.884-.001 2.225.651 3.891 1.746 5.634l-.999 3.648 3.742-.981zm11.387-5.464c-.074-.124-.272-.198-.57-.347-.297-.149-1.758-.868-2.031-.967-.272-.099-.47-.149-.669.149-.198.297-.768.967-.941 1.165-.173.198-.347.223-.644.074-.297-.149-1.255-.462-2.39-1.475-.883-.788-1.48-1.761-1.653-2.059-.173-.297-.018-.458.13-.606.134-.133.297-.347.446-.521.151-.172.2-.296.3-.495.099-.198.05-.372-.025-.521-.075-.148-.669-1.611-.916-2.206-.242-.579-.487-.501-.669-.51l-.57-.01c-.198 0-.52.074-.792.372s-1.04 1.016-1.04 2.479 1.065 2.876 1.213 3.074c.149.198 2.095 3.2 5.076 4.487.709.306 1.263.489 1.694.626.712.226 1.36.194 1.872.118.571-.085 1.758-.719 2.006-1.413.248-.695.248-1.29.173-1.414z"/></svg>
                <span>HUBUNGI ALCHEMIST4REAL (BUKA BLOKIR)</span>
              </a>
              <a href="/?logout=true" style="font-size:12px; color:var(--text-muted); text-decoration:underline; margin-top:6px;">Log Out & Kembali ke Login</a>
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
    fetch('/api/config')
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

        if (config.maintenanceMode) {
          const mo = document.getElementById('maintenanceOverlay');
          if(mo) mo.style.display = 'flex';
        }
        isSignupAllowed = config.allowSignup !== false;
        if (!isSignupAllowed && btnSignUp) {
          btnSignUp.textContent = 'REQUEST ACCESS (SIGN UP CLOSED)';
          btnSignUp.style.opacity = '0.9';
          btnSignUp.style.borderColor = 'var(--text-main)';
          btnSignUp.title = 'Sign up is closed. Click to contact admin for access.';
        }
        const isGuestAllowed = config.allowGuest !== false;
        const btnGuestEl = document.getElementById('btnGuest');
        if (!isGuestAllowed && btnGuestEl) {
          btnGuestEl.style.display = 'none';
        }
      }).catch(e => console.error('Failed to load config', e));
    const btnLogout = document.getElementById('btnLogout');
    
    let isTracking = false;
    let currentUsername = "user";
    const greetingText = document.getElementById('greetingText');
    const authUsername = document.getElementById('authUsername');
    const btnSaveUsername = document.getElementById('btnSaveUsername');
    const btnForceReload = document.getElementById('btnForceReload');

    function updateGreeting() {
      const hour = new Date().getHours();
      let msg = '';
      if (hour >= 5 && hour < 12) msg = `morning, ${currentUsername}`;
      else if (hour >= 12 && hour < 15) msg = `what do u wanna learn, ${currentUsername}?`;
      else if (hour >= 15 && hour < 18) msg = `sharp n focus, ${currentUsername}`;
      else msg = `evening, ${currentUsername}`;
      greetingText.textContent = msg;

      if (currentUsername === 'alchemist4real') {
        btnForceReload.style.display = 'block';
      } else {
        btnForceReload.style.display = 'none';
      }
    }
    updateGreeting();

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
        await checkOnboarding(session);
      } else if (event === 'SIGNED_OUT') {
        window.location.href = '/?logout=true';
      } else if (event === 'PASSWORD_RECOVERY') {
        const modal = document.getElementById('resetPasswordModal');
        if (modal) modal.classList.add('active');
        
        document.getElementById('btnSubmitNewPassword').onclick = async () => {
          const newPassword = document.getElementById('newPasswordInput').value;
          const msgEl = document.getElementById('resetPasswordMsg');
          if (newPassword && newPassword.trim() !== '') {
            msgEl.style.color = 'var(--text-main)';
            msgEl.textContent = 'Updating...';
            const { error } = await supabase.auth.updateUser({ password: newPassword });
            if (error) {
              msgEl.style.color = 'var(--danger)';
              msgEl.textContent = "Error: " + error.message;
            } else {
              msgEl.style.color = 'var(--accent)';
              msgEl.textContent = "Password updated successfully!";
              setTimeout(() => {
                modal.classList.remove('active');
                window.location.reload();
              }, 1500);
            }
          } else {
            msgEl.style.color = 'var(--danger)';
            msgEl.textContent = "Please enter a valid password.";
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
            setupUsernameMsg.textContent = 'Minimum 3 chars, alphanumeric and underscores only.';
            return;
          }
          btnSubmitSetupUsername.textContent = '...';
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
            btnSubmitSetupUsername.textContent = 'SAVE & CONTINUE';
            setupUsernameMsg.style.color = 'var(--danger)';
            setupUsernameMsg.textContent = error.message;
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
            setupDivisionMsg.textContent = 'Please select a division.';
            return;
          }
          btnSubmitSetupDivision.textContent = '...';
          
          try {
            const { data: { session } } = await supabase.auth.getSession();
            const res = await fetch('/api/divisions', {
              method: 'POST',
              headers: { 'Content-Type': 'application/json', 'Authorization': `Bearer ${session.access_token}` },
              body: JSON.stringify({ action: 'join_division', division_id, whatsapp })
            });
            
            const resData = await res.json();
            if (!res.ok) throw new Error(resData.error || 'Failed to join division.');
            
            // Mark division as selected in user metadata
            const { error } = await supabase.auth.updateUser({ data: { division_selected: true } });
            if (error) throw error;
            
            document.getElementById('divisionSetupModal').classList.remove('active');
            // Force session refresh to get updated metadata
            const { data: refreshed } = await supabase.auth.refreshSession();
            if(refreshed.session) await checkOnboarding(refreshed.session);
          } catch(e) {
            btnSubmitSetupDivision.textContent = 'SAVE & CONTINUE';
            setupDivisionMsg.style.color = 'var(--danger)';
            setupDivisionMsg.textContent = e.message;
          }
        });
      }
    });

    btnSaveUsername.addEventListener('click', async () => {
      const val = authUsername.value.trim().toLowerCase();
      if (!val) return;
      btnSaveUsername.textContent = '...';
      const { error } = await supabase.auth.updateUser({
        data: { username: val }
      });
      if (!error) {
        currentUsername = val;
        updateGreeting();
        btnSaveUsername.textContent = 'SAVED';
        setTimeout(() => btnSaveUsername.textContent = 'SAVE', 2000);
      } else {
        btnSaveUsername.textContent = 'ERROR';
        console.error(error);
        setTimeout(() => btnSaveUsername.textContent = 'SAVE', 2000);
      }
    });

    const settingsNewPassword = document.getElementById('settingsNewPassword');
    const btnUpdatePassword = document.getElementById('btnUpdatePassword');
    if (btnUpdatePassword && settingsNewPassword) {
      btnUpdatePassword.addEventListener('click', async () => {
        const val = settingsNewPassword.value;
        if (!val) return;
        btnUpdatePassword.textContent = '...';
        const { error } = await supabase.auth.updateUser({ password: val });
        if (!error) {
          settingsNewPassword.value = '';
          btnUpdatePassword.textContent = 'UPDATED';
          setTimeout(() => btnUpdatePassword.textContent = 'UPDATE', 2000);
        } else {
          btnUpdatePassword.textContent = 'ERROR';
          console.error(error);
          setTimeout(() => btnUpdatePassword.textContent = 'UPDATE', 2000);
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
        showAuthMsg("EMAIL AND PASSWORD REQUIRED", true);
        return;
      }
      if (!isValidEmail(email)) {
        showAuthMsg("INVALID EMAIL FORMAT", true);
        return;
      }
      btnSignIn.textContent = '...';
      btnSignIn.disabled = true;
      const { error } = await supabase.auth.signInWithPassword({
        email: email,
        password: password,
      });
      btnSignIn.textContent = 'LOG IN';
      btnSignIn.disabled = false;
      if (error) showAuthMsg(error.message, true);
    });

    btnSignUp.addEventListener('click', async () => {
      if (!isSignupAllowed) {
        showAuthMsg("Public registration is closed. Opening administrator contact options...", false);
        openContactModal('request_access');
        return;
      }
      const email = authEmail.value ? authEmail.value.trim().toLowerCase() : '';
      const password = authPassword.value ? authPassword.value.trim() : '';
      if (!email || !password) {
        showAuthMsg("EMAIL AND PASSWORD REQUIRED", true);
        return;
      }
      if (!isValidEmail(email)) {
        showAuthMsg("INVALID EMAIL FORMAT", true);
        return;
      }
      if (password.length < 6) {
        showAuthMsg("PASSWORD MUST BE AT LEAST 6 CHARACTERS", true);
        return;
      }

      btnSignUp.textContent = 'SIGNING UP...';
      btnSignUp.disabled = true;
      showAuthMsg("Signing up...", false);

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
          showAuthMsg(error.message, true);
        } else {
          if (data.user && data.user.identities && data.user.identities.length === 0) {
            showAuthMsg("Email already in use. Please log in.", true);
          } else if (data.session) {
            showAuthMsg("Registration successful! Logging you in...", false);
            authOverlay.classList.add('hidden');
            if (window.checkOnboarding) await window.checkOnboarding(data.session);
            window.location.reload();
          } else {
            showAuthMsg("Success! Please check your email for a confirmation link.", false);
          }
        }
      } catch (err) {
        showAuthMsg(err.message || "Registration error occurred.", true);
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
        btnGuest.textContent = 'GENERATING PASS...';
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
          showAuthMsg("Guest Mode unavailable: " + error.message, true);
          btnGuest.textContent = 'GUEST MODE';
          btnGuest.disabled = false;
          return;
        }
        
        let activeSession = data.session;
        
        // If no session (email confirmation required), try direct sign-in
        if (!activeSession) {
          const { data: signInData, error: signInErr } = await supabase.auth.signInWithPassword({ email, password });
          if (signInErr || !signInData.session) {
            showAuthMsg("Guest Mode requires auto-confirm. Contact admin.", true);
            btnGuest.textContent = 'GUEST MODE';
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
          text = 'halo, alchemist4real ganteng +99999 aura, pls buatin akun dong, semoga ujianya lancar terus ya ganteng';
        } else {
          text = email 
            ? `Hello Administrator, I forgot the password for my MR-CAPSULES account (${email}). Please assist with resetting my password. Thank you.`
            : `Hello Administrator, I forgot the password for my MR-CAPSULES account. Please assist with resetting my password. Thank you.`;
        }
        btnContactWa.href = `https://wa.me/${ADMIN_WA_INTL}?text=${encodeURIComponent(text)}`;
      }
      if (btnContactEmail) {
        let subject = '';
        let body = '';
        if (currentContactMode === 'request_access') {
          subject = `Permintaan Akun - MR-CAPSULES`;
          body = email
            ? `Halo alchemist4real,\n\nMohon bantu buatkan akun MR-CAPSULES.\nEmail: ${email}\n\nTerima kasih.`
            : `Halo alchemist4real,\n\nMohon bantu buatkan akun MR-CAPSULES.\n\nTerima kasih.`;
        } else {
          subject = `Password Reset Request - MR-CAPSULES`;
          body = email
            ? `Hello Administrator,\n\nI forgot the password for my MR-CAPSULES account:\nEmail: ${email}\n\nPlease assist with resetting my password.\n\nThank you.`
            : `Hello Administrator,\n\nI forgot the password for my MR-CAPSULES account.\nPlease assist with resetting my password.\n\nThank you.`;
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
        if (contactModalTitle) contactModalTitle.textContent = 'BUAT AKUN (HUBUNGI ALCHEMIST4REAL)';
        if (contactModalSubtitle) contactModalSubtitle.textContent = `Registrasi publik dibatasi. Hubungi alchemist4real via WhatsApp (${ADMIN_WA_RAW}) untuk pembuatan akun baru.`;
        if (btnContactWaText) btnContactWaText.textContent = 'HUBUNGI ALCHEMIST4REAL VIA WHATSAPP';
        if (autoResetSection) autoResetSection.style.display = 'none';
      } else {
        if (contactModalTitle) contactModalTitle.textContent = 'ACCOUNT RECOVERY';
        if (contactModalSubtitle) contactModalSubtitle.textContent = `Forgot your password? Contact the Administrator via WhatsApp (${ADMIN_WA_RAW}) or Email, or send an automated reset link to your email.`;
        if (btnContactWaText) btnContactWaText.textContent = `CONTACT ADMIN (WA: ${ADMIN_WA_RAW})`;
        if (autoResetSection) autoResetSection.style.display = 'block';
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
            copyAdminWaText.textContent = 'COPIED!';
            setTimeout(() => {
              copyAdminWaText.textContent = orig;
            }, 2000);
          }
          if (forgotModalMsg) {
            forgotModalMsg.style.color = 'var(--accent)';
            forgotModalMsg.textContent = `Admin WhatsApp copied: ${ADMIN_WA_RAW}`;
          }
        }).catch(() => {
          if (forgotModalMsg) {
            forgotModalMsg.style.color = 'var(--text-main)';
            forgotModalMsg.textContent = `Admin WhatsApp: ${ADMIN_WA_RAW}`;
          }
        });
      });
    }

    if (btnCopyAdminEmail) {
      btnCopyAdminEmail.addEventListener('click', () => {
        navigator.clipboard.writeText(ADMIN_EMAIL_ADDR).then(() => {
          if (copyAdminEmailText) {
            const orig = copyAdminEmailText.textContent;
            copyAdminEmailText.textContent = 'COPIED!';
            setTimeout(() => {
              copyAdminEmailText.textContent = orig;
            }, 2000);
          }
          if (forgotModalMsg) {
            forgotModalMsg.style.color = 'var(--accent)';
            forgotModalMsg.textContent = `Admin email copied: ${ADMIN_EMAIL_ADDR}`;
          }
        }).catch(() => {
          if (forgotModalMsg) {
            forgotModalMsg.style.color = 'var(--text-main)';
            forgotModalMsg.textContent = `Admin email: ${ADMIN_EMAIL_ADDR}`;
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
            forgotModalMsg.textContent = "PLEASE ENTER YOUR EMAIL ADDRESS";
          }
          return;
        }
        if (!isValidEmail(email)) {
          if (forgotModalMsg) {
            forgotModalMsg.style.color = 'var(--danger)';
            forgotModalMsg.textContent = "INVALID EMAIL FORMAT";
          }
          return;
        }
        if (forgotModalMsg) {
          forgotModalMsg.style.color = 'var(--text-main)';
          forgotModalMsg.textContent = "Sending reset link...";
        }
        btnSendResetLink.disabled = true;
        try {
          const { error } = await supabase.auth.resetPasswordForEmail(email, {
            redirectTo: window.location.origin + window.location.pathname
          });
          if (error) {
            if (forgotModalMsg) {
              forgotModalMsg.style.color = 'var(--danger)';
              forgotModalMsg.textContent = `${error.message}. Hubungi admin via WhatsApp (${ADMIN_WA_RAW}) / Email jika kendala berlanjut.`;
            }
          } else {
            if (forgotModalMsg) {
              forgotModalMsg.style.color = 'var(--accent)';
              forgotModalMsg.textContent = "Password reset link sent! Check your inbox/spam or contact admin.";
            }
          }
        } catch(e) {
          if (forgotModalMsg) {
            forgotModalMsg.style.color = 'var(--danger)';
            forgotModalMsg.textContent = "Request failed. Please contact admin directly.";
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
    
    document.getElementById('btnSettingsClose').addEventListener('click', () => {
      settingsModal.classList.remove('active');
    });

    const btnManualSync = document.getElementById('btnManualSyncCatalog');
    if (btnManualSync) {
      btnManualSync.addEventListener('click', async () => {
        const origText = btnManualSync.innerHTML;
        btnManualSync.disabled = true;
        btnManualSync.innerHTML = '<span class="spin-inline" style="display:inline-block;width:12px;height:12px;border:2px solid currentColor;border-top-color:transparent;border-radius:50%;animation:s 0.8s linear infinite;"></span> SYNCING...';
        try {
          const fresh = await backgroundSync(true, true);
          const totalFiles = fresh?.files?.length || 0;
          btnManualSync.innerHTML = `? SYNCED (${totalFiles})`;
          setTimeout(() => {
            btnManualSync.disabled = false;
            btnManualSync.innerHTML = origText;
          }, 2000);
        } catch(e) {
          btnManualSync.innerHTML = 'SYNC FAILED';
          setTimeout(() => {
            btnManualSync.disabled = false;
            btnManualSync.innerHTML = origText;
          }, 2000);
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
            toast.style.cssText = 'background:var(--bg-main); color:var(--text-main); border:var(--border-main); border-radius:var(--radius-card); padding:12px 24px; font-weight:bold; box-shadow:4px 4px 0 var(--border-medium); transform:translateY(-20px); opacity:0; transition:0.3s; pointer-events:auto; font-size:14px;';
            // Use textContent to prevent XSS from broadcast payloads
            toast.textContent = "[BROADCAST] " + String(msg);
            tContainer.appendChild(toast);
            requestAnimationFrame(() => { toast.style.transform = 'translateY(0)'; toast.style.opacity = '1'; });
            setTimeout(() => {
              toast.style.opacity = '0';
              toast.style.transform = 'translateY(-20px)';
              setTimeout(() => toast.remove(), 300);
            }, 6000);
          }
        }
      }).on('broadcast', { event: 'maintenance_on' }, () => {
        const mo = document.getElementById('maintenanceOverlay');
        if(mo) mo.style.display = 'flex';
      }).on('broadcast', { event: 'maintenance_off' }, () => {
        const mo = document.getElementById('maintenanceOverlay');
        if(mo) mo.style.display = 'none';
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
        if (confirm("WARNING: This will reload MR CAPSULES on all active devices globally. Proceed?")) {
          btnForceReload.textContent = "SENDING SGNL...";
          await sessionRoom.send({
            type: 'broadcast',
            event: 'force_reload',
            payload: {}
          });
          btnForceReload.textContent = "FORCE GLOBAL RELOAD";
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
