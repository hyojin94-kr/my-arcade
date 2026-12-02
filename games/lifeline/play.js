import { localGameTesting } from '../../shared/local-game-testing.js';
import { getGame } from '../../shared/game-catalog.js';
import { SIGNALS, newMatch, applyAction, projection, placement, auditState, hasCapacity, expireTurn } from './rules.js';
import { cardCount,lanesFor,readRules } from './settings.js';
import { mountRules,summarizeRules } from './rule-form.js';
import { createTable } from './table-view.js';
import { paintTurnProgress } from './turn-view.js';
import { remainingSignals, signalDisplay, signalIcons } from './table-signals.js';
import { actionLabel, pileHistory, placementNames as kinds } from './table-history.js';
import { installDrag } from './table-drag.js';
import { mockPileIntent, onlinePileIntent } from './table-intent.js';
import { tableTransitions } from './table-transitions.js';
import { createTableMotion } from './table-motion.js';
import { automatedAction, chooseMove } from './npc.js';
import { tableAudio } from './audio.js';
import { bindLayout, gamePreferenceKey, preferences, readStorage, setPreference, writeStorage } from '../../shared/player-preferences.js';
import { createPageScope } from '../../shared/page-scope.js';
import { escapeHtml as html } from '../../shared/dom.js';
import { selectOptions } from '../../shared/select-options.js';
import { lobbyBackend, roomLink } from '../../shared/lobby.js';
import { emojis } from '../../shared/reactions.js';
import { reconcile } from '../../shared/realtime.js';
import { cardCounting,renderReport } from './match-report.js';

const $ = id => document.getElementById(id);
const { signal } = createPageScope();
const on = (element,event,callback) => element.addEventListener(event,callback,{signal});
const params = new URLSearchParams(location.search);
const code = params.get('code')?.toUpperCase();
const mode = params.get('mode')==='mock' ? 'mock' : 'online';

const game = 'lifeline';
const catalog = getGame(game);
const onlinePlayable = localGameTesting || catalog.status==='released' && catalog.modes.online;
const matchKey = 'my-arcade:lifeline:match:v1';
const recordsKey = 'my-arcade:lifeline:records:v1';
const prefKey = gamePreferenceKey(game);
const raw = readStorage(prefKey);
let localRules;
try { localRules = readRules(raw.rules,raw.total >= 1 && raw.total <= 5 ? raw.total : 1); }
catch { localRules = readRules(); }
const duration = { slow:690,normal:420,fast:210,instant:0 };
const settings = {
  motion:Object.hasOwn(duration,raw.motion) ? raw.motion : 'normal',
  handOrder:['asc','desc'].includes(raw.handOrder) ? raw.handOrder : 'deal',
  highlightCountHand:raw.highlightCountHand!==false,
  volume:Number.isFinite(raw.volume) ? Math.min(100,Math.max(0,raw.volume)) : 70,
  assist:raw.assist!==false,hints:raw.hints!==false,contrast:raw.contrast===true,
  total:Number.isInteger(raw.total) && raw.total>=1 && raw.total<=5 ? raw.total : 1,
  humans:Number.isInteger(raw.humans) && raw.humans>=1 && Number.isInteger(raw.total) ? Math.min(raw.humans,Math.max(1,raw.total)) : 1,
  rules:localRules,
  players:Array.isArray(raw.players) ? raw.players.slice(0,5) : [],
};
const audio = tableAudio(() => $('sound').checked,() => settings.volume/100);
const motion = () => matchMedia('(prefers-reduced-motion: reduce)').matches ? 0 : duration[settings.motion];
const feedback = (message = '') => { $('feedback').textContent = message; };
const count = (end) => Array.from({length:end},(_,i) => [i+1,i+1]);
const persistPrefs = () => writeStorage(prefKey,settings);
const now = () => Date.now();
const lanes = () => lanesFor(view.settings);
const board = createTable($);
const countingPanel = $('card-counting');
const updateCounting = countingPanel && cardCounting(countingPanel,{highlight: checked => {
  settings.highlightCountHand = checked;
  persistPrefs();
}});

