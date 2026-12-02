import { applyItem } from './items.js';
import { bindItemPanel } from './item-controls.js?v=2.2';
import { bindItemPresentation } from './item-presentation.js?v=2.1.1';
import { setHousePreset,setupHouseControls } from './house-settings.js';
import { effect } from './effects.js';
import { bindRoundBanner, penaltyOutcomes } from './cinematic.js';
import { bindGameReactions } from './game-reactions.js';
import { awards, scoreTable, turnLabel } from './standings.js';
import { cardAdvice } from './strategy.js';
import { bindLayout, bindPreference } from '../../shared/player-preferences.js';
import { bindAppearance } from './skin.js?v=2.2';
import { cinematicPreferences, gamePreferences, setGamePreference } from './preferences.js?v=2.1';
import {
  LEVELS, npcLevel, ROUND_COUNT, bull, rowScore, dealNumber, turnNumber, createMatch, submitCard, submitRow,
  resolve, advanceRound, startNextDeal, matchView,
} from './rules.js';
import { accent, createPresenter } from './presentation.js?v=2.1';
import { cardAppearance, cardBody, cardRecord } from './card-appearance.js';
import { pointsForDeal } from './variants.js';
import { autoInput, dealRows, latestReplay, penaltyHistory } from './match-events.js';
import { animationSpeed, clockOptions, phaseKey, roundOptions } from './play-settings.js';
import { sixNimmtAudio } from './audio.js?v=2.1';
import { createPageScope } from '../../shared/page-scope.js';
import { escapeHtml } from '../../shared/dom.js';
import { lobbyBackend, readMode, roomLink } from '../../shared/lobby.js';
import { ROOM_CODE } from '../../shared/room-rules.js';
import { reconcile } from '../../shared/realtime.js';

const $ = id => document.getElementById(id);
const { signal, dispose } = createPageScope();
const listener = { signal };
bindAppearance({skin:$('skin'),font:$('card-font')},signal);
const gamePrefs = { read:gamePreferences, write:setGamePreference, signal };
let applyingLocalPreset=false;
const localRules=setupHouseControls($('local-house'),null,()=>{
  if (!applyingLocalPreset) $('local-preset').value='custom';
},{itemsAvailable:true,timed:()=>Number($('local-time').value)>0});
let visual = cinematicPreferences();
const audio = sixNimmtAudio(() => $('sound').checked, () => visual);
const quality = () => visual.quality;
const graphics = $('graphics-quality');
graphics.value = quality();
document.documentElement.dataset.quality = quality();
graphics.addEventListener('change',() => {
  setGamePreference('quality',graphics.value);
  visual=cinematicPreferences();
  document.documentElement.dataset.quality=quality();
},listener);
for (const field of ['ui','card','fx']) {
  const key=field+'Volume';
  const input=$(key);
  input.value=visual[field];
  input.addEventListener('input',() => {
    setGamePreference(key,Number(input.value));
    visual=cinematicPreferences();
  },listener);
}
$('sound').addEventListener('change',() => {
  if ($('sound').checked) audio.unlock();
  else audio.silence();
},listener);
const params = new URLSearchParams(location.search);
const code = params.get('code')?.toUpperCase();
const local = !params.has('code');
const button = (label, action, extra = '') =>
  `<button class="button primary" type="button" data-action="${action}" ${extra}>${label}</button>`;
const gameMode=()=>local ? $('local-clock-mode').value : roomSettings?.clockMode;
const speed=()=>animationSpeed(gameMode(),Number($('speed').value));
const realtimeClock=()=>!local && ['timer','hardcore'].includes(gameMode());

function syncSpeed() {
  const locked=['timer','hardcore'].includes(gameMode());
  if (locked) $('speed').value=String(speed());
  else if ($('speed').disabled) $('speed').value=String(gamePreferences().speed);
  $('speed').disabled=locked;
  $('fixed-speed').hidden=!locked;
  if (locked) $('fixed-speed').textContent=gameMode()==='hardcore' ? '하드코어 · 빠른 속도' : '타이머 · 보통 속도';
}
const dialog = $('replay-dialog');
const tools = $('game-tools');
$('open-tools').onclick = $('compact-tools').onclick = () => tools.showModal();
bindPreference('speed','speed',undefined,gamePrefs);
bindPreference('sound','sound',undefined,listener);
bindPreference('show-reactions','reactions',undefined,listener);
const gameReactions = bindGameReactions({
  panel:$('reaction-panel'), buttons:$('reaction-buttons'), status:$('reaction-status'),
  scores:$('scores'), enabled:$('show-reactions'), signal,
});
const reactionToggle = $('reaction-toggle');
reactionToggle.onclick = () => {
  const expanded = reactionToggle.getAttribute('aria-expanded') === 'true';
  reactionToggle.setAttribute('aria-expanded', String(!expanded));
};
bindPreference('predict','prediction',() => { if (latest && !rendering) drawGuide(latest,cursor); },gamePrefs);
const liveAudio = { play: kind => { if (!dialog.open) audio.play(kind); } };
const roundBanner = bindRoundBanner($('round-banner'),$('board'),$('action'),liveAudio);
const presenter = createPresenter({
  scores:$('scores'),board:$('board'),reveal:$('reveal'),layer:document.body,audio:liveAudio,speed,quality,
  onOutcome(event,results) { for (const result of results) itemPresentation.outcome(event.seat,result,event.row); },
});
const replayPresenter = createPresenter({ scores: $('replay-scores'), board: $('replay-board'), reveal: $('replay-cards'), layer: dialog, audio, speed, quality });
$('local-rounds').innerHTML = roundOptions.map(value=>`<option value="${value}">${value}라운드</option>`).join('');
$('local-time').innerHTML = clockOptions.map(value => `<option value="${value}">${value ? value+'초' : '시간제한 없음'}</option>`).join('');


