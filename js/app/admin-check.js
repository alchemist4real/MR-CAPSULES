  // Admin button logic
  function initAdminCheck() {
    if (window.supabaseClient) {
      window.supabaseClient.auth.getSession().then(({ data: { session } }) => {
        if (session && session.access_token) {
          checkAdmin(session.access_token);
          checkContribution(session);
          trackPresence(session);
        }
      }).catch(() => {
        // Session check failed (iOS Safari ITP, network); retry after 2s
        setTimeout(() => initAdminCheck(), 2000);
      });
      window.supabaseClient.auth.onAuthStateChange(async (event, session) => {
        if (session && session.access_token) {
          checkAdmin(session.access_token);
          checkContribution(session);
          trackPresence(session);
        } else {
          setAdminState(false);
          hideContributionGate();
        }
      });
    } else {
      setTimeout(initAdminCheck, 500);
    }
  }
  
  // Set from /api/admin; the settings section and the gate's admin link show only for admins.
  let isAdminUser = false;
  function setAdminState(isAdmin) {
    isAdminUser = isAdmin;
    const adminSec = document.getElementById('adminSection');
    if (adminSec) adminSec.style.display = isAdmin ? 'flex' : 'none';
    const gateLink = document.getElementById('contributionGateAdmin');
    if (gateLink) gateLink.style.display = isAdmin ? 'inline-block' : 'none';
  }

  async function checkAdmin(token) {
    try {
      const controller = new AbortController();
      const timeoutId = setTimeout(() => controller.abort(), 10000);
      const res = await fetch('/api/admin', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json', 'Authorization': `Bearer ${token}` },
        body: JSON.stringify({ action: 'check' }),
        signal: controller.signal
      });
      clearTimeout(timeoutId);
      const data = await res.json();
      setAdminState(!!(res.ok && data.success));
    } catch(e) {
      // On timeout or network error, retry once after 3s
      if (!checkAdmin._retried) {
        checkAdmin._retried = true;
        setTimeout(() => { checkAdmin._retried = false; checkAdmin(token); }, 3000);
      }
    }
  }

  async function checkContribution(session) {
    // Guest users are immune — skip contribution check entirely
    if (session.user && session.user.email && session.user.email.startsWith('guest_')) {
      hideContributionGate();
      return;
    }
    if (session.user && session.user.user_metadata && session.user.user_metadata.is_guest) {
      hideContributionGate();
      return;
    }
    // Don't show contribution gate if onboarding isn't complete
    const meta = session.user && session.user.user_metadata;
    if (meta && (!meta.username || !meta.tour_completed)) {
      hideContributionGate();
      return;
    }
    try {
      const res = await fetch('/api/contributions', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json', 'Authorization': `Bearer ${session.access_token}` },
        body: JSON.stringify({ action: 'check_contribution' })
      });
      const data = await res.json();
      if (res.ok && data.success) {
        if (!data.has_contributed) {
           showContributionGate();
        } else {
           hideContributionGate();
        }
      }
    } catch(e) {}
  }
  
  let _presenceTracked = false;
  function trackPresence(session) {
    // Presence is already tracked by startTracking() via the 'online-users' channel.
    // This function was creating a DUPLICATE subscription to the same channel,
    // causing conflicts and double event handlers. Now it's a no-op.
    // All presence + broadcast handling is consolidated in startTracking().
    return;
  }
  
  function showContributionGate() {
      let gate = document.getElementById('contributionGate');
      if(!gate) {
          gate = document.createElement('div');
          gate.id = 'contributionGate';
          gate.style.cssText = 'position:fixed; inset:0; z-index:99999; background:var(--scrim); backdrop-filter:blur(10px); display:flex; flex-direction:column; justify-content:center; align-items:center; color:var(--c3); text-align:center; padding:24px; ';
          const waUrl = 'https://wa.me/6281372406462?text=' + encodeURIComponent("Hi alchemist4real, I'd like some free points for Mr. Capsules.");
          gate.innerHTML = `
              <div style="background:linear-gradient(var(--sheen-hi), transparent 65%, var(--sheen-lo)), var(--c2); padding:36px 28px; border:1.5px solid var(--c3); border-radius:12px; max-width:500px; width:100%; box-shadow:0 10px 30px rgba(0,0,0,0.5);">
                  <div class="mx-badge" style="margin:0 auto 14px;"><svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><circle cx="12" cy="12" r="9"/><path d="M10 9v6M14 9v6"/></svg></div>
                  <h2 style="font-size:24px; margin-bottom:12px; color:var(--danger); font-family:var(--font-sans);">ACCESS PAUSED</h2>
                  <p style="font-size:14px; margin-bottom:20px; color:var(--text-muted); line-height:1.6;">No points left, or no contribution in 30 days.</p>
                  <div style="display:flex; flex-direction:column; gap:10px;">
                    <a href="${waUrl}" target="_blank" rel="noopener" style="display:flex; align-items:center; justify-content:center; gap:8px; background:var(--wa-bg, #25D366); color:var(--wa-ink, #ffffff); padding:12px 20px; text-decoration:none; border-radius:var(--radius-pill); font-weight:bold; font-size:13.5px; box-shadow:0 4px 14px var(--wa-glow, rgba(37,211,102,0.35));">
                      <svg width="18" height="18" viewBox="0 0 24 24" fill="currentColor"><path d="M.057 24l1.687-6.163c-1.041-1.804-1.588-3.849-1.587-5.946.003-6.556 5.338-11.891 11.893-11.891 3.181.001 6.167 1.24 8.413 3.488 2.245 2.248 3.481 5.236 3.48 8.414-.003 6.557-5.338 11.892-11.893 11.892-1.99-.001-3.951-.5-5.688-1.448l-6.305 1.654zm6.597-3.807c1.676.995 3.276 1.591 5.392 1.592 5.448 0 9.886-4.434 9.889-9.885.002-5.462-4.415-9.89-9.881-9.892-5.452 0-9.887 4.434-9.889 9.884-.001 2.225.651 3.891 1.746 5.634l-.999 3.648 3.742-.981zm11.387-5.464c-.074-.124-.272-.198-.57-.347-.297-.149-1.758-.868-2.031-.967-.272-.099-.47-.149-.669.149-.198.297-.768.967-.941 1.165-.173.198-.347.223-.644.074-.297-.149-1.255-.462-2.39-1.475-.883-.788-1.48-1.761-1.653-2.059-.173-.297-.018-.458.13-.606.134-.133.297-.347.446-.521.151-.172.2-.296.3-.495.099-.198.05-.372-.025-.521-.075-.148-.669-1.611-.916-2.206-.242-.579-.487-.501-.669-.51l-.57-.01c-.198 0-.52.074-.792.372s-1.04 1.016-1.04 2.479 1.065 2.876 1.213 3.074c.149.198 2.095 3.2 5.076 4.487.709.306 1.263.489 1.694.626.712.226 1.36.194 1.872.118.571-.085 1.758-.719 2.006-1.413.248-.695.248-1.29.173-1.414z"/></svg>
                      <span>ASK FOR POINTS</span>
                    </a>
                    <a id="contributionGateAdmin" href="/admin" style="display:${isAdminUser ? 'inline-block' : 'none'}; background:transparent; color:var(--text-main); border:1px solid var(--border-medium); padding:10px 20px; text-decoration:none; border-radius:var(--radius-pill); font-weight:600; font-size:13px;">OPEN ADMIN PANEL</a>
                  </div>
              </div>
          `;
          document.body.appendChild(gate);
      }
      gate.style.display = 'flex';
  }
  
  function hideContributionGate() {
      const gate = document.getElementById('contributionGate');
      if(gate) gate.style.display = 'none';
  }
  
  initAdminCheck();
