// Error helpers and argument/path validation for the MCP gateway.

export function err400(msg) { const e = new Error(msg); e.statusCode = 400; return e; }

export function err403(msg) { const e = new Error(msg); e.statusCode = 403; return e; }

export function err404(msg) { const e = new Error(msg); e.statusCode = 404; return e; }

export function sanitizeAndNormalizePath(rawPath) {
  if (!rawPath || typeof rawPath !== 'string') throw err400('Path must be a non-empty string');
  let clean = rawPath.replace(/\0/g, '');
  try {
    clean = decodeURIComponent(clean);
  } catch (e) {}
  clean = clean.replace(/\\/g, '/').replace(/\/+/g, '/');
  if (clean.includes('..') || clean.includes('./') || clean.startsWith('/') || clean.toLowerCase().includes('%2e%2e')) {
    throw err400('Invalid path: directory traversal is strictly forbidden');
  }
  // '?' and '#' would truncate the GitHub API URL; quotes/control chars break HTML attributes downstream
  if (/[?#"'<>\x00-\x1f\x7f]/.test(clean)) {
    throw err400('Invalid path: contains forbidden characters');
  }
  return clean.trim();
}

// Basic SSRF guard for server-side fetches of user-supplied URLs
export function assertSafeFetchUrl(raw) {
  let u;
  try { u = new URL(String(raw)); } catch (e) { throw err400('Invalid url'); }
  if (u.protocol !== 'https:') throw err400('Only https:// URLs are allowed');
  const h = u.hostname.toLowerCase().replace(/^\[|\]$/g, '');
  const isIpLiteral = /^[\d.]+$/.test(h) || h.includes(':');
  if (isIpLiteral || h === 'localhost' || h.endsWith('.localhost') || h.endsWith('.local') || h.endsWith('.internal') || !h.includes('.')) {
    throw err400('URL host not allowed');
  }
}

export function validateDoctorTabletPath(value, key) {
  if (typeof value !== 'string' || value.length > 300) throw err400(`Invalid ${key}`);
  const segments = value.replace(/\\/g, '/').split('/');
  for (const seg of segments) {
    if (!seg || seg === '.' || seg === '..' || !/^[A-Za-z0-9 _.\-()]+$/.test(seg)) {
      throw err400(`Invalid ${key}: only letters, numbers, spaces and _ . - ( ) are allowed in each path segment`);
    }
  }
  return value;
}

// Normalises a repo path before it is committed: trim, backslashes to /, no leading /,
// collapsed slashes, traversal and forbidden characters rejected. No prefix rule.
export function normalizeRepoPath(path) {
  return sanitizeAndNormalizePath(String(path ?? '').trim().replace(/\\/g, '/').replace(/^\/+/, ''));
}

// Content and cover paths: normalised, and must live under content/ or cover/.
// Callers commit the returned value, never the raw input.
export function validatePath(path) {
  const cleanPath = normalizeRepoPath(path);
  if (!cleanPath.startsWith('content/') && !cleanPath.startsWith('cover/')) {
    throw err400('Path must start with content/ or cover/');
  }
  return cleanPath;
}

export function validateCodebasePath(path) {
  const cleanPath = sanitizeAndNormalizePath(path);
  const forbiddenFiles = [
    '.env', '.env.local', '.env.production', '.env.development',
    'vercel.json', '.vercel', 'package-lock.json'
  ];
  const lower = cleanPath.toLowerCase();
  if (forbiddenFiles.includes(lower) || lower.startsWith('.git') || lower.startsWith('.github/secrets')) {
    throw err403(`Access denied: Access to sensitive codebase file "${cleanPath}" is strictly prohibited.`);
  }
  return cleanPath;
}