let state, view, room, backend, unwatch, refresh, connected = false;
let selected, npcTimer, clockTimer, heartbeat, busy = false, cover = false, saved, seats, readLocalRules;
const signalDialog = $('signal-dialog');
let reactions, reactionMatch, serverOffset = 0, replayStep = 0;
let replayEvents = [];
let intent, dragCard = null, dragLane = null;
const origins = new Map();
const signalsView = signalDisplay({board,message:$('messages'),describe:entry =>
  `${entry.name} · ${entry.lane===null ? '' : lanes()[entry.lane].label+' · '}${entry.text}`});
const historyPanel = pileHistory({lanes:$('lanes'),panel:$('pile-history'),events:board.events,view:() => view,signal});
let resyncing = false, paintedResult, pendingRevision = -1;
const placementSound = ({kind}) => audio.play(kind==='forward' ? 'place' : kind);
const effects = createTableMotion({board,drawStack:$('draw-stack'),duration:motion,
  onPlace:event => { placementSound(event); showLast(event); historyPanel.refresh(); },onDraw:() => audio.play('deal'),onReveal:updateSortControl,onIdle:() => {
    if (!view) return;
    board.deck(view.remaining,cardCount(view.settings));
    updateSortControl();
    if (view.result) finishResult();
  },
});

function stopEffects() {
  effects.clear();
  historyPanel.close();
  drag.reset();
  origins.clear();
  if (!view) return;
  board.reset(view);
  board.deck(view.remaining,cardCount(view.settings));
  if (view.result && !$('arena').hidden) finishResult();
}
signal.addEventListener('abort', () => {
  clearTimeout(npcTimer);
  clearInterval(clockTimer);
  clearInterval(heartbeat);
  unwatch?.();
  reactions?.close();
  signalsView.clear();
  stopEffects();
  intent?.close();
  audio.dispose();
},{once:true});
on(document,'pointerdown',audio.unlock);
on(document,'keydown',audio.unlock);
on($('open-tools'),'click',() => $('tools').showModal());
bindLayout($('layout-mode'),stopEffects,signal);
$('sound').checked = preferences().sound;
on($('sound'),'change',event => setPreference('sound',event.target.checked));
for (const key of ['motion','volume','assist','hints','contrast']) {
  const field = $(key);
  if (field.type==='checkbox') field.checked = settings[key];
  else field.value = settings[key];
  on(field,'change',() => {
    settings[key] = field.type==='checkbox' ? field.checked : field.type==='range' ? Number(field.value) : field.value;
    document.documentElement.toggleAttribute('data-link-contrast',settings.contrast);
    persistPrefs();
    if (key==='motion') {
      document.documentElement.dataset.lifelineMotion = settings.motion;
      if (!motion()) stopEffects();
    }
    if (view && !view.result) render();
  });
}
document.documentElement.toggleAttribute('data-link-contrast',settings.contrast);
document.documentElement.dataset.lifelineMotion = settings.motion;
$('online-preview').hidden = !onlinePlayable;
if (catalog.status==='released' && catalog.modes.online) $('online-preview').textContent = '온라인 대기실';

