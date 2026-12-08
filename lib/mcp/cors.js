// CORS for the MCP gateway: allow Claude, ChatGPT, OpenAI and developer environments.

export function isOriginAllowed(origin) {
  if (!origin) return true;
  const lower = origin.toLowerCase();
  return (
    lower.endsWith('claude.ai') ||
    lower.endsWith('anthropic.com') ||
    lower.endsWith('openai.com') ||
    lower.endsWith('chatgpt.com') ||
    lower.endsWith('oaistatic.com') ||
    lower.endsWith('oaiusercontent.com') ||
    lower.endsWith('vercel.app') ||
    lower.includes('localhost') ||
    lower.includes('127.0.0.1')
  );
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
