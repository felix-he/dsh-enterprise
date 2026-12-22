// 消费浏览域单测：技能安装标记枚举 / 本机插件版本读取 / 目录装饰（状态判据、孤儿、排序、
// 空展示字段省略）/ 关键词过滤，以及 plugin_market 工具壳结构断言（参数面 / 输出 schema /
// render 分支文案）。夹具全部为 mkdtempSync 临时目录（beforeEach 建、afterEach 清），不依赖
// 环境变量、不发网络——browseMarket 的网络面由 verify-extension-market 对真 server 覆盖。
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import {
  decorateCatalog,
  filterEntries,
  readLocalPluginVersion,
  readSkillInstallMarkers,
} from '../lib/market.js';
import { pluginMarketTool } from '../lib/market-tool.js';

// 临时目录即假 DSH_HOME（skills 根与桌面 node_modules 均在其下）
let dir;

beforeEach(() => {
  dir = mkdtempSync(join(tmpdir(), 'dsh-market-browse-'));
});

afterEach(() => {
  rmSync(dir, { recursive: true, force: true });
  dir = undefined;
});

// 技能目录夹具：SKILL.md + 可选安装标记（content 传原始字符串以覆盖损坏形态）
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

// 插件包夹具：桌面 node_modules 下的包目录（scoped 名按路径段展开）
function writePluginPkg(name, version, rawPkgText) {
  const pkgDir = join(dir, 'profiles', 'desktop', 'node_modules', ...name.split('/'));
  mkdirSync(pkgDir, { recursive: true });
  writeFileSync(
    join(pkgDir, 'package.json'),
    rawPkgText ?? JSON.stringify({ name, version }),
    'utf8',
  );
  return pkgDir;
}

// 目录行夹具：匿名目录端点 extensions 行形态（latest = 最新已发布版本）
function catalogRow(type, name, version, extra = {}) {
  return {
    id: `00000000-0000-0000-0000-00000000${type === 'skill' ? 'aaaa' : 'bbbb'}`,
    type,
    name,
    displayName: extra.displayName ?? null,
    description: extra.description ?? null,
    latest: {
      version,
      sha256: 'f'.repeat(64),
      size: 100,
      createdAt: '2026-01-01T00:00:00.000Z',
      downloadUrl: `/api/extensions/id-${name}/versions/${version}/download`,
    },
  };
}

describe('readSkillInstallMarkers（技能安装标记枚举）', () => {
  it('合法标记入映射（entryId + version）', () => {
    writeSkillDir('market-skill', JSON.stringify({ entryId: 'id-1', version: '1' }));
    const markers = readSkillInstallMarkers(dir);
    expect(markers.get('market-skill')).toEqual({ entryId: 'id-1', version: '1' });
  });

  it('无标记目录与平铺文件不入枚举', () => {
    writeSkillDir('market-skill', JSON.stringify({ entryId: 'id-1', version: '1' }));
    mkdirSync(join(dir, 'skills', 'plain-skill'), { recursive: true });
    writeFileSync(join(dir, 'skills', 'flat.md'), '---\n---\n', 'utf8');
    const markers = readSkillInstallMarkers(dir);
    expect(markers.size).toBe(1);
    expect(markers.has('plain-skill')).toBe(false);
  });

  it('非法 JSON 标记跳过（不毒化浏览）', () => {
    writeSkillDir('bad-json', '{ not-json');
    expect(readSkillInstallMarkers(dir).size).toBe(0);
  });

  it('缺 entryId/version 或非对象标记跳过', () => {
    writeSkillDir('no-entry-id', JSON.stringify({ version: '1' }));
    writeSkillDir('no-version', JSON.stringify({ entryId: 'id-1' }));
    writeSkillDir('not-object', '"plain string"');
    writeSkillDir('array-marker', '["a"]');
    expect(readSkillInstallMarkers(dir).size).toBe(0);
  });

  it('skills 根不存在 → 空映射', () => {
    expect(readSkillInstallMarkers(join(dir, 'no-such-root')).size).toBe(0);
  });
});

