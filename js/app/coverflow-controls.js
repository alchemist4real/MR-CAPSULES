function diveIn(index) {
  const item = catalog[index];
  if (!item) return;

  if (item.isAd) {
    if (item.clickUrl) window.open(item.clickUrl, '_blank');
    return;
  }

  // Guest restriction 1: Semester 3 archive lockdown
  if (isCurrentUserGuest && item.type === 'semester' && (item.title.includes('3') || item.title.includes('Semester 3'))) {
    openGuestLimitModal('MEMBERS ONLY', 'Semester 3 is for members. Make a free account to open it.');
    return;
  }
  
  if (item.type === 'file') {
    // Guest restriction 2: Maximum 3 preview modules
    if (isCurrentUserGuest) {
      let views = parseInt(localStorage.getItem('mr_guest_views') || '0', 10);
      if (views >= 3) {
        openGuestLimitModal('3 OF 3 PREVIEWS USED', 'Guests can open 3 modules. Make a free account to open all of them.');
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

/* ── Geometry ──
   Slots are measured in card widths, so the layout scales with the CSS --k.
   Off-centre cards step back on a geometric scale (0.8, 0.8²) and mirror
   about the centre line. Fractional offsets interpolate between slots, which
   is what lets a drag move the whole ring continuously. */
let cfGeom = null;
// Phones roll the ring vertically: the same slots, measured along y, turning about x.
const cfVertical = () => window.matchMedia('(max-width: 600px)').matches;
function geom() {
  if (cfGeom) return cfGeom;
  const W = (cards[0] && cards[0].offsetWidth) || 320;
  if (cfVertical()) {
    const H = (cards[0] && cards[0].offsetHeight) || 180;
    const box = wrap ? wrap.clientHeight : window.innerHeight * 0.6;
    const y1 = Math.min(0.98 * H, box * 0.32);
    const y2 = Math.min(1.62 * H, box * 0.48);
    const y3 = Math.min(1.95 * H, box * 0.58);
    cfGeom = {
      W, step: y1, vertical: true,
      slots: [
        { tx: 0,  tz: 0,         ry: 0,  sc: 1.00, op: 1.00 },
        { tx: y1, tz: -0.30 * W, ry: 34, sc: 0.82, op: 1.00 },
        { tx: y2, tz: -0.60 * W, ry: 48, sc: 0.66, op: 0.75 },
        { tx: y3, tz: -0.90 * W, ry: 64, sc: 0.52, op: 0.00 },
      ],
    };
    return cfGeom;
  }
  const vw = window.innerWidth;
  const x1 = Math.min(0.80 * W, vw * 0.36);
  const x2 = Math.min(1.40 * W, vw * 0.62);
  const x3 = Math.min(1.75 * W, vw * 0.85);
  cfGeom = {
    W, step: x1,
    slots: [
      { tx: 0,  tz: 0,         ry: 0,  sc: 1.00, op: 1.00 },
      { tx: x1, tz: -0.40 * W, ry: 38, sc: 0.80, op: 1.00 },
      { tx: x2, tz: -0.80 * W, ry: 50, sc: 0.64, op: 0.75 },
      { tx: x3, tz: -1.20 * W, ry: 68, sc: 0.51, op: 0.00 },
    ],
  };
  return cfGeom;
}

// slot for a (possibly fractional) offset from the centre
function slotAt(f) {
  const g = geom().slots;
  const sign = f < 0 ? -1 : 1;
  const a = Math.min(Math.abs(f), 3);
  const i = Math.min(Math.floor(a), 2), t = a - i;
  const A = g[i], B = g[i + 1];
  const L = (k) => A[k] + (B[k] - A[k]) * t;
  const d = sign * L('tx'), r = -sign * L('ry');
  return geom().vertical
    ? { tx: 0, ty: d, tz: L('tz'), ry: 0, rx: -r, sc: L('sc'), op: L('op'), zi: 10 - Math.round(a * 2) }
    : { tx: d, ty: 0, tz: L('tz'), ry: r, rx: 0, sc: L('sc'), op: L('op'), zi: 10 - Math.round(a * 2) };
}
// kept for callers that pass whole offsets
function slot(off) { return slotAt(off); }

function cfOffset(i, pos, N) {
  let off = ((i - pos) % N + N) % N;
  if (off > N / 2) off -= N;
  return off;
}

function hydrate(el) {
  const img = el.querySelector('.art-bg[data-src]');
  if (img && (!img.src || img.src === window.location.href || img.classList.contains('lazy'))) {
    img.src = img.dataset.src;
    img.classList.remove('lazy');
    img.classList.add('loaded');
  }
}

function placeCard(el, f, tiltZ) {
  const s = slotAt(f);
  el.style.transform = `translate3d(${s.tx.toFixed(1)}px,${s.ty.toFixed(1)}px,${s.tz.toFixed(1)}px) rotateX(${s.rx.toFixed(2)}deg) rotateY(${s.ry.toFixed(2)}deg) rotateZ(${tiltZ.toFixed(1)}deg) scale(${s.sc.toFixed(4)})`;
  // Opacity below 1 on the card would flatten its 3D box, so the fade is
  // passed to the faces instead; the card itself is only fully on or off.
  el.style.opacity = s.op < 0.02 ? 0 : 1;
  el.style.setProperty('--op', s.op.toFixed(3));
  el.style.zIndex = s.zi;
}

let scrollTimer = null;
const wrap = document.getElementById('cfWrap');
const cfReduced = () => document.documentElement.classList.contains('perf-lite')
  || window.matchMedia('(prefers-reduced-motion: reduce)').matches;

function triggerFastScrollAnim() {
  if (wrap) wrap.classList.add('fast-scrolling');
  clearTimeout(scrollTimer);
  scrollTimer = setTimeout(() => {
    if (wrap) wrap.classList.remove('fast-scrolling');
    apply(true, 0);
  }, 220);
}

let lastActive = null;
function apply(anim, tiltZ = 0, stagger = false){
  if(!catalog.length) return;
  const N = catalog.length;
  cards.forEach((el,i)=>{
    const off = Math.round(cfOffset(i, cur, N));
    el._off = off;
    const near = Math.abs(off) <= 3;
    el.style.transitionDelay = (stagger && near && !cfReduced()) ? `${Math.abs(off) * 70}ms` : '';
    placeCard(el, off, off === 0 ? tiltZ : tiltZ * 0.45);
    el.style.pointerEvents = Math.abs(off) <= 2 ? 'auto' : 'none';
    el.classList.toggle('card-active', off === 0);
    // Cards beyond the fade-out slots are fully transparent: stop painting them
    // and drop their compositor layers (big catalogs had one layer per card).
    el.classList.toggle('cf-far', Math.abs(off) > 4);
    if (Math.abs(off) <= 2) hydrate(el);
  });
  const active = cards[cur];
  if (active && active !== lastActive) {
    if (lastActive) { lastActive.classList.remove('card-land'); resetTilt(lastActive); }
    if (anim && !cfReduced()) {
      active.classList.remove('card-land');
      void active.offsetWidth;
      active.classList.add('card-land');
    }
    lastActive = active;
  }
}

// Cards fly in from depth, nearest first (used when a level opens).
function introCoverflow() {
  if (!cards.length || !wrap) return apply(false);
  if (cfReduced()) return apply(false);
  const N = catalog.length;
  wrap.classList.add('cf-instant');
  cards.forEach((el, i) => {
    const off = cfOffset(i, cur, N);
    if (Math.abs(off) > 3) return;
    const s = slotAt(off);
    el.style.transform = `translate3d(${(s.tx * 0.4).toFixed(1)}px,${(s.ty * 0.4 + geom().W * 0.25).toFixed(1)}px,${(-geom().W * 1.4).toFixed(1)}px) rotateX(${s.rx}deg) rotateY(${s.ry}deg) scale(0.6)`;
    el.style.opacity = 0;
  });
  void wrap.offsetWidth;
  wrap.classList.remove('cf-instant');
  apply(true, 0, true);
}

function info(){
  if(!catalog.length) return;
  const item = catalog[cur];
  
  const mSong = document.getElementById('mSong');
  if (mSong) mSong.textContent = item.title;
  
  let typeLabel = "SEMESTER";
  if (item.type === 'block') typeLabel = "BLOCK";
  if (item.type === 'category') typeLabel = "CATEGORY";
  if (item.type === 'file') typeLabel = "FILE";
  const mArtist = document.getElementById('mArtist');
  if (mArtist) mArtist.textContent = typeLabel;
  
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

const topBackBtn = document.getElementById('btnTopBack');
if (topBackBtn) topBackBtn.addEventListener('click', goBack);

document.addEventListener('keydown',e=>{
  if (document.getElementById('iframeViewer').classList.contains('active')) return;
  const tag = e.target.tagName.toLowerCase();
  if (tag === 'input' || tag === 'textarea') return;

  if(e.key==='ArrowLeft' || e.key==='ArrowUp')    { e.preventDefault(); go(cur-1); }
  if(e.key==='ArrowRight' || e.key==='ArrowDown') { e.preventDefault(); go(cur+1); }
  if(e.key===' ' || e.key==='Enter'){e.preventDefault(); diveIn(cur);}
  if(e.key==='Backspace' || e.key==='Escape'){e.preventDefault(); goBack();}
});

/* ── Drag: the ring follows the finger or mouse, then settles with momentum ── */
let drag = null, suppressClick = false, dragRaf = 0;
function renderDrag() {
  dragRaf = 0;
  if (!drag) return;
  const N = catalog.length;
  cards.forEach((el, i) => {
    const f = cfOffset(i, drag.pos, N);
    if (Math.abs(f) > 3.5) { if (el._dragVis) { placeCard(el, 3.5 * Math.sign(f), 0); el._dragVis = false; } return; }
    el._dragVis = true;
    placeCard(el, f, 0);
    el.classList.remove('cf-far');
    if (Math.abs(f) <= 2.5) hydrate(el);
  });
}
if (wrap) {
  wrap.addEventListener('pointerdown', e => {
    if (e.button !== 0 || !catalog.length) return;
    drag = { id: e.pointerId, x0: e.clientX, y0: e.clientY, pos0: cur, pos: cur, on: false, samples: [[performance.now(), cur]] };
  });
  wrap.addEventListener('pointermove', e => {
    if (!drag || e.pointerId !== drag.id) { tiltActive(e); return; }
    let dx = e.clientX - drag.x0, dy = e.clientY - drag.y0;
    if (geom().vertical) [dx, dy] = [dy, dx];   // phones: the swipe runs along y
    if (!drag.on) {
      if (Math.abs(dx) < 8 || Math.abs(dx) < Math.abs(dy) * 1.25) return;
      drag.on = true;
      wrap.classList.add('cf-dragging');
      try { wrap.setPointerCapture(e.pointerId); } catch (err) {}
      if (lastActive) resetTilt(lastActive);
      cards.forEach(el => { el.style.transitionDelay = ''; el._dragVis = true; });
    }
    drag.pos = drag.pos0 - dx / geom().step;
    const now = performance.now();
    drag.samples.push([now, drag.pos]);
    while (drag.samples.length > 2 && now - drag.samples[0][0] > 90) drag.samples.shift();
    if (!dragRaf) dragRaf = requestAnimationFrame(renderDrag);
  });
  const endDrag = e => {
    if (!drag || (e && e.pointerId !== drag.id)) return;
    const d = drag; drag = null;
    if (!d.on) return;
    suppressClick = true;
    setTimeout(() => { suppressClick = false; }, 0);
    wrap.classList.remove('cf-dragging');
    const [t0, p0] = d.samples[0], [t1, p1] = d.samples[d.samples.length - 1];
    const v = (p1 - p0) / Math.max(1, t1 - t0);            // cards per ms
    const fling = Math.max(-3, Math.min(3, v * 180));      // momentum, at most 3 cards
    const target = Math.round(d.pos + fling);
    if (navigator.vibrate && Math.round(d.pos0) !== target) { try { navigator.vibrate(6); } catch (err) {} }
    go(target, Math.abs(v) > 0.004 ? -v * 400 : 0);
  };
  wrap.addEventListener('pointerup', endDrag);
  wrap.addEventListener('pointercancel', endDrag);
  // a drag must not also count as a click on the card under the pointer
  wrap.addEventListener('click', e => { if (suppressClick) { e.stopPropagation(); e.preventDefault(); } }, true);

  /* ── Hover tilt: the centre card leans toward the mouse, its cover drifts the other way ── */
  wrap.addEventListener('pointerleave', () => { if (lastActive) resetTilt(lastActive); });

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

function tiltActive(e) {
  if (e.pointerType !== 'mouse' || cfReduced()) return;
  const el = lastActive;
  if (!el || !el.classList.contains('card-active')) return;
  const r = el.getBoundingClientRect();
  const nx = Math.max(-1, Math.min(1, (e.clientX - (r.left + r.width / 2)) / (r.width / 2)));
  const ny = Math.max(-1, Math.min(1, (e.clientY - (r.top + r.height / 2)) / (r.height / 2)));
  const inside = Math.abs(nx) < 1 && Math.abs(ny) < 1;
  if (!inside) return resetTilt(el);
  const mag = Math.hypot(nx, ny);
  el.style.rotate = mag < 0.01 ? '' : `${(-ny).toFixed(3)} ${nx.toFixed(3)} 0 ${(mag * 7).toFixed(2)}deg`;
  const sheen = el.querySelector('.tape-case');
  if (sheen) sheen.style.setProperty('--glare-x', `${(50 + nx * 30).toFixed(1)}%`);
}
function resetTilt(el) {
  el.style.rotate = '';
  const sheen = el.querySelector('.tape-case');
  if (sheen) sheen.style.removeProperty('--glare-x');
}

window.addEventListener('resize',()=>{ cfGeom = null; apply(false); });