let scene = 'home';
const setScene = target => {
  if (scene===target) return;
  scene = target;
  historyPanel.close();
  if (target!=='arena') signalsView.clear();
  for (const id of ['home','tutorial','arena','result']) $(id).hidden = id!==target && !(target==='result' && id==='arena');
  if (target!=='result') {
    if ($('final-hands')) $('final-hands').hidden = true;
    window.scrollTo({top:0,behavior:'instant'});
  }
};
const names = () => [...$('seat-fields').querySelectorAll('.ll-setup-seat')].map(row => ({
  name:row.querySelector('input').value.trim(),
  level:row.dataset.level,
}));
function renderSetup(remember = settings.players) {
  $('total').innerHTML = selectOptions(count(5),settings.total);
  $('humans').innerHTML = selectOptions(count(settings.total),settings.humans);
  $('seat-fields').innerHTML = Array.from({length:settings.total},(_,i) => {
    const human = i<settings.humans;
    const label = human ? '플레이어 '+(i+1) : 'NPC '+(i+1-settings.humans);
    const prior = remember[i] && human===(remember[i].level==='human') ? remember[i] : undefined;
    return `<div class="ll-setup-seat stack" data-level="${human ? 'human' : 'npc'}"><label class="field">${label}
      <input required maxlength="16" value="${html(prior?.name || label)}"></label></div>`;
  }).join('');
  $('resume').hidden = !saved;
  const rows = readStorage(recordsKey).recent;
  $('records').innerHTML = Array.isArray(rows) && rows.length ? `
    <p>최고 ${Math.min(...rows.map(row => row.remaining))}장 남김</p>
    <ol>${rows.slice(0,5).map(row => `<li>${html(row.remaining)}장 남김 · ${html(row.turns)}턴</li>`).join('')}</ol>`
    : '<p class="muted">경기를 끝내면 팀의 최근 결과가 여기에 표시됩니다.</p>';
}
function human() {
  return state ? (cover || state.players[state.seat].level!=='human' ? null : state.players[state.seat].id) : room?.viewer;
}
function store() {
  if (state) writeStorage(matchKey,{state});
}
function startLocal(players, rules = settings.rules) {
  seats = players;
  stopEffects();
  selected = null;
  feedback();
  state = newMatch(crypto.randomUUID(),players,rules,Math.random,now());
  cover = players.filter(player => player.level==='human').length>1;
  audio.play('shuffle');
  setScene('arena');
  accept(localView());
}
function localView() {
  const humans = state.players.filter(player => player.level==='human');
  return projection(state,humans.length===1 ? humans[0].id : human());
}
function recordResult(next) {
  const old = readStorage(recordsKey).recent;
  const rows = Array.isArray(old) ? old.filter(row => row && Number.isInteger(row.remaining) && Number.isInteger(row.turns)) : [];
  if (rows.some(row => row.id===next.id)) return;
  writeStorage(recordsKey,{recent:[{id:next.id,remaining:cardCount(next.settings)-next.history.length,turns:next.turn},...rows].slice(0,15)});
}
function label(event, table = lanes()) {
  return actionLabel(event,view.players,table[event.lane].label);
}
function showLast(event) {
  $('last-event').innerHTML = event ? label(event) : '배치할 카드를 고르세요.';
}
function paintResult(animate) {
  recordResult(view);
  setScene('result');
  renderReport($,view,animate);
  const lastTurn = view.history.at(-1)?.turn;
  replayEvents = view.history.filter(event => event.turn===lastTurn);
  replayStep = 0;
  $('replay').innerHTML = replayEvents.map(event => `<li>${label(event)}</li>`).join('') || '<li>제출한 카드가 없습니다.</li>';
  renderReplay();
  $('rematch').hidden = Boolean(room && room.host!==room.viewer);
}
function finishResult(animate = Boolean(motion())) {
  if (paintedResult===view.id) return;
  paintedResult = view.id;
  paintResult(animate);
  if (animate) audio.play(view.result);
}
function renderReplay() {
  const tops = [...view.tops];
  for (const event of replayEvents.slice(replayStep).reverse()) tops[event.lane] = event.previous;
  $('replay-tops').innerHTML = lanes().map((lane,i) => `<span>${lane.icon} ${lane.label} · ${tops[i]}</span>`).join('');
  $('replay-prev').disabled = replayStep===0;
  $('replay-next').disabled = replayStep===replayEvents.length;
}
on($('replay-prev'),'click',() => { replayStep--; renderReplay(); });
on($('replay-next'),'click',() => { replayStep++; renderReplay(); });

const yourTurn = () => view && !view.result && view.own===view.seat && !cover &&
  !view.players[view.seat].substitute && view.players[view.seat].level==='human';
const ownTurn = () => yourTurn() && !busy;
const playing = () => ownTurn() && hasCapacity(view);
const highlight = () => { if (view) board.highlights(view,dragCard ?? selected,playing(),settings.assist || dragCard!==null,dragLane); };

