// Activity logs, hybrid log feed, user timeline modal
    window.currentLogFilter = 'all';
    window.currentLogDateFilter = 'all';
    window.currentLogSearch = '';
    window.hybridLogs = [];

    window.fetchHybridLogs = async function() {
      try {
        const sessionRes = await supabaseClient.auth.getSession();
        const token = sessionRes.data?.session?.access_token;
        if (!token) return;

        const res = await fetch('/api/admin', {
          method: 'POST',
          headers: {
            'Content-Type': 'application/json',
            'Authorization': 'Bearer ' + token
          },
          body: JSON.stringify({ action: 'get_activity_logs', limit: 120 })
        });
        const result = await res.json();
        if (result.success) {
          const logs = [];

          // 1. User Behavioral & CBT Telemetry (from user_activity_logs)
          if (Array.isArray(result.user_activity_logs)) {
            result.user_activity_logs.forEach(u => {
              const evType = u.event_type || 'user_event';
              let cat = 'user';
              if (evType.startsWith('cbt:') || evType.startsWith('module:') || evType.startsWith('search:')) {
                cat = 'cbt';
              } else if (u.severity === 'security' || evType.startsWith('sec:')) {
                cat = 'security';
              }

              logs.push({
                id: 'act_' + u.id,
                type: evType,
                category: cat,
                severity: u.severity || 'info',
                time: new Date(u.created_at).getTime(),
                user: u.user_email || (u.is_guest ? 'Guest Student' : 'Student'),
                email: u.user_email,
                payload: u.payload || {},
                geo: (u.geo_city || u.geo_country) ? `${u.geo_city ? u.geo_city + ', ' : ''}${u.geo_country || ''}` : null,
                devStr: u.user_agent,
                isGuest: u.is_guest
              });
            });
          }

          // 2. Administrative Action Logs (Audit Trail from admin_action_logs)
          if (Array.isArray(result.admin_action_logs)) {
            result.admin_action_logs.forEach(a => {
              logs.push({
                id: 'admin_' + a.id,
                type: 'admin_action',
                action: a.action,
                category: 'admin',
                severity: 'info',
                time: new Date(a.created_at).getTime(),
                user: a.admin_email,
                email: a.admin_email,
                details: a.details || {}
              });
            });
          }

          // 3. Legacy activity logs
          if (Array.isArray(result.activity_logs)) {
            result.activity_logs.forEach(d => {
              logs.push({
                id: d.log_id || ('log_' + d.id),
                type: d.type,
                category: d.type === 'login' ? 'logins' : 'devices',
                time: new Date(d.time).getTime(),
                user: d.user_name || d.email || 'Unknown',
                email: d.email,
                devStr: d.dev_str
              });
            });
          }

          // 4. Active devices with last_seen
          if (Array.isArray(result.devices)) {
            result.devices.forEach(d => {
              if (!d.last_seen) return;
              const t = new Date(d.last_seen).getTime();
              if (Date.now() - t < 72 * 3600 * 1000) {
                const uName = d.userInfo?.username || d.userInfo?.email || 'Unknown';
                let devLabel = d.device_name || 'Device';
                if (d.city || d.country) {
                  devLabel += ` [${d.city ? d.city + ', ' : ''}${d.country || ''}]`;
                }
                if (d.is_safari) devLabel += ' (Safari)';
                if (d.ip_hash) devLabel += ` #${d.ip_hash.substring(0, 8)}`;

                logs.push({
                  id: 'dev_seen_' + d.device_id + '_' + t,
                  type: 'device_seen',
                  category: 'devices',
                  time: t,
                  user: uName,
                  email: d.userInfo?.email,
                  devStr: devLabel
                });
              }
            });
          }

          // 5. New User & Guest Signups
          if (Array.isArray(result.signups)) {
            result.signups.forEach(s => {
              logs.push({
                id: s.id,
                type: s.type,
                category: 'signups',
                time: new Date(s.time).getTime(),
                user: s.user,
                email: s.email,
                isGuest: s.isGuest
              });
            });
          }

          // 6. User Signins
          if (Array.isArray(result.signins)) {
            result.signins.forEach(s => {
              logs.push({
                id: s.id,
                type: 'login',
                category: 'logins',
                time: new Date(s.time).getTime(),
                user: s.user,
                email: s.email,
                isGuest: s.isGuest
              });
            });
          }

          // Deduplicate logs by ID
          const seenLogIds = new Set();
          const uniqueLogs = [];
          logs.forEach(l => {
            if (!seenLogIds.has(l.id)) {
              seenLogIds.add(l.id);
              uniqueLogs.push(l);
            }
          });

          // Merge with any transient in-memory logs
          const existingTransient = (window.hybridLogs || []).filter(l => l.isLive);
          window.hybridLogs = uniqueLogs.concat(existingTransient);
          window.renderHybridLogs();
        }
      } catch(e) { console.error("Error formatting hybrid logs:", e); }
    };

    let _logsAutoRefreshTimer = null;
    window.openActivityLogsModal = function() {
      const modal = document.getElementById('modalActivityLogs');
      if (!modal) return;
      modal.classList.add('active');
      modal.classList.remove('hidden');
      if (window.ModalManager) {
        window.ModalManager.open(modal, {
          onClose: function() {
            clearInterval(_logsAutoRefreshTimer);
            _logsAutoRefreshTimer = null;
          }
        });
      }
      const selectDate = document.getElementById('logDateFilter');
      if (selectDate) selectDate.value = window.currentLogDateFilter || 'all';
      window.fetchHybridLogs();
      clearInterval(_logsAutoRefreshTimer);
      _logsAutoRefreshTimer = setInterval(() => {
        const m = document.getElementById('modalActivityLogs');
        if (m && m.classList.contains('active')) {
          window.fetchHybridLogs();
        } else {
          clearInterval(_logsAutoRefreshTimer);
          _logsAutoRefreshTimer = null;
        }
      }, 10000);
    };

    window.closeActivityLogsModal = function() {
      clearInterval(_logsAutoRefreshTimer);
      _logsAutoRefreshTimer = null;
      const modal = document.getElementById('modalActivityLogs');
      if (!modal) return;
      modal.classList.remove('active');
      if (window.ModalManager) {
        window.ModalManager.close(modal);
      }
    };

    window.closeUserTimeline = function() {
      const modal = document.getElementById('modalUserTimeline');
      if (!modal) return;
      modal.classList.remove('active');
      if (window.ModalManager) {
        window.ModalManager.close(modal);
      }
    };

    window.openContributionsModal = function() {
      const modal = document.getElementById('modalContributions');
      if (!modal) return;
      modal.classList.add('active');
      modal.classList.remove('hidden');
      if (window.ModalManager) {
        window.ModalManager.open(modal);
      }
      if (typeof window.loadContributions === 'function') {
        window.loadContributions();
      }
    };

    window.closeContributionsModal = function() {
      const modal = document.getElementById('modalContributions');
      if (!modal) return;
      modal.classList.remove('active');
      if (window.ModalManager) {
        window.ModalManager.close(modal);
      }
    };

    window.setLogFilter = function(filter) {
      window.currentLogFilter = filter || 'all';
      const chips = document.querySelectorAll('#logFilterChips .log-chip');
      chips.forEach(btn => {
        if (btn.getAttribute('data-filter') === window.currentLogFilter) {
          btn.classList.add('active');
          btn.style.background = 'var(--c3)';
          btn.style.color = 'var(--c1)';
        } else {
          btn.classList.remove('active');
          btn.style.background = '';
          btn.style.color = '';
        }
      });
      window.renderHybridLogs();
    };

    window.setLogDateFilter = function(range) {
      window.currentLogDateFilter = range || 'all';
      window.renderHybridLogs();
    };

    window.handleSearchLogs = function(val) {
      window.currentLogSearch = (val || '').toLowerCase().trim();
      window.renderHybridLogs();
    };

    window.getFilteredLogs = function() {
      var raw = (window.hybridLogs || []).slice().sort(function(a, b) { return b.time - a.time; });

      // 1. Non-Redundant Aggregation for repetitive presence & device pings
      var aggregated = [];
      var presenceMap = new Map();

      raw.forEach(function(log) {
        var userKey = (log.email || log.user || 'anon').toLowerCase().trim();

        if (log.type === 'online' || log.type === 'offline') {
          var gKey = userKey + '_' + log.type;
          if (presenceMap.has(gKey)) {
            var existing = presenceMap.get(gKey);
            existing.count = (existing.count || 1) + 1;
            existing.earliestTime = log.time;
            if (!existing.devStr && log.devStr) existing.devStr = log.devStr;
          } else {
            var entry = Object.assign({}, log, { count: 1, latestTime: log.time, earliestTime: log.time });
            presenceMap.set(gKey, entry);
            aggregated.push(entry);
          }
        } else if (log.type === 'device_seen') {
          var devIdentifier = log.devStr || log.deviceId || log.id || 'dev';
          var gKey = userKey + '_dev_' + devIdentifier;
          if (presenceMap.has(gKey)) {
            var existing = presenceMap.get(gKey);
            existing.count = (existing.count || 1) + 1;
            existing.earliestTime = log.time;
          } else {
            var entry = Object.assign({}, log, { count: 1, latestTime: log.time, earliestTime: log.time });
            presenceMap.set(gKey, entry);
            aggregated.push(entry);
          }
        } else {
          aggregated.push(log);
        }
      });

      // 2. Date Range Filter
      var now = Date.now();
      var dateFiltered = aggregated.filter(function(l) {
        if (!window.currentLogDateFilter || window.currentLogDateFilter === 'all') return true;
        var diff = now - l.time;
        if (window.currentLogDateFilter === 'today') return diff <= 24 * 3600 * 1000;
        if (window.currentLogDateFilter === '7d') return diff <= 7 * 24 * 3600 * 1000;
        if (window.currentLogDateFilter === '30d') return diff <= 30 * 24 * 3600 * 1000;
        return true;
      });

      // 3. Category & Chip Filters
      var curFilter = window.currentLogFilter || 'all';
      var categoryFiltered = dateFiltered.filter(function(l) {
        if (curFilter === 'all') return true;
        if (curFilter === 'cbt') return l.category === 'cbt' || (l.type && (l.type.startsWith('cbt:') || l.type.startsWith('module:')));
        if (curFilter === 'admin') return l.category === 'admin' || l.type === 'admin_action';
        if (curFilter === 'security') return l.category === 'security' || l.severity === 'security' || (l.type && l.type.startsWith('sec:'));
        if (curFilter === 'signups') return l.type === 'signup' || l.type === 'guest_signup';
        if (curFilter === 'logins') return l.type === 'login';
        if (curFilter === 'devices') return l.type === 'device_seen' || l.category === 'devices';
        if (curFilter === 'live') return l.type === 'online' || l.type === 'offline';
        return true;
      });

      // 4. Search Filter
      var query = window.currentLogSearch || '';
      if (!query) return categoryFiltered;

      return categoryFiltered.filter(function(l) {
        var u = (l.user || '').toLowerCase();
        var em = (l.email || '').toLowerCase();
        var dev = (l.devStr || '').toLowerCase();
        var typ = (l.type || '').toLowerCase();
        var act = (l.action || '').toLowerCase();
        var pStr = l.payload ? JSON.stringify(l.payload).toLowerCase() : '';
        return u.includes(query) || em.includes(query) || dev.includes(query) || typ.includes(query) || act.includes(query) || pStr.includes(query);
      });
    };

    window.exportLogsCsv = function() {
      var logs = window.getFilteredLogs();
      if (!logs || logs.length === 0) {
        showToast('Tidak ada log untuk diekspor', 'info');
        return;
      }

      var headers = ['Timestamp', 'Waktu (WIB)', 'Kategori', 'Tipe Event', 'User', 'Email', 'Severity', 'Detail'];
      var rows = [headers.join(',')];

      logs.forEach(function(l) {
        var iso = new Date(l.time).toISOString();
        var wib = new Date(l.time).toLocaleString('id-ID', { dateStyle: 'short', timeStyle: 'medium' });
        var cat = l.category || 'general';
        var typ = l.action ? ('admin:' + l.action) : (l.type || '-');
        var usr = (l.user || '-').replace(/"/g, '""');
        var eml = (l.email || '-').replace(/"/g, '""');
        var sev = l.severity || 'info';
        var detailsObj = (l.payload && Object.keys(l.payload).length > 0) ? l.payload :
                         (l.details && Object.keys(l.details).length > 0) ? l.details :
                         (l.devStr ? { device: l.devStr } : {});
        var dtl = JSON.stringify(detailsObj).replace(/\r?\n/g, ' ').replace(/"/g, '""');

        rows.push([
          `"${iso}"`,
          `"${wib}"`,
          `"${cat}"`,
          `"${typ}"`,
          `"${usr}"`,
          `"${eml}"`,
          `"${sev}"`,
          `"${dtl}"`
        ].join(','));
      });

      var blob = new Blob([rows.join('\r\n')], { type: 'text/csv;charset=utf-8;' });
      var url = URL.createObjectURL(blob);
      var link = document.createElement('a');
      var dateStr = new Date().toISOString().slice(0, 10);
      link.setAttribute('href', url);
      link.setAttribute('download', `mr_capsules_audit_logs_${dateStr}.csv`);
      document.body.appendChild(link);
      link.click();
      document.body.removeChild(link);
      showToast(`${logs.length} baris log berhasil diekspor ke CSV`, 'success');
    };

    var safeNum = function(v) { var n = Number(v); return isFinite(n) ? n : 0; };
    window.renderHybridLogs = function() {
      var logList = document.getElementById('activityLogList');
      var snippetEl = document.getElementById('dashLatestActivitySnippet');
      
      var raw = (window.hybridLogs || []).slice().sort(function(a, b) { return b.time - a.time; });
      
      // Update Dashboard Hub preview snippet
      if (snippetEl) {
        if (raw.length > 0) {
          var first = raw[0];
          var firstTimeStr = new Date(first.time).toLocaleTimeString('id-ID', { hour: '2-digit', minute: '2-digit' }) + ' WIB';
          var eventLabel = first.type === 'cbt:exam_submitted' ? `CBT Ujian Selesai (${safeNum(first.payload?.score_pct)}%)` :
                           (first.type === 'cbt:exam_started' ? 'Memulai CBT Ujian' :
                           (first.type === 'module:view' ? `Membaca Modul ${sanitize(first.payload?.title || '')}` :
                           (first.type === 'admin_action' ? `Admin Aksi: ${sanitize(first.action || '')}` :
                           (first.type === 'signup' ? 'Registered' :
                           (first.type === 'guest_signup' ? 'Guest Joined' :
                           (first.type === 'login' ? 'Logged In' :
                           (first.type === 'online' ? 'Online' :
                           (first.type === 'device_seen' ? 'Device Active' : sanitize(first.type)))))))));
          snippetEl.innerHTML = `<span style="color:var(--c4); font-weight:700;">${sanitize(first.user)}:</span> ${eventLabel} <span style="color:var(--text-muted); font-size:11px;">(${firstTimeStr})</span>`;
        } else {
          snippetEl.textContent = 'Belum ada aktivitas tercatat.';
        }
      }

      if (!logList) return;
      logList.innerHTML = '';
      // A newer render invalidates any chunks still queued from an older one.
      var logRenderToken = window._logRenderToken = (window._logRenderToken || 0) + 1;

      var filtered = window.getFilteredLogs();

      if (filtered.length === 0) {
        logList.innerHTML = '<div style="padding:48px 24px; color:var(--text-muted); text-align:center; font-family:var(--font-primary); font-size:13.5px;">TIDAK ADA LOG SESUAI FILTER/PENCARIAN</div>';
        return;
      }

      var logFrag = document.createDocumentFragment();
      var renderLogRow = function(log) {
        var item = document.createElement('div');
        item.style.cssText = 'padding:14px 20px; border-bottom:1px solid var(--border-light); display:flex; justify-content:space-between; align-items:flex-start; gap:16px; transition:background 0.2s ease;';
        item.onmouseenter = function() { item.style.background = 'rgba(255,255,255,0.02)'; };
        item.onmouseleave = function() { item.style.background = ''; };

        var timeStr = new Date(log.time).toLocaleString('id-ID', { dateStyle: 'short', timeStyle: 'short' }) + ' WIB';

        var badgeHtml = '';
        var mainTitle = '';
        var metaHtml = '';

        // Rich Event Rendering
        if (log.type === 'cbt:exam_submitted') {
          var p = log.payload || {};
          var pct = safeNum(p.score_pct);
          var isPassed = pct >= 75;
          var badgeBg = isPassed ? 'rgba(34,197,94,0.15)' : 'rgba(239,68,68,0.15)';
          var badgeCol = isPassed ? '#22c55e' : 'var(--danger)';
          badgeHtml = `<span class="badge" style="background:${badgeBg}; color:${badgeCol}; border:1px solid ${badgeCol}; font-size:10px; font-weight:700;">CBT SELESAI (${pct}%)</span>`;
          mainTitle = `<span style="font-weight:700; color:var(--text-main); font-size:14px;">${sanitize(log.user)}</span> <span style="font-size:13px; color:var(--text-muted);">menyelesaikan ujian <b>${sanitize(p.module_id || 'Modul CBT')}</b></span>`;
          var incText = (p.incorrect_questions && p.incorrect_questions.length > 0) ? `<span style="color:var(--danger); margin-left:8px;">Salah No: ${sanitize(p.incorrect_questions.slice(0, 10).map(safeNum).join(', '))}${p.incorrect_questions.length > 10 ? '...' : ''}</span>` : '';
          metaHtml = `<div style="font-size:12.5px; color:var(--text-muted); margin-top:2px;">Skor: <b>${safeNum(p.score)}/${safeNum(p.total_questions)}</b> (${pct}%) &bull; Durasi: ${Math.round(safeNum(p.duration_seconds)/60)} menit ${incText}</div>`;
        } else if (log.type === 'cbt:exam_started') {
          var p = log.payload || {};
          badgeHtml = '<span class="badge" style="background:rgba(6,182,212,0.15); color:var(--c3); border:1px solid rgba(6,182,212,0.3); font-size:10px;">CBT STARTED</span>';
          mainTitle = `<span style="font-weight:700; color:var(--text-main); font-size:14px;">${sanitize(log.user)}</span> <span style="font-size:13px; color:var(--text-muted);">memulai ujian CBT: <b>${sanitize(p.module_id || 'Modul')}</b> (${safeNum(p.total_questions)} soal)</span>`;
          metaHtml = log.email ? `<div style="font-size:12.5px; color:var(--text-muted); margin-top:2px;">${sanitize(log.email)}</div>` : '';
        } else if (log.type === 'module:view') {
          var p = log.payload || {};
          badgeHtml = '<span class="badge" style="background:rgba(168,85,247,0.15); color:#c084fc; border:1px solid rgba(168,85,247,0.3); font-size:10px;">MODULE OPEN</span>';
          mainTitle = `<span style="font-weight:700; color:var(--text-main); font-size:14px;">${sanitize(log.user)}</span> <span style="font-size:13px; color:var(--text-muted);">membaca modul <b>${sanitize(p.title || p.path || '')}</b></span>`;
          metaHtml = log.email ? `<div style="font-size:12.5px; color:var(--text-muted); margin-top:2px;">${sanitize(log.email)}</div>` : '';
        } else if (log.type === 'module:dwell') {
          var p = log.payload || {};
          badgeHtml = '<span class="badge" style="background:rgba(20,184,166,0.15); color:#2dd4bf; border:1px solid rgba(20,184,166,0.3); font-size:10px;">STUDY DWELL</span>';
          mainTitle = `<span style="font-weight:700; color:var(--text-main); font-size:14px;">${sanitize(log.user)}</span> <span style="font-size:13px; color:var(--text-muted);">aktif belajar modul (${safeNum(p.active_minutes) || 1} menit)</span>`;
          metaHtml = `<div style="font-size:12px; color:var(--text-muted); margin-top:2px;">Path: ${sanitize(p.path || '')}</div>`;
        } else if (log.type === 'admin_action') {
          badgeHtml = '<span class="badge" style="background:rgba(245,158,11,0.15); color:#f59e0b; border:1px solid rgba(245,158,11,0.3); font-size:10px; font-weight:700;">ADMIN AUDIT</span>';
          mainTitle = `<span style="font-weight:700; color:#f59e0b; font-size:14px;">${sanitize(log.user)}</span> <span style="font-size:13px; color:var(--text-main);">menjalankan aksi <b>${sanitize(log.action || '')}</b></span>`;
          var detailsStr = log.details ? JSON.stringify(log.details) : '';
          metaHtml = detailsStr ? `<div style="font-size:11.5px; color:var(--text-muted); font-family:var(--font-mono); margin-top:2px; word-break:break-all;">${sanitize(detailsStr.slice(0, 160))}</div>` : '';
        } else if (log.severity === 'security' || log.type.startsWith('sec:')) {
          badgeHtml = '<span class="badge" style="background:rgba(239,68,68,0.2); color:var(--danger); border:1px solid var(--danger); font-size:10px; font-weight:700;">SECURITY ALERT</span>';
          mainTitle = `<span style="font-weight:700; color:var(--danger); font-size:14px;">${sanitize(log.user)}</span> <span style="font-size:13px; color:var(--danger);">Peringatan Keamanan (${sanitize(log.type)})</span>`;
          metaHtml = log.email ? `<div style="font-size:12.5px; color:var(--text-muted); margin-top:2px;">${sanitize(log.email)}</div>` : '';
        } else if (log.type === 'search:query') {
          var p = log.payload || {};
          badgeHtml = '<span class="badge" style="background:rgba(234,179,8,0.15); color:#eab308; border:1px solid rgba(234,179,8,0.3); font-size:10px;">PENCARIAN</span>';
          mainTitle = `<span style="font-weight:700; color:var(--text-main); font-size:14px;">${sanitize(log.user)}</span> <span style="font-size:13px; color:var(--text-muted);">mencari: <b>"${sanitize(p.query || '')}"</b> (${safeNum(p.results_count)} hasil)</span>`;
          metaHtml = log.email ? `<div style="font-size:12px; color:var(--text-muted); margin-top:2px;">${sanitize(log.email)}</div>` : '';
        } else if (log.type === 'auth:logout') {
          badgeHtml = '<span class="badge" style="background:rgba(148,163,184,0.15); color:#94a3b8; border:1px solid rgba(148,163,184,0.3); font-size:10px;">LOGOUT</span>';
          mainTitle = `<span style="font-weight:700; color:var(--text-main); font-size:14px;">${sanitize(log.user)}</span> <span style="font-size:13px; color:var(--text-muted);">keluar dari sesi</span>`;
          metaHtml = log.email ? `<div style="font-size:12px; color:var(--text-muted); margin-top:2px;">${sanitize(log.email)}</div>` : '';
        } else if (log.type === 'signup') {
          badgeHtml = '<span class="badge" style="background:rgba(6,182,212,0.15); color:var(--c3); border:1px solid rgba(6,182,212,0.3); font-size:10px;">NEW ACCOUNT</span>';
          mainTitle = `<span style="font-weight:700; color:var(--text-main); font-size:14px;">${sanitize(log.user)}</span> <span style="font-size:13px; color:var(--text-muted);">mendaftar akun baru</span>`;
          metaHtml = log.email ? `<div style="font-size:12.5px; color:var(--text-muted); margin-top:2px; word-break:break-all;">${sanitize(log.email)}</div>` : '';
        } else if (log.type === 'guest_signup') {
          badgeHtml = '<span class="badge" style="background:rgba(230,126,34,0.15); color:#e67e22; border:1px dashed #e67e22; font-size:10px;">GUEST JOINED</span>';
          mainTitle = `<span style="font-weight:700; color:#e67e22; font-size:14px;">${sanitize(log.user)}</span> <span style="font-size:13px; color:var(--text-muted);">membuat sesi guest</span>`;
          metaHtml = log.email ? `<div style="font-size:12.5px; color:var(--text-muted); margin-top:2px; word-break:break-all;">${sanitize(log.email)}</div>` : '';
        } else if (log.type === 'login') {
          badgeHtml = `<span class="badge" style="background:rgba(14,165,233,0.15); color:var(--c4); border:1px solid rgba(14,165,233,0.3); font-size:10px;">USER LOGIN</span>`;
          mainTitle = `<span style="font-weight:700; color:var(--text-main); font-size:14px;">${sanitize(log.user)}</span> ${log.isGuest ? '<span class="badge badge-guest" style="font-size:9px;">GUEST</span>' : ''}`;
          metaHtml = (log.email ? `<div style="font-size:12.5px; color:var(--text-muted); margin-top:2px;">${sanitize(log.email)}</div>` : '') +
                     (log.devStr ? `<div style="font-size:11.5px; color:var(--text-muted); opacity:0.85; margin-top:2px;">${sanitize(log.devStr)}</div>` : '');
        } else if (log.type === 'online') {
          var countBadge = (log.count > 1) ? `<span style="font-size:10px; font-weight:700; background:rgba(34,197,94,0.18); color:#22c55e; padding:1px 6px; border-radius:10px; border:1px solid rgba(34,197,94,0.3); margin-left:6px;">${Number(log.count) || 0}x Online</span>` : '';
          badgeHtml = `<span class="badge" style="background:rgba(34,197,94,0.15); color:#22c55e; border:1px solid rgba(34,197,94,0.3); font-size:10px;">LIVE ONLINE 🟢</span>${countBadge}`;
          mainTitle = `<span style="font-weight:700; color:var(--text-main); font-size:14px;">${sanitize(log.user)}</span> <span style="font-size:13px; color:var(--text-muted);">sedang aktif</span>`;
          metaHtml = (log.email ? `<div style="font-size:12.5px; color:var(--text-muted); margin-top:2px;">${sanitize(log.email)}</div>` : '') +
                     (log.count > 1 ? `<div style="font-size:11px; color:var(--text-muted); opacity:0.85; margin-top:2px;">Terdeteksi aktif berulang kali hari ini</div>` : '');
        } else if (log.type === 'offline') {
          badgeHtml = `<span class="badge" style="background:rgba(239,68,68,0.15); color:var(--danger); border:1px solid rgba(239,68,68,0.3); font-size:10px;">DISCONNECTED</span>`;
          mainTitle = `<span style="font-weight:700; color:var(--danger); font-size:14px;">${sanitize(log.user)}</span> <span style="font-size:13px; color:var(--text-muted);">koneksi terputus</span>`;
          metaHtml = log.email ? `<div style="font-size:12.5px; color:var(--text-muted); margin-top:2px;">${sanitize(log.email)}</div>` : '';
        } else if (log.type === 'device_seen') {
          badgeHtml = `<span class="badge" style="background:rgba(168,85,247,0.15); color:#a855f7; border:1px solid rgba(168,85,247,0.3); font-size:10px;">DEVICE ACTIVE</span>`;
          mainTitle = `<span style="font-weight:700; color:var(--text-main); font-size:14px;">${sanitize(log.user)}</span>`;
          metaHtml = (log.email ? `<div style="font-size:12.5px; color:var(--text-muted); margin-top:2px;">${sanitize(log.email)}</div>` : '') +
                     (log.devStr ? `<div style="font-size:11.5px; color:var(--text-muted); opacity:0.85; margin-top:2px;">${sanitize(log.devStr)}</div>` : '');
        } else {
          badgeHtml = `<span class="badge" style="font-size:10px;">${sanitize(log.type.toUpperCase())}</span>`;
          mainTitle = `<span style="font-weight:700; font-size:14px;">${sanitize(log.user)}</span>`;
          metaHtml = log.email ? `<div style="font-size:12.5px; color:var(--text-muted); margin-top:2px;">${sanitize(log.email)}</div>` : '';
        }

        item.innerHTML = `
          <div style="flex:1; min-width:0;">
            <div style="display:flex; align-items:center; gap:8px; margin-bottom:4px; flex-wrap:wrap;">
              ${badgeHtml}
            </div>
            <div>${mainTitle}</div>
            ${metaHtml}
          </div>
          <div style="font-size:12px; font-weight:600; color:var(--text-muted); font-family:var(--font-mono); white-space:nowrap; text-align:right;">
            ${timeStr}
          </div>
        `;
        logFrag.appendChild(item);
      };

      // Rows go in 200 at a time; each chunk is inserted once and yields before the next.
      var LOG_CHUNK = 200;
      var logIndex = 0;
      var renderLogChunk = function() {
        if (logRenderToken !== window._logRenderToken) return;
        var end = Math.min(logIndex + LOG_CHUNK, filtered.length);
        for (; logIndex < end; logIndex++) renderLogRow(filtered[logIndex]);
        logList.appendChild(logFrag);
        if (logIndex < filtered.length) yieldToMain().then(renderLogChunk);
      };
      renderLogChunk();
    };

    // User 360 Activity Timeline Modal Controller
    window.openUserTimeline = async function(userId, userEmail, userName) {
      const modal = document.getElementById('modalUserTimeline');
      if (!modal) return;
      modal.classList.add('active');
      modal.classList.remove('hidden');
      if (window.ModalManager) window.ModalManager.open(modal);

      const titleEl = document.getElementById('userTimelineTitle');
      const subEl = document.getElementById('userTimelineSubtitle');
      const statsEl = document.getElementById('userTimelineStats');
      const listEl = document.getElementById('userTimelineList');

      if (titleEl) titleEl.textContent = `USER 360° TIMELINE // ${(userName || userEmail || 'USER').toUpperCase()}`;
      if (subEl) subEl.textContent = `Mengambil rekam jejak untuk ${userEmail || userId}...`;
      if (statsEl) statsEl.textContent = '';
      if (listEl) listEl.innerHTML = '<div style="padding:48px 24px; text-align:center; color:var(--text-muted);">Memuat aktivitas telemetri...</div>';

      try {
        const sessionRes = await supabaseClient.auth.getSession();
        const token = sessionRes.data?.session?.access_token;
        if (!token) throw new Error('Auth session not found');

        const res = await fetch('/api/admin', {
          method: 'POST',
          headers: {
            'Content-Type': 'application/json',
            'Authorization': 'Bearer ' + token
          },
          body: JSON.stringify({ action: 'get_activity_logs', user_id: userId, email: userEmail, limit: 150 })
        });
        const data = await res.json();
        if (!data.success) throw new Error(data.error || 'Failed to load timeline');

        const userActs = data.user_activity_logs || [];
        const userEmailLower = (userEmail || '').toLowerCase();
        const userDevs = (data.devices || []).filter(d => (userId && d.user_id === userId) || (userEmailLower && d.userInfo?.email?.toLowerCase() === userEmailLower));

        let totalExams = 0;
        let totalScoreSum = 0;
        let dwellMinutes = 0;

        // Build unified chronological timeline stream
        const combinedStream = [];
        userActs.forEach(ev => {
          combinedStream.push({ ...ev, time: new Date(ev.created_at).getTime() });
          if (ev.event_type === 'cbt:exam_submitted') {
            totalExams++;
            totalScoreSum += (Number(ev.payload?.score_pct) || 0);
          } else if (ev.event_type === 'module:dwell') {
            dwellMinutes += (Number(ev.payload?.active_minutes) || 1);
          }
        });

        (data.signups || []).filter(s => (userId && s.id === 'signup_' + userId) || (userEmailLower && (s.email || '').toLowerCase() === userEmailLower)).forEach(s => {
          combinedStream.push({
            event_type: 'auth:signup',
            created_at: s.time,
            time: new Date(s.time).getTime(),
            payload: { isGuest: s.isGuest }
          });
        });

        (data.signins || []).filter(s => userEmailLower && (s.email || '').toLowerCase() === userEmailLower).forEach(s => {
          combinedStream.push({
            event_type: 'auth:login',
            created_at: s.time,
            time: new Date(s.time).getTime(),
            payload: { isGuest: s.isGuest }
          });
        });

        userDevs.forEach(d => {
          if (d.last_seen) {
            combinedStream.push({
              event_type: 'auth:device_seen',
              created_at: d.last_seen,
              time: new Date(d.last_seen).getTime(),
              payload: { device_name: d.device_name, city: d.city, country: d.country, ip_hash: d.ip_hash }
            });
          }
        });

        combinedStream.sort((a, b) => b.time - a.time);

        const avgScore = totalExams > 0 ? Math.round(totalScoreSum / totalExams) : 0;
        if (subEl) subEl.textContent = `Akun: ${userEmail} &bull; ID: ${(userId || '').slice(0, 8)}...`;
        if (statsEl) {
          statsEl.innerHTML = `<span style="background:rgba(6,182,212,0.15); color:var(--c3); padding:2px 8px; border-radius:10px; font-weight:700;">Ujian CBT: ${totalExams}x (Avg ${avgScore}%)</span> &bull; <span style="background:rgba(20,184,166,0.15); color:#2dd4bf; padding:2px 8px; border-radius:10px; font-weight:700;">Belajar: ${dwellMinutes} Menit</span>`;
        }

        if (combinedStream.length === 0) {
          listEl.innerHTML = '<div style="padding:48px 24px; text-align:center; color:var(--text-muted);">Belum ada rekam jejak telemetri tercatat untuk user ini.</div>';
          return;
        }

        listEl.innerHTML = '';
        combinedStream.forEach(ev => {
          const row = document.createElement('div');
          row.style.cssText = 'padding:14px 20px; border-bottom:1px solid var(--border-light); display:flex; justify-content:space-between; align-items:flex-start; gap:16px;';
          const timeStr = new Date(ev.created_at).toLocaleString('id-ID', { dateStyle: 'short', timeStyle: 'short' }) + ' WIB';
          
          let badge = '';
          let text = '';
          let sub = '';

          if (ev.event_type === 'cbt:exam_submitted') {
            const p = ev.payload || {};
            const pct = Number(p.score_pct) || 0;
            badge = `<span class="badge" style="background:${pct >= 75 ? 'rgba(34,197,94,0.15)' : 'rgba(239,68,68,0.15)'}; color:${pct >= 75 ? '#22c55e' : 'var(--danger)'}; border:1px solid ${pct >= 75 ? '#22c55e' : 'var(--danger)'}; font-size:10px;">CBT SELESAI (${pct}%)</span>`;
            text = `Menyelesaikan modul <b>${sanitize(p.module_id || 'CBT')}</b> - Skor: ${Number(p.score) || 0}/${Number(p.total_questions) || 0}`;
            sub = `Durasi pengerjaan: ${Math.round((Number(p.duration_seconds) || 0)/60)} menit &bull; Geo: ${sanitize(ev.geo_city || 'Indonesia')}`;
          } else if (ev.event_type === 'auth:signup') {
            badge = '<span class="badge" style="background:rgba(6,182,212,0.15); color:var(--c3); border:1px solid rgba(6,182,212,0.3); font-size:10px;">REGISTRASI AKUN</span>';
            text = `Akun berhasil didaftarkan ${ev.payload?.isGuest ? '(Mode Guest)' : '(Mahasiswa)'}`;
            sub = 'Pendaftaran pengguna baru';
          } else if (ev.event_type === 'auth:login') {
            badge = '<span class="badge" style="background:rgba(14,165,233,0.15); color:var(--c4); border:1px solid rgba(14,165,233,0.3); font-size:10px;">LOGIN</span>';
            text = 'Login sesi ke aplikasi';
            sub = 'Otentikasi berhasil';
          } else if (ev.event_type === 'auth:device_seen') {
            const p = ev.payload || {};
            badge = '<span class="badge" style="background:rgba(168,85,247,0.15); color:#a855f7; border:1px solid rgba(168,85,247,0.3); font-size:10px;">PERANGKAT AKTIF</span>';
            text = `Perangkat: ${sanitize(p.device_name || 'Browser')}`;
            sub = `Lokasi: ${sanitize(p.city ? p.city + ', ' : '')}${sanitize(p.country || 'Indonesia')} ${p.ip_hash ? '#' + sanitize(String(p.ip_hash).slice(0, 8)) : ''}`;
          } else if (ev.event_type === 'cbt:exam_started') {
            badge = '<span class="badge" style="background:rgba(6,182,212,0.15); color:var(--c3); border:1px solid rgba(6,182,212,0.3); font-size:10px;">CBT START</span>';
            text = `Memulai pengerjaan modul <b>${sanitize(ev.payload?.module_id || 'Modul')}</b>`;
            sub = `Jumlah soal: ${Number(ev.payload?.total_questions) || 0} butir`;
          } else if (ev.event_type === 'module:view') {
            badge = '<span class="badge" style="background:rgba(168,85,247,0.15); color:#c084fc; border:1px solid rgba(168,85,247,0.3); font-size:10px;">BACA MODUL</span>';
            text = `Membuka modul <b>${sanitize(ev.payload?.title || ev.payload?.path || '')}</b>`;
            sub = `Lokasi: ${sanitize(ev.payload?.path || '')}`;
          } else if (ev.event_type === 'module:dwell') {
            badge = '<span class="badge" style="background:rgba(20,184,166,0.15); color:#2dd4bf; border:1px solid rgba(20,184,166,0.3); font-size:10px;">DWELL TIME</span>';
            text = `Durasi belajar aktif: <b>${Number(ev.payload?.active_minutes) || 1} menit</b>`;
            sub = `Modul: ${sanitize(ev.payload?.path || '')}`;
          } else {
            badge = `<span class="badge" style="font-size:10px;">${sanitize(ev.event_type.toUpperCase())}</span>`;
            text = `Aktivitas: ${sanitize(ev.event_type)}`;
            sub = ev.payload ? sanitize(JSON.stringify(ev.payload).slice(0, 300)) : '';
          }

          row.innerHTML = `
            <div style="flex:1; min-width:0;">
              <div style="margin-bottom:4px;">${badge}</div>
              <div style="font-size:13.5px; color:var(--text-main);">${text}</div>
              <div style="font-size:12px; color:var(--text-muted); margin-top:2px;">${sub}</div>
            </div>
            <div style="font-size:11.5px; color:var(--text-muted); font-family:var(--font-mono); white-space:nowrap;">${timeStr}</div>
          `;
          listEl.appendChild(row);
        });

      } catch(err) {
        if (listEl) listEl.innerHTML = `<div style="padding:48px 24px; text-align:center; color:var(--danger);">Gagal memuat timeline: ${sanitize(err.message)}</div>`;
      }
    };

    window.addHybridLog = async function(log) {
       const exists = window.hybridLogs.find(l => l.id === log.id);
       if (!exists) {
          window.hybridLogs.push(log);
          window.hybridLogs.sort(function(a, b) { return b.time - a.time; });
          if (window.hybridLogs.length > 200) window.hybridLogs = window.hybridLogs.slice(0, 200);
          window.renderHybridLogs();

          if (log.persist) {
            try {
              const sessionRes = await supabaseClient.auth.getSession();
              const token = sessionRes.data?.session?.access_token;
              if (token) {
                await fetch('/api/admin', {
                  method: 'POST',
                  headers: { 'Content-Type': 'application/json', 'Authorization': 'Bearer ' + token },
                  body: JSON.stringify({
                    action: 'log_activity',
                    type: log.type,
                    log_id: log.id,
                    user_name: log.user,
                    email: log.email || null,
                    dev_str: log.devStr || null
                  })
                });
              }
            } catch(e) { console.error("Error saving persistent activity log:", e); }
          }
       }
    };
