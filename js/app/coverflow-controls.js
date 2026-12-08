function diveIn(index) {
  const item = catalog[index];
  if (!item) return;

  if (item.isAd) {
    if (item.clickUrl) window.open(item.clickUrl, '_blank');
    return;
  }

  // Guest restriction 1: Semester 3 archive lockdown
  if (isCurrentUserGuest && item.type === 'semester' && (item.title.includes('3') || item.title.includes('Semester 3'))) {
    openGuestLimitModal('ADVANCED ARCHIVE RESTRICTED', 'Semester 3 question banks and high-yield CBT modules are reserved for registered students. Please create a free student account to unlock the entire curriculum.');
    return;
  }
  
  if (item.type === 'file') {
    // Guest restriction 2: Maximum 3 preview modules
    if (isCurrentUserGuest) {
      let views = parseInt(localStorage.getItem('mr_guest_views') || '0', 10);
      if (views >= 3) {
        openGuestLimitModal('GUEST PREVIEW QUOTA REACHED (3/3)', 'You have used all 3 module previews allowed in Guest Mode. Register for a free student account to enjoy unlimited access to all 1,600+ questions.');
        return;
      }
      views++;
      localStorage.setItem('mr_guest_views', views);
      updateGuestBanner();
    }
    openFile(item.path, item.title, index);
    return;
  }
  
  let nextArray = null;
  if (item.type === 'semester') nextArray = item.blocks;
  else if (item.type === 'block') nextArray = item.categories;
  else if (item.type === 'category') nextArray = item.files;

  if (nextArray && nextArray.length > 0) {
    navHistory.push({ array: catalog, index: cur });
    loadCatalog(nextArray);
  }
}

function goBack() {
  if (navHistory.length > 0) {
    const prev = navHistory.pop();
    loadCatalog(prev.array, prev.index);
  }
}

function slot(off){
  const w = window.innerWidth;
  
  let x1, x2, tz1, tz2, ry1, ry2, sc1, sc2, op1, op2;
  
  if (w <= 440) {
    // Compact mobile phones (iPhone SE, iPhone 12/13/14/15/16, Galaxy S, Pixel)
    // Center card half-width = 108px, Screen half-width = ~180px - 215px
    // x1 = ~125px reveals ~75px of Card 1 cleanly without overlapping Card 0
    x1 = Math.round(w * 0.32);
    x2 = Math.round(w * 0.58);
    tz1 = -85;  tz2 = -230;
    ry1 = 48;   ry2 = 64;
    sc1 = 0.80; sc2 = 0.56;
    op1 = 0.85; op2 = 0.38;
  } else if (w <= 640) {
    // Plus / Max phones & large mobile (441px - 640px)
    x1 = Math.round(w * 0.30);
    x2 = Math.round(w * 0.54);
    tz1 = -85;  tz2 = -230;
    ry1 = 46;   ry2 = 62;
    sc1 = 0.82; sc2 = 0.60;
    op1 = 0.86; op2 = 0.45;
  } else if (w <= 1024) {
    // iPad & Tablets (iPad Mini 768px, iPad 10th 820px, iPad Pro 834px/1024px)
    // Center card half-width = 120px, Screen half-width = 384px - 512px
    // x1 = ~184px, x2 = ~338px: perfectly contained within iPad viewport without collision
    x1 = Math.round(Math.min(210, w * 0.24));
    x2 = Math.round(Math.min(380, w * 0.44));
    tz1 = -90;  tz2 = -230;
    ry1 = 42;   ry2 = 56;
    sc1 = 0.85; sc2 = 0.68;
    op1 = 0.88; op2 = 0.55;
  } else {
    // Desktop & Large Screens (> 1024px)
    // Center card half-width = 130px
    x1 = 220;
    x2 = 410;
    tz1 = -90;  tz2 = -230;
    ry1 = 38;   ry2 = 52;
    sc1 = 0.86; sc2 = 0.70;
    op1 = 0.88; op2 = 0.58;
  }
  
  switch(off){
    case  0: return {tx:0,    tz:0,    ry:0,     sc:1.00, op:1.00, zi:5};
    case -1: return {tx:-x1,  tz:tz1,  ry:ry1,   sc:sc1,  op:op1,  zi:3};
    case  1: return {tx: x1,  tz:tz1,  ry:-ry1,  sc:sc1,  op:op1,  zi:3};
    case -2: return {tx:-x2,  tz:tz2,  ry:ry2,   sc:sc2,  op:op2,  zi:1};
    case  2: return {tx: x2,  tz:tz2,  ry:-ry2,  sc:sc2,  op:op2,  zi:1};
    default: return {tx:0,    tz:-450, ry:0,     sc:0.35, op:0.00, zi:0};
  }
}

