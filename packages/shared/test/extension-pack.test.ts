// 扩展打包器单测：确定性（同内容 → 同字节 → 同 sha256）/ 排除清单 / 插件契约与家族布局 /
// 技能拍平 / ustar 兼容（tar npm 包回环）/ 边界（符号链接、体积上限）
import {
  existsSync,
  mkdirSync,
  mkdtempSync,
  readFileSync,
  rmSync,
  symlinkSync,
  utimesSync,
  writeFileSync,
} from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterEach, describe, expect, it } from 'vitest';
import { MAX_EXTENSION_BYTES, packPluginSource, packSkillDir } from '../src/extension-pack.js';
import { extractTar } from '../src/artifact/tar.js';

const tmpDirs: string[] = [];
afterEach(() => {
  for (const d of tmpDirs.splice(0)) rmSync(d, { recursive: true, force: true });
});

function tempDir(): string {
  const d = mkdtempSync(join(tmpdir(), 'extension-pack-test-'));
  tmpDirs.push(d);
  return d;
}

// ── 夹具 ─────────────────────────────────────────────────────────────────
// 插件主包：合法契约（name/version/dsh.bundle.patch → 包根 cordis.patch.yml）+ 常规内容
function pluginMainFixture(over: Record<string, unknown> = {}): string {
  const root = tempDir();
  mkdirSync(join(root, 'lib'), { recursive: true });
  writeFileSync(
    join(root, 'package.json'),
    JSON.stringify(
      {
        name: 'demo-plugin',
        version: '1.2.3',
        dsh: { bundle: { patch: './cordis.patch.yml' } },
        ...over,
      },
      null,
      2,
    ),
    'utf8',
  );
  writeFileSync(join(root, 'cordis.patch.yml'), '- insert:\n  - id: demo\n', 'utf8');
  writeFileSync(join(root, 'lib', 'main.js'), '// main\n', 'utf8');
  writeFileSync(join(root, 'README.md'), '# demo\n', 'utf8');
  return root;
}

// 关联包：仅 name 契约（version 不作要求，省略以验证宽容）
function siblingFixture(name: string): string {
  const root = tempDir();
  mkdirSync(join(root, 'lib'), { recursive: true });
  writeFileSync(join(root, 'package.json'), JSON.stringify({ name }, null, 2), 'utf8');
  writeFileSync(join(root, 'lib', 'index.js'), '// sibling\n', 'utf8');
  return root;
}

// 技能目录：根直属 SKILL.md + 支撑内容（返回技能目录本身，basename 即技能名）
function skillFixture(name: string): string {
  const root = tempDir();
  const skill = join(root, name);
  mkdirSync(join(skill, 'references'), { recursive: true });
  writeFileSync(join(skill, 'SKILL.md'), `---\nname: ${name}\n---\n\n# ${name}\n`, 'utf8');
  writeFileSync(join(skill, 'references', 'ref.md'), 'ref\n', 'utf8');
  writeFileSync(join(skill, 'run.py'), 'print(1)\n', 'utf8');
  return skill;
}

// ── 回环与 ustar 头解析 ──────────────────────────────────────────────────
// 回环：tarBuffer 写临时 .tar 文件 → shared extractTar（tar npm 包）解到临时目录
async function roundTrip(tarBuffer: Buffer): Promise<string> {
  const tarPath = join(tempDir(), 'entry.tar');
  writeFileSync(tarPath, tarBuffer);
  const dest = tempDir();
  await extractTar(tarPath, dest);
  return dest;
}

function expectFile(actualPath: string, srcPath: string): void {
  expect(existsSync(actualPath), `解包后应存在：${actualPath}`).toBe(true);
  expect(readFileSync(actualPath, 'utf8')).toBe(readFileSync(srcPath, 'utf8'));
}

// ustar 头解析子集：name / magic / typeflag / size / chksum 复算（照搬 pack.test.js 形态）
function parseHeader(buf: Buffer, offset: number) {
  const block = buf.subarray(offset, offset + 512);
  const name = block.subarray(0, 100).toString('utf8').split('\0')[0] ?? '';
  const magic = block.subarray(257, 263).toString('ascii');
  const typeflag = String.fromCharCode(block[156] ?? 0);
  const sizeField = block.subarray(124, 136).toString('ascii');
  const size = parseInt(sizeField.replace(/[^0-7]/g, ''), 8) || 0;
  let sum = 0;
  for (let i = 0; i < 512; i++) sum += i >= 148 && i < 156 ? 32 : (block[i] ?? 0);
  const declared = parseInt(block.subarray(148, 154).toString('ascii'), 8);
  return { name, magic, typeflag, size, chksumOk: sum === declared };
}

