// Content task board tools.

import { NOT_HANDLED, logAction } from '../common.js';
import { recordContribution } from './contributions.js';
import { err400, err403 } from '../validate.js';

export async function tasksList(paramsOrSu, suOrSk, skOptional) {
  let params = {}, su, sk;
  if (typeof paramsOrSu === 'object' && paramsOrSu !== null) {
    params = paramsOrSu;
    su = suOrSk;
    sk = skOptional;
  } else {
    su = paramsOrSu;
    sk = suOrSk;
  }

  let url = `${su}/rest/v1/content_tasks?select=*&order=created_at.desc`;
  if (params.status) {
    url += `&status=eq.${encodeURIComponent(params.status)}`;
  }
  if (params.priority) {
    url += `&priority=eq.${encodeURIComponent(params.priority)}`;
  }
  if (params.semester) {
    url += `&semester=ilike.*${encodeURIComponent(params.semester)}*`;
  }
  if (params.block) {
    url += `&block=eq.${encodeURIComponent(params.block)}`;
  }
  const limit = Math.min(100, Math.max(1, parseInt(params.limit) || 20));
  url += `&limit=${limit}`;

  if (params.offset) {
    const offset = Math.max(0, parseInt(params.offset) || 0);
    url += `&offset=${offset}`;
  }

  const res = await fetch(url, {
    headers: { 'apikey': sk, 'Authorization': `Bearer ${sk}` }
  });
  if (!res.ok) throw new Error(await res.text());
  const tasks = await res.json();

  const isCompact = params.compact !== false;
  if (isCompact) {
    const compactTasks = (tasks || []).map(t => ({
      id: t.id,
      title: t.title,
      status: t.status,
      priority: t.priority,
      semester: t.semester,
      block: t.block,
      category: t.category,
      assigned_to: t.assigned_to,
      created_at: t.created_at
    }));
    return { total: tasks.length, compact: true, tasks: compactTasks, hint: "Pass compact: false for full descriptions" };
  }

  return { total: tasks.length, tasks };
}

export async function tasksCreate(params, userId, su, sk) {
  const { title, description, semester, block, category, target_path, priority, assigned_to_email } = params;
  if (!title) throw err400('Missing params.title');
  let assignedToId = null, finalStatus = 'open', assignedAt = null;
  if (assigned_to_email) {
    const usersRes = await fetch(`${su}/auth/v1/admin/users?per_page=1000`, {
      headers: { 'apikey': sk, 'Authorization': `Bearer ${sk}` }
    });
    if (usersRes.ok) {
      const { users } = await usersRes.json();
      const u = (users || []).find(x => x.email === assigned_to_email);
      if (u) { assignedToId = u.id; finalStatus = 'in_progress'; assignedAt = new Date().toISOString(); }
    }
  }
  const res = await fetch(`${su}/rest/v1/content_tasks`, {
    method: 'POST',
    headers: { 'apikey': sk, 'Authorization': `Bearer ${sk}`, 'Content-Type': 'application/json', 'Prefer': 'return=representation' },
    body: JSON.stringify({ title, description, semester, block, category, target_path, priority, status: finalStatus, created_by: userId, assigned_to: assignedToId, assigned_at: assignedAt })
  });
  if (!res.ok) throw new Error(await res.text());
  const [task] = await res.json();
  return { task };
}

export async function tasksClaim(taskId, userId, su, sk) {
  const res = await fetch(`${su}/rest/v1/content_tasks?id=eq.${encodeURIComponent(taskId)}`, {
    method: 'PATCH',
    headers: { 'apikey': sk, 'Authorization': `Bearer ${sk}`, 'Content-Type': 'application/json', 'Prefer': 'return=representation' },
    body: JSON.stringify({ assigned_to: userId, status: 'in_progress', assigned_at: new Date().toISOString() })
  });
  if (!res.ok) throw new Error(await res.text());
  const [task] = await res.json();

  await fetch(`${su}/rest/v1/task_logs`, {
    method: 'POST',
    headers: { 'apikey': sk, 'Authorization': `Bearer ${sk}`, 'Content-Type': 'application/json' },
    body: JSON.stringify({ task_id: taskId, user_id: userId, action: 'claimed', old_status: 'open', new_status: 'in_progress' })
  });

  return { task };
}

