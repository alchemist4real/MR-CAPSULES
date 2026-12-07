import crypto from 'crypto';

// Per warm instance: last built catalog, reused while the GitHub tree SHAs are unchanged.
const CATALOG_TTL_MS = 60 * 1000;
// Bump when the catalog output shape or matching rules change, so ETags issued for the old output no longer match.
const CATALOG_VERSION = 2;
let catalogCache = null;

function etagFor(value) {
  return `"${crypto.createHash('sha256').update(String(value)).digest('hex').slice(0, 40)}"`;
}

function ifNoneMatchHas(header, etag) {
  if (!header) return false;
  return String(header).split(',').some(t => {
    const v = t.trim();
    return v === '*' || v === etag || v === `W/${etag}`;
  });
}

export default async function handler(req, res) {
  if (req.method !== 'GET') return res.status(405).json({ error: 'Method not allowed' });

  res.setHeader('Access-Control-Allow-Origin', '*');
  res.setHeader('Access-Control-Allow-Methods', 'GET, OPTIONS');
  res.setHeader('Access-Control-Allow-Headers', 'Content-Type, If-None-Match');

  const token = process.env.GITHUB_TOKEN;
  let owner = process.env.GITHUB_CONTENT_OWNER || process.env.GITHUB_OWNER || 'alchemist4real';
  let contentRepo = process.env.GITHUB_CONTENT_REPO || 'MR-CAPSULES-CONTENT';
  let fallbackRepo = 'MR-CAPSULES';
  let branch = 'main';
  let activeMount = 'ALL';

  const supabaseUrl = process.env.SUPABASE_URL || 'https://hdhvrlkizorscvehttzd.supabase.co';
  const serviceKey = process.env.SUPABASE_SERVICE_ROLE_KEY;

  if (serviceKey) {
    try {
      const stateRes = await fetch(`${supabaseUrl}/rest/v1/gitrouter_app_state?id=eq.repo_mount_config&select=state_data`, {
        headers: { 'apikey': serviceKey, 'Authorization': `Bearer ${serviceKey}` }
      });
      if (stateRes.ok) {
        const rows = await stateRes.json();
        if (rows && rows[0]?.state_data) {
          const cfg = rows[0].state_data;
          if (cfg.primaryRepo) contentRepo = cfg.primaryRepo;
          if (cfg.fallbackRepo) fallbackRepo = cfg.fallbackRepo;
          if (cfg.owner) owner = cfg.owner;
          if (cfg.branch) branch = cfg.branch;
          if (cfg.activeMount) activeMount = cfg.activeMount;
        }
      }
    } catch(e) {}
  }

  // Raw file proxy endpoint (resilient fallback for iframe display)
  const reqFile = req.query.file || req.query.path;
  if (reqFile) {
    const cleanPath = String(reqFile).replace(/^\/+/, '').replace(/\.\./g, '');
    // Public proxy: only serve module HTML under content/, never arbitrary repo files
    if (!/^content\/.+\.html?$/i.test(cleanPath)) {
      return res.status(400).send('Invalid module path');
    }
    const encPath = cleanPath.split('/').map(s => encodeURIComponent(s)).join('/');
    
    // 1. Try primary repo raw with cache busting
    let rawRes = await fetch(`https://raw.githubusercontent.com/${owner}/${contentRepo}/${branch}/${encPath}`, {
      headers: { ...(token ? { 'Authorization': `Bearer ${token}` } : {}), 'User-Agent': 'Vercel-Proxy', 'Cache-Control': 'no-cache' }
    });
    // 2. Try fallback repo raw
    if (!rawRes.ok && contentRepo !== fallbackRepo) {
      rawRes = await fetch(`https://raw.githubusercontent.com/${owner}/${fallbackRepo}/${branch}/${encPath}`, {
        headers: { ...(token ? { 'Authorization': `Bearer ${token}` } : {}), 'User-Agent': 'Vercel-Proxy', 'Cache-Control': 'no-cache' }
      });
    }
    if (rawRes.ok) {
      const htmlText = await rawRes.text();
      const moduleEtag = etagFor(htmlText);
      res.setHeader('Content-Type', 'text/html; charset=utf-8');
      // If this URL is opened directly, run the module in an opaque origin so it
      // cannot touch the app's session storage on this domain.
      res.setHeader('Content-Security-Policy', 'sandbox allow-scripts allow-forms allow-modals allow-popups allow-popups-to-escape-sandbox allow-downloads');
      res.setHeader('X-Content-Type-Options', 'nosniff');
      res.setHeader('ETag', moduleEtag);
      res.setHeader('Cache-Control', 'public, max-age=0, s-maxage=60, stale-while-revalidate=86400');
      if (ifNoneMatchHas(req.headers['if-none-match'], moduleEtag)) return res.status(304).end();
      return res.status(200).send(htmlText);
    }
    res.setHeader('Cache-Control', 'no-cache, no-store, must-revalidate');
    return res.status(404).send('Module not found on GitHub');
  }

  try {
    const isRefreshReq = !!(req.query.t || req.query.refresh || req.headers['cache-control']?.includes('no-cache'));
    const cfgKey = [owner, contentRepo, fallbackRepo, branch, activeMount].join('|');
    const useFallbackTree = activeMount === 'ALL' && contentRepo !== fallbackRepo;
    const sendCatalog = (entry) => {
      res.setHeader('ETag', entry.etag);
      if (isRefreshReq) {
        res.setHeader('Cache-Control', 'no-cache, no-store, must-revalidate');
      } else {
        res.setHeader('Cache-Control', 'public, max-age=0, s-maxage=60, stale-while-revalidate=86400');
      }
      if (ifNoneMatchHas(req.headers['if-none-match'], entry.etag)) return res.status(304).end();
      return res.status(200).json(entry.result);
    };

    // Warm instance: a catalog built within the last 60 s is served with no GitHub calls at all
    const nowMs = Date.now();
    if (!isRefreshReq && catalogCache && catalogCache.cfgKey === cfgKey && nowMs - catalogCache.at < CATALOG_TTL_MS) {
      return sendCatalog(catalogCache);
    }

    // Fetch latest commit + tree SHA (cheap calls) so an unchanged tree skips the recursive walk
    const getRepoHead = async (repoName) => {
      try {
        const cRes = await fetch(`https://api.github.com/repos/${owner}/${repoName}/commits/${branch}?per_page=1&t=${Date.now()}`, {
          headers: {
            'Authorization': `Bearer ${token}`,
            'Accept': 'application/vnd.github+json',
            'User-Agent': 'Vercel-Proxy',
            'If-None-Match': '',
            'Cache-Control': 'no-cache, no-store, must-revalidate'
          }
        });
        if (cRes.ok) {
          const cData = await cRes.json();
          if (cData.sha) return { sha: cData.sha, treeSha: cData.commit?.tree?.sha || null };
        }
      } catch(e) {}
      return { sha: branch, treeSha: null };
    };

    const primaryHead = await getRepoHead(contentRepo);
    const fallbackHead = useFallbackTree ? await getRepoHead(fallbackRepo) : null;
    const treeKey = (primaryHead.treeSha && (!useFallbackTree || fallbackHead.treeSha))
      ? `${primaryHead.treeSha}|${useFallbackTree ? fallbackHead.treeSha : ''}`
      : null;
    if (!isRefreshReq && treeKey && catalogCache && catalogCache.cfgKey === cfgKey && catalogCache.treeKey === treeKey) {
      catalogCache.at = nowMs;
      return sendCatalog(catalogCache);
    }

    const targetSha = primaryHead.sha;
    let ghRes = await fetch(`https://api.github.com/repos/${owner}/${contentRepo}/git/trees/${targetSha}?recursive=1`, {
      method: 'GET',
      headers: {
        'Authorization': `Bearer ${token}`,
        'Accept': 'application/vnd.github+json',
        'User-Agent': 'Vercel-Proxy',
        'If-None-Match': '',
        'Cache-Control': 'no-cache, no-store, must-revalidate'
      }
    });

    let treeData = [];
    if (ghRes.ok) {
      const data = await ghRes.json();
      treeData = data.tree || [];
    }

    // If activeMount is ALL, also merge tree from fallbackRepo
    if (useFallbackTree) {
      try {
        const fbSha = fallbackHead.sha;
        const fbRes = await fetch(`https://api.github.com/repos/${owner}/${fallbackRepo}/git/trees/${fbSha}?recursive=1`, {
          method: 'GET',
          headers: {
            'Authorization': `Bearer ${token}`,
            'Accept': 'application/vnd.github+json',
            'User-Agent': 'Vercel-Proxy',
            'If-None-Match': '',
            'Cache-Control': 'no-cache, no-store, must-revalidate'
          }
        });
        if (fbRes.ok) {
          const fbData = await fbRes.json();
          const treeMap = new Map(treeData.map(i => [i.path, i]));
          (fbData.tree || []).forEach(item => {
            if (!treeMap.has(item.path)) {
              treeMap.set(item.path, item);
            }
          });
          treeData = Array.from(treeMap.values());
        }
      } catch(e) {}
    } else if (!ghRes.ok && contentRepo !== fallbackRepo) {
      console.warn(`[Content API] Content repo ${contentRepo} returned ${ghRes.status}. Falling back to ${fallbackRepo}...`);
      const fbSha = (await getRepoHead(fallbackRepo)).sha;
      ghRes = await fetch(`https://api.github.com/repos/${owner}/${fallbackRepo}/git/trees/${fbSha}?recursive=1`, {
        method: 'GET',
        headers: {
          'Authorization': `Bearer ${token}`,
          'Accept': 'application/vnd.github+json',
          'User-Agent': 'Vercel-Proxy',
          'If-None-Match': '',
          'Cache-Control': 'no-cache, no-store, must-revalidate'
        }
      });
      if (ghRes.ok) {
        const data = await ghRes.json();
        treeData = data.tree || [];
      }
    }

    if (treeData.length === 0 && !ghRes.ok) {
      throw new Error(`GitHub API Error: ${await ghRes.text()}`);
    }
    
    const data = { tree: treeData };
    
    const contentFiles = data.tree.filter(item => 
      item.type === 'blob' && 
      item.path.startsWith('content/') && 
      /\.html?$/i.test(item.path)
    );

    const semMap = {};
    const flatFiles = [];

    contentFiles.forEach(item => {
      const parts = item.path.split('/');
      let semesterName = 'Other Semesters';
      let blockName = 'Other Blocks';
      const fileName = parts.pop();
      
      if (parts.length >= 3) {
        semesterName = parts[1];
        blockName = parts[2];
      } else if (parts.length === 2) {
        blockName = parts[1];
      }

      let category = 'Other';
      let name = fileName.replace(/\.html?$/i, '').trim();
      
      if (fileName.includes('_')) {
        const fileParts = fileName.split('_');
        category = fileParts[0].trim();
        name = fileParts.slice(1).join('_').replace(/\.html?$/i, '').trim();
      }

      flatFiles.push({
        id: fileName,
        title: name,
        type: 'file',
        path: item.path,
        category: category,
        blockName: blockName,
        semesterName: semesterName
      });

      if (!semMap[semesterName]) semMap[semesterName] = {};
      if (!semMap[semesterName][blockName]) semMap[semesterName][blockName] = {};
      if (!semMap[semesterName][blockName][category]) semMap[semesterName][blockName][category] = [];
      
      semMap[semesterName][blockName][category].push({
        name: name,
        path: item.path
      });
    });

    const semesters = Object.keys(semMap).map(semName => {
      const blocksObj = semMap[semName];
      let semFilesCount = 0;
      
      const blocksArr = Object.keys(blocksObj).map(blockName => {
        const catsObj = blocksObj[blockName];
        let blockFilesCount = 0;
        
        const catsArr = Object.keys(catsObj).map(catName => {
          const filesArr = catsObj[catName];
          blockFilesCount += filesArr.length;
          return {
            id: catName,
            title: catName,
            type: 'category',
            totalFiles: filesArr.length,
            files: filesArr.map(f => ({
              id: f.name,
              title: f.name,
              type: 'file',
              path: f.path
            }))
          };
        });
        
        semFilesCount += blockFilesCount;
        
        return {
          id: blockName,
          title: `Block ${blockName}`,
          type: 'block',
          totalFiles: blockFilesCount,
          categories: catsArr
        };
      });
      
      return {
        id: semName,
        title: semName.toUpperCase(),
        type: 'semester',
        totalFiles: semFilesCount,
        blocks: blocksArr
      };
    });

    const maxCoverBytes = 1.5 * 1024 * 1024;
    const coversFiles = (treeData || []).filter(item => 
      item.type === 'blob' && 
      item.path.startsWith('cover/') && 
      /\.(png|jpe?g|gif|webp|avif)$/i.test(item.path) &&
      (!item.size || item.size <= maxCoverBytes)
    );
    const covers = coversFiles.map(c => c.path);

    const result = {
      semesters: semesters,
      files: flatFiles,
      covers: covers,
      contentCdn: process.env.CONTENT_CDN || `https://cdn.jsdelivr.net/gh/${owner}/${contentRepo}@main`
    };

    // Remember this catalog per tree SHA; ETag is derived from the tree SHAs (or the body if SHAs were unavailable)
    const entry = {
      cfgKey,
      treeKey,
      at: nowMs,
      result,
      etag: treeKey ? etagFor(`v${CATALOG_VERSION}|${cfgKey}|${treeKey}`) : etagFor(`v${CATALOG_VERSION}|${JSON.stringify(result)}`)
    };
    catalogCache = treeKey ? entry : null;
    return sendCatalog(entry);
  } catch (error) {
    return res.status(500).json({ message: error.message });
  }
}
