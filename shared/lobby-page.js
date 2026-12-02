import { localGameTesting } from './local-game-testing.js';
import { bindLayout } from './player-preferences.js';
import { lobbyBackend, readMode, roomLink } from './lobby.js';
import { cleanNickname } from './auth.js';
import { onlineConfigured } from './config.js';
import { gamesFor, getGame } from './game-catalog.js';
import { getAdminSupabase, hasAdminSession, rpc } from './supabase.js';
import { reconcile } from './realtime.js';
import { createPageScope } from './page-scope.js';
import { cleanRoomName, ROOM_CODE } from './room-rules.js';
import { escapeHtml, copyText } from './dom.js';
import { selectOptions } from './select-options.js';

const $ = id => document.getElementById(id);
// Previously cached lobby HTML has the game controls inline.
if (!$('create-options')) {
  const slot = document.createElement('div');
  slot.id = 'create-options';
  slot.className = 'game-options';
  $('room-preset').closest('label').replaceWith(slot);
  $('create-house').remove();
}
const { signal } = createPageScope();
bindLayout($('layout-mode'),undefined,signal);
const params = new URLSearchParams(location.search);
const mode = readMode(params);
const codeFromUrl = params.get('code')?.toUpperCase() ?? '';
const games = gamesFor(mode);
const requestedGame = getGame(params.get('game'));

if (requestedGame?.status==='testing'
  && (mode==='mock' && requestedGame.loadMock || mode==='online' && localGameTesting && requestedGame.testingOnline)) {
  games.push(requestedGame);
}
const gameFromUrl = games.find(game => game.id === params.get('game')) ?? games[0];

let backend;
let room;
let stop;
let refreshRoom;
let busy = false;
let connected = false;
let present = null;
let draft = null;
let finishTimer;
let maintainedMatch;
let directoryVersion=0;
let directoryAdmin;
let roomOptions;
let entryOptions;
let readCreateSettings;

function detachRoom() {
  stop?.();
  stop = refreshRoom = undefined;
  clearTimeout(finishTimer);
  finishTimer = maintainedMatch = undefined;
}

signal.addEventListener('abort', () => {
  ++directoryVersion;
  detachRoom();
},{ once:true });
window.addEventListener('pageshow', event => {
  if (!event.persisted || !backend) return;
  if (room) refreshRoom?.();
  else refreshDirectory();
},{ signal });

const optionsFor = game => game.loadLobby?.();
async function selectGame() {
  ++directoryVersion;
  directoryAdmin = null;
  entryOptions = undefined;
  readCreateSettings = undefined;
  $('directory-rooms').replaceChildren();
  $('create-options').replaceChildren();
  const game = getGame($('game-select').value);
  if (!game) return;
  const options = await optionsFor(game);
  if (signal.aborted) return;
  entryOptions = options;
  readCreateSettings = entryOptions?.mountCreate?.($('create-options'));
}

const fail = message => {
  $('error').textContent = message;
  $('error').hidden = !message;
};

async function refreshDirectory() {
  if (signal.aborted || !backend || room || !games.length) return;
  const version=++directoryVersion;
  const status=$('directory-status');
  const results=$('directory-rooms');
  status.textContent='활성 방을 확인하는 중입니다.';
  results.replaceChildren();
  try {
    const game=$('game-select').value;
    directoryAdmin=null;
    let available;
    if (mode==='online' && hasAdminSession()) {
      try {
        const admin=await getAdminSupabase();
        available=await rpc(admin,'arcade_list_rooms',{p_game:game,p_include_private:true},signal);
        if (version!==directoryVersion) return;
        directoryAdmin=admin;
      } catch (error) {
        if (!['42501','PGRST301'].includes(error.code)) throw error;
      }
    }
    available ??= await backend.list(game);
    if (version!==directoryVersion) return;
    available = available.filter(entry => entry.game === game);
    status.textContent=available.length ? '최근 활동 순 · 최대 50개' : '현재 표시할 방이 없습니다.';
    results.innerHTML=available.map(entry=>{
      const details = entryOptions?.directorySummary?.(entry);
      return `<li class="directory-room">
      <div><strong>${escapeHtml(entry.roomName ?? '게임방')}</strong>
      <small>${escapeHtml(getGame(entry.game)?.name ?? entry.game)} · ${entry.status==='waiting' ? '대기 중' : '경기 중'}
      · 실제 ${entry.participants}/${entry.humans}명 · NPC ${entry.npcs ?? 0}명</small>
      ${details ? `<small>${escapeHtml(details)}</small>` : ''}</div>
      <div class="actions">${entry.joinable ? `<button class="button secondary" type="button" data-join="${escapeHtml(entry.code)}">참가</button>` :  '<span class="muted">참가 불가</span>'}
      ${directoryAdmin ? `<button class="button secondary" type="button" data-close="${escapeHtml(entry.id)}" data-confirm="${escapeHtml(entry.code)}" data-playing="${entry.status==='playing'}">폐쇄</button>` : ''}</div>
    </li>`;
    }).join('');
  } catch (error) {
    if (version===directoryVersion) status.textContent=error.message;
  }
}

