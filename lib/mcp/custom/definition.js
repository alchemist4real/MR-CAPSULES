// Custom MCP tool definitions: normalisation + validation, the step-tool denylist, derived
// annotations, role checks and argument coercion. A definition is pure data:
//   { name, description, inputSchema, steps: [{ id, tool, args, on_error, when, timeout_ms }], output, min_role, enabled }
// Every step calls a built-in tool through the normal dispatch path with the caller's own auth.

import { getToolDef, META_TOOL_NAMES } from '../catalog.js';
import { annotationsFor } from '../tools/annotations.js';
import { err400, err403 } from '../validate.js';
import { FORBIDDEN_KEYS, collectTemplatePaths } from './template.js';

export const MAX_STEPS = 10;
export const MAX_DEFINITION_BYTES = 32 * 1024;
export const MAX_ARGUMENT_BYTES = 2 * 1024 * 1024;
export const STEP_TIMEOUT_MS = 15000;
export const MIN_STEP_TIMEOUT_MS = 100;
export const ROLES = ['authenticated', 'admin', 'superadmin'];
const NAME_RE = /^[a-z][a-z0-9_]{2,63}$/;
const STEP_ID_RE = /^[a-z][a-z0-9_]{0,31}$/;
const PROP_RE = /^[A-Za-z_][A-Za-z0-9_]{0,63}$/;
const PROP_TYPES = new Set(['string', 'number', 'integer', 'boolean', 'array', 'object']);
const STEP_KEYS = new Set(['id', 'tool', 'args', 'arguments', 'on_error', 'onError', 'when', 'timeout_ms', 'timeoutMs']);

// Built-in tools a custom tool step may never call, with the reason shown to the author.
// Everything else that is a static built-in tool is allowed; the caller's own role checks still apply.
const DENY_GROUPS = [
  ['custom tool management (no self-modifying tools)', ['mcp_create_tool', 'mcp_delete_tool', 'mcp_list_custom_tools']],
  ['meta-tools (call built-in tools directly)', ['search_tools', 'describe_tool', 'call_tool']],
  ['writes to the server code repository', ['codebase_write_file', 'codebase_delete_file']],
  ['account and role changes', ['account_manager', 'users_create', 'users_create_batch', 'users_ban', 'users_reset_password', 'users_add_admin', 'users_remove_admin', 'users_delete', 'users_remove_device', 'users_block_device']],
  ['credential changes', ['apikeys_create', 'apikeys_revoke', 'oauth_tokens_revoke']],
  ['platform-wide admin operations', ['config_update', 'system_cleanup_guests']],
  ['multi-request chunked uploads (use content_upload or content_commit)', ['upload_init', 'upload_chunk', 'upload_commit', 'upload_status', 'upload_cancel']],
  ['tools that act on the calling agent\'s own sandbox', ['content_upload_from_agent_path', 'content_pull_to_sandbox']],
];
export const STEP_TOOL_DENYLIST = new Map(DENY_GROUPS.flatMap(([why, names]) => names.map(n => [n, why])));

// Names routed by built-in modules that are not in the tool catalog (aliases), and prefixes a
// module claims wholesale. A custom tool with one of these names could never be reached.
const RESERVED_NAMES = new Set(['account_manage', 'users_manage_account', 'account_create', 'users_batch_create', 'account_batch_create', 'contributions_batch_award', 'contributions_award_all']);
const RESERVED_PREFIXES = ['doctortablet_', 'mcp_'];

const normTool = n => String(n ?? '').trim().replace(/\./g, '_');
const isPlainObject = v => !!v && typeof v === 'object' && !Array.isArray(v);

function parseMaybeJson(v, what) {
  if (typeof v !== 'string') return v;
  const s = v.trim();
  if (!s) return undefined;
  try { return JSON.parse(s); } catch (e) { throw err400(`${what} must be JSON (got an unparseable string)`); }
}

// Why a step may not call tool, or null when it may.
export function stepToolProblem(tool) {
  if (STEP_TOOL_DENYLIST.has(tool)) return `"${tool}" cannot be used in a custom tool step (${STEP_TOOL_DENYLIST.get(tool)})`;
  if (META_TOOL_NAMES.has(tool)) return `"${tool}" cannot be used in a custom tool step (meta-tool)`;
  if (!getToolDef(tool)) return `"${tool}" is not a built-in tool (custom tools can only call built-in tools, not other custom tools)`;
  return null;
}

