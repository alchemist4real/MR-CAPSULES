// Atomic multi-op commit on the mounted content repo: uploads, renames and deletes in ONE Git Data
// commit (one tree, one commit, one ref update). Every op is validated, and applied to an in-memory
// copy of the branch tree, before anything is written; any invalid op aborts the whole call.
//
// Ops run in order on that copy, so later ops see earlier ones (upload then rename, delete then
// upload, rename a folder then delete one of its files). Renames and deletes take a file or a folder
// (every file under "<path>/").

import { createHash } from 'crypto';
import { ghApi, ghFail } from './github.js';
import { err400, validatePath } from './mcp/validate.js';

export const COMMIT_LIMITS = {
  maxOps: 100,
  // Vercel rejects request bodies over 4.5 MB; leave room for the JSON-RPC envelope.
  maxPayloadChars: 4 * 1024 * 1024,
  maxMessageChars: 1000,
  maxAttempts: 3
};

const BASE64_RE = /^[A-Za-z0-9+/]*={0,2}$/;

// Git blob id of the content (what GitHub returns for the same bytes), so an upload of unchanged
// content is recognised as a no-op without a request.
export function gitBlobSha(base64) {
  const buf = Buffer.from(base64, 'base64');
  return createHash('sha1').update(`blob ${buf.length}\0`).update(buf).digest('hex');
}

function statusError(status, msg, extra) {
  const e = new Error(msg);
  e.statusCode = status;
  if (extra) Object.assign(e, extra);
  return e;
}

// Content path for an op: validated (content/ or cover/ prefix, no traversal), trailing "/" removed,
// and never a bare root folder.
function opPath(raw, field) {
  if (typeof raw !== 'string' || !raw.trim()) throw err400(`missing ${field}`);
  const p = validatePath(raw).replace(/\/+$/, '');
  if (!p.includes('/')) throw err400(`${field} must be inside content/ or cover/, not the folder itself`);
  return p;
}

// Shape and path checks only (no I/O). Returns { ops, errors, payloadChars }.
// Each normalised op: { i, op, path } | { i, op:'upload', path, base64 } | { i, op:'rename', from, to, overwrite }.
export function normalizeCommitOps(rawOps) {
  if (!Array.isArray(rawOps) || rawOps.length === 0) throw err400('params.ops must be a non-empty array');
  if (rawOps.length > COMMIT_LIMITS.maxOps) throw err400(`params.ops has ${rawOps.length} items; the limit is ${COMMIT_LIMITS.maxOps} per commit`);

  const ops = [];
  const errors = [];
  let payloadChars = 0;
  rawOps.forEach((raw, i) => {
    const kind = raw && typeof raw === 'object' ? raw.op : undefined;
    try {
      if (kind === 'upload') {
        const path = opPath(raw.path, 'path');
        const b64 = raw.content_base64 ?? raw.contentBase64;
        const text = raw.content;
        if (b64 !== undefined && text !== undefined) throw err400('give content or content_base64, not both');
        let base64;
        if (typeof b64 === 'string') {
          base64 = b64.replace(/\s+/g, '');
          if (!BASE64_RE.test(base64) || base64.length % 4 === 1) throw err400('content_base64 is not valid base64');
          payloadChars += b64.length;
        } else if (typeof text === 'string') {
          base64 = Buffer.from(text, 'utf8').toString('base64');
          payloadChars += text.length;
        } else {
          throw err400('upload needs content (text) or content_base64');
        }
        ops.push({ i, op: 'upload', path, base64, gitSha: gitBlobSha(base64) });
      } else if (kind === 'rename') {
        const from = opPath(raw.from ?? raw.path, 'from');
        const to = opPath(raw.to ?? raw.newPath, 'to');
        ops.push({ i, op: 'rename', from, to, overwrite: raw.overwrite === true });
      } else if (kind === 'delete') {
        ops.push({ i, op: 'delete', path: opPath(raw.path, 'path') });
      } else {
        throw err400('op must be "upload", "rename" or "delete"');
      }
    } catch (e) {
      errors.push({ i, op: kind ?? null, code: e.statusCode || 400, error: e.message });
    }
  });
  if (payloadChars > COMMIT_LIMITS.maxPayloadChars) {
    errors.push({ i: null, op: null, code: 413, error: `upload content totals ${payloadChars} chars; the limit is ${COMMIT_LIMITS.maxPayloadChars} per commit (use upload_init/upload_chunk for big files)` });
  }
  return { ops, errors, payloadChars };
}

const under = (map, folder) => [...map.keys()].filter(p => p.startsWith(folder + '/'));

