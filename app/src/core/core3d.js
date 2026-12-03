// 第二大腦 3D 本體（巴克球）共用模組
// 來源：design/burnish-3d/index.html 原型，形狀改為巴克球（截角二十面體，12 五邊形 + 20 六邊形）。
// 所有核心共用一個 WebGL renderer：逐一渲染後複製到各自的 2D canvas，多支手機同時顯示也只佔一個 WebGL context。
import * as THREE from 'three';

const TAU = Math.PI * 2;
const FOV = 30, HALF = Math.tan((FOV / 2) * Math.PI / 180);

/* ---------- 狀態定義 ---------- */
export const STATES = {
  standby:  { en: 'STANDBY',  zh: '待命',     speed: 0.22, amp: 0.035, amp2: 0,    wave: 1.2 },
  thinking: { en: 'THINKING', zh: '思考',     speed: 0.9,  amp: 0.15,  amp2: 0.11, wave: 6.0, agitate: 1 },
  syncing:  { en: 'SYNCING',  zh: '同步大腦', speed: 0.45, amp: 0.04,  amp2: 0,    wave: 2.5 },
  briefing: { en: 'BRIEFING', zh: '回應',     speed: 0.25, amp: 0.025, amp2: 0,    wave: 2.0 }
};
export const ORDER = ['standby', 'thinking', 'syncing', 'briefing'];
// 同步大腦時間軸：聚合成巴克球 → 金光由下往上 → 直接切到回應，邊說話邊散回球體
const G_IN = 1.0, SWEEP = 2.0, SYNC_TOTAL = G_IN + SWEEP;
const DUR = { standby: 3.6, thinking: 3.4, syncing: SYNC_TOTAL + 0.2, briefing: 4.2 };
const FRONT_FROM = -1.45, FRONT_TO = 1.45;
const SHAPE = { view: [0.2, 0.73, 0.65], dist: 5.8, boost: 1.9, fillAlpha: 0.6, edgeSize: 0.9, atomShare: 0.3, edgeShare: 0.25 };
const ATOM_R = 0.06;
const BG = { dark: '#0A0C0E', light: '#F3F5F8' };
// 金光三色：主色、前排／深處、掃描帶；淺色模式用較飽和的金，避免在淺底上偏褐
const GOLD = { dark: ['#FFC53D', '#E0A010', '#FFF2C4'], light: ['#FFBE1A', '#EBA000', '#FFD54F'] };

/* ---------- 顏色與共用 uniform ---------- */
const col = (h) => new THREE.Color(h);
const S = {
  uTime: { value: 0 }, uPointScale: { value: 1 }, uSizeBoost: { value: 1 }, uLight: { value: 0 },
  uFront: { value: -9 }, uAfter: { value: 0 }, uBand: { value: 0 },
  uAmp: { value: 0.035 }, uAmp2: { value: 0 }, uPh: { value: 0 }, uGather: { value: 0 },
  uPulse: { value: 0 }, uAgitate: { value: 0 }, uDensity: { value: 1.06 }, uFillAlpha: { value: SHAPE.fillAlpha }, uEdgeSize: { value: SHAPE.edgeSize },
  uRadius: { value: 1.1 }, uSize: { value: 0.034 },
  uBlue: { value: col('#AEC8FF') }, uDeep: { value: col('#1C3CA5') }, uAmber: { value: col('#F0B25A') }, uAmberDeep: { value: col('#C7832A') },
  uGold: { value: col('#FFD27A') }, uGoldDeep: { value: col('#B97A12') }, uWhiteGold: { value: col('#FFF4D6') }
};