export function assertStepToolAllowed(tool) {
  const problem = stepToolProblem(tool);
  if (problem) throw err400(problem);
}

export function isBuiltinName(name) {
  return !!getToolDef(name) || META_TOOL_NAMES.has(name) || RESERVED_NAMES.has(name) || RESERVED_PREFIXES.some(p => name.startsWith(p));
}

function checkKeysDeep(v, where, depth = 0) {
  if (depth > 12) throw err400(`${where} is nested too deeply`);
  if (Array.isArray(v)) v.forEach((x, i) => checkKeysDeep(x, `${where}[${i}]`, depth + 1));
  else if (isPlainObject(v)) {
    for (const [k, x] of Object.entries(v)) {
      if (FORBIDDEN_KEYS.has(k)) throw err400(`Key "${k}" is not allowed in ${where}`);
      checkKeysDeep(x, `${where}.${k}`, depth + 1);
    }
  }
}

function normalizeInputSchema(raw) {
  let s = parseMaybeJson(raw, 'inputSchema');
  if (s === undefined || s === null) s = { type: 'object', properties: {} };
  if (!isPlainObject(s)) throw err400('inputSchema must be a JSON Schema object ({ "type": "object", "properties": {...} })');
  checkKeysDeep(s, 'inputSchema');
  if (s.type !== undefined && s.type !== 'object') throw err400('inputSchema.type must be "object"');
  const properties = s.properties === undefined ? {} : s.properties;
  if (!isPlainObject(properties)) throw err400('inputSchema.properties must be an object');
  for (const [k, p] of Object.entries(properties)) {
    if (!PROP_RE.test(k)) throw err400(`inputSchema property name "${k}" is invalid (letters, digits and _; max 64)`);
    if (!isPlainObject(p)) throw err400(`inputSchema.properties.${k} must be an object`);
    if (p.type !== undefined && !PROP_TYPES.has(p.type)) throw err400(`inputSchema.properties.${k}.type must be one of ${[...PROP_TYPES].join(', ')}`);
    if (p.enum !== undefined && !Array.isArray(p.enum)) throw err400(`inputSchema.properties.${k}.enum must be an array`);
  }
  const required = s.required === undefined ? [] : s.required;
  if (!Array.isArray(required) || required.some(r => typeof r !== 'string')) throw err400('inputSchema.required must be an array of property names');
  for (const r of required) if (!Object.prototype.hasOwnProperty.call(properties, r)) throw err400(`inputSchema.required names "${r}", which is not in inputSchema.properties`);
  const out = { ...s, type: 'object', properties };
  if (required.length) out.required = [...new Set(required)]; else delete out.required;
  return out;
}

function checkRefs(value, where, props, earlierIds) {
  for (const segs of collectTemplatePaths(value, where)) {
    if (segs[0] === 'params') {
      if (segs.length > 1 && !Object.prototype.hasOwnProperty.call(props, segs[1])) {
        throw err400(`${where} references {{params.${segs[1]}}}, which is not declared in inputSchema.properties`);
      }
    } else if (!earlierIds.has(segs[1])) {
      throw err400(`${where} references step "${segs[1]}", which is not an earlier step`);
    }
  }
}

