import { getGame } from './catalog.js';
import { cleanNickname } from './auth.js';
import { cleanSettings, DEFAULT_SETTINGS, ROOM_CODE, ROOM_TTL } from './lobby-rules.js';
import { createMatch, matchView, submitCard, submitRow } from '../games/6nimmt/rules.js';

const STORAGE = 'my-arcade-mock-rooms-v1';
const PROFILE = 'my-arcade-mock-profile-v1';
const roomCode = () => Array.from(crypto.getRandomValues(new Uint8Array(6)),
  value => 'ABCDEFGHJKLMNPQRSTUVWXYZ23456789'[value % 32]).join('');
const load = () => JSON.parse(localStorage.getItem(STORAGE) ?? '{}');

function roomView(room, viewer) {
  const { id, code, game, host, status, members, settings, revision, match } = room;
  return { id, code, game, host, status, members, settings, revision, viewer, matchId: match?.id ?? null };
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
    if (!room.members.some(member => member.id === profile.id)) throw new Error('이 방에 참가하세요.');
    return { ...roomView(room, profile.id), match: includeMatch && room.match ? matchView(room.match, profile.id) : null };
  }

  function mutate(action, code, payload) {
    const rooms = load();
    for (const [key, room] of Object.entries(rooms)) {
      if (Date.now() - room.updated >= ROOM_TTL) delete rooms[key];
    }
    let room;
    if (action === 'create') {
      if (!getGame(payload.game) || !profile.nickname) throw new Error('게임과 닉네임을 확인하세요.');
      do { code = roomCode(); } while (rooms[code]);
      room = rooms[code] = {
        id: crypto.randomUUID(), code, game: payload.game, host: profile.id,
        status: 'waiting', members: [], settings: cleanSettings(DEFAULT_SETTINGS),
        revision: 0, updated: Date.now(), match: null,
      };
    } else room = find(rooms, code);

    const member = room.members.find(entry => entry.id === profile.id);
    if (['create', 'join'].includes(action)) {
      if (member) return roomView(room, profile.id);
      if (!profile.nickname || room.status !== 'waiting' || room.members.length >= room.settings.humans) {
        throw new Error('빈 좌석이 없거나 참가할 수 없는 방입니다.');
      }
      room.members.push({ id: profile.id, name: profile.nickname, ready: false });
    } else {
      if (!member) throw new Error('이 방에 참가하세요.');
      if (['settings', 'start', 'rematch'].includes(action) && room.host !== profile.id) throw new Error('방장만 설정할 수 있습니다.');
      if (['settings', 'start', 'ready', 'leave'].includes(action) && room.status !== 'waiting') throw new Error('대기 중인 방에서만 가능합니다.');

      switch (action) {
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
            room.status = 'waiting';
            room.match = null;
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
          room.match = createMatch(crypto.randomUUID(), players);
          room.status = 'playing';
          break;
        }
        case 'pick':
        case 'take':
          if (room.status !== 'playing' || room.match.id !== payload.matchId) throw new Error('이미 끝났거나 다른 게임입니다.');
          if (action === 'pick') submitCard(room.match, profile.id, payload.round, payload.card);
          else submitRow(room.match, profile.id, payload.round, payload.seq, payload.row);
          if (room.match.phase === 'end') room.status = 'finished';
          break;
        default:
          throw new Error('지원하지 않는 동작입니다.');
      }
    }

    room.updated = Date.now();
    room.revision++;
    localStorage.setItem(STORAGE, JSON.stringify(rooms));
    return roomView(room, profile.id);
  }

  return {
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
    watch(room, update, status) {
      const handler = event => {
        if (event.key === STORAGE) update();
      };
      window.addEventListener('storage', handler);
      status(true, null);
      update();
      return () => window.removeEventListener('storage', handler);
    },
  };
}
