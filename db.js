import { initializeApp, getApps } from 'https://www.gstatic.com/firebasejs/13.4.0/firebase-app.js';
import { getAuth, onAuthStateChanged, signInWithEmailAndPassword, signOut } from 'https://www.gstatic.com/firebasejs/13.4.0/firebase-auth.js';
import { getDatabase, ref, onValue, update, runTransaction } from 'https://www.gstatic.com/firebasejs/13.4.0/firebase-database.js';
import { ActionType, action, canApply, replay, roundRobin, standings } from './rules.js';

let app, auth, database;
const ROOT = '/';

export function initializeFirebase(config) {
  const required = ['apiKey', 'authDomain', 'databaseURL', 'projectId', 'appId'];
  const missing = required.filter((key) => !String(config?.[key] ?? '').trim());
  if (missing.length) throw new Error(`請先在 config.js 填入 Firebase 設定：${missing.join('、')}`);
  app = getApps().find((item) => item.name === 'pickleball-live') ?? initializeApp(config, 'pickleball-live');
  auth = getAuth(app);
  database = getDatabase(app, config.databaseURL);
  return { auth };
}

function requireDatabase() {
  if (!database || !auth) throw new Error('Firebase 尚未初始化，請確認 config.js。');
  return database;
}

export function watchAuth(callback) {
  requireDatabase();
  return onAuthStateChanged(auth, callback);
}

export function signIn(email, password) {
  requireDatabase();
  return signInWithEmailAndPassword(auth, email, password);
}

export function signOutUser() {
  requireDatabase();
  return signOut(auth);
}

export function listenBoard(callback, onError = () => {}) {
  return onValue(ref(requireDatabase(), ROOT), (snapshot) => callback(snapshot.val() ?? {}), onError);
}

export function listenConnection(callback) {
  return onValue(ref(requireDatabase(), '.info/connected'), (snapshot) => callback(snapshot.val() === true));
}

