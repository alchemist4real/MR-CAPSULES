// api/modstore.js
// Authenticated cloud save & cross-device sync for sandboxed Mr. Capsules modules.
// Stores per-user, per-module JSON in private GitHub repo (default: alchemist4real/mr-capsules-saves).
import crypto from 'crypto';

const DEFAULT_SUPABASE_URL = 'https://hdhvrlkizorscvehttzd.supabase.co';
const DEFAULT_SUPABASE_ANON_KEY = 'eyJhbGciOiJIUzI1NiIsInR5cCI6IkpXVCJ9.eyJpc3MiOiJzdXBhYmFzZSIsInJlZiI6ImhkaHZybGtpem9yc2N2ZWh0dHpkIiwicm9sZSI6ImFub24iLCJpYXQiOjE3NzcyNjMwNzIsImV4cCI6MjA5MjgzOTA3Mn0.m6L3oEVAfyp2TjYmBCfDRo_30rdsWLEsGVZzRZIy3MU';
const DEFAULT_SAVES_REPO = 'alchemist4real/mr-capsules-saves';
const UUID_RE = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
const SAFE_MODULE_RE = /^content\/.+\.html$/i;
const SENSITIVE_KEY_RE = /^sb-|supabase|auth|token|password|secret|^mrc_modstore:/i;
const FORBIDDEN_KEYS = new Set(['__proto__', 'constructor', 'prototype']);
const MAX_DATA_BYTES = 512 * 1024;
const MAX_KEYS = 80;
const MAX_RETRIES = 3;
const MAX_CACHE_ENTRIES = 300;

const ETAG_CACHE = new Map();

function setCache(key, entry) {
  if (ETAG_CACHE.has(key)) ETAG_CACHE.delete(key);
  else if (ETAG_CACHE.size >= MAX_CACHE_ENTRIES) {
    const oldest = ETAG_CACHE.keys().next().value;
    if (oldest) ETAG_CACHE.delete(oldest);
  }
  ETAG_CACHE.set(key, entry);
}

function bearerToken(req) {
  const m = /^Bearer\s+(\S+)$/i.exec(String(req.headers.authorization || '').trim());
  return m ? m[1] : null;
}

function normalizeModulePath(raw) {
  const clean = String(raw || '').trim().replace(/\\/g, '/').replace(/^\/+/, '');
  if (!clean || clean.includes('..') || clean.length > 260) return null;
  if (/[\x00-\x1f\x7f]/.test(clean)) return null;
  if (!SAFE_MODULE_RE.test(clean)) return null;
  return clean;
}

function moduleHash(modulePath) {
  return crypto.createHash('sha256').update(modulePath.toLowerCase(), 'utf8').digest('hex').slice(0, 24);
}

function sanitizeStoreData(raw) {
  if (!raw || typeof raw !== 'object' || Array.isArray(raw)) return {};
  const out = {};
  const keys = Object.keys(raw);
  let count = 0;
  for (const k of keys) {
    if (count >= MAX_KEYS) break;
    if (typeof k !== 'string' || !k || k.length > 160) continue;
    if (FORBIDDEN_KEYS.has(k) || SENSITIVE_KEY_RE.test(k)) continue;
    const v = raw[k];
    if (v === null || v === undefined) continue;
    out[k] = String(v);
    count += 1;
  }
  return out;
}

