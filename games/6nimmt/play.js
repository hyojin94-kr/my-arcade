import {
  LEVELS, ROUND_COUNT, bull, rowScore, createMatch, submitCard, submitRow,
  resolve, advanceRound, matchView, rankings,
} from './rules.js';
import { effect } from './effects.js';
import { gameAudio } from '../../shared/audio.js';
import { escapeHtml } from '../../shared/dom.js';
import { lobbyBackend, readMode, roomLink } from '../../shared/lobby.js';
import { ROOM_CODE } from '../../shared/lobby-rules.js';
import { reconcile } from '../../shared/realtime.js';

const $ = id => document.getElementById(id);
const audio = gameAudio(() => $('sound').checked);
const params = new URLSearchParams(location.search);
const code = params.get('code')?.toUpperCase();
const local = !params.has('code');
const colors = ['#9dbfd3', '#d8a5b9', '#e2bc80', '#a0c3ab', '#b9abd4', '#e6a78b'];
const accent = seat => seat === undefined ? '' : `style="--accent:${colors[seat]}"`;
const cardBody = number => `<b>${number}</b><span>🐂 ${bull(number)}</span>`;
const button = (label, action, extra = '') =>
  `<button class="button primary" type="button" data-action="${action}" ${extra}>${label}</button>`;
const wait = ms => new Promise(done => setTimeout(done, ms));

let offlineMatch;
let latest;
let displayed;
let cursor = 0;
let animation = false;
let generation = 0;
let running = false;
let selected = null;
let handed = false;
let refresh;
let channelStop;
let backend;
let revision = -1;

document.addEventListener('pointerdown', () => audio.unlock());
document.addEventListener('keydown', () => audio.unlock());

const errorText = message => {
  $('error').hidden = !message;
  $('error').textContent = message;
};
const info = message => {
  $('connection').hidden = !message;
  $('connection').textContent = message;
};

function setupFields() {
  const previous = new Map([...$('seats').querySelectorAll('.seat')].map(seat => [
    seat.dataset.id, { name: seat.querySelector('input').value, level: seat.querySelector('select')?.value },
  ]));
  const humans = $('mode').value === 'single' ? 1 : 2;
  const seats = Array.from({ length: 6 }, (_, index) => {
    const human = index < humans;
    const number = human ? index + 1 : index - humans + 1;
    const id = `${human ? 'human' : 'npc'}-${number}`;
    const label = `${human ? '플레이어' : 'NPC'} ${number}`;
    const old = previous.get(id);
    const name = escapeHtml(old?.name ?? label);
    const level = old?.level ?? 'normal';
    return `<div class="seat" data-id="${id}">
      <label class="field" for="name-${id}">${label}<input id="name-${id}" maxlength="16" value="${name}"></label>
      ${human ? '' : `<label class="field" for="level-${id}">난이도<select id="level-${id}">
        ${Object.entries(LEVELS).map(([value, text]) => `<option value="${value}" ${value === level ? 'selected' : ''}>${text}</option>`).join('')}
      </select></label>`}
    </div>`;
  });
  $('seats').innerHTML = seats.join('');
}

function resetDisplay() {
  generation++;
  latest = null;
  displayed = null;
  cursor = 0;
  animation = false;
  selected = null;
  handed = false;
  errorText('');
  $('status').hidden = true;
}

function startOffline() {
  audio.unlock();
  resetDisplay();
  const players = [...$('seats').querySelectorAll('.seat')].map(seat => {
    const id = seat.dataset.id;
    const field = seat.querySelector('input');
    return {
      id, name: field.value.trim() || seat.querySelector('label').textContent.trim(),
      level: seat.querySelector('select')?.value ?? 'human',
    };
  });
  offlineMatch = createMatch('local', players, { manual: true });
  $('setup').hidden = true;
  $('game').hidden = false;
  syncOffline();
}

function syncOffline() {
  const { players, round, phase, picks, queue } = offlineMatch;
  const humans = players.filter(player => player.level === 'human');
  let actor = humans[0].id;
  if (phase === 'take') actor = players[queue[0].seat].id;
  if (phase === 'pick' && humans.length === 2) {
    const first = (round - 1) % 2;
    actor = humans[picks[first] === null ? first : 1 - first].id;
  }
  const view = structuredClone(matchView(offlineMatch, actor));
  view.handoff = humans.length > 1 && phase === 'pick' && !handed;
  accept(view);
}

