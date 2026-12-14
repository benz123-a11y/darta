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

test('ellipse detection rejects a board that is cut off by the frame', () => {
  const { rgba } = renderBoard({ width: 480, height: 270, distance: 450, shiftX: 120, numbers: true });
  assert(align.detectBoardColor(rgba, 480, 270) === null, 'a partial board must ask for repositioning');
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

console.log(`1..${passed} camera alignment tests`);
