import { escapeHtml } from '../../shared/dom.js';
import { readStorage,writeStorage } from '../../shared/player-preferences.js';
import { selectOptions } from '../../shared/select-options.js';
import { CLASSIC_COOP_RULES,DEFAULT_RULES,cardCount,lanesFor,readRules } from './settings.js';

const presetKey = 'my-arcade:lifeline:presets:v1';
const range = (label,min,max) => ({label,min,max});
const choice = (label,options) => ({label,options:Object.entries(options)});
const toggle = label => ({label,toggle:true});
const groups = [
  ['카드 구성',{
    first:range('첫 카드',-999,999),last:range('마지막 카드',-999,999),
    refill:choice('카드 보충',{end:'턴 종료 시 채우기',immediate:'제출 즉시 채우기',empty:'손패가 빈 턴의 종료 시 채우기'}),
  }],
  ['테이블',{
    lines:range('전체 줄',1,9),rises:range('상승 줄',0,9),falls:range('하강 줄',0,9),relay:toggle('교차 줄'),
  }],
  ['배치',{
    rise:choice('상승',{strict:'더 큰 수',inclusive:'같거나 큰 수'}),fall:choice('하강',{strict:'더 작은 수',inclusive:'같거나 작은 수'}),
    reverse:toggle('역방향 배치'),reverseGap:range('역방향 숫자 차이',1,2000),
    reverseMode:choice('역방향 차이 조건',{within:'이하',exact:'정확히 일치'}),
    relayParity:choice('교차 줄 홀짝 조건',{different:'다른 홀짝',same:'같은 홀짝',any:'제한 없음'}),relayGap:range('교차 줄 최대 차이',1,2000),
  }],
  ['턴',{
    min:range('최소 제출 장수',1,30),max:range('최대 제출 장수',1,30),unlimited:toggle('최대 제출 수 제한 해제'),
    emptyMin:range('덱 소진 후 최소 제출',1,30),turnEnd:choice('턴 종료 조건',{manual:'직접 종료',automatic:'최대 제출 또는 더 놓을 수 없으면 자동 종료'}),
  }],
  ['특수 규칙',{
    charging:toggle('공용 충전'),initialCharge:range('초기 충전',0,30),maxCharge:range('최대 충전',1,30),
    chargeGain:choice('충전 획득',{relay:'교차 배치',forward:'일반 배치',any:'모든 배치'}),reverseCost:toggle('역방향 배치 시 충전 사용'),
    signaling:toggle('협력 신호'),signalLimit:range('좌석당 턴별 신호 횟수',1,20),
    timed:toggle('턴 제한시간'),seconds:range('제한시간(초)',5,600),
    cardCounting:{...toggle('카드 카운팅 (초보자 보조)'),description:'이미 테이블에 배치된 숫자 카드를 자동으로 기록하여 경기 중 확인할 수 있습니다.'},
  }],
];

const numberField = (label,key,value,min,max) =>
  `<label class="field">${label}<input type="number" data-rule="${key}" min="${min}" max="${max}" value="${escapeHtml(value ?? '')}" required></label>`;

function ruleField(key,spec) {
  const {label,options,min,max} = spec;
  if (options) return `<label class="field">${label}<select data-rule="${key}">${selectOptions(options,DEFAULT_RULES[key])}</select></label>`;
  if (spec.toggle) return `<label><input type="checkbox" data-rule="${key}"> ${label}
    ${spec.description ? `<br><small class="muted">${spec.description}</small>` : ''}</label>`;
  return numberField(label,key,DEFAULT_RULES[key],min,max);
}

function presets() {
  const raw = readStorage(presetKey).entries;
  return Array.isArray(raw) ? raw.filter(entry => typeof entry?.name==='string' && entry.rules) : [];
}

