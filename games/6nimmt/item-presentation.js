import { ITEMS } from './items.js';

const pendingEffects = new Set(['blackout','steal','seal']);
const noticeTime = 1800;
const lifetime = 2450;
const visibleLimit = () => document.documentElement.dataset.layout==='desktop'?3:2;
const seenKey = 'my-arcade-6nimmt-seen-items';

export function itemEventText(event, players) {
  const item = ITEMS[event.key];
  if (!item || !players[event.seat]) return '';
  const target = players[event.target]?.name ?? (Number.isInteger(event.row) ? (event.row+1)+'줄' : '');
  return [players[event.seat].name, item.icon+' '+item.name, target, pendingEffects.has(event.key)?'다음 턴':'']
    .filter(Boolean).join(' · ');
}

export function bindItemPresentation({game, board, scores, feed, history, audio, quality}) {
  const effectsLayer = document.createElement('div');
  effectsLayer.className = 'item-effects-layer';
  effectsLayer.setAttribute('aria-hidden','true');
  game.append(effectsLayer);
  const queue = [];
  const effects = new Set();
  const waiting = new Set();
  let match, count = 0, timer, current;
  const plaque = seat => scores.querySelector('[data-seat="'+seat+'"]');
  const row = index => board.querySelector('[data-row-index="'+index+'"]');
  const reduced = () => matchMedia('(prefers-reduced-motion: reduce)').matches;

  function decorate(view) {
    for (const participant of scores.querySelectorAll('.score')) {
      const seat = Number(participant.dataset.seat);
      const applied = view.effects?.filter(effect=>effect.target===seat || effect.seat===seat && ['shield','gamble'].includes(effect.key)) ?? [];
      const kinds = [...new Set(applied.map(effect=>effect.key))];
      const label = kinds.map(key=>ITEMS[key].name).join(' · ');
      participant.dataset.itemEffects = kinds.join(' ');
      let marker = participant.querySelector('.seat-item-state');
      if (!marker && kinds.length) {
        marker = document.createElement('span');
        marker.className = 'seat-item-state';
        participant.append(marker);
      }
      if (marker) {
        marker.hidden = !kinds.length;
        const icons = kinds.map(key=>ITEMS[key].icon).join('');
        if (marker.textContent !== icons) marker.textContent = icons;
        marker.setAttribute('aria-label',label+' · 이번 턴 종료까지');
        marker.title = label+' · 이번 턴 종료까지';
      }
    }
    for (const lane of board.querySelectorAll('[data-row-index]')) {
      lane.toggleAttribute('data-item-trap',(view.effects ?? []).some(effect=>effect.key==='trap' && effect.row===Number(lane.dataset.rowIndex)));
    }
    const inventory = document.getElementById('item-controls');
    const sealed = view.effects?.some(effect=>effect.key==='seal' && effect.target===view.own?.seat);
    inventory.toggleAttribute('data-sealed',Boolean(sealed));
    for (const entry of effects) highlight(entry);
  }

  function mark(node, kind) {
    if (!node) return;
    node.dataset[kind] = String(Number(node.dataset[kind] ?? 0)+1);
    return () => {
      if (Number(node.dataset[kind])<=1) delete node.dataset[kind];
      else node.dataset[kind] = String(Number(node.dataset[kind])-1);
    };
  }

  function flash(key, anchor, target) {
    if (!anchor) return;
    const source = anchor.getBoundingClientRect();
    const end = target?.getBoundingClientRect();
    const origin = { x:source.x+source.width/2, y:source.y+source.height/2 };
    const node = document.createElement('div');
    node.className = 'item-burst';
    node.dataset.item = key;
    node.style.left = origin.x+'px';
    node.style.top = origin.y+'px';
    const icon = document.createElement('span');
    icon.className = 'item-glyph';
    icon.textContent = ITEMS[key]?.icon ?? '✦';
    node.append(icon);
    if (!reduced() && quality() !== 'low') {
      if (end) {
        const dx = end.x+end.width/2-origin.x;
        const dy = end.y+end.height/2-origin.y;
        node.style.setProperty('--item-dx',dx+'px');
        node.style.setProperty('--item-dy',dy+'px');
        const thread = document.createElement('i');
        thread.className = 'item-thread';
        thread.style.width = Math.hypot(dx,dy)+'px';
        thread.style.rotate = Math.atan2(dy,dx)+'rad';
        node.append(thread);
        if (key === 'swap' || key === 'change') for (const direction of ['out','back']) {
          const card = document.createElement('i');
          card.className = 'item-cross '+direction;
          node.append(card);
        }
      }
      if (quality() === 'ultra') for (let angle=0;angle<8;angle++) {
        const spark = document.createElement('i');
        spark.className = 'item-speck';
        spark.style.setProperty('--spread',angle*45+'deg');
        node.append(spark);
      }
    }
    effectsLayer.append(node);
    return node;
  }

  function cleanup(entry) {
    entry.banner.remove();
    entry.node?.remove();
    entry.unmark.forEach(remove=>remove?.());
    effects.delete(entry);
  }

  function targets(event) {
    const player = plaque(event.target);
    const focus = event.key==='blackout' ? board : event.key==='change' && event.seat===current.own?.seat
      ? document.getElementById('item-inventory')
      : event.key==='steal' && event.target===current.own?.seat && !document.getElementById('countdown').hidden
        ? document.getElementById('countdown') : Number.isInteger(event.row) ? row(event.row) : player;
    return {player,focus};
  }

  function highlight(entry) {
    const {player,focus} = targets(entry.event);
    const actor = plaque(entry.event.seat);
    if (actor===entry.actor && focus===entry.focus && player===entry.player) return;
    entry.unmark.forEach(remove=>remove?.());
    if (actor) actor.append(entry.logo);
    else entry.logo.remove();
    entry.unmark=[()=>entry.logo.remove(),mark(actor,'itemCast'),mark(focus,'itemTarget'),player!==focus?mark(player,'itemTarget'):null];
    Object.assign(entry,{actor,focus,player});
  }

  function show(event, now) {
    const user = current.players[event.seat]?.name;
    const item = ITEMS[event.key];
    if (!user || !item) return;
    const {focus} = targets(event);
    const name = current.players[event.target]?.name;
    const recipient = name ? name+'에게 ' : Number.isInteger(event.row) ? (event.row+1)+'줄에 ' : '';
    const banner = document.createElement('p');
    banner.className = 'item-banner';
    banner.dataset.item = event.key;
    if (event.cue) banner.dataset.cue=event.cue;
    const logo = document.createElement('span');
    logo.className = 'item-cast-logo';
    logo.textContent = item.icon;
    logo.setAttribute('aria-hidden','true');
    const icon = logo.cloneNode(true);
    icon.className = 'item-banner-icon';
    const suffix = pendingEffects.has(event.key)?' · 다음 턴 적용':'';
    banner.append(icon,event.text ? user+' · '+event.text : user+'이(가) '+recipient+item.name+' 사용!'+suffix);
    feed.append(banner);
    audio.play(event.cue ?? 'item-'+event.key);
    const actor = plaque(event.seat);
    const entry = {
      event, banner, logo, node:flash(event.key,event.cue && event.key==='trap' ? focus : actor,focus),
      noticeEnds:now+noticeTime, expires:now+lifetime, unmark:[],
    };
    highlight(entry);
    effects.add(entry);
  }

  const checkWaiting = () => { for (const check of waiting) check(); };

  function waitForCasts(round, signal) {
    const pending = event => !event.cue && event.turn<=round;
    const hasCasts = () => queue.some(pending) || [...effects].some(entry=>entry.banner.isConnected && pending(entry.event));
    if (signal.aborted || !hasCasts()) return;
    return new Promise(resolve => {
      function check() {
        if (!signal.aborted && hasCasts()) return;
        waiting.delete(check);
        signal.removeEventListener('abort',check);
        resolve();
      }
      waiting.add(check);
      signal.addEventListener('abort',check,{once:true});
    });
  }

  function run() {
    clearTimeout(timer);
    if (document.hidden) { stop(); return; }
    const now = performance.now();
    for (const entry of effects) {
      if (entry.expires<=now) cleanup(entry);
      else if (entry.noticeEnds<=now) entry.banner.remove();
    }
    while (queue.length && feed.children.length<visibleLimit()) show(queue.shift(),now);
    checkWaiting();
    if (effects.size) timer = setTimeout(run,Math.max(0,Math.min(...[...effects].map(entry=>entry.banner.isConnected?entry.noticeEnds:entry.expires))-now));
  }

  function stop() {
    clearTimeout(timer);
    queue.length = 0;
    for (const entry of effects) cleanup(entry);
    checkWaiting();
  }

  function update(view, { initial = false } = {}) {
    const events = view.itemEvents ?? [];
    if (match !== view.id || initial) {
      stop();
      match = view.id;
      count = initial ? events.length : 0;
      if (initial && view.round===1 && !view.events.length) {
        try {
          if (sessionStorage.getItem(seenKey)!==match) count=0;
        } catch { /* A restricted browser seeds from the initial snapshot. */ }
      }
      try { if (match!=='local') sessionStorage.setItem(seenKey,match); }
      catch { /* Live deduplication still works without storage. */ }
    }
    current = view;
    const recent = events.slice(-6).reverse().map(event=>itemEventText(event,view.players)).filter(Boolean);
    if (history.dataset.entries !== JSON.stringify(recent)) {
      history.dataset.entries = JSON.stringify(recent);
      history.replaceChildren(...recent.map(text=>{
        const entry = document.createElement('li');
        entry.textContent = text;
        return entry;
      }));
      history.parentElement.hidden = !recent.length;
    }
    if (!document.hidden && events.length > count) {
      queue.push(...events.slice(count).filter(event=>event.turn>=view.round-1));
      run();
    }
    count = Math.max(count,events.length);
    decorate(view);
  }

  return {
    update, decorate, stop, waitForCasts,
    outcome(seat,{key,text,cue},row) {
      if (document.hidden) return;
      queue.push({key,seat,text,row,cue});
      run();
    },
    reset() {
      stop();
      count = 0;
      match = undefined;
      current = undefined;
      history.replaceChildren();
      delete history.dataset.entries;
      history.parentElement.hidden = true;
    },
  };
}