function render() {
  const acting = ownTurn();
  const rules = view.settings;
  const table = lanes();
  const turnName = view.players[view.seat].name;
  $('turn-title').textContent = `${view.turn}턴 · ${turnName}`;
  $('your-turn').hidden = !yourTurn();
  $('metrics').innerHTML = `<span class="ll-stat">덱 <strong>${view.remaining}</strong></span>
    ${rules.charging ? `<span class="ll-stat">충전 <strong>${view.charge}/${rules.maxCharge}</strong></span>` : ''}
    <span class="ll-stat">제출 <strong>${view.history.length}/${cardCount(rules)}</strong></span>
    ${rules.timed ? '<span class="ll-stat" id="deadline"></span>' : ''}`;
  const localHuman = state?.players.findIndex(player => player.level==='human');
  const bottom = view.own>=0 ? view.own : state && view.players[view.seat].level==='human' ? view.seat : localHuman ?? view.seat;
  board.updateSeats(view,bottom);
  highlight();
  board.updateTurn(view.turn);
  paintTurnProgress($,view,yourTurn(),acting);
  $('history').innerHTML = view.history.slice(-15).reverse().map(event => `<li>${label(event,table)}</li>`).join('');
  $('active-rules').innerHTML = summarizeRules(rules).map(line => `<li>${html(line)}</li>`).join('');
  board.updateHand(view,playing(),selected,settings.handOrder);
  $('hand').hidden = Boolean(view.result);
  $('turn-progress').hidden = $('turn-actions').hidden = Boolean(view.result);
  $('handoff').hidden = !cover || Boolean(view.result);
  $('handoff-label').textContent = `${turnName} 님에게 기기를 건네주세요.`;
  $('hint').hidden = !settings.hints;
  $('hint').disabled = !playing();
  $('open-signals').hidden = !rules.signaling;
  $('open-emojis').hidden = $('emoji-actions').hidden || rules.signaling;
  $('open-signals').disabled = (!room && (cover || !human())) || busy || view.own<0;
  paintSignalLimit();
  $('connection-status').textContent = room ? view.result ? '경기 종료' : mode==='mock' ? 'Mock · 같은 브라우저에서 동기화 중' : connected ? '온라인 연결됨' : '온라인 연결 대기 중' : '';
  updateCounting?.(view,settings.highlightCountHand);
  paintClock(false);
}
function accept(next) {
  if (signal.aborted || view?.id===next.id && view.version>next.version) return;
  const previous = view;
  const continuing = previous?.id===next.id && !resyncing;
  if (previous && (!continuing || next.result || next.turn!==previous.turn || next.history.length!==previous.history.length || mode==='online' && next.version!==previous.version)) {
    intent?.clear();
    if (!continuing) historyPanel.close();
    if (dragCard!==null && (!next.hand.includes(dragCard) || next.turn!==previous.turn)) drag.cancel();
  }
  if (!continuing || next.own!==previous.own || next.turn!==previous.turn || !next.hand.includes(selected)) selected = null;
  view = next;
  if (next.result) {
    cover = false;
    selected = null;
    drag.cancel();
    if (signalDialog.open) signalDialog.close();
    if (!previous?.result) feedback();
  }
  store();
  const total = cardCount(next.settings);
  const before = continuing && motion() ? board.handPositions() : null;
  let steps = continuing ? tableTransitions(previous,next) : [];
  let instantDraws = [];
  for (const step of steps) {
    if (step.type!=='place') continue;
    const {card,seat} = step.event;
    step.origin = origins.get(card) ?? (seat===previous.own ? before?.get(card) : null);
    origins.delete(card);
  }
  if (!continuing || !motion()) {
    if (!continuing || effects.pending) {
      effects.clear();
      board.reset(next);
    } else {
      for (const step of steps) if (step.type==='place') board.land(step.event);
    }
    board.deck(next.remaining,total);
    showLast(next.history.at(-1));
    historyPanel.refresh();
    if (steps.length) {
      const last = steps.findLast(step => step.type==='place');
      if (last) placementSound(last.event);
      if (steps.some(step => step.type==='draw')) audio.play('deal');
    }
    instantDraws = steps.flatMap(step => step.type==='draw' ? step.faces : []);
    steps = [];
  } else if (steps.length && steps.length+effects.waiting>(next.result ? 6 : 14)) {
    // A long catch-up starts at the last few public actions instead of replaying a round.
    effects.clear();
    steps = steps.slice(next.result ? -3 : -8);
    const actions = steps.filter(step => step.type==='place').length;
    board.reset({...next,history:next.history.slice(0,next.history.length-actions)});
    const replayDraws = steps.reduce((sum,step) => sum+(step.type==='draw' ? step.count : 0),0);
    board.deck(next.remaining+replayDraws,total);
    showLast(next.history.at(-actions-1));
    historyPanel.refresh();
  }
  resyncing = false;
  if (next.result && !steps.length && !effects.pending) {
    signalsView.clear();
    render();
    updateSortControl();
    finishResult(Boolean(continuing && motion()));
    return;
  }
  if (previous?.turn && previous.turn!==next.turn) audio.play('end');
  render();
  signalsView.update(next,!continuing);
  if (steps.length) {
    board.arrivals(steps.flatMap(step => step.type==='draw' ? step.faces : []));
    effects.append(steps,total);
  } else if (!effects.pending) board.deck(next.remaining,total);
  instantDraws.forEach(effects.showDraw);
  updateSortControl();
  if (before && next.own===previous.own) effects.reflow(before,board.handNodes());
  scheduleNPC();
}
function scheduleNPC() {
  clearTimeout(npcTimer);
  if (!state || state.result || state.players[state.seat].level==='human') return;
  npcTimer = setTimeout(() => {
    const player = state.players[state.seat];
    const action = automatedAction(projection(state,player.id));
    perform(action.type,action,player.id);
  },motion() ? Math.min(390,motion()) : 0);
}
async function perform(type, payload = {}, actor = human(), origin) {
  if (!view || view.result || busy || (!actor && type!=='pulse')) return;
  const oldTurn = view.turn;
  if (state && state.deadline!==null && state.deadline<=now()) { paintClock(); return; }
  const from = type==='place' && actor===human() ? origin ?? board.card(payload.card)?.getBoundingClientRect() : null;
  if (from) origins.set(payload.card,from);
  feedback();
  try {
    if (room) {
      busy = true;
      const response = await backend.command(type,code,{...payload,game,matchId:view.id,version:view.version});
      if (signal.aborted) return;
      busy = false;
      if (response.rejected) throw new Error(response.rejected);
      if (response.match) handleRoom(response);
      else await update();
    } else {
      applyAction(state,actor,{...payload,type,version:view.version},now());
      if (state.turn!==oldTurn) {
        cover = seats.filter(p => p.level==='human').length>1 && state.players[state.seat].level==='human';
      }
      accept(localView());
    }
    if (type==='place' && !view.result && !cover && from) board.lane(payload.lane)?.focus({preventScroll:true});
    return true;
  } catch (error) {
    if (from) origins.delete(payload.card);
    if (!signal.aborted) { feedback(error.message); audio.play('wrong'); }
    if (room && !signal.aborted) refresh?.();
  } finally {
    busy = false;
    if (pendingRevision>(room?.revision ?? -1) && !signal.aborted) refresh?.();
    pendingRevision = -1;
  }
}
function updateSortControl() {
  $('hand-order').hidden = !view?.hand.length || Boolean(view.result);
  $('hand-order').disabled = dragCard!==null || board.hasArrivals();
}
$('hand-order').value = settings.handOrder;
on($('hand-order'),'change',event => {
  if (!view || dragCard!==null || board.hasArrivals()) {
    event.target.value = settings.handOrder;
    return;
  }
  const before = board.handPositions();
  settings.handOrder = event.target.value;
  persistPrefs();
  board.updateHand(view,playing(),selected,settings.handOrder);
  effects.reflow(before,board.handNodes());
});
function choose(card, focus = true) {
  selected = selected===card ? null : card;
  audio.play('select');
  feedback();
  board.updateHand(view,playing(),selected,settings.handOrder);
  highlight();
  if (focus) $('hand').querySelector(`[data-card="${card}"]`)?.focus();
}
function place(lane, card = selected, origin) {
  if (!Number.isInteger(card)) { feedback('손패에서 숫자 카드부터 고르세요.'); return; }
  if (!placement(view.tops,view.charge,card,lane,view.settings)) {
    feedback('이 카드와 줄에 적용된 배치 조건을 확인하세요.');
    audio.play('wrong');
    return;
  }
  return perform('place',{card,lane},human(),origin);
}
on($('hand'),'click',event => {
  const card = event.target.closest('[data-card]');
  if (card) choose(Number(card.dataset.card));
});
on($('lanes'),'click',event => {
  const button = event.target.closest('[data-lane]');
  if (button) place(Number(button.dataset.lane));
});
const drag = installDrag({hand:$('hand'),signal,duration:motion,
  canPick:card => playing() && view.hand.includes(card),
  canDrop:(card,lane) => playing() && view.hand.includes(card) && placement(view.tops,view.charge,card,lane,view.settings),
  hover(card,lane) {
    dragCard = card;
    dragLane = lane;
    historyPanel.dragging(card!==null);
    updateSortControl();
    highlight();
    if (card===null) intent?.cancel();
    else intent?.candidate(lane);
  },
  drop:(card,lane,origin) => place(lane,card,origin),
});
on(window,'pagehide',() => { stopEffects(); intent?.close(); intent = null; });
on(document,'visibilitychange',() => { if (document.hidden) { drag.cancel(); intent?.clear(); } });
on($('arena'),'keydown',event => {
  if (selected!==null && /^[1-9]$/.test(event.key) && view.own===view.seat && hasCapacity(view) && Number(event.key)<=view.settings.lines) {
    event.preventDefault();
    place(Number(event.key)-1);
  }
  if (event.key==='Escape' && selected!==null) choose(selected);
});
on($('end-turn'),'click',() => perform('end'));
on($('hint'),'click',() => {
  if (!view || view.own!==view.seat) return;
  const move = chooseMove(view);
  if (!move) return feedback('지금 놓을 수 있는 카드가 없습니다.');
  if (selected!==move.card) choose(move.card);
  feedback(`${move.card} → ${lanes()[move.lane].label} · ${kinds[move.kind]}`);
});
on($('reveal'),'click',() => {
  cover = false;
  accept(localView());
  $('hand').querySelector('button')?.focus();
});
function paintSignalLimit() {
  const enabled = view.settings.signaling;
  const left = remainingSignals(view);
  const limit = view.settings.signalLimit;
  $('signal-remaining').hidden = !enabled;
  $('signal-remaining').textContent = enabled ? `남은 신호 ${left} / ${limit}회` : '';
  for (const button of $('signal-options').querySelectorAll('[data-key]')) button.disabled = !left;
}
function openSignals() {
  if (!view) return;
  $('signal-title').textContent = view.settings.signaling ? '협력 신호' : '감정표현';
  const option = (key,index,label) => `<button type="button" class="button secondary" aria-label="${label} ${SIGNALS[key]}" data-key="${key}" data-lane="${index??''}"><span aria-hidden="true">${signalIcons[key]}</span> ${key==='hold' ? '유지' : key==='use' ? '사용' : SIGNALS.help}</button>`;
  $('signal-options').innerHTML = view.settings.signaling ? lanes().map(({label,icon},index) =>
    `<div class="ll-signal-row"><strong>${icon} ${label}</strong>${option('hold',index,label)}${option('use',index,label)}</div>`).join('')+option('help',null,'') : '';
  paintSignalLimit();
  signalDialog.showModal();
}
on($('open-signals'),'click',openSignals);
on($('open-emojis'),'click',openSignals);
on($('signal-options'),'click',event => {
  const button = event.target.closest('[data-key]');
  if (!button || !remainingSignals(view)) return;
  signalDialog.close();
  perform('signal',{key:button.dataset.key,lane:button.dataset.lane==='' ? null : Number(button.dataset.lane)});
});
$('emoji-actions').innerHTML = Object.entries(emojis).map(([key,[symbol,name]]) =>
  `<button type="button" class="button secondary" data-emoji="${key}" aria-label="${name}">${symbol}</button>`).join('');
