// Division tools.

import { NOT_HANDLED, logAction } from '../common.js';
import { err400, err403 } from '../validate.js';

export async function divisionsList(su, sk) {
  const divRes = await fetch(`${su}/rest/v1/divisions?select=*`, {
    headers: { 'apikey': sk, 'Authorization': `Bearer ${sk}` }
  });
  const divs = await divRes.json();

  const sbUsersRes = await fetch(`${su}/auth/v1/admin/users?page=1&per_page=1000`, {
    headers: { 'apikey': sk, 'Authorization': `Bearer ${sk}` }
  });
  let allUsers = [];
  if (sbUsersRes.ok) {
    try {
      const usersData = await sbUsersRes.json();
      allUsers = usersData.users || [];
    } catch(e) {}
  }

  const memResDirect = await fetch(`${su}/rest/v1/division_members?select=division_id,user_id,whatsapp`, {
    headers: { 'apikey': sk, 'Authorization': `Bearer ${sk}` }
  });
  const mems = await memResDirect.json();

  const stats = divs.map(d => {
    const divisionMems = mems.filter(m => m.division_id === d.id);
    const membersList = divisionMems.map(m => {
      const u = allUsers.find(au => au.id === m.user_id);
      const email = u ? u.email : 'Unknown User';
      const username = u?.user_metadata?.username || (u ? u.email.split('@')[0] : 'Unknown');
      return { user_id: m.user_id, email, username, whatsapp: m.whatsapp || '' };
    });
    return {
      ...d,
      member_count: divisionMems.length,
      members: membersList
    };
  });
  return { divisions: stats };
}

export async function divisionsGetMembers(divisionId, su, sk) {
  const allDivs = await divisionsList(su, sk);
  if (!divisionId) return allDivs;
  const found = allDivs.divisions.find(d => d.id === divisionId);
  return { division_id: divisionId, members: found ? found.members : [], member_count: found ? found.member_count : 0 };
}

export async function divisionsMyDivision(userId, su, sk) {
  const res = await fetch(`${su}/rest/v1/division_members?user_id=eq.${userId}&select=division_id,whatsapp`, {
    headers: { 'apikey': sk, 'Authorization': `Bearer ${sk}` }
  });
  const data = await res.json();
  return { division: data.length > 0 ? data[0] : null };
}

// ═══════════════════════════════════════════════════════════════
// USERS HANDLERS
// ═══════════════════════════════════════════════════════════════

export async function divisionsAddMember(userId, divisionId, whatsapp, adminEmail, su, sk) {
  const res = await fetch(`${su}/rest/v1/division_members`, {
    method: 'POST',
    headers: { 'apikey': sk, 'Authorization': `Bearer ${sk}`, 'Content-Type': 'application/json', 'Prefer': 'resolution=merge-duplicates' },
    body: JSON.stringify({ user_id: userId, division_id: divisionId, whatsapp })
  });
  if (!res.ok) throw new Error('Failed to add division member: ' + await res.text());
  await logAction(adminEmail, 'mcp_add_division_member', { userId, divisionId }, su, sk);
  return { success: true, userId, divisionId };
}

export async function divisionsRemoveMember(userId, divisionId, adminEmail, su, sk) {
  const res = await fetch(`${su}/rest/v1/division_members?user_id=eq.${userId}&division_id=eq.${divisionId}`, {
    method: 'DELETE',
    headers: { 'apikey': sk, 'Authorization': `Bearer ${sk}` }
  });
  if (!res.ok) throw new Error('Failed to remove division member: ' + await res.text());
  await logAction(adminEmail, 'mcp_remove_division_member', { userId, divisionId }, su, sk);
  return { success: true, userId, divisionId };
}

export async function divisionsJoin(userId, divisionId, whatsapp, su, sk) {
  const res = await fetch(`${su}/rest/v1/division_members`, {
    method: 'POST',
    headers: { 'apikey': sk, 'Authorization': `Bearer ${sk}`, 'Content-Type': 'application/json', 'Prefer': 'resolution=merge-duplicates' },
    body: JSON.stringify({ user_id: userId, division_id: divisionId, whatsapp })
  });
  if (!res.ok) throw new Error('Failed to join division: ' + await res.text());
  return { success: true, divisionId };
}

