// Content-repo mount resolution, shared by api/admin.js and api/mcp.js.
// The mount lives in the Supabase row gitrouter_app_state (id repo_mount_config). It is read only
// here and falls back to env/defaults when the row is missing.
import { restHeaders } from './supabase.js';

export const MOUNT_NAME_RE = /^[A-Za-z0-9._-]{1,100}$/;
export const MOUNT_BRANCH_RE = /^[A-Za-z0-9._\/-]{1,200}$/;

// Raw state_data of the mount row, or null when unavailable. Never throws, never writes.
export async function fetchMountState(su, sk) {
  try {
    const res = await fetch(`${su}/rest/v1/gitrouter_app_state?id=eq.repo_mount_config&select=state_data`, {
      headers: restHeaders(sk)
    });
    if (!res.ok) return null;
    const rows = await res.json();
    return rows?.[0]?.state_data || null;
  } catch (e) {
    return null;
  }
}

// MCP gateway: {owner, repo, branch} with every value validated against a strict pattern.
export async function resolveContentMount(su, sk) {
  const mount = {
    owner: process.env.GITHUB_CONTENT_OWNER || process.env.GITHUB_OWNER || 'alchemist4real',
    repo: process.env.GITHUB_CONTENT_REPO || 'MR-CAPSULES-CONTENT',
    branch: 'main'
  };
  if (!su || !sk) return mount;
  const cfg = await fetchMountState(su, sk);
  if (cfg && typeof cfg === 'object') {
    if (typeof cfg.owner === 'string' && MOUNT_NAME_RE.test(cfg.owner)) mount.owner = cfg.owner;
    if (typeof cfg.primaryRepo === 'string' && MOUNT_NAME_RE.test(cfg.primaryRepo)) mount.repo = cfg.primaryRepo;
    if (typeof cfg.branch === 'string' && MOUNT_BRANCH_RE.test(cfg.branch) && !cfg.branch.includes('..')) mount.branch = cfg.branch;
  }
  return mount;
}

// Admin dashboard: raw stored config (no validation), or the supplied defaults.
export async function getMountConfig(su, sk, defaults) {
  return (await fetchMountState(su, sk)) || defaults;
}

// Admin dashboard: {owner, primary, fallback, branch} from a stored config.
export function buildMount(cfg, defaults) {
  return {
    owner: cfg.owner || defaults.owner,
    primary: cfg.primaryRepo || defaults.primary,
    fallback: cfg.fallbackRepo || defaults.fallback,
    branch: cfg.branch || 'main'
  };
}

// A requested repo counts only when it is the mount's primary or fallback; otherwise the primary.
export function resolveRepo(mount, requested) {
  return (requested && (requested === mount.primary || requested === mount.fallback)) ? requested : mount.primary;
}

// Repos the current mount shows: ALL shows both; a single mount shows one.
export function shownRepos(mount, requestedMount) {
  return requestedMount === 'ALL'
    ? [...new Set([mount.primary, mount.fallback])]
    : [requestedMount === mount.fallback ? mount.fallback : mount.primary];
}

// Only the mounted primary and fallback repos may be targeted. fail(status, code, message) builds the error.
export function assertAllowedRepo(mount, targetRepo, fail) {
  if (typeof targetRepo !== 'string' || !/^[A-Za-z0-9_.-]+$/.test(targetRepo) || targetRepo === '.' || targetRepo === '..') {
    throw fail(400, 'bad_request', 'Invalid repository');
  }
  if (targetRepo !== mount.primary && targetRepo !== mount.fallback) {
    throw fail(403, 'forbidden', 'Repository not allowed');
  }
}