on($('emoji-actions'),'click',async event => {
  const key = event.target.closest('[data-emoji]')?.dataset.emoji;
  if (key && !await reactions?.send(key)) feedback('잠시 기다린 뒤 다시 보내세요.');
});
function connectReactions(next) {
  const matchId = next.match.result ? null : next.matchId;
  if (reactionMatch===matchId) return;
  reactions?.close();
  reactionMatch = matchId;
  $('emoji-actions').hidden = true;
  $('reactions').hidden = true;
  if (!matchId || !backend.reactions || !preferences().reactions) return;
  reactions = backend.reactions(next,next.members.map(member => member.id),(author,key) => {
    const member = next.members.find(player => player.id===author);
    $('reactions').textContent = `${member.name} · ${emojis[key][0]}`;
    $('reactions').hidden = false;
  },ready => {
    $('emoji-actions').hidden = !ready;
    $('open-emojis').hidden = !ready || next.match.settings.signaling;
  });
}

function paintClock(active = true) {
  if (!view?.deadline || view.result) return;
  const seconds = Math.max(0,Math.ceil((view.deadline-now()-serverOffset)/1000));
  const clock = $('deadline');
  if (clock) clock.textContent = `남은 시간 ${seconds}초`;
  if (!active || seconds || busy) return;
  if (room) { if (connected || mode==='mock') perform('pulse'); return; }
  if (!expireTurn(state,now())) return;
  cover = !state.result && seats.filter(player => player.level==='human').length>1 && state.players[state.seat].level==='human';
  accept(localView());
}

