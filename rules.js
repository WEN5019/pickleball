/** Pure pickleball match and four-team round-robin rules. */
export const ActionType = Object.freeze({
  MATCH_START: 'match-start',
  RALLY_WON: 'rally-won',
});

export const action = Object.freeze({
  start: (servingSide = 0) => ({ type: ActionType.MATCH_START, servingSide }),
  rallyWon: (side) => ({ type: ActionType.RALLY_WON, side }),
});

export const WINNING_SCORE = 11;
export const WIN_BY = 2;
export const GAMES_TO_WIN = 2;

const validSide = (side) => side === 0 || side === 1;

function freshState(firstServer = 0) {
  return {
    score: [0, 0],
    servingSide: firstServer,
    gameOpeningServer: firstServer,
    games: [],
    currentGame: 1,
    ended: false,
    winner: null,
    winMethod: null,
    actionsApplied: 0,
    rejections: [],
  };
}

/** Return whether an action is legal now. */
export function canApply(state, actionToCheck) {
  if (!state || typeof state !== 'object') return { ok: false, reason: '缺少有效的比賽狀態。' };
  if (state.ended) return { ok: false, reason: '比賽已結束，不能再記錄動作。' };
  if (!actionToCheck || typeof actionToCheck !== 'object') return { ok: false, reason: '動作必須是物件。' };

  if (actionToCheck.type === ActionType.MATCH_START) {
    if (state.actionsApplied !== 0) return { ok: false, reason: '開賽設定只能是第一筆動作。' };
    if (!validSide(actionToCheck.servingSide)) return { ok: false, reason: '發球方必須是 0 或 1。' };
    return { ok: true, reason: null };
  }
  if (actionToCheck.type === ActionType.RALLY_WON) {
    if (!validSide(actionToCheck.side)) return { ok: false, reason: '這一球的勝方必須是 0 或 1。' };
    return { ok: true, reason: null };
  }
  return { ok: false, reason: `不支援的計分動作：${String(actionToCheck.type)}。` };
}

function applyRally(state, side) {
  if (side === state.servingSide) {
    state.score[side] += 1;
  } else {
    // Receiver won the rally: service changes, score stays the same.
    state.servingSide = side;
  }

  const [a, b] = state.score;
  if (Math.max(a, b) >= WINNING_SCORE && Math.abs(a - b) >= WIN_BY) {
    const gameWinner = a > b ? 0 : 1;
    state.games.push({ number: state.currentGame, score: [a, b], winner: gameWinner });
    if (state.games.filter((game) => game.winner === gameWinner).length >= GAMES_TO_WIN) {
      state.ended = true;
      state.winner = gameWinner;
      state.winMethod = 'two-games-to-one';
    } else {
      // Assumption: the opening server alternates sides from one game to the next.
      state.currentGame += 1;
      state.score = [0, 0];
      state.gameOpeningServer = 1 - state.gameOpeningServer;
      state.servingSide = state.gameOpeningServer;
    }
  }
}

/** Replay an event log. Invalid actions are ignored and reported in rejections. */
export function replay(events = [], options = {}) {
  const initialServer = options.firstServer ?? 0;
  const state = freshState(validSide(initialServer) ? initialServer : 0);
  if (!Array.isArray(events)) {
    state.rejections.push({ index: null, action: events, reason: '動作紀錄必須是陣列。' });
    return state;
  }

  events.forEach((entry, index) => {
    const verdict = canApply(state, entry);
    if (!verdict.ok) {
      state.rejections.push({ index, action: entry, reason: verdict.reason });
      return;
    }
    if (entry.type === ActionType.MATCH_START) {
      state.servingSide = entry.servingSide;
      state.gameOpeningServer = entry.servingSide;
    }
    else applyRally(state, entry.side);
    state.actionsApplied += 1;
  });
  return state;
}

