// Compact mode (phones and tablets): one bottom sheet for everything that is
// not the view's main action. Each view header gets a ⋯ key that lists the
// header's other buttons plus the account items; a tap on a person opens their
// actions. The original buttons stay in the page (hidden) and do the work.

(function () {
  const COMPACT = '(max-width: 1024px)';
  const isCompact = () => window.matchMedia(COMPACT).matches;
  const esc = (v) => String(v == null ? '' : v).replace(/[&<>"']/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
  const icon = (d) => '<svg viewBox="0 0 24 24" width="20" height="20" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true">' + d + '</svg>';
  const ICONS = {
    more: icon('<circle cx="5" cy="12" r="1.6"/><circle cx="12" cy="12" r="1.6"/><circle cx="19" cy="12" r="1.6"/>'),
    account: icon('<circle cx="12" cy="8" r="4"/><path d="M4 21a8 8 0 0 1 16 0"/>'),
    home: icon('<path d="M19 12H5M12 19l-7-7 7-7"/>'),
    out: icon('<path d="M9 21H5a2 2 0 0 1-2-2V5a2 2 0 0 1 2-2h4"/><path d="m16 17 5-5-5-5M21 12H9"/>'),
    devices: icon('<rect x="5" y="2" width="14" height="20" rx="2"/><path d="M12 18h.01"/>'),
    dot: icon('<circle cx="12" cy="12" r="3"/>'),
  };

  // ── the sheet ──
  const root = document.createElement('div');
  root.className = 'mx-sheet';
  root.hidden = true;
  root.innerHTML =
    '<div class="mx-sheet-scrim" data-close></div>' +
    '<div class="mx-sheet-panel" role="dialog" aria-modal="true" aria-labelledby="mxSheetTitle">' +
      '<div class="mx-sheet-grip" aria-hidden="true"></div>' +
      '<div class="mx-sheet-head"><b id="mxSheetTitle"></b><span class="mx-sheet-sub"></span></div>' +
      '<div class="mx-sheet-body"></div>' +
      '<button type="button" class="mx-sheet-cancel" data-close>Close</button>' +
    '</div>';
  let lastFocus = null;
  let actions = [];

  function render({ title, sub, groups }) {
    root.querySelector('#mxSheetTitle').textContent = title || '';
    root.querySelector('.mx-sheet-sub').textContent = sub || '';
    actions = [];
    root.querySelector('.mx-sheet-body').innerHTML = groups.filter(g => g.items.length).map(g =>
      '<div class="mx-sheet-group">' + (g.label ? '<div class="mx-sheet-label">' + esc(g.label) + '</div>' : '') +
      g.items.map(it => {
        const i = actions.push(it) - 1;
        return '<button type="button" class="mx-sheet-item' + (it.tone ? ' is-' + it.tone : '') + '" data-i="' + i + '"' + (it.disabled ? ' disabled' : '') + '>' +
          '<span class="mx-sheet-ico">' + (it.icon || ICONS.dot) + '</span><span class="mx-sheet-text">' + esc(it.label) +
          (it.hint ? '<small>' + esc(it.hint) + '</small>' : '') + '</span></button>';
      }).join('') + '</div>').join('');
  }

  function open(opts) {
    if (!root.isConnected) document.body.appendChild(root);
    lastFocus = document.activeElement;
    render(opts);
    root.hidden = false;
    requestAnimationFrame(() => {
      root.classList.add('open');
      const first = root.querySelector('.mx-sheet-item:not([disabled])');
      if (first) first.focus({ preventScroll: true });
    });
    document.documentElement.classList.add('mx-sheet-lock');
  }
  function close() {
    root.classList.remove('open');
    document.documentElement.classList.remove('mx-sheet-lock');
    setTimeout(() => { if (!root.classList.contains('open')) root.hidden = true; }, 220);
    if (lastFocus && lastFocus.focus) lastFocus.focus({ preventScroll: true });
  }
  root.addEventListener('click', (e) => {
    if (e.target.closest('[data-close]')) return close();
    const item = e.target.closest('.mx-sheet-item');
    if (!item) return;
    const it = actions[+item.dataset.i];
    close();
    // let the sheet get out of the way before a modal opens
    if (it && it.run) setTimeout(it.run, 140);
  });
  document.addEventListener('keydown', (e) => { if (e.key === 'Escape' && root.classList.contains('open')) { e.stopPropagation(); close(); } }, true);
  window.MxSheet = { open, close };

  // ── header ⋯ ──
  const labelOf = (btn) => {
    const span = [...btn.querySelectorAll('span')].map(s => s.textContent.trim()).filter(Boolean).join(' ');
    return (span || btn.getAttribute('title') || btn.textContent || '').replace(/\s+/g, ' ').trim();
  };
  const shown = (btn) => btn.style.display !== 'none' && !btn.classList.contains('hidden') && !btn.hidden;

  function accountGroup() {
    const name = (document.getElementById('userBadge') || {}).textContent || '';
    return {
      label: name ? 'Signed in as ' + name : 'Account',
      items: [
        { label: 'Your account', icon: ICONS.account, run: () => document.getElementById('btnAccountSettings')?.click() },
        { label: 'Back to the website', icon: ICONS.home, run: () => { window.location.href = '/'; } },
        { label: 'Sign out', icon: ICONS.out, tone: 'alert', run: () => document.getElementById('btnSignOut')?.click() },
      ],
    };
  }

  function openHeaderMenu(container) {
    const view = container.closest('.view-section, .view-section-row');
    const title = view ? (view.querySelector('.toolbar-header, .toolbar-title, .task-board-title') || {}).textContent : '';
    const items = [...container.querySelectorAll(':scope > .btn-unified:not(.primary):not(.adm-keep):not(.adm-more)')]
      .filter(shown)
      .map(btn => ({ label: labelOf(btn), icon: (btn.querySelector('svg') || {}).outerHTML, tone: btn.classList.contains('danger') ? 'alert' : '', run: () => btn.click() }));
    open({ title: (title || 'Menu').trim(), groups: [{ items }, accountGroup()] });
  }

  function addMoreKeys() {
    document.querySelectorAll('.toolbar.adm-head > .adm-head-actions').forEach(container => {
      if (container.querySelector(':scope > .adm-more')) return;
      const more = document.createElement('button');
      more.type = 'button';
      more.className = 'btn-unified adm-more';
      more.setAttribute('aria-label', 'More');
      more.title = 'More';
      more.innerHTML = ICONS.more;
      more.addEventListener('click', () => openHeaderMenu(container));
      container.appendChild(more);
    });
  }

  // ── a tap on a person (compact mode): their actions in a sheet ──
  // one icon per kind of person action
  function actionIcon(text) {
    const t = String(text).toLowerCase();
    if (t.includes('admin')) return icon('<path d="M12 3 4 6v6c0 4.5 3.4 8.3 8 9 4.6-.7 8-4.5 8-9V6z"/>');
    if (t.includes('unban')) return icon('<circle cx="12" cy="12" r="9"/><path d="m8 12 3 3 5-6"/>');
    if (t.includes('ban')) return icon('<circle cx="12" cy="12" r="9"/><path d="m5.6 5.6 12.8 12.8"/>');
    if (t.includes('pwd') || t.includes('password')) return icon('<circle cx="7.5" cy="15.5" r="4.5"/><path d="m10.7 12.3 9.3-9.3M17 6l3 3"/>');
    if (t.includes('timeline')) return icon('<circle cx="12" cy="12" r="9"/><path d="M12 7v5l3 2"/>');
    if (t.includes('remove div') || t.includes('team')) return icon('<path d="M16 21v-2a4 4 0 0 0-4-4H6a4 4 0 0 0-4 4v2"/><circle cx="9" cy="7" r="4"/><path d="M22 11h-6"/>');
    if (t.includes('delete')) return icon('<path d="M3 6h18M19 6v14a2 2 0 0 1-2 2H7a2 2 0 0 1-2-2V6m3 0V4a2 2 0 0 1 2-2h4a2 2 0 0 1 2 2v2"/>');
    return ICONS.dot;
  }

  function openPersonSheet(card) {
    const name = (card.querySelector('.user-username') || {}).textContent || 'Person';
    const email = (card.querySelector('.user-email-text') || {}).textContent || '';
    const items = [...card.querySelectorAll('.card-actions button')].map(btn => ({
      label: btn.textContent.replace(/\s+/g, ' ').trim(),
      icon: actionIcon(btn.textContent),
      tone: btn.classList.contains('danger') ? 'alert' : (btn.classList.contains('primary') ? 'solid' : ''),
      run: () => btn.click(),
    }));
    const devices = [...card.querySelectorAll('.user-device-item')].map(row => {
      const label = (row.querySelector('.user-device-id') || {}).textContent || 'Device';
      const block = row.querySelector('.btn-block-dev');
      const banned = block && block.getAttribute('data-banned') === 'true';
      return { label: label.trim(), hint: banned ? 'Blocked · tap to unblock' : 'Tap to block', icon: ICONS.devices, tone: banned ? 'alert' : '', run: () => block && block.click() };
    });
    open({ title: name.trim(), sub: email.trim(), groups: [{ items }, { label: devices.length ? 'Devices' : '', items: devices }] });
  }
  document.addEventListener('click', (e) => {
    if (!isCompact()) return;
    const card = e.target.closest('.user-card');
    if (!card || e.target.closest('button, a, input, select, label')) return;
    openPersonSheet(card);
  });

  function init() {
    addMoreKeys();
    // views re-render their headers rarely; check again after sign-in
    window.addEventListener('adminReady', () => setTimeout(addMoreKeys, 0));
  }
  if (document.readyState === 'loading') document.addEventListener('DOMContentLoaded', init); else init();
})();
