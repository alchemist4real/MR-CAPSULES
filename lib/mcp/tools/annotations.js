// Central map of MCP tool annotations (readOnlyHint, destructiveHint, idempotentHint, openWorldHint)
// and of who may see each tool in tools/list. Applied when the tool list is built (lib/mcp/catalog.js);
// the tool modules keep their own permission checks on tools/call, which stay authoritative.

// ── Annotations ───────────────────────────────────────────────────────────
// openWorldHint is true only where the tool reaches a host outside the platform's own
// GitHub/Supabase backend (a user-supplied URL, the DoctorTablet live API).
const RO = { readOnlyHint: true, destructiveHint: false, idempotentHint: true, openWorldHint: false };
const RO_OPEN = { ...RO, openWorldHint: true };
const W = (destructive, idempotent, open = false) => ({ readOnlyHint: false, destructiveHint: destructive, idempotentHint: idempotent, openWorldHint: open });

// Unknown tools get the most cautious hints. Custom tools derive theirs from their steps
// (lib/mcp/custom/definition.js deriveAnnotations).
export const DEFAULT_ANNOTATIONS = W(true, false, true);

export const ANNOTATIONS = {
  // system / config / logs
  system_health: RO,
  config_get: RO,
  config_update: W(true, true),
  activity_logs: RO,
  system_cleanup_guests: W(true, true),

  // content (read)
  content_list: RO,
  content_search: RO,
  content_get: RO,
  content_get_many: RO,
  content_tree: RO,
  content_pull_to_sandbox: RO,
  cover_list: RO,

  // content (write)
  content_upload: W(true, true, true),
  content_upload_from_agent_path: W(true, true),
  content_commit: W(true, false),
  content_delete: W(true, true),
  content_delete_files: W(true, true),
  content_rename: W(true, false),
  cover_upload: W(true, true),
  cover_delete: W(true, true),
  upload_init: W(false, false),
  upload_chunk: W(false, true),
  upload_commit: W(true, false),
  upload_status: RO,
  upload_cancel: W(true, true),

  // tasks
  tasks_list: RO,
  tasks_logs: RO,
  tasks_create: W(false, false),
  tasks_create_batch: W(false, false),
  tasks_claim: W(false, false),
  tasks_submit: W(false, false),
  tasks_approve: W(false, false),
  tasks_reject: W(false, false),
  tasks_review_batch: W(false, false),
  tasks_unclaim: W(false, false),
  tasks_start_review: W(false, false),
  tasks_add_note: W(false, false),
  tasks_reset_phase: W(true, false),
  tasks_re_review: W(false, false),
  tasks_retrack: W(false, false),
  tasks_resubmit: W(false, false),
  tasks_delete: W(true, true),

  // review
  review_issues: RO,
  review_report: W(false, false),
  review_resolve: W(false, true),
  review_delete_issue: W(true, true),

  // divisions
  divisions_list: RO,
  divisions_my: RO,
  divisions_get_members: RO,
  divisions_join: W(false, true),
  divisions_update_whatsapp: W(false, true),
  divisions_add_member: W(false, true),
  divisions_remove_member: W(true, true),

  // accounts / users
  account_manager: W(true, false),
  users_create: W(false, false),
  users_create_batch: W(false, false),
  users_list: RO,
  users_ban: W(true, true),
  users_reset_password: W(true, true),
  users_add_admin: W(false, true),
  users_remove_admin: W(true, true),
  users_delete: W(true, true),
  users_remove_device: W(true, true),
  users_block_device: W(true, true),

  // contributions
  contributions_leaderboard: RO,
  contributions_my: RO,
  contributions_record: W(false, false),
  contributions_award_batch: W(false, false),

  // API keys / OAuth tokens
  apikeys_list: RO,
  apikeys_create: W(false, false),
  apikeys_revoke: W(true, true),
  oauth_tokens_list: RO,
  oauth_tokens_revoke: W(true, true),

  // docs
  docs_get: RO,
  docs_update_section: W(true, true),
  docs_add_section: W(false, false),

  // codebase
  codebase_read_file: RO,
  codebase_search: RO,
  codebase_git_history: RO,
  codebase_write_file: W(true, true),
  codebase_delete_file: W(true, true),

  // custom tools
  mcp_list_custom_tools: RO,
  mcp_create_tool: W(true, true),
  mcp_delete_tool: W(true, true),

  // DoctorTablet (live API with GitHub fallback)
  doctortablet_list_notes: RO_OPEN,
  doctortablet_read_note: RO_OPEN,
  doctortablet_list_categories: RO_OPEN,
  doctortablet_search_notes: RO_OPEN,
  doctortablet_export_merged_document: RO_OPEN,
  doctortablet_save_note: W(true, true, true),
  doctortablet_create_category: W(false, true, true),
  doctortablet_delete_note: W(true, true, true),

  // lite-profile meta-tools (lib/mcp/meta.js)
  search_tools: RO,
  describe_tool: RO,
  call_tool: W(true, false, true),
};