describe('readLocalPluginVersion（本机插件版本读取）', () => {
  it('包存在返回 version', () => {
    writePluginPkg('demo-plugin', '1.2.0');
    expect(readLocalPluginVersion(dir, 'demo-plugin')).toBe('1.2.0');
  });

  it('scoped 包按路径段展开', () => {
    writePluginPkg('@scope/pkg', '2.0.0');
    expect(readLocalPluginVersion(dir, '@scope/pkg')).toBe('2.0.0');
  });

  it('缺包返回 null', () => {
    expect(readLocalPluginVersion(dir, 'missing-plugin')).toBeNull();
  });

  it('package.json 损坏或无 version 返回 null', () => {
    writePluginPkg('corrupt-plugin', '1.0.0', '{ not-json');
    writePluginPkg('no-version-plugin', undefined);
    expect(readLocalPluginVersion(dir, 'corrupt-plugin')).toBeNull();
    expect(readLocalPluginVersion(dir, 'no-version-plugin')).toBeNull();
  });

  it('穿越形态名拒绝（返回 null 不触文件系统）', () => {
    expect(readLocalPluginVersion(dir, '../escape')).toBeNull();
    expect(readLocalPluginVersion(dir, 'a/../../b')).toBeNull();
  });

  it('web profile 读 profiles/web/node_modules', () => {
    const pkgDir = join(dir, 'profiles', 'web', 'node_modules', 'demo-web-plugin');
    mkdirSync(pkgDir, { recursive: true });
    writeFileSync(
      join(pkgDir, 'package.json'),
      JSON.stringify({ name: 'demo-web-plugin', version: '3.0.0' }),
      'utf8',
    );
    expect(readLocalPluginVersion(dir, 'demo-web-plugin', 'web')).toBe('3.0.0');
    expect(readLocalPluginVersion(dir, 'demo-web-plugin')).toBeNull();
    expect(readLocalPluginVersion(dir, 'demo-web-plugin', 'desktop')).toBeNull();
  });

  it('非法 profile 返回 null（与缺包同形）', () => {
    writePluginPkg('still-desktop', '1.0.0');
    expect(readLocalPluginVersion(dir, 'still-desktop', 'bad')).toBeNull();
    expect(readLocalPluginVersion(dir, 'still-desktop', '')).toBeNull();
  });
});

