import test from 'node:test';
import assert from 'node:assert/strict';
import {
  advanceRound, bull, chooseNpcCard, createMatch, matchView, placeCard, rankings, resolve,
  rowScore, submitCard, submitRow, targetRow,
} from '../games/6nimmt/rules.js';

const roster = humans => Array.from({ length: 6 }, (_, i) => ({
  id: String(i), name: `P${i}`, level: i < humans ? 'human' : ['easy', 'normal', 'hard'][i % 3],
}));

function randomSeed(seed) {
  return () => {
    seed = (Math.imul(1664525, seed) + 1013904223) >>> 0;
    return seed / 2 ** 32;
  };
}

test('penalty rules and the sixth card replace only the matching row', () => {
  assert.deepEqual([55, 11, 100, 5, 1].map(bull), [7, 5, 3, 2, 1]);
  const rows = [[4, 5, 10, 11, 55], [24], [82], [90]];
  assert.equal(targetRow(rows, 65), 0);
  assert.equal(targetRow(rows, 2), -1);
  assert.equal(rowScore(rows[0]), 18);
  assert.equal(placeCard(rows, 65, 0), 18);
  assert.deepEqual(rows, [[65], [24], [82], [90]]);
  assert.equal(placeCard(rows, 2, 2), 1);
  assert.deepEqual(rows[2], [2]);
});

test('easy is random, normal avoids an immediate five-card penalty, hard samples unknowns', () => {
  const state = { hand: [2, 30, 70], rows: [[8], [13, 14, 15, 16, 20], [50], [80]], seen: [40], opponentCount: 5 };
  assert.equal(chooseNpcCard({ ...state, level: 'easy' }, () => .5), 30);
  assert.equal(chooseNpcCard({ ...state, level: 'normal' }, () => 0), 70);
  let calls = 0;
  const picked = chooseNpcCard({ ...state, level: 'hard' }, () => { calls++; return .3; });
  assert.ok(state.hand.includes(picked));
  assert.equal(calls, 503);
  assert.deepEqual(state.rows[1], [13, 14, 15, 16, 20]);
});

test('hidden hands, simultaneous reveal, forced human row choice and duplicate rejection', () => {
  const match = createMatch('m', roster(6).slice(0, 2), { manual: true, random: randomSeed(33) });
  match.rows = [[20], [30], [40], [50]];
  match.hands = [[2, 70], [60, 95]];
  assert.throws(() => submitCard(match, '0', 1, 60));
  submitCard(match, '0', 1, 2);
  assert.throws(() => submitCard(match, '0', 1, 70));
  const opponent = matchView(match, '1');
  assert.deepEqual(opponent.own, { seat: 1, hand: [60, 95], pick: null });
  assert.deepEqual(opponent.reveal, []);
  assert.deepEqual(opponent.picked, [true, false]);
  assert.ok(!('hands' in opponent || 'picks' in opponent));
  submitCard(match, '1', 1, 60);
  assert.deepEqual(match.reveal.map(entry => entry.card), [2, 60]);
  resolve(match);
  assert.equal(match.phase, 'take');
  assert.throws(() => submitRow(match, '1', 1, 0, 1));
  assert.throws(() => submitRow(match, '0', 1, 1, 1));
  submitRow(match, '0', 1, 0, 1);
  assert.throws(() => submitRow(match, '0', 1, 0, 1));
  assert.deepEqual(match.rows, [[20], [2], [40], [50, 60]]);
  assert.deepEqual(match.scores, [3, 0]);
});

for (const [label, humans, manual] of [
  ['single', 1, true], ['local', 2, true], ['online with NPCs', 2, false], ['six online players', 6, false],
]) {
  test(`${label} completes 10 rounds with ordered events and preserved penalties`, () => {
    const random = randomSeed(1234);
    const match = createMatch('match', roster(humans), { manual, random });
    assert.equal(new Set([...match.hands.flat(), ...match.rows.flat()]).size, 64);
    for (let round = 1; round <= 10; round++) {
      for (let seat = 0; seat < humans; seat++) submitCard(match, String(seat), round, match.hands[seat][0], random);
      if (match.phase === 'reveal') resolve(match, random);
      while (match.phase === 'take') submitRow(match, match.players[match.queue[0].seat].id, round, match.events.length, 0, random);
      if (match.phase === 'next') advanceRound(match, random);
      const entries = match.events.filter(event => event.round === round);
      assert.equal(entries.length, 6);
      assert.deepEqual(entries.map(entry => entry.card), entries.map(entry => entry.card).sort((a, b) => a - b));
    }
    assert.equal(match.phase, 'end');
    assert.deepEqual(match.scores, match.players.map((_, seat) => match.events.filter(event => event.seat === seat)
      .reduce((sum, event) => sum + event.penalty, 0)));
    assert.equal(match.hands.flat().length, 0);
  });
}

test('ranking ties skip the occupied places', () => {
  assert.deepEqual(rankings(roster(2).slice(0, 4), [7, 3, 12, 3]).map(entry => [entry.rank, entry.id]),
    [[1, '1'], [1, '3'], [3, '0'], [4, '2']]);
});