const VERT = /* glsl */`
uniform float uPointScale, uSize, uSizeBoost, uLight, uFront, uAfter, uBand, uRadius, uTime;
uniform float uAmp, uAmp2, uPh, uGather, uPulse, uAgitate, uFillAlpha, uEdgeSize, uDensity;
uniform vec3 uBlue, uDeep, uAmber, uAmberDeep, uGold, uGoldDeep, uWhiteGold;
attribute vec2 aAng;
attribute vec3 aTarget;
attribute float aMemory;
attribute float aRand;
attribute float aOrder;
attribute float aFill;
varying vec3 vColor;
varying float vAlpha;
void main() {
  float k0 = 1.0 + uAmp * sin(3.0 * aAng.x + uPh) * sin(2.0 * aAng.y + uPh * 0.7)
                 + uAmp2 * sin(4.0 * aAng.x - uPh * 1.3) * sin(3.0 * aAng.y + uPh * 0.5);
  // 回應：整顆跟著音節脹縮，加上由下往上傳的聲波環
  k0 += uPulse * (0.6 + 0.4 * sin(aAng.y * 6.0 + uTime * 8.0));
  float g = smoothstep(aRand * 0.35, aRand * 0.35 + 0.65, uGather);
  vec3 t = aTarget * (1.0 + 0.012 * sin(uTime * 2.0 + aRand * 6.2832));
  // 思考：每顆粒子快速抖動
  vec3 jit = vec3(sin(uTime * 11.0 + aRand * 37.0), sin(uTime * 13.0 + aRand * 53.0), sin(uTime * 9.0 + aRand * 71.0)) * 0.035 * uAgitate * (1.0 - g);
  vec3 pos = mix(position * k0, t, g) + jit;

  vec4 world = modelMatrix * vec4(pos, 1.0);
  vec4 mv = viewMatrix * world;
  vec4 c = modelViewMatrix * vec4(0.0, 0.0, 0.0, 1.0);
  float depth = clamp((mv.z - c.z) / uRadius * 0.5 + 0.5, 0.0, 1.0);
  vec3 n = normalize(mv.xyz - c.xyz + vec3(1e-5));
  float hl = pow(max(dot(n, normalize(vec3(-0.45, 0.6, 0.66))), 0.0), 8.0);
  // 金光：前緣以下留下金色，前緣那一帶的粒子本身發亮（不畫線）
  float d = uFront - world.y;
  float gold = smoothstep(-0.25, 0.3, d) * uAfter;
  float band = exp(-(d / 0.16) * (d / 0.16)) * uBand;
  vec3 c3;
  if (uLight > 0.5) {
    c3 = mix(uBlue, uDeep, smoothstep(0.1, 0.8, depth));
    if (aMemory > 0.5) c3 = mix(uAmber, uAmberDeep, depth);
    float gm = smoothstep(0.0, 0.6, gold);
    c3 = mix(c3, mix(uGold, uGoldDeep, depth), gm);
    c3 = mix(c3, uWhiteGold, band * 0.8);
    c3 = mix(c3, vec3(1.0), hl * 0.5 * depth * (1.0 - gm));
    vAlpha = max(0.5 + 0.5 * depth, 0.9 * gm);
  } else {
    c3 = aMemory > 0.5 ? uAmber : uBlue;
    c3 = mix(c3, uGold, smoothstep(0.0, 0.6, gold));
    c3 = mix(c3, uWhiteGold, band);
    c3 += hl * 0.2;
    vAlpha = min(1.0, 0.12 + 0.88 * depth + gold * 0.35 + band);
  }
  // 補充粒子（原子、鍵棒、面）只在聚合時出現
  if (aFill > 0.5) vAlpha *= g * uFillAlpha;
  // 待命時只顯示部分粒子（記憶點保留），聚合時全部出現
  else if (aMemory < 0.5) vAlpha *= max(1.0 - smoothstep(uDensity - 0.06, uDensity, aOrder), g);
  vColor = c3;
  float s = uSize * uSizeBoost * mix(1.0, aFill > 0.5 ? 0.68 : uEdgeSize, g) * (aFill > 0.5 ? 0.72 : 1.0) * (aMemory > 0.5 ? 1.7 : 1.0) * (aFill > 1.5 ? 1.7 : 1.0) * (0.5 + 0.8 * depth) * (1.0 + gold * 0.3 + band * 1.1);
  gl_PointSize = s * uPointScale / -mv.z;
  gl_Position = projectionMatrix * mv;
}
`;
const FRAG = /* glsl */`
uniform float uLight;
varying vec3 vColor;
varying float vAlpha;
void main() {
  float r = length(gl_PointCoord - 0.5);
  if (r > 0.5 || vAlpha < 0.02) discard;
  if (uLight > 0.5) {
    if (r > 0.42) discard;
    gl_FragColor = vec4(vColor, vAlpha * (1.0 - smoothstep(0.34, 0.42, r)));
  } else {
    float a = 1.0 - smoothstep(0.0, 0.5, r);
    float core = 1.0 - smoothstep(0.0, 0.18, r);
    gl_FragColor = vec4(vColor + core * 0.25, min(1.0, a * a * vAlpha * 1.4));
  }
  #include <colorspace_fragment>
}
`;

