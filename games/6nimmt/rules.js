import { cheapestRow, deck, placeCard, targetRow } from './table.js';
import { chooseNpcCard,npcLevel } from './npc.js';
import { activeEffects, applyItem, blackoutAt, chooseNpcItem, dealItems, pickDeadline, placementScore, startItemTurn } from './items.js';
import { normalizeRules, visibleCardPoints } from './variants.js';

export { bull, rowScore, targetRow, cheapestRow, placeCard } from './table.js';
export { LEVELS, npcLevel, chooseNpcCard } from './npc.js';

export const ROUND_COUNT = 10;
export const dealNumber = turn => Math.floor((turn-1)/ROUND_COUNT)+1;
export const turnNumber = turn => (turn-1)%ROUND_COUNT+1;
export function createMatch(id, players, { manual = false, random = Math.random, totalRounds = 1, rules, timed = false } = {}) {
  if (players.length < 2 || players.length > 6) throw new Error('2~6명이 필요합니다.');
  const match = {
    id, players, manual, totalRounds, round:1, scores:players.map(() => 0), events:[], deals:[],
  };
  const variant=normalizeRules(rules,timed);
  if (variant) Object.assign(match,{rules:variant,dealPenalties:[],timed});
  deal(match,random);
  match.initialRows = match.deals[0];
  return match;
}

function deal(match, random) {
  const cards = deck();
  for (let i=cards.length-1; i>0; i--) {
    const j = Math.floor(random()*(i+1));
    [cards[i],cards[j]] = [cards[j],cards[i]];
  }
  match.hands = match.players.map(() => cards.splice(0,ROUND_COUNT).sort((a,b)=>a-b));
  match.rows = cards.splice(0,match.rules?.rows ?? 4).map(card=>[card]);
  if (match.rules?.penaltyMax) {
    match.penalties=Object.fromEntries(deck().map(card=>[card,1+Math.floor(random()*match.rules.penaltyMax)]));
    match.dealPenalties.push(visibleCardPoints(match.penalties,match.rows.flat()));
  }
  match.deals.push(match.rows.map(row=>row.slice()));
  match.seen = [];
  match.queue = [];
  match.roundReady = [];
  dealItems(match,random);
  startRound(match,random);
}

export function startNextDeal(match, random = Math.random) {
  if (match.phase !== 'round-end' || dealNumber(match.round) >= match.totalRounds) throw new Error('다음 라운드를 시작할 수 없습니다.');
  match.round++;
  deal(match,random);
}

export function roundReady(match) {
  return match.players.every((player,seat) => player.level !== 'human' || match.substitutes?.[seat] || match.roundReady[seat]);
}

export function markRoundReady(match, id, turn, random = Math.random) {
  const seat = match.players.findIndex(player => player.id === id && player.level === 'human');
  if (match.phase !== 'round-end' || match.round !== turn || seat < 0 || match.substitutes?.[seat]) throw new Error('현재 라운드 결과에서 준비할 수 없습니다.');
  match.roundReady[seat] = true;
  if (roundReady(match)) startNextDeal(match,random);
}

function startRound(match, random) {
  match.phase = 'pick';
  match.reveal = [];
  match.picks=match.players.map(()=>null);
  if (match.itemState) {
    delete match.deadline;
    delete match.opensAt;
    startItemTurn(match,random);
  }
  for (const [seat,player] of match.players.entries()) {
    if (player.level==='human') continue;
    useNpcItem(match,seat,player.level,random);
    match.picks[seat]=chooseNpcCard(npcView(match,seat,player.level),random);
  }
}

export function npcView(match,seat,level,now=Date.now()) {
  const {hands,rows,seen,players,scores,round,rules,penalties}=match;
  const hand=hands[seat];
  const blind=now>=(blackoutAt(match,seat) ?? Infinity);
  const insight=match.itemState?.insights[seat]?.cards ?? [];
  return {hand,level,rows:blind?[]:rows,seen:blind?[]:seen,opponentCount:players.length-1,scores,seat,turn:turnNumber(round),
    capacity:rules?.capacity,knownOpponents:insight.map(entry=>entry.card),
    penalties:visibleCardPoints(penalties,[...hand,...(blind?[]:[...rows.flat(),...seen]),...insight.map(entry=>entry.card)]),
    fallback:rules?.penaltyMax ? (1+rules.penaltyMax)/2 : undefined};
}

export function useNpcItem(match,seat,level,random=Math.random) {
  const state=match.itemState;
  if (!state) return;
  const view=npcView(match,seat,level);
  const request=chooseNpcItem({inventory:state.hands[seat],level:npcLevel(level),hand:view.hand,
    rows:view.rows,capacity:view.capacity,scores:match.scores,seat,turn:match.round,timed:match.timed,draw:random,picked:match.picks.map(value=>value!=null)});
  if (!request) return;
  try { applyItem(match,seat,request,random); } catch { /* A missing target or a seal leaves the item available. */ }
}

export function useNpcChange(match,seat,level,random=Math.random,now=Date.now()) {
  const own=match.picks[seat];
  if (own==null || !match.itemState?.hands[seat].includes('change') || !match.picks.includes(null)
      || now>=(blackoutAt(match,seat) ?? Infinity)) return;
  const traps=new Set(activeEffects(match).filter(effect=>effect.key==='trap').map(effect=>effect.row));
  const capacity=match.rules.capacity;
  const from=targetRow(match.rows,own);
  const wild=npcLevel(level)==='lv1' && random()<.15;
  if (!wild && !traps.has(from)) return;
  const possible=match.hands[seat].filter(card=>{
    const to=targetRow(match.rows,card);
    return card!==own && (wild || to>=0 && match.rows[to].length<capacity && !traps.has(to));
  });
  if (!possible.length) return;
  try {
    applyItem(match,seat,{key:'change',turn:match.round,card:possible[Math.floor(random()*possible.length)]},random,now);
  } catch { /* The seat may have used another item or reached its deadline. */ }
}

