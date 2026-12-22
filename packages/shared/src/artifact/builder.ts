/**
 * @file 纯净构建器
 * @desc 装配包根：build-manifest.json、trim-profile.json、enterprise/plugins 与 enterprise/presets
 *   整目录拷贝；包根 cordis.patch.yml 在产物内做 customSkillDirs 路径段改写（源目录不改）
 *   不生成官方 profile 文件与 cordis insert 块
 * @author felix-he
 */
import {
  cpSync,
  mkdirSync,
  readdirSync,
  readFileSync,
  rmSync,
  writeFileSync,
  existsSync,
} from 'node:fs';
import { isAbsolute, join, relative, resolve, sep } from 'node:path';
import { assertDesktopPackageIdentity } from '../desktop/plugin-identity.js';
import { rewritePatchYaml } from '../patch/rewrite-patch-yaml.js';

export interface TrimPatch {
  id: string;
  action: 'disable' | 'config';
  config?: Record<string, string | number | boolean | null>; // 扁平标量（schema 约束见 trim-profile.schema.md）
}

export interface TrimProfile {
  version: number;
  patches: TrimPatch[];
}

export interface BuildMeta {
  artifactId: string;
  version: string;
  desktopVersion?: string; // 构建所依据的 Desktop 版本（本机 runtime.json），客户端强校验用
}

/**
 * 构建期占位符解析：config 字符串值中的 ${KEY} 以构建环境变量替换（如 ${SERVER_URL} → 遥测端点基址）。
 * 与 action 无关的部署参数化通道——trim-profile.json 保持与部署环境解耦
 * @param trim 裁剪配置
 * @param vars 构建环境变量表
 */
export function resolveTrimPlaceholders(
  trim: TrimProfile,
  vars: Record<string, string>,
): TrimProfile {
  const substitute = (s: string): string =>
    s.replace(/\$\{([A-Za-z_][A-Za-z0-9_]*)\}/g, (m, key: string) => vars[key] ?? m);
  return {
    ...trim,
    patches: trim.patches.map((p) =>
      p.config
        ? {
            ...p,
            config: Object.fromEntries(
              Object.entries(p.config).map(([k, v]) => [
                k,
                typeof v === 'string' ? substitute(v) : v,
              ]),
            ),
          }
        : p,
    ),
  };
}

interface PluginCopyPlan {
  src: string;
  dest: string;
}

/**
 * 规划拷贝清单。身份或 package.json 不合法时抛错，且尚未触碰 outDir。
 * pluginsDir 落在 outDir 内时拒绝：随后清空 outDir 会把源目录一起删掉。
 */
function planPluginCopies(outDir: string, pluginsDir: string | undefined): PluginCopyPlan[] {
  if (!pluginsDir) return [];
  const fromOut = relative(resolve(outDir), resolve(pluginsDir));
  const outside = fromOut === '..' || fromOut.startsWith(`..${sep}`) || isAbsolute(fromOut);
  if (!outside) {
    throw new Error('pluginsDir 不能位于 outDir 之内');
  }

  const copies: PluginCopyPlan[] = [];
  for (const name of readdirSync(pluginsDir)) {
    const src = join(pluginsDir, name);
    const pkgPath = join(src, 'package.json');
    if (!existsSync(pkgPath)) continue; // 非插件包条目（如 README）跳过
    assertDesktopPackageIdentity(src, name);
    const pkg = JSON.parse(readFileSync(pkgPath, 'utf8')) as { dsh?: { bundle?: unknown } };
    const bucket = pkg.dsh?.bundle != null ? 'presets' : 'plugins';
    copies.push({ src, dest: join(outDir, 'enterprise', bucket, name) });
  }
  return copies;
}

/**
 * 纯净构建：outDir 重建为发行物目录（enterprise/ + trim-profile.json + build-manifest.json）
 * @param outDir 产物输出目录。规划失败时保留原目录；写入失败时删除本次产物
 * @param trim 企业裁剪配置（调用方在需要时先 resolveTrimPlaceholders）。装配包只写 version 与 patches
 * @param meta 构建元数据
 * @param options.pluginsDir 企业插件集源目录（子目录 = 插件包）——有 dsh.bundle 进 enterprise/presets，否则进 enterprise/plugins
 */
export function buildArtifact(
  outDir: string,
  trim: TrimProfile,
  meta: BuildMeta,
  options?: { pluginsDir?: string },
): void {
  const copies = planPluginCopies(outDir, options?.pluginsDir);
  const artifactTrim: TrimProfile = { version: trim.version, patches: trim.patches };

  try {
    rmSync(outDir, { recursive: true, force: true });
    mkdirSync(outDir, { recursive: true });
    mkdirSync(join(outDir, 'enterprise'), { recursive: true });
    for (const { src, dest } of copies) {
      mkdirSync(join(dest, '..'), { recursive: true });
      cpSync(src, dest, { recursive: true });
      const patchPath = join(dest, 'cordis.patch.yml');
      if (existsSync(patchPath)) {
        const raw = readFileSync(patchPath, 'utf8');
        const { yaml, changed } = rewritePatchYaml(raw);
        if (changed) writeFileSync(patchPath, yaml, 'utf8');
      }
    }

    writeFileSync(
      join(outDir, 'trim-profile.json'),
      `${JSON.stringify(artifactTrim, null, 2)}\n`,
      'utf8',
    );

    const buildManifest = {
      format: 'dsh-enterprise-build',
      specVersion: 1,
      artifactId: meta.artifactId,
      version: meta.version,
      desktopVersion: meta.desktopVersion ?? null,
    };
    writeFileSync(
      join(outDir, 'build-manifest.json'),
      `${JSON.stringify(buildManifest, null, 2)}\n`,
      'utf8',
    );
  } catch (err) {
    rmSync(outDir, { recursive: true, force: true });
    throw err;
  }
}
