// desktop-packages 域单元测试（纯函数：官方 feed 解析 / ymlData 生成 / 纳入决策 / 企业包封装纯函数）
// 不依赖 PG 与网络：官方 yml 样本为实拉官方 feed 原文（折叠块标量 + 绝对 url 形态）；
// 封装侧仅测纯函数（zip 流式构建 / bootstrap 烙写 / serverUrl 校验）——SEA 构建与全链落库走真机自检
import { createHash } from 'node:crypto';
import { mkdtempSync, readFileSync, rmSync, statSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterEach, describe, expect, it } from 'vitest';
import { unzipSync } from 'fflate';
import {
  buildOfficialYmlData,
  officialFeedBase,
  parseFeedYml,
  renderFeedYml,
  urlToFileName,
  type OfficialLatest,
} from '../../src/desktop-packages/feed.js';
import {
  buildManualYmlData,
  nextArtifactVersion,
  planDeleteAction,
  planIncludeAction,
  planPublishAction,
  planRollbackAction,
} from '../../src/desktop-packages/routes.js';
import {
  buildBootstrapBuffer,
  buildZipStreamed,
  resolveBrandingServerUrl,
} from '../../src/desktop-packages/package.js';

// 官方 stable.yml 实拉样本（块标量 >- + files[].url 绝对 URL）
const OFFICIAL_SAMPLE = `version: 0.2.1-rc.5
files:
  - url: >-
      https://download.deepseek.com/dsh-desk/bin/win-x64/deepseek-harness-0.2.1-rc.5-win-x64.exe
    sha512: >-
      gu2dH+aTr678c0P8DGAH/h4B1GaWfQIjpsPrLjl/ukLrQIh6DLVq/MhX4FZvJ8o1GCMocOhix6XbLa6KmtjXXg==
    size: 289408544
path: >-
  https://download.deepseek.com/dsh-desk/bin/win-x64/deepseek-harness-0.2.1-rc.5-win-x64.exe
sha512: >-
  gu2dH+aTr678c0P8DGAH/h4B1GaWfQIjpsPrLjl/ukLrQIh6DLVq/MhX4FZvJ8o1GCMocOhix6XbLa6KmtjXXg==
releaseDate: '2026-10-29T14:04:01.198Z'
`;

// 企业手写/历史官方风格样本（简单 key: value + files[].url 相对文件名 + 多余行保留）
const SIMPLE_SAMPLE = `version: 0.2.1-rc.2
files:
  - url: deepseek-harness-0.2.1-rc.2-win-x64.exe
    sha512: 39POl5osl9PKMqrPXQA52dh/bCV0Z02vOV9cTjOJDHE6gsjwp5bv7lfgB3mVWAKspX7a/w1iTi+8Listdhq45g==
    size: 289385456
path: deepseek-harness-0.2.1-rc.2-win-x64.exe
sha512: 39POl5osl9PKMqrPXQA52dh/bCV0Z02vOV9cTjOJDHE6gsjwp5bv7lfgB3mVWAKspX7a/w1iTi+8Listdhq45g==
releaseDate: '2026-10-23T08:02:12.038Z'
publisherName: DeepSeek
`;

