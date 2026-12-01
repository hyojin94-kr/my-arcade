export const clockOptions = [0, 10, 15, 20, 30, 60];
export const roundOptions = [1,2,3,5];
export const clockModes = { normal:'일반', timer:'타이머', hardcore:'하드코어' };
export function animationSpeed(mode, personal) {
  return mode==='hardcore' ? 650 : mode==='timer' ? 1500 : personal;
}
export const leaseOptions = [15, 30, 60, 90];

export function phaseKey(match) {
  return `${match.id}:${match.round}:${match.phase}:${match.events.length}`;
}

export function setClock(match, prior, seconds, now, mode) {
  if (match.phase === 'round-end') seconds = 30;
  if (!seconds || match.phase === 'end') {
    delete match.opensAt;
    delete match.deadline;
    return;
  }
  if (prior && phaseKey(match) === phaseKey(prior)) return;
  const delay = prior && !['timer','hardcore'].includes(mode) ? 400 + (match.events.length - prior.events.length) * 3300 + (prior.phase === 'pick' ? 3200 : 0) : 0;
  match.opensAt = now + delay;
  match.deadline = match.opensAt + seconds * 1000;
}
