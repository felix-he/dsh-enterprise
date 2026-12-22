// 装配包透视纯函数单测：trim 块条目解析（客户端 renderPatchEntry 形态的逆向）、
// 组成推导（真实 buildArtifact 产物 + writeArtifactCrypto 签名清单）、
// 路径归一化边界（穿越/编码变体/符号链接）与预览判定（白名单/超限/元信息态）
// fixture 纪律：合成内容程序化生成于 os.tmpdir()，afterEach 删
import { generateKeyPairSync } from 'node:crypto';
import { mkdirSync, mkdtempSync, rmSync, symlinkSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join, resolve, sep } from 'node:path';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { buildArtifact, writeArtifactCrypto, type TrimProfile } from '@dsh-enterprise/shared';
import {
  ArtifactPathError,
  buildPreview,
  deriveComposition,
  parseTrimBlockEntries,
  PREVIEW_MAX_BYTES,
  resolveArtifactFilePath,
} from '../../src/artifacts/composition.js';

const trim: TrimProfile = {
  version: 5,
  patches: [
    { id: 'llm-deepseek-account', action: 'disable' },
    {
      id: 'desktop-product-telemetry',
      action: 'config',
      config: {
        scheduledDelayMillis: 30000,
        serviceName: 'deepseek-harness-desktop',
        serviceVersion: '!!js process.env.DSH_CLIENT_VERSION',
        endpoint: '${SERVER_URL}/api/telemetry/otlp',
        nullable: null,
        flag: true,
      },
    },
  ],
};

// 测试用 ed25519 密钥对（签名清单形态与登记产物同构；密钥内容无意义）
const { privateKey, publicKey } = generateKeyPairSync('ed25519');
const privPem = privateKey.export({ type: 'pkcs8', format: 'pem' }).toString();
const pubPem = publicKey.export({ type: 'spki', format: 'pem' }).toString();

const dirs: string[] = [];
const newDir = (): string => {
  const d = mkdtempSync(join(tmpdir(), 'art-comp-test-'));
  dirs.push(d);
  return d;
};
afterEach(() => {
  while (dirs.length > 0) rmSync(dirs.pop()!, { recursive: true, force: true });
});

describe('parseTrimBlockEntries（trim 块条目解析）', () => {
  it('disable 与 config 条目逐条解析，标量类型还原（数字/布尔/null 原生、!!js 与 ${} 串原样）', () => {
    const body = [
      '- id: llm-deepseek-account',
      '  disabled: true',
      '- id: desktop-product-telemetry',
      '  config:',
      '    scheduledDelayMillis: 30000',
      '    serviceName: deepseek-harness-desktop',
      '    serviceVersion: !!js process.env.DSH_CLIENT_VERSION',
      '    endpoint: ${SERVER_URL}/api/telemetry/otlp',
      '    nullable: null',
      '    flag: true',
    ].join('\n');
    expect(parseTrimBlockEntries(body)).toEqual(trim.patches);
  });

  it('空块与纯空白行容错（空数组）', () => {
    expect(parseTrimBlockEntries('')).toEqual([]);
    expect(parseTrimBlockEntries('\n\n')).toEqual([]);
  });

  it('config 无键值条目 → config 为空对象', () => {
    const entries = parseTrimBlockEntries('- id: bare\n  config:\n');
    expect(entries).toEqual([{ id: 'bare', action: 'config', config: {} }]);
  });

  it('游离行（未起条目的内容）丢弃不致错', () => {
    const entries = parseTrimBlockEntries('杂散行\n- id: x\n  disabled: true\n');
    expect(entries).toEqual([{ id: 'x', action: 'disable' }]);
  });
});

