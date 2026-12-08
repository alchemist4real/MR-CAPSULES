// MCP audit rows in public.activity_logs.
// Live columns: id, log_id (text, unique), type, time, user_name, email, dev_str, created_at.
// Same row shape as api/admin.js log_activity and the app's presence rows
// (log_id `${type}_${email}_${ms}`, time = ISO now); MCP rows use type `mcp:<action>` and keep
// their details as compact JSON in dev_str. File content is never logged.

import { randomBytes } from 'crypto';

const DEV_STR_MAX = 500;
const LONG_VALUE_MAX = 200;
// Keys whose value is file content: replaced by their length when longer than LONG_VALUE_MAX.
const CONTENT_KEYS = /^(content|content_?base64|content_?gzip_?base64|chunk|chunk_?base64|data|base64|body|file)$/i;

// Copy of details with file content and other long strings replaced by a length marker.
export function redactDetails(value, depth = 0) {
  if (value === null || value === undefined) return value;
  if (typeof value === 'string') {
    return value.length > LONG_VALUE_MAX ? `[${value.length} chars]` : value;
  }
  if (typeof value !== 'object') return value;
  if (depth > 4) return '[nested]';
  if (Array.isArray(value)) {
    const items = value.slice(0, 20).map(v => redactDetails(v, depth + 1));
    if (value.length > 20) items.push(`[+${value.length - 20} more]`);
    return items;
  }
  const out = {};
  for (const [k, v] of Object.entries(value)) {
    if (CONTENT_KEYS.test(k) && typeof v === 'string' && v.length > LONG_VALUE_MAX) {
      out[k] = { length: v.length };
    } else {
      out[k] = redactDetails(v, depth + 1);
    }
  }
  return out;
}

// dev_str value: compact JSON of the redacted details, at most DEV_STR_MAX characters.
export function detailsToDevStr(details) {
  if (details === undefined || details === null) return null;
  let s;
  try { s = JSON.stringify(redactDetails(details)); } catch (e) { s = '"[unserializable]"'; }
  if (s.length > DEV_STR_MAX) s = s.slice(0, DEV_STR_MAX - 1) + '…';
  return s;
}

// Row for one MCP action. action is the old hand-picked string (e.g. 'mcp_upload'); the
// leading 'mcp_' is dropped so the type reads 'mcp:upload'.
export function buildActivityRow(email, action, details, userName = null) {
  const name = String(action || 'action').replace(/^mcp_/, '');
  const type = `mcp:${name}`;
  const who = email || 'unknown';
  const now = new Date();
  return {
    log_id: `${type}_${who}_${now.getTime()}_${randomBytes(4).toString('hex')}`,
    type,
    time: now.toISOString(),
    user_name: userName || email || null,
    email: email || null,
    dev_str: detailsToDevStr(details)
  };
}

// Fire one audit row. Never throws; a failed insert is reported on stderr, not to the caller.
export async function logAction(adminEmail, action, details, su, sk, userName = null) {
  if (!su || !sk) return;
  try {
    const res = await fetch(`${su}/rest/v1/activity_logs`, {
      method: 'POST',
      headers: { 'apikey': sk, 'Authorization': `Bearer ${sk}`, 'Content-Type': 'application/json', 'Prefer': 'return=minimal' },
      body: JSON.stringify(buildActivityRow(adminEmail, action, details, userName))
    });
    if (res && !res.ok) console.error(`[activity_logs] insert failed (HTTP ${res.status}) for ${action}`);
  } catch (e) {
    console.error(`[activity_logs] insert error for ${action}: ${e?.message || e}`);
  }
}
