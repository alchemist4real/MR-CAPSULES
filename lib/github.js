// Shared GitHub content-repo helpers for api/admin.js and api/mcp.js.
// One implementation of: the REST call, blob creation, the Git Data commit with moved-ref retry,
// and the jsDelivr purge. Each caller keeps its own error style through a small "profile".

const DEFAULT_HEADERS = {
  'Accept': 'application/vnd.github.v3+json',
  'Content-Type': 'application/json'
};

// One GitHub REST call against owner/repo.
//   extraHeaders: merged over the defaults (the admin dashboard adds a User-Agent and no-cache headers).
//   allowCodeRepoFallback is opt-in and only for explicit read tools: a GET that 404s is retried
//   against the code repo. Write paths must never read a sha or check existence in another repo.
export async function ghApi(method, endpoint, bodyObj, githubToken, owner, repo, allowCodeRepoFallback = false, extraHeaders = null) {
  const send = (targetRepo) => fetch(`https://api.github.com/repos/${owner}/${targetRepo}${endpoint}`, {
    method,
    headers: {
      'Authorization': `Bearer ${githubToken}`,
      ...DEFAULT_HEADERS,
      ...(extraHeaders || {})
    },
    body: bodyObj ? JSON.stringify(bodyObj) : undefined
  });

  let res = await send(repo);
  if (allowCodeRepoFallback && !res.ok && res.status === 404 && repo !== 'MR-CAPSULES' && method === 'GET') {
    res = await send('MR-CAPSULES');
  }
  return res;
}

// Turns a failed GitHub response into an Error that carries the GitHub message.
export async function ghFail(res, what) {
  let detail = '';
  try { const j = await res.json(); detail = j?.message || ''; } catch (e) {}
  const err = new Error(`GitHub ${what} failed (HTTP ${res.status})${detail ? `: ${detail}` : ''}`);
  err.statusCode = res.status === 404 ? 404 : 502;
  return err;
}

// What each Git Data step must return for the flow to continue.
const STAGE_VALUE = {
  head: (d) => d?.object?.sha,
  commit: (d) => d?.tree?.sha,
  tree: (d) => d?.sha,
  newCommit: (d) => d?.sha,
  blob: (d) => d?.sha
};

// Creates a blob and returns its sha. Blobs are content-addressed, so one blob can be
// referenced again when the tree commit is retried.
export async function createBlobWith(profile, contentBase64) {
  const res = await profile.call('POST', '/git/blobs', { content: contentBase64, encoding: 'base64' });
  const data = await profile.parse(res);
  const value = STAGE_VALUE.blob(data);
  await profile.check('blob', res, value, data);
  return value;
}

// One shared Git Data commit path for every write. treeItems are {path, mode, type, sha} entries
// (sha null deletes). Reads the branch head, builds tree and commit, then moves the ref with
// force:false. A moved ref (422) is retried from a fresh head. Returns the new commit sha.
//
// profile:
//   call(method, endpoint, body)  -> Response for the target repo
//   refReadPath / refUpdatePath   -> endpoints of the branch ref
//   maxAttempts, backoffMs        -> total tries; wait (attempt - 1) * backoffMs before a retry
//   parse(res)                    -> parsed JSON body (may be undefined for a failed response)
//   check(stage, res, value, data)-> throws when a step failed or returned no sha
//   refFailure(res, last)         -> after a rejected ref update: {retry, error?, note?}
//   exhausted(note)               -> Error thrown when every attempt hit a moved ref
export async function commitWithRetry(profile, treeItems, message) {
  let note = null;
  for (let attempt = 1; attempt <= profile.maxAttempts; attempt++) {
    if (attempt > 1) await new Promise(r => setTimeout(r, (attempt - 1) * profile.backoffMs));

    const headRes = await profile.call('GET', profile.refReadPath);
    const headData = await profile.parse(headRes);
    const headSha = STAGE_VALUE.head(headData);
    await profile.check('head', headRes, headSha, headData);

    const commitRes = await profile.call('GET', `/git/commits/${headSha}`);
    const commitData = await profile.parse(commitRes);
    const baseTree = STAGE_VALUE.commit(commitData);
    await profile.check('commit', commitRes, baseTree, commitData);

    const treeRes = await profile.call('POST', '/git/trees', { base_tree: baseTree, tree: treeItems });
    const treeData = await profile.parse(treeRes);
    const treeSha = STAGE_VALUE.tree(treeData);
    await profile.check('tree', treeRes, treeSha, treeData);

    const newCommitRes = await profile.call('POST', '/git/commits', { message, tree: treeSha, parents: [headSha] });
    const newCommitData = await profile.parse(newCommitRes);
    const newCommitSha = STAGE_VALUE.newCommit(newCommitData);
    await profile.check('newCommit', newCommitRes, newCommitSha, newCommitData);

    const refRes = await profile.call('PATCH', profile.refUpdatePath, { sha: newCommitSha, force: false });
    if (refRes.ok) return newCommitSha;
    const failure = await profile.refFailure(refRes, attempt === profile.maxAttempts);
    if (failure.error) throw failure.error;
    note = failure.note || null;
  }
  throw profile.exhausted(note);
}

