/**
 * @file 消费详情域单测
 * @desc decorateEntryDetail 装饰矩阵（技能安装标记命中/旧版本可升级/本机自建同名/
 *   未装、插件包版本命中/缺失、碰撞预检三分支、latestVersion 取版本链首、展示字段
 *   缺席省略）与 describeMarketEntry 本地环境短路分支。夹具全部为 mkdtempSync 临时
 *   目录（beforeEach 建、afterEach 清），不发网络——fetchEntryDetail 的网络面（匿名
 *   拉取与响应形态校验）由 verify-extension-market 对真 server 覆盖（项目既有分工：
 *   单测覆盖纯函数面与本地短路分支，网络契约面归 verify）。
 * @author felix-he
 */
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import process from 'node:process';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { decorateEntryDetail, describeMarketEntry } from '../lib/market.js';

// 临时目录即假 DSH_HOME（skills 根与桌面 node_modules 均在其下）
let dir;

beforeEach(() => {
  dir = mkdtempSync(join(tmpdir(), 'dsh-market-detail-'));
});

afterEach(() => {
  rmSync(dir, { recursive: true, force: true });
  dir = undefined;
});

// 技能目录夹具：SKILL.md + 可选安装标记（只建目录不写标记 = 本机自建）
function writeSkillDir(name, markerContent) {
  const skillDir = join(dir, 'skills', name);
  mkdirSync(skillDir, { recursive: true });
  writeFileSync(
    join(skillDir, 'SKILL.md'),
    `---\nname: ${name}\ndescription: 测试技能\n---\n# ${name}\n`,
    'utf8',
  );
  if (markerContent !== undefined) {
    writeFileSync(join(skillDir, '.market-install.json'), markerContent, 'utf8');
  }
  return skillDir;
}

// 插件包夹具：桌面 node_modules 下的包目录
function writePluginPkg(name, version) {
  const pkgDir = join(dir, 'profiles', 'desktop', 'node_modules', ...name.split('/'));
  mkdirSync(pkgDir, { recursive: true });
  writeFileSync(join(pkgDir, 'package.json'), JSON.stringify({ name, version }), 'utf8');
  return pkgDir;
}

// 详情夹具：匿名详情端点响应经 fetchEntryDetail 校验后的 detail 形态（versions 为
// published 链，createdAt desc——链首即最新；行内含来源元数据，装饰层透传不裁剪）
function detailPayload(type, name, versions, extra = {}) {
  return {
    id: `00000000-0000-0000-0000-00000000${type === 'skill' ? 'aaaa' : 'bbbb'}`,
    type,
    name,
    displayName: extra.displayName ?? null,
    description: extra.description ?? null,
    versions: versions.map((v) => ({
      version: v,
      status: 'published',
      sha256: 'f'.repeat(64),
      size: 100,
      createdAt: '2026-01-01T00:00:00.000Z',
      origin: 'inhouse',
      downloadUrl: `/api/extensions/id-${name}/versions/${v}/download`,
    })),
  };
}

describe('decorateEntryDetail（技能装饰矩阵）', () => {
  it('标记命中同版本：installed、无 upgradable、collision market（priorVersion 同版）', () => {
    writeSkillDir('same-ver', JSON.stringify({ entryId: 'id-1', version: '2' }));
    const detail = detailPayload('skill', 'same-ver', ['2', '1']);
    const value = decorateEntryDetail(detail, dir);
    expect(value).toEqual({
      entry: {
        id: detail.id,
        type: 'skill',
        name: 'same-ver',
        versions: detail.versions,
      },
      installed: true,
      installedVersion: '2',
      latestVersion: '2',
      collision: { kind: 'market', priorVersion: '2' },
    });
  });

  it('标记旧版本：upgradable true、collision market（priorVersion 旧版）', () => {
    writeSkillDir('older-ver', JSON.stringify({ entryId: 'id-2', version: '1' }));
    const value = decorateEntryDetail(detailPayload('skill', 'older-ver', ['3', '2', '1']), dir);
    expect(value.installed).toBe(true);
    expect(value.installedVersion).toBe('1');
    expect(value.latestVersion).toBe('3');
    expect(value.upgradable).toBe(true);
    expect(value.collision).toEqual({ kind: 'market', priorVersion: '1' });
  });

  it('本机自建同名目录无标记：installed false、collision local', () => {
    writeSkillDir('self-built');
    const value = decorateEntryDetail(detailPayload('skill', 'self-built', ['1']), dir);
    expect(value.installed).toBe(false);
    expect(value.installedVersion).toBeUndefined();
    expect(value.upgradable).toBeUndefined();
    expect(value.collision).toEqual({ kind: 'local' });
  });

  it('本机无同名目录：installed false、collision fresh', () => {
    const value = decorateEntryDetail(detailPayload('skill', 'new-skill', ['1']), dir);
    expect(value.installed).toBe(false);
    expect(value.installedVersion).toBeUndefined();
    expect(value.collision).toEqual({ kind: 'fresh' });
  });

  it('latestVersion 取版本链首（createdAt desc 链首即最新）', () => {
    const value = decorateEntryDetail(detailPayload('skill', 'chain-skill', ['5', '4', '3']), dir);
    expect(value.latestVersion).toBe('5');
  });

  it('展示字段缺席省略；versions 行透传服务端原行（含来源元数据，不裁剪）', () => {
    writeSkillDir('plain-skill', JSON.stringify({ entryId: 'id-3', version: '1' }));
    const detail = detailPayload('skill', 'plain-skill', ['1'], { displayName: '展示名' });
    const value = decorateEntryDetail(detail, dir);
    expect(value.entry.displayName).toBe('展示名');
    expect(value.entry.description).toBeUndefined();
    expect('description' in value.entry).toBe(false);
    expect(value.entry.versions).toEqual(detail.versions);
  });
});

