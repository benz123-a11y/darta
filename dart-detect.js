// Darta Pfeil-Erkennung: vergleicht Kamerabilder mit einem Hintergrundbild der Scheibe
// und findet die Spitze eines neu steckenden Pfeils. Läuft komplett lokal.
(function (root) {
  'use strict';

  /* ---------- Hilfsfunktionen ---------- */

  function medianOf(values, count) {
    const a = values.subarray(0, count).sort();
    return count ? a[count >> 1] : 0;
  }

  /* ---------- Richtung des Pfeils aus der Kamerageometrie ----------
     Aus der Kalibrierung (Homographie Scheibe → Bild) wird die Kameralage geschätzt.
     Damit ist bekannt, in welche Bildrichtung ein Pfeil von seiner Spitze aus zeigt:
     Er ragt aus der Scheibe zur Kamera hin heraus. */
  function dartDirectionField(H, videoWidth, videoHeight) {
    if (!H || !videoWidth || !videoHeight) return null;
    const cx = videoWidth / 2, cy = videoHeight / 2, S = Math.max(videoWidth, videoHeight);
    // Hauptpunkt in den Ursprung verschieben
    const h = [H[0] - cx * H[6], H[1] - cx * H[7], H[2] - cx * H[8], H[3] - cy * H[6], H[4] - cy * H[7], H[5] - cy * H[8], H[6], H[7], H[8]];
    const [h11, h12, h13, h21, h22, h23, h31, h32, h33] = h;
    // Brennweite aus den Bedingungen r1 ⟂ r2 und |r1| = |r2| schätzen
    const guesses = [];
    const a = h31 * h32; if (Math.abs(a) > 1e-14) guesses.push(-(h11 * h12 + h21 * h22) / a);
    const b = h31 * h31 - h32 * h32; if (Math.abs(b) > 1e-14) guesses.push(-(h11 * h11 + h21 * h21 - h12 * h12 - h22 * h22) / b);
    const valid = guesses.filter(f2 => f2 > (0.35 * S) ** 2 && f2 < (2.5 * S) ** 2);
    const f = valid.length ? Math.sqrt(valid.reduce((s, v) => s + v, 0) / valid.length) : 0.8 * S;
    const c1 = [h11 / f, h21 / f, h31], c2 = [h12 / f, h22 / f, h32], c3 = [h13 / f, h23 / f, h33];
    let lambda = 2 / (Math.hypot(...c1) + Math.hypot(...c2));
    if (c3[2] * lambda < 0) lambda = -lambda;
    const r1 = c1.map(v => v * lambda), r2 = c2.map(v => v * lambda), t = c3.map(v => v * lambda);
    let r3 = [r1[1] * r2[2] - r1[2] * r2[1], r1[2] * r2[0] - r1[0] * r2[2], r1[0] * r2[1] - r1[1] * r2[0]];
    const rn = Math.hypot(...r3) || 1; r3 = r3.map(v => v / rn);
    // Kamera liegt auf der Seite der Scheibe, zu der der Pfeil herausragt
    const toward = (r3[0] * t[0] + r3[1] * t[1] + r3[2] * t[2]) > 0 ? -1 : 1;
    const Hi = inv3(H);
    const toImage = p => [f * p[0] / p[2] + cx, f * p[1] / p[2] + cy];
    const field = (vx, vy, length = 100) => {
      const w = Hi[6] * vx + Hi[7] * vy + Hi[8];
      const bx = (Hi[0] * vx + Hi[1] * vy + Hi[2]) / w, by = (Hi[3] * vx + Hi[4] * vy + Hi[5]) / w;
      const P = [0, 1, 2].map(i => r1[i] * bx + r2[i] * by + t[i]);
      // Pfeile stecken meist leicht schräg mit dem Flight nach oben
      const d = [0, 1, 2].map(i => toward * r3[i] * length - r2[i] * length * .15);
      const Q = [P[0] + d[0], P[1] + d[1], P[2] + d[2]];
      if (P[2] <= 0 || Q[2] <= 0) return null;
      const p = toImage(P), q = toImage(Q), dx = q[0] - p[0], dy = q[1] - p[1], len = Math.hypot(dx, dy);
      return len > 1e-6 ? { x: dx / len, y: dy / len, length: len } : null;
    };
    field.focal = f;
    return field;
  }

  function inv3(m) {
    const [a, b, c, d, e, f, g, h, i] = m, A = e * i - f * h, B = -(d * i - f * g), C = d * h - e * g, D = a * A + b * B + c * C;
    return [A / D, -(b * i - c * h) / D, (b * f - c * e) / D, B / D, (a * i - c * g) / D, -(a * f - c * d) / D, C / D, -(a * h - b * g) / D, (a * e - b * d) / D];
  }

  /* ---------- Spitze in einer Änderungsfläche finden ---------- */

  function findDart(changed, width, height, mask, direction) {
    const N = width * height, keep = new Uint8Array(N);
    // Einzelpixel (Rauschen) entfernen
    for (let j = 0; j < mask.length; j++) {
      const i = mask[j];
      if (changed[i] && changed[i - 1] + changed[i + 1] + changed[i - width] + changed[i + width] +
        changed[i - width - 1] + changed[i - width + 1] + changed[i + width - 1] + changed[i + width + 1] >= 2) keep[i] = 1;
    }
    // zusammenhängende Flächen, Lücken bis 3 px (dünner Schaft) werden überbrückt
    const R = 3, label = new Int32Array(N), comps = [];
    let next = 0;
    const queue = new Int32Array(N);
    for (let j = 0; j < mask.length; j++) {
      const start = mask[j];
      if (!keep[start] || label[start]) continue;
      next++; label[start] = next;
      let head = 0, tail = 0; queue[tail++] = start;
      const pixels = [];
      while (head < tail) {
        const p = queue[head++], px = p % width, py = (p / width) | 0;
        pixels.push(p);
        for (let dy = -R; dy <= R; dy++) {
          const y = py + dy; if (y < 0 || y >= height) continue;
          for (let dx = -R; dx <= R; dx++) {
            const x = px + dx; if (x < 0 || x >= width) continue;
            const q = y * width + x;
            if (keep[q] && !label[q]) { label[q] = next; queue[tail++] = q }
          }
        }
      }
      comps.push(pixels);
    }
    if (!comps.length) return null;
    comps.sort((a, b) => b.length - a.length);
    const seed = comps[0];
    if (seed.length < 6) return null;

    // Teile desselben Pfeils zusammensetzen: Ein dunkler Schaft vor schwarzen Segmenten ist
    // unsichtbar, Flight und Barrel zerfallen dann in getrennte Flächen. Alles, was entlang
    // der erwarteten Pfeilrichtung liegt, gehört dazu.
    let blob = seed;
    const centroid = pixels => { let x = 0, y = 0; for (const p of pixels) { x += p % width; y += (p / width) | 0 } return [x / pixels.length, y / pixels.length] };
    const [scx, scy] = centroid(seed);
    const seedDir = direction ? direction(scx, scy) : null;
    if (seedDir && seedDir.length > 6 && comps.length > 1) {
      const ux = -seedDir.x, uy = -seedDir.y, L = seedDir.length * 1.4;
      blob = seed.slice();
      for (let c = 1; c < comps.length; c++) {
        let inside = 0;
        for (const p of comps[c]) {
          const dx = p % width - scx, dy = ((p / width) | 0) - scy, a = dx * ux + dy * uy, q = Math.abs(-dx * uy + dy * ux);
          if (a > -L && a < L * 1.3 && q < 6 + Math.abs(a) * .45) inside++;
        }
        if (inside > comps[c].length * .5) for (const p of comps[c]) blob.push(p);
      }
    }

    // Hauptachse
    let mx = 0, my = 0;
    for (const p of blob) { mx += p % width; my += (p / width) | 0 }
    mx /= blob.length; my /= blob.length;
    let sxx = 0, syy = 0, sxy = 0;
    for (const p of blob) { const dx = p % width - mx, dy = ((p / width) | 0) - my; sxx += dx * dx; syy += dy * dy; sxy += dx * dy }
    const angle = .5 * Math.atan2(2 * sxy, sxx - syy);
    let ax = Math.cos(angle), ay = Math.sin(angle), how;
    const dir = direction ? direction(mx, my) : null;
    const geometric = dir && dir.length > 6;
    if (geometric) {
      // Achse zeigt von der Spitze zum Flight. Die gemessene Achse nur nehmen, wenn sie zur
      // erwarteten Richtung passt (seitlich geneigter Pfeil), sonst die erwartete Richtung.
      if (ax * dir.x + ay * dir.y < 0) { ax = -ax; ay = -ay }
      if (ax * dir.x + ay * dir.y < .8) { ax = dir.x; ay = dir.y }
      how = 'geometry';
    } else if (dir) {
      if (ax * dir.x + ay * dir.y < 0) { ax = -ax; ay = -ay }
      how = 'direction';
    }
    const ts = new Float32Array(blob.length);
    let t0 = Infinity, t1 = -Infinity;
    blob.forEach((p, k) => { const t = (p % width - mx) * ax + (((p / width) | 0) - my) * ay; ts[k] = t; if (t < t0) t0 = t; if (t > t1) t1 = t });
    const length = t1 - t0;
    if (!how) {
      // ohne Richtung: Der Flight ist das breiteste Stück, die Spitze liegt am anderen Ende
      let n0 = 0, n1 = 0;
      for (const t of ts) { if (t < t0 + length * .3) n0++; else if (t > t1 - length * .3) n1++ }
      if (n0 > n1) { ax = -ax; ay = -ay; for (let i = 0; i < ts.length; i++) ts[i] = -ts[i];[t0, t1] = [-t1, -t0] }
      how = 'shape';
    }
    if (length < 4 && !geometric) return { x: mx + .5, y: my + .5, size: blob.length, length, how: 'blob', pixels: blob };
    // Spitze = Ende entgegen der Flight-Richtung
    const band = Math.max(1.2, length * .035);
    let sx = 0, sy = 0, k = 0;
    blob.forEach((p, i) => { if (ts[i] - t0 <= band) { sx += p % width; sy += (p / width) | 0; k++ } });
    const x = sx / k + .5, y = sy / k + .5;
    return { x, y, size: blob.length, length, how, pixels: blob };
  }

  /* ---------- Erkennung über mehrere Bilder ---------- */

  function createDartDetector(cfg) {
    const width = cfg.width, height = cfg.height, mask = cfg.mask, n = mask.length;
    const minMotion = Math.max(8, n * .00012), minDart = Math.max(14, n * .00025), bigChange = n * .06;
    const cur = new Uint8Array(n * 3), lum = new Float32Array(n);
    const where = new Int32Array(width * height).fill(-1); // Bildpixel → Index in der Maske
    const motionFlag = new Uint8Array(width * height), changeFlag = new Uint8Array(width * height);
    const supported = (f, i) => f[i - 1] + f[i + 1] + f[i - width] + f[i + width] + f[i - width - 1] + f[i - width + 1] + f[i + width - 1] + f[i + width + 1] >= 2;
    for (let j = 0; j < n; j++) where[mask[j]] = j;
    const sample = new Float32Array(Math.ceil(n / 7) + 1), sample2 = new Float32Array(Math.ceil(n / 7) + 1), sample3 = new Float32Array(Math.ceil(n / 5) + 1);
    let ref = null, prev = null, prevChanged = new Uint8Array(n), changedNow = new Uint8Array(n);
    let state = 'idle', quiet = 0, pending = 0, movingSince = 0, peak = 0, cool = 0, noise = 3, frames = 0, calm = 0, floor = 0, sensitivity = cfg.sensitivity || 5;
    let direction = cfg.direction || null, last = { threshold: 0, motion: 0, change: 0, noise, gain: 1, state: 'warmup' };

    function threshold() {
      const factor = 1.5 - sensitivity * .1; // Stufe 5 = 1.0, Stufe 9 = 0.6
      // floor: so stark weicht das Bild in Ruhe vom Hintergrund ab (99. Perzentil). Handykameras
      // glätten Rauschen über mehrere Bilder und erzeugen dabei zusammenhängende Flecken –
      // die Schwelle muss darüber liegen, egal wie hoch die Empfindlichkeit steht.
      return Math.max(12 * factor, noise * 2.6 * factor, floor * (1.35 - sensitivity * .04));
    }
    function learnFloor(gain, rate) {
      let m = 0;
      for (let j = 0, k = 0; j < n; j += 5, k += 15) {
        const er = Math.abs(cur[k] * gain - ref[k]), eg = Math.abs(cur[k + 1] * gain - ref[k + 1]), eb = Math.abs(cur[k + 2] * gain - ref[k + 2]);
        sample3[m++] = er > eg ? (er > eb ? er : eb) : (eg > eb ? eg : eb);
      }
      const sorted = sample3.subarray(0, m).sort(), p99 = sorted[Math.floor(m * .99)];
      floor += (Math.min(80, p99) - floor) * rate;
    }

    function push(rgba, now) {
      for (let j = 0; j < n; j++) {
        const o = mask[j] * 4, r = rgba[o], g = rgba[o + 1], b = rgba[o + 2];
        cur[j * 3] = r; cur[j * 3 + 1] = g; cur[j * 3 + 2] = b;
        lum[j] = r * .3 + g * .59 + b * .11;
      }
      if (!ref) { reset(); return { type: 'init' } }

      // Belichtung ausgleichen: Helligkeitsverhältnis zum Hintergrund (Median ist robust gegen Pfeile)
      let m = 0;
      for (let j = 0; j < n; j += 7) {
        const rl = ref[j * 3] * .3 + ref[j * 3 + 1] * .59 + ref[j * 3 + 2] * .11;
        if (lum[j] > 12 && rl > 12) sample[m++] = rl / lum[j];
      }
      const gain = m > 20 ? Math.min(1.6, Math.max(.6, medianOf(sample, m))) : 1;

      // Rauschen schätzen: Median der Farbunterschiede zum vorigen Bild (robust gegen Pfeil und Hand)
      let m2 = 0;
      for (let j = 0, k = 0; j < n; j += 7, k += 21) {
        const dr = Math.abs(cur[k] - prev[k]), dg = Math.abs(cur[k + 1] - prev[k + 1]), db = Math.abs(cur[k + 2] - prev[k + 2]);
        sample2[m2++] = dr > dg ? (dr > db ? dr : db) : (dg > db ? dg : db);
      }
      const frameNoise = Math.max(1, Math.min(25, medianOf(sample2, m2)));
      frames++;
      noise += (frameNoise - noise) * (frames < 8 ? .5 : .1);
      const T = threshold();
      // Erst markieren, dann nur Pixel zählen, deren Nachbarn sich auch verändert haben:
      // Einzelne Rauschausreißer fallen so heraus, Pfeil und Hand sind immer zusammenhängend.
      for (let j = 0, k = 0; j < n; j++, k += 3) {
        const dr = Math.abs(cur[k] - prev[k]), dg = Math.abs(cur[k + 1] - prev[k + 1]), db = Math.abs(cur[k + 2] - prev[k + 2]);
        motionFlag[mask[j]] = (dr > dg ? (dr > db ? dr : db) : (dg > db ? dg : db)) > T ? 1 : 0;
        const er = Math.abs(cur[k] * gain - ref[k]), eg = Math.abs(cur[k + 1] * gain - ref[k + 1]), eb = Math.abs(cur[k + 2] * gain - ref[k + 2]);
        changeFlag[mask[j]] = (er > eg ? (er > eb ? er : eb) : (eg > eb ? eg : eb)) > T ? 1 : 0;
      }
      let motion = 0, change = 0, steady = 0;
      for (let j = 0; j < n; j++) {
        const i = mask[j];
        if (motionFlag[i] && supported(motionFlag, i)) motion++;
        const on = changeFlag[i] && supported(changeFlag, i) ? 1 : 0;
        changedNow[j] = on; change += on; if (on && prevChanged[j]) steady++;
      }
      [prevChanged, changedNow] = [changedNow, prevChanged];
      prev.set(cur);
      last = { threshold: T, motion, change, noise, gain, state, floor };

      // Grundunruhe des Bildes in Ruhe (Rauschen, Belichtung): Bewegung wird relativ dazu bewertet
      const moveLimit = Math.max(minMotion, calm * 3 + 6);
      last.moveLimit = moveLimit;
      // Einlernphase nach dem Start: Rauschen messen, Hintergrund übernehmen
      if (frames < 10) { calm += (motion - calm) * .3; if (frames > 1) learnFloor(gain, .4); absorb(gain); return frames === 9 ? { type: 'ready' } : null }
      if (now < cool) { absorb(gain); return null }

      if (state === 'idle') {
        if (motion > moveLimit) { state = 'moving'; quiet = 0; pending = 0; movingSince = now; peak = change; return { type: 'motion' } }
        // Pfeil ohne sichtbares Wackeln: dauerhafte Änderung in zwei Bildern hintereinander
        if (steady >= minDart) { if (++pending >= 2) return evaluate(gain, now) }
        else pending = 0;
        calm += (motion - calm) * .1;
        learnFloor(gain, .08);
        // Hintergrund langsam nachführen, geänderte Stellen kaum (damit Pfeile nicht „verschwinden“)
        for (let j = 0, k = 0; j < n; j++, k += 3) {
          const rate = prevChanged[j] ? .004 : .08;
          ref[k] += (cur[k] * gain - ref[k]) * rate;
          ref[k + 1] += (cur[k + 1] * gain - ref[k + 1]) * rate;
          ref[k + 2] += (cur[k + 2] * gain - ref[k + 2]) * rate;
        }
        return null;
      }
      // state === 'moving': warten, bis zwei Bilder ruhig sind (Pfeil wackelt aus)
      quiet = motion <= moveLimit ? quiet + 1 : 0;
      if (change > peak) peak = change;
      if (quiet >= 2 || now - movingSince > 5000) return evaluate(gain, now);
      return null;
    }

    function evaluate(gain, now) {
      state = 'idle'; pending = 0; quiet = 0;
      const T = threshold(), changed = new Uint8Array(width * height), diff = new Uint8Array(n);
      let count = 0, shade = 0;
      for (let j = 0, k = 0; j < n; j++, k += 3) {
        const er = Math.abs(cur[k] * gain - ref[k]), eg = Math.abs(cur[k + 1] * gain - ref[k + 1]), eb = Math.abs(cur[k + 2] * gain - ref[k + 2]);
        changeFlag[mask[j]] = (er > eg ? (er > eb ? er : eb) : (eg > eb ? eg : eb)) > T ? 1 : 0;
      }
      for (let j = 0; j < n; j++) if (changeFlag[mask[j]] && supported(changeFlag, mask[j])) { diff[j] = 1; count++ }
      for (let j = 0, k = 0; j < n; j++, k += 3) {
        if (!diff[j]) continue;
        const r = cur[k] * gain, g = cur[k + 1] * gain, b = cur[k + 2] * gain, R = ref[k], G = ref[k + 1], B = ref[k + 2];
        // Schatten: nur dunkler, Farbton bleibt gleich → gehört nicht zum Pfeil
        const s1 = r + g + b, s0 = R + G + B;
        if (s1 < s0 * .93 && r <= R + 4 && g <= G + 4 && b <= B + 4) {
          if (s0 < 120) { shade++; continue } // auf schwarzen Segmenten wird ein Schatten nur noch dunkler
          // Farbton über die veränderten Nachbarpixel gemittelt vergleichen (Rauschen)
          let a0 = 0, a1 = 0, a2 = 0, c0 = 0, c1 = 0, c2 = 0;
          const i = mask[j];
          for (const o of [-width - 1, -width, -width + 1, -1, 0, 1, width - 1, width, width + 1]) {
            const q = where[i + o]; if (q < 0 || !diff[q]) continue;
            a0 += cur[q * 3]; a1 += cur[q * 3 + 1]; a2 += cur[q * 3 + 2]; c0 += ref[q * 3]; c1 += ref[q * 3 + 1]; c2 += ref[q * 3 + 2];
          }
          const sa = a0 + a1 + a2, sc = c0 + c1 + c2;
          if (sa > 30) {
            const dc = Math.max(Math.abs(a0 / sa - c0 / sc), Math.abs(a1 / sa - c1 / sc), Math.abs(a2 / sa - c2 / sc));
            if (dc < .03) { shade++; continue }
          }
        }
        changed[mask[j]] = 1;
      }
      // Hand im Bild (Pfeile ziehen) oder Kamera bewegt: große Änderung während der Bewegung
      const wasBig = peak > bigChange; peak = 0;
      if (count > bigChange || wasBig) {
        absorb(gain); cool = now + 600;
        return { type: 'big', change: count };
      }
      if (count - shade < minDart) return { type: 'none', change: count };
      const dart = findDart(changed, width, height, mask, direction);
      absorb(gain);
      if (!dart || dart.size < minDart * .6) return { type: 'none', change: count };
      return { type: 'dart', x: dart.x, y: dart.y, size: dart.size, length: dart.length, how: dart.how, pixels: dart.pixels, change: count };
    }

    function absorb(gain) {
      for (let k = 0; k < n * 3; k++) ref[k] = cur[k] * gain;
      prevChanged.fill(0);
    }

    function reset() {
      ref = new Float32Array(n * 3); prev = new Uint8Array(n * 3);
      for (let k = 0; k < n * 3; k++) { ref[k] = cur[k]; prev[k] = cur[k] }
      prevChanged.fill(0); state = 'idle'; quiet = 0; pending = 0; frames = 0; floor = 0;
    }

    // Live-Ansicht der Änderungen (für die Diagnose-Anzeige)
    function changedPixels() {
      const out = [];
      for (let j = 0; j < n; j++) if (prevChanged[j]) out.push(mask[j]);
      return out;
    }

    return {
      push,
      reset() { ref = null },
      setSensitivity(v) { sensitivity = v },
      setDirection(fn) { direction = fn },
      stats: () => last,
      changedPixels
    };
  }

  const api = { createDartDetector, dartDirectionField, findDart };
  root.DartaDartDetect = api;
  if (typeof module !== 'undefined' && module.exports) module.exports = api;
})(typeof globalThis !== 'undefined' ? globalThis : this);
