import { ITEMS } from './item-catalog.js';
import { bull } from './rules.js';
import { escapeHtml } from '../../shared/dom.js';

export function bindItemPanel(send) {
  const $=id=>document.getElementById(id);
  const dialog=$('item-dialog');
  let view;
  let running=false;
  const itemName=key=>ITEMS[key]?.name ?? '';
  const option=(value,label)=>`<option value="${value}">${escapeHtml(label)}</option>`;
  const text=(id,message)=>{ $(id).textContent=message; };
  function options(id,markup) {
    const select=$(id);
    const value=select.value;
    select.innerHTML=markup;
    if ([...select.options].some(option=>option.value===value)) select.value=value;
  }
  function reason(key) {
    const own=view.own;
    if (!key) return '남은 아이템이 없습니다.';
    if (view.phase!=='pick') return '카드 선택 단계에서만 사용할 수 있습니다.';
    if (own.itemsUsed>=3 || own.itemUsedThisTurn) return '이번 라운드 또는 턴의 사용 한도에 도달했습니다.';
    if (view.substitutes?.[own.seat]) return 'NPC 대체 중에는 사용할 수 없습니다.';
    if (view.effects.some(effect=>effect.key==='seal' && effect.target===own.seat)) return '봉인으로 사용할 수 없습니다.';
    if (['blackout','steal','seal'].includes(key) && view.round%10===0) return '이번 라운드에는 다음 턴이 없습니다.';
    if (key==='change' && own.pick==null) return '먼저 카드를 확정하세요.';
    if (key!=='change' && own.pick!=null) return '카드를 확정하기 전에 사용할 수 있습니다.';
    return '';
  }
  function showChoice() {
    const key=$('item-choice').value;
    const item=ITEMS[key];
    $('item-seat-field').hidden=!item?.target?.includes('seat');
    $('item-card-field').hidden=!item?.target?.includes('card');
    $('item-row-field').hidden=item?.target!=='row';
    text('item-description',item?.description ?? '');
    text('item-message',reason(key));
    $('item-submit').disabled=running || Boolean(reason(key));
  }
  function render(next) {
    view=next;
    const enabled=Boolean(view?.own?.items);
    $('item-toggle').hidden=!enabled;
    if (!enabled) { if(dialog.open) dialog.close(); return; }
    text('item-toggle',`아이템 ${view.own.items.length}`);
    if (!dialog.open) return;
    const own=view.own;
    const effects=view.effects.map(effect=>`${itemName(effect.key)} (이번 턴 종료까지)`);
    text('item-effects',`이번 라운드 ${3-own.itemsUsed}회 남음${effects.length?' · '+effects.join(', '):''}`);
    const insight=own.insight;
    text('item-insight',insight ? `${itemName(insight.key)} · 나만 보기 · ${insight.cards.map(({card,points})=>`${card}번 (${points ?? bull(card)}점)`).join(', ')}` : '');
    options('item-choice',[...new Set(own.items)].map(key=>{
      const count=own.items.filter(name=>name===key).length;
      return option(key,`${ITEMS[key].icon} ${itemName(key)}${count>1?` ×${count}`:''}`);
    }).join(''));
    options('item-seat',view.players.map((player,seat)=>seat===own.seat?'':option(seat,player.name)).join(''));
    options('item-card',own.hand.filter(card=>card!==own.pick).map(card=>option(card,card+'번')).join(''));
    options('item-row',view.rows.map((_,row)=>option(row,row+1+'줄')).join(''));
    showChoice();
  }
  $('item-toggle').onclick=()=>{ if (view?.own?.items) { dialog.showModal(); render(view); } };
  $('item-choice').onchange=showChoice;
  $('item-form').onsubmit=async event=>{
    event.preventDefault();
    const key=$('item-choice').value;
    if (running || reason(key)) return;
    running=true;
    $('item-submit').disabled=true;
    try {
      await send({key,target:Number($('item-seat').value),card:Number($('item-card').value),row:Number($('item-row').value)});
      text('item-message','아이템을 사용했습니다.');
    } catch(error) { text('item-message',error.message); }
    finally { running=false; $('item-submit').disabled=Boolean(reason($('item-choice').value)); }
  };
  return render;
}
