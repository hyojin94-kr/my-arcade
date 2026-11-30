import { cheapestRow, chooseNpcCard, dealNumber, turnNumber, submitCard, submitRow, targetRow, startNextDeal, roundReady } from './rules.js';

export function penaltyHistory(view, count = view.events.length) {
  return view.events.slice(0, count).flatMap((event, index) => {
    if (!event.penalty) return [];
    const previous = view.events[index - 1];
    const prior = previous && dealNumber(previous.round) === dealNumber(event.round) ? previous.rows : dealRows(view,event.round);
    return [{
      ...event,
      taken: event.taken ?? prior?.[event.row],
      cause: event.cause ?? (prior ? targetRow(prior, event.card) < 0 ? 'forced' : 'sixth' : null),
      total: event.scores[event.seat],
    }];
  });
}

export function dealRows(view,turn) {
  return view.deals?.[dealNumber(turn)-1] ?? (dealNumber(turn) === 1 ? view.initialRows : null);
}

export function latestReplay(view, count = view.events.length) {
  const complete = Math.floor(count / view.players.length);
  if (!complete) return null;
  const first = (complete - 1) * view.players.length;
  const prior = view.events[first - 1];
  const turn = view.events[first].round;
  const rows = turnNumber(turn) === 1 ? dealRows(view,turn) : prior?.rows;
  if (!rows) return null;
  return {
    players: view.players, deals:view.deals, viewerSeat: view.viewerSeat ?? view.own?.seat, rows, scores: prior?.scores ?? view.players.map(() => 0), round: view.events[first].round,
    events: view.events.slice(0, complete * view.players.length), start: first,
    reveal: view.events[first].reveal, phase: 'placing',
  };
}

export function autoInput(match, seat, substitute = false, random = Math.random) {
  const { players, phase, round, hands, rows, seen, events } = match;
  if (phase === 'take') {
    submitRow(match, players[seat].id, round, events.length, cheapestRow(rows), random);
  } else if (phase === 'pick') {
    const hand = hands[seat];
    const card = substitute
      ? chooseNpcCard({ hand, level:'lv3',rows,seen,opponentCount:players.length-1,scores:match.scores,seat,turn:turnNumber(round) }, random)
      : hand[Math.floor(random() * hand.length)];
    submitCard(match, players[seat].id, round, card, random);
  }
}

export function driveMatch(match, now) {
  if (match.opensAt > now) return;
  const expired = match.deadline != null && match.deadline <= now;
  const { round, phase, substitutes = [] } = match;
  if (phase === 'round-end') {
    if (expired || roundReady(match)) startNextDeal(match);
  } else if (phase === 'pick') {
    for (const [seat, pick] of match.picks.entries()) {
      if (match.phase !== phase || match.round !== round) break;
      if (pick === null && (expired || substitutes[seat])) autoInput(match, seat, substitutes[seat]);
    }
  } else if (phase === 'take') {
    const { seat } = match.queue[0];
    if (expired || substitutes[seat]) autoInput(match, seat, substitutes[seat]);
  }
}