// 全头扫描（含 prefix 字段），用于长路径拆分的直接断言
function scanHeaders(
  buf: Buffer,
): Array<{ name: string; prefix: string; typeflag: string; size: number }> {
  const out: Array<{ name: string; prefix: string; typeflag: string; size: number }> = [];
  let offset = 0;
  while (offset + 512 <= buf.length) {
    const block = buf.subarray(offset, offset + 512);
    if (block.every((b) => b === 0)) break; // 结尾零块
    const h = parseHeader(buf, offset);
    const prefix = block.subarray(345, 500).toString('utf8').split('\0')[0] ?? '';
    out.push({ name: h.name, prefix, typeflag: h.typeflag, size: h.size });
    offset += 512 + Math.ceil(h.size / 512) * 512;
  }
  return out;
}

// ── 1. 确定性组（同内容重复打包字节一致——提交幂等判定的功能前提）──────────
describe('确定性归档（同内容 → 同字节 → 同 sha256）', () => {
  it('同目录重复打包字节一致（插件域）', () => {
    const main = pluginMainFixture();
    const a = packPluginSource(main);
    const b = packPluginSource(main);
    expect(a.tarBuffer.equals(b.tarBuffer)).toBe(true);
    expect(a.sha256).toBe(b.sha256);
  });

  it('同目录重复打包字节一致（技能域）', () => {
    const skill = skillFixture('demo-skill');
    const a = packSkillDir(skill);
    const b = packSkillDir(skill);
    expect(a.tarBuffer.equals(b.tarBuffer)).toBe(true);
    expect(a.sha256).toBe(b.sha256);
  });

  it('仅 mtime 变化（utimesSync 文件与目录）不改变产物字节', () => {
    const main = pluginMainFixture();
    const skill = skillFixture('demo-skill');
    const pa = packPluginSource(main);
    const sa = packSkillDir(skill);
    const later = Date.now() / 1000 + 1234;
    utimesSync(join(main, 'package.json'), later, later);
    utimesSync(join(main, 'lib'), later, later);
    utimesSync(join(skill, 'SKILL.md'), later, later);
    utimesSync(join(skill, 'references'), later, later);
    expect(packPluginSource(main).tarBuffer.equals(pa.tarBuffer)).toBe(true);
    expect(packSkillDir(skill).tarBuffer.equals(sa.tarBuffer)).toBe(true);
  });

  it('任一文件内容变化后 sha256 改变', () => {
    const main = pluginMainFixture();
    const a = packPluginSource(main);
    writeFileSync(join(main, 'lib', 'main.js'), '// main v2\n', 'utf8');
    const b = packPluginSource(main);
    expect(b.sha256).not.toBe(a.sha256);
  });

  it('siblings 传入顺序无关（按名称排序，产物字节一致）', () => {
    const main = pluginMainFixture();
    const sibA = siblingFixture('aa-sibling');
    const sibB = siblingFixture('zz-sibling');
    const ab = packPluginSource(main, [sibA, sibB]);
    const ba = packPluginSource(main, [sibB, sibA]);
    expect(ab.tarBuffer.equals(ba.tarBuffer)).toBe(true);
  });
});

