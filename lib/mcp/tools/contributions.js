// Contribution points tools.

import { NOT_HANDLED, logAction } from '../common.js';
import { err400, err403 } from '../validate.js';

export async function recordContribution(userId, points, taskId, type, su, sk) {
  if (!userId) return;
  try {
    const payload = {
      user_id: userId,
      points: Number(points) || 1
    };
    if (taskId) payload.task_id = taskId;
    if (type) payload.type = type;
    await fetch(`${su}/rest/v1/contributions`, {
      method: 'POST',
      headers: { 'apikey': sk, 'Authorization': `Bearer ${sk}`, 'Content-Type': 'application/json' },
      body: JSON.stringify(payload)
    });
  } catch (err) {
    console.warn('Failed to record contribution in MCP:', err.message);
  }
}

// Couple Contribution Package — DB-backed configuration
export async function loadCoupleConfig(su, sk) {
  try {
    const res = await fetch(`${su}/rest/v1/couple_config?id=eq.1&select=*`, {
      headers: { 'apikey': sk, 'Authorization': `Bearer ${sk}`, 'Cache-Control': 'no-cache' },
      cache: 'no-store'
    });
    if (!res.ok) return null;
    const data = await res.json();
    if (!Array.isArray(data) || data.length === 0) return null;
    return data[0];
  } catch (e) {
    console.warn('Failed to load couple config:', e.message);
    return null;
  }
}

export function isCoupleMember(user, coupleConfig) {
  if (!user || !coupleConfig) return false;
  const email = (user.email || '').toLowerCase();
  const p1Email = (coupleConfig.partner1_email || '').toLowerCase();
  const p2Email = (coupleConfig.partner2_email || '').toLowerCase();
  if (user.id && (user.id === coupleConfig.partner1_user_id || user.id === coupleConfig.partner2_user_id)) return true;
  if (email && (email === p1Email || email === p2Email)) return true;
  return false;
}

export async function contributionsLeaderboard(su, sk) {
  const res = await fetch(`${su}/rest/v1/contributions?select=points,user_id`, {
    headers: { 'apikey': sk, 'Authorization': `Bearer ${sk}` }
  });
  const data = await res.json();
  const usersRes = await fetch(`${su}/auth/v1/admin/users?per_page=1000`, {
    headers: { 'apikey': sk, 'Authorization': `Bearer ${sk}` }
  });
  const { users } = await usersRes.json();
  const allUsers = Array.isArray(users) ? users : [];
  const coupleConfig = await loadCoupleConfig(su, sk);

  // Calculate pooled points for couple package
  const coupleUserIds = new Set(allUsers.filter(u => isCoupleMember(u, coupleConfig)).map(u => u.id));
  let coupleTotalPoints = 0;
  (data || []).forEach(c => {
    if (coupleUserIds.has(c.user_id)) {
      coupleTotalPoints += (c.points || 0);
    }
  });

  const scores = {};
  (data || []).forEach(c => {
    const u = allUsers.find(au => au.id === c.user_id);
    const email = u ? u.email : 'Unknown';
    const username = u?.user_metadata?.username || email.split('@')[0];
    const userIsCouple = isCoupleMember(u, coupleConfig);
    if (!userIsCouple) {
      if (!scores[email]) scores[email] = { points: 0, username, is_couple: false };
      scores[email].points += (c.points || 0);
    }
  });

  const list = Object.entries(scores)
    .filter(([email, d]) => d.points > 0)
    .map(([email, d]) => ({ email, username: d.username, points: d.points, is_couple: false }));

  // Add 1 single combined couple entry only if coupleTotalPoints > 0
  if (coupleTotalPoints > 0 && coupleConfig) {
    const coupleUsers = allUsers.filter(u => isCoupleMember(u, coupleConfig));
    const coupleNames = coupleUsers.map(u => u?.user_metadata?.username || u.email.split('@')[0]);
    const coupleUsername = coupleNames.length > 0 ? coupleNames.join(' & ') : `${coupleConfig.partner1_email.split('@')[0]} & ${coupleConfig.partner2_email.split('@')[0]}`;
    list.push({
      email: coupleUsers.map(u => u.email).join(', '),
      username: coupleUsername,
      points: coupleTotalPoints,
      is_couple: true
    });
  }

  const leaderboard = list.sort((a, b) => b.points - a.points);
  return { leaderboard };
}

