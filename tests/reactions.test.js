import test from 'node:test';
import assert from 'node:assert/strict';
import { gateReactions, reactionTopic } from '../shared/reactions.js';

test('receiver displays only known seats, allowlisted emoji and one reaction per sender window',()=>{
  let time=0;
  const delivered=[];
  const receive=gateReactions(['a','b'],(...message)=>delivered.push(message),()=>time);
  assert.equal(receive('outsider','smile'),false);
  assert.equal(receive('a','text argument'),false);
  assert.equal(receive('a','smile'),true);
  assert.equal(receive('a','anger'),false);
  assert.equal(receive('b','laugh'),true);
  time=3000;
  assert.equal(receive('a','cool'),true);
  assert.deepEqual(delivered,[['a','smile'],['b','laugh'],['a','cool']]);
  assert.notEqual(reactionTopic('room','one','a'),reactionTopic('room','two','a'));
});
