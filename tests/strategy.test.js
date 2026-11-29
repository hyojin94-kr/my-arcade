import test from 'node:test';
import assert from 'node:assert/strict';
import { cardAdvice, predictPlacement } from '../games/6nimmt/strategy.js';

test('private selection predicts from the visible board without a rank',()=>{
  const rows=[[9],[14],[20],[30]];
  assert.deepEqual(cardAdvice({rows,phase:'pick',own:{seat:0},reveal:[],events:[]},0,18),
    {card:18,row:1,slot:1,penalty:0});
  assert.equal(cardAdvice({rows,phase:'pick',own:{seat:0},handoff:true,reveal:[],events:[]},0,18),null);
});

test('preceding sixth cards can change the predicted row and never mutate real rows',()=>{
  const rows=[[10,11,12,13,15],[35],[38],[90]];
  const before=structuredClone(rows);
  assert.deepEqual(predictPlacement(rows,20),{row:0,slot:0,penalty:12});
  assert.deepEqual(predictPlacement(rows,20,[{card:17}]),{row:0,slot:1,penalty:0});
  assert.deepEqual(rows,before);
});

test('a forced predecessor suspends the slot estimate while keeping the public rank',()=>{
  const rows=[[9],[14],[20],[30]];
  const view={own:{seat:0},phase:'take',round:1,rows,events:[],reveal:[{seat:1,card:3},{seat:0,card:18}]};
  assert.deepEqual(cardAdvice(view,0),{card:18,rank:2,total:2,remaining:1,waiting:true});
  const resolved={...view,rows:[[9],[3],[20],[30]],events:[{round:1,seat:1}]};
  assert.deepEqual(cardAdvice(resolved,1),{card:18,rank:2,total:2,remaining:0,row:0,slot:1,penalty:0});
  assert.deepEqual(predictPlacement(rows,3),{forced:true});
});
