/**
 * @file 生成装配包锚解析与内容散列单测
 * @desc 锚解析纯函数与 enterprise 树散列行为；不覆盖 HTTP 路由。
 * @author TraeCode
 */
import { mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { buildArtifact, type TrimProfile } from '@dsh-enterprise/shared';
import { resolveArtifactGenerateAnchor } from '../../src/artifacts/generate-anchor.js';
import { hashEnterpriseTree } from '../../src/artifacts/generate-artifact.js';

describe('resolveArtifactGenerateAnchor', () => {
  it('无已封装桌面 → 409 文案', () => {
    expect(
      resolveArtifactGenerateAnchor([{ version: '1.0.0', enterprisePath: null, isCurrent: true }]),
    ).toEqual({
      ok: false,
      error: '尚无已封装的桌面安装包，请先完成桌面封装',
    });
  });

  it('有 current 下发 → 锚为 current 版本', () => {
    expect(
      resolveArtifactGenerateAnchor([
        { version: '1.0.0', enterprisePath: 'z.zip', isCurrent: false },
        { version: '2.0.0', enterprisePath: 'a.zip', isCurrent: true },
      ]),
    ).toEqual({ ok: true, desktopVersion: '2.0.0', anchorSource: 'current' });
  });

  it('无 current 时用已封装里最高版本', () => {
    expect(
      resolveArtifactGenerateAnchor([
        { version: '1.0.0', enterprisePath: 'a.zip', isCurrent: false },
        { version: '2.1.0', enterprisePath: 'b.zip', isCurrent: false },
        { version: '2.0.5', enterprisePath: 'c.zip', isCurrent: false },
      ]),
    ).toEqual({ ok: true, desktopVersion: '2.1.0', anchorSource: 'highest-packaged' });
  });
});

describe('hashEnterpriseTree', () => {
  const trim: TrimProfile = { version: 1, patches: [] };
  const plugins = mkdtempSync(join(tmpdir(), 'gen-hash-plug-'));

  beforeAll(() => {
    for (const name of ['alpha', 'beta']) {
      mkdirSync(join(plugins, name), { recursive: true });
      writeFileSync(
        join(plugins, name, 'package.json'),
        `${JSON.stringify({ name: `@local/${name}`, version: '0.0.0' }, null, 2)}\n`,
      );
    }
  });

  afterAll(() => {
    rmSync(plugins, { recursive: true, force: true });
  });

  it('enterprise 内容相同则散列相同；改插件字节则变', () => {
    const out1 = mkdtempSync(join(tmpdir(), 'gen-a-'));
    const out2 = mkdtempSync(join(tmpdir(), 'gen-b-'));
    try {
      buildArtifact(
        out1,
        trim,
        { artifactId: 't', version: '0.1.0', desktopVersion: '9.0.0' },
        { pluginsDir: plugins },
      );
      buildArtifact(
        out2,
        trim,
        { artifactId: 't', version: '0.2.0', desktopVersion: '9.0.0' },
        { pluginsDir: plugins },
      );
      const h1 = hashEnterpriseTree(out1);
      const h2 = hashEnterpriseTree(out2);
      expect(h1).toBe(h2);

      writeFileSync(join(plugins, 'alpha', 'extra.txt'), 'changed\n');
      const out3 = mkdtempSync(join(tmpdir(), 'gen-c-'));
      buildArtifact(
        out3,
        trim,
        { artifactId: 't', version: '0.3.0', desktopVersion: '9.0.0' },
        { pluginsDir: plugins },
      );
      expect(hashEnterpriseTree(out3)).not.toBe(h1);
      rmSync(out3, { recursive: true, force: true });
      rmSync(join(plugins, 'alpha', 'extra.txt'), { force: true });
    } finally {
      rmSync(out1, { recursive: true, force: true });
      rmSync(out2, { recursive: true, force: true });
    }
  });

  it('enterprise 路径不可遍历时散列返回 null（不抛出）', () => {
    const root = mkdtempSync(join(tmpdir(), 'gen-bad-'));
    writeFileSync(join(root, 'enterprise'), 'block');
    expect(hashEnterpriseTree(root)).toBeNull();
    rmSync(root, { recursive: true, force: true });
  });

  it('desktopVersion 不参与 enterprise 散列', () => {
    const out1 = mkdtempSync(join(tmpdir(), 'gen-d-'));
    const out2 = mkdtempSync(join(tmpdir(), 'gen-e-'));
    try {
      buildArtifact(
        out1,
        trim,
        { artifactId: 't', version: '0.1.0', desktopVersion: '1.0.0' },
        { pluginsDir: plugins },
      );
      buildArtifact(
        out2,
        trim,
        { artifactId: 't', version: '0.1.0', desktopVersion: '2.0.0' },
        { pluginsDir: plugins },
      );
      expect(hashEnterpriseTree(out1)).toBe(hashEnterpriseTree(out2));
      expect(readFileSync(join(out1, 'build-manifest.json'), 'utf8')).not.toBe(
        readFileSync(join(out2, 'build-manifest.json'), 'utf8'),
      );
    } finally {
      rmSync(out1, { recursive: true, force: true });
      rmSync(out2, { recursive: true, force: true });
    }
  });
});
