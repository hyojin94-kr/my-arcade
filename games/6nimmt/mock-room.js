import { applyItem, pickDeadline } from './items.js';
import { cleanSettings, DEFAULT_SETTINGS } from './room-settings.js';
import { createMatch, matchView, submitCard, submitRow, markRoundReady } from './rules.js';
import { driveMatch } from './match-events.js';
import { setClock } from './play-settings.js';

export { cleanSettings };

export function createSettings(payload) {
  return cleanSettings({ ...DEFAULT_SETTINGS, rules:payload.rules, clockMode:payload.clockMode, selectionSeconds:payload.selectionSeconds });
}

export function projectMatch(room, viewer, now = Date.now()) {
  const { match, leases = {} } = room;
  const pendingLeases = match.players.flatMap((player, seat) => {
    const expiry = leases[player.id];
    return expiry != null && (expiry > now || !match.substitutes?.[seat]) ? [expiry] : [];
  });
  return {
    ...matchView(match, viewer), opensAt: match.opensAt, deadline: match.deadline,
    nextInputDeadline:match.phase==='pick' && match.deadline!=null ? Math.min(match.deadline,...match.picks.flatMap((pick,seat)=>
        pick==null && pickDeadline(match,seat)!=null ? [pickDeadline(match,seat)] : [])) : null,
    serverNow: now, substitutes: match.substitutes, ownLease: leases[viewer] ?? null,
    nextLease: pendingLeases.length ? Math.min(...pendingLeases) : null,
  };
}

function maintainSeats(room, viewer, action, now) {
  if (!room.settings.replaceMissing) return false;
  const { leases, match } = room;
  const oldHost = room.host;
  leases[viewer] = action === 'withdraw' ? now : now + room.settings.reconnectSeconds * 1000;
  const substitutes = match.players.map(player => player.level === 'human' && leases[player.id] <= now);
  const changed = substitutes.some((value, seat) => value !== match.substitutes?.[seat]);
  match.substitutes = substitutes;
  if (leases[room.host] <= now) {
    room.host = room.members.find(member => leases[member.id] > now)?.id ?? room.host;
  }
  return changed || oldHost !== room.host;
}

export function beforeRematch(room, viewer) {
  if (room.status === 'finished' && room.leases) maintainSeats(room,viewer,'rematch',Date.now());
}

export function rematch(room) {
  if (!room.leases) return;

  const now = Date.now();
  const departed = room.members.filter(entry => room.leases[entry.id] <= now);
  room.members = room.members.filter(entry => !departed.includes(entry));
  room.settings.humans -= departed.length;
  room.settings.npcs.push(...departed.map(entry => ({ name: entry.name, level: 'normal' })));
  delete room.leases;
}

export function start(room) {
  const players = [
    ...room.members.map(entry => ({ id: entry.id, name: entry.name, level: 'human' })),
    ...room.settings.npcs.map((npc, index) => ({ ...npc, id: `npc-${index}` })),
  ];
  room.match = createMatch(crypto.randomUUID(), players, { totalRounds:room.settings.roundCount ?? 1,rules:room.settings.rules,timed:Boolean(room.settings.selectionSeconds) });
  const now = Date.now();
  setClock(room.match, null, room.settings.selectionSeconds, now, room.settings.clockMode);
  if (room.settings.replaceMissing) {
    room.leases = Object.fromEntries(room.members.map(entry => [entry.id, now + room.settings.reconnectSeconds * 1000]));
  }
}

export function command(room, viewer, action, payload) {
  if (!['item','pulse','withdraw','pick','take','round-ready'].includes(action)) {
    throw new Error('지원하지 않는 동작입니다.');
  }
  let rejected;
  const { match } = room;
  if (!match || match.id !== payload.matchId) throw new Error('이미 끝났거나 다른 게임입니다.');
  const now = Date.now();
  const prior = { ...match, events: match.events.slice(), picks: match.picks.slice() };
  if (action === 'pulse' || action === 'withdraw') {
    const changed = room.leases && maintainSeats(room, viewer, action, now);
    if (room.status === 'playing') driveMatch(match, now);
    setClock(match, prior, room.settings.selectionSeconds, now, room.settings.clockMode);
    if (match.phase === 'end') room.status = 'finished';
    const progressed = prior.round !== match.round || prior.events.length !== match.events.length || prior.picks.some((pick, i) => pick !== match.picks[i]);
    if (changed || progressed) {
      room.revision++;
      room.updated = now;
    }
    return { pulse:true, persist: Boolean(room.leases || progressed), match: projectMatch(room, viewer, now) };
  }
  if (room.status !== 'playing') throw new Error('이미 끝났거나 다른 게임입니다.');
  const actor=match.players.findIndex(player=>player.id===viewer);
  const deadline=pickDeadline(match,actor);
  if (deadline!=null && deadline<=now) {
    driveMatch(match, now);
    rejected = '제한시간이 종료되어 서버가 대신 선택했습니다.';
  } else {
    if (room.leases?.[viewer] <= now) throw new Error('좌석에 다시 접속한 뒤 선택하세요.');
    if (action==='item') applyItem(match,actor,{...payload,turn:payload.round},Math.random,now);
    else if (action === 'pick') submitCard(match, viewer, payload.round, payload.card);
    else if (action === 'take') submitRow(match, viewer, payload.round, payload.seq, payload.row);
    else markRoundReady(match,viewer,payload.round);
    if (room.leases) room.leases[viewer] = now + room.settings.reconnectSeconds * 1000;
  }
  setClock(match, prior, room.settings.selectionSeconds, now, room.settings.clockMode);
  if (match.phase === 'end') room.status = 'finished';
  return { rejected };
}
