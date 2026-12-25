create table public.voice_budget (
  id boolean primary key default true check (id),
  reserved_milli integer not null default 0
);

create table public.voice_quota (
  profile_id uuid not null,
  lane text not null check (lane in ('recording', 'reply', 'speech')),
  used integer not null default 0,
  primary key (profile_id, lane)
);

alter table public.voice_budget enable row level security;
alter table public.voice_quota enable row level security;
revoke all on public.voice_budget, public.voice_quota from public, anon, authenticated;
insert into public.voice_budget default values;

-- One locked row serializes admission across app instances. Failed requests
-- retain reservations because the provider may already have billed them.
create function public.reserve_voice_budget(
  p_profile_id uuid, p_lane text, p_cost integer, p_budget integer, p_limit integer
) returns text
language plpgsql
security definer
set search_path = ''
as $$
declare
  reserved integer;
  lane_used integer;
begin
  if p_profile_id is null or p_lane is null or p_cost is null or p_budget is null
    or p_limit is null or p_cost <= 0 or p_budget <= 0 or p_limit <= 0 then
    raise exception 'Invalid reservation';
  end if;
  select reserved_milli into strict reserved from public.voice_budget where id for update;
  if reserved::bigint + p_cost > p_budget then
    return 'budget';
  end if;

  insert into public.voice_quota as quota (profile_id, lane, used)
    values (p_profile_id, p_lane, 1)
    on conflict (profile_id, lane) do update set used = quota.used + 1
    where quota.used < p_limit
    returning used into lane_used;
  if lane_used is null then
    return 'session';
  end if;
  update public.voice_budget set reserved_milli = reserved + p_cost where id;
  return 'ok';
end;
$$;

revoke all on function public.reserve_voice_budget(uuid, text, integer, integer, integer)
  from public, anon, authenticated;
grant execute on function public.reserve_voice_budget(uuid, text, integer, integer, integer)
  to service_role;
