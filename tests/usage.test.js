import assert from 'node:assert/strict';
import test from 'node:test';
import { createUsageMeter, jsonBytes, usageError } from '../shared/usage.js';
import { dateRange, exportReport } from '../admin/report.js';

test('usage batches bound counters, keep the same id across retries and never mix scopes',()=>{
  let time=1796000000000;
  let id=0;
  const usage=createUsageMeter(()=>time,()=>String(++id));
  const payload={ text:'한글' };
  usage.record('ROOM-A','receive',payload,{realtime:true,emoji:true});
  usage.error('ROOM-A',{code:'42501'});
  usage.record('ROOM-B','send',payload);
  assert.equal(usage.batch('ROOM-A'),null);
  time+=26000;
  const first=usage.batch('ROOM-A');
  assert.deepEqual(first.counts,{bytesReceived:jsonBytes(payload),realtimeReceived:1,emojiReceived:1,errorDenied:1});
  usage.record('ROOM-A','send',payload);
  assert.strictEqual(usage.batch('ROOM-A'),first);
  assert.deepEqual(usage.batch('ROOM-B').counts,{bytesSent:jsonBytes(payload)});
  usage.ack('ROOM-A',first);
  assert.deepEqual(usage.batch('ROOM-A',true).counts,{bytesSent:jsonBytes(payload)});
  assert.equal(usageError({code:'P0001'}),'errorValidation');
  assert.equal(usageError({code:'FETCH_ERROR'}),'errorNetwork');
});

test('report uses KST day boundaries and separates CSV measurements from estimates',()=>{
  assert.deepEqual(dateRange(7,new Date('2026-11-29T15:10:00Z')),{from:'2026-11-24',to:'2026-11-30'});
  const csv=exportReport({
    from:'2026-11-24',to:'2026-11-30',
    usage:[{game:'6nimmt',totals:{started:2},rpc:12,snapshots:4,matchRpc:10,measuredMatches:2,errors:{},unfinished:1}],
  },()=>'+카드 "게임"');
  assert.match(csv,/서버 게임 RPC/);
  assert.match(csv,/표본 Realtime 송신/);
  assert.match(csv,/"'\+카드 ""게임"""/);
});
