// Uptime timers and admin persona

    // User polling removed in favor of Supabase realtime channel (users_changed)

    window.lastKnownUptime = window.lastKnownUptime || 0;
    window.lastFetchTime = window.lastFetchTime || Date.now();

    if (window._uptimeDisplayTimer) clearInterval(window._uptimeDisplayTimer);
    if (window._uptimeFetchTimer) clearInterval(window._uptimeFetchTimer);

    // Smooth counter - update display every second
    window._uptimeDisplayTimer = setInterval(() => {
      const el = document.getElementById('dashTotalUptime');
      if (!el || !window.lastKnownUptime) return;
      const elapsed = Math.floor((Date.now() - window.lastFetchTime) / 1000);
      el.textContent = fmtTime(window.lastKnownUptime + elapsed);
    }, 1000);

    // Fetch the real value now, then every 30 seconds
    async function fetchUptimeOnce() {
      try {
        var res = await fetch('/api/uptime', {
          method: 'POST',
          headers: { 'Content-Type': 'application/json', 'Authorization': 'Bearer ' + sessionToken },
          body: JSON.stringify({ action: 'get' })
        });
        var data = await res.json();
        if (data.success && data.total_uptime !== undefined) {
          window.lastKnownUptime = data.total_uptime;
          window.lastFetchTime = Date.now();
        }
      } catch(e) { console.warn('Uptime fetch failed:', e); }
    }
    window.addEventListener('adminReady', fetchUptimeOnce);
    window._uptimeFetchTimer = setInterval(fetchUptimeOnce, 30000);

    /* ══ PERSONA ENGINE (Synced from Main Site) ══ */
    function applyAdminPersona(p) {
      const isMrs = (p === 'mrs');
      const mrText = isMrs ? 'Mrs. Capsules' : 'Mr. Capsules';
      document.title = isMrs ? 'Mrs. Capsules · Admin' : 'Mr. Capsules · Admin';
      document.querySelectorAll('.dock-brand b, .nav-brand span, .brand span, .sc-brand span').forEach(el => {
        el.textContent = mrText;
      });
      document.querySelectorAll('.credit-footer').forEach(el => {
        if (isMrs) {
          el.innerHTML = el.innerHTML.replace(/\bMr\.\s*Capsules\b/g, 'Mrs. Capsules');
        } else {
          el.innerHTML = el.innerHTML.replace(/\bMrs\.\s*Capsules\b/g, 'Mr. Capsules');
        }
      });
      document.body.classList.toggle('persona-mrs', isMrs);
      document.body.classList.toggle('persona-mr', !isMrs);
    }

    const savedAdminPersona = localStorage.getItem('mr_persona') || 'mr';
    applyAdminPersona(savedAdminPersona);

    window.addEventListener('storage', (e) => {
      if (e.key === 'mr_persona') {
        applyAdminPersona(e.newValue || 'mr');
      }
    });