function mergeKampungPenyebut(baseStr, incStr) {
  let a, b;
  try { a = JSON.parse(baseStr); } catch { return incStr; }
  try { b = JSON.parse(incStr); } catch { return baseStr; }
  if (!a || typeof a !== 'object' || a.v !== 1) return incStr;
  if (!b || typeof b !== 'object' || b.v !== 1) return baseStr;

  const merged = { ...a, ...b, v: 1 };

  const sk = { ...(a.sk && typeof a.sk === 'object' ? a.sk : {}) };
  const incSk = b.sk && typeof b.sk === 'object' ? b.sk : {};
  for (const id of Object.keys(incSk)) {
    if (FORBIDDEN_KEYS.has(id)) continue;
    const prev = sk[id];
    const next = incSk[id];
    if (!next || typeof next !== 'object') continue;
    if (!prev || (Number(next.n) || 0) > (Number(prev.n) || 0) || ((Number(next.n) || 0) === (Number(prev.n) || 0) && (Number(next.m) || 0) > (Number(prev.m) || 0))) {
      sk[id] = next;
    }
  }
  merged.sk = sk;

  const wg = { ...(a.wg && typeof a.wg === 'object' ? a.wg : {}) };
  const incWg = b.wg && typeof b.wg === 'object' ? b.wg : {};
  for (const id of Object.keys(incWg)) {
    if (FORBIDDEN_KEYS.has(id)) continue;
    const av = wg[id] === undefined ? -1 : Number(wg[id]);
    const bv = Number(incWg[id]);
    if (Number.isFinite(bv)) wg[id] = Math.max(Number.isFinite(av) ? av : -1, bv);
  }
  merged.wg = wg;

  for (const field of ['kb', 'tb', 'cb', 'sc']) {
    const map = { ...(a[field] && typeof a[field] === 'object' ? a[field] : {}) };
    const incMap = b[field] && typeof b[field] === 'object' ? b[field] : {};
    for (const id of Object.keys(incMap)) {
      if (FORBIDDEN_KEYS.has(id)) continue;
      const prev = map[id];
      const next = incMap[id];
      if (!next || typeof next !== 'object') continue;
      if (!prev || (Number(next.n) || 0) > (Number(prev.n) || 0)) {
        map[id] = next;
      }
    }
    if (Object.keys(map).length > 0 || a[field] || b[field]) merged[field] = map;
  }

  const seenEx = new Set();
  const exList = [];
  for (const list of [Array.isArray(b.ex) ? b.ex : [], Array.isArray(a.ex) ? a.ex : []]) {
    for (const entry of list) {
      if (!entry || typeof entry !== 'object') continue;
      const sig = String(entry.d || '') + JSON.stringify(entry.r || []);
      if (seenEx.has(sig)) continue;
      seenEx.add(sig);
      exList.push(entry);
      if (exList.length >= 8) break;
    }
    if (exList.length >= 8) break;
  }
  merged.ex = exList;

  merged.coins = Math.max(Number(a.coins) || 0, Number(b.coins) || 0);
  merged.best = Math.max(Number(a.best) || 0, Number(b.best) || 0);
  merged.streak = Math.max(Number(a.streak) || 0, Number(b.streak) || 0);
  merged.solved = Math.max(Number(a.solved) || 0, Number(b.solved) || 0);
  merged.name = (typeof b.name === 'string' && b.name.trim()) ? b.name : (typeof a.name === 'string' ? a.name : '');

  if (a.day && b.day && a.day === b.day) {
    merged.day = a.day;
    merged.dc = Math.max(Number(a.dc) || 0, Number(b.dc) || 0);
    merged.cd = Boolean(a.cd || b.cd);
  } else if (String(b.day || '') >= String(a.day || '')) {
    merged.day = b.day || '';
    merged.dc = Number(b.dc) || 0;
    merged.cd = Boolean(b.cd);
  } else {
    merged.day = a.day || '';
    merged.dc = Number(a.dc) || 0;
    merged.cd = Boolean(a.cd);
  }

  return JSON.stringify(merged);
}

function mergeModuleData(baseData, incData) {
  const merged = { ...baseData };
  for (const k of Object.keys(incData)) {
    if (FORBIDDEN_KEYS.has(k)) continue;
    if (k === 'kampung-penyebut-v1' && typeof baseData[k] === 'string') {
      merged[k] = mergeKampungPenyebut(baseData[k], incData[k]);
    } else {
      merged[k] = incData[k];
    }
  }
  return merged;
}

class GitHubConflictError extends Error {
  constructor(status, message) {
    super(message);
    this.status = status;
  }
}

async function ghFetch(url, token, init = {}, extraHeaders = {}) {
  const headers = {
    Accept: 'application/vnd.github+json',
    'User-Agent': 'mr-capsules-modstore',
    'X-GitHub-Api-Version': '2022-11-28',
    ...(token ? { Authorization: `Bearer ${token}` } : {}),
    ...(init.body ? { 'Content-Type': 'application/json' } : {}),
    ...extraHeaders,
  };
  return fetch(url, { ...init, cache: 'no-store', headers });
}