describe('decorateEntryDetail（插件装饰矩阵）', () => {
  it('包版本命中：installed + installedVersion；缺失：未安装；collision 恒 null', () => {
    writePluginPkg('demo-plugin', '1.0.0');
    const hit = decorateEntryDetail(detailPayload('plugin', 'demo-plugin', ['1.0.0']), dir);
    expect(hit.installed).toBe(true);
    expect(hit.installedVersion).toBe('1.0.0');
    expect(hit.upgradable).toBeUndefined();
    expect(hit.collision).toBeNull();
    const miss = decorateEntryDetail(detailPayload('plugin', 'missing-plugin', ['1.0.0']), dir);
    expect(miss.installed).toBe(false);
    expect(miss.installedVersion).toBeUndefined();
    expect(miss.collision).toBeNull();
  });

  it('包版本旧于链首：upgradable true、collision 仍为 null', () => {
    writePluginPkg('older-plugin', '0.9.0');
    const value = decorateEntryDetail(detailPayload('plugin', 'older-plugin', ['1.0.0']), dir);
    expect(value.installed).toBe(true);
    expect(value.installedVersion).toBe('0.9.0');
    expect(value.latestVersion).toBe('1.0.0');
    expect(value.upgradable).toBe(true);
    expect(value.collision).toBeNull();
  });

  it('包版本新于链首：localAhead、不可 upgradable', () => {
    writePluginPkg('ahead-plugin', '0.5.56');
    const value = decorateEntryDetail(detailPayload('plugin', 'ahead-plugin', ['0.5.45']), dir);
    expect(value.localAhead).toBe(true);
    expect(value.upgradable).toBeUndefined();
    expect(value.installedVersion).toBe('0.5.56');
    expect(value.latestVersion).toBe('0.5.45');
  });
});

describe('describeMarketEntry（本地环境分支，网络面由 verify 覆盖）', () => {
  it('缺 DSH_HOME → 中文错误（先于网络）', async () => {
    const prev = process.env.DSH_HOME;
    delete process.env.DSH_HOME;
    try {
      const res = await describeMarketEntry({ id: '00000000-0000-0000-0000-00000000aaaa' });
      expect(res.ok).toBe(false);
      expect(res.message).toContain('DSH_HOME');
    } finally {
      if (prev !== undefined) process.env.DSH_HOME = prev;
    }
  });

  it('缺 id → 中文错误（先于网络）', async () => {
    const res = await describeMarketEntry({ dshHome: dir, serverUrl: 'http://127.0.0.1:1' });
    expect(res.ok).toBe(false);
    expect(res.message).toBe('缺少条目标识（id），无法读取详情');
  });

  it('id 非非空字符串 → 中文错误（先于网络）', async () => {
    for (const id of ['', undefined, 123]) {
      const res = await describeMarketEntry({ dshHome: dir, serverUrl: 'http://127.0.0.1:1', id });
      expect(res.ok).toBe(false);
      expect(res.message).toBe('缺少条目标识（id），无法读取详情');
    }
  });
});
