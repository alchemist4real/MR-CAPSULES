function diveIn(index) {
  const item = catalog[index];
  if (!item) return;

  if (item.isAd) {
    if (item.clickUrl) window.open(item.clickUrl, '_blank');
    return;
  }

  // Guest restriction 1: Semester 3 archive lockdown
  if (isCurrentUserGuest && item.type === 'semester' && (item.title.includes('3') || item.title.includes('Semester 3'))) {
    openGuestLimitModal('MEMBERS ONLY', 'Semester 3 is for members.');
    return;
  }
  
  if (item.type === 'file') {
    // Guest restriction 2: Maximum 3 preview modules
    if (isCurrentUserGuest) {
      let views = parseInt(localStorage.getItem('mr_guest_views') || '0', 10);
      if (views >= 3) {
        openGuestLimitModal('NO PREVIEWS LEFT', 'Guests can open 3 modules.');
        return;
      }
    }
    openFile(item.path, item.title, index);
    // Count the view after openFile has run its own limit check (synchronously, before its first
    // await). Counting first made openFile see 3 on the third module and refuse it.
    if (isCurrentUserGuest) {
      const used = parseInt(localStorage.getItem('mr_guest_views') || '0', 10);
      localStorage.setItem('mr_guest_views', used + 1);
      updateGuestBanner();
    }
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
    // each neighbour stays inside the coverflow box: its centre at most
    // (box - its own height) / 2 from the middle, so nothing runs under the
    // logo or the dock on short phones
    const fit = (sc) => Math.max(0, (box - H * sc) / 2);
    const y1 = Math.min(0.98 * H, box * 0.32, fit(0.82));
    const y2 = Math.max(y1, Math.min(1.62 * H, box * 0.48, fit(0.66)));
    const y3 = Math.max(y2, Math.min(1.95 * H, box * 0.58, fit(0.52)));
    cfGeom = {
      W, step: Math.max(y1, 0.45 * H), vertical: true,   // a floor so a squeezed ring is not hair-trigger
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
  // the dock's CRT shows where in the rack you are, as a channel number
  const crtCh = document.getElementById('crtCh');
  if (crtCh) crtCh.textContent = (cur + 1) + ' / ' + catalog.length;
  // and "changes channel" when the selection moves: the picture collapses to a line and opens again
  const crt = document.getElementById('mThumb');
  const chKey = (item.cover || '') + '|' + item.title;
  if (crt && crt.dataset.ch !== chKey) {
    const first = crt.dataset.ch === undefined;
    crt.dataset.ch = chKey;
    if (!first && crt.animate && !document.documentElement.classList.contains('perf-lite')
        && !matchMedia('(prefers-reduced-motion: reduce)').matches) {
      crt.querySelectorAll('.crt-screen > *').forEach(el => el.animate(
        [{ transform: 'scale(1.15, 0.03)', opacity: 0.6 },
         { transform: 'scale(1, 1.05)', opacity: 1, offset: 0.55 },
         { transform: 'none', opacity: 1 }],
        { duration: 320, easing: 'cubic-bezier(.2,.8,.3,1)' }));
    }
  }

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
  // a key, wheel or button press takes over from a gliding ring
  if (glide) { stopGlide(); if (wrap) wrap.classList.remove('cf-dragging'); cfPos = null; }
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

/* ── Drag: the ring follows the finger or mouse 1:1, then glides with momentum ──
   The drag starts after 4 px along the ring's axis (y on phones, x on
   desktop). On release the speed of the last ~80 ms is projected forward,
   so a quick flick always moves at least one tape and a hard one several;
   the ring then glides there frame by frame and settles with a small
   spring, instead of waiting on a CSS transition. Touching the ring while
   it glides catches it where it is. */
let drag = null, suppressClick = false, dragRaf = 0;
let glide = null;          // { raf, from, to, t0, dur }
let cfPos = null;          // where the ring is drawn now (fractional); null = at cur

function renderAt(pos) {
  cfPos = pos;
  const N = catalog.length;
  cards.forEach((el, i) => {
    const f = cfOffset(i, pos, N);
    if (Math.abs(f) > 3.5) { if (el._dragVis) { placeCard(el, 3.5 * Math.sign(f), 0); el._dragVis = false; } return; }
    el._dragVis = true;
    placeCard(el, f, 0);
    el.classList.remove('cf-far');
    if (Math.abs(f) <= 2.5) hydrate(el);
  });
}
function renderDrag() {
  dragRaf = 0;
  if (drag) renderAt(drag.pos);
}
function stopGlide() {
  if (!glide) return null;
  cancelAnimationFrame(glide.raf);
  clearTimeout(glide.timer);
  const p = cfPos;
  glide = null;
  return p;
}
// ease-out with a light overshoot: the "short spring" at the end of a glide
const springOut = t => { const c = 1.35; const u = t - 1; return 1 + (c + 1) * u * u * u + c * u * u; };
function glideTo(from, to) {
  const N = catalog.length;
  const dist = Math.abs(to - from);
  if (cfReduced() || dist < 0.001) { finishGlide(to); return; }
  const dur = Math.min(720, 240 + 110 * dist);
  wrap.classList.add('cf-dragging');               // no CSS transitions while JS draws
  glide = { from, to, t0: performance.now(), dur, raf: 0, timer: 0 };
  // if frames stall (background tab, iOS power saving), still land on time
  glide.timer = setTimeout(() => { if (glide) { cancelAnimationFrame(glide.raf); glide = null; finishGlide(to); } }, dur + 250);
  const step = now => {
    if (!glide) return;
    const t = Math.min(1, (now - glide.t0) / glide.dur);
    renderAt(glide.from + (glide.to - glide.from) * springOut(t));
    if (t < 1) glide.raf = requestAnimationFrame(step);
    else { clearTimeout(glide.timer); glide = null; finishGlide(to); }
  };
  glide.raf = requestAnimationFrame(step);
}
function finishGlide(target) {
  const N = catalog.length;
  wrap.classList.remove('cf-dragging');
  cfPos = null;
  cur = ((Math.round(target) % N) + N) % N;
  cards.forEach(el => { el._dragVis = false; });
  apply(true, 0); info();
}

if (wrap) {
  const axisDelta = (e) => {
    let d = e.clientX - drag.x0, o = e.clientY - drag.y0;
    if (geom().vertical) [d, o] = [o, d];      // phones: the swipe runs along y
    return [d, o];
  };
  wrap.addEventListener('pointerdown', e => {
    if ((e.pointerType === 'mouse' && e.button !== 0) || !catalog.length || drag) return;
    // catch a gliding ring where it is
    const caught = stopGlide();
    const start = caught !== null ? caught : cur;
    drag = { id: e.pointerId, x0: e.clientX, y0: e.clientY, pos0: start, pos: start, on: caught !== null, touch: e.pointerType !== 'mouse', samples: [[performance.now(), start]] };
    if (drag.on) {
      try { wrap.setPointerCapture(e.pointerId); } catch (err) {}
      suppressClick = true;
    }
  });
  wrap.addEventListener('pointermove', e => {
    if (!drag || e.pointerId !== drag.id) { tiltActive(e); return; }
    const [d, o] = axisDelta(e);
    if (!drag.on) {
      const slop = drag.touch ? 4 : 6;
      if (Math.abs(d) < slop || Math.abs(d) < Math.abs(o) * 0.9) {
        // clearly moving across the ring: this is not a swipe of the ring
        if (Math.abs(o) > 12 && Math.abs(o) > Math.abs(d) * 1.5) drag = null;
        return;
      }
      drag.on = true;
      drag.x0 = e.clientX; drag.y0 = e.clientY;   // no jump: start following from here
      wrap.classList.add('cf-dragging');
      try { wrap.setPointerCapture(e.pointerId); } catch (err) {}
      if (lastActive) resetTilt(lastActive);
      cards.forEach(el => { el.style.transitionDelay = ''; el._dragVis = true; });
      return;
    }
    drag.pos = drag.pos0 - d / geom().step;
    const now = performance.now();
    drag.samples.push([now, drag.pos]);
    while (drag.samples.length > 2 && now - drag.samples[0][0] > 80) drag.samples.shift();
    if (!dragRaf) dragRaf = requestAnimationFrame(renderDrag);
  });
  const endDrag = e => {
    if (!drag || (e && e.pointerId !== drag.id)) return;
    const d = drag; drag = null;
    if (dragRaf) { cancelAnimationFrame(dragRaf); dragRaf = 0; }
    if (!d.on) return;                          // a tap: let the click through
    suppressClick = true;
    setTimeout(() => { suppressClick = false; }, 0);
    const now = performance.now();
    while (d.samples.length > 2 && now - d.samples[0][0] > 80) d.samples.shift();
    const [t0, p0] = d.samples[0], [t1, p1] = d.samples[d.samples.length - 1];
    // a finger that stopped before lifting has no speed left
    const v = (now - t1 > 60) ? 0 : (p1 - p0) / Math.max(8, t1 - t0);   // tapes per ms
    let target = Math.round(d.pos + Math.max(-4, Math.min(4, v * 220)));
    // any deliberate flick (10 px or more) moves at least one tape
    const moved = d.pos - d.pos0;
    const movedPx = Math.abs(moved) * geom().step;
    if (target === Math.round(d.pos0) && movedPx >= 10) {
      if (Math.abs(v) > 0.0006) target += Math.sign(v);
      else if (Math.abs(moved) > 0.15) target += Math.sign(moved);
    }
    if (navigator.vibrate && Math.round(d.pos0) !== target) { try { navigator.vibrate(6); } catch (err) {} }
    renderAt(d.pos);
    glideTo(d.pos, target);
  };
  // the browser's own image drag would cancel the pointer stream mid-drag
  wrap.addEventListener('dragstart', e => e.preventDefault());
  wrap.addEventListener('pointerup', endDrag);
  wrap.addEventListener('pointercancel', endDrag);
  // iOS Safari: once a swipe has started, keep the page from claiming the
  // gesture (which would cancel the pointer stream mid-swipe)
  wrap.addEventListener('touchmove', e => { if (drag && drag.on) e.preventDefault(); }, { passive: false });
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
