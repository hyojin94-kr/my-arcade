import { placeCard, rowScore, targetRow } from './rules.js';

export function predictPlacement(rows, card, preceding = [], capacity=5, penalties) {
  const forecast = rows.map(row => row.slice());
  for (const entry of preceding) {
    const row = targetRow(forecast,entry.card);
    if (row < 0) return { waiting:true };
    placeCard(forecast,entry.card,row,capacity,penalties);
  }
  const row = targetRow(forecast,card);
  if (row < 0) return { forced:true };
  const full = forecast[row].length >= capacity;
  return { row, slot:full ? 0 : forecast[row].length, penalty:full ? rowScore(forecast[row],penalties) : 0 };
}

export function cardAdvice(view, cursor, selected) {
  const seat = view.viewerSeat ?? view.own?.seat;
  if (seat == null || view.handoff) return null;
  const current = view.reveal.findIndex(entry=>entry.seat===seat);
  if (current >= 0) {
    const card = view.reveal[current].card;
    const placements = view.events.slice(0,cursor).filter(event=>event.round===view.round);
    const landed = placements.find(event=>event.seat===seat);
    if (landed) return { card, rank:current+1, total:view.reveal.length, landed:landed.row };
    const moved = new Set(placements.map(event=>event.seat));
    const preceding = view.reveal.slice(0,current).filter(entry=>!moved.has(entry.seat));
    return { card, rank:current+1, total:view.reveal.length, remaining:preceding.length, ...predictPlacement(view.rows,card,preceding,view.rules?.capacity,view.penalties) };
  }
  const card = view.phase === 'pick' ? selected ?? view.own?.pick : null;
  return card == null ? null : { card, ...predictPlacement(view.rows,card,[],view.rules?.capacity,view.penalties) };
}