// Normalises and validates a definition. Throws err400 with a message naming the problem.
export function normalizeDefinition(input) {
  let d = parseMaybeJson(input, 'definition');
  if (!isPlainObject(d)) throw err400('Custom tool definition must be an object');

  const name = String(d.name ?? '').trim().toLowerCase();
  if (!name) throw err400('Missing required parameter: params.name');
  if (!NAME_RE.test(name)) throw err400(`Invalid name "${name}": 3-64 chars, lowercase letters, digits and _, starting with a letter`);
  if (isBuiltinName(name)) throw err400(`Name "${name}" collides with a built-in tool or reserved prefix (mcp_, doctortablet_)`);

  const description = String(d.description ?? '').trim();
  if (!description) throw err400('Missing required parameter: params.description');
  if (description.length > 1000) throw err400('description is too long (max 1000 characters)');

  const inputSchema = normalizeInputSchema(d.inputSchema ?? d.input_schema);
  const props = inputSchema.properties;

  const rawSteps = parseMaybeJson(d.steps, 'steps');
  if (!Array.isArray(rawSteps) || rawSteps.length === 0) throw err400('Missing required parameter: params.steps (array of 1-10 steps)');
  if (rawSteps.length > MAX_STEPS) throw err400(`Too many steps (${rawSteps.length}); max ${MAX_STEPS}`);

  const ids = new Set();
  const steps = rawSteps.map((st, i) => {
    const where = `steps[${i}]`;
    if (!isPlainObject(st)) throw err400(`${where} must be an object`);
    for (const k of Object.keys(st)) if (!STEP_KEYS.has(k)) throw err400(`${where} has unknown field "${k}" (allowed: id, tool, args, on_error, when, timeout_ms)`);
    const id = String(st.id ?? `s${i + 1}`).trim();
    if (!STEP_ID_RE.test(id) || FORBIDDEN_KEYS.has(id)) throw err400(`${where}.id "${id}" is invalid (lowercase letters, digits and _, starting with a letter; max 32)`);
    if (ids.has(id)) throw err400(`Duplicate step id "${id}"`);
    const tool = normTool(st.tool);
    if (!tool) throw err400(`${where}.tool is required`);
    const problem = stepToolProblem(tool);
    if (problem) throw err400(`${where}: ${problem}`);
    let args = parseMaybeJson(st.args ?? st.arguments, `${where}.args`);
    if (args === undefined || args === null) args = {};
    if (!isPlainObject(args)) throw err400(`${where}.args must be an object`);
    checkRefs(args, `${where}.args`, props, ids);
    const onError = st.on_error ?? st.onError ?? 'stop';
    if (onError !== 'stop' && onError !== 'continue') throw err400(`${where}.on_error must be "stop" or "continue"`);
    const step = { id, tool, args, on_error: onError };
    if (st.when !== undefined && st.when !== null) {
      if (typeof st.when !== 'string' && typeof st.when !== 'boolean') throw err400(`${where}.when must be a template string such as "{{params.flag}}"`);
      const when = String(st.when);
      checkRefs(when, `${where}.when`, props, ids);
      step.when = when;
    }
    const t = st.timeout_ms ?? st.timeoutMs;
    if (t !== undefined && t !== null) {
      const n = Number(t);
      if (!Number.isInteger(n) || n < MIN_STEP_TIMEOUT_MS || n > STEP_TIMEOUT_MS) throw err400(`${where}.timeout_ms must be an integer between ${MIN_STEP_TIMEOUT_MS} and ${STEP_TIMEOUT_MS}`);
      step.timeout_ms = n;
    }
    ids.add(id);
    return step;
  });

  // output: any JSON value; a string is a template unless it is a JSON object/array in a string.
  let output = d.output;
  if (typeof output === 'string') {
    const s = output.trim();
    if (s.startsWith('{') || s.startsWith('[')) { try { output = JSON.parse(s); } catch (e) { /* keep the string */ } }
  }
  if (output === undefined) output = null;
  if (output !== null) checkRefs(output, 'output', props, ids);

  let minRole = String(d.min_role ?? d.minRole ?? 'admin').trim().toLowerCase();
  // Tools saved before team roles were removed now need an admin.
  if (minRole === 'developer' || minRole === 'reviewer') minRole = 'admin';
  if (!ROLES.includes(minRole)) throw err400(`min_role must be one of ${ROLES.join(', ')}`);

  let enabled = d.enabled ?? true;
  if (enabled === 'true') enabled = true; else if (enabled === 'false') enabled = false;
  if (typeof enabled !== 'boolean') throw err400('enabled must be a boolean');

  const def = { name, description, inputSchema, steps, output, min_role: minRole, enabled };
  const bytes = Buffer.byteLength(JSON.stringify(def));
  if (bytes > MAX_DEFINITION_BYTES) throw err400(`Definition too large (${bytes} bytes; max ${MAX_DEFINITION_BYTES})`);
  return def;
}

// Annotation hints derived from the steps: read-only only if every step is, destructive if any is.
export function deriveAnnotations(def) {
  const hints = def.steps.map(s => annotationsFor(s.tool));
  return {
    readOnlyHint: hints.every(h => h.readOnlyHint === true),
    destructiveHint: hints.some(h => h.destructiveHint === true),
    idempotentHint: hints.every(h => h.idempotentHint === true),
    openWorldHint: hints.some(h => h.openWorldHint === true),
  };
}