let offlineMatch;
let latest;
let displayed;
let cursor = 0;
let rendering;
let liveControlKey;
let replay;
let disclosedRound = 0;
let localClock;
let localTimer;
let viewerSeat;
let serverClock;
let roomSettings;
let present;
let pulseTimer;
let pulseRunning = false;
let withdrawing = false;
let running = false;
let selected = null;
let handed = false;
let refresh;
let channelStop;
let backend;
let revision = -1;
let scene, clockCue;
const itemPresentation = bindItemPresentation({
  game:$('game'), board:$('board'), scores:$('scores'), feed:$('item-announcements'),
  history:$('item-history'), audio:liveAudio, quality,
});
const items=bindItemPanel(async request=>{
  if (!latest?.own || inputLocked()) throw new Error('제한시간이 종료되었습니다.');
  if (local) {
    applyItem(offlineMatch,latest.own.seat,{...request,turn:latest.round});
    selected=null;
    syncOffline();
  } else {
    const reply=await backend.command('item',code,{...request,round:latest.round,matchId:latest.id});
    if (reply.rejected) throw new Error(reply.rejected);
    selected=null;
    await refresh();
  }
},() => {
  if (inputLocked()) return '선택 제한시간이 종료됐습니다.';
  if (running) return '카드 입력을 처리하고 있습니다.';
  return rendering && !canPickThroughMotion() ? '카드 배치가 끝나면 사용할 수 있습니다.' : '';
});
$('game').addEventListener('click',items.aim,listener);
const delta=points=>points>0 ? '+'+points : String(points);

document.addEventListener('pointerdown', () => audio.unlock(),listener);
document.addEventListener('keydown', () => audio.unlock(),listener);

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
    const level=npcLevel(old?.level);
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
  stopCosmetics();
  offlineMatch = undefined;
  rendering?.abort();
  rendering = undefined;
  if (dialog.open) dialog.close();
  latest = null;
  displayed = null;
  cursor = 0;
  itemPresentation.reset();
  roundBanner.clear();
  scene = clockCue = undefined;
  items.render(null);
  disclosedRound = 0;
  clearTimeout(localTimer);
  localClock = undefined;
  viewerSeat = undefined;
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
  offlineMatch = createMatch('local', players, { manual:true, totalRounds:Number($('local-rounds').value), rules:localRules(),timed:Number($('local-time').value)>0 });
  syncSpeed();
  $('setup').hidden = true;
  $('game').hidden = false;
  $('reset').hidden = false;
  window.scrollTo({top:0,behavior:'instant'});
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
  if (phase === 'pick' || phase === 'take') viewerSeat = view.own.seat;
  view.viewerSeat = viewerSeat;
  view.handoff = humans.length > 1 && phase === 'pick' && !handed;
  accept(view);
}

function updateStatus(view, event) {
  const status = $('status');
  status.textContent = event
    ? `${view.players[event.seat].name} · ${event.card}번 카드 → ${event.row + 1}줄${event.penalty ? ` · 벌점 ${delta(event.penalty)}점` : ''}`
    : view.phase === 'take' ? `${view.players[view.pending.seat].name} · ${view.pending.card}번 카드` : '';
  status.hidden = !status.textContent;
  status.classList.toggle('penalty-text', Boolean(event?.penalty));
}