async function readSaveFile(repo, branch, token, filePath) {
  const cacheKey = `${repo}:${branch}:${filePath}`;
  const cached = ETAG_CACHE.get(cacheKey);
  const url = `https://api.github.com/repos/${repo}/contents/${filePath}?ref=${encodeURIComponent(branch)}`;
  const extra = cached && cached.etag ? { 'If-None-Match': cached.etag } : {};
  const res = await ghFetch(url, token, {}, extra);

  if (res.status === 304 && cached) {
    return { record: cached.record, sha: cached.sha };
  }
  if (res.status === 404) {
    ETAG_CACHE.delete(cacheKey);
    return { record: null, sha: null };
  }
  if (!res.ok) {
    const errText = await res.text().catch(() => '');
    throw new Error(`GitHub read failed (${res.status}): ${errText.slice(0, 180)}`);
  }

  const json = await res.json();
  let decoded = '';
  if (json.content) {
    decoded = Buffer.from(String(json.content).replace(/\n/g, ''), 'base64').toString('utf8').replace(/^\uFEFF/, '').trim();
  } else if (json.sha) {
    const bRes = await ghFetch(`https://api.github.com/repos/${repo}/git/blobs/${encodeURIComponent(json.sha)}`, token);
    if (!bRes.ok) throw new Error(`GitHub blob read failed (${bRes.status})`);
    const bJson = await bRes.json();
    decoded = bJson.content ? Buffer.from(String(bJson.content).replace(/\n/g, ''), 'base64').toString('utf8').replace(/^\uFEFF/, '').trim() : '';
  }

  if (!decoded) return { record: null, sha: json.sha || null };
  const record = JSON.parse(decoded);
  const etag = res.headers && typeof res.headers.get === 'function' ? (res.headers.get('etag') || '').trim() : '';
  if (etag) setCache(cacheKey, { etag, sha: json.sha || null, record });
  return { record, sha: json.sha || null };
}

async function writeSaveFile(repo, branch, token, filePath, record, message, sha) {
  const cacheKey = `${repo}:${branch}:${filePath}`;
  const url = `https://api.github.com/repos/${repo}/contents/${filePath}`;
  const body = {
    message,
    content: Buffer.from(JSON.stringify(record), 'utf8').toString('base64'),
    branch,
    ...(sha ? { sha } : {}),
  };
  const res = await ghFetch(url, token, { method: 'PUT', body: JSON.stringify(body) });
  if (res.status === 409 || res.status === 422) {
    ETAG_CACHE.delete(cacheKey);
    const errText = await res.text().catch(() => '');
    throw new GitHubConflictError(res.status, `GitHub SHA conflict (${res.status}): ${errText.slice(0, 160)}`);
  }
  if (!res.ok) {
    const errText = await res.text().catch(() => '');
    throw new Error(`GitHub write failed (${res.status}): ${errText.slice(0, 180)}`);
  }
  ETAG_CACHE.delete(cacheKey);
}

async function verifyCaller(req, supabaseUrl, anonKey) {
  const token = bearerToken(req);
  if (!token) return { status: 401, error: 'Missing authorization header' };
  const userRes = await fetch(`${supabaseUrl}/auth/v1/user`, {
    headers: { apikey: anonKey, Authorization: `Bearer ${token}` },
  });
  if (!userRes.ok) return { status: 401, error: 'Invalid session token' };
  const user = await userRes.json().catch(() => null);
  const userId = user && typeof user.id === 'string' ? user.id : '';
  if (!UUID_RE.test(userId)) return { status: 401, error: 'Invalid user identity' };
  const email = String(user.email || '').toLowerCase();
  const isGuest = email.startsWith('guest_') || email.endsWith('@mrcapsules.com') || user?.user_metadata?.is_guest === true;
  if (isGuest) {
    return {
      status: 403,
      guest: true,
      error: 'Guest accounts save locally only. Sign in with a student account for cloud sync.',
    };
  }
  const username = String(user?.user_metadata?.username || (email ? email.split('@')[0] : 'Student')).slice(0, 48);
  return { userId, email, username };
}

