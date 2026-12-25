import * as THREE from './vendor/three.module.min.js';

// Generate exact mathematical circular-arc rounded rectangle perimeter points (CCW).
// Matches GLSL sdRoundedBox(p, vec2(0.5), R / W) to sub-pixel precision.
function roundedPerimeter(w, h, r, cornerSegs = 48) {
  const hw = w / 2;
  const hh = h / 2;
  const corners = [
    [hw - r, -hh + r, -Math.PI / 2, 0],
    [hw - r, hh - r, 0, Math.PI / 2],
    [-hw + r, hh - r, Math.PI / 2, Math.PI],
    [-hw + r, -hh + r, Math.PI, Math.PI * 1.5],
  ];
  const pts = [];
  for (const [cx, cy, a0, a1] of corners) {
    for (let i = 0; i <= cornerSegs; i++) {
      const a = a0 + (a1 - a0) * (i / cornerSegs);
      pts.push({
        x: cx + Math.cos(a) * r,
        y: cy + Math.sin(a) * r,
        nx: Math.cos(a),
        ny: Math.sin(a),
      });
    }
  }
  return pts;
}

// Build a smooth, normal-interpolated glass edge ribbon (no internal caps, zero facets).
function createSideRibbon(w, h, r, depth = 0.036, cornerSegs = 48) {
  const pts = roundedPerimeter(w, h, r, cornerSegs);
  const count = pts.length;
  const positions = new Float32Array((count + 1) * 2 * 3);
  const normals = new Float32Array((count + 1) * 2 * 3);
  const uvs = new Float32Array((count + 1) * 2 * 2);
  const indices = [];

  for (let i = 0; i <= count; i++) {
    const p = pts[i % count];
    const u = i / count;
    const vi = i * 2;

    // Top edge vertex (z = 0)
    positions[vi * 3] = p.x;
    positions[vi * 3 + 1] = p.y;
    positions[vi * 3 + 2] = 0;
    normals[vi * 3] = p.nx;
    normals[vi * 3 + 1] = p.ny;
    normals[vi * 3 + 2] = 0;
    uvs[vi * 2] = u;
    uvs[vi * 2 + 1] = 1;

    // Bottom edge vertex (z = -depth)
    positions[(vi + 1) * 3] = p.x;
    positions[(vi + 1) * 3 + 1] = p.y;
    positions[(vi + 1) * 3 + 2] = -depth;
    normals[(vi + 1) * 3] = p.nx;
    normals[(vi + 1) * 3 + 1] = p.ny;
    normals[(vi + 1) * 3 + 2] = 0;
    uvs[(vi + 1) * 2] = u;
    uvs[(vi + 1) * 2 + 1] = 0;

    if (i < count) {
      const a = vi;
      const b = vi + 1;
      const c = vi + 2;
      const d = vi + 3;
      indices.push(a, b, c, c, b, d);
    }
  }

  const geo = new THREE.BufferGeometry();
  geo.setAttribute('position', new THREE.BufferAttribute(positions, 3));
  geo.setAttribute('normal', new THREE.BufferAttribute(normals, 3));
  geo.setAttribute('uv', new THREE.BufferAttribute(uvs, 2));
  geo.setIndex(indices);
  return geo;
}

const sideVertex = `
varying vec3 vNormal;
varying vec2 vUv;
void main() {
  vUv = uv;
  vNormal = normalize(normalMatrix * normal);
  gl_Position = projectionMatrix * modelViewMatrix * vec4(position, 1.0);
}`;

const sideFragment = `
uniform vec3 tone;
uniform float opacity;
varying vec3 vNormal;
varying vec2 vUv;
void main() {
  vec3 n = normalize(vNormal);
  // Smooth machined glass-edge specular reflection around the rounded curve
  float light1 = pow(max(0.0, dot(n, normalize(vec3(-0.45, 0.72, 0.52)))), 3.0);
  float light2 = pow(max(0.0, dot(n, normalize(vec3(0.65, -0.35, 0.68)))), 4.0);
  float topRim = smoothstep(0.84, 1.0, vUv.y);
  float botRim = smoothstep(0.16, 0.0, vUv.y);
  float grad = mix(0.32, 0.78, vUv.y);
  vec3 col = tone * (grad + 0.45 * light1 + 0.25 * light2)
           + vec3(0.85, 0.95, 1.0) * (topRim * 0.52 + light1 * 0.28)
           + tone * botRim * 0.35;
  gl_FragColor = vec4(col, opacity * (0.64 + 0.26 * topRim + 0.14 * light1));
}`;

