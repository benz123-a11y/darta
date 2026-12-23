#!/usr/bin/env node
// Wertet eine Testaufnahme der App aus (darta-test_<B>x<H>_cal_<x_y>__..._.webm) genau wie die App:
// Ausschnitt um die Scheibe, Erkennung mit dart-detect.js, ca. 9 Bilder pro Sekunde.
// Aufruf: node tests/analyze-recording.js <video> [--sens 5] [--fps 9] [--dump ordner]
'use strict';
const { spawn } = require('child_process');
const fs = require('fs');
const path = require('path');
const DD = require('../dart-detect.js');

const args = process.argv.slice(2);
const file = args[0];
const opt = (name, def) => { const i = args.indexOf('--' + name); return i >= 0 ? args[i + 1] : def };
const sens = +opt('sens', 5), fps = +opt('fps', 9), dump = opt('dump', null);
if (!file) { console.error('Aufruf: node tests/analyze-recording.js <video> [--sens 5] [--fps 9] [--dump ordner]'); process.exit(1) }

const m = path.basename(file).match(/_(\d+)x(\d+)_cal_(-?\d+)_(-?\d+)__(-?\d+)_(-?\d+)__(-?\d+)_(-?\d+)__(-?\d+)_(-?\d+)/);
if (!m) { console.error('Dateiname enthält keine Kalibrierung'); process.exit(1) }
const W = +m[1], H = +m[2], pts = [[+m[3], +m[4]], [+m[5], +m[6]], [+m[7], +m[8]], [+m[9], +m[10]]];
const CAL = [[0, -170], [170, 0], [0, 170], [-170, 0]];
const ORDER = [20, 1, 18, 4, 13, 6, 10, 15, 2, 17, 3, 19, 7, 16, 8, 11, 14, 9, 12, 5];

function solveH(src, dst) {
  const A = [], b = [];
  for (let i = 0; i < 4; i++) { const [x, y] = src[i], [u, v] = dst[i]; A.push([x, y, 1, 0, 0, 0, -u * x, -u * y]); b.push(u); A.push([0, 0, 0, x, y, 1, -v * x, -v * y]); b.push(v) }
  for (let c = 0; c < 8; c++) {
    let p = c; for (let r = c + 1; r < 8; r++) if (Math.abs(A[r][c]) > Math.abs(A[p][c])) p = r;
    [A[c], A[p]] = [A[p], A[c]]; [b[c], b[p]] = [b[p], b[c]];
    for (let r = 0; r < 8; r++) if (r !== c) { const f = A[r][c] / A[c][c]; for (let k = c; k < 8; k++) A[r][k] -= f * A[c][k]; b[r] -= f * b[c] }
  }
  return [...b.map((v, i) => v / A[i][i]), 1];
}
function inv3(m) { const [a, b, c, d, e, f, g, h, i] = m, A = e * i - f * h, B = -(d * i - f * g), C = d * h - e * g, D = a * A + b * B + c * C; return [A / D, -(b * i - c * h) / D, (b * f - c * e) / D, B / D, (a * i - c * g) / D, -(a * f - c * d) / D, C / D, -(a * h - b * g) / D, (a * e - b * d) / D] }
const apply = (m, x, y) => { const w = m[6] * x + m[7] * y + m[8]; return [(m[0] * x + m[1] * y + m[2]) / w, (m[3] * x + m[4] * y + m[5]) / w] };
function score(x, y) {
  const r = Math.hypot(x, y); if (r > 170) return 'daneben'; if (r < 6.35) return 'DB'; if (r < 15.9) return 'SB';
  const a = (Math.atan2(x, -y) * 180 / Math.PI + 360 + 9) % 360, n = ORDER[Math.floor(a / 18)];
  return (r >= 99 && r < 107 ? 'T' : r >= 162 ? 'D' : 'S') + n;
}

