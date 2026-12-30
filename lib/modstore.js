// Cloud save for module progress (/api/modstore).
// Every localStorage key a module writes is kept in a private GitHub repo, one
// file per account and module: saves/<user id>/<module hash>.json
//   { v, userId, username, module, updatedAt, data: { key: value }, ts: { key: ms } }
// Nothing is stored or returned until the user has agreed. Their choice sits in
// the account's app_metadata, which only the server can change.
//
//   GET                                       -> { consent }
//   POST { action: 'consent', status }        -> granted | declined
//   POST { action: 'sync', items: [{ module, data, ts }] } -> merged copies
//   POST { action: 'forget' }                 -> deletes the files, turns sync off
//
// GitHub allows about 80 writes a minute and 500 an hour for the whole token, so
// one sync is one write (several modules: one commit) and the app spaces them out.
import crypto from 'crypto';
import '../js/app/sync-merge.js';
import { SUPABASE_URL, getSupabaseAnonKey } from './supabase.js';

const { merge, same } = globalThis.MrcMerge;

export const CONSENT_VERSION = 1;
const UUID_RE = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
const SAFE_MODULE_RE = /^content\/.+\.html$/i;
const SENSITIVE_KEY_RE = /^sb-|supabase|auth|token|password|secret|^mrc_mod/i;
const FORBIDDEN_KEYS = new Set(['__proto__', 'constructor', 'prototype']);
const MAX_MODULE_BYTES = 512 * 1024;
const MAX_KEYS = 400;
const MAX_ITEMS = 60;
const MAX_TRIES = 5;

function normalizeModulePath(raw) {
  const clean = String(raw || '').trim().replace(/\\/g, '/').replace(/^\/+/, '');
  if (!clean || clean.includes('..') || clean.length > 260 || /[\x00-\x1f\x7f]/.test(clean)) return null;
  return SAFE_MODULE_RE.test(clean) ? clean : null;
}

function cleanCopy(rawData, rawTs) {
  const now = Date.now();
  const out = { data: {}, ts: {} };
  const ok = (k) => k && k.length <= 160 && k.isWellFormed() && !FORBIDDEN_KEYS.has(k) && !SENSITIVE_KEY_RE.test(k);
  const obj = (o) => (o && typeof o === 'object' && !Array.isArray(o) ? o : {});
  // half an emoji can't be written to a file
  for (const [k, v] of Object.entries(obj(rawData))) {
    if (ok(k) && v !== null && v !== undefined) out.data[k] = String(v).toWellFormed();
  }
  for (const [k, v] of Object.entries(obj(rawTs))) {
    const t = Math.floor(Number(v));
    // a device clock that runs ahead must not win forever
    if (ok(k) && t > 0) out.ts[k] = Math.min(t, now);
  }
  return out;
}

async function verifyCaller(req) {
  const m = /^Bearer\s+(\S+)$/i.exec(String(req.headers.authorization || '').trim());
  if (!m) return { status: 401, error: 'Missing authorization header' };
  const res = await fetch(`${SUPABASE_URL}/auth/v1/user`, {
    headers: { apikey: getSupabaseAnonKey(), Authorization: `Bearer ${m[1]}` },
  });
  if (!res.ok) return { status: 401, error: 'Invalid session token' };
  const user = await res.json().catch(() => null);
  if (!user || !UUID_RE.test(String(user.id || ''))) return { status: 401, error: 'Invalid user identity' };
  const email = String(user.email || '').toLowerCase();
  if (email.startsWith('guest_') || email.endsWith('@mrcapsules.com') || user.user_metadata?.is_guest === true) {
    return { status: 403, code: 'guest', error: 'Guest progress stays on this device.' };
  }
  const sync = user.app_metadata?.progress_sync;
  return {
    userId: user.id,
    username: String(user.user_metadata?.username || 'Student').slice(0, 48),
    consent: sync && sync.version === CONSENT_VERSION ? sync.status : null,
  };
}

async function writeConsent(userId, status) {
  const key = process.env.SUPABASE_SERVICE_ROLE_KEY;
  const res = await fetch(`${SUPABASE_URL}/auth/v1/admin/users/${userId}`, {
    method: 'PUT',
    headers: { apikey: key, Authorization: `Bearer ${key}`, 'Content-Type': 'application/json' },
    // merged into app_metadata; the other fields stay
    body: JSON.stringify({ app_metadata: { progress_sync: { status, version: CONSENT_VERSION, at: new Date().toISOString() } } }),
  });
  if (!res.ok) throw new Error(`Consent not saved (${res.status})`);
}

// ---- The repo ----