describe('deriveComposition（组成推导，真实构建产物）', () => {
  it('插件清单（含版本）/ 裁剪清单 / 版本锚 / 文件树（manifest 权威源）全部推导', () => {
    const outDir = newDir();
    const pluginsDir = newDir();
    // 插件夹具：两个含 package.json 的插件包 + 一个非插件包条目（应被跳过）
    for (const [name, version] of [
      ['plug-b', '0.0.1'],
      ['plug-a', '1.2.3'],
    ] as const) {
      mkdirSync(join(pluginsDir, name), { recursive: true });
      writeFileSync(
        join(pluginsDir, name, 'package.json'),
        `${JSON.stringify({ name: `@local/${name}`, version, private: true }, null, 2)}\n`,
        'utf8',
      );
    }
    mkdirSync(join(pluginsDir, 'README.md'), { recursive: true });
    writeFileSync(join(pluginsDir, 'README.md', 'README.md'), 'x', 'utf8');

    buildArtifact(
      outDir,
      trim,
      { artifactId: 'ent-test', version: '1.0.0', desktopVersion: '0.2.0-t' },
      { pluginsDir },
    );
    writeArtifactCrypto(
      outDir,
      { artifactId: 'ent-test', artifactVersion: '1.0.0' },
      privPem,
      pubPem,
    );

    const comp = deriveComposition(outDir);
    // 插件清单：确定性排序 + 非插件条目跳过
    expect(comp.plugins).toEqual([
      { name: 'plug-a', version: '1.2.3' },
      { name: 'plug-b', version: '0.0.1' },
    ]);
    // 裁剪清单与 trim-profile 源数据一致（含 plugin: 插入块不影响 trim 块提取）
    expect(comp.trims).toEqual(trim.patches);
    expect(comp.desktopVersion).toBe('0.2.0-t');
    // 文件树以签名 manifest.json 为权威源：构建产物关键文件逐项在列；
    // manifest.json / manifest.sig 自身在清单生成时被排除（登记产物固定形态）
    const paths = comp.files.map((f) => f.path);
    for (const p of [
      'build-manifest.json',
      'trim-profile.json',
      'enterprise/plugins/plug-a/package.json',
    ]) {
      expect(paths).toContain(p);
    }
    expect(paths.some((p) => p.startsWith('profiles/web/'))).toBe(false);
    expect(paths).not.toContain('manifest.json');
    expect(paths).not.toContain('manifest.sig');
    // files 条目携带 sha256/size 元信息
    const bm = comp.files.find((f) => f.path === 'build-manifest.json');
    expect(bm?.size).toBeGreaterThan(0);
    expect(bm?.sha256).toMatch(/^[0-9a-f]{64}$/);
  });

  it('历史形态（无插件、desktopVersion null）推导不报错：空清单 + null 锚容忍', () => {
    const outDir = newDir();
    buildArtifact(outDir, trim, { artifactId: 'ent-hist', version: '0.9.0' });
    writeArtifactCrypto(
      outDir,
      { artifactId: 'ent-hist', artifactVersion: '0.9.0' },
      privPem,
      pubPem,
    );

    const comp = deriveComposition(outDir);
    expect(comp.plugins).toEqual([]);
    expect(comp.desktopVersion).toBeNull();
    expect(comp.trims).toEqual(trim.patches);
    expect(comp.files.length).toBeGreaterThan(0);
  });

  it('manifest.json 缺失容忍（空文件树，不阻断其余维度）', () => {
    const outDir = newDir();
    buildArtifact(outDir, trim, { artifactId: 'ent-x', version: '1.0.0' });
    const comp = deriveComposition(outDir);
    expect(comp.files).toEqual([]);
    expect(comp.trims).toEqual(trim.patches);
  });

  it('新布局：enterprise/presets/enterprise-publish 进插件清单，其它 presets 专家不进', () => {
    const storeDir = newDir();
    for (const [name, version, under] of [
      ['suite-plug', '1.0.0', 'plugins'],
      ['enterprise-publish', '3.4.5', 'presets'],
      ['other-expert', '9.9.9', 'presets'],
    ] as const) {
      const pkgDir = join(storeDir, 'enterprise', under, name);
      mkdirSync(pkgDir, { recursive: true });
      writeFileSync(
        join(pkgDir, 'package.json'),
        `${JSON.stringify({ name: `@local/${name}`, version }, null, 2)}\n`,
        'utf8',
      );
    }
    writeFileSync(
      join(storeDir, 'trim-profile.json'),
      `${JSON.stringify({ version: 5, patches: [{ id: 'x', action: 'disable' }] }, null, 2)}\n`,
      'utf8',
    );

    const comp = deriveComposition(storeDir);
    expect(comp.plugins).toEqual([
      { name: 'enterprise-publish', version: '3.4.5' },
      { name: 'suite-plug', version: '1.0.0' },
    ]);
  });

  it('enterprise 为文件时回退旧布局（不抛错）', () => {
    const storeDir = newDir();
    writeFileSync(join(storeDir, 'enterprise'), 'not-a-directory\n', 'utf8');
    const presetsDir = join(storeDir, 'profiles', 'web', 'presets', 'legacy-from-file');
    mkdirSync(presetsDir, { recursive: true });
    writeFileSync(
      join(presetsDir, 'package.json'),
      `${JSON.stringify({ name: '@local/legacy-from-file', version: '1.1.1' }, null, 2)}\n`,
      'utf8',
    );
    writeFileSync(
      join(storeDir, 'trim-profile.json'),
      `${JSON.stringify({ version: 99, patches: [{ id: 'must-not-read', action: 'disable' }] }, null, 2)}\n`,
      'utf8',
    );

    const comp = deriveComposition(storeDir);
    expect(comp.plugins).toEqual([{ name: 'legacy-from-file', version: '1.1.1' }]);
    expect(comp.trims).toEqual([]);
    expect(comp.desktopVersion).toBeNull();
  });

  it('旧形态（无 enterprise/）：手写 profiles 与 cordis.patch.yml，不读 trim-profile.json', () => {
    const storeDir = newDir();
    const presetsDir = join(storeDir, 'profiles', 'web', 'presets', 'legacy-a');
    mkdirSync(presetsDir, { recursive: true });
    writeFileSync(
      join(presetsDir, 'package.json'),
      `${JSON.stringify({ name: '@local/legacy-a', version: '2.0.0' }, null, 2)}\n`,
      'utf8',
    );
    mkdirSync(join(storeDir, 'profiles', 'desktop'), { recursive: true });
    const trimBody = [
      '- id: llm-deepseek-account',
      '  disabled: true',
      '- id: desktop-product-telemetry',
      '  config:',
      '    scheduledDelayMillis: 30000',
      '    serviceName: deepseek-harness-desktop',
      '    serviceVersion: !!js process.env.DSH_CLIENT_VERSION',
      '    endpoint: ${SERVER_URL}/api/telemetry/otlp',
      '    nullable: null',
      '    flag: true',
    ].join('\n');
    writeFileSync(
      join(storeDir, 'profiles', 'desktop', 'cordis.patch.yml'),
      [
        '# ---- DSH-ENTERPRISE BLOCK: trim:v5 BEGIN ----',
        trimBody,
        '# ---- DSH-ENTERPRISE BLOCK: trim:v5 END ----',
        '',
      ].join('\n'),
      'utf8',
    );
    writeFileSync(
      join(storeDir, 'trim-profile.json'),
      `${JSON.stringify({ version: 99, patches: [{ id: 'must-not-read', action: 'disable' }] }, null, 2)}\n`,
      'utf8',
    );

    const comp = deriveComposition(storeDir);
    expect(comp.plugins).toEqual([{ name: 'legacy-a', version: '2.0.0' }]);
    expect(comp.trims).toEqual(trim.patches);
    expect(comp.desktopVersion).toBeNull();
    expect(comp.files).toEqual([]);
  });
});