function drawGuide(view, count) {
  const guide = $('player-guide');
  const board = $('board');
  board.querySelector('.prediction-slot')?.classList.remove('prediction-slot');
  board.querySelector('.prediction-ghost')?.remove();
  const advice= !$('game').classList.contains('blind-table') && view && cardAdvice(view,count,selected);
  guide.hidden = !advice || (advice.rank == null && !$('predict').checked);
  if (guide.hidden) return;
  const order = advice.rank == null ? '' : `<strong>내 카드 ${advice.card}번 · ${advice.rank}/${advice.total}번째</strong>`;
  const rank = advice.remaining == null ? '' : `<span>${advice.remaining}장 남음</span>`;
  let forecast = '';
  if (advice.landed != null) {
    forecast = `<span>내 카드가 ${advice.landed+1}번 줄에 놓였습니다.</span>`;
  } else if ($('predict').checked) {
    if (advice.waiting) forecast = '<span>선행 카드의 줄 선택 후 갱신</span>';
    else if (advice.forced) forecast = '<span class="forced-forecast">현재 보드 기준 · 강제 줄 선택 예상</span>';
    else {
      forecast = `<span>현재 보드 기준 · ${advice.card}번 → ${advice.row+1}번 줄${advice.penalty ? ` · ${advice.penalty}점 위험` : ''}</span>`;
      const slot = board.children[advice.row]?.querySelector(`[data-slot="${advice.slot}"]`);
      if ($('game').classList.contains('motion-input')) {
        guide.innerHTML=forecast;
        return;
      }
      slot?.classList.add('prediction-slot');
      if (slot?.classList.contains('empty')) slot.innerHTML = `<small class="prediction-ghost" aria-hidden="true">${advice.card}</small>`;
    }
  }
  guide.innerHTML = order + rank + forecast;
}

function paintScene(view) {
  const deal=dealNumber(view.round);
  const stage=view.phase==='end' ? 'win' : view.phase==='round-end' ? 'round'
    : !view.handoff && view.phase==='pick' && turnNumber(view.round)===1 ? 'deal' : '';
  if (!stage || scene===stage+deal) return;
  scene=stage+deal;
  const text=stage==='win'?'황소남작 시상식':stage==='round'?deal+'라운드 정산':deal+'라운드 · 카드 분배';
  roundBanner.show(text,stage);
  const winner=$('action').querySelector('.place-1');
  if (stage==='win' && winner) effect(winner,{penalty:0},true,{signal:vfxScope.signal,quality:quality(),intensity:'extreme',target:winner});
}

let vfxScope = new AbortController();
function stopCosmetics() {
  roundBanner.clear();
  itemPresentation.stop();
  audio.silence();
  vfxScope.abort();
  vfxScope=new AbortController();
}

function renderItems(view) {
  const granted=items.render(view);
  if (granted && !document.hidden) {
    liveAudio.play('grant');
    if (quality()!=='low' && !matchMedia('(prefers-reduced-motion: reduce)').matches) {
      const motion=$('item-inventory').animate?.([
        {filter:'brightness(1.65)',transform:'translateY(2px)'},
        {filter:'none',transform:'none'},
      ],{duration:500,easing:'ease-out'});
      const stop=()=>motion?.cancel();
      const active=vfxScope.signal;
      active.addEventListener('abort',stop,{once:true});
      motion?.finished.catch(()=>{}).finally(()=>active.removeEventListener('abort',stop));
    }
  }
}

function paint(view) {
  liveControlKey=undefined;
  $('game').classList.remove('motion-input');
  $('round').textContent = turnLabel(view);
  presenter.draw({ ...view, present }, cursor, {
    allowTake: view.phase === 'take' && view.pending.seat === view.own?.seat && !view.substitutes?.[view.own.seat] && !running,
  });
  paintMask();
  drawGuide(view,cursor);
  updateStatus(view);
  renderItems(view);
  itemPresentation.decorate(view);
  const dealPoints = new Map();
  const record = (card,round) => {
    const deal = dealNumber(round)-1;
    if (!dealPoints.has(deal)) dealPoints.set(deal,pointsForDeal(view,deal));
    return cardRecord(card,dealPoints.get(deal)?.[card] ?? bull(card),view.rules?.penaltyMax);
  };
  const history = view.events.slice(0, cursor).filter(entry => entry.round === (view.events[cursor - 1]?.round ?? view.round));
  $('log-panel').hidden = !history.length;
  $('log-panel').toggleAttribute('data-has-history',Boolean(history.length));
  $('log').innerHTML = history.map(entry => `<li>${escapeHtml(view.players[entry.seat].name)} · ${record(entry.card,entry.round)} → ${entry.row + 1}줄${entry.penalty ? ` (${delta(entry.penalty)}점)` : ''}</li>`).join('');
  const penalties = penaltyHistory(view, cursor);
  $('penalty-panel').hidden = !penalties.length;
  $('penalty-panel').toggleAttribute('data-has-history',Boolean(penalties.length));
  $('penalty-log').innerHTML = penalties.map(entry => `<li><strong>라운드 ${dealNumber(entry.round)} · 턴 ${turnNumber(entry.round)} · ${escapeHtml(view.players[entry.seat].name)}</strong>
    <div>${record(entry.card,entry.round)} → ${entry.row + 1}번 줄 · ${delta(entry.penalty)}점 (누적 ${entry.total}점)</div>
    ${entry.modifiers ? `<div>기본 ${entry.base}점${penaltyOutcomes(entry).map(result=>' · '+result.text).join('')}</div>` : ''}
    <div class="muted">${entry.cause === 'forced' ? '강제 줄 선택' : entry.cause === 'sixth' ? '여섯 번째 카드 배치' : entry.cause==='overflow' ? '줄 용량 초과' : '이전 기록'} · 가져간 카드 ${entry.taken?.map(card=>record(card,entry.round)).join(' ') ?? '기록 없음'}</div></li>`).join('');
  const completed = Math.floor(cursor/(view.players.length * ROUND_COUNT));
  $('round-log').hidden = !completed;
  $('round-tables').innerHTML = Array.from({length:completed},(_,index)=>scoreTable(view,index+1)).join('');
  $('replay').disabled = !latestReplay(view,cursor);
  paintActions(view);
  paintScene(view);
  startLocalClock(view);
  paintClock();
}

