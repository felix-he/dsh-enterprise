/**
 * @file preset 上传登记核心
 * @desc 双通道（machine token / ENTERPRISE_SUBMIT）上传版本的登记核心：bundle 校验（体积上限）、
 *   幂等三查（同 (presetId, version) 重复上报——同 sha256 放行，不同 409；内存比对指纹，不落盘）、
 *   红线扫描 + 谱系校验（先于任何持久化落盘——违例拒绝即无存储残留）、落盘 + DB 事务
 *   （preset 不存在则自动创建）、事务失败反向清理落盘残留。提交恒为 draft（publish 决策在治理端
 *   admin 工作流，本层不产生 published）。
 * @author felix-he
 */
import { createHash } from 'node:crypto';
import { mkdtemp, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { and, eq } from 'drizzle-orm';
import { extractTar, scanRedline, uuidv7 } from '@dsh-enterprise/shared';
import { db } from '../db/index.js';
import { presetVersions, presets } from '../db/schema.js';
import type { SessionAccount } from '../auth/session.js';
import { removeBundle, storeBundle } from './bundle-store.js';

const VERSION_RE = /^\d+\.\d+\.\d+(-[0-9A-Za-z.-]+)?$/; // 宽松 semver
const UUID_RE = /^[0-9A-Fa-f]{8}-[0-9A-Fa-f]{4}-[0-9A-Fa-f]{4}-[0-9A-Fa-f]{4}-[0-9A-Fa-f]{12}$/;

// bundle 体积上限（P0 限额；route 级判定——multipart 全局上限为 KB 通道的 256 MB，不约束 preset）
const MAX_PRESET_BUNDLE_BYTES = 32 * 1024 * 1024;

// 登记结果：ok = 200（body 即响应体）；失败变体携带 HTTP 状态码与响应体（路由层直接转发）
export type PresetVersionRegisterResult =
  | {
      ok: true;
      body: {
        presetId: string;
        version: string;
        sha256: string;
        size: number;
        idempotent?: boolean;
        status?: 'draft';
      };
    }
  | { ok: false; status: number; body: Record<string, unknown> };

/**
 * preset 版本登记：bundle 校验 → 幂等三查 → 红线/谱系校验 → 落盘 + 事务登记
 * @param input 上传登记输入（presetId、multipart 解析后的字段、提交账号——机器通道为 undefined）
 * @returns 登记结果（ok 即 200 响应体；失败变体携带状态码与响应体，路由层直接转发）
 */
export async function registerPresetVersion(input: {
  presetId: string;
  version: string;
  patchYaml: string;
  parentVersionId: string | null;
  bundle: Buffer | null;
  account: SessionAccount | undefined;
}): Promise<PresetVersionRegisterResult> {
  const { presetId, version, patchYaml, parentVersionId, bundle, account } = input;
  if (!bundle || !VERSION_RE.test(version) || patchYaml.length === 0) {
    return {
      ok: false,
      status: 400,
      body: { error: 'bundle, version (semver), patchYaml are required' },
    };
  }
  if (bundle.length > MAX_PRESET_BUNDLE_BYTES) {
    return {
      ok: false,
      status: 413,
      body: { error: 'bundle_too_large', limitBytes: MAX_PRESET_BUNDLE_BYTES },
    };
  }

  // 幂等三查：同 (presetId, version) 重复上报——同 sha256 放行，不同 409。
  // 内存比对指纹，不落盘：storeBundle 写的是既有版本的同名规范路径，
  // 覆盖再删会毁掉已登记版本的 bundle（DB 行仍指向该文件——历史缺陷修正）
  const incomingSha = createHash('sha256').update(bundle).digest('hex');
  const existing = await db
    .select()
    .from(presetVersions)
    .where(and(eq(presetVersions.presetId, presetId), eq(presetVersions.version, version)))
    .limit(1);
  const prior = existing[0];
  if (prior) {
    if (incomingSha === prior.bundleSha256) {
      return {
        ok: true,
        body: {
          presetId,
          version,
          sha256: prior.bundleSha256,
          size: prior.bundleSize,
          idempotent: true,
        },
      };
    }
    return { ok: false, status: 409, body: { error: 'version exists with different bundle' } };
  }

  // 红线 + 谱系校验（全通道）：先于任何持久化落盘——违例拒绝即无存储残留
  // （幂等三查反向清理纪律：红线在 storeBundle 之前，DB 在 storeBundle 之后各守一段）
  const tmpDir = await mkdtemp(join(tmpdir(), 'preset-upload-'));
  try {
    const tarPath = join(tmpDir, 'bundle.tar');
    await writeFile(tarPath, bundle);
    await extractTar(tarPath, tmpDir);
    await rm(tarPath, { force: true });
    const violations = scanRedline(tmpDir);
    if (violations.length > 0) {
      return { ok: false, status: 422, body: { error: '红线扫描未通过', violations } };
    }

    // 谱系（沉淀语义）：非 admin 账号提交必须携带 parentVersionId 指向同 presetId 已发布版本
    // （副本源谱系）；admin 直提无谱系强制；机器通道不受谱系约束（历史行为零回归）
    if (account && account.role !== 'admin') {
      if (!parentVersionId) {
        return {
          ok: false,
          status: 400,
          body: {
            error: 'parent_version_required',
            message: '非 admin 提交必须携带 parentVersionId（指向同一专家已发布版本的副本源谱系）',
          },
        };
      }
      if (!UUID_RE.test(parentVersionId)) {
        return {
          ok: false,
          status: 400,
          body: {
            error: 'parent_version_invalid',
            message: 'parentVersionId 形态非法（须为版本 uuid）',
          },
        };
      }
      const parentRows = await db
        .select({ presetId: presetVersions.presetId, status: presetVersions.status })
        .from(presetVersions)
        .where(eq(presetVersions.id, parentVersionId))
        .limit(1);
      const parent = parentRows[0];
      if (!parent || parent.presetId !== presetId) {
        return {
          ok: false,
          status: 400,
          body: {
            error: 'parent_version_invalid',
            message: 'parentVersionId 必须指向同一专家（presetId）的版本',
          },
        };
      }
      if (parent.status !== 'published') {
        return {
          ok: false,
          status: 400,
          body: {
            error: 'parent_version_invalid',
            message: 'parentVersionId 必须指向已发布（published）版本',
          },
        };
      }
    }

    const stored = await storeBundle(presetId, version, bundle);
    try {
      await db.transaction(async (tx) => {
        // preset 不存在则自动创建（displayName 默认取业务键）
        const presetRows = await tx
          .select({ id: presets.id })
          .from(presets)
          .where(eq(presets.presetId, presetId))
          .limit(1);
        if (!presetRows[0]) {
          await tx.insert(presets).values({
            id: uuidv7(),
            presetId,
            displayName: presetId,
          });
        }
        await tx.insert(presetVersions).values({
          id: uuidv7(),
          presetId,
          version,
          parentVersionId,
          patchYaml,
          bundleSha256: stored.sha256,
          bundleSize: stored.size,
          bundlePath: stored.relPath,
          submittedBy: account?.id ?? null, // 机器通道为空（审核视图「机器通道」标注的依据）
        });
      });
    } catch (err) {
      await removeBundle(stored.relPath); // DB 回滚残留反向清理
      throw err;
    }

    return {
      ok: true,
      body: { presetId, version, sha256: stored.sha256, size: stored.size, status: 'draft' },
    };
  } finally {
    await rm(tmpDir, { recursive: true, force: true }).catch(() => undefined);
  }
}