describe('parseFeedYml', () => {
  it('官方实拉样本：块标量 + 绝对 url 单值解析', () => {
    const yml = parseFeedYml(OFFICIAL_SAMPLE);
    expect(yml.version).toBe('0.2.1-rc.5');
    expect(yml.sha512).toBe(
      'gu2dH+aTr678c0P8DGAH/h4B1GaWfQIjpsPrLjl/ukLrQIh6DLVq/MhX4FZvJ8o1GCMocOhix6XbLa6KmtjXXg==',
    );
    expect(yml.releaseDate).toBe('2026-10-29T14:04:01.198Z'); // 引号剥除，保持字符串
    expect(yml.path).toBe(
      'https://download.deepseek.com/dsh-desk/bin/win-x64/deepseek-harness-0.2.1-rc.5-win-x64.exe',
    );
    const files = yml.files as Record<string, unknown>[];
    expect(files).toHaveLength(1);
    expect(files[0]).toEqual({
      url: 'https://download.deepseek.com/dsh-desk/bin/win-x64/deepseek-harness-0.2.1-rc.5-win-x64.exe',
      sha512:
        'gu2dH+aTr678c0P8DGAH/h4B1GaWfQIjpsPrLjl/ukLrQIh6DLVq/MhX4FZvJ8o1GCMocOhix6XbLa6KmtjXXg==',
      size: 289408544, // 纯数字转 number
    });
  });

  it('简单 key: value 样本：相对文件名 + 未知行尽力保留', () => {
    const yml = parseFeedYml(SIMPLE_SAMPLE);
    expect(yml.version).toBe('0.2.1-rc.2');
    expect(yml.publisherName).toBe('DeepSeek');
    const files = yml.files as Record<string, unknown>[];
    expect(files[0]!.url).toBe('deepseek-harness-0.2.1-rc.2-win-x64.exe');
    expect(files[0]!.size).toBe(289385456);
  });

  it('CRLF 与空行/注释容忍', () => {
    const yml = parseFeedYml(OFFICIAL_SAMPLE.replace(/\n/g, '\r\n') + '\r\n\n# 尾注释\n');
    expect(yml.version).toBe('0.2.1-rc.5');
    expect((yml.files as Record<string, unknown>[]).length).toBe(1);
  });
});

describe('officialFeedBase / urlToFileName', () => {
  it('默认基址 + 尾斜杠规整 + 参数覆盖', () => {
    expect(officialFeedBase()).toBe('https://download.deepseek.com/dsh-desk/feeds/win-x64/');
    expect(officialFeedBase('http://127.0.0.1:3992/feeds//')).toBe('http://127.0.0.1:3992/feeds/');
  });

  it('url → 文件名（绝对取末段，相对原样，剥 query）', () => {
    expect(urlToFileName('https://x.example/a/b/pkg-1.0.0.exe')).toBe('pkg-1.0.0.exe');
    expect(urlToFileName('pkg-1.0.0.exe')).toBe('pkg-1.0.0.exe');
    expect(urlToFileName('https://x.example/a/pkg.exe?sign=1#frag')).toBe('pkg.exe');
  });
});

describe('buildOfficialYmlData', () => {
  it('files[].url/path 改写相对文件名，实测 sha512/size 对齐，其余行保留', () => {
    const latest: OfficialLatest = {
      version: '0.2.1-rc.5',
      fileName: 'deepseek-harness-0.2.1-rc.5-win-x64.exe',
      downloadUrl:
        'https://download.deepseek.com/dsh-desk/bin/win-x64/deepseek-harness-0.2.1-rc.5-win-x64.exe',
      sha512: 'feed-sha',
      size: 289408544,
      releaseDate: '2026-10-29T14:04:01.198Z',
      yml: parseFeedYml(OFFICIAL_SAMPLE),
    };
    const data = buildOfficialYmlData(latest, 'actual-sha', 12345);
    expect(data.version).toBe('0.2.1-rc.5');
    expect(data.path).toBe('deepseek-harness-0.2.1-rc.5-win-x64.exe'); // 不再指官方绝对地址
    expect(data.sha512).toBe('actual-sha');
    expect(data.size).toBe(12345);
    expect(data.releaseDate).toBe('2026-10-29T14:04:01.198Z'); // 官方行保留
    expect(data.channel).toBe('stable');
    const files = data.files as Record<string, unknown>[];
    expect(files[0]).toEqual({
      url: 'deepseek-harness-0.2.1-rc.5-win-x64.exe',
      sha512: 'actual-sha',
      size: 12345,
    });
  });
});

