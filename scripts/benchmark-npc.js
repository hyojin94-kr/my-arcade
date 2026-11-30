import { writeFile } from 'node:fs/promises';
import { join, resolve } from 'node:path';
import { pathToFileURL } from 'node:url';
import { parseArgs } from 'node:util';
import * as rules from '../games/6nimmt/rules.js';
import { normalizeRules } from '../games/6nimmt/variants.js';

const { values:opts }=parseArgs({options:{
  games:{type:'string',default:'250'},seed:{type:'string',default:'20261201'},
  levels:{type:'string',default:'lv1,lv2,lv3,lv4,lv5'},rounds:{type:'string',default:'1'},
  'baseline-dir':{type:'string'},output:{type:'string'},seats:{type:'string'},
  rows:{type:'string'},capacity:{type:'string'},'penalty-max':{type:'string'},items:{type:'string'},timed:{type:'boolean'},
}});
const games=Number(opts.games),seed=Number(opts.seed),rounds=Number(opts.rounds);
const levels=opts.levels.split(',');
const order=opts.seats?.split(',').map(Number) ?? levels.map((_,i)=>i);
if (!Number.isInteger(games)||games<1||games>20000||!Number.isInteger(seed)||![1,2,3,5].includes(rounds)
  || levels.length<2||levels.length>6||levels.some(level=>!Object.hasOwn(rules.LEVELS,level))
  || order.length!==levels.length||new Set(order).size!==order.length||order.some(i=>!Number.isInteger(i)||i<0||i>=levels.length)) {
  throw new Error('Use 1–20000 games, an integer seed, 2–6 levels, and a zero-based seat permutation.');
}
const variant=opts.rows || opts.capacity || opts['penalty-max'] || opts.items ? normalizeRules({
  version:1,rows:Number(opts.rows??4),capacity:Number(opts.capacity??5),penaltyMax:opts['penalty-max']?Number(opts['penalty-max']):null,
  ...(opts.items?{items:opts.items.split(',')}:{}),
},Boolean(opts.timed)) : null;
const baseline=opts['baseline-dir'] ? await import(pathToFileURL(join(resolve(opts['baseline-dir']),'games/6nimmt/rules.js'))) : null;
const randomSeed=seed=>()=> (seed=(Math.imul(1664525,seed)+1013904223)>>>0)/2**32;
const oldLevel={lv1:'easy',lv2:'easy',lv3:'normal',lv4:'hard',lv5:'hard'};
const mean=values=>values.reduce((sum,value)=>sum+value,0)/values.length;

