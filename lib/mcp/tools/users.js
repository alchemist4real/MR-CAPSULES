// User administration and device tools.

import { NOT_HANDLED, logAction } from '../common.js';
import { err400, err403 } from '../validate.js';

// Same rule as the admin dashboard (api/admin.js): only the SuperAdmin may act on an admin's or the
// SuperAdmin's account. Call it when the caller is not the SuperAdmin; returns the target user.
export async function assertNotProtectedTarget(targetId, superAdminEmail, su, sk) {
  const targetRes = await fetch(`${su}/auth/v1/admin/users/${encodeURIComponent(targetId)}`, {
    headers: { 'apikey': sk, 'Authorization': `Bearer ${sk}` }
  });
  if (!targetRes.ok) throw err400('User not found. Provide a valid user_id or email.');
  const target = await targetRes.json();
  const targetEmail = target.email || '';
  if (superAdminEmail && targetEmail === superAdminEmail) throw err403('Only SuperAdmin can manage this account');
  const roleRes = await fetch(`${su}/rest/v1/user_roles?identifier=eq.${encodeURIComponent(targetEmail)}&select=role`, {
    headers: { 'apikey': sk, 'Authorization': `Bearer ${sk}` }
  });
  const roles = roleRes.ok ? await roleRes.json() : [];
  if (!roleRes.ok || (Array.isArray(roles) && roles.some(r => r.role === 'admin'))) {
    throw err403('Only SuperAdmin can manage an admin account');
  }
  return target;
}

export async function usersResetPassword(userId, email, newPassword, adminEmail, su, sk, opts = {}) {
  const { isSuperAdmin = false, superAdminEmail = '' } = opts;
  if (!newPassword || newPassword.length < 6) throw err400('Password must be at least 6 characters');

  // Resolve target user by ID or email
  let targetId = userId;
  let targetEmail = email;
  if (!targetId && email) {
    const listRes = await fetch(`${su}/auth/v1/admin/users?per_page=1000`, {
      headers: { 'apikey': sk, 'Authorization': `Bearer ${sk}` }
    });
    if (listRes.ok) {
      const data = await listRes.json();
      const found = (data.users || []).find(u =>
        (u.email && u.email.toLowerCase() === email.trim().toLowerCase())
      );
      if (found) { targetId = found.id; targetEmail = found.email; }
    }
  }
  if (!targetId) throw err400('User not found. Provide a valid user_id or email.');

  if (!isSuperAdmin) {
    const target = await assertNotProtectedTarget(targetId, superAdminEmail, su, sk);
    targetEmail = target.email || targetEmail;
  }

  const res = await fetch(`${su}/auth/v1/admin/users/${encodeURIComponent(targetId)}`, {
    method: 'PUT',
    headers: { 'apikey': sk, 'Authorization': `Bearer ${sk}`, 'Content-Type': 'application/json' },
    body: JSON.stringify({ password: newPassword })
  });
  if (!res.ok) throw new Error('Failed to reset password: ' + await res.text());
  await logAction(adminEmail, 'mcp_reset_user_password', { targetUserId: targetId, targetEmail }, su, sk);
  return { success: true, message: `Password for ${targetEmail || targetId} updated successfully`, user_id: targetId };
}

