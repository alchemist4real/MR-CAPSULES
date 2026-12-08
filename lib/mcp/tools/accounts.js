// Account manager and user creation tools.

import { NOT_HANDLED, logAction } from '../common.js';
import { usersAddAdmin, usersBan, usersDelete, usersList, usersRemoveAdmin } from './users.js';
import { err400, err403 } from '../validate.js';

export async function usersCreateBatch(params, auth, roles, su, sk, superadminEmail) {
  if (!roles.isAdmin && !roles.isSuperAdmin) throw err403('Admin or SuperAdmin only');
  const rawUsers = Array.isArray(params.users) ? params.users : [];
  if (rawUsers.length === 0) throw err400('params.users must be a non-empty array of user objects');

  const defaultPassword = params.default_password || '';
  const defaultDivision = params.default_division ? String(params.default_division).toLowerCase().trim() : null;
  const stopOnError = params.stop_on_error === true;

  const existingRes = await fetch(`${su}/auth/v1/admin/users?per_page=1000`, {
    headers: { 'apikey': sk, 'Authorization': `Bearer ${sk}` }
  });
  const existingUsers = existingRes.ok ? (await existingRes.json()).users || [] : [];
  const existingEmailSet = new Set(existingUsers.map(u => (u.email || '').toLowerCase().trim()));
  const seenInBatch = new Set();

  const created = [];
  const failed = [];

  for (let idx = 0; idx < rawUsers.length; idx++) {
    const u = rawUsers[idx];
    const email = (u.email || '').trim().toLowerCase();
    const password = u.password || defaultPassword;
    const fullName = (u.full_name || u.name || '').trim();
    const username = (u.username || (email ? email.split('@')[0] : '')).trim();
    const whatsapp = (u.whatsapp || '').trim();
    const division = (u.division_id || u.division || defaultDivision || '').toLowerCase().trim();
    const isAdmin = u.is_admin === true;

    if (!email || !email.includes('@')) {
      failed.push({ index: idx, email, error: 'Invalid or missing email' });
      if (stopOnError) break;
      continue;
    }
    if (!password || password.length < 6) {
      failed.push({ index: idx, email, error: 'Password must be at least 6 characters' });
      if (stopOnError) break;
      continue;
    }
    if (existingEmailSet.has(email) || seenInBatch.has(email)) {
      failed.push({ index: idx, email, error: `User with email "${email}" already exists` });
      if (stopOnError) break;
      continue;
    }
    seenInBatch.add(email);

    const payload = {
      email,
      password,
      email_confirm: true,
      user_metadata: {
        full_name: fullName || username,
        username: username,
        whatsapp: whatsapp,
        email: email
      },
      app_metadata: {
        provider: 'email',
        providers: ['email'],
        banned: false
      }
    };

    try {
      const createRes = await fetch(`${su}/auth/v1/admin/users`, {
        method: 'POST',
        headers: {
          'apikey': sk,
          'Authorization': `Bearer ${sk}`,
          'Content-Type': 'application/json'
        },
        body: JSON.stringify(payload)
      });

      if (!createRes.ok) {
        const errText = await createRes.text();
        failed.push({ index: idx, email, error: `Supabase Auth error: ${errText}` });
        if (stopOnError) break;
        continue;
      }

      const createdUser = await createRes.json();
      const newUserId = createdUser.id;
      existingEmailSet.add(email);

      let assignedDiv = null;
      if (['management', 'development', 'review'].includes(division)) {
        await fetch(`${su}/rest/v1/division_members`, {
          method: 'POST',
          headers: { 'apikey': sk, 'Authorization': `Bearer ${sk}`, 'Content-Type': 'application/json', 'Prefer': 'resolution=merge-duplicates' },
          body: JSON.stringify({ user_id: newUserId, division_id: division, whatsapp: whatsapp })
        });
        assignedDiv = division;
      }

      let adminAssigned = false;
      if (isAdmin) {
        if (roles.isSuperAdmin) {
          await fetch(`${su}/rest/v1/user_roles`, {
            method: 'POST',
            headers: { 'apikey': sk, 'Authorization': `Bearer ${sk}`, 'Content-Type': 'application/json', 'Prefer': 'resolution=merge-duplicates' },
            body: JSON.stringify({ identifier: email, role: 'admin' })
          });
          adminAssigned = true;
        }
      }

      created.push({
        id: newUserId,
        email,
        full_name: fullName || username,
        username,
        division: assignedDiv || 'none',
        is_admin: adminAssigned
      });
    } catch (err) {
      failed.push({ index: idx, email, error: err.message });
      if (stopOnError) break;
    }
  }

  await logAction(auth.email, 'mcp_batch_create_users', {
    total_requested: rawUsers.length,
    created_count: created.length,
    failed_count: failed.length
  }, su, sk);

  return {
    success: true,
    message: `Batch creation finished: ${created.length} accounts created, ${failed.length} failed`,
    total_requested: rawUsers.length,
    created_count: created.length,
    failed_count: failed.length,
    created,
    failed
  };
}

