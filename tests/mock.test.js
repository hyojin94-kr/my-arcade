import test from 'node:test';
import assert from 'node:assert/strict';
import { createMockBackend } from '../shared/mock.js';
import { ROOM_CODE } from '../shared/lobby-rules.js';
import { readMode } from '../shared/lobby.js';

function storage() {
  const values = new Map();
  return { getItem: key => values.get(key) ?? null, setItem: (key, value) => values.set(key, value) };
}

test('configured and unconfigured routes distinguish mock and real links', () => {
  assert.equal(readMode(new URLSearchParams(), true), 'online');
  assert.equal(readMode(new URLSearchParams(), false), 'mock');
  for (const configured of [true, false]) {
    assert.equal(readMode(new URLSearchParams('mode=online'), configured), 'online');
    assert.equal(readMode(new URLSearchParams('code=ABC123'), configured), 'online');
    assert.equal(readMode(new URLSearchParams('code=ABC123&mode=mock'), configured), 'mock');
  }
});

test('mock joins two tabs, gates host commands, restores state and runs a rematch', async () => {
  let pending = Promise.resolve();
  Object.defineProperty(globalThis, 'navigator', {
    configurable: true, value: { locks: { request(_key, run) {
      const result = pending.then(run);
      pending = result.catch(() => {});
      return result;
    } } },
  });
  globalThis.localStorage = storage();
  const hostSession = storage();
  globalThis.sessionStorage = hostSession;
  const host = createMockBackend();
  const hostProfile = await host.nickname('방장');
  const { code } = await host.command('create', null, { game: '6nimmt' });
  assert.match(code, ROOM_CODE);
  globalThis.sessionStorage = storage();
  const guest = createMockBackend();
  const guestProfile = await guest.nickname('손님');
  await assert.rejects(guest.snapshot(code));
  await guest.command('join', code);
  await assert.rejects(guest.command('settings', code, { humans: 2, npcs: [] }));
  await assert.rejects(guest.command('start', code));
  await assert.rejects(host.command('start', code));
  await host.command('settings', code, { humans: 2, npcs: [{ name: '연습 NPC', level: 'hard' }] });
  await Promise.all([host, guest].map(backend => backend.command('ready', code, { ready: true })));
  await host.command('start', code);
  let state = (await host.snapshot(code, true)).match;
  assert.equal(state.players.length, 3);
  assert.equal(state.events.length, 0);
  const matchId = state.id;
  const card = state.own.hand[0];
  const first = { matchId, round: 1, card };
  const repeated = await Promise.allSettled([host.command('pick', code, first), host.command('pick', code, first)]);
  assert.deepEqual(repeated.map(result => result.status), ['fulfilled', 'rejected']);

  globalThis.sessionStorage = hostSession;
  const restored = createMockBackend();
  assert.equal((await restored.profile()).id, hostProfile.id);
  assert.equal((await restored.snapshot(code, true)).match.own.pick, card);
  assert.equal((await guest.snapshot(code, true)).match.own.pick, null);
  const clients = new Map([[hostProfile.id, host], [guestProfile.id, guest]]);
  while (state.phase !== 'end') {
    const before = state.events.length;
    if (state.phase === 'take') {
      const person = clients.get(state.players[state.pending.seat].id);
      await person.command('take', code, { matchId, round: state.round, seq: before, row: 0 });
    } else {
      for (const client of clients.values()) {
        const view = (await client.snapshot(code, true)).match;
        if (view.round !== state.round || view.phase !== 'pick' || view.own.pick !== null) continue;
        await client.command('pick', code, { matchId, round: state.round, card: view.own.hand[0] });
      }
    }
    state = (await host.snapshot(code, true)).match;
  }
  assert.equal(state.events.length, 30);
  assert.equal((await guest.snapshot(code)).status, 'finished');
  await assert.rejects(guest.command('rematch', code));
  await host.command('rematch', code);
  assert.equal((await guest.snapshot(code, true)).match, null);
  await host.command('leave', code);
  assert.equal((await guest.snapshot(code)).host, guestProfile.id);
});