describe('decorateCatalog（目录装饰：状态判据 + 孤儿 + 排序）', () => {
  it('技能同版本：已安装无 upgradable；异版本：可升级', () => {
    writeSkillDir('same-ver', JSON.stringify({ entryId: 'id-1', version: '2' }));
    writeSkillDir('older-ver', JSON.stringify({ entryId: 'id-2', version: '1' }));
    const { entries } = decorateCatalog(
      [catalogRow('skill', 'same-ver', '2'), catalogRow('skill', 'older-ver', '2')],
      dir,
    );
    expect(entries.find((e) => e.name === 'same-ver')).toEqual({
      id: '00000000-0000-0000-0000-00000000aaaa',
      type: 'skill',
      name: 'same-ver',
      latestVersion: '2',
      sizeBytes: 100,
      installed: true,
      installedVersion: '2',
    });
    expect(entries.find((e) => e.name === 'older-ver')).toEqual({
      id: '00000000-0000-0000-0000-00000000aaaa',
      type: 'skill',
      name: 'older-ver',
      latestVersion: '2',
      sizeBytes: 100,
      installed: true,
      installedVersion: '1',
      upgradable: true,
    });
  });

  it('本机自建同名技能无标记 → 未安装（标记是安装态唯一判据）', () => {
    writeSkillDir('self-built');
    const { entries } = decorateCatalog([catalogRow('skill', 'self-built', '1')], dir);
    expect(entries.find((e) => e.name === 'self-built')).toEqual({
      id: '00000000-0000-0000-0000-00000000aaaa',
      type: 'skill',
      name: 'self-built',
      latestVersion: '1',
      sizeBytes: 100,
      installed: false,
    });
  });

  it('插件同版本已安装；异版本可升级；未装未安装', () => {
    writePluginPkg('same-plugin', '1.0.0');
    writePluginPkg('older-plugin', '0.9.0');
    const rows = [
      catalogRow('plugin', 'same-plugin', '1.0.0'),
      catalogRow('plugin', 'older-plugin', '1.0.0'),
      catalogRow('plugin', 'missing-plugin', '1.0.0'),
    ];
    const { entries } = decorateCatalog(rows, dir);
    expect(entries.find((e) => e.name === 'same-plugin')).toEqual({
      id: '00000000-0000-0000-0000-00000000bbbb',
      type: 'plugin',
      name: 'same-plugin',
      latestVersion: '1.0.0',
      sizeBytes: 100,
      installed: true,
      installedVersion: '1.0.0',
    });
    expect(entries.find((e) => e.name === 'older-plugin')).toMatchObject({
      installedVersion: '0.9.0',
      upgradable: true,
    });
    expect(entries.find((e) => e.name === 'missing-plugin')).toMatchObject({
      installed: false,
    });
    expect(entries.find((e) => e.name === 'missing-plugin').installedVersion).toBeUndefined();
  });

  it('插件本机版本新于目录：localAhead、不可 upgradable', () => {
    writePluginPkg('ahead-plugin', '0.5.56');
    const { entries } = decorateCatalog([catalogRow('plugin', 'ahead-plugin', '0.5.45')], dir);
    expect(entries.find((e) => e.name === 'ahead-plugin')).toMatchObject({
      installed: true,
      installedVersion: '0.5.56',
      latestVersion: '0.5.45',
      localAhead: true,
    });
    expect(entries.find((e) => e.name === 'ahead-plugin').upgradable).toBeUndefined();
  });

  it('孤儿：本机标记名不在目录已发布技能集合 → orphaned（仅技能域）', () => {
    writeSkillDir('ghost-skill', JSON.stringify({ entryId: 'id-gone', version: '3' }));
    writePluginPkg('gone-plugin', '1.0.0'); // 插件无标记通道：不留孤儿
    const { entries, orphaned } = decorateCatalog([catalogRow('skill', 'live-skill', '1')], dir);
    expect(entries.map((e) => e.name)).toEqual(['live-skill']);
    expect(orphaned).toEqual([{ name: 'ghost-skill', installedVersion: '3' }]);
  });

  it('展示字段 null 省略；排序技能组在前、组内名称升序；未知类型行跳过', () => {
    const rows = [
      catalogRow('plugin', 'a-plugin', '1.0.0', { description: '插件描述' }),
      catalogRow('skill', 'z-skill', '1'),
      catalogRow('skill', 'a-skill', '1', { displayName: '展示名' }),
      catalogRow('app', 'future-type', '9.9.9'),
    ];
    const { entries } = decorateCatalog(rows, dir);
    expect(entries.map((e) => e.name)).toEqual(['a-skill', 'z-skill', 'a-plugin']);
    expect(entries.find((e) => e.name === 'a-skill').displayName).toBe('展示名');
    expect(entries.find((e) => e.name === 'z-skill').description).toBeUndefined();
    expect(entries.find((e) => e.name === 'a-plugin').displayName).toBeUndefined();
  });
});

