function encodePathSegments(relPath) {
  if (!relPath) return '';
  return relPath.replace(/^\/+/, '').split('/').map(seg => encodeURIComponent(seg)).join('/');
}

function getContentCdnUrl(relPath) {
  if (!relPath) return '';
  if (relPath.startsWith('http://') || relPath.startsWith('https://') || relPath.startsWith('data:')) {
    return relPath;
  }
  const defaultCdn = 'https://cdn.jsdelivr.net/gh/alchemist4real/MR-CAPSULES-CONTENT@main';
  const cdn = window.CONTENT_CDN || (window.appData && window.appData.contentCdn) || defaultCdn;
  const encodedPath = encodePathSegments(relPath);
  if (cdn) {
    return `${cdn.replace(/\/+$/, '')}/${encodedPath}`;
  }
  return `/${encodedPath}`;
}

let rawData = null;
let navHistory = [];
let catalog = [];
let covers = [];
let cur = 0;
let cards = [];
const cf = document.getElementById('cf');

async function init() {
  try {
    if (window.appData && window.appData.semesters) {
      try {
        applyData(window.appData);
      } catch(e) {
        console.error("Stale appData ignored", e);
      }
    } else {
      const res = await fetch('/data.js?t=' + Date.now());
      if (res.ok) {
        const text = await res.text();
        const jsonStr = text.replace(/^window\.appData\s*=\s*/, '').replace(/;\s*$/, '');
        applyData(JSON.parse(jsonStr));
      }
    }
  } catch(e) {
    console.error("Fallback to /api/content:", e);
    try {
      const res = await fetch('/api/content');
      if (res.ok) {
        const data = await res.json();
        applyData(data);
      }
    } catch(err) {
      console.error("Failed to load catalog from API:", err);
    }
  }

  // Load Klipy live GIF stream with Ads in background
  initKlipyGifs();

  // Dynamic live background sync to catch any web-uploaded modules immediately
  backgroundSync(true);
}

let isFlatMode = false;

function applyData(data) {
  rawData = data;
  updateCoversPool();
  
  if (isFlatMode) {
    navHistory = [];
    { const b = document.getElementById('btnBack'); if (b) b.style.display = 'none'; }
    const topBack = document.getElementById('btnTopBack');
    if (topBack) topBack.style.display = 'none';
    document.getElementById('btnToggleMode').setAttribute('aria-pressed', 'true');
    loadCatalog(data.files || []);
  } else {
    document.getElementById('btnToggleMode').setAttribute('aria-pressed', 'false');
    if (navHistory.length === 0) {
      { const b = document.getElementById('btnBack'); if (b) b.style.display = 'none'; }
      const topBack = document.getElementById('btnTopBack');
      if (topBack) topBack.style.display = 'none';
      loadCatalog(data.semesters);
    } else {
      { const b = document.getElementById('btnBack'); if (b) b.style.display = 'flex'; }
      const topBack = document.getElementById('btnTopBack');
      if (topBack) topBack.style.display = 'flex';
      if (!catalog.length) loadCatalog(data.semesters);
    }
  }
}

function refreshCurrentNavLevel(freshData) {
  if (!freshData || !freshData.semesters) return;
  if (isFlatMode) {
    loadCatalog(freshData.files || [], cur);
    return;
  }
  if (navHistory.length === 0) {
    loadCatalog(freshData.semesters, cur);
    return;
  }
  
  const semIndex = navHistory[0].index;
  const currentSemTitle = navHistory[0].array[semIndex]?.title;
  const targetSem = freshData.semesters.find(s => s.title === currentSemTitle || s.id === navHistory[0].array[semIndex]?.id) || freshData.semesters[semIndex];
  
  if (!targetSem) return;
  navHistory[0].array = freshData.semesters;
  
  if (navHistory.length === 1) {
    loadCatalog(targetSem.blocks || [], cur);
    return;
  }
  
  const blockIndex = navHistory[1].index;
  const currentBlockTitle = navHistory[1].array[blockIndex]?.title;
  const targetBlock = (targetSem.blocks || []).find(b => b.title === currentBlockTitle || b.id === navHistory[1].array[blockIndex]?.id) || targetSem.blocks?.[blockIndex];
  
  if (!targetBlock) return;
  navHistory[1].array = targetSem.blocks;
  
  if (navHistory.length === 2) {
    loadCatalog(targetBlock.categories || [], cur);
    return;
  }
  
  const catIndex = navHistory[2].index;
  const currentCatTitle = navHistory[2].array[catIndex]?.title;
  const targetCat = (targetBlock.categories || []).find(c => c.title === currentCatTitle || c.id === navHistory[2].array[catIndex]?.id) || targetBlock.categories?.[catIndex];
  
  if (!targetCat) return;
  navHistory[2].array = targetBlock.categories;
  
  if (navHistory.length === 3) {
    loadCatalog(targetCat.files || [], cur);
    return;
  }
}

