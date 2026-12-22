/**
 * @file 控制面表结构
 * @desc DB 基线：账号/会话/母机/preset/preset 版本/发行版本/个人副本/配置/遥测/
 *   KB（vault/授权/KCT/审计）/ENTERPRISE_SUBMIT 凭据/桌面安装包/插件市场/预设提供商目录/模型配置。
 *   纪律：主键 uuid(v7 应用层生成)；时间列 timestamptz；枚举 pgEnum；
 *   外部输入 varchar(n)（与 typebox schema 同长）。
 * @author felix-he
 */
import { sql } from 'drizzle-orm';
import {
  boolean,
  check,
  integer,
  jsonb,
  pgEnum,
  pgTable,
  text,
  timestamp,
  primaryKey,
  uniqueIndex,
  uuid,
  varchar,
} from 'drizzle-orm/pg-core';
export const accountRole = pgEnum('account_role', ['admin', 'user']);
export const presetStatus = pgEnum('preset_status', ['draft', 'published', 'disabled']);
export const presetVersionStatus = pgEnum('preset_version_status', ['draft', 'published']);
export const artifactStatus = pgEnum('artifact_status', ['registered', 'withdrawn']);

export const accounts = pgTable('accounts', {
  id: uuid('id').primaryKey(),
  username: varchar('username', { length: 64 }).notNull().unique(),
  passwordHash: varchar('password_hash', { length: 256 }).notNull(),
  displayName: varchar('display_name', { length: 128 }),
  role: accountRole('role').notNull().default('user'),
  // 禁用时间（null = 启用）：禁用即拒绝登录 + 现有会话立即失效
  disabledAt: timestamp('disabled_at', { withTimezone: true }),
  createdAt: timestamp('created_at', { withTimezone: true }).notNull().defaultNow(),
  updatedAt: timestamp('updated_at', { withTimezone: true }).notNull().defaultNow(),
});

export const sessions = pgTable('sessions', {
  id: uuid('id').primaryKey(),
  accountId: uuid('account_id')
    .notNull()
    .references(() => accounts.id),
  // opaque token 的 sha256（凭据纪律：凭据只存哈希）
  tokenHash: varchar('token_hash', { length: 64 }).notNull().unique(),
  expiresAt: timestamp('expires_at', { withTimezone: true }).notNull(),
  createdAt: timestamp('created_at', { withTimezone: true }).notNull().defaultNow(),
  revokedAt: timestamp('revoked_at', { withTimezone: true }),
});

export const machines = pgTable('machines', {
  id: uuid('id').primaryKey(),
  name: varchar('name', { length: 128 }).notNull(),
  // 母机 api token 的 sha256（一次性明文发放）
  apiTokenHash: varchar('api_token_hash', { length: 64 }).notNull().unique(),
  createdAt: timestamp('created_at', { withTimezone: true }).notNull().defaultNow(),
  lastSeenAt: timestamp('last_seen_at', { withTimezone: true }),
});

export const presets = pgTable('presets', {
  id: uuid('id').primaryKey(),
  // 对外业务标识（如 obsidian-knowledge），API 路径与权益清单引用此键
  presetId: varchar('preset_id', { length: 64 }).notNull().unique(),
  displayName: varchar('display_name', { length: 128 }).notNull(),
  status: presetStatus('status').notNull().default('draft'),
  /** 作者默认授权已落过一次；之后发布不再自动加回，管理员收回保持有效 */
  authorGrantApplied: boolean('author_grant_applied').notNull().default(false),
  createdAt: timestamp('created_at', { withTimezone: true }).notNull().defaultNow(),
  updatedAt: timestamp('updated_at', { withTimezone: true }).notNull().defaultNow(),
});

/** 已发布专家的账号授权。无行即不可见，包括作者被收回之后 */
export const presetGrants = pgTable(
  'preset_grants',
  {
    presetId: varchar('preset_id', { length: 64 })
      .notNull()
      .references(() => presets.presetId, { onDelete: 'cascade' }),
    accountId: uuid('account_id')
      .notNull()
      .references(() => accounts.id, { onDelete: 'cascade' }),
    createdAt: timestamp('created_at', { withTimezone: true }).notNull().defaultNow(),
  },
  (t) => [primaryKey({ columns: [t.presetId, t.accountId] })],
);