// Draw crisp tactical diagrams (1024px, ~55% lower VRAM & faster init).
function diagram(profile, maxAnisotropy) {
  const S = 1024;
  const half = S / 2;
  const canvas = document.createElement('canvas');
  canvas.width = canvas.height = S;
  const ctx = canvas.getContext('2d');
  ctx.translate(half, half);
  ctx.rotate(Math.PI / 4);
  const k = S / 1024;
  const polar = (r, i) => [r * k * Math.cos(i * Math.PI / 3), r * k * Math.sin(i * Math.PI / 3)];

  function drawPath(points, width, alpha, opts = {}) {
    ctx.save();
    ctx.beginPath();
    points.forEach(([x, y], idx) => (idx ? ctx.lineTo(x, y) : ctx.moveTo(x, y)));
    if (opts.close) ctx.closePath();
    if (opts.fill) {
      ctx.fillStyle = opts.fill;
      ctx.fill();
    }
    if (opts.dash) ctx.setLineDash(opts.dash);
    ctx.strokeStyle = opts.color || `rgba(255,255,255,${alpha})`;
    ctx.lineWidth = width * k;
    ctx.lineJoin = 'round';
    ctx.lineCap = 'round';
    ctx.stroke();
    ctx.restore();
  }

  function drawArrow(a, b, alpha) {
    const mx = (a[0] + b[0]) * 0.5;
    const my = (a[1] + b[1]) * 0.5;
    const ang = Math.atan2(b[1] - a[1], b[0] - a[0]);
    const len = 14 * k;
    ctx.save();
    ctx.translate(mx, my);
    ctx.rotate(ang);
    ctx.beginPath();
    ctx.moveTo(len * 0.6, 0);
    ctx.lineTo(-len * 0.5, -len * 0.48);
    ctx.lineTo(-len * 0.5, len * 0.48);
    ctx.closePath();
    ctx.fillStyle = `rgba(255,255,255,${alpha})`;
    ctx.fill();
    ctx.restore();
  }

  const nodes = profile
    ? [410, 305, 430, 345, 274, 378].map(polar)
    : [
        [-430, 70], [-224, -56], [-192, -254], [-64, -424],
        [-28, 134], [192, -24], [362, 134], [58, 356],
        [-60, -198], [380, -178],
      ].map(([x, y]) => [x * k, y * k]);

  if (profile) {
    const outerR = 472 * k;
    for (let deg = 0; deg < 360; deg += 15) {
      const a = deg * Math.PI / 180;
      const r0 = outerR + (deg % 60 === 0 ? -10 : 0) * k;
      const r1 = outerR + (deg % 60 === 0 ? 14 : 7) * k;
      drawPath([[Math.cos(a) * r0, Math.sin(a) * r0], [Math.cos(a) * r1, Math.sin(a) * r1]], deg % 60 === 0 ? 2.2 : 1.2, deg % 60 === 0 ? 0.65 : 0.28);
    }
    for (let i = 0; i < 6; i++) {
      drawPath([[0, 0], polar(472, i)], 1.8, 0.45);
      const ring = Array.from({ length: 7 }, (_, j) => polar(78.6 * (i + 1), j));
      drawPath(ring, i === 5 ? 2.4 : 1.5, i === 5 ? 0.62 : 0.34, i % 2 === 1 ? { dash: [8 * k, 8 * k] } : {});
    }
    const baseline = [310, 355, 290, 265, 340, 295].map(polar);
    drawPath(baseline, 2.5, 0.55, { close: true, dash: [10 * k, 8 * k], fill: 'rgba(255,255,255,0.06)' });
    const grad = ctx.createRadialGradient(0, 0, 20 * k, 0, 0, 440 * k);
    grad.addColorStop(0, 'rgba(130,255,238,0.42)');
    grad.addColorStop(1, 'rgba(32,216,184,0.14)');
    drawPath(nodes, 5.5, 0.98, { close: true, fill: grad });
  } else {
    for (let t = -440; t <= 440; t += 110) {
      drawPath([[t * k, -460 * k], [t * k, 460 * k]], 1.0, 0.14);
      drawPath([[-460 * k, t * k], [460 * k, t * k]], 1.0, 0.14);
    }
    for (const branch of [[1, 2, 3], [1, 4, 5, 6], [4, 7]]) {
      drawPath(branch.map((i) => nodes[i]), 3.2, 0.46, { dash: [12 * k, 8 * k] });
    }
    const best = [0, 1, 8, 5, 9].map((i) => nodes[i]);
    drawPath(best, 14, 0.22);
    drawPath(best, 5.8, 0.98);
    for (let i = 0; i < best.length - 1; i++) {
      drawArrow(best[i], best[i + 1], 0.92);
    }
  }

  nodes.forEach(([x, y], idx) => {
    const isHero = !profile && idx === 9;
    const glowR = (isHero ? 115 : 78) * k;
    const glow = ctx.createRadialGradient(x, y, 0, x, y, glowR);
    glow.addColorStop(0, isHero ? 'rgba(255,255,255,0.85)' : 'rgba(255,255,255,0.62)');
    glow.addColorStop(1, 'rgba(255,255,255,0)');
    ctx.fillStyle = glow;
    ctx.fillRect(x - glowR, y - glowR, glowR * 2, glowR * 2);

    if (isHero) {
      ctx.save();
      ctx.beginPath();
      ctx.arc(x, y, 46 * k, 0, Math.PI * 2);
      ctx.setLineDash([10 * k, 8 * k]);
      ctx.strokeStyle = 'rgba(255,255,255,0.75)';
      ctx.lineWidth = 2.6 * k;
      ctx.stroke();
      ctx.restore();
    }
    ctx.beginPath();
    ctx.arc(x, y, (isHero ? 30 : 23) * k, 0, Math.PI * 2);
    ctx.strokeStyle = 'rgba(255,255,255,0.95)';
    ctx.lineWidth = 3.2 * k;
    ctx.stroke();

    ctx.beginPath();
    ctx.arc(x, y, (isHero ? 13 : 10) * k, 0, Math.PI * 2);
    ctx.fillStyle = '#ffffff';
    ctx.fill();
  });

  const tex = new THREE.CanvasTexture(canvas);
  tex.anisotropy = Math.min(4, maxAnisotropy || 4);
  tex.needsUpdate = true;
  return tex;
}

