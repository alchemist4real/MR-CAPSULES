// Registry of MCP tool modules. tools/list order is fixed by TOOL_ORDER (identical to the original single list).

import * as m_accounts from './accounts.js';
import * as m_apikeys from './apikeys.js';
import * as m_codebase from './codebase.js';
import * as m_content from './content.js';
import * as m_contributions from './contributions.js';
import * as m_custom from './custom.js';
import * as m_divisions from './divisions.js';
import * as m_docs from './docs.js';
import * as m_doctortablet from './doctortablet.js';
import * as m_review from './review.js';
import * as m_system from './system.js';
import * as m_tasks from './tasks.js';
import * as m_upload from './upload.js';
import * as m_users from './users.js';

// Order in which the modules are asked to route a call (names are disjoint, so order is not significant).
export const TOOL_MODULES = [m_accounts, m_apikeys, m_codebase, m_content, m_contributions, m_custom, m_divisions, m_docs, m_doctortablet, m_review, m_system, m_tasks, m_upload, m_users];

const TOOL_ORDER = [
  'system_health', 'content_list', 'content_search', 'content_get', 'content_tree', 'content_upload',
  'content_upload_from_agent_path', 'content_pull_to_sandbox', 'upload_init', 'upload_chunk', 'upload_commit', 'upload_status',
  'upload_cancel', 'content_delete', 'content_rename', 'tasks_list', 'tasks_create', 'tasks_claim',
  'tasks_submit', 'tasks_approve', 'tasks_reject', 'tasks_logs', 'divisions_list', 'divisions_my',
  'account_manager', 'users_create', 'users_create_batch', 'users_list', 'users_ban', 'users_reset_password',
  'config_get', 'config_update', 'contributions_leaderboard', 'contributions_my', 'contributions_record', 'contributions_award_batch',
  'review_issues', 'review_report', 'review_resolve', 'apikeys_list', 'apikeys_create', 'apikeys_revoke',
  'oauth_tokens_list', 'oauth_tokens_revoke', 'users_add_admin', 'users_remove_admin', 'users_delete', 'divisions_add_member',
  'divisions_remove_member', 'content_delete_files', 'tasks_delete', 'review_delete_issue', 'activity_logs', 'system_cleanup_guests',
  'tasks_unclaim', 'tasks_start_review', 'tasks_add_note', 'tasks_reset_phase', 'tasks_re_review', 'tasks_retrack',
  'tasks_resubmit', 'divisions_join', 'divisions_update_whatsapp', 'divisions_get_members', 'cover_list', 'cover_upload',
  'cover_delete', 'docs_get', 'docs_update_section', 'docs_add_section', 'users_remove_device', 'users_block_device',
  'codebase_read_file', 'codebase_write_file', 'codebase_delete_file', 'codebase_search', 'codebase_git_history', 'mcp_create_tool',
  'mcp_delete_tool', 'mcp_list_custom_tools', 'doctortablet_list_notes', 'doctortablet_read_note', 'doctortablet_save_note', 'doctortablet_list_categories',
  'doctortablet_create_category', 'doctortablet_search_notes', 'doctortablet_delete_note', 'doctortablet_export_merged_document',
  'content_get_many', 'content_commit', 'tasks_create_batch', 'tasks_review_batch',
];

// Fresh tool definition objects on every call, in tools/list order.
export function getMcpToolsList() {
  const byName = new Map();
  for (const mod of TOOL_MODULES) {
    for (const def of mod.definitions()) byName.set(def.name, def);
  }
  return TOOL_ORDER.map(name => {
    const def = byName.get(name);
    if (!def) throw new Error(`MCP tool definition missing: ${name}`);
    return def;
  });
}
