import { watchSupabaseReactions } from './reactions.js';
import { config, onlineConfigured } from './config.js';
import { getSupabase, rpc } from './supabase.js';
import { anonymousProfile, setNickname } from './auth.js';
import { watchSupabaseRoom } from './realtime.js';
import { createUsageMeter } from './usage.js';

export async function lobbyBackend(mode, { signal } = {}) {
  if (mode === 'mock') return (await import('./mock.js')).createMockBackend();

  const client = await getSupabase();
  const usage = createUsageMeter();
  async function call(code,method,args,batch=null) {
    usage.record(code,'send',args);
    try {
      const data = await rpc(client,method,args,signal);
      usage.record(code ?? data?.code,'receive',data);
      usage.ack(code,batch);
      return data;
    } catch (error) {
      usage.error(code,error);
      throw error;
    }
  }
  const observe = (code, emoji = false) => (direction,payload) => usage.record(code,direction,payload,{realtime:true,emoji});
  return {
    list: (game) => rpc(client,'arcade_list_rooms',{ p_game:game },signal),
    profile: () => anonymousProfile(client,signal),
    nickname: name => setNickname(client,name,signal),
    snapshot: (code, includeMatch = false) => call(code,'arcade_snapshot',{ p_code:code,p_match:includeMatch }),
    command: (action,code,payload={}) => {
      const batch = usage.batch(code,['rematch','withdraw','leave','close'].includes(action));
      return call(code,'arcade_command',{
        p_action:action,p_code:code,p_payload:batch ? { ...payload,_usage:batch } : payload,
      },batch);
    },
    lifelinePreview: config.lifelinePreview===true ? {
      client,observe: (code,direction,payload,realtime) => usage.record(code,direction,payload,{realtime}),
    } : null,
    reactions: (room,members,receive,status) => watchSupabaseReactions(client,room,members,receive,status,observe(room.code,true)),
    watch: (room,update,status,closed) => watchSupabaseRoom(client,room.code,room.id,room.viewer,update,status,observe(room.code),closed),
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
