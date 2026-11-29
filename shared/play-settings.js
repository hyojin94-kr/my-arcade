export const clockOptions = [0, 10, 15, 20, 30, 60];
export const leaseOptions = [15, 30, 60, 90];

export function phaseKey(match) {
  return `${match.id}:${match.round}:${match.phase}:${match.events.length}`;
}

export function setClock(match, prior, seconds, now) {
  if (!seconds || match.phase === 'end') {
    delete match.opensAt;
    delete match.deadline;
    return;
  }
  if (prior && phaseKey(match) === phaseKey(prior)) return;
  const delay = prior ? 400 + (match.events.length - prior.events.length) * 3300 + (prior.phase === 'pick' ? 3200 : 0) : 0;
  match.opensAt = now + delay;
  match.deadline = match.opensAt + seconds * 1000;
}