const emptySummary = (firstServer = 0) => replay([], { firstServer });
const pathKey = (id) => String(id).replace(/[.#$\[\]/]/g, '_');
function eventRows(root, matchId) {
  return Object.entries(root?.events?.[matchId] ?? {})
    .map(([id, row]) => ({ id, ...row }))
    .sort((a, b) => Number(a.seq ?? 0) - Number(b.seq ?? 0));
}
function replayMatch(root, match) {
  return replay(eventRows(root, match.id).map((row) => row.action), { firstServer: match.firstServer ?? 0 });
}
function makeSummary(state) {
  return {
    score: state.score,
    games: state.games,
    currentGame: state.currentGame,
    servingSide: state.servingSide,
    ended: state.ended,
    winner: state.winner,
    winMethod: state.winMethod,
  };
}
function matchSeed(id, fixture, teams) {
  const firstServer = 0;
  return {
    id,
    phase: fixture.phase ?? 'roundRobin',
    round: fixture.round ?? null,
    matchNumber: fixture.matchNumber,
    teamAId: fixture.teams[0],
    teamBId: fixture.teams[1],
    teamAName: teams[fixture.teams[0]].name,
    teamBName: teams[fixture.teams[1]].name,
    courtId: null,
    status: '未開始',
    firstServer,
    summary: makeSummary(emptySummary(firstServer)),
    winnerTeamId: null,
    createdAt: Date.now(),
  };
}

export async function resetDemoData() {
  const db = requireDatabase();
  const ids = ['team-1', 'team-2', 'team-3', 'team-4'];
  const teams = {
    'team-1': { id: 'team-1', name: '青葉隊', players: ['小青', '阿禾'] },
    'team-2': { id: 'team-2', name: '晴風隊', players: ['晴晴', '小風'] },
    'team-3': { id: 'team-3', name: '星點隊', players: ['星星', '點點'] },
    'team-4': { id: 'team-4', name: '橘浪隊', players: ['小橘', '浪浪'] },
  };
  const fixtures = roundRobin(ids);
  const matches = Object.fromEntries(fixtures.map((fixture) => {
    const id = `match-${fixture.matchNumber}`;
    return [id, matchSeed(id, fixture, teams)];
  }));
  await update(ref(db, ROOT), {
    meta: { name: '匹克球賽', version: 'v2', lastUpdated: Date.now() },
    teams,
    matches,
    events: null,
    courts: { '1': { matchId: null }, '2': { matchId: null } },
  });
}

export async function startMatch(matchId, courtId) {
  const db = requireDatabase();
  let reason = null;
  const result = await runTransaction(ref(db, ROOT), (root) => {
    reason = null;
    if (!root?.matches?.[matchId]) { reason = '找不到這場比賽。'; return; }
    const match = root.matches[matchId];
    if (match.status !== '未開始') { reason = '只有未開始的比賽可以開賽。'; return; }
    if (root.courts?.[String(courtId)]?.matchId) { reason = `場地 ${courtId} 已有進行中的比賽。`; return; }
    const seq = 1;
    const startAction = action.start(match.firstServer ?? 0);
    const events = { ...(root.events ?? {}), [matchId]: { [pathKey(`event-${seq}`)]: { seq, at: Date.now(), action: startAction } } };
    const startedMatch = { ...match, courtId: Number(courtId), status: '進行中', startedAt: Date.now() };
    const nextRoot = {
      ...root,
      matches: { ...root.matches, [matchId]: startedMatch },
      events,
      courts: { ...root.courts, [String(courtId)]: { matchId } },
      meta: { ...root.meta, lastUpdated: Date.now() },
    };
    startedMatch.summary = makeSummary(replay([startAction], { firstServer: startAction.servingSide }));
    return nextRoot;
  }, { applyLocally: false });
  if (!result.committed) throw new Error(reason ?? '開賽動作沒有寫入。');
}

export async function appendScoreAction(matchId, scoreAction) {
  const db = requireDatabase();
  let reason = null;
  const result = await runTransaction(ref(db, ROOT), (root) => {
    reason = null;
    const match = root?.matches?.[matchId];
    if (!match) { reason = '找不到這場比賽。'; return; }
    if (match.status !== '進行中') { reason = '只有進行中的比賽可以計分。'; return; }
    const rows = eventRows(root, matchId);
    const state = replay(rows.map((row) => row.action), { firstServer: match.firstServer ?? 0 });
    const verdict = canApply(state, scoreAction);
    if (!verdict.ok) { reason = verdict.reason; return; }
    const seq = (rows.at(-1)?.seq ?? 0) + 1;
    const nextRows = { ...(root.events?.[matchId] ?? {}), [pathKey(`event-${seq}`)]: { seq, at: Date.now(), action: scoreAction } };
    const nextEvents = { ...(root.events ?? {}), [matchId]: nextRows };
    const nextState = replay([...rows.map((row) => row.action), scoreAction], { firstServer: match.firstServer ?? 0 });
    const nextMatch = { ...match, summary: makeSummary(nextState), updatedAt: Date.now() };
    const nextCourts = { ...(root.courts ?? {}) };
    if (nextState.ended) {
      nextMatch.status = '已結束';
      nextMatch.winnerTeamId = nextState.winner === 0 ? match.teamAId : match.teamBId;
      nextMatch.endedAt = Date.now();
      if (match.courtId != null) nextCourts[String(match.courtId)] = { matchId: null };
      nextMatch.courtId = null;
    }
    return {
      ...root,
      matches: { ...root.matches, [matchId]: nextMatch },
      events: nextEvents,
      courts: nextCourts,
      meta: { ...root.meta, lastUpdated: Date.now() },
    };
  }, { applyLocally: false });
  if (!result.committed) throw new Error(reason ?? '計分動作沒有寫入。');
}

export async function undoLastAction(matchId) {
  const db = requireDatabase();
  let reason = null;
  const result = await runTransaction(ref(db, ROOT), (root) => {
    reason = null;
    const match = root?.matches?.[matchId];
    if (!match) { reason = '找不到這場比賽。'; return; }
    if (match.status !== '進行中') { reason = '已結束的比賽請先重開，才能復原。'; return; }
    const rows = eventRows(root, matchId);
    if (rows.length <= 1) { reason = '目前沒有可復原的計分動作。'; return; }
    const remaining = rows.slice(0, -1);
    const eventMap = Object.fromEntries(remaining.map((row) => [row.id, { seq: row.seq, at: row.at, action: row.action }]));
    const state = replay(remaining.map((row) => row.action), { firstServer: match.firstServer ?? 0 });
    return {
      ...root,
      matches: { ...root.matches, [matchId]: { ...match, summary: makeSummary(state), winnerTeamId: null, updatedAt: Date.now() } },
      events: { ...(root.events ?? {}), [matchId]: eventMap },
      meta: { ...root.meta, lastUpdated: Date.now() },
    };
  }, { applyLocally: false });
  if (!result.committed) throw new Error(reason ?? '復原動作沒有寫入。');
}

export async function reopenMatch(matchId, courtId) {
  const db = requireDatabase();
  let reason = null;
  const result = await runTransaction(ref(db, ROOT), (root) => {
    reason = null;
    const match = root?.matches?.[matchId];
    if (!match || match.status !== '已結束') { reason = '只有已結束的比賽可以重開。'; return; }
    if (root.courts?.[String(courtId)]?.matchId) { reason = `場地 ${courtId} 已被使用。`; return; }
    const rows = eventRows(root, matchId);
    if (rows.length <= 1) { reason = '找不到最後一筆計分紀錄。'; return; }
    const remaining = rows.slice(0, -1);
    const events = Object.fromEntries(remaining.map((row) => [row.id, { seq: row.seq, at: row.at, action: row.action }]));
    const state = replay(remaining.map((row) => row.action), { firstServer: match.firstServer ?? 0 });
    if (state.ended) { reason = '移除最後一筆之後比賽仍是結束狀態。'; return; }
    return {
      ...root,
      matches: { ...root.matches, [matchId]: { ...match, status: '進行中', courtId: Number(courtId), summary: makeSummary(state), winnerTeamId: null, endedAt: null, updatedAt: Date.now() } },
      events: { ...(root.events ?? {}), [matchId]: events },
      courts: { ...root.courts, [String(courtId)]: { matchId } },
      meta: { ...root.meta, lastUpdated: Date.now() },
    };
  }, { applyLocally: false });
  if (!result.committed) throw new Error(reason ?? '重開動作沒有寫入。');
}

function rankingRows(root) {
  const teams = Object.keys(root?.teams ?? {});
  const matches = Object.values(root?.matches ?? {}).filter((match) => match.phase === 'roundRobin').map((match) => ({
    teams: [match.teamAId, match.teamBId],
    state: replay(eventRows(root, match.id).map((row) => row.action), { firstServer: match.firstServer ?? 0 }),
  }));
  return standings(teams, matches);
}

export async function createFinalMatch() {
  const db = requireDatabase();
  let reason = null;
  const result = await runTransaction(ref(db, ROOT), (root) => {
    reason = null;
    const roundMatches = Object.values(root?.matches ?? {}).filter((match) => match.phase === 'roundRobin');
    if (roundMatches.length !== 6 || roundMatches.some((match) => match.status !== '已結束')) { reason = '六場循環賽都結束後才能產生決賽。'; return; }
    if (Object.values(root.matches).some((match) => match.phase === 'final')) { reason = '決賽已經建立。'; return; }
    const ranks = rankingRows(root);
    if (ranks.length < 2) { reason = '至少需要兩隊才能建立決賽。'; return; }
    const id = 'match-7';
    const fixture = { teams: [ranks[0].team, ranks[1].team], matchNumber: 7, phase: 'final', round: null };
    const finalMatch = matchSeed(id, fixture, root.teams);
    return { ...root, matches: { ...root.matches, [id]: finalMatch }, meta: { ...root.meta, lastUpdated: Date.now() } };
  }, { applyLocally: false });
  if (!result.committed) throw new Error(reason ?? '無法建立決賽。');
}

export { rankingRows };


