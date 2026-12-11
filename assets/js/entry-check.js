/* Entry check during the welcome greeting (owner request, Dec 2026).
   An invisible Cloudflare Turnstile widget (its own site key and action "entry"; not the inquiry widget) runs while the
   greeting plays. Its one-time token goes to the entry-check Worker, which validates it with Cloudflare Siteverify
   (hostname, action, age, single use). The indicator in the bottom-right corner follows that real lifecycle:
     script loading and challenge  -> "Checking browser integrity"
     token sent to the Worker      -> "Verifying browser"
     Worker answered ok: true      -> checkmark + "Security check passed"
     any error, timeout, refusal   -> "Check unavailable", then the indicator fades out
   It never delays or changes the greeting: when the greeting ends (or Skip), stop() abandons whatever is pending.
   Nothing is stored except a tab-only flag after a passed check, so a reload in this tab does not repeat it.
   Loaded by site.js only when content/site.json entryCheck.apiBase and entryCheck.siteKey are set. */
(function () {
  'use strict';
  var C = (window.AG_SITE && window.AG_SITE.entryCheck) || {};
  var TOKEN_MS = 5200, VERIFY_MS = 3500, FADE_MS = 1400;
  var st = null;   // current run

  function t(k) { return window.AG && window.AG.t ? window.AG.t(k) : k; }
  var NS = 'http://www.w3.org/2000/svg';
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
    return { box: box, msg: msg, svg: svg, spin: g };
  }
  // status changes are queued so the ring and its text always change together, and an intermediate message stays
  // readable for a moment; the order and the outcome are exactly those of the real lifecycle
  var TEXT = { checking: 'entry.checking', verifying: 'entry.verifying', ok: 'entry.ok', na: 'entry.na' };
  function say(s, state) { s.q.push(state); pump(s); }
  function pump(s) {
    if (s.busy || !s.q.length || !s.ui) return;
    var state = s.q.shift(), ui = s.ui, first = !ui.msg.textContent;
    s.busy = true;
    ui.msg.classList.add('is-swap');
    setTimeout(function () {
      if (state === 'ok') {                         // freeze the spinning arc where it is, then close it and draw the tick
        var tr = getComputedStyle(ui.spin).transform;
        ui.spin.style.transform = tr && tr !== 'none' ? tr : '';
      }
      ui.msg.textContent = t(TEXT[state]);
      ui.box.setAttribute('data-state', state);
      ui.msg.classList.remove('is-swap');
      setTimeout(function () { s.busy = false; pump(s); }, state === 'ok' || state === 'na' ? 0 : 520);
    }, first ? 0 : 160);
  }
  function later(s, fn, ms) { var id = setTimeout(fn, ms); s.timers.push(id); return id; }
  function clear(s) { s.timers.forEach(clearTimeout); s.timers = []; }
  function removeWidget(s) { if (s.widget != null && window.turnstile) { try { window.turnstile.remove(s.widget); } catch (e) {} } s.widget = null; }

  function settle(s, ok) {
    if (s.done) return;
    clear(s); removeWidget(s);
    if (s.ctl) { try { s.ctl.abort(); } catch (e) {} s.ctl = null; }
    if (ok) {
      say(s, 'ok');
      try { sessionStorage.setItem('ag-entry-ok', '1'); } catch (e) {}
    } else {
      say(s, 'na');
      later(s, function () { if (s.ui) s.ui.box.classList.add('is-gone'); }, FADE_MS);
    }
    s.done = true; s.result = ok ? 'ok' : 'na';
    if (window.AG_ENTRY) window.AG_ENTRY.result = s.result;
  }

  function verify(s, token) {
    if (s.done || s.sent) return;
    s.sent = true; clear(s);
    say(s, 'verifying');
    s.ctl = typeof AbortController === 'function' ? new AbortController() : null;
    later(s, function () { settle(s, false); }, VERIFY_MS);
    fetch(C.apiBase.replace(/\/+$/, '') + '/v1/entry-check', {
      method: 'POST', mode: 'cors', credentials: 'omit', cache: 'no-store', referrerPolicy: 'no-referrer',
      headers: { 'content-type': 'application/json' }, body: JSON.stringify({ token: token }),
      signal: s.ctl ? s.ctl.signal : undefined
    }).then(function (r) { return r.json().then(function (d) { return r.ok && d && d.ok === true; }); })
      .then(function (ok) { settle(s, ok); }, function () { settle(s, false); });
  }

  function render(s) {
    if (s.done) return;
    try {
      s.widget = window.turnstile.render(s.mount, {
        sitekey: C.siteKey, action: C.action || 'entry', execution: 'render', retry: 'never', 'refresh-expired': 'never',
        'response-field': false, 'feedback-enabled': false,
        callback: function (token) { verify(s, token); },
        'error-callback': function () { settle(s, false); return true; },
        'expired-callback': function () { if (!s.sent) settle(s, false); },
        'timeout-callback': function () { settle(s, false); },
        'unsupported-callback': function () { settle(s, false); }
      });
    } catch (e) { settle(s, false); }
  }

  function start(intro) {
    if (st || !intro || !C.apiBase || !C.siteKey) return;
    var s = st = { timers: [], widget: null, ctl: null, done: false, sent: false, result: '', q: [], busy: false };
    s.ui = build(intro);
    say(s, 'checking');
    s.mount = el('div', { class: 'entry-check__mount', 'aria-hidden': 'true' });
    intro.appendChild(s.mount);
    later(s, function () { settle(s, false); }, TOKEN_MS);       // no token in time: neutral end, never a success
    if (window.turnstile && window.turnstile.render) { render(s); return; }
    window.__agEntryReady = function () { render(s); };
    var sc = document.createElement('script');
    sc.src = 'https://challenges.cloudflare.com/turnstile/v0/api.js?render=explicit&onload=__agEntryReady';
    sc.async = true; sc.defer = true;
    sc.onerror = function () { settle(s, false); };              // Cloudflare unreachable or blocked
    document.head.appendChild(sc);
  }

  // the greeting is over (curtain, Skip, input, page hidden): stop work in progress; a finished state stays on the
  // lifting curtain, an unfinished one disappears quietly
  function stop() {
    var s = st; if (!s) return;
    if (!s.done) {
      clear(s); removeWidget(s);
      if (s.ctl) { try { s.ctl.abort(); } catch (e) {} s.ctl = null; }
      s.done = true; s.result = 'stopped';
      if (s.ui) s.ui.box.classList.add('is-gone');
      if (window.AG_ENTRY) window.AG_ENTRY.result = 'stopped';
    }
  }

  window.AG_ENTRY = { start: start, stop: stop, result: '' };
})();
