// Login form, Supabase init, verifyAdmin and sign-out
    // Inline Login Form Helper for iPad/Private Browsing/Direct link access
    function showAdminLoginForm() {
      authOverlay.classList.remove('hidden');
      const spinner = document.getElementById('authSpinner');
      if (spinner) spinner.style.display = 'none';
      const authMsg = document.getElementById('authMessage');
      if (authMsg) authMsg.style.display = 'none';
      const loginForm = document.getElementById('adminLoginForm');
      if (loginForm) {
        loginForm.style.display = 'flex';
        const emailInput = document.getElementById('adminLoginEmail');
        const passInput = document.getElementById('adminLoginPassword');
        const submitBtn = document.getElementById('btnAdminLoginSubmit');
        const errEl = document.getElementById('adminLoginError');

        const doLogin = async () => {
          const email = emailInput?.value.trim();
          const password = passInput?.value;
          if (!email || !password) {
            if (errEl) { errEl.textContent = 'Enter your email and password.'; errEl.style.display = 'block'; }
            return;
          }
          if (errEl) errEl.style.display = 'none';
          if (submitBtn) { submitBtn.disabled = true; submitBtn.textContent = 'SIGNING IN…'; }
          try {
            const { data, error } = await supabaseClient.auth.signInWithPassword({ email, password });
            if (error) throw error;
            if (data && data.session) {
              loginForm.style.display = 'none';
              if (spinner) spinner.style.display = '';
              if (authMsg) { authMsg.style.display = ''; authMsg.textContent = 'CHECKING ACCESS…'; }
              await verifyAdmin(data.session);
            }
          } catch (err) {
            if (errEl) { errEl.textContent = err.message || "Couldn't sign in."; errEl.style.display = 'block'; }
          } finally {
            if (submitBtn) { submitBtn.disabled = false; submitBtn.textContent = 'Sign In'; }
          }
        };

        if (submitBtn) submitBtn.onclick = doLogin;
        if (passInput) passInput.onkeydown = (e) => { if (e.key === 'Enter') doLogin(); };
        if (emailInput) emailInput.onkeydown = (e) => { if (e.key === 'Enter') doLogin(); };
        setTimeout(() => emailInput?.focus(), 100);
      }
    }

    // Init Auth
    (async function initSupabaseAndAuth() {
        try {
            const envRes = await fetch('/api/env');
            const env = await envRes.json();
            supabaseClient = window.supabase.createClient(env.url, env.key);
            
            supabaseClient.auth.getSession().then(({ data: { session } }) => {
              if (session) {
                verifyAdmin(session);
              } else {
                showAdminLoginForm();
              }
            }).catch(err => {
              console.warn("Session error:", err);
              showAdminLoginForm();
            });

            supabaseClient.auth.onAuthStateChange((event, session) => {
              if (event === 'SIGNED_OUT') {
                showAdminLoginForm();
              } else if (event === 'SIGNED_IN' && session) {
                verifyAdmin(session);
              }
            });
        } catch (e) {
            console.error("Failed to load environment or initialize Supabase", e);
            redirectToHome("Couldn't start. Check your connection.");
        }
    })();

    // The dashboard sets itself up once per signed-in user. getSession and the
    // SIGNED_IN event both arrive on load, and supabase-js repeats SIGNED_IN when the
    // tab regains focus: those only refresh the token instead of reloading everything.
    let verifiedUserId = null;
    let verifyInFlight = null;
    async function verifyAdmin(session) {
      const uid = session && session.user && session.user.id;
      if (uid && uid === verifiedUserId) { sessionToken = session.access_token; return; }
      if (verifyInFlight && verifyInFlight.uid === uid) { sessionToken = session.access_token; return verifyInFlight.promise; }
      const promise = verifyAdminOnce(session).finally(() => { if (verifyInFlight && verifyInFlight.promise === promise) verifyInFlight = null; });
      verifyInFlight = { uid, promise };
      return promise;
    }

    async function verifyAdminOnce(session) {
      sessionToken = session.access_token;
      window.dispatchEvent(new CustomEvent('adminReady', { detail: { token: sessionToken } }));
      const badgeEl = document.getElementById('userBadge');
      const username = session.user.user_metadata?.username || session.user.email.split('@')[0];
      const email = session.user.email || '';
      const initials = (username.length >= 2 ? username.substring(0, 2) : username).toUpperCase();
      
      if (badgeEl) badgeEl.textContent = session.user.user_metadata?.username || session.user.email;
      
      const mobileInitialsEl = document.getElementById('mobileUserInitials');
      if (mobileInitialsEl) mobileInitialsEl.textContent = initials;
      const mobileAvatarEl = document.getElementById('mobileUserAvatarLarge');
      if (mobileAvatarEl) mobileAvatarEl.textContent = initials;
      const mobileNameEl = document.getElementById('mobileUserNameDisplay');
      if (mobileNameEl) mobileNameEl.textContent = username;
      const mobileEmailEl = document.getElementById('mobileUserEmailDisplay');
      if (mobileEmailEl) mobileEmailEl.textContent = email;
      const mobileWaInput = document.getElementById('mobileWaInput');
      if (mobileWaInput && session.user.user_metadata?.whatsapp) {
        mobileWaInput.value = session.user.user_metadata.whatsapp;
      }

      window.openUserProfileModal = function() {
        const modal = document.getElementById('mobileUserModal');
        if (modal) {
          if (window.ModalManager) window.ModalManager.open(modal);
          else modal.classList.add('active');
        }
      };

      const btnMobileMenu = document.getElementById('btnMobileUserMenu');
      if (btnMobileMenu) {
        btnMobileMenu.onclick = () => {
          window.openUserProfileModal();
        };
      }

      const btnSignOutMobile = document.getElementById('btnSignOutMobile');
      if (btnSignOutMobile) {
        btnSignOutMobile.onclick = () => {
          if (supabaseClient) supabaseClient.auth.signOut().then(() => window.location.href = '/');
          else window.location.href = '/';
        };
      }

      const btnSaveWaMobile = document.getElementById('btnSaveWaMobile');
      if (btnSaveWaMobile) {
        btnSaveWaMobile.onclick = async () => {
          const waInput = document.getElementById('mobileWaInput');
          const wa = waInput ? waInput.value.trim() : '';
          const saveFn = async () => {
            if (typeof apiCall === 'function') {
              const wRes = await apiCall('divisions', { action: 'update_whatsapp', whatsapp: wa });
              if (wRes && wRes.success) showToast('WhatsApp saved', 'success');
              else showToast("Couldn't save: " + (wRes?.error || 'unknown error'), 'error');
            }
          };
          if (typeof withButtonLoading === 'function') {
            await withButtonLoading(btnSaveWaMobile, saveFn, 'SAVING…');
          } else {
            await saveFn();
          }
        };
      }
      
      try {
        const controller = new AbortController();
        const timeoutId = setTimeout(() => controller.abort(), 30000);
        
        const res = await fetch('/api/admin', {
          method: 'POST',
          headers: { 'Content-Type': 'application/json', 'Authorization': `Bearer ${sessionToken}` },
          body: JSON.stringify({ action: 'check' }),
          signal: controller.signal
        });
        clearTimeout(timeoutId);
        const data = await res.json();
        
        if (res.ok && data.success) {
          authOverlay.classList.add('hidden');
          document.getElementById('adminTabs').classList.remove('hidden');
          
          window.isSuperAdmin = !!data.isSuperAdmin;
          window.isAdmin = !!(data.isAdmin || data.isSuperAdmin);
          window.currentAdminEmail = data.email || '';
          verifiedUserId = (session.user && session.user.id) || null;
          if (badgeEl) badgeEl.dataset.role = window.isSuperAdmin ? 'superadmin' : (window.isAdmin ? 'admin' : 'user');

          const mobileBadgesEl = document.getElementById('mobileUserBadges');
          if (mobileBadgesEl) {
            let bHtml = '';
            if (window.isSuperAdmin) bHtml += '<span class="badge badge-admin">SUPERADMIN</span>';
            else if (window.isAdmin) bHtml += '<span class="badge badge-admin">ADMIN</span>';
            else bHtml += '<span class="badge badge-member">MEMBER</span>';
            if (session.user.user_metadata?.division) {
              bHtml += `<span class="badge badge-division">${sanitize(session.user.user_metadata.division.toUpperCase())}</span>`;
            }
            mobileBadgesEl.innerHTML = bHtml;
          }

          // Initialize all views data
          loadUsers();
          if (typeof loadDivisions !== 'undefined') loadDivisions(); else if (window.loadDivisions) window.loadDivisions();
          if (typeof loadTasks !== 'undefined') loadTasks(); else if (window.loadTasks) window.loadTasks();
          if (window.loadContributions) window.loadContributions();
          if (window.loadCouplePackageStatus) window.loadCouplePackageStatus();
          fetchHybridLogs();
          
          try {
            if (supabaseClient) {
              // Private channel (see realtime.messages policies); admin JWT needed to broadcast.
              if (session && session.access_token) supabaseClient.realtime.setAuth(session.access_token);
              window.sessionRoom = supabaseClient.channel('mrc-online', {
                config: { private: true, broadcast: { self: true, ack: true } }
              });
              window.sessionRoom.on('presence', { event: 'sync' }, () => {
                const state = window.sessionRoom.presenceState();
                const count = Object.keys(state).length;
                const el = document.getElementById('dashOnlineCount');
                if (el) el.textContent = count;
                // Track online user emails
                window.onlineUserEmails = new Set();
                Object.values(state).forEach(function(presences) {
                  presences.forEach(function(p) {
                    if (p.email) window.onlineUserEmails.add(p.email.toLowerCase());
                    if (p.user && p.user.includes('@')) window.onlineUserEmails.add(p.user.toLowerCase());
                  });
                });

                // Mark online on all cards and rows
                var cards = document.querySelectorAll('#userBrowser .user-card');
                var rows = document.querySelectorAll('#userTableBody .user-table-row');
                cards.forEach(function(c) {
                  var email = (c.getAttribute('data-email') || '').toLowerCase();
                  c.setAttribute('data-online', email && window.onlineUserEmails.has(email) ? 'true' : 'false');
                });
                rows.forEach(function(r) {
                  var email = (r.getAttribute('data-email') || '').toLowerCase();
                  r.setAttribute('data-online', email && window.onlineUserEmails.has(email) ? 'true' : 'false');
                });

                if (window.currentFilter === 'online' && window.applyUserFilters) {
                  window.applyUserFilters();
                }
              });

              const presenceEventThrottle = new Map();
              const isPresenceThrottled = (name, type) => {
                const k = type + '_' + name;
                const last = presenceEventThrottle.get(k) || 0;
                if (Date.now() - last < 5000) return true; // 5s cooldown per user event for snappy updates
                presenceEventThrottle.set(k, Date.now());
                return false;
              };

              window.sessionRoom.on('presence', { event: 'join' }, ({ key, newPresences }) => {
                let changed = false;
                newPresences.forEach(function(p) {
                  var name = (p.email || p.user || 'Unknown');
                  if (!isPresenceThrottled(name, 'online')) {
                    window.addHybridLog({
                       id: 'online_' + name + '_' + Date.now(),
                       type: 'online',
                       time: Date.now(),
                       user: name,
                       isLive: true
                    });
                    changed = true;
                  }
                });
                if (changed) window.renderHybridLogs();
              }).on('presence', { event: 'leave' }, ({ key, leftPresences }) => {
                let changed = false;
                leftPresences.forEach(function(p) {
                  var name = (p.email || p.user || 'Unknown');
                  if (!isPresenceThrottled(name, 'offline')) {
                    window.addHybridLog({
                       id: 'offline_' + name + '_' + Date.now(),
                       type: 'offline',
                       time: Date.now(),
                       user: name,
                       isLive: true
                    });
                    changed = true;
                  }
                });
                if (changed) window.renderHybridLogs();
              }).subscribe(async (status) => {
                 if (status === 'SUBSCRIBED') {
                    var tEmail = (badgeEl ? badgeEl.textContent : '') || 'Admin';
                    await window.sessionRoom.track({ user: 'Admin', email: tEmail, joined_at: new Date().toISOString() });
                 }
              });

              // Real-time Database Subscriptions
              const updateAndRender = () => {
                if (window.lastLoadedUsers && window.lastBannedDevs) {
                  renderUsers(window.lastLoadedUsers, window.lastBannedDevs);
                  const dashTotalUsers = document.getElementById('dashTotalUsers');
                  if (dashTotalUsers) dashTotalUsers.textContent = window.lastLoadedUsers.length;
                }
              };

              window.dbChannel = supabaseClient.channel('db-changes')
                .on('postgres_changes', { event: '*', schema: 'public', table: 'profiles' }, payload => {
                   if (!window.lastLoadedUsers) return;
                   if (payload.eventType === 'DELETE') {
                     window.lastLoadedUsers = window.lastLoadedUsers.filter(u => u.id !== payload.old.id);
                   } else if (payload.eventType === 'INSERT') {
                     window.lastLoadedUsers.push({
                       id: payload.new.id,
                       email: payload.new.email,
                       created_at: payload.new.created_at,
                       user_metadata: { username: payload.new.username },
                       app_metadata: { banned: payload.new.banned },
                       role: 'user'
                     });
                   } else if (payload.eventType === 'UPDATE') {
                     const u = window.lastLoadedUsers.find(u => u.id === payload.new.id);
                     if (u) {
                       u.email = payload.new.email;
                       u.user_metadata = u.user_metadata || {};
                       u.user_metadata.username = payload.new.username;
                       u.app_metadata = u.app_metadata || {};
                       u.app_metadata.banned = payload.new.banned;
                     }
                   }
                   updateAndRender();
                })
                .on('postgres_changes', { event: '*', schema: 'public', table: 'user_roles' }, payload => {
                   if (!window.lastLoadedUsers) return;
                   if (payload.eventType === 'DELETE') {
                     const u = window.lastLoadedUsers.find(u => u.email === payload.old.identifier || (u.user_metadata||{}).username === payload.old.identifier);
                     if (u) u.role = 'user';
                   } else {
                     const u = window.lastLoadedUsers.find(u => u.email === payload.new.identifier || (u.user_metadata||{}).username === payload.new.identifier);
                     if (u) u.role = payload.new.role;
                   }
                   updateAndRender();
                })
                .on('postgres_changes', { event: '*', schema: 'public', table: 'activity_logs' }, payload => {
                    if (payload.new) {
                      const d = payload.new;
                      window.addHybridLog({
                        id: d.log_id || ('log_' + d.id),
                        type: d.type,
                        time: new Date(d.time).getTime(),
                        user: d.user_name || (d.email ? d.email.split('@')[0] : 'User'),
                        email: d.email,
                        devStr: d.dev_str,
                        isLive: true
                      });
                      window.renderHybridLogs();
                    }
                 })
                 .on('postgres_changes', { event: 'INSERT', schema: 'public', table: 'user_activity_logs' }, payload => {
                    if (payload.new) {
                      const u = payload.new;
                      const evType = u.event_type || 'user_event';
                      let cat = 'user';
                      if (evType.startsWith('cbt:') || evType.startsWith('module:') || evType.startsWith('search:')) {
                        cat = 'cbt';
                      } else if (u.severity === 'security' || evType.startsWith('sec:')) {
                        cat = 'security';
                      }

                      window.addHybridLog({
                        id: 'act_' + u.id,
                        type: evType,
                        category: cat,
                        severity: u.severity || 'info',
                        time: new Date(u.created_at).getTime(),
                        user: u.user_email ? u.user_email.split('@')[0] : (u.is_guest ? 'Guest Student' : 'Student'),
                        email: u.user_email,
                        payload: u.payload || {},
                        geo: (u.geo_city || u.geo_country) ? `${u.geo_city ? u.geo_city + ', ' : ''}${u.geo_country || ''}` : null,
                        devStr: u.user_agent,
                        isGuest: u.is_guest,
                        isLive: true
                      });
                      window.renderHybridLogs();
                    }
                 })
                 .on('postgres_changes', { event: 'INSERT', schema: 'public', table: 'admin_action_logs' }, payload => {
                    if (payload.new) {
                      const a = payload.new;
                      window.addHybridLog({
                        id: 'admin_' + a.id,
                        type: 'admin_action',
                        action: a.action,
                        category: 'admin',
                        severity: 'info',
                        time: new Date(a.created_at).getTime(),
                        user: a.admin_email ? a.admin_email.split('@')[0] : 'Admin',
                        email: a.admin_email,
                        details: a.details || {},
                        isLive: true
                      });
                      window.renderHybridLogs();
                    }
                 })
                 .on('postgres_changes', { event: '*', schema: 'public', table: 'user_devices' }, payload => {
                    if (payload.new && payload.new.last_seen) {
                      const d = payload.new;
                      const t = new Date(d.last_seen).getTime();
                      let devLabel = d.device_name || 'Device';
                      if (d.city || d.country) devLabel += ` [${d.city ? d.city + ', ' : ''}${d.country || ''}]`;
                      if (d.is_safari) devLabel += ' · Safari';
                      if (d.ip_hash) devLabel += ` #${d.ip_hash.substring(0, 8)}`;

                      let resolvedUser = 'User';
                      let resolvedEmail = '';
                      const uList = window.allUsersCache || window.lastLoadedUsers || [];
                      const foundUser = uList.find(u => u.id === d.user_id);
                      if (foundUser) {
                        resolvedUser = (foundUser.user_metadata && foundUser.user_metadata.username) || (foundUser.email ? foundUser.email.split('@')[0] : 'User');
                        resolvedEmail = foundUser.email || '';
                      }

                      window.addHybridLog({
                        id: 'dev_seen_' + d.device_id + '_' + t,
                        type: 'device_seen',
                        category: 'devices',
                        time: t,
                        user: resolvedUser,
                        email: resolvedEmail,
                        deviceId: d.device_id,
                        devStr: devLabel,
                        isLive: true
                      });
                      window.renderHybridLogs();
                    }
                    clearTimeout(window._deviceChangeTimer);
                    window._deviceChangeTimer = setTimeout(() => loadUsers(), 800);
                 })
                 .on('postgres_changes', { event: '*', schema: 'public', table: 'app_settings' }, payload => {
                   window._cachedBannedDevices = null;
                   loadUsers();
                })
                .subscribe();
            }

            // Setup Broadcast announcement button
            const btnSendAnn = document.getElementById('btnSendAnnouncement');
            if (btnSendAnn) {
              btnSendAnn.onclick = async () => {
                 const txtInput = document.getElementById('announcementText');
                 const txt = txtInput ? txtInput.value.trim() : '';
                 if (!txt) {
                   if (window.showToast) window.showToast('Type a message first', 'error');
                   return;
                 }
                 await withButtonLoading(btnSendAnn, async () => {
                   try {
                     if (window.sessionRoom) {
                       await window.sessionRoom.send({
                          type: 'broadcast',
                          event: 'announcement',
                          payload: { message: txt }
                       });
                     }
                     if (txtInput) txtInput.value = '';
                     if (window.showToast) window.showToast('Announcement sent', 'success');
                   } catch(err) {
                     console.error("Broadcast failed:", err);
                     if (window.showToast) window.showToast("Couldn't send: " + err.message, 'error');
                   }
                 }, 'SENDING…');
              };
            }

            // Setup Config Switches
            // Each switch saves only its own setting. Sending all three at once let a switch that had
            // not loaded yet (or a failed load that fell back to defaults) overwrite the other two.
            const toggle = document.getElementById('toggleSignup');
            const toggleGuest = document.getElementById('toggleGuest');
            const toggleMaint = document.getElementById('toggleMaintenance');
            const switches = [
              { el: toggle, key: 'allowSignup', on: 'Turn on sign up?', off: 'Turn off sign up?' },
              { el: toggleGuest, key: 'allowGuest', on: 'Turn on guest mode?', off: 'Turn off guest mode?' },
              { el: toggleMaint, key: 'maintenanceMode', on: 'Turn on maintenance?', off: 'Turn off maintenance?' },
            ].filter(sw => sw.el);
            const applyConfig = (c) => {
              if (toggle) toggle.checked = c.allowSignup !== false;
              if (toggleGuest) toggleGuest.checked = c.allowGuest !== false;
              if (toggleMaint) toggleMaint.checked = c.maintenanceMode === true;
            };

            // Locked until the real values arrive, so nothing is saved from the page defaults.
            switches.forEach(sw => { sw.el.disabled = true; });
            const cfgRes = await adminAction('get_config', {}, { quiet: true });
            if (cfgRes && cfgRes.success) {
              window.configSha = cfgRes.sha;
              applyConfig(cfgRes.config || {});
              switches.forEach(sw => { sw.el.disabled = false; });
            } else {
              window.configSha = null;
              if (window.showToast) window.showToast("Couldn't load Access settings. Reload to change them.", 'error');
            }

            switches.forEach(sw => {
              sw.el.onchange = async (e) => {
                const want = e.target.checked;
                if (!await customConfirm(want ? sw.on : sw.off, '', want ? 'Turn on' : 'Turn off')) {
                  e.target.checked = !want;
                  return;
                }
                e.target.disabled = true;
                try {
                  const res = await adminAction('update_config', { [sw.key]: want }, { quiet: true });
                  if (!res || !res.success) {
                    e.target.checked = !want;
                    if (window.customAlert) window.customAlert("Couldn't save", (res && res.error) || 'Unknown error');
                    return;
                  }
                  if (res.config) applyConfig(res.config);
                  if (window.showToast) window.showToast('Saved. Applies on the next page load.', 'success');
                  if (sw.key === 'maintenanceMode' && window.sessionRoom) {
                    try {
                      await window.sessionRoom.send({
                        type: 'broadcast',
                        event: want ? 'maintenance_on' : 'maintenance_off',
                        payload: {}
                      });
                    } catch(err) { console.error(err); }
                  }
                } finally {
                  e.target.disabled = false;
                }
              };
            });
          } catch(e) { console.error("Admin setup error:", e); }
          
          loadTree();
        } else {
          // If token might be stale (401/403), try refreshing session once
          if (!verifyAdmin._retried && (res.status === 401 || res.status === 403)) {
            verifyAdmin._retried = true;
            try {
              const { data: refreshData } = await supabaseClient.auth.refreshSession();
              if (refreshData?.session) {
                return verifyAdminOnce(refreshData.session);
              }
            } catch(re) {}
          }
          verifyAdmin._retried = false;
          redirectToHome(data.error || "Admins only.");
        }
      } catch(e) {
        // On timeout or network error, retry once with refreshed token
        if (!verifyAdmin._retried) {
          verifyAdmin._retried = true;
          try {
            const { data: refreshData } = await supabaseClient.auth.refreshSession();
            if (refreshData?.session) {
              return verifyAdminOnce(refreshData.session);
            }
          } catch(re) {}
        }
        verifyAdmin._retried = false;
        redirectToHome(e.name === 'AbortError' ? "Timed out. Check your connection." : "Couldn't check access: " + e.message);
      }
    }

    function redirectToHome(msg) {
      authOverlay.classList.remove('hidden');
      authMessage.textContent = msg;
      setTimeout(() => { window.location.href = '/'; }, 1500);
    }

    document.getElementById('btnSignOut').onclick = async () => {
      await supabaseClient.auth.signOut();
    };
