const game = globalThis.DartaGame;
const stats = globalThis.DartaStats;
let passed = 0;

function assert(condition, message) {
  if (!condition) throw new Error(message);
}

function equal(actual, expected, message) {
  assert(JSON.stringify(actual) === JSON.stringify(expected),
    `${message}: expected ${JSON.stringify(expected)}, got ${JSON.stringify(actual)}`);
}

function test(name, fn) {
  fn();
  passed++;
  console.log(`ok ${passed} - ${name}`);
}

function start(mode = 501, dout = true, names = ['Ada', 'Bert']) {
  return game.createGame({ mode, dout, names });
}

function throwDart(state, n, m = 1) {
  return game.addDart(state, { n, m });
}

test('starts each player at 501 with Double Out enabled', () => {
  const state = start();
  equal(state.players.map(player => player.score), [501, 501], 'starting scores');
  assert(state.dout && state.mode === 501, 'default rules');
});

test('subtracts a three-dart 180 and advances to the next player', () => {
  const state = start();
  throwDart(state, 20, 3);
  throwDart(state, 20, 3);
  const third = throwDart(state, 20, 3);
  assert(third.completed && !third.bust && !third.win, 'third dart finishes the turn');
  assert(state.players[0].score === 321 && state.cur === 1, 'score and turn advance');
  assert(state.turn.length === 0, 'next player starts with an empty visit');
  assert(state.players[0].turns[0] === 180 && state.players[0].darts === 3, 'turn statistics');
});

test('busts on an overshoot and restores the score at turn end', () => {
  const state = start(301, true);
  state.players[0].score = 100;
  throwDart(state, 20, 3);
  const bust = throwDart(state, 20, 3);
  assert(bust.completed && bust.bust, 'overshoot immediately finishes a bust');
  assert(state.players[0].score === 100 && state.players[0].turns[0] === 0, 'bust scores zero');
  assert(state.cur === 1 && state.turn.length === 0, 'next player starts after bust');
});

test('a bust on dart three takes priority over a normal turn advance', () => {
  const state = start(501, true);
  state.players[0].score = 179;
  throwDart(state, 20, 3);
  throwDart(state, 20, 3);
  const bust = throwDart(state, 20, 3);
  assert(bust.completed && bust.bust, 'third-dart overshoot is a bust');
  assert(state.cur === 1 && state.players[0].score === 179, 'bust preserves score and advances');
  assert(state.players[0].turns[0] === 0 && state.players[0].darts === 3, 'bust records all darts but zero points');
});

test('busts when Double Out leaves one point', () => {
  const state = start(501, true);
  state.players[0].score = 21;
  const bust = throwDart(state, 20);
  assert(bust.completed && bust.bust, 'remaining one immediately busts');
  assert(state.players[0].score === 21 && state.cur === 1, 'bust keeps score and advances');
});

test('wins on an exact double finish, including the double bull', () => {
  const state = start(501, true);
  state.players[0].score = 40;
  const finish = throwDart(state, 20, 2);
  assert(finish.completed && finish.win && !finish.bust, 'double 20 finishes immediately');
  assert(state.winner === 0 && state.players[0].score === 0 && state.turn.length === 0, 'winner recorded');

  const bull = start(301, true, ['Ada']);
  bull.players[0].score = 50;
  assert(throwDart(bull, 25, 2).win, 'double bull wins');
});

test('an exact single-out finish wins, but an exact single is a Double Out bust', () => {
  const singleOut = start(301, false, ['Ada']);
  singleOut.players[0].score = 20;
  assert(throwDart(singleOut, 20).win, 'single-out exact finish');

  const doubleOut = start(301, true);
  doubleOut.players[0].score = 20;
  const bust = throwDart(doubleOut, 20);
  assert(bust.bust && bust.completed && doubleOut.cur === 1, 'single-out exact finish busts and advances in Double Out');
});

