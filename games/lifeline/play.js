import { localGameTesting } from '../../shared/local-game-testing.js';
import { SIGNALS, newMatch, applyAction, projection, placement, auditState, canEnd, hasCapacity, minimumToEnd, expireTurn } from './rules.js';
import { cardCount,lanesFor,readRules } from './settings.js';
import { mountRules,summarizeRules } from './rule-form.js';
import { cardFace, laneEvents, stackCards } from './table-cards.js';
import { automatedAction, chooseMove } from './npc.js';
import { tableAudio } from './audio.js';
import { bindLayout, gamePreferenceKey, preferences, readStorage, setPreference, writeStorage } from '../../shared/player-preferences.js';
import { createPageScope } from '../../shared/page-scope.js';
import { escapeHtml as html } from '../../shared/dom.js';
import { selectOptions } from '../../shared/select-options.js';
import { lobbyBackend, roomLink } from '../../shared/lobby.js';
import { emojis } from '../../shared/reactions.js';
import { reconcile } from '../../shared/realtime.js';

const $ = id => document.getElementById(id);
const { signal } = createPageScope();
const on = (element,event,callback) => element.addEventListener(event,callback,{signal});
const params = new URLSearchParams(location.search);
const code = params.get('code')?.toUpperCase();
const mode = params.get('mode')==='mock' ? 'mock' : 'online';

const game = 'lifeline';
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
const kinds = {forward:'일반 배치',relay:'교차 배치',return:'역방향 배치'};
const lanes = () => lanesFor(view.settings);
const laneLabels = {rise:'큰 숫자로',relay:'조건에 맞는 숫자로',fall:'작은 숫자로'};

let state, view, room, backend, unwatch, refresh, connected = false;
let selected, npcTimer, clockTimer, heartbeat, busy = false, cover = false, saved, seats, readLocalRules;
const signalDialog = $('signal-dialog');
let reactions, reactionMatch, serverOffset = 0, replayStep = 0;
let replayEvents = [];
const ghosts = new Map();

function stopEffects() {
  for (const [animation,node] of ghosts) { animation.cancel(); node?.remove(); }
  ghosts.clear();
}
signal.addEventListener('abort', () => {
  clearTimeout(npcTimer);
  clearInterval(clockTimer);
  clearInterval(heartbeat);
  unwatch?.();
  reactions?.close();
  stopEffects();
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
    if (view && !view.result) render();
  });
}
document.documentElement.toggleAttribute('data-link-contrast',settings.contrast);
$('online-preview').hidden = !localGameTesting;

