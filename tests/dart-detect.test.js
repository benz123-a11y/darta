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

dartTest('tip position is accurate to a few millimetres', () => {
  const events = run({ yaw: 25, pitch: -30, distance: 750 }, throws, {}).filter(e => e.type === 'dart');
  const truth = throws.filter(t => !t.pull);
  events.forEach((e, i) => {
    const error = Math.hypot(e.b[0] - truth[i].x, e.b[1] - truth[i].y);
    check(error < 4, `dart ${i + 1} should be within 4 mm, got ${error.toFixed(1)} mm`);
  });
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