export function annotationsFor(name) {
  return ANNOTATIONS[name] || DEFAULT_ANNOTATIONS;
}

// ── Visibility in tools/list ──────────────────────────────────────────────
// Mirrors the err403 checks in each tool module's route(). Roles come from resolveRoles()
// (isManagement/isDeveloper/isReviewer already include admins). Tools not listed are visible
// to every authenticated caller; their own route() still decides on tools/call.
const ADMIN = r => !!(r.isAdmin || r.isSuperAdmin);
const SUPER = r => !!r.isSuperAdmin;
const DIVISION = r => !!(r.hasDivision || r.isAdmin);
const MANAGEMENT = r => !!r.isManagement;
const MANAGEMENT_OR_ADMIN = r => !!(r.isManagement || ADMIN(r));
const DEVELOPER = r => !!r.isDeveloper;
const REVIEWER = r => !!r.isReviewer;
const REVIEWER_OR_ADMIN = r => !!(r.isReviewer || r.isAdmin);
const REVIEWER_OR_MANAGEMENT = r => !!(r.isReviewer || r.isManagement || r.isAdmin);
const SIGNED_IN = r => !!r.canUseApiKeys;

export const VISIBILITY = {
  // admin
  content_delete: ADMIN, content_delete_files: ADMIN, content_rename: ADMIN,
  docs_update_section: ADMIN, docs_add_section: ADMIN,
  config_get: ADMIN, config_update: ADMIN, activity_logs: ADMIN, system_cleanup_guests: ADMIN,
  divisions_add_member: ADMIN, divisions_remove_member: ADMIN,
  users_block_device: ADMIN, users_list: ADMIN, users_reset_password: ADMIN,
  users_create: ADMIN, users_create_batch: ADMIN,
  mcp_list_custom_tools: ADMIN, doctortablet_delete_note: ADMIN,
  // superadmin
  users_ban: SUPER, users_delete: SUPER, users_add_admin: SUPER, users_remove_admin: SUPER,
  codebase_read_file: SUPER, codebase_write_file: SUPER, codebase_delete_file: SUPER,
  codebase_search: SUPER, codebase_git_history: SUPER, mcp_create_tool: SUPER, mcp_delete_tool: SUPER,
  // division member (or admin)
  content_upload: DIVISION, content_upload_from_agent_path: DIVISION, content_commit: DIVISION,
  upload_init: DIVISION, upload_chunk: DIVISION, upload_commit: DIVISION, upload_status: DIVISION, upload_cancel: DIVISION,
  cover_upload: DIVISION, cover_delete: DIVISION,
  tasks_list: DIVISION, tasks_logs: DIVISION, tasks_reset_phase: DIVISION,
  divisions_list: DIVISION, divisions_get_members: DIVISION,
  doctortablet_save_note: DIVISION, doctortablet_create_category: DIVISION,
  // division-specific
  tasks_create: MANAGEMENT, tasks_create_batch: MANAGEMENT,
  tasks_retrack: MANAGEMENT_OR_ADMIN, tasks_delete: MANAGEMENT_OR_ADMIN,
  contributions_record: MANAGEMENT_OR_ADMIN, contributions_award_batch: MANAGEMENT_OR_ADMIN,
  tasks_claim: DEVELOPER, tasks_submit: DEVELOPER, tasks_unclaim: DEVELOPER,
  tasks_approve: REVIEWER, tasks_reject: REVIEWER, tasks_start_review: REVIEWER, tasks_review_batch: REVIEWER,
  review_issues: REVIEWER, review_report: REVIEWER, review_resolve: REVIEWER,
  review_delete_issue: REVIEWER_OR_ADMIN, tasks_re_review: REVIEWER_OR_MANAGEMENT,
  // any signed-in account (API keys and OAuth tokens)
  apikeys_list: SIGNED_IN, apikeys_create: SIGNED_IN, apikeys_revoke: SIGNED_IN,
  oauth_tokens_list: SIGNED_IN, oauth_tokens_revoke: SIGNED_IN,
};

export function canSeeTool(name, roles) {
  const rule = VISIBILITY[name];
  return rule ? rule(roles || {}) : true;
}

// Cache key for anything derived from roles: one character per flag the rules read.
export function rolesKey(roles) {
  const r = roles || {};
  return ['isSuperAdmin', 'isAdmin', 'hasDivision', 'isManagement', 'isDeveloper', 'isReviewer', 'canUseApiKeys']
    .map(k => (r[k] ? '1' : '0')).join('');
}