function startLocalClock(view) {
  if (!local) return;
  const seconds = Number($('local-time').value);
  const key = !view.handoff && ['pick','take'].includes(view.phase) && seconds ? `${phaseKey(view)}:${view.own.seat}` : null;
  if (key === localClock?.key) return;
  clearTimeout(localTimer);
  localClock = undefined;
  if (!key) return;
  localClock = { key, opensAt: Date.now(), deadline: Date.now() + seconds * 1000 };
  localTimer = setTimeout(() => {
    if (localClock?.key !== key || !latest || rendering) return;
    selected = null;
    handed = false;
    autoInput(offlineMatch,view.own.seat);
    if (offlineMatch.phase === 'reveal') resolve(offlineMatch);
    syncOffline();
  }, seconds * 1000);
}

const serverNow = () => serverClock ? serverClock.now + performance.now() - serverClock.observed : Date.now();

function inputLocked() {
  const clock = local ? localClock : latest;
  const now = local ? Date.now() : serverNow();
  const deadline=local ? clock?.deadline : clock?.ownDeadline ?? clock?.deadline;
  return deadline!=null && now>=deadline;
}

function paintMask() {
  const now = local ? Date.now() : serverNow();
  const remaining = latest?.phase==='pick' && latest.blackoutAt!=null ? Math.ceil((latest.blackoutAt-now)/1000) : null;
  const blind = remaining !== null && remaining<=0;
  const notice = $('blind-notice');
  const text = blind ? '암막 · 공개 때까지 테이블 정보 숨김' : remaining!==null ? '암막 적용까지 '+remaining+'초' : '';
  if (notice.textContent !== text) notice.textContent=text;
  notice.hidden=!text;
  const changed=$('game').classList.contains('blind-table')!==blind;
  if (!changed) return;
  $('game').classList.toggle('blind-table',blind);
  $('game-tools').classList.toggle('blind-table',blind);
  $('board').toggleAttribute('inert',blind);
  $('board').setAttribute('aria-label',blind?'암막이 적용된 테이블':'카드 테이블');
  if (blind && dialog.open) dialog.close();
  drawGuide(latest,cursor);
}

function paintClock() {
  paintMask();
  if (!local && !realtimeClock() && rendering && latest?.deadline != null && serverNow() >= latest.opensAt) {
    // A delayed animation yields to an already open server input window.
    settle();
    return;
  }
  const clock = local ? localClock : latest;
  const visible = clock?.deadline != null && ['pick','take','round-end'].includes(latest?.phase) && (!rendering || canPickThroughMotion());
  $('countdown').hidden = !visible;
  if (visible) {
    const now = local ? Date.now() : serverNow();
    const deadline=local ? clock.deadline : clock.ownDeadline ?? clock.deadline;
    const left=Math.max(0,deadline-Math.max(now,clock.opensAt));
    const seconds = Math.ceil(left/1000);
    $('remaining').textContent = latest.phase === 'round-end' ? `전환까지 ${seconds}초`
      : now < clock.opensAt ? `선택 가능 · 제한시간 ${seconds}초` : `남은 시간 ${seconds}초`;
    $('clock-bar').max=deadline-clock.opensAt;
    $('clock-bar').value = left;
    $('countdown').classList.toggle('urgent', now >= clock.opensAt && left <= 5000);
    const stolen = latest.phase==='pick' && latest.effects?.some(effect=>effect.key==='steal' && effect.target===latest.own?.seat);
    $('countdown').toggleAttribute('data-time-stolen',stolen);
    if (latest.phase!=='round-end' && !latest.own?.pick && now>=clock.opensAt && seconds>0 && seconds<=3) {
      const key=phaseKey(latest)+':'+seconds;
      if (clockCue!==key) {
        clockCue=key;
        liveAudio.play('clock');
      }
    }
  }
  items.tick();
  const pick = $('confirm-pick');
  if (pick) pick.disabled = selected === null || running || inputLocked();
  for (const button of $('game').querySelectorAll('[data-action="take"]')) button.disabled = running || inputLocked();
}

