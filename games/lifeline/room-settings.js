import { cleanNickname } from '../../shared/auth.js';
import { readRules } from './settings.js';

export function cleanSettings(payload) {
  const {humans = 2,npcs = [],rules} = payload;
  if (!Number.isInteger(humans) || humans<1 || !Array.isArray(npcs) || humans+npcs.length>5) {
    throw new Error('실제 플레이어 한 명 이상을 포함한 1–5개의 좌석이 필요합니다.');
  }
  const settings = readRules(rules,humans+npcs.length);
  return {
    humans,rules:settings,selectionSeconds:settings.timed ? settings.seconds : 0,
    npcs:npcs.map(npc => ({name:cleanNickname(typeof npc?.name==='string' ? npc.name : ''),level:'npc'})),
  };
}

export const createSettings = cleanSettings;
