// API keys module

// ═══════════════════════════════════════════════════════════════
// API KEYS MODULE — appended to admin.js
// Uses: window.sessionToken (set by verifyAdmin at line 250)
//       showToast() (defined at line ~1551)
//       customConfirm() (defined at line ~193)
//       sanitize() (defined at line ~42)
// All functions are scoped in an IIFE to avoid global leaks.
// ═══════════════════════════════════════════════════════════════

(function initApiKeysModule() {
  window._lastCreatedKey = '';

  function bindKeyEvents() {
    var btnRefresh = document.getElementById('btnRefreshApiKeys');
    if (btnRefresh) btnRefresh.onclick = loadApiKeys;

    var btnGenerate = document.getElementById('btnGenerateApiKey');
    if (btnGenerate) btnGenerate.onclick = generateApiKey;

    var newKeyNameInput = document.getElementById('newKeyName');
    if (newKeyNameInput) {
      newKeyNameInput.onkeydown = function(e) {
        if (e.key === 'Enter') {
          e.preventDefault();
          generateApiKey();
        }
      };
    }

    // Modal Copy & Close events
    var btnCopyCreatedKey = document.getElementById('btnCopyCreatedKey');
    if (btnCopyCreatedKey) btnCopyCreatedKey.onclick = copyCreatedKey;

    var btnCloseModalDone = document.getElementById('btnCloseApiKeyModalDone');
    if (btnCloseModalDone) {
      btnCloseModalDone.onclick = function() {
        var modal = document.getElementById('apiKeyCreatedModal');
        if (window.ModalManager) ModalManager.close(modal);
        else if (modal) modal.classList.remove('active');
        loadApiKeys();
      };
    }

    var btnModalCopyAntigravityConfig = document.getElementById('btnModalCopyAntigravityConfig');
    if (btnModalCopyAntigravityConfig) {
      btnModalCopyAntigravityConfig.onclick = async function() {
        var k = window._lastCreatedKey || (document.getElementById('createdApiKeyInput')?.value) || 'mrc_your_api_key_here';
        var configObj = {
          mcpServers: {
            "mr-capsules": {
              url: window.location.origin + "/api/mcp",
              headers: {
                "x-api-key": k
              }
            }
          }
        };
        var ok = await safeCopyToClipboard(JSON.stringify(configObj, null, 2));
        var orig = btnModalCopyAntigravityConfig.innerText;
        btnModalCopyAntigravityConfig.innerText = ok ? 'COPIED' : 'COPY FAILED';
        setTimeout(function() { btnModalCopyAntigravityConfig.innerText = orig; }, 1800);
      };
    }

    var btnModalCopyClaudeConfig = document.getElementById('btnModalCopyClaudeConfig');
    if (btnModalCopyClaudeConfig) {
      btnModalCopyClaudeConfig.onclick = async function() {
        var k = window._lastCreatedKey || (document.getElementById('createdApiKeyInput')?.value) || 'mrc_your_api_key_here';
        var claudeConfig = {
          mcpServers: {
            "mr-capsules": {
              command: "npx",
              args: ["-y", "mcp-remote", window.location.origin + "/api/mcp", "--header", "x-api-key: " + k]
            }
          }
        };
        var ok = await safeCopyToClipboard(JSON.stringify(claudeConfig, null, 2));
        var orig = btnModalCopyClaudeConfig.innerText;
        btnModalCopyClaudeConfig.innerText = ok ? 'COPIED' : 'COPY FAILED';
        setTimeout(function() { btnModalCopyClaudeConfig.innerText = orig; }, 1800);
      };
    }

    var btnModalCopyBearerHeader = document.getElementById('btnModalCopyBearerHeader');
    if (btnModalCopyBearerHeader) {
      btnModalCopyBearerHeader.onclick = async function() {
        var k = window._lastCreatedKey || (document.getElementById('createdApiKeyInput')?.value) || 'mrc_your_api_key_here';
        var headerStr = 'Authorization: Bearer ' + k;
        var ok = await safeCopyToClipboard(headerStr);
        var orig = btnModalCopyBearerHeader.innerText;
        btnModalCopyBearerHeader.innerText = ok ? 'COPIED' : 'COPY FAILED';
        setTimeout(function() { btnModalCopyBearerHeader.innerText = orig; }, 1800);
      };
    }

    // Connector Section Copy Handlers
    var btnCopyAntigravityConfig = document.getElementById('btnCopyAntigravityConfig');
    if (btnCopyAntigravityConfig) {
      btnCopyAntigravityConfig.onclick = async function() {
        var apiKeyVal = window._lastCreatedKey || 'mrc_your_api_key_here';
        var configObj = {
          mcpServers: {
            "mr-capsules": {
              url: window.location.origin + "/api/mcp",
              headers: {
                "x-api-key": apiKeyVal
              }
            }
          }
        };
        var ok = await safeCopyToClipboard(JSON.stringify(configObj, null, 2));
        var orig = btnCopyAntigravityConfig.innerText;
        btnCopyAntigravityConfig.innerText = ok ? 'COPIED' : 'COPY FAILED';
        setTimeout(function() { btnCopyAntigravityConfig.innerText = orig; }, 1500);
      };
    }

    var btnCopyAntigravityEndpoint = document.getElementById('btnCopyAntigravityEndpoint');
    if (btnCopyAntigravityEndpoint) {
      btnCopyAntigravityEndpoint.onclick = async function() {
        var ep = window.location.origin + '/api/mcp';
        var ok = await safeCopyToClipboard(ep);
        var orig = btnCopyAntigravityEndpoint.innerText;
        btnCopyAntigravityEndpoint.innerText = ok ? 'COPIED' : 'COPY FAILED';
        setTimeout(function() { btnCopyAntigravityEndpoint.innerText = orig; }, 1500);
      };
    }

    var btnCopyClaudeEndpoint = document.getElementById('btnCopyClaudeEndpoint');
    if (btnCopyClaudeEndpoint) {
      btnCopyClaudeEndpoint.onclick = async function() {
        var ep = window.location.origin + '/api/mcp';
        var ok = await safeCopyToClipboard(ep);
        var orig = btnCopyClaudeEndpoint.innerText;
        btnCopyClaudeEndpoint.innerText = ok ? 'COPIED' : 'COPY FAILED';
        setTimeout(function() { btnCopyClaudeEndpoint.innerText = orig; }, 1500);
      };
    }

    var btnCopyOpenApiUrl = document.getElementById('btnCopyOpenApiUrl');
    if (btnCopyOpenApiUrl) {
      btnCopyOpenApiUrl.onclick = async function() {
        var preset = (document.getElementById('chatGptPresetSelect')?.value) || 'essential';
        var url = window.location.origin + '/api/openapi.json?category=' + encodeURIComponent(preset);
        var ok = await safeCopyToClipboard(url);
        var orig = btnCopyOpenApiUrl.innerText;
        btnCopyOpenApiUrl.innerText = ok ? 'COPIED' : 'COPY FAILED';
        setTimeout(function() { btnCopyOpenApiUrl.innerText = orig; }, 1500);
      };
    }

    var btnCopyOpenApiJson = document.getElementById('btnCopyOpenApiJson');
    if (btnCopyOpenApiJson) {
      btnCopyOpenApiJson.onclick = async function() {
        var preset = (document.getElementById('chatGptPresetSelect')?.value) || 'essential';
        var url = '/api/openapi.json?category=' + encodeURIComponent(preset);
        btnCopyOpenApiJson.innerText = 'FETCHING…';
        try {
          var res = await fetch(url);
          var json = await res.json();
          var ok = await safeCopyToClipboard(JSON.stringify(json, null, 2));
          btnCopyOpenApiJson.innerText = ok ? 'COPIED' : 'COPY FAILED';
          setTimeout(function() { btnCopyOpenApiJson.innerText = 'Copy JSON'; }, 1500);
        } catch(e) {
          btnCopyOpenApiJson.innerText = 'COPY FAILED';
          setTimeout(function() { btnCopyOpenApiJson.innerText = 'Copy JSON'; }, 1500);
        }
      };
    }

    var btnCopyGptPrompt = document.getElementById('btnCopyGptPrompt');
    if (btnCopyGptPrompt) {
      btnCopyGptPrompt.onclick = async function() {
        var prompt = 'You are the Mr. Capsules and DoctorTablet medical assistant. You reach the medical modules and clinical notes through Actions.\n\nRules for notes (doctortablet_save_note):\n1. Map the topic and its hierarchy first.\n2. Write dense clinical reasoning with real cases and exam traps, not a slide transcript.\n3. Use GitHub callouts ([!NOTE], [!TIP], [!WARNING]), comparison tables, Mermaid diagrams and LaTeX for formulas and scores ($...$ / $$...$$).\n4. Set author to the user\'s full name without titles (no "dr." or "S.Ked").\n5. Write notes in Indonesian; keep medical terms as they are.';
        var ok = await safeCopyToClipboard(prompt);
        var orig = btnCopyGptPrompt.innerText;
        btnCopyGptPrompt.innerText = ok ? 'COPIED' : 'COPY FAILED';
        setTimeout(function() { btnCopyGptPrompt.innerText = orig; }, 2000);
      };
    }

    var tab = document.getElementById('tabApiKeys');
    if (tab) {
      tab.addEventListener('click', function() {
        setTimeout(loadApiKeys, 50);
      });
    }
  }

  // Bind events immediately if DOM is ready, and also listen for adminReady
  if (document.readyState === 'loading') {
    document.addEventListener('DOMContentLoaded', bindKeyEvents);
  } else {
    bindKeyEvents();
  }
  window.addEventListener('adminReady', function() {
    bindKeyEvents();
    loadApiKeys();
  });

  window.loadApiKeys = loadApiKeys;

  // POST to /api/mcp using existing session JWT with localStorage fallback
  async function mcpCall(method, params) {
    var tok = window.sessionToken;
    if (!tok) {
      try {
        var stored = localStorage.getItem('sb-hdhvrlkizorscvehttzd-auth-token');
        if (stored) {
          var parsed = JSON.parse(stored);
          tok = parsed.access_token || parsed.currentSession?.access_token;
          if (tok) window.sessionToken = tok;
        }
      } catch(e) {}
    }
    if (!tok) throw new Error('Not signed in');

    var res = await fetch('/api/mcp', {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        'Authorization': 'Bearer ' + tok
      },
      body: JSON.stringify({ method: method, params: params || {} })
    });
    var data = await res.json();
    if (!data.success) throw new Error(data.error || 'Unknown error');
    return data.result;
  }

  // Short dates for the key and session rows: "26 Nov 2026"
  function shortDate(v) { return v ? new Date(v).toLocaleDateString('en-GB', { day: 'numeric', month: 'short', year: 'numeric' }) : ''; }
  function ago(v) { return v ? (window.timeAgo ? window.timeAgo(v) : shortDate(v)) : 'never'; }
  function escAttr(v) {
    return String(v == null ? '' : v)
      .replace(/&/g, '&amp;')
      .replace(/</g, '&lt;')
      .replace(/>/g, '&gt;')
      .replace(/"/g, '&quot;')
      .replace(/'/g, '&#39;');
  }

  async function loadOAuthTokens() {
    var oauthListEl = document.getElementById('oauthTokensList');
    var statOauthSessions = document.getElementById('statOauthSessions');
    if (!oauthListEl) return;
    if (!oauthListEl.dataset.actionsBound) {
      oauthListEl.dataset.actionsBound = '1';
      oauthListEl.addEventListener('click', function(e) {
        var btn = e.target.closest('button[data-action="revoke-oauth"]');
        if (!btn) return;
        window._revokeOAuthToken(btn.dataset.tokenId || '', btn.dataset.userEmail || '', btn.dataset.clientName || '');
      });
    }
    oauthListEl.innerHTML = '<div class="adm-empty">LOADING…</div>';
    try {
      var result = await mcpCall('oauth_tokens_list', {});
      var tokens = result.tokens || [];
      if (statOauthSessions) statOauthSessions.textContent = tokens.length;
      if (tokens.length === 0) {
        oauthListEl.innerHTML = '<div class="adm-empty">NO APPS CONNECTED YET</div>';
        return;
      }
      oauthListEl.innerHTML = tokens.map(function(t) {
        var cid = String(t.client_id || t.client_name || '').toLowerCase();
        var name = (cid.includes('antigravity') || cid.includes('gemini')) ? 'Google Antigravity' : ((cid.includes('chatgpt') || cid.includes('openai')) ? 'ChatGPT' : 'Claude');
        var meta = [sanitize(t.user_email || ''), 'connected ' + ago(t.created_at), t.expires_at ? 'expires ' + shortDate(t.expires_at) : 'no expiry'].filter(Boolean);
        return '<div class="adm-key-row">' +
          '<div class="adm-key-main">' +
            '<div class="adm-key-title"><b>' + name + '</b><span class="adm-pill adm-pill-solid">CONNECTED</span></div>' +
            '<div class="adm-log-meta">' + meta.join(' · ') + '</div>' +
            (t.token_prefix ? '<code class="adm-code">' + sanitize(t.token_prefix) + '…</code>' : '') +
          '</div>' +
          '<button class="btn-unified sm danger" data-action="revoke-oauth" data-token-id="' + escAttr(t.token_id || t.id) + '" data-user-email="' + escAttr(t.user_email) + '" data-client-name="' + escAttr(name) + '">Disconnect</button>' +
        '</div>';
      }).join('');
    } catch (err) {
      if (statOauthSessions) statOauthSessions.textContent = '–';
      oauthListEl.innerHTML = '<div class="adm-empty adm-empty-alert">COULDN’T LOAD: ' + sanitize(err.message) + '</div>';
    }
  }

  window._revokeOAuthToken = async function(tokenId, userEmail, clientName) {
    var name = clientName || 'This app';
    if (!await customConfirm('Disconnect ' + name + (userEmail ? ' for ' + userEmail : '') + '?', '', 'Disconnect')) return;
    try {
      await mcpCall('oauth_tokens_revoke', { token_id: tokenId });
      showToast(name + ' disconnected', 'success');
      loadOAuthTokens();
    } catch (err) {
      showToast("Couldn't disconnect: " + err.message, 'error');
    }
  };

  async function loadApiKeys() {
    var listEl = document.getElementById('apiKeysList');
    var statActiveKeys = document.getElementById('statActiveKeys');
    var quotaBadge = document.getElementById('apiKeysQuotaBadge');
    if (!listEl) return;
    if (!listEl.dataset.actionsBound) {
      listEl.dataset.actionsBound = '1';
      listEl.addEventListener('click', function(e) {
        var copyBtn = e.target.closest('button[data-action="copy-prefix"]');
        if (copyBtn) { window._copyKeyPrefix(copyBtn.dataset.prefix || ''); return; }
        var revokeBtn = e.target.closest('button[data-action="revoke-key"]');
        if (revokeBtn) { window._revokeApiKey(revokeBtn.dataset.keyId || '', revokeBtn.dataset.keyName || ''); }
      });
    }
    listEl.innerHTML = '<div class="adm-empty">LOADING…</div>';
    loadOAuthTokens();
    try {
      var result = await mcpCall('apikeys_list', {});
      var keys = result.keys || [];
      if (statActiveKeys) statActiveKeys.textContent = keys.length + ' / 5';
      if (quotaBadge) quotaBadge.textContent = keys.length + ' / 5';
      var gen = document.getElementById('btnGenerateApiKey');
      if (gen) { gen.disabled = keys.length >= 5; gen.title = keys.length >= 5 ? '5 keys is the limit. Revoke one first.' : ''; }
      if (keys.length === 0) {
        listEl.innerHTML = '<div class="adm-empty">NO KEYS YET · MAKE ONE ABOVE</div>';
        return;
      }
      listEl.innerHTML = keys.map(function(k) {
        var isExpired = k.expires_at && new Date(k.expires_at) < new Date();
        var meta = ['made ' + shortDate(k.created_at), 'used ' + ago(k.last_used_at), k.expires_at ? (isExpired ? 'expired ' : 'expires ') + shortDate(k.expires_at) : 'no expiry'];
        if (k.request_count != null) meta.push(Number(k.request_count) + ' requests');
        return '<div class="adm-key-row' + (isExpired ? ' is-expired' : '') + '">' +
          '<div class="adm-key-main">' +
            '<div class="adm-key-title"><b>' + sanitize(k.name) + '</b><span class="adm-pill ' + (isExpired ? 'adm-pill-alert">EXPIRED' : 'adm-pill-solid">ACTIVE') + '</span></div>' +
            '<div class="adm-log-meta">' + meta.join(' · ') + '</div>' +
            '<button type="button" class="adm-code" title="Copy key prefix" data-action="copy-prefix" data-prefix="' + escAttr(k.key_prefix) + '">' + sanitize(k.key_prefix) + '…</button>' +
          '</div>' +
          '<button class="btn-unified sm danger" data-action="revoke-key" data-key-id="' + escAttr(k.id) + '" data-key-name="' + escAttr(k.name) + '">Revoke</button>' +
        '</div>';
      }).join('');
    } catch (err) {
      listEl.innerHTML = '<div class="adm-empty adm-empty-alert">COULDN’T LOAD: ' + sanitize(err.message) + '</div>';
    }
  }

  async function generateApiKey() {
    var nameInput = document.getElementById('newKeyName');
    var expirySelect = document.getElementById('newKeyExpiry');
    var btn = document.getElementById('btnGenerateApiKey');

    var name = nameInput ? nameInput.value.trim() : '';
    if (!name) {
      showToast('Name the key first', 'error');
      if (nameInput) nameInput.focus();
      return;
    }

    var expiresInDays = (expirySelect && expirySelect.value) ? parseInt(expirySelect.value, 10) : null;

    if (btn) { btn.disabled = true; btn.textContent = 'CREATING…'; }

    try {
      var result = await mcpCall('apikeys_create', { name: name, expires_in_days: expiresInDays });

      window._lastCreatedKey = result.raw_key;

      // 1. Automatically copy to clipboard immediately!
      await safeCopyToClipboard(result.raw_key);

      // 2. Put key into modal input
      var keyInput = document.getElementById('createdApiKeyInput');
      if (keyInput) keyInput.value = result.raw_key;

      // 3. Clear form inputs
      if (nameInput) nameInput.value = '';
      if (expirySelect) expirySelect.value = '';

      // 4. Open Dedicated High-Visibility Modal
      var modal = document.getElementById('apiKeyCreatedModal');
      if (window.ModalManager) {
        ModalManager.open(modal);
      } else if (modal) {
        modal.classList.add('active');
      }

      showToast('Key made and copied', 'success');
      loadApiKeys();
    } catch (err) {
      showToast("Couldn't make the key: " + err.message, 'error');
    } finally {
      if (btn) { btn.disabled = false; btn.textContent = 'Create key'; }
    }
  }

  async function copyCreatedKey() {
    var key = window._lastCreatedKey || (document.getElementById('createdApiKeyInput')?.value) || '';
    if (!key) return;
    var ok = await safeCopyToClipboard(key);
    var textEl = document.getElementById('btnCopyCreatedKeyText');
    var iconEl = document.getElementById('btnCopyCreatedKeyIcon');
    if (ok) {
      if (textEl) textEl.textContent = 'COPIED';
      if (iconEl) iconEl.innerHTML = '<svg viewBox="0 0 24 24" width="16" height="16" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M20 6 9 17l-5-5"></path></svg>';
      showToast('Key copied', 'success');
      setTimeout(function() {
        if (textEl) textEl.textContent = 'Copy key';
        if (iconEl) iconEl.innerHTML = '<svg viewBox="0 0 24 24" width="16" height="16" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><rect x="9" y="9" width="13" height="13" rx="2"></rect><path d="M5 15H4a2 2 0 0 1-2-2V4a2 2 0 0 1 2-2h9a2 2 0 0 1 2 2v1"></path></svg>';
      }, 2000);
    } else {
      showToast("Couldn't copy the key", 'error');
    }
  }

  // Copy key prefix helper with toast
  window._copyKeyPrefix = async function(prefix) {
    if (!prefix) return;
    var ok = await safeCopyToClipboard(prefix);
    if (ok) {
      showToast('Copied ' + prefix, 'success');
    } else {
      showToast("Couldn't copy", 'error');
    }
  };

  // Used by onclick= in rendered key cards. Must be global.
  window._revokeApiKey = async function(keyId, keyName) {
    var confirmed = await customConfirm('Revoke “' + keyName + '”? Apps using it stop working.', '', 'Revoke');
    if (!confirmed) return;
    try {
      await mcpCall('apikeys_revoke', { key_id: keyId });
      showToast('“' + keyName + '” revoked', 'success');
      loadApiKeys();
    } catch (err) {
      showToast("Couldn't revoke: " + err.message, 'error');
    }
  };
})();
