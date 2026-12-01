const visibleCards = 4;

export function cardFace(card, classes = '', attributes = '') {
  return `<span class="ll-face ${String(card).length>2 ? 'll-wide' : ''} ${classes}" data-number="${card}" ${attributes}>
    <span class="ll-value">${card}</span><span class="ll-corner" data-number="${card}" aria-hidden="true"></span>
  </span>`;
}

export function stackCards(anchor, events) {
  const tail = events.slice(-visibleCards);
  const cards = tail.length<visibleCards ? [{card:anchor,anchor:true},...tail] : tail;
  return cards.map(({card,anchor:anchorCard,kind,seat,turn},i) => {
    const top = i===cards.length-1;
    return cardFace(card,`ll-stack-card${top ? ' ll-top' : ''}${anchorCard ? ' ll-anchor' : ''}`,
      `style="--pile-offset:${i}" aria-hidden="true"${kind ? ` data-play="${kind}" data-owner="${seat}" data-turn="${turn}"` : ''}`);
  }).join('');
}

export function laneEvents(history, size) {
  const piles = Array.from({length:size}, () => []);
  for (const event of history) piles[event.lane].push(event);
  return piles;
}
