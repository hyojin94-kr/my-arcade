import test from 'node:test';
import assert from 'node:assert/strict';
import { readdir, readFile } from 'node:fs/promises';
import { chooseNpcCardSeeded } from '../games/6nimmt/npc.js';
import { applyAction,expireTurn,newMatch,projection } from '../games/lifeline/rules.js';
import { chooseMove } from '../games/lifeline/npc.js';
import { readRules } from '../games/lifeline/settings.js';
import { PGlite } from '@electric-sql/pglite';

const users = Array.from({ length: 7 }, (_, n) => `00000000-0000-4000-8000-00000000000${n + 1}`);
const [host, guest, outsider] = users;
const withCoreDraft = process.argv.includes('--core-draft');
const withLifelineDraft = process.argv.includes('--lifeline-draft');

test('PostgreSQL migrations enforce membership, card privacy and authoritative rounds', async t => {
  const db = new PGlite();
  try {
    await db.exec(`
      create role anon;
      create role authenticated;
      create schema auth;
      create table auth.users(id uuid primary key, email text, is_anonymous boolean not null default true);
      create function auth.uid() returns uuid language sql stable
      as $$ select nullif(current_setting('request.jwt.claim.sub', true), '')::uuid $$;
      grant usage on schema auth to anon, authenticated;
      create schema realtime;
      create table realtime.messages(extension text);
      alter table realtime.messages enable row level security;
      grant usage on schema realtime to authenticated;
      grant select, insert on realtime.messages to authenticated;
      create function realtime.topic() returns text language sql stable
      as $$ select current_setting('realtime.topic', true) $$;
      create publication supabase_realtime;
    `);
    const migrations = new URL('../supabase/migrations/', import.meta.url);
    for (const file of (await readdir(migrations)).sort()) {
      await db.exec(await readFile(new URL(file, migrations), 'utf8'));
    }
    if (withCoreDraft) {
      await db.exec(await readFile(new URL('../docs/sql/arcade-core-multi-game.draft.sql',import.meta.url),'utf8'));
    }
    if (withLifelineDraft) {
      await db.exec(await readFile(new URL('../docs/sql/lifeline.draft.sql',import.meta.url),'utf8'));
      await db.exec(await readFile(new URL('../docs/sql/lifeline-release/20261201001000_lifeline_intent.sql',import.meta.url),'utf8'));
    }
    for (const id of users) await db.query('insert into auth.users values ($1)', [id]);

    const login = async id => {
      await db.exec(id ? 'set role authenticated' : 'set role anon');
      await db.query("select set_config('request.jwt.claim.sub', $1, false)", [id ?? '']);
    };
    const json = async (sql, args) => (await db.query(sql, args)).rows[0].result;
    await login(null);
    await assert.rejects(json('select public.arcade_profile(null) as result', []), /permission denied/);
    for (const [index, id] of users.entries()) {
      await login(id);
      const profile = await json('select public.arcade_profile($1) as result', [`플레이어 ${index + 1}`]);
      assert.equal(profile.id, id);
    }
    await login(host);
    const command = (action, code, payload = {}) => json(
      'select public.arcade_command($1,$2,$3) as result', [action, code, JSON.stringify(payload)],
    );
    const snapshot = code => json('select public.arcade_snapshot($1,true) as result', [code]);
    const { id: roomId, code } = await command('create', null, { game: '6nimmt' });
    assert.match(code, /^[A-Z0-9]{6}$/);

    await login(guest);
    await assert.rejects(snapshot(code), /방을 찾을 수 없거나 참가하지 않았습니다/);
    await command('join', code);
    await assert.rejects(command('settings', code, { humans: 2, npcs: [] }), /방장만/);
    await assert.rejects(command('start', code), /방장만/);
    await login(host);
    await assert.rejects(command('start', code), /좌석이 모두 채워지고 준비/);
    await assert.rejects(command('settings', code, { humans: 6, npcs: [{ name: 'NPC', level: 'hard' }] }));
    await command('settings', code, { humans: 2, npcs: [
      { name: '쉬운 NPC', level: 'easy' }, { name: '보통 NPC', level: 'normal' },
      { name: '어려운 NPC', level: 'hard' }, { name: '네 번째 NPC', level: 'normal' },
    ] });

    await login(outsider);
    assert.equal((await db.query('select code from public.arcade_rooms')).rows.length, 0);
    await assert.rejects(command('join', code), /빈 좌석/);
    await db.query("select set_config('realtime.topic',$1,false)", [`arcade:${roomId}`]);
    await assert.rejects(db.exec("insert into realtime.messages values ('presence')"), /row-level security/);

    await login(guest);
    await db.query("select set_config('realtime.topic',$1,false)", [`arcade:${roomId}`]);
    await db.exec("insert into realtime.messages values ('presence')");
    await command('ready', code, { ready: true });
    await login(host);
    await command('ready', code, { ready: true });
    await command('start', code);
    await assert.rejects(db.exec('update public.arcade_rooms set revision = 100'), /permission denied/);
    await assert.rejects(db.exec('select state from public.arcade_matches'), /permission denied/);
    await assert.rejects(db.exec('select payload from public.arcade_turn_actions'), /permission denied/);

    const reactionMatch = (await snapshot(code)).matchId;
    const hostTopic = `arcade-reaction:${roomId}:${reactionMatch}:${host}`;
    const guestTopic = `arcade-reaction:${roomId}:${reactionMatch}:${guest}`;
    const topic = address=>db.query("select set_config('realtime.topic',$1,false)",[address]);
    await topic(hostTopic);
    await db.exec("insert into realtime.messages values ('broadcast')");
    await topic(guestTopic);
    await assert.rejects(db.exec("insert into realtime.messages values ('broadcast')"),/row-level security/);
    await login(guest);
    await topic(hostTopic);
    assert.equal((await db.query("select extension from realtime.messages where extension='broadcast'")).rows.length,1);
    await login(outsider);
    await topic(hostTopic);
    assert.equal((await db.query("select extension from realtime.messages where extension='broadcast'")).rows.length,0);
    await assert.rejects(db.exec("insert into realtime.messages values ('broadcast')"),/row-level security/);
    await login(host);

    let state = (await snapshot(code)).match;
    const matchId = state.id;
    assert.equal(state.players.length, 6);
    const hand = state.own.hand;
    await login(guest);
    const initial = (await snapshot(code)).match;
    assert.equal((await db.query('select state from public.arcade_player_states')).rows.length, 1);
    assert.equal(initial.own.hand.length, 10);
    assert.ok(initial.own.hand.every(card => !hand.includes(card)));
    await assert.rejects(command('pick', code, { matchId, round: 1, card: hand[0] }), /선택할 수 없는 카드/);
    await command('pick', code, { matchId, round: 1, card: initial.own.hand[0] });
    await assert.rejects(command('pick', code, { matchId, round: 1, card: initial.own.hand[1] }), /이미 확정/);

    await login(host);
    state = (await snapshot(code)).match;
    assert.deepEqual(state.reveal, []);
    assert.deepEqual(state.picked.slice(0, 2), [false, true]);
    assert.ok(!('hands' in state || 'picks' in state));
    await assert.rejects(command('pick', code, { matchId, round: 2, card: hand[0] }), /현재 라운드/);

    for (let step = 0; step < 70 && state.phase !== 'end'; step++) {
      if (state.phase === 'take') {
        const actor = state.players[state.pending.seat].id;
        const seq = state.events.length;
        const take = { matchId, round: state.round, seq, row: 0 };
        await login(actor === host ? guest : host);
        await assert.rejects(command('take', code, take), /가져갈 수 없는 줄/);
        await login(actor);
        await assert.rejects(command('take', code, { ...take, seq: seq + 1 }), /가져갈 수 없는 줄/);
        await command('take', code, take);
      } else {
        const round = state.round;
        for (const player of [host, guest]) {
          await login(player);
          const view = (await snapshot(code)).match;
          if (view.round === round && view.phase === 'pick' && view.own.pick === null) {
            await command('pick', code, { matchId, round, card: view.own.hand[0] });
          }
        }
      }
      state = (await snapshot(code)).match;
    }
    assert.equal(state.phase, 'end');
    assert.equal(state.events.length, 60);
    for (const [index, placement] of state.events.entries()) {
      assert.equal(placement.seq, index + 1);
      if (index % 6) assert.ok(state.events[index - 1].card < placement.card);
    }
    assert.deepEqual(state.scores, state.players.map((_, seat) =>
      state.events.filter(event => event.seat === seat).reduce((total, event) => total + event.penalty, 0)));
    await login(guest);
    await assert.rejects(command('rematch', code), /방장만/);
    await login(host);
    await command('rematch', code);
    assert.equal((await snapshot(code)).match, null);
    await command('leave', code);
    await login(guest);
    const lobby = await snapshot(code);
    assert.equal(lobby.host, guest);
    await command('settings', code, { humans: 6, npcs: [] });
    for (const id of users.filter(id => id !== guest).slice(0, 5)) {
      await login(id);
      await command('join', code);
      await command('ready', code, { ready: true });
    }
    await login(guest);
    await command('ready', code, { ready: true });
    await command('start', code);
    assert.equal((await snapshot(code)).match.players.length, 6);

    await login(host);
    const timed = (await command('create', null, { game: '6nimmt' })).code;
    await assert.rejects(command('settings', timed, { humans: 2, npcs: [], selectionSeconds: 1 }));
    await command('settings', timed, { humans: 2, npcs: [], selectionSeconds: 10, replaceMissing: true, reconnectSeconds: 30 });
    await command('ready', timed, { ready: true });
    await login(guest);
    await command('join', timed);
    await command('ready', timed, { ready: true });
    await login(host);
    await command('start', timed);
    const timedId = (await snapshot(timed)).matchId;
    const pulse = () => command('pulse', timed, { matchId: timedId });
    const expireClock = async () => {
      await db.exec('reset role');
      await db.query(`update public.arcade_matches set state = state || jsonb_build_object(
        'opensAt', arcade_private.now_ms()-10001, 'deadline', arcade_private.now_ms()-1) where id = $1`, [timedId]);
    };
    await db.exec('reset role');
    await db.query(`select arcade_private.nimmt_store($1, arcade_private.nimmt_load($1) ||
      '{"rows":[[20],[30],[40],[51]],"initialRows":[[20],[30],[40],[51]],"hands":[[1,2,3,4,5,6,7,8,9,10],[60,61,62,63,64,65,66,67,68,69]]}')`, [timedId]);
    await login(host);
    let timedState = (await snapshot(timed)).match;
    assert.equal(timedState.deadline - timedState.opensAt, 10000);
    await command('pick', timed, { matchId: timedId, round: 1, card: 1 });
    await login(guest);
    assert.deepEqual((await snapshot(timed)).match.reveal, []);
    await expireClock();
    await login(guest);
    const late = await command('pick', timed, { matchId: timedId, round: 1, card: 65 });
    assert.match(late.rejected, /종료/);
    timedState = (await snapshot(timed)).match;
    assert.equal(timedState.phase, 'take');
    assert.equal(timedState.pending.seat, 0);
    assert.ok(timedState.opensAt > timedState.serverNow);
    await expireClock();
    await login(guest);
    timedState = (await pulse()).match;
    assert.equal(timedState.events[0].cause, 'forced');
    assert.deepEqual(timedState.events[0].taken, [51]);
    assert.equal(timedState.events[0].penalty, 1);
    const revision = (await snapshot(timed)).revision;
    assert.equal((await pulse()).revision, revision);
    const heartbeat = await command('pulse',timed,{matchId:timedId,revision});
    assert.equal(heartbeat.revision,revision);
    assert.equal(heartbeat.match.id,timedId);
    assert.ok(!Object.hasOwn(heartbeat.match,'events'));

    await login(host);
    timedState = (await snapshot(timed)).match;
    assert.equal(timedState.round,2);
    assert.ok(timedState.opensAt > timedState.serverNow);
    const earlyDeadline = timedState.deadline;
    await command('pick',timed,{matchId:timedId,round:2,card:timedState.own.hand[0]});
    timedState = (await snapshot(timed)).match;
    assert.equal(timedState.picked[0],true);
    assert.equal(timedState.deadline,earlyDeadline);

    await db.exec('reset role');
    await db.query('update arcade_private.nimmt_leases set expires_at=0 where match_id=$1 and user_id=$2',[timedId,host]);
    await login(guest);
    let replacement = await pulse();
    assert.equal(replacement.host, guest);
    assert.deepEqual(replacement.match.substitutes, [true,false]);
    await login(host);
    assert.equal((await pulse()).match.substitutes[0], false);
    await command('withdraw', timed, { matchId: timedId });
    await login(guest);
    for (let i=0; i<30 && replacement.match.phase !== 'end'; i++) {
      await expireClock();
      await login(guest);
      replacement = await pulse();
    }
    assert.equal(replacement.match.phase, 'end');
    assert.equal(replacement.match.events.length, 20);
    assert.equal(replacement.match.players[0].id, host);
    await command('rematch', timed);
    const rematch = await snapshot(timed);
    assert.equal(rematch.settings.humans, 1);
    assert.equal(rematch.settings.npcs.length, 1);
    await command('ready', timed, { ready: true });
    await command('start', timed);
    assert.equal((await snapshot(timed)).match.players[1].level, 'normal');

    await login(guest);
    const tournament = (await command('create',null,{game:'6nimmt'})).code;
    await assert.rejects(command('settings',tournament,{humans:1,npcs:[{name:'NPC',level:'easy'}],roundCount:4}));
    await command('settings',tournament,{humans:1,npcs:Array.from({length:5},(_,index)=>({name:`NPC ${index+1}`,level:'easy'})),roundCount:2});
    await command('ready',tournament,{ready:true});
    await command('start',tournament);
    let contest=(await snapshot(tournament)).match;
    const tournamentId=contest.id;
    for (let step=0; step<45 && contest.phase!=='end'; step++) {
      const payload={matchId:tournamentId,round:contest.round};
      if(contest.phase==='pick') {
        await command('pick',tournament,{...payload,card:contest.own.hand[0]});
      } else if(contest.phase==='take') {
        await command('take',tournament,{...payload,seq:contest.events.length,row:0});
      } else if(contest.phase==='round-end') {
        assert.equal(contest.events.length,60);
        const prior = contest.scores;
        await command('round-ready',tournament,payload);
        const redealt=(await snapshot(tournament)).match;
        assert.equal(redealt.round,11);
        assert.equal(redealt.own.hand.length,10);
        assert.deepEqual(redealt.scores,prior);
        assert.deepEqual(redealt.rows,redealt.deals[1]);
      }
      contest=(await snapshot(tournament)).match;
    }
    assert.equal(contest.phase,'end');
    assert.equal(contest.events.length,120);
    assert.equal(contest.totalRounds,2);

    await db.exec('reset role');
    assert.equal((await db.query('select count(*)::integer as n from public.arcade_results')).rows[0].n, 3);
    const admin = users[6];
    await db.query("update auth.users set email = id::text || '@example.test',is_anonymous=false where id in ($1,$2)", [admin,outsider]);
    await db.query('insert into arcade_private.admin_users values ($1),($2)', [admin,host]);
    const report = () => json(
      "select public.arcade_admin_report((now() at time zone 'Asia/Seoul')::date,(now() at time zone 'Asia/Seoul')::date) as result", [],
    );
    const rooms = () => json('select public.arcade_admin_rooms() as result', []);
    const toggle = (game,value) => json('select public.arcade_admin_set_creation($1,$2) as result',[game,value]);
    const clean = value => json('select public.arcade_admin_cleanup($1) as result',[value]);
    const close = (id,code) => json('select public.arcade_admin_close_room($1,$2) as result',[id,code]);

    await login(null);
    await assert.rejects(report(), /permission denied/);
    await login(host); // Even an accidentally allowlisted anonymous account cannot administer.
    await assert.rejects(report(), /등록된 관리자/);
    await login(outsider);
    await db.exec(`select set_config('request.jwt.claims','{"user_metadata":{"admin":true},"is_anonymous":false}',false)`);
    for (const operation of [report,rooms,()=>toggle(null,true),()=>clean('CLEANUP'),()=>close(roomId,code)]) {
      await assert.rejects(operation(), /등록된 관리자/);
    }
    await assert.rejects(db.query('insert into arcade_private.admin_users values ($1)',[outsider]), /permission denied/);

    await login(admin);
    const initialReport=(await report()).usage[0];
    assert.equal(initialReport.totals.rooms,3);
    assert.equal(initialReport.totals.started,5);
    assert.equal(initialReport.totals.completed,3);
    assert.equal(initialReport.totals.turns,40);
    assert.equal(initialReport.totals.rounds,4);
    assert.equal(initialReport.totals.participants,12);
    assert.ok(initialReport.totals.replacements>=2);
    assert.ok(initialReport.rpc>initialReport.snapshots && initialReport.snapshots>0);
    assert.ok(initialReport.measuredMatches>0 && initialReport.matchRpc>0);
    assert.equal(initialReport.unfinished,2);
    assert.ok((await rooms()).rows.every(room=>!('state' in room || 'settings' in room || 'active_match' in room)));
    await assert.rejects(snapshot(code), /방을 찾을 수 없거나 참가하지 않았습니다/);
    await assert.rejects(clean('no'), /확인/);
    assert.equal(await close(roomId,'ZZZZZZ'),false);
    await toggle(null,true);

    await login(guest);
    await assert.rejects(command('create',null,{game:'6nimmt'}), /신규 온라인 방/);
    const active=(await snapshot(timed)).match;
    await command('pick',timed,{matchId:active.id,round:active.round,card:active.own.hand[0]});
    assert.ok((await snapshot(timed)).match);
    await login(admin);
    await toggle(null,false);
    await toggle('6nimmt',true);
    await login(guest);
    await assert.rejects(command('create',null,{game:'6nimmt'}), /신규 온라인 방/);
    await login(admin);
    await toggle('6nimmt',false);
    const baseline=(await report()).usage[0];

    await login(guest);
    const created=await command('create',null,{game:'6nimmt'});
    const batch={id:'43ab7c5b-bc30-4042-b5d7-d6047a534b1d',created:Date.now(),
      counts:{emojiSent:2,bytesSent:240,errorNetwork:1,metadata:99}};
    await command('ready',created.code,{ready:true,_usage:batch});
    await command('ready',created.code,{ready:true,_usage:batch});
    await command('ready',created.code,{ready:true,_usage:{...batch,created:Date.now()-200000000,id:crypto.randomUUID()}});
    await snapshot(created.code);
    await login(admin);
    const counted=(await report()).usage[0];
    await db.exec('reset role');
    await db.exec("insert into public.arcade_games values ('test-game','{}')");
    if (withCoreDraft) {
      await db.query("select set_config('request.jwt.claim.sub',$1,false)",[guest]);
      const resolve = expected => json(
        'select (arcade_private.resolve_game_room($1,$2,true,false)).game_id as result',[created.code,expected],
      );
      assert.equal(await resolve('6nimmt'),'6nimmt');
      await assert.rejects(resolve('test-game'),{ code:'P0002' });
      await assert.rejects(db.query('insert into public.arcade_matches(room_id,game_id) values ($1,$2)',[created.id,'test-game']),{ code:'23503' });
      const [foreignMatch] = (await db.query('select id from public.arcade_matches where room_id<>$1 limit 1',[created.id])).rows;
      assert.ok(foreignMatch);
      await assert.rejects(db.query('update public.arcade_rooms set active_match=$1 where id=$2',[foreignMatch.id,created.id]),{ code:'23503' });
      await login(guest);
      await assert.rejects(resolve('6nimmt'),{ code:'42501' });
      t.diagnostic('Core SQL draft verified room/game integrity, active-match ownership and private route access.');
    }
    await login(admin);
    const otherGame=await json(
      "select public.arcade_admin_report((now() at time zone 'Asia/Seoul')::date,(now() at time zone 'Asia/Seoul')::date,'test-game') as result", [],
    );
    assert.deepEqual(otherGame.games.map(game=>game.id),withLifelineDraft ? ['6nimmt','lifeline','test-game'] : ['6nimmt','test-game']);
    assert.deepEqual(otherGame.usage.map(game=>game.game),['test-game']);
    assert.equal(otherGame.usage[0].rpc,0);
    assert.equal(counted.rpc-baseline.rpc,5);
    assert.equal(counted.snapshots-baseline.snapshots,1);
    assert.equal(counted.totals.emojiSent,2);
    assert.equal(counted.totals.bytesSent,240);
    assert.equal(counted.totals.clientErrors,1);
    assert.deepEqual(counted.errors,{errorNetwork:1});
    assert.ok(!Object.hasOwn(counted.totals,'metadata'));
    assert.equal(await close(created.id,created.code),true);
    assert.equal(await close(created.id,created.code),false);
    const closedRoom=(await rooms()).rows.find(room=>room.id===created.id);
    assert.equal(closedRoom.expired,true);
    assert.equal(closedRoom.closed,true);
    await login(guest);
    await assert.rejects(snapshot(created.code), /폐쇄되었습니다/);
    await assert.rejects(command('ready',created.code,{ready:true}), /만료/);

    await db.exec('reset role');
    await db.exec(`
      update public.arcade_rooms set updated_at = now() - interval '25 hours';
      insert into arcade_private.usage_daily values (arcade_private.usage_day()-365,'6nimmt',0,'{}');
      insert into arcade_private.usage_error_daily values (arcade_private.usage_day()-30,'6nimmt','old',1);
    `);
    await login(admin);
    assert.equal(await clean('CLEANUP'),4);
    assert.equal(await clean('CLEANUP'),0);
    const cleaned=(await report()).usage[0];
    assert.equal(cleaned.totals.completed,3);
    assert.equal(cleaned.totals.endedEarly,2);
    assert.equal(cleaned.totals.emojiSent,2);
    assert.equal((await rooms()).rows.length,0);
    await db.exec('reset role');
    assert.equal((await db.query('select count(*)::integer as n from public.arcade_matches')).rows[0].n, 0);
    assert.equal((await db.query("select count(*)::integer as n from arcade_private.usage_daily where day < arcade_private.usage_day()-364")).rows[0].n,0);
    assert.equal((await db.query("select count(*)::integer as n from arcade_private.usage_error_daily where kind='old'")).rows[0].n,0);
    const directory = (privateRooms=false) => json("select public.arcade_list_rooms('6nimmt',$1) as result",[privateRooms]);
    await login(host);
    await assert.rejects(command('create',null,{game:'6nimmt',roomName:'긴'.repeat(31),listed:true}), /30자/);
    await assert.rejects(command('create',null,{game:'6nimmt',listed:'true'}), /공개 범위/);
    const hiddenRoom=await command('create',null,{game:'6nimmt'});
    assert.match(hiddenRoom.roomName,/님의 방$/);
    assert.equal(hiddenRoom.listed,false);
    const publicRoom=await command('create',null,{game:'6nimmt',roomName:'  황소 Table  ',listed:true});
    assert.equal(publicRoom.roomName,'황소 Table');
    await login(null);
    const publicList=await directory();
    assert.deepEqual(publicList.map(entry=>entry.code),[publicRoom.code]);
    assert.equal(publicList[0].joinable,true);
    await assert.rejects(directory(true), /등록된 관리자/);
    await login(admin);
    assert.deepEqual(new Set((await directory(true)).map(entry=>entry.code)),new Set([hiddenRoom.code,publicRoom.code]));
    await db.exec('reset role');
    await db.query("update public.arcade_rooms set updated_at=now()-interval '25 hours' where id=$1",[publicRoom.id]);
    await login(null);
    assert.deepEqual(await directory(),[]);
    const bulk=(action,ids,confirmation)=>json('select public.arcade_admin_manage_rooms($1,$2,$3) as result',[action,ids,confirmation]);
    await login(host);
    await assert.rejects(bulk('close',[hiddenRoom.id],'CLOSE'),/등록된 관리자/);
    await command('ready',hiddenRoom.code,{ready:true});
    await login(guest);
    await command('join',hiddenRoom.code);
    await command('ready',hiddenRoom.code,{ready:true});
    await login(host);
    const startedHidden = await command('start',hiddenRoom.code);
    const hiddenTopic = `arcade-reaction:${hiddenRoom.id}:${startedHidden.matchId}:${host}`;
    const canReadReaction = () => json('select public.arcade_reaction_access($1,false) as result',[hiddenTopic]);
    if (withCoreDraft) assert.equal(await canReadReaction(),true);
    await login(guest);
    await assert.rejects(command('close',hiddenRoom.code,{confirmation:hiddenRoom.code}),/방장만/);
    await login(admin);
    const earlyBefore=(await report()).usage[0].totals.endedEarly;
    await login(host);
    await assert.rejects(command('close',hiddenRoom.code,{confirmation:'INVALID'}),/확인/);
    assert.equal((await command('close',hiddenRoom.code,{confirmation:hiddenRoom.code})).closed,true);
    await login(guest);
    await assert.rejects(snapshot(hiddenRoom.code),/폐쇄되었습니다/);
    if (withCoreDraft) assert.equal(await canReadReaction(),false);
    await assert.rejects(command('join',hiddenRoom.code),/만료/);
    await login(admin);
    assert.equal((await report()).usage[0].totals.endedEarly,earlyBefore+1);
    assert.deepEqual(await bulk('close',[hiddenRoom.id,hiddenRoom.id],'CLOSE'),{succeeded:0,failed:1});
    const expired=await json("select public.arcade_admin_room_page('6nimmt',0,'expired') as result",[]);
    assert.equal(expired.rows.length,2);
    assert.deepEqual(await bulk('cleanup',[hiddenRoom.id,publicRoom.id],'CLEANUP'),{succeeded:2,failed:0});
    assert.equal((await report()).usage[0].totals.endedEarly,earlyBefore+1);
    await db.exec('reset role');
    const hardClock=await json(`select arcade_private.nimmt_clock(
      '{"round":2,"phase":"pick","events":[{}]}','{"round":1,"phase":"pick","events":[]}',
      '{"clockMode":"hardcore","selectionSeconds":10}',125000) as result`,[]);
    assert.equal(hardClock.opensAt,125000);
    assert.equal(hardClock.deadline-hardClock.opensAt,10000);
    const hardSettings=await json(`select arcade_private.clean_settings(
      '{"humans":2,"npcs":[],"clockMode":"hardcore","selectionSeconds":60}') as result`,[]);
    assert.equal(hardSettings.selectionSeconds,10);
    assert.equal(hardSettings.clockMode,'hardcore');
    const normalSettings=await json(`select arcade_private.clean_settings(
      '{"humans":2,"npcs":[],"clockMode":"normal","selectionSeconds":60}') as result`,[]);
    assert.equal(normalSettings.selectionSeconds,0);
    const visible={hand:[2,30,70,103],rows:[[8],[13,14,15,16,20],[50],[80]],seen:[40,78],
      opponentCount:5,scores:[33,22,10,7,5,1],seat:0,turn:6};
    for (const level of ['lv1','lv2','lv3','lv4','lv5']) {
      for (const seed of [1,237,16277,20261201]) {
        assert.equal(await json(`select arcade_private.nimmt_ai_seeded(
          $1::jsonb,$2,$3::jsonb,$4::jsonb,5,$5,5,null,null,$6::jsonb,0,6) as result`,
        [JSON.stringify(visible.hand),level,JSON.stringify(visible.rows),JSON.stringify(visible.seen),seed,JSON.stringify(visible.scores)]),
        chooseNpcCardSeeded({...visible,level},seed));
      }
    }
    const npcState={players:[{level:'lv5'},{level:'human'},{level:'human'}],scores:[0,0,0],round:1,
      rows:visible.rows,seen:visible.seen,hands:[visible.hand,[43,45],[75,76]],picks:[null,43,75]};
    const npcPick=async state=>{
      await db.exec('select setseed(0.12)');
      return json("select arcade_private.nimmt_begin($1::jsonb)->'picks'->0 as result",[JSON.stringify(state)]);
    };
    assert.equal(await npcPick(npcState),await npcPick({...npcState,
      hands:[visible.hand,[91,92],[93,94]],picks:[null,91,93],deck:[104,45,46]}));
    await login(host);
    const variantRules={version:1,rows:6,capacity:7,penaltyMax:20};
    const variant=await command('create',null,{game:'6nimmt',rules:variantRules,protocol:2,clockMode:'normal'});
    assert.deepEqual(variant.settings.rules,variantRules);
    await command('settings',variant.code,{humans:1,npcs:[{name:'연습 NPC',level:'lv2'}],roundCount:2,rules:variantRules});
    await assert.rejects(command('ready',variant.code,{ready:true}),/V2 하우스룰/);
    await command('ready',variant.code,{ready:true,protocol:2});
    const runningVariant=await command('start',variant.code,{protocol:2});
    let variantView=(await snapshot(variant.code)).match;
    assert.equal(variantView.rows.length,6);
    assert.equal(Object.keys(variantView.penalties).length,16);
    assert.ok(Object.values(variantView.penalties).every(point=>point>=1&&point<=20));
    assert.ok(!('hands' in variantView));
    // Guarantee a forced take in the sixth row independently of the random deal.
    await db.exec('reset role');
    await db.query(`select arcade_private.nimmt_store($1,arcade_private.nimmt_load($1) ||
      '{"rows":[[20],[30],[40],[50],[60],[70]],"hands":[[1,2,3,4,5,6,7,8,9,10],[80,81,82,83,84,85,86,87,88,89]],"picks":[null,80]}')`,
      [runningVariant.matchId]);
    await login(host);
    variantView=(await snapshot(variant.code)).match;
    let taken=false;
    for(let step=0;step<50&&variantView.phase!=='end';step++){
      const commandData={matchId:runningVariant.matchId,round:variantView.round};
      if(variantView.phase==='pick') await command('pick',variant.code,{...commandData,card:variantView.own.hand[0]});
      else if(variantView.phase==='take') {
        await command('take',variant.code,{...commandData,seq:variantView.events.length,row:5});
        taken=true;
      } else await command('round-ready',variant.code,commandData);
      variantView=(await snapshot(variant.code)).match;
      assert.ok(variantView.rows.every(row=>row.length<=7));
    }
    assert.equal(variantView.phase,'end');
    assert.equal(variantView.events.length,40);
    assert.equal(variantView.dealPenalties.length,2);
    assert.ok(taken);
    await db.exec('reset role');
    {
      const fullPool=['mind','foresight','blackout','steal','shield','change','swap','trap','seal','gamble'];
      const state={
        id:tournamentId,phase:'pick',round:1,opensAt:10000,deadline:20000,turnStartedAt:10000,
        players:Array.from({length:4},(_,i)=>({id:String(i),level:'human'})),
        hands:[[1,90],[11,12],[22,23],[30,40]],picks:[null,null,null,null],seen:[],scores:[5,5,5,5],
        rows:[[20],[35],[50],[70]],rules:{version:1,rows:4,capacity:5,penaltyMax:20,items:fullPool},
        penalties:Object.fromEntries(Array.from({length:104},(_,i)=>[i+1,1+i%20])),events:[],itemEvents:[],
        itemState:{hands:Array.from({length:4},()=>fullPool),used:[0,0,0,0],last:[null,null,null,null],
          effects:[],insights:[null,null,null,null]},
      };
      const sqlItem=(state,chair,key,payload={},now=10001)=>json(
        'select arcade_private.nimmt_item_apply($1::jsonb,$2,$3::jsonb,$4) as result',
        [JSON.stringify(state),chair,JSON.stringify({key,round:state.round,...payload}),now],
      );
      const npcItem=capacity=>json(
        "select arcade_private.nimmt_npc_item('[12,25]','[\"shield\",\"foresight\"]','[[3,7,9,10],[18]]','[0,0]',0,'lv5',2,false,'[false,true]',$1) as result",
        [capacity],
      );
      assert.equal((await npcItem(5)).key,'shield');
      assert.equal((await npcItem(7)).key,'foresight');
      await assert.rejects(sqlItem(state,0,'foresight',{target:1}),/아직 미제출/);
      const picked={...state,picks:[null,11,null,null]};
      const foresight=await sqlItem(picked,0,'foresight',{target:1});
      const changed=await sqlItem(foresight,1,'change',{card:12});
      assert.equal(changed.picks[1],12);
      assert.equal(changed.itemState.insights[0].cards[0].card,11);
      assert.equal(changed.itemState.insights[1],null);
      assert.ok(changed.itemEvents.every(event=>!('card' in event)));
      await assert.rejects(sqlItem(changed,1,'change',{card:11}),/현재 사용할/);
      const swapped=await sqlItem(picked,0,'swap',{target:1,card:90});
      assert.deepEqual(swapped.hands.slice(0,2),[[1,12],[11,90]]);
      const mind=await sqlItem(state,0,'mind',{target:1});
      assert.deepEqual(mind.itemState.insights[0].cards.map(entry=>entry.card).sort(),[11,12]);
      const blind=await sqlItem(state,0,'blackout');
      const stolen=await sqlItem(await sqlItem(blind,1,'steal',{target:0}),2,'steal',{target:0});
      const sealed=await sqlItem(stolen,3,'seal',{target:0});
      sealed.round=2;
      sealed.deadline=18000;
      const timing=await json(`select jsonb_build_array(arcade_private.nimmt_pick_deadline($1::jsonb,0),
        arcade_private.nimmt_blackout($1::jsonb,1),arcade_private.nimmt_blackout($1::jsonb,0)) as result`,[JSON.stringify(sealed)]);
      assert.deepEqual(timing,[13000,13000,null]);
      await assert.rejects(sqlItem(sealed,0,'shield'),/현재 사용할/);
      const hidden=await json("select arcade_private.nimmt_item_view($1::jsonb,$2::jsonb,13000) as result",
        [JSON.stringify(sealed),JSON.stringify({own:{seat:1},rows:state.rows,penalties:state.penalties})]);
      assert.deepEqual(hidden.rows,[[null],[null],[null],[null]]);
      assert.deepEqual(Object.keys(hidden.penalties),['11','12']);
      assert.ok(!('itemState' in hidden));
      const defensive=await sqlItem(await sqlItem(await sqlItem(state,0,'shield'),1,'trap',{row:0}),2,'gamble');
      defensive.phase='take';
      defensive.queue=[{card:1,seat:0},{card:22,seat:2}];
      defensive.reveal=defensive.queue;
      const result=await json('select arcade_private.nimmt_record($1::jsonb,0,true) as result',[JSON.stringify(defensive)]);
      assert.deepEqual(result.events[0].modifiers,{penalty:19,shield:3,trap:2,gamble:0});
      assert.ok(!result.itemState.effects.some(effect=>effect.key==='trap'));
      const result2=await json('select arcade_private.nimmt_record($1::jsonb,0,false) as result',[JSON.stringify(result)]);
      assert.deepEqual(result2.events[1].modifiers,{penalty:-2,shield:0,trap:0,gamble:-2});
      const granted=await json('select arcade_private.nimmt_start_items(arcade_private.nimmt_start_items($1::jsonb)) as result',
        [JSON.stringify({...state,round:5})]);
      assert.deepEqual(granted.itemState.hands.map(hand=>hand.length),[11,11,11,11]);
    }
    await login(host);
    const itemRoom=await command('create',null,{game:'6nimmt',rules:{version:1,rows:3,capacity:3,penaltyMax:7,items:['mind','shield','steal']},clockMode:'normal',protocol:2});
    assert.deepEqual(itemRoom.settings.rules.items,['mind','shield']);
    await login(guest);
    await command('join',itemRoom.code,{protocol:2});
    await command('ready',itemRoom.code,{ready:true,protocol:2});
    await login(host);
    await command('ready',itemRoom.code,{ready:true,protocol:2});
    await command('start',itemRoom.code,{protocol:2});
    const itemStart=(await snapshot(itemRoom.code)).match;
    assert.equal(itemStart.own.items.length,2);
    const request={matchId:itemStart.id,round:1,key:'mind',target:1};
    await command('item',itemRoom.code,request);
    await assert.rejects(command('item',itemRoom.code,request),/현재 사용할/);
    const privateItem=(await snapshot(itemRoom.code)).match;
    assert.equal(privateItem.own.insight.cards.length,2);
    const visibleItem=privateItem.itemEvents.find(entry=>entry.seat===0);
    assert.equal(visibleItem.key,'mind');
    assert.ok(!('card' in visibleItem || 'points' in visibleItem));
    await login(guest);
    const remoteItem=(await snapshot(itemRoom.code)).match;
    assert.equal(remoteItem.own.insight,null);
    assert.ok(privateItem.own.insight.cards.every(entry=>remoteItem.own.hand.includes(entry.card)));
    await login(outsider);
    await assert.rejects(command('item',itemRoom.code,request),/현재 게임/);
    t.diagnostic('Verified 10 rounds and 60 placements, six human seats, room and presence RLS, rematch and expiry.');
    if (withLifelineDraft) await checkLifeline({db,login,json,command,snapshot,t,legacyCode:itemRoom.code});
  } finally {
    await db.close();
  }
});