describe('resolveArtifactFilePath（路径归一化边界）', () => {
  let root: string;

  beforeEach(() => {
    root = newDir();
    mkdirSync(join(root, 'profiles', 'desktop'), { recursive: true });
    writeFileSync(join(root, 'profiles', 'desktop', 'cordis.patch.yml'), '[]', 'utf8');
  });

  it.each([
    '../../etc/passwd', // 穿越段
    '..\\..\\x', // 反斜杠（Windows 风格穿越）
    '/abs', // 绝对路径
    'a/../b', // 中段穿越
    'a\\b', // 反斜杠
    'a\0b', // NUL 字符
    '', // 空串
    'a//b', // 空段
    './x', // 规整段
    'a'.repeat(513), // 超长
  ])('拒绝非法相对路径 %s', (rel) => {
    expect(() => resolveArtifactFilePath(root, rel)).toThrow(ArtifactPathError);
  });

  it('拒绝 URL 编码穿越变体（校验发生在解码后字符串上）', () => {
    expect(() => resolveArtifactFilePath(root, decodeURIComponent('%2e%2e/%2e%2e/.env'))).toThrow(
      ArtifactPathError,
    );
    expect(() => resolveArtifactFilePath(root, decodeURIComponent('..%2f..%2f.env'))).toThrow(
      ArtifactPathError,
    );
  });

  it('合法相对路径放行且结果落在根内', () => {
    const abs = resolveArtifactFilePath(root, 'profiles/desktop/cordis.patch.yml');
    expect(abs.startsWith(resolve(root) + sep)).toBe(true);
    expect(abs).toBe(join(resolve(root), 'profiles', 'desktop', 'cordis.patch.yml'));
  });

  it('不存在的合法路径放行（404 语义交由调用方）', () => {
    expect(resolveArtifactFilePath(root, 'no-such.txt')).toBe(join(resolve(root), 'no-such.txt'));
  });

  it('拒绝符号链接（本机无法创建 symlink 时跳过）', () => {
    const target = join(root, 'profiles', 'desktop', 'cordis.patch.yml');
    const link = join(root, 'link.yml');
    try {
      symlinkSync(target, link, 'file');
    } catch (err) {
      console.warn(
        `跳过符号链接断言（本机无法创建 symlink：${(err as NodeJS.ErrnoException).code}）`,
      );
      return;
    }
    expect(() => resolveArtifactFilePath(root, 'link.yml')).toThrow(ArtifactPathError);
  });
});

