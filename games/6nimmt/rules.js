export const LEVELS = { easy: '쉬움', normal: '보통', hard: '어려움' };
export const ROUND_COUNT = 10;
export const dealNumber = turn => Math.floor((turn-1)/ROUND_COUNT)+1;
export const turnNumber = turn => (turn-1)%ROUND_COUNT+1;
export const bull = n => n === 55 ? 7 : n % 11 === 0 ? 5 : n % 10 === 0 ? 3 : n % 5 === 0 ? 2 : 1;
export const rowScore = row => row.reduce((total, n) => total + bull(n), 0);
const deck = () => Array.from({ length: 104 }, (_, i) => i + 1);

export function targetRow(rows, card) {
  let best = -1;
  for (const [index, row] of rows.entries()) {
    if (row.at(-1) < card && (best < 0 || row.at(-1) > rows[best].at(-1))) best = index;
  }
  return best;
}

export function cheapestRow(rows) {
  return rows.reduce((best, row, index) => rowScore(row) < rowScore(rows[best]) ? index : best, 0);
}

export function placeCard(rows, card, index) {
  const target = targetRow(rows, card);
  const taking = target < 0 || rows[index].length === 5;
  const penalty = taking ? rowScore(rows[index]) : 0;
  if (taking) rows[index] = [card];
  else rows[index].push(card);
  return penalty;
}

function simulate(rows, card) {
  const target = targetRow(rows, card);
  const index = target < 0 ? cheapestRow(rows) : target;
  return { index, cost: placeCard(rows, card, index) };
}

export function chooseNpcCard({ hand, level, rows, seen, opponentCount }, random = Math.random) {
  if (level === 'easy') return hand[Math.floor(random() * hand.length)];

  const excluded = new Set([...seen, ...hand, ...rows.flat()]);
  const pool = deck().filter(n => !excluded.has(n));
  const trials = level === 'hard' ? 100 : 0;
  const samples = Array.from({ length: trials }, () => {
    const available = pool.slice();
    return Array.from({ length: Math.min(opponentCount, pool.length) }, () =>
      available.splice(Math.floor(random() * available.length), 1)[0]);
  });

  let bestCard = hand[0];
  let bestScore = Infinity;
  for (const card of hand) {
    const current = rows.map(row => row.slice());
    const { index, cost } = simulate(current, card);
    let score = cost + (current[index].length === 5 ? .9 : 0);
    if (trials) {
      let total = 0;
      for (const sample of samples) {
        const trial = rows.map(row => row.slice());
        for (const other of [...sample, card].sort((a, b) => a - b)) {
          const result = simulate(trial, other);
          if (other === card) {
            total += result.cost;
            break;
          }
        }
      }
      score = total / trials + .12 * score;
    }
    score += random() * .12;
    if (score < bestScore) {
      bestScore = score;
      bestCard = card;
    }
  }
  return bestCard;
}

export function createMatch(id, players, { manual = false, random = Math.random, totalRounds = 1 } = {}) {
  if (players.length < 2 || players.length > 6) throw new Error('2~6명이 필요합니다.');
  const match = {
    id, players, manual, totalRounds, round:1, scores:players.map(() => 0), events:[], deals:[],
  };
  deal(match,random);
  match.initialRows = match.deals[0];
  return match;
}

function deal(match, random) {
  const cards = deck();
  for (let i=cards.length-1; i>0; i--) {
    const j = Math.floor(random()*(i+1));
    [cards[i],cards[j]] = [cards[j],cards[i]];
  }
  match.hands = match.players.map(() => cards.splice(0,ROUND_COUNT).sort((a,b)=>a-b));
  match.rows = cards.splice(0,4).map(card=>[card]);
  match.deals.push(match.rows.map(row=>row.slice()));
  match.seen = [];
  match.queue = [];
  match.roundReady = [];
  startRound(match,random);
}

export function startNextDeal(match, random = Math.random) {
  if (match.phase !== 'round-end' || dealNumber(match.round) >= match.totalRounds) throw new Error('다음 라운드를 시작할 수 없습니다.');
  match.round++;
  deal(match,random);
}

export function roundReady(match) {
  return match.players.every((player,seat) => player.level !== 'human' || match.substitutes?.[seat] || match.roundReady[seat]);
}

