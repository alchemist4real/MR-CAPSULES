// Codebase (code repo) tools, SuperAdmin only.

import { NOT_HANDLED, logAction } from '../common.js';
import { contentDelete } from './content.js';
import { contentUpload } from './upload.js';
import { err400, err403, validateCodebasePath } from '../validate.js';

export async function codebaseReadFile(paramsOrPath, adminEmail, githubToken, owner, repo, su, sk) {
  const isString = typeof paramsOrPath === 'string';
  const path = isString ? paramsOrPath : paramsOrPath.path;
  const params = isString ? {} : paramsOrPath;

  const cleanPath = path.split('/').map(encodeURIComponent).join('/');
  const res = await fetch(`https://api.github.com/repos/${owner}/${repo}/contents/${cleanPath}`, {
    headers: { 'Authorization': `Bearer ${githubToken}`, 'Accept': 'application/vnd.github+json', 'User-Agent': 'MR-CAPSULES-MCP' }
  });
  if (!res.ok) throw new Error(`Failed to read codebase file ${path}: ${res.statusText}`);
  const data = await res.json();
  if (data.type !== 'file') throw err400(`Path ${path} is a ${data.type}, not a file`);
  const contentUtf8 = Buffer.from(data.content.replace(/\n/g, ''), 'base64').toString('utf8');
  await logAction(adminEmail, 'mcp_codebase_read', { path }, su, sk);

  const lines = contentUtf8.split('\n');
  const totalLines = lines.length;

  if (params.start_line !== undefined || params.end_line !== undefined) {
    const start = Math.max(1, parseInt(params.start_line) || 1);
    const end = Math.min(totalLines, Math.max(start, parseInt(params.end_line) || (start + 100)));
    const sliced = lines.slice(start - 1, end).join('\n');
    return {
      path,
      total_lines: totalLines,
      slice: { start_line: start, end_line: end, returned_lines: end - start + 1 },
      content: sliced,
      sha: data.sha,
      size: data.size
    };
  }

  if (contentUtf8.length > 40000 && params.force !== true) {
    const sliced = lines.slice(0, 100).join('\n');
    return {
      path,
      total_lines: totalLines,
      slice: { start_line: 1, end_line: 100, returned_lines: 100 },
      content: sliced,
      truncated: true,
      sha: data.sha,
      size: data.size,
      warning: `File is large (${(data.size / 1024).toFixed(1)} KB, ${totalLines} lines). Showing first 100 lines. Call with start_line and end_line, or pass force: true for full file.`
    };
  }

  return { path, total_lines: totalLines, content: contentUtf8, sha: data.sha, size: data.size };
}

export async function codebaseWriteFile(params, adminEmail, githubToken, owner, repo, su, sk) {
  const { path, contentBase64, commitMessage } = params;
  const message = commitMessage || `mcp: update codebase file ${path}`;
  const uploadRes = await contentUpload(
    { path, contentBase64, isChunkedCommit: true },
    adminEmail,
    githubToken,
    owner,
    repo,
    su,
    sk
  );
  await logAction(adminEmail, 'mcp_codebase_write', { path, message }, su, sk);
  return { success: true, path, sha: uploadRes.sha, message };
}

export async function codebaseDeleteFile(params, adminEmail, githubToken, owner, repo, su, sk) {
  const { path } = params;
  const delRes = await contentDelete({ path }, adminEmail, githubToken, owner, repo, su, sk);
  await logAction(adminEmail, 'mcp_codebase_delete', { path }, su, sk);
  return { success: true, path };
}

export async function codebaseSearch(query, githubToken, owner, repo) {
  const searchRes = await fetch(`https://api.github.com/search/code?q=${encodeURIComponent(query)}+repo:${owner}/${repo}`, {
    headers: { 'Authorization': `Bearer ${githubToken}`, 'Accept': 'application/vnd.github+json', 'User-Agent': 'MR-CAPSULES-MCP' }
  });
  if (!searchRes.ok) throw new Error(`Code search failed: ${searchRes.statusText}`);
  const data = await searchRes.json();
  const items = (data.items || []).slice(0, 30).map(item => ({
    name: item.name,
    path: item.path,
    sha: item.sha,
    url: item.html_url
  }));
  return { total_count: data.total_count, query, matches: items };
}