export const presetVersions = pgTable(
  'preset_versions',
  {
    id: uuid('id').primaryKey(),
    // 业务键外键（稳定自然键，避免双层间接）
    presetId: varchar('preset_id', { length: 64 })
      .notNull()
      .references(() => presets.presetId),
    version: varchar('version', { length: 32 }).notNull(),
    // 谱系（parent_version_id）
    parentVersionId: uuid('parent_version_id'),
    status: presetVersionStatus('status').notNull().default('draft'),
    patchYaml: text('patch_yaml').notNull(),
    bundleSha256: varchar('bundle_sha256', { length: 64 }).notNull(),
    bundleSize: integer('bundle_size').notNull(),
    bundlePath: varchar('bundle_path', { length: 512 }).notNull(),
    // 提交者归属（账号通道 = 提交账号 id；机器通道为空）——审核工作流溯源；不设 FK（归属记录不随账号删除）
    submittedBy: uuid('submitted_by'),
    createdAt: timestamp('created_at', { withTimezone: true }).notNull().defaultNow(),
  },
  (t) => [uniqueIndex('preset_versions_preset_version_uq').on(t.presetId, t.version)],
);

export const artifacts = pgTable('artifacts', {
  id: uuid('id').primaryKey(),
  artifactId: varchar('artifact_id', { length: 64 }).notNull(),
  version: varchar('version', { length: 32 }).notNull(),
  manifestSha256: varchar('manifest_sha256', { length: 64 }).notNull(),
  bundlePath: varchar('bundle_path', { length: 512 }).notNull(),
  status: artifactStatus('status').notNull().default('registered'),
  createdAt: timestamp('created_at', { withTimezone: true }).notNull().defaultNow(),
});

/**
 * 个人副本（用户副本零前置治理——不审核不审计，随账号）
 * copyId 业务键 = copy-<sourcePresetId>；(accountId, copyId) 唯一 =
 * 一个用户对一个源 preset 恒一份（幂等覆盖）
 */
export const userCopies = pgTable(
  'user_copies',
  {
    id: uuid('id').primaryKey(),
    accountId: uuid('account_id')
      .notNull()
      .references(() => accounts.id, { onDelete: 'cascade' }),
    copyId: varchar('copy_id', { length: 64 }).notNull(),
    sourcePresetId: varchar('source_preset_id', { length: 64 }).notNull(),
    sourceVersion: varchar('source_version', { length: 32 }).notNull(),
    parentVersionId: uuid('parent_version_id'), // 源 presetVersions.id（沉淀谱系）
    displayName: varchar('display_name', { length: 128 }),
    bundlePath: varchar('bundle_path', { length: 512 }).notNull(), // 副本 tar 相对 DATA_DIR
    bundleSha256: varchar('bundle_sha256', { length: 64 }).notNull(),
    createdAt: timestamp('created_at', { withTimezone: true }).notNull().defaultNow(),
  },
  (t) => [uniqueIndex('user_copies_account_copy_unique').on(t.accountId, t.copyId)],
);

export const settings = pgTable('settings', {
  key: varchar('key', { length: 128 }).primaryKey(),
  value: text('value').notNull(),
  updatedAt: timestamp('updated_at', { withTimezone: true }).notNull().defaultNow(),
});

/** 预设提供商目录：一行一个提供商，端点组存在 endpoints */
export const providerCatalog = pgTable('provider_catalog', {
  id: uuid('id').primaryKey(),
  providerId: varchar('provider_id', { length: 64 }).notNull().unique(),
  displayName: varchar('display_name', { length: 256 }).notNull(),
  endpoints: jsonb('endpoints').notNull(),
  createdAt: timestamp('created_at', { withTimezone: true }).notNull().defaultNow(),
  updatedAt: timestamp('updated_at', { withTimezone: true }).notNull().defaultNow(),
});

export const modelProviderKind = pgEnum('model_provider_kind', ['catalog', 'custom']);

/** 企业官方 DeepSeek 密钥：单行真源（id 固定 default）；行存在则不再读 settings 回落 */
export const modelDeepseekApiKey = pgTable('model_deepseek_api_key', {
  id: varchar('id', { length: 16 }).primaryKey().default('default'),
  apiKey: text('api_key'),
  updatedAt: timestamp('updated_at', { withTimezone: true }).notNull().defaultNow(),
});

