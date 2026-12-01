import { cardFace, laneEvents, stackCards } from './table-cards.js';
import { lanesFor } from './settings.js';
import { placement } from './rules.js';

const guidance = {forward:'배치 가능',relay:'교차 가능',return:'역방향 가능'};

function arrange(parent,nodes) {
  let current = parent.firstElementChild;
  for (const node of nodes) {
    if (node===current) current = node.nextElementSibling;
    else parent.insertBefore(node,current);
  }
  while (current) {
    const next = current.nextElementSibling;
    current.remove();
    current = next;
  }
}

export function createTable($) {
  const hand = new Map();
  const seats = new Map();
  let match, laneNodes = [], lanes = [], piles = [], turn = 0;

  function ensure(view) {
    if (match===view.id) return false;
    match = view.id;
    hand.clear();
    seats.clear();
    for (const id of ['hand','seats-top','seats-left','seats-right','own-seat']) $(id).replaceChildren();
    lanes = lanesFor(view.settings);
    $('lanes').dataset.size = lanes.length;
    $('lanes').innerHTML = lanes.map(({id,label,icon},index) =>
      `<div class="ll-pile-slot" data-slot="${index}"><button class="ll-lane" type="button" data-lane="${index}" data-direction="${id}" ${index && lanes[index-1].id!==id ? 'data-group-start' : ''}>
        <span class="ll-lane-label"><span class="ll-symbol" aria-hidden="true">${icon}</span>${label}</span>
        <span class="ll-stack"></span><span class="ll-intent ll-back" aria-hidden="true" hidden></span><small class="ll-lane-status"></small></button>
        <button class="ll-pile-history" type="button" aria-label="${label} 기록" aria-controls="pile-history" aria-expanded="false" data-label="${label}"><span aria-hidden="true">≡</span></button><span class="ll-pile-signal" role="img" hidden></span></div>`).join('');
    laneNodes = [...$('lanes').querySelectorAll('.ll-lane')];
    return true;
  }

  function paintPile(index) {
    const pile = laneNodes[index].querySelector('.ll-stack');
    pile.toggleAttribute('data-buried',piles[index].length>4);
    pile.innerHTML = stackCards(lanes[index].anchor,piles[index]);
    colorCards(pile);
  }

  function colorCards(pile) {
    for (const card of pile.querySelectorAll('[data-turn]')) {
      const age = turn-Number(card.dataset.turn);
      card.dataset.ownerAge = age<=0 ? 'current' : age===1 ? 'previous' : 'older';
    }
  }

  function updateTurn(value) {
    if (turn===value) return;
    turn = value;
    for (const lane of laneNodes) colorCards(lane);
  }

  function destination(index) {
    const lane = laneNodes[index];
    const rect = lane.querySelector('.ll-stack').getBoundingClientRect();
    const styles = getComputedStyle(lane);
    const offset = Math.min(3,piles[index].length+1);
    return {left:rect.left+offset*parseFloat(styles.getPropertyValue('--pile-x')),
      top:rect.top+offset*parseFloat(styles.getPropertyValue('--pile-y')),width:rect.width};
  }

  function deck(remaining,total) {
    const draw = $('draw-pile');
    draw.dataset.thickness = remaining ? Math.ceil(remaining/total*3) : 0;
    $('draw-count').textContent = remaining;
    draw.setAttribute('aria-label',`드로우 더미 · ${remaining}장`);
  }

  function reset(view) {
    ensure(view);
    turn = view.turn;
    piles = laneEvents(view.history,lanes.length);
    for (const index of lanes.keys()) paintPile(index);
  }

  function land(event) {
    piles[event.lane].push(event);
    paintPile(event.lane);
    return laneNodes[event.lane].querySelector('.ll-top');
  }

  function updateSeats(view,bottom) {
    const nearby = view.players.map((_,index) => index).filter(index => index!==bottom);
    const groups = {top:nearby,left:[],right:[],own:[bottom]};
    if (nearby.length>=3) {
      groups.left.push(nearby.shift());
      groups.right.push(nearby.pop());
    }
    for (const [index,player] of view.players.entries()) {
      if (!seats.has(index)) {
        const node = document.createElement('div');
        node.className = 'll-seat';
        node.dataset.seat = index;
        node.innerHTML = '<span class="ll-player-dot" aria-hidden="true"></span><span class="ll-seat-text"><b></b><small></small></span><span class="ll-seat-signal" role="img" hidden>◇</span>';
        seats.set(index,node);
      }
      const node = seats.get(index);
      node.setAttribute('aria-current',String(index===view.seat));
      node.querySelector('b').textContent = player.name;
      const type = player.substitute ? 'NPC 대체 중' : player.level==='human' ? '플레이어' : 'NPC';
      node.querySelector('small').textContent = `${type} · ${player.count}장`;
    }
    for (const [position,indices] of Object.entries(groups)) {
      arrange($(position==='own' ? 'own-seat' : `seats-${position}`),indices.map(index => seats.get(index)));
    }
  }

  function updateHand(view,playing,selected,order) {
    const cards = order==='deal' ? view.hand : [...view.hand].sort((a,b) => order==='asc' ? a-b : b-a);
    const held = new Set(cards);
    for (const [card,node] of hand) {
      if (held.has(card)) continue;
      node.remove();
      hand.delete(card);
    }
    const nodes = cards.map(card => {
      if (!hand.has(card)) {
        const node = document.createElement('button');
        node.type = 'button';
        node.className = 'll-card';
        node.dataset.card = card;
        node.innerHTML = cardFace(card);
        hand.set(card,node);
      }
      const node = hand.get(card);
      node.disabled = !playing;

      node.setAttribute('aria-pressed',String(card===selected));
      return node;
    });
    arrange($('hand'),nodes);
  }

  function highlights(view,selected,playing,assist,over = null) {
    const card = Number.isInteger(selected) ? selected : null;
    for (const [index,node] of laneNodes.entries()) {
      const kind = playing && card!==null ? placement(view.tops,view.charge,card,index,view.settings) : null;
      node.disabled = !playing;
      node.toggleAttribute('data-over',Boolean(kind && over===index));
      node.setAttribute('aria-label',`${lanes[index].label} ${view.tops[index]}${kind && assist ? ` · ${guidance[kind]}` : ''}`);
      if (kind && assist) node.dataset.kind = kind;
      else delete node.dataset.kind;
      node.querySelector('small').textContent = kind && assist ? guidance[kind] : '';
    }
  }

  function showSignals(entries) {
    const bySeat = new Map(entries.map(entry => [entry.seat,entry]));
    const byLane = new Map(entries.map(entry => [entry.lane,entry]));
    function paint(marker,entry) {
      marker.hidden = !entry;
      if (!entry) return;
      marker.dataset.owner = entry.seat;
      marker.textContent = entry.icon;
      marker.title = marker.ariaLabel = `${entry.name} · ${entry.text}`;
    }
    for (const [index,node] of seats) paint(node.querySelector('.ll-seat-signal'),bySeat.get(index));
    for (const [index,lane] of laneNodes.entries()) paint(lane.parentElement.querySelector('.ll-pile-signal'),byLane.get(index));
  }

  function preview(lane,seat) {
    for (const [index,node] of laneNodes.entries()) {
      const ghost = node.querySelector('.ll-intent');
      ghost.hidden = index!==lane;
      if (index===lane) ghost.dataset.owner = seat;
    }
  }

  return {ensure,reset,land,deck,destination,updateSeats,updateHand,highlights,preview,updateTurn,showSignals,
    events:index => piles[index] ?? [],
    handNodes:() => hand,
    hasArrivals:() => [...hand.values()].some(node => node.hasAttribute('data-arriving')),
    handPositions:() => new Map([...hand].map(([card,node]) => [card,node.getBoundingClientRect()])),
    arrivals(cards) { for (const card of cards) hand.get(card)?.setAttribute('data-arriving',''); },
    clearArrival() { for (const node of hand.values()) delete node.dataset.arriving; },
    card:card => hand.get(card), lane:index => laneNodes[index], seat:index => seats.get(index)};
}
