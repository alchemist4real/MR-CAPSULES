// Chunked upload, new file and new folder
    // Files over 2 MB go in 2 MB slices: upload_init, upload_chunk per slice, then upload_commit.
    async function uploadFileChunked(file, path, repo, label) {
      const totalChunks = Math.ceil(file.size / ADMIN_CHUNK_BYTES);
      const init = await adminAction('upload_init', { path, totalChunks, totalBytes: file.size, repo }, { quiet: true });
      if (!init.success) return init;
      const chunkShas = [];
      for (let index = 1; index <= totalChunks; index++) {
        statusText.textContent = `Uploading ${label}: chunk ${index}/${totalChunks}`;
        const start = (index - 1) * ADMIN_CHUNK_BYTES;
        const chunkBase64 = await readBlobAsBase64(file.slice(start, Math.min(start + ADMIN_CHUNK_BYTES, file.size)));
        if (chunkBase64.length > (init.maxChunkBase64 || 3000000)) return { success: false, error: 'Chunk is larger than the server allows', code: 'too_large' };
        const part = await adminAction('upload_chunk', { uploadId: init.uploadId, index, chunkBase64, repo }, { quiet: true });
        if (!part.success) return part;
        chunkShas.push(part.blobSha);
      }
      statusText.textContent = `Uploading ${label}: committing...`;
      return adminAction('upload_commit', { uploadId: init.uploadId, path, chunkShas, repo }, { quiet: true });
    }

    async function uploadFilesSequential(files) {
      const basePath = currentPath ? (currentPath.endsWith('/') ? currentPath : currentPath + '/') : 'content/';
      const repo = writeRepoForFolder(basePath);
      const total = files.length;
      const failures = [];
      let okCount = 0;
      let lastOk = null;
      let maybeSaved = false;

      for (let i = 0; i < total; i++) {
        const file = files[i];
        const path = basePath + file.name;
        statusText.textContent = `Uploading ${file.name} (${i + 1}/${total})...`;
        let res;
        try {
          if (file.size <= ADMIN_CHUNK_BYTES) {
            const contentBase64 = await readBlobAsBase64(file);
            res = await adminAction('upload', { path, contentBase64, repo }, { quiet: true });
          } else {
            res = await uploadFileChunked(file, path, repo, file.name);
          }
        } catch (e) {
          res = { success: false, error: e.message };
        }
        if (res.success) {
          okCount++;
          lastOk = res;
        } else {
          failures.push(`${file.name} (${res.error || 'failed'})`);
          if (res.maybeSaved) maybeSaved = true;
        }
      }

      statusText.textContent = `Upload finished. Synchronizing repository...`;
      // Pin to the last commit; if a timed-out upload may have landed, list the current head instead.
      await (maybeSaved ? loadTree() : reloadAfterWrite(lastOk));
      if (failures.length === 0) {
        showToast(`${okCount}/${total} uploaded`, 'success');
      } else {
        showToast(`${okCount}/${total} uploaded; failed: ${failures.join(', ')}`, 'error');
      }
    }

    const btnUpload = document.getElementById('btnUpload');
    if (btnUpload) btnUpload.onclick = () => fileInput.click();
    fileInput.onchange = (e) => {
      if (e.target.files.length > 0) {
        uploadFilesSequential(Array.from(e.target.files));
      }
    };

    const btnNewFile = document.getElementById('btnNewFile');
    if (btnNewFile) {
      btnNewFile.onclick = async () => {
        const name = await customPrompt("Enter new file name (e.g. Topic_Name.html):");
        if (name && name.trim()) {
          let fileName = name.trim().replace(/^\/+/, '');
          if (!fileName.includes('.')) {
            fileName += '.html';
          }
          const basePath = currentPath ? (currentPath.endsWith('/') ? currentPath : currentPath + '/') : 'content/';
          const path = basePath + fileName;
          const defaultContent = `<!DOCTYPE html>\n<html lang="en">\n<head>\n  <meta charset="UTF-8">\n  <meta name="viewport" content="width=device-width, initial-scale=1.0">\n  <title>${fileName.replace(/\.[^/.]+$/, '')}</title>\n</head>\n<body>\n  <h1>${fileName.replace(/\.[^/.]+$/, '')}</h1>\n  <p>New module content</p>\n</body>\n</html>\n`;
          const base64 = utf8ToBase64(defaultContent);
          statusText.textContent = `Creating ${fileName}...`;
          // overwrite:false so an existing file is never replaced silently.
          const createRes = await adminAction('create_file', { path, contentBase64: base64, repo: writeRepoForFolder(basePath), overwrite: false }, { quiet: true });
          if (!(await finishWrite('Create file', createRes))) return;
          statusText.textContent = `Created ${fileName}`;

          const createdItem = currentTree.find(i => i.path === path && i.type === 'blob') || { name: fileName, path, sha: null };
          openEditor(createdItem);
        }
      };
    }

    const btnNewFolder = document.getElementById('btnNewFolder');
    if (btnNewFolder) {
      btnNewFolder.onclick = async () => {
        const name = await customPrompt("Enter new folder name:");
        if (name && name.trim()) {
          const folderName = name.trim().replace(/^\/+|\/+$/g, '');
          const basePath = currentPath ? (currentPath.endsWith('/') ? currentPath : currentPath + '/') : 'content/';
          // The server appends /.gitkeep once.
          const path = basePath + folderName;
          statusText.textContent = `Creating folder ${folderName}...`;
          const folderRes = await adminAction('create_folder', { path, repo: writeRepoForFolder(basePath) }, { quiet: true });
          if (await finishWrite('Create folder', folderRes)) statusText.textContent = `Folder ${folderName} created`;
        }
      };
    };
