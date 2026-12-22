// 打包器单测：契约校验 / 排除清单 / customSkillDirs 两种表达形态改写 / 确定性 / 源目录零改动
import { mkdtempSync, mkdirSync, readFileSync, rmSync, symlinkSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterEach, describe, expect, it } from 'vitest';
import { packBundle, rewritePatchYaml, validateBundleDir } from '../lib/pack.js';

let dir;

afterEach(() => {
  if (dir) rmSync(dir, { recursive: true, force: true });
  dir = undefined;
});

// 开发面产出形态夹具（官方 knowledge-cards 实证形态的极简版）
function devFaceBundle(presetId, patchYaml) {
  dir = mkdtempSync(join(tmpdir(), 'dsh-pack-test-'));
  const root = join(dir, presetId);
  mkdirSync(join(root, 'skills', 'demo'), { recursive: true });
  writeFileSync(join(root, 'skills', 'demo', 'SKILL.md'), '# demo\n', 'utf8');
  writeFileSync(
    join(root, 'package.json'),
    `${JSON.stringify({ name: `@local/dsh-${presetId}-preset`, version: '1.0.0', private: true, type: 'module', dsh: { bundle: { patch: './cordis.patch.yml' } } }, null, 2)}\n`,
    'utf8',
  );
  writeFileSync(join(root, 'cordis.patch.yml'), patchYaml, 'utf8');
  return root;
}

// 官方 knowledge-cards 实证的 IIFE 双形态（调用式 + 拼接式并存）
const IIFE_PATCH = (id) => `- insert:
    - id: preset-${id}
      name: '@deepseek-ai/dsh-agent-preset'
      config:
        plugins:
          - id: skill-filesystem
            name: '@deepseek-ai/dsh-skill-filesystem'
            config:
              customSkillDirs:
                - !!js |-
                    (() => {
                      if (typeof dshHomePath === 'function') {
                        try { return dshHomePath('preset-bundles', '${id}', 'skills') } catch {}
                      }
                      const home = process.env.DSH_HOME || ((process.env.USERPROFILE || '') + '/.dsh')
                      return String(home).replace(/[\\\\/]+$/, '') + '/preset-bundles/${id}/skills'
                    })()
`;

// ustar 头解析子集：name / magic / chksum 复算
function parseHeader(buf, offset) {
  const block = buf.subarray(offset, offset + 512);
  const name = block.subarray(0, 100).toString('utf8').replace(/\0.*$/s, '');
  const prefix = block.subarray(345, 500).toString('utf8').replace(/\0.*$/s, '');
  const entryName = prefix ? `${prefix}/${name}` : name;
  const magic = block.subarray(257, 263).toString('ascii');
  const typeflag = String.fromCharCode(block[156]);
  const sizeField = block.subarray(124, 136).toString('ascii');
  const size = parseInt(sizeField.replace(/[^0-7]/g, ''), 8) || 0;
  let sum = 0;
  for (let i = 0; i < 512; i++) sum += i >= 148 && i < 156 ? 32 : block[i];
  const declared = parseInt(block.subarray(148, 154).toString('ascii'), 8);
  return { name: entryName, magic, typeflag, size, chksumOk: sum === declared };
}

function readUstarFile(buf, wantPath) {
  let offset = 0;
  while (offset + 512 <= buf.length) {
    const h = parseHeader(buf, offset);
    if (h.magic !== 'ustar\0' || h.name === '') break;
    offset += 512;
    if (h.typeflag === '0' || h.typeflag === '\0') {
      const content = buf.subarray(offset, offset + h.size);
      const pad = (512 - (h.size % 512)) % 512;
      offset += h.size + pad;
      if (h.name === wantPath) return content.toString('utf8');
    }
  }
  return null;
}

describe('validateBundleDir（契约校验）', () => {
  it('开发面形态通过', () => {
    const root = devFaceBundle('demo-expert', IIFE_PATCH('demo-expert'));
    const r = validateBundleDir(root, 'demo-expert');
    expect(r.ok).toBe(true);
    expect(r.patchYaml).toContain('preset-bundles');
  });

  it('package name 不符开发面契约（@local/dsh-<id>-preset）拒绝', () => {
    const root = devFaceBundle('demo-expert', IIFE_PATCH('demo-expert'));
    writeFileSync(
      join(root, 'package.json'),
      `${JSON.stringify({ name: '@local/demo-expert', dsh: { bundle: { patch: './cordis.patch.yml' } } })}\n`,
      'utf8',
    );
    expect(validateBundleDir(root, 'demo-expert').ok).toBe(false);
  });

  it('缺 dsh.bundle.patch 声明拒绝', () => {
    const root = devFaceBundle('demo-expert', IIFE_PATCH('demo-expert'));
    writeFileSync(
      join(root, 'package.json'),
      `${JSON.stringify({ name: '@local/dsh-demo-expert-preset' })}\n`,
      'utf8',
    );
    expect(validateBundleDir(root, 'demo-expert').ok).toBe(false);
  });

  it('缺 package.json / cordis.patch.yml 拒绝', () => {
    dir = mkdtempSync(join(tmpdir(), 'dsh-pack-test-'));
    expect(validateBundleDir(dir, 'x').ok).toBe(false);
  });
});

