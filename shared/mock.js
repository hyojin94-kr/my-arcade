import { applyItem, pickDeadline } from '../games/6nimmt/items.js';
import { watchMockReactions } from './reactions.js';
import { getGame } from './catalog.js';
import { cleanNickname } from './auth.js';
import { cleanRoomName, cleanSettings, DEFAULT_SETTINGS, ROOM_CODE, ROOM_TTL } from './lobby-rules.js';
import { createMatch, matchView, submitCard, submitRow, markRoundReady } from '../games/6nimmt/rules.js';
import { driveMatch } from '../games/6nimmt/match-events.js';
import { setClock } from './play-settings.js';

const STORAGE = 'my-arcade-mock-rooms-v1';
const PROFILE = 'my-arcade-mock-profile-v1';
const roomCode = () => Array.from(crypto.getRandomValues(new Uint8Array(6)),
  value => 'ABCDEFGHJKLMNPQRSTUVWXYZ23456789'[value % 32]).join('');
const load = () => JSON.parse(localStorage.getItem(STORAGE) ?? '{}');

function roomView(room, viewer) {
  const { id, code, game, host, status, members, settings, revision, match } = room;
  return { id, code, game, host, status, members, settings, revision, viewer, roomName:room.roomName, listed:room.listed, matchId: match?.id ?? null };
}

