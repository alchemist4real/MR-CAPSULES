// Upload tools: content_upload, content_upload_from_agent_path, chunked upload_* sessions.

import zlib from 'zlib';
import { createHmac, createHash, timingSafeEqual } from 'crypto';
import { commitChanges, createGitBlob, purgeJsDelivr } from '../../github.js';
import { NOT_HANDLED, logAction } from '../common.js';
import { recordContribution } from './contributions.js';
import { customToolSecret } from './custom.js';
import { assertSafeFetchUrl, err400, err403, normalizeRepoPath, validatePath } from '../validate.js';

// ═══════════════════════════════════════════════════════════════
// CHUNKED UPLOAD SESSION SYSTEM (In-Memory + Supabase Fallback)
// ═══════════════════════════════════════════════════════════════
export const uploadSessions = new Map();

export const UPLOAD_SESSION_TTL_MS = 24 * 60 * 60 * 1000;

export function cleanExpiredUploadSessions() {
  const now = Date.now();
  for (const [uploadId, session] of uploadSessions.entries()) {
    const createdTime = new Date(session.createdAt).getTime();
    if (isNaN(createdTime) || (now - createdTime) > UPLOAD_SESSION_TTL_MS) {
      uploadSessions.delete(uploadId);
    }
  }
}

// Upload session rows live in activity_logs, which browsers can also write to.
// Every row is HMAC-signed by the server and bound to the uploader; unsigned rows are ignored.
export function uploadRowSig(sk, fields) {
  return createHmac('sha256', customToolSecret(sk)).update(JSON.stringify(fields)).digest('hex');
}

export function uploadRowSigOk(sk, fields, sig) {
  if (typeof sig !== 'string') return false;
  const a = Buffer.from(uploadRowSig(sk, fields));
  const b = Buffer.from(sig);
  return a.length === b.length && timingSafeEqual(a, b);
}

export function sha256Hex(str) {
  return createHash('sha256').update(String(str)).digest('hex');
}

export function assertUploadId(uploadId) {
  if (typeof uploadId !== 'string' || !/^up_\d+_[a-z0-9]+$/.test(uploadId)) throw err400('Invalid uploadId');
}

export function assertUploadOwner(session, adminEmail) {
  if (!session.adminEmail || session.adminEmail !== adminEmail) {
    throw err403('This upload session belongs to another user');
  }
}

export async function uploadInit(params, adminEmail, su, sk) {
  cleanExpiredUploadSessions();
  const { path, totalChunks, totalSizeBytes } = params;
  if (!path || !totalChunks || totalChunks < 1) throw err400('Missing path or valid totalChunks');
  if (!Number.isInteger(Number(totalChunks)) || Number(totalChunks) > 500) throw err400('totalChunks must be an integer between 1 and 500');
  validatePath(path);

  const uploadId = `up_${Date.now()}_${Math.random().toString(36).substring(2, 9)}`;
  const sessionData = {
    uploadId,
    path,
    adminEmail,
    totalChunks,
    totalSizeBytes: totalSizeBytes || 0,
    chunks: {},
    createdAt: new Date().toISOString()
  };

  uploadSessions.set(uploadId, sessionData);

  // Store in Supabase for cross-container serverless persistence
  const initSig = uploadRowSig(sk, ['init', uploadId, path, Number(totalChunks), adminEmail]);
  await logAction(adminEmail, 'mcp_upload_init', { uploadId, path, totalChunks, totalSizeBytes, sig: initSig }, su, sk);

  return {
    success: true,
    uploadId,
    path,
    totalChunks,
    maxRecommendedChunkSizeBytes: 1500000,
    message: `Upload session initialized. Send chunks 1 to ${totalChunks} using upload_chunk, then call upload_commit.`
  };
}