export async function usersList(paramsOrSu, suOrSk, skOptional, superadminEmailOptional) {
  let params = {}, su, sk, superadminEmail;
  if (typeof paramsOrSu === 'object' && paramsOrSu !== null) {
    params = paramsOrSu;
    su = suOrSk;
    sk = skOptional;
    superadminEmail = superadminEmailOptional;
  } else {
    su = paramsOrSu;
    sk = suOrSk;
    superadminEmail = skOptional;
  }

  const listRes = await fetch(`${su}/auth/v1/admin/users?per_page=1000`, {
    headers: { 'apikey': sk, 'Authorization': `Bearer ${sk}` }
  });
  if (!listRes.ok) throw new Error('Failed to list users: ' + await listRes.text());
  const data = await listRes.json();

  const [divsRes, rolesRes] = await Promise.all([
    fetch(`${su}/rest/v1/division_members?select=user_id,division_id,whatsapp`, {
      headers: { 'apikey': sk, 'Authorization': `Bearer ${sk}` }
    }),
    fetch(`${su}/rest/v1/user_roles?select=identifier,role`, {
      headers: { 'apikey': sk, 'Authorization': `Bearer ${sk}` }
    })
  ]);

  const divs = divsRes.ok ? await divsRes.json() : [];
  const roleList = rolesRes.ok ? await rolesRes.json() : [];
  const divMap = new Map((divs || []).map(d => [d.user_id, d]));
  const adminSet = new Set((roleList || []).filter(r => r.role === 'admin').map(r => (r.identifier || '').toLowerCase()));

  const search = (params.search || params.query || '').toLowerCase().trim();
  const filterDivision = params.division ? String(params.division).toLowerCase().trim() : null;
  const filterRole = params.role ? String(params.role).toLowerCase().trim() : null;
  const filterBanned = params.banned !== undefined ? (params.banned === true || params.banned === 'true') : null;
  const compact = params.compact !== false; // default true for token efficiency

  let users = (data.users || []).map(u => {
    const email = (u.email || '').toLowerCase();
    const divInfo = divMap.get(u.id);
    const isUserAdmin = adminSet.has(email) || (superadminEmail && email === superadminEmail.toLowerCase());
    const isSuper = superadminEmail && email === superadminEmail.toLowerCase();
    const isBanned = !!(u.banned_until || (u.app_metadata && u.app_metadata.banned));

    return {
      id: u.id,
      email: u.email || '',
      full_name: (u.user_metadata && (u.user_metadata.full_name || u.user_metadata.name)) || '',
      username: (u.user_metadata && u.user_metadata.username) || '',
      whatsapp: divInfo?.whatsapp || (u.user_metadata && u.user_metadata.whatsapp) || '',
      division: divInfo?.division_id || 'none',
      is_admin: isUserAdmin,
      is_superadmin: isSuper,
      banned: isBanned,
      created_at: u.created_at,
      last_sign_in_at: u.last_sign_in_at
    };
  });

  if (search) {
    users = users.filter(u =>
      u.email.toLowerCase().includes(search) ||
      u.full_name.toLowerCase().includes(search) ||
      u.username.toLowerCase().includes(search) ||
      u.whatsapp.toLowerCase().includes(search) ||
      u.division.toLowerCase().includes(search)
    );
  }

  if (filterDivision) {
    users = users.filter(u => u.division.toLowerCase() === filterDivision);
  }

  if (filterRole === 'admin') {
    users = users.filter(u => u.is_admin);
  } else if (filterRole === 'superadmin') {
    users = users.filter(u => u.is_superadmin);
  } else if (filterRole === 'user') {
    users = users.filter(u => !u.is_admin && !u.is_superadmin);
  }

  if (filterBanned !== null) {
    users = users.filter(u => u.banned === filterBanned);
  }

  const totalMatched = users.length;
  const offset = Math.max(0, parseInt(params.offset) || 0);
  const limit = Math.min(100, Math.max(1, parseInt(params.limit) || 25));
  const paginated = users.slice(offset, offset + limit);

  const finalUsers = compact ? paginated.map(u => ({
    id: u.id,
    email: u.email,
    full_name: u.full_name,
    username: u.username,
    division: u.division,
    is_admin: u.is_admin,
    banned: u.banned
  })) : paginated;

  return {
    success: true,
    total: totalMatched,
    count: finalUsers.length,
    offset,
    limit,
    compact,
    users: finalUsers
  };
}

export async function usersBan(userId, banned, adminEmail, su, sk) {
  if (!userId) throw err400('Missing userId');
  const payload = banned
    ? { banned_until: '2999-12-31T23:59:59Z', app_metadata: { banned: true } }
    : { banned_until: null, app_metadata: { banned: false } };
  const res = await fetch(`${su}/auth/v1/admin/users/${encodeURIComponent(userId)}`, {
    method: 'PUT',
    headers: { 'apikey': sk, 'Authorization': `Bearer ${sk}`, 'Content-Type': 'application/json' },
    body: JSON.stringify(payload)
  });
  if (!res.ok) throw new Error('Failed to ' + (banned ? 'ban' : 'unban') + ' user: ' + await res.text());
  await logAction(adminEmail, banned ? 'mcp_ban_user' : 'mcp_unban_user', { targetUserId: userId }, su, sk);
  return { success: true, user_id: userId, banned };
}

export async function usersDelete(userId, su, sk) {
  if (!userId) throw err400('Missing userId');
  const res = await fetch(`${su}/auth/v1/admin/users/${encodeURIComponent(userId)}`, {
    method: 'DELETE',
    headers: { 'apikey': sk, 'Authorization': `Bearer ${sk}` }
  });
  if (!res.ok) throw new Error('Failed to delete user: ' + await res.text());
  return { success: true, user_id: userId, message: 'User deleted successfully' };
}

