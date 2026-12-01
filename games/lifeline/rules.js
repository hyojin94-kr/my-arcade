export const TOTAL = 72;
export const LANES = [
  { id:'rise', label:'상승', icon:'↑', anchor:0 },
  { id:'relay', label:'교차', icon:'⇄', anchor:36 },
  { id:'fall', label:'하강', icon:'↓', anchor:73 },
];
export const SIGNALS = {
  hold:'이 줄을 유지해 주세요', use:'가능하면 이 줄을 써 주세요', help:'배치 여유가 필요해요',
};
export const LEVELS = { easy:'EASY', normal:'NORMAL', hard:'HARD' };
export const CLOCKS = [0,30,60,90];
export const validOptions = options => ({ seconds:CLOCKS.includes(options?.seconds) ? options.seconds : 0 });

export function seeded(seed) {
  return () => ((seed = (Math.imul(1664525,seed) + 1013904223) >>> 0) / 2**32);
}

export function handSize(count) {
  return count === 1 ? 6 : count === 2 ? 5 : 4;
}

export function newMatch(id, players, options = {}, random = Math.random, now = 0) {
  if (players.length < 1 || players.length > 5 || new Set(players.map(p => p.id)).size !== players.length) {
    throw new Error('서로 다른 1–5명의 좌석이 필요합니다.');
  }
  const deck = Array.from({length:TOTAL},(_,i) => i+1);
  for (let i=deck.length-1; i>0; i--) {
    const j = Math.floor(random()*(i+1));
    [deck[i],deck[j]] = [deck[j],deck[i]];
  }
  const settings = validOptions(options);
  const state = {
    id, version:0, players:players.map(({id,name,level='human'}) => ({id,name,level})),
    hands:players.map(() => deck.splice(-handSize(players.length))), deck,
    tops:LANES.map(lane => lane.anchor), charge:1, turn:1, seat:0, placed:0,
    history:[], signals:[], result:null, settings, started:now,
    deadline:settings.seconds ? now+1000*settings.seconds : null, ended:null,
  };
  return state;
}

export function placement(tops, charge, card, lane) {
  if (!Number.isInteger(card) || card<1 || card>TOTAL || !Number.isInteger(lane) || !LANES[lane]) return null;
  const delta = card-tops[lane];
  if (lane===1) return Math.abs(delta)<=12 && Math.abs(delta)%2===1 ? 'relay' : null;
  const forward = lane===0 ? delta : -delta;
  if (forward>0) return 'forward';
  return charge>0 && forward>=-6 && forward<0 ? 'return' : null;
}

export function legalMoves(tops, charge, hand) {
  return hand.flatMap(card => LANES.flatMap((_,lane) => {
    const kind = placement(tops,charge,card,lane);
    return kind ? [{card,lane,kind}] : [];
  }));
}

function finish(state, result, now) {
  state.result = result;
  state.ended = now;
  state.deadline = null;
}

function checkBlocked(state, now) {
  if (!state.history.length || state.history.length<TOTAL) {
    if (!state.placed && !legalMoves(state.tops,state.charge,state.hands[state.seat]).length) finish(state,'blocked',now);
  } else finish(state,'cleared',now);
}

