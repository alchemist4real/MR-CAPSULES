// Shared helpers used by several MCP tool modules.

export async function logAction(adminEmail, action, details, su, sk) {
  try {
    await fetch(`${su}/rest/v1/activity_logs`, {
      method: 'POST',
      headers: { 'apikey': sk, 'Authorization': `Bearer ${sk}`, 'Content-Type': 'application/json' },
      body: JSON.stringify({ admin_email: adminEmail, action, details })
    });
  } catch(e) { /* Non-fatal */ }
}

// ═══════════════════════════════════════════════════════════════
// STREAMABLE HTTP GET HANDLER
// Handles GET /api/mcp — the initial connection from Claude.ai web
// Per MCP spec 2025-06-18, GET opens an optional SSE stream.
// Tool calls still come in as POST requests.
// ═══════════════════════════════════════════════════════════════

// Returned by a tool module's route() when the method is not one of its tools.
export const NOT_HANDLED = Symbol('not-handled');
