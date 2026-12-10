-- Tier Potes : schéma Supabase (accès anonyme, jeu entre potes)
create table if not exists public.groups (
  id uuid primary key,
  name text not null check (char_length(name) <= 60),
  people jsonb not null default '[]',
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);
create table if not exists public.rooms (
  code text primary key check (code ~ '^[A-Z]{4}$'),
  group_id uuid not null references public.groups(id) on delete cascade,
  host_id text not null,
  state jsonb not null default '{}',
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);
create table if not exists public.players (
  room_code text not null references public.rooms(code) on delete cascade,
  id text not null,
  name text not null check (char_length(name) <= 40),
  person_id text,
  joined_at timestamptz not null default now(),
  primary key (room_code, id)
);
create table if not exists public.questions (
  id uuid primary key default gen_random_uuid(),
  room_code text not null references public.rooms(code) on delete cascade,
  author_id text not null,
  text text not null check (char_length(text) <= 160),
  created_at timestamptz not null default now()
);
create table if not exists public.votes (
  room_code text not null references public.rooms(code) on delete cascade,
  round int not null,
  player_id text not null,
  picks jsonb not null,
  dbl boolean not null default false,
  created_at timestamptz not null default now(),
  primary key (room_code, round, player_id)
);
create index if not exists questions_room_idx on public.questions(room_code);

alter table public.groups enable row level security;
alter table public.rooms enable row level security;
alter table public.players enable row level security;
alter table public.questions enable row level security;
alter table public.votes enable row level security;

-- Jeu sans compte : lecture / ajout / modification ouverts, suppression interdite.
do $$
declare t text;
begin
  foreach t in array array['groups','rooms','players','questions','votes'] loop
    execute format('create policy "%1$s_read" on public.%1$s for select to anon, authenticated using (true)', t);
    execute format('create policy "%1$s_insert" on public.%1$s for insert to anon, authenticated with check (true)', t);
    if t <> 'questions' then
      execute format('create policy "%1$s_update" on public.%1$s for update to anon, authenticated using (true) with check (true)', t);
    end if;
  end loop;
end $$;

alter publication supabase_realtime add table public.rooms, public.players, public.votes, public.questions;