const setScene = target => {
  for (const id of ['home','tutorial','arena','result']) $(id).hidden = id!==target;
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
  if (state && !state.result) writeStorage(matchKey,{state});
  if (state?.result) writeStorage(matchKey,{});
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
  accept(projection(state,human()));
  showDeal(true);
}
function showDeal(shuffle = false) {
  if (!motion()) return;
  const elements = [...$('hand').children];
  for (const [index,node] of elements.entries()) {
    const start = shuffle ? `translate(${(index%2 ? 1 : -1)*13}px,12px) rotate(${index%2 ? 5 : -5}deg) rotateY(110deg)` : 'translateY(9px) rotateY(110deg)';
    trackEffect(node,[{opacity:0,transform:start},{opacity:1,transform:'none'}],
      { duration:motion()*.83,delay:index*18,easing:'ease-out',fill:'backwards' });
  }
}
function trackEffect(node, frames, timing, temporary = false) {
  const animation = node.animate(frames,timing);
  ghosts.set(animation,temporary ? node : null);
  animation.finished.catch(() => {}).finally(() => {
    ghosts.delete(animation);
    if (temporary) node.remove();
  });
  return animation;
}
function recordResult(next) {
  const old = readStorage(recordsKey).recent;
  const rows = Array.isArray(old) ? old.filter(row => row && Number.isInteger(row.remaining) && Number.isInteger(row.turns)) : [];
  if (rows.some(row => row.id===next.id)) return;
  writeStorage(recordsKey,{recent:[{id:next.id,remaining:cardCount(next.settings)-next.history.length,turns:next.turn},...rows].slice(0,15)});
}
function label(event, table = lanes()) {
  return `${html(view.players[event.seat].name)} · ${event.previous} → ${event.card} · ${table[event.lane].label} · ${kinds[event.kind]}`;
}
function paintResult() {
  recordResult(view);
  setScene('result');
  $('result').classList.toggle('won',view.result==='cleared' && motion()>0);
  $('result-title').textContent = view.result==='cleared' ? '모든 연결 완성' : '연결이 끊겼습니다';
  const elapsed = Math.floor(Math.max(0,view.ended-view.started)/1000);
  const returns = view.history.filter(event => event.kind==='return').length;
  const total = cardCount(view.settings);
  const remaining = total-view.history.length;
  const grade = remaining===0 ? '완벽한 연결' : remaining<=6 ? '탄탄한 연결' : remaining<=18 ? '마지막 관문' : '새 전략';
  $('result-detail').textContent = `${view.history.length}/${total}장 제출 · ${remaining}장 남음 · ${view.turn}턴 · ${Math.floor(elapsed/60)}분 ${elapsed%60}초 · 되돌리기 ${returns}회 · ${grade}`;
  $('team-result').innerHTML = view.players.map((player,i) => `<span>${html(player.name)} · ${view.history.filter(event => event.seat===i).length}장</span>`).join('');
  const lastTurn = view.history.at(-1)?.turn;
  replayEvents = view.history.filter(event => event.turn===lastTurn);
  replayStep = 0;
  $('replay').innerHTML = replayEvents.map(event => `<li>${label(event)}</li>`).join('') || '<li>제출한 카드가 없습니다.</li>';
  renderReplay();
  $('rematch').hidden = Boolean(room && room.host!==room.viewer);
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

function render() {
  const ownTurn = view.own===view.seat && !cover && !busy && !view.players[view.seat].substitute && view.players[view.seat].level==='human';
  const last = view.history.at(-1);
  const rules = view.settings;
  const table = lanes();
  const piles = laneEvents(view.history,rules.lines);
  const playing = ownTurn && hasCapacity(view);
  const turnName = view.players[view.seat].name;
  $('turn-title').textContent = `${view.turn}턴 · ${turnName}`;
  $('metrics').innerHTML = `<span class="ll-stat">덱 <strong>${view.remaining}</strong></span>
    ${rules.charging ? `<span class="ll-stat">충전 <strong>${view.charge}/${rules.maxCharge}</strong></span>` : ''}
    <span class="ll-stat">제출 <strong>${view.history.length}/${cardCount(rules)}</strong></span>
    ${rules.timed ? '<span class="ll-stat" id="deadline"></span>' : ''}`;
  $('players').innerHTML = view.players.map((seat,i) => `<div class="ll-seat" aria-current="${i===view.seat}">
    <b>${html(seat.name)}</b><small>${seat.substitute ? 'NPC 대체 중' : seat.level==='human' ? '플레이어' : 'NPC'} · ${seat.count}장</small></div>`).join('');
  $('lanes').style.setProperty('--ll-columns',Math.min(3,rules.lines));
  $('lanes').toggleAttribute('data-compact',rules.lines>3);
  $('lanes').innerHTML = table.map(({id,label:laneLabel,icon,anchor},index) => {
    const kind = playing && selected!==null ? placement(view.tops,view.charge,selected,index,rules) : null;
    return `<button class="ll-lane" type="button" data-lane="${index}" data-direction="${id}" aria-label="${laneLabel} ${view.tops[index]}"
      ${kind && settings.assist ? `data-kind="${kind}"` : ''} ${playing ? '' : 'disabled'}>
      <span class="ll-lane-label"><span class="ll-symbol" aria-hidden="true">${icon}</span>${laneLabel}</span>
      <span class="ll-stack" ${piles[index].length>4 ? 'data-buried' : ''}>${stackCards(anchor,piles[index])}</span>
      <small>${kind && settings.assist ? html(kinds[kind]) : laneLabels[id]}</small></button>`;
  }).join('');
  $('lanes').parentElement.classList.toggle('critical',view.remaining===0 || rules.charging && view.charge===0 && view.history.length>=cardCount(rules)/2);
  $('last-event').innerHTML = last ? label(last) : '배치할 카드를 고르세요.';
  const minimum = minimumToEnd(view,view.players[view.seat].count);
  $('turn-progress').textContent = `${view.placed}${rules.unlimited ? '' : '/'+rules.max}장 · 최소 ${minimum}장`;
  $('history').innerHTML = view.history.slice(-15).reverse().map(event => `<li>${label(event,table)}</li>`).join('');
  $('active-rules').innerHTML = summarizeRules(rules).map(line => `<li>${html(line)}</li>`).join('');
  $('hand').innerHTML = cover ? '' : [...view.hand].sort((a,b) => a-b).map(card =>
    `<button type="button" class="ll-card ${String(card).length>2 ? 'll-wide' : ''}" data-card="${card}" aria-pressed="${card===selected}" draggable="${playing}" ${playing ? '' : 'disabled'}>${cardFace(card)}</button>`).join('');
  $('handoff').hidden = !cover;
  $('handoff-label').textContent = `${turnName} 님에게 기기를 건네주세요.`;
  $('hint').hidden = !settings.hints;
  $('end-turn').disabled = !ownTurn || !canEnd(view);
  $('hint').disabled = !playing;
  $('open-signals').hidden = !rules.signaling;
  $('open-emojis').hidden = $('emoji-actions').hidden || rules.signaling;
  $('open-signals').disabled = (!room && (cover || !human())) || busy || view.own<0;
  $('messages').hidden = !rules.signaling;
  const messages = view.signals.filter(entry => entry.turn>=view.turn-1).slice(-3);
  $('messages').textContent = messages.map(entry => `${view.players[entry.seat].name} · ${entry.lane===null ? '' : table[entry.lane].label+' · '}${SIGNALS[entry.key]}`).join(' / ');
  $('connection-status').textContent = room ? mode==='mock' ? 'Mock · 같은 브라우저에서 동기화 중' : connected ? '온라인 연결됨' : '온라인 연결 대기 중' : '';
  paintClock(false);
}
function accept(next) {
  if (signal.aborted) return;
  if (view?.id===next.id && view.version>next.version) return;
  const previous = view;
  if (!previous || next.id!==previous.id || next.own!==previous.own || next.turn!==previous.turn || !next.hand.includes(selected)) selected = null;
  view = next;
  store();
  if (next.result) {
    paintResult();
    if (previous?.result!==next.result) audio.play(next.result);
  } else {
    if (previous?.turn && previous.turn!==next.turn) audio.play('end');
    render();
    scheduleNPC();
  }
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
function animate(from, card, lane, kind) {
  const target = $('lanes').querySelector(`[data-lane="${lane}"]`);
  if (!from || !target || !motion()) return;
  const to = target.querySelector('.ll-top').getBoundingClientRect();
  const node = document.createElement('span');
  node.className = String(card).length>2 ? 'll-ghost ll-wide' : 'll-ghost';
  node.innerHTML = cardFace(card);
  node.setAttribute('aria-hidden','true');
  Object.assign(node.style,{left:from.left+'px',top:from.top+'px',width:from.width+'px'});
  document.body.append(node);
  const effect = trackEffect(node,[
    {transform:'translate(0,0) rotate(-4deg) scale(1)',opacity:1},
    {transform:`translate(${to.left+(to.width-from.width)/2-from.left}px,${to.top+(to.height-from.height)/2-from.top}px) rotate(0) scale(.84)`,opacity:.25},
  ],{duration:motion(),easing:'cubic-bezier(.23,.67,.25,1)'},true);
  effect.finished.then(() => {
    if (kind==='return' && document.contains(target)) trackEffect(target,[{filter:'brightness(1.7)'},{filter:'brightness(1)'}],{duration:motion()});
  },() => {});
}
async function perform(type, payload = {}, actor = human()) {
  if (!view || view.result || busy || (!actor && type!=='pulse')) return;
  const from = type==='place' ? $('hand').querySelector(`[data-card="${payload.card}"]`)?.getBoundingClientRect() : null;
  const oldTurn = view.turn;
  if (state && state.deadline!==null && state.deadline<=now()) { paintClock(); return; }
  feedback();
  try {
    if (room) {
      busy = true;
      const response = await backend.command(type,code,{...payload,game,matchId:view.id,version:view.version});
      if (signal.aborted) return;
      busy = false;
      if (response.rejected) throw new Error(response.rejected);
      if (type==='pulse' && response.match) handleRoom(response);
      else await update();
    } else {
      applyAction(state,actor,{...payload,type,version:view.version},now());
      if (state.turn!==oldTurn) {
        cover = seats.filter(p => p.level==='human').length>1 && state.players[state.seat].level==='human';
        audio.play('deal');
      }
      accept(projection(state,human()));
      if (state.turn!==oldTurn && !state.result) showDeal();
    }
    if (type==='place') {
      selected = null;
      const event = view.history.findLast(e => e.card===payload.card);
      if (event) {
        animate(from,payload.card,payload.lane,event.kind);
        audio.play(event.kind==='forward' ? 'place' : event.kind);
      }
      if (!view.result && !cover) $('lanes').querySelector(`[data-lane="${payload.lane}"]`)?.focus();
    }
  } catch (error) {
    if (!signal.aborted) { feedback(error.message); audio.play('wrong'); }
    if (room && !signal.aborted) refresh?.();
  } finally { busy = false; }
}
function choose(card, focus = true) {
  selected = selected===card ? null : card;
  audio.play('select');
  feedback();
  render();
  if (focus) $('hand').querySelector(`[data-card="${card}"]`)?.focus();
}
function place(lane, card = selected) {
  if (!Number.isInteger(card)) { feedback('손패에서 숫자 카드부터 고르세요.'); return; }
  if (!placement(view.tops,view.charge,card,lane,view.settings)) {
    feedback('이 카드와 줄에 적용된 배치 조건을 확인하세요.');
    audio.play('wrong');
    return;
  }
  perform('place',{card,lane});
}
on($('hand'),'click',event => {
  const card = event.target.closest('[data-card]');
  if (card) choose(Number(card.dataset.card));
});
on($('hand'),'dragstart',event => {
  const card = event.target.closest('[data-card]');
  if (card) event.dataTransfer.setData('text/plain',card.dataset.card);
});
on($('lanes'),'click',event => {
  const button = event.target.closest('[data-lane]');
  if (button) place(Number(button.dataset.lane));
});
on($('lanes'),'dragover',event => { if (event.target.closest('[data-lane]:not(:disabled)')) event.preventDefault(); });
on($('lanes'),'drop',event => {
  event.preventDefault();
  const button = event.target.closest('[data-lane]:not(:disabled)');
  if (button && view.hand.includes(Number(event.dataTransfer.getData('text/plain')))) place(Number(button.dataset.lane),Number(event.dataTransfer.getData('text/plain')));
});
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
  accept(projection(state,human()));
  $('hand').querySelector('button')?.focus();
});
function openSignals() {
  if (!view) return;
  $('signal-title').textContent = view.settings.signaling ? '협력 신호' : '감정표현';
  $('signal-copy').hidden = !view.settings.signaling;
  $('signal-options').innerHTML = view.settings.signaling ? Object.entries(SIGNALS).flatMap(([key,text]) =>
    (key==='help' ? [{label:'',index:null}] : lanes().map((lane,index) => ({...lane,index}))).map(({label,index}) =>
      `<button type="button" class="button secondary" data-key="${key}" data-lane="${index??''}">${label ? label+' · ' : ''}${text}</button>`)).join('') : '';
  signalDialog.showModal();
}
on($('open-signals'),'click',openSignals);
on($('open-emojis'),'click',openSignals);
on($('signal-options'),'click',event => {
  const button = event.target.closest('[data-key]');
  if (!button) return;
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
  accept(projection(state,human()));
  if (!state.result) showDeal();
}

function initializeHome() {
  const previous = readStorage(matchKey).state;
  if (auditState(previous) && !previous.result) saved = previous;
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
    cover = seats.filter(p => p.level==='human').length>1 && state.players[state.seat].level==='human';
    setScene('arena');
    accept(projection(state,human()));
  });
}

