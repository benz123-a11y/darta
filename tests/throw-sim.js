// Simuliert Würfe auf eine Dartscheibe als Folge von Kamerabildern (für Tests der Pfeil-Erkennung).
'use strict';
const { renderBoard, cameraModel, drawDarts, cameraFrame, cameraHomography } = require('./board-render.js');

const ORDER = [20, 1, 18, 4, 13, 6, 10, 15, 2, 17, 3, 19, 7, 16, 8, 11, 14, 9, 12, 5];
function score(x, y) {
  const r = Math.hypot(x, y);
  if (r > 170) return 'miss';
  if (r < 6.35) return 'DB'; if (r < 15.9) return 'SB';
  const a = (Math.atan2(x, -y) * 180 / Math.PI + 360 + 9) % 360, n = ORDER[Math.floor(a / 18)];
  return (r >= 99 && r < 107 ? 'T' : r >= 162 ? 'D' : 'S') + n;
}

// Liefert Bilder mit Zeitstempel und die Wahrheit (wo die Pfeile stecken)
function* throwSequence(view, throws, opts = {}) {
  const base = Object.assign({ numbers: true, wires: true, noise: 0, seed: 3 }, view);
  const { rgba: clean } = renderBoard(base), cam = cameraModel(base);
  const noise = opts.noise === undefined ? 4 : opts.noise, step = 110;
  let t = 0, seed = 11, gain = 1;
  const frame = darts => {
    const img = new Uint8ClampedArray(clean);
    drawDarts(img, base.width, base.height, darts, cam, { shadow: opts.shadow });
    if (opts.flicker) gain = Math.min(1.08, Math.max(.92, gain + (((seed * 7) % 13) - 6) / 600));
    seed = (seed * 48271) % 2147483647;
    t += step;
    return { rgba: cameraFrame(img, { gain, noise, seed }), t };
  };
  const stuck = [];
  for (let k = 0; k < 14; k++) yield { ...frame(stuck), darts: stuck.length };
  for (const d of throws) {
    if (d.pull) { // Hand zieht die Pfeile
      const hand = { x: d.x || 0, y: d.y || 0 };
      for (let k = 0; k < 4; k++) {
        const f = frame(stuck);
        paintHand(f.rgba, base.width, base.height, cam, hand.x + k * 20, hand.y);
        yield { ...f, darts: stuck.length, hand: true };
      }
      stuck.length = 0;
      for (let k = 0; k < 20; k++) yield { ...frame(stuck), darts: 0, pulled: true };
      continue;
    }
    if (opts.flight) yield { ...frame([...stuck, { ...d, x: d.x + 40, y: d.y - 30, tiltY: 25 }]), darts: stuck.length }; // im Anflug
    if (!d.silent) {
      yield { ...frame([...stuck, { ...d, tiltX: (d.tiltX || 0) + 4, tiltY: (d.tiltY === undefined ? 12 : d.tiltY) + 5 }]), darts: stuck.length + 1 };
      yield { ...frame([...stuck, { ...d, tiltX: (d.tiltX || 0) - 2, tiltY: (d.tiltY === undefined ? 12 : d.tiltY) - 2 }]), darts: stuck.length + 1 };
    }
    stuck.push(d);
    for (let k = 0; k < 7; k++) yield { ...frame(stuck), darts: stuck.length, truth: d };
  }
}

function paintHand(rgba, width, height, cam, bx, by) {
  const c = cam.project(bx, by, -60), r = 95 * cam.f / c[2];
  for (let y = Math.max(0, Math.floor(c[1] - r)); y < Math.min(height, c[1] + r * 1.6); y++)
    for (let x = Math.max(0, Math.floor(c[0] - r)); x < Math.min(width, c[0] + r); x++) {
      if (((x - c[0]) / r) ** 2 + ((y - c[1]) / (r * 1.6)) ** 2 > 1) continue;
      const j = (y * width + x) * 4; rgba[j] = 205; rgba[j + 1] = 160; rgba[j + 2] = 130;
    }
}

module.exports = { throwSequence, score, cameraHomography };