const Hm = solveH(CAL, pts), Hi = inv3(Hm);
// Ausschnitt wie in der App (Kreis 260 mm, höchstens 640 px)
let x0 = Infinity, x1 = -Infinity, y0 = Infinity, y1 = -Infinity;
for (let a = 0; a < 360; a += 5) { const p = apply(Hm, 260 * Math.sin(a * Math.PI / 180), -260 * Math.cos(a * Math.PI / 180)); x0 = Math.min(x0, p[0]); x1 = Math.max(x1, p[0]); y0 = Math.min(y0, p[1]); y1 = Math.max(y1, p[1]) }
const sx = Math.max(0, Math.floor(x0)), sy = Math.max(0, Math.floor(y0)), sw = Math.min(W, Math.ceil(x1)) - sx, sh = Math.min(H, Math.ceil(y1)) - sy;
const k = Math.max(1, sw / 640, sh / 640), PW = Math.round(sw / k), PH = Math.round(sh / k);
const mask = [];
for (let y = 1; y < PH - 1; y++) for (let x = 1; x < PW - 1; x++) { const b = apply(Hi, sx + (x + .5) * k, sy + (y + .5) * k); if (Math.hypot(b[0], b[1]) < 225) mask.push(y * PW + x) }
const field = DD.dartDirectionField(Hm, W, H);
const det = DD.createDartDetector({ width: PW, height: PH, mask: Int32Array.from(mask), sensitivity: sens,
  toBoard: (x, y) => apply(Hi, sx + x * k, sy + y * k), project: (x, y, z) => { const p = field.project(x, y, z); return p && [(p[0] - sx) / k, (p[1] - sy) / k] },
  direction: (x, y) => { const d = field(sx + (x + .5) * k, sy + (y + .5) * k); return d && { x: d.x, y: d.y, length: d.length / k } } });
const px = Math.hypot(...[0, 1].map(i => apply(Hm, 170, 0)[i] - apply(Hm, -170, 0)[i]));
console.log(`Video ${W}×${H}, Scheibe ${px.toFixed(0)} px breit (${(px / 340).toFixed(2)} px/mm), Ausschnitt ${sw}×${sh} → ${PW}×${PH}, Empfindlichkeit ${sens}`);

// ffmpeg liefert den Ausschnitt als Rohbilder (Flächenmittel wie drawImage)
const ff = spawn('ffmpeg', ['-loglevel', 'error', '-i', file, '-vf', `fps=${fps},crop=${sw}:${sh}:${sx}:${sy},scale=${PW}:${PH}:flags=area`, '-f', 'rawvideo', '-pix_fmt', 'rgba', '-']);
const size = PW * PH * 4;
let buf = Buffer.alloc(0), frame = 0;
if (dump) fs.mkdirSync(dump, { recursive: true });
ff.stdout.on('data', chunk => {
  buf = Buffer.concat([buf, chunk]);
  while (buf.length >= size) {
    const rgba = new Uint8ClampedArray(buf.subarray(0, size)); buf = buf.subarray(size);
    const t = frame / fps, ev = det.push(rgba, t * 1000), s = det.stats();
    let line = `${t.toFixed(2).padStart(6)}s  ${String(s.state).padEnd(6)} Rauschen ${s.noise.toFixed(1).padStart(4)} Schwelle ${s.threshold.toFixed(0).padStart(3)} Bewegung ${String(s.motion).padStart(5)} (Grenze ${(s.moveLimit || 0).toFixed(0)}) Änderung ${String(s.change).padStart(5)} Helligkeit ${s.gain.toFixed(3)}`;
    if (ev && ev.type !== 'init') {
      line += '  → ' + ev.type;
      if (ev.type === 'dart') { const v = [sx + ev.x * k, sy + ev.y * k], b = apply(Hi, v[0], v[1]); line += ` ${score(b[0], b[1])} (${b[0].toFixed(0)}, ${b[1].toFixed(0)} mm) Fläche ${ev.size} px Länge ${ev.length.toFixed(0)} ${ev.how}` }
      else if (ev.change) line += ` (${ev.change} px)`;
      if (dump && (ev.type === 'dart' || ev.type === 'big' || ev.type === 'none')) {
        const out = Buffer.alloc(PW * PH * 3);
        for (let i = 0; i < PW * PH; i++) { out[i * 3] = rgba[i * 4]; out[i * 3 + 1] = rgba[i * 4 + 1]; out[i * 3 + 2] = rgba[i * 4 + 2] }
        for (const p of ev.pixels || []) { out[p * 3] = 255; out[p * 3 + 1] = 0; out[p * 3 + 2] = 255 }
        fs.writeFileSync(path.join(dump, `f${String(frame).padStart(4, '0')}_${ev.type}.rgb`), out);
      }
    }
    console.log(line);
    frame++;
  }
});
ff.on('close', () => console.log(`${frame} Bilder ausgewertet. Ausschnittgröße für Bilddateien: ${PW}x${PH}`));