test('records Daneben as a zero-score dart and counts it among the three throws', () => {
  const state = start();
  throwDart(state, 0);
  throwDart(state, 20);
  const third = throwDart(state, 20);
  assert(third.completed && state.cur === 1, 'third dart advances after a miss');
  assert(state.players[0].score === 461 && state.players[0].turns[0] === 40, 'miss scores zero');
  assert(state.players[0].darts === 3 && state.log[0].darts[0].n === 0, 'miss is stored as a dart');
});

test('completed visits preserve thrown totals, zero-point visits and busts', () => {
  const scored = start();
  throwDart(scored, 20, 3);
  throwDart(scored, 20);
  const last = throwDart(scored, 5);
  assert(last.completed && scored.log[0].sum === 85 && scored.log[0].scored === 85 && !scored.log[0].bust,
    'visit total is separate from the remaining game score');

  const zero = start();
  throwDart(zero, 0);
  throwDart(zero, 0);
  throwDart(zero, 0);
  assert(zero.log[0].sum === 0 && zero.log[0].scored === 0 && !zero.log[0].bust,
    'three misses retain a visible zero total without being a bust');

  const bust = start(301, true);
  bust.players[0].score = 100;
  throwDart(bust, 20, 3);
  const finish = throwDart(bust, 20, 3);
  assert(finish.completed && bust.log[0].sum === 120 && bust.log[0].scored === 0 && bust.log[0].bust,
    'bust shows points thrown separately from the zero points awarded');
  assert(game.undoTurn(bust) && bust.cur === 0 && bust.players[0].score === 100 &&
    bust.turn.length === 1 && bust.log.length === 0, 'undo during a bust transition restores the open visit');
});

test('does not count an empty turn and rejects invalid darts', () => {
  const state = start();
  assert(!game.commitTurn(state) && state.log.length === 0, 'empty turn cannot advance');
  let rejected = false;
  try { throwDart(state, 25, 3); } catch (error) { rejected = error instanceof TypeError; }
  assert(rejected && state.turn.length === 0, 'triple bull rejected without changing state');
});

test('busts on a non-double checkout attempt under Double Out', () => {
  const state = start(501, true);
  state.players[0].score = 40;
  throwDart(state, 20);
  const bust = throwDart(state, 20);
  assert(bust.bust && !bust.win && state.cur === 1, 'single 40 busts and advances under Double Out');
});

test('a checkout on the third dart wins before player advance', () => {
  const state = start(501, true);
  state.players[0].score = 70;
  throwDart(state, 10);
  throwDart(state, 20);
  const finish = throwDart(state, 20, 2);
  assert(finish.completed && finish.win && !finish.bust, 'double checkout takes precedence');
  assert(state.winner === 0 && state.cur === 0 && state.players[0].score === 0, 'winner does not advance to next player');
});

test('checkout can be undone during the result hold', () => {
  const state = start(501, true);
  state.players[0].score = 40;
  assert(throwDart(state, 20, 2).win && state.winner === 0, 'checkout commits the winning visit');
  assert(game.undoTurn(state, true), 'the active result transition permits undo');
  assert(state.winner === null && state.players[0].score === 40 && state.cur === 0 &&
    state.turn.length === 0 && state.log.length === 0, 'undo restores the pre-checkout game state');
  const completed = start(501, true);
  completed.players[0].score = 40;
  throwDart(completed, 20, 2);
  assert(!game.undoTurn(completed), 'undo cannot alter a winner after the transition closes');
});

test('allows the next player to start after dart three and rejects darts after a win', () => {
  const state = start(501, false);
  throwDart(state, 1);
  throwDart(state, 1);
  const third = throwDart(state, 1);
  assert(third.completed && state.cur === 1 && state.turn.length === 0, 'third dart closes visit');
  assert(throwDart(state, 20) && state.cur === 1 && state.turn.length === 1, 'next player can throw immediately');

  const winner = start(501, false, ['Ada']);
  winner.players[0].score = 1;
  throwDart(winner, 1);
  assert(winner.winner === 0 && !throwDart(winner, 1), 'post-win dart rejected');
});

