import { bull, dealNumber, rowScore } from './rules.js';
import { pointsForDeal } from './variants.js';
import { cardAppearance, cardBody } from './card-appearance.js';
export { cardTone, cardBody } from './card-appearance.js';
import { effect } from './effects.js?v=2.1';
import { penaltyIntensity, penaltyOutcomes } from './cinematic.js';
import { escapeHtml } from '../../shared/dom.js';
import { removeAfter } from '../../shared/page-scope.js';

const colors = ['#9dbfd3', '#d8a5b9', '#e2bc80', '#a0c3ab', '#b9abd4', '#e6a78b'];
export const accent = seat => colors[seat] ? `style="--accent:${colors[seat]}"` : '';
const reducedMotion = () => matchMedia('(prefers-reduced-motion: reduce)').matches;
const cardStyle = (number, points, maximum, seat, viewer) =>
  `${cardAppearance(number,points,maximum)} ${accent(seat)}${seat === viewer ? ' data-own="true"' : ''}`;

function delay(ms, signal) {
  if (signal.aborted) return Promise.resolve();
  return new Promise(resolve => {
    const finish = () => {
      clearTimeout(timer);
      signal.removeEventListener('abort', finish);
      resolve();
    };
    const timer = setTimeout(finish, ms);
    signal.addEventListener('abort', finish, { once: true });
  });
}

async function animate(node, frames, timing, signal) {
  if (signal.aborted || !node) return;
  if (reducedMotion()) return delay(timing.duration,signal);
  const animation = node.animate(frames, timing);
  const stop = () => animation.cancel();
  signal.addEventListener('abort', stop, { once: true });
  try { await animation.finished; }
  catch { /* The current table snapshot superseded the animation. */ }
  finally { signal.removeEventListener('abort', stop); }
}

function seatStatus(view, seat) {
  if (view.substitutes?.[seat]) return ['NPC 대체', 'away'];
  if (view.players[seat].level !== 'human') return view.phase === 'pick'
    ? view.picked[seat] ? ['NPC · 선택 완료','ready'] : ['NPC 판단 중',''] : ['NPC',''];
  if (view.phase === 'take' && view.pending.seat === seat) return ['줄 선택 중', ''];
  if (view.phase === 'round-end') return view.roundReady?.[seat] ? ['✓ 준비 완료','ready'] : ['결과 확인 중',''];
  if (view.phase === 'pick') {
    if (view.picked[seat]) return ['✓ 선택 완료','ready'];
    return [view.own?.seat===seat ? '내 차례 · 선택 가능':'◷ 카드 선택 중','choosing'];
  }
  return view.phase === 'placing' ? ['배치 중', ''] : ['', ''];
}