const controls = () => document.querySelectorAll('button, #entry input, #entry select');

async function run(task) {
  if (signal.aborted || busy) return;
  busy = true;
  fail('');
  const disabled = [...controls()].filter(control => !control.disabled);
  disabled.forEach(control => { control.disabled = true; });
  try {
    await task();
  } catch (error) {
    if (!signal.aborted) fail(error.message);
  } finally {
    busy = false;
    disabled.forEach(control => { control.disabled = false; });
    for (const button of document.querySelectorAll('[data-temporary]')) {
      button.disabled = false;
      delete button.dataset.temporary;
    }
  }
}

function renderConnection() {
  const state = $('room-state');
  if (!state) return;
  state.textContent = mode === 'mock' ? 'Mock · 이 브라우저의 다른 새 탭에서 참가하세요.' :
    connected ? '실시간 연결됨' : '실시간 연결을 다시 기다리는 중입니다.';
  for (const badge of document.querySelectorAll('[data-presence]')) {
    badge.textContent = mode === 'mock' || !connected || !present ? '' :
      present.includes(badge.dataset.presence) ? ' · 접속 중' : ' · 미접속';
  }
}

function render() {
  const root = $('room');
  root.hidden = !room;
  $('entry').hidden = Boolean(room);
  $('directory').hidden = Boolean(room);
  if (!room) return;
  const { code, host, viewer, members, settings, status } = room;
  const game = getGame(room.game);
  const isHost = host === viewer;
  const waiting = status === 'waiting';
  const self = members.find(member => member.id === viewer);
  const summary = roomOptions?.roomSummary?.(settings) ?? [];
  const rules = roomOptions?.ruleSummary?.(settings);
  const sameRoom = root.dataset.roomId===room.id;
  const rulesOpen = sameRoom && root.querySelector('[data-room-rules]')?.open;
  const editorOpen = sameRoom && root.querySelector('[data-rule-editor]')?.open;
  root.dataset.roomId = room.id;
  const playable = members.length === settings.humans && members.every(member => member.ready);
  const invite = roomLink('./lobby.html', room, mode);
  const gameUrl = roomLink(game.path, room, mode);
  root.innerHTML = `
    <div class="room-heading"><div><h2>${escapeHtml(room.roomName ?? game.name)}</h2><p id="room-state" class="muted" role="status"></p></div><strong class="room-code">${code}</strong></div>
    <div class="actions"><button id="invite" class="button secondary" type="button">초대 링크 복사</button></div>
    <input id="invite-fallback" aria-label="초대 링크" readonly value="${escapeHtml(invite.href)}" hidden>
    ${summary.map(line => `<p class="muted">${escapeHtml(line)}</p>`).join('')}
    ${rules?.length ? `<details data-room-rules ${rulesOpen ? 'open' : ''}><summary>적용 중인 규칙</summary><ul>${rules.map(line => `<li>${escapeHtml(line)}</li>`).join('')}</ul></details>` : ''}
    <h3>참가자 ${members.length} / ${settings.humans}</h3>
    <ul class="members">
      ${members.map(member => `<li><strong>${escapeHtml(member.name)}${member.id === viewer ? ' (나)' : ''}</strong><span class="${member.ready ? 'ready' : ''}">${member.id === host ? '방장 · ' : ''}${waiting ? member.ready ? '준비 완료' : '준비 전' : '참가'}<span data-presence="${escapeHtml(member.id)}"></span></span></li>`).join('')}
      ${(settings.npcs ?? []).map(npc => {
        const label = roomOptions?.npcLabel?.(npc);
        return `<li><strong>${escapeHtml(npc.name)}</strong><span>NPC${label ? ` · ${escapeHtml(label)}` : ''}</span></li>`;
      }).join('')}
    </ul>
    ${waiting && isHost && roomOptions?.mountSettings ? `
      <form id="room-settings" class="settings stack">
        <div class="game-options" id="match-options"></div>
        <div class="actions"><button class="button secondary" type="submit">설정 저장</button></div>
      </form>` : ''}
    <div class="actions">
      ${waiting ? `
      <button class="button primary" id="ready" type="button">${self.ready ? '준비 취소' : '준비 완료'}</button>
      ${isHost ? `<button class="button secondary" id="start" type="button" ${playable && !draft ? '' : 'disabled'}>게임 시작</button>` : ''}
      <button class="button secondary" id="leave" type="button">방 나가기</button>` :
      `<a class="button primary" href="${escapeHtml(gameUrl.href)}">${status === 'playing' ? '게임 입장' : '결과 보기'}</a>
      ${status === 'finished' && isHost ? '<button class="button secondary" id="rematch" type="button">재대결 대기실 열기</button>' : ''}`}
    </div>`;
  renderConnection();
  if (busy) root.querySelectorAll('button').forEach(button => { if (!button.disabled) { button.disabled = true; button.dataset.temporary = 'true'; } });
  $('invite').onclick = async () => {
    const { id } = room;
    const copied = await copyText(invite.href);
    if (room?.id !== id) return;
    $('invite').textContent = copied ? '링크 복사됨' : '아래 링크를 복사하세요';
    if (!copied) {
      $('invite-fallback').hidden = false;
      $('invite-fallback').select();
    }
  };
  if (waiting) {
    $('ready').onclick = () => command('ready', { ready: !self.ready,protocol:roomOptions?.protocol });
    $('leave').onclick = () => command('leave');
  }
  if ($('start')) $('start').onclick = () => command('start',{protocol:roomOptions?.protocol});
  if ($('rematch')) $('rematch').onclick = () => command('rematch');
  const form = $('room-settings');
  if (form) {
    const read = roomOptions.mountSettings($('match-options'),settings,draft,members.length,next => {
      draft = next;
      if ($('start')) $('start').disabled = true;
    });
    const editor = form.querySelector('[data-rule-editor]');
    if (editor && editorOpen) editor.open = true;
    form.onsubmit = event => {
      event.preventDefault();
      command('settings', read());
    };
  }
}