let scrollTimer = null;
const wrap = document.getElementById('cfWrap');

function triggerFastScrollAnim() {
  if (wrap) wrap.classList.add('fast-scrolling');
  clearTimeout(scrollTimer);
  scrollTimer = setTimeout(() => {
    if (wrap) wrap.classList.remove('fast-scrolling');
    apply(true, 0);
  }, 220);
}

function apply(anim, tiltZ = 0){
  if(!catalog.length) return;
  const N = catalog.length;
  cards.forEach((el,i)=>{
    let off = ((i - cur%N + N) % N);
    if(off > Math.floor(N/2)) off -= N;
    el._off = off;
    const s = slot(off);
    if(anim){
      el.classList.add('animating');
      el.addEventListener('transitionend',()=>el.classList.remove('animating'),{once:true});
    }
    const cardTilt = off === 0 ? tiltZ : (tiltZ * 0.45);
    el.style.transform    = `translateX(${s.tx}px) translateZ(${s.tz}px) rotateY(${s.ry}deg) rotateZ(${cardTilt.toFixed(1)}deg) scale(${s.sc})`;
    el.style.opacity      = s.op;
    el.style.zIndex       = s.zi;
    el.style.pointerEvents= Math.abs(off)<=2?'auto':'none';
    el.classList.toggle('card-active', off===0);
    // Cards beyond the fade-out slots are fully transparent: stop painting them
    // and drop their compositor layers (big catalogs had one layer per card).
    el.classList.toggle('cf-far', Math.abs(off) > 4);

    // Dynamic Proximity Hydration: load image as soon as card approaches visible center (|off| <= 2)
    if (Math.abs(off) <= 2) {
      const img = el.querySelector('.art-bg[data-src]');
      if (img && (!img.src || img.src === window.location.href || img.classList.contains('lazy'))) {
        img.src = img.dataset.src;
        img.classList.remove('lazy');
        img.classList.add('loaded');
      }
    }
  });
}

function info(){
  if(!catalog.length) return;
  const item = catalog[cur];
  const nowSong = document.getElementById('nowSong');
  nowSong.textContent = item.title;
  nowSong.setAttribute('data-text', item.title);
  
  let metaText = '';
  if (item.type === 'semester') metaText = `${item.blocks ? item.blocks.length : 0} Blocks • ${item.totalFiles} Files`;
  else if (item.type === 'block') metaText = `${item.categories ? item.categories.length : 0} Categories • ${item.totalFiles} Files`;
  else if (item.type === 'category') metaText = `${item.files ? item.files.length : 0} Files`;
  else if (item.type === 'file') metaText = "HTML Document";

  document.getElementById('nowArtist').textContent = metaText;
  
  document.getElementById('mSong').textContent = item.title;
  
  let typeLabel = "SEMESTER";
  if (item.type === 'block') typeLabel = "BLOCK";
  if (item.type === 'category') typeLabel = "CATEGORY";
  if (item.type === 'file') typeLabel = "FILE";
  document.getElementById('mArtist').textContent = typeLabel;
  
  const mImg = document.getElementById('mImg');
  if (item.cover) {
    mImg.dataset.triedRaw = '';
    mImg.src = getContentCdnUrl(item.cover);
    mImg.onerror = function() {
      if (!this.dataset.triedRaw) {
        this.dataset.triedRaw = '1';
        this.src = 'https://raw.githubusercontent.com/alchemist4real/MR-CAPSULES-CONTENT/main/' + encodeURI(item.cover.replace(/^\/+/, ''));
      }
    };
    mImg.style.display = 'block';
  } else {
    mImg.style.display = 'none';
  }
}

