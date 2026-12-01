import { TOTAL, legalMoves, placement } from './rules.js';

function value(move, tops, charge, hints, remaining, unseen) {
  const gap = Math.abs(move.card-tops[move.lane]);
  const courtesy = hints.reduce((sum,signal) => sum + (signal.lane===move.lane ? signal.key==='hold' ? -13 : 6 : 0),0);
  if (move.kind==='return') return 5 + gap*1.5 + courtesy - (charge===1 ? 3 : 0);
  if (move.kind==='forward') return 9-gap*(remaining>18 ? 1.15 : .65)+courtesy;
  const flexibility = unseen.reduce((count,card) => count+(placement([0,move.card,73],0,card,1) ? 1 : 0),0);
  return 9 + (charge<3 ? 8 : 2) - gap*.27 + flexibility*.14 + courtesy;
}

export function chooseMove(view, level = 'normal') {
  if (view.placed>=3) return null;
  const moves = legalMoves(view.tops,view.charge,view.hand);
  if (level==='easy') return moves.reduce((best,move) => {
    const cost = candidate => Math.abs(candidate.card-view.tops[candidate.lane]) + (candidate.kind==='return' ? 2 : 0);
    return !best || cost(move)<cost(best) ? move : best;
  },null);
  const hints = view.signals.filter(signal => signal.seat!==view.own && signal.turn>=view.turn-1);
  const used = new Set([...view.hand,...view.history.map(event => event.card)]);
  const unseen = Array.from({length:TOTAL},(_,i) => i+1).filter(card => !used.has(card));
  const budget = 3-view.placed;
  if (!moves.length) return null;
  const deep = level==='hard';
  function expand(node) {
    return legalMoves(node.tops,node.charge,node.hand).map(move => {
      const tops = [...node.tops];
      tops[move.lane] = move.card;
      const charge = Math.min(3,node.charge + (move.kind==='relay' ? 1 : move.kind==='return' ? -1 : 0));
      const hand = node.hand.filter(card => card!==move.card);
      const playable = hand.filter(card => tops.some((_,lane) => placement(tops,charge,card,lane))).length;
      const stranded = deep ? unseen.reduce((sum,card) =>
        sum + (tops.some((_,lane) => placement(tops,charge,card,lane)) ? 0 : 1),0) : 0;
      const jump = deep && move.kind==='forward' ? Math.max(0,Math.abs(move.card-node.tops[move.lane])-3)*1.25 : 0;
      const valueNow = value(move,node.tops,node.charge,hints,view.remaining,unseen) - jump + 3;
      return { tops,charge,hand,first:node.first ?? move,depth:node.depth+1,
        score:node.score + valueNow*(deep ? .3**node.depth : 1),
        portfolio:deep ? playable*.8 + charge*1.2 - stranded*7 : playable*.65 + charge*.7 };
    });
  }
  let beam = [{tops:view.tops,charge:view.charge,hand:view.hand,score:0,depth:0}];
  let best = view.placed ? {score:deep ? 14 : 6,portfolio:0} : null;
  for (let depth=0; depth < Math.min(budget,deep ? 3 : 1); depth++) {
    beam = beam.flatMap(expand).sort((a,b) => b.score+b.portfolio-a.score-a.portfolio).slice(0,7);
    if (beam.length && (!best || beam[0].score+beam[0].portfolio>best.score+best.portfolio)) best=beam[0];
  }
  return best?.first ?? null;
}

export function automatedAction(view, level) {
  const move = view.placed<3 ? chooseMove(view,level) : null;
  if (!move && level!=='easy' && view.turn>1 && view.charge<=1
    && !view.signals.some(entry => entry.seat===view.own && entry.turn===view.turn)
    && view.hand.some(card => placement(view.tops,view.charge,card,1))) {
    return {type:'signal',key:'hold',lane:1,version:view.version};
  }
  return { ...(move ? {type:'place',card:move.card,lane:move.lane} : {type:'end'}),version:view.version };
}