function maintainFinished(next) {
  const interval = roomOptions?.finishedPulseDelay?.(next.settings);
  if (signal.aborted || next.status !== 'finished' || interval == null || !next.matchId) {
    clearTimeout(finishTimer);
    finishTimer = undefined;
    maintainedMatch = undefined;
    return;
  }
  if (finishTimer && maintainedMatch === next.matchId) return;
  clearTimeout(finishTimer);
  const delay = maintainedMatch === next.matchId ? interval : 100;
  maintainedMatch = next.matchId;
  finishTimer = setTimeout(async () => {
    finishTimer = undefined;
    if (room?.matchId !== next.matchId) return;
    try {
      const update = await backend.command('pulse',next.code,{ matchId:next.matchId });
      if (room?.matchId === next.matchId) apply(update);
    } catch { /* Retry maintenance while the result lobby stays open. */ }
    finally {
      if (room?.matchId === next.matchId) maintainFinished(room);
    }
  },delay);
}

function apply(next) {
  if (signal.aborted || room && (next.id !== room.id || next.revision < room.revision)) return;
  maintainFinished(next);
  if (!room || next.revision !== room.revision) {
    const enteringGame = room?.status === 'waiting' && (next.status === 'playing' || next.game==='lifeline' && next.status==='finished');
    room = next;
    if (draft && (next.host !== next.viewer || draft.humans < next.members.length || next.status !== 'waiting')) draft = null;
    if (enteringGame) {
      location.assign(roomLink(getGame(next.game).path, next, mode));
      return;
    }
    render();
  }
}

function leaveClosed() {
  detachRoom();
  room=null;
  draft=null;
  $('code').value='';
  history.replaceState(null,'',`?game=${encodeURIComponent(gameFromUrl?.id ?? '')}&mode=${mode}`);
  render();
  fail('이 방이 폐쇄되어 대기실로 돌아왔습니다.');
  refreshDirectory();
}

async function attach(next) {
  const game = getGame(next.game);
  if (!game || requestedGame?.status==='testing' && requestedGame.id!==game.id) throw new Error('이 방의 게임을 확인하세요.');
  const options = await optionsFor(game);
  if (signal.aborted) return;
  detachRoom();
  roomOptions = options;
  room = null;
  draft = null;
  connected = false;
  present = null;
  apply(next);
  refreshRoom = reconcile(() => backend.snapshot(next.code), apply, error => {
    if (error.code==='PT410') leaveClosed(); else fail(error.message);
  }, () => !signal.aborted && room?.id === next.id);
  stop = backend.watch(next, refreshRoom, (connection, members) => {
    connected = connection;
    present = members;
    renderConnection();
  },leaveClosed);
}