export async function handleAccountManager(params, auth, roles, su, sk, superadminEmail) {
  const action = (params.action || '').toLowerCase().trim();
  if (!action) throw err400('Missing params.action');

  if (action === 'batch_create' || action === 'create_batch') {
    return usersCreateBatch(params, auth, roles, su, sk, superadminEmail);
  }

  // Helper to resolve a target user by ID or Email
  async function resolveTargetUser(idInput, emailInput) {
    if (idInput && String(idInput).includes('-')) {
      const getRes = await fetch(`${su}/auth/v1/admin/users/${idInput}`, {
        headers: { 'apikey': sk, 'Authorization': `Bearer ${sk}` }
      });
      if (getRes.ok) {
        return await getRes.json();
      }
    }
    const targetEmail = (emailInput || (typeof idInput === 'string' && idInput.includes('@') ? idInput : '')).trim().toLowerCase();
    if (targetEmail) {
      const listRes = await fetch(`${su}/auth/v1/admin/users?per_page=1000`, {
        headers: { 'apikey': sk, 'Authorization': `Bearer ${sk}` }
      });
      if (listRes.ok) {
        const data = await listRes.json();
        const found = (data.users || []).find(u =>
          (u.email && u.email.toLowerCase() === targetEmail) ||
          (u.user_metadata && u.user_metadata.email && u.user_metadata.email.toLowerCase() === targetEmail) ||
          (u.user_metadata && u.user_metadata.username && u.user_metadata.username.toLowerCase() === targetEmail)
        );
        if (found) return found;
      }
    }
    return null;
  }

  // 1. ACTION: CREATE
  if (action === 'create') {
    if (!roles.isAdmin && !roles.isSuperAdmin) throw err403('Admin or SuperAdmin only');
    const email = (params.email || '').trim().toLowerCase();
    const password = params.password;
    if (!email || !email.includes('@')) throw err400('Valid params.email is required');
    if (!password || password.length < 6) throw err400('params.password must be at least 6 characters');

    const fullName = (params.full_name || params.name || '').trim();
    const username = (params.username || email.split('@')[0]).trim();
    const whatsapp = (params.whatsapp || '').trim();

    // Check if user already exists
    const existing = await resolveTargetUser(null, email);
    if (existing) {
      throw err400(`A user with email "${email}" already exists (ID: ${existing.id})`);
    }

    const createPayload = {
      email: email,
      password: password,
      email_confirm: true,
      user_metadata: {
        full_name: fullName || username,
        username: username,
        whatsapp: whatsapp,
        email: email
      },
      app_metadata: {
        provider: 'email',
        providers: ['email'],
        banned: false
      }
    };

    const createRes = await fetch(`${su}/auth/v1/admin/users`, {
      method: 'POST',
      headers: {
        'apikey': sk,
        'Authorization': `Bearer ${sk}`,
        'Content-Type': 'application/json'
      },
      body: JSON.stringify(createPayload)
    });

    if (!createRes.ok) {
      const errBody = await createRes.text();
      throw new Error('Failed to create user: ' + errBody);
    }

    const createdUser = await createRes.json();
    const createdUserId = createdUser.id;

    // Optional division assignment
    let assignedDivision = null;
    if (params.division_id && ['management', 'development', 'review'].includes(params.division_id.toLowerCase())) {
      const divId = params.division_id.toLowerCase();
      await fetch(`${su}/rest/v1/division_members`, {
        method: 'POST',
        headers: { 'apikey': sk, 'Authorization': `Bearer ${sk}`, 'Content-Type': 'application/json', 'Prefer': 'resolution=merge-duplicates' },
        body: JSON.stringify({ user_id: createdUserId, division_id: divId, whatsapp: whatsapp })
      });
      assignedDivision = divId;
    }

    // Optional admin promotion
    let isAdminSet = false;
    if (params.is_admin === true) {
      if (!roles.isSuperAdmin) throw err403('Only SuperAdmin can grant admin privileges during user creation');
      await fetch(`${su}/rest/v1/user_roles`, {
        method: 'POST',
        headers: { 'apikey': sk, 'Authorization': `Bearer ${sk}`, 'Content-Type': 'application/json', 'Prefer': 'resolution=merge-duplicates' },
        body: JSON.stringify({ identifier: email, role: 'admin' })
      });
      isAdminSet = true;
    }

    await logAction(auth.email, 'mcp_account_create', { targetUserId: createdUserId, email, division: assignedDivision, isAdmin: isAdminSet }, su, sk);

    return {
      success: true,
      message: `Account for ${email} created successfully`,
      user: {
        id: createdUserId,
        email: email,
        full_name: fullName || username,
        username: username,
        whatsapp: whatsapp,
        division: assignedDivision || 'None',
        is_admin: isAdminSet,
        created_at: createdUser.created_at
      }
    };
  }

  // 2. ACTION: GET
  if (action === 'get' || action === 'profile') {
    let target = null;
    if (params.user_id || params.email) {
      target = await resolveTargetUser(params.user_id, params.email);
    } else {
      target = await resolveTargetUser(auth.userId, auth.email);
    }
    if (!target) throw err400('User not found');

    const targetEmail = target.email || '';
    const isSelf = target.id === auth.userId || (targetEmail && targetEmail.toLowerCase() === auth.email?.toLowerCase());
    if (!isSelf && !roles.isAdmin && !roles.isSuperAdmin) {
      throw err403('Admin privileges required to view another user profile');
    }

    // Fetch division
    const divRes = await fetch(`${su}/rest/v1/division_members?user_id=eq.${target.id}&select=division_id,whatsapp`, {
      headers: { 'apikey': sk, 'Authorization': `Bearer ${sk}` }
    });
    const divRows = divRes.ok ? await divRes.json() : [];
    const divId = divRows && divRows.length > 0 ? divRows[0].division_id : 'None';
    const divWa = divRows && divRows.length > 0 ? divRows[0].whatsapp : (target.user_metadata?.whatsapp || '');

    // Fetch admin role
    const roleRes = await fetch(`${su}/rest/v1/user_roles?identifier=eq.${encodeURIComponent(targetEmail)}&select=role`, {
      headers: { 'apikey': sk, 'Authorization': `Bearer ${sk}` }
    });
    const roleRows = roleRes.ok ? await roleRes.json() : [];
    const isTargetAdmin = (roleRows && roleRows.some(r => r.role === 'admin')) || (superadminEmail && targetEmail.toLowerCase() === superadminEmail.toLowerCase());
    const isTargetSuperAdmin = superadminEmail && targetEmail.toLowerCase() === superadminEmail.toLowerCase();

    // Fetch contributions
    const contribRes = await fetch(`${su}/rest/v1/contributions?user_id=eq.${target.id}&select=points`, {
      headers: { 'apikey': sk, 'Authorization': `Bearer ${sk}` }
    });
    const contribRows = contribRes.ok ? await contribRes.json() : [];
    const totalPoints = Array.isArray(contribRows) ? contribRows.reduce((sum, c) => sum + (c.points || 0), 0) : 0;

    return {
      success: true,
      user: {
        id: target.id,
        email: target.email,
        full_name: target.user_metadata?.full_name || target.user_metadata?.name || target.email?.split('@')[0] || '',
        username: target.user_metadata?.username || target.email?.split('@')[0] || '',
        whatsapp: divWa,
        division: divId,
        is_admin: isTargetAdmin,
        is_superadmin: isTargetSuperAdmin,
        banned: !!target.app_metadata?.banned,
        created_at: target.created_at,
        last_sign_in_at: target.last_sign_in_at,
        contribution_points: totalPoints,
        registered_devices_count: Array.isArray(target.user_metadata?.devices) ? target.user_metadata.devices.length : 0
      }
    };
  }

  // 3. ACTION: LIST
  if (action === 'list') {
    if (!roles.isAdmin && !roles.isSuperAdmin) throw err403('Admin or SuperAdmin only');
    return usersList(params, su, sk, superadminEmail);
  }

  // 4. ACTION: SET_PASSWORD / RESET_PASSWORD
  if (action === 'set_password' || action === 'reset_password') {
    const target = await resolveTargetUser(params.user_id, params.email);
    if (!target) throw err400('Target user not found');
    const isSelf = target.id === auth.userId;
    if (!isSelf && !roles.isAdmin && !roles.isSuperAdmin) {
      throw err403('Admin privileges required to reset another user password');
    }
    const newPass = params.password || params.new_password;
    if (!newPass || newPass.length < 6) throw err400('params.password must be at least 6 characters');

    const res = await fetch(`${su}/auth/v1/admin/users/${target.id}`, {
      method: 'PUT',
      headers: { 'apikey': sk, 'Authorization': `Bearer ${sk}`, 'Content-Type': 'application/json' },
      body: JSON.stringify({ password: newPass })
    });
    if (!res.ok) throw new Error(await res.text());
    await logAction(auth.email, 'mcp_account_set_password', { targetUserId: target.id, targetEmail: target.email }, su, sk);
    return { success: true, message: `Password for ${target.email} updated successfully`, user_id: target.id };
  }

  // 5. ACTION: SET_USERNAME / SET_NAME
  if (action === 'set_username' || action === 'set_name') {
    const target = await resolveTargetUser(params.user_id, params.email);
    if (!target) throw err400('Target user not found');
    const isSelf = target.id === auth.userId;
    if (!isSelf && !roles.isAdmin && !roles.isSuperAdmin) {
      throw err403('Admin privileges required to update another user profile');
    }

    const currentMeta = target.user_metadata || {};
    const updatedMeta = { ...currentMeta };
    if (params.username !== undefined) updatedMeta.username = String(params.username).trim();
    if (params.full_name !== undefined || params.name !== undefined) {
      updatedMeta.full_name = String(params.full_name || params.name).trim();
    }
    if (params.whatsapp !== undefined) updatedMeta.whatsapp = String(params.whatsapp).trim();

    const res = await fetch(`${su}/auth/v1/admin/users/${target.id}`, {
      method: 'PUT',
      headers: { 'apikey': sk, 'Authorization': `Bearer ${sk}`, 'Content-Type': 'application/json' },
      body: JSON.stringify({ user_metadata: updatedMeta })
    });
    if (!res.ok) throw new Error(await res.text());
    await logAction(auth.email, 'mcp_account_set_username', { targetUserId: target.id, metadata: updatedMeta }, su, sk);
    return { success: true, user_id: target.id, user_metadata: updatedMeta };
  }

  // 6. ACTION: SET_DIVISION
  if (action === 'set_division') {
    const target = await resolveTargetUser(params.user_id, params.email);
    if (!target) throw err400('Target user not found');
    const isSelf = target.id === auth.userId;
    if (!isSelf && !roles.isAdmin && !roles.isSuperAdmin) {
      throw err403('Admin privileges required to change division of another user');
    }

    const divisionId = (params.division_id || '').toLowerCase().trim();
    if (!divisionId) throw err400('params.division_id is required ("management", "development", "review", or "none")');

    if (divisionId === 'none') {
      await fetch(`${su}/rest/v1/division_members?user_id=eq.${target.id}`, {
        method: 'DELETE',
        headers: { 'apikey': sk, 'Authorization': `Bearer ${sk}` }
      });
      await logAction(auth.email, 'mcp_account_remove_division', { targetUserId: target.id }, su, sk);
      return { success: true, user_id: target.id, division: 'None' };
    }

    if (divisionId !== 'development' && !roles.isAdmin && !roles.isSuperAdmin) {
      throw err403('Management and Review divisions are assigned by an admin.');
    }
    if (!['management', 'development', 'review'].includes(divisionId)) {
      throw err400('Invalid division_id. Must be "management", "development", "review", or "none"');
    }

    const wa = params.whatsapp || target.user_metadata?.whatsapp || '';
    // Remove previous division and add new one
    await fetch(`${su}/rest/v1/division_members?user_id=eq.${target.id}`, {
      method: 'DELETE',
      headers: { 'apikey': sk, 'Authorization': `Bearer ${sk}` }
    });
    const addRes = await fetch(`${su}/rest/v1/division_members`, {
      method: 'POST',
      headers: { 'apikey': sk, 'Authorization': `Bearer ${sk}`, 'Content-Type': 'application/json' },
      body: JSON.stringify({ user_id: target.id, division_id: divisionId, whatsapp: wa })
    });
    if (!addRes.ok) throw new Error(await addRes.text());
    await logAction(auth.email, 'mcp_account_set_division', { targetUserId: target.id, divisionId }, su, sk);
    return { success: true, user_id: target.id, division: divisionId };
  }

  // 7. ACTION: SET_ADMIN
  if (action === 'set_admin') {
    if (!roles.isSuperAdmin) throw err403('SuperAdmin only');
    const target = await resolveTargetUser(params.user_id, params.email);
    if (!target) throw err400('Target user not found');
    const targetEmail = (target.email || '').trim().toLowerCase();
    const makeAdmin = params.is_admin === true || params.admin === true;

    if (makeAdmin) {
      await usersAddAdmin(targetEmail, auth.email, su, sk);
    } else {
      await usersRemoveAdmin(targetEmail, auth.email, su, sk);
    }
    return { success: true, email: targetEmail, is_admin: makeAdmin };
  }

  // 8. ACTION: SET_BAN
  if (action === 'set_ban' || action === 'ban') {
    if (!roles.isSuperAdmin) throw err403('SuperAdmin only');
    const target = await resolveTargetUser(params.user_id, params.email);
    if (!target) throw err400('Target user not found');
    const shouldBan = params.banned !== undefined ? !!params.banned : true;
    return usersBan(target.id, shouldBan, auth.email, su, sk);
  }

  // 9. ACTION: DELETE
  if (action === 'delete') {
    if (!roles.isSuperAdmin) throw err403('SuperAdmin only');
    const target = await resolveTargetUser(params.user_id, params.email);
    if (!target) throw err400('Target user not found');
    return usersDelete(target.id, su, sk);
  }

  // 10. ACTION: UPDATE (Composite)
  if (action === 'update') {
    const target = await resolveTargetUser(params.user_id, params.email);
    if (!target) throw err400('Target user not found');
    const isSelf = target.id === auth.userId;
    if (!isSelf && !roles.isAdmin && !roles.isSuperAdmin) {
      throw err403('Admin privileges required to update another user');
    }

    const updates = {};
    const metaUpdates = { ...(target.user_metadata || {}) };
    let hasMetaUpdate = false;

    if (params.password && params.password.length >= 6) {
      updates.password = params.password;
    }
    if (params.username !== undefined) {
      metaUpdates.username = String(params.username).trim();
      hasMetaUpdate = true;
    }
    if (params.full_name !== undefined || params.name !== undefined) {
      metaUpdates.full_name = String(params.full_name || params.name).trim();
      hasMetaUpdate = true;
    }
    if (params.whatsapp !== undefined) {
      metaUpdates.whatsapp = String(params.whatsapp).trim();
      hasMetaUpdate = true;
    }
    if (hasMetaUpdate) updates.user_metadata = metaUpdates;

    if (Object.keys(updates).length > 0) {
      const putRes = await fetch(`${su}/auth/v1/admin/users/${target.id}`, {
        method: 'PUT',
        headers: { 'apikey': sk, 'Authorization': `Bearer ${sk}`, 'Content-Type': 'application/json' },
        body: JSON.stringify(updates)
      });
      if (!putRes.ok) throw new Error(await putRes.text());
    }

    if (params.division_id !== undefined) {
      const divId = (params.division_id || '').toLowerCase().trim();
      if (divId !== 'none' && divId !== 'development' && !roles.isAdmin && !roles.isSuperAdmin) {
        throw err403('Management and Review divisions are assigned by an admin.');
      }
      if (divId === 'none') {
        await fetch(`${su}/rest/v1/division_members?user_id=eq.${target.id}`, {
          method: 'DELETE',
          headers: { 'apikey': sk, 'Authorization': `Bearer ${sk}` }
        });
      } else if (['management', 'development', 'review'].includes(divId)) {
        await fetch(`${su}/rest/v1/division_members?user_id=eq.${target.id}`, {
          method: 'DELETE',
          headers: { 'apikey': sk, 'Authorization': `Bearer ${sk}` }
        });
        await fetch(`${su}/rest/v1/division_members`, {
          method: 'POST',
          headers: { 'apikey': sk, 'Authorization': `Bearer ${sk}`, 'Content-Type': 'application/json' },
          body: JSON.stringify({ user_id: target.id, division_id: divId, whatsapp: metaUpdates.whatsapp || '' })
        });
      }
    }

    if (params.is_admin !== undefined && roles.isSuperAdmin) {
      const targetEmail = (target.email || '').trim().toLowerCase();
      if (params.is_admin === true) {
        await usersAddAdmin(targetEmail, auth.email, su, sk);
      } else {
        await usersRemoveAdmin(targetEmail, auth.email, su, sk);
      }
    }

    if (params.banned !== undefined && roles.isSuperAdmin) {
      await usersBan(target.id, !!params.banned, auth.email, su, sk);
    }

    await logAction(auth.email, 'mcp_account_update', { targetUserId: target.id }, su, sk);
    return { success: true, message: `User ${target.email} updated successfully`, user_id: target.id };
  }

  throw err400(`Unknown action "${action}". Supported actions: create, update, set_password, set_username, set_division, set_admin, set_ban, get, list, delete`);
}

