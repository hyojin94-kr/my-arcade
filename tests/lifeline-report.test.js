import test from 'node:test';
import assert from 'node:assert/strict';
import { CLASSIC_COOP_RULES,DEFAULT_RULES,readRules } from '../games/lifeline/settings.js';
import { applyAction,newMatch,projection } from '../games/lifeline/rules.js';
import { matchStats } from '../games/lifeline/match-report.js';

test('classic cooperative is valid for every supported seat count and keeps counting opt-in', () => {
  for (let seats=1; seats<=5; seats++) {
    assert.deepEqual(readRules(CLASSIC_COOP_RULES,seats),{
      ...DEFAULT_RULES,first:2,last:99,handSizes:[8,7,6,6,6],lines:4,rises:2,falls:2,relay:false,
      anchors:[1,1,100,100],reverseGap:10,reverseMode:'exact',min:2,unlimited:true,charging:false,
      reverseCost:false,signalLimit:20,
    });
  }
  assert.equal(readRules({cardCounting:true}).cardCounting,true);
  assert.equal(readRules({}).cardCounting,false);
  assert.throws(() => readRules({cardCounting:'true'}),/스위치/);
});

test('statistics use approved placement kinds, reset combos and award ties', () => {
  const play = (seat,turn,lane,previous,card,kind = 'forward') => ({seat,turn,lane,previous,card,kind});
  const view = {
    players:[{name:'Human'},{name:'NPC'}],settings:CLASSIC_COOP_RULES,
    signalStats:{counts:[4,1],complete:true},
    history:[play(0,1,0,1,2),play(0,1,2,100,72),play(0,1,0,2,3),
      play(0,1,2,72,82,'return'),play(0,1,2,82,92,'return'),play(0,1,0,3,20),
      play(1,2,1,1,18),play(1,2,2,92,91),play(1,2,2,91,90),
      play(0,3,0,20,21),play(0,3,0,21,11,'return')],
  };
  const report = matchStats(view);
  assert.deepEqual(report.players[0],{submitted:8,reverse:3,consecutive:3,sequence:2,reverseCombo:2,rise:17,fall:28,signals:4});
  assert.deepEqual(report.awards.find(({title}) => title==='최대 상승 점프').seats,[0,1]);
  assert.equal(report.awards.find(({title}) => title==='최대 하강 점프').value,'−28');
  assert.equal(matchStats({...view,signalStats:{counts:[4,1],complete:false}}).awards.some(({title}) => title==='최다 협력 신호'),false);
});

test('signals outlive the recent display, while only a finished projection reveals hands', () => {
  const state = newMatch('result',[{id:'player',name:'Player'}],{signaling:true},() => .999,1);
  const action = (type,payload={}) => applyAction(state,'player',{...payload,type,version:state.version},2);
  for (let turn=0;turn<3;turn++) {
    action('signal',{key:'help',lane:null});
    action('place',{lane:2,card:Math.max(...state.hands[0])});
    action('end');
  }
  assert.equal(state.signals.length,1);
  assert.deepEqual(state.signalStats,{counts:[3],complete:true});
  const active = projection(state,'player');
  assert.ok(!('finalHands' in active || 'signalStats' in active || 'deck' in active));
  state.result = 'blocked';
  const finished = projection(state,'player');
  assert.deepEqual(finished.signalStats,{counts:[3],complete:true});
  assert.deepEqual(finished.finalHands,[[...state.hands[0]].sort((a,b)=>a-b)]);
  delete state.signalStats;
  assert.deepEqual(projection(state,'player').signalStats,{counts:[1],complete:false});
});
