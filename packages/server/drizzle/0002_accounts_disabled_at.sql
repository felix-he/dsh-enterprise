ALTER TABLE "accounts" ADD COLUMN IF NOT EXISTS "disabled_at" timestamp with time zone; -- 账号禁用/启用（null = 启用）