function paint(view, event = null, landed = false) {
  const { players, rows, scores, round, reveal, phase, own, pending, events } = view;
  const owners = new Map(events.slice(0, cursor).map(entry => [entry.card, entry.seat]));
  if (landed) owners.set(event.card, event.seat);
  $('scores').innerHTML = players.map((player, seat) =>
    `<div class="score" ${accent(seat)}>${escapeHtml(player.name)}<b>${scores[seat]}점</b></div>`).join('');
  $('round').textContent = `라운드 ${round} / ${ROUND_COUNT}`;
  const mayTake = phase === 'take' && pending.seat === own?.seat && !running;
  $('board').innerHTML = rows.map((row, index) => `
    <div class="row ${event?.row === index ? event.penalty ? 'penalty' : 'target' : ''}">
      <span class="row-label">${index + 1}줄</span>
      ${row.map(number => `<div class="card ${landed && event.card === number ? 'fresh' : ''}" data-penalty="${bull(number)}" ${accent(owners.get(number))}>${cardBody(number)}</div>`).join('')}
      ${'<div class="empty" aria-hidden="true">·</div>'.repeat(5 - row.length)}
      ${mayTake ? `<button class="button take" type="button" data-action="take" data-row="${index}" aria-label="${index + 1}줄 가져가기, ${rowScore(row)}점">${rowScore(row)}점</button>` : ''}
    </div>`).join('');

  const doneSeats = new Set(events.slice(0, cursor).filter(entry => entry.round === round).map(entry => entry.seat));
  if (landed) doneSeats.add(event.seat);
  $('reveal').hidden = !reveal.length;
  $('reveal').innerHTML = reveal.map(({ card, seat }) => `
    <div class="revealed ${seat === event?.seat ? 'active' : ''} ${doneSeats.has(seat) ? 'done' : ''}" ${accent(seat)}>
      <span>${escapeHtml(players[seat].name)}</span><div class="card" data-penalty="${bull(card)}">${cardBody(card)}</div>
    </div>`).join('');

  const status = $('status');
  status.textContent = event
    ? `${players[event.seat].name} · ${event.card}번 카드 → ${event.row + 1}줄${event.penalty ? ` · 벌점 +${event.penalty}점` : ''}`
    : phase === 'take' ? `${players[pending.seat].name} · ${pending.card}번 카드` : '';
  status.hidden = !status.textContent;
  status.classList.toggle('penalty-text', Boolean(event?.penalty));

  const history = events.slice(0, cursor).filter(entry => entry.round === (events[cursor - 1]?.round ?? round));
  $('log-panel').hidden = !history.length;
  $('log').innerHTML = history.map(entry => `<li>${escapeHtml(players[entry.seat].name)} · ${entry.card}번 → ${entry.row + 1}줄${entry.penalty ? ` (+${entry.penalty}점)` : ''}</li>`).join('');
  paintActions(view);
}

function paintActions(view) {
  const { phase, own, pending, players, scores, picked, handoff } = view;
  const ownName = own ? escapeHtml(players[own.seat].name) : '';
  let content;
  switch (phase) {
    case 'pick':
      if (handoff) {
        content = `<h3 ${accent(own.seat)}>${ownName} 차례</h3><p>기기를 넘겨주세요. 상대방은 화면을 보지 마세요.</p>${button('내 카드 보기', 'hand')}`;
      } else if (own && own.pick === null) {
        content = `<h3>${ownName} · 카드 선택</h3><div class="hand" ${accent(own.seat)}>${own.hand.map(number =>
          `<button type="button" class="card ${selected === number ? 'selected' : ''}" data-action="select" data-card="${number}" data-penalty="${bull(number)}" aria-pressed="${selected === number}" aria-label="${number}번 카드, 벌점 ${bull(number)}점">${cardBody(number)}</button>`).join('')}</div>
          ${button('선택 확정', 'pick', 'id="confirm-pick"' + (selected === null || running ? ' disabled' : ''))}`;
      } else {
        const waiting = players.filter((player, seat) => !picked[seat]).map(player => escapeHtml(player.name)).join(', ');
        content = `<h3>선택 완료</h3><p>${waiting}님의 카드 선택을 기다리고 있습니다.</p>`;
      }
      break;
    case 'reveal':
      content = `<h3>동시 공개</h3><p>작은 숫자부터 차례대로 배치합니다.</p>${button('작은 카드부터 배치', 'resolve')}`;
      break;
    case 'placing':
      content = '<p>카드를 순서대로 배치하고 있습니다…</p>';
      break;
    case 'take':
      content = pending.seat === own?.seat
        ? '<h3>가져갈 줄을 선택하세요</h3><p>모든 줄 끝보다 작은 카드입니다. 테이블에서 벌점 버튼을 누르세요.</p>'
        : `<p>${escapeHtml(players[pending.seat].name)}님의 줄 선택을 기다리고 있습니다.</p>`;
      break;
    case 'next':
      content = `<h3>라운드 종료</h3>${button('다음 라운드', 'next')}`;
      break;
    case 'end': {
      const places = rankings(players, scores);
      const winners = places.filter(place => place.rank === 1).map(place => escapeHtml(place.name)).join(' · ');
      content = `<h2>${winners} 승리! 🎉</h2><p>10라운드 완료</p><ol>${places.map(place =>
        `<li value="${place.rank}">${escapeHtml(place.name)} · ${place.score}점</li>`).join('')}</ol>
        ${local ? button('한 판 더', 'again') : '<a class="button primary" id="results-lobby">대기실에서 재대결</a>'}`;
      break;
    }
  }
  $('action').innerHTML = content;
  if ($('results-lobby')) $('results-lobby').href = $('lobby-link').href;
}

