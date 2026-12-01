export function penaltyIntensity(points, rules) {
  const reference = (rules?.capacity ?? 5)*(rules?.penaltyMax ? (1+rules.penaltyMax)/2 : 3);
  if (points<=0) return 'none';
  if (points/reference<.23) return 'light';
  if (points/reference<.52) return 'medium';
  if (points/reference<.83) return 'heavy';
  return 'extreme';
}

const signed = points => (points>0?'+':'')+points+'점';

export function penaltyOutcomes(event) {
  if (!event.modifiers) return [];
  const {shield,trap,gamble} = event.modifiers;
  const actualGamble = event.penalty - (event.base-shield+trap);
  return [
    ...(shield ? [{key:'shield',cue:'item-shield-hit',text:'방패 '+shield+'점 방어'}] : []),
    ...(trap ? [{key:'trap',cue:'item-trap-hit',text:'함정 '+signed(trap)}] : []),
    ...(gamble ? [{key:'gamble',cue:gamble<0?'item-gamble-win':'item-gamble-loss',
      text:gamble<0?'도박 성공 · '+signed(actualGamble):'도박 실패 · '+signed(actualGamble)}] : []),
  ];
}

export function bindRoundBanner(banner, board, hand, audio) {
  let clock, rack;
  function clear() {
    clearTimeout(clock);
    banner.hidden=true;
    board.removeAttribute('data-moment');
    rack?.classList.remove('deal-in');
    rack=undefined;
  }
  return {
    clear,
    show(text, cue) {
      clear();
      if (document.hidden) return;
      banner.textContent=text;
      banner.hidden=false;
      board.dataset.moment=cue;
      if (cue==='deal') {
        rack=hand.querySelector('.hand');
        rack?.classList.add('deal-in');
      }
      audio.play(cue);
      clock=setTimeout(clear,1350);
    },
  };
}
