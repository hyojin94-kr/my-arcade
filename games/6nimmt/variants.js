import { itemPool } from './item-catalog.js';

export const CLASSIC = Object.freeze({ version:1,rows:4,capacity:5,penaltyMax:null });
export const rowOptions = [3,4,5,6];
export const capacityOptions = [3,4,5,6,7];
export const penaltyOptions = Array.from({length:19},(_,index)=>index+2);

export function normalizeRules(rules,timed=true) {
  if (rules==null) return null;
  const {version,rows,capacity,penaltyMax}=rules;
  if (version!==1 || !rowOptions.includes(rows) || !capacityOptions.includes(capacity)
    || (penaltyMax!==null && !penaltyOptions.includes(penaltyMax))) {
    throw new Error('하우스룰의 줄 수, 카드 수와 벌점 범위를 확인하세요.');
  }
  const items=itemPool(rules.items ?? [],timed);
  if (rules.items!==undefined && items.length<2) throw new Error('이 모드에서 사용할 수 있는 아이템을 두 종류 이상 선택하세요.');
  return {version,rows,capacity,penaltyMax,...(items.length?{items}:{})};
}

export function visibleCardPoints(points, cards) {
  if (!points) return undefined;
  return Object.fromEntries([...new Set(cards)].filter(card=>points[card]!=null).map(card=>[card,points[card]]));
}

export function pointsForDeal(view,deal) {
  if (!view.rules?.penaltyMax) return undefined;
  const current=Math.floor((view.round-1)/10);
  const points={ ...(view.dealPenalties?.[deal] ?? {}), ...(current===deal ? view.penalties : {}) };
  for (const event of view.events ?? []) {
    if (Math.floor((event.round-1)/10)!==deal) continue;
    for (const entry of event.reveal ?? []) if (entry.points!=null) points[entry.card]=entry.points;
  }
  return points;
}
