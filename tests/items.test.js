import assert from 'node:assert/strict';
import test from 'node:test';
import { applyItem, blackoutAt, chooseNpcItem, itemPool, pickDeadline, placementScore, startItemTurn } from '../games/6nimmt/items.js';
import { createMatch, matchView, npcView, submitCard } from '../games/6nimmt/rules.js';

const players=['a','b','c','d'].map(id=>({id,level:'human'}));
const variant={version:1,rows:4,capacity:5,penaltyMax:20,items:['mind','shield','steal']};
const newMatch=()=>createMatch('items',players,{manual:true,rules:variant,timed:true});
const use=(match,chair,key,payload={})=>{
  if (!match.itemState.hands[chair].includes(key)) match.itemState.hands[chair].push(key);
  return applyItem(match,chair,{key,turn:match.round,...payload},()=>0,match.opensAt ?? Date.now());
};

test('NPC item priority uses the actual row capacity',()=>{
  const seat={inventory:['shield','foresight'],level:'lv5',hand:[12,25],rows:[[3,7,9,10],[18]],
    scores:[0,0],seat:0,turn:2,timed:false,draw:()=>0,picked:[false,true]};
  assert.equal(chooseNpcItem({...seat,capacity:5}).key,'shield');
  assert.equal(chooseNpcItem({...seat,capacity:7}).key,'foresight');
});

test('initial pool is distinct, untimed excludes steal, fifth turn grants once via turn initialization',()=>{
  const match=newMatch();
  assert.ok(match.itemState.hands.every(hand=>hand.length===2 && new Set(hand).size===2));
  assert.deepEqual(itemPool(variant.items,false),['mind','shield']);
  assert.throws(()=>itemPool(['steal','mind'],false),/두 종류/);
  match.round=5;
  startItemTurn(match,()=>0);
  startItemTurn(match,()=>0);
  assert.ok(match.itemState.hands.every(hand=>hand.length===3));
  assert.ok(!Object.hasOwn(matchView(match,'b'),'itemState'));
});

test('mind and foresight are private; failed foresight is retained, and change is atomic',()=>{
  const m=newMatch();
  m.hands=[[1,90],[11,12],[22,23],[30,40]];
  m.itemState.hands=[['foresight'],['change'],['mind'],['shield']];
  assert.throws(()=>use(m,0,'foresight',{target:1}),/미제출/);
  assert.equal(m.itemState.used[0],0);
  submitCard(m,'b',1,11);
  use(m,0,'foresight',{target:1});
  use(m,1,'change',{card:12});
  use(m,2,'mind',{target:1});
  assert.deepEqual(matchView(m,'a').own.insight.cards.map(entry=>entry.card),[11]);
  assert.equal(matchView(m,'d').own.insight,undefined);
  assert.deepEqual(matchView(m,'c').own.insight.cards.map(entry=>entry.card),[11,12]);
  assert.equal(m.picks[1],12);
  assert.ok(m.itemEvents.every(event=>!Object.hasOwn(event,'card')));
  assert.throws(()=>use(m,1,'change',{card:11}),/현재 사용할/);
});

test('swap skips the submitted card and keeps the same set of cards',()=>{
  const m=newMatch();
  m.hands=[[1,90],[11,12],[22,23],[30,40]];
  submitCard(m,'b',1,11);
  const prior=m.hands.flat().sort((a,b)=>a-b);
  use(m,0,'swap',{target:1,card:90});
  assert.deepEqual(m.hands.slice(0,2),[[1,12],[11,90]]);
  assert.deepEqual(m.hands.flat().sort((a,b)=>a-b),prior);
});

test('shield precedes trap and gambling, first trap use is consumed and scores stay nonnegative',()=>{
  const m=newMatch();
  use(m,0,'shield');
  use(m,1,'trap',{row:2});
  use(m,2,'gamble');
  assert.deepEqual(placementScore(m,0,2,4),{penalty:3,shield:3,trap:2,gamble:0});
  assert.deepEqual(placementScore(m,2,2,4),{penalty:6,shield:0,trap:0,gamble:2});
  m.scores[2]=1;
  assert.deepEqual(placementScore(m,2,2,0),{penalty:-1,shield:0,trap:0,gamble:-2});
});

test('blackout, seal and cumulative steals apply once to the next turn with a 3s floor',()=>{
  const m=newMatch();
  use(m,0,'blackout');
  use(m,1,'steal',{target:0});
  use(m,2,'steal',{target:0});
  use(m,3,'seal',{target:0});
  m.round=2;
  m.turnStartedAt=10000;
  m.opensAt=10000;
  m.deadline=18000;
  assert.equal(blackoutAt(m,1),13000);
  assert.equal(blackoutAt(m,0),null);
  assert.deepEqual(npcView(m,1,'lv5',13000).rows,[]);
  assert.equal(pickDeadline(m,0),13000);
  assert.equal(pickDeadline(m,1),18000);
  assert.throws(()=>use(m,0,'shield'),/현재 사용할/);
  m.round=3;
  assert.equal(blackoutAt(m,1),null);
});
