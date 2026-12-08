// Lite-profile meta-tools (search_tools, describe_tool, call_tool) and the server instructions
// sent in the initialize result. Meta-tools only ever see the tools the caller's role may use.

import { callableToolsFor, getToolDef, META_TOOL_NAMES } from './catalog.js';
import { canSeeTool } from './tools/annotations.js';
import { err400, err403 } from './validate.js';

export { META_TOOL_NAMES };

// Short usage guide for MCP clients (initialize.result.instructions). Keep well under 4096 chars.
export const SERVER_INSTRUCTIONS = [
  'MR-CAPSULES: medical-school learning content (HTML modules in a GitHub repo), Kanban tasks, divisions, contribution points and the DoctorTablet note vault.',
  'Saving tokens:',
  '- Connect to /api/mcp?profile=lite to load only search_tools (find tools by keyword), describe_tool (input schemas) and call_tool (run any tool you may use), plus content_search, content_get and content_list.',
  '- tools/list only shows tools your role can use. Results are compact JSON.',
  '- Prefer batch tools: content_commit (many uploads/renames/deletes in one commit), content_get_many (read several files), tasks_review_batch (approve/reject many tasks), tasks_create_batch, users_create_batch, contributions_award_batch.',
  '- Locate files with content_search or content_tree before content_get; content_get format "metadata" or "smart" is far smaller than "raw".',
  'Content paths: content/<semester>/<module>/<CATEGORY>_<Title>.html. The category is the file-name text before the first underscore (e.g. CBT, IDENT, LECTURE). Cover images live in cover/.',
  'Custom tools ([Custom Tool]) chain built-in tools and run with your permissions.',
  'Uploads: content_upload for small files (contentBase64 or contentGzipBase64); upload_init, upload_chunk, upload_commit for large ones.',
  'DoctorTablet notes (doctortablet_save_note): map the source structure and concept hierarchy first; write dense clinical reasoning with real cases and exam traps, not a slide transcript; use GitHub callouts ([!NOTE], [!TIP], [!WARNING]), tables, Mermaid diagrams and LaTeX ($...$); set author to the signed-in user\'s full name without titles (no "dr.", "S.Ked").',
].join('\n');

const oneLine = desc => {
  const s = String(desc || '').split(/(?<=\.)\s/)[0];
  return s.length > 160 ? s.slice(0, 157) + '...' : s;
};

async function searchTools(params, roles, su, sk) {
  const tools = await callableToolsFor(roles, su, sk);
  const limit = Math.min(Math.max(parseInt(params.limit, 10) || 15, 1), 100);
  const terms = String(params.query || params.search || '').toLowerCase().split(/[\s,_.\-/]+/).filter(Boolean);
  let matches;
  if (!terms.length) {
    matches = tools;
  } else {
    matches = tools
      .map((t, i) => {
        const name = t.name.toLowerCase().replace(/_/g, ' ');
        const desc = String(t.description || '').toLowerCase();
        let score = 0;
        for (const term of terms) score += (name.includes(term) ? 3 : 0) + (desc.includes(term) ? 1 : 0);
        return { t, i, score };
      })
      .filter(x => x.score > 0)
      .sort((a, b) => b.score - a.score || a.i - b.i)
      .map(x => x.t);
  }
  return {
    total: matches.length,
    tools: matches.slice(0, limit).map(t => ({ name: t.name, description: oneLine(t.description) }))
  };
}

async function describeTool(params, roles, su, sk) {
  let names = Array.isArray(params.names) ? params.names : [];
  if (params.name) names = [params.name, ...names];
  names = [...new Set(names.map(n => String(n).replace(/\./g, '_').trim()).filter(Boolean))];
  if (!names.length) throw err400('Missing params.names (or params.name)');
  if (names.length > 20) throw err400('params.names accepts at most 20 tool names');
  const byName = new Map((await callableToolsFor(roles, su, sk)).map(t => [t.name, t]));
  const tools = [], unknown = [];
  for (const n of names) {
    const t = byName.get(n);
    if (t) tools.push(t); else unknown.push(n);
  }
  return unknown.length ? { tools, unknown } : { tools };
}

// call_tool: refuses meta-tools and tools outside the caller's catalog, then hands the call to
// invoke(name, args), which runs the normal dispatch (argument validation + the tool's own role check).
async function callTool(params, roles, su, sk, invoke) {
  const name = String(params.name || params.tool || '').replace(/\./g, '_').trim();
  if (!name) throw err400('Missing params.name');
  if (META_TOOL_NAMES.has(name)) throw err400('call_tool cannot run a meta-tool');
  let args = params.arguments ?? params.args ?? {};
  if (typeof args === 'string') {
    try { args = JSON.parse(args); } catch (e) { throw err400('params.arguments must be a JSON object'); }
  }
  if (!args || typeof args !== 'object' || Array.isArray(args)) throw err400('params.arguments must be a JSON object');

  const staticDef = getToolDef(name);
  if (staticDef) {
    if (!canSeeTool(name, roles)) throw err403(`Tool not available to this account: ${name}`);
  } else {
    const callable = await callableToolsFor(roles, su, sk);
    if (!callable.some(t => t.name === name)) {
      throw err400(`Unknown tool or not available to this account: ${name}. Use search_tools to find tools.`);
    }
  }
  return invoke(name, { ...args });
}

export async function handleMetaTool(m, params, { roles, su, sk, invoke }) {
  if (m === 'search_tools') return searchTools(params, roles, su, sk);
  if (m === 'describe_tool') return describeTool(params, roles, su, sk);
  if (m === 'call_tool') return callTool(params, roles, su, sk, invoke);
  throw err400(`Unknown method: ${m}`);
}
