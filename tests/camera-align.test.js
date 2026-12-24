const align = globalThis.DartaCameraAlign;
let passed = 0;

function assert(condition, message) {
  if (!condition) throw new Error(message);
}

function makeBoard(width, height, centerX, centerY, radius, rotation = 0) {
  const gray = new Uint8Array(width * height);
  for (let y = 0; y < height; y++) {
    for (let x = 0; x < width; x++) {
      const dx = x - centerX, dy = y - centerY;
      const r = Math.hypot(dx, dy) / radius;
      const angle = (Math.atan2(dy, dx) + Math.PI * 2) % (Math.PI * 2);
      const sector = Math.floor((angle - rotation + Math.PI / 20 + Math.PI * 2) / (Math.PI * 2 / 20));
      let value = 35;
      if (r <= 1) {
        if (r < 6.35 / 170) value = 80;
        else if (r < 15.9 / 170) value = 145;
        else if (r < 99 / 170) value = sector % 2 ? 205 : 45;
        else if (r < 107 / 170) value = sector % 2 ? 145 : 80;
        else if (r < 162 / 170) value = sector % 2 ? 205 : 45;
        else value = 145;
      }
      if ([1, 162 / 170, 107 / 170, 99 / 170, 15.9 / 170, 6.35 / 170]
        .some(boundary => Math.abs(r - boundary) < .008)) value = 230;
      gray[y * width + x] = value;
    }
  }
  return gray;
}

function test(name, fn) {
  fn();
  passed++;
  console.log(`ok camera ${passed} - ${name}`);
}

test('finds a clear frontal board and returns cardinal calibration points', () => {
  const width = 320, height = 240;
  const found = align.detectBoard(makeBoard(width, height, 158, 116, 72), width, height);
  assert(found, 'board should be detected');
  assert(Math.abs(found.x - 158) <= 5 && Math.abs(found.y - 116) <= 5,
    `center should be close to source; got ${found.x},${found.y}`);
  assert(Math.abs(found.radius - 72) <= 6, `radius should be close to source; got ${found.radius}`);
});

test('finds a rotated board without assuming its sector orientation', () => {
  const width = 300, height = 220;
  const found = align.detectBoard(makeBoard(width, height, 142, 108, 65, 7 * Math.PI / 180), width, height);
  assert(found && Math.abs(found.x - 142) <= 5 && Math.abs(found.y - 108) <= 5,
    'board should be detected after rotation');
});

test('rejects a blank frame rather than returning an unsafe alignment', () => {
  assert(align.detectBoard(new Uint8Array(320 * 240).fill(80), 320, 240) === null,
    'a blank image must request user repositioning or manual alignment');
});

test('rejects a plain concentric target without dartboard sector detail', () => {
  const width = 320, height = 240, cx = 158, cy = 116, radius = 72;
  const gray = new Uint8Array(width * height).fill(35);
  for (let y = 0; y < height; y++) {
    for (let x = 0; x < width; x++) {
      const r = Math.hypot(x - cx, y - cy) / radius;
      if (r <= 1) gray[y * width + x] = 120;
      if ([1, 162 / 170, 107 / 170, 99 / 170, 15.9 / 170, 6.35 / 170]
        .some(boundary => Math.abs(r - boundary) < .008)) gray[y * width + x] = 230;
    }
  }
  assert(align.detectBoard(gray, width, height) === null,
    'a generic circular target must not be accepted as a dartboard');
});

test('rejects invalid and too-small camera frames', () => {
  assert(align.detectBoard([], 320, 240) === null, 'non-image input is rejected');
  assert(align.detectBoard(new Uint8Array(20 * 20), 20, 20) === null, 'tiny frames are rejected');
});

// ===== Ellipsen-Erkennung mit gerenderten Schrägansichten =====
const { renderBoard, apply, invert } = require('./board-render.js');