export async function codebaseGitHistory(limit, githubToken, owner, repo) {
  const res = await fetch(`https://api.github.com/repos/${owner}/${repo}/commits?per_page=${limit}`, {
    headers: { 'Authorization': `Bearer ${githubToken}`, 'Accept': 'application/vnd.github+json', 'User-Agent': 'MR-CAPSULES-MCP' }
  });
  if (!res.ok) throw new Error('Failed to fetch commit history');
  const commitsData = await res.json();
  const commits = (commitsData || []).map(c => ({
    sha: c.sha ? c.sha.substring(0, 7) : '',
    full_sha: c.sha,
    message: c.commit ? c.commit.message : '',
    author: c.commit && c.commit.author ? c.commit.author.name : '',
    date: c.commit && c.commit.author ? c.commit.author.date : ''
  }));
  return { limit, commits };
}

// Tool definitions, in the order they appear in tools/list (see tools/index.js).
export function definitions() {
  return [
    { name: 'codebase_read_file', description: 'Read content of a codebase file in the repository (SuperAdmin only). Supports line range pagination to prevent token exhaustion on large files.', inputSchema: { type: 'object', properties: { path: { type: 'string', description: 'Relative path, e.g. api/admin.js or build.js' }, start_line: { type: 'number', description: '1-indexed start line' }, end_line: { type: 'number', description: '1-indexed end line' }, force: { type: 'boolean', description: 'Set true to force reading entire file even if > 40KB' } }, required: ['path'] } },
    { name: 'codebase_write_file', description: 'Create or update any codebase file in the repository (SuperAdmin only)', inputSchema: { type: 'object', properties: { path: { type: 'string' }, contentBase64: { type: 'string' }, commitMessage: { type: 'string' } }, required: ['path', 'contentBase64'] } },
    { name: 'codebase_delete_file', description: 'Delete any codebase file from the repository (SuperAdmin only)', inputSchema: { type: 'object', properties: { path: { type: 'string' }, commitMessage: { type: 'string' } }, required: ['path'] } },
    { name: 'codebase_search', description: 'Search text or code across the codebase repository (SuperAdmin only)', inputSchema: { type: 'object', properties: { query: { type: 'string' } }, required: ['query'] } },
    { name: 'codebase_git_history', description: 'Get recent git commit history for the codebase repository (SuperAdmin only)', inputSchema: { type: 'object', properties: { limit: { type: 'number' } } } },
  ];
}

// Handles this module's tool calls. Returns NOT_HANDLED when m is not one of them.
export async function route(m, params, ctx) {
  const { auth, roles, su, sk, gt, go, gcr } = ctx;
  if (m === 'codebase_read_file') {
    if (!roles.isSuperAdmin) throw err403('SuperAdmin only to access codebase files');
    if (!params.path) throw err400('Missing params.path');
    validateCodebasePath(params.path);
    return codebaseReadFile(params, auth.email, gt, go, gcr, su, sk);
  }
  if (m === 'codebase_write_file') {
    if (!roles.isSuperAdmin) throw err403('SuperAdmin only to modify codebase files');
    if (!params.path || !params.contentBase64) throw err400('Missing params.path or params.contentBase64');
    validateCodebasePath(params.path);
    return codebaseWriteFile(params, auth.email, gt, go, gcr, su, sk);
  }
  if (m === 'codebase_delete_file') {
    if (!roles.isSuperAdmin) throw err403('SuperAdmin only to delete codebase files');
    if (!params.path) throw err400('Missing params.path');
    validateCodebasePath(params.path);
    return codebaseDeleteFile(params, auth.email, gt, go, gcr, su, sk);
  }
  if (m === 'codebase_search') {
    if (!roles.isSuperAdmin) throw err403('SuperAdmin only');
    if (!params.query) throw err400('Missing params.query');
    return codebaseSearch(params.query, gt, go, gcr);
  }
  return NOT_HANDLED;
}