test('undo removes an open dart and reopens the prior turn for correction', () => {
  const state = start();
  throwDart(state, 20, 3);
  assert(game.undoTurn(state) && state.turn.length === 0, 'undo an open dart');
  throwDart(state, 20);
  game.commitTurn(state);
  assert(state.players[0].score === 481 && state.players[0].darts === 1, 'turn committed');
  assert(game.undoTurn(state), 'undo completed turn');
  assert(state.players[0].score === 501 && state.cur === 0 && state.turn.length === 0, 'turn restored for correction');
  assert(state.players[0].darts === 0 && state.players[0].turns.length === 0, 'statistics restored');
});

test('Zurück und undo restore the last dart after automatic player advance', () => {
  const state = start();
  throwDart(state, 20);
  throwDart(state, 20);
  throwDart(state, 20);
  assert(state.cur === 1 && state.players[0].score === 441 && state.log[0].sum === 60, 'visit auto-committed and its total is preserved');
  throwDart(state, 20);
  assert(game.undoTurn(state) && state.log[0].sum === 60 && state.turn.length === 0,
    'undoing the next players open dart leaves the previous total intact');
  assert(game.undoTurn(state), 'undo button remains available after auto-advance');
  assert(state.cur === 0 && state.players[0].score === 501 && state.log.length === 0,
    'undoing the completed visit restores the score and clears its total');
  assert(state.turn.length === 2 && state.players[0].darts === 0, 'last dart removed for correction');
});

test('suggests a 170 checkout and no impossible 169 checkout', () => {
  equal(game.checkout(170, 3, true, 501), [{ m: 3, n: 20 }, { m: 3, n: 20 }, { m: 2, n: 25 }], 'maximum checkout');
  assert(game.checkout(169, 3, true, 501) === null, '169 is not finishable');
});

test('checkout suggestions respect darts left and single-out rules', () => {
  assert(game.checkout(40, 1, true, 501)[0].m === 2, 'one-dart double finish');
  assert(game.checkout(41, 1, true, 501) === null, 'one dart cannot finish 41 with Double Out');
  assert(game.checkout(60, 1, false, 501)[0].m === 3, 'single out can finish with triple 20');
  assert(game.checkout(0, 3, true, 501) === null, 'already-finished score has no checkout');
});

test('Checkout-Trainer uses a randomizable target with Double Out', () => {
  const state = game.createGame({ gameType: 'checkout', mode: 70, names: ['Ada', 'Bert'] });
  assert(state.gameType === 'checkout' && state.dout, 'trainer type and rule');
  assert(state.players.every(player => player.score === 70), 'both players start on the target');
  throwDart(state, 10);
  throwDart(state, 20);
  const finish = throwDart(state, 20, 2);
  assert(finish.win && state.winner === 0, 'players can complete the target checkout');
});

test('Checkout-Trainer keeps the same target and alternates three-dart attempts', () => {
  const state = game.createGame({
    gameType: 'checkout', mode: 40,
    names: ['Ada', { name: 'Bot', type: 'bot', difficulty: 5 }]
  });
  assert(game.addDart(state, { m: 1, n: 0 }).completed === false, 'human can miss the first dart');
  game.addDart(state, { m: 1, n: 0 });
  const humanThird = game.addDart(state, { m: 1, n: 0 });
  assert(humanThird.completed && state.cur === 1, 'human visit ends after three darts');
  assert(state.players[0].score === 40 && state.players[1].score === 40, 'both players retain the target');

  const botFirst = game.addDart(state, game.botDart(state, () => 0.99));
  const botSecond = game.addDart(state, game.botDart(state, () => 0.99));
  const botThird = game.addDart(state, game.botDart(state, () => 0.99));
  assert(!botFirst.completed && !botSecond.completed && botThird.completed, 'bot also gets at most three darts');
  assert(state.cur === 0 && state.turn.length === 0 && state.winner === null, 'turn returns to the human');
  assert(state.players.every(player => player.score === state.mode), 'next visit starts from the same checkout');
});

