/**
 * @file dsh-ent sync 命令
 * @desc 拉权益清单 → 合并信任集 → 下载验签发行物 → 挂载企业套件（按名替换 enterprise/
 *   树）→ preset/副本物化至 enterprise/presets → 模型配置落盘。
 *   runSync 为可编程核心（启动器编排复用）：纯抛错语义 + onStep 进度回调，无 process.exit / console；
 *   cmdSync 仅是 CLI 包装——失败文案与退出码逐字保留不变。
 * @author felix-he
 */
import { createHash } from 'node:crypto';
import { copyFileSync, existsSync, mkdirSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import {
  applyEnterpriseDesktopPatch,
  extractTar,
  type TrimProfile,
  verifyArtifact,
} from '@dsh-enterprise/shared';
import { ApiError, download, fetchEntitlement } from '../api.js';
import { trySyncModelProfile } from './model-profile.js';
import { materializeAccountPresets } from './preset-materialize.js';
import { captureEnterpriseSnapshot } from './reapply.js';
import { mountEnterpriseSuite } from './suite-mount.js';
import {
  HOME_DIR,
  loadConfig,
  loadSession,
  loadTrustedKeys,
  mergeTrustedKey,
  type Session,
  type ShellConfig,
} from '../config.js';

const sha256File = (p: string): string =>
  createHash('sha256').update(readFileSync(p)).digest('hex');

// 同步子步骤（GUI 状态区呈现粒度；CLI 不消费）
// commit = 同步状态落盘 + 企业快照，面板仍收在「同步模型配置」这一行
export type SyncStep =
  'entitlement' | 'artifact' | 'profiles' | 'presets' | 'credentials' | 'commit';

export interface SyncEvents {
  onStep?: (step: SyncStep, message: string) => void;
}

export interface SyncSummary {
  artifactId: string;
  artifactVersion: string;
  presetCount: number;
  copiesTotal: number;
  copiesKeptLocal: number;
  modelProfileSynced: boolean; // 模型配置落盘是否成功（失败不阻断 sync）
}

// 本地同步状态（启动检测信号）：runSync 成功后落 home 根 sync-state.json——
// 与 build-manifest.json 同级同信任层（均由 sync 物化、guard/检测离线比对）；CLI 与启动器共用
export interface SyncState {
  revision: number; // entitlement revision（登录后检测：与服务端比对感知内容更新）
  artifactId: string;
  artifactVersion: string;
  syncedAt: string; // ISO 时间戳
}

const SYNC_STATE_PATH = join(HOME_DIR, 'sync-state.json');

export function writeSyncState(state: SyncState): void {
  mkdirSync(HOME_DIR, { recursive: true });
  writeFileSync(SYNC_STATE_PATH, `${JSON.stringify(state, null, 2)}\n`, 'utf8');
}

/**
 * 读取本地同步状态（启动检测用）：缺失/不可读/坏格式一律 null——检测信号降级，不阻断启动
 * @returns 本地同步状态；无法读取时返回 null
 */
export function readSyncState(): SyncState | null {
  try {
    const s = JSON.parse(readFileSync(SYNC_STATE_PATH, 'utf8')) as Partial<SyncState>;
    if (
      typeof s.revision !== 'number' ||
      typeof s.artifactId !== 'string' ||
      typeof s.artifactVersion !== 'string' ||
      typeof s.syncedAt !== 'string'
    ) {
      return null;
    }
    return s as SyncState;
  } catch {
    return null;
  }
}

/**
 * 全链同步：权益清单与信任集合并 → 下载验签发行物（manifestSha256 pin + 信任集签名验证 +
 * desktopVersion 强校验）→ 挂载企业套件与 preset/副本物化（副本本地优先）→ 凭据注入；
 * 全链成功后落 sync-state 检测基线（失败/中断不落盘）
 * @param cfg 壳配置
 * @param session 登录会话
 * @param events 进度回调（onStep：GUI 状态区呈现粒度；CLI 不消费）
 * @returns 同步摘要（发行物/版本/数量统计与模型落盘是否成功）
 * @throws Error 任一步失败（临时目录与半下载 tar 在 finally 清理）
 */
export async function runSync(
  cfg: ShellConfig,
  session: Session,
  events?: SyncEvents,
): Promise<SyncSummary> {
  const onStep = events?.onStep;

  // 1. 权益清单 + 信任集合并（轮换无需发版）
  onStep?.('entitlement', '正在获取装配包信息…');
  const ent = await fetchEntitlement(cfg, session).catch((err) => {
    if (err instanceof ApiError) throw new Error(`获取装配包信息失败：${err.message}`);
    throw new Error('获取装配包信息失败，请检查网络后重试。');
  });
  mergeTrustedKey(ent.signingPublicKey);
  const trusted = loadTrustedKeys();

  // 2. 发行物：下载 → 解包 → 验签双关（签名 + 树比对）
  if (!ent.artifact) {
    throw new Error('企业尚未发布装配包，请联系管理员。');
  }
  const { artifact } = ent;
  const tmpDir = join(tmpdir(), `ent-sync-${Date.now()}`);
  const tarPath = `${tmpDir}.tar`;
  mkdirSync(tmpDir, { recursive: true });
  let modelProfileSynced: boolean;
  let copiesKeptLocal: number;
  let trimProfile!: TrimProfile;
  let mount!: Awaited<ReturnType<typeof mountEnterpriseSuite>>;
  let build!: { desktopVersion: string | null };
  try {
    onStep?.('artifact', '正在下载并校验企业装配包…');
    await download(cfg, session, artifact.downloadUrl, tarPath);
    await extractTar(tarPath, tmpDir);

    // manifestSha256 pin（entitlement 指针先 pin 再验——防指针被替换）
    const manifestHash = sha256File(join(tmpDir, 'manifest.json'));
    if (manifestHash !== artifact.manifestSha256) {
      throw new Error('装配包校验未通过，请联系管理员。');
    }
    // 签名验证：信任集内逐公钥尝试，任一通过即信任
    // （keyId 仅作识别记录，不作为信任条件——防 keyId 字段被篡改绕过）
    let verified = false;
    for (const pem of trusted.keys) {
      if (verifyArtifact(tmpDir, pem).ok) {
        verified = true;
        break;
      }
    }
    if (!verified) {
      throw new Error('装配包校验未通过，请联系管理员。');
    }

    // desktopVersion 强制校验（明确失败优于模糊告警）
    build = JSON.parse(readFileSync(join(tmpDir, 'build-manifest.json'), 'utf8')) as {
      desktopVersion: string | null;
    };
    if (build.desktopVersion) {
      if (!existsSync(cfg.desktopRuntimeJson)) {
        throw new Error('未找到本机桌面版本信息，请安装或升级桌面后重试。');
      }
      const local = (
        JSON.parse(readFileSync(cfg.desktopRuntimeJson, 'utf8')) as { desktopVersion?: string }
      ).desktopVersion;
      if (local !== build.desktopVersion) {
        throw new Error(
          `桌面版本不匹配：装配包要求的桌面版本是 ${build.desktopVersion}，本机是 ${local ?? '未知'}。请安装匹配的桌面后重试。`,
        );
      }
    }

    // 物化版本锚：发行物 build-manifest.json → home 根（start 版本守卫的离线比对基准；与 profiles 同级信任）
    mkdirSync(HOME_DIR, { recursive: true }); // 首次 sync home 尚不存在
    copyFileSync(join(tmpDir, 'build-manifest.json'), join(HOME_DIR, 'build-manifest.json'));

    // 3. 挂载企业套件（按名替换 enterprise/ 树）
    onStep?.('profiles', '正在安装企业插件…');
    mount = mountEnterpriseSuite(HOME_DIR, tmpDir);
    const homeProfiles = join(HOME_DIR, 'profiles');
    const trimProfilePath = join(tmpDir, 'trim-profile.json');
    if (!existsSync(trimProfilePath)) {
      throw new Error('装配包内容不完整，请联系管理员。');
    }
    try {
      trimProfile = JSON.parse(readFileSync(trimProfilePath, 'utf8')) as TrimProfile;
    } catch {
      throw new Error('装配包内容不完整，请联系管理员。');
    }
    applyEnterpriseDesktopPatch(join(homeProfiles, 'desktop', 'cordis.patch.yml'), {
      trim: trimProfile,
      suiteInserts: mount.suiteInserts,
    });

    // 4. preset / 副本物化：enterprise/presets + @local 注册
    const presetItems = ent.presets.filter((p) => p.bundle.url);
    const copies = ent.copies ?? [];
    const materializeInput = {
      presets: presetItems.map((p) => ({
        id: p.presetId,
        version: p.version,
        bundleUrl: p.bundle.url!,
        bundleSha256: p.bundle.sha256,
      })),
      copies: copies.map((c) => ({
        id: c.copyId,
        version: c.version,
        bundleUrl: c.bundle.url,
        bundleSha256: c.bundle.sha256,
      })),
    };
    const presetTotal = materializeInput.presets.length + materializeInput.copies.length;
    let materializeDone = 0;
    if (presetTotal === 0) onStep?.('presets', '没有需要同步的专家与副本');
    const { keptLocal } = await materializeAccountPresets(
      HOME_DIR,
      materializeInput,
      async (item, destDir) => {
        materializeDone++;
        onStep?.('presets', `正在同步专家与副本（${materializeDone}/${presetTotal}）…`);
        const presetTar = join(tmpDir, `${item.id}.tar`);
        await download(cfg, session, item.bundleUrl, presetTar);
        if (sha256File(presetTar) !== item.bundleSha256) {
          throw new Error('专家或副本校验未通过，已拒绝。');
        }
        await extractTar(presetTar, destDir);
        rmSync(presetTar, { force: true });
      },
    );
    copiesKeptLocal = keptLocal.length;

    // 5. 模型配置落盘（GET /api/model-profile → patch + refs；失败仅跳过本步）
    onStep?.('credentials', '正在同步模型配置…');
    const modelSync = await trySyncModelProfile(cfg, session, HOME_DIR);
    modelProfileSynced = modelSync.ok;
  } finally {
    rmSync(tmpDir, { recursive: true, force: true });
    rmSync(tarPath, { force: true });
  }

  // 全链成功后持久化同步状态（检测基线：失败/中断不落盘——下次启动视为未同步，不误报"已是最新"）
  onStep?.('commit', '正在保存同步结果…');
  writeSyncState({
    revision: ent.revision,
    artifactId: artifact.artifactId,
    artifactVersion: artifact.version,
    syncedAt: new Date().toISOString(),
  });
  captureEnterpriseSnapshot(HOME_DIR, {
    trim: trimProfile,
    suiteInserts: mount.suiteInserts,
    artifact: {
      artifactId: artifact.artifactId,
      version: artifact.version,
      desktopVersion: build.desktopVersion ?? null,
    },
  });

  return {
    artifactId: artifact.artifactId,
    artifactVersion: artifact.version,
    presetCount: ent.presets.length,
    copiesTotal: ent.copies?.length ?? 0,
    copiesKeptLocal,
    modelProfileSynced,
  };
}

/** CLI sync 入口：runSync 摘要打印与失败退出（文案/退出码逐字保留） */
export async function cmdSync(): Promise<void> {
  const cfg = loadConfig();
  const session = loadSession();
  if (!session) {
    console.error('未登录，请先执行 dsh-ent login。');
    process.exit(1);
  }
  try {
    const summary = await runSync(cfg, session);
    console.log(
      `同步完成：装配包 ${summary.artifactId}@${summary.artifactVersion}，preset ${summary.presetCount} 个，副本 ${summary.copiesTotal} 个${
        summary.copiesKeptLocal > 0
          ? `（本地优先保留 ${summary.copiesKeptLocal} 个——保护本地改进，删目录后 sync 可强制刷新）`
          : ''
      }。`,
    );
  } catch (err) {
    console.error(err instanceof Error ? err.message : String(err));
    process.exit(1);
  }
}

/**
 * .credentials.yaml 顶层 refs.DEEPSEEK_API_KEY 注入（桌面集成动态验证实证形态；只动这一个键）
 * @param path 凭据文件路径
 * @param apiKey 企业 api-key（不得回显/落日志）
 */
export function injectApiKey(path: string, apiKey: string): void {
  const KEY = '  DEEPSEEK_API_KEY:';
  if (!existsSync(path)) {
    writeFileSync(path, `version: 1\nrecords: {}\nrefs:\n${KEY} ${apiKey}\n`, 'utf8');
    return;
  }
  const lines = readFileSync(path, 'utf8').split('\n');
  const idx = lines.findIndex((l) => l.startsWith(KEY));
  if (idx >= 0) {
    lines[idx] = `${KEY} ${apiKey}`;
    writeFileSync(path, lines.join('\n'), 'utf8');
  } else {
    const refsIdx = lines.findIndex((l) => l === 'refs:');
    if (refsIdx >= 0) {
      // 既有 refs 段（如 start 先注入过 ENTERPRISE_KB）：键并入段尾——
      // 再插一个 'refs:' 行会形成 YAML 重复键（解析报错或 last-wins 丢键）
      let insertAt = refsIdx + 1;
      while (insertAt < lines.length && (lines[insertAt] ?? '').startsWith('  ')) insertAt++;
      lines.splice(insertAt, 0, `${KEY} ${apiKey}`);
    } else {
      // 无 refs 段则追加（records 之后）
      const lastRecord = lines
        .map((l, i) => ({ l, i }))
        .filter((x) => !x.l.startsWith('#'))
        .at(-2);
      const insertAt = lastRecord ? lastRecord.i + 1 : lines.length;
      lines.splice(insertAt, 0, 'refs:', `${KEY} ${apiKey}`);
    }
    writeFileSync(path, lines.join('\n'), 'utf8');
  }
}
