import { games } from './catalog.js';
import { onlineConfigured } from './config.js';

const featured = games[0];
const onlineLabel = onlineConfigured ? '온라인 대기실' : '온라인 체험';
const badges = game => [game.category, game.players, game.duration]
  .map(value => `<span>${value}</span>`).join('');

document.querySelector('#featured').innerHTML = `
  <img class="hero-art" src="${featured.thumbnail}" alt="" fetchpriority="high">
  <div class="hero-content">
    <p class="eyebrow"><span aria-hidden="true">✦</span> 추천 게임</p>
    <h2>${featured.title ?? featured.name} ${featured.edition ? `<strong>${featured.edition}</strong>` : ''}</h2>
    <p class="hero-description">${featured.description}</p>
    <div class="badges">${badges(featured)}</div>
    <div class="hero-actions">
      <a class="button primary" href="${featured.path}"><span aria-hidden="true">▶</span> 게임 시작</a>
      <a class="button secondary" href="./lobby.html?game=${featured.id}">${onlineLabel}</a>
      ${featured.tutorial ? `<a class="button secondary" href="${featured.tutorial}">튜토리얼</a>` : ''}
    </div>
  </div>`;

document.querySelector('#count').textContent = `${games.length}개 게임`;
document.querySelector('#games').innerHTML = games.map(game => `
  <article class="game-tile">
    <a class="tile-image" href="${game.path}" aria-label="${game.name} 실행"><img src="${game.thumbnail}" alt="" loading="lazy"></a>
    <div class="tile-content">
      <div class="badges">${badges(game)}</div>
      <h3><a href="${game.path}">${game.name}</a></h3>
      <p>${game.description}</p>
      <p>${game.modes.join(' · ')}</p>
    </div>
  </article>`).join('');