describe('buildManualYmlData', () => {
  it('系统生成结构 + publisherName 继承/省略', () => {
    const base = {
      version: '0.2.0-rc.2',
      fileName: 'deepseek-harness-0.2.0-rc.2-win-x64.exe',
      sha512: 'sha-x',
      size: 100,
      releaseDate: '2026-10-30T00:00:00.000Z',
    };
    const withPub = buildManualYmlData({ ...base, publisherName: 'DeepSeek' });
    expect(withPub).toEqual({
      version: '0.2.0-rc.2',
      path: base.fileName,
      files: [{ url: base.fileName, sha512: 'sha-x', size: 100 }],
      sha512: 'sha-x',
      size: 100,
      releaseDate: '2026-10-30T00:00:00.000Z',
      channel: 'stable',
      publisherName: 'DeepSeek',
    });
    const noPub = buildManualYmlData({ ...base, publisherName: null });
    expect(noPub).not.toHaveProperty('publisherName');
  });
});

describe('renderFeedYml（feed 登记驱动的 stable.yml 渲染契约：electron-builder feed 形态）', () => {
  const SHA =
    '39POl5osl9PKMqrPXQA52dh/bCV0Z02vOV9cTjOJDHE6gsjwp5bv7lfgB3mVWAKspX7a/w1iTi+8Listdhq45g==';

  it('手工登记 ymlData → 精确渲染（version 首行 + files 缩进块 + 相对 url + LF 行尾）', () => {
    const data = buildManualYmlData({
      version: '0.2.0-rc.2',
      fileName: 'deepseek-harness-0.2.0-rc.2-win-x64.exe',
      sha512: SHA,
      size: 289385456,
      releaseDate: '2026-10-23T08:02:12.038Z',
      publisherName: 'DeepSeek',
    });
    expect(renderFeedYml(data)).toBe(
      [
        'version: 0.2.0-rc.2',
        'files:',
        '  - url: deepseek-harness-0.2.0-rc.2-win-x64.exe',
        `    sha512: ${SHA}`,
        '    size: 289385456',
        'path: deepseek-harness-0.2.0-rc.2-win-x64.exe',
        `sha512: ${SHA}`,
        'size: 289385456',
        "releaseDate: '2026-10-23T08:02:12.038Z'", // 日期形态加引号（官方 yml 先例）
        'channel: stable',
        'publisherName: DeepSeek',
        '',
      ].join('\n'),
    );
  });

  it('渲染 → 解析往返等价（electron-updater 消费结构无损）', () => {
    const data = buildManualYmlData({
      version: '0.2.1-rc.5',
      fileName: 'deepseek-harness-0.2.1-rc.5-win-x64.exe',
      sha512: SHA,
      size: 289408544,
      releaseDate: '2026-10-29T14:04:01.198Z',
      publisherName: 'DeepSeek',
    });
    const text = renderFeedYml(data);
    expect(text).not.toContain('\r'); // LF 行尾（Windows 服务端不产 CRLF）
    expect(parseFeedYml(text)).toEqual(data); // files[].url 相对名 / sha512 / size / channel 全保真
  });

  it('官方登记 ymlData（绝对 url 已改写为相对名）同样渲染往返等价', () => {
    const latest: OfficialLatest = {
      version: '0.2.1-rc.5',
      fileName: 'deepseek-harness-0.2.1-rc.5-win-x64.exe',
      downloadUrl:
        'https://download.deepseek.com/dsh-desk/bin/win-x64/deepseek-harness-0.2.1-rc.5-win-x64.exe',
      sha512: SHA,
      size: 289408544,
      releaseDate: '2026-10-29T14:04:01.198Z',
      yml: parseFeedYml(OFFICIAL_SAMPLE),
    };
    const data = buildOfficialYmlData(latest, SHA, 289408544);
    const text = renderFeedYml(data);
    // files[].url 渲染为相对文件名（企业 feed 自托管语义，非官方绝对地址）
    expect(text).toContain('  - url: deepseek-harness-0.2.1-rc.5-win-x64.exe');
    expect(text).not.toContain('https://');
    expect(parseFeedYml(text)).toEqual(data);
  });

  it('null 值字段跳过（yml 无 null 标量惯例）', () => {
    const text = renderFeedYml({ version: '1.0.0', releaseDate: null });
    expect(text).toBe('version: 1.0.0\n');
  });
});

