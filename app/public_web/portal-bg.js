(() => {
  'use strict';

  const host = document.querySelector('.stage-bg');
  if (!host) return;
  const reduced = matchMedia('(prefers-reduced-motion: reduce)');

  const VERT = `#version 300 es
out vec2 v_uv;
void main() {
  vec2 uv = vec2(gl_VertexID == 1 ? 2.0 : 0.0, gl_VertexID == 2 ? 2.0 : 0.0);
  v_uv = vec2(uv.x, 1.0 - uv.y);
  gl_Position = vec4(uv * 2.0 - 1.0, 0.0, 1.0);
}`;

  const FRAG = `#version 300 es
precision highp float;
in vec2 v_uv;
uniform sampler2D u_plate;
uniform sampler2D u_sprite;
uniform sampler2D u_mist;
uniform float u_time;
uniform vec2 u_sources[3];
uniform vec2 u_roofs[3];
uniform vec2 u_lamps[2];
out vec4 pixel;

const float TAU = 6.283185307;
const vec2 SIZE = vec2(1672.0, 940.0);
const vec3 ICE = vec3(0.43, 0.76, 1.0);
const vec3 GOLD = vec3(1.0, 0.43, 0.16);
const vec3 ARC_RISE = vec3(122.0, 97.0, 73.0);
const vec2 DRONE_BASE[3] = vec2[3](vec2(362.0, 312.0), vec2(1258.0, 252.0), vec2(1426.0, 295.0));
const vec3 DRONE_SPAN = vec3(84.0, 96.0, 56.0);

float sq(float x) { return x * x; }
float bloom(vec2 d, float r) { return exp(-dot(d, d) / (r * r)); }

vec3 cloud(vec2 uv, float phase) {
  uv.x = 1.0 - abs(1.0 - abs(uv.x - 0.194 * phase));
  return texture(u_plate, uv).rgb;
}

void main() {
  vec2 uv = v_uv;
  vec2 p = uv * SIZE;
  float time = u_time;
  float a = TAU * time;
  float fade = smoothstep(0.0, 1.0, time);
  vec3 col = texture(u_plate, uv).rgb;

  // Drifting night clouds above the ridgeline
  if (p.y < 294.0) {
    vec3 sky = mix(cloud(uv, time), cloud(uv, time - 1.0), fade);
    col = mix(col, sky, 1.0 - smoothstep(218.0, 294.0, p.y));
  }

  // Flowing multi-scale valley & ridge mist
  float n = texture(u_mist, uv * vec2(1.0, 2.0) - vec2(time, 0.0)).r;
  float m = texture(u_mist, uv * vec2(2.0, 3.0) - vec2(time, 0.0)).r;
  float f = max(0.0, n + 0.57 * m - 0.48 + 0.1 * sin(2.0 * a + p.x / 130.0));
  float band = exp(-sq((p.y - 630.0 - 0.32 * p.x + 0.00009 * p.x * p.x) / 50.0));
  float valley = exp(-sq((p.y - 420.0 - 0.07 * p.x - 42.0 * sin(p.x / 390.0)) / 62.0));
  float ridge = exp(-sq((p.y - 380.0 - 27.0 * sin(p.x / 281.0)) / 49.0));
  float haze = f * (0.31 * band + 0.32 * valley + 0.15 * exp(-sq((p.y - 252.0) / 73.0))) + 0.045 * ridge;
  vec3 light = ICE * haze * min(1.0, col.b * 3.0);

  // Hexagonal terrain wave shimmer & amber pad pulse
  if (p.y > 350.0) {
    float wave = pow(0.5 + 0.5 * cos(3.0 * a - p.x / 146.0 - p.y / 340.0), 7.0);
    float edge = col.b - 0.5 * (texture(u_plate, uv + vec2(0.0, 0.002)).b + texture(u_plate, uv - vec2(0.0, 0.002)).b);
    light += ICE * wave * max(0.0, edge - 0.025) * 1.6;
    light += GOLD * max(0.0, col.r - col.b - 0.06) * pow(0.5 + 0.5 * cos(a * 3.0 - p.x / 86.0 + p.y / 144.0), 4.0);
  }

  // Sweeping ridge searchlights
  if (p.x > 670.0 && p.y > 310.0 && p.y < 660.0) {
    for (int i = 0; i < 2; i++) {
      vec2 v = p - u_lamps[i];
      float fi = float(i);
      float sweep = 0.77 + 0.39 * sin(a * (1.0 + fi) + fi * 2.1);
      vec2 dir = vec2(-cos(sweep), sin(sweep));
      float d = dot(v, dir);
      float width = 1.5 + 0.154 * max(d, 0.0);
      float side = dot(v, vec2(dir.y, -dir.x));
      float cone = exp(-sq(side / width)) * smoothstep(-1.0, 2.0, d) * (1.0 - smoothstep(50.0, 214.0, d));
      light += ICE * cone * (0.58 + 0.28 * n) / (1.0 + max(d, 0.0) * 0.009);
      light += vec3(0.84, 0.95, 1.0) * bloom(v, 2.2) * 1.7 + ICE * bloom(v, 9.0) * 0.46;
      light += ICE * bloom((v - dir * 164.0) * vec2(0.75, 1.8), 32.0) * 0.22;
    }
  }

  // Three animated glowing trajectory arcs + roof impact rings
  if (p.x > 840.0 && p.y > 300.0 && p.y < 760.0) {
    for (int i = 0; i < 3; i++) {
      vec2 s = u_sources[i];
      vec2 e = u_roofs[i];
      float u = clamp((p.x - s.x) / (e.x - s.x), 0.0, 1.0);
      float rise = i == 0 ? ARC_RISE.x : (i == 1 ? ARC_RISE.y : ARC_RISE.z);
      vec2 c = mix(s, e, u) - vec2(0.0, 4.0 * rise * u * (1.0 - u));
      float slope = (e.y - s.y - 4.0 * rise * (1.0 - 2.0 * u)) / (e.x - s.x);
      float dist = length(p - c) / sqrt(1.0 + slope * slope);
      float q = fract(time * 3.0 + float(i) * 0.333333);
      float spark = exp(-sq((q - 0.786) / 0.043));
      float travel = smoothstep(0.12, 0.79, q);
      float head = exp(-sq((travel - u) * 26.0)) * smoothstep(0.10, 0.17, q) * (1.0 - smoothstep(0.74, 0.82, q));
      float trail = exp(-sq((travel - u) * 5.0)) * step(u, travel) * (1.0 - smoothstep(0.75, 0.93, q));
      vec3 line = vec3(1.0, 0.67, 0.4) * exp(-sq(dist / 0.55)) + GOLD * 0.34 * exp(-sq(dist / 2.0));
      light += line * (0.46 + trail * 0.8 + head);
      light += GOLD * head * exp(-sq(dist / 4.0)) * 0.86;
      light += GOLD * (0.27 + exp(-sq((q - 0.13) / 0.035))) * bloom(p - s, 4.0);
      light += GOLD * 0.23 * bloom(p - e, 18.0);
      light += spark * (GOLD * bloom(p - e, 26.0) + vec3(1.0, 0.83, 0.5) * bloom(p - e, 5.0));
      light += GOLD * exp(-sq((length((p - e) * vec2(1.0, 2.0)) - max(q - 0.78, 0.0) * 160.0) / 1.3))
        * smoothstep(0.78, 0.8, q) * (1.0 - smoothstep(0.81, 0.97, q)) * 0.55;
    }
  }

  // Rising ambient embers & cool motes
  if (p.y > 365.0) {
    vec2 cell = vec2(99.0, 78.0);
    vec2 q = p / cell;
    vec2 id = floor(q);
    float seed = fract(sin(dot(id, vec2(12.9898, 78.233))) * 43758.5453);
    float life = fract(2.0 * time + seed);
    vec2 drift = vec2(0.25 * sin(a + seed * 64.0), 0.42 - 0.84 * life);
    float particle = bloom((fract(q) - 0.5 - drift) * cell, 0.83);
    light += mix(GOLD, ICE, smoothstep(400.0, 680.0, p.x)) * particle * 0.56
      * sq(sin(life * 3.14159265)) * smoothstep(365.0, 510.0, p.y);
  }

  col += light;

  // Three patrolling aerial drones with blinking nav strobes
  if (p.y > 130.0 && p.y < 470.0) {
    for (int i = 0; i < 3; i++) {
      vec2 center = DRONE_BASE[i];
      float phase = a + float(i) * 2.25;
      center += vec2(63.0 * sin(phase), 15.0 * cos(phase) + 4.0 * sin(phase * 3.0));
      float tilt = 0.07 * cos(phase);
      vec2 d = mat2(1.0, tilt, -tilt, 1.0) * (p - center);
      float span = i == 0 ? DRONE_SPAN.x : (i == 1 ? DRONE_SPAN.y : DRONE_SPAN.z);
      vec2 st = d / vec2(span, span * 0.5) + 0.5;
      if (all(greaterThan(st, vec2(0.0))) && all(lessThan(st, vec2(1.0)))) {
        vec4 drone = texture(u_sprite, st);
        col = mix(col, drone.rgb + ICE * 0.032, drone.a);
        col += GOLD * bloom(d - vec2(-0.234, 0.078) * span, 3.2) * (0.42 + 0.56 * pow(0.5 + 0.5 * cos(a * 10.0), 12.0));
        col += ICE * bloom(d - vec2(0.375, 0.078) * span, 3.0) * 0.52;
      }
    }
  }

  pixel = vec4(col, 1.0);
}`;

  function buildMistData(w, h) {
    // Deterministic periodic multi-octave smooth noise matching render_portal_4k.py
    let s = 1337;
    const rand = () => {
      s = (s * 1664525 + 1013904223) >>> 0;
      return (s / 4294967296) * 2.0 - 1.0;
    };
    const acc = new Float32Array(w * h);
    const octaves = [[12, 16, 0.6], [24, 32, 0.3], [64, 64, 0.16], [132, 128, 0.08]];
    for (const [cols, rows, weight] of octaves) {
      const grid = new Float32Array(cols * rows);
      for (let i = 0; i < grid.length; i++) grid[i] = rand();
      for (let y = 0; y < h; y++) {
        const fy = (y * rows) / h;
        const y0 = Math.floor(fy) % rows;
        const y1 = (y0 + 1) % rows;
        const ty = fy - Math.floor(fy);
        const sy = ty * ty * (3.0 - 2.0 * ty);
        const r0 = y0 * cols;
        const r1 = y1 * cols;
        const dstRow = y * w;
        for (let x = 0; x < w; x++) {
          const fx = (x * cols) / w;
          const x0 = Math.floor(fx) % cols;
          const x1 = (x0 + 1) % cols;
          const tx = fx - Math.floor(fx);
          const sx = tx * tx * (3.0 - 2.0 * tx);
          const v0 = grid[r0 + x0] + (grid[r0 + x1] - grid[r0 + x0]) * sx;
          const v1 = grid[r1 + x0] + (grid[r1 + x1] - grid[r1 + x0]) * sx;
          acc[dstRow + x] += weight * (v0 + (v1 - v0) * sy);
        }
      }
    }
    const out = new Uint8Array(w * h);
    for (let i = 0; i < out.length; i++) {
      const v = Math.round(127 + 64 * acc[i]);
      out[i] = v < 0 ? 0 : (v > 255 ? 255 : v);
    }
    return out;
  }

  function loadImage(src) {
    return new Promise((resolve, reject) => {
      const img = new Image();
      img.decoding = 'async';
      img.onload = () => resolve(img);
      img.onerror = reject;
      img.src = src;
    });
  }

  function compileShader(gl, type, src) {
    const sh = gl.createShader(type);
    gl.shaderSource(sh, src);
    gl.compileShader(sh);
    if (!gl.getShaderParameter(sh, gl.COMPILE_STATUS)) {
      gl.deleteShader(sh);
      return null;
    }
    return sh;
  }

  // Expose unified pause controller for home.js / tour.js / portal-transition.js
  const pauseReasons = new Set();
  let startLoop = () => {};
  let stopLoop = () => {};

  const controller = {
    setPaused(reason, flag) {
      if (flag) pauseReasons.add(reason);
      else pauseReasons.delete(reason);
      if (pauseReasons.size > 0) stopLoop();
      else startLoop();
    },
    isPaused() {
      return pauseReasons.size > 0;
    },
  };
  window.__portalBg = controller;

  if (reduced.matches) return;

  const canvas = host.querySelector('canvas.portal-gl') || document.createElement('canvas');
  canvas.className = 'portal-gl';
  if (!canvas.isConnected) host.prepend(canvas);

  const gl = canvas.getContext('webgl2', {
    alpha: false,
    antialias: false,
    depth: false,
    stencil: false,
    powerPreference: 'default',
    preserveDrawingBuffer: true,
  });
  if (!gl) {
    canvas.remove();
    return;
  }

  const vs = compileShader(gl, gl.VERTEX_SHADER, VERT);
  const fs = compileShader(gl, gl.FRAGMENT_SHADER, FRAG);
  if (!vs || !fs) {
    canvas.remove();
    return;
  }
  const program = gl.createProgram();
  gl.attachShader(program, vs);
  gl.attachShader(program, fs);
  gl.linkProgram(program);
  if (!gl.getProgramParameter(program, gl.LINK_STATUS)) {
    canvas.remove();
    return;
  }
  gl.useProgram(program);

  const vao = gl.createVertexArray();
  gl.bindVertexArray(vao);

  // Set static scene uniforms matching scripts/render_portal_4k.py
  gl.uniform2fv(gl.getUniformLocation(program, 'u_sources'), new Float32Array([
    1293, 533, 1488, 506, 1420, 615,
  ]));
  gl.uniform2fv(gl.getUniformLocation(program, 'u_roofs'), new Float32Array([
    966.272, 575.818, 1011.8, 603.45, 1269.696, 639.704,
  ]));
  gl.uniform2fv(gl.getUniformLocation(program, 'u_lamps'), new Float32Array([
    1036, 427, 1267, 383,
  ]));
  const uTimeLoc = gl.getUniformLocation(program, 'u_time');

  function makeTexture(unit, uniformName, wrapMode) {
    const tex = gl.createTexture();
    gl.activeTexture(gl.TEXTURE0 + unit);
    gl.bindTexture(gl.TEXTURE_2D, tex);
    gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MIN_FILTER, gl.LINEAR);
    gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MAG_FILTER, gl.LINEAR);
    gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_WRAP_S, wrapMode);
    gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_WRAP_T, wrapMode);
    gl.uniform1i(gl.getUniformLocation(program, uniformName), unit);
    return tex;
  }

  const plateTex = makeTexture(0, 'u_plate', gl.CLAMP_TO_EDGE);
  const spriteTex = makeTexture(1, 'u_sprite', gl.CLAMP_TO_EDGE);
  const mistTex = makeTexture(2, 'u_mist', gl.REPEAT);

  // Upload procedural mist texture immediately (512x256 single-channel R8 = 128 KB VRAM)
  const MIST_W = 512, MIST_H = 256;
  gl.pixelStorei(gl.UNPACK_ALIGNMENT, 1);
  gl.activeTexture(gl.TEXTURE2);
  gl.bindTexture(gl.TEXTURE_2D, mistTex);
  gl.texImage2D(gl.TEXTURE_2D, 0, gl.R8, MIST_W, MIST_H, 0, gl.RED, gl.UNSIGNED_BYTE, buildMistData(MIST_W, MIST_H));

  const maxTexSize = gl.getParameter(gl.MAX_TEXTURE_SIZE) || 4096;
  let maxRenderWidth = Math.min(3840, maxTexSize);
  const LOOP_MS = 12000;
  const FRAME_MS = 1000 / 30;
  let rafId = 0;
  let ready = false;
  let elapsedMs = 0;
  let lastTick = 0;
  let lastDraw = 0;
  let slowStreak = 0;

  function resizeCanvas() {
    const dpr = Math.min(window.devicePixelRatio || 1, 2.0);
    // Match exact physical pixels of object-fit: cover (16:9) so there is zero upscaling blur on HiDPI/2K/4K screens
    const cssCoverW = Math.max(window.innerWidth, (window.innerHeight * 16) / 9);
    const targetW = Math.min(maxRenderWidth, Math.max(1920, Math.round(cssCoverW * dpr)));
    const targetH = Math.round((targetW * 9) / 16);
    if (canvas.width !== targetW || canvas.height !== targetH) {
      canvas.width = targetW;
      canvas.height = targetH;
      gl.viewport(0, 0, targetW, targetH);
      if (ready) {
        gl.uniform1f(uTimeLoc, elapsedMs / LOOP_MS);
        gl.drawArrays(gl.TRIANGLES, 0, 3);
      }
    }
  }
  resizeCanvas();
  window.addEventListener('resize', resizeCanvas, {passive: true});

  function drawFrame(now) {
    rafId = 0;
    if (!ready || pauseReasons.size > 0) return;
    if (lastDraw && now - lastDraw < FRAME_MS - 1.5) {
      rafId = requestAnimationFrame(drawFrame);
      return;
    }
    const dt = lastTick ? Math.min(now - lastTick, 120) : 0;
    lastTick = now;
    lastDraw = now;
    elapsedMs = (elapsedMs + dt) % LOOP_MS;

    const t0 = performance.now();
    gl.uniform1f(uTimeLoc, elapsedMs / LOOP_MS);
    gl.drawArrays(gl.TRIANGLES, 0, 3);
    const cost = performance.now() - t0;

    // Auto-downscale smoothly if running on a slow GPU
    if (cost > 45) {
      slowStreak++;
      if (slowStreak === 6 && maxRenderWidth > 1920) {
        maxRenderWidth = maxRenderWidth > 2560 ? 2560 : 1920;
        resizeCanvas();
        slowStreak = 0;
      }
    } else {
      slowStreak = 0;
    }

    rafId = requestAnimationFrame(drawFrame);
  }

  startLoop = () => {
    if (!ready || rafId || pauseReasons.size > 0) return;
    lastTick = performance.now();
    lastDraw = 0;
    rafId = requestAnimationFrame(drawFrame);
  };

  stopLoop = () => {
    if (rafId) {
      cancelAnimationFrame(rafId);
      rafId = 0;
    }
  };

  canvas.addEventListener('webglcontextlost', (e) => {
    e.preventDefault();
    stopLoop();
    canvas.classList.remove('is-playing');
  });

  const siteRoot = document.documentElement.dataset.siteRoot || '/';
  const siteUrl = path => new URL(path.replace(/^\/+/, ''), new URL(siteRoot, location.href)).href;

  Promise.all([
    loadImage(siteUrl('assets/portal-plate.webp')),
    loadImage(siteUrl('assets/portal-drone.png')),
  ]).then(([plateImg, spriteImg]) => {
    gl.pixelStorei(gl.UNPACK_ALIGNMENT, 4);
    gl.activeTexture(gl.TEXTURE0);
    gl.bindTexture(gl.TEXTURE_2D, plateTex);
    gl.texImage2D(gl.TEXTURE_2D, 0, gl.RGBA, gl.RGBA, gl.UNSIGNED_BYTE, plateImg);
    gl.generateMipmap(gl.TEXTURE_2D);
    gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MIN_FILTER, gl.LINEAR_MIPMAP_LINEAR);

    gl.activeTexture(gl.TEXTURE1);
    gl.bindTexture(gl.TEXTURE_2D, spriteTex);
    gl.texImage2D(gl.TEXTURE_2D, 0, gl.RGBA, gl.RGBA, gl.UNSIGNED_BYTE, spriteImg);
    gl.generateMipmap(gl.TEXTURE_2D);
    gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MIN_FILTER, gl.LINEAR_MIPMAP_LINEAR);

    // Paint frame 0 immediately before fading canvas over portal-4k.webp
    gl.uniform1f(uTimeLoc, 0.0);
    gl.drawArrays(gl.TRIANGLES, 0, 3);
    ready = true;
    canvas.classList.add('is-playing');
    if (pauseReasons.size === 0) startLoop();
  }).catch(() => {
    canvas.remove();
  });
})();
