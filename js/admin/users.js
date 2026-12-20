// Users tab: load, dashboard stats, render, filters

    // Users Logic
    window.loadUsers = loadUsers;
    async function loadUsers(divIdFilter = null, forceRefresh = false) {
      if (divIdFilter !== null) {
        window.currentDivisionId = divIdFilter;
      }

      // Fast-path: Instant in-memory filter if cache already exists and not forcing a fresh fetch
      if (!forceRefresh && Array.isArray(window.allUsersCache) && window.allUsersCache.length > 0) {
        if (window.applyUserFilters) {
          window.applyUserFilters();
        }
        return;
      }

      const userBrowser = document.getElementById('userBrowser');
      // Only show full loading spinner if cache is completely empty (first cold load)
      if (!window.allUsersCache || window.allUsersCache.length === 0) {
        userBrowser.innerHTML = window.MxLoader
          ? '<div class="mxl-inline">' + MxLoader.markup('mxl-sm') + '<div class="mxl-status">LOADING…</div></div>'
          : '<div class="mxl-inline"><div class="mxl-status">LOADING…</div></div>';
      }

      // Use cached banned devices to avoid redundant API calls on every loadUsers
      let bannedDevs = window._cachedBannedDevices || [];
      if (!window._cachedBannedDevices) {
        try {
           const cfgData = await adminAction('get_config');
           if (cfgData && cfgData.success && cfgData.config) {
             bannedDevs = cfgData.config.bannedDevices || [];
             window._cachedBannedDevices = bannedDevs;
           }
        } catch(e) { console.error("Error fetching config for banned devs:", e); }
      }

      const userController = new AbortController();
      const userTimeoutId = setTimeout(() => userController.abort(), 30000);
      try {
        const res = await fetch('/api/admin', {
          method: 'POST',
          headers: { 'Content-Type': 'application/json', 'Authorization': `Bearer ${sessionToken}` },
          body: JSON.stringify({ action: 'get_users' }),
          signal: userController.signal
        });
        clearTimeout(userTimeoutId);
        const data = await res.json();
        if (data.success) {
          window.allUsersCache = data.users;
          window.lastLoadedUsers = data.users;
          window.lastBannedDevs = bannedDevs;

          renderUsers(data.users, bannedDevs);
          
          const dashTotalUsers = document.getElementById('dashTotalUsers');
          if (dashTotalUsers) dashTotalUsers.textContent = data.users.length;
          // get_users also carries the all-time usage total: start the uptime counter from it
          if (data.globalStats && data.globalStats.total_uptime !== undefined) {
            window.lastKnownUptime = Number(data.globalStats.total_uptime) || 0;
            window.lastFetchTime = Date.now();
            const uptimeEl = document.getElementById('dashTotalUptime');
            if (uptimeEl) uptimeEl.textContent = fmtTime(window.lastKnownUptime);
          }
          window.dispatchEvent(new CustomEvent('admin:users', { detail: { users: data.users, bannedDevices: bannedDevs } }));

          if (window.applyUserFilters) {
            window.applyUserFilters();
          }
        } else {
          const errBox = document.createElement('div');
          errBox.style.cssText = 'padding:48px; color:var(--danger); text-align:center;';
          errBox.textContent = "Couldn't load people: " + (data.error || 'unknown error');
          userBrowser.replaceChildren(errBox);
        }
      } catch (e) {
        clearTimeout(userTimeoutId);
        const errBox = document.createElement('div');
        errBox.style.cssText = 'padding:48px; color:var(--danger); text-align:center;';
        errBox.textContent = "Couldn't load people: " + (e && e.name === 'AbortError' ? 'timed out (30 s)' : (e && e.message ? e.message : String(e)));
        userBrowser.replaceChildren(errBox);
      }
    }

    function fmtTime(sec) {
      sec = parseInt(sec, 10) || 0;
      const d = Math.floor(sec / 86400);
      const h = Math.floor((sec % 86400) / 3600).toString().padStart(2, '0');
      const m = Math.floor((sec % 3600) / 60).toString().padStart(2, '0');
      const s = (sec % 60).toString().padStart(2, '0');
      if (d > 0) return d + 'd ' + h + ':' + m + ':' + s;
      return h + ':' + m + ':' + s;
    }

    function renderDashboard(users, globalStats) {
      document.getElementById('dashTotalUsers').textContent = users.length;
      
      // Use globalStats from the backend API (bypasses RLS)
      var uptimeEl = document.getElementById('dashTotalUptime');
      if (globalStats && globalStats.total_uptime !== undefined) {
        window.lastKnownUptime = globalStats.total_uptime;
        window.lastFetchTime = Date.now();
        uptimeEl.textContent = fmtTime(globalStats.total_uptime);
      } else {
        uptimeEl.textContent = '00:00:00';
      }
      
      // Populate hybrid logs from user data (local only, no DB upserts)
      // Only do this once to avoid re-processing on every renderDashboard call
      if (!window._dashboardLogsPopulated) {
        window._dashboardLogsPopulated = true;
        users.forEach(function(u) {
          if (!u.last_sign_in_at) return;
          var meta = u.user_metadata || {};
          var devArr = Array.isArray(meta.devices) ? meta.devices : [];
          var devStr = devArr.length > 0 ? devArr.map(function(d){ return d.name || d.id.substr(0,10); }).join(', ') : (meta.deviceId || 'Unknown');
          
          var logEntry = {
             id: 'login_' + u.id + '_' + u.last_sign_in_at,
             type: 'login',
             time: new Date(u.last_sign_in_at).getTime(),
             user: (meta.username || (u.email ? u.email.split('@')[0] : 'User')),
             email: u.email,
             devStr: devStr
          };
          // Push directly to the array WITHOUT calling addHybridLog (which does DB upsert)
          var exists = window.hybridLogs.find(function(l) { return l.id === logEntry.id; });
          if (!exists) window.hybridLogs.push(logEntry);
        });
        window.hybridLogs.sort(function(a, b) { return b.time - a.time; });
        if (window.hybridLogs.length > 200) window.hybridLogs = window.hybridLogs.slice(0, 200);
        window.renderHybridLogs();
      }
    }

    window.userViewMode = localStorage.getItem('mrc_user_view_mode') || 'grid';

    window.toggleUserViewMode = function() {
      window.userViewMode = window.userViewMode === 'grid' ? 'table' : 'grid';
      localStorage.setItem('mrc_user_view_mode', window.userViewMode);
      updateUserViewModeUI();
    };

    function updateUserViewModeUI() {
      const gridEl = document.getElementById('userBrowser');
      const tableEl = document.getElementById('userTableWrapper');
      const labelEl = document.getElementById('userViewModeLabel');
      const iconEl = document.getElementById('iconUserViewMode');

      if (!gridEl || !tableEl) return;

      if (window.userViewMode === 'table') {
        gridEl.classList.add('hidden');
        tableEl.classList.remove('hidden');
        if (labelEl) labelEl.textContent = 'Grid';
        if (iconEl) {
          iconEl.innerHTML = '<rect x="3" y="3" width="7" height="7"></rect><rect x="14" y="3" width="7" height="7"></rect><rect x="14" y="14" width="7" height="7"></rect><rect x="3" y="14" width="7" height="7"></rect>';
        }
      } else {
        gridEl.classList.remove('hidden');
        tableEl.classList.add('hidden');
        if (labelEl) labelEl.textContent = 'Table';
        if (iconEl) {
          iconEl.innerHTML = '<line x1="8" y1="6" x2="21" y2="6"></line><line x1="8" y1="12" x2="21" y2="12"></line><line x1="8" y1="18" x2="21" y2="18"></line><line x1="3" y1="6" x2="3.01" y2="6"></line><line x1="3" y1="12" x2="3.01" y2="12"></line><line x1="3" y1="18" x2="3.01" y2="18"></line>';
        }
      }
    }

    function bindUserActionEvents(cardOrRow, u, email, isBanned) {
      const btnMake = cardOrRow.querySelector('.btn-make-admin');
      if (btnMake) {
        btnMake.onclick = async () => {
          if (await customConfirm(`Make ${email} an admin?`, '', 'Make admin')) {
            await withButtonLoading(btnMake, async () => {
              await adminAction('add_admin', { targetUserId: u.id, identifier: email });
              loadUsers();
            }, 'SAVING…');
          }
        };
      }

      const btnRevoke = cardOrRow.querySelector('.btn-revoke');
      if (btnRevoke) {
        btnRevoke.onclick = async () => {
          if (await customConfirm(`Remove admin from ${email}?`, '', 'Remove')) {
            await withButtonLoading(btnRevoke, async () => {
              await adminAction('remove_admin', { identifier: email });
              loadUsers();
            }, 'SAVING…');
          }
        };
      }

      const btnBan = cardOrRow.querySelector('.btn-ban');
      if (btnBan) {
        btnBan.onclick = async () => {
          const actionText = isBanned ? 'unban' : 'ban';
          if (await customConfirm(`${isBanned ? 'Unban' : 'Ban'} ${email}?`, '', isBanned ? 'Unban' : 'Ban')) {
            await withButtonLoading(btnBan, async () => {
              await adminAction('ban_user', { userId: u.id, banned: !isBanned });
              loadUsers();
            }, 'SAVING…');
          }
        };
      }

      const btnTimeline = cardOrRow.querySelector('.btn-user-timeline');
        if (btnTimeline) {
          btnTimeline.onclick = () => {
            const uName = btnTimeline.getAttribute('data-username') || (u.user_metadata && (u.user_metadata.username || u.user_metadata.full_name)) || (email || '').split('@')[0] || 'User';
            window.openUserTimeline(u.id, email, uName);
          };
        }

        const btnReset = cardOrRow.querySelector('.btn-reset-pwd');
      if (btnReset) {
        btnReset.onclick = async () => {
          const newPassword = await customPrompt(`New password for ${email}`, 'MrCapsules2026!', 'Reset');
          if (newPassword && newPassword.trim() !== '') {
            if (newPassword.trim().length < 6) {
              customAlert('Use at least 6 characters.');
              return;
            }
            await withButtonLoading(btnReset, async () => {
              const res = await adminAction('reset_user_password', { userId: u.id, newPassword: newPassword.trim() });
              if (res && res.success) {
                showToast('Password reset for ' + email, 'success');
              }
            }, 'RESETTING…');
          }
        };
      }

      const btnDel = cardOrRow.querySelector('.btn-del-user');
      if (btnDel) {
        btnDel.onclick = async () => {
          if (await customConfirm(`Delete ${email} for good? This can't be undone.`, '', 'Delete')) {
            await withButtonLoading(btnDel, async () => {
              await adminAction('delete_user', { userId: u.id });
              loadUsers();
            }, 'DELETING…');
          }
        };
      }

      const btnRemoveDiv = cardOrRow.querySelector('.btn-remove-div');
      if (btnRemoveDiv) {
        btnRemoveDiv.onclick = async (e) => {
          const targetEmail = e.target.getAttribute('data-email');
          if (window.removeMember) {
            window.removeMember(targetEmail, window.currentDivisionId);
          }
        };
      }

      const devBtns = cardOrRow.querySelectorAll('.btn-block-dev');
      devBtns.forEach(btn => {
        btn.onclick = async (e) => {
          const devId = e.target.getAttribute('data-dev');
          const currentlyBanned = e.target.getAttribute('data-banned') === 'true';
          if (!devId) return;

          if (!await customConfirm(currentlyBanned ? 'Unblock this device?' : 'Block this device?', '', currentlyBanned ? 'Unblock' : 'Block')) return;

          await withButtonLoading(btn, async () => {
            try {
              const cfgData = await adminAction('get_config');
              if (!cfgData || !cfgData.success) throw new Error(cfgData?.error || "Couldn't load settings");
              const configObj = cfgData.config || {};
              let arr = configObj.bannedDevices || [];

              if (currentlyBanned) {
                arr = arr.filter(id => id !== devId);
              } else {
                if (!arr.includes(devId)) arr.push(devId);
              }

              await adminAction('update_config', { bannedDevices: arr });
              window._cachedBannedDevices = arr;

              if (window.sessionRoom) {
                try {
                  if (!currentlyBanned) {
                    await window.sessionRoom.send({ type: 'broadcast', event: 'ban_device', payload: { deviceId: devId } });
                  } else {
                    await window.sessionRoom.send({ type: 'broadcast', event: 'unban_device', payload: { deviceId: devId } });
                  }
                } catch (realtimeErr) { console.warn('Realtime notify failed:', realtimeErr); }
              }
              loadUsers();
            } catch (err) {
              customAlert("Couldn't save: " + err.message);
            }
          }, 'SAVING…');
        };
      });

      const deleteDevBtns = cardOrRow.querySelectorAll('.btn-delete-dev');
      deleteDevBtns.forEach(btn => {
        btn.onclick = async (e) => {
          const devId = e.target.getAttribute('data-dev');
          const targetUserId = e.target.getAttribute('data-userid');
          const targetEmail = e.target.getAttribute('data-email');
          if (!devId || !targetUserId) return;

          if (!await customConfirm(`Delete device "${devId.substr(0,14)}…" from ${targetEmail}?`, '', 'Delete')) return;

          await withButtonLoading(btn, async () => {
            try {
              const res = await adminAction('remove_user_device', { userId: targetUserId, deviceId: devId });
              if (res && res.success) {
                showToast(`Device removed from ${targetEmail}`, 'success');
                loadUsers();
              } else {
                throw new Error(res ? res.error : "Couldn't delete the device");
              }
            } catch (err) {
              customAlert("Couldn't delete the device: " + err.message);
            }
          }, 'DELETING…');
        };
      });
    }

    function isCoupleMember(user, coupleConfig) {
      if (!user || !coupleConfig || !coupleConfig.enabled) return false;
      const email = (user.email || '').toLowerCase();
      const couple = coupleConfig.couple || [];
      return couple.some(p => {
        if (user.id && p.id && user.id === p.id) return true;
        if (email && p.email && email === p.email.toLowerCase()) return true;
        return false;
      });
    }
    window.isCoupleMember = isCoupleMember;

    function renderUsers(users, bannedDevs) {
      bannedDevs = bannedDevs || [];
      const userBrowser = document.getElementById('userBrowser');
      const userTableBody = document.getElementById('userTableBody');
      const summaryEl = document.getElementById('userCountSummary');
      const itemCountEl = document.getElementById('itemCount');

      if (userBrowser) userBrowser.innerHTML = '';
      if (userTableBody) userTableBody.innerHTML = '';
      // A newer render invalidates any chunks still queued from an older one.
      const userRenderToken = window._userRenderToken = (window._userRenderToken || 0) + 1;

      let adminCount = 0;
      let bannedCount = 0;
      let guestCount = 0;

      const isUserGuest = (userObj) => {
        if (!userObj) return false;
        const m = userObj.user_metadata || {};
        const em = (userObj.email || '').toLowerCase();
        const un = (m.username || em.split('@')[0] || '').toLowerCase();
        return m.is_guest === true || em.startsWith('guest_') || un.startsWith('guest_') || (em.includes('@mrcapsules.com') && em.startsWith('guest'));
      };

      users.forEach(u => {
        const meta = u.user_metadata || {};
        const appMeta = u.app_metadata || {};
        if (u.role === 'admin' || u.role === 'superadmin') adminCount++;
        if (appMeta.banned === true || meta.banned === true) bannedCount++;
        if (isUserGuest(u)) guestCount++;
      });

      const statsText = `Total: ${users.length} · Admins: ${adminCount} · Guests: ${guestCount} · Banned: ${bannedCount}`;
      if (summaryEl) summaryEl.textContent = statsText;
      if (itemCountEl) itemCountEl.textContent = `${users.length} users`;

      if (users.length === 0) {
        const emptyHtml = '<div style="grid-column: 1 / -1; padding: 48px 24px; color: var(--text-muted); text-align: center; font-family: var(--font-primary); font-size: 15px;">NOBODY HERE YET</div>';
        if (userBrowser) userBrowser.innerHTML = emptyHtml;
        if (userTableBody) userTableBody.innerHTML = `<tr><td colspan="7" style="padding: 36px; text-align: center; color: var(--text-muted); font-family: var(--font-primary);">NOBODY HERE YET</td></tr>`;
        return;
      }

      const cardFrag = document.createDocumentFragment();
      const rowFrag = document.createDocumentFragment();
      const renderUser = u => {
        const email = u.email || '';
        const meta = u.user_metadata || {};
        const appMeta = u.app_metadata || {};
        const username = meta.username || email.split('@')[0] || 'Anonymous';
        const isBanned = appMeta.banned === true || meta.banned === true;
        const isOwner = u.role === 'superadmin';
        const isAdmin = u.role === 'admin' || isOwner;
        const division = meta.division || '';
        const isGuest = isUserGuest(u);
        const isCoupleUser = window.couplePackageConfig && window.couplePackageConfig.enabled && isCoupleMember(u, window.couplePackageConfig);

        const devices = Array.isArray(meta.devices) ? meta.devices.slice() : [];
        if (typeof meta.deviceId === 'string' && !devices.some(d => d.id === meta.deviceId)) {
          devices.push({ id: meta.deviceId, added: u.created_at });
        }

        let initials = (username.length >= 2 ? username.substring(0, 2) : username).toUpperCase();
        if (!initials.trim()) initials = 'U';

        let badgesHtml = '';
        if (isOwner) badgesHtml += '<span class="badge badge-admin">OWNER</span>';
        else if (isAdmin) badgesHtml += '<span class="badge badge-admin">ADMIN</span>';
        else if (isGuest) badgesHtml += '<span class="badge badge-guest">GUEST</span>';
        else badgesHtml += '<span class="badge badge-member">MEMBER</span>';
        if (isCoupleUser) badgesHtml += '<span class="badge badge-couple"><svg viewBox="0 0 24 24" width="10" height="10" fill="none" stroke="currentColor" stroke-width="2.5" stroke-linecap="round" stroke-linejoin="round"><path d="M10 13a5 5 0 0 0 7.54.54l3-3a5 5 0 0 0-7.07-7.07l-1.72 1.71"></path><path d="M14 11a5 5 0 0 0-7.54-.54l-3 3a5 5 0 0 0 7.07 7.07l1.71-1.71"></path></svg>COUPLE</span>';
        if (division) badgesHtml += `<span class="badge badge-division">${sanitize(division.toUpperCase())}</span>`;
        if (isBanned) badgesHtml += '<span class="badge badge-banned">BANNED</span>';

        let deviceRowsHtml = '';
        if (devices.length > 0) {
          // Sort devices: most recently seen first
          devices.sort((a, b) => {
            const ta = a.last_seen ? new Date(a.last_seen).getTime() : 0;
            const tb = b.last_seen ? new Date(b.last_seen).getTime() : 0;
            return tb - ta;
          });
          devices.forEach(dev => {
            const isDevBanned = bannedDevs.includes(dev.id);
            const devName = dev.name || 'Unknown';
            // Calculate relative last-seen time
            let lastSeenStr = '';
            let isStale = false;
            if (dev.last_seen) {
              const diff = Date.now() - new Date(dev.last_seen).getTime();
              const mins = Math.floor(diff / 60000);
              const hrs = Math.floor(diff / 3600000);
              const days = Math.floor(diff / 86400000);
              if (mins < 2) lastSeenStr = 'just now';
              else if (mins < 60) lastSeenStr = mins + 'm ago';
              else if (hrs < 24) lastSeenStr = hrs + 'h ago';
              else lastSeenStr = days + 'd ago';
              isStale = days > 30;
            } else {
              lastSeenStr = 'never';
              isStale = true;
            }
            const staleStyle = isStale ? 'opacity:0.45; text-decoration:line-through;' : '';
            const safariBadge = dev.is_safari ? '<span class="adm-safari-tag" style="font-size:9.5px; background:rgba(59,130,246,0.15); color:#60a5fa; border:1px solid rgba(59,130,246,0.3); padding:1px 4px; border-radius:3px; margin-left:5px; font-weight:600;" title="Safari device">SAFARI</span>' : '';
            const locationStr = (dev.city || dev.country) ? ` · ${dev.city ? sanitize(dev.city) + ', ' : ''}${sanitize(dev.country || '')}` : '';
            const ipHashStr = dev.ip_hash ? ` · <span style="font-family:var(--font-mono, monospace); font-size:10px; opacity:0.75;" title="IP hash (salted)">#${sanitize(dev.ip_hash.substring(0, 8))}</span>` : '';

            deviceRowsHtml += `
              <div class="user-device-item" style="${staleStyle}">
                <div style="display:flex; flex-direction:column; gap:2px; min-width:0; flex:1;">
                  <span class="user-device-id" title="${sanitize(dev.id)}" style="font-weight:500;">${sanitize(devName)}${safariBadge}</span>
                  <span style="font-size:11px; color:var(--text-muted);">${sanitize(dev.id.substring(0, 12))}… · ${lastSeenStr}${locationStr}${ipHashStr}</span>
                </div>
                <div class="user-device-actions">
                  <button class="btn-dev-action ${isDevBanned ? '' : 'danger'} btn-block-dev" data-dev="${sanitize(dev.id)}" data-banned="${isDevBanned}">
                    ${isDevBanned ? 'Unban' : 'Block'}
                  </button>
                  <button class="btn-dev-action danger btn-delete-dev" data-dev="${sanitize(dev.id)}" data-userid="${sanitize(u.id)}" data-email="${sanitize(email)}" title="Remove device">
                    Delete
                  </button>
                </div>
              </div>
            `;
          });
        }

        let actionsHtml = '';
        if (window.isSuperAdmin && isOwner) {
          // the owner can't be demoted, banned or deleted from here
          actionsHtml += `<button class="btn-card btn-user-timeline" data-id="${sanitize(u.id)}" data-email="${sanitize(email)}" data-username="${sanitize(username)}">Timeline</button>`;
        } else if (window.isSuperAdmin) {
          if (window.currentDivisionId && window.currentDivisionId !== 'all') {
            actionsHtml += `<button class="btn-card danger btn-remove-div" data-email="${sanitize(email)}">Remove from team</button>`;
          }
          if (isAdmin) {
            actionsHtml += `<button class="btn-card btn-revoke" data-target="${sanitize(email)}">Revoke Admin</button>`;
          } else {
            actionsHtml += `<button class="btn-card primary btn-make-admin" data-target="${sanitize(email)}">Make Admin</button>`;
          }
          actionsHtml += `<button class="btn-card ${isBanned ? 'primary' : 'danger'} btn-ban" data-id="${sanitize(u.id)}" data-banned="${isBanned}">${isBanned ? 'Unban' : 'Ban'}</button>`;
          actionsHtml += `<button class="btn-card primary btn-reset-pwd" data-id="${sanitize(u.id)}">Reset password</button>`;
          actionsHtml += `<button class="btn-card btn-user-timeline" data-id="${sanitize(u.id)}" data-email="${sanitize(email)}" data-username="${sanitize(username)}">Timeline</button>`;
          actionsHtml += `<button class="btn-card danger btn-del-user" data-id="${sanitize(u.id)}">Delete</button>`;
        }

        const isOnline = window.onlineUserEmails ? window.onlineUserEmails.has(email.toLowerCase()) : false;
        const searchKeywords = `${username.toLowerCase()} ${email.toLowerCase()} ${(division || '').toLowerCase()}`;

        // Render Card for Grid View
        if (userBrowser) {
          const card = document.createElement('div');
          card.className = 'user-card';
          card.setAttribute('data-banned', isBanned ? 'true' : 'false');
          card.setAttribute('data-admin', isAdmin ? 'true' : 'false');
          card.setAttribute('data-online', isOnline ? 'true' : 'false');
          card.setAttribute('data-guest', isGuest ? 'true' : 'false');
          card.setAttribute('data-division', (division || '').toLowerCase());
          card.setAttribute('data-email', email.toLowerCase());
          card.setAttribute('data-search', searchKeywords);

          const joinedDate = u.created_at ? new Date(u.created_at).toLocaleDateString('en-GB') : '-';

          card.innerHTML = `
            <div class="user-card-header">
              <div class="user-avatar-badge">${sanitize(initials)}</div>
              <div class="user-card-main-info">
                <div class="user-card-top-line">
                  <div class="user-username">${sanitize(username)}</div>
                </div>
                <div class="user-email-text" title="${sanitize(email)}">${sanitize(email || 'No email')}</div>
                <div class="user-badges-wrap">${badgesHtml}</div>
              </div>
            </div>
            <div style="display:flex; justify-content:space-between; font-size:12px; color:var(--text-muted); font-family:var(--font-secondary); padding: 2px 0;">
              <span>Joined: ${joinedDate}</span>
              <span>${devices.length} Device${devices.length === 1 ? '' : 's'}</span>
            </div>
            ${devices.length > 0 ? `
              <div class="user-device-drawer">
                <div class="user-device-drawer-header btn-toggle-dev-list" onclick="const dl = this.nextElementSibling; dl.style.display = (dl.style.display === 'none' || !dl.style.display) ? 'flex' : 'none';">
                  <span class="device-count-badge">Devices (${devices.length})</span>
                  <span>Show</span>
                </div>
                <div class="user-device-list" style="display:none;">
                  ${deviceRowsHtml}
                </div>
              </div>
            ` : ''}
            <div class="card-actions">${actionsHtml}</div>
          `;

          bindUserActionEvents(card, u, email, isBanned);
          cardFrag.appendChild(card);
        }

        // Render Row for Table View
        if (userTableBody) {
          const tr = document.createElement('tr');
          tr.className = 'user-table-row';
          tr.setAttribute('data-banned', isBanned ? 'true' : 'false');
          tr.setAttribute('data-admin', isAdmin ? 'true' : 'false');
          tr.setAttribute('data-online', isOnline ? 'true' : 'false');
          tr.setAttribute('data-guest', isGuest ? 'true' : 'false');
          tr.setAttribute('data-division', (division || '').toLowerCase());
          tr.setAttribute('data-email', email.toLowerCase());
          tr.setAttribute('data-search', searchKeywords);

          const joinedDate = u.created_at ? new Date(u.created_at).toLocaleDateString('en-GB') : '-';

          tr.innerHTML = `
            <td>
              <div style="display:flex; align-items:center; gap:8px;">
                <div class="user-avatar-badge" style="width:28px; height:28px; min-width:28px; font-size:11px;">${sanitize(initials)}</div>
                <span style="font-weight:700; color:var(--c3); font-family:var(--font-primary);">${sanitize(username)}</span>
              </div>
            </td>
            <td><span class="user-email-text" style="font-size:13px;">${sanitize(email || '-')}</span></td>
            <td><span class="badge badge-division">${sanitize(division ? division.toUpperCase() : 'NONE')}</span></td>
            <td>${isAdmin ? '<span class="badge badge-admin">ADMIN</span>' : (isGuest ? '<span class="badge badge-guest">GUEST</span>' : '<span class="badge badge-member">MEMBER</span>')}${isCoupleUser ? ' <span class="badge badge-couple"><svg viewBox="0 0 24 24" width="10" height="10" fill="none" stroke="currentColor" stroke-width="2.5" stroke-linecap="round" stroke-linejoin="round"><path d="M10 13a5 5 0 0 0 7.54.54l3-3a5 5 0 0 0-7.07-7.07l-1.72 1.71"></path><path d="M14 11a5 5 0 0 0-7.54-.54l-3 3a5 5 0 0 0 7.07 7.07l1.71-1.71"></path></svg>COUPLE</span>' : ''}</td>
            <td><span style="font-family:var(--font-secondary); font-size:12.5px;">${devices.length} Dev</span></td>
            <td><span style="font-family:var(--font-secondary); font-size:12px; color:var(--text-muted);">${joinedDate}</span></td>
            <td><div class="user-table-actions">${actionsHtml}</div></td>
          `;

          bindUserActionEvents(tr, u, email, isBanned);
          rowFrag.appendChild(tr);
        }
      };

      // Users go in 200 at a time; each chunk is inserted once and yields before the next.
      const USER_CHUNK = 200;
      let userIndex = 0;
      const renderUserChunk = () => {
        if (userRenderToken !== window._userRenderToken) return;
        const end = Math.min(userIndex + USER_CHUNK, users.length);
        for (; userIndex < end; userIndex++) renderUser(users[userIndex]);
        if (userBrowser) userBrowser.appendChild(cardFrag);
        if (userTableBody) userTableBody.appendChild(rowFrag);
        if (userIndex < users.length) {
          yieldToMain().then(renderUserChunk);
        } else {
          updateUserViewModeUI();
          if (window.applyUserFilters) window.applyUserFilters();
        }
      };
      renderUserChunk();
    }

    const btnRefreshDash = document.getElementById('btnRefreshDashboard');
    if (btnRefreshDash) {
      btnRefreshDash.onclick = async () => {
        await withButtonLoading(btnRefreshDash, async () => {
          if (window.fetchHybridLogs) await window.fetchHybridLogs();
          if (window.loadContributions) await window.loadContributions();
          if (window.loadUsers) await window.loadUsers();
          if (window.loadCouplePackageStatus) await window.loadCouplePackageStatus();
          if (window.refreshOverview) await window.refreshOverview();
          showToast('Refreshed', 'success');
        }, 'REFRESHING…');
      };
    }

    const btnGuestCleanup = document.getElementById('btnGuestCleanup');
    if (btnGuestCleanup) {
      btnGuestCleanup.onclick = async () => {
        const resultEl = document.getElementById('guestCleanupResult');
        const hoursInput = document.getElementById('guestCleanupHours');
        let maxAgeHours = parseInt(hoursInput && hoursInput.value, 10);
        if (!Number.isFinite(maxAgeHours) || maxAgeHours < 1) maxAgeHours = 24;
        resultEl.textContent = 'REMOVING…';
        resultEl.style.color = 'var(--text-muted)';
        await withButtonLoading(btnGuestCleanup, async () => {
          try {
            const data = await adminAction('cleanup_guests', { max_age_hours: maxAgeHours });
            if (data && data.success !== false) {
              resultEl.style.color = 'var(--text-main)';
              resultEl.textContent = `Removed ${data.deleted || 0} of ${data.total_guests_found || 0} guests older than ${data.max_age_hours || maxAgeHours} h` +
                ((data.failed || 0) > 0 ? ` · ${data.failed} failed` : '');
              showToast(`Removed ${data.deleted || 0} guests`, 'success');
              if (window.loadUsers) window.loadUsers();
              if ((data.failed || 0) > 0 && Array.isArray(data.errors) && data.errors.length > 0) {
                console.warn('cleanup_guests errors:', data.errors);
                const first = data.errors[0];
                showToast(`Some failed: ${(first.error || first.table || 'unknown error').slice(0, 120)}`, 'error');
              }
            } else {
              resultEl.style.color = 'var(--danger)';
              resultEl.textContent = `Couldn't remove guests: ${data?.error || 'unknown error'}`;
            }
          } catch(e) {
            resultEl.style.color = 'var(--danger)';
            resultEl.textContent = `Couldn't remove guests: ${e.message}`;
            showToast(e.message, 'error');
          }
        }, 'REMOVING…');
      };
    }

    window.currentFilter = 'all';
    window.applyUserFilters = function() {
        const searchInput = document.getElementById('searchUsersInput');
        const val = searchInput ? searchInput.value.toLowerCase().trim() : '';
        const currentDiv = (window.currentDivisionId || 'all').toLowerCase();
        const currentFilter = window.currentFilter || 'all';

        const cards = document.querySelectorAll('#userBrowser .user-card');
        const rows = document.querySelectorAll('#userTableBody .user-table-row');
        
        let visibleCount = 0;

        // Pre-compute division member emails set if a specific division is selected
        let divMemberEmails = null;
        if (currentDiv !== 'all' && window.divisionData) {
            const divObj = window.divisionData.find(d => (d.id || '').toLowerCase() === currentDiv);
            if (divObj && Array.isArray(divObj.members)) {
                divMemberEmails = new Set(divObj.members.map(m => (typeof m === 'string' ? m : m.email || '').toLowerCase()));
            }
        }

        function checkMatch(el) {
            // 1. Division / Category filter
            if (currentDiv !== 'all') {
                const elDiv = (el.getAttribute('data-division') || '').toLowerCase();
                const elEmail = (el.getAttribute('data-email') || '').toLowerCase();
                const matchesDiv = (elDiv === currentDiv) || (divMemberEmails && divMemberEmails.has(elEmail));
                if (!matchesDiv) return false;
            }

            // 2. Status filter
            if (currentFilter === 'banned' && el.getAttribute('data-banned') !== 'true') return false;
            if (currentFilter === 'admin' && el.getAttribute('data-admin') !== 'true') return false;
            if (currentFilter === 'online' && el.getAttribute('data-online') !== 'true') return false;
            if (currentFilter === 'guest' && el.getAttribute('data-guest') !== 'true') return false;

            // 3. Search query
            if (val) {
                const searchData = el.getAttribute('data-search') || '';
                if (!searchData.includes(val)) {
                    return false;
                }
            }

            return true;
        }

        cards.forEach(card => {
            const show = checkMatch(card);
            card.style.display = show ? '' : 'none';
            if (show) visibleCount++;
        });

        rows.forEach(row => {
            const show = checkMatch(row);
            row.style.display = show ? '' : 'none';
        });

        const counterEl = document.getElementById('userCountSummary');
        if (counterEl) {
            const total = (window.allUsersCache || window.lastLoadedUsers || []).length;
            counterEl.textContent = `${visibleCount} of ${total} people`;
        }

        // Show empty message if 0 visible
        let emptyMsgEl = document.getElementById('userEmptyFilterMsg');
        if (visibleCount === 0 && cards.length > 0) {
            if (!emptyMsgEl) {
                emptyMsgEl = document.createElement('div');
                emptyMsgEl.id = 'userEmptyFilterMsg';
                emptyMsgEl.style.cssText = 'grid-column: 1 / -1; padding: 48px 24px; color: var(--text-muted); text-align: center; font-family: var(--font-primary); font-size: 15px;';
                emptyMsgEl.textContent = 'NOBODY MATCHES THIS FILTER';
                const userBrowser = document.getElementById('userBrowser');
                if (userBrowser) userBrowser.appendChild(emptyMsgEl);
            } else {
                emptyMsgEl.style.display = '';
            }
        } else if (emptyMsgEl) {
            emptyMsgEl.style.display = 'none';
        }
    };

    const searchUsersInputEl = document.getElementById('searchUsersInput');
    if (searchUsersInputEl) {
      let searchDebounceTimer = null;
      searchUsersInputEl.addEventListener('input', () => {
        if (searchDebounceTimer) clearTimeout(searchDebounceTimer);
        searchDebounceTimer = setTimeout(() => {
          if (window.applyUserFilters) window.applyUserFilters();
        }, 80);
      });
    }

    // User Filter Buttons & Mobile Filter Dropdown wiring
    document.querySelectorAll('.user-filter').forEach(btn => {
      btn.onclick = () => {
        document.querySelectorAll('.user-filter').forEach(b => b.classList.remove('active'));
        btn.classList.add('active');
        window.currentFilter = btn.getAttribute('data-filter') || 'all';
        const mobileSelect = document.getElementById('mobileUserFilterSelect');
        if (mobileSelect) mobileSelect.value = window.currentFilter;
        if (window.applyUserFilters) window.applyUserFilters();
      };
    });

    const mobileFilterSelect = document.getElementById('mobileUserFilterSelect');
    if (mobileFilterSelect) {
      mobileFilterSelect.onchange = (e) => {
        window.currentFilter = e.target.value || 'all';
        document.querySelectorAll('.user-filter').forEach(b => {
          if (b.getAttribute('data-filter') === window.currentFilter) b.classList.add('active');
          else b.classList.remove('active');
        });
        if (window.applyUserFilters) window.applyUserFilters();
      };
    }