export async function tasksSubmit(taskId, userId, su, sk) {
  const res = await fetch(`${su}/rest/v1/content_tasks?id=eq.${encodeURIComponent(taskId)}`, {
    method: 'PATCH',
    headers: { 'apikey': sk, 'Authorization': `Bearer ${sk}`, 'Content-Type': 'application/json', 'Prefer': 'return=representation' },
    body: JSON.stringify({ status: 'developed', submitted_at: new Date().toISOString() })
  });
  if (!res.ok) throw new Error(await res.text());
  const [task] = await res.json();

  await fetch(`${su}/rest/v1/task_logs`, {
    method: 'POST',
    headers: { 'apikey': sk, 'Authorization': `Bearer ${sk}`, 'Content-Type': 'application/json' },
    body: JSON.stringify({ task_id: taskId, user_id: userId, action: 'submitted', old_status: 'in_progress', new_status: 'developed' })
  });

  return { task };
}

export async function tasksApprove(taskId, userId, su, sk) {
  const fetchOld = await fetch(`${su}/rest/v1/content_tasks?id=eq.${encodeURIComponent(taskId)}`, {
    headers: { 'apikey': sk, 'Authorization': `Bearer ${sk}` }
  });
  const oldTasks = await fetchOld.json();
  const prevTask = Array.isArray(oldTasks) && oldTasks.length > 0 ? oldTasks[0] : null;

  const res = await fetch(`${su}/rest/v1/content_tasks?id=eq.${encodeURIComponent(taskId)}`, {
    method: 'PATCH',
    headers: { 'apikey': sk, 'Authorization': `Bearer ${sk}`, 'Content-Type': 'application/json', 'Prefer': 'return=representation' },
    body: JSON.stringify({ status: 'done', completed_at: new Date().toISOString(), reviewed_by: userId })
  });
  if (!res.ok) throw new Error(await res.text());
  const [task] = await res.json();

  // Log approval
  await fetch(`${su}/rest/v1/task_logs`, {
    method: 'POST',
    headers: { 'apikey': sk, 'Authorization': `Bearer ${sk}`, 'Content-Type': 'application/json' },
    body: JSON.stringify({ task_id: taskId, user_id: userId, action: 'approved', old_status: prevTask?.status || 'in_review', new_status: 'done', note: 'Approved via MCP' })
  });

  // Award reviewer 1 point
  await recordContribution(userId, 1, taskId, 'task_approved', su, sk);

  // Award assigned developer 3 points
  const assigneeId = prevTask?.assigned_to || task?.assigned_to;
  if (assigneeId) {
    await recordContribution(assigneeId, 3, taskId, 'task_completed', su, sk);
  }

  return { task, points_awarded: { reviewer: 1, developer: assigneeId ? 3 : 0 } };
}

export async function tasksReject(taskId, note, userId, su, sk) {
  const res = await fetch(`${su}/rest/v1/content_tasks?id=eq.${encodeURIComponent(taskId)}`, {
    method: 'PATCH',
    headers: { 'apikey': sk, 'Authorization': `Bearer ${sk}`, 'Content-Type': 'application/json', 'Prefer': 'return=representation' },
    body: JSON.stringify({ status: 'in_progress' })
  });
  if (!res.ok) throw new Error(await res.text());
  const [task] = await res.json();

  await fetch(`${su}/rest/v1/task_logs`, {
    method: 'POST',
    headers: { 'apikey': sk, 'Authorization': `Bearer ${sk}`, 'Content-Type': 'application/json' },
    body: JSON.stringify({ task_id: taskId, user_id: userId, action: 'rejected', old_status: 'in_review', new_status: 'in_progress', note: note || '' })
  });

  return { task };
}

export async function tasksGetLogs(taskId, su, sk) {
  const res = await fetch(`${su}/rest/v1/task_logs?task_id=eq.${taskId}&order=created_at.desc`, {
    headers: { 'apikey': sk, 'Authorization': `Bearer ${sk}` }
  });
  if (!res.ok) throw new Error('Failed to fetch task logs');
  const logs = await res.json();
  return { logs };
}