function schedulePulse(backoff = 0) {
  clearTimeout(pulseTimer);
  if (signal.aborted || local || !latest || withdrawing || pulseRunning) return;
  const { deadline, ownLease, nextLease, opensAt, phase, pending, picked, substitutes } = latest;
  const now = serverNow();
  const dates = [];
  if (roomSettings?.replaceMissing) {
    dates.push(ownLease == null ? now : ownLease - roomSettings.reconnectSeconds * 500);
    if (nextLease != null) dates.push(nextLease);
    const substituteCanAct = phase === 'pick' && substitutes?.some((value,seat) => value && !picked[seat])
      || phase === 'take' && substitutes?.[pending.seat];
    if (substituteCanAct) dates.push(opensAt ?? now);
  }
  if (deadline!=null) dates.push(latest.nextInputDeadline ?? deadline);
  if (dates.length) pulseTimer = setTimeout(pulse, Math.max(backoff,100,Math.min(...dates)-now+60));
}

async function pulse() {
  if (signal.aborted || !latest || withdrawing || pulseRunning) return;
  pulseRunning = true;
  let backoff = 0;
  try {
    const next = await backend.command('pulse',code,{ matchId:latest.id, revision });
    if (!signal.aborted) apply(next);
  } catch {
    backoff = 2500;
  } finally {
    pulseRunning = false;
    schedulePulse(backoff);
  }
}

const phaseLabels = {
  pick:'카드 선택', reveal:'카드 공개', placing:'카드 배치', take:'줄 선택',
  next:'턴 종료', 'round-end':'라운드 결과', end:'경기 결과',
};

function paintPhase(phase) {
  $('game').dataset.phase = phase;
  $('phase-status').textContent = phaseLabels[phase];
}

function paintActions(view) {
  const { phase, own, pending, players, picked, handoff } = view;
  paintPhase(phase);
  const ownName = own ? escapeHtml(players[own.seat].name) : '';
  let content;
  switch (phase) {
    case 'pick':
      if (handoff) {
        content = `<h3 ${accent(own.seat)}>${ownName} 차례</h3><p>기기를 넘겨주세요. 상대방은 화면을 보지 마세요.</p>${button('내 카드 보기', 'hand')}`;
      } else if (own && view.substitutes?.[own.seat]) {
        content = '<p>서버에서 좌석 복구를 기다리고 있습니다.</p>';
      } else if (own && own.pick === null) {
        content = `<h3>${ownName} · 카드 선택</h3><div class="hand" ${accent(own.seat)}>${own.hand.map(number => {
          const points=view.penalties?.[number] ?? bull(number);
          return `<button type="button" class="card ${selected === number ? 'selected' : ''}" data-own="true" data-action="select" data-card="${number}" ${cardAppearance(number,points,view.rules?.penaltyMax)} aria-pressed="${selected === number}" aria-label="${number}번 카드, 벌점 ${points}점">${cardBody(number,points)}</button>`;
        }).join('')}</div>
          ${button('선택 확정', 'pick', 'id="confirm-pick"' + (selected === null || running ? ' disabled' : ''))}`;
      } else {
        const waiting = players.filter((player, seat) => !picked[seat]).map(player => escapeHtml(player.name)).join(', ');
        content = `<h3>선택 완료</h3><p>${waiting}님의 카드 선택을 기다리고 있습니다.</p>`;
      }
      break;
    case 'reveal':
      content = '<p>카드를 공개하고 있습니다…</p>';
      break;
    case 'placing':
      content = '<p class="phase-note">카드를 순서대로 배치하고 있습니다…</p>';
      break;
    case 'take':
      content = pending.seat === own?.seat && !view.substitutes?.[own?.seat]
        ? `<h3 class="take-on-board">가져갈 줄을 선택하세요</h3><p class="take-on-board">모든 줄 끝보다 작은 카드입니다. 테이블에서 벌점 버튼을 누르세요.</p>
          <div class="row-choices" style="--board-rows:${view.rows.length}" role="group" aria-label="가져갈 줄 선택">${view.rows.map((row,index) => button(`${index+1}줄 · ${rowScore(row,view.penalties)}점`,'take',`data-row="${index}"`)).join('')}</div>`
        : `<p class="take-wait">${escapeHtml(players[pending.seat].name)}님의 줄 선택을 기다리고 있습니다.</p>`;
      break;
    case 'next':
      content = `<h3>턴 종료</h3>${button('다음 턴', 'next')}`;
      break;
    case 'round-end': {
      const ready = !local && view.roundReady?.[own?.seat];
      content = `<h3>라운드 ${dealNumber(view.round)} 종료</h3>
        ${button(ready ? '준비 완료' : '다음 라운드 시작','round-ready',(ready || view.substitutes?.[own?.seat]) ? 'disabled' : '')}
        ${scoreTable(view,dealNumber(view.round))}`;
      break;
    }
    case 'end':
      content = awards(view) + `<div class="actions">
        ${local ? button('한 판 더','again') + '<a class="button secondary" href="../../lobby.html?game=6nimmt">대기실</a>' : '<a class="button primary" id="results-lobby">대기실에서 재대결</a>'}
        <a class="button secondary" href="../../">포털로 돌아가기</a>
        </div>`;
      break;
  }
  $('action').innerHTML = content;
  if ($('results-lobby')) $('results-lobby').href = $('lobby-link').href;
}

