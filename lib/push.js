// lib/push.js
// Web Push (VAPID) subscription store and broadcaster, routed via api/device.js
// to stay within Vercel Hobby's 12-function limit.
// Subscriptions live in the private saves repo (push/subscriptions.json).
import crypto from 'crypto';
import { sendNotification, setVapidDetails } from 'web-push';

const DEFAULT_SUPABASE_URL = 'https://hdhvrlkizorscvehttzd.supabase.co';
const DEFAULT_SUPABASE_ANON_KEY = 'eyJhbGciOiJIUzI1NiIsInR5cCI6IkpXVCJ9.eyJpc3MiOiJzdXBhYmFzZSIsInJlZiI6ImhkaHZybGtpem9yc2N2ZWh0dHpkIiwicm9sZSI6ImFub24iLCJpYXQiOjE3NzcyNjMwNzIsImV4cCI6MjA5MjgzOTA3Mn0.m6L3oEVAfyp2TjYmBCfDRo_30rdsWLEsGVZzRZIy3MU';
const DEFAULT_SAVES_REPO = 'alchemist4real/mr-capsules-saves';
const REALTIME_TOPIC = 'mrc-content-updates';
const REALTIME_EVENT = 'content_updated';
const SUBS_FILE = 'push/subscriptions.json';
const MAX_SUBS = 2000;
const MAX_RETRIES = 3;
const BATCH_SIZE = 20;

const ALLOWED_PUSH_HOST_RE = /(^|\.)(googleapis\.com|push\.apple\.com|push\.services\.mozilla\.com|notify\.windows\.com|push\.samsung\.com|push\.opera\.com|push\.yandex\.ru)$/i;

class ConflictError extends Error {
  constructor(msg) {
    super(msg);
    this.isConflict = true;
  }
}

function bearerToken(req) {
  const m = /^Bearer\s+(\S+)$/i.exec(String(req.headers.authorization || '').trim());
  return m ? m[1] : null;
}

function timingSafeMatch(a, b) {
  const sa = String(a || '');
  const sb = String(b || '');
  if (!sa || !sb) return false;
  const ba = Buffer.from(sa, 'utf8');
  const bb = Buffer.from(sb, 'utf8');
  if (ba.length !== bb.length) return false;
  return crypto.timingSafeEqual(ba, bb);
}

function endpointHash(endpoint) {
  return crypto.createHash('sha256').update(String(endpoint), 'utf8').digest('hex').slice(0, 32);
}

function validateSubscription(raw) {
  if (!raw || typeof raw !== 'object') return null;
  const endpoint = String(raw.endpoint || '').trim();
  if (!endpoint || endpoint.length > 1200) return null;
  let parsed;
  try {
    parsed = new URL(endpoint);
  } catch {
    return null;
  }
  if (parsed.protocol !== 'https:') return null;
  if (!ALLOWED_PUSH_HOST_RE.test(parsed.hostname)) return null;

  const p256dh = String(raw.keys?.p256dh || '').trim();
  const auth = String(raw.keys?.auth || '').trim();
  if (!p256dh || !auth || p256dh.length > 200 || auth.length > 100) return null;
  if (!/^[A-Za-z0-9\-_]+={0,2}$/.test(p256dh) || !/^[A-Za-z0-9\-_]+={0,2}$/.test(auth)) return null;

  return { endpoint, keys: { p256dh, auth } };
}

function parseBody(req) {
  if (!req.body) return {};
  if (typeof req.body === 'string') {
    try { return JSON.parse(req.body); } catch { return {}; }
  }
  return typeof req.body === 'object' ? req.body : {};
}

async function ghFetch(url, token, init = {}) {
  return fetch(url, {
    ...init,
    cache: 'no-store',
    headers: {
      Accept: 'application/vnd.github+json',
      'User-Agent': 'mr-capsules-push',
      'X-GitHub-Api-Version': '2022-11-28',
      Authorization: `Bearer ${token}`,
      ...(init.body ? { 'Content-Type': 'application/json' } : {}),
      ...(init.headers || {})
    }
  });
}