export async function usersAddAdmin(targetEmail, adminEmail, su, sk) {
  const res = await fetch(`${su}/rest/v1/user_roles`, {
    method: 'POST',
    headers: { 'apikey': sk, 'Authorization': `Bearer ${sk}`, 'Content-Type': 'application/json', 'Prefer': 'resolution=merge-duplicates' },
    body: JSON.stringify({ identifier: targetEmail.trim(), role: 'admin' })
  });
  if (!res.ok) throw new Error('Failed to add admin: ' + await res.text());
  await logAction(adminEmail, 'mcp_add_admin', { targetEmail }, su, sk);
  return { success: true, email: targetEmail };
}

export async function usersRemoveAdmin(targetEmail, adminEmail, su, sk) {
  const encEmail = encodeURIComponent(targetEmail.trim());
  const res = await fetch(`${su}/rest/v1/user_roles?identifier=eq.${encEmail}`, {
    method: 'DELETE',
    headers: { 'apikey': sk, 'Authorization': `Bearer ${sk}` }
  });
  if (!res.ok) throw new Error('Failed to remove admin: ' + await res.text());
  await logAction(adminEmail, 'mcp_remove_admin', { targetEmail }, su, sk);
  return { success: true, email: targetEmail };
}

export async function usersRemoveDevice(userId, deviceId, adminEmail, su, sk, opts = {}) {
  const { checkTarget = false, superAdminEmail = '' } = opts;
  const encUserId = encodeURIComponent(String(userId));
  if (checkTarget) await assertNotProtectedTarget(userId, superAdminEmail, su, sk);

  await fetch(`${su}/rest/v1/user_devices?user_id=eq.${encUserId}&device_id=eq.${encodeURIComponent(deviceId)}`, {
    method: 'DELETE',
    headers: { 'apikey': sk, 'Authorization': `Bearer ${sk}` }
  });

  const getSbRes = await fetch(`${su}/auth/v1/admin/users/${encUserId}`, {
    headers: { 'apikey': sk, 'Authorization': `Bearer ${sk}` }
  });
  if (getSbRes.ok) {
    const userData = await getSbRes.json();
    const userMeta = userData.user_metadata || {};
    let devices = Array.isArray(userMeta.devices) ? userMeta.devices : [];
    devices = devices.filter(d => d.id !== deviceId);

    await fetch(`${su}/auth/v1/admin/users/${encUserId}`, {
      method: 'PUT',
      headers: { 'apikey': sk, 'Authorization': `Bearer ${sk}`, 'Content-Type': 'application/json' },
      body: JSON.stringify({ user_metadata: { ...userMeta, devices } })
    });
  }

  await logAction(adminEmail, 'mcp_remove_user_device', { userId, deviceId }, su, sk);
  return { success: true, userId, deviceId };
}

export async function usersBlockDevice(deviceId, banned, adminEmail, su, sk) {
  const getRes = await fetch(`${su}/rest/v1/app_settings?limit=1`, {
    headers: { 'apikey': sk, 'Authorization': `Bearer ${sk}` }
  });
  const [cfg] = await getRes.json();
  let bannedDevs = cfg.banned_devices || [];

  if (banned) {
    if (!bannedDevs.includes(deviceId)) bannedDevs.push(deviceId);
  } else {
    bannedDevs = bannedDevs.filter(id => id !== deviceId);
  }

  const res = await fetch(`${su}/rest/v1/app_settings?id=eq.${cfg.id}`, {
    method: 'PATCH',
    headers: { 'apikey': sk, 'Authorization': `Bearer ${sk}`, 'Content-Type': 'application/json' },
    body: JSON.stringify({ banned_devices: bannedDevs })
  });
  if (!res.ok) throw new Error('Failed to block/unblock device');

  await logAction(adminEmail, banned ? 'mcp_block_device' : 'mcp_unblock_device', { deviceId }, su, sk);
  return { success: true, deviceId, banned };
}