function initializeHome() {
  const previous = readStorage(matchKey).state;
  if (auditState(previous)) saved = previous;
  else if (previous) feedback('저장된 경기를 읽을 수 없습니다. 새 게임을 시작할 수 있습니다.');
  renderSetup();
  readLocalRules = mountRules($('rule-editor'),settings.rules,() => settings.total);
  for (const field of ['total','humans']) on($(field),'change',() => {
    const current = names();
    settings.total = Number($('total').value);
    settings.humans = Math.min(settings.total,Number($('humans').value));
    renderSetup(current);
  });
  on($('setup'),'submit',event => {
    event.preventDefault();
    settings.players = names();
    if (settings.players.some(player => !player.name)) return feedback('플레이어 이름을 입력하세요.');
    try { settings.rules = readRules(readLocalRules(),settings.total); }
    catch (error) { feedback(error.message); $('feedback').scrollIntoView({block:'nearest'}); return; }
    persistPrefs();
    startLocal(settings.players.map((player,i) => ({...player,id:'local-'+i})));
  });
  on($('resume'),'click',() => {
    state = saved;
    seats = state.players;
    cover = !state.result && seats.filter(p => p.level==='human').length>1 && state.players[state.seat].level==='human';
    setScene('arena');
    accept(localView());
  });
}

