export const ITEMS = Object.freeze({
  mind:{name:'독심술',icon:'👁',target:'seat',description:'상대 손패에서 무작위 카드 두 장을 나만 봅니다.'},
  foresight:{name:'예지력',icon:'🔮',target:'seat',description:'상대가 확정한 카드를 나만 봅니다. 변심으로 바뀔 수 있습니다.'},
  blackout:{name:'암막',icon:'🌑',description:'다음 턴 시작 3초 뒤 다른 참가자의 보드를 가립니다.'},
  steal:{name:'시간 강탈',icon:'⌛',target:'seat',timed:true,description:'상대의 다음 카드 선택 시간을 3초 줄입니다. 최소 3초는 보장합니다.'},
  shield:{name:'방패',icon:'🛡',description:'이번 턴 카드 배치 벌점을 최대 3점 줄입니다.'},
  change:{name:'변심',icon:'🔄',target:'card',description:'공개 전에 확정한 자기 카드를 한 번 바꿉니다.'},
  swap:{name:'손패 교환',icon:'🔀',target:'seat-card',description:'내 카드와 상대의 미제출 카드 한 장을 교환합니다.'},
  trap:{name:'함정',icon:'🪤',target:'row',description:'이번 턴 지정한 줄을 처음 가져가는 참가자에게 2점을 더합니다.'},
  seal:{name:'봉인',icon:'🔒',target:'seat',description:'상대가 다음 턴에 아이템을 사용할 수 없습니다.'},
  gamble:{name:'도박',icon:'🎲',description:'기본 벌점을 받으면 +2점, 받지 않으면 −2점입니다.'},
});
const nextTurnItems=['blackout','seal','steal'];
const sample=(pool,random)=>pool[Math.floor(random()*pool.length)];

export function itemPool(requested,timed) {
  if (!Array.isArray(requested) || requested.some(key=>!Object.hasOwn(ITEMS,key)) || new Set(requested).size!==requested.length) {
    throw new Error('아이템 목록을 확인하세요.');
  }
  const pool=requested.filter(key=>timed || !ITEMS[key].timed);
  if (requested.length && pool.length<2) throw new Error('이 모드에서 사용할 수 있는 아이템을 두 종류 이상 선택하세요.');
  return pool;
}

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
export function chooseNpcItem({inventory,level,hand,rows,times,scores,seat,turn,timed,draw,picked=[]}) {
  const other=scores.map((score,index)=>({score,index})).filter(entry=>entry.index!==seat).sort((a,b)=>a.score-b.score)[0]?.index;
  if (other==null || !inventory?.length) return null;
  const pending=picked.findIndex((value,index)=>value && index!==seat);
  const usable=inventory.filter(key=>key!=='change' && (key!=='foresight' || pending>=0) && (turn%10!==0 || !nextTurnItems.includes(key)));
  if (!usable.length) return null;
  const rank=Number(level.at(-1));
  const worth={shield:rows.some(row=>row.length>=4)?10:5,mind:5,foresight:6,blackout:timed?4:2,
    steal:timed?6:0,trap:rows.some(row=>row.length>=4)?8:3,seal:3,swap:hand[0]<8?8:2,gamble:rows[0]?.[0]<hand.at(-1)?7:1};
  if (rank>=4 && turn%10<9) {
    const deficit=scores[seat]-Math.min(...scores);
    worth.seal+=deficit>10?3:0;
    worth.blackout+=rank===5 && rows.some(row=>row.length>=4)?3:0;
    if (rank===5 && rows.every(row=>row.length<3)) worth.trap-=2;
  }
  if (rank>=3 && turn%10<5 && usable.every(key=>worth[key]<(rank===5?6:5))) return null;
  if (rank===2 && draw()>.63) return null;
  const key=rank===1 ? sample(usable,draw) : usable.slice().sort((a,b)=>worth[b]-worth[a])[0];
  const row=rows.reduce((best,row,index)=>row.length>rows[best].length?index:best,0);
  return {key,turn,target:key==='foresight'?pending:other,row,card:hand[0],times};
}
