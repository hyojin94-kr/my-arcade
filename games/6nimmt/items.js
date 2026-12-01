import { ITEMS } from './item-catalog.js';
export { ITEMS, itemPool } from './item-catalog.js';

const nextTurnItems=['blackout','seal','steal'];
const sample=(pool,random)=>pool[Math.floor(random()*pool.length)];

export function dealItems(match,random) {
  const pool=match.rules?.items;
  if (!pool?.length) return;
  match.itemState={
    hands:match.players.map(()=>{
      const first=sample(pool,random);
      return [first,sample(pool.filter(key=>key!==first),random)];
    }),
    used:match.players.map(()=>0),last:[],insights:[],effects:[],
  };
  match.itemEvents ??= [];
}

export function startItemTurn(match,random) {
  if (!match.itemState) return;
  match.turnStartedAt=Date.now();
  match.itemState.insights=[];
  match.itemState.effects=match.itemState.effects.filter(effect=>effect.turn>=match.round);
  if ((match.round-1)%10===4 && match.itemState.grantedAt!==match.round) {
    match.itemState.hands.forEach(hand=>hand.push(sample(match.rules.items,random)));
    match.itemState.grantedAt=match.round;
  }
}

export const activeEffects=(match,turn=match.round)=>match.itemState?.effects.filter(effect=>effect.turn===turn) ?? [];
export const blackoutAt=(match,seat)=>match.phase==='pick' && activeEffects(match).some(effect=>effect.key==='blackout' && effect.seat!==seat)
  ? match.turnStartedAt+3000 : null;
export function pickDeadline(match,seat) {
  if (match.phase!=='pick' || !match.deadline) return match.deadline;
  const steals=activeEffects(match).filter(effect=>effect.key==='steal' && effect.target===seat).length;
  return Math.max(match.opensAt+3000,match.deadline-steals*3000);
}

function validate(match,seat,request,now) {
  const state=match.itemState;
  const key=request.key;
  const item=Object.hasOwn(ITEMS,key)?ITEMS[key]:null;
  if (!item || !state?.hands[seat]?.includes(key) || match.phase!=='pick' || request.turn!==match.round
      || state.used[seat]>=3 || state.last[seat]===match.round
      || activeEffects(match).some(effect=>effect.key==='seal' && effect.target===seat)
      || pickDeadline(match,seat)!=null && now>=pickDeadline(match,seat)) {
    throw new Error('현재 사용할 수 없는 아이템입니다.');
  }
  if (key==='change' ? match.picks[seat]==null : match.picks[seat]!=null) {
    throw new Error(key==='change' ? '먼저 카드를 확정하세요.' : '카드 확정 전에 사용하세요.');
  }
  if (nextTurnItems.includes(key) && match.round%10===0) throw new Error('다음 턴 효과는 라운드 마지막 턴에는 사용할 수 없습니다.');
  const target=request.target;
  if (item.target?.includes('seat') && (!Number.isInteger(target) || target===seat || !match.players[target])) {
    throw new Error('다른 플레이어를 선택하세요.');
  }
  if (item.target?.includes('card') && (!match.hands[seat].includes(request.card) || request.card===match.picks[seat])) {
    throw new Error('보유한 미제출 카드를 선택하세요.');
  }
  if (item.target==='row' && (!Number.isInteger(request.row) || !match.rows[request.row])) throw new Error('유효한 줄을 선택하세요.');
  return item;
}