export function createPresenter({ scores, board, reveal, layer, audio, speed, quality = ()=>'high', onOutcome }) {
  let roster;
  let plaques;

  function duration(ms) {
    return Math.round(ms * speed() / 1500);
  }

  function drawScores(view, showState = true) {
    const nextRoster = JSON.stringify(view.players.map(player=>[player.id,player.name]));
    if (roster !== nextRoster) {
      const seats = view.players.map((player, seat) => {
        const name = escapeHtml(player.name);
        return `<div class="score" data-seat="${seat}" ${accent(seat)}>
          <span class="score-name"><small class="seat-rank"></small><span class="seat-online" role="img" hidden></span><span title="${name}">${name}</span></span>
          <b></b><small class="seat-state" hidden></small>
        </div>`;
      });
      const split = Math.ceil(seats.length/2);
      scores.innerHTML = `<div class="score-rail rail-left">${seats.slice(0,split).join('')}</div>
        <div class="score-rail rail-right">${seats.slice(split).join('')}</div>`;
      plaques = Array.from(scores.querySelectorAll('.score'),element=>({
        element, points:element.querySelector('b'), state:element.querySelector('.seat-state'),
        indicator:element.querySelector('.seat-online'), rank:element.querySelector('.seat-rank'),
      }));
      roster = nextRoster;
    }
    const viewer = view.viewerSeat ?? view.own?.seat;
    for (const [seat,player] of view.players.entries()) {
      const [label, status] = showState ? seatStatus(view, seat) : ['', ''];
      const connected = showState && view.present && player.level === 'human' ? view.present.includes(player.id) : null;
      const {element, points, state, indicator, rank} = plaques[seat];
      const position = 1+view.scores.filter(score=>score<view.scores[seat]).length;
      rank.hidden = !showState;
      rank.textContent = position+'위';
      element.dataset.status = status;
      element.toggleAttribute('data-own',seat === viewer);
      points.textContent = `${view.scores[seat]}점`;
      state.hidden = !label;
      state.className = `seat-state ${status}`;
      state.textContent = label;
      indicator.hidden = connected == null;
      if (!indicator.hidden) {
        const connectionLabel = connected ? '연결됨' : '연결 끊김';
        indicator.classList.toggle('connected',connected);
        indicator.setAttribute('aria-label',connectionLabel);
        indicator.title = connectionLabel;
      }
    }
  }

  function drawBoard(view, count, { allowTake = false, fresh, emptyRow } = {}) {
    const owners = new Map(view.events.slice(0,count).filter(event=>dealNumber(event.round)===dealNumber(view.round)).map(event => [event.card, event.seat]));
    const viewer = view.viewerSeat ?? view.own?.seat;
    const capacity=view.rules?.capacity ?? 5;
    const penalties=pointsForDeal(view,dealNumber(view.round)-1);
    board.style.setProperty('--board-rows',view.rows.length);
    board.style.setProperty('--row-capacity',capacity);
    board.classList.toggle('dense-board',view.rows.length>4 || capacity>5);
    board.innerHTML = view.rows.map((row, index) => {
      const shown = index === emptyRow ? [] : row;
      const controls = allowTake ? `<button class="button take" type="button" data-action="take" data-row="${index}"
        aria-label="${index + 1}줄 가져가기, ${rowScore(row,penalties)}점">${rowScore(row,penalties)}점</button>` : '';
      return `<div class="row ${shown.length >= capacity ? 'row-risk' : ''}" data-row-index="${index}"><span class="row-label">${index + 1}줄<small>${rowScore(shown,penalties)}점</small></span>
        ${Array.from({ length:capacity }, (_, slot) => {
          const card = shown[slot];
          if (card === undefined) return `<div class="empty" data-slot="${slot}" aria-hidden="true">·</div>`;
          if (card === null) return `<div class="card masked-card" data-slot="${slot}" aria-hidden="true"></div>`;
          const point=penalties?.[card] ?? bull(card);
          return `<div class="card ${fresh === card ? 'fresh' : ''}" data-slot="${slot}" ${cardStyle(card,point,view.rules?.penaltyMax,owners.get(card),viewer)}>${cardBody(card,point)}</div>`;
        }).join('')}${controls}</div>`;
    }).join('');
  }

  function drawReveal(view, count, masked = false) {
    const moved = new Set(view.events.slice(0,count).filter(event => event.round === view.round).map(event => event.seat));
    const viewer = view.viewerSeat ?? view.own?.seat;
    const remaining = view.reveal.filter(entry => !moved.has(entry.seat));
    if (masked) remaining.sort((a,b) => a.seat - b.seat);
    reveal.hidden = !remaining.length;
    reveal.innerHTML = remaining.map(({ card,seat,points=bull(card) }) => `
      <div class="revealed" data-seat="${seat}" ${seat === viewer ? 'data-own="true"' : ''} ${accent(seat)}>
        <span>${escapeHtml(view.players[seat].name)}${seat === viewer ? ' <small class="own-tag">내 카드</small>' : ''}</span>
        ${masked ? '' : orderBadge(view,seat)}
        <div class="card-turn ${masked && seat !== viewer ? 'face-down' : ''}">
          <div class="card card-front" ${cardStyle(card,points,view.rules?.penaltyMax,seat,viewer)}${masked && seat !== viewer ? ' aria-hidden="true"' : ''}>${cardBody(card,points)}</div>
          ${masked && seat !== viewer ? '<div class="card card-back" aria-hidden="true"></div>' : ''}
        </div>
      </div>`).join('');
  }

  function orderBadge(view,seat) {
    const order = view.reveal.findIndex(entry=>entry.seat===seat)+1;
    return `<small class="turn-order" aria-label="${order}번째 배치">${order}</small>`;
  }

  async function disclose(view, count, signal) {
    drawReveal(view,count,true);
    await delay(duration(500),signal);
    if (signal.aborted) return;
    audio.play('reveal');
    const flipped = [...reveal.querySelectorAll('.face-down')];
    await Promise.all(flipped.map(async node => {
      await animate(node,[{ transform:'rotateY(180deg) scale(.985)' },{ transform:'rotateY(92deg) scale(1.035)',offset:.47 },{ transform:'rotateY(0) scale(1)' }],
        {duration:duration(520), easing:'ease-in-out', fill:'forwards'},signal);
      node.classList.remove('face-down');
      node.querySelector('.card-front').removeAttribute('aria-hidden');
      node.getAnimations().forEach(animation => animation.cancel());
    }));
    if (signal.aborted) return;
    const prior = new Map([...reveal.children].map(node => [Number(node.dataset.seat),node.getBoundingClientRect()]));
    for (const { seat } of view.reveal) {
      const node = reveal.querySelector(`[data-seat="${seat}"]`);
      if (node) reveal.append(node);
    }
    await Promise.all([...reveal.children].map(node => {
      const origin = prior.get(Number(node.dataset.seat));
      const end = node.getBoundingClientRect();
      return animate(node,[{transform:`translate(${origin.left-end.left}px,${origin.top-end.top}px)`},{transform:'none'}],
        {duration:duration(780),easing:'cubic-bezier(.16,.7,.29,1)'},signal);
    }));
    if (!signal.aborted) {
      for (const node of reveal.children) node.insertAdjacentHTML('afterbegin',orderBadge(view,Number(node.dataset.seat)));
    }
  }

  function frame(source, target) {
    if (!source || !target || reducedMotion()) return;
    if (layer === document.body && document.documentElement.dataset.layout === 'landscape') return;
    const a = source.getBoundingClientRect();
    const b = target.getBoundingClientRect();
    const top = Math.min(a.top,b.top);
    const bottom = Math.max(a.bottom,b.bottom);
    const box = layer instanceof HTMLDialogElement ? layer.getBoundingClientRect() : {top:0,bottom:innerHeight};
    if (top >= box.top + 12 && bottom <= box.bottom - 12) return;
    const jump = bottom - top > box.bottom - box.top - 24 ? b.top - box.top - 40
      : (top + bottom - box.top - box.bottom) / 2;
    (layer instanceof HTMLDialogElement ? layer : window).scrollBy({top:jump,behavior:'instant'});
  }

  async function fly(source, target, ms, signal, shrink = 1, pile = null) {
    if (!source || !target || signal.aborted || reducedMotion()) return delay(ms,signal);
    const box=source.getBoundingClientRect();
    const end=target.getBoundingClientRect();
    if (!box.width || !end.width) return delay(ms,signal);
    const card=source.cloneNode(true);
    card.classList.remove('card-front','fresh');
    card.classList.add('flying-card');
    card.setAttribute('aria-hidden','true');
    card.style.width=box.width+'px';
    card.style.height=box.height+'px';
    source.classList.add('flight-source');
    layer.append(card);
    const x=end.left+end.width*(1-shrink)/2;
    const y=end.top+end.height*(1-shrink)/2;
    const scaleX=end.width*shrink/box.width;
    const scaleY=end.height*shrink/box.height;
    const frames=[
      {transform:`translate3d(${box.left}px,${box.top}px,0)`},
      {transform:pile
        ? `translate3d(${pile.left-box.width/2}px,${pile.top-box.height/2}px,0) scale(.82) rotate(7deg)`
        : `translate3d(${(box.left+x)/2}px,${(box.top+y)/2-11}px,0) rotate(4deg)`,offset:pile?.offset ?? .46},
      {transform:`translate3d(${x}px,${y}px,0) scale(${scaleX},${scaleY})`},
    ];
    try {
      await animate(card,frames,{duration:ms,easing:'cubic-bezier(.29,.08,.22,.98)',fill:'forwards'},signal);
    } finally {
      card.remove();
      source.classList.remove('flight-source');
    }
  }

  async function collect(row, score, event, from, signal, intensity) {
    if (!score || signal.aborted) return;
    row.classList.add('penalty');
    row.dataset.impact=intensity;
    const entries = [...row.querySelectorAll('.card')];
    entries.forEach(card => card.classList.add('penalty-card'));
    frame(entries[0],score);
    effect(row,event,false,{layer,signal,quality:quality(),intensity});
    if (intensity!=='none') audio.play('penalty-'+intensity);
    const bounds=row.getBoundingClientRect();
    const pile={left:bounds.left+bounds.width*.62,top:bounds.top+bounds.height*.52,offset:.34};
    await Promise.all(entries.map(async (entry,index) => {
      await delay(duration(index*46),signal);
      await fly(entry,score,duration(530),signal,.48,{...pile,top:pile.top+index*1.1});
    }));
    if (signal.aborted) return;
    const pop = document.createElement('strong');
    pop.className = 'score-gain';
    pop.dataset.impact = intensity;
    pop.textContent=`${event.penalty>0?'+':''}${event.penalty}점`;
    score.querySelector('.score-gain')?.remove();
    score.append(pop);
    removeAfter(pop,850,signal);
    await countUp(score,event,from,signal);
    await delay(duration(80),signal);
  }

  async function countUp(score,event,from,signal) {
    const number = score.querySelector('b');
    const total = event.scores[event.seat];
    const started = performance.now();
    const time = duration(170);
    if (reducedMotion()) {
      number.textContent=total+'점';
      return delay(time,signal);
    }
    await new Promise(resolve => {
      let request;
      const finish = () => {
        cancelAnimationFrame(request);
        signal.removeEventListener('abort',finish);
        resolve();
      };
      const tick = now => {
        if (signal.aborted) return finish();
        const progress = Math.min(1,(now-started)/Math.max(1,time));
        number.textContent = `${Math.round(from+(total-from)*progress)}점`;
        if (progress < 1) request = requestAnimationFrame(tick);
        else finish();
      };
      signal.addEventListener('abort',finish,{once:true});
      request = requestAnimationFrame(tick);
    });
  }

  async function place(view, event, count, signal) {
    const row = board.children[event.row];
    const source = reveal.querySelector(`[data-seat="${event.seat}"] .card-front`);
    const score = scores.querySelector(`[data-seat="${event.seat}"]`);
    const intensity=penaltyIntensity(event.penalty,view.rules);
    const taken=event.taken?.length || event.taken===undefined && event.penalty>0;
    const index=taken ? 0 : view.rows[event.row].length;
    const destination = () => board.children[event.row]?.querySelector(`[data-slot="${index}"]`);
    frame(source,destination());
    source?.closest('.revealed')?.classList.add('active');
    row.classList.add('target');
    destination()?.classList.add('slot-target');
    await delay(duration(300),signal);
    if (signal.aborted) return;
    if (taken) {
      await collect(row,score,event,view.scores[event.seat],signal,intensity);
      if (signal.aborted) return;
      drawBoard(view,count,{emptyRow:event.row});
      board.children[event.row].classList.add('target');
      destination()?.classList.add('slot-target');
    }
    frame(source,destination());
    await fly(source,destination(),duration(520),signal);
    if (signal.aborted) return;
    const landed = { ...view, rows:event.rows, scores:event.scores };
    drawBoard(landed,count+1,{fresh:event.card});
    drawScores(landed,layer === document.body);
    source?.closest('.revealed')?.remove();
    reveal.hidden = reveal.children.length === 0;
    effect(board.children[event.row],event,true,{layer,signal,quality:quality(),intensity});
    audio.play('place');
    const modifiers=penaltyOutcomes(event);
    if (modifiers.length) {
      if (onOutcome) onOutcome(event,modifiers);
      else for (const result of modifiers) audio.play(result.cue);
    }
    await delay(duration(200),signal);
  }

  function draw(view, count, options = {}) {
    drawScores(view,options.showState);
    drawBoard(view,count,options);
    drawReveal(view,count);
    if (view.phase === 'take') reveal.querySelector(`[data-seat="${view.pending.seat}"]`)?.classList.add('active');
  }

  return { draw, drawScores, disclose, place };
}
