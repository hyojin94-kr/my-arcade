import test from 'node:test';
import assert from 'node:assert/strict';
import { layoutFor, preferences, setPreference } from '../shared/preferences.js';

test('automatic layout uses viewport, orientation and touch, while manual modes win',()=>{
  assert.equal(layoutFor('auto',{width:1366,height:768,touch:false}),'desktop');
  assert.equal(layoutFor('auto',{width:390,height:844,touch:true}),'portrait');
  assert.equal(layoutFor('auto',{width:800,height:360,touch:true}),'landscape');
  assert.equal(layoutFor('auto',{width:780,height:300,touch:false}),'landscape');
  assert.equal(layoutFor('desktop',{width:390,height:844,touch:true}),'desktop');
  assert.equal(layoutFor('portrait',{width:1920,height:1080,touch:false}),'portrait');
});

test('personal preferences persist and malformed values fall back independently',()=>{
  let serialized='{"layout":"invalid","speed":99,"sound":false}';
  Object.defineProperty(globalThis,'localStorage',{configurable:true,value:{
    getItem:()=>serialized,
    setItem:(_key,value)=>{serialized=value;},
  }});
  assert.deepEqual(preferences(),{layout:'auto',sound:false,speed:1500,prediction:true,reactions:true});
  setPreference('layout','landscape');
  setPreference('speed',650);
  setPreference('prediction',false);
  setPreference('reactions',false);
  assert.deepEqual(preferences(),{layout:'landscape',sound:false,speed:650,prediction:false,reactions:false});
});
