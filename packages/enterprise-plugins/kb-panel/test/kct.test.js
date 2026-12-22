// KCT 行级解析 + serverUrl 三级推导单测（kb-tools 镜像语义）：
// 覆盖——有 refs 段命中 / 无 refs 段 / 无 ENTERPRISE_KB 键 / 无凭据文件 / 无 DSH_HOME /
// 缩进形态边界 / 缓存语义（读到缓存、未配置不缓存、invalidate 后自愈）/
// serverUrl（DSH_ENT_DIR 优先 → DSH_HOME 父目录推导 → homedir 回退、去尾斜杠、缺失/损坏回退、缓存）。
// fixture 为临时目录合成样本（虚构令牌，非真实凭据）。
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { createConfigReader } from '../lib/kct.js';

let root;

beforeAll(() => {
  root = mkdtempSync(join(tmpdir(), 'kb-panel-kct-'));
});

afterAll(() => {
  rmSync(root, { recursive: true, force: true });
});

function makeHome(name) {
  const dir = join(root, name);
  mkdirSync(dir, { recursive: true });
  return dir;
}

function writeCred(home, text) {
  writeFileSync(join(home, '.credentials.yaml'), text, 'utf8');
}

// 对齐壳 start.ts injectKct 的注入形态（refs 段下两空格缩进键值行）
const CRED_WITH_REFS = [
  'version: 1',
  'records: {}',
  'refs:',
  '  DEEPSEEK_API_KEY: sk-合成样本',
  '  ENTERPRISE_KB: kct-合成样本甲',
  '',
].join('\n');

describe('KCT 行级解析', () => {
  it('refs 段下两空格缩进 ENTERPRISE_KB 行命中（保留既有键）', () => {
    const home = makeHome('hit');
    writeCred(home, CRED_WITH_REFS);
    const reader = createConfigReader({ env: { DSH_HOME: home } });
    expect(reader.readKct()).toBe('kct-合成样本甲');
  });

  it('无 refs 段 / 无 ENTERPRISE_KB 键 → null', () => {
    const a = makeHome('no-refs');
    writeCred(a, 'version: 1\nrecords: {}\n');
    const b = makeHome('no-key');
    writeCred(b, 'version: 1\nrefs:\n  DEEPSEEK_API_KEY: sk-合成样本\n');
    expect(createConfigReader({ env: { DSH_HOME: a } }).readKct()).toBeNull();
    expect(createConfigReader({ env: { DSH_HOME: b } }).readKct()).toBeNull();
  });

  it('凭据文件不存在 → null', () => {
    const home = makeHome('no-file');
    const reader = createConfigReader({ env: { DSH_HOME: home } });
    expect(reader.readKct()).toBeNull();
  });

  it('无 DSH_HOME（非企业壳拉起）→ null', () => {
    const reader = createConfigReader({ env: { DSH_HOME: undefined } });
    expect(reader.readKct()).toBeNull();
  });

  it('缩进形态边界：零缩进与四空格深缩进不命中，行尾空白被去除', () => {
    const home = makeHome('indent');
    writeCred(
      home,
      [
        'version: 1',
        'refs:',
        'ENTERPRISE_KB: kct-零缩进应忽略',
        '    ENTERPRISE_KB: kct-深缩进应忽略',
        '  ENTERPRISE_KB: kct-命中值 \t',
        '',
      ].join('\n'),
    );
    const reader = createConfigReader({ env: { DSH_HOME: home } });
    expect(reader.readKct()).toBe('kct-命中值');
  });

  it('读到后缓存：文件更新后仍返回旧值', () => {
    const home = makeHome('cached');
    writeCred(home, CRED_WITH_REFS);
    const reader = createConfigReader({ env: { DSH_HOME: home } });
    expect(reader.readKct()).toBe('kct-合成样本甲');
    writeCred(home, CRED_WITH_REFS.replace('kct-合成样本甲', 'kct-合成样本乙'));
    expect(reader.readKct()).toBe('kct-合成样本甲');
  });

  it('未配置态不缓存：start 补注入后下次调用立即可见', () => {
    const home = makeHome('late-inject');
    writeCred(home, 'version: 1\nrefs:\n');
    const reader = createConfigReader({ env: { DSH_HOME: home } });
    expect(reader.readKct()).toBeNull();
    writeCred(home, CRED_WITH_REFS);
    expect(reader.readKct()).toBe('kct-合成样本甲');
  });

  it('invalidateKct 置回未读态：401 自愈链路（换发新凭据无需重启）', () => {
    const home = makeHome('invalidate');
    writeCred(home, CRED_WITH_REFS);
    const reader = createConfigReader({ env: { DSH_HOME: home } });
    expect(reader.readKct()).toBe('kct-合成样本甲');
    reader.invalidateKct();
    writeCred(home, CRED_WITH_REFS.replace('kct-合成样本甲', 'kct-合成样本乙'));
    expect(reader.readKct()).toBe('kct-合成样本乙');
  });

  it('读取异常（read 抛错）视同未配置且不缓存', () => {
    const home = makeHome('read-error');
    writeCred(home, CRED_WITH_REFS);
    let fail = true;
    const read = () => {
      if (fail) throw new Error('EACCES 合成');
      return CRED_WITH_REFS;
    };
    const reader = createConfigReader({ env: { DSH_HOME: home }, exists: () => true, read });
    expect(reader.readKct()).toBeNull();
    fail = false;
    expect(reader.readKct()).toBe('kct-合成样本甲');
  });
});

