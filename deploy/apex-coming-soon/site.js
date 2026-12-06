/* Theme switch: light or dark, remembered on this browser (when storage is allowed). */
(function () {
  var root = document.documentElement;
  var btn = document.querySelector(".cs-theme");
  var meta = document.querySelector('meta[name="theme-color"]');
  function show() {
    var dark = root.dataset.theme === "dark";
    btn.setAttribute("aria-pressed", String(dark));
    meta.setAttribute("content", dark ? "#000000" : "#f1f4f8");
  }
  show();
  btn.addEventListener("click", function () {
    root.dataset.theme = root.dataset.theme === "dark" ? "light" : "dark";
    try { localStorage.setItem("twc-theme", root.dataset.theme); } catch (e) {}
    show();
    document.dispatchEvent(new Event("twc-theme"));
  });
})();

/* Galaxy background: React Bits "Galaxy" (Galaxy-JS-CSS, reactbits.dev, MIT + Commons Clause), its shader unchanged and
   its React effect ported to plain WebGL2, no library. Stars in four constellation colours; ink-tinted stars on the light
   ground (the component's light mode), bright ones on black. It moves on its own, so the header's Pause stars button
   stops it (WCAG 2.2.2, remembered on this browser); under prefers-reduced-motion it holds still and the button is
   hidden. Without WebGL2 the page is just its ground. */
