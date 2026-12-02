import { cardCount, chargeAfter, placement, readRules } from './settings.js';
export { placement } from './settings.js';

export const SIGNALS = {
  hold:'이 줄을 유지해 주세요', use:'가능하면 이 줄을 써 주세요', help:'배치 여유가 필요해요',
};

export function seeded(seed) {
  return () => ((seed = (Math.imul(1664525,seed) + 1013904223) >>> 0) / 2**32);
}

const deadline = (rules, now) => rules.timed ? now+1000*rules.seconds : null;

export function newMatch(id, players, options = {}, random = Math.random, now = 0) {
  if (players.length<1 || players.length>5 || new Set(players.map(p => p.id)).size!==players.length) {
    throw new Error('서로 다른 1–5명의 좌석이 필요합니다.');
  }
  const settings = readRules(options,players.length);
  const deck = Array.from({length:cardCount(settings)},(_,i) => settings.first+i);
  for (let i=deck.length-1; i>0; i--) {
    const j = Math.floor(random()*(i+1));
    [deck[i],deck[j]] = [deck[j],deck[i]];
  }
  const state = {
    id,version:0,players:players.map(({id,name,level='human'}) => ({id,name,level:level==='human' ? 'human' : 'npc'})),
    hands:players.map(() => deck.splice(-settings.handSizes[players.length-1])),deck,
    tops:[...settings.anchors],charge:settings.charging ? settings.initialCharge : 0,turn:1,seat:0,placed:0,
    history:[],signals:[],result:null,settings,started:now,deadline:deadline(settings,now),ended:null,
  };
  checkBlocked(state,now);
  return state;
}

export function legalMoves(tops, charge, hand, rules) {
  return hand.flatMap(card => tops.flatMap((_,lane) => {
    const kind = placement(tops,charge,card,lane,rules);
    return kind ? [{card,lane,kind}] : [];
  }));
}

export const hasCapacity = ({settings,placed}) => settings.unlimited || placed<settings.max;
export const minimumToEnd = ({settings,remaining,placed}, count) =>
  Math.min(remaining ? settings.min : settings.emptyMin,placed+count);
export const canEnd = (view, count = view.hand.length) => view.placed>0 && view.placed>=minimumToEnd(view,count);

function finish(state, result, now) {
  state.result = result;
  state.ended = now;
  state.deadline = null;
}

function checkBlocked(state, now) {
  if (state.history.length===cardCount(state.settings)) finish(state,'cleared',now);
  else {
    const hand = state.hands[state.seat];
    if (!canEnd({...state,remaining:state.deck.length},hand.length) &&
        !legalMoves(state.tops,state.charge,hand,state.settings).length) finish(state,'blocked',now);
  }
}

function refill(state) {
  const hand = state.hands[state.seat];
  while (state.deck.length && hand.length<state.settings.handSizes[state.players.length-1]) hand.push(state.deck.pop());
}

function signalStats(state) {
  if (state.signalStats) return state.signalStats;
  const counts = state.players.map(() => 0);
  for (const {seat} of state.signals) counts[seat]++;
  return {counts,complete:state.turn<=2};
}

function endTurn(state, now) {
  state.signalStats ??= signalStats(state);
  if (state.settings.refill==='end' || state.settings.refill==='empty' && !state.hands[state.seat].length) refill(state);
  do { state.seat = (state.seat+1)%state.players.length; } while (!state.hands[state.seat].length);
  state.turn++;
  state.placed = 0;
  state.deadline = deadline(state.settings,now);
  state.signals = state.signals.filter(signal => signal.turn>=state.turn-1);
  checkBlocked(state,now);
}

export function applyAction(state, player, action, now = 0) {
  if (state.result) throw new Error('종료된 경기입니다.');
  if (action.version!==state.version) throw new Error('상태가 바뀌었습니다. 최신 화면에서 다시 시도하세요.');
  const seat = state.players.findIndex(p => p.id===player);
  if (seat<0) throw new Error('경기 좌석이 없습니다.');
  const {settings} = state;
  const ready = () => canEnd({...state,remaining:state.deck.length},state.hands[seat].length);
  if (action.type==='signal') {
    const {key,lane} = action;
    if (!settings.signaling || !Object.hasOwn(SIGNALS,key) || (key==='help' ? lane!==null : !Number.isInteger(lane) || lane<0 || lane>=settings.lines)) {
      throw new Error('사용할 수 있는 협력 신호를 골라 주세요.');
    }
    if (state.signals.filter(signal => signal.seat===seat && signal.turn===state.turn).length>=settings.signalLimit) {
      throw new Error(`한 턴에 신호를 ${settings.signalLimit}회 보낼 수 있습니다.`);
    }
    state.signalStats ??= signalStats(state);
    state.signalStats.counts[seat]++;
    state.signals.push({seat,key,lane,turn:state.turn});
  } else {
    if (seat!==state.seat) throw new Error('현재 차례인 좌석만 진행할 수 있습니다.');
    if (action.type==='place') {
      const index = state.hands[seat].indexOf(action.card);
      const kind = placement(state.tops,state.charge,action.card,action.lane,settings);
      if (!hasCapacity(state) || index<0 || !kind) throw new Error('이 카드를 해당 줄에 놓을 수 없습니다.');
      state.history.push({seat,turn:state.turn,lane:action.lane,card:action.card,kind,
        previous:state.tops[action.lane],charge:state.charge});
      state.tops[action.lane] = action.card;
      state.hands[seat].splice(index,1);
      state.charge = chargeAfter(settings,state.charge,kind);
      state.placed++;
      if (settings.refill==='immediate') refill(state);
      checkBlocked(state,now);
      if (!state.result && settings.turnEnd==='automatic' && ready() &&
          (!hasCapacity(state) || !legalMoves(state.tops,state.charge,state.hands[seat],settings).length)) endTurn(state,now);
    } else if (action.type==='end') {
      if (!ready()) throw new Error('턴을 마치려면 최소 제출 수를 채워야 합니다.');
      endTurn(state,now);
    } else throw new Error('지원하지 않는 동작입니다.');
  }
  state.version++;
  return state;
}