test('human wins the bot checkout trainer by finishing the shared target', () => {
  const state = game.createGame({
    gameType: 'checkout', mode: 40,
    names: ['Ada', { name: 'Bot', type: 'bot', difficulty: 5 }]
  });
  const finish = game.addDart(state, { m: 2, n: 20 });
  assert(finish.win && state.winner === 0 && state.players[0].score === 0, 'human can check out first');
  assert(state.players[1].score === 40 && state.cur === 0, 'bot keeps the target and does not receive another turn');
});

test('bot wins the same checkout after the human misses', () => {
  const state = game.createGame({
    gameType: 'checkout', mode: 40,
    names: ['Ada', { name: 'Bot', type: 'bot', difficulty: 10 }]
  });
  for (let dart = 0; dart < 3; dart++) game.addDart(state, { m: 1, n: 0 });
  assert(state.cur === 1 && state.players[1].score === 40, 'bot receives the same target');
  const finish = game.addDart(state, game.botDart(state, () => 0));
  assert(finish.win && state.winner === 1 && state.players[1].score === 0, 'bot checks out using its level-scaled aim');
});

test('Checkout-Trainer uses the selected bot checkout accuracy', () => {
  const novice = game.createGame({
    gameType: 'checkout', mode: 40,
    names: ['Ada', { name: 'Bot', type: 'bot', difficulty: 1 }]
  });
  novice.cur = 1;
  const rolls = [0.2, 0.99];
  equal(game.botDart(novice, () => rolls.shift()), { m: 1, n: 0 }, 'level one misses a 20% roll');

  const expert = game.createGame({
    gameType: 'checkout', mode: 40,
    names: ['Ada', { name: 'Bot', type: 'bot', difficulty: 10 }]
  });
  expert.cur = 1;
  equal(game.botDart(expert, () => 0.2), { m: 2, n: 20 }, 'level ten hits a 20% roll');
});

test('X01 supports a 170-point starting game', () => {
  const state = game.createGame({ mode: 170, dout: true, names: ['Ada', 'Bert'] });
  assert(state.gameType === 'x01' && state.mode === 170 && state.dout, '170 is a normal Double Out X01 game');
  assert(state.players.every(player => player.score === 170), 'players start at 170');
  throwDart(state, 20, 3);
  assert(game.evaluateTurn(state).rem === 110 && state.players[0].score === 170,
    '170 game uses standard X01 scoring without committing a partial visit');
});

test('bot skill levels have increasing, valid scoring and checkout accuracy', () => {
  const skills = Array.from({ length: 10 }, (_, index) => game.botSkill(index + 1));
  assert(skills.every(skill => skill.accuracy > 0 && skill.accuracy < 1 &&
    skill.checkoutAccuracy > 0 && skill.checkoutAccuracy < 1), 'all rates are probabilities');
  for (let i = 1; i < skills.length; i++) {
    assert(skills[i].accuracy > skills[i - 1].accuracy, `scoring accuracy increases at level ${i + 1}`);
    assert(skills[i].checkoutAccuracy > skills[i - 1].checkoutAccuracy, `checkout accuracy increases at level ${i + 1}`);
  }
  assert(skills[0].accuracy === 0.15 && skills[9].accuracy === 0.78 &&
    skills[0].checkoutAccuracy === 0.08 && skills[9].checkoutAccuracy === 0.85,
  'level range is explicit and bounded');
});

test('bot accuracy matches the configured rate for all ten levels', () => {
  const samples = 1000;
  for (let level = 1; level <= 10; level++) {
    const skill = game.botSkill(level);
    const scoring = game.createGame({ mode: 501, dout: true, names: ['Ada', { name: 'Bot', type: 'bot', difficulty: level }] });
    scoring.cur = 1;
    let scoringHits = 0;
    let checkoutHits = 0;
    const checkoutState = game.createGame({ mode: 501, dout: true, names: ['Ada', { name: 'Bot', type: 'bot', difficulty: level }] });
    checkoutState.cur = 1;
    checkoutState.players[1].score = 40;
    for (let i = 0; i < samples; i++) {
      let firstRoll = true;
      const scoreDart = game.botDart(scoring, () => {
        if (firstRoll) { firstRoll = false; return (i + 0.5) / samples; }
        return 0.5;
      });
      if (scoreDart.m === 3 && scoreDart.n === 20) scoringHits++;

      firstRoll = true;
      const checkoutDart = game.botDart(checkoutState, () => {
        if (firstRoll) { firstRoll = false; return (i + 0.5) / samples; }
        return 0.5;
      });
      if (checkoutDart.m === 2 && checkoutDart.n === 20) checkoutHits++;
    }
    assert(Math.abs(scoringHits / samples - skill.accuracy) < 0.002, `level ${level} scoring probability`);
    assert(Math.abs(checkoutHits / samples - skill.checkoutAccuracy) < 0.002, `level ${level} checkout probability`);
  }
});

