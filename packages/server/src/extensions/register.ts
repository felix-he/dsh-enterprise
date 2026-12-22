/**
 * @file 插件市场登记核心
 * @desc 插件/技能提交的登记判定与落库：幂等判定（插件 = (type, name, version) 三查——无行登记 draft /
 *   同 sha 放行 / 异 sha 409；技能 = 自增序号，最新序号同 sha 幂等放行，否则 max+1 提交即 published）→
 *   落盘（storeExtensionBundle）→ 事务（条目不存在则新建 + 插版本行），事务失败反向清理落盘残留
 *   （23505 例外：撞 unique 且落盘路径为既有条目规范路径时不清理，防毁并发对方已登记文件）；
 *   展示信息刷新随所有成功路径（含幂等放行）执行。
 *   tar 为不透明字节流（内容红线扫描与兼容性检查后置于审核发布流，本域只做字节存取与 sha256 指纹）。
 * @author felix-he
 */
import { and, eq } from 'drizzle-orm';
import { uuidv7 } from '@dsh-enterprise/shared';
import { db } from '../db/index.js';
import { extensions, extensionVersions } from '../db/schema.js';
import { removeExtensionBundle, storeExtensionBundle } from './store.js';

/**
 * 校验后的提交载荷（multipart 解析 + 契约校验后的形态）
 */
export interface SubmitPayload {
  type: 'plugin' | 'skill';
  name: string;
  version?: string; // plugin 必填（调用前已校验）；skill 恒 undefined（服务端自增序号）
  displayName?: string;
  description?: string;
  origin: 'original' | 'upstream';
  upstreamRepo?: string; // original 时置 undefined 不存（CHECK 约束豁免）
  upstreamVersion?: string;
  license?: string;
  siblingPackages: string[] | null; // plugin 家族关联包名；技能恒 null
  egressHosts: string[]; // 插件出站主机；技能恒 []
  bundle: Buffer;
  bundleSha: string;
  submittedBy: string;
}

/**
 * 登记判定结果：created = 新登记；idempotent = 幂等放行（既有行现状）；conflict = 409
 */
export type RegisterOutcome =
  | {
      kind: 'created' | 'idempotent';
      extensionId: string;
      version: string;
      sha256: string;
      size: number;
      status: 'draft' | 'published' | 'unpublished';
    }
  | { kind: 'conflict' };

/**
 * 单次登记尝试：幂等判定 → 落盘 → 事务（条目不存在则新建 + 插版本行）。
 * 事务抛错反向清理后 rethrow（23505 例外见内）；并发撞 unique 由调用方有界重试兜底。
 * @param p 校验后的提交载荷
 * @returns 登记判定结果（created / idempotent / conflict）
 */
export async function attemptRegister(p: SubmitPayload): Promise<RegisterOutcome> {
  const entryRows = await db
    .select()
    .from(extensions)
    .where(and(eq(extensions.type, p.type), eq(extensions.name, p.name)))
    .limit(1);
  const entry = entryRows[0];

  // 插件幂等三查：按 (extensionId, version) 查既有行——内存 sha256 比对，不触已登记文件
  // （storeExtensionBundle 写同名规范路径，覆盖即毁已登记版本的 bundle——preset 同纪律）
  if (p.type === 'plugin' && entry) {
    const existing = await db
      .select()
      .from(extensionVersions)
      .where(
        and(eq(extensionVersions.extensionId, entry.id), eq(extensionVersions.version, p.version!)),
      )
      .limit(1);
    const prior = existing[0];
    if (prior) {
      if (prior.sha256 === p.bundleSha) {
        return {
          kind: 'idempotent',
          extensionId: entry.id,
          version: prior.version,
          sha256: prior.sha256,
          size: prior.bundleSize,
          status: prior.status,
        };
      }
      return { kind: 'conflict' };
    }
  }

  // 技能序号判定：取全部版本行，数值最大 version 为最新版；同 sha 幂等放行，否则 max+1
  let skillNextVersion = '1'; // 无版本行 → 首版 '1'
  if (p.type === 'skill' && entry) {
    const rows = await db
      .select()
      .from(extensionVersions)
      .where(eq(extensionVersions.extensionId, entry.id));
    let maxSeq = 0;
    let latest: (typeof rows)[number] | null = null;
    for (const r of rows) {
      const n = Number(r.version);
      if (Number.isFinite(n) && n > maxSeq) {
        maxSeq = n;
        latest = r;
      }
    }
    if (latest && latest.sha256 === p.bundleSha) {
      return {
        kind: 'idempotent',
        extensionId: entry.id,
        version: latest.version,
        sha256: latest.sha256,
        size: latest.bundleSize,
        status: latest.status,
      };
    }
    skillNextVersion = String(maxSeq + 1);
  }

  // 落盘编址按 extensionId → 新建场景须先应用层生成 id（事务内再 insert 条目）
  const isNewEntry = !entry;
  const extensionId = entry?.id ?? uuidv7();
  const version = p.type === 'plugin' ? p.version! : skillNextVersion;
  const status = p.type === 'skill' ? 'published' : 'draft'; // 技能「提交即发布」显式写，覆盖列默认 draft

  const stored = await storeExtensionBundle(extensionId, version, p.bundle);
  try {
    await db.transaction(async (tx) => {
      if (isNewEntry) {
        await tx.insert(extensions).values({ id: extensionId, type: p.type, name: p.name });
      }
      await tx.insert(extensionVersions).values({
        id: uuidv7(),
        extensionId,
        version,
        status,
        sha256: stored.sha256,
        bundlePath: stored.relPath,
        bundleSize: stored.size,
        origin: p.origin,
        upstreamRepo: p.upstreamRepo,
        upstreamVersion: p.upstreamVersion,
        license: p.license,
        siblingPackages: p.siblingPackages,
        egressHosts: p.type === 'plugin' ? p.egressHosts : [],
        submittedBy: p.submittedBy,
      });
    });
  } catch (err) {
    // 反向清理纪律（preset 同构）：事务失败清落盘残留。唯一例外——撞 unique（23505）且落盘路径是
    // 既有条目规范路径（extensions/<id>/<version>.tar 已被并发对方的版本行指向）时不清理，防毁对方
    // 已登记文件；新建条目场景路径含本次新生成 id（私有，无 DB 行指向），清理安全。
    const isUniqueViolation = (err as { code?: string }).code === '23505';
    if (!(isUniqueViolation && !isNewEntry)) {
      await removeExtensionBundle(stored.relPath);
    }
    throw err;
  }
  return {
    kind: 'created',
    extensionId,
    version,
    sha256: stored.sha256,
    size: stored.size,
    status,
  };
}

/**
 * 展示信息刷新：所有成功路径（含幂等放行）以提供值刷新条目
 * displayName/description 仅在字段提供时覆盖（undefined 不覆盖，保留现值）
 * @param extensionId 条目 id
 * @param p 提交载荷（展示字段来源）
 */
export async function refreshExtensionMeta(extensionId: string, p: SubmitPayload): Promise<void> {
  const patch: { displayName?: string; description?: string; updatedAt: Date } = {
    updatedAt: new Date(),
  };
  if (p.displayName !== undefined) patch.displayName = p.displayName;
  if (p.description !== undefined) patch.description = p.description;
  await db.update(extensions).set(patch).where(eq(extensions.id, extensionId));
}
