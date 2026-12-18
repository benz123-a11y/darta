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

// Volles Kameramodell (für Objekte, die aus der Scheibe herausragen, z. B. Pfeile)
function cameraModel(opts) {
  const { width, height, yaw = 0, pitch = 0, roll = 0, distance = 900, focal = 0.9, shiftX = 0, shiftY = 0 } = opts;
  const cy = Math.cos(yaw * D2R), sy = Math.sin(yaw * D2R);
  const cp = Math.cos(pitch * D2R), sp = Math.sin(pitch * D2R);
  const cr = Math.cos(roll * D2R), sr = Math.sin(roll * D2R);
  const mul = (a, b) => [0, 1, 2].map(i => [0, 1, 2].map(j => a[i][0] * b[0][j] + a[i][1] * b[1][j] + a[i][2] * b[2][j]));
  const R = mul([[cr, -sr, 0], [sr, cr, 0], [0, 0, 1]], mul([[1, 0, 0], [0, cp, -sp], [0, sp, cp]], [[cy, 0, sy], [0, 1, 0], [-sy, 0, cy]]));
  const f = focal * Math.max(width, height), t = [shiftX, shiftY, distance];
  // Scheibenkoordinaten in mm: x rechts, y unten, z < 0 = zur Kamera/zum Werfer hin
  const toCam = (x, y, z) => [0, 1, 2].map(i => R[i][0] * x + R[i][1] * y + R[i][2] * z + t[i]);
  return {
    f, toCam,
    project(x, y, z) { const c = toCam(x, y, z); return [f * c[0] / c[2] + width / 2, f * c[1] / c[2] + height / 2, c[2]] }
  };
}

// Pfeil steckt mit der Spitze bei (x, y) in der Scheibe und ragt zur Kamera hin heraus.
// tiltX/tiltY in Grad neigen den Pfeil (Flight meist etwas nach oben).
function dartParts(d) {
  const tx = (d.tiltX || 0) * D2R, ty = (d.tiltY === undefined ? 12 : d.tiltY) * D2R;
  let ax = Math.sin(tx), ay = -Math.sin(ty), az = -Math.cos(tx) * Math.cos(ty);
  const n = Math.hypot(ax, ay, az); ax /= n; ay /= n; az /= n;
  // zwei Querrichtungen für den Flight
  let ux = 1, uy = 0, uz = 0; const dot = ux * ax; ux -= dot * ax; uy -= dot * ay; uz -= dot * az;
  const un = Math.hypot(ux, uy, uz); ux /= un; uy /= un; uz /= un;
  const vx = ay * uz - az * uy, vy = az * ux - ax * uz, vz = ax * uy - ay * ux;
  const rot = (d.spin || 30) * D2R, c = Math.cos(rot), s = Math.sin(rot);
  const u = [ux * c + vx * s, uy * c + vy * s, uz * c + vz * s], v = [-ux * s + vx * c, -uy * s + vy * c, -uz * s + vz * c];
  return { axis: [ax, ay, az], u, v, parts: [
    { from: 0, to: 16, r: 1.2, color: [170, 170, 175] },           // Spitze
    { from: 16, to: 62, r: 3.6, color: d.barrel || [95, 95, 102] }, // Barrel
    { from: 62, to: 97, r: 1.8, color: d.shaft || [30, 30, 34] },   // Schaft
    { from: 97, to: 140, flight: 17, color: d.color || [40, 90, 200] } // Flight
  ] };
}

function drawDarts(rgba, width, height, darts, cam, opts = {}) {
  for (const d of darts) {
    const { axis, u, v, parts } = dartParts(d);
    const at = (s, ou = 0, ov = 0) => [d.x + axis[0] * s + u[0] * ou + v[0] * ov, d.y + axis[1] * s + u[1] * ou + v[1] * ov, axis[2] * s + u[2] * ou + v[2] * ov];
    if (opts.shadow) { // Schatten auf der Scheibe, Licht von oben (einmal abdunkeln, nicht aufaddieren)
      const shade = new Float32Array(width * height);
      for (let s = 0; s < 140; s += .6) {
        const p = at(s), sx = p[0], sy = p[1] - p[2] * opts.shadow; // entlang Lichtrichtung auf z=0
        const q = cam.project(sx, sy, 0), r = Math.max(.6, (s > 97 ? 6 : 3) * cam.f / q[2] * .5);
        for (let y = Math.max(0, Math.floor(q[1] - r - 1)); y <= Math.min(height - 1, Math.ceil(q[1] + r + 1)); y++)
          for (let x = Math.max(0, Math.floor(q[0] - r - 1)); x <= Math.min(width - 1, Math.ceil(q[0] + r + 1)); x++) {
            const a = Math.min(1, Math.max(0, r + .5 - Math.hypot(x + .5 - q[0], y + .5 - q[1])));
            if (a > shade[y * width + x]) shade[y * width + x] = a;
          }
      }
      const depth = opts.shadowDepth || .45;
      for (let i = 0; i < shade.length; i++) if (shade[i]) for (let k = 0; k < 3; k++) rgba[i * 4 + k] *= 1 - shade[i] * depth;
    }
    for (const part of parts) {
      for (let s = part.from; s <= part.to; s += .5) {
        if (part.flight) {
          for (let w = -part.flight; w <= part.flight; w += .9) for (const [a, b] of [[w, 0], [0, w]]) {
            const p = at(s, a, b), q = cam.project(p[0], p[1], p[2]);
            splat(rgba, width, height, q[0], q[1], Math.max(.55, .9 * cam.f / q[2]), part.color, 1);
          }
        } else {
          const p = at(s), q = cam.project(p[0], p[1], p[2]);
          splat(rgba, width, height, q[0], q[1], Math.max(.55, part.r * cam.f / q[2]), part.color, 1);
        }
      }
    }
  }
}