export async function divisionsUpdateWhatsapp(userId, whatsapp, su, sk) {
  const res = await fetch(`${su}/rest/v1/division_members?user_id=eq.${userId}`, {
    method: 'PATCH',
    headers: { 'apikey': sk, 'Authorization': `Bearer ${sk}`, 'Content-Type': 'application/json' },
    body: JSON.stringify({ whatsapp })
  });
  if (!res.ok) throw new Error('Failed to update whatsapp: ' + await res.text());
  return { success: true, whatsapp };
}

// ═══════════════════════════════════════════════════════════════
// COVER & DOCS HANDLERS
// ═══════════════════════════════════════════════════════════════

// Tool definitions, in the order they appear in tools/list (see tools/index.js).
export function definitions() {
  return [
    { name: 'divisions_list', description: 'List all organization divisions', inputSchema: { type: 'object', properties: {} } },
    { name: 'divisions_my', description: 'Get your division membership', inputSchema: { type: 'object', properties: {} } },
    { name: 'divisions_add_member', description: 'Assign a user to an organization division (Admin only)', inputSchema: { type: 'object', properties: { user_id: { type: 'string' }, division_id: { type: 'string', enum: ['management','development','review'] }, whatsapp: { type: 'string' } }, required: ['user_id', 'division_id'] } },
    { name: 'divisions_remove_member', description: 'Remove a user from an organization division (Admin only)', inputSchema: { type: 'object', properties: { user_id: { type: 'string' }, division_id: { type: 'string' } }, required: ['user_id', 'division_id'] } },
    { name: 'divisions_join', description: 'Join an organization division', inputSchema: { type: 'object', properties: { division_id: { type: 'string', enum: ['management','development','review'] }, whatsapp: { type: 'string' } }, required: ['division_id'] } },
    { name: 'divisions_update_whatsapp', description: 'Update your WhatsApp contact info', inputSchema: { type: 'object', properties: { whatsapp: { type: 'string' } }, required: ['whatsapp'] } },
    { name: 'divisions_get_members', description: 'Get detailed member list of a specific division (or all divisions)', inputSchema: { type: 'object', properties: { division_id: { type: 'string' } } } },
  ];
}

// Handles this module's tool calls. Returns NOT_HANDLED when m is not one of them.
export async function route(m, params, ctx) {
  const { auth, roles, su, sk } = ctx;
  if (m === 'divisions_list') {
    if (!roles.hasDivision && !roles.isAdmin) throw err403('Division membership required');
    return divisionsList(su, sk);
  }
  if (m === 'divisions_my') return divisionsMyDivision(auth.userId, su, sk);
  if (m === 'divisions_join') {
    if (!params.division_id) throw err400('Missing params.division_id');
    if (String(params.division_id).toLowerCase() !== 'development' && !roles.isAdmin) {
      throw err403('Management and Review divisions are assigned by an admin. Only "development" can be self-joined.');
    }
    return divisionsJoin(auth.userId, params.division_id, params.whatsapp || '', su, sk);
  }
  if (m === 'divisions_update_whatsapp') {
    if (!params.whatsapp) throw err400('Missing params.whatsapp');
    return divisionsUpdateWhatsapp(auth.userId, params.whatsapp, su, sk);
  }
  if (m === 'divisions_get_members') {
    if (!roles.hasDivision && !roles.isAdmin) throw err403('Division membership required');
    return divisionsGetMembers(params.division_id, su, sk);
  }
  if (m === 'divisions_add_member') {
    if (!roles.isAdmin) throw err403('Admin only');
    if (!params.user_id || !params.division_id) throw err400('Missing params.user_id or params.division_id');
    return divisionsAddMember(params.user_id, params.division_id, params.whatsapp || '', auth.email, su, sk);
  }
  if (m === 'divisions_remove_member') {
    if (!roles.isAdmin) throw err403('Admin only');
    if (!params.user_id || !params.division_id) throw err400('Missing params.user_id or params.division_id');
    return divisionsRemoveMember(params.user_id, params.division_id, auth.email, su, sk);
  }
  return NOT_HANDLED;
}