class SaveError extends Error {
  constructor(message, code) { super(message); this.code = code; }
}

const REPO = () => (process.env.GITHUB_MODSAVES_REPO || 'alchemist4real/mr-capsules-saves').trim();
const BRANCH = () => (process.env.GITHUB_MODSAVES_BRANCH || 'main').trim();

// Returns { status, json }. `expected` lists the error statuses the caller handles.
async function gh(path, { method = 'GET', body, expected = [] } = {}) {
  const res = await fetch(`https://api.github.com/repos/${REPO()}/${path}`, {
    method,
    cache: 'no-store',
    headers: {
      Accept: 'application/vnd.github+json',
      'User-Agent': 'mr-capsules-modstore',
      'X-GitHub-Api-Version': '2022-11-28',
      Authorization: `Bearer ${(process.env.GITHUB_TOKEN || '').trim()}`,
      ...(body ? { 'Content-Type': 'application/json' } : {}),
    },
    ...(body ? { body: JSON.stringify(body) } : {}),
  });
  const json = await res.json().catch(() => null);
  if (res.ok || expected.includes(res.status)) return { status: res.status, json };
  const limited = res.status === 429 || (res.status === 403 && /rate limit|abuse/i.test(json?.message || ''));
  throw new SaveError(`GitHub ${method} ${path.split('/')[0]} failed (${res.status})`, limited ? 'busy' : undefined);
}

const folder = (userId) => `saves/${userId}`;
function fileOf(userId, modulePath) {
  const hash = crypto.createHash('sha256').update(modulePath.toLowerCase(), 'utf8').digest('hex').slice(0, 24);
  return `${folder(userId)}/${hash}.json`;
}

async function readSave(file, ref) {
  const { status, json } = await gh(`contents/${file}?ref=${encodeURIComponent(ref)}`, { expected: [404] });
  if (status === 404) return { sha: null, copy: { data: {}, ts: {} } };
  let record;
  try { record = JSON.parse(Buffer.from(String(json.content || ''), 'base64').toString('utf8')); } catch { record = null; }
  // Never write over a file that can't be read
  if (!record || typeof record !== 'object') throw new SaveError('Save file is not readable');
  // Older files have one time for the whole module
  const at = Number(record.updatedAt) || 0;
  const ts = record.ts || Object.fromEntries(Object.keys(record.data || {}).map((k) => [k, at]));
  return { sha: json.sha, copy: cleanCopy(record.data, ts) };
}

async function head() {
  const { json } = await gh(`git/ref/heads/${BRANCH()}`);
  return json.object.sha;
}

// Several files in one commit on top of `parent`. False = the branch has moved on.
async function commit(parent, message, tree) {
  const { json: base } = await gh(`git/commits/${parent}`);
  const { json: made } = await gh('git/trees', { method: 'POST', body: { base_tree: base.tree.sha, tree } });
  const { json: next } = await gh('git/commits', { method: 'POST', body: { message, tree: made.sha, parents: [parent] } });
  const { status } = await gh(`git/refs/heads/${BRANCH()}`, { method: 'PATCH', body: { sha: next.sha, force: false }, expected: [409, 422] });
  return status === 200;
}

const pause = (attempt) => new Promise((r) => setTimeout(r, 60 + Math.random() * 150 * (attempt + 1)));

async function eachOf(list, work) {
  let next = 0;
  const worker = async () => { while (next < list.length) { const i = next++; await work(list[i]); } };
  await Promise.all(Array.from({ length: 8 }, worker));
}

// ---- Sync ----

