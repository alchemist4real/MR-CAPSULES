// api/env.js
// Handles public system environment and configuration endpoints
import crypto from 'crypto';

const UUID_RE = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

function bearerToken(req) {
  const m = /^Bearer\s+(\S+)$/i.exec(String(req.headers.authorization || '').trim());
  return m ? m[1] : null;
}

// Personal uptime: GET reads user_stats, POST raises it (never lowers) for the verified caller.
async function handleUserUptime(req, res, supabaseUrl, anonKey, serviceKey) {
  // Per-user data: never stored by shared caches or the back/forward cache
  res.setHeader('Cache-Control', 'private, no-store');

  const token = bearerToken(req);
  if (!token) return res.status(401).json({ error: 'Missing authorization header' });

  const userRes = await fetch(`${supabaseUrl}/auth/v1/user`, {
    headers: { 'apikey': anonKey, 'Authorization': `Bearer ${token}` }
  });
  if (!userRes.ok) return res.status(401).json({ error: 'Invalid token' });
  const user = await userRes.json().catch(() => null);
  const userId = user && typeof user.id === 'string' ? user.id : '';
  if (!UUID_RE.test(userId)) return res.status(401).json({ error: 'Invalid token' });

  const dbHeaders = { 'apikey': serviceKey, 'Authorization': `Bearer ${serviceKey}` };
  const rowUrl = `${supabaseUrl}/rest/v1/user_stats?user_id=eq.${encodeURIComponent(userId)}&select=total_uptime`;
  const readTotal = async () => {
    const r = await fetch(rowUrl, { headers: dbHeaders });
    if (!r.ok) throw new Error('user_stats read failed');
    const rows = await r.json();
    return (Array.isArray(rows) && rows.length > 0) ? (parseInt(rows[0].total_uptime, 10) || 0) : 0;
  };

  if (req.method === 'GET') {
    try {
      return res.status(200).json({ success: true, total_uptime: await readTotal() });
    } catch (e) {
      return res.status(500).json({ error: 'Read failed' });
    }
  }

  if (req.method === 'POST') {
    let body = {};
    try {
      body = (typeof req.body === 'string' ? JSON.parse(req.body) : req.body) || {};
    } catch (e) {
      return res.status(400).json({ error: 'Invalid JSON body' });
    }
    const raw = Number(body.total_uptime);
    if (!Number.isFinite(raw)) return res.status(400).json({ error: 'total_uptime must be a number' });
    const incoming = Math.min(1e9, Math.max(0, Math.floor(raw)));
    const nowIso = new Date().toISOString();
    const jsonHeaders = { ...dbHeaders, 'Content-Type': 'application/json' };

    try {
      // Atomic raise: only rows currently below the incoming value are updated
      const patchRes = await fetch(`${supabaseUrl}/rest/v1/user_stats?user_id=eq.${encodeURIComponent(userId)}&total_uptime=lt.${incoming}`, {
        method: 'PATCH',
        headers: { ...jsonHeaders, 'Prefer': 'return=representation' },
        body: JSON.stringify({ total_uptime: incoming, last_updated: nowIso })
      });
      if (!patchRes.ok) throw new Error('user_stats update failed');
      const patched = await patchRes.json();
      if (!Array.isArray(patched) || patched.length === 0) {
        // No row yet (insert it) or the stored value is already >= incoming (ignore-duplicates keeps it)
        const insRes = await fetch(`${supabaseUrl}/rest/v1/user_stats?on_conflict=user_id`, {
          method: 'POST',
          headers: { ...jsonHeaders, 'Prefer': 'resolution=ignore-duplicates,return=minimal' },
          body: JSON.stringify([{ user_id: userId, total_uptime: incoming, last_updated: nowIso }])
        });
        if (!insRes.ok) throw new Error('user_stats insert failed');
      }
      return res.status(200).json({ success: true, total_uptime: await readTotal() });
    } catch (e) {
      return res.status(500).json({ error: 'Write failed' });
    }
  }

  return res.status(405).json({ error: 'Method not allowed' });
}

