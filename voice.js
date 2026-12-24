// Darta Sprachansage: macht aus gesprochenem Text („12, 5, Doppel 18“) Dartfelder.
// Reine Logik ohne Mikrofon, damit sie sich automatisch testen lässt.
(function (root) {
  'use strict';

  const NUMBERS = { null: 0, ein: 1, eins: 1, eine: 1, einer: 1, zwei: 2, zwo: 2, drei: 3, vier: 4, 'fünf': 5, sechs: 6, sieben: 7, acht: 8, neun: 9,
    zehn: 10, elf: 11, 'zwölf': 12, dreizehn: 13, vierzehn: 14, 'fünfzehn': 15, sechzehn: 16, siebzehn: 17, achtzehn: 18,
    neunzehn: 19, zwanzig: 20, 'fünfundzwanzig': 25, 'fünfzig': 50 };
  const DOUBLE = /^(doppel|doppelt|doppelte|doppelter|doppeln|double|dabbel|dabbl|d)$/;
  const TRIPLE = /^(triple|tripel|trippel|tripple|trippl|tribbel|treble|dreifach|dreifache|t)$/;
  const SINGLE = /^(single|singel|einfach|einfache|einzel)$/;
  const OUTER = /^(halbes|halbe|kleines|äußeres)$/;
  const BULL = /^(bull|bulls|bulle|bullseye|bullsei|bullauge)$/;
  const MISS = /^(daneben|vorbei|nichts|nix|fehlwurf|verfehlt)$/;
  const FILLER = /^(und|dann|die|der|das|ähm|äh|also|komma|punkt|plus|feld|eye|noch)$/;
  const COMMANDS = [
    ['next', /^(weiter|nächster|nächste|nächster spieler)$/],
    ['ok', /^(passt|passt so|stimmt|stimmt so|richtig|korrekt|alles richtig)$/],
    ['undo', /^(zurück|rückgängig)$/],
    ['again', /^(nochmal|noch mal|noch einmal|korrektur)$/]
  ];

  const clean = text => String(text || '').toLowerCase().replace(/fuenf/g, 'fünf').replace(/zwoelf/g, 'zwölf')
    .replace(/[.,;:!?/·–-]+/g, ' ').replace(/([a-zäöüß])(\d)/g, '$1 $2').replace(/(\d)([a-zäöüß])/g, '$1 $2')
    .replace(/\s+/g, ' ').trim();

  function command(text) {
    const t = clean(text), hit = COMMANDS.find(c => c[1].test(t));
    return hit ? hit[0] : null;
  }

  const field = (n, m) => {
    if (n === 0) return m > 1 ? null : { m: 1, n: 0 };
    if (n === 50) return m === 1 || m === 3 ? null : { m: 2, n: 25 };
    if (n === 25) return m === 3 ? null : { m: m || 1, n: 25 };
    return n >= 1 && n <= 20 ? { m: m || 1, n } : null;
  };

  // Alle Zerlegungen einer Ziffernfolge: „125“ → 12·5, 1·25, 1·2·5
  function splitDigits(s) {
    const out = [];
    (function walk(i, list) {
      if (list.length > 3) return;
      if (i === s.length) { out.push(list); return }
      for (const len of [2, 1]) {
        const part = s.slice(i, i + len);
        if (part.length !== len || part[0] === '0') continue;
        const n = +part;
        if (n <= 20 || n === 25 || n === 50) walk(i + len, [...list, n]);
      }
    })(0, []);
    return out;
  }

  // Zusammengeschriebene Zahlwörter: „zwölffünf“
  function splitWord(w) {
    const out = [];
    (function walk(i, list) {
      if (list.length > 3) return;
      if (i === w.length) { out.push(list); return }
      for (const name of Object.keys(NUMBERS)) if (w.startsWith(name, i)) walk(i + name.length, [...list, NUMBERS[name]]);
    })(0, []);
    return out.sort((a, b) => a.length - b.length).slice(0, 1);
  }

  // Ergebnis: { options: [{darts, guess}], noisy }. guess = eine gültige Zahl wurde zusätzlich zerlegt
  // („18“ als 1·8) – so etwas wird nie ungefragt übernommen. noisy = unbekannte Wörter dabei.
  function parse(text) {
    let options = [{ darts: [], guess: false }], mult = 0, noisy = false;
    const words = [];
    for (const raw of clean(text).split(' ').filter(Boolean)) {
      const glued = /^(doppel|double|triple|tripel|trippel|dreifach)(.+)$/.exec(raw);
      if (glued && !DOUBLE.test(raw) && !TRIPLE.test(raw)) words.push(glued[1], glued[2]); else words.push(raw);
    }
    const push = variants => {
      const next = [];
      for (const o of options) for (const v of variants) {
        const darts = v.numbers.map((n, i) => field(n, i === 0 ? mult : 0));
        if (darts.every(Boolean) && o.darts.length + darts.length <= 3) next.push({ darts: [...o.darts, ...darts], guess: o.guess || Boolean(v.guess) });
      }
      options = next; mult = 0;
    };
    for (const w of words) {
      if (DOUBLE.test(w)) mult = 2;
      else if (TRIPLE.test(w)) mult = 3;
      else if (SINGLE.test(w)) mult = 1;
      else if (OUTER.test(w)) mult = 1;
      else if (BULL.test(w)) push([{ numbers: [mult === 1 ? 25 : 50] }]);
      else if (MISS.test(w)) push([{ numbers: [0] }]);
      else if (/^\d+$/.test(w)) {
        const digits = w.length === 2 && w[0] === '0' ? w[1] : w;
        if (digits === '0') { push([{ numbers: [0] }]); continue }
        const n = +digits, whole = digits.length <= 2 && (n <= 20 || n === 25 || n === 50);
        push(splitDigits(digits).map(numbers => ({ numbers, guess: whole && numbers.length > 1 })));
      } else if (w in NUMBERS) push([{ numbers: [NUMBERS[w]] }]);
      else if (FILLER.test(w)) continue;
      else {
        const parts = splitWord(w);
        if (parts.length) push(parts.map(numbers => ({ numbers }))); else noisy = true;
      }
    }
    if (mult) noisy = true; // „Doppel“ ohne Zahl dahinter
    return { options: options.filter(o => o.darts.length), noisy };
  }

  const same = (a, b) => a.m === b.m && a.n === b.n;
  const key = darts => darts.map(d => d.m + 'x' + d.n).join(' ');
  // Wie gut passt die Ansage zu dem, was die Kamera gesehen hat?
  const likeness = (darts, seen) => darts.reduce((s, d, i) => s + (!seen[i] ? 0 : same(d, seen[i]) ? 1 : d.n === seen[i].n ? 0.5 : 0), 0);

  // texts: Vorschläge der Spracherkennung, bester zuerst. seen: Pfeile laut Kamera.
  // complete(darts): ist die Aufnahme damit fertig (drei Pfeile, Checkout oder überworfen)?
  // → { darts } sicher verstanden · { choices } bitte auswählen · { partial } noch nicht alles gehört
  function understand(texts, seen, complete) {
    const choices = [];
    let partial = null;
    const offer = darts => { if (choices.length < 3 && !choices.some(c => key(c) === key(darts))) choices.push(darts) };
    for (const text of texts) {
      const { options, noisy } = parse(text), sure = options.filter(o => !o.guess);
      const ranked = sure.map(o => ({ darts: o.darts, full: complete(o.darts), score: likeness(o.darts, seen) }))
        .sort((a, b) => b.score - a.score || b.full - a.full || a.darts.length - b.darts.length);
      const best = ranked[0];
      const sameNumbers = best && best.full && best.darts.length === seen.length && best.darts.every((d, i) => d.n === seen[i].n);
      if (best && best.full && !choices.length && (!noisy || sameNumbers) &&
          (ranked.length === 1 || best.score >= 1.5 && best.score > ranked[1].score)) return { darts: best.darts, choices: [], partial: null };
      ranked.filter(r => r.full).forEach(r => offer(r.darts));
      if (!partial && best && !best.full && !noisy) partial = best.darts;
    }
    return { darts: null, choices, partial };
  }

  const ORDER = [20, 1, 18, 4, 13, 6, 10, 15, 2, 17, 3, 19, 7, 16, 8, 11, 14, 9, 12, 5];
  function distance(a, b) {
    if (same(a, b)) return 0;
    if (a.n === b.n) return 1;
    if ((b.alt || []).some(h => same(h, a))) return 1;
    const i = ORDER.indexOf(a.n), j = ORDER.indexOf(b.n);
    if (i >= 0 && j >= 0) { const d = Math.abs(i - j); if (Math.min(d, 20 - d) === 1) return a.m === b.m ? 2 : 2.5 }
    return 4;
  }

  // Ordnet die angesagten Pfeile den erkannten zu (auch wenn in anderer Reihenfolge angesagt),
  // damit Bild und Position beim richtigen Pfeil bleiben. Nicht erkannte Pfeile kommen neu dazu.
  function merge(spoken, seen) {
    let best = null;
    (function walk(i, used, cost) {
      if (i === spoken.length) { if (!best || cost < best.cost - 1e-9) best = { cost, used }; return }
      for (let j = 0; j < seen.length; j++) if (!used.includes(j)) walk(i + 1, [...used, j], cost + distance(spoken[i], seen[j]) + Math.abs(i - j) * 0.3);
      if (spoken.length - i > seen.length - used.filter(u => u >= 0).length) walk(i + 1, [...used, -1], cost);
    })(0, [], 0);
    const out = spoken.map((d, i) => {
      const old = seen[best.used[i]];
      if (!old) return { m: d.m, n: d.n };
      const { alt, unsure, ...rest } = old;
      return same(d, old) ? rest : { ...rest, m: d.m, n: d.n, corrected: true };
    });
    // Alle Pfeile waren erkannt: die Kamera kennt die echte Wurfreihenfolge
    if (spoken.length === seen.length) return out.map((d, i) => [best.used[i], d]).sort((a, b) => a[0] - b[0]).map(p => p[1]);
    return out;
  }

  const api = { parse, command, understand, merge, clean };
  root.DartaVoice = api;
  if (typeof module !== 'undefined') module.exports = api;
})(typeof window !== 'undefined' ? window : globalThis);
