CREATE TABLE IF NOT EXISTS "telemetry_events" ( -- 产品使用遥测（OTLP/HTTP JSON 接收落库，尽力上报语义）
	"id" uuid PRIMARY KEY NOT NULL,
	"received_at" timestamp with time zone DEFAULT now() NOT NULL,
	"occurred_at" timestamp with time zone, -- logRecord.timeUnixNano 换算（缺失则 null）
	"service_name" varchar(128),
	"service_version" varchar(64),
	"scope_name" varchar(256),
	"severity" varchar(16),
	"body" text, -- logRecord.body.stringValue（事件名/摘要）
	"attributes" jsonb, -- logRecord.attributes 扁平化（device_id/user_id/os_version/app_version/事件字段）
	"raw" jsonb NOT NULL -- 原始 logRecord（排障与字段演进回溯）
);
CREATE INDEX IF NOT EXISTS "telemetry_events_received_at_desc_idx" ON "telemetry_events" ("received_at" DESC);
