export const DEFAULT_RULES = Object.freeze({
  first:1,last:72,handSizes:Object.freeze([6,5,4,4,4]),refill:'end',
  lines:3,rises:1,falls:1,relay:true,anchors:Object.freeze([0,36,73]),
  rise:'strict',fall:'strict',reverse:true,reverseGap:6,reverseMode:'within',
  relayParity:'different',relayGap:12,min:1,max:3,unlimited:false,emptyMin:1,turnEnd:'manual',
  charging:true,initialCharge:1,maxCharge:3,chargeGain:'relay',reverseCost:true,
  signaling:true,signalLimit:1,timed:false,seconds:60,cardCounting:false,
});

export const CLASSIC_COOP_RULES = Object.freeze({
  ...DEFAULT_RULES,first:2,last:99,handSizes:Object.freeze([8,7,6,6,6]),
  lines:4,rises:2,falls:2,relay:false,anchors:Object.freeze([1,1,100,100]),
  reverseGap:10,reverseMode:'exact',min:2,unlimited:true,
  charging:false,reverseCost:false,signalLimit:20,
});

const integer = (value, min, max) => Number.isInteger(value) && value>=min && value<=max;
const choices = (value, ...allowed) => allowed.includes(value);
const requireRule = (condition, message) => { if (!condition) throw new Error(message); };

export function lineTypes({rises,falls,relay}) {
  return [...Array(rises).fill('rise'),...(relay ? ['relay'] : []),...Array(falls).fill('fall')];
}

export function lanesFor(rules) {
  const names = {rise:['상승','↑'],relay:['교차','⇄'],fall:['하강','↓']};
  const counts = {rise:0,relay:0,fall:0};
  return lineTypes(rules).map((id,index) => {
    const [label,icon] = names[id];
    const position = ++counts[id];
    return {id,label:position>1 ? `${label} ${position}` : label,icon,anchor:rules.anchors[index]};
  });
}

export const cardCount = rules => rules.last-rules.first+1;

export function readRules(options = {}, players = 1) {
  requireRule(options && typeof options==='object' && !Array.isArray(options),'규칙 설정을 확인하세요.');
  const rules = Object.fromEntries(Object.entries(DEFAULT_RULES).map(([key, value]) => [key, options[key] ?? value]));
  const {
    first,last,handSizes,refill,lines,rises,falls,relay,anchors,rise,fall,reverse,reverseGap,reverseMode,
    relayParity,relayGap,min,max,unlimited,emptyMin,turnEnd,charging,initialCharge,maxCharge,chargeGain,
    reverseCost,signaling,signalLimit,timed,seconds,cardCounting,
  } = rules;
  requireRule(integer(first,-999,999) && integer(last,first,999),'카드 범위는 -999부터 999까지 오름차순으로 입력하세요.');
  requireRule(Array.isArray(handSizes) && handSizes.length===5 && handSizes.every(size => integer(size,1,30)),
    '1–5인 초기 손패에 각각 1–30장을 입력하세요.');
  requireRule(integer(players,1,5) && handSizes[players-1]*players<=cardCount(rules),'선택한 인원에게 나눠 줄 카드가 부족합니다.');
  requireRule(choices(refill,'end','immediate','empty') && choices(turnEnd,'manual','automatic'),'보충과 턴 종료 방식을 확인하세요.');
  requireRule([relay,reverse,unlimited,charging,reverseCost,signaling,timed,cardCounting].every(value => typeof value==='boolean'),'규칙 스위치를 확인하세요.');
  requireRule(integer(lines,1,9) && integer(rises,0,9) && integer(falls,0,9) && rises+falls+Number(relay)===lines,
    '상승, 하강, 교차 줄의 합이 전체 줄 수와 같아야 합니다.');
  requireRule(Array.isArray(anchors) && anchors.length===lines && anchors.every(value => integer(value,-1000,1000)),
    '각 줄의 시작 수를 -1000부터 1000까지 입력하세요.');
  requireRule(choices(rise,'strict','inclusive') && choices(fall,'strict','inclusive') && choices(reverseMode,'exact','within')
    && integer(reverseGap,1,2000) && choices(relayParity,'different','same','any') && integer(relayGap,1,2000),'줄의 배치 조건을 확인하세요.');
  requireRule(integer(min,1,30) && integer(max,1,30) && integer(emptyMin,1,30) && (unlimited || max>=Math.max(min,emptyMin)),
    '최대 제출 수는 두 최소 제출 수 이상이어야 합니다.');
  const handSize = handSizes[players-1];
  requireRule(emptyMin<=handSize && (refill==='immediate' || cardCount(rules)===players*handSize || min<=handSize),
    '최소 제출 수를 충족할 수 있도록 초기 손패 또는 보충 방식을 조정하세요.');
  requireRule(integer(maxCharge,1,30) && integer(initialCharge,0,30) && (!charging || initialCharge<=maxCharge)
    && choices(chargeGain,'relay','forward','any'),'초기 충전은 최대 충전 이하여야 합니다.');
  requireRule(integer(signalLimit,1,20) && integer(seconds,5,600),'신호는 1–20회, 제한시간은 5–600초로 입력하세요.');
  rules.handSizes = [...handSizes];
  rules.anchors = [...anchors];
  const cards = Array.from({length:cardCount(rules)},(_,i) => first+i);
  requireRule(cards.some(card => anchors.some((_,lane) => placement(anchors,charging ? initialCharge : 0,card,lane,rules))),
    '시작 배치가 가능한 카드가 없습니다. 줄의 시작 수와 배치 조건을 확인하세요.');
  checkLineCoverage(rules,cards);
  return rules;
}

