import { firebaseConfig } from './config.js';
import { initializeFirebase, listenBoard, listenConnection } from './db.js';
import { replay, standings } from './rules.js';

const $ = (id) => document.getElementById(id);
const params = new URLSearchParams(location.search);
const singleMatchId = params.get('match');
let board = null;
let online = false;
let page = 'home';
let query = '';
let unsubBoard = null;

const esc = (value) => String(value ?? '').replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
const allMatches = () => Object.values(board?.matches ?? {}).sort((a, b) => Number(a.matchNumber) - Number(b.matchNumber));
const matchEvents = (id) => Object.values(board?.events?.[id] ?? {}).sort((a, b) => Number(a.seq) - Number(b.seq));
function stateFor(match) {
  return replay(matchEvents(match.id).map((row) => row.action), { firstServer: match.firstServer ?? 0 });
}
function team(id) { return board?.teams?.[id] ?? { name: '待定', players: [] }; }
function teamLabel(id) { const t = team(id); return `${t.name}${t.players?.length ? `・${t.players.join('／')}` : ''}`; }
function matchName(match) { return `${team(match.teamAId).name} vs ${team(match.teamBId).name}`; }
function rankRows() {
  const ids = Object.keys(board?.teams ?? {});
  const matches = allMatches().filter((match) => match.phase === 'roundRobin').map((match) => ({
    teams: [match.teamAId, match.teamBId],
    state: stateFor(match),
  }));
  return standings(ids, matches);
}
function rankLabel(id) { const row = rankRows().find((item) => item.team === id); return row ? `第 ${row.rank} 名` : '尚無名次'; }
function scoreText(match) { const state = stateFor(match); return `${state.score[0]}–${state.score[1]}`; }
function gameScores(match) { return stateFor(match).games.map((g) => `${g.score[0]}–${g.score[1]}`).join('　·　') || '尚未結束'; }
function phaseText(match) { return match.phase === 'final' ? '決賽' : `循環賽 · 第 ${match.round} 輪`; }
function statusBadge(match) { const cls = match.status === '進行中' ? 'badge live' : match.phase === 'final' ? 'badge final' : 'badge'; return `<span class="${cls}">${esc(match.status)}</span>`; }
function matchLink(id, label = '投影大字模式 ↗') { return `<a class="btn link" href="?match=${encodeURIComponent(id)}">${label}</a>`; }

function drawHome() {
  const live = allMatches().filter((m) => m.status === '進行中').length;
  const completed = allMatches().filter((m) => m.status === '已結束').length;
  return `<div class="grid"><article class="card"><div class="eyebrow">TOURNAMENT BOARD</div><h2 class="home-title">${esc(board?.meta?.name ?? '匹克球賽')}</h2><p class="muted">4 隊單循環 6 場，循環賽完成後由前 2 名進入決賽。</p><p class="small">進行中 ${live} 場　·　已結束 ${completed} 場</p></article><article class="card"><h2>賽事入口</h2><div class="navtiles"><a class="navtile" href="#schedule" data-jump="schedule">賽程<span>查看 6 場循環賽與決賽</span></a><a class="navtile" href="#courts" data-jump="courts">場地<span>場地 1／2 與下一場</span></a><a class="navtile" href="#live" data-jump="live">即時分數<span>查看發球方與比分</span></a><a class="navtile" href="#results" data-jump="results">成績<span>已結束的比賽</span></a><a class="navtile" href="#standings" data-jump="standings">排名<span>循環賽名次與比序數字</span></a><a class="navtile" href="#search" data-jump="search">查詢<span>搜尋隊名或選手名</span></a></div></article></div>`;
}

function drawSchedule() {
  const matches = allMatches();
  const round = matches.filter((m) => m.phase === 'roundRobin');
  const final = matches.find((m) => m.phase === 'final');
  const rows = round.map((m) => `<div class="fixture ${m.status === '已結束' ? 'done' : ''}"><span class="fixture-number">MATCH ${String(m.matchNumber).padStart(2, '0')}</span><span class="fixture-teams">${esc(matchName(m))}<small class="muted">　${esc(phaseText(m))}</small></span><span class="fixture-score">${m.status === '已結束' ? esc(scoreText(m)) : esc(m.status)}</span></div>`).join('');
  const finalRow = final ? `<div class="fixture ${final.status === '已結束' ? 'done' : ''}"><span class="fixture-number">MATCH 07</span><span class="fixture-teams">${esc(matchName(final))}<small class="muted">　決賽</small></span><span class="fixture-score">${final.status === '已結束' ? esc(scoreText(final)) : esc(final.status)}</span></div>` : `<div class="fixture"><span class="fixture-number">MATCH 07</span><span class="fixture-teams">決賽對戰</span><span class="fixture-score">待定</span></div>`;
  return `<article class="card"><h2>循環賽</h2><p class="muted small">每隊互相對戰一次，共 6 場。</p><div class="fixture-list">${rows || '<div class="empty">等候賽程資料</div>'}</div><h2 style="margin-top:24px">決賽</h2><div class="fixture-list">${finalRow}</div></article>`;
}

