// Tests der Pfeil-Erkennung mit simulierten Würfen (3D-Pfeile, Rauschen, Schatten, Belichtung)
const detect = globalThis.DartaDartDetect;
const { throwSequence, score, cameraHomography } = require('./throw-sim.js');
const { cameraModel, invert, apply } = require('./board-render.js');
let dartPassed = 0;

function check(condition, message) {
  if (!condition) throw new Error(message);
}

function dartTest(name, fn) {
  fn();
  dartPassed++;
  console.log(`ok ${dartPassed} - ${name}`);
}

const W = 640, H = 360;
function setup(view) {
  const full = { width: W, height: H, ...view };
  const Ht = cameraHomography(full), Hi = invert(Ht), mask = [];
  for (let y = 1; y < H - 1; y++) for (let x = 1; x < W - 1; x++) {
    const b = apply(Hi, x + .5, y + .5);
    if (Math.hypot(b[0], b[1]) < 225) mask.push(y * W + x);
  }
  const field = detect.dartDirectionField(Ht, W, H);
  const detector = detect.createDartDetector({ width: W, height: H, mask: Int32Array.from(mask), direction: (x, y) => field(x, y) });
  return { full, Hi, detector, field };
}

function run(view, throws, opts) {
  const { full, Hi, detector } = setup(view), events = [];
  for (const frame of throwSequence(full, throws, opts)) {
    const ev = detector.push(frame.rgba, frame.t);
    if (ev && (ev.type === 'dart' || ev.type === 'big')) {
      const b = ev.type === 'dart' ? apply(Hi, ev.x, ev.y) : null;
      events.push({ type: ev.type, b, score: b && score(b[0], b[1]) });
    }
  }
  return events;
}

dartTest('dart direction from calibration matches the real camera', () => {
  for (const view of [{ yaw: 0, pitch: -40, distance: 700 }, { yaw: 40, pitch: -10, distance: 750 }, { yaw: -10, pitch: 30, distance: 700 }]) {
    const { full, field } = setup(view), cam = cameraModel(full);
    for (const [x, y] of [[0, -103], [-100, 80], [120, 40]]) {
      const p = cam.project(x, y, 0), q = cam.project(x, y - 15, -100), d = field(p[0], p[1]);
      const cos = (d.x * (q[0] - p[0]) + d.y * (q[1] - p[1])) / Math.hypot(q[0] - p[0], q[1] - p[1]);
      const angle = Math.acos(Math.min(1, Math.max(-1, cos))) * 180 / Math.PI;
      check(angle < 3, `direction should match within 3°, got ${angle.toFixed(1)}°`);
    }
  }
});

const throws = [
  { x: 2, y: -103, color: [40, 90, 200] },                       // T20
  { x: 60, y: 30, color: [240, 200, 30], silent: true },         // S10, steckt ohne Wackeln
  { x: -108, y: 79, color: [30, 30, 32], tiltX: -8 },            // S16, schwarzer Flight
  { pull: true, x: 0, y: -60 },
  { x: 2, y: 3, color: [200, 60, 200] },                          // Bull
];
const expected = ['T20', 'S10', 'S16', 'big', 'DB'];

for (const [name, view, opts] of [
  ['camera below the board', { yaw: 0, pitch: -40, distance: 700 }, {}],
  ['camera at the side, shadows and changing exposure', { yaw: 40, pitch: -15, distance: 750 }, { shadow: .35, flicker: true, noise: 6 }],
  ['camera above the board, dart visible in flight', { yaw: -10, pitch: 30, distance: 700 }, { flight: true }],
]) {
  dartTest(`detects throws: ${name}`, () => {
    const got = run(view, throws, opts).map(e => e.type === 'big' ? 'big' : e.score);
    check(JSON.stringify(got) === JSON.stringify(expected), `expected ${expected.join(' ')}, got ${got.join(' ')}`);
  });
}

