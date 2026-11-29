create function arcade_private.nimmt_bull(n integer)
returns integer
language sql immutable strict set search_path = ''
as $$
  select case when n = 55 then 7 when n % 11 = 0 then 5 when n % 10 = 0 then 3 when n % 5 = 0 then 2 else 1 end
$$;

create function arcade_private.nimmt_row_score(cards jsonb)
returns integer
language sql immutable strict set search_path = ''
as $$
  select sum(arcade_private.nimmt_bull(value::integer))::integer from jsonb_array_elements_text(cards)
$$;

create function arcade_private.nimmt_target(rows jsonb, card integer)
returns integer
language sql immutable strict set search_path = ''
as $$
  select coalesce((
    select (r.i - 1)::integer from jsonb_array_elements(rows) with ordinality as r(cards, i)
    where (r.cards->>-1)::integer < card order by (r.cards->>-1)::integer desc limit 1
  ), -1)
$$;

create function arcade_private.nimmt_cheapest(rows jsonb)
returns integer
language sql immutable strict set search_path = ''
as $$
  select (i - 1)::integer from jsonb_array_elements(rows) with ordinality as r(cards, i)
  order by arcade_private.nimmt_row_score(r.cards), r.i limit 1
$$;

create function arcade_private.nimmt_place(rows jsonb, card integer, target integer, forced boolean)
returns jsonb
language plpgsql immutable strict set search_path = ''
as $$
declare
  old_row jsonb := rows->target;
  taking boolean := forced or jsonb_array_length(old_row) = 5;
  new_row jsonb := case when taking then jsonb_build_array(card) else old_row || to_jsonb(card) end;
begin
  return jsonb_build_object('rows', jsonb_set(rows, array[target::text], new_row),
    'cost', case when taking then arcade_private.nimmt_row_score(old_row) else 0 end,
    'full', jsonb_array_length(new_row) = 5);
end;
$$;

create function arcade_private.nimmt_ai(hand jsonb, difficulty text, rows jsonb, seen jsonb, opponents integer)
returns integer
language plpgsql volatile strict set search_path = ''
as $$
declare
  samples jsonb := '[]';
  pool integer[];
  sample jsonb;
  trial jsonb;
  result jsonb;
  card integer;
  other integer;
  target integer;
  cost_total integer;
  score real;
  best_score real := 'Infinity';
  best_card integer := (hand->>0)::integer;
begin
  if difficulty = 'easy' then return (hand->>floor(random() * jsonb_array_length(hand))::integer)::integer; end if;
  if difficulty = 'hard' then
    select array_agg(n) into pool from generate_series(1, 104) n
    where not (seen @> to_jsonb(n) or hand @> to_jsonb(n)) and not exists (
      select 1 from jsonb_array_elements(rows) as r(cards) where r.cards @> to_jsonb(n)
    );
    for i in 1..100 loop
      select coalesce(jsonb_agg(n order by n), '[]'::jsonb) into sample
      from (select n from unnest(pool) n order by random() limit opponents) choices;
      samples := samples || jsonb_build_array(sample);
    end loop;
  end if;

  for card in select value::integer from jsonb_array_elements_text(hand) loop
    target := arcade_private.nimmt_target(rows, card);
    result := arcade_private.nimmt_place(rows, card,
      case when target < 0 then arcade_private.nimmt_cheapest(rows) else target end, target < 0);
    score := (result->>'cost')::real + case when (result->>'full')::boolean then .9 else 0 end;
    if difficulty = 'hard' then
      cost_total := 0;
      for sample in select value from jsonb_array_elements(samples) loop
        trial := rows;
        for other in select value::integer from jsonb_array_elements_text(sample || to_jsonb(card))
          where value::integer <= card order by value::integer
        loop
          target := arcade_private.nimmt_target(trial, other);
          result := arcade_private.nimmt_place(trial, other,
            case when target < 0 then arcade_private.nimmt_cheapest(trial) else target end, target < 0);
          trial := result->'rows';
        end loop;
        cost_total := cost_total + (result->>'cost')::integer;
      end loop;
      score := cost_total / 100.0 + .12 * score;
    end if;
    score := score + random() * .12;
    if score < best_score then
      best_score := score;
      best_card := card;
    end if;
  end loop;
  return best_card;
end;
$$;

create function arcade_private.nimmt_begin(s jsonb)
returns jsonb
language plpgsql set search_path = ''
as $$
declare
  picks jsonb;
  player jsonb;
  difficulty text;
  count_players integer := jsonb_array_length(s->'players');
begin
  picks := '[]';
  for seat in 0..count_players-1 loop
    player := s->'players'->seat;
    difficulty := player->>'level';
    picks := picks || jsonb_build_array(case when difficulty = 'human' then null else
      arcade_private.nimmt_ai(s->'hands'->seat, difficulty, s->'rows', s->'seen', count_players - 1) end);
  end loop;
  return s || jsonb_build_object('phase', 'pick', 'picks', picks, 'reveal', '[]'::jsonb, 'queue', '[]'::jsonb);
end;
$$;

create function arcade_private.nimmt_new(match_id uuid, players jsonb)
returns jsonb
language plpgsql set search_path = ''
as $$
declare
  cards integer[];
  rows jsonb := '[]';
  hands jsonb := '[]';
  scores jsonb := '[]';
  hand jsonb;
  count_players integer := jsonb_array_length(players);
