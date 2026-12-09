/* ============================================================
   hero lens — GPU fisheye + chromatic aberration
   ------------------------------------------------------------
   The old hero used an SVG feDisplacementMap chain (feImage +
   feDisplacementMap + three feColorMatrix + two feOffset + two
   feComposite). Firefox runs that chain on the CPU, and because the
   greeting rows were transformed inside the filtered subtree it had to
   re-run the whole chain on every scroll frame.

   This module paints the wall once into a texture atlas and applies the
   lens as a single full-screen WebGL fragment shader:

   - the barrel warp and the R/G/B split are computed in normalised UV
     space (0..1 of the hero box), so the lens is the same shape at any
     resolution, aspect ratio or DPR;
   - the scroll movement is a per-row texture offset, so scrolling costs
     one draw call instead of a re-raster plus a filter re-run;
   - the loop stops when the shift settles, and pauses while the hero is
     off-screen or the tab is hidden.

   Tune the effect with --fisheye-strength / --fisheye-edge /
   --fisheye-chroma in style.css (:root).
   ============================================================ */
(function () {
  'use strict';

  var ROW_SLOTS = 5;
  var MAX_DPR = 2;          // cap render + texture resolution (Retina/4K)
  var SHIFT_LIMIT = 1.5;    // same scroll progress clamp as before
  var SHIFT_RANGE = 36;     // vw of travel at full progress
  var LERP = 0.14;          // same easing, so the motion feels identical

  var VERT = [
    'attribute vec2 aPos;',
    'varying vec2 vUv;',
    'void main(){',
    '  vUv = vec2(aPos.x * 0.5 + 0.5, 0.5 - aPos.y * 0.5);',
    '  gl_Position = vec4(aPos, 0.0, 1.0);',
    '}'
  ].join('\n');

  var FRAG = [
    '#ifdef GL_FRAGMENT_PRECISION_HIGH',
    'precision highp float;',
    '#else',
    'precision mediump float;',
    '#endif',
    'varying vec2 vUv;',
    'uniform vec2 uCenter;',
    'uniform float uAspect;',
    'uniform float uStrength;',
    'uniform float uEdge;',
    'uniform float uChroma;',
    'uniform float uAtlasWidth;',  // atlas width in hero UV
    'uniform vec4 uNameRect;',     // watermark rect: x, y, w, h in hero UV
    'uniform float uNameAlpha;',   // .hero__name opacity
    'uniform sampler2D uName;',
    'uniform sampler2D uWall;',
    'uniform vec4 uRow[5];',       // band top, band bottom, period, shift (hero UV)
    'uniform vec4 uRowAtlas[5];',  // atlas v start, atlas v per UV of height
    'uniform vec3 uInk;',
    'uniform vec3 uScreen;',
    // Sample one row: wrap in its own period, clamp to its own slice.
    'float wallSample(vec4 r, vec4 a, vec2 q){',
    '  float u = mod(q.x - r.w, r.z) / uAtlasWidth;',
    '  float v = a.x + (q.y - r.x) * a.y;',
    '  v = clamp(v, a.x, a.x + a.y * (r.y - r.x));',
    '  return texture2D(uWall, vec2(u, v)).a;',
    '}',
    'void main(){',
    // Box-normalised coords: -1..1 on both axes.
    '  vec2 p = (vUv - uCenter) * 2.0;',
    '  float r2 = dot(p, p) * 0.5;',
    '  float r = sqrt(r2);',
    // Barrel: sample inward, steeper toward the rim (r^4 term).
    '  float k = uStrength * r2 * (1.0 + uEdge * r2);',
    '  vec2 q = uCenter + p * 0.5 * (1.0 - k);',
    // Radial chromatic aberration: 0 at the optical centre, max at the rim,
    // equal in pixels on both axes.
    '  vec2 d = p * vec2(uAspect, 1.0);',
    '  float dl = max(length(d), 1e-5);',
    '  vec2 dir = d / dl;',
    '  float ca = uChroma * pow(min(r, 1.0), 1.5);',
    '  vec2 off = vec2(dir.x / uAspect, dir.y) * ca * 0.5;',
    // One band lookup for all three channel samples (offsets are sub-pixel).
    '  vec4 band = vec4(0.0);',
    '  vec4 slice = vec4(0.0);',
    '  if (q.y >= uRow[0].x && q.y < uRow[0].y) { band = uRow[0]; slice = uRowAtlas[0]; }',
    '  else if (q.y >= uRow[1].x && q.y < uRow[1].y) { band = uRow[1]; slice = uRowAtlas[1]; }',
    '  else if (q.y >= uRow[2].x && q.y < uRow[2].y) { band = uRow[2]; slice = uRowAtlas[2]; }',
    '  else if (q.y >= uRow[3].x && q.y < uRow[3].y) { band = uRow[3]; slice = uRowAtlas[3]; }',
    '  else if (q.y >= uRow[4].x && q.y < uRow[4].y) { band = uRow[4]; slice = uRowAtlas[4]; }',
    '  float aR = 0.0; float aG = 0.0; float aB = 0.0;',
    '  if (band.y > band.x) {',
    '    aR = wallSample(band, slice, q + off);',
    '    aG = wallSample(band, slice, q);',
    '    aB = wallSample(band, slice, q - off);',
    '  }',
    // Watermark behind the wall.
    '  vec4 n = texture2D(uName, (q - uNameRect.xy) / uNameRect.zw);',
    '  float inside = step(uNameRect.x, q.x) * step(q.x, uNameRect.x + uNameRect.z)',
    '               * step(uNameRect.y, q.y) * step(q.y, uNameRect.y + uNameRect.w);',
    '  vec3 base = mix(uScreen, n.rgb, n.a * inside * uNameAlpha);',
    '  vec3 col = vec3(mix(base.r, uInk.r, aR), mix(base.g, uInk.g, aG), mix(base.b, uInk.b, aB));',
    '  gl_FragColor = vec4(col, 1.0);',
    '}'
  ].join('\n');

  function makeShader(gl, type, source) {
    var shader = gl.createShader(type);
    gl.shaderSource(shader, source);
    gl.compileShader(shader);
    if (!gl.getShaderParameter(shader, gl.COMPILE_STATUS)) {
      gl.deleteShader(shader);
      return null;
    }
    return shader;
  }

  function makeProgram(gl) {
    var vs = makeShader(gl, gl.VERTEX_SHADER, VERT);
    var fs = makeShader(gl, gl.FRAGMENT_SHADER, FRAG);
    if (!vs || !fs) return null;
    var program = gl.createProgram();
    gl.attachShader(program, vs);
    gl.attachShader(program, fs);
    gl.linkProgram(program);
    gl.deleteShader(vs);
    gl.deleteShader(fs);
    if (!gl.getProgramParameter(program, gl.LINK_STATUS)) {
      gl.deleteProgram(program);
      return null;
    }
    return program;
  }

  function texture(gl, filter) {
    var tex = gl.createTexture();
    gl.bindTexture(gl.TEXTURE_2D, tex);
    gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_WRAP_S, gl.CLAMP_TO_EDGE);
    gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_WRAP_T, gl.CLAMP_TO_EDGE);
    gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MIN_FILTER, filter);
    gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MAG_FILTER, filter);
    // A texture with no data would be incomplete and make sampling undefined.
    gl.texImage2D(gl.TEXTURE_2D, 0, gl.RGBA, 1, 1, 0, gl.RGBA, gl.UNSIGNED_BYTE, new Uint8Array(4));
    return tex;
  }

  function colour(value, fallback) {
    var m = String(value || '').match(/rgba?\(([^)]+)\)/);
    if (!m) return fallback;
    var parts = m[1].split(/[,\s/]+/).filter(Boolean).map(Number);
    return [parts[0] / 255, parts[1] / 255, parts[2] / 255];
  }

  function number(value, fallback) {
    var n = parseFloat(value);
    return isFinite(n) ? n : fallback;
  }

  function fontOf(style) {
    return style.fontStyle + ' ' + style.fontWeight + ' ' + style.fontSize + ' ' + style.fontFamily;
  }

  // Distance from the top of an inline-block line box to its baseline.
  // A zero-height inline-block sits with its bottom edge on the baseline, so
  // its top is the baseline — measured by the browser instead of guessed from
  // font metrics, which differ per script and per rendering engine.
  function baselineOffset(font) {
    var probe = document.createElement('span');
    probe.style.cssText = 'position:absolute;left:-9999px;top:0;display:inline-block;' +
      'white-space:nowrap;visibility:hidden;pointer-events:none;font:' + font + ';line-height:1';
    var mark = document.createElement('i');
    mark.style.cssText = 'display:inline-block;width:0;height:0;vertical-align:baseline';
    probe.appendChild(document.createTextNode('Hg'));
    probe.appendChild(mark);
    document.body.appendChild(probe);
    var box = probe.getBoundingClientRect();
    var line = mark.getBoundingClientRect();
    probe.remove();
    var offset = line.top - box.top;
    return isFinite(offset) ? offset : 0;
  }

  function init() {
    var hero = document.querySelector('.hero');
    var tube = hero && hero.querySelector('.hero__tube');
    var wall = hero && hero.querySelector('.hero__wall');
    var name = hero && hero.querySelector('.hero__name');
    if (!hero || !tube || !wall || !name) return false;
    if (document.documentElement.classList.contains('no-webgl')) return false;

    var canvas = document.createElement('canvas');
    canvas.className = 'hero__lens';
    canvas.setAttribute('aria-hidden', 'true');

    var gl = canvas.getContext('webgl', {
      alpha: false,
      antialias: false,
      depth: false,
      stencil: false,
      premultipliedAlpha: false,
      preserveDrawingBuffer: false,
      powerPreference: 'high-performance'
    });
    if (!gl) return false;

    var program = makeProgram(gl);
    if (!program) return false;

    gl.useProgram(program);
    var loc = function (n) { return gl.getUniformLocation(program, n); };
    var uniforms = {
      center: loc('uCenter'),
      aspect: loc('uAspect'),
      strength: loc('uStrength'),
      edge: loc('uEdge'),
      chroma: loc('uChroma'),
      atlasWidth: loc('uAtlasWidth'),
      nameRect: loc('uNameRect'),
      nameAlpha: loc('uNameAlpha'),
      rows: loc('uRow'),
      rowAtlas: loc('uRowAtlas'),
      ink: loc('uInk'),
      screen: loc('uScreen'),
      name: loc('uName'),
      wall: loc('uWall')
    };

    var buffer = gl.createBuffer();
    gl.bindBuffer(gl.ARRAY_BUFFER, buffer);
    gl.bufferData(gl.ARRAY_BUFFER, new Float32Array([-1, -1, 1, -1, -1, 1, 1, 1]), gl.STATIC_DRAW);
    var aPos = gl.getAttribLocation(program, 'aPos');
    gl.enableVertexAttribArray(aPos);
    gl.vertexAttribPointer(aPos, 2, gl.FLOAT, false, 0, 0);

    var nameTex = texture(gl, gl.LINEAR);
    var wallTex = texture(gl, gl.LINEAR);
    gl.uniform1i(uniforms.name, 0);
    gl.uniform1i(uniforms.wall, 1);

    var maxTexture = gl.getParameter(gl.MAX_TEXTURE_SIZE) || 4096;
    var dpr = Math.min(window.devicePixelRatio || 1, MAX_DPR);
    var rowData = new Float32Array(ROW_SLOTS * 4);
    var atlasData = new Float32Array(ROW_SLOTS * 4);
    var rows = [];
    var box = { w: 1, h: 1 };
    var ready = false;
    var raf = 0;
    var target = 0;
    var current = 0;
    var inView = true;
    var primed = false;
    var dead = false;   // context lost: stop touching GL entirely
    var reduceMotion = window.matchMedia('(prefers-reduced-motion: reduce)');
    var baselineCache = {};
    var vw = 1;

    var settings = function () {
      var cs = getComputedStyle(hero);
      return {
        strength: number(cs.getPropertyValue('--fisheye-strength'), 0.09),
        edge: number(cs.getPropertyValue('--fisheye-edge'), 0.7),
        chroma: number(cs.getPropertyValue('--fisheye-chroma'), 0.0056)
      };
    };

    // Paint one row per period into its slice of the atlas.
    var paintRow = function (ctx, entry, originY) {
      var spans = entry.spans;
      var h = entry.rect.height;
      var n = spans.length >> 1;
      var period = n > 0 ? spans[n].x - spans[0].x : 0;
      var repeats = n > 0 && spans.slice(0, n).every(function (span, index) {
        var twin = spans[index + n];
        return twin.text === span.text && twin.font === span.font && Math.abs(twin.w - span.w) < 0.5;
      });
      var count = repeats ? n : spans.length;
      if (!repeats) period = spans[spans.length - 1].x + spans[spans.length - 1].w - spans[0].x;
      if (!(period > 1) || !(h > 1)) return 0;

      ctx.save();
      ctx.beginPath();
      ctx.rect(0, originY, period, h);
      ctx.clip();
      ctx.textBaseline = 'alphabetic';
      ctx.textAlign = 'left';
      ctx.fillStyle = '#fff';
      ctx.shadowColor = 'rgba(255,255,255,.34)';
      if ('letterSpacing' in ctx) ctx.letterSpacing = '0px';

      for (var i = 0; i < count; i += 1) {
        var span = spans[i];
        ctx.save();
        ctx.font = span.font;
        if ('letterSpacing' in ctx) ctx.letterSpacing = span.spacing;
        // Negative tracking is font-size independent. If the canvas ignores
        // letterSpacing, fit each run to the width the DOM laid out.
        var width = ctx.measureText(span.text).width;
        var fit = width > 0.5 ? span.w / width : 1;
        ctx.translate(span.x, originY + span.baseline);
        ctx.shadowBlur = Math.max(0, span.size * 0.035);
        if (isFinite(fit) && Math.abs(fit - 1) > 0.002) ctx.scale(fit, 1);
        ctx.fillText(span.text, 0, 0);
        ctx.restore();
      }
      ctx.restore();
      return period;
    };

    var build = function () {
      if (dead) return;
      var heroRect = hero.getBoundingClientRect();
      if (!heroRect.width || !heroRect.height) return;
      box.w = heroRect.width;
      box.h = heroRect.height;
      vw = box.w / 100;
      dpr = Math.min(window.devicePixelRatio || 1, MAX_DPR);
      var w = Math.max(1, Math.round(box.w * dpr));
      var h = Math.max(1, Math.round(box.h * dpr));
      if (canvas.width !== w || canvas.height !== h) {
        canvas.width = w;
        canvas.height = h;
      }
      gl.viewport(0, 0, w, h);

      var scene = [];
      var lines = Array.prototype.slice.call(wall.querySelectorAll('.greeting-line'));
      var tracks = [];

      // Measure with the scroll offset removed: the textures hold content-space
      // geometry and the shift becomes a texture offset.
      lines.forEach(function (line) {
        var track = line.querySelector('.greeting-track');
        if (!track) return;
        var base = number(line.dataset.base, 0);
        var basePx = 0;
        try {
          basePx = new DOMMatrixReadOnly(getComputedStyle(track).transform).m41 || 0;
        } catch (error) {
          basePx = base * vw;
        }
        tracks.push({ node: track, base: base, basePx: basePx });
        track.style.transform = 'none';
      });

      lines.forEach(function (line, index) {
        var rect = line.getBoundingClientRect();
        var spans = [];
        if (rect.height > 1) {
          Array.prototype.forEach.call(line.querySelectorAll('.greeting'), function (el) {
            var r = el.getBoundingClientRect();
            var cs = getComputedStyle(el);
            var font = fontOf(cs);
            if (baselineCache[font] === undefined) baselineCache[font] = baselineOffset(font);
            spans.push({
              text: el.textContent,
              font: font,
              spacing: cs.letterSpacing === 'normal' ? '0px' : cs.letterSpacing,
              size: parseFloat(cs.fontSize) || 16,
              x: r.left - rect.left,
              y: r.top - rect.top,
              w: r.width,
              baseline: (r.top - rect.top) + baselineCache[font]
            });
          });
        }
        scene.push({ line: line, rect: rect, track: tracks[index], spans: spans });
      });

      tracks.forEach(function (entry) {
        entry.node.style.transform = '';
      });

      // Watermark: its own texture at natural resolution, sampled as a sub-rect.
      gl.activeTexture(gl.TEXTURE0);
      gl.bindTexture(gl.TEXTURE_2D, nameTex);
      gl.pixelStorei(gl.UNPACK_FLIP_Y_WEBGL, false);
      if (name.complete && name.naturalWidth) {
        gl.texImage2D(gl.TEXTURE_2D, 0, gl.RGBA, gl.RGBA, gl.UNSIGNED_BYTE, name);
      }
      var nameW = Math.min(box.w * 1.18, 2000);
      var nameH = nameW * (900 / 2422);
      gl.uniform4f(
        uniforms.nameRect,
        ((box.w - nameW) / 2) / box.w,
        ((box.h / 2) - nameH * 0.52) / box.h,
        nameW / box.w,
        nameH / box.h
      );
      // Read the token, not the live opacity: the name fades in over .9s, so
      // getComputedStyle(name).opacity would catch it mid-animation.
      gl.uniform1f(uniforms.nameAlpha, number(getComputedStyle(name).getPropertyValue('--name-alpha'), 0.36));

      // Atlas: rows stacked top to bottom, one period wide. Two passes so the
      // canvas size is known before painting (canvas resets its state).
      var live = scene.filter(function (entry) { return entry.spans.length; }).slice(0, ROW_SLOTS);
      var periods = live.map(function (entry) {
        var n = entry.spans.length >> 1;
        var p = n > 0 ? entry.spans[n].x - entry.spans[0].x : 0;
        var last = entry.spans[entry.spans.length - 1];
        return p > 1 ? p : last.x + last.w - entry.spans[0].x;
      });
      var atlasW = Math.max.apply(Math, periods.concat([1]));
      var atlasH = live.reduce(function (sum, entry) { return sum + entry.rect.height; }, 0);
      var scale = Math.min(dpr, maxTexture / atlasW, maxTexture / Math.max(1, atlasH));

      var atlas = document.createElement('canvas');
      atlas.width = Math.max(1, Math.round(atlasW * scale));
      atlas.height = Math.max(1, Math.round(atlasH * scale));
      var ctx = atlas.getContext('2d');
      if (!ctx) return;
      ctx.setTransform(scale, 0, 0, scale, 0, 0);

      rows = [];
      var y = 0;
      live.forEach(function (entry) {
        var period = paintRow(ctx, entry, y);
        if (!period) return;
        rows.push({
          top: (entry.rect.top - heroRect.top) / box.h,
          bottom: (entry.rect.bottom - heroRect.top) / box.h,
          period: period / box.w,
          shiftPx: entry.track ? entry.track.basePx : 0,
          speed: number(entry.line.dataset.speed, 1),
          dir: number(entry.line.dataset.dir, 1),
          pxPerVw: entry.track && entry.track.base ? Math.abs(entry.track.basePx / entry.track.base) : vw,
          v0: (y * scale) / atlas.height,
          vScale: (scale / atlas.height) * 1
        });
        y += entry.rect.height;
      });

      for (var slot = rows.length; slot < ROW_SLOTS; slot += 1) {
        rows.push({ top: 0, bottom: 0, period: 1, shiftPx: 0, speed: 0, dir: 1, pxPerVw: vw, v0: 0, vScale: 0 });
      }

      gl.activeTexture(gl.TEXTURE1);
      gl.bindTexture(gl.TEXTURE_2D, wallTex);
      gl.texImage2D(gl.TEXTURE_2D, 0, gl.RGBA, gl.RGBA, gl.UNSIGNED_BYTE, atlas);

      var cs = getComputedStyle(hero);
      var span = hero.querySelector('.greeting');
      var look = settings();
      gl.uniform2f(uniforms.center, 0.5, 0.5);
      gl.uniform1f(uniforms.aspect, box.w / box.h);
      gl.uniform1f(uniforms.strength, look.strength);
      gl.uniform1f(uniforms.edge, look.edge);
      gl.uniform1f(uniforms.chroma, look.chroma);
      // Use the atlas scale actually used (it can be below dpr when the
      // texture-size cap kicks in), so the horizontal mapping stays exact.
      gl.uniform1f(uniforms.atlasWidth, atlas.width / (box.w * scale));
      var ink = colour(span && getComputedStyle(span).color, [0.961, 0.953, 0.922]);
      var screen = colour(cs.backgroundColor, [0.09, 0.09, 0.84]);
      gl.uniform3f(uniforms.ink, ink[0], ink[1], ink[2]);
      gl.uniform3f(uniforms.screen, screen[0], screen[1], screen[2]);

      ready = true;
      draw();
    };

    var draw = function () {
      if (!ready || dead) return;
      for (var i = 0; i < ROW_SLOTS; i += 1) {
        var row = rows[i];
        rowData[i * 4] = row.top;
        rowData[i * 4 + 1] = row.bottom;
        rowData[i * 4 + 2] = row.period;
        rowData[i * 4 + 3] = (row.shiftPx + current * row.speed * row.dir * (row.pxPerVw || vw)) / box.w;
        atlasData[i * 4] = row.v0;
        atlasData[i * 4 + 1] = row.vScale * box.h;
        atlasData[i * 4 + 2] = 0;
        atlasData[i * 4 + 3] = 0;
      }
      gl.uniform4fv(uniforms.rows, rowData);
      gl.uniform4fv(uniforms.rowAtlas, atlasData);
      gl.drawArrays(gl.TRIANGLE_STRIP, 0, 4);
    };

    var tick = function () {
      raf = 0;
      var next = current + (target - current) * LERP;
      var settled = Math.abs(target - next) < 0.01;
      current = settled ? target : next;
      draw();
      if (!settled && inView) raf = requestAnimationFrame(tick);
    };

    var kick = function () {
      if (!raf && inView && ready) raf = requestAnimationFrame(tick);
    };

    var sync = function () {
      if (reduceMotion.matches) {
        target = 0;
        current = 0;
        draw();
        return;
      }
      var height = Math.max(1, hero.offsetHeight);
      var progress = Math.max(0, Math.min(SHIFT_LIMIT, window.scrollY / height));
      target = progress * SHIFT_RANGE;
      // Jump straight to the right offset on the first paint so reloading
      // halfway down the page does not slide the wall into place.
      if (!primed) {
        primed = true;
        current = target;
        draw();
        return;
      }
      kick();
    };

    var rebuild = function () {
      build();
      sync();
    };

    // Pause when the hero leaves the viewport.
    if ('IntersectionObserver' in window) {
      new IntersectionObserver(function (entries) {
        inView = entries[0].isIntersecting;
        if (inView) sync();
        else if (raf) {
          cancelAnimationFrame(raf);
          raf = 0;
        }
      }, { threshold: 0 }).observe(hero);
    }

    var resizeFrame = 0;
    var onResize = function () {
      if (resizeFrame) return;
      resizeFrame = requestAnimationFrame(function () {
        resizeFrame = 0;
        rebuild();
      });
    };

    if ('ResizeObserver' in window) {
      new ResizeObserver(onResize).observe(hero);
    } else {
      window.addEventListener('resize', onResize, { passive: true });
    }

    window.addEventListener('scroll', sync, { passive: true });
    if (reduceMotion.addEventListener) reduceMotion.addEventListener('change', rebuild);

    // If the GPU drops the context, hand the pixels back to the DOM rows.
    // Rebuilding GL objects would mean re-running init; a rare flat hero is
    // better than a blank one (and better than two overlapping copies).
    canvas.addEventListener('webglcontextlost', function (event) {
      event.preventDefault();
      if (dead) return;
      dead = true;
      ready = false;
      if (raf) { cancelAnimationFrame(raf); raf = 0; }
      window.removeEventListener('scroll', sync);
      hero.classList.remove('is-lens');
      canvas.remove();
    });

    tube.appendChild(canvas);

    // The greeting rows only rasterise once; after that the canvas owns the
    // pixels. They stay in the layout as measurement geometry.
    var start = function () {
      rebuild();
      if (!ready) {
        canvas.remove();
        document.documentElement.classList.add('no-webgl');
        return false;
      }
      hero.classList.add('is-lens');
      return true;
    };

    var ok = start();
    if (ok && document.fonts && document.fonts.ready) {
      document.fonts.ready.then(function () {
        rebuild();
      });
    }
    if (ok && !name.complete) {
      name.addEventListener('load', rebuild, { once: true });
    }
    if (ok) document.addEventListener('visibilitychange', function () {
      if (document.hidden) {
        if (raf) { cancelAnimationFrame(raf); raf = 0; }
      } else {
        sync();
      }
    });

    return ok;
  }

  window.HeroLens = { init: init };
})();