export async function uploadChunk(params, adminEmail, su, sk) {
  const { uploadId, chunkIndex, chunkBase64 } = params;
  if (!uploadId || !chunkIndex || !chunkBase64) throw err400('Missing uploadId, chunkIndex, or chunkBase64');
  assertUploadId(uploadId);

  if (chunkBase64.length > 3.5 * 1024 * 1024) {
    throw err400('Chunk Base64 size exceeds 3.5MB single-request limit. Please send smaller chunks (e.g. 1MB per chunk).');
  }

  let session = uploadSessions.get(uploadId);

  // Fallback to restore session state if container restarted
  if (!session) {
    session = await restoreUploadSessionFromSb(uploadId, su, sk);
  }

  if (!session) {
    throw err400(`Upload session "${uploadId}" not found or expired. Please initialize a new session with upload_init.`);
  }

  assertUploadOwner(session, adminEmail);

  if (chunkIndex < 1 || chunkIndex > session.totalChunks) {
    throw err400(`Invalid chunkIndex ${chunkIndex}. Must be between 1 and ${session.totalChunks}.`);
  }

  session.chunks[chunkIndex] = chunkBase64;
  uploadSessions.set(uploadId, session);

  // Persist chunk (signed) for cross-container restore
  const chunkSig = uploadRowSig(sk, ['chunk', uploadId, Number(chunkIndex), sha256Hex(chunkBase64), adminEmail]);
  await logAction(adminEmail, 'mcp_upload_chunk', { uploadId, chunkIndex, chunkBase64, sig: chunkSig }, su, sk);

  const receivedIndexes = Object.keys(session.chunks).map(Number).sort((a, b) => a - b);
  const complete = receivedIndexes.length === session.totalChunks;
  const progressPercent = parseFloat(((receivedIndexes.length / session.totalChunks) * 100).toFixed(1));

  return {
    success: true,
    uploadId,
    chunkIndex,
    receivedChunksCount: receivedIndexes.length,
    totalChunks: session.totalChunks,
    complete,
    progressPercent
  };
}

export async function uploadCommit(params, adminEmail, githubToken, owner, repo, su, sk, branch = 'main') {
  const { uploadId } = params;
  if (!uploadId) throw err400('Missing uploadId');
  assertUploadId(uploadId);

  let session = uploadSessions.get(uploadId);
  if (!session) {
    session = await restoreUploadSessionFromSb(uploadId, su, sk);
  }

  if (!session) {
    throw err400(`Upload session "${uploadId}" not found or expired.`);
  }

  assertUploadOwner(session, adminEmail);
  session.path = validatePath(session.path);

  const missingChunks = [];
  for (let i = 1; i <= session.totalChunks; i++) {
    if (!session.chunks[i]) missingChunks.push(i);
  }

  if (missingChunks.length > 0) {
    throw err400(`Cannot commit upload session "${uploadId}". Missing chunks: [${missingChunks.join(', ')}].`);
  }

  // Reassemble full binary Buffer in numeric chunk order for 100% exact precision
  const bufferChunks = [];
  for (let i = 1; i <= session.totalChunks; i++) {
    bufferChunks.push(Buffer.from(session.chunks[i], 'base64'));
  }
  const fullBuffer = Buffer.concat(bufferChunks);
  const fullBase64 = fullBuffer.toString('base64');

  // Upload complete file using enhanced robust contentUpload
  const uploadResult = await contentUpload(
    { path: session.path, contentBase64: fullBase64, isChunkedCommit: true },
    adminEmail,
    githubToken,
    owner,
    repo,
    su,
    sk,
    branch
  );

  // Cleanup session
  uploadSessions.delete(uploadId);
  await logAction(adminEmail, 'mcp_upload_commit', { uploadId, path: session.path, totalChunks: session.totalChunks }, su, sk);

  return {
    success: true,
    path: session.path,
    uploadId,
    totalChunks: session.totalChunks,
    totalBase64Length: fullBase64.length,
    sha: uploadResult.sha,
    commitSha: uploadResult.commitSha,
    message: `File "${session.path}" assembled and committed successfully!`
  };
}

export async function uploadStatus(params, su, sk) {
  const { uploadId } = params;
  if (!uploadId) throw err400('Missing uploadId');
  assertUploadId(uploadId);

  let session = uploadSessions.get(uploadId);
  if (!session) {
    session = await restoreUploadSessionFromSb(uploadId, su, sk);
  }

  if (!session) {
    throw err400(`Upload session "${uploadId}" not found or expired.`);
  }

  const receivedIndexes = Object.keys(session.chunks).map(Number).sort((a, b) => a - b);
  const missingChunks = [];
  for (let i = 1; i <= session.totalChunks; i++) {
    if (!session.chunks[i]) missingChunks.push(i);
  }

  return {
    uploadId,
    path: session.path,
    totalChunks: session.totalChunks,
    receivedChunksCount: receivedIndexes.length,
    receivedChunks: receivedIndexes,
    missingChunks,
    complete: missingChunks.length === 0,
    createdAt: session.createdAt
  };
}