const vertex = `
uniform float relief;
varying vec2 coord;
varying float altitude;
varying vec3 local;
float sdRoundedBox(vec2 p, vec2 b, float r) {
  vec2 q = abs(p) - b + r;
  return min(max(q.x, q.y), 0.0) + length(max(q, 0.0)) - r;
}
float hill(vec2 p, vec2 c, vec2 span) {
  vec2 d = (p - c) / span;
  return exp(-dot(d, d));
}
void main() {
  coord = uv;
  local = position;
  vec2 p = uv - 0.5;
  float sd = sdRoundedBox(p, vec2(0.5), 0.07619);
  float inside = smoothstep(0.0, 0.115, -sd);
  vec2 q = p + 0.022 * sin(22.0 * p.yx) + 0.011 * cos(42.0 * p) + 0.005 * sin(68.0 * p.xy);
  float h = hill(q, vec2(-0.19, 0.13), vec2(0.18, 0.24))
          + 0.72 * hill(q, vec2(0.19, -0.12), vec2(0.16, 0.20))
          + 0.46 * hill(q, vec2(0.22, 0.25), vec2(0.13, 0.19))
          + 0.30 * hill(q, vec2(-0.22, -0.22), vec2(0.15, 0.14));
  altitude = h * inside;
  vec3 v = position;
  v.z += altitude * relief;
  gl_Position = projectionMatrix * modelViewMatrix * vec4(v, 1.0);
}`;

