// Status bar, search box, ModalManager and custom prompt/confirm/alert dialogs
    const authOverlay = document.getElementById('authOverlay');
    const authMessage = document.getElementById('authMessage');
    const _statusTextEl = document.getElementById('statusText');
    const _statusBarEl = document.querySelector('.status-bar');
    let _statusTimeout;
    const statusText = {
      set textContent(val) {
        if(_statusTextEl) _statusTextEl.textContent = val;
        if(_statusBarEl) {
          _statusBarEl.classList.add('active');
          clearTimeout(_statusTimeout);
          _statusTimeout = setTimeout(() => _statusBarEl.classList.remove('active'), 3000);
        }
      }
    };
    const fileBrowser = document.getElementById('fileBrowser');
    const pathBreadcrumbs = document.getElementById('pathBreadcrumbs');
    const _itemCountEl = document.getElementById('itemCount');
    const itemCount = {
      set textContent(val) {
        if(_itemCountEl) _itemCountEl.textContent = val;
        if(_statusBarEl) {
          _statusBarEl.classList.add('active');
          clearTimeout(_statusTimeout);
          _statusTimeout = setTimeout(() => _statusBarEl.classList.remove('active'), 3000);
        }
      }
    };
    const fileInput = document.getElementById('fileInput');

    // Search Filter Logic (150ms debounced)
    let searchTimeout;
    document.getElementById('searchInput').addEventListener('input', (e) => {
      clearTimeout(searchTimeout);
      searchTimeout = setTimeout(() => {
        const val = e.target.value.toLowerCase().trim();
        document.querySelectorAll('.file-item').forEach(el => {
          if (el.classList.contains('file-item-parent')) {
            el.classList.toggle('hidden', val.length > 0);
            return;
          }
          const name = el.querySelector('.file-name')?.textContent.toLowerCase() || '';
          el.classList.toggle('hidden', !name.includes(val));
        });
        updateBulkDeleteUI();
      }, 150);
    });

    // ============================================================================
    // UNIFIED MODAL MANAGER WITH DYNAMIC Z-INDEX STACKING
    // Ensures nested modals stack correctly without z-index collisions,
    // traps focus, handles Escape key close, and restores focus cleanly.
    // ============================================================================
    const ModalManager = (function () {
      const modalStack = [];
      let keydownListenerAttached = false;
      const FOCUSABLE_SELECTOR = 'button, [href], input, select, textarea, [tabindex]:not([tabindex="-1"])';
      const BASE_Z = 10000;

      function handleGlobalKeydown(e) {
        if (modalStack.length === 0) return;
        const currentModalInfo = modalStack[modalStack.length - 1];
        const { modalEl, options } = currentModalInfo;

        if (e.key === 'Escape' || e.keyCode === 27) {
          if (options.closeOnEscape !== false) {
            e.preventDefault();
            close(modalEl, { reason: 'escape' });
          }
          return;
        }

        if (e.key === 'Tab' || e.keyCode === 9) {
          const focusables = Array.from(modalEl.querySelectorAll(FOCUSABLE_SELECTOR))
            .filter(el => (el.offsetWidth > 0 || el.offsetHeight > 0 || el === document.activeElement) && !el.disabled);

          if (focusables.length === 0) {
            e.preventDefault();
            return;
          }

          const firstEl = focusables[0];
          const lastEl = focusables[focusables.length - 1];

          if (e.shiftKey) {
            if (document.activeElement === firstEl || !modalEl.contains(document.activeElement)) {
              e.preventDefault();
              lastEl.focus();
            }
          } else {
            if (document.activeElement === lastEl || !modalEl.contains(document.activeElement)) {
              e.preventDefault();
              firstEl.focus();
            }
          }
        }
      }

      function ensureListener() {
        if (!keydownListenerAttached) {
          document.addEventListener('keydown', handleGlobalKeydown, true);
          keydownListenerAttached = true;
        }
      }

      function open(modalEl, options = {}) {
        if (!modalEl) return;
        ensureListener();

        // Calculate dynamic z-index to guarantee top-most stacking for nested modals
        const currentZ = BASE_Z + ((modalStack.length + 1) * 20);
        modalEl.style.zIndex = currentZ;

        const previousActiveElement = document.activeElement;
        const modalInfo = { modalEl, previousActiveElement, options, onClose: options.onClose || null, zIndex: currentZ };
        modalStack.push(modalInfo);

        modalEl.classList.add('active');
        modalEl.classList.remove('hidden');
        modalEl.setAttribute('aria-modal', 'true');
        modalEl.setAttribute('role', 'dialog');

        setTimeout(() => {
          const initialFocus = options.initialFocusEl || modalEl.querySelector(FOCUSABLE_SELECTOR);
          if (initialFocus && typeof initialFocus.focus === 'function') initialFocus.focus();
        }, 60);
      }

      function close(modalEl, resultData = null) {
        if (!modalEl) return;
        const stackIdx = modalStack.findIndex(item => item.modalEl === modalEl);
        let modalInfo = null;
        if (stackIdx !== -1) {
          [modalInfo] = modalStack.splice(stackIdx, 1);
        }

        modalEl.classList.remove('active');
        if (modalEl.id === 'lightboxModal') {
          modalEl.classList.add('hidden');
          const img = document.getElementById('lightboxImage');
          const txt = document.getElementById('lightboxText');
          const frame = document.getElementById('lightboxFrame');
          if (img) img.classList.add('hidden');
          if (txt) txt.classList.add('hidden');
          if (frame) {
            frame.classList.add('hidden');
            frame.srcdoc = '';
            frame.src = 'about:blank';
          }
        }
        modalEl.style.zIndex = '';
        modalEl.removeAttribute('aria-modal');

        if (modalInfo && typeof modalInfo.onClose === 'function') {
          try { modalInfo.onClose(resultData); } catch (e) { console.error('Error in modal onClose:', e); }
        }

        // Restore focus to previous active element or previous modal in stack
        if (modalInfo && modalInfo.previousActiveElement && typeof modalInfo.previousActiveElement.focus === 'function') {
          modalInfo.previousActiveElement.focus();
        } else if (modalStack.length > 0) {
          const topModal = modalStack[modalStack.length - 1];
          const topFocusable = topModal.modalEl.querySelector(FOCUSABLE_SELECTOR);
          if (topFocusable) topFocusable.focus();
        }
      }

      function isTopModal(modalEl) {
        if (modalStack.length === 0) return false;
        return modalStack[modalStack.length - 1].modalEl === modalEl;
      }

      function getActiveCount() {
        return modalStack.length;
      }

      return { open, close, isTopModal, getActiveCount };
    })();

    window.ModalManager = ModalManager;

    // Custom Modals Logic
    window.customPrompt = function customPrompt(title, defaultValue = '', okLabel = 'Confirm') {
      return new Promise((resolve) => {
        const modal = document.getElementById('promptModal');
        const titleEl = document.getElementById('promptTitle');
        const inputEl = document.getElementById('promptInput');
        const btnCancel = document.getElementById('promptCancel');
        const btnConfirm = document.getElementById('promptConfirm');
        const btnHeaderCancel = document.getElementById('promptHeaderCancel');

        let msgEl = document.getElementById('promptMessageText');
        if (!msgEl) {
          msgEl = document.createElement('div');
          msgEl.id = 'promptMessageText';
          msgEl.className = 'prompt-message-text';
          inputEl.parentNode.insertBefore(msgEl, inputEl);
        }

        if (title.length > 30) {
          titleEl.textContent = 'ENTER A VALUE';
          msgEl.textContent = title;
          msgEl.style.display = 'block';
        } else {
          titleEl.textContent = title;
          msgEl.style.display = 'none';
        }

        inputEl.value = defaultValue;
        inputEl.style.display = 'block';
        btnCancel.style.display = '';
        btnConfirm.textContent = okLabel;

        let resolved = false;
        const cleanupAndResolve = (val) => {
          if (resolved) return;
          resolved = true;
          if (msgEl) msgEl.style.display = 'none';
          btnCancel.onclick = null;
          btnConfirm.onclick = null;
          inputEl.onkeydown = null;
          if (btnHeaderCancel) btnHeaderCancel.onclick = null;
          ModalManager.close(modal);
          resolve(val);
        };

        btnCancel.onclick = () => cleanupAndResolve(null);
        btnConfirm.onclick = () => cleanupAndResolve(inputEl.value);
        if (btnHeaderCancel) {
          btnHeaderCancel.onclick = () => cleanupAndResolve(null);
        }

        inputEl.onkeydown = (e) => {
          if (e.key === 'Enter') {
            e.preventDefault();
            cleanupAndResolve(inputEl.value);
          }
        };

        ModalManager.open(modal, {
          initialFocusEl: inputEl,
          onClose: () => cleanupAndResolve(null)
        });
      });
    };

    window.customConfirm = function customConfirm(title, message = '', okLabel = 'Confirm') {
      return new Promise((resolve) => {
        const modal = document.getElementById('promptModal');
        const titleEl = document.getElementById('promptTitle');
        const inputEl = document.getElementById('promptInput');
        const btnCancel = document.getElementById('promptCancel');
        const btnConfirm = document.getElementById('promptConfirm');
        const btnHeaderCancel = document.getElementById('promptHeaderCancel');

        let msgEl = document.getElementById('promptMessageText');
        if (!msgEl) {
          msgEl = document.createElement('div');
          msgEl.id = 'promptMessageText';
          msgEl.className = 'prompt-message-text';
          inputEl.parentNode.insertBefore(msgEl, inputEl);
        }

        if (message) {
          titleEl.textContent = title;
          msgEl.textContent = message;
        } else if (title.length > 25) {
          titleEl.textContent = 'ARE YOU SURE?';
          msgEl.textContent = title;
        } else {
          titleEl.textContent = title;
          msgEl.textContent = '';
        }
        msgEl.style.display = msgEl.textContent ? 'block' : 'none';

        inputEl.style.display = 'none';
        btnCancel.style.display = '';
        btnConfirm.textContent = okLabel;

        let resolved = false;
        const cleanupAndResolve = (val) => {
          if (resolved) return;
          resolved = true;
          if (msgEl) msgEl.style.display = 'none';
          inputEl.style.display = '';
          btnCancel.onclick = null;
          btnConfirm.onclick = null;
          if (btnHeaderCancel) btnHeaderCancel.onclick = null;
          ModalManager.close(modal);
          resolve(val);
        };

        btnCancel.onclick = () => cleanupAndResolve(false);
        btnConfirm.onclick = () => cleanupAndResolve(true);
        if (btnHeaderCancel) {
          btnHeaderCancel.onclick = () => cleanupAndResolve(false);
        }

        ModalManager.open(modal, {
          initialFocusEl: btnConfirm,
          onClose: () => cleanupAndResolve(false)
        });
      });
    };

    window.customAlert = function customAlert(title, msg) {
      if (!msg) { msg = title; title = 'Notice'; }
      return new Promise((resolve) => {
        const modal = document.getElementById('promptModal');
        const titleEl = document.getElementById('promptTitle');
        const inputEl = document.getElementById('promptInput');
        const btnCancel = document.getElementById('promptCancel');
        const btnConfirm = document.getElementById('promptConfirm');
        const btnHeaderCancel = document.getElementById('promptHeaderCancel');

        titleEl.textContent = title;
        inputEl.style.display = 'none';

        let msgEl = document.getElementById('promptMessageText');
        if (!msgEl) {
          msgEl = document.createElement('div');
          msgEl.id = 'promptMessageText';
          msgEl.className = 'prompt-message-text';
          inputEl.parentNode.insertBefore(msgEl, inputEl);
        }
        msgEl.textContent = msg;
        msgEl.style.display = 'block';

        btnCancel.style.display = 'none';
        btnConfirm.textContent = 'OK';

        let resolved = false;
        const cleanupAndResolve = () => {
          if (resolved) return;
          resolved = true;
          msgEl.style.display = 'none';
          inputEl.style.display = '';
          btnCancel.style.display = '';
          btnConfirm.textContent = 'Confirm';
          btnConfirm.onclick = null;
          if (btnHeaderCancel) btnHeaderCancel.onclick = null;
          ModalManager.close(modal);
          resolve();
        };

        btnConfirm.onclick = () => cleanupAndResolve();
        if (btnHeaderCancel) btnHeaderCancel.onclick = () => cleanupAndResolve();

        ModalManager.open(modal, {
          initialFocusEl: btnConfirm,
          onClose: () => cleanupAndResolve()
        });
      });
    };
