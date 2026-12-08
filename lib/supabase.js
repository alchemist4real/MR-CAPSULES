// Shared Supabase helpers for api/admin.js and api/mcp.js.

export const SUPABASE_URL = 'https://hdhvrlkizorscvehttzd.supabase.co';

// Public anon key (safe to ship: it only carries the anon role). Env overrides it.
export function getSupabaseAnonKey() {
  return process.env.NEXT_PUBLIC_SUPABASE_ANON_KEY || process.env.SUPABASE_ANON_KEY || 'eyJhbGciOiJIUzI1NiIsInR5cCI6IkpXVCJ9.eyJpc3MiOiJzdXBhYmFzZSIsInJlZiI6ImhkaHZybGtpem9yc2N2ZWh0dHpkIiwicm9sZSI6ImFub24iLCJpYXQiOjE3NzcyNjMwNzIsImV4cCI6MjA5MjgzOTA3Mn0.m6L3oEVAfyp2TjYmBCfDRo_30rdsWLEsGVZzRZIy3MU';
}

// Service-role style REST headers (apikey + bearer).
export function restHeaders(key) {
  return { 'apikey': key, 'Authorization': `Bearer ${key}` };
}

// fetch with retries on transient network failures (used by the MCP gateway).
export async function sbFetch(url, options = {}, retries = 2) {
  for (let attempt = 0; attempt <= retries; attempt++) {
    try {
      return await fetch(url, options);
    } catch (err) {
      if (attempt === retries) throw err;
      const msg = err.message || '';
      const code = err.code || err.cause?.code || '';
      if (
        msg.includes('fetch failed') ||
        code === 'UND_ERR_SOCKET' ||
        code === 'UND_ERR_CONNECT_TIMEOUT' ||
        err.name === 'TypeError'
      ) {
        await new Promise(r => setTimeout(r, 150 * (attempt + 1)));
        continue;
      }
      throw err;
    }
  }
}

// GET /auth/v1/user for a user JWT. Returns the raw Response.
// retry:true uses sbFetch (MCP); retry:false uses plain fetch (admin dashboard).
export function fetchAuthUser(token, apikey, { retry = false, supabaseUrl = SUPABASE_URL } = {}) {
  const f = retry ? sbFetch : fetch;
  return f(`${supabaseUrl}/auth/v1/user`, {
    headers: { 'apikey': apikey, 'Authorization': `Bearer ${token}` }
  });
}

// Role and division resolution shared by the admin dashboard and the MCP gateway.
//   opts.retry                 sbFetch (retrying) instead of plain fetch for every lookup (MCP: true, admin: false)
//   opts.divisionEmailFallback when no division row exists for userId, look the auth user up by email
//                              and retry with that id (MCP: true, admin: false)
// Returns the MCP role object; admin only reads isSuperAdmin, isAdmin and hasDivision.
export async function resolveRoles(userId, email, supabaseUrl, sbKey, superAdminEmail, opts = {}) {
  const { retry = true, divisionEmailFallback = true } = opts;
  const f = retry ? sbFetch : fetch;
  const isSuperAdmin = !!superAdminEmail && email === superAdminEmail;

  // Match on email only: user_metadata.username is editable by the user themself.
  const encEmail = encodeURIComponent(email || '');
  const roleRes = await f(`${supabaseUrl}/rest/v1/user_roles?identifier=eq.${encEmail}&select=role`, {
    headers: restHeaders(sbKey)
  });
  let hasAdminRole = false;
  if (roleRes.ok) {
    const roleData = await roleRes.json();
    hasAdminRole = Array.isArray(roleData) && roleData.length > 0 && roleData[0].role === 'admin';
  }

  let divisionId = null;
  let divisionRowFound = false;
  const divRes = await f(`${supabaseUrl}/rest/v1/division_members?user_id=eq.${userId}&select=division_id`, {
    headers: restHeaders(sbKey)
  });
  if (divRes.ok) {
    const divData = await divRes.json();
    if (Array.isArray(divData) && divData.length > 0) {
      divisionRowFound = true;
      divisionId = divData[0].division_id;
    }
  }

  // Fallback: If no division found by userId, look up real Supabase auth user by email
  if (divisionEmailFallback && !divisionId && email && sbKey) {
    try {
      const sbUsersRes = await f(`${supabaseUrl}/auth/v1/admin/users?per_page=1000`, {
        headers: restHeaders(sbKey)
      });
      if (sbUsersRes.ok) {
        const usersData = await sbUsersRes.json();
        const matchedUser = (usersData.users || []).find(u => u.email === email);
        if (matchedUser && matchedUser.id !== userId) {
          const fallbackDivRes = await f(`${supabaseUrl}/rest/v1/division_members?user_id=eq.${matchedUser.id}&select=division_id`, {
            headers: restHeaders(sbKey)
          });
          if (fallbackDivRes.ok) {
            const fbData = await fallbackDivRes.json();
            if (Array.isArray(fbData) && fbData.length > 0) {
              divisionId = fbData[0].division_id;
            }
          }
        }
      }
    } catch(e) {}
  }

  const isAdmin = isSuperAdmin || hasAdminRole;
  // MCP: a division id must be present. Admin: any division_members row counts.
  const hasDivision = divisionEmailFallback ? divisionId !== null : divisionRowFound;

  return {
    isSuperAdmin,
    isAdmin,
    hasDivision,
    divisionId,
    isManagement: divisionId === 'management' || isAdmin,
    isDeveloper: divisionId === 'development' || isAdmin,
    isReviewer: divisionId === 'review' || isAdmin,
    canUseApiKeys: !!userId
  };
}