describe('rewritePatchYaml（customSkillDirs 路径段改写）', () => {
  it('两种表达形态均改写为 enterprise/presets（knowledge-cards IIFE 实证形态）', () => {
    const { yaml } = rewritePatchYaml(IIFE_PATCH('demo-expert'));
    expect(yaml).toContain("dshHomePath('enterprise', 'presets', 'demo-expert', 'skills')");
    expect(yaml).toContain("+ '/enterprise/presets/demo-expert/skills'");
    expect(yaml).not.toContain('preset-bundles');
  });

  it('双引号与反斜杠变体同样改写', () => {
    const { yaml } = rewritePatchYaml(
      `x: dshHomePath("preset-bundles", "demo", "skills")\ny: join(home, "preset-bundles\\\\demo\\\\skills")\n`,
    );
    expect(yaml).toContain('dshHomePath("enterprise", "presets", "demo", "skills")');
    expect(yaml).toContain('"enterprise/presets\\\\demo\\\\skills"');
  });

  it('无关内容（preset-skills 旧迁移形态）不动', () => {
    const src = "path: home + '/preset-skills/product-design/skills'\n";
    expect(rewritePatchYaml(src).yaml).toBe(src);
  });

  it('幂等：改写后的文本再改写不变', () => {
    const once = rewritePatchYaml(IIFE_PATCH('demo-expert')).yaml;
    const twice = rewritePatchYaml(once);
    expect(twice.changed).toBe(false);
    expect(twice.yaml).toBe(once);
  });
});

describe('packBundle（打包事务）', () => {
  it('排除清单生效：.tmp/、__pycache__/、*.pyc 不入包', () => {
    const root = devFaceBundle('demo-expert', IIFE_PATCH('demo-expert'));
    mkdirSync(join(root, '.tmp'), { recursive: true });
    writeFileSync(join(root, '.tmp', 'scratch.cjs'), 'junk', 'utf8');
    mkdirSync(join(root, 'scripts', '__pycache__'), { recursive: true });
    writeFileSync(join(root, 'scripts', '__pycache__', 'x.cpython-312.pyc'), 'junk', 'utf8');
    writeFileSync(join(root, 'scripts', 'tool.py'), 'print(1)', 'utf8');
    const packed = packBundle(root, 'demo-expert');
    // 4 文件：package.json / cordis.patch.yml / skills/demo/SKILL.md / scripts/tool.py
    expect(packed.fileCount).toBe(4);
  });

  it('确定性：同目录重复打包字节一致（mtime=0 / 排序 / mode 规范化）', () => {
    const root = devFaceBundle('demo-expert', IIFE_PATCH('demo-expert'));
    const a = packBundle(root, 'demo-expert');
    const b = packBundle(root, 'demo-expert');
    expect(a.tarBuffer.equals(b.tarBuffer)).toBe(true);
    expect(a.sha256).toBe(b.sha256);
  });

  it('源目录零改动：cordis.patch.yml 落盘内容保持 preset-bundles 形态', () => {
    const root = devFaceBundle('demo-expert', IIFE_PATCH('demo-expert'));
    packBundle(root, 'demo-expert');
    expect(readFileSync(join(root, 'cordis.patch.yml'), 'utf8')).toContain('preset-bundles');
  });

  it('patchYaml 输出为改写后全文；tar 头为合法 ustar（magic/chksum）', () => {
    const root = devFaceBundle('demo-expert', IIFE_PATCH('demo-expert'));
    const packed = packBundle(root, 'demo-expert');
    expect(packed.patchYaml).toContain(
      "dshHomePath('enterprise', 'presets', 'demo-expert', 'skills')",
    );
    const buf = packed.tarBuffer;
    const first = parseHeader(buf, 0);
    expect(first.magic).toBe('ustar\0');
    expect(first.chksumOk).toBe(true);
    expect(first.typeflag === '0' || first.typeflag === '5').toBe(true);
    // 结尾双零块
    const tail = buf.subarray(buf.length - 1024);
    expect(tail.every((b) => b === 0)).toBe(true);
  });

  it('tar 内 cordis.patch.yml 为改写后形态，源目录仍保持 preset-bundles', () => {
    const root = devFaceBundle('demo-expert', IIFE_PATCH('demo-expert'));
    const packed = packBundle(root, 'demo-expert');
    const inTar = readUstarFile(packed.tarBuffer, 'cordis.patch.yml');
    expect(inTar).not.toBeNull();
    expect(inTar).toContain("dshHomePath('enterprise', 'presets', 'demo-expert', 'skills')");
    expect(inTar).toContain("'/enterprise/presets/demo-expert/skills'");
    expect(inTar).not.toContain('preset-bundles');
    expect(readFileSync(join(root, 'cordis.patch.yml'), 'utf8')).toContain('preset-bundles');
  });

  it('体积上限预检：超限抛中文错误', () => {
    const root = devFaceBundle('demo-expert', IIFE_PATCH('demo-expert'));
    expect(() => packBundle(root, 'demo-expert', { maxBytes: 100 })).toThrow(/超过/);
  });

  it('符号链接拒绝', () => {
    const root = devFaceBundle('demo-expert', IIFE_PATCH('demo-expert'));
    writeFileSync(join(dir, 'outside.txt'), 'x', 'utf8');
    // Windows 无特权创建符号链接可能失败：创建失败则本用例跳过（POSIX 与开发特权环境覆盖）
    try {
      symlinkSync(join(dir, 'outside.txt'), join(root, 'link.txt'), 'file');
    } catch {
      return; // 环境不支持创建符号链接（Windows 无特权）：跳过
    }
    expect(() => packBundle(root, 'demo-expert')).toThrow(/符号链接/);
  });
});
