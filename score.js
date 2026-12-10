import { firebaseConfig } from './config.js';
import { initializeFirebase, watchAuth, signIn, signOutUser, listenBoard, listenConnection, resetDemoData, startMatch, appendScoreAction, undoLastAction, reopenMatch, createFinalMatch } from './db.js';
import { action, canApply, replay } from './rules.js';

const $ = (id) => document.getElementById(id);
const esc = (value) => String(value ?? '').replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
let online = false;
let user = null;
let board = {};
let initialized = false;
let unsubs = [];
let unsubscribeBoard = null;

function setMessage(message, isError = false) { $('statusMessage').textContent = message; $('statusMessage').style.color = isError ? 'var(--coral)' : 'var(--muted)'; }
function translateAuthError(error) {
  const code = error?.code ?? '';
  const map = {
    'auth/invalid-email': '電子郵件格式不正確。',
    'auth/invalid-credential': '電子郵件或密碼不正確。',
    'auth/user-not-found': '找不到這個計分員帳號。',
    'auth/wrong-password': '電子郵件或密碼不正確。',
    'auth/user-disabled': '此帳號目前無法登入。',
    'auth/too-many-requests': '嘗試次數過多，請稍後再試。',
    'auth/network-request-failed': '網路連線失敗，請檢查網路後重試。',
    'auth/operation-not-allowed': 'Firebase 尚未啟用電子郵件／密碼登入。',
  };
  return map[code] ?? '登入失敗，請檢查設定或稍後再試。';
}
function eventRows(matchId) { return Object.values(board.events?.[matchId] ?? {}).sort((a, b) => Number(a.seq) - Number(b.seq)); }
function stateFor(match) { return replay(eventRows(match.id).map((row) => row.action), { firstServer: match.firstServer ?? 0 }); }
function team(id) { return board.teams?.[id] ?? { name: '待定', players: [] }; }
function matchName(match) { return `${team(match.teamAId).name} vs ${team(match.teamBId).name}`; }
function liveMatchHtml(match) {
  const state = stateFor(match);
  const names = [team(match.teamAId).name, team(match.teamBId).name];
  const events = eventRows(match.id).slice(-5).reverse();
  const points = [0, 1].map((side) => `<div class="live-team"><span>${esc(names[side])}</span><span class="serve">${state.servingSide === side ? '● 發球中' : ''}</span><span class="live-score">${state.score[side]}</span></div>`).join('');
  const actionButtons = [0, 1].map((side) => {
    const nextAction = action.rallyWon(side);
    const verdict = canApply(state, nextAction);
    return `<button class="tally-btn ${side ? 'secondary' : ''}" data-action="${side}" data-match="${esc(match.id)}" ${!online || !verdict.ok || match.status !== '進行中' ? 'disabled' : ''}>這一球 ${esc(names[side])} 贏${!verdict.ok ? `（${esc(verdict.reason)}）` : ''}</button>`;
  }).join('');
  return `<article class="score-match"><div class="score-toolbar"><div><h3>${esc(matchName(match))}</h3><div class="score-meta"><span>場地 ${match.courtId}</span><span>第 ${state.currentGame} 局</span><span>${state.ended ? '已結束' : '進行中'}</span></div></div><span class="badge live">${state.ended ? `勝方 ${esc(names[state.winner])}` : 'LIVE'}</span></div><div class="live-teams">${points}</div><div class="summary-score">${state.games.filter((g) => g.winner === 0).length} <span class="muted">:</span> ${state.games.filter((g) => g.winner === 1).length}</div><div class="small muted">各局：${state.games.map((g) => `${g.score[0]}–${g.score[1]}`).join('　·　') || '尚未結束'}　　發球方：${esc(names[state.servingSide])}</div><div class="tally">${actionButtons}</div><div class="score-toolbar"><button class="btn" data-undo="${esc(match.id)}" ${!online || eventRows(match.id).length <= 1 || match.status !== '進行中' ? 'disabled' : ''}>↶ 復原上一步</button><span class="small muted">每次按鍵都會原子寫入事件並重新 replay</span></div><details><summary class="small muted">最近事件（${eventRows(match.id).length}）</summary>${events.map((row) => `<div class="event-row"><span>${esc(names[row.action?.side] ?? (row.action?.type === 'match-start' ? '開賽' : '計分'))} · ${esc(row.action?.type)}</span><time>${new Date(row.at).toLocaleTimeString('zh-TW')}</time></div>`).join('')}</details></article>`;
}

function setLoggedIn(value) {
  $('loginView').classList.toggle('hide', value);
  $('controlView').classList.toggle('hide', !value);
  if (value) $('signedInAs').textContent = user?.email ?? '';
}