export default async function handler(req, res) {
  res.setHeader('Cache-Control', 'private, no-store');
  res.setHeader('Access-Control-Allow-Origin', '*');
  res.setHeader('Access-Control-Allow-Methods', 'GET, POST, OPTIONS');
  res.setHeader('Access-Control-Allow-Headers', 'Content-Type, Authorization');

  if (req.method === 'OPTIONS') return res.status(204).end();

  const supabaseUrl = process.env.SUPABASE_URL || DEFAULT_SUPABASE_URL;
  const anonKey = process.env.SUPABASE_ANON_KEY || DEFAULT_SUPABASE_ANON_KEY;
  const ghToken = (process.env.GITHUB_TOKEN || '').trim();
  const repo = (process.env.GITHUB_MODSAVES_REPO || DEFAULT_SAVES_REPO).trim();
  const branch = (process.env.GITHUB_MODSAVES_BRANCH || 'main').trim();

  let caller;
  try {
    caller = await verifyCaller(req, supabaseUrl, anonKey);
  } catch {
    return res.status(502).json({ error: 'Unable to verify account session' });
  }
  if (caller.error) {
    return res.status(caller.status).json({ error: caller.error, ...(caller.guest ? { guest: true } : {}) });
  }

  if (!ghToken) {
    return res.status(500).json({ error: 'GITHUB_TOKEN is not configured on server' });
  }

  if (req.method === 'GET') {
    const modPath = normalizeModulePath(req.query?.module || req.query?.path);
    if (!modPath) return res.status(400).json({ error: 'Invalid module path' });

    const hash = moduleHash(modPath);
    const filePath = `saves/${caller.userId}/${hash}.json`;
    try {
      const { record } = await readSaveFile(repo, branch, ghToken, filePath);
      if (!record || !record.data) {
        return res.status(200).json({
          ok: true,
          exists: false,
          module: modPath,
          data: {},
          updatedAt: 0,
          username: caller.username,
        });
      }
      const sinceRaw = req.query?.since;
      const sinceNum = sinceRaw !== undefined && String(sinceRaw).trim() !== '' ? Number(sinceRaw) : NaN;
      if (Number.isFinite(sinceNum) && sinceNum >= 0 && (Number(record.updatedAt) || 0) <= sinceNum) {
        return res.status(200).json({
          ok: true,
          exists: true,
          unchanged: true,
          updatedAt: Number(record.updatedAt) || 0,
          username: caller.username,
        });
      }
      return res.status(200).json({
        ok: true,
        exists: true,
        module: modPath,
        data: sanitizeStoreData(record.data),
        updatedAt: Number(record.updatedAt) || 0,
        username: caller.username,
      });
    } catch (err) {
      return res.status(500).json({ error: err instanceof Error ? err.message : 'Cloud read failed' });
    }
  }

  if (req.method === 'POST') {
    let body = {};
    try {
      body = (typeof req.body === 'string' ? JSON.parse(req.body) : req.body) || {};
    } catch {
      return res.status(400).json({ error: 'Invalid JSON body' });
    }
    const modPath = normalizeModulePath(body.module || body.path);
    if (!modPath) return res.status(400).json({ error: 'Invalid module path' });

    const incomingData = sanitizeStoreData(body.data);
    const incomingJson = JSON.stringify(incomingData);
    if (incomingJson.length > MAX_DATA_BYTES) {
      return res.status(413).json({ error: 'Module save payload exceeds 512 KB limit' });
    }
    const replace = body.replace === true;
    const hash = moduleHash(modPath);
    const filePath = `saves/${caller.userId}/${hash}.json`;

    for (let attempt = 0; attempt < MAX_RETRIES; attempt += 1) {
      try {
        const { record: existing, sha } = await readSaveFile(repo, branch, ghToken, filePath);
        const existingData = existing && existing.data ? sanitizeStoreData(existing.data) : {};
        const nextData = (!replace && existing) ? mergeModuleData(existingData, incomingData) : incomingData;
        const nextDataJson = JSON.stringify(nextData);
        if (nextDataJson.length > MAX_DATA_BYTES) {
          return res.status(413).json({ error: 'Merged module save exceeds 512 KB limit' });
        }
        if (existing && JSON.stringify(existingData) === nextDataJson) {
          return res.status(200).json({
            ok: true,
            unchanged: true,
            module: modPath,
            data: existingData,
            updatedAt: Number(existing.updatedAt) || 0,
            username: caller.username,
          });
        }
        const now = Date.now();
        const nextRecord = {
          v: 1,
          userId: caller.userId,
          username: caller.username,
          module: modPath,
          updatedAt: now,
          data: nextData,
        };
        await writeSaveFile(
          repo,
          branch,
          ghToken,
          filePath,
          nextRecord,
          `sync: ${caller.userId.slice(0, 8)} ${hash.slice(0, 8)}`,
          sha,
        );
        return res.status(200).json({
          ok: true,
          module: modPath,
          data: nextData,
          updatedAt: now,
          merged: Boolean(existing && !replace),
          username: caller.username,
        });
      } catch (err) {
        if (err instanceof GitHubConflictError && attempt < MAX_RETRIES - 1) {
          await new Promise((r) => setTimeout(r, 60 + attempt * 80));
          continue;
        }
        if (err instanceof GitHubConflictError) {
          return res.status(409).json({ error: 'Concurrent save conflict; retry shortly' });
        }
        return res.status(500).json({ error: err instanceof Error ? err.message : 'Cloud write failed' });
      }
    }
  }

  return res.status(405).json({ error: 'Method not allowed' });
}
