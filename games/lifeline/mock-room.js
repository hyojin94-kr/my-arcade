import { newMatch, projection, applyAction, legalMoves } from './rules.js';
import { automatedAction } from './npc.js';
export { cleanSettings,createSettings } from './room-settings.js';

function drive(room, now) {
  const state = room.match;
  while (!state.result) {
    const player = state.players[state.seat];
    if (player.level==='human') break;
    applyAction(state,player.id,automatedAction(projection(state,player.id),player.level),now);
  }
  if (state.result) room.status = 'finished';
}

export function start(room) {
  const now = Date.now();
  room.match = newMatch(crypto.randomUUID(),[
    ...room.members.map(({id,name}) => ({id,name,level:'human'})),
    ...room.settings.npcs.map((npc,i) => ({...npc,id:'npc-'+i})),
  ],room.settings,Math.random,now);
}

export const projectMatch = (room, viewer) => projection(room.match,viewer);

export function command(room, viewer, action, request) {
  const state = room.match;
  if (!state || request.matchId!==state.id || state.result) throw new Error('진행 중인 경기를 확인하세요.');
  const now = Date.now();
  if (action==='pulse') {
    if (state.deadline!==null && now>=state.deadline) {
      const player = state.players[state.seat];
      if (!state.placed) {
        const move = legalMoves(state.tops,state.charge,state.hands[state.seat])[0];
        applyAction(state,player.id,{...move,type:'place',version:state.version},now);
      }
      if (!state.result) applyAction(state,player.id,{type:'end',version:state.version},now);
    }
  } else {
    if (state.deadline!==null && now>=state.deadline) throw new Error('턴 제한시간이 지났습니다.');
    applyAction(state,viewer,{...request,type:action},now);
  }
  drive(room,now);
  return {};
}
