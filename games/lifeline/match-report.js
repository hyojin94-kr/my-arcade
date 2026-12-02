import { cardCount, lineTypes } from './settings.js';
import { cardFace } from './table-cards.js';
import { escapeHtml as html } from '../../shared/dom.js';

export const categories = [
  ['submitted','카드 제출','최다 카드 제출','장'],
  ['reverse','역방향 배치','역방향 배치 달인','회'],
  ['consecutive','연속 숫자 배치','최다 연속 숫자 배치','회'],
  ['sequence','연속 숫자 콤보','연속 숫자 콤보','회'],
  ['reverseCombo','역방향 콤보','역방향 콤보','회'],
  ['rise','최대 상승 점프','최대 상승 점프',''],
  ['fall','최대 하강 점프','최대 하강 점프',''],
  ['signals','협력 신호','최다 협력 신호','회'],
];

export function matchStats(view) {
  const directions = lineTypes(view.settings);
  const players = view.players.map((_,seat) => ({
    submitted:0,reverse:0,consecutive:0,sequence:0,reverseCombo:0,rise:0,fall:0,
    signals:view.signalStats?.counts?.[seat] ?? null,
  }));
  const signalsComplete = Boolean(view.signalStats?.complete);
  const chains = new Map();
  let turn, reverseStreak = 0;
  for (const event of view.history) {
    if (event.turn!==turn) {
      turn = event.turn;
      chains.clear();
      reverseStreak = 0;
    }
    const stat = players[event.seat];
    const reversed = event.kind==='return';
    stat.submitted++;
    if (reversed) {
      stat.reverse++;
      stat.reverseCombo = Math.max(stat.reverseCombo,++reverseStreak);
    } else reverseStreak = 0;

    const delta = event.card-event.previous;
    const direction = directions[event.lane];
    const normal = event.kind==='forward';
    const consecutive = normal && (direction==='rise' && delta===1 || direction==='fall' && delta===-1);
    const chain = consecutive ? (chains.get(event.lane) ?? 0)+1 : 0;
    chains.set(event.lane,chain);
    if (consecutive) {
      stat.consecutive++;
      stat.sequence = Math.max(stat.sequence,chain);
    }
    if (normal && direction==='rise') stat.rise = Math.max(stat.rise,delta);
    if (normal && direction==='fall') stat.fall = Math.max(stat.fall,-delta);
  }
  const awards = categories.flatMap(([key,,title,unit]) => {
    if (key==='signals' && !signalsComplete) return [];
    const highest = Math.max(...players.map(player => player[key]));
    return highest>0 ? [{title,value:formatValue(key,highest,unit),
      seats:players.flatMap((player,i) => player[key]===highest ? [i] : [])}] : [];
  });
  return {players,awards,signalsComplete};
}

function formatValue(key,value,unit) {
  if (value===null) return '—';
  if (key==='rise' && value) return '+'+value;
  if (key==='fall' && value) return '−'+value;
  return value+unit;
}