export function markRoundReady(match, id, turn, random = Math.random) {
  const seat = match.players.findIndex(player => player.id === id && player.level === 'human');
  if (match.phase !== 'round-end' || match.round !== turn || seat < 0 || match.substitutes?.[seat]) throw new Error('현재 라운드 결과에서 준비할 수 없습니다.');
  match.roundReady[seat] = true;
  if (roundReady(match)) startNextDeal(match,random);
}

function startRound(match, random) {
  match.phase = 'pick';
  match.reveal = [];
  match.picks = match.players.map((player, seat) => player.level === 'human' ? null :
    chooseNpcCard({
      hand: match.hands[seat], level: player.level, rows: match.rows, seen: match.seen,
      opponentCount: match.players.length - 1,
    }, random));
}

export function submitCard(match, id, round, card, random = Math.random) {
  const seat = match.players.findIndex(player => player.id === id && player.level === 'human');
  if (match.phase !== 'pick' || match.round !== round || seat < 0 || match.picks[seat] !== null ||
      !match.hands[seat].includes(card)) throw new Error('선택할 수 없는 카드이거나 이미 확정한 턴입니다.');
  match.picks[seat] = card;
  if (match.picks.some(n => n === null)) return;

  match.hands = match.hands.map((hand, i) => hand.filter(n => n !== match.picks[i]));
  match.reveal = match.picks.map((card, seat) => ({ card, seat })).sort((a, b) => a.card - b.card);
  match.queue = match.reveal.slice();
  match.seen.push(...match.picks);
  match.phase = 'reveal';
  if (!match.manual) resolve(match, random);
}

function recordPlacement(match, index) {
  const { card, seat } = match.queue.shift();
  const prior = match.rows[index].slice();
  const forced = targetRow(match.rows, card) < 0;
  const penalty = placeCard(match.rows, card, index);
  match.scores[seat] += penalty;
  match.events.push({
    seq: match.events.length + 1, round: match.round, card, seat, row: index, penalty,
    taken: penalty ? prior : null, cause: forced ? 'forced' : penalty ? 'sixth' : null,
    rows: match.rows.map(row => row.slice()), scores: match.scores.slice(), reveal: match.reveal,
  });
}

export function resolve(match, random = Math.random) {
  if (match.phase !== 'reveal') throw new Error('공개된 카드가 없습니다.');
  while (match.queue.length) {
    const { card, seat } = match.queue[0];
    const target = targetRow(match.rows, card);
    if (target < 0 && match.players[seat].level === 'human') {
      match.phase = 'take';
      return;
    }
    recordPlacement(match, target < 0 ? cheapestRow(match.rows) : target);
  }
  if (turnNumber(match.round) === ROUND_COUNT) {
    match.phase = dealNumber(match.round) === (match.totalRounds ?? 1) ? 'end' : 'round-end';
    match.roundReady = match.players.map(() => false);
  }
  else if (match.manual) match.phase = 'next';
  else advanceRound(match, random);
}

export function submitRow(match, id, round, seq, index, random = Math.random) {
  if (match.phase !== 'take' || match.round !== round || match.events.length !== seq ||
      match.players[match.queue[0].seat].id !== id ||
      !Number.isInteger(index) || index < 0 || index >= match.rows.length) {
    throw new Error('현재 가져갈 수 없는 줄입니다.');
  }
  recordPlacement(match, index);
  match.phase = 'reveal';
  resolve(match, random);
}

export function advanceRound(match, random = Math.random) {
  if (turnNumber(match.round) === ROUND_COUNT ||
      (match.manual ? match.phase !== 'next' : match.phase !== 'reveal' || match.queue.length)) {
    throw new Error('아직 다음 라운드를 시작할 수 없습니다.');
  }
  match.round++;
  startRound(match, random);
}

export function matchView(match, viewer) {
  const seat = match.players.findIndex(player => player.id === viewer && player.level === 'human');
  const { id, players, round, phase, rows, scores, reveal, events, picks, hands, queue } = match;
  return {
    id, players, round, phase, rows, scores, reveal, events, initialRows: match.initialRows,
    totalRounds:match.totalRounds ?? 1, deals:match.deals, roundReady:match.roundReady,
    picked: picks.map(value => value !== null),
    pending: phase === 'take' ? queue[0] : null,
    own: seat < 0 ? null : { seat, hand: hands[seat], pick: picks[seat] },
  };
}

export function rankings(players, scores) {
  return players.map((player, seat) => ({
    ...player, score: scores[seat], rank: 1 + scores.filter(score => score < scores[seat]).length,
  })).sort((a, b) => a.rank - b.rank);
}
