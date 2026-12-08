// Refresh button and content mount settings
    // Actions
    document.getElementById('btnRefresh').onclick = () => loadTree();

    // Repo Mount UI Controls
    const mountSelect = document.getElementById('repoMountSelect');
    if (mountSelect) {
      mountSelect.onchange = (e) => {
        window.currentMountMode = e.target.value;
        loadTree();
      };
    }

    const btnSyncMount = document.getElementById('btnSyncMount');
    if (btnSyncMount) {
      btnSyncMount.onclick = async () => {
        btnSyncMount.disabled = true;
        const origHtml = btnSyncMount.innerHTML;
        btnSyncMount.innerHTML = '<span class="spin-inline" style="display:inline-block;width:12px;height:12px;border:2px solid currentColor;border-top-color:transparent;border-radius:50%;animation:s 0.8s linear infinite;"></span> Syncing...';
        try {
          const res = await adminAction('sync_mount');
          if (res.success) {
            showToast(res.message || 'Repositories successfully synced!', 'success');
            await loadTree();
          } else {
            showToast('Sync failed: ' + (res.error || 'Unknown error'), 'error');
          }
        } catch(e) {
          showToast('Sync error: ' + e.message, 'error');
        } finally {
          btnSyncMount.disabled = false;
          btnSyncMount.innerHTML = origHtml;
        }
      };
    }

    const mountModal = document.getElementById('mountSettingsModal');
    const btnMountSettings = document.getElementById('btnMountSettings');
    if (btnMountSettings && mountModal) {
      btnMountSettings.onclick = async () => {
        try {
          const res = await adminAction('get_mount_config');
          if (res.success && res.config) {
            const c = res.config;
            const p = document.getElementById('mountPrimaryRepo'); if (p) p.value = c.primaryRepo || 'MR-CAPSULES-CONTENT';
            const f = document.getElementById('mountFallbackRepo'); if (f) f.value = c.fallbackRepo || 'MR-CAPSULES';
            const o = document.getElementById('mountOwner'); if (o) o.value = c.owner || 'alchemist4real';
            const b = document.getElementById('mountBranch'); if (b) b.value = c.branch || 'main';
            const m = document.getElementById('mountDefaultMode'); if (m) m.value = c.activeMount || 'ALL';
            const cdn = document.getElementById('mountCdnProvider'); if (cdn) cdn.value = c.cdnProvider || 'jsdelivr';
          }
        } catch(e) {}
        ModalManager.open(mountModal);
      };
    }

    const btnCloseMount = document.getElementById('btnCloseMountSettings');
    const btnCancelMount = document.getElementById('btnCancelMountSettings');
    if (btnCloseMount && mountModal) btnCloseMount.onclick = () => ModalManager.close(mountModal);
    if (btnCancelMount && mountModal) btnCancelMount.onclick = () => ModalManager.close(mountModal);

    const btnSaveMount = document.getElementById('btnSaveMountSettings');
    if (btnSaveMount && mountModal) {
      btnSaveMount.onclick = async () => {
        const payload = {
          primaryRepo: (document.getElementById('mountPrimaryRepo')?.value || 'MR-CAPSULES-CONTENT').trim(),
          fallbackRepo: (document.getElementById('mountFallbackRepo')?.value || 'MR-CAPSULES').trim(),
          owner: (document.getElementById('mountOwner')?.value || 'alchemist4real').trim(),
          branch: (document.getElementById('mountBranch')?.value || 'main').trim(),
          activeMount: document.getElementById('mountDefaultMode')?.value || 'ALL',
          cdnProvider: document.getElementById('mountCdnProvider')?.value || 'jsdelivr'
        };
        btnSaveMount.disabled = true;
        btnSaveMount.textContent = 'Saving...';
        try {
          const res = await adminAction('update_mount_config', { config: payload });
          if (res.success) {
            showToast('Mount config saved to Supabase!', 'success');
            ModalManager.close(mountModal);
            window.currentMountMode = payload.activeMount;
            if (mountSelect) mountSelect.value = payload.activeMount;
            await loadTree();
          } else {
            showToast('Save failed: ' + (res.error || 'Unknown error'), 'error');
          }
        } catch(e) {
          showToast('Save error: ' + e.message, 'error');
        } finally {
          btnSaveMount.disabled = false;
          btnSaveMount.textContent = 'Save to Supabase';
        }
      };
    }
