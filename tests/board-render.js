// Rendert eine Dartscheibe aus einem schrägen Kamerawinkel (für Tests der Ausrichtung).
'use strict';

const D2R = Math.PI / 180;

function cameraHomography({ width, height, yaw = 0, pitch = 0, roll = 0, distance = 900, focal = 0.9, shiftX = 0, shiftY = 0 }) {
  const cy = Math.cos(yaw * D2R), sy = Math.sin(yaw * D2R);
  const cp = Math.cos(pitch * D2R), sp = Math.sin(pitch * D2R);
  const cr = Math.cos(roll * D2R), sr = Math.sin(roll * D2R);
  const mul = (a, b) => [0, 1, 2].map(i => [0, 1, 2].map(j => a[i][0] * b[0][j] + a[i][1] * b[1][j] + a[i][2] * b[2][j]));
  const Ry = [[cy, 0, sy], [0, 1, 0], [-sy, 0, cy]];
  const Rx = [[1, 0, 0], [0, cp, -sp], [0, sp, cp]];
  const Rz = [[cr, -sr, 0], [sr, cr, 0], [0, 0, 1]];
  const R = mul(Rz, mul(Rx, Ry));
  const f = focal * Math.max(width, height);
  const t = [shiftX, shiftY, distance];
  // H = K [r1 r2 t]
  const M = [[R[0][0], R[0][1], t[0]], [R[1][0], R[1][1], t[1]], [R[2][0], R[2][1], t[2]]];
  const K = [[f, 0, width / 2], [0, f, height / 2], [0, 0, 1]];
  const H = mul(K, M);
  return [H[0][0], H[0][1], H[0][2], H[1][0], H[1][1], H[1][2], H[2][0], H[2][1], H[2][2]];
}

function invert(m) {
  const [a, b, c, d, e, f, g, h, i] = m, A = e * i - f * h, B = -(d * i - f * g), C = d * h - e * g, D = a * A + b * B + c * C;
  return [A / D, -(b * i - c * h) / D, (b * f - c * e) / D, B / D, (a * i - c * g) / D, -(a * f - c * d) / D, C / D, -(a * h - b * g) / D, (a * e - b * d) / D];
}

const apply = (m, x, y) => { const w = m[6] * x + m[7] * y + m[8]; return [(m[0] * x + m[1] * y + m[2]) / w, (m[3] * x + m[4] * y + m[5]) / w] };

const BLACK = [28, 27, 26], CREAM = [228, 214, 182], RED = [196, 34, 40], GREEN = [22, 128, 62], WALL = [150, 142, 132], WIRE = [190, 190, 190];

function boardColor(x, y, opts) {
  const r = Math.hypot(x, y);
  if (opts.darts) for (const d of opts.darts) {
    // Pfeil als Linie von der Spitze nach oben-außen, mit breitem Flight am Ende
    const dx = x - d.x, dy = y - d.y, along = dx * d.ux + dy * d.uy, across = Math.abs(-dx * d.uy + dy * d.ux);
    if (along > 0 && along < 110 && across < 2.5) return [60, 60, 70];
    if (along >= 110 && along < 150 && across < 14) return d.color;
  }
  if (r > 225) return WALL;
  if (r > 170) {
    if (opts.numbers && r > 185 && r < 210) {
      const a = (Math.atan2(x, -y) / D2R + 360 + 9) % 18;
      if (a > 6 && a < 12) return [235, 235, 235];
    }
    return BLACK;
  }
  if (r < 6.35) return RED;
  if (r < 15.9) return GREEN;
  const theta = (Math.atan2(x, -y) / D2R + 360) % 360, k = Math.floor((theta + 9) / 18) % 20, even = k % 2 === 0;
  const boundary = Math.abs(((theta + 9) % 18) - 9) > 8.85 || [99, 107, 162].some(b => Math.abs(r - b) < .5);
  if (opts.wires && boundary) return WIRE;
  if (r < 99 || (r >= 107 && r < 162)) return even ? BLACK : CREAM;
  return even ? RED : GREEN;
}

function renderBoard(opts) {
  const { width, height } = opts;
  const H = cameraHomography(opts), Hi = invert(H);
  const rgba = new Uint8ClampedArray(width * height * 4);
  let seed = opts.seed || 1;
  const rand = () => (seed = (seed * 16807) % 2147483647) / 2147483647;
  const sub = [.25, .75];
  for (let y = 0; y < height; y++) for (let x = 0; x < width; x++) {
    const acc = [0, 0, 0];
    for (const oy of sub) for (const ox of sub) {
      const [bx, by] = apply(Hi, x + ox, y + oy), c = boardColor(bx, by, opts);
      acc[0] += c[0]; acc[1] += c[1]; acc[2] += c[2];
    }
    if (opts.clutter) for (const c of opts.clutter) if (x >= c.x && x < c.x + c.w && y >= c.y && y < c.y + c.h) { acc[0] = c.color[0] * 4; acc[1] = c.color[1] * 4; acc[2] = c.color[2] * 4 }
    const light = (opts.light || 1) * (1 + (opts.gradient || 0) * (x / width - .5));
    const noise = opts.noise || 0, j = (y * width + x) * 4;
    for (let k = 0; k < 3; k++) rgba[j + k] = acc[k] / 4 * light + (rand() - .5) * 2 * noise;
    rgba[j + 3] = 255;
  }
  return { rgba, H };
}

module.exports = { renderBoard, cameraHomography, apply, invert };