describe('serverUrl 三级推导', () => {
  function writeConfig(dir, cfg) {
    writeFileSync(join(dir, 'config.json'), JSON.stringify(cfg), 'utf8');
  }

  it('DSH_ENT_DIR 优先于 DSH_HOME 推导', () => {
    const ent = makeHome('ent-dir');
    const home = makeHome('ent-home');
    writeConfig(ent, { serverUrl: 'https://ent.example.com' });
    writeConfig(join(home, '..'), { serverUrl: 'https://derived.example.com' });
    const reader = createConfigReader({ env: { DSH_ENT_DIR: ent, DSH_HOME: home } });
    expect(reader.readServerUrl()).toBe('https://ent.example.com');
  });

  it('无 DSH_ENT_DIR 时从 DSH_HOME 父目录推导（SHELL_DIR/home 语义）', () => {
    const shell = makeHome('shell-a');
    const home = join(shell, 'home');
    mkdirSync(home);
    writeConfig(shell, { serverUrl: 'https://derived.example.com' });
    const reader = createConfigReader({ env: { DSH_HOME: home } });
    expect(reader.readServerUrl()).toBe('https://derived.example.com');
  });

  it('两者皆无时回退默认 ~/.dsh-enterprise（homedir 可注入）', () => {
    const fakeUserHome = makeHome('user-home');
    const def = join(fakeUserHome, '.dsh-enterprise');
    mkdirSync(def);
    writeConfig(def, { serverUrl: 'https://fallback.example.com' });
    const reader = createConfigReader({ env: {}, homedir: () => fakeUserHome });
    expect(reader.readServerUrl()).toBe('https://fallback.example.com');
  });

  it('防御性去尾斜杠', () => {
    const ent = makeHome('slash');
    writeConfig(ent, { serverUrl: 'https://kb.example.com///' });
    const reader = createConfigReader({ env: { DSH_ENT_DIR: ent } });
    expect(reader.readServerUrl()).toBe('https://kb.example.com');
  });

  it('config.json 缺失 / serverUrl 非字符串 / JSON 损坏 → null', () => {
    const missing = makeHome('cfg-missing');
    const badType = makeHome('cfg-bad-type');
    const broken = makeHome('cfg-broken');
    writeConfig(badType, { serverUrl: 123 });
    writeFileSync(join(broken, 'config.json'), '{oops', 'utf8');
    expect(createConfigReader({ env: { DSH_ENT_DIR: missing } }).readServerUrl()).toBeNull();
    expect(createConfigReader({ env: { DSH_ENT_DIR: badType } }).readServerUrl()).toBeNull();
    expect(createConfigReader({ env: { DSH_ENT_DIR: broken } }).readServerUrl()).toBeNull();
  });

  it('读成功后缓存：config 更新后仍返回旧值', () => {
    const ent = makeHome('cfg-cached');
    writeConfig(ent, { serverUrl: 'https://a.example.com' });
    const reader = createConfigReader({ env: { DSH_ENT_DIR: ent } });
    expect(reader.readServerUrl()).toBe('https://a.example.com');
    writeConfig(ent, { serverUrl: 'https://b.example.com' });
    expect(reader.readServerUrl()).toBe('https://a.example.com');
  });
});
