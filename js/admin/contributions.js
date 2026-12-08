// Contributions leaderboard

window.renderLeaderboard = function(list) {
  if (window.renderOverviewContributors) window.renderOverviewContributors(list);

  const lbList = document.getElementById('leaderboardList');
  if (lbList && window.renderRankList) {
    lbList.classList.add('adm-feed');
    window.renderRankList(lbList, list);
  }
};

async function loadContributions() {
  window.contributionsLoaded = true;
  const token = sessionToken || window.sessionToken;
  if (!token) return;
  try {
    // Parallel fetching for zero delay: Leaderboard, My Contributions, and Couple Packages load concurrently
    const settled = await Promise.allSettled([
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

      (window.loadCouplePackageStatus ? window.loadCouplePackageStatus() : Promise.resolve())
    ]);
    const resLb = settled[0].status === 'fulfilled' ? settled[0].value : null;
    const resMy = settled[1].status === 'fulfilled' ? settled[1].value : null;
    if (!resLb) window.renderLeaderboard([]);

    if (resLb) {
      const list = resLb.leaderboard || (Array.isArray(resLb) ? resLb : []);
      window.latestLeaderboard = list;
      if (Array.isArray(list)) {
        window.renderLeaderboard(list);
      }
    }

    if (resMy && Array.isArray(resMy.contributions)) {
      const myPointsEl = document.getElementById('myPoints');
      const contribStatusEl = document.getElementById('contributionStatus');
      const totalPts = resMy.contributions.reduce((n, c) => n + (Number(c.points) || 0), 0);
      if (myPointsEl) myPointsEl.textContent = totalPts;
      if (contribStatusEl) {
        // Access stays open while someone (or their couple) contributed in the last 30 days; admins always have it.
        const recent = resMy.contributions.some(c => { const t = new Date(c.created_at).getTime(); return t && t > Date.now() - 30 * 86400e3; });
        const couple = resMy.is_couple || resMy.couple_package;
        const open = recent || window.isAdmin;
        contribStatusEl.textContent = (couple ? (typeof resMy.couple_package === 'string' ? resMy.couple_package + ' · ' : 'Couple · ') : '') +
          (open ? (recent ? 'Access open' : 'Access open (admin)') : 'No points in 30 days');
        contribStatusEl.classList.toggle('is-alert', !open);
      }
    }
  } catch (err) {
    console.warn('Failed to load contributions:', err);
  }
}
window.loadContributions = loadContributions;
