// Couple package modal

// ═══════════════════════════════════════════════════════════════
// COUPLE PACKAGE & CONTRIBUTIONS MODULE
// ═══════════════════════════════════════════════════════════════

window.switchCoupleModalTab = function(tabId) {
  const tabs = [
    { id: 'active', btn: document.getElementById('tabBtnCoupleActive'), pane: document.getElementById('coupleTabPaneActive') },
    { id: 'new', btn: document.getElementById('tabBtnCoupleNew'), pane: document.getElementById('coupleTabPaneNew') },
    { id: 'rules', btn: document.getElementById('tabBtnCoupleRules'), pane: document.getElementById('coupleTabPaneRules') }
  ];
  tabs.forEach(t => {
    const isActive = t.id === tabId;
    if (t.btn) t.btn.classList.toggle('active', isActive);
    if (t.pane) t.pane.classList.toggle('active', isActive);
  });
};

window.updateCoupleSelectionPreview = function() {
  const p1Select = document.getElementById('selectCouplePartner1');
  const p2Select = document.getElementById('selectCouplePartner2');
  const p1Email = p1Select ? p1Select.value.trim() : '';
  const p2Email = p2Select ? p2Select.value.trim() : '';

  const users = (window.allUsersCache || window.lastLoadedUsers || []);
  const u1 = users.find(u => (u.email || '').toLowerCase() === p1Email.toLowerCase());
  const u2 = users.find(u => (u.email || '').toLowerCase() === p2Email.toLowerCase());

  function getUserPoints(email) {
    if (!email) return 0;
    if (window.couplePackageConfig && Array.isArray(window.couplePackageConfig.packages)) {
      for (const pkg of window.couplePackageConfig.packages) {
        if ((pkg.partner1?.email || '').toLowerCase() === email.toLowerCase()) return pkg.partner1.points || 0;
        if ((pkg.partner2?.email || '').toLowerCase() === email.toLowerCase()) return pkg.partner2.points || 0;
      }
    }
    if (Array.isArray(window.latestLeaderboard)) {
      const lb = window.latestLeaderboard.find(x => (x.email || '').toLowerCase().includes(email.toLowerCase()));
      if (lb && typeof lb.points === 'number') return lb.points;
    }
    return 0;
  }

  const p1Box = document.getElementById('previewPartner1');
  const p2Box = document.getElementById('previewPartner2');
  const projectedVal = document.getElementById('previewProjectedPointsValue');

  let pts1 = 0;
  let pts2 = 0;

  if (p1Box) {
    if (u1) {
      const name = u1.user_metadata?.username || u1.email.split('@')[0];
      const initial = (name.length >= 2 ? name.substring(0, 2) : name).toUpperCase();
      pts1 = getUserPoints(u1.email);
      p1Box.innerHTML = `
        <div style="display:flex; align-items:center; gap:10px;">
          <div class="user-avatar-badge" style="width:32px; height:32px; min-width:32px; font-size:11px; font-weight:700;">${sanitize(initial)}</div>
          <div style="min-width:0; flex:1;">
            <div style="font-weight:700; color:var(--text-main); font-size:12px; white-space:nowrap; overflow:hidden; text-overflow:ellipsis;">${sanitize(name)}</div>
            <div style="font-size:11px; color:var(--text-muted); white-space:nowrap; overflow:hidden; text-overflow:ellipsis;">${sanitize(u1.email)}</div>
            <div style="font-size:11px; font-weight:700; color:var(--accent); margin-top:2px;">${pts1} pts</div>
          </div>
        </div>
      `;
    } else {
      p1Box.innerHTML = `<span style="color:var(--text-muted); font-size:11.5px;">Pilih user di atas</span>`;
    }
  }

  if (p2Box) {
    if (u2) {
      const name = u2.user_metadata?.username || u2.email.split('@')[0];
      const initial = (name.length >= 2 ? name.substring(0, 2) : name).toUpperCase();
      pts2 = getUserPoints(u2.email);
      p2Box.innerHTML = `
        <div style="display:flex; align-items:center; gap:10px;">
          <div class="user-avatar-badge" style="width:32px; height:32px; min-width:32px; font-size:11px; font-weight:700;">${sanitize(initial)}</div>
          <div style="min-width:0; flex:1;">
            <div style="font-weight:700; color:var(--text-main); font-size:12px; white-space:nowrap; overflow:hidden; text-overflow:ellipsis;">${sanitize(name)}</div>
            <div style="font-size:11px; color:var(--text-muted); white-space:nowrap; overflow:hidden; text-overflow:ellipsis;">${sanitize(u2.email)}</div>
            <div style="font-size:11px; font-weight:700; color:var(--accent); margin-top:2px;">${pts2} pts</div>
          </div>
        </div>
      `;
    } else {
      p2Box.innerHTML = `<span style="color:var(--text-muted); font-size:11.5px;">Pilih user di atas</span>`;
    }
  }

  if (projectedVal) {
    projectedVal.textContent = `${pts1 + pts2} pts`;
  }
};