function lobbyURL() {
  return roomLink('../../lobby.html',{game,code},mode);
}
function handleRoom(next) {
  if (next.game!==game) throw new Error('LIFELINE 방 코드를 확인하세요.');
  if (view?.result && next.match?.id!==view.id) {
    $('rematch').hidden = true;
    return;
  }
  if (!next.match) return location.assign(lobbyURL());
  if (room && (room.id!==next.id || room.revision>next.revision)) return;
  if (room?.matchId!==next.matchId || next.match.result) { intent?.close(); intent = null; }
  room = next;
  if (Number.isFinite(next.match.serverNow)) serverOffset = next.match.serverNow-now();
  connectReactions(next);
  if (!next.match.result) setScene('arena');
  $('close-room').hidden = next.host!==next.viewer;
  $('leave-match').hidden = mode==='mock' || Boolean(next.match.result);
  accept(next.match);
  if (!intent && !next.match.result) {
    if (mode==='mock') intent = mockPileIntent(next,() => view,board.preview);
    else if (backend.lifelinePreview) {
      const {client,observe} = backend.lifelinePreview;
      intent = onlinePileIntent(client,next,() => view,board.preview,(direction,payload,realtime) => observe(code,direction,payload,realtime));
    }
  }
}
async function update() {
  const next = await backend.snapshot(code,true);
  if (!signal.aborted) handleRoom(next);
}
async function online() {
  setScene('arena');
  $('room-back').hidden = false;
  $('room-back').href = $('result-back').href = lobbyURL();
  if (!/^[A-Z0-9]{6}$/.test(code) || mode==='online' && !onlinePlayable) {
    setScene('home');
    return feedback('이 환경에서는 Mock 링크로 LIFELINE 방을 열 수 있습니다.');
  }
  try {
    backend = await lobbyBackend(mode,{signal});
    if (!await backend.profile()) return location.assign(lobbyURL());
    await update();
    if (room) {
      const failed = error => {
        if (error.code==='PT410' && !view?.result) location.assign(lobbyURL());
        else feedback(error.message);
      };
      refresh = reconcile(() => backend.snapshot(code,true),handleRoom,failed,() => !signal.aborted);
      unwatch = backend.watch(room,revision => {
        if (Number.isInteger(revision)) {
          if (revision<=room.revision) return;
          if (busy) { pendingRevision = Math.max(pendingRevision,revision); return; }
        }
        refresh();
      },status => {
        connected = status;
        if (!status) { resyncing = true; intent?.clear(); stopEffects(); }
        if (view && !view.result) render();
      },() => { if (!view?.result) location.assign(lobbyURL()); });
      const renew = () => { if (mode==='online' && connected && !document.hidden) perform('pulse'); };
      if (mode==='online') {
        heartbeat = setInterval(renew,24000);
        on(document,'visibilitychange',renew);
        on(window,'online',renew);
        if (!room.match.result) await perform('pulse');
      }
      on(window,'pageshow',event => { if (event.persisted) { resyncing = true; refresh(); renew(); } });
    }
  } catch (error) {
    if (error.code==='PT410') location.assign(lobbyURL());
    else { setScene('home'); feedback(error.message); }
  }
}
function backToSetup() {
  $('tools').close();
  if (room) return location.assign(lobbyURL());
  if (state) {
    if (state.result) { saved = undefined; writeStorage(matchKey,{}); }
    else { saved = state; store(); }
    state = view = undefined;
  }
  clearTimeout(npcTimer);
  stopEffects();
  setScene('home');
  feedback();
  renderSetup();
}
on($('home-back'),'click',backToSetup);
on($('result-back'),'click',event => {
  if (room) return;
  event.preventDefault();
  backToSetup();
});
on($('rematch'),'click',async () => {
  if (!room) return startLocal(seats,view.settings);
  try { await backend.command('rematch',code,{game}); location.assign(lobbyURL()); }
  catch (error) { feedback(error.message); }
});
on($('leave-match'),'click',async () => {
  try { await backend.command('withdraw',code,{game,matchId:view.id}); location.assign(lobbyURL()); }
  catch (error) { feedback(error.message); }
});
on($('close-room'),'click',async () => {
  if (!confirm('현재 방을 폐쇄할까요?')) return;
  try { await backend.command('close',code,{game,confirmation:code}); location.assign(lobbyURL()); }
  catch (error) { feedback(error.message); }
});
clockTimer = setInterval(paintClock,500);
initializeHome();
if (code) online();
else if (params.get('tutorial')==='1') {
  setScene('tutorial');
  import('./tutorial.js').then(({startTutorial}) => startTutorial($,feedback));
}
else if (saved?.result) $('resume').click();