const fragment = `
uniform vec3 tone;
uniform float opacity, relief, scan;
uniform sampler2D graphic;
varying vec2 coord;
varying float altitude;
varying vec3 local;

float sdRoundedBox(vec2 p, vec2 b, float r) {
  vec2 q = abs(p) - b + r;
  return min(max(q.x, q.y), 0.0) + length(max(q, 0.0)) - r;
}

float hexEdge(vec2 uv) {
  vec2 cell = vec2(1.0, 1.73205);
  vec2 a = mod(uv, cell) - cell * 0.5;
  vec2 b = mod(uv - cell * 0.5, cell) - cell * 0.5;
  vec2 v = abs(dot(a, a) < dot(b, b) ? a : b);
  float d = 0.5 - max(v.x, dot(v, vec2(0.5, 0.866025)));
  float fw = max(fwidth(d), 0.018);
  return 1.0 - smoothstep(0.0, fw * 1.55, d);
}

void main() {
  vec2 p = coord - 0.5;
  // Exact 0.096 / 1.26 = 0.0761905 corner radius matching side ribbon
  float sd = sdRoundedBox(p, vec2(0.5), 0.07619);
  float aa = max(fwidth(sd) * 1.35, 0.0014);
  float mask = 1.0 - smoothstep(-aa, aa, sd);
  if (mask < 0.002) discard;

  float edge = max(0.0, -sd);
  float outerRim = 1.0 - smoothstep(0.0008, 0.0052, edge);
  float bevelGlow = smoothstep(0.003, 0.011, edge) * (1.0 - smoothstep(0.011, 0.022, edge));
  float glint = exp(-abs(p.x + p.y - 0.36) * 8.5);
  float sweep = exp(-abs(p.x - p.y - scan) * 11.5);
  float gridFine = hexEdge(coord * 16.0);
  float gridMacro = hexEdge(coord * 5.3333);

  vec3 color = tone * (0.30 + 0.19 * glint + 0.30 * sweep + 0.11 * gridFine + 0.055 * gridMacro + 0.18 * (0.5 - p.y));

  if (relief > 0.0) {
    float level = altitude * 22.0;
    float minorLine = 1.0 - smoothstep(0.0, max(0.032, fwidth(level) * 1.35), abs(fract(level + 0.5) - 0.5));
    float majorLevel = altitude * 5.5;
    float majorLine = 1.0 - smoothstep(0.0, max(0.030, fwidth(majorLevel) * 1.45), abs(fract(majorLevel + 0.5) - 0.5));

    vec3 pos3 = local + vec3(0.0, 0.0, altitude * relief);
    vec3 n = normalize(cross(dFdx(pos3), dFdy(pos3)));
    float diff = clamp(dot(n, normalize(vec3(0.55, 0.35, 0.76))), 0.0, 1.0);
    float spec = pow(clamp(dot(n, normalize(vec3(0.35, 0.45, 0.82))), 0.0, 1.0), 14.0);

    color += tone * (0.30 * altitude + 0.20 * diff + 0.10 * gridFine) + vec3(0.65, 0.90, 1.0) * spec * 0.22;
    float elevMask = smoothstep(0.02, 0.14, altitude);
    color += vec3(0.26, 0.54, 0.78) * minorLine * 0.52 * elevMask;
    color += vec3(0.62, 0.88, 1.0) * majorLine * 0.86 * elevMask;

    vec2 pa = vec2(-0.18, 0.13);
    vec2 pb = vec2(0.19, -0.12);
    vec2 ab = pb - pa;
    float t = clamp(dot(p - pa, ab) / dot(ab, ab), 0.0, 1.0);
    vec2 curvePt = mix(pa, pb, t) + vec2(0.055, 0.075) * sin(t * 3.14159);
    float arcDist = length(p - curvePt);
    float dash = smoothstep(0.35, 0.55, sin(t * 42.0));
    float arc = (1.0 - smoothstep(0.0018, 0.0062, arcDist)) * (0.45 + 0.55 * dash);
    color += mix(vec3(1.0, 0.48, 0.25), vec3(0.45, 0.95, 1.0), t) * arc * 0.95;

    float a = length(p - pa);
    float b = length(p - pb);
    float r = min(a, b);
    vec3 beaconCol = a < b ? vec3(1.0, 0.42, 0.22) : vec3(0.42, 0.94, 1.0);
    color += beaconCol * (
      1.65 * exp(-r * 34.0) +
      0.95 * exp(-abs(r - 0.048) * 260.0) +
      0.55 * exp(-abs(r - 0.082) * 260.0)
    );
  } else {
    vec4 g = texture2D(graphic, coord);
    color += mix(tone, vec3(1.0), 0.76) * g.a;
  }

  // Smooth specular glass rim (pure SDF, zero polygonal LineLoop facets)
  color += mix(tone, vec3(1.0), 0.72) * outerRim * (0.72 + 0.35 * glint)
         + vec3(0.85, 0.96, 1.0) * bevelGlow * 0.14
         + tone * 0.14 * exp(-edge * 34.0);
  gl_FragColor = vec4(color, opacity * mask * (0.92 + 0.08 * outerRim));
}`;

