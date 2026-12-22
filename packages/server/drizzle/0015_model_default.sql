CREATE TABLE "model_default_model" (
	"id" varchar(16) PRIMARY KEY DEFAULT 'default' NOT NULL,
	"provider" varchar(64) NOT NULL,
	"model" varchar(256) NOT NULL,
	"reasoning_effort" varchar(64) NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL
);