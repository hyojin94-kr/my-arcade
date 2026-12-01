import { cleanNickname } from '../../shared/auth.js';
import { normalizeRules } from './variants.js';
import { LEVELS } from './npc-levels.js';
import { clockModes, clockOptions, leaseOptions, roundOptions } from './play-settings.js';

export const DEFAULT_SETTINGS = { humans: 2, roundCount: 1, selectionSeconds: 0, replaceMissing: false, reconnectSeconds: 30, npcs: [
  { name: 'NPC 1', level: 'normal' }, { name: 'NPC 2', level: 'normal' },
  { name: 'NPC 3', level: 'normal' }, { name: 'NPC 4', level: 'normal' },
] };

export function cleanSettings(settings) {
  const { humans,npcs,roundCount=1,clockMode,replaceMissing=false,reconnectSeconds=30 }=settings;
  const selectionSeconds=clockMode==='hardcore' ? 10 : clockMode==='normal' ? 0 : settings.selectionSeconds ?? 0;
  if (clockMode!==undefined && (!Object.hasOwn(clockModes,clockMode) || clockMode==='timer' && selectionSeconds===0)) {
    throw new Error('게임 모드와 제한시간을 확인하세요.');
  }
  if (!Number.isInteger(humans) || humans < 1 || humans > 6 || !Array.isArray(npcs) || humans + npcs.length > 6 || humans + npcs.length < 2) {
    throw new Error('실제 플레이어는 1명 이상, 전체 좌석은 2~6명입니다.');
  }
  if (!roundOptions.includes(roundCount) || !clockOptions.includes(selectionSeconds) || typeof replaceMissing !== 'boolean' || !leaseOptions.includes(reconnectSeconds)) {
    throw new Error('제한시간 또는 재접속 유예시간을 확인하세요.');
  }
  const rules=normalizeRules(settings.rules,selectionSeconds>0);
  return { ...(rules ? {rules,houseRulesEnabled:true} : {}),humans, roundCount, selectionSeconds, ...(clockMode===undefined ? {} : {clockMode}), replaceMissing, reconnectSeconds, npcs: npcs.map(npc => {
    if (!Object.hasOwn(LEVELS,npc.level) && !['easy','normal','hard'].includes(npc.level)) throw new Error('지원하지 않는 NPC 난이도입니다.');
    return { name: cleanNickname(npc.name), level: npc.level };
  }) };
}