export function applyAction(state, player, action, now = 0) {
  if (state.result) throw new Error('종료된 경기입니다.');
  if (action.version !== state.version) throw new Error('상태가 바뀌었습니다. 최신 화면에서 다시 시도하세요.');
  const seat = state.players.findIndex(p => p.id === player);
  if (seat<0) throw new Error('경기 좌석이 없습니다.');
  if (action.type==='signal') {
    const { key,lane } = action;
    if (!Object.hasOwn(SIGNALS,key) || (key==='help' ? lane!==null : !Number.isInteger(lane) || !LANES[lane])) {
      throw new Error('정해진 협력 신호 중에서 골라 주세요.');
    }
    if (state.signals.some(signal => signal.seat===seat && signal.turn===state.turn)) throw new Error('한 턴에 신호를 한 번 보낼 수 있습니다.');
    state.signals = state.signals.filter(signal => signal.turn>=state.turn-1);
    state.signals.push({ seat,key,lane,turn:state.turn });
  } else {
    if (seat!==state.seat) throw new Error('현재 차례인 좌석만 진행할 수 있습니다.');
    if (action.type==='place') {
      const index = state.hands[seat].indexOf(action.card);
      const kind = placement(state.tops,state.charge,action.card,action.lane);
      if (state.placed>=3 || index<0 || !kind) throw new Error('이 카드를 해당 줄에 놓을 수 없습니다.');
      state.history.push({ seat,turn:state.turn,lane:action.lane,card:action.card,kind,
        previous:state.tops[action.lane],charge:state.charge });
      state.tops[action.lane] = action.card;
      state.hands[seat].splice(index,1);
      state.charge = Math.min(3,state.charge + (kind==='relay' ? 1 : kind==='return' ? -1 : 0));
      state.placed++;
    } else if (action.type==='end') {
      if (!state.placed) throw new Error('턴을 마치기 전에 한 장을 놓아야 합니다.');
      while (state.deck.length && state.hands[seat].length<handSize(state.players.length)) state.hands[seat].push(state.deck.pop());
      do { state.seat = (state.seat+1) % state.players.length; } while (!state.hands[state.seat].length);
      state.turn++;
      state.placed = 0;
      state.deadline = state.settings.seconds ? now+1000*state.settings.seconds : null;
    } else throw new Error('지원하지 않는 동작입니다.');
    checkBlocked(state,now);
  }
  state.version++;
  return state;
}

export function projection(state, viewer) {
  const { id,version,players,hands,seat,placed,turn,tops,charge,history,signals,settings,result,started,ended,deadline } = state;
  const own = players.findIndex(p => p.id===viewer);
  return {
    id,version,players:players.map((player,i) => ({ ...player,count:hands[i].length })),
    seat,placed,turn,tops:[...tops],charge,history:history.map(event => ({...event})),
    signals:signals.map(signal => ({...signal})),settings:{...settings},result,started,ended,deadline,
    remaining:state.deck.length, own, hand:own<0 ? [] : [...hands[own]],
  };
}

export function auditState(state) {
  if (!state || typeof state.id!=='string' || !Array.isArray(state.players) || !Array.isArray(state.hands)
      || state.players.length!==state.hands.length || state.players.length<1 || state.players.length>5
      || !Array.isArray(state.deck) || !state.hands.every(Array.isArray) || !Array.isArray(state.history)
      || !Array.isArray(state.tops) || state.tops.length!==3 || !Array.isArray(state.signals)
      || !Number.isInteger(state.version) || state.version<0 || !Number.isInteger(state.turn) || state.turn<1
      || !Number.isInteger(state.seat) || !state.players[state.seat] || !Number.isInteger(state.placed)
      || state.placed<0 || state.placed>3 || !Number.isInteger(state.charge) || state.charge<0 || state.charge>3
      || !CLOCKS.includes(state.settings?.seconds) || ![null,'cleared','blocked'].includes(state.result)
      || !Number.isFinite(state.started) || (state.deadline!==null && !Number.isFinite(state.deadline))
      || (state.ended!==null && !Number.isFinite(state.ended))) return false;
  if (new Set(state.players.map(p => p?.id)).size!==state.players.length || state.players.some(p =>
    typeof p?.id!=='string' || typeof p.name!=='string' || p.level!=='human' && !Object.hasOwn(LEVELS,p.level))) return false;
  const cards = [...state.deck,...state.hands.flat(),...state.history.map(event => event?.card)];
  if (cards.length!==TOTAL || new Set(cards).size!==TOTAL || cards.some(card => !Number.isInteger(card) || card<1 || card>TOTAL)) return false;
  const tops = LANES.map(lane => lane.anchor);
  let charge = 1;
  for (const event of state.history) {
    if (placement(tops,charge,event.card,event.lane)!==event.kind || event.previous!==tops[event.lane] || event.charge!==charge
      || !state.players[event.seat] || !Number.isInteger(event.turn) || event.turn<1 || event.turn>state.turn) return false;
    tops[event.lane] = event.card;
    charge = Math.min(3,charge + (event.kind==='relay' ? 1 : event.kind==='return' ? -1 : 0));
  }
  return charge===state.charge && tops.every((top,i) => top===state.tops[i])
    && (state.result==='cleared')===(state.history.length===TOTAL)
    && state.signals.every(signal => state.players[signal?.seat] && Object.hasOwn(SIGNALS,signal.key)
      && (signal.key==='help' ? signal.lane===null : Number.isInteger(signal.lane) && LANES[signal.lane]));
}
