import { watchSupabaseReactions } from './reactions.js';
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
    reactions: (room, members, receive, status) => watchSupabaseReactions(client,room,members,receive,status),
    watch: (room, update, status) => watchSupabaseRoom(client, room.code, room.id, room.viewer, update, status),
  };
}

export function readMode(params, configured = onlineConfigured) {
  const requested = params.get('mode');
  if (requested === 'mock' || requested === 'online') return requested;
  return configured || params.has('code') ? 'online' : 'mock';
}

export function roomLink(base, { code, game }, mode) {
  const url = new URL(base, location.href);
  url.searchParams.set('game', game);
  url.searchParams.set('code', code);
  url.searchParams.set('mode', mode);
  return url;
}
