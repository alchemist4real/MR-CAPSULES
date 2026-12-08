// MCP method dispatch: argument validation, per-domain routing, custom tool fallback.

import { resolveContentMount } from '../mount.js';
import { TOOL_MODULES } from './tools/index.js';
import { getToolDef } from './catalog.js';
import { handleMetaTool, META_TOOL_NAMES } from './meta.js';
import { err400 } from './validate.js';
import { NOT_HANDLED } from './common.js';
import { findCustomTool, executeCustomTool } from './tools/custom.js';

// Arguments sent as a JSON string (some sandboxes and agent frameworks stringify them) become an object.
export function parseArguments(params) {
  if (typeof params === 'string') {
    const s = params.trim();
    if (!s) return {};
    try { return JSON.parse(s); } catch (e) { throw err400('Invalid params format: must be a JSON object (or a JSON string of one)'); }
  }
  return params;
}

export function validateToolArguments(method, params) {
  if (params === null || params === undefined) {
    params = {};
  }
  if (typeof params !== 'object') {
    throw err400('Invalid params format: must be a JSON object');
  }

  const m = (method || '').replace(/\./g, '_');
  const toolDef = getToolDef(m);

  if (!toolDef || !toolDef.inputSchema) return;

  const schema = toolDef.inputSchema;
  const required = schema.required || [];
  const props = schema.properties || {};

  for (const reqField of required) {
    if (params[reqField] === undefined || params[reqField] === null || params[reqField] === '') {
      throw err400(`Missing required parameter: params.${reqField}`);
    }
  }

  for (const [key, val] of Object.entries(params)) {
    if (val === undefined || val === null || val === '') continue;
    const propSchema = props[key];
    if (!propSchema) continue;

    if (propSchema.type === 'string') {
      if (typeof val !== 'string') throw err400(`Invalid type for params.${key}: expected string`);
      const isLargePayload = key.toLowerCase().includes('base64') || key.toLowerCase().includes('content');
      const maxLen = isLargePayload ? 5242880 : 20000;
      if (val.length > maxLen) throw err400(`Parameter params.${key} exceeds maximum allowed length`);
    } else if (propSchema.type === 'number') {
      const numVal = Number(val);
      if (Number.isNaN(numVal)) throw err400(`Invalid type for params.${key}: expected number`);
      params[key] = numVal;
    } else if (propSchema.type === 'boolean') {
      if (val === 'true' || val === 'false') params[key] = val === 'true';
      else if (typeof val !== 'boolean') throw err400(`Invalid type for params.${key}: expected boolean`);
    } else if (propSchema.type === 'array') {
      if (typeof val === 'string' && val.trim().startsWith('[')) {
        try { params[key] = JSON.parse(val); } catch (e) { /* reported below */ }
      }
      if (!Array.isArray(params[key])) throw err400(`Invalid type for params.${key}: expected array`);
      if (key === 'paths' && params[key].length > 20) throw err400(`Parameter params.${key} exceeds maximum limit of 20 items per request`);
    }

    if (propSchema.enum && !propSchema.enum.includes(val)) {
      throw err400(`Invalid value for params.${key}: must be one of [${propSchema.enum.join(', ')}]`);
    }
  }

  if (m === 'upload_init') {
    if (!Number.isInteger(params.totalChunks) || params.totalChunks < 1 || params.totalChunks > 500) {
      throw err400('params.totalChunks must be an integer between 1 and 500');
    }
  }
}

// Routes a tool call to the owning tool module. Tool names have dots normalised to underscores.
// opts.inCustomTool: set for calls made by a custom tool step; such calls never reach a custom tool.
export async function routeMethod(method, params, auth, roles, cfg, opts = {}) {
  const { SUPABASE_URL: su, SB_SERVICE_KEY: sk, GITHUB_TOKEN: gt, GH_OWNER: go, GH_CODEBASE_REPO: gcr = 'MR-CAPSULES', MAX_KEYS_PER_USER: maxKeys, SUPERADMIN_EMAIL } = cfg;

  params = parseArguments(params);
  validateToolArguments(method, params);

  const m = (method || '').replace(/\./g, '_');

  // Content mount, resolved at most once per request and only when a content tool needs it
  let mountPromise = null;
  const contentMount = () => mountPromise || (mountPromise = resolveContentMount(su, sk));
  // invoke: dispatches a built-in tool call as a custom tool step, with this caller's auth and roles.
  const invoke = (name, args) => routeMethod(name, args, auth, roles, cfg, { inCustomTool: true });
  const ctx = { auth, roles, cfg, su, sk, gt, go, gcr, maxKeys, SUPERADMIN_EMAIL, contentMount, invoke };

  // Lite-profile meta-tools; call_tool re-enters routeMethod so the target tool gets the same checks.
  if (META_TOOL_NAMES.has(m)) {
    if (opts.inCustomTool) throw err400(`Custom tool steps cannot call meta-tools: ${m}`);
    return handleMetaTool(m, params, { roles, su, sk, invoke: (name, args) => routeMethod(name, args, auth, roles, cfg) });
  }

  for (const mod of TOOL_MODULES) {
    const result = await mod.route(m, params, ctx);
    if (result !== NOT_HANDLED) return result;
  }

  // Custom tools (declarative pipelines of built-in tools). Steps may not call custom tools.
  if (!opts.inCustomTool) {
    const customTool = await findCustomTool(m, su, sk);
    if (customTool) return executeCustomTool(customTool, params, { roles, invoke });
  }

  throw err400(`Unknown method: ${method}`);
}
