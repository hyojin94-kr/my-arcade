import { getGame,gamesFor } from './game-catalog.js';
import { onlineConfigured } from './config.js';
import { escapeHtml as html } from './dom.js';
import { lobbyBackend,roomLink } from './lobby.js';
import { createPageScope } from './page-scope.js';

const games = gamesFor();
const { signal } = createPageScope();
const carousel = document.querySelector('#featured');
const onlineLabel = onlineConfigured ? '온라인 대기실' : '온라인 체험';
const modeLabels = { single:'싱글', local:'로컬', online:'온라인' };
const badges = game => [game.category, game.players, game.duration]
  .filter(Boolean).map(value => `<span>${html(value)}</span>`).join('');

carousel.hidden = !games.length;
if (games.length) {
  const track = carousel.querySelector('.featured-track') ?? carousel;
  const buttons = carousel.querySelector('.featured-controls');
  const status = buttons?.querySelector('output');
  const reduced = matchMedia('(prefers-reduced-motion: reduce)');
  track.innerHTML = games.map((game,index) => `<article class="hero" aria-label="${html(game.name)}" ${index ? 'hidden inert' : ''}>
    <img class="hero-art" src="${html(game.thumbnail)}" alt="" ${index ? '' : 'fetchpriority="high"'}>
    <div class="hero-content">
      <p class="eyebrow"><span aria-hidden="true">✦</span> 추천 게임</p>
      <h2>${html(game.title ?? game.name)} ${game.edition ? `<strong>${html(game.edition)}</strong>` : ''}</h2>
      <p class="hero-description">${html(game.description)}</p>
      <div class="badges">${badges(game)}</div>
      <div class="hero-actions">
        <a class="button primary" href="${html(game.path)}"><span aria-hidden="true">▶</span> 게임 시작</a>
        ${game.modes.online ? `<a class="button secondary" href="./lobby.html?game=${encodeURIComponent(game.id)}">${onlineLabel}</a>` : ''}
        ${game.tutorial ? `<a class="button secondary" href="${html(game.tutorial)}">튜토리얼</a>` : ''}
      </div>
    </div>
  </article>`).join('');
  const slides = [...track.children];
  if (buttons) buttons.hidden = slides.length<2;
  let active = 0, timer, animations = [];
  if (status) status.textContent = `1 / ${slides.length}`;

  const canAdvance = () => !signal.aborted && buttons && slides.length>1 && !document.hidden && !reduced.matches && !track.contains(document.activeElement);

  function schedule() {
    clearTimeout(timer);
    if (canAdvance()) timer = setTimeout(() => { if (canAdvance()) move(1); },5000);
  }
  function move(step) {
    const outgoing = slides[active];
    active = (active+step+slides.length)%slides.length;
    const incoming = slides[active];
    for (const animation of animations) animation.cancel();
    animations = [];
    for (const slide of slides) {
      slide.inert = slide!==incoming;
      slide.hidden = slide!==incoming;
    }
    if (!reduced.matches && !document.hidden) {
      outgoing.hidden = false;
      const timing = {duration:420,easing:'ease-out'};
      const exit = outgoing.animate([{transform:'translateX(0)'},{transform:`translateX(${step*100}%)`}],timing);
      const enter = incoming.animate([{transform:`translateX(${-step*100}%)`},{transform:'translateX(0)'}],timing);
      exit.onfinish = () => { if (slides[active]!==outgoing) outgoing.hidden = true; };
      animations = [exit,enter];
    }
    if (status) status.textContent = `${active+1} / ${slides.length}`;
    schedule();
  }
  for (const button of buttons?.querySelectorAll('button') ?? []) {
    button.addEventListener('click',() => move(Number(button.dataset.step)),{signal});
  }
  document.addEventListener('visibilitychange',schedule,{signal});
  reduced.addEventListener('change',schedule,{signal});
  track.addEventListener('focusin',schedule,{signal});
  track.addEventListener('focusout',() => queueMicrotask(schedule),{signal});
  signal.addEventListener('abort',() => { clearTimeout(timer); for (const animation of animations) animation.cancel(); });
  schedule();
}

document.querySelector('#count').textContent = `${games.length}개 게임`;
document.querySelector('#games').innerHTML = games.map(game => `
  <article class="game-tile">
    <a class="tile-image" href="${html(game.path)}" aria-label="${html(game.name)} 실행"><img src="${html(game.thumbnail)}" alt="" loading="lazy"></a>
    <div class="tile-content">
      <div class="badges">${badges(game)}</div>
      <h3><a href="${html(game.path)}">${html(game.name)}</a></h3>
      <p>${html(game.description)}</p>
      <p>${Object.keys(modeLabels).filter(mode => game.modes[mode]).map(mode => modeLabels[mode]).join(' · ')}</p>
    </div>
  </article>`).join('');


const directory = document.querySelector('#home-rooms');
if (directory) {
  const list = directory.querySelector('ul');
  const status = directory.querySelector('[role="status"]');
  const refresh = directory.querySelector('button');
  const gamesAllowed = new Set(games.filter(game => game.modes.online).map(game => game.id));
  async function loadRooms() {
    if (refresh.disabled) return;
    refresh.disabled = true;
    status.textContent = '공개 방을 확인하는 중입니다.';
    try {
      const backend = await lobbyBackend('online',{signal});
      const rooms = (await backend.list(null)).filter(room => room.listed===true && gamesAllowed.has(room.game));
      if (signal.aborted) return;
      status.textContent = rooms.length ? '최근 활동 순 · 최대 50개' : '현재 입장할 수 있는 공개 방이 없습니다.';
      list.innerHTML = rooms.map(room => {
        const joinable = room.joinable && /^[A-Z0-9]{6}$/.test(room.code);
        return `<li class="directory-room">
          <div><strong>${html(room.roomName ?? '게임방')}</strong>
            <small>${html(getGame(room.game).name)} · ${html(room.participants)}/${html(room.humans)}명 · ${room.status==='waiting' ? '대기 중' : '경기 중'}</small></div>
          ${joinable ? `<a class="button secondary" href="${html(roomLink('./lobby.html',room,'online').href)}">입장</a>` : '<span class="muted">참가 불가</span>'}</li>`;
      }).join('');
    } catch {
      if (!signal.aborted) status.textContent = '공개 방 목록을 불러오지 못했습니다. 새로고침해 주세요.';
    } finally {
      refresh.disabled = false;
    }
  }
  if (onlineConfigured && gamesAllowed.size) {
    refresh.addEventListener('click',loadRooms,{signal});
    loadRooms();
  } else {
    refresh.hidden = true;
    status.textContent = '현재 온라인 방 목록을 사용할 수 없습니다.';
  }
}