/** Spectator-facing labels and text, including the serving team. */
export function describe(state, teamNames = ['左側', '右側']) {
  const names = [0, 1].map((side) => String(teamNames[side] ?? `第 ${side + 1} 隊`));
  const scoreText = `${state.score[0]}–${state.score[1]}`;
  const gameText = state.games.map((game) => `${game.score[0]}–${game.score[1]}`).join('、') || '尚未結束';
  return {
    scoreText,
    gameScoresText: gameText,
    servingSide: state.servingSide,
    servingText: `現在由 ${names[state.servingSide]} 發球`,
    statusText: state.ended ? `比賽結束，${names[state.winner]} 獲勝` : `第 ${state.currentGame} 局`,
    winnerText: state.ended ? names[state.winner] : null,
  };
}

const teamId = (team) => String(typeof team === 'object' && team !== null ? (team.id ?? team.name) : team);

/** Generate the six pairings in a 3-round single round robin. */
export function roundRobin(teams) {
  if (!Array.isArray(teams) || teams.length !== 4) throw new TypeError('單循環賽必須剛好有 4 隊。');
  const ids = teams.map(teamId);
  if (new Set(ids).size !== 4 || ids.some((id) => id === 'undefined')) throw new TypeError('4 隊必須各有唯一的名稱或 id。');
  const pairings = [
    [[0, 3], [1, 2]],
    [[0, 2], [3, 1]],
    [[0, 1], [2, 3]],
  ];
  return pairings.flatMap((round, roundIndex) => round.map(([a, b], matchIndex) => ({
    matchNumber: roundIndex * 2 + matchIndex + 1,
    round: roundIndex + 1,
    teams: [ids[a], ids[b]],
  })));
}

function matchStats(match, team) {
  const ids = match.teams.map(String);
  const side = ids.indexOf(team);
  if (side < 0) return null;
  const state = match.state ?? replay(match.events ?? [], { firstServer: match.firstServer ?? 0 });
  if (!state.ended) return null;
  const scored = state.games.reduce((sum, game) => sum + game.score[side], 0);
  const conceded = state.games.reduce((sum, game) => sum + game.score[1 - side], 0);
  return { won: state.winner === side, scored, conceded, state, side };
}

/** Rank teams using completed matches only. Tie-break order is wins, mini-table wins, point difference, points scored, input order. */
export function standings(teams, matches) {
  if (!Array.isArray(teams) || !Array.isArray(matches)) throw new TypeError('teams 和 matches 都必須是陣列。');
  const ids = teams.map(teamId);
  const rows = ids.map((id, inputOrder) => {
    let played = 0, wins = 0, losses = 0, pointsFor = 0, pointsAgainst = 0;
    for (const match of matches) {
      const stat = matchStats(match, id);
      if (!stat) continue;
      played++;
      if (stat.won) wins++; else losses++;
      pointsFor += stat.scored;
      pointsAgainst += stat.conceded;
    }
    return { team: id, played, wins, losses, pointsFor, pointsAgainst,
      pointDifference: pointsFor - pointsAgainst, headToHeadWins: 0, inputOrder };
  });

  // Mini-table: among teams tied on overall wins, count only completed matches within that tie group.
  for (const row of rows) {
    row.headToHeadWins = matches.reduce((count, match) => {
      const idsInMatch = match.teams.map(String);
      if (!idsInMatch.includes(row.team)) return count;
      const opponents = idsInMatch.filter((id) => id !== row.team);
      if (!opponents.some((opponent) => rows.find((r) => r.team === opponent)?.wins === row.wins)) return count;
      const stat = matchStats(match, row.team);
      return count + (stat?.won ? 1 : 0);
    }, 0);
  }
  rows.sort((a, b) => b.wins - a.wins || b.headToHeadWins - a.headToHeadWins ||
    b.pointDifference - a.pointDifference || b.pointsFor - a.pointsFor || a.inputOrder - b.inputOrder);
  return rows.map(({ inputOrder, ...row }, index) => ({ rank: index + 1, ...row }));
}

