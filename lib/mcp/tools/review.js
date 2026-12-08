// Review issue tools.

import { NOT_HANDLED, logAction } from '../common.js';
import { err400, err403 } from '../validate.js';

export async function reviewIssuesList(taskId, su, sk) {
  const res = await fetch(`${su}/rest/v1/review_issues?task_id=eq.${taskId}&order=created_at.desc`, {
    headers: { 'apikey': sk, 'Authorization': `Bearer ${sk}` }
  });
  return { issues: await res.json() };
}

export async function reviewIssuesReport(params, userId, su, sk) {
  const { task_id, issue_type, question_index, description } = params;
  if (!task_id) throw err400('Missing params.task_id');
  const res = await fetch(`${su}/rest/v1/review_issues`, {
    method: 'POST',
    headers: { 'apikey': sk, 'Authorization': `Bearer ${sk}`, 'Content-Type': 'application/json' },
    body: JSON.stringify({ task_id, reviewer_id: userId, issue_type, question_index, description, status: 'open' })
  });
  if (!res.ok) throw new Error(await res.text());
  return { success: true };
}

export async function reviewIssuesResolve(issueId, su, sk) {
  const res = await fetch(`${su}/rest/v1/review_issues?id=eq.${issueId}`, {
    method: 'PATCH',
    headers: { 'apikey': sk, 'Authorization': `Bearer ${sk}`, 'Content-Type': 'application/json' },
    body: JSON.stringify({ status: 'fixed', resolved_at: new Date().toISOString() })
  });
  if (!res.ok) throw new Error(await res.text());
  return { success: true };
}

export async function reviewIssuesDelete(issueId, su, sk) {
  const res = await fetch(`${su}/rest/v1/review_issues?id=eq.${issueId}`, {
    method: 'DELETE',
    headers: { 'apikey': sk, 'Authorization': `Bearer ${sk}` }
  });
  if (!res.ok) throw new Error('Failed to delete issue: ' + await res.text());
  return { success: true, issueId };
}

// Tool definitions, in the order they appear in tools/list (see tools/index.js).
export function definitions() {
  return [
    { name: 'review_issues', description: 'Review issues of a task (Reviewer only).', inputSchema: { type: 'object', properties: { task_id: { type: 'string' } }, required: ['task_id'] } },
    { name: 'review_report', description: 'Report a review issue on a task (Reviewer only).', inputSchema: { type: 'object', properties: { task_id: { type: 'string' }, issue_type: { type: 'string' }, description: { type: 'string' } }, required: ['task_id'] } },
    { name: 'review_resolve', description: 'Mark a review issue resolved (Reviewer only).', inputSchema: { type: 'object', properties: { issue_id: { type: 'string' } }, required: ['issue_id'] } },
    { name: 'review_delete_issue', description: 'Delete a review issue (Reviewer/Admin only).', inputSchema: { type: 'object', properties: { issue_id: { type: 'string' } }, required: ['issue_id'] } },
  ];
}

// Handles this module's tool calls. Returns NOT_HANDLED when m is not one of them.
export async function route(m, params, ctx) {
  const { auth, roles, su, sk } = ctx;
  if (m === 'review_issues') {
    if (!roles.isReviewer) throw err403('Review division only');
    if (!params.task_id) throw err400('Missing params.task_id');
    return reviewIssuesList(params.task_id, su, sk);
  }
  if (m === 'review_report') {
    if (!roles.isReviewer) throw err403('Review division only');
    return reviewIssuesReport(params, auth.userId, su, sk);
  }
  if (m === 'review_resolve') {
    if (!roles.isReviewer) throw err403('Review division only');
    if (!params.issue_id) throw err400('Missing params.issue_id');
    return reviewIssuesResolve(params.issue_id, su, sk);
  }
  if (m === 'review_delete_issue') {
    if (!roles.isReviewer && !roles.isAdmin) throw err403('Reviewer or Admin only');
    if (!params.issue_id) throw err400('Missing params.issue_id');
    const res = await reviewIssuesDelete(params.issue_id, su, sk);
    await logAction(auth.email, 'mcp_review_delete_issue', { issue_id: params.issue_id }, su, sk);
    return res;
  }
  return NOT_HANDLED;
}
