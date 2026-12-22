// 安装域单测：tar 读取器（打包器回环 + 拒绝矩阵）、本机判定三分支、安装事务决策树与
// 数据安全分支（确认两路 / 重装恢复 / 升级清残留 / 校验失败目录原样 / 陈旧标记覆盖）、
// 下载进度回调分支（mock 流式 Response）、installExtension 插件链分相位事件序（mock
// 目录 + 下载 + 假执行器），以及 plugin_install 工具壳结构断言（参数面 / 输出 schema /
// render 分支文案）。夹具全部为 mkdtempSync 临时目录 + vendored 打包器产 tar，不发网络
// （fetch 全经 vi.stubGlobal mock 隔离）——installExtension 的真实网络面由
// verify-extension-market 对真 server 覆盖，本地环境错误分支经环境变量隔离覆盖。
// 插件分支（CLI 执行器 / 形态转换器 / 插件事务 / 工具壳插件面）单测见
// market-plugin-install.test.js。
/* global Response, ReadableStream */
import { createHash } from 'node:crypto';
import { Buffer } from 'node:buffer';
import { existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { dirname, join } from 'node:path';
import { gunzipSync } from 'node:zlib';
import process from 'node:process';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { packPluginSource, packSkillDir } from '../lib/extension-pack.js';
import {
  applySkillInstall,
  downloadExtensionTar,
  installExtension,
  isTransientWriteError,
  MARKER_FILE,
  parseTarEntries,
  planSkillInstall,
} from '../lib/market.js';
import { pluginInstallTool } from '../lib/install-tool.js';

// 临时目录即假 DSH_HOME（skills 根与种子源目录均在其下）
let dir;

beforeEach(() => {
  dir = mkdtempSync(join(tmpdir(), 'dsh-market-install-'));
});

afterEach(() => {
  rmSync(dir, { recursive: true, force: true });
  dir = undefined;
});

// ── 种子夹具：源技能目录 + 打包产物（与提交链同一 vendored 打包器）────────────
function seedAndPack(name, files) {
  const seedDir = join(dir, 'seed', name);
  mkdirSync(seedDir, { recursive: true });
  writeFileSync(
    join(seedDir, 'SKILL.md'),
    `---\nname: ${name}\ndescription: 种子技能\n---\n# ${name}\n`,
    'utf8',
  );
  for (const [rel, text] of Object.entries(files ?? {})) {
    const p = join(seedDir, rel);
    mkdirSync(dirname(p), { recursive: true });
    writeFileSync(p, text, 'utf8');
  }
  return { seedDir, packed: packSkillDir(seedDir) };
}

// 市场安装标记读取（落位断言用）
function readMarker(name) {
  return JSON.parse(readFileSync(join(dir, 'skills', name, MARKER_FILE), 'utf8'));
}

// ── 手工构造 tar（拒绝矩阵夹具；字段形态镜像打包器写入口径）──────────────────
function octal(value, length) {
  return value.toString(8).padStart(length, '0') + '\0';
}

function makeHeader({
  name,
  typeflag = '0',
  size = 0,
  prefix = '',
  magic = 'ustar\0',
  version = '00',
  sizeField = null,
}) {
  const buf = Buffer.alloc(512, 0);
  buf.write(name, 0, 100, 'utf8');
  buf.write(octal(0o644, 7), 100, 8, 'ascii');
  buf.write(octal(0, 7), 108, 8, 'ascii');
  buf.write(octal(0, 7), 116, 8, 'ascii');
  if (sizeField !== null) buf.write(sizeField, 124, 12, 'latin1');
  else buf.write(octal(size, 11), 124, 12, 'ascii');
  buf.write(octal(0, 11), 136, 12, 'ascii');
  buf.write('        ', 148, 8, 'ascii');
  buf.write(typeflag, 156, 1, 'ascii');
  buf.write(magic, 257, 6, 'latin1');
  buf.write(version, 263, 2, 'latin1');
  if (prefix) buf.write(prefix, 345, 155, 'utf8');
  let sum = 0;
  for (const b of buf) sum += b;
  buf.write(sum.toString(8).padStart(6, '0') + '\0 ', 148, 8, 'latin1');
  return buf;
}

function withEndBlocks(...parts) {
  return Buffer.concat([...parts, Buffer.alloc(1024, 0)]);
}

describe('parseTarEntries（tar 读取器）', () => {
  it('打包器回环：路径/类型/字节逐一相等（含中文文件名与 prefix 拆分长路径）', () => {
    const deep = 'd'.repeat(40);
    const deeper = 'e'.repeat(40);
    const { seedDir, packed } = seedAndPack('roundtrip-skill', {
      '支撑文件.md': '支撑内容',
      [`${deep}/${deeper}/中文参考.md`]: '深层内容',
    });
    const entries = parseTarEntries(packed.tarBuffer);
    const byPath = new Map(entries.map((e) => [e.path, e]));
    // 目录条目（打包器逐层收集）
    for (const d of [
      'roundtrip-skill',
      `roundtrip-skill/${deep}`,
      `roundtrip-skill/${deep}/${deeper}`,
    ]) {
      expect(byPath.get(d)?.type).toBe('dir');
    }
    // 文件条目（字节与源目录逐一相等）
    for (const rel of ['SKILL.md', '支撑文件.md', `${deep}/${deeper}/中文参考.md`]) {
      const e = byPath.get(`roundtrip-skill/${rel}`);
      expect(e?.type).toBe('file');
      expect(e.data.equals(readFileSync(join(seedDir, rel)))).toBe(true);
    }
    expect(entries).toHaveLength(6);
  });

  it('空归档 / 非缓冲输入拒绝', () => {
    expect(() => parseTarEntries(Buffer.alloc(0))).toThrow('归档为空');
    expect(() => parseTarEntries('not a buffer')).toThrow('归档为空');
  });

  it('纯零块归档产出空条目清单', () => {
    expect(parseTarEntries(Buffer.alloc(1024, 0))).toEqual([]);
  });

  it('穿越形态拒绝：.. 段 / 绝对路径 / 反斜杠 / 盘符 / prefix 拼接穿越', () => {
    for (const name of ['../evil', '/etc/passwd', 'evil\\file', 'C:/x']) {
      expect(() => parseTarEntries(withEndBlocks(makeHeader({ name })))).toThrow('路径穿越');
    }
    expect(() =>
      parseTarEntries(withEndBlocks(makeHeader({ name: 'evil', prefix: '..' }))),
    ).toThrow('路径穿越');
  });

  it('符号链接与 GNU/pax 扩展类型拒绝', () => {
    expect(() => parseTarEntries(withEndBlocks(makeHeader({ name: 'x', typeflag: '2' })))).toThrow(
      '不支持的 tar 条目类型',
    );
    expect(() => parseTarEntries(withEndBlocks(makeHeader({ name: 'x', typeflag: 'L' })))).toThrow(
      '不支持的 tar 条目类型',
    );
    expect(() => parseTarEntries(withEndBlocks(makeHeader({ name: 'x', typeflag: 'x' })))).toThrow(
      '不支持的 tar 条目类型',
    );
  });

  it('坏校验和 / 坏 magic / 非 00 version / 非法 size 字段拒绝', () => {
    const badSum = makeHeader({ name: 'x' });
    badSum[0] = 0x79; // name 首字节篡改（'x' → 'y'）→ 校验和不符
    expect(() => parseTarEntries(withEndBlocks(badSum))).toThrow('校验和不符');

    expect(() =>
      parseTarEntries(withEndBlocks(makeHeader({ name: 'x', magic: 'gstar\0' }))),
    ).toThrow('magic 非 ustar');
    expect(() => parseTarEntries(withEndBlocks(makeHeader({ name: 'x', version: '01' })))).toThrow(
      'version 非 00',
    );
    expect(() =>
      parseTarEntries(withEndBlocks(makeHeader({ name: 'x', sizeField: 'zzzzzzzzzzz\0' }))),
    ).toThrow('size 字段非法');
  });

  it('截断拒绝（数据不足 / 头块不足 / 尾随垃圾）', () => {
    expect(() => parseTarEntries(makeHeader({ name: 't/skill.md', size: 100 }))).toThrow('截断');
    expect(() =>
      parseTarEntries(
        Buffer.concat([makeHeader({ name: 't/skill.md', size: 100 }), Buffer.alloc(50, 0x41)]),
      ),
    ).toThrow('截断');
    expect(() =>
      parseTarEntries(
        Buffer.concat([
          makeHeader({ name: 'd', typeflag: '5' }),
          Buffer.alloc(1024, 0),
          Buffer.from('garbage'),
        ]),
      ),
    ).toThrow('尾随垃圾');
  });
});

describe('planSkillInstall（本机判定：碰撞 / 升级 / 幂等）', () => {
  it('目标未占用（skills 根不存在）→ fresh', () => {
    expect(planSkillInstall(dir, 'fresh-skill', '1')).toEqual({ kind: 'fresh' });
  });

  it('同名目录无标记（本机自建）→ local（覆盖须确认）', () => {
    mkdirSync(join(dir, 'skills', 'self-built'), { recursive: true });
    writeFileSync(join(dir, 'skills', 'self-built', 'SKILL.md'), '本机自建', 'utf8');
    expect(planSkillInstall(dir, 'self-built', '1')).toEqual({ kind: 'local' });
  });

  it('平铺同名文件（非目录）同样构成占用 → local', () => {
    mkdirSync(join(dir, 'skills'), { recursive: true });
    writeFileSync(join(dir, 'skills', 'flat-name'), 'x', 'utf8');
    expect(planSkillInstall(dir, 'flat-name', '1')).toEqual({ kind: 'local' });
  });

  it('有标记同版本 → market 且不可升级；异版本 → market 可升级', () => {
    mkdirSync(join(dir, 'skills', 'market-skill'), { recursive: true });
    writeFileSync(
      join(dir, 'skills', 'market-skill', MARKER_FILE),
      JSON.stringify({ entryId: 'id-1', version: '1' }),
      'utf8',
    );
    expect(planSkillInstall(dir, 'market-skill', '1')).toEqual({
      kind: 'market',
      priorVersion: '1',
      upgradable: false,
    });
    expect(planSkillInstall(dir, 'market-skill', '2')).toEqual({
      kind: 'market',
      priorVersion: '1',
      upgradable: true,
    });
  });
});

describe('applySkillInstall（安装事务体）', () => {
  it('全新安装：skills 根自建、内容落位、标记恰两字段', async () => {
    const { packed } = seedAndPack('fresh-skill', { '支撑文件.md': '支撑内容' });
    const res = await applySkillInstall(
      dir,
      { name: 'fresh-skill', entryId: 'id-fresh', version: '1', sha256: packed.sha256 },
      packed.tarBuffer,
    );
    expect(res).toEqual({
      ok: true,
      value: {
        type: 'skill',
        name: 'fresh-skill',
        version: '1',
        result: 'installed',
        sha256: packed.sha256,
        sizeBytes: packed.tarBuffer.length,
      },
    });
    expect(readFileSync(join(dir, 'skills', 'fresh-skill', 'SKILL.md'), 'utf8')).toContain(
      '种子技能',
    );
    expect(readFileSync(join(dir, 'skills', 'fresh-skill', '支撑文件.md'), 'utf8')).toBe(
      '支撑内容',
    );
    expect(readMarker('fresh-skill')).toEqual({ entryId: 'id-fresh', version: '1' });
  });

  it('覆盖本机自建：未确认中止（内容逐字节原样）→ 确认后清空重建', async () => {
    const localDir = join(dir, 'skills', 'local-skill');
    mkdirSync(localDir, { recursive: true });
    writeFileSync(join(localDir, 'SKILL.md'), '本机自建内容', 'utf8');
    writeFileSync(join(localDir, '独有.md'), '本机独有', 'utf8');
    const { packed } = seedAndPack('local-skill');

    const abort = await applySkillInstall(
      dir,
      { name: 'local-skill', entryId: 'id-local', version: '1', sha256: packed.sha256 },
      packed.tarBuffer,
    );
    expect(abort.ok).toBe(true);
    expect(abort.value.confirmRequired).toBe(true);
    expect(abort.value.name).toBe('local-skill');
    expect(abort.value.message).toContain('本机自建');
    expect(abort.value.message).toContain('丢失');
    expect(readFileSync(join(localDir, 'SKILL.md'), 'utf8')).toBe('本机自建内容');
    expect(readFileSync(join(localDir, '独有.md'), 'utf8')).toBe('本机独有');
    expect(existsSync(join(localDir, MARKER_FILE))).toBe(false);

    const done = await applySkillInstall(
      dir,
      { name: 'local-skill', entryId: 'id-local', version: '1', sha256: packed.sha256 },
      packed.tarBuffer,
      true,
    );
    expect(done.value.result).toBe('installed');
    expect(done.value.overwrittenLocal).toBe(true);
    expect(readFileSync(join(localDir, 'SKILL.md'), 'utf8')).toContain('种子技能');
    expect(existsSync(join(localDir, '独有.md'))).toBe(false);
    expect(readMarker('local-skill')).toEqual({ entryId: 'id-local', version: '1' });
  });

  it('同版本重装：完整事务恢复被篡改内容，幂等报告', async () => {
    const { packed } = seedAndPack('same-ver-skill');
    await applySkillInstall(
      dir,
      { name: 'same-ver-skill', entryId: 'id-same', version: '1', sha256: packed.sha256 },
      packed.tarBuffer,
    );
    writeFileSync(join(dir, 'skills', 'same-ver-skill', 'SKILL.md'), '篡改内容', 'utf8');
    const res = await applySkillInstall(
      dir,
      { name: 'same-ver-skill', entryId: 'id-same', version: '1', sha256: packed.sha256 },
      packed.tarBuffer,
    );
    expect(res.value.result).toBe('reinstalled');
    expect(res.value.idempotent).toBe(true);
    expect(res.value.previousVersion).toBe('1');
    expect(readFileSync(join(dir, 'skills', 'same-ver-skill', 'SKILL.md'), 'utf8')).toContain(
      '种子技能',
    );
    expect(readMarker('same-ver-skill')).toEqual({ entryId: 'id-same', version: '1' });
  });

  it('升级：整目录清空重建（残留文件消失）、标记更新', async () => {
    const { seedDir, packed } = seedAndPack('up-skill');
    await applySkillInstall(
      dir,
      { name: 'up-skill', entryId: 'id-up', version: '1', sha256: packed.sha256 },
      packed.tarBuffer,
    );
    writeFileSync(join(dir, 'skills', 'up-skill', 'v1-独有.md'), '旧版残留', 'utf8');
    writeFileSync(
      join(seedDir, 'SKILL.md'),
      `---\nname: up-skill\ndescription: 种子技能\n---\n# 升级后正文\n`,
      'utf8',
    );
    const packed2 = packSkillDir(seedDir);
    const res = await applySkillInstall(
      dir,
      { name: 'up-skill', entryId: 'id-up', version: '2', sha256: packed2.sha256 },
      packed2.tarBuffer,
    );
    expect(res.value.result).toBe('upgraded');
    expect(res.value.previousVersion).toBe('1');
    expect(existsSync(join(dir, 'skills', 'up-skill', 'v1-独有.md'))).toBe(false);
    expect(readFileSync(join(dir, 'skills', 'up-skill', 'SKILL.md'), 'utf8')).toContain(
      '升级后正文',
    );
    expect(readMarker('up-skill')).toEqual({ entryId: 'id-up', version: '2' });
  });

  it('指纹不符：目标原样（破坏性步骤前中止，skills 根不创建）', async () => {
    const { packed } = seedAndPack('bad-hash-skill');
    const res = await applySkillInstall(
      dir,
      { name: 'bad-hash-skill', entryId: 'id-bad', version: '1', sha256: '0'.repeat(64) },
      packed.tarBuffer,
    );
    expect(res.ok).toBe(false);
    expect(res.message).toContain('指纹');
    expect(existsSync(join(dir, 'skills'))).toBe(false);
  });

  it('根名不符（打包名与条目名不一致）拒绝', async () => {
    const { packed } = seedAndPack('other-name-skill');
    const res = await applySkillInstall(
      dir,
      { name: 'target-name-skill', entryId: 'id-x', version: '1', sha256: packed.sha256 },
      packed.tarBuffer,
    );
    expect(res.ok).toBe(false);
    expect(res.message).toContain('不符');
    expect(existsSync(join(dir, 'skills'))).toBe(false);
  });

  it('缺根直属 SKILL.md 拒绝（手构造规整 tar）', async () => {
    const tar = withEndBlocks(
      makeHeader({ name: 'no-skill-md', typeflag: '5' }),
      makeHeader({ name: 'no-skill-md/readme.md', size: 5 }),
      Buffer.concat([Buffer.from('hello'), Buffer.alloc(507, 0)]),
    );
    const sha = createHash('sha256').update(tar).digest('hex');
    const res = await applySkillInstall(
      dir,
      { name: 'no-skill-md', entryId: 'id-n', version: '1', sha256: sha },
      tar,
    );
    expect(res.ok).toBe(false);
    expect(res.message).toContain('SKILL.md');
    expect(existsSync(join(dir, 'skills'))).toBe(false);
  });

  it('tar 内陈旧安装标记被本次安装事实覆盖', async () => {
    const { packed } = seedAndPack('stale-marker-skill', {
      [MARKER_FILE]: JSON.stringify({ entryId: 'stale-id', version: '9' }),
    });
    const res = await applySkillInstall(
      dir,
      { name: 'stale-marker-skill', entryId: 'fresh-id', version: '2', sha256: packed.sha256 },
      packed.tarBuffer,
    );
    expect(res.ok).toBe(true);
    expect(readMarker('stale-marker-skill')).toEqual({ entryId: 'fresh-id', version: '2' });
  });

  it('非法技能名拒绝（名称守卫先于一切）', async () => {
    const { packed } = seedAndPack('guard-skill');
    for (const bad of ['../evil', 'Bad_Name', '']) {
      const res = await applySkillInstall(
        dir,
        { name: bad, entryId: 'id-g', version: '1', sha256: packed.sha256 },
        packed.tarBuffer,
      );
      expect(res.ok).toBe(false);
      expect(res.message).toContain('不合法');
    }
  });

  it('写相位瞬态错误分类（EPERM/EBUSY/ENOTEMPTY 重试面，其余不重试）', () => {
    expect(isTransientWriteError({ code: 'EPERM' })).toBe(true);
    expect(isTransientWriteError({ code: 'EBUSY' })).toBe(true);
    expect(isTransientWriteError({ code: 'ENOTEMPTY' })).toBe(true);
    expect(isTransientWriteError({ code: 'EACCES' })).toBe(false);
    expect(isTransientWriteError({ code: 'ENOENT' })).toBe(false);
    expect(isTransientWriteError(null)).toBe(false);
    expect(isTransientWriteError(new Error('no code'))).toBe(false);
  });
});

describe('installExtension（本地环境分支，网络面由 verify 覆盖）', () => {
  it('缺 DSH_HOME → 中文错误（先于网络）', async () => {
    const prev = process.env.DSH_HOME;
    delete process.env.DSH_HOME;
    try {
      const res = await installExtension({ name: 'x-skill' });
      expect(res.ok).toBe(false);
      expect(res.message).toContain('DSH_HOME');
    } finally {
      if (prev !== undefined) process.env.DSH_HOME = prev;
    }
  });

  it('缺 serverUrl → 中文错误（DSH_ENT_DIR 指向无配置目录，先于网络）', async () => {
    const prev = process.env.DSH_ENT_DIR;
    process.env.DSH_ENT_DIR = join(dir, 'no-config-ent-dir');
    try {
      const res = await installExtension({ dshHome: dir, name: 'x-skill' });
      expect(res.ok).toBe(false);
      expect(res.message).toContain('serverUrl');
    } finally {
      if (prev !== undefined) process.env.DSH_ENT_DIR = prev;
      else delete process.env.DSH_ENT_DIR;
    }
  });

  it('空白名称与非法 type → 中文错误（先于网络）', async () => {
    const noName = await installExtension({
      dshHome: dir,
      serverUrl: 'http://127.0.0.1:1',
      name: '   ',
    });
    expect(noName.ok).toBe(false);
    expect(noName.message).toContain('缺少要安装的条目名称');
    const badType = await installExtension({
      dshHome: dir,
      serverUrl: 'http://127.0.0.1:1',
      name: 'x-skill',
      type: 'app',
    });
    expect(badType.ok).toBe(false);
    expect(badType.message).toContain('type 参数仅接受');
  });
});

describe('downloadExtensionTar（进度回调，mock 流式 Response）', () => {
  // mock fetch 流式响应：chunks 逐块入流；contentLength 携带时写 content-length 头。
  // 全部用例经 vi.stubGlobal 隔离，不触网、不依赖环境变量。
  const LATEST = { downloadUrl: '/api/extensions/ext-9/versions/1.0.0/download' };

  function streamResponseOf(chunks, { contentLength, status = 200 } = {}) {
    const stream = new ReadableStream({
      start(controller) {
        for (const chunk of chunks) controller.enqueue(chunk);
        controller.close();
      },
    });
    const headers = {};
    if (contentLength !== undefined) headers['content-length'] = contentLength;
    return new Response(stream, { status, headers });
  }

  afterEach(() => {
    vi.unstubAllGlobals();
  });

  it('有 content-length：回调单调递增至 total，终值与一次性拼接等价', async () => {
    const parts = [Buffer.from('a'.repeat(700)), Buffer.from('b'.repeat(300))];
    vi.stubGlobal(
      'fetch',
      vi.fn(async () => streamResponseOf(parts, { contentLength: '1000' })),
    );
    const events = [];
    const r = await downloadExtensionTar('http://ent', LATEST, (p) => events.push({ ...p }));
    expect(r.ok).toBe(true);
    expect(r.tarBuffer.equals(Buffer.concat(parts))).toBe(true);
    expect(events).toEqual([
      { received: 700, total: 1000 },
      { received: 1000, total: 1000 },
    ]);
  });

  it('无 content-length：回调仅携带 received（不定式），安装结果不受影响', async () => {
    const parts = [Buffer.from('x'.repeat(128)), Buffer.from('y'.repeat(64))];
    vi.stubGlobal(
      'fetch',
      vi.fn(async () => streamResponseOf(parts)),
    );
    const events = [];
    const r = await downloadExtensionTar('http://ent', LATEST, (p) => events.push({ ...p }));
    expect(r.ok).toBe(true);
    expect(r.tarBuffer.equals(Buffer.concat(parts))).toBe(true);
    expect(events).toEqual([{ received: 128 }, { received: 192 }]);
  });

  it('非法 content-length（非正整数）按不定式处理', async () => {
    const parts = [Buffer.from('z'.repeat(16))];
    vi.stubGlobal(
      'fetch',
      vi.fn(async () => streamResponseOf(parts, { contentLength: 'not-a-number' })),
    );
    const events = [];
    const r = await downloadExtensionTar('http://ent', LATEST, (p) => events.push({ ...p }));
    expect(r.ok).toBe(true);
    expect(events).toEqual([{ received: 16 }]);
  });

  it('无 onProgress：零回调，返回形态与既有实现等价（错误分支文案逐字不变）', async () => {
    const parts = [Buffer.from('data')];
    vi.stubGlobal(
      'fetch',
      vi.fn(async () => streamResponseOf(parts, { contentLength: '4' })),
    );
    const r = await downloadExtensionTar('http://ent', LATEST);
    expect(r).toEqual({ ok: true, tarBuffer: Buffer.from('data') });

    vi.stubGlobal(
      'fetch',
      vi.fn(async () => streamResponseOf([], { status: 503 })),
    );
    const err = await downloadExtensionTar('http://ent', LATEST);
    expect(err).toEqual({ ok: false, message: '下载失败（HTTP 503），请稍后重试或联系管理员' });

    vi.stubGlobal(
      'fetch',
      vi.fn(async () => streamResponseOf([])),
    );
    const empty = await downloadExtensionTar('http://ent', LATEST);
    expect(empty).toEqual({
      ok: false,
      message: '下载内容体积异常（空或超过 64 MiB 上限），已中止安装',
    });
  });

  it('体积超限：流式累计超限即中止（文案不变，超限块后无回调）', async () => {
    const mib = 1024 * 1024;
    const parts = [Buffer.alloc(60 * mib, 1), Buffer.alloc(10 * mib, 2)];
    vi.stubGlobal(
      'fetch',
      vi.fn(async () => streamResponseOf(parts, { contentLength: String(70 * mib) })),
    );
    const events = [];
    const r = await downloadExtensionTar('http://ent', LATEST, (p) => events.push({ ...p }));
    expect(r).toEqual({
      ok: false,
      message: '下载内容体积异常（空或超过 64 MiB 上限），已中止安装',
    });
    // 首块（60 MiB）合规回调一次，累计 70 MiB 超限后即中止——无第二块回调
    expect(events).toEqual([{ received: 60 * mib, total: 70 * mib }]);
  });
});

describe('installExtension 插件链（分相位进度事件，mock 目录 + 下载流 + 假执行器）', () => {
  // 插件源夹具（vendored 打包器产市场 tar）+ fetch 路由 mock（目录 + 下载两端点）+
  // 物化假执行器（读暂存 tar 按 package/ 布局落位 node_modules，模拟官方通道读回成功）
  async function stubPluginCatalog(emit) {
    const mainDir = join(dir, 'src', 'probe-plg');
    mkdirSync(mainDir, { recursive: true });
    writeFileSync(
      join(mainDir, 'package.json'),
      JSON.stringify(
        {
          name: 'probe-plg',
          version: '0.1.0',
          main: 'index.js',
          dsh: { bundle: { patch: './cordis.patch.yml' } },
        },
        null,
        2,
      ),
      'utf8',
    );
    writeFileSync(
      join(mainDir, 'cordis.patch.yml'),
      `- insert:\n    - id: probe-plg\n      name: 'probe-plg'\n`,
      'utf8',
    );
    const packed = packPluginSource(mainDir, []);
    const split = Math.ceil(packed.tarBuffer.length / 2);
    const parts = [packed.tarBuffer.subarray(0, split), packed.tarBuffer.subarray(split)];
    vi.stubGlobal(
      'fetch',
      vi.fn(async (url) => {
        if (url === 'http://ent/api/extensions') {
          return Response.json({
            extensions: [
              {
                type: 'plugin',
                name: 'probe-plg',
                id: 'e-plg',
                latest: {
                  version: '0.1.0',
                  size: packed.tarBuffer.length,
                  sha256: packed.sha256,
                  downloadUrl: '/api/extensions/e-plg/versions/0.1.0/download',
                },
              },
            ],
          });
        }
        const stream = new ReadableStream({
          start(controller) {
            for (const chunk of parts) controller.enqueue(chunk);
            controller.close();
          },
        });
        return new Response(stream, {
          status: 200,
          headers: { 'content-length': String(packed.tarBuffer.length) },
        });
      }),
    );
    const execAdd = async (opts) => {
      for (const text of emit) opts.onOutput?.(text);
      const raw = readFileSync(opts.tarPath);
      const tarBody = raw[0] === 0x1f && raw[1] === 0x8b ? gunzipSync(raw) : raw;
      const entries = parseTarEntries(tarBody);
      for (const e of entries) {
        if (!e.path.startsWith('package/')) continue;
        const profileName = opts.profile === 'web' ? 'web' : 'desktop';
        const dest = join(
          dir,
          'profiles',
          profileName,
          'node_modules',
          'probe-plg',
          e.path.slice('package/'.length),
        );
        if (e.type === 'dir') mkdirSync(dest, { recursive: true });
        else {
          mkdirSync(dirname(dest), { recursive: true });
          writeFileSync(dest, e.data);
        }
      }
      return { ok: true, stdoutTail: '', stderrTail: '' };
    };
    return { packed, parts, execAdd };
  }

  afterEach(() => {
    vi.unstubAllGlobals();
  });

  it('本机插件版本新于目录：下载前拒绝且仅拉目录一次', async () => {
    const pkgDir = join(dir, 'profiles', 'desktop', 'node_modules', 'ahead-plg');
    mkdirSync(pkgDir, { recursive: true });
    writeFileSync(
      join(pkgDir, 'package.json'),
      JSON.stringify({ name: 'ahead-plg', version: '0.5.56' }),
      'utf8',
    );
    const fetchMock = vi.fn(async (url) => {
      if (url === 'http://ent/api/extensions') {
        return Response.json({
          extensions: [
            {
              type: 'plugin',
              name: 'ahead-plg',
              id: 'e-ahead',
              latest: {
                version: '0.5.45',
                size: 10,
                sha256: 'a'.repeat(64),
                downloadUrl: '/api/extensions/e-ahead/versions/0.5.45/download',
              },
            },
          ],
        });
      }
      throw new Error('download must not run');
    });
    vi.stubGlobal('fetch', fetchMock);
    const res = await installExtension({
      dshHome: dir,
      serverUrl: 'http://ent',
      name: 'ahead-plg',
      type: 'plugin',
    });
    expect(res.ok).toBe(false);
    expect(res.message).toBe(
      '本机插件 v0.5.56 比市场已发布版本 v0.5.45 新，市场不提供回退。若要让市场收录这一版，请使用收录更新。',
    );
    expect(fetchMock).toHaveBeenCalledTimes(1);
  });

  it('onProgress 事件序：下载字节（单调至 total）→ CLI 启动事件 → 行事件 → 结果形态不变', async () => {
    const { packed, parts, execAdd } = await stubPluginCatalog([
      'Packages: +30\n',
      'Progress: resolved 30, done\n',
    ]);
    const events = [];
    const res = await installExtension({
      dshHome: dir,
      serverUrl: 'http://ent',
      name: 'probe-plg',
      type: 'plugin',
      cliPath: '<fake-cli>',
      execAdd,
      onProgress: (ev) => events.push({ ...ev }),
    });
    expect(res.ok).toBe(true);
    expect(res.value).toEqual(
      expect.objectContaining({
        type: 'plugin',
        name: 'probe-plg',
        version: '0.1.0',
        result: 'installed',
        sha256: packed.sha256,
        sizeBytes: packed.tarBuffer.length,
        profile: 'desktop',
        loadEffectNote: expect.stringContaining('DeepSeek Harness'),
      }),
    );
    // 下载相位字节事件（契约与面板技能安装分支逐字一致）在前，CLI 相位事件随后
    expect(events.slice(0, 2)).toEqual([
      { received: parts[0].length, total: packed.tarBuffer.length },
      { received: packed.tarBuffer.length, total: packed.tarBuffer.length },
    ]);
    expect(events.slice(2)).toEqual([
      { phase: 'install' },
      { phase: 'install', line: 'Packages: +30' },
      { phase: 'install', line: 'Progress: resolved 30, done' },
    ]);
  });

  it('无 onProgress：插件链零回调零接线，结果形态不变', async () => {
    const { packed, execAdd } = await stubPluginCatalog(['ignored line\n']);
    let onOutputSeen;
    const wrapExec = async (opts) => {
      onOutputSeen = opts.onOutput;
      return execAdd(opts);
    };
    const res = await installExtension({
      dshHome: dir,
      serverUrl: 'http://ent',
      name: 'probe-plg',
      type: 'plugin',
      cliPath: '<fake-cli>',
      execAdd: wrapExec,
    });
    expect(res.ok).toBe(true);
    expect(res.value.result).toBe('installed');
    expect(res.value.sha256).toBe(packed.sha256);
    expect(onOutputSeen).toBeUndefined();
  });

  it('profile web：与 desktop 同链走官方 CLI（execAdd 注入，profile 透传 web）', async () => {
    const { packed, execAdd } = await stubPluginCatalog(['web profile ok\n']);
    const calls = [];
    const wrapExec = async (opts) => {
      calls.push(opts);
      return execAdd(opts);
    };
    const res = await installExtension({
      dshHome: dir,
      serverUrl: 'http://ent',
      name: 'probe-plg',
      type: 'plugin',
      profile: 'web',
      cliPath: '<fake-cli>',
      execAdd: wrapExec,
    });
    expect(res.ok).toBe(true);
    expect(res.value.profile).toBe('web');
    expect(res.value.loadEffectNote).toContain('云 home 进程重启后');
    expect(calls).toHaveLength(1);
    expect(calls[0].profile).toBe('web');
    expect(
      existsSync(join(dir, 'profiles', 'web', 'node_modules', 'probe-plg', 'package.json')),
    ).toBe(true);
    expect(res.value.sha256).toBe(packed.sha256);
  });
});

describe('plugin_install 工具壳（结构断言）', () => {
  const tool = pluginInstallTool();

  it('name 与参数面：target / type 枚举 / confirm 布尔，均无必填', () => {
    expect(tool.name).toBe('plugin_install');
    expect(Object.keys(tool.parameters).sort()).toEqual(['confirm', 'target', 'type']);
    expect(tool.parameters.target.type).toBe('string');
    expect(tool.parameters.type.enum).toEqual(['skill', 'plugin']);
    expect(tool.parameters.confirm.type).toBe('boolean');
    for (const def of Object.values(tool.parameters)) {
      expect(def.required).toBeUndefined();
    }
  });

  it('输出 schema：技能结果 / 插件结果 / confirmRequired / usage / error 五分支', () => {
    const schema = tool.output.schema;
    expect(schema.oneOf).toHaveLength(5);
    const [skillResult, pluginResult, confirmRequired, usage, failure] = schema.oneOf;
    expect(Object.keys(skillResult.properties).sort()).toEqual([
      'idempotent',
      'name',
      'overwrittenLocal',
      'previousVersion',
      'result',
      'sha256',
      'sizeBytes',
      'type',
      'version',
    ]);
    expect(skillResult.properties.result.enum).toEqual(['installed', 'upgraded', 'reinstalled']);
    expect(Object.keys(pluginResult.properties).sort()).toEqual([
      'idempotent',
      'loadEffectNote',
      'name',
      'previousVersion',
      'profile',
      'reinstalledTail',
      'restartCallout',
      'result',
      'sha256',
      'siblingPackages',
      'sizeBytes',
      'type',
      'version',
    ]);
    expect(pluginResult.properties.type.enum).toEqual(['plugin']);
    expect(pluginResult.properties.result.enum).toEqual(['installed', 'upgraded', 'reinstalled']);
    expect(Object.keys(confirmRequired.properties).sort()).toEqual([
      'confirmRequired',
      'message',
      'name',
      'type',
      'version',
    ]);
    expect(confirmRequired.properties.confirmRequired.const).toBe(true);
    expect(Object.keys(usage.properties)).toEqual(['usage']);
    expect(Object.keys(failure.properties).sort()).toEqual(['error', 'message']);
  });

  it('render：错误与确认请求透出 message；用法透出 usage', () => {
    expect(tool.output.render({}, { error: 'install_error', message: '企业服务不可达' })).toEqual([
      { type: 'text', text: '企业服务不可达' },
    ]);
    const confirmText = tool.output.render({}, { confirmRequired: true, message: '覆盖警示' })[0]
      .text;
    expect(confirmText).toBe('覆盖警示');
    const usageText = tool.output.render({}, { usage: '用法说明' })[0].text;
    expect(usageText).toBe('用法说明');
  });

  it('render：安装结果三态（热生效提示 + 覆盖标注 + 指纹行）', () => {
    const installed = tool.output.render(
      {},
      {
        type: 'skill',
        name: 'a-skill',
        version: '1',
        result: 'installed',
        sha256: 'f'.repeat(64),
        sizeBytes: 10,
      },
    )[0].text;
    expect(installed).toContain('已安装：a-skill@v1（热生效——/ 列表立即可用，无需重启）');
    expect(installed).toContain('指纹：');

    const overwritten = tool.output.render(
      {},
      {
        type: 'skill',
        name: 'a-skill',
        version: '1',
        result: 'installed',
        overwrittenLocal: true,
        sha256: 'f'.repeat(64),
        sizeBytes: 10,
      },
    )[0].text;
    expect(overwritten).toContain('（已覆盖本机自建内容）');

    const upgraded = tool.output.render(
      {},
      {
        type: 'skill',
        name: 'a-skill',
        version: '2',
        result: 'upgraded',
        previousVersion: '1',
        sha256: 'f'.repeat(64),
        sizeBytes: 10,
      },
    )[0].text;
    expect(upgraded).toContain('已升级：a-skill@v1 → v2');

    const reinstalled = tool.output.render(
      {},
      {
        type: 'skill',
        name: 'a-skill',
        version: '2',
        result: 'reinstalled',
        previousVersion: '2',
        idempotent: true,
        sha256: 'f'.repeat(64),
        sizeBytes: 10,
      },
    )[0].text;
    expect(reinstalled).toContain('已重新落位');
    expect(reinstalled).toContain('幂等');
  });

  it('execute：无 target 返回用法形态（不发网络）', async () => {
    const value = await tool.execute({});
    expect(value.usage).toContain('plugin_install target=');
    expect(value.usage).toContain('plugin_market');
    const blank = await tool.execute({ target: '   ' });
    expect(blank.usage).toContain('plugin_install target=');
  });
});

describe('installExtension web profile 插件链', () => {
  afterEach(() => {
    vi.unstubAllGlobals();
  });

  it('profile web 的插件安装经官方 CLI 通道（execAdd 注入）', async () => {
    const mainDir = join(dir, 'src', 'cloud-plugin-a');
    mkdirSync(mainDir, { recursive: true });
    writeFileSync(
      join(mainDir, 'package.json'),
      JSON.stringify(
        {
          name: 'cloud-plugin-a',
          version: '1.0.0',
          main: 'index.js',
          dsh: { bundle: { patch: './cordis.patch.yml' } },
        },
        null,
        2,
      ),
    );
    writeFileSync(
      join(mainDir, 'cordis.patch.yml'),
      "- insert:\n    - id: cloud-plugin-a\n      name: 'cloud-plugin-a'\n",
    );
    const packed = packPluginSource(mainDir, []);
    vi.stubGlobal(
      'fetch',
      vi.fn(async (url) => {
        if (url === 'http://ent/api/extensions') {
          return Response.json({
            extensions: [
              {
                type: 'plugin',
                name: 'cloud-plugin-a',
                id: 'e-pl',
                latest: {
                  version: '1.0.0',
                  size: packed.tarBuffer.length,
                  sha256: packed.sha256,
                  downloadUrl: '/api/extensions/e-pl/versions/1.0.0/download',
                },
              },
            ],
          });
        }
        return new Response(packed.tarBuffer, { status: 200 });
      }),
    );
    const execAdd = vi.fn(async (opts) => {
      const raw = readFileSync(opts.tarPath);
      const tarBody = raw[0] === 0x1f && raw[1] === 0x8b ? gunzipSync(raw) : raw;
      const entries = parseTarEntries(tarBody);
      for (const e of entries) {
        if (!e.path.startsWith('package/')) continue;
        const dest = join(
          dir,
          'profiles',
          'web',
          'node_modules',
          'cloud-plugin-a',
          e.path.slice('package/'.length),
        );
        if (e.type === 'dir') mkdirSync(dest, { recursive: true });
        else {
          mkdirSync(dirname(dest), { recursive: true });
          writeFileSync(dest, e.data);
        }
      }
      return { ok: true, stdoutTail: '', stderrTail: '' };
    });
    const res = await installExtension({
      dshHome: dir,
      serverUrl: 'http://ent',
      name: 'cloud-plugin-a',
      profile: 'web',
      cliPath: '<fake-cli>',
      execAdd,
    });
    expect(res.ok).toBe(true);
    expect(res.value.profile).toBe('web');
    expect(execAdd).toHaveBeenCalledWith(expect.objectContaining({ profile: 'web' }));
    const fetchMock = vi.mocked(globalThis.fetch);
    expect(
      fetchMock.mock.calls.some((c) => String(c[0]).includes('/api/cloud-homes/plugin-action')),
    ).toBe(false);
  });
});

describe('installExtension profile 与技能落盘', () => {
  afterEach(() => {
    vi.unstubAllGlobals();
  });

  it('profile web 时技能链仍写入 skills/（不进 profiles）', async () => {
    const { packed } = seedAndPack('prof-skill');
    vi.stubGlobal(
      'fetch',
      vi.fn(async (url) => {
        if (url === 'http://ent/api/extensions') {
          return Response.json({
            extensions: [
              {
                type: 'skill',
                name: 'prof-skill',
                id: 'e-sk',
                latest: {
                  version: '1',
                  size: packed.tarBuffer.length,
                  sha256: packed.sha256,
                  downloadUrl: '/api/extensions/e-sk/versions/1/download',
                },
              },
            ],
          });
        }
        return new Response(packed.tarBuffer, { status: 200 });
      }),
    );
    const res = await installExtension({
      dshHome: dir,
      serverUrl: 'http://ent',
      name: 'prof-skill',
      profile: 'web',
    });
    expect(res.ok).toBe(true);
    expect(existsSync(join(dir, 'skills', 'prof-skill', 'SKILL.md'))).toBe(true);
    expect(existsSync(join(dir, 'profiles', 'web', 'skills'))).toBe(false);
  });
});
