// Dynamic custom MCP tools engine.

import { createHmac, timingSafeEqual } from 'crypto';
import { NOT_HANDLED, logAction } from '../common.js';
import { err400, err403 } from '../validate.js';

// ═══════════════════════════════════════════════════════════════
// DYNAMIC CUSTOM MCP TOOLS ENGINE
// ═══════════════════════════════════════════════════════════════
export const customMcpToolsMap = new Map();

// Tool definitions live in activity_logs, which browsers can also insert into.
// Only definitions signed by this server (HMAC with a server-only secret) are trusted.
export function customToolSignature(def, secret) {
  const payload = JSON.stringify([def.name, def.handler || null, def.minRole || null, !!def.deleted, def.createdAt || null]);
  return createHmac('sha256', secret).update(payload).digest('hex');
}

export function isCustomToolSigned(def, secret) {
  if (!def || typeof def.sig !== 'string' || !secret) return false;
  const expected = Buffer.from(customToolSignature(def, secret));
  const given = Buffer.from(def.sig);
  return expected.length === given.length && timingSafeEqual(expected, given);
}

export function customToolSecret(sk) {
  return process.env.MCP_TOOL_SIGNING_SECRET || sk;
}

export async function getActiveCustomTools(su, sk) {
  const secret = customToolSecret(sk);
  try {
    const res = await fetch(`${su}/rest/v1/activity_logs?action=eq.mcp_custom_tool_def&order=time.asc`, {
      headers: { 'apikey': sk, 'Authorization': `Bearer ${sk}` }
    });
    if (!res.ok) return Array.from(customMcpToolsMap.values());
    const logs = await res.json();
    if (!Array.isArray(logs)) return Array.from(customMcpToolsMap.values());
    const activeTools = {};
    logs.forEach(log => {
      const details = log.details || {};
      if (!isCustomToolSigned(details, secret)) return;
      if (details.deleted) {
        delete activeTools[details.name];
        customMcpToolsMap.delete(details.name);
      } else if (details.name && details.handler) {
        activeTools[details.name] = details;
        customMcpToolsMap.set(details.name, details);
      }
    });
    return Object.values(activeTools);
  } catch (e) {
    return Array.from(customMcpToolsMap.values());
  }
}