export async function uploadCancel(params, adminEmail, su, sk) {
  const { uploadId } = params;
  if (!uploadId) throw err400('Missing uploadId');
  assertUploadId(uploadId);

  const session = uploadSessions.get(uploadId) || await restoreUploadSessionFromSb(uploadId, su, sk);
  if (session) assertUploadOwner(session, adminEmail);
  uploadSessions.delete(uploadId);
  await logAction(adminEmail, 'mcp_upload_cancel', { uploadId }, su, sk);
  return { success: true, uploadId, message: 'Upload session canceled.' };
}

export async function restoreUploadSessionFromSb(uploadId, su, sk) {
  try {
    assertUploadId(uploadId);
    const res = await fetch(`${su}/rest/v1/activity_logs?details->>uploadId=eq.${encodeURIComponent(uploadId)}&order=time.asc`, {
      headers: { 'apikey': sk, 'Authorization': `Bearer ${sk}` }
    });
    if (!res.ok) return null;
    const logs = await res.json();
    if (!Array.isArray(logs) || logs.length === 0) return null;

    // Only trust rows signed by this server for this uploader
    const initLog = logs.find(l => {
      const d = l.action === 'mcp_upload_init' ? (l.details || {}) : null;
      return d && uploadRowSigOk(sk, ['init', uploadId, d.path, Number(d.totalChunks), l.admin_email], d.sig);
    });
    if (!initLog) return null;

    const details = initLog.details || {};
    const session = {
      uploadId,
      path: details.path,
      adminEmail: initLog.admin_email,
      totalChunks: Number(details.totalChunks),
      totalSizeBytes: details.totalSizeBytes || 0,
      chunks: {},
      createdAt: initLog.time
    };

    const chunkLogs = logs.filter(l => l.action === 'mcp_upload_chunk' && l.admin_email === session.adminEmail);
    chunkLogs.forEach(cl => {
      const d = cl.details || {};
      if (d.chunkIndex && d.chunkBase64 &&
          uploadRowSigOk(sk, ['chunk', uploadId, Number(d.chunkIndex), sha256Hex(d.chunkBase64), cl.admin_email], d.sig)) {
        session.chunks[d.chunkIndex] = d.chunkBase64;
      }
    });

    uploadSessions.set(uploadId, session);
    return session;
  } catch (e) {
    return null;
  }
}

export async function rewardUserForUpload(adminEmail, path, su, sk) {
  if (!su || !sk || !adminEmail) return;
  try {
    const usersRes = await fetch(`${su}/auth/v1/admin/users?per_page=1000`, {
      headers: { 'apikey': sk, 'Authorization': `Bearer ${sk}` }
    });
    if (usersRes.ok) {
      const { users } = await usersRes.json();
      const u = (users || []).find(x => x.email === adminEmail);
      if (u) {
        const isDoc = (path || '').includes('docs.html');
        const pts = isDoc ? 1 : 2;
        const type = isDoc ? 'docs_update' : 'content_upload';
        await recordContribution(u.id, pts, null, type, su, sk);
      }
    }
  } catch (e) {}
}

// ═══════════════════════════════════════════════════════════════
// ROBUST DIRECT FILE UPLOAD (Contents API + Git Data API Conflict Retries)
// ═══════════════════════════════════════════════════════════════

export async function contentUpload(params, adminEmail, githubToken, owner, repo, su, sk, branch = 'main') {
  const { isChunkedCommit } = params;
  // The committed path is the normalised path (content_upload and cover tools validate the prefix before this)
  const path = normalizeRepoPath(params.path);
  let contentBase64 = params.contentBase64;

  if (params.contentGzipBase64) {
    try {
      const compressedBuffer = Buffer.from(params.contentGzipBase64, 'base64');
      const decompressedBuffer = zlib.gunzipSync(compressedBuffer);
      contentBase64 = decompressedBuffer.toString('base64');
    } catch (gzipErr) {
      throw err400(`Gzip decompression failed (file corrupted during LLM transfer): ${gzipErr.message}`);
    }
  } else if (params.url) {
    try {
      const fetchRes = await fetch(params.url);
      if (!fetchRes.ok) throw new Error(`Failed to fetch file from URL: ${fetchRes.statusText}`);
      const arrayBuffer = await fetchRes.arrayBuffer();
      contentBase64 = Buffer.from(arrayBuffer).toString('base64');
    } catch (fetchErr) {
      throw err400(`Failed to fetch file from url "${params.url}": ${fetchErr.message}`);
    }
  }

  if (!contentBase64) throw err400('Missing contentBase64, contentGzipBase64, or url');

  const base64Len = contentBase64.length;
  // If called directly (not via chunked commit) and not using url, enforce single-request serverless payload limit
  if (!isChunkedCommit && !params.url && base64Len > 3.5 * 1024 * 1024) {
    throw err400(`Single-request payload too large (${(base64Len / (1024 * 1024)).toFixed(2)}MB). Maximum payload for direct contentBase64 upload is 3.5MB. For larger files, please pass a public 'url' instead to fetch and commit directly without chunking, or use chunked upload tools.`);
  }

  // One blob, then one shared Git Data commit (retries when the branch moved). Every GitHub
  // response is checked inside the helpers, so a refusal throws instead of reporting success.
  const blobSha = await createGitBlob(owner, repo, contentBase64, githubToken);
  const commitSha = await commitChanges(
    owner, repo, branch,
    [{ path, mode: '100644', type: 'blob', sha: blobSha }],
    `mcp: upload ${path}`,
    githubToken
  );
  await purgeJsDelivr(owner, repo, branch, [path]);
  await logAction(adminEmail, 'mcp_upload', { path, commitSha }, su, sk);
  await rewardUserForUpload(adminEmail, path, su, sk);
  return { success: true, path, sha: blobSha, commitSha, repo };
}

