import { cheapestRow, deck, placeCard, rowScore, targetRow } from './table.js';

export const LEVELS = {
  lv1:'LV.1 · 바보',lv2:'LV.2 · 입문자',lv3:'LV.3 · 일반 플레이어',
  lv4:'LV.4 · 숙련 플레이어',lv5:'LV.5 · 고인물',
};

export function npcLevel(level) {
  if (Object.hasOwn(LEVELS,level)) return level;
  return {easy:'lv1',normal:'lv3',hard:'lv5'}[level] ?? 'lv3';
}

function evaluate(rows, card, capacity, values, fallback, opponents, available) {
  const target=targetRow(rows,card);
  const row=rows[target<0 ? cheapestRow(rows,values,fallback) : target];
  const price=rowScore(row,values,fallback);
  const slots=capacity-row.length;
  const direct=target<0 || slots<=0 ? price : 0;
  if (direct) return {direct,risk:direct};
  const gap=card-row.at(-1)-1;
  const chance=Math.min(.95,opponents*gap/Math.max(1,available)/slots);
  return {direct,risk:price*.8*chance**Math.min(slots,3)+gap*.006+(slots===1?.15:0)};
}

// Only projected public information and this seat's own cards are accepted.
export function chooseNpcCardSeeded({
  hand,level,rows,seen=[],opponentCount,scores=[],seat,turn=1,capacity=5,penalties,fallback,knownOpponents=[],
}, seed) {
  let state=seed||1;
  const next=()=>state=state*48271%2147483647;
  const rank=Number(npcLevel(level).at(-1));
  if (!rows.length || rank===1 || rank===2 && next()%100<12) return hand[next()%hand.length];

  const excluded=new Set([...seen,...hand,...rows.flat()]);
  const pool=deck().filter(card=>!excluded.has(card));
  const evaluateCard=card=>evaluate(rows,card,capacity,penalties,fallback,opponentCount,pool.length);
  const samples=Array.from({length:rank===5?40:rank===4?18:0},(_,trial)=>{
    const available=pool.slice();
    const known=trial%2===0?knownOpponents.find(card=>available.includes(card)):null;
    return Array.from({length:Math.min(opponentCount,available.length)},(_,chair)=>{
      if (chair===0 && known!=null) return available.splice(available.indexOf(known),1)[0];
      let index=next()%available.length;
      if (rank===5 && trial%3!==0) {
        const alternative=next()%available.length;
        if (evaluateCard(available[alternative]).risk<evaluateCard(available[index]).risk) index=alternative;
      }
      return available.splice(index,1)[0];
    });
  });
  const worstWeight=seat!=null && scores[seat]-Math.min(...scores)>10 ? .07 : .16;
  let best=hand[0], bestScore=Infinity;
  for (const card of hand) {
    const {direct,risk}=evaluateCard(card);
    let score=rank===2 ? direct : risk;
    if (samples.length) {
      let cost=0, worst=0;
      for (const sample of samples) {
        const table=rows.map(row=>row.slice());
        for (const rival of sample.filter(n=>n<card).sort((a,b)=>a-b)) {
          const target=targetRow(table,rival);
          placeCard(table,rival,target<0?cheapestRow(table,penalties,fallback):target,capacity,penalties,fallback);
        }
        const target=targetRow(table,card);
        const penalty=placeCard(table,card,target<0?cheapestRow(table,penalties,fallback):target,capacity,penalties,fallback);
        cost+=penalty;
        worst=Math.max(worst,penalty);
      }
      score=cost/samples.length+direct*.22+risk*.10;
      if (rank===5) score+=worst*worstWeight+(52-card)*.001*(11-turn)/10;
    }
    score+=next()%997/1000000;
    if (score<bestScore) { best=card; bestScore=score; }
  }
  return best;
}

export function chooseNpcCard(view, random=Math.random) {
  return chooseNpcCardSeeded(view,1+Math.floor(random()*2147483646));
}
