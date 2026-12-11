/* Autonomous water-treatment skimmer: one operating cycle, simulated (case study only).
   Illustrative and synthetic. Battery and waste levels, rates, the conditions for returning and the dock layout are
   invented for the demonstration; nothing here is the project's code, hardware, thresholds or results.

   Coordinated but independent subsystems:
   - navigation: lawnmower cleaning lanes with pure-pursuit steering and a turn-rate limit; the return to the station;
   - docking: AprilTag detected (the vessel estimates its pose relative to the dock), then a precision approach on a
     smooth path that removes the lateral offset and the heading error together, then docking confirmed once it is
     aligned and held by the dock's retention. Detecting the tag is not docking;
   - waste extraction: the station's suction pump runs only when docking is confirmed and the waste compartment
     needs emptying, and stops as soon as the compartment is empty;
   - charging: runs only when docking is confirmed and the battery needs it; it does not depend on the pump and
     carries on after extraction ends.
   The vessel undocks only when every service it needed is complete.
   Fixed simulation step (1/120 s); speed changes the number of steps per frame. */
(function () {
  'use strict';
  var box = document.querySelector('[data-demo="skim-cycle"]'); if (!box || !window.AG || !window.AG_ART) return;
  var AG = window.AG, t = AG.t, RM = AG.RM, ART = window.AG_ART.defs.p2;
  var K = function (x) { return 'skimmer.demo.' + x; };
  var NS = 'http://www.w3.org/2000/svg';
  var $ = function (s) { return box.querySelector(s); }, $$ = function (s) { return Array.prototype.slice.call(box.querySelectorAll(s)); };
  function el(tag, a, p) { var e = document.createElementNS(NS, tag); for (var k in a) e.setAttribute(k, a[k]); if (p) p.appendChild(e); return e; }
  function clamp(v, a, b) { return v < a ? a : v > b ? b : v; }
  function sm(x) { x = clamp(x, 0, 1); return x * x * (3 - 2 * x); }
  function angDiff(a, b) { var d = (b - a) % (2 * Math.PI); if (d > Math.PI) d -= 2 * Math.PI; if (d < -Math.PI) d += 2 * Math.PI; return d; }
  function r1(n) { return Math.round(n * 10) / 10; }
  function rng(seed) { return function () { seed = (seed * 16807) % 2147483647; return (seed - 1) / 2147483646; }; }

  /* ---------------- geometry (viewBox 960 x 520) ---------------- */
  var VS = 1.35;                                                  // the vessel is drawn 1.35x so its details read on the stage
  var DOCK_X = 812, CY = 260, DOCKED_X = DOCK_X - 4 - 46 * VS;   // dock face, berth centreline, docked hull centre
  var TAG = [834, 260];
  var LANES = [96, 186, 276, 366, 456, 546], YT = 128, YB = 392;
  var PORT = [9 * VS, -14 * VS];                                  // suction port on the compartment (vessel frame)

  // illustrative values only (shown nowhere as specifications)
  var RET_W = 80, RET_B = 30, NEED_W = 25, NEED_B = 70;            // return when waste >= 80 or battery <= 30; at the dock
  var DRAIN_CLEAN = 1.1, DRAIN_MOVE = 0.7, PICK = 3.2;             // empty if waste >= 25, charge if battery < 70
  var EXTRACT = 13, CHARGE = 6.2;                                  // % per simulated second
  var SCN = {
    both: { b: 46, w: 55, deb: 22, lane: 1 },
    charge: { b: 40, w: 4, deb: 6, lane: 2 },
    extract: { b: 93, w: 62, deb: 24, lane: 3 }
  };
  var AUTO = ['both', 'charge', 'extract'];

  /* ---------------- stage ---------------- */
  var stage = $('[data-stage]');
  var svg = el('svg', { viewBox: '0 0 960 520', role: 'img', 'aria-label': t(K('title')), class: 'skim-svg' });
  svg.innerHTML = ART.defs('skd');
  el('rect', { x: 18, y: 18, width: 830, height: 484, rx: 30, class: 'skim-water' }, svg);
  var lanesG = el('g', { class: 'skim-lanes' }, svg);
  LANES.forEach(function (x) { el('path', { d: 'M' + x + ' ' + YT + ' V' + YB }, lanesG); });
  var centre = el('path', { d: 'M560 ' + CY + ' H' + DOCK_X, class: 'skim-centre' }, svg);
  // docking station
  var dock = el('g', { class: 'skim-dock' }, svg);
  el('rect', { x: DOCK_X, y: 92, width: 138, height: 336, rx: 12, class: 'skim-plat' }, dock);
  el('path', { d: 'M700 210 H' + DOCK_X + ' M700 310 H' + DOCK_X, class: 'skim-rail' }, dock);
  el('path', { d: 'M700 210 h8 M700 310 h8', class: 'skim-rail-tip' }, dock);
  var berth = el('rect', { x: 676, y: 222, width: 134, height: 76, rx: 8, class: 'skim-berth' }, dock);
  var pad = el('g', { class: 'skim-pad' }, dock);
  [12, 22, 32].forEach(function (r) { el('circle', { cx: DOCKED_X - 8 * VS, cy: CY, r: r }, pad); });
  var tagG = el('g', { class: 'skim-tag' }, dock);
  el('rect', { x: 816, y: 242, width: 36, height: 36, rx: 2, class: 'skim-tag-bg' }, tagG);
  [[1, 1, 0, 1], [0, 1, 1, 0], [1, 0, 0, 1], [1, 1, 0, 0]].forEach(function (row, i) { row.forEach(function (c, j) { if (c) el('rect', { x: 822 + j * 6, y: 248 + i * 6, width: 6, height: 6, class: 'skim-tag-bit' }, tagG); }); });
  el('rect', { x: 821, y: 247, width: 26, height: 26, class: 'skim-tag-frame' }, tagG);
  var tagBox = el('rect', { x: 811, y: 237, width: 46, height: 46, rx: 4, class: 'skim-tag-hit' }, dock);
  var axes = el('g', { class: 'skim-axes' }, dock);
  el('path', { d: 'M834 260 h-22', class: 'skim-ax-x' }, axes); el('path', { d: 'M834 260 v-18', class: 'skim-ax-y' }, axes);
  var mag = el('path', { d: 'M' + (DOCK_X - 2) + ' 246 h-6 v28 h6', class: 'skim-mag' }, dock);
  // suction pump, hose and collected-waste tank; charger and its cable
  var tank = el('g', { class: 'skim-unit' }, dock);
  el('rect', { x: 872, y: 104, width: 66, height: 46, rx: 6 }, tank);
  var tankFill = el('rect', { x: 876, y: 146, width: 58, height: 0, rx: 3, class: 'skim-tank-fill' }, tank);
  var pumpG = el('g', { class: 'skim-unit' }, dock);
  el('rect', { x: 872, y: 160, width: 66, height: 46, rx: 6 }, pumpG);
  el('circle', { cx: 905, cy: 183, r: 13, class: 'skim-imp-ring' }, pumpG);
  var imp = el('path', { d: 'M905 171 V195 M893 183 H917', class: 'skim-imp' }, pumpG);
  var pumpLamp = el('circle', { cx: 930, cy: 168, r: 3.6, class: 'skim-lamp' }, pumpG);
  var hoseD = 'M' + (DOCKED_X + PORT[0]) + ' ' + (CY + PORT[1]) + ' C ' + (DOCKED_X + 12) + ' 214, ' + (DOCK_X - 10) + ' 196, 872 186';
  el('path', { d: 'M872 186 C 846 190, 830 206, 822 212', class: 'skim-hose' }, dock);
  var arm = el('path', { d: '', class: 'skim-hose skim-arm' }, dock);
  var flowPath = el('path', { d: hoseD + ' M905 160 V150', class: 'skim-flowpath' }, dock);
  var flowG = el('g', { class: 'skim-flow' }, dock);
  var flowDots = []; for (var fi = 0; fi < 9; fi++) flowDots.push(el('circle', { r: 3, cx: -20, cy: -20 }, flowG));
  var chg = el('g', { class: 'skim-unit' }, dock);
  el('rect', { x: 872, y: 330, width: 66, height: 46, rx: 6 }, chg);
  el('path', { d: 'M908 340 l-8 13 h10 l-6 13', class: 'skim-bolt' }, chg);
  var chgLamp = el('circle', { cx: 930, cy: 338, r: 3.6, class: 'skim-lamp' }, chg);
  var cable = el('path', { d: 'M872 352 C 840 352, ' + (DOCKED_X + 30) + ' 330, ' + (DOCKED_X - 4) + ' ' + (CY + 28), class: 'skim-cable' }, dock);
  // labels
  var labels = [[905, 98, 'l.tank'], [905, 222, 'l.pump'], [905, 392, 'l.charger'], [834, 300, 'l.tag'], [300, 492, 'l.area']].map(function (l) {
    var tx = el('text', { x: l[0], y: l[1], 'text-anchor': 'middle', class: 'skim-lbl' + (l[2] === 'l.area' ? ' skim-lbl--area' : '') }, svg); tx.__k = l[2]; return tx;
  });
  // debris pool (persistent elements, shown as needed)
  var debG = el('g', { class: 'skim-debris' }, svg), DEB = [];
  for (var di = 0; di < 26; di++) DEB.push({ e: el('path', { d: 'M-6 -3 l7 -4 l6 6 l-4 6 l-7 -1 z', class: 'skim-deb skim-deb--' + (di % 3) }, debG), on: false });
  // camera field of view, lateral-offset bracket, vessel
  var cone = el('path', { d: 'M56 0 L270 -90 L270 90 Z', class: 'skim-cone' }, svg);
  var offset = el('path', { d: '', class: 'skim-offset' }, svg);
  var boat = el('g', { class: 'skim-boat' }, svg);
  boat.innerHTML = '<g transform="scale(' + VS + ')">' + ART.vessel('skd') + '</g>';
  var rings = el('g', { class: 'skim-rings' }, svg);
  [0, 1, 2].forEach(function () { el('circle', { r: 10 }, rings); });
  var dockTxt = el('text', { x: 716, y: 194, 'text-anchor': 'middle', class: 'skim-chip' }, svg);
  stage.appendChild(svg);
  var beacon = boat.querySelector('[data-beacon]');
  var hosePathLen = 0;

  /* ---------------- state ---------------- */
  var S, R, playing = false, speed = 1, scn = 'auto', autoI = 0, raf = 0, last = 0, fade = 0, fadeTo = null;
  function reset(name, keepPlaying) {
    var p = SCN[name]; R = rng(name === 'both' ? 7 : name === 'charge' ? 19 : 31);
    S = { name: name, x: LANES[p.lane], y: 300, th: -Math.PI / 2, v: 0, b: p.b, w: p.w, mode: 'clean', mt: 0, simT: 0,
      bar: 1, needE: false, needC: false, tag: false, aligned: false, docked: false, pump: false, charging: false,
      exDone: false, chDone: false, arm: 0, tank: 0.18, wp: 0, why: '', dense: p.deb, al: null, ud: null, after: 0,
      err: 0, herr: 0, done: false, log: {} };
    // cleaning path: lanes out and back, with round turns; start on the scenario's lane, heading up
    S.path = buildLanes(); S.wp = nearestWp(S.x, S.y, -1);
    DEB.forEach(function (d) { d.on = false; d.cap = 0; d.e.style.opacity = 0; });
    for (var i = 0; i < p.deb; i++) spawn(DEB[i], true);
    fade = 0; fadeTo = null; svg.style.opacity = 1;
    render(); status();
    if (!keepPlaying) setPlaying(false);
  }
  function buildLanes() {
    var order = [0, 1, 2, 3, 4, 5, 4, 3, 2, 1], pts = [];
    order.forEach(function (li, k) {
      var x = LANES[li], up = k % 2 === 1, y0 = up ? YB : YT, y1 = up ? YT : YB;
      for (var s = 0; s <= 6; s++) pts.push([x, y0 + (y1 - y0) * s / 6]);
      var nx = LANES[order[(k + 1) % order.length]], cx = (x + nx) / 2, rr = Math.abs(nx - x) / 2, dir = nx > x ? 1 : -1;
      for (var a = 1; a < 8; a++) { var an = Math.PI * a / 8; pts.push([cx - dir * rr * Math.cos(an), y1 + (up ? -1 : 1) * rr * Math.sin(an) * 0.9]); }
    });
    return pts;
  }
  function nearestWp(x, y, dirY) {
    var best = 0, bd = 1e9;
    S.path.forEach(function (p, i) { var n = S.path[(i + 1) % S.path.length], ok = dirY === 0 || (n[1] - p[1]) * dirY > 0; var d = (p[0] - x) * (p[0] - x) + (p[1] - y) * (p[1] - y); if (ok && d < bd) { bd = d; best = i; } });
    return best;
  }
  function spawn(d, first) {
    for (var tries = 0; tries < 30; tries++) {
      var x = 70 + R() * 510, y = 96 + R() * 330;
      if (first || Math.hypot(x - S.x, y - S.y) > 170) break;
    }
    d.on = true; d.cap = 0; d.x = x; d.y = y; d.ph = R() * 6.3; d.a = R() * 360; d.fade = first ? 1 : 0;
  }

  /* ---------------- one fixed simulation step ---------------- */
  var DT = 1 / 120;
  function steer(tx, ty, vmax, wmax) {
    var want = Math.atan2(ty - S.y, tx - S.x), d = angDiff(S.th, want);
    S.th += clamp(d * 3.2, -wmax, wmax) * DT;
    var turnSlow = 1 - 0.55 * Math.min(1, Math.abs(d) / 1.2);
    S.v += clamp(vmax * turnSlow - S.v, -70 * DT, 50 * DT);
  }
  function move() { S.x += Math.cos(S.th) * S.v * DT; S.y += Math.sin(S.th) * S.v * DT; }
  function to(mode) { S.mode = mode; S.mt = 0; }
  function stepSim() {
    S.simT += DT; S.mt += DT;
    var drain = 0;
    switch (S.mode) {
      case 'clean': {
        S.bar = Math.min(1, S.bar + DT / 1.6);
        var P = S.path, tgt = P[S.wp];
        if (Math.hypot(tgt[0] - S.x, tgt[1] - S.y) < 34) { S.wp = (S.wp + 1) % P.length; tgt = P[S.wp]; }
        steer(tgt[0], tgt[1], 60, 1.5); move(); drain = DRAIN_CLEAN;
        collect();
        if (!S.done && S.after === 0 && (S.w >= RET_W || S.b <= RET_B)) {
          S.why = S.w >= RET_W && S.b <= RET_B ? 'both' : S.w >= RET_W ? 'w' : 'b';
          S.rt = [[Math.min(Math.max(S.x + 40, 470), 520), CY - 26], [600, CY - 26]]; S.ri = 0; to('return');
        }
        if (S.after > 0 && S.mt > 3.2) finishScenario();
        break;
      }
      case 'return': {
        S.bar = Math.max(0, S.bar - DT / 2.2);
        var w = S.rt[S.ri];
        if (S.ri === 0 && Math.hypot(w[0] - S.x, w[1] - S.y) < 40) { S.ri = 1; w = S.rt[1]; }
        steer(w[0], w[1], 52, 1.2); move(); drain = DRAIN_MOVE; collect();
        var dx = TAG[0] - S.x, dy = TAG[1] - S.y, bear = Math.abs(angDiff(S.th, Math.atan2(dy, dx)));
        if (S.ri === 1 && S.x > 560 && Math.hypot(dx, dy) < 280 && bear < 0.5) { S.tag = true; to('tag'); }
        break;
      }
      case 'tag': {                                  // pose estimate from the tag while still holding course
        S.bar = Math.max(0, S.bar - DT / 2.2);
        S.v += clamp(30 - S.v, -40 * DT, 40 * DT); move(); drain = DRAIN_MOVE;
        if (S.mt > 0.8) startAlign();
        break;
      }
      case 'align': {                                // precision approach on a smooth path onto the berth centreline
        var A = S.al, u = clamp(S.mt / A.T, 0, 1);
        var s = herm(0, 1, A.m0, 0, u), ds = dherm(0, 1, A.m0, 0, u) / A.T;
        var x = A.x0 + A.L * s, y = herm(A.y0, CY, A.k0 * A.L, 0, s), dy = dherm(A.y0, CY, A.k0 * A.L, 0, s);
        S.v = A.L * ds; S.th = Math.atan2(dy, A.L); S.x = x; S.y = y; drain = DRAIN_MOVE * 0.6;
        S.bar = Math.max(0, S.bar - DT / 2.2);
        if (u >= 1) { S.v = 0; to('confirm'); }
        break;
      }
      case 'confirm': {                              // aligned and stopped: retention engages, then docking is confirmed
        if (S.mt > 0.9) {
          S.docked = true; S.needE = S.w >= NEED_W; S.needC = S.b < NEED_B; S.exDone = !S.needE; S.chDone = !S.needC; to('service');
        }
        break;
      }
      case 'service': {
        // waste extraction: lower the suction arm, run the pump until the compartment is empty, stop, raise the arm
        if (S.needE && !S.exDone) {
          if (S.arm < 1) S.arm = Math.min(1, S.arm + DT / 0.6);
          else if (S.w > 0) { S.pump = true; var dw = Math.min(S.w, EXTRACT * DT); S.w -= dw; S.tank = Math.min(1, S.tank + dw * 0.004); }
          if (S.w <= 0 && S.pump) { S.w = 0; S.pump = false; S.exDone = true; S.log.pumpOff = S.simT; }
        } else if (S.arm > 0) S.arm = Math.max(0, S.arm - DT / 0.6);
        // charging: independent of the pump
        if (S.needC && !S.chDone) {
          if (S.mt > 0.3) { S.charging = true; S.b = Math.min(100, S.b + CHARGE * DT); }
          if (S.b >= 100) { S.charging = false; S.chDone = true; }
        }
        if (S.exDone && S.chDone && S.arm <= 0) to('ready');
        break;
      }
      case 'ready': if (S.mt > 1.0) { S.docked = false; S.ud = { x0: S.x }; to('undock'); } break;
      case 'undock': {
        // reverse out on the centreline with the barriers folded, turn on a small arc to face the pool, and only then
        // open the barriers (open barriers would sweep across the berth rails), then rejoin the nearest lane
        drain = DRAIN_MOVE;
        if (!S.ud.turn) {
          var u2 = clamp(S.mt / 2.6, 0, 1);
          S.x = S.ud.x0 - 110 * sm(u2); S.v = -1;
          if (u2 >= 1) { S.ud.turn = true; S.ud.t0 = S.mt; S.ud.x1 = S.x; S.ud.th0 = S.th; }
        } else {
          var u3 = clamp((S.mt - S.ud.t0) / 2.6, 0, 1), e3 = sm(u3);
          S.th = S.ud.th0 + Math.PI * e3; S.x = S.ud.x1 - 46 * e3; S.y = CY + 34 * Math.sin(Math.PI * e3); S.v = 18;
          if (u3 > 0.62) S.bar = Math.min(1, S.bar + DT / 1.2);
          if (u3 >= 1) { S.tag = false; S.aligned = false; S.v = 22; S.wp = nearestWp(LANES[LANES.length - 1], S.y, 0); S.after = 1; to('clean'); }
        }
        break;
      }
    }
    S.b = clamp(S.b - drain * DT, 0, 100);
    if (S.mode === 'align' || S.mode === 'confirm') { S.err = S.y - CY; S.herr = S.th; }
    S.aligned = S.mode === 'confirm' || S.mode === 'service' || S.mode === 'ready';
    // debris drift
    DEB.forEach(function (d) {
      if (!d.on) return;
      if (d.cap > 0) {
        d.cap += DT / 0.5;
        var c = Math.cos(S.th), sn = Math.sin(S.th), ix = S.x + c * 40 * VS, iy = S.y + sn * 40 * VS;
        d.x += (ix - d.x) * Math.min(1, DT * 9); d.y += (iy - d.y) * Math.min(1, DT * 9);
        if (d.cap >= 1) { d.on = false; S.w = Math.min(100, S.w + PICK); if (S.mode === 'clean' || S.mode === 'return') later(d); }
      } else { d.x += Math.sin(S.simT * 0.4 + d.ph) * 3 * DT; d.y += Math.cos(S.simT * 0.33 + d.ph) * 2.4 * DT; d.fade = Math.min(1, d.fade + DT / 0.8); }
    });
  }
  function later(d) { d.respawnAt = S.simT + 2 + R() * 2; }
  function collect() {
    if (S.bar < 0.85) return;
    var c = Math.cos(S.th), sn = Math.sin(S.th);
    DEB.forEach(function (d) {
      if (!d.on || d.cap > 0) return;
      var lx = (d.x - S.x) * c + (d.y - S.y) * sn, ly = -(d.x - S.x) * sn + (d.y - S.y) * c;
      if (lx > 38 * VS && lx < 118 * VS && Math.abs(ly) < (24 + (lx / VS - 46) * 0.62) * VS) d.cap = 0.001;
    });
    DEB.forEach(function (d) { if (!d.on && d.respawnAt && S.simT > d.respawnAt && DEB.filter(function (q) { return q.on; }).length < S.dense) { d.respawnAt = 0; spawn(d, false); } });
  }
  function herm(p0, p1, m0, m1, u) { var u2 = u * u, u3 = u2 * u; return (2 * u3 - 3 * u2 + 1) * p0 + (u3 - 2 * u2 + u) * m0 + (-2 * u3 + 3 * u2) * p1 + (u3 - u2) * m1; }
  function dherm(p0, p1, m0, m1, u) { var u2 = u * u; return (6 * u2 - 6 * u) * p0 + (3 * u2 - 4 * u + 1) * m0 + (-6 * u2 + 6 * u) * p1 + (3 * u2 - 2 * u) * m1; }
  function startAlign() {
    var L = DOCKED_X - S.x, T = 6.4;
    S.al = { x0: S.x, y0: S.y, L: L, T: T, k0: Math.tan(S.th), m0: Math.min(2.2, S.v * T / L) };
    to('align');
  }
  function finishScenario() {
    if (scn === 'auto') { fadeTo = AUTO[(autoI = (autoI + 1) % AUTO.length)]; fade = 0.001; return; }
    S.done = true; S.mode = 'done'; setPlaying(false);
  }

  /* ---------------- drawing ---------------- */
  // phones: a closer, square view that follows the vessel (smoothly), so the hull, barriers and dock stay legible
  var camX = -1;
  function camera() {
    var narrow = stage.clientWidth > 0 && stage.clientWidth < 600;
    box.classList.toggle('is-narrow', narrow);
    if (!narrow) { if (camX !== -1) { camX = -1; svg.setAttribute('viewBox', '0 0 960 520'); } return; }
    var near = S.mode !== 'clean' && S.mode !== 'done' ? 150 : 0;           // approaching or docked: keep the station in view
    var want = clamp(S.x - 250 + near, 0, 960 - 520);
    camX = camX < 0 ? want : camX + (want - camX) * 0.08;
    svg.setAttribute('viewBox', r1(camX) + ' 0 520 520');
  }
  function render() {
    camera();
    var deg = S.th * 180 / Math.PI;
    boat.setAttribute('transform', 'translate(' + r1(S.x) + ' ' + r1(S.y) + ') rotate(' + r1(deg) + ')');
    ART.barriers(boat, S.bar); ART.fill(boat, S.w / 100);
    beacon.style.opacity = S.mode === 'clean' || S.mode === 'return' ? (Math.sin(S.simT * 6) > 0 ? 1 : .3) : 1;
    DEB.forEach(function (d) {
      var vis = d.on ? (d.cap > 0 ? 1 - d.cap : d.fade) : 0;
      d.e.style.opacity = r1(vis);
      if (d.on) d.e.setAttribute('transform', 'translate(' + r1(d.x) + ' ' + r1(d.y) + ') rotate(' + r1(d.a + S.simT * 6) + ') scale(' + r1(1 - (d.cap > 0 ? d.cap * 0.6 : 0)) + ')');
    });
    var tagOn = S.tag;
    cone.setAttribute('transform', 'translate(' + r1(S.x) + ' ' + r1(S.y) + ') rotate(' + r1(deg) + ')');
    cone.style.opacity = (S.mode === 'return' && S.ri === 1) || S.mode === 'tag' || S.mode === 'align' ? 1 : 0;
    box.classList.toggle('is-tag', tagOn);
    tagBox.style.opacity = tagOn ? 1 : 0; axes.style.opacity = tagOn ? 1 : 0; centre.style.opacity = tagOn ? 1 : 0;
    var al = S.mode === 'align' || S.mode === 'tag';
    offset.setAttribute('d', 'M' + r1(S.x) + ' ' + r1(S.y) + ' V' + CY + ' m-6 0 h12');
    offset.style.opacity = al && Math.abs(S.y - CY) > 0.6 ? 1 : 0;
    berth.classList.toggle('is-ok', S.docked); mag.classList.toggle('is-on', S.docked);
    pad.style.opacity = S.charging ? .9 : .35;
    // suction arm and flow
    var ax = DOCKED_X + PORT[0], ay = CY + PORT[1];
    var ex = 822 + (ax - 822) * S.arm, ey = 212 + (ay - 212) * S.arm;
    arm.setAttribute('d', 'M822 212 L' + r1(ex) + ' ' + r1(ey)); arm.style.opacity = S.arm > 0 ? 1 : 0;
    if (!hosePathLen) hosePathLen = flowPath.getTotalLength();
    flowDots.forEach(function (c, i) {
      if (!S.pump) { c.style.opacity = 0; return; }
      var u = ((S.simT * 0.9) + i / flowDots.length) % 1, p = flowPath.getPointAtLength(u * hosePathLen);
      c.setAttribute('cx', r1(p.x)); c.setAttribute('cy', r1(p.y)); c.style.opacity = 1;
    });
    imp.setAttribute('transform', 'rotate(' + (S.pump ? r1(S.simT * 420 % 360) : 0) + ' 905 183)');
    pumpLamp.classList.toggle('is-on', S.pump); chgLamp.classList.toggle('is-on', S.charging);
    tankFill.setAttribute('height', r1(38 * S.tank)); tankFill.setAttribute('y', r1(146 - 38 * S.tank));
    cable.classList.toggle('is-on', S.charging); cable.style.strokeDashoffset = r1(-(S.simT * 22) % 10);
    Array.prototype.forEach.call(rings.children, function (c, i) {
      var k = ((S.simT * 0.8) + i / 3) % 1;
      c.setAttribute('cx', r1(S.x - 8 * VS)); c.setAttribute('cy', r1(S.y)); c.setAttribute('r', r1(10 + k * 34));
      c.style.opacity = S.charging ? r1(0.8 * (1 - k)) : 0;
    });
    dockTxt.textContent = S.docked ? t(K('chip.docked')) : S.mode === 'confirm' ? t(K('chip.confirm')) : S.mode === 'align' ? t(K('chip.align')) : S.mode === 'tag' ? t(K('chip.tag')) : '';
    dockTxt.setAttribute('class', 'skim-chip' + (S.docked ? ' is-ok' : ''));
  }

  /* ---------------- status panel ---------------- */
  var STEPS = ['clean', 'return', 'tag', 'align', 'docked', 'service', 'ready', 'undock'];
  var stepEls = $$('[data-step]'), narr = $('[data-narr]');
  var V = {}; ['mode', 'bat', 'batS', 'waste', 'wasteS', 'tag', 'tagS', 'align', 'dock', 'pump', 'pumpS', 'chg', 'chgS'].forEach(function (k) { V[k] = $('[data-v="' + k + '"]'); });
  var batBar = $('[data-bar="bat"]'), wasteBar = $('[data-bar="waste"]'), gOff = $('[data-g="off"]'), gHead = $('[data-g="head"]');
  var lamps = { tag: $('[data-lamp="tag"]'), dock: $('[data-lamp="dock"]'), pump: $('[data-lamp="pump"]'), chg: $('[data-lamp="chg"]') };
  function stepOf() {
    return { clean: 'clean', return: 'return', tag: 'tag', align: 'align', confirm: 'align', service: 'service', ready: 'ready', undock: 'undock' }[S.mode] || 'clean';
  }
  function txt(e, k, p) { var v = t(K(k), p); if (e && e.textContent !== v) e.textContent = v; }
  var lastNarr = '';
  function status() {
    var st = stepOf(), si = STEPS.indexOf(st);
    // current step highlighted; steps already passed in this cycle marked; after undocking the cycle starts again
    stepEls.forEach(function (e) {
      var id = e.getAttribute('data-step'), i = STEPS.indexOf(id);
      var cur = S.mode !== 'done' && (id === st || (id === 'docked' && S.docked && st === 'service'));
      var past = S.mode === 'done' || (S.after ? i > 0 : i < si) || (id === 'docked' && st === 'ready');
      e.classList.toggle('is-cur', cur); e.classList.toggle('is-past', past && !cur);
    });
    var mode = S.mode === 'done' ? 'm.done' : S.mode === 'clean' && S.after ? 'm.resume' : 'm.' + S.mode;
    txt(V.mode, mode);
    V.bat.textContent = AG.num(Math.round(S.b)) + '%'; batBar.style.width = r1(S.b) + '%';
    txt(V.batS, S.charging ? 's.charging' : S.docked && S.chDone && S.needC ? 's.full' : S.docked || S.mode === 'confirm' || S.mode === 'ready' ? 's.idle' : 's.discharging');
    V.waste.textContent = AG.num(Math.round(S.w)) + '%'; wasteBar.style.height = r1(S.w) + '%';
    txt(V.wasteS, S.pump ? 's.emptying' : S.w <= 0.5 ? 's.empty' : S.mode === 'clean' || S.mode === 'return' ? 's.filling' : 's.holding');
    var tagState = S.tag ? (S.mode === 'tag' ? 'tag.est' : 'tag.on') : 'tag.off';
    txt(V.tag, tagState); lamps.tag.className = 'lamp' + (S.tag ? ' is-on' : '');
    var alState = S.mode === 'align' ? 'al.active' : S.aligned ? 'al.done' : S.mode === 'tag' ? 'al.wait' : 'al.idle';
    txt(V.align, alState);
    var off = clamp((S.mode === 'align' || S.mode === 'tag' ? (S.y - CY) : S.aligned ? 0 : 0) / 30, -1, 1), hd = clamp((S.mode === 'align' || S.mode === 'tag' ? S.th : 0) / 0.35, -1, 1);
    gOff.style.transform = 'translateX(' + r1(off * 46) + '%)'; gHead.style.transform = 'rotate(' + r1(hd * 40) + 'deg)';
    txt(V.dock, S.docked ? 'd.yes' : S.mode === 'confirm' ? 'd.confirming' : 'd.no'); lamps.dock.className = 'lamp' + (S.docked ? ' is-on' : '');
    txt(V.pump, S.pump ? 'p.on' : 'p.off'); lamps.pump.className = 'lamp' + (S.pump ? ' is-on' : '');
    txt(V.pumpS, S.pump ? 'p.why' : S.docked && !S.needE ? 'p.notneeded' : S.docked && S.exDone ? 'p.done' : S.docked ? 'p.arm' : 'p.locked');
    txt(V.chg, S.charging ? 'c.on' : S.docked && S.needC && S.chDone ? 'c.done' : 'c.off'); lamps.chg.className = 'lamp' + (S.charging ? ' is-on' : '');
    txt(V.chgS, S.charging ? (S.exDone && S.needE ? 'c.after' : 'c.why') : S.docked && !S.needC ? 'c.notneeded' : S.docked ? 'c.done.s' : 'c.locked');
    // one plain sentence for what is happening now (read out politely, only when it changes)
    var n = S.mode === 'done' ? 'n.done' : S.mode === 'clean' ? (S.after ? 'n.resume' : 'n.clean') : S.mode === 'return' ? 'n.return.' + S.why :
      S.mode === 'tag' ? 'n.tag' : S.mode === 'align' ? 'n.align' : S.mode === 'confirm' ? 'n.confirm' :
      S.mode === 'service' ? (S.needE && S.needC ? (S.exDone ? (S.chDone ? 'n.svcend' : 'n.pumpdone') : 'n.both') :   // what this visit needs, not what has started yet
        S.needC ? (S.chDone ? 'n.svcend' : 'n.charge') : S.needE ? (S.exDone ? 'n.svcend' : 'n.extract') : 'n.svcend') :
      S.mode === 'ready' ? 'n.ready' : 'n.undock';
    if (n !== lastNarr) { lastNarr = n; narr.textContent = t(K(n)); }
    box.setAttribute('data-mode', S.mode); box.setAttribute('data-tag', S.tag ? 'on' : 'off'); box.setAttribute('data-align', alState);
    box.setAttribute('data-docked', S.docked ? 'yes' : 'no'); box.setAttribute('data-pump', S.pump ? 'on' : 'off');
    box.setAttribute('data-charge', S.charging ? 'on' : S.needC && S.chDone && S.docked ? 'done' : 'off'); box.setAttribute('data-scn', S.name);
    labels.forEach(function (l) { var v = t(K(l.__k)); if (l.textContent !== v) l.textContent = v; });
  }

  /* ---------------- loop and controls ---------------- */
  function frame(now) {
    raf = 0;
    var dt = last ? Math.min(0.05, (now - last) / 1000) : 1 / 60; last = now;
    if (fade > 0) {                                    // auto mode: a short, labelled cross-fade to the next scenario
      fade += dt / 0.45;
      svg.style.opacity = r1(Math.max(0, fade < 1 ? 1 - fade : fade - 1));
      if (fade >= 1 && fadeTo) { var nx = fadeTo; fadeTo = null; reset(nx, true); fade = 1.001; narr.textContent = t(K('n.next.' + nx)); lastNarr = 'next'; }
      if (fade >= 2) { fade = 0; svg.style.opacity = 1; }
    } else {
      var n = Math.round(dt * speed / DT);
      for (var i = 0; i < n && S.mode !== 'done'; i++) stepSim();
      render(); status();
    }
    if (playing) raf = requestAnimationFrame(frame);
  }
  var playBtn = $('[data-s-play]'), replayBtn = $('[data-s-replay]');
  function setPlaying(on) {
    playing = on; last = 0;
    if (on && !raf) raf = requestAnimationFrame(frame);
    if (!on && raf) { cancelAnimationFrame(raf); raf = 0; }
    $('.btn__label', playBtn).textContent = t(K(on ? 'pause' : 'play'));
    box.classList.toggle('is-playing', on);
  }
  function start(name) { scn = name; autoI = 0; reset(name === 'auto' ? AUTO[0] : name); setPlaying(true); }
  function radio(btns, attr, set) {
    btns.forEach(function (b, i) {
      b.addEventListener('click', function () { set(b.getAttribute(attr)); });
      b.addEventListener('keydown', function (e) {
        var d = e.key === 'ArrowRight' || e.key === 'ArrowDown' ? 1 : e.key === 'ArrowLeft' || e.key === 'ArrowUp' ? -1 : 0;
        if (!d) return; e.preventDefault(); var nb = btns[(i + d + btns.length) % btns.length]; set(nb.getAttribute(attr)); nb.focus();
      });
    });
  }
  var scnBtns = $$('[data-scn-b]'), spdBtns = $$('[data-spd]');
  function mark(btns, attr, v) { btns.forEach(function (b) { var on = b.getAttribute(attr) === String(v); b.setAttribute('aria-checked', String(on)); b.tabIndex = on ? 0 : -1; }); }
  radio(scnBtns, 'data-scn-b', function (v) { mark(scnBtns, 'data-scn-b', v); start(v); });
  radio(spdBtns, 'data-spd', function (v) { speed = +v; mark(spdBtns, 'data-spd', v); });
  playBtn.addEventListener('click', function () { if (playing) setPlaying(false); else { if (S.mode === 'done') start(scn); else setPlaying(true); } });
  replayBtn.addEventListener('click', function () { start(scn); });

  // reduced motion: no autoplay; show the most telling still (docked, servicing) and let the visitor press Play
  function still(name) {
    reset(name);
    var guard = 0; while (!(S.mode === 'service' && (S.pump || S.charging) && S.mt > 1.2) && guard++ < 120 * 90) stepSim();
    render(); status();
  }
  mark(scnBtns, 'data-scn-b', 'auto'); mark(spdBtns, 'data-spd', '1');
  if (RM.matches) still('both'); else reset('both');
  if (!RM.matches && 'IntersectionObserver' in window) {
    var seen = false, held = false;
    new IntersectionObserver(function (es) {
      var vis = es[0].isIntersecting;
      if (vis && !seen) { seen = true; start('auto'); }
      else if (vis && held) { held = false; setPlaying(true); }
      else if (!vis && playing) { setPlaying(false); held = true; }
    }, { threshold: 0.3 }).observe(stage);
  }
  document.addEventListener('ag:lang', function () { lastNarr = ''; status(); render(); svg.setAttribute('aria-label', t(K('title'))); $('.btn__label', playBtn).textContent = t(K(playing ? 'pause' : 'play')); });
  // test hook on the element (not global): read the state, and run faster than the visible speed options
  box.__skim = { snap: function () { return { mode: S.mode, tag: S.tag, aligned: S.aligned, docked: S.docked, pump: S.pump, charging: S.charging, b: S.b, w: S.w, needE: S.needE, needC: S.needC, exDone: S.exDone, chDone: S.chDone, name: S.name, after: S.after, x: S.x, y: S.y, th: S.th, arm: S.arm }; },
    speed: function (v) { speed = v; }, start: start };
})();