function canPickThroughMotion() {
  return realtimeClock() && rendering && latest?.phase==='pick';
}

function showTurnDuringMotion() {
  const active=Boolean(canPickThroughMotion());
  $('game').classList.toggle('motion-input',active);
  if (!active) {
    liveControlKey=undefined;
    return false;
  }
  const key=`${latest.round}:${latest.own?.pick}:${latest.picked.join(',')}:${latest.substitutes ?? ''}`;
  if (key!==liveControlKey) {
    liveControlKey=key;
    $('round').textContent=turnLabel(latest);
    paintActions(latest);
    drawGuide(latest,cursor);
  }
  paintClock();
  return true;
}

async function accept(view) {
  if (latest && latest.id !== view.id) resetDisplay();
  if (!latest) {
    latest = displayed = view;
    cursor = view.events.length;
    if (view.reveal.length) disclosedRound = view.round;
    if (!local && view.events.length) {
      const stage=view.phase==='end'?'win':view.phase==='round-end'?'round':'deal';
      scene=stage+dealNumber(view.round);
    }
    paint(view);
    itemPresentation.update(view,{initial:!local});
    return;
  }
  latest = view;
  itemPresentation.update(view);
  if (realtimeClock() && view.phase==='take' && view.pending.seat===view.own?.seat) {
    settle();
    return;
  }
  if (rendering) {
    showTurnDuringMotion();
    renderItems(view);
    return;
  }
  if (document.hidden) {
    settle();
    return;
  }
  const controller = new AbortController();
  const { signal } = controller;
  while (!signal.aborted) {
    const event = latest.events[cursor];
    const round = event?.round ?? latest.round;
    const reveal = event?.reveal ?? latest.reveal;
    if (!event && (!reveal.length || round === disclosedRound)) break;
    rendering = controller;
    const newDeck = event && turnNumber(round) === 1 && latest.events[cursor-1]?.round !== round;
    const stage = { ...latest, present, phase:'placing', round, reveal,
      rows:newDeck ? dealRows(latest,round) ?? displayed.rows : displayed.rows, scores:displayed.scores,
      penalties:pointsForDeal(latest,dealNumber(round)-1) };
    if (realtimeClock() && latest.round-round>1) { settle(); return; }
    if (!showTurnDuringMotion()) {
      $('round').textContent = turnLabel(stage);
      $('countdown').hidden = true;
      paintActions(stage);
    }
    if (round !== disclosedRound && (gameMode() ?? (roomSettings?.selectionSeconds ? 'timer' : 'normal'))==='normal') {
      const announced = itemPresentation.waitForCasts(round,signal);
      if (announced) await announced;
      if (signal.aborted) return;
    }
    presenter.draw(stage,cursor);
    itemPresentation.decorate(latest);
    if (round !== disclosedRound) {
      if (!canPickThroughMotion()) {
        drawGuide(null,cursor);
        paintPhase('reveal');
      }
      disclosedRound = round;
      await presenter.disclose(stage,cursor,signal);
      if (signal.aborted) return;
      if (!canPickThroughMotion()) paintPhase('placing');
    }
    if (!canPickThroughMotion()) drawGuide(stage,cursor);
    if (!event) continue;
    updateStatus(stage,event);
    await presenter.place(stage,event,cursor,signal);
    if (signal.aborted) return;
    itemPresentation.decorate(latest);
    cursor++;
    displayed = { ...stage, rows:event.rows, scores:event.scores };
    if (!canPickThroughMotion()) drawGuide(displayed,cursor);
  }
  rendering = undefined;
  displayed = latest;
  paint(latest);
}

function settle() {
  if (!latest) return;
  rendering?.abort();
  rendering = undefined;
  cursor = latest.events.length;
  disclosedRound = latest.reveal.length ? latest.round : 0;
  displayed = latest;
  paint(latest);
}

