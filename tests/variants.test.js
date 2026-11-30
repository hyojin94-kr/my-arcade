import test from 'node:test';
import assert from 'node:assert/strict';
import { createMatch, matchView, markRoundReady, npcView, rowScore, submitCard, submitRow } from '../games/6nimmt/rules.js';
import { chooseNpcCardSeeded } from '../games/6nimmt/npc.js';

const randomSeed=seed=>()=> (seed=(Math.imul(1664525,seed)+1013904223)>>>0)/2**32;
const players=[{id:'a',level:'human'},{id:'b',level:'human'}];

test('varied tables keep all cards distinct, apply fixed round penalties and project only known values',()=>{
  for (let rows=3;rows<=6;rows++) for (let capacity=3;capacity<=7;capacity++) for (const penaltyMax of [2,7,10,20]) {
    const random=randomSeed(rows*100+capacity*10+penaltyMax);
    const rules={version:1,rows,capacity,penaltyMax};
    const match=createMatch('var',players,{random,rules,totalRounds:2});
    const actual=structuredClone(match.penalties);
    assert.equal(match.rows.length,rows);
    assert.equal(new Set([...match.rows.flat(),...match.hands.flat()]).size,20+rows);
    assert.equal(Object.keys(actual).length,104);
    assert.ok(Object.values(actual).every(points=>points>=1&&points<=penaltyMax));
    const visible=matchView(match,'a');
    assert.equal(Object.keys(visible.penalties).length,10+rows);
    assert.ok(!match.hands[1].some(card=>Object.hasOwn(visible.penalties,card)));
    const npc=npcView(match,0,'lv5');
    const swapped={...match,hands:[match.hands[0],match.hands[1].map(card=>105-card)],picks:[null,99],deck:[1,2]};
    assert.equal(chooseNpcCardSeeded(npc,988),chooseNpcCardSeeded(npcView(swapped,0,'lv5'),988));
    for (let turn=1;turn<=10;turn++){
      for (const [seat,player] of players.entries()) submitCard(match,player.id,turn,match.hands[seat][0],random);
      while(match.phase==='take'){
        const {seat}=match.queue[0];
        submitRow(match,players[seat].id,turn,match.events.length,rows-1,random);
      }
      assert.deepEqual(match.penalties,actual);
      assert.ok(match.rows.every(row=>row.length<=capacity));
    }
    for (const event of match.events) {
      if (event.taken) assert.equal(event.penalty,rowScore(event.taken,actual));
      assert.ok(event.reveal.every(entry=>entry.points===actual[entry.card]));
    }
    assert.equal(match.phase,'round-end');
    markRoundReady(match,'a',10,random);
    markRoundReady(match,'b',10,random);
    assert.notDeepEqual(match.penalties,actual);
    assert.equal(match.dealPenalties.length,2);
  }
});
