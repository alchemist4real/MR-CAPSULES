// Code editor (CodeMirror) and live preview
    
    let editorLiveUpdateTimeout = null;
    let isFullscreen = false;

    window.openEditor = openEditor;
    async function openEditor(item) {
      window.currentEditorItem = item;
      const rawUrl = `${GITHUB_RAW_BASE}/${encodeURI(item.path)}`;
      const emodal = document.getElementById('editorModal');
      const emodalContainer = document.getElementById('editorModalContainer');
      document.getElementById('editorTitle').textContent = `Editing: ${item.name}`;
      ModalManager.open(emodal);
      
      const iframe = document.getElementById('editorPreview');
      
      try {
        await ensureCodeMirror();
      } catch (err) {
        showToast('Editor failed to load: ' + err.message, 'error');
        ModalManager.close(emodal);
        return;
      }

      if (!window.cmEditor) {
        window.cmEditor = CodeMirror.fromTextArea(document.getElementById('codeEditor'), {
          lineNumbers: true, 
          mode: "htmlmixed", 
          theme: "darcula",
          autoCloseBrackets: true,
          autoCloseTags: true,
          lineWrapping: true,
          extraKeys: {"Ctrl-F": "findPersistent"}
        });

        // Setup live preview debounce
        window.cmEditor.on("change", () => {
          clearTimeout(editorLiveUpdateTimeout);
          editorLiveUpdateTimeout = setTimeout(() => {
             if (window.currentEditorItem && window.currentEditorItem.name.endsWith('.html')) {
                iframe.srcdoc = sandboxPreviewHtml(window.cmEditor.getValue());
             }
          }, 800);
        });

        // Setup resizer
        const resizer = document.getElementById('editorResizer');
        const editorPane = document.getElementById('editorPane');
        const previewPane = document.getElementById('previewPane');
        const splitContainer = document.getElementById('editorSplitContainer');
        let isResizing = false;

        resizer.addEventListener('mousedown', (e) => {
          isResizing = true;
          resizer.classList.add('dragging');
          iframe.style.pointerEvents = 'none'; // Prevent iframe from swallowing mouse events
        });

        document.addEventListener('mousemove', (e) => {
          if (!isResizing) return;
          const containerRect = splitContainer.getBoundingClientRect();
          let newWidth = ((e.clientX - containerRect.left) / containerRect.width) * 100;
          if (newWidth < 10) newWidth = 10;
          if (newWidth > 90) newWidth = 90;
          editorPane.style.width = `${newWidth}%`;
          previewPane.style.width = `${100 - newWidth}%`;
        });

        document.addEventListener('mouseup', () => {
          if (isResizing) {
            isResizing = false;
            resizer.classList.remove('dragging');
            // Re-enable pointer events if it's not being dragged
            iframe.style.pointerEvents = 'auto';
            window.cmEditor.refresh();
          }
        });
      }
      
      // Save stays disabled until the file has loaded; the loaded sha and repo are what the save is checked against.
      const saveBtn = document.getElementById('editorSave');
      const editorDoc = { loaded: false, sha: null, repo: undefined };
      const loadEditorFile = async () => {
        editorDoc.loaded = false;
        saveBtn.disabled = true;
        const res = await adminAction('download', { path: item.path, repo: item._repo }, { quiet: true });
        let text = null;
        let loadError = res.success ? null : res.error;
        if (res.success) {
          try { text = decodeDownloadText(res); } catch (e) { loadError = e.message; }
        }
        if (text === null) {
          window.cmEditor.setValue("Error loading file: " + (loadError || 'Unknown error'));
          statusText.textContent = 'Failed to load file: ' + (loadError || 'Unknown error');
          return false;
        }
        editorDoc.sha = res.sha || null;
        editorDoc.repo = res.repo || item._repo || undefined;
        window.cmEditor.setValue(text);
        if (item.name.endsWith('.html')) {
           iframe.srcdoc = sandboxPreviewHtml(text);
        } else {
           iframe.srcdoc = `<html><body style="font-family:'Courier New', Courier, monospace; padding:20px;">Preview not available for this file type.</body></html>`;
        }
        editorDoc.loaded = true;
        saveBtn.disabled = false;
        return true;
      };
      await loadEditorFile();
      setTimeout(() => window.cmEditor.refresh(), 100);
      
      document.getElementById('editorFullscreen').onclick = () => {
         isFullscreen = !isFullscreen;
         if(isFullscreen) {
            emodalContainer.classList.add('fullscreen');
         } else {
            emodalContainer.classList.remove('fullscreen');
         }
         setTimeout(() => window.cmEditor.refresh(), 100);
      };

      document.getElementById('editorClose').onclick = () => ModalManager.close(emodal);
      document.getElementById('editorCancel').onclick = () => ModalManager.close(emodal);
      saveBtn.onclick = async () => {
        if (!editorDoc.loaded) return;
        const payload = {
          path: item.path,
          contentBase64: utf8ToBase64(window.cmEditor.getValue()),
          repo: editorDoc.repo,
          sha: editorDoc.sha,
          overwrite: false
        };
        const restoreSave = () => { saveBtn.disabled = false; saveBtn.textContent = 'Save Changes'; };
        saveBtn.disabled = true;
        saveBtn.textContent = 'Saving...';
        let res = await adminAction('upload', payload, { quiet: true });
        if (!res.success && (res.code === 'conflict' || res.code === 'exists')) {
          const overwrite = await customConfirm('This file changed on GitHub since you opened it. Overwrite with your version? (Cancel to reload and discard your edits)');
          if (!overwrite) {
            restoreSave();
            await loadEditorFile();
            return;
          }
          res = await adminAction('upload', { ...payload, overwrite: true }, { quiet: true });
        }
        if (res.success) {
          restoreSave();
          ModalManager.close(emodal);
          await reloadAfterWrite(res);
          return;
        }
        // Keep the modal open so the edits are not lost.
        restoreSave();
        if (res.maybeSaved) await loadTree({ silent: true });
        showToast('Save failed: ' + (res.error || 'Unknown error'), 'error');
      };
    }
    