/** 已保存模型提供商：每行一条；models / reasoning_efforts 为 JSON 列 */
export const modelSavedProviders = pgTable('model_saved_providers', {
  id: uuid('id').primaryKey(),
  providerId: varchar('provider_id', { length: 64 }).notNull().unique(),
  kind: modelProviderKind('kind').notNull(),
  displayName: varchar('display_name', { length: 256 }).notNull(),
  protocol: varchar('protocol', { length: 32 }).notNull(),
  baseUrl: varchar('base_url', { length: 2048 }).notNull(),
  apiKeyEnv: varchar('api_key_env', { length: 128 }).notNull(),
  apiKey: text('api_key'),
  models: jsonb('models').notNull(),
  reasoningEfforts: jsonb('reasoning_efforts'),
  createdAt: timestamp('created_at', { withTimezone: true }).notNull().defaultNow(),
  updatedAt: timestamp('updated_at', { withTimezone: true }).notNull().defaultNow(),
});

/** 治理端默认模型：单行（id 固定 default） */
export const modelDefaultModel = pgTable('model_default_model', {
  id: varchar('id', { length: 16 }).primaryKey().default('default'),
  provider: varchar('provider', { length: 64 }).notNull(),
  model: varchar('model', { length: 256 }).notNull(),
  reasoningEffort: varchar('reasoning_effort', { length: 64 }).notNull(),
  updatedAt: timestamp('updated_at', { withTimezone: true }).notNull().defaultNow(),
});

/**
 * 产品使用遥测（OTLP/HTTP JSON 接收落库；信任模型显式接受——尽力上报，无投递保证）
 */
export const telemetryEvents = pgTable('telemetry_events', {
  id: uuid('id').primaryKey(),
  receivedAt: timestamp('received_at', { withTimezone: true }).notNull().defaultNow(),
  occurredAt: timestamp('occurred_at', { withTimezone: true }),
  serviceName: varchar('service_name', { length: 128 }),
  serviceVersion: varchar('service_version', { length: 64 }),
  scopeName: varchar('scope_name', { length: 256 }),
  severity: varchar('severity', { length: 16 }),
  body: text('body'),
  attributes: jsonb('attributes'),
  raw: jsonb('raw').notNull(),
});

/**
 * KB 专项只读消费链：vault 注册 / 用户×vault 授权 / KCT 短期凭据 / 访问审计
 */
export const kbAuditAction = pgEnum('kb_audit_action', [
  'list',
  'read',
  'search',
  'asset',
  'denied',
]);

export const kbVaults = pgTable('kb_vaults', {
  id: uuid('id').primaryKey(),
  // 对外业务键（如 work-kb），API 路径引用此键
  vaultId: varchar('vault_id', { length: 64 }).notNull().unique(),
  displayName: varchar('display_name', { length: 128 }).notNull(),
  docCount: integer('doc_count').notNull().default(0),
  assetCount: integer('asset_count').notNull().default(0),
  indexedAt: timestamp('indexed_at', { withTimezone: true }),
  createdAt: timestamp('created_at', { withTimezone: true }).notNull().defaultNow(),
  updatedAt: timestamp('updated_at', { withTimezone: true }).notNull().defaultNow(),
});

export const kbGrants = pgTable(
  'kb_grants',
  {
    id: uuid('id').primaryKey(),
    // 业务键外键（稳定自然键，presetVersions 同构）
    vaultId: varchar('vault_id', { length: 64 })
      .notNull()
      .references(() => kbVaults.vaultId),
    accountId: uuid('account_id')
      .notNull()
      .references(() => accounts.id, { onDelete: 'cascade' }),
    grantedBy: uuid('granted_by'),
    canWrite: boolean('can_write').notNull().default(false),
    createdAt: timestamp('created_at', { withTimezone: true }).notNull().defaultNow(),
    // 全量替换授权时刷新（驱动 entitlement revision）
    updatedAt: timestamp('updated_at', { withTimezone: true }).notNull().defaultNow(),
  },
  (t) => [uniqueIndex('kb_grants_vault_account_unique').on(t.vaultId, t.accountId)],
);

