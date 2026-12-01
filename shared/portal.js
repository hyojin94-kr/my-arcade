import { gamesFor } from './game-catalog.js';
import { onlineConfigured } from './config.js';
import { escapeHtml as html } from './dom.js';

const games = gamesFor();
const featured = games[0];
const hero = document.querySelector('#featured');
const onlineLabel = onlineConfigured ? '온라인 대기실' : '온라인 체험';
const modeLabels = { single:'싱글', local:'로컬', online:'온라인' };
const badges = game => [game.category, game.players, game.duration]
  .filter(Boolean).map(value => `<span>${html(value)}</span>`).join('');

if (featured) hero.innerHTML = `
  <img class="hero-art" src="${html(featured.thumbnail)}" alt="" fetchpriority="high">
  <div class="hero-content">
    <p class="eyebrow"><span aria-hidden="true">✦</span> 추천 게임</p>
    <h2>${html(featured.title ?? featured.name)} ${featured.edition ? `<strong>${html(featured.edition)}</strong>` : ''}</h2>
    <p class="hero-description">${html(featured.description)}</p>
    <div class="badges">${badges(featured)}</div>
    <div class="hero-actions">
      <a class="button primary" href="${html(featured.path)}"><span aria-hidden="true">▶</span> 게임 시작</a>
      ${featured.modes.online ? `<a class="button secondary" href="./lobby.html?game=${encodeURIComponent(featured.id)}">${onlineLabel}</a>` : ''}
      ${featured.tutorial ? `<a class="button secondary" href="${html(featured.tutorial)}">튜토리얼</a>` : ''}
    </div>
  </div>`;
else hero.hidden = true;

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