async function readSubscriptions(repo, branch, ghToken) {
  const url = `https://api.github.com/repos/${repo}/contents/${SUBS_FILE}?ref=${encodeURIComponent(branch)}`;
  const res = await ghFetch(url, ghToken);
  if (res.status === 404) return { items: [], sha: null };
  if (!res.ok) throw new Error(`GitHub read failed (${res.status})`);
  const json = await res.json();
  let decoded = '';
  if (json.content) {
    decoded = Buffer.from(String(json.content).replace(/\n/g, ''), 'base64').toString('utf8').replace(/^\uFEFF/, '').trim();
  } else if (json.sha) {
    const bRes = await ghFetch(`https://api.github.com/repos/${repo}/git/blobs/${encodeURIComponent(json.sha)}`, ghToken);
    if (!bRes.ok) throw new Error(`GitHub blob read failed (${bRes.status})`);
    const bJson = await bRes.json();
    decoded = bJson.content ? Buffer.from(String(bJson.content).replace(/\n/g, ''), 'base64').toString('utf8').replace(/^\uFEFF/, '').trim() : '';
  }
  if (!decoded) return { items: [], sha: json.sha || null };
  const parsed = JSON.parse(decoded);
  const items = Array.isArray(parsed?.items) ? parsed.items : (Array.isArray(parsed) ? parsed : []);
  return { items, sha: json.sha || null };
}

async function writeSubscriptions(repo, branch, ghToken, items, sha, message) {
  const url = `https://api.github.com/repos/${repo}/contents/${SUBS_FILE}`;
  const payload = { v: 1, updatedAt: Date.now(), items };
  const body = {
    message,
    content: Buffer.from(JSON.stringify(payload), 'utf8').toString('base64'),
    branch,
    ...(sha ? { sha } : {})
  };
  const res = await ghFetch(url, ghToken, { method: 'PUT', body: JSON.stringify(body) });
  if (res.status === 409 || res.status === 422) {
    throw new ConflictError(`SHA conflict (${res.status})`);
  }
  if (!res.ok) {
    const text = await res.text().catch(() => '');
    throw new Error(`GitHub write failed (${res.status}): ${text.slice(0, 160)}`);
  }
}

async function sendRealtimeBroadcast(payloadObj) {
  const supabaseUrl = process.env.SUPABASE_URL || DEFAULT_SUPABASE_URL;
  const serviceKey = (process.env.SUPABASE_SERVICE_ROLE_KEY || '').trim();
  const anonKey = process.env.NEXT_PUBLIC_SUPABASE_ANON_KEY || process.env.SUPABASE_ANON_KEY || DEFAULT_SUPABASE_ANON_KEY;
  const authKey = serviceKey || anonKey;
  if (!authKey) return { ok: false, status: 0 };

  try {
    const res = await fetch(`${supabaseUrl}/realtime/v1/api/broadcast`, {
      method: 'POST',
      headers: {
        apikey: authKey,
        Authorization: `Bearer ${authKey}`,
        'Content-Type': 'application/json'
      },
      body: JSON.stringify({
        messages: [
          {
            topic: REALTIME_TOPIC,
            event: REALTIME_EVENT,
            payload: payloadObj
          }
        ]
      })
    });
    return { ok: res.ok, status: res.status };
  } catch {
    return { ok: false, status: 0 };
  }
}

async function optionalUserId(req) {
  const token = bearerToken(req);
  if (!token) return null;
  const supabaseUrl = process.env.SUPABASE_URL || DEFAULT_SUPABASE_URL;
  const anonKey = process.env.NEXT_PUBLIC_SUPABASE_ANON_KEY || process.env.SUPABASE_ANON_KEY || DEFAULT_SUPABASE_ANON_KEY;
  try {
    const r = await fetch(`${supabaseUrl}/auth/v1/user`, {
      headers: { apikey: anonKey, Authorization: `Bearer ${token}` }
    });
    if (!r.ok) return null;
    const u = await r.json().catch(() => null);
    return (u && typeof u.id === 'string') ? u.id : null;
  } catch {
    return null;
  }
}

