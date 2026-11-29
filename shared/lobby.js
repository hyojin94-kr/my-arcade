import { onlineConfigured } from './config.js';
import { getSupabase, rpc } from './supabase.js';
import { anonymousProfile, setNickname } from './auth.js';
import { watchSupabaseRoom } from './realtime.js';

export async function lobbyBackend(mode) {
  if (mode === 'mock') return (await import('./mock.js')).createMockBackend();

  const client = await getSupabase();
  return {
    profile: () => anonymousProfile(client),
    nickname: name => setNickname(client, name),
    snapshot: (code, includeMatch = false) => rpc(client, 'arcade_snapshot', { p_code: code, p_match: includeMatch }),
    command: (action, code, payload = {}) =>
      rpc(client, 'arcade_command', { p_action: action, p_code: code, p_payload: payload }),
    watch: (room, update, status) => watchSupabaseRoom(client, room.code, room.id, room.viewer, update, status),
  };
}

export function readMode(params) {
  return params.get('mode') === 'mock' || onlineConfigured === false && !params.has('code') && params.get('mode') !== 'online' ?
    'mock' : 'online';
}

export function roomLink(base, { code, game }, mode) {
  const url = new URL(base, location.href);
  url.searchParams.set('game', game);
  url.searchParams.set('code', code);
  url.searchParams.set('mode', mode);
  return url;
}
