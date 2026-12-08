/* ══ PERSONA ENGINE ══ */
const personaToggles = document.querySelectorAll('.persona-btn');
let currentPersona = 'mr';
try {
  currentPersona = localStorage.getItem('mr_persona') || 'mr';
} catch(e) {}

function showAppToast(msg, duration = 2500) {
  const tContainer = document.getElementById('toastContainer');
  if (!tContainer) return;
  const toast = document.createElement('div');
  toast.style.cssText = 'background:var(--c2); color:var(--c3); border:1.5px solid var(--c3); border-radius:var(--radius-pill); padding:8px 18px; font-family:var(--font-mono); font-size:12px; box-shadow:0 4px 12px var(--border-light); transform:translateY(-15px); opacity:0; transition:0.25s; pointer-events:auto; display:flex; align-items:center; gap:8px;';
  toast.textContent = msg;
  tContainer.appendChild(toast);
  requestAnimationFrame(() => { toast.style.transform = 'translateY(0)'; toast.style.opacity = '1'; });
  setTimeout(() => {
    toast.style.opacity = '0';
    toast.style.transform = 'translateY(-15px)';
    setTimeout(() => toast.remove(), 250);
  }, duration);
}

function applyPersona(p, updateStorage = true, notify = false) {
  currentPersona = (p === 'mrs') ? 'mrs' : 'mr';
  const isMrs = (currentPersona === 'mrs');
  const mrText = isMrs ? 'Mrs. Capsules' : 'Mr. Capsules';

  // 1. Page Title
  document.title = mrText;

  // 2. Brand Header Logo Text
  document.querySelectorAll('.brand span').forEach(el => {
    el.textContent = mrText;
  });

  // 3. Auth Brand Title
  document.querySelectorAll('.auth-brand-title').forEach(el => {
    el.textContent = mrText;
  });

  // 4. Credit Footers
  document.querySelectorAll('.credit-footer').forEach(el => {
    if (isMrs) {
      el.innerHTML = el.innerHTML.replace(/\bMr\.\s*Capsules\b/g, 'Mrs. Capsules');
    } else {
      el.innerHTML = el.innerHTML.replace(/\bMrs\.\s*Capsules\b/g, 'Mr. Capsules');
    }
  });

  // 5. Default Song/Track Title when at root
  const nowSong = document.getElementById('nowSong');
  if (nowSong && (nowSong.textContent === 'Mr. Capsules' || nowSong.textContent === 'Mrs. Capsules')) {
    nowSong.textContent = mrText;
    nowSong.setAttribute('data-text', mrText);
  }
  const mSong = document.getElementById('mSong');
  if (mSong && (mSong.textContent === 'Mr. Capsules' || mSong.textContent === 'Mrs. Capsules')) {
    mSong.textContent = mrText;
  }

  // 6. Settings Documentation Label
  const settingsDocsText = document.querySelector('#settingsModal .stat-block a[href*="docs"]')?.closest('.stat-item')?.querySelector('.stat-label');
  if (settingsDocsText) {
    settingsDocsText.innerHTML = `${mrText} Docs<br><span style="opacity:0.8; font-size:12px;">VIEW GUIDE & INFO</span>`;
  }

  // 7. Modals
  const welcomeTitle = document.querySelector('#interactionModeModal div[style*="font-size:24px"]');
  if (welcomeTitle) {
    welcomeTitle.textContent = isMrs ? 'WELCOME TO MRS CAPSULES' : 'WELCOME TO MR CAPSULES';
  }

  // 8. Contact Links
  const waBtn = document.getElementById('btnContactWa');
  if (waBtn && waBtn.href) {
    waBtn.href = waBtn.href.replace(/Mr\.%20Capsules|Mrs\.%20Capsules/g, isMrs ? 'Mrs.%20Capsules' : 'Mr.%20Capsules');
  }
  const emailBtn = document.getElementById('btnContactEmail');
  if (emailBtn && emailBtn.href) {
    emailBtn.href = emailBtn.href.replace(/Mr\.%20Capsules|Mrs\.%20Capsules/g, isMrs ? 'Mrs.%20Capsules' : 'Mr.%20Capsules');
  }

  // 9. Persona Selector Buttons: Lock down labels so they NEVER get corrupted!
  personaToggles.forEach(btn => {
    const val = btn.getAttribute('data-persona');
    btn.classList.toggle('active', val === currentPersona);
    btn.textContent = (val === 'mrs') ? 'Mrs.' : 'Mr.';
  });

  // 10. Persona Title Label in Settings: Always preserve 'Mr. / Mrs. Title'
  const pLabel = document.querySelector('#personaToggles')?.closest('.stat-item')?.querySelector('.stat-label');
  if (pLabel) {
    pLabel.innerHTML = 'PERSONA<br><span style="opacity:0.8; font-size:12px;">Mr. / Mrs. Title</span>';
  }

  // 11. Body CSS Hook
  document.body.classList.toggle('persona-mrs', isMrs);
  document.body.classList.toggle('persona-mr', !isMrs);

  // 12. Storage & Cloud Sync
  if (updateStorage) {
    try {
      localStorage.setItem('mr_persona', currentPersona);
    } catch(e) {}

    if (window.supabaseClient) {
      window.supabaseClient.auth.getSession().then(({ data: { session } }) => {
        if (session && session.user) {
          window.supabaseClient.auth.updateUser({
            data: { persona: currentPersona }
          }).catch(() => {});
        }
      });
    }
  }

  if (notify) {
    showAppToast(`PERSONA: ${mrText.toUpperCase()} ACTIVE`);
  }
}

applyPersona(currentPersona, false, false);

personaToggles.forEach(btn => {
  btn.addEventListener('click', () => {
    const val = btn.getAttribute('data-persona');
    applyPersona(val, true, true);
  });
});

window.addEventListener('storage', (e) => {
  if (e.key === 'mr_persona') {
    applyPersona(e.newValue || 'mr', false, false);
  }
});