test('bot returns one legal intended dart without changing the game state', () => {
  const state = game.createGame({ mode: 501, dout: true, names: ['Ada', { name: 'Bot', type: 'bot', difficulty: 10 }] });
  state.cur = 1;
  const scoringDart = game.botDart(state, () => 0);
  equal(scoringDart, { m: 3, n: 20 }, 'scoring aim');
  assert(state.turn.length === 0 && state.players[1].score === 501, 'planning a dart does not alter game state');

  state.players[1].score = 40;
  equal(game.botDart(state, () => 0), { m: 2, n: 20 }, 'checkout aim');
  assert(game.botDart(state, () => 0) && !game.botDart({ ...state, cur: 0 }, () => 0), 'human players do not receive bot darts');
});

test('bot misses use normal Double Out bust and turn-advance rules', () => {
  const state = game.createGame({ mode: 501, dout: true, names: ['Ada', { name: 'Bot', type: 'bot', difficulty: 1 }] });
  state.cur = 1;
  state.players[1].score = 2;
  const rolls = [0.99, 0];
  const dart = game.botDart(state, () => rolls.shift());
  equal(dart, { m: 1, n: 1 }, 'near miss is stored as a single one');
  const result = game.addDart(state, dart);
  assert(result.bust && state.players[1].score === 2, 'the bot busts through the normal rules');
  assert(state.cur === 0 && state.log[0].darts.length === 1 && state.log[0].darts[0].m === 1,
    'a bust advances normally and records the actual dart');
});

test('bot turn advances only after its third legal dart and supports undo', () => {
  const state = game.createGame({ mode: 501, dout: true, names: ['Ada', { name: 'Bot', type: 'bot', difficulty: 10 }] });
  state.cur = 1;
  for (let dartNumber = 0; dartNumber < 3; dartNumber++) {
    const result = game.addDart(state, game.botDart(state, () => 0));
    if (dartNumber < 2) {
      assert(!result.completed && state.cur === 1 && state.turn.length === dartNumber + 1,
        `bot has only thrown ${dartNumber + 1} darts`);
    }
  }
  assert(state.cur === 0 && state.players[1].score === 321 && state.log[0].darts.length === 3,
    'three exact triple-20 darts commit the real score');
  assert(state.log[0].sum === 180 && state.log[0].scored === 180, 'completed turn total is preserved for display');
  assert(game.undoTurn(state) && state.cur === 1 && state.players[1].type === 'bot' &&
    state.turn.length === 2 && state.players[1].score === 501 && state.log.length === 0,
    'undo restores the bot visit and clears its completed total');
});

test('X01 bot uses the selected mode and normal scoring rules for 170, 301, and 501', () => {
  for (const mode of [170, 301, 501]) {
    const state = game.createGame({
      mode, dout: true,
      names: ['Ada', { name: 'Bot', type: 'bot', difficulty: 10 }]
    });
    state.cur = 1;
    for (let dart = 0; dart < 3 && state.winner === null; dart++) {
      const result = game.addDart(state, game.botDart(state, () => 0));
      assert(result, `bot can throw in ${mode}`);
    }
    if (mode === 170) {
      assert(state.winner === 1 && state.players[1].score === 0,
        'bot can finish a 170 Double Out using the real checkout plan');
    } else {
      assert(state.winner === null && state.cur === 0 && state.players[1].score === mode - 180,
        `bot follows regular X01 scoring in ${mode}`);
    }
  }
});

