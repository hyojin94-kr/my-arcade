import { describeRules,setHousePreset,setupHouseControls } from './house-settings.js';
import { bindLayout } from './preferences.js';
import { lobbyBackend, readMode, roomLink } from './lobby.js';
import { cleanNickname } from './auth.js';
import { onlineConfigured } from './config.js';
import { games, getGame } from './catalog.js';
import { getAdminSupabase, hasAdminSession, rpc } from './supabase.js';
import { reconcile } from './realtime.js';
import { cleanRoomName, ROOM_CODE } from './lobby-rules.js';
import { clockModes, clockOptions, leaseOptions, roundOptions } from './play-settings.js';
import { LEVELS, npcLevel } from '../games/6nimmt/rules.js';
import { escapeHtml, copyText } from './dom.js';

const $ = id => document.getElementById(id);
bindLayout($('layout-mode'));
const params = new URLSearchParams(location.search);
const mode = readMode(params);
const codeFromUrl = params.get('code')?.toUpperCase() ?? '';
const gameFromUrl = getGame(params.get('game')) ?? games[0];

let backend;
let room;
let stop;
let busy = false;
let connected = false;
let present = null;
let draft = null;
let finishTimer;
let maintainedMatch;
let directoryVersion=0;
let directoryAdmin;
let createMode='normal';
let applyingPreset=false;
const newRules=setupHouseControls($('create-house'),null,()=>{
  if (!applyingPreset) $('room-preset').value='custom';
},{itemsAvailable:true,timed:()=>createMode!=='normal'});
$('room-preset').onchange=()=>{
  const preset=$('room-preset').value;
  createMode=preset==='chaos'?'normal':preset;
  applyingPreset=true;
  setHousePreset($('create-house'),preset);
  applyingPreset=false;
};

const fail = message => {
  $('error').textContent = message;
  $('error').hidden = !message;
};
const options = (items, selected) => items.map(([value, label]) =>
  `<option value="${value}" ${value === selected ? 'selected' : ''}>${label}</option>`).join('');
const numerals = (first, last) => Array.from({ length: last - first + 1 }, (_, i) => [first + i, `${first + i}명`]);
const modeFor = settings=>settings.clockMode ?? (settings.selectionSeconds ? 'timer' : 'normal');

async function refreshDirectory() {
  if (!backend || room) return;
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
        available=await rpc(admin,'arcade_list_rooms',{p_game:game,p_include_private:true});
        if (version!==directoryVersion) return;
        directoryAdmin=admin;
      } catch (error) {
        if (!['42501','PGRST301'].includes(error.code)) throw error;
      }
    }
    available ??= await backend.list(game);
    if (version!==directoryVersion) return;
    status.textContent=available.length ? '최근 활동 순 · 최대 50개' : '현재 표시할 방이 없습니다.';
    results.innerHTML=available.map(entry=>`<li class="directory-room">
      <div><strong>${escapeHtml(entry.roomName ?? '게임방')}</strong>
      <small>${escapeHtml(getGame(entry.game)?.name ?? entry.game)} · ${entry.status==='waiting' ? '대기 중' : '경기 중'}
      · 실제 ${entry.participants}/${entry.humans}명 · NPC ${entry.npcs}명</small>
      <small>${clockModes[entry.clockMode] ?? '일반'} · ${entry.roundCount}라운드 · ${entry.houseRules ? '하우스룰 적용' : '기본 규칙'}</small></div>
      <div class="actions">${entry.joinable ? `<button class="button secondary" type="button" data-join="${escapeHtml(entry.code)}">참가</button>` :  '<span class="muted">참가 불가</span>'}
      ${directoryAdmin ? `<button class="button secondary" type="button" data-close="${escapeHtml(entry.id)}" data-confirm="${escapeHtml(entry.code)}" data-playing="${entry.status==='playing'}">폐쇄</button>` : ''}</div>
    </li>`).join('');
  } catch (error) {
    if (version===directoryVersion) status.textContent=error.message;
  }
}

