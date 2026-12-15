ALTER TABLE "chess"."accounts"
  DROP CONSTRAINT "accounts_monthly_budget_check";

ALTER TABLE "chess"."accounts"
  DROP CONSTRAINT "accounts_role_check";

ALTER TABLE "chess"."accounts"
  DROP COLUMN "monthly_budget";

ALTER TABLE "chess"."accounts"
  DROP COLUMN "role";

DROP TABLE "chess"."model_policy";

ALTER TABLE "chess"."accounts"
  ADD COLUMN "github" text;

ALTER TABLE "chess"."accounts"
  ADD COLUMN "weekly_limit" numeric(12,6);

ALTER TABLE "chess"."accounts"
  ADD COLUMN "blocked" boolean NOT NULL DEFAULT false;

ALTER TABLE "chess"."accounts"
  ADD COLUMN "created_at" timestamp WITH time zone NOT NULL DEFAULT now();

ALTER TABLE "chess"."accounts"
  ADD COLUMN "seen_at" timestamp WITH time zone NOT NULL DEFAULT now();

ALTER TABLE "chess"."accounts"
  ADD CONSTRAINT "accounts_weekly_limit_check" CHECK (((weekly_limit >= (0)::numeric) AND (weekly_limit <= (1000)::numeric)));

CREATE INDEX accounts_seen_recent ON chess.accounts USING btree (seen_at DESC);