begin
  select array_agg(n order by gen_random_uuid()) into cards from generate_series(1, 104) n;
  for seat in 0..count_players-1 loop
    select jsonb_agg(n order by n) into hand from unnest(cards[seat*10+1:seat*10+10]) n;
    hands := hands || jsonb_build_array(hand);
    scores := scores || '0'::jsonb;
  end loop;
  for i in 1..4 loop rows := rows || jsonb_build_array(jsonb_build_array(cards[count_players*10+i])); end loop;
  return arcade_private.nimmt_begin(jsonb_build_object(
    'id', match_id, 'players', players, 'round', 1, 'rows', rows, 'scores', scores, 'hands', hands,
    'seen', '[]'::jsonb, 'events', '[]'::jsonb
  ));
end;
$$;

create function arcade_private.nimmt_record(s jsonb, row_index integer, forced boolean)
returns jsonb
language plpgsql set search_path = ''
as $$
declare
  entry jsonb := s->'queue'->0;
  seat integer := (entry->>'seat')::integer;
  card integer := (entry->>'card')::integer;
  placed jsonb := arcade_private.nimmt_place(s->'rows', card, row_index, forced);
  penalty integer := (placed->>'cost')::integer;
  scores jsonb := jsonb_set(s->'scores', array[seat::text], to_jsonb((s->'scores'->>seat)::integer + penalty));
  new_event jsonb := jsonb_build_object(
    'seq', jsonb_array_length(s->'events') + 1, 'round', s->'round', 'card', card, 'seat', seat,
    'row', row_index, 'penalty', penalty, 'rows', placed->'rows', 'scores', scores, 'reveal', s->'reveal'
  );
begin
  return s || jsonb_build_object('rows', placed->'rows', 'scores', scores,
    'queue', (s->'queue') - 0, 'events', (s->'events') || new_event);
end;
$$;

create function arcade_private.nimmt_resolve(s jsonb)
returns jsonb
language plpgsql set search_path = ''
as $$
declare
  entry jsonb;
  target integer;
  seat integer;
  round integer := (s->>'round')::integer;
begin
  while jsonb_array_length(s->'queue') > 0 loop
    entry := s->'queue'->0;
    seat := (entry->>'seat')::integer;
    target := arcade_private.nimmt_target(s->'rows', (entry->>'card')::integer);
    if target < 0 and s->'players'->seat->>'level' = 'human' then
      return s || '{"phase":"take"}'::jsonb;
    end if;
    s := arcade_private.nimmt_record(s,
      case when target < 0 then arcade_private.nimmt_cheapest(s->'rows') else target end, target < 0);
  end loop;
  if round = 10 then return s || '{"phase":"end"}'::jsonb; end if;
  return arcade_private.nimmt_begin(s || jsonb_build_object('round', round + 1));
end;
$$;

create function arcade_private.nimmt_pick(s jsonb, seat integer, card integer)
returns jsonb
language plpgsql set search_path = ''
as $$
declare
  picks jsonb;
  reveal jsonb;
  hands jsonb;
begin
  if s->>'phase' is distinct from 'pick' or s->'picks'->seat is distinct from 'null'::jsonb
    or not coalesce(s->'hands'->seat @> to_jsonb(card), false) then
    raise exception '선택할 수 없는 카드이거나 이미 확정한 턴입니다.';
  end if;
  picks := jsonb_set(s->'picks', array[seat::text], to_jsonb(card));
  s := s || jsonb_build_object('picks', picks);
  if picks @> '[null]'::jsonb then return s; end if;

  select jsonb_agg(jsonb_build_object('card', value, 'seat', i - 1) order by value::integer) into reveal
  from jsonb_array_elements(picks) with ordinality as p(value, i);
  select jsonb_agg(coalesce((
    select jsonb_agg(c.value order by c.i) from jsonb_array_elements(h.cards) with ordinality as c(value, i)
    where c.value <> picks->((h.i - 1)::integer)
  ), '[]'::jsonb) order by h.i) into hands
  from jsonb_array_elements(s->'hands') with ordinality as h(cards, i);
  return arcade_private.nimmt_resolve(s || jsonb_build_object(
    'queue', reveal, 'reveal', reveal, 'seen', (s->'seen') || picks, 'hands', hands
  ));
end;
$$;

create function arcade_private.nimmt_take(s jsonb, seat integer, sequence integer, row_index integer)
returns jsonb
language plpgsql set search_path = ''
as $$
begin
  if s->>'phase' is distinct from 'take' or (s->'queue'->0->>'seat')::integer is distinct from seat
    or jsonb_array_length(s->'events') is distinct from sequence or row_index is null or row_index not between 0 and 3 then
    raise exception '현재 가져갈 수 없는 줄입니다.';
  end if;
  return arcade_private.nimmt_resolve(arcade_private.nimmt_record(s, row_index, true));
end;
$$;

create function arcade_private.nimmt_rankings(s jsonb)
returns jsonb
language sql immutable set search_path = ''
as $$
  select jsonb_agg(jsonb_build_object('id', p.id, 'name', p.name, 'rank', p.rank, 'score', p.score) order by p.rank, p.seat)
  from (
    select (i - 1) as seat, value->>'id' as id, value->>'name' as name, (s->'scores'->>(i-1)::integer)::integer as score,
      rank() over (order by (s->'scores'->>(i-1)::integer)::integer) as rank
    from jsonb_array_elements(s->'players') with ordinality as players(value, i)
  ) p
$$;

revoke execute on all functions in schema arcade_private from public, anon, authenticated;
