create schema if not exists chess;

create table if not exists chess.accounts (
  id uuid primary key references auth.users(id) on delete cascade,
  role text not null default 'guest' check (role in ('guest', 'trusted')),
  monthly_budget numeric(12,6) not null default 0 check (monthly_budget between 0 and 1000)
);

create table if not exists chess.games (
  id uuid primary key,
  owner uuid not null references chess.accounts(id) on delete cascade,
  snapshot jsonb not null,
  listed boolean not null default true,
  created_at timestamptz not null default now()
);
create index if not exists games_owner_recent on chess.games(owner, created_at desc);
create index if not exists games_listed_recent on chess.games(created_at desc) where listed;

create table if not exists chess.usage (
  id uuid primary key,
  account uuid not null,
  amount numeric(12,6) not null check (amount >= 0),
  paid boolean not null,
  provider text not null,
  created_at timestamptz not null default now()
);
create index if not exists usage_account_recent on chess.usage(account, created_at desc);
create index if not exists usage_recent on chess.usage(created_at desc);

alter table chess.accounts enable row level security;
alter table chess.games enable row level security;
alter table chess.usage enable row level security;

create table if not exists chess.model_policy (
  model text primary key,
  guest boolean not null,
  trusted boolean not null
);
alter table chess.model_policy enable row level security;