function go(i, velocity = 0){
  if(!catalog.length) return;
  cur = ((i%catalog.length)+catalog.length)%catalog.length;
  
  let tiltZ = 0;
  if (velocity !== 0) {
    // Dynamic tilt based on velocity direction & magnitude (clamped between -4.5deg and +4.5deg)
    const sign = velocity < 0 ? -1 : 1;
    const mag = Math.min(4.5, Math.max(1.8, Math.abs(velocity) * 2.5));
    tiltZ = sign * mag;
    triggerFastScrollAnim();
  }
  apply(true, tiltZ); info();
}

// Controls
document.getElementById('btnToggleMode').addEventListener('click', () => {
  isFlatMode = !isFlatMode;
  if (rawData) {
    applyData(rawData);
  }
});

document.getElementById('btnPrev').addEventListener('click',()=>go(cur-1));
document.getElementById('btnNext').addEventListener('click',()=>go(cur+1));
document.getElementById('btnPlay').addEventListener('click',()=>diveIn(cur));
document.getElementById('btnBack').addEventListener('click', goBack);
const topBackBtn = document.getElementById('btnTopBack');
if (topBackBtn) topBackBtn.addEventListener('click', goBack);

document.addEventListener('keydown',e=>{
  if (document.getElementById('iframeViewer').classList.contains('active')) return;
  const tag = e.target.tagName.toLowerCase();
  if (tag === 'input' || tag === 'textarea') return;

  if(e.key==='ArrowLeft')  go(cur-1);
  if(e.key==='ArrowRight') go(cur+1);
  if(e.key===' ' || e.key==='Enter'){e.preventDefault(); diveIn(cur);}
  if(e.key==='Backspace' || e.key==='Escape'){e.preventDefault(); goBack();}
});

let tx0 = 0, ty0 = 0, tt0 = 0;
if (wrap) {
  wrap.addEventListener('touchstart', e => {
    if (!e.touches || !e.touches[0]) return;
    tx0 = e.touches[0].clientX;
    ty0 = e.touches[0].clientY;
    tt0 = Date.now();
  }, { passive: true });

  wrap.addEventListener('touchend', e => {
    if (!e.changedTouches || !e.changedTouches[0]) return;
    const dx = e.changedTouches[0].clientX - tx0;
    const dy = e.changedTouches[0].clientY - ty0;
    const dt = Math.max(1, Date.now() - tt0);

    // Direction angle protection: only swipe horizontally if dx dominates dy by at least 1.25x
    if (Math.abs(dx) > 30 && Math.abs(dx) > Math.abs(dy) * 1.25) {
      const velocity = dx / dt; // px per ms (negative = swipe left / next)
      const isFast = Math.abs(velocity) > 0.4;
      const step = (isFast && Math.abs(velocity) > 0.95) ? (dx < 0 ? 2 : -2) : (dx < 0 ? 1 : -1);
      go(cur + step, velocity);
    }
  }, { passive: true });

  // Mouse wheel / trackpad scroll support with kinetic tilt
  let wheelTimeout = null;
  let wheelAccum = 0;
  let lastWheelTime = 0;
  wrap.addEventListener('wheel', e => {
    const delta = Math.abs(e.deltaX) > Math.abs(e.deltaY) ? e.deltaX : e.deltaY;
    if (Math.abs(delta) < 8) return;

    e.preventDefault();
    const now = Date.now();
    const dt = Math.max(1, now - lastWheelTime);
    lastWheelTime = now;
    wheelAccum += delta;

    const threshold = 36;
    if (Math.abs(wheelAccum) >= threshold) {
      const dir = wheelAccum > 0 ? 1 : -1;
      const velocity = -(wheelAccum / dt) * 0.15;
      go(cur + dir, velocity);
      wheelAccum = 0;
    }

    clearTimeout(wheelTimeout);
    wheelTimeout = setTimeout(() => { wheelAccum = 0; }, 140);
  }, { passive: false });
}

window.addEventListener('resize',()=>apply(false));