describe('planPublishAction（发布决策：behind 拦截与边界）', () => {
  const base = { registered: true, packaged: true, version: '0.2.1-rc.5' };

  it('未登记 → not-registered（404 语义）', () => {
    expect(
      planPublishAction({ ...base, registered: false, artifactDesktopVersion: '0.2.1-rc.3' }),
    ).toEqual({
      kind: 'not-registered',
    });
  });

  it('已登记未封装 → unpackaged（409 语义：permalink 指向企业包产物）', () => {
    expect(planPublishAction({ ...base, packaged: false, artifactDesktopVersion: null })).toEqual({
      kind: 'unpackaged',
    });
  });

  it('包版本超出最新发行物 desktopVersion → behind 拦截（附发行物版本供文案）', () => {
    expect(planPublishAction({ ...base, artifactDesktopVersion: '0.2.1-rc.3' })).toEqual({
      kind: 'behind',
      artifactDesktopVersion: '0.2.1-rc.3',
    });
    expect(
      planPublishAction({ ...base, version: '9.9.9', artifactDesktopVersion: '0.2.1-rc.3' }),
    ).toEqual({
      kind: 'behind',
      artifactDesktopVersion: '0.2.1-rc.3',
    });
  });

  it('包版本等于/低于发行物 desktopVersion → 放行（不超出）', () => {
    expect(
      planPublishAction({ ...base, version: '0.2.1-rc.3', artifactDesktopVersion: '0.2.1-rc.3' }),
    ).toEqual({
      kind: 'publish',
    });
    expect(
      planPublishAction({ ...base, version: '0.2.1-rc.2', artifactDesktopVersion: '0.2.1-rc.3' }),
    ).toEqual({
      kind: 'publish',
    });
  });

  it('无 registered 发行物 / 清单不可读（null）→ 无从判定，放行（首启/冷部署）', () => {
    expect(planPublishAction({ ...base, artifactDesktopVersion: null })).toEqual({
      kind: 'publish',
    });
  });
});

describe('nextArtifactVersion（装配包版本自增）', () => {
  it('无历史登记 → 0.1.0', () => {
    expect(nextArtifactVersion(null)).toBe('0.1.0');
  });

  it('补丁位 +1（预发布后缀剥离 / 进位）', () => {
    expect(nextArtifactVersion('0.2.4')).toBe('0.2.5');
    expect(nextArtifactVersion('0.2.4-rc.1')).toBe('0.2.5');
    expect(nextArtifactVersion('1.2.9')).toBe('1.2.10');
    expect(nextArtifactVersion('0.0.1')).toBe('0.0.2');
  });
});

describe('planRollbackAction（回退决策边界）', () => {
  it('未登记 → not-registered；非 published → not-published；未封装 → unpackaged', () => {
    expect(planRollbackAction({ registered: false, status: null, packaged: false })).toEqual({
      kind: 'not-registered',
    });
    expect(planRollbackAction({ registered: true, status: 'pending', packaged: true })).toEqual({
      kind: 'not-published',
      status: 'pending',
    });
    expect(planRollbackAction({ registered: true, status: 'published', packaged: false })).toEqual({
      kind: 'unpackaged',
    });
  });

  it('已登记 published 且已封装 → rollback', () => {
    expect(planRollbackAction({ registered: true, status: 'published', packaged: true })).toEqual({
      kind: 'rollback',
    });
  });
});

describe('planDeleteAction（手动清理决策）', () => {
  it('未登记 → not-registered（404 语义：重复删除已清理完毕）', () => {
    expect(planDeleteAction({ registered: false, isCurrent: false })).toEqual({
      kind: 'not-registered',
    });
  });

  it('current 行 → 不可删（409 语义：先回退再删）', () => {
    expect(planDeleteAction({ registered: true, isCurrent: true })).toEqual({ kind: 'current' });
  });

  it('非 current 已登记 → delete（pending / published / failed / downloading 均可清理）', () => {
    expect(planDeleteAction({ registered: true, isCurrent: false })).toEqual({ kind: 'delete' });
  });
});

