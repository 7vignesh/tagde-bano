-- Atomic memory updates and database-enforced health consent.
--
-- Before: the server deleted corrected notes and inserted new ones in separate
-- requests, and checked consent in the app before writing. A failed insert
-- could lose the original notes, and a consent revocation that landed between
-- the check and the write could leave health notes behind.
--
-- After:
-- * save_memories replaces and inserts notes in one transaction.
-- * set_health_consent updates consent and deletes health notes in one transaction.
-- * A trigger refuses health notes for profiles without consent on every write path.
-- All three lock the profile row first, so writers for one profile are serialized:
-- an extraction either finishes before a revocation (whose delete then removes
-- its health notes) or runs after it (and sees consent off).
--
-- Same access model as earlier migrations: callable by service_role only.

create function public.memories_enforce_health_consent()
returns trigger
language plpgsql
security definer
set search_path = ''
as $$
declare
  consent boolean;
begin
  if new.category <> 'health' then
    return new;
  end if;
  -- FOR SHARE waits for an in-progress consent change on this profile.
  select p.health_consent into consent
    from public.profiles p where p.id = new.profile_id for share;
  if consent is true then
    return new;
  end if;
  if tg_op = 'INSERT' then
    return null; -- Silently skipped: general notes in the same batch are kept.
  end if;
  raise exception 'Health memory requires consent' using errcode = 'P0001';
end;
$$;

create trigger memories_health_consent
  before insert or update of category, content, profile_id on public.memories
  for each row execute function public.memories_enforce_health_consent();

-- Replaces the given notes and adds new ones, all or nothing.
-- p_facts: [{"content": "...", "category": "general" | "health"}]
-- Returns 'ok', or 'missing' when the profile no longer exists (nothing is written).
create function public.save_memories(p_profile_id uuid, p_replace_ids bigint[], p_facts jsonb)
returns text
language plpgsql
security definer
set search_path = ''
as $$
declare
  consent boolean;
begin
  if p_profile_id is null or p_facts is null or jsonb_typeof(p_facts) <> 'array'
    or jsonb_array_length(p_facts) > 10 or coalesce(cardinality(p_replace_ids), 0) > 10 then
    raise exception 'Invalid memory update' using errcode = '22023';
  end if;

  select p.health_consent into consent
    from public.profiles p where p.id = p_profile_id for update;
  if not found then
    return 'missing';
  end if;

  -- Every note named for replacement must belong to this profile. A note that
  -- no longer exists was already replaced by a concurrent update and is skipped.
  if exists (
    select 1 from public.memories m
    where m.id = any (coalesce(p_replace_ids, '{}')) and m.profile_id <> p_profile_id
  ) then
    raise exception 'Memory belongs to another profile' using errcode = '42501';
  end if;

  delete from public.memories m
    where m.profile_id = p_profile_id and m.id = any (coalesce(p_replace_ids, '{}'));

  -- One row per normalized text, skipping anything this profile already has
  -- (including older notes that differ only in case or spacing).
  insert into public.memories (profile_id, content, category)
  select distinct on (lower(btrim(f.content))) p_profile_id, btrim(f.content), f.category
    from jsonb_to_recordset(p_facts) as f (content text, category text)
    where (f.category = 'general' or (f.category = 'health' and consent))
      and not exists (
        select 1 from public.memories m
        where m.profile_id = p_profile_id and lower(btrim(m.content)) = lower(btrim(f.content))
      )
    order by lower(btrim(f.content))
  on conflict (profile_id, content) do nothing;

  return 'ok';
end;
$$;

-- Turning consent off removes health notes in the same transaction.
-- Returns false when the profile does not exist.
create function public.set_health_consent(p_profile_id uuid, p_consent boolean)
returns boolean
language plpgsql
security definer
set search_path = ''
as $$
begin
  if p_profile_id is null or p_consent is null then
    raise exception 'Invalid consent change' using errcode = '22023';
  end if;
  update public.profiles
    set health_consent = p_consent, updated_at = now()
    where id = p_profile_id;
  if not found then
    return false;
  end if;
  if not p_consent then
    delete from public.memories where profile_id = p_profile_id and category = 'health';
  end if;
  return true;
end;
$$;

revoke all on function public.memories_enforce_health_consent() from public, anon, authenticated;
revoke all on function public.save_memories(uuid, bigint[], jsonb) from public, anon, authenticated;
revoke all on function public.set_health_consent(uuid, boolean) from public, anon, authenticated;
grant execute on function public.save_memories(uuid, bigint[], jsonb) to service_role;
grant execute on function public.set_health_consent(uuid, boolean) to service_role;