dartTest('uses the shadow of a single lamp to find the tip and learns its direction', () => {
  const { cameraFrame, drawDarts, renderBoard, invert, apply } = require('./board-render.js');
  const o = { width: 560, height: 560, distance: 1500, focal: 1.5, numbers: true, wires: true, yaw: 20, pitch: 25 };
  const board = renderBoard(o), cam = cameraModel(o), Hi = invert(board.H), mask = [];
  for (let y = 1; y < 559; y++) for (let x = 1; x < 559; x++) if (Math.hypot(...apply(Hi, x + .5, y + .5)) < 225) mask.push(y * 560 + x);
  const field = detect.dartDirectionField(board.H, 560, 560, 2);
  const detector = detect.createDartDetector({ width: 560, height: 560, mask: Int32Array.from(mask), direction: (x, y) => field(x + .5, y + .5), toBoard: (x, y) => apply(Hi, x, y), project: field.project });
  let t = 0, seed = 1; const push = rgba => detector.push(cameraFrame(rgba, { noise: 5, seed: seed++ }), t += 110);
  for (let i = 0; i < 24; i++) push(board.rgba);
  const darts = [];
  for (const [x, y] of [[-60, -110], [40, -60], [70, 60]]) { // dunkle Barrels vor hellen und dunklen Feldern
    darts.push({ x, y, tiltY: 20, barrel: [50, 48, 45], color: [190, 185, 170] });
    const rgba = new Uint8ClampedArray(board.rgba); drawDarts(rgba, 560, 560, darts, cam, { shadow: .9, shadowDepth: .5 });
    let event = null; for (let i = 0; i < 25 && !event; i++) { const e = push(rgba); if (e && e.type !== 'motion') event = e }
    check(event && event.type === 'dart', 'dart must be detected');
    const p = apply(Hi, event.x, event.y), error = Math.hypot(p[0] - x, p[1] - y);
    check(error < 7, `tip should be within 7 mm, got ${error.toFixed(1)}`);
  }
  const lamp = detector.light();
  check(lamp && Math.abs(lamp[0]) < .25 && Math.abs(lamp[1] - .9) < .3, `lamp direction should be learned, got ${lamp}`);
});

dartTest('counts a dart although the picture slips by two pixels on impact', () => {
  const { cameraFrame, drawDarts, renderBoard, invert, apply } = require('./board-render.js');
  const o = { width: 560, height: 560, distance: 1500, focal: 1.5, numbers: true, wires: true, yaw: 20, pitch: 25 };
  const board = renderBoard(o), Hi = invert(board.H), mask = [];
  for (let y = 1; y < 559; y++) for (let x = 1; x < 559; x++) if (Math.hypot(...apply(Hi, x + .5, y + .5)) < 225) mask.push(y * 560 + x);
  const field = detect.dartDirectionField(board.H, 560, 560, 2);
  const detector = detect.createDartDetector({ width: 560, height: 560, mask: Int32Array.from(mask), direction: (x, y) => field(x + .5, y + .5), toBoard: (x, y) => apply(Hi, x, y), project: field.project });
  let t = 0, seed = 1; const push = rgba => detector.push(cameraFrame(rgba, { noise: 5, seed: seed++ }), t += 110);
  for (let i = 0; i < 24; i++) push(board.rgba);
  const slipped = { ...o, shiftX: 3.6, shiftY: -2.7 }, rgba = new Uint8ClampedArray(renderBoard(slipped).rgba); // etwa 2 Pixel
  drawDarts(rgba, 560, 560, [{ x: 50, y: -110, tiltY: 18, color: [40, 90, 200] }], cameraModel(slipped), { shadow: .6, shadowDepth: .5 });
  let event = null; for (let i = 0; i < 25 && !event; i++) { const e = push(rgba); if (e && e.type !== 'motion') event = e }
  check(event && event.type === 'dart', `dart must be detected, got ${event && event.type} ${event && event.why}`);
  const p = apply(Hi, event.x, event.y), error = Math.hypot(p[0] - 50, p[1] + 110);
  check(event.slip > 1, 'the slip should be measured'); check(error < 7, `tip should be within 7 mm, got ${error.toFixed(1)}`);
});

dartTest('tip position is accurate to a few millimetres', () => {
  const events = run({ yaw: 25, pitch: -30, distance: 750 }, throws, {}).filter(e => e.type === 'dart');
  const truth = throws.filter(t => !t.pull);
  events.forEach((e, i) => {
    const error = Math.hypot(e.b[0] - truth[i].x, e.b[1] - truth[i].y);
    check(error < 4, `dart ${i + 1} should be within 4 mm, got ${error.toFixed(1)} mm`);
  });
});