function boardErrorMm(points, truthH) {
  const src = [[0, -170], [170, 0], [0, 170], [-170, 0]], A = [], b = [];
  for (let i = 0; i < 4; i++) {
    const [x, y] = src[i], [u, v] = points[i];
    A.push([x, y, 1, 0, 0, 0, -u * x, -u * y]); b.push(u);
    A.push([0, 0, 0, x, y, 1, -v * x, -v * y]); b.push(v);
  }
  for (let c = 0; c < 8; c++) {
    let p = c;
    for (let r = c + 1; r < 8; r++) if (Math.abs(A[r][c]) > Math.abs(A[p][c])) p = r;
    [A[c], A[p]] = [A[p], A[c]]; [b[c], b[p]] = [b[p], b[c]];
    for (let r = 0; r < 8; r++) if (r !== c) { const f = A[r][c] / A[c][c]; for (let k = c; k < 8; k++) A[r][k] -= f * A[c][k]; b[r] -= f * b[c] }
  }
  const back = invert([...b.map((v, i) => v / A[i][i]), 1]);
  let worst = 0;
  for (const r of [0, 50, 103, 166]) for (let a = 0; a < 360; a += 30) {
    const bx = r * Math.sin(a * Math.PI / 180), by = -r * Math.cos(a * Math.PI / 180);
    const [ix, iy] = apply(truthH, bx, by), [ex, ey] = apply(back, ix, iy);
    worst = Math.max(worst, Math.hypot(ex - bx, ey - by));
  }
  return worst;
}

const angledViews = [
  ['frontal', {}],
  ['von der Seite (40°)', { yaw: 40 }],
  ['von unten (30°)', { pitch: 30 }],
  ['schräg oben links, Handy leicht gekippt', { yaw: -35, pitch: -25, roll: 8 }],
  ['mit Pfeilen, Rauschen und Lichtverlauf', { yaw: 25, pitch: -15, noise: 14, gradient: .5, light: .8,
    darts: [{ x: 40, y: -150, ux: .4, uy: -.92, color: [210, 30, 40] }, { x: -120, y: 60, ux: -.5, uy: -.87, color: [20, 150, 70] }] }],
  ['roter Schrank und grüne Pflanze im Hintergrund', { yaw: 20, clutter: [
    { x: 0, y: 0, w: 100, h: 270, color: [180, 40, 40] }, { x: 390, y: 150, w: 90, h: 120, color: [40, 120, 50] }] }],
];
for (const [name, view] of angledViews) {
  test(`ellipse detection: ${name}`, () => {
    const opts = Object.assign({ width: 480, height: 270, distance: 900, numbers: true, wires: true, noise: 6, seed: 3 }, view);
    const { rgba, H } = renderBoard(opts);
    const found = align.detectBoardColor(rgba, opts.width, opts.height);
    assert(found, 'board should be detected');
    const error = boardErrorMm(found.points, H);
    assert(error < 8, `calibration should be within 8 mm on the board; got ${error.toFixed(1)} mm`);
  });
}

const MODES = [{}, { loose: true }, { gain: 2, loose: true }, { balance: true }, { balance: true, loose: true }, { gain: 4, loose: true }];
for (const [name, light] of [['dunkles Lampenlicht', [.38, .26, .14]], ['sehr dunkel', [.22, .22, .22]]]) {
  test(`fallback search modes find the board: ${name}`, () => {
    const { rgba, H } = renderBoard({ width: 480, height: 270, distance: 900, yaw: 20, pitch: 20, numbers: true, wires: true, noise: 3, seed: 3 });
    for (let i = 0; i < rgba.length; i += 4) for (let k = 0; k < 3; k++) rgba[i + k] *= light[k];
    assert(align.detectBoardColor(rgba, 480, 270) === null, 'normal limits fail here');
    const found = MODES.map(m => align.detectBoardColor(rgba, 480, 270, m)).filter(Boolean);
    assert(found.length > 0, 'one of the search modes must find the board');
    found.forEach(f => assert(boardErrorMm(f.points, H) < 8, 'and place it accurately'));
  });
}

test('ellipse detection rejects a board that is cut off by the frame', () => {
  const { rgba } = renderBoard({ width: 480, height: 270, distance: 450, shiftX: 120, numbers: true });
  MODES.forEach(m => assert(align.detectBoardColor(rgba, 480, 270, m) === null, 'a partial board must ask for repositioning'));
});

