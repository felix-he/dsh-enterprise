ALTER TABLE "presets" ADD COLUMN "author_grant_applied" boolean DEFAULT false NOT NULL;

CREATE TABLE "preset_grants" (
	"preset_id" varchar(64) NOT NULL REFERENCES "presets"("preset_id") ON DELETE CASCADE,
	"account_id" uuid NOT NULL REFERENCES "accounts"("id") ON DELETE CASCADE,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	PRIMARY KEY ("preset_id", "account_id")
);

INSERT INTO "preset_grants" ("preset_id", "account_id")
SELECT authors.preset_id, authors.submitted_by
FROM (
	SELECT DISTINCT ON (preset_id) preset_id, submitted_by
	FROM "preset_versions"
	WHERE submitted_by IS NOT NULL
	ORDER BY preset_id, created_at ASC
) authors
INNER JOIN "accounts" ON "accounts"."id" = authors.submitted_by
ON CONFLICT DO NOTHING;

UPDATE "presets"
SET "author_grant_applied" = true
WHERE "preset_id" IN (SELECT "preset_id" FROM "preset_grants");