function solveH(src, dst) {
  const A = [];
  src.forEach(([x, y], i) => { const [u, v] = dst[i]; A.push([x, y, 1, 0, 0, 0, -u * x, -u * y, u], [0, 0, 0, x, y, 1, -v * x, -v * y, v]) });
  for (let c = 0; c < 8; c++) {
    let p = c; for (let r = c + 1; r < 8; r++) if (Math.abs(A[r][c]) > Math.abs(A[p][c])) p = r;
    [A[c], A[p]] = [A[p], A[c]];
    for (let r = 0; r < 8; r++) if (r !== c) { const f = A[r][c] / A[c][c]; for (let k = c; k < 9; k++) A[r][k] -= f * A[c][k] }
  }
  return [...A.map((row, i) => row[8] / row[i]), 1];
}

// Handy am Abwurf: 2,4 m entfernt, Scheibe nur ca. 230 Pixel breit, Kalibrierung leicht ungenau
dartTest('camera direction stays right with an imprecise calibration from 2.4 m', () => {
  for (const view of [{ yaw: 30, pitch: -20 }, { yaw: -30, pitch: -20 }, { yaw: 35, pitch: 10 }]) {
    const full = { width: 1920, height: 1080, distance: 2400, focal: .8, ...view }, Ht = cameraHomography(full), cam = cameraModel(full);
    const src = [[0, -170], [170, 0], [0, 170], [-170, 0]], off = [[.6, -.5], [-.5, .4], [.4, .6], [-.6, -.4]];
    const pts = src.map((p, i) => apply(Ht, p[0], p[1]).map((v, k) => v + off[i][k]));
    const field = detect.dartDirectionField(solveH(src, pts), 1920, 1080);
    const g = field.project(0, 0, 0), p = field.project(0, -20, 130), a = cam.project(0, 0, 0), b = cam.project(0, -20, -130);
    const error = Math.hypot(p[0] - g[0] - b[0] + a[0], p[1] - g[1] - b[1] + a[1]);
    check(error < 4, `flight should be predicted within 4 px, got ${error.toFixed(1)}`);
  }
});

dartTest('finds the tip, not the shaft, from the oche', () => {
  for (const view of [{ yaw: 30, pitch: -20 }, { yaw: -30, pitch: -20 }]) {
    const full = { width: 440, height: 440, distance: 2400, focal: 1536 / 440, ...view }, Ht = cameraHomography(full), Hi = invert(Ht), mask = [];
    for (let y = 1; y < 439; y++) for (let x = 1; x < 439; x++) { const b = apply(Hi, x + .5, y + .5); if (Math.hypot(b[0], b[1]) < 225) mask.push(y * 440 + x) }
    const big = [1, 0, 740, 0, 1, 320, 0, 0, 1], Hb = [0, 1, 2, 3, 4, 5, 6, 7, 8].map(i => i < 3 ? Ht[i] + big[2] * Ht[i + 6] : i < 6 ? Ht[i] + big[5] * Ht[i + 3] : Ht[i]);
    const field = detect.dartDirectionField(Hb, 1920, 1080);
    const detector = detect.createDartDetector({ width: 440, height: 440, mask: Int32Array.from(mask), direction: (x, y) => field(x + 740, y + 320),
      toBoard: (x, y) => apply(Hi, x, y), project: (x, y, z) => { const p = field.project(x, y, z); return p && [p[0] - 740, p[1] - 320] } });
    const darts = [{ x: 2, y: -90, color: [240, 200, 30], shaft: [230, 230, 230] }, { x: 70, y: 40, color: [40, 90, 200] }], got = [];
    for (const f of throwSequence(full, darts, { noise: 5, shadow: .3 })) { const ev = detector.push(f.rgba, f.t); if (ev && ev.type === 'dart') got.push(apply(Hi, ev.x, ev.y)) }
    check(got.length === 2, `expected 2 darts, got ${got.length}`);
    got.forEach((b, i) => { const e = Math.hypot(b[0] - darts[i].x, b[1] - darts[i].y); check(e < 5, `dart ${i + 1} should be within 5 mm, got ${e.toFixed(1)} mm`) });
  }
});

dartTest('no false darts from noise and changing exposure', () => {
  const { full, detector } = setup({ yaw: 20, pitch: -30, distance: 800 });
  const frames = [...throwSequence(full, [], { noise: 9, flicker: true })];
  let darts = 0;
  for (let round = 0; round < 6; round++) for (const f of frames) {
    const ev = detector.push(f.rgba, f.t + round * 5000);
    if (ev && ev.type === 'dart') darts++;
  }
  check(darts === 0, `expected no darts, got ${darts}`);
});

console.log(`1..${dartPassed} dart detection tests`);