$('replay').onclick = async () => {
  if (!latest || dialog.open || $('game').classList.contains('blind-table')) return;
  let frame = latestReplay(latest,cursor);
  if (!frame) return;
  const { signal } = replay = new AbortController();
  $('replay-title').textContent = `${dealNumber(frame.round)}라운드 ${turnNumber(frame.round)}턴 다시보기`;
  $('replay-status').textContent = '카드 공개 및 정렬';
  if (tools.open) tools.close();
  dialog.showModal();
  replayPresenter.draw(frame,frame.start,{showState:false});
  await replayPresenter.disclose(frame,frame.start,signal);
  for (let index = frame.start; index < frame.events.length && !signal.aborted; index++) {
    const event = frame.events[index];
    $('replay-status').textContent = `${frame.players[event.seat].name} · ${event.card}번 → ${event.row + 1}줄${event.penalty ? ` · ${delta(event.penalty)}점` : ''}`;
    const outcome=penaltyOutcomes(event).map(result=>result.text).join(' · ');
    if (outcome) $('replay-status').textContent+=' · '+outcome;
    await replayPresenter.place(frame,event,index,signal);
    frame = { ...frame, rows:event.rows, scores:event.scores };
  }
  if (!signal.aborted) $('replay-status').textContent = `${turnNumber(frame.round)}턴 종료`;
};

dialog.addEventListener('close',() => {
  replay?.abort();
  replay = undefined;
  if (latest && !rendering) paint(latest);
},listener);

function leaveClosed() {
  withdrawing=true;
  dispose();
  location.replace(`../../lobby.html?game=6nimmt&mode=${readMode(params)}&closed=1`);
}

function apply(room) {
  if (signal.aborted || room.game !== '6nimmt') return;
  if (room.revision < revision) return;
  if (!room.match) {
    location.replace($('lobby-link').href);
    return;
  }
  gameReactions.update(backend,room);
  roomSettings = room.settings;
  syncSpeed();
  if (room.match.serverNow != null && (!serverClock || room.match.serverNow >= serverClock.now)) {
    serverClock = { now:room.match.serverNow, observed:performance.now() };
  }
  $('game').hidden = false;
  $('withdraw').hidden = room.status !== 'playing';
  $('close-room').hidden = room.host!==room.viewer;
  if (room.revision === revision && latest) {
    if (room.match.serverNow >= (latest.serverNow ?? 0)) {
      latest = { ...latest, nextLease:room.match.nextLease, ownLease:room.match.ownLease, serverNow:room.match.serverNow };
    }
    paintClock();
    schedulePulse();
    return;
  }
  revision = room.revision;
  if (!latest || latest.id !== room.match.id || latest.round !== room.match.round || room.match.own?.pick != null) selected = null;
  accept(room.match).catch(error => { settle(); errorText(error.message); });
  schedulePulse();
}

async function perform(event) {
  const control = event.target.closest('[data-action]');
  if (!control || control.disabled || !latest || running) return;
  const action = control.dataset.action;
  if (rendering && !(canPickThroughMotion() && ['select','pick'].includes(action))) return;
  errorText('');
  if (action === 'hand') {
    handed = true;
    syncOffline();
    $('action').querySelector('.card')?.focus();
    return;
  }
  if (action === 'select') {
    liveAudio.play('select');
    selected = Number(control.dataset.card);
    for (const card of $('action').querySelectorAll('[data-card]')) {
      const active = control === card;
      card.classList.toggle('selected', active);
      card.setAttribute('aria-pressed', String(active));
    }
    drawGuide(latest,cursor);
    paintClock();
    return;
  }
  if (action === 'again') {
    startOffline();
    return;
  }
  if ((action === 'pick' || action === 'take') && inputLocked()) return;
  const { round, own } = latest;
  const player = latest.players[own.seat].id;
  const row = Number(control.dataset.row);
  const card = selected;
  const seq = latest.events.length;

  if (local) {
    selected = null;
    handed = false;
    if (action === 'pick') { submitCard(offlineMatch,player,round,card); liveAudio.play('submit'); }
    if (action === 'take') submitRow(offlineMatch, player, round, seq, row);
    if (offlineMatch.phase === 'reveal') resolve(offlineMatch);
    if (action === 'next') advanceRound(offlineMatch);
    if (action === 'round-ready') startNextDeal(offlineMatch);
    syncOffline();
    return;
  }

  running = true;
  control.disabled = true;
  try {
    const result = await backend.command(action, code, { matchId: latest.id, round, seq, row: Number.isFinite(row) ? row : null, card });
    if (result.rejected) errorText(result.rejected);
    else if (action==='pick') liveAudio.play('submit');
    selected = null;
  } catch (error) {
    errorText(error.message);
  } finally {
    running = false;
    control.disabled = false;
    await refresh();
    if (!rendering && latest) paint(latest);
  }
}

