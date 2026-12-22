-- 专家发包链路（发布专家 + 账号提交通道 + 沉淀激活）
-- preset_versions.submitted_by：提交者归属（账号通道 = 提交账号；机器通道为空）——审核工作流溯源；
--   不设 FK：归属为审计性记录，不随账号删除联动（kb_audit_events 同纪律）
-- submit_credentials：ENTERPRISE_SUBMIT 短期提交凭据（kb_credentials 同构：token 只存哈希、TTL、可撤销）
ALTER TABLE "preset_versions" ADD COLUMN IF NOT EXISTS "submitted_by" uuid;
CREATE TABLE IF NOT EXISTS "submit_credentials" (
	"id" uuid PRIMARY KEY NOT NULL,
	"account_id" uuid NOT NULL REFERENCES accounts(id) ON DELETE CASCADE,
	"token_hash" varchar(64) NOT NULL UNIQUE,
	"scope" varchar(32) DEFAULT 'preset:submit' NOT NULL, -- 恒 preset:submit（不含 publish：提交恒 draft）
	"expires_at" timestamp with time zone NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"revoked_at" timestamp with time zone
);
CREATE INDEX IF NOT EXISTS "submit_credentials_account_idx" ON "submit_credentials" ("account_id");