describe('planIncludeAction 幂等三查', () => {
  it('未传版本号 + 无行 → insert 发起（默认最新版）', () => {
    expect(
      planIncludeAction({
        requestedVersion: null,
        latestVersion: '1.2.3',
        rowStatus: null,
        inFlight: false,
      }),
    ).toEqual({ kind: 'start', mode: 'insert', version: '1.2.3' });
  });

  it('显式版本 = 最新版 → 正常发起', () => {
    expect(
      planIncludeAction({
        requestedVersion: '1.2.3',
        latestVersion: '1.2.3',
        rowStatus: null,
        inFlight: false,
      }),
    ).toEqual({ kind: 'start', mode: 'insert', version: '1.2.3' });
  });

  it('显式版本 ≠ 最新版 → bad-version（历史版本走手工上传）', () => {
    expect(
      planIncludeAction({
        requestedVersion: '1.2.2',
        latestVersion: '1.2.3',
        rowStatus: null,
        inFlight: false,
      }),
    ).toEqual({ kind: 'bad-version', latestVersion: '1.2.3' });
  });

  it('已登记 pending/published → 幂等返回，不重复下载', () => {
    expect(
      planIncludeAction({
        requestedVersion: null,
        latestVersion: '1.2.3',
        rowStatus: 'pending',
        inFlight: false,
      }),
    ).toEqual({ kind: 'idempotent', status: 'pending' });
    expect(
      planIncludeAction({
        requestedVersion: null,
        latestVersion: '1.2.3',
        rowStatus: 'published',
        inFlight: false,
      }),
    ).toEqual({ kind: 'idempotent', status: 'published' });
  });

  it('downloading 在途 → 幂等；downloading 陈旧（重启后无任务）→ 复位重下', () => {
    expect(
      planIncludeAction({
        requestedVersion: null,
        latestVersion: '1.2.3',
        rowStatus: 'downloading',
        inFlight: true,
      }),
    ).toEqual({ kind: 'idempotent', status: 'downloading' });
    expect(
      planIncludeAction({
        requestedVersion: null,
        latestVersion: '1.2.3',
        rowStatus: 'downloading',
        inFlight: false,
      }),
    ).toEqual({ kind: 'start', mode: 'update', version: '1.2.3' });
  });

  it('failed → 失败可重试（复位重下）', () => {
    expect(
      planIncludeAction({
        requestedVersion: '1.2.3',
        latestVersion: '1.2.3',
        rowStatus: 'failed',
        inFlight: false,
      }),
    ).toEqual({ kind: 'start', mode: 'update', version: '1.2.3' });
  });
});

describe('buildBootstrapBuffer（烙包最小引导集）', () => {
  it('serverUrl + desktopVersion + officialSetupFile，LF 行尾 + 2 空格缩进', () => {
    const buf = buildBootstrapBuffer({
      serverUrl: 'http://192.168.1.10:3000',
      desktopVersion: '0.2.1-rc.5',
      officialSetupFile: 'deepseek-harness-0.2.1-rc.5-win-x64.exe',
    });
    const text = buf.toString('utf8');
    expect(text.endsWith('\n')).toBe(true);
    expect(text).not.toContain('\r');
    expect(JSON.parse(text)).toEqual({
      serverUrl: 'http://192.168.1.10:3000',
      desktopVersion: '0.2.1-rc.5',
      officialSetupFile: 'deepseek-harness-0.2.1-rc.5-win-x64.exe',
    });
  });
});

describe('resolveBrandingServerUrl（烙包值校验）', () => {
  afterEach(() => {
    delete process.env.ENTERPRISE_SERVER_URL;
  });

  it('未配置 → 显式报错指引（含 env 名与配置动作）', () => {
    delete process.env.ENTERPRISE_SERVER_URL;
    expect(() => resolveBrandingServerUrl()).toThrow(/ENTERPRISE_SERVER_URL/);
  });

  it('无协议 / 非 http(s) 协议 → 拒绝', () => {
    process.env.ENTERPRISE_SERVER_URL = '192.168.1.10:3000';
    expect(() => resolveBrandingServerUrl()).toThrow(/不是合法的 http/);
    process.env.ENTERPRISE_SERVER_URL = 'ftp://192.168.1.10:3000';
    expect(() => resolveBrandingServerUrl()).toThrow(/不是合法的 http/);
  });

  it('合法 http(s) → 去首尾空白原样返回', () => {
    process.env.ENTERPRISE_SERVER_URL = '  http://192.168.1.10:3000 ';
    expect(resolveBrandingServerUrl()).toBe('http://192.168.1.10:3000');
  });
});

