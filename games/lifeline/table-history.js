import { escapeHtml } from '../../shared/dom.js';

export const placementNames = {forward:'일반 배치',relay:'교차 배치',return:'역방향 배치'};

export function actionLabel(event,players,lane) {
  return `<span class="ll-actor" data-owner="${event.seat}">${escapeHtml(players[event.seat].name)}</span>`+
    ` <span>${event.previous} → ${event.card}${lane ? ` · ${lane}` : ''}</span>`+
    ` <span class="ll-action-meta" data-play="${event.kind}">${event.turn}턴 · ${placementNames[event.kind]}</span>`;
}

export function pileHistory({lanes,panel,events,view,signal}) {
  let active = null, pinned = false, dragging = false;
  const listen = (element,type,fn) => element.addEventListener(type,fn,{signal});
  const item = index => lanes.children[index];
  const trigger = index => item(index)?.querySelector('.ll-pile-history');

  function close(restoreFocus = false) {
    const button = trigger(active);
    button?.setAttribute('aria-expanded','false');
    active = null;
    pinned = false;
    panel.hidden = true;
    if (restoreFocus) button?.focus({preventScroll:true});
  }

  function position() {
    if (active===null) return;
    const rect = item(active).getBoundingClientRect();
    const width = panel.offsetWidth;
    const height = panel.offsetHeight;
    const spaceBelow = innerHeight-rect.bottom;
    const spaceAbove = rect.top;
    const y = spaceBelow>=height+6 || spaceBelow>=spaceAbove ? rect.bottom+6 : rect.top-height-6;
    panel.style.left = `${Math.max(8,Math.min(innerWidth-width-8,rect.left+(rect.width-width)/2))}px`;
    panel.style.top = `${Math.max(8,Math.min(innerHeight-height-8,y))}px`;
  }

  function refresh() {
    if (active===null || !item(active)) return;
    const moves = events(active).slice(-4).reverse();
    panel.querySelector('h3').textContent = `${trigger(active).dataset.label} 기록`;
    panel.querySelector('ol').innerHTML = moves.map(event => `<li>${actionLabel(event,view().players)}</li>`).join('');
    panel.querySelector('p').hidden = moves.length>0;
    position();
  }

  function open(index,keep) {
    if (!view() || dragging || !keep && (pinned || !events(index).length)) return;
    close();
    active = index;
    pinned = keep;
    panel.hidden = false;
    panel.toggleAttribute('data-pinned',keep);
    trigger(index).setAttribute('aria-expanded','true');
    refresh();
  }

  listen(lanes,'pointerover',event => {
    const lane = event.target.closest('.ll-pile-slot');
    if (event.pointerType==='mouse' && lane && !lane.contains(event.relatedTarget)) open(Number(lane.dataset.slot),false);
  });
  listen(lanes,'pointerout',event => {
    if (!pinned && active!==null && !item(active)?.contains(event.relatedTarget)) close();
  });
  listen(lanes,'click',event => {
    const button = event.target.closest('.ll-pile-history');
    if (!button) return;
    const index = Number(button.closest('.ll-pile-slot').dataset.slot);
    if (pinned && active===index) close();
    else open(index,true);
  });
  listen(document,'pointerdown',event => {
    if (!event.target.closest('.ll-pile-history') && !panel.contains(event.target)) close();
  });
  listen(document,'keydown',event => {
    if (event.key!=='Escape' || active===null) return;
    event.preventDefault();
    event.stopPropagation();
    close(pinned);
  });
  addEventListener('scroll',position,{signal,passive:true});
  addEventListener('resize',position,{signal});
  return {refresh,close,dragging(value) { dragging = value; if (value) close(); }};
}