export function applyItem(match,seat,request,random=Math.random,now=Date.now()) {
  const item=validate(match,seat,request,now);
  const {key,target,row,card}=request;
  const state=match.itemState;
  let inspected;
  switch(key) {
    case 'mind': {
      const pool=match.hands[target].slice();
      if (!pool.length) throw new Error('상대에게 확인할 카드가 없습니다.');
      inspected=Array.from({length:Math.min(2,pool.length)},()=>pool.splice(Math.floor(random()*pool.length),1)[0]);
      break;
    }
    case 'foresight':
      if (match.picks[target]==null) throw new Error('아직 미제출입니다. 잠시 후 시도하거나 취소하세요.');
      inspected=[match.picks[target]];
      break;
    case 'swap': {
      const pool=match.hands[target].filter(number=>number!==match.picks[target]);
      if (!pool.length) throw new Error('상대에게 교환할 미제출 카드가 없습니다.');
      const other=sample(pool,random);
      match.hands[seat]=match.hands[seat].map(number=>number===card?other:number).sort((a,b)=>a-b);
      match.hands[target]=match.hands[target].map(number=>number===other?card:number).sort((a,b)=>a-b);
      break;
    }
    case 'change': match.picks[seat]=card; break;
    default: state.effects.push({key,seat,turn:match.round+(nextTurnItems.includes(key)?1:0),
      ...(item.target==='seat'?{target}:{}),...(item.target==='row'?{row}:{})});
  }
  if (inspected) state.insights[seat]={key,target,cards:inspected.map(number=>({card:number,points:match.penalties?.[number]}))};
  state.hands[seat].splice(state.hands[seat].indexOf(key),1);
  state.used[seat]++;
  state.last[seat]=match.round;
  match.itemEvents.push({key,seat,turn:match.round,...(item.target?.includes('seat')?{target}:{}),...(item.target==='row'?{row}:{})});
}

export function placementScore(match,seat,row,base) {
  const effects=activeEffects(match);
  const shield=effects.some(effect=>effect.seat===seat && effect.key==='shield') ? Math.min(3,base) : 0;
  const traps=base>0 ? effects.filter(effect=>effect.row===row && effect.key==='trap') : [];
  if (traps.length) match.itemState.effects=match.itemState.effects.filter(effect=>!traps.includes(effect));
  const gamble=effects.some(effect=>effect.seat===seat && effect.key==='gamble') ? (base>0?2:-2) : 0;
  return {penalty:Math.max(-match.scores[seat],base-shield+2*traps.length+gamble),shield,trap:2*traps.length,gamble};
}

// This policy receives only allowed fields. Item execution verifies the chosen target separately.
export function chooseNpcItem({inventory,level,hand,rows,capacity=5,scores,seat,turn,timed,draw,picked=[]}) {
  const other=scores.map((score,index)=>({score,index})).filter(entry=>entry.index!==seat).sort((a,b)=>a.score-b.score)[0]?.index;
  if (other==null || !inventory?.length) return null;
  const pending=picked.findIndex((value,index)=>value && index!==seat);
  const usable=inventory.filter(key=>key!=='change' && (key!=='foresight' || pending>=0) && (turn%10!==0 || !nextTurnItems.includes(key)));
  if (!usable.length) return null;
  const rank=Number(level.at(-1));
  const threats=rows.some(row=>row.length>=capacity-1);
  const worth={shield:threats?10:5,mind:5,foresight:6,blackout:timed?4:2,
    steal:timed?6:0,trap:threats?8:3,seal:3,swap:hand[0]<8?8:2,gamble:rows[0]?.[0]<hand.at(-1)?7:1};
  if (rank>=4 && turn%10<9) {
    const deficit=scores[seat]-Math.min(...scores);
    worth.seal+=deficit>10?3:0;
    worth.blackout+=rank===5 && threats?3:0;
    if (rank===5 && !threats) worth.trap-=2;
  }
  if (rank>=3 && turn%10<5 && usable.every(key=>worth[key]<(rank===5?6:5))) return null;
  if (rank===2 && draw()>.63) return null;
  const key=rank===1 ? sample(usable,draw) : usable.slice().sort((a,b)=>worth[b]-worth[a])[0];
  const row=rows.reduce((best,row,index)=>row.length>rows[best].length?index:best,0);
  return {key,turn,target:key==='foresight'?pending:other,row,card:hand[0]};
}