window.swapCoupleRoles = async function(coupleId) {
  const token = sessionToken || window.sessionToken;
  try {
    const res = await fetch('/api/contributions', {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        'Authorization': `Bearer ${token}`
      },
      body: JSON.stringify({
        action: 'set_couple_package',
        swap: true,
        couple_id: coupleId
      })
    });
    const data = await res.json();
    if (res.ok && data.success) {
      showToast('Peran Partner 1 & 2 berhasil ditukar.', 'success');
      await loadCouplePackageStatus();
      if (typeof window.loadContributions === 'function') {
        window.loadContributions();
      }
    } else {
      showToast('Gagal menukar peran: ' + (data.error || 'Server error'), 'error');
    }
  } catch (err) {
    showToast('Network error: ' + err.message, 'error');
  }
};

window.swapCouplePartners = function() {
  const pkgs = window.couplePackageConfig?.packages || [];
  if (pkgs.length > 0) window.swapCoupleRoles(pkgs[0].id);
};

window.unlinkSpecificCouple = async function(coupleId, name) {
  const token = sessionToken || window.sessionToken;
  const label = name ? `"${name}"` : 'ini';
  const confirmed = await customConfirm(`Yakin ingin melepas (unlink) paket pasangan ${label}? Poin kontribusi akan kembali ke skor individu masing-masing tanpa ada data yang hilang.`);
  if (!confirmed) return;

  try {
    const res = await fetch('/api/contributions', {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        'Authorization': `Bearer ${token}`
      },
      body: JSON.stringify({
        action: 'set_couple_package',
        unlink: true,
        couple_id: coupleId
      })
    });
    const data = await res.json();
    if (res.ok && data.success) {
      showToast('Paket pasangan berhasil dilepas.', 'success');
      await loadCouplePackageStatus();
      if (typeof window.loadContributions === 'function') {
        window.loadContributions();
      }
    } else {
      showToast('Gagal melepas paket pasangan: ' + (data.error || 'Server error'), 'error');
    }
  } catch (err) {
    showToast('Network error: ' + err.message, 'error');
  }
};

window.unlinkCouplePackage = function() {
  const pkgs = window.couplePackageConfig?.packages || [];
  if (pkgs.length > 0) window.unlinkSpecificCouple(pkgs[0].id, pkgs[0].package_name);
};