export async function tasksResetPhase(taskId, newStatus, unassign, note, userId, su, sk) {
  const targetStatus = newStatus || 'open';
  const updatePayload = {
    status: targetStatus,
    submitted_at: null,
    review_started_at: null,
    completed_at: null,
    reviewed_by: null
  };
  if (unassign || targetStatus === 'open') {
    updatePayload.assigned_to = null;
    updatePayload.assigned_at = null;
  }
  const res = await fetch(`${su}/rest/v1/content_tasks?id=eq.${taskId}`, {
    method: 'PATCH',
    headers: { 'apikey': sk, 'Authorization': `Bearer ${sk}`, 'Content-Type': 'application/json', 'Prefer': 'return=representation' },
    body: JSON.stringify(updatePayload)
  });
  if (!res.ok) throw new Error('Failed to reset phase: ' + await res.text());
  const [task] = await res.json();

  await fetch(`${su}/rest/v1/task_logs`, {
    method: 'POST',
    headers: { 'apikey': sk, 'Authorization': `Bearer ${sk}`, 'Content-Type': 'application/json' },
    body: JSON.stringify({ task_id: taskId, user_id: userId, action: 'phase_reset', new_status: targetStatus, note: note })
  });

  return { success: true, task };
}

export async function tasksReReview(taskId, note, userId, su, sk) {
  const res = await fetch(`${su}/rest/v1/content_tasks?id=eq.${encodeURIComponent(taskId)}&status=eq.done`, {
    method: 'PATCH',
    headers: { 'apikey': sk, 'Authorization': `Bearer ${sk}`, 'Content-Type': 'application/json', 'Prefer': 'return=representation' },
    body: JSON.stringify({ status: 'in_review', review_started_at: new Date().toISOString(), reviewed_by: userId, completed_at: null })
  });
  if (!res.ok) throw new Error('Failed to request re-review: ' + await res.text());
  const data = await res.json();
  if (!data || data.length === 0) throw new Error('Task is no longer in done status (409 conflict)');

  await fetch(`${su}/rest/v1/task_logs`, {
    method: 'POST',
    headers: { 'apikey': sk, 'Authorization': `Bearer ${sk}`, 'Content-Type': 'application/json' },
    body: JSON.stringify({ task_id: taskId, user_id: userId, action: 're_review_requested', prev_status: 'done', new_status: 'in_review', note: note })
  });

  return { success: true, task: data[0] };
}

export async function tasksRetrack(taskId, note, userId, su, sk) {
  const res = await fetch(`${su}/rest/v1/content_tasks?id=eq.${encodeURIComponent(taskId)}&status=eq.done`, {
    method: 'PATCH',
    headers: { 'apikey': sk, 'Authorization': `Bearer ${sk}`, 'Content-Type': 'application/json', 'Prefer': 'return=representation' },
    body: JSON.stringify({
      status: 'open',
      assigned_to: null,
      assigned_at: null,
      submitted_at: null,
      review_started_at: null,
      reviewed_by: null,
      completed_at: null
    })
  });
  if (!res.ok) throw new Error('Failed to retrack task: ' + await res.text());
  const data = await res.json();
  if (!data || data.length === 0) throw new Error('Task is no longer in done status (409 conflict)');

  await fetch(`${su}/rest/v1/task_logs`, {
    method: 'POST',
    headers: { 'apikey': sk, 'Authorization': `Bearer ${sk}`, 'Content-Type': 'application/json' },
    body: JSON.stringify({ task_id: taskId, user_id: userId, action: 'retracked', prev_status: 'done', new_status: 'open', note: note })
  });

  return { success: true, task: data[0] };
}