export async function contributionsMy(userId, su, sk) {
  let targetUserIds = [userId];
  const usersRes = await fetch(`${su}/auth/v1/admin/users?per_page=1000`, {
    headers: { 'apikey': sk, 'Authorization': `Bearer ${sk}` }
  });
  let isCoupleUser = false;
  let coupleLabel = null;
  const coupleConfig = await loadCoupleConfig(su, sk);
  if (usersRes.ok) {
    const { users } = await usersRes.json();
    const allUsers = Array.isArray(users) ? users : [];
    const currentUser = allUsers.find(u => u.id === userId);
    if (isCoupleMember(currentUser, coupleConfig)) {
      isCoupleUser = true;
      const coupleUsers = allUsers.filter(u => isCoupleMember(u, coupleConfig));
      if (coupleUsers.length > 0) {
        targetUserIds = Array.from(new Set(coupleUsers.map(u => u.id)));
      }
      // Build dynamic label
      const name1 = coupleUsers[0]?.user_metadata?.username || coupleConfig.partner1_email.split('@')[0];
      const name2 = coupleUsers[1]?.user_metadata?.username || coupleConfig.partner2_email.split('@')[0];
      coupleLabel = `Paket Contribution Couple: ${name1} & ${name2}`;
    }
  }

  const filterParam = targetUserIds.length > 1
    ? `user_id=in.(${targetUserIds.join(',')})`
    : `user_id=eq.${userId}`;

  const res = await fetch(`${su}/rest/v1/contributions?${filterParam}&order=created_at.desc`, {
    headers: { 'apikey': sk, 'Authorization': `Bearer ${sk}` }
  });
  const data = await res.json();
  const list = Array.isArray(data) ? data : [];
  const total = list.reduce((sum, c) => sum + (c.points || 0), 0);
  return {
    total_points: total,
    count: list.length,
    is_couple: isCoupleUser,
    couple_package: coupleLabel,
    contributions: list
  };
}

export async function contributionsRecord(params, adminEmail, su, sk) {
  let targetUserId = params.user_id;
  if (!targetUserId && params.user_email) {
    const usersRes = await fetch(`${su}/auth/v1/admin/users?per_page=1000`, {
      headers: { 'apikey': sk, 'Authorization': `Bearer ${sk}` }
    });
    if (usersRes.ok) {
      const { users } = await usersRes.json();
      const u = (users || []).find(x => x.email === params.user_email);
      if (u) targetUserId = u.id;
    }
  }
  if (!targetUserId) throw err400('Missing or invalid target user (provide valid user_id or user_email)');
  const points = Number(params.points) || 1;
  await recordContribution(targetUserId, points, params.task_id || null, params.type || 'mcp_contribution', su, sk);
  await logAction(adminEmail, 'mcp_record_contribution', { targetUserId, points, type: params.type, taskId: params.task_id }, su, sk);
  return { success: true, user_id: targetUserId, points_awarded: points };
}

export async function contributionsAwardBatch(params, adminEmail, su, sk) {
  const points = Number(params.points);
  if (isNaN(points) || points === 0) throw err400('Valid numeric params.points is required (e.g. 5, 10)');
  const contribType = params.type || 'batch_award';
  const taskId = params.task_id || null;
  const excludeBanned = params.exclude_banned !== false;
  const divisionId = params.division_id ? String(params.division_id).toLowerCase().trim() : null;

  let targetUsers = [];

  if (Array.isArray(params.users) && params.users.length > 0) {
    const usersRes = await fetch(`${su}/auth/v1/admin/users?per_page=1000`, {
      headers: { 'apikey': sk, 'Authorization': `Bearer ${sk}` }
    });
    if (!usersRes.ok) throw new Error('Failed to fetch users: ' + await usersRes.text());
    const { users } = await usersRes.json();
    const emailMap = new Map((users || []).map(u => [(u.email || '').toLowerCase().trim(), u]));
    const idMap = new Map((users || []).map(u => [u.id, u]));

    for (const uItem of params.users) {
      if (typeof uItem === 'string') {
        const str = uItem.trim();
        const matched = idMap.get(str) || emailMap.get(str.toLowerCase());
        if (matched) {
          targetUsers.push({ userId: matched.id, email: matched.email, points });
        }
      } else if (typeof uItem === 'object' && uItem !== null) {
        const uid = uItem.user_id || '';
        const uemail = (uItem.user_email || uItem.email || '').trim().toLowerCase();
        const matched = (uid ? idMap.get(uid) : null) || (uemail ? emailMap.get(uemail) : null);
        if (matched) {
          const uPoints = Number(uItem.points) || points;
          targetUsers.push({ userId: matched.id, email: matched.email, points: uPoints });
        }
      }
    }
  } else {
    const usersRes = await fetch(`${su}/auth/v1/admin/users?per_page=1000`, {
      headers: { 'apikey': sk, 'Authorization': `Bearer ${sk}` }
    });
    if (!usersRes.ok) throw new Error('Failed to fetch users: ' + await usersRes.text());
    const { users } = await usersRes.json();
    let filteredUsers = users || [];

    if (excludeBanned) {
      filteredUsers = filteredUsers.filter(u => !(u.banned_until || (u.app_metadata && u.app_metadata.banned)));
    }

    if (divisionId) {
      const divRes = await fetch(`${su}/rest/v1/division_members?division_id=eq.${encodeURIComponent(divisionId)}&select=user_id`, {
        headers: { 'apikey': sk, 'Authorization': `Bearer ${sk}` }
      });
      const divRows = divRes.ok ? await divRes.json() : [];
      const memberSet = new Set((divRows || []).map(d => d.user_id));
      filteredUsers = filteredUsers.filter(u => memberSet.has(u.id));
    }

    targetUsers = filteredUsers.map(u => ({ userId: u.id, email: u.email, points }));
  }

  if (targetUsers.length === 0) {
    return {
      success: true,
      message: 'No matching users found to award points',
      total_users_awarded: 0,
      total_points_awarded: 0
    };
  }

  const records = targetUsers.map(t => {
    const row = {
      user_id: t.userId,
      points: t.points,
      type: contribType
    };
    if (taskId) row.task_id = taskId;
    return row;
  });

  const CHUNK_SIZE = 100;
  let insertedCount = 0;
  let totalPoints = 0;

  for (let i = 0; i < records.length; i += CHUNK_SIZE) {
    const chunk = records.slice(i, i + CHUNK_SIZE);
    const res = await fetch(`${su}/rest/v1/contributions`, {
      method: 'POST',
      headers: {
        'apikey': sk,
        'Authorization': `Bearer ${sk}`,
        'Content-Type': 'application/json',
        'Prefer': 'return=minimal'
      },
      body: JSON.stringify(chunk)
    });
    if (!res.ok) {
      const errTxt = await res.text();
      throw new Error(`Failed to batch record contributions: ${errTxt}`);
    }
    insertedCount += chunk.length;
    totalPoints += chunk.reduce((sum, r) => sum + r.points, 0);
  }

  await logAction(adminEmail, 'mcp_batch_award_points', {
    awarded_count: insertedCount,
    total_points: totalPoints,
    points_each: points,
    type: contribType,
    division_id: divisionId || 'all'
  }, su, sk);

  return {
    success: true,
    message: `Successfully awarded points to ${insertedCount} users (${totalPoints} total points)`,
    total_users_awarded: insertedCount,
    points_each: points,
    total_points_awarded: totalPoints,
    type: contribType,
    division: divisionId || 'all'
  };
}