// weicher Kreis; color null = abdunkeln (Schatten)
function splat(rgba, width, height, cx, cy, r, color, strength) {
  const x0 = Math.max(0, Math.floor(cx - r - 1)), x1 = Math.min(width - 1, Math.ceil(cx + r + 1));
  const y0 = Math.max(0, Math.floor(cy - r - 1)), y1 = Math.min(height - 1, Math.ceil(cy + r + 1));
  for (let y = y0; y <= y1; y++) for (let x = x0; x <= x1; x++) {
    const a = Math.min(1, Math.max(0, r + .5 - Math.hypot(x + .5 - cx, y + .5 - cy))) * strength;
    if (a <= 0) continue;
    const j = (y * width + x) * 4;
    for (let k = 0; k < 3; k++) rgba[j + k] = color ? rgba[j + k] * (1 - a) + color[k] * a : rgba[j + k] * (1 - a * .5);
  }
}

// Kamerabild-Effekte: Belichtung (gain) und Sensorrauschen (normalverteilt, also mit Ausreißern
// wie bei einer echten Kamera; noise = Standardabweichung)
function cameraFrame(clean, { gain = 1, noise = 4, seed = 1 } = {}) {
  const out = new Uint8ClampedArray(clean.length);
  let s = seed;
  const uni = () => { s = (s * 16807) % 2147483647; return (s + .5) / 2147483648 };
  for (let i = 0; i < clean.length; i += 4) {
    const r1 = Math.sqrt(-2 * Math.log(uni())), a1 = 2 * Math.PI * uni(), r2 = Math.sqrt(-2 * Math.log(uni())), a2 = 2 * Math.PI * uni();
    const lumaNoise = r1 * Math.cos(a1) * noise * .8, n1 = r1 * Math.sin(a1) * noise * .6, n2 = r2 * Math.cos(a2) * noise * .6;
    out[i] = clean[i] * gain + lumaNoise + n1; out[i + 1] = clean[i + 1] * gain + lumaNoise; out[i + 2] = clean[i + 2] * gain + lumaNoise + n2; out[i + 3] = 255;
  }
  return out;
}

// Verkleinern wie drawImage im Browser (Flächenmittel); Ausschnitt sx, sy, sw, sh → w × h
function resample(rgba, width, height, sx, sy, sw, sh, w, h) {
  const out = new Uint8ClampedArray(w * h * 4), kx = sw / w, ky = sh / h;
  for (let y = 0; y < h; y++) {
    const y0 = sy + y * ky, y1 = y0 + ky;
    for (let x = 0; x < w; x++) {
      const x0 = sx + x * kx, x1 = x0 + kx;
      let r = 0, g = 0, b = 0, a = 0;
      for (let yy = Math.floor(y0); yy < Math.ceil(y1); yy++) {
        if (yy < 0 || yy >= height) continue;
        const wy = Math.min(y1, yy + 1) - Math.max(y0, yy);
        for (let xx = Math.floor(x0); xx < Math.ceil(x1); xx++) {
          if (xx < 0 || xx >= width) continue;
          const wgt = wy * (Math.min(x1, xx + 1) - Math.max(x0, xx)), j = (yy * width + xx) * 4;
          r += rgba[j] * wgt; g += rgba[j + 1] * wgt; b += rgba[j + 2] * wgt; a += wgt;
        }
      }
      const o = (y * w + x) * 4;
      out[o] = r / a; out[o + 1] = g / a; out[o + 2] = b / a; out[o + 3] = 255;
    }
  }
  return out;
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

module.exports = { renderBoard, cameraHomography, cameraModel, drawDarts, cameraFrame, resample, apply, invert };
