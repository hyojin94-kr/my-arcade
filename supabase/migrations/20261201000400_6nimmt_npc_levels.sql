alter function arcade_private.clean_settings(jsonb) rename to clean_settings_clock;

create function arcade_private.clean_settings(p jsonb)
returns jsonb language plpgsql set search_path = ''
as $$
declare original jsonb:=p->'npcs';
declare normalized jsonb;
declare checked jsonb;
begin
  if jsonb_typeof(original) is distinct from 'array' then return arcade_private.clean_settings_clock(p); end if;
  select coalesce(jsonb_agg(case when npc->>'level' in ('lv1','lv2','lv3','lv4','lv5')
    then npc || '{"level":"normal"}' else npc end order by pos),'[]')
  into normalized from jsonb_array_elements(original) with ordinality as n(npc,pos);
  checked:=arcade_private.clean_settings_clock(jsonb_set(p,'{npcs}',normalized));
  select coalesce(jsonb_agg(case when original->(pos::integer-1)->>'level' in ('lv1','lv2','lv3','lv4','lv5')
    then jsonb_set(npc,'{level}',original->(pos::integer-1)->'level') else npc end order by pos),'[]')
  into normalized from jsonb_array_elements(checked->'npcs') with ordinality as n(npc,pos);
  return jsonb_set(checked,'{npcs}',normalized);
end;
$$;

create function arcade_private.nimmt_v2_score(cards jsonb,known jsonb,fallback double precision)
returns double precision language sql immutable set search_path = ''
as $$
  select coalesce(sum(coalesce((known->>value)::double precision,fallback,arcade_private.nimmt_bull(value::integer))),0)
  from jsonb_array_elements_text(cards)
$$;

create function arcade_private.nimmt_v2_cheapest(rows jsonb,known jsonb,fallback double precision)
returns integer language sql immutable set search_path = ''
as $$
  select (i-1)::integer from jsonb_array_elements(rows) with ordinality as entry(cards,i)
  order by arcade_private.nimmt_v2_score(cards,known,fallback),i limit 1
$$;

create function arcade_private.nimmt_v2_place(rows jsonb,card integer,target integer,forced boolean,
  capacity integer,known jsonb,fallback double precision)
returns jsonb language plpgsql immutable set search_path = ''
as $$
declare old_row jsonb:=rows->target;
declare taking boolean:=forced or jsonb_array_length(old_row)>=capacity;
begin
  return jsonb_build_object(
    'rows',jsonb_set(rows,array[target::text],case when taking then jsonb_build_array(card) else old_row||to_jsonb(card) end),
    'cost',case when taking then arcade_private.nimmt_v2_score(old_row,known,fallback) else 0 end
  );
end;
$$;

create function arcade_private.nimmt_npc_risk(rows jsonb,card integer,capacity integer,known jsonb,
  fallback double precision,opponents integer,available integer)
returns double precision[] language plpgsql immutable set search_path = ''
as $$
declare target integer:=arcade_private.nimmt_target(rows,card);
declare cards jsonb:=rows -> (case when target<0 then arcade_private.nimmt_v2_cheapest(rows,known,fallback) else target end);
declare price double precision:=arcade_private.nimmt_v2_score(cards,known,fallback);
declare slots integer:=capacity-jsonb_array_length(cards);
declare gap integer:=card-(cards->>-1)::integer-1;
declare chance double precision;
begin
  if target<0 or slots<=0 then return array[price,price]; end if;
  chance:=least(.95,opponents*gap::double precision/greatest(1,available)/slots);
  return array[0::double precision,price*.8*power(chance,least(slots,3))+gap*.006+case when slots=1 then .15 else 0 end];
end;
$$;

-- The seed is independent of the hidden deal. Tests pass a fixed value for parity with the browser.
create function arcade_private.nimmt_ai_seeded(hand jsonb,difficulty text,rows jsonb,seen jsonb,opponents integer,
  seed integer,capacity integer default 5,known jsonb default null,fallback double precision default null,
  scores jsonb default '[]',seat integer default null,turn_no integer default 1)
returns integer language plpgsql immutable set search_path = ''
as $$
declare rank integer:=case difficulty when 'easy' then 1 when 'lv1' then 1 when 'lv2' then 2
  when 'lv4' then 4 when 'hard' then 5 when 'lv5' then 5 else 3 end;
