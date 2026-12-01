import { watchMockReactions } from './reactions.js';
import { getGame } from './game-catalog.js';
import { cleanNickname } from './auth.js';
import { cleanRoomName, ROOM_CODE, ROOM_TTL } from './room-rules.js';

const STORAGE = 'my-arcade-mock-rooms-v1';
const PROFILE = 'my-arcade-mock-profile-v1';
const roomCode = () => Array.from(crypto.getRandomValues(new Uint8Array(6)),
  value => 'ABCDEFGHJKLMNPQRSTUVWXYZ23456789'[value % 32]).join('');
const load = () => JSON.parse(localStorage.getItem(STORAGE) ?? '{}');

function roomView(room, viewer) {
  const { id, code, game, host, status, members, settings, revision, match } = room;
  return { id, code, game, host, status, members, settings, revision, viewer, roomName:room.roomName, listed:room.listed, matchId: match?.id ?? null };
}

export function createMockBackend(findGame = getGame) {
  const adapters = new Map();
  function adapter(id) {
    const game = findGame(id);
    if (!game?.loadMock) throw new Error('이 게임은 Mock 체험을 지원하지 않습니다.');
    if (!adapters.has(id)) {
      adapters.set(id,game.loadMock().catch(error => {
        adapters.delete(id);
        throw error;
      }));
    }
    return adapters.get(id);
  }

  let profile = JSON.parse(sessionStorage.getItem(PROFILE) ?? 'null');
  profile ??= { id: crypto.randomUUID(), nickname: '' };
  sessionStorage.setItem(PROFILE, JSON.stringify(profile));

  function find(rooms, code) {
    const room = ROOM_CODE.test(code ?? '') ? rooms[code] : null;
    if (!room || Date.now() - room.updated >= ROOM_TTL) throw new Error('방이 없거나 만료되었습니다.');
    return room;
  }

  async function read(code, includeMatch = false) {
    const room = find(load(), code);
    if (room.closed && room.members.some(member=>member.id===profile.id)) {
      throw Object.assign(new Error('이 방이 폐쇄되었습니다.'),{code:'PT410'});
    }
    if (!room.members.some(member => member.id === profile.id)) throw new Error('이 방에 참가하세요.');
    return { ...roomView(room, profile.id), match: includeMatch && room.match ? (await adapter(room.game)).projectMatch(room, profile.id) : null };
  }

  async function mutate(action, code, payload) {
    const rooms = load();
    for (const [key, room] of Object.entries(rooms)) {
      if (Date.now() - room.updated >= ROOM_TTL) delete rooms[key];
    }
    let room;
    let rejected;
    let game;
    if (action === 'create') {
      if (!profile.nickname) throw new Error('게임과 닉네임을 확인하세요.');
      game = await adapter(payload.game);
      do { code = roomCode(); } while (rooms[code]);
      room = rooms[code] = {
        id: crypto.randomUUID(), code, game: payload.game, host: profile.id,
        status: 'waiting', members: [], settings:game.createSettings(payload),
        roomName:cleanRoomName(payload.roomName ?? '',profile.nickname),listed:payload.listed === true,
        revision: 0, updated: Date.now(), match: null,
      };
    } else {
      room = find(rooms, code);
      if (payload.game && payload.game!==room.game
          && [payload.game,room.game].some(id => findGame(id)?.status==='testing')) {
        throw new Error('이 방의 게임을 확인하세요.');
      }
      game = await adapter(room.game);
    }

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
      if (action === 'rematch') game.beforeRematch?.(room,profile.id);
      if (['settings', 'start', 'rematch'].includes(action) && room.host !== profile.id) throw new Error('방장만 설정할 수 있습니다.');
      if (['settings', 'start', 'ready', 'leave'].includes(action) && room.status !== 'waiting') throw new Error('대기 중인 방에서만 가능합니다.');

      switch (action) {
        case 'close':
          if (room.host!==profile.id) throw new Error('방장만 방을 폐쇄할 수 있습니다.');
          if (payload.confirmation!==room.code) throw new Error('방 폐쇄를 확인하세요.');
          room.closed=true;
          break;
        case 'settings':
          room.settings = game.cleanSettings(payload);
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
            game.rematch?.(room);
            room.status = 'waiting';
            room.match = null;
            room.members.forEach(entry => { entry.ready = false; });
            break;
          }
          if (room.members.length !== room.settings.humans || room.members.some(entry => !entry.ready)) {
            throw new Error('실제 플레이어 좌석이 모두 채워지고 준비해야 합니다.');
          }
          room.status = game.start(room) ?? 'playing';
          break;
        }
        default: {
          const response = game.command(room,profile.id,action,payload);
          if (response.pulse) {
            if (response.persist) localStorage.setItem(STORAGE,JSON.stringify(rooms));
            return { ...roomView(room,profile.id), match:response.match };
          }
          rejected = response.rejected;
        }
      }
    }

    room.updated = Date.now();
    room.revision++;
    localStorage.setItem(STORAGE, JSON.stringify(rooms));
    return { ...roomView(room, profile.id), rejected, closed:room.closed };
  }

  return {
    async list(id) {
      const game = findGame(id);
      if (!game?.loadMock) return [];
      const lobby = await game.loadLobby?.();
      return Object.values(load()).filter(room=>room.listed && room.game===id
        && !room.closed && room.status!=='finished' && Date.now()-room.updated<ROOM_TTL)
        .sort((a,b)=>b.updated-a.updated).slice(0,50).map(room=>({
          id:room.id,code:room.code,game:room.game,status:room.status,roomName:room.roomName,listed:room.listed,
          humans:room.settings.humans,participants:room.members.length,npcs:room.settings.npcs?.length ?? 0,
          ...lobby?.directoryFields?.(room.settings),
          joinable:room.status==='waiting' && room.members.length<room.settings.humans,
        }));
    },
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
        const previous = JSON.parse(event.oldValue ?? '{}')[room.code];
        const next = JSON.parse(event.newValue ?? '{}')[room.code];
        if (JSON.stringify(previous) === JSON.stringify(next)) return;
        if (next?.closed) closed(); else update();
      };
      window.addEventListener('storage', handler);
      status(true, null);
      update();
      return () => window.removeEventListener('storage', handler);
    },
  };
}