// ── 2. 排除清单组 ─────────────────────────────────────────────────────────
describe('排除清单', () => {
  it('.tmp/、__pycache__/、*.pyc 不入包（插件域，fileCount 与回环缺席）', async () => {
    const main = pluginMainFixture();
    mkdirSync(join(main, '.tmp'), { recursive: true });
    writeFileSync(join(main, '.tmp', 'scratch.cjs'), 'junk', 'utf8');
    mkdirSync(join(main, 'scripts', '__pycache__'), { recursive: true });
    writeFileSync(join(main, 'scripts', '__pycache__', 'x.cpython-312.pyc'), 'junk', 'utf8');
    writeFileSync(join(main, 'scripts', 'tool.py'), 'print(1)', 'utf8');
    const packed = packPluginSource(main);
    // 5 文件：package.json / cordis.patch.yml / README.md / lib/main.js / scripts/tool.py
    expect(packed.fileCount).toBe(5);
    const dest = await roundTrip(packed.tarBuffer);
    expect(existsSync(join(dest, '.tmp'))).toBe(false);
    expect(existsSync(join(dest, 'scripts', '__pycache__'))).toBe(false);
    expect(existsSync(join(dest, 'scripts', 'x.cpython-312.pyc'))).toBe(false);
    expect(readFileSync(join(dest, 'scripts', 'tool.py'), 'utf8')).toBe('print(1)');
  });

  it('.tmp/、__pycache__/、*.pyc 不入包（技能域，fileCount 与回环缺席）', async () => {
    const skill = skillFixture('demo-skill');
    mkdirSync(join(skill, '.tmp'), { recursive: true });
    writeFileSync(join(skill, '.tmp', 'scratch.txt'), 'junk', 'utf8');
    mkdirSync(join(skill, '__pycache__'), { recursive: true });
    writeFileSync(join(skill, 'x.cpython-312.pyc'), 'junk', 'utf8');
    const packed = packSkillDir(skill);
    // 3 文件：SKILL.md / references/ref.md / run.py
    expect(packed.fileCount).toBe(3);
    const dest = await roundTrip(packed.tarBuffer);
    expect(existsSync(join(dest, 'demo-skill', '.tmp'))).toBe(false);
    expect(existsSync(join(dest, 'demo-skill', '__pycache__'))).toBe(false);
    expect(existsSync(join(dest, 'demo-skill', 'x.cpython-312.pyc'))).toBe(false);
  });

  it('插件域 node_modules/（依赖实体）与四类 lockfile 不入包，显式 sibling 仍落 node_modules/<name>/', async () => {
    const main = pluginMainFixture();
    mkdirSync(join(main, 'node_modules', 'some-dep'), { recursive: true });
    writeFileSync(
      join(main, 'node_modules', 'some-dep', 'package.json'),
      JSON.stringify({ name: 'some-dep' }),
      'utf8',
    );
    writeFileSync(join(main, 'node_modules', 'some-dep', 'index.js'), '// dep\n', 'utf8');
    for (const lock of [
      'pnpm-lock.yaml',
      'package-lock.json',
      'yarn.lock',
      'npm-shrinkwrap.json',
    ]) {
      writeFileSync(join(main, lock), 'lockfile: true\n', 'utf8');
    }
    const sib = siblingFixture('demo-sibling');
    const packed = packPluginSource(main, [sib]);
    // 主包 4 文件 + sibling 2 文件；依赖实体与 lockfile 全部排除
    expect(packed.fileCount).toBe(6);
    const dest = await roundTrip(packed.tarBuffer);
    expect(existsSync(join(dest, 'node_modules', 'some-dep'))).toBe(false);
    for (const lock of [
      'pnpm-lock.yaml',
      'package-lock.json',
      'yarn.lock',
      'npm-shrinkwrap.json',
    ]) {
      expect(existsSync(join(dest, lock))).toBe(false);
    }
    expectFile(
      join(dest, 'node_modules', 'demo-sibling', 'package.json'),
      join(sib, 'package.json'),
    );
    expectFile(
      join(dest, 'node_modules', 'demo-sibling', 'lib', 'index.js'),
      join(sib, 'lib', 'index.js'),
    );
  });

  it('技能域 node_modules/ 原样入包（内容体忠实）', async () => {
    const skill = skillFixture('demo-skill');
    mkdirSync(join(skill, 'node_modules', 'tiny-dep'), { recursive: true });
    writeFileSync(join(skill, 'node_modules', 'tiny-dep', 'index.js'), '// dep\n', 'utf8');
    const packed = packSkillDir(skill);
    // SKILL.md / references/ref.md / run.py / node_modules/tiny-dep/index.js
    expect(packed.fileCount).toBe(4);
    const dest = await roundTrip(packed.tarBuffer);
    expectFile(
      join(dest, 'demo-skill', 'node_modules', 'tiny-dep', 'index.js'),
      join(skill, 'node_modules', 'tiny-dep', 'index.js'),
    );
  });
});

