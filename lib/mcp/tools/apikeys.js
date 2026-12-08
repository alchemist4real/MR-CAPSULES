// API key and OAuth token tools.

import { sbFetch } from '../../supabase.js';
import { NOT_HANDLED, logAction } from '../common.js';
import { err400, err403 } from '../validate.js';

export async function listApiKeys(userId, su, sk) {
  const res = await sbFetch(`${su}/rest/v1/api_keys?user_id=eq.${userId}&revoked_at=is.null&select=id,name,key_prefix,expires_at,last_used_at,request_count,created_at&order=created_at.desc`, {
    headers: { 'apikey': sk, 'Authorization': `Bearer ${sk}` }
  });
  if (!res.ok) throw new Error('Failed to list API keys');
  const keys = await res.json();
  return { keys };
}

export async function createApiKey(userId, params, su, sk, maxKeys) {
  const { name, expires_in_days } = params;
  if (!name || typeof name !== 'string' || name.trim().length === 0) throw err400('Missing or empty params.name');
  if (name.trim().length > 50) throw err400('Key name max 50 characters');

  const countRes = await sbFetch(`${su}/rest/v1/api_keys?user_id=eq.${userId}&revoked_at=is.null&select=id`, {
    headers: { 'apikey': sk, 'Authorization': `Bearer ${sk}` }
  });
  if (countRes.ok) {
    const existing = await countRes.json();
    if (existing.length >= maxKeys) throw err400(`Maximum ${maxKeys} active API keys allowed. Revoke one first.`);
  }

  const rawBytes = new Uint8Array(32);
  crypto.getRandomValues(rawBytes);
  const rawHex = Array.from(rawBytes).map(b => b.toString(16).padStart(2,'0')).join('');
  const rawKey = `mrc_${rawHex}`;

  const encoder = new TextEncoder();
  const hashBuffer = await crypto.subtle.digest('SHA-256', encoder.encode(rawKey));
  const keyHash = Array.from(new Uint8Array(hashBuffer)).map(b => b.toString(16).padStart(2,'0')).join('');
  const keyPrefix = rawKey.slice(0, 12);

  let expiresAt = null;
  const numDays = (expires_in_days !== undefined && expires_in_days !== null && expires_in_days !== '') ? Number(expires_in_days) : null;
  if (numDays !== null && !isNaN(numDays) && numDays > 0) {
    const d = new Date();
    d.setDate(d.getDate() + numDays);
    expiresAt = d.toISOString();
  }

  const insertRes = await sbFetch(`${su}/rest/v1/api_keys`, {
    method: 'POST',
    headers: { 'apikey': sk, 'Authorization': `Bearer ${sk}`, 'Content-Type': 'application/json', 'Prefer': 'return=representation' },
    body: JSON.stringify({ user_id: userId, name: name.trim(), key_hash: keyHash, key_prefix: keyPrefix, expires_at: expiresAt })
  });

  if (!insertRes.ok) throw new Error('Failed to create key: ' + await insertRes.text());
  const rows = await insertRes.json();
  const keyRecord = Array.isArray(rows) ? rows[0] : rows;

  return {
    raw_key: rawKey,
    key_prefix: keyPrefix,
    name: keyRecord ? keyRecord.name : name.trim(),
    expires_at: keyRecord ? keyRecord.expires_at : expiresAt,
    created_at: keyRecord ? keyRecord.created_at : new Date().toISOString(),
    warning: 'Copy this key now. It will not be shown again.'
  };
}

export async function revokeApiKey(userId, params, su, sk) {
  const { key_id } = params;
  if (!key_id) throw err400('Missing params.key_id');

  const checkRes = await sbFetch(`${su}/rest/v1/api_keys?id=eq.${key_id}&user_id=eq.${userId}&select=id`, {
    headers: { 'apikey': sk, 'Authorization': `Bearer ${sk}` }
  });
  if (checkRes.ok) {
    const rows = await checkRes.json();
    if (!rows || rows.length === 0) throw err403('Key not found or does not belong to you');
  }

  const revokeRes = await sbFetch(`${su}/rest/v1/api_keys?id=eq.${key_id}`, {
    method: 'PATCH',
    headers: { 'apikey': sk, 'Authorization': `Bearer ${sk}`, 'Content-Type': 'application/json' },
    body: JSON.stringify({ revoked_at: new Date().toISOString() })
  });
  if (!revokeRes.ok) throw new Error('Failed to revoke key');
  return { revoked: true };
}

