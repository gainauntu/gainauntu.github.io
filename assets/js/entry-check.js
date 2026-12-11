/* Entry check during the welcome greeting (owner request, Dec 2026; reliability revision).
   An invisible Cloudflare Turnstile widget (its own site key, action "entry"; not the inquiry widget) produces a one-time
   token; the entry-check Worker validates it with Cloudflare Siteverify (hostname, action, age, single use).

   Lifecycle (independent of the greeting):
     The page's head script starts it as early as possible: it warms up both connections and loads Cloudflare's script
     and this file in parallel (only for the full greeting, only when configured, only without a pass in this tab).
     Up to 30 s to obtain a token (Cloudflare's script loaded at most twice; the challenge tried at most three times),
     then up to 10 s for the Worker's answer. When the greeting ends, an unfinished check continues silently; only an
     explicit Skip (or leaving the page) cancels it. Everything is removed when it finishes, succeeds or not.
   Indicator (only while the greeting is on screen; same design as before):
     "Checking browser integrity" -> "Verifying browser" -> checkmark + "Security check passed" only after ok: true
     "Check unavailable" only for a definitive failure seen during the greeting; if the greeting ends first, the
     indicator simply leaves with the curtain.
   Diagnostics: window.AG_ENTRY.trace, in memory only (event name, ms since navigation start, short reason code).
   No token, address or identifier is recorded, sent or stored; the only storage is a tab-only flag after a pass. */
