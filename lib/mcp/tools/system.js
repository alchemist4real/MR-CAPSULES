// System, config and activity-log tools.

import { NOT_HANDLED, logAction } from '../common.js';
import { err403 } from '../validate.js';

export async function configGet(su, sk) {
  const res = await fetch(`${su}/rest/v1/app_settings?limit=1`, {
    headers: { 'apikey': sk, 'Authorization': `Bearer ${sk}` }
  });
  if (!res.ok) throw new Error('Failed to fetch config');
  const [cfg] = await res.json();
  return { allowSignup: cfg.allow_signup, allowGuest: cfg.allow_guest, maintenanceMode: cfg.maintenance_mode, bannedDevices: cfg.banned_devices };
}

export async function configUpdate(params, adminEmail, su, sk) {
  const getRes = await fetch(`${su}/rest/v1/app_settings?limit=1`, {
    headers: { 'apikey': sk, 'Authorization': `Bearer ${sk}` }
  });
  const [cfg] = await getRes.json();
  const payload = {};
  if (params.allowSignup !== undefined) payload.allow_signup = params.allowSignup;
  if (params.allowGuest !== undefined) payload.allow_guest = params.allowGuest;
  if (params.maintenanceMode !== undefined) payload.maintenance_mode = params.maintenanceMode;
  if (params.bannedDevices !== undefined) payload.banned_devices = params.bannedDevices;
  const res = await fetch(`${su}/rest/v1/app_settings?id=eq.${cfg.id}`, {
    method: 'PATCH',
    headers: { 'apikey': sk, 'Authorization': `Bearer ${sk}`, 'Content-Type': 'application/json' },
    body: JSON.stringify(payload)
  });
  if (!res.ok) throw new Error('Config update failed');
  await logAction(adminEmail, 'mcp_update_config', payload, su, sk);
  return { success: true };
}

// ═══════════════════════════════════════════════════════════════
// CONTRIBUTIONS HANDLERS
// ═══════════════════════════════════════════════════════════════

export async function activityLogsList(limit, su, sk) {
  const res = await fetch(`${su}/rest/v1/activity_logs?select=*&order=time.desc&limit=${limit}`, {
    headers: { 'apikey': sk, 'Authorization': `Bearer ${sk}` }
  });
  if (!res.ok) throw new Error('Failed to fetch activity logs');
  return { logs: await res.json() };
}

export async function systemCleanupGuests(su, sk) {
  const cutoff = new Date(Date.now() - 24 * 3600 * 1000).toISOString();
  const getRes = await fetch(`${su}/auth/v1/admin/users?per_page=1000`, {
    headers: { 'apikey': sk, 'Authorization': `Bearer ${sk}` }
  });
  if (!getRes.ok) throw new Error('Failed to fetch users');
  const { users } = await getRes.json();
  const guestUsers = (users || []).filter(u => u.email && u.email.endsWith('@guest.mr-capsules.local') && u.created_at < cutoff);

  let deletedCount = 0;
  for (const guest of guestUsers) {
    const delRes = await fetch(`${su}/auth/v1/admin/users/${guest.id}`, {
      method: 'DELETE',
      headers: { 'apikey': sk, 'Authorization': `Bearer ${sk}` }
    });
    if (delRes.ok) deletedCount++;
  }
  return { success: true, deletedGuestsCount: deletedCount };
}

// ═══════════════════════════════════════════════════════════════
// AUDIT LOG HELPER
// ═══════════════════════════════════════════════════════════════

// Tool definitions, in the order they appear in tools/list (see tools/index.js).
export function definitions() {
  return [
    { name: 'system_health', description: 'Health check: server info and your roles.', inputSchema: { type: 'object', properties: {} } },
    { name: 'config_get', description: 'App settings (Admin only).', inputSchema: { type: 'object', properties: {} } },
    { name: 'config_update', description: 'Update app settings (Admin only)', inputSchema: { type: 'object', properties: { allowSignup: { type: 'boolean' }, allowGuest: { type: 'boolean' }, maintenanceMode: { type: 'boolean' } } } },
    { name: 'activity_logs', description: 'Activity logs (Admin only).', inputSchema: { type: 'object', properties: { limit: { type: 'number' } } } },
    { name: 'system_cleanup_guests', description: 'Delete expired guest accounts (Admin only).', inputSchema: { type: 'object', properties: {} } },
  ];
}

// Handles this module's tool calls. Returns NOT_HANDLED when m is not one of them.
export async function route(m, params, ctx) {
  const { auth, roles, su, sk } = ctx;
  if (m === 'system_health') {
    return {
      status: 'healthy',
      version: '1.0.0',
      uptime_seconds: Math.floor(process.uptime()),
      timestamp: new Date().toISOString(),
      authenticated_user: auth.email,
      roles: {
        isSuperAdmin: roles.isSuperAdmin,
        isAdmin: roles.isAdmin,
        division: roles.divisionId || 'None'
      }
    };
  }
  if (m === 'config_get') {
    if (!roles.isAdmin) throw err403('Admin only');
    return configGet(su, sk);
  }
  if (m === 'config_update') {
    if (!roles.isAdmin) throw err403('Admin only');
    return configUpdate(params, auth.email, su, sk);
  }
  if (m === 'activity_logs') {
    if (!roles.isAdmin) throw err403('Admin only');
    return activityLogsList(params.limit || 100, su, sk);
  }
  if (m === 'system_cleanup_guests') {
    if (!roles.isAdmin) throw err403('Admin only');
    return systemCleanupGuests(su, sk);
  }
  return NOT_HANDLED;
}