function projectMatch(room, viewer, now = Date.now()) {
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

export function createMockBackend() {
  let profile = JSON.parse(sessionStorage.getItem(PROFILE) ?? 'null');
  profile ??= { id: crypto.randomUUID(), nickname: '' };
  sessionStorage.setItem(PROFILE, JSON.stringify(profile));

  function find(rooms, code) {
    const room = ROOM_CODE.test(code ?? '') ? rooms[code] : null;
    if (!room || Date.now() - room.updated >= ROOM_TTL) throw new Error('방이 없거나 만료되었습니다.');
    return room;
  }

  function read(code, includeMatch = false) {
    const room = find(load(), code);
    if (room.closed && room.members.some(member=>member.id===profile.id)) {
      throw Object.assign(new Error('이 방이 폐쇄되었습니다.'),{code:'PT410'});
    }
    if (!room.members.some(member => member.id === profile.id)) throw new Error('이 방에 참가하세요.');
    return { ...roomView(room, profile.id), match: includeMatch && room.match ? projectMatch(room, profile.id) : null };
  }

  function mutate(action, code, payload) {
    const rooms = load();
    for (const [key, room] of Object.entries(rooms)) {
      if (Date.now() - room.updated >= ROOM_TTL) delete rooms[key];
    }
    let room;
    let rejected;
    if (action === 'create') {
      if (!getGame(payload.game) || !profile.nickname) throw new Error('게임과 닉네임을 확인하세요.');
      do { code = roomCode(); } while (rooms[code]);
      room = rooms[code] = {
        id: crypto.randomUUID(), code, game: payload.game, host: profile.id,
        status: 'waiting', members: [], settings:cleanSettings({...DEFAULT_SETTINGS,rules:payload.rules,clockMode:payload.clockMode,selectionSeconds:payload.selectionSeconds}),
        roomName:cleanRoomName(payload.roomName ?? '',profile.nickname),listed:payload.listed === true,
        revision: 0, updated: Date.now(), match: null,
      };
    } else room = find(rooms, code);

    const member = room.members.find(entry => entry.id === profile.id);
    if (room.closed) throw new Error('방이 없거나 만료되었습니다.');
    if (['create', 'join'].includes(action)) {
      if (member) return roomView(room, profile.id);
      if (!profile.nickname || room.status !== 'waiting' || room.members.length >= room.settings.humans) {
        throw new Error('빈 좌석이 없거나 참가할 수 없는 방입니다.');
      }
      room.members.push({ id: profile.id, name: profile.nickname, ready: false });
    } else {
      if (!member) throw new Error('이 방에 참가하세요.');
      if (action === 'rematch' && room.status === 'finished' && room.leases) maintainSeats(room, profile.id, action, Date.now());
      if (['settings', 'start', 'rematch'].includes(action) && room.host !== profile.id) throw new Error('방장만 설정할 수 있습니다.');
      if (['settings', 'start', 'ready', 'leave'].includes(action) && room.status !== 'waiting') throw new Error('대기 중인 방에서만 가능합니다.');

      switch (action) {
        case 'close':
          if (room.host!==profile.id) throw new Error('방장만 방을 폐쇄할 수 있습니다.');
          if (payload.confirmation!==room.code) throw new Error('방 폐쇄를 확인하세요.');
          room.closed=true;
          break;
        case 'settings':
          room.settings = cleanSettings(payload);
          if (room.settings.humans < room.members.length) throw new Error('현재 참가자 수보다 좌석을 줄일 수 없습니다.');
          room.members.forEach(entry => { entry.ready = false; });
          break;
        case 'ready':
          if (typeof payload.ready !== 'boolean') throw new Error('준비 상태를 확인하세요.');
          member.ready = payload.ready;
          break;
        case 'leave':
          room.members = room.members.filter(entry => entry !== member);
          if (room.host === profile.id) room.host = room.members[0]?.id ?? null;
          if (!room.members.length) delete rooms[code];
          break;
        case 'start':
        case 'rematch': {
          if (action === 'rematch') {
            if (room.status !== 'finished') throw new Error('게임이 아직 끝나지 않았습니다.');
            if (room.leases) {
              const now = Date.now();
              const departed = room.members.filter(entry => room.leases[entry.id] <= now);
              room.members = room.members.filter(entry => !departed.includes(entry));
              room.settings.humans -= departed.length;
              room.settings.npcs.push(...departed.map(entry => ({ name: entry.name, level: 'normal' })));
            }
            room.status = 'waiting';
            room.match = null;
            delete room.leases;
            room.members.forEach(entry => { entry.ready = false; });
            break;
          }
          if (room.members.length !== room.settings.humans || room.members.some(entry => !entry.ready)) {
            throw new Error('실제 플레이어 좌석이 모두 채워지고 준비해야 합니다.');
          }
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
          room.status = 'playing';
          break;
        }
        case 'item':
        case 'pulse':
        case 'withdraw':
        case 'pick':
        case 'take':
        case 'round-ready': {
          const { match } = room;
          if (match?.id !== payload.matchId) throw new Error('이미 끝났거나 다른 게임입니다.');
          const now = Date.now();
          const prior = { ...match, events: match.events.slice(), picks: match.picks.slice() };
          if (action === 'pulse' || action === 'withdraw') {
            const changed = room.leases && maintainSeats(room, profile.id, action, now);
            if (room.status === 'playing') driveMatch(match, now);
            setClock(match, prior, room.settings.selectionSeconds, now, room.settings.clockMode);
            if (match.phase === 'end') room.status = 'finished';
            const progressed = prior.round !== match.round || prior.events.length !== match.events.length || prior.picks.some((pick, i) => pick !== match.picks[i]);
            if (changed || progressed) {
              room.revision++;
              room.updated = now;
            }
            if (room.leases || progressed) localStorage.setItem(STORAGE, JSON.stringify(rooms));
            return { ...roomView(room, profile.id), match: projectMatch(room, profile.id, now) };
          }
          if (room.status !== 'playing') throw new Error('이미 끝났거나 다른 게임입니다.');
          const actor=match.players.findIndex(player=>player.id===profile.id);
          const deadline=pickDeadline(match,actor);
          if (deadline!=null && deadline<=now) {
            driveMatch(match, now);
            rejected = '제한시간이 종료되어 서버가 대신 선택했습니다.';
          } else {
            if (room.leases?.[profile.id] <= now) throw new Error('좌석에 다시 접속한 뒤 선택하세요.');
            if (action==='item') applyItem(match,actor,{...payload,turn:payload.round},Math.random,now);
            else if (action === 'pick') submitCard(match, profile.id, payload.round, payload.card);
            else if (action === 'take') submitRow(match, profile.id, payload.round, payload.seq, payload.row);
            else markRoundReady(match,profile.id,payload.round);
            if (room.leases) room.leases[profile.id] = now + room.settings.reconnectSeconds * 1000;
          }
          setClock(match, prior, room.settings.selectionSeconds, now, room.settings.clockMode);
          if (match.phase === 'end') room.status = 'finished';
          break;
        }
        default:
          throw new Error('지원하지 않는 동작입니다.');
      }
    }

    room.updated = Date.now();
    room.revision++;
    localStorage.setItem(STORAGE, JSON.stringify(rooms));
    return { ...roomView(room, profile.id), rejected, closed:room.closed };
  }

  return {
    list: async game => Object.values(load()).filter(room=>room.listed && room.game===game
      && !room.closed && room.status!=='finished' && Date.now()-room.updated<ROOM_TTL).sort((a,b)=>b.updated-a.updated).slice(0,50).map(room=>({
      id:room.id,code:room.code,game:room.game,status:room.status,roomName:room.roomName,listed:room.listed,
      humans:room.settings.humans,participants:room.members.length,npcs:room.settings.npcs.length,
      clockMode:room.settings.clockMode ?? (room.settings.selectionSeconds ? 'timer' : 'normal'),
      roundCount:room.settings.roundCount,houseRules:Boolean(room.settings.houseRulesEnabled),
      joinable:room.status==='waiting' && room.members.length<room.settings.humans,
    })),
    profile: async () => profile,
    nickname: async nickname => {
      profile = { ...profile, nickname: cleanNickname(nickname) };
      sessionStorage.setItem(PROFILE, JSON.stringify(profile));
      return profile;
    },
    snapshot: async (code, includeMatch) => read(code, includeMatch),
    command: async (action, code, payload = {}) => {
      if (!navigator.locks) throw new Error('Mock 체험에는 Web Locks를 지원하는 보안 환경(HTTPS 또는 localhost)이 필요합니다.');
      return navigator.locks.request(STORAGE, () => mutate(action, code, payload));
    },
    reactions: watchMockReactions,
    watch(room, update, status, closed=update) {
      const handler = event => {
        if (event.key !== STORAGE) return;
        if (load()[room.code]?.closed) closed(); else update();
      };
      window.addEventListener('storage', handler);
      status(true, null);
      update();
      return () => window.removeEventListener('storage', handler);
    },
  };
}
