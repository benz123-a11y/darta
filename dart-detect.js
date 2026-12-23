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
    const typical = 0.8 * S * Math.max(1, zoom || 1);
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
      out.push(Math.log(q.f / typical) / .12 * 1.2); // Brennweite: um den typischen Wert, ±12 %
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
    const t = project(tip[0], tip[1], 0);
    // Andere Lagen, die das Bild fast genauso gut erklären: Dann ist das Ergebnis unsicher
    const others = [];
    for (const c of refined) {
      if (c[0] < top[0] * .9 || Math.hypot(c[1] - x, c[2] - y) < 5) continue;
      const p = project(c[1], c[2], 0); if (p) others.push({ x: p[0], y: p[1] });
    }
    return { x: t[0], y: t[1], others, how: 'model', quality: visible / scale / 60, tilt: [tx, ty], pixels: dart.pixels };
  }

  /* ---------- Erkennung über mehrere Bilder ---------- */

  const STILL_FRAMES = 4;

  function createDartDetector(cfg) {
    const width = cfg.width, height = cfg.height, mask = cfg.mask, n = mask.length;
    const minMotion = Math.max(8, n * .00012), minDart = Math.max(14, n * .00025), bigChange = n * .06;
    const cur = new Float32Array(n * 3), sum = new Float32Array(n * 3), evidence = new Float32Array(width * height), visibility = new Float32Array(width * height), older = new Uint8Array(width * height), lum = new Float32Array(n);
    const where = new Int32Array(width * height).fill(-1); // Bildpixel → Index in der Maske
    const motionFlag = new Uint8Array(width * height), changeFlag = new Uint8Array(width * height);
    const supported = (f, i) => f[i - 1] + f[i + 1] + f[i - width] + f[i + width] + f[i - width - 1] + f[i - width + 1] + f[i + width - 1] + f[i + width + 1] >= 2;
    for (let j = 0; j < n; j++) where[mask[j]] = j;
    const sample = new Float32Array(Math.ceil(n / 7) + 1), sample2 = new Float32Array(Math.ceil(n / 7) + 1), sample3 = new Float32Array(Math.ceil(n / 5) + 1);
    let ref = null, prev = null, prevChanged = new Uint8Array(n), changedNow = new Uint8Array(n);
    let state = 'idle', quiet = 0, summed = 0, pending = 0, movingSince = 0, peak = 0, cool = 0, noise = 3, frames = 0, calm = 0, floor = 0, sensitivity = cfg.sensitivity || 5;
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
        if (steady >= minDart) { if (++pending >= 2) { state = 'moving'; quiet = 1; movingSince = now; peak = change; collectStill(true); pending = 0; return null } }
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
      // Ruhige Bilder mitteln: weniger Rauschen, die dünne Spitze hebt sich besser ab
      if (quiet) collectStill(quiet === 1);
      if (quiet >= STILL_FRAMES || now - movingSince > 5000) {
        if (quiet > 1) for (let k = 0; k < n * 3; k++) cur[k] = sum[k] / summed;
        return evaluate(gain, now);
      }
      return null;
    }

    function collectStill(first) {
      if (first) { sum.fill(0); summed = 0 }
      for (let k = 0; k < n * 3; k++) sum[k] += cur[k];
      summed++;
    }

    // Wie sicher gehört jeder Pixel zum Pfeil (1 = Schwelle)? Ein Schatten macht die Scheibe nur
    // gleichmäßig dunkler; gewertet wird, was sich nicht durch bloßes Abdunkeln erklären lässt.
    function measureEvidence(gain, T) {
      evidence.fill(0);
      for (let j = 0, k = 0; j < n; j++, k += 3) {
        const r = cur[k] * gain, g = cur[k + 1] * gain, b = cur[k + 2] * gain, R = ref[k], G = ref[k + 1], B = ref[k + 2];
        const q = Math.min(1, Math.max(.4, (r * R + g * G + b * B) / (R * R + G * G + B * B + 1)));
        // außerhalb der Maske bleibt die Sichtbarkeit 0: Fehlt dort ein Stück Pfeil, spricht das gegen nichts.
        // Auch vor schon steckenden (gleich aussehenden) Pfeilen ist der neue schlecht zu sehen.
        visibility[mask[j]] = older[mask[j]] ? .25 : Math.min(1, .3 + (R + G + B) / 400); // vor Schwarz ist ein dunkler Pfeil kaum zu sehen
        evidence[mask[j]] = Math.max(Math.abs(r - q * R), Math.abs(g - q * G), Math.abs(b - q * B)) / T;
      }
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
        absorb(gain); cool = now + 600; older.fill(0);
        return { type: 'big', change: count, part: count / n };
      }
      if (count - shade < minDart) return { type: 'none', change: count };
      const dart = findDart(changed, width, height, mask, direction);
      if (dart && cfg.project && cfg.toBoard) {
        measureEvidence(gain, T);
        const fit = fitDart(evidence, visibility, width, height, dart, cfg.project, cfg.toBoard);
        if (fit) Object.assign(dart, fit);
        for (let j = 0; j < n; j++) if (evidence[mask[j]] > 1) older[mask[j]] = 1;
      }
      absorb(gain);
      if (!dart || dart.size < minDart * .6) return { type: 'none', change: count };
      return { type: 'dart', x: dart.x, y: dart.y, size: dart.size, length: dart.length, how: dart.how, quality: dart.quality, others: dart.others || [], pixels: dart.pixels, change: count };
    }

    function absorb(gain) {
      for (let k = 0; k < n * 3; k++) ref[k] = cur[k] * gain;
      prevChanged.fill(0);
    }

    function reset() {
      ref = new Float32Array(n * 3); prev = new Float32Array(n * 3);
      for (let k = 0; k < n * 3; k++) { ref[k] = cur[k]; prev[k] = cur[k] }
      prevChanged.fill(0); state = 'idle'; quiet = 0; pending = 0; frames = 0; floor = 0; older.fill(0);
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

  const api = { createDartDetector, dartDirectionField, findDart, fitDart };
  root.DartaDartDetect = api;
  if (typeof module !== 'undefined' && module.exports) module.exports = api;
})(typeof globalThis !== 'undefined' ? globalThis : this);
