-- Daily commitments: one plan per user per local date, either a workout
-- (optional focus and time) or a planned rest day. Same access model as the
-- Phase 2 tables: server-only through the secret key, RLS on with no
-- policies, no anon/authenticated grants, scoped by profile_id in the server.

create table public.daily_plans (
  profile_id uuid not null references public.profiles (id) on delete cascade,
  plan_date date not null,
  kind text not null check (kind in ('workout', 'rest')),
  focus text check (focus is null or char_length(focus) between 1 and 40),
  -- Local wall-clock time in the user's timezone.
  plan_time time,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  -- One plan per day. Rescheduling overwrites it.
  primary key (profile_id, plan_date),
  -- Rest days carry no focus or time.
  check (kind = 'workout' or (focus is null and plan_time is null))
);

alter table public.daily_plans enable row level security;

revoke all on public.daily_plans from anon, authenticated;
grant select, insert, update, delete on public.daily_plans to service_role;
