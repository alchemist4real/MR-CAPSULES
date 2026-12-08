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
          window.dispatchEvent(new CustomEvent('admin:logs'));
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
        showToast('No logs to export', 'info');
        return;
      }

      var headers = ['Timestamp', 'Waktu (WIB)', 'Kategori', 'Tipe Event', 'User', 'Email', 'Severity', 'Detail'];
      var rows = [headers.join(',')];

      logs.forEach(function(l) {
        var iso = new Date(l.time).toISOString();
        var wib = new Date(l.time).toLocaleString('en-GB', { dateStyle: 'short', timeStyle: 'medium' });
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
      showToast(`Exported ${logs.length} rows to CSV`, 'success');
    };

    var safeNum = function(v) { var n = Number(v); return isFinite(n) ? n : 0; };
    window.renderHybridLogs = function() {
      var logList = document.getElementById('activityLogList');
      var snippetEl = document.getElementById('dashLatestActivitySnippet');
      
      var raw = (window.hybridLogs || []).slice().sort(function(a, b) { return b.time - a.time; });
      
      // the Overview card shows the newest few, drawn by overview.js
      if (snippetEl && window.renderOverviewActivity) window.renderOverviewActivity();

      if (!logList) return;
      logList.innerHTML = '';
      // A newer render invalidates any chunks still queued from an older one.
      var logRenderToken = window._logRenderToken = (window._logRenderToken || 0) + 1;

      var filtered = window.getFilteredLogs();

      if (filtered.length === 0) {
        logList.innerHTML = '<div class="adm-empty">NOTHING MATCHES THIS FILTER</div>';
        return;
      }

      var logFrag = document.createDocumentFragment();
      var renderLogRow = function(log) {
        var item = document.createElement('div');
        item.className = 'adm-log-row';
        var d = window.describeLog ? window.describeLog(log) : { label: String(log.type || '').toUpperCase(), text: '', tone: 'line' };
        var p = log.payload || {};
        var meta = [];
        if (log.email) meta.push(sanitize(log.email));
        if (log.devStr) meta.push(sanitize(log.devStr));
        if (log.type === 'cbt:exam_submitted' && p.incorrect_questions && p.incorrect_questions.length) {
          meta.push('Wrong: ' + sanitize(p.incorrect_questions.slice(0, 10).map(safeNum).join(', ')) + (p.incorrect_questions.length > 10 ? '…' : ''));
        }
        if (log.type === 'cbt:exam_submitted') meta.push(Math.round(safeNum(p.duration_seconds) / 60) + ' min');
        if (log.type === 'module:dwell' && p.path) meta.push(sanitize(p.path));
        if (log.type === 'admin_action' && log.details) meta.push(sanitize(JSON.stringify(log.details).slice(0, 160)));
        if (log.type === 'online' && log.count > 1) meta.push((Number(log.count) || 0) + '× today');
        var when = new Date(log.time);
        item.innerHTML =
          '<span class="adm-pill adm-pill-' + d.tone + '">' + sanitize(d.label) + '</span>' +
          '<div class="adm-log-main">' +
            '<div><b>' + sanitize(log.user || 'Someone') + '</b> ' + sanitize(d.text) +
              (log.isGuest && log.type === 'login' ? ' <span class="adm-pill adm-pill-line">GUEST</span>' : '') + '</div>' +
            (meta.length ? '<div class="adm-log-meta">' + meta.join(' · ') + '</div>' : '') +
          '</div>' +
          '<time class="adm-feed-time" datetime="' + when.toISOString() + '" title="' + when.toLocaleString('en-GB') + '">' +
            sanitize(window.timeAgo ? window.timeAgo(log.time) : when.toLocaleString('en-GB')) + '</time>';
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

      if (titleEl) titleEl.textContent = (userName || userEmail || 'USER').toUpperCase();
      if (subEl) subEl.textContent = userEmail || userId || '';
      if (statsEl) statsEl.textContent = '';
      if (listEl) listEl.innerHTML = '<div class="adm-empty">LOADING…</div>';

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
        if (subEl) subEl.textContent = `${userEmail || ''} · ID ${(userId || '').slice(0, 8)}`;
        if (statsEl) {
          statsEl.innerHTML = `<span class="adm-pill adm-pill-solid">CBT ${totalExams}× · AVG ${avgScore}%</span> <span class="adm-pill adm-pill-soft">STUDIED ${dwellMinutes} MIN</span>`;
        }

        if (combinedStream.length === 0) {
          listEl.innerHTML = '<div class="adm-empty">NO ACTIVITY FOR THIS PERSON YET</div>';
          return;
        }

        // Same row as the activity list: timeline events map onto the shared event names.
        const TYPE_MAP = { 'auth:signup': 'signup', 'auth:login': 'login', 'auth:device_seen': 'device_seen' };
        listEl.innerHTML = combinedStream.map(ev => {
          const p = ev.payload || {};
          const log = { type: TYPE_MAP[ev.event_type] || ev.event_type, payload: p, user: userName || (userEmail || '').split('@')[0], time: ev.time || new Date(ev.created_at).getTime(),
            devStr: ev.event_type === 'auth:device_seen' ? [p.device_name, [p.city, p.country].filter(Boolean).join(', ')].filter(Boolean).join(' · ') : '' };
          const d = window.describeLog(log);
          const meta = [];
          if (ev.event_type === 'cbt:exam_submitted') meta.push(Math.round((Number(p.duration_seconds) || 0) / 60) + ' min');
          if (ev.event_type === 'module:view' || ev.event_type === 'module:dwell') meta.push(sanitize(p.path || ''));
          if (ev.event_type === 'cbt:exam_started') meta.push((Number(p.total_questions) || 0) + ' questions');
          const when = new Date(log.time);
          return '<div class="adm-log-row"><span class="adm-pill adm-pill-' + d.tone + '">' + sanitize(d.label) + '</span>' +
            '<div class="adm-log-main"><div>' + sanitize(d.text) + '</div>' + (meta.filter(Boolean).length ? '<div class="adm-log-meta">' + meta.filter(Boolean).join(' · ') + '</div>' : '') + '</div>' +
            '<time class="adm-feed-time" title="' + when.toLocaleString('en-GB') + '">' + sanitize(window.timeAgo(log.time)) + '</time></div>';
        }).join('');

      } catch(err) {
        if (listEl) listEl.innerHTML = `<div class="adm-empty adm-empty-alert">COULDN'T LOAD: ${sanitize(err.message)}</div>`;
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