(function () {
  'use strict';
  if (window.AG_ENTRY) return;                       // one run per page: no duplicate challenges
  var C = window.AG_ENTRY_CFG;                         // { o: Worker origin, a: Worker URL, k: site key, x: action }
  var TOKEN_MS = 30000, VERIFY_MS = 10000, FADE_MS = 1400;
  var SCRIPT_TRIES = 2, CHALLENGE_TRIES = 3, BACKOFF_MS = 1500;
  var NS = 'http://www.w3.org/2000/svg';
  var TEXT = { checking: 'entry.checking', verifying: 'entry.verifying', ok: 'entry.ok', na: 'entry.na' };

  var s = { phase: 'init', result: '', ui: null, q: [], busy: false, widget: null, mount: null, ctl: null, timers: [],
            scriptTries: 1, challengeTries: 0, sent: false, done: false, t0: Date.now() };
  var trace = [];
  function log(ev, detail) { trace.push(detail ? { t: Math.round(performance.now()), ev: ev, d: String(detail).slice(0, 40) } : { t: Math.round(performance.now()), ev: ev }); }
  var API = window.AG_ENTRY = {
    trace: trace, result: '',
    attach: attach, detach: detach,
    _ts: function () { log('script-loaded'); render(); },
    _tsErr: function () { scriptFailed(); }
  };
  if (!C || !C.a || !C.k) { API.result = 'off'; return; }
  log('init', window.__agEntryT0 ? 'head@' + Math.round(window.__agEntryT0) : '');

  // ---------------------------------------------------------------- indicator (unchanged design)
  function t(k) { return window.AG && window.AG.t ? window.AG.t(k) : ''; }
  function el(tag, attrs, ns) {
    var e = ns ? document.createElementNS(NS, tag) : document.createElement(tag);
    for (var k in attrs) e.setAttribute(k, attrs[k]);
    return e;
  }
  function build(intro) {
    var box = el('div', { class: 'entry-check', 'data-entry-check': '', 'data-state': 'checking' });   // aria-hidden like the whole greeting
    var msg = el('span', { class: 'entry-check__msg' });
    var svg = el('svg', { class: 'entry-check__ring', viewBox: '0 0 26 26', width: '26', height: '26', focusable: 'false' }, true);
    var g = el('g', { class: 'entry-check__spin' }, true);
    g.appendChild(el('circle', { class: 'entry-check__arc', cx: '13', cy: '13', r: '10', pathLength: '100' }, true));
    svg.appendChild(g);
    svg.appendChild(el('path', { class: 'entry-check__tick', d: 'M8.6 13.4 L11.7 16.4 L17.6 10.1', pathLength: '100' }, true));
    box.appendChild(msg); box.appendChild(svg);
    intro.appendChild(box);
    return { box: box, msg: msg, spin: g };
  }
  // status changes are queued so the ring and its text always change together, and an intermediate message stays
  // readable for a moment; the order and the outcome are exactly those of the real lifecycle
  function say(state) { if (s.ui) { s.q.push(state); pump(); } }
  function pump() {
    if (s.busy || !s.q.length || !s.ui) return;
    var state = s.q.shift(), ui = s.ui, first = !ui.msg.textContent;
    s.busy = true;
    ui.msg.classList.add('is-swap');
    setTimeout(function () {
      if (s.ui !== ui) { s.busy = false; return; }
      if (state === 'ok') {                         // freeze the spinning arc where it is, then close it and draw the tick
        var tr = getComputedStyle(ui.spin).transform;
        ui.spin.style.transform = tr && tr !== 'none' ? tr : '';
      }
      ui.msg.textContent = t(TEXT[state]);
      ui.box.setAttribute('data-state', state);
      ui.msg.classList.remove('is-swap');
      if (state === 'na') setTimeout(function () { ui.box.classList.add('is-gone'); }, FADE_MS);
      setTimeout(function () { s.busy = false; pump(); }, state === 'ok' || state === 'na' ? 0 : 520);
    }, first ? 0 : 160);
  }
  // the greeting is on screen: show the current phase (site.js calls this; also done here if this file arrives later)
  function attach(intro) {
    if (s.ui || !intro || !intro.parentNode || document.documentElement.classList.contains('ag-intro-out')) return;
    if (s.done && s.result !== 'ok' && s.result !== 'failed') return;
    s.ui = build(intro); log('ui-attached');
    if (s.result === 'ok') say('ok');
    else if (s.result === 'failed') say('na');
    else { say('checking'); if (s.sent) say('verifying'); }
  }
  // the greeting ended: 'skip' (explicit Skip) cancels the check; anything else lets it continue silently
  function detach(reason) {
    if (s.ui) { s.ui = null; s.q = []; log('ui-detached', reason); }
    if (reason === 'skip' && !s.done) finish('cancelled', 'skip');
  }

  // ---------------------------------------------------------------- lifecycle
  function later(fn, ms) { var id = setTimeout(fn, ms); s.timers.push(id); return id; }
  function removeWidget() {
    if (s.widget != null && window.turnstile) { try { window.turnstile.remove(s.widget); } catch (e) {} }
    s.widget = null;
    if (s.mount && s.mount.parentNode) s.mount.parentNode.removeChild(s.mount);
    s.mount = null;
  }
  function finish(result, why) {
    if (s.done) return;
    s.done = true; s.result = API.result = result; s.phase = 'done';
    s.timers.forEach(clearTimeout); s.timers = [];
    if (s.ctl) { try { s.ctl.abort(); } catch (e) {} s.ctl = null; }
    removeWidget();
    log('done', result + (why ? ':' + why : ''));
    if (result === 'ok') { try { sessionStorage.setItem('ag-entry-ok', '1'); } catch (e) {} say('ok'); }
    else if (result === 'failed') say('na');                       // only visible if the greeting is still on screen
  }
  function scriptFailed() {
    if (s.done || window.turnstile) return;
    log('script-error', 'try ' + s.scriptTries);
    if (s.scriptTries >= SCRIPT_TRIES) return finish('failed', 'script');
    s.scriptTries++;
    later(function () {
      log('script-retry', 'try ' + s.scriptTries);
      var sc = document.createElement('script');
      sc.src = 'https://challenges.cloudflare.com/turnstile/v0/api.js?render=explicit&onload=__agEntryReady&_r=' + s.scriptTries;
      sc.async = true; sc.onerror = scriptFailed;
      document.head.appendChild(sc);
    }, BACKOFF_MS);
  }
  function whenBody(fn) { if (document.body) fn(); else document.addEventListener('DOMContentLoaded', fn); }
  function render() {
    if (s.done || s.widget != null || !window.turnstile || !window.turnstile.render) return;
    whenBody(function () {
      if (s.done || s.widget != null) return;
      s.mount = el('div', { class: 'entry-check__mount', 'aria-hidden': 'true' });
      document.body.appendChild(s.mount);
      s.challengeTries = 1; s.phase = 'challenge';
      try {
        s.widget = window.turnstile.render(s.mount, {
          sitekey: C.k, action: C.x || 'entry', execution: 'render', retry: 'never', 'refresh-expired': 'never',
          'response-field': false, 'feedback-enabled': false,
          callback: function (token) { log('token', 'len ' + (token ? token.length : 0)); verify(token); },
          'error-callback': function (code) { challengeFailed('error ' + code); return true; },
          'timeout-callback': function () { challengeFailed('timeout'); },
          'expired-callback': function () { if (!s.sent) challengeFailed('expired'); },
          'unsupported-callback': function () { finish('failed', 'unsupported'); }
        });
        log('render');
      } catch (e) { finish('failed', 'render'); }
    });
  }
  // transient challenge problems: try again with a short pause, within the overall deadline
  function challengeFailed(why) {
    if (s.done || s.sent) return;
    log('challenge-error', why + ' (try ' + s.challengeTries + ')');
    if (s.challengeTries >= CHALLENGE_TRIES || Date.now() - s.t0 > TOKEN_MS - BACKOFF_MS) return finish('failed', 'challenge');
    s.challengeTries++;
    later(function () {
      if (s.done || s.sent || s.widget == null) return;
      log('challenge-retry', 'try ' + s.challengeTries);
      try { window.turnstile.reset(s.widget); } catch (e) { finish('failed', 'reset'); }
    }, BACKOFF_MS);
  }
  function verify(token) {
    if (s.done || s.sent) return;
    s.sent = true; s.phase = 'verify';
    s.timers.forEach(clearTimeout); s.timers = [];
    say('verifying');
    later(function () { finish('failed', 'verify-timeout'); }, VERIFY_MS);
    s.ctl = typeof AbortController === 'function' ? new AbortController() : null;
    log('post');
    fetch(C.a + '/v1/entry-check', {
      method: 'POST', mode: 'cors', credentials: 'omit', cache: 'no-store', referrerPolicy: 'no-referrer',
      headers: { 'content-type': 'application/json' }, body: JSON.stringify({ token: token }),
      signal: s.ctl ? s.ctl.signal : undefined
    }).then(function (r) {
      return r.json().catch(function () { return {}; }).then(function (d) {
        log('response', r.status + (d && d.error ? ' ' + d.error : ''));
        finish(r.ok && d && d.ok === true ? 'ok' : 'failed', r.ok ? '' : 'worker');
      });
    }, function () { if (!s.done) { log('response', 'network'); finish('failed', 'network'); } });
  }

  // the overall deadline for obtaining a token
  later(function () { if (!s.sent) finish('failed', 'token-timeout'); }, TOKEN_MS);
  // Cloudflare's script may already be there (it loads in parallel with this file)
  if (window.__agEntryTsErr) scriptFailed();
  else if (window.turnstile && window.turnstile.render) { log('script-loaded', 'before'); render(); }
  // leaving the page cancels; the greeting may already be running when this file arrives
  window.addEventListener('pagehide', function () { if (!s.done) finish('cancelled', 'pagehide'); });
  whenBody(function () {
    if (window.AG && document.documentElement.classList.contains('ag-intro--full') && !document.documentElement.classList.contains('ag-intro-out')) {
      var intro = document.querySelector('div.intro.is-run');
      if (intro) attach(intro);
    }
  });
})();
