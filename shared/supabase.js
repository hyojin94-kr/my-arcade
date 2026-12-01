import { config, onlineConfigured } from './config.js';

let gameClient;
let adminClient;
const adminStorageKey = 'my-arcade-admin-auth-v1';
const sdk = () => import('https://cdn.jsdelivr.net/npm/@supabase/supabase-js@2.94.0/+esm');

function connect(storageKey, storage) {
  if (!onlineConfigured) throw new Error('Supabase 설정이 비어 있습니다. 싱글, 로컬 또는 Mock 체험을 이용하세요.');
  return sdk().then(({ createClient }) => createClient(config.supabaseUrl,config.publishableKey,{
    auth:{ storageKey, storage, detectSessionInUrl:false },
  }));
}

export function getSupabase() {
  gameClient ??= connect('my-arcade-auth-v1').catch(error=>{ gameClient=undefined; throw error; });
  return gameClient;
}

export function getAdminSupabase() {
  adminClient ??= connect(adminStorageKey,sessionStorage).catch(error=>{ adminClient=undefined; throw error; });
  return adminClient;
}

export function hasAdminSession() {
  return Boolean(sessionStorage.getItem(adminStorageKey));
}

export function clearAdminSession() {
  for (const suffix of ['', '-user', '-code-verifier']) sessionStorage.removeItem(adminStorageKey + suffix);
}

export async function rpc(client, name, args, signal) {
  const request = client.rpc(name,args);
  const { data, error, status } = await (signal ? request.abortSignal(signal) : request);
  if (error?.code === 'PGRST202') {
    throw new Error('게임 서버 배포를 기다리는 중입니다. 잠시 후 다시 시도해 주세요.');
  }
  if (error) throw Object.assign(new Error(error.message),{code:error.code,status:error.status ?? status});
  return data;
}