async function checkLifeline({db,login,json,command,snapshot,t,legacyCode}) {
  const game = 'lifeline';
  const custom = {first:0,last:8,lines:1,rises:0,falls:1,relay:false,anchors:[9],handSizes:[3,3,2,2,1],
    refill:'immediate',reverse:false,charging:false,signaling:false,min:2,max:2,emptyMin:1,turnEnd:'automatic',timed:true,seconds:5};
  await db.exec('reset role');
  const rules = readRules(custom,1);
  assert.deepEqual(await json('select arcade_private.lifeline_rules($1::jsonb,1) as result',[JSON.stringify(custom)]),rules);
  assert.deepEqual(await json("select arcade_private.lifeline_rules('{}',1) as result",[]),readRules());
  const players = [{id:host,name:'방장',level:'human'}];
  const match = '90000000-0000-4000-8000-000000000001';
  let shuffleStep = 0;
  const js = newMatch(match,players,rules,() => shuffleStep++===0 ? 0.7 : 0.999,1000);
  let sql = await json('select arcade_private.lifeline_deal($1,$2::jsonb,$3::jsonb,1000,$4::integer[]) as result',
    [match,JSON.stringify(players),JSON.stringify(rules),[0,1,2,3,4,5,8,7,6]]);
  assert.deepEqual(sql,js);
  const leases = {[host]:120000};
  const drive = async (state,now) => {
    const driven = await json('select arcade_private.lifeline_drive($1::jsonb,$2) as result',[JSON.stringify({...state,leases}),now]);
    assert.deepEqual(driven.leases,leases);
    delete driven.leases;
    return driven;
  };
  const sqlAction = (state,seat,action,payload,now) => json(
    'select arcade_private.lifeline_apply($1::jsonb,$2,$3,$4::jsonb,$5) as result',
    [JSON.stringify(state),seat,action,JSON.stringify({version:state.version,...payload}),now],
  );
  assert.ok(expireTurn(js,6000));
  sql = await drive(sql,6000);
  assert.deepEqual(sql,js);
  for (const card of [6,5,4,3,2,1,0]) {
    sql = await sqlAction(sql,0,'place',{card,lane:0},6100);
    applyAction(js,host,{type:'place',card,lane:0,version:js.version},6100);
    assert.deepEqual(sql,js);
  }
  assert.equal(sql.result,'cleared');

  const second = newMatch(match,[{...players[0],level:'npc'}],{reverseMode:'exact',reverseGap:4,signalLimit:2},() => 0.999,1000);
  for (const [type,payload] of [['signal',{key:'help',lane:null}],['place',{card:72,lane:0}],['place',{card:68,lane:0}]]) {
    const next = await sqlAction(second,0,type,payload,1050);
    applyAction(second,host,{type,version:second.version,...payload},1050);
    assert.deepEqual(next,second);
  }
  const view = projection(second,host);
  const npc = chooseMove(view);
  const sqlNpc = await json('select arcade_private.lifeline_npc($1::jsonb,$2,$3::jsonb,$4::jsonb,$5::jsonb,false) as result',
    [JSON.stringify(view.tops),view.charge,JSON.stringify(view.hand),JSON.stringify(view.settings),JSON.stringify(view.signals)]);
  assert.deepEqual(sqlNpc,npc && {card:npc.card,lane:npc.lane});

  await login(null);
  await assert.rejects(command('create',null,{game}),/permission denied/);
  await login(host);
  await assert.rejects(command('create',null,{game}),/신규 온라인 방/);
  await db.exec("reset role; delete from arcade_private.creation_blocks where scope='lifeline'");
  await login(host);
  await assert.rejects(command('create',null,{game,rules:{lines:4}}),/합이 전체 줄 수/);
  await assert.rejects(command('create',null,{game,rules:{last:4}}),/카드가 부족/);
  await assert.rejects(command('create',null,{game,rules:{lines:3.2}}),/숫자 범위/);
  await assert.rejects(command('create',null,{game,rules:{anchors:{}}}));
  await assert.rejects(command('create',null,{game,humans:1,rules:{...custom,reverse:false,anchors:[4]}}),/어느 줄에도/);
  await assert.rejects(command('create',null,{game,humans:1,rules:{...custom,refill:'end',min:4,max:4}}),/초기 손패/);
  const room = await command('create',null,{game,listed:true});
  await command('settings',room.code,{game,rules:{charging:false}});
  await assert.rejects(command('join',legacyCode,{game}),/없거나 만료/);
  await login(guest);
  await assert.rejects(command('join',room.code,{game:'6nimmt'}),/없거나 만료/);
  await assert.rejects(snapshot(room.code),/이 방에 참가/);
  await command('join',room.code,{game});
  await assert.rejects(command('settings',room.code,{game,rules:custom}),/방장만/);
  await command('ready',room.code,{game,ready:true});
  await login(host);
  await command('ready',room.code,{game,ready:true});
  await command('start',room.code,{game});
  const hostView = (await snapshot(room.code)).match;
  assert.equal(hostView.settings.charging,false);
  assert.ok(!('deck' in hostView || 'hands' in hostView || 'leases' in hostView));
  await assert.rejects(db.exec('select state from public.arcade_matches'),/permission denied/);
  await assert.rejects(db.exec('select arcade_private.lifeline_defaults()'),/permission denied/);
  await assert.rejects(command('settings',room.code,{game,rules:custom}),/대기 중인/);
  const action = {game,matchId:hostView.id,version:hostView.version,card:hostView.hand[0],lane:0};
  const intentTopic = `arcade-lifeline-intent:${room.id}:${hostView.id}`;
  const gate = (turn = hostView.turn,version = hostView.version,lane = 0,match = hostView.id) =>
    json('select public.arcade_lifeline_intent($1,$2,$3,$4,$5) as result',[room.id,match,turn,version,lane]);
  const canReceive = () => json('select public.arcade_lifeline_intent_access($1) as result',[intentTopic]);
  assert.deepEqual(await gate(),{roomId:room.id,matchId:hostView.id,playerId:host,turn:1,version:hostView.version,lane:0});
  assert.equal(await gate(99),null);
  assert.equal(await gate(1,hostView.version+1),null);
  assert.equal(await gate(1,hostView.version,8),null);
  assert.equal(await gate(1,hostView.version,0,match),null);
  assert.equal(await canReceive(),true);
  await db.query("select set_config('realtime.topic',$1,false)",[intentTopic]);
  await assert.rejects(db.exec("insert into realtime.messages values ('broadcast')"),/row-level security/);

  await login(guest);
  const guestView = (await snapshot(room.code)).match;
  assert.equal(await canReceive(),true);
  assert.equal(await gate(),null);
  assert.equal(guestView.hand.length,5);
  assert.ok(guestView.hand.every(card => !hostView.hand.includes(card)));
  await assert.rejects(command('place',room.code,action),/현재 차례/);
  await login(host);
  await assert.rejects(command('place',room.code,{...action,matchId:match}),/진행 중인 경기/);
  const placed = await command('place',room.code,action);
  assert.equal(placed.match.version,hostView.version+1);
  assert.equal(placed.match.history.at(-1).card,action.card);
  assert.ok(!('deck' in placed.match || 'hands' in placed.match));
  await assert.rejects(command('place',room.code,action),/상태가 바뀌었습니다/);
  await login(outsider);
  await assert.rejects(snapshot(room.code),/이 방에 참가/);
  assert.equal(await canReceive(),false);
  assert.equal(await gate(),null);
  await login(host);
  const mixed = await command('create',null,{game,humans:1,npcs:[{name:'NPC'}]});
  await command('ready',mixed.code,{game,ready:true});
  await command('start',mixed.code,{game});
  const opening = (await snapshot(mixed.code)).match;
  const mixedAction = {game,matchId:opening.id,version:opening.version};
  await command('place',mixed.code,{...mixedAction,card:Math.min(...opening.hand),lane:0});
  await command('end',mixed.code,{...mixedAction,version:opening.version+1});
  const afterBot = (await snapshot(mixed.code)).match;
  assert.equal(afterBot.turn,3);
  assert.equal(afterBot.players[1].level,'npc');
  assert.equal(afterBot.history.at(-1).seat,1);
  assert.equal((await command('pulse',mixed.code,mixedAction)).match.version,afterBot.version);

  await command('end',room.code,{game,matchId:placed.match.id,version:placed.match.version});
  await login(guest);
  const beforeWithdraw = (await snapshot(room.code)).match;
  await command('withdraw',room.code,{game,matchId:beforeWithdraw.id});
  const afterWithdraw = (await snapshot(room.code)).match;
  assert.equal(afterWithdraw.players[1].substitute,true);
  assert.equal(afterWithdraw.hand.length,0);
  assert.ok(afterWithdraw.history.some(move => move.seat===1));
  const recovered = (await command('pulse',room.code,{game,matchId:beforeWithdraw.id})).match;
  assert.equal(recovered.players[1].substitute,false);
  assert.equal(recovered.hand.length,5);
  await login(host);
  await command('close',room.code,{game,confirmation:room.code});
  assert.equal(await canReceive(),false);
  await assert.rejects(snapshot(room.code),{code:'PT410'});

  const short = await command('create',null,{game,humans:1,
    rules:{...custom,last:0,handSizes:[1,1,1,1,1],min:1,timed:false}});
  await command('ready',short.code,{game,ready:true});
  await command('start',short.code,{game});
  const final = (await snapshot(short.code)).match;
  await command('place',short.code,{game,matchId:final.id,version:final.version,card:0,lane:0});
  const finished = await snapshot(short.code);
  assert.equal(finished.status,'finished');
  assert.equal(finished.match.result,'cleared');
  assert.equal((await command('rematch',short.code,{game})).status,'waiting');
  await db.exec('reset role');
  await db.query("update public.arcade_rooms set updated_at=now()-interval '25 hours' where id=$1",[short.id]);
  await login(host);
  await assert.rejects(snapshot(short.code),{code:'PT410'});
  await assert.rejects(command('ready',short.code,{game,ready:true}),{code:'PT410'});
  t.diagnostic('Lifeline SQL validated settings and JS parity, private hands/deck, scoped room and match IDs, versions, turn and host permissions, NPC turns and rematch.');
}
