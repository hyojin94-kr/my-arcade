import { cleanNickname } from '../../shared/auth.js';
import { CLOCKS, LEVELS } from './rules.js';

export function cleanSettings(payload) {
  const { humans = 2,npcs = [],seconds = 0 } = payload;
  if (!Number.isInteger(humans) || humans<1 || !Array.isArray(npcs)
    || humans+npcs.length<2 || humans+npcs.length>5 || !CLOCKS.includes(seconds)) {
    throw new Error('온라인 좌석은 2–5명이고 실제 플레이어가 한 명 이상이어야 합니다.');
  }
  return { humans,seconds,npcs:npcs.map(npc => {
    if (!Object.hasOwn(LEVELS,npc?.level)) throw new Error('NPC 난이도를 선택하세요.');
    return { name:cleanNickname(npc.name),level:npc.level };
  }) };
}

export const createSettings = cleanSettings;