export function createBoard(host) {
  const renderer = new THREE.WebGLRenderer({ alpha: true, antialias: true, powerPreference: 'default' });
  const scene = new THREE.Scene();
  const camera = new THREE.OrthographicCamera(-1, 1, 1, -1, 0.1, 20);
  camera.position.z = 5;

  const maxAniso = renderer.capabilities.getMaxAnisotropy();
  const diagrams = [diagram(false, maxAniso), diagram(true, maxAniso)];

  const W = 1.26;
  const R = 0.096;
  const sideGeo = createSideRibbon(W, W, R, 0.036, 28);

  const plates = [
    [0.20, 0.66, 1.00],
    [1.00, 0.38, 0.28],
    [0.12, 0.90, 0.76],
  ].map((rgb, i) => {
    const group = new THREE.Group();
    const material = new THREE.ShaderMaterial({
      transparent: true,
      depthWrite: false,
      vertexShader: vertex,
      fragmentShader: fragment,
      uniforms: {
        tone: { value: new THREE.Vector3(...rgb) },
        opacity: { value: 0 },
        scan: { value: 0 },
        relief: { value: i ? 0 : 0.16 },
        graphic: { value: diagrams[i === 2 ? 1 : 0] },
      },
    });
    const face = new THREE.Mesh(new THREE.PlaneGeometry(W, W, i ? 1 : 40, i ? 1 : 40), material);

    const sideMat = new THREE.ShaderMaterial({
      transparent: true,
      depthWrite: false,
      side: THREE.FrontSide,
      vertexShader: sideVertex,
      fragmentShader: sideFragment,
      uniforms: {
        tone: { value: new THREE.Vector3(...rgb) },
        opacity: { value: 0 },
      },
    });
    const side = new THREE.Mesh(sideGeo, sideMat);

    group.add(side, face);
    scene.add(group);
    return { group, material, sideMat, side, face };
  });

  // Pre-compile all 6 shader materials during idle warmup so zero compilation jank hits mid-scroll
  try { renderer.compile(scene, camera); } catch (_) {}

  const canvas = renderer.domElement;
  const fallback = () => host.classList.remove('is-3d');
  canvas.addEventListener('webglcontextlost', fallback);
  host.append(canvas);

  let last = -1;
  const clamp = (x) => Math.max(0, Math.min(1, x));
  const smooth = (x) => clamp(x) ** 2 * (3 - 2 * clamp(x));

  return (p, width) => {
    const size = Math.min(1080, Math.round(width * Math.min(1.75, Math.max(1.25, devicePixelRatio))));
    if (canvas.width !== size) {
      renderer.setSize(size, size, false);
      last = -1;
    }
    if (renderer.getContext().isContextLost()) return;
    if (Math.abs(p - last) < 0.0018 && host.classList.contains('is-3d')) return;
    last = p;

    const lift = smooth((p - 0.18) / 0.62);
    const split = smooth((p - 0.45) / 0.5);

    plates.forEach(({ group, material, sideMat, side, face }, i) => {
      const d = i + 1 - p;
      const weight = smooth(1 - Math.abs(d));
      const strength = i === 0 ? 1 - split + split * weight : weight;
      const alpha = (0.21 + 0.79 * strength) * (i ? split : 1);
      group.visible = alpha > 0.005;
      if (!group.visible) return;
      const offset = Math.sign(d) * (smooth(Math.abs(d)) * 0.395 + 0.18 * Math.max(0, Math.abs(d) - 1));
      group.position.y = -offset * split;
      group.rotation.set(-1.29 + 0.24 * lift, 0, 0.29 + 0.495 * lift);
      group.scale.setScalar(0.895 + 0.105 * strength);
      material.uniforms.opacity.value = alpha;
      material.uniforms.scan.value = 2.7 * (p - 0.48) - i * 2.7;
      material.uniforms.relief.value = i ? 0 : 0.195 - 0.05 * lift;
      sideMat.uniforms.opacity.value = alpha;
      // Fixed back-to-front order keeps the sheets continuous at crossings.
      side.renderOrder = (2 - i) * 2;
      face.renderOrder = side.renderOrder + 1;
    });

    renderer.render(scene, camera);
    host.classList.add('is-3d');
  };
}