function benchmark(engine,legacy=false) {
  const ruleSet=legacy?null:variant;
  const measurements=Object.fromEntries([...new Set(levels)].map(level=>[level,{
    items:{},scores:[],wins:0,ties:0,ranks:0,last:0,forced:0,costly:0,sacrifices:0,examples:[],decisions:0,totalMs:0,maxMs:0,
  }]));
  for(let game=0;game<games;game++){
    const rotated=order.map((_,i)=>levels[order[(i+game)%levels.length]]);
    const players=rotated.map((_,seat)=>({id:String(seat),name:'P'+seat,level:'human'}));
    const draw=randomSeed(seed+game);
    const match=engine.createMatch('benchmark',players,{random:draw,manual:true,totalRounds:rounds,rules:ruleSet,timed:Boolean(opts.timed)});
    while(match.phase!=='end'){
      const turn=match.round, capacity=match.rules?.capacity ?? 5;
      rotated.forEach((level,seat)=>{
        const itemRandom=randomSeed(seed+Math.imul(game+1,2539)+Math.imul(turn,593)+seat*41);
        if(match.itemState) engine.useNpcItem(match,seat,level,itemRandom);
        const bin=measurements[level];
        const hand=match.hands[seat];
        const random=randomSeed(seed+Math.imul(game+1,16219)+Math.imul(turn,193)+seat*37);
        const start=performance.now();
        const card=engine.chooseNpcCard(engine.npcView ? engine.npcView(match,seat,level) : {
          hand,level:legacy?oldLevel[level]:level,rows:match.rows,seen:match.seen,
          opponentCount:players.length-1,scores:match.scores,seat,turn:engine.turnNumber(turn),capacity,
        },random);
        const elapsed=performance.now()-start;
        bin.decisions++;
        bin.totalMs+=elapsed;
        bin.maxMs=Math.max(bin.maxMs,elapsed);
        const direct=number=>{
          const target=engine.targetRow(match.rows,number);
          return target<0 ? Math.min(...match.rows.map(row=>engine.rowScore(row,match.penalties)))
            : match.rows[target].length>=capacity ? engine.rowScore(match.rows[target],match.penalties) : 0;
        };
        const cost=direct(card);
        if (cost && hand.some(number=>direct(number)===0)) {
          if (cost>=3) bin.costly++;
          else {
            bin.sacrifices++;
            if(bin.examples.length<4) bin.examples.push({game:game+1,turn,card,cost});
          }
        }
        engine.submitCard(match,String(seat),turn,card,draw);
        if (match.itemState && match.phase==='pick') for (let prior=0;prior<=seat;prior++) {
          engine.useNpcChange(match,prior,rotated[prior],itemRandom);
        }
      });
      if (match.phase==='reveal') engine.resolve(match,draw);
      while(match.phase==='take'){
        const {seat}=match.queue[0];
        measurements[rotated[seat]].forced++;
        engine.submitRow(match,String(seat),turn,match.events.length,engine.cheapestRow(match.rows,match.penalties),draw);
      }
      if (match.phase==='next') engine.advanceRound(match,draw);
      if (match.phase==='round-end') engine.startNextDeal(match,draw);
    }
    for(const event of match.itemEvents ?? []) {
      const items=measurements[rotated[event.seat]].items;
      const entry=items[event.key] ??= {uses:0,scoreEffect:0};
      entry.uses++;
      const placement=match.events.find(row=>row.round===event.turn && (event.key==='trap' ? row.row===event.row && row.modifiers?.trap : row.seat===event.seat));
      if(placement?.modifiers) {
        if(event.key==='shield') entry.scoreEffect-=placement.modifiers.shield;
        if(event.key==='gamble') entry.scoreEffect+=placement.modifiers.gamble;
        if(event.key==='trap') entry.scoreEffect+=Math.min(2,placement.modifiers.trap);
      }
    }
    const best=Math.min(...match.scores),worst=Math.max(...match.scores);
    match.scores.forEach((score,seat)=>{
      const bin=measurements[rotated[seat]];
      bin.scores.push(score);
      bin.ranks+=1+match.scores.filter(other=>other<score).length;
      if(score===best){
        if(match.scores.filter(other=>other===best).length>1) bin.ties++;
        else bin.wins++;
      }
      if(score===worst) bin.last++;
    });
  }
  return Object.entries(measurements).map(([level,bin])=>{
    const vals=bin.scores.sort((a,b)=>a-b),count=vals.length;
    const avg=mean(vals);
    return {level,observations:count,mean:avg,median:(vals[Math.floor((count-1)/2)]+vals[Math.floor(count/2)])/2,
      variance:mean(vals.map(score=>(score-avg)**2)),winRate:bin.wins/count,tieWinRate:bin.ties/count,
      meanRank:bin.ranks/count,lastRate:bin.last/count,forcedRate:bin.forced/bin.decisions,
      costlyChoiceRate:bin.costly/bin.decisions,smallSacrifices:bin.sacrifices,examples:bin.examples,
      meanDecisionMs:bin.totalMs/bin.decisions,maxDecisionMs:bin.maxMs,items:bin.items};
  });
}
const result={ algorithm:'v2-public-seeded-1',seed,games,levels,startingSeatOrder:order,rounds,
  rules:variant,timed:Boolean(opts.timed),executedAt:new Date().toISOString(),variants:{[variant?'house':'classic']:benchmark(rules)} };
if(baseline) result.variants.baseline=benchmark(baseline,true);
const json=JSON.stringify(result,null,2)+'\n';
if (opts.output) {
  await writeFile(opts.output+'.json',json);
  const metrics=Object.keys(Object.values(result.variants)[0][0]).filter(key=>!['examples','items'].includes(key));
  const headers=['algorithm','variant','seed','games','rounds','startingSeatOrder','executedAt',...metrics];
  const rows=Object.entries(result.variants).flatMap(([variant,entries])=>entries.map(entry=>[
    result.algorithm,variant,seed,games,rounds,order.join('/'),result.executedAt,...metrics.map(key=>entry[key]),
  ]));
  await writeFile(opts.output+'.csv',[headers,...rows].map(row=>row.join(',')).join('\n')+'\n');
  if (variant?.items) {
    const counts=Object.entries(result.variants).flatMap(([name,entries])=>entries.flatMap(row=>
      variant.items.map(key=>[name,row.level,key,row.items[key]?.uses ?? 0,row.items[key]?.scoreEffect ?? 0])));
    await writeFile(opts.output+'.items.csv',[['variant','level','item','uses','scoreEffect'],...counts].map(row=>row.join(',')).join('\n')+'\n');
  }
} else process.stdout.write(json);
