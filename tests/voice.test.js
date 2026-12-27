// Sprachansage: Text → Pfeile, Abgleich mit der Kamera
const v = require('../voice.js');
require('../game.js');
const game = globalThis.DartaGame;
let passed = 0;
function test(name, fn) { fn(); passed++; console.log(`ok voice ${passed} - ${name}`) }
const show = l => l ? l.map(d => d.n === 0 ? '-' : (d.m === 3 ? 'T' : d.m === 2 ? 'D' : '') + d.n).join(' ') : null;
const eq = (a, b, m) => { if (a !== b) throw new Error(`${m || ''}: expected ${b}, got ${a}`) };
const d = s => s.split(' ').map(x => x === '-' ? { m: 1, n: 0 } : { m: x[0] === 'T' ? 3 : x[0] === 'D' ? 2 : 1, n: +x.replace(/\D/, '') });
const three = l => l.length === 3;
const hear = (text, seen = '', complete = three) => v.understand([].concat(text), seen ? d(seen) : [], complete);

test('clear announcements', () => {
  for (const [text, want] of [
    ['12 5 Doppel 18', '12 5 D18'], ['zwölf, fünf, Doppel achtzehn', '12 5 D18'], ['12:05 Doppel 18', '12 5 D18'], ['12,5 Doppel 18', '12 5 D18'],
    ['Triple 20 Triple 20 Triple 20', 'T20 T20 T20'], ['T20 D16 1', 'T20 D16 1'], ['Tripel 19, daneben, Bull', 'T19 - D25'],
    ['Doppel-18 25 Bullseye', 'D18 25 D25'], ['doppelachtzehn eins null', 'D18 1 -'], ['Single Bull 20 Einzel 5', '25 20 5'], ['0 0 7', '- - 7'],
    ['20 und 5 und dann die 1', '20 5 1'], ['zwölffünf dreifach 7', '12 5 T7'], ['201 18', '20 1 18'], ['50 25 3', 'D25 25 3']
  ]) eq(show(hear(text).darts || hear(text, '20 1 18').darts), want, text);
});
test('merged numbers use the camera, otherwise ask', () => {
  eq(show(hear('125 Doppel 18', '12 5 18').darts), '12 5 D18');
  const r = hear('125 Doppel 18'); eq(r.darts, null); eq(r.choices.map(show).sort().join('|'), '1 25 D18|12 5 D18');
});
test('incomplete announcements are never padded', () => {
  for (const t of ['18 5', '125', 'Doppel 18', 'zwanzig']) eq(hear(t).darts, null, t);
  eq(show(hear('18 5').partial), '18 5');
});
test('chatter and impossible values are not scored', () => {
  for (const t of ['schönes Wetter heute', '60 60 60', 'Triple 25 5 5', '1 2 3 4', '3 x 20 5', 'komm schon 5 20 1', 'Doppel', '']) eq(hear(t).darts, null, t);
  eq(show(hear('ja 5 20 1').darts), '5 20 1');
  eq(show(hear('5 20 1 super', '5 20 1').darts), '5 20 1', 'noise is fine when it matches the camera');
});
test('an unknown word before a number may be a double or treble', () => {
  const r = hear('Krümel 20 5 1', '20 5 1'); eq(r.darts, null); eq(r.choices.map(show).join('|'), 'T20 5 1|D20 5 1|20 5 1');
});
test('second suggestion helps when the first is unusable', () => eq(show(hear(['12 5 Doppler Achse', '12 5 Doppel 8']).darts), '12 5 D8'));
test('similar sounding words count only when the camera agrees', () => {
  eq(hear('koppel 18 5 nein').darts, null); eq(show(hear('koppel 18 5 nein').choices[0]), 'D18 5 9');
  eq(show(hear('koppel 18 5 nein', '18 5 9').darts), 'D18 5 9');
});
test('asks when another suggestion fits the camera exactly', () => {
  const r = hear(['2 5 18', '12 5 18'], '12 5 18'); eq(r.darts, null); eq(r.choices.map(show).join('|'), '2 5 18|12 5 18');
  eq(show(hear(['2 5 18', '12 5 18'], '7 5 18').darts), '2 5 18');
});
test('learns personal words from the context', () => {
  const l = (t, w) => JSON.stringify(v.learn(t, d(w)));
  eq(l('4 Grippe 13 6', '4 T13 6'), '{"grippe":"triple"}'); eq(l('Moppel 20 1 80', 'D20 1 18'), '{"80":"18","moppel":"doppel"}');
  eq(l('12 5 blau weiß', '12 5 D25'), '{"blau weiß":"bull"}');
  eq(l('12 6 18', '12 5 18'), '{}', 'a clearly heard other number is never redefined');
  eq(l('schönes Wetter heute', '12 5 18'), '{}'); eq(l('12 5 18', '12 5 18'), '{}');
  v.setAliases({ grippe: 'triple', 'blau weiß': 'bull', 80: '18' });
  eq(show(hear('Grippe 20 80 blau weiß').darts), 'T20 18 D25'); v.setAliases({});
});
test('commands', () => { eq(v.command('Weiter.'), 'next'); eq(v.command('Passt so'), 'ok');
  for (const t of ['passt', 'Das passt so', 'ja passt', 'passt schon', 'So passt’s'.replace('’s', ''), 'stimmt so', 'alles richtig', 'fertig', 'Das war\'s', 'pass so']) eq(v.command(t), 'ok', t);
  for (const t of ['okay', 'ja', 'genau', 'alles klar']) { eq(v.command(t), null, t); eq(v.command(t, true), 'ok', t) }
  for (const t of ['passt nicht', 'das stimmt nicht', 'falsch', 'nicht richtig']) eq(v.command(t) === 'ok' || v.command(t) === 'next', false, t);
  eq(v.command('nein', true), 'again'); eq(v.command('nein'), null); eq(v.command('das passt nicht', true), 'again');
  eq(v.command('12 5 18 passt so'), null); eq(JSON.stringify(v.ending('12, 5, Doppel 18, passt so')), '{"rest":"12 5 doppel 18","cmd":"ok"}');
  eq(v.ending('12 5 Doppel 18'), null); eq(v.withoutNo('Nein, 12, 5, 18'), '12 5 18');
  eq(v.command('zurück'), 'undo'); eq(v.command('12 weiter'), null) });
