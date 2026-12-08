// Contributions leaderboard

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
