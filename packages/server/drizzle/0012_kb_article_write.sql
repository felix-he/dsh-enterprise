-- M4 按篇写入：正文快照元数据 + 治理审计（与 kb_audit_events 分域）
DO $$ BEGIN
	CREATE TYPE "kb_snapshot_reason" AS ENUM ('overwrite', 'delete');
EXCEPTION WHEN duplicate_object THEN NULL; END $$;
DO $$ BEGIN
	CREATE TYPE "kb_governance_action" AS ENUM (
		'doc_create', 'doc_overwrite', 'doc_delete', 'doc_restore', 'asset_put', 'asset_delete'
	);
EXCEPTION WHEN duplicate_object THEN NULL; END $$;
CREATE TABLE IF NOT EXISTS "kb_content_snapshots" (
	"id" uuid PRIMARY KEY NOT NULL,
	"vault_id" varchar(64) NOT NULL,
	"target_path" varchar(512) NOT NULL,
	"reason" kb_snapshot_reason NOT NULL,
	"content_sha256" varchar(64) NOT NULL,
	"content_bytes" integer NOT NULL,
	"storage_key" varchar(256) NOT NULL,
	"created_by" uuid NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "kb_content_snapshots_storage_key_unique" UNIQUE("storage_key")
);
CREATE INDEX IF NOT EXISTS "kb_content_snapshots_vault_path_idx" ON "kb_content_snapshots" ("vault_id", "target_path");
CREATE TABLE IF NOT EXISTS "kb_governance_events" (
	"id" uuid PRIMARY KEY NOT NULL,
	"occurred_at" timestamp with time zone DEFAULT now() NOT NULL,
	"account_id" uuid NOT NULL,
	"vault_id" varchar(64) NOT NULL,
	"action" kb_governance_action NOT NULL,
	"target_path" varchar(512),
	"target_sha256" varchar(64),
	"target_bytes" integer
);
CREATE INDEX IF NOT EXISTS "kb_governance_events_occurred_at_desc_idx" ON "kb_governance_events" ("occurred_at" DESC);