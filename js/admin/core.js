// Shared state, CodeMirror loader, clipboard/base64/sanitize helpers, secure file fetch
let supabaseClient = null;
Object.defineProperty(window, 'supabaseClient', { get() { return supabaseClient; }, set(v) { supabaseClient = v; } });

// CodeMirror is only used by the file editor, so its assets load on first use (once, cached).
const CODEMIRROR_BASE = 'https://cdnjs.cloudflare.com/ajax/libs/codemirror/5.65.13/';
const CODEMIRROR_CSS = ['codemirror.min.css', 'theme/darcula.min.css', 'addon/dialog/dialog.min.css'];
const CODEMIRROR_JS = [
  'codemirror.min.js', 'mode/xml/xml.min.js', 'mode/javascript/javascript.min.js', 'mode/css/css.min.js',
  'mode/htmlmixed/htmlmixed.min.js', 'addon/search/searchcursor.min.js', 'addon/search/search.min.js',
  'addon/dialog/dialog.min.js', 'addon/search/jump-to-line.min.js', 'addon/edit/closebrackets.min.js',
  'addon/edit/closetag.min.js'
];
let codeMirrorReady = null;

function loadAssetElement(el) {
  return new Promise((resolve, reject) => {
    el.onload = () => resolve();
    el.onerror = () => reject(new Error('Failed to load ' + (el.src || el.href)));
    document.head.appendChild(el);
  });
}

function ensureCodeMirror() {
  if (!codeMirrorReady) {
    codeMirrorReady = (async () => {
      await Promise.all(CODEMIRROR_CSS.map(f => {
        const link = document.createElement('link');
        link.rel = 'stylesheet';
        link.href = CODEMIRROR_BASE + f;
        return loadAssetElement(link);
      }));
      // Scripts load one after another so core runs before modes and addons.
      for (const f of CODEMIRROR_JS) {
        const script = document.createElement('script');
        script.src = CODEMIRROR_BASE + f;
        script.async = false;
        await loadAssetElement(script);
      }
    })().catch(err => { codeMirrorReady = null; throw err; });
  }
  return codeMirrorReady;
}

// Gives the browser a turn to handle input between chunks of a long render.
function yieldToMain() {
  if (window.scheduler && typeof window.scheduler.yield === 'function') return window.scheduler.yield();
  return new Promise(resolve => setTimeout(resolve, 0));
}

    // GitHub raw content base URL (points to dedicated content repo MR-CAPSULES-CONTENT)
    const GITHUB_RAW_BASE = window.CONTENT_RAW_BASE || 'https://raw.githubusercontent.com/alchemist4real/MR-CAPSULES-CONTENT/main';

    // UTF-8 safe base64 encoding
    function utf8ToBase64(str) {
      const bytes = new TextEncoder().encode(str);
      let binary = '';
      for (let i = 0; i < bytes.length; i++) binary += String.fromCharCode(bytes[i]);
      return btoa(binary);
    }

    // WebKit/Safari compatible clipboard writer with execCommand fallback
    async function safeCopyToClipboard(text) {
      if (!text) return false;
      try {
        if (navigator.clipboard && navigator.clipboard.writeText) {
          await navigator.clipboard.writeText(text);
          return true;
        }
      } catch (err) {
        console.warn("navigator.clipboard.writeText failed, trying execCommand fallback:", err);
      }
      try {
        const ta = document.createElement('textarea');
        ta.value = text;
        ta.style.position = 'fixed';
        ta.style.left = '-9999px';
        ta.style.top = '0';
        ta.style.opacity = '0';
        ta.setAttribute('readonly', '');
        document.body.appendChild(ta);
        ta.focus();
        ta.select();
        ta.setSelectionRange(0, text.length);
        const success = document.execCommand('copy');
        document.body.removeChild(ta);
        return success;
      } catch (e) {
        console.error("execCommand fallback failed:", e);
        return false;
      }
    }
    window.safeCopyToClipboard = safeCopyToClipboard;

    let sessionToken = null;
    let currentPath = '';
    let currentTree = [];
    let fileCache = {};
    // Wave 1b sync state: last tree head seen, in-flight writes, and a sequence so only the newest tree load renders.
    let lastTreeHead = null;
    let adminWriteInProgress = 0;
    let treeLoadSeq = 0;
    const ADMIN_WRITE_ACTIONS = ['upload', 'upload_init', 'upload_chunk', 'upload_commit', 'create_file', 'create_folder', 'delete', 'delete_files', 'rename_file', 'rename_folder'];
    const ADMIN_CHUNK_BYTES = 2 * 1024 * 1024;

    // Expose to window for cross-script access (admin-workflow.js)
    Object.defineProperty(window, 'currentPath', { get() { return currentPath; }, set(v) { currentPath = v; } });
    Object.defineProperty(window, 'currentTree', { get() { return currentTree; }, set(v) { currentTree = v; } });
    Object.defineProperty(window, 'sessionToken', { get() { return sessionToken; }, set(v) { sessionToken = v; } });

    async function fetchFileSecureBlob(path, mimeType = 'application/octet-stream', repo) {
        const res = await adminAction('download', { path, repo });
        if (!res.success || !res.contentBase64) throw new Error("Failed to download: " + (res.error || 'Unknown error'));
        const fetchRes = await fetch(`data:${mimeType};base64,${res.contentBase64}`);
        return await fetchRes.blob();
    }

    // Decode a successful 'download' response to text (plain content or base64).
    function decodeDownloadText(res) {
        if (typeof res.content === 'string') return res.content;
        if (res.contentBase64) {
          const cleanB64 = res.contentBase64.replace(/\s+/g, '');
          const binStr = atob(cleanB64);
          const bytes = new Uint8Array(binStr.length);
          for (let i = 0; i < binStr.length; i++) bytes[i] = binStr.charCodeAt(i);
          return new TextDecoder('utf-8').decode(bytes);
        }
        throw new Error("Empty content received");
    }

    async function fetchFileSecureText(path, repo) {
        const res = await adminAction('download', { path, repo });
        if (!res.success) throw new Error("Failed to download: " + (res.error || 'Unknown error'));
        return decodeDownloadText(res);
    }

    let isGridMode = true;
    let selectedFiles = new Set();

    // Content previews run in sandboxed (opaque-origin) iframes; give them an
    // in-memory storage shim so modules that use localStorage still render.
    function sandboxPreviewHtml(html) {
      const shim = '<script>(function(){try{window.localStorage.getItem("__probe");return;}catch(e){}' +
        'function mk(){var s=Object.create(null),a={getItem:function(k){k=String(k);return k in s?s[k]:null;},setItem:function(k,v){s[String(k)]=String(v);},' +
        'removeItem:function(k){delete s[String(k)];},clear:function(){for(var k in s)delete s[k];},key:function(i){return Object.keys(s)[i]||null;}};' +
        'Object.defineProperty(a,"length",{get:function(){return Object.keys(s).length;}});return a;}' +
        'try{Object.defineProperty(window,"localStorage",{value:mk(),configurable:true});}catch(e){}' +
        'try{Object.defineProperty(window,"sessionStorage",{value:mk(),configurable:true});}catch(e){}})();<\/script>';
      html = String(html || '');
      if (/<head[^>]*>/i.test(html)) return html.replace(/(<head[^>]*>)/i, '$1' + shim);
      if (/<html[^>]*>/i.test(html)) return html.replace(/(<html[^>]*>)/i, '$1<head>' + shim + '</head>');
      return shim + html;
    }

    function sanitize(str) {
      if (!str) return '';
      const div = document.createElement('div');
      div.textContent = str;
      return div.innerHTML;
    }
