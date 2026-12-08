/* ══ PERFORMANCE ENGINE ══ */
const perfToggleCb = document.getElementById('perfToggleCb');
let isLowPerfMode = false;
let perfModeExplicit = false;
try {
  const storedPerf = localStorage.getItem('mr_low_perf');
  perfModeExplicit = storedPerf === 'on' || storedPerf === 'off';
  isLowPerfMode = storedPerf === 'on';
} catch(e) {}
// Automatic perf mode for constrained devices, only when the user never chose a setting.
if (!perfModeExplicit) {
  try {
    isLowPerfMode = (navigator.deviceMemory !== undefined && navigator.deviceMemory <= 2)
      || (navigator.hardwareConcurrency !== undefined && navigator.hardwareConcurrency <= 2)
      || !!(navigator.connection && navigator.connection.saveData)
      || window.matchMedia('(prefers-reduced-motion: reduce)').matches;
  } catch(e) {}
}

function applyPerfMode(val, skipRender) {
  isLowPerfMode = (val === 'on');
  document.documentElement.classList.toggle('perf-lite', isLowPerfMode);
  if (perfToggleCb) perfToggleCb.checked = isLowPerfMode;
  if (!skipRender && catalog.length > 0) {
    loadCatalog(catalog, cur); // re-render CURRENT catalog to apply covers
  }
}
applyPerfMode(isLowPerfMode ? 'on' : 'off', true);

if (perfToggleCb) {
  perfToggleCb.addEventListener('change', async (e) => {
    const val = e.target.checked ? 'on' : 'off';
    try {
      localStorage.setItem('mr_low_perf', val);
    } catch(e) {}
    applyPerfMode(val, false);
    
    if (window.supabaseClient) {
      const { data: { session } } = await window.supabaseClient.auth.getSession();
      if (session) {
        await window.supabaseClient.auth.updateUser({
          data: { low_perf_mode: (val === 'on') }
        });
      }
    }
  });
}
