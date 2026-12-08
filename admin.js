let supabaseClient = null;
Object.defineProperty(window, 'supabaseClient', { get() { return supabaseClient; }, set(v) { supabaseClient = v; } });

// CodeMirror is only used by the file editor, so its assets load on first use (once, cached).
const CODEMIRROR_BASE = 'https://cdnjs.cloudflare.com/ajax/libs/codemirror/5.65.13/';
const CODEMIRROR_CSS = ['codemirror.min.css', 'theme/darcula.min.css', 'addon/dialog/dialog.min.css'];
const CODEMIRROR_JS = [
  'codemirror.min.js', 'mode/xml/xml.min.js', 'mode/javascript/javascript.min.js', 'mode/css/css.min.js',
  'mode/htmlmixed/htmlmixed.min.js', 'addon/search/searchcursor.min.js', 'addon/search/search.min.js',
  'addon/dialog/dialog.min.js', 'addon/search/jump-to-line.min.js', 'addon/edit/closebrackets.min.js',
  'addon/edit/closetag.min.js'
];
let codeMirrorReady = null;

function loadAssetElement(el) {
  return new Promise((resolve, reject) => {
    el.onload = () => resolve();
    el.onerror = () => reject(new Error('Failed to load ' + (el.src || el.href)));
    document.head.appendChild(el);
  });
}

function ensureCodeMirror() {
  if (!codeMirrorReady) {
    codeMirrorReady = (async () => {
      await Promise.all(CODEMIRROR_CSS.map(f => {
        const link = document.createElement('link');
        link.rel = 'stylesheet';
        link.href = CODEMIRROR_BASE + f;
        return loadAssetElement(link);
      }));
      // Scripts load one after another so core runs before modes and addons.
      for (const f of CODEMIRROR_JS) {
        const script = document.createElement('script');
        script.src = CODEMIRROR_BASE + f;
        script.async = false;
        await loadAssetElement(script);
      }
    })().catch(err => { codeMirrorReady = null; throw err; });
  }
  return codeMirrorReady;
}

