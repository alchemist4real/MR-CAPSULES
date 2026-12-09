// ToastManager and button loading helpers

    // ============================================================================
    // UNIFIED TOAST MANAGER
    // Enforces max 5 toast stack, textContent injection for XSS protection, 
    // auto-dismiss, progress bar controls, and zero-emoji SVG icons.
    // ============================================================================
    const ToastManager = (function () {
      const MAX_STACK = 5;
      const DEFAULT_DURATION = 3000;
      const activeToasts = [];

      function getContainer() {
        let container = document.getElementById('toastContainer');
        if (!container) {
          container = document.createElement('div');
          container.id = 'toastContainer';
          container.className = 'toast-container';
          document.body.appendChild(container);
        }
        return container;
      }

      function createIconSvg(type) {
        const svgMap = {
          success: '<polyline points="20 6 9 17 4 12"></polyline>',
          error: '<line x1="18" y1="6" x2="6" y2="18"></line><line x1="6" y1="6" x2="18" y2="18"></line>',
          warning: '<path d="M10.29 3.86L1.82 18a2 2 0 0 0 1.71 3h16.94a2 2 0 0 0 1.71-3L13.71 3.86a2 2 0 0 0-3.42 0z"></path><line x1="12" y1="9" x2="12" y2="13"></line><line x1="12" y1="17" x2="12.01" y2="17"></line>',
          info: '<circle cx="12" cy="12" r="10"></circle><line x1="12" y1="16" x2="12" y2="12"></line><line x1="12" y1="8" x2="12.01" y2="8"></line>'
        };
        const pathContent = svgMap[type] || svgMap.info;
        const svg = document.createElementNS('http://www.w3.org/2000/svg', 'svg');
        svg.setAttribute('class', `toast-icon toast-icon-${type}`);
        svg.setAttribute('viewBox', '0 0 24 24');
        svg.setAttribute('width', '14');
        svg.setAttribute('height', '14');
        svg.setAttribute('stroke', 'currentColor');
        svg.setAttribute('fill', 'none');
        svg.setAttribute('stroke-linecap', 'round');
        svg.setAttribute('stroke-linejoin', 'round');
        svg.innerHTML = pathContent;
        return svg;
      }

      function removeToast(toastObj) {
        const idx = activeToasts.indexOf(toastObj);
        if (idx === -1) return;
        
        activeToasts.splice(idx, 1);
        clearTimeout(toastObj.timeoutId);

        const el = toastObj.element;
        el.style.animation = 'toastOut 0.3s ease forwards';
        setTimeout(() => {
          if (el.parentNode) el.parentNode.removeChild(el);
        }, 300);
      }

      function show(msg, type = 'info', duration = DEFAULT_DURATION) {
        const container = getContainer();

        while (activeToasts.length >= MAX_STACK) {
          removeToast(activeToasts[0]);
        }

        const toast = document.createElement('div');
        toast.setAttribute('role', 'status');
        toast.setAttribute('aria-live', 'polite');
        toast.className = `toast toast-${type}`;

        const contentDiv = document.createElement('div');
        contentDiv.className = 'toast-content';

        const iconSpan = document.createElement('span');
        iconSpan.className = 'toast-icon-container';
        iconSpan.appendChild(createIconSvg(type));

        const msgSpan = document.createElement('span');
        msgSpan.className = 'toast-message';
        msgSpan.textContent = String(msg);

        contentDiv.appendChild(iconSpan);
        contentDiv.appendChild(msgSpan);

        const closeBtn = document.createElement('button');
        closeBtn.className = 'toast-close';
        closeBtn.setAttribute('aria-label', 'Close');
        closeBtn.innerHTML = '<svg viewBox="0 0 24 24" width="14" height="14" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><line x1="18" y1="6" x2="6" y2="18"></line><line x1="6" y1="6" x2="18" y2="18"></line></svg>';

        const progressBar = document.createElement('div');
        progressBar.className = 'toast-progress';
        progressBar.style.animationDuration = `${duration}ms`;

        toast.appendChild(contentDiv);
        toast.appendChild(closeBtn);
        toast.appendChild(progressBar);
        container.appendChild(toast);

        const toastObj = {
          element: toast,
          timeoutId: null,
          remaining: duration,
          startTime: Date.now()
        };

        function dismiss() {
          removeToast(toastObj);
        }

        function startTimer() {
          toastObj.startTime = Date.now();
          toastObj.timeoutId = setTimeout(dismiss, toastObj.remaining);
        }

        function pauseTimer() {
          clearTimeout(toastObj.timeoutId);
          toastObj.remaining -= Date.now() - toastObj.startTime;
          if (toastObj.remaining < 0) toastObj.remaining = 0;
        }

        closeBtn.addEventListener('click', (e) => {
          e.stopPropagation();
          dismiss();
        });

        toast.addEventListener('mouseenter', () => {
          pauseTimer();
          progressBar.style.animationPlayState = 'paused';
        });

        toast.addEventListener('mouseleave', () => {
          startTimer();
          progressBar.style.animationPlayState = 'running';
        });

        activeToasts.push(toastObj);
        startTimer();
      }

      return { show, removeToast };
    })();

    window.showToast = function (msg, type = 'info') {
      ToastManager.show(msg, type);
    };

    function setButtonLoading(btn, isLoading, loadingText = 'WORKING…') {
      const el = typeof btn === 'string' ? document.querySelector(btn) : btn;
      if (!el) return;
      if (isLoading) {
        if (el.dataset.isLoading === 'true') return;
        el.dataset.isLoading = 'true';
        el.dataset.originalHtml = el.innerHTML;
        el.dataset.originalDisabled = el.disabled ? 'true' : 'false';
        el.disabled = true;
        el.classList.add('btn-loading');
        el.innerHTML = `<svg class="btn-spinner" viewBox="0 0 24 24" width="14" height="14" stroke="currentColor" fill="none" stroke-width="2" style="animation:spin 0.8s linear infinite; margin-right:6px; vertical-align:middle;"><circle cx="12" cy="12" r="10" stroke-dasharray="32" stroke-dashoffset="12"></circle></svg><span>${loadingText}</span>`;
      } else {
        if (el.dataset.isLoading !== 'true') return;
        el.disabled = el.dataset.originalDisabled === 'true';
        el.innerHTML = el.dataset.originalHtml || el.innerHTML;
        el.classList.remove('btn-loading');
        delete el.dataset.isLoading;
        delete el.dataset.originalHtml;
        delete el.dataset.originalDisabled;
      }
    }

    async function withButtonLoading(btn, asyncFn, loadingText = 'WORKING…') {
      setButtonLoading(btn, true, loadingText);
      try {
        return await asyncFn();
      } finally {
        setButtonLoading(btn, false);
      }
    }

    window.setButtonLoading = setButtonLoading;
    window.withButtonLoading = withButtonLoading;
