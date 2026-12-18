// Trainingsdaten: ZIP-Export muss von Standard-Programmen lesbar sein
const td = require('../training-data.js');
let passed = 0;
function test(name, fn) { fn(); passed++; console.log(`ok training ${passed} - ${name}`) }
function assert(c, m) { if (!c) throw new Error(m) }

test('crc32 matches the standard check value', () => {
  assert(td.crc32(new TextEncoder().encode('123456789')) === 0xCBF43926, 'CRC32 of "123456789" must be CBF43926');
});

test('zip contains every file with correct offsets and sizes', () => {
  const img = new Uint8Array(1000).map((_, i) => i * 7 & 255);
  const zip = td.makeZip([{ name: 'samples.jsonl', data: '{"a":1}\n' }, { name: 'images/x_after.jpg', data: img }]);
  const view = new DataView(zip.buffer), end = zip.length - 22;
  assert(view.getUint32(0, true) === 0x04034b50, 'local header first');
  assert(view.getUint32(end, true) === 0x06054b50, 'end of central directory last');
  assert(view.getUint16(end + 10, true) === 2, 'two entries');
  let p = view.getUint32(end + 16, true);
  for (const [name, size] of [['samples.jsonl', 8], ['images/x_after.jpg', 1000]]) {
    assert(view.getUint32(p, true) === 0x02014b50, 'central header');
    const n = view.getUint16(p + 28, true), got = new TextDecoder().decode(zip.subarray(p + 46, p + 46 + n));
    assert(got === name && view.getUint32(p + 24, true) === size, `entry ${name}`);
    const local = view.getUint32(p + 42, true), ln = view.getUint16(local + 26, true);
    const data = zip.subarray(local + 30 + ln, local + 30 + ln + size);
    assert(td.crc32(data) === view.getUint32(p + 16, true), 'stored data matches its checksum');
    p += 46 + n;
  }
});

console.log(`1..${passed} training data tests`);
