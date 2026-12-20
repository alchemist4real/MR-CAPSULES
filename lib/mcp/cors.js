// CORS for the MCP gateway: allow Claude, ChatGPT, OpenAI and developer environments.

const ALLOWED_ORIGIN_DOMAINS = [
  'claude.ai',
  'anthropic.com',
  'openai.com',
  'chatgpt.com',
  'oaistatic.com',
  'oaiusercontent.com',
  'vercel.app'
];

export function isOriginAllowed(origin) {
  if (!origin) return true;
  let parsed;
  try {
    parsed = new URL(origin);
  } catch {
    return false;
  }
  if (parsed.protocol !== 'https:' && parsed.protocol !== 'http:') return false;
  const host = parsed.hostname.toLowerCase();
  if (host === 'localhost' || host === '127.0.0.1') return true;
  return ALLOWED_ORIGIN_DOMAINS.some((domain) => host === domain || host.endsWith('.' + domain));
}

// Sets every CORS response header on res.
export function applyCors(req, res) {
  const requestOrigin = req.headers.origin || '';
  if (requestOrigin && isOriginAllowed(requestOrigin)) {
    res.setHeader('Access-Control-Allow-Origin', requestOrigin);
    res.setHeader('Access-Control-Allow-Credentials', 'true');
    res.setHeader('Vary', 'Origin');
  } else {
    res.setHeader('Access-Control-Allow-Origin', '*');
  }

  // Required headers per MCP spec 2025-06-18 & OpenAI Custom GPT Actions
  res.setHeader('Access-Control-Allow-Methods', 'GET, POST, PUT, DELETE, OPTIONS, PATCH');
  res.setHeader(
    'Access-Control-Allow-Headers',
    'Authorization, Content-Type, Accept, Mcp-Session-Id, Last-Event-ID, x-api-key, api-key, openai-gpt-id, openai-organization-id, openai-account-id, openai-conversation-id'
  );
  res.setHeader('Access-Control-Expose-Headers', 'Mcp-Session-Id, Content-Disposition');
  res.setHeader('Access-Control-Max-Age', '86400');
}
