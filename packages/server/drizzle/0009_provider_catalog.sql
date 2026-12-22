DROP TABLE IF EXISTS "provider_catalog";
CREATE TABLE "provider_catalog" (
	"id" uuid PRIMARY KEY NOT NULL,
	"provider_id" varchar(64) NOT NULL UNIQUE,
	"display_name" varchar(256) NOT NULL,
	"endpoints" jsonb NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL
);
