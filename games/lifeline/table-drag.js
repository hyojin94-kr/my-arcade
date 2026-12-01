import { cardFace } from './table-cards.js';

export function installDrag({hand,signal,canPick,canDrop,hover,drop,duration}) {
  let drag, suppressClick = false;
  const effects = new Set();
  const listen = (target,type,handler,options) => target.addEventListener(type,handler,{signal,...options});

  function moveGhost(entry,x,y) {
    entry.x = x-entry.gripX;
    entry.y = y-entry.gripY;
    entry.ghost.style.transform = `translate3d(${entry.x}px,${entry.y}px,0) rotate(-3deg)`;
  }

  function release(entry) {
    entry.ghost.remove();
    delete entry.source.dataset.dragging;
    effects.delete(entry);
  }

  function returnCard(entry) {
    if (!entry.source.isConnected || !duration()) { release(entry); return; }
    const rect = entry.source.getBoundingClientRect();
    entry.animation = entry.ghost.animate([
      {transform:entry.ghost.style.transform},
      {transform:`translate3d(${rect.left}px,${rect.top}px,0)`},
    ],{duration:Math.min(duration(),210),easing:'cubic-bezier(.2,.8,.3,1)',fill:'forwards'});
    entry.animation.finished.then(() => release(entry),() => release(entry));
  }

  function finish(commit = false) {
    if (!drag) return;
    const entry = drag;
    drag = null;
    if (!entry.ghost) return;
    suppressClick = true;
    hover(null,null);
    if (!commit || entry.lane===null || !canDrop(entry.card,entry.lane)) { returnCard(entry); return; }
    const origin = {left:entry.x,top:entry.y,width:entry.rect.width,height:entry.rect.height};
    Promise.resolve(drop(entry.card,entry.lane,origin)).then(accepted => {
      if (!effects.has(entry)) return;
      if (accepted) release(entry); else returnCard(entry);
    },() => { if (effects.has(entry)) returnCard(entry); });
  }

  function reset() {
    drag = null;
    hover(null,null);
    for (const entry of effects) {
      entry.animation?.cancel();
      release(entry);
    }
  }

  listen(document,'pointerdown',() => { suppressClick = false; },{capture:true});
  listen(document,'click',event => {
    if (!suppressClick || !event.detail) return;
    suppressClick = false;
    event.preventDefault();
    event.stopImmediatePropagation();
  },{capture:true});
  listen(hand,'pointerdown',event => {
    const source = event.target.closest('[data-card]:not(:disabled)');
    if (!source || !event.isPrimary || event.button!==0 || drag || !canPick(Number(source.dataset.card))) return;
    const rect = source.getBoundingClientRect();
    drag = {source,card:Number(source.dataset.card),rect,pointer:event.pointerId,
      gripX:event.clientX-rect.left,gripY:event.clientY-rect.top,startX:event.clientX,startY:event.clientY,lane:null};
  });
  listen(window,'pointermove',event => {
    if (!drag || drag.pointer!==event.pointerId) return;
    if (!drag.ghost) {
      if (Math.hypot(event.clientX-drag.startX,event.clientY-drag.startY)<7) return;
      if (!canPick(drag.card)) { drag = null; return; }
      drag.source.setPointerCapture(event.pointerId);
      drag.source.dataset.dragging = '';
      drag.ghost = document.createElement('span');
      drag.ghost.className = 'll-ghost ll-held-card';
      drag.ghost.setAttribute('aria-hidden','true');
      drag.ghost.style.setProperty('width',`${drag.rect.width}px`);
      drag.ghost.innerHTML = cardFace(drag.card);
      document.body.append(drag.ghost);
      effects.add(drag);
      hover(drag.card,null);
    }
    event.preventDefault();
    moveGhost(drag,event.clientX,event.clientY);
    const target = document.elementFromPoint(event.clientX,event.clientY)?.closest('[data-lane].ll-lane');
    const candidate = target && canDrop(drag.card,Number(target.dataset.lane)) ? Number(target.dataset.lane) : null;
    if (candidate!==drag.lane) {
      drag.lane = candidate;
      hover(drag.card,candidate);
    }
  },{passive:false});
  listen(window,'pointerup',event => { if (drag?.pointer===event.pointerId) finish(true); });
  listen(window,'pointercancel',event => { if (drag?.pointer===event.pointerId) finish(); });
  listen(window,'blur',() => finish());
  listen(window,'keydown',event => {
    if (event.key==='Escape' && drag?.ghost) { event.stopPropagation(); finish(); }
  },{capture:true});
  signal.addEventListener('abort',reset,{once:true});
  return {reset,cancel:() => finish()};
}
