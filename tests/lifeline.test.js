import test from 'node:test';
import assert from 'node:assert/strict';
import {applyAction,auditState,canEnd,expireTurn,newMatch,placement,projection} from '../games/lifeline/rules.js';
import {DEFAULT_RULES,readRules} from '../games/lifeline/settings.js';

const player = {id:'a',name:'A'};
const ordered = () => 0.999;
const send = (state,type,data = {}) => applyAction(state,'a',{type,version:state.version,...data});
const ascending = {first:1,last:6,lines:1,rises:1,falls:0,relay:false,anchors:[0],handSizes:[2,2,2,1,1]};

test('Lifeline default deal preserves original design and hides other hands and deck order',() => {
  const state = newMatch('match',[player,{id:'b',name:'B'}],{},ordered);
  assert.deepEqual(state.tops,[0,36,73]);
  assert.equal(state.charge,1);
  assert.equal(state.deck.length,62);
  const view = projection(state,'a');
  assert.equal(view.hand.length,5);
  assert.equal(view.players[1].count,5);
  assert.equal('deck' in view,false);
  assert.equal('hands' in view,false);
  view.settings.anchors[0] = 9;
  assert.equal(state.settings.anchors[0],0);
  assert.ok(auditState(JSON.parse(JSON.stringify(state))));
});

test('Lifeline validates inconsistent room rules and applies independent placement switches',() => {
  assert.throws(() => readRules({lines:4}),/합/);
  assert.throws(() => readRules({min:4}),/최대/);
  assert.throws(() => readRules({last:4},2),/부족/);
  assert.throws(() => readRules({...ascending,anchors:[20],reverse:false}),/시작 배치/);
  const tops = [20,36,60];
  assert.equal(placement(tops,0,16,0,DEFAULT_RULES),null);
  const custom = readRules({charging:false,reverseMode:'exact',reverseGap:4,rise:'inclusive',relayParity:'same'});
  assert.equal(placement(tops,0,16,0,custom),'return');
  assert.equal(placement(tops,0,17,0,custom),null);
  assert.equal(placement(tops,0,20,0,custom),'forward');
  assert.equal(placement(tops,0,40,1,custom),'relay');
  assert.equal(placement(tops,0,39,1,custom),null);
});

test('Lifeline automatic turns, immediate draw, deck-empty minimum and timeout conserve every card',() => {
  const state = newMatch('match',[player],{...ascending,anchors:[7],rises:0,falls:1,
    refill:'immediate',min:2,max:2,emptyMin:1,turnEnd:'automatic',timed:true,seconds:5,signaling:false},ordered,1000);
  assert.throws(() => send(state,'signal',{key:'help',lane:null}),/협력 신호/);
  assert.equal(expireTurn(state,5999),false);
  assert.equal(expireTurn(state,6000),true);
  assert.equal(state.history.length,2);
  assert.equal(state.turn,2);
  assert.ok(auditState(state));
  for (const card of [4,3,2,1]) {
    send(state,'place',{card,lane:0});
    if (!state.result && canEnd(projection(state,'a'))) send(state,'end');
    assert.ok(auditState(state));
  }
  assert.equal(state.result,'cleared');
  assert.equal(state.deadline,null);
  const bad = structuredClone(state);
  bad.deck.push(3);
  assert.equal(auditState(bad),false);
});
