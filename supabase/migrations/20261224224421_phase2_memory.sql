-- Phase 2: anonymous profiles, remembered facts and gym visits.
--
-- Access model: only the Next.js server talks to these tables, using the
-- secret key (service_role). Browsers never reach them. RLS is enabled with
-- no policies, and anon/authenticated have no grants, so the public Data API
-- exposes nothing. The server scopes every query by profile_id.

create table public.profiles (
  id uuid primary key,
  -- IANA zone from the browser, used to decide which local day a visit falls on.
  timezone text not null default 'Asia/Kolkata' check (char_length(timezone) between 1 and 64),
  -- Health notes (injuries, conditions) are stored only after explicit opt-in.
  health_consent boolean not null default false,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);

create table public.memories (
  id bigint generated always as identity primary key,
  profile_id uuid not null references public.profiles (id) on delete cascade,
  content text not null check (char_length(content) between 1 and 200),
  category text not null default 'general' check (category in ('general', 'health')),
  created_at timestamptz not null default now(),
  unique (profile_id, content)
);

create index memories_profile_created_idx on public.memories (profile_id, created_at desc);

create table public.gym_visits (
  profile_id uuid not null references public.profiles (id) on delete cascade,
  -- The user's local calendar date. The primary key allows one visit per day.
  visit_date date not null,
  created_at timestamptz not null default now(),
  primary key (profile_id, visit_date)
);

alter table public.profiles enable row level security;
alter table public.memories enable row level security;
alter table public.gym_visits enable row level security;

revoke all on public.profiles, public.memories, public.gym_visits from anon, authenticated;
grant select, insert, update, delete on public.profiles, public.memories, public.gym_visits to service_role;