// Gives the browser a turn to handle input between chunks of a long render.
function yieldToMain() {
  if (window.scheduler && typeof window.scheduler.yield === 'function') return window.scheduler.yield();
  return new Promise(resolve => setTimeout(resolve, 0));
}

    // GitHub raw content base URL (points to dedicated content repo MR-CAPSULES-CONTENT)
    const GITHUB_RAW_BASE = window.CONTENT_RAW_BASE || 'https://raw.githubusercontent.com/alchemist4real/MR-CAPSULES-CONTENT/main';

    // UTF-8 safe base64 encoding
    function utf8ToBase64(str) {
      const bytes = new TextEncoder().encode(str);
      let binary = '';
      for (let i = 0; i < bytes.length; i++) binary += String.fromCharCode(bytes[i]);
      return btoa(binary);
    }

    // WebKit/Safari compatible clipboard writer with execCommand fallback
    async function safeCopyToClipboard(text) {
      if (!text) return false;
      try {
        if (navigator.clipboard && navigator.clipboard.writeText) {
          await navigator.clipboard.writeText(text);
          return true;
        }
      } catch (err) {
        console.warn("navigator.clipboard.writeText failed, trying execCommand fallback:", err);
      }
      try {
        const ta = document.createElement('textarea');
        ta.value = text;
        ta.style.position = 'fixed';
        ta.style.left = '-9999px';
        ta.style.top = '0';
        ta.style.opacity = '0';
        ta.setAttribute('readonly', '');
        document.body.appendChild(ta);
        ta.focus();
        ta.select();
        ta.setSelectionRange(0, text.length);
        const success = document.execCommand('copy');
        document.body.removeChild(ta);
        return success;
      } catch (e) {
        console.error("execCommand fallback failed:", e);
        return false;
      }
    }
    window.safeCopyToClipboard = safeCopyToClipboard;

    let sessionToken = null;
    let currentPath = '';
    let currentTree = [];
    let fileCache = {};
    // Wave 1b sync state: last tree head seen, in-flight writes, and a sequence so only the newest tree load renders.
    let lastTreeHead = null;
    let adminWriteInProgress = 0;
    let treeLoadSeq = 0;
    const ADMIN_WRITE_ACTIONS = ['upload', 'upload_init', 'upload_chunk', 'upload_commit', 'create_file', 'create_folder', 'delete', 'delete_files', 'rename_file', 'rename_folder'];
    const ADMIN_CHUNK_BYTES = 2 * 1024 * 1024;

    // Expose to window for cross-script access (admin-workflow.js)
    Object.defineProperty(window, 'currentPath', { get() { return currentPath; }, set(v) { currentPath = v; } });
    Object.defineProperty(window, 'currentTree', { get() { return currentTree; }, set(v) { currentTree = v; } });
    Object.defineProperty(window, 'sessionToken', { get() { return sessionToken; }, set(v) { sessionToken = v; } });

    async function fetchFileSecureBlob(path, mimeType = 'application/octet-stream', repo) {
        const res = await adminAction('download', { path, repo });
        if (!res.success || !res.contentBase64) throw new Error("Failed to download: " + (res.error || 'Unknown error'));
        const fetchRes = await fetch(`data:${mimeType};base64,${res.contentBase64}`);
        return await fetchRes.blob();
    }

    // Decode a successful 'download' response to text (plain content or base64).
    function decodeDownloadText(res) {
        if (typeof res.content === 'string') return res.content;
        if (res.contentBase64) {
          const cleanB64 = res.contentBase64.replace(/\s+/g, '');
          const binStr = atob(cleanB64);
          const bytes = new Uint8Array(binStr.length);
          for (let i = 0; i < binStr.length; i++) bytes[i] = binStr.charCodeAt(i);
          return new TextDecoder('utf-8').decode(bytes);
        }
        throw new Error("Empty content received");
    }

    async function fetchFileSecureText(path, repo) {
        const res = await adminAction('download', { path, repo });
        if (!res.success) throw new Error("Failed to download: " + (res.error || 'Unknown error'));
        return decodeDownloadText(res);
    }

    let isGridMode = true;
    let selectedFiles = new Set();

    // Content previews run in sandboxed (opaque-origin) iframes; give them an
    // in-memory storage shim so modules that use localStorage still render.
    function sandboxPreviewHtml(html) {
      const shim = '<script>(function(){try{window.localStorage.getItem("__probe");return;}catch(e){}' +
        'function mk(){var s=Object.create(null),a={getItem:function(k){k=String(k);return k in s?s[k]:null;},setItem:function(k,v){s[String(k)]=String(v);},' +
        'removeItem:function(k){delete s[String(k)];},clear:function(){for(var k in s)delete s[k];},key:function(i){return Object.keys(s)[i]||null;}};' +
        'Object.defineProperty(a,"length",{get:function(){return Object.keys(s).length;}});return a;}' +
        'try{Object.defineProperty(window,"localStorage",{value:mk(),configurable:true});}catch(e){}' +
        'try{Object.defineProperty(window,"sessionStorage",{value:mk(),configurable:true});}catch(e){}})();<\/script>';
      html = String(html || '');
      if (/<head[^>]*>/i.test(html)) return html.replace(/(<head[^>]*>)/i, '$1' + shim);
      if (/<html[^>]*>/i.test(html)) return html.replace(/(<html[^>]*>)/i, '$1<head>' + shim + '</head>');
      return shim + html;
    }

    function sanitize(str) {
      if (!str) return '';
      const div = document.createElement('div');
      div.textContent = str;
      return div.innerHTML;
    }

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

    const authOverlay = document.getElementById('authOverlay');
    const authMessage = document.getElementById('authMessage');
    const _statusTextEl = document.getElementById('statusText');
    const _statusBarEl = document.querySelector('.status-bar');
    let _statusTimeout;
    const statusText = {
      set textContent(val) {
        if(_statusTextEl) _statusTextEl.textContent = val;
        if(_statusBarEl) {
          _statusBarEl.classList.add('active');
          clearTimeout(_statusTimeout);
          _statusTimeout = setTimeout(() => _statusBarEl.classList.remove('active'), 3000);
        }
      }
    };
    const fileBrowser = document.getElementById('fileBrowser');
    const pathBreadcrumbs = document.getElementById('pathBreadcrumbs');
    const _itemCountEl = document.getElementById('itemCount');
    const itemCount = {
      set textContent(val) {
        if(_itemCountEl) _itemCountEl.textContent = val;
        if(_statusBarEl) {
          _statusBarEl.classList.add('active');
          clearTimeout(_statusTimeout);
          _statusTimeout = setTimeout(() => _statusBarEl.classList.remove('active'), 3000);
        }
      }
    };
    const fileInput = document.getElementById('fileInput');

    // Search Filter Logic (150ms debounced)
    let searchTimeout;
    document.getElementById('searchInput').addEventListener('input', (e) => {
      clearTimeout(searchTimeout);
      searchTimeout = setTimeout(() => {
        const val = e.target.value.toLowerCase().trim();
        document.querySelectorAll('.file-item').forEach(el => {
          if (el.classList.contains('file-item-parent')) {
            el.classList.toggle('hidden', val.length > 0);
            return;
          }
          const name = el.querySelector('.file-name')?.textContent.toLowerCase() || '';
          el.classList.toggle('hidden', !name.includes(val));
        });
        updateBulkDeleteUI();
      }, 150);
    });

    // ============================================================================
    // UNIFIED MODAL MANAGER WITH DYNAMIC Z-INDEX STACKING
    // Ensures nested modals stack correctly without z-index collisions,
    // traps focus, handles Escape key close, and restores focus cleanly.
    // ============================================================================
    const ModalManager = (function () {
      const modalStack = [];
      let keydownListenerAttached = false;
      const FOCUSABLE_SELECTOR = 'button, [href], input, select, textarea, [tabindex]:not([tabindex="-1"])';
      const BASE_Z = 10000;

      function handleGlobalKeydown(e) {
        if (modalStack.length === 0) return;
        const currentModalInfo = modalStack[modalStack.length - 1];
        const { modalEl, options } = currentModalInfo;

        if (e.key === 'Escape' || e.keyCode === 27) {
          if (options.closeOnEscape !== false) {
            e.preventDefault();
            close(modalEl, { reason: 'escape' });
          }
          return;
        }

        if (e.key === 'Tab' || e.keyCode === 9) {
          const focusables = Array.from(modalEl.querySelectorAll(FOCUSABLE_SELECTOR))
            .filter(el => (el.offsetWidth > 0 || el.offsetHeight > 0 || el === document.activeElement) && !el.disabled);

          if (focusables.length === 0) {
            e.preventDefault();
            return;
          }

          const firstEl = focusables[0];
          const lastEl = focusables[focusables.length - 1];

          if (e.shiftKey) {
            if (document.activeElement === firstEl || !modalEl.contains(document.activeElement)) {
              e.preventDefault();
              lastEl.focus();
            }
          } else {
            if (document.activeElement === lastEl || !modalEl.contains(document.activeElement)) {
              e.preventDefault();
              firstEl.focus();
            }
          }
        }
      }

      function ensureListener() {
        if (!keydownListenerAttached) {
          document.addEventListener('keydown', handleGlobalKeydown, true);
          keydownListenerAttached = true;
        }
      }

      function open(modalEl, options = {}) {
        if (!modalEl) return;
        ensureListener();

        // Calculate dynamic z-index to guarantee top-most stacking for nested modals
        const currentZ = BASE_Z + ((modalStack.length + 1) * 20);
        modalEl.style.zIndex = currentZ;

        const previousActiveElement = document.activeElement;
        const modalInfo = { modalEl, previousActiveElement, options, onClose: options.onClose || null, zIndex: currentZ };
        modalStack.push(modalInfo);

        modalEl.classList.add('active');
        modalEl.classList.remove('hidden');
        modalEl.setAttribute('aria-modal', 'true');
        modalEl.setAttribute('role', 'dialog');

        setTimeout(() => {
          const initialFocus = options.initialFocusEl || modalEl.querySelector(FOCUSABLE_SELECTOR);
          if (initialFocus && typeof initialFocus.focus === 'function') initialFocus.focus();
        }, 60);
      }

      function close(modalEl, resultData = null) {
        if (!modalEl) return;
        const stackIdx = modalStack.findIndex(item => item.modalEl === modalEl);
        let modalInfo = null;
        if (stackIdx !== -1) {
          [modalInfo] = modalStack.splice(stackIdx, 1);
        }

        modalEl.classList.remove('active');
        if (modalEl.id === 'lightboxModal') {
          modalEl.classList.add('hidden');
          const img = document.getElementById('lightboxImage');
          const txt = document.getElementById('lightboxText');
          const frame = document.getElementById('lightboxFrame');
          if (img) img.classList.add('hidden');
          if (txt) txt.classList.add('hidden');
          if (frame) {
            frame.classList.add('hidden');
            frame.srcdoc = '';
            frame.src = 'about:blank';
          }
        }
        modalEl.style.zIndex = '';
        modalEl.removeAttribute('aria-modal');

        if (modalInfo && typeof modalInfo.onClose === 'function') {
          try { modalInfo.onClose(resultData); } catch (e) { console.error('Error in modal onClose:', e); }
        }

        // Restore focus to previous active element or previous modal in stack
        if (modalInfo && modalInfo.previousActiveElement && typeof modalInfo.previousActiveElement.focus === 'function') {
          modalInfo.previousActiveElement.focus();
        } else if (modalStack.length > 0) {
          const topModal = modalStack[modalStack.length - 1];
          const topFocusable = topModal.modalEl.querySelector(FOCUSABLE_SELECTOR);
          if (topFocusable) topFocusable.focus();
        }
      }

      function isTopModal(modalEl) {
        if (modalStack.length === 0) return false;
        return modalStack[modalStack.length - 1].modalEl === modalEl;
      }

      function getActiveCount() {
        return modalStack.length;
      }

      return { open, close, isTopModal, getActiveCount };
    })();

    window.ModalManager = ModalManager;

    // Custom Modals Logic
    window.customPrompt = function customPrompt(title, defaultValue = '') {
      return new Promise((resolve) => {
        const modal = document.getElementById('promptModal');
        const titleEl = document.getElementById('promptTitle');
        const inputEl = document.getElementById('promptInput');
        const btnCancel = document.getElementById('promptCancel');
        const btnConfirm = document.getElementById('promptConfirm');
        const btnHeaderCancel = document.getElementById('promptHeaderCancel');

        let msgEl = document.getElementById('promptMessageText');
        if (!msgEl) {
          msgEl = document.createElement('div');
          msgEl.id = 'promptMessageText';
          msgEl.className = 'prompt-message-text';
          inputEl.parentNode.insertBefore(msgEl, inputEl);
        }

        if (title.length > 30) {
          titleEl.textContent = 'INPUT REQUIRED';
          msgEl.textContent = title;
          msgEl.style.display = 'block';
        } else {
          titleEl.textContent = title;
          msgEl.style.display = 'none';
        }

        inputEl.value = defaultValue;
        inputEl.style.display = 'block';
        btnCancel.style.display = '';
        btnConfirm.textContent = 'Confirm';

        let resolved = false;
        const cleanupAndResolve = (val) => {
          if (resolved) return;
          resolved = true;
          if (msgEl) msgEl.style.display = 'none';
          btnCancel.onclick = null;
          btnConfirm.onclick = null;
          inputEl.onkeydown = null;
          if (btnHeaderCancel) btnHeaderCancel.onclick = null;
          ModalManager.close(modal);
          resolve(val);
        };

        btnCancel.onclick = () => cleanupAndResolve(null);
        btnConfirm.onclick = () => cleanupAndResolve(inputEl.value);
        if (btnHeaderCancel) {
          btnHeaderCancel.onclick = () => cleanupAndResolve(null);
        }

        inputEl.onkeydown = (e) => {
          if (e.key === 'Enter') {
            e.preventDefault();
            cleanupAndResolve(inputEl.value);
          }
        };

        ModalManager.open(modal, {
          initialFocusEl: inputEl,
          onClose: () => cleanupAndResolve(null)
        });
      });
    };

    window.customConfirm = function customConfirm(title, message = '') {
      return new Promise((resolve) => {
        const modal = document.getElementById('promptModal');
        const titleEl = document.getElementById('promptTitle');
        const inputEl = document.getElementById('promptInput');
        const btnCancel = document.getElementById('promptCancel');
        const btnConfirm = document.getElementById('promptConfirm');
        const btnHeaderCancel = document.getElementById('promptHeaderCancel');

        let msgEl = document.getElementById('promptMessageText');
        if (!msgEl) {
          msgEl = document.createElement('div');
          msgEl.id = 'promptMessageText';
          msgEl.className = 'prompt-message-text';
          inputEl.parentNode.insertBefore(msgEl, inputEl);
        }

        if (message) {
          titleEl.textContent = title;
          msgEl.textContent = message;
        } else if (title.length > 25) {
          titleEl.textContent = 'CONFIRM ACTION';
          msgEl.textContent = title;
        } else {
          titleEl.textContent = title;
          msgEl.textContent = '';
        }
        msgEl.style.display = msgEl.textContent ? 'block' : 'none';

        inputEl.style.display = 'none';
        btnCancel.style.display = '';
        btnConfirm.textContent = 'Confirm';

        let resolved = false;
        const cleanupAndResolve = (val) => {
          if (resolved) return;
          resolved = true;
          if (msgEl) msgEl.style.display = 'none';
          inputEl.style.display = '';
          btnCancel.onclick = null;
          btnConfirm.onclick = null;
          if (btnHeaderCancel) btnHeaderCancel.onclick = null;
          ModalManager.close(modal);
          resolve(val);
        };

        btnCancel.onclick = () => cleanupAndResolve(false);
        btnConfirm.onclick = () => cleanupAndResolve(true);
        if (btnHeaderCancel) {
          btnHeaderCancel.onclick = () => cleanupAndResolve(false);
        }

        ModalManager.open(modal, {
          initialFocusEl: btnConfirm,
          onClose: () => cleanupAndResolve(false)
        });
      });
    };

    window.customAlert = function customAlert(title, msg) {
      if (!msg) { msg = title; title = 'Alert'; }
      return new Promise((resolve) => {
        const modal = document.getElementById('promptModal');
        const titleEl = document.getElementById('promptTitle');
        const inputEl = document.getElementById('promptInput');
        const btnCancel = document.getElementById('promptCancel');
        const btnConfirm = document.getElementById('promptConfirm');
        const btnHeaderCancel = document.getElementById('promptHeaderCancel');

        titleEl.textContent = title;
        inputEl.style.display = 'none';

        let msgEl = document.getElementById('promptMessageText');
        if (!msgEl) {
          msgEl = document.createElement('div');
          msgEl.id = 'promptMessageText';
          msgEl.className = 'prompt-message-text';
          inputEl.parentNode.insertBefore(msgEl, inputEl);
        }
        msgEl.textContent = msg;
        msgEl.style.display = 'block';

        btnCancel.style.display = 'none';
        btnConfirm.textContent = 'OK';

        let resolved = false;
        const cleanupAndResolve = () => {
          if (resolved) return;
          resolved = true;
          msgEl.style.display = 'none';
          inputEl.style.display = '';
          btnCancel.style.display = '';
          btnConfirm.textContent = 'Confirm';
          btnConfirm.onclick = null;
          if (btnHeaderCancel) btnHeaderCancel.onclick = null;
          ModalManager.close(modal);
          resolve();
        };

        btnConfirm.onclick = () => cleanupAndResolve();
        if (btnHeaderCancel) btnHeaderCancel.onclick = () => cleanupAndResolve();

        ModalManager.open(modal, {
          initialFocusEl: btnConfirm,
          onClose: () => cleanupAndResolve()
        });
      });
    };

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
            if (errEl) { errEl.textContent = 'Please enter email and password'; errEl.style.display = 'block'; }
            return;
          }
          if (errEl) errEl.style.display = 'none';
          if (submitBtn) { submitBtn.disabled = true; submitBtn.textContent = 'Signing in...'; }
          try {
            const { data, error } = await supabaseClient.auth.signInWithPassword({ email, password });
            if (error) throw error;
            if (data && data.session) {
              loginForm.style.display = 'none';
              if (spinner) spinner.style.display = '';
              if (authMsg) { authMsg.style.display = ''; authMsg.textContent = 'Verifying permissions...'; }
              await verifyAdmin(data.session);
            }
          } catch (err) {
            if (errEl) { errEl.textContent = err.message || 'Login failed'; errEl.style.display = 'block'; }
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
            redirectToHome("Initialization failed. Check connection.");
        }
    })();

    async function verifyAdmin(session) {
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
              if (wRes && wRes.success) showToast('WhatsApp updated!', 'success');
              else showToast('Failed: ' + (wRes?.error || 'Unknown error'), 'error');
            }
          };
          if (typeof withButtonLoading === 'function') {
            await withButtonLoading(btnSaveWaMobile, saveFn, 'Saving...');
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
                      if (d.city || d.country) devLabel += ` [📍 ${d.city ? d.city + ', ' : ''}${d.country || ''}]`;
                      if (d.is_safari) devLabel += ' 🍎';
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
                   if (window.showToast) window.showToast('Please enter an announcement message', 'error');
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
                     if (window.showToast) window.showToast('Announcement broadcasted successfully!', 'success');
                   } catch(err) {
                     console.error("Broadcast failed:", err);
                     if (window.showToast) window.showToast('Broadcast error: ' + err.message, 'error');
                   }
                 }, 'Sending...');
              };
            }

            // Setup Config Switches
            const cfgRes = await adminAction('get_config');
            const toggle = document.getElementById('toggleSignup');
            const toggleGuest = document.getElementById('toggleGuest');
            const toggleMaint = document.getElementById('toggleMaintenance');
            
            if (cfgRes && cfgRes.success) {
              window.configSha = cfgRes.sha;
              const configObj = cfgRes.config || {};
              if (toggle) toggle.checked = configObj.allowSignup !== false;
              if (toggleGuest) toggleGuest.checked = configObj.allowGuest !== false;
              if (toggleMaint) toggleMaint.checked = configObj.maintenanceMode === true;
            } else {
              window.configSha = null;
              if (toggle) toggle.checked = true;
              if (toggleGuest) toggleGuest.checked = true;
              if (toggleMaint) toggleMaint.checked = false;
            }
            
            const updateConfig = async () => {
              const isAllowed = toggle ? toggle.checked : true;
              const isGuestAllowed = toggleGuest ? toggleGuest.checked : true;
              const isMaint = toggleMaint ? toggleMaint.checked : false;
              await adminAction('update_config', { allowSignup: isAllowed, allowGuest: isGuestAllowed, maintenanceMode: isMaint });
            };
            
            if (toggle) {
              toggle.onchange = async (e) => {
                 if (!await customConfirm('Are you sure you want to change allow signup setting?')) {
                   e.target.checked = !e.target.checked;
                   return;
                 }
                 await updateConfig();
              };
            }
            if (toggleGuest) {
              toggleGuest.onchange = async (e) => {
                 if (!await customConfirm('Are you sure you want to ' + (e.target.checked ? 'enable' : 'disable') + ' guest access?')) {
                   e.target.checked = !e.target.checked;
                   return;
                 }
                 await updateConfig();
              };
            }
            if (toggleMaint) {
              toggleMaint.onchange = async (e) => {
                 if (!await customConfirm('Are you sure you want to toggle maintenance mode?')) {
                   e.target.checked = !e.target.checked;
                   return;
                 }
                 await updateConfig();
                 if (window.sessionRoom) {
                   try {
                     await window.sessionRoom.send({
                        type: 'broadcast',
                        event: e.target.checked ? 'maintenance_on' : 'maintenance_off',
                        payload: {}
                     });
                   } catch(err) { console.error(err); }
                 }
              };
            }
          } catch(e) { console.error("Admin setup error:", e); }
          
          loadTree();
        } else {
          // If token might be stale (401/403), try refreshing session once
          if (!verifyAdmin._retried && (res.status === 401 || res.status === 403)) {
            verifyAdmin._retried = true;
            try {
              const { data: refreshData } = await supabaseClient.auth.refreshSession();
              if (refreshData?.session) {
                return verifyAdmin(refreshData.session);
              }
            } catch(re) {}
          }
          verifyAdmin._retried = false;
          redirectToHome(data.error || "Forbidden. You are not an admin.");
        }
      } catch(e) {
        // On timeout or network error, retry once with refreshed token
        if (!verifyAdmin._retried) {
          verifyAdmin._retried = true;
          try {
            const { data: refreshData } = await supabaseClient.auth.refreshSession();
            if (refreshData?.session) {
              return verifyAdmin(refreshData.session);
            }
          } catch(re) {}
        }
        verifyAdmin._retried = false;
        redirectToHome(e.name === 'AbortError' ? "Verification timed out. Check your connection." : "Verification failed: " + e.message);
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

    // Load Data
    window.currentMountMode = 'ALL';
    window.loadTree = loadTree;
    // opts: {ref, refRepo} pins the listing to a commit (read-after-write); {silent} skips status text and selection reset.
    async function loadTree(opts = {}) {
      const mode = window.currentMountMode;
      const seq = ++treeLoadSeq;
      if (!opts.silent) {
        statusText.textContent = `Fetching repository (${mode})...`;
        fileBrowser.innerHTML = '';
      }
      const payload = { mount: mode };
      if (opts.ref) {
        payload.ref = opts.ref;
        if (opts.refRepo) payload.refRepo = opts.refRepo;
      }
      const data = await adminAction('tree', payload, { quiet: true });
      if (seq !== treeLoadSeq) return false; // a newer load has started; drop this result
      if (data.success && Array.isArray(data.tree)) {
        currentTree = data.tree.filter(i => i.path.startsWith('content/') || i.path.startsWith('cover/'));
        // Same token shape as tree_head (branch heads joined with ':'); the poll re-syncs it if the order differs.
        if (data.heads && typeof data.heads === 'object' && Object.keys(data.heads).length) lastTreeHead = Object.values(data.heads).join(':');
        else if (data.headSha) lastTreeHead = data.headSha;
        if (!opts.silent) selectedFiles.clear();
        renderBrowser();
        updateBulkDeleteUI();
        if (!opts.silent) statusText.textContent = `Repository loaded (${data.mount || mode}).`;
        const statusTag = document.getElementById('mountStatusTag');
        if (statusTag) {
          statusTag.textContent = `● ${data.mount || mode} MOUNTED`;
        }
        return true;
      }
      statusText.textContent = 'Failed to load tree: ' + (data.error || 'unknown error');
      return false;
    }

    // Files view auto-refresh: one poll timer, plus focus and visibility triggers.
    let treeHeadCheckBusy = false;
    async function checkTreeHead() {
      if (treeHeadCheckBusy || adminWriteInProgress > 0 || !sessionToken) return;
      if (document.visibilityState !== 'visible') return;
      const viewFiles = document.getElementById('viewFiles');
      if (!viewFiles || !viewFiles.classList.contains('active')) return;
      treeHeadCheckBusy = true;
      try {
        const head = await adminAction('tree_head', { mount: window.currentMountMode }, { quiet: true, timeoutMs: 15000 });
        if (head.success && head.sha && head.sha !== lastTreeHead && adminWriteInProgress === 0) {
          const loaded = await loadTree({ silent: true });
          if (loaded) lastTreeHead = head.sha;
        }
      } finally {
        treeHeadCheckBusy = false;
      }
    }
    if (!window._treeHeadPollTimer) {
      window._treeHeadPollTimer = setInterval(checkTreeHead, 30000);
      window.addEventListener('focus', checkTreeHead);
      document.addEventListener('visibilitychange', () => {
        if (document.visibilityState === 'visible') checkTreeHead();
      });
    }

    window.renderBrowser = renderBrowser;
    function renderBrowser() {
      fileBrowser.innerHTML = '';
      // A newer render invalidates any chunks still queued from an older one.
      const fileRenderToken = window._fileRenderToken = (window._fileRenderToken || 0) + 1;
      
      // Touch-friendly Breadcrumbs with Pills
      const pathRootEl = document.getElementById('pathRoot');
      if (pathRootEl) {
        pathRootEl.className = currentPath === '' ? 'path-current' : 'path-link';
        pathRootEl.onclick = () => { currentPath = ''; renderBrowser(); };
      }

      if (currentPath === '') {
        pathBreadcrumbs.innerHTML = '';
      } else {
        const parts = currentPath.replace(/\/+$/, '').split('/');
        let html = '';
        let buildPath = '';
        parts.forEach((p, i) => {
          buildPath += p + '/';
          const isLast = i === parts.length - 1;
          html += `<span class="path-separator">/</span><span class="${isLast ? 'path-current' : 'path-link'}" data-path="${buildPath}">${sanitize(p)}</span>`;
        });
        pathBreadcrumbs.innerHTML = html;
        
        pathBreadcrumbs.querySelectorAll('.path-link').forEach(el => {
          el.addEventListener('click', (e) => {
            e.stopPropagation();
            currentPath = el.getAttribute('data-path');
            renderBrowser();
          });
        });
      }

      // Map contents under current path
      let items = new Map();
      currentTree.forEach(item => {
        if (item.path.startsWith(currentPath)) {
          const remainder = item.path.substring(currentPath.length);
          if (remainder.length === 0) return;
          
          const parts = remainder.split('/');
          const name = parts[0];
          const isFile = parts.length === 1 && item.type === 'blob';
          // .gitkeep only marks an empty folder; the folder still shows through its path prefix.
          if (isFile && name === '.gitkeep') return;

          if (!items.has(name)) {
            items.set(name, {
              name: name,
              type: isFile ? 'file' : 'folder',
              path: currentPath + name + (isFile ? '' : '/'),
              sha: isFile ? item.sha : null,
              _repo: isFile ? item._repo : null,
              _synced: isFile ? item._synced : false
            });
          }
        }
      });

      const sortedItems = Array.from(items.values()).sort((a,b) => {
        if(a.type === b.type) return a.name.localeCompare(b.name);
        return a.type === 'folder' ? -1 : 1;
      });

      if (sortedItems.length === 0 && currentPath === '') {
        sortedItems.push({name: 'content', type: 'folder', path: 'content/', sha: null});
        sortedItems.push({name: 'cover', type: 'folder', path: 'cover/', sha: null});
      }

      itemCount.textContent = `${sortedItems.length} items`;

      // Parent Directory Item ("..") when inside a subfolder
      if (currentPath !== '') {
        const parentDiv = document.createElement('div');
        parentDiv.className = 'file-item file-item-parent';
        parentDiv.title = 'Up to parent directory';
        parentDiv.setAttribute('tabindex', '0');
        parentDiv.setAttribute('role', 'button');
        parentDiv.setAttribute('aria-label', 'Up to parent folder');

        parentDiv.innerHTML = `
          <div class="file-icon" style="color:var(--accent);">
            <svg viewBox="0 0 24 24" width="20" height="20" fill="none" stroke="currentColor" stroke-width="2.5" stroke-linecap="round" stroke-linejoin="round">
              <polyline points="15 18 9 12 15 6"></polyline>
            </svg>
          </div>
          <div class="file-name" style="font-weight:700; color:var(--text-main);">.. (Up to Parent Folder)</div>
        `;

        const goUp = () => {
          const trimmed = currentPath.replace(/\/+$/, '');
          const lastSlash = trimmed.lastIndexOf('/');
          currentPath = lastSlash >= 0 ? trimmed.substring(0, lastSlash + 1) : '';
          renderBrowser();
        };

        parentDiv.addEventListener('click', (e) => {
          e.stopPropagation();
          goUp();
        });
        parentDiv.addEventListener('keydown', (e) => {
          if (e.key === 'Enter' || e.key === ' ') {
            e.preventDefault();
            goUp();
          }
        });

        fileBrowser.appendChild(parentDiv);
      }

      // Empty folder display with large touch-friendly buttons
      if (sortedItems.length === 0 && currentPath !== '') {
        const emptyDiv = document.createElement('div');
        emptyDiv.className = 'file-browser-empty';
        emptyDiv.style.gridColumn = '1 / -1';
        emptyDiv.style.padding = '36px 16px';
        emptyDiv.style.textAlign = 'center';
        emptyDiv.style.color = 'var(--text-muted)';
        emptyDiv.innerHTML = `
          <div style="width:48px; height:48px; border-radius:50%; background:color-mix(in srgb, var(--c3) 15%, transparent); display:flex; align-items:center; justify-content:center; margin:0 auto 12px; color:var(--text-muted);">
            <svg viewBox="0 0 24 24" width="24" height="24" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round"><path d="M22 19a2 2 0 0 1-2 2H4a2 2 0 0 1-2-2V5a2 2 0 0 1 2-2h5l2 3h9a2 2 0 0 1 2 2z"></path></svg>
          </div>
          <div style="font-size:14px; font-weight:700; color:var(--text-main); margin-bottom:4px;">Folder is Empty</div>
          <div style="font-size:12px; margin-bottom:16px;">Folder ini kosong. Tarik file ke sini atau buat file/folder baru.</div>
          <div style="display:flex; justify-content:center; gap:8px; flex-wrap:wrap;">
            <button class="btn-unified primary" id="btnEmptyUpload">Upload File</button>
            <button class="btn-unified" id="btnEmptyNewFile">New File</button>
            <button class="btn-unified" id="btnEmptyNewFolder">New Folder</button>
          </div>
        `;
        emptyDiv.querySelector('#btnEmptyUpload').onclick = () => document.getElementById('fileInput').click();
        emptyDiv.querySelector('#btnEmptyNewFile').onclick = () => document.getElementById('btnNewFile').click();
        emptyDiv.querySelector('#btnEmptyNewFolder').onclick = () => document.getElementById('btnNewFolder').click();
        fileBrowser.appendChild(emptyDiv);
      }

      const fileFrag = document.createDocumentFragment();
      const renderFileItem = item => {
        const div = document.createElement('div');
        const isChecked = selectedFiles.has(item.path);
        div.className = 'file-item' + (isChecked ? ' selected' : '');
        div.setAttribute('tabindex', '0');
        div.setAttribute('role', 'button');
        div.setAttribute('data-path', item.path);
        div.setAttribute('data-type', item.type);
        div.setAttribute('aria-label', `${item.type === 'folder' ? 'Folder' : 'File'}: ${item.name}`);
        
        let icon = '';
        const isImg = item.name.match(/\.(jpg|jpeg|png|gif|webp)$/i);
        if (item.type === 'folder') {
          icon = '<svg viewBox="0 0 24 24" width="20" height="20" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><path d="M22 19a2 2 0 0 1-2 2H4a2 2 0 0 1-2-2V5a2 2 0 0 1 2-2h5l2 3h9a2 2 0 0 1 2 2z"></path></svg>';
        } else if (isImg) {
          icon = '<svg viewBox="0 0 24 24" width="20" height="20" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><rect x="3" y="3" width="18" height="18" rx="2" ry="2"></rect><circle cx="8.5" cy="8.5" r="1.5"></circle><polyline points="21 15 16 10 5 21"></polyline></svg>';
        } else if (item.name.endsWith('.html')) {
          icon = '<svg viewBox="0 0 24 24" width="20" height="20" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><polyline points="16 18 22 12 16 6"></polyline><polyline points="8 6 2 12 8 18"></polyline></svg>';
        } else {
          icon = '<svg viewBox="0 0 24 24" width="20" height="20" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><path d="M13 2H6a2 2 0 0 0-2 2v16a2 2 0 0 0 2 2h12a2 2 0 0 0 2-2V9z"></path><polyline points="13 2 13 9 20 9"></polyline></svg>';
        }
        
        let cbHtml = '';
        if (item.type !== 'folder') {
          cbHtml = `
            <div class="file-checkbox-wrap" title="Select item">
              <input type="checkbox" class="file-checkbox" data-path="${item.path}" data-sha="${item.sha || ''}" ${isChecked ? 'checked' : ''} aria-label="Select ${sanitize(item.name)}">
            </div>
          `;
        }

        let repoTagHtml = '';
        if (item.type !== 'folder') {
          if (item._synced) {
            repoTagHtml = '<span class="repo-tag synced" title="Synced across CONTENT & MAIN repositories">SYNCED</span>';
          } else if (item._repo === 'MR-CAPSULES-CONTENT') {
            repoTagHtml = '<span class="repo-tag content-repo" title="Hosted in Primary CONTENT Repository">CONTENT</span>';
          } else if (item._repo === 'MR-CAPSULES') {
            repoTagHtml = '<span class="repo-tag main-repo" title="Hosted in MAIN Engine Repository">MAIN</span>';
          }
        }
        
        div.innerHTML = `
          ${cbHtml}
          <div class="file-icon">${icon}</div>
          <div class="file-name" title="${sanitize(item.name)}">
            ${sanitize(item.name)}
            ${repoTagHtml}
          </div>
          <div class="file-actions">
            <button class="btn btn-actions" type="button" title="Actions" aria-label="Actions for ${sanitize(item.name)}" data-json='${encodeURIComponent(JSON.stringify(item))}'>
              <svg viewBox="0 0 24 24" width="16" height="16" fill="currentColor">
                <circle cx="12" cy="5" r="2"></circle>
                <circle cx="12" cy="12" r="2"></circle>
                <circle cx="12" cy="19" r="2"></circle>
              </svg>
            </button>
          </div>
        `;

        const activateItem = () => {
          if (item.type === 'folder') {
            currentPath = item.path;
            renderBrowser();
          } else {
            showPreview(item, isImg);
          }
        };

        const cb = div.querySelector('.file-checkbox');
        const cbWrap = div.querySelector('.file-checkbox-wrap');
        const toggleSelection = (e) => {
          if (e) e.stopPropagation();
          if (cb) {
            const willCheck = !selectedFiles.has(item.path);
            cb.checked = willCheck;
            if (willCheck) selectedFiles.add(item.path);
            else selectedFiles.delete(item.path);
            div.classList.toggle('selected', willCheck);
            updateBulkDeleteUI();
          }
        };

        if (cbWrap) {
          cbWrap.onclick = (e) => toggleSelection(e);
        }
        if (cb) {
          cb.onclick = (e) => e.stopPropagation();
          cb.onchange = (e) => {
            e.stopPropagation();
            if (e.target.checked) selectedFiles.add(item.path);
            else selectedFiles.delete(item.path);
            div.classList.toggle('selected', e.target.checked);
            updateBulkDeleteUI();
          };
        }

        const btnAct = div.querySelector('.btn-actions');
        if (btnAct) {
          btnAct.onclick = (e) => {
            e.stopPropagation();
            openContextModal(item);
          };
        }

        // Touch Long-Press Handling (500ms hold triggers context menu)
        let touchStartX = 0;
        let touchStartY = 0;
        let touchTimer = null;
        let isLongPress = false;

        div.addEventListener('touchstart', (e) => {
          if (e.target.closest('.file-checkbox-wrap') || e.target.closest('.btn-actions')) return;
          isLongPress = false;
          touchStartX = e.touches[0].clientX;
          touchStartY = e.touches[0].clientY;
          touchTimer = setTimeout(() => {
            isLongPress = true;
            if (navigator.vibrate) {
              try { navigator.vibrate(40); } catch(ex) {}
            }
            openContextModal(item);
          }, 500);
        }, { passive: true });

        div.addEventListener('touchmove', (e) => {
          const moveX = Math.abs(e.touches[0].clientX - touchStartX);
          const moveY = Math.abs(e.touches[0].clientY - touchStartY);
          if (moveX > 10 || moveY > 10) {
            clearTimeout(touchTimer);
          }
        }, { passive: true });

        div.addEventListener('touchend', (e) => {
          clearTimeout(touchTimer);
          if (isLongPress) {
            e.preventDefault();
            e.stopPropagation();
          }
        });

        div.addEventListener('touchcancel', () => {
          clearTimeout(touchTimer);
        });

        // Mouse & General Click Handler (entire card/row is active!)
        div.addEventListener('click', (e) => {
          if (isLongPress) {
            isLongPress = false;
            return;
          }
          if (e.target.closest('.file-checkbox-wrap') || e.target.closest('.btn-actions')) {
            return;
          }
          activateItem();
        });

        // Mouse Right-Click Context Menu
        div.addEventListener('contextmenu', (e) => {
          e.preventDefault();
          e.stopPropagation();
          openContextModal(item);
        });

        // Keyboard Support (Enter to open, Space to select)
        div.addEventListener('keydown', (e) => {
          if (e.key === 'Enter') {
            e.preventDefault();
            activateItem();
          } else if (e.key === ' ') {
            e.preventDefault();
            toggleSelection(e);
          }
        });

        fileFrag.appendChild(div);
      };

      // Items go in 200 at a time; each chunk is inserted once and yields before the next.
      const FILE_CHUNK = 200;
      let fileIndex = 0;
      const renderFileChunk = () => {
        if (fileRenderToken !== window._fileRenderToken) return;
        const end = Math.min(fileIndex + FILE_CHUNK, sortedItems.length);
        for (; fileIndex < end; fileIndex++) renderFileItem(sortedItems[fileIndex]);
        fileBrowser.appendChild(fileFrag);
        if (fileIndex < sortedItems.length) {
          yieldToMain().then(renderFileChunk);
        } else {
          updateBulkDeleteUI();
        }
      };
      renderFileChunk();
    }

    function openContextModal(item) {
      const modal = document.getElementById('contextModal');
      const container = document.getElementById('contextActions');
      document.getElementById('contextTitle').textContent = item.name;
      
      let html = '';
      if (item.type === 'folder') {
        html += `<button class="btn-unified primary" id="ctxOpenFolder">
          <svg viewBox="0 0 24 24" width="14" height="14" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M22 19a2 2 0 0 1-2 2H4a2 2 0 0 1-2-2V5a2 2 0 0 1 2-2h5l2 3h9a2 2 0 0 1 2 2z"></path><polyline points="9 13 12 10 15 13"></polyline></svg>
          <span>Open Folder</span>
        </button>`;
        html += `<button class="btn-unified" id="ctxRenameFolder">
          <svg viewBox="0 0 24 24" width="14" height="14" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M17 3a2.828 2.828 0 1 1 4 4L7.5 20.5 2 22l1.5-5.5L17 3z"></path></svg>
          <span>Rename Folder</span>
        </button>`;
      } else {
        if (item.name.endsWith('.html')) {
          html += `<button class="btn-unified primary" id="ctxPreview">
            <svg viewBox="0 0 24 24" width="14" height="14" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M1 12s4-8 11-8 11 8 11 8-4 8-11 8-11-8-11-8z"></path><circle cx="12" cy="12" r="3"></circle></svg>
            <span>Preview Module</span>
          </button>`;
          html += `<button class="btn-unified" id="ctxEdit">
            <svg viewBox="0 0 24 24" width="14" height="14" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M12 20h9"></path><path d="M16.5 3.5a2.121 2.121 0 0 1 3 3L7 19l-4 1 1-4L16.5 3.5z"></path></svg>
            <span>Edit Code</span>
          </button>`;
        }
        html += `<button class="btn-unified primary" id="ctxCreateTask">
          <svg viewBox="0 0 24 24" width="14" height="14" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><line x1="12" y1="5" x2="12" y2="19"></line><line x1="5" y1="12" x2="19" y2="12"></line></svg>
          <span>Create Task</span>
        </button>`;
        html += `<button class="btn-unified" id="ctxDownload">
          <svg viewBox="0 0 24 24" width="14" height="14" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M21 15v4a2 2 0 0 1-2 2H5a2 2 0 0 1-2-2V8a2 2 0 0 1 2-2h6"></path><polyline points="7 10 12 15 17 10"></polyline><line x1="12" y1="15" x2="12" y2="3"></line></svg>
          <span>Download</span>
        </button>`;
        html += `<button class="btn-unified" id="ctxMove">
          <svg viewBox="0 0 24 24" width="14" height="14" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><polyline points="5 9 2 12 5 15"></polyline><polyline points="9 5 12 2 15 5"></polyline><polyline points="15 19 12 22 9 19"></polyline><polyline points="19 9 22 12 19 15"></polyline><line x1="2" y1="12" x2="22" y2="12"></line><line x1="12" y1="2" x2="12" y2="22"></line></svg>
          <span>Move</span>
        </button>`;
        html += `<button class="btn-unified" id="ctxRename">
          <svg viewBox="0 0 24 24" width="14" height="14" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M17 3a2.828 2.828 0 1 1 4 4L7.5 20.5 2 22l1.5-5.5L17 3z"></path></svg>
          <span>Rename</span>
        </button>`;
      }
      html += `<button class="btn-unified danger" id="ctxDelete">
        <svg viewBox="0 0 24 24" width="14" height="14" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><polyline points="3 6 5 6 21 6"></polyline><path d="M19 6v14a2 2 0 0 1-2 2H7a2 2 0 0 1-2-2V6m3 0V4a2 2 0 0 1 2-2h4a2 2 0 0 1 2 2v2"></path></svg>
        <span>${item.type === 'folder' ? 'Delete Folder' : 'Delete'}</span>
      </button>`;
      container.innerHTML = html;
      
      ModalManager.open(modal);
      
      const contextCancelBtn = document.getElementById('contextCancel');
      if (contextCancelBtn) {
        contextCancelBtn.onclick = () => ModalManager.close(modal);
      }
      
      if (document.getElementById('ctxOpenFolder')) {
        document.getElementById('ctxOpenFolder').onclick = () => {
          ModalManager.close(modal);
          currentPath = item.path;
          renderBrowser();
        };
      }
      if (document.getElementById('ctxRenameFolder')) {
        document.getElementById('ctxRenameFolder').onclick = async () => {
          ModalManager.close(modal);
          const currentFolderName = item.name.replace(/\/$/, '');
          const newName = await customPrompt("Enter new folder name:", currentFolderName);
          if (!newName || newName.trim() === '' || newName.trim() === currentFolderName) return;
          const cleanNewName = newName.trim().replace(/[\\/]/g, '');
          const cleanPath = item.path.replace(/\/$/, '');
          const lastSlash = cleanPath.lastIndexOf('/');
          const parentDir = lastSlash >= 0 ? cleanPath.substring(0, lastSlash + 1) : '';
          const newFolderPath = parentDir + cleanNewName + '/';

          statusText.textContent = `Renaming folder to ${cleanNewName}...`;
          const renameRes = await renameWithOverwrite('rename_folder', { oldPath: item.path, newPath: newFolderPath, repo: folderRepo(item.path) });
          await finishWrite('Rename folder', renameRes);
        };
      }
      if (document.getElementById('ctxPreview')) {
        document.getElementById('ctxPreview').onclick = async () => {
          ModalManager.close(modal);
          showPreview(item, false);
        };
      }
      if (document.getElementById('ctxEdit')) {
        document.getElementById('ctxEdit').onclick = async () => {
          ModalManager.close(modal);
          openEditor(item);
        };
      }
      if (document.getElementById('ctxDownload')) {
        document.getElementById('ctxDownload').onclick = async () => {
          ModalManager.close(modal);
          try {
            const blob = await fetchFileSecureBlob(item.path, 'application/octet-stream', item._repo);
            const url = window.URL.createObjectURL(blob);
            const a = document.createElement('a'); a.href = url; a.download = item.name;
            document.body.appendChild(a); a.click(); document.body.removeChild(a);
            window.URL.revokeObjectURL(url);
          } catch(e) {
            console.error(e);
            showToast('Download via API failed. Opening fallback...', 'error');
            window.open(`${GITHUB_RAW_BASE}/${item.path}`, '_blank');
          }
        };
      }
      if (document.getElementById('ctxMove')) {
        document.getElementById('ctxMove').onclick = async (e) => {
          ModalManager.close(modal);
          const cleanPath = item.path.replace(/^\/+/, '');
          const lastSlash = cleanPath.lastIndexOf('/');
          const currentDir = lastSlash >= 0 ? cleanPath.substring(0, lastSlash + 1) : '';
          const newDir = await customPrompt("Enter new directory path (e.g. content/semester 1/):", currentDir || currentPath);
          if (!newDir || newDir.trim() === '' || newDir.trim() === currentDir) return;
          const cleanDir = newDir.trim().replace(/\\/g, '/').replace(/^\/+/, '').replace(/\/+$/, '') + '/';
          statusText.textContent = `Moving file to ${cleanDir}...`;
          const moveRes = await renameWithOverwrite('rename_file', { path: item.path, newPath: cleanDir + item.name, repo: item._repo });
          await finishWrite('Move', moveRes);
        };
      }
      if (document.getElementById('ctxRename')) {
        document.getElementById('ctxRename').onclick = async () => {
          ModalManager.close(modal);
          const newName = await customPrompt("Enter new file name:", item.name);
          if (!newName || newName.trim() === '' || newName.trim() === item.name) return;
          const cleanName = newName.trim().replace(/[\\/]/g, '');
          const cleanPath = item.path.replace(/^\/+/, '');
          const lastSlash = cleanPath.lastIndexOf('/');
          const parentDir = lastSlash >= 0 ? cleanPath.substring(0, lastSlash + 1) : '';
          const newPath = parentDir + cleanName;
          statusText.textContent = `Renaming file to ${cleanName}...`;
          const renameRes = await renameWithOverwrite('rename_file', { path: item.path, newPath: newPath, repo: item._repo });
          await finishWrite('Rename', renameRes);
        };
      }
      if (document.getElementById('ctxCreateTask')) {
        document.getElementById('ctxCreateTask').onclick = () => {
          ModalManager.close(modal);
          window._prefilledTaskPath = item.path;
          const tasksTab = document.querySelector('.tab[data-target="viewTasks"]');
          if (tasksTab) tasksTab.click();
          if (typeof createNewTaskPrompt === 'function') {
             createNewTaskPrompt();
          } else {
             const btnCreate = document.getElementById('btnCreateTask');
             if (btnCreate) btnCreate.click();
          }
        };
      }
      if (document.getElementById('ctxDelete')) {
        document.getElementById('ctxDelete').onclick = async () => {
          ModalManager.close(modal);
          if (item.type === 'folder') {
            const folderFiles = currentTree.filter(f => f.path.startsWith(item.path) && f.type === 'blob');
            if (folderFiles.length === 0) {
              customAlert('Folder is already empty.');
              return;
            }
            if (!await customConfirm(`Delete folder "${item.name}" and all ${folderFiles.length} files inside? This cannot be undone.`)) return;
            statusText.textContent = `Deleting ${folderFiles.length} files...`;
            await runDeletion(planDeletion([], [item.path]), 'Delete folder');
            return;
          }
          if(await customConfirm('Delete ' + item.path + '?')) {
            statusText.textContent = `Deleting ${item.name}...`;
            const delRes = await adminAction('delete', { path: item.path, repo: item._repo }, { quiet: true });
            await finishWrite('Delete', delRes);
          }
        };
      }
    }

    // POST /api/admin. Never throws. Returns the parsed body on success, or {success:false, error, code, status}.
    // opts.quiet: no alert/toast (the caller reports the result). opts.timeoutMs overrides the size-based timeout.
    async function adminAction(action, payload = {}, opts = {}) {
      const body = JSON.stringify({ action, ...payload });
      const timeoutMs = opts.timeoutMs || Math.round(30000 + 10000 * (body.length / (1024 * 1024)));
      const quiet = !!opts.quiet;
      const isWrite = ADMIN_WRITE_ACTIONS.includes(action);
      const fail = (error, code, status) => ({ success: false, error, code, status });
      let result;
      if (!quiet) statusText.textContent = `Processing ${action}...`;
      if (isWrite) adminWriteInProgress++;
      const controller = new AbortController();
      const timeoutId = setTimeout(() => controller.abort(), timeoutMs);
      try {
        const res = await fetch('/api/admin', {
          method: 'POST',
          headers: { 'Content-Type': 'application/json', 'Authorization': `Bearer ${sessionToken}` },
          body,
          signal: controller.signal
        });
        clearTimeout(timeoutId);
        const text = await res.text();
        let data = null;
        try { data = JSON.parse(text); } catch (_) { data = null; }
        if (res.status === 413) {
          result = fail('File is too large for a single request', 'too_large', 413);
        } else if (!data || typeof data !== 'object') {
          const snippet = text.trim() ? text.slice(0, 200) : '(empty response)';
          result = fail(`HTTP ${res.status}: ${snippet}`, undefined, res.status);
        } else if (data.success) {
          result = { ...data, success: true, status: res.status };
        } else {
          result = fail(data.error || `HTTP ${res.status}`, data.code, res.status);
        }
      } catch (e) {
        clearTimeout(timeoutId);
        if (e.name === 'AbortError') {
          // The server may still finish a write after the client gives up; check whether the repo moved.
          let changed = false;
          if (isWrite) {
            const head = await adminAction('tree_head', { mount: window.currentMountMode }, { quiet: true, timeoutMs: 15000 });
            changed = !!(head.success && head.sha && lastTreeHead !== null && head.sha !== lastTreeHead);
          }
          result = changed
            ? { ...fail('Timed out, but the repository changed — check the list', 'timeout'), maybeSaved: true }
            : fail(`Timeout: ${action} took too long (${Math.round(timeoutMs / 1000)}s)`, 'timeout');
        } else {
          result = fail('Network error: ' + e.message, 'network');
        }
      } finally {
        if (isWrite) adminWriteInProgress--;
      }
      if (result.success) {
        if (!quiet) {
          statusText.textContent = `Success: ${action}`;
          showToast(`Action successful: ${action.replace('_', ' ')}`, 'success');
        }
      } else if (!quiet) {
        statusText.textContent = `Error: ${result.error}`;
        customAlert(`Error: ${result.error}`);
      }
      return result;
    }

    // Repo for a write: the mounted repo when one is selected, otherwise undefined (server uses primary).
    function writeTargetRepo() {
      const mode = window.currentMountMode;
      return mode && mode !== 'ALL' ? mode : undefined;
    }

    // Repo for a write into a folder: the mounted repo when one is selected; in ALL mode the folder's repo when
    // every existing item agrees (e.g. a fallback-only folder), otherwise undefined (server uses primary).
    function writeRepoForFolder(folderPath) {
      return writeTargetRepo() || folderRepo(folderPath);
    }

    // The repo a folder lives in, if all of its files agree; otherwise undefined.
    function folderRepo(folderPath) {
      const repos = new Set(currentTree.filter(f => f.type === 'blob' && f.path.startsWith(folderPath)).map(f => f._repo || ''));
      if (repos.size !== 1) return undefined;
      const [only] = repos;
      return only || undefined;
    }

    function readBlobAsBase64(blob) {
      return new Promise((resolve, reject) => {
        const reader = new FileReader();
        reader.onload = (e) => resolve(String(e.target.result).split(',')[1] || '');
        reader.onerror = () => reject(new Error('Could not read the file'));
        reader.readAsDataURL(blob);
      });
    }

    function reportWriteFailure(label, res) {
      const msg = `${label} failed: ${res.error || 'Unknown error'}`;
      statusText.textContent = msg;
      showToast(msg, 'error');
    }

    // Reload the list after a write, pinned to the commit the write made. A timed-out write that may have landed reloads too.
    async function reloadAfterWrite(res) {
      if (res && res.success && res.commitSha) return loadTree({ ref: res.commitSha, refRepo: res.repo });
      return loadTree();
    }

    // Reload after a successful write; otherwise report the failure (and reload if the write may have landed).
    async function finishWrite(label, res) {
      if (res && res.success) {
        await reloadAfterWrite(res);
        return true;
      }
      if (res && res.maybeSaved) await loadTree({ silent: true });
      reportWriteFailure(label, res || { error: 'Unknown error' });
      return false;
    }

    // rename_file / rename_folder: on 'exists' ask before resending with overwrite:true.
    async function renameWithOverwrite(action, payload) {
      let res = await adminAction(action, payload, { quiet: true });
      if (!res.success && res.code === 'exists') {
        if (!(await customConfirm(`"${payload.newPath}" already exists. Overwrite it?`))) return res;
        res = await adminAction(action, { ...payload, overwrite: true }, { quiet: true });
      }
      return res;
    }

    // Split a delete selection into per-repo delete_files requests. Folders are deleted server-side; files covered by a selected folder are skipped.
    function planDeletion(fileItems, folderPaths) {
      const groups = new Map();
      const groupFor = (repo) => {
        const key = repo || '';
        if (!groups.has(key)) groups.set(key, { repo: repo || undefined, files: [], folders: [] });
        return groups.get(key);
      };
      folderPaths.forEach(fp => {
        currentTree.filter(f => f.type === 'blob' && f.path.startsWith(fp)).forEach(f => {
          const g = groupFor(f._repo);
          if (!g.folders.includes(fp)) g.folders.push(fp);
        });
      });
      fileItems.forEach(f => {
        if (folderPaths.some(fp => f.path.startsWith(fp))) return;
        const g = groupFor(f._repo);
        if (!g.files.some(x => x.path === f.path)) g.files.push({ path: f.path });
      });
      return [...groups.values()].filter(g => g.files.length || g.folders.length);
    }

    // Run planDeletion groups, then reload. Reports one summary toast.
    async function runDeletion(groups, label) {
      const failures = [];
      let lastOk = null;
      let deleted = 0;
      for (const g of groups) {
        const payload = { files: g.files };
        if (g.folders.length) payload.folders = g.folders;
        if (g.repo) payload.repo = g.repo;
        const res = await adminAction('delete_files', payload, { quiet: true });
        if (res.success) { lastOk = res; deleted += res.deleted || 0; }
        else if (res.maybeSaved) { lastOk = res; failures.push(res.error); }
        else failures.push(res.error || 'Unknown error');
      }
      if (lastOk) await reloadAfterWrite(lastOk);
      else await loadTree({ silent: true });
      if (failures.length) reportWriteFailure(label, { error: failures.join('; ') });
      else showToast(`Deleted ${deleted} file(s)`, 'success');
      return failures.length === 0;
    }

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

    // ══════════════════════════════════════════════
    // KLIPY GIF EXPLORER & COVER MOUNTING (WITH ADS)
    // ══════════════════════════════════════════════
    const klipyModal = document.getElementById('klipyModal');
    const btnKlipyModal = document.getElementById('btnKlipyModal');
    const btnCloseKlipy = document.getElementById('btnCloseKlipyModal');
    const klipyInput = document.getElementById('klipySearchInput');
    const btnKlipySearch = document.getElementById('btnKlipySearchSubmit');
    const klipyGrid = document.getElementById('klipyGrid');
    const klipyLoading = document.getElementById('klipyLoading');
    const klipyItemCount = document.getElementById('klipyItemCount');
    const klipyStatusText = document.getElementById('klipyStatusText');
    const klipyChips = document.querySelectorAll('.klipy-chip');

    let currentKlipyQuery = '';

    async function fetchAndRenderKlipy(query = '') {
      currentKlipyQuery = query;
      if (!klipyGrid) return;
      klipyGrid.innerHTML = '';
      if (klipyLoading) klipyLoading.style.display = 'block';
      if (klipyStatusText) klipyStatusText.textContent = query ? `Searching Klipy for: "${query}"` : 'Memuat trending GIF Klipy...';

      try {
        const action = query ? 'search' : 'trending';
        const url = `/api/klipy?action=${action}${query ? '&q=' + encodeURIComponent(query) : ''}&limit=24`;
        const res = await fetch(url);
        const data = await res.json();

        if (klipyLoading) klipyLoading.style.display = 'none';

        if (!data.success || !data.items || data.items.length === 0) {
          klipyGrid.innerHTML = `<div style="grid-column: 1/-1; text-align:center; padding:40px; color:var(--text-muted);">Tidak ada hasil GIF ditemukan untuk "${query}". Coba kata kunci lain.</div>`;
          if (klipyItemCount) klipyItemCount.textContent = '0 items';
          return;
        }

        if (klipyItemCount) {
          const adsCount = data.ads_count || 0;
          klipyItemCount.textContent = `${data.items.length} items ${adsCount > 0 ? `(${adsCount} Ads)` : ''}`;
        }
        if (klipyStatusText) {
          klipyStatusText.textContent = `Menampilkan ${data.items.length} GIF dari Klipy Global Edge CDN`;
        }

        data.items.forEach(item => {
          const card = document.createElement('div');
          card.className = `klipy-card ${item.is_ad ? 'is-ad' : ''}`;

          const isAd = item.is_ad || item.type === 'ad';
          const title = item.title || (isAd ? 'Sponsored Ad' : 'Klipy GIF');
          const gifUrl = item.gif_url || item.thumb_url;

          card.innerHTML = `
            ${isAd ? '<div class="klipy-ad-badge">SPONSORED</div>' : ''}
            <img src="${item.thumb_url || gifUrl}" alt="${title}" loading="lazy" onerror="this.src='${gifUrl}'">
            <div class="klipy-card-body">
              <div class="klipy-card-title" title="${title}">${title}</div>
              <div class="klipy-card-actions">
                ${isAd ? `
                  <button type="button" class="klipy-card-btn ad-cta" onclick="window.open('${item.click_url || '#'}', '_blank')">Visit Sponsor &rarr;</button>
                ` : `
                  <button type="button" class="klipy-card-btn btn-copy-url" data-url="${gifUrl}" title="Copy direct GIF URL">Copy Link</button>
                  <button type="button" class="klipy-card-btn btn-use-cover" data-url="${gifUrl}" title="Use as module cover">Use Cover</button>
                `}
              </div>
            </div>
          `;
          klipyGrid.appendChild(card);
        });

        // Wire Copy & Use buttons
        klipyGrid.querySelectorAll('.btn-copy-url').forEach(btn => {
          btn.onclick = (e) => {
            e.stopPropagation();
            const u = btn.getAttribute('data-url');
            navigator.clipboard.writeText(u);
            showToast('URL GIF Klipy berhasil disalin ke clipboard!', 'success');
          };
        });

        klipyGrid.querySelectorAll('.btn-use-cover').forEach(btn => {
          btn.onclick = (e) => {
            e.stopPropagation();
            const u = btn.getAttribute('data-url');
            if (window.selectedFiles && window.selectedFiles.size === 1) {
              const selectedPath = Array.from(window.selectedFiles)[0];
              showToast(`Cover diset untuk ${selectedPath}! (URL: ${u})`, 'success');
            } else {
              navigator.clipboard.writeText(u);
              showToast('URL Cover disalin! Buka modul atau tempel di pengaturan cover.', 'success');
            }
          };
        });

      } catch(err) {
        if (klipyLoading) klipyLoading.style.display = 'none';
        klipyGrid.innerHTML = `<div style="grid-column: 1/-1; text-align:center; padding:30px; color:#ef4444;">Gagal memuat Klipy: ${err.message}</div>`;
      }
    }

    if (btnKlipyModal && klipyModal) {
      btnKlipyModal.onclick = () => {
        ModalManager.open(klipyModal);
        if (!klipyGrid.children.length) {
          fetchAndRenderKlipy('');
        }
      };
    }
    if (btnCloseKlipy && klipyModal) {
      btnCloseKlipy.onclick = () => ModalManager.close(klipyModal);
    }

    if (btnKlipySearch && klipyInput) {
      btnKlipySearch.onclick = () => {
        fetchAndRenderKlipy(klipyInput.value.trim());
      };
      klipyInput.onkeydown = (e) => {
        if (e.key === 'Enter') {
          e.preventDefault();
          fetchAndRenderKlipy(klipyInput.value.trim());
        }
      };
    }

    klipyChips.forEach(chip => {
      chip.onclick = () => {
        klipyChips.forEach(c => c.classList.remove('active'));
        chip.classList.add('active');
        const q = chip.getAttribute('data-q') || '';
        if (klipyInput) klipyInput.value = q;
        fetchAndRenderKlipy(q);
      };
    });
    
    document.getElementById('btnToggleView').onclick = () => {
      isGridMode = !isGridMode;
      if (isGridMode) {
        fileBrowser.classList.add('grid-mode');
        document.getElementById('iconList').innerHTML = '<rect x="3" y="3" width="7" height="7"></rect><rect x="14" y="3" width="7" height="7"></rect><rect x="14" y="14" width="7" height="7"></rect><rect x="3" y="14" width="7" height="7"></rect>';
      } else {
        fileBrowser.classList.remove('grid-mode');
        document.getElementById('iconList').innerHTML = '<line x1="8" y1="6" x2="21" y2="6"></line><line x1="8" y1="12" x2="21" y2="12"></line><line x1="8" y1="18" x2="21" y2="18"></line><line x1="3" y1="6" x2="3.01" y2="6"></line><line x1="3" y1="12" x2="3.01" y2="12"></line><line x1="3" y1="18" x2="3.01" y2="18"></line>';
      }
    };

    document.getElementById('btnBulkDelete').onclick = async () => {
      if (selectedFiles.size === 0) return;
      if (!(await customConfirm(`Delete ${selectedFiles.size} selected items? This cannot be undone.`))) return;
      
      // Folder selections end in '/' and are not tree entries; they are deleted with their contents.
      const fileItems = [];
      const folderPaths = [];
      selectedFiles.forEach(path => {
        if (path.endsWith('/')) {
          folderPaths.push(path);
          return;
        }
        const item = currentTree.find(i => i.path === path && i.type === 'blob');
        if (item) fileItems.push(item);
      });
      const groups = planDeletion(fileItems, folderPaths);

      const btn = document.getElementById('btnBulkDelete');
      const originalText = btn.innerHTML;
      btn.textContent = 'Deleting...';
      try {
        const ok = await runDeletion(groups, 'Bulk delete');
        if (ok) {
          selectedFiles.clear();
          updateBulkDeleteUI();
        }
      } finally {
        btn.innerHTML = originalText;
      }
    };

    const btnSelectAll = document.getElementById('btnSelectAll');
    if (btnSelectAll) {
      btnSelectAll.onclick = () => {
        const visibleItems = Array.from(document.querySelectorAll('.file-item:not(.file-item-parent):not(.hidden)'));
        if (visibleItems.length === 0) return;

        const allSelected = visibleItems.every(el => {
          const cb = el.querySelector('.file-checkbox');
          return cb && cb.checked;
        });

        visibleItems.forEach(el => {
          const path = el.getAttribute('data-path');
          const cb = el.querySelector('.file-checkbox');
          if (allSelected) {
            if (path) selectedFiles.delete(path);
            if (cb) cb.checked = false;
            el.classList.remove('selected');
          } else {
            if (path) selectedFiles.add(path);
            if (cb) cb.checked = true;
            el.classList.add('selected');
          }
        });

        updateBulkDeleteUI();
      };
    };

    const viewFilesEl = document.getElementById('viewFiles');
    const dragOverlay = document.getElementById('dragOverlay');
    
    viewFilesEl.addEventListener('dragover', (e) => {
      e.preventDefault();
      dragOverlay.classList.add('drag-active');
    });
    viewFilesEl.addEventListener('dragleave', (e) => {
      e.preventDefault();
      if (e.relatedTarget && !viewFilesEl.contains(e.relatedTarget)) {
        dragOverlay.classList.remove('drag-active');
      }
    });
    viewFilesEl.addEventListener('drop', (e) => {
      e.preventDefault();
      dragOverlay.classList.remove('drag-active');
      if (e.dataTransfer.files && e.dataTransfer.files.length > 0) {
        uploadFilesSequential(Array.from(e.dataTransfer.files));
      }
    });

    document.getElementById('lightboxClose').onclick = () => {
      const lb = document.getElementById('lightboxModal');
      if (window.ModalManager) ModalManager.close(lb);
      else {
        lb.classList.add('hidden');
        document.getElementById('lightboxImage').classList.add('hidden');
        document.getElementById('lightboxText').classList.add('hidden');
        const frame = document.getElementById('lightboxFrame');
        if (frame) {
          frame.classList.add('hidden');
          frame.srcdoc = '';
          frame.src = 'about:blank';
        }
      }
    };

    const lbWrapper = document.getElementById('lightboxContentWrapper');
    if (lbWrapper) {
      lbWrapper.addEventListener('click', (e) => {
        if (e.target === lbWrapper) {
          const lb = document.getElementById('lightboxModal');
          if (window.ModalManager) ModalManager.close(lb);
          else document.getElementById('lightboxClose').click();
        }
      });
    }

    function updateBulkDeleteUI() {
      const btnBulk = document.getElementById('btnBulkDelete');
      const btnAll = document.getElementById('btnSelectAll');
      const selectAllText = document.getElementById('selectAllText');
      const bulkCount = document.getElementById('bulkCount');

      const visibleItems = Array.from(document.querySelectorAll('.file-item:not(.file-item-parent):not(.hidden)'));

      if (btnAll) {
        if (visibleItems.length > 0) {
          btnAll.style.display = 'inline-flex';
          const allSelected = visibleItems.every(el => {
            const cb = el.querySelector('.file-checkbox');
            return cb && cb.checked;
          });
          if (selectAllText) {
            selectAllText.textContent = allSelected ? 'Deselect All' : 'Select All';
          }
        } else {
          btnAll.style.display = 'none';
        }
      }

      if (btnBulk) {
        if (selectedFiles.size > 0) {
          btnBulk.classList.remove('hidden');
          btnBulk.style.display = 'inline-flex';
          if (bulkCount) bulkCount.textContent = selectedFiles.size;
        } else {
          btnBulk.classList.add('hidden');
          btnBulk.style.display = 'none';
        }
      }
    }

    window.showPreview = showPreview;
    async function showPreview(item, isImg) {
      if (!isImg && (item.name.endsWith('.css') || item.name.endsWith('.js'))) {
        openEditor(item);
        return;
      }
      
      const modal = document.getElementById('lightboxModal');
      const img = document.getElementById('lightboxImage');
      const txt = document.getElementById('lightboxText');
      const frame = document.getElementById('lightboxFrame');
      
      img.classList.add('hidden');
      txt.classList.add('hidden');
      if (frame) frame.classList.add('hidden');
      ModalManager.open(modal);

      const rawUrl = `${GITHUB_RAW_BASE}/${encodeURI(item.path)}`;

      // Update Header
      document.getElementById('lightboxFilename').textContent = item.name;
      
      document.getElementById('lightboxBtnNewTab').onclick = async () => {
        if (item.name.endsWith('.html')) {
          try {
            const text = await fetchFileSecureText(item.path, item._repo);
            // Wrap in a sandboxed iframe: a bare blob: URL would run with the admin origin.
            const esc = sandboxPreviewHtml(text).replace(/&/g, '&amp;').replace(/"/g, '&quot;');
            const wrapper = '<!DOCTYPE html><html><head><meta charset="utf-8"><style>html,body{margin:0;height:100%}iframe{border:0;width:100%;height:100%;display:block}</style></head>' +
              '<body><iframe sandbox="allow-scripts allow-forms allow-modals allow-popups allow-popups-to-escape-sandbox" srcdoc="' + esc + '"></iframe></body></html>';
            const blobUrl = window.URL.createObjectURL(new Blob([wrapper], { type: 'text/html;charset=utf-8' }));
            window.open(blobUrl, '_blank', 'noopener');
            setTimeout(() => window.URL.revokeObjectURL(blobUrl), 60000);
          } catch(e) {
            window.open(rawUrl, '_blank');
          }
        } else {
          window.open(rawUrl, '_blank');
        }
      };
      document.getElementById('lightboxBtnDownload').onclick = async () => {
        try {
          const blob = await fetchFileSecureBlob(item.path, 'application/octet-stream', item._repo);
          const url = window.URL.createObjectURL(blob);
          const a = document.createElement('a'); a.href = url; a.download = item.name;
          document.body.appendChild(a); a.click(); document.body.removeChild(a);
          window.URL.revokeObjectURL(url);
        } catch(e) {
          console.error(e);
          showToast('Download via API failed. Opening fallback...', 'error');
          window.open(rawUrl, '_blank');
        }
      };

      if (isImg) {
        img.src = rawUrl;
        img.classList.remove('hidden');
      } else if (item.name.endsWith('.html')) {
        if (frame) {
          frame.classList.remove('hidden');
          frame.srcdoc = '<!DOCTYPE html><html><body style="display:flex;align-items:center;justify-content:center;height:100vh;margin:0;font-family:sans-serif;color:#888;background:#161b2e;">Loading module preview...</body></html>';
          try {
            let text = await fetchFileSecureText(item.path, item._repo);
            const cleanPath = item.path.replace(/^\/+/, '');
            const lastSlash = cleanPath.lastIndexOf('/');
            const encodedDir = lastSlash >= 0 ? cleanPath.substring(0, lastSlash + 1).split('/').map(s => encodeURIComponent(s)).join('/') : '';
            const usedRepo = item._repo || 'MR-CAPSULES-CONTENT';
            const baseHref = `https://cdn.jsdelivr.net/gh/alchemist4real/${usedRepo}@main/${encodedDir}`;
            if (baseHref && !text.includes('<base ') && !text.includes('<base>')) {
              if (/<head[^>]*>/i.test(text)) {
                text = text.replace(/(<head[^>]*>)/i, `$1\n  <base href="${baseHref}">`);
              } else {
                text = `<base href="${baseHref}">\n` + text;
              }
            }
            frame.srcdoc = sandboxPreviewHtml(text);
          } catch(e) {
            frame.srcdoc = `<!DOCTYPE html><html><body style="padding:24px;color:#f85149;font-family:sans-serif;background:#161b2e;"><h3>Failed to load preview</h3><p>${sanitize(e.message)}</p></body></html>`;
          }
        } else {
          openEditor(item);
        }
      } else {
        txt.textContent = "Loading preview...";
        txt.classList.remove('hidden');
        try {
          const text = await fetchFileSecureText(item.path, item._repo);
          txt.textContent = text;
        } catch(e) {
          const contentRepo = window.CONTENT_REPO_URL || 'https://github.com/alchemist4real/MR-CAPSULES-CONTENT';
          txt.textContent = "Failed to load content preview. You can open it in GitHub directly: " + `${contentRepo}/blob/main/${item.path}`;
        }
      }
    }
    
    let editorLiveUpdateTimeout = null;
    let isFullscreen = false;

    window.openEditor = openEditor;
    async function openEditor(item) {
      window.currentEditorItem = item;
      const rawUrl = `${GITHUB_RAW_BASE}/${encodeURI(item.path)}`;
      const emodal = document.getElementById('editorModal');
      const emodalContainer = document.getElementById('editorModalContainer');
      document.getElementById('editorTitle').textContent = `Editing: ${item.name}`;
      ModalManager.open(emodal);
      
      const iframe = document.getElementById('editorPreview');
      
      try {
        await ensureCodeMirror();
      } catch (err) {
        showToast('Editor failed to load: ' + err.message, 'error');
        ModalManager.close(emodal);
        return;
      }

      if (!window.cmEditor) {
        window.cmEditor = CodeMirror.fromTextArea(document.getElementById('codeEditor'), {
          lineNumbers: true, 
          mode: "htmlmixed", 
          theme: "darcula",
          autoCloseBrackets: true,
          autoCloseTags: true,
          lineWrapping: true,
          extraKeys: {"Ctrl-F": "findPersistent"}
        });

        // Setup live preview debounce
        window.cmEditor.on("change", () => {
          clearTimeout(editorLiveUpdateTimeout);
          editorLiveUpdateTimeout = setTimeout(() => {
             if (window.currentEditorItem && window.currentEditorItem.name.endsWith('.html')) {
                iframe.srcdoc = sandboxPreviewHtml(window.cmEditor.getValue());
             }
          }, 800);
        });

        // Setup resizer
        const resizer = document.getElementById('editorResizer');
        const editorPane = document.getElementById('editorPane');
        const previewPane = document.getElementById('previewPane');
        const splitContainer = document.getElementById('editorSplitContainer');
        let isResizing = false;

        resizer.addEventListener('mousedown', (e) => {
          isResizing = true;
          resizer.classList.add('dragging');
          iframe.style.pointerEvents = 'none'; // Prevent iframe from swallowing mouse events
        });

        document.addEventListener('mousemove', (e) => {
          if (!isResizing) return;
          const containerRect = splitContainer.getBoundingClientRect();
          let newWidth = ((e.clientX - containerRect.left) / containerRect.width) * 100;
          if (newWidth < 10) newWidth = 10;
          if (newWidth > 90) newWidth = 90;
          editorPane.style.width = `${newWidth}%`;
          previewPane.style.width = `${100 - newWidth}%`;
        });

        document.addEventListener('mouseup', () => {
          if (isResizing) {
            isResizing = false;
            resizer.classList.remove('dragging');
            // Re-enable pointer events if it's not being dragged
            iframe.style.pointerEvents = 'auto';
            window.cmEditor.refresh();
          }
        });
      }
      
      // Save stays disabled until the file has loaded; the loaded sha and repo are what the save is checked against.
      const saveBtn = document.getElementById('editorSave');
      const editorDoc = { loaded: false, sha: null, repo: undefined };
      const loadEditorFile = async () => {
        editorDoc.loaded = false;
        saveBtn.disabled = true;
        const res = await adminAction('download', { path: item.path, repo: item._repo }, { quiet: true });
        let text = null;
        let loadError = res.success ? null : res.error;
        if (res.success) {
          try { text = decodeDownloadText(res); } catch (e) { loadError = e.message; }
        }
        if (text === null) {
          window.cmEditor.setValue("Error loading file: " + (loadError || 'Unknown error'));
          statusText.textContent = 'Failed to load file: ' + (loadError || 'Unknown error');
          return false;
        }
        editorDoc.sha = res.sha || null;
        editorDoc.repo = res.repo || item._repo || undefined;
        window.cmEditor.setValue(text);
        if (item.name.endsWith('.html')) {
           iframe.srcdoc = sandboxPreviewHtml(text);
        } else {
           iframe.srcdoc = `<html><body style="font-family:'Courier New', Courier, monospace; padding:20px;">Preview not available for this file type.</body></html>`;
        }
        editorDoc.loaded = true;
        saveBtn.disabled = false;
        return true;
      };
      await loadEditorFile();
      setTimeout(() => window.cmEditor.refresh(), 100);
      
      document.getElementById('editorFullscreen').onclick = () => {
         isFullscreen = !isFullscreen;
         if(isFullscreen) {
            emodalContainer.classList.add('fullscreen');
         } else {
            emodalContainer.classList.remove('fullscreen');
         }
         setTimeout(() => window.cmEditor.refresh(), 100);
      };

      document.getElementById('editorClose').onclick = () => ModalManager.close(emodal);
      document.getElementById('editorCancel').onclick = () => ModalManager.close(emodal);
      saveBtn.onclick = async () => {
        if (!editorDoc.loaded) return;
        const payload = {
          path: item.path,
          contentBase64: utf8ToBase64(window.cmEditor.getValue()),
          repo: editorDoc.repo,
          sha: editorDoc.sha,
          overwrite: false
        };
        const restoreSave = () => { saveBtn.disabled = false; saveBtn.textContent = 'Save Changes'; };
        saveBtn.disabled = true;
        saveBtn.textContent = 'Saving...';
        let res = await adminAction('upload', payload, { quiet: true });
        if (!res.success && (res.code === 'conflict' || res.code === 'exists')) {
          const overwrite = await customConfirm('This file changed on GitHub since you opened it. Overwrite with your version? (Cancel to reload and discard your edits)');
          if (!overwrite) {
            restoreSave();
            await loadEditorFile();
            return;
          }
          res = await adminAction('upload', { ...payload, overwrite: true }, { quiet: true });
        }
        if (res.success) {
          restoreSave();
          ModalManager.close(emodal);
          await reloadAfterWrite(res);
          return;
        }
        // Keep the modal open so the edits are not lost.
        restoreSave();
        if (res.maybeSaved) await loadTree({ silent: true });
        showToast('Save failed: ' + (res.error || 'Unknown error'), 'error');
      };
    }
    
    // Files over 2 MB go in 2 MB slices: upload_init, upload_chunk per slice, then upload_commit.
    async function uploadFileChunked(file, path, repo, label) {
      const totalChunks = Math.ceil(file.size / ADMIN_CHUNK_BYTES);
      const init = await adminAction('upload_init', { path, totalChunks, totalBytes: file.size, repo }, { quiet: true });
      if (!init.success) return init;
      const chunkShas = [];
      for (let index = 1; index <= totalChunks; index++) {
        statusText.textContent = `Uploading ${label}: chunk ${index}/${totalChunks}`;
        const start = (index - 1) * ADMIN_CHUNK_BYTES;
        const chunkBase64 = await readBlobAsBase64(file.slice(start, Math.min(start + ADMIN_CHUNK_BYTES, file.size)));
        if (chunkBase64.length > (init.maxChunkBase64 || 3000000)) return { success: false, error: 'Chunk is larger than the server allows', code: 'too_large' };
        const part = await adminAction('upload_chunk', { uploadId: init.uploadId, index, chunkBase64, repo }, { quiet: true });
        if (!part.success) return part;
        chunkShas.push(part.blobSha);
      }
      statusText.textContent = `Uploading ${label}: committing...`;
      return adminAction('upload_commit', { uploadId: init.uploadId, path, chunkShas, repo }, { quiet: true });
    }

    async function uploadFilesSequential(files) {
      const basePath = currentPath ? (currentPath.endsWith('/') ? currentPath : currentPath + '/') : 'content/';
      const repo = writeRepoForFolder(basePath);
      const total = files.length;
      const failures = [];
      let okCount = 0;
      let lastOk = null;
      let maybeSaved = false;

      for (let i = 0; i < total; i++) {
        const file = files[i];
        const path = basePath + file.name;
        statusText.textContent = `Uploading ${file.name} (${i + 1}/${total})...`;
        let res;
        try {
          if (file.size <= ADMIN_CHUNK_BYTES) {
            const contentBase64 = await readBlobAsBase64(file);
            res = await adminAction('upload', { path, contentBase64, repo }, { quiet: true });
          } else {
            res = await uploadFileChunked(file, path, repo, file.name);
          }
        } catch (e) {
          res = { success: false, error: e.message };
        }
        if (res.success) {
          okCount++;
          lastOk = res;
        } else {
          failures.push(`${file.name} (${res.error || 'failed'})`);
          if (res.maybeSaved) maybeSaved = true;
        }
      }

      statusText.textContent = `Upload finished. Synchronizing repository...`;
      // Pin to the last commit; if a timed-out upload may have landed, list the current head instead.
      await (maybeSaved ? loadTree() : reloadAfterWrite(lastOk));
      if (failures.length === 0) {
        showToast(`${okCount}/${total} uploaded`, 'success');
      } else {
        showToast(`${okCount}/${total} uploaded; failed: ${failures.join(', ')}`, 'error');
      }
    }

    const btnUpload = document.getElementById('btnUpload');
    if (btnUpload) btnUpload.onclick = () => fileInput.click();
    fileInput.onchange = (e) => {
      if (e.target.files.length > 0) {
        uploadFilesSequential(Array.from(e.target.files));
      }
    };

    const btnNewFile = document.getElementById('btnNewFile');
    if (btnNewFile) {
      btnNewFile.onclick = async () => {
        const name = await customPrompt("Enter new file name (e.g. Topic_Name.html):");
        if (name && name.trim()) {
          let fileName = name.trim().replace(/^\/+/, '');
          if (!fileName.includes('.')) {
            fileName += '.html';
          }
          const basePath = currentPath ? (currentPath.endsWith('/') ? currentPath : currentPath + '/') : 'content/';
          const path = basePath + fileName;
          const defaultContent = `<!DOCTYPE html>\n<html lang="en">\n<head>\n  <meta charset="UTF-8">\n  <meta name="viewport" content="width=device-width, initial-scale=1.0">\n  <title>${fileName.replace(/\.[^/.]+$/, '')}</title>\n</head>\n<body>\n  <h1>${fileName.replace(/\.[^/.]+$/, '')}</h1>\n  <p>New module content</p>\n</body>\n</html>\n`;
          const base64 = utf8ToBase64(defaultContent);
          statusText.textContent = `Creating ${fileName}...`;
          // overwrite:false so an existing file is never replaced silently.
          const createRes = await adminAction('create_file', { path, contentBase64: base64, repo: writeRepoForFolder(basePath), overwrite: false }, { quiet: true });
          if (!(await finishWrite('Create file', createRes))) return;
          statusText.textContent = `Created ${fileName}`;

          const createdItem = currentTree.find(i => i.path === path && i.type === 'blob') || { name: fileName, path, sha: null };
          openEditor(createdItem);
        }
      };
    }

    const btnNewFolder = document.getElementById('btnNewFolder');
    if (btnNewFolder) {
      btnNewFolder.onclick = async () => {
        const name = await customPrompt("Enter new folder name:");
        if (name && name.trim()) {
          const folderName = name.trim().replace(/^\/+|\/+$/g, '');
          const basePath = currentPath ? (currentPath.endsWith('/') ? currentPath : currentPath + '/') : 'content/';
          // The server appends /.gitkeep once.
          const path = basePath + folderName;
          statusText.textContent = `Creating folder ${folderName}...`;
          const folderRes = await adminAction('create_folder', { path, repo: writeRepoForFolder(basePath) }, { quiet: true });
          if (await finishWrite('Create folder', folderRes)) statusText.textContent = `Folder ${folderName} created`;
        }
      };
    };

    // Tabs Logic
    function activateTab(targetId) {
      if (!targetId) return;
      const targetTab = document.querySelector(`.tab[data-target="${targetId}"]`);
      if (targetTab) {
        document.querySelectorAll('.tab').forEach(tx => tx.classList.remove('active'));
        document.querySelectorAll('.view-section, .view-section-row').forEach(vx => vx.classList.remove('active'));
        targetTab.classList.add('active');
        const targetEl = document.getElementById(targetId);
        if (targetEl) {
          targetEl.classList.add('active');
          if (targetId === 'viewApiKeys' && typeof window.loadApiKeys === 'function') {
            window.loadApiKeys();
          } else if (targetId === 'viewDashboard') {
            if (typeof window.fetchHybridLogs === 'function') window.fetchHybridLogs();
            if (typeof window.loadContributions === 'function') window.loadContributions();
          } else if (targetId === 'viewFiles') {
            if (typeof window.loadTree === 'function' && (!window.currentTree || window.currentTree.length === 0)) window.loadTree();
          } else if (targetId === 'viewUsers') {
            if (typeof window.loadDivisions === 'function' && !window.divisionData) window.loadDivisions();
            if (typeof window.loadUsers === 'function') window.loadUsers();
          } else if (targetId === 'viewTasks') {
            if (typeof window.loadTasks === 'function') window.loadTasks();
          } else if (targetId === 'viewDocs') {
            const iframe = document.getElementById('docsEmbedIframe');
            if (iframe && (!iframe.getAttribute('src') || iframe.getAttribute('src') === 'about:blank')) {
              iframe.setAttribute('src', '/docs?embed=admin');
            }
          }
        }
      }
    }
    window.activateTabById = activateTab;

    document.querySelectorAll('.tab').forEach(t => {
      t.onclick = (e) => {
        const targetTab = e.currentTarget;
        const targetId = targetTab.getAttribute('data-target');
        if (!targetId) return; // Allow default link behavior for tabs without data-target (e.g. docs link)
        activateTab(targetId);
      };
    });

    // Deep link support via hash or URL param (?tab=docs / #docs)
    try {
      const urlParams = new URLSearchParams(window.location.search);
      const requestedTab = urlParams.get('tab') || urlParams.get('view') || (window.location.hash ? window.location.hash.replace('#', '') : '');
      if (requestedTab) {
        const tabMap = {
          'docs': 'viewDocs',
          'viewdocs': 'viewDocs',
          'dashboard': 'viewDashboard',
          'viewdashboard': 'viewDashboard',
          'files': 'viewFiles',
          'viewfiles': 'viewFiles',
          'users': 'viewUsers',
          'team': 'viewUsers',
          'viewusers': 'viewUsers',
          'tasks': 'viewTasks',
          'viewtasks': 'viewTasks',
          'apikeys': 'viewApiKeys',
          'keys': 'viewApiKeys',
          'viewapikeys': 'viewApiKeys'
        };
        const mappedView = tabMap[requestedTab.toLowerCase()];
        if (mappedView) {
          setTimeout(() => activateTab(mappedView), 50);
        }
      }
    } catch(err) {
      console.warn('Tab deep-link check error:', err);
    }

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
        userBrowser.innerHTML = '<div style="padding:48px; color:var(--text-muted); text-align:center; font-size:18px;">Loading users... <div style="display:inline-block; width:20px; height:20px; border:3px solid var(--border-light); border-radius:50%; border-top-color:var(--text-main); animation:spin 1s ease-in-out infinite; margin-left:10px; vertical-align:middle;"></div></div>';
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

          if (window.applyUserFilters) {
            window.applyUserFilters();
          }
        } else {
          userBrowser.innerHTML = `<div style="padding:48px; color:var(--danger); text-align:center;">Failed to load users: ${data.error}</div>`;
        }
      } catch (e) {
        clearTimeout(userTimeoutId);
        userBrowser.innerHTML = `<div style="padding:48px; color:var(--danger); text-align:center;">Failed to load users: ${e.name === 'AbortError' ? 'Request timed out (30s)' : e.message}</div>`;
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
        if (labelEl) labelEl.textContent = 'Grid View';
        if (iconEl) {
          iconEl.innerHTML = '<rect x="3" y="3" width="7" height="7"></rect><rect x="14" y="3" width="7" height="7"></rect><rect x="14" y="14" width="7" height="7"></rect><rect x="3" y="14" width="7" height="7"></rect>';
        }
      } else {
        gridEl.classList.remove('hidden');
        tableEl.classList.add('hidden');
        if (labelEl) labelEl.textContent = 'Table View';
        if (iconEl) {
          iconEl.innerHTML = '<line x1="8" y1="6" x2="21" y2="6"></line><line x1="8" y1="12" x2="21" y2="12"></line><line x1="8" y1="18" x2="21" y2="18"></line><line x1="3" y1="6" x2="3.01" y2="6"></line><line x1="3" y1="12" x2="3.01" y2="12"></line><line x1="3" y1="18" x2="3.01" y2="18"></line>';
        }
      }
    }

    function bindUserActionEvents(cardOrRow, u, email, isBanned) {
      const btnMake = cardOrRow.querySelector('.btn-make-admin');
      if (btnMake) {
        btnMake.onclick = async () => {
          if (await customConfirm(`Make ${email} an Admin?`)) {
            await withButtonLoading(btnMake, async () => {
              await adminAction('add_admin', { targetUserId: u.id, identifier: email });
              loadUsers();
            }, 'Updating...');
          }
        };
      }

      const btnRevoke = cardOrRow.querySelector('.btn-revoke');
      if (btnRevoke) {
        btnRevoke.onclick = async () => {
          if (await customConfirm(`Remove admin privileges for ${email}?`)) {
            await withButtonLoading(btnRevoke, async () => {
              await adminAction('remove_admin', { identifier: email });
              loadUsers();
            }, 'Updating...');
          }
        };
      }

      const btnBan = cardOrRow.querySelector('.btn-ban');
      if (btnBan) {
        btnBan.onclick = async () => {
          const actionText = isBanned ? 'unban' : 'ban';
          if (await customConfirm(`Are you sure you want to ${actionText} ${email}?`)) {
            await withButtonLoading(btnBan, async () => {
              await adminAction('ban_user', { userId: u.id, banned: !isBanned });
              loadUsers();
            }, 'Updating...');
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
          const newPassword = await customPrompt(`Enter new password for ${email}:`, 'MrCapsules2026!');
          if (newPassword && newPassword.trim() !== '') {
            if (newPassword.trim().length < 6) {
              customAlert('Password must be at least 6 characters long.');
              return;
            }
            await withButtonLoading(btnReset, async () => {
              const res = await adminAction('reset_user_password', { userId: u.id, newPassword: newPassword.trim() });
              if (res && res.success) {
                showToast('Password for ' + email + ' reset successfully!', 'success');
              }
            }, 'Resetting...');
          }
        };
      }

      const btnDel = cardOrRow.querySelector('.btn-del-user');
      if (btnDel) {
        btnDel.onclick = async () => {
          if (await customConfirm(`WARNING: This will permanently delete the user ${email} from the database. This action cannot be undone. Proceed?`)) {
            await withButtonLoading(btnDel, async () => {
              await adminAction('delete_user', { userId: u.id });
              loadUsers();
            }, 'Deleting...');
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

          if (!await customConfirm(`Are you sure you want to ${currentlyBanned ? 'unban' : 'block'} this device?`)) return;

          await withButtonLoading(btn, async () => {
            try {
              const cfgData = await adminAction('get_config');
              if (!cfgData || !cfgData.success) throw new Error(cfgData?.error || "Failed to get config from backend");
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
              customAlert('Error updating config: ' + err.message);
            }
          }, 'Updating...');
        };
      });

      const deleteDevBtns = cardOrRow.querySelectorAll('.btn-delete-dev');
      deleteDevBtns.forEach(btn => {
        btn.onclick = async (e) => {
          const devId = e.target.getAttribute('data-dev');
          const targetUserId = e.target.getAttribute('data-userid');
          const targetEmail = e.target.getAttribute('data-email');
          if (!devId || !targetUserId) return;

          if (!await customConfirm(`Delete device "${devId.substr(0,14)}..." from user ${targetEmail}?`)) return;

          await withButtonLoading(btn, async () => {
            try {
              const res = await adminAction('remove_user_device', { userId: targetUserId, deviceId: devId });
              if (res && res.success) {
                showToast(`Device deleted successfully from ${targetEmail}`, 'success');
                loadUsers();
              } else {
                throw new Error(res ? res.error : 'Failed to delete device');
              }
            } catch (err) {
              customAlert('Error deleting device: ' + err.message);
            }
          }, 'Deleting...');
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
        if (u.role === 'admin') adminCount++;
        if (appMeta.banned === true || meta.banned === true) bannedCount++;
        if (isUserGuest(u)) guestCount++;
      });

      const statsText = `Total: ${users.length} • Admins: ${adminCount} • Guests: ${guestCount} • Banned: ${bannedCount}`;
      if (summaryEl) summaryEl.textContent = statsText;
      if (itemCountEl) itemCountEl.textContent = `${users.length} users`;

      if (users.length === 0) {
        const emptyHtml = '<div style="grid-column: 1 / -1; padding: 48px 24px; color: var(--text-muted); text-align: center; font-family: var(--font-primary); font-size: 15px;">NO MEMBERS FOUND IN THIS VIEW</div>';
        if (userBrowser) userBrowser.innerHTML = emptyHtml;
        if (userTableBody) userTableBody.innerHTML = `<tr><td colspan="7" style="padding: 36px; text-align: center; color: var(--text-muted); font-family: var(--font-primary);">NO MEMBERS FOUND</td></tr>`;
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
        const isAdmin = u.role === 'admin';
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
        if (isAdmin) badgesHtml += '<span class="badge badge-admin">ADMIN</span>';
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
            const safariBadge = dev.is_safari ? '<span style="font-size:9.5px; background:rgba(59,130,246,0.15); color:#60a5fa; border:1px solid rgba(59,130,246,0.3); padding:1px 4px; border-radius:3px; margin-left:5px; font-weight:600;" title="Safari ITP Persistent Cookie">🍎 SAFARI</span>' : '';
            const locationStr = (dev.city || dev.country) ? ` · 📍 ${dev.city ? sanitize(dev.city) + ', ' : ''}${sanitize(dev.country || '')}` : '';
            const ipHashStr = dev.ip_hash ? ` · <span style="font-family:var(--font-mono, monospace); font-size:10px; opacity:0.75;" title="Salted IP Hash (UU PDP Compliant)">#${sanitize(dev.ip_hash.substring(0, 8))}</span>` : '';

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
                  <button class="btn-dev-action danger btn-delete-dev" data-dev="${sanitize(dev.id)}" data-userid="${sanitize(u.id)}" data-email="${sanitize(email)}" title="Remove Device">
                    Delete
                  </button>
                </div>
              </div>
            `;
          });
        }

        let actionsHtml = '';
        if (window.isSuperAdmin) {
          if (window.currentDivisionId && window.currentDivisionId !== 'all') {
            actionsHtml += `<button class="btn-card danger btn-remove-div" data-email="${sanitize(email)}">Remove Div</button>`;
          }
          if (isAdmin) {
            actionsHtml += `<button class="btn-card btn-revoke" data-target="${sanitize(email)}">Revoke Admin</button>`;
          } else {
            actionsHtml += `<button class="btn-card primary btn-make-admin" data-target="${sanitize(email)}">Make Admin</button>`;
          }
          actionsHtml += `<button class="btn-card ${isBanned ? 'primary' : 'danger'} btn-ban" data-id="${sanitize(u.id)}" data-banned="${isBanned}">${isBanned ? 'Unban' : 'Ban'}</button>`;
          actionsHtml += `<button class="btn-card primary btn-reset-pwd" data-id="${sanitize(u.id)}">Reset Pwd</button>`;
          actionsHtml += `<button class="btn-card btn-user-timeline" style="border:1px solid var(--c3); color:var(--c3);" data-id="${sanitize(u.id)}" data-email="${sanitize(email)}" data-username="${sanitize(username)}">Timeline</button>`;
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

          const joinedDate = u.created_at ? new Date(u.created_at).toLocaleDateString() : '-';

          card.innerHTML = `
            <div class="user-card-header">
              <div class="user-avatar-badge">${sanitize(initials)}</div>
              <div class="user-card-main-info">
                <div class="user-card-top-line">
                  <div class="user-username">${sanitize(username)}</div>
                </div>
                <div class="user-email-text" title="${sanitize(email)}">${sanitize(email || 'No email registered')}</div>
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
                  <span class="device-count-badge">Devices Registered (${devices.length})</span>
                  <span>Toggle List &darr;</span>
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

          const joinedDate = u.created_at ? new Date(u.created_at).toLocaleDateString() : '-';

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
          showToast('Dashboard analytics refreshed', 'success');
        }, 'Refreshing...');
      };
    }

    const btnGuestCleanup = document.getElementById('btnGuestCleanup');
    if (btnGuestCleanup) {
      btnGuestCleanup.onclick = async () => {
        const resultEl = document.getElementById('guestCleanupResult');
        const hoursInput = document.getElementById('guestCleanupHours');
        let maxAgeHours = parseInt(hoursInput && hoursInput.value, 10);
        if (!Number.isFinite(maxAgeHours) || maxAgeHours < 1) maxAgeHours = 24;
        resultEl.textContent = `Processing... (guests older than ${maxAgeHours}h)`;
        resultEl.style.color = 'var(--text-muted)';
        await withButtonLoading(btnGuestCleanup, async () => {
          try {
            const data = await adminAction('cleanup_guests', { max_age_hours: maxAgeHours });
            if (data && data.success !== false) {
              resultEl.style.color = 'var(--text-main)';
              resultEl.textContent = `[SUCCESS] Deleted ${data.deleted || 0}/${data.total_guests_found || 0} guests (> ${data.max_age_hours || maxAgeHours}h old)` +
                ((data.failed || 0) > 0 ? ` — ${data.failed} failed` : '');
              showToast(`Cleaned ${data.deleted || 0} stale guests`, 'success');
              if (window.loadUsers) window.loadUsers();
              if ((data.failed || 0) > 0 && Array.isArray(data.errors) && data.errors.length > 0) {
                console.warn('cleanup_guests errors:', data.errors);
                const first = data.errors[0];
                showToast(`Some guests failed: ${(first.error || first.table || 'unknown error').slice(0, 120)}`, 'error');
              }
            } else {
              resultEl.style.color = 'var(--danger)';
              resultEl.textContent = `[ERROR] ${data?.error || 'Failed to cleanup guests'}`;
            }
          } catch(e) {
            resultEl.style.color = 'var(--danger)';
            resultEl.textContent = `[ERROR] ${e.message}`;
            showToast(e.message, 'error');
          }
        }, 'Cleaning...');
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
            counterEl.textContent = `Showing ${visibleCount}/${total} Members`;
        }

        // Show empty message if 0 visible
        let emptyMsgEl = document.getElementById('userEmptyFilterMsg');
        if (visibleCount === 0 && cards.length > 0) {
            if (!emptyMsgEl) {
                emptyMsgEl = document.createElement('div');
                emptyMsgEl.id = 'userEmptyFilterMsg';
                emptyMsgEl.style.cssText = 'grid-column: 1 / -1; padding: 48px 24px; color: var(--text-muted); text-align: center; font-family: var(--font-primary); font-size: 15px;';
                emptyMsgEl.textContent = 'NO MEMBERS MATCH CURRENT FILTER OR DIVISION';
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

    // Fetch real value every 30 seconds
    window._uptimeFetchTimer = setInterval(async function() {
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
      } catch(e) { console.error("Error fetching uptime logs:", e); }
    }, 30000);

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

    // ============================================================================
    // UNIFIED TOAST MANAGER
    // Enforces max 5 toast stack, textContent injection for XSS protection, 
    // auto-dismiss, progress bar controls, and zero-emoji SVG icons.
    // ============================================================================
    const ToastManager = (function () {
      const MAX_STACK = 5;
      const DEFAULT_DURATION = 3000;
      const activeToasts = [];

      function getContainer() {
        let container = document.getElementById('toastContainer');
        if (!container) {
          container = document.createElement('div');
          container.id = 'toastContainer';
          container.className = 'toast-container';
          document.body.appendChild(container);
        }
        return container;
      }

      function createIconSvg(type) {
        const svgMap = {
          success: '<polyline points="20 6 9 17 4 12"></polyline>',
          error: '<line x1="18" y1="6" x2="6" y2="18"></line><line x1="6" y1="6" x2="18" y2="18"></line>',
          warning: '<path d="M10.29 3.86L1.82 18a2 2 0 0 0 1.71 3h16.94a2 2 0 0 0 1.71-3L13.71 3.86a2 2 0 0 0-3.42 0z"></path><line x1="12" y1="9" x2="12" y2="13"></line><line x1="12" y1="17" x2="12.01" y2="17"></line>',
          info: '<circle cx="12" cy="12" r="10"></circle><line x1="12" y1="16" x2="12" y2="12"></line><line x1="12" y1="8" x2="12.01" y2="8"></line>'
        };
        const pathContent = svgMap[type] || svgMap.info;
        const svg = document.createElementNS('http://www.w3.org/2000/svg', 'svg');
        svg.setAttribute('class', `toast-icon toast-icon-${type}`);
        svg.setAttribute('viewBox', '0 0 24 24');
        svg.setAttribute('width', '14');
        svg.setAttribute('height', '14');
        svg.setAttribute('stroke', 'currentColor');
        svg.setAttribute('fill', 'none');
        svg.setAttribute('stroke-linecap', 'round');
        svg.setAttribute('stroke-linejoin', 'round');
        svg.innerHTML = pathContent;
        return svg;
      }

      function removeToast(toastObj) {
        const idx = activeToasts.indexOf(toastObj);
        if (idx === -1) return;
        
        activeToasts.splice(idx, 1);
        clearTimeout(toastObj.timeoutId);

        const el = toastObj.element;
        el.style.animation = 'toastOut 0.3s ease forwards';
        setTimeout(() => {
          if (el.parentNode) el.parentNode.removeChild(el);
        }, 300);
      }

      function show(msg, type = 'info', duration = DEFAULT_DURATION) {
        const container = getContainer();

        while (activeToasts.length >= MAX_STACK) {
          removeToast(activeToasts[0]);
        }

        const toast = document.createElement('div');
        toast.setAttribute('role', 'status');
        toast.setAttribute('aria-live', 'polite');
        toast.className = `toast toast-${type}`;

        const contentDiv = document.createElement('div');
        contentDiv.className = 'toast-content';

        const iconSpan = document.createElement('span');
        iconSpan.className = 'toast-icon-container';
        iconSpan.appendChild(createIconSvg(type));

        const msgSpan = document.createElement('span');
        msgSpan.className = 'toast-message';
        msgSpan.textContent = String(msg);

        contentDiv.appendChild(iconSpan);
        contentDiv.appendChild(msgSpan);

        const closeBtn = document.createElement('button');
        closeBtn.className = 'toast-close';
        closeBtn.setAttribute('aria-label', 'Close toast');
        closeBtn.innerHTML = '&times;';

        const progressBar = document.createElement('div');
        progressBar.className = 'toast-progress';
        progressBar.style.animationDuration = `${duration}ms`;

        toast.appendChild(contentDiv);
        toast.appendChild(closeBtn);
        toast.appendChild(progressBar);
        container.appendChild(toast);

        const toastObj = {
          element: toast,
          timeoutId: null,
          remaining: duration,
          startTime: Date.now()
        };

        function dismiss() {
          removeToast(toastObj);
        }

        function startTimer() {
          toastObj.startTime = Date.now();
          toastObj.timeoutId = setTimeout(dismiss, toastObj.remaining);
        }

        function pauseTimer() {
          clearTimeout(toastObj.timeoutId);
          toastObj.remaining -= Date.now() - toastObj.startTime;
          if (toastObj.remaining < 0) toastObj.remaining = 0;
        }

        closeBtn.addEventListener('click', (e) => {
          e.stopPropagation();
          dismiss();
        });

        toast.addEventListener('mouseenter', () => {
          pauseTimer();
          progressBar.style.animationPlayState = 'paused';
        });

        toast.addEventListener('mouseleave', () => {
          startTimer();
          progressBar.style.animationPlayState = 'running';
        });

        activeToasts.push(toastObj);
        startTimer();
      }

      return { show, removeToast };
    })();

    window.showToast = function (msg, type = 'info') {
      ToastManager.show(msg, type);
    };

    function setButtonLoading(btn, isLoading, loadingText = 'Processing...') {
      const el = typeof btn === 'string' ? document.querySelector(btn) : btn;
      if (!el) return;
      if (isLoading) {
        if (el.dataset.isLoading === 'true') return;
        el.dataset.isLoading = 'true';
        el.dataset.originalHtml = el.innerHTML;
        el.dataset.originalDisabled = el.disabled ? 'true' : 'false';
        el.disabled = true;
        el.classList.add('btn-loading');
        el.innerHTML = `<svg class="btn-spinner" viewBox="0 0 24 24" width="14" height="14" stroke="currentColor" fill="none" stroke-width="2" style="animation:spin 0.8s linear infinite; margin-right:6px; vertical-align:middle;"><circle cx="12" cy="12" r="10" stroke-dasharray="32" stroke-dashoffset="12"></circle></svg><span>${loadingText}</span>`;
      } else {
        if (el.dataset.isLoading !== 'true') return;
        el.disabled = el.dataset.originalDisabled === 'true';
        el.innerHTML = el.dataset.originalHtml || el.innerHTML;
        el.classList.remove('btn-loading');
        delete el.dataset.isLoading;
        delete el.dataset.originalHtml;
        delete el.dataset.originalDisabled;
      }
    }

    async function withButtonLoading(btn, asyncFn, loadingText = 'Processing...') {
      setButtonLoading(btn, true, loadingText);
      try {
        return await asyncFn();
      } finally {
        setButtonLoading(btn, false);
      }
    }

    window.setButtonLoading = setButtonLoading;
    window.withButtonLoading = withButtonLoading;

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

window.renderLeaderboard = function(list) {
  const snippetEl = document.getElementById('dashTopContributorSnippet');
  if (snippetEl) {
    if (Array.isArray(list) && list.length > 0) {
      const top = list[0];
      const topName = top.name || top.username || top.email?.split('@')[0] || 'Member';
      snippetEl.innerHTML = `<span style="color:var(--c3); font-weight:700;">🏆 1st: ${sanitize(topName)}</span> (${top.points || 0} pts) · ${list.length} kontributor`;
    } else {
      snippetEl.textContent = 'Belum ada kontribusi tercatat.';
    }
  }

  const lbList = document.getElementById('leaderboardList');
  if (!lbList) return;
  lbList.innerHTML = '';
  if (!Array.isArray(list) || list.length === 0) {
    lbList.innerHTML = '<div style="padding:24px; color:var(--text-muted); text-align:center; font-size:13px;">Belum ada kontribusi tercatat.</div>';
    return;
  }
  list.forEach(function(item, idx) {
    const row = document.createElement('div');
    row.style.padding = '10px 18px';
    row.style.borderBottom = '1px solid var(--border-light)';
    row.style.display = 'flex';
    row.style.justifyContent = 'space-between';
    row.style.alignItems = 'center';
    row.style.animation = 'fadeIn 0.3s ease';

    const rank = idx + 1;
    const rankColor = rank === 1 ? 'var(--c4)' : rank === 2 ? 'var(--c3)' : rank === 3 ? 'color-mix(in srgb, var(--c3) 80%, var(--c1))' : 'var(--text-muted)';
    const isCouple = !!item.is_couple;

    row.innerHTML =
      '<div style="display:flex; align-items:center; gap:10px; min-width:0; flex:1;">' +
        '<span style="font-weight:800; font-size:13px; color:' + rankColor + '; width:24px;">#' + rank + '</span>' +
        '<div style="min-width:0; flex:1;">' +
          '<div style="font-weight:700; font-size:13.5px; color:var(--text-main); display:flex; align-items:center; gap:6px; flex-wrap:wrap;">' +
            (isCouple ? '<span class="badge badge-couple" style="font-size:9.5px; padding:1px 6px;"><svg viewBox="0 0 24 24" width="9" height="9" fill="none" stroke="currentColor" stroke-width="2.5" stroke-linecap="round" stroke-linejoin="round"><path d="M10 13a5 5 0 0 0 7.54.54l3-3a5 5 0 0 0-7.07-7.07l-1.72 1.71"></path><path d="M14 11a5 5 0 0 0-7.54-.54l-3 3a5 5 0 0 0 7.07 7.07l1.71-1.71"></path></svg>COUPLE</span>' : '') +
            '<span>' + sanitize(item.username) + '</span>' +
          '</div>' +
          '<div style="font-size:11px; color:var(--text-muted); text-overflow:ellipsis; overflow:hidden; white-space:nowrap;">' + sanitize(item.email || '') + '</div>' +
        '</div>' +
      '</div>' +
      '<div style="text-align:right; font-weight:800; font-size:14px; color:var(--c4); white-space:nowrap; margin-left:12px;">' +
        (item.points || 0) + ' <span style="font-size:11px; font-weight:600; color:var(--text-muted);">pts</span>' +
      '</div>';
    lbList.appendChild(row);
  });
};

async function loadContributions() {
  const token = sessionToken || window.sessionToken;
  if (!token) return;
  try {
    // Parallel fetching for zero delay: Leaderboard, My Contributions, and Couple Packages load concurrently
    const [resLb, resMy, _] = await Promise.all([
      fetch('/api/contributions', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json', 'Authorization': `Bearer ${token}` },
        body: JSON.stringify({ action: 'get_leaderboard' })
      }).then(r => r.ok ? r.json() : null).catch(() => null),

      fetch('/api/contributions', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json', 'Authorization': `Bearer ${token}` },
        body: JSON.stringify({ action: 'get_my_contributions' })
      }).then(r => r.ok ? r.json() : null).catch(() => null),

      loadCouplePackageStatus()
    ]);

    if (resLb) {
      const list = resLb.leaderboard || (Array.isArray(resLb) ? resLb : []);
      window.latestLeaderboard = list;
      if (Array.isArray(list)) {
        window.renderLeaderboard(list);
      }
    }

    if (resMy) {
      const myPointsEl = document.getElementById('myPoints');
      const contribStatusEl = document.getElementById('contributionStatus');
      if (resMy && Array.isArray(resMy.contributions)) {
        let totalPts = 0;
        resMy.contributions.forEach(c => totalPts += (c.points || 0));
        if (myPointsEl) myPointsEl.textContent = totalPts;
        if (contribStatusEl) {
          if (resMy.is_couple && resMy.couple_package) {
            contribStatusEl.innerHTML = `<span style="color:var(--c2); font-weight:700; display:inline-flex; align-items:center; gap:4px;"><svg viewBox="0 0 24 24" width="12" height="12" fill="none" stroke="currentColor" stroke-width="2.5" stroke-linecap="round" stroke-linejoin="round"><path d="M10 13a5 5 0 0 0 7.54.54l3-3a5 5 0 0 0-7.07-7.07l-1.72 1.71"></path><path d="M14 11a5 5 0 0 0-7.54-.54l-3 3a5 5 0 0 0 7.07 7.07l1.71-1.71"></path></svg>${sanitize(resMy.couple_package)}</span>`;
          } else {
            contribStatusEl.textContent = 'Individual Account';
          }
        }
      }
    }
  } catch (err) {
    console.warn('Failed to load contributions:', err);
  }
}
window.loadContributions = loadContributions;

