import test from 'node:test';
import assert from 'node:assert/strict';
import { TOTAL, newMatch, applyAction, projection, seeded, placement, handSize, auditState } from '../games/the-game/rules.js';
import { automatedAction } from '../games/the-game/npc.js';
import { cleanSettings } from '../games/the-game/room-settings.js';

const seats = (count,level='human') => Array.from({length:count},(_,i) => ({id:'p'+i,name:'Player '+i,level}));
const act = (match,type,args={},id=match.players[match.seat].id,now=1000) =>
  applyAction(match,id,{...args,type,version:match.version},now);

test('all seat counts deal distinct, conserved cards and project just the viewer hand',()=>{
  for (let count=1; count<=5; count++) {
    const state = newMatch('local',seats(count),{},seeded(7777));
    assert.equal(state.hands.length,count);
    assert.ok(state.hands.every(hand => hand.length===handSize(count)));
    assert.equal(state.deck.length,TOTAL-count*handSize(count));
    assert.ok(auditState(state));
    for (const player of seats(count)) {
      const view = projection(state,player.id);
      assert.ok(!('deck' in view || 'hands' in view));
      assert.deepEqual(view.hand,state.hands[view.own]);
      assert.deepEqual(view.players.map(p => p.count),state.hands.map(hand => hand.length));
      view.hand[0] = -1;
      assert.ok(auditState(state));
    }
  }
});

test('normal, relay, and charged reversals are distinct and amount is bounded',()=>{
  const board = [24,36,52];
  assert.equal(placement(board,0,29,0),'forward');
  assert.equal(placement(board,0,46,2),'forward');
  assert.equal(placement(board,0,43,1),'relay');
  assert.equal(placement(board,0,42,1),null);
  assert.equal(placement(board,0,49,1),null);
  assert.equal(placement(board,1,18,0),'return');
  assert.equal(placement(board,1,58,2),'return');
  assert.equal(placement(board,1,17,0),null);
  assert.equal(placement(board,0,23,0),null);
  assert.equal(placement(board,3,0,0),null);
});

test('seat, stale state, hand possession and end-turn validation prevent duplicate or invalid moves',()=>{
  const state = newMatch('local',seats(2),{seconds:30},seeded(54),1000);
  const initial = structuredClone(state);
  const card = state.hands[0][0];
  assert.throws(()=>act(state,'end'),/한 장/);
  assert.throws(()=>act(state,'place',{card,lane:0},'p1'),/현재 차례/);
  assert.throws(()=>act(state,'place',{card:state.hands[1][0],lane:0}),/놓을 수 없습니다/);
  assert.deepEqual(state,initial);
  act(state,'place',{card,lane:0});
  assert.throws(()=>applyAction(state,'p0',{type:'place',card,lane:0,version:0}),/상태가 바뀌었습니다/);
  assert.throws(()=>act(state,'place',{card,lane:0}),/놓을 수 없습니다/);
  act(state,'end',{},'p0',3000);
  assert.equal(state.seat,1);
  assert.equal(state.deadline,33000);
  assert.equal(state.hands[0].length,5);
  assert.ok(auditState(state));
});

test('signals reject arbitrary card payloads and are restricted once per game turn',()=>{
  const state = newMatch('local',seats(3),{},seeded(55));
  assert.throws(()=>act(state,'signal',{key:'card-12',lane:0}),/협력 신호/);
  assert.throws(()=>act(state,'signal',{key:'help',lane:2}),/협력 신호/);
  act(state,'signal',{key:'hold',lane:1,hidden:17},'p1');
  assert.throws(()=>act(state,'signal',{key:'use',lane:2},'p1'),/한 번/);
  assert.deepEqual(state.signals,[{seat:1,key:'hold',lane:1,turn:1}]);
});

test('bounded automated games terminate and possess no duplicates, including an emptied deck',()=>{
  let clears=0, blocks=0, emptied=0, reversals=0;
  for (const level of ['easy','normal','hard']) for (let i=0; i<25; i++) {
    const state = newMatch('local',seats(1+i%5,level),{},seeded(600+i));
    for (let step=0; !state.result && step<600; step++) {
      const current = state.players[state.seat];
      const own = projection(state,current.id);
      const action = automatedAction(own,level);
      applyAction(state,current.id,action);
      assert.ok(auditState(state));
    }
    assert.ok(state.result);
    if (state.result==='cleared') clears++;
    if (state.result==='blocked') blocks++;
    if (!state.deck.length) emptied++;
    reversals += state.history.filter(event => event.kind==='return').length;
  }
  assert.ok(clears>0 && blocks>0 && emptied>0 && reversals>0);
});

test('offline save validation rejects duplicate cards, invalid counters and corrupt public moves',()=>{
  const state = newMatch('saved',seats(2),{},seeded(31));
  assert.ok(auditState(JSON.parse(JSON.stringify(state))));
  const card=state.hands[0][0];
  act(state,'place',{card,lane:0});
  assert.equal(auditState({...state,history:[{...state.history[0],previous:999}]}),false);
  assert.equal(auditState({...state,deck:[...state.deck,card]}),false);
  assert.equal(auditState({...state,seat:9}),false);
  assert.equal(auditState({...state,settings:{seconds:-1}}),false);
});

test('Mock room settings require capacity, typed clocks and known NPC strategies',()=>{
  assert.deepEqual(cleanSettings({humans:1,npcs:[{name:' N ',level:'hard'}],seconds:30}),
    {humans:1,npcs:[{name:'N',level:'hard'}],seconds:30});
  for (const settings of [{humans:1},{humans:6},{seconds:-1},{npcs:[{name:'N',level:'unknown'}]}]) {
    assert.throws(()=>cleanSettings(settings));
  }
});
