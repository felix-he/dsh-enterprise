/**
 * @file 包装安装器入口
 * @desc 独立入口形态（不挂 dsh-ent CLI 子命令）：服务端封装时以本文件为入口，经 esbuild bundle
 *   （ESM→CJS 单文件）+ Node SEA（Node ≥22 内建）封为免安装单文件 exe，产物落企业包根即
 *   setup.exe（zip 条目名；SEA 构建缓存仍可为 setup-enterprise.exe）。资源面在
 *   <解压根>/payload/；SEA 形态经 resolvePayloadDir 定位。tsx 开发态须 --package-dir
 *   指向 payload 目录。
 *   本地 tsx：`pnpm --filter @dsh-enterprise/client-shell exec tsx src/installer/main.ts -- --package-dir <payload> [选项]`
 * @author felix-he
 */
import { dirname } from 'node:path';
import { resolvePayloadDir } from './contract.js';
import { finishInstallSuccess } from './finish.js';
import { runEnterpriseInstall } from './orchestrate.js';

interface Args {
  packageDir?: string;
  shellDir?: string;
  launcherDir?: string;
  skipSetup?: boolean;
  noShortcut?: boolean;
}

/** 解析安装器命令行参数（--package-dir/--shell-dir/--launcher-dir/--skip-setup/--no-shortcut）；未知参数抛错 */
function parseArgs(argv: string[]): Args {
  const args: Args = {};
  for (let i = 0; i < argv.length; i++) {
    const a = argv[i]!;
    if (a === '--package-dir') args.packageDir = argv[++i];
    else if (a === '--shell-dir') args.shellDir = argv[++i];
    else if (a === '--launcher-dir') args.launcherDir = argv[++i];
    else if (a === '--skip-setup') args.skipSetup = true;
    else if (a === '--no-shortcut') args.noShortcut = true;
    else throw new Error(`未知参数：${a}`);
  }
  return args;
}

async function main(): Promise<void> {
  const args = parseArgs(process.argv.slice(2));
  const result = await runEnterpriseInstall({
    packageDir: args.packageDir ?? resolvePayloadDir(dirname(process.execPath)),
    shellDir: args.shellDir,
    launcherDir: args.launcherDir,
    skipSetup: args.skipSetup,
    shortcut: args.noShortcut === true ? false : undefined,
  });
  await finishInstallSuccess(result);
}

main().catch((err: unknown) => {
  console.error(`企业包安装失败：${err instanceof Error ? err.message : String(err)}`);
  process.exit(1);
});
