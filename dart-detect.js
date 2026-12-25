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
  function dartDirectionField(H, videoWidth, videoHeight, zoom) {
    if (!H || !videoWidth || !videoHeight) return null;
    const cx = videoWidth / 2, cy = videoHeight / 2, S = Math.max(videoWidth, videoHeight);
    // Hauptpunkt in den Ursprung verschieben
    const h = [H[0] - cx * H[6], H[1] - cx * H[7], H[2] - cx * H[8], H[3] - cy * H[6], H[4] - cy * H[7], H[5] - cy * H[8], H[6], H[7], H[8]];
    const [h11, h12, h13, h21, h22, h23, h31, h32, h33] = h;
    // Brennweite aus den Bedingungen r1 ⟂ r2 und |r1| = |r2| schätzen
    const guesses = [];
    const a = h31 * h32; if (Math.abs(a) > 1e-14) guesses.push(-(h11 * h12 + h21 * h22) / a);
    const b = h31 * h31 - h32 * h32; if (Math.abs(b) > 1e-14) guesses.push(-(h11 * h11 + h21 * h21 - h12 * h12 - h22 * h22) / b);
    // Bei kleiner Scheibe oder fast frontalem Blick ist die Schätzung unbrauchbar: Handykameras
    // liegen bei etwa 0,8 × Bildbreite (mal Zoom), weit davon entfernte Werte zählen nicht.
    const typical = 0.75 * S * Math.max(1, zoom || 1);
    const valid = guesses.filter(f2 => f2 > (0.6 * typical) ** 2 && f2 < (1.7 * typical) ** 2);
    let f = Math.sqrt([...valid, typical ** 2].reduce((s, v) => s + v, 0) / (valid.length + 1));
    const c1 = [h11 / f, h21 / f, h31], c2 = [h12 / f, h22 / f, h32], c3 = [h13 / f, h23 / f, h33];
    let lambda = 2 / (Math.hypot(...c1) + Math.hypot(...c2));
    if (c3[2] * lambda < 0) lambda = -lambda;
    // Die direkte Zerlegung verstärkt kleine Kalibrierfehler zu vielen Grad Kippwinkel. Deshalb die
    // Kameralage so nachrechnen, dass die Punkte auf dem Doppelring am besten passen.
    const pose = refinePose(H, c1.map(v => v * lambda), c2.map(v => v * lambda), c3.map(v => v * lambda), f, typical, cx, cy);
    const { r1, r2, r3, t } = pose; f = pose.f;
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
    // Punkt über der Scheibe (x, y in mm auf der Scheibe, z = mm zur Kamera hin) → Videobild
    field.project = (x, y, z) => {
      const P = [0, 1, 2].map(i => r1[i] * x + r2[i] * y + toward * r3[i] * z + t[i]);
      if (P[2] <= 0) return null;
      const G = [0, 1, 2].map(i => r1[i] * x + r2[i] * y + t[i]), p = toImage(P), g = toImage(G), w = H[6] * x + H[7] * y + H[8];
      // auf der Scheibe gilt genau die Kalibrierung, darüber die Kameralage
      return [(H[0] * x + H[1] * y + H[2]) / w + p[0] - g[0], (H[3] * x + H[4] * y + H[5]) / w + p[1] - g[1]];
    };
    return field;
  }

  const cross = (a, b) => [a[1] * b[2] - a[2] * b[1], a[2] * b[0] - a[0] * b[2], a[0] * b[1] - a[1] * b[0]];
  const unit = v => { const l = Math.hypot(...v) || 1; return v.map(x => x / l) };

  // Kameralage und Brennweite per kleinster Quadrate aus 8 Punkten auf dem Doppelring
  function refinePose(H, a1, a2, a3, f0, typical, cx, cy) {
    const pts = []; for (let k = 0; k < 8; k++) { const x = 170 * Math.sin(k * Math.PI / 4), y = -170 * Math.cos(k * Math.PI / 4), w = H[6] * x + H[7] * y + H[8]; pts.push([x, y, (H[0] * x + H[1] * y + H[2]) / w - cx, (H[3] * x + H[4] * y + H[5]) / w - cy]) }
    const build = (r1, r2) => { r1 = unit(r1); const d = r1[0] * r2[0] + r1[1] * r2[1] + r1[2] * r2[2]; r2 = unit(r2.map((v, i) => v - d * r1[i])); return [r1, r2, cross(r1, r2)] };
    const rotate = (R, w) => { const a = Math.hypot(...w); if (a < 1e-12) return R; const k = w.map(v => v / a), c = Math.cos(a), s = Math.sin(a); return R.map(v => { const x = cross(k, v), d = (k[0] * v[0] + k[1] * v[1] + k[2] * v[2]) * (1 - c); return v.map((q, i) => q * c + x[i] * s + k[i] * d) }) };
    const residuals = q => {
      const out = [];
      for (const [x, y, u, v] of pts) { const P = [0, 1, 2].map(i => q.R[0][i] * x + q.R[1][i] * y + q.t[i]); out.push(q.f * P[0] / P[2] - u, q.f * P[1] / P[2] - v) }
      out.push(Math.log(q.f / typical) / .15 * 1.2); // Brennweite: um den typischen Wert, ±12 %
      return out;
    };
    const move = (q, d) => { const t = [q.t[0] + d[3] * q.t[2], q.t[1] + d[4] * q.t[2], q.t[2] * Math.exp(d[5])]; return { R: rotate(q.R, d.slice(0, 3)), t, f: q.f * Math.exp(d[6]) } };
    const sq = v => v.reduce((s, x) => s + x * x, 0);
    function solve(q) {
      let r = residuals(q), cost = sq(r), mu = 1e-3;
      for (let it = 0; it < 40; it++) {
        const J = []; for (let k = 0; k < 7; k++) { const d = [0, 0, 0, 0, 0, 0, 0]; d[k] = 1e-5; const e = residuals(move(q, d)); J.push(e.map((v, i) => (v - r[i]) / 1e-5)) }
        const A = J.map((a, i) => [...J.map((b, j) => a.reduce((s, v, n) => s + v * b[n], 0) * (i === j ? 1 + mu : 1)), -a.reduce((s, v, n) => s + v * r[n], 0)]);
        for (let c = 0; c < 7; c++) {
          let p = c; for (let i = c + 1; i < 7; i++) if (Math.abs(A[i][c]) > Math.abs(A[p][c])) p = i;
          [A[c], A[p]] = [A[p], A[c]]; if (Math.abs(A[c][c]) < 1e-12) return { q, cost };
          for (let i = 0; i < 7; i++) if (i !== c) { const m = A[i][c] / A[c][c]; for (let j = c; j < 8; j++) A[i][j] -= m * A[c][j] }
        }
        const n = move(q, A.map((row, i) => row[7] / row[i])), rn = residuals(n), cn = sq(rn);
        if (cn < cost) { const done = cost - cn < 1e-9 * cost; q = n; r = rn; cost = cn; mu *= .3; if (done) break } else { mu *= 8; if (mu > 1e6) break }
      }
      return { q, cost };
    }
    const depth = f0; let best = null;
    // Kippung nach vorn und hinten sehen aus der Ferne fast gleich aus: beide Lagen ausprobieren
    for (const flip of [1, -1]) {
      const R = build([a1[0], a1[1], a1[2] * flip], [a2[0], a2[1], a2[2] * flip]);
      const s = solve({ R, t: a3.slice(), f: depth });
      if (isFinite(s.cost) && (!best || s.cost < best.cost)) best = s;
    }
    const { R, t, f } = best.q;
    return { r1: R[0], r2: R[1], r3: R[2], t, f };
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
      const ux = seedDir.x, uy = seedDir.y, D = seedDir.length, all = [];
      const span = pixels => { let a0 = Infinity, a1 = -Infinity; for (const p of pixels) { const a = (p % width - scx) * ux + (((p / width) | 0) - scy) * uy; if (a < a0) a0 = a; if (a > a1) a1 = a } return [a0, a1] };
      let [a0, a1] = span(seed);
      for (let c = 1; c < comps.length; c++) {
        let inside = 0;
        for (const p of comps[c]) {
          const dx = p % width - scx, dy = ((p / width) | 0) - scy, a = dx * ux + dy * uy, q = Math.abs(-dx * uy + dy * ux);
          if (q < Math.max(3, D * .06) + Math.abs(a) * .3) inside++;
        }
        if (inside > comps[c].length * .5) all.push({ pixels: comps[c], s: span(comps[c]) });
      }
      // vom größten Stück aus wachsen: nur kurze Lücken (Schaft) und höchstens eine Pfeillänge
      blob = seed.slice();
      for (let grown = true; grown;) {
        grown = false;
        let pick = -1, gap = D * .5;
        all.forEach((c, i) => { const g = Math.max(0, c.s[0] - a1, a0 - c.s[1]), len = Math.max(a1, c.s[1]) - Math.min(a0, c.s[0]); if (g < gap && len < D * 1.8) { gap = g; pick = i } });
        if (pick >= 0) { const c = all.splice(pick, 1)[0]; for (const p of c.pixels) blob.push(p); a0 = Math.min(a0, c.s[0]); a1 = Math.max(a1, c.s[1]); grown = true }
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
    // Gegenprobe: Der Flight ist viel breiter als die Spitze. Liegt das breite Ende eindeutig dort,
    // wo die Spitze sein sollte, war die Kameralage falsch geschätzt – dann umdrehen.
    if (how && length > 12) {
      const spread = side => {
        let k = 0, m = 0, v = 0; const q = [];
        blob.forEach((p, i) => { if (side ? ts[i] > t1 - length * .3 : ts[i] < t0 + length * .3) { const c = -(p % width - mx) * ay + (((p / width) | 0) - my) * ax; q.push(c); m += c; k++ } });
        m /= k || 1; for (const c of q) v += (c - m) ** 2;
        return { k, w: Math.sqrt(v / (k || 1)) };
      };
      const near = spread(0), far = spread(1);
      if (near.k > far.k * 2.2 && near.w > far.w * 1.8 && far.k >= 4) {
        ax = -ax; ay = -ay; for (let i = 0; i < ts.length; i++) ts[i] = -ts[i];[t0, t1] = [-t1, -t0]; how = 'flipped';
      }
    }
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

  /* ---------- Pfeilmodell einpassen ----------
     Das Ende der Änderungsfläche ist oft nicht die Spitze: Die ist im Bild nur 1–2 Pixel dünn,
     und Schaft und Flight sind viel auffälliger. Deshalb wird ein ganzer Pfeil (Spitze, Barrel,
     Schaft, Flight, ca. 15 cm) mit verschiedenen Neigungen ins Bild gerechnet und die Lage gesucht,
     die die Veränderung am besten erklärt. Danach wird entlang der Pfeilachse das Ende gesucht. */
  const TIP = 26, BARREL = 74, SHAFT = 111, END = 150; // mm ab Spitze
  const AGREE = 10, BLEND = .5; // mm
  const COST = [.55, .6, .5, .5], WEIGHT = [2.5, 1.5, 1.2, .7]; // Gewicht der Teile: die Spitze zählt am meisten
  const RAD = Math.PI / 180;
  const axisOf = (tx, ty) => {
    const x = Math.sin(tx * RAD), y = -Math.sin(ty * RAD), z = Math.cos(tx * RAD) * Math.cos(ty * RAD), l = Math.hypot(x, y, z);
    return [x / l, y / l, z / l];
  };

  function fitDart(E, visible0, width, height, dart, project, toBoard) {
    const start = toBoard(dart.x, dart.y), p0 = project(start[0], start[1], 0), p1 = project(start[0] + 10, start[1], 0);
    if (!p0 || !p1) return null;
    const scale = Math.hypot(p1[0] - p0[0], p1[1] - p0[1]) / 10; // Pixel pro mm
    const seen = new Int32Array(width * height); let stamp = 0;
    const step = Math.max(1.5, .8 / scale), rad = [1.2, 3.2, 2.2, 13].map(r => r * scale);

    // Wie gut erklärt ein Pfeil mit Spitze (x, y), Neigung (tx, ty) und Länge len das Bild?
    function score(x, y, tx, ty, len) {
      const [ax, ay, az] = axisOf(tx, ty); let total = 0; stamp++;
      // Jenseits der Spitze (s < 0) darf nichts mehr zu sehen sein
      for (let s = -30; s <= END; s += s < SHAFT ? step : step * 1.6) {
        if (s < 0 && s > -4) continue;
        const part = s < TIP ? 0 : s < BARREL ? 1 : s < SHAFT ? 2 : 3, d = s * len;
        const p = project(x + ax * d, y + ay * d, az * d); if (!p) return -1e9;
        const r = Math.max(.5, rad[part]), cost = COST[part], weight = s < 0 ? -.8 : WEIGHT[part], r2 = r * r;
        for (let py = Math.floor(p[1] - r); py <= p[1] + r; py++) for (let px = Math.floor(p[0] - r); px <= p[0] + r; px++) {
          if (px < 0 || py < 0 || px >= width || py >= height) continue;
          const dx = px + .5 - p[0], dy = py + .5 - p[1], i = py * width + px;
          if (seen[i] === stamp || (r > .8 && dx * dx + dy * dy > r2)) continue;
          seen[i] = stamp; total += weight * (Math.min(1.5, E[i]) - (s < 0 ? .3 : cost * visible0[i]));
        }
      }
      const a = tx / 7, b = (ty - 7) / 7, c = (len - 1) / .1;
      return total - (a * a + b * b + c * c) * 25 * scale;
    }

    // Startlagen: Mitte des Flights festhalten und die Neigung durchprobieren
    let fx = 0, fy = 0, best = -1; const R = Math.max(2, Math.round(11 * scale));
    for (const p of dart.pixels) {
      const x = p % width, y = (p / width) | 0; let v = 0;
      if (x < R || y < R || x >= width - R || y >= height - R) continue;
      for (let dy = -R; dy <= R; dy += 2) for (let dx = -R; dx <= R; dx += 2) v += Math.min(1.3, E[(y + dy) * width + x + dx]);
      if (v > best) { best = v; fx = x + .5; fy = y + .5 }
    }
    const starts = [];
    const tryStart = (tx, ty, q) => { const v = score(q[0], q[1], tx, ty, 1); starts.push([v, q[0], q[1], tx, ty, 1]) };
    for (let tx = -16; tx <= 16; tx += 4) for (let ty = -12; ty <= 24; ty += 4) {
      tryStart(tx, ty, start);
      if (best < 0) continue;
      const a = axisOf(tx, ty), d = 130; let q = toBoard(fx, fy); // Spitze so, dass der Flight auf (fx, fy) liegt
      for (let i = 0; i < 4; i++) {
        const p = project(q[0] + a[0] * d, q[1] + a[1] * d, a[2] * d); if (!p) break;
        const g = toBoard(p[0], p[1]), w = toBoard(fx, fy); q = [q[0] + w[0] - g[0], q[1] + w[1] - g[1]];
      }
      tryStart(tx, ty, q);
    }
    starts.sort((a, b) => b[0] - a[0]);
    let top = null; const refined = [];
    for (const s of starts.slice(0, 6)) {
      let c = s.slice();
      for (let h = 1; h > .12; h *= .6) {
        const d = [6 * h, 6 * h, 4 * h, 4 * h, .06 * h];
        for (let round = 0; round < 3; round++) {
          let moved = false;
          for (let k = 0; k < 5; k++) for (const sign of [-1, 1]) {
            // Neigung einmal um die Spitze und einmal um den Flight drehen
            for (const pivot of k === 2 || k === 3 ? [0, 130] : [0]) {
              const t = c.slice(); t[k + 1] += sign * d[k];
              if (pivot) { const a = axisOf(c[3], c[4]), b = axisOf(t[3], t[4]); t[1] += (a[0] - b[0]) * pivot; t[2] += (a[1] - b[1]) * pivot }
              if (Math.abs(t[5] - 1) > .2) continue;
              t[0] = score(t[1], t[2], t[3], t[4], t[5]);
              if (t[0] > c[0]) { c = t; moved = true }
            }
          }
          if (!moved) break;
        }
      }
      refined.push(c);
      if (!top || c[0] > top[0]) top = c;
    }
    if (!top || top[0] <= 0) return null;

    // Ende der Spitze: entlang der Achse so weit gehen, wie noch etwas zu sehen ist
    const [, x, y, tx, ty, len] = top, a = axisOf(tx, ty), at = s => project(x + a[0] * s, y + a[1] * s, a[2] * s);
    let tip = [x, y];
    const q0 = at(0), q1 = at(60), visible = Math.hypot(q1[0] - q0[0], q1[1] - q0[1]); // sichtbare Länge in Pixeln
    if (visible > 8) {
      const ux = (q1[0] - q0[0]) / visible, uy = (q1[1] - q0[1]) / visible;
      const look = (px, py) => { const X = px - .5, Y = py - .5, i = Math.floor(X), j = Math.floor(Y), fx = X - i, fy = Y - j; if (i < 0 || j < 0 || i >= width - 1 || j >= height - 1) return 0; const o = j * width + i; return (E[o] * (1 - fx) + E[o + 1] * fx) * (1 - fy) + (E[o + width] * (1 - fx) + E[o + width + 1] * fx) * fy };
      const see = (px, py) => visible0[Math.min(height - 1, Math.max(0, Math.floor(py))) * width + Math.min(width - 1, Math.max(0, Math.floor(px)))];
      const reach = 35 / 60 * visible, prior = 1 / (8 / 60 * visible); let sum = 0, bestSum = -1e9, bestAt = 0;
      for (let d = visible * 1.3; d >= -reach; d -= .5) {
        const cx = q0[0] + ux * d, cy = q0[1] + uy * d;
        const v = Math.max(look(cx, cy), look(cx - uy * .7, cy + ux * .7), look(cx + uy * .7, cy - ux * .7));
        sum += Math.min(1, v) - .42 * see(cx, cy);
        const val = sum - .5 * (d * prior) ** 2;
        if (d < visible && val > bestSum) { bestSum = val; bestAt = d }
      }
      // Unschärfe verlängert die Spitze: das Ende liegt dort, wo etwa zwei Drittel der Stärke erreicht sind
      const strength = d => { const cx = q0[0] + ux * d, cy = q0[1] + uy * d; return Math.max(look(cx, cy), look(cx - uy * .7, cy + ux * .7), look(cx + uy * .7, cy - ux * .7)) };
      let level = 0, m = 0; for (let d = bestAt + 2.5; d <= bestAt + 9; d += .5) { level += Math.min(4, strength(d)); m++ }
      level /= m; for (let i = 0; i < 14 && strength(bestAt) < level * .65; i++) bestAt += .25;
      tip = toBoard(q0[0] + ux * bestAt, q0[1] + uy * bestAt);
    }
    // Liegt das Ende der Änderungsfläche nah am Modell, bestätigen sich beide – dann ist es genauer.
    // Weichen sie stark ab, war die Fläche unvollständig oder ein Schatten dabei: Modell nehmen.
    const gap = Math.hypot(start[0] - tip[0], start[1] - tip[1]);
    if (gap < AGREE) tip = tip.map((v, i) => v + (start[i] - v) * BLEND);
    // Fast frontal steht der Pfeil im Bild kaum heraus, das Modell hat dann keine Achse: Flächenende behalten
    if (visible / scale / 60 < .25) tip = start.slice(0, 2);
    const t = project(tip[0], tip[1], 0);
    // Andere Lagen, die das Bild fast genauso gut erklären: Dann ist das Ergebnis unsicher
    const others = [];
    for (const c of refined) {
      if (c[0] < top[0] * .9 || Math.hypot(c[1] - x, c[2] - y) < 5) continue;
      const p = project(c[1], c[2], 0); if (p) others.push({ x: p[0], y: p[1] });
    }
    return { x: t[0], y: t[1], others, how: 'model', quality: visible / scale / 60, tilt: [tx, ty], pixels: dart.pixels };
  }

  /* ---------- Pfeil und Schatten gemeinsam einpassen ----------
     Eine einzelne Lampe wirft von jedem Pfeil einen langen Schatten auf die Scheibe. Pfeil und Schatten
     bilden ein „V“, dessen Knick genau die Spitze ist. Ein dunkler Barrel vor einem hellen Feld sieht
     dabei fast aus wie Schatten – deshalb zählt hier jede Veränderung, und die Lage muss beide Linien erklären.
     C = jede Veränderung, K = nur Abdunkelung (Schatten möglich), light = [x, y] mm Versatz je mm Höhe. */
  function fitWithShadow(C, K, visC, visK, width, height, box, project, toBoard, known, trust = 1) {
    const mid = toBoard((box[0] + box[2]) / 2, (box[1] + box[3]) / 2), p0 = project(mid[0], mid[1], 0), p1 = project(mid[0] + 10, mid[1], 0);
    if (!p0 || !p1) return null;
    const scale = Math.hypot(p1[0] - p0[0], p1[1] - p0[1]) / 10, N = width * height;
    // grobe Suche auf weichgezeichneten Karten, nur entlang der Mittellinien
    const net = (a, vis, cost, cap) => { const o = new Float32Array(N); for (let i = 0; i < N; i++) o[i] = Math.min(cap, a[i]) - cost * vis[i]; return o };
    const nc = net(C, visC, .5, 1.3), nk = net(K, visK, .5, 1.1), r = Math.max(1, Math.round(2 * scale)), bc = blur(nc, width, height, r), bk = blur(nk, width, height, r);
    const at = (m, p) => { const x = p[0] | 0, y = p[1] | 0; return x < 0 || y < 0 || x >= width || y >= height ? 0 : m[y * width + x] };
    const tilts = []; for (let tx = -18; tx <= 18; tx += 6) for (let ty = -6; ty <= 42; ty += 6) tilts.push([tx, ty, axisOf(tx, ty)]);
    const lights = []; const reach = trust > 2 ? [-.15, 0, .15] : [-.3, -.15, 0, .15, .3];
    if (known) for (const dx of reach) for (const dy of reach) lights.push([known[0] + dx, known[1] + dy]);
    else for (let lx = -1; lx <= 1.01; lx += .2) for (let ly = -.2; ly <= 1.41; ly += .2) if (Math.hypot(lx, ly) > .3) lights.push([lx, ly]);
    const stride = Math.max(2, Math.round(4 * scale)), coarse = [], S = []; for (let s = 6; s < 148; s += 7) S.push(s);
    for (let v = box[1]; v <= box[3]; v += stride) for (let u = box[0]; u <= box[2]; u += stride) {
      if (at(C, [u, v]) <= 0 && at(bc, [u, v]) <= 0 && visC[(v | 0) * width + (u | 0)] > .8) continue;
      const b = toBoard(u, v); if (Math.hypot(b[0], b[1]) > 215) continue;
      const g = project(b[0], b[1], 0), h = project(b[0], b[1], 100), ex = project(b[0] + 100, b[1], 0), ey = project(b[0], b[1] + 100, 0); if (!h) continue;
      const Z = [(h[0] - g[0]) / 100, (h[1] - g[1]) / 100], X = [(ex[0] - g[0]) / 100, (ex[1] - g[1]) / 100], Y = [(ey[0] - g[0]) / 100, (ey[1] - g[1]) / 100];
      let d = -1e9, tilt = null, k = -1e9, light = null;
      for (const t of tilts) { const a = t[2], ux = X[0] * a[0] + Y[0] * a[1] + Z[0] * a[2], uy = X[1] * a[0] + Y[1] * a[1] + Z[1] * a[2]; let sum = -.08 * (Math.abs(t[0]) / 6 + Math.abs(t[1] - 18) / 6); for (const s of S) sum += at(bc, [g[0] + ux * s, g[1] + uy * s]); if (sum > d) { d = sum; tilt = t } }
      const a = tilt[2];
      for (const l of lights) { const qx = a[0] + l[0] * a[2], qy = a[1] + l[1] * a[2], ux = X[0] * qx + Y[0] * qy, uy = X[1] * qx + Y[1] * qy; let sum = 0; for (const s of S) sum += at(bk, [g[0] + ux * s, g[1] + uy * s]); if (sum > k) { k = sum; light = l } }
      coarse.push([d + .8 * Math.max(0, k), b[0], b[1], tilt[0], tilt[1], 1, light[0], light[1]]);
    }
    coarse.sort((a, b) => b[0] - a[0]);
    const starts = []; for (const c of coarse) { if (starts.every(s => Math.hypot(s[1] - c[1], s[2] - c[2]) > 9)) starts.push(c); if (starts.length === 7) break }
    if (!starts.length) return null;

    const seen = new Int32Array(N); let stamp = 0;
    const step = Math.max(1.5, .8 / scale), rad = [1.2, 3.2, 2.2, 11].map(q => q * scale);
    const cover = (p, rr, map, weight) => {
      let sum = 0; const r2 = rr * rr;
      for (let y = Math.floor(p[1] - rr); y <= p[1] + rr; y++) for (let x = Math.floor(p[0] - rr); x <= p[0] + rr; x++) {
        if (x < 0 || y < 0 || x >= width || y >= height) continue;
        const i = y * width + x, dx = x + .5 - p[0], dy = y + .5 - p[1];
        if (seen[i] === stamp || rr > .8 && dx * dx + dy * dy > r2) continue;
        seen[i] = stamp; sum += weight * map[i];
      }
      return sum;
    };
    const W = [2.2, 1.5, 1.2, .45];
    const score = q => {
      const [, x, y, tx, ty, len, lx, ly] = q, [ax, ay, az] = axisOf(tx, ty); let dart = 0, shade = 0; stamp++;
      for (let s = 0; s <= END; s += s < SHAFT ? step : step * 1.6) {
        const part = s < TIP ? 0 : s < BARREL ? 1 : s < SHAFT ? 2 : 3, d = s * len, p = project(x + ax * d, y + ay * d, az * d); if (!p) return -1e9;
        dart += cover(p, Math.max(.5, rad[part]), nc, W[part]);
      }
      for (let s = 4; s <= END; s += s < SHAFT ? step : step * 1.6) {
        const part = s < TIP ? 0 : s < BARREL ? 1 : s < SHAFT ? 2 : 3, d = s * len, p = project(x + (ax + lx * az) * d, y + (ay + ly * az) * d, 0); if (!p) return -1e9;
        shade += cover(p, Math.max(.5, rad[part]), nk, W[part] * .7);
      }
      const a = tx / 9, b = (ty - 18) / 11, c = (len - 1) / .08, m = known ? ((lx - known[0]) ** 2 + (ly - known[1]) ** 2) / (.02 + .15 / (trust * trust)) : 0;
      q.dart = dart; q.shade = shade;
      return dart + shade - (a * a + b * b + c * c + m) * 25 * scale;
    };
    const refined = [];
    for (const s of starts) {
      let c = s.slice(); c[0] = score(c);
      for (let h = 1; h > .1; h *= .6) {
        const d = [6 * h, 6 * h, 5 * h, 5 * h, .05 * h, .12 * h, .12 * h];
        for (let round = 0; round < 3; round++) {
          let moved = false;
          for (let k = 0; k < 7; k++) for (const sign of [-1, 1]) for (const pivot of k === 2 || k === 3 ? [0, 130] : [0]) {
            const t = c.slice(); t[k + 1] += sign * d[k];
            if (pivot) { const a = axisOf(c[3], c[4]), b = axisOf(t[3], t[4]); t[1] += (a[0] - b[0]) * pivot; t[2] += (a[1] - b[1]) * pivot }
            if (Math.abs(t[5] - 1) > .18) continue;
            t[0] = score(t); if (t[0] > c[0]) { c = t; moved = true }
          }
          // Spitze entlang der Pfeilachse schieben
          for (const sign of [-1, 1]) { const t = c.slice(), a = axisOf(c[3], c[4]), p = project(c[1] + a[0] * 12 * h * sign, c[2] + a[1] * 12 * h * sign, a[2] * 12 * h * sign), b = p && toBoard(p[0], p[1]); if (!b) continue; t[1] = b[0]; t[2] = b[1]; t[0] = score(t); if (t[0] > c[0]) { c = t; moved = true } }
          if (!moved) break;
        }
      }
      refined.push(c);
    }
    refined.sort((a, b) => b[0] - a[0]);
    const top = refined[0], t = project(top[1], top[2], 0);
    if (!t || top[0] <= 0) return null;
    // Flight oder sein Schatten außerhalb des Bildausschnitts: Lage gut, aber Lichtrichtung unsicher
    const ta = axisOf(top[3], top[4]), away = (s, l) => Math.hypot(top[1] + (ta[0] + l * top[6] * ta[2]) * s, top[2] + (ta[1] + l * top[7] * ta[2]) * s), fl = project(top[1] + ta[0] * 130, top[2] + ta[1] * 130, ta[2] * 130), fb = fl && toBoard(fl[0], fl[1]);
    const cut = !fb || Math.hypot(fb[0], fb[1]) > 215 || away(130, 1) > 215;
    const area = scale * scale, others = [];
    for (const c of refined.slice(1)) if (c[0] > top[0] * .88 && Math.hypot(c[1] - top[1], c[2] - top[2]) > 5) { const p = project(c[1], c[2], 0); if (p) others.push({ x: p[0], y: p[1] }) }
    // Punkte je mm²: sagt, wie deutlich Pfeil und Schatten zu sehen sind
    return { x: t[0], y: t[1], others, how: 'shadow', tilt: [top[3], top[4]], light: [top[6], top[7]], cut, dartScore: top.dart / area, shadeScore: top.shade / area };
  }

  // Mittelwert im Quadrat (2r+1)², in zwei Durchgängen
  function blur(src, width, height, r) {
    const tmp = new Float32Array(src.length), out = new Float32Array(src.length), k = 2 * r + 1;
    for (let y = 0; y < height; y++) { let s = 0; const o = y * width; for (let x = -r; x < width; x++) { if (x + r < width) s += src[o + x + r]; if (x - r - 1 >= 0) s -= src[o + x - r - 1]; if (x >= 0) tmp[o + x] = s / k } }
    for (let x = 0; x < width; x++) { let s = 0; for (let y = -r; y < height; y++) { if (y + r < height) s += tmp[(y + r) * width + x]; if (y - r - 1 >= 0) s -= tmp[(y - r - 1) * width + x]; if (y >= 0) out[y * width + x] = s / k } }
    return out;
  }

  /* ---------- Erkennung über mehrere Bilder ----------
     Ablauf: Jedes Bild wird leicht geglättet und mit dem Hintergrund verglichen. Für jedes Pixel ist
     bekannt, wie stark es in Ruhe schwankt (dev) – körnige Bilder bei hohem Zoom lösen so nichts aus.
     Eine Änderung zählt nur, wenn sie örtlich gehäuft auftritt. Danach wartet die Erkennung, bis das
     Bild ruhig ist, mittelt mehrere Bilder (das Rauschen verschwindet weitgehend) und prüft, ob die
     Änderung in beiden Hälften dieser Bilder an derselben Stelle bleibt und wie ein Pfeil aussieht. */
  const SETTLE = 5, WARMUP = 20, EMA = .35;

  function createDartDetector(cfg) {
    const width = cfg.width, height = cfg.height, mask = cfg.mask, n = mask.length;
    // Die Maske ist die Scheibe bis 225 mm: daraus folgt der Maßstab
    const mm = Math.sqrt(Math.PI * 225 * 225 / Math.max(1, n)), px2 = area => area / (mm * mm);
    const minTrigger = Math.max(8, px2(60)), minDart = Math.max(14, px2(90)), bigChange = n * .05;
    const cur = new Float32Array(n * 3), prev = new Float32Array(n * 3), fast = new Float32Array(n * 3), ref = new Float32Array(n * 3);
    const dev = new Float32Array(n), diffs = new Float32Array(n);
    const evidence = new Float32Array(width * height), visibility = new Float32Array(width * height), older = new Uint8Array(width * height);
    const sumA = new Float32Array(n * 3), sumB = new Float32Array(n * 3), avg = new Float32Array(n * 3);
    const where = new Int32Array(width * height).fill(-1);
    for (let j = 0; j < n; j++) where[mask[j]] = j;
    const flag = new Uint8Array(width * height), changedNow = new Uint8Array(n);
    const supported = (f, i) => f[i - 1] + f[i + 1] + f[i - width] + f[i + width] + f[i - width - 1] + f[i - width + 1] + f[i + width - 1] + f[i + width + 1] >= 3;
    // Raster für die örtliche Häufung: Fenster von etwa 36 × 36 mm
    const cell = Math.max(3, Math.round(12 / mm)), gw = Math.ceil(width / cell) + 2, gh = Math.ceil(height / cell) + 2;
    const grid = new Uint16Array(gw * gh), cellOf = new Int32Array(n);
    let bx0 = width, bx1 = 0, by0 = height, by1 = 0;
    for (let j = 0; j < n; j++) {
      const x = mask[j] % width, y = (mask[j] / width) | 0;
      cellOf[j] = (((y / cell) | 0) + 1) * gw + ((x / cell) | 0) + 1;
      if (x < bx0) bx0 = x; if (x > bx1) bx1 = x; if (y < by0) by0 = y; if (y > by1) by1 = y;
    }
    bx0 = Math.max(1, bx0); bx1 = Math.min(width - 2, bx1); by0 = Math.max(1, by0); by1 = Math.min(height - 2, by1);
    const rows = new Uint16Array(width * height * 3);
    const sample = new Float32Array(Math.ceil(n / 7) + 1);
    let started = false, state = 'idle', frames = 0, noise = 3, jitter = 5, calm = 0, calmChange = 0, sensitivity = cfg.sensitivity || 5;
    let settled = 0, countA = 0, countB = 0, movingSince = 0, peak = 0, cool = 0, direction = cfg.direction || null;
    let last = { threshold: 0, motion: 0, change: 0, noise, gain: 1, state: 'warmup', quiet: false };

    // Stufe 5 = 1.0, Stufe 9 = 0.6
    const factor = () => 1.5 - sensitivity * .1;

    // 3×3-Glättung (Gauß): nimmt einzelnen Körnern die Wirkung, die Pfeilspitze bleibt scharf genug
    function load(rgba) {
      for (let y = by0 - 1; y <= by1 + 1; y++) {
        for (let x = bx0, i = y * width + bx0, o = i * 4, q = i * 3; x <= bx1; x++, o += 4, q += 3) {
          rows[q] = rgba[o - 4] + 2 * rgba[o] + rgba[o + 4];
          rows[q + 1] = rgba[o - 3] + 2 * rgba[o + 1] + rgba[o + 5];
          rows[q + 2] = rgba[o - 2] + 2 * rgba[o + 2] + rgba[o + 6];
        }
      }
      const w3 = width * 3;
      for (let j = 0, k = 0; j < n; j++, k += 3) {
        const q = mask[j] * 3;
        cur[k] = (rows[q - w3] + 2 * rows[q] + rows[q + w3]) / 16;
        cur[k + 1] = (rows[q + 1 - w3] + 2 * rows[q + 1] + rows[q + 1 + w3]) / 16;
        cur[k + 2] = (rows[q + 2 - w3] + 2 * rows[q + 2] + rows[q + 2 + w3]) / 16;
      }
    }

    // Belichtung und Weißabgleich ausgleichen: je Farbkanal das mittlere (Median) Verhältnis zum Hintergrund
    const gains = [1, 1, 1];
    function balance(img) {
      for (let c = 0; c < 3; c++) {
        let m = 0;
        for (let k = c; k < n * 3; k += 21) if (img[k] > 40 && ref[k] > 40 && img[k] < 250 && ref[k] < 250) sample[m++] = ref[k] / img[k];
        gains[c] = m > 20 ? Math.min(1.6, Math.max(.6, medianOf(sample, m))) : 1;
      }
    }
    function compare(img) { // größter Farbunterschied je Pixel zum Hintergrund
      const [gr, gg, gb] = gains;
      for (let j = 0, k = 0; j < n; j++, k += 3) {
        const r = Math.abs(img[k] * gr - ref[k]), g = Math.abs(img[k + 1] * gg - ref[k + 1]), b = Math.abs(img[k + 2] * gb - ref[k + 2]);
        diffs[j] = r > g ? (r > b ? r : b) : (g > b ? g : b);
      }
    }
    // Pixel über der Schwelle zählen: insgesamt und im dichtesten Fenster
    function density(base, k, out) {
      for (let j = 0; j < n; j++) { const T = dev[j] * k; flag[mask[j]] = diffs[j] > (T > base ? T : base) ? 1 : 0 }
      grid.fill(0);
      let total = 0, best = 0, solid = 0;
      const half = cell * cell * .5;
      for (let j = 0; j < n; j++) {
        const i = mask[j], on = flag[i] && supported(flag, i) ? 1 : 0;
        if (out) out[j] = on;
        if (on) { total++; grid[cellOf[j]]++ }
      }
      for (let y = 1; y < gh - 1; y++) for (let x = 1, i = y * gw + 1; x < gw - 1; x++, i++) {
        const v = grid[i - gw - 1] + grid[i - gw] + grid[i - gw + 1] + grid[i - 1] + grid[i] + grid[i + 1] + grid[i + gw - 1] + grid[i + gw] + grid[i + gw + 1];
        if (v > best) best = v;
        if (grid[i] > half) solid += grid[i]; // flächig verändert (Hand), nicht nur gesprenkelt
      }
      return { total, best, solid };
    }

    function push(rgba, now) {
      load(rgba);
      if (!started) { started = true; frames = 0; state = 'idle'; ref.set(cur); prev.set(cur); fast.set(cur); dev.fill(3); return { type: 'init' } }
      frames++;
      // gleitendes Mittel der letzten Bilder: Rauschen mittelt sich heraus, ein steckender Pfeil bleibt
      for (let k = 0; k < n * 3; k++) fast[k] += (cur[k] - fast[k]) * EMA;
      balance(fast); compare(fast);
      const level = medianDiff();
      const f = factor(), gg = gains[1];

      // Einlernphase: Hintergrund als Mittel mehrerer Bilder, danach Schwankung je Pixel und Grundunruhe messen
      const learning = frames < WARMUP;
      if (learning) {
        const rate = Math.max(.12, 1 / (frames + 1));
        for (let j = 0; j < n; j++) dev[j] += (diffs[j] - dev[j]) * (frames <= 4 ? 1 : .12);
        learn(cur, rate);
        noise = level;
        if (frames === WARMUP - 7) evenDev();
      }
      const base = Math.max(9 * f, noise * 2.2 * f, level * 2.6), change = density(base, 3.3 * f, changedNow);
      // Bewegung: Unterschied zum vorigen Bild, ebenfalls örtlich gehäuft
      for (let j = 0, k = 0; j < n; j++, k += 3) {
        const r = Math.abs(cur[k] - prev[k]), g = Math.abs(cur[k + 1] - prev[k + 1]), b = Math.abs(cur[k + 2] - prev[k + 2]);
        diffs[j] = Math.max(r, g, b);
      }
      const shake = medianDiff();
      if (learning) jitter += (shake - jitter) * .4;
      const motion = density(Math.max(14 * f, jitter * 3.2), 0, null);
      prev.set(cur);
      if (learning) {
        if (frames >= WARMUP - 7) { calm = Math.max(calm, motion.best * .7); calmChange = Math.max(calmChange, change.best * .7) } else calm = calmChange = 0;
        last = { threshold: base, motion: motion.best, change: change.total, noise, gain: gg, state: 'warmup', quiet: false };
        return frames === WARMUP - 1 ? { type: 'ready' } : null;
      }
      const trigger = Math.min(px2(220), Math.max(minTrigger, calmChange * 2.5)), moveLimit = Math.max(minTrigger, calm * 2.5);
      last = { threshold: base, motion: motion.best, change: change.total, noise, gain: gg, state, trigger, moveLimit, quiet: state === 'idle' && change.best < trigger * .7 };
      if (now < cool) { settle(); if (settled >= 2) { average(); learn(avg, 1); fast.set(avg) } return null }

      if (state === 'idle') {
        if (change.best < trigger) {
          noise += (level - noise) * .1; jitter += (shake - jitter) * .1; calm += (motion.best - calm) * .1; calmChange += (change.best - calmChange) * .1;

          balance(fast); compare(fast); balance(cur);
          const [gr, gg, gb] = gains.map(g => g + (1 - g) * .03);
          for (let j = 0, k = 0; j < n; j++, k += 3) {
            const on = changedNow[j], rate = on ? .02 : .07;
            dev[j] += (Math.min(diffs[j], dev[j] * 3 + 4) - dev[j]) * .03;
            ref[k] += (cur[k] * gr - ref[k]) * rate; ref[k + 1] += (cur[k + 1] * gg - ref[k + 1]) * rate; ref[k + 2] += (cur[k + 2] * gb - ref[k + 2]) * rate;
          }
          return null;
        }
        state = 'moving'; movingSince = now; peak = change.solid; clear(); settle();
        return { type: 'motion' };
      }
      // state === 'moving': sammeln, bis genug ruhige Bilder hintereinander da sind (Pfeil wackelt aus)
      if (change.solid > peak) peak = change.solid;
      if (motion.best > moveLimit) clear();
      settle();
      if (settled >= SETTLE) return evaluate(now);
      if (now - movingSince > 6000) { // Bild kommt nicht zur Ruhe
        const big = peak > bigChange; learn(cur, 1); fast.set(cur); state = 'idle'; peak = 0;
        return { type: big ? 'big' : 'none', change: change.total, part: change.total / n };
      }
      return null;
    }

    function medianDiff() { let m = 0; for (let j = 0; j < n; j += 7) sample[m++] = diffs[j]; return medianOf(sample, m) }
    function clear() { settled = countA = countB = 0; sumA.fill(0); sumB.fill(0) }
    function settle() {
      const target = settled < SETTLE >> 1 ? sumA : sumB;
      if (target === sumA) countA++; else countB++;
      settled++;
      for (let k = 0; k < n * 3; k++) target[k] += cur[k];
    }
    function average() { const c = countA + countB; for (let k = 0; k < n * 3; k++) avg[k] = (sumA[k] + sumB[k]) / c }
    // Hintergrund neu übernehmen
    function learn(img, rate) {
      balance(img);
      // leicht zu 1 hin ziehen, damit die Helligkeit des Hintergrunds nicht über Stunden wegdriftet
      for (let c = 0; c < 3; c++) gains[c] += (1 - gains[c]) * .03;
      for (let k = 0; k < n * 3; k += 3) { ref[k] += (img[k] * gains[0] - ref[k]) * rate; ref[k + 1] += (img[k + 1] * gains[1] - ref[k + 1]) * rate; ref[k + 2] += (img[k + 2] * gains[2] - ref[k + 2]) * rate }
    }
    // Aus wenigen Bildern ist die Schwankung je Pixel nur grob bekannt: zum Median hin ausgleichen
    function evenDev() {
      let m = 0; for (let j = 0; j < n; j += 7) sample[m++] = dev[j];
      const med = medianOf(sample, m);
      for (let j = 0; j < n; j++) dev[j] = Math.max(med * .6, dev[j] * .6 + med * .4);
    }

    // Beim Einschlag wackelt oft das Handy oder die Scheibe: Schon ein Pixel Versatz lässt alle Drähte und Kanten
    // als Veränderung erscheinen. Darum das neue Bild vor dem Vergleich auf den Hintergrund schieben (affin,
    // robuste kleinste Quadrate; der Pfeil selbst zählt dabei kaum). Liefert den Versatz oder null.
    const raw = new Float32Array(n * 3);
    function register(far) {
      const lum = (a, q) => a[q * 3] + a[q * 3 + 1] * 2 + a[q * 3 + 2], g = gains, cx = width / 2, cy = height / 2, S = Math.max(width, height) / 2;
      const p = [0, 0, 0, 0, 0, 0], N = width * height, img = new Float32Array(N).fill(-1);
      for (let j = 0; j < n; j++) img[mask[j]] = avg[j * 3] * g[0] + avg[j * 3 + 1] * 2 * g[1] + avg[j * 3 + 2] * g[2];
      const look = (x, y) => { const i = Math.floor(x), k = Math.floor(y); if (i < 0 || k < 0 || i >= width - 1 || k >= height - 1) return -1; const o = k * width + i, a = img[o], b = img[o + 1], c = img[o + width], d = img[o + width + 1]; if (a < 0 || b < 0 || c < 0 || d < 0) return -1; const u = x - i, v = y - k; return (a * (1 - u) + b * u) * (1 - v) + (c * (1 - u) + d * u) * v };
      const cost = (q, skip = 5) => { let s = 0, m = 0; for (let j = 0; j < n; j += skip) { const i = mask[j], X = i % width, Y = i / width | 0, u = (X - cx) / S, v = (Y - cy) / S, w = look(X + q[0] + q[1] * u + q[2] * v, Y + q[3] + q[4] * u + q[5] * v); if (w < 0) continue; s += Math.min(60, Math.abs(w - lum(ref, j))); m++ } return s / (m || 1) };
      const before = cost(p); let best = before;
      // größerer Versatz: erst grob verschieben, sonst findet die Feinausrichtung die Kanten nicht
      if (far) { let top = cost(p, 17), to = [0, 0]; for (let y = -12; y <= 12; y += 2) for (let x = -12; x <= 12; x += 2) { const c = cost([x, 0, 0, y, 0, 0], 17); if (c < top) { top = c; to = [x, y] } } p[0] = to[0]; p[3] = to[1]; best = cost(p) }
      for (let it = 0; it < 8; it++) {
        const A = Array.from({ length: 6 }, () => new Float64Array(7));
        for (let j = 0; j < n; j += 2) {
          const i = mask[j], l = where[i - 1], r = where[i + 1], o = where[i - width], d = where[i + width]; if (l < 0 || r < 0 || o < 0 || d < 0) continue;
          const gx = (lum(ref, r) - lum(ref, l)) / 2, gy = (lum(ref, d) - lum(ref, o)) / 2; if (gx * gx + gy * gy < 400) continue;
          const X = i % width, Y = i / width | 0, u = (X - cx) / S, v = (Y - cy) / S, w = look(X + p[0] + p[1] * u + p[2] * v, Y + p[3] + p[4] * u + p[5] * v); if (w < 0) continue;
          const e = lum(ref, j) - w, wt = 1 / (1 + (e / 60) ** 2), J = [gx, gx * u, gx * v, gy, gy * u, gy * v];
          for (let a = 0; a < 6; a++) { for (let b = a; b < 6; b++) A[a][b] += wt * J[a] * J[b]; A[a][6] += wt * J[a] * e }
        }
        for (let a = 0; a < 6; a++) { for (let b = 0; b < a; b++) A[a][b] = A[b][a] } for (let a = 0; a < 6; a++) A[a][a] = A[a][a] * 1.001 + 1e-6;
        for (let c = 0; c < 6; c++) { const q = A[c][c]; for (let b = c; b < 7; b++) A[c][b] /= q; for (let a = 0; a < 6; a++) if (a !== c) { const f = A[a][c]; for (let b = c; b < 7; b++) A[a][b] -= f * A[c][b] } }
        const t = p.map((v, a) => v + A[a][6]), now = cost(t); if (!(now < best - .01)) break;
        best = now; for (let a = 0; a < 6; a++) p[a] = t[a];
      }
      const size = Math.max(...[[-1, -1], [1, -1], [1, 1], [-1, 1]].map(([u, v]) => Math.hypot(p[0] + p[1] * u + p[2] * v, p[3] + p[4] * u + p[5] * v)));
      if (size < .25 || size > 20 || best > before * .9) return null;
      // Bild verschoben neu abtasten
      const src = avg.slice(), full = i => where[i];
      for (let j = 0; j < n; j++) {
        const i = mask[j], X = i % width, Y = i / width | 0, u = (X - cx) / S, v = (Y - cy) / S, x = X + p[0] + p[1] * u + p[2] * v, y = Y + p[3] + p[4] * u + p[5] * v, a = Math.floor(x), b = Math.floor(y);
        const o = b * width + a, q = a >= 0 && b >= 0 && a < width - 1 && b < height - 1 ? [full(o), full(o + 1), full(o + width), full(o + width + 1)] : [-1];
        if (q.some(k => k < 0)) { for (let c = 0; c < 3; c++) avg[j * 3 + c] = ref[j * 3 + c] / gains[c]; continue }
        const fx = x - a, fy = y - b;
        for (let c = 0; c < 3; c++) avg[j * 3 + c] = (src[q[0] * 3 + c] * (1 - fx) + src[q[1] * 3 + c] * fx) * (1 - fy) + (src[q[2] * 3 + c] * (1 - fx) + src[q[3] * 3 + c] * fx) * fy;
      }
      return { x: p[0], y: p[3], size };
    }

    // Wie sicher gehört jeder Pixel zum Pfeil (1 = Schwelle)? Ein Schatten macht die Scheibe nur
    // gleichmäßig dunkler; gewertet wird, was sich nicht durch bloßes Abdunkeln erklären lässt.
    function measureEvidence(T) {
      evidence.fill(0);
      for (let j = 0, k = 0; j < n; j++, k += 3) {
        const r = avg[k] * gains[0], g = avg[k + 1] * gains[1], b = avg[k + 2] * gains[2], R = ref[k], G = ref[k + 1], B = ref[k + 2];
        const q = Math.min(1, Math.max(.4, (r * R + g * G + b * B) / (R * R + G * G + B * B + 1)));
        // außerhalb der Maske bleibt die Sichtbarkeit 0: Fehlt dort ein Stück Pfeil, spricht das gegen nichts.
        // Auch vor schon steckenden (gleich aussehenden) Pfeilen ist der neue schlecht zu sehen.
        visibility[mask[j]] = older[mask[j]] ? .25 : Math.min(1, .3 + (R + G + B) / 400); // vor Schwarz ist ein dunkler Pfeil kaum zu sehen
        evidence[mask[j]] = Math.max(Math.abs(r - q * R), Math.abs(g - q * G), Math.abs(b - q * B)) / T;
      }
      // Grundrauschen abziehen, sonst läuft die Suche nach dem Pfeilende bei körnigem Bild ins Leere
      let m = 0; for (let j = 0; j < n; j += 7) sample[m++] = evidence[mask[j]];
      const floor = Math.min(.6, medianOf(sample, m) * 3.0);
      for (let j = 0; j < n; j++) { const i = mask[j]; evidence[i] = Math.max(0, evidence[i] - floor) / (1 - floor) }
    }

    // Karten für fitWithShadow: jede Veränderung (C) und reine Abdunkelung (K), leicht geglättet
    // Die Lampe hängt fest: Die Schattenrichtung wird aus deutlichen Würfen gelernt und gilt dann als bekannt.
    const MIN_DART = 150, MIN_SHADE = 90;
    let light = cfg.light || null, lights = light ? [light, light, light] : [];
    function withShadow(T, pixels) {
      const box = measureShadow(T, pixels), fit = known => fitWithShadow(mapC, mapK, seeC, seeK, width, height, box, cfg.project, cfg.toBoard, known, lights.length);
      let both = light && fit(light);
      if (!both || both.shadeScore < MIN_SHADE) { const free = fit(null); if (free && (!both || free.shadeScore > MIN_SHADE && free.dartScore + free.shadeScore > (both.dartScore + both.shadeScore) * 1.15)) both = free }
      if (both && both.dartScore > MIN_DART * 1.3 && both.shadeScore > MIN_SHADE * 1.2 && !both.cut) {
        lights.push(both.light); if (lights.length > 7) lights.shift();
        const mid = k => lights.map(l => l[k]).sort((a, b) => a - b)[lights.length >> 1]; light = [mid(0), mid(1)];
      }
      return both;
    }
    const mapC = new Float32Array(width * height), mapK = new Float32Array(width * height), seeC = new Float32Array(width * height), seeK = new Float32Array(width * height), delta = [0, 1, 2].map(() => new Float32Array(width * height));
    function measureShadow(T, pixels) {
      mapC.fill(0); mapK.fill(0); seeC.fill(0); seeK.fill(0);
      for (let j = 0, k = 0; j < n; j++, k += 3) for (let c = 0; c < 3; c++) delta[c][mask[j]] = avg[k + c] * gains[c] - ref[k + c];
      const soft = delta.map(d => blur(d, width, height, 1)), m0 = sample; let m = 0;
      for (let j = 0, k = 0; j < n; j++, k += 3) {
        const i = mask[j], dr = soft[0][i], dg = soft[1][i], db = soft[2][i], sum = ref[k] + ref[k + 1] + ref[k + 2];
        mapC[i] = Math.max(Math.abs(dr), Math.abs(dg), Math.abs(db)) / T; if (j % 7 === 0) m0[m++] = mapC[i];
        const loss = -(dr + dg + db) / (sum + 1);
        mapK[i] = dr < T * .3 && dg < T * .3 && db < T * .4 && loss > .1 && loss < .85 && evidence[i] < 1.2 ? mapC[i] : 0;
        seeC[i] = older[i] ? .3 : Math.min(1, .3 + sum / 400); seeK[i] = Math.min(1, sum / 420);
      }
      const floor = Math.min(.5, medianOf(m0, m) * 2);
      for (let j = 0; j < n; j++) { const i = mask[j]; mapC[i] = Math.max(0, mapC[i] - floor) * 1.4; mapK[i] = Math.max(0, mapK[i] - floor) * 1.4 }
      let x0 = width, x1 = 0, y0 = height, y1 = 0; for (const p of pixels) { const x = p % width, y = p / width | 0; if (x < x0) x0 = x; if (x > x1) x1 = x; if (y < y0) y0 = y; if (y > y1) y1 = y }
      const pad = 90 / mm; return [Math.max(1, x0 - pad), Math.max(1, y0 - pad), Math.min(width - 2, x1 + pad), Math.min(height - 2, y1 + pad)];
    }

    function evaluate(now) {
      state = 'idle';
      average(); balance(avg); compare(avg);
      raw.set(avg);
      const edges = density(Math.max(9 * factor(), noise * 2.2 * factor()), 3.2 * factor(), null).solid, slip = register(edges > minDart * 3); if (slip) { balance(avg); compare(avg) }
      const f = factor(), base = Math.max(9 * f, noise * 2.2 * f, medianDiff() * 2.6), changed = new Uint8Array(width * height), diff = new Uint8Array(n);
      const { total: count, solid } = density(base, 3.2 * f, diff), [gr, gg, gb] = gains;
      // Ist nur das Bild verrutscht, war die große Veränderung keine Hand vor der Scheibe
      const wasBig = peak > (slip ? Math.max(bigChange, edges * 1.4) : bigChange); peak = 0;
      // Hand im Bild (Pfeile ziehen) oder Kamera bewegt: große Änderung während der Bewegung
      if (solid > bigChange || wasBig) {
        learn(avg, 1); fast.set(avg); clear(); cool = now + 600; older.fill(0);
        return { type: 'big', change: count, part: count / n };
      }
      let shade = 0;
      for (let j = 0, k = 0; j < n; j++, k += 3) {
        if (!diff[j]) continue;
        const r = avg[k] * gr, g = avg[k + 1] * gg, b = avg[k + 2] * gb, R = ref[k], G = ref[k + 1], B = ref[k + 2];
        // Schatten: nur dunkler, Farbton bleibt gleich → gehört nicht zum Pfeil
        const s1 = r + g + b, s0 = R + G + B;
        if (s1 < s0 * .93 && r <= R + 4 && g <= G + 4 && b <= B + 4) {
          if (s0 < 120) { shade++; continue } // auf schwarzen Segmenten wird ein Schatten nur noch dunkler
          let a0 = 0, a1 = 0, a2 = 0, c0 = 0, c1 = 0, c2 = 0;
          const i = mask[j];
          for (const o of [-width - 1, -width, -width + 1, -1, 0, 1, width - 1, width, width + 1]) {
            const q = where[i + o]; if (q < 0 || !diff[q]) continue;
            a0 += avg[q * 3]; a1 += avg[q * 3 + 1]; a2 += avg[q * 3 + 2]; c0 += ref[q * 3]; c1 += ref[q * 3 + 1]; c2 += ref[q * 3 + 2];
          }
          const sa = a0 + a1 + a2, sc = c0 + c1 + c2;
          if (sa > 30) {
            const dc = Math.max(Math.abs(a0 / sa - c0 / sc), Math.abs(a1 / sa - c1 / sc), Math.abs(a2 / sa - c2 / sc));
            if (dc < .03) { shade++; continue }
          }
        }
        changed[mask[j]] = 1;
      }
      let dart = despeckle(changed, base, 3.2 * f) >= minDart ? findDart(changed, width, height, mask, direction) : null, why = dart ? '' : 'klein';
      if (dart && dart.size < minDart) { dart = null; why = 'klein' }
      if (dart && !slip && !persists(dart.pixels, base)) { dart = null; why = 'flüchtig' }
      if (dart && !shaped(dart.pixels)) { dart = null; why = 'form' }
      if (dart && cfg.project && cfg.toBoard) {
        measureEvidence(base);
        const fit = fitDart(evidence, visibility, width, height, dart, cfg.project, cfg.toBoard);
        const both = withShadow(base, dart.pixels);
        if (fit) Object.assign(dart, fit);
        // Ohne deutlichen Schatten (mehrere Lampen, Ringlicht) bleibt es beim Pfeilmodell allein
        if (both && both.dartScore > MIN_DART && (both.shadeScore > MIN_SHADE || !fit)) { if (!fit && both.shadeScore <= MIN_SHADE) delete both.light;
          // Sind sich beide Verfahren fast einig, ist die Mitte am genauesten
          if (fit && Math.hypot(fit.x - both.x, fit.y - both.y) * mm < 6) { both.x = (both.x + fit.x) / 2; both.y = (both.y + fit.y) / 2 }
          Object.assign(dart, both) }
        for (let j = 0; j < n; j++) if (evidence[mask[j]] > 1) older[mask[j]] = 1;
      }
      learn(raw, slip || dart || count > minDart * 4 ? 1 : .4); fast.set(raw); clear();
      if (!dart) return { type: 'none', change: count, why, dbg: shade };
      return { type: 'dart', x: dart.x, y: dart.y, size: dart.size, length: dart.length, how: dart.how, quality: dart.quality, others: dart.others || [], tilt: dart.tilt, light: dart.light, slip: slip ? slip.size : 0, pixels: dart.pixels, change: count };
    }
    // Rauschreste entfernen: Eine Fläche muss genug „Gewicht“ haben (Größe × Deutlichkeit)
    const stack = new Int32Array(n), seen = new Uint8Array(width * height);
    function despeckle(changed, base, k) {
      seen.fill(0);
      const need = Math.max(6, px2(10));
      let kept = 0;
      for (let j = 0; j < n; j++) {
        if (!changed[mask[j]] || seen[mask[j]]) continue;
        let top = 0, size = 0, mass = 0;
        stack[size++] = mask[j]; seen[mask[j]] = 1;
        while (top < size) {
          const p = stack[top++], q = where[p];
          mass += Math.min(4, diffs[q] / Math.max(base, dev[q] * k)) - 1;
          for (const o of [-width - 1, -width, -width + 1, -1, 1, width - 1, width, width + 1]) if (changed[p + o] && !seen[p + o]) { seen[p + o] = 1; stack[size++] = p + o }
        }
        if (mass < need) for (let i = 0; i < size; i++) changed[stack[i]] = 0; else kept += size;
      }
      return kept;
    }
    // Bleibt die Änderung in beiden Hälften der gesammelten Bilder an derselben Stelle?
    function persists(pixels, base) {
      for (const [sum, c] of [[sumA, countA], [sumB, countB]]) {
        let hit = 0;
        for (const p of pixels) {
          const k = where[p] * 3; if (k < 0) continue;
          if (Math.max(Math.abs(sum[k] / c * gains[0] - ref[k]), Math.abs(sum[k + 1] / c * gains[1] - ref[k + 1]), Math.abs(sum[k + 2] / c * gains[2] - ref[k + 2])) > base * .7) hit++;
        }
        if (hit < pixels.length * .7) return false;
      }
      return true;
    }
    // Ein Pfeil ist mindestens so lang wie ein Flight breit und keine lose Punktwolke
    function shaped(pixels) {
      let x0 = Infinity, x1 = -Infinity, y0 = Infinity, y1 = -Infinity;
      for (const p of pixels) { const x = p % width, y = (p / width) | 0; if (x < x0) x0 = x; if (x > x1) x1 = x; if (y < y0) y0 = y; if (y > y1) y1 = y }
      const extent = Math.hypot(x1 - x0 + 1, y1 - y0 + 1) * mm;
      return extent > 18 && extent < 260;
    }

    // Live-Ansicht der Änderungen (für die Diagnose-Anzeige)
    function changedPixels() {
      const out = [];
      for (let j = 0; j < n; j++) if (changedNow[j]) out.push(mask[j]);
      return out;
    }

    return {
      push,
      reset() { started = false; clear(); cool = 0; older.fill(0) },
      setSensitivity(v) { sensitivity = v },
      setDirection(fn) { direction = fn },
      stats: () => last,
      light: () => light,
      changedPixels
    };
  }

  const api = { createDartDetector, dartDirectionField, findDart, fitDart };
  root.DartaDartDetect = api;
  if (typeof module !== 'undefined' && module.exports) module.exports = api;
})(typeof globalThis !== 'undefined' ? globalThis : this);
