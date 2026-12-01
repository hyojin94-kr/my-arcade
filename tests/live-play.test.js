import assert from 'node:assert/strict';
import test from 'node:test';
import { createMatch, matchView, submitCard } from '../games/6nimmt/rules.js';
import { autoInput, driveMatch, latestReplay, penaltyHistory } from '../games/6nimmt/match-events.js';
import { setClock } from '../games/6nimmt/play-settings.js';

const players = [
  { id:'a', name:'A', level:'human' },
  { id:'b', name:'B', level:'human' },
];
function fixture() {
  const match = createMatch('live-fixture',players);
  match.rows = [[20],[30],[40],[51]];
  match.initialRows = structuredClone(match.rows);
  match.deals[0] = match.initialRows;
  match.hands = [[1,2,3],[60,61,62]];
  return match;
}

test('an expired input completes pending selections once and never consumes the presentation window', () => {
  const match = fixture();
  setClock(match,null,10,100);
  submitCard(match,'a',1,1);
  assert.deepEqual(matchView(match,'b').reveal,[]);
  driveMatch(match,10099);
  assert.deepEqual(match.picks,[1,null]);
  const before = structuredClone(match);
  driveMatch(match,10100);
  assert.equal(match.phase,'take');
  assert.equal(match.queue[0].seat,0);
  setClock(match,before,10,10100);
  assert.ok(match.opensAt > 10100);
  assert.equal(match.deadline - match.opensAt,10000);
  driveMatch(match,match.opensAt-1);
  assert.equal(match.events.length,0);
  driveMatch(match,match.deadline);
  assert.deepEqual(match.events[0].taken,[51]);
  assert.equal(match.events[0].cause,'forced');
  assert.equal(match.scores[0],1);
});

test('a substituted seat preserves its existing pick and uses the same rules on its later turns', () => {
  const match = fixture();
  submitCard(match,'a',1,1);
  match.substitutes = [true,false];
  driveMatch(match,0);
  assert.deepEqual(match.picks,[1,null]);
  submitCard(match,'b',1,60);
  driveMatch(match,0);
  assert.equal(match.events[0].card,1);
  assert.deepEqual(match.hands[0],[2,3]);
  driveMatch(match,0);
  assert.ok(match.hands[0].includes(match.picks[0]));
  assert.equal(match.picks[1],null);
});

test('replay selects only completed round events and penalty history uses original rows', () => {
  const match = fixture();
  submitCard(match,'a',1,1);
  submitCard(match,'b',1,60);
  autoInput(match,0);
  const view = matchView(match,'a');
  const before = structuredClone(view);
  const replay = latestReplay(view);
  assert.equal(replay.round,1);
  assert.ok(!Object.hasOwn(replay,'own'));
  assert.deepEqual(replay.rows,[[20],[30],[40],[51]]);
  assert.deepEqual(replay.scores,[0,0]);
  assert.equal(latestReplay(view,1),null);
  assert.deepEqual(penaltyHistory(view).map(({ round,seat,card,row,taken,penalty,total,cause }) =>
    ({ round,seat,card,row,taken,penalty,total,cause })),
  [{round:1,seat:0,card:1,row:3,taken:[51],penalty:1,total:1,cause:'forced'}]);
  assert.deepEqual(view,before);
});

test('a full row records its five existing cards and the sixth card reason', () => {
  const match = fixture();
  match.rows = [[1,2,3,4,5],[41],[61],[71]];
  match.hands = [[7,13,16],[62,63,64]];
  submitCard(match,'a',1,7);
  submitCard(match,'b',1,62);
  const view = matchView(match,'a');
  assert.deepEqual(penaltyHistory(view)[0].taken,[1,2,3,4,5]);
  assert.equal(penaltyHistory(view)[0].cause,'sixth');
  assert.equal(penaltyHistory(view)[0].total,6);
  assert.deepEqual(view.rows[0],[7]);
});

test('two and three round matches redeal and carry totals, readiness and shared ranks', async () => {
  const { startNextDeal, markRoundReady, rankings } = await import('../games/6nimmt/rules.js');
  const { roundSummary, awards } = await import('../games/6nimmt/standings.js');
  for (const totalRounds of [2,3,5]) {
    const match = createMatch('tournament',players,{totalRounds});
    for (let turn=1; turn <= totalRounds*10; turn++) {
      assert.equal(match.round,turn);
      for (const id of ['a','b']) {
        const seat = id === 'a' ? 0 : 1;
        submitCard(match,id,turn,match.hands[seat][0]);
      }
      while (match.phase==='take') autoInput(match,match.queue[0].seat);
      if (match.phase==='round-end') {
        const scores = match.scores.slice();
        const oldRows = match.deals.at(-1);
        markRoundReady(match,'a',turn);
        assert.equal(match.phase,'round-end');
        assert.equal(match.roundReady[0],true);
        if (turn===10) markRoundReady(match,'b',turn);
        else startNextDeal(match);
        assert.equal(match.deals.length,turn/10+1);
        assert.notEqual(match.deals.at(-1),oldRows);
        assert.deepEqual(match.scores,scores);
        assert.deepEqual(match.hands.map(hand=>hand.length),[10,10]);
        assert.equal(new Set([...match.hands.flat(),...match.rows.flat()]).size,24);
      }
    }
    const view=matchView(match,'a');
    assert.equal(view.phase,'end');
    const summary=roundSummary(view,totalRounds);
    for (const player of summary) {
      const seat=player.id==='a'?0:1;
      assert.equal(player.score,view.events.filter(event=>event.seat===seat).reduce((total,event)=>total+event.penalty,0));
    }
    assert.match(awards(view),/황소남작 시상식/);
    assert.deepEqual(rankings(players,[7,7]).map(player=>player.rank),[1,1]);
  }
});
