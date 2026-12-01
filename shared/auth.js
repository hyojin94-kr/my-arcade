import { rpc } from './supabase.js';

export function cleanNickname(value) {
  const name = String(value ?? '').trim();
  if (!name || Array.from(name).length > 16) throw new Error('닉네임은 1~16자로 입력하세요.');
  return name;
}

export async function anonymousProfile(client, signal) {
  const current = await client.auth.getSession();
  signal?.throwIfAborted();
  if (current.error) throw current.error;
  if (!current.data.session) return null;
  return rpc(client, 'arcade_profile', { p_nickname: null },signal);
}

export async function setNickname(client, nickname, signal) {
  const name = cleanNickname(nickname);
  const current = await client.auth.getSession();
  signal?.throwIfAborted();
  if (current.error) throw current.error;
  if (!current.data.session) {
    const { error } = await client.auth.signInAnonymously();
    if (error?.code === 'anonymous_provider_disabled') {
      throw new Error('서버의 익명 로그인이 비활성화되어 있습니다. 싱글, 로컬 또는 Mock을 이용할 수 있습니다.');
    }
    if (error) throw error;
  }
  return rpc(client, 'arcade_profile', { p_nickname: name },signal);
}