/* ---------- 幾何 ---------- */
function rng(seed) { return () => { seed |= 0; seed = seed + 0x6D2B79F5 | 0; let t = Math.imul(seed ^ seed >>> 15, 1 | seed); t = t + Math.imul(t ^ t >>> 7, 61 | t) ^ t; return ((t ^ t >>> 14) >>> 0) / 4294967296; }; }
// 稜線均勻分布粒子（鍵棒），琥珀記憶點放在頂點（每個頂點最多 2 顆）
function shapeTargets(geo, mem, seed) {
  const n = mem.length, e = new THREE.EdgesGeometry(geo, 1).attributes.position.array;
  const segs = [], verts = new Map();
  let total = 0;
  for (let i = 0; i < e.length; i += 6) {
    const a = [e[i], e[i + 1], e[i + 2]], b = [e[i + 3], e[i + 4], e[i + 5]];
    const len = Math.hypot(b[0] - a[0], b[1] - a[1], b[2] - a[2]);
    if (len < 1e-4) continue;
    segs.push({ a, b, len, start: total }); total += len;
    for (const p of [a, b]) verts.set(p.map(v => v.toFixed(3)).join(','), p);
  }
  const vlist = [...verts.values()], r = rng(seed), out = new Float32Array(n * 3);
  const memIdx = [], plain = [];
  for (let i = 0; i < n; i++) (mem[i] ? memIdx : plain).push(i);
  const onVerts = memIdx.slice(0, vlist.length * 2);
  plain.push(...memIdx.slice(vlist.length * 2));
  for (let i = plain.length - 1; i > 0; i--) { const j = Math.floor(r() * (i + 1)); [plain[i], plain[j]] = [plain[j], plain[i]]; }
  const nEdge = plain.length;
  let si = 0;
  plain.forEach((idx, k) => {
    let p;
    if (k < nEdge) {
      const s = (k + 0.5) / nEdge * total;
      while (si < segs.length - 1 && segs[si].start + segs[si].len < s) si++;
      const g = segs[si], t = (s - g.start) / g.len;
      p = [0, 1, 2].map(j => g.a[j] + (g.b[j] - g.a[j]) * t);
    } else {
      const th = r() * TAU, ph = Math.acos(2 * r() - 1), rr = 0.13 * Math.cbrt(r());
      p = [rr * Math.sin(ph) * Math.cos(th), rr * Math.cos(ph), rr * Math.sin(ph) * Math.sin(th)];
    }
    out.set(p, idx * 3);
  });
  onVerts.forEach((idx, k) => {
    const v = vlist[k % vlist.length], j = k < vlist.length ? 0 : 0.035;
    out.set([v[0] + (r() - 0.5) * j, v[1] + (r() - 0.5) * j, v[2] + (r() - 0.5) * j], idx * 3);
  });
  return out;
}
// 原子：每個頂點周圍聚一小團粒子，像球棍模型的碳原子球
function atomTargets(geo, n, seed) {
  const e = new THREE.EdgesGeometry(geo, 1).attributes.position.array, verts = new Map(), r = rng(seed);
  for (let i = 0; i < e.length; i += 3) verts.set([e[i], e[i + 1], e[i + 2]].map(v => v.toFixed(3)).join(','), [e[i], e[i + 1], e[i + 2]]);
  const vlist = [...verts.values()], out = new Float32Array(n * 3);
  for (let i = 0; i < n; i++) {
    const v = vlist[i % vlist.length], th = r() * TAU, ph = Math.acos(2 * r() - 1), rr = ATOM_R * Math.cbrt(r());
    out.set([v[0] + rr * Math.sin(ph) * Math.cos(th), v[1] + rr * Math.cos(ph), v[2] + rr * Math.sin(ph) * Math.sin(th)], i * 3);
  }
  return out;
}
// 面上均勻撒點（依三角形面積加權），讓巴克球不只剩框架
function faceTargets(geo, n, seed) {
  const p = geo.attributes.position.array, r = rng(seed), tris = [], cum = [];
  const a = new THREE.Vector3(), b = new THREE.Vector3(), c = new THREE.Vector3(), ab = new THREE.Vector3(), ac = new THREE.Vector3();
  let total = 0;
  for (let i = 0; i < p.length; i += 9) {
    a.fromArray(p, i); b.fromArray(p, i + 3); c.fromArray(p, i + 6);
    total += ab.subVectors(b, a).cross(ac.subVectors(c, a)).length() / 2;
    tris.push([a.clone(), b.clone(), c.clone()]); cum.push(total);
  }
  const out = new Float32Array(n * 3);
  for (let i = 0; i < n; i++) {
    const t = r() * total;
    let lo = 0, hi = cum.length - 1;
    while (lo < hi) { const m = (lo + hi) >> 1; if (cum[m] < t) lo = m + 1; else hi = m; }
    const [A, B, C] = tris[lo];
    let u = r(), v = r();
    if (u + v > 1) { u = 1 - u; v = 1 - v; }
    out.set([A.x + (B.x - A.x) * u + (C.x - A.x) * v, A.y + (B.y - A.y) * u + (C.y - A.y) * v, A.z + (B.z - A.z) * u + (C.z - A.z) * v], i * 3);
  }
  return out;
}
// 沿稜線均勻排點，用來加粗稜線
function edgePoints(geo, n) {
  const e = new THREE.EdgesGeometry(geo, 1).attributes.position.array, segs = [];
  let total = 0;
  for (let i = 0; i < e.length; i += 6) {
    const len = Math.hypot(e[i + 3] - e[i], e[i + 4] - e[i + 1], e[i + 5] - e[i + 2]);
    if (len > 1e-4) { segs.push({ i, len, start: total }); total += len; }
  }
  const out = new Float32Array(n * 3);
  let si = 0;
  for (let k = 0; k < n; k++) {
    const s = (k + 0.5) / n * total;
    while (si < segs.length - 1 && segs[si].start + segs[si].len < s) si++;
    const g = segs[si], t = (s - g.start) / g.len;
    for (let j = 0; j < 3; j++) out[k * 3 + j] = e[g.i + j] + (e[g.i + 3 + j] - e[g.i + j]) * t;
  }
  return out;
}
// 最遠點取樣：每次挑離已選粒子最遠的點，依挑選順序給 0–1；任何前綴都均勻分布，待命時粒子才會均勻變少
function farthestOrder(pos, n) {
  const order = new Float32Array(n), dist = new Float32Array(n).fill(Infinity);
  let cur = 0;
  for (let k = 0; k < n; k++) {
    order[cur] = k / n; dist[cur] = -1;
    let best = -1, next = 0;
    for (let i = 0; i < n; i++) {
      if (dist[i] < 0) continue;
      const dx = pos[i * 3] - pos[cur * 3], dy = pos[i * 3 + 1] - pos[cur * 3 + 1], dz = pos[i * 3 + 2] - pos[cur * 3 + 2];
      dist[i] = Math.min(dist[i], dx * dx + dy * dy + dz * dz);
      if (dist[i] > best) { best = dist[i]; next = i; }
    }
    cur = next;
  }
  return order;
}
function radialTexture(stops) {
  const c = document.createElement('canvas'); c.width = c.height = 128;
  const g = c.getContext('2d'), grd = g.createRadialGradient(64, 64, 0, 64, 64, 64);
  stops.forEach(([o, s]) => grd.addColorStop(o, s));
  g.fillStyle = grd; g.fillRect(0, 0, 128, 128);
  const t = new THREE.CanvasTexture(c); t.colorSpace = THREE.SRGBColorSpace; return t;
}