export function renderReport($,view,animate) {
  const stats = matchStats(view);
  const total = cardCount(view.settings);
  const submitted = view.history.length;
  const handCount = view.players.reduce((sum,player) => sum+player.count,0);
  const progress = Math.floor(submitted/total*100);
  const cleared = view.result==='cleared';
  $('result-title').textContent = cleared ? '생존 성공' : '생존 실패';
  $('result-detail').textContent = `전체 ${total}장 · ${submitted}/${total}장 제출 · ${progress}% · ${view.turn}턴`;
  $('team-result').textContent = `덱 ${view.remaining}장 · 손패 ${handCount}장 · 전체 ${total-submitted}장 남음`;
  if (!$('result-reason')) return;
  $('result-reason').textContent = cleared ? '모든 카드를 제출했습니다.' : '필수 제출 수를 채우기 전에 더 놓을 수 있는 카드가 없어 경기가 끝났습니다.';
  $('final-hands').hidden = false;
  $('final-hands').innerHTML = view.players.map((player,seat) => {
    const cards = view.finalHands?.[seat];
    const contents = cards?.length ? cards.map(card => cardFace(card,'ll-result-card')).join('') :
      `<p>${player.count ? `남은 카드 ${player.count}장` : '남은 카드 없음'}</p>`;
    return `<section data-seat="${seat}" style="--reveal-delay:${animate ? seat*90 : 0}ms">
      <h3>${html(player.name)} <small>${player.level==='npc' ? 'NPC' : '플레이어'} · ${player.count}장</small></h3>
      <div class="ll-final-card-row">${contents}</div></section>`;
  }).join('');
  $('final-hands').classList.toggle('ll-reveal',animate);
  const reveal = animate && view.finalHands?.some(hand => hand.length) ? (view.players.length-1)*90+340 : 0;
  $('result').style.setProperty('--result-delay',`${reveal}ms`);
  $('player-stats').innerHTML = stats.players.map((stat,seat) => `<section class="ll-stat-sheet" data-seat="${seat}">
    <h3>${html(view.players[seat].name)}</h3>
    <dl>${categories.map(([key,label,,unit]) => `<div><dt>${label}</dt>
      <dd>${key==='signals' && !stats.signalsComplete && stat[key]!==null ? '≥ ' : ''}${formatValue(key,stat[key],unit)}</dd></div>`).join('')}</dl>
  </section>`).join('');
  $('signal-record-note').hidden = stats.signalsComplete;
  $('awards').hidden = !stats.awards.length;
  $('award-list').innerHTML = stats.awards.map(({title,value,seats}) => `<li><strong>${title}</strong>
    <span>${seats.map(seat => html(view.players[seat].name)).join(', ')}${seats.length>1 ? ' · 공동 기록' : ''} · ${value}</span></li>`).join('');
}

export function cardCounting(panel,{highlight}) {
  const grid = panel.querySelector('.ll-counting-grid');
  const summary = panel.querySelector('summary');
  const ownToggle = panel.querySelector('input');
  let view, entries, used, previousHand, lastMatch, lastCount;

  function refresh() {
    if (!view?.settings.cardCounting || !panel.open) return;
    if (!entries) {
      const {first,last} = view.settings;
      const nodes = document.createDocumentFragment();
      entries = Array.from({length:last-first+1},(_,i) => {
        const node = document.createElement('li');
        node.textContent = first+i;
        nodes.append(node);
        return node;
      });
      grid.replaceChildren(nodes);
    }
    const own = new Set(ownToggle.checked && !view.result ? view.hand : []);
    if (lastCount===view.history.length && previousHand && own.size===previousHand.size && [...own].every(card => previousHand.has(card))) return;
    for (const [i,node] of entries.entries()) {
      const number = view.settings.first+i;
      node.classList.toggle('used',used.has(number));
      node.classList.toggle('own',own.has(number));
      if (used.has(number) || own.has(number)) node.setAttribute('aria-label',`${number} · ${used.has(number) ? '사용 완료' : '내 손패'}`);
      else node.removeAttribute('aria-label');
    }
    previousHand = own;
    lastCount = view.history.length;
  }

  panel.addEventListener('toggle',refresh);
  ownToggle.addEventListener('change',() => { highlight(ownToggle.checked); refresh(); });
  return (next,showOwn) => {
    view = next;
    if (!next.settings.cardCounting) { panel.hidden = true; return; }
    if (lastMatch!==next.id) {
      lastMatch = next.id;
      panel.open = false;
      entries = previousHand = undefined;
      lastCount = -1;
      grid.replaceChildren();
    }
    panel.hidden = false;
    used = new Set(next.history.map(event => event.card));
    const total = cardCount(next.settings);
    summary.textContent = `카드 카운팅 · ${used.size}/${total}장 사용 · ${total-used.size}장 미사용 · ${Math.floor(used.size/total*100)}%`;
    ownToggle.checked = showOwn;
    refresh();
  };
}