async function loadCouplePackageStatus() {
  const token = sessionToken || window.sessionToken;
  if (!token) return;

  const activeContainer = document.getElementById('coupleActiveCardContainer');
  const emptyContainer = document.getElementById('coupleActiveEmptyContainer');
  const countBadge = document.getElementById('modalCoupleCountBadge');
  const widget = document.getElementById('coupleSidebarWidget');
  const namesEl = document.getElementById('coupleSidebarNames');
  const statusEl = document.getElementById('coupleSidebarStatus');

  try {
    const res = await fetch('/api/contributions', {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        'Authorization': `Bearer ${token}`
      },
      body: JSON.stringify({ action: 'get_couple_package' })
    });
    if (!res.ok) return;
    const data = await res.json();
    window.couplePackageConfig = data;

    const packages = Array.isArray(data.packages) ? data.packages : (data.enabled && data.couple ? [{
      id: 1,
      package_name: 'Couple Package',
      pooled_points: data.pooled_points || 0,
      has_active_access: !!data.has_active_access,
      last_contributed_at: data.last_contributed_at,
      partner1: data.couple[0] || {},
      partner2: data.couple[1] || {}
    }] : []);

    if (countBadge) countBadge.textContent = packages.length;

    if (packages.length > 0) {
      if (activeContainer) {
        activeContainer.style.display = 'flex';
        activeContainer.innerHTML = packages.map(pkg => {
          const p1 = pkg.partner1 || {};
          const p2 = pkg.partner2 || {};
          const name1 = p1.username || (p1.email ? p1.email.split('@')[0] : 'Partner 1');
          const name2 = p2.username || (p2.email ? p2.email.split('@')[0] : 'Partner 2');
          const email1 = p1.email || '-';
          const email2 = p2.email || '-';
          const init1 = (name1.length >= 2 ? name1.substring(0, 2) : name1).toUpperCase();
          const init2 = (name2.length >= 2 ? name2.substring(0, 2) : name2).toUpperCase();
          const pts1 = p1.points || 0;
          const pts2 = p2.points || 0;
          const pooledPts = pkg.pooled_points || (pts1 + pts2);
          const isActive = !!pkg.has_active_access;
          const lastContribFormatted = pkg.last_contributed_at 
            ? new Date(pkg.last_contributed_at).toLocaleDateString('id-ID', { year: 'numeric', month: 'short', day: 'numeric' })
            : 'Belum Ada';
          const pkgTitle = pkg.package_name || `${name1} & ${name2}`;

          return `
            <div class="dash-couple-card" style="margin:0; padding:14px 16px; background:var(--bg-elevated, var(--c1)); border:1px solid var(--border-light); border-radius:6px;">
              <div style="display:flex; justify-content:space-between; align-items:center; margin-bottom:12px; flex-wrap:wrap; gap:8px;">
                <div style="display:flex; align-items:center; gap:8px;">
                  <span style="font-weight:800; font-size:13.5px; color:var(--text-main);">${sanitize(pkgTitle)}</span>
                  <span class="badge" style="font-size:10px; padding:1px 6px; background:var(--bg-surface); color:var(--text-muted); border:1px solid var(--border-light);">#${pkg.id}</span>
                </div>
                <span class="badge" style="background:${isActive ? 'color-mix(in srgb, var(--c2) 18%, transparent)' : 'color-mix(in srgb, var(--danger) 18%, transparent)'}; color:${isActive ? 'var(--c2)' : 'var(--danger)'}; border:1px solid ${isActive ? 'var(--c2)' : 'var(--danger)'}; font-size:10px; font-weight:700; padding:2px 8px; border-radius:3px;">
                  ${isActive ? '30-DAY ACCESS ACTIVE' : 'ACCESS EXPIRED'}
                </span>
              </div>

              <!-- Symmetrical Dual Partner Boxes with Center Synergy Core -->
              <div class="dash-couple-grid" style="margin-bottom:12px;">
                <!-- Partner 1 -->
                <div class="dash-couple-box left" style="padding:10px 14px;">
                  <div class="user-avatar-badge" style="width:34px; height:34px; min-width:34px; font-size:12px; font-weight:700;">${sanitize(init1)}</div>
                  <div style="min-width:0; flex:1;">
                    <div style="font-size:9.5px; font-weight:700; color:var(--text-muted); text-transform:uppercase; letter-spacing:0.5px;">PARTNER 1</div>
                    <div style="font-size:13px; font-weight:700; color:var(--text-main); white-space:nowrap; overflow:hidden; text-overflow:ellipsis;">${sanitize(name1)}</div>
                    <div style="font-size:11px; color:var(--text-muted); white-space:nowrap; overflow:hidden; text-overflow:ellipsis;">${sanitize(email1)}</div>
                    <div style="font-size:11.5px; font-weight:700; color:var(--accent); margin-top:2px;">${pts1} pts</div>
                  </div>
                </div>

                <!-- Center Core -->
                <div class="dash-couple-core" style="padding:4px 8px;">
                  <div style="width:28px; height:28px; border-radius:50%; background:color-mix(in srgb, var(--accent) 15%, transparent); display:flex; align-items:center; justify-content:center; margin-bottom:2px; color:var(--accent);">
                    <svg viewBox="0 0 24 24" width="14" height="14" fill="none" stroke="currentColor" stroke-width="2.5" stroke-linecap="round" stroke-linejoin="round"><path d="M10 13a5 5 0 0 0 7.54.54l3-3a5 5 0 0 0-7.07-7.07l-1.72 1.71"></path><path d="M14 11a5 5 0 0 0-7.54-.54l-3 3a5 5 0 0 0 7.07 7.07l1.71-1.71"></path></svg>
                  </div>
                  <div style="font-size:16px; font-weight:800; color:var(--c4); line-height:1.2;">${pooledPts} pts</div>
                  <div style="font-size:9px; font-weight:700; color:var(--text-muted); text-transform:uppercase; letter-spacing:0.5px;">POOLED SCORE</div>
                </div>

                <!-- Partner 2 (Mirrored) -->
                <div class="dash-couple-box right" style="padding:10px 14px;">
                  <div style="min-width:0; flex:1;">
                    <div style="font-size:9.5px; font-weight:700; color:var(--text-muted); text-transform:uppercase; letter-spacing:0.5px;">PARTNER 2</div>
                    <div style="font-size:13px; font-weight:700; color:var(--text-main); white-space:nowrap; overflow:hidden; text-overflow:ellipsis;">${sanitize(name2)}</div>
                    <div style="font-size:11px; color:var(--text-muted); white-space:nowrap; overflow:hidden; text-overflow:ellipsis;">${sanitize(email2)}</div>
                    <div style="font-size:11.5px; font-weight:700; color:var(--accent); margin-top:2px;">${pts2} pts</div>
                  </div>
                  <div class="user-avatar-badge" style="width:34px; height:34px; min-width:34px; font-size:12px; font-weight:700;">${sanitize(init2)}</div>
                </div>
              </div>

              <!-- Card Bottom Bar -->
              <div style="display:flex; justify-content:space-between; align-items:center; padding-top:10px; border-top:1px solid var(--border-light); font-size:11.5px; flex-wrap:wrap; gap:8px;">
                <div style="color:var(--text-muted); font-size:11px;">
                  <span>Aktivitas Terakhir: <strong>${lastContribFormatted}</strong></span>
                </div>
                <div style="display:flex; gap:6px;">
                  <button class="btn-unified" style="font-size:11px; padding:3px 8px;" onclick="window.swapCoupleRoles(${pkg.id})" title="Tukar posisi Partner 1 &amp; Partner 2">Swap Roles</button>
                  <button class="btn-unified" style="font-size:11px; padding:3px 8px; color:var(--danger); border-color:color-mix(in srgb, var(--danger) 35%, transparent);" onclick="window.unlinkSpecificCouple(${pkg.id}, '${sanitize(pkgTitle)}')" title="Hapus paket pasangan ini">Unlink</button>
                </div>
              </div>
            </div>
          `;
        }).join('');
      }
      if (emptyContainer) emptyContainer.style.display = 'none';

      if (namesEl) namesEl.textContent = `${packages.length} Active Couple${packages.length > 1 ? 's' : ''}`;
      if (statusEl) {
        statusEl.innerHTML = `<span style="font-weight:600; color:var(--text-main);">${packages.length} Pasangan Terdaftar</span><br>` +
          `<span style="color:var(--c2); font-weight:600;">Sinergi Leaderboard Aktif</span>`;
      }
    } else {
      if (activeContainer) {
        activeContainer.style.display = 'none';
        activeContainer.innerHTML = '';
      }
      if (emptyContainer) emptyContainer.style.display = 'block';

      if (widget) widget.style.display = 'none';
      if (namesEl) namesEl.textContent = 'Belum Dikonfigurasi';
      if (statusEl) {
        statusEl.innerHTML = `<span id="coupleSidebarNames" style="font-weight:600; color:var(--text-muted);">Belum Dikonfigurasi</span><br>` +
          `<span style="color:var(--text-muted);">Klik Configure untuk menghubungkan</span>`;
      }
    }

    window.updateCoupleSelectionPreview();
  } catch (err) {
    console.warn('Failed to load couple package status:', err);
  }
}
window.loadCouplePackageStatus = loadCouplePackageStatus;