/* ---------- 場景（所有核心共用） ---------- */
const scene = new THREE.Scene();
scene.background = new THREE.Color(BG.dark);
const rootG = new THREE.Group(), userG = new THREE.Group(), tiltG = new THREE.Group(), spinG = new THREE.Group();
scene.add(rootG); rootG.add(userG); userG.add(tiltG); tiltG.add(spinG);
tiltG.rotation.x = 0.32;

const glow = new THREE.Sprite(new THREE.SpriteMaterial({
  map: radialTexture([[0, 'rgba(255,255,255,1)'], [0.25, 'rgba(255,255,255,0.45)'], [0.6, 'rgba(255,255,255,0.08)'], [1, 'rgba(255,255,255,0)']]),
  blending: THREE.AdditiveBlending, depthWrite: false, transparent: true
}));
userG.add(glow);

// 深度縮短：太深時靠近鏡頭的那一端會超出畫布底部被切掉
const shadow = new THREE.Mesh(new THREE.PlaneGeometry(2.8, 1.5), new THREE.MeshBasicMaterial({
  map: radialTexture([[0, 'rgba(0,0,0,1)'], [0.45, 'rgba(0,0,0,0.45)'], [1, 'rgba(0,0,0,0)']]),
  color: '#1C2A4A', transparent: true, depthWrite: false, opacity: 0.22
}));
shadow.rotation.x = -Math.PI / 2; shadow.position.y = -1.42; scene.add(shadow);

