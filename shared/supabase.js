import { config, onlineConfigured } from './config.js';

let client;
export function getSupabase() {
  if (!onlineConfigured) throw new Error('Supabase 설정이 비어 있습니다. 싱글, 로컬 또는 Mock 체험을 이용하세요.');
  client ??= import('https://cdn.jsdelivr.net/npm/@supabase/supabase-js@2.94.0/+esm')
    .then(({ createClient }) => createClient(config.supabaseUrl, config.publishableKey, {
      auth: { storageKey: 'my-arcade-auth-v1', detectSessionInUrl: false },
    }))
    .catch(error => {
      client = undefined;
      throw error;
    });
  return client;
}

export async function rpc(client, name, args) {
  const { data, error } = await client.rpc(name, args);
  if (error) throw new Error(error.message);
  return data;
}
