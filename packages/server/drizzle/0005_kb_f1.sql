-- KB 服务端只读消费链（vault 注册 / 授权 / KCT / 访问审计）
DO $$ BEGIN
	CREATE TYPE "kb_audit_action" AS ENUM ('list', 'read', 'search', 'asset', 'denied');
EXCEPTION WHEN duplicate_object THEN NULL; END $$;
CREATE TABLE IF NOT EXISTS "kb_vaults" (
	"id" uuid PRIMARY KEY NOT NULL,
	"vault_id" varchar(64) NOT NULL UNIQUE,
	"display_name" varchar(128) NOT NULL,
	"doc_count" integer DEFAULT 0 NOT NULL,
	"asset_count" integer DEFAULT 0 NOT NULL,
	"indexed_at" timestamp with time zone,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL
);
CREATE TABLE IF NOT EXISTS "kb_grants" (
	"id" uuid PRIMARY KEY NOT NULL,
	"vault_id" varchar(64) NOT NULL REFERENCES kb_vaults(vault_id),
	"account_id" uuid NOT NULL REFERENCES accounts(id) ON DELETE CASCADE,
	"granted_by" uuid,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "kb_grants_vault_account_unique" UNIQUE("vault_id","account_id")
);
CREATE TABLE IF NOT EXISTS "kb_credentials" (
	"id" uuid PRIMARY KEY NOT NULL,
	"account_id" uuid NOT NULL REFERENCES accounts(id) ON DELETE CASCADE,
	"token_hash" varchar(64) NOT NULL UNIQUE,
	"scope" varchar(32) DEFAULT 'kb:read' NOT NULL,
	"vault_snapshot" jsonb NOT NULL,
	"expires_at" timestamp with time zone NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"revoked_at" timestamp with time zone
);
CREATE INDEX IF NOT EXISTS "kb_credentials_account_idx" ON "kb_credentials" ("account_id");
CREATE TABLE IF NOT EXISTS "kb_audit_events" (
	"id" uuid PRIMARY KEY NOT NULL,
	"occurred_at" timestamp with time zone DEFAULT now() NOT NULL,
	"account_id" uuid NOT NULL,
	"kct_id" uuid,
	"vault_id" varchar(64),
	"action" kb_audit_action NOT NULL,
	"target_path" varchar(512),
	"target_sha256" varchar(64),
	"target_bytes" integer,
	"query" varchar(256),
	"session_id" varchar(128)
);
CREATE INDEX IF NOT EXISTS "kb_audit_events_occurred_at_desc_idx" ON "kb_audit_events" ("occurred_at" DESC);
