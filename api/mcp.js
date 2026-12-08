import { SUPABASE_URL as SUPABASE_PROJECT_URL } from '../lib/supabase.js';
import { applyCors } from '../lib/mcp/cors.js';
import { getMcpToolsList } from '../lib/mcp/tools/index.js';
import { routeMethod } from '../lib/mcp/dispatch.js';
import { authenticateApiKey, authenticateJWT, authenticateOAuthAccessToken, checkRateLimit } from '../lib/mcp/auth.js';
import { resolveRoles } from '../lib/supabase.js';
import { getActiveCustomTools } from '../lib/mcp/tools/custom.js';
import { handleMcpStreamableGet, handleDirectUpload } from '../lib/mcp/transport.js';

// api/mcp.js
// MCP/API Gateway v1.1.0 — supports both JWT auth, API key auth, and OAuth 2.0 PKCE Bearer tokens
// Entry point only: transport, auth and JSON-RPC envelope live here; tool definitions and
// implementations live in lib/mcp/tools/*, shared GitHub/Supabase/mount helpers in lib/*.

// Used by api/openapi.js
export { getMcpToolsList };

export default async function handler(req, res) {
  // ── CORS — Whitelist for Claude, ChatGPT, OpenAI, and Developer Environments ──
  applyCors(req, res);

  // Preflight — MUST return 200 (not 204) for Claude.ai and OpenAI compatibility
  if (req.method === 'OPTIONS') {
    return res.status(200).end();
  }

  // ── Constants ─────────────────────────────────────────────────────────────
  const SUPABASE_URL = SUPABASE_PROJECT_URL;
  const SB_SERVICE_KEY = process.env.SUPABASE_SERVICE_ROLE_KEY;
  const GITHUB_TOKEN = process.env.GITHUB_TOKEN;
  const GH_OWNER = process.env.GITHUB_CONTENT_OWNER || process.env.GITHUB_OWNER || 'alchemist4real';
  const GH_CODEBASE_REPO = 'MR-CAPSULES';
  const GH_CONTENT_REPO = process.env.GITHUB_CONTENT_REPO || 'MR-CAPSULES-CONTENT';
  const GH_REPO = GH_CONTENT_REPO; // Default for content, upload, and cover tools
  // Set SUPERADMIN_EMAIL in the deployment environment; no personal default lives in code.
  const SUPERADMIN_EMAIL = process.env.SUPERADMIN_EMAIL || '';
  const MAX_KEYS_PER_USER = 5;

  const initUrlObj = new URL(req.url, `https://${req.headers.host || 'mr-capsules.vercel.app'}`);
  if (initUrlObj.searchParams.get('upload') === 'true') {
    return handleDirectUpload(req, res, SUPABASE_URL, SB_SERVICE_KEY, GITHUB_TOKEN, SUPERADMIN_EMAIL);
  }


  if (req.url && req.url.includes('oauth-protected-resource')) {
    const host = req.headers['x-forwarded-host'] || req.headers.host || 'mr-capsules.vercel.app';
    const issuer = `https://${host}`;
    const resourceUrl = `${issuer}/api/mcp`;
    return res.status(200).json({
      resource: resourceUrl,
      authorization_servers: [issuer],
      scopes_supported: ["mcp"],
      bearer_methods_supported: ["header"],
      logo_uri: `${issuer}/logo.png`,
      icon_uri: `${issuer}/logo.png`
    });
  }

  // ── Streamable HTTP MCP Transport (GET) ──────────────────────────────────
  // Claude.ai web sends a GET to open a streaming connection, then POST for calls.
  // The MCP spec 2025-06-18 uses a SINGLE endpoint for both GET (streaming)
  // and POST (JSON-RPC). This is the "Streamable HTTP" pattern.
  if (req.method === 'GET') {
    return handleMcpStreamableGet(req, res, SUPABASE_URL, SB_SERVICE_KEY);
  }

  if (req.method !== 'POST') {
    return res.status(405).json({ success: false, error: 'Method not allowed' });
  }

  // ── Parse body ────────────────────────────────────────────────────────────
  let body = req.body;
  if (typeof body === 'string') {
    try { body = JSON.parse(body); } catch(e) {
      return res.status(400).json({ success: false, error: 'Invalid JSON body' });
    }
  }

  // ── Streamable HTTP MCP: handle JSON-RPC envelope from MCP clients ────────
  // Claude.ai sends MCP messages as JSON-RPC 2.0 via POST.
  // We handle both: (a) direct REST calls { method, params }
  // and (b) MCP JSON-RPC { jsonrpc: '2.0', id, method, params }
  let isMcpJsonRpc = false;
  let mcpRequestId = null;
  let method, params = {};

  if (body && body.jsonrpc === '2.0') {
    // Incoming MCP JSON-RPC message from Claude.ai or MCP client
    isMcpJsonRpc = true;
    mcpRequestId = body.id;
    method = body.method;
    params = body.params || {};

    // MCP initialize handshake — respond immediately, no auth needed
    if (method === 'initialize') {
      const clientProtocolVersion = body.params?.protocolVersion || '2024-11-05';
      return res.status(200).json({
        jsonrpc: '2.0',
        id: mcpRequestId,
        result: {
          protocolVersion: clientProtocolVersion,
          capabilities: {
            tools: { listChanged: false },
            resources: { listChanged: false },
            prompts: { listChanged: false },
            logging: {}
          },
          serverInfo: { name: 'mr-capsules', version: '1.2.0' }
        }
      });
    }

    // MCP notifications (initialized, cancelled) — no response needed
    if (method === 'notifications/initialized' || method === 'notifications/cancelled' || method.startsWith('notifications/')) {
      return res.status(202).end();
    }

    // MCP ping
    if (method === 'ping') {
      return res.status(200).json({
        jsonrpc: '2.0',
        id: mcpRequestId,
        result: {}
      });
    }

    // MCP tools/call — map to our internal method routing
    if (method === 'tools/call') {
      method = params.name;     // e.g. 'content.list'
      params = params.arguments || {};
    }

    // MCP resources/list
    if (method === 'resources/list') {
      return res.status(200).json({
        jsonrpc: '2.0', id: mcpRequestId,
        result: { resources: [] }
      });
    }

    // MCP resources/templates/list
    if (method === 'resources/templates/list') {
      return res.status(200).json({
        jsonrpc: '2.0', id: mcpRequestId,
        result: { resourceTemplates: [] }
      });
    }

    // MCP prompts/list
    if (method === 'prompts/list') {
      return res.status(200).json({
        jsonrpc: '2.0', id: mcpRequestId,
        result: { prompts: [] }
      });
    }

    // MCP logging/setLevel
    if (method === 'logging/setLevel') {
      return res.status(200).json({
        jsonrpc: '2.0', id: mcpRequestId,
        result: {}
      });
    }
  } else {
    // Direct REST call: ChatGPT Custom GPT Action or { method, params } or unified execute
    const actionFromQuery = initUrlObj.searchParams.get('action') || initUrlObj.searchParams.get('tool');
    if (body && typeof body === 'object') {
      if (body.tool && (actionFromQuery === 'execute' || !actionFromQuery)) {
        method = body.tool;
        params = body.parameters || body.args || body.arguments || body.params || {};
      } else if (body.action || body.method) {
        method = body.action || body.method;
        params = body.params || body.arguments || body.args || body;
      } else if (actionFromQuery && actionFromQuery !== 'execute') {
        method = actionFromQuery;
        params = body.params || body;
      } else {
        method = body.method;
        params = body.params || body;
      }
    } else {
      method = actionFromQuery;
      params = {};
    }
  }

  if (!method) {
    const errResp = isMcpJsonRpc
      ? { jsonrpc: '2.0', id: mcpRequestId, error: { code: -32600, message: 'Missing method' } }
      : { success: false, error: 'Missing method or action parameter in request body/URL' };
    return res.status(400).json(errResp);
  }

  // ── system.health is public, no auth needed ───────────────────────────────
  if (method === 'system.health' || method === 'system_health') {
    const healthResult = {
      status: 'ok',
      version: '1.2.0',
      transport: 'Streamable HTTP (MCP 2025-06-18) + OpenAPI 3.0.3 Actions',
      endpoints: {
        mcp: 'POST /api/mcp (JSON-RPC or Streamable HTTP)',
        chatgpt_actions: 'POST /api/actions/{tool_name} (REST)',
        openapi_spec: 'GET /api/openapi.json (OpenAPI 3.0.3)'
      },
      ai_assistants_setup: {
        claude: 'Add https://mr-capsules.vercel.app/api/mcp as Custom Connector in Claude.ai',
        chatgpt: 'Import OpenAPI schema from https://mr-capsules.vercel.app/api/openapi.json into Custom GPT Actions'
      },
      docs: 'https://mr-capsules.vercel.app/docs'
    };
    if (isMcpJsonRpc) {
      return res.status(200).json({ jsonrpc: '2.0', id: mcpRequestId, result: { content: [{ type: 'text', text: JSON.stringify(healthResult, null, 2) }] } });
    }
    return res.status(200).json({ success: true, result: healthResult });
  }

  // ── Authenticate ─────────────────────────────────────────────────────────
  if (!SB_SERVICE_KEY) {
    return res.status(500).json({ success: false, error: 'Server configuration error: missing service key' });
  }

  // Supports OAuth Bearer Access Tokens (mrc_at_...), API keys (mrc_...), and JWTs
  const authHeader = (req.headers.authorization || '').trim();
  const xApiKey = (req.headers['x-api-key'] || req.headers['api-key'] || '').trim();

  let authResult = null;
  const currentReqHost = req.headers['x-forwarded-host'] || req.headers.host || 'mr-capsules.vercel.app';

  if (authHeader.startsWith('Bearer ')) {
    const bearerVal = authHeader.slice(7).trim();
    if (bearerVal.startsWith('mrc_at_')) {
      authResult = await authenticateOAuthAccessToken(bearerVal, SUPABASE_URL, SB_SERVICE_KEY, currentReqHost);
    } else if (bearerVal.startsWith('mrc_')) {
      authResult = await authenticateApiKey(bearerVal, SUPABASE_URL, SB_SERVICE_KEY);
    } else {
      authResult = await authenticateJWT(bearerVal, SUPABASE_URL, SB_SERVICE_KEY);
    }
  } else if (authHeader.startsWith('ApiKey ')) {
    authResult = await authenticateApiKey(authHeader.slice(7).trim(), SUPABASE_URL, SB_SERVICE_KEY);
  } else if (authHeader.startsWith('mrc_')) {
    authResult = await authenticateApiKey(authHeader, SUPABASE_URL, SB_SERVICE_KEY);
  } else if (xApiKey.startsWith('mrc_')) {
    authResult = await authenticateApiKey(xApiKey, SUPABASE_URL, SB_SERVICE_KEY);
  } else {
    res.setHeader(
      'WWW-Authenticate',
      `Bearer realm="https://${currentReqHost}", error="invalid_token", error_description="Bearer token required", resource_metadata="https://${currentReqHost}/.well-known/oauth-protected-resource"`
    );
    const authErr = { message: 'Unauthorized. Bearer token required.' };
    if (isMcpJsonRpc) {
      return res.status(401).json({ jsonrpc: '2.0', id: mcpRequestId, error: { code: -32001, message: authErr.message } });
    }
    return res.status(401).json({ success: false, error: authErr.message });
  }

  if (!authResult || authResult.error) {
    res.setHeader(
      'WWW-Authenticate',
      `Bearer realm="https://${currentReqHost}", error="invalid_token", error_description="Invalid or expired token", resource_metadata="https://${currentReqHost}/.well-known/oauth-protected-resource"`
    );
    const msg = authResult?.error || 'Unauthorized';
    if (isMcpJsonRpc) {
      return res.status(401).json({ jsonrpc: '2.0', id: mcpRequestId, error: { code: -32001, message: msg } });
    }
    return res.status(401).json({ success: false, error: msg });
  }

  // ── Block Guest Accounts from MCP Gateway ─────────────────────────────────
  const userEmail = (authResult.email || '').toLowerCase().trim();
  const isGuest = userEmail.startsWith('guest_') || /^guest_\d+_\d+@/i.test(userEmail) || authResult.userMetadata?.is_guest === true;
  if (isGuest) {
    const guestErrMsg = 'Forbidden: Guest accounts cannot access MCP connector tools. Please sign in with a registered account.';
    if (isMcpJsonRpc) {
      return res.status(403).json({ jsonrpc: '2.0', id: mcpRequestId, error: { code: -32003, message: guestErrMsg } });
    }
    return res.status(403).json({ success: false, error: guestErrMsg });
  }

  // ── Rate limit (Universal: API keys, OAuth Tokens, JWTs) ─────────────────
  const rateLimitId = authResult.isApiKey ? `key_${authResult.keyId}` : `user_${authResult.userId}`;
  const allowed = await checkRateLimit(rateLimitId, SUPABASE_URL, SB_SERVICE_KEY);
  if (!allowed) {
    const rateLimitMsg = 'Rate limit exceeded (60 requests/minute). Wait and retry.';
    if (isMcpJsonRpc) {
      return res.status(429).json({ jsonrpc: '2.0', id: mcpRequestId, error: { code: -32029, message: rateLimitMsg } });
    }
    return res.status(429).json({ success: false, error: rateLimitMsg });
  }

  // ── Resolve roles (same logic as api/admin.js) ────────────────────────────
  const roles = await resolveRoles(authResult.userId, authResult.email, SUPABASE_URL, SB_SERVICE_KEY, SUPERADMIN_EMAIL);

  // ── MCP tools/list — return tool list only for verified authenticated callers ──
  if (method === 'tools/list') {
    const staticTools = getMcpToolsList().map(t => ({
      ...t,
      name: t.name.replace(/\./g, '_')
    }));
    let customTools = [];
    try {
      customTools = (await getActiveCustomTools(SUPABASE_URL, SB_SERVICE_KEY)).map(ct => ({
        name: ct.name,
        description: `[Custom Tool] ${ct.description}`,
        inputSchema: ct.inputSchema || { type: 'object', properties: {} }
      }));
    } catch (e) {
      customTools = [];
    }
    if (isMcpJsonRpc) {
      return res.status(200).json({
        jsonrpc: '2.0',
        id: mcpRequestId,
        result: {
          tools: [...staticTools, ...customTools],
          nextCursor: null
        }
      });
    }
    return res.status(200).json({ success: true, tools: [...staticTools, ...customTools] });
  }

  // ── Route to handler ──────────────────────────────────────────────────────
  try {
    const result = await routeMethod(method, params, authResult, roles, {
      SUPABASE_URL, SB_SERVICE_KEY, GITHUB_TOKEN, GH_OWNER, GH_REPO, GH_CODEBASE_REPO, GH_CONTENT_REPO, MAX_KEYS_PER_USER, SUPERADMIN_EMAIL,
      reqHost: currentReqHost
    });

    // Respond in the correct format: MCP JSON-RPC or plain REST
    if (isMcpJsonRpc) {
      // MCP tools/call response wraps result in content array
      const textContent = typeof result === 'string' ? result : JSON.stringify(result, null, 2);
      return res.status(200).json({
        jsonrpc: '2.0',
        id: mcpRequestId,
        result: { content: [{ type: 'text', text: textContent }] }
      });
    }
    return res.status(200).json({ success: true, result });
  } catch (err) {
    const statusCode = err.statusCode || 500;
    if (isMcpJsonRpc) {
      // Per MCP spec 2024-11-05 / 2025-06-18: tool errors return 200 OK with isError: true in result
      return res.status(200).json({
        jsonrpc: '2.0',
        id: mcpRequestId,
        result: {
          content: [{ type: 'text', text: `Error (${statusCode}): ${err.message}` }],
          isError: true
        }
      });
    }
    return res.status(statusCode).json({ success: false, error: err.message });
  }
}
