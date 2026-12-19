  /* ══ GUIDED TOUR ENGINE ══ */
  let guideSteps = [];
  let currentGuideStep = 0;
  let originalIframeState = false;
  let originalIframeBarHidden = false;
  
  // skipGuide removed
  
  function startGuide(mode) {
    originalIframeState = document.getElementById('iframeViewer').classList.contains('active');
    originalIframeBarHidden = document.getElementById('iframeViewer').classList.contains('bar-hidden');
    document.getElementById('interactionModeModal').classList.remove('active');
    
    guideSteps = [
      {
        target: '#cfWrap',
        title: 'Browse',
        text: mode === 'touch'
          ? (window.matchMedia('(max-width: 600px)').matches ? 'Swipe up or down to flip the tapes.' : 'Swipe left or right to flip the tapes.')
          : 'Drag, scroll or use the arrow keys to flip the tapes.'
      },
      {
        target: '#btnToggleMode',
        title: 'List mode',
        text: 'Show every file at once, no folders.'
      },
      {
        target: '#btnPlay',
        title: 'Open',
        text: mode === 'touch' ? 'Tap a tape or the play key to open it.' : 'Click a tape or press Enter to open it.'
      },
      {
        target: '#btnTopBack',
        title: 'Back',
        text: 'Go back up one folder.'
      },
      {
        target: '.iframe-header',
        title: 'Reader',
        text: 'Go back, open the next file, hide this bar or go full screen.',
        action: 'show-iframe'
      },
      {
        target: '#btnSettings',
        title: 'Settings',
        text: 'Your name, password and display options.'
      }
    ];
    
    currentGuideStep = 0;
    document.getElementById('guideOverlay').classList.add('active');
    renderGuideStep();
  }
  
  function renderGuideStep() {
    if (currentGuideStep >= guideSteps.length) {
      endGuide();
      return;
    }
    
    const step = guideSteps[currentGuideStep];
    const targetEl = document.querySelector(step.target);
    const hl = document.getElementById('guideHighlight');
    const tooltip = document.getElementById('guideTooltip');
    
    document.getElementById('guideHeader').textContent = step.title;
    document.getElementById('guideBody').textContent = step.text;
    document.getElementById('guideStepCount').textContent = `${currentGuideStep + 1} / ${guideSteps.length}`;
    
    if (currentGuideStep === guideSteps.length - 1) {
      document.getElementById('btnGuideNext').textContent = 'FINISH';
    } else {
      document.getElementById('btnGuideNext').textContent = 'NEXT';
    }
    
    if (step.action === 'show-iframe') {
      if (typeof setViewerBarHidden === 'function') setViewerBarHidden(false, { persist: false });
      document.getElementById('iframeViewer').classList.add('active');
    } else {
      document.getElementById('iframeViewer').classList.remove('active');
    }
    
    if (targetEl) {
      if (step.target === '#btnTopBack') {
        targetEl.style.display = 'flex'; 
      }
      
      const rect = targetEl.getBoundingClientRect();
      const pad = 8;
      hl.style.left = (rect.left - pad) + 'px';
      hl.style.top = (rect.top - pad) + 'px';
      hl.style.width = (rect.width + pad*2) + 'px';
      hl.style.height = (rect.height + pad*2) + 'px';
      
      // Dynamic responsive placement
      const tooltipWidth = tooltip.offsetWidth || 300;
      const tooltipHeight = tooltip.offsetHeight || 150;
      
      tooltip.style.transform = '';
      tooltip.style.left = Math.max(10, Math.min(rect.left + rect.width / 2 - tooltipWidth / 2, window.innerWidth - tooltipWidth - 10)) + 'px';
      
      if (rect.top > window.innerHeight / 2) {
        tooltip.style.top = Math.max(10, rect.top - tooltipHeight - 20) + 'px';
      } else {
        tooltip.style.top = Math.max(10, Math.min(window.innerHeight - tooltipHeight - 10, rect.bottom + 20)) + 'px';
      }
      
      tooltip.classList.add('visible');
    } else {
      hl.style.width = '0px';
      tooltip.style.left = '50%';
      tooltip.style.top = '50%';
      tooltip.style.transform = 'translate(-50%, -50%)';
    }
  }
  
  window.addEventListener('resize', () => {
    if (document.getElementById('guideOverlay').classList.contains('active')) {
      renderGuideStep();
    }
  });
  
  document.getElementById('btnGuideNext').addEventListener('click', () => {
    currentGuideStep++;
    renderGuideStep();
  });
  
  async function endGuide() {
    document.getElementById('guideOverlay').classList.remove('active');
    document.getElementById('guideTooltip').classList.remove('visible');
    
    if (originalIframeState) {
      document.getElementById('iframeViewer').classList.add('active');
    } else {
      document.getElementById('iframeViewer').classList.remove('active');
    }
    if (typeof setViewerBarHidden === 'function') {
      setViewerBarHidden(originalIframeBarHidden, { persist: false });
    }
    
    updateBackButton(); 
    
    document.getElementById('btnGuideNext').textContent = 'SAVING…';
    try {
      await window.supabaseClient.auth.updateUser({ data: { tour_completed: true } });
      const { data } = await window.supabaseClient.auth.refreshSession();
      if(data.session && window.checkOnboarding) await window.checkOnboarding(data.session);
    } catch(e) {}
  }
