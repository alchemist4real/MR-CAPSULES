// Data-only templates for custom MCP tools: "{{params.x}}", "{{steps.s1.result.items.0.path}}".
// A template is a dotted path into { params, steps }; there are no expressions, operators or calls.
// A string that is exactly one template keeps the referenced value's type; templates embedded in a
// longer string are stringified. Missing paths render as null. Only own properties are read, and the
// keys __proto__, constructor and prototype are rejected everywhere (paths and object keys).

import { err400 } from '../validate.js';

export const FORBIDDEN_KEYS = new Set(['__proto__', 'constructor', 'prototype']);
const TEMPLATE = /\{\{([^{}]*)\}\}/g;
const WHOLE = /^\{\{([^{}]*)\}\}$/;
const SEGMENT = /^[A-Za-z0-9_-]{1,64}$/;
const STEP_FIELDS = new Set(['result', 'ok', 'error', 'skipped']);
const MAX_DEPTH = 12;

// Parses one template body ("steps.find.result.0.path") into its path segments, or throws.
export function parseTemplatePath(body, where) {
  const expr = String(body).trim();
  const segs = expr.split('.');
  for (const s of segs) {
    if (!SEGMENT.test(s)) throw err400(`Invalid template "{{${expr}}}" in ${where}: use dotted names/indexes only (letters, digits, _ and -)`);
    if (FORBIDDEN_KEYS.has(s)) throw err400(`Invalid template "{{${expr}}}" in ${where}: "${s}" is not allowed`);
  }
  if (segs[0] === 'params') return segs;
  if (segs[0] === 'steps') {
    if (segs.length < 2) throw err400(`Invalid template "{{${expr}}}" in ${where}: name a step, e.g. {{steps.s1.result}}`);
    if (segs.length > 2 && !STEP_FIELDS.has(segs[2])) {
      throw err400(`Invalid template "{{${expr}}}" in ${where}: after the step id use result, ok, error or skipped`);
    }
    return segs;
  }
  throw err400(`Invalid template "{{${expr}}}" in ${where}: must start with params. or steps.`);
}

// Every template path used in value (strings anywhere in nested arrays/objects). Also rejects
// forbidden object keys, unbalanced braces and excessive nesting.
export function collectTemplatePaths(value, where, depth = 0, out = []) {
  if (depth > MAX_DEPTH) throw err400(`${where} is nested too deeply (max ${MAX_DEPTH} levels)`);
  if (typeof value === 'string') {
    const rest = value.replace(TEMPLATE, (_, body) => { out.push(parseTemplatePath(body, where)); return ''; });
    if (rest.includes('{{') || rest.includes('}}')) throw err400(`Unbalanced template braces in ${where}: ${JSON.stringify(value.slice(0, 80))}`);
  } else if (Array.isArray(value)) {
    value.forEach((v, i) => collectTemplatePaths(v, `${where}[${i}]`, depth + 1, out));
  } else if (value && typeof value === 'object') {
    for (const [k, v] of Object.entries(value)) {
      if (FORBIDDEN_KEYS.has(k)) throw err400(`Key "${k}" is not allowed in ${where}`);
      collectTemplatePaths(v, `${where}.${k}`, depth + 1, out);
    }
  }
  return out;
}

const own = (o, k) => Object.prototype.hasOwnProperty.call(o, k);

// Value at segs inside ctx ({ params, steps }), or null when any part is missing.
export function lookupPath(ctx, segs) {
  let cur = ctx;
  for (const s of segs) {
    if (cur === null || typeof cur !== 'object' || FORBIDDEN_KEYS.has(s)) return null;
    if (Array.isArray(cur)) {
      if (!/^\d+$/.test(s)) return null;
      cur = cur[Number(s)];
    } else {
      if (!own(cur, s)) return null;
      cur = cur[s];
    }
    if (cur === undefined) return null;
  }
  return cur === undefined ? null : cur;
}

function embed(v) {
  if (v === null || v === undefined) return '';
  if (typeof v === 'string') return v;
  if (typeof v === 'object') return JSON.stringify(v);
  return String(v);
}

// Renders templates in value against ctx. Returns fresh objects/arrays (referenced objects are
// cloned), so a step that mutates its arguments cannot change earlier results.
export function renderTemplate(value, ctx, depth = 0) {
  if (depth > MAX_DEPTH) return null;
  if (typeof value === 'string') {
    const whole = value.match(WHOLE);
    if (whole) {
      const v = lookupPath(ctx, whole[1].trim().split('.'));
      return v !== null && typeof v === 'object' ? structuredClone(v) : v;
    }
    if (!value.includes('{{')) return value;
    return value.replace(TEMPLATE, (_, body) => embed(lookupPath(ctx, body.trim().split('.'))));
  }
  if (Array.isArray(value)) return value.map(v => renderTemplate(v, ctx, depth + 1));
  if (value && typeof value === 'object') {
    const out = {};
    for (const [k, v] of Object.entries(value)) {
      if (FORBIDDEN_KEYS.has(k)) continue;
      out[k] = renderTemplate(v, ctx, depth + 1);
    }
    return out;
  }
  return value;
}

// Truthiness of a rendered `when` value: null, false, 0, "", "false", "0", "null", "no", [] and {} are false.
export function isTruthy(v) {
  if (v === null || v === undefined || v === false || v === 0) return false;
  if (typeof v === 'number') return !Number.isNaN(v);
  if (typeof v === 'string') return !['', 'false', '0', 'null', 'no', 'undefined'].includes(v.trim().toLowerCase());
  if (Array.isArray(v)) return v.length > 0;
  if (typeof v === 'object') return Object.keys(v).length > 0;
  return true;
}