// ═══════════════════════════════════════════════════════════════
// REVIEW HANDLERS
// ═══════════════════════════════════════════════════════════════

// Tool definitions, in the order they appear in tools/list (see tools/index.js).
export function definitions() {
  return [
    { name: 'contributions_leaderboard', description: 'Get the contribution points leaderboard', inputSchema: { type: 'object', properties: {} } },
    { name: 'contributions_my', description: 'Get your own contribution history and total points', inputSchema: { type: 'object', properties: {} } },
    { name: 'contributions_record', description: 'Manually award or record contribution points for a user (Management/Admin only). Automatically routes to batch award if all_users: true or users array passed.', inputSchema: { type: 'object', properties: { user_id: { type: 'string', description: 'Target user UUID (or "all")' }, user_email: { type: 'string', description: 'Target user email' }, points: { type: 'number', description: 'Points to award (e.g. 1, 2, 5)' }, all_users: { type: 'boolean', description: 'Set true to award to all users' }, users: { type: 'array', description: 'Array of users to award in batch' }, type: { type: 'string', description: 'Contribution type or description' }, task_id: { type: 'string', description: 'Optional task UUID' } }, required: ['points'] } },
    { name: 'contributions_award_batch', description: 'Award contribution points in batch to all users, a specific division, or a list of users (Management/Admin only). Uses optimized database batch insertion.', inputSchema: { type: 'object', properties: { points: { type: 'number', description: 'Points to award to each user (e.g. 5, 10, 50)' }, all_users: { type: 'boolean', description: 'If true (default if users omitted), award to all registered users' }, division_id: { type: 'string', enum: ['management', 'development', 'review'], description: 'Optional division filter when awarding to all users' }, exclude_banned: { type: 'boolean', description: 'If true (default), exclude banned users' }, users: { type: 'array', description: 'Optional explicit list of target user IDs, emails, or { user_id, user_email, points } objects', items: { anyOf: [{ type: 'string' }, { type: 'object', properties: { user_id: { type: 'string' }, user_email: { type: 'string' }, points: { type: 'number' } } }] } }, type: { type: 'string', description: 'Contribution category/reason (default: "batch_award")' }, task_id: { type: 'string', description: 'Optional task UUID' } }, required: ['points'] } },
  ];
}

// Handles this module's tool calls. Returns NOT_HANDLED when m is not one of them.
export async function route(m, params, ctx) {
  const { auth, roles, su, sk } = ctx;
  if (m === 'contributions_leaderboard') return contributionsLeaderboard(su, sk);
  if (m === 'contributions_my') return contributionsMy(auth.userId, su, sk);
  if (m === 'contributions_award_batch' || m === 'contributions_batch_award' || m === 'contributions_award_all') {
    if (!roles.isManagement && !roles.isAdmin && !roles.isSuperAdmin) throw err403('Management or Admin only');
    return contributionsAwardBatch(params, auth.email, su, sk);
  }
  if (m === 'contributions_record') {
    if (!roles.isManagement && !roles.isAdmin && !roles.isSuperAdmin) throw err403('Management or Admin only');
    if (params.all_users === true || params.all === true || params.user_id === 'all' || Array.isArray(params.users)) {
      return contributionsAwardBatch(params, auth.email, su, sk);
    }
    return contributionsRecord(params, auth.email, su, sk);
  }
  return NOT_HANDLED;
}
