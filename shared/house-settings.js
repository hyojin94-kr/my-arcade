import { CLASSIC, capacityOptions, penaltyOptions, rowOptions } from '../games/6nimmt/variants.js';

const options=(values,current,label=value=>value)=>values.map(value=>
  `<option value="${value ?? ''}" ${value===current?'selected':''}>${label(value)}</option>`).join('');

export function setupHouseControls(root,rules,onChange=()=>{}) {
  const current=rules ?? CLASSIC;
  root.innerHTML=`<summary>고급 설정 · 하우스룰</summary>
    <label class="lease-option"><input type="checkbox" data-house-enabled ${rules?'checked':''}> 하우스룰 적용</label>
    <fieldset class="settings-grid" data-house-fields ${rules?'':'disabled'}>
      <label class="field">테이블 줄 수<select data-rule="rows">${options(rowOptions,current.rows,value=>value+'줄')}</select></label>
      <label class="field">줄당 최대 카드<select data-rule="capacity">${options(capacityOptions,current.capacity,value=>value+'장')}</select></label>
      <label class="field">카드 벌점<select data-rule="penaltyMax">${options([null,...penaltyOptions],current.penaltyMax,value=>value ? '랜덤 1–'+value+'점' : '기본 벌점')}</select></label>
    </fieldset>
    <button class="button secondary" type="button" data-house-reset>기본 규칙 복원</button>`;
  const enabled=root.querySelector('[data-house-enabled]');
  const fields=root.querySelector('[data-house-fields]');
  const select=name=>root.querySelector(`[data-rule="${name}"]`);
  const read=()=>enabled.checked ? {
    version:1,rows:Number(select('rows').value),capacity:Number(select('capacity').value),
    penaltyMax:select('penaltyMax').value ? Number(select('penaltyMax').value) : null,
  } : null;
  const changed=()=>{ fields.disabled=!enabled.checked; onChange(read()); };
  root.addEventListener('change',changed);
  root.querySelector('[data-house-reset]').onclick=()=>{
    enabled.checked=false;
    select('rows').value=CLASSIC.rows;
    select('capacity').value=CLASSIC.capacity;
    select('penaltyMax').value='';
    changed();
  };
  if (rules) root.open=true;
  return read;
}

export function describeRules(rules) {
  if (!rules) return '기본 규칙 · 4줄 · 줄당 5장';
  return `하우스룰 · ${rules.rows}줄 · 줄당 ${rules.capacity}장 · ${rules.penaltyMax ? '랜덤 1–'+rules.penaltyMax+'점' : '기본 벌점'}`;
}