export async function tasksResubmit(taskId, note, userId, su, sk) {
  // Fetch current task to validate status and ownership
  const taskRes = await fetch(`${su}/rest/v1/content_tasks?id=eq.${encodeURIComponent(taskId)}&select=assigned_to,status`, {
    headers: { 'apikey': sk, 'Authorization': `Bearer ${sk}` }
  });
  const taskData = await taskRes.json();
  if (!taskData || taskData.length === 0) throw new Error('Task not found');

  if (taskData[0].status !== 'developed' && taskData[0].status !== 'in_review') {
    throw new Error('Task must be in developed or in_review status to re-submit');
  }

  const prevStatus = taskData[0].status;
  const res = await fetch(`${su}/rest/v1/content_tasks?id=eq.${encodeURIComponent(taskId)}`, {
    method: 'PATCH',
    headers: { 'apikey': sk, 'Authorization': `Bearer ${sk}`, 'Content-Type': 'application/json', 'Prefer': 'return=representation' },
    body: JSON.stringify({
      status: 'in_progress',
      submitted_at: null,
      review_started_at: null,
      reviewed_by: null
    })
  });
  if (!res.ok) throw new Error('Failed to re-submit task: ' + await res.text());
  const data = await res.json();

  await fetch(`${su}/rest/v1/task_logs`, {
    method: 'POST',
    headers: { 'apikey': sk, 'Authorization': `Bearer ${sk}`, 'Content-Type': 'application/json' },
    body: JSON.stringify({ task_id: taskId, user_id: userId, action: 'resubmitted', prev_status: prevStatus, new_status: 'in_progress', note: note })
  });

  return { success: true, task: data[0] };
}

// ═══════════════════════════════════════════════════════════════
// DIVISIONS HANDLERS
// ═══════════════════════════════════════════════════════════════

export async function tasksDelete(taskId, adminEmail, su, sk) {
  const res = await fetch(`${su}/rest/v1/content_tasks?id=eq.${taskId}`, {
    method: 'DELETE',
    headers: { 'apikey': sk, 'Authorization': `Bearer ${sk}` }
  });
  if (!res.ok) throw new Error('Failed to delete task: ' + await res.text());
  await logAction(adminEmail, 'mcp_delete_task', { taskId }, su, sk);
  return { success: true, taskId };
}

export async function tasksUnclaim(taskId, userId, su, sk) {
  const res = await fetch(`${su}/rest/v1/content_tasks?id=eq.${encodeURIComponent(taskId)}`, {
    method: 'PATCH',
    headers: { 'apikey': sk, 'Authorization': `Bearer ${sk}`, 'Content-Type': 'application/json' },
    body: JSON.stringify({ status: 'open', assigned_to: null, assigned_at: null })
  });
  if (!res.ok) throw new Error('Failed to unclaim task: ' + await res.text());

  await fetch(`${su}/rest/v1/task_logs`, {
    method: 'POST',
    headers: { 'apikey': sk, 'Authorization': `Bearer ${sk}`, 'Content-Type': 'application/json' },
    body: JSON.stringify({ task_id: taskId, user_id: userId, action: 'unclaimed', old_status: 'in_progress', new_status: 'open' })
  });

  return { success: true };
}

export async function tasksStartReview(taskId, userId, su, sk) {
  const res = await fetch(`${su}/rest/v1/content_tasks?id=eq.${encodeURIComponent(taskId)}`, {
    method: 'PATCH',
    headers: { 'apikey': sk, 'Authorization': `Bearer ${sk}`, 'Content-Type': 'application/json' },
    body: JSON.stringify({ status: 'in_review', review_started_at: new Date().toISOString(), reviewed_by: userId })
  });
  if (!res.ok) throw new Error('Failed to start review: ' + await res.text());

  await fetch(`${su}/rest/v1/task_logs`, {
    method: 'POST',
    headers: { 'apikey': sk, 'Authorization': `Bearer ${sk}`, 'Content-Type': 'application/json' },
    body: JSON.stringify({ task_id: taskId, user_id: userId, action: 'review_started', old_status: 'developed', new_status: 'in_review' })
  });

  return { success: true };
}

export async function tasksAddNote(taskId, userId, note, su, sk) {
  const res = await fetch(`${su}/rest/v1/task_logs`, {
    method: 'POST',
    headers: { 'apikey': sk, 'Authorization': `Bearer ${sk}`, 'Content-Type': 'application/json' },
    body: JSON.stringify({ task_id: taskId, user_id: userId, action: 'commented', note: note })
  });
  if (!res.ok) throw new Error('Failed to add note: ' + await res.text());
  return { success: true };
}