let lastCatalogSyncAt = 0;
const CATALOG_SYNC_MIN_INTERVAL_MS = 5 * 60 * 1000;

async function backgroundSync(force = false, fresh = false) {
  // Throttle: at most one catalog revalidation per 5 minutes unless forced (startup / "sync now").
  if (!force && Date.now() - lastCatalogSyncAt < CATALOG_SYNC_MIN_INTERVAL_MS) return null;
  try {
    // Conditional request: the browser revalidates with the server ETag and gets 304 when unchanged.
    // The manual "sync now" button asks for a fresh read that skips the edge and server caches.
    const res = fresh
      ? await fetch('/api/content?refresh=1', { cache: 'no-store' })
      : await fetch('/api/content', { cache: 'no-cache', priority: 'low' });
    if (res.status === 304) {
      lastCatalogSyncAt = Date.now();
      return null;
    }
    if (res.ok) {
      lastCatalogSyncAt = Date.now();
      const etag = res.headers.get('ETag') || '';
      const freshData = await res.json();
      if (!freshData || !freshData.semesters) return null;

      const currentPaths = (rawData?.files || []).map(f => f.path).sort().join(',');
      const freshPaths = (freshData.files || []).map(f => f.path).sort().join(',');
      const isContentDifferent = currentPaths !== freshPaths;

      if (etag) {
        try {
          window.dispatchEvent(new CustomEvent('mrc:content-etag', {
            detail: { etag, moduleCount: freshData.files?.length || 0, isDifferent: isContentDifferent }
          }));
        } catch (e) {}
      }

      if (isContentDifferent || force || !catalog || catalog.length === 0) {
        console.log(`[Sync] Live catalog updated (${freshData.files?.length || 0} modules). Difference: ${isContentDifferent}`);
        rawData = freshData;
        window.appData = freshData;
        updateCoversPool();

        if (navHistory.length === 0) {
          applyData(freshData);
        } else {
          refreshCurrentNavLevel(freshData);
        }
      }
      return freshData;
    }
  } catch(e) {
    console.warn('[Sync] Background sync skipped:', e);
  }
  return null;
}

document.addEventListener('visibilitychange', () => {
  if (document.visibilityState === 'visible') {
    backgroundSync(false);
  }
});
window.addEventListener('focus', () => {
  backgroundSync(false);
});

function loadCatalog(newCatalog, restoreIndex = -1) {
  catalog = [...newCatalog];
  catalog.sort((a,b) => a.title.localeCompare(b.title, undefined, { numeric: true, sensitivity: 'base' }));
  
  // Fisher-Yates shuffle for unbiased randomization
  function shuffleArray(arr) {
    for (let i = arr.length - 1; i > 0; i--) {
      const j = Math.floor(Math.random() * (i + 1));
      [arr[i], arr[j]] = [arr[j], arr[i]];
    }
    return arr;
  }
  let shuffledCovers = shuffleArray([...covers]);
  let coverIndex = 0;

  catalog.forEach(item => {
    if (isLowPerfMode) {
      item.cover = '';
    } else if (covers.length > 0) {
      item.cover = shuffledCovers[coverIndex];
      coverIndex++;
      if (coverIndex >= shuffledCovers.length) {
        shuffledCovers = shuffleArray([...covers]);
        coverIndex = 0;
      }
    } else {
      item.cover = ''; 
    }
  });

  // Inject Klipy sponsored Ad item into catalog stream if available (using fast animated format)
  if (klipyAdsPool.length > 0 && !isLowPerfMode && catalog.length >= 3 && !catalog.some(c => c.isAd)) {
    const ad = klipyAdsPool[Math.floor(Math.random() * klipyAdsPool.length)];
    const adFile = ad.file || {};
    const adGif = ad.fast_url || ad.gif_url || adFile.sm?.webp?.url || adFile.sm?.gif?.url || adFile.md?.webp?.url || ad.url;
    if (adGif) {
      const adItem = {
        id: 'ad-' + (ad.id || Date.now()),
        title: ad.title || 'Sponsored',
        type: 'ad',
        cover: adGif,
        isAd: true,
        clickUrl: ad.click_url || ad.target_url || ad.url || '#'
      };
      catalog.splice(1, 0, adItem);
    }
  }

  buildCoverflow(restoreIndex);
}

// Yield to the main thread between chunks so large catalogs do not block input (break-up-long-tasks).