async function accept(view) {
  if (latest && latest.id !== view.id) resetDisplay();
  if (!latest) {
    latest = displayed = view;
    cursor = view.events.length;
    paint(view);
    return;
  }
  const old = latest;
  latest = view;
  if (animation) return;
  if (old.phase === 'pick' && view.phase === 'reveal') audio.play('reveal');
  if (cursor === view.events.length) {
    displayed = view;
    paint(view);
    return;
  }

  animation = true;
  const renderGeneration = generation;
  let lastRound = old.reveal.length ? old.round : -1;
  while (cursor < latest.events.length) {
    const event = latest.events[cursor];
    if (lastRound !== event.round) audio.play('reveal');
    lastRound = event.round;
    const ms = matchMedia('(prefers-reduced-motion: reduce)').matches ? 80 : Number($('speed').value);
    const stage = {
      ...latest, phase: 'placing', round: event.round, reveal: event.reveal,
      rows: displayed.rows, scores: displayed.scores,
    };
    paint(stage, event);
    if (event.penalty) {
      effect($('board').children[event.row], event, false);
      audio.play('boom');
    }
    await wait(ms * .55);
    if (renderGeneration !== generation) return;
    displayed = { ...stage, rows: event.rows, scores: event.scores };
    paint(displayed, event, true);
    effect($('board').children[event.row], event, true);
    audio.play('place');
    cursor++;
    await wait(ms * .45);
    if (renderGeneration !== generation) return;
  }
  animation = false;
  displayed = latest;
  paint(latest);
  if (latest.phase === 'end') audio.play('win');
}

async function perform(event) {
  const control = event.target.closest('[data-action]');
  if (!control || control.disabled || !latest || animation || running) return;
  const action = control.dataset.action;
  errorText('');
  if (action === 'hand') {
    handed = true;
    syncOffline();
    $('action').querySelector('.card')?.focus();
    return;
  }
  if (action === 'select') {
    selected = Number(control.dataset.card);
    for (const card of $('action').querySelectorAll('[data-card]')) {
      const active = control === card;
      card.classList.toggle('selected', active);
      card.setAttribute('aria-pressed', String(active));
    }
    $('confirm-pick').disabled = false;
    return;
  }
  if (action === 'again') {
    startOffline();
    return;
  }
  const { round, own } = latest;
  const player = latest.players[own.seat].id;
  const row = Number(control.dataset.row);
  const card = selected;
  const seq = latest.events.length;

  if (local) {
    selected = null;
    handed = false;
    if (action === 'pick') submitCard(offlineMatch, player, round, card);
    if (action === 'take') submitRow(offlineMatch, player, round, seq, row);
    if (action === 'resolve') resolve(offlineMatch);
    if (action === 'next') advanceRound(offlineMatch);
    syncOffline();
    return;
  }

  running = true;
  control.disabled = true;
  try {
    await backend.command(action, code, { matchId: latest.id, round, seq, row: Number.isFinite(row) ? row : null, card });
    selected = null;
  } catch (error) {
    errorText(error.message);
  } finally {
    running = false;
    control.disabled = false;
    await refresh();
  }
}

$('action').addEventListener('click', perform);
$('board').addEventListener('click', perform);
$('mode').addEventListener('change', setupFields);
$('setup-form').addEventListener('submit', event => { event.preventDefault(); startOffline(); });
$('reset').addEventListener('click', () => {
  if (confirm('새 게임을 설정할까요? 현재 게임은 종료됩니다.')) {
    resetDisplay();
    $('game').hidden = true;
    $('setup').hidden = false;
  }
});

if (local) {
  setupFields();
  $('setup').hidden = false;
} else {
  $('reset').hidden = true;
  const mode = readMode(params);
  const waitingRoom = roomLink('../../lobby.html', { code, game: '6nimmt' }, mode);
  $('lobby-link').href = waitingRoom;
  try {
    if (!ROOM_CODE.test(code)) throw new Error('초대 코드가 올바르지 않습니다.');
    backend = await lobbyBackend(mode);
    if (!await backend.profile()) throw new Error('대기실에서 먼저 방에 참가하세요.');
    const apply = room => {
      if (room.game !== '6nimmt') {
        errorText('이 방은 다른 게임에 속합니다.');
        return;
      }
      if (!room.match) {
        location.replace(waitingRoom);
        return;
      }
      if (room.revision < revision) return;
      if (room.revision === revision) {
        if (!animation && !running) paint(latest);
        return;
      }
      revision = room.revision;
      $('game').hidden = false;
      if (!latest || latest.id !== room.match.id || latest.round !== room.match.round) selected = null;
      accept(room.match);
    };
    const current = await backend.snapshot(code, true);
    apply(current);
    refresh = reconcile(() => backend.snapshot(code, true), apply, error => errorText(error.message));
    channelStop = backend.watch(current, refresh, connected => info(mode === 'mock' ? 'Mock 온라인 경기' :
      connected ? '온라인 · 실시간 연결됨' : '실시간 연결을 다시 기다리는 중입니다.'));
    window.addEventListener('pagehide', event => { if (!event.persisted) channelStop(); });
  } catch (error) {
    errorText(error.message);
  }
}
