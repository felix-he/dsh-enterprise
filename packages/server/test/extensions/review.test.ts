/**
 * @file 插件审核机器检查核心单测
 * @desc review.ts 纯逻辑层覆盖（vitest，不依赖真实 DB 与 env 配置）：satisfiesSemverRange
 *   范围求值矩阵（实证范围 / 越界 / 不可解析 / 精确匹配 / prerelease 排序 / 宽容分隔）；
 *   evaluateCompatibility 兼容判定矩阵（未声明 / 不可解析 / 无锚 / 通过 / 越界）；
 *   withExtractedBundle 解包复用与红线夹具（DATA_DIR 注入临时目录承载夹具 tar：含凭据 →
 *   scanRedline 违例非空、干净 → 零违例、回调抛错清理兜底）；readMainDshhub 主包元数据提取
 *   （packPluginSource 夹具 → dshhub 往返一致；无 package.json / 无 dshhub 键 / 坏 JSON → null）。
 *   reviewPluginVersion 消费 latestArtifactDesktopVersion（DB 查询），纯单测不 mock DB 不直测，
 *   由 verify-extension-market.ts J 段契约测试全链覆盖。
 * @author felix-he
 */
import { afterAll, afterEach, beforeAll, describe, expect, it } from 'vitest';
import { existsSync, mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { dirname, join } from 'node:path';
import { extractTar, packPluginSource, packTar, scanRedline } from '@dsh-enterprise/shared';
import {
  classifyPluginScan,
  clearPluginExtractCacheForTest,
  evaluateCompatibility,
  readMainDshhub,
  reviewPluginVersion,
  satisfiesSemverRange,
  setReviewExtractDepsForTest,
  withExtractedBundle,
} from '../../src/extensions/review.js';

// 临时目录登记（DATA_DIR 注入目录 + 全部夹具源目录），afterAll 统一清理
const tempDirs: string[] = [];
const newTempDir = (prefix: string): string => {
  const dir = mkdtempSync(join(tmpdir(), prefix));
  tempDirs.push(dir);
  return dir;
};

// DATA_DIR 注入：withExtractedBundle 经 extensionBundleAbsPath 动态解析 process.env.DATA_DIR
// 取 tar 源，注入临时目录即与真实 data/ 隔离（模式对齐 bundle-store.test.ts）
let dataRoot: string;
const prevDataDir = process.env.DATA_DIR;

beforeAll(() => {
  dataRoot = newTempDir('ext-review-data-');
  process.env.DATA_DIR = dataRoot;
});

afterAll(() => {
  if (prevDataDir === undefined) {
    delete process.env.DATA_DIR;
  } else {
    process.env.DATA_DIR = prevDataDir;
  }
  for (const dir of tempDirs.splice(0)) rmSync(dir, { recursive: true, force: true });
});

// 夹具 tar 构造：源目录（相对路径 → 文件内容）经 shared packTar 落盘至 DATA_DIR 相对路径
async function buildFixtureTar(relPath: string, files: Record<string, string>): Promise<void> {
  const src = newTempDir('ext-review-src-');
  for (const [rel, content] of Object.entries(files)) {
    const abs = join(src, rel);
    mkdirSync(dirname(abs), { recursive: true });
    writeFileSync(abs, content, 'utf8');
  }
  const tarAbs = join(dataRoot, relPath);
  mkdirSync(dirname(tarAbs), { recursive: true });
  await packTar(src, tarAbs);
}

describe('classifyPluginScan 扫描状态', () => {
  it('解包失败 / 违例 / 干净', () => {
    expect(classifyPluginScan(false, [])).toBe('unpack_failed');
    expect(classifyPluginScan(true, [{ path: 'a', rule: 'b' }])).toBe('violations');
    expect(classifyPluginScan(true, [])).toBe('clean');
  });
});

describe('satisfiesSemverRange 范围求值矩阵', () => {
  it('实证范围样本：0.2.1-rc.3 满足 ">=0.2.0-rc.1 <0.3.0-0"', () => {
    expect(satisfiesSemverRange('0.2.1-rc.3', '>=0.2.0-rc.1 <0.3.0-0')).toBe(true);
  });

  it('同范围越界为 false（0.3.0 越上界 / 0.2.0-rc.0 越下界）', () => {
    expect(satisfiesSemverRange('0.3.0', '>=0.2.0-rc.1 <0.3.0-0')).toBe(false);
    expect(satisfiesSemverRange('0.2.0-rc.0', '>=0.2.0-rc.1 <0.3.0-0')).toBe(false);
  });

  it('裸版本 = 精确匹配（prerelease 排序：rc 小于正式版）', () => {
    expect(satisfiesSemverRange('0.2.1-rc.3', '0.2.1-rc.3')).toBe(true);
    expect(satisfiesSemverRange('0.2.1', '0.2.1-rc.3')).toBe(false);
  });

  it('= 操作符精确匹配', () => {
    expect(satisfiesSemverRange('0.2.1', '=0.2.1')).toBe(true);
    expect(satisfiesSemverRange('0.2.1-rc.3', '=0.2.1')).toBe(false);
  });

  it('不可解析范围返回 null（与越界 false 严格区分）', () => {
    expect(satisfiesSemverRange('0.2.1', 'abc')).toBeNull();
    expect(satisfiesSemverRange('0.2.1', '')).toBeNull();
    expect(satisfiesSemverRange('0.2.1', '   ')).toBeNull();
    expect(satisfiesSemverRange('0.2.1', '>=abc <0.3')).toBeNull();
    expect(satisfiesSemverRange('0.2.1', '>=0.2 <0.3')).toBeNull(); // 0.2 非 x.y.z 三段
  });

  it('多空格 / 首尾空白宽容分隔仍正常求值', () => {
    expect(satisfiesSemverRange('0.2.1-rc.3', '  >=0.2.0   <0.3.0-0 ')).toBe(true);
  });
});

describe('evaluateCompatibility 兼容判定矩阵', () => {
  it('未声明形态（null / 无 compatibility / 非对象 / 无 dsh 键 / 空串）→ 放行不阻塞', () => {
    const undeclared = { range: null, parsed: true, satisfied: null };
    expect(evaluateCompatibility(null, '0.2.1-rc.3')).toEqual(undeclared);
    expect(evaluateCompatibility({}, '0.2.1-rc.3')).toEqual(undeclared);
    expect(evaluateCompatibility({ compatibility: '>=0.2.0' }, '0.2.1-rc.3')).toEqual(undeclared);
    expect(evaluateCompatibility({ compatibility: {} }, '0.2.1-rc.3')).toEqual(undeclared);
    expect(evaluateCompatibility({ compatibility: { dsh: '' } }, '0.2.1-rc.3')).toEqual(undeclared);
  });

  it('dsh 为非字符串值 → 已声明但机器不可解析（parsed:false / satisfied:null，人工判定）', () => {
    expect(evaluateCompatibility({ compatibility: { dsh: 42 } }, '0.2.1-rc.3')).toEqual({
      range: null,
      parsed: false,
      satisfied: null,
    });
  });

  it('实证声明 × 锚 0.2.1-rc.3 → 通过', () => {
    const dshhub = { compatibility: { dsh: '>=0.2.0-rc.1 <0.3.0-0' } };
    expect(evaluateCompatibility(dshhub, '0.2.1-rc.3')).toEqual({
      range: '>=0.2.0-rc.1 <0.3.0-0',
      parsed: true,
      satisfied: true,
    });
  });

  it('同声明 × 锚 0.3.0 → 越界（机器可判定的否定）', () => {
    const dshhub = { compatibility: { dsh: '>=0.2.0-rc.1 <0.3.0-0' } };
    expect(evaluateCompatibility(dshhub, '0.3.0')).toEqual({
      range: '>=0.2.0-rc.1 <0.3.0-0',
      parsed: true,
      satisfied: false,
    });
  });

  it('声明 "<0.0.1" × 锚 0.2.1-rc.3 → 越界', () => {
    expect(evaluateCompatibility({ compatibility: { dsh: '<0.0.1' } }, '0.2.1-rc.3')).toEqual({
      range: '<0.0.1',
      parsed: true,
      satisfied: false,
    });
  });

  it('声明 "abc" 不可解析 → parsed:false + satisfied:null（人工判定）', () => {
    expect(evaluateCompatibility({ compatibility: { dsh: 'abc' } }, '0.2.1-rc.3')).toEqual({
      range: 'abc',
      parsed: false,
      satisfied: null,
    });
  });

  it('声明合法 × 锚缺失（null）→ 无法判定不阻塞', () => {
    const dshhub = { compatibility: { dsh: '>=0.2.0-rc.1 <0.3.0-0' } };
    expect(evaluateCompatibility(dshhub, null)).toEqual({
      range: '>=0.2.0-rc.1 <0.3.0-0',
      parsed: true,
      satisfied: null,
    });
  });
});

describe('withExtractedBundle 解包复用与红线夹具', () => {
  const relWithCredentials = join('extensions', 'review-fixture-creds', '1.0.0.tar');
  const relClean = join('extensions', 'review-fixture-clean', '1.0.0.tar');

  beforeAll(async () => {
    await buildFixtureTar(relWithCredentials, {
      'package.json': JSON.stringify({ name: 'fixture-creds', version: '1.0.0' }),
      '.credentials.yaml': 'apiKey: fake-credential-for-test\n',
    });
    await buildFixtureTar(relClean, {
      'package.json': JSON.stringify({ name: 'fixture-clean', version: '1.0.0' }),
      'lib/helper.js': 'export const helper = 1;\n',
    });
  });

  it('含凭据夹具：解包根文件就位，scanRedline 违例非空且含 .credentials.yaml 项', async () => {
    await withExtractedBundle(relWithCredentials, async (extractedDir) => {
      expect(existsSync(join(extractedDir, 'package.json'))).toBe(true);
      expect(existsSync(join(extractedDir, '.credentials.yaml'))).toBe(true);
      const violations = scanRedline(extractedDir);
      expect(violations.length).toBeGreaterThan(0);
      expect(violations).toContainEqual({
        path: '.credentials.yaml',
        rule: '凭据/身份/设置文件',
      });
    });
  });

  it('干净夹具：解包根文件就位且 scanRedline 零违例；回调结束后解包目录已清理', async () => {
    let extractedDir = '';
    await withExtractedBundle(relClean, async (dir) => {
      extractedDir = dir;
      expect(existsSync(join(dir, 'package.json'))).toBe(true);
      expect(existsSync(join(dir, 'lib', 'helper.js'))).toBe(true);
      expect(scanRedline(dir)).toEqual([]);
    });
    expect(existsSync(extractedDir)).toBe(false);
  });

  it('回调抛错：原错误传播且解包目录已被清理（finally 兜底）', async () => {
    const boom = new Error('fixture-callback-boom');
    let extractedDir = '';
    await expect(
      withExtractedBundle(relClean, async (dir) => {
        extractedDir = dir;
        throw boom;
      }),
    ).rejects.toBe(boom);
    expect(extractedDir).not.toBe('');
    expect(existsSync(extractedDir)).toBe(false);
  });
});

describe('readMainDshhub 主包元数据提取', () => {
  // 实证形态 dshhub（dsh-cost-meter 同构）：displayName/summary/compatibility.dsh/permissions.network
  const dshhub = {
    displayName: '审核往返夹具',
    summary: 'review.ts 单测 dshhub 元数据',
    compatibility: { dsh: '>=0.2.0-rc.1 <0.3.0-0' },
    permissions: { network: ['https://example.com'] },
  };

  it('packPluginSource 夹具 tar 解包后 dshhub 原样往返', async () => {
    const mainDir = newTempDir('ext-review-plugin-');
    writeFileSync(
      join(mainDir, 'package.json'),
      JSON.stringify(
        {
          name: 'fixture-review-plugin',
          version: '0.2.1',
          dsh: { bundle: { patch: './cordis.patch.yml' } }, // 打包器契约：dsh.bundle.patch → 包根文件
          dshhub,
        },
        null,
        2,
      ),
      'utf8',
    );
    writeFileSync(join(mainDir, 'cordis.patch.yml'), '- insert: []\n', 'utf8');
    const packed = packPluginSource(mainDir);

    const relPath = join('extensions', 'fixture-review-plugin', '0.2.1.tar');
    const tarAbs = join(dataRoot, relPath);
    mkdirSync(dirname(tarAbs), { recursive: true });
    writeFileSync(tarAbs, packed.tarBuffer);

    const extracted = await withExtractedBundle(relPath, (dir) => readMainDshhub(dir));
    expect(extracted).toEqual(dshhub);
  });

  it('无 package.json / 无 dshhub 键 / 坏 JSON → null', async () => {
    const noPkg = newTempDir('ext-review-nopkg-');
    writeFileSync(join(noPkg, 'SKILL.md'), '# 技能形态（无 package.json）\n', 'utf8');

    const noDshhub = newTempDir('ext-review-nodshhub-');
    writeFileSync(
      join(noDshhub, 'package.json'),
      JSON.stringify({ name: 'fixture-no-dshhub', version: '1.0.0' }),
      'utf8',
    );

    const badJson = newTempDir('ext-review-badjson-');
    writeFileSync(join(badJson, 'package.json'), '{ not valid json', 'utf8');

    await expect(readMainDshhub(noPkg)).resolves.toBeNull();
    await expect(readMainDshhub(noDshhub)).resolves.toBeNull();
    await expect(readMainDshhub(badJson)).resolves.toBeNull();
  });

  it('dshhub 为数组（非元数据对象）→ null', async () => {
    const arrayDshhub = newTempDir('ext-review-arrdshhub-');
    writeFileSync(
      join(arrayDshhub, 'package.json'),
      JSON.stringify({ name: 'fixture-arr-dshhub', dshhub: ['not', 'an', 'object'] }),
      'utf8',
    );
    await expect(readMainDshhub(arrayDshhub)).resolves.toBeNull();
  });
});

describe('reviewPluginVersion sha256 缓存', () => {
  const relClean = join('extensions', 'review-cache-clean', '1.0.0.tar');
  const shaClean = 'cache-clean-sha256-fixed-for-test-00000000000001';

  beforeAll(async () => {
    await buildFixtureTar(relClean, {
      'package.json': JSON.stringify({
        name: 'fixture-cache',
        version: '1.0.0',
        dshhub: { compatibility: { dsh: '<0.0.1' } },
      }),
      'lib/helper.js': 'export const helper = 1;\n',
    });
  });

  afterEach(() => {
    clearPluginExtractCacheForTest();
    setReviewExtractDepsForTest(null);
  });

  it('缓存命中不再解包；换锚重算 satisfied', async () => {
    let unpacks = 0;
    setReviewExtractDepsForTest({
      extractTar: async (tarPath, dest) => {
        unpacks += 1;
        await extractTar(tarPath, dest);
      },
    });

    const first = await reviewPluginVersion(relClean, shaClean, '0.5.0');
    const second = await reviewPluginVersion(relClean, shaClean, '0.0.0');
    expect(unpacks).toBe(1);
    expect(first.compatibilityCheck.satisfied).toBe(false);
    expect(second.compatibilityCheck.satisfied).toBe(true);
    expect(first.compatibilityCheck.anchor).toBe('0.5.0');
    expect(second.compatibilityCheck.anchor).toBe('0.0.0');
  });

  it('解包失败不写入缓存', async () => {
    let unpacks = 0;
    setReviewExtractDepsForTest({
      extractTar: async () => {
        unpacks += 1;
        throw new Error('unpack-fail');
      },
    });
    const missingRel = join('extensions', 'review-cache-missing', '9.tar');
    const sha = 'cache-missing-sha';
    await reviewPluginVersion(missingRel, sha, null);
    await reviewPluginVersion(missingRel, sha, null);
    expect(unpacks).toBe(2);
  });
});
