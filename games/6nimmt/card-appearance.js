import { bull } from './table.js';

export function cardTone(points, maximum) {
  if (!maximum) return points>=7 ? 7 : points>=5 ? 5 : points>=3 ? 3 : points;
  // Map the midpoint of each equally likely integer bucket into a visual percentile.
  const percentile = (points-.5)/maximum;
  return percentile<=.50 ? 1 : percentile<=.75 ? 2 : percentile<=.90 ? 3 : percentile<=.97 ? 5 : 7;
}

export function cardAppearance(number, points, maximum) {
  return `data-penalty="${cardTone(points,maximum)}"${maximum?' data-random':number===55?' data-baron':''}`;
}

export const cardBody = (number, points = bull(number)) => `<b>${number}</b><span>🐂 ${points}</span>`;

export function cardRecord(number, points, maximum) {
  return `<span class="card-grade" ${cardAppearance(number,points,maximum)}>${number}번 <small>${points}점</small></span>`;
}
