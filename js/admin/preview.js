// File preview modal

    // The loading and error pages shown in the preview frame before the module
    // itself. Avocado keeps its dark panel; Chrome gets the palette's silver.
    function previewShell(kind, html) {
      if (document.documentElement.getAttribute('data-theme') === 'chrome') {
        const cs = getComputedStyle(document.documentElement);
        const c1 = cs.getPropertyValue('--c1').trim() || '#ECEEF1';
        const c3 = cs.getPropertyValue('--c3').trim() || '#3A414B';
        const c4 = cs.getPropertyValue('--c4').trim() || '#1B1F25';
        return kind === 'error'
          ? `<!DOCTYPE html><html><body style="padding:24px;color:${c4};font-family:sans-serif;background:${c1};">${html}</body></html>`
          : `<!DOCTYPE html><html><body style="display:flex;align-items:center;justify-content:center;height:100vh;margin:0;font-family:sans-serif;color:${c3};background:${c1};">${html}</body></html>`;
      }
      return kind === 'error'
        ? `<!DOCTYPE html><html><body style="padding:24px;color:#f85149;font-family:sans-serif;background:#161b2e;">${html}</body></html>`
        : `<!DOCTYPE html><html><body style="display:flex;align-items:center;justify-content:center;height:100vh;margin:0;font-family:sans-serif;color:#888;background:#161b2e;">${html}</body></html>`;
    }

    window.showPreview = showPreview;
    async function showPreview(item, isImg) {
      if (!isImg && (item.name.endsWith('.css') || item.name.endsWith('.js'))) {
        openEditor(item);
        return;
      }
      
      const modal = document.getElementById('lightboxModal');
      const img = document.getElementById('lightboxImage');
      const txt = document.getElementById('lightboxText');
      const frame = document.getElementById('lightboxFrame');
      
      img.classList.add('hidden');
      txt.classList.add('hidden');
      if (frame) frame.classList.add('hidden');
      ModalManager.open(modal);

      const rawUrl = `${GITHUB_RAW_BASE}/${encodeURI(item.path)}`;

      // Update Header
      document.getElementById('lightboxFilename').textContent = item.name;
      
      document.getElementById('lightboxBtnNewTab').onclick = async () => {
        if (item.name.endsWith('.html')) {
          try {
            const text = await fetchFileSecureText(item.path, item._repo);
            // Wrap in a sandboxed iframe: a bare blob: URL would run with the admin origin.
            const esc = sandboxPreviewHtml(text).replace(/&/g, '&amp;').replace(/"/g, '&quot;');
            const wrapper = '<!DOCTYPE html><html><head><meta charset="utf-8"><style>html,body{margin:0;height:100%}iframe{border:0;width:100%;height:100%;display:block}</style></head>' +
              '<body><iframe sandbox="allow-scripts allow-forms allow-modals allow-popups allow-popups-to-escape-sandbox" srcdoc="' + esc + '"></iframe></body></html>';
            const blobUrl = window.URL.createObjectURL(new Blob([wrapper], { type: 'text/html;charset=utf-8' }));
            window.open(blobUrl, '_blank', 'noopener');
            setTimeout(() => window.URL.revokeObjectURL(blobUrl), 60000);
          } catch(e) {
            window.open(rawUrl, '_blank');
          }
        } else {
          window.open(rawUrl, '_blank');
        }
      };
      document.getElementById('lightboxBtnDownload').onclick = async () => {
        try {
          const blob = await fetchFileSecureBlob(item.path, 'application/octet-stream', item._repo);
          const url = window.URL.createObjectURL(blob);
          const a = document.createElement('a'); a.href = url; a.download = item.name;
          document.body.appendChild(a); a.click(); document.body.removeChild(a);
          window.URL.revokeObjectURL(url);
        } catch(e) {
          console.error(e);
          showToast("Couldn't download. Opening GitHub…", 'error');
          window.open(rawUrl, '_blank');
        }
      };

      if (isImg) {
        img.src = rawUrl;
        img.classList.remove('hidden');
      } else if (item.name.endsWith('.html')) {
        if (frame) {
          frame.classList.remove('hidden');
          frame.srcdoc = previewShell('loading', 'LOADING…');
          try {
            let text = await fetchFileSecureText(item.path, item._repo);
            const cleanPath = item.path.replace(/^\/+/, '');
            const lastSlash = cleanPath.lastIndexOf('/');
            const encodedDir = lastSlash >= 0 ? cleanPath.substring(0, lastSlash + 1).split('/').map(s => encodeURIComponent(s)).join('/') : '';
            const usedRepo = item._repo || 'MR-CAPSULES-CONTENT';
            const baseHref = `https://cdn.jsdelivr.net/gh/alchemist4real/${usedRepo}@main/${encodedDir}`;
            if (baseHref && !text.includes('<base ') && !text.includes('<base>')) {
              if (/<head[^>]*>/i.test(text)) {
                text = text.replace(/(<head[^>]*>)/i, `$1\n  <base href="${baseHref}">`);
              } else {
                text = `<base href="${baseHref}">\n` + text;
              }
            }
            frame.srcdoc = sandboxPreviewHtml(text);
          } catch(e) {
            frame.srcdoc = previewShell('error', `<h3>Couldn't load the preview.</h3><p>${sanitize(e.message)}</p>`);
          }
        } else {
          openEditor(item);
        }
      } else {
        txt.textContent = "LOADING…";
        txt.classList.remove('hidden');
        try {
          const text = await fetchFileSecureText(item.path, item._repo);
          txt.textContent = text;
        } catch(e) {
          const contentRepo = window.CONTENT_REPO_URL || 'https://github.com/alchemist4real/MR-CAPSULES-CONTENT';
          txt.textContent = "Couldn't load the file. Open it on GitHub: " + `${contentRepo}/blob/main/${item.path}`;
        }
      }
    }