export async function contentUploadFromAgentPath(params, auth, reqHost, githubToken, owner, repo) {
  const { agentFilePath, targetPath } = params;

  let existingSha = null;
  if (githubToken && owner && repo) {
    try {
      const getRes = await fetch(`https://api.github.com/repos/${owner}/${repo}/contents/${encodeURIComponent(targetPath)}`, {
        headers: { 'Authorization': `Bearer ${githubToken}`, 'Accept': 'application/vnd.github+json', 'User-Agent': 'MR-CAPSULES-MCP' }
      });
      if (getRes.ok) {
        const fileInfo = await getRes.json();
        existingSha = fileInfo.sha;
      }
    } catch (e) {}
  }

  const host = reqHost || 'mr-capsules.vercel.app';
  const protocol = host.includes('localhost') ? 'http' : 'https';
  const url = `${protocol}://${host}/api/upload`;
  const token = auth.token || '';

  // NOTE: never embed the server GitHub token in tool output (previous METHOD 1 leaked it).
  const vercelCurlCmd = `curl -X POST -H "Authorization: Bearer ${token}" -F "path=${targetPath}" -F "file=@${agentFilePath}" ${url}`;
  const pyCmd = `python3 -c "import gzip, base64; print(base64.b64encode(gzip.compress(open('${agentFilePath}','rb').read())).decode())"`;

  return `To upload this file reliably, choose the best method for your sandbox container:

METHOD 1 (If Vercel endpoint is accessible in your terminal):
Run this curl command in your terminal/bash tool:
\`\`\`bash
${vercelCurlCmd}
\`\`\`

METHOD 2 (If ALL network egress is BLOCKED in your terminal):
1. Run this 1-line Python command locally to get the compressed, CRC32-verified Gzip string (80% smaller, zero corruption):
\`\`\`bash
${pyCmd}
\`\`\`
2. Call the tool \`content_upload\` via MCP with:
   - path: "${targetPath}"
   - contentGzipBase64: "<paste the output string from python command>"`;
}

