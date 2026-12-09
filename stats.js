(function (root) {
  'use strict';

  function count(value) {
    return Number.isFinite(value) && value >= 0 ? value : 0;
  }

  function recordCompletedGame(current, game) {
    if (!game || game.winner === null || game.statisticsRecorded ||
        (game.gameType || 'x01') !== 'x01' || game.mode === 0) {
      return { stats: current || { players: {} }, recorded: false };
    }

    const players = Object.create(null);
    const previous = current && current.players || {};
    for (const name of Object.keys(previous)) {
      const record = previous[name] || {};
      players[name] = {
        games: count(record.games),
        wins: count(record.wins),
        points: count(record.points),
        darts: count(record.darts),
        highestCheckout: count(record.highestCheckout)
      };
    }

    const lastTurn = game.log[game.log.length - 1];
    game.players.forEach((player, index) => {
      if (player.type === 'bot') return;
      const name = String(player.name);
      if (!Object.prototype.hasOwnProperty.call(players, name)) {
        players[name] = { games: 0, wins: 0, points: 0, darts: 0, highestCheckout: 0 };
      }
      const record = players[name];
      record.games++;
      record.wins += index === game.winner ? 1 : 0;
      record.points += player.turns.reduce((sum, score) => sum + count(score), 0);
      record.darts += count(player.darts);
      if (index === game.winner && lastTurn && lastTurn.p === index) {
        record.highestCheckout = Math.max(record.highestCheckout, count(lastTurn.before));
      }
    });

    game.statisticsRecorded = true;
    return { stats: { players }, recorded: true };
  }

  function summary(stats) {
    const players = stats && stats.players || {};
    return Object.keys(players).sort((a, b) => a.localeCompare(b)).map(name => {
      const record = players[name];
      const darts = count(record.darts);
      return {
        name,
        games: count(record.games),
        wins: count(record.wins),
        threeDartAverage: darts ? (count(record.points) / darts * 3).toFixed(1) : '–',
        highestCheckout: count(record.highestCheckout)
      };
    });
  }

  root.DartaStats = { recordCompletedGame, summary };
})(globalThis);
