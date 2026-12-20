(function () {
  var APP_URL = 'https://mr-capsules.vercel.app/';
  var statusEl = document.getElementById('statusMsg');
  var btn = document.getElementById('retryBtn');

  function tryConnect() {
    if (btn) {
      btn.disabled = true;
      btn.textContent = 'CONNECTING…';
    }
    if (statusEl) statusEl.textContent = 'Opening Mr. Capsules…';
    fetch(APP_URL, { mode: 'no-cors', cache: 'no-store' })
      .then(function () {
        window.location.replace(APP_URL);
      })
      .catch(function () {
        if (statusEl) statusEl.textContent = 'Still offline. Check your connection and retry.';
        if (btn) {
          btn.disabled = false;
          btn.textContent = 'RETRY';
        }
      });
  }

  if (btn) btn.addEventListener('click', tryConnect);
  window.addEventListener('online', tryConnect);
})();