describe('buildPreview（预览判定：白名单/超限/元信息态）', () => {
  it('白名单文本未超限 → 返回内容与元信息', () => {
    const buf = Buffer.from('# patch\n[]\n', 'utf8');
    const p = buildPreview('profiles/desktop/cordis.patch.yml', buf);
    expect(p.content).toBe('# patch\n[]\n');
    expect(p.size).toBe(buf.length);
    expect(p.sha256).toMatch(/^[0-9a-f]{64}$/);
  });

  it('扩展名大小写不敏感 + 逐扩展名白名单判定', () => {
    for (const ext of [
      '.yml',
      '.yaml',
      '.json',
      '.md',
      '.txt',
      '.js',
      '.mjs',
      '.ts',
      '.css',
      '.html',
      '.YML',
      '.Json',
    ]) {
      expect(buildPreview(`a/b${ext}`, Buffer.from('x')).content).toBe('x');
    }
    for (const name of ['logo.bin', 'logo.png', 'noext', 'dir.v2/file']) {
      expect(buildPreview(name, Buffer.from('x')).content).toBeUndefined();
    }
  });

  it('超 256 KiB 的文本文件 → 仅元信息（内容字段不返回）', () => {
    const big = Buffer.alloc(PREVIEW_MAX_BYTES + 1, 0x61);
    const p = buildPreview('fxt/big.txt', big);
    expect(p.content).toBeUndefined();
    expect(p.size).toBe(PREVIEW_MAX_BYTES + 1);
  });

  it('恰好等于上限 → 内容返回（上限为闭区间）', () => {
    const edge = Buffer.alloc(PREVIEW_MAX_BYTES, 0x61);
    expect(buildPreview('edge.txt', edge).content).toHaveLength(PREVIEW_MAX_BYTES);
  });
});