// 巴克球（截角二十面體）：把二十面體每條稜切成三等分，原頂點變 12 個五邊形、原面變 20 個六邊形
function buckyballGeometry(radius) {
  const ico = new THREE.IcosahedronGeometry(1, 0).attributes.position.array, V = [], keyOf = new Map(), faces = [];
  const id = (i) => { const k = [ico[i], ico[i + 1], ico[i + 2]].map(v => v.toFixed(4)).join(','); if (!keyOf.has(k)) { keyOf.set(k, V.length); V.push(new THREE.Vector3().fromArray(ico, i)); } return keyOf.get(k); };
  for (let i = 0; i < ico.length; i += 9) faces.push([id(i), id(i + 3), id(i + 6)]);
  const pt = (a, b) => a < b ? V[a].clone().lerp(V[b], 1 / 3) : V[b].clone().lerp(V[a], 2 / 3);
  const polys = faces.map(([a, b, c]) => [pt(a, b), pt(b, a), pt(b, c), pt(c, b), pt(c, a), pt(a, c)]);
  V.forEach((v, i) => {
    const nb = new Set();
    faces.forEach(f => { if (f.includes(i)) f.forEach(j => j !== i && nb.add(j)); });
    const u = new THREE.Vector3().crossVectors(v, new THREE.Vector3(0, Math.abs(v.y) < 0.9 ? 1 : 0, Math.abs(v.y) < 0.9 ? 0 : 1)).normalize(), w = new THREE.Vector3().crossVectors(v, u);
    polys.push([...nb].map(j => pt(i, j)).sort((p, q) => Math.atan2(p.dot(w), p.dot(u)) - Math.atan2(q.dot(w), q.dot(u))));
  });
  const s = radius / polys[0][0].length(), out = [], n = new THREE.Vector3(), e1 = new THREE.Vector3(), e2 = new THREE.Vector3();
  for (const p of polys) for (let k = 1; k < p.length - 1; k++) {
    let tri = [p[0], p[k], p[k + 1]];
    n.crossVectors(e1.subVectors(tri[1], tri[0]), e2.subVectors(tri[2], tri[0]));
    if (n.dot(tri[0]) < 0) tri = [tri[0], tri[2], tri[1]];
    tri.forEach(q => out.push(q.x * s, q.y * s, q.z * s));
  }
  const g = new THREE.BufferGeometry();
  g.setAttribute('position', new THREE.Float32BufferAttribute(out, 3));
  return g;
}
const N = 760, FN = 3000;
const shapeGeo = buckyballGeometry(0.98);
const MEM = new Float32Array(N);
const sphereGeo = new THREE.BufferGeometry();
{
  const pos = new Float32Array(N * 3), ang = new Float32Array(N * 2), rnd = new Float32Array(N), r = rng(7);
  for (let i = 0; i < N; i++) {
    const y = 1 - (i / (N - 1)) * 2, rad = Math.sqrt(1 - y * y), th = i * 2.399963;
    const x = Math.cos(th) * rad, z = Math.sin(th) * rad;
    pos.set([x, y, z], i * 3); ang.set([Math.atan2(z, x), Math.acos(y)], i * 2);
    MEM[i] = i % 11 === 0 ? 1 : 0; rnd[i] = r();
  }
  sphereGeo.setAttribute('position', new THREE.BufferAttribute(pos, 3));
  sphereGeo.setAttribute('aAng', new THREE.BufferAttribute(ang, 2));
  sphereGeo.setAttribute('aMemory', new THREE.BufferAttribute(MEM, 1));
  sphereGeo.setAttribute('aRand', new THREE.BufferAttribute(rnd, 1));
  sphereGeo.setAttribute('aOrder', new THREE.BufferAttribute(farthestOrder(pos, N), 1));
  sphereGeo.setAttribute('aFill', new THREE.BufferAttribute(new Float32Array(N), 1));
  // 琥珀記憶點落在巴克球 60 個頂點上
  sphereGeo.setAttribute('aTarget', new THREE.BufferAttribute(shapeTargets(shapeGeo, MEM, 15), 3));
}
// 補充粒子：球體狀態時藏在球內看不見，聚合時飛到巴克球的頂點（原子）、稜線與面上
const fillGeo = new THREE.BufferGeometry();
{
  const pos = new Float32Array(FN * 3), ang = new Float32Array(FN * 2), rnd = new Float32Array(FN), r = rng(99);
  for (let i = 0; i < FN; i++) {
    const th = r() * TAU, ph = Math.acos(2 * r() - 1), rr = 0.25 + 0.7 * Math.cbrt(r());
    pos.set([rr * Math.sin(ph) * Math.cos(th), rr * Math.cos(ph), rr * Math.sin(ph) * Math.sin(th)], i * 3);
    ang.set([th, ph], i * 2); rnd[i] = r();
  }
  const na = Math.round(FN * SHAPE.atomShare), ne = Math.round(FN * SHAPE.edgeShare), tgt = new Float32Array(FN * 3);
  tgt.set(atomTargets(shapeGeo, na, 55));
  tgt.set(edgePoints(shapeGeo, ne), na * 3);
  tgt.set(faceTargets(shapeGeo, FN - na - ne, 77), (na + ne) * 3);
  fillGeo.setAttribute('position', new THREE.BufferAttribute(pos, 3));
  fillGeo.setAttribute('aAng', new THREE.BufferAttribute(ang, 2));
  fillGeo.setAttribute('aMemory', new THREE.BufferAttribute(new Float32Array(FN), 1));
  fillGeo.setAttribute('aRand', new THREE.BufferAttribute(rnd, 1));
  fillGeo.setAttribute('aOrder', new THREE.BufferAttribute(new Float32Array(FN), 1));
  fillGeo.setAttribute('aFill', new THREE.BufferAttribute(new Float32Array(FN).fill(1).fill(2, 0, na), 1));
  fillGeo.setAttribute('aTarget', new THREE.BufferAttribute(tgt, 3));
}
const pointMat = new THREE.ShaderMaterial({ uniforms: S, vertexShader: VERT, fragmentShader: FRAG, transparent: true, depthWrite: false, blending: THREE.AdditiveBlending });
spinG.add(new THREE.Points(sphereGeo, pointMat), new THREE.Points(fillGeo, pointMat));

// Logo 角度：把巴克球的 view 方向轉到正對相機
const tiltInv = new THREE.Quaternion().setFromEuler(tiltG.rotation).invert();
function logoQuat(camera, look) {
  const mo = new THREE.Matrix4().lookAt(new THREE.Vector3(...SHAPE.view).normalize(), new THREE.Vector3(), new THREE.Vector3(0, 1, 0));
  const camDir = camera.position.clone().sub(look).normalize();
  const mw = new THREE.Matrix4().lookAt(camDir, new THREE.Vector3(), new THREE.Vector3(0, 1, 0));
  return new THREE.Quaternion().setFromRotationMatrix(mw.multiply(mo.invert())).multiply(tiltInv);
}
const LOOK = new THREE.Vector3(0, -0.1, 0);
const camera = new THREE.PerspectiveCamera(FOV, 1, 0.1, 50);
camera.position.set(0, 0.85, 6.1); camera.lookAt(LOOK);
const LOGO_Q = logoQuat(camera, LOOK);

let renderer = null, rSize = 0;
function getRenderer(size) {
  if (!renderer) {
    renderer = new THREE.WebGLRenderer({ antialias: true, powerPreference: 'high-performance' });
    renderer.setPixelRatio(1);
  }
  if (size > rSize) { rSize = Math.max(size, 512); renderer.setSize(rSize, rSize, false); }
  return renderer;
}
export function webglAvailable() {
  try { getRenderer(1); return true; } catch (e) { return false; }
}

