import { emojis, reactionCooldown } from '../../shared/reactions.js';

export function bindGameReactions({panel,buttons,status,scores,enabled}) {
  let connection;
  let matchId;
  let pausedUntil = 0;
  let ready = false;
  let timer;
  let players = [];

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
    plaque.querySelector('.seat-reaction')?.remove();
    const bubble = document.createElement('span');
    bubble.className = 'seat-reaction';
    bubble.textContent = emojis[key][0];
    bubble.setAttribute('aria-label',emojis[key][1]);
    plaque.append(bubble);
    setTimeout(()=>bubble.remove(),2400);
  }

  function close() {
    connection?.close();
    connection = undefined;
    matchId = undefined;
    ready = false;
    pausedUntil = 0;
    scores.querySelectorAll('.seat-reaction').forEach(bubble=>bubble.remove());
    clearTimeout(timer);
    applyAvailability();
  }

  function update(backend,room) {
    if (room.status!=='playing') { close(); return; }
    if (matchId===room.matchId || !room.match?.players) return;
    close();
    if (!backend.reactions) return;
    players=room.match.players;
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
    try {
      if (!await connection.send(control.dataset.emoji)) status.textContent='실시간 연결을 확인한 후 다시 보내세요.';
    } catch { status.textContent='감정표현을 보내지 못했습니다.'; }
  });

  enabled.addEventListener('change',()=>{
    if (!enabled.checked) scores.querySelectorAll('.seat-reaction').forEach(bubble=>bubble.remove());
    applyAvailability();
  });
  return { update, close };
}