const ROLE_RANK = { superadmin: 3, admin: 2, authenticated: 1 };

// Whether the caller's roles meet a custom tool's min_role (also used to filter tools/list).
export function customToolAllowed(def, roles) {
  const r = roles || {};
  const requiredRank = ROLE_RANK[def.min_role || def.minRole || 'admin'] || 2;
  let userRank = 1;
  if (r.isSuperAdmin) userRank = 3;
  else if (r.isAdmin) userRank = 2;
  return userRank >= requiredRank;
}

export function assertCustomToolAllowed(def, roles) {
  if (!customToolAllowed(def, roles)) throw err403(`Permission denied: custom tool "${def.name}" requires the ${def.min_role} role`);
}

const BOOL_STRINGS = { true: true, false: false, '1': true, '0': false, yes: true, no: false };

function coerceValue(v, ps, key) {
  const type = ps.type;
  if (type === 'number' || type === 'integer') {
    const n = typeof v === 'number' ? v : (typeof v === 'string' && v.trim() !== '' ? Number(v.trim()) : NaN);
    if (!Number.isFinite(n)) throw err400(`Invalid type for params.${key}: expected ${type}`);
    if (type === 'integer' && !Number.isInteger(n)) throw err400(`Invalid type for params.${key}: expected integer`);
    return n;
  }
  if (type === 'boolean') {
    if (typeof v === 'boolean') return v;
    const b = BOOL_STRINGS[String(v).trim().toLowerCase()];
    if (b === undefined) throw err400(`Invalid type for params.${key}: expected boolean`);
    return b;
  }
  if (type === 'string') {
    if (typeof v === 'string') return v;
    if (typeof v === 'number' || typeof v === 'boolean') return String(v);
    throw err400(`Invalid type for params.${key}: expected string`);
  }
  if (type === 'array') {
    if (typeof v === 'string' && v.trim().startsWith('[')) { try { v = JSON.parse(v); } catch (e) { /* fall through */ } }
    if (!Array.isArray(v)) throw err400(`Invalid type for params.${key}: expected array`);
    return v;
  }
  if (type === 'object') {
    if (typeof v === 'string' && v.trim().startsWith('{')) { try { v = JSON.parse(v); } catch (e) { /* fall through */ } }
    if (!isPlainObject(v)) throw err400(`Invalid type for params.${key}: expected object`);
    checkKeysDeep(v, `params.${key}`);
    return v;
  }
  return v;
}

// Arguments for a run: object or JSON string; coerced per inputSchema, defaults applied, required
// fields checked, undeclared fields dropped.
export function coerceArguments(def, raw) {
  let a = raw;
  if (typeof a === 'string') {
    const s = a.trim();
    if (!s) a = {};
    else { try { a = JSON.parse(s); } catch (e) { throw err400('Arguments must be a JSON object (or a JSON string of one)'); } }
  }
  if (a === null || a === undefined) a = {};
  if (!isPlainObject(a)) throw err400('Arguments must be a JSON object (or a JSON string of one)');
  let size = 0;
  try { size = Buffer.byteLength(JSON.stringify(a)); } catch (e) { throw err400('Arguments are not serialisable'); }
  if (size > MAX_ARGUMENT_BYTES) throw err400(`Arguments too large (${size} bytes; max ${MAX_ARGUMENT_BYTES})`);

  const props = def.inputSchema?.properties || {};
  const out = {};
  for (const [key, ps] of Object.entries(props)) {
    let v = Object.prototype.hasOwnProperty.call(a, key) ? a[key] : undefined;
    const empty = v === undefined || v === null || (v === '' && ps.type !== 'string');
    if (empty) {
      if (ps.default === undefined) continue;
      v = structuredClone(ps.default);
    }
    v = coerceValue(v, ps, key);
    if (Array.isArray(ps.enum) && !ps.enum.includes(v)) throw err400(`Invalid value for params.${key}: must be one of [${ps.enum.join(', ')}]`);
    out[key] = v;
  }
  for (const key of def.inputSchema?.required || []) {
    if (out[key] === undefined || out[key] === null || out[key] === '') {
      throw err400(`Missing required parameter: params.${key} (custom tool "${def.name}")`);
    }
  }
  return out;
}