/* ---------- 主題、減少動態效果 ---------- */
let theme = 'dark';
let reduced = matchMedia('(prefers-reduced-motion: reduce)').matches, forcedReduced = false;
export const isReduced = () => reduced || forcedReduced;
function applyTheme(t) {
  const light = t === 'light';
  S.uLight.value = light ? 1 : 0;
  scene.background.set(BG[t]);
  S.uGold.value.set(GOLD[t][0]); S.uGoldDeep.value.set(GOLD[t][1]); S.uWhiteGold.value.set(GOLD[t][2]);
  pointMat.blending = light ? THREE.NormalBlending : THREE.AdditiveBlending;
  pointMat.depthWrite = light;
  glow.material.blending = light ? THREE.NormalBlending : THREE.AdditiveBlending;
  shadow.visible = light;
}
export function setTheme(t) { theme = t; applyTheme(t); refreshStatic(); }
export function setReducedMotion(b) { forcedReduced = b; restart(); }
matchMedia('(prefers-reduced-motion: reduce)').addEventListener('change', (e) => { reduced = e.matches; restart(); });

/* ---------- 單一核心的狀態機 ---------- */
const ease = (x) => x * x * (3 - 2 * x);
const clamp01 = (x) => Math.max(0, Math.min(1, x));
function syncAt(t) {
  const gather = t < G_IN ? ease(t / G_IN) : 1;
  const p = clamp01((t - G_IN) / SWEEP);
  const front = t < G_IN ? -9 : FRONT_FROM + (FRONT_TO - FRONT_FROM) * p;
  const band = t > G_IN && t < G_IN + SWEEP ? Math.pow(Math.sin(p * Math.PI), 0.3) : 0;
  return { gather, front, band, after: 1 };
}
// 說話節奏：每秒約 4 個音節，句子之間有停頓
function speechEnv(t) {
  const phrase = t % 3.1;
  if (phrase > 2.4) return 0;
  const fade = Math.min(1, phrase / 0.15, (2.4 - phrase) / 0.2);
  const syl = Math.pow(Math.abs(Math.sin(t * Math.PI * 2.2 + Math.sin(t * 1.3) * 1.4)), 1.6);
  return fade * syl * (0.65 + 0.35 * Math.sin(t * 0.9 + 1));
}

const cores = new Set();
const qa = new THREE.Quaternion(), AX = new THREE.Vector3(1, 0, 0), AY = new THREE.Vector3(0, 1, 0);

// opts: state（固定狀態，或 'auto' 依 order 輪播）、order、boost（粒子大小）、density（待命時顯示比例）、
//       speed（旋轉倍率）、draggable、onState(key)
export function mountCore(el, opts = {}) {
  const canvas = el.querySelector('canvas') || el.appendChild(document.createElement('canvas'));
  const ctx = canvas.getContext('2d');
  const c = {
    el, canvas, ctx, visible: true, px: 0,
    order: opts.order || ORDER, boost: opts.boost ?? 1.3, standbyDensity: opts.density ?? 0.45, speedMul: opts.speed ?? 1,
    onState: opts.onState || (() => {}), chainSync: opts.chainSync ?? true,
    auto: !opts.state || opts.state === 'auto', cur: 'standby', stateT: 0, T: Math.random() * 10,
    q: new THREE.Quaternion(),
    E: { speed: 0.22, amp: 0.035, amp2: 0, pulse: 0, agitate: 0, density: 0.45, wave: 1.2, ph: 0, angle: 0.4, gather: 0, front: -9, after: 0, band: 0, speak: 0, glow: 0.5, breathe: 1 },
    drag: { active: false, vx: 0, vy: 0, lx: 0, ly: 0, lt: 0 },
    setState(k, fromAuto) {
      c.cur = k; c.stateT = 0;
      if (!fromAuto) c.auto = false;
      c.onState(k, c.auto);
      if (isReduced()) { applyStatic(c); draw(c); }
    },
    play() { c.auto = true; c.setState(c.order[0], true); },
    resize,
    destroy() { cores.delete(c); io.unobserve(el); ro.unobserve(el); }
  };
  function resize() {
    const w = el.clientWidth;
    c.px = Math.max(1, Math.round(w * Math.min(devicePixelRatio, 2)));
    canvas.width = canvas.height = c.px;
    if (c.hit) {
      // 拖動熱區：物件投影到畫面上的圓
      const rPx = 1.3 / (camera.position.length() * HALF) * w / 2;
      const v = new THREE.Vector3(0, 0, 0).project(camera), cx = (v.x + 1) / 2 * w, cy = (1 - v.y) / 2 * w;
      Object.assign(c.hit.style, { left: cx - rPx + 'px', top: cy - rPx + 'px', width: rPx * 2 + 'px', height: rPx * 2 + 'px' });
    }
    draw(c);
  }
  if (opts.draggable) enableDrag(c);
  cores.add(c);
  io.observe(el); ro.observe(el);
  c.setState(c.auto ? c.order[0] : opts.state, c.auto);
  if (isReduced()) applyStatic(c);
  return c;
}