export function submitCard(match, id, round, card, random = Math.random) {
  const seat = match.players.findIndex(player => player.id === id && player.level === 'human');
  if (match.phase !== 'pick' || match.round !== round || seat < 0 || match.picks[seat] !== null ||
      !match.hands[seat].includes(card)) throw new Error('선택할 수 없는 카드이거나 이미 확정한 턴입니다.');
  match.picks[seat] = card;
  if (match.picks.includes(null)) {
    if (match.itemState) for (const [chair,player] of match.players.entries()) {
      if (player.level!=='human' || match.substitutes?.[chair]) useNpcChange(match,chair,player.level,random);
    }
    return;
  }

  match.hands = match.hands.map((hand, i) => hand.filter(n => n !== match.picks[i]));
  match.reveal = match.picks.map((card, seat) => ({ card,seat,...(match.penalties ? {points:match.penalties[card]} : {}) })).sort((a, b) => a.card - b.card);
  match.queue = match.reveal.slice();
  match.seen.push(...match.picks);
  match.phase = 'reveal';
  if (!match.manual) resolve(match, random);
}

function recordPlacement(match, index) {
  const { card, seat } = match.queue.shift();
  const prior = match.rows[index].slice();
  const forced = targetRow(match.rows, card) < 0;
  const capacity=match.rules?.capacity ?? 5;
  const base=placeCard(match.rows,card,index,capacity,match.penalties);
  const modifiers=placementScore(match,seat,index,base);
  const {penalty}=modifiers;
  match.scores[seat]+=penalty;
  match.events.push({
    seq: match.events.length + 1, round: match.round, card, seat, row: index, penalty,
    taken:base ? prior : null,cause:forced ? 'forced' : base ? (capacity===5 ? 'sixth' : 'overflow') : null,
    ...(match.itemState ? {base,modifiers} : {}),
    rows: match.rows.map(row => row.slice()), scores: match.scores.slice(), reveal: match.reveal,
  });
}

export function resolve(match, random = Math.random) {
  if (match.phase !== 'reveal') throw new Error('공개된 카드가 없습니다.');
  while (match.queue.length) {
    const { card, seat } = match.queue[0];
    const target = targetRow(match.rows, card);
    if (target < 0 && match.players[seat].level === 'human') {
      match.phase = 'take';
      return;
    }
    recordPlacement(match, target < 0 ? cheapestRow(match.rows,match.penalties) : target);
  }
  if (turnNumber(match.round) === ROUND_COUNT) {
    match.phase = dealNumber(match.round) === (match.totalRounds ?? 1) ? 'end' : 'round-end';
    match.roundReady = match.players.map(() => false);
  }
  else if (match.manual) match.phase = 'next';
  else advanceRound(match, random);
}

export function submitRow(match, id, round, seq, index, random = Math.random) {
  if (match.phase !== 'take' || match.round !== round || match.events.length !== seq ||
      match.players[match.queue[0].seat].id !== id ||
      !Number.isInteger(index) || index < 0 || index >= match.rows.length) {
    throw new Error('현재 가져갈 수 없는 줄입니다.');
  }
  recordPlacement(match, index);
  match.phase = 'reveal';
  resolve(match, random);
}

export function advanceRound(match, random = Math.random) {
  if (turnNumber(match.round) === ROUND_COUNT ||
      (match.manual ? match.phase !== 'next' : match.phase !== 'reveal' || match.queue.length)) {
    throw new Error('아직 다음 라운드를 시작할 수 없습니다.');
  }
  match.round++;
  startRound(match, random);
}

export function matchView(match, viewer) {
  const seat = match.players.findIndex(player => player.id === viewer && player.level === 'human');
  const { id, players, round, phase, rows, scores, reveal, events, picks, hands, queue } = match;
  return {
    id, players, round, phase, rows, scores, reveal, events, initialRows: match.initialRows,
    totalRounds:match.totalRounds ?? 1, deals:match.deals, roundReady:match.roundReady,
    ...(match.rules ? {
      rules:match.rules,dealPenalties:match.dealPenalties,
      penalties:visibleCardPoints(match.penalties,[...rows.flat(),...match.seen,...(seat<0?[]:hands[seat])]),
    } : {}),
    picked: picks.map(value => value !== null),
    pending: phase === 'take' ? queue[0] : null,
    ...(match.itemState ? {
      itemEvents:match.itemEvents,effects:activeEffects(match),blackoutAt:blackoutAt(match,seat),
      ownDeadline:seat<0?null:pickDeadline(match,seat),
    } : {}),
    own: seat < 0 ? null : { seat, hand:hands[seat],pick:picks[seat],...(match.itemState ? {
      items:match.itemState.hands[seat],itemsUsed:match.itemState.used[seat],
      itemUsedThisTurn:match.itemState.last[seat]===round,insight:match.itemState.insights[seat],
    } : {}) },
  };
}

export function rankings(players, scores) {
  return players.map((player, seat) => ({
    ...player, score: scores[seat], rank: 1 + scores.filter(score => score < scores[seat]).length,
  })).sort((a, b) => a.rank - b.rank);
}
