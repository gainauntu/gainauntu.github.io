/* Auntu Gain: greeting intro, liquid morph.
   Loaded only when the full greeting plays. One set of particles carries all fifteen greetings:
   - each word is drawn once into an offscreen canvas with its own loaded font (the browser shapes Arabic,
     Devanagari, Bengali and Thai), and its ink is sampled on a hexagonal grid sized so every word uses
     about the same number of points;
   - particles keep their identity from word to word; each transition pairs them with the next word's points
     by position (columns from left to right, then top to bottom inside a column), so neighbours stay neighbours
     and nothing crosses the whole word;
   - each particle travels on a smooth arc with a soft swirl, starts a little after its left-hand neighbours
     and follows that path on a damped spring, so one transition flows into the next without a stop;
   - WebGL adds the particles up as soft round splats into a density field and draws its outline at a fixed
     level: close particles merge like liquid, separating ones pinch off into droplets, and a settled word
     resolves into the glyph shape.
   Returns null when WebGL is missing; calls onFail(i) (after cleaning up) when the GPU context is lost or
   the first frames are too slow, so the CSS sequence can take over at word i. */
(function () {
  'use strict';
  // each particle: position, peak weight, splat size (6 sigma, in device pixels)
  var SPLAT_VS = 'attribute vec4 a;uniform vec2 r;varying float w;' +
    'void main(){vec2 c=a.xy/r*2.0-1.0;gl_Position=vec4(c.x,-c.y,0.0,1.0);gl_PointSize=a.w;w=a.z;}';
  var SPLAT_FS = 'precision mediump float;varying float w;' +
    'void main(){vec2 d=gl_PointCoord-0.5;gl_FragColor=vec4(exp(-18.0*dot(d,d))*w);}';
  var QUAD_VS = 'attribute vec2 p;varying vec2 u;void main(){u=p*0.5+0.5;gl_Position=vec4(p,0.0,1.0);}';
  var QUAD_FS = function (deriv) {
    return (deriv ? '#extension GL_OES_standard_derivatives : enable\n' : '') +
      'precision mediump float;uniform sampler2D t;uniform vec3 c;uniform float h;uniform float b;varying vec2 u;' +
      'void main(){float d=texture2D(t,u).r;float f=' + (deriv ? 'max(fwidth(d)*0.8,0.004)' : 'b') + ';' +
      'float a=smoothstep(h-f,h+f,d);gl_FragColor=vec4(c*a,a);}';
  };
  var LEVEL = 0.5;          // outline level of the density field; a settled interior adds up to about 1
  var SIG = 0.62;           // splat radius (sigma) in grid steps
  var KERNEL = 0.866 / (2 * Math.PI * SIG * SIG);   // interior of a hexagonal grid sums to 1
  var SWELL = 0.045;        // extra splat radius of a particle in flight, in em: neighbours that drift apart stay joined

  function smoother(t) { return t * t * t * (t * (t * 6 - 15) + 10); }
  function clamp01(t) { return t < 0 ? 0 : t > 1 ? 1 : t; }

  function start(o) {
    var words = o.words, n = words.length, intro = o.intro, line = o.line, mask = o.mask, dot = o.dot;
    var hc = navigator.hardwareConcurrency || 4;
    if (hc <= 2) return null;
    var canvas = document.createElement('canvas'), gl = null;
    try { gl = canvas.getContext('webgl', { alpha: true, premultipliedAlpha: true, antialias: false, depth: false, stencil: false, powerPreference: 'high-performance' }); } catch (e) { gl = null; }
    if (!gl) return null;

    /* ---- geometry: the canvas covers the word slot plus a margin for the swirl and the dot ---- */
    intro.classList.add('is-glw');
    var LR = line.getBoundingClientRect(), MR = mask.getBoundingClientRect(), DR = dot.getBoundingClientRect();
    var em = parseFloat(getComputedStyle(line).fontSize) || 40;
    var padX = Math.ceil(em * 0.9), padY = Math.ceil(em * 0.62);
    var CL = MR.left - padX, CT = MR.top - padY;
    var W = Math.ceil(MR.width + 2 * padX), H = Math.ceil(MR.height + 2 * padY);
    var small = Math.min(innerWidth, innerHeight) < 600;
    var dpr = Math.min(window.devicePixelRatio || 1, 2);
    canvas.className = 'intro__gl'; canvas.setAttribute('aria-hidden', 'true');
    canvas.style.cssText = 'left:' + (CL - LR.left) + 'px;top:' + (CT - LR.top) + 'px;width:' + W + 'px;height:' + H + 'px';
    var CW = Math.round(W * dpr), CH = Math.round(H * dpr);
    canvas.width = CW; canvas.height = CH;
    // particle budget follows the type size (ink area grows with its square), less on small or modest devices
    var N = Math.round(em * em * 1.3 * (small || hc <= 4 ? 0.8 : 1));
    N = Math.max(700, Math.min(3400, N));
    var dotX = DR.left + DR.width / 2 - CL, dotY = DR.top + DR.height / 2 - CT;

    /* ---- per-word font, position and baseline, read once from the laid-out (hidden) spans ---- */
    var meta = words.map(function (w) {
      var cs = getComputedStyle(w), r = w.getBoundingClientRect();
      var p = document.createElement('span'); p.style.cssText = 'display:inline-block;width:0;height:0;vertical-align:baseline';
      w.appendChild(p); var base = p.getBoundingClientRect().top; w.removeChild(p);
      return { text: w.textContent, font: cs.fontStyle + ' ' + cs.fontWeight + ' ' + cs.fontSize + ' ' + cs.fontFamily, ls: cs.letterSpacing,
        dir: cs.direction === 'rtl' ? 'rtl' : 'ltr', x: r.left - CL, y: base - CT };
    });

    /* ---- GL resources ---- */
    function sh(type, src) { var s = gl.createShader(type); gl.shaderSource(s, src); gl.compileShader(s); return s; }
    function prog(vs, fs) {
      var p = gl.createProgram(); gl.attachShader(p, sh(gl.VERTEX_SHADER, vs)); gl.attachShader(p, sh(gl.FRAGMENT_SHADER, fs)); gl.linkProgram(p);
      return gl.getProgramParameter(p, gl.LINK_STATUS) ? p : null;
    }
    var deriv = !!gl.getExtension('OES_standard_derivatives');
    var pSplat = prog(SPLAT_VS, SPLAT_FS), pQuad = prog(QUAD_VS, QUAD_FS(deriv));
    if (!pSplat || !pQuad) { cleanupEarly(); return null; }
    var tex = gl.createTexture(), fbo = gl.createFramebuffer(), ok = false;
    gl.bindTexture(gl.TEXTURE_2D, tex);
    gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MIN_FILTER, gl.NEAREST); gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MAG_FILTER, gl.NEAREST);
    gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_WRAP_S, gl.CLAMP_TO_EDGE); gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_WRAP_T, gl.CLAMP_TO_EDGE);
    gl.bindFramebuffer(gl.FRAMEBUFFER, fbo);
    var hf = gl.getExtension('OES_texture_half_float');
    if (hf) {                         // a half-float field keeps the faint edges of each splat
      gl.getExtension('EXT_color_buffer_half_float');
      gl.texImage2D(gl.TEXTURE_2D, 0, gl.RGBA, CW, CH, 0, gl.RGBA, hf.HALF_FLOAT_OES, null);
      gl.framebufferTexture2D(gl.FRAMEBUFFER, gl.COLOR_ATTACHMENT0, gl.TEXTURE_2D, tex, 0);
      ok = gl.checkFramebufferStatus(gl.FRAMEBUFFER) === gl.FRAMEBUFFER_COMPLETE;
    }
    if (!ok) {
      gl.texImage2D(gl.TEXTURE_2D, 0, gl.RGBA, CW, CH, 0, gl.RGBA, gl.UNSIGNED_BYTE, null);
      gl.framebufferTexture2D(gl.FRAMEBUFFER, gl.COLOR_ATTACHMENT0, gl.TEXTURE_2D, tex, 0);
      ok = gl.checkFramebufferStatus(gl.FRAMEBUFFER) === gl.FRAMEBUFFER_COMPLETE;
    }
    if (!ok) { cleanupEarly(); return null; }
    gl.bindFramebuffer(gl.FRAMEBUFFER, null);
    var maxPt = gl.getParameter(gl.ALIASED_POINT_SIZE_RANGE)[1] || 64;
    var vbo = gl.createBuffer(), qbo = gl.createBuffer();
    gl.bindBuffer(gl.ARRAY_BUFFER, qbo); gl.bufferData(gl.ARRAY_BUFFER, new Float32Array([-1, -1, 1, -1, -1, 1, 1, 1]), gl.STATIC_DRAW);
    var vdata = new Float32Array(N * 4);
    gl.bindBuffer(gl.ARRAY_BUFFER, vbo); gl.bufferData(gl.ARRAY_BUFFER, vdata.byteLength, gl.DYNAMIC_DRAW);
    var aSplat = gl.getAttribLocation(pSplat, 'a'), aQuad = gl.getAttribLocation(pQuad, 'p');
    var uR = gl.getUniformLocation(pSplat, 'r');
    var uT = gl.getUniformLocation(pQuad, 't'), uC = gl.getUniformLocation(pQuad, 'c'), uH = gl.getUniformLocation(pQuad, 'h'), uB = gl.getUniformLocation(pQuad, 'b');
    var col = (getComputedStyle(intro).color.match(/[\d.]+/g) || [238, 233, 223]).slice(0, 3).map(function (v) { return v / 255; });
    line.appendChild(canvas);
    function cleanupEarly() { intro.classList.remove('is-glw'); var x = gl.getExtension('WEBGL_lose_context'); if (x) x.loseContext(); }

    /* ---- word shapes: raster once, sample the ink on a hexagonal grid sized to about N points ---- */
    var RS = 2, RW = Math.ceil(W * RS), RH = Math.ceil(H * RS);
    var rc = document.createElement('canvas'); rc.width = RW; rc.height = RH;
    var rx = rc.getContext('2d', { willReadFrequently: true });
    var shapes = new Array(n);
    function rnd(seed) { var s = seed >>> 0 || 1; return function () { s ^= s << 13; s ^= s >>> 17; s ^= s << 5; return (s >>> 0) / 4294967296; }; }
    function shape(i) {
      if (shapes[i]) return shapes[i];
      var m = meta[i];
      rx.setTransform(1, 0, 0, 1, 0, 0); rx.clearRect(0, 0, RW, RH); rx.setTransform(RS, 0, 0, RS, 0, 0);
      rx.font = m.font; rx.direction = m.dir; rx.textAlign = 'left'; rx.textBaseline = 'alphabetic'; rx.fillStyle = '#000';
      if ('letterSpacing' in rx && m.ls && m.ls !== 'normal') rx.letterSpacing = m.ls;
      rx.fillText(m.text, m.x, m.y);
      var d = rx.getImageData(0, 0, RW, RH).data, ink = 0;
      for (var q = 3; q < d.length; q += 4) if (d[q] > 127) ink++;
      ink /= RS * RS;
      if (!ink) return null;
      var s = Math.sqrt(ink / (0.866 * N)), pts = null, R = rnd(i * 7919 + 17);
      var sample = function (s) {
        var out = [], dy = s * 0.866, r = 0, jr = rnd(i * 104729 + 3);
        for (var y = s * 0.5; y < H; y += dy, r++) {
          for (var x = (r & 1 ? s * 0.5 : 0) + s * 0.25; x < W; x += s) {
            var jx = x + (jr() - 0.5) * s * 0.24, jy = y + (jr() - 0.5) * s * 0.24;
            var px = Math.round(jx * RS), py = Math.round(jy * RS);
            if (px >= 0 && py >= 0 && px < RW && py < RH && d[(py * RW + px) * 4 + 3] > 127) out.push(jx, jy);
          }
        }
        return out;
      };
      for (var it = 0; it < 6; it++) {
        pts = sample(s);
        var M = pts.length / 2;
        if (M <= N && M >= N * 0.94) break;
        s *= Math.sqrt(M / (N * 0.97));
      }
      while (pts.length / 2 > N) { s *= 1.015; pts = sample(s); }
      var M2 = pts.length / 2, X = new Float32Array(N), Y = new Float32Array(N), A = new Float32Array(N);
      for (var k = 0; k < N; k++) {
        if (k < M2) { X[k] = pts[2 * k]; Y[k] = pts[2 * k + 1]; A[k] = 1; }
        else { var c = Math.floor(R() * M2); X[k] = pts[2 * c]; Y[k] = pts[2 * c + 1]; A[k] = 0; }   // spares rest inside the ink, weightless
      }
      return (shapes[i] = { x: X, y: Y, a: A, sig: s * SIG });
    }

    /* ---- pairing: columns of equal count from left to right, then by height inside each column ---- */
    var SLAB = 28, idS = new Uint32Array(N), idT = new Uint32Array(N);
    function pair(sx, sy, tx, ty, out) {
      var k;
      for (k = 0; k < N; k++) { idS[k] = k; idT[k] = k; }
      idS.sort(function (a, b) { return sx[a] - sx[b]; }); idT.sort(function (a, b) { return tx[a] - tx[b]; });
      for (var j = 0; j < N; j += SLAB) {
        var e = Math.min(N, j + SLAB);
        idS.subarray(j, e).sort(function (a, b) { return sy[a] - sy[b]; }); idT.subarray(j, e).sort(function (a, b) { return ty[a] - ty[b]; });
        for (k = j; k < e; k++) out[idS[k]] = idT[k];
      }
    }

    /* ---- particle state (allocated once) ---- */
    var px = new Float32Array(N), py = new Float32Array(N), vx = new Float32Array(N), vy = new Float32Array(N);
    var ax = new Float32Array(N), ay = new Float32Array(N), aw = new Float32Array(N);       // where the current move starts
    var bx = new Float32Array(N), by = new Float32Array(N), bw = new Float32Array(N);       // where it ends
    var nx = new Float32Array(N), ny = new Float32Array(N), nw = new Float32Array(N);       // next word, prepared ahead
    var dl = new Float32Array(N), cv = new Float32Array(N), map = new Uint32Array(N);
    var R0 = rnd(911);
    for (var k = 0; k < N; k++) {
      var an = R0() * 6.2832, rr = Math.sqrt(R0()) * em * 0.07;
      px[k] = ax[k] = dotX + Math.cos(an) * rr; py[k] = ay[k] = dotY + Math.sin(an) * rr; aw[k] = 0;
    }
    var prepared = -1;
    function prepare(i) {             // pair the particles' current homes (bx, by) with word i's points
      if (prepared >= i) return true;
      var s = shape(i); if (!s) return false;
      if (i === 0) for (var k = 0; k < N; k++) map[k] = k;   // out of the dot: every particle starts at the same place
      else pair(bx, by, s.x, s.y, map);
      for (var q = 0; q < N; q++) { nx[q] = s.x[map[q]]; ny[q] = s.y[map[q]]; nw[q] = s.a[map[q]]; }
      prepared = i; return true;
    }

    /* ---- timeline (ms): pour out of the dot, then fourteen morphs that slowly quicken, then a calm last hold ---- */
    var EMERGE = 680, HOLD0 = 150, HOLD1 = 90, MOR0 = 320, MOR1 = 200, LAST_HOLD = 480;
    var formAt = [EMERGE], holdEnd = [], mdur = [];
    for (var i = 0; i < n - 1; i++) {
      var f = Math.pow(n > 2 ? i / (n - 2) : 0, 0.85);
      holdEnd[i] = formAt[i] + (HOLD0 + (HOLD1 - HOLD0) * f);
      mdur[i] = MOR0 + (MOR1 - MOR0) * f;
      formAt[i + 1] = holdEnd[i] + mdur[i];
    }
    var END = formAt[n - 1] + LAST_HOLD;
    var stats = window.__agMorphStats || null;
    if (stats) { stats.mode = 'gl'; stats.n = N; stats.dpr = dpr; stats.frames = []; stats.formed = []; stats.end = END; }

    var T = 0, last = 0, raf = 0, seg = -2, formed = -1, doneCalled = false, dead = false, sigA = 0, sigB = 0;
    var slowN = 0, frameN = 0, timers = [];
    function setMove(fromW) {    // copy the current homes to the start, the prepared word to the end
      for (var k = 0; k < N; k++) {
        ax[k] = bx[k]; ay[k] = by[k]; aw[k] = bw[k];
        bx[k] = nx[k]; by[k] = ny[k]; bw[k] = nw[k];
      }
      if (fromW < 0) for (var q = 0; q < N; q++) { ax[q] = px[q]; ay[q] = py[q]; aw[q] = 0; }
      var lo = 1e9, hi = -1e9;
      for (var j = 0; j < N; j++) { var m = (ax[j] + bx[j]) * 0.5; if (m < lo) lo = m; if (m > hi) hi = m; }
      var span = Math.max(1, hi - lo);
      var ofs = fromW * 1.7;
      for (var z = 0; z < N; z++) {
        dl[z] = ((ax[z] + bx[z]) * 0.5 - lo) / span;   // a gentle wave from left to right
        cv[z] = 0.2 * Math.sin(ax[z] * 0.035 + ay[z] * 0.05 + ofs);   // arcs vary smoothly across the word, so neighbours curve together
      }
    }
    // before the first word: the homes are "nowhere"; prepare word 0 from the dot positions
    for (var z0 = 0; z0 < N; z0++) { bx[z0] = px[z0]; by[z0] = py[z0]; bw[z0] = 0; }
    if (!prepare(0)) { stop(); return null; }
    sigB = shape(0).sig; sigA = sigB;
    setMove(-1);

    function frame(now) {
      if (dead) return;
      raf = requestAnimationFrame(frame);
      var dt = last ? Math.min(50, now - last) : 16.7; last = now; T += dt;
      frameN++;
      if (stats) stats.frames.push(dt);
      // too slow for liquid: hand over to the CSS sequence early, before most of it has played
      if (frameN > 4 && frameN < 24 && dt > 34) slowN++;
      if (frameN === 24 && slowN > 10) return fail(Math.max(0, formed + 1));
      // where are we on the timeline?
      var g = 0, mov = false, s = -1;
      if (T < EMERGE) { s = -1; g = T / EMERGE; mov = true; }
      else {
        var i = formed < 0 ? 0 : formed;
        while (i < n - 1 && T >= formAt[i + 1]) i++;
        if (i !== formed) {         // a word has formed
          formed = i; sigA = sigB;
          if (stats) stats.formed.push([meta[i].text, Math.round(T)]);
          if (o.onWord) o.onWord(i);
          if (i < n - 1) timers.push(setTimeout(function () { if (!dead) prepare(formed + 1); }, 0));
        }
        if (i < n - 1 && T >= holdEnd[i]) {
          s = i; g = (T - holdEnd[i]) / mdur[i]; mov = true;
        }
        if (!doneCalled && T >= END) { doneCalled = true; if (o.onDone) o.onDone(); }
      }
      if (mov && s !== seg) {           // a new move begins
        if (s >= 0) {
          if (!prepare(s + 1)) return fail(s + 1);
          setMove(s); sigB = shape(s + 1).sig;
        }
        seg = s;
      }
      step(mov ? clamp01(g) : 1, dt, mov);
      draw(mov ? clamp01(g) : 1, mov);
    }

    var D = 0.24;                       // share of a move spent on the left-to-right wave
    function step(g, dt, mov) {
      var amp = em * 0.16, t = T * 0.001, steps = Math.max(1, Math.ceil(dt / 16.7)), h = dt / 1000 / steps;
      var sig0 = sigA + (sigB - sigA) * (mov ? smoother(g) : 1), sw = SWELL * em, pmax = maxPt / 6 / dpr, inv = 1 / (em * 0.14), wt = 0;
      var K = 420, C = 2 * 0.86 * Math.sqrt(K);
      for (var k = 0; k < N; k++) {
        var gx = bx[k], gy = by[k];
        if (mov) {
          var tau = clamp01((g - D * dl[k]) / (1 - D)), e = smoother(tau), bump = 4 * tau * (1 - tau);
          var dx = bx[k] - ax[k], dy = by[k] - ay[k];
          gx = ax[k] + dx * e - dy * cv[k] * bump;
          gy = ay[k] + dy * e + dx * cv[k] * bump;
          // a soft swirl, smooth in space so neighbours drift together
          var sx = Math.sin(gy * 0.07 + t * 1.6) + 0.5 * Math.sin((gx + gy) * 0.03 - t * 1.2);
          var sy = Math.cos(gx * 0.05 - t * 1.4) + 0.5 * Math.cos((gx - gy) * 0.035 + t * 1.1);
          var a = amp * bump * Math.min(1, 0.35 + Math.sqrt(dx * dx + dy * dy) / em);
          gx += sx * a; gy += sy * a;
          wt = aw[k] + (bw[k] - aw[k]) * (seg < 0 ? smoother(clamp01((tau - 0.12) * 2.6)) : e);
        } else wt = bw[k];
        var x = px[k], y = py[k], u = vx[k], v = vy[k];
        for (var j = 0; j < steps; j++) {
          u += (K * (gx - x) - C * u) * h; v += (K * (gy - y) - C * v) * h;
          x += u * h; y += v * h;
        }
        px[k] = x; py[k] = y; vx[k] = u; vy[k] = v;
        vdata[k * 4] = x; vdata[k * 4 + 1] = y;
        // away from both its start and its home a particle is in flight: it spreads its mass over a wider splat
        // (and gains a little), so drifting neighbours stay joined; at either end it is small and the type is crisp
        var ex = x - bx[k], ey = y - by[k], fx = x - ax[k], fy = y - ay[k];
        var q = Math.min(1, Math.sqrt(Math.min(ex * ex + ey * ey, mov ? fx * fx + fy * fy : 1e9)) * inv);
        q = q * q * (3 - 2 * q);
        var sg = Math.min(pmax, sig0 + sw * q), r2 = sig0 / sg;
        vdata[k * 4 + 2] = KERNEL * r2 * r2 * (1 + 0.8 * q) * wt;
        vdata[k * 4 + 3] = sg * 6 * dpr;
      }
    }

    function draw(g, mov) {
      var e = mov ? smoother(g) : 1;
      var swell = mov ? Math.sin(Math.PI * g) : 0;
      var sig = sigA + (sigB - sigA) * e;
      gl.bindFramebuffer(gl.FRAMEBUFFER, fbo); gl.viewport(0, 0, CW, CH);
      gl.clearColor(0, 0, 0, 0); gl.clear(gl.COLOR_BUFFER_BIT);
      gl.enable(gl.BLEND); gl.blendFunc(gl.ONE, gl.ONE);
      gl.useProgram(pSplat);
      gl.bindBuffer(gl.ARRAY_BUFFER, vbo); gl.bufferSubData(gl.ARRAY_BUFFER, 0, vdata);
      gl.enableVertexAttribArray(aSplat); gl.vertexAttribPointer(aSplat, 4, gl.FLOAT, false, 0, 0);
      gl.uniform2f(uR, W, H);
      gl.drawArrays(gl.POINTS, 0, N);
      gl.disableVertexAttribArray(aSplat);
      gl.bindFramebuffer(gl.FRAMEBUFFER, null); gl.viewport(0, 0, CW, CH);
      gl.clear(gl.COLOR_BUFFER_BIT); gl.disable(gl.BLEND);
      gl.useProgram(pQuad);
      gl.activeTexture(gl.TEXTURE0); gl.bindTexture(gl.TEXTURE_2D, tex);
      gl.uniform1i(uT, 0); gl.uniform3f(uC, col[0], col[1], col[2]); gl.uniform1f(uH, LEVEL - 0.08 * swell);   // a slightly lower outline mid-move keeps thin streams joined
      gl.uniform1f(uB, 0.7 / (sig * dpr * 2.507));
      gl.bindBuffer(gl.ARRAY_BUFFER, qbo); gl.enableVertexAttribArray(aQuad); gl.vertexAttribPointer(aQuad, 2, gl.FLOAT, false, 0, 0);
      gl.drawArrays(gl.TRIANGLE_STRIP, 0, 4);
      gl.disableVertexAttribArray(aQuad);
    }

    function stop() {
      if (dead) return; dead = true;
      cancelAnimationFrame(raf); timers.forEach(clearTimeout);
      try {
        gl.deleteBuffer(vbo); gl.deleteBuffer(qbo); gl.deleteTexture(tex); gl.deleteFramebuffer(fbo); gl.deleteProgram(pSplat); gl.deleteProgram(pQuad);
        var x = gl.getExtension('WEBGL_lose_context'); if (x) x.loseContext();
      } catch (e) {}
      if (canvas.parentNode) canvas.parentNode.removeChild(canvas);
      canvas.width = canvas.height = rc.width = rc.height = 0;
      shapes = null;
    }
    function fail(i) { stop(); intro.classList.remove('is-glw'); if (stats) stats.mode = 'fallback@' + i; if (o.onFail) o.onFail(Math.min(i, n - 1)); }
    canvas.addEventListener('webglcontextlost', function (e) { e.preventDefault(); if (!dead) fail(Math.max(0, formed + 1)); });
    raf = requestAnimationFrame(frame);
    return { stop: stop, duration: END };
  }
  window.AG_MORPH = { start: start };
})();