function renderMatches() {
  $('eventName').textContent = board.meta?.name ?? '匹克球賽';
  const matches = Object.values(board.matches ?? {}).sort((a, b) => Number(a.matchNumber) - Number(b.matchNumber));
  const active = matches.filter((m) => m.status === '進行中');
  $('liveList').innerHTML = active.length ? active.map(liveMatchHtml).join('') : '<div class="empty">目前沒有進行中的比賽。</div>';
  const courts = board.courts ?? {};
  const freeCourts = [1, 2].filter((id) => !courts[String(id)]?.matchId);
  $('matchList').innerHTML = matches.length ? matches.map((m) => {
    const state = stateFor(m);
    const summary = m.status === '已結束' ? `${state.score[0]}–${state.score[1]}　勝方 ${esc(team(m.winnerTeamId).name)}` : m.status;
    const actions = m.status === '未開始' ? `<div class="start-actions">${[1, 2].map((court) => `<button class="btn court-action" data-start="${esc(m.id)}" data-court="${court}" ${!online || !freeCourts.includes(court) ? 'disabled' : ''}>在場地 ${court} 開賽</button>`).join('')}</div>` : m.status === '已結束' ? `<div class="start-actions">${freeCourts.map((court) => `<button class="btn" data-reopen="${esc(m.id)}" data-court="${court}" ${!online ? 'disabled' : ''}>重開比賽至場地 ${court}</button>`).join('') || '<span class="small muted">目前沒有空場地</span>'}</div>` : `<span class="badge live">場地 ${m.courtId}</span>`;
    return `<article class="score-match"><div class="score-toolbar"><div><span class="badge">${m.phase === 'final' ? '決賽' : `循環賽第 ${m.round} 輪`}</span><h3 style="margin-top:8px">${esc(matchName(m))}</h3><span class="small muted">${esc(summary)}</span></div><span class="badge ${m.status === '進行中' ? 'live' : ''}">${esc(m.status)}</span></div>${actions}</article>`;
  }).join('') : '<div class="empty">先按「重設示範資料」建立賽事。</div>';
  const rr = matches.filter((m) => m.phase === 'roundRobin');
  const final = matches.some((m) => m.phase === 'final');
  const showFinal = rr.length === 6 && rr.every((m) => m.status === '已結束') && !final;
  $('finalControl').classList.toggle('hide', !showFinal);
  const offlineText = online ? '已連線' : '離線：計分、開賽及重設操作已停用。';
  if (!online) setMessage(offlineText, true);
  document.querySelectorAll('[data-action]').forEach((button) => button.addEventListener('click', async () => {
    const matchId = button.dataset.match; const side = Number(button.dataset.action);
    try { setMessage('正在寫入事件…'); await appendScoreAction(matchId, action.rallyWon(side)); setMessage('事件已記錄。'); }
    catch (e) { setMessage(e.message || '計分失敗。', true); }
  }));
  document.querySelectorAll('[data-undo]').forEach((button) => button.addEventListener('click', async () => {
    try { await undoLastAction(button.dataset.undo); setMessage('已復原最後一筆計分。'); }
    catch (e) { setMessage(e.message || '復原失敗。', true); }
  }));
  document.querySelectorAll('[data-start]').forEach((button) => button.addEventListener('click', async () => {
    try { await startMatch(button.dataset.start, Number(button.dataset.court)); setMessage('比賽已開始。'); }
    catch (e) { setMessage(e.message || '無法開賽。', true); }
  }));
  document.querySelectorAll('[data-reopen]').forEach((button) => button.addEventListener('click', async () => {
    try { await reopenMatch(button.dataset.reopen, Number(button.dataset.court)); setMessage('已移除結束比賽的最後一球並重開。'); }
    catch (e) { setMessage(e.message || '無法重開。', true); }
  }));
}

$('loginForm').addEventListener('submit', async (event) => {
  event.preventDefault(); $('loginError').textContent = '';
  try { await signIn($('email').value.trim(), $('password').value); $('password').value = ''; }
  catch (error) { $('loginError').textContent = translateAuthError(error); }
});
$('logoutBtn').addEventListener('click', async () => { try { await signOutUser(); } catch { setMessage('登出失敗，請重試。', true); } });
$('resetDemoBtn').addEventListener('click', () => $('resetConfirm').classList.remove('hide'));
$('cancelResetBtn').addEventListener('click', () => $('resetConfirm').classList.add('hide'));
$('confirmResetBtn').addEventListener('click', async () => {
  if (!online) return setMessage('離線時不能重設示範資料。', true);
  try { await resetDemoData(); $('resetConfirm').classList.add('hide'); setMessage('示範賽事已重設。'); }
  catch (e) { setMessage(e.message || '重設失敗。', true); }
});
$('createFinalBtn').addEventListener('click', async () => {
  try { await createFinalMatch(); setMessage('決賽已建立。'); }
  catch (e) { setMessage(e.message || '無法建立決賽。', true); }
});

try {
  initializeFirebase(firebaseConfig);
  initialized = true;
  $('configHint').classList.add('hide');
  unsubs.push(listenConnection((connected) => { online = connected; $('connection').className = `connection ${online ? 'online' : 'offline'}`; $('connectionText').textContent = online ? '已連線' : '離線'; if (user) renderMatches(); }));
  unsubs.push(watchAuth((nextUser) => {
    user = nextUser;
    setLoggedIn(!!user);
    if (user && !unsubscribeBoard) {
      unsubscribeBoard = listenBoard((data) => { board = data ?? {}; renderMatches(); }, (error) => setMessage(error.message, true));
    }
    if (!user) { unsubscribeBoard?.(); unsubscribeBoard = null; board = {}; $('liveList').innerHTML = ''; $('matchList').innerHTML = ''; }
  }));
} catch (error) {
  setLoggedIn(false);
  $('configHint').textContent = error.message;
  $('configHint').classList.remove('hide');
  $('loginBtn').disabled = true;
}
window.addEventListener('pagehide', () => unsubs.forEach((unsubscribe) => unsubscribe()));

