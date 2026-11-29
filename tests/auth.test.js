import assert from 'node:assert/strict';
import test from 'node:test';
import { anonymousProfile, setNickname } from '../shared/auth.js';

test('opening the lobby is read-only until the player enters a nickname', async () => {
  let session = null;
  const calls = [];
  const client = {
    auth: {
      getSession: async () => ({ data: { session } }),
      signInAnonymously: async () => {
        calls.push('sign-in');
        session = {};
        return {};
      },
    },
    rpc: async (name, params) => {
      calls.push([name, params]);
      return { data: { nickname: params.p_nickname ?? '게스트' } };
    },
  };
  assert.equal(await anonymousProfile(client), null);
  await assert.rejects(setNickname(client, '  '), /닉네임/);
  assert.deepEqual(calls, []);
  assert.deepEqual(await setNickname(client, ' 게스트 '), { nickname: '게스트' });
  assert.deepEqual(await anonymousProfile(client), { nickname: '게스트' });
  assert.deepEqual(calls, [
    'sign-in',
    ['arcade_profile', { p_nickname: '게스트' }],
    ['arcade_profile', { p_nickname: null }],
  ]);
});

test('missing production migrations return a lobby error with a retry path', async () => {
  const client = {
    auth: { getSession: async () => ({ data: { session: {} } }) },
    rpc: async () => ({ error: { code: 'PGRST202' } }),
  };
  await assert.rejects(setNickname(client, '게스트'), /서버 배포/);
});