export async function listOAuthTokens(userId, userEmail, isSuperAdmin, su, sk) {
  let query = `${su}/rest/v1/oauth_tokens?revoked=eq.false&select=access_token,client_id,user_id,user_email,resource,expires_at,created_at&order=created_at.desc`;
  if (!isSuperAdmin) {
    query += `&user_id=eq.${encodeURIComponent(userId)}`;
  }
  try {
    const res = await sbFetch(query, {
      headers: { 'apikey': sk, 'Authorization': `Bearer ${sk}` }
    });
    if (!res.ok) {
      return { tokens: [] };
    }
    const rows = await res.json();
    if (!Array.isArray(rows)) return { tokens: [] };
    const tokens = rows.map(r => ({
      token_id: r.access_token,
      token_prefix: r.access_token ? `${r.access_token.slice(0, 12)}...` : 'mrc_oauth...',
      client_id: r.client_id,
      user_id: r.user_id,
      user_email: r.user_email || userEmail,
      resource: r.resource,
      expires_at: r.expires_at,
      created_at: r.created_at
    }));
    return { tokens };
  } catch (e) {
    console.error('Error listing oauth tokens:', e);
    return { tokens: [] };
  }
}

export async function revokeOAuthToken(tokenIdOrAccessToken, su, sk) {
  const res = await sbFetch(`${su}/rest/v1/oauth_tokens?access_token=eq.${encodeURIComponent(tokenIdOrAccessToken)}`, {
    method: 'PATCH',
    headers: { 'apikey': sk, 'Authorization': `Bearer ${sk}`, 'Content-Type': 'application/json' },
    body: JSON.stringify({ revoked: true })
  });
  if (!res.ok) throw new Error('Failed to revoke OAuth token');
  return { revoked: true };
}

// ═══════════════════════════════════════════════════════════════
// CONTENT HANDLERS
// ═══════════════════════════════════════════════════════════════

// Tool definitions, in the order they appear in tools/list (see tools/index.js).
export function definitions() {
  return [
    { name: 'apikeys_list', description: 'List your active API keys', inputSchema: { type: 'object', properties: {} } },
    { name: 'apikeys_create', description: 'Generate a new API key', inputSchema: { type: 'object', properties: { name: { type: 'string' }, expires_in_days: { type: 'number' } }, required: ['name'] } },
    { name: 'apikeys_revoke', description: 'Revoke an API key by ID', inputSchema: { type: 'object', properties: { key_id: { type: 'string' } }, required: ['key_id'] } },
    { name: 'oauth_tokens_list', description: 'List your active OAuth connector tokens (Claude/MCP)', inputSchema: { type: 'object', properties: {} } },
    { name: 'oauth_tokens_revoke', description: 'Revoke an OAuth connector token by ID', inputSchema: { type: 'object', properties: { token_id: { type: 'string' } }, required: ['token_id'] } },
  ];
}

// Handles this module's tool calls. Returns NOT_HANDLED when m is not one of them.
export async function route(m, params, ctx) {
  const { auth, roles, su, sk, maxKeys } = ctx;
  if (m === 'apikeys_list') {
    if (!roles.canUseApiKeys) throw err403('Authenticated account required to manage API keys');
    return listApiKeys(auth.userId, su, sk);
  }
  if (m === 'apikeys_create') {
    if (!roles.canUseApiKeys) throw err403('Authenticated account required to create API keys');
    return createApiKey(auth.userId, params, su, sk, maxKeys);
  }
  if (m === 'apikeys_revoke') {
    if (!roles.canUseApiKeys) throw err403('Authenticated account required to revoke API keys');
    const res = await revokeApiKey(auth.userId, params, su, sk);
    await logAction(auth.email, 'mcp_apikey_revoke', { key_id: params.key_id }, su, sk);
    return res;
  }
  if (m === 'oauth_tokens_list') {
    if (!roles.canUseApiKeys) throw err403('Authenticated account required to view OAuth tokens');
    return listOAuthTokens(auth.userId, auth.email, roles.isSuperAdmin, su, sk);
  }
  if (m === 'oauth_tokens_revoke') {
    if (!roles.canUseApiKeys) throw err403('Authenticated account required to revoke OAuth tokens');
    if (!params.token_id && !params.access_token) throw err400('Missing params.token_id or params.access_token');
    const res = await revokeOAuthToken(params.token_id || params.access_token, su, sk);
    await logAction(auth.email, 'mcp_oauth_revoke', { token_id: params.token_id || params.access_token }, su, sk);
    return res;
  }
  return NOT_HANDLED;
}
