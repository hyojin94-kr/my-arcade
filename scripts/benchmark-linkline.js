import { parseArgs } from 'node:util';
import { writeFile } from 'node:fs/promises';
import { TOTAL, newMatch, applyAction, projection, seeded, auditState } from '../games/the-game/rules.js';
import { automatedAction } from '../games/the-game/npc.js';

const { values } = parseArgs({options:{
  rounds:{type:'string',default:'667'},seed:{type:'string',default:'73251'},out:{type:'string'},
}});
const rounds = Number(values.rounds);
const seed = Number(values.seed);
if (!Number.isInteger(rounds) || rounds<1 || !Number.isInteger(seed)) throw new Error('A positive round count and integer seed are required');
const stats = [];
for (const difficulty of ['easy','normal','hard']) {
  for (let count=1; count<=5; count++) {
    const distribution = {};
    let wins=0,remaining=0,turns=0,returns=0,errors=0,time=0,maxMs=0,decisions=0;
    for (let i=0; i<rounds; i++) {
      // The same seeds and seating are reused for every strategy.
      const players = Array.from({length:count},(_,seat) => ({id:String(seat),name:'NPC '+seat,level:difficulty}));
      const state = newMatch('benchmark',players,{},seeded(seed+i*7919));
      try {
        for (let step=0; !state.result && step<600; step++) {
          const player = state.players[state.seat];
          const view = projection(state,player.id);
          const start = performance.now();
          const action = automatedAction(view,difficulty);
          const elapsed = performance.now()-start;
          time += elapsed;
          maxMs = Math.max(maxMs,elapsed);
          decisions++;
          applyAction(state,player.id,action);
        }
        if (!state.result || !auditState(state)) throw new Error('Game did not finish validly');
      } catch { errors++; }
      const rest = TOTAL-state.history.length;
      distribution[rest] = (distribution[rest] ?? 0)+1;
      wins += Number(state.result==='cleared');
      remaining += rest;
      turns += state.turn;
      returns += state.history.filter(event => event.kind==='return').length;
    }
    stats.push({ difficulty,count,rounds,wins,remaining,turns,returns,errors,
      meanMs:time/decisions,maxMs,distribution });
  }
}
const data = {seed,rounds,stats};
if (values.out) await writeFile(values.out,JSON.stringify(data,null,2)+'\n');
for (const row of stats) console.log(
  row.difficulty,row.count,'seats',row.wins+' wins',(row.remaining/rounds).toFixed(2)+' remaining',
  (row.turns/rounds).toFixed(2)+' turns',(row.returns/rounds).toFixed(2)+' reversals',
  row.meanMs.toFixed(3)+' ms/action',row.errors+' errors',
);
if (stats.some(row => row.errors)) process.exitCode = 1;
