// Tool catalog for tools/list and the lite-profile meta-tools.
// Builds the annotated, role-filtered tool list once per (profile, roles) combination and keeps it
// in a module-level memo; also serves single tool definitions to argument validation.

import { getMcpToolsList, TOOL_MODULES } from './tools/index.js';
import { annotationsFor, canSeeTool, rolesKey } from './tools/annotations.js';
import { loadActiveCustomTools, customToolAllowed } from './tools/custom.js';
import { deriveAnnotations } from './custom/definition.js';

// Meta-tools offered by the lite profile (/api/mcp?profile=lite). Handlers live in lib/mcp/meta.js.
export const META_TOOL_DEFS = [
  { name: 'search_tools', description: 'Find tools you can use by keyword (matches names and descriptions). Returns names and one-line descriptions; use describe_tool for input schemas and call_tool to run one.', inputSchema: { type: 'object', properties: { query: { type: 'string', description: 'Keywords, e.g. "upload", "task approve". Empty lists every tool.' }, limit: { type: 'number', description: 'Max results (default 15, max 100)' } } } },
  { name: 'describe_tool', description: 'Get the full description, input schema and annotations of one or more tools.', inputSchema: { type: 'object', properties: { names: { type: 'array', items: { type: 'string' }, description: 'Tool names (max 20)' }, name: { type: 'string', description: 'A single tool name' } } } },
  { name: 'call_tool', description: 'Run a tool you are allowed to use, with the same permission checks and validation as calling it directly.', inputSchema: { type: 'object', properties: { name: { type: 'string', description: 'Tool name from search_tools' }, arguments: { type: 'object', description: 'Arguments matching the tool inputSchema' } }, required: ['name'] } },
];
export const META_TOOL_NAMES = new Set(META_TOOL_DEFS.map(d => d.name));

// Core read tools listed next to the meta-tools in the lite profile.
export const LITE_CORE_TOOLS = ['content_search', 'content_get', 'content_list'];

const ALWAYS_LOAD_META = { 'anthropic/alwaysLoad': true };

const normName = n => String(n || '').replace(/\./g, '_');

// All static tool definitions in a fixed order: the registry order of getMcpToolsList(), then any
// definition a module exports that the registry order does not name yet (sorted by module order).
let staticDefs = null;
function allStaticDefs() {
  if (staticDefs) return staticDefs;
  const ordered = getMcpToolsList();
  const seen = new Set(ordered.map(d => d.name));
  const extras = [];
  for (const mod of TOOL_MODULES) {
    for (const def of mod.definitions()) {
      if (!seen.has(def.name)) { seen.add(def.name); extras.push(def); }
    }
  }
  staticDefs = [...ordered, ...extras].map(d => ({ ...d, name: normName(d.name) }));
  return staticDefs;
}

let defsByName = null;
// Static or meta tool definition by (normalised) name, or undefined. Cached for the process.
export function getToolDef(name) {
  if (!defsByName) {
    defsByName = new Map();
    for (const d of allStaticDefs()) defsByName.set(d.name, d);
    for (const d of META_TOOL_DEFS) defsByName.set(d.name, d);
  }
  return defsByName.get(normName(name));
}

function listEntry(def, extraMeta) {
  const entry = { name: def.name, description: def.description, inputSchema: def.inputSchema || { type: 'object', properties: {} }, annotations: annotationsFor(def.name) };
  if (extraMeta) entry._meta = extraMeta;
  return entry;
}

// Static part of tools/list for one caller, memoised per profile and role flags.
const listMemo = new Map();
export function staticToolsFor(roles, profile = 'full') {
  const key = `${profile}:${rolesKey(roles)}`;
  let list = listMemo.get(key);
  if (list) return list;
  if (profile === 'lite') {
    list = [
      ...META_TOOL_DEFS.map(d => listEntry(d, ALWAYS_LOAD_META)),
      ...LITE_CORE_TOOLS.map(n => getToolDef(n)).filter(d => d && canSeeTool(d.name, roles)).map(d => listEntry(d)),
    ];
  } else {
    list = allStaticDefs().filter(d => canSeeTool(d.name, roles)).map(d => listEntry(d));
  }
  listMemo.set(key, list);
  return list;
}

// Custom tools (lib/mcp/custom/) the caller's role may run, with annotations derived from their steps.
// Never throws: storage problems are logged and yield no custom tools.
export async function customToolsFor(roles, su, sk) {
  try {
    return (await loadActiveCustomTools(su, sk))
      .filter(ct => customToolAllowed(ct, roles || {}))
      .map(ct => ({
        name: ct.name,
        description: `[Custom Tool] ${ct.description}`,
        inputSchema: ct.inputSchema || { type: 'object', properties: {} },
        annotations: deriveAnnotations(ct)
      }));
  } catch (e) {
    console.error(`[mcp_custom_tools] listing failed: ${e && e.message ? e.message : e}`);
    return [];
  }
}

// tools/list result for a caller. Lite lists only meta-tools + core reads; custom tools are found via search_tools.
export async function listToolsForCaller(roles, profile, su, sk) {
  const base = staticToolsFor(roles, profile);
  if (profile === 'lite') return base;
  return [...base, ...(await customToolsFor(roles, su, sk))];
}

// Every tool the caller may call (full catalog, no meta-tools), for search_tools / describe_tool / call_tool.
export async function callableToolsFor(roles, su, sk) {
  return [...staticToolsFor(roles, 'full'), ...(await customToolsFor(roles, su, sk))];
}
