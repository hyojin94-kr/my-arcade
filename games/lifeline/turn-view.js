import { canEnd, minimumToEnd } from './rules.js';

export function paintTurnProgress($,view,isOwnTurn,acting) {
  const progress = $('turn-progress');
  const button = $('end-turn');
  progress.hidden = !isOwnTurn;
  button.disabled = !acting || !canEnd(view);
  if (!isOwnTurn) return;
  const minimum = minimumToEnd(view,view.hand.length);
  const ready = canEnd(view);
  const missing = Math.max(1,minimum-view.placed);
  $('turn-submissions').textContent = `이번 턴 ${view.placed} / 최소 ${minimum}장`;
  $('turn-maximum').textContent = view.settings.unlimited ? '' : ` · 최대 ${view.settings.max}장`;
  $('turn-requirement').textContent = ready ? '턴 종료 가능' : `${missing}장 더 제출해야 합니다.`;
  progress.dataset.ready = String(ready);
}
