import test from 'node:test';
import assert from 'node:assert/strict';
import { gamePreferenceKey, layoutFor, preferences, readStorage, setPreference, writeStorage } from '../shared/player-preferences.js';
import { gamePreferences, setGamePreference } from '../games/6nimmt/preferences.js';

test('automatic layout uses viewport, orientation and touch, while manual modes win',()=>{
  assert.equal(layoutFor('auto',{width:1366,height:768,touch:false}),'desktop');
  assert.equal(layoutFor('auto',{width:390,height:844,touch:true}),'portrait');
  assert.equal(layoutFor('auto',{width:800,height:360,touch:true}),'landscape');
  assert.equal(layoutFor('auto',{width:780,height:300,touch:false}),'landscape');
  assert.equal(layoutFor('desktop',{width:390,height:844,touch:false}),'desktop');
  assert.equal(layoutFor('portrait',{width:1920,height:1080,touch:false}),'portrait');
});

test('shared preferences preserve legacy game values and each game writes to its own versioned key',()=>{
  const legacy = 'my-arcade-player-preferences';
  const values = new Map([[legacy,'{"layout":"invalid","speed":99,"sound":false,"prediction":false}']]);
  Object.defineProperty(globalThis,'localStorage',{configurable:true,value:{
    getItem:key=>values.get(key) ?? null,
    setItem:(key,value)=>values.set(key,value),
  }});
  assert.deepEqual(preferences(),{layout:'auto',sound:false,reactions:true});
  assert.deepEqual(gamePreferences(),{speed:1500,prediction:false});
  setPreference('layout','landscape');
  setPreference('reactions',false);
  assert.equal(readStorage(legacy).prediction,false);
  writeStorage(gamePreferenceKey('test-game'),{speed:2400,prediction:false});
  setGamePreference('speed',650);
  setGamePreference('prediction',true);
  assert.deepEqual(gamePreferences(),{speed:650,prediction:true});
  assert.deepEqual(preferences(),{layout:'landscape',sound:false,reactions:false});
  assert.deepEqual(readStorage(gamePreferenceKey('test-game')),{speed:2400,prediction:false});
  assert.equal(readStorage(legacy).speed,650);
  values.set(gamePreferenceKey('6nimmt'),'[1]');
  assert.deepEqual(gamePreferences(),{speed:650,prediction:true});
});