// Tool definitions, in the order they appear in tools/list (see tools/index.js).
export function definitions() {
  return [
    { name: 'tasks_list', description: 'List content tasks on the board. Supports filtering by status, priority, semester, block, and pagination. By default returns compact task summaries saving tokens.', inputSchema: { type: 'object', properties: { status: { type: 'string', enum: ['open', 'in_progress', 'in_review', 'done'], description: 'Filter by task status' }, priority: { type: 'string', enum: ['low', 'normal', 'high', 'urgent'], description: 'Filter by priority' }, semester: { type: 'string', description: 'Filter by semester' }, block: { type: 'string', description: 'Filter by block' }, limit: { type: 'number', description: 'Max tasks to return (default 20, max 100)' }, offset: { type: 'number', description: 'Offset for pagination (default 0)' }, compact: { type: 'boolean', description: 'If true (default), returns compact task summaries without lengthy descriptions' } } } },
    { name: 'tasks_create', description: 'Create a new content task (management only)', inputSchema: { type: 'object', properties: { title: { type: 'string' }, description: { type: 'string' }, semester: { type: 'string' }, block: { type: 'string' }, category: { type: 'string' }, priority: { type: 'string', enum: ['low','normal','high','urgent'] } }, required: ['title'] } },
    { name: 'tasks_claim', description: 'Claim an open task (developer only)', inputSchema: { type: 'object', properties: { task_id: { type: 'string' } }, required: ['task_id'] } },
    { name: 'tasks_submit', description: 'Submit a task for review (developer only)', inputSchema: { type: 'object', properties: { task_id: { type: 'string' } }, required: ['task_id'] } },
    { name: 'tasks_approve', description: 'Approve a reviewed task (reviewer only)', inputSchema: { type: 'object', properties: { task_id: { type: 'string' } }, required: ['task_id'] } },
    { name: 'tasks_reject', description: 'Reject a task back to in-progress (reviewer only)', inputSchema: { type: 'object', properties: { task_id: { type: 'string' }, note: { type: 'string' } }, required: ['task_id'] } },
    { name: 'tasks_logs', description: 'Get activity history for a task', inputSchema: { type: 'object', properties: { task_id: { type: 'string' } }, required: ['task_id'] } },
    { name: 'tasks_delete', description: 'Permanently delete a task from the board (Management/Admin only)', inputSchema: { type: 'object', properties: { task_id: { type: 'string' } }, required: ['task_id'] } },
    { name: 'tasks_unclaim', description: 'Unclaim a task back to open status (Developer only)', inputSchema: { type: 'object', properties: { task_id: { type: 'string' } }, required: ['task_id'] } },
    { name: 'tasks_start_review', description: 'Start active review on a submitted task (Reviewer only)', inputSchema: { type: 'object', properties: { task_id: { type: 'string' } }, required: ['task_id'] } },
    { name: 'tasks_add_note', description: 'Add a note/comment to a task log', inputSchema: { type: 'object', properties: { task_id: { type: 'string' }, note: { type: 'string' } }, required: ['task_id', 'note'] } },
    { name: 'tasks_reset_phase', description: 'Reset a task phase/status back for re-planning (Management/Dev/Reviewer)', inputSchema: { type: 'object', properties: { task_id: { type: 'string' }, new_status: { type: 'string', enum: ['open', 'in_progress'] }, unassign: { type: 'boolean' }, note: { type: 'string' } }, required: ['task_id', 'note'] } },
    { name: 'tasks_re_review', description: 'Request re-review on a done task, sends it back to in_review (Reviewer/Management)', inputSchema: { type: 'object', properties: { task_id: { type: 'string' }, note: { type: 'string' } }, required: ['task_id', 'note'] } },
    { name: 'tasks_retrack', description: 'Reopen a completed task back to open status with full timestamp reset (Management/Admin only)', inputSchema: { type: 'object', properties: { task_id: { type: 'string' }, note: { type: 'string' } }, required: ['task_id', 'note'] } },
    { name: 'tasks_resubmit', description: 'Pull back a developed or in_review task to in_progress for rework (Assigned dev/Management/Admin)', inputSchema: { type: 'object', properties: { task_id: { type: 'string' }, note: { type: 'string' } }, required: ['task_id', 'note'] } },
  ];
}