test('bots are restricted to X01 or one-human Checkout-Trainer games', () => {
  for (const names of [
    [{ name: 'Bot', type: 'bot', difficulty: 5 }],
    ['Ada', 'Bert', { name: 'Bot', type: 'bot', difficulty: 5 }],
    [{ name: 'Bot 1', type: 'bot', difficulty: 5 }, { name: 'Bot 2', type: 'bot', difficulty: 5 }]
  ]) {
    let rejected = false;
    try { game.createGame({ gameType: 'checkout', mode: 40, names }); }
    catch (error) { rejected = error instanceof TypeError; }
    assert(rejected, 'Checkout-Trainer requires exactly one human and one bot');
  }
  let badLevel = false;
  try { game.createGame({ mode: 501, names: [{ name: 'Bot', type: 'bot', difficulty: 11 }] }); }
  catch (error) { badLevel = error instanceof RangeError; }
  assert(badLevel, 'difficulty above ten is rejected');
});

test('local statistics aggregate completed X01 legs once per named player', () => {
  const state = start();
  state.players[0].turns = [60, 0];
  state.players[0].darts = 4;
  state.players[1].turns = [40];
  state.players[1].darts = 1;
  state.winner = 1;
  state.log = [{ p: 0, before: 501, darts: [] }, { p: 1, before: 40, darts: [] }];

  const result = stats.recordCompletedGame({ players: {} }, state);
  assert(result.recorded, 'completed game is recorded');
  equal(stats.summary(result.stats), [
    { name: 'Ada', games: 1, wins: 0, darts: 4, threeDartAverage: '45.0', highestCheckout: 0, legacyGames: 0,
      trend: [{ game: 1, average: 45, points: 60, darts: 4, won: false }] },
    { name: 'Bert', games: 1, wins: 1, darts: 1, threeDartAverage: '120.0', highestCheckout: 40, legacyGames: 0,
      trend: [{ game: 1, average: 120, points: 40, darts: 1, won: true }] }
  ], 'player statistics');
  assert(!stats.recordCompletedGame(result.stats, state).recorded, 'same game cannot be counted twice');

  const secondGame = start(301);
  secondGame.players[0].turns = [50];
  secondGame.players[0].darts = 3;
  secondGame.winner = 0;
  secondGame.log = [{ p: 0, before: 50, darts: [] }];
  const next = stats.recordCompletedGame(result.stats, secondGame);
  const ada = stats.summary(next.stats)[0];
  assert(ada.games === 2 && ada.wins === 1 && ada.threeDartAverage === '47.1' && ada.highestCheckout === 50,
    'statistics accumulate across completed legs');
  equal(ada.trend.map(entry => entry.average), [45, 50], 'per-leg averages stay in chronological order');
});

test('player statistics normalize names, preserve legacy totals, and persist separate ordered trends', () => {
  const legacy = { players: { '  BEN  ': { games: 2, wins: 1, points: 240, darts: 12, highestCheckout: 32 } } };
  const firstGame = start(501, true, ['Ben', 'Jochen']);
  firstGame.players[0].turns = [60];
  firstGame.players[0].darts = 3;
  firstGame.players[1].turns = [30];
  firstGame.players[1].darts = 2;
  firstGame.winner = 0;
  firstGame.log = [{ p: 0, before: 60, darts: [] }];
  const first = stats.recordCompletedGame(legacy, firstGame);

  const secondGame = start(301, true, [' ben ', 'JOCHEN']);
  secondGame.players[0].turns = [40];
  secondGame.players[0].darts = 2;
  secondGame.players[1].turns = [75];
  secondGame.players[1].darts = 3;
  secondGame.winner = 1;
  secondGame.log = [{ p: 1, before: 75, darts: [] }];
  const second = stats.recordCompletedGame(first.stats, secondGame);
  const rows = stats.summary(second.stats);
  const ben = rows.find(player => player.name.toLowerCase() === 'ben');
  const jochen = rows.find(player => player.name === 'Jochen');

  assert(rows.length === 2, 'case and whitespace variants map to one player profile');
  assert(ben.games === 4 && ben.wins === 2 && ben.darts === 17 && ben.threeDartAverage === '60.0' &&
    ben.highestCheckout === 60 && ben.legacyGames === 2, 'legacy totals survive and continue accumulating');
  equal(ben.trend.map(entry => [entry.game, entry.average]), [[3, 60], [4, 60]],
    'legacy totals are not fabricated as chart points and new games remain ordered');
  assert(jochen.games === 2 && jochen.wins === 1 && jochen.darts === 5 && jochen.trend.length === 2,
    'another named player has an independent profile and history');
});