// ═══════════════════════════════════════════════════════════════
// CONFIG HANDLERS
// ═══════════════════════════════════════════════════════════════

// Tool definitions, in the order they appear in tools/list (see tools/index.js).
export function definitions() {
  return [
    { name: 'account_manager', description: 'Unified account manager: create accounts individually or in batch, set passwords, set usernames/names, assign divisions, grant/revoke admin roles, ban/unban users, fetch detailed profiles, or delete accounts.', inputSchema: { type: 'object', properties: { action: { type: 'string', enum: ['create', 'batch_create', 'update', 'set_password', 'set_username', 'set_division', 'set_admin', 'set_ban', 'get', 'list', 'delete'], description: 'Operation to perform' }, user_id: { type: 'string', description: 'Target user UUID' }, email: { type: 'string', description: 'User email address' }, password: { type: 'string', description: 'Password for creation or reset (min 6 chars)' }, username: { type: 'string', description: 'Username handle' }, full_name: { type: 'string', description: 'User full name (e.g. Ahmad Muqorrobin)' }, whatsapp: { type: 'string', description: 'WhatsApp contact number' }, division_id: { type: 'string', enum: ['management', 'development', 'review', 'none'], description: 'Division assignment ("management", "development", "review", or "none" to unassign)' }, is_admin: { type: 'boolean', description: 'True to grant admin privileges, false to revoke' }, banned: { type: 'boolean', description: 'True to ban user account, false to unban' }, query: { type: 'string', description: 'Search keyword when action is "list"' }, search: { type: 'string', description: 'Alias for query when action is "list"' }, users: { type: 'array', description: 'Array of user objects when action is "batch_create"' }, default_password: { type: 'string', description: 'Default password fallback when action is "batch_create"' }, default_division: { type: 'string', description: 'Default division fallback when action is "batch_create"' }, limit: { type: 'number', description: 'Pagination limit when action is "list"' }, offset: { type: 'number', description: 'Pagination offset when action is "list"' }, compact: { type: 'boolean', description: 'Compact summary output when action is "list"' } }, required: ['action'] } },
    { name: 'users_create', description: 'Directly create a new user account with email, password, optional username/full name, division, and admin status (Admin only).', inputSchema: { type: 'object', properties: { email: { type: 'string', description: 'User email address' }, password: { type: 'string', description: 'Account password (minimum 6 characters)' }, full_name: { type: 'string', description: 'Full name (e.g. Ahmad Muqorrobin)' }, username: { type: 'string', description: 'Username' }, whatsapp: { type: 'string', description: 'WhatsApp phone number' }, division_id: { type: 'string', enum: ['management', 'development', 'review'], description: 'Division to assign' }, is_admin: { type: 'boolean', description: 'Grant admin rights' } }, required: ['email', 'password'] } },
    { name: 'users_create_batch', description: 'Batch create multiple user accounts with automated credentials, division assignment, and role configuration in a single call (Admin/SuperAdmin only).', inputSchema: { type: 'object', properties: { users: { type: 'array', description: 'Array of user accounts to create', items: { type: 'object', properties: { email: { type: 'string', description: 'User email address' }, password: { type: 'string', description: 'Password (min 6 chars, defaults to default_password)' }, full_name: { type: 'string', description: 'Full name' }, username: { type: 'string', description: 'Username handle' }, whatsapp: { type: 'string', description: 'WhatsApp phone number' }, division_id: { type: 'string', enum: ['management', 'development', 'review'], description: 'Division to assign' }, is_admin: { type: 'boolean', description: 'Grant admin privileges (SuperAdmin only)' } }, required: ['email'] } }, default_password: { type: 'string', description: 'Default password to use if not specified per user (min 6 chars)' }, default_division: { type: 'string', enum: ['management', 'development', 'review'], description: 'Default division to assign if not specified per user' }, stop_on_error: { type: 'boolean', description: 'If true, stops batch on first error; default false continues processing remaining accounts' } }, required: ['users'] } },
  ];
}

// Handles this module's tool calls. Returns NOT_HANDLED when m is not one of them.
export async function route(m, params, ctx) {
  const { auth, roles, su, sk, SUPERADMIN_EMAIL } = ctx;
  if (m === 'account_manager' || m === 'account_manage' || m === 'users_manage_account') {
    return handleAccountManager(params, auth, roles, su, sk, SUPERADMIN_EMAIL);
  }
  if (m === 'users_create' || m === 'account_create') {
    if (!roles.isAdmin && !roles.isSuperAdmin) throw err403('Admin or SuperAdmin only');
    return handleAccountManager({ ...params, action: 'create' }, auth, roles, su, sk, SUPERADMIN_EMAIL);
  }
  if (m === 'users_create_batch' || m === 'users_batch_create' || m === 'account_batch_create') {
    if (!roles.isAdmin && !roles.isSuperAdmin) throw err403('Admin or SuperAdmin only');
    return usersCreateBatch(params, auth, roles, su, sk, SUPERADMIN_EMAIL);
  }
  return NOT_HANDLED;
}
