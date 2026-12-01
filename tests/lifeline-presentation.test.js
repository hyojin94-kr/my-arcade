import test from 'node:test';
import assert from 'node:assert/strict';
import { applyAction,newMatch,projection } from '../games/lifeline/rules.js';
import { tableTransitions } from '../games/lifeline/table-transitions.js';

const players = [{id:'host',name:'Host'},{id:'guest',name:'Guest'}];
const ordered = () => 0.999;
const submit = (state,seat,card) => applyAction(state,players[seat].id,{type:'place',card,lane:seat===0 ? 0 : 2,version:state.version});
const end = (state,seat) => applyAction(state,players[seat].id,{type:'end',version:state.version});

test('An aggregated Lifeline snapshot presents public plays and draws in order, revealing only the viewer’s new hand cards',() => {
  const state = newMatch('room',players,{},ordered);
  const before = projection(state,'host');
  submit(state,0,68);
  end(state,0);
  submit(state,1,67);
  end(state,1);
  const after = projection(state,'host');
  const steps = tableTransitions(before,after);
  assert.deepEqual(steps.map(step => [step.type,step.event?.seat ?? step.seat]),[['place',0],['draw',0],['place',1],['draw',1]]);
  assert.deepEqual(steps[1].faces,[62]);
  assert.deepEqual(steps[3].faces,[]);
  assert.equal(steps[3].remaining,after.remaining);
  assert.deepEqual(tableTransitions(after,after),[]);
});

test('Immediate and empty-hand refill use the game’s actual boundaries',() => {
  const fast = newMatch('fast',players,{refill:'immediate'},ordered);
  const before = projection(fast,'host');
  submit(fast,0,68);
  assert.deepEqual(tableTransitions(before,projection(fast,'host')).map(step => step.type),['place','draw']);

  const empty = newMatch('empty',players,{refill:'empty',handSizes:[2,2,2,2,2]},ordered);
  const opening = projection(empty,'host');
  submit(empty,0,71);
  submit(empty,0,72);
  assert.deepEqual(tableTransitions(opening,projection(empty,'host')).map(step => step.type),['place','place']);
  end(empty,0);
  assert.deepEqual(tableTransitions(opening,projection(empty,'host')).at(-1).faces,[68,67]);
});