test('training challenges are excluded from X01 game statistics', () => {
  const state = game.createGame({ gameType: 'checkout', mode: 40, names: ['Ada'] });
  state.winner = 0;
  assert(!stats.recordCompletedGame({ players: {} }, state).recorded, 'checkout practice is not an X01 leg');
});

test('bot games record human results only and never create bot statistics', () => {
  const state = game.createGame({ mode: 501, dout: true, names: ['Ada', { name: 'Bot 1', type: 'bot', difficulty: 10 }] });
  state.players[0].turns = [60];
  state.players[0].darts = 3;
  state.players[1].turns = [180];
  state.players[1].darts = 3;
  state.winner = 1;
  state.log = [{ p: 1, before: 40, darts: [{ m: 2, n: 20 }] }];
  const result = stats.recordCompletedGame({ players: {} }, state);
  equal(stats.summary(result.stats), [
    { name: 'Ada', games: 1, wins: 0, darts: 3, threeDartAverage: '60.0', highestCheckout: 0, legacyGames: 0,
      trend: [{ game: 1, average: 60, points: 60, darts: 3, won: false }] }
  ], 'only human performance appears in local statistics');
});

test('corrects a dart in the running turn', () => {
  const state = start();
  throwDart(state, 20, 1);
  throwDart(state, 5, 1);
  const result = game.replaceDart(state, 'current', 0, { n: 20, m: 2 });
  equal(state.turn.map(d => [d.n, d.m]), [[20, 2], [5, 1]], 'turn after correction');
  equal(result.sum, 45, 'sum after correction');
  equal(state.turn[0].corrected, true, 'marks the corrected dart');
});

test('corrects a dart of the just completed turn and recounts the score', () => {
  const state = start();
  throwDart(state, 20, 1); throwDart(state, 20, 1); throwDart(state, 20, 1);
  equal(state.players[0].score, 441, 'score before correction');
  equal(state.cur, 1, 'next player is up');
  game.replaceDart(state, 'last', 2, { n: 20, m: 3 });
  equal(state.players[0].score, 401, 'score after correction');
  equal(state.players[0].turns, [100], 'turn total after correction');
  equal(state.players[0].darts, 3, 'dart count stays the same');
  equal(state.cur, 1, 'next player is still up');
  equal(state.log.length, 1, 'one completed turn');
});

test('correction can turn a finish into a bust and the other way round', () => {
  const state = start();
  state.players[0].score = 40;
  throwDart(state, 20, 2);
  equal(state.winner, 0, 'double 20 wins');
  game.replaceDart(state, 'last', 0, { n: 20, m: 1 });
  equal(state.winner, null, 'single 20 does not win');
  equal(state.turn.length, 1, 'turn continues after the corrected dart');
  equal(evaluateRest(state), 20, 'rest after single 20');
  game.replaceDart(state, 'current', 0, { n: 20, m: 3 });
  equal(state.players[0].score, 40, 'bust keeps the score');
  equal(state.log[state.log.length - 1].bust, true, 'treble 20 is a bust');
});

test('does not correct an older turn once the next player has thrown', () => {
  const state = start();
  throwDart(state, 20); throwDart(state, 20); throwDart(state, 20);
  throwDart(state, 1);
  equal(game.replaceDart(state, 'last', 0, { n: 20, m: 3 }), false, 'older turn is locked');
});

function evaluateRest(state) { return game.evaluateTurn(state).rem }

console.log(`1..${passed}`);