export const kbCredentials = pgTable('kb_credentials', {
  id: uuid('id').primaryKey(),
  accountId: uuid('account_id')
    .notNull()
    .references(() => accounts.id, { onDelete: 'cascade' }),
  // KCT opaque token 的 sha256（凭据纪律：只存哈希；明文仅铸造时返回一次）
  tokenHash: varchar('token_hash', { length: 64 }).notNull().unique(),
  scope: varchar('scope', { length: 32 }).notNull().default('kb:read'),
  // 铸造时点授权快照 [{vaultId, displayName}]（短期凭据下发通道语义：重换取即刷新，偏差窗口 ≤ TTL）
  vaultSnapshot: jsonb('vault_snapshot').notNull(),
  expiresAt: timestamp('expires_at', { withTimezone: true }).notNull(),
  createdAt: timestamp('created_at', { withTimezone: true }).notNull().defaultNow(),
  revokedAt: timestamp('revoked_at', { withTimezone: true }),
});

/**
 * 专家发包链路：ENTERPRISE_SUBMIT 短期提交凭据（与 kb_credentials 同构——opaque token 只存哈希、
 * TTL、可撤销；scope 恒 preset:submit，不含 publish：提交恒 draft，publish 留在治理端 admin 工作流）
 */
export const submitCredentials = pgTable('submit_credentials', {
  id: uuid('id').primaryKey(),
  accountId: uuid('account_id')
    .notNull()
    .references(() => accounts.id, { onDelete: 'cascade' }),
  tokenHash: varchar('token_hash', { length: 64 }).notNull().unique(),
  scope: varchar('scope', { length: 32 }).notNull().default('preset:submit'),
  expiresAt: timestamp('expires_at', { withTimezone: true }).notNull(),
  createdAt: timestamp('created_at', { withTimezone: true }).notNull().defaultNow(),
  revokedAt: timestamp('revoked_at', { withTimezone: true }),
});

/**
 * 访问审计（hash/长度/会话 ID，不复制正文）
 * account_id 不设 FK：审计不可变，不随账号删除
 */
export const kbAuditEvents = pgTable('kb_audit_events', {
  id: uuid('id').primaryKey(),
  occurredAt: timestamp('occurred_at', { withTimezone: true }).notNull().defaultNow(),
  accountId: uuid('account_id').notNull(),
  kctId: uuid('kct_id'),
  vaultId: varchar('vault_id', { length: 64 }),
  action: kbAuditAction('action').notNull(),
  targetPath: varchar('target_path', { length: 512 }),
  targetSha256: varchar('target_sha256', { length: 64 }),
  targetBytes: integer('target_bytes'),
  // 仅 search 动作：检索词（用户输入元数据，非正文）
  query: varchar('query', { length: 256 }),
  // x-dsh-session-id 透传（可空）
  sessionId: varchar('session_id', { length: 128 }),
});

export const kbSnapshotReason = pgEnum('kb_snapshot_reason', ['overwrite', 'delete']);

export const kbGovernanceAction = pgEnum('kb_governance_action', [
  'doc_create',
  'doc_overwrite',
  'doc_delete',
  'doc_restore',
  'asset_put',
  'asset_delete',
  'submission',
  'submission_approve',
  'submission_reject',
]);

export const kbSubmissionStatus = pgEnum('kb_submission_status', [
  'pending',
  'approved',
  'rejected',
]);

/** 正文快照元数据（字节在 DATA_DIR/kb-revisions，正式库目录外） */
export const kbContentSnapshots = pgTable(
  'kb_content_snapshots',
  {
    id: uuid('id').primaryKey(),
    vaultId: varchar('vault_id', { length: 64 }).notNull(),
    targetPath: varchar('target_path', { length: 512 }).notNull(),
    reason: kbSnapshotReason('reason').notNull(),
    contentSha256: varchar('content_sha256', { length: 64 }).notNull(),
    contentBytes: integer('content_bytes').notNull(),
    storageKey: varchar('storage_key', { length: 256 }).notNull(),
    createdBy: uuid('created_by').notNull(),
    createdAt: timestamp('created_at', { withTimezone: true }).notNull().defaultNow(),
  },
  (t) => [uniqueIndex('kb_content_snapshots_storage_key_unique').on(t.storageKey)],
);

