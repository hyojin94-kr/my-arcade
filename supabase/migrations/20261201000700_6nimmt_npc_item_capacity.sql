-- Evaluate near-full rows against the room capacity rather than the classic capacity.
create function arcade_private.nimmt_npc_item(hand jsonb,inventory jsonb,rows jsonb,scores jsonb,
  chair integer,difficulty text,turn_no integer,timed boolean,picked jsonb,capacity integer)
returns jsonb language plpgsql volatile set search_path = ''
as $$
declare key text;
declare target integer;
declare row_index integer;
declare threats boolean;
declare observed integer;
declare deficit integer;
declare rank integer:=case difficulty when 'easy' then 1 when 'lv1' then 1 when 'lv2' then 2
  when 'lv4' then 4 when 'hard' then 5 when 'lv5' then 5 else 3 end;
declare worth integer;
begin
  select (i-1)::integer into target from jsonb_array_elements_text(scores) with ordinality as a(score,i)
    where (i-1)::integer<>chair order by score::integer,i limit 1;
  select (i-1)::integer,jsonb_array_length(row)>=capacity-1 into row_index,threats
    from jsonb_array_elements(rows) with ordinality as a(row,i)
    order by jsonb_array_length(row) desc,i limit 1;
  select (i-1)::integer into observed from jsonb_array_elements(picked) with ordinality as a(used,i)
    where used='true' and (i-1)::integer<>chair order by i limit 1;
  deficit:=(scores->>chair)::integer-(select min(n::integer) from jsonb_array_elements_text(scores) n);
  if rank=2 and random()>.63 then return null; end if;
  select item,priority into key,worth from (
    select value as item,case value when 'shield' then case when threats then 10 else 5 end
      when 'mind' then 5 when 'foresight' then 6 when 'blackout' then (case when timed then 4 else 2 end)+case when rank=5 and turn_no%10<9 and threats then 3 else 0 end
      when 'steal' then case when timed then 6 else 0 end when 'trap' then case when threats then 8 else 3 end-case when rank=5 and not threats then 2 else 0 end
      when 'seal' then 3+case when rank>=4 and turn_no%10<9 and deficit>10 then 3 else 0 end when 'swap' then case when (hand->>0)::integer<8 then 8 else 2 end
      when 'gamble' then case when (rows->0->>0)::integer<(hand->>-1)::integer then 7 else 1 end else 0 end as priority
    from jsonb_array_elements_text(inventory)
    where value<>'change' and (value<>'foresight' or observed is not null) and (turn_no%10<>0 or value not in ('blackout','steal','seal'))
  ) options order by case when rank=1 then random() else -priority end limit 1;
  if key is null or rank>=3 and turn_no%10<5 and worth<(case rank when 5 then 6 else 5 end) then return null; end if;
  return jsonb_build_object('key',key,'round',turn_no,'target',case when key='foresight' then observed else target end,'row',row_index,'card',hand->0);
end;
$$;

create or replace function arcade_private.nimmt_try_npc_item(s jsonb,chair integer,difficulty text,at_ms bigint)
returns jsonb language plpgsql set search_path = ''
as $$
declare request jsonb;
declare blind boolean:=coalesce(arcade_private.nimmt_blackout(s,chair)<=at_ms,false);
begin
  if not (s ? 'itemState') then return s; end if;
  request:=arcade_private.nimmt_npc_item(s->'hands'->chair,s->'itemState'->'hands'->chair,
    case when blind then '[]'::jsonb else s->'rows' end,s->'scores',chair,difficulty,(s->>'round')::integer,
    coalesce((s->>'timed')::boolean,false),
    (select jsonb_agg(value<>'null'::jsonb order by i) from jsonb_array_elements(s->'picks') with ordinality as p(value,i)),
    coalesce((s->'rules'->>'capacity')::integer,5));
  if request is null then return s; end if;
  return arcade_private.nimmt_item_apply(s,chair,request,at_ms);
exception when raise_exception then return s;
end;
$$;

drop function arcade_private.nimmt_npc_item(jsonb,jsonb,jsonb,jsonb,integer,text,integer,boolean,jsonb);
revoke execute on function arcade_private.nimmt_npc_item(jsonb,jsonb,jsonb,jsonb,integer,text,integer,boolean,jsonb,integer)
  from public,anon,authenticated;