function rotateBy(c, ay, ax) {
  c.q.premultiply(qa.setFromAxisAngle(AY, ay));
  c.q.premultiply(qa.setFromAxisAngle(AX, ax));
}
function enableDrag(c) {
  const hit = document.createElement('div');
  hit.className = 'core-hit'; hit.setAttribute('aria-label', '拖動旋轉 3D 本體');
  Object.assign(hit.style, { position: 'absolute', borderRadius: '50%', touchAction: 'none', cursor: 'grab' });
  c.el.appendChild(hit); c.hit = hit;
  const d = c.drag;
  hit.addEventListener('pointerdown', (e) => {
    hit.setPointerCapture(e.pointerId); hit.style.cursor = 'grabbing';
    Object.assign(d, { active: true, vx: 0, vy: 0, lx: e.clientX, ly: e.clientY, lt: performance.now() });
  });
  hit.addEventListener('pointermove', (e) => {
    if (!d.active) return;
    const now = performance.now(), dt = Math.max(1, now - d.lt) / 1000;
    const per = 4.2 / c.canvas.getBoundingClientRect().height;
    const ay = (e.clientX - d.lx) * per, ax = (e.clientY - d.ly) * per;
    rotateBy(c, ay, ax);
    d.vx = d.vx * 0.6 + (ay / dt) * 0.4; d.vy = d.vy * 0.6 + (ax / dt) * 0.4;
    d.lx = e.clientX; d.ly = e.clientY; d.lt = now;
    if (isReduced()) { d.vx = d.vy = 0; draw(c); }
  });
  const end = () => {
    if (!d.active) return;
    d.active = false; hit.style.cursor = 'grab';
    if (performance.now() - d.lt > 80 || isReduced()) d.vx = d.vy = 0;
  };
  hit.addEventListener('pointerup', end); hit.addEventListener('pointercancel', end);
}

function step(c, dt) {
  const E = c.E;
  c.T += dt; c.stateT += dt;
  if (c.auto && c.stateT > DUR[c.cur]) c.setState(c.order[(c.order.indexOf(c.cur) + 1) % c.order.length], true);
  if (c.chainSync && c.cur === 'syncing' && c.stateT > SYNC_TOTAL) c.setState('briefing', true);
  // 對話畫面（不接回應）：結果還沒到時維持聚合，金光重複由下往上掃
  if (!c.chainSync && c.cur === 'syncing' && c.stateT > SYNC_TOTAL) c.stateT = G_IN;
  const cur = c.cur, st = STATES[cur], k = 1 - Math.exp(-dt * 3.5), kf = 1 - Math.exp(-dt * 12);
  E.speak += ((cur === 'briefing' ? speechEnv(c.T) : 0) - E.speak) * kf;
  E.speed += (st.speed * c.speedMul - E.speed) * k;
  E.amp += (st.amp - E.amp) * k;
  E.pulse += ((cur === 'briefing' ? 0.11 * E.speak : 0) - E.pulse) * kf;
  E.agitate += ((st.agitate || 0) - E.agitate) * k;
  E.density += ((cur === 'standby' ? c.standbyDensity : 1.06) - E.density) * k;
  E.amp2 += (st.amp2 - E.amp2) * k;
  E.wave += (st.wave - E.wave) * k;
  E.ph += dt * E.wave;
  const s = cur === 'syncing' ? syncAt(c.stateT) : null;
  E.gather = s ? s.gather : E.gather + (0 - E.gather) * k;
  E.after = s ? s.after : E.after + (0 - E.after) * k;
  E.front = s ? s.front : E.front; E.band = s ? s.band : 0;
  const glowT = cur === 'standby' ? 0.45 + 0.06 * Math.sin(c.T * 1.6) : cur === 'thinking' ? 0.62 + 0.14 * Math.sin(E.ph) : cur === 'syncing' ? 0.6 + 0.45 * E.after : 0.45 + 0.5 * E.speak;
  E.glow += (glowT - E.glow) * (cur === 'briefing' ? kf : k);
  E.breathe += ((cur === 'standby' ? 1 : 0.4) - E.breathe) * k;
  E.angle += dt * E.speed * (1 - E.gather * 0.9);
  // 聚合時轉到 Logo 角度
  const d = c.drag;
  if (E.gather > 0.01 && !d.active) {
    const a = Math.min(1, dt * 4 * E.gather);
    E.angle += (Math.round(E.angle / TAU) * TAU - E.angle) * a;
    c.q.slerp(LOGO_Q, a);
    d.vx = d.vy = 0;
  }
  if (!d.active && (Math.abs(d.vx) + Math.abs(d.vy) > 1e-4)) {
    rotateBy(c, d.vx * dt, d.vy * dt);
    const damp = Math.exp(-dt * 2.4); d.vx *= damp; d.vy *= damp;
  }
}
function apply(c) {
  const E = c.E;
  S.uTime.value = c.T; S.uAmp.value = E.amp; S.uAmp2.value = E.amp2; S.uPh.value = E.ph;
  S.uPulse.value = E.pulse; S.uAgitate.value = E.agitate; S.uDensity.value = E.density;
  S.uGather.value = E.gather; S.uFront.value = E.front; S.uAfter.value = E.after; S.uBand.value = E.band;
  userG.quaternion.copy(c.q);
  spinG.rotation.y = E.angle;
  rootG.scale.setScalar((1 + 0.016 * E.breathe * Math.sin(c.T * 1.6)));
  const goldMix = E.after * (E.front > -1.5 ? clamp01((E.front - FRONT_FROM) / (FRONT_TO - FRONT_FROM)) : 0);
  glow.scale.setScalar(2.6 * (0.9 + 0.25 * E.glow) * (1 - 0.3 * E.gather));
  if (theme === 'dark') {
    glow.material.color.copy(S.uBlue.value).lerp(S.uGold.value, goldMix);
    glow.material.opacity = 0.18 + 0.32 * E.glow;
  } else {
    glow.material.color.copy(S.uDeep.value).lerp(S.uGoldDeep.value, goldMix);
    glow.material.opacity = 0.05 + 0.08 * E.glow;
  }
  shadow.scale.setScalar(1 - E.gather * 0.12);
}
// 減少動態效果：每個狀態一張靜止畫面；同步大腦顯示聚合後的 Logo 角度
function applyStatic(c) {
  const E = c.E, cur = c.cur, st = STATES[cur];
  Object.assign(E, { amp: st.amp, amp2: st.amp2, pulse: cur === 'briefing' ? 0.07 : 0, agitate: st.agitate || 0, density: cur === 'standby' ? c.standbyDensity : 1.06, ph: 0.9, speak: 0, gather: 0, front: -9, after: 0, band: 0, breathe: 0, angle: 0.4 });
  E.glow = { standby: 0.45, thinking: 0.65, syncing: 0.95, briefing: 0.75 }[cur];
  if (cur === 'syncing') { Object.assign(E, { gather: 1, front: 9, after: 1, angle: 0 }); c.q.copy(LOGO_Q); }
}