/** 投稿收件元数据（正文在 DATA_DIR/kb-inbox，正式库外） */
export const kbSubmissions = pgTable(
  'kb_submissions',
  {
    id: uuid('id').primaryKey(),
    vaultId: varchar('vault_id', { length: 64 }).notNull(),
    accountId: uuid('account_id').notNull(),
    suggestedTitle: varchar('suggested_title', { length: 128 }),
    suggestedPath: varchar('suggested_path', { length: 512 }),
    contentSha256: varchar('content_sha256', { length: 64 }).notNull(),
    contentBytes: integer('content_bytes').notNull(),
    storageKey: varchar('storage_key', { length: 256 }).notNull(),
    status: kbSubmissionStatus('status').notNull().default('pending'),
    reviewedBy: uuid('reviewed_by'),
    reviewedAt: timestamp('reviewed_at', { withTimezone: true }),
    resolvedPath: varchar('resolved_path', { length: 512 }),
    createdAt: timestamp('created_at', { withTimezone: true }).notNull().defaultNow(),
  },
  (t) => [uniqueIndex('kb_submissions_storage_key_unique').on(t.storageKey)],
);

/** 治理写审计（投稿/合入/按篇写；无正文，与 kb_audit_events 分域） */
export const kbGovernanceEvents = pgTable('kb_governance_events', {
  id: uuid('id').primaryKey(),
  occurredAt: timestamp('occurred_at', { withTimezone: true }).notNull().defaultNow(),
  accountId: uuid('account_id').notNull(),
  vaultId: varchar('vault_id', { length: 64 }).notNull(),
  action: kbGovernanceAction('action').notNull(),
  targetPath: varchar('target_path', { length: 512 }),
  targetSha256: varchar('target_sha256', { length: 64 }),
  targetBytes: integer('target_bytes'),
});

/**
 * 桌面安装包管理（企业包封装 / 发布 / feed 登记驱动 / 匿名 permalink / dogfood 存量收编）：
 * 版本化登记，不与 artifacts 合表
 * 双消费语义：登记行 = feed 升级通道（current 行渲染 stable.yml + exe 流式响应）+ 企业包封装原料
 * 状态机：downloading（自动下载中）→ pending（待发布）→ published（已发布，可多版本共存）；
 * failed = 下载/校验失败可重试
 * current 指针与 status 分离：is_current 每平台至多一个 true（partial unique index），
 * 发布/回退 = 指针换指
 */
export const desktopPackageSource = pgEnum('desktop_package_source', [
  'official-auto',
  'manual-upload',
]);
export const desktopPackageStatus = pgEnum('desktop_package_status', [
  'downloading',
  'pending',
  'published',
  'failed',
]);

export const desktopPackages = pgTable(
  'desktop_packages',
  {
    id: uuid('id').primaryKey(),
    version: varchar('version', { length: 32 }).notNull(),
    platform: varchar('platform', { length: 16 }).notNull().default('win-x64'), // 仅 win-x64，varchar 预留多平台
    source: desktopPackageSource('source').notNull(),
    status: desktopPackageStatus('status').notNull().default('pending'),
    // 官方 exe 登记（存储路径相对 DATA_DIR，desktop-packages/<platform>/<version>/ 下）
    exePath: varchar('exe_path', { length: 512 }).notNull(),
    exeSha512: varchar('exe_sha512', { length: 128 }).notNull(), // base64 形态（官方 feed 语义，约 88 字符）
    exeSize: integer('exe_size').notNull(),
    // 清单渲染源（feed 登记驱动）：files[].url 相对文件名/sha512/size、channel、publisherName、releaseDate 等原结构
    ymlData: jsonb('yml_data').notNull(),
    isCurrent: boolean('is_current').notNull().default(false), // current 指针（驱动 feed 与 permalink）
    // 企业包元数据（封装编排写入；null = 未封装）
    revision: integer('revision'), // 企业封装修订号（同版本重新封装递增；对升级器 version = 官方桌面版本）
    enterpriseManifest: jsonb('enterprise_manifest'), // 组成清单
    brandingSnapshot: jsonb('branding_snapshot'), // 烙配置快照（server 地址、DSH_HOME 骨架、版本锚）
    enterprisePath: varchar('enterprise_path', { length: 512 }), // 企业包产物相对 DATA_DIR
    enterpriseSha512: varchar('enterprise_sha512', { length: 128 }),
    enterpriseSize: integer('enterprise_size'),
    createdAt: timestamp('created_at', { withTimezone: true }).notNull().defaultNow(),
    updatedAt: timestamp('updated_at', { withTimezone: true }).notNull().defaultNow(),
  },
  (t) => [
    uniqueIndex('desktop_packages_version_platform_uq').on(t.version, t.platform),
    uniqueIndex('desktop_packages_current_uq')
      .on(t.platform)
      .where(sql`is_current`),
  ],
);