$('action').addEventListener('click', perform,listener);
$('board').addEventListener('click', perform,listener);
$('local-preset').onchange=()=>{
  const preset=$('local-preset').value;
  applyingLocalPreset=true;
  $('local-clock-mode').value=preset==='chaos'?'normal':preset;
  $('local-clock-mode').onchange();
  setHousePreset($('local-house'),preset);
  applyingLocalPreset=false;
};
$('local-clock-mode').onchange=()=>{
  const mode=gameMode();
  $('local-time').value=mode==='hardcore' ? 10 : mode==='normal' ? 0 : Number($('local-time').value) || 20;
  $('local-time').disabled=mode==='hardcore';
  $('local-house').dispatchEvent(new Event('change'));
};
$('local-time').onchange=()=>{ $('local-clock-mode').value=Number($('local-time').value) ? 'timer' : 'normal'; $('local-house').dispatchEvent(new Event('change')); };
$('mode').addEventListener('change', setupFields,listener);
$('setup-form').addEventListener('submit',event=>{
  event.preventDefault();
  try { startOffline(); } catch(error) { errorText(error.message); }
},listener);
$('reset').addEventListener('click', () => {
  if (confirm('새 게임을 설정할까요? 현재 게임은 종료됩니다.')) {
    resetDisplay();
    $('game').hidden = true;
    $('reset').hidden = true;
    $('setup').hidden = false;
    if (tools.open) tools.close();
  }
},listener);

async function connectRoom() {
  $('reset').hidden = true;
  const mode = readMode(params);
  const waitingRoom = roomLink('../../lobby.html', { code, game: '6nimmt' }, mode);
  $('lobby-link').href = $('tools-lobby-link').href = waitingRoom;
  try {
    if (!ROOM_CODE.test(code)) throw new Error('초대 코드가 올바르지 않습니다.');
    backend = await lobbyBackend(mode,{ signal });
    if (!await backend.profile()) throw new Error('대기실에서 먼저 방에 참가하세요.');
    const current = await backend.snapshot(code, true);
    if (signal.aborted) return;
    if (current.game !== '6nimmt') throw new Error('이 방은 다른 게임에 속합니다.');
    apply(current);
    refresh = reconcile(() => backend.snapshot(code,true),apply,error=>{
      if (error.code==='PT410') leaveClosed(); else errorText(error.message);
    },()=>!withdrawing && !signal.aborted);
    channelStop = backend.watch(current, refresh, (connected, members) => {
      present = connected ? members : null;
      info(mode === 'mock' ? 'Mock 온라인 경기' : connected ? '온라인 · 실시간 연결됨' : '실시간 연결을 다시 기다리는 중입니다.');
      if (latest && !rendering) presenter.drawScores({ ...latest, present });
    },leaveClosed);
    if (roomSettings?.replaceMissing) pulse();
    window.addEventListener('pageshow', event => { if (event.persisted) refresh(); },listener);
  } catch (error) {
    if (!signal.aborted) {
      if (error.code==='PT410') leaveClosed(); else errorText(error.message);
    }
  }
}

$('withdraw').onclick = async () => {
  if (!latest || !confirm(roomSettings.replaceMissing
    ? '경기에서 나가면 NPC가 좌석을 이어받습니다. 다시 접속할 수 있습니다.'
    : '이 화면에서 나갈까요? 같은 좌석으로 다시 접속할 수 있습니다.')) return;
  if (!roomSettings.replaceMissing) return location.assign($('lobby-link').href);
  withdrawing = true;
  clearTimeout(pulseTimer);
  try {
    await backend.command('withdraw',code,{ matchId:latest.id });
    location.assign('../../');
  } catch (error) {
    withdrawing = false;
    errorText(error.message);
    schedulePulse();
  }
};

$('close-room').onclick=async()=>{
  if (!latest || withdrawing || !confirm('방을 폐쇄하면 모든 참가자의 경기가 종료됩니다. 폐쇄할까요?')) return;
  $('close-room').disabled=true;
  try {
    await backend.command('close',code,{confirmation:code});
    leaveClosed();
  } catch (error) {
    $('close-room').disabled=false;
    errorText(error.message);
  }
};

const clockTicker = setInterval(paintClock,200);
signal.addEventListener('abort', () => {
  clearInterval(clockTicker);
  clearTimeout(localTimer);
  clearTimeout(pulseTimer);
  rendering?.abort();
  replay?.abort();
  channelStop?.();
  stopCosmetics();
  audio.dispose();
},{ once:true });

if (local) {
  setupFields();
  $('setup').hidden = false;
} else {
  await connectRoom();
}
document.addEventListener('visibilitychange',() => {
  if (document.hidden) {
    stopCosmetics();
    if (dialog.open) dialog.close();
    if (rendering) settle();
  } else if (roomSettings?.replaceMissing) pulse();
  else schedulePulse();
},listener);
window.addEventListener('online',() => {
  if (roomSettings?.replaceMissing) pulse();
  else schedulePulse();
},listener);
bindLayout($('layout-mode'), () => {
  stopCosmetics();
  if (rendering) settle();
  if (dialog.open) dialog.close();
},signal);
