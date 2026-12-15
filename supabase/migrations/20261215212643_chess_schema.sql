CREATE SCHEMA "chess";

CREATE TABLE "chess"."accounts" (
  "id"             uuid          NOT NULL,
  "role"           text          NOT NULL DEFAULT 'guest'::text,
  "monthly_budget" numeric(12,6) NOT NULL DEFAULT 0,
  CONSTRAINT "accounts_monthly_budget_check" CHECK (((monthly_budget >= (0)::numeric) AND (monthly_budget <= (1000)::numeric))),
  CONSTRAINT "accounts_pkey" PRIMARY KEY (id),
  CONSTRAINT "accounts_role_check" CHECK ((role = ANY (ARRAY['guest'::text, 'trusted'::text])))
);

ALTER TABLE "chess"."accounts"
  ENABLE ROW LEVEL SECURITY;

CREATE TABLE "chess"."games" (
  "id"         uuid                     NOT NULL,
  "owner"      uuid                     NOT NULL,
  "snapshot"   jsonb                    NOT NULL,
  "listed"     boolean                  NOT NULL DEFAULT true,
  "created_at" timestamp with time zone NOT NULL DEFAULT now(),
  CONSTRAINT "games_pkey" PRIMARY KEY (id)
);

ALTER TABLE "chess"."games"
  ENABLE ROW LEVEL SECURITY;

CREATE TABLE "chess"."model_policy" (
  "model"   text    NOT NULL,
  "guest"   boolean NOT NULL,
  "trusted" boolean NOT NULL,
  CONSTRAINT "model_policy_pkey" PRIMARY KEY (model)
);

ALTER TABLE "chess"."model_policy"
  ENABLE ROW LEVEL SECURITY;

CREATE TABLE "chess"."usage" (
  "id"         uuid                     NOT NULL,
  "account"    uuid                     NOT NULL,
  "amount"     numeric(12,6)            NOT NULL,
  "paid"       boolean                  NOT NULL,
  "provider"   text                     NOT NULL,
  "created_at" timestamp with time zone NOT NULL DEFAULT now(),
  CONSTRAINT "usage_amount_check" CHECK ((amount >= (0)::numeric)),
  CONSTRAINT "usage_pkey" PRIMARY KEY (id)
);

ALTER TABLE "chess"."usage"
  ENABLE ROW LEVEL SECURITY;

ALTER TABLE "chess"."accounts"
  ADD CONSTRAINT "accounts_id_fkey" FOREIGN KEY (id) REFERENCES auth.users(id) ON DELETE CASCADE;

ALTER TABLE "chess"."games"
  ADD CONSTRAINT "games_owner_fkey" FOREIGN KEY (OWNER) REFERENCES chess.accounts(id) ON DELETE CASCADE;

CREATE INDEX games_listed_recent ON chess.games USING btree (created_at DESC)
  WHERE listed;

CREATE INDEX games_owner_recent ON chess.games USING btree (OWNER, created_at DESC);

CREATE INDEX usage_account_recent ON chess.usage USING btree (account, created_at DESC);

CREATE INDEX usage_recent ON chess.usage USING btree (created_at DESC);
