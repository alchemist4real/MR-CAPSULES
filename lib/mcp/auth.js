// Caller authentication (API keys, OAuth access tokens, JWTs) and rate limiting for the MCP gateway.

import { sbFetch } from '../supabase.js';

export async function authenticateApiKey(rawKey, supabaseUrl, sbKey) {
  const encoder = new TextEncoder();
  const data = encoder.encode(rawKey);
  const hashBuffer = await crypto.subtle.digest('SHA-256', data);
  const hashArray = Array.from(new Uint8Array(hashBuffer));
  const keyHash = hashArray.map(b => b.toString(16).padStart(2, '0')).join('');

  const rpcRes = await sbFetch(`${supabaseUrl}/rest/v1/rpc/validate_api_key`, {
    method: 'POST',
    headers: {
      'apikey': sbKey,
      'Authorization': `Bearer ${sbKey}`,
      'Content-Type': 'application/json'
    },
    body: JSON.stringify({ p_key_hash: keyHash })
  });

  if (!rpcRes.ok) {
    return { error: 'Key validation failed' };
  }

  const rows = await rpcRes.json();
  if (!rows || rows.length === 0) {
    return { error: 'Invalid, expired, or revoked API key' };
  }

  const { out_key_id: keyId, out_user_id: userId } = rows[0];

  const userRes = await sbFetch(`${supabaseUrl}/auth/v1/admin/users/${userId}`, {
    headers: { 'apikey': sbKey, 'Authorization': `Bearer ${sbKey}` }
  });

  if (!userRes.ok) {
    return { error: 'User not found for this API key' };
  }

  const userData = await userRes.json();

  return {
    isApiKey: true,
    keyId,
    userId,
    email: userData.email,
    token: rawKey,
    userMetadata: userData.user_metadata || {}
  };
}

export async function authenticateJWT(token, supabaseUrl, sbKey) {
  const userRes = await sbFetch(`${supabaseUrl}/auth/v1/user`, {
    headers: {
      'apikey': sbKey,
      'Authorization': `Bearer ${token}`
    }
  });

  if (!userRes.ok) {
    return { error: 'Invalid JWT token' };
  }

  const userData = await userRes.json();

  return {
    isApiKey: false,
    keyId: null,
    userId: userData.id,
    email: userData.email,
    token: token,
    userMetadata: userData.user_metadata || {}
  };
}

export function canonicalizeUrl(rawUrl) {
  if (!rawUrl) return '';
  try {
    const parsed = new URL(rawUrl);
    const scheme = parsed.protocol.toLowerCase();
    const host = parsed.hostname.toLowerCase();
    const port = (parsed.port && parsed.port !== '80' && parsed.port !== '443') ? `:${parsed.port}` : '';
    let pathname = parsed.pathname.replace(/\/+$/, '');
    return `${scheme}//${host}${port}${pathname}`;
  } catch (e) {
    return rawUrl.trim().toLowerCase().replace(/\/+$/, '');
  }
}

export async function authenticateOAuthAccessToken(token, supabaseUrl, sbKey, reqHost = 'mr-capsules.vercel.app') {
  const res = await sbFetch(`${supabaseUrl}/rest/v1/oauth_tokens?access_token=eq.${encodeURIComponent(token)}&revoked=eq.false&select=*`, {
    headers: { 'apikey': sbKey, 'Authorization': `Bearer ${sbKey}` }
  });

  if (!res.ok) {
    console.error(`[OAuth Token Verification Failure] timestamp="${new Date().toISOString()}" reason="Database lookup failed" token="${token.slice(0, 15)}..."`);
    return { error: 'OAuth token lookup failed' };
  }

  const rows = await res.json();
  if (!rows || rows.length === 0) {
    console.error(`[OAuth Token Verification Failure] timestamp="${new Date().toISOString()}" reason="Invalid or revoked token" token="${token.slice(0, 15)}..."`);
    return { error: 'Invalid, revoked, or non-existent OAuth token' };
  }

  const tokenRecord = rows[0];
  if (new Date(tokenRecord.expires_at) < new Date()) {
    console.error(`[OAuth Token Verification Failure] timestamp="${new Date().toISOString()}" reason="Token expired" token="${token.slice(0, 15)}..." sub="${tokenRecord.user_email}"`);
    return { error: 'OAuth token expired' };
  }

  // RFC 8707 Canonical Audience Check — with flexible host/alias matching
  const canonicalServerUrl = canonicalizeUrl(`https://${reqHost}/api/mcp`);
  const canonicalServerHost = canonicalizeUrl(`https://${reqHost}`);
  const defaultServerUrl = canonicalizeUrl(`https://mr-capsules.vercel.app/api/mcp`);
  const defaultServerHost = canonicalizeUrl(`https://mr-capsules.vercel.app`);
  const tokenAudience = canonicalizeUrl(tokenRecord.resource);

  const matchesAudience = !tokenAudience ||
    tokenAudience === canonicalServerUrl ||
    tokenAudience === canonicalServerHost ||
    tokenAudience === defaultServerUrl ||
    tokenAudience === defaultServerHost ||
    tokenAudience.includes('mr-capsules');

  if (!matchesAudience) {
    console.error(`[OAuth Token Audience Mismatch] timestamp="${new Date().toISOString()}" expected="${canonicalServerUrl}" received="${tokenAudience}" sub="${tokenRecord.user_email}"`);
    return { error: 'OAuth token audience mismatch: token resource does not match server URI' };
  }

  return {
    isApiKey: false,
    keyId: null,
    userId: tokenRecord.user_id,
    email: tokenRecord.user_email,
    token: token,
    userMetadata: {}
  };
}

// ═══════════════════════════════════════════════════════════════
// ROLE RESOLVER — resolves roles & division membership
// ═══════════════════════════════════════════════════════════════

export async function checkRateLimit(keyId, supabaseUrl, sbKey) {
  const rpcRes = await sbFetch(`${supabaseUrl}/rest/v1/rpc/check_and_increment_rate_limit`, {
    method: 'POST',
    headers: {
      'apikey': sbKey,
      'Authorization': `Bearer ${sbKey}`,
      'Content-Type': 'application/json'
    },
    body: JSON.stringify({ p_key_id: keyId })
  });
  if (!rpcRes.ok) return true; // Fail open
  const allowed = await rpcRes.json();
  return allowed === true;
}

// ═══════════════════════════════════════════════════════════════
// GITHUB API HELPER
// ═══════════════════════════════════════════════════════════════
