-- M6 投稿审核合入：审核元数据 + 治理 action
ALTER TABLE "kb_submissions" ADD COLUMN IF NOT EXISTS "reviewed_by" uuid;
ALTER TABLE "kb_submissions" ADD COLUMN IF NOT EXISTS "reviewed_at" timestamp with time zone;
ALTER TABLE "kb_submissions" ADD COLUMN IF NOT EXISTS "resolved_path" varchar(512);
DO $$ BEGIN
	IF NOT EXISTS (
		SELECT 1 FROM pg_enum e
		JOIN pg_type t ON e.enumtypid = t.oid
		WHERE t.typname = 'kb_governance_action' AND e.enumlabel = 'submission_approve'
	) THEN
		ALTER TYPE "kb_governance_action" ADD VALUE 'submission_approve';
	END IF;
END $$;
DO $$ BEGIN
	IF NOT EXISTS (
		SELECT 1 FROM pg_enum e
		JOIN pg_type t ON e.enumtypid = t.oid
		WHERE t.typname = 'kb_governance_action' AND e.enumlabel = 'submission_reject'
	) THEN
		ALTER TYPE "kb_governance_action" ADD VALUE 'submission_reject';
	END IF;
END $$;