declare trials integer:=case rank when 4 then 18 when 5 then 40 else 0 end;
declare prng bigint:=coalesce(nullif(seed,0),1);
declare pool integer[];
declare available integer[];
declare sample jsonb;
declare samples jsonb:='[]';
declare ix integer;
declare alt integer;
declare rival integer;
declare card integer;
declare board jsonb;
declare placement jsonb;
declare target integer;
declare evaluation double precision[];
declare cost double precision;
declare total double precision;
declare worst double precision;
declare worst_weight double precision:=.16;
declare score double precision;
declare best_score double precision:='Infinity';
declare best_card integer:=(hand->>0)::integer;
begin
  if rank=1 then
    prng:=prng*48271%2147483647;
    return (hand->>(prng%jsonb_array_length(hand))::integer)::integer;
  elsif rank=2 then
    prng:=prng*48271%2147483647;
    if prng%100<12 then
      prng:=prng*48271%2147483647;
      return (hand->>(prng%jsonb_array_length(hand))::integer)::integer;
    end if;
  end if;
  select coalesce(array_agg(n order by n),'{}') into pool
  from generate_series(1,104) n where not (seen @> to_jsonb(n) or hand @> to_jsonb(n)) and not exists (
    select 1 from jsonb_array_elements(rows) as r(cards) where r.cards @> to_jsonb(n));
  if seat is not null and (scores->>seat)::integer-(select min(n::integer) from jsonb_array_elements_text(scores) n)>10 then
    worst_weight:=.07;
  end if;
  for i in 0..trials-1 loop
    available:=pool;
    sample:='[]';
    for j in 1..least(opponents,cardinality(pool)) loop
      prng:=prng*48271%2147483647;
      ix:=1+(prng%cardinality(available))::integer;
      if rank=5 and i%3<>0 then
        prng:=prng*48271%2147483647;
        alt:=1+(prng%cardinality(available))::integer;
        if (arcade_private.nimmt_npc_risk(rows,available[alt],capacity,known,fallback,opponents,cardinality(pool)))[2]
          < (arcade_private.nimmt_npc_risk(rows,available[ix],capacity,known,fallback,opponents,cardinality(pool)))[2] then
          ix:=alt;
        end if;
      end if;
      sample:=sample||to_jsonb(available[ix]);
      available:=array_remove(available,available[ix]);
    end loop;
    samples:=samples||jsonb_build_array(sample);
  end loop;
  for card in select n::integer from jsonb_array_elements_text(hand) n loop
    evaluation:=arcade_private.nimmt_npc_risk(rows,card,capacity,known,fallback,opponents,cardinality(pool));
    score:=evaluation[case when rank=2 then 1 else 2 end];
    if trials>0 then
      total:=0;
      worst:=0;
      for sample in select value from jsonb_array_elements(samples) loop
        board:=rows;
        for rival in select n::integer from jsonb_array_elements_text(sample) n where n::integer<card order by n::integer loop
          target:=arcade_private.nimmt_target(board,rival);
          placement:=arcade_private.nimmt_v2_place(board,rival,case when target<0 then arcade_private.nimmt_v2_cheapest(board,known,fallback) else target end,target<0,capacity,known,fallback);
          board:=placement->'rows';
        end loop;
        target:=arcade_private.nimmt_target(board,card);
        placement:=arcade_private.nimmt_v2_place(board,card,case when target<0 then arcade_private.nimmt_v2_cheapest(board,known,fallback) else target end,target<0,capacity,known,fallback);
        cost:=(placement->>'cost')::double precision;
        total:=total+cost;
        worst:=greatest(worst,cost);
      end loop;
      score:=total/trials+evaluation[1]*.22+evaluation[2]*.10;
      if rank=5 then score:=score+worst*worst_weight+(52-card)*.001*(11-turn_no)/10; end if;
    end if;
    prng:=prng*48271%2147483647;
    score:=score+prng%997/1000000.0;
    if score<best_score then best_score:=score; best_card:=card; end if;
  end loop;
  return best_card;
end;
$$;

create or replace function arcade_private.nimmt_ai(hand jsonb,difficulty text,rows jsonb,seen jsonb,opponents integer)
returns integer language sql volatile strict set search_path = ''
as $$
  select arcade_private.nimmt_ai_seeded(hand,difficulty,rows,seen,opponents,1+floor(random()*2147483646)::integer)
$$;

create or replace function arcade_private.nimmt_begin(s jsonb)
returns jsonb language plpgsql set search_path = ''
as $$
declare picks jsonb:='[]';
declare difficulty text;
declare seats integer:=jsonb_array_length(s->'players');
begin
  for chair in 0..seats-1 loop
    difficulty:=s->'players'->chair->>'level';
    picks:=picks||jsonb_build_array(case when difficulty='human' then null else
      arcade_private.nimmt_ai_seeded(s->'hands'->chair,difficulty,s->'rows',s->'seen',seats-1,
        1+floor(random()*2147483646)::integer,5,null,null,s->'scores',chair,((s->>'round')::integer-1)%10+1)
    end);
  end loop;
  return s || jsonb_build_object('phase','pick','picks',picks,'reveal','[]'::jsonb,'queue','[]'::jsonb);
end;
$$;

revoke execute on all functions in schema arcade_private from public,anon,authenticated;
