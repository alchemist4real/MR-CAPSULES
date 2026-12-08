// Shared helpers used by several MCP tool modules.

// logAction lives in lib/activity-log.js (writes the live activity_logs columns, never file content).
export { logAction } from '../activity-log.js';

// ═══════════════════════════════════════════════════════════════
// STREAMABLE HTTP GET HANDLER
// Handles GET /api/mcp — the initial connection from Claude.ai web
// Per MCP spec 2025-06-18, GET opens an optional SSE stream.
// Tool calls still come in as POST requests.
// ═══════════════════════════════════════════════════════════════

// Returned by a tool module's route() when the method is not one of its tools.
export const NOT_HANDLED = Symbol('not-handled');
