import { cleanNickname } from './auth.js';

export const ROOM_TTL = 24 * 60 * 60 * 1000;
export const ROOM_CODE = /^[A-Z0-9]{6}$/;
export const DEFAULT_SETTINGS = { humans: 2, npcs: [
  { name: 'NPC 1', level: 'normal' }, { name: 'NPC 2', level: 'normal' },
  { name: 'NPC 3', level: 'normal' }, { name: 'NPC 4', level: 'normal' },
] };

export function cleanSettings(settings) {
  const { humans, npcs } = settings;
  if (!Number.isInteger(humans) || humans < 2 || humans > 6 || !Array.isArray(npcs) || humans + npcs.length > 6) {
    throw new Error('실제 플레이어는 2~6명, 전체 좌석은 최대 6명입니다.');
  }
  return { humans, npcs: npcs.map(npc => {
    if (!['easy', 'normal', 'hard'].includes(npc.level)) throw new Error('지원하지 않는 NPC 난이도입니다.');
    return { name: cleanNickname(npc.name), level: npc.level };
  }) };
}