// ── 3. 插件契约组 ─────────────────────────────────────────────────────────
describe('插件契约校验与布局', () => {
  it('单包根布局：回环后 package.json 与 cordis.patch.yml 在解包根第一层；mainName/mainVersion 返回', async () => {
    const main = pluginMainFixture();
    const packed = packPluginSource(main);
    expect(packed.mainName).toBe('demo-plugin');
    expect(packed.mainVersion).toBe('1.2.3');
    expect(packed.fileCount).toBe(4);
    const dest = await roundTrip(packed.tarBuffer);
    expectFile(join(dest, 'package.json'), join(main, 'package.json'));
    expectFile(join(dest, 'cordis.patch.yml'), join(main, 'cordis.patch.yml'));
    expectFile(join(dest, 'README.md'), join(main, 'README.md'));
    expectFile(join(dest, 'lib', 'main.js'), join(main, 'lib', 'main.js'));
  });

  it('家族布局：sibling 落 node_modules/<name>/（含 scoped 形态 node_modules/@scope/…）', async () => {
    const main = pluginMainFixture();
    const plain = siblingFixture('aa-sibling');
    const scoped = siblingFixture('@demo/scope-sibling');
    const packed = packPluginSource(main, [scoped, plain]);
    // 主包 4 + 两个 sibling 各 2
    expect(packed.fileCount).toBe(8);
    const dest = await roundTrip(packed.tarBuffer);
    expectFile(
      join(dest, 'node_modules', 'aa-sibling', 'package.json'),
      join(plain, 'package.json'),
    );
    expectFile(
      join(dest, 'node_modules', 'aa-sibling', 'lib', 'index.js'),
      join(plain, 'lib', 'index.js'),
    );
    expectFile(
      join(dest, 'node_modules', '@demo', 'scope-sibling', 'package.json'),
      join(scoped, 'package.json'),
    );
    expectFile(
      join(dest, 'node_modules', '@demo', 'scope-sibling', 'lib', 'index.js'),
      join(scoped, 'lib', 'index.js'),
    );
  });

  it('主包缺 package.json 拒绝（中文错误）', () => {
    const root = tempDir();
    expect(() => packPluginSource(root)).toThrow(/缺少 package\.json/);
  });

  it('主包 package.json 非法 JSON 拒绝（中文错误）', () => {
    const root = tempDir();
    writeFileSync(join(root, 'package.json'), '{ not json', 'utf8');
    expect(() => packPluginSource(root)).toThrow(/不是合法 JSON/);
  });

  it('主包缺 name 拒绝（中文错误）', () => {
    const root = pluginMainFixture({ name: undefined });
    expect(() => packPluginSource(root)).toThrow(/缺少非空 name/);
  });

  it('主包缺 version 拒绝（中文错误）', () => {
    const root = pluginMainFixture({ version: undefined });
    expect(() => packPluginSource(root)).toThrow(/缺少非空 version/);
  });

  it('主包缺 dsh.bundle.patch 拒绝（中文错误）', () => {
    const root = pluginMainFixture({ dsh: undefined });
    expect(() => packPluginSource(root)).toThrow(/dsh\.bundle\.patch/);
  });

  it('主包缺包根 cordis.patch.yml 拒绝（中文错误）', () => {
    const root = pluginMainFixture();
    rmSync(join(root, 'cordis.patch.yml'));
    expect(() => packPluginSource(root)).toThrow(/cordis\.patch\.yml/);
  });

  it('sibling 缺 package.json / 缺 name 拒绝（中文错误）', () => {
    const main = pluginMainFixture();
    const noPkg = tempDir();
    expect(() => packPluginSource(main, [noPkg])).toThrow(/关联包目录缺少 package\.json/);
    const noName = tempDir();
    writeFileSync(join(noName, 'package.json'), JSON.stringify({ version: '0.0.0' }), 'utf8');
    expect(() => packPluginSource(main, [noName])).toThrow(/关联包 package\.json 缺少非空 name/);
  });

  it('包名守卫：.. 段 / 绝对路径 / 反斜杠 / 空串拒绝（主包与 sibling 同规）', () => {
    expect(() => packPluginSource(pluginMainFixture({ name: '../evil' }))).toThrow(/路径穿越/);
    expect(() => packPluginSource(pluginMainFixture({ name: '..' }))).toThrow(/路径穿越/);
    expect(() => packPluginSource(pluginMainFixture({ name: '/abs-pkg' }))).toThrow(/路径穿越/);
    expect(() => packPluginSource(pluginMainFixture({ name: 'C:\\evil' }))).toThrow(/路径穿越/);
    expect(() => packPluginSource(pluginMainFixture({ name: 'back\\slash' }))).toThrow(/路径穿越/);
    // 空串在两入口均先命中「缺少非空 name」契约分支（比路径穿越文案更精确的定位）
    expect(() => packPluginSource(pluginMainFixture({ name: '' }))).toThrow(/缺少非空 name/);
    expect(() => packPluginSource(pluginMainFixture(), [siblingFixture('../sib')])).toThrow(
      /路径穿越/,
    );
  });

  it('重名拒绝：sibling 与主包同名 / siblings 彼此同名（中文错误）', () => {
    const main = pluginMainFixture();
    expect(() => packPluginSource(main, [siblingFixture('demo-plugin')])).toThrow(/重名/);
    expect(() =>
      packPluginSource(pluginMainFixture(), [siblingFixture('same'), siblingFixture('same')]),
    ).toThrow(/重名/);
  });
});

