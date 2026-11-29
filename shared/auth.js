import { rpc } from './supabase.js';

export function cleanNickname(value) {
  const name = String(value ?? '').trim();
  if (!name || Array.from(name).length > 16) throw new Error('닉네임은 1~16자로 입력하세요.');
  return name;
}

export async function anonymousProfile(client) {
  const current = await client.auth.getSession();
  if (current.error) throw current.error;
  if (!current.data.session) {
    const { error } = await client.auth.signInAnonymously();
    if (error) throw error;
  }
  return rpc(client, 'arcade_profile', { p_nickname: null });
}

export function setNickname(client, nickname) {
  return rpc(client, 'arcade_profile', { p_nickname: cleanNickname(nickname) });
}
