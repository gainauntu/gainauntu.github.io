/* Lifeguard autonomous surface vehicle: the rescue workflow, simulated (case study only).
   A conceptual walk-through with synthetic values. It shows how perception, communication, navigation and the
   human rescue operation fit together; it is not the project's code and shows no detection accuracy, protocol,
   payload, range or response time.
   - Patrol: the vessel runs a survey pattern; obstacle avoidance runs throughout.
   - Perception: the detector finds people in the water; pose landmarks and the arm-raise angle are checked for each.
     A raised-arm posture is flagged as POSSIBLE distress: a potential emergency, never a confirmed one.
   - Alert: the vessel sends an alert to the monitoring station; human lifeguards there receive it and assess it.
   - Response: the lifeguards decide and carry out the rescue. The vessel stays near the person and keeps them in
     view (a concept, labelled as such); no rescue device is shown and the vessel does not replace the lifeguards.
   Phases run on one timeline, so the steps can be played, paused, replayed or selected directly. */
(function () {
  'use strict';
  var box = document.querySelector('[data-demo="rescue-flow"]'); if (!box || !window.AG || !window.AG_ART) return;
  var AG = window.AG, t = AG.t, RM = AG.RM, P4 = window.AG_ART.defs.p4.parts;
  var K = function (x) { return 'lifeguard-usv.flow.' + x; };
  var NS = 'http://www.w3.org/2000/svg';
  var $ = function (s) { return box.querySelector(s); }, $$ = function (s) { return Array.prototype.slice.call(box.querySelectorAll(s)); };
  function el(tag, a, p) { var e = document.createElementNS(NS, tag); for (var k in a) e.setAttribute(k, a[k]); if (p) p.appendChild(e); return e; }
  function clamp(v, a, b) { return v < a ? a : v > b ? b : v; }
  function sm(x) { x = clamp(x, 0, 1); return x * x * (3 - 2 * x); }
  function win(x, a, b) { return sm((x - a) / (b - a)); }
  function r1(n) { return Math.round(n * 10) / 10; }

  /* ---------------- phases (seconds at 1x) ---------------- */
  var PH = [['patrol', 6], ['detect', 2.6], ['posture', 3], ['flag', 2.6], ['alert', 2.8], ['received', 3], ['assist', 4], ['respond', 6], ['resume', 3.2]];
  var T0 = {}, T1 = {}, TOT = 0;
  PH.forEach(function (p) { T0[p[0]] = TOT; TOT += p[1]; T1[p[0]] = TOT; });
  function phaseAt(tt) { for (var i = 0; i < PH.length; i++) if (tt < T1[PH[i][0]]) return PH[i][0]; return PH[PH.length - 1][0]; }
  function u(id, tt) { return clamp((tt - T0[id]) / (T1[id] - T0[id]), 0, 1); }

  /* ---------------- stage (viewBox 1000 x 440): shore and station left, water right ---------------- */
  var WL = 250;                                                   // waterline (the vessel's lane)
  var NEAR = 268, FAR = 236, BOATY = 286;                         // near swimmer, far swimmer, lifeguards' boat
  var stage = $('[data-stage]');
  var svg = el('svg', { viewBox: '0 0 1000 440', role: 'img', 'aria-label': t(K('title')), class: 'rs-svg' });
  el('rect', { x: 0, y: 0, width: 1000, height: 440, class: 'rs-sky' }, svg);
  el('path', { d: 'M0 ' + WL + ' H226 Q252 254 270 272 L292 440 H0 Z', class: 'rs-shore' }, svg);
  el('path', { d: 'M270 272 Q300 262 1000 ' + (WL + 4) + ' V440 H292 Z', class: 'rs-water' }, svg);
  var waves = el('g', { class: 'rs-waves' }, svg);
  for (var wv = 0; wv < 6; wv++) { var y = 292 + wv * 24, d = 'M280 ' + y; for (var x = 280; x <= 1000; x += 40) d += ' q10 -4 20 0 t20 0'; el('path', { d: d, style: 'opacity:' + (0.5 - wv * 0.06).toFixed(2) }, waves); }
  var stn = el('g', { transform: 'translate(40 ' + WL + ')', class: 'rs-station' }, svg); stn.innerHTML = P4.station();
  var lg1 = el('g', { transform: 'translate(190 ' + WL + ')' }, svg); lg1.innerHTML = P4.person();
  var lg2 = el('g', { transform: 'translate(212 ' + WL + ')' }, svg); lg2.innerHTML = P4.person();
  // drawn back to front: far swimmer, the vessel's lane, near swimmer, the lifeguards' boat nearest
  var swA = el('g', {}, svg); swA.innerHTML = P4.swimmer(false);   // a swimmer, far lane: detected, not flagged
  var cone = el('path', { d: 'M0 0 L300 -44 L300 70 Z', class: 'rs-cone' }, svg);
  var usvG = el('g', {}, svg); usvG.innerHTML = P4.usv();
  var swB = el('g', {}, svg); swB.innerHTML = P4.swimmer(true);    // a raised arm, near lane: flagged as possible distress
  var boat = el('g', {}, svg); boat.innerHTML = P4.boat();
  // perception overlays: a box per detected person; pose landmarks and the angle on each; result tags
  function boxG(cls) { var g = el('g', { class: 'rs-box ' + cls }, svg); [[-1, -1], [1, -1], [-1, 1], [1, 1]].forEach(function (c) { el('path', { 'data-c': c.join(',') }, g); }); return g; }
  var boxA = boxG('rs-box--a'), boxB = boxG('rs-box--b');
  var poseB = el('g', { class: 'rs-pose' }, svg);
  el('path', { d: 'M0 -9 V0 M-12 0 H9 L18 -26 L22 -48' }, poseB);
  [[0, -9], [9, 0], [-12, 0], [18, -26], [22, -48]].forEach(function (p) { el('circle', { cx: p[0], cy: p[1], r: 2.6 }, poseB); });
  var arc = el('path', { d: 'M9 -22 A22 22 0 0 1 17.3 -20.4', class: 'rs-arc' }, poseB);
  var poseA = el('g', { class: 'rs-pose rs-pose--a' }, svg);
  el('path', { d: 'M0 -5 V2 M-20 -2 L-4 -3 M4 -3 L20 -2' }, poseA);
  [[0, -5], [-20, -2], [20, -2]].forEach(function (p) { el('circle', { cx: p[0], cy: p[1], r: 2.2 }, poseA); });
  function tag(cls) { var g = el('g', { class: 'rs-tag ' + cls }, svg); el('rect', { rx: 11, height: 22 }, g); el('text', { y: 15 }, g); return g; }
  var tagA = tag('rs-tag--a'), tagB = tag('rs-tag--b');
  // the alert: a link from the vessel's antenna to the station's receiver, packets along it, the station's response
  var link = el('path', { d: 'M0 0', class: 'rs-link' }, svg);
  var pk = [0, 1, 2].map(function () { return el('circle', { r: 4, class: 'rs-pk' }, svg); });
  var ring = el('circle', { cx: 132, cy: WL - 142, r: 10, class: 'rs-ring' }, svg);
  var scr = stn.querySelector('[data-scr]');
  var chip = tag('rs-tag--stn');
  var labels = [[100, 36, 'l.station'], [201, WL + 26, 'l.lifeguards'], [0, 0, 'l.usv']].map(function (l) {
    var tx = el('text', { x: l[0], y: l[1], 'text-anchor': 'middle', class: 'rs-lbl' }, svg); tx.__k = l[2]; return tx;
  });
  stage.appendChild(svg);

  /* ---------------- the scene at time tt (a pure function of time, so steps can be selected directly) ---------------- */
  var AX = 640, BX = 800;                                        // swimmers' positions
  function vesselX(tt) {
    // patrol: a slow back-and-forth between 360 and 600; then out to stand off beyond the near swimmer
    var base = tt < T0.assist ? 480 + 120 * Math.sin(Math.min(tt, T0.detect + 1.2) / 6 * Math.PI * 2 - Math.PI / 2) : null;
    var pstop = 480 + 120 * Math.sin((T0.detect + 1.2) / 6 * Math.PI * 2 - Math.PI / 2);
    if (tt < T0.assist) return base;
    var go = win(tt, T0.assist, T0.assist + 3.2), hold = 900;
    var x = pstop + (hold - pstop) * go;
    if (tt > T0.resume) x = hold + (560 - hold) * win(tt, T0.resume + 0.4, T1.resume);
    return x;
  }
  function facing(tt) {
    if (tt < T0.detect + 1.2) return Math.cos(tt / 6 * Math.PI * 2 - Math.PI / 2) >= 0 ? 1 : -1;
    if (tt < T0.assist) return 1;
    if (tt < T0.assist + 3.2) return 1;                          // faces the way it moves until it stops
    if (tt < T0.resume + 0.4) return -1;                        // turned toward the person while holding
    return -1;
  }
  var lastFace = 1, faceK = 1;
  function scene(tt, dtFace) {
    var ph = phaseAt(tt), bob = Math.sin(tt * 1.9) * 2.2;
    var vx = vesselX(tt), f = facing(tt);
    // a smooth turn instead of a flip: the hull scales through zero over ~0.5 s
    if (dtFace == null) faceK = f; else faceK += clamp(f - faceK, -dtFace * 4, dtFace * 4);
    var vy = WL + Math.sin(tt * 1.5 + 1) * 1.4, fk = Math.abs(faceK) < 0.08 ? (faceK < 0 ? -0.08 : 0.08) : faceK;
    usvG.setAttribute('transform', 'translate(' + r1(vx) + ' ' + r1(vy) + ') scale(' + r1(fk * 100) / 100 + ' 1)');
    cone.setAttribute('transform', 'translate(' + r1(vx + 6 * fk) + ' ' + r1(vy - 60) + ') scale(' + r1(fk * 100) / 100 + ' 1)');
    cone.style.opacity = tt < T0.resume ? .9 : .5;
    labels[2].setAttribute('x', r1(vx)); labels[2].setAttribute('y', r1(WL + 44));
    swA.setAttribute('transform', 'translate(' + AX + ' ' + r1(FAR + Math.sin(tt * 1.6 + 2) * 1.6) + ') scale(.8)');
    swB.setAttribute('transform', 'translate(' + BX + ' ' + r1(NEAR + bob) + ')');
    // perception: boxes (detect), pose and angle (posture), result tags (posture end / flag)
    var det = tt >= T0.detect ? win(tt, T0.detect, T0.detect + 0.6) : 0;
    var fade = 1 - win(tt, T0.respond + 4, T0.respond + 5);
    placeBox(boxA, AX, FAR - 14, 30, 22, det * fade);
    placeBox(boxB, BX + 4, NEAR - 18 + bob, 34, 36, det * fade);
    var pos = tt >= T0.posture ? win(tt, T0.posture, T0.posture + 0.8) : 0;
    poseB.setAttribute('transform', 'translate(' + BX + ' ' + r1(NEAR + bob) + ')'); poseB.style.opacity = pos * fade;
    poseA.setAttribute('transform', 'translate(' + AX + ' ' + r1(FAR + Math.sin(tt * 1.6 + 2) * 1.6) + ') scale(.8)'); poseA.style.opacity = pos * fade;
    var LA = 9; arc.style.strokeDasharray = LA; arc.style.strokeDashoffset = r1(LA * (1 - win(tt, T0.posture + 0.8, T0.posture + 1.6)));
    var res = tt >= T0.posture + 1.8 ? win(tt, T0.posture + 1.8, T0.posture + 2.4) : 0;
    placeTag(tagA, AX, FAR - 74, t(K('tag.ok')), res * fade);
    placeTag(tagB, BX + 6, NEAR - 92 + bob, t(K(tt >= T0.flag ? 'tag.flag' : 'tag.check')), (tt >= T0.flag ? 1 : res) * fade);
    tagB.classList.toggle('is-flag', tt >= T0.flag);
    // alert: antenna to receiver
    var ax = vx - 6 * fk, ay = vy - 82;
    link.setAttribute('d', 'M' + r1(ax) + ' ' + r1(ay) + ' C' + r1(ax - 120) + ' ' + r1(WL - 250) + ' 260 ' + (WL - 220) + ' 132 ' + (WL - 142));
    var lk = tt >= T0.alert ? win(tt, T0.alert, T0.alert + 0.4) * (1 - win(tt, T0.respond + 1, T0.respond + 2)) : 0;
    link.style.opacity = lk;
    var L = link.getTotalLength();
    pk.forEach(function (c, i) {
      var k = (tt - T0.alert - 0.3 - i * 0.35) / 1.8;
      var p = link.getPointAtLength(clamp(k, 0, 1) * L);
      c.setAttribute('cx', r1(p.x)); c.setAttribute('cy', r1(p.y)); c.style.opacity = k > 0 && k < 1 ? 1 : 0;
    });
    var got = tt >= T0.received;
    var rk = got ? ((tt - T0.received) % 1.2) / 1.2 : 0;
    ring.setAttribute('r', r1(8 + rk * 18)); ring.style.opacity = got && tt < T0.assist + 1 ? r1(1 - rk) : 0;
    scr.style.opacity = got ? r1((0.6 + 0.4 * Math.abs(Math.sin(tt * 4))) * (1 - win(tt, T1.respond - 0.6, T1.respond))) : 0;
    placeTag(chip, 252, 140, t(K(tt >= T0.respond ? 'tag.responding' : 'tag.received')), got ? win(tt, T0.received, T0.received + 0.4) : 0);
    // response: one lifeguard boards; the lifeguards' boat goes to the person (it stops short of them)
    var launch = win(tt, T0.respond, T0.respond + 0.5);
    lg2.style.opacity = r1(1 - launch);
    var bx = 250 + (BX - 64 - 250) * win(tt, T0.respond + 0.3, T0.respond + 5);
    boat.setAttribute('transform', 'translate(' + r1(bx) + ' ' + r1(BOATY + Math.sin(tt * 2.1) * 1.3) + ')');
    boat.style.opacity = r1(launch);
    return ph;
  }
  function placeBox(g, cx, cy, hw, hh, op) {
    g.style.opacity = r1(op);
    Array.prototype.forEach.call(g.children, function (p) {
      var c = p.getAttribute('data-c').split(',').map(Number), x = cx + c[0] * hw, y = cy + c[1] * hh;
      p.setAttribute('d', 'M' + r1(x) + ' ' + r1(y - c[1] * 10) + ' V' + r1(y) + ' H' + r1(x - c[0] * 10));
    });
  }
  function placeTag(g, cx, y, text, op) {
    var tx = g.querySelector('text'), rc = g.querySelector('rect');
    if (tx.textContent !== text) tx.textContent = text;
    var w = Math.max(60, (tx.getComputedTextLength ? tx.getComputedTextLength() : text.length * 7) + 24);
    rc.setAttribute('x', r1(cx - w / 2)); rc.setAttribute('y', r1(y)); rc.setAttribute('width', r1(w));
    tx.setAttribute('x', r1(cx)); tx.setAttribute('y', r1(y + 15)); tx.setAttribute('text-anchor', 'middle');
    g.style.opacity = r1(op);
  }

  /* ---------------- status panel and narration ---------------- */
  var stepEls = $$('[data-step]'), narr = $('[data-narr]');
  var V = {}; ['mode', 'det', 'pose', 'emg', 'link', 'stn', 'lg', 'ves', 'avoid'].forEach(function (k) { V[k] = $('[data-v="' + k + '"]'); });
  var lamps = { emg: $('[data-lamp="emg"]'), link: $('[data-lamp="link"]'), stn: $('[data-lamp="stn"]'), lg: $('[data-lamp="lg"]') };
  function txt(e, k) { var v = t(K(k)); if (e && e.textContent !== v) e.textContent = v; }
  function state(tt) {
    var ph = phaseAt(tt), i = PH.map(function (p) { return p[0]; }).indexOf(ph);
    var after = function (id) { return tt >= T0[id]; };
    return {
      ph: ph, i: i,
      det: after('detect') && !after('resume') ? 'v.det2' : 'v.det0',
      pose: !after('posture') ? 'v.na' : tt < T0.posture + 1.8 ? 'v.checking' : 'v.poseres',
      emg: !after('flag') ? 'v.none' : !after('alert') ? 'v.possible' : !after('received') ? 'v.sent' : !after('respond') ? 'v.assessing' : !after('resume') ? 'v.responding' : 'v.handled',
      link: !after('alert') ? 'v.idle' : !after('received') ? 'v.sending' : 'v.delivered',
      stn: !after('received') ? 'v.monitoring' : !after('respond') ? 'v.alertin' : 'v.dispatched',
      lg: !after('received') ? 'v.onwatch' : !after('respond') ? 'v.assess2' : 'v.respondlg',
      ves: !after('assist') ? 'v.patrol' : !after('resume') ? 'v.hold' : 'v.repatrol',
      flagged: after('flag'), delivered: after('received'), lifeguards: after('respond')
    };
  }
  var lastN = '';
  function status(tt) {
    var s = state(tt);
    stepEls.forEach(function (e, i) { e.classList.toggle('is-cur', i === s.i); e.classList.toggle('is-past', i < s.i); e.setAttribute('aria-current', i === s.i ? 'step' : 'false'); });
    txt(V.mode, 'm.' + s.ph); txt(V.det, s.det); txt(V.pose, s.pose); txt(V.emg, s.emg); txt(V.link, s.link); txt(V.stn, s.stn); txt(V.lg, s.lg); txt(V.ves, s.ves); txt(V.avoid, 'v.active');
    lamps.emg.className = 'lamp' + (s.flagged && s.emg !== 'v.handled' ? ' is-warn' : '');
    lamps.link.className = 'lamp' + (s.link === 'v.sending' ? ' is-warn' : s.link === 'v.delivered' ? ' is-on' : '');
    lamps.stn.className = 'lamp' + (s.delivered ? ' is-on' : '');
    lamps.lg.className = 'lamp' + (s.lifeguards ? ' is-on' : '');
    var n = 'n.' + s.ph; if (n !== lastN) { lastN = n; narr.textContent = t(K(n)); }
    box.setAttribute('data-phase', s.ph); box.setAttribute('data-emg', s.emg.slice(2)); box.setAttribute('data-stn', s.stn.slice(2)); box.setAttribute('data-lg', s.lg.slice(2)); box.setAttribute('data-ves', s.ves.slice(2));
    labels.forEach(function (l) { var v = t(K(l.__k)); if (l.textContent !== v) l.textContent = v; });
  }

  /* ---------------- camera on phones: follow the action ---------------- */
  var camX = -1;
  function camera(tt) {
    var narrow = stage.clientWidth > 0 && stage.clientWidth < 600;
    box.classList.toggle('is-narrow', narrow);
    if (!narrow) { if (camX !== -1) { camX = -1; svg.setAttribute('viewBox', '0 0 1000 440'); } return; }
    var ph = phaseAt(tt), want;
    if (ph === 'patrol') want = vesselX(tt) - 200;                                   // follow the patrol
    else if (ph === 'alert') want = 440 - 440 * win(tt, T0.alert + 0.2, T1.alert);     // follow the alert to the station
    else if (ph === 'received') want = 0;
    else if (ph === 'respond') want = 250 + (BX - 314) * win(tt, T0.respond + 0.3, T0.respond + 5) - 230;   // follow the lifeguards
    else want = 440;                                                                  // the people in the water and the vessel near them
    want = clamp(want, 0, 440);
    camX = camX < 0 ? want : camX + (want - camX) * 0.08;
    svg.setAttribute('viewBox', r1(camX) + ' 0 560 440');
  }

  /* ---------------- loop and controls ---------------- */
  var T = 0, playing = false, raf = 0, last = 0, speed = 1;
  function draw(dt) { camera(T); scene(T, dt); status(T); }
  function frame(now) {
    raf = 0;
    var dt = last ? Math.min(0.05, (now - last) / 1000) : 1 / 60; last = now;
    T += dt * speed;
    if (T >= TOT) { T = TOT - 0.001; draw(dt); setPlaying(false); box.setAttribute('data-done', '1'); return; }
    draw(dt);
    if (playing) raf = requestAnimationFrame(frame);
  }
  var playBtn = $('[data-r-play]'), replayBtn = $('[data-r-replay]');
  function setPlaying(on) {
    playing = on; last = 0;
    if (on && !raf) raf = requestAnimationFrame(frame);
    if (!on && raf) { cancelAnimationFrame(raf); raf = 0; }
    $('.btn__label', playBtn).textContent = t(K(on ? 'pause' : T >= TOT - 0.01 ? 'replay' : 'play'));
  }
  function seek(id, keep) { T = id === 'start' ? 0 : T0[id] + (RM.matches || !keep ? Math.min(2.2, (T1[id] - T0[id]) * 0.7) : 0.001); box.removeAttribute('data-done'); faceK = facing(T); camX = -1; draw(); }   // a selected step: the view jumps there
  playBtn.addEventListener('click', function () { if (playing) setPlaying(false); else { if (T >= TOT - 0.01) { T = 0; box.removeAttribute('data-done'); } setPlaying(true); } });
  replayBtn.addEventListener('click', function () { T = 0; box.removeAttribute('data-done'); faceK = facing(0); lastN = ''; camX = -1; draw(); setPlaying(true); });
  stepEls.forEach(function (b, i) {
    b.addEventListener('click', function () { setPlaying(false); seek(PH[i][0]); });
    b.addEventListener('keydown', function (e) {
      var d = e.key === 'ArrowRight' ? 1 : e.key === 'ArrowLeft' ? -1 : 0; if (!d) return; e.preventDefault();
      var j = clamp(i + d, 0, PH.length - 1); setPlaying(false); seek(PH[j][0]); stepEls[j].focus();
    });
  });

  // reduced motion: no autoplay; a still of the station receiving the alert; steps can still be selected
  if (RM.matches) { T = T0.received + 1.6; faceK = facing(T); draw(); }
  else { T = 0; draw(); }
  if (!RM.matches && 'IntersectionObserver' in window) {
    var seen = false, held = false;
    new IntersectionObserver(function (es) {
      var vis = es[0].isIntersecting;
      if (vis && !seen) { seen = true; setPlaying(true); }
      else if (vis && held) { held = false; setPlaying(true); }
      else if (!vis && playing) { setPlaying(false); held = true; }
    }, { threshold: 0.3 }).observe(stage);
  }
  document.addEventListener('ag:lang', function () { lastN = ''; draw(); svg.setAttribute('aria-label', t(K('title'))); setPlaying(playing); });
  // test hook on the element (not global)
  box.__rescue = { snap: function () { var s = state(T); return { t: T, total: TOT, phase: s.ph, emg: s.emg, link: s.link, stn: s.stn, lg: s.lg, ves: s.ves, lifeguards: s.lifeguards, playing: playing }; },
    speed: function (v) { speed = v; }, seek: function (id) { seek(id); }, play: function () { setPlaying(true); } };
})();
