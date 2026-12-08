let isCurrentUserGuest = false;

function openGuestLimitModal(title, subtitle) {
  const iframe = document.getElementById('iframeViewer');
  if (iframe) iframe.classList.remove('active');
  const modal = document.getElementById('guestLimitModal');
  const t = document.getElementById('guestLimitTitle');
  const s = document.getElementById('guestLimitSubtitle');
  if (t && title) t.textContent = title;
  if (s && subtitle) s.textContent = subtitle;
  if (modal) modal.classList.add('active');
}

function closeGuestLimitModal() {
  const modal = document.getElementById('guestLimitModal');
  if (modal) modal.classList.remove('active');
}

function bindGuestLimitListeners() {
  const btnClose = document.getElementById('btnCloseGuestLimit');
  if (btnClose) btnClose.addEventListener('click', closeGuestLimitModal);
  const modal = document.getElementById('guestLimitModal');
  if (modal) {
    modal.addEventListener('click', (e) => {
      if (e.target === modal) closeGuestLimitModal();
    });
  }
}
if (document.readyState === 'loading') {
  document.addEventListener('DOMContentLoaded', bindGuestLimitListeners);
} else {
  bindGuestLimitListeners();
}

function updateGuestBanner() {
  const banner = document.getElementById('guestTopBanner');
  const countEl = document.getElementById('guestBannerCount');
  if (!isCurrentUserGuest) {
    if (banner) banner.style.display = 'none';
    return;
  }
  const views = parseInt(localStorage.getItem('mr_guest_views') || '0', 10);
  if (countEl) countEl.textContent = views;
  if (banner) banner.style.display = 'flex';
}

function setupGuestRestrictions(session) {
  if (!session || !session.user) return;
  const meta = session.user.user_metadata || {};
  const isGuest = !!(meta.is_guest || (session.user.email && session.user.email.startsWith('guest_')));
  isCurrentUserGuest = isGuest;

  if (isGuest) {
    // 1. Expiry check: 15 minutes max for guest session
    let expiry = parseInt(localStorage.getItem('mr_guest_expiry') || '0', 10);
    if (!expiry) {
      expiry = Date.now() + 15 * 60 * 1000;
      try { localStorage.setItem('mr_guest_expiry', expiry); } catch(e) {}
    }
    if (Date.now() > expiry) {
      openGuestLimitModal('GUEST SESSION EXPIRED (15 MIN)', 'Your 15-minute guest preview session has ended. To continue reviewing modules and save your progress, please create a free student account.');
      if (window.supabaseClient) window.supabaseClient.auth.signOut();
      return;
    }

    if (!window._guestTimerInterval) {
      window._guestTimerInterval = setInterval(() => {
        if (isCurrentUserGuest) {
          let exp = parseInt(localStorage.getItem('mr_guest_expiry') || '0', 10);
          if (exp && Date.now() > exp) {
            openGuestLimitModal('GUEST SESSION EXPIRED (15 MIN)', 'Your 15-minute guest preview session has ended. To continue reviewing modules and save your progress, please create a free student account.');
            if (window.supabaseClient) window.supabaseClient.auth.signOut();
          }
        }
      }, 30000);
    }

    // 2. Banner
    updateGuestBanner();

    // 3. Restrict Settings customizations
    const nameInput = document.getElementById('authUsername');
    const saveNameBtn = document.getElementById('btnSaveUsername');
    const pwdInput = document.getElementById('settingsNewPassword');
    const updatePwdBtn = document.getElementById('btnUpdatePassword');
    if (nameInput) {
      nameInput.disabled = true;
      nameInput.value = 'GUEST (READ ONLY)';
      nameInput.title = 'Guest accounts cannot be renamed';
    }
    if (saveNameBtn) saveNameBtn.style.display = 'none';
    if (pwdInput) {
      pwdInput.disabled = true;
      pwdInput.placeholder = 'LOCKED IN GUEST MODE';
    }
    if (updatePwdBtn) updatePwdBtn.style.display = 'none';
  } else {
    isCurrentUserGuest = false;
    updateGuestBanner();
  }
}