test('merge keeps sample and throw order, adds missed darts', () => {
  const seen = [{ m: 1, n: 12, sid: 'a', cam: true }, { m: 1, n: 5, sid: 'b', unsure: true, alt: [{ m: 1, n: 12 }] }, { m: 1, n: 18, sid: 'c' }];
  let r = v.merge(d('12 5 D18'), seen); eq(show(r), '12 5 D18'); eq(r[2].sid, 'c'); eq(r[1].unsure, undefined);
  r = v.merge(d('D18 12 5'), seen); eq(show(r), '12 5 D18', 'announced in another order');
  r = v.merge(d('12 1 18'), [seen[0], seen[2]]); eq(show(r), '12 1 18'); eq(r[2].sid, 'c'); eq(r[1].sid, undefined);
});
test('setTurn recounts bust, checkout and player change', () => {
  const g = game.createGame({ gameType: 'x01', mode: 170, dout: true, names: ['A', 'B'] });
  d('T20 T20 25').forEach(x => game.addDart(g, x)); eq(g.players[0].score, 25);
  game.setTurn(g, 'last', d('T20 T20 D25')); eq(g.winner, 0); eq(g.players[0].darts, 3);
  game.setTurn(g, 'last', d('20 1 5')); eq(g.winner, null); eq(g.players[0].score, 144); eq(g.cur, 1); eq(g.log.length, 1); eq(g.players[0].turns.length, 1);
  game.setTurn(g, 'current', d('5 5')); eq(g.turn.length, 2); eq(g.cur, 1);
});
console.log(`1..${passed} voice tests`);
