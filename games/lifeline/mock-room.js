import { newMatch, projection, applyAction, expireTurn } from './rules.js';
import { automatedAction } from './npc.js';
export { cleanSettings,createSettings } from './room-settings.js';

function drive(room, now) {
  const state = room.match;
  while (!state.result && state.players[state.seat].level==='npc') {
    const player = state.players[state.seat];
    applyAction(state,player.id,automatedAction(projection(state,player.id)),now);
  }
  if (state.result) room.status = 'finished';
}

export function start(room) {
  const now = Date.now();
  room.match = newMatch(crypto.randomUUID(),[
    ...room.members.map(({id,name}) => ({id,name,level:'human'})),
    ...room.settings.npcs.map((npc,i) => ({...npc,id:'npc-'+i})),
  ],room.settings.rules,Math.random,now);
  return room.match.result ? 'finished' : 'playing';
}

export const projectMatch = (room, viewer) => projection(room.match,viewer);

export function command(room, viewer, action, request) {
  const state = room.match;
  if (!state || request.matchId!==state.id) throw new Error('진행 중인 경기를 확인하세요.');
  const now = Date.now();
  if (action==='pulse') {
    if (!expireTurn(state,now)) return {pulse:true,match:projectMatch(room,viewer)};
  } else {
    if (state.deadline!==null && now>=state.deadline) throw new Error('턴 제한시간이 지났습니다.');
    applyAction(state,viewer,{...request,type:action},now);
  }
  drive(room,now);
  return {};
}