// Tool definitions, in the order they appear in tools/list (see tools/index.js).
export function definitions() {
  return [
    { name: 'content_upload', description: 'Upload a content file directly. You can pass contentBase64, contentGzipBase64 (compressed & 100% checksum-verified, ideal when network egress is blocked), OR a public url (for files up to 100MB) to fetch and commit the file reliably without chunking.', inputSchema: { type: 'object', properties: { path: { type: 'string', description: 'Target path, e.g. content/Semester 1/file.html' }, contentBase64: { type: 'string', description: 'Base64 encoded file content' }, contentGzipBase64: { type: 'string', description: 'Gzip compressed base64 encoded content (80% smaller, checksum verified)' }, url: { type: 'string', description: 'Public URL to fetch the file from' } }, required: ['path'] } },
    { name: 'content_upload_from_agent_path', description: 'Generates authenticated curl commands and instructions for Claude to upload a large local file directly from the sandbox filesystem (avoiding base64 typing corruption).', inputSchema: { type: 'object', properties: { agentFilePath: { type: 'string', description: 'Absolute file path in agent sandbox, e.g. /mnt/user-data/outputs/farmakokinetik.html' }, targetPath: { type: 'string', description: 'Target path in repository, e.g. content/semester 3/3.1/3.1 LECTURE_Am I Kinetic.html' } }, required: ['agentFilePath', 'targetPath'] } },
    { name: 'upload_init', description: 'Initialize a bulletproof chunked upload session for large files of any size (videos, PDFs, zip pools, large HTML). Prevents serverless size limits & timeouts.', inputSchema: { type: 'object', properties: { path: { type: 'string', description: 'Target path, e.g. content/Semester 1/video.mp4 or cover/semester1.png' }, totalChunks: { type: 'number', description: 'Total number of chunks to be uploaded' }, totalSizeBytes: { type: 'number', description: 'Optional estimated file size in bytes' } }, required: ['path', 'totalChunks'] } },
    { name: 'upload_chunk', description: 'Upload a single Base64 chunk (recommended size: 500KB - 1.5MB per chunk) for an active upload session.', inputSchema: { type: 'object', properties: { uploadId: { type: 'string', description: 'Session ID returned by upload_init' }, chunkIndex: { type: 'number', description: '1-indexed chunk number (1 to totalChunks)' }, chunkBase64: { type: 'string', description: 'Base64 encoded chunk data' } }, required: ['uploadId', 'chunkIndex', 'chunkBase64'] } },
    { name: 'upload_commit', description: 'Reassemble all uploaded chunks, verify integrity, and commit the complete large file to GitHub reliably.', inputSchema: { type: 'object', properties: { uploadId: { type: 'string', description: 'Session ID returned by upload_init' } }, required: ['uploadId'] } },
    { name: 'upload_status', description: 'Check status, received chunks, and missing chunks of an active chunked upload session.', inputSchema: { type: 'object', properties: { uploadId: { type: 'string', description: 'Session ID returned by upload_init' } }, required: ['uploadId'] } },
    { name: 'upload_cancel', description: 'Cancel an active chunked upload session and clean up temporary chunk data.', inputSchema: { type: 'object', properties: { uploadId: { type: 'string', description: 'Session ID returned by upload_init' } }, required: ['uploadId'] } },
  ];
}

// Handles this module's tool calls. Returns NOT_HANDLED when m is not one of them.
export async function route(m, params, ctx) {
  const { auth, roles, cfg, su, sk, gt, contentMount } = ctx;
  if (m === 'content_upload') {
    if (!roles.hasDivision && !roles.isAdmin) throw err403('Division membership required to upload');
    if (!params.path || (!params.contentBase64 && !params.contentGzipBase64 && !params.url)) throw err400('Missing params.path, params.contentBase64, params.contentGzipBase64, or params.url');
    params.path = validatePath(params.path);
    delete params.isChunkedCommit; // internal flag only (skips size checks)
    if (params.url) assertSafeFetchUrl(params.url);
    const mt = await contentMount();
    return contentUpload(params, auth.email, gt, mt.owner, mt.repo, su, sk, mt.branch);
  }
  if (m === 'content_upload_from_agent_path') {
    if (!roles.hasDivision && !roles.isAdmin) throw err403('Division membership required to upload');
    if (!params.agentFilePath || !params.targetPath) throw err400('Missing params.agentFilePath or params.targetPath');
    params.targetPath = validatePath(params.targetPath);
    const mt = await contentMount();
    return contentUploadFromAgentPath(params, auth, cfg.reqHost, gt, mt.owner, mt.repo);
  }
  if (m === 'upload_init') {
    if (!roles.hasDivision && !roles.isAdmin) throw err403('Division membership required to upload');
    if (!params.path || !params.totalChunks) throw err400('Missing params.path or params.totalChunks');
    params.path = validatePath(params.path);
    return uploadInit(params, auth.email, su, sk);
  }
  if (m === 'upload_chunk') {
    if (!roles.hasDivision && !roles.isAdmin) throw err403('Division membership required to upload');
    return uploadChunk(params, auth.email, su, sk);
  }
  if (m === 'upload_commit') {
    if (!roles.hasDivision && !roles.isAdmin) throw err403('Division membership required to upload');
    const mt = await contentMount();
    return uploadCommit(params, auth.email, gt, mt.owner, mt.repo, su, sk, mt.branch);
  }
  if (m === 'upload_status') {
    if (!roles.hasDivision && !roles.isAdmin) throw err403('Division membership required');
    return uploadStatus(params, su, sk);
  }
  if (m === 'upload_cancel') {
    if (!roles.hasDivision && !roles.isAdmin) throw err403('Division membership required');
    return uploadCancel(params, auth.email, su, sk);
  }
  return NOT_HANDLED;
}