function drawCourts() {
  const matches = allMatches();
  const future = matches.filter((m) => m.status === '未開始');
  const courts = [1, 2].map((id) => {
    const matchId = board?.courts?.[String(id)]?.matchId;
    const active = matchId ? board?.matches?.[matchId] : null;
    const next = future.find((m) => m.phase === 'roundRobin') ?? future[0];
    return `<article class="card court-card"><div class="court-title"><h2>場地 ${id}</h2><span class="court-number">COURT 0${id}</span></div><div>${active ? `<p class="badge live">進行中</p><p>${esc(matchName(active))}</p>${matchLink(active.id, '查看比分 ↗')}` : '<p class="muted">目前空場</p>'}</div><div class="small muted">下一場：${next ? esc(matchName(next)) : '待定'}</div></article>`;
  }).join('');
  return `<div class="grid">${courts}</div>`;
}

function liveCard(match) {
  const s = stateFor(match);
  const names = [team(match.teamAId).name, team(match.teamBId).name];
  const rows = [0, 1].map((side) => `<div class="live-team"><span>${esc(names[side])}</span><span class="serve">${s.servingSide === side ? '● 發球中' : ''}</span><span class="live-score">${s.score[side]}</span></div>`).join('');
  return `<article class="card live-match"><div class="match-head"><div><span class="badge live">${esc(phaseText(match))}</span><h3 style="margin-top:8px">${esc(matchName(match))}</h3></div>${matchLink(match.id)}</div><div class="muted small">場地 ${match.courtId ?? '—'}　·　第 ${s.currentGame} 局</div><div class="live-teams">${rows}</div><div class="game-count">局分：${s.games.map((g) => `${g.score[0]}–${g.score[1]}`).join('　·　') || '0–0'}</div><div class="small" style="color:var(--lime);margin-top:9px">${esc(names[s.servingSide])} 正在發球</div></article>`;
}

function drawLive() {
  const live = allMatches().filter((m) => m.status === '進行中');
  return live.length ? `<div class="live-grid">${live.map(liveCard).join('')}</div>` : '<div class="empty">目前沒有進行中的比賽。</div>';
}

function drawResults() {
  const done = allMatches().filter((m) => m.status === '已結束');
  if (!done.length) return '<div class="empty">比賽結束後，局分與勝方會列在這裡。</div>';
  return `<div class="fixture-list">${done.map((m) => { const s = stateFor(m); const winner = s.winner === 0 ? team(m.teamAId).name : team(m.teamBId).name; return `<article class="card"><div class="match-head"><div><span class="badge">${esc(phaseText(m))}</span><h3 style="margin-top:8px">${esc(matchName(m))}</h3></div><span class="fixture-score">${esc(scoreText(m))}</span></div><div class="muted small">各局：${esc(gameScores(m))}</div><div style="margin-top:8px;color:var(--lime)">勝方：${esc(winner)}</div></article>`; }).join('')}</div>`;
}

function drawStandings() {
  const rows = rankRows();
  if (!rows.length) return '<div class="empty">尚未載入隊伍資料。</div>';
  return `<article class="card"><h2>循環賽排名</h2><div class="table-wrap"><table><thead><tr><th>名次</th><th>隊伍</th><th>出賽</th><th>勝</th><th>敗</th><th>對戰勝</th><th>得分</th><th>失分</th><th>得失分差</th><th>晉級</th></tr></thead><tbody>${rows.map((r) => `<tr><td class="${r.rank <= 2 ? 'rank-top' : ''}">${r.rank}</td><td>${esc(team(r.team).name)}</td><td>${r.played}</td><td>${r.wins}</td><td>${r.losses}</td><td>${r.headToHeadWins}</td><td>${r.pointsFor}</td><td>${r.pointsAgainst}</td><td>${r.pointDifference}</td><td>${r.rank <= 2 ? '<span class="promote">晉級</span>' : '—'}</td></tr>`).join('')}</tbody></table></div><p class="small muted">比序：勝場、同勝場隊伍間對戰勝場、得失分差、總得分、隊伍輸入順序。</p></article>`;
}