(function () {
  var canvas = document.querySelector(".cs-galaxy");
  var pauseBtn = document.querySelector(".cs-pause");
  var root = document.documentElement;
  var gl = canvas.getContext("webgl2", { alpha: true, premultipliedAlpha: true, antialias: false, depth: false, stencil: false });
  if (!gl) { canvas.remove(); return; }

  var MAX_LAYERS = 8, MAX_COLORS = 4, INTRO_SECONDS = 2.2;
  var VERTEX = "#version 300 es\nin vec2 aPosition;\nvoid main() {\n  gl_Position = vec4(aPosition, 0.0, 1.0);\n}";
  var FRAGMENT = `#version 300 es
precision highp float;
precision highp int;
uniform float uTime;
uniform vec2 uResolution;
uniform vec2 uFocal;
uniform vec2 uRotation;
uniform float uGloss;
uniform float uDepth;
uniform float uDensity;
uniform float uHueShift;
uniform float uSpeed;
uniform vec2 uMouse;
uniform float uStarGlow;
uniform float uFlareGain;
uniform float uSquash;
uniform float uSaturation;
uniform float uMouseRepulsion;
uniform float uTwinkleIntensity;
uniform float uRotationAngle;
uniform float uRepulsionStrength;
uniform float uMouseActiveFactor;
uniform float uAutoCenterRepulsion;
uniform int uLayers;
uniform vec3 uColors[${MAX_COLORS}];
uniform int uColorCount;
uniform float uWarp;
uniform float uReveal;
uniform float uMode;
uniform vec3 uBackground;
uniform float uOpacity;
out vec4 outColor;

#define STAR_COLOR_CUTOFF 0.2
#define MAT45 mat2(0.7071, -0.7071, 0.7071, 0.7071)
#define PERIOD 3.0

float Hash21(vec2 p) {
  p = fract(p * vec2(123.34, 456.21));
  p += dot(p, p + 45.32);
  return fract(p.x * p.y);
}

float tri(float x) {
  return abs(fract(x) * 2.0 - 1.0);
}

float tris(float x) {
  float t = fract(x);
  return 1.0 - smoothstep(0.0, 1.0, abs(2.0 * t - 1.0));
}

float trisn(float x) {
  float t = fract(x);
  return 2.0 * (1.0 - smoothstep(0.0, 1.0, abs(2.0 * t - 1.0))) - 1.0;
}

vec3 hsv2rgb(vec3 c) {
  vec4 K = vec4(1.0, 2.0 / 3.0, 1.0 / 3.0, 3.0);
  vec3 p = abs(fract(c.xxx + K.xyz) * 6.0 - K.www);
  return c.z * mix(K.xxx, clamp(p - K.xxx, 0.0, 1.0), c.y);
}

float Star(vec2 uv, float flare, vec2 radial, float invReach) {
#ifdef WARP
  float along = dot(uv, radial);
  float d = sqrt(max(dot(uv, uv) - uSquash * along * along, 0.0));
#else
  float d = length(uv);
#endif
  float m = uStarGlow / d;
  float rays = smoothstep(0.0, 1.0, 1.0 - abs(uv.x * uv.y * 1000.0));
  m += rays * flare * uFlareGain;
  uv *= MAT45;
  rays = smoothstep(0.0, 1.0, 1.0 - abs(uv.x * uv.y * 1000.0));
  m += rays * 0.3 * flare * uFlareGain;
  m *= smoothstep(1.0, 0.2, d * invReach);
#ifdef WARP
  m *= mix(1.0, smoothstep(1.0, 0.55, length(uv) * invReach), min(uWarp * 4.0, 1.0));
#endif
  return m;
}

vec3 StarLayer(vec2 uv, vec2 radial, vec2 repelAt, float pushCells, float spread) {
  vec3 col = vec3(0.0);
  vec2 gv = fract(uv) - 0.5;
  vec2 id = floor(uv);
  for (int y = -1; y <= 1; y++) {
    for (int x = -1; x <= 1; x++) {
      vec2 offset = vec2(float(x), float(y));
      vec2 si = id + offset;
      float seed = Hash21(si);
      float size = fract(seed * 345.32);
      float glossLocal = tri(uGloss / (PERIOD * seed + 1.0));
      float flareSize = smoothstep(0.9, 1.0, size) * glossLocal;

#ifdef PALETTE
      float pick = Hash21(si + 7.0) * float(uColorCount);
      vec3 base = uColors[int(min(floor(pick), float(uColorCount - 1)))];
#else
      float red = smoothstep(STAR_COLOR_CUTOFF, 1.0, Hash21(si + 1.0)) + STAR_COLOR_CUTOFF;
      float blu = smoothstep(STAR_COLOR_CUTOFF, 1.0, Hash21(si + 3.0)) + STAR_COLOR_CUTOFF;
      float grn = min(red, blu) * seed;
      vec3 base = vec3(red, grn, blu);
      float hue = atan(base.g - base.r, base.b - base.r) / (2.0 * 3.14159) + 0.5;
      hue = fract(hue + uHueShift / 360.0);
      float sat = length(base - vec3(dot(base, vec3(0.299, 0.587, 0.114)))) * uSaturation;
      float val = max(max(base.r, base.g), base.b);
      base = hsv2rgb(vec3(hue, sat, val));
#endif

      vec2 pad = vec2(tris(seed * 34.0 + uTime * uSpeed / 10.0), tris(seed * 38.0 + uTime * uSpeed / 30.0)) - 0.5;
      vec2 shift = vec2(0.0);
      float invReach = 1.0;
#ifdef REPEL
      vec2 away = si + 0.5 + pad - repelAt;
      float dist = length(away);
      float q = dist * spread;
      float cells = pushCells * exp(-q * q);
      float moved = cells * inversesqrt(1.0 + cells * cells * 2.78);
      shift = away * (moved / max(dist, 0.0001));
      invReach = 1.0 / (1.0 - moved);
#endif
      float star = Star(gv - offset - pad - shift, flareSize, radial, invReach);
      float twinkle = trisn(uTime * uSpeed + seed * 6.2831) * 0.5 + 1.0;
      twinkle = mix(1.0, twinkle, uTwinkleIntensity);
      col += star * twinkle * size * base;
    }
  }
  return col;
}

void main() {
  vec2 focalPx = uFocal * uResolution;
  vec2 uv = (gl_FragCoord.xy - focalPx) / uResolution.y;
  vec2 mouseNorm = uMouse - vec2(0.5);

  vec2 repelAt = vec2(0.0);
  float strength = 0.0;
  float push = 0.0;
  if (uAutoCenterRepulsion > 0.0) {
    strength = uAutoCenterRepulsion;
    push = strength * 0.05;
  } else if (uMouseRepulsion > 0.5) {
    repelAt = (uMouse * uResolution - focalPx) / uResolution.y;
    strength = max(uRepulsionStrength, 0.0);
    push = strength * 0.05 * uMouseActiveFactor;
  } else {
    uv += mouseNorm * 0.1 * uMouseActiveFactor;
  }
  float radius = 0.16 + 0.04 * strength;

  vec2 radial = length(uv) > 0.0001 ? normalize(uv) : vec2(1.0, 0.0);
  float angle = uRotationAngle;
  uv = mat2(cos(angle), -sin(angle), sin(angle), cos(angle)) * uv;
  uv = mat2(uRotation.x, -uRotation.y, uRotation.y, uRotation.x) * uv;
  radial = mat2(cos(angle), -sin(angle), sin(angle), cos(angle)) * radial;
  radial = mat2(uRotation.x, -uRotation.y, uRotation.y, uRotation.x) * radial;
  repelAt = mat2(cos(angle), -sin(angle), sin(angle), cos(angle)) * repelAt;
  repelAt = mat2(uRotation.x, -uRotation.y, uRotation.y, uRotation.x) * repelAt;

  vec3 col = vec3(0.0);
  float layers = float(uLayers);
  for (int k = 0; k < ${MAX_LAYERS}; k++) {
    if (k >= uLayers) break;
    float i = float(k) / layers;
    float depth = fract(i + uDepth);
    float scale = mix(20.0 * uDensity, 0.5 * uDensity, depth);
    float fade = depth * smoothstep(1.0, 0.9, depth);
    vec2 offset = vec2(i * 453.32);
    col += StarLayer(uv * scale + offset, radial, repelAt * scale + offset, push * scale, 1.0 / (scale * radius)) * fade;
  }
  col *= uReveal;

  if (uMode > 1.5) {
    vec3 lit = col * smoothstep(0.0, 0.3, length(col));
    float energy = max(max(lit.r, lit.g), lit.b);
    vec3 tint = lit / max(energy, 0.0001);
    vec3 ink = tint * (0.16 / max(dot(tint, vec3(0.2126, 0.7152, 0.0722)), 0.16));
    float coverage = pow(min(energy * 1.3, 1.0), 1.3) * 0.92 * uOpacity;
    outColor = uMode > 2.5 ? vec4(ink * coverage, coverage) : vec4(mix(uBackground, ink, coverage), 1.0);
  } else if (uMode > 0.5) {
    float alpha = min(smoothstep(0.0, 0.3, length(col)), 1.0) * uOpacity;
    outColor = vec4(col * alpha, alpha);
  } else {
    outColor = vec4(mix(uBackground, col, uOpacity), 1.0);
  }
}`;

  // The component's props, as used here (React Bits defaults unless noted).
  var S = {
    focal: [0.5, 0.5], rotation: [1, 0], starSpeed: 0.5, density: 1, hueShift: 140, speed: 1, mouseInteraction: true,
    glowIntensity: 0.3, saturation: 0, mouseRepulsion: true, repulsionStrength: 2, twinkleIntensity: 0.3, rotationSpeed: 0.1,
    autoCenterRepulsion: 0, starSize: 1, flareIntensity: 1, layers: 4, reverse: false, clickWarp: true, intro: true,
    // Ours: lime, purple, sky and butter from the constellation bands, and a softer layer on the light ground so the
    // ink-tinted stars never crowd the text.
    palette: ["#63d873", "#a685e2", "#4fa6de", "#f8de6e"],
    opacity: { light: 0.6, dark: 0.85 }
  };
  var colors = new Float32Array(MAX_COLORS * 3);
  S.palette.forEach(function (hex, i) {
    var n = parseInt(hex.slice(1), 16);
    colors.set([(n >> 16 & 255) / 255, (n >> 8 & 255) / 255, (n & 255) / 255], i * 3);
  });

  var clamp = function (v, lo, hi) { return Math.min(hi, Math.max(lo, v)); };
  var parallel = gl.getExtension("KHR_parallel_shader_compile");
  var programs = new Map();
  function entry(repel, warp) {
    var key = (repel ? 2 : 0) + (warp ? 1 : 0);
    var found = programs.get(key);
    if (!found) {
      var defines = "#define PALETTE\n" + (repel ? "#define REPEL\n" : "") + (warp ? "#define WARP\n" : "");
      var program = gl.createProgram(), vs = gl.createShader(gl.VERTEX_SHADER), fs = gl.createShader(gl.FRAGMENT_SHADER);
      gl.shaderSource(vs, VERTEX);
      gl.shaderSource(fs, FRAGMENT.replace("\n", "\n" + defines));
      gl.compileShader(vs); gl.compileShader(fs);
      gl.attachShader(program, vs); gl.attachShader(program, fs);
      gl.bindAttribLocation(program, 0, "aPosition");
      gl.linkProgram(program);
      gl.deleteShader(vs); gl.deleteShader(fs);
      found = { program: program, linked: null, done: false };
      programs.set(key, found);
    }
    return found;
  }
  function variant(repel, warp, wait) {
    var found = entry(repel, warp);
    if (!found.done) {
      if (!wait && parallel && !gl.getProgramParameter(found.program, parallel.COMPLETION_STATUS_KHR)) return null;
      found.done = true;
      if (gl.getProgramParameter(found.program, gl.LINK_STATUS)) {
        var u = {}, count = gl.getProgramParameter(found.program, gl.ACTIVE_UNIFORMS);
        for (var i = 0; i < count; i++) {
          var info = gl.getActiveUniform(found.program, i);
          if (info) u[info.name.replace("[0]", "")] = gl.getUniformLocation(found.program, info.name);
        }
        found.linked = { program: found.program, uniforms: u };
      }
    }
    return found.linked;
  }
  if (!variant(false, false, true)) { canvas.remove(); return; }

  var vao = gl.createVertexArray();
  gl.bindVertexArray(vao);
  gl.bindBuffer(gl.ARRAY_BUFFER, gl.createBuffer());
  gl.bufferData(gl.ARRAY_BUFFER, new Float32Array([-1, -1, 3, -1, -1, 3]), gl.STATIC_DRAW);
  gl.enableVertexAttribArray(0);
  gl.vertexAttribPointer(0, 2, gl.FLOAT, false, 0, 0);

  var reduce = matchMedia("(prefers-reduced-motion: reduce)").matches;
  var paused = false;
  try { paused = localStorage.getItem("twc-stars") === "paused"; } catch (e) {}
  var pointer = { x: 0.5, y: 0.5, inside: false };
  var state = { time: 0, gloss: 0, depth: 0, angle: 0, mx: 0.5, my: 0.5, active: 0, boost: 0, reveal: S.intro && !reduce && !paused ? 0 : 1 };
  var raf = 0, last = 0;

  function render() {
    var dark = root.dataset.theme === "dark";
    var repel = S.autoCenterRepulsion > 0 || (S.mouseRepulsion && S.repulsionStrength > 0 && state.active > 0);
    var warp = state.boost > 0;
    var base = variant(false, false, true);
    var program = (repel || warp ? variant(repel, warp, false) : null) || base;
    var u = program.uniforms;
    gl.viewport(0, 0, canvas.width, canvas.height);
    gl.clearColor(0, 0, 0, 0); gl.clear(gl.COLOR_BUFFER_BIT);
    gl.useProgram(program.program);
    gl.bindVertexArray(vao);
    gl.uniform1f(u.uTime, state.time);
    gl.uniform2f(u.uResolution, canvas.width, canvas.height);
    gl.uniform2f(u.uFocal, S.focal[0], S.focal[1]);
    gl.uniform2f(u.uRotation, S.rotation[0], S.rotation[1]);
    gl.uniform1f(u.uGloss, state.gloss);
    gl.uniform1f(u.uDepth, state.depth);
    gl.uniform1f(u.uDensity, S.density);
    gl.uniform1f(u.uHueShift, S.hueShift);
    gl.uniform1f(u.uSpeed, S.speed);
    gl.uniform2f(u.uMouse, state.mx, state.my);
    var stretch = 1 + state.boost * 5;
    gl.uniform1f(u.uStarGlow, (0.05 * S.glowIntensity * S.starSize) / Math.pow(stretch, 0.6));
    gl.uniform1f(u.uFlareGain, S.glowIntensity * S.flareIntensity);
    gl.uniform1f(u.uSquash, 1 - 1 / (stretch * stretch));
    gl.uniform1f(u.uSaturation, S.saturation);
    gl.uniform1f(u.uMouseRepulsion, S.mouseRepulsion ? 1 : 0);
    gl.uniform1f(u.uTwinkleIntensity, S.twinkleIntensity);
    gl.uniform1f(u.uRotationAngle, state.angle);
    gl.uniform1f(u.uRepulsionStrength, S.repulsionStrength);
    gl.uniform1f(u.uMouseActiveFactor, state.active);
    gl.uniform1f(u.uAutoCenterRepulsion, S.autoCenterRepulsion);
    gl.uniform1i(u.uLayers, S.layers);
    gl.uniform3fv(u.uColors, colors);
    gl.uniform1i(u.uColorCount, S.palette.length);
    gl.uniform1f(u.uWarp, state.boost);
    var fade = Math.min(1, state.reveal / 0.35);
    gl.uniform1f(u.uReveal, fade * fade * (3 - 2 * fade));
    gl.uniform1f(u.uMode, dark ? 1 : 3); // transparent over the page's own ground: 1 = dark, 3 = light
    gl.uniform3fv(u.uBackground, dark ? [0, 0, 0] : [1, 1, 1]);
    gl.uniform1f(u.uOpacity, dark ? S.opacity.dark : S.opacity.light);
    gl.drawArrays(gl.TRIANGLES, 0, 3);
  }

  function frame(now) {
    raf = 0;
    if (document.hidden) return;
    var dt = last ? clamp((now - last) / 1000, 0.0005, 0.05) : 1 / 60;
    last = now;
    var still = reduce || paused;
    var motion = still ? 0 : 1;
    if (S.intro && !still && state.reveal < 1) {
      state.reveal = Math.min(1, state.reveal + dt / INTRO_SECONDS);
      state.boost = Math.max(state.boost, Math.pow(1 - state.reveal, 2) * 1.4);
    } else if (still) {
      state.reveal = 1;
      state.boost = 0;
    }
    var flight = (S.starSpeed / 10) * (S.reverse ? -1 : 1);
    state.time += dt * motion;
    state.gloss += dt * flight * motion;
    state.depth += dt * flight * S.speed * motion * (1 + state.boost * 14);
    state.angle += dt * S.rotationSpeed * motion;
    state.boost *= Math.exp(-dt * 1.3);
    if (state.boost < 0.001) state.boost = 0;

    var follow = 1 - Math.exp(-dt / 0.325);
    var engaged = S.mouseInteraction && pointer.inside && !still;
    if (engaged) {
      state.mx += (pointer.x - state.mx) * follow;
      state.my += (pointer.y - state.my) * follow;
    }
    var target = engaged ? 1 : 0;
    state.active = still ? 0 : state.active + (target - state.active) * follow;
    if (Math.abs(target - state.active) < 0.001) state.active = target;

    render();
    var busy = motion > 0 || state.boost > 0 || state.active !== target || state.reveal < 1;
    if (busy) raf = requestAnimationFrame(frame);
    else last = 0;
  }
  function wake() { if (!raf && !document.hidden) raf = requestAnimationFrame(frame); }

  function resize() {
    var ratio = Math.min(window.devicePixelRatio || 1, 2);
    canvas.width = Math.max(1, Math.round(innerWidth * ratio));
    canvas.height = Math.max(1, Math.round(innerHeight * ratio));
    render();
    wake();
  }
  function locate(e) {
    pointer.inside = true;
    pointer.x = e.clientX / Math.max(1, innerWidth);
    pointer.y = 1 - e.clientY / Math.max(1, innerHeight);
  }
  addEventListener("resize", resize);
  addEventListener("pointermove", function (e) { locate(e); wake(); }, { passive: true });
  addEventListener("pointerdown", function (e) {
    locate(e);
    if (!S.clickWarp || reduce || paused) return;
    state.boost = Math.min(1.6, state.boost + 1);
    wake();
  }, { passive: true });
  addEventListener("pointerup", function (e) { if (e.pointerType !== "mouse") pointer.inside = false; }, { passive: true });
  addEventListener("pointercancel", function () { pointer.inside = false; }, { passive: true });
  root.addEventListener("pointerleave", function () { pointer.inside = false; });
  document.addEventListener("visibilitychange", function () { last = 0; wake(); });
  document.addEventListener("twc-theme", function () { if (!raf) render(); });
  resize();
  // Compile the variants a pointer or the intro will ask for, off the main thread where the browser can.
  entry(false, true); entry(true, false); entry(true, true);

  if (!reduce) {
    pauseBtn.hidden = false;
    // One name, "Pause stars", pressed while paused (the icon shows play then).
    var showPause = function () { pauseBtn.setAttribute("aria-pressed", String(paused)); };
    showPause();
    pauseBtn.addEventListener("click", function () {
      paused = !paused;
      try { localStorage.setItem("twc-stars", paused ? "paused" : "playing"); } catch (e) {}
      showPause();
      last = 0;
      wake();
    });
  }
})();

