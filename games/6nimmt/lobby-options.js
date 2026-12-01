import { describeRules, setHousePreset, setupHouseControls } from './house-settings.js';
import { clockModes, clockOptions, leaseOptions, roundOptions } from './play-settings.js';
import { LEVELS, npcLevel } from './npc-levels.js';
import { escapeHtml } from '../../shared/dom.js';
import { selectOptions as options } from '../../shared/select-options.js';

const $ = id => document.getElementById(id);
const numerals = (first, last) => Array.from({ length: last - first + 1 }, (_, i) => [first + i, `${first + i}명`]);
const modeFor = settings => settings.clockMode ?? (settings.selectionSeconds ? 'timer' : 'normal');

export const protocol = 2;

export function mountCreate(container) {
  container.innerHTML = `
      <label class="field">새 방 프리셋<select id="room-preset"><option value="normal">CLASSIC</option><option value="timer">SPEED</option><option value="hardcore">HARDCORE</option><option value="chaos">CHAOS</option><option value="custom" disabled>커스텀</option></select></label>
      <details id="create-house" class="house-controls panel"></details>`;
  let mode = 'normal';
  let applyingPreset = false;
  const preset = $('room-preset');
  const house = $('create-house');
  const rules = setupHouseControls(house,null,()=>{
    if (!applyingPreset) preset.value='custom';
  },{itemsAvailable:true,timed:()=>mode!=='normal'});
  preset.onchange = () => {
    mode = preset.value === 'chaos' ? 'normal' : preset.value;
    applyingPreset = true;
    setHousePreset(house,preset.value);
    applyingPreset = false;
  };
  return () => ({ rules:rules(), clockMode:mode, selectionSeconds:mode==='timer' ? 20 : 0 });
}

export function roomSummary(settings) {
  const time = settings.selectionSeconds ? ` · ${settings.selectionSeconds}초` : '';
  return [describeRules(settings.rules), `${clockModes[modeFor(settings)]}${time} · ${settings.roundCount ?? 1}라운드`];
}

export function directorySummary(entry) {
  return `${clockModes[entry.clockMode] ?? '일반'} · ${entry.roundCount}라운드 · ${entry.houseRules ? '하우스룰 적용' : '기본 규칙'}`;
}

export function npcLabel(npc) {
  return LEVELS[npcLevel(npc.level)];
}

export function finishedPulseDelay(settings) {
  return settings.replaceMissing ? settings.reconnectSeconds * 500 : null;
}

function renderNpcFields(npcs) {
  $('npc-settings').innerHTML = npcs.map((npc, i) => `
    <div class="npc-fields">
      <label class="field">NPC ${i + 1} 이름<input data-name="${i}" maxlength="16" required value="${escapeHtml(npc.name)}"></label>
      <label class="field">난이도<select data-level="${i}">${options(Object.entries(LEVELS), npcLevel(npc.level))}</select></label>
    </div>`).join('');
}

export function mountSettings(container, settings, savedDraft, memberCount, changed) {
  let draft = savedDraft ?? structuredClone(settings);
  function render(settings) {
    container.innerHTML = `
        <h3>좌석 설정</h3>
        <div class="settings-grid">
          <label class="field">실제 플레이어<select id="humans">${options(numerals(Math.max(memberCount, 1), 6), settings.humans)}</select></label>
          <label class="field">NPC<select id="npc-count"></select></label>
          <label class="field">경기 라운드 수<select id="round-count">${options(roundOptions.map(n => [n,n+'라운드']), settings.roundCount ?? 1)}</select></label>
          <label class="field">게임 모드<select id="clock-mode">${options(Object.entries(clockModes),modeFor(settings))}</select></label>
          <label class="field">카드 · 줄 선택 제한시간<select id="selection-seconds">${options(clockOptions.map(seconds => [seconds, seconds ? seconds+'초' : '시간제한 없음']), settings.selectionSeconds ?? 0)}</select></label>
          <label class="field">재접속 유예시간<select id="reconnect-seconds">${options(leaseOptions.map(seconds => [seconds, seconds+'초']), settings.reconnectSeconds ?? 30)}</select></label>
        </div>
        <label class="lease-option"><input id="replace-missing" type="checkbox" ${settings.replaceMissing ? 'checked' : ''}> 이탈 좌석 NPC 자동 대체</label>
        <div id="npc-settings"></div>
        <details id="settings-house" class="house-controls panel"></details>`;
  }
  render(draft);
  const updateCounts = count => {
    const minimum = draft.humans === 1 ? 1 : 0;
    draft.npcs = Array.from({ length: Math.max(minimum, Math.min(count, 6 - draft.humans)) }, (_, i) =>
      draft.npcs[i] ?? { name: `NPC ${i + 1}`, level: 'normal' });
    $('npc-count').innerHTML = options(numerals(minimum, 6 - draft.humans), draft.npcs.length);
    renderNpcFields(draft.npcs);
  };
  updateCounts(draft.npcs.length);
  draft = savedDraft;
  $('humans').onchange = event => {
    draft ??= structuredClone(settings);
    draft.humans = Math.max(memberCount, Number(event.target.value));
    updateCounts(draft.npcs.length);
    changed(draft);
  };
  $('npc-count').onchange = event => {
    draft ??= structuredClone(settings);
    updateCounts(Number(event.target.value));
    changed(draft);
  };
  $('npc-settings').oninput = event => {
    const { name, level } = event.target.dataset;
    draft ??= structuredClone(settings);
    if (name !== undefined) draft.npcs[Number(name)].name = event.target.value;
    if (level !== undefined) draft.npcs[Number(level)].level = event.target.value;
    changed(draft);
  };
  for (const [id, key] of [['round-count','roundCount'],['reconnect-seconds','reconnectSeconds'],['replace-missing','replaceMissing']]) {
    $(id).onchange = ({target}) => {
      draft ??= structuredClone(settings);
      draft[key] = target.type === 'checkbox' ? target.checked : Number(target.value);
      changed(draft);
    };
  }
  const syncClock=()=>{
    $('clock-mode').value=modeFor(draft ?? settings);
    $('selection-seconds').value=(draft ?? settings).selectionSeconds ?? 0;
    $('selection-seconds').disabled=modeFor(draft ?? settings)==='hardcore';
  };
  $('clock-mode').onchange=({target})=>{
    draft ??= structuredClone(settings);
    draft.clockMode=target.value;
    draft.selectionSeconds=target.value==='hardcore' ? 10 : target.value==='normal' ? 0 : draft.selectionSeconds || 20;
    syncClock();
    $('settings-house').dispatchEvent(new Event('change'));
    changed(draft);
  };
  $('selection-seconds').onchange=({target})=>{
    draft ??= structuredClone(settings);
    draft.selectionSeconds=Number(target.value);
    draft.clockMode=draft.selectionSeconds ? 'timer' : 'normal';
    syncClock();
    $('settings-house').dispatchEvent(new Event('change'));
    changed(draft);
  };
  syncClock();
  setupHouseControls($('settings-house'),(draft ?? settings).rules,rules=>{
    draft ??=structuredClone(settings);
    draft.rules=rules;
    changed(draft);
  },{itemsAvailable:true,timed:()=>modeFor(draft ?? settings)!=='normal'});
  return () => ({ ...(draft ?? settings), clockMode:modeFor(draft ?? settings) });
}

export function directoryFields(settings) {
  return {
    clockMode:settings.clockMode ?? (settings.selectionSeconds ? 'timer' : 'normal'),
    roundCount:settings.roundCount,houseRules:Boolean(settings.houseRulesEnabled),
  };
}
