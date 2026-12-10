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

  root.DartaCameraAlign = { detectBoard };
  if (typeof module !== 'undefined' && module.exports) module.exports = root.DartaCameraAlign;
})(typeof globalThis !== 'undefined' ? globalThis : this);
