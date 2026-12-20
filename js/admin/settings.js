// Settings view: access switches (wired in auth.js), the announcement
// counter, guest count, the blocked-device list, and the repository summary.

(function () {
  const $ = (id) => document.getElementById(id);
  const esc = (v) => String(v == null ? '' : v)
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;')
    .replace(/'/g, '&#39;');
  let blocked = [];

  // device id -> "nadia · iPhone 13" from the users already loaded
  function deviceOwner(devId) {
    for (const u of (window.lastLoadedUsers || [])) {
      const devs = ((u.user_metadata || {}).devices) || [];
      const d = devs.find(x => x.id === devId);
      if (d) return { user: (u.user_metadata || {}).username || (u.email || '').split('@')[0], device: [d.name, d.browser].filter(Boolean).join(' · ') };
    }
    return null;
  }

  function renderBlocked() {
    const el = $('blockedDevicesList');
    if (!el) return;
    if (!blocked.length) { el.innerHTML = '<div class="adm-empty">NO BLOCKED DEVICES</div>'; return; }
    el.innerHTML = blocked.map(id => {
      const o = deviceOwner(id);
      return '<div class="adm-feed-row">' +
        '<span class="adm-pill adm-pill-alert">BLOCKED</span>' +
        '<span class="adm-feed-main"><b>' + esc(o ? o.user : 'Unknown person') + '</b> ' + esc(o ? o.device : '') +
          '<span class="adm-log-meta adm-mono">' + esc(id) + '</span></span>' +
        '<button type="button" class="btn-unified sm" data-unblock="' + esc(id) + '">Unblock</button>' +
      '</div>';
    }).join('');
  }

  async function saveBlocked(next, label) {
    const res = await adminAction('update_config', { bannedDevices: next }, { quiet: true });
    if (!res.success) { showToast("Couldn't save: " + (res.error || 'unknown error'), 'error'); return false; }
    blocked = next;
    window._cachedBannedDevices = next;
    renderBlocked();
    showToast(label, 'success');
    return true;
  }

  function renderGuests() {
    const el = $('guestCountText');
    if (!el || !Array.isArray(window.lastLoadedUsers)) return;
    const hours = Math.max(1, parseInt(($('guestCleanupHours') || {}).value, 10) || 24);
    const isGuest = (u) => (u.user_metadata || {}).is_guest === true || String(u.email || '').startsWith('guest_');
    const guests = window.lastLoadedUsers.filter(isGuest);
    const old = guests.filter(u => Date.now() - new Date(u.created_at).getTime() > hours * 3600e3);
    el.textContent = guests.length + ' guest account' + (guests.length === 1 ? '' : 's') + ' · ' + old.length + ' older than ' + hours + ' h.';
  }

  function renderMount(cfg) {
    const el = $('settingsMountSummary');
    if (!el) return;
    if (!cfg) { el.innerHTML = '<div class="adm-empty adm-empty-alert">COULDN’T LOAD REPO SETTINGS</div>'; return; }
    const show = { ALL: 'Both repos', 'MR-CAPSULES-CONTENT': 'Content repo', 'MR-CAPSULES': 'Main repo' };
    const cdn = { jsdelivr: 'jsDelivr', raw: 'GitHub raw', proxy: 'API proxy' };
    const rows = [
      ['Content repo', (cfg.owner || '') + '/' + (cfg.primaryRepo || '—')],
      ['Backup repo', (cfg.owner || '') + '/' + (cfg.fallbackRepo || '—')],
      ['Branch', cfg.branch || 'main'],
      ['Files view shows', show[cfg.activeMount] || cfg.activeMount || 'Both repos'],
      ['Served through', cdn[cfg.cdnProvider || 'jsdelivr'] || String(cfg.cdnProvider)],
      ['Last changed', cfg.updated_at ? (window.timeAgo ? window.timeAgo(cfg.updated_at) : cfg.updated_at) : '—'],
    ];
    el.innerHTML = rows.map(([k, v]) => '<div><dt>' + esc(k) + '</dt><dd>' + esc(v) + '</dd></div>').join('');
  }

  window.loadSettingsView = async function () {
    const [cfg, mount] = await Promise.all([
      adminAction('get_config', {}, { quiet: true }),
      adminAction('get_mount_config', {}, { quiet: true }),
    ]);
    if (cfg.success) {
      const c = cfg.config || {};
      blocked = Array.isArray(c.bannedDevices) ? c.bannedDevices.slice() : [];
      if ($('toggleSignup')) $('toggleSignup').checked = c.allowSignup !== false;
      if ($('toggleGuest')) $('toggleGuest').checked = c.allowGuest !== false;
      if ($('toggleMaintenance')) $('toggleMaintenance').checked = c.maintenanceMode === true;
      renderBlocked();
    } else {
      const el = $('blockedDevicesList');
      if (el) el.innerHTML = '<div class="adm-empty adm-empty-alert">COULDN’T LOAD: ' + esc(cfg.error || 'unknown error') + '</div>';
    }
    renderMount(mount.success ? mount.config : null);
    renderGuests();
  };

  function bind() {
    const list = $('blockedDevicesList');
    if (list) list.addEventListener('click', async (e) => {
      const btn = e.target.closest('[data-unblock]');
      if (!btn) return;
      const id = btn.getAttribute('data-unblock');
      if (!await customConfirm('Unblock this device?', '', 'Unblock')) return;
      await withButtonLoading(btn, () => saveBlocked(blocked.filter(x => x !== id), 'Device unblocked'), '…');
      if (window.sessionRoom) window.sessionRoom.send({ type: 'broadcast', event: 'unban_device', payload: { deviceId: id } }).catch(() => {});
    });

    const input = $('blockDeviceInput'), btnBlock = $('btnBlockDevice');
    const doBlock = async () => {
      const id = (input.value || '').trim();
      if (!id) { input.focus(); return; }
      if (blocked.includes(id)) { showToast('Already blocked', 'info'); return; }
      const o = deviceOwner(id);
      if (!await customConfirm('Block ' + (o ? o.user + '’s ' + (o.device || 'device') : 'device ' + id) + '? It signs out at once.', '', 'Block')) return;
      const ok = await withButtonLoading(btnBlock, () => saveBlocked(blocked.concat(id), 'Device blocked'), 'BLOCKING…');
      if (ok !== false) {
        input.value = '';
        if (window.sessionRoom) window.sessionRoom.send({ type: 'broadcast', event: 'ban_device', payload: { deviceId: id } }).catch(() => {});
      }
    };
    if (btnBlock && input) {
      btnBlock.addEventListener('click', doBlock);
      input.addEventListener('keydown', (e) => { if (e.key === 'Enter') doBlock(); });
    }

    const ann = $('announcementText'), annCount = $('announcementCount');
    if (ann && annCount) {
      const upd = () => { annCount.textContent = ann.value.length + ' / ' + (ann.maxLength > 0 ? ann.maxLength : 280); };
      ann.addEventListener('input', upd); upd();
      ann.addEventListener('keydown', (e) => { if (e.key === 'Enter' && (e.metaKey || e.ctrlKey)) $('btnSendAnnouncement')?.click(); });
    }

    const hours = $('guestCleanupHours');
    if (hours) hours.addEventListener('input', renderGuests);

    const refresh = $('btnRefreshSettings');
    if (refresh) refresh.addEventListener('click', () => withButtonLoading(refresh, async () => {
      if (window.loadUsers) await window.loadUsers();
      await window.loadSettingsView();
    }, 'REFRESHING…'));

    // users and the saved config can change from elsewhere: keep the view current
    window.addEventListener('admin:users', () => { renderGuests(); renderBlocked(); });
  }

  if (document.readyState === 'loading') document.addEventListener('DOMContentLoaded', bind); else bind();
})();
