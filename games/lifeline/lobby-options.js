import { escapeHtml } from '../../shared/dom.js';
import { selectOptions } from '../../shared/select-options.js';
import { mountRules,summarizeRules } from './rule-form.js';
import { DEFAULT_RULES } from './settings.js';
import { cleanSettings } from './room-settings.js';

const count = (from,to) => Array.from({length:to-from+1},(_,i) => [from+i,i+from]);

function seatForm(container, settings, memberCount, changed) {
  let npcs = settings.npcs;
  container.innerHTML = `
    <div class="settings-grid">
      <label class="field">실제 플레이어<select data-humans>${selectOptions(count(Math.max(memberCount,1),5),settings.humans)}</select></label>
      <label class="field">NPC<select data-bots></select></label>
    </div>
    <div data-npcs></div>
    <div data-rules></div>`;
  const field = id => container.querySelector(`[data-${id}]`);
  const humans = () => Number(field('humans').value);
  const readNpcs = () => [...field('npcs').querySelectorAll('input')].map(input => ({name:input.value,level:'npc'}));
  const readRules = mountRules(field('rules'),settings.rules,() => humans()+Number(field('bots').value),() => changed?.(read()));
  const read = () => ({humans:humans(),npcs:readNpcs(),rules:readRules()});
  function render(total) {
    const amount = Math.min(5-humans(),total);
    field('bots').innerHTML = selectOptions(count(0,5-humans()),amount);
    field('npcs').innerHTML = Array.from({length:amount},(_,index) => `<label class="field">NPC ${index+1} 이름
      <input maxlength="16" value="${escapeHtml(npcs[index]?.name ?? 'NPC '+(index+1))}" required></label>`).join('');
  }
  render(npcs.length);
  container.onchange = event => {
    if (field('rules').contains(event.target)) return;
    npcs = readNpcs();
    if ([field('humans'),field('bots')].includes(event.target)) render(Number(field('bots').value));
    changed?.(read());
  };
  return read;
}

export function mountCreate(container) {
  const read = seatForm(container,{humans:2,npcs:[],rules:DEFAULT_RULES},1);
  return () => cleanSettings(read());
}
export const mountSettings = (container,settings,draft,count,changed) => seatForm(container,draft??settings,count,changed);
export const ruleSummary = settings => summarizeRules(settings.rules ?? DEFAULT_RULES);
export const directoryFields = settings => ({selectionSeconds:settings.selectionSeconds});
export const directorySummary = ({selectionSeconds,clockMode}) => {
  if (selectionSeconds) return `턴 제한 ${selectionSeconds}초`;
  return clockMode==='timer' ? '턴 제한 사용' : '시간 제한 없음';
};