// ═══════════════════════════════════════════════════════════════
// API KEYS MODULE — appended to admin.js
// Uses: window.sessionToken (set by verifyAdmin at line 250)
//       showToast() (defined at line ~1551)
//       customConfirm() (defined at line ~193)
//       sanitize() (defined at line ~42)
// All functions are scoped in an IIFE to avoid global leaks.
// ═══════════════════════════════════════════════════════════════

(function initApiKeysModule() {
  window._lastCreatedKey = '';

  function bindKeyEvents() {
    var btnRefresh = document.getElementById('btnRefreshApiKeys');
    if (btnRefresh) btnRefresh.onclick = loadApiKeys;

    var btnGenerate = document.getElementById('btnGenerateApiKey');
    if (btnGenerate) btnGenerate.onclick = generateApiKey;

    var newKeyNameInput = document.getElementById('newKeyName');
    if (newKeyNameInput) {
      newKeyNameInput.onkeydown = function(e) {
        if (e.key === 'Enter') {
          e.preventDefault();
          generateApiKey();
        }
      };
    }

    // Modal Copy & Close events
    var btnCopyCreatedKey = document.getElementById('btnCopyCreatedKey');
    if (btnCopyCreatedKey) btnCopyCreatedKey.onclick = copyCreatedKey;

    var btnCloseModalDone = document.getElementById('btnCloseApiKeyModalDone');
    if (btnCloseModalDone) {
      btnCloseModalDone.onclick = function() {
        var modal = document.getElementById('apiKeyCreatedModal');
        if (window.ModalManager) ModalManager.close(modal);
        else if (modal) modal.classList.remove('active');
        loadApiKeys();
      };
    }

    var btnModalCopyAntigravityConfig = document.getElementById('btnModalCopyAntigravityConfig');
    if (btnModalCopyAntigravityConfig) {
      btnModalCopyAntigravityConfig.onclick = async function() {
        var k = window._lastCreatedKey || (document.getElementById('createdApiKeyInput')?.value) || 'mrc_your_api_key_here';
        var configObj = {
          mcpServers: {
            "mr-capsules": {
              url: window.location.origin + "/api/mcp",
              headers: {
                "x-api-key": k
              }
            }
          }
        };
        var ok = await safeCopyToClipboard(JSON.stringify(configObj, null, 2));
        var orig = btnModalCopyAntigravityConfig.innerText;
        btnModalCopyAntigravityConfig.innerText = ok ? '✓ Config Tersalin!' : 'Gagal Salin';
        setTimeout(function() { btnModalCopyAntigravityConfig.innerText = orig; }, 1800);
      };
    }

    var btnModalCopyClaudeConfig = document.getElementById('btnModalCopyClaudeConfig');
    if (btnModalCopyClaudeConfig) {
      btnModalCopyClaudeConfig.onclick = async function() {
        var k = window._lastCreatedKey || (document.getElementById('createdApiKeyInput')?.value) || 'mrc_your_api_key_here';
        var claudeConfig = {
          mcpServers: {
            "mr-capsules": {
              command: "npx",
              args: ["-y", "mcp-remote", window.location.origin + "/api/mcp", "--header", "x-api-key: " + k]
            }
          }
        };
        var ok = await safeCopyToClipboard(JSON.stringify(claudeConfig, null, 2));
        var orig = btnModalCopyClaudeConfig.innerText;
        btnModalCopyClaudeConfig.innerText = ok ? '✓ Config Claude Tersalin!' : 'Gagal Salin';
        setTimeout(function() { btnModalCopyClaudeConfig.innerText = orig; }, 1800);
      };
    }

    var btnModalCopyBearerHeader = document.getElementById('btnModalCopyBearerHeader');
    if (btnModalCopyBearerHeader) {
      btnModalCopyBearerHeader.onclick = async function() {
        var k = window._lastCreatedKey || (document.getElementById('createdApiKeyInput')?.value) || 'mrc_your_api_key_here';
        var headerStr = 'Authorization: Bearer ' + k;
        var ok = await safeCopyToClipboard(headerStr);
        var orig = btnModalCopyBearerHeader.innerText;
        btnModalCopyBearerHeader.innerText = ok ? '✓ Header Tersalin!' : 'Gagal Salin';
        setTimeout(function() { btnModalCopyBearerHeader.innerText = orig; }, 1800);
      };
    }

    // Connector Section Copy Handlers
    var btnCopyAntigravityConfig = document.getElementById('btnCopyAntigravityConfig');
    if (btnCopyAntigravityConfig) {
      btnCopyAntigravityConfig.onclick = async function() {
        var apiKeyVal = window._lastCreatedKey || 'mrc_your_api_key_here';
        var configObj = {
          mcpServers: {
            "mr-capsules": {
              url: window.location.origin + "/api/mcp",
              headers: {
                "x-api-key": apiKeyVal
              }
            }
          }
        };
        var ok = await safeCopyToClipboard(JSON.stringify(configObj, null, 2));
        var orig = btnCopyAntigravityConfig.innerText;
        btnCopyAntigravityConfig.innerText = ok ? '✓ Config Copied!' : 'Copy Failed';
        setTimeout(function() { btnCopyAntigravityConfig.innerText = orig; }, 1500);
      };
    }

    var btnCopyAntigravityEndpoint = document.getElementById('btnCopyAntigravityEndpoint');
    if (btnCopyAntigravityEndpoint) {
      btnCopyAntigravityEndpoint.onclick = async function() {
        var ep = window.location.origin + '/api/mcp';
        var ok = await safeCopyToClipboard(ep);
        var orig = btnCopyAntigravityEndpoint.innerText;
        btnCopyAntigravityEndpoint.innerText = ok ? '✓ Copied Endpoint!' : 'Copy Failed';
        setTimeout(function() { btnCopyAntigravityEndpoint.innerText = orig; }, 1500);
      };
    }

    var btnCopyClaudeEndpoint = document.getElementById('btnCopyClaudeEndpoint');
    if (btnCopyClaudeEndpoint) {
      btnCopyClaudeEndpoint.onclick = async function() {
        var ep = window.location.origin + '/api/mcp';
        var ok = await safeCopyToClipboard(ep);
        var orig = btnCopyClaudeEndpoint.innerText;
        btnCopyClaudeEndpoint.innerText = ok ? '✓ URL Endpoint Tersalin!' : 'Gagal Salin';
        setTimeout(function() { btnCopyClaudeEndpoint.innerText = orig; }, 1500);
      };
    }

    var btnCopyOpenApiUrl = document.getElementById('btnCopyOpenApiUrl');
    if (btnCopyOpenApiUrl) {
      btnCopyOpenApiUrl.onclick = async function() {
        var preset = (document.getElementById('chatGptPresetSelect')?.value) || 'essential';
        var url = window.location.origin + '/api/openapi.json?category=' + encodeURIComponent(preset);
        var ok = await safeCopyToClipboard(url);
        var orig = btnCopyOpenApiUrl.innerText;
        btnCopyOpenApiUrl.innerText = ok ? 'Copied!' : 'Copy Failed';
        setTimeout(function() { btnCopyOpenApiUrl.innerText = orig; }, 1500);
      };
    }

    var btnCopyOpenApiJson = document.getElementById('btnCopyOpenApiJson');
    if (btnCopyOpenApiJson) {
      btnCopyOpenApiJson.onclick = async function() {
        var preset = (document.getElementById('chatGptPresetSelect')?.value) || 'essential';
        var url = '/api/openapi.json?category=' + encodeURIComponent(preset);
        btnCopyOpenApiJson.innerText = 'Fetching...';
        try {
          var res = await fetch(url);
          var json = await res.json();
          var ok = await safeCopyToClipboard(JSON.stringify(json, null, 2));
          btnCopyOpenApiJson.innerText = ok ? 'JSON Copied!' : 'Copy Failed';
          setTimeout(function() { btnCopyOpenApiJson.innerText = 'Copy JSON'; }, 1500);
        } catch(e) {
          btnCopyOpenApiJson.innerText = 'Error!';
          setTimeout(function() { btnCopyOpenApiJson.innerText = 'Copy JSON'; }, 1500);
        }
      };
    }

    var btnCopyGptPrompt = document.getElementById('btnCopyGptPrompt');
    if (btnCopyGptPrompt) {
      btnCopyGptPrompt.onclick = async function() {
        var prompt = 'Anda adalah Medical AI Assistant MR-CAPSULES & DoctorTablet. Anda terhubung ke database modul kedokteran dan catatan klinis via Actions.\n\nAturan Wajib Pembuatan Catatan Medis (doctortablet_save_note):\n1. Analisis & petakan struktur hirarki topik terlebih dahulu.\n2. Tulis materi dengan high-density reasoning, studi kasus, & jebakan ujian (BUKAN transkrip slide PPT mentah).\n3. WAJIB sertakan Callouts GitHub ([!NOTE], [!TIP], [!WARNING]), Tabel komparasi, Diagram Mermaid, dan Rumus Matematika/Skor Medis dalam format LaTeX ($...$ / $$...$$).\n4. Parameter author WAJIB nama lengkap pengguna tanpa gelar akademis (misal: "Ahmad Muqorrobin", jangan sertakan "dr." atau "S.Ked").';
        var ok = await safeCopyToClipboard(prompt);
        var orig = btnCopyGptPrompt.innerText;
        btnCopyGptPrompt.innerText = ok ? '✓ Prompt Copied to Clipboard!' : 'Copy Failed';
        setTimeout(function() { btnCopyGptPrompt.innerText = orig; }, 2000);
      };
    }

    var tab = document.getElementById('tabApiKeys');
    if (tab) {
      tab.addEventListener('click', function() {
        setTimeout(loadApiKeys, 50);
      });
    }
  }

  // Bind events immediately if DOM is ready, and also listen for adminReady
  if (document.readyState === 'loading') {
    document.addEventListener('DOMContentLoaded', bindKeyEvents);
  } else {
    bindKeyEvents();
  }
  window.addEventListener('adminReady', function() {
    bindKeyEvents();
    loadApiKeys();
  });

  window.loadApiKeys = loadApiKeys;

  // POST to /api/mcp using existing session JWT with localStorage fallback
  async function mcpCall(method, params) {
    var tok = window.sessionToken;
    if (!tok) {
      try {
        var stored = localStorage.getItem('sb-hdhvrlkizorscvehttzd-auth-token');
        if (stored) {
          var parsed = JSON.parse(stored);
          tok = parsed.access_token || parsed.currentSession?.access_token;
          if (tok) window.sessionToken = tok;
        }
      } catch(e) {}
    }
    if (!tok) throw new Error('Not authenticated');

    var res = await fetch('/api/mcp', {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        'Authorization': 'Bearer ' + tok
      },
      body: JSON.stringify({ method: method, params: params || {} })
    });
    var data = await res.json();
    if (!data.success) throw new Error(data.error || 'Unknown error');
    return data.result;
  }

  async function loadOAuthTokens() {
    var oauthListEl = document.getElementById('oauthTokensList');
    var statOauthSessions = document.getElementById('statOauthSessions');
    if (!oauthListEl) return;

    oauthListEl.innerHTML = '<div style="color:var(--text-muted); font-size:14px; padding:24px; text-align:center;">Memuat sesi OAuth...</div>';

    try {
      var result = await mcpCall('oauth_tokens_list', {});
      var tokens = result.tokens || [];

      if (statOauthSessions) {
        statOauthSessions.textContent = tokens.length;
      }

      if (tokens.length === 0) {
        oauthListEl.innerHTML = '<div style="color:var(--text-muted); font-size:13.5px; padding:20px; text-align:center; border:1px dashed var(--border-light); border-radius:10px;">Belum ada sesi OAuth aktif. Hubungkan melalui Antigravity, Claude, atau ChatGPT untuk membuat sesi OAuth.</div>';
        return;
      }

      oauthListEl.innerHTML = tokens.map(function(t) {
        var created = new Date(t.created_at).toLocaleString();
        var expires = t.expires_at ? new Date(t.expires_at).toLocaleString() : 'Tanpa batas waktu';
        var cid = (t.client_id || '').toLowerCase();
        var isAntigravity = cid.includes('antigravity') || cid.includes('gemini');
        var isChatGPT = cid.includes('chatgpt') || cid.includes('openai');
        var clientName = isAntigravity ? 'Google Antigravity Connector' : (isChatGPT ? 'ChatGPT Connector' : 'Claude AI Connector');
        var badgeStyle = isAntigravity ? 'background:var(--c4); color:var(--c1);' : 'background:var(--accent-soft); color:var(--accent);';

        return '<div class="api-key-item-card">' +
          '<div style="flex:1; min-width:240px;">' +
            '<div style="font-weight:700; font-size:14.5px; color:var(--text-main); margin-bottom:6px; display:flex; align-items:center; gap:8px;">' +
              '<span style="color:var(--c4); font-weight:700;">' + clientName + '</span>' +
              '<span style="font-size:11px; ' + badgeStyle + ' padding:3px 8px; border-radius:99px; font-weight:800;">ACTIVE</span>' +
            '</div>' +
            '<div style="font-size:13px; color:var(--text-main); margin-bottom:6px; word-break:break-all;">Akun: <strong>' + sanitize(t.user_email) + '</strong></div>' +
            '<div style="display:flex; align-items:center; gap:8px; flex-wrap:wrap;">' +
              '<code style="font-size:12px; background:var(--bg-inset); padding:3px 8px; border-radius:4px; color:var(--c4); font-weight:700;">' + sanitize(t.token_prefix) + '</code>' +
              '<button class="btn-unified sm" onclick="window._copyKeyPrefix(\'' + sanitize(t.token_prefix).replace(/'/g, "\\'") + '\')" style="padding:2px 8px; font-size:11px;">📋 Salin</button>' +
              '<span style="font-size:12.5px; color:var(--text-muted);">Diotorisasi: ' + created + '</span>' +
              '<span style="font-size:12.5px; color:var(--text-muted);">&middot; Kadaluarsa: ' + expires + '</span>' +
            '</div>' +
          '</div>' +
          '<button class="btn-unified sm danger" style="flex-shrink:0;" onclick="window._revokeOAuthToken(\'' + sanitize(t.token_id).replace(/'/g, "\\'") + '\', \'' + sanitize(t.user_email).replace(/'/g, "\\'") + '\', \'' + clientName.replace(/'/g, "\\'") + '\')">Putuskan Koneksi</button>' +
        '</div>';
      }).join('');

    } catch (err) {
      if (statOauthSessions) statOauthSessions.textContent = '-';
      oauthListEl.innerHTML = '<div style="color:var(--danger); padding:16px;">Gagal memuat sesi OAuth: ' + sanitize(err.message) + '</div>';
    }
  }

  window._revokeOAuthToken = async function(tokenId, userEmail, clientName) {
    var name = clientName || 'AI Connector';
    var confirmed = await customConfirm('Putuskan koneksi ' + name + ' untuk akun "' + userEmail + '"? Sesi ini akan kehilangan akses tools MCP.');
    if (!confirmed) return;
    try {
      await mcpCall('oauth_tokens_revoke', { token_id: tokenId });
      showToast(name + ' berhasil diputuskan', 'success');
      loadOAuthTokens();
    } catch (err) {
      showToast('Gagal: ' + err.message, 'error');
    }
  };

  async function loadApiKeys() {
    var listEl = document.getElementById('apiKeysList');
    var statActiveKeys = document.getElementById('statActiveKeys');
    var quotaBadge = document.getElementById('apiKeysQuotaBadge');
    if (!listEl) return;

    loadOAuthTokens();

    listEl.innerHTML = '<div style="color:var(--text-muted); font-size:14px; padding:24px; text-align:center;">Memuat daftar kunci API...</div>';

    try {
      var result = await mcpCall('apikeys_list', {});
      var keys = result.keys || [];

      if (statActiveKeys) {
        statActiveKeys.textContent = keys.length + ' / 5';
      }
      if (quotaBadge) {
        quotaBadge.textContent = keys.length + ' / 5 Aktif';
      }

      if (keys.length === 0) {
        listEl.innerHTML = '<div style="text-align:center; padding:32px 16px; color:var(--text-muted); border:1px dashed var(--border-light); border-radius:10px;">' +
          '<div style="font-size:32px; margin-bottom:8px;">🔑</div>' +
          '<div style="font-weight:700; font-size:14.5px; color:var(--text-main); margin-bottom:4px;">Belum Ada Kunci API Developer</div>' +
          '<div style="font-size:13px; margin-bottom:14px; color:var(--text-muted);">Buat kunci baru di atas untuk menghubungkan AI Assistant (Antigravity, Claude, ChatGPT) atau skrip Anda.</div>' +
          '<button class="btn-unified primary sm" onclick="document.getElementById(\'newKeyName\')?.focus()">+ Buat Kunci Sekarang</button>' +
        '</div>';
        return;
      }

      listEl.innerHTML = keys.map(function(k) {
        var created = new Date(k.created_at).toLocaleDateString('id-ID', { year: 'numeric', month: 'short', day: 'numeric' });
        var lastUsed = k.last_used_at ? new Date(k.last_used_at).toLocaleDateString('id-ID', { year: 'numeric', month: 'short', day: 'numeric' }) : 'Belum pernah';
        var isExpired = k.expires_at && new Date(k.expires_at) < new Date();
        var expiresInfo = k.expires_at ? (isExpired ? ('Kadaluarsa sejak ' + new Date(k.expires_at).toLocaleDateString('id-ID')) : ('Berlaku s/d ' + new Date(k.expires_at).toLocaleDateString('id-ID'))) : 'Tanpa batas waktu';
        var statusBadge = isExpired ? '<span class="api-key-badge-expired">● KADALUARSA</span>' : '<span class="api-key-badge-active">● AKTIF</span>';

        return '<div class="api-key-item-card">' +
          '<div style="flex:1; min-width:240px;">' +
            '<div style="display:flex; align-items:center; gap:8px; margin-bottom:6px; flex-wrap:wrap;">' +
              '<strong style="font-size:15px; color:var(--text-main); word-break:break-word;">' + sanitize(k.name) + '</strong>' +
              statusBadge +
            '</div>' +
            '<div style="display:flex; align-items:center; gap:8px; flex-wrap:wrap; margin-bottom:6px;">' +
              '<code style="font-size:12.5px; background:var(--bg-inset); padding:3px 8px; border-radius:6px; color:var(--c4); font-weight:700;">' + sanitize(k.key_prefix) + '...</code>' +
              '<button class="btn-unified sm" onclick="window._copyKeyPrefix(\'' + sanitize(k.key_prefix).replace(/'/g, "\\'") + '\')" title="Salin Prefix Identifier" style="padding:2px 8px; font-size:11px;">📋 Salin Prefix</button>' +
            '</div>' +
            '<div style="display:flex; align-items:center; gap:12px; flex-wrap:wrap; font-size:12.5px; color:var(--text-muted);">' +
              '<span>📅 Dibuat: ' + created + '</span>' +
              '<span>&middot; ⚡ Dipakai: ' + lastUsed + '</span>' +
              '<span>&middot; 📊 ' + (k.request_count || 0) + ' req</span>' +
              '<span>&middot; ⏳ ' + expiresInfo + '</span>' +
            '</div>' +
          '</div>' +
          '<button class="btn-unified sm danger" style="flex-shrink:0;" onclick="window._revokeApiKey(\'' + k.id + '\', \'' + sanitize(k.name).replace(/'/g, "\\'") + '\')">🗑️ Cabut Kunci</button>' +
        '</div>';
      }).join('');

    } catch (err) {
      if (statActiveKeys) statActiveKeys.textContent = '-';
      if (quotaBadge) quotaBadge.textContent = 'Error';
      listEl.innerHTML = '<div style="color:var(--danger); padding:16px;">Gagal memuat kunci API: ' + sanitize(err.message) + '</div>';
    }
  }

  async function generateApiKey() {
    var nameInput = document.getElementById('newKeyName');
    var expirySelect = document.getElementById('newKeyExpiry');
    var btn = document.getElementById('btnGenerateApiKey');

    var name = nameInput ? nameInput.value.trim() : '';
    if (!name) {
      showToast('Masukkan nama atau deskripsi kunci API', 'error');
      if (nameInput) nameInput.focus();
      return;
    }

    var expiresInDays = (expirySelect && expirySelect.value) ? parseInt(expirySelect.value, 10) : null;

    if (btn) { btn.disabled = true; btn.textContent = 'Membuat Kunci...'; }

    try {
      var result = await mcpCall('apikeys_create', { name: name, expires_in_days: expiresInDays });

      window._lastCreatedKey = result.raw_key;

      // 1. Automatically copy to clipboard immediately!
      await safeCopyToClipboard(result.raw_key);

      // 2. Put key into modal input
      var keyInput = document.getElementById('createdApiKeyInput');
      if (keyInput) keyInput.value = result.raw_key;

      // 3. Clear form inputs
      if (nameInput) nameInput.value = '';
      if (expirySelect) expirySelect.value = '';

      // 4. Open Dedicated High-Visibility Modal
      var modal = document.getElementById('apiKeyCreatedModal');
      if (window.ModalManager) {
        ModalManager.open(modal);
      } else if (modal) {
        modal.classList.add('active');
      }

      showToast('✓ Kunci API berhasil dibuat & disalin ke clipboard!', 'success');
      loadApiKeys();
    } catch (err) {
      showToast('Gagal membuat API key: ' + err.message, 'error');
    } finally {
      if (btn) { btn.disabled = false; btn.textContent = '+ Buat Kunci API'; }
    }
  }

  async function copyCreatedKey() {
    var key = window._lastCreatedKey || (document.getElementById('createdApiKeyInput')?.value) || '';
    if (!key) return;
    var ok = await safeCopyToClipboard(key);
    var textEl = document.getElementById('btnCopyCreatedKeyText');
    var iconEl = document.getElementById('btnCopyCreatedKeyIcon');
    if (ok) {
      if (textEl) textEl.textContent = '✓ Kunci Tersalin!';
      if (iconEl) iconEl.textContent = '✅';
      showToast('Kunci API tersalin ke clipboard!', 'success');
      setTimeout(function() {
        if (textEl) textEl.textContent = 'Salin Kunci';
        if (iconEl) iconEl.textContent = '📋';
      }, 2000);
    } else {
      showToast('Gagal menyalin kunci', 'error');
    }
  }

  // Copy key prefix helper with toast
  window._copyKeyPrefix = async function(prefix) {
    if (!prefix) return;
    var ok = await safeCopyToClipboard(prefix);
    if (ok) {
      showToast('Prefix "' + prefix + '" tersalin ke clipboard!', 'success');
    } else {
      showToast('Gagal menyalin prefix', 'error');
    }
  };

  // Used by onclick= in rendered key cards. Must be global.
  window._revokeApiKey = async function(keyId, keyName) {
    var confirmed = await customConfirm('Cabut kunci API "' + keyName + '"? Layanan atau AI yang menggunakan kunci ini akan kehilangan akses seketika.');
    if (!confirmed) return;
    try {
      await mcpCall('apikeys_revoke', { key_id: keyId });
      showToast('Kunci API "' + keyName + '" berhasil dicabut', 'success');
      loadApiKeys();
    } catch (err) {
      showToast('Gagal mencabut kunci: ' + err.message, 'error');
    }
  };
})();