export async function mcpCreateTool(params, adminEmail, su, sk, roles) {
  if (!roles || !roles.isSuperAdmin) {
    throw err403('SuperAdmin role required to create dynamic custom MCP tools.');
  }

  const { name, description, inputSchema, handler, minRole = 'admin' } = params;
  if (!name || !description || !handler) throw err400('Missing required fields: name, description, handler');

  const forbiddenPatterns = [
    /process\s*\./i,
    /process\s*\[/i,
    /process\s*env/i,
    /SUPABASE_SERVICE_ROLE_KEY/i,
    /SB_SERVICE_KEY/i,
    /GITHUB_TOKEN/i,
    /eval\s*\(/i,
    /Function\s*\(/i,
    /globalThis/i,
    /global\s*\./i,
    /import\s*\(/i,
    /require\s*\(/i
  ];

  for (const pattern of forbiddenPatterns) {
    if (pattern.test(handler)) {
      throw err400(`Custom tool handler rejected: Contains forbidden security pattern matching ${pattern.toString()}`);
    }
  }

  const cleanName = name.trim().toLowerCase().replace(/[^a-z0-9_]/g, '_');
  
  const toolDef = {
    name: cleanName,
    description,
    inputSchema: inputSchema || { type: 'object', properties: {} },
    handler,
    minRole,
    createdBy: adminEmail,
    createdAt: new Date().toISOString()
  };
  toolDef.sig = customToolSignature(toolDef, customToolSecret(sk));

  customMcpToolsMap.set(cleanName, toolDef);
  await logAction(adminEmail, 'mcp_custom_tool_def', toolDef, su, sk);

  return {
    success: true,
    name: cleanName,
    message: `Dynamic MCP tool "${cleanName}" created and registered successfully!`
  };
}

export async function mcpDeleteTool(params, adminEmail, su, sk) {
  const { name } = params;
  if (!name) throw err400('Missing tool name');

  customMcpToolsMap.delete(name);
  const delDef = { name, deleted: true, createdAt: new Date().toISOString() };
  delDef.sig = customToolSignature(delDef, customToolSecret(sk));
  await logAction(adminEmail, 'mcp_custom_tool_def', delDef, su, sk);

  return { success: true, name, message: `Custom MCP tool "${name}" deleted.` };
}

export async function mcpListCustomTools(su, sk) {
  const tools = await getActiveCustomTools(su, sk);
  return { count: tools.length, tools };
}

// Whether the caller's roles meet a custom tool's minRole (also used to filter tools/list).
export function customToolAllowed(toolDef, roles) {
  const roleRank = { superadmin: 4, admin: 3, reviewer: 2, developer: 2, authenticated: 1 };
  const requiredRank = roleRank[toolDef.minRole || 'admin'] || 3;
  let userRank = 1;
  if (roles.isSuperAdmin) userRank = 4;
  else if (roles.isAdmin) userRank = 3;
  else if (roles.isReviewer || roles.isDeveloper) userRank = 2;
  return userRank >= requiredRank;
}

export async function executeCustomTool(toolDef, params, auth, roles, su, sk, gt) {
  if (!customToolAllowed(toolDef, roles)) {
    throw err403(`Permission denied: Tool "${toolDef.name}" requires ${toolDef.minRole} role.`);
  }

  try {
    const fn = new Function('params', 'auth', 'su', 'gt', 'fetch', `
      return (async () => {
        ${toolDef.handler}
      })();
    `);
    const result = await fn(params, auth, su, gt, fetch);
    return { success: true, tool: toolDef.name, result };
  } catch (err) {
    throw new Error(`Execution error in custom tool "${toolDef.name}": ${err.message}`);
  }
}

// ═══════════════════════════════════════════════════════════════
// API KEY HANDLERS
// ═══════════════════════════════════════════════════════════════

// Tool definitions, in the order they appear in tools/list (see tools/index.js).
export function definitions() {
  return [
    { name: 'mcp_create_tool', description: 'Register a custom MCP tool at runtime (SuperAdmin only).', inputSchema: { type: 'object', properties: { name: { type: 'string', description: 'e.g. custom_quiz_parser' }, description: { type: 'string' }, inputSchema: { type: 'object', description: 'JSON Schema' }, handler: { type: 'string', description: 'JS code returning a result object' }, minRole: { type: 'string', enum: ['superadmin', 'admin', 'reviewer', 'developer', 'authenticated'] } }, required: ['name', 'description', 'handler'] } },
    { name: 'mcp_delete_tool', description: 'Delete a custom MCP tool (Admin only).', inputSchema: { type: 'object', properties: { name: { type: 'string' } }, required: ['name'] } },
    { name: 'mcp_list_custom_tools', description: 'List active custom MCP tools.', inputSchema: { type: 'object', properties: {} } },
  ];
}

// Handles this module's tool calls. Returns NOT_HANDLED when m is not one of them.
export async function route(m, params, ctx) {
  const { auth, roles, su, sk } = ctx;
  if (m === 'mcp_create_tool') {
    if (!roles.isSuperAdmin) throw err403('SuperAdmin only to create custom MCP tools');
    return mcpCreateTool(params, auth.email, su, sk, roles);
  }
  if (m === 'mcp_delete_tool') {
    if (!roles.isAdmin) throw err403('Admin or SuperAdmin only to delete custom MCP tools');
    return mcpDeleteTool(params, auth.email, su, sk);
  }
  if (m === 'mcp_list_custom_tools') {
    return mcpListCustomTools(su, sk);
  }
  return NOT_HANDLED;
}
