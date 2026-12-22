-- 桌面安装包管理专项（desktop_packages 表；支撑 feed 登记驱动渲染与 dogfood 存量收编）
-- desktop_packages：版本化登记（不与 artifacts 合表）——双消费：current 行渲染 feed 升级通道 + 企业包封装原料
DO $$ BEGIN
	CREATE TYPE "desktop_package_source" AS ENUM ('official-auto', 'manual-upload');
EXCEPTION WHEN duplicate_object THEN NULL; END $$;
DO $$ BEGIN
	CREATE TYPE "desktop_package_status" AS ENUM ('downloading', 'pending', 'published', 'failed');
EXCEPTION WHEN duplicate_object THEN NULL; END $$;
CREATE TABLE IF NOT EXISTS "desktop_packages" (
	"id" uuid PRIMARY KEY NOT NULL,
	"version" varchar(32) NOT NULL,
	"platform" varchar(16) DEFAULT 'win-x64' NOT NULL, -- 仅 win-x64，varchar 预留多平台
	"source" desktop_package_source NOT NULL,
	"status" desktop_package_status DEFAULT 'pending' NOT NULL, -- 状态机：downloading → pending → published；failed 可重试
	"exe_path" varchar(512) NOT NULL, -- 官方 exe 相对 DATA_DIR（desktop-packages/<platform>/<version>/）
	"exe_sha512" varchar(128) NOT NULL, -- base64 形态（官方 feed 语义，约 88 字符）
	"exe_size" integer NOT NULL,
	"yml_data" jsonb NOT NULL, -- nightly.yml 渲染源：files[].url（相对文件名）/sha512/size、channel、publisherName、releaseDate 等
	"is_current" boolean DEFAULT false NOT NULL, -- current 指针与 status 分离（published 可多版本，每平台至多一个 current）
	"revision" integer, -- 企业封装修订号（同版本重新封装递增，企业包封装写入）
	"enterprise_manifest" jsonb, -- 企业包组成清单
	"branding_snapshot" jsonb, -- 烙配置快照（server 地址、DSH_HOME 骨架、版本锚）
	"enterprise_path" varchar(512), -- 企业包产物相对 DATA_DIR
	"enterprise_sha512" varchar(128),
	"enterprise_size" integer,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL
);
CREATE UNIQUE INDEX IF NOT EXISTS "desktop_packages_version_platform_uq" ON "desktop_packages" ("version","platform"); -- 版本+平台唯一
CREATE UNIQUE INDEX IF NOT EXISTS "desktop_packages_current_uq" ON "desktop_packages" ("platform") WHERE "is_current"; -- 每平台至多一个 current（发布/回退 = 指针换指）
