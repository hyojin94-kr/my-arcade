import assert from 'node:assert/strict';
import test from 'node:test';
import { penaltyIntensity, penaltyOutcomes } from '../games/6nimmt/cinematic.js';
import { itemEventText } from '../games/6nimmt/item-presentation.js';

test('penalty feedback scales with the table instead of changing the score',()=>{
  assert.equal(penaltyIntensity(0),'none');
  assert.equal(penaltyIntensity(4,{capacity:7,penaltyMax:20}),'light');
  assert.equal(penaltyIntensity(4),'medium');
  assert.equal(penaltyIntensity(9),'heavy');
  assert.equal(penaltyIntensity(15),'extreme');
  assert.equal(penaltyIntensity(15,{capacity:7,penaltyMax:20}),'light');
});

test('public outcome wording accounts for the already applied scoring floor',()=>{
  assert.deepEqual(penaltyOutcomes({base:3,penalty:2,modifiers:{shield:3,trap:2,gamble:0}}).map(result=>result.text),['방패 3점 방어','함정 +2점']);
  assert.equal(penaltyOutcomes({base:0,penalty:-1,modifiers:{shield:0,trap:0,gamble:-2}})[0].text,'도박 성공 · -1점');
  assert.equal(penaltyOutcomes({base:4,penalty:6,modifiers:{shield:0,trap:0,gamble:2}})[0].text,'도박 실패 · +2점');
});

test('public casts describe the user and target without reading private card fields',()=>{
  const players=[{name:'나'},{name:'NPC 1'}];
  assert.equal(itemEventText({seat:1,key:'steal',target:0,card:99},players),'NPC 1 · ⌛ 시간 강탈 · 나 · 다음 턴');
  assert.equal(itemEventText({seat:0,key:'trap',row:3},players),'나 · 🪤 함정 · 4줄');
  assert.equal(itemEventText({seat:0,key:'change',card:99},players),'나 · 🔄 변심');
});
