// 一次性清理：联调测试残留（DB 记录 + data/ 文件）
import '../src/env.js';
import { readdir, rm } from 'node:fs/promises';
import { join } from 'node:path';
import { like } from 'drizzle-orm';
import { db } from '../src/db/index.js';
import { artifacts, desktopPackages, machines, presetVersions, presets } from '../src/db/schema.js';
import { dataDir } from '../src/presets/bundle-store.js';

await db.delete(presetVersions).where(like(presetVersions.presetId, 'verify-%'));
await db.delete(presets).where(like(presets.presetId, 'verify-%'));
await db.delete(artifacts).where(like(artifacts.artifactId, 'ent-verify%'));
await db.delete(machines).where(like(machines.name, 'verify-%'));
// 文件按业务键目录前缀精确删（与上方 DB 行删除同语义，且覆盖无 DB 行的孤儿残留）。
// 不得整目录 rm：data/ 含已登记 bundle（DB 谱系引用）与正式发行物（ent-distro），整删即断谱系
await rmPrefixedDirs('bundles', 'verify-');
await rmPrefixedDirs('artifacts', 'ent-verify');
// desktop-packages 联调残留（verify 系测试版本行 + 其版本目录）：
// 行残留会经 current 指针污染真机 feed；文件按行落点精确删（.build 构建缓存与真机登记版本零接触）
const dpResidue = await db
  .select({ platform: desktopPackages.platform, version: desktopPackages.version })
  .from(desktopPackages)
  .where(like(desktopPackages.version, '%-verify%'));
await db.delete(desktopPackages).where(like(desktopPackages.version, '%-verify%'));
for (const r of dpResidue) {
  await rm(join(dataDir(), 'desktop-packages', r.platform, r.version), { recursive: true, force: true });
}
console.log('测试残留已清（DB + data/）');
process.exit(0);

// 删 <dataDir>/<subDir> 下前缀匹配的子目录（目录不存在时静默跳过）
async function rmPrefixedDirs(subDir: string, prefix: string): Promise<void> {
  const dir = join(dataDir(), subDir);
  let names: string[];
  try {
    names = await readdir(dir);
  } catch {
    return;
  }
  for (const name of names.filter((n) => n.startsWith(prefix))) {
    await rm(join(dir, name), { recursive: true, force: true });
  }
}
