-- Run in the Supabase SQL editor. Only the server's service-role key may call these functions.
create table if not exists public.canyon_players (
  id text primary key,
  name text not null,
  kills integer not null default 0,
  wins integer not null default 0,
  ranked_wins integer not null default 0,
  rank_points integer not null default 0
);
create table if not exists public.canyon_ranked_matches (
  id uuid primary key
);
alter table public.canyon_players add column if not exists highest_rank_points integer not null default 0;
update public.canyon_players set highest_rank_points = greatest(highest_rank_points, rank_points);
alter table public.canyon_players enable row level security;
alter table public.canyon_ranked_matches enable row level security;

create or replace function public.canyon_profile(p_id text, p_name text)
returns jsonb language plpgsql security invoker as $$
declare result jsonb;
begin
  insert into public.canyon_players(id, name) values (p_id, p_name)
  on conflict (id) do update set name = excluded.name;
  select to_jsonb(p) - 'id' into result from public.canyon_players p where id = p_id;
  return result;
end $$;

create or replace function public.canyon_leaderboard(p_metric text)
returns jsonb language sql security invoker as $$
  select coalesce(jsonb_agg(to_jsonb(board)), '[]'::jsonb) from (
    select name, kills, wins, ranked_wins, rank_points
    from public.canyon_players
    order by case p_metric when 'kills' then kills when 'wins' then wins
      when 'ranked_wins' then ranked_wins end desc, name, id
    limit 10
  ) board;
$$;

create or replace function public.canyon_match_result(p_match_id uuid, p_winner integer, p_players jsonb)
returns jsonb language plpgsql security invoker as $$
declare entry jsonb; player_row public.canyon_players%rowtype;
  opponent_tier integer; player_tier integer; change_points integer;
  result jsonb := '[]'::jsonb;
begin
  insert into public.canyon_ranked_matches(id) values (p_match_id) on conflict do nothing;
  if not found then return result; end if;
  -- Serialize match updates so opposing ranks are read before any participant changes.
  perform pg_advisory_xact_lock(18723419);
  for entry in select value from jsonb_array_elements(p_players) loop
    select * into player_row from public.canyon_players where id = entry->>'id';
    if not found then raise exception 'Missing ranked profile'; end if;
    player_tier := least(14, player_row.rank_points / 100);
    select coalesce(round(avg(least(14, p.rank_points / 100)))::integer, player_tier)
      into opponent_tier from public.canyon_players p
      join jsonb_array_elements(p_players) e on p.id = e->>'id'
      where (e->>'group')::integer <> (entry->>'group')::integer;
    if (entry->>'group')::integer = p_winner then
      change_points := 10 + greatest(0, opponent_tier - player_tier) * 7;
    else
      change_points := -(5 + greatest(0, player_tier - opponent_tier) * 2);
    end if;
    -- Calculate all changes before updating any rank.
    result := result || jsonb_build_array(jsonb_build_object(
      'id', player_row.id, 'change', change_points + (entry->>'kills')::integer * 2,
      'kills', (entry->>'kills')::integer, 'won', (entry->>'group')::integer = p_winner));
  end loop;
  for entry in select value from jsonb_array_elements(result) loop
    update public.canyon_players set
      kills = kills + (entry->>'kills')::integer,
      wins = wins + case when (entry->>'won')::boolean then 1 else 0 end,
      ranked_wins = ranked_wins + case when (entry->>'won')::boolean then 1 else 0 end,
      highest_rank_points = greatest(highest_rank_points, rank_points, greatest(0, least(1499, rank_points + (entry->>'change')::integer))),
      rank_points = greatest(0, least(1499, rank_points + (entry->>'change')::integer))
    where id = entry->>'id';
  end loop;
  return result;
end $$;

revoke all on public.canyon_players, public.canyon_ranked_matches from anon, authenticated;
grant select, insert, update on public.canyon_players to service_role;
grant select, insert on public.canyon_ranked_matches to service_role;
revoke all on function public.canyon_profile(text, text) from public, anon, authenticated;
revoke all on function public.canyon_leaderboard(text) from public, anon, authenticated;
revoke all on function public.canyon_match_result(uuid, integer, jsonb) from public, anon, authenticated;
grant execute on function public.canyon_profile(text, text), public.canyon_leaderboard(text),
  public.canyon_match_result(uuid, integer, jsonb) to service_role;
