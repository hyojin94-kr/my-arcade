import { cheapestRow, chooseNpcCard, submitCard, submitRow, targetRow } from './rules.js';

export function penaltyHistory(view, count = view.events.length) {
  return view.events.slice(0, count).flatMap((event, index) => {
    if (!event.penalty) return [];
    const prior = view.events[index - 1]?.rows ?? view.initialRows;
    return [{
      ...event,
      taken: event.taken ?? prior?.[event.row],
      cause: event.cause ?? (prior ? targetRow(prior, event.card) < 0 ? 'forced' : 'sixth' : null),
      total: event.scores[event.seat],
    }];
  });
}

export function latestReplay(view, count = view.events.length) {
  const complete = Math.floor(count / view.players.length);
  if (!complete) return null;
  const first = (complete - 1) * view.players.length;
  const prior = view.events[first - 1];
  const rows = prior?.rows ?? view.initialRows;
  if (!rows) return null;
  return {
    players: view.players, viewerSeat: view.viewerSeat ?? view.own?.seat, rows, scores: prior?.scores ?? view.players.map(() => 0), round: view.events[first].round,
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
      ? chooseNpcCard({ hand, level: 'normal', rows, seen, opponentCount: players.length - 1 }, random)
      : hand[Math.floor(random() * hand.length)];
    submitCard(match, players[seat].id, round, card, random);
  }
}

export function driveMatch(match, now) {
  if (match.opensAt > now) return;
  const expired = match.deadline != null && match.deadline <= now;
  const { round, phase, substitutes = [] } = match;
  if (phase === 'pick') {
    for (const [seat, pick] of match.picks.entries()) {
      if (match.phase !== phase || match.round !== round) break;
      if (pick === null && (expired || substitutes[seat])) autoInput(match, seat, substitutes[seat]);
    }
  } else if (phase === 'take') {
    const { seat } = match.queue[0];
    if (expired || substitutes[seat]) autoInput(match, seat, substitutes[seat]);
  }
}
