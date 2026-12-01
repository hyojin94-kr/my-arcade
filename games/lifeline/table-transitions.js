// Reconstruct draw counts from the last public snapshot and confirmed card plays.
// The only known draw faces are newly visible cards still in the viewer's hand.
export function tableTransitions(previous,next) {
  if (!previous || previous.id!==next.id || next.version<=previous.version || next.history.length<previous.history.length) return [];
  const {refill,handSizes} = next.settings;
  const capacity = handSizes[next.players.length-1];
  const counts = previous.players.map(player => player.count);
  const steps = [];
  let {remaining,turn,seat} = previous;

  function draw() {
    const count = Math.min(remaining,capacity-counts[seat]);
    if (count<=0) return;
    counts[seat] += count;
    remaining -= count;
    steps.push({type:'draw',seat,count,remaining,faces:[]});
  }
  function end() {
    if (refill==='end' || refill==='empty' && !counts[seat]) draw();
  }
  for (const event of next.history.slice(previous.history.length)) {
    if (event.turn>turn) end();
    ({seat,turn} = event);
    counts[seat]--;
    steps.push({type:'place',event});
    if (refill==='immediate') draw();
  }
  if (next.turn>turn) end();
  if (remaining!==next.remaining || counts.some((count,index) => count!==next.players[index].count)) {
    return steps.filter(step => step.type==='place');
  }
  if (previous.own===next.own && next.own>=0) {
    const oldHand = new Set(previous.hand);
    const fresh = next.hand.filter(card => !oldHand.has(card));
    for (const step of steps.slice().reverse()) {
      if (step.type==='draw' && step.seat===next.own) step.faces = fresh.splice(Math.max(0,fresh.length-step.count));
    }
  }
  return steps;
}
