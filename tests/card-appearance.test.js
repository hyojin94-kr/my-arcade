import assert from 'node:assert/strict';
import test from 'node:test';
import { cardAppearance, cardBody, cardTone } from '../games/6nimmt/card-appearance.js';

test('random point buckets are monotonic and reduce the number of gilded cards',()=>{
  const ranges = {
    2:[1,2], 7:[1,1,1,1,2,3,5], 10:[1,1,1,1,1,2,2,2,3,5],
    15:[1,1,1,1,1,1,1,1,2,2,2,3,3,3,5],
    20:[1,1,1,1,1,1,1,1,1,1,2,2,2,2,2,3,3,3,5,7],
  };
  for (const [max,tones] of Object.entries(ranges)) {
    assert.deepEqual(tones.map((_,index)=>cardTone(index+1,Number(max))),tones);
  }
});

test('the classic 55 mark is independent of the display of exact randomized points',()=>{
  assert.match(cardAppearance(55,7,null),/data-baron/);
  assert.doesNotMatch(cardAppearance(55,1,20),/data-baron/);
  assert.equal(cardAppearance(88,16,20),cardAppearance(104,17,20));
  assert.notEqual(cardBody(88,16),cardBody(104,17));
  assert.deepEqual([1,2,3,5,7].map(point=>cardTone(point)),[1,2,3,5,7]);
});
