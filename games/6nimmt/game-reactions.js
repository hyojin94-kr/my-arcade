import { emojis, reactionCooldown } from '../../shared/reactions.js';
import { removeAfter } from '../../shared/page-scope.js';

export function bindGameReactions({panel,buttons,status,scores,enabled,signal}) {
  let connection;
  let matchId;
  let pausedUntil = 0;
  let ready = false;
  let timer;
  let bubbles = new AbortController();
  let players = [];
  let viewer;

  buttons.innerHTML = Object.entries(emojis).map(([key,[emoji,label]])=>
    `<button class="button secondary" type="button" data-emoji="${key}" aria-label="${label}">${emoji}</button>`).join('');

  function applyAvailability() {
    const blocked = performance.now() < pausedUntil;
    panel.hidden = !enabled.checked || !connection;
    for (const button of buttons.children) button.disabled = !ready || blocked;
  }

  function show(author,key) {
    if (!enabled.checked) return;
    const seat = players.findIndex(player=>player.id===author);
    const plaque = scores.querySelector(`.score[data-seat="${seat}"]`);
    if (!plaque) return;
    const previous = plaque.querySelector('.seat-reaction');
    if (previous?.dataset.emoji === key) return previous;
    previous?.remove();
    const bubble = document.createElement('span');
    bubble.className = 'seat-reaction';
    bubble.dataset.emoji = key;
    bubble.textContent = emojis[key][0];
    bubble.setAttribute('aria-label',emojis[key][1]);
    plaque.append(bubble);
    removeAfter(bubble,2400,bubbles.signal);
    return bubble;
  }

  function close() {
    connection?.close();
    connection = undefined;
    matchId = undefined;
    ready = false;
    pausedUntil = 0;
    bubbles.abort();
    bubbles = new AbortController();
    clearTimeout(timer);
    applyAvailability();
  }

  function update(backend,room) {
    if (room.status!=='playing') { close(); return; }
    if (matchId===room.matchId || !room.match?.players) return;
    close();
    if (!backend.reactions) return;
    players=room.match.players;
    viewer=room.viewer;
    matchId=room.matchId;
    connection=backend.reactions(room,players.filter(player=>player.level==='human').map(player=>player.id),show,value=>{
      ready=value;
      applyAvailability();
    });
    applyAvailability();
  }

  buttons.addEventListener('click',async event=>{
    const control = event.target.closest('[data-emoji]');
    if (!connection || !control || control.disabled || !enabled.checked) return;
    pausedUntil=performance.now()+reactionCooldown;
    status.textContent='';
    applyAvailability();
    clearTimeout(timer);
    timer=setTimeout(applyAvailability,reactionCooldown);
    const current = connection;
    const bubble=show(viewer,control.dataset.emoji);
    try {
      const sent = await current.send(control.dataset.emoji);
      if (current === connection && !sent) {
        bubble?.remove();
        status.textContent='실시간 연결을 확인한 후 다시 보내세요.';
      }
    } catch {
      if (current !== connection) return;
      bubble?.remove();
      status.textContent='감정표현을 보내지 못했습니다.';
    }
  },{ signal });

  enabled.addEventListener('change',()=>{
    if (!enabled.checked) {
      bubbles.abort();
      bubbles = new AbortController();
    }
    applyAvailability();
  },{ signal });
  signal?.addEventListener('abort',close,{ once:true });
  return { update, close };
}