function drawSearch() {
  const q = query.trim().toLocaleLowerCase();
  const matches = allMatches();
  if (!q) return `<article class="card"><h2>找隊伍或選手</h2><div class="searchbox"><input id="searchInput" class="input" type="search" placeholder="輸入隊名或選手名" value="${esc(query)}"><button class="btn primary" id="searchBtn">搜尋</button></div><p class="muted small">搜尋結果會包含相關比賽及目前名次。</p></article>`;
  const hits = matches.filter((m) => [teamLabel(m.teamAId), teamLabel(m.teamBId)].some((v) => v.toLocaleLowerCase().includes(q)));
  return `<article class="card"><h2>查詢結果：${esc(query)}</h2><div class="searchbox"><input id="searchInput" class="input" type="search" placeholder="輸入隊名或選手名" value="${esc(query)}"><button class="btn primary" id="searchBtn">搜尋</button></div><p class="muted">${hits.length ? `名次：${esc(rankLabel(hits[0].teamAId))}／${esc(rankLabel(hits[0].teamBId))}` : '沒有符合的隊伍或選手。'}</p><div class="fixture-list">${hits.map((m) => `<div class="fixture"><span class="fixture-number">MATCH ${String(m.matchNumber).padStart(2, '0')}</span><span>${esc(matchName(m))}</span><span class="fixture-score">${m.status === '已結束' ? esc(scoreText(m)) : esc(m.status)}</span></div>`).join('')}</div></article>`;
}

const renderers = { home: drawHome, schedule: drawSchedule, courts: drawCourts, live: drawLive, results: drawResults, standings: drawStandings, search: drawSearch };
function drawSingle() {
  const match = board?.matches?.[singleMatchId];
  if (!match) { $('singleView').innerHTML = `<div class="empty">找不到比賽 ${esc(singleMatchId ?? '')}</div><a class="single-return" href="./index.html">← 回到全部</a>`; return; }
  const s = stateFor(match);
  const names = [team(match.teamAId).name, team(match.teamBId).name];
  $('singleView').innerHTML = `<div class="big-label">${esc(phaseText(match))}　·　${match.courtId ? `場地 ${match.courtId}` : '比賽計分板'}</div><h1 class="big-title">${esc(matchName(match))}</h1><div class="big-score">${[0, 1].map((side) => `<article class="big-team ${s.servingSide === side ? 'serving' : ''}"><div class="big-team-name">${esc(names[side])}</div><div class="big-points">${s.score[side]}</div><div class="big-games">已勝 ${s.games.filter((g) => g.winner === side).length} 局</div><div class="big-serving">${s.servingSide === side ? '● 現在發球' : ''}</div></article>`).join('<div class="big-vs">VS</div>')}</div><div class="scoresline">${s.ended ? `比賽結束 · 勝方 ${esc(names[s.winner])}` : `第 ${s.currentGame} 局　·　局分 ${esc(s.games.map((g) => `${g.score[0]}–${g.score[1]}`).join(' / ') || '尚未結束')}`}</div><a class="single-return" href="./index.html">← 回到全部</a>`;
}

function render() {
  $('eventName').textContent = board?.meta?.name ?? '匹克球賽';
  $('connection').className = `connection ${online ? 'online' : 'offline'}`;
  $('connectionText').textContent = online ? '已連線' : '離線';
  $('staleNote').classList.toggle('hide', online || !board);
  if (singleMatchId) { $('allView').classList.add('hide'); $('singleView').classList.remove('hide'); drawSingle(); return; }
  $('allView').classList.remove('hide'); $('singleView').classList.add('hide');
  $('page').innerHTML = (renderers[page] ?? drawHome)();
  document.querySelectorAll('.tab').forEach((tab) => tab.classList.toggle('active', tab.dataset.page === page));
  document.querySelectorAll('[data-jump]').forEach((a) => a.addEventListener('click', (e) => { e.preventDefault(); page = a.dataset.jump; render(); window.scrollTo({ top: 0, behavior: 'smooth' }); }));
  const input = $('searchInput');
  if (input) { input.addEventListener('input', () => { query = input.value; }); input.addEventListener('keydown', (e) => { if (e.key === 'Enter') { query = input.value; render(); } }); $('searchBtn')?.addEventListener('click', () => { query = input.value; render(); }); }
}

document.querySelectorAll('.tab').forEach((tab) => tab.addEventListener('click', () => { page = tab.dataset.page; render(); window.scrollTo({ top: 0, behavior: 'smooth' }); }));
try {
  initializeFirebase(firebaseConfig);
  listenConnection((connected) => { online = connected; render(); });
  unsubBoard = listenBoard((data) => {
    if (Object.keys(data).length) board = data;
    $('lastUpdate').textContent = `更新 ${new Date().toLocaleTimeString('zh-TW', { hour: '2-digit', minute: '2-digit', second: '2-digit' })}`;
    render();
  }, () => { online = false; render(); });
} catch (error) {
  online = false;
  $('lastUpdate').textContent = '尚未設定';
  $('staleNote').classList.remove('hide');
  $('staleNote').textContent = error.message;
  render();
}
window.addEventListener('pagehide', () => unsubBoard?.());
render();

