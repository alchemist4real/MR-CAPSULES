// MCP transport helpers: Streamable HTTP GET and the direct multipart upload (?upload=true).

import { commitChanges, createGitBlob, purgeJsDelivr } from '../github.js';
import { resolveContentMount } from '../mount.js';
import { resolveRoles } from '../supabase.js';
import { authenticateApiKey, authenticateJWT, authenticateOAuthAccessToken } from './auth.js';
import { logAction } from './common.js';
import { validatePath } from './validate.js';

export async function handleMcpStreamableGet(req, res, su, sk) {
  const host = req.headers['x-forwarded-host'] || req.headers.host || 'mr-capsules.vercel.app';
  const acceptHeader = (req.headers.accept || '').toLowerCase();

  // If client expects JSON or standard probe, return JSON server discovery
  if (!acceptHeader.includes('text/event-stream')) {
    return res.status(200).json({
      name: 'mr-capsules',
      version: '1.2.0',
      protocol: 'mcp',
      protocolVersion: '2024-11-05',
      transport: 'Streamable HTTP (MCP 2024-11-05 / 2025-06-18) + OpenAPI Actions',
      endpoints: {
        mcp: `https://${host}/api/mcp`,
        openapi: `https://${host}/api/openapi.json`,
        ai_plugin: `https://${host}/.well-known/ai-plugin.json`
      },
      capabilities: {
        tools: { listChanged: false },
        resources: { listChanged: false },
        prompts: { listChanged: false }
      },
      status: 'ready'
    });
  }

  const sessionId = `mrc-${Date.now()}`;

  // Return SSE stream per Streamable HTTP / SSE spec
  res.setHeader('Content-Type', 'text/event-stream');
  res.setHeader('Cache-Control', 'no-cache, no-transform');
  res.setHeader('Connection', 'keep-alive');
  res.setHeader('X-Accel-Buffering', 'no');
  res.setHeader('Mcp-Session-Id', sessionId);

  // Send the server's endpoint event (Streamable HTTP pattern)
  res.write(`event: endpoint\ndata: ${JSON.stringify({
    uri: '/api/mcp',
    name: 'mr-capsules'
  })}\n\n`);

  // Heartbeat to keep Vercel connection alive
  const heartbeat = setInterval(() => {
    try { res.write(': heartbeat\n\n'); } catch(e) { clearInterval(heartbeat); }
  }, 20000);

  req.on('close', () => clearInterval(heartbeat));
}

export function parseMultipart(bodyBuffer, boundary) {
  const boundaryBuffer = Buffer.from(`--${boundary}`);
  const parts = [];
  let start = 0;

  while (true) {
    const index = bodyBuffer.indexOf(boundaryBuffer, start);
    if (index === -1) break;
    
    const nextIndex = bodyBuffer.indexOf(boundaryBuffer, index + boundaryBuffer.length);
    if (nextIndex === -1) break;

    const partBuffer = bodyBuffer.slice(index + boundaryBuffer.length, nextIndex);
    parts.push(partBuffer);
    start = nextIndex;
  }

  const result = {};
  for (const part of parts) {
    const doubleCrlf = Buffer.from('\r\n\r\n');
    const headerEnd = part.indexOf(doubleCrlf);
    if (headerEnd === -1) continue;

    const headerStr = part.slice(0, headerEnd).toString('utf-8');
    const bodyVal = part.slice(headerEnd + 4, part.length - 2); // remove trailing \r\n

    const nameMatch = headerStr.match(/name="([^"]+)"/);
    if (!nameMatch) continue;
    const name = nameMatch[1];

    const filenameMatch = headerStr.match(/filename="([^"]+)"/);
    if (filenameMatch) {
      result[name] = {
        filename: filenameMatch[1],
        content: bodyVal
      };
    } else {
      result[name] = bodyVal.toString('utf-8').trim();
    }
  }
  return result;
}

export async function handleDirectUpload(req, res, supabaseUrl, sbKey, githubToken, superAdminEmail) {
  if (req.method !== 'POST') {
    return res.status(405).json({ error: 'Method not allowed' });
  }

  const authHeader = (req.headers.authorization || '').trim();
  if (!authHeader.startsWith('Bearer ')) {
    return res.status(401).json({ error: 'Unauthorized. Bearer token required.' });
  }
  const token = authHeader.slice(7).trim();
  const currentReqHost = req.headers['x-forwarded-host'] || req.headers.host || 'mr-capsules.vercel.app';

  let authResult = null;
  if (token.startsWith('mrc_at_')) {
    authResult = await authenticateOAuthAccessToken(token, supabaseUrl, sbKey, currentReqHost);
  } else if (token.startsWith('mrc_')) {
    authResult = await authenticateApiKey(token, supabaseUrl, sbKey);
  } else {
    authResult = await authenticateJWT(token, supabaseUrl, sbKey);
  }

  if (authResult.error) {
    return res.status(401).json({ error: authResult.error });
  }

  const roles = await resolveRoles(authResult.userId, authResult.email, supabaseUrl, sbKey, superAdminEmail);
  if (!roles.hasDivision && !roles.isAdmin) {
    return res.status(403).json({ error: 'Forbidden. Division membership required to upload.' });
  }

  // Parse Multipart Body
  let parsedFields = {};
  try {
    const contentType = req.headers['content-type'] || '';
    const match = contentType.match(/boundary=([^;]+)/);
    if (!match) {
      return res.status(400).json({ error: 'Invalid content type. Multipart boundary required.' });
    }
    const boundary = match[1];

    const rawBody = await new Promise((resolve, reject) => {
      const chunks = [];
      req.on('data', chunk => chunks.push(chunk));
      req.on('end', () => resolve(Buffer.concat(chunks)));
      req.on('error', err => reject(err));
    });

    parsedFields = parseMultipart(rawBody, boundary);
  } catch (err) {
    return res.status(400).json({ error: 'Failed to parse multipart payload: ' + err.message });
  }

  const { path: rawUploadPath, file } = parsedFields;
  if (!rawUploadPath) return res.status(400).json({ error: 'Missing path field' });
  if (!file || !file.content) return res.status(400).json({ error: 'Missing file field' });

  // Same rules as content_upload: no traversal, must stay under content/ or cover/
  let path;
  try {
    path = validatePath(String(rawUploadPath));
  } catch (e) {
    return res.status(400).json({ error: e.message || 'Invalid path' });
  }

  const contentBase64 = file.content.toString('base64');
  const sizeBytes = file.content.length;

  // Commit to the mounted content repo, with the same helpers and response checks as content_upload
  try {
    const mount = await resolveContentMount(supabaseUrl, sbKey);
    const blobSha = await createGitBlob(mount.owner, mount.repo, contentBase64, githubToken);
    const commitSha = await commitChanges(
      mount.owner, mount.repo, mount.branch,
      [{ path, mode: '100644', type: 'blob', sha: blobSha }],
      `mcp: upload ${path} (API)`,
      githubToken
    );
    await purgeJsDelivr(mount.owner, mount.repo, mount.branch, [path]);

    await logAction(authResult.email, 'mcp_upload_api', { path, sizeBytes, commitSha }, supabaseUrl, sbKey);

    return res.status(200).json({
      success: true,
      path,
      sha: blobSha,
      commitSha,
      sizeBytes,
      repo: mount.repo
    });
  } catch (err) {
    return res.status(err.statusCode || 500).json({ success: false, error: 'Failed to commit to GitHub: ' + err.message });
  }
}

// ═══════════════════════════════════════════════════════════════
// DOCTOR TABLET INTEGRATION HELPERS
// ═══════════════════════════════════════════════════════════════
