// adminAction API helper plus write/rename/delete helpers

    // POST /api/admin. Never throws. Returns the parsed body on success, or {success:false, error, code, status}.
    // opts.quiet: no alert/toast (the caller reports the result). opts.timeoutMs overrides the size-based timeout.
    async function adminAction(action, payload = {}, opts = {}) {
      const body = JSON.stringify({ action, ...payload });
      const timeoutMs = opts.timeoutMs || Math.round(30000 + 10000 * (body.length / (1024 * 1024)));
      const quiet = !!opts.quiet;
      const isWrite = ADMIN_WRITE_ACTIONS.includes(action);
      const fail = (error, code, status) => ({ success: false, error, code, status });
      let result;
      if (!quiet) statusText.textContent = `Processing ${action}...`;
      if (isWrite) adminWriteInProgress++;
      const controller = new AbortController();
      const timeoutId = setTimeout(() => controller.abort(), timeoutMs);
      try {
        const res = await fetch('/api/admin', {
          method: 'POST',
          headers: { 'Content-Type': 'application/json', 'Authorization': `Bearer ${sessionToken}` },
          body,
          signal: controller.signal
        });
        clearTimeout(timeoutId);
        const text = await res.text();
        let data = null;
        try { data = JSON.parse(text); } catch (_) { data = null; }
        if (res.status === 413) {
          result = fail('File is too large for a single request', 'too_large', 413);
        } else if (!data || typeof data !== 'object') {
          const snippet = text.trim() ? text.slice(0, 200) : '(empty response)';
          result = fail(`HTTP ${res.status}: ${snippet}`, undefined, res.status);
        } else if (data.success) {
          result = { ...data, success: true, status: res.status };
        } else {
          result = fail(data.error || `HTTP ${res.status}`, data.code, res.status);
        }
      } catch (e) {
        clearTimeout(timeoutId);
        if (e.name === 'AbortError') {
          // The server may still finish a write after the client gives up; check whether the repo moved.
          let changed = false;
          if (isWrite) {
            const head = await adminAction('tree_head', { mount: window.currentMountMode }, { quiet: true, timeoutMs: 15000 });
            changed = !!(head.success && head.sha && lastTreeHead !== null && head.sha !== lastTreeHead);
          }
          result = changed
            ? { ...fail('Timed out, but the repository changed — check the list', 'timeout'), maybeSaved: true }
            : fail(`Timeout: ${action} took too long (${Math.round(timeoutMs / 1000)}s)`, 'timeout');
        } else {
          result = fail('Network error: ' + e.message, 'network');
        }
      } finally {
        if (isWrite) adminWriteInProgress--;
      }
      if (result.success) {
        if (!quiet) {
          statusText.textContent = `Success: ${action}`;
          showToast(`Action successful: ${action.replace('_', ' ')}`, 'success');
        }
      } else if (!quiet) {
        statusText.textContent = `Error: ${result.error}`;
        customAlert(`Error: ${result.error}`);
      }
      return result;
    }

    // Repo for a write: the mounted repo when one is selected, otherwise undefined (server uses primary).
    function writeTargetRepo() {
      const mode = window.currentMountMode;
      return mode && mode !== 'ALL' ? mode : undefined;
    }

    // Repo for a write into a folder: the mounted repo when one is selected; in ALL mode the folder's repo when
    // every existing item agrees (e.g. a fallback-only folder), otherwise undefined (server uses primary).
    function writeRepoForFolder(folderPath) {
      return writeTargetRepo() || folderRepo(folderPath);
    }

    // The repo a folder lives in, if all of its files agree; otherwise undefined.
    function folderRepo(folderPath) {
      const repos = new Set(currentTree.filter(f => f.type === 'blob' && f.path.startsWith(folderPath)).map(f => f._repo || ''));
      if (repos.size !== 1) return undefined;
      const [only] = repos;
      return only || undefined;
    }

    function readBlobAsBase64(blob) {
      return new Promise((resolve, reject) => {
        const reader = new FileReader();
        reader.onload = (e) => resolve(String(e.target.result).split(',')[1] || '');
        reader.onerror = () => reject(new Error('Could not read the file'));
        reader.readAsDataURL(blob);
      });
    }

    function reportWriteFailure(label, res) {
      const msg = `${label} failed: ${res.error || 'Unknown error'}`;
      statusText.textContent = msg;
      showToast(msg, 'error');
    }

    // Reload the list after a write, pinned to the commit the write made. A timed-out write that may have landed reloads too.
    async function reloadAfterWrite(res) {
      if (res && res.success && res.commitSha) return loadTree({ ref: res.commitSha, refRepo: res.repo });
      return loadTree();
    }

    // Reload after a successful write; otherwise report the failure (and reload if the write may have landed).
    async function finishWrite(label, res) {
      if (res && res.success) {
        await reloadAfterWrite(res);
        return true;
      }
      if (res && res.maybeSaved) await loadTree({ silent: true });
      reportWriteFailure(label, res || { error: 'Unknown error' });
      return false;
    }

    // rename_file / rename_folder: on 'exists' ask before resending with overwrite:true.
    async function renameWithOverwrite(action, payload) {
      let res = await adminAction(action, payload, { quiet: true });
      if (!res.success && res.code === 'exists') {
        if (!(await customConfirm(`"${payload.newPath}" already exists. Overwrite it?`))) return res;
        res = await adminAction(action, { ...payload, overwrite: true }, { quiet: true });
      }
      return res;
    }

    // Split a delete selection into per-repo delete_files requests. Folders are deleted server-side; files covered by a selected folder are skipped.
    function planDeletion(fileItems, folderPaths) {
      const groups = new Map();
      const groupFor = (repo) => {
        const key = repo || '';
        if (!groups.has(key)) groups.set(key, { repo: repo || undefined, files: [], folders: [] });
        return groups.get(key);
      };
      folderPaths.forEach(fp => {
        currentTree.filter(f => f.type === 'blob' && f.path.startsWith(fp)).forEach(f => {
          const g = groupFor(f._repo);
          if (!g.folders.includes(fp)) g.folders.push(fp);
        });
      });
      fileItems.forEach(f => {
        if (folderPaths.some(fp => f.path.startsWith(fp))) return;
        const g = groupFor(f._repo);
        if (!g.files.some(x => x.path === f.path)) g.files.push({ path: f.path });
      });
      return [...groups.values()].filter(g => g.files.length || g.folders.length);
    }

    // Run planDeletion groups, then reload. Reports one summary toast.
    async function runDeletion(groups, label) {
      const failures = [];
      let lastOk = null;
      let deleted = 0;
      for (const g of groups) {
        const payload = { files: g.files };
        if (g.folders.length) payload.folders = g.folders;
        if (g.repo) payload.repo = g.repo;
        const res = await adminAction('delete_files', payload, { quiet: true });
        if (res.success) { lastOk = res; deleted += res.deleted || 0; }
        else if (res.maybeSaved) { lastOk = res; failures.push(res.error); }
        else failures.push(res.error || 'Unknown error');
      }
      if (lastOk) await reloadAfterWrite(lastOk);
      else await loadTree({ silent: true });
      if (failures.length) reportWriteFailure(label, { error: failures.join('; ') });
      else showToast(`Deleted ${deleted} file(s)`, 'success');
      return failures.length === 0;
    }
