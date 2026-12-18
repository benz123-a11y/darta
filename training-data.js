// Darta Trainingsdaten: sammelt zu jedem Wurf Kamerabilder und das richtige Feld, damit später
// ein KI-Modell für die Pfeilerkennung trainiert werden kann. Alles bleibt lokal im Browser
// (IndexedDB), bis es als ZIP exportiert wird.
(function (root) {
  'use strict';

  const DB = 'darta-training', STORE = 'samples';
  let dbPromise = null;

  function open() {
    if (dbPromise) return dbPromise;
    dbPromise = new Promise((resolve, reject) => {
      if (!root.indexedDB) { reject(new Error('IndexedDB fehlt')); return }
      const req = root.indexedDB.open(DB, 1);
      req.onupgradeneeded = () => { const db = req.result; if (!db.objectStoreNames.contains(STORE)) db.createObjectStore(STORE, { keyPath: 'id' }) };
      req.onsuccess = () => resolve(req.result);
      req.onerror = () => reject(req.error);
    });
    dbPromise.catch(() => { dbPromise = null });
    return dbPromise;
  }

  function tx(mode, fn) {
    return open().then(db => new Promise((resolve, reject) => {
      const t = db.transaction(STORE, mode), store = t.objectStore(STORE);
      let result;
      Promise.resolve(fn(store, value => { result = value })).catch(reject);
      t.oncomplete = () => resolve(result);
      t.onerror = () => reject(t.error);
      t.onabort = () => reject(t.error);
    }));
  }

  const add = sample => tx('readwrite', store => { store.put(sample) }).then(() => sample.id);

  function update(id, patch) {
    return tx('readwrite', store => {
      const req = store.get(id);
      req.onsuccess = () => { if (req.result) store.put(Object.assign(req.result, patch, { updated: Date.now() })) };
    });
  }

  function all() {
    return tx('readonly', (store, done) => {
      const req = store.getAll();
      req.onsuccess = () => done(req.result || []);
    });
  }

  function stats() {
    return all().then(list => ({
      count: list.filter(s => !s.undone).length,
      corrected: list.filter(s => !s.undone && s.corrected).length,
      manual: list.filter(s => !s.undone && s.source !== 'camera').length,
      bytes: list.reduce((n, s) => n + (s.before ? s.before.size : 0) + (s.after ? s.after.size : 0), 0)
    }));
  }

  const clear = () => tx('readwrite', store => { store.clear() });

  /* ---------- ZIP (ohne Kompression – JPEGs lassen sich ohnehin kaum packen) ---------- */

  const CRC = (() => {
    const t = new Uint32Array(256);
    for (let n = 0; n < 256; n++) { let c = n; for (let k = 0; k < 8; k++) c = c & 1 ? 0xEDB88320 ^ (c >>> 1) : c >>> 1; t[n] = c >>> 0 }
    return t;
  })();
  function crc32(data) {
    let c = 0xFFFFFFFF;
    for (let i = 0; i < data.length; i++) c = CRC[(c ^ data[i]) & 0xFF] ^ (c >>> 8);
    return (c ^ 0xFFFFFFFF) >>> 0;
  }

  function makeZip(files) {
    const enc = new TextEncoder(), parts = [], central = [];
    let offset = 0;
    const now = new Date(), time = (now.getHours() << 11) | (now.getMinutes() << 5) | (now.getSeconds() >> 1);
    const date = ((Math.max(1980, now.getFullYear()) - 1980) << 9) | ((now.getMonth() + 1) << 5) | now.getDate();
    for (const f of files) {
      const name = enc.encode(f.name), data = typeof f.data === 'string' ? enc.encode(f.data) : f.data, crc = crc32(data);
      const local = new DataView(new ArrayBuffer(30));
      local.setUint32(0, 0x04034b50, true); local.setUint16(4, 20, true); local.setUint16(6, 0x0800, true);
      local.setUint16(8, 0, true); local.setUint16(10, time, true); local.setUint16(12, date, true);
      local.setUint32(14, crc, true); local.setUint32(18, data.length, true); local.setUint32(22, data.length, true);
      local.setUint16(26, name.length, true); local.setUint16(28, 0, true);
      parts.push(new Uint8Array(local.buffer), name, data);
      const c = new DataView(new ArrayBuffer(46));
      c.setUint32(0, 0x02014b50, true); c.setUint16(4, 20, true); c.setUint16(6, 20, true); c.setUint16(8, 0x0800, true);
      c.setUint16(10, 0, true); c.setUint16(12, time, true); c.setUint16(14, date, true);
      c.setUint32(16, crc, true); c.setUint32(20, data.length, true); c.setUint32(24, data.length, true);
      c.setUint16(28, name.length, true); c.setUint32(42, offset, true);
      central.push(new Uint8Array(c.buffer), name);
      offset += 30 + name.length + data.length;
    }
    const size = central.reduce((n, p) => n + p.length, 0), end = new DataView(new ArrayBuffer(22));
    end.setUint32(0, 0x06054b50, true); end.setUint16(8, files.length, true); end.setUint16(10, files.length, true);
    end.setUint32(12, size, true); end.setUint32(16, offset, true);
    const out = new Uint8Array(offset + size + 22);
    let p = 0;
    for (const part of [...parts, ...central, new Uint8Array(end.buffer)]) { out.set(part, p); p += part.length }
    return out;
  }

  const blobBytes = b => b.arrayBuffer().then(buf => new Uint8Array(buf));

  // Export: samples.jsonl (eine Zeile pro Wurf) + Bilder vorher/nachher + README
  async function exportZip() {
    const list = (await all()).filter(s => !s.undone).sort((a, b) => a.time - b.time), files = [], lines = [];
    for (const s of list) {
      const meta = Object.assign({}, s);
      delete meta.before; delete meta.after;
      if (s.before) { meta.before = `images/${s.id}_before.jpg`; files.push({ name: meta.before, data: await blobBytes(s.before) }) }
      if (s.after) { meta.after = `images/${s.id}_after.jpg`; files.push({ name: meta.after, data: await blobBytes(s.after) }) }
      lines.push(JSON.stringify(meta));
    }
    files.unshift({ name: 'samples.jsonl', data: lines.join('\n') + (lines.length ? '\n' : '') }, { name: 'README.txt', data: README });
    return new Blob([makeZip(files)], { type: 'application/zip' });
  }

  const README = `Darta Trainingsdaten
====================
samples.jsonl: eine Zeile pro Wurf (JSON).
  label        richtiges Feld {m, n}: m = 1 Single, 2 Double, 3 Triple; n = 1-20, 25 (Bull: m=2), 0 = daneben
  detected     was die Kamera erkannt hat {m, n, x, y} (x/y in mm auf der Scheibe, Mitte = 0, oben = -y) oder null
  tip          erkannte Spitze in Pixeln im Bild "after" (falls erkannt)
  boardPos     genaue Stelle in mm, falls der Pfeil auf der Scheibe angetippt wurde
  corrected    true = von Hand korrigiert, confirmed = ausdrücklich bestätigt
  source       camera = von der Kamera erkannt; keys/board/tap = von Hand eingetragen (Kamera hat ihn verpasst)
  homography   3x3 (zeilenweise): Scheibe in mm -> Pixel in den Bildern
  before/after Bild der Scheibe vor und nach dem Wurf (gleicher Ausschnitt)
  crop, video, zoom  Ausschnitt im Kamerabild, Kameraauflösung, Zoom
Scheibe (mm): Bull 6,35 · 25er 15,9 · Triple 99-107 · Double 162-170 · Segment 20 oben, im Uhrzeigersinn 20 1 18 4 13 6 10 15 2 17 3 19 7 16 8 11 14 9 12 5.
`;

  const api = { open, add, update, all, stats, clear, exportZip, makeZip, crc32 };
  root.DartaTraining = api;
  if (typeof module !== 'undefined' && module.exports) module.exports = api;
})(typeof globalThis !== 'undefined' ? globalThis : this);
