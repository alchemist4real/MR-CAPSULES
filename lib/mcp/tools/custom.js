// Custom MCP tools: superadmin-defined declarative pipelines of built-in tools.
// Definitions live in public.mcp_custom_tools (lib/mcp/custom/store.js); validation and templating in
// lib/mcp/custom/definition.js and template.js; execution in lib/mcp/custom/run.js. Steps run through
// the normal dispatch path with the caller's own auth and roles, so a custom tool can never do more
// than its caller could do directly.

import { NOT_HANDLED, logAction } from '../common.js';
import { err400, err403 } from '../validate.js';
import { normalizeDefinition, deriveAnnotations, customToolAllowed, ROLES, MAX_STEPS } from '../custom/definition.js';
import { runCustomTool } from '../custom/run.js';
import {
  loadActiveCustomTools, findCustomTool, invalidateCustomToolCache, rowToDefinition, definitionToRow,
  getToolRow, listToolRows, insertToolRow, updateToolRow, deleteToolRow
} from '../custom/store.js';

export { customToolAllowed, loadActiveCustomTools, findCustomTool };

// Runs a stored custom tool for the caller. invoke(tool, args) dispatches one built-in tool call.
export function executeCustomTool(def, params, { roles, invoke }) {
  return runCustomTool(def, params, { roles, invoke });
}

const statusErr = (status, msg) => { const e = new Error(msg); e.statusCode = status; return e; };
const asBool = v => v === true || v === 'true' || v === 1 || v === '1';

// Key-sorted JSON, so jsonb's key reordering does not count as a change.
function canonical(v) {
  if (Array.isArray(v)) return `[${v.map(canonical).join(',')}]`;
  if (v && typeof v === 'object') return `{${Object.keys(v).sort().map(k => `${JSON.stringify(k)}:${canonical(v[k])}`).join(',')}}`;
  return JSON.stringify(v === undefined ? null : v);
}

const CONTROL_KEYS = new Set(['definition', 'dry_run', 'dryRun', 'sample_params', 'sampleParams']);

// The definition from params: separate fields, or params.definition (object or JSON string), with
// separate fields taking precedence.
function definitionInput(params) {
  let base = {};
  if (params.definition !== undefined && params.definition !== null && params.definition !== '') {
    base = params.definition;
    if (typeof base === 'string') {
      try { base = JSON.parse(base); } catch (e) { throw err400('params.definition must be a JSON object (or a JSON string of one)'); }
    }
    if (!base || typeof base !== 'object' || Array.isArray(base)) throw err400('params.definition must be a JSON object');
  }
  const fields = {};
  for (const [k, v] of Object.entries(params)) if (!CONTROL_KEYS.has(k) && v !== undefined) fields[k] = v;
  return { ...base, ...fields };
}

async function saveDefinition(def, email, su, sk) {
  const row = definitionToRow(def);
  for (let attempt = 0; attempt < 3; attempt++) {
    const existing = await getToolRow(su, sk, def.name);
    if (!existing) {
      const inserted = await insertToolRow(su, sk, { ...row, version: 1, created_by: email || null });
      if (inserted) return { created: true, changed: true, version: inserted.version || 1 };
      continue;
    }
    const before = { description: existing.description, input_schema: existing.input_schema, steps: existing.steps, output: existing.output ?? null, min_role: existing.min_role, enabled: existing.enabled };
    const after = { description: row.description, input_schema: row.input_schema, steps: row.steps, output: row.output, min_role: row.min_role, enabled: row.enabled };
    if (canonical(before) === canonical(after)) return { created: false, changed: false, version: existing.version || 1 };
    const version = (existing.version || 1) + 1;
    const updated = await updateToolRow(su, sk, def.name, existing.version || 1, { ...row, version, updated_at: new Date().toISOString() });
    if (updated) return { created: false, changed: true, version: updated.version || version };
  }
  throw statusErr(409, `Custom tool "${def.name}" is being changed concurrently; retry`);
}

async function mcpCreateTool(params, ctx) {
  const { auth, roles, su, sk } = ctx;
  const def = normalizeDefinition(definitionInput(params));
  const annotations = deriveAnnotations(def);

  if (asBool(params.dry_run ?? params.dryRun)) {
    const out = { success: true, dry_run: true, saved: false, definition: def, annotations };
    const sample = params.sample_params ?? params.sampleParams;
    if (sample !== undefined && sample !== null) {
      try {
        out.sample_run = await runCustomTool({ ...def, version: 0 }, sample, { roles, invoke: ctx.invoke, readOnlyOnly: true });
      } catch (e) {
        out.sample_run = { success: false, error: e.message };
      }
    }
    return out;
  }

  const saved = await saveDefinition(def, auth.email, su, sk);
  invalidateCustomToolCache();
  if (saved.changed) await logAction(auth.email, 'mcp_custom_tool_save', { name: def.name, version: saved.version, created: saved.created }, su, sk);
  return {
    success: true, name: def.name, version: saved.version, created: saved.created, changed: saved.changed, annotations,
    message: saved.changed ? `Custom tool "${def.name}" saved (version ${saved.version}).` : `Custom tool "${def.name}" is unchanged (version ${saved.version}).`
  };
}

