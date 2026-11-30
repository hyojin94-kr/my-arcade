import { ITEMS } from '../games/6nimmt/items.js';
import { CLASSIC, capacityOptions, penaltyOptions, rowOptions } from '../games/6nimmt/variants.js';

const options=(values,current,label=value=>value)=>values.map(value=>
  `<option value="${value ?? ''}" ${value===current?'selected':''}>${label(value)}</option>`).join('');

export function setupHouseControls(root,rules,onChange=()=>{},{itemsAvailable=false,timed=()=>false}={}) {
  const current=rules ?? CLASSIC;
  root.innerHTML=`<summary>고급 설정 · 하우스룰</summary>
    <label class="lease-option"><input type="checkbox" data-house-enabled ${rules?'checked':''}> 하우스룰 적용</label>
    <fieldset class="settings-grid" data-house-fields ${rules?'':'disabled'}>
      <label class="field">테이블 줄 수<select data-rule="rows">${options(rowOptions,current.rows,value=>value+'줄')}</select></label>
      <label class="field">줄당 최대 카드<select data-rule="capacity">${options(capacityOptions,current.capacity,value=>value+'장')}</select></label>
      <label class="field">카드 벌점<select data-rule="penaltyMax">${options([null,...penaltyOptions],current.penaltyMax,value=>value ? '랜덤 1–'+value+'점' : '기본 벌점')}</select></label>
      ${itemsAvailable?`<details class="item-pool">
        <summary>아이템 모드</summary>
        <label class="lease-option"><input type="checkbox" data-items-enabled ${current.items?.length?'checked':''}> 아이템 적용</label>
        <div class="actions"><button class="button secondary" type="button" data-items-preset="all">전체 선택</button><button class="button secondary" type="button" data-items-preset="none">전체 해제</button><span data-items-count role="status"></span></div>
        ${Object.entries(ITEMS).map(([key,item])=>`<label class="lease-option"><input type="checkbox" data-item="${key}" ${(current.items??Object.keys(ITEMS)).includes(key)?'checked':''}>
          <span>${item.icon} ${item.name}${item.timed?' · 타이머/하드코어 전용':''}<small>${item.description}</small></span></label>`).join('')}
      </details>`:''}
    </fieldset>
    <button class="button secondary" type="button" data-house-reset>기본 규칙 복원</button>`;
  const enabled=root.querySelector('[data-house-enabled]');
  const fields=root.querySelector('[data-house-fields]');
  const select=name=>root.querySelector(`[data-rule="${name}"]`);
  const itemEnabled=root.querySelector('[data-items-enabled]');
  const itemChecks=[...root.querySelectorAll('[data-item]')];
  const readItems=()=>itemChecks.filter(input=>input.checked && (timed() || !ITEMS[input.dataset.item].timed)).map(input=>input.dataset.item);
  const read=()=>enabled.checked ? {
    version:1,rows:Number(select('rows').value),capacity:Number(select('capacity').value),
    penaltyMax:select('penaltyMax').value ? Number(select('penaltyMax').value) : null,
    ...(itemEnabled?.checked?{items:readItems()}:{}),
  } : null;
  const changed=()=>{
    fields.disabled=!enabled.checked;
    if (itemEnabled) root.querySelector('[data-items-count]').textContent=`${readItems().length}종 사용 가능`;
    onChange(read());
  };
  root.addEventListener('change',changed);
  root.addEventListener('click',event=>{
    const preset=event.target.closest('[data-items-preset]');
    if (!preset) return;
    itemChecks.forEach(input=>{ input.checked=preset.dataset.itemsPreset==='all'; });
    changed();
  });
  root.querySelector('[data-house-reset]').onclick=()=>{
    enabled.checked=false;
    select('rows').value=CLASSIC.rows;
    select('capacity').value=CLASSIC.capacity;
    select('penaltyMax').value='';
    if (itemEnabled) itemEnabled.checked=false;
    changed();
  };
  if (rules) root.open=true;
  if (itemEnabled) root.querySelector('[data-items-count]').textContent=`${readItems().length}종 사용 가능`;
  return read;
}

export function describeRules(rules) {
  if (!rules) return '기본 규칙 · 4줄 · 줄당 5장';
  return `하우스룰 · ${rules.rows}줄 · 줄당 ${rules.capacity}장 · ${rules.penaltyMax ? '랜덤 1–'+rules.penaltyMax+'점' : '기본 벌점'}${rules.items?.length ? ' · 아이템 '+rules.items.length+'종' : ''}`;
}


export function setHousePreset(root,preset) {
  root.querySelector('[data-house-reset]').click();
  if (preset==='chaos') {
    root.open=true;
    root.querySelector('.item-pool').open=true;
    root.querySelector('[data-house-enabled]').checked=true;
    root.querySelector('[data-items-enabled]').checked=true;
    root.dispatchEvent(new Event('change'));
  }
}