const controls = () => document.querySelectorAll('button, #entry input, #entry select');

async function run(task) {
  if (busy) return;
  busy = true;
  fail('');
  const disabled = [...controls()].filter(control => !control.disabled);
  disabled.forEach(control => { control.disabled = true; });
  try {
    await task();
  } catch (error) {
    fail(error.message);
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

function renderNpcFields() {
  const { npcs } = draft;
  $('npc-settings').innerHTML = npcs.map((npc, i) => `
    <div class="npc-fields">
      <label class="field">NPC ${i + 1} 이름<input data-name="${i}" maxlength="16" required value="${escapeHtml(npc.name)}"></label>
      <label class="field">난이도<select data-level="${i}">${options(Object.entries(LEVELS), npcLevel(npc.level))}</select></label>
    </div>`).join('');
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
  const playable = members.length === settings.humans && members.every(member => member.ready);
  const invite = roomLink('./lobby.html', room, mode);
  const gameUrl = roomLink(game.path, room, mode);
  root.innerHTML = `
    <div class="room-heading"><div><h2>${escapeHtml(room.roomName ?? game.name)}</h2><p id="room-state" class="muted" role="status"></p></div><strong class="room-code">${code}</strong></div>
    <div class="actions"><button id="invite" class="button secondary" type="button">초대 링크 복사</button></div>
    <input id="invite-fallback" aria-label="초대 링크" readonly value="${escapeHtml(invite.href)}" hidden>
    <p class="muted">${escapeHtml(describeRules(settings.rules))}</p>
    <p class="muted">${clockModes[modeFor(settings)]}${settings.selectionSeconds ? ' · '+settings.selectionSeconds+'초' : ''} · ${settings.roundCount ?? 1}라운드</p>
    <h3>참가자 ${members.length} / ${settings.humans}</h3>
    <ul class="members">
      ${members.map(member => `<li><strong>${escapeHtml(member.name)}${member.id === viewer ? ' (나)' : ''}</strong><span class="${member.ready ? 'ready' : ''}">${member.id === host ? '방장 · ' : ''}${waiting ? member.ready ? '준비 완료' : '준비 전' : '참가'}<span data-presence="${escapeHtml(member.id)}"></span></span></li>`).join('')}
      ${settings.npcs.map(npc => `<li><strong>${escapeHtml(npc.name)}</strong><span>NPC · ${LEVELS[npcLevel(npc.level)]}</span></li>`).join('')}
    </ul>
    ${waiting && isHost ? `
      <form id="room-settings" class="settings stack">
        <h3>좌석 설정</h3>
        <div class="settings-grid">
          <label class="field">실제 플레이어<select id="humans">${options(numerals(Math.max(members.length, 1), 6), (draft ?? settings).humans)}</select></label>
          <label class="field">NPC<select id="npc-count"></select></label>
          <label class="field">경기 라운드 수<select id="round-count">${options(roundOptions.map(n => [n,n+'라운드']), (draft ?? settings).roundCount ?? 1)}</select></label>
          <label class="field">게임 모드<select id="clock-mode">${options(Object.entries(clockModes),modeFor(draft ?? settings))}</select></label>
          <label class="field">카드 · 줄 선택 제한시간<select id="selection-seconds">${options(clockOptions.map(seconds => [seconds, seconds ? seconds+'초' : '시간제한 없음']), (draft ?? settings).selectionSeconds ?? 0)}</select></label>
          <label class="field">재접속 유예시간<select id="reconnect-seconds">${options(leaseOptions.map(seconds => [seconds, seconds+'초']), (draft ?? settings).reconnectSeconds ?? 30)}</select></label>
        </div>
        <label class="lease-option"><input id="replace-missing" type="checkbox" ${(draft ?? settings).replaceMissing ? 'checked' : ''}> 이탈 좌석 NPC 자동 대체</label>
        <div id="npc-settings"></div>
        <details id="settings-house" class="house-controls panel"></details>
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
    const copied = await copyText(invite.href);
    $('invite').textContent = copied ? '링크 복사됨' : '아래 링크를 복사하세요';
    if (!copied) {
      $('invite-fallback').hidden = false;
      $('invite-fallback').select();
    }
  };
  if (waiting) {
    $('ready').onclick = () => command('ready', { ready: !self.ready,protocol:2 });
    $('leave').onclick = () => command('leave');
  }
  if ($('start')) $('start').onclick = () => command('start',{protocol:2});
  if ($('rematch')) $('rematch').onclick = () => command('rematch');
  if ($('room-settings')) bindSettings(settings, members.length);
}

function bindSettings(settings, members) {
  const savedDraft = draft;
  draft ??= structuredClone(settings);
  const changed = () => { if ($('start')) $('start').disabled = true; };
  const updateCounts = count => {
    const minimum = draft.humans === 1 ? 1 : 0;
    draft.npcs = Array.from({ length: Math.max(minimum, Math.min(count, 6 - draft.humans)) }, (_, i) =>
      draft.npcs[i] ?? { name: `NPC ${i + 1}`, level: 'normal' });
    $('npc-count').innerHTML = options(numerals(minimum, 6 - draft.humans), draft.npcs.length);
    renderNpcFields();
  };
  updateCounts(draft.npcs.length);
  draft = savedDraft;
  $('humans').onchange = event => {
    draft ??= structuredClone(settings);
    draft.humans = Math.max(members, Number(event.target.value));
    updateCounts(draft.npcs.length);
    changed();
  };
  $('npc-count').onchange = event => {
    draft ??= structuredClone(settings);
    updateCounts(Number(event.target.value));
    changed();
  };
  $('npc-settings').oninput = event => {
    const { name, level } = event.target.dataset;
    draft ??= structuredClone(settings);
    if (name !== undefined) draft.npcs[Number(name)].name = event.target.value;
    if (level !== undefined) draft.npcs[Number(level)].level = event.target.value;
    changed();
  };
  for (const [id, key] of [['round-count','roundCount'],['reconnect-seconds','reconnectSeconds'],['replace-missing','replaceMissing']]) {
    $(id).onchange = ({target}) => {
      draft ??= structuredClone(settings);
      draft[key] = target.type === 'checkbox' ? target.checked : Number(target.value);
      changed();
    };
  }
  const syncClock=()=>{
    $('clock-mode').value=modeFor(draft ?? settings);
    $('selection-seconds').value=(draft ?? settings).selectionSeconds ?? 0;
    $('selection-seconds').disabled=modeFor(draft ?? settings)==='hardcore';
  };
  $('clock-mode').onchange=({target})=>{
    draft ??= structuredClone(settings);
    draft.clockMode=target.value;
    draft.selectionSeconds=target.value==='hardcore' ? 10 : target.value==='normal' ? 0 : draft.selectionSeconds || 20;
    syncClock();
    $('settings-house').dispatchEvent(new Event('change'));
    changed();
  };
  $('selection-seconds').onchange=({target})=>{
    draft ??= structuredClone(settings);
    draft.selectionSeconds=Number(target.value);
    draft.clockMode=draft.selectionSeconds ? 'timer' : 'normal';
    syncClock();
    $('settings-house').dispatchEvent(new Event('change'));
    changed();
  };
  syncClock();
  setupHouseControls($('settings-house'),(draft ?? settings).rules,rules=>{
    draft ??=structuredClone(settings);
    draft.rules=rules;
    changed();
  },{itemsAvailable:true,timed:()=>modeFor(draft ?? settings)!=='normal'});
  $('room-settings').onsubmit = event => {
    event.preventDefault();
    command('settings', { ...(draft ?? settings),clockMode:modeFor(draft ?? settings) });
  };
}

function maintainFinished(next) {
  if (next.status !== 'finished' || !next.settings.replaceMissing || !next.matchId) {
    clearTimeout(finishTimer);
    finishTimer = undefined;
    maintainedMatch = undefined;
    return;
  }
  if (finishTimer && maintainedMatch === next.matchId) return;
  clearTimeout(finishTimer);
  const delay = maintainedMatch === next.matchId ? next.settings.reconnectSeconds * 500 : 100;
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
  if (room && next.revision < room.revision) return;
  maintainFinished(next);
  if (!room || next.revision !== room.revision) {
    const enteringGame = room?.status === 'waiting' && next.status === 'playing';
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
  stop?.();
  clearTimeout(finishTimer);
  room=null;
  draft=null;
  $('code').value='';
  history.replaceState(null,'',`?game=${gameFromUrl.id}&mode=${mode}`);
  render();
  fail('이 방이 폐쇄되어 대기실로 돌아왔습니다.');
  refreshDirectory();
}

function attach(next) {
  stop?.();
  room = null;
  draft = null;
  connected = false;
  present = null;
  apply(next);
  const refresh = reconcile(() => backend.snapshot(next.code), apply, error => {
    if (error.code==='PT410') leaveClosed(); else fail(error.message);
  }, () => room?.id === next.id);
  stop = backend.watch(next, refresh, (connection, members) => {
    connected = connection;
    present = members;
    renderConnection();
  },leaveClosed);
}

function command(action, payload = {}) {
  run(async () => {
    const next = await backend.command(action, room.code, payload);
    if (next.closed) {
      leaveClosed();
    } else if (action === 'leave') {
      stop?.();
      clearTimeout(finishTimer);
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
  const payload={ game:$('game-select').value,protocol:2 };
  if (action==='create') Object.assign(payload,{
    roomName:cleanRoomName($('room-name').value,nickname),listed:$('room-listed').checked,
    rules:payload.game==='6nimmt' ? newRules() : null,
    clockMode:createMode,selectionSeconds:createMode==='timer' ? 20 : 0,
  });
  await backend.nickname(nickname);
  const next = await backend.command(action, code ?? null, payload);
  history.replaceState(null, '', roomLink('./lobby.html', next, mode));
  attach(next);
}

$('directory-refresh').onclick=()=>run(refreshDirectory);
$('game-select').onchange=refreshDirectory;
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

$('online-link').href = `?game=${gameFromUrl.id}&mode=online`;
$('mock-link').href = `?game=${gameFromUrl.id}&mode=mock`;
$(`${mode}-link`).setAttribute('aria-current', 'page');
$('environment').textContent = mode === 'mock'
  ? (onlineConfigured ? 'Mock 체험 · 같은 브라우저의 새 탭에서만 동기화됩니다.'
    : 'Supabase 미연결 · 같은 브라우저의 새 탭에서 Mock 멀티플레이를 체험할 수 있습니다.')
  : onlineConfigured ? '초대 코드로 친구와 같은 방에 참가하세요.'
    : 'Supabase 미연결 · 온라인 게임방을 사용하려면 프로젝트 설정이 필요합니다.';
$('game-select').innerHTML = options(games.map(game => [game.id, game.name]), gameFromUrl.id);
$('code').value = codeFromUrl;
$('create').onclick = () => run(() => enter('create'));
$('join-form').onsubmit = event => {
  event.preventDefault();
  run(() => enter('join', $('code').value));
};

try {
  backend = await lobbyBackend(mode);
  $('entry').hidden = false;
  $('directory').hidden = false;
  const profile = await backend.profile();
  $('nickname').value ||= profile?.nickname ?? '';
  if (profile && ROOM_CODE.test(codeFromUrl)) {
    try {
      attach(await backend.snapshot(codeFromUrl));
    } catch (error) {
      if (error.code==='PT410') leaveClosed(); else $('code').focus();
    }
  }
  if (params.get('closed')==='1') {
    history.replaceState(null,'',`?game=${gameFromUrl.id}&mode=${mode}`);
    fail('이 방이 폐쇄되어 대기실로 돌아왔습니다.');
  }
  if (!room && !directoryVersion) await refreshDirectory();
} catch (error) {
  fail(error.message);
}
