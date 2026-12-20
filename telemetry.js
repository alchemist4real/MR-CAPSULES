/**
 * Mr. Capsules Client Telemetry SDK
 * Captures learning analytics, CBT quiz scores, and user activity with zero UI performance impact.
 *
 * Delivery: events are queued and sent as one batched request through fetchLater()
 * (Modern Web Guidance: batch-analytics-events, full-session-analytics). A minimal polyfill
 * is installed where fetchLater() is missing. Time is counted as foreground time only
 * (calculate-total-foreground-time); initial visibility comes from the visibility-state
 * performance entries (detect-initial-visibility-state). No unload or beforeunload listeners,
 * so the page stays eligible for the back/forward cache.
 */
(function(window) {
  'use strict';

  function _randomSessionToken() {
    var c = window.crypto || window.msCrypto;
    if (c && typeof c.randomUUID === 'function') {
      return c.randomUUID().replace(/-/g, '').slice(0, 12);
    }
    if (c && typeof c.getRandomValues === 'function') {
      var bytes = new Uint8Array(6);
      c.getRandomValues(bytes);
      var hex = '';
      for (var i = 0; i < bytes.length; i++) {
        hex += ('0' + bytes[i].toString(16)).slice(-2);
      }
      return hex;
    }
    return String(Date.now());
  }

  var _queue = [];
  var _pending = null; // { controller, result, count } for the scheduled beacon
  var _sessionId = 'sess_' + _randomSessionToken() + '_' + Date.now();
  var _endpoint = '/api/telemetry';
  var _inited = false;
  var BATCH_MS = 4000; // debounce window for batching
  var MAX_BATCH = 100; // server accepts at most 100 events per request
  var MAX_QUEUE = 200; // hard cap on events held in memory

  // Foreground-time fallback for browsers without visibility-state performance entries
  var _visibleSince = (typeof document !== 'undefined' && document.visibilityState === 'visible') ? 0 : null;
  var _fgFallbackMs = 0;
  var _firstHiddenMs = (typeof document !== 'undefined' && document.visibilityState === 'hidden') ? 0 : null;
  var _initiallyHiddenFallback = (typeof document !== 'undefined' && document.visibilityState === 'hidden');

  // fetchLater() polyfill (Modern Web Guidance). Native where available (Chrome/Edge 135+).
  if (typeof window.fetchLater !== 'function') {
    window.fetchLater = function fetchLater(url, init) {
      init = init || {};
      var timeoutHandle;
      var activated = false;

      function sendNow() {
        if (!(init.signal && init.signal.aborted)) {
          var canKeepalive = typeof Request !== 'undefined' && ('keepalive' in Request.prototype);
          if (canKeepalive || init.method !== 'POST' || init.headers) {
            fetch(url, Object.assign({}, init, { keepalive: true })).catch(function() {});
            activated = true;
          } else {
            activated = navigator.sendBeacon(url, init.body);
          }
        }
        destroy();
      }

      function destroy() {
        document.removeEventListener('visibilitychange', sendNow);
        clearTimeout(timeoutHandle);
      }

      if (document.visibilityState === 'hidden') {
        Promise.resolve().then(sendNow);
      } else {
        document.addEventListener('visibilitychange', sendNow);
        if (typeof init.activateAfter === 'number' && init.activateAfter >= 0) {
          timeoutHandle = setTimeout(sendNow, init.activateAfter);
        }
      }

      if (init.signal) {
        init.signal.addEventListener('abort', destroy);
      }

      return {
        get activated() {
          return activated;
        }
      };
    };
  }

  function getDeviceId() {
    try {
      var match = document.cookie.match(/(?:^|;\s*)mr_device_id=([^;]*)/);
      if (match && match[1]) return decodeURIComponent(match[1]);
      var localId = localStorage.getItem('mr_device_id') || localStorage.getItem('capsule_device_id');
      if (localId) return localId;
    } catch (e) {}
    return 'dev_anon';
  }

  function getAuthToken() {
    try {
      if (window.supabaseClient && typeof window.supabaseClient.auth?.getSession === 'function') {
        // Will be picked up asynchronously or from cached session in storage
        for (var i = 0; i < localStorage.length; i++) {
          var k = localStorage.key(i);
          if (k && k.startsWith('sb-') && k.endsWith('-auth-token')) {
            var raw = localStorage.getItem(k);
            if (raw) {
              var parsed = JSON.parse(raw);
              if (parsed && parsed.access_token) return parsed.access_token;
            }
          }
        }
      }
    } catch (e) {}
    return null;
  }

  function getUserInfo() {
    var info = { user_id: null, user_email: null, is_guest: false };
    try {
      var guestActive = localStorage.getItem('capsule_guest_active') === 'true' ||
                        sessionStorage.getItem('capsule_guest_active') === 'true';
      if (guestActive) {
        info.is_guest = true;
        info.user_email = localStorage.getItem('capsule_guest_email') || 'guest@mrcapsules.com';
      }
      for (var i = 0; i < localStorage.length; i++) {
        var k = localStorage.key(i);
        if (k && k.startsWith('sb-') && k.endsWith('-auth-token')) {
          var raw = localStorage.getItem(k);
          if (raw) {
            var parsed = JSON.parse(raw);
            if (parsed && parsed.user) {
              info.user_id = parsed.user.id || null;
              info.user_email = parsed.user.email || info.user_email;
              info.is_guest = parsed.user.user_metadata?.is_guest === true || info.is_guest;
            }
          }
        }
      }
    } catch (e) {}
    return info;
  }

  function getVisibilityEntries() {
    try {
      if (typeof performance !== 'undefined' && typeof performance.getEntriesByType === 'function') {
        return performance.getEntriesByType('visibility-state') || [];
      }
    } catch (e) {}
    return [];
  }

  // Foreground time only: sum of the 'visible' spans on the visibility-state timeline.
  function getForegroundMs() {
    var entries = getVisibilityEntries();
    var total = 0;
    var i;
    if (entries.length === 0) {
      total = _fgFallbackMs;
      if (_visibleSince !== null) total += performance.now() - _visibleSince;
      return Math.round(total);
    }
    for (i = 0; i < entries.length; i++) {
      if (entries[i].name === 'visible') {
        var end = (i + 1 < entries.length) ? entries[i + 1].startTime : performance.now();
        total += end - entries[i].startTime;
      }
    }
    return Math.round(total);
  }

  // Initial visibility state, read from the performance timeline (not document.visibilityState).
  function getVisibilityInfo() {
    var entries = getVisibilityEntries();
    if (entries.length > 0) {
      var firstHidden = null;
      for (var i = 0; i < entries.length; i++) {
        if (entries[i].name === 'hidden') {
          firstHidden = entries[i].startTime;
          break;
        }
      }
      return {
        initially_backgrounded: entries[0].name === 'hidden',
        time_backgrounded_ms: firstHidden === null ? null : Math.round(firstHidden)
      };
    }
    return {
      initially_backgrounded: _initiallyHiddenFallback,
      time_backgrounded_ms: _firstHiddenMs
    };
  }

  function onVisibilityChange() {
    var now = performance.now();
    if (document.visibilityState === 'hidden') {
      if (_visibleSince !== null) {
        _fgFallbackMs += now - _visibleSince;
        _visibleSince = null;
      }
      if (_firstHiddenMs === null) _firstHiddenMs = Math.round(now);
      var fg = getForegroundMs();
      if (fg > 0) {
        var vi = getVisibilityInfo();
        CapsuleTracker.track('session:foreground', {
          foreground_ms: fg,
          wall_ms: Math.round(now),
          initially_backgrounded: vi.initially_backgrounded,
          time_backgrounded_ms: vi.time_backgrounded_ms
        });
      }
      CapsuleTracker.flush();
    } else if (_visibleSince === null) {
      _visibleSince = now;
    }
  }

  // Schedules one batched beacon with the current queue. Replaces any beacon that has not
  // activated yet, so the newest queue is sent once. Events are removed only after the
  // browser reports that the beacon with them has activated.
  function scheduleBeacon(delayMs) {
    if (_pending) {
      if (_pending.result && _pending.result.activated) {
        _queue.splice(0, _pending.count);
      } else if (_pending.controller) {
        _pending.controller.abort();
      }
      _pending = null;
    }
    if (_queue.length === 0) return;

    var batch = _queue.slice(0, MAX_BATCH);
    var headers = { 'Content-Type': 'application/json' };
    var token = getAuthToken();
    if (token) headers['Authorization'] = 'Bearer ' + token;

    var controller = new AbortController();
    try {
      var result = window.fetchLater(_endpoint, {
        method: 'POST',
        headers: headers,
        body: JSON.stringify({ events: batch }),
        signal: controller.signal,
        activateAfter: delayMs
      });
      _pending = { controller: controller, result: result, count: batch.length };
    } catch (e) {
      // Quota exceeded or API unavailable: events stay queued for the next attempt.
    }
  }

  var CapsuleTracker = {
    init: function(opts) {
      if (opts && opts.endpoint) _endpoint = opts.endpoint;
      if (_inited) return;
      _inited = true;

      // Hidden page = end of foreground session: flush now and record foreground time.
      if (typeof document !== 'undefined') {
        document.addEventListener('visibilitychange', onVisibilityChange);
      }
      if (typeof window !== 'undefined') {
        window.addEventListener('pagehide', function() {
          CapsuleTracker.flush();
        });
      }
    },

    track: function(eventType, payload, severity) {
      if (!eventType) return;
      var uInfo = getUserInfo();
      var ev = {
        event_type: String(eventType).trim(),
        severity: severity || 'info',
        payload: payload || {},
        session_id: _sessionId,
        device_id: getDeviceId(),
        user_id: uInfo.user_id,
        user_email: uInfo.user_email,
        is_guest: uInfo.is_guest,
        timestamp: Date.now()
      };

      _queue.push(ev);
      if (_queue.length > MAX_QUEUE) _queue.splice(0, _queue.length - MAX_QUEUE);

      // Critical events and full batches go out now; everything else is debounced.
      if (severity === 'security' || severity === 'error' || _queue.length >= MAX_BATCH) {
        scheduleBeacon(0);
      } else {
        scheduleBeacon(BATCH_MS);
      }
    },

    flush: function() {
      scheduleBeacon(0);
    },

    // High-yield convenience methods for medical learning analytics
    trackCbtStart: function(moduleId, totalQuestions) {
      CapsuleTracker.track('cbt:exam_started', {
        module_id: moduleId,
        total_questions: totalQuestions || 0
      });
    },

    trackCbtSubmit: function(moduleId, score, totalQuestions, durationSec, incorrectList) {
      var pct = (totalQuestions > 0) ? Math.round((score / totalQuestions) * 1000) / 10 : 0;
      CapsuleTracker.track('cbt:exam_submitted', {
        module_id: moduleId,
        score: score,
        total_questions: totalQuestions,
        score_pct: pct,
        duration_seconds: durationSec || 0,
        incorrect_questions: incorrectList || []
      });
    },

    trackModuleView: function(modulePath, title) {
      CapsuleTracker.track('module:view', {
        path: modulePath,
        title: title || ''
      });
    },

    trackModuleDwell: function(modulePath, activeMinutes) {
      CapsuleTracker.track('module:dwell', {
        path: modulePath,
        active_minutes: activeMinutes || 1,
        foreground_ms: getForegroundMs()
      });
    },

    trackSearch: function(query, resultsCount) {
      if (!query || query.trim().length < 2) return;
      CapsuleTracker.track('search:query', {
        query: query.trim(),
        results_count: resultsCount || 0
      });
    }
  };

  CapsuleTracker.init();
  window.CapsuleTracker = CapsuleTracker;
  window.Telemetry = CapsuleTracker;
})(typeof window !== 'undefined' ? window : this);
