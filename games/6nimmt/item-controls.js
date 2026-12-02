import { cardAppearance, cardBody } from './card-appearance.js';
import { ITEMS } from './items.js';
import { bull } from './table.js';

const byID = id => document.getElementById(id);

export function bindItemPanel(send, blocked) {
  const controls = byID('item-controls');
  const inventory = byID('item-inventory');
  const form = byID('item-form');
  const trigger = byID('item-submit');
  const fields = ['seat','row','card'].map(name => ({
    name, select:byID('item-'+name), label:byID('item-'+name+'-field'),
  }));
  let view, selection, pending, optionsKey;
  const property = label => byID('item-'+label);
  const showMessage = message => { property('message').textContent = message; };
  const choiceButtons = () => [...inventory.querySelectorAll('button')];

  function reason(key, checkTarget = false) {
    const own = view?.own;
    if (!own || !key || !own.items.includes(key)) return '보유한 아이템을 선택하세요.';
    if (view.phase !== 'pick') return '카드 선택 단계에서 사용할 수 있습니다.';
    if (own.itemsUsed >= 3 || own.itemUsedThisTurn) return '이번 라운드 또는 턴의 사용 한도에 도달했습니다.';
    if (view.substitutes?.[own.seat]) return 'NPC 대체 중에는 사용할 수 없습니다.';
    if (view.effects?.some(effect => effect.key === 'seal' && effect.target === own.seat)) return '이번 턴에는 아이템이 봉인됐습니다.';
    const blockedReason = blocked();
    if (blockedReason) return blockedReason;
    if (['blackout','steal','seal'].includes(key) && view.round % 10 === 0) return '이번 라운드에는 다음 턴이 없습니다.';
    if (key === 'change' && own.pick == null) return '먼저 카드를 확정하세요.';
    if (key !== 'change' && own.pick != null) return '카드를 확정하기 전에 사용할 수 있습니다.';
    if (checkTarget && fields.some(({label,select}) => !label.hidden && select.value === '')) return '대상을 골라주세요.';
    if (checkTarget && key === 'foresight' && !view.picked[Number(property('seat').value)]) return '상대가 카드를 확정하면 사용할 수 있습니다.';
    return '';
  }

  function choose(key, focus = false) {
    selection = key;
    form.hidden = !key;
    const item = ITEMS[key];
    for (const button of choiceButtons()) button.setAttribute('aria-pressed', String(button.dataset.key === key));
    for (const {name,label} of fields) label.hidden = !item?.target?.includes(name);
    byID('game').dataset.itemAim = key && !reason(key) ? item?.target ?? '' : '';
    property('title').textContent = item ? item.icon+' '+item.name : '';
    property('description').textContent = item?.description ?? '';
    showMessage(key ? reason(key,true) : '');
    tick();
    if (focus) (fields.find(({label}) => !label.hidden)?.select ?? (trigger.disabled ? property('cancel') : trigger)).focus();
  }

  function tick() {
    if (controls.hidden) return;
    for (const button of choiceButtons()) {
      const failure = reason(button.dataset.key);
      const disabled = String(Boolean(failure));
      const description = failure || ITEMS[button.dataset.key].description;
      if (button.getAttribute('aria-disabled')!==disabled) button.setAttribute('aria-disabled',disabled);
      if (button.title!==description) button.title=description;
    }
    if (selection) {
      const failure = reason(selection,true);
      trigger.disabled = Boolean(pending || failure);
      if (failure && property('message').textContent !== failure) showMessage(failure);
    }
  }

  function setOptions(select, entries, placeholder) {
    const prior = select.value;
    select.replaceChildren(new Option(placeholder,''),...entries.map(([value,label]) => new Option(label,value)));
    if (entries.some(([value])=>String(value)===prior)) select.value = prior;
  }

  function render(next) {
    const newTurn = !next || !view || [next.id,next.round,next.own?.seat].join() !== [view.id,view.round,view.own?.seat].join();
    const own = next?.own;
    const previous = view;
    view = next;
    controls.hidden = !Array.isArray(own?.items) || Boolean(view?.handoff);
    if (controls.hidden) {
      choose(null);
      inventory.replaceChildren();
      optionsKey = '';
      property('insight').hidden = true;
      property('insight').textContent = '';
      return false;
    }
    if (newTurn || !own.items.includes(selection)) choose(null);
    const nextKey = JSON.stringify([own.items,own.hand,own.pick,view.rows.length,view.players.map(player=>player.name)]);
    if (optionsKey !== nextKey) {
      const existing = choiceButtons().map(button=>button.dataset.key);
      if (existing.join() !== own.items.join()) {
        const focus = document.activeElement?.dataset.key;
        inventory.replaceChildren(...own.items.map(key => {
          const button = document.createElement('button');
          button.type = 'button';
          button.className = 'item-token';
          button.dataset.key = key;
          button.setAttribute('aria-pressed',String(selection===key));
          const icon = document.createElement('span');
          icon.setAttribute('aria-hidden','true');
          icon.textContent = ITEMS[key].icon;
          button.append(icon, ITEMS[key].name);
          return button;
        }));
        if (!own.items.length) inventory.textContent = '보유 아이템 없음';
        if (focus) choiceButtons().find(button=>button.dataset.key===focus)?.focus();
      }
      setOptions(property('seat'),view.players.flatMap((player,seat)=>seat===own.seat?[]:[[seat,player.name]]),'대상 선택');
      setOptions(property('row'),view.rows.map((_,row)=>[row,(row+1)+'줄']),'줄 선택');
      setOptions(property('card'),own.hand.filter(card=>card!==own.pick).map(card=>[card,card+'번']),'카드 선택');
      optionsKey = nextKey;
    }
    const got = own.items.length+own.itemsUsed;
    const prior = previous?.own;
    const sameSeat = prior?.seat===own.seat && prior?.items;
    const granted = sameSeat && (next.round%10===5 && next.round!==previous.round && got>prior.items.length+prior.itemsUsed)
      || next.round%10===1 && got===2 && (!previous || next.round!==previous.round);

    property('limit').textContent = (3-own.itemsUsed)+'회 남음';
    const insight = own.insight;
    property('insight').hidden = !insight;
    const output = property('insight');
    output.replaceChildren();
    if (insight) {
      output.append(ITEMS[insight.key].name+' · 나만 보기');
      const text = document.createElement('span');
      text.className = 'insight-text';
      text.textContent = ' · '+insight.cards.map(({card,points})=>card+'번 ('+(points ?? bull(card))+'점)').join(', ');
      output.append(text);
      if (document.getElementById('skin')) {
        const cards = document.createElement('span');
        cards.className = 'insight-cards';
        for (const {card,points = bull(card)} of insight.cards) {
          if (!Number.isInteger(card) || !Number.isInteger(points)) continue;
          cards.insertAdjacentHTML('beforeend',`<span class="card" ${cardAppearance(card,points,view.rules?.penaltyMax)}
            aria-label="${card}번 카드, 벌점 ${points}점">${cardBody(card,points)}</span>`);
        }
        output.append(cards);
      }
    }
    if (selection && !reason(selection,true) && !pending) showMessage('');
    tick();
    return granted;
  }

  inventory.onclick = event => {
    const button = event.target.closest('button[data-key]');
    if (!button || pending) return;
    if (selection === button.dataset.key) choose(null);
    else choose(button.dataset.key,true);
  };
  for (const {select} of fields) select.onchange = () => { showMessage(reason(selection,true)); tick(); };
  function cancel() {
    const source = choiceButtons().find(button=>button.dataset.key===selection);
    choose(null);
    source?.focus();
  }
  property('cancel').onclick = cancel;
  controls.onkeydown = event => {
    if (event.key === 'Escape' && selection) { event.preventDefault(); cancel(); }
  };
  form.onsubmit = async event => {
    event.preventDefault();
    if (pending || reason(selection,true)) return;
    const key = selection;
    const source = view;
    pending = true;
    trigger.disabled = true;
    const targets = Object.fromEntries(fields.filter(({label})=>!label.hidden)
      .map(({name,select})=>[name==='seat'?'target':name,Number(select.value)]));
    try {
      await send({key,...targets});
      if (selection === key) cancel();
    } catch (error) {
      if (view?.id === source.id && view.round === source.round && view.own?.seat === source.own?.seat && selection === key) showMessage(error.message);
    } finally {
      pending = false;
      tick();
    }
  };

  function aim(event) {
    if (!selection || pending || reason(selection) || event.target.closest('button,input,select')) return;
    const seat = event.target.closest('.score[data-seat]');
    const row = event.target.closest('.row[data-row-index]');
    const field = seat ? property('seat') : row ? property('row') : null;
    if (!field || field.closest('label').hidden) return;
    const picked = seat?.dataset.seat ?? row.dataset.rowIndex;
    if (![...field.options].some(option=>option.value===picked)) return;
    field.value=picked;
    showMessage(reason(selection,true));
    tick();
  }

  return { render, tick, aim };
}