window.openManageCoupleModal = async function() {
  const modal = document.getElementById('manageCoupleModal');
  if (!modal) return;

  // Ensure user cache is populated
  if (!window.allUsersCache || window.allUsersCache.length === 0) {
    if (typeof loadUsers === 'function') {
      try { await loadUsers(); } catch(e) {}
    }
  }

  const p1Select = document.getElementById('selectCouplePartner1');
  const p2Select = document.getElementById('selectCouplePartner2');

  if (p1Select && p2Select) {
    const rawUsers = (window.allUsersCache || window.lastLoadedUsers || []);
    const users = rawUsers
      .filter(u => !u.is_guest && !(u.user_metadata && u.user_metadata.is_guest) && u.email)
      .slice()
      .sort((a, b) => {
        const nameA = (a.user_metadata?.username || a.email || '').toLowerCase();
        const nameB = (b.user_metadata?.username || b.email || '').toLowerCase();
        return nameA.localeCompare(nameB);
      });

    let opts1 = '<option value="">-- Pilih Partner 1 --</option>';
    let opts2 = '<option value="">-- Pilih Partner 2 --</option>';

    users.forEach(u => {
      const email = u.email || '';
      const name = u.user_metadata?.username || email.split('@')[0] || 'Unknown';
      const optHtml = `<option value="${sanitize(email)}">${sanitize(name)} (${sanitize(email)})</option>`;
      opts1 += optHtml;
      opts2 += optHtml;
    });

    p1Select.innerHTML = opts1;
    p2Select.innerHTML = opts2;
    p1Select.value = '';
    p2Select.value = '';
  }

  const pkgNameInput = document.getElementById('inputCouplePackageName');
  if (pkgNameInput) pkgNameInput.value = '';

  await loadCouplePackageStatus();

  const pkgs = window.couplePackageConfig?.packages || [];
  if (pkgs.length > 0) {
    window.switchCoupleModalTab('active');
  } else {
    window.switchCoupleModalTab('new');
  }

  window.updateCoupleSelectionPreview();

  if (window.ModalManager) {
    window.ModalManager.open(modal);
  } else {
    modal.classList.add('active');
  }
};