describe('filterEntries（关键词过滤）', () => {
  const entries = [
    { type: 'skill', name: 'memo-skill', displayName: '记忆助手', description: '助记技能' },
    { type: 'plugin', name: 'calc-plugin', description: '统计插件' },
    { type: 'skill', name: 'plain-skill' },
  ];

  it('name 命中（大小写不敏感）', () => {
    expect(filterEntries(entries, 'MEMO').map((e) => e.name)).toEqual(['memo-skill']);
  });

  it('displayName 与 description 命中', () => {
    expect(filterEntries(entries, '记忆').map((e) => e.name)).toEqual(['memo-skill']);
    expect(filterEntries(entries, '统计').map((e) => e.name)).toEqual(['calc-plugin']);
  });

  it('空白关键词视同缺省（全量）；无命中为空', () => {
    expect(filterEntries(entries, '   ')).toHaveLength(3);
    expect(filterEntries(entries, '')).toHaveLength(3);
    expect(filterEntries(entries, 'zzz-no-hit')).toHaveLength(0);
  });
});

describe('plugin_market 工具壳（结构断言）', () => {
  const tool = pluginMarketTool();

  it('name 与参数面：keyword 可选、无必填参数', () => {
    expect(tool.name).toBe('plugin_market');
    expect(tool.parameters.keyword.type).toBe('string');
    expect(tool.parameters.keyword.required).toBeUndefined();
    expect(Object.keys(tool.parameters)).toEqual(['keyword']);
  });

  it('输出 schema：成功分支（entries/orphaned/note）+ 错误分支（error/message）', () => {
    const schema = tool.output.schema;
    expect(schema.oneOf).toHaveLength(2);
    const [success, failure] = schema.oneOf;
    expect(Object.keys(success.properties).sort()).toEqual(['entries', 'note', 'orphaned']);
    expect(success.properties.entries.items.additionalProperties).toBe(false);
    expect(Object.keys(success.properties.entries.items.properties).sort()).toEqual([
      'description',
      'displayName',
      'id',
      'installed',
      'installedVersion',
      'latestVersion',
      'localAhead',
      'name',
      'sizeBytes',
      'type',
      'upgradable',
    ]);
    expect(Object.keys(failure.properties).sort()).toEqual(['error', 'message']);
  });

  it('render：错误透出 message', () => {
    const blocks = tool.output.render({}, { error: 'market_error', message: '企业服务不可达' });
    expect(blocks).toEqual([{ type: 'text', text: '企业服务不可达' }]);
  });

  it('render：分组清单 + 三态状态行 + 孤儿警示行 + note', () => {
    const value = {
      entries: [
        {
          type: 'skill',
          name: 'memo-skill',
          description: '助记技能',
          latestVersion: '2',
          sizeBytes: 100,
          installed: true,
          installedVersion: '1',
          upgradable: true,
        },
        {
          type: 'skill',
          name: 'new-skill',
          latestVersion: '1',
          sizeBytes: 50,
          installed: false,
        },
        {
          type: 'plugin',
          name: 'calc-plugin',
          latestVersion: '1.0.0',
          sizeBytes: 900,
          installed: true,
          installedVersion: '1.0.0',
        },
      ],
      orphaned: [{ name: 'ghost-skill', installedVersion: '3' }],
      note: '调用 plugin_install 并提供 target=<名称> 即可安装或升级',
    };
    const text = tool.output.render({}, value)[0].text;
    expect(text).toContain('技能：');
    expect(text).toContain('插件：');
    expect(text).toContain('- memo-skill@v2（已安装 v1 / 最新 v2 可升级）：助记技能');
    expect(text).toContain('- new-skill@v1（未安装）');
    expect(text).toContain('- calc-plugin@v1.0.0（已安装 v1.0.0）');
    expect(text).toContain('下架警示：');
    expect(text).toContain(
      '- ghost-skill（本机市场安装 v3，目录已无该条目——可能已被管理员下架；已装内容不会被远程卸载）',
    );
    expect(text.endsWith(value.note)).toBe(true);
  });

  it('render：空目录无分组行时仅呈现 note', () => {
    const text = tool.output.render(
      {},
      { entries: [], orphaned: [], note: '市场暂无已发布条目' },
    )[0].text;
    expect(text).toBe('市场暂无已发布条目');
  });
});
