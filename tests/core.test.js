import test from 'node:test';
import assert from 'node:assert/strict';
import { games, gamesFor } from '../shared/game-catalog.js';
import { createMockBackend } from '../shared/mock.js';
import { createPageScope, removeAfter } from '../shared/page-scope.js';
import { reconcile } from '../shared/realtime.js';

test('portal and lobbies list only released games that support the corresponding mode', t => {
  const oldLength = games.length;
  t.after(() => { games.length = oldLength; });
  games.push(
    { id:'test-game', status:'testing', modes:{ online:true }, loadMock() {} },
    { id:'local-game', status:'released', modes:{ single:true } },
  );
  assert.deepEqual(gamesFor().map(game => game.id),['6nimmt','lifeline','local-game']);
  assert.deepEqual(gamesFor('online').map(game => game.id),['6nimmt','lifeline']);
  assert.deepEqual(gamesFor('mock').map(game => game.id),['6nimmt','lifeline']);
});

test('Mock routes by the stored game, preserves old rooms and imports only the requested adapter', async t => {
  const storage = () => {
    const values = new Map();
    return { getItem:key => values.get(key) ?? null, setItem:(key,value) => values.set(key,value) };
  };
  const locks = { request:async (_key,run) => run() };
  const globals = { localStorage:storage(), sessionStorage:storage(), navigator:{ locks }, window:new EventTarget() };
  for (const [key,value] of Object.entries(globals)) {
    const previous = Object.getOwnPropertyDescriptor(globalThis,key);
    Object.defineProperty(globalThis,key,{ value, configurable:true });
    t.after(() => {
      if (previous) Object.defineProperty(globalThis,key,previous);
      else delete globalThis[key];
    });
  }
  const profile = { id:'legacy-host', nickname:'방장' };
  sessionStorage.setItem('my-arcade-mock-profile-v1',JSON.stringify(profile));
  localStorage.setItem('my-arcade-mock-rooms-v1',JSON.stringify({
    LEGACY:{
      id:'legacy-room',code:'LEGACY',game:'6nimmt',host:profile.id,status:'waiting',
      members:[{id:profile.id,name:profile.nickname,ready:false}],
      settings:{humans:2,npcs:[]},listed:true,updated:Date.now(),revision:0,match:null,
    },
  }));
  const loaded = [];
  const fixtures = {
    'test-game':{
      async loadMock() {
        loaded.push('test-game');
        return {
          createSettings:() => ({ humans:1, target:7 }),
          start(room) { room.match = { id:'test-match', counter:0 }; },
          projectMatch:room => room.match,
          command(room,_viewer,action) {
            assert.equal(action,'increment');
            room.match.counter++;
            return {};
          },
        };
      },
    },
    '6nimmt':{
      async loadMock() {
        loaded.push('6nimmt');
        return import('../games/6nimmt/mock-room.js');
      },
    },
  };
  const backend = createMockBackend(id => fixtures[id]);
  const first = await backend.command('create',null,{ game:'test-game',listed:true });
  const second = await backend.command('create',null,{ game:'test-game',listed:true });
  assert.equal((await backend.list('test-game')).length,2);
  assert.equal((await backend.snapshot('LEGACY')).game,'6nimmt');
  for (const room of [first,second]) {
    await backend.command('ready',room.code,{ ready:true });
    await backend.command('start',room.code);
  }
  const key = 'my-arcade-mock-rooms-v1';
  let notified = 0;
  const stop = backend.watch(first,() => { notified++; },() => {});
  const emitCommand = async room => {
    const oldValue = localStorage.getItem(key);
    await backend.command('increment',room.code,{ game:'6nimmt' });
    window.dispatchEvent(Object.assign(new Event('storage'),{ key,oldValue,newValue:localStorage.getItem(key) }));
  };
  assert.equal(notified,1);
  await emitCommand(second);
  assert.equal(notified,1);
  await emitCommand(first);
  assert.equal(notified,2);
  stop();
  await emitCommand(second);
  assert.equal(notified,2);
  assert.equal((await backend.snapshot(first.code,true)).match.counter,1);
  assert.equal((await backend.snapshot(second.code,true)).match.counter,2);
  assert.deepEqual(loaded,['test-game']);
  assert.deepEqual((await backend.list('6nimmt')).map(room => room.code),['LEGACY']);
  assert.deepEqual(loaded,['test-game']);
  await backend.command('ready','LEGACY',{ready:true});
  assert.deepEqual(loaded,['test-game','6nimmt']);
});

test('page scope aborts owned work on exit and refresh ignores a request completed after exit', async () => {
  const page = new EventTarget();
  const { signal } = createPageScope(page);
  const cached = new Event('pagehide');
  Object.defineProperty(cached,'persisted',{ value:true });
  page.dispatchEvent(cached);
  assert.equal(signal.aborted,false);

  let removed = 0;
  removeAfter({ remove:() => removed++ },60000,signal);
  let finish;
  const response = new Promise(resolve => { finish = resolve; });
  let applied = false;
  const refresh = reconcile(() => response,() => { applied = true; },assert.fail,() => !signal.aborted);
  const inFlight = refresh();
  page.dispatchEvent(new Event('pagehide'));
  assert.equal(signal.aborted,true);
  assert.equal(removed,1);
  finish({});
  await inFlight;
  assert.equal(applied,false);
});
