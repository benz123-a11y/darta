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
  const FILLER = /^(und|dann|die|der|das|ähm|äh|also|komma|punkt|plus|feld|eye|noch|ja|so|ok|okay|ich|habe|hab|hatte|war|waren|jetzt|hier|oh)$/;
  const COMMANDS = [
    ['undo', /^(zurück|rückgängig)$/],
    ['again', /^(nochmal|noch mal|noch einmal|korrektur)$/]
  ];

  // Schlussworte: beenden die Aufnahme, allein oder direkt hinter den Würfen („12, 5, Doppel 18, passt so“).
  // „pass so“, „passat so“ und „past so“ macht die Spracherkennung manchmal aus „passt so“.
  const END = /(?:^| )(?:(?:ja|ok|okay|das|so|alles|jetzt) )*(?:(?:passt|stimmt)(?: (?:so|zu|schon|alles|jetzt|genau))*|(?:pass|passat|past|passte|fast) so|richtig(?: so)?|korrekt|fertig|das war s|das wars|gut so)$/;
  const NEXT = /(?:^| )(?:und )?(?:weiter|nächster|nächste|nächster spieler)$/;
  // Nur wenn die App gerade fragt, ob alles stimmt, reicht auch ein kurzes Ja
  const YES = /^(?:(?:ja|jo|jep|jup|genau|ok|okay|gut|super|perfekt|prima|top|alles klar|passau|basso|so) ?)+$/;
  const NO = /^(?:(?:nein|nee|ne|falsch|das|ist|passt|stimmt|nicht|so) ?)+$/;

  // Klingt ähnlich wie … – nur als Vermutung: zählt ungefragt nur, wenn es zur Kamera passt
  const SOUNDS = { 'für': '4', vir: '4', viel: '4', nein: '9', neu: '9', neuen: '9', sex: '6', nacht: '8', macht: '8', wacht: '8', elfe: '11', helf: '11', hilf: '11',
    frei: '3', treu: '3', dreh: '3', zwar: '2', zweit: '2', eis: '1', heinz: '1', meins: '1', 'zwölfe': '12', 'fünfe': '5', sieb: '7', lieben: '7', schieben: '7', zähne: '10', zehen: '10',
    koppel: 'doppel', toppel: 'doppel', doppler: 'doppel', stoppel: 'doppel', trippeln: 'triple', trip: 'triple', tribal: 'triple', trickle: 'triple', tripper: 'triple',
    bulli: 'bull', wohl: 'bull', buhl: 'bull', bude: 'bull', bohl: 'bull', daheim: 'daneben', dagegen: 'daneben' };

  // Persönliche Wörter: so versteht das Handy die eigene Stimme (gehört → gemeint)
  let aliases = [];
  function setAliases(map) {
    aliases = Object.entries(map || {}).filter(([a, b]) => a && b).sort((a, b) => b[0].length - a[0].length);
  }
  function personal(words) {
    if (!aliases.length) return words;
    const out = [];
    for (let i = 0; i < words.length;) {
      const hit = aliases.map(([a, b]) => [a.split(' '), b]).find(([a]) => a.every((w, k) => words[i + k] === w));
      if (hit) { out.push(...hit[1].split(' ')); i += hit[0].length } else out.push(words[i++]);
    }
    return out;
  }

  const clean = text => String(text || '').toLowerCase().replace(/fuenf/g, 'fünf').replace(/zwoelf/g, 'zwölf')
    .replace(/[.,;:!?/·–'’-]+/g, ' ').replace(/([a-zäöüß])(\d)/g, '$1 $2').replace(/(\d)([a-zäöüß])/g, '$1 $2')
    .replace(/\s+/g, ' ').trim();

  // asking: die App hat die Würfe schon eingetragen und wartet auf „passt so“
  function command(text, asking) {
    const t = personal(clean(text).split(' ')).join(' ');
    if (NO.test(t) && /nicht|falsch|^(nein|nee|ne)$/.test(t)) return asking || !/^(nein|nee|ne)$/.test(t) ? 'again' : null;
    if (asking && YES.test(t)) return 'ok';
    const hit = COMMANDS.find(c => c[1].test(t)), end = ending(t);
    return hit ? hit[0] : end && !end.rest ? end.cmd : null;
  }

  // Schlusswort abtrennen: „12 5 doppel 18 passt so“ → { rest: '12 5 doppel 18', cmd: 'ok' }
  function ending(text) {
    const t = personal(clean(text).split(' ')).join(' ');
    for (const [cmd, rx] of [['ok', END], ['next', NEXT]]) {
      const m = rx.exec(t);
      if (m && !/(^| )(nicht|kein|keine)$/.test(t.slice(0, m.index))) return { rest: t.slice(0, m.index).trim(), cmd };
    }
    return null;
  }
  // „Nein, 12, 5, 18“ → „12 5 18“
  const withoutNo = text => clean(text).replace(/^(?:(?:nein|nee|ne|falsch|moment|stopp|stop|sondern|doch|es|das|sind|waren|war) )+/, '');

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
    let options = [{ darts: [], guess: false }], mult = 0, noisy = false, unknown = false;
    const words = [];
    for (const raw of personal(clean(text).split(' ').filter(Boolean))) {
      const glued = /^(doppel|double|triple|tripel|trippel|dreifach)(.+)$/.exec(raw);
      if (glued && !DOUBLE.test(raw) && !TRIPLE.test(raw)) words.push(glued[1], glued[2]); else words.push(raw);
    }
    const push = variants => {
      const next = [];
      for (const o of options) for (const v of variants) {
        const darts = v.numbers.map((n, i) => field(n, i === 0 ? mult : 0));
        if (darts.every(Boolean) && o.darts.length + darts.length <= 3) next.push({ darts: [...o.darts, ...darts], guess: o.guess || Boolean(v.guess),
          doubt: unknown && !mult && darts[0].n >= 1 && darts[0].n <= 20 ? o.darts.length : o.doubt });
      }
      options = next; mult = 0; unknown = false;
    };
    for (let w of words) {
      if (w in SOUNDS && !DOUBLE.test(w)) { w = SOUNDS[w]; noisy = true }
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
        if (parts.length) push(parts.map(numbers => ({ numbers }))); else noisy = unknown = true;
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
    // Der erste Vorschlag widerspricht der Kamera, ein anderer passt genau: lieber fragen
    const sure = text => { const p = parse(text), o = p.options.filter(x => !x.guess && complete(x.darts)); return !p.noisy && o.length === 1 ? o[0].darts : null };
    if (texts.length > 1 && seen.length === 3) {
      const first = sure(texts[0]), fits = d => d && d.length === 3 && d.every((x, i) => x.n === seen[i].n);
      const other = first && !fits(first) && texts.slice(1).map(sure).find(fits);
      if (other) return { darts: null, choices: [first, other], partial: null };
    }
    const offer = darts => { if (choices.length < 3 && !choices.some(c => key(c) === key(darts))) choices.push(darts) };
    for (const text of texts) {
      const { options, noisy } = parse(text), sure = options.filter(o => !o.guess);
      const ranked = sure.map(o => ({ darts: o.darts, full: complete(o.darts), score: likeness(o.darts, seen), doubt: o.doubt }))
        .sort((a, b) => b.score - a.score || b.full - a.full || a.darts.length - b.darts.length);
      const best = ranked[0];
      const sameNumbers = best && best.full && best.darts.length === seen.length && best.darts.every((d, i) => d.n === seen[i].n);
      if (best && best.full && !choices.length && best.doubt === undefined && (!noisy || sameNumbers) &&
          (ranked.length === 1 || best.score >= 1.5 && best.score > ranked[1].score)) return { darts: best.darts, choices: [], partial: null };
      // Unbekanntes Wort direkt vor einer Zahl: vielleicht „Doppel“ oder „Triple“ – alle drei anbieten
      if (best && best.full && best.doubt !== undefined && !choices.length)
        for (const m of [3, 2, 1]) offer(best.darts.map((d, i) => i === best.doubt ? { m, n: d.n } : d));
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

  // Lernen: gehörten Text mit dem Gemeinten vergleichen. Wo beides links und rechts übereinstimmt,
  // steht das unbekannte Wort dazwischen für das Gemeinte. → { 'tripper': 'triple' }
  const spokenForm = darts => darts.flatMap(d => d.n === 0 ? ['daneben'] : d.n === 25 ? [d.m === 2 ? 'bull' : '25'] : [...(d.m === 3 ? ['triple'] : d.m === 2 ? ['doppel'] : []), String(d.n)]);
  function known(w) {
    if (DOUBLE.test(w)) return 'doppel';
    if (TRIPLE.test(w)) return 'triple';
    if (BULL.test(w) || w === '50' || w === 'fünfzig') return 'bull';
    if (MISS.test(w) || w === '0' || w === 'null') return 'daneben';
    if (w in NUMBERS) return String(NUMBERS[w]);
    if (/^\d+$/.test(w) && (+w <= 20 || +w === 25)) return String(+w);
    return null;
  }
  function learn(text, darts) {
    const want = spokenForm(darts), heard = personal(clean(text).split(' ').filter(Boolean)).filter(w => !FILLER.test(w) && !SINGLE.test(w));
    const canon = heard.map(known), n = heard.length, m = want.length;
    if (!n || n > m + 3) return {};
    // längste gemeinsame Folge als Anker
    const L = Array.from({ length: n + 1 }, () => new Array(m + 1).fill(0));
    for (let i = n - 1; i >= 0; i--) for (let j = m - 1; j >= 0; j--) L[i][j] = canon[i] === want[j] ? L[i + 1][j + 1] + 1 : Math.max(L[i + 1][j], L[i][j + 1]);
    if (L[0][0] < Math.ceil(m / 2)) return {}; // zu wenig verstanden, um sicher zuzuordnen
    const out = {};
    let i = 0, j = 0, a = 0, b = 0;
    const gap = () => {
      const h = heard.slice(a, i), w = want.slice(b, j);
      // nur unbekannte Wörter lernen; eine richtig gehörte andere Zahl nie umdeuten
      if (!h.length || !w.length || h.length > 3 || h.some((x, k) => canon[a + k] !== null)) return;
      if (h.length === w.length) h.forEach((x, k) => { out[x] = w[k] });
      else if (w.length === 1 || h.length === 1) out[h.join(' ')] = w.join(' ');
    };
    while (i < n && j < m) {
      if (canon[i] === want[j]) { gap(); i++; j++; a = i; b = j }
      else if (L[i + 1][j] >= L[i][j + 1]) i++; else j++;
    }
    i = n; j = m; gap();
    return out;
  }

  const api = { ending, withoutNo, learn, setAliases, spokenForm, parse, command, understand, merge, clean };
  root.DartaVoice = api;
  if (typeof module !== 'undefined') module.exports = api;
})(typeof window !== 'undefined' ? window : globalThis);
