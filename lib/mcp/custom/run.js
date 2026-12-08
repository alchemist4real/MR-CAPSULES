// Runs a custom MCP tool: a fixed list of built-in tool calls made through the normal dispatch path
// (invoke) with the caller's own auth and roles. No code from the definition is ever executed.

import { annotationsFor } from '../tools/annotations.js';
import { assertCustomToolAllowed, assertStepToolAllowed, coerceArguments, STEP_TIMEOUT_MS } from './definition.js';
import { isTruthy, renderTemplate } from './template.js';

// Whole run budget: well under the Vercel function limit, leaving room for auth and the response.
export const TOTAL_TIMEOUT_MS = 25000;
const ERROR_MAX = 300;

const short = s => { const t = String(s ?? 'error'); return t.length > ERROR_MAX ? t.slice(0, ERROR_MAX - 3) + '...' : t; };
const statusErr = (status, msg) => { const e = new Error(msg); e.statusCode = status; return e; };

function withTimeout(promise, ms, label) {
  let timer;
  const timeout = new Promise((_, reject) => {
    timer = setTimeout(() => reject(statusErr(504, `${label} timed out after ${ms} ms`)), ms);
  });
  return Promise.race([promise, timeout]).finally(() => clearTimeout(timer));
}

// def: normalised definition (+version). rawArgs: object or JSON string.
// opts.invoke(tool, args): runs a built-in tool with the caller's auth (lib/mcp/dispatch.js).
// opts.readOnlyOnly: run only steps whose tool is read-only (dry runs); others are skipped.
// Returns { success, tool, version, steps: [{ id, ok, ms, skipped?, error? }], result }.
// A failing step with on_error "stop" throws, keeping the step's status code and listing the trace.
export async function runCustomTool(def, rawArgs, { roles, invoke, readOnlyOnly = false, totalTimeoutMs = TOTAL_TIMEOUT_MS }) {
  assertCustomToolAllowed(def, roles);
  const params = coerceArguments(def, rawArgs);
  const ctx = { params, steps: Object.create(null) };
  const trace = [];
  const deadline = performance.now() + totalTimeoutMs;
  let last = null;

  for (const step of def.steps) {
    const t0 = performance.now();
    if (step.when !== undefined && !isTruthy(renderTemplate(step.when, ctx))) {
      ctx.steps[step.id] = { ok: true, skipped: true, result: null };
      trace.push({ id: step.id, ok: true, ms: 0, skipped: 'when' });
      continue;
    }
    if (readOnlyOnly && annotationsFor(step.tool).readOnlyHint !== true) {
      ctx.steps[step.id] = { ok: true, skipped: true, result: null };
      trace.push({ id: step.id, ok: true, ms: 0, skipped: 'not read-only (dry run)' });
      continue;
    }
    try {
      assertStepToolAllowed(step.tool);
      const remaining = Math.floor(deadline - t0);
      if (remaining <= 0) throw statusErr(504, `custom tool time budget (${totalTimeoutMs} ms) exhausted`);
      const limit = Math.min(step.timeout_ms || STEP_TIMEOUT_MS, remaining);
      const args = renderTemplate(step.args, ctx);
      const result = await withTimeout(Promise.resolve().then(() => invoke(step.tool, args)), limit, `step "${step.id}" (${step.tool})`);
      ctx.steps[step.id] = { ok: true, result: result === undefined ? null : result };
      trace.push({ id: step.id, ok: true, ms: Math.round(performance.now() - t0) });
      last = ctx.steps[step.id].result;
    } catch (e) {
      const error = short(e && e.message);
      ctx.steps[step.id] = { ok: false, error, result: null };
      trace.push({ id: step.id, ok: false, ms: Math.round(performance.now() - t0), error });
      if (step.on_error !== 'continue') {
        throw statusErr((e && e.statusCode) || 500,
          `Custom tool "${def.name}" v${def.version || 1} failed at step "${step.id}" (${step.tool}): ${error} | steps: ${JSON.stringify(trace)}`);
      }
    }
  }

  const result = def.output !== null && def.output !== undefined ? renderTemplate(def.output, ctx) : last;
  return { success: !trace.some(s => !s.ok), tool: def.name, version: def.version || 1, steps: trace, result: result === undefined ? null : result };
}
