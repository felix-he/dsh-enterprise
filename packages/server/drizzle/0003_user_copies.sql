CREATE TABLE IF NOT EXISTS "user_copies" ( -- 个人副本（零前置治理，随账号）
	"id" uuid PRIMARY KEY NOT NULL,
	"account_id" uuid NOT NULL REFERENCES accounts(id) ON DELETE CASCADE,
	"copy_id" varchar(64) NOT NULL,
	"source_preset_id" varchar(64) NOT NULL,
	"source_version" varchar(32) NOT NULL,
	"parent_version_id" uuid,
	"display_name" varchar(128),
	"bundle_path" varchar(512) NOT NULL,
	"bundle_sha256" varchar(64) NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "user_copies_account_copy_unique" UNIQUE("account_id","copy_id")
);
