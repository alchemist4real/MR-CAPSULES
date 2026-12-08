function yieldToMain() {
  if ('scheduler' in window && typeof window.scheduler.yield === 'function') return window.scheduler.yield();
  return new Promise(resolve => setTimeout(resolve, 0));
}
const COVERFLOW_CHUNK = 60;
let coverflowBuildToken = null;

function buildCoverflow(startIndex) {
  cf.innerHTML = '';
  const N = catalog.length;
  const initialCur = (startIndex >= 0 && startIndex < N) ? startIndex : Math.floor(N / 2);
  const items = catalog;

  const makeCard = (item, i) => {
    const el = document.createElement('div');
    el.className = 'card type-' + item.type + (item.isAd ? ' is-ad' : '');
    
    let metaText = '';
    if (item.isAd) metaText = "Sponsored";
    else if (item.type === 'semester') metaText = `${item.blocks ? item.blocks.length : 0} Blocks • ${item.totalFiles || 0} Files`;
    else if (item.type === 'block') metaText = `${item.categories ? item.categories.length : 0} Categories • ${item.totalFiles || 0} Files`;
    else if (item.type === 'category') metaText = `${item.files ? item.files.length : 0} Files`;
    else if (item.type === 'file') metaText = "HTML File";

    let off = ((i - initialCur % N + N) % N);
    if (off > Math.floor(N / 2)) off -= N;
    const isInitiallyNear = Math.abs(off) <= 2;

    const coverUrl = item.cover ? getContentCdnUrl(item.cover) : '';
    let artHtml = '<div class="art-dot-grid"></div>';

    if (coverUrl) {
      const initialSrc = isInitiallyNear ? coverUrl : '';
      const isCentred = i === initialCur;
      const fallbackAttr = `if(!this.dataset.triedRaw){this.dataset.triedRaw='1';this.src='https://raw.githubusercontent.com/alchemist4real/MR-CAPSULES-CONTENT/main/'+encodeURI('${item.cover.replace(/^\/+/, '')}');}`;
      artHtml = `
        <img class="art-bg ${isInitiallyNear ? 'loaded' : 'lazy'}"
             ${initialSrc ? `src="${initialSrc}"` : ''}
             data-src="${coverUrl}"
             alt="cover"
             loading="${isCentred ? 'eager' : 'lazy'}"
             ${isCentred ? 'fetchpriority="high"' : ''}
             decoding="async"
             onerror="${fallbackAttr}">
      `;
    }

    const esc = (v) => String(v).replace(/[&<>"]/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;' }[c]));
    const typeWord = item.isAd ? 'SPONSORED' : String(item.type || '').toUpperCase();
    el.innerHTML = `
      <div class="tape-box">
      <div class="tape-face tape-back"></div>
      <div class="tape-face tape-side tape-side-l"></div><div class="tape-face tape-side tape-side-r"></div>
      <div class="tape-face tape-cap tape-cap-t"></div><div class="tape-face tape-cap tape-cap-b"></div>
      <div class="art tape-case">
        <div class="tape-shell">
          <div class="tape-top">
            <span class="tape-type">${esc(typeWord)}</span>
            <span class="tape-top-meta">${esc(metaText)}</span>
            <span class="tape-brand">MR. CAPSULES</span>
          </div>
          <div class="tape-window">
            <div class="tape-print">${artHtml}</div>
            <div class="tape-reel tape-reel-l"></div><div class="tape-reel tape-reel-r"></div>
          </div>
        </div>
        <div class="tape-spine card-label">
          <span class="tape-spine-brand">MR. CAPSULES</span>
          <span class="tape-spine-meta a">${esc(metaText)}</span>
          <span class="tape-spine-band"><span class="s">${esc(item.title)}</span></span>
        </div>
      </div>
        ${item.isAd ? `<div class="klipy-ad-badge" style="position:absolute; top:8px; right:8px; background:#eab308; color:#000; font-size:9px; font-weight:800; padding:2px 6px; border-radius:4px; z-index:5;">SPONSORED</div>` : ''}
      </div>`;
    
    el.addEventListener('click', () => { 
      if (item.isAd && item.clickUrl) {
        window.open(item.clickUrl, '_blank');
        return;
      }
      if(el._off !== 0) go(i); 
      else diveIn(i); 
    });
    cf.appendChild(el);
    return el;
  };

  const token = {};
  coverflowBuildToken = token;
  cards = [];
  let built = 0;
  const buildChunk = () => {
    if (token !== coverflowBuildToken) return; // a newer build superseded this one
    const end = Math.min(N, built + COVERFLOW_CHUNK);
    for (; built < end; built++) cards.push(makeCard(items[built], built));
    if (built < N) return yieldToMain().then(buildChunk);
    if (catalog.length > 0) {
      cfGeom = null;
      cur = initialCur;
      lastActive = null;
      introCoverflow();
      info();
    } else {
      cf.innerHTML = '<div class="cf-empty">No content here yet</div>';
    }
  };
  buildChunk();

  updateBackButton();
}

function updateBackButton() {
  const btnBack = document.getElementById('btnBack');
  const btnTopBack = document.getElementById('btnTopBack');
  if (navHistory.length > 0) {
    if (btnBack) { btnBack.style.opacity = '1'; btnBack.style.pointerEvents = 'auto'; }
    if (btnTopBack) btnTopBack.style.display = 'flex';
  } else {
    if (btnBack) { btnBack.style.opacity = '0.2'; btnBack.style.pointerEvents = 'none'; }
    if (btnTopBack) btnTopBack.style.display = 'none';
  }
}
