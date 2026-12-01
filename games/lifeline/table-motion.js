import { cardFace } from './table-cards.js';

const at = (rect) => ({left:`${rect.left}px`,top:`${rect.top}px`,width:`${rect.width}px`});

export function createTableMotion({board,drawStack,duration,onPlace,onDraw,onReveal,onIdle}) {
  const queue = [];
  const effects = new Map();
  const reflows = new Map();
  const fresh = new Map();
  let runId = 0;
  let running = false;

  function animate(node,frames,timing,temporary = false) {
    const animation = node.animate(frames,timing);
    effects.set(animation,temporary ? node : null);
    return animation.finished.then(() => true,() => false).finally(() => {
      effects.delete(animation);
      if (temporary) node.remove();
    });
  }

  function ghost(rect,body,className) {
    const node = document.createElement('span');
    node.className = `ll-ghost ${className}`;
    node.setAttribute('aria-hidden','true');
    node.innerHTML = body;
    Object.assign(node.style,at(rect));
    document.body.append(node);
    return node;
  }

  function travel(from,to,body,options) {
    const {length,delay,className,bend} = options;
    const node = ghost(from,body,className);
    const x = to.left-from.left, y = to.top-from.top, scale = to.width/from.width;
    return animate(node,[
      {transform:'translate3d(0,0,0) rotate(-3deg) scale(1)'},
      {transform:`translate3d(${x*.67}px,${y*.68-bend}px,0) rotate(2deg) scale(${1+(scale-1)*.62})`,offset:.68},
      {transform:`translate3d(${x}px,${y}px,0) rotate(0) scale(${scale})`},
    ],{duration:length,delay,easing:'cubic-bezier(.22,.65,.26,1)',fill:'both'},true);
  }

  function seatRect(seat,width) {
    const rect = board.seat(seat)?.getBoundingClientRect();
    if (!rect?.width) return null;
    return {left:rect.left+(rect.width-width)/2,top:rect.top+(rect.height-width*1.4)/2,width};
  }

  async function place(step, length, run) {
    const {event,origin} = step;
    const target = board.destination(event.lane);
    const source = origin ?? (target && seatRect(event.seat,Math.min(63,target.width)));
    const seat = board.seat(event.seat);
    if (seat) animate(seat,[{outline:'2px solid var(--seat-tint)',outlineOffset:'1px'},{outline:'2px solid transparent',outlineOffset:'3px'}],
      {duration:length,easing:'ease-out'});
    if (target?.width && source?.width) await travel(source,target,cardFace(event.card),
      {length,delay:0,className:'ll-flight ll-submission',bend:15});
    if (run!==runId) return;
    const top = board.land(event);
    top.dataset.recent = '';
    const reverse = event.kind==='return';
    onPlace(event);
    const finished = animate(top,[{scale:reverse ? '1.075' : '1.05'},{scale:'.984',offset:.46},{scale:'1'}],
      {duration:Math.min(175,length),easing:'ease-out'});
    finished.then(() => { delete top.dataset.recent; });
  }

  function showDraw(card) {
    const node = board.card(card);
    if (!node?.isConnected) return;
    clearTimeout(fresh.get(node));
    node.setAttribute('data-fresh','');
    fresh.set(node,setTimeout(() => {
      node.removeAttribute('data-fresh');
      fresh.delete(node);
    },1000));
  }

  async function draw(step,length,run) {
    const from = drawStack.getBoundingClientRect();
    board.deck(step.remaining,step.total);
    onDraw();
    if (!from.width) return;
    await Promise.all(Array.from({length:step.count},async (_,index) => {
      const card = step.faces[index];
      const hand = board.card(card);
      const to = hand?.getBoundingClientRect() ?? seatRect(step.seat,Math.min(38,from.width));
      if (!to?.width) return;
      await travel(from,to,'<span class="ll-back"></span>',
        {length,delay:Math.min(index*44,200),className:'ll-flight ll-drawing',bend:12});
      if (run!==runId || !hand?.isConnected) return;
      const target = hand.getBoundingClientRect();
      const flip = ghost(target,`<span class="ll-back"></span>${cardFace(card)}`,'ll-turnover');
      await animate(flip,[{transform:'perspective(540px) rotateY(0deg)'},{transform:'perspective(540px) rotateY(180deg)'}],
        {duration:Math.min(200,length*.63),easing:'ease-in-out',fill:'both'},true);
      if (run===runId) {
        delete hand.dataset.arriving;
        showDraw(card);
        onReveal();
      }
    }));
  }

  async function play() {
    running = true;
    const run = runId;
    while (queue.length && run===runId) {
      const step = queue.shift();
      const length = Math.max(85,Math.min(480,duration()/(queue.length>5 ? 2.8 : queue.length>1 ? 1.7 : 1.15)));
      if (step.type==='place') await place(step,length,run);
      else await draw(step,Math.min(285,length),run);
    }
    if (run!==runId) return;
    running = false;
    onIdle();
  }

  function append(steps,total) {
    for (const step of steps) queue.push(step.type==='draw' ? {...step,total} : step);
    if (!running && queue.length) play();
  }

  function reflow(before,current) {
    const length = Math.min(235,duration());
    if (!length) return;
    for (const [card,node] of current) {
      const start = before.get(card);
      if (!start || node.hasAttribute('data-arriving') || node.hasAttribute('data-dragging')) continue;
      reflows.get(node)?.cancel();
      const end = node.getBoundingClientRect();
      const x = start.left-end.left, y = start.top-end.top;
      if (Math.abs(x)+Math.abs(y)<1) continue;
      const animation = node.animate([{translate:`${x}px ${y}px`},{translate:'0 0'}],
        {duration:length,easing:'cubic-bezier(.2,.72,.28,1)'});
      reflows.set(node,animation);
      animation.finished.catch(() => {}).finally(() => {
        if (reflows.get(node)===animation) reflows.delete(node);
      });
    }
  }

  function clear() {
    runId++;
    running = false;
    queue.length = 0;
    for (const [animation,node] of effects) { animation.cancel(); node?.remove(); }
    for (const animation of reflows.values()) animation.cancel();
    effects.clear();
    reflows.clear();
    for (const [node,timer] of fresh) {
      clearTimeout(timer);
      node.removeAttribute('data-fresh');
    }
    fresh.clear();
    board.clearArrival();
  }

  return {append,clear,reflow,showDraw,get pending() { return running; },get waiting() { return queue.length; }};
}