export default async function handler(req, res) {
  res.setHeader('Access-Control-Allow-Origin', '*');
  res.setHeader('Access-Control-Allow-Methods', 'GET, OPTIONS');
  res.setHeader('Access-Control-Allow-Headers', 'Content-Type, Authorization');

  if (req.method === 'OPTIONS') {
    return res.status(200).end();
  }

  const host = req.headers.host || 'mr-capsules.vercel.app';
  const urlObj = new URL(req.url, `https://${host}`);
  const isConfigReq = urlObj.pathname.includes('/config') || urlObj.searchParams.get('type') === 'config';
  const isUptimeReq = urlObj.pathname.includes('/uptime') || urlObj.searchParams.get('type') === 'uptime';

  const supabaseUrl = process.env.SUPABASE_URL || 'https://hdhvrlkizorscvehttzd.supabase.co';
  const anonKey = process.env.NEXT_PUBLIC_SUPABASE_ANON_KEY || process.env.SUPABASE_ANON_KEY || 'eyJhbGciOiJIUzI1NiIsInR5cCI6IkpXVCJ9.eyJpc3MiOiJzdXBhYmFzZSIsInJlZiI6ImhkaHZybGtpem9yc2N2ZWh0dHpkIiwicm9sZSI6ImFub24iLCJpYXQiOjE3NzcyNjMwNzIsImV4cCI6MjA5MjgzOTA3Mn0.m6L3oEVAfyp2TjYmBCfDRo_30rdsWLEsGVZzRZIy3MU';
  const serviceKey = process.env.SUPABASE_SERVICE_ROLE_KEY || anonKey;

  // Handle Uptime API
  if (isUptimeReq) {
    if (urlObj.searchParams.get('scope') === 'user') {
      return handleUserUptime(req, res, supabaseUrl, anonKey, serviceKey);
    }
    if (req.method === 'POST') {
      res.setHeader('Cache-Control', 'no-store');
      const authHeader = req.headers.authorization || '';
      if (!authHeader) return res.status(401).json({ error: 'Missing authorization header' });
      const token = authHeader.replace('Bearer ', '');
      const userRes = await fetch(`${supabaseUrl}/auth/v1/user`, {
        headers: { 'apikey': anonKey, 'Authorization': `Bearer ${token}` }
      });
      if (!userRes.ok) return res.status(401).json({ error: 'Invalid token' });

      const { action, seconds } = (typeof req.body === 'string' ? JSON.parse(req.body) : req.body) || {};
      if (action === 'increment') {
        const inc = parseInt(seconds, 10) || 10;
        const rpcRes = await fetch(`${supabaseUrl}/rest/v1/rpc/increment_uptime`, {
          method: 'POST',
          headers: { 'apikey': serviceKey, 'Authorization': `Bearer ${serviceKey}`, 'Content-Type': 'application/json' },
          body: JSON.stringify({ inc })
        });
        const newVal = await rpcRes.json();
        return res.status(200).json({ success: true, total_uptime: newVal });
      }
      if (action === 'get') {
        const getRes = await fetch(`${supabaseUrl}/rest/v1/global_stats?id=eq.1&select=total_uptime`, {
          headers: { 'apikey': serviceKey, 'Authorization': `Bearer ${serviceKey}` }
        });
        const rows = await getRes.json();
        const total = (rows && rows.length > 0) ? (parseInt(rows[0].total_uptime, 10) || 0) : 0;
        return res.status(200).json({ success: true, total_uptime: total });
      }
      return res.status(400).json({ error: 'Unknown action' });
    } else {
      res.setHeader('Cache-Control', 'public, max-age=0, s-maxage=30, stale-while-revalidate=300');
      const getRes = await fetch(`${supabaseUrl}/rest/v1/global_stats?id=eq.1&select=total_uptime`, {
        headers: { 'apikey': serviceKey, 'Authorization': `Bearer ${serviceKey}` }
      });
      const rows = await getRes.json();
      const total = (rows && rows.length > 0) ? (parseInt(rows[0].total_uptime, 10) || 0) : 0;
      return res.status(200).json({ success: true, total_uptime: total });
    }
  }

  if (req.method !== 'GET') {
    return res.status(405).json({ error: 'Method not allowed' });
  }

  if (isConfigReq) {
    // The body carries a per-device deviceId, so a shared (CDN) cache must not store it:
    // private, short browser-only reuse. Requested public s-maxage would hand one device's ID to every visitor.
    res.setHeader('Cache-Control', 'private, max-age=60, stale-while-revalidate=86400');
    // 1. Ensure durable server-side device ID cookie (Safari ITP resistant)
    let cookieDevId = null;
    const cookieHeader = req.headers.cookie || '';
    const match = cookieHeader.match(/(?:^|;\s*)mr_device_id=([^;]*)/);
    if (match) cookieDevId = decodeURIComponent(match[1]);

    const deviceId = cookieDevId || (typeof crypto.randomUUID === 'function' ? crypto.randomUUID() : 'dev_' + Math.random().toString(36).substr(2, 9));
    const isHttps = process.env.NODE_ENV === 'production' || process.env.VERCEL === '1';
    res.setHeader('Set-Cookie', `mr_device_id=${deviceId}; Path=/; Max-Age=31536000; SameSite=Lax; HttpOnly${isHttps ? '; Secure' : ''}`);

    try {
      const response = await fetch(`${supabaseUrl}/rest/v1/app_settings?limit=1`, {
        headers: { 'apikey': serviceKey, 'Authorization': `Bearer ${serviceKey}` }
      });

      if (response.ok) {
        const data = await response.json();
        if (Array.isArray(data) && data.length > 0) {
          return res.status(200).json({
            allowSignup: data[0].allow_signup ?? true,
            allowGuest: data[0].allow_guest ?? true,
            maintenanceMode: data[0].maintenance_mode ?? false,
            bannedDevices: data[0].banned_devices || [],
            deviceId: deviceId
          });
        }
      }
    } catch (e) {}

    return res.status(200).json({
      allowSignup: true,
      allowGuest: true,
      maintenanceMode: false,
      bannedDevices: [],
      deviceId: deviceId
    });
  }

  // Default: Return public Supabase url & anon key
  return res.status(200).json({
    url: supabaseUrl,
    key: anonKey
  });
}