function checkLineCoverage(rules,cards) {
  const {anchors,charging,initialCharge,reverse,reverseCost,chargeGain,relay,reverseMode,reverseGap,relayParity} = rules;
  const chargePossible = charging && (initialCharge>0 || chargeGain!=='relay' || relay);
  const canReverse = reverse && (!charging || !reverseCost || chargePossible);
  const canReverseAmongCards = canReverse && (reverseMode==='within' || reverseGap<cards.length);
  const reachable = lineTypes(rules).map((type,lane) => {
    const openings = cards.filter(card => placement(anchors,chargePossible ? 1 : 0,card,lane,rules));
    if (!openings.length) return () => false;
    if (type==='relay') return card => relayParity!=='same' || (card-anchors[lane])%2===0;
    if (canReverseAmongCards) return () => true;
    return type==='rise' ? card => card>=openings[0] : card => card<=openings.at(-1);
  });
  // Count what a line could reach through legal steps, independent of the random deal.
  requireRule(cards.every(card => reachable.some(allows => allows(card))),
    '어느 줄에도 배치할 수 없는 카드가 있습니다. 카드 범위 또는 줄의 시작 수를 조정하세요.');
}

export function placement(tops, charge, card, lane, rules = DEFAULT_RULES) {
  if (!integer(card,rules.first,rules.last) || !integer(lane,0,rules.lines-1)) return null;
  const delta = card-tops[lane];
  const gap = Math.abs(delta);
  if (rules.relay && lane===rules.rises) {
    const parityOk = rules.relayParity==='any' || gap%2===(rules.relayParity==='different' ? 1 : 0);
    return gap>0 && gap<=rules.relayGap && parityOk ? 'relay' : null;
  }
  const rising = lane<rules.rises;
  const forward = rising ? delta : -delta;
  if (forward>0 || forward===0 && (rising ? rules.rise : rules.fall)==='inclusive') return 'forward';
  if (forward>=0 || !rules.reverse || rules.charging && rules.reverseCost && !charge) return null;
  return (rules.reverseMode==='exact' ? gap===rules.reverseGap : gap<=rules.reverseGap) ? 'return' : null;
}

export function chargeAfter(rules, charge, kind) {
  if (!rules.charging) return 0;
  const cost = Number(kind==='return' && rules.reverseCost);
  const gain = Number(rules.chargeGain==='any' || rules.chargeGain===kind);
  return Math.min(rules.maxCharge,charge-cost+gain);
}
