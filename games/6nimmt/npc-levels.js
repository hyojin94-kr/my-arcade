export const LEVELS = {
  lv1:'LV.1 · 바보',lv2:'LV.2 · 입문자',lv3:'LV.3 · 일반 플레이어',
  lv4:'LV.4 · 숙련 플레이어',lv5:'LV.5 · 고인물',
};

export function npcLevel(level) {
  if (Object.hasOwn(LEVELS,level)) return level;
  return {easy:'lv1',normal:'lv3',hard:'lv5'}[level] ?? 'lv3';
}