// ── 4. 技能组 ─────────────────────────────────────────────────────────────
describe('技能目录打包', () => {
  it('拍平形态：条目全部位于根直属 <name>/ 一层（回环后 <name>/SKILL.md、<name>/references/… 存在）', async () => {
    const skill = skillFixture('demo-skill');
    const packed = packSkillDir(skill);
    expect(packed.fileCount).toBe(3);
    const dest = await roundTrip(packed.tarBuffer);
    expectFile(join(dest, 'demo-skill', 'SKILL.md'), join(skill, 'SKILL.md'));
    expectFile(
      join(dest, 'demo-skill', 'references', 'ref.md'),
      join(skill, 'references', 'ref.md'),
    );
    expectFile(join(dest, 'demo-skill', 'run.py'), join(skill, 'run.py'));
    // 根下无平铺泄漏：SKILL.md 只在 <name>/ 内
    expect(existsSync(join(dest, 'SKILL.md'))).toBe(false);
  });

  it('缺根直属 SKILL.md 拒绝（中文错误）', () => {
    const root = tempDir();
    const skill = join(root, 'no-skill');
    mkdirSync(skill, { recursive: true });
    writeFileSync(join(skill, 'notes.md'), 'x', 'utf8');
    expect(() => packSkillDir(skill)).toThrow(/SKILL\.md/);
  });

  it('skillName 返回与目录 basename 一致', () => {
    expect(packSkillDir(skillFixture('data-analysis')).skillName).toBe('data-analysis');
  });

  it('目录名守卫：. 与空串拒绝（中文错误）', () => {
    expect(() => packSkillDir('.')).toThrow(/技能目录名不合法/);
    expect(() => packSkillDir('')).toThrow(/技能目录名不合法/);
  });
});

