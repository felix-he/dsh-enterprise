-- 插件市场专项（extensions / extension_versions 两表 + 三枚举；支撑提交登记幂等/审核发布/下架/目录派生可见性）
-- 业务键 = (type, name)：插件 = npm 主包名、技能 = 目录名，两类来源与安装位置不相交（跨 type 可同名）
-- 条目不设 status：目录可见性 = 存在 published 版本（派生查询，无双状态源）
DO $$ BEGIN
	CREATE TYPE "extension_type" AS ENUM ('plugin', 'skill'); -- preset 演进位后续 ALTER ADD VALUE，不预建
EXCEPTION WHEN duplicate_object THEN NULL; END $$;
DO $$ BEGIN
	CREATE TYPE "extension_version_status" AS ENUM ('draft', 'published', 'unpublished');
EXCEPTION WHEN duplicate_object THEN NULL; END $$;
DO $$ BEGIN
	CREATE TYPE "extension_origin" AS ENUM ('original', 'upstream');
EXCEPTION WHEN duplicate_object THEN NULL; END $$;
CREATE TABLE IF NOT EXISTS "extensions" (
	"id" uuid PRIMARY KEY NOT NULL,
	"type" extension_type NOT NULL,
	"name" varchar(214) NOT NULL, -- npm 包名官方上限 214；技能 = kebab-case 目录名
	"display_name" varchar(128),
	"description" varchar(1024),
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL
);
CREATE UNIQUE INDEX IF NOT EXISTS "extensions_type_name_uq" ON "extensions" ("type","name"); -- 同 type 内唯一，跨 type 可同名
CREATE TABLE IF NOT EXISTS "extension_versions" (
	"id" uuid PRIMARY KEY NOT NULL,
	"extension_id" uuid NOT NULL REFERENCES extensions(id), -- 不级联删除：条目不可删，只可下架版本
	"version" varchar(64) NOT NULL, -- 插件 = package.json version；技能 = 服务端自增序号字符串（应用层生成，唯一索引兜底并发）
	"status" extension_version_status DEFAULT 'draft' NOT NULL, -- 技能「提交即发布」由服务端显式写 published 覆盖默认
	"sha256" varchar(64) NOT NULL, -- 条目 tar 内容 hash——提交幂等判定键
	"bundle_path" varchar(512) NOT NULL, -- tar 落盘路径相对 DATA_DIR（preset_versions.bundle_path 同构）
	"bundle_size" integer NOT NULL,
	"origin" extension_origin NOT NULL,
	"upstream_repo" varchar(512), -- upstream 时必填（CHECK 保证——追溯有真实处置价值）
	"upstream_version" varchar(64), -- 上游版本，技能可空
	"license" varchar(128), -- 建议填写，缺失时审核界面标注，不阻塞
	"sibling_packages" jsonb, -- 插件家族关联包名数组（multipart 元数据承载）；技能恒 null
	"submitted_by" uuid NOT NULL, -- 提交者归属（实名归因）——不设 FK：归属记录不随账号删除
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "extension_versions_origin_repo_check" CHECK ("origin" = 'original' OR "upstream_repo" IS NOT NULL)
);
CREATE UNIQUE INDEX IF NOT EXISTS "extension_versions_extension_version_uq" ON "extension_versions" ("extension_id","version"); -- 版本链唯一（幂等三分支判定基础）