export function expireTurn(state, now = 0) {
  if (state.result || state.deadline===null || now<state.deadline) return false;
  const {seat,turn} = state;
  const actor = state.players[seat].id;
  while (!state.result && state.turn===turn) {
    if (canEnd({...state,remaining:state.deck.length},state.hands[seat].length)) {
      applyAction(state,actor,{type:'end',version:state.version},now);
      break;
    }
    const move = legalMoves(state.tops,state.charge,state.hands[seat],state.settings)[0];
    applyAction(state,actor,{...move,type:'place',version:state.version},now);
  }
  return true;
}

export function projection(state, viewer) {
  const {id,version,players,hands,seat,placed,turn,tops,charge,history,signals,settings,result,started,ended,deadline} = state;
  const own = players.findIndex(p => p.id===viewer);
  const finished = result===null ? {} : {
    finalHands:hands.map(hand => [...hand].sort((a,b) => a-b)),signalStats:structuredClone(signalStats(state)),
  };
  return {
    id,version,players:players.map((player,i) => ({...player,count:hands[i].length})),
    seat,placed,turn,tops:[...tops],charge,history:history.map(event => ({...event})),
    signals:signals.map(entry => ({...entry})),settings:{...settings,handSizes:[...settings.handSizes],anchors:[...settings.anchors]},
    result,started,ended,deadline,remaining:state.deck.length,own,hand:own<0 ? [] : [...hands[own]],...finished,
  };
}

export function auditState(state) {
  if (!state || typeof state.id!=='string' || !Array.isArray(state.players) || !Array.isArray(state.hands)
      || state.players.length!==state.hands.length || state.players.length<1 || state.players.length>5
      || !Array.isArray(state.deck) || !state.hands.every(Array.isArray) || !Array.isArray(state.history)
      || !Array.isArray(state.tops) || !Array.isArray(state.signals)
      || !Number.isInteger(state.version) || state.version<state.history.length || !Number.isInteger(state.turn) || state.turn<1
      || !Number.isInteger(state.seat) || !state.players[state.seat] || !Number.isInteger(state.placed) || state.placed<0
      || ![null,'cleared','blocked'].includes(state.result) || !Number.isFinite(state.started)
      || (state.deadline!==null && !Number.isFinite(state.deadline)) || (state.ended!==null && !Number.isFinite(state.ended))) return false;
  if (new Set(state.players.map(p => p?.id)).size!==state.players.length || state.players.some(p =>
    typeof p?.id!=='string' || typeof p.name!=='string' || !['human','npc'].includes(p.level))) return false;
  let rules;
  try { rules = readRules(state.settings,state.players.length); } catch { return false; }
  if (!Object.keys(rules).every(key => JSON.stringify(rules[key])===JSON.stringify(state.settings?.[key]))
      || state.tops.length!==rules.lines || !rules.unlimited && state.placed>rules.max
      || Boolean(state.result)!==(state.ended!==null) || (state.deadline!==null)!==(rules.timed && !state.result)) return false;
  const cards = [...state.deck,...state.hands.flat(),...state.history.map(event => event?.card)];
  const total = cardCount(rules);
  if (cards.length!==total || new Set(cards).size!==total || cards.some(card => !Number.isInteger(card) || card<rules.first || card>rules.last)) return false;
  const tops = [...rules.anchors];
  let charge = rules.charging ? rules.initialCharge : 0;
  let turn = 0;
  let turnSeat;
  let placed = 0;
  for (const event of state.history) {
    if (placement(tops,charge,event.card,event.lane,rules)!==event.kind || !event.kind || event.previous!==tops[event.lane] || event.charge!==charge
        || !state.players[event.seat] || !Number.isInteger(event.turn) || event.turn<turn || event.turn>state.turn) return false;
    if (event.turn!==turn) { turn = event.turn; turnSeat = event.seat; placed = 0; }
    if (event.seat!==turnSeat || !rules.unlimited && placed>=rules.max) return false;
    placed++;
    tops[event.lane] = event.card;
    charge = chargeAfter(rules,charge,event.kind);
  }
  return charge===state.charge && tops.every((top,i) => top===state.tops[i])
    && state.placed===(turn===state.turn ? placed : 0) && (turn!==state.turn || turnSeat===state.seat)
    && (state.result==='cleared')===(state.history.length===total)
    && (rules.signaling || !state.signals.length)
    && state.signals.every(entry => state.players[entry?.seat] && Object.hasOwn(SIGNALS,entry.key)
      && [state.turn,state.turn-1].includes(entry.turn)
      && (entry.key==='help' ? entry.lane===null : Number.isInteger(entry.lane) && entry.lane>=0 && entry.lane<rules.lines));
}