export function mountRules(container,initial,playerCount,changed) {
  container.innerHTML = `<details class="stack lifeline-rules" data-rule-editor><summary>커스텀 규칙과 프리셋</summary>
    <div class="stack">
      <div class="actions">
        <label class="field">프리셋<select data-preset></select></label>
        <button type="button" class="button secondary" data-preset-load>불러오기</button>
        <button type="button" class="button secondary" data-preset-reset>기본값 복원</button>
      </div>
      <div class="actions"><label class="field">저장할 이름<input maxlength="32" data-preset-name></label>
        <button type="button" class="button secondary" data-preset-save>프리셋 저장</button>
      </div>
      <p class="muted" data-rules-status role="status"></p>
      ${groups.map(([title,fields],index) => `<fieldset><legend>${title}</legend>
        <div class="ll-options settings-grid">${Object.entries(fields).map(([key,spec]) => ruleField(key,spec)).join('')}
        ${index===0 ? DEFAULT_RULES.handSizes.map((size,i) => numberField(`${i+1}인 초기 손패`,`hand-${i}`,size,1,30)).join('') : ''}</div>
        ${index===1 ? '<div class="ll-options settings-grid" data-anchors></div>' : ''}</fieldset>`).join('')}
    </div></details>`;
  const field = key => container.querySelector(`[data-rule="${key}"]`);
  const anchors = container.querySelector('[data-anchors]');
  const selected = container.querySelector('[data-preset]');
  const name = container.querySelector('[data-preset-name]');
  const status = message => { container.querySelector('[data-rules-status]').textContent = message; };
  const ruleFields = groups.flatMap(([,fields]) => Object.keys(fields));
  const value = input => input.type==='checkbox' ? input.checked : input.type==='number' ? input.valueAsNumber : input.value;
  const read = () => ({...Object.fromEntries(ruleFields.map(key => [key,value(field(key))])),
    handSizes:DEFAULT_RULES.handSizes.map((_,i) => value(field(`hand-${i}`))),
    anchors:[...anchors.querySelectorAll('input')].map(value),
  });
  function renderAnchors(values) {
    const count = value(field('lines'));
    if (!Number.isInteger(count) || count<1 || count>9) return;
    const first = value(field('first'));
    const last = value(field('last'));
    const rise = value(field('rises'));
    const relay = value(field('relay'));
    anchors.innerHTML = Array.from({length:count},(_,i) => {
      const fallback = i<rise ? first-1 : i===rise && relay ? Math.floor((first+last)/2) : last+1;
      return numberField(`${i+1}번 줄 시작 수`,`anchor-${i}`,values[i] ?? fallback,-1000,1000);
    }).join('');
  }
  function fill(rules) {
    for (const key of ruleFields) {
      const input = field(key);
      if (input.type==='checkbox') input.checked = rules[key];
      else input.value = rules[key];
    }
    DEFAULT_RULES.handSizes.forEach((_,i) => { field(`hand-${i}`).value = rules.handSizes[i]; });
    renderAnchors(rules.anchors);
  }
  function refreshPresets(index = '') {
    const builtin = selectOptions([['','기본 규칙'],['classic','클래식 협력']],String(index));
    const personal = selectOptions(presets().map(({name},i) => [String(i),name]),String(index));
    selected.innerHTML = `<optgroup label="기본 제공">${builtin}</optgroup>${personal ? `<optgroup label="개인 프리셋">${personal}</optgroup>` : ''}`;
  }
  function replace(rules) {
    fill(rules);
    changed?.();
  }
  container.addEventListener('input',event => {
    if (!event.target.matches('[data-rule]')) return;
    if (event.target===field('lines')) renderAnchors(read().anchors);
    status('');
    changed?.();
  });
  container.querySelector('[data-preset-load]').onclick = () => {
    const item = /^\d+$/.test(selected.value) ? presets()[Number(selected.value)] : null;
    replace(item?.rules ?? (selected.value==='classic' ? CLASSIC_COOP_RULES : DEFAULT_RULES));
    name.value = item?.name ?? '';
    status('프리셋을 불러왔습니다.');
  };
  container.querySelector('[data-preset-reset]').onclick = () => {
    replace(DEFAULT_RULES);
    selected.value = name.value = '';
    status('기본 규칙으로 복원했습니다.');
  };
  container.querySelector('[data-preset-save]').onclick = () => {
    try {
      const title = name.value.trim();
      if (!title) throw new Error('프리셋 이름을 입력하세요.');
      const rules = readRules(read(),playerCount());
      const entries = presets();
      const existing = entries.findIndex(entry => entry.name===title);
      const index = existing<0 ? entries.length : existing;
      entries[index] = {name:title,rules};
      writeStorage(presetKey,{entries});
      if (JSON.stringify(presets()[index])!==JSON.stringify(entries[index])) throw new Error('브라우저가 프리셋을 저장하지 못했습니다.');
      refreshPresets(index);
      status(`‘${title}’ 프리셋을 저장했습니다.`);
    } catch (error) { status(error.message); }
  };
  fill(initial ?? DEFAULT_RULES);
  refreshPresets();
  return read;
}

export function summarizeRules(rules) {
  const values = {...rules, ...Object.fromEntries(groups.flatMap(([,fields]) => Object.entries(fields)).map(([key,spec]) => {
    const raw = rules[key];
    return [key,spec.options?.find(([value]) => value===raw)?.[1] ?? (spec.toggle ? raw ? '켜짐' : '꺼짐' : raw)];
  }))};
  return [
    `카드 ${rules.first}–${rules.last} (${cardCount(rules)}장) · 초기 손패 ${rules.handSizes.join(' / ')}장 (1–5인) · ${values.refill}`,
    `전체 ${rules.lines}줄 · ${lanesFor(rules).map(lane => `${lane.label} ${lane.anchor}에서 시작`).join(' · ')}`,
    `상승 ${values.rise} · 하강 ${values.fall} · 역방향 ${rules.reverse ? `${rules.reverseGap} ${values.reverseMode}` : '꺼짐'}`,
    ...(rules.relay ? [`교차 ${values.relayParity} · 최대 차이 ${rules.relayGap}`] : []),
    `턴 최소 ${rules.min}장 · 최대 ${rules.unlimited ? '제한 없음' : `${rules.max}장`} · 덱 소진 후 최소 ${rules.emptyMin}장 · ${values.turnEnd}`,
    `충전 ${rules.charging ? `초기 ${rules.initialCharge}, 최대 ${rules.maxCharge}, ${values.chargeGain} 시 획득, 역방향 소모 ${values.reverseCost}` : '꺼짐'}`,
    `협력 신호 ${rules.signaling ? `좌석당 턴별 ${rules.signalLimit}회` : '꺼짐'} · 제한시간 ${rules.timed ? `${rules.seconds}초` : '꺼짐'} · 카드 카운팅 ${values.cardCounting}`,
  ];
}
