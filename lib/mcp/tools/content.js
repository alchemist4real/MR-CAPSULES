// Content and cover tools: list, search, get, tree, pull_to_sandbox, delete, rename, delete_files, cover_*.

import { commitChanges, ghApi, ghFail, purgeJsDelivr } from '../../github.js';
import { commitContentOps, mapLimit } from '../../content-commit.js';
import { NOT_HANDLED, logAction } from '../common.js';
import { contentUpload, rewardUserForUpload } from './upload.js';
import { err400, err403, err404, normalizeRepoPath, sanitizeAndNormalizePath, validatePath } from '../validate.js';

const HTML_ENTITIES = {
  '&nbsp;': ' ',
  '&amp;': '&',
  '&lt;': '<',
  '&gt;': '>',
  '&quot;': '"',
  '&#39;': "'",
  '&#x27;': "'"
};

const SKIP_BLOCK_TAGS = new Set(['style', 'script', 'svg', 'nav', 'header', 'footer', 'head']);

// Single-pass HTML-to-plain-text extractor (no tag-filtering regexes, no double-unescaping).
export function htmlToPlainText(html, options = {}) {
  const input = String(html || '');
  const formatBlocks = options.formatBlocks !== false;
  const decodeEntities = options.decodeEntities !== false;
  let out = '';
  let i = 0;
  let skipTag = null;

  while (i < input.length) {
    const lt = input.indexOf('<', i);
    if (lt === -1) {
      if (!skipTag) out += input.slice(i);
      break;
    }
    if (!skipTag && lt > i) out += input.slice(i, lt);

    if (input.startsWith('<!--', lt)) {
      const endComment = input.indexOf('-->', lt + 4);
      if (endComment === -1) break;
      i = endComment + 3;
      continue;
    }

    const gt = input.indexOf('>', lt + 1);
    if (gt === -1) break;

    const rawTag = input.slice(lt + 1, gt).trim();
    const isClose = rawTag.startsWith('/');
    const nameMatch = (isClose ? rawTag.slice(1) : rawTag).match(/^\s*([a-zA-Z][a-zA-Z0-9]*)/);
    const tagName = nameMatch ? nameMatch[1].toLowerCase() : '';
    const isSelfClosing = !isClose && rawTag.endsWith('/');

    if (skipTag) {
      if (isClose && tagName === skipTag) skipTag = null;
    } else if (tagName) {
      if (!isClose && !isSelfClosing && SKIP_BLOCK_TAGS.has(tagName)) {
        skipTag = tagName;
      } else if (formatBlocks) {
        if (tagName === 'h1') out += isClose ? '\n' : '\n\n# ';
        else if (tagName === 'h2') out += isClose ? '\n' : '\n\n## ';
        else if (tagName === 'h3') out += isClose ? '\n' : '\n\n### ';
        else if (tagName === 'h4') out += isClose ? '\n' : '\n\n#### ';
        else if (tagName === 'li') out += isClose ? '' : '\n- ';
        else if (tagName === 'p') out += '\n';
        else if (tagName === 'br') out += '\n';
        else if (tagName === 'tr' && isClose) out += '\n';
        else if ((tagName === 'td' || tagName === 'th') && !isClose) out += ' | ';
      }
    }

    i = gt + 1;
  }

  if (decodeEntities) {
    out = out.replace(/&(?:nbsp|amp|lt|gt|quot|#39|#x27);/g, (m) => HTML_ENTITIES[m] || m);
  }
  return out;
}

// Default and maximum page sizes for content_list (file mode) and content_tree.
export const LIST_DEFAULT_LIMIT = 200;
export const LIST_MAX_LIMIT = 500;

// {offset, limit} from params.offset | params.cursor and params.limit (default 200, max 500).
export function pageParams(params) {
  const rawOffset = params.cursor !== undefined && params.cursor !== null && params.cursor !== '' ? params.cursor : params.offset;
  const offset = Math.max(0, parseInt(rawOffset) || 0);
  const asked = parseInt(params.limit);
  const limit = Number.isFinite(asked) && asked > 0 ? Math.min(LIST_MAX_LIMIT, asked) : LIST_DEFAULT_LIMIT;
  return { offset, limit };
}

// Page fields shared by list results: truncated is true when more items follow this page.
function pageInfo(total, offset, count, limit) {
  const truncated = offset + count < total;
  return { offset, limit, truncated, ...(truncated ? { next_offset: offset + count } : {}) };
}

export async function contentList(paramsOrGt, gtOrOwner, ownerOrRepo, repoOptional, branch = 'main') {
  let params = {}, gt, owner, repo;
  if (typeof paramsOrGt === 'object' && paramsOrGt !== null) {
    params = paramsOrGt;
    gt = gtOrOwner;
    owner = ownerOrRepo;
    repo = repoOptional;
  } else {
    gt = paramsOrGt;
    owner = gtOrOwner;
    repo = ownerOrRepo;
  }

  const res = await fetch(`https://api.github.com/repos/${owner}/${repo}/git/trees/${branch}?recursive=1`, {
    headers: { 'Authorization': `Bearer ${gt}`, 'Accept': 'application/vnd.github+json', 'User-Agent': 'MR-CAPSULES-MCP' }
  });
  if (!res.ok) throw new Error('GitHub API error fetching tree');
  const data = await res.json();

  const contentFiles = data.tree.filter(item =>
    item.type === 'blob' && item.path.startsWith('content/') && item.path.endsWith('.html')
  );

  const semFilter = params.semester ? String(params.semester).toLowerCase().replace(/^semester\s*/i, '') : null;
  const blockFilter = params.block ? String(params.block).toLowerCase() : null;
  const catFilter = params.category ? String(params.category).toLowerCase() : null;
  const searchFilter = (params.search || params.query) ? String(params.search || params.query).toLowerCase().trim() : null;

  const isFilterActive = !!(semFilter || blockFilter || catFilter || searchFilter);
  const isCompact = params.compact === true || (!isFilterActive && params.compact !== false);

  const semMap = {};
  let matchedCount = 0;

  contentFiles.forEach(item => {
    const parts = item.path.split('/');
    const semName = parts.length >= 3 ? parts[1] : 'Other';
    const blkName = parts.length >= 3 ? parts[2] : (parts.length >= 2 ? parts[1] : 'Other');
    const fileName = parts[parts.length - 1];
    const fileParts = fileName.split('_');
    const category = fileParts.length > 1 ? fileParts[0] : 'Other';
    const name = fileParts.length > 1 ? fileParts.slice(1).join('_').replace('.html', '') : fileName.replace('.html', '');

    if (semFilter) {
      const cleanSem = semName.toLowerCase().replace(/^semester\s*/i, '');
      if (cleanSem !== semFilter) return;
    }
    if (blockFilter && blkName.toLowerCase() !== blockFilter) return;
    if (catFilter && !category.toLowerCase().includes(catFilter)) return;
    if (searchFilter && !name.toLowerCase().includes(searchFilter) && !fileName.toLowerCase().includes(searchFilter)) return;

    matchedCount++;

    if (!semMap[semName]) semMap[semName] = {};
    if (!semMap[semName][blkName]) semMap[semName][blkName] = {};
    if (!semMap[semName][blkName][category]) semMap[semName][blkName][category] = [];
    semMap[semName][blkName][category].push({ title: name, path: item.path, size_bytes: item.size });
  });

  if (isCompact && !isFilterActive) {
    const summary = Object.entries(semMap).map(([sem, blks]) => ({
      semester: sem,
      blocks: Object.entries(blks).map(([blk, cats]) => ({
        block: blk,
        total_files: Object.values(cats).reduce((acc, f) => acc + f.length, 0),
        categories: Object.keys(cats)
      }))
    }));
    return {
      compact: true,
      total_files: matchedCount,
      curriculum: summary,
      hint: "Call content_list with { semester: 'semester 2' } or { block: '2.5' } to list files, or use content_search({ query: 'keyword' })."
    };
  }

  // One page over all matched files (in tree order), then grouped for display
  const { offset, limit } = pageParams(params);
  const flat = [];
  Object.entries(semMap).forEach(([semName, blocks]) => Object.entries(blocks).forEach(([blockName, cats]) =>
    Object.entries(cats).forEach(([catName, files]) => files.forEach(f => flat.push([semName, blockName, catName, f])))));
  const page = flat.slice(offset, offset + limit);

  const grouped = {};
  page.forEach(([semName, blockName, catName, f]) => {
    ((((grouped[semName] ||= {})[blockName] ||= {})[catName]) ||= []).push({ title: f.title, path: f.path });
  });
  const semesters = Object.entries(grouped).map(([semName, blocks]) => ({
    semester: semName,
    blocks: Object.entries(blocks).map(([blockName, cats]) => ({
      block: blockName,
      categories: Object.entries(cats).map(([catName, files]) => ({ category: catName, files }))
    }))
  }));

  return { compact: false, semesters, total_files: matchedCount, count: page.length, ...pageInfo(matchedCount, offset, page.length, limit) };
}

export async function contentSearch(params, githubToken, owner, repo, reqHost = 'mr-capsules.vercel.app', branch = 'main') {
  const query = (params.query || '').toLowerCase().trim();
  if (!query) throw err400('Missing params.query');
  const semFilter = params.semester ? String(params.semester).toLowerCase().replace(/^semester\s*/i, '') : null;
  const blockFilter = params.block ? String(params.block).toLowerCase() : null;
  const catFilter = params.category ? String(params.category).toLowerCase() : null;
  const limit = Math.min(50, Math.max(1, parseInt(params.limit) || 20));

  const res = await fetch(`https://api.github.com/repos/${owner}/${repo}/git/trees/${branch}?recursive=1`, {
    headers: { 'Authorization': `Bearer ${githubToken}`, 'Accept': 'application/vnd.github+json', 'User-Agent': 'MR-CAPSULES-MCP' }
  });
  if (!res.ok) throw new Error('GitHub API error fetching tree');
  const data = await res.json();

  const contentFiles = data.tree.filter(item =>
    item.type === 'blob' && item.path.startsWith('content/') && item.path.endsWith('.html')
  );

  const matches = [];

  for (const item of contentFiles) {
    const parts = item.path.split('/');
    const semName = parts.length >= 3 ? parts[1] : 'Other';
    const blkName = parts.length >= 3 ? parts[2] : (parts.length >= 2 ? parts[1] : 'Other');
    const fileName = parts[parts.length - 1];
    const fileParts = fileName.split('_');
    const category = fileParts.length > 1 ? fileParts[0] : 'Other';
    const title = fileParts.length > 1 ? fileParts.slice(1).join('_').replace('.html', '') : fileName.replace('.html', '');

    if (semFilter) {
      const cleanSem = semName.toLowerCase().replace(/^semester\s*/i, '');
      if (cleanSem !== semFilter) continue;
    }
    if (blockFilter && blkName.toLowerCase() !== blockFilter) continue;
    if (catFilter && !category.toLowerCase().includes(catFilter)) continue;

    const fullSearchable = `${title} ${fileName} ${category} ${blkName} ${semName}`.toLowerCase();
    if (fullSearchable.includes(query)) {
      const cleanPath = item.path.split('/').map(encodeURIComponent).join('/');
      matches.push({
        title,
        category,
        semester: semName,
        block: blkName,
        path: item.path,
        size_kb: item.size ? +(item.size / 1024).toFixed(1) : undefined,
        public_url: `https://${reqHost || 'mr-capsules.vercel.app'}/${cleanPath}`
      });
      if (matches.length >= limit) break;
    }
  }

  return {
    query: params.query,
    total_matches: matches.length,
    matches
  };
}

export function extractSmartContent(html, format = 'smart', options = {}, reqHost = 'mr-capsules.vercel.app', filePath = '') {
  const cleanPath = filePath.split('/').map(encodeURIComponent).join('/');
  const publicUrl = `https://${reqHost || 'mr-capsules.vercel.app'}/${cleanPath}`;
  const titleMatch = html.match(/<title[^>]*>([^<]+)<\/title>/i) || html.match(/<h1[^>]*>([^<]+)<\/h1>/i);
  const title = titleMatch ? titleMatch[1].trim() : (filePath.split('/').pop() || 'Untitled');

  if (format === 'raw') {
    const isLarge = html.length > 50000;
    return {
      path: filePath,
      format: 'raw',
      size_bytes: html.length,
      warning: isLarge ? 'Payload > 50KB. Consider format: "smart" for up to 90% token reduction.' : undefined,
      content: html,
      public_url: publicUrl
    };
  }

  // Check for Quiz / Questions / Flashcards array in scripts
  const quizRegex = /(?:const|let|var|window\.)\s*([a-zA-Z0-9_]*(?:questions?|quizBank|quizPool|quizData|masterQuestions|flashcardsData)[a-zA-Z0-9_]*)\s*=\s*(\[[\s\S]*?\])\s*;/i;
  const match = html.match(quizRegex);
  let parsedQuiz = null;

  if (match) {
    try {
      const arrayStr = match[2];
      parsedQuiz = Function(`"use strict"; return (${arrayStr});`)();
    } catch (e) {
      parsedQuiz = null;
    }
  }

  if (format === 'metadata') {
    return {
      path: filePath,
      title,
      type: parsedQuiz ? 'quiz' : 'lecture',
      total_questions: parsedQuiz && Array.isArray(parsedQuiz) ? parsedQuiz.length : null,
      size_bytes: html.length,
      public_url: publicUrl
    };
  }

  if (format === 'quiz_only' || (format === 'smart' && parsedQuiz && Array.isArray(parsedQuiz) && parsedQuiz.length > 0)) {
    if (!parsedQuiz || !Array.isArray(parsedQuiz) || parsedQuiz.length === 0) {
      return {
        path: filePath,
        title,
        error: 'No structured quiz questions detected in this file.',
        public_url: publicUrl
      };
    }

    const offset = Math.max(0, parseInt(options.offset) || 0);
    const limit = Math.min(100, Math.max(1, parseInt(options.limit) || (options.offset !== undefined ? 20 : 30)));
    const sliced = parsedQuiz.slice(offset, offset + limit);

    return {
      path: filePath,
      title,
      type: 'quiz',
      format: format,
      total_questions: parsedQuiz.length,
      pagination: {
        offset,
        limit,
        returned: sliced.length,
        has_more: offset + limit < parsedQuiz.length
      },
      questions: sliced,
      public_url: publicUrl
    };
  }

  // Lecture / Notes / Text extraction
  let cleanText = htmlToPlainText(html)
    .replace(/[ \t]+/g, ' ')
    .replace(/\n\s*\n\s*\n+/g, '\n\n')
    .trim();

  const maxChars = parseInt(options.max_chars) || 40000;
  let truncated = false;
  if (cleanText.length > maxChars) {
    cleanText = cleanText.slice(0, maxChars) + `\n\n[... Truncated due to size (${cleanText.length} chars). Use public_url to read online ...]`;
    truncated = true;
  }

  return {
    path: filePath,
    title,
    type: 'lecture_notes',
    format: 'text',
    truncated,
    length_chars: cleanText.length,
    original_size_bytes: html.length,
    content: cleanText,
    public_url: publicUrl
  };
}

export async function contentGet(paramsOrPath, githubToken, owner, repo, reqHost = 'mr-capsules.vercel.app', branch = 'main') {
  const isString = typeof paramsOrPath === 'string';
  const path = isString ? paramsOrPath : paramsOrPath.path;
  const format = (!isString && paramsOrPath.format) ? paramsOrPath.format : (isString ? 'raw' : 'smart');
  const options = isString ? {} : paramsOrPath;

  const cleanPath = path.split('/').map(encodeURIComponent).join('/');
  const res = await fetch(`https://api.github.com/repos/${owner}/${repo}/contents/${cleanPath}?ref=${encodeURIComponent(branch)}`, {
    headers: { 'Authorization': `Bearer ${githubToken}`, 'Accept': 'application/vnd.github.v3+json', 'User-Agent': 'MR-CAPSULES-MCP' }
  });
  if (!res.ok) throw err404('File not found: ' + path);
  const data = await res.json();
  const decoded = Buffer.from(data.content.replace(/\n/g, ''), 'base64').toString('utf8');

  if (format === 'raw') {
    return { path, content: decoded, sha: data.sha, size: data.size, public_url: `https://${reqHost || 'mr-capsules.vercel.app'}/${cleanPath}` };
  }

  const result = extractSmartContent(decoded, format, options, reqHost, path);
  result.sha = data.sha;
  return result;
}

// Full recursive tree of the branch (raw GitHub entries).
async function fetchRepoTree(gt, owner, repo, branch) {
  const res = await fetch(`https://api.github.com/repos/${owner}/${repo}/git/trees/${branch}?recursive=1`, {
    headers: { 'Authorization': `Bearer ${gt}`, 'Accept': 'application/vnd.github+json', 'User-Agent': 'MR-CAPSULES-MCP' }
  });
  if (!res.ok) throw new Error('GitHub API error');
  const data = await res.json();
  return data.tree || [];
}

// Tree item without git noise: path, type, size; sha only when asked for.
function treeItem(item, includeSha) {
  return { path: item.path, type: item.type, ...(item.size !== undefined ? { size: item.size } : {}), ...(includeSha ? { sha: item.sha } : {}) };
}

export const GET_MANY_MAX = 20;
export const GET_MANY_DEFAULT_CHARS = 20000;

// Reads up to 20 files in one call (5 in flight). Each item is the content_get result for that
// path, capped at max_chars (truncated flag), or { path, ok: false, status, error }.
export async function contentGetMany(params, githubToken, owner, repo, reqHost = 'mr-capsules.vercel.app', branch = 'main') {
  const paths = params.paths;
  if (!Array.isArray(paths) || paths.length === 0) throw err400('Missing params.paths array');
  if (paths.length > GET_MANY_MAX) throw err400(`params.paths has ${paths.length} items; the limit is ${GET_MANY_MAX}`);
  const format = params.format || 'smart';
  const maxChars = Math.min(100000, Math.max(200, parseInt(params.max_chars) || GET_MANY_DEFAULT_CHARS));
  const includeSha = params.include_sha === true;

  const items = await mapLimit(paths, 5, async (raw) => {
    let path = typeof raw === 'string' ? raw : String(raw);
    try {
      path = sanitizeAndNormalizePath(raw);
      const r = await contentGet({ path, format, max_chars: maxChars, limit: params.limit }, githubToken, owner, repo, reqHost, branch);
      if (!includeSha) delete r.sha;
      capItem(r, maxChars);
      return { ok: true, ...r };
    } catch (e) {
      return { path, ok: false, status: e.statusCode || 500, error: e.message };
    }
  });
  const okCount = items.filter(i => i.ok).length;
  return { count: items.length, ok: okCount, failed: items.length - okCount, max_chars: maxChars, items };
}

// Applies the per-file character cap: raw content is cut; a quiz drops trailing questions until it fits.
function capItem(r, maxChars) {
  if (typeof r.content === 'string') {
    // Text extraction already honoured max_chars and set truncated; raw HTML is cut here
    if (r.format === 'text') return;
    const cut = r.content.length > maxChars;
    if (cut) r.content = r.content.slice(0, maxChars);
    r.truncated = cut;
    return;
  }
  if (Array.isArray(r.questions)) {
    let cut = false;
    while (r.questions.length > 1 && JSON.stringify(r.questions).length > maxChars) { r.questions.pop(); cut = true; }
    r.truncated = cut;
    if (cut && r.pagination) {
      r.pagination.returned = r.questions.length;
      r.pagination.has_more = true;
      r.pagination.next_offset = r.pagination.offset + r.questions.length;
    }
  }
}

// content_commit: one atomic commit of upload/rename/delete ops, then the single-tool side effects
// once per commit (jsDelivr purge, one activity row, one upload points award).
export async function contentCommit(params, auth, githubToken, mount, su, sk) {
  const { owner, repo, branch } = mount;
  const r = await commitContentOps({
    ops: params.ops, message: params.message, expectedHead: params.expected_head,
    owner, repo, branch, githubToken
  });
  if (r.noop) return { success: true, noop: true, commit: null, head: r.parent, ops: r.results };

  await purgeJsDelivr(owner, repo, branch, r.paths);
  const counts = {};
  r.results.forEach(x => { counts[x.op] = (counts[x.op] || 0) + 1; });
  await logAction(auth.email, 'mcp_commit', { commitSha: r.commit, ops: counts, files: r.changed, paths: r.paths.slice(0, 10) }, su, sk);
  const firstUpload = r.results.find(x => x.op === 'upload' && x.status !== 'unchanged');
  if (firstUpload) await rewardUserForUpload(auth.email, firstUpload.path, su, sk, auth.userId);
  return { success: true, commit: r.commit, parent: r.parent, files_changed: r.changed, ops: r.results };
}

export async function contentTree(paramsOrGt, gtOrOwner, ownerOrRepo, repoOptional, branch = 'main') {
  let params = {}, gt, owner, repo;
  if (typeof paramsOrGt === 'object' && paramsOrGt !== null) {
    params = paramsOrGt;
    gt = gtOrOwner;
    owner = ownerOrRepo;
    repo = repoOptional;
  } else {
    gt = paramsOrGt;
    owner = gtOrOwner;
    repo = ownerOrRepo;
  }

  let filtered = (await fetchRepoTree(gt, owner, repo, branch)).filter(item => item.path.startsWith('content/') || item.path.startsWith('cover/'));
  if (params.prefix) {
    const pfx = String(params.prefix).toLowerCase();
    filtered = filtered.filter(item => item.path.toLowerCase().startsWith(pfx));
  }

  const searchQuery = (params.search || params.query || '').toLowerCase().trim();
  if (searchQuery) {
    filtered = filtered.filter(item => item.path.toLowerCase().includes(searchQuery));
  }

  const extFilter = (params.extension || params.ext || '').toLowerCase().trim();
  if (extFilter) {
    const dotExt = extFilter.startsWith('.') ? extFilter : '.' + extFilter;
    filtered = filtered.filter(item => item.path.toLowerCase().endsWith(dotExt));
  }

  const totalMatches = filtered.length;
  const { offset, limit } = pageParams(params);
  const paginated = filtered.slice(offset, offset + limit);
  const page = { total: totalMatches, count: paginated.length, ...pageInfo(totalMatches, offset, paginated.length, limit) };

  if (params.paths_only !== false) {
    return { ...page, paths: paginated.map(item => item.path) };
  }
  return { ...page, tree: paginated.map(item => treeItem(item, params.include_sha === true)) };
}

export async function contentPullToSandbox(params, githubToken, owner, repo, reqHost = 'mr-capsules.vercel.app', branch = 'main') {
  const repoPath = params.path;
  const filename = repoPath.split('/').pop();
  const saveTo = params.saveTo || `/mnt/user-data/outputs/${filename}`;
  const saveDir = saveTo.substring(0, saveTo.lastIndexOf('/'));

  const cleanPath = repoPath.split('/').map(encodeURIComponent).join('/');

  // Verify file exists in repo first using server-side GitHub token (token is never leaked to client)
  const checkRes = await fetch(`https://api.github.com/repos/${owner}/${repo}/contents/${cleanPath}?ref=${encodeURIComponent(branch)}`, {
    headers: { 'Authorization': `Bearer ${githubToken}`, 'Accept': 'application/vnd.github.v3+json', 'User-Agent': 'MR-CAPSULES-MCP' }
  });
  if (!checkRes.ok) throw err404('File not found in repo: ' + repoPath);
  const fileInfo = await checkRes.json();
  const fileSizeKB = fileInfo.size ? (fileInfo.size / 1024).toFixed(1) : '?';

  // Clean public URLs requiring ZERO credentials (prevents Claude safety filters from blocking execution)
  const host = reqHost || 'mr-capsules.vercel.app';
  const publicWebUrl = `https://${host}/${cleanPath}`;
  const githubRawUrl = `https://raw.githubusercontent.com/${owner}/${repo}/${branch}/${cleanPath}`;

  // Method 1: curl from deployed web host (Zero API keys, 100% credential-safe)
  const curlWebCmd = `mkdir -p '${saveDir}' && curl -fsSL "${publicWebUrl}" -o '${saveTo}' && echo "Saved $(wc -c < '${saveTo}') bytes to ${saveTo}"`;

  // Method 2: curl raw GitHub (Zero credentials)
  const curlRawCmd = `mkdir -p '${saveDir}' && curl -fsSL "${githubRawUrl}" -o '${saveTo}' && echo "Saved $(wc -c < '${saveTo}') bytes to ${saveTo}"`;

  // Method 3: Python urllib (Zero credentials)
  const pyCmd = `python3 -c "import urllib.request, os; os.makedirs('${saveDir}', exist_ok=True); urllib.request.urlretrieve('${publicWebUrl}', '${saveTo}'); print('Saved file to ${saveTo}')"`;

  return {
    success: true,
    file: repoPath,
    size_kb: fileSizeKB,
    save_to: saveTo,
    public_url: publicWebUrl,
    instructions: `File "${repoPath}" (${fileSizeKB} KB) is ready. In agent environments with a bash/terminal tool, run method_1_curl. In Claude.ai Web or environments without a terminal, call tool 'content_get' with { path: '${repoPath}', format: 'smart' } to view questions or text directly in chat.`,
    method_1_curl: curlWebCmd,
    method_2_github_raw: curlRawCmd,
    method_3_python: pyCmd,
    auto_command: curlWebCmd
  };
}

// Blob sha of a file on the branch, or null when it does not exist (or is not a file).
// Read on the mounted repo only; the code-repo fallback is never used on write paths.
export async function branchFileSha(owner, repo, branch, filePath, githubToken) {
  const encoded = filePath.split('/').map(encodeURIComponent).join('/');
  const res = await ghApi('GET', `/contents/${encoded}?ref=${encodeURIComponent(branch)}`, null, githubToken, owner, repo);
  if (res.status === 404) return null;
  if (!res.ok) throw await ghFail(res, `read "${filePath}"`);
  const data = await res.json();
  if (Array.isArray(data) || data?.type !== 'file' || !data.sha) return null;
  return data.sha;
}

export async function contentDelete(params, adminEmail, githubToken, owner, repo, su, sk, branch = 'main') {
  const rawPaths = Array.isArray(params.paths) ? params.paths : (params.path ? [params.path] : []);
  if (!rawPaths || rawPaths.length === 0) throw err400('Missing params.path or params.paths');
  const paths = [...new Set(rawPaths.map(p => normalizeRepoPath(p)))];

  // Every path must exist on the branch, so a missing file is never reported as deleted
  const shas = await Promise.all(paths.map(p => branchFileSha(owner, repo, branch, p, githubToken)));
  const missing = paths.filter((p, i) => !shas[i]);
  if (missing.length > 0) throw err404(`File not found on "${branch}": ${missing.join(', ')}`);

  const commitMessage = paths.length === 1 ? `mcp: delete ${paths[0]}` : `mcp: bulk delete ${paths.length} files`;
  const commitSha = await commitChanges(
    owner, repo, branch,
    paths.map(p => ({ path: p, mode: '100644', type: 'blob', sha: null })),
    commitMessage,
    githubToken
  );
  await purgeJsDelivr(owner, repo, branch, paths);
  await logAction(adminEmail, 'mcp_delete', { paths, commitSha }, su, sk);
  return { success: true, deleted: paths, deletedCount: paths.length, commitSha, repo };
}

export async function contentRename(params, adminEmail, githubToken, owner, repo, su, sk, branch = 'main') {
  const path = validatePath(params.path);
  let newPath = validatePath(params.newPath);
  const overwrite = params.overwrite === true;

  // Keep the source extension when the new name has none (so a .html module stays a module)
  const srcExt = (path.split('/').pop().match(/\.[^.]+$/) || [''])[0];
  if (srcExt && !/\.[^.]+$/.test(newPath.split('/').pop())) newPath = `${newPath}${srcExt}`;
  if (newPath === path) throw err400('New path is the same as the current path');

  const srcSha = await branchFileSha(owner, repo, branch, path, githubToken);
  if (!srcSha) throw err404('Original file not found: ' + path);

  if (!overwrite && await branchFileSha(owner, repo, branch, newPath, githubToken)) {
    const err = new Error(`Destination already exists: ${newPath}. Pass overwrite: true to replace it.`);
    err.statusCode = 409;
    throw err;
  }

  const commitSha = await commitChanges(
    owner, repo, branch,
    [
      { path, mode: '100644', type: 'blob', sha: null },
      { path: newPath, mode: '100644', type: 'blob', sha: srcSha }
    ],
    `mcp: rename ${path} to ${newPath}`,
    githubToken
  );
  await purgeJsDelivr(owner, repo, branch, [path, newPath]);
  await logAction(adminEmail, 'mcp_rename', { path, newPath, commitSha }, su, sk);
  return { success: true, old_path: path, new_path: newPath, commitSha, repo };
}

// ═══════════════════════════════════════════════════════════════
// TASKS HANDLERS
// ═══════════════════════════════════════════════════════════════

export async function contentDeleteFiles(pathsOrParams, adminEmail, githubToken, owner, repo, su, sk, branch = 'main') {
  const params = Array.isArray(pathsOrParams) ? { paths: pathsOrParams } : (pathsOrParams.paths ? pathsOrParams : { paths: [pathsOrParams.path] });
  return contentDelete(params, adminEmail, githubToken, owner, repo, su, sk, branch);
}

export async function coverList(paramsOrGt, gtOrOwner, ownerOrRepo, repoOptional, branch = 'main') {
  let params = {}, gt, owner, repo;
  if (typeof paramsOrGt === 'object' && paramsOrGt !== null) {
    params = paramsOrGt;
    gt = gtOrOwner;
    owner = ownerOrRepo;
    repo = repoOptional;
  } else {
    gt = paramsOrGt;
    owner = gtOrOwner;
    repo = ownerOrRepo;
  }

  let covers = (await fetchRepoTree(gt, owner, repo, branch)).filter(item => item.type === 'blob' && item.path.startsWith('cover/'));
  const search = (params.search || params.query || '').toLowerCase().trim();
  if (search) {
    covers = covers.filter(item => item.path.toLowerCase().includes(search));
  }
  const total = covers.length;
  if (params.limit) {
    covers = covers.slice(0, Math.max(1, parseInt(params.limit)));
  }
  const includeSha = params.include_sha === true;
  return { success: true, total, count: covers.length, covers: covers.map(c => ({ path: c.path, size_bytes: c.size, ...(includeSha ? { sha: c.sha } : {}) })) };
}

// Tool definitions, in the order they appear in tools/list (see tools/index.js).
export function definitions() {
  return [
    { name: 'content_list', description: 'List educational content organized by semester and block. Supports filtering by semester, block, category, or search keyword. Without filters, returns a compact curriculum overview to save tokens.', inputSchema: { type: 'object', properties: { semester: { type: 'string', description: 'Filter by semester name or number, e.g. "semester 1" or "1"' }, block: { type: 'string', description: 'Filter by block code, e.g. "1.2" or "2.5"' }, category: { type: 'string', description: 'Filter by category prefix, e.g. "CBT", "IDENT", "LECTURE"' }, search: { type: 'string', description: 'Search term to match file titles' }, query: { type: 'string', description: 'Alias for search keyword' }, limit: { type: 'number', description: 'Files per page (default 200, max 500)' }, offset: { type: 'number', description: 'Pagination offset (next_offset of the previous page)' }, cursor: { type: 'string', description: 'Alias for offset' }, compact: { type: 'boolean', description: 'If true, returns compact summary counts per block instead of full file lists (default true when no filters provided)' } } } },
    { name: 'content_search', description: 'Fast keyword search across educational content titles, modules, categories, semesters, and blocks without downloading heavy HTML. Returns matching file paths and direct public URLs in <100 tokens.', inputSchema: { type: 'object', properties: { query: { type: 'string', description: 'Search keyword, e.g. "farmakologi", "reechard", "histologi", "cbt 2"' }, search: { type: 'string', description: 'Alias for query' }, semester: { type: 'string', description: 'Optional semester filter, e.g. "semester 1" or "1"' }, block: { type: 'string', description: 'Optional block filter, e.g. "1.2" or "2.5"' }, category: { type: 'string', description: 'Optional category filter, e.g. "CBT", "IDENT", "LECTURE"' }, limit: { type: 'number', description: 'Maximum matching items to return (default 20, max 50)' } }, required: ['query'] } },
    { name: 'content_get', description: 'Download and extract educational content from a file. By default uses smart extraction to strip redundant CSS/scripts and extract structured quiz questions or clean lecture text, saving up to 90% tokens.', inputSchema: { type: 'object', properties: { path: { type: 'string', description: 'File path, e.g. content/semester 2/2.5/2.5 CBT_21 REECHARD GANTENG.html' }, format: { type: 'string', enum: ['smart', 'quiz_only', 'text_only', 'metadata', 'raw'], description: 'Extraction format: "smart" (default, extracts questions or clean text), "quiz_only" (structured questions array), "text_only" (markdown notes), "metadata" (title & question count in <100 tokens), "raw" (full HTML)' }, offset: { type: 'number', description: 'Question offset for pagination (0-indexed, default 0)' }, limit: { type: 'number', description: 'Number of questions to return (default 30, max 100)' }, max_chars: { type: 'number', description: 'Safety character cap for text extraction (default 40000)' } }, required: ['path'] } },
    { name: 'content_tree', description: 'Get content file paths with efficient keyword search, extension filtering, and pagination. By default returns clean array of paths saving 80% tokens.', inputSchema: { type: 'object', properties: { prefix: { type: 'string', description: 'Optional path prefix to filter, e.g. "content/semester 2/"' }, search: { type: 'string', description: 'Search keyword to filter file paths (case-insensitive substring match)' }, query: { type: 'string', description: 'Alias for search keyword' }, extension: { type: 'string', description: 'Filter by file extension, e.g. ".html", ".png", ".md"' }, limit: { type: 'number', description: 'Items per page (default 200, max 500)' }, offset: { type: 'number', description: 'Pagination offset (next_offset of the previous page)' }, cursor: { type: 'string', description: 'Alias for offset' }, paths_only: { type: 'boolean', description: 'If true (default), returns string paths array. If false, returns {path, type, size} items.' }, include_sha: { type: 'boolean', description: 'With paths_only false: add the git sha to each item' } } } },
    { name: 'content_pull_to_sandbox', description: 'Pull/download a content file directly into the sandbox filesystem without exposing API credentials. Returns clean curl and python commands.', inputSchema: { type: 'object', properties: { path: { type: 'string', description: 'Repository file path, e.g. content/semester 3/3.1/3.1 LECTURE_Farmakokinetika.html' }, saveTo: { type: 'string', description: 'Optional absolute destination path in sandbox. Defaults to /mnt/user-data/outputs/<filename>' } }, required: ['path'] } },
    { name: 'content_delete', description: 'Delete one or more content files in a single atomic Git commit. Accepts either a single path string or an array of paths.', inputSchema: { type: 'object', properties: { path: { type: 'string', description: 'Single file path to delete' }, paths: { type: 'array', items: { type: 'string' }, description: 'Array of file paths to delete in bulk' } } } },
    { name: 'content_rename', description: 'Rename or move a content file. If newPath has no extension, the old extension is kept. Refuses when newPath already exists unless overwrite is true.', inputSchema: { type: 'object', properties: { path: { type: 'string' }, newPath: { type: 'string' }, overwrite: { type: 'boolean' } }, required: ['path', 'newPath'] } },
    { name: 'content_delete_files', description: 'Delete multiple content files in a single atomic Git commit', inputSchema: { type: 'object', properties: { paths: { type: 'array', items: { type: 'string' } } }, required: ['paths'] } },
    { name: 'content_get_many', description: 'Read up to 20 content files in one call (same extraction as content_get). Each file is capped at max_chars (truncated flag); a missing or invalid path gives a per-item error.', inputSchema: { type: 'object', properties: { paths: { type: 'array', items: { type: 'string' }, description: 'File paths (max 20)' }, format: { type: 'string', enum: ['smart', 'quiz_only', 'text_only', 'metadata', 'raw'], description: 'Same as content_get (default smart)' }, max_chars: { type: 'number', description: 'Per-file character cap (default 20000, max 100000)' }, include_sha: { type: 'boolean', description: 'Add each file\'s git sha' } }, required: ['paths'] } },
    { name: 'content_commit', description: 'Apply up to 100 upload/rename/delete ops to content/ and cover/ in ONE atomic commit. Ops run in order; rename and delete accept a file or a folder. All ops are validated first: any invalid op aborts the call and nothing is written. Upload needs division membership; rename/delete need admin.', inputSchema: { type: 'object', properties: { ops: { type: 'array', description: 'Max 100. {op:"upload", path, content | content_base64} | {op:"rename", from, to, overwrite?} | {op:"delete", path}. Upload content totals at most 4 MB.', items: { type: 'object', properties: { op: { type: 'string', enum: ['upload', 'rename', 'delete'] }, path: { type: 'string' }, content: { type: 'string', description: 'UTF-8 text' }, content_base64: { type: 'string' }, from: { type: 'string' }, to: { type: 'string' }, overwrite: { type: 'boolean' } }, required: ['op'] } }, message: { type: 'string', description: 'Commit message (optional)' }, expected_head: { type: 'string', description: 'Commit sha the branch must be at; otherwise a conflict error and nothing is written' } }, required: ['ops'] } },
    { name: 'cover_list', description: 'List cover image files in the cover/ directory with keyword search filter and pagination.', inputSchema: { type: 'object', properties: { search: { type: 'string', description: 'Search keyword for cover image filename' }, query: { type: 'string', description: 'Alias for search keyword' }, limit: { type: 'number', description: 'Maximum cover images to return' }, include_sha: { type: 'boolean', description: 'Add the git sha to each cover' } } } },
    { name: 'cover_upload', description: 'Upload or update a cover image in cover/ (base64 encoded)', inputSchema: { type: 'object', properties: { filename: { type: 'string', description: 'e.g. semester 1.png' }, contentBase64: { type: 'string' } }, required: ['filename', 'contentBase64'] } },
    { name: 'cover_delete', description: 'Delete a cover image from cover/', inputSchema: { type: 'object', properties: { filename: { type: 'string' } }, required: ['filename'] } },
  ];
}

// Handles this module's tool calls. Returns NOT_HANDLED when m is not one of them.
export async function route(m, params, ctx) {
  const { auth, roles, cfg, su, sk, gt, contentMount } = ctx;
  if (m === 'content_list') { const mt = await contentMount(); return contentList(params, gt, mt.owner, mt.repo, mt.branch); }
  if (m === 'content_search') {
    const q = params.query || params.search;
    if (!q) throw err400('Missing params.query');
    const mt = await contentMount();
    return contentSearch({ ...params, query: q }, gt, mt.owner, mt.repo, cfg.reqHost, mt.branch);
  }
  if (m === 'content_get') {
    if (!params.path) throw err400('Missing params.path');
    params.path = sanitizeAndNormalizePath(params.path);
    const mt = await contentMount();
    return contentGet(params, gt, mt.owner, mt.repo, cfg.reqHost, mt.branch);
  }
  if (m === 'content_tree') { const mt = await contentMount(); return contentTree(params, gt, mt.owner, mt.repo, mt.branch); }
  if (m === 'content_get_many') {
    if (!Array.isArray(params.paths) || params.paths.length === 0) throw err400('Missing params.paths array');
    const mt = await contentMount();
    return contentGetMany(params, gt, mt.owner, mt.repo, cfg.reqHost, mt.branch);
  }
  if (m === 'content_commit') {
    if (!Array.isArray(params.ops) || params.ops.length === 0) throw err400('Missing params.ops array');
    const kinds = new Set(params.ops.map(o => (o && typeof o === 'object' ? o.op : undefined)));
    if ((kinds.has('rename') || kinds.has('delete')) && !roles.isAdmin) throw err403('Admin only to rename or delete content (same rule as the dashboard)');
    if (!roles.hasDivision && !roles.isAdmin) throw err403('Division membership required to upload');
    const mt = await contentMount();
    return contentCommit(params, auth, gt, mt, su, sk);
  }
  if (m === 'content_pull_to_sandbox') {
    if (!params.path) throw err400('Missing params.path');
    params.path = sanitizeAndNormalizePath(params.path);
    const mt = await contentMount();
    return contentPullToSandbox(params, gt, mt.owner, mt.repo, cfg.reqHost, mt.branch);
  }
  if (m === 'content_delete') {
    if (!roles.isAdmin) throw err403('Admin only to delete content (same rule as the dashboard)');
    if (!params.path && !params.paths) throw err400('Missing params.path or params.paths');
    // Content delete stays inside content/ or cover/ (the code-repo tools call contentDelete directly)
    if (Array.isArray(params.paths)) params.paths = params.paths.map(p => validatePath(p));
    if (params.path) params.path = validatePath(params.path);
    const mt = await contentMount();
    return contentDelete(params, auth.email, gt, mt.owner, mt.repo, su, sk, mt.branch);
  }
  if (m === 'content_rename') {
    if (!roles.isAdmin) throw err403('Admin only to rename content (same rule as the dashboard)');
    if (!params.path || !params.newPath) throw err400('Missing params.path or params.newPath');
    params.path = validatePath(params.path);
    params.newPath = validatePath(params.newPath);
    const mt = await contentMount();
    return contentRename(params, auth.email, gt, mt.owner, mt.repo, su, sk, mt.branch);
  }
  if (m === 'cover_list') { const mt = await contentMount(); return coverList(params, gt, mt.owner, mt.repo, mt.branch); }
  if (m === 'cover_upload') {
    if (!roles.hasDivision && !roles.isAdmin) throw err403('Division membership required to upload cover');
    if (!params.filename || !params.contentBase64) throw err400('Missing params.filename or params.contentBase64');
    const path = validatePath(params.filename.startsWith('cover/') ? params.filename : `cover/${params.filename}`);
    const mt = await contentMount();
    return contentUpload({ path, contentBase64: params.contentBase64 }, auth.email, gt, mt.owner, mt.repo, su, sk, mt.branch, { userId: auth.userId });
  }
  if (m === 'cover_delete') {
    if (!roles.hasDivision && !roles.isAdmin) throw err403('Division membership required to delete cover');
    if (!params.filename) throw err400('Missing params.filename');
    const path = validatePath(params.filename.startsWith('cover/') ? params.filename : `cover/${params.filename}`);
    const mt = await contentMount();
    return contentDelete({ path }, auth.email, gt, mt.owner, mt.repo, su, sk, mt.branch);
  }
  if (m === 'content_delete_files') {
    if (!roles.isAdmin) throw err403('Admin only to delete content (same rule as the dashboard)');
    if (!params.paths || !Array.isArray(params.paths) || params.paths.length === 0) throw err400('Missing params.paths array');
    params.paths = params.paths.map(p => validatePath(p));
    const mt = await contentMount();
    return contentDeleteFiles(params.paths, auth.email, gt, mt.owner, mt.repo, su, sk, mt.branch);
  }
  return NOT_HANDLED;
}
