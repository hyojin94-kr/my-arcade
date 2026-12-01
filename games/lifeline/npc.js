import { canEnd, hasCapacity, legalMoves, minimumToEnd } from './rules.js';
import { chargeAfter } from './settings.js';

export function chooseMove(view) {
  if (!hasCapacity(view)) return null;
  const {tops,charge,hand,settings,signals,turn,own} = view;
  const moves = legalMoves(tops,charge,hand,settings);
  const hints = signals.filter(signal => signal.seat!==own && signal.turn>=turn-1);
  const needsAnother = view.placed+1<minimumToEnd(view,hand.length);
  let best = null;
  let bestScore = -Infinity;
  for (const move of moves) {
    const gap = Math.abs(move.card-tops[move.lane]);
    const nextCharge = chargeAfter(settings,charge,move.kind);
    const courtesy = hints.reduce((sum,signal) => sum + (signal.lane===move.lane ? signal.key==='hold' ? -5 : 3 : 0),0);
    let score = courtesy + (nextCharge-charge)*4;
    if (move.kind==='return') score += 6+Math.min(gap,12)*0.5;
    else score += (move.kind==='relay' ? 11 : 9)-gap*(move.kind==='relay' ? 0.35 : 0.8);
    if (needsAnother && (settings.refill!=='immediate' || !view.remaining)) {
      const nextTops = tops.map((top,lane) => lane===move.lane ? move.card : top);
      const choices = legalMoves(nextTops,nextCharge,hand.filter(card => card!==move.card),settings);
      if (!choices.length) score -= 100;
    }
    if (score>bestScore) { best = move; bestScore = score; }
  }
  return best;
}

export function automatedAction(view) {
  const move = canEnd(view) ? null : chooseMove(view);
  return { ...(move ? {type:'place',card:move.card,lane:move.lane} : {type:'end'}),version:view.version };
}
