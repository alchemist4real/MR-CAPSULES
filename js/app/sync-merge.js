/* How two copies of a module's saved data become one. Used by the app
   (js/app/sync.js) and by the server (lib/modstore.js), so both always agree.

   A copy is { data: { key: string }, ts: { key: ms } }. ts is when the key last
   changed; a key that has a ts but no data was deleted. No ts means the save is
   from before changes were timed, so its age is unknown. */
(function (root) {
  const FORBIDDEN = new Set(['__proto__', 'constructor', 'prototype']);
  const has = (o, k) => Object.prototype.hasOwnProperty.call(o, k);

  function mergeKampungPenyebut(baseStr, incStr) {
    let a, b;
    try { a = JSON.parse(baseStr); } catch (e) { return incStr; }
    try { b = JSON.parse(incStr); } catch (e) { return baseStr; }
    if (!a || typeof a !== 'object' || a.v !== 1) return incStr;
    if (!b || typeof b !== 'object' || b.v !== 1) return baseStr;
    const merged = Object.assign({}, a, b, { v: 1 });
    const sk = Object.assign({}, a.sk && typeof a.sk === 'object' ? a.sk : {});
    const incSk = b.sk && typeof b.sk === 'object' ? b.sk : {};
    for (const id of Object.keys(incSk)) {
      if (FORBIDDEN.has(id)) continue;
      const prev = sk[id], next = incSk[id];
      if (!next || typeof next !== 'object') continue;
      if (!prev || (Number(next.n) || 0) > (Number(prev.n) || 0) || ((Number(next.n) || 0) === (Number(prev.n) || 0) && (Number(next.m) || 0) > (Number(prev.m) || 0))) {
        sk[id] = next;
      }
    }
    merged.sk = sk;
    const wg = Object.assign({}, a.wg && typeof a.wg === 'object' ? a.wg : {});
    const incWg = b.wg && typeof b.wg === 'object' ? b.wg : {};
    for (const id of Object.keys(incWg)) {
      if (FORBIDDEN.has(id)) continue;
      const av = wg[id] === undefined ? -1 : Number(wg[id]);
      const bv = Number(incWg[id]);
      if (Number.isFinite(bv)) wg[id] = Math.max(Number.isFinite(av) ? av : -1, bv);
    }
    merged.wg = wg;
    for (const field of ['kb', 'tb', 'cb', 'sc']) {
      const map = Object.assign({}, a[field] && typeof a[field] === 'object' ? a[field] : {});
      const incMap = b[field] && typeof b[field] === 'object' ? b[field] : {};
      for (const id of Object.keys(incMap)) {
        if (FORBIDDEN.has(id)) continue;
        const prev = map[id], next = incMap[id];
        if (!next || typeof next !== 'object') continue;
        if (!prev || (Number(next.n) || 0) > (Number(prev.n) || 0)) map[id] = next;
      }
      if (Object.keys(map).length > 0 || a[field] || b[field]) merged[field] = map;
    }
    const seenEx = new Set();
    const exList = [];
    for (const list of [Array.isArray(b.ex) ? b.ex : [], Array.isArray(a.ex) ? a.ex : []]) {
      for (const entry of list) {
        if (!entry || typeof entry !== 'object') continue;
        const sig = String(entry.d || '') + JSON.stringify(entry.r || []);
        if (seenEx.has(sig)) continue;
        seenEx.add(sig);
        exList.push(entry);
        if (exList.length >= 8) break;
      }
      if (exList.length >= 8) break;
    }
    merged.ex = exList;
    merged.coins = Math.max(Number(a.coins) || 0, Number(b.coins) || 0);
    merged.best = Math.max(Number(a.best) || 0, Number(b.best) || 0);
    merged.streak = Math.max(Number(a.streak) || 0, Number(b.streak) || 0);
    merged.solved = Math.max(Number(a.solved) || 0, Number(b.solved) || 0);
    merged.name = (typeof b.name === 'string' && b.name.trim()) ? b.name : (typeof a.name === 'string' ? a.name : '');
    if (a.day && b.day && a.day === b.day) {
      merged.day = a.day;
      merged.dc = Math.max(Number(a.dc) || 0, Number(b.dc) || 0);
      merged.cd = Boolean(a.cd || b.cd);
    } else if (String(b.day || '') >= String(a.day || '')) {
      merged.day = b.day || '';
      merged.dc = Number(b.dc) || 0;
      merged.cd = Boolean(b.cd);
    } else {
      merged.day = a.day || '';
      merged.dc = Number(a.dc) || 0;
      merged.cd = Boolean(a.cd);
    }
    return JSON.stringify(merged);
  }

  // Per key the newest change wins, deletions included. On a tie the first copy
  // (the cloud) wins, and the other only fills in keys it does not have.
  function merge(cloud, other) {
    const a = { data: (cloud && cloud.data) || {}, ts: (cloud && cloud.ts) || {} };
    const b = { data: (other && other.data) || {}, ts: (other && other.ts) || {} };
    const out = { data: {}, ts: {} };
    const keys = new Set([a.data, a.ts, b.data, b.ts].flatMap(Object.keys));
    for (const k of keys) {
      if (FORBIDDEN.has(k)) continue;
      const ta = Number(a.ts[k]) || 0, tb = Number(b.ts[k]) || 0;
      const inA = has(a.data, k), inB = has(b.data, k);
      if (k === 'kampung-penyebut-v1' && inA && inB) {
        out.data[k] = tb > ta ? mergeKampungPenyebut(a.data[k], b.data[k]) : mergeKampungPenyebut(b.data[k], a.data[k]);
      } else if (tb > ta || (tb === ta && !inA)) {
        if (inB) out.data[k] = b.data[k];
      } else if (inA) {
        out.data[k] = a.data[k];
      }
      const t = Math.max(ta, tb);
      if (t) out.ts[k] = t;
    }
    return out;
  }

  // Same content, whatever the key order.
  function same(x, y) {
    const flat = (c) => JSON.stringify([c.data, c.ts].map((o) => Object.keys(o || {}).sort().map((k) => [k, o[k]])));
    return flat(x) === flat(y);
  }

  root.MrcMerge = { merge, same };
})(globalThis);