// Applies ops to a copy of files (Map path -> {sha, mode, upload?}; an uploaded file carries the
// index of its op in `upload` and its computed git blob sha).
// Returns { files, results, errors }; an op with an error is skipped and reported.
export function simulateOps(original, ops) {
  const files = new Map(original);
  const results = [];
  const errors = [];
  const fail = (o, code, error) => errors.push({ i: o.i, op: o.op, code, error });

  for (const o of ops) {
    if (o.op === 'upload') {
      if (under(files, o.path).length) { fail(o, 409, `${o.path} is a folder`); continue; }
      const prev = files.get(o.path);
      files.set(o.path, { sha: o.gitSha, mode: prev ? prev.mode : '100644', upload: o.i });
      results.push({ op: 'upload', path: o.path, status: !prev ? 'added' : (prev.sha === o.gitSha ? 'unchanged' : 'modified') });
    } else if (o.op === 'delete') {
      if (files.has(o.path)) {
        files.delete(o.path);
        results.push({ op: 'delete', path: o.path });
        continue;
      }
      const inside = under(files, o.path);
      if (!inside.length) { fail(o, 404, `not found: ${o.path}`); continue; }
      inside.forEach(p => files.delete(p));
      results.push({ op: 'delete', path: o.path, folder: true, files: inside.length });
    } else if (o.op === 'rename') {
      if (files.has(o.from)) {
        // Keep the source extension when the new name has none (same rule as content_rename)
        let to = o.to;
        const srcExt = (o.from.split('/').pop().match(/\.[^.]+$/) || [''])[0];
        if (srcExt && !/\.[^.]+$/.test(to.split('/').pop())) to = `${to}${srcExt}`;
        if (to === o.from) { fail(o, 400, 'new path is the same as the current path'); continue; }
        if (under(files, to).length) { fail(o, 409, `destination is a folder: ${to}`); continue; }
        if (files.has(to) && !o.overwrite) { fail(o, 409, `destination exists: ${to} (set overwrite: true to replace it)`); continue; }
        files.set(to, files.get(o.from));
        files.delete(o.from);
        results.push({ op: 'rename', from: o.from, to });
        continue;
      }
      const inside = under(files, o.from);
      if (!inside.length) { fail(o, 404, `not found: ${o.from}`); continue; }
      if (o.to === o.from) { fail(o, 400, 'new path is the same as the current path'); continue; }
      if (o.to.startsWith(o.from + '/')) { fail(o, 400, `cannot move ${o.from} into itself`); continue; }
      if (files.has(o.to)) { fail(o, 409, `destination is a file: ${o.to}`); continue; }
      const moves = inside.map(p => [p, o.to + p.slice(o.from.length)]);
      const clash = moves.find(([, np]) => files.has(np) && !o.overwrite);
      if (clash) { fail(o, 409, `destination exists: ${clash[1]} (set overwrite: true to replace it)`); continue; }
      const entries = moves.map(([p, np]) => [np, files.get(p)]);
      moves.forEach(([p]) => files.delete(p));
      entries.forEach(([np, v]) => files.set(np, v));
      results.push({ op: 'rename', from: o.from, to: o.to, folder: true, files: moves.length });
    }
  }
  return { files, results, errors };
}

// Tree entries that turn `original` into `files` (sha null deletes; unchanged paths are skipped).
// Entries still needing a blob keep `upload` (the op index) until the blob exists.
export function diffTree(original, files) {
  const items = [];
  for (const [p, v] of original) {
    if (!files.has(p)) items.push({ path: p, mode: v.mode || '100644', type: 'blob', sha: null });
  }
  for (const [p, v] of files) {
    const before = original.get(p);
    if (before && before.sha === v.sha) continue;
    items.push({ path: p, mode: v.mode || '100644', type: 'blob', sha: v.sha, ...(v.upload !== undefined ? { upload: v.upload } : {}) });
  }
  return items;
}

function abortError(errors) {
  const codes = [...new Set(errors.map(e => e.code))];
  const status = codes.length === 1 ? codes[0] : 400;
  const list = errors.map(e => (e.i === null ? e.error : `ops[${e.i}]${e.op ? ` (${e.op})` : ''}: ${e.error}`)).join('; ');
  return statusError(status, `content_commit aborted, nothing written. ${list}`, { errors });
}

// Runs `fn` over items with at most `limit` in flight; results keep input order.
export async function mapLimit(items, limit, fn) {
  const out = new Array(items.length);
  let next = 0;
  await Promise.all(Array.from({ length: Math.min(limit, items.length) }, async () => {
    while (next < items.length) { const k = next++; out[k] = await fn(items[k], k); }
  }));
  return out;
}

async function ghJson(method, endpoint, body, ctx, what) {
  const res = await ghApi(method, endpoint, body, ctx.githubToken, ctx.owner, ctx.repo);
  if (!res.ok) throw await ghFail(res, what);
  return { res, data: await res.json() };
}

