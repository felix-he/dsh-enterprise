CREATE TYPE "model_provider_kind" AS ENUM ('catalog', 'custom');

CREATE TABLE "model_deepseek_api_key" (
	"id" varchar(16) PRIMARY KEY DEFAULT 'default' NOT NULL,
	"api_key" text,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL
);

CREATE TABLE "model_saved_providers" (
	"id" uuid PRIMARY KEY NOT NULL,
	"provider_id" varchar(64) NOT NULL,
	"kind" "model_provider_kind" NOT NULL,
	"display_name" varchar(256) NOT NULL,
	"protocol" varchar(32) NOT NULL,
	"base_url" varchar(2048) NOT NULL,
	"api_key_env" varchar(128) NOT NULL,
	"api_key" text,
	"models" jsonb NOT NULL,
	"reasoning_efforts" jsonb,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL
);

CREATE UNIQUE INDEX "model_saved_providers_provider_id_unique" ON "model_saved_providers" ("provider_id");
