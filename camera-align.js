(function (root) {
  'use strict';

  const RINGS = [
    { ratio: 1, weight: 1.1 },
    { ratio: 162 / 170, weight: 1 },
    { ratio: 107 / 170, weight: 1.2 },
    { ratio: 99 / 170, weight: 1 },
    { ratio: 15.9 / 170, weight: .55 },
    { ratio: 6.35 / 170, weight: .35 }
  ];
  const ANGLES = 32;
  const COS = Array.from({ length: ANGLES }, (_, i) => Math.cos(i * Math.PI * 2 / ANGLES));
  const SIN = Array.from({ length: ANGLES }, (_, i) => Math.sin(i * Math.PI * 2 / ANGLES));

  function scoreCircle(gray, width, height, cx, cy, radius) {
    let score = 0, weight = 0, supported = 0, major = 0;
    for (const ring of RINGS) {
      const r = radius * ring.ratio;
      const delta = Math.max(1, Math.min(3, radius * (ring.ratio < .15 ? .035 : .014)));
      let ringScore = 0, edgeCount = 0;
      for (let i = 0; i < ANGLES; i++) {
        const x1 = Math.round(cx + COS[i] * (r - delta));
        const y1 = Math.round(cy + SIN[i] * (r - delta));
        const x2 = Math.round(cx + COS[i] * (r + delta));
        const y2 = Math.round(cy + SIN[i] * (r + delta));
        if (x1 < 0 || y1 < 0 || x2 >= width || y2 >= height) continue;
        const edge = Math.abs(gray[y2 * width + x2] - gray[y1 * width + x1]);
        ringScore += edge;
        if (edge > 10) edgeCount++;
      }
      const support = edgeCount / ANGLES;
      score += ringScore / ANGLES * ring.weight;
      weight += ring.weight;
      supported += support * ring.weight;
      if (ring.ratio > .5 && support >= .35) major++;
    }
    return { score: score / weight, support: supported / weight, major };
  }

  function sectorContrast(gray, width, height, cx, cy, radius) {
    let best = 0;
    for (let offset = 0; offset < 18; offset += 3) {
      let total = 0;
      for (const ring of [.7, .79, .88]) {
        let even = 0, odd = 0;
        for (let sector = 0; sector < 20; sector++) {
          const angle = (offset + sector * 18) * Math.PI / 180;
          const x = Math.round(cx + Math.cos(angle) * radius * ring);
          const y = Math.round(cy + Math.sin(angle) * radius * ring);
          const value = gray[y * width + x];
          if (sector % 2) odd += value;
          else even += value;
        }
        total += Math.abs(even / 10 - odd / 10);
      }
      best = Math.max(best, total / 3);
    }
    return best;
  }

  function detectBoard(gray, width, height) {
    if (!(gray instanceof Uint8Array || gray instanceof Uint8ClampedArray) ||
        !Number.isInteger(width) || !Number.isInteger(height) || width < 40 || height < 40 ||
        gray.length < width * height) return null;

    const minSide = Math.min(width, height);
    const minRadius = Math.max(12, minSide * .055);
    const maxRadius = minSide * .47;
    const centerStep = Math.max(2, Math.round(minSide / 64));
    const radiusStep = Math.max(2, Math.round(minSide / 72));
    let best = null;

    for (let radius = minRadius; radius <= maxRadius; radius += radiusStep) {
      for (let cy = radius + 2; cy < height - radius - 2; cy += centerStep) {
        for (let cx = radius + 2; cx < width - radius - 2; cx += centerStep) {
          const result = scoreCircle(gray, width, height, cx, cy, radius);
          if (!best || result.score > best.score) best = { x: cx, y: cy, radius, ...result };
        }
      }
    }
    if (!best || best.score < 9 || best.support < .18 || best.major < 2) return null;

    const refineRadius = radiusStep;
    const refineCenter = centerStep;
    for (let radius = Math.max(minRadius, best.radius - refineRadius);
      radius <= Math.min(maxRadius, best.radius + refineRadius); radius += 1) {
      for (let cy = Math.max(radius + 2, best.y - refineCenter);
        cy <= Math.min(height - radius - 3, best.y + refineCenter); cy++) {
        for (let cx = Math.max(radius + 2, best.x - refineCenter);
          cx <= Math.min(width - radius - 3, best.x + refineCenter); cx++) {
          const result = scoreCircle(gray, width, height, cx, cy, radius);
          if (result.score > best.score) best = { x: cx, y: cy, radius, ...result };
        }
      }
    }

    const sectors = sectorContrast(gray, width, height, best.x, best.y, best.radius);
    if (best.score < 11 || best.support < .22 || best.major < 2 || sectors < 10) return null;
    return { x: best.x, y: best.y, radius: best.radius, confidence: best.score, sectorContrast: sectors };
  }

  /* ===== Ellipsen-Erkennung über die roten und grünen Ringe =====
     Funktioniert auch bei schräger Kamera: Der äußere Doppelring wird als Ellipse
     angepasst, die Bull-Mitte als echter Mittelpunkt genommen und daraus die vier
     Kalibrierpunkte (20, 6, 3, 11) perspektivisch korrekt bestimmt. */

  const D2R = Math.PI / 180;

  // gain > 1 hellt dunkle Bilder rechnerisch auf; loose lässt blassere und durch warmes Licht
  // verschobene Farben zu. Ob es wirklich eine Dartscheibe ist, prüft danach fromCandidate.
  function colorMask(rgba, n, gain = 1, loose = false) {
    const mask = new Uint8Array(n), minMax = 40 / gain, minD = (loose ? 20 : 28) / gain, sat = loose ? .24 : .36;
    const redMax = loose ? 24 : 20, greenMin = loose ? 62 : 75, greenMax = loose ? 190 : 170;
    for (let i = 0, j = 0; i < n; i++, j += 4) {
      const r = rgba[j], g = rgba[j + 1], b = rgba[j + 2];
      const max = r > g ? (r > b ? r : b) : (g > b ? g : b);
      const min = r < g ? (r < b ? r : b) : (g < b ? g : b);
      const d = max - min;
      if (max < minMax || d < minD || d < max * sat) continue;
      let h = max === r ? ((g - b) / d) % 6 : max === g ? (b - r) / d + 2 : (r - g) / d + 4;
      h *= 60; if (h < 0) h += 360;
      if (h <= redMax || h >= 335) mask[i] = 1;
      else if (h >= greenMin && h <= greenMax) mask[i] = 2;
    }
    return mask;
  }

  // Weißabgleich: helle Flächen (Wand, helle Segmente) neutral und hell rechnen. Hilft bei
  // Lampen- und Kerzenlicht, das Grün und Rot in Richtung Orange verschiebt.
  function whiteBalance(rgba, n) {
    const top = [0, 1, 2].map(k => {
      const hist = new Uint32Array(256);
      for (let j = k; j < n * 4; j += 4) hist[rgba[j]]++;
      let v = 255, seen = 0;
      while (v > 8 && (seen += hist[v]) < n * .06) v--;
      return Math.min(6, 220 / v);
    });
    const out = new Uint8ClampedArray(n * 4);
    for (let j = 0; j < n * 4; j += 4) { out[j] = rgba[j] * top[0]; out[j + 1] = rgba[j + 1] * top[1]; out[j + 2] = rgba[j + 2] * top[2]; out[j + 3] = 255 }
    return out;
  }

  function median(values) {
    const a = Float64Array.from(values).sort();
    return a.length ? a[a.length >> 1] : 0;
  }

  function percentile(values, p) {
    const a = Float64Array.from(values).sort();
    return a.length ? a[Math.min(a.length - 1, Math.floor(a.length * p))] : 0;
  }

  function roughCenter(mask, width, height) {
    const xs = [], ys = [];
    for (let y = 0, i = 0; y < height; y++) for (let x = 0; x < width; x++, i++) if (mask[i]) { xs.push(x); ys.push(y) }
    if (xs.length < Math.max(60, width * height * .003)) return null;
    let cx = median(xs), cy = median(ys), radius = 0;
    for (let iteration = 0; iteration < 5; iteration++) {
      const dist = xs.map((x, i) => Math.hypot(x - cx, ys[i] - cy));
      const limit = iteration ? radius * 1.25 : Infinity;
      const keep = [];
      for (let i = 0; i < dist.length; i++) if (dist[i] < limit) keep.push(i);
      if (keep.length < 40) return null;
      cx = median(keep.map(i => xs[i])); cy = median(keep.map(i => ys[i]));
      radius = percentile(keep.map(i => Math.hypot(xs[i] - cx, ys[i] - cy)), .9);
    }
    return radius > 8 ? { x: cx, y: cy, radius } : null;
  }

  // Kandidaten aus zusammenhängenden Farbflächen: Doppel- und Triple-Ring sind hohle Ringe,
  // ein roter Schrank oder eine grüne Pflanze dagegen gefüllte Flächen.
  function ringCandidates(mask, width, height) {
    const n = width * height, dil = new Uint8Array(n);
    for (let y = 1; y < height - 1; y++) for (let x = 1; x < width - 1; x++) {
      const i = y * width + x;
      if (mask[i] || mask[i - 1] || mask[i + 1] || mask[i - width] || mask[i + width]) dil[i] = 1;
    }
    const label = new Int32Array(n), out = [], stack = [];
    let next = 0;
    for (let start = 0; start < n; start++) {
      if (!dil[start] || label[start]) continue;
      next++; label[start] = next; stack.push(start);
      let count = 0, x0 = width, x1 = 0, y0 = height, y1 = 0;
      while (stack.length) {
        const i = stack.pop(), x = i % width, y = (i / width) | 0;
        count++;
        if (x < x0) x0 = x; if (x > x1) x1 = x; if (y < y0) y0 = y; if (y > y1) y1 = y;
        for (const j of [i - 1, i + 1, i - width, i + width]) if (dil[j] && !label[j]) { label[j] = next; stack.push(j) }
      }
      const w = x1 - x0 + 1, h = y1 - y0 + 1;
      if (w < 16 || h < 16 || w / h > 3.3 || h / w > 3.3 || count / (w * h) > .45) continue;
      const cx = (x0 + x1) / 2, cy = (y0 + y1) / 2;
      if (label[Math.round(cy) * width + Math.round(cx)] === next) continue; // nicht hohl
      out.push({ x: cx, y: cy, radius: Math.max(w, h) / 2, count });
    }
    return out.sort((a, b) => b.count - a.count).slice(0, 4);
  }

  // Strahlen vom Mittelpunkt nach außen: letzter farbiger Pixel = Außenkante des Doppelrings.
  function castRays(mask, width, height, cx, cy, radius, count) {
    const points = [];
    for (let k = 0; k < count; k++) {
      const a = k * Math.PI * 2 / count, c = Math.cos(a), s = Math.sin(a);
      let last = 0;
      for (let r = radius * .3; r < radius * 1.7; r += .75) {
        const x = Math.round(cx + c * r), y = Math.round(cy + s * r);
        if (x < 0 || y < 0 || x >= width || y >= height) { if (r - last < radius * .08) last = -1; break }
        if (mask[y * width + x]) last = r;
        else if (last > 0 && r - last > radius * .42) break;
      }
      points.push(last >= radius * .45 ? { x: cx + c * (last + .5), y: cy + s * (last + .5), r: last } : null);
    }
    // Ausreißer (Pfeile, Flights, Hintergrund) über den Median der Nachbarstrahlen entfernen
    return points.filter((p, k) => {
      if (!p) return false;
      const near = [];
      for (let o = -4; o <= 4; o++) { const q = points[(k + o + count) % count]; if (q) near.push(q.r) }
      const m = median(near);
      return near.length >= 4 && Math.abs(p.r - m) / m < .06;
    });
  }

  function cubicRoots(a, b, c) {
    const q = (a * a - 3 * b) / 9, r = (2 * a * a * a - 9 * a * b + 27 * c) / 54;
    if (r * r < q * q * q) {
      const t = Math.acos(Math.max(-1, Math.min(1, r / Math.sqrt(q * q * q)))), m = -2 * Math.sqrt(q);
      return [m * Math.cos(t / 3) - a / 3, m * Math.cos((t + 2 * Math.PI) / 3) - a / 3, m * Math.cos((t - 2 * Math.PI) / 3) - a / 3];
    }
    const A = -Math.sign(r) * Math.cbrt(Math.abs(r) + Math.sqrt(r * r - q * q * q));
    return [A + (A ? q / A : 0) - a / 3];
  }

  function inv3(m) {
    const [a, b, c, d, e, f, g, h, i] = m, A = e * i - f * h, B = -(d * i - f * g), C = d * h - e * g, D = a * A + b * B + c * C;
    if (!D) return null;
    return [A / D, -(b * i - c * h) / D, (b * f - c * e) / D, B / D, (a * i - c * g) / D, -(a * f - c * d) / D, C / D, -(a * h - b * g) / D, (a * e - b * d) / D];
  }

  // Direkte Ellipsenanpassung (Fitzgibbon, numerisch stabil nach Halíř & Flusser)
  function fitEllipse(points) {
    if (points.length < 8) return null;
    let mx = 0, my = 0;
    for (const p of points) { mx += p.x; my += p.y }
    mx /= points.length; my /= points.length;
    let ss = 0;
    for (const p of points) ss += (p.x - mx) ** 2 + (p.y - my) ** 2;
    const scale = Math.sqrt(ss / points.length) || 1;
    const S1 = new Array(9).fill(0), S2 = new Array(9).fill(0), S3 = new Array(9).fill(0);
    for (const p of points) {
      const x = (p.x - mx) / scale, y = (p.y - my) / scale, d1 = [x * x, x * y, y * y], d2 = [x, y, 1];
      for (let i = 0; i < 3; i++) for (let j = 0; j < 3; j++) {
        S1[i * 3 + j] += d1[i] * d1[j]; S2[i * 3 + j] += d1[i] * d2[j]; S3[i * 3 + j] += d2[i] * d2[j];
      }
    }
    const S3i = inv3(S3); if (!S3i) return null;
    const T = new Array(9).fill(0); // T = -S3^-1 * S2^T
    for (let i = 0; i < 3; i++) for (let j = 0; j < 3; j++) {
      let v = 0; for (let k = 0; k < 3; k++) v += S3i[i * 3 + k] * S2[j * 3 + k];
      T[i * 3 + j] = -v;
    }
    const M = new Array(9).fill(0); // M = S1 + S2 * T
    for (let i = 0; i < 3; i++) for (let j = 0; j < 3; j++) {
      let v = S1[i * 3 + j]; for (let k = 0; k < 3; k++) v += S2[i * 3 + k] * T[k * 3 + j];
      M[i * 3 + j] = v;
    }
    const N = [M[6] / 2, M[7] / 2, M[8] / 2, -M[3], -M[4], -M[5], M[0] / 2, M[1] / 2, M[2] / 2];
    const tr = N[0] + N[4] + N[8];
    const minors = N[0] * N[4] - N[1] * N[3] + N[0] * N[8] - N[2] * N[6] + N[4] * N[8] - N[5] * N[7];
    const det = N[0] * (N[4] * N[8] - N[5] * N[7]) - N[1] * (N[3] * N[8] - N[5] * N[6]) + N[2] * (N[3] * N[7] - N[4] * N[6]);
    let best = null;
    for (const lambda of cubicRoots(-tr, minors, -det)) {
      const rows = [[N[0] - lambda, N[1], N[2]], [N[3], N[4] - lambda, N[5]], [N[6], N[7], N[8] - lambda]];
      let v = null, norm = 0;
      for (const [p, q] of [[0, 1], [0, 2], [1, 2]]) {
        const a = rows[p], b = rows[q], c = [a[1] * b[2] - a[2] * b[1], a[2] * b[0] - a[0] * b[2], a[0] * b[1] - a[1] * b[0]];
        const n = Math.hypot(c[0], c[1], c[2]);
        if (n > norm) { norm = n; v = c }
      }
      if (!v || !norm) continue;
      const cond = 4 * v[0] * v[2] - v[1] * v[1];
      if (cond > 0 && (!best || cond / norm / norm > best.cond)) best = { v: v.map(x => x / norm), cond: cond / norm / norm };
    }
    if (!best) return null;
    const a1 = best.v, a2 = [0, 1, 2].map(i => T[i * 3] * a1[0] + T[i * 3 + 1] * a1[1] + T[i * 3 + 2] * a1[2]);
    const [A, B, C] = a1, [D, E, F] = a2;
    const conic = [A, B / 2, D / 2, B / 2, C, E / 2, D / 2, E / 2, F];
    const den = B * B - 4 * A * C; if (den >= 0) return null;
    const x0 = (2 * C * D - B * E) / den, y0 = (2 * A * E - B * D) / den;
    const F0 = A * x0 * x0 + B * x0 * y0 + C * y0 * y0 + D * x0 + E * y0 + F;
    const mean = (A + C) / 2, root = Math.hypot((A - C) / 2, B / 2), l1 = mean + root, l2 = mean - root;
    if (-F0 / l1 <= 0 || -F0 / l2 <= 0) return null;
    const ax1 = Math.sqrt(-F0 / l1) * scale, ax2 = Math.sqrt(-F0 / l2) * scale;
    return {
      conic, mx, my, scale, F0, x: x0 * scale + mx, y: y0 * scale + my,
      major: Math.max(ax1, ax2), minor: Math.min(ax1, ax2),
      // normierter Radius: 1 = auf der Ellipse, 0 = Mittelpunkt
      rho(px, py) {
        const dx = (px - mx) / scale - x0, dy = (py - my) / scale - y0;
        return Math.sqrt(Math.max(0, (A * dx * dx + B * dx * dy + C * dy * dy) / -F0));
      }
    };
  }

  function robustEllipse(points) {
    let used = points, ellipse = fitEllipse(used);
    for (let round = 0; ellipse && round < 4; round++) {
      const tol = round ? .03 : .06;
      const next = points.filter(p => Math.abs(ellipse.rho(p.x, p.y) - 1) < tol);
      if (next.length < 12) return null;
      if (next.length === used.length) break;
      used = next; ellipse = fitEllipse(used);
    }
    return ellipse ? { ellipse, inliers: used.length } : null;
  }

  // Echter Mittelpunkt: Schwerpunkt der farbigen Bull-Pixel (bei schräger Kamera liegt
  // der Ellipsenmittelpunkt leicht neben der wirklichen Scheibenmitte)
  function findBull(mask, width, height, e) {
    const span = e.major * .26, expected = Math.PI * (15.9 / 170) ** 2 * e.major * e.minor;
    let cx = e.x, cy = e.y, limit = null;
    for (let round = 0; round < 3; round++) {
      let sx = 0, sy = 0, n = 0;
      for (let y = Math.max(0, Math.floor(e.y - span)); y <= Math.min(height - 1, Math.ceil(e.y + span)); y++) {
        for (let x = Math.max(0, Math.floor(e.x - span)); x <= Math.min(width - 1, Math.ceil(e.x + span)); x++) {
          if (!mask[y * width + x]) continue;
          const px = x + .5, py = y + .5;
          if (limit === null ? e.rho(px, py) < .2 : Math.hypot(px - cx, py - cy) < limit) { sx += px; sy += py; n++ }
        }
      }
      if (n < Math.max(4, expected * .3)) return null;
      cx = sx / n; cy = sy / n; limit = e.major * .13;
    }
    return e.rho(cx, cy) < .16 ? { x: cx, y: cy } : null;
  }

  function lineHits(conic, p, v) {
    const Cp = [conic[0] * p[0] + conic[1] * p[1] + conic[2], conic[3] * p[0] + conic[4] * p[1] + conic[5], conic[6] * p[0] + conic[7] * p[1] + conic[8]];
    const a = v[0] * (conic[0] * v[0] + conic[1] * v[1]) + v[1] * (conic[3] * v[0] + conic[4] * v[1]);
    const b = v[0] * Cp[0] + v[1] * Cp[1], c = p[0] * Cp[0] + p[1] * Cp[1] + Cp[2];
    const disc = b * b - a * c;
    if (!a || disc <= 0) return null;
    const t1 = (-b + Math.sqrt(disc)) / a, t2 = (-b - Math.sqrt(disc)) / a;
    return [Math.max(t1, t2), Math.min(t1, t2)];
  }

  // Vier Kalibrierpunkte: Durchmesser durch die Mitte mit Winkel psi (0 = senkrecht nach oben)
  // und der dazu konjugierte (in der Scheibenebene senkrechte) Durchmesser über die Polare.
  function cardinalPoints(e, center, psi) {
    const p = [(center.x - e.mx) / e.scale, (center.y - e.my) / e.scale];
    const v = [Math.sin(psi), -Math.cos(psi)];
    const t = lineHits(e.conic, p, v); if (!t) return null;
    const ci = inv3(e.conic); if (!ci) return null;
    const l = [-v[1], v[0], p[0] * v[1] - p[1] * v[0]];
    const q = [ci[0] * l[0] + ci[1] * l[1] + ci[2] * l[2], ci[3] * l[0] + ci[4] * l[1] + ci[5] * l[2], ci[6] * l[0] + ci[7] * l[1] + ci[8] * l[2]];
    let w = [q[0] - p[0] * q[2], q[1] - p[1] * q[2]];
    const wn = Math.hypot(w[0], w[1]); if (!wn) return null;
    w = [w[0] / wn, w[1] / wn];
    if (w[0] * Math.cos(psi) + w[1] * Math.sin(psi) < 0) w = [-w[0], -w[1]];
    const s = lineHits(e.conic, p, w); if (!s) return null;
    const out = (d, k) => [(p[0] + d[0] * k) * e.scale + e.mx, (p[1] + d[1] * k) * e.scale + e.my];
    return [out(v, t[0]), out(w, s[0]), out(v, t[1]), out(w, s[1])];
  }

  const BOARD_CAL = [[0, -170], [170, 0], [0, 170], [-170, 0]];
  function solveH(src, dst) {
    const A = [], b = [];
    for (let i = 0; i < 4; i++) {
      const [x, y] = src[i], [u, v] = dst[i];
      A.push([x, y, 1, 0, 0, 0, -u * x, -u * y]); b.push(u);
      A.push([0, 0, 0, x, y, 1, -v * x, -v * y]); b.push(v);
    }
    for (let c = 0; c < 8; c++) {
      let p = c;
      for (let r = c + 1; r < 8; r++) if (Math.abs(A[r][c]) > Math.abs(A[p][c])) p = r;
      [A[c], A[p]] = [A[p], A[c]]; [b[c], b[p]] = [b[p], b[c]];
      if (Math.abs(A[c][c]) < 1e-12) return null;
      for (let r = 0; r < 8; r++) if (r !== c) {
        const f = A[r][c] / A[c][c];
        for (let k = c; k < 8; k++) A[r][k] -= f * A[c][k];
        b[r] -= f * b[c];
      }
    }
    return [...b.map((v, i) => v / A[i][i]), 1];
  }
  const project = (m, x, y) => { const w = m[6] * x + m[7] * y + m[8]; return [(m[0] * x + m[1] * y + m[2]) / w, (m[3] * x + m[4] * y + m[5]) / w] };

  // Segmentmuster: Die 20 ist schwarz, die 1 hell. Gerade Segmente (20, 18, 13 …) dunkel.
  const SEG_OFFSETS = [-7, -5, -3, -1, 1, 3, 5, 7], SEG_RADII = [45, 65, 85, 118, 135, 152];
  function segmentScore(gray, width, height, H) {
    const means = [];
    for (let k = 0; k < 20; k++) {
      let sum = 0, n = 0;
      for (const d of SEG_OFFSETS) {
        const t = (k * 18 + d) * D2R, s = Math.sin(t), c = Math.cos(t);
        for (const r of SEG_RADII) {
          const [x, y] = project(H, r * s, -r * c), xi = Math.round(x), yi = Math.round(y);
          if (xi < 0 || yi < 0 || xi >= width || yi >= height) continue;
          sum += gray[yi * width + xi]; n++;
        }
      }
      means.push(n ? sum / n : NaN);
    }
    let even = 0, odd = 0, ok = 0;
    for (let k = 0; k < 20; k++) {
      if (k % 2) odd += means[k]; else even += means[k];
      if (means[k] < means[(k + 19) % 20] === (k % 2 === 0) && means[k] < means[(k + 1) % 20] === (k % 2 === 0)) ok++;
    }
    const score = (odd - even) / 10;
    return Number.isFinite(score) ? { score, ok } : { score: -Infinity, ok: 0 };
  }

  function ringFraction(mask, width, height, H, radius) {
    let hit = 0;
    for (let k = 0; k < 60; k++) {
      const t = (k * 6 + 3) * D2R, [x, y] = project(H, radius * Math.sin(t), -radius * Math.cos(t));
      const xi = Math.round(x), yi = Math.round(y);
      if (xi >= 0 && yi >= 0 && xi < width && yi < height && mask[yi * width + xi]) hit++;
    }
    return hit / 60;
  }

  function detectBoardColor(rgba, width, height, { gain = 1, loose = false, balance = false } = {}) {
    if (!rgba || !Number.isInteger(width) || !Number.isInteger(height) || width < 40 || height < 40 ||
        rgba.length < width * height * 4) return null;
    if (balance) rgba = whiteBalance(rgba, width * height);
    const n = width * height, mask = colorMask(rgba, n, gain, loose), gray = new Uint8Array(n);
    for (let i = 0, j = 0; i < n; i++, j += 4) gray[i] = (rgba[j] * 77 + rgba[j + 1] * 150 + rgba[j + 2] * 29) >> 8;

    const tried = [];
    let result = null;
    const candidates = ringCandidates(mask, width, height), rough = roughCenter(mask, width, height);
    if (rough) candidates.push(rough);
    for (const c of candidates) {
      if (tried.some(t => Math.hypot(t.x - c.x, t.y - c.y) < c.radius * .1 && Math.abs(t.radius - c.radius) < c.radius * .15)) continue;
      tried.push(c);
      const found = fromCandidate(mask, gray, width, height, c, 15 / gain, loose || balance || gain > 1);
      if (found && (!result || found.confidence > result.confidence)) result = found;
    }
    return result;
  }

  function fromCandidate(mask, gray, width, height, start, minScore, strict) {
    const RAYS = 120;
    let fit = robustEllipse(castRays(mask, width, height, start.x, start.y, start.radius, RAYS));
    if (!fit) return null;
    // zweiter Durchgang vom verbesserten Mittelpunkt aus
    const again = robustEllipse(castRays(mask, width, height, fit.ellipse.x, fit.ellipse.y, fit.ellipse.major, RAYS));
    if (again && again.inliers >= fit.inliers * .9) fit = again;
    const e = fit.ellipse;
    if (fit.inliers < RAYS * .55 || e.minor / e.major < .35 || e.major < Math.min(width, height) * .06) return null;

    const bull = findBull(mask, width, height, e);
    const center = bull || { x: e.x, y: e.y };

    // Grundausrichtung: senkrechte Bildlinie durch die Mitte. Danach wird die Scheibe
    // in ihrer eigenen Ebene gedreht, bis die schwarzen/hellen Segmente passen (20 oben).
    // Mehr als ±17° geht nicht eindeutig, weil sich das Muster alle 36° wiederholt.
    const base = cardinalPoints(e, center, 0); if (!base) return null;
    const H0 = solveH(BOARD_CAL, base); if (!H0) return null;
    let best = null;
    const tryAngle = deg => {
      const c = Math.cos(deg * D2R), s = Math.sin(deg * D2R);
      const H = [H0[0] * c + H0[1] * s, -H0[0] * s + H0[1] * c, H0[2], H0[3] * c + H0[4] * s, -H0[3] * s + H0[4] * c, H0[5], H0[6] * c + H0[7] * s, -H0[6] * s + H0[7] * c, H0[8]];
      const score = segmentScore(gray, width, height, H);
      if (!best || score.score > best.score) best = { deg, H, pts: BOARD_CAL.map(p => project(H, p[0], p[1])), ...score };
    };
    for (let deg = -17; deg <= 17; deg += 1) tryAngle(deg);
    if (!best) return null;
    const coarse = best.deg;
    for (let deg = coarse - 1; deg <= coarse + 1.001; deg += .1) tryAngle(deg);

    const treble = ringFraction(mask, width, height, best.H, 103);
    const double = ringFraction(mask, width, height, best.H, 166);
    const outside = ringFraction(mask, width, height, best.H, 190);
    if (best.score < minScore || best.ok < 14 || treble < .5 || double < .5 || outside > .4) return null;
    // Großzügigere Farben: dafür muss das Scheibenmuster deutlicher stimmen
    if (strict && (best.ok < 16 || treble < .55 || double < .55 || fit.inliers < RAYS * .6)) return null;

    return {
      points: best.pts, center, bull: !!bull,
      ellipse: { x: e.x, y: e.y, major: e.major, minor: e.minor },
      rotation: best.deg, confidence: best.score, segments: best.ok, inliers: fit.inliers / RAYS
    };
  }

  /* ===== Nachführen, wenn sich das Handy bewegt =====
     Beim Kalibrieren wird ein Graustufen-Referenzbild um die Scheibe gespeichert und darin
     markante Stellen gesucht (Drähte, Ringkanten, Zahlen). Später werden diese Stellen im
     aktuellen Bild wiedergefunden: erst grob über das ganze Scheibenbild, dann jede Stelle
     einzeln auf Bruchteile eines Pixels. Aus ihren Verschiebungen ergibt sich eine affine
     Abbildung (Verschieben, Drehen, Kippen), mit der die vier Kalibrierpunkte mitwandern.
     Pfeile, Hände oder Spiegelungen verdecken nur einzelne Stellen und fallen als Ausreißer
     heraus. Gemessen wird immer gegen die ursprüngliche Referenz, so sammeln sich keine
     Fehler an. */

  function boxDown(img, w, h, f) {
    if (f === 1) return { data: img, w, h };
    const W = Math.floor(w / f), Hh = Math.floor(h / f), out = new Float32Array(W * Hh), k = 1 / (f * f);
    for (let y = 0; y < Hh; y++) for (let x = 0; x < W; x++) {
      let s = 0;
      for (let yy = 0; yy < f; yy++) { const o = (y * f + yy) * w + x * f; for (let xx = 0; xx < f; xx++) s += img[o + xx] }
      out[y * W + x] = s * k;
    }
    return { data: out, w: W, h: Hh };
  }

  // Normierte Kreuzkorrelation eines Musters (Versätze offs, Werte tv) an Stelle (x, y) in img
  function nccAt(img, w, offs, tv, tSum, tSq, x, y) {
    const n = offs.length, base = y * w + x;
    let s = 0, ss = 0, st = 0;
    for (let i = 0; i < n; i++) { const v = img[base + offs[i]]; s += v; ss += v * v; st += v * tv[i] }
    const den = (n * ss - s * s) * (n * tSq - tSum * tSum);
    return den > 1e-6 ? (n * st - s * tSum) / Math.sqrt(den) : -1;
  }

  function template(img, w, cx, cy, offsets) {
    const tv = new Float32Array(offsets.length / 2), offs = new Int32Array(offsets.length / 2);
    let tSum = 0, tSq = 0;
    for (let i = 0; i < tv.length; i++) {
      const dx = offsets[i * 2], dy = offsets[i * 2 + 1], v = img[(cy + dy) * w + cx + dx];
      tv[i] = v; tSum += v; tSq += v * v; offs[i] = dy * w + dx;
    }
    return { tv, offs, tSum, tSq };
  }

  const subpixel = (a, b, c) => { const d = a - 2 * b + c; return d < 0 ? Math.max(-.5, Math.min(.5, (a - c) / (2 * d))) : 0 };

  function createTrackRef(gray, width, height, points) {
    if (!gray || gray.length < width * height || !points || points.length !== 4 || width < 40 || height < 40) return null;
    const cx = points.reduce((s, p) => s + p[0], 0) / 4, cy = points.reduce((s, p) => s + p[1], 0) / 4;
    const radius = points.reduce((s, p) => s + Math.hypot(p[0] - cx, p[1] - cy), 0) / 4;
    if (!(radius > 12)) return null;
    const half = Math.max(5, Math.round(radius * .09)), margin = half + 3;
    const gx = new Float32Array(width * height), gy = new Float32Array(width * height);
    for (let y = 1; y < height - 1; y++) for (let x = 1; x < width - 1; x++) {
      const i = y * width + x;
      gx[i] = gray[i + 1] - gray[i - 1]; gy[i] = gray[i + width] - gray[i - width];
    }
    // Shi-Tomasi: nur Stellen mit Struktur in beide Richtungen lassen sich eindeutig wiederfinden
    const cands = [], step = Math.max(2, Math.round(half * .7));
    for (let y = margin; y < height - margin; y += step) for (let x = margin; x < width - margin; x += step) {
      if (Math.hypot(x - cx, y - cy) > radius * 1.3) continue;
      let a = 0, b = 0, c = 0;
      for (let yy = -half; yy <= half; yy += 2) for (let xx = -half; xx <= half; xx += 2) {
        const i = (y + yy) * width + x + xx; a += gx[i] * gx[i]; b += gx[i] * gy[i]; c += gy[i] * gy[i];
      }
      const score = (a + c) / 2 - Math.sqrt(((a - c) / 2) ** 2 + b * b);
      cands.push({ x, y, score });
    }
    cands.sort((p, q) => q.score - p.score);
    if (!cands.length || cands[0].score <= 0) return null;
    const patches = [], minScore = cands[0].score * .06, spacing = half * 1.8;
    for (const c of cands) {
      if (c.score < minScore || patches.length >= 36) break;
      if (patches.some(p => Math.hypot(p[0] - c.x, p[1] - c.y) < spacing)) continue;
      patches.push([c.x, c.y]);
    }
    if (patches.length < 8) return null;
    return { width, height, gray: Uint8Array.from(gray.subarray ? gray.subarray(0, width * height) : gray.slice(0, width * height)), points: points.map(p => [p[0], p[1]]), center: [cx, cy], radius, half, patches };
  }

  function fitAffine(m, use) {
    let n = 0, sx = 0, sy = 0, su = 0, sv = 0;
    for (const k of use) { const q = m[k]; sx += q[0]; sy += q[1]; su += q[2]; sv += q[3]; n++ }
    if (n < 3) return null;
    sx /= n; sy /= n; su /= n; sv /= n;
    let xx = 0, xy = 0, yy = 0, xu = 0, yu = 0, xv = 0, yv = 0;
    for (const k of use) {
      const x = m[k][0] - sx, y = m[k][1] - sy, u = m[k][2] - su, v = m[k][3] - sv;
      xx += x * x; xy += x * y; yy += y * y; xu += x * u; yu += y * u; xv += x * v; yv += y * v;
    }
    const det = xx * yy - xy * xy;
    if (Math.abs(det) < 1e-9) return null;
    const a = (xu * yy - yu * xy) / det, b = (yu * xx - xu * xy) / det, c = (xv * yy - yv * xy) / det, d = (yv * xx - xv * xy) / det;
    return { a, b, c, d, tx: su - a * sx - b * sy, ty: sv - c * sx - d * sy };
  }
  const affine = (A, x, y) => [A.a * x + A.b * y + A.tx, A.c * x + A.d * y + A.ty];

  function trackBoard(ref, gray) {
    if (!ref || !gray || gray.length < ref.width * ref.height) return { ok: false, reason: 'input' };
    const { width: w, height: h, radius, half } = ref;
    // 1. Grobe Verschiebung im verkleinerten Bild (große Bewegungen, schnell)
    const f = Math.max(1, Math.round(radius / 26));
    if (!ref._coarse || ref._coarse.f !== f) {
      const A = boxDown(ref.gray, w, h, f), ccx = Math.round(ref.center[0] / f), ccy = Math.round(ref.center[1] / f), cr = radius / f;
      const offsets = [], lim = Math.ceil(cr * 1.25);
      for (let dy = -lim; dy <= lim; dy += 2) for (let dx = -lim; dx <= lim; dx += 2) {
        const x = ccx + dx, y = ccy + dy;
        if (Math.hypot(dx, dy) <= cr * 1.25 && x >= 0 && y >= 0 && x < A.w && y < A.h) offsets.push(dx, dy);
      }
      ref._coarse = { f, A, ccx, ccy, cr, t: template(A.data, A.w, ccx, ccy, offsets), offsets };
    }
    const co = ref._coarse, B = boxDown(gray, w, h, f);
    let minX = 0, maxX = 0, minY = 0, maxY = 0;
    for (let i = 0; i < co.offsets.length; i += 2) {
      minX = Math.min(minX, co.offsets[i]); maxX = Math.max(maxX, co.offsets[i]);
      minY = Math.min(minY, co.offsets[i + 1]); maxY = Math.max(maxY, co.offsets[i + 1]);
    }
    const S = Math.ceil(co.cr * .9);
    let best = -2, bdx = 0, bdy = 0;
    for (let dy = -S; dy <= S; dy++) {
      const y = co.ccy + dy; if (y + minY < 0 || y + maxY >= B.h) continue;
      for (let dx = -S; dx <= S; dx++) {
        const x = co.ccx + dx; if (x + minX < 0 || x + maxX >= B.w) continue;
        const v = nccAt(B.data, B.w, co.t.offs, co.t.tv, co.t.tSum, co.t.tSq, x, y);
        if (v > best) { best = v; bdx = dx; bdy = dy }
      }
    }
    if (best < .3) return { ok: false, reason: 'lost', coarse: best };
    const gdx = bdx * f, gdy = bdy * f;

    // 2. Jede markante Stelle fein suchen
    if (!ref._patches) {
      const offsets = [];
      for (let dy = -half; dy <= half; dy++) for (let dx = -half; dx <= half; dx++) offsets.push(dx, dy);
      ref._patches = ref.patches.map(p => template(ref.gray, w, p[0], p[1], offsets));
    }
    const s = f + 2, m = [];
    ref.patches.forEach((p, k) => {
      const t = ref._patches[k], ox = p[0] + gdx, oy = p[1] + gdy;
      if (ox - s - half < 1 || oy - s - half < 1 || ox + s + half >= w - 1 || oy + s + half >= h - 1) return;
      let bv = -2, bx = 0, by = 0;
      const grid = new Float32Array((2 * s + 1) ** 2);
      for (let dy = -s; dy <= s; dy++) for (let dx = -s; dx <= s; dx++) {
        const v = nccAt(gray, w, t.offs, t.tv, t.tSum, t.tSq, ox + dx, oy + dy);
        grid[(dy + s) * (2 * s + 1) + dx + s] = v;
        if (v > bv) { bv = v; bx = dx; by = dy }
      }
      if (bv < .7 || Math.abs(bx) === s || Math.abs(by) === s) return;
      const g = (dx, dy) => grid[(dy + s) * (2 * s + 1) + dx + s];
      const fx = subpixel(g(bx - 1, by), bv, g(bx + 1, by)), fy = subpixel(g(bx, by - 1), bv, g(bx, by + 1));
      m.push([p[0], p[1], ox + bx + fx, oy + by + fy, bv]);
    });
    const need = Math.max(6, Math.ceil(ref.patches.length * .3));
    if (m.length < need) return { ok: false, reason: 'lost', coarse: best, matched: m.length };

    // 3. Robuste affine Abbildung (Ausreißer: Pfeile, Hände, Spiegelungen)
    let use = m.map((_, k) => k), A = fitAffine(m, use);
    for (let round = 0; A && round < 5; round++) {
      const res = m.map(q => { const r = affine(A, q[0], q[1]); return Math.hypot(r[0] - q[2], r[1] - q[3]) });
      const sorted = use.map(k => res[k]).sort((a, b) => a - b), med = sorted[sorted.length >> 1];
      const next = m.map((_, k) => k).filter(k => res[k] <= Math.max(.6, med * 3));
      if (next.length === use.length && next.every((k, i) => k === use[i])) break;
      use = next; if (use.length < need) return { ok: false, reason: 'lost', matched: m.length, inliers: use.length };
      A = fitAffine(m, use);
    }
    if (!A || Math.abs(A.a - 1) > .25 || Math.abs(A.d - 1) > .25 || Math.abs(A.b) > .25 || Math.abs(A.c) > .25) return { ok: false, reason: 'lost' };
    const res = use.map(k => { const r = affine(A, m[k][0], m[k][1]); return Math.hypot(r[0] - m[k][2], r[1] - m[k][3]) }).sort((a, b) => a - b);
    // Inlier über die Scheibe verteilt? Sonst ist die Drehung nicht sicher bestimmt.
    const quads = new Set(use.map(k => (m[k][0] > ref.center[0] ? 1 : 0) + (m[k][1] > ref.center[1] ? 2 : 0)));
    if (quads.size < 3) return { ok: false, reason: 'lost', inliers: use.length };
    return {
      ok: true, points: ref.points.map(p => affine(A, p[0], p[1])), affine: A,
      inliers: use.length, matched: m.length, total: ref.patches.length, residual: res[res.length >> 1], coarse: best
    };
  }

  // Referenz für localStorage (Base64) und zurück
  function encodeTrackRef(ref) {
    if (!ref) return null;
    let bin = '';
    for (let i = 0; i < ref.gray.length; i += 8192) bin += String.fromCharCode.apply(null, ref.gray.subarray(i, i + 8192));
    const b64 = typeof btoa === 'function' ? btoa(bin) : Buffer.from(bin, 'binary').toString('base64');
    return { v: 1, width: ref.width, height: ref.height, points: ref.points, gray: b64 };
  }
  function decodeTrackRef(obj) {
    if (!obj || obj.v !== 1 || typeof obj.gray !== 'string') return null;
    try {
      const bin = typeof atob === 'function' ? atob(obj.gray) : Buffer.from(obj.gray, 'base64').toString('binary');
      const gray = new Uint8Array(bin.length);
      for (let i = 0; i < bin.length; i++) gray[i] = bin.charCodeAt(i);
      return createTrackRef(gray, obj.width, obj.height, obj.points);
    } catch (e) { return null }
  }

  root.DartaCameraAlign = { detectBoard, detectBoardColor, createTrackRef, trackBoard, encodeTrackRef, decodeTrackRef };
  if (typeof module !== 'undefined' && module.exports) module.exports = root.DartaCameraAlign;
})(typeof globalThis !== 'undefined' ? globalThis : this);