function draw(c) {
  if (!c.px || !c.visible) return;
  const r = getRenderer(c.px), size = c.px;
  r.setViewport(0, rSize - size, size, size);
  r.setScissor(0, rSize - size, size, size);
  r.setScissorTest(true);
  S.uPointScale.value = size / (2 * HALF);
  S.uSizeBoost.value = c.boost;
  apply(c);
  r.render(scene, camera);
  c.ctx.drawImage(r.domElement, 0, 0, size, size, 0, 0, size, size);
}

/* ---------- App 圖示：聚合後的巴克球，以 Logo 角度渲染 ---------- */
export function renderIcon(t, size = 1024) {
  const r = getRenderer(size);
  const cam = new THREE.PerspectiveCamera(FOV, 1, 0.1, 50), look = new THREE.Vector3(0, -0.06, 0);
  cam.position.set(0, 0.45, SHAPE.dist); cam.lookAt(look);
  const c = { T: 0, q: logoQuat(cam, look), E: { amp: 0.03, amp2: 0, ph: 0.9, pulse: 0, agitate: 0, density: 1.06, gather: 1, front: -9, after: 0, band: 0, breathe: 0, glow: 0.8, angle: 0 } };
  applyTheme(t); const saved = theme; theme = t;
  r.setViewport(0, rSize - size, size, size); r.setScissor(0, rSize - size, size, size); r.setScissorTest(true);
  S.uPointScale.value = size / (2 * HALF); S.uSizeBoost.value = SHAPE.boost;
  apply(c);
  r.render(scene, cam);
  const out = document.createElement('canvas'); out.width = out.height = size;
  out.getContext('2d').drawImage(r.domElement, 0, 0, size, size, 0, 0, size, size);
  theme = saved; applyTheme(saved);
  return out;
}

/* ---------- 尺寸、可見度、迴圈 ---------- */
const byEl = (el) => [...cores].find(c => c.el === el);
const io = new IntersectionObserver((ents) => ents.forEach(en => {
  const c = byEl(en.target); if (!c) return;
  c.visible = en.isIntersecting;
  if (c.visible) draw(c);
}), { rootMargin: '100px' });
const ro = new ResizeObserver((ents) => ents.forEach(en => { const c = byEl(en.target); if (c) c.resize(); }));

function refreshStatic() {
  for (const c of cores) { if (isReduced()) applyStatic(c); draw(c); }
}
let raf = 0, last = 0;
function frame(now) {
  const dt = Math.min((now - last) / 1000, 0.1); last = now;
  for (const c of cores) if (c.visible) { step(c, dt); draw(c); }
  raf = requestAnimationFrame(frame);
}
function restart() {
  cancelAnimationFrame(raf);
  if (isReduced()) refreshStatic();
  else { last = performance.now(); raf = requestAnimationFrame(frame); }
}
restart();
// 驗證用：背景分頁的 requestAnimationFrame 會被節流，可用這個手動推進時間
window.__core3d = { cores, advance(sec) { for (let t = 0; t < sec; t += 1 / 30) for (const c of cores) if (c.visible) step(c, 1 / 30); cores.forEach(draw); } };
