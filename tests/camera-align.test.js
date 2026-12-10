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

console.log(`1..${passed} camera alignment tests`);