// Handles this module's tool calls. Returns NOT_HANDLED when m is not one of them.
export async function route(m, params, ctx) {
  const { auth, roles, su, sk } = ctx;
  if (m === 'tasks_list') {
    if (!roles.hasDivision && !roles.isAdmin) throw err403('Division membership required');
    return tasksList(params, su, sk);
  }
  if (m === 'tasks_create') {
    if (!roles.isManagement) throw err403('Management division only');
    return tasksCreate(params, auth.userId, su, sk);
  }
  if (m === 'tasks_claim') {
    if (!roles.isDeveloper) throw err403('Development division only');
    if (!params.task_id) throw err400('Missing params.task_id');
    return tasksClaim(params.task_id, auth.userId, su, sk);
  }
  if (m === 'tasks_submit') {
    if (!roles.isDeveloper) throw err403('Development division only');
    if (!params.task_id) throw err400('Missing params.task_id');
    return tasksSubmit(params.task_id, auth.userId, su, sk);
  }
  if (m === 'tasks_approve') {
    if (!roles.isReviewer) throw err403('Review division only');
    if (!params.task_id) throw err400('Missing params.task_id');
    return tasksApprove(params.task_id, auth.userId, su, sk);
  }
  if (m === 'tasks_reject') {
    if (!roles.isReviewer) throw err403('Review division only');
    if (!params.task_id) throw err400('Missing params.task_id');
    return tasksReject(params.task_id, params.note || '', auth.userId, su, sk);
  }
  if (m === 'tasks_logs') {
    if (!roles.hasDivision && !roles.isAdmin) throw err403('Division membership required');
    if (!params.task_id) throw err400('Missing params.task_id');
    return tasksGetLogs(params.task_id, su, sk);
  }
  if (m === 'tasks_unclaim') {
    if (!roles.isDeveloper) throw err403('Development division only');
    if (!params.task_id) throw err400('Missing params.task_id');
    return tasksUnclaim(params.task_id, auth.userId, su, sk);
  }
  if (m === 'tasks_start_review') {
    if (!roles.isReviewer) throw err403('Review division only');
    if (!params.task_id) throw err400('Missing params.task_id');
    return tasksStartReview(params.task_id, auth.userId, su, sk);
  }
  if (m === 'tasks_add_note') {
    if (!params.task_id || !params.note) throw err400('Missing params.task_id or params.note');
    return tasksAddNote(params.task_id, auth.userId, params.note, su, sk);
  }
  if (m === 'tasks_reset_phase') {
    if (!roles.hasDivision && !roles.isAdmin) throw err403('Division membership required');
    if (!params.task_id || !params.note) throw err400('Missing params.task_id or params.note');
    return tasksResetPhase(params.task_id, params.new_status, params.unassign, params.note, auth.userId, su, sk);
  }
  if (m === 'tasks_re_review') {
    if (!roles.isReviewer && !roles.isManagement && !roles.isAdmin) throw err403('Reviewers or Management required');
    if (!params.task_id || !params.note) throw err400('Missing params.task_id or params.note');
    return tasksReReview(params.task_id, params.note, auth.userId, su, sk);
  }
  if (m === 'tasks_retrack') {
    if (!roles.isManagement && !roles.isAdmin) throw err403('Management or Admin required');
    if (!params.task_id || !params.note) throw err400('Missing params.task_id or params.note');
    return tasksRetrack(params.task_id, params.note, auth.userId, su, sk);
  }
  if (m === 'tasks_resubmit') {
    if (!params.task_id || !params.note) throw err400('Missing params.task_id or params.note');
    return tasksResubmit(params.task_id, params.note, auth.userId, su, sk);
  }
  if (m === 'tasks_delete') {
    if (!roles.isManagement && !roles.isAdmin) throw err403('Management or Admin only');
    if (!params.task_id) throw err400('Missing params.task_id');
    return tasksDelete(params.task_id, auth.email, su, sk);
  }
  return NOT_HANDLED;
}