test('ellipse detection rejects red/green targets that are not dartboards', () => {
  const W = 480, H = 270, frames = [
    (x, y) => { const r = Math.hypot(x - 240, y - 135) / 100; return r < 1 && r > .95 ? [200, 30, 40] : r < .63 && r > .58 ? [20, 130, 60] : [200, 190, 170] },
    (x, y) => ((x >> 5) + (y >> 5)) % 2 ? [200, 30, 40] : [20, 130, 60],
    () => [120, 110, 100]];
  for (const paint of frames) {
    const rgba = new Uint8ClampedArray(W * H * 4);
    for (let y = 0; y < H; y++) for (let x = 0; x < W; x++) { const c = paint(x, y), j = (y * W + x) * 4; rgba.set([...c, 255], j) }
    assert(align.detectBoardColor(rgba, W, H) === null, 'non-dartboard image must be rejected');
  }
  assert(align.detectBoardColor(new Uint8ClampedArray(10), 480, 270) === null, 'invalid input is rejected');
});

// ===== Nachführen, wenn das Handy leicht bewegt wird =====
{
  const W = 640, Hh = 400, CAL = [[0, -170], [170, 0], [0, 170], [-170, 0]];
  const toGray = rgba => { const g = new Uint8Array(W * Hh); for (let i = 0, j = 0; i < g.length; i++, j += 4) g[i] = (rgba[j] * 77 + rgba[j + 1] * 150 + rgba[j + 2] * 29) >> 8; return g };
  const base = { width: W, height: Hh, distance: 1500, yaw: 30, pitch: -10, numbers: true, wires: true, noise: 5, seed: 3 };
  const start = renderBoard(base), startPts = CAL.map(c => apply(start.H, c[0], c[1]));
  const ref = align.createTrackRef(toGray(start.rgba), W, Hh, startPts);
  const worst = (a, b) => Math.max(...a.map((p, i) => Math.hypot(p[0] - b[i][0], p[1] - b[i][1])));

  test('tracker reference finds enough distinctive spots on the board', () => {
    assert(ref && ref.patches.length >= 20, `expected at least 20 spots, got ${ref && ref.patches.length}`);
  });

  const moves = [
    ['unbewegt, nur Rauschen', { seed: 11 }],
    ['verschoben', { shiftX: 25, shiftY: -15, seed: 7 }],
    ['gedreht (1,5°)', { roll: 1.5, seed: 6 }],
    ['gekippt', { pitch: -8, seed: 8 }],
    ['deutlich verschoben', { yaw: 33, shiftX: 60, seed: 2 }],
    ['mit Pfeilen in der 20 und dunklerem Licht', { yaw: 30.3, light: .8, seed: 4, darts: [
      { x: 0, y: -103, ux: .3, uy: -.95, color: [210, 30, 40] }, { x: 10, y: -110, ux: .2, uy: -.97, color: [20, 150, 70] }] }],
  ];
  for (const [name, change] of moves) {
    test(`tracker follows the board: ${name}`, () => {
      const now = renderBoard(Object.assign({}, base, change)), truth = CAL.map(c => apply(now.H, c[0], c[1]));
      const res = align.trackBoard(ref, toGray(now.rgba));
      assert(res.ok, `board should be tracked (${JSON.stringify(res)})`);
      const error = worst(res.points, truth);
      assert(error < .4, `calibration points should be within 0.4 px; got ${error.toFixed(2)} px`);
    });
  }

  test('tracker reports the board as lost instead of guessing when it is out of view or covered', () => {
    for (const change of [{ shiftX: 600 }, { clutter: [{ x: 240, y: 0, w: 160, h: 400, color: [40, 40, 60] }] }]) {
      const res = align.trackBoard(ref, toGray(renderBoard(Object.assign({}, base, change)).rgba));
      assert(!res.ok, 'a hidden board must not move the calibration');
    }
  });

  test('tracker reference survives storage', () => {
    const back = align.decodeTrackRef(JSON.parse(JSON.stringify(align.encodeTrackRef(ref))));
    assert(back && back.patches.length === ref.patches.length, 'stored reference must decode to the same spots');
    const res = align.trackBoard(back, toGray(renderBoard(Object.assign({}, base, { shiftX: 10, seed: 9 })).rgba));
    assert(res.ok, 'decoded reference must track');
  });
}

console.log(`1..${passed} camera alignment tests`);
