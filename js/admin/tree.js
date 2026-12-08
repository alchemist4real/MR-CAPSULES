// File tree loading, head polling, file browser rendering and context modal
    // Load Data
    window.currentMountMode = 'ALL';
    window.loadTree = loadTree;
    // opts: {ref, refRepo} pins the listing to a commit (read-after-write); {silent} skips status text and selection reset.
    async function loadTree(opts = {}) {
      const mode = window.currentMountMode;
      const seq = ++treeLoadSeq;
      if (!opts.silent) {
        statusText.textContent = `Fetching repository (${mode})...`;
        fileBrowser.innerHTML = '';
      }
      const payload = { mount: mode };
      if (opts.ref) {
        payload.ref = opts.ref;
        if (opts.refRepo) payload.refRepo = opts.refRepo;
      }
      const data = await adminAction('tree', payload, { quiet: true });
      if (seq !== treeLoadSeq) return false; // a newer load has started; drop this result
      if (data.success && Array.isArray(data.tree)) {
        currentTree = data.tree.filter(i => i.path.startsWith('content/') || i.path.startsWith('cover/'));
        // Same token shape as tree_head (branch heads joined with ':'); the poll re-syncs it if the order differs.
        if (data.heads && typeof data.heads === 'object' && Object.keys(data.heads).length) lastTreeHead = Object.values(data.heads).join(':');
        else if (data.headSha) lastTreeHead = data.headSha;
        if (!opts.silent) selectedFiles.clear();
        renderBrowser();
        updateBulkDeleteUI();
        window.dispatchEvent(new CustomEvent('admin:tree', { detail: { tree: currentTree, mount: data.mount || mode, mountConfig: data.mountConfig || null } }));
        if (!opts.silent) statusText.textContent = `Repository loaded (${data.mount || mode}).`;
        const statusTag = document.getElementById('mountStatusTag');
        if (statusTag) {
          statusTag.textContent = `● ${data.mount || mode} MOUNTED`;
        }
        return true;
      }
      statusText.textContent = 'Failed to load tree: ' + (data.error || 'unknown error');
      return false;
    }

    // Files view auto-refresh: one poll timer, plus focus and visibility triggers.
    let treeHeadCheckBusy = false;
    async function checkTreeHead() {
      if (treeHeadCheckBusy || adminWriteInProgress > 0 || !sessionToken) return;
      if (document.visibilityState !== 'visible') return;
      const viewFiles = document.getElementById('viewFiles');
      if (!viewFiles || !viewFiles.classList.contains('active')) return;
      treeHeadCheckBusy = true;
      try {
        const head = await adminAction('tree_head', { mount: window.currentMountMode }, { quiet: true, timeoutMs: 15000 });
        if (head.success && head.sha && head.sha !== lastTreeHead && adminWriteInProgress === 0) {
          const loaded = await loadTree({ silent: true });
          if (loaded) lastTreeHead = head.sha;
        }
      } finally {
        treeHeadCheckBusy = false;
      }
    }
    if (!window._treeHeadPollTimer) {
      window._treeHeadPollTimer = setInterval(checkTreeHead, 30000);
      window.addEventListener('focus', checkTreeHead);
      document.addEventListener('visibilitychange', () => {
        if (document.visibilityState === 'visible') checkTreeHead();
      });
    }

    window.renderBrowser = renderBrowser;
    function renderBrowser() {
      fileBrowser.innerHTML = '';
      // A newer render invalidates any chunks still queued from an older one.
      const fileRenderToken = window._fileRenderToken = (window._fileRenderToken || 0) + 1;
      
      // Touch-friendly Breadcrumbs with Pills
      const pathRootEl = document.getElementById('pathRoot');
      if (pathRootEl) {
        pathRootEl.className = currentPath === '' ? 'path-current' : 'path-link';
        pathRootEl.onclick = () => { currentPath = ''; renderBrowser(); };
      }

      if (currentPath === '') {
        pathBreadcrumbs.innerHTML = '';
      } else {
        const parts = currentPath.replace(/\/+$/, '').split('/');
        let html = '';
        let buildPath = '';
        parts.forEach((p, i) => {
          buildPath += p + '/';
          const isLast = i === parts.length - 1;
          html += `<span class="path-separator">/</span><span class="${isLast ? 'path-current' : 'path-link'}" data-path="${buildPath}">${sanitize(p)}</span>`;
        });
        pathBreadcrumbs.innerHTML = html;
        
        pathBreadcrumbs.querySelectorAll('.path-link').forEach(el => {
          el.addEventListener('click', (e) => {
            e.stopPropagation();
            currentPath = el.getAttribute('data-path');
            renderBrowser();
          });
        });
      }

      // Map contents under current path
      let items = new Map();
      currentTree.forEach(item => {
        if (item.path.startsWith(currentPath)) {
          const remainder = item.path.substring(currentPath.length);
          if (remainder.length === 0) return;
          
          const parts = remainder.split('/');
          const name = parts[0];
          const isFile = parts.length === 1 && item.type === 'blob';
          // .gitkeep only marks an empty folder; the folder still shows through its path prefix.
          if (isFile && name === '.gitkeep') return;

          if (!items.has(name)) {
            items.set(name, {
              name: name,
              type: isFile ? 'file' : 'folder',
              path: currentPath + name + (isFile ? '' : '/'),
              sha: isFile ? item.sha : null,
              _repo: isFile ? item._repo : null,
              _synced: isFile ? item._synced : false
            });
          }
        }
      });

      const sortedItems = Array.from(items.values()).sort((a,b) => {
        if(a.type === b.type) return a.name.localeCompare(b.name);
        return a.type === 'folder' ? -1 : 1;
      });

      if (sortedItems.length === 0 && currentPath === '') {
        sortedItems.push({name: 'content', type: 'folder', path: 'content/', sha: null});
        sortedItems.push({name: 'cover', type: 'folder', path: 'cover/', sha: null});
      }

      itemCount.textContent = `${sortedItems.length} items`;

      // Parent Directory Item ("..") when inside a subfolder
      if (currentPath !== '') {
        const parentDiv = document.createElement('div');
        parentDiv.className = 'file-item file-item-parent';
        parentDiv.title = 'Up to parent directory';
        parentDiv.setAttribute('tabindex', '0');
        parentDiv.setAttribute('role', 'button');
        parentDiv.setAttribute('aria-label', 'Up to parent folder');

        parentDiv.innerHTML = `
          <div class="file-icon" style="color:var(--accent);">
            <svg viewBox="0 0 24 24" width="20" height="20" fill="none" stroke="currentColor" stroke-width="2.5" stroke-linecap="round" stroke-linejoin="round">
              <polyline points="15 18 9 12 15 6"></polyline>
            </svg>
          </div>
          <div class="file-name" style="font-weight:700; color:var(--text-main);">.. (Up to Parent Folder)</div>
        `;

        const goUp = () => {
          const trimmed = currentPath.replace(/\/+$/, '');
          const lastSlash = trimmed.lastIndexOf('/');
          currentPath = lastSlash >= 0 ? trimmed.substring(0, lastSlash + 1) : '';
          renderBrowser();
        };

        parentDiv.addEventListener('click', (e) => {
          e.stopPropagation();
          goUp();
        });
        parentDiv.addEventListener('keydown', (e) => {
          if (e.key === 'Enter' || e.key === ' ') {
            e.preventDefault();
            goUp();
          }
        });

        fileBrowser.appendChild(parentDiv);
      }

      // Empty folder display with large touch-friendly buttons
      if (sortedItems.length === 0 && currentPath !== '') {
        const emptyDiv = document.createElement('div');
        emptyDiv.className = 'file-browser-empty';
        emptyDiv.style.gridColumn = '1 / -1';
        emptyDiv.style.padding = '36px 16px';
        emptyDiv.style.textAlign = 'center';
        emptyDiv.style.color = 'var(--text-muted)';
        emptyDiv.innerHTML = `
          <div style="width:48px; height:48px; border-radius:50%; background:color-mix(in srgb, var(--c3) 15%, transparent); display:flex; align-items:center; justify-content:center; margin:0 auto 12px; color:var(--text-muted);">
            <svg viewBox="0 0 24 24" width="24" height="24" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round"><path d="M22 19a2 2 0 0 1-2 2H4a2 2 0 0 1-2-2V5a2 2 0 0 1 2-2h5l2 3h9a2 2 0 0 1 2 2z"></path></svg>
          </div>
          <div style="font-size:14px; font-weight:700; color:var(--text-main); margin-bottom:4px;">Folder is Empty</div>
          <div style="font-size:12px; margin-bottom:16px;">This folder is empty. Drop files here, or make a new file or folder.</div>
          <div style="display:flex; justify-content:center; gap:8px; flex-wrap:wrap;">
            <button class="btn-unified primary" id="btnEmptyUpload">Upload File</button>
            <button class="btn-unified" id="btnEmptyNewFile">New File</button>
            <button class="btn-unified" id="btnEmptyNewFolder">New Folder</button>
          </div>
        `;
        emptyDiv.querySelector('#btnEmptyUpload').onclick = () => document.getElementById('fileInput').click();
        emptyDiv.querySelector('#btnEmptyNewFile').onclick = () => document.getElementById('btnNewFile').click();
        emptyDiv.querySelector('#btnEmptyNewFolder').onclick = () => document.getElementById('btnNewFolder').click();
        fileBrowser.appendChild(emptyDiv);
      }

      const fileFrag = document.createDocumentFragment();
      const renderFileItem = item => {
        const div = document.createElement('div');
        const isChecked = selectedFiles.has(item.path);
        div.className = 'file-item' + (isChecked ? ' selected' : '');
        div.setAttribute('tabindex', '0');
        div.setAttribute('role', 'button');
        div.setAttribute('data-path', item.path);
        div.setAttribute('data-type', item.type);
        div.setAttribute('aria-label', `${item.type === 'folder' ? 'Folder' : 'File'}: ${item.name}`);
        
        let icon = '';
        const isImg = item.name.match(/\.(jpg|jpeg|png|gif|webp)$/i);
        if (item.type === 'folder') {
          icon = '<svg viewBox="0 0 24 24" width="20" height="20" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><path d="M22 19a2 2 0 0 1-2 2H4a2 2 0 0 1-2-2V5a2 2 0 0 1 2-2h5l2 3h9a2 2 0 0 1 2 2z"></path></svg>';
        } else if (isImg) {
          icon = '<svg viewBox="0 0 24 24" width="20" height="20" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><rect x="3" y="3" width="18" height="18" rx="2" ry="2"></rect><circle cx="8.5" cy="8.5" r="1.5"></circle><polyline points="21 15 16 10 5 21"></polyline></svg>';
        } else if (item.name.endsWith('.html')) {
          icon = '<svg viewBox="0 0 24 24" width="20" height="20" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><polyline points="16 18 22 12 16 6"></polyline><polyline points="8 6 2 12 8 18"></polyline></svg>';
        } else {
          icon = '<svg viewBox="0 0 24 24" width="20" height="20" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><path d="M13 2H6a2 2 0 0 0-2 2v16a2 2 0 0 0 2 2h12a2 2 0 0 0 2-2V9z"></path><polyline points="13 2 13 9 20 9"></polyline></svg>';
        }
        
        let cbHtml = '';
        if (item.type !== 'folder') {
          cbHtml = `
            <div class="file-checkbox-wrap" title="Select item">
              <input type="checkbox" class="file-checkbox" data-path="${item.path}" data-sha="${item.sha || ''}" ${isChecked ? 'checked' : ''} aria-label="Select ${sanitize(item.name)}">
            </div>
          `;
        }

        let repoTagHtml = '';
        if (item.type !== 'folder') {
          if (item._synced) {
            repoTagHtml = '<span class="repo-tag synced" title="Synced across CONTENT & MAIN repositories">SYNCED</span>';
          } else if (item._repo === 'MR-CAPSULES-CONTENT') {
            repoTagHtml = '<span class="repo-tag content-repo" title="Hosted in Primary CONTENT Repository">CONTENT</span>';
          } else if (item._repo === 'MR-CAPSULES') {
            repoTagHtml = '<span class="repo-tag main-repo" title="Hosted in MAIN Engine Repository">MAIN</span>';
          }
        }
        
        div.innerHTML = `
          ${cbHtml}
          <div class="file-icon">${icon}</div>
          <div class="file-name" title="${sanitize(item.name)}">
            ${sanitize(item.name)}
            ${repoTagHtml}
          </div>
          <div class="file-actions">
            <button class="btn btn-actions" type="button" title="Actions" aria-label="Actions for ${sanitize(item.name)}" data-json='${encodeURIComponent(JSON.stringify(item))}'>
              <svg viewBox="0 0 24 24" width="16" height="16" fill="currentColor">
                <circle cx="12" cy="5" r="2"></circle>
                <circle cx="12" cy="12" r="2"></circle>
                <circle cx="12" cy="19" r="2"></circle>
              </svg>
            </button>
          </div>
        `;

        const activateItem = () => {
          if (item.type === 'folder') {
            currentPath = item.path;
            renderBrowser();
          } else {
            showPreview(item, isImg);
          }
        };

        const cb = div.querySelector('.file-checkbox');
        const cbWrap = div.querySelector('.file-checkbox-wrap');
        const toggleSelection = (e) => {
          if (e) e.stopPropagation();
          if (cb) {
            const willCheck = !selectedFiles.has(item.path);
            cb.checked = willCheck;
            if (willCheck) selectedFiles.add(item.path);
            else selectedFiles.delete(item.path);
            div.classList.toggle('selected', willCheck);
            updateBulkDeleteUI();
          }
        };

        if (cbWrap) {
          cbWrap.onclick = (e) => toggleSelection(e);
        }
        if (cb) {
          cb.onclick = (e) => e.stopPropagation();
          cb.onchange = (e) => {
            e.stopPropagation();
            if (e.target.checked) selectedFiles.add(item.path);
            else selectedFiles.delete(item.path);
            div.classList.toggle('selected', e.target.checked);
            updateBulkDeleteUI();
          };
        }

        const btnAct = div.querySelector('.btn-actions');
        if (btnAct) {
          btnAct.onclick = (e) => {
            e.stopPropagation();
            openContextModal(item);
          };
        }

        // Touch Long-Press Handling (500ms hold triggers context menu)
        let touchStartX = 0;
        let touchStartY = 0;
        let touchTimer = null;
        let isLongPress = false;

        div.addEventListener('touchstart', (e) => {
          if (e.target.closest('.file-checkbox-wrap') || e.target.closest('.btn-actions')) return;
          isLongPress = false;
          touchStartX = e.touches[0].clientX;
          touchStartY = e.touches[0].clientY;
          touchTimer = setTimeout(() => {
            isLongPress = true;
            if (navigator.vibrate) {
              try { navigator.vibrate(40); } catch(ex) {}
            }
            openContextModal(item);
          }, 500);
        }, { passive: true });

        div.addEventListener('touchmove', (e) => {
          const moveX = Math.abs(e.touches[0].clientX - touchStartX);
          const moveY = Math.abs(e.touches[0].clientY - touchStartY);
          if (moveX > 10 || moveY > 10) {
            clearTimeout(touchTimer);
          }
        }, { passive: true });

        div.addEventListener('touchend', (e) => {
          clearTimeout(touchTimer);
          if (isLongPress) {
            e.preventDefault();
            e.stopPropagation();
          }
        });

        div.addEventListener('touchcancel', () => {
          clearTimeout(touchTimer);
        });

        // Mouse & General Click Handler (entire card/row is active!)
        div.addEventListener('click', (e) => {
          if (isLongPress) {
            isLongPress = false;
            return;
          }
          if (e.target.closest('.file-checkbox-wrap') || e.target.closest('.btn-actions')) {
            return;
          }
          activateItem();
        });

        // Mouse Right-Click Context Menu
        div.addEventListener('contextmenu', (e) => {
          e.preventDefault();
          e.stopPropagation();
          openContextModal(item);
        });

        // Keyboard Support (Enter to open, Space to select)
        div.addEventListener('keydown', (e) => {
          if (e.key === 'Enter') {
            e.preventDefault();
            activateItem();
          } else if (e.key === ' ') {
            e.preventDefault();
            toggleSelection(e);
          }
        });

        fileFrag.appendChild(div);
      };

      // Items go in 200 at a time; each chunk is inserted once and yields before the next.
      const FILE_CHUNK = 200;
      let fileIndex = 0;
      const renderFileChunk = () => {
        if (fileRenderToken !== window._fileRenderToken) return;
        const end = Math.min(fileIndex + FILE_CHUNK, sortedItems.length);
        for (; fileIndex < end; fileIndex++) renderFileItem(sortedItems[fileIndex]);
        fileBrowser.appendChild(fileFrag);
        if (fileIndex < sortedItems.length) {
          yieldToMain().then(renderFileChunk);
        } else {
          updateBulkDeleteUI();
        }
      };
      renderFileChunk();
    }

    function openContextModal(item) {
      const modal = document.getElementById('contextModal');
      const container = document.getElementById('contextActions');
      document.getElementById('contextTitle').textContent = item.name;
      
      let html = '';
      if (item.type === 'folder') {
        html += `<button class="btn-unified primary" id="ctxOpenFolder">
          <svg viewBox="0 0 24 24" width="14" height="14" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M22 19a2 2 0 0 1-2 2H4a2 2 0 0 1-2-2V5a2 2 0 0 1 2-2h5l2 3h9a2 2 0 0 1 2 2z"></path><polyline points="9 13 12 10 15 13"></polyline></svg>
          <span>Open Folder</span>
        </button>`;
        html += `<button class="btn-unified" id="ctxRenameFolder">
          <svg viewBox="0 0 24 24" width="14" height="14" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M17 3a2.828 2.828 0 1 1 4 4L7.5 20.5 2 22l1.5-5.5L17 3z"></path></svg>
          <span>Rename Folder</span>
        </button>`;
      } else {
        if (item.name.endsWith('.html')) {
          html += `<button class="btn-unified primary" id="ctxPreview">
            <svg viewBox="0 0 24 24" width="14" height="14" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M1 12s4-8 11-8 11 8 11 8-4 8-11 8-11-8-11-8z"></path><circle cx="12" cy="12" r="3"></circle></svg>
            <span>Preview Module</span>
          </button>`;
          html += `<button class="btn-unified" id="ctxEdit">
            <svg viewBox="0 0 24 24" width="14" height="14" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M12 20h9"></path><path d="M16.5 3.5a2.121 2.121 0 0 1 3 3L7 19l-4 1 1-4L16.5 3.5z"></path></svg>
            <span>Edit Code</span>
          </button>`;
        }
        html += `<button class="btn-unified primary" id="ctxCreateTask">
          <svg viewBox="0 0 24 24" width="14" height="14" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><line x1="12" y1="5" x2="12" y2="19"></line><line x1="5" y1="12" x2="19" y2="12"></line></svg>
          <span>Create Task</span>
        </button>`;
        html += `<button class="btn-unified" id="ctxDownload">
          <svg viewBox="0 0 24 24" width="14" height="14" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M21 15v4a2 2 0 0 1-2 2H5a2 2 0 0 1-2-2V8a2 2 0 0 1 2-2h6"></path><polyline points="7 10 12 15 17 10"></polyline><line x1="12" y1="15" x2="12" y2="3"></line></svg>
          <span>Download</span>
        </button>`;
        html += `<button class="btn-unified" id="ctxMove">
          <svg viewBox="0 0 24 24" width="14" height="14" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><polyline points="5 9 2 12 5 15"></polyline><polyline points="9 5 12 2 15 5"></polyline><polyline points="15 19 12 22 9 19"></polyline><polyline points="19 9 22 12 19 15"></polyline><line x1="2" y1="12" x2="22" y2="12"></line><line x1="12" y1="2" x2="12" y2="22"></line></svg>
          <span>Move</span>
        </button>`;
        html += `<button class="btn-unified" id="ctxRename">
          <svg viewBox="0 0 24 24" width="14" height="14" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M17 3a2.828 2.828 0 1 1 4 4L7.5 20.5 2 22l1.5-5.5L17 3z"></path></svg>
          <span>Rename</span>
        </button>`;
      }
      html += `<button class="btn-unified danger" id="ctxDelete">
        <svg viewBox="0 0 24 24" width="14" height="14" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><polyline points="3 6 5 6 21 6"></polyline><path d="M19 6v14a2 2 0 0 1-2 2H7a2 2 0 0 1-2-2V6m3 0V4a2 2 0 0 1 2-2h4a2 2 0 0 1 2 2v2"></path></svg>
        <span>${item.type === 'folder' ? 'Delete Folder' : 'Delete'}</span>
      </button>`;
      container.innerHTML = html;
      
      ModalManager.open(modal);
      
      const contextCancelBtn = document.getElementById('contextCancel');
      if (contextCancelBtn) {
        contextCancelBtn.onclick = () => ModalManager.close(modal);
      }
      
      if (document.getElementById('ctxOpenFolder')) {
        document.getElementById('ctxOpenFolder').onclick = () => {
          ModalManager.close(modal);
          currentPath = item.path;
          renderBrowser();
        };
      }
      if (document.getElementById('ctxRenameFolder')) {
        document.getElementById('ctxRenameFolder').onclick = async () => {
          ModalManager.close(modal);
          const currentFolderName = item.name.replace(/\/$/, '');
          const newName = await customPrompt("Enter new folder name:", currentFolderName);
          if (!newName || newName.trim() === '' || newName.trim() === currentFolderName) return;
          const cleanNewName = newName.trim().replace(/[\\/]/g, '');
          const cleanPath = item.path.replace(/\/$/, '');
          const lastSlash = cleanPath.lastIndexOf('/');
          const parentDir = lastSlash >= 0 ? cleanPath.substring(0, lastSlash + 1) : '';
          const newFolderPath = parentDir + cleanNewName + '/';

          statusText.textContent = `Renaming folder to ${cleanNewName}...`;
          const renameRes = await renameWithOverwrite('rename_folder', { oldPath: item.path, newPath: newFolderPath, repo: folderRepo(item.path) });
          await finishWrite('Rename folder', renameRes);
        };
      }
      if (document.getElementById('ctxPreview')) {
        document.getElementById('ctxPreview').onclick = async () => {
          ModalManager.close(modal);
          showPreview(item, false);
        };
      }
      if (document.getElementById('ctxEdit')) {
        document.getElementById('ctxEdit').onclick = async () => {
          ModalManager.close(modal);
          openEditor(item);
        };
      }
      if (document.getElementById('ctxDownload')) {
        document.getElementById('ctxDownload').onclick = async () => {
          ModalManager.close(modal);
          try {
            const blob = await fetchFileSecureBlob(item.path, 'application/octet-stream', item._repo);
            const url = window.URL.createObjectURL(blob);
            const a = document.createElement('a'); a.href = url; a.download = item.name;
            document.body.appendChild(a); a.click(); document.body.removeChild(a);
            window.URL.revokeObjectURL(url);
          } catch(e) {
            console.error(e);
            showToast('Download via API failed. Opening fallback...', 'error');
            window.open(`${GITHUB_RAW_BASE}/${item.path}`, '_blank');
          }
        };
      }
      if (document.getElementById('ctxMove')) {
        document.getElementById('ctxMove').onclick = async (e) => {
          ModalManager.close(modal);
          const cleanPath = item.path.replace(/^\/+/, '');
          const lastSlash = cleanPath.lastIndexOf('/');
          const currentDir = lastSlash >= 0 ? cleanPath.substring(0, lastSlash + 1) : '';
          const newDir = await customPrompt("Enter new directory path (e.g. content/semester 1/):", currentDir || currentPath);
          if (!newDir || newDir.trim() === '' || newDir.trim() === currentDir) return;
          const cleanDir = newDir.trim().replace(/\\/g, '/').replace(/^\/+/, '').replace(/\/+$/, '') + '/';
          statusText.textContent = `Moving file to ${cleanDir}...`;
          const moveRes = await renameWithOverwrite('rename_file', { path: item.path, newPath: cleanDir + item.name, repo: item._repo });
          await finishWrite('Move', moveRes);
        };
      }
      if (document.getElementById('ctxRename')) {
        document.getElementById('ctxRename').onclick = async () => {
          ModalManager.close(modal);
          const newName = await customPrompt("Enter new file name:", item.name);
          if (!newName || newName.trim() === '' || newName.trim() === item.name) return;
          const cleanName = newName.trim().replace(/[\\/]/g, '');
          const cleanPath = item.path.replace(/^\/+/, '');
          const lastSlash = cleanPath.lastIndexOf('/');
          const parentDir = lastSlash >= 0 ? cleanPath.substring(0, lastSlash + 1) : '';
          const newPath = parentDir + cleanName;
          statusText.textContent = `Renaming file to ${cleanName}...`;
          const renameRes = await renameWithOverwrite('rename_file', { path: item.path, newPath: newPath, repo: item._repo });
          await finishWrite('Rename', renameRes);
        };
      }
      if (document.getElementById('ctxCreateTask')) {
        document.getElementById('ctxCreateTask').onclick = () => {
          ModalManager.close(modal);
          window._prefilledTaskPath = item.path;
          const tasksTab = document.querySelector('.tab[data-target="viewTasks"]');
          if (tasksTab) tasksTab.click();
          if (typeof createNewTaskPrompt === 'function') {
             createNewTaskPrompt();
          } else {
             const btnCreate = document.getElementById('btnCreateTask');
             if (btnCreate) btnCreate.click();
          }
        };
      }
      if (document.getElementById('ctxDelete')) {
        document.getElementById('ctxDelete').onclick = async () => {
          ModalManager.close(modal);
          if (item.type === 'folder') {
            const folderFiles = currentTree.filter(f => f.path.startsWith(item.path) && f.type === 'blob');
            if (folderFiles.length === 0) {
              customAlert('Folder is already empty.');
              return;
            }
            if (!await customConfirm(`Delete folder "${item.name}" and all ${folderFiles.length} files inside? This cannot be undone.`)) return;
            statusText.textContent = `Deleting ${folderFiles.length} files...`;
            await runDeletion(planDeletion([], [item.path]), 'Delete folder');
            return;
          }
          if(await customConfirm('Delete ' + item.path + '?')) {
            statusText.textContent = `Deleting ${item.name}...`;
            const delRes = await adminAction('delete', { path: item.path, repo: item._repo }, { quiet: true });
            await finishWrite('Delete', delRes);
          }
        };
      }
    }
