// View toggle, bulk select/delete, drag and drop, lightbox
    
    document.getElementById('btnToggleView').onclick = () => {
      isGridMode = !isGridMode;
      if (isGridMode) {
        fileBrowser.classList.add('grid-mode');
        document.getElementById('iconList').innerHTML = '<rect x="3" y="3" width="7" height="7"></rect><rect x="14" y="3" width="7" height="7"></rect><rect x="14" y="14" width="7" height="7"></rect><rect x="3" y="14" width="7" height="7"></rect>';
      } else {
        fileBrowser.classList.remove('grid-mode');
        document.getElementById('iconList').innerHTML = '<line x1="8" y1="6" x2="21" y2="6"></line><line x1="8" y1="12" x2="21" y2="12"></line><line x1="8" y1="18" x2="21" y2="18"></line><line x1="3" y1="6" x2="3.01" y2="6"></line><line x1="3" y1="12" x2="3.01" y2="12"></line><line x1="3" y1="18" x2="3.01" y2="18"></line>';
      }
    };

    document.getElementById('btnBulkDelete').onclick = async () => {
      if (selectedFiles.size === 0) return;
      if (!(await customConfirm(`Delete ${selectedFiles.size} selected items? This cannot be undone.`))) return;
      
      // Folder selections end in '/' and are not tree entries; they are deleted with their contents.
      const fileItems = [];
      const folderPaths = [];
      selectedFiles.forEach(path => {
        if (path.endsWith('/')) {
          folderPaths.push(path);
          return;
        }
        const item = currentTree.find(i => i.path === path && i.type === 'blob');
        if (item) fileItems.push(item);
      });
      const groups = planDeletion(fileItems, folderPaths);

      const btn = document.getElementById('btnBulkDelete');
      const originalText = btn.innerHTML;
      btn.textContent = 'Deleting...';
      try {
        const ok = await runDeletion(groups, 'Bulk delete');
        if (ok) {
          selectedFiles.clear();
          updateBulkDeleteUI();
        }
      } finally {
        btn.innerHTML = originalText;
      }
    };

    const btnSelectAll = document.getElementById('btnSelectAll');
    if (btnSelectAll) {
      btnSelectAll.onclick = () => {
        const visibleItems = Array.from(document.querySelectorAll('.file-item:not(.file-item-parent):not(.hidden)'));
        if (visibleItems.length === 0) return;

        const allSelected = visibleItems.every(el => {
          const cb = el.querySelector('.file-checkbox');
          return cb && cb.checked;
        });

        visibleItems.forEach(el => {
          const path = el.getAttribute('data-path');
          const cb = el.querySelector('.file-checkbox');
          if (allSelected) {
            if (path) selectedFiles.delete(path);
            if (cb) cb.checked = false;
            el.classList.remove('selected');
          } else {
            if (path) selectedFiles.add(path);
            if (cb) cb.checked = true;
            el.classList.add('selected');
          }
        });

        updateBulkDeleteUI();
      };
    };

    const viewFilesEl = document.getElementById('viewFiles');
    const dragOverlay = document.getElementById('dragOverlay');
    
    viewFilesEl.addEventListener('dragover', (e) => {
      e.preventDefault();
      dragOverlay.classList.add('drag-active');
    });
    viewFilesEl.addEventListener('dragleave', (e) => {
      e.preventDefault();
      if (e.relatedTarget && !viewFilesEl.contains(e.relatedTarget)) {
        dragOverlay.classList.remove('drag-active');
      }
    });
    viewFilesEl.addEventListener('drop', (e) => {
      e.preventDefault();
      dragOverlay.classList.remove('drag-active');
      if (e.dataTransfer.files && e.dataTransfer.files.length > 0) {
        uploadFilesSequential(Array.from(e.dataTransfer.files));
      }
    });

    document.getElementById('lightboxClose').onclick = () => {
      const lb = document.getElementById('lightboxModal');
      if (window.ModalManager) ModalManager.close(lb);
      else {
        lb.classList.add('hidden');
        document.getElementById('lightboxImage').classList.add('hidden');
        document.getElementById('lightboxText').classList.add('hidden');
        const frame = document.getElementById('lightboxFrame');
        if (frame) {
          frame.classList.add('hidden');
          frame.srcdoc = '';
          frame.src = 'about:blank';
        }
      }
    };

    const lbWrapper = document.getElementById('lightboxContentWrapper');
    if (lbWrapper) {
      lbWrapper.addEventListener('click', (e) => {
        if (e.target === lbWrapper) {
          const lb = document.getElementById('lightboxModal');
          if (window.ModalManager) ModalManager.close(lb);
          else document.getElementById('lightboxClose').click();
        }
      });
    }

    function updateBulkDeleteUI() {
      const btnBulk = document.getElementById('btnBulkDelete');
      const btnAll = document.getElementById('btnSelectAll');
      const selectAllText = document.getElementById('selectAllText');
      const bulkCount = document.getElementById('bulkCount');

      const visibleItems = Array.from(document.querySelectorAll('.file-item:not(.file-item-parent):not(.hidden)'));

      if (btnAll) {
        if (visibleItems.length > 0) {
          btnAll.style.display = 'inline-flex';
          const allSelected = visibleItems.every(el => {
            const cb = el.querySelector('.file-checkbox');
            return cb && cb.checked;
          });
          if (selectAllText) {
            selectAllText.textContent = allSelected ? 'Deselect All' : 'Select All';
          }
        } else {
          btnAll.style.display = 'none';
        }
      }

      if (btnBulk) {
        if (selectedFiles.size > 0) {
          btnBulk.classList.remove('hidden');
          btnBulk.style.display = 'inline-flex';
          if (bulkCount) bulkCount.textContent = selectedFiles.size;
        } else {
          btnBulk.classList.add('hidden');
          btnBulk.style.display = 'none';
        }
      }
    }