/* Star trail (the app's ImageTrail, src/design-system/components/image-trail.tsx): four-point stars, mostly ink with
   every third in a constellation colour, follow a mouse or pen. Off for touch, for pointers that can't hover, and under
   prefers-reduced-motion. A deterministic spread, not random. */
(function () {
  var fine = window.matchMedia("(hover: hover) and (pointer: fine)");
  var still = window.matchMedia("(prefers-reduced-motion: reduce)");
  if (!fine.matches || !("animate" in document.documentElement)) return;

  var NS = "http://www.w3.org/2000/svg";
  var INK = "#151414";
  var COLORS = [];
  ["#63d873", "#a685e2", "#4fa6de", "#f8de6e", "#ec4a43"].forEach(function (c) { COLORS.push(INK, INK, c); });
  var COUNT = 24;
  var layer = document.createElement("div");
  layer.className = "trail";
  layer.setAttribute("aria-hidden", "true");
  var stars = [];
  for (var i = 0; i < COUNT; i++) {
    var svg = document.createElementNS(NS, "svg");
    svg.setAttribute("viewBox", "0 0 96 96");
    var path = document.createElementNS(NS, "path");
    path.setAttribute("d", "M48 4C52 30 66 44 92 48 66 52 52 66 48 92 44 66 30 52 4 48 30 44 44 30 48 4Z");
    // Ink stars follow the theme (white in dark); the band colours stay as they are.
    if (COLORS[i % COLORS.length] === INK) path.style.fill = "var(--color-sb-ink)";
    else path.setAttribute("fill", COLORS[i % COLORS.length]);
    svg.appendChild(path);
    layer.appendChild(svg);
    stars.push(svg);
  }
  document.body.appendChild(layer);

  var n = 0, px = -100, py = -100, last = null, frame = 0;

  function paint() {
    frame = 0;
    var e = last;
    if (!e || e.pointerType === "touch" || still.matches) return;
    if (Math.hypot(e.clientX - px, e.clientY - py) < 11) return;
    px = e.clientX; py = e.clientY;

    var star = stars[n % COUNT];
    n += 1;
    var rot = (n * 47) % 90;
    var s = 0.5 + ((n * 37) % 70) / 100;
    var x = e.clientX + ((n * 29) % 32) - 16;
    var y = e.clientY + ((n * 17) % 32) - 16;
    function at(k, turn) {
      return "translate3d(" + x + "px," + y + "px,0) translate(-50%,-50%) scale(" + k + ") rotate(" + (rot + turn) + "deg)";
    }
    star.getAnimations().forEach(function (a) { a.cancel(); });
    star.animate([
      { opacity: 0, transform: at(0, -45) },
      { opacity: 1, transform: at(s, 0), offset: 0.18 },
      { opacity: 0.3, transform: at(s * 0.65, 20), offset: 0.42 },
      { opacity: 1, transform: at(s * 0.95, 40), offset: 0.62 },
      { opacity: 0.25, transform: at(s * 0.5, 60), offset: 0.82 },
      { opacity: 0, transform: at(0, 90) }
    ], { duration: 900, easing: "ease-out", fill: "both" });
  }

  window.addEventListener("pointermove", function (e) {
    last = e;
    if (!frame) frame = requestAnimationFrame(paint);
  }, { passive: true });
})();
