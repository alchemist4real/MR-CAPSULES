// Overview: one way to describe an activity event, the Overview cards
// (recent activity, top contributors, task and content counts, people).

(function () {
  const esc = (v) => (typeof sanitize === 'function' ? sanitize(v == null ? '' : String(v)) : String(v == null ? '' : v));
  const num = (v) => { const n = Number(v); return isFinite(n) ? n : 0; };

  // One short line per event type. tone: 'solid' (blue), 'soft' (c2), 'line' (outline), 'alert'.
  window.describeLog = function (log) {
    const p = log.payload || {};
    const t = String(log.type || log.action || 'event');
    switch (t) {
      case 'login': return { label: 'SIGN IN', text: 'signed in' + (log.isGuest ? ' as a guest' : ''), tone: 'soft' };
      case 'signup': return { label: 'NEW ACCOUNT', text: 'made an account', tone: 'solid' };
      case 'guest_signup': return { label: 'GUEST', text: 'started a guest visit', tone: 'line' };
      case 'auth:logout': return { label: 'SIGN OUT', text: 'signed out', tone: 'line' };
      case 'online': return { label: 'ONLINE', text: 'is online now', tone: 'solid' };
      case 'offline': return { label: 'OFFLINE', text: 'went offline', tone: 'line' };
      case 'device_seen': return { label: 'DEVICE', text: 'used ' + (log.devStr || 'a device'), tone: 'line' };
      case 'module:view': return { label: 'MODULE', text: 'opened ' + (p.title || p.path || 'a module'), tone: 'soft' };
      case 'module:dwell': return { label: 'STUDY', text: 'studied ' + (num(p.active_minutes) || 1) + ' min', tone: 'soft' };
      case 'cbt:exam_started': return { label: 'CBT', text: 'started ' + (p.module_id || 'a test'), tone: 'soft' };
      case 'cbt:exam_submitted': return { label: 'CBT ' + num(p.score_pct) + '%', text: 'finished ' + (p.module_id || 'a test') + ' (' + num(p.score) + '/' + num(p.total_questions) + ')', tone: num(p.score_pct) >= 75 ? 'solid' : 'alert' };
      case 'search:query': return { label: 'SEARCH', text: 'searched “' + (p.query || '') + '”', tone: 'line' };
      case 'admin_action': return { label: 'ADMIN', text: 'ran ' + String(log.action || 'an action').replace(/_/g, ' '), tone: 'solid' };
      default:
        if (log.severity === 'security' || t.startsWith('sec:')) return { label: 'SECURITY', text: t.replace(/^sec:/, '').replace(/_/g, ' '), tone: 'alert' };
        return { label: t.replace(/[:_]/g, ' ').toUpperCase().slice(0, 18), text: String(log.action || t).replace(/[:_]/g, ' '), tone: 'line' };
    }
  };

  // "5 min ago" style times; falls back to a date for older events.
  window.timeAgo = function (time) {
    const ms = typeof time === 'number' ? time : new Date(time).getTime();
    if (!ms) return '';
    const s = Math.max(0, Math.round((Date.now() - ms) / 1000));
    if (s < 60) return 'just now';
    if (s < 3600) return Math.round(s / 60) + ' min ago';
    if (s < 86400) return Math.round(s / 3600) + ' h ago';
    if (s < 7 * 86400) return Math.round(s / 86400) + ' d ago';
    return new Date(ms).toLocaleDateString('en-GB', { day: 'numeric', month: 'short' });
  };

  window.feedRowHtml = function (log) {
    const d = window.describeLog(log);
    return '<div class="adm-feed-row">' +
      '<span class="adm-pill adm-pill-' + d.tone + '">' + esc(d.label) + '</span>' +
      '<span class="adm-feed-main"><b>' + esc(log.user || 'Someone') + '</b> ' + esc(d.text) + '</span>' +
      '<time class="adm-feed-time" datetime="' + esc(new Date(log.time).toISOString()) + '">' + esc(window.timeAgo(log.time)) + '</time>' +
      '</div>';
  };

  window.renderOverviewActivity = function () {
    const el = document.getElementById('dashLatestActivitySnippet');
    if (!el) return;
    const raw = (window.hybridLogs || []).slice().sort((a, b) => b.time - a.time).slice(0, 6);
    el.innerHTML = raw.length ? raw.map(window.feedRowHtml).join('') : '<div class="adm-empty">NO ACTIVITY YET</div>';
  };

  // Rank rows: the Overview shows the top 5, the leaderboard modal shows everyone.
  window.renderRankList = function (el, list, limit) {
    if (!el) return;
    if (!Array.isArray(list) || !list.length) { el.innerHTML = '<div class="adm-empty">NO POINTS YET</div>'; return; }
    const top = limit ? list.slice(0, limit) : list;
    const max = Math.max(...top.map(i => num(i.points)), 1);
    el.innerHTML = top.map((item, i) =>
      '<div class="adm-feed-row adm-rank">' +
        '<span class="adm-rank-no">' + (i + 1) + '</span>' +
        '<span class="adm-feed-main"><b>' + esc(item.username || item.name || (item.email || '').split('@')[0] || 'Member') + '</b>' +
          (item.is_couple ? ' <span class="adm-pill adm-pill-line">COUPLE</span>' : '') +
          '<span class="adm-bar"><i style="width:' + Math.round(num(item.points) / max * 100) + '%"></i></span></span>' +
        '<span class="adm-feed-time"><b>' + num(item.points) + '</b> pts</span>' +
      '</div>').join('');
  };
  window.renderOverviewContributors = function (list) {
    window.renderRankList(document.getElementById('dashTopContributorSnippet'), list, 5);
  };

  const TASK_STATES = [
    ['open', 'Open'], ['in_progress', 'Doing'], ['developed', 'Built'], ['in_review', 'Review'], ['done', 'Done'], ['rejected', 'Sent back'],
  ];
  window.renderOverviewTasks = function () {
    const el = document.getElementById('dashTaskSummary');
    if (!el) return;
    const tasks = window.allTasks;
    if (!Array.isArray(tasks)) return;
    const counts = {};
    tasks.forEach(t => { counts[t.status] = (counts[t.status] || 0) + 1; });
    const mine = tasks.filter(t => t.assigned_to && window.currentAdminEmail && t.assigned_to.toLowerCase() === window.currentAdminEmail.toLowerCase()).length;
    el.innerHTML = TASK_STATES.filter(([k]) => counts[k] || k !== 'rejected').map(([k, label]) =>
      '<div class="adm-stat"><b>' + (counts[k] || 0) + '</b><span>' + label + '</span></div>').join('') +
      '<div class="adm-stat adm-stat-accent"><b>' + tasks.length + '</b><span>All' + (mine ? ' · ' + mine + ' yours' : '') + '</span></div>';
  };

  window.renderOverviewContent = function () {
    const el = document.getElementById('dashContentSummary');
    if (!el) return;
    const tree = window.currentTree;
    if (!Array.isArray(tree) || !tree.length) return;
    const files = tree.filter(i => i.type === 'blob');
    const modules = files.filter(i => /\.html?$/i.test(i.path) && i.path.startsWith('content/'));
    const covers = files.filter(i => i.path.startsWith('cover/'));
    const semesters = new Set(tree.filter(i => i.type === 'tree' && i.path.split('/').length === 2 && i.path.startsWith('content/')).map(i => i.path));
    const onlyOne = files.filter(i => i._isFallback || (i._isPrimary && !i._synced)).length;
    const bytes = files.reduce((n, i) => n + num(i.size), 0);
    const size = bytes > 1e9 ? (bytes / 1e9).toFixed(1) + ' GB' : bytes > 1e6 ? (bytes / 1e6).toFixed(1) + ' MB' : Math.round(bytes / 1e3) + ' KB';
    el.innerHTML =
      '<div class="adm-stat"><b>' + modules.length + '</b><span>Modules</span></div>' +
      '<div class="adm-stat"><b>' + semesters.size + '</b><span>Semesters</span></div>' +
      '<div class="adm-stat"><b>' + covers.length + '</b><span>Covers</span></div>' +
      '<div class="adm-stat"><b>' + size + '</b><span>Total size</span></div>' +
      (onlyOne ? '<div class="adm-stat adm-stat-accent"><b>' + onlyOne + '</b><span>Not synced</span></div>' : '');
  };

  window.renderOverviewPeople = function (users) {
    users = users || window.lastLoadedUsers;
    if (!Array.isArray(users)) return;
    const total = document.getElementById('dashTotalUsers');
    if (total) total.textContent = users.length;
    const sub = document.getElementById('dashUsersSub');
    if (!sub) return;
    const isGuest = (u) => (u.user_metadata || {}).is_guest === true || String(u.email || '').startsWith('guest_');
    const admins = users.filter(u => ['admin', 'superadmin'].includes(String(u.role || '').toLowerCase())).length;
    const guests = users.filter(isGuest).length;
    sub.textContent = admins + ' admin' + (admins === 1 ? '' : 's') + ' · ' + guests + ' guest' + (guests === 1 ? '' : 's');
  };

  window.refreshOverview = async function () {
    if (typeof apiCall === 'function') {
      const res = await apiCall('tasks', { action: 'list_tasks' });
      if (res && res.success) {
        window.allTasks = res.tasks || [];
        window.renderOverviewTasks();
      }
    }
    window.renderOverviewActivity();
    window.renderOverviewContent();
    window.renderOverviewPeople();
  };

  window.addEventListener('admin:users', (e) => window.renderOverviewPeople(e.detail && e.detail.users));
  window.addEventListener('admin:tree', window.renderOverviewContent);
  window.addEventListener('admin:tasks', window.renderOverviewTasks);
  window.addEventListener('admin:logs', window.renderOverviewActivity);
  // Tasks only load on the Tasks tab, so the Overview asks for them once after sign-in.
  window.addEventListener('adminReady', () => {
    setTimeout(() => {
      if (!Array.isArray(window.allTasks) && typeof apiCall === 'function') {
        apiCall('tasks', { action: 'list_tasks' }).then(res => {
          if (res && res.success && !Array.isArray(window.allTasks)) { window.allTasks = res.tasks || []; window.renderOverviewTasks(); }
        }).catch(() => {});
      }
    }, 400);
  });
  // Relative times go stale: redraw the feed every minute.
  setInterval(() => { if (document.getElementById('viewDashboard')?.classList.contains('active')) window.renderOverviewActivity(); }, 60000);
})();