function command(action, payload = {}) {
  run(async () => {
    const next = await backend.command(action, room.code, {...payload,game:room.game});
    if (signal.aborted) return;
    if (next.closed) {
      leaveClosed();
    } else if (action === 'leave') {
      detachRoom();
      room = null;
      draft = null;
      history.replaceState(null, '', `?game=${next.game}&mode=${mode}`);
      render();
      await refreshDirectory();
    } else {
      if (action === 'settings') draft = null;
      apply(next);
    }
  });
}

async function enter(action, invitedCode = null) {
  const code = invitedCode?.trim().toUpperCase();
  if (action === 'join' && !ROOM_CODE.test(code ?? '')) throw new Error('초대 코드는 영문과 숫자 6자리입니다.');
  const nickname=cleanNickname($('nickname').value);
  const game = getGame($('game-select').value);
  const payload={ game:game?.id };
  if (action==='create' && !game) throw new Error('방을 만들 게임을 선택하세요.');
  if (game?.loadLobby && !entryOptions) await selectGame();
  payload.protocol = entryOptions?.protocol;
  if (action==='create') Object.assign(payload,{
    roomName:cleanRoomName($('room-name').value,nickname),listed:$('room-listed').checked,
    ...readCreateSettings?.(),
  });
  await backend.nickname(nickname);
  const next = await backend.command(action, code ?? null, payload);
  if (signal.aborted) return;
  history.replaceState(null, '', roomLink('./lobby.html', next, mode));
  await attach(next);
}

$('directory-refresh').onclick=()=>run(refreshDirectory);
$('game-select').onchange=()=>run(async()=>{
  await selectGame();
  await refreshDirectory();
});
$('directory-rooms').onclick=event=>{
  const join=event.target.closest('[data-join]');
  if (join) run(()=>enter('join',join.dataset.join));
  const close=event.target.closest('[data-close]');
  if (close && directoryAdmin && confirm(close.dataset.playing==='true'
    ? '경기 중인 방입니다. 지금 폐쇄할까요?' : '이 방을 폐쇄할까요?')) run(async()=>{
    await rpc(directoryAdmin,'arcade_admin_close_room',{p_room:close.dataset.close,p_confirmation:close.dataset.confirm});
    await refreshDirectory();
  });
};

$('online-link').href = `?game=${encodeURIComponent(gameFromUrl?.id ?? '')}&mode=online`;
$('mock-link').href = `?game=${encodeURIComponent(gameFromUrl?.id ?? '')}&mode=mock`;
$(`${mode}-link`).setAttribute('aria-current', 'page');
$('environment').textContent = mode === 'mock'
  ? (onlineConfigured ? 'Mock 체험 · 같은 브라우저의 새 탭에서만 동기화됩니다.'
    : 'Supabase 미연결 · 같은 브라우저의 새 탭에서 Mock 멀티플레이를 체험할 수 있습니다.')
  : onlineConfigured ? '초대 코드로 친구와 같은 방에 참가하세요.'
    : 'Supabase 미연결 · 온라인 게임방을 사용하려면 프로젝트 설정이 필요합니다.';
$('game-select').innerHTML = selectOptions(games.map(game => [game.id, game.name]), gameFromUrl?.id);
$('code').value = codeFromUrl;
$('create').disabled = !games.length;
$('create').onclick = () => run(() => enter('create'));
$('join-form').onsubmit = event => {
  event.preventDefault();
  run(() => enter('join', $('code').value));
};

async function openLobby() {
  try {
    backend = await lobbyBackend(mode,{ signal });
    if (games.length) await selectGame();
    if (signal.aborted) return;
    $('entry').hidden = false;
    $('directory').hidden = false;
    const profile = await backend.profile();
    if (signal.aborted) return;
    $('nickname').value ||= profile?.nickname ?? '';
    if (profile && ROOM_CODE.test(codeFromUrl)) {
      try {
        await attach(await backend.snapshot(codeFromUrl));
      } catch (error) {
        if (error.code==='PT410') leaveClosed(); else $('code').focus();
      }
    }
    if (params.get('closed')==='1') {
      history.replaceState(null,'',`?game=${encodeURIComponent(gameFromUrl?.id ?? '')}&mode=${mode}`);
      fail('이 방이 폐쇄되어 대기실로 돌아왔습니다.');
    }
    if (!room) await refreshDirectory();
  } catch (error) {
    if (!signal.aborted) fail(error.message);
  }
}

await openLobby();
