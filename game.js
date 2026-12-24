(function (root) {
  'use strict';

  const value = dart => dart.n === 0 ? 0 : dart.m * dart.n;
  const validDart = dart => dart && Number.isInteger(dart.m) && Number.isInteger(dart.n) &&
    dart.n >= 0 && dart.n <= 25 &&
    (dart.n === 0 ? dart.m === 1 : dart.n === 25 ? dart.m === 1 || dart.m === 2 : dart.n <= 20 && dart.m >= 1 && dart.m <= 3);
  // Probabilities of hitting the aimed dart exactly while scoring or following a checkout plan.
  const BOT_SKILLS = Object.freeze([
    Object.freeze({ accuracy: 0.15, checkoutAccuracy: 0.08 }),
    Object.freeze({ accuracy: 0.22, checkoutAccuracy: 0.15 }),
    Object.freeze({ accuracy: 0.29, checkoutAccuracy: 0.22 }),
    Object.freeze({ accuracy: 0.36, checkoutAccuracy: 0.30 }),
    Object.freeze({ accuracy: 0.43, checkoutAccuracy: 0.39 }),
    Object.freeze({ accuracy: 0.50, checkoutAccuracy: 0.49 }),
    Object.freeze({ accuracy: 0.57, checkoutAccuracy: 0.60 }),
    Object.freeze({ accuracy: 0.64, checkoutAccuracy: 0.70 }),
    Object.freeze({ accuracy: 0.71, checkoutAccuracy: 0.78 }),
    Object.freeze({ accuracy: 0.78, checkoutAccuracy: 0.85 })
  ]);
  const SECTORS = [20, 1, 18, 4, 13, 6, 10, 15, 2, 17, 3, 19, 7, 16, 8, 11, 14, 9, 12, 5];

  function botSkill(difficulty) {
    if (!Number.isInteger(difficulty) || difficulty < 1 || difficulty > BOT_SKILLS.length) {
      throw new RangeError('Bot difficulty must be an integer from 1 to 10.');
    }
    return BOT_SKILLS[difficulty - 1];
  }

  function normalizePlayer(input) {
    if (typeof input === 'string') return { name: input, type: 'human', difficulty: null };
    if (!input || typeof input !== 'object' ||
        (input.type !== undefined && input.type !== 'human' && input.type !== 'bot')) {
      throw new TypeError('Players must be names or player configurations.');
    }
    const type = input.type || 'human';
    const player = { name: String(input.name || (type === 'bot' ? 'Bot' : 'Spieler')), type, difficulty: null };
    if (type === 'bot') {
      player.difficulty = input.difficulty === undefined ? 5 : input.difficulty;
      botSkill(player.difficulty);
    }
    return player;
  }

  function createGame(config) {
    const gameType = config && config.gameType || 'x01';
    const validMode = gameType === 'x01' && [0, 170, 301, 501].includes(config && config.mode);
    const validCheckout = gameType === 'checkout' && Number.isInteger(config && config.mode) && config.mode >= 2 && config.mode <= 170;
    if ((!validMode && !validCheckout) || !Array.isArray(config.names) || config.names.length === 0) {
      throw new TypeError('A game needs a supported mode and at least one player.');
    }
    const players = config.names.map(normalizePlayer);
    const bots = players.filter(player => player.type === 'bot');
    if (gameType === 'checkout' && bots.length > 0 &&
          (bots.length !== 1 || players.length !== 2 || players.filter(player => player.type === 'human').length !== 1)) {
      throw new TypeError('Bot players need X01 or one human opponent in the Checkout-Trainer.');
    }
    return {
      gameType,
      mode: config.mode,
      dout: validCheckout || (validMode && config.mode ? Boolean(config.dout) : false),
      cur: 0,
      start: 0,
      turn: [],
      winner: null,
      log: [],
      statisticsRecorded: false,
      players: players.map(player => ({
        ...player,
        score: validMode && !config.mode ? 0 : config.mode,
        turns: [],
        darts: 0
      }))
    };
  }

  function evaluateTurn(game) {
    const player = game.players[game.cur];
    if (!player) throw new TypeError('The current player does not exist.');
    const sum = game.turn.reduce((total, dart) => total + value(dart), 0);
    if (game.gameType === 'x01' && !game.mode) return { sum, rem: player.score + sum, bust: false, win: false };

    const rem = player.score - sum;
    const last = game.turn[game.turn.length - 1];
    const bust = rem < 0 || (game.dout && rem === 1);
    const win = rem === 0 && (!game.dout || Boolean(last && last.m === 2));
    return { sum, rem, bust: bust || (rem === 0 && !win), win };
  }

  function turnDone(game) {
    const result = evaluateTurn(game);
    return game.turn.length >= 3 || result.bust || result.win;
  }

  function addDart(game, dart) {
    if (!validDart(dart)) throw new TypeError('The dart score is invalid.');
    if (game.winner !== null || turnDone(game)) return false;
    game.turn.push(dart);
    const result = evaluateTurn(game);
    const completed = game.turn.length >= 3 || result.bust || result.win;
    if (completed) commitTurn(game);
    return { ...result, completed };
  }

  function commitTurn(game) {
    if (game.winner !== null || game.turn.length === 0) return false;
    const result = evaluateTurn(game);
    const player = game.players[game.cur];
    const before = player.score;
    if (!result.bust) {
      player.score = game.gameType === 'checkout'
        ? (result.win ? 0 : game.mode)
        : game.gameType === 'x01' && !game.mode ? before + result.sum : result.rem;
    }
    player.turns.push(result.bust ? 0 : result.sum);
    player.darts += game.turn.length;
    game.log.push({
      p: game.cur,
      darts: game.turn.slice(),
      before,
      sum: result.sum,
      scored: result.bust ? 0 : result.sum,
      bust: result.bust,
      win: result.win
    });
    game.turn = [];
    if (result.win) game.winner = game.cur;
    else game.cur = (game.cur + 1) % game.players.length;
    return true;
  }

  function undoTurn(game, allowWinner = false) {
    if (game.winner !== null && (!allowWinner || !game.log.length || !game.log[game.log.length - 1].win)) return false;
    if (game.turn.length) {
      game.turn.pop();
      return true;
    }
    if (!game.log.length) return false;
    const entry = game.log.pop();
    const player = game.players[entry.p];
    player.score = entry.before;
    player.turns.pop();
    player.darts -= entry.darts.length;
    game.cur = entry.p;
    game.winner = null;
    game.turn = entry.darts.slice(0, -1);
    return true;
  }

  // Einen Pfeil nachträglich korrigieren: in der laufenden Aufnahme (where = 'current') oder in der
  // gerade abgeschlossenen, solange der nächste Spieler noch nicht geworfen hat (where = 'last').
  // Die Aufnahme wird mit dem korrigierten Pfeil neu gezählt (Überwerfen, Checkout, Abschluss).
  function replaceDart(game, where, index, dart) {
    if (!validDart(dart)) throw new TypeError('The dart score is invalid.');
    const entry = where === 'current' ? null : where === 'last' && !game.turn.length && game.log[game.log.length - 1];
    const darts = where === 'current' ? game.turn.slice() : entry ? entry.darts.slice() : null;
    if (!darts || !darts[index]) return false;
    const { alt, unsure, ...clean } = darts[index];
    darts[index] = { ...clean, ...dart, corrected: true };
    return setTurn(game, where, darts);
  }

  // Alle Pfeile der laufenden oder eben abgeschlossenen Aufnahme ersetzen und neu zählen.
  function setTurn(game, where, darts) {
    if (!darts.every(validDart)) throw new TypeError('The dart score is invalid.');
    if (where === 'last') {
      if (game.turn.length || !game.log.length) return false;
      const entry = game.log.pop();
      const player = game.players[entry.p];
      player.score = entry.before;
      player.turns.pop();
      player.darts -= entry.darts.length;
      game.cur = entry.p;
      game.winner = null;
    } else if (where !== 'current') return false;
    game.turn = [];
    let result = null;
    for (const d of darts) {
      const next = addDart(game, d);
      if (!next) break;
      result = next;
      if (result.completed) break;
    }
    return result || { ...evaluateTurn(game), completed: false };
  }

  const DOUBLES = [20, 16, 8, 10, 12, 18, 4, 6, 14, 2, 19, 17, 15, 13, 11, 9, 7, 5, 3, 1, 25]
    .map(n => ({ m: 2, n }));
  const SETUP = [
    ...[20, 19, 18, 17, 16, 15, 14, 13, 12, 11, 10].map(n => ({ m: 3, n })),
    ...Array.from({ length: 20 }, (_, i) => ({ m: 1, n: 20 - i })),
    { m: 1, n: 25 }, { m: 2, n: 25 },
    ...[9, 8, 7, 6, 5, 4, 3, 2, 1].map(n => ({ m: 3, n }))
  ];

  function checkout(rem, dartsLeft, doubleOut, mode) {
    if (!mode || rem > 170 || rem < 2 || dartsLeft < 1) return null;
    if (!doubleOut) {
      for (const dart of [...SETUP, ...DOUBLES]) if (value(dart) === rem) return [dart];
      return null;
    }
    for (let count = 1; count <= dartsLeft; count++) {
      for (const finish of DOUBLES) {
        const need = rem - value(finish);
        if (need < 0) continue;
        if (count === 1 && need === 0) return [finish];
        if (count === 2) {
          for (const first of SETUP) if (value(first) === need) return [first, finish];
        } else if (count >= 3) {
          for (const first of SETUP) {
            for (const second of SETUP) {
              if (value(first) + value(second) === need) return [first, second, finish];
            }
          }
        }
      }
    }
    return null;
  }

  function botDart(game, random = Math.random) {
    if (!game || !['x01', 'checkout'].includes(game.gameType) || game.winner !== null || turnDone(game)) return null;
    const player = game.players[game.cur];
    if (!player || player.type !== 'bot') return null;
    if (typeof random !== 'function') throw new TypeError('The bot random source must be a function.');

    const skill = botSkill(player.difficulty);
    const result = evaluateTurn(game);
    const plan = game.mode ? checkout(result.rem, 3 - game.turn.length, game.dout, game.mode) : null;
    const target = plan ? plan[0] : { m: 3, n: 20 };
    const probability = plan ? skill.checkoutAccuracy : skill.accuracy;
    const hitRoll = random();
    if (!Number.isFinite(hitRoll) || hitRoll < 0 || hitRoll >= 1) {
      throw new RangeError('The bot random source must return a value from 0 inclusive to 1 exclusive.');
    }
    if (hitRoll < probability) return { ...target };

    const missRoll = random();
    if (!Number.isFinite(missRoll) || missRoll < 0 || missRoll >= 1) {
      throw new RangeError('The bot random source must return a value from 0 inclusive to 1 exclusive.');
    }
    if (target.n === 25) {
      const misses = target.m === 2
        ? [{ m: 1, n: 25 }, { m: 1, n: 20 }, { m: 1, n: 1 }, { m: 1, n: 0 }]
        : [{ m: 1, n: 20 }, { m: 1, n: 1 }, { m: 1, n: 5 }, { m: 1, n: 0 }];
      return { ...misses[Math.floor(missRoll * misses.length)] };
    }
    const index = SECTORS.indexOf(target.n);
    const neighbors = [SECTORS[(index + 1) % SECTORS.length], SECTORS[(index + SECTORS.length - 1) % SECTORS.length]];
    const misses = [
      ...(target.m === 1 ? [] : [{ m: 1, n: target.n }]),
      ...neighbors.map(n => ({ m: 1, n })),
      { m: 1, n: 0 }
    ];
    return { ...misses[Math.floor(missRoll * misses.length)] };
  }

  root.DartaGame = { value, createGame, evaluateTurn, turnDone, addDart, commitTurn, undoTurn, replaceDart, setTurn, checkout, botSkill, botDart };
})(globalThis);