function lobbyURL() {
  return roomLink('../../lobby.html',{game,code},mode);
}
function handleRoom(next) {
  if (next.game!==game) throw new Error('LIFELINE 방 코드를 확인하세요.');
  if (!next.match) return location.assign(lobbyURL());
  if (room && (room.id!==next.id || room.revision>next.revision)) return;
  room = next;
  if (Number.isFinite(next.match.serverNow)) serverOffset = next.match.serverNow-now();
  connectReactions(next);
  if (!next.match.result) setScene('arena');
  $('close-room').hidden = next.host!==next.viewer;
  $('leave-match').hidden = mode==='mock' || Boolean(next.match.result);
  accept(next.match);
}
async function update() {
  const next = await backend.snapshot(code,true);
  if (!signal.aborted) handleRoom(next);
}
async function online() {
  setScene('arena');
  $('room-back').hidden = false;
  $('room-back').href = $('result-back').href = lobbyURL();
  if (!/^[A-Z0-9]{6}$/.test(code) || mode==='online' && !localGameTesting) {
    setScene('home');
    return feedback('이 환경에서는 Mock 링크로 LIFELINE 방을 열 수 있습니다.');
  }
  try {
    backend = await lobbyBackend(mode,{signal});
    if (!await backend.profile()) return location.assign(lobbyURL());
    await update();
    if (room) {
      const failed = error => {
        if (error.code==='PT410') location.assign(lobbyURL());
        else feedback(error.message);
      };
      refresh = reconcile(() => backend.snapshot(code,true),handleRoom,failed,() => !signal.aborted);
      unwatch = backend.watch(room,refresh,status => {
        connected = status;
        if (view && !view.result) render();
      },() => location.assign(lobbyURL()));
      const renew = () => { if (mode==='online' && connected && !document.hidden) perform('pulse'); };
      if (mode==='online') {
        heartbeat = setInterval(renew,24000);
        on(document,'visibilitychange',renew);
        on(window,'online',renew);
        if (!room.match.result) await perform('pulse');
      }
      on(window,'pageshow',event => { if (event.persisted) { refresh(); renew(); } });
    }
  } catch (error) {
    if (error.code==='PT410') location.assign(lobbyURL());
    else { setScene('home'); feedback(error.message); }
  }
}
on($('home-back'),'click',() => {
  $('tools').close();
  if (room) return location.assign(lobbyURL());
  if (state) {
    store();
    saved = state.result ? undefined : state;
    state = view = undefined;
  }
  clearTimeout(npcTimer);
  stopEffects();
  setScene('home');
  feedback();
  renderSetup();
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