function resolveSubAction(req) {
  const qSub = String(req.query?.sub || '').trim().toLowerCase();
  if (qSub) return qSub;
  const host = req.headers.host || 'mr-capsules.vercel.app';
  const u = new URL(req.url, `https://${host}`);
  const m = /^\/api\/push\/([^/]+)/i.exec(u.pathname);
  return m ? m[1].toLowerCase() : '';
}

export default async function handler(req, res) {
  res.setHeader('Cache-Control', 'no-store');
  res.setHeader('Access-Control-Allow-Origin', '*');
  res.setHeader('Access-Control-Allow-Methods', 'GET, POST, DELETE, OPTIONS');
  res.setHeader('Access-Control-Allow-Headers', 'Content-Type, Authorization');

  if (req.method === 'OPTIONS') return res.status(204).end();

  const publicKey = (process.env.VAPID_PUBLIC_KEY || '').trim();
  const privateKey = (process.env.VAPID_PRIVATE_KEY || '').trim();
  const subject = (process.env.VAPID_SUBJECT || 'mailto:muqorroben@gmail.com').trim();
  const broadcastSecret = (process.env.PUSH_BROADCAST_SECRET || '').trim();
  const ghToken = (process.env.GITHUB_TOKEN || '').trim();
  const repo = (process.env.GITHUB_MODSAVES_REPO || DEFAULT_SAVES_REPO).trim();
  const branch = (process.env.GITHUB_MODSAVES_BRANCH || 'main').trim();

  const sub = resolveSubAction(req);

  // GET /api/push or /api/push/key -> return public VAPID key only
  if (req.method === 'GET' && (!sub || sub === 'key')) {
    if (!publicKey) return res.status(503).json({ ok: false, error: 'Web push is not configured' });
    return res.status(200).json({ ok: true, publicKey });
  }

  if (!ghToken) {
    return res.status(500).json({ ok: false, error: 'GITHUB_TOKEN is not configured on server' });
  }

  // POST /api/push/broadcast -> authenticated server/CI sender
  if (req.method === 'POST' && sub === 'broadcast') {
    const token = bearerToken(req);
    if (!broadcastSecret || !timingSafeMatch(token, broadcastSecret)) {
      return res.status(401).json({ ok: false, error: 'Unauthorized' });
    }
    if (!publicKey || !privateKey) {
      return res.status(503).json({ ok: false, error: 'VAPID keys are not configured' });
    }
    setVapidDetails(subject, publicKey, privateKey);

    const body = parseBody(req);
    const title = String(body.title || 'Content updated').slice(0, 80);
    const messageBody = String(body.body || 'New or updated modules are ready in Mr. Capsules.').slice(0, 200);
    const targetUrl = (typeof body.url === 'string' && body.url.startsWith('/')) ? body.url.slice(0, 200) : '/app';
    const tag = String(body.tag || 'mrc-content-update').slice(0, 64);
    const sha = String(body.sha || '').slice(0, 64);
    const payloadObj = { title, body: messageBody, url: targetUrl, tag, sha, ts: Date.now() };
    const payload = JSON.stringify(payloadObj);

    try {
      // 1. Broadcast instantly to all open Web/PWA/APK/Tauri clients via Supabase Realtime
      const realtime = await sendRealtimeBroadcast(payloadObj);

      // 2. Deliver background Web Push notifications to closed PWAs
      const { items } = await readSubscriptions(repo, branch, ghToken);
      if (!items.length) {
        return res.status(200).json({ ok: true, realtime, sent: 0, failed: 0, pruned: 0, total: 0 });
      }

      const deadIds = new Set();
      let sent = 0;
      let failed = 0;

      for (let i = 0; i < items.length; i += BATCH_SIZE) {
        const chunk = items.slice(i, i + BATCH_SIZE);
        const results = await Promise.allSettled(
          chunk.map(async (entry) => {
            const subObj = { endpoint: entry.endpoint, keys: entry.keys };
            await sendNotification(subObj, payload, { TTL: 86400 });
            return entry.id;
          })
        );
        results.forEach((r, idx) => {
          const entry = chunk[idx];
          if (r.status === 'fulfilled') {
            sent += 1;
          } else {
            failed += 1;
            const code = r.reason?.statusCode;
            if (code === 404 || code === 410) deadIds.add(entry.id);
          }
        });
      }

      if (deadIds.size > 0) {
        for (let attempt = 0; attempt < MAX_RETRIES; attempt += 1) {
          try {
            const fresh = await readSubscriptions(repo, branch, ghToken);
            const nextItems = fresh.items.filter((e) => !deadIds.has(e.id));
            if (nextItems.length !== fresh.items.length) {
              await writeSubscriptions(repo, branch, ghToken, nextItems, fresh.sha, `push: prune ${deadIds.size} expired`);
            }
            break;
          } catch (err) {
            if (err.isConflict && attempt < MAX_RETRIES - 1) continue;
            break;
          }
        }
      }

      return res.status(200).json({
        ok: true,
        realtime,
        sent,
        failed,
        pruned: deadIds.size,
        total: items.length
      });
    } catch (err) {
      return res.status(500).json({ ok: false, error: err instanceof Error ? err.message : 'Broadcast failed' });
    }
  }

  // DELETE /api/push or POST /api/push/unsubscribe
  if (req.method === 'DELETE' || (req.method === 'POST' && sub === 'unsubscribe')) {
    const body = parseBody(req);
    const rawEndpoint = String(body.endpoint || req.query?.endpoint || '').trim();
    if (!rawEndpoint) return res.status(400).json({ ok: false, error: 'Missing endpoint' });
    const id = endpointHash(rawEndpoint);

    for (let attempt = 0; attempt < MAX_RETRIES; attempt += 1) {
      try {
        const { items, sha } = await readSubscriptions(repo, branch, ghToken);
        const nextItems = items.filter((e) => e.id !== id);
        if (nextItems.length !== items.length) {
          await writeSubscriptions(repo, branch, ghToken, nextItems, sha, `push: remove ${id.slice(0, 8)}`);
        }
        return res.status(200).json({ ok: true, removed: items.length - nextItems.length });
      } catch (err) {
        if (err.isConflict && attempt < MAX_RETRIES - 1) continue;
        return res.status(500).json({ ok: false, error: err instanceof Error ? err.message : 'Unsubscribe failed' });
      }
    }
  }

  // POST /api/push or POST /api/push/subscribe
  if (req.method === 'POST' && (!sub || sub === 'subscribe')) {
    if (!publicKey || !privateKey) {
      return res.status(503).json({ ok: false, error: 'Web push is not configured' });
    }
    const body = parseBody(req);
    const valid = validateSubscription(body.subscription || body);
    if (!valid) {
      return res.status(400).json({ ok: false, error: 'Invalid push subscription' });
    }
    const id = endpointHash(valid.endpoint);
    const userId = await optionalUserId(req);
    const platform = String(body.platform || '').slice(0, 32) || 'web';
    const ua = String(req.headers['user-agent'] || '').slice(0, 180);
    const now = Date.now();

    for (let attempt = 0; attempt < MAX_RETRIES; attempt += 1) {
      try {
        const { items, sha } = await readSubscriptions(repo, branch, ghToken);
        const idx = items.findIndex((e) => e.id === id);
        const record = {
          id,
          endpoint: valid.endpoint,
          keys: valid.keys,
          userId: userId || (idx >= 0 ? items[idx].userId : null),
          platform,
          ua,
          updatedAt: now,
          createdAt: idx >= 0 ? (items[idx].createdAt || now) : now
        };
        const nextItems = items.slice();
        if (idx >= 0) nextItems[idx] = record;
        else nextItems.push(record);
        // Cap total entries, keeping newest
        const capped = nextItems.length > MAX_SUBS
          ? nextItems.sort((a, b) => (b.updatedAt || 0) - (a.updatedAt || 0)).slice(0, MAX_SUBS)
          : nextItems;

        await writeSubscriptions(repo, branch, ghToken, capped, sha, `push: save ${id.slice(0, 8)}`);
        return res.status(200).json({ ok: true, id });
      } catch (err) {
        if (err.isConflict && attempt < MAX_RETRIES - 1) continue;
        return res.status(500).json({ ok: false, error: err instanceof Error ? err.message : 'Subscribe failed' });
      }
    }
  }

  return res.status(405).json({ ok: false, error: 'Method not allowed' });
}