/**
 * 插件市场专项（扩展资源域：第三方插件 + 独立技能统一模型；版本链支撑提交幂等/审核发布/下架）
 * 业务键 = (type, name)：插件 = npm 主包名、技能 = 目录名，两类来源与安装位置不相交（跨 type 可同名）
 * 条目不设 status：目录可见性 = 存在 published 版本（派生查询，无双状态源）
 */
export const extensionType = pgEnum('extension_type', ['plugin', 'skill']); // preset 演进位后续 ALTER ADD VALUE，不预建
export const extensionVersionStatus = pgEnum('extension_version_status', [
  'draft',
  'published',
  'unpublished',
]);
export const extensionOrigin = pgEnum('extension_origin', ['original', 'upstream']);

export const extensions = pgTable(
  'extensions',
  {
    id: uuid('id').primaryKey(),
    type: extensionType('type').notNull(),
    name: varchar('name', { length: 214 }).notNull(), // npm 包名官方上限 214；技能 = kebab-case 目录名
    displayName: varchar('display_name', { length: 128 }),
    description: varchar('description', { length: 1024 }),
    createdAt: timestamp('created_at', { withTimezone: true }).notNull().defaultNow(),
    updatedAt: timestamp('updated_at', { withTimezone: true }).notNull().defaultNow(),
  },
  (t) => [uniqueIndex('extensions_type_name_uq').on(t.type, t.name)],
);

export const extensionVersions = pgTable(
  'extension_versions',
  {
    id: uuid('id').primaryKey(),
    extensionId: uuid('extension_id')
      .notNull()
      .references(() => extensions.id), // 不级联删除：治理路由显式删除版本并收集待清理的 tar 路径
    version: varchar('version', { length: 64 }).notNull(), // 插件 = package.json version；技能 = 服务端自增序号字符串（应用层生成，唯一索引兜底并发）
    status: extensionVersionStatus('status').notNull().default('draft'), // 技能「提交即发布」由服务端显式写 published 覆盖默认
    sha256: varchar('sha256', { length: 64 }).notNull(), // 条目 tar 内容 hash——提交幂等判定键
    bundlePath: varchar('bundle_path', { length: 512 }).notNull(), // tar 落盘路径相对 DATA_DIR（presetVersions.bundlePath 同构）
    bundleSize: integer('bundle_size').notNull(),
    origin: extensionOrigin('origin').notNull(),
    upstreamRepo: varchar('upstream_repo', { length: 512 }), // upstream 时必填（CHECK 保证——追溯有真实处置价值）
    upstreamVersion: varchar('upstream_version', { length: 64 }), // 上游版本，技能可空
    license: varchar('license', { length: 128 }), // 建议填写，缺失时审核界面标注，不阻塞
    siblingPackages: jsonb('sibling_packages'), // 插件家族关联包名数组（multipart 元数据承载）；技能恒 null
    egressHosts: jsonb('egress_hosts').notNull().default([]), // 插件出站主机字面量数组；技能忽略
    // 提交者归属（实名归因，「不设提交白名单」的治理前提）——不设 FK：归属记录不随账号删除（presetVersions.submittedBy 同纪律）
    submittedBy: uuid('submitted_by').notNull(),
    createdAt: timestamp('created_at', { withTimezone: true }).notNull().defaultNow(),
  },
  (t) => [
    uniqueIndex('extension_versions_extension_version_uq').on(t.extensionId, t.version),
    check(
      'extension_versions_origin_repo_check',
      sql`${t.origin} = 'original' OR ${t.upstreamRepo} IS NOT NULL`,
    ),
  ],
);