// Validates and commits ops on owner/repo@branch. Returns
// { commit, parent, changed, results, paths } or { commit: null, parent, changed: 0, results, noop: true }.
// expectedHead: when set, the branch head must equal it (409 conflict otherwise, nothing written).
// Without it a branch that moves mid-commit is re-read and the ops re-applied (max 3 tries).
export async function commitContentOps({ ops: rawOps, message, expectedHead, owner, repo, branch, githubToken }) {
  const { ops, errors } = normalizeCommitOps(rawOps);
  if (errors.length) throw abortError(errors);
  if (expectedHead !== undefined && expectedHead !== null && (typeof expectedHead !== 'string' || !/^[0-9a-f]{7,40}$/i.test(expectedHead))) {
    throw err400('expected_head must be a commit sha');
  }
  const msg = String(message || defaultMessage(ops)).slice(0, COMMIT_LIMITS.maxMessageChars);
  const ctx = { owner, repo, githubToken };
  const blobCache = new Map(); // op index -> blob sha (blobs are content-addressed; reuse across retries)
  const refPath = `/git/refs/heads/${branch}`;
  let lastMove = null;

  for (let attempt = 1; attempt <= COMMIT_LIMITS.maxAttempts; attempt++) {
    if (attempt > 1) await new Promise(r => setTimeout(r, (attempt - 1) * 400));

    const { data: ref } = await ghJson('GET', refPath, null, ctx, `read branch "${branch}"`);
    const head = ref?.object?.sha;
    if (!head) throw statusError(502, `GitHub branch "${branch}" has no head commit`);
    if (expectedHead && !head.toLowerCase().startsWith(expectedHead.toLowerCase())) {
      throw statusError(409, `Conflict: branch "${branch}" head is ${head}, expected ${expectedHead}. Nothing written; re-read and retry with expected_head: "${head}".`, { head });
    }
    const { data: commit } = await ghJson('GET', `/git/commits/${head}`, null, ctx, 'read head commit');
    const baseTree = commit?.tree?.sha;
    if (!baseTree) throw statusError(502, 'GitHub head commit has no tree');
    const { data: tree } = await ghJson('GET', `/git/trees/${baseTree}?recursive=1`, null, ctx, 'read tree');
    if (tree?.truncated) throw statusError(502, 'Repository tree is too large to read in one call; content_commit cannot run safely');

    const original = new Map();
    for (const e of tree?.tree || []) if (e.type === 'blob') original.set(e.path, { sha: e.sha, mode: e.mode });

    const sim = simulateOps(original, ops);
    if (sim.errors.length) throw abortError(sim.errors);
    const items = diffTree(original, sim.files);
    if (!items.length) return { commit: null, parent: head, changed: 0, results: sim.results, noop: true };

    // Blobs only after every op validated against the real tree
    const pending = [...new Set(items.filter(it => it.upload !== undefined).map(it => it.upload))]
      .filter(i => !blobCache.has(i));
    const byIndex = new Map(ops.filter(o => o.op === 'upload').map(o => [o.i, o]));
    await mapLimit(pending, 4, async (i) => {
      const { data } = await ghJson('POST', '/git/blobs', { content: byIndex.get(i).base64, encoding: 'base64' }, ctx, 'blob create');
      if (!data?.sha) throw statusError(502, 'GitHub blob create returned no sha');
      blobCache.set(i, data.sha);
    });
    const treeItems = items.map(({ upload, ...it }) => (upload !== undefined ? { ...it, sha: blobCache.get(upload) } : it));

    const { data: newTree } = await ghJson('POST', '/git/trees', { base_tree: baseTree, tree: treeItems }, ctx, 'tree create');
    if (!newTree?.sha) throw statusError(502, 'GitHub tree create returned no sha');
    const { data: newCommit } = await ghJson('POST', '/git/commits', { message: msg, tree: newTree.sha, parents: [head] }, ctx, 'commit create');
    if (!newCommit?.sha) throw statusError(502, 'GitHub commit create returned no sha');

    const refRes = await ghApi('PATCH', refPath, { sha: newCommit.sha, force: false }, githubToken, owner, repo);
    if (refRes.ok) {
      return { commit: newCommit.sha, parent: head, changed: treeItems.length, results: sim.results, paths: treeItems.map(t => t.path) };
    }
    const err = await ghFail(refRes, `branch "${branch}" update`);
    if (refRes.status !== 422) throw err;
    if (expectedHead) {
      throw statusError(409, `Conflict: branch "${branch}" moved during the commit (expected head ${expectedHead}). Nothing written; re-read and retry.`);
    }
    lastMove = err;
  }
  throw statusError(409, `Could not update branch "${branch}" after ${COMMIT_LIMITS.maxAttempts} attempts (the branch kept moving): ${lastMove?.message || 'ref moved'}. Nothing written.`);
}

function defaultMessage(ops) {
  if (ops.length === 1) {
    const o = ops[0];
    return o.op === 'rename' ? `mcp: rename ${o.from} to ${o.to}` : `mcp: ${o.op} ${o.path}`;
  }
  const counts = {};
  ops.forEach(o => { counts[o.op] = (counts[o.op] || 0) + 1; });
  return `mcp: commit ${ops.length} ops (${Object.entries(counts).map(([k, n]) => `${n} ${k}`).join(', ')})`;
}
