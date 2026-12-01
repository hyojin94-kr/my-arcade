import { escapeHtml } from '../../shared/dom.js';
import { selectOptions } from '../../shared/select-options.js';

const clock = [[0,'제한 없음'],[30,'30초'],[60,'60초'],[90,'90초']];
const levels = [['easy','EASY'],['normal','NORMAL'],['hard','HARD']];
const count = (from,to) => Array.from({length:to-from+1},(_,i) => [from+i,from+i]);

function seatForm(container, settings, memberCount, changed) {
  let npcs = settings.npcs ?? [];
  const people = Math.max(memberCount,1);
  container.innerHTML = `
    <div class="settings-grid">
      <label class="field">실제 플레이어<select id="ll-humans">${selectOptions(count(people,5),settings.humans)}</select></label>
      <label class="field">NPC<select id="ll-bots"></select></label>
    </div>
    <div id="ll-npcs"></div>
    <label class="field">하우스룰 · 턴 제한시간<select id="ll-clock">${selectOptions(clock,settings.seconds)}</select></label>`;
  const field = id => container.querySelector('#ll-'+id);
  const humans = () => Number(field('humans').value);
  const read = () => ({
    humans:humans(), seconds:Number(field('clock').value),
    npcs:[...field('npcs').querySelectorAll('.npc-fields')].map(row => ({
      name:row.querySelector('input').value,level:row.querySelector('select').value,
    })),
  });
  function render(total) {
    const minimum = Math.max(0,2-humans());
    const amount = Math.max(minimum,Math.min(5-humans(),total));
    field('bots').innerHTML = selectOptions(count(minimum,5-humans()),amount);
    field('npcs').innerHTML = Array.from({length:amount},(_,index) => `<div class="npc-fields">
      <label class="field">NPC ${index+1} 이름<input maxlength="16" value="${escapeHtml(npcs[index]?.name ?? 'NPC '+(index+1))}" required></label>
      <label class="field">난이도<select>${selectOptions(levels,npcs[index]?.level ?? 'normal')}</select></label></div>`).join('');
  }
  render(npcs.length);
  container.onchange = event => {
    npcs = read().npcs;
    if ([field('humans'),field('bots')].includes(event.target)) render(Number(field('bots').value));
    changed?.(read());
  };
  return read;
}

export const mountCreate = container => seatForm(container,{humans:2,npcs:[],seconds:0},1);
export const mountSettings = (container,settings,draft,count,changed) => seatForm(container,draft??settings,count,changed);
export const npcLabel = npc => levels.find(([key]) => key===npc.level)?.[1] ?? 'NORMAL';
export const roomSummary = settings => ['LIFELINE · 세 줄의 배치와 공용 충전', directorySummary(settings)];
export const directoryFields = settings => ({seconds:settings.seconds});
export const directorySummary = ({seconds,selectionSeconds}) => seconds || selectionSeconds ? `턴 제한 ${seconds||selectionSeconds}초` : '시간 제한 없음';