describe('buildZipStreamed（企业包 zip 流式构建）', () => {
  it('四组成部分布局 + 解压内容一致 + 分块 sha512/size + 整包摘要', async () => {
    const dir = mkdtempSync(join(tmpdir(), 'dsh-zip-test-'));
    try {
      // > 4MB 分块阈值的实体（覆盖多块流路径）：exe 类内容近似随机（不可压），store/deflate 各一
      const setupContent = Buffer.concat([
        createHash('sha256').digest(),
        Buffer.alloc(6 * 1024 * 1024, 0x5a),
      ]);
      const officialName = 'deepseek-harness-0.2.1-rc.5-win-x64.exe';
      const officialZipEntry = `payload/official/${officialName}`;
      const officialContent = createHash('sha512').update('official-setup-probe').digest(); // 64B 短实体
      writeFileSync(join(dir, 'setup-cache.exe'), setupContent);
      writeFileSync(join(dir, 'official-source.exe'), officialContent);
      const bootstrapBuf = buildBootstrapBuffer({
        serverUrl: 'http://192.168.1.10:3000',
        desktopVersion: '0.2.1-rc.5',
        officialSetupFile: officialName,
      });

      const outPath = join(dir, 'enterprise-test.zip');
      const built = await buildZipStreamed(outPath, [
        {
          name: 'setup.exe',
          level: 6,
          source: { kind: 'file', path: join(dir, 'setup-cache.exe') },
        },
        {
          name: officialZipEntry,
          level: 0,
          source: { kind: 'file', path: join(dir, 'official-source.exe') },
        },
        {
          name: 'payload/launcher.exe',
          level: 6,
          source: { kind: 'file', path: join(dir, 'setup-cache.exe') },
        },
        {
          name: 'payload/bootstrap.json',
          level: 6,
          source: { kind: 'buffer', data: bootstrapBuf },
        },
      ]);

      // 契约布局（contract.ts 四组成部分，zip entry 名即目录布局）
      expect(built.files.map((f) => f.name)).toEqual([
        'setup.exe',
        officialZipEntry,
        'payload/launcher.exe',
        'payload/bootstrap.json',
      ]);
      // 逐组成部分：size + sha512 与源实体一致（manifest 落库数据源）
      const byName = new Map(built.files.map((f) => [f.name, f]));
      expect(byName.get('setup.exe')).toEqual({
        name: 'setup.exe',
        sha512: createHash('sha512').update(setupContent).digest('base64'),
        size: setupContent.length,
      });
      expect(byName.get(officialZipEntry)!.size).toBe(officialContent.length);
      expect(byName.get('payload/bootstrap.json')!.size).toBe(bootstrapBuf.length);
      // 整包摘要与 size（enterprise_sha512/size 落库数据源）
      expect(built.sha512).toBe(
        createHash('sha512').update(readFileSync(outPath)).digest('base64'),
      );
      expect(built.size).toBe(statSync(outPath).size);

      // 解压往返：entry 名集合 + 内容一致（store 与 deflate 两条压缩路径）
      const unzipped = unzipSync(new Uint8Array(readFileSync(outPath)));
      expect(Object.keys(unzipped).sort()).toEqual([
        'payload/bootstrap.json',
        'payload/launcher.exe',
        officialZipEntry,
        'setup.exe',
      ]);
      expect(Buffer.from(unzipped['setup.exe']!).equals(setupContent)).toBe(true);
      expect(Buffer.from(unzipped[officialZipEntry]!).equals(officialContent)).toBe(true);
      expect(Buffer.from(unzipped['payload/launcher.exe']!).equals(setupContent)).toBe(true);
      expect(Buffer.from(unzipped['payload/bootstrap.json']!).equals(bootstrapBuf)).toBe(true);
    } finally {
      rmSync(dir, { recursive: true, force: true });
    }
  });
});
