export default async function handler(req, res) {
  if (req.method !== 'POST') {
    return res.status(405).json({ error: 'Method not allowed' });
  }

  const authHeader = req.headers.authorization;
  if (!authHeader) {
    return res.status(401).json({ error: 'Missing authorization header' });
  }

  const token = authHeader.replace('Bearer ', '');
  const supabaseUrl = 'https://hdhvrlkizorscvehttzd.supabase.co';
  const supabaseKey = process.env.NEXT_PUBLIC_SUPABASE_ANON_KEY || process.env.SUPABASE_ANON_KEY || 'eyJhbGciOiJIUzI1NiIsInR5cCI6IkpXVCJ9.eyJpc3MiOiJzdXBhYmFzZSIsInJlZiI6ImhkaHZybGtpem9yc2N2ZWh0dHpkIiwicm9sZSI6ImFub24iLCJpYXQiOjE3NzcyNjMwNzIsImV4cCI6MjA5MjgzOTA3Mn0.m6L3oEVAfyp2TjYmBCfDRo_30rdsWLEsGVZzRZIy3MU';

  const githubToken = process.env.GITHUB_TOKEN;
  const owner = process.env.GITHUB_CONTENT_OWNER || process.env.GITHUB_OWNER || 'alchemist4real';
  const repo = process.env.GITHUB_CONTENT_REPO || 'MR-CAPSULES-CONTENT';
  const fallbackRepo = 'MR-CAPSULES';

  // 1. Verify User from Supabase
  const userPromise = fetch(`${supabaseUrl}/auth/v1/user`, {
    headers: { 'apikey': supabaseKey, 'Authorization': `Bearer ${token}` }
  });

  const userRes = await userPromise;
  if (!userRes.ok) {
    return res.status(401).json({ error: 'Invalid token' });
  }

  const userData = await userRes.json();
  const email = userData.email;

  const serviceKey = process.env.SUPABASE_SERVICE_ROLE_KEY;
  if (!serviceKey) return res.status(500).json({ error: 'Server config error' });

  const logAdminAction = async (act, details) => {
    const sbKey = process.env.SUPABASE_SERVICE_ROLE_KEY;
    if (!sbKey) return;
    try {
      await fetch(`${supabaseUrl}/rest/v1/admin_action_logs`, {
        method: 'POST',
        headers: { 'apikey': sbKey, 'Authorization': `Bearer ${sbKey}`, 'Content-Type': 'application/json' },
        body: JSON.stringify({ admin_email: email, action: act, details: details })
      });
    } catch(e) {}
  };

  // 2. Check if user is an admin via user_roles table.
  // Match on email only: user_metadata.username is editable by the user themself.
  const encEmail = encodeURIComponent(email);
  const roleRes = await fetch(`${supabaseUrl}/rest/v1/user_roles?identifier=eq.${encEmail}&select=role`, {
    headers: { 'apikey': serviceKey, 'Authorization': `Bearer ${serviceKey}` }
  });
  
  let roleData = [];
  if (roleRes.ok) {
    roleData = await roleRes.json();
  }

  // Set SUPERADMIN_EMAIL in the deployment environment; no personal default lives in code.
  const superAdminEmail = process.env.SUPERADMIN_EMAIL || '';
  const isSuperAdmin = !!superAdminEmail && email === superAdminEmail;
  const hasAdminRole = roleData && roleData.length > 0 && roleData[0].role === 'admin';
  
  // Check division
  const divRes = await fetch(`${supabaseUrl}/rest/v1/division_members?user_id=eq.${userData.id}&select=division_id`, {
    headers: { 'apikey': serviceKey, 'Authorization': `Bearer ${serviceKey}` }
  });
  let divData = [];
  if (divRes.ok) divData = await divRes.json();
  const hasDivision = divData && divData.length > 0;
  
  const isAdmin = isSuperAdmin || hasAdminRole;
  const canAccessDashboard = isAdmin || hasDivision;

  const host = req.headers['x-forwarded-host'] || req.headers.host || 'mr-capsules.vercel.app';
  const urlObj = new URL(req.url, `https://${host}`);
  const queryAction = req.query?.action || urlObj.searchParams.get('action');
  const body = (typeof req.body === 'object' && req.body !== null) ? req.body : {};
  const action = body.action || queryAction;
  const rawPath = body.path || body.folder || body.filepath || body.filename || '';
  const { contentBase64, sha } = body;

  if (action === 'check') {
    return res.status(200).json({ success: true, isSuperAdmin, isAdmin, hasDivision, email: email });
  }

  if (!canAccessDashboard) {
    return res.status(403).json({ error: 'Forbidden. Not an admin or team member.' });
  }

  // Destructive operations check
  if (['delete', 'delete_files', 'rename_file', 'rename_folder', 'update_config', 'update_mount_config', 'sync_mount', 'reset_user_password', 'add_admin', 'remove_admin', 'ban_user', 'cleanup_guests', 'batch_create_users', 'batch_award_points'].includes(action)) {
    if (!isAdmin) {
      return res.status(403).json({ error: 'Forbidden. Admin privileges required.' });
    }
  }

  // Content modification check: allowed for admins and division members
  if (['upload', 'create_file', 'make_file', 'create_folder', 'make_folder', 'upload_init', 'upload_chunk', 'upload_commit'].includes(action)) {
    if (!isAdmin && !hasDivision) {
      return res.status(403).json({ success: false, error: 'Forbidden. Admin or division membership required.', code: 'forbidden' });
    }
  }

  let cleanPath = (rawPath || '').trim().replace(/\\/g, '/').replace(/^\/+/, '');
  if (cleanPath) {
    if (cleanPath.includes('..')) {
      return res.status(400).json({ success: false, error: 'Invalid path traversal detected.', code: 'bad_request' });
    }
    if (!cleanPath.startsWith('content/') && !cleanPath.startsWith('cover/')) {
      cleanPath = 'content/' + cleanPath;
    }
  }

  const newPath = body.newPath;
  let cleanNewPath = (newPath || '').trim().replace(/\\/g, '/').replace(/^\/+/, '');
  if (cleanNewPath) {
    if (cleanNewPath.includes('..')) {
      return res.status(400).json({ success: false, error: 'Invalid newPath traversal detected.', code: 'bad_request' });
    }
    if (!cleanNewPath.startsWith('content/') && !cleanNewPath.startsWith('cover/')) {
      cleanNewPath = 'content/' + cleanNewPath;
    }
  }

  let base64 = contentBase64;
  if (!base64 && typeof body.content === 'string') {
    base64 = Buffer.from(body.content, 'utf8').toString('base64');
  }
  // Folder requests (create_folder, make_folder, isFolder, or a trailing slash) write a .gitkeep placeholder.
  const isFolderRequest = action === 'create_folder' || action === 'make_folder' || !!body.isFolder || (!!cleanPath && cleanPath.endsWith('/'));
  if (!base64 && isFolderRequest) {
    base64 = Buffer.from(' ', 'utf8').toString('base64');
  }

  if (base64 && base64.length > 10 * 1024 * 1024 * 1.34) { // approx 10MB in base64
    return res.status(413).json({ success: false, error: 'File is too large for one request. Maximum size is 10MB; use chunked upload.', code: 'too_large' });
  }

  // Git Data and Contents helpers. Every call targets one mounted repo on the mount branch.
  // Write paths never retry a read against another repo.
  const MAX_UPLOAD_BYTES = 25 * 1024 * 1024;
  const MAX_CHUNK_BASE64 = 3000000;
  const MAX_CHUNKS = 100;
  const UPLOAD_ID_RE = /^adm_\d{10,16}_[a-z0-9]{8}$/;

  const apiError = (statusCode, code, message) => Object.assign(new Error(message), { statusCode, code });
  const ghFail = (message) => apiError(502, 'github_error', message);
  const encPath = (p) => p.split('/').map(s => encodeURIComponent(s)).join('/');
  const branchPath = () => encPath(mount.branch);

  // Repo-relative path: slashes normalised, content/ or cover/ prefix enforced, no traversal.
  // Returns '' for an empty input.
  const normalizeRepoPath = (raw) => {
    let p = String(raw || '').trim().replace(/\\/g, '/').replace(/^\/+/, '').replace(/\/+$/, '');
    if (!p) return '';
    if (p.includes('..')) throw apiError(400, 'bad_request', 'Invalid path traversal detected.');
    if (!p.startsWith('content/') && !p.startsWith('cover/')) p = 'content/' + p;
    return p;
  };

  // Only the mounted primary and fallback repos may be targeted; a client-supplied repo string
  // would otherwise be interpolated into the API URL (path/query injection, other repos).
  const assertAllowedRepo = (targetRepo) => {
    if (typeof targetRepo !== 'string' || !/^[A-Za-z0-9_.-]+$/.test(targetRepo) || targetRepo === '.' || targetRepo === '..') {
      throw apiError(400, 'bad_request', 'Invalid repository');
    }
    if (targetRepo !== mount.primary && targetRepo !== mount.fallback) {
      throw apiError(403, 'forbidden', 'Repository not allowed');
    }
  };

  // Single GitHub call. No fallback to another repo: the caller names the repo.
  const ghApi = async (method, endpoint, bodyObj, targetRepo) => {
    const repoName = targetRepo || mount.primary;
    assertAllowedRepo(repoName);
    return fetch(`https://api.github.com/repos/${mount.owner}/${repoName}${endpoint}`, {
      method,
      headers: {
        'Authorization': `Bearer ${githubToken}`,
        'Accept': 'application/vnd.github.v3+json',
        'User-Agent': 'MR-CAPSULES-ADMIN',
        'Content-Type': 'application/json',
        'Cache-Control': 'no-cache',
        'Pragma': 'no-cache',
        'If-None-Match': ''
      },
      body: bodyObj ? JSON.stringify(bodyObj) : undefined
    });
  };

  const getBranchHead = async (targetRepo) => {
    const res = await ghApi('GET', `/git/ref/heads/${branchPath()}`, undefined, targetRepo);
    const data = await res.json().catch(() => ({}));
    if (!res.ok || !data.object?.sha) throw ghFail(`Failed to read ${mount.branch} in ${targetRepo} (${res.status})`);
    return data.object.sha;
  };

  const gitGet = async (targetRepo, endpoint, label) => {
    const res = await ghApi('GET', endpoint, undefined, targetRepo);
    const data = await res.json().catch(() => ({}));
    if (!res.ok) throw ghFail(`Failed to read ${label} in ${targetRepo}: ${data.message || res.status}`);
    return data;
  };

  const createBlob = async (targetRepo, contentBase64) => {
    const res = await ghApi('POST', '/git/blobs', { content: contentBase64, encoding: 'base64' }, targetRepo);
    const data = await res.json().catch(() => ({}));
    if (!res.ok || !data.sha) throw ghFail(`Failed to create blob: ${data.message || res.status}`);
    return data.sha;
  };

  // Shared commit helper for every write. Builds the tree and commit on the current head,
  // then moves the ref without force. A moved ref (422) is retried from a fresh head.
  const commitChanges = async (targetRepo, treeItems, message) => {
    for (let attempt = 1; attempt <= 3; attempt++) {
      const headSha = await getBranchHead(targetRepo);
      const parent = await gitGet(targetRepo, `/git/commits/${headSha}`, 'commit');

      const treeRes = await ghApi('POST', '/git/trees', { base_tree: parent.tree.sha, tree: treeItems }, targetRepo);
      const treeData = await treeRes.json().catch(() => ({}));
      if (!treeRes.ok || !treeData.sha) throw ghFail(`Failed to create tree: ${treeData.message || treeRes.status}`);

      const commitRes = await ghApi('POST', '/git/commits', { message, tree: treeData.sha, parents: [headSha] }, targetRepo);
      const commitData = await commitRes.json().catch(() => ({}));
      if (!commitRes.ok || !commitData.sha) throw ghFail(`Failed to create commit: ${commitData.message || commitRes.status}`);

      const refRes = await ghApi('PATCH', `/git/refs/heads/${branchPath()}`, { sha: commitData.sha, force: false }, targetRepo);
      if (refRes.ok) return commitData.sha;
      if (refRes.status === 422 && attempt < 3) {
        await new Promise(r => setTimeout(r, attempt * 300));
        continue;
      }
      if (refRes.status === 422) throw apiError(409, 'conflict', 'The branch changed while saving. Reload and try again.');
      const refErr = await refRes.json().catch(() => ({}));
      throw ghFail(`Failed to update ref: ${refErr.message || refRes.status}`);
    }
  };

  // Full recursive tree of a commit (default: branch head). Callers check `truncated`.
  const readRepoTree = async (targetRepo, commitSha) => {
    const headSha = commitSha || await getBranchHead(targetRepo);
    const data = await gitGet(targetRepo, `/git/trees/${headSha}?recursive=1`, 'repository tree');
    return { commitSha: headSha, tree: data.tree || [], truncated: data.truncated === true };
  };

  // Current file metadata on the branch (null when missing or not a file). Works up to 100 MB.
  const getFileMeta = async (targetRepo, path) => {
    const res = await ghApi('GET', `/contents/${encPath(path)}?ref=${encodeURIComponent(mount.branch)}`, undefined, targetRepo);
    if (res.status === 404) return null;
    const data = await res.json().catch(() => ({}));
    if (!res.ok) throw ghFail(`Failed to read ${path} in ${targetRepo}: ${data.message || res.status}`);
    if (Array.isArray(data) || data.type !== 'file') return null;
    return data;
  };

  // Purge jsDelivr for written paths (max 20). Each purge gets 3 s; errors are ignored.
  const purgeCdn = async (targetRepo, paths) => {
    const unique = [...new Set(paths)].slice(0, 20);
    await Promise.allSettled(unique.map(p => {
      let timer;
      const purge = fetch(`https://purge.jsdelivr.net/gh/${mount.owner}/${targetRepo}@${mount.branch}/${encPath(p)}`).catch(() => null);
      const limit = new Promise(r => { timer = setTimeout(r, 3000); });
      return Promise.race([purge, limit]).finally(() => clearTimeout(timer));
    }));
  };

  // One file write: optional conflict check, one blob, one commit.
  // overwrite defaults to true. overwrite:false enforces the client sha or refuses an existing file.
  const writeFile = async ({ targetRepo, path, contentBase64, overwrite, sha, message }) => {
    if (overwrite === false) {
      const remote = await getFileMeta(targetRepo, path);
      if (sha && (!remote || remote.sha !== sha)) {
        throw apiError(409, 'conflict', 'This file changed on GitHub after it was loaded. Reload, or overwrite it.');
      }
      if (!sha && remote) {
        throw apiError(409, 'exists', `A file already exists at ${path}.`);
      }
    }
    const blobSha = await createBlob(targetRepo, contentBase64);
    const commitSha = await commitChanges(targetRepo, [{ path, mode: '100644', type: 'blob', sha: blobSha }], message);
    return { blobSha, commitSha };
  };

  const getMountConfig = async () => {
    try {
      const stateRes = await fetch(`${supabaseUrl}/rest/v1/gitrouter_app_state?id=eq.repo_mount_config&select=state_data`, {
        headers: { 'apikey': serviceKey, 'Authorization': `Bearer ${serviceKey}` }
      });
      if (stateRes.ok) {
        const rows = await stateRes.json();
        if (rows && rows.length > 0 && rows[0].state_data) {
          return rows[0].state_data;
        }
      }
    } catch(e) {}
    return {
      primaryRepo: repo,
      fallbackRepo: fallbackRepo,
      owner: owner,
      branch: 'main',
      activeMount: 'ALL',
      cdnProvider: 'jsdelivr'
    };
  };

  // Mount resolved once per request (read only). Write paths use this and never a fallback GET.
  // Resolved only for file actions, so other actions make no extra Supabase call.
  const FILE_ACTIONS = ['download', 'tree', 'tree_head', 'upload', 'create_file', 'make_file', 'create_folder', 'make_folder', 'upload_init', 'upload_chunk', 'upload_commit', 'delete', 'delete_files', 'rename_file', 'rename_folder'];
  const mountCfg = FILE_ACTIONS.includes(action) ? await getMountConfig() : {};
  const mount = {
    owner: mountCfg.owner || owner,
    primary: mountCfg.primaryRepo || repo,
    fallback: mountCfg.fallbackRepo || fallbackRepo,
    branch: mountCfg.branch || 'main'
  };
  // body.repo counts only when it is the primary or fallback repo; otherwise the primary.
  const resolveRepo = (requested) => (requested && (requested === mount.primary || requested === mount.fallback)) ? requested : mount.primary;
  // Repos the current mount shows: ALL shows both; a single mount shows one.
  const shownRepos = (requestedMount) => requestedMount === 'ALL'
    ? [...new Set([mount.primary, mount.fallback])]
    : [requestedMount === mount.fallback ? mount.fallback : mount.primary];

  try {
    if (action === 'get_mount_config') {
      const cfg = await getMountConfig();
      return res.status(200).json({ success: true, config: cfg });
    }

    if (action === 'update_mount_config') {
      const currentCfg = await getMountConfig();
      const requestedOwner = body.config && body.config.owner;
      if (requestedOwner && requestedOwner !== owner) {
        return res.status(400).json({ error: 'Mount owner cannot be changed from the dashboard.' });
      }
      const updatedCfg = {
        ...currentCfg,
        ...(body.config || {}),
        updated_at: new Date().toISOString()
      };
      await fetch(`${supabaseUrl}/rest/v1/gitrouter_app_state`, {
        method: 'POST',
        headers: {
          'apikey': serviceKey,
          'Authorization': `Bearer ${serviceKey}`,
          'Content-Type': 'application/json',
          'Prefer': 'resolution=merge-duplicates'
        },
        body: JSON.stringify({
          id: 'repo_mount_config',
          state_data: updatedCfg,
          updated_at: new Date().toISOString()
        })
      });
      await logAdminAction('update_mount_config', { config: updatedCfg });
      return res.status(200).json({ success: true, config: updatedCfg });
    }

    if (action === 'download') {
      if (!cleanPath) return res.status(400).json({ success: false, error: 'Missing path', code: 'bad_request' });
      const requestedRepo = body.repo ? resolveRepo(body.repo) : null;
      const primaryRepo = requestedRepo || mount.primary;
      let usedRepo = primaryRepo;
      const contentsEndpoint = `/contents/${encPath(cleanPath)}?ref=${encodeURIComponent(mount.branch)}`;
      let fileRes = await ghApi('GET', contentsEndpoint, undefined, primaryRepo);
      // Explicit opt-in: the fallback repo is read only when the caller named no repo.
      if (fileRes.status === 404 && !requestedRepo && mount.fallback !== primaryRepo) {
        usedRepo = mount.fallback;
        fileRes = await ghApi('GET', contentsEndpoint, undefined, mount.fallback);
      }
      if (fileRes.status === 404) return res.status(404).json({ success: false, error: 'File not found on GitHub', code: 'not_found' });
      const fileData = await fileRes.json().catch(() => ({}));
      if (!fileRes.ok) throw ghFail(`Failed to read ${cleanPath}: ${fileData.message || fileRes.status}`);
      if (Array.isArray(fileData) || fileData.type !== 'file') {
        return res.status(404).json({ success: false, error: 'File not found on GitHub', code: 'not_found' });
      }

      let base64Content = typeof fileData.content === 'string' ? fileData.content.replace(/\s+/g, '') : '';
      let size = fileData.size;
      // Contents API omits inline content above 1 MB (encoding "none"): read the blob instead.
      if (!base64Content && (fileData.size || 0) > 0) {
        const blobData = await gitGet(usedRepo, `/git/blobs/${fileData.sha}`, cleanPath);
        base64Content = String(blobData.content || '').replace(/\s+/g, '');
        size = blobData.size ?? size;
      }
      return res.status(200).json({
        success: true,
        content: Buffer.from(base64Content, 'base64').toString('utf8'),
        contentBase64: base64Content,
        sha: fileData.sha,
        repo: usedRepo,
        size
      });
    }

    if (action === 'tree_head') {
      const repos = shownRepos(body.mount || mountCfg.activeMount || 'ALL');
      const heads = await Promise.all(repos.map(r => getBranchHead(r)));
      return res.status(200).json({ success: true, sha: heads.join(':') });
    }

    if (action === 'tree') {
      const requestedMount = body.mount || mountCfg.activeMount || 'ALL';
      const shown = shownRepos(requestedMount);
      // Only the shown repos are loaded, so Object.values(heads) matches tree_head's sha order.
      const repos = shown;
      if (body.ref && !/^[0-9a-f]{40,64}$/i.test(String(body.ref))) {
        return res.status(400).json({ success: false, error: 'Invalid ref', code: 'bad_request' });
      }
      const pinRepo = body.ref ? resolveRepo(body.refRepo) : null;

      const loaded = {};
      let truncated = false;
      const headList = await Promise.all(repos.map(async (r) => {
        const commitSha = (pinRepo && r === pinRepo) ? String(body.ref) : await getBranchHead(r);
        const listing = await readRepoTree(r, commitSha);
        loaded[r] = listing.tree;
        if (listing.truncated) truncated = true;
        return commitSha;
      }));
      // Built in repo order (not completion order) so it joins to the same string as tree_head.
      const heads = {};
      repos.forEach((r, i) => { heads[r] = headList[i]; });

      const headSha = heads[mount.primary] || headList[0];
      if (requestedMount === 'ALL') {
        const mergedMap = new Map();
        (loaded[mount.primary] || []).forEach(item => {
          mergedMap.set(item.path, { ...item, _repo: mount.primary, _isPrimary: true });
        });
        (loaded[mount.fallback] || []).forEach(item => {
          if (mergedMap.has(item.path)) {
            mergedMap.get(item.path)._synced = true;
          } else {
            mergedMap.set(item.path, { ...item, _repo: mount.fallback, _isFallback: true });
          }
        });
        return res.status(200).json({
          success: true,
          tree: Array.from(mergedMap.values()),
          headSha,
          heads,
          mount: 'ALL',
          mountConfig: mountCfg,
          truncated
        });
      }

      const specificRepo = shown[0];
      const tree = (loaded[specificRepo] || []).map(i => ({ ...i, _repo: specificRepo }));
      return res.status(200).json({ success: true, tree, headSha, heads, mount: specificRepo, mountConfig: mountCfg, truncated });
    }

    if (action === 'sync_mount') {
      const mountCfg = await getMountConfig();
      const targetPrimary = mountCfg.primaryRepo || repo;
      const targetFallback = mountCfg.fallbackRepo || fallbackRepo;
      const targetOwner = mountCfg.owner || owner;
      const targetBranch = mountCfg.branch || 'main';

      const getFreshTree = async (repoName) => {
        try {
          let commitSha = targetBranch;
          const cRes = await fetch(`https://api.github.com/repos/${targetOwner}/${repoName}/commits/${targetBranch}?per_page=1&t=${Date.now()}`, {
            headers: {
              'Authorization': `Bearer ${githubToken}`,
              'Accept': 'application/vnd.github.v3+json',
              'User-Agent': 'MR-CAPSULES-ADMIN',
              'If-None-Match': '',
              'Cache-Control': 'no-cache, no-store, must-revalidate'
            }
          });
          if (cRes.ok) {
            const cData = await cRes.json();
            if (cData.sha) commitSha = cData.sha;
          }
          const tRes = await fetch(`https://api.github.com/repos/${targetOwner}/${repoName}/git/trees/${commitSha}?recursive=1`, {
            headers: {
              'Authorization': `Bearer ${githubToken}`,
              'Accept': 'application/vnd.github.v3+json',
              'User-Agent': 'MR-CAPSULES-ADMIN',
              'If-None-Match': '',
              'Cache-Control': 'no-cache, no-store, must-revalidate'
            }
          });
          if (tRes.ok) return await tRes.json();
        } catch(e) {}
        return { tree: [] };
      };

      const [primaryTreeRes, fallbackTreeRes] = await Promise.all([
        getFreshTree(targetPrimary),
        getFreshTree(targetFallback)
      ]);

      const primaryBlobs = new Map((primaryTreeRes.tree || []).filter(i => i.type === 'blob' && (i.path.startsWith('content/') || i.path.startsWith('cover/'))).map(i => [i.path, i.sha]));
      const fallbackBlobs = new Map((fallbackTreeRes.tree || []).filter(i => i.type === 'blob' && (i.path.startsWith('content/') || i.path.startsWith('cover/'))).map(i => [i.path, i.sha]));

      // Only import files from fallback into primary if missing (primary is master content store)
      const missingInPrimary = [];
      for (const [p, sha] of fallbackBlobs) {
        if (!primaryBlobs.has(p) && (p.startsWith('content/') || p.startsWith('cover/'))) {
          missingInPrimary.push({ path: p, sha });
        }
      }

      let syncedToPrimary = 0;
      for (const item of missingInPrimary.slice(0, 10)) {
        try {
          const enc = item.path.split('/').map(s => encodeURIComponent(s)).join('/');
          const fileRes = await fetch(`https://api.github.com/repos/${targetOwner}/${targetFallback}/contents/${enc}`, {
            headers: { 'Authorization': `Bearer ${githubToken}`, 'Accept': 'application/vnd.github.v3+json', 'User-Agent': 'MR-CAPSULES-ADMIN' }
          });
          if (fileRes.ok) {
            const fData = await fileRes.json();
            if (fData.content) {
              const putRes = await fetch(`https://api.github.com/repos/${targetOwner}/${targetPrimary}/contents/${enc}`, {
                method: 'PUT',
                headers: { 'Authorization': `Bearer ${githubToken}`, 'Accept': 'application/vnd.github.v3+json', 'User-Agent': 'MR-CAPSULES-ADMIN', 'Content-Type': 'application/json' },
                body: JSON.stringify({ message: `sync: mirror ${item.path} from ${targetFallback}`, content: fData.content })
              });
              if (putRes.ok) syncedToPrimary++;
            }
          }
        } catch(e) {}
      }

      const nowIso = new Date().toISOString();
      await fetch(`${supabaseUrl}/rest/v1/gitrouter_app_state`, {
        method: 'POST',
        headers: {
          'apikey': serviceKey,
          'Authorization': `Bearer ${serviceKey}`,
          'Content-Type': 'application/json',
          'Prefer': 'resolution=merge-duplicates'
        },
        body: JSON.stringify({
          id: 'repo_mount_config',
          state_data: {
            ...mountCfg,
            lastSyncedAt: nowIso,
            totalContentFiles: primaryBlobs.size,
            lastSyncResult: { syncedToPrimary, totalPrimary: primaryBlobs.size, timestamp: nowIso }
          },
          updated_at: nowIso
        })
      });

      await logAdminAction('sync_mount', { syncedToPrimary, totalPrimary: primaryBlobs.size });
      return res.status(200).json({
        success: true,
        syncedToPrimary,
        totalPrimary: primaryBlobs.size,
        message: `Content repository synced (${primaryBlobs.size} items active in ${targetPrimary}${syncedToPrimary > 0 ? `, ${syncedToPrimary} imported` : ''}).`
      });
    }

    if (['upload', 'create_file', 'make_file', 'create_folder', 'make_folder'].includes(action)) {
      if (!cleanPath) return res.status(400).json({ success: false, error: 'Missing path', code: 'bad_request' });
      const targetRepo = resolveRepo(body.repo);

      let finalPath = cleanPath;
      if (isFolderRequest) {
        // Strip trailing slashes and any .gitkeep suffix, then append "/.gitkeep" exactly once.
        let folderPath = cleanPath;
        let previous;
        do {
          previous = folderPath;
          folderPath = folderPath.replace(/\/+$/, '').replace(/\/\.gitkeep$/, '');
        } while (folderPath !== previous);
        if (!folderPath) return res.status(400).json({ success: false, error: 'Missing folder path', code: 'bad_request' });
        finalPath = `${folderPath}/.gitkeep`;
      }

      if ((action === 'create_file' || action === 'make_file') && !base64) {
        base64 = Buffer.from('<!DOCTYPE html>\n<html><head><meta charset="utf-8"><title>New Module</title></head><body><h1>New Module</h1></body></html>\n', 'utf8').toString('base64');
      }
      if (base64 === undefined || base64 === null) {
        base64 = '';
      }

      const result = await writeFile({
        targetRepo,
        path: finalPath,
        contentBase64: base64,
        overwrite: body.overwrite,
        sha,
        message: `admin: ${action.replace('_', ' ')} ${finalPath}`
      });
      await purgeCdn(targetRepo, [finalPath]);
      await logAdminAction(action, { path: finalPath, repo: targetRepo, commitSha: result.commitSha });
      return res.status(200).json({ success: true, path: finalPath, sha: result.blobSha, commitSha: result.commitSha, repo: targetRepo });
    }

    if (action === 'upload_init') {
      if (!cleanPath || cleanPath.endsWith('/')) return res.status(400).json({ success: false, error: 'Missing file path', code: 'bad_request' });
      const targetRepo = resolveRepo(body.repo);
      const totalChunks = Number(body.totalChunks);
      const totalBytes = Number(body.totalBytes);
      if (!Number.isInteger(totalChunks) || totalChunks < 1 || totalChunks > MAX_CHUNKS) {
        return res.status(400).json({ success: false, error: 'Invalid totalChunks', code: 'bad_request' });
      }
      if (!Number.isFinite(totalBytes) || totalBytes < 0) {
        return res.status(400).json({ success: false, error: 'Invalid totalBytes', code: 'bad_request' });
      }
      if (totalBytes > MAX_UPLOAD_BYTES) {
        return res.status(413).json({ success: false, error: 'File is larger than the 25MB limit.', code: 'too_large' });
      }
      // Stateless: chunks live as GitHub blobs and the client keeps their shas.
      const uploadId = `adm_${Date.now()}_${Math.random().toString(36).slice(2, 10).padEnd(8, '0')}`;
      return res.status(200).json({ success: true, uploadId, path: cleanPath, repo: targetRepo, maxChunkBase64: MAX_CHUNK_BASE64 });
    }

    if (action === 'upload_chunk') {
      const targetRepo = resolveRepo(body.repo);
      if (!UPLOAD_ID_RE.test(String(body.uploadId || ''))) return res.status(400).json({ success: false, error: 'Invalid uploadId', code: 'bad_request' });
      const index = Number(body.index);
      if (!Number.isInteger(index) || index < 1) return res.status(400).json({ success: false, error: 'Invalid index', code: 'bad_request' });
      const chunkBase64 = typeof body.chunkBase64 === 'string' ? body.chunkBase64 : '';
      if (!chunkBase64) return res.status(400).json({ success: false, error: 'Missing chunkBase64', code: 'bad_request' });
      if (chunkBase64.length > MAX_CHUNK_BASE64) {
        return res.status(413).json({ success: false, error: 'Chunk is too large. Send at most about 2 MB per chunk.', code: 'too_large' });
      }
      const blobSha = await createBlob(targetRepo, chunkBase64);
      return res.status(200).json({ success: true, index, blobSha });
    }

    if (action === 'upload_commit') {
      const targetRepo = resolveRepo(body.repo);
      if (!UPLOAD_ID_RE.test(String(body.uploadId || ''))) return res.status(400).json({ success: false, error: 'Invalid uploadId', code: 'bad_request' });
      if (!cleanPath || cleanPath.endsWith('/')) return res.status(400).json({ success: false, error: 'Missing file path', code: 'bad_request' });
      const chunkShas = Array.isArray(body.chunkShas) ? body.chunkShas : [];
      if (chunkShas.length === 0 || chunkShas.length > MAX_CHUNKS || !chunkShas.every(s => typeof s === 'string' && /^[0-9a-f]{40,64}$/i.test(s))) {
        return res.status(400).json({ success: false, error: 'Invalid chunkShas', code: 'bad_request' });
      }

      // Read each chunk blob in order and join the raw bytes.
      const parts = [];
      let totalBytes = 0;
      for (const chunkSha of chunkShas) {
        const blob = await gitGet(targetRepo, `/git/blobs/${chunkSha}`, 'upload chunk');
        const buf = Buffer.from(String(blob.content || '').replace(/\s+/g, ''), 'base64');
        totalBytes += buf.length;
        if (totalBytes > MAX_UPLOAD_BYTES) throw apiError(413, 'too_large', 'File is larger than the 25MB limit.');
        parts.push(buf);
      }

      const result = await writeFile({
        targetRepo,
        path: cleanPath,
        contentBase64: Buffer.concat(parts).toString('base64'),
        overwrite: body.overwrite,
        sha: body.sha,
        message: `admin: upload ${cleanPath}`
      });
      await purgeCdn(targetRepo, [cleanPath]);
      await logAdminAction('upload_commit', { path: cleanPath, repo: targetRepo, chunks: chunkShas.length, commitSha: result.commitSha });
      return res.status(200).json({ success: true, path: cleanPath, sha: result.blobSha, commitSha: result.commitSha, repo: targetRepo });
    }

    if (action === 'delete') {
      const targetRepo = resolveRepo(body.repo);
      if (!cleanPath) return res.status(400).json({ success: false, error: 'Missing path', code: 'bad_request' });
      const meta = await getFileMeta(targetRepo, cleanPath);
      if (!meta) return res.status(404).json({ success: false, error: `File not found: ${cleanPath}`, code: 'not_found' });

      const commitSha = await commitChanges(targetRepo, [{ path: cleanPath, mode: '100644', type: 'blob', sha: null }], `admin: delete ${cleanPath}`);
      await purgeCdn(targetRepo, [cleanPath]);
      await logAdminAction('delete', { path: cleanPath, repo: targetRepo, commitSha });
      return res.status(200).json({ success: true, commitSha, repo: targetRepo });
    }

    if (action === 'delete_files') {
      const targetRepo = resolveRepo(body.repo);
      const files = Array.isArray(body.files) ? body.files : [];
      const folders = Array.isArray(body.folders) ? body.folders : [];
      if (files.length === 0 && folders.length === 0) {
        return res.status(400).json({ success: false, error: 'Missing files array', code: 'bad_request' });
      }

      const listing = await readRepoTree(targetRepo);
      if (listing.truncated) throw ghFail('Repository tree is too large to delete in one request.');
      const blobs = listing.tree.filter(i => i.type === 'blob');
      const present = new Set(blobs.map(b => b.path));

      const wanted = new Set();
      for (const f of files) {
        const p = normalizeRepoPath(f && f.path);
        if (p && present.has(p)) wanted.add(p);
      }
      // Folders expand to every blob under them on the branch.
      for (const folder of folders) {
        const folderPath = normalizeRepoPath(folder);
        if (!folderPath) continue;
        const prefix = `${folderPath}/`;
        blobs.forEach(b => { if (b.path.startsWith(prefix)) wanted.add(b.path); });
      }

      const toDelete = [...wanted];
      if (toDelete.length === 0) return res.status(404).json({ success: false, error: 'None of the selected files were found.', code: 'not_found' });
      const commitSha = await commitChanges(
        targetRepo,
        toDelete.map(p => ({ path: p, mode: '100644', type: 'blob', sha: null })),
        `admin: bulk delete ${toDelete.length} files`
      );
      await purgeCdn(targetRepo, toDelete);
      await logAdminAction('delete_files', { count: toDelete.length, files: toDelete, repo: targetRepo, commitSha });
      return res.status(200).json({ success: true, commitSha, deleted: toDelete.length, repo: targetRepo });
    }

    if (action === 'get_config') {
      const sbKey = process.env.SUPABASE_SERVICE_ROLE_KEY;
      if (!sbKey) throw new Error("SUPABASE_SERVICE_ROLE_KEY not configured");
      const getRes = await fetch(`${supabaseUrl}/rest/v1/app_settings?limit=1`, {
        headers: { 'apikey': sbKey, 'Authorization': `Bearer ${sbKey}` }
      });
      if (!getRes.ok) throw new Error("Config fetch failed");
      const data = await getRes.json();
      if (!data || data.length === 0) throw new Error("Config not found in db");
      
      const configObj = {
        allowSignup: data[0].allow_signup,
        allowGuest: data[0].allow_guest,
        maintenanceMode: data[0].maintenance_mode,
        bannedDevices: data[0].banned_devices
      };
      // Return a dummy sha to satisfy the frontend code
      return res.status(200).json({ success: true, sha: 'supabase_db', config: configObj });
    }

    if (action === 'update_config') {
      const sbKey = process.env.SUPABASE_SERVICE_ROLE_KEY;
      if (!sbKey) throw new Error("SUPABASE_SERVICE_ROLE_KEY not configured");
      const { allowSignup, allowGuest, maintenanceMode, bannedDevices } = req.body;
      
      const payload = {};
      if (allowSignup !== undefined) payload.allow_signup = allowSignup;
      if (allowGuest !== undefined) payload.allow_guest = allowGuest;
      if (maintenanceMode !== undefined) payload.maintenance_mode = maintenanceMode;
      if (bannedDevices !== undefined) payload.banned_devices = bannedDevices;

      const getRes = await fetch(`${supabaseUrl}/rest/v1/app_settings?limit=1`, {
        headers: { 'apikey': sbKey, 'Authorization': `Bearer ${sbKey}` }
      });
      const data = await getRes.json();
      if (!data || data.length === 0) throw new Error("Config not found in db");
      const id = data[0].id;

      const updateRes = await fetch(`${supabaseUrl}/rest/v1/app_settings?id=eq.${id}`, {
        method: 'PATCH',
        headers: { 'apikey': sbKey, 'Authorization': `Bearer ${sbKey}`, 'Content-Type': 'application/json' },
        body: JSON.stringify(payload)
      });
      if (!updateRes.ok) throw new Error("Config update failed");
      
      await logAdminAction('update_config', payload);
      return res.status(200).json({ success: true, sha: 'supabase_db' });
    }

    if (action === 'rename_file') {
      const targetRepo = resolveRepo(body.repo);
      if (!cleanPath || !cleanNewPath) return res.status(400).json({ success: false, error: 'Missing path or newPath', code: 'bad_request' });
      if (cleanNewPath.endsWith('/')) return res.status(400).json({ success: false, error: 'newPath must name a file', code: 'bad_request' });

      // Keep the source extension when the new name has none, so the file stays visible in the app.
      const extOf = (name) => (name.match(/\.[A-Za-z0-9]+$/) || [''])[0];
      const srcName = cleanPath.split('/').pop();
      const dstName = cleanNewPath.split('/').pop();
      const dstPath = (!extOf(dstName) && extOf(srcName)) ? cleanNewPath + extOf(srcName) : cleanNewPath;

      if (dstPath === cleanPath) {
        const headSha = await getBranchHead(targetRepo);
        return res.status(200).json({ success: true, oldPath: cleanPath, newPath: dstPath, commitSha: headSha, repo: targetRepo });
      }

      const srcMeta = await getFileMeta(targetRepo, cleanPath);
      if (!srcMeta) return res.status(404).json({ success: false, error: `Original file not found (${cleanPath})`, code: 'not_found' });
      const dstMeta = await getFileMeta(targetRepo, dstPath);
      if (dstMeta && body.overwrite !== true) {
        return res.status(409).json({ success: false, error: `A file already exists at ${dstPath}.`, code: 'exists' });
      }

      const commitSha = await commitChanges(targetRepo, [
        { path: cleanPath, mode: '100644', type: 'blob', sha: null },
        { path: dstPath, mode: '100644', type: 'blob', sha: srcMeta.sha }
      ], `admin: rename ${cleanPath} to ${dstPath}`);
      await purgeCdn(targetRepo, [cleanPath, dstPath]);
      await logAdminAction('rename_file', { old: cleanPath, new: dstPath, repo: targetRepo, commitSha });
      return res.status(200).json({ success: true, oldPath: cleanPath, newPath: dstPath, commitSha, repo: targetRepo });
    }

    if (action === 'rename_folder') {
      const targetRepo = resolveRepo(body.repo);
      const srcFolder = normalizeRepoPath(body.oldPath || cleanPath);
      const dstFolder = normalizeRepoPath(body.newPath || cleanNewPath);
      if (!srcFolder || !dstFolder) return res.status(400).json({ success: false, error: 'Missing oldPath or newPath', code: 'bad_request' });

      const normOld = `${srcFolder}/`;
      const normNew = `${dstFolder}/`;
      if (srcFolder === dstFolder) {
        const headSha = await getBranchHead(targetRepo);
        return res.status(200).json({ success: true, commitSha: headSha, moved: 0, repo: targetRepo });
      }
      if (normNew.startsWith(normOld)) return res.status(400).json({ success: false, error: 'A folder cannot be moved into itself.', code: 'bad_request' });

      const listing = await readRepoTree(targetRepo);
      if (listing.truncated) throw ghFail('Repository tree is too large to rename a folder in one request.');
      const blobs = listing.tree.filter(i => i.type === 'blob');
      const affected = blobs.filter(i => i.path.startsWith(normOld));
      if (affected.length === 0) return res.status(404).json({ success: false, error: `No files found in folder ${normOld}`, code: 'not_found' });

      const destinationHasFiles = blobs.some(i => i.path.startsWith(normNew));
      if (destinationHasFiles && body.overwrite !== true) {
        return res.status(409).json({ success: false, error: `Destination ${normNew} already has files.`, code: 'exists' });
      }

      const treeItems = [];
      const written = [];
      for (const file of affected) {
        const newFilePath = normNew + file.path.slice(normOld.length);
        treeItems.push({ path: file.path, mode: '100644', type: 'blob', sha: null });
        treeItems.push({ path: newFilePath, mode: '100644', type: 'blob', sha: file.sha });
        written.push(file.path, newFilePath);
      }

      const commitSha = await commitChanges(targetRepo, treeItems, `admin: rename folder ${normOld} to ${normNew}`);
      await purgeCdn(targetRepo, written);
      await logAdminAction('rename_folder', { old: normOld, new: normNew, count: affected.length, repo: targetRepo, commitSha });
      return res.status(200).json({ success: true, commitSha, moved: affected.length, repo: targetRepo });
    }

    if (action === 'add_admin' || action === 'remove_admin' || action === 'ban_user') {
      if (!isSuperAdmin) return res.status(403).json({ error: 'Only SuperAdmin can manage users' });
      const sbKey = process.env.SUPABASE_SERVICE_ROLE_KEY;
      if (!sbKey) return res.status(500).json({ error: 'SUPABASE_SERVICE_ROLE_KEY not configured' });

      if (action === 'add_admin') {
        const { targetUserId, identifier } = req.body;
        const resRole = await fetch(`${supabaseUrl}/rest/v1/user_roles`, {
          method: 'POST',
          headers: { 'apikey': sbKey, 'Authorization': `Bearer ${sbKey}`, 'Content-Type': 'application/json', 'Prefer': 'resolution=ignore-duplicates' },
          body: JSON.stringify({ identifier: identifier, role: 'admin' })
        });
        if (!resRole.ok) throw new Error(await resRole.text());
        
        await logAdminAction('add_admin', { target: identifier });
        return res.status(200).json({ success: true });
      }

      if (action === 'remove_admin') {
        const { identifier } = req.body;
        const resRole = await fetch(`${supabaseUrl}/rest/v1/user_roles?identifier=eq.${encodeURIComponent(identifier)}`, {
          method: 'DELETE',
          headers: { 'apikey': sbKey, 'Authorization': `Bearer ${sbKey}` }
        });
        if (!resRole.ok) throw new Error(await resRole.text());
        
        await logAdminAction('remove_admin', { target: identifier });
        return res.status(200).json({ success: true });
      }

      if (action === 'ban_user') {
         const { userId, banned } = req.body;
         const getSbRes = await fetch(`${supabaseUrl}/auth/v1/admin/users/${userId}`, {
           headers: { 'apikey': sbKey, 'Authorization': `Bearer ${sbKey}` }
         });
         const userData = await getSbRes.json();
         const newAppMeta = { ...userData.app_metadata, banned: !!banned };
         
         const sbRes = await fetch(`${supabaseUrl}/auth/v1/admin/users/${userId}`, {
           method: 'PUT',
           headers: { 'apikey': sbKey, 'Authorization': `Bearer ${sbKey}`, 'Content-Type': 'application/json' },
           body: JSON.stringify({ app_metadata: newAppMeta })
         });
         if (!sbRes.ok) throw new Error(await sbRes.text());
         
         await logAdminAction(banned ? 'ban_user' : 'unban_user', { target: userData.email });
         return res.status(200).json({ success: true });
      }
    }

    if (action === 'get_users') {
      if (!isSuperAdmin) return res.status(403).json({ error: 'Only SuperAdmin can view users' });
      const sbKey = process.env.SUPABASE_SERVICE_ROLE_KEY;
      if (!sbKey) return res.status(500).json({ error: 'SUPABASE_SERVICE_ROLE_KEY not configured' });
      
      const { page = 1, per_page = 1000 } = req.body;
      const sbRes = await fetch(`${supabaseUrl}/auth/v1/admin/users?page=${page}&per_page=${per_page}`, {
        headers: { 'apikey': sbKey, 'Authorization': `Bearer ${sbKey}` }
      });
      if (!sbRes.ok) throw new Error(await sbRes.text());
      const data = await sbRes.json();

      const rolesRes = await fetch(`${supabaseUrl}/rest/v1/user_roles?select=*`, {
        headers: { 'apikey': sbKey, 'Authorization': `Bearer ${sbKey}` }
      });
      let rolesData = [];
      if (rolesRes.ok) rolesData = await rolesRes.json();

      const devicesRes = await fetch(`${supabaseUrl}/rest/v1/user_devices?select=*`, {
        headers: { 'apikey': sbKey, 'Authorization': `Bearer ${sbKey}` }
      });
      let devicesData = [];
      if (devicesRes.ok) devicesData = await devicesRes.json();
      
      const divRes = await fetch(`${supabaseUrl}/rest/v1/division_members?select=*`, {
        headers: { 'apikey': sbKey, 'Authorization': `Bearer ${sbKey}` }
      });
      let divData = [];
      if (divRes.ok) divData = await divRes.json();

      const usersWithRoles = (data.users || []).map(u => {
        const roleRecord = rolesData.find(r => r.identifier === u.email || r.identifier === (u.user_metadata || {}).username);
        const userDevices = devicesData.filter(d => d.user_id === u.id).map(d => ({
          id: d.device_id,
          added: d.created_at,
          last_seen: d.last_seen,
          name: d.device_name || 'Unknown',
          user_agent: d.user_agent || '',
          browser: d.browser || null,
          os: d.os || null,
          device_type: d.device_type || null,
          country: d.country || null,
          city: d.city || null,
          ip_hash: d.ip_hash || null,
          is_safari: d.is_safari || false,
          fingerprint: d.fingerprint || null
        }));
        const divRecord = divData.find(d => d.user_id === u.id);
        
        // Ensure user_metadata exists
        const user_metadata = u.user_metadata || {};
        user_metadata.devices = userDevices;
        user_metadata.division = divRecord ? divRecord.division_id : null;
        user_metadata.whatsapp = divRecord ? divRecord.whatsapp : null;

        return { ...u, user_metadata, role: roleRecord ? roleRecord.role : 'user' };
      });

      const statsRes = await fetch(`${supabaseUrl}/rest/v1/global_stats?id=eq.1&select=total_uptime`, {
        headers: { 'apikey': sbKey, 'Authorization': `Bearer ${sbKey}` }
      });
      let globalStats = { total_uptime: 0 };
      if (statsRes.ok) {
        const statsData = await statsRes.json();
        if (statsData.length > 0) globalStats = statsData[0];
      }

      const search = (req.body.query || req.body.search || '').toLowerCase().trim();
      let filteredUsers = usersWithRoles;
      if (search) {
        filteredUsers = filteredUsers.filter(u =>
          (u.email && u.email.toLowerCase().includes(search)) ||
          (u.user_metadata?.full_name && u.user_metadata.full_name.toLowerCase().includes(search)) ||
          (u.user_metadata?.username && u.user_metadata.username.toLowerCase().includes(search)) ||
          (u.user_metadata?.whatsapp && u.user_metadata.whatsapp.toLowerCase().includes(search)) ||
          (u.user_metadata?.division && u.user_metadata.division.toLowerCase().includes(search))
        );
      }

      return res.status(200).json({ success: true, total: filteredUsers.length, users: filteredUsers, globalStats });
    }

    if (action === 'get_activity_logs') {
      if (!isAdmin && !isSuperAdmin) return res.status(403).json({ error: 'Admin access required' });
      const sbKey = process.env.SUPABASE_SERVICE_ROLE_KEY;
      if (!sbKey) return res.status(500).json({ error: 'SUPABASE_SERVICE_ROLE_KEY not configured' });

      try {
        const targetUserId = req.body.user_id || req.body.userId || null;
        const targetUserEmail = req.body.email || req.body.user_email || null;
        const limitCount = Math.min(parseInt(req.body.limit, 10) || 60, 200);

        // Filter user_activity_logs by user if requested (User 360 view with OR query support)
        let userActivityQuery = `order=created_at.desc&limit=${limitCount}`;
        if (targetUserId && targetUserEmail) {
          userActivityQuery += `&or=(user_id.eq.${encodeURIComponent(targetUserId)},user_email.eq.${encodeURIComponent(targetUserEmail.toLowerCase())})`;
        } else if (targetUserId) {
          userActivityQuery += `&user_id=eq.${encodeURIComponent(targetUserId)}`;
        } else if (targetUserEmail) {
          userActivityQuery += `&user_email=eq.${encodeURIComponent(targetUserEmail.toLowerCase())}`;
        }

        const [userActivityRes, adminLogsRes, logsRes, devRes, usersRes] = await Promise.all([
          fetch(`${supabaseUrl}/rest/v1/user_activity_logs?${userActivityQuery}`, {
            headers: { 'apikey': sbKey, 'Authorization': `Bearer ${sbKey}` }
          }),
          fetch(`${supabaseUrl}/rest/v1/admin_action_logs?order=created_at.desc&limit=50`, {
            headers: { 'apikey': sbKey, 'Authorization': `Bearer ${sbKey}` }
          }),
          fetch(`${supabaseUrl}/rest/v1/activity_logs?order=time.desc&limit=60`, {
            headers: { 'apikey': sbKey, 'Authorization': `Bearer ${sbKey}` }
          }),
          fetch(`${supabaseUrl}/rest/v1/user_devices?order=last_seen.desc.nullslast&limit=30`, {
            headers: { 'apikey': sbKey, 'Authorization': `Bearer ${sbKey}` }
          }),
          fetch(`${supabaseUrl}/auth/v1/admin/users?per_page=100`, {
            headers: { 'apikey': sbKey, 'Authorization': `Bearer ${sbKey}` }
          })
        ]);

        const [userActivityData, adminLogsData, logsData, devData, usersJson] = await Promise.all([
          userActivityRes.ok ? userActivityRes.json() : [],
          adminLogsRes.ok ? adminLogsRes.json() : [],
          logsRes.ok ? logsRes.json() : [],
          devRes.ok ? devRes.json() : [],
          usersRes.ok ? usersRes.json() : { users: [] }
        ]);
        const userMap = {};
        (usersJson.users || []).forEach(u => {
          userMap[u.id] = {
            email: u.email,
            username: u.user_metadata?.username || u.user_metadata?.full_name || u.email?.split('@')[0],
            last_sign_in: u.last_sign_in_at
          };
        });

        const signups = (usersJson.users || []).filter(u => u.created_at).map(u => {
          const email = (u.email || '').toLowerCase();
          const meta = u.user_metadata || {};
          const username = meta.username || meta.full_name || email.split('@')[0] || 'Unknown';
          const isGuest = meta.is_guest === true || email.startsWith('guest_') || username.startsWith('guest_') || (email.includes('@mrcapsules.com') && email.startsWith('guest'));
          return {
            id: 'signup_' + u.id,
            type: isGuest ? 'guest_signup' : 'signup',
            time: u.created_at,
            user: username,
            email: u.email,
            isGuest
          };
        });

        const signins = (usersJson.users || []).filter(u => u.last_sign_in_at).map(u => {
          const email = (u.email || '').toLowerCase();
          const meta = u.user_metadata || {};
          const username = meta.username || meta.full_name || email.split('@')[0] || 'Unknown';
          const isGuest = meta.is_guest === true || email.startsWith('guest_') || username.startsWith('guest_') || (email.includes('@mrcapsules.com') && email.startsWith('guest'));
          return {
            id: 'login_' + u.id + '_' + new Date(u.last_sign_in_at).getTime(),
            type: 'login',
            time: u.last_sign_in_at,
            user: username,
            email: u.email,
            isGuest
          };
        });

        return res.status(200).json({
          success: true,
          user_activity_logs: userActivityData,
          admin_action_logs: adminLogsData,
          activity_logs: logsData,
          signups,
          signins,
          devices: devData.map(d => ({
            ...d,
            userInfo: userMap[d.user_id] || { email: 'Unknown', username: 'Unknown' }
          }))
        });
      } catch (err) {
        return res.status(500).json({ error: 'Failed to fetch activity logs: ' + err.message });
      }
    }

    if (action === 'log_activity') {
      const sbKey = process.env.SUPABASE_SERVICE_ROLE_KEY;
      if (!sbKey) return res.status(500).json({ error: 'Server config error' });
      const { type, log_id, user_name, email: logEmail, dev_str } = req.body;
      if (!type) return res.status(400).json({ error: 'Missing log type' });

      try {
        const payload = {
          log_id: log_id || `${type}_${email}_${Date.now()}`,
          type: type,
          time: new Date().toISOString(),
          user_name: user_name || username || email,
          email: logEmail || email,
          dev_str: dev_str || req.headers['user-agent'] || null
        };

        const insertRes = await fetch(`${supabaseUrl}/rest/v1/activity_logs`, {
          method: 'POST',
          headers: {
            'apikey': sbKey,
            'Authorization': `Bearer ${sbKey}`,
            'Content-Type': 'application/json',
            'Prefer': 'resolution=merge-duplicates'
          },
          body: JSON.stringify(payload)
        });

        if (!insertRes.ok) {
          const errText = await insertRes.text();
          return res.status(500).json({ error: errText });
        }

        return res.status(200).json({ success: true, log: payload });
      } catch (err) {
        return res.status(500).json({ error: 'Failed to log activity: ' + err.message });
      }
    }

    if (action === 'batch_create_users') {
      if (!isAdmin && !isSuperAdmin) return res.status(403).json({ error: 'Admin access required' });
      const sbKey = process.env.SUPABASE_SERVICE_ROLE_KEY;
      if (!sbKey) return res.status(500).json({ error: 'SUPABASE_SERVICE_ROLE_KEY not configured' });

      const { users: rawUsers, default_password = '', default_division = null, stop_on_error = false } = req.body;
      if (!Array.isArray(rawUsers) || rawUsers.length === 0) return res.status(400).json({ error: 'Missing or empty users array' });

      const existingRes = await fetch(`${supabaseUrl}/auth/v1/admin/users?per_page=1000`, {
        headers: { 'apikey': sbKey, 'Authorization': `Bearer ${sbKey}` }
      });
      const existingData = existingRes.ok ? await existingRes.json() : { users: [] };
      const existingEmailSet = new Set((existingData.users || []).map(u => (u.email || '').toLowerCase().trim()));
      const seenInBatch = new Set();

      const created = [];
      const failed = [];

      for (let idx = 0; idx < rawUsers.length; idx++) {
        const u = rawUsers[idx];
        const userEmail = (u.email || '').trim().toLowerCase();
        const userPass = u.password || default_password;
        const fullName = (u.full_name || u.name || '').trim();
        const username = (u.username || (userEmail ? userEmail.split('@')[0] : '')).trim();
        const whatsapp = (u.whatsapp || '').trim();
        const division = (u.division_id || u.division || default_division || '').toLowerCase().trim();
        const grantAdmin = u.is_admin === true;

        if (!userEmail || !userEmail.includes('@')) {
          failed.push({ index: idx, email: userEmail, error: 'Invalid or missing email' });
          if (stop_on_error) break;
          continue;
        }
        if (!userPass || userPass.length < 6) {
          failed.push({ index: idx, email: userEmail, error: 'Password must be at least 6 characters' });
          if (stop_on_error) break;
          continue;
        }
        if (existingEmailSet.has(userEmail) || seenInBatch.has(userEmail)) {
          failed.push({ index: idx, email: userEmail, error: `User with email "${userEmail}" already exists` });
          if (stop_on_error) break;
          continue;
        }
        seenInBatch.add(userEmail);

        try {
          const createRes = await fetch(`${supabaseUrl}/auth/v1/admin/users`, {
            method: 'POST',
            headers: { 'apikey': sbKey, 'Authorization': `Bearer ${sbKey}`, 'Content-Type': 'application/json' },
            body: JSON.stringify({
              email: userEmail,
              password: userPass,
              email_confirm: true,
              user_metadata: { full_name: fullName || username, username, whatsapp, email: userEmail },
              app_metadata: { provider: 'email', providers: ['email'], banned: false }
            })
          });

          if (!createRes.ok) {
            const errTxt = await createRes.text();
            failed.push({ index: idx, email: userEmail, error: `Supabase Auth error: ${errTxt}` });
            if (stop_on_error) break;
            continue;
          }

          const createdUser = await createRes.json();
          existingEmailSet.add(userEmail);

          let assignedDiv = null;
          if (['management', 'development', 'review'].includes(division)) {
            await fetch(`${supabaseUrl}/rest/v1/division_members`, {
              method: 'POST',
              headers: { 'apikey': sbKey, 'Authorization': `Bearer ${sbKey}`, 'Content-Type': 'application/json', 'Prefer': 'resolution=merge-duplicates' },
              body: JSON.stringify({ user_id: createdUser.id, division_id: division, whatsapp })
            });
            assignedDiv = division;
          }

          let adminAssigned = false;
          if (grantAdmin && isSuperAdmin) {
            await fetch(`${supabaseUrl}/rest/v1/user_roles`, {
              method: 'POST',
              headers: { 'apikey': sbKey, 'Authorization': `Bearer ${sbKey}`, 'Content-Type': 'application/json', 'Prefer': 'resolution=merge-duplicates' },
              body: JSON.stringify({ identifier: userEmail, role: 'admin' })
            });
            adminAssigned = true;
          }

          created.push({ id: createdUser.id, email: userEmail, username, division: assignedDiv || 'none', is_admin: adminAssigned });
        } catch (err) {
          failed.push({ index: idx, email: userEmail, error: err.message });
          if (stop_on_error) break;
        }
      }

      await logAdminAction('batch_create_users', { createdCount: created.length, failedCount: failed.length });
      return res.status(200).json({ success: true, created_count: created.length, failed_count: failed.length, created, failed });
    }

    if (action === 'batch_award_points') {
      if (!isAdmin && !isSuperAdmin && !hasDivision) return res.status(403).json({ error: 'Team access required' });
      const sbKey = process.env.SUPABASE_SERVICE_ROLE_KEY;
      if (!sbKey) return res.status(500).json({ error: 'SUPABASE_SERVICE_ROLE_KEY not configured' });

      const points = Number(req.body.points);
      if (isNaN(points) || points === 0) return res.status(400).json({ error: 'Valid numeric points required' });

      const contribType = req.body.type || 'batch_award';
      const taskId = req.body.task_id || null;
      const excludeBanned = req.body.exclude_banned !== false;
      const divisionId = req.body.division_id ? String(req.body.division_id).toLowerCase().trim() : null;

      let targetUserIds = [];

      if (Array.isArray(req.body.users) && req.body.users.length > 0) {
        const usersRes = await fetch(`${supabaseUrl}/auth/v1/admin/users?per_page=1000`, {
          headers: { 'apikey': sbKey, 'Authorization': `Bearer ${sbKey}` }
        });
        if (!usersRes.ok) throw new Error(await usersRes.text());
        const { users } = await usersRes.json();
        const emailMap = new Map((users || []).map(u => [(u.email || '').toLowerCase().trim(), u]));
        const idMap = new Map((users || []).map(u => [u.id, u]));

        for (const uItem of req.body.users) {
          if (typeof uItem === 'string') {
            const matched = idMap.get(uItem.trim()) || emailMap.get(uItem.trim().toLowerCase());
            if (matched) targetUserIds.push({ userId: matched.id, points });
          } else if (typeof uItem === 'object' && uItem !== null) {
            const uid = uItem.user_id || '';
            const uemail = (uItem.user_email || uItem.email || '').trim().toLowerCase();
            const matched = (uid ? idMap.get(uid) : null) || (uemail ? emailMap.get(uemail) : null);
            if (matched) targetUserIds.push({ userId: matched.id, points: Number(uItem.points) || points });
          }
        }
      } else {
        const usersRes = await fetch(`${supabaseUrl}/auth/v1/admin/users?per_page=1000`, {
          headers: { 'apikey': sbKey, 'Authorization': `Bearer ${sbKey}` }
        });
        if (!usersRes.ok) throw new Error(await usersRes.text());
        const { users } = await usersRes.json();
        let filteredUsers = users || [];

        if (excludeBanned) {
          filteredUsers = filteredUsers.filter(u => !(u.banned_until || (u.app_metadata && u.app_metadata.banned)));
        }

        if (divisionId) {
          const divRes = await fetch(`${supabaseUrl}/rest/v1/division_members?division_id=eq.${encodeURIComponent(divisionId)}&select=user_id`, {
            headers: { 'apikey': sbKey, 'Authorization': `Bearer ${sbKey}` }
          });
          const divRows = divRes.ok ? await divRes.json() : [];
          const memberSet = new Set((divRows || []).map(d => d.user_id));
          filteredUsers = filteredUsers.filter(u => memberSet.has(u.id));
        }

        targetUserIds = filteredUsers.map(u => ({ userId: u.id, points }));
      }

      if (targetUserIds.length === 0) {
        return res.status(200).json({ success: true, message: 'No users matched', total_users_awarded: 0, total_points_awarded: 0 });
      }

      const records = targetUserIds.map(t => {
        const row = { user_id: t.userId, points: t.points, type: contribType };
        if (taskId) row.task_id = taskId;
        return row;
      });

      const CHUNK_SIZE = 100;
      let insertedCount = 0;
      let totalPoints = 0;

      for (let i = 0; i < records.length; i += CHUNK_SIZE) {
        const chunk = records.slice(i, i + CHUNK_SIZE);
        const insRes = await fetch(`${supabaseUrl}/rest/v1/contributions`, {
          method: 'POST',
          headers: { 'apikey': sbKey, 'Authorization': `Bearer ${sbKey}`, 'Content-Type': 'application/json', 'Prefer': 'return=minimal' },
          body: JSON.stringify(chunk)
        });
        if (!insRes.ok) throw new Error(`Bulk insert failed: ${await insRes.text()}`);
        insertedCount += chunk.length;
        totalPoints += chunk.reduce((sum, r) => sum + r.points, 0);
      }

      await logAdminAction('batch_award_points', { count: insertedCount, total_points: totalPoints, points_each: points });
      return res.status(200).json({ success: true, total_users_awarded: insertedCount, total_points_awarded: totalPoints, points_each: points });
    }

    if (action === 'delete_user') {
      if (!isSuperAdmin) return res.status(403).json({ error: 'Only SuperAdmin can delete users' });
      const { userId } = req.body;
      const sbKey = process.env.SUPABASE_SERVICE_ROLE_KEY;
      if (!sbKey) return res.status(500).json({ error: 'SUPABASE_SERVICE_ROLE_KEY not configured' });
      
      const sbRes = await fetch(`${supabaseUrl}/auth/v1/admin/users/${userId}`, {
        method: 'DELETE',
        headers: { 'apikey': sbKey, 'Authorization': `Bearer ${sbKey}` }
      });
      if (!sbRes.ok) throw new Error(await sbRes.text());
      return res.status(200).json({ success: true });
    }

    if (action === 'reset_user_password') {
      if (!isAdmin && !isSuperAdmin) return res.status(403).json({ error: 'Admin access required' });
      const { userId, newPassword } = req.body;
      if (!userId || !newPassword) return res.status(400).json({ error: 'Missing userId or newPassword' });
      if (newPassword.length < 6) return res.status(400).json({ error: 'Password must be at least 6 characters' });

      const sbKey = process.env.SUPABASE_SERVICE_ROLE_KEY;
      if (!sbKey) return res.status(500).json({ error: 'SUPABASE_SERVICE_ROLE_KEY not configured' });

      // Only the SuperAdmin may reset another admin's (or the SuperAdmin's) password
      if (!isSuperAdmin) {
        const targetRes = await fetch(`${supabaseUrl}/auth/v1/admin/users/${encodeURIComponent(userId)}`, {
          headers: { 'apikey': sbKey, 'Authorization': `Bearer ${sbKey}` }
        });
        if (!targetRes.ok) return res.status(404).json({ error: 'User not found' });
        const target = await targetRes.json();
        const targetEmail = target.email || '';
        if (targetEmail === superAdminEmail) {
          return res.status(403).json({ error: 'Only SuperAdmin can reset this password' });
        }
        const tRoleRes = await fetch(`${supabaseUrl}/rest/v1/user_roles?identifier=eq.${encodeURIComponent(targetEmail)}&select=role`, {
          headers: { 'apikey': sbKey, 'Authorization': `Bearer ${sbKey}` }
        });
        const tRoles = tRoleRes.ok ? await tRoleRes.json() : [];
        if (!tRoleRes.ok || (Array.isArray(tRoles) && tRoles.some(r => r.role === 'admin'))) {
          return res.status(403).json({ error: 'Only SuperAdmin can reset an admin password' });
        }
      }

      const sbRes = await fetch(`${supabaseUrl}/auth/v1/admin/users/${encodeURIComponent(userId)}`, {
        method: 'PUT',
        headers: {
          'apikey': sbKey,
          'Authorization': `Bearer ${sbKey}`,
          'Content-Type': 'application/json'
        },
        body: JSON.stringify({ password: newPassword })
      });

      if (!sbRes.ok) {
        const errText = await sbRes.text();
        return res.status(500).json({ error: 'Failed to reset password: ' + errText });
      }

      await logAdminAction('reset_user_password', { targetUserId: userId });
      return res.status(200).json({ success: true, message: 'Password updated successfully' });
    }

    if (action === 'remove_user_device') {
      const { userId, deviceId } = req.body;
      if (!userId || !deviceId) return res.status(400).json({ error: 'Missing userId or deviceId' });
      const sbKey = process.env.SUPABASE_SERVICE_ROLE_KEY;
      if (!sbKey) return res.status(500).json({ error: 'SUPABASE_SERVICE_ROLE_KEY not configured' });

      // Permission check: regular user can delete their own, Admin can delete non-admins, SuperAdmin can delete anyone
      const isSelf = userData && userData.id === userId;
      if (!isSelf && !isAdmin && !isSuperAdmin) {
        return res.status(403).json({ error: 'Permission denied' });
      }

      await fetch(`${supabaseUrl}/rest/v1/user_devices?user_id=eq.${userId}&device_id=eq.${encodeURIComponent(deviceId)}`, {
        method: 'DELETE',
        headers: { 'apikey': sbKey, 'Authorization': `Bearer ${sbKey}` }
      });

      const getSbRes = await fetch(`${supabaseUrl}/auth/v1/admin/users/${userId}`, {
        headers: { 'apikey': sbKey, 'Authorization': `Bearer ${sbKey}` }
      });
      if (getSbRes.ok) {
        const targetUserData = await getSbRes.json();
        const userMeta = targetUserData.user_metadata || {};
        let devices = Array.isArray(userMeta.devices) ? userMeta.devices : [];
        devices = devices.filter(d => d.id !== deviceId);

        await fetch(`${supabaseUrl}/auth/v1/admin/users/${userId}`, {
          method: 'PUT',
          headers: { 'apikey': sbKey, 'Authorization': `Bearer ${sbKey}`, 'Content-Type': 'application/json' },
          body: JSON.stringify({ user_metadata: { ...userMeta, devices } })
        });
      }

      await logAdminAction('remove_user_device', { targetUserId: userId, deviceId });
      return res.status(200).json({ success: true });
    }

    if (action === 'cleanup_guests') {
      const sbKey = process.env.SUPABASE_SERVICE_ROLE_KEY;
      if (!sbKey) return res.status(500).json({ error: 'SUPABASE_SERVICE_ROLE_KEY not configured' });

      const maxAge = (typeof req.body?.max_age_hours === 'number' && req.body.max_age_hours > 0) ? req.body.max_age_hours : 24;
      const cutoff = new Date(Date.now() - maxAge * 60 * 60 * 1000).toISOString();

      // 1. Collect stale guests (paginated)
      const guestUsers = [];
      let page = 1;
      let hasMore = true;
      while (hasMore) {
        const usersRes = await fetch(`${supabaseUrl}/auth/v1/admin/users?page=${page}&per_page=100`, {
          headers: { 'apikey': sbKey, 'Authorization': `Bearer ${sbKey}` }
        });
        if (!usersRes.ok) {
           const err = await usersRes.text();
           return res.status(500).json({ error: 'Failed to fetch users: ' + err });
        }
        const usersData = await usersRes.json();
        const users = usersData.users || [];
        users.forEach(u => {
          const isGuestEmail = u.email && /^guest_\d+_\d+@mrcapsules\.com$/.test(u.email);
          const isGuestMeta = u.user_metadata && u.user_metadata.is_guest === true;
          const isOldEnough = new Date(u.created_at) <= new Date(cutoff);
          if ((isGuestEmail || isGuestMeta) && isOldEnough) guestUsers.push(u);
        });
        if (users.length < 100) hasMore = false;
        page++;
      }

      let deleted = 0;
      let errors = [];

      if (guestUsers.length > 0) {
        const ids = guestUsers.map(g => g.id);
        const restHeaders = { 'apikey': sbKey, 'Authorization': `Bearer ${sbKey}`, 'Content-Type': 'application/json', 'Prefer': 'return=minimal' };
        const idFilter = `in.(${ids.join(',')})`;

        // 2. Bulk-delete related rows: one request per table instead of N per guest
        const bulkResults = await Promise.all([
          'division_members', 'user_stats', 'user_devices', 'division_requests',
          'contributions', 'oauth_tokens', 'oauth_codes'
        ].map(t =>
          fetch(`${supabaseUrl}/rest/v1/${t}?user_id=${idFilter}`, { method: 'DELETE', headers: restHeaders })
            .then(r => r.ok ? null : `${t}: ${r.status}`)
            .catch(e => `${t}: ${e.message}`)
        ));
        bulkResults.forEach(e => { if (e) errors.push({ table: e }); });

        const patchRes = await fetch(`${supabaseUrl}/rest/v1/content_tasks?assigned_to=${idFilter}`, {
          method: 'PATCH',
          headers: restHeaders,
          body: JSON.stringify({ assigned_to: null })
        }).catch(e => null);
        if (patchRes && !patchRes.ok) errors.push({ table: `content_tasks: ${patchRes.status}` });

        const identifiers = [];
        guestUsers.forEach(g => {
          if (g.email) identifiers.push(`"${g.email}"`);
          if (g.user_metadata?.username) identifiers.push(`"${g.user_metadata.username}"`);
        });
        if (identifiers.length > 0) {
          const rolesRes = await fetch(`${supabaseUrl}/rest/v1/user_roles?identifier=in.(${identifiers.join(',')})`, {
            method: 'DELETE', headers: restHeaders
          }).catch(e => null);
          if (rolesRes && !rolesRes.ok) errors.push({ table: `user_roles: ${rolesRes.status}` });
        }

        // 3. Delete auth users in parallel batches of 10
        for (let i = 0; i < guestUsers.length; i += 10) {
          const batch = guestUsers.slice(i, i + 10);
          await Promise.all(batch.map(async (guest) => {
            try {
              const delRes = await fetch(`${supabaseUrl}/auth/v1/admin/users/${guest.id}`, { method: 'DELETE', headers: { 'apikey': sbKey, 'Authorization': `Bearer ${sbKey}` } });
              if (delRes.ok) deleted++;
              else errors.push({ email: guest.email, error: (await delRes.text()).slice(0, 300) });
            } catch(e) {
              errors.push({ email: guest.email, error: e.message });
            }
          }));
        }
      }

      await logAdminAction('cleanup_guests', { maxAgeHours: maxAge, totalFound: guestUsers.length, deleted });
      return res.status(200).json({
        success: true,
        max_age_hours: maxAge,
        total_guests_found: guestUsers.length,
        deleted,
        failed: guestUsers.length - deleted,
        errors: errors.length > 0 ? errors.slice(0, 20) : undefined
      });
    }

    if (action === 'report_issue') {
      const sbKey = serviceKey;
      const { task_id, issue_type, question_index, description } = req.body;
      const resData = await fetch(`${supabaseUrl}/rest/v1/review_issues`, {
        method: 'POST',
        headers: { 'apikey': sbKey, 'Authorization': `Bearer ${sbKey}`, 'Content-Type': 'application/json' },
        body: JSON.stringify({
          task_id,
          reviewer_id: userData.id,
          issue_type,
          question_index,
          description,
          status: 'open'
        })
      });
      if (!resData.ok) throw new Error(await resData.text());
      return res.status(200).json({ success: true });
    }

    if (action === 'get_issues') {
      const sbKey = serviceKey;
      const task_id = req.body?.task_id || new URL(req.url, `https://${host}`).searchParams.get('task_id');
      if (!task_id) return res.status(400).json({ error: 'Missing task_id' });
      const resData = await fetch(`${supabaseUrl}/rest/v1/review_issues?task_id=eq.${encodeURIComponent(task_id)}&order=created_at.desc`, {
        headers: { 'apikey': sbKey, 'Authorization': `Bearer ${sbKey}` }
      });
      const data = await resData.json();
      return res.status(200).json({ success: true, issues: data });
    }

    if (action === 'resolve_issue') {
      const sbKey = serviceKey;
      const { issue_id } = req.body;
      if (!issue_id) return res.status(400).json({ error: 'Missing issue_id' });
      const resData = await fetch(`${supabaseUrl}/rest/v1/review_issues?id=eq.${encodeURIComponent(issue_id)}`, {
        method: 'PATCH',
        headers: { 'apikey': sbKey, 'Authorization': `Bearer ${sbKey}`, 'Content-Type': 'application/json' },
        body: JSON.stringify({ status: 'fixed', resolved_at: new Date().toISOString() })
      });
      if (!resData.ok) throw new Error(await resData.text());
      return res.status(200).json({ success: true });
    }

    return res.status(400).json({ error: 'Unknown action' });
  } catch (error) {
    const status = error.statusCode || 500;
    const CODES = ['conflict', 'exists', 'too_large', 'not_found', 'bad_request', 'forbidden', 'github_error'];
    const code = CODES.includes(error.code) ? error.code : (status === 502 ? 'github_error' : 'server_error');
    return res.status(status).json({ success: false, error: error.message, code });
  }
}
