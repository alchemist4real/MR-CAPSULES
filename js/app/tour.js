  /* ══ GUIDED TOUR ENGINE ══ */
  let guideSteps = [];
  let currentGuideStep = 0;
  let originalIframeState = false;
  
  // skipGuide removed
  
  function startGuide(mode) {
    originalIframeState = document.getElementById('iframeViewer').classList.contains('active');
    document.getElementById('interactionModeModal').classList.remove('active');
    
    guideSteps = [
      {
        target: '#cfWrap',
        title: 'The Coverflow',
        text: mode === 'touch' ? 'Swipe left and right to browse your study modules.' : 'Use your Left/Right arrow keys or click and drag to browse your study modules.'
      },
      {
        target: '#btnToggleMode',
        title: 'View Toggle',
        text: 'Switch between the immersive 3D Coverflow and a fast flat Grid View.'
      },
      {
        target: '#btnPlay',
        title: 'Dive In',
        text: mode === 'touch' ? 'You can directly tap on any cover, or tap the Play button below, to open a folder or file.' : 'You can directly click on any cover, or press the Play button below, to open a folder or file.'
      },
      {
        target: '#btnTopBack',
        title: 'Navigation',
        text: 'Use this back button to easily navigate back up your folder hierarchy when deep inside.'
      },
      {
        target: '.iframe-header',
        title: 'Document Reader',
        text: 'When reading a file, use this top bar to navigate back, jump to the next file, or go fullscreen.',
        action: 'show-iframe'
      },
      {
        target: '#btnSettings',
        title: 'Settings & Account',
        text: "Manage your preferences, network status, and account here. Let's open settings now so you can set your Username!"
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
    document.getElementById('guideStepCount').textContent = `STEP ${currentGuideStep + 1} OF ${guideSteps.length}`;
    
    if (currentGuideStep === guideSteps.length - 1) {
      document.getElementById('btnGuideNext').textContent = 'FINISH';
    } else {
      document.getElementById('btnGuideNext').textContent = 'NEXT STEP';
    }
    
    if (step.action === 'show-iframe') {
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
      
      tooltip.style.left = Math.max(10, Math.min(rect.left, window.innerWidth - tooltipWidth - 20)) + 'px';
      
      if (rect.top > window.innerHeight / 2) {
        tooltip.style.top = Math.max(10, rect.top - tooltipHeight - 20) + 'px';
      } else {
        tooltip.style.top = Math.min(window.innerHeight - tooltipHeight - 10, rect.bottom + 20) + 'px';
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
    
    updateBackButton(); 
    
    document.getElementById('btnGuideNext').textContent = '...';
    try {
      await window.supabaseClient.auth.updateUser({ data: { tour_completed: true } });
      const { data } = await window.supabaseClient.auth.refreshSession();
      if(data.session && window.checkOnboarding) await window.checkOnboarding(data.session);
    } catch(e) {}
  }
