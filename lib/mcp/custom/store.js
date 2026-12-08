// Storage for custom MCP tools: public.mcp_custom_tools (service role only; see
// supabase/migrations/20261208120000_mcp_custom_tools.sql), read through a short per-instance cache.
// Loading never throws: when the table is missing or the database is unreachable, the error goes to
// stderr and the caller sees no custom tools (built-in tools keep working).

import { restHeaders, sbFetch } from '../../supabase.js';
import { normalizeDefinition } from './definition.js';

const TABLE = 'mcp_custom_tools';
const CACHE_TTL_MS = 30000;
const FAILURE_TTL_MS = 10000;
const LOAD_TIMEOUT_MS = 4000;
const WRITE_TIMEOUT_MS = 8000;

const statusErr = (status, msg) => { const e = new Error(msg); e.statusCode = status; return e; };
const timeoutSignal = ms => (typeof AbortSignal !== 'undefined' && AbortSignal.timeout ? AbortSignal.timeout(ms) : undefined);

// Stored row -> runnable definition (re-validated against the current built-in registry).
export function rowToDefinition(row) {
  const def = normalizeDefinition({
    name: row.name, description: row.description, inputSchema: row.input_schema, steps: row.steps,
    output: row.output, min_role: row.min_role, enabled: row.enabled,
  });
  def.version = row.version || 1;
  if (row.updated_at) def.updated_at = row.updated_at;
  if (row.created_by) def.created_by = row.created_by;
  return def;
}

export function definitionToRow(def) {
  return { name: def.name, description: def.description, input_schema: def.inputSchema, steps: def.steps, output: def.output, min_role: def.min_role, enabled: def.enabled };
}

// ── cache of enabled tools ─────────────────────────────────────────────────
let cache = { at: -Infinity, ttl: 0, su: null, tools: [] };
let inflight = null;

export function invalidateCustomToolCache() {
  cache = { at: -Infinity, ttl: 0, su: null, tools: [] };
}

// Enabled, valid custom tools. Cached ~30 s per warm instance; [] when storage is unavailable.
export async function loadActiveCustomTools(su, sk) {
  if (!su || !sk) return [];
  if (cache.su === su && performance.now() - cache.at < cache.ttl) return cache.tools;
  if (inflight) return inflight;
  inflight = (async () => {
    try {
      const res = await sbFetch(`${su}/rest/v1/${TABLE}?enabled=eq.true&select=*&order=name.asc`, {
        headers: restHeaders(sk), signal: timeoutSignal(LOAD_TIMEOUT_MS)
      }, 1);
      if (!res || !res.ok) throw new Error(`HTTP ${res ? res.status : 'no response'}${res ? ': ' + (await res.text().catch(() => '')).slice(0, 200) : ''}`);
      const rows = await res.json();
      if (!Array.isArray(rows)) throw new Error('unexpected response (not an array)');
      const tools = [];
      for (const row of rows) {
        try { tools.push(rowToDefinition(row)); } catch (e) { console.error(`[mcp_custom_tools] skipping invalid tool "${row && row.name}": ${e.message}`); }
      }
      cache = { at: performance.now(), ttl: CACHE_TTL_MS, su, tools };
    } catch (e) {
      console.error(`[mcp_custom_tools] load failed: ${e && e.message ? e.message : e}`);
      // Keep serving the last good list for a short while (flaky networks); empty if there was none.
      cache = { at: performance.now(), ttl: FAILURE_TTL_MS, su, tools: cache.su === su ? cache.tools : [] };
    } finally {
      inflight = null;
    }
    return cache.tools;
  })();
  return inflight;
}

export async function findCustomTool(name, su, sk) {
  return (await loadActiveCustomTools(su, sk)).find(t => t.name === name) || null;
}

// ── direct table access (management tools) ─────────────────────────────────
async function req(su, sk, path, { method = 'GET', body, prefer, okStatuses = [] } = {}) {
  if (!su || !sk) throw statusErr(500, 'Custom tool storage is not configured');
  let res;
  try {
    res = await sbFetch(`${su}/rest/v1/${TABLE}${path}`, {
      method,
      headers: { ...restHeaders(sk), 'Content-Type': 'application/json', ...(prefer ? { 'Prefer': prefer } : {}) },
      body: body === undefined ? undefined : JSON.stringify(body),
      signal: timeoutSignal(WRITE_TIMEOUT_MS)
    }, method === 'GET' ? 2 : 0);
  } catch (e) {
    throw statusErr(503, `Custom tool storage unreachable: ${e.message || e}`);
  }
  const text = await res.text().catch(() => '');
  let data = null;
  try { data = text ? JSON.parse(text) : null; } catch (e) { data = text; }
  if (res.ok || okStatuses.includes(res.status)) return { status: res.status, data };
  const msg = (data && typeof data === 'object' && (data.message || data.hint)) || String(text).slice(0, 200);
  if (res.status === 404 || /PGRST205|does not exist|schema cache/i.test(msg)) {
    throw statusErr(503, `Custom tool storage unavailable: table public.${TABLE} is missing (apply supabase/migrations/20261208120000_mcp_custom_tools.sql)`);
  }
  throw statusErr(502, `Custom tool storage error (HTTP ${res.status}): ${msg}`);
}

const enc = encodeURIComponent;

export async function getToolRow(su, sk, name) {
  const { data } = await req(su, sk, `?name=eq.${enc(name)}&select=*`);
  return Array.isArray(data) && data.length ? data[0] : null;
}

export async function listToolRows(su, sk) {
  const { data } = await req(su, sk, '?select=*&order=name.asc');
  return Array.isArray(data) ? data : [];
}

// Insert; null when the name already exists (lost a race with another writer).
export async function insertToolRow(su, sk, row) {
  const { status, data } = await req(su, sk, '', { method: 'POST', body: row, prefer: 'return=representation', okStatuses: [409] });
  if (status === 409) return null;
  return Array.isArray(data) ? data[0] || row : row;
}

// Update guarded by the expected version (optimistic concurrency); null when it changed meanwhile.
export async function updateToolRow(su, sk, name, expectedVersion, patch) {
  const { data } = await req(su, sk, `?name=eq.${enc(name)}&version=eq.${Number(expectedVersion)}`, { method: 'PATCH', body: patch, prefer: 'return=representation' });
  return Array.isArray(data) && data.length ? data[0] : null;
}

// Number of rows removed (0 when the tool did not exist).
export async function deleteToolRow(su, sk, name) {
  const { data } = await req(su, sk, `?name=eq.${enc(name)}`, { method: 'DELETE', prefer: 'return=representation' });
  return Array.isArray(data) ? data.length : 0;
}