// MCP-style profile: errors are plain Errors with statusCode (404 or 502, 409 when the branch kept moving).
function mcpProfile(owner, repo, branch, githubToken) {
  const FAILED = {
    head: `read branch "${branch}"`,
    commit: 'read head commit',
    tree: 'tree create',
    newCommit: 'commit create',
    blob: 'blob create'
  };
  const MISSING = {
    head: `GitHub branch "${branch}" has no head commit`,
    commit: 'GitHub head commit has no tree',
    tree: 'GitHub tree create returned no sha',
    newCommit: 'GitHub commit create returned no sha',
    blob: 'GitHub blob create returned no sha'
  };
  const MAX_RETRIES = 3;
  return {
    call: (method, endpoint, body) => ghApi(method, endpoint, body, githubToken, owner, repo),
    refReadPath: `/git/refs/heads/${branch}`,
    refUpdatePath: `/git/refs/heads/${branch}`,
    maxAttempts: MAX_RETRIES + 1,
    backoffMs: 500,
    parse: (res) => (res.ok ? res.json() : undefined),
    async check(stage, res, value) {
      if (!res.ok) throw await ghFail(res, FAILED[stage]);
      if (!value) throw new Error(MISSING[stage]);
    },
    async refFailure(res) {
      const err = await ghFail(res, `branch "${branch}" update`);
      return res.status === 422 ? { retry: true, note: err } : { error: err };
    },
    exhausted(note) {
      const err = new Error(`Could not update branch "${branch}" after ${MAX_RETRIES + 1} attempts (the branch kept moving): ${note?.message || 'ref moved'}`);
      err.statusCode = 409;
      return err;
    }
  };
}

// Creates a blob in the target repo and returns its sha (MCP error style).
export function createGitBlob(owner, repo, contentBase64, githubToken) {
  return createBlobWith(mcpProfile(owner, repo, 'main', githubToken), contentBase64);
}

// MCP commit helper: signature kept from the old api/mcp.js. Returns the new commit sha.
export function commitChanges(owner, repo, branch, treeItems, message, githubToken) {
  return commitWithRetry(mcpProfile(owner, repo, branch, githubToken), treeItems, message);
}

// Purges jsDelivr for written paths so the CDN does not serve stale copies. Max 20 paths,
// 3 s timeout per request, errors ignored.
export async function purgeJsDelivr(owner, repo, branch, paths) {
  const unique = [...new Set((paths || []).filter(Boolean))].slice(0, 20);
  await Promise.allSettled(unique.map(async (p) => {
    const ctl = new AbortController();
    const timer = setTimeout(() => ctl.abort(), 3000);
    try {
      const encoded = p.split('/').map(encodeURIComponent).join('/');
      await fetch(`https://purge.jsdelivr.net/gh/${owner}/${repo}@${branch}/${encoded}`, { signal: ctl.signal });
    } catch (e) {
      // ignored: purge is best effort
    } finally {
      clearTimeout(timer);
    }
  }));
}
