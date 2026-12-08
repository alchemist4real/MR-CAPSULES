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
        btnModalCopyAntigravityConfig.innerText = ok ? '✓ Config Tersalin!' : 'Gagal Salin';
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
        btnModalCopyClaudeConfig.innerText = ok ? '✓ Config Claude Tersalin!' : 'Gagal Salin';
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
        btnModalCopyBearerHeader.innerText = ok ? '✓ Header Tersalin!' : 'Gagal Salin';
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
        btnCopyAntigravityConfig.innerText = ok ? '✓ Config Copied!' : 'Copy Failed';
        setTimeout(function() { btnCopyAntigravityConfig.innerText = orig; }, 1500);
      };
    }

    var btnCopyAntigravityEndpoint = document.getElementById('btnCopyAntigravityEndpoint');
    if (btnCopyAntigravityEndpoint) {
      btnCopyAntigravityEndpoint.onclick = async function() {
        var ep = window.location.origin + '/api/mcp';
        var ok = await safeCopyToClipboard(ep);
        var orig = btnCopyAntigravityEndpoint.innerText;
        btnCopyAntigravityEndpoint.innerText = ok ? '✓ Copied Endpoint!' : 'Copy Failed';
        setTimeout(function() { btnCopyAntigravityEndpoint.innerText = orig; }, 1500);
      };
    }

    var btnCopyClaudeEndpoint = document.getElementById('btnCopyClaudeEndpoint');
    if (btnCopyClaudeEndpoint) {
      btnCopyClaudeEndpoint.onclick = async function() {
        var ep = window.location.origin + '/api/mcp';
        var ok = await safeCopyToClipboard(ep);
        var orig = btnCopyClaudeEndpoint.innerText;
        btnCopyClaudeEndpoint.innerText = ok ? '✓ URL Endpoint Tersalin!' : 'Gagal Salin';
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
        btnCopyOpenApiUrl.innerText = ok ? 'Copied!' : 'Copy Failed';
        setTimeout(function() { btnCopyOpenApiUrl.innerText = orig; }, 1500);
      };
    }

    var btnCopyOpenApiJson = document.getElementById('btnCopyOpenApiJson');
    if (btnCopyOpenApiJson) {
      btnCopyOpenApiJson.onclick = async function() {
        var preset = (document.getElementById('chatGptPresetSelect')?.value) || 'essential';
        var url = '/api/openapi.json?category=' + encodeURIComponent(preset);
        btnCopyOpenApiJson.innerText = 'Fetching...';
        try {
          var res = await fetch(url);
          var json = await res.json();
          var ok = await safeCopyToClipboard(JSON.stringify(json, null, 2));
          btnCopyOpenApiJson.innerText = ok ? 'JSON Copied!' : 'Copy Failed';
          setTimeout(function() { btnCopyOpenApiJson.innerText = 'Copy JSON'; }, 1500);
        } catch(e) {
          btnCopyOpenApiJson.innerText = 'Error!';
          setTimeout(function() { btnCopyOpenApiJson.innerText = 'Copy JSON'; }, 1500);
        }
      };
    }

    var btnCopyGptPrompt = document.getElementById('btnCopyGptPrompt');
    if (btnCopyGptPrompt) {
      btnCopyGptPrompt.onclick = async function() {
        var prompt = 'Anda adalah Medical AI Assistant MR-CAPSULES & DoctorTablet. Anda terhubung ke database modul kedokteran dan catatan klinis via Actions.\n\nAturan Wajib Pembuatan Catatan Medis (doctortablet_save_note):\n1. Analisis & petakan struktur hirarki topik terlebih dahulu.\n2. Tulis materi dengan high-density reasoning, studi kasus, & jebakan ujian (BUKAN transkrip slide PPT mentah).\n3. WAJIB sertakan Callouts GitHub ([!NOTE], [!TIP], [!WARNING]), Tabel komparasi, Diagram Mermaid, dan Rumus Matematika/Skor Medis dalam format LaTeX ($...$ / $$...$$).\n4. Parameter author WAJIB nama lengkap pengguna tanpa gelar akademis (misal: "Ahmad Muqorrobin", jangan sertakan "dr." atau "S.Ked").';
        var ok = await safeCopyToClipboard(prompt);
        var orig = btnCopyGptPrompt.innerText;
        btnCopyGptPrompt.innerText = ok ? '✓ Prompt Copied to Clipboard!' : 'Copy Failed';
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
    if (!tok) throw new Error('Not authenticated');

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

  async function loadOAuthTokens() {
    var oauthListEl = document.getElementById('oauthTokensList');
    var statOauthSessions = document.getElementById('statOauthSessions');
    if (!oauthListEl) return;

    oauthListEl.innerHTML = '<div style="color:var(--text-muted); font-size:14px; padding:24px; text-align:center;">Memuat sesi OAuth...</div>';

    try {
      var result = await mcpCall('oauth_tokens_list', {});
      var tokens = result.tokens || [];

      if (statOauthSessions) {
        statOauthSessions.textContent = tokens.length;
      }

      if (tokens.length === 0) {
        oauthListEl.innerHTML = '<div style="color:var(--text-muted); font-size:13.5px; padding:20px; text-align:center; border:1px dashed var(--border-light); border-radius:10px;">Belum ada sesi OAuth aktif. Hubungkan melalui Antigravity, Claude, atau ChatGPT untuk membuat sesi OAuth.</div>';
        return;
      }

      oauthListEl.innerHTML = tokens.map(function(t) {
        var created = new Date(t.created_at).toLocaleString();
        var expires = t.expires_at ? new Date(t.expires_at).toLocaleString() : 'Tanpa batas waktu';
        var cid = (t.client_id || '').toLowerCase();
        var isAntigravity = cid.includes('antigravity') || cid.includes('gemini');
        var isChatGPT = cid.includes('chatgpt') || cid.includes('openai');
        var clientName = isAntigravity ? 'Google Antigravity Connector' : (isChatGPT ? 'ChatGPT Connector' : 'Claude AI Connector');
        var badgeStyle = isAntigravity ? 'background:var(--c4); color:var(--c1);' : 'background:var(--accent-soft); color:var(--accent);';

        return '<div class="api-key-item-card">' +
          '<div style="flex:1; min-width:240px;">' +
            '<div style="font-weight:700; font-size:14.5px; color:var(--text-main); margin-bottom:6px; display:flex; align-items:center; gap:8px;">' +
              '<span style="color:var(--c4); font-weight:700;">' + clientName + '</span>' +
              '<span style="font-size:11px; ' + badgeStyle + ' padding:3px 8px; border-radius:99px; font-weight:800;">ACTIVE</span>' +
            '</div>' +
            '<div style="font-size:13px; color:var(--text-main); margin-bottom:6px; word-break:break-all;">Akun: <strong>' + sanitize(t.user_email) + '</strong></div>' +
            '<div style="display:flex; align-items:center; gap:8px; flex-wrap:wrap;">' +
              '<code style="font-size:12px; background:var(--bg-inset); padding:3px 8px; border-radius:4px; color:var(--c4); font-weight:700;">' + sanitize(t.token_prefix) + '</code>' +
              '<button class="btn-unified sm" onclick="window._copyKeyPrefix(\'' + sanitize(t.token_prefix).replace(/'/g, "\\'") + '\')" style="padding:2px 8px; font-size:11px;">📋 Salin</button>' +
              '<span style="font-size:12.5px; color:var(--text-muted);">Diotorisasi: ' + created + '</span>' +
              '<span style="font-size:12.5px; color:var(--text-muted);">&middot; Kadaluarsa: ' + expires + '</span>' +
            '</div>' +
          '</div>' +
          '<button class="btn-unified sm danger" style="flex-shrink:0;" onclick="window._revokeOAuthToken(\'' + sanitize(t.token_id).replace(/'/g, "\\'") + '\', \'' + sanitize(t.user_email).replace(/'/g, "\\'") + '\', \'' + clientName.replace(/'/g, "\\'") + '\')">Putuskan Koneksi</button>' +
        '</div>';
      }).join('');

    } catch (err) {
      if (statOauthSessions) statOauthSessions.textContent = '-';
      oauthListEl.innerHTML = '<div style="color:var(--danger); padding:16px;">Gagal memuat sesi OAuth: ' + sanitize(err.message) + '</div>';
    }
  }

  window._revokeOAuthToken = async function(tokenId, userEmail, clientName) {
    var name = clientName || 'AI Connector';
    var confirmed = await customConfirm('Putuskan koneksi ' + name + ' untuk akun "' + userEmail + '"? Sesi ini akan kehilangan akses tools MCP.');
    if (!confirmed) return;
    try {
      await mcpCall('oauth_tokens_revoke', { token_id: tokenId });
      showToast(name + ' berhasil diputuskan', 'success');
      loadOAuthTokens();
    } catch (err) {
      showToast('Gagal: ' + err.message, 'error');
    }
  };

  async function loadApiKeys() {
    var listEl = document.getElementById('apiKeysList');
    var statActiveKeys = document.getElementById('statActiveKeys');
    var quotaBadge = document.getElementById('apiKeysQuotaBadge');
    if (!listEl) return;

    loadOAuthTokens();

    listEl.innerHTML = '<div style="color:var(--text-muted); font-size:14px; padding:24px; text-align:center;">Memuat daftar kunci API...</div>';

    try {
      var result = await mcpCall('apikeys_list', {});
      var keys = result.keys || [];

      if (statActiveKeys) {
        statActiveKeys.textContent = keys.length + ' / 5';
      }
      if (quotaBadge) {
        quotaBadge.textContent = keys.length + ' / 5 Aktif';
      }

      if (keys.length === 0) {
        listEl.innerHTML = '<div style="text-align:center; padding:32px 16px; color:var(--text-muted); border:1px dashed var(--border-light); border-radius:10px;">' +
          '<div style="font-size:32px; margin-bottom:8px;">🔑</div>' +
          '<div style="font-weight:700; font-size:14.5px; color:var(--text-main); margin-bottom:4px;">Belum Ada Kunci API Developer</div>' +
          '<div style="font-size:13px; margin-bottom:14px; color:var(--text-muted);">Buat kunci baru di atas untuk menghubungkan AI Assistant (Antigravity, Claude, ChatGPT) atau skrip Anda.</div>' +
          '<button class="btn-unified primary sm" onclick="document.getElementById(\'newKeyName\')?.focus()">+ Buat Kunci Sekarang</button>' +
        '</div>';
        return;
      }

      listEl.innerHTML = keys.map(function(k) {
        var created = new Date(k.created_at).toLocaleDateString('id-ID', { year: 'numeric', month: 'short', day: 'numeric' });
        var lastUsed = k.last_used_at ? new Date(k.last_used_at).toLocaleDateString('id-ID', { year: 'numeric', month: 'short', day: 'numeric' }) : 'Belum pernah';
        var isExpired = k.expires_at && new Date(k.expires_at) < new Date();
        var expiresInfo = k.expires_at ? (isExpired ? ('Kadaluarsa sejak ' + new Date(k.expires_at).toLocaleDateString('id-ID')) : ('Berlaku s/d ' + new Date(k.expires_at).toLocaleDateString('id-ID'))) : 'Tanpa batas waktu';
        var statusBadge = isExpired ? '<span class="api-key-badge-expired">● KADALUARSA</span>' : '<span class="api-key-badge-active">● AKTIF</span>';

        return '<div class="api-key-item-card">' +
          '<div style="flex:1; min-width:240px;">' +
            '<div style="display:flex; align-items:center; gap:8px; margin-bottom:6px; flex-wrap:wrap;">' +
              '<strong style="font-size:15px; color:var(--text-main); word-break:break-word;">' + sanitize(k.name) + '</strong>' +
              statusBadge +
            '</div>' +
            '<div style="display:flex; align-items:center; gap:8px; flex-wrap:wrap; margin-bottom:6px;">' +
              '<code style="font-size:12.5px; background:var(--bg-inset); padding:3px 8px; border-radius:6px; color:var(--c4); font-weight:700;">' + sanitize(k.key_prefix) + '...</code>' +
              '<button class="btn-unified sm" onclick="window._copyKeyPrefix(\'' + sanitize(k.key_prefix).replace(/'/g, "\\'") + '\')" title="Salin Prefix Identifier" style="padding:2px 8px; font-size:11px;">📋 Salin Prefix</button>' +
            '</div>' +
            '<div style="display:flex; align-items:center; gap:12px; flex-wrap:wrap; font-size:12.5px; color:var(--text-muted);">' +
              '<span>📅 Dibuat: ' + created + '</span>' +
              '<span>&middot; ⚡ Dipakai: ' + lastUsed + '</span>' +
              '<span>&middot; 📊 ' + (k.request_count || 0) + ' req</span>' +
              '<span>&middot; ⏳ ' + expiresInfo + '</span>' +
            '</div>' +
          '</div>' +
          '<button class="btn-unified sm danger" style="flex-shrink:0;" onclick="window._revokeApiKey(\'' + k.id + '\', \'' + sanitize(k.name).replace(/'/g, "\\'") + '\')">🗑️ Cabut Kunci</button>' +
        '</div>';
      }).join('');

    } catch (err) {
      if (statActiveKeys) statActiveKeys.textContent = '-';
      if (quotaBadge) quotaBadge.textContent = 'Error';
      listEl.innerHTML = '<div style="color:var(--danger); padding:16px;">Gagal memuat kunci API: ' + sanitize(err.message) + '</div>';
    }
  }

  async function generateApiKey() {
    var nameInput = document.getElementById('newKeyName');
    var expirySelect = document.getElementById('newKeyExpiry');
    var btn = document.getElementById('btnGenerateApiKey');

    var name = nameInput ? nameInput.value.trim() : '';
    if (!name) {
      showToast('Masukkan nama atau deskripsi kunci API', 'error');
      if (nameInput) nameInput.focus();
      return;
    }

    var expiresInDays = (expirySelect && expirySelect.value) ? parseInt(expirySelect.value, 10) : null;

    if (btn) { btn.disabled = true; btn.textContent = 'Membuat Kunci...'; }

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

      showToast('✓ Kunci API berhasil dibuat & disalin ke clipboard!', 'success');
      loadApiKeys();
    } catch (err) {
      showToast('Gagal membuat API key: ' + err.message, 'error');
    } finally {
      if (btn) { btn.disabled = false; btn.textContent = '+ Buat Kunci API'; }
    }
  }

  async function copyCreatedKey() {
    var key = window._lastCreatedKey || (document.getElementById('createdApiKeyInput')?.value) || '';
    if (!key) return;
    var ok = await safeCopyToClipboard(key);
    var textEl = document.getElementById('btnCopyCreatedKeyText');
    var iconEl = document.getElementById('btnCopyCreatedKeyIcon');
    if (ok) {
      if (textEl) textEl.textContent = '✓ Kunci Tersalin!';
      if (iconEl) iconEl.textContent = '✅';
      showToast('Kunci API tersalin ke clipboard!', 'success');
      setTimeout(function() {
        if (textEl) textEl.textContent = 'Salin Kunci';
        if (iconEl) iconEl.textContent = '📋';
      }, 2000);
    } else {
      showToast('Gagal menyalin kunci', 'error');
    }
  }

  // Copy key prefix helper with toast
  window._copyKeyPrefix = async function(prefix) {
    if (!prefix) return;
    var ok = await safeCopyToClipboard(prefix);
    if (ok) {
      showToast('Prefix "' + prefix + '" tersalin ke clipboard!', 'success');
    } else {
      showToast('Gagal menyalin prefix', 'error');
    }
  };

  // Used by onclick= in rendered key cards. Must be global.
  window._revokeApiKey = async function(keyId, keyName) {
    var confirmed = await customConfirm('Cabut kunci API "' + keyName + '"? Layanan atau AI yang menggunakan kunci ini akan kehilangan akses seketika.');
    if (!confirmed) return;
    try {
      await mcpCall('apikeys_revoke', { key_id: keyId });
      showToast('Kunci API "' + keyName + '" berhasil dicabut', 'success');
      loadApiKeys();
    } catch (err) {
      showToast('Gagal mencabut kunci: ' + err.message, 'error');
    }
  };
})();