async function syncItems(caller, items) {
  const out = items.map((item) => {
    const module = normalizeModulePath(item && item.module);
    if (!module) return { module: String((item && item.module) || ''), error: 'Invalid module path' };
    return { module, incoming: cleanCopy(item.data, item.ts), file: fileOf(caller.userId, module) };
  });
  // the same module twice in one request would write the same file twice
  const seen = new Set();
  let todo = out.filter((o) => {
    if (o.error) return false;
    if (seen.has(o.file)) { o.error = 'Sent twice'; return false; }
    seen.add(o.file);
    return true;
  });
  const done = (o, copy) => { o.data = copy.data; o.ts = copy.ts; };
  const label = `sync: ${caller.userId.slice(0, 8)}`;

  try {
    for (let attempt = 0; todo.length && attempt < MAX_TRIES; attempt += 1) {
      if (attempt) await pause(attempt);
      // Several files: read them all from the commit the new one is built on.
      const parent = todo.length > 1 ? await head() : null;
      const write = [];
      await eachOf(todo, async (o) => {
        const { sha, copy } = await readSave(o.file, parent || BRANCH());
        const next = merge(copy, o.incoming);
        if (same(copy, next)) return done(o, copy);
        if (Object.keys(next.data).length > MAX_KEYS || Object.keys(next.ts).length > MAX_KEYS
          || Buffer.byteLength(JSON.stringify(next)) > MAX_MODULE_BYTES) {
          o.error = 'Too much data in this module'; o.code = 'too_large';
          return;
        }
        write.push({ o, sha, next, text: JSON.stringify({
          v: 1, userId: caller.userId, username: caller.username, module: o.module, updatedAt: Date.now(), data: next.data, ts: next.ts,
        }) });
      });
      todo = write.map((w) => w.o);
      if (!write.length) break;

      let ok;
      if (write.length === 1) {
        const [w] = write;
        const { status } = await gh(`contents/${w.o.file}`, {
          method: 'PUT',
          body: { message: label, branch: BRANCH(), content: Buffer.from(w.text, 'utf8').toString('base64'), ...(w.sha ? { sha: w.sha } : {}) },
          expected: [409, 422],
        });
        ok = status === 200 || status === 201;
      } else {
        ok = await commit(parent, `${label} (${write.length} modules)`,
          write.map((w) => ({ path: w.o.file, mode: '100644', type: 'blob', content: w.text })));
      }
      if (ok) { write.forEach((w) => done(w.o, w.next)); todo = []; }
    }
    todo.forEach((o) => { o.error = 'Busy, try again'; });
  } catch (err) {
    console.error('[modstore]', err.message);
    todo.forEach((o) => { if (!o.data && !o.error) { o.error = 'Not saved, try again'; o.code = err.code; } });
  }
  return out.map(({ module, data, ts, error, code }) => (error ? { module, error, code } : { module, data, ts }));
}

async function deleteSaves(userId) {
  for (let attempt = 0; attempt < MAX_TRIES; attempt += 1) {
    if (attempt) await pause(attempt);
    const parent = await head();
    const { status, json } = await gh(`contents/${folder(userId)}?ref=${parent}`, { expected: [404] });
    if (status === 404 || !json.length) return;
    if (await commit(parent, `delete: ${userId.slice(0, 8)}`,
      json.map((f) => ({ path: f.path, mode: '100644', type: 'blob', sha: null })))) {
      // a folder listing stops at 1000 files: look again
      if (json.length < 1000) return;
    }
  }
  throw new SaveError('Saves not deleted', 'busy');
}

export default async function handler(req, res) {
  res.setHeader('Cache-Control', 'private, no-store');
  if (req.method === 'OPTIONS') return res.status(204).end();
  if (req.method !== 'GET' && req.method !== 'POST') return res.status(405).json({ error: 'Method not allowed' });
  if (!process.env.SUPABASE_SERVICE_ROLE_KEY || !process.env.GITHUB_TOKEN) return res.status(500).json({ error: 'Server not set up' });

  try {
    const caller = await verifyCaller(req);
    if (caller.error) return res.status(caller.status).json({ error: caller.error, code: caller.code });
    const { userId, consent } = caller;

    // Older copies of the app ask for ?module= or post without an action. They
    // have no consent screen, so they get a 403 and keep saving on the device.
    if (req.method === 'GET') {
      if (req.query?.module || req.query?.path) return res.status(403).json({ error: 'Reload the app to sync', code: 'reload' });
      return res.status(200).json({ consent });
    }

    let body = req.body;
    if (typeof body === 'string') { try { body = JSON.parse(body); } catch { body = null; } }
    body = body || {};

    if (body.action === 'consent') {
      if (!['granted', 'declined'].includes(body.status) || body.version !== CONSENT_VERSION) {
        return res.status(400).json({ error: 'Invalid consent' });
      }
      await writeConsent(userId, body.status);
      return res.status(200).json({ consent: body.status });
    }

    if (body.action === 'forget') {
      await writeConsent(userId, 'declined');
      await deleteSaves(userId);
      return res.status(200).json({ consent: 'declined', deleted: true });
    }

    if (body.action === 'sync') {
      if (consent !== 'granted') return res.status(403).json({ error: 'Sync is off', code: 'consent' });
      if (!Array.isArray(body.items) || !body.items.length || body.items.length > MAX_ITEMS) {
        return res.status(400).json({ error: `Send 1 to ${MAX_ITEMS} modules` });
      }
      return res.status(200).json({ items: await syncItems(caller, body.items) });
    }

    return res.status(403).json({ error: 'Reload the app to sync', code: 'reload' });
  } catch (err) {
    console.error('[modstore]', err.message);
    return res.status(500).json({ error: 'Cloud save failed' });
  }
}