window.saveCouplePackage = async function() {
  const token = sessionToken || window.sessionToken;
  const p1Select = document.getElementById('selectCouplePartner1');
  const p2Select = document.getElementById('selectCouplePartner2');
  const pkgNameInput = document.getElementById('inputCouplePackageName');
  const btnSave = document.getElementById('btnSaveCouplePackage');

  const p1Email = p1Select ? p1Select.value.trim() : '';
  const p2Email = p2Select ? p2Select.value.trim() : '';
  const pkgName = pkgNameInput ? pkgNameInput.value.trim() : '';

  if (!p1Email || !p2Email) {
    customAlert('Silakan pilih kedua partner terlebih dahulu.');
    return;
  }

  if (p1Email.toLowerCase() === p2Email.toLowerCase()) {
    customAlert('Partner 1 dan Partner 2 tidak boleh orang yang sama!');
    return;
  }

  const saveAction = async () => {
    try {
      const res = await fetch('/api/contributions', {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          'Authorization': `Bearer ${token}`
        },
        body: JSON.stringify({
          action: 'set_couple_package',
          partner1_email: p1Email,
          partner2_email: p2Email,
          package_name: pkgName
        })
      });

      const data = await res.json();
      if (res.ok && data.success) {
        showToast('Paket pasangan baru berhasil ditambahkan!', 'success');
        if (pkgNameInput) pkgNameInput.value = '';
        if (p1Select) p1Select.value = '';
        if (p2Select) p2Select.value = '';
        await loadCouplePackageStatus();
        window.switchCoupleModalTab('active');
        if (typeof window.loadContributions === 'function') {
          window.loadContributions();
        }
      } else {
        showToast('Gagal menambahkan pasangan: ' + (data.error || 'Server error'), 'error');
        customAlert(data.error || 'Gagal menambahkan pasangan.');
      }
    } catch (err) {
      showToast('Network error: ' + err.message, 'error');
    }
  };

  if (typeof withButtonLoading === 'function' && btnSave) {
    await withButtonLoading(btnSave, saveAction, 'Menyimpan...');
  } else {
    await saveAction();
  }
};