async function mcpDeleteTool(params, ctx) {
  const { auth, su, sk } = ctx;
  const name = String(params.name ?? '').trim().toLowerCase();
  if (!name) throw err400('Missing required parameter: params.name');
  const removed = await deleteToolRow(su, sk, name);
  invalidateCustomToolCache();
  if (removed) await logAction(auth.email, 'mcp_custom_tool_delete', { name }, su, sk);
  return { success: true, name, existed: removed > 0 };
}

function fullEntry(row) {
  try {
    const def = rowToDefinition(row);
    return { ...def, annotations: deriveAnnotations(def), valid: true };
  } catch (e) {
    return { name: row.name, description: row.description, min_role: row.min_role, enabled: row.enabled, version: row.version, valid: false, error: e.message };
  }
}

function summaryEntry(row) {
  const e = fullEntry(row);
  if (!e.valid) return e;
  return { name: e.name, description: e.description, min_role: e.min_role, enabled: e.enabled, version: e.version, steps: e.steps.map(s => s.tool), readOnly: e.annotations.readOnlyHint, updated_at: e.updated_at };
}

async function mcpListCustomTools(params, ctx) {
  const { su, sk } = ctx;
  if (params.name) {
    const row = await getToolRow(su, sk, String(params.name).trim().toLowerCase());
    return row ? { count: 1, tools: [fullEntry(row)] } : { count: 0, tools: [] };
  }
  const rows = await listToolRows(su, sk);
  const tools = rows.map(asBool(params.verbose) ? fullEntry : summaryEntry);
  return { count: tools.length, tools };
}

const STEP_SCHEMA = {
  type: 'object',
  properties: {
    id: { type: 'string', description: 'Unique step id, e.g. find' },
    tool: { type: 'string', description: 'Built-in tool name, e.g. content_search' },
    args: { type: 'object', description: 'Arguments; strings may use {{params.x}} or {{steps.<earlier id>.result.path}}' },
    on_error: { type: 'string', enum: ['stop', 'continue'] },
    when: { type: 'string', description: 'Run only if this template is truthy, e.g. {{params.full}}' },
    timeout_ms: { type: 'number', description: '100-15000 (default 15000)' }
  },
  required: ['tool']
};

// Tool definitions, in the order they appear in tools/list (see tools/index.js).
export function definitions() {
  return [
    { name: 'mcp_create_tool', description: `Create or update a custom tool: a fixed pipeline of up to ${MAX_STEPS} built-in tool calls whose args use data templates ({{params.x}}, {{steps.<id>.result.path}}). It runs with the caller's own permissions. Upserts by name (unchanged definition = no-op); dry_run validates without saving. SuperAdmin only.`, inputSchema: { type: 'object', properties: {
      name: { type: 'string', description: 'e.g. find_and_read (lowercase, digits, _)' },
      description: { type: 'string' },
      inputSchema: { type: 'object', description: 'JSON Schema of the tool arguments ({ type: "object", properties, required })' },
      steps: { type: 'array', items: STEP_SCHEMA, description: `1-${MAX_STEPS} steps run in order` },
      output: { description: 'Optional result template (object or string); default is the last step result' },
      min_role: { type: 'string', enum: ROLES, description: 'Lowest role that may run it (default admin)' },
      enabled: { type: 'boolean' },
      dry_run: { type: 'boolean', description: 'Validate and return the normalised definition without saving' },
      sample_params: { type: 'object', description: 'With dry_run: run the read-only steps with these arguments' },
      definition: { description: 'Alternative: the whole definition as an object or JSON string' }
    } } },
    { name: 'mcp_delete_tool', description: 'Delete a custom tool by name (SuperAdmin only). Deleting a missing tool succeeds with existed:false.', inputSchema: { type: 'object', properties: { name: { type: 'string' } }, required: ['name'] } },
    { name: 'mcp_list_custom_tools', description: 'List custom tools with version, role and step tools (Admin only). Pass name or verbose:true for full definitions.', inputSchema: { type: 'object', properties: { name: { type: 'string', description: 'One tool, full definition' }, verbose: { type: 'boolean', description: 'Full definitions for all tools' } } } },
  ];
}

// Handles this module's tool calls. Returns NOT_HANDLED when m is not one of them.
export async function route(m, params, ctx) {
  const { roles } = ctx;
  if (m === 'mcp_create_tool') {
    if (!roles.isSuperAdmin) throw err403('SuperAdmin only to create or update custom MCP tools');
    return mcpCreateTool(params, ctx);
  }
  if (m === 'mcp_delete_tool') {
    if (!roles.isSuperAdmin) throw err403('SuperAdmin only to delete custom MCP tools');
    return mcpDeleteTool(params, ctx);
  }
  if (m === 'mcp_list_custom_tools') {
    if (!roles.isAdmin && !roles.isSuperAdmin) throw err403('Admin only to list custom MCP tools');
    return mcpListCustomTools(params, ctx);
  }
  return NOT_HANDLED;
}
