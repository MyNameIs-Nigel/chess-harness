create schema if not exists chess;

create table if not exists chess.accounts (
  id uuid primary key references auth.users(id) on delete cascade,
  -- GitHub username, shown to admins only.
  github text,
  -- Premium model allowance in USD per rolling 7 days. Null uses the site default.
  weekly_limit numeric(12,6) check (weekly_limit between 0 and 1000),
  blocked boolean not null default false,
  created_at timestamptz not null default now(),
  seen_at timestamptz not null default now()
);
create index if not exists accounts_seen_recent on chess.accounts(seen_at desc);

create table if not exists chess.games (
  id uuid primary key,
  owner uuid not null references chess.accounts(id) on delete cascade,
  snapshot jsonb not null,
  listed boolean not null default true,
  created_at timestamptz not null default now()
);
create index if not exists games_owner_recent on chess.games(owner, created_at desc);
create index if not exists games_listed_recent on chess.games(created_at desc) where listed;

-- One row per remote model request. Rows of deleted accounts are kept for
-- site-wide budget accounting, with the account replaced by the nil UUID.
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
