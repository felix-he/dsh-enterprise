-- M5 收件与投稿：kb_submissions + 治理 action submission
DO $$ BEGIN
	CREATE TYPE "kb_submission_status" AS ENUM ('pending', 'approved', 'rejected');
EXCEPTION WHEN duplicate_object THEN NULL; END $$;
DO $$ BEGIN
	IF NOT EXISTS (
		SELECT 1 FROM pg_enum e
		JOIN pg_type t ON e.enumtypid = t.oid
		WHERE t.typname = 'kb_governance_action' AND e.enumlabel = 'submission'
	) THEN
		ALTER TYPE "kb_governance_action" ADD VALUE 'submission';
	END IF;
END $$;
CREATE TABLE IF NOT EXISTS "kb_submissions" (
	"id" uuid PRIMARY KEY NOT NULL,
	"vault_id" varchar(64) NOT NULL,
	"account_id" uuid NOT NULL,
	"suggested_title" varchar(128),
	"suggested_path" varchar(512),
	"content_sha256" varchar(64) NOT NULL,
	"content_bytes" integer NOT NULL,
	"storage_key" varchar(256) NOT NULL,
	"status" kb_submission_status NOT NULL DEFAULT 'pending',
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "kb_submissions_storage_key_unique" UNIQUE("storage_key")
);
CREATE INDEX IF NOT EXISTS "kb_submissions_account_created_idx" ON "kb_submissions" ("account_id", "created_at" DESC);
CREATE INDEX IF NOT EXISTS "kb_submissions_vault_status_idx" ON "kb_submissions" ("vault_id", "status");