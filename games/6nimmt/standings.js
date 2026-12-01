import { dealNumber, rankings, ROUND_COUNT, turnNumber } from './rules.js';
import { escapeHtml } from '../../shared/dom.js';

export function roundSummary(view, number = dealNumber(view.round)) {
  const zero = view.players.map(() => 0);
  const prior = number === 1 ? zero : view.events[view.players.length * ROUND_COUNT * (number-1) - 1].scores;
  const current = view.events[view.players.length * ROUND_COUNT * number - 1]?.scores ?? view.scores;
  const previousRanks = new Map(rankings(view.players,prior).map(player=>[player.id,player.rank]));
  return rankings(view.players,current).map(player=>({
    ...player, before:prior[view.players.findIndex(person=>person.id===player.id)],
    change:number === 1 ? null : previousRanks.get(player.id)-player.rank,
  }));
}

function movement(change) {
  if (change == null) return '—';
  if (change === 0) return '유지';
  return change > 0 ? `↑ ${change}` : `↓ ${-change}`;
}

export function scoreTable(view,number) {
  const rows = roundSummary(view,number);
  return `<table class="standing-table"><caption>라운드 ${number} 점수표</caption>
    <thead><tr><th scope="col">순위 · 이름</th><th scope="col">이번</th><th scope="col">이전</th><th scope="col">누적</th><th scope="col">변화</th></tr></thead>
    <tbody>${rows.map(player=>`<tr><th scope="row">${player.rank}위 ${escapeHtml(player.name)}</th><td>${player.score>=player.before?'+':''}${player.score-player.before}</td>
      <td>${player.before}</td><td>${player.score}</td><td>${movement(player.change)}</td></tr>`).join('')}</tbody></table>`;
}

export function turnLabel(view) {
  return `라운드 ${dealNumber(view.round)} / ${view.totalRounds ?? 1} · 턴 ${turnNumber(view.round)} / ${ROUND_COUNT}`;
}

export function awards(view) {
  const ranked = rankings(view.players,view.scores);
  const largest = view.events.reduce((best,event)=>event.penalty > (best?.penalty ?? 0) ? event : best,null);
  const highest = Math.max(...view.scores);
  const most = ranked.filter(player=>player.score===highest).map(player=>escapeHtml(player.name)).join(' · ');
  const rounds = view.totalRounds ?? 1;
  const movers = Array.from({length:rounds},(_,index)=>roundSummary(view,index+1)).flat().filter(player=>player.change>0);
  const rise = Math.max(0,...movers.map(player=>player.change));
  const comeback = [...new Set(movers.filter(player=>player.change===rise).map(player=>escapeHtml(player.name)))].join(' · ');
  const winners = ranked.filter(player=>player.rank===1).map(player=>escapeHtml(player.name)).join(' · ');
  const top = [1,2,3].flatMap(rank=>{
    const tied = ranked.filter(player=>player.rank===rank);
    if (!tied.length) return [];
    return [`<div class="podium-place place-${rank}">${rank===1 ? '<span class="winner-crest" aria-hidden="true">♛</span>' : ''}
      <strong>${rank}위</strong><span>${tied.map(player=>escapeHtml(player.name)).join(' · ')}</span><b>${tied[0].score}점</b></div>`];
  }).join('');
  return `<section class="awards"><h2>황소남작 시상식</h2><div class="podium">${top}</div>
    <ol class="final-standing">${ranked.map(player=>`<li value="${player.rank}">${escapeHtml(player.name)} · ${player.score}점</li>`).join('')}</ol>
    <dl class="ceremony-titles">
      <div><dt>황소남작</dt><dd>${winners}</dd></div>
      ${highest>0?`<div><dt>황소 수집가</dt><dd>${most} · ${highest}점</dd></div>`:''}
      ${largest?`<div><dt>재앙의 중심</dt><dd>${escapeHtml(view.players[largest.seat].name)} · +${largest.penalty}점 (${dealNumber(largest.round)}라운드 ${turnNumber(largest.round)}턴)</dd></div>`:''}
      ${rise>0?`<div><dt>역전의 명수</dt><dd>${comeback} · ${rise}계단 상승</dd></div>`:''}
    </dl>
    <details><summary>라운드별 점수 변화</summary>${Array.from({length:view.totalRounds ?? 1},(_,index)=>scoreTable(view,index+1)).join('')}</details>
    </section>`;
}