// ── 5. 兼容组（ustar 头合法性与 tar npm 包回环）───────────────────────────
describe('ustar 兼容与回环', () => {
  it('首头为合法 ustar（magic / chksum / typeflag），结尾 1024 字节全零', () => {
    const packed = packPluginSource(pluginMainFixture());
    const buf = packed.tarBuffer;
    const first = parseHeader(buf, 0);
    expect(first.magic).toBe('ustar\0');
    expect(first.chksumOk).toBe(true);
    expect(first.typeflag === '0' || first.typeflag === '5').toBe(true);
    const tail = buf.subarray(buf.length - 1024);
    expect(tail.every((b) => b === 0)).toBe(true);
  });

  it('extractTar 回环：插件域逐文件一致（含 >100 字节长路径 prefix 拆分与中文文件名 UTF-8 回环）', async () => {
    const main = pluginMainFixture();
    // 长路径夹具：总长 149 字节 > 100，触发 ustar prefix 拆分（name ≤ 100、prefix ≤ 155）
    const longDir = 'a'.repeat(80);
    const longFile = `${'b'.repeat(60)}.md`;
    mkdirSync(join(main, 'docs', longDir), { recursive: true });
    writeFileSync(join(main, 'docs', longDir, longFile), 'long path\n', 'utf8');
    // 中文文件名夹具
    writeFileSync(join(main, '说明文档.md'), '中文内容\n', 'utf8');
    // 排除项夹具：解包后应缺席
    mkdirSync(join(main, '.tmp'), { recursive: true });
    writeFileSync(join(main, '.tmp', 'scratch.cjs'), 'junk', 'utf8');
    const sib = siblingFixture('demo-sibling');
    const packed = packPluginSource(main, [sib]);
    expect(packed.fileCount).toBe(8);
    const dest = await roundTrip(packed.tarBuffer);
    // 主包在根、sibling 在 node_modules/<name>/，逐文件内容比对
    expectFile(join(dest, 'package.json'), join(main, 'package.json'));
    expectFile(join(dest, 'cordis.patch.yml'), join(main, 'cordis.patch.yml'));
    expectFile(join(dest, 'README.md'), join(main, 'README.md'));
    expectFile(join(dest, 'lib', 'main.js'), join(main, 'lib', 'main.js'));
    expectFile(join(dest, 'docs', longDir, longFile), join(main, 'docs', longDir, longFile));
    expectFile(join(dest, '说明文档.md'), join(main, '说明文档.md'));
    expectFile(
      join(dest, 'node_modules', 'demo-sibling', 'package.json'),
      join(sib, 'package.json'),
    );
    expectFile(
      join(dest, 'node_modules', 'demo-sibling', 'lib', 'index.js'),
      join(sib, 'lib', 'index.js'),
    );
    expect(existsSync(join(dest, '.tmp'))).toBe(false);
    // 长路径确实经 prefix 拆分（name 字段非全路径、prefix 字段承接目录段）
    const headers = scanHeaders(packed.tarBuffer);
    const longHeader = headers.find((h) => h.name === longFile && h.prefix === `docs/${longDir}`);
    expect(longHeader).toBeDefined();
    expect(headers.every((h) => Buffer.byteLength(h.name) <= 100)).toBe(true);
  });

  it('extractTar 回环：技能域逐文件一致（首条目为 <name> 目录项，含中文文件名）', async () => {
    const skill = skillFixture('demo-skill');
    mkdirSync(join(skill, '参考'), { recursive: true });
    writeFileSync(join(skill, '参考', '中文说明.md'), '中文技能内容\n', 'utf8');
    const packed = packSkillDir(skill);
    expect(packed.fileCount).toBe(4);
    const first = parseHeader(packed.tarBuffer, 0);
    expect(first.name).toBe('demo-skill');
    expect(first.typeflag).toBe('5');
    const dest = await roundTrip(packed.tarBuffer);
    expectFile(join(dest, 'demo-skill', 'SKILL.md'), join(skill, 'SKILL.md'));
    expectFile(
      join(dest, 'demo-skill', 'references', 'ref.md'),
      join(skill, 'references', 'ref.md'),
    );
    expectFile(join(dest, 'demo-skill', 'run.py'), join(skill, 'run.py'));
    expectFile(join(dest, 'demo-skill', '参考', '中文说明.md'), join(skill, '参考', '中文说明.md'));
  });
});

// ── 6. 边界组 ─────────────────────────────────────────────────────────────
describe('边界', () => {
  it('符号链接拒绝（Windows 无特权创建失败则跳过）', () => {
    const main = pluginMainFixture();
    const outside = tempDir();
    writeFileSync(join(outside, 'outside.txt'), 'x', 'utf8');
    // Windows 无特权创建符号链接可能失败：创建失败则本用例跳过（POSIX 与开发特权环境覆盖）
    try {
      symlinkSync(join(outside, 'outside.txt'), join(main, 'link.txt'), 'file');
    } catch {
      return;
    }
    expect(() => packPluginSource(main)).toThrow(/符号链接/);
  });

  it('体积上限：maxBytes 覆盖触发中文错误（两入口）', () => {
    const main = pluginMainFixture();
    expect(() => packPluginSource(main, [], { maxBytes: 100 })).toThrow(/超过/);
    const skill = skillFixture('demo-skill');
    expect(() => packSkillDir(skill, { maxBytes: 100 })).toThrow(/超过/);
  });

  it('MAX_EXTENSION_BYTES 常量为 64 MiB（两类同值）', () => {
    expect(MAX_EXTENSION_BYTES).toBe(64 * 1024 * 1024);
  });
});
