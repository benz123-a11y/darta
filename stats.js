(function (root) {
  'use strict';

  function count(value) {
    return Number.isFinite(value) && value >= 0 ? value : 0;
  }

  function displayName(value) {
    const name = String(value || 'Spieler').normalize('NFKC').trim().replace(/\s+/g, ' ');
    return name || 'Spieler';
  }

  function playerKey(value) {
    return displayName(value).toLowerCase();
  }

  function historyEntries(value) {
    if (!Array.isArray(value)) return [];
    return value.filter(entry => entry && typeof entry === 'object').map((entry, index) => ({
      game: count(entry.game) || index + 1,
      average: Number.isFinite(entry.average) && entry.average >= 0 ? entry.average : null,
      points: count(entry.points),
      darts: count(entry.darts),
      won: Boolean(entry.won)
    }));
  }

  function emptyRecord(name) {
    return { name, games: 0, wins: 0, points: 0, darts: 0, highestCheckout: 0, history: [] };
  }

  function normalizeRecords(current) {
    const records = Object.create(null);
    const previous = current && current.players || {};
    for (const oldName of Object.keys(previous)) {
      const old = previous[oldName] || {};
      const name = displayName(old.name || oldName);
      const key = playerKey(name);
      if (!Object.prototype.hasOwnProperty.call(records, key)) records[key] = emptyRecord(name);
      const record = records[key];
      record.games += count(old.games);
      record.wins += count(old.wins);
      record.points += count(old.points);
      record.darts += count(old.darts);
      record.highestCheckout = Math.max(record.highestCheckout, count(old.highestCheckout));
      record.history.push(...historyEntries(old.history));
    }
    return records;
  }

  function recordCompletedGame(current, game) {
    if (!game || game.winner === null || game.statisticsRecorded ||
        (game.gameType || 'x01') !== 'x01' || game.mode === 0) {
      return { stats: current || { players: {} }, recorded: false };
    }

    const players = normalizeRecords(current);
    const participants = Object.create(null);
    const lastTurn = game.log[game.log.length - 1];

    game.players.forEach((player, index) => {
      if (player.type === 'bot') return;
      const name = displayName(player.name);
      const key = playerKey(name);
      if (!Object.prototype.hasOwnProperty.call(participants, key)) {
        participants[key] = { name, points: 0, darts: 0, won: false, highestCheckout: 0 };
      }
      const participant = participants[key];
      participant.points += player.turns.reduce((sum, score) => sum + count(score), 0);
      participant.darts += count(player.darts);
      participant.won ||= index === game.winner;
      if (index === game.winner && lastTurn && lastTurn.p === index) {
        participant.highestCheckout = Math.max(participant.highestCheckout, count(lastTurn.before));
      }
    });

    for (const key of Object.keys(participants)) {
      const participant = participants[key];
      if (!Object.prototype.hasOwnProperty.call(players, key)) players[key] = emptyRecord(participant.name);
      const record = players[key];
      const points = participant.points;
      const darts = participant.darts;
      record.games++;
      record.wins += participant.won ? 1 : 0;
      record.points += points;
      record.darts += darts;
      record.highestCheckout = Math.max(record.highestCheckout, participant.highestCheckout);
      record.history.push({
        game: record.games,
        average: darts ? points / darts * 3 : null,
        points,
        darts,
        won: participant.won
      });
    }

    game.statisticsRecorded = true;
    return { stats: { players }, recorded: true };
  }

  function summary(stats) {
    const players = stats && stats.players || {};
    return Object.keys(players).map(key => {
      const record = players[key] || {};
      const games = count(record.games);
      const darts = count(record.darts);
      const trend = historyEntries(record.history);
      return {
        name: displayName(record.name || key),
        games,
        wins: count(record.wins),
        darts,
        threeDartAverage: darts ? (count(record.points) / darts * 3).toFixed(1) : '–',
        highestCheckout: count(record.highestCheckout),
        legacyGames: Math.max(0, games - trend.length),
        trend
      };
    }).sort((a, b) => a.name.localeCompare(b.name));
  }

  root.DartaStats = { recordCompletedGame, summary };
})(globalThis);