// Tool definitions, in the order they appear in tools/list (see tools/index.js).
export function definitions() {
  return [
    { name: 'users_list', description: 'List or search users with division, role and ban filters; compact by default (Admin only).', inputSchema: { type: 'object', properties: { search: { type: 'string', description: 'Matches email, name, username, WhatsApp' }, query: { type: 'string', description: 'Alias for search' }, division: { type: 'string', description: 'management, development, review or none' }, role: { type: 'string', enum: ['admin', 'superadmin', 'user'] }, banned: { type: 'boolean' }, limit: { type: 'number', description: 'Default 25, max 100' }, offset: { type: 'number' }, compact: { type: 'boolean', description: 'Default true' } } } },
    { name: 'users_ban', description: 'Ban or unban a user (SuperAdmin only).', inputSchema: { type: 'object', properties: { user_id: { type: 'string' }, banned: { type: 'boolean' } }, required: ['user_id', 'banned'] } },
    { name: 'users_reset_password', description: 'Reset a user password by user_id or email (Admin only).', inputSchema: { type: 'object', properties: { user_id: { type: 'string' }, email: { type: 'string' }, new_password: { type: 'string' } }, required: ['new_password'] } },
    { name: 'users_add_admin', description: 'Grant Admin role (SuperAdmin only).', inputSchema: { type: 'object', properties: { email: { type: 'string' } }, required: ['email'] } },
    { name: 'users_remove_admin', description: 'Revoke Admin role (SuperAdmin only).', inputSchema: { type: 'object', properties: { email: { type: 'string' } }, required: ['email'] } },
    { name: 'users_delete', description: 'Permanently delete a user (SuperAdmin only).', inputSchema: { type: 'object', properties: { user_id: { type: 'string' } }, required: ['user_id'] } },
    { name: 'users_remove_device', description: 'Remove a registered device from an account (yours, or any as Admin).', inputSchema: { type: 'object', properties: { user_id: { type: 'string' }, device_id: { type: 'string' } }, required: ['user_id', 'device_id'] } },
    { name: 'users_block_device', description: 'Block or unblock a device ID globally (Admin only).', inputSchema: { type: 'object', properties: { device_id: { type: 'string' }, banned: { type: 'boolean' } }, required: ['device_id', 'banned'] } },
  ];
}

// Handles this module's tool calls. Returns NOT_HANDLED when m is not one of them.
export async function route(m, params, ctx) {
  const { auth, roles, su, sk, SUPERADMIN_EMAIL } = ctx;
  if (m === 'users_remove_device') {
    if (!params.user_id || !params.device_id) throw err400('Missing params.user_id or params.device_id');
    const isSelf = auth.userId === params.user_id;
    if (!isSelf && !roles.isAdmin) throw err403('Admin or account owner required');
    return usersRemoveDevice(params.user_id, params.device_id, auth.email, su, sk, {
      checkTarget: !isSelf && !roles.isSuperAdmin,
      superAdminEmail: SUPERADMIN_EMAIL || ''
    });
  }
  if (m === 'users_block_device') {
    if (!roles.isAdmin) throw err403('Admin only');
    if (!params.device_id || params.banned === undefined) throw err400('Missing params.device_id or params.banned');
    return usersBlockDevice(params.device_id, params.banned, auth.email, su, sk);
  }
  if (m === 'users_list') {
    if (!roles.isAdmin && !roles.isSuperAdmin) throw err403('Admin or SuperAdmin only');
    return usersList(params, su, sk, SUPERADMIN_EMAIL);
  }
  if (m === 'users_ban') {
    if (!roles.isSuperAdmin) throw err403('SuperAdmin only');
    if (!params.user_id || params.banned === undefined) throw err400('Missing params.user_id or params.banned');
    return usersBan(params.user_id, params.banned, auth.email, su, sk);
  }
  if (m === 'users_reset_password') {
    if (!roles.isAdmin && !roles.isSuperAdmin) throw err403('Admin only');
    if (!params.new_password) throw err400('Missing params.new_password');
    return usersResetPassword(params.user_id, params.email, params.new_password, auth.email, su, sk, {
      isSuperAdmin: !!roles.isSuperAdmin,
      superAdminEmail: SUPERADMIN_EMAIL || ''
    });
  }
  if (m === 'users_delete') {
    if (!roles.isSuperAdmin) throw err403('SuperAdmin only');
    if (!params.user_id) throw err400('Missing params.user_id');
    return usersDelete(params.user_id, su, sk);
  }
  if (m === 'users_add_admin') {
    if (!roles.isSuperAdmin) throw err403('SuperAdmin only');
    if (!params.email) throw err400('Missing params.email');
    return usersAddAdmin(params.email, auth.email, su, sk);
  }
  if (m === 'users_remove_admin') {
    if (!roles.isSuperAdmin) throw err403('SuperAdmin only');
    if (!params.email) throw err400('Missing params.email');
    return usersRemoveAdmin(params.email, auth.email, su, sk);
  }
  return NOT_HANDLED;
}